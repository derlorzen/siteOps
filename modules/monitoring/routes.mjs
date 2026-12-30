import { listIncidents, getIncident, incidentPage } from './incidents.mjs';
import { checkSiteNow, listMonitorChecks, processMonitor } from './monitor.mjs';
import { getSite } from '../websites/sites.mjs';

export function registerMonitoringRoutes(app) {
  app.post('/api/sites/:site/status', async req => checkSiteNow(await getSite(req.params.site)));
  app.get('/api/sites/:site/monitor-checks', async req =>
    listMonitorChecks(req.params.site, Math.min(200, Math.max(1, Number(req.query?.limit || 50))))
  );
  app.get('/api/sites/:site/incidents', async req =>
    listIncidents(req.params.site, Math.min(100, Math.max(1, Number(req.query?.limit || 30))))
  );
  app.get('/api/incidents/:id', async req => getIncident(req.params.id, req.query));
  app.post('/api/sites/:site/check', async req => processMonitor(await getSite(req.params.site)));
  app.get('/incidents/:id', async (req, reply) =>
    reply.type('text/html').send(await incidentPage(req.params.id, req.query))
  );
}
