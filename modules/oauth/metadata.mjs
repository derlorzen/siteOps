import crypto from 'node:crypto';
import { cfg } from '../core/config.mjs';

export const OAUTH_ACCESS_SCOPE = 'siteops:access',
  OAUTH_WRITE_SCOPE = 'siteops:write',
  OAUTH_OFFLINE_SCOPE = 'offline_access';
export function oauthBase() {
  return String(cfg.publicBaseUrl || '').replace(/\/$/, '');
}
export function oauthIssuer() {
  return oauthBase();
}
export function oauthResource() {
  return oauthBase() + '/mcp';
}
export function oauthProtectedResourceMetadata() {
  return {
    resource: oauthResource(),
    authorization_servers: [oauthIssuer()],
    scopes_supported: [OAUTH_ACCESS_SCOPE, 'siteops:write', OAUTH_OFFLINE_SCOPE],
    bearer_methods_supported: ['header'],
    resource_documentation: oauthBase() + '/mcp-info'
  };
}
export function oauthAuthorizationServerMetadata() {
  return {
    issuer: oauthIssuer(),
    authorization_endpoint: oauthBase() + '/oauth/authorize',
    token_endpoint: oauthBase() + '/oauth/token',
    registration_endpoint: oauthBase() + '/oauth/register',
    revocation_endpoint: oauthBase() + '/oauth/revoke',
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: [OAUTH_ACCESS_SCOPE, 'siteops:write', OAUTH_OFFLINE_SCOPE],
    protected_resources: [oauthResource()]
  };
}
export function oauthRandomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}
export function oauthPkceChallenge(verifier) {
  return crypto.createHash('sha256').update(String(verifier)).digest('base64url');
}
export function oauthScope(raw) {
  const items = String(raw || '')
    .split(/\s+/)
    .filter(Boolean);
  if (!items.length) items.push(OAUTH_ACCESS_SCOPE);
  for (const item of items)
    if (item !== OAUTH_ACCESS_SCOPE && item !== 'siteops:write' && item !== OAUTH_OFFLINE_SCOPE) {
      const e = new Error('Unsupported OAuth scope: ' + item);
      e.oauthError = 'invalid_scope';
      throw e;
    }
  if (!items.includes(OAUTH_ACCESS_SCOPE)) items.unshift(OAUTH_ACCESS_SCOPE);
  return [...new Set(items)].join(' ');
}
export function oauthScopeHas(scope, value) {
  return String(scope || '')
    .split(/\s+/)
    .includes(value);
}
// The owner decides on the consent page whether a client may change data. Clients such as
// Claude request no scope or only the scope announced in the 401 challenge, so the explicit
// consent choice is authoritative for siteops:write in both directions.
export function oauthConsentScope(requested, allowWrite) {
  const items = String(oauthScope(requested))
    .split(/\s+/)
    .filter(item => item !== OAUTH_WRITE_SCOPE);
  if (allowWrite) items.splice(1, 0, OAUTH_WRITE_SCOPE);
  return items.join(' ');
}
export function oauthFail(reply, status, error, description) {
  return reply.code(status).type('application/json').send({ error, error_description: description });
}
export function oauthChallenge(reply, withError = false) {
  let value =
    'Bearer resource_metadata="' +
    oauthBase() +
    '/.well-known/oauth-protected-resource", scope="' +
    [OAUTH_ACCESS_SCOPE, OAUTH_WRITE_SCOPE, OAUTH_OFFLINE_SCOPE].join(' ') +
    '"';
  if (withError) value += ', error="invalid_token"';
  reply.header('WWW-Authenticate', value);
}
