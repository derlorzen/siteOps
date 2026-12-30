import { readIncident, renderIncident } from '../../lib/incident-view.mjs';
import { q } from '../core/database.mjs';
import { fmtDateTime } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { getSite } from '../websites/sites.mjs';

export async function incidentEvent(incidentId, siteId, eventType, details) {
  await q('insert into incident_events(incident_id,site_id,event_type,details) values(?,?,?,?)', [
    incidentId,
    siteId,
    eventType,
    details ? JSON.stringify(details) : null
  ]);
}
export async function listIncidents(siteId, limit = 50) {
  const site = await getSite(siteId);
  return (
    await q(
      'select id,status,title,details,created_at,resolved_at from incidents where site_id=? order by created_at desc limit ?',
      [site.id, limit]
    )
  ).rows;
}
export const getIncident = (id, options) => readIncident(q, id, options);
export async function incidentPage(id, options) {
  return page('Vorfall', renderIncident(await getIncident(id, options), fmtDateTime));
}
