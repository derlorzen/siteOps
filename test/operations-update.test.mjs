import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnose, alertTitle } from '../lib/monitor-diagnosis.mjs';
import { readIncident, renderIncident } from '../lib/incident-view.mjs';
import { changeLabel } from '../lib/operation-status.mjs';
import { jobState, backupHealth, newer } from '../lib/operations-hub.mjs';
import { renderWorkHome } from '../lib/product-ui.mjs';
import { reviewOptions } from '../lib/project-review.mjs';
test('an HTTP 200 response can still have a content problem', () => {
  const r = { status: 200, checks: { http: true, title: false }, title: '<test>' };
  assert.equal(diagnose({ result: r }).http, 'HTTP 200');
  assert.match(alertTitle('example.test', r), /Seitentitel/);
  assert.equal(
    diagnose({ status: null, checks: { deployment: false, http: false } }).reason,
    'Anwendungszustand unbestätigt'
  );
});
test('incident pages read only 50 rows, escape payloads and keep the latest diagnosis', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const q = async (sql, params) => {
    if (sql.includes('i.*')) return { rows: [{ id, domain: 'test', slug: 'test', status: 'open' }] };
    if (sql.includes('COUNT')) return { rows: [{ total: 11780, repeats: 11770 }] };
    if (sql.includes('OFFSET')) {
      assert.deepEqual(params, [id, 50, 50]);
      return { rows: [{ event_type: 'check_failed', details: '<script>' }] };
    }
    return { rows: [{ details: { result: { checks: { title: false }, status: 200 } } }] };
  };
  const i = await readIncident(q, id, { offset: '50' });
  assert.equal(i.next_offset, 100);
  const html = renderIncident(i, () => '-');
  assert.match(html, /Seitentitel/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /offset=100/);
  await assert.rejects(readIncident(q, id, { offset: -1 }));
});
test('backup evidence and version comparisons preserve an unknown state', () => {
  const site = { enabled: 1, backup_enabled: 1, backup_interval_seconds: 60 };
  assert.equal(backupHealth(site)[0], 'attention');
  assert.equal(backupHealth({ ...site, saved: new Date(1000) }, 62000)[0], 'attention');
  assert.equal(backupHealth({ ...site, deployment_mode: 'coolify' })[0], 'external');
  assert.equal(newer('26.9.9', '26.15.1'), true);
  assert.equal(newer('26.15.1', null), null);
  assert.equal(jobState('verifying'), 'running');
  assert.equal(jobState('stale'), 'unknown');
  assert.equal(jobState('expired'), 'cancelled');
  assert.equal(jobState('pending'), 'waiting');
  assert.equal(jobState('invalid'), 'unknown');
});
test('dashboard collapses repeat events for one incident only', () => {
  const entries = ['a', 'a', 'b'].map(incident_id => ({
    incident_id,
    title: 'Störung',
    url: '/incidents/' + incident_id
  }));
  const html = renderWorkHome({
    sources: { tasks: { status: 'available' }, activity: { status: 'available' } },
    activity: { entries }
  });
  assert.equal(html.match(/Störung/g)?.length, 2);
});
test('review candidates exclude internal metadata and draft invoices', () => {
  const rows = reviewOptions(
    {
      sites: [{ id: 'a', domain: 'public.example', status: { label: 'ok' }, credential: 'private' }],
      invoices: [{ status: 'draft', invoice_number: 'private' }]
    },
    [{ id: 'test', name: 'Öffentlich', notes: 'private' }]
  );
  assert.equal(rows.length, 2);
  assert.doesNotMatch(JSON.stringify(rows), /private/);
});

test('website changes distinguish transferred files, an unhealthy check and an unconfirmed trigger', () => {
  assert.equal(jobState('deployed'), 'completed');
  assert.equal(changeLabel('deployed'), 'Übertragen');
  assert.equal(jobState('deployed_unhealthy'), 'failed');
  assert.match(changeLabel('deployed_unhealthy'), /fehlgeschlagen/);
  assert.equal(jobState('deploy_triggered'), 'unknown');
  assert.match(changeLabel('deploy_triggered'), /Ergebnis offen/);
  assert.equal(changeLabel('legacy'), 'legacy');
});
