import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import * as z from 'zod/v4';
import { waitForDatabase } from '../../lib/database-startup.mjs';
import { missingPage } from '../../lib/dashboard-session.mjs';
import { securityCenter } from '../../lib/security-center.mjs';
import { registerWorkspaceHttp, requestLogger } from '../../lib/workspace-http.mjs';
import { publicError } from '../../lib/capability-registry.mjs';
import { registerHttpActionGuard } from '../../lib/http-action-guard.mjs';
import { registerBackupRoutes } from '../backup/routes.mjs';
import { registerBillingArea } from '../billing/routes.mjs';
import { registerCmsRoutes } from '../cms/routes.mjs';
import { registerLorzoBaseArea } from '../coolify/lorzobase.mjs';
import { registerCoolifyRoutes } from '../coolify/routes.mjs';
import { buildInfo, cfg } from '../core/config.mjs';
import { db } from '../core/database.mjs';
import { migrate } from '../core/migrations.mjs';
import { page } from '../core/page.mjs';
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
import { sendAlert } from '../monitoring/alerts.mjs';
import { registerMonitoringRoutes } from '../monitoring/routes.mjs';
import { registerOauthRoutes } from '../oauth/routes.mjs';
import { registerSeoRoutes } from '../seo/routes.mjs';
import { registerSettingsRoutes } from '../settings/routes.mjs';
import { loadSavedConfig } from '../settings/settings.mjs';
import { registerSyntheticsRoutes } from '../synthetics/routes.mjs';
import { registerWebsiteRoutes } from '../websites/routes.mjs';
import { registerWorkspaceRoutes } from '../workspace/routes.mjs';

async function openDatabase(keepProbing) {
  let stage = 'probe';
  try {
    await waitForDatabase(db, { keepProbing });
    stage = 'schema';
    await migrate();
    stage = 'settings';
    await loadSavedConfig();
    return { databaseReady: true, databaseError: null };
  } catch (e) {
    console.error('database startup', { stage, code: e?.code || 'DB_INIT_FAILED' });
    return { databaseReady: false, databaseError: 'Datenbankstart fehlgeschlagen' };
  }
}
export async function buildApplication({ initialize = true, routeObserver, keepProbing = false } = {}) {
  const { databaseReady, databaseError } = initialize
    ? await openDatabase(keepProbing)
    : { databaseReady: false, databaseError: null };
  const app = Fastify({
    logger: requestLogger,
    requestTimeout: 120000,
    maxRequestsPerSocket: 1000,
    bodyLimit: 8 * 1024 * 1024
  });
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
  const security = securityCenter({ db, baseUrl: cfg.publicBaseUrl, notify: sendAlert });
  registerWorkspaceHttp(app, buildInfo.build, missingPage, sendAlert, security.track);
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
  registerSessionRoutes(app, { security });
  registerOauthRoutes(app);
  registerMcpRoutes(app);
  registerWorkspaceRoutes(app);
  security.register(app, page);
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
  if (databaseReady) startWorkers(app, { lorzoBase, security });
  return app;
}
export async function start() {
  const app = await buildApplication({ keepProbing: true });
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
