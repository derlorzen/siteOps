import { repeatAlertDue } from './mail-service.mjs';
import { compareVersions } from './lorzobase-release.mjs';

const MINUTE = 60000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
export const CHECK_EVERY = 5 * MINUTE;
export const FAILURES = 3;
const BACKUP_EVERY = 30 * MINUTE,
  RETRY_ALERT = 15 * MINUTE,
  BLIND_AFTER = HOUR,
  BACKUP_BLIND_AFTER = 3 * HOUR,
  KEEP_CHECKS = 30 * DAY,
  KEEP_EVENTS = 365 * DAY;

const date = ms =>
  new Date(ms).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Berlin' });

export const TITLES = {
  outage: ['nicht verfügbar', 'wieder verfügbar'],
  unchecked: ['nicht prüfbar', 'wieder prüfbar'],
  backup_failed: ['Backup fehlgeschlagen', 'Backup wieder erfolgreich'],
  backup_stale: ['Backup überfällig', 'Backup wieder aktuell'],
  backup_unreadable: ['Backup-Status nicht abrufbar', 'Backup-Status wieder abrufbar'],
  update: ['neue Version', '']
};

// Failed probes are repeated every minute, so an outage is confirmed after about three
// minutes while a normal container restart stays quiet.
export function checkDue(state, now) {
  if (!state) return true;
  const confirming = state.failures > 0 && state.failures < FAILURES;
  return now - state.checked_ms >= (confirming ? MINUTE : CHECK_EVERY) - 5000;
}

export function nextState(previous, probe, now) {
  const known = probe.status !== 'unknown';
  return {
    status: probe.status,
    failures: probe.status === 'error' ? (previous?.failures || 0) + 1 : known ? 0 : previous?.failures || 0,
    checked_ms: now,
    known_ms: known ? now : (previous?.known_ms ?? now),
    reason: probe.reason || null,
    version: probe.version || previous?.version || null,
    backup_try_ms: previous?.backup_try_ms ?? null,
    backup_read_ms: previous?.backup_read_ms ?? null,
    backup_known: previous?.backup_known ?? 0,
    backup_failed: previous?.backup_failed ?? 0,
    backup_last_ms: previous?.backup_last_ms ?? null
  };
}

// result: { connected, readable, backups }. Without a token or without the backup permission
// nothing is claimed about backups. A failed request keeps the last confirmed evidence.
export function applyBackups(state, result, now) {
  if (!result.connected || result.readable === false)
    return {
      ...state,
      backup_try_ms: now,
      backup_read_ms: null,
      backup_known: 0,
      backup_failed: 0,
      backup_last_ms: null
    };
  if (!Array.isArray(result.backups))
    return { ...state, backup_try_ms: now, backup_read_ms: state.backup_read_ms ?? now };
  const finished = result.backups.filter(b => ['ok', 'failed'].includes(b.status));
  const last = finished.find(b => b.status === 'ok');
  const at = last ? Date.parse(last.finished || last.started) : NaN;
  return {
    ...state,
    backup_try_ms: now,
    backup_read_ms: now,
    backup_known: 1,
    backup_failed: finished[0]?.status === 'failed' ? 1 : 0,
    backup_last_ms: Number.isFinite(at) ? at : null
  };
}

export function conditions(item, state, target, now) {
  const active = new Map();
  if (state.failures >= FAILURES) active.set('outage', state.reason || 'Keine Antwort');
  if (now - state.known_ms > BLIND_AFTER) active.set('unchecked', 'Seit ' + date(state.known_ms) + ' ohne Ergebnis');
  if (state.backup_known) {
    const last = state.backup_last_ms;
    if (state.backup_failed)
      active.set('backup_failed', last ? 'Letztes erfolgreiches Backup ' + date(last) : 'Kein erfolgreiches Backup');
    if (item.backupMaxHours && (!last || now - last > item.backupMaxHours * HOUR))
      active.set(
        'backup_stale',
        last ? 'Letztes erfolgreiches Backup ' + date(last) : 'Noch kein erfolgreiches Backup'
      );
  }
  if (!state.failures && state.backup_read_ms && now - state.backup_read_ms > BACKUP_BLIND_AFTER)
    active.set('backup_unreadable', 'MCP-Zugang und Ablaufdatum des Tokens prüfen');
  if (compareVersions(state.version, target)) active.set('update', state.version + ' → ' + target);
  return active;
}

