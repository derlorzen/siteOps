import { safeEqual } from '../../lib/crypto.mjs';
import { cfg } from '../core/config.mjs';
import { q } from '../core/database.mjs';
import { hash } from '../core/format.mjs';
import { oauthResource, oauthScopeHas, OAUTH_ACCESS_SCOPE, oauthChallenge } from '../oauth/metadata.mjs';

export async function mcpAuth(req, reply) {
  const h = String(req.headers.authorization || ''),
    t = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (t && cfg.mcpToken && safeEqual(t, cfg.mcpToken)) {
    req.siteopsAuth = { type: 'legacy_bearer', subject: cfg.dashboardUser, scope: 'siteops:access siteops:write' };
    return true;
  }
  if (t) {
    const row = (
      await q(
        "select * from oauth_tokens where token_hash=? and token_type='access' and revoked_at is null and expires_at>now() limit 1",
        [hash(t)]
      )
    ).rows[0];
    if (row && row.resource === oauthResource() && oauthScopeHas(row.scope, OAUTH_ACCESS_SCOPE)) {
      req.siteopsAuth = {
        type: 'oauth',
        subject: row.subject,
        clientId: row.client_id,
        scope: row.scope
      };
      return true;
    }
  }
  oauthChallenge(reply, Boolean(t));
  reply.code(401).send({ error: 'unauthorized', oauth: true });
  return false;
}
