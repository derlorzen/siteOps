import crypto from 'node:crypto';
import * as z from 'zod/v4';

const entrySchema = z.strictObject({
  source_id: z.string().regex(/^[1-9][0-9]{0,18}$/),
  day: z.iso.date(),
  minutes: z.number().int().min(1).max(10080),
  description: z.string().trim().min(1).max(300)
});
export const inputLagentoImport = z.strictObject({
  customer_id: z.uuid(),
  draft_id: z.uuid().nullable().optional(),
  payload: z.strictObject({
    format: z.literal('lagentools-siteops-v1'),
    customer: z.literal('Lagento'),
    hourly_cents: z.number().int().min(1).max(9999999),
    entries: z.array(entrySchema).min(1).max(500)
  })
});
const rows = async (conn, sql, args = []) => (await conn.query(sql, args))[0];
const first = async (conn, sql, args) => (await rows(conn, sql, args))[0];
const day = value => (typeof value === 'string' ? value.slice(0, 10) : new Date(value).toISOString().slice(0, 10));
const uuid = () => crypto.randomUUID();
const fail = (statusCode, message) => {
  throw Object.assign(new Error(message), { statusCode });
};
export function sourceUuid(key) {
  const hex = crypto
    .createHash('sha256')
    .update('lagentools-lagento-v1:' + key)
    .digest('hex');
  return (
    hex.slice(0, 8) +
    '-' +
    hex.slice(8, 12) +
    '-5' +
    hex.slice(13, 16) +
    '-8' +
    hex.slice(17, 20) +
    '-' +
    hex.slice(20, 32)
  );
}
const price = (seconds, cents) => Math.round((seconds * cents) / 3600);

