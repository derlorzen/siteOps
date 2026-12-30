import * as z from 'zod/v4';
import { renderCmsWorkspace } from '../../lib/lorzcms-workspace.mjs';
import { cfg } from '../core/config.mjs';
import { esc } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import {
  cmsController,
  billingController,
  siteProjectService,
  allInklService,
  websiteFactory
} from '../core/services.mjs';

export function registerCmsRoutes(app) {
  async function cmsWorkspacePage(reply, view = 'sites', installationId = null) {
    const [overview, projects, siteLinks, hostingAccounts] = await Promise.all([
      cmsController.overview(),
      billingController.projects(),
      siteProjectService.list(),
      allInklService.list()
    ]);
    return reply
      .type('text/html')
      .send(
        page(
          'LorzCMS',
          renderCmsWorkspace({ ...overview, projects, siteLinks, hostingAccounts }, esc, view, installationId)
        )
      );
  }
  app.get('/lorzcms', async (_r, reply) => cmsWorkspacePage(reply));
  app.get('/lorzcms/installations/:id', async (req, reply) =>
    cmsWorkspacePage(reply, 'installation', z.uuid().parse(req.params.id))
  );
  for (const view of ['new', 'connect', 'updates', 'releases', 'jobs']) {
    app.get('/lorzcms/' + view, async (_r, reply) => cmsWorkspacePage(reply, view));
  }
  app.addHook('preHandler', async (req, reply) => {
    if (!req.url.startsWith('/api/lorzcms/') || req.method === 'GET') return;
    if (!String(req.headers['content-type'] || '').startsWith('application/json'))
      return reply.code(415).send({ error: 'JSON erforderlich.' });
    if (req.headers.origin && req.headers.origin !== new URL(cfg.publicBaseUrl).origin)
      return reply.code(403).send({ error: 'Fremde Herkunft abgelehnt.' });
  });
  app.get('/api/lorzcms/overview', async () => cmsController.overview());
  app.post('/api/lorzcms/releases/bundled', async () => cmsController.publishBundled());
  app.post('/api/lorzcms/releases', { bodyLimit: 18 * 1024 * 1024 }, async req =>
    cmsController.importRelease(req.body)
  );
  app.post('/api/lorzcms/installations', async (req, reply) =>
    reply.code(202).send(await cmsController.create(req.body))
  );
  app.post('/api/lorzcms/installations/attach', async (req, reply) =>
    reply.code(202).send(await cmsController.attach(req.body))
  );
  app.post('/api/lorzcms/updates', async (req, reply) => reply.code(202).send(await cmsController.schedule(req.body)));
  app.post('/api/lorzcms/installations/:id/inspect', async req => cmsController.inspect(z.uuid().parse(req.params.id)));
  app.post('/api/lorzcms/installations/:id/admin-recovery', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return cmsController.resetAdminPassword(z.uuid().parse(req.params.id));
  });
  app.post('/api/lorzcms/installations/:id/resume', async (req, reply) =>
    reply.code(202).send(await cmsController.resumeIncomplete(z.uuid().parse(req.params.id)))
  );
  app.post('/api/lorzcms/jobs/:id/rollback', async req =>
    cmsController.rollback(
      z.uuid().parse(req.params.id),
      z.iso.datetime({ offset: true }).optional().parse(req.body?.runAt)
    )
  );
  app.post('/api/lorzcms/jobs/:id/cancel', async req => cmsController.cancel(z.uuid().parse(req.params.id)));
  app.post('/api/lorzcms/jobs/:id/retry', async req => cmsController.retry(z.uuid().parse(req.params.id)));
  app.post('/api/website-factory/plan', req => websiteFactory.plan(req.body));
  app.post('/api/website-factory/create', req => websiteFactory.create(req.body));
  app.get('/api/website-factory/:installationId', req => websiteFactory.status(req.params.installationId));
}
