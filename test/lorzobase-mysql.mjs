// Called by migrations.test.mjs: inventory and background monitoring against real MySQL.
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import { createAllInklSslService } from '../lib/allinkl-ssl.mjs';
import { createCoolifyService } from '../lib/coolify.mjs';
import { createCmsController } from '../lib/lorzcms.mjs';
import { createFleet } from '../lib/lorzobase.mjs';
import { createScheduler } from '../lib/scheduler.mjs';
import { createInventory } from '../lib/lorzobase-inventory.mjs';
import { createLorzoBaseMonitor } from '../lib/lorzobase-monitor.mjs';

const MINUTE = 60000,
  HOUR = 3600000;
const setting = 'lorzobase_inventory_imported';

// All lock holders at once with a single query connection. A worker that takes its lock from
// the query pool can never finish here. This took SiteOps down after the 2.2.0 release.
export async function checkWorkerLocks() {
  const config = process.env.DATABASE_URL
    ? { uri: process.env.DATABASE_URL }
    : {
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME
      };
  const db = mysql.createPool({ ...config, connectionLimit: 1 });
  const locks = mysql.createPool({ ...config, connectionLimit: 8 });
  const q = async (sql, params) => {
    const [rows] = await db.query(sql, params);
    return { rows: Array.isArray(rows) ? rows : [], meta: rows };
  };
  const shared = { db, locks, q, encrypt: x => x, decrypt: x => x };
  const ssl = createAllInklSslService({ ...shared, allInklService: {} });
  const fleet = createFleet({ ...shared, storeSetting: async () => {}, inventory: '', release: async () => null });
  const workers = [fleet.monitor.worker, createCoolifyService(shared).worker, createCmsController(shared).worker];
  const scheduler = createScheduler({
    locks,
    log: { info() {}, error: (...text) => assert.fail(JSON.stringify(text)) }
  });
  for (const worker of workers) scheduler.add(worker);
  let timer;
  try {
    const work = Promise.all([
      ...workers.map(worker => scheduler.run(worker.name)),
      ...['a', 'b', 'c', 'd', 'e', 'f'].map(name => ssl.issue(name + '.example.org').catch(() => {}))
    ]);
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Hintergrundprozesse blockieren sich gegenseitig')), 8000);
    });
    await Promise.race([work, timeout]);
    await db.query('SELECT 1');
  } finally {
    clearTimeout(timer);
    db.pool.end(() => {});
    locks.pool.end(() => {});
  }
}

