import { registerCoolifyDeploymentRoutes } from '../../lib/coolify-deployer-api.mjs';
import { renderCoolifyDeployer } from '../../lib/coolify-deployer-ui.mjs';
import { renderCoolifyWorkspace } from '../../lib/coolify-ui.mjs';
import { buildInfo } from '../core/config.mjs';
import { db } from '../core/database.mjs';
import { esc } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { coolifyDeployer, coolifyService } from '../core/services.mjs';

export function registerCoolifyRoutes(app) {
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
  app.get('/api/coolify/connections', () => coolifyService.listConnections());
  app.post('/api/coolify/connections', req => coolifyService.addConnection(req.body));
  app.put('/api/coolify/connections/:id', req => coolifyService.updateConnection(req.params.id, req.body));
  app.get('/api/coolify/connections/:id/info', req => coolifyService.connectionInfo(req.params.id));
  app.get('/api/coolify/connections/:id/services', req => coolifyService.remoteServices(req.params.id));
  app.get('/api/coolify/connections/:id/services/:uuid', req =>
    coolifyService.remoteServiceInfo(req.params.id, req.params.uuid)
  );
  app.get('/api/coolify/connections/:id/projects', req => coolifyService.projects(req.params.id));
  app.get('/api/coolify/connections/:id/sources', req => coolifyService.sources(req.params.id));
  app.post('/api/coolify/projects', req => coolifyService.createProject(req.body));
  app.get('/api/coolify/connections/:id/applications', req => coolifyService.applications(req.params.id));
  app.get('/api/coolify/connections/:id/applications/:uuid', req =>
    coolifyService.applicationInfo(req.params.id, req.params.uuid)
  );
  app.post('/api/coolify/applications', req => coolifyService.createApplication(req.body));
  app.post('/api/coolify/applications/:uuid/deploy', req =>
    coolifyService.deployApplication({ connectionId: req.body?.connectionId, applicationUuid: req.params.uuid })
  );
  app.get('/api/coolify/connections/:id/commands', req =>
    coolifyService.listCommands({ connectionId: req.params.id, applicationUuid: req.query?.applicationUuid })
  );
  app.post('/api/coolify/commands', req => coolifyService.defineCommand(req.body));
  app.delete('/api/coolify/commands/:id', req => coolifyService.deleteCommand(req.params.id));
  app.post('/api/coolify/commands/run', req => coolifyService.runCommand(req.body));
  app.get('/api/coolify/connections/:id/applications/:uuid/logs', async req =>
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
  app.post('/api/coolify/applications/:uuid/restart', req =>
    coolifyService.restart({ connectionId: req.body?.connectionId, applicationUuid: req.params.uuid })
  );
  app.get('/api/coolify/supabase', () => coolifyService.instances());
  app.post('/api/coolify/supabase', (req, reply) =>
    coolifyService.enqueue(req.body).then(item => reply.code(202).send(item))
  );
  app.get('/api/coolify/supabase/:id', req => coolifyService.status(req.params.id));
  app.post('/api/coolify/supabase/:id/retry', req => coolifyService.retry(req.params.id));
}
