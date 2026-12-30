import crypto from 'node:crypto';
import { safeEqual } from '../../lib/crypto.mjs';
import { cfg } from '../core/config.mjs';
import { q } from '../core/database.mjs';
import { hash } from '../core/format.mjs';
import { oauthClientBasic, oauthTrustedCimdUrl, oauthRegisteredClient } from './clients.mjs';
import { oauthRandomToken, oauthFail, oauthPkceChallenge, oauthScopeHas, OAUTH_WRITE_SCOPE } from './metadata.mjs';

export async function oauthCleanup() {
  await q(
    'delete from oauth_authorization_codes where expires_at<date_sub(now(),interval 1 day) or (consumed_at is not null and consumed_at<date_sub(now(),interval 1 day))'
  );
  await q(
    'delete from oauth_tokens where expires_at<date_sub(now(),interval 7 day) or (revoked_at is not null and revoked_at<date_sub(now(),interval 7 day))'
  );
  await q(
    'delete from oauth_clients where created_at<date_sub(now(),interval 30 day) and not exists (select 1 from oauth_tokens t where t.client_id=oauth_clients.client_id and t.revoked_at is null and t.expires_at>now())'
  );
}
async function oauthVerifyTokenClient(req, body, clientId) {
  const basic = oauthClientBasic(req),
    id = basic?.clientId || String(clientId || body.client_id || ''),
    secret = basic?.clientSecret || String(body.client_secret || '');
  if (!id) throw Object.assign(new Error('client_id is required'), { oauthError: 'invalid_client' });
  if (id.startsWith('https://')) {
    oauthTrustedCimdUrl(id);
    return { id, kind: 'cimd' };
  }
  const c = await oauthRegisteredClient(id);
  if (!c) throw Object.assign(new Error('Unknown OAuth client'), { oauthError: 'invalid_client' });
  if (c.clientSecretHash && !safeEqual(hash(secret), c.clientSecretHash))
    throw Object.assign(new Error('Invalid client secret'), { oauthError: 'invalid_client' });
  return { id, kind: 'registered', client: c };
}
export async function oauthIssueTokens({ clientId, scope, resource, subject }) {
  const accessToken = oauthRandomToken(32),
    refreshToken = oauthRandomToken(40);
  await q(
    'insert into oauth_tokens(id,token_hash,token_type,client_id,scope,resource,subject,expires_at) values(?,?,?,?,?,?,?,?)',
    [
      crypto.randomUUID(),
      hash(accessToken),
      'access',
      clientId,
      scope,
      resource,
      subject,
      new Date(Date.now() + cfg.oauthAccessTokenTtlSeconds * 1000)
    ]
  );
  await q(
    'insert into oauth_tokens(id,token_hash,token_type,client_id,scope,resource,subject,expires_at) values(?,?,?,?,?,?,?,?)',
    [
      crypto.randomUUID(),
      hash(refreshToken),
      'refresh',
      clientId,
      scope,
      resource,
      subject,
      new Date(Date.now() + cfg.oauthRefreshTokenTtlSeconds * 1000)
    ]
  );
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: cfg.oauthAccessTokenTtlSeconds,
    refresh_token: refreshToken,
    scope
  };
}
export async function oauthToken(req, reply) {
  const b = req.body || {},
    grant = String(b.grant_type || '');
  try {
    await oauthCleanup();
    if (grant === 'authorization_code') {
      const code = String(b.code || ''),
        verifier = String(b.code_verifier || ''),
        redirectUri = String(b.redirect_uri || '');
      if (!code || !verifier) return oauthFail(reply, 400, 'invalid_request', 'code and code_verifier are required');
      const row = (
        await q(
          'select * from oauth_authorization_codes where code_hash=? and consumed_at is null and expires_at>now() limit 1',
          [hash(code)]
        )
      ).rows[0];
      if (!row) return oauthFail(reply, 400, 'invalid_grant', 'Authorization code is invalid or expired');
      const client = await oauthVerifyTokenClient(req, b, row.client_id),
        requestedResource = String(b.resource || row.resource);
      if (client.id !== row.client_id || redirectUri !== row.redirect_uri || requestedResource !== row.resource)
        return oauthFail(reply, 400, 'invalid_grant', 'Client, redirect_uri or resource mismatch');
      if (!safeEqual(oauthPkceChallenge(verifier), row.code_challenge))
        return oauthFail(reply, 400, 'invalid_grant', 'PKCE verification failed');
      const used = await q(
        'update oauth_authorization_codes set consumed_at=now() where id=? and consumed_at is null',
        [row.id]
      );
      if (!used.meta.affectedRows) return oauthFail(reply, 400, 'invalid_grant', 'Authorization code already used');
      return reply
        .header('Cache-Control', 'no-store')
        .header('Pragma', 'no-cache')
        .send(
          await oauthIssueTokens({
            clientId: row.client_id,
            scope: row.scope,
            resource: row.resource,
            subject: row.subject
          })
        );
    }
    if (grant === 'refresh_token') {
      const token = String(b.refresh_token || '');
      if (!token) return oauthFail(reply, 400, 'invalid_request', 'refresh_token is required');
      const row = (
        await q(
          "select * from oauth_tokens where token_hash=? and token_type='refresh' and revoked_at is null and expires_at>now() limit 1",
          [hash(token)]
        )
      ).rows[0];
      if (!row) return oauthFail(reply, 400, 'invalid_grant', 'Refresh token is invalid or expired');
      const client = await oauthVerifyTokenClient(req, b, row.client_id),
        requestedResource = String(b.resource || row.resource);
      if (client.id !== row.client_id || requestedResource !== row.resource)
        return oauthFail(reply, 400, 'invalid_grant', 'Client or resource mismatch');
      const revoked = await q('update oauth_tokens set revoked_at=now() where id=? and revoked_at is null', [row.id]);
      if (!revoked.meta.affectedRows) return oauthFail(reply, 400, 'invalid_grant', 'Refresh token already used');
      return reply
        .header('Cache-Control', 'no-store')
        .header('Pragma', 'no-cache')
        .send(
          await oauthIssueTokens({
            clientId: row.client_id,
            scope: row.scope,
            resource: row.resource,
            subject: row.subject
          })
        );
    }
    return oauthFail(reply, 400, 'unsupported_grant_type', 'Only authorization_code and refresh_token are supported');
  } catch (e) {
    return oauthFail(
      reply,
      e.oauthError === 'invalid_client' ? 401 : 400,
      e.oauthError || 'invalid_request',
      String(e.message || e)
    );
  }
}
export async function oauthRevoke(req, reply) {
  const token = String(req.body?.token || '');
  if (token) await q('update oauth_tokens set revoked_at=coalesce(revoked_at,now()) where token_hash=?', [hash(token)]);
  return reply.code(200).send({});
}
export async function oauthConnections() {
  const rows = (
      await q(
        'select client_id,subject,token_type,scope,expires_at,revoked_at,created_at from oauth_tokens order by created_at desc limit 500'
      )
    ).rows,
    clients = new Map();
  for (const r of rows) {
    let x = clients.get(r.client_id);
    if (!x) {
      x = {
        clientId: r.client_id,
        clientName: r.client_id.startsWith('https://chatgpt.com/')
          ? 'ChatGPT'
          : r.client_id.includes('claude')
            ? 'Claude'
            : 'MCP Client',
        subject: r.subject,
        activeAccess: 0,
        activeRefresh: 0,
        canWrite: false,
        scopes: new Set(),
        lastIssuedAt: r.created_at
      };
      clients.set(r.client_id, x);
    }
    const active = !r.revoked_at && new Date(r.expires_at) > new Date();
    if (active && r.token_type === 'access') x.activeAccess++;
    if (active && r.token_type === 'refresh') x.activeRefresh++;
    if (active) {
      for (const item of String(r.scope || '')
        .split(/\s+/)
        .filter(Boolean))
        x.scopes.add(item);
      if (oauthScopeHas(r.scope, OAUTH_WRITE_SCOPE)) x.canWrite = true;
    }
  }
  for (const x of clients.values()) {
    const c = await oauthRegisteredClient(x.clientId);
    if (c) x.clientName = c.clientName;
    x.scopes = [...x.scopes];
  }
  return [...clients.values()];
}
