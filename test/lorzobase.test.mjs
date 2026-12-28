import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { createFleet, registerLorzoBase, resourceInfo } from '../lib/lorzobase.mjs';
import { parseForm, parseInventory, parseResource } from '../lib/lorzobase-inventory.mjs';
import { compareVersions } from '../lib/lorzobase-release.mjs';
import { needsHttpApproval } from '../lib/http-action-guard.mjs';

const base = 'https://panel.example.org';
const inventory = JSON.stringify(
  ['team', 'shop', 'race', 'main'].map((name, i) => ({
    name,
    server: 'demo',
    api: i === 1 ? undefined : 'https://' + name + '.example.org',
    resource: base + '/project/demo/environment/prod/' + (i === 3 ? 'service/' : 'application/') + name
  }))
);
const [first, second, third] = parseInventory(inventory);
const backupId = 'da6ca29a-9e90-470d-b0da-6bbfa969950e';
const token = 'lorz_mcp_testing_only_do_not_use';
// In-memory inventory. The SQL behind it runs against real MySQL in lorzobase-mysql.mjs.
function memoryStore(raw) {
  let items = parseInventory(raw);
  return {
    configError: false,
    list: async () => items,
    add: async item => items.push(item),
    update: async (id, form) => {
      items = items.map(i => (i.id === id ? { ...i, ...form } : i));
    },
    remove: async id => {
      items = items.filter(i => i.id !== id);
    },
    resetMonitoring: async () => {},
    recheckBackups: async () => {}
  };
}
function fixture(raw = inventory) {
  const calls = [];
  const data = {
    status: 'running:healthy',
    git_branch: 'main',
    docker_compose_raw:
      'image: ghcr.io/example/lorzobase:0.6.1@sha256:example\nimage: postgres:17-alpine\nPASSWORD=hiddenvalue'
  };
  const get = async uuid => ({ ...data, uuid });
  const stored = new Map();
  const backup = {
    id: backupId,
    status: 'ok',
    error: 'hiddenvalue',
    verifiedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    encrypted: true,
    size: 300
  };
  const options = {
    store: memoryStore(raw),
    release: async () => '0.10.0',
    db: {
      query: async (sql, params) =>
        sql.includes('app_settings')
          ? [[{ setting_value: stored.get(params[0]) }]]
          : sql.includes('coolify_connections')
            ? [[{ base_url: base, encrypted_token: 'hiddenvalue' }]]
            : [[]]
    },
    decrypt: x => x,
    storeSetting: async (key, val, opts) => {
      assert.equal(opts.secret, true);
      stored.set(key, val);
    },
    makeClient: () => ({
      application: get,
      service: get,
      applications: async () => [{ uuid: 'found1', name: 'lorzobase-next' }],
      services: async () => [],
      startApplication: async id => {
        calls.push(['deploy', id]);
        return { deployment_uuid: 'test' };
      }
    }),
    http: async (url, opts) => {
      calls.push([url, opts]);
      if (url.endsWith('/health/ready')) {
        assert.equal(opts.headers, undefined);
        if (url.includes('race.')) throw Error('hiddenvalue');
        return { status: 200, body: '{"status":"ok","version":"0.7.1"}' };
      }
      assert.equal(opts.headers.Authorization, 'Bearer ' + token);
      const { id, method, params } = JSON.parse(opts.body);
      const result =
        method === 'tools/list'
          ? { tools: ['overview', 'list_backups', 'create_backup', 'restore_backup'].map(name => ({ name })) }
          : {
              content: [
                {
                  text:
                    params.name === 'overview'
                      ? '{"database_bytes":"12345","storage_bytes":0,"email":"hiddenvalue"}'
                      : params.name === 'list_backups'
                        ? JSON.stringify([backup])
                        : params.arguments.confirmation
                          ? '{"ok":true}'
                          : 'Not executed. Then call again with confirmation: "example-code"'
                }
              ]
            };
      return { status: 200, body: JSON.stringify({ result, id }) };
    }
  };
  const fleet = createFleet(options);
  return {
    fleet,
    options,
    calls,
    data,
    backup,
    stored,
    connect: () => fleet.connect(first.id, { host: first.api, token })
  };
}
test('private inventory, explicit API, unique identities and strict URLs', () => {
  assert.equal(parseInventory(Buffer.from(inventory).toString('base64url')).length, 4);
  assert.throws(() => parseInventory(inventory.replace('https://team', 'http://team')));
  assert.throws(() => parseInventory(inventory.replace('https://team', 'https://user:pass@team')));
  assert.throws(() => parseInventory(inventory.replace('application/team', 'application/shop')));
  assert.throws(() => parseInventory(inventory.replace('application/shop', 'application/shop/logs')));
  assert.equal(compareVersions('0.9.9', '0.10.0'), true);
  assert.equal(compareVersions('0.10.0', '0.9.9'), false);
  assert.equal(compareVersions('latest', '0.7.0'), null);
  assert.equal(resourceInfo({ status: 'running:unhealthy' }).stack, 'error');
});
test('four independent probes, internal stack, failed probe and redaction', async () => {
  const { fleet, calls } = fixture();
  const a = await fleet.overview();
  assert.equal(a.items.length, 4);
  assert.equal(a.items[0].current, '0.7.1');
  assert.equal(a.items[1].ready, 'internal');
  assert.equal(a.items[1].current, '0.6.1');
  assert.equal(a.items[1].postgres, '17');
  assert.equal(a.items[2].status, 'error');
  assert.equal(a.items[3].kind, 'service');
  assert.equal(calls.length, 3);
  assert.doesNotMatch(JSON.stringify(a), /hiddenvalue|PASSWORD|sha256/);
});
test('MCP token bound to the exact instance and never returned', async () => {
  const { fleet, connect } = fixture();
  await assert.rejects(fleet.connect(second.id, { host: null, token }));
  await assert.rejects(fleet.connect(first.id, { host: third.api, token }));
  await connect();
  const a = await fleet.overview();
  assert.equal(a.items[0].extra.dbBytes, 12345);
  assert.equal(a.items[0].extra.fileBytes, 0);
  assert.equal(a.items[0].extra.backups[0].id, backupId);
  assert.equal(a.items[2].connected, false);
  assert.doesNotMatch(JSON.stringify(a), /hiddenvalue|lorz_mcp_|example-code/);
});
test('restore only to an isolated target after session-bound, single-use confirmation', async () => {
  const { fleet, connect, calls } = fixture();
  await connect();
  const action = 'restore_backup';
  await assert.rejects(fleet.prepare(first.id, { action, backupId: 'other' }, 'session'));
  const r = await fleet.prepare(first.id, { action, backupId }, 'session');
  const args = { ticket: r.ticket, action, confirm: first.name };
  await assert.rejects(fleet.execute(first.id, args, 'other'));
  await assert.rejects(fleet.execute(third.id, args, 'session'));
  await assert.rejects(fleet.execute(first.id, { ...args, action: 'create_backup' }, 'session'));
  await assert.rejects(fleet.execute(first.id, { ...args, confirm: 'other' }, 'session'));
  await fleet.execute(first.id, args, 'session');
  await assert.rejects(fleet.execute(first.id, args, 'session'));
  const params = JSON.parse(calls.at(-1)[1].body).params;
  assert.deepEqual(params.arguments, { id: backupId, target: first.api + '/mcp', confirmation: 'example-code' });
  assert.equal(needsHttpApproval('POST', '/api/lorzobase/' + first.id + '/execute'), true);
});
test('deploy requires recent backup and unchanged stack configuration', async () => {
  const { fleet, connect, data, backup, calls } = fixture();
  const action = 'deploy';
  await connect();
  let r = await fleet.prepare(first.id, { action }, 'a');
  data.git_branch = 'next';
  await assert.rejects(fleet.execute(first.id, { ticket: r.ticket, action, confirm: first.name }, 'a'));
  assert.ok(calls.every(c => c[0] !== 'deploy'));
  r = await fleet.prepare(first.id, { action }, 'a');
  await fleet.execute(first.id, { ticket: r.ticket, action, confirm: first.name }, 'a');
  assert.deepEqual(calls.at(-1), ['deploy', 'team']);
  backup.finishedAt = '2000-01-01T00:00:00Z';
  await assert.rejects(fleet.prepare(first.id, { action }, 'a'));
});
test('dashboard routes, assets, session guard and inventory failures', async t => {
  const app = Fastify();
  t.after(() => app.close());
  const { options } = fixture();
  registerLorzoBase(app, { ...options, page: (_title, body) => body });
  for (const url of ['/lorzobase', '/assets/lorzobase.js', '/assets/lorzobase.css', '/api/lorzobase'])
    assert.equal((await app.inject({ url })).statusCode, 200);
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/lorzobase/' + first.id + '/connect', payload: {} })).statusCode,
    403
  );
  for (const [method, url] of [
    ['POST', '/api/lorzobase'],
    ['PUT', '/api/lorzobase/' + first.id],
    ['DELETE', '/api/lorzobase/' + first.id]
  ])
    assert.equal((await app.inject({ method, url, payload: {} })).statusCode, 403);
  assert.equal((await app.inject({ url: '/api/lorzobase/unknown/history' })).statusCode, 404);
});
test('instances are managed at runtime and a changed address never inherits the token', async () => {
  const { fleet, stored, connect } = fixture();
  const resource = base + '/project/demo/environment/prod/service/extra';
  const form = { name: 'Extra', api: 'https://extra.example.org' };
  await assert.rejects(fleet.create(null, { ...form, resource: resource.replace('panel', 'other') }), /Verbindung/);
  await assert.rejects(fleet.create(null, { ...form, resource, api: first.api }), /gehört bereits/);
  await assert.rejects(fleet.create(null, { ...form, resource, api: 'http://extra.example.org' }), /HTTPS/);
  await assert.rejects(fleet.create(null, { ...form, resource: 'kein Link' }), /Ungültige Adresse/);
  const { id } = await fleet.create(null, { ...form, resource });
  let a = await fleet.overview();
  assert.equal(a.items.length, 5);
  assert.equal(a.items.at(-1).backupMaxHours, 36);
  assert.deepEqual(
    a.candidates.map(c => c.name),
    ['lorzobase-next']
  );
  await fleet.create(null, { name: 'Next', candidate: a.candidates[0].id });
  a = await fleet.overview();
  assert.equal(a.items.at(-1).kind, 'application');
  assert.equal(a.candidates.length, 0);

  await connect();
  assert.equal([...stored.values()].filter(Boolean).length, 1);
  const same = await fleet.update(first.id, { name: 'Team 2', api: first.api });
  assert.equal(same.tokenRemoved, false);
  assert.equal([...stored.values()].filter(Boolean).length, 1);
  const moved = await fleet.update(first.id, { name: 'Team 2', api: 'https://moved.example.org' });
  assert.equal(moved.tokenRemoved, true);
  assert.equal([...stored.values()].filter(Boolean).length, 0);
  assert.equal((await fleet.overview()).items[0].connected, false);
  await fleet.remove(id);
  await assert.rejects(fleet.remove(id), /Unbekannte Instanz/);
  assert.throws(() => parseForm({ name: 'x', backupMaxHours: 9999 }), /backupMaxHours/);
  assert.throws(() => parseResource(resource + '?x=1'));
});
