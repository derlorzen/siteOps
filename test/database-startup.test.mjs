import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForDatabase } from '../lib/database-startup.mjs';

const failure = code => Object.assign(new Error('private connection details'), { code });
test('database probe tolerates delayed startup without replaying writes or logging credentials', async () => {
  const delays = [],
    logs = [],
    probes = [];
  const failures = [new AggregateError([failure('ECONNREFUSED'), failure('EHOSTUNREACH')]), failure('EAI_AGAIN')];
  await waitForDatabase(
    {
      async query({ sql }) {
        probes.push(sql);
        if (failures.length) throw failures.shift();
      }
    },
    { wait: async delay => delays.push(delay), warn: (...args) => logs.push(args) }
  );
  assert.deepEqual(probes, ['SELECT 1', 'SELECT 1', 'SELECT 1']);
  assert.deepEqual(delays, [1000, 2000]);
  assert.doesNotMatch(JSON.stringify(logs), /private/);
});

test('bad credentials and database permissions fail immediately', async () => {
  for (const error of [
    failure('ER_ACCESS_DENIED_ERROR'),
    new AggregateError([failure('ETIMEDOUT'), failure('ER_DBACCESS_DENIED_ERROR')])
  ]) {
    await assert.rejects(
      waitForDatabase(
        {
          query: async () => {
            throw error;
          }
        },
        { wait: assert.fail, warn: assert.fail }
      ),
      e => e === error
    );
  }
});

test('persistent database failure exhausts the retry budget', async () => {
  let attempts = 0,
    waited = 0;
  await assert.rejects(
    waitForDatabase(
      {
        query: async () => {
          attempts++;
          throw failure('ECONNREFUSED');
        }
      },
      {
        wait: async delay => {
          waited += delay;
        },
        warn: () => {}
      }
    ),
    { code: 'ECONNREFUSED' }
  );
  assert.equal(attempts, 10);
  assert.equal(waited, 65000);
});

test('server continues probing a late MySQL service after the initial startup window', async () => {
  const delays = [];
  let attempts = 0;
  await waitForDatabase(
    {
      async query({ sql, timeout }) {
        assert.equal(sql, 'SELECT 1');
        assert.equal(timeout, 3000);
        if (++attempts < 14) throw failure('ECONNREFUSED');
      }
    },
    { keepProbing: true, wait: async delay => delays.push(delay), warn: () => {} }
  );
  assert.equal(attempts, 14);
  assert.deepEqual(delays.slice(9), [30000, 30000, 30000, 30000]);
});

test('server stops probing on a permanent error even after a transient outage', async () => {
  let attempts = 0;
  await assert.rejects(
    waitForDatabase(
      {
        async query() {
          if (++attempts === 1) throw failure('EAI_AGAIN');
          throw failure('ER_ACCESS_DENIED_ERROR');
        }
      },
      { keepProbing: true, wait: async () => {}, warn: () => {} }
    ),
    { code: 'ER_ACCESS_DENIED_ERROR' }
  );
  assert.equal(attempts, 2);
});
