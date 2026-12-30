import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importLagentoDraft, sourceUuid } from '../lib/lagentools-import.mjs';

const customer = '11111111-1111-4111-8111-111111111111';
const payload = {
  format: 'lagentools-siteops-v1',
  customer: 'Lagento',
  hourly_cents: 8900,
  entries: [{ source_id: '12', day: '2026-12-30', minutes: 31, description: '#42 Artikelpflege' }]
};
function model() {
  let known = [],
    invoice = null,
    commits = 0,
    rolledBack = 0;
  let inserted = [],
    sums = [];
  const conn = {
    beginTransaction: async () => {},
    commit: async () => {
      commits++;
      if (inserted.length) known = inserted.map(e => ({ ...e, invoice_id: invoice }));
    },
    rollback: async () => {
      rolledBack++;
    },
    release: () => {},
    query: async (sql, params) => {
      if (sql.startsWith('SELECT id,name,active')) return [[{ id: customer, name: 'Lagento GmbH', active: 1 }]];
      if (sql.startsWith('SELECT e.id,e.entry_date')) return [known];
      if (sql.startsWith('INSERT INTO customer_projects') || sql.startsWith('INSERT INTO project_tasks')) return [[]];
      if (sql.startsWith('INSERT INTO time_entries')) {
        inserted = [
          {
            id: params[0],
            entry_date: params[2],
            description: params[3],
            duration_seconds: params[4],
            hourly_cents: params[5],
            customer_id: customer,
            billable: 1,
            started_at: null
          }
        ];
        return [[]];
      }
      if (sql.startsWith('INSERT INTO invoices')) {
        invoice = params[0];
        return [[]];
      }
      if (sql.startsWith('INSERT INTO invoice_items')) {
        assert.equal(params[7], 4598);
        return [[]];
      }
      if (sql.startsWith('UPDATE invoices SET')) {
        sums = params;
        return [[]];
      }
      throw Error('Unexpected SQL: ' + sql);
    }
  };
  return { db: { getConnection: async () => conn }, state: () => ({ invoice, commits, rolledBack, inserted, sums }) };
}

test('creates a draft with exact minutes and cents, skips the same source on retry', async () => {
  const { db, state } = model();
  const first = await importLagentoDraft(db, { customer_id: customer, payload });
  assert.equal(first.imported, 1);
  assert.equal(first.skipped, 0);
  assert.equal(state().inserted[0].id, sourceUuid('entry:12'));
  assert.equal(state().inserted[0].duration_seconds, 1860);
  assert.deepEqual(state().sums.slice(2, 5), [4598, 874, 5472]);
  const again = await importLagentoDraft(db, { customer_id: customer, payload });
  assert.equal(again.imported, 0);
  assert.equal(again.skipped, 1);
  assert.equal(again.invoice_id, first.invoice_id);
  assert.equal(state().commits, 2);
});

test('rejects duplicate IDs, wrong payload shape and oversized data before writing', async () => {
  const { db, state } = model();
  await assert.rejects(
    importLagentoDraft(db, {
      customer_id: customer,
      payload: { ...payload, entries: [payload.entries[0], payload.entries[0]] }
    })
  );
  await assert.rejects(importLagentoDraft(db, { customer_id: customer, payload: { ...payload, hourly_cents: -1 } }));
  await assert.rejects(
    importLagentoDraft(db, {
      customer_id: customer,
      payload: { ...payload, entries: Array(501).fill(payload.entries[0]) }
    })
  );
  assert.equal(state().commits, 0);
});
