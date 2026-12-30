import { authenticatedRunnerStatus } from '../../lib/runner-status.mjs';
import { cfg } from '../core/config.mjs';

export async function browserRunnerRequest(path, { method = 'GET', body, token, url } = {}) {
  const base = String((url ?? cfg.browserRunnerUrl) || '').replace(/\/+$/, '');
  const authToken = token ?? cfg.browserRunnerToken;
  if (!base || !authToken) throw new Error('Browser Runner is not configured');
  const res = await fetch(base + path, {
    method,
    redirect: 'error',
    headers: {
      authorization: 'Bearer ' + authToken,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(150000)
  });
  const raw = await res.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { error: raw.slice(0, 1000) };
  }
  if (!res.ok)
    throw new Error('Browser Runner ' + res.status + ': ' + (data.error || data.message || raw.slice(0, 500)));
  return data;
}
export async function browserRunnerTest({ url, token } = {}) {
  return authenticatedRunnerStatus(path => browserRunnerRequest(path, { url, token }));
}
