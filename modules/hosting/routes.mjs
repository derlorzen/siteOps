import { renderAllInklWorkspace } from '../../lib/allinkl-ui.mjs';
import { registerConnectionProfileRoutes } from '../../lib/connection-profiles.mjs';
import { cfg } from '../core/config.mjs';
import { esc } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { allInklService, connectionProfiles, sslService } from '../core/services.mjs';

export function registerHostingRoutes(app) {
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
  app.get('/api/hosting/allinkl/accounts', () => allInklService.list());
  app.post('/api/hosting/allinkl/accounts', req => allInklService.add(req.body));
  app.delete('/api/hosting/allinkl/accounts/:id', req => allInklService.remove(req.params.id));
  app.get('/api/hosting/allinkl/accounts/:id/domains', req => allInklService.domains(req.params.id));
  app.get('/api/hosting/allinkl/accounts/:id/diagnostics', req =>
    allInklService.diagnostics(req.params.id, req.query?.zone)
  );
  app.get('/api/hosting/allinkl/accounts/:id/subdomains', req => allInklService.subdomains(req.params.id));
  app.get('/api/hosting/allinkl/accounts/:id/dns', req => allInklService.records(req.params.id, req.query.zone));
  app.post('/api/hosting/allinkl/accounts/:id/dns', req => allInklService.addRecord(req.params.id, req.body));
  app.put('/api/hosting/allinkl/accounts/:id/dns/:recordId', req =>
    allInklService.updateRecord(req.params.id, req.params.recordId, req.body)
  );
  app.delete('/api/hosting/allinkl/accounts/:id/dns/:recordId', req =>
    allInklService.removeRecord(req.params.id, req.query.zone, req.params.recordId)
  );
  app.post('/api/hosting/allinkl/provision', req => allInklService.provision(req.body));
  app.get('/api/hosting/allinkl/ssl/diagnostics', req => sslService.diagnose(req.query.accountId, req.query.hostname));
  app.get('/api/hosting/allinkl/ssl', () => sslService.list());
  app.get('/api/hosting/allinkl/ssl/:hostname', req => sslService.status(req.params.hostname));
  app.post('/api/hosting/allinkl/ssl', req => sslService.enqueue(req.body));
  app.delete('/api/hosting/allinkl/ssl/:hostname', req => sslService.remove(req.params.hostname));
  registerConnectionProfileRoutes(app, connectionProfiles, () => new URL(cfg.publicBaseUrl).origin);
}
