import crypto from 'node:crypto';
import { q } from '../core/database.mjs';
import { hash } from '../core/format.mjs';
import { oauthFail, oauthRandomToken } from './metadata.mjs';
import { oauthCleanup } from './tokens.mjs';

export function oauthClientBasic(req) {
  const h = String(req.headers.authorization || '');
  if (!h.startsWith('Basic ')) return null;
  try {
    const decoded = Buffer.from(h.slice(6), 'base64').toString(),
      i = decoded.indexOf(':');
    if (i < 0) return null;
    return { clientId: decoded.slice(0, i), clientSecret: decoded.slice(i + 1) };
  } catch {
    return null;
  }
}
function oauthRedirectAllowed(uri, { applicationType = 'web' } = {}) {
  let u;
  try {
    u = new URL(String(uri));
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === 'https:') return true;
  const loopback = ['localhost', '127.0.0.1', '::1'].includes(u.hostname);
  return applicationType === 'native' && u.protocol === 'http:' && loopback;
}
export function oauthTrustedCimdUrl(clientId) {
  let u;
  try {
    u = new URL(String(clientId));
  } catch {
    throw Object.assign(new Error('Invalid CIMD client_id URL'), { oauthError: 'invalid_client' });
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.search || u.pathname === '/')
    throw Object.assign(new Error('CIMD client_id must be a stable HTTPS URL with a non-root path'), {
      oauthError: 'invalid_client'
    });
  const h = u.hostname.toLowerCase(),
    trusted = h === 'chatgpt.com' || h === 'claude.ai' || h.endsWith('.openai.com') || h.endsWith('.anthropic.com');
  if (!trusted)
    throw Object.assign(new Error('Untrusted CIMD host. Use Dynamic Client Registration instead.'), {
      oauthError: 'invalid_client'
    });
  return u;
}
function oauthKnownCimdFallback(clientId) {
  const u = oauthTrustedCimdUrl(clientId),
    h = u.hostname.toLowerCase();
  if (h === 'chatgpt.com' || h.endsWith('.openai.com'))
    return {
      client_id: clientId,
      client_name: 'ChatGPT',
      redirect_uris: [],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt']
    };
  if (h === 'claude.ai' || h.endsWith('.anthropic.com'))
    return {
      client_id: clientId,
      client_name: 'Claude',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_methods_supported: ['none']
    };
  return null;
}
async function oauthFetchCimd(clientId) {
  const u = oauthTrustedCimdUrl(clientId);
  try {
    const r = await fetch(u, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { accept: 'application/json', 'user-agent': 'Lorzen-SiteOps-OAuth/1.1' }
    });
    if (!r.ok) throw new Error('CIMD HTTP ' + r.status);
    const raw = await r.text();
    if (raw.length > 131072) throw new Error('CIMD document too large');
    const m = JSON.parse(raw);
    if (m.client_id && m.client_id !== clientId) throw new Error('CIMD client_id mismatch');
    if (!Array.isArray(m.redirect_uris)) m.redirect_uris = [];
    return {
      kind: 'cimd',
      clientId,
      clientName: String(m.client_name || u.hostname),
      redirectUris: m.redirect_uris,
      metadata: m,
      tokenEndpointAuthMethod: 'none'
    };
  } catch (e) {
    const m = oauthKnownCimdFallback(clientId);
    if (!m)
      throw Object.assign(new Error('Unable to resolve CIMD: ' + String(e.message || e)), {
        oauthError: 'invalid_client'
      });
    return {
      kind: 'cimd',
      clientId,
      clientName: m.client_name,
      redirectUris: m.redirect_uris,
      metadata: m,
      tokenEndpointAuthMethod: 'none',
      fallback: true
    };
  }
}
export async function oauthRegisteredClient(clientId) {
  const row = (await q('select * from oauth_clients where client_id_hash=? limit 1', [hash(clientId)])).rows[0];
  if (!row || row.client_id !== clientId) return null;
  let redirectUris = [],
    metadata = {};
  try {
    redirectUris = JSON.parse(row.redirect_uris || '[]');
  } catch {}
  try {
    metadata = JSON.parse(row.metadata || '{}');
  } catch {}
  return {
    kind: 'registered',
    clientId: row.client_id,
    clientName: row.client_name || 'MCP Client',
    redirectUris,
    metadata,
    tokenEndpointAuthMethod: row.token_endpoint_auth_method || 'none',
    clientSecretHash: row.client_secret_hash || null
  };
}
export async function oauthResolveClient(clientId) {
  if (String(clientId || '').startsWith('https://')) return oauthFetchCimd(clientId);
  const c = await oauthRegisteredClient(clientId);
  if (!c) throw Object.assign(new Error('Unknown OAuth client'), { oauthError: 'invalid_client' });
  return c;
}
export function oauthValidateRedirect(client, redirectUri) {
  if (client.redirectUris.includes(redirectUri)) return true;
  if (client.kind === 'cimd') {
    const u = oauthTrustedCimdUrl(client.clientId),
      h = u.hostname.toLowerCase();
    if (
      (h === 'chatgpt.com' || h.endsWith('.openai.com')) &&
      (redirectUri === 'https://chatgpt.com/connector_platform_oauth_redirect' ||
        /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(redirectUri))
    )
      return true;
    if (
      (h === 'claude.ai' || h.endsWith('.anthropic.com')) &&
      redirectUri === 'https://claude.ai/api/mcp/auth_callback'
    )
      return true;
  }
  return false;
}
export async function oauthRegister(req, reply) {
  try {
    await oauthCleanup();
    const b = req.body || {},
      redirectUris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
    if (!redirectUris.length || redirectUris.length > 20)
      return oauthFail(reply, 400, 'invalid_client_metadata', 'redirect_uris is required');
    const applicationType = String(b.application_type || 'web');
    if (!redirectUris.every(x => oauthRedirectAllowed(x, { applicationType })))
      return oauthFail(
        reply,
        400,
        'invalid_redirect_uri',
        'Only HTTPS redirects and native loopback HTTP redirects are allowed'
      );
    const authMethod = String(b.token_endpoint_auth_method || 'none');
    if (!['none', 'client_secret_post', 'client_secret_basic'].includes(authMethod))
      return oauthFail(reply, 400, 'invalid_client_metadata', 'Unsupported token_endpoint_auth_method');
    const clientId = 'siteops_' + oauthRandomToken(24),
      clientSecret = authMethod === 'none' ? null : oauthRandomToken(32),
      now = Math.floor(Date.now() / 1000);
    const metadata = {
      ...b,
      redirect_uris: redirectUris,
      application_type: applicationType,
      token_endpoint_auth_method: authMethod
    };
    await q(
      'insert into oauth_clients(id,client_id_hash,client_id,client_name,client_secret_hash,token_endpoint_auth_method,redirect_uris,metadata) values(?,?,?,?,?,?,?,?)',
      [
        crypto.randomUUID(),
        hash(clientId),
        clientId,
        String(b.client_name || 'MCP Client').slice(0, 255),
        clientSecret ? hash(clientSecret) : null,
        authMethod,
        JSON.stringify(redirectUris),
        JSON.stringify(metadata)
      ]
    );
    const out = {
      ...metadata,
      client_id: clientId,
      client_id_issued_at: now,
      client_name: String(b.client_name || 'MCP Client').slice(0, 255),
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: authMethod
    };
    if (clientSecret) {
      out.client_secret = clientSecret;
      out.client_secret_expires_at = 0;
    }
    return reply.header('Cache-Control', 'no-store').header('Pragma', 'no-cache').code(201).send(out);
  } catch (e) {
    return oauthFail(reply, 400, 'invalid_client_metadata', String(e.message || e));
  }
}
