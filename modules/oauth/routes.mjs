import { q } from '../core/database.mjs';
import { oauthAuthorizePage, oauthAuthorizeSubmit } from './authorize.mjs';
import { oauthRegister } from './clients.mjs';
import { oauthProtectedResourceMetadata, oauthAuthorizationServerMetadata } from './metadata.mjs';
import { oauthToken, oauthRevoke, oauthConnections } from './tokens.mjs';

export function registerOauthRoutes(app) {
  app.get('/.well-known/oauth-protected-resource', async () => oauthProtectedResourceMetadata());
  app.get('/.well-known/oauth-protected-resource/mcp', async () => oauthProtectedResourceMetadata());
  app.get('/.well-known/oauth-authorization-server', async () => oauthAuthorizationServerMetadata());
  app.post('/oauth/register', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, oauthRegister);
  app.get('/oauth/authorize', oauthAuthorizePage);
  app.post('/oauth/authorize', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, oauthAuthorizeSubmit);
  app.post('/oauth/token', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, oauthToken);
  app.post('/oauth/revoke', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, oauthRevoke);
  app.get('/api/oauth/connections', async () => oauthConnections());
  app.post('/api/oauth/revoke-all', async () => {
    const r = await q('update oauth_tokens set revoked_at=now() where revoked_at is null');
    return { ok: true, revoked: r.meta.affectedRows || 0 };
  });
  app.post('/api/oauth/revoke-client', async req => {
    const clientId = String(req.body?.clientId || '');
    if (!clientId) throw new Error('clientId is required');
    const r = await q('update oauth_tokens set revoked_at=now() where client_id=? and revoked_at is null', [clientId]);
    return { ok: true, revoked: r.meta.affectedRows || 0 };
  });
}