export async function checkLorzoBaseMysql(db) {
  const base = 'https://panel.example.org/project/demo/environment/prod/';
  const inventory = JSON.stringify([
    { name: 'Nord', resource: base + 'service/nord', api: 'https://nord.example.org', version: '0.7.1' },
    { name: 'Intern', resource: base + 'application/intern' }
  ]);
  const storeSetting = (key, value) =>
    db.query('REPLACE INTO app_settings(setting_key,setting_value,encrypted) VALUES(?,?,0)', [key, value]);
  const [before] = await db.query('SELECT * FROM lorzobase_instances');
  assert.equal(before.length, 0, 'test database must not contain instances');
  try {
    assert.equal((await createInventory({ db, storeSetting, inventory: 'kaputt' }).list()).length, 0);
    const store = createInventory({ db, storeSetting, inventory });
    const [intern, nord] = await store.list();
    assert.equal(nord.name, 'Nord');
    assert.equal(intern.api, null);
    await assert.rejects(store.add(nord), /bereits eingetragen/);
    await store.update(nord.id, { ...nord, note: 'Geändert', backupMaxHours: 24 });
    // A restart with the old variable neither overwrites edits nor restores removed entries.
    const extra = { ...nord, id: 'f'.repeat(32), name: 'Extra' };
    await store.add(extra);
    await store.remove(intern.id);
    const restarted = await createInventory({ db, storeSetting, inventory }).list();
    assert.deepEqual(
      restarted.map(i => [i.name, i.note]),
      [
        ['Extra', ''],
        ['Nord', 'Geändert']
      ]
    );
    await store.remove(extra.id);

    let clock = Date.now(),
      status = 'healthy',
      version = '0.7.1',
      deliver = true,
      backups = [{ status: 'ok', finished: new Date(clock - HOUR).toISOString() }];
    const mails = [];
    const monitor = createLorzoBaseMonitor({
      db,
      now: () => clock,
      list: () => store.list(),
      probe: async () => ({
        status,
        version,
        ms: 40,
        reason: status === 'error' ? 'API antwortet mit HTTP 503' : null
      }),
      backups: async () => ({ connected: true, readable: true, backups }),
      release: async () => '0.7.1',
      sendAlert: async (subject, text) => {
        mails.push(subject + '\n' + text);
        return [{ channel: 'email', ok: deliver }];
      },
      alertsConfigured: () => true,
      maxAlerts: () => 3,
      url: () => 'https://siteops.example.org/lorzobase'
    });
    const after = async ms => {
      clock += ms;
      await monitor.tick();
    };
    await monitor.tick();
    assert.equal(mails.length, 0);
    status = 'error';
    await after(5 * MINUTE);
    await after(MINUTE);
    assert.equal(mails.length, 0);
    deliver = false;
    await after(MINUTE);
    assert.match(mails[0], /Nord nicht verfügbar[\s\S]+HTTP 503/);
    deliver = true;
    await after(5 * MINUTE);
    assert.equal(mails.length, 1);
    await after(11 * MINUTE);
    assert.equal(mails.length, 2);
    await after(5 * MINUTE);
    assert.equal(mails.length, 2);
    assert.equal((await monitor.summary()).get(nord.id).alerts[0].kind, 'outage');
    status = 'healthy';
    version = '0.7.3';
    backups = [{ status: 'failed', finished: new Date(clock).toISOString() }, ...backups];
    await after(5 * MINUTE);
    assert.match(mails[2], /2 Meldungen[\s\S]+Backup fehlgeschlagen[\s\S]+wieder verfügbar/);
    await after(5 * MINUTE);
    assert.equal(mails.length, 3);
    const history = await monitor.history(nord.id);
    assert.deepEqual(
      history.events.map(e => e.title).sort(),
      ['Backup fehlgeschlagen', 'Version geändert', 'nicht verfügbar', 'wieder verfügbar'].sort()
    );
    assert.ok(history.day > 0 && history.day < 100);
    assert.equal(history.averageMs, 40);

    // Another SiteOps process holds the lock: no second round of checks or mails.
    const locked = createScheduler({ locks: db });
    locked.add(monitor.worker);
    const other = await db.getConnection();
    try {
      await other.query("SELECT GET_LOCK('siteops:lorzobase-monitor',0)");
      const [[count]] = await db.query('SELECT COUNT(*) n FROM lorzobase_checks');
      clock += 5 * MINUTE;
      await locked.run(monitor.worker.name);
      const [[unchanged]] = await db.query('SELECT COUNT(*) n FROM lorzobase_checks');
      assert.equal(unchanged.n, count.n);
      await other.query("SELECT RELEASE_LOCK('siteops:lorzobase-monitor')");
      await locked.run(monitor.worker.name);
      const [[continued]] = await db.query('SELECT COUNT(*) n FROM lorzobase_checks');
      assert.ok(continued.n > count.n);
      // The round gave its lock back.
      const [[free]] = await other.query("SELECT IS_FREE_LOCK('siteops:lorzobase-monitor') n");
      assert.equal(free.n, 1);
    } finally {
      await other.query("SELECT RELEASE_LOCK('siteops:lorzobase-monitor')");
      other.release();
    }

    // The assembled service, including the SQL behind overview and history.
    const fleet = createFleet({
      db,
      store,
      decrypt: x => x,
      storeSetting,
      release: async () => '0.7.4',
      http: async () => ({ status: 200, body: '{"status":"ok","version":"0.7.3"}' })
    });
    const [shown] = (await fleet.overview()).items;
    assert.equal(shown.watch.alerts[0].kind, 'backup_failed');
    assert.equal(shown.update, true);
    assert.equal((await fleet.history(nord.id)).events.length, 4);
    await fleet.update(nord.id, { name: 'Nord', api: nord.api, monitor: false });
    assert.equal((await fleet.overview()).items[0].watch, null);
    await after(10 * MINUTE);
    assert.equal((await monitor.summary()).size, 0);
    await fleet.remove(nord.id);
    for (const table of ['state', 'checks', 'alerts', 'events']) {
      const [[left]] = await db.query('SELECT COUNT(*) n FROM lorzobase_' + table);
      assert.equal(left.n, 0, table);
    }
  } finally {
    await db.query('DELETE FROM lorzobase_instances');
    await db.query('DELETE FROM app_settings WHERE setting_key=? OR setting_key LIKE ?', [setting, 'lorz\\_%']);
  }
}
