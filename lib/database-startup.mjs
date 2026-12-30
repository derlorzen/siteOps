import { setTimeout as sleep } from 'node:timers/promises';

const transient = new Set([
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'ECONNRESET',
  'EAI_AGAIN',
  'ENOTFOUND',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_SEQUENCE_TIMEOUT',
  'ER_CON_COUNT_ERROR'
]);

function retryable(error) {
  if (error instanceof AggregateError && error.errors.length) return error.errors.every(retryable);
  return transient.has(error?.code);
}

// Only retry the read-only probe. A partially applied migration must never be replayed automatically.
export async function waitForDatabase(pool, { wait = sleep, warn = console.warn, keepProbing = false } = {}) {
  const delays = [1000, 2000, 4000, 8000, 10000, 10000, 10000, 10000, 10000];
  for (let attempt = 0; ; attempt++) {
    try {
      await pool.query({ sql: 'SELECT 1', timeout: 3000 });
      return;
    } catch (error) {
      if (!retryable(error) || (!keepProbing && attempt >= delays.length)) throw error;
      // The service must not latch into a permanently degraded state if MySQL
      // starts late. No connection has been established and no writes ran yet.
      const delay = delays[attempt] ?? 30000;
      warn('database startup retry', { attempt: attempt + 1, delay, code: error.code || 'DB_CONNECT' });
      await wait(delay);
    }
  }
}
