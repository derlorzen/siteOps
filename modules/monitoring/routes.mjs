import { registerActionRoutes } from '../../lib/actions.mjs';
import { capability } from '../../lib/capability-route.mjs';
import { monitoringActions } from './actions.mjs';
import { getIncident, incidentPage } from './incidents.mjs';

export function registerMonitoringRoutes(app) {
  registerActionRoutes(app, monitoringActions);

  app.get('/api/incidents/:id', capability('incident_get'), async req => getIncident(req.params.id, req.query));

  app.get('/incidents/:id', async (req, reply) =>
    reply.type('text/html').send(await incidentPage(req.params.id, req.query))
  );
}
