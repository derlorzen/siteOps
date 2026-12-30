import { readdir, readFile } from 'node:fs/promises';
import { q, db } from './database.mjs';

async function ensureColumn(table, column, definition) {
  const r = await q(`show columns from ${table} like ?`, [column]);
  if (!r.rows.length) await db.query(`alter table ${table} add column ${column} ${definition}`);
}
async function execSqlStatements(sql) {
  for (const statement of sql
    .split(/;\s*(?:\n|$)/)
    .map(x => x.trim())
    .filter(Boolean))
    await db.query(statement);
}
export async function migrate() {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id VARCHAR(191) PRIMARY KEY,
    applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  const applied = new Set((await q('select id from schema_migrations')).rows.map(r => r.id));
  const dir = new URL('../../migrations/', import.meta.url);
  const files = (await readdir(dir)).filter(f => /\.(sql|mjs)$/.test(f)).sort();
  for (const file of files) {
    if (applied.has(file)) continue;
    if (file.endsWith('.sql')) await execSqlStatements(await readFile(new URL(file, dir), 'utf8'));
    else await (await import(new URL(file, dir).href)).default({ q, db, ensureColumn });
    await q('insert into schema_migrations(id) values(?)', [file]);
  }
}
