import test from 'node:test';
import assert from 'node:assert/strict';
import { collectCapabilities } from '../scripts/capability-matrix.mjs';

test('every real UI API route has existing MCP capabilities or an explicit reviewed exception', async () => {
  const data = await collectCapabilities();
  assert.ok(data.rows.length > 250);
  assert.ok(data.tools.length > 200);
  assert.deepEqual(
    data.missing,
    [],
    'New business functions need MCP coverage or a concrete reviewed security/technical exception.'
  );
  const approval = Object.fromEntries(data.rows.map(row => [row.method + ' ' + row.path, row.approval]));
  for (const key of [
    'POST /api/video-suite/chat',
    'POST /api/video-studio/jobs/:id/render',
    'DELETE /api/hosting/allinkl/accounts/:id/dns/:recordId',
    'DELETE /api/hosting/allinkl/ssl/:hostname',
    'POST /api/coolify/commands/run',
    'POST /api/lorzcms/installations',
    'POST /api/lorzcms/installations/:id/admin-recovery',
    'POST /api/lorzcms/installations/:id/resume',
    'POST /api/lorzcms/releases',
    'POST /api/lorzobase/:id/execute',
    'POST /api/settings/alert-test',
    'POST /api/settings/pagespeed-test',
    'POST /api/previews/:id/apply',
    'POST /api/billing/invoices/:id/append-entries',
    'POST /api/billing/invoices/:id/reset-draft',
    'POST /api/billing/invoices/:id/sort',
    'DELETE /api/billing/entries/:id'
  ])
    assert.equal(approval[key], true, key + ' needs an approval');
  for (const key of [
    'PATCH /api/billing/tasks/:id',
    'POST /api/billing/timer/start',
    'GET /api/sites',
    'POST /api/mcp/self-test'
  ])
    assert.equal(approval[key], false, key + ' stays direct');
  for (const tool of data.tools) {
    assert.ok(tool.description, tool.name);
    assert.ok(['read', 'write'].includes(tool.access));
    assert.ok(tool.ui.startsWith('/'));
  }
});
