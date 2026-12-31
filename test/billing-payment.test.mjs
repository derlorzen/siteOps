import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBillingController } from '../lib/billing.mjs';

test('invoice payment accepts a past day and defaults to the current timestamp', async () => {
  const updates = [];
  const db = {
    async query(sql, params) {
      if (sql.startsWith('UPDATE invoices')) {
        assert.match(sql, /status='issued'/);
        updates.push(params);
        return [{ affectedRows: 1 }];
      }
      return [[{ id: 'invoice' }]];
    }
  };
  const billing = createBillingController({ db });
  await billing.paid('invoice', { paid_date: '2024-02-29' });
  await billing.paid('legacy');
  assert.deepEqual(updates, [
    ['2024-02-29 12:00:00', 'invoice'],
    [null, 'legacy']
  ]);
  for (const paid_date of ['2025-02-29', '', '9999-12-31']) {
    await assert.rejects(billing.paid('invoice', { paid_date }));
  }
  assert.equal(updates.length, 2);
});
