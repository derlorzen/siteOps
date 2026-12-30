import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import * as z from 'zod/v4';
import { publicError } from '../../lib/capability-registry.mjs';
import { registerHttpActionGuard } from '../../lib/http-action-guard.mjs';
import { registerBackupRoutes } from '../backup/routes.mjs';
import { registerBillingArea } from '../billing/routes.mjs';
import { registerCmsRoutes } from '../cms/routes.mjs';
import { registerLorzoBaseArea } from '../coolify/lorzobase.mjs';
import { registerCoolifyRoutes } from '../coolify/routes.mjs';
import { cfg } from '../core/config.mjs';
import { db } from '../core/database.mjs';
import { migrate } from '../core/migrations.mjs';
import { actionApprovals } from '../core/services.mjs';
import { registerHostingRoutes } from '../hosting/routes.mjs';
import { registerAssetRoutes } from './assets.mjs';
import { registerHealthRoutes } from './health.mjs';
import { registerSessionRoutes } from './session-routes.mjs';
import { startWorkers } from './workers.mjs';
import { approvalState } from '../mcp/registry.mjs';
import { registerMcpRoutes } from '../mcp/routes.mjs';
import { mcpServer } from '../mcp/server.mjs';
import { registerMediaRoutes } from '../media/routes.mjs';
import { registerMonitoringRoutes } from '../monitoring/routes.mjs';
import { registerOauthRoutes } from '../oauth/routes.mjs';
import { registerSeoRoutes } from '../seo/routes.mjs';
import { registerSettingsRoutes } from '../settings/routes.mjs';
import { loadSavedConfig } from '../settings/settings.mjs';
import { registerSyntheticsRoutes } from '../synthetics/routes.mjs';
import { registerWebsiteRoutes } from '../websites/routes.mjs';
import { registerWorkspaceRoutes } from '../workspace/routes.mjs';

async function openDatabase() {
  try {
    await migrate();
    await loadSavedConfig();
    return { databaseReady: true, databaseError: null };
  } catch (e) {
    console.error('database startup', e);
    return { databaseReady: false, databaseError: String(e?.message || e) };
  }
}
export async function buildApplication({ initialize = true, routeObserver } = {}) {
  const { databaseReady, databaseError } = initialize
    ? await openDatabase()
    : { databaseReady: false, databaseError: null };
  const app = Fastify({ logger: true, bodyLimit: 8 * 1024 * 1024 });
  if (routeObserver) app.addHook('onRoute', routeObserver);
  const tools = new Map(
    mcpServer()
      .siteopsCapabilities()
      .map(tool => [tool.name, tool.approval])
  );
  registerHttpActionGuard(app, {
    approvals: actionApprovals,
    state: approvalState,
    approvalMode: cfg.approvalMode,
    toolNeedsApproval: name => tools.get(name)
  });
  app.setErrorHandler((error, req, reply) => {
    const status = error instanceof z.ZodError ? 422 : Number(error.statusCode || 500);
    if (status >= 500) req.log.error({ code: error.code, path: req.routeOptions?.url }, 'SiteOps request failed');
    const detail = publicError(error);
    return reply
      .code(status)
      .send({ error: detail.code, message: detail.message + ' ' + detail.next_action, fields: detail.fields });
  });
  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: '1 minute',
    allowList: req => {
      const path = req.url.split('?')[0];
      return path === '/health' || path === '/ready' || path.startsWith('/assets/');
    }
  });
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body)));
    } catch (e) {
      done(e);
    }
  });
  registerHealthRoutes(app, { databaseReady, databaseError });
  registerAssetRoutes(app);
  registerSessionRoutes(app);
  registerOauthRoutes(app);
  registerMcpRoutes(app);
  registerWorkspaceRoutes(app);
  registerCmsRoutes(app);
  registerBillingArea(app);
  registerMediaRoutes(app);
  registerCoolifyRoutes(app);
  const lorzoBase = registerLorzoBaseArea(app);
  registerHostingRoutes(app);
  registerWebsiteRoutes(app);
  registerMonitoringRoutes(app);
  registerBackupRoutes(app);
  registerSeoRoutes(app);
  registerSyntheticsRoutes(app);
  registerSettingsRoutes(app);
  if (databaseReady) startWorkers(app, { lorzoBase });
  return app;
}
export async function start() {
  const app = await buildApplication();
  await app.listen({ host: cfg.host, port: cfg.port });
  app.log.info({ port: cfg.port, host: cfg.host }, 'SiteOps listening');
  // A rollout sends SIGTERM and kills the container about ten seconds later. Until then finish
  // open requests and the current round of each worker instead of breaking off in the middle.
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, async () => {
      setTimeout(() => process.exit(0), 8000).unref();
      await app.close();
      await db.end();
      process.exit(0);
    });
}