const release = detail => String(detail ?? '').split(' → ')[1];
// Compares what is wrong now with what was already reported. Pure, so every transition is testable.
export function reconcile(active, rows, now, maxAlerts = 3) {
  const save = [],
    remove = [],
    events = [],
    notices = [];
  const waited = row => !row.attempt_ms || now - row.attempt_ms >= RETRY_ALERT;
  const existing = new Map(rows.map(row => [row.kind, row]));
  for (const [kind, detail] of active) {
    let row = existing.get(kind);
    // A release is announced once per target, even if the instance itself moves in between.
    // A condition that returns after its recovery is a new incident with its own alarms.
    const announced = kind !== 'update' || release(row?.detail) === release(detail);
    if (!row || row.resolved_ms || !announced) {
      row = { kind, detail, opened_ms: now, attempt_ms: null, notified_ms: null, alert_count: 0, resolved_ms: null };
      events.push({ kind, detail, resolved: 0 });
    } else row = { ...row, detail };
    save.push(row);
    const repeat =
      kind === 'outage' &&
      repeatAlertDue({
        alertCount: row.alert_count,
        lastAlert: row.notified_ms,
        repeatMinutes: 360,
        maxAlerts,
        now
      });
    if (waited(row) && (!row.notified_ms || repeat)) notices.push({ kind, detail, since: row.opened_ms });
  }
  for (const row of rows) {
    if (active.has(row.kind)) continue;
    if (!row.resolved_ms && row.kind !== 'update') events.push({ kind: row.kind, detail: '', resolved: 1 });
    if (row.kind === 'update' || !row.notified_ms) {
      remove.push(row.kind);
      continue;
    }
    // A recovery is kept until it was delivered.
    const attempt_ms = row.resolved_ms ? row.attempt_ms : null;
    const closed = { ...row, attempt_ms, resolved_ms: row.resolved_ms || now };
    save.push(closed);
    if (waited(closed)) notices.push({ kind: row.kind, detail: row.detail, since: row.opened_ms, resolved: true });
  }
  return { save, remove, events, notices };
}

export function alertMessage(notices, url) {
  const title = n => n.name + ' ' + TITLES[n.kind][n.resolved ? 1 : 0];
  const ordered = [...notices].sort((a, b) => Number(!!a.resolved) - Number(!!b.resolved));
  const updates = notices.every(n => n.kind === 'update');
  const subject =
    ordered.length === 1
      ? 'LorzoBase: ' + title(ordered[0])
      : 'LorzoBase: ' + ordered.length + (updates ? ' Updates verfügbar' : ' Meldungen');
  const lines = ordered.map(
    n =>
      '- ' +
      title(n) +
      (n.resolved ? ' (seit ' + date(n.since) + ' gemeldet)' : '. ' + n.detail) +
      (n.kind === 'outage' && !n.resolved ? ' (seit ' + date(n.since) + ')' : '')
  );
  return { subject, text: lines.join('\n') + '\n\nÜbersicht: ' + url };
}

const STATE = [
  'status',
  'failures',
  'checked_ms',
  'known_ms',
  'reason',
  'version',
  'backup_try_ms',
  'backup_read_ms',
  'backup_known',
  'backup_failed',
  'backup_last_ms'
];
const ALERT = ['detail', 'opened_ms', 'attempt_ms', 'notified_ms', 'alert_count', 'resolved_ms'];
const upsert = (table, keys, columns) =>
  `INSERT INTO ${table}(${[...keys, ...columns].join(',')}) VALUES(${[...keys, ...columns].map(() => '?').join(',')}) ON DUPLICATE KEY UPDATE ${columns.map(c => c + '=VALUES(' + c + ')').join(',')}`;

