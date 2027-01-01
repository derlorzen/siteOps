import crypto from 'node:crypto';
import * as z from 'zod/v4';

const entrySchema = z.strictObject({
  source_id: z.string().regex(/^[1-9][0-9]{0,18}$/),
  day: z.iso.date(),
  minutes: z.number().int().min(1).max(10080),
  description: z.string().trim().min(1).max(300),
  task_id: z
    .string()
    .regex(/^[1-9][0-9]{0,18}$/)
    .optional()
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

const sourceIds = z.object({
  source_ids: z
    .array(z.string().regex(/^[1-9][0-9]{0,18}$/))
    .min(1)
    .max(500)
});
const keyFor = e => e.task_id || /^#([1-9][0-9]{0,18})(?:\s|$)/.exec(e.description)?.[1];
export function groupEntries(entries, cents) {
  const groups = new Map();
  for (const e of entries) {
    const key = keyFor(e);
    if (!key || (e.task_id && !e.description.startsWith('#' + key + ' '))) fail(400, 'Ungültige Task-Zuordnung.');
    let g = groups.get(key);
    if (!g) {
      g = { key, description: e.description, day: e.day, minutes: 0, entries: [] };
      groups.set(key, g);
    }
    g.minutes += e.minutes;
    g.day = [g.day, e.day].sort()[0];
    g.entries.push(e);
  }
  return [...groups.values()].map(g => ({ ...g, seconds: g.minutes * 60, amount: price(g.minutes * 60, cents) }));
}

async function sourceLinks(conn, ids, lock = false) {
  const placeholders = ids.map(() => '?').join(',');
  const mapped = await rows(
    conn,
    'SELECT s.source_id,ii.invoice_id,i.customer_id,i.status,i.paid_at,i.invoice_number FROM lagentools_invoice_sources s JOIN invoice_items ii ON ii.id=s.invoice_item_id JOIN invoices i ON i.id=ii.invoice_id WHERE s.source_id IN (' +
      placeholders +
      ')' +
      (lock ? ' FOR UPDATE' : ''),
    ids
  );
  const legacyIds = new Map(ids.map(id => [sourceUuid('entry:' + id), id]));
  const legacy = await rows(
    conn,
    'SELECT e.id,e.entry_date,e.duration_seconds,e.hourly_cents,e.description,e.billable,e.started_at,p.customer_id,ii.invoice_id,i.status,i.paid_at,i.invoice_number FROM time_entries e JOIN project_tasks t ON t.id=e.task_id JOIN customer_projects p ON p.id=t.project_id LEFT JOIN invoice_items ii ON ii.entry_id=e.id LEFT JOIN invoices i ON i.id=ii.invoice_id WHERE e.id IN (' +
      placeholders +
      ')' +
      (lock ? ' FOR UPDATE' : ''),
    [...legacyIds.keys()]
  );
  const known = new Map(legacy.map(e => [legacyIds.get(e.id), e]));
  for (const m of mapped) known.set(m.source_id, m);
  return known;
}

const marker = (e, id) =>
  e?.invoice_id
    ? {
        source_id: id,
        invoice_id: e.invoice_id,
        status: e.paid_at ? 'paid' : e.status,
        invoice_number: e.invoice_number || null
      }
    : { source_id: id, invoice_id: null, status: 'open', invoice_number: null };
export async function lagentoStatuses(db, raw) {
  const { source_ids: ids } = sourceIds.parse(raw);
  if (new Set(ids).size !== ids.length) fail(400, 'Doppelte Quell-IDs.');
  const known = await sourceLinks(db, ids);
  return { statuses: ids.map(id => marker(known.get(id), id)) };
}

// The source ledger records every time even though the invoice has one line per task/rate.
// A unique source_id is the durable duplicate protection; draft item deletion releases the mapping.
export async function importLagentoDraft(db, raw) {
  const { customer_id: customerId, draft_id: draftId, payload } = inputLagentoImport.parse(raw);
  const ids = payload.entries.map(e => e.source_id);
  if (new Set(ids).size !== ids.length) fail(400, 'Doppelte Quell-IDs in der Importdatei.');
  groupEntries(payload.entries, payload.hourly_cents);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const customer = await first(conn, 'SELECT id,name,active FROM customers WHERE id=? FOR UPDATE', [customerId]);
    if (!customer || !customer.active || !/^lagento(?:\b|$)/i.test(customer.name.trim()))
      fail(400, 'Bitte einen aktiven Lagento-Kunden auswählen.');
    const draft = draftId && (await first(conn, 'SELECT * FROM invoices WHERE id=? FOR UPDATE', [draftId]));
    if (draftId && (!draft || draft.customer_id !== customerId || draft.status !== 'draft'))
      fail(409, 'Der ausgewählte Rechnungsentwurf ist nicht mehr verfügbar.');
    const known = await sourceLinks(conn, ids, true);
    const additions = [],
      linked = new Set();
    for (const e of payload.entries) {
      const current = known.get(e.source_id);
      if (current && current.customer_id !== customerId)
        fail(409, 'Quelle ist bereits einem anderen Kunden zugeordnet.');
      if (current?.invoice_id) {
        linked.add(current.invoice_id);
        continue;
      }
      // Old importer may have created independent time records. Do not silently duplicate them.
      if (current)
        fail(
          409,
          'Ein älterer Import liegt als offene Zeit in SiteOps vor. Bitte diese zuerst dort zuordnen oder bereinigen.'
        );
      additions.push(e);
    }
    const skipped = ids.length - additions.length;
    if (!additions.length) {
      await conn.commit();
      return {
        invoice_id: linked.size === 1 ? [...linked][0] : null,
        imported: 0,
        skipped,
        positions: 0,
        existing_invoice_ids: [...linked],
        statuses: ids.map(id => marker(known.get(id), id))
      };
    }
    const existing = draft
      ? await rows(
          conn,
          'SELECT ii.*,e.task_id legacy_task,e.duration_seconds legacy_seconds,(SELECT MIN(s.task_key) FROM lagentools_invoice_sources s WHERE s.invoice_item_id=ii.id) task_key,(SELECT COALESCE(SUM(s.minutes),0) FROM lagentools_invoice_sources s WHERE s.invoice_item_id=ii.id) source_minutes FROM invoice_items ii LEFT JOIN time_entries e ON e.id=ii.entry_id WHERE ii.invoice_id=? FOR UPDATE',
          [draftId]
        )
      : [];
    const groups = groupEntries(additions, payload.hourly_cents);
    const invoiceId = draftId || uuid();
    const legacyTask = sourceUuid('task:' + customerId);
    const matches = g =>
      existing.filter(
        i =>
          Number(i.hourly_cents) === payload.hourly_cents &&
          (i.task_key === g.key || (i.legacy_task === legacyTask && keyFor(i) === g.key))
      );
    const newCount = groups.filter(g => !matches(g).length).length;
    if (existing.length + newCount > 500) fail(400, 'Maximal 500 Rechnungspositionen je Entwurf.');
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
    for (const g of groups) {
      const found = matches(g);
      if (found.length > 1)
        fail(
          409,
          'Mehrere ältere Positionen für denselben Task. Bitte im Entwurf prüfen oder einen neuen Entwurf verwenden.'
        );
      const current = found[0];
      const itemId = current?.id || uuid();
      if (current) {
        const originalSeconds = Number(current.source_minutes) * 60 + Number(current.legacy_seconds || 0);
        const originalAmount = price(originalSeconds, payload.hourly_cents);
        if (
          Number(current.duration_seconds) !== originalSeconds ||
          Number(current.amount_cents) !== originalAmount ||
          current.unit !== 'Std.'
        )
          fail(409, 'Die bestehende Task-Position wurde manuell geändert. Bitte einen neuen Entwurf wählen.');
        const seconds = originalSeconds + g.seconds,
          amount = price(seconds, payload.hourly_cents);
        net += amount - originalAmount;
        await rows(
          conn,
          'UPDATE invoice_items SET entry_date=?,duration_seconds=?,amount_cents=?,quantity=? WHERE id=? AND invoice_id=?',
          [[day(current.entry_date), g.day].sort()[0], seconds, amount, (seconds / 3600).toFixed(6), itemId, invoiceId]
        );
      } else {
        net += g.amount;
        await rows(
          conn,
          'INSERT INTO invoice_items(id,invoice_id,entry_id,description,entry_date,duration_seconds,hourly_cents,amount_cents,quantity,unit,sort_position) VALUES(?,?,NULL,?,?,?,?,?,?,?,?)',
          [
            itemId,
            invoiceId,
            g.description,
            g.day,
            g.seconds,
            payload.hourly_cents,
            g.amount,
            (g.seconds / 3600).toFixed(6),
            'Std.',
            position++
          ]
        );
      }
      await rows(
        conn,
        'INSERT INTO lagentools_invoice_sources(source_id,invoice_item_id,task_key,entry_date,minutes,hourly_cents) VALUES ' +
          g.entries.map(() => ' (?,?,?,?,?,?)').join(','),
        g.entries.flatMap(e => [e.source_id, itemId, g.key, e.day, e.minutes, payload.hourly_cents])
      );
    }
    if (!Number.isSafeInteger(net)) fail(400, 'Rechnungsbetrag ist zu groß.');
    const tax = Math.round(net * 0.19);
    await rows(
      conn,
      'UPDATE invoices SET service_from=?,service_to=?,net_cents=?,tax_cents=?,gross_cents=? WHERE id=?',
      [from, to, net, tax, net + tax, invoiceId]
    );
    await conn.commit();
    return {
      invoice_id: invoiceId,
      imported: additions.length,
      skipped,
      positions: groups.length,
      existing_invoice_ids: [...linked],
      statuses: ids.map(id =>
        known.get(id)?.invoice_id ? marker(known.get(id), id) : marker({ invoice_id: invoiceId, status: 'draft' }, id)
      )
    };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}
