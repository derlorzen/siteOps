import assert from 'node:assert/strict';
import { createAllInklSslService } from '../lib/allinkl-ssl.mjs';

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