// probe(item): { status, reason, version, ms }. backups(item): see applyBackups.
export function createLorzoBaseMonitor({
  db,
  locks = db,
  list,
  probe,
  backups,
  release,
  sendAlert,
  alertsConfigured,
  maxAlerts,
  url,
  now = Date.now
}) {
  let running = false,
    pruned = 0;
  const grouped = rows => Map.groupBy(rows, row => row.instance_id);

  async function observe(item, previous) {
    const at = now();
    const result = await probe(item);
    let state = nextState(previous, result, at);
    const backupDue = previous?.backup_try_ms == null || at - previous.backup_try_ms >= BACKUP_EVERY - 5000;
    if (item.api && result.status === 'healthy' && backupDue)
      state = applyBackups(state, await backups(item).catch(() => ({ connected: true })), at);
    await db.query(
      upsert('lorzobase_state', ['instance_id'], STATE),
      [item.id].concat(STATE.map(column => state[column]))
    );
    await db.query('INSERT INTO lorzobase_checks(instance_id,checked_ms,status,response_ms) VALUES(?,?,?,?)', [
      item.id,
      at,
      state.status,
      result.ms ?? null
    ]);
    if (previous?.version && state.version !== previous.version)
      await addEvent(item.id, { kind: 'version', detail: previous.version + ' → ' + state.version, resolved: 0 });
    return state;
  }
  const addEvent = (id, e) =>
    db.query('INSERT INTO lorzobase_events(instance_id,created_ms,kind,resolved,detail) VALUES(?,?,?,?,?)', [
      id,
      now(),
      e.kind,
      e.resolved,
      e.detail
    ]);

  async function run() {
    const items = (await list()).filter(item => item.monitor);
    if (!items.length) return;
    const [stateRows] = await db.query('SELECT * FROM lorzobase_state');
    const states = new Map(stateRows.map(row => [row.instance_id, row]));
    const due = items.filter(item => checkDue(states.get(item.id), now()));
    if (!due.length) return;
    const [target] = await Promise.all([
      release().catch(() => null),
      ...due.map(async item => {
        try {
          states.set(item.id, await observe(item, states.get(item.id)));
        } catch (error) {
          // The instance may have been removed meanwhile. Others must still be evaluated.
          states.delete(item.id);
          if (error?.code !== 'ER_NO_REFERENCED_ROW_2') console.error('LorzoBase monitor', error?.code || 'ERROR');
        }
      })
    ]);
    const [alertRows] = await db.query('SELECT * FROM lorzobase_alerts');
    const alerts = grouped(alertRows);
    const outbox = [];
    for (const item of due) {
      const state = states.get(item.id);
      if (!state) continue;
      const change = reconcile(conditions(item, state, target, now()), alerts.get(item.id) || [], now(), maxAlerts());
      for (const kind of change.remove)
        await db.query('DELETE FROM lorzobase_alerts WHERE instance_id=? AND kind=?', [item.id, kind]);
      for (const row of change.save)
        await db.query(
          upsert('lorzobase_alerts', ['instance_id', 'kind'], ALERT),
          [item.id, row.kind].concat(ALERT.map(column => row[column]))
        );
      for (const event of change.events) await addEvent(item.id, event);
      outbox.push(...change.notices.map(notice => ({ ...notice, id: item.id, name: item.name })));
    }
    if (outbox.length && alertsConfigured()) await deliver(outbox);
    if (now() - pruned > HOUR) {
      pruned = now();
      await db.query('DELETE FROM lorzobase_checks WHERE checked_ms<?', [now() - KEEP_CHECKS]);
      await db.query('DELETE FROM lorzobase_events WHERE created_ms<?', [now() - KEEP_EVENTS]);
    }
  }
  async function deliver(outbox) {
    const { subject, text } = alertMessage(outbox, url());
    const results = await sendAlert(subject, text, { source: 'monitoring', referenceId: 'lorzobase' }).catch(() => []);
    const ok = results.some(result => result.ok);
    for (const notice of outbox) {
      const where = ' WHERE instance_id=? AND kind=?';
      if (!ok) await db.query('UPDATE lorzobase_alerts SET attempt_ms=?' + where, [now(), notice.id, notice.kind]);
      else if (notice.resolved) await db.query('DELETE FROM lorzobase_alerts' + where, [notice.id, notice.kind]);
      else
        await db.query('UPDATE lorzobase_alerts SET attempt_ms=NULL,notified_ms=?,alert_count=alert_count+1' + where, [
          now(),
          notice.id,
          notice.kind
        ]);
    }
  }

  async function tick() {
    if (running) return;
    running = true;
    let lock;
    try {
      lock = await locks.getConnection();
      const [[row]] = await lock.query("SELECT GET_LOCK('siteops:lorzobase-monitor',0) AS acquired");
      if (!row.acquired) return;
      try {
        await run();
      } finally {
        await lock.query("SELECT RELEASE_LOCK('siteops:lorzobase-monitor')");
      }
    } finally {
      lock?.release();
      running = false;
    }
  }
  return {
    tick,
    start() {
      const safe = () => tick().catch(error => console.error('LorzoBase monitor', error?.code || 'ERROR'));
      safe();
      const timer = setInterval(safe, MINUTE);
      timer.unref();
      return () => clearInterval(timer);
    },
    async summary() {
      const [states] = await db.query('SELECT instance_id,status,checked_ms FROM lorzobase_state');
      const [alerts] = await db.query(
        'SELECT instance_id,kind,detail,opened_ms FROM lorzobase_alerts WHERE resolved_ms IS NULL ORDER BY opened_ms'
      );
      const open = grouped(alerts);
      return new Map(
        states.map(s => [
          s.instance_id,
          {
            checked: Number(s.checked_ms),
            alerts: (open.get(s.instance_id) || []).map(a => ({
              kind: a.kind,
              title: TITLES[a.kind]?.[0] || a.kind,
              detail: a.detail,
              since: Number(a.opened_ms)
            }))
          }
        ])
      );
    },
    async history(id) {
      const [[totals]] = await db.query(
        `SELECT SUM(checked_ms>=? AND status='healthy') okDay,SUM(checked_ms>=? AND status<>'unknown') allDay,SUM(status='healthy') okMonth,SUM(status<>'unknown') allMonth,AVG(IF(checked_ms>=?,response_ms,NULL)) avgMs,MIN(checked_ms) since FROM lorzobase_checks WHERE instance_id=? AND checked_ms>=?`,
        [now() - DAY, now() - DAY, now() - DAY, id, now() - KEEP_CHECKS]
      );
      const [events] = await db.query(
        'SELECT created_ms,kind,resolved,detail FROM lorzobase_events WHERE instance_id=? ORDER BY id DESC LIMIT 12',
        [id]
      );
      const share = (ok, all) => (Number(all) ? Math.floor((Number(ok) / Number(all)) * 10000) / 100 : null);
      return {
        day: share(totals.okDay, totals.allDay),
        month: share(totals.okMonth, totals.allMonth),
        averageMs: totals.avgMs == null ? null : Math.round(Number(totals.avgMs)),
        since: totals.since == null ? null : Number(totals.since),
        events: events.map(e => ({
          at: Number(e.created_ms),
          title: e.kind === 'version' ? 'Version geändert' : TITLES[e.kind]?.[e.resolved ? 1 : 0] || e.kind,
          detail: e.detail,
          resolved: Boolean(e.resolved)
        }))
      };
    }
  };
}
