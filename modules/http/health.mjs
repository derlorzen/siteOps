import { capability } from '../../lib/capability-route.mjs';
import { cfg, buildInfo } from '../core/config.mjs';
import { db } from '../core/database.mjs';
import { oauthIssuer } from '../oauth/metadata.mjs';

// Zustand der Datenbank, einmal beim Start ermittelt und von /ready und /health gemeldet.
export function registerHealthRoutes(app, { databaseReady, databaseError }) {
  const missingConfig = () =>
    [
      ['SITEOPS_MASTER_KEY', cfg.masterKey],
      ['DASHBOARD_USER', cfg.dashboardUser],
      ['DASHBOARD_PASSWORD', cfg.dashboardPassword],
      ['DB_USER', cfg.databaseUrl || cfg.dbUser],
      ['DB_NAME', cfg.databaseUrl || cfg.dbName]
    ]
      .filter(([, v]) => !v)
      .map(([k]) => k);
  app.get('/ready', async (_req, reply) => {
    let ok = databaseReady && missingConfig().length === 0;
    if (ok)
      try {
        await db.query({ sql: 'SELECT 1', timeout: 2000 });
      } catch {
        ok = false;
      }
    return reply
      .header('Cache-Control', 'no-store')
      .code(ok ? 200 : 503)
      .send({ ready: ok });
  });
  app.get('/health', async (_req, reply) => {
    const missing = missingConfig(),
      ok = databaseReady && missing.length === 0;
    return reply.code(ok ? 200 : 503).send({
      status: ok ? 'ok' : 'degraded',
      version: buildInfo.version,
      build: buildInfo.build,
      commit: buildInfo.commitShort,
      port: cfg.port,
      database: { engine: 'mysql', ready: databaseReady, error: databaseError },
      backup: {
        configured: Boolean(cfg.githubBackupRepo && cfg.githubBackupToken),
        repository: cfg.githubBackupRepo || null
      },
      mcpAuth: { oauth: true, legacyBearer: Boolean(cfg.mcpToken), issuer: oauthIssuer() },
      baseUrl: cfg.publicBaseUrl,
      missingConfig: missing,
      worker: databaseReady ? 'ok' : 'paused',
      time: new Date().toISOString()
    });
  });
  app.get('/api/build-info', capability('settings_get'), async (_r, reply) =>
    reply.header('Cache-Control', 'no-store, max-age=0').header('Pragma', 'no-cache').send(buildInfo)
  );
}
