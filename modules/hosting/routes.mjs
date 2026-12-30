import { registerActionRoutes } from '../../lib/actions.mjs';
import { renderAllInklWorkspace } from '../../lib/allinkl-ui.mjs';
import { PROVIDER_SETUP, capability, dashboardOnly } from '../../lib/capability-route.mjs';
import { registerConnectionProfileRoutes } from '../../lib/connection-profiles.mjs';
import { cfg } from '../core/config.mjs';
import { esc } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { allInklService, connectionProfiles } from '../core/services.mjs';
import { hostingActions } from './actions.mjs';

export function registerHostingRoutes(app) {
  registerActionRoutes(app, hostingActions);
  app.addHook('preHandler', async (req, reply) => {
    if (
      !['/api/hosting/allinkl/', '/api/website-factory/', '/api/coolify/'].some(prefix => req.url.startsWith(prefix)) ||
      ['GET', 'HEAD'].includes(req.method)
    )
      return;
    if (!String(req.headers['content-type'] || '').startsWith('application/json') && req.method !== 'DELETE')
      return reply.code(415).send({ error: 'JSON erforderlich.' });
    if (req.headers.origin && req.headers.origin !== new URL(cfg.publicBaseUrl).origin)
      return reply.code(403).send({ error: 'Fremde Herkunft abgelehnt.' });
  });
  app.get('/hosting', async (_req, reply) => {
    const [accounts, profiles] = await Promise.all([allInklService.list(), connectionProfiles.list()]);
    return reply
      .type('text/html')
      .send(
        page(
          'Hosting & DNS',
          renderAllInklWorkspace(accounts, profiles, esc) + '<script defer src="/assets/allinkl.js"></script>'
        )
      );
  });

  app.post('/api/hosting/allinkl/accounts', dashboardOnly(PROVIDER_SETUP), req => allInklService.add(req.body));
  app.delete('/api/hosting/allinkl/accounts/:id', dashboardOnly(PROVIDER_SETUP), req =>
    allInklService.remove(req.params.id)
  );

  app.post('/api/hosting/allinkl/accounts/:id/dns', capability('allinkl_dns_add'), req =>
    allInklService.addRecord(req.params.id, req.body)
  );
  app.put('/api/hosting/allinkl/accounts/:id/dns/:recordId', capability('allinkl_dns_update'), req =>
    allInklService.updateRecord(req.params.id, req.params.recordId, req.body)
  );
  app.delete('/api/hosting/allinkl/accounts/:id/dns/:recordId', capability('allinkl_dns_remove'), req =>
    allInklService.removeRecord(req.params.id, req.query.zone, req.params.recordId)
  );

  registerConnectionProfileRoutes(app, connectionProfiles, () => new URL(cfg.publicBaseUrl).origin);
}
