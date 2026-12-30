import { createDashboardSessions } from '../../lib/dashboard-session.mjs';
import { cfg } from '../core/config.mjs';
import { q } from '../core/database.mjs';
import { mcpAuth } from '../mcp/auth.mjs';
import { recordAudit, mcpToolFromBody } from '../settings/audit.mjs';

export function registerSessionRoutes(app, { security }) {
  const dashboardSessions = createDashboardSessions({
    onFailedLogin: () => security.track('login'),
    q,
    baseUrl: () => cfg.publicBaseUrl,
    username: () => cfg.dashboardUser,
    password: () => cfg.dashboardPassword,
    masterKey: () => cfg.masterKey
  });
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0],
      oauthPublic =
        path === '/.well-known/oauth-protected-resource' ||
        path === '/.well-known/oauth-protected-resource/mcp' ||
        path === '/.well-known/oauth-authorization-server' ||
        path === '/oauth/register' ||
        path === '/oauth/token' ||
        path === '/oauth/revoke';
    // Never cache authenticated pages, login forms or API responses.
    if (!path.startsWith('/assets/')) reply.header('Cache-Control', 'no-store, max-age=0');
    if (
      path === '/health' ||
      path === '/ready' ||
      path.startsWith('/assets/') ||
      oauthPublic ||
      (path === '/project-review' && req.method === 'GET') ||
      (path === '/project-review/read' && req.method === 'POST') ||
      path === '/robots.txt' ||
      path === '/login' ||
      path === '/impressum' ||
      path === '/datenschutz' ||
      path.startsWith('/video-studio/download/') ||
      // Abo-Adresse der Kalender-Brücke: das geheime Token im Pfad ist die Berechtigung.
      path.startsWith('/calendar/feed/')
    )
      return;
    if (req.method === 'POST' && req.routeOptions.url === '/security/report') return;
    if (path === '/mcp') {
      if (!(await mcpAuth(req, reply))) return reply;
    } else if (!(await dashboardSessions.guard(req, reply))) return reply;
  });
  app.addHook('onResponse', async (req, reply) => {
    if (req.method === 'GET' || req.routeOptions.url === '/security/report' || req.securityProbe) return;
    if (req.routeOptions.url === '/login' && reply.statusCode === 429) security.track('login', true);
    const path = req.url.split('?')[0];
    if (path.startsWith('/assets/')) return;
    const auth = req.siteopsAuth;
    await recordAudit({
      actorType: auth?.type || 'unknown',
      actor: auth?.subject || null,
      clientId: auth?.clientId || null,
      method: req.method,
      path: req.routeOptions.url || 'unmatched',
      mcpTool: path === '/mcp' ? mcpToolFromBody(req.body) : null,
      statusCode: reply.statusCode,
      ip: req.ip
    });
  });
  for (const [path, title] of [
    ['/impressum', 'Impressum'],
    ['/datenschutz', 'Datenschutz']
  ])
    app.get(path, (_req, reply) => dashboardSessions.legalPage(reply, title));
  app.get('/login', (req, reply) => dashboardSessions.loginPage(req, reply));
  app.post('/login', { bodyLimit: 65536, config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, (req, reply) =>
    dashboardSessions.loginSubmit(req, reply)
  );
  app.get('/logout', (req, reply) => dashboardSessions.logoutPage(req, reply));
  app.post('/logout', (req, reply) => dashboardSessions.logoutSubmit(req, reply));
}
