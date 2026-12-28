import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  alertMessage,
  applyBackups,
  CHECK_EVERY,
  checkDue,
  conditions,
  nextState,
  reconcile
} from '../lib/lorzobase-monitor.mjs';
import { createReleaseCheck } from '../lib/lorzobase-release.mjs';

const MINUTE = 60000,
  HOUR = 3600000,
  T = Date.parse('2026-12-28T10:00:00Z');
const item = { backupMaxHours: 36 };
const run = (probes, from = null) =>
  probes.reduce((state, status, i) => nextState(state, { status, version: '0.7.1' }, T + i * MINUTE), from);
const kinds = map => [...map.keys()].sort();

test('an outage needs three failures, retries quickly and survives unknown results', () => {
  assert.deepEqual(kinds(conditions(item, run(['healthy', 'error', 'error']), null, T)), []);
  const down = run(['healthy', 'error', 'error', 'error']);
  assert.deepEqual(kinds(conditions(item, down, null, T)), ['outage']);
  assert.equal(nextState(down, { status: 'unknown' }, T).failures, 3);
  assert.equal(nextState(down, { status: 'healthy' }, T).failures, 0);
  assert.equal(checkDue(null, T), true);
  const once = run(['error']);
  assert.equal(checkDue(once, T + MINUTE), true);
  assert.equal(checkDue(run(['healthy']), T + MINUTE), false);
  assert.equal(checkDue(run(['healthy']), T + CHECK_EVERY), true);
  // Coolify unreachable: nothing is claimed at first, but silence must not last forever.
  const blind = nextState(run(['healthy']), { status: 'unknown' }, T + 2 * HOUR);
  assert.deepEqual(kinds(conditions(item, blind, null, T + 2 * HOUR)), ['unchecked']);
});

test('backup alarms only with evidence', () => {
  const ok = run(['healthy']);
  const at = h => new Date(T - h * HOUR).toISOString();
  const check = (backups, extra = {}) =>
    kinds(conditions(item, applyBackups(ok, { connected: true, readable: true, backups, ...extra }, T), null, T));
  assert.deepEqual(check([{ status: 'ok', finished: at(5) }]), []);
  assert.deepEqual(check([{ status: 'ok', finished: at(37) }]), ['backup_stale']);
  assert.deepEqual(
    check([
      { status: 'failed', finished: at(1) },
      { status: 'ok', finished: at(25) }
    ]),
    ['backup_failed']
  );
  assert.deepEqual(
    check([
      { status: 'running', started: at(0) },
      { status: 'ok', finished: at(25) }
    ]),
    []
  );
  assert.deepEqual(check([]), ['backup_stale']);
  assert.deepEqual(check(null, { readable: false }), []);
  assert.deepEqual(check([], { connected: false }), []);
  const off = applyBackups(ok, { connected: true, readable: true, backups: [] }, T);
  assert.deepEqual(kinds(conditions({ backupMaxHours: 0 }, off, null, T)), []);
  // A failing request keeps the evidence and is reported after three hours.
  const good = applyBackups(ok, { connected: true, readable: true, backups: [{ status: 'ok', finished: at(1) }] }, T);
  const lost = applyBackups(good, { connected: true }, T + HOUR);
  assert.equal(lost.backup_last_ms, good.backup_last_ms);
  assert.deepEqual(kinds(conditions(item, lost, null, T + HOUR)), []);
  const fresh = { ...lost, known_ms: T + 4 * HOUR };
  assert.deepEqual(kinds(conditions(item, fresh, null, T + 4 * HOUR)), ['backup_unreadable']);
});

