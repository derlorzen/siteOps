import { renderAiUsage } from '../../lib/ai-usage-ui.mjs';
import { registerCalendarBridgeRoutes } from '../../lib/calendar-bridge.mjs';
import { capability } from '../../lib/capability-route.mjs';
import { renderJarvis } from '../../lib/jarvis-ui.mjs';
import { registerJarvisApi } from '../../lib/jarvis.mjs';
import { collectJobs, registerOperationsHub } from '../../lib/operations-hub.mjs';
import { renderWebsiteList, renderWorkHome } from '../../lib/product-ui.mjs';
import { registerProjectOverviewRoutes } from '../../lib/project-overview.mjs';
import { registerProjectReview } from '../../lib/project-review.mjs';
import { registerToolsRoutes } from '../../lib/tools.mjs';
import { registerWorkspaceActivityRoutes } from '../../lib/workspace-activity.mjs';
import { registerWorkspaceSearchRoutes } from '../../lib/workspace-search.mjs';
import { cfg } from '../core/config.mjs';
import { db, q } from '../core/database.mjs';
import { page } from '../core/page.mjs';
import { decrypt, encrypt } from '../core/secrets.mjs';
import {
  aiUsage,
  calendarBridge,
  coolifyService,
  projectOverview,
  toolsService,
  workspaceActivity,
  workspaceOverview,
  workspaceSearch
} from '../core/services.mjs';
import { browserRunnerTest } from '../synthetics/runner.mjs';

export function registerWorkspaceRoutes(app) {
  app.get('/', async (_r, reply) => {
    const [data, jobs, invoices] = await Promise.all([
      workspaceOverview.overview(),
      collectJobs(db).catch(() => null),
      db
        .query("SELECT COUNT(*) n FROM invoices WHERE status='issued'")
        .then(([rows]) => rows[0].n)
        .catch(() => null)
    ]);
    return reply.type('text/html').send(page('Arbeitszentrale', renderWorkHome({ ...data, jobs, invoices })));
  });
  app.get('/jarvis', async (_req, reply) => reply.type('text/html').send(page('Jarvis', renderJarvis())));
  registerJarvisApi(app, { q });
  app.get('/websites', async (req, reply) =>
    reply.type('text/html').send(page('Websites', renderWebsiteList(await workspaceOverview.portfolio(req.query))))
  );
  app.get('/api/workspace/overview', capability('workspace_overview'), () => workspaceOverview.overview());
  app.get('/api/workspace/websites', capability('websites_search'), req => workspaceOverview.portfolio(req.query));
  app.get('/ai', async (_req, reply) =>
    reply.type('text/html').send(page('KI & Kosten', renderAiUsage(await aiUsage.overview())))
  );
  app.get('/api/ai/usage', capability('ai_usage_get'), () => aiUsage.overview());
  app.put('/api/ai/limits', capability('ai_limits_update'), req => aiUsage.configure(req.body));
  registerOperationsHub(app, { db, page, browserRunnerTest, coolify: coolifyService });
  registerToolsRoutes(app, { db, page, publicBaseUrl: () => cfg.publicBaseUrl, service: toolsService });
  registerCalendarBridgeRoutes(app, { service: calendarBridge, page, publicBaseUrl: () => cfg.publicBaseUrl });
  registerWorkspaceSearchRoutes(app, workspaceSearch);
  registerProjectOverviewRoutes(app, projectOverview);
  registerProjectReview(app, { db, overview: projectOverview, encrypt, decrypt, page });
  registerWorkspaceActivityRoutes(app, workspaceActivity);
}
