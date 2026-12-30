import { summarizeAlertResults } from '../../lib/alert-delivery.mjs';
import { cfg } from '../core/config.mjs';
import { mailService } from '../core/services.mjs';
import { buildFixPrompt } from '../websites/fix-prompt.mjs';

export async function sendAlert(subject, text, metadata = {}) {
  const jobs = [];
  if (cfg.alertEmail) {
    jobs.push({
      channel: 'email',
      promise: mailService.send({ to: cfg.alertEmail, subject: `[SiteOps] ${subject}`, text }, metadata)
    });
  }
  if (cfg.webhook)
    jobs.push({
      channel: 'webhook',
      promise: fetch(cfg.webhook, {
        signal: AbortSignal.timeout(10000),
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ source: 'siteops', subject, text, timestamp: new Date().toISOString() })
      })
    });
  const settled = await Promise.allSettled(jobs.map(x => x.promise));
  const results = summarizeAlertResults(jobs, settled);
  for (const failure of results.filter(x => !x.ok)) {
    console.warn('SiteOps alert delivery failed', {
      channel: failure.channel,
      code: failure.code,
      responseCode: failure.responseCode,
      httpStatus: failure.httpStatus,
      error: failure.error
    });
  }
  return results;
}
export async function sendAlertWithFixPrompt(subject, text, promptArgs, referenceId = null) {
  let full = text;
  try {
    const built = await buildFixPrompt(promptArgs);
    if (built?.prompt) full += '\n\n--- SiteOps Fix-Prompt für ChatGPT / Claude ---\n' + built.prompt.slice(0, 16000);
  } catch (e) {
    console.error('fix prompt for alert', subject, e);
  }
  return sendAlert(subject, full, {
    source: promptArgs.kind === 'monitor' ? 'monitoring' : promptArgs.kind,
    referenceId: referenceId || promptArgs.id || promptArgs.site
  });
}
