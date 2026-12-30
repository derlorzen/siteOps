import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { gunzipSync } from 'node:zlib';
import { registerWorkspaceHttp, requestLogger } from '../lib/workspace-http.mjs';
import { missingPage } from '../lib/dashboard-session.mjs';
import { relativeTime } from '../public/website-rows.js';
import { readFile } from 'node:fs/promises';

test('workspace caches only static resources, respects gzip negotiation and serves a local font', async t => {
  const app = Fastify();
  t.after(() => app.close());
  registerWorkspaceHttp(app, 'abcd', missingPage);
  const css = await readFile(new URL('../public/workspace-shell.css', import.meta.url), 'utf8');
  app.get('/assets/workspace-shell.css', (_req, reply) => reply.type('text/css').send(css));
  app.get('/api/private', (_req, reply) => reply.header('cache-control', 'no-store').send(css));
  const get = (url, headers = {}) => app.inject({ method: 'GET', url, headers });
  const path = '/assets/workspace-shell.css',
    encoding = { 'accept-encoding': 'br, gzip' };
  const packed = await get(path, encoding);
  assert.equal(packed.statusCode, 200);
  assert.equal(packed.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(packed.rawPayload).toString(), css);
  assert.equal(packed.headers.vary, 'Accept-Encoding');
  assert.ok(packed.rawPayload.length < Buffer.byteLength(css) / 2);
  assert.equal((await get(path, { 'if-none-match': packed.headers.etag })).statusCode, 304);
  assert.equal((await get(path, { 'accept-encoding': 'gzip;q=0' })).body, css);
  const api = await get('/api/private', encoding);
  assert.equal(api.headers.etag, undefined);
  assert.equal(api.headers['cache-control'], 'no-store');
  assert.equal(api.headers['content-encoding'], undefined);
  assert.equal((await get('/assets/plex-latin.woff2')).rawPayload.subarray(0, 4).toString(), 'wOF2');
  assert.match((await get('/assets/siteops.svg')).headers['content-type'], /image\/svg/);
  assert.match((await get('/robots.txt')).body, /Disallow: \//);
  const missing = await get('/missing', { accept: 'text/html' });
  assert.equal(missing.statusCode, 404);
  assert.match(missing.body, /Zur Arbeitszentrale/);
  assert.equal((await get('/api/missing', { accept: 'text/html' })).json().error, 'NOT_FOUND');
  assert.equal(missing.headers['x-content-type-options'], 'nosniff');
  assert.equal(missing.headers['referrer-policy'], 'no-referrer');
  assert.equal((await get('/.env', { accept: 'text/html' })).json().error, 'NOT_FOUND');
});
test('request logs contain route template only, with no raw path or query', () => {
  const entry = requestLogger.serializers.req({
    method: 'GET',
    url: '/calendar/feed/private?key=private',
    routeOptions: { url: '/calendar/feed/:token' }
  });
  assert.deepEqual(entry, { method: 'GET', route: '/calendar/feed/:token' });
});
test('monitoring time uses Berlin calendar boundaries, including daylight saving days', () => {
  assert.equal(relativeTime(null), 'Noch keine Prüfung');
  assert.equal(relativeTime('invalid'), 'Noch keine Prüfung');
  assert.equal(relativeTime('2026-03-28T22:30Z', '2026-03-29T01:10Z'), 'Gestern, 23:30');
  assert.equal(relativeTime('2026-03-28T22:30Z', '2026-03-28T22:35Z'), 'Vor 5 Min.');
});
