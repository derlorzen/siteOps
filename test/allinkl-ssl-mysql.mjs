import assert from 'node:assert/strict';
import { createAllInklSslService } from '../lib/allinkl-ssl.mjs';
import { locks } from '../modules/core/database.mjs';

export async function checkSslRemoveMysql(db) {
  // No ALL-INKL calls: the subdomain may already be gone there.
  const allInklService = new Proxy({}, { get: (_, name) => () => assert.fail('ALL-INKL: ' + String(name)) });
  const ssl = createAllInklSslService({ db, allInklService, encrypt: x => x, decrypt: x => x });
  const conn = await db.getConnection();
  try {
    await conn.query('SET foreign_key_checks=0');
    for (const host of ['weg.example.org', 'bleibt.example.org'])
      await conn.query(
        "INSERT INTO allinkl_ssl_certificates(id,account_id,hostname,email,state) VALUES(UUID(),UUID(),?,'a@example.org','active')",
        [host]
      );
    // While the worker holds the certificate, nothing is deleted.
    const { createHash } = await import('node:crypto');
    const lock = 'siteops:ssl:' + createHash('sha256').update('weg.example.org').digest('hex').slice(0, 40);
    await conn.query('SELECT GET_LOCK(?,0)', [lock]);
    await assert.rejects(ssl.remove('weg.example.org'), { statusCode: 409 });
    await conn.query('SELECT RELEASE_LOCK(?)', [lock]);

    assert.deepEqual(await ssl.remove('WEG.example.org'), { hostname: 'weg.example.org', removed: true });
    assert.deepEqual(
      (await ssl.list()).map(entry => entry.hostname),
      ['bleibt.example.org']
    );
    await assert.rejects(ssl.remove('weg.example.org'), { statusCode: 404 });
  } finally {
    await conn.query("DELETE FROM allinkl_ssl_certificates WHERE hostname LIKE '%.example.org'");
    await conn.query('SET foreign_key_checks=1');
    conn.release();
  }
}

// A subdomain that no longer exists used to be requested again every minute, without a hint in
// the dashboard. Requests refused by the certificate authority still wait for a decision.
export async function checkSslRetriesMysql(db) {
  let time = Date.now();
  const asked = [];
  const minute = 60_000;
  const ssl = createAllInklSslService({
    db,
    locks,
    allInklService: {
      domains: async account => {
        asked.push(account);
        return [{ domain_name: 'example.org' }];
      },
      subdomains: async () => []
    },
    encrypt: x => x,
    decrypt: x => x,
    tlsCheck: async () => ({ ok: false }),
    now: () => time
  });
  const conn = await db.getConnection();
  const add = (hostname, account, state, certificate, days) =>
    conn.query(
      `INSERT INTO allinkl_ssl_certificates(id,account_id,hostname,email,state,certificate_pem,auto_renew,expires_at)
       VALUES(UUID(),?,?,'a@example.org',?,?,1,UTC_TIMESTAMP() + INTERVAL ? DAY)`,
      [account, hostname, state, certificate, days]
    );
  const rounds = async (minutes, account) => {
    asked.length = 0;
    for (let i = 0; i < minutes; i++) {
      await ssl.worker.run();
      time += minute;
    }
    return asked.filter(x => x === account).length;
  };
  try {
    await conn.query('SET foreign_key_checks=0');
    await add('weg.example.org', 'weg', 'queued', null, null);
    await add('verlaengern.example.org', 'verlaengern', 'active', 'pem', 10);
    await add('abgelehnt.example.org', 'abgelehnt', 'failed', null, null);
    const warn = console.warn;
    console.warn = () => {};
    try {
      // Minutes 0, 1, 3, 7, 15, 31.
      assert.equal(await rounds(60, 'weg'), 6);
      assert.ok(!asked.includes('abgelehnt'));
      for (const [host, state] of [
        ['weg.example.org', 'queued'],
        ['verlaengern.example.org', 'active']
      ]) {
        const shown = (await ssl.list()).find(entry => entry.hostname === host);
        assert.equal(shown.state, state);
        assert.match(shown.lastError, /Subdomain existiert nicht/);
      }
      // At most every six hours, but it never gives up.
      time += 24 * 60 * minute;
      await rounds(1, 'weg');
      for (let i = 0; i < 6; i++) {
        time += 6 * 60 * minute;
        await ssl.worker.run();
      }
      asked.length = 0;
      time += 6 * 60 * minute;
      await ssl.worker.run();
      assert.ok(asked.includes('weg'));
      assert.equal(await rounds(5 * 60, 'weg'), 0);
      // More failing entries than one round takes do not hold up a new one.
      for (let i = 0; i < 9; i++) await add(`alt${i}.example.org`, 'alt', 'queued', null, null);
      await conn.query(
        "UPDATE allinkl_ssl_certificates SET updated_at=NOW() - INTERVAL 1 DAY WHERE hostname LIKE 'alt%'"
      );
      await add('neu.example.org', 'neu', 'queued', null, null);
      assert.ok((await rounds(3, 'neu')) >= 1);
    } finally {
      console.warn = warn;
    }
  } finally {
    await conn.query("DELETE FROM allinkl_ssl_certificates WHERE hostname LIKE '%.example.org'");
    await conn.query('SET foreign_key_checks=1');
    conn.release();
  }
}
