import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackoff, createScheduler } from '../lib/scheduler.mjs';

const MINUTE = 60_000;
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
function setup(t, options) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lines = [];
  const log = { info: (...x) => lines.push(['info', ...x]), error: (...x) => lines.push(['error', ...x]) };
  const pass = async ms => {
    t.mock.timers.tick(ms);
    await settle();
  };
  return { scheduler: createScheduler({ log, ...options }), lines, pass };
}

test('runs at the start or after one pause, never overlaps, and stops', async t => {
  const { scheduler, pass } = setup(t);
  const runs = { now: 0, later: 0, slow: 0 };
  let finish;
  scheduler.add({ name: 'now', every: 1000, run: async () => void runs.now++ });
  scheduler.add({ name: 'later', every: 1000, atStart: false, run: async () => void runs.later++ });
  scheduler.add({
    name: 'slow',
    every: 1000,
    run: () => {
      runs.slow++;
      return new Promise(resolve => {
        finish = resolve;
      });
    }
  });
  scheduler.start();
  await pass(0);
  assert.deepEqual(runs, { now: 1, later: 0, slow: 1 });
  await pass(1000);
  await pass(1000);
  assert.deepEqual(runs, { now: 3, later: 2, slow: 1 });
  scheduler.run('slow');
  assert.equal(runs.slow, 1);
  finish();
  await settle();
  await pass(1000);
  assert.equal(runs.slow, 2);

  // Stopping waits for the running round and plans no further one.
  let stopped = false;
  const stopping = scheduler.stop().then(() => {
    stopped = true;
  });
  await settle();
  assert.equal(stopped, false);
  finish();
  await stopping;
  const before = { ...runs };
  await pass(10 * MINUTE);
  assert.deepEqual(runs, before);
});

test('stopping gives up on a round that does not end', async t => {
  const { scheduler, pass } = setup(t);
  scheduler.add({ name: 'stuck', every: 1000, run: () => new Promise(() => {}) });
  scheduler.start();
  await pass(0);
  const stopping = scheduler.stop(5000);
  await pass(5000);
  await stopping;
});

test('a failing worker waits longer each time, leaves the others alone and logs no message', async t => {
  const { scheduler, lines, pass } = setup(t);
  let broken = true,
    runs = 0,
    others = 0;
  scheduler.add({
    name: 'database',
    every: 30_000,
    run: async () => {
      runs++;
      if (broken) throw Object.assign(new Error('password=super-secret'), { code: 'ECONNREFUSED' });
    }
  });
  // Also when the work throws before it returns a promise.
  scheduler.add({
    name: 'sync',
    every: 24 * 60 * MINUTE,
    run: () => {
      throw new Error('super-secret');
    }
  });
  scheduler.add({ name: 'other', every: 30_000, run: async () => void others++ });
  scheduler.start();
  await pass(0);
  assert.equal(runs, 1);
  const waits = [30_000, 60_000, 120_000, 240_000, 300_000, 300_000];
  for (const [index, wait] of waits.entries()) {
    await pass(wait - 1);
    assert.equal(runs, index + 1);
    await pass(1);
    assert.equal(runs, index + 2);
  }
  assert.ok(others > 6);
  assert.doesNotMatch(JSON.stringify(lines), /super-secret/);
  assert.match(JSON.stringify(lines), /database fehlgeschlagen \(7x in Folge\).*ECONNREFUSED/);
  broken = false;
  await pass(300_000);
  assert.match(JSON.stringify(lines.at(-1)), /database läuft wieder/);
  const healthy = runs;
  await pass(30_000);
  assert.equal(runs, healthy + 1);
});

test('a lock is taken for the whole round, returned, and never kept by a broken connection', async t => {
  const calls = [];
  let acquired = 1,
    releaseFails = false;
  const locks = {
    getConnection: async () => ({
      query: async (sql, params) => {
        calls.push(sql.match(/GET_LOCK|RELEASE_LOCK/)[0] + ' ' + params[0]);
        if (releaseFails && sql.includes('RELEASE')) throw Object.assign(new Error('gone'), { code: 'ECONNRESET' });
        return [[{ acquired }]];
      },
      release: () => calls.push('zurück'),
      destroy: () => calls.push('getrennt')
    })
  };
  const { scheduler, lines } = setup(t, { locks });
  let work = async () => calls.push('Arbeit');
  scheduler.add({ name: 'deploy', every: 1000, lock: 'siteops:deploy', run: () => work() });
  await scheduler.run('deploy');
  assert.deepEqual(calls.splice(0), ['GET_LOCK siteops:deploy', 'Arbeit', 'RELEASE_LOCK siteops:deploy', 'zurück']);

  acquired = 0;
  await scheduler.run('deploy');
  assert.deepEqual(calls.splice(0), ['GET_LOCK siteops:deploy', 'zurück']);
  assert.deepEqual(lines, []);

  acquired = 1;
  work = async () => {
    throw new Error('Arbeit gescheitert');
  };
  await scheduler.run('deploy');
  assert.deepEqual(calls.splice(0), ['GET_LOCK siteops:deploy', 'RELEASE_LOCK siteops:deploy', 'getrennt']);

  work = async () => {};
  releaseFails = true;
  await scheduler.run('deploy');
  assert.equal(calls.at(-1), 'getrennt');
});

test('invalid and duplicate workers are refused', () => {
  const scheduler = createScheduler({});
  const run = async () => {};
  scheduler.add({ name: 'a', every: 1, run });
  for (const worker of [
    { name: 'a', every: 1, run },
    { every: 1, run },
    { name: 'b', every: NaN, run },
    { name: 'c', every: 1 }
  ])
    assert.throws(() => scheduler.add(worker), TypeError);
});

test('backoff doubles per key up to its limit and forgets a key on success', () => {
  let time = 0;
  const backoff = createBackoff({ base: MINUTE, max: 5 * MINUTE, now: () => time });
  assert.equal(backoff.due('a'), true);
  assert.deepEqual(
    [1, 2, 3, 4, 5].map(() => backoff.failed('a') / MINUTE),
    [1, 2, 4, 5, 5]
  );
  assert.equal(backoff.due('a'), false);
  assert.equal(backoff.due('b'), true);
  time = 5 * MINUTE;
  assert.equal(backoff.due('a'), true);
  backoff.clear('a');
  assert.equal(backoff.failed('a'), MINUTE);
});
