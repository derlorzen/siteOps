import mysql from 'mysql2/promise';
import { databaseOptions } from '../../lib/database-options.mjs';
import { cfg } from './config.mjs';

const databaseConfig = databaseOptions(cfg);
export const db = mysql.createPool({ ...databaseConfig, connectionLimit: 5 });
// Background workers keep one connection for their advisory lock while they query. Taken from
// the pool above, a few of them starting together would hold every connection and wait for one
// more forever. Lock holders therefore only ever wait for each other here, never for queries.
export const locks = mysql.createPool({ ...databaseConfig, connectionLimit: 8 });
const endPool = db.end.bind(db);
db.end = async () => {
  await locks.end();
  await endPool();
};
const jsonFields = new Set([
  'exclude_patterns',
  'changes',
  'validation',
  'files',
  'health_result',
  'details',
  'summary',
  'issues',
  'wdfidf',
  'structured_data',
  'lighthouse_mobile',
  'lighthouse_desktop',
  'hreflang',
  'social',
  'security',
  'accessibility',
  'content_fingerprint',
  'seo_custom_rules',
  'steps',
  'result'
]);
function normalizeRow(row) {
  if (!row || typeof row !== 'object') return row;
  for (const k of jsonFields)
    if (typeof row[k] === 'string') {
      try {
        row[k] = JSON.parse(row[k]);
      } catch {}
    }
  return row;
}
export async function q(text, params = []) {
  const [raw] = await db.query(text, params);
  return { rows: Array.isArray(raw) ? raw.map(normalizeRow) : [], meta: raw };
}
