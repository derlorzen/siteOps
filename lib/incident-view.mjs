import { diagnose } from './monitor-diagnosis.mjs';
import { escapeHtml as esc } from './product-ui.mjs';
import * as z from 'zod/v4';
const pageSize = 50;
export async function readIncident(q, incidentId, options = {}) {
  const id = z.uuid().parse(incidentId);
  const offset = z.coerce
    .number()
    .int()
    .min(0)
    .max(100000000)
    .parse(options.offset ?? 0);
  const incident = (
    await q('SELECT i.*,s.slug,s.domain FROM incidents i JOIN sites s ON s.id=i.site_id WHERE i.id=?', [id])
  ).rows[0];
  if (!incident) throw Object.assign(Error('Vorfall nicht gefunden'), { statusCode: 404 });
  const [
    { rows: events },
    {
      rows: [summary]
    },
    {
      rows: [latest]
    }
  ] = await Promise.all([
    q(
      'SELECT id,event_type,details,created_at FROM incident_events WHERE incident_id=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?',
      [id, pageSize, offset]
    ),
    q("SELECT COUNT(*) total,SUM(event_type='check_failed') repeats FROM incident_events WHERE incident_id=?", [id]),
    q(
      "SELECT details FROM incident_events WHERE incident_id=? AND event_type IN ('check_failed','opened') ORDER BY created_at DESC,id DESC LIMIT 1",
      [id]
    )
  ]);
  const total = Number(summary.total);
  return {
    ...incident,
    events,
    total,
    offset,
    repeats: Number(summary.repeats || 0),
    next_offset: offset + pageSize < total ? offset + pageSize : null,
    diagnosis: diagnose(latest?.details || incident.details)
  };
}
export function renderIncident(i, format) {
  const labels = {
    opened: 'Geöffnet',
    check_failed: 'Erneut fehlgeschlagen',
    alert: 'Benachrichtigung',
    recovered: 'Behoben',
    repeat_alert: 'Erinnerung',
    recovery_alert: 'Entwarnung'
  };
  const link = (offset, label) => `<a class="btn ghost" href="?offset=${offset}">${label}</a>`;
  const d = i.diagnosis;
  const rows = i.events
    .map(
      e =>
        `<details class="ops-event"><summary><time>${esc(format(e.created_at))}</time> ${esc(labels[e.event_type] || e.event_type)}${e.event_type === 'check_failed' ? ' · ' + esc(diagnose(e.details).reason) : ''}</summary><pre class="event-json">${esc(JSON.stringify(e.details ?? {}, null, 2))}</pre></details>`
    )
    .join('');
  return `<a class="backlink" href="/sites/${encodeURIComponent(i.slug)}#history">← ${esc(i.domain)}</a>
 <header><div><h1>${i.status === 'open' ? 'Offener Vorfall' : 'Behobener Vorfall'} · ${esc(i.domain)}</h1><p>Beginn ${esc(format(i.created_at))}${i.resolved_at ? ' · Ende ' + esc(format(i.resolved_at)) : ''}</p></div><button onclick="siteOpsCopyPrompt({kind:'incident',id:'${i.id}'},this)">Fix-Prompt kopieren</button></header>
 <section><h2>Letzter Fehler · ${esc(d.reason)}</h2><p>${esc(d.http)} · ${esc(d.hint)}</p><a href="/sites/${encodeURIComponent(i.slug)}#settings">Prüfregeln öffnen</a></section>
 <section><h2>${i.total.toLocaleString('de-DE')} Ereignisse · ${i.repeats.toLocaleString('de-DE')} Wiederholungen</h2><p>Neueste zuerst · Technische Details durch Aufklappen anzeigen.</p>
 ${rows || '<p>Keine Ereignisse auf dieser Seite.</p>'}
 <div class="ui-pagination">${i.offset ? link(Math.max(0, i.offset - pageSize), 'Neuere') : ''}<span>${i.events.length ? i.offset + 1 : 0}–${i.events.length ? i.offset + i.events.length : 0} von ${i.total}</span>${i.next_offset == null ? '' : link(i.next_offset, 'Ältere')}</div></section>`;
}