// Source IDs use the existing time_entries primary key. The invoice_items unique entry_id
// prevents associated times appearing on a second invoice, including concurrent imports.
export async function importLagentoDraft(db, raw) {
  const { customer_id: customerId, draft_id: draftId, payload } = inputLagentoImport.parse(raw);
  if (new Set(payload.entries.map(e => e.source_id)).size !== payload.entries.length)
    fail(400, 'Doppelte Quell-IDs in der Importdatei.');
  const entries = payload.entries.map(e => ({ ...e, id: sourceUuid('entry:' + e.source_id) }));
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const customer = await first(conn, 'SELECT id,name,active FROM customers WHERE id=? FOR UPDATE', [customerId]);
    if (!customer || !customer.active || !/^lagento(?:\b|$)/i.test(customer.name.trim()))
      fail(400, 'Bitte einen aktiven Lagento-Kunden auswählen.');
    const draft = draftId && (await first(conn, 'SELECT * FROM invoices WHERE id=? FOR UPDATE', [draftId]));
    if (draftId && (!draft || draft.customer_id !== customerId || draft.status !== 'draft'))
      fail(409, 'Der ausgewählte Rechnungsentwurf ist nicht mehr verfügbar.');
    const found = await rows(
      conn,
      'SELECT e.id,e.entry_date,e.duration_seconds,e.hourly_cents,e.description,e.billable,e.started_at,p.customer_id,ii.invoice_id FROM time_entries e JOIN project_tasks t ON t.id=e.task_id JOIN customer_projects p ON p.id=t.project_id LEFT JOIN invoice_items ii ON ii.entry_id=e.id WHERE e.id IN (' +
        entries.map(() => '?').join(',') +
        ') FOR UPDATE',
      entries.map(e => e.id)
    );
    const known = new Map(found.map(e => [e.id, e]));
    const linked = new Set();
    const additions = [];
    for (const e of entries) {
      const current = known.get(e.id);
      if (current && current.customer_id !== customerId)
        fail(409, 'Quelle ist bereits einem anderen Kunden zugeordnet.');
      if (current?.invoice_id) {
        linked.add(current.invoice_id);
        continue;
      }
      if (
        current &&
        (day(current.entry_date) !== e.day ||
          Number(current.duration_seconds) !== e.minutes * 60 ||
          Number(current.hourly_cents) !== payload.hourly_cents ||
          current.description !== e.description ||
          !current.billable ||
          current.started_at)
      )
        fail(409, 'Ein bereits übertragener Zeiteintrag wurde verändert. Bitte in SiteOps prüfen.');
      additions.push(e);
    }
    const skipped = entries.length - additions.length;
    if (!additions.length) {
      await conn.commit();
      return {
        invoice_id: linked.size === 1 ? [...linked][0] : null,
        imported: 0,
        skipped,
        existing_invoice_ids: [...linked]
      };
    }
    const existing = draft
      ? await rows(conn, 'SELECT amount_cents,sort_position FROM invoice_items WHERE invoice_id=? FOR UPDATE', [
          draftId
        ])
      : [];
    if (existing.length + additions.length > 500) fail(400, 'Maximal 500 Rechnungspositionen je Entwurf.');
    const invoiceId = draftId || uuid();
    const projectId = sourceUuid('project:' + customerId);
    const taskId = sourceUuid('task:' + customerId);
    const newEntries = additions.filter(e => !known.has(e.id));
    if (newEntries.length) {
      await rows(
        conn,
        "INSERT INTO customer_projects(id,customer_id,name) VALUES(?,?,'LagenTOOLS') ON DUPLICATE KEY UPDATE id=id",
        [projectId, customerId]
      );
      await rows(
        conn,
        "INSERT INTO project_tasks(id,project_id,name,status) VALUES(?,?,'Importierte LagenTOOLS-Zeiten','done') ON DUPLICATE KEY UPDATE id=id",
        [taskId, projectId]
      );
      const values = newEntries.map(() => "(?,?,?,'work',?,?,TRUE,?)").join(',');
      await rows(
        conn,
        'INSERT INTO time_entries(id,task_id,entry_date,kind,description,duration_seconds,billable,hourly_cents) VALUES ' +
          values,
        newEntries.flatMap(e => [e.id, taskId, e.day, e.description, e.minutes * 60, payload.hourly_cents])
      );
    }
    const days = additions.map(e => e.day).sort();
    const from = draft ? [day(draft.service_from), days[0]].sort()[0] : days[0];
    const to = draft ? [day(draft.service_to), days.at(-1)].sort().at(-1) : days.at(-1);
    if (!draft)
      await rows(conn, 'INSERT INTO invoices(id,customer_id,service_from,service_to) VALUES(?,?,?,?)', [
        invoiceId,
        customerId,
        from,
        to
      ]);
    let position = existing.reduce((max, e) => Math.max(max, Number(e.sort_position || 0)), -1) + 1;
    let net = existing.reduce((sum, e) => sum + Number(e.amount_cents), 0);
    const values = additions
      .sort((a, b) => a.day.localeCompare(b.day) || a.source_id.localeCompare(b.source_id))
      .flatMap(e => {
        const seconds = e.minutes * 60,
          amount = price(seconds, payload.hourly_cents);
        net += amount;
        return [
          uuid(),
          invoiceId,
          e.id,
          e.description,
          e.day,
          seconds,
          payload.hourly_cents,
          amount,
          (seconds / 3600).toFixed(6),
          'Std.',
          position++
        ];
      });
    if (!Number.isSafeInteger(net)) fail(400, 'Rechnungsbetrag ist zu groß.');
    await rows(
      conn,
      'INSERT INTO invoice_items(id,invoice_id,entry_id,description,entry_date,duration_seconds,hourly_cents,amount_cents,quantity,unit,sort_position) VALUES ' +
        additions.map(() => '(?,?,?,?,?,?,?,?,?,?,?)').join(','),
      values
    );
    const tax = Math.round(net * 0.19);
    await rows(
      conn,
      'UPDATE invoices SET service_from=?,service_to=?,net_cents=?,tax_cents=?,gross_cents=? WHERE id=?',
      [from, to, net, tax, net + tax, invoiceId]
    );
    await conn.commit();
    return { invoice_id: invoiceId, imported: additions.length, skipped, existing_invoice_ids: [...linked] };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}
