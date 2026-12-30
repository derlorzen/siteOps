import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { capability, dashboardOnly } from '../lib/capability-route.mjs';
import { registerHttpActionGuard } from '../lib/http-action-guard.mjs';

test('REST and MCP share the approval service; direct critical requests cannot bypass it', async t => {
  const app = Fastify();
  t.after(() => app.close());
  let writes = 0,
    prepared,
    consumed;
  app.addHook('onRequest', async req => {
    req.siteopsAuth = { type: 'dashboard_session', subject: 'owner' };
  });
  registerHttpActionGuard(app, {
    state: async () => ({ revision: 1 }),
    approvals: {
      prepare: async input => {
        prepared = input;
        return { id: 'approval', status: 'pending' };
      },
      consume: async input => {
        consumed = input;
        if (input.id !== 'approved') throw Object.assign(Error('denied'), { statusCode: 409 });
      }
    }
  });
  app.post('/api/previews/:id/apply', capability('change_apply'), () => {
    writes++;
    return { verified: true };
  });
  const first = await app.inject({ method: 'POST', url: '/api/previews/preview-a/apply', payload: {} });
  assert.equal(first.statusCode, 428);
  assert.equal(writes, 0);
  assert.equal(prepared.args.path, '/api/previews/preview-a/apply');
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/previews/preview-a/apply',
        headers: { 'x-siteops-approval': 'invalid' },
        payload: {}
      })
    ).statusCode,
    409
  );
  assert.equal(writes, 0);
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/previews/preview-a/apply',
        headers: { 'x-siteops-approval': 'approved' },
        payload: {}
      })
    ).json().verified,
    true
  );
  assert.equal(writes, 1);
  assert.deepEqual(consumed.args, prepared.args);
});
test('the declaration at the route decides; an undeclared change needs approval', async t => {
  const app = Fastify();
  t.after(() => app.close());
  app.addHook('onRequest', async req => {
    req.siteopsAuth = { type: 'dashboard_session', subject: 'owner' };
  });
  registerHttpActionGuard(app, {
    state: async () => ({}),
    approvals: { prepare: async () => ({ id: 'approval' }) },
    toolNeedsApproval: name => ({ harmless: false, critical: true })[name]
  });
  const done = async () => ({ done: true });
  app.post('/api/harmless', capability('harmless'), done);
  app.post('/api/critical', capability('critical'), done);
  app.post('/api/both', capability(['harmless', 'critical']), done);
  app.post('/api/unknown-tool', capability('renamed'), done);
  app.post('/api/undeclared', done);
  app.get('/api/undeclared', done);
  app.post('/api/personal', dashboardOnly('Test'), done);
  app.post('/api/personal-critical', dashboardOnly('Test', { approval: true }), done);
  app.post('/login', done);
  const status = async (url, method = 'POST') => (await app.inject({ method, url })).statusCode;
  for (const url of ['/api/harmless', '/api/personal', '/login']) assert.equal(await status(url), 200, url);
  for (const url of [
    '/api/critical',
    '/api/both',
    '/api/unknown-tool',
    '/api/undeclared',
    '/api/personal-critical',
    '/api/%63ritical',
    '/api/critical?x=1'
  ])
    assert.equal(await status(url), 428, url);
  assert.equal(await status('/api/undeclared', 'GET'), 200);
  assert.equal(await status('/api/missing'), 404);
});
