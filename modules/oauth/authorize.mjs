import crypto from 'node:crypto';
import { safeEqual } from '../../lib/crypto.mjs';
import { cfg } from '../core/config.mjs';
import { q } from '../core/database.mjs';
import { esc, hash } from '../core/format.mjs';
import { key } from '../core/secrets.mjs';
import { oauthResolveClient, oauthValidateRedirect } from './clients.mjs';
import {
  oauthResource,
  oauthScope,
  OAUTH_WRITE_SCOPE,
  oauthFail,
  oauthIssuer,
  oauthConsentScope,
  oauthRandomToken
} from './metadata.mjs';

async function oauthValidateAuthorizeParams(raw) {
  const responseType = String(raw.response_type || ''),
    clientId = String(raw.client_id || ''),
    redirectUri = String(raw.redirect_uri || ''),
    challenge = String(raw.code_challenge || ''),
    method = String(raw.code_challenge_method || '');
  if (responseType !== 'code')
    throw Object.assign(new Error('Only response_type=code is supported'), { oauthError: 'unsupported_response_type' });
  if (!clientId || !redirectUri)
    throw Object.assign(new Error('client_id and redirect_uri are required'), { oauthError: 'invalid_request' });
  if (!challenge || method !== 'S256')
    throw Object.assign(new Error('PKCE with code_challenge_method=S256 is required'), {
      oauthError: 'invalid_request'
    });
  const resource = String(raw.resource || oauthResource());
  if (resource !== oauthResource())
    throw Object.assign(new Error('Invalid OAuth resource'), { oauthError: 'invalid_target' });
  const client = await oauthResolveClient(clientId);
  if (!oauthValidateRedirect(client, redirectUri))
    throw Object.assign(new Error('redirect_uri is not registered for this client'), { oauthError: 'invalid_request' });
  const scope = oauthScope(raw.scope);
  return {
    client,
    responseType,
    clientId,
    redirectUri,
    challenge,
    method,
    scope,
    resource,
    state: String(raw.state || '')
  };
}
function oauthConsentSignature(x, expires) {
  const data = [x.clientId, x.redirectUri, x.challenge, x.scope, x.resource, x.state, String(expires)].join('\n');
  return crypto.createHmac('sha256', key()).update(data).digest('base64url');
}
function oauthRedirect(reply, redirectUri, params) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  return reply.redirect(u.toString());
}
export async function oauthAuthorizePage(req, reply) {
  try {
    const x = await oauthValidateAuthorizeParams(req.query || {}),
      expires = Date.now() + cfg.oauthCodeTtlSeconds * 1000,
      sig = oauthConsentSignature(x, expires);
    const hidden = (name, value) => '<input type="hidden" name="' + esc(name) + '" value="' + esc(value) + '">';
    return reply
      .type('text/html')
      .send(
        '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SiteOps verbinden</title><link rel="stylesheet" href="/assets/app.css?v=1.1.0"></head><body><main class="oauth-shell"><section class="oauth-consent"><span class="eyebrow">SITEOPS OAUTH</span><h1>' +
          esc(x.client.clientName) +
          ' verbinden?</h1><p>Die Anwendung erhält Lesezugriff auf den SiteOps-MCP-Server. Ob sie auch Änderungen ausführen darf, legst du hier fest. Änderungen bleiben weiterhin durch den SiteOps-Preview/Apply-Workflow geschützt.</p><dl class="facts compact-facts"><div><dt>Client</dt><dd>' +
          esc(x.client.clientName) +
          '</dd></div><div><dt>Angefragt</dt><dd><code>' +
          esc(x.scope) +
          '</code></dd></div><div><dt>Ressource</dt><dd><code>' +
          esc(x.resource) +
          '</code></dd></div></dl><form method="post" action="/oauth/authorize" class="oauth-actions"><label class="oauth-scope-choice"><input type="checkbox" name="allow_write" value="1" checked> Änderungen erlauben (<code>' +
          OAUTH_WRITE_SCOPE +
          '</code>): Dateien, Backups, Projekte und weitere Daten über MCP ändern</label>' +
          hidden('client_id', x.clientId) +
          hidden('redirect_uri', x.redirectUri) +
          hidden('response_type', 'code') +
          hidden('code_challenge', x.challenge) +
          hidden('code_challenge_method', 'S256') +
          hidden('scope', x.scope) +
          hidden('resource', x.resource) +
          hidden('state', x.state) +
          hidden('consent_expires', String(expires)) +
          hidden('consent_signature', sig) +
          '<button name="decision" value="allow" type="submit">Zugriff erlauben</button><button name="decision" value="deny" type="submit" class="ghost">Abbrechen</button></form></section></main></body></html>'
      );
  } catch (e) {
    return oauthFail(reply, 400, e.oauthError || 'invalid_request', String(e.message || e));
  }
}
export async function oauthAuthorizeSubmit(req, reply) {
  try {
    const b = req.body || {},
      x = await oauthValidateAuthorizeParams(b),
      expires = Number(b.consent_expires || 0),
      sig = String(b.consent_signature || '');
    if (!expires || expires < Date.now() || !safeEqual(sig, oauthConsentSignature(x, expires)))
      return oauthFail(reply, 400, 'invalid_request', 'Consent request expired or invalid');
    if (String(b.decision) !== 'allow')
      return oauthRedirect(reply, x.redirectUri, { error: 'access_denied', state: x.state, iss: oauthIssuer() });
    // The signature binds the requested parameters; the write grant is the owner's own
    // consent choice on this authenticated dashboard page.
    x.scope = oauthConsentScope(x.scope, String(b.allow_write || '') === '1');
    const code = oauthRandomToken(32);
    await q(
      'insert into oauth_authorization_codes(id,code_hash,client_id,redirect_uri,code_challenge,code_challenge_method,scope,resource,subject,expires_at) values(?,?,?,?,?,?,?,?,?,?)',
      [
        crypto.randomUUID(),
        hash(code),
        x.clientId,
        x.redirectUri,
        x.challenge,
        'S256',
        x.scope,
        x.resource,
        cfg.dashboardUser,
        new Date(Date.now() + cfg.oauthCodeTtlSeconds * 1000)
      ]
    );
    return oauthRedirect(reply, x.redirectUri, { code, state: x.state, iss: oauthIssuer() });
  } catch (e) {
    return oauthFail(reply, 400, e.oauthError || 'invalid_request', String(e.message || e));
  }
}
