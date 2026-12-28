import assert from 'node:assert/strict';
import test from 'node:test';
import mysql from 'mysql2/promise';
import { databaseOptions, isInternalHost } from '../lib/database-options.mjs';

test('the server key is fetched automatically only inside the own network', () => {
  for (const host of [
    'localhost',
    'q522hrfaywu4',
    '127.0.0.1',
    '10.1.2.3',
    '172.16.1.6',
    '192.168.1.2',
    '[::1]',
    'fd00::1'
  ])
    assert.equal(isInternalHost(host), true, host);
  for (const host of ['', 'db.example.org', '172.32.0.1', '8.8.8.8', '2001:db8::1'])
    assert.equal(isInternalHost(host), false, host);

  const parts = { dbHost: 'mysql', dbPort: 3306, dbUser: 'u', dbPassword: 'p', dbName: 'd' };
  assert.equal(databaseOptions(parts).allowPublicKeyRetrieval, true);
  assert.equal(databaseOptions({ ...parts, dbHost: 'db.example.org' }).allowPublicKeyRetrieval, undefined);
  assert.equal(databaseOptions({ databaseUrl: 'mysql://u:p@mysql:3306/d' }).allowPublicKeyRetrieval, true);
  assert.equal(databaseOptions({ databaseUrl: 'mysql://u:p@db.example.org/d' }).allowPublicKeyRetrieval, undefined);
  assert.equal(databaseOptions({ ...parts, dbPublicKeyRetrieval: 'false' }).allowPublicKeyRetrieval, undefined);
  assert.equal(
    databaseOptions({ ...parts, dbHost: 'db.example.org', dbPublicKeyRetrieval: 'true' }).allowPublicKeyRetrieval,
    true
  );
});

// A restarted MySQL has an empty password cache. FLUSH PRIVILEGES empties it the same way.
test('login works against a MySQL with an empty password cache', { skip: !process.env.DB_HOST }, async t => {
  const base = {
    dbHost: process.env.DB_HOST,
    dbPort: Number(process.env.DB_PORT || 3306),
    dbUser: process.env.DB_USER,
    dbPassword: process.env.DB_PASSWORD,
    dbName: process.env.DB_NAME
  };
  const admin = await mysql.createConnection(databaseOptions(base));
  const user = 'siteops_auth_test';
  try {
    try {
      await admin.query(`CREATE USER '${user}'@'%' IDENTIFIED WITH caching_sha2_password BY 'cache-test'`);
    } catch (error) {
      if (['ER_PLUGIN_IS_NOT_LOADED', 'ER_CANNOT_USER', 'ER_SPECIFIC_ACCESS_DENIED_ERROR'].includes(error.code))
        return t.skip(error.code);
      throw error;
    }
    const cfg = { ...base, dbUser: user, dbPassword: 'cache-test', dbName: undefined };
    const login = async options => {
      await admin.query('FLUSH PRIVILEGES');
      const connection = await mysql.createConnection(options);
      await connection.query('SELECT 1');
      await connection.end();
    };
    await assert.rejects(login(databaseOptions({ ...cfg, dbPublicKeyRetrieval: 'false' })), {
      code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED'
    });
    await login(databaseOptions({ ...cfg, dbPublicKeyRetrieval: 'true' }));
  } finally {
    await admin.query(`DROP USER IF EXISTS '${user}'@'%'`).catch(() => {});
    await admin.end();
  }
});
