import crypto from 'node:crypto';
import { cfg } from '../core/config.mjs';
import { q } from '../core/database.mjs';
import { encrypt, decrypt } from '../core/secrets.mjs';
import { sendAlertWithFixPrompt, sendAlert } from '../monitoring/alerts.mjs';
import { browserRunnerRequest } from './runner.mjs';
import { getSite } from '../websites/sites.mjs';

function publicSyntheticTest(t) {
  return {
    id: t.id,
    siteId: t.site_id,
    name: t.name,
    enabled: Boolean(t.enabled),
    startUrl: t.start_url,
    steps: Array.isArray(t.steps) ? t.steps : [],
    secretsConfigured: Boolean(t.encrypted_secrets),
    intervalSeconds: t.interval_seconds,
    timeoutMs: t.timeout_ms,
    viewport: { width: t.viewport_width, height: t.viewport_height },
    visualEnabled: Boolean(t.visual_enabled),
    visualThreshold: Number(t.visual_threshold || 0),
    baselineConfigured: Boolean(t.baseline_image),
    baselineHash: t.baseline_hash,
    lastRunAt: t.last_run_at,
    nextRunAt: t.next_run_at,
    createdAt: t.created_at,
    updatedAt: t.updated_at
  };
}
async function syntheticTestGet(id) {
  const t = (await q('select * from synthetic_tests where id=?', [id])).rows[0];
  if (!t) throw new Error('Synthetic test not found');
  return t;
}
export async function syntheticTestsList(siteId) {
  const site = await getSite(siteId),
    tests = (await q('select * from synthetic_tests where site_id=? order by name', [site.id])).rows;
  const out = [];
  for (const t of tests) {
    const last =
      (
        await q(
          'select id,status,duration_ms,error,result,visual_mismatch,created_at,(screenshot_image is not null) screenshot_available from synthetic_runs where test_id=? order by created_at desc limit 1',
          [t.id]
        )
      ).rows[0] || null;
    out.push({ ...publicSyntheticTest(t), lastRun: last });
  }
  return out;
}
function syntheticValidateStartUrl(site, url) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Synthetic start URL must use http or https');
  const a = u.hostname.toLowerCase().replace(/^www\./, ''),
    b = String(site.domain || '')
      .toLowerCase()
      .replace(/^www\./, '');
  if (a !== b) throw new Error('Synthetic start URL must use the managed site hostname');
  return u.toString();
}
function syntheticSteps(value) {
  if (!Array.isArray(value)) throw new Error('steps must be an array');
  for (const [i, x] of value.entries())
    if (!x || typeof x !== 'object' || !x.action) throw new Error('Step ' + (i + 1) + ' needs an action');
  return value;
}
export async function syntheticCreate(siteId, x) {
  const site = await getSite(siteId),
    id = crypto.randomUUID(),
    startUrl = syntheticValidateStartUrl(site, x.startUrl || site.monitor_url || 'https://' + site.domain),
    steps = syntheticSteps(x.steps || []);
  const secrets = x.secrets && Object.keys(x.secrets).length ? encrypt(x.secrets) : null;
  await q(
    'insert into synthetic_tests(id,site_id,name,enabled,start_url,steps,encrypted_secrets,interval_seconds,timeout_ms,viewport_width,viewport_height,visual_enabled,visual_threshold) values(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [
      id,
      site.id,
      x.name,
      x.enabled === false ? 0 : 1,
      startUrl,
      JSON.stringify(steps),
      secrets,
      Number(x.intervalSeconds || 3600),
      Number(x.timeoutMs || 30000),
      Number(x.viewportWidth || 1440),
      Number(x.viewportHeight || 1000),
      x.visualEnabled ? 1 : 0,
      Number(x.visualThreshold ?? 0.01)
    ]
  );
  return publicSyntheticTest(await syntheticTestGet(id));
}
export async function syntheticUpdate(id, x) {
  const t = await syntheticTestGet(id),
    site = await getSite(t.site_id),
    allowed = {
      name: 'name',
      enabled: 'enabled',
      startUrl: 'start_url',
      steps: 'steps',
      intervalSeconds: 'interval_seconds',
      timeoutMs: 'timeout_ms',
      viewportWidth: 'viewport_width',
      viewportHeight: 'viewport_height',
      visualEnabled: 'visual_enabled',
      visualThreshold: 'visual_threshold'
    },
    sets = [],
    params = [];
  for (const [key, col] of Object.entries(allowed)) {
    if (x[key] === undefined) continue;
    let v = x[key];
    if (key === 'startUrl') v = syntheticValidateStartUrl(site, v);
    if (key === 'steps') v = JSON.stringify(syntheticSteps(v));
    if (['enabled', 'visualEnabled'].includes(key)) v = v ? 1 : 0;
    sets.push(col + '=?');
    params.push(v);
  }
  if (x.secrets && Object.keys(x.secrets).length) {
    sets.push('encrypted_secrets=?');
    params.push(encrypt(x.secrets));
  }
  if (x.clearSecrets) {
    sets.push('encrypted_secrets=null');
  }
  if (sets.length) {
    params.push(id);
    await q('update synthetic_tests set ' + sets.join(',') + ',updated_at=now() where id=?', params);
  }
  return publicSyntheticTest(await syntheticTestGet(id));
}
function syntheticResolveSecrets(value, secrets) {
  if (typeof value === 'string')
    return value.replace(/\{\{secret\.([A-Za-z0-9_.-]+)\}\}/g, (_m, k) => {
      if (secrets[k] === undefined) throw new Error('Missing synthetic secret ' + k);
      return String(secrets[k]);
    });
  if (Array.isArray(value)) return value.map(v => syntheticResolveSecrets(v, secrets));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, syntheticResolveSecrets(v, secrets)]));
  return value;
}
function publicSyntheticRun(r) {
  if (!r) return null;
  return {
    id: r.id,
    testId: r.test_id,
    siteId: r.site_id,
    status: r.status,
    durationMs: r.duration_ms,
    error: r.error,
    result: r.result,
    visualMismatch: r.visual_mismatch,
    screenshotAvailable: Boolean(r.screenshot_available ?? r.screenshot_image),
    createdAt: r.created_at
  };
}
export async function syntheticRunGet(id) {
  const r = (
    await q(
      'select id,test_id,site_id,status,duration_ms,error,result,visual_mismatch,created_at,(screenshot_image is not null) screenshot_available from synthetic_runs where id=?',
      [id]
    )
  ).rows[0];
  if (!r) throw new Error('Synthetic run not found');
  return publicSyntheticRun(r);
}
export async function runSyntheticTest(testId, { saveBaseline = false, actor = 'manual' } = {}) {
  const t = await syntheticTestGet(testId),
    site = await getSite(t.site_id),
    secrets = t.encrypted_secrets ? decrypt(t.encrypted_secrets) : {},
    steps = syntheticResolveSecrets(Array.isArray(t.steps) ? t.steps : [], secrets),
    baseline = t.visual_enabled && t.baseline_image ? t.baseline_image : null;
  const previous =
    (await q('select status from synthetic_runs where test_id=? order by created_at desc limit 1', [t.id])).rows[0] ||
    null;
  let result;
  try {
    result = await browserRunnerRequest('/run', {
      method: 'POST',
      body: {
        baseUrl: t.start_url,
        startUrl: t.start_url,
        steps,
        timeoutMs: t.timeout_ms,
        viewport: { width: t.viewport_width, height: t.viewport_height },
        visualThreshold: Number(t.visual_threshold || 0.01),
        visualAssert: Boolean(t.visual_enabled && baseline && !saveBaseline),
        baselineBase64: saveBaseline ? undefined : baseline || undefined,
        captureScreenshot: Boolean(saveBaseline || t.visual_enabled)
      }
    });
  } catch (e) {
    result = {
      ok: false,
      error: 'Browser Runner: ' + String(e.message || e),
      durationMs: null,
      steps: [],
      consoleErrors: [],
      pageErrors: [],
      failedRequests: [],
      visual: null,
      screenshotHash: null,
      screenshotBase64: null
    };
  }
  if (saveBaseline) {
    if (!result.ok) throw new Error('Baseline not saved because the journey failed: ' + (result.error || 'unknown'));
    if (!result.screenshotBase64) throw new Error('Runner returned no screenshot for baseline');
    if (result.screenshotBase64.length > 12 * 1024 * 1024) throw new Error('Baseline screenshot is too large');
    await q('update synthetic_tests set baseline_image=?,baseline_hash=?,updated_at=now() where id=?', [
      result.screenshotBase64,
      result.screenshotHash,
      t.id
    ]);
  }
  const screenshot =
      result.screenshotBase64 && (!result.ok || saveBaseline) && result.screenshotBase64.length <= 12 * 1024 * 1024
        ? result.screenshotBase64
        : null,
    stored = { ...result };
  delete stored.screenshotBase64;
  const runId = crypto.randomUUID(),
    status = result.ok ? 'passed' : 'failed';
  await q(
    'insert into synthetic_runs(id,test_id,site_id,status,duration_ms,error,result,visual_mismatch,screenshot_image) values(?,?,?,?,?,?,?,?,?)',
    [
      runId,
      t.id,
      site.id,
      status,
      result.durationMs || null,
      result.error || null,
      JSON.stringify({ ...stored, actor, baselineSaved: Boolean(saveBaseline) }),
      result.visual?.mismatch ?? null,
      screenshot
    ]
  );
  await q('update synthetic_tests set last_run_at=now(),next_run_at=null where id=?', [t.id]);
  await q(
    'update synthetic_runs set screenshot_image=null where test_id=? and created_at<date_sub(now(),interval 30 day)',
    [t.id]
  );
  if (actor === 'scheduler' && status === 'failed' && previous?.status !== 'failed')
    await sendAlertWithFixPrompt(
      'SYNTHETIC FAILED: ' + site.domain + ' · ' + t.name,
      result.error || 'Browser journey failed',
      { kind: 'synthetic', id: runId }
    );
  if (actor === 'scheduler' && status === 'passed' && previous?.status === 'failed')
    await sendAlert('SYNTHETIC RECOVERED: ' + site.domain + ' · ' + t.name, 'Browser journey is healthy again.', {
      source: 'synthetic',
      referenceId: runId
    });
  return syntheticRunGet(runId);
}
export async function syntheticStatus(siteId) {
  const site = await getSite(siteId),
    tests = await syntheticTestsList(site.id),
    failed = tests.filter(t => t.lastRun?.status === 'failed').length,
    passed = tests.filter(t => t.lastRun?.status === 'passed').length;
  return {
    configured: Boolean(cfg.browserRunnerUrl && cfg.browserRunnerToken),
    total: tests.length,
    enabled: tests.filter(t => t.enabled).length,
    passed,
    failed,
    tests
  };
}
let syntheticWorkerRunning = false;
export async function scheduleSyntheticValidation(site) {
  if (!cfg.browserRunnerUrl || !cfg.browserRunnerToken) return { scheduled: 0, reason: 'runner_not_configured' };
  const delaySeconds = site.deployment_mode === 'hostinger_git' ? 120 : 10,
    nextRun = new Date(Date.now() + delaySeconds * 1000);
  const r = await q('update synthetic_tests set next_run_at=? where site_id=? and enabled=1', [nextRun, site.id]);
  return { scheduled: Number(r.meta?.affectedRows || 0), delaySeconds };
}
export function startSyntheticWorker() {
  setInterval(async () => {
    if (syntheticWorkerRunning || !cfg.browserRunnerUrl || !cfg.browserRunnerToken) return;
    syntheticWorkerRunning = true;
    try {
      const tests = (
        await q(
          `select t.* from synthetic_tests t join sites s on s.id=t.site_id where t.enabled=1 and s.enabled=1 and ((t.next_run_at is not null and t.next_run_at<=now()) or (t.next_run_at is null and (t.last_run_at is null or timestampdiff(second,t.last_run_at,now())>=t.interval_seconds))) order by coalesce(t.next_run_at,t.last_run_at,'1970-01-01 00:00:00') limit 20`
        )
      ).rows;
      for (const t of tests) {
        try {
          await runSyntheticTest(t.id, { actor: 'scheduler' });
        } catch (e) {
          console.error('synthetic', t.name, e);
        }
      }
    } finally {
      syntheticWorkerRunning = false;
    }
  }, cfg.syntheticWorkerInterval).unref();
}
