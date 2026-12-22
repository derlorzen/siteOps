import { randomBytes, createHash } from 'node:crypto';
import * as z from 'zod/v4';
import { escapeHtml as e, pageHeading } from './product-ui.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const taskLabel = {
  done: 'Erledigt',
  doing: 'In Arbeit',
  open: 'Offen',
  todo: 'Offen',
  blocked: 'Rückfrage',
  in_progress: 'In Arbeit'
};
export function reviewOptions(data, tasks) {
  return [
    ...data.sites.map(s => ({ key: 's-' + s.id, line: 'Website · ' + s.domain + ' · ' + s.status.label })),
    ...tasks.map(t => ({
      key: 't-' + t.id,
      line: 'Aufgabe · ' + t.name + ' · ' + (taskLabel[t.status] || 'In Bearbeitung')
    })),
    ...data.invoices
      .filter(i => ['issued', 'paid'].includes(i.status) && i.invoice_number)
      .map(i => ({
        key: 'i-' + i.id,
        line:
          'Rechnung ' +
          i.invoice_number +
          ' · Projektanteil netto ' +
          (Number(i.project_net_cents) / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }) +
          ' · ' +
          (i.status === 'paid' ? 'bezahlt' : 'offen')
      }))
  ];
}
const feedback = { approved: 'Freigegeben', changes: 'Änderung gewünscht' };
export function registerProjectReview(app, { db, overview, encrypt, decrypt, page }) {
  const path = '/billing/projects/:id/share';
  async function detail(id) {
    const [data, [tasks]] = await Promise.all([
      overview.get(id),
      db.query('SELECT id,name,status FROM project_tasks WHERE project_id=? ORDER BY created_at DESC LIMIT 100', [id])
    ]);
    return { title: data.project.name, rows: reviewOptions(data, tasks) };
  }
  app.get(path, async (req, reply) => {
    const id = z.uuid().parse(req.params.id);
    const [{ title, rows }, [[existing]]] = await Promise.all([
      detail(id),
      db.query('SELECT expires_at,response FROM project_reviews WHERE project_id=? AND expires_at>NOW()', [id])
    ]);
    const form =
      pageHeading('Kundenansicht', title, '<a class="btn ghost" href="/billing/projects/' + id + '">Zum Projekt</a>') +
      (existing
        ? '<section class="hub-box"><h2>Aktive Freigabe</h2><p>Bis ' +
          e(new Date(existing.expires_at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })) +
          ' · ' +
          e(feedback[existing.response] || 'Rückmeldung offen') +
          '</p><button class="ghost" id="revokeReview">Link widerrufen</button></section>'
        : '') +
      '<section class="hub-box"><h2>Inhalte auswählen</h2><p>Wer den Link hat, kann den Projektnamen und die markierten Zeilen sieben Tage lang sehen und einmal Rückmeldung geben. Der Stand bleibt unverändert. Ein neuer Link ersetzt den bisherigen. Es wird keine Nachricht versendet.</p><form id="reviewForm">' +
      rows
        .map(
          r =>
            '<label class="hub-item"><input type="checkbox" name="entry" style="width:auto" value="' +
            e(r.key) +
            '"><span>' +
            e(r.line) +
            '</span></label>'
        )
        .join('') +
      '<button type="submit">Auswahl prüfen</button></form><pre hidden id="reviewPreview" style="white-space:pre-wrap"></pre><button hidden id="shareReview">Link für diese Auswahl erstellen</button><p role="status" id="reviewNotice"></p><input hidden id="reviewLink" aria-label="Kundenlink" readonly></section><script defer src="/assets/project-review.js"></script>';
    return reply.type('text/html').send(page('Kundenansicht', form));
  });
  app.delete(path, async req => {
    await db.query('DELETE FROM project_reviews WHERE project_id=?', [z.uuid().parse(req.params.id)]);
    return { ok: true };
  });
  app.post(path, async (req, reply) => {
    const id = z.uuid().parse(req.params.id);
    const { keys, preview } = z
      .object({ keys: z.array(z.string().max(42)).min(1).max(250), preview: z.string().optional() })
      .strict()
      .parse(req.body);
    const { title, rows } = await detail(id);
    const lines = rows.filter(x => keys.includes(x.key)).map(x => x.line);
    if (lines.length !== keys.length) return reply.code(409).send({ message: 'Inhalte geändert. Bitte neu laden.' });
    const content = [title, ...lines].join('\n\n');
    if (!preview) return { content };
    if (preview !== content) return reply.code(409).send({ message: 'Stand geändert. Auswahl erneut prüfen.' });
    const token = randomBytes(32).toString('base64url');
    await db.query(
      'INSERT INTO project_reviews(project_id,token_hash,payload,expires_at) VALUES(?,?,?,DATE_ADD(NOW(),INTERVAL 7 DAY)) ON DUPLICATE KEY UPDATE token_hash=VALUES(token_hash),payload=VALUES(payload),expires_at=VALUES(expires_at),response=NULL,responded_at=NULL',
      [id, hash(token), encrypt({ content })]
    );
    return { token };
  });
  app.get('/project-review', (_req, reply) =>
    reply
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Robots-Tag', 'noindex, nofollow')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
      )
      .type('text/html')
      .send(
        `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Projektstand</title><link rel="stylesheet" href="/assets/workspace-shell.css"></head><body class="siteops-workspace"><main id="sharedProject" class="hub-box"><h1>Projektstand</h1><p id="reviewText"></p><p id="reviewNotice" role="status">Lade Freigabe …</p><div hidden id="reviewDecisions"><button data-response="approved">Stand freigeben</button> <button data-response="changes">Änderung anfordern</button></div></main><script src="/assets/project-review.js"></script></body></html>`
      )
  );
  app.post(
    '/project-review/read',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, bodyLimit: 512 },
    async (req, reply) => {
      const token = req.headers['x-project-review'];
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token))
        return reply.code(404).send({ message: 'Freigabe nicht verfügbar.' });
      const { response } = z
        .object({ response: z.enum(['approved', 'changes']).optional() })
        .strict()
        .parse(req.body);
      const digest = hash(token);
      if (response)
        await db.query(
          'UPDATE project_reviews SET response=?,responded_at=NOW() WHERE token_hash=? AND expires_at>NOW() AND response IS NULL',
          [response, digest]
        );
      const [[row]] = await db.query(
        'SELECT payload,response FROM project_reviews WHERE token_hash=? AND expires_at>NOW()',
        [digest]
      );
      if (!row) return reply.code(404).send({ message: 'Der Link ist abgelaufen oder nicht mehr gültig.' });
      return { content: decrypt(row.payload).content, response: feedback[row.response] || null };
    }
  );
}