test('alerts are sent once, repeated for outages, retried after failures and closed', () => {
  const active = new Map([['outage', 'API nicht erreichbar']]);
  let r = reconcile(active, [], T);
  assert.deepEqual([r.notices.length, r.events.length], [1, 1]);
  // Delivery failed: silent for 15 minutes, then again.
  const failed = { ...r.save[0], attempt_ms: T };
  assert.equal(reconcile(active, [failed], T + 5 * MINUTE).notices.length, 0);
  assert.equal(reconcile(active, [failed], T + 16 * MINUTE).notices.length, 1);
  const sent = { ...r.save[0], notified_ms: T, alert_count: 1 };
  assert.equal(reconcile(active, [sent], T + HOUR).notices.length, 0);
  assert.equal(reconcile(active, [sent], T + 7 * HOUR).notices.length, 1);
  assert.equal(reconcile(active, [{ ...sent, alert_count: 3 }], T + 99 * HOUR).notices.length, 0);

  r = reconcile(new Map(), [sent], T + HOUR);
  assert.equal(r.notices[0].resolved, true);
  assert.equal(r.events[0].resolved, 1);
  // Recovery still undelivered: kept, without a second event.
  const again = reconcile(new Map(), [r.save[0]], T + 2 * HOUR);
  assert.deepEqual([again.events.length, again.notices.length, again.save.length], [0, 1, 1]);
  // Back before the recovery was delivered: a new incident, even if the old one used up its alarms.
  const back = reconcile(active, [{ ...r.save[0], alert_count: 3, attempt_ms: T + HOUR }], T + HOUR + MINUTE);
  assert.deepEqual([back.notices.length, back.events.length, back.save[0].alert_count], [1, 1, 0]);
  assert.equal(back.save[0].opened_ms, T + HOUR + MINUTE);
  // Never announced: close silently.
  assert.deepEqual(reconcile(new Map(), [failed], T + HOUR).remove, ['outage']);

  const update = v => new Map([['update', '0.7.1 → ' + v]]);
  const known = { ...reconcile(update('0.7.3'), [], T).save[0], notified_ms: T, alert_count: 1 };
  assert.equal(reconcile(update('0.7.3'), [known], T + 99 * HOUR).notices.length, 0);
  assert.equal(reconcile(update('0.7.4'), [known], T + 99 * HOUR).notices.length, 1);
  // Partial upgrade towards the same release: nothing new to announce, but the text follows.
  const partial = reconcile(new Map([['update', '0.7.2 → 0.7.3']]), [known], T + HOUR);
  assert.deepEqual([partial.notices.length, partial.events.length], [0, 0]);
  assert.equal(partial.save[0].detail, '0.7.2 → 0.7.3');
  assert.deepEqual(reconcile(new Map(), [known], T).remove, ['update']);
  assert.deepEqual(kinds(conditions(item, run(['healthy']), '0.7.3', T)), ['update']);
});

test('one message for everything found in a round', () => {
  const single = alertMessage(
    [{ name: 'Nord', kind: 'outage', detail: 'API nicht erreichbar', since: T }],
    'https://x/lorzobase'
  );
  assert.equal(single.subject, 'LorzoBase: Nord nicht verfügbar');
  assert.match(single.text, /API nicht erreichbar \(seit 28\.12\.26, 11:00\)/);
  const many = alertMessage(
    ['Nord', 'Süd'].map(name => ({ name, kind: 'update', detail: '0.7.1 → 0.7.3', since: T })),
    'https://x/lorzobase'
  );
  assert.equal(many.subject, 'LorzoBase: 2 Updates verfügbar');
});

test('a release counts only once its image exists and lookups keep the last confirmed version', async () => {
  let clock = T,
    tag = 'v0.7.3',
    image = 404,
    fails = false;
  const urls = [];
  const release = createReleaseCheck({
    now: () => clock,
    http: async url => {
      urls.push(url);
      if (fails) throw Error('offline');
      if (url.includes('api.github.com')) return { status: 200, body: JSON.stringify({ tag_name: tag }) };
      if (url.includes('/token')) return { status: 200, body: '{"token":"anonymous"}' };
      return { status: image, body: '{}' };
    }
  });
  assert.equal(await release(), null);
  image = 200;
  assert.equal(await release(), null);
  clock += 11 * MINUTE;
  assert.deepEqual(await Promise.all([release(), release()]), ['0.7.3', '0.7.3']);
  assert.equal(urls.length, 6);
  clock += 2 * HOUR;
  fails = true;
  assert.equal(await release(), '0.7.3');
  fails = false;
  tag = 'nightly';
  clock += 2 * HOUR;
  assert.equal(await release(), '0.7.3');
});
