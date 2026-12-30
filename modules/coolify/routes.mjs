import { registerActionRoutes } from '../../lib/actions.mjs';
import { PROVIDER_SETUP, capability, dashboardOnly } from '../../lib/capability-route.mjs';
import { registerCoolifyDeploymentRoutes } from '../../lib/coolify-deployer-api.mjs';
import { renderCoolifyDeployer } from '../../lib/coolify-deployer-ui.mjs';
import { renderCoolifyWorkspace } from '../../lib/coolify-ui.mjs';
import { buildInfo } from '../core/config.mjs';
import { db } from '../core/database.mjs';
import { esc } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { coolifyDeployer, coolifyService } from '../core/services.mjs';
import { coolifyActions } from './actions.mjs';

export function registerCoolifyRoutes(app) {
  registerActionRoutes(app, coolifyActions);
  registerCoolifyDeploymentRoutes(app, coolifyDeployer);
  app.get('/coolify', async (_req, reply) => {
    const [connections, instances, [siteopsProjects]] = await Promise.all([
      coolifyService.listConnections(),
      coolifyService.instances(),
      db.query('SELECT id,name FROM customer_projects ORDER BY name')
    ]);
    return reply
      .type('text/html')
      .send(
        page(
          'Coolify & Supabase',
          renderCoolifyDeployer(connections, siteopsProjects, esc) +
            renderCoolifyWorkspace(connections, instances, esc, siteopsProjects) +
            '<script defer src="/assets/coolify-deployer.js?v=' +
            encodeURIComponent(buildInfo.build) +
            '"></script>' +
            '<script defer src="/assets/coolify.js?v=' +
            buildInfo.build +
            '"></script>'
        )
      );
  });

  app.post('/api/coolify/connections', dashboardOnly(PROVIDER_SETUP), req => coolifyService.addConnection(req.body));
  app.put('/api/coolify/connections/:id', dashboardOnly(PROVIDER_SETUP), req =>
    coolifyService.updateConnection(req.params.id, req.body)
  );

  app.post(
    '/api/coolify/commands',
    dashboardOnly(
      'Vertrauensgrenze: Nur Administratoren definieren die ausführbaren Remote-Befehle. MCP darf die erlaubte Befehlsliste nicht selbst erweitern.'
    ),
    req => coolifyService.defineCommand(req.body)
  );
  app.delete(
    '/api/coolify/commands/:id',
    dashboardOnly('Administrative Änderung der Remote-Befehlsfreigaben bleibt im Dashboard.'),
    req => coolifyService.deleteCommand(req.params.id)
  );

  app.get('/api/coolify/connections/:id/applications/:uuid/logs', capability('coolify_app_logs'), async req =>
    coolifyDeployer.maskApplicationLogs(
      req.params.id,
      req.params.uuid,
      await coolifyService.logs({
        connectionId: req.params.id,
        applicationUuid: req.params.uuid,
        lines: req.query?.lines ? Number(req.query.lines) : undefined,
        serviceName: req.query?.serviceName
      })
    )
  );
}
