import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupEntries, importLagentoDraft, lagentoStatuses, sourceUuid } from '../lib/lagentools-import.mjs';

const customer = '11111111-1111-4111-8111-111111111111';
const payload = {
  format: 'lagentools-siteops-v1',
  customer: 'Lagento',
  hourly_cents: 8900,
  entries: [
    { source_id: '12', day: '2026-12-29', minutes: 31, description: '#42 Artikelpflege', task_id: '42' },
    { source_id: '13', day: '2026-12-30', minutes: 10, description: '#42 Artikelpflege', task_id: '42' },
    { source_id: '14', day: '2026-12-30', minutes: 15, description: '#43 Versand', task_id: '43' }
  ]
};

function model() {
  const itemMap = new Map(),
    sources = new Map(),
    legacy = [],
    invoices = new Map();
  let totals,
    commits = 0;
  const conn = {
    beginTransaction: async () => {},
    commit: async () => {
      commits++;
    },
    rollback: async () => {},
    release: () => {},
    query: async (sql, p) => {
      if (sql.startsWith('SELECT id,name,active')) return [[{ id: customer, name: 'Lagento GmbH', active: 1 }]];
      if (sql.startsWith('SELECT s.source_id'))
        return [
          [...sources]
            .filter(([id]) => p.includes(id))
            .map(([source_id, s]) => ({
              source_id,
              invoice_id: itemMap.get(s.id).invoice_id,
              customer_id: customer,
              status: 'draft'
            }))
        ];
      if (sql.startsWith('SELECT e.id,e.entry_date')) return [legacy.filter(e => p.includes(e.id))];
      if (sql.startsWith('SELECT * FROM invoices')) return [[invoices.get(p[0])].filter(Boolean)];
      if (sql.startsWith('SELECT ii.*'))
        return [
          [...itemMap.values()]
            .filter(i => i.invoice_id === p[0])
            .map(i => ({
              ...i,
              task_key: [...sources.values()].find(s => s.id === i.id)?.task,
              source_minutes: [...sources.values()].filter(s => s.id === i.id).reduce((n, s) => n + s.minutes, 0)
            }))
        ];
      if (sql.startsWith('INSERT INTO invoices')) {
        invoices.set(p[0], { id: p[0], customer_id: customer, status: 'draft', service_from: p[2], service_to: p[3] });
        return [[]];
      }
      if (sql.startsWith('INSERT INTO invoice_items')) {
        const [
          id,
          invoice_id,
          description,
          entry_date,
          duration_seconds,
          hourly_cents,
          amount_cents,
          quantity,
          unit,
          sort_position
        ] = p;
        itemMap.set(id, {
          id,
          invoice_id,
          description,
          entry_date,
          duration_seconds,
          hourly_cents,
          amount_cents,
          quantity,
          unit,
          sort_position
        });
        return [[]];
      }
      if (sql.startsWith('INSERT INTO lagentools_invoice_sources')) {
        for (let i = 0; i < p.length; i += 6) sources.set(p[i], { id: p[i + 1], task: p[i + 2], minutes: p[i + 4] });
        return [[]];
      }
      if (sql.startsWith('UPDATE invoice_items')) {
        const [entry_date, duration_seconds, amount_cents, quantity, id] = p;
        Object.assign(itemMap.get(id), { entry_date, duration_seconds, amount_cents, quantity });
        return [[]];
      }
      if (sql.startsWith('UPDATE invoices SET')) {
        totals = p;
        return [[]];
      }
      throw Error('Unexpected SQL: ' + sql);
    }
  };
  return {
    db: { getConnection: async () => conn, query: conn.query },
    itemMap,
    sources,
    legacy,
    totals: () => totals,
    commits: () => commits
  };
}

test('groups minutes by stable task, rounding once per position', () => {
  const g = groupEntries(payload.entries, 8900);
  assert.equal(g.length, 2);
  assert.equal(g[0].minutes, 41);
  assert.equal(g[0].amount, 6082);
  assert.equal(g[1].amount, 2225);
  assert.throws(() => groupEntries([{ ...payload.entries[0], task_id: '43' }], 8900));
});

test('one line per task, source-level markers, retry and append', async () => {
  const m = model();
  const first = await importLagentoDraft(m.db, { customer_id: customer, payload });
  assert.equal(first.imported, 3);
  assert.equal(first.positions, 2);
  assert.equal(m.itemMap.size, 2);
  assert.equal(m.sources.size, 3);
  assert.equal(m.sources.get('12').id, m.sources.get('13').id);
  assert.equal(m.totals()[2], 8307);
  assert.deepEqual(
    first.statuses.map(s => s.status),
    ['draft', 'draft', 'draft']
  );
  const retry = await importLagentoDraft(m.db, { customer_id: customer, payload });
  assert.equal(retry.imported, 0);
  assert.equal(retry.skipped, 3);
  const added = await importLagentoDraft(m.db, {
    customer_id: customer,
    draft_id: first.invoice_id,
    payload: { ...payload, entries: [{ ...payload.entries[0], source_id: '15', minutes: 19 }] }
  });
  assert.equal(added.imported, 1);
  assert.equal(m.itemMap.size, 2);
  assert.equal(m.itemMap.get(m.sources.get('12').id).amount_cents, 8900);
  assert.equal(m.totals()[2], 11125);
  const statuses = await lagentoStatuses(m.db, { source_ids: ['12', '15', '16'] });
  assert.deepEqual(
    statuses.statuses.map(s => s.status),
    ['draft', 'draft', 'open']
  );
});

test('legacy source already assigned and duplicate IDs rejected', async () => {
  const m = model();
  m.legacy.push({ id: sourceUuid('entry:12'), customer_id: customer, invoice_id: 'old-invoice', status: 'issued' });
  const result = await importLagentoDraft(m.db, {
    customer_id: customer,
    payload: { ...payload, entries: [payload.entries[0]] }
  });
  assert.equal(result.skipped, 1);
  assert.equal(result.statuses[0].status, 'issued');
  await assert.rejects(
    importLagentoDraft(m.db, {
      customer_id: customer,
      payload: { ...payload, entries: [payload.entries[0], payload.entries[0]] }
    })
  );
});
