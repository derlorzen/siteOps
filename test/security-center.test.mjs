import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import Fastify from 'fastify';
import { makeReporter, reportSchema, securityCenter } from '../lib/security-center.mjs';
import { createGuardrails } from '../lib/workspace-guardrails.mjs';
import { renderSecurity } from '../lib/security-ui.mjs';

test('strict report schema accepts counters only, isolated from the dashboard', async t => {
  const batch = 'a'.repeat(32);
  assert.deepEqual(reportSchema.parse({ batch, counts: {} }), { batch, counts: {} });
  for (const payload of [
    { batch, counts: { login: -1 } },
    { batch, counts: { ip: 'redacted' } },
    { batch, counts: {}, site: 'other' },
    { batch, counts: { archive: 1.5 } }
  ])
    assert.equal(reportSchema.safeParse(payload).success, false);
  const app = Fastify();
  t.after(() => app.close());
  const center = securityCenter({ db: {}, baseUrl: 'https://test.example' });
  center.register(app, () => {});
  assert.equal(
    (await app.inject({ method: 'POST', url: '/security/report', payload: { batch, counts: {} } })).statusCode,
    401
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/security/report',
        payload: { batch, counts: { data: 'a'.repeat(1100) } }
      })
    ).statusCode,
    413
  );
});

test('probe cooldown affects only unregistered sensor paths and alerts are grouped', async t => {
  const alerts = [],
    events = [];
  const guard = createGuardrails({
    notify: async title => alerts.push(title),
    track: (...item) => events.push(item),
    pause: async () => {}
  });
  const app = Fastify();
  t.after(() => app.close());
  app.addHook('onRequest', guard.check);
  app.addHook('onResponse', guard.observe);
  app.get('/ready', () => ({ ok: true }));
  app.get('/exercise', (_req, reply) => reply.code(503).send());
  for (let i = 0; i < 6; i++) assert.equal((await app.inject('/.env')).statusCode, i < 5 ? 404 : 429);
  assert.equal((await app.inject('/ready')).statusCode, 200);
  assert.deepEqual(events.at(-1), ['config', true]);
  for (let i = 0; i < 6; i++) await app.inject('/exercise');
  assert.equal(alerts.length, 2);
});
test('actor limits reset after a minute and leave other actors unaffected', async () => {
  let now = 0;
  const guard = createGuardrails({ now: () => now });
  const req = {
    method: 'POST',
    siteopsAuth: { subject: 'first' },
    routeOptions: { url: '/api/video-suite/chat-images' }
  };
  const reply = {
    header() {
      return this;
    },
    code(code) {
      this.status = code;
      return this;
    },
    send() {
      return this.status;
    }
  };
  for (let i = 0; i < 30; i++) assert.equal(await guard.quota(req, reply), undefined);
  assert.equal(await guard.quota(req, reply), 429);
  assert.equal(await guard.quota({ ...req, siteopsAuth: { subject: 'second' } }, reply), undefined);
  now = 61000;
  assert.equal(await guard.quota(req, reply), undefined);
});
test('security report distinguishes no data from zero events and escapes website names', () => {
  const html = renderSecurity({
    days: 1,
    sources: [
      { id: 'one', name: '<a>', domain: 'example.test' },
      { id: 'two', source: 's', enabled: 1, name: 'Two', domain: 'test.example' }
    ],
    stats: [],
    trend: [],
    logs: []
  });
  assert.ok(html.includes('&lt;a&gt;'));
  for (const label of ['Nicht verbunden', 'Wartet auf erste Meldung', 'Keine Treffer gemeldet'])
    assert.ok(html.includes(label));
});
const php = process.env.SITEOPS_PHP || 'php';
const args = process.env.SITEOPS_PHP_INI ? ['-c', process.env.SITEOPS_PHP_INI] : [];
test(
  'standalone PHP sensor only counts rejected requests and never successful admin calls',
  { skip: spawnSync(php, [...args, '-v']).status !== 0 },
  async () => {
    await assert.rejects(makeReporter('http://localhost', 'unused'));
    const file = await makeReporter('https://test.example', 'a'.repeat(43));
    assert.ok(file.includes('https://test.example/security/report'));
    const exercise = spawnSync(php, args, {
      encoding: 'utf8',
      input:
        file +
        String.raw`
echo json_encode([SecurityReporter::category('/.env',404),SecurityReporter::category('/admin',200),SecurityReporter::category('/wp-admin/',200),SecurityReporter::category('/backup.zip',403),SecurityReporter::category('/login',401)]);
`
    });
    assert.equal(exercise.status, 0, exercise.stderr);
    assert.deepEqual(JSON.parse(exercise.stdout), ['config', null, null, 'archive', 'login']);
  }
);

test(
  'retry of an empty heartbeat remains a valid object and preserves concurrent counters',
  { skip: spawnSync(php, [...args, '-v']).status !== 0 },
  async () => {
    const file = await makeReporter('https://test.example', 'a'.repeat(43));
    const result = spawnSync(php, args, {
      encoding: 'utf8',
      input:
        file +
        String.raw`
function curl_init($url) { throw new \RuntimeException('simulated outage'); }
$dir = sys_get_temp_dir().'/siteops-heartbeat-'.bin2hex(random_bytes(10));
mkdir($dir,0700);
try {
  $token = str_repeat('a',43);
  $path = $dir.'/.siteops-security-'.substr(hash('sha256',$token),0,12).'.json';
  file_put_contents($path,json_encode(['batch'=>['batch'=>str_repeat('c',32),'counts'=>(object)[]],'retry'=>0]));
  try {
    (new \ReflectionMethod(SecurityReporter::class,'flush'))->invoke(null,'https://test.example',$token,$dir,'login',false);
  } catch (\RuntimeException $e) {
    if ($e->getMessage() !== 'simulated outage') throw $e;
  }
  echo file_get_contents($path);
} finally { unlink($path); rmdir($dir); }
`
    });
    assert.equal(result.status, 0, result.stderr);
    const state = JSON.parse(result.stdout);
    assert.deepEqual(reportSchema.parse(state.batch), { batch: 'c'.repeat(32), counts: {} });
    assert.deepEqual(state.counts, { login: 1 });
  }
);
