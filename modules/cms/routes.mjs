import * as z from 'zod/v4';
import { registerActionRoutes } from '../../lib/actions.mjs';
import { dashboardOnly } from '../../lib/capability-route.mjs';
import { renderCmsWorkspace } from '../../lib/lorzcms-workspace.mjs';
import { cfg } from '../core/config.mjs';
import { esc } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { allInklService, billingController, cmsController, siteProjectService } from '../core/services.mjs';
import { cmsActions } from './actions.mjs';

export function registerCmsRoutes(app) {
  registerActionRoutes(app, cmsActions);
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

  app.post(
    '/api/lorzcms/releases',
    dashboardOnly(
      'Neue ausführbare Releasearchive werden nur nach manueller Artefaktprüfung im Dashboard registriert. MCP installiert und aktualisiert bereits bekannte Releases.',
      { approval: true },
      { bodyLimit: 18 * 1024 * 1024 }
    ),
    async req => cmsController.importRelease(req.body)
  );

  app.post(
    '/api/lorzcms/installations/:id/admin-recovery',
    dashboardOnly(
      'Persönliche Wiederherstellung: Das neue temporäre Passwort wird ausschließlich im geschützten Dashboard angezeigt. cms_admin_recovery liefert den Einstieg, setzt aber kein Passwort zurück und gibt keine Zugangsdaten an Agenten aus.',
      { approval: true }
    ),
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      return cmsController.resetAdminPassword(z.uuid().parse(req.params.id));
    }
  );
  app.post(
    '/api/lorzcms/installations/:id/resume',
    dashboardOnly(
      'Erneute Hinterlegung von Installations-Zugangsdaten erfolgt nur im Dashboard. MCP verwendet cms_job_retry für vorhandene wiederaufnehmbare Aufträge.',
      { approval: true }
    ),
    async (req, reply) => reply.code(202).send(await cmsController.resumeIncomplete(z.uuid().parse(req.params.id)))
  );
}
