import crypto from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import tls from 'node:tls';
import { repeatAlertDue } from '../../lib/mail-service.mjs';
import { alertTitle } from '../../lib/monitor-diagnosis.mjs';
import { cfg } from '../core/config.mjs';
import { q } from '../core/database.mjs';
import { coolifyDeployer, billingWorkflows } from '../core/services.mjs';
import { sendAlert, sendAlertWithFixPrompt } from './alerts.mjs';
import { incidentEvent } from './incidents.mjs';
import { getSite } from '../websites/sites.mjs';

async function sslDays(url) {
  if (!url.startsWith('https:')) return null;
  const u = new URL(url);
  return new Promise(resolve => {
    const s = tls.connect(
      Number(u.port || 443),
      u.hostname,
      { servername: u.hostname, rejectUnauthorized: true, timeout: 7000 },
      () => {
        const cert = s.getPeerCertificate();
        s.end();
        resolve(cert.valid_to ? Math.floor((new Date(cert.valid_to).getTime() - Date.now()) / 86400000) : null);
      }
    );
    s.on('error', () => resolve(null));
    s.on('timeout', () => {
      s.destroy();
      resolve(null);
    });
  });
}
async function fetchWithRedirectTrace(url, timeoutMs) {
  const redirects = [];
  let current = url,
    response = null;
  for (let i = 0; i < 8; i++) {
    response = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'Lorzen-SiteOps/1.0.0' }
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) break;
      const next = new URL(location, current).toString();
      redirects.push({ status: response.status, from: current, to: next });
      current = next;
      continue;
    }
    break;
  }
  return { response, finalUrl: current, redirects };
}
function htmlTitle(body) {
  const m = String(body || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/\s+/g, ' ').trim() : null;
}
const domainExpiryCache = new Map();
async function domainExpiryDays(domain) {
  const key = String(domain || '')
      .toLowerCase()
      .replace(/^www\./, ''),
    cached = domainExpiryCache.get(key);
  if (cached && Date.now() - cached.at < 12 * 60 * 60 * 1000) return cached.days;
  try {
    const res = await fetch('https://rdap.org/domain/' + encodeURIComponent(key), {
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': 'Lorzen-SiteOps/1.0.0' }
    });
    if (!res.ok) return null;
    const data = await res.json(),
      event = (data.events || []).find(e => /expiration/i.test(e.eventAction || ''));
    const days = event?.eventDate ? Math.floor((new Date(event.eventDate).getTime() - Date.now()) / 86400000) : null;
    domainExpiryCache.set(key, { at: Date.now(), days });
    return days;
  } catch {
    return null;
  }
}
export async function checkSiteNow(site) {
  if (site.deployment_mode === 'coolify') {
    const started = Date.now(),
      url = site.monitor_url || 'https://' + site.domain;
    let verified,
      error = null;
    try {
      verified = await coolifyDeployer.verify(site.coolify_deployment_id);
    } catch {
      error = 'Coolify/DNS/TLS/Health-Verifizierung fehlgeschlagen.';
    }
    const ssl = await sslDays(url),
      domainDays = await domainExpiryDays(site.domain);
    const checks = {
      deployment: Boolean(verified?.ok),
      dns: Boolean(verified?.dns),
      http: Boolean(verified?.ok),
      ssl: ssl !== null && ssl >= site.ssl_warn_days,
      domain: domainDays === null || domainDays >= 30
    };
    return {
      ok: !error && Object.values(checks).every(Boolean),
      url,
      finalUrl: url,
      status: verified?.httpsStatus || null,
      responseMs: Date.now() - started,
      sslDays: ssl,
      domainExpiryDays: domainDays,
      title: null,
      dns: verified?.dns ? [site.domain] : [],
      redirects: [],
      wordpress: null,
      error: error || verified?.waiting || null,
      checks,
      checkedAt: new Date().toISOString()
    };
  }
  const url = site.monitor_url || `https://${site.domain}`,
    started = Date.now();
  let status = null,
    error = null,
    body = '',
    finalUrl = url,
    redirects = [],
    dns = null,
    wp = null,
    title = null;
  try {
    const host = new URL(url).hostname;
    if (site.monitor_check_dns) {
      try {
        dns = (await dnsLookup(host, { all: true })).map(x => x.address);
      } catch (e) {
        dns = [];
        error = 'DNS: ' + String(e.message || e);
      }
    }
    if (!error) {
      const traced = await fetchWithRedirectTrace(url, site.monitor_timeout_ms);
      status = traced.response?.status ?? null;
      finalUrl = traced.finalUrl;
      redirects = traced.redirects;
      if (traced.response) body = (await traced.response.text()).slice(0, 262144);
      title = htmlTitle(body);
    }
    if (!error && site.monitor_check_wordpress) {
      try {
        const origin = new URL(finalUrl).origin,
          wpRes = await fetch(origin + '/wp-json/', {
            redirect: 'follow',
            signal: AbortSignal.timeout(site.monitor_timeout_ms),
            headers: { 'User-Agent': 'Lorzen-SiteOps/1.0.0' }
          });
        wp = { ok: wpRes.ok, status: wpRes.status };
      } catch (e) {
        wp = { ok: false, error: String(e.message || e) };
      }
    }
  } catch (e) {
    error = e.message || String(e);
  }
  const responseMs = Date.now() - started,
    ssl = await sslDays(finalUrl || url),
    domainDays = await domainExpiryDays(site.domain);
  const checks = {
    dns: !site.monitor_check_dns || (Array.isArray(dns) && dns.length > 0),
    http: status === site.monitor_expected_status,
    content: !site.monitor_content || body.includes(site.monitor_content),
    title: !site.monitor_expected_title || title === site.monitor_expected_title,
    wordpress: !site.monitor_check_wordpress || Boolean(wp?.ok),
    speed: !site.response_warn_ms || responseMs <= site.response_warn_ms,
    ssl: ssl === null || ssl >= site.ssl_warn_days,
    domain: domainDays === null || domainDays >= 30
  };
  const ok = !error && Object.values(checks).every(Boolean);
  return {
    ok,
    url,
    finalUrl,
    status,
    responseMs,
    sslDays: ssl,
    domainExpiryDays: domainDays,
    title,
    dns,
    redirects,
    wordpress: wp,
    error,
    checks,
    checkedAt: new Date().toISOString()
  };
}
export async function processMonitor(site) {
  const result = await checkSiteNow(site);
  await q(
    'insert into monitor_checks(site_id,ok,http_status,response_ms,ssl_days,error,details) values(?,?,?,?,?,?,?)',
    [site.id, result.ok, result.status, result.responseMs, result.sslDays, result.error, JSON.stringify(result)]
  );
  const state = (await q('select * from monitor_state where site_id=?', [site.id])).rows[0],
    open = state?.incident_id || null;
  let failures = state?.consecutive_failures || 0;
  if (result.ok) {
    if (open) {
      await q("update incidents set resolved_at=now(),status='resolved' where id=?", [open]);
      await incidentEvent(open, site.id, 'recovered', { responseMs: result.responseMs, status: result.status });
      try {
        await billingWorkflows.incidentRecovered(open);
      } catch (error) {
        console.error('monitor task recovery', site.domain, error);
      }
      const alertResult = await sendAlert(
        `RECOVERED: ${site.domain}`,
        `${site.domain} is healthy again. Response ${result.responseMs} ms.`,
        { source: 'monitoring', referenceId: open }
      );
      await incidentEvent(open, site.id, 'recovery_alert', alertResult);
    }
    await q(
      `insert into monitor_state(site_id,consecutive_failures,last_check_at,last_ok_at,last_alert_at,alert_count,incident_id) values(?,0,now(),now(),null,0,null) on duplicate key update consecutive_failures=0,last_check_at=now(),last_ok_at=now(),last_alert_at=null,alert_count=0,incident_id=null`,
      [site.id]
    );
  } else {
    failures++;
    let incidentId = open,
      alertCount = Number(state?.alert_count || 0),
      lastAlert = state?.last_alert_at ? new Date(state.last_alert_at).getTime() : 0;
    if (!open && failures >= site.monitor_failure_threshold) {
      incidentId = crypto.randomUUID();
      await q(`insert into incidents(id,site_id,status,title,details) values(?,?,'open',?,?)`, [
        incidentId,
        site.id,
        alertTitle(site.domain, result),
        JSON.stringify(result)
      ]);
      await incidentEvent(incidentId, site.id, 'opened', { failureCount: failures, result });
      try {
        await billingWorkflows.incidentOpened(incidentId, site.id, site.domain, result);
      } catch (error) {
        console.error('monitor task creation', site.domain, error);
      }
      const alertResult = await sendAlertWithFixPrompt(
        alertTitle(site.domain, result),
        JSON.stringify(result, null, 2),
        { kind: 'monitor', site: site.id },
        incidentId
      );
      alertCount = 1;
      lastAlert = Date.now();
      await incidentEvent(incidentId, site.id, 'alert', alertResult);
    } else if (incidentId) {
      try {
        await billingWorkflows.incidentOpened(incidentId, site.id, site.domain, result);
      } catch (error) {
        console.error('monitor task retry', site.domain, error);
      }
      await incidentEvent(incidentId, site.id, 'check_failed', { failureCount: failures, result });
      if (
        repeatAlertDue({
          alertCount,
          lastAlert,
          repeatMinutes: site.alert_repeat_minutes,
          maxAlerts: cfg.maxIncidentAlerts
        })
      ) {
        const alertResult = await sendAlertWithFixPrompt(
          'Weiterhin: ' + alertTitle(site.domain, result),
          JSON.stringify({ failures, result }, null, 2),
          { kind: 'monitor', site: site.id },
          incidentId
        );
        alertCount++;
        lastAlert = Date.now();
        await incidentEvent(incidentId, site.id, 'repeat_alert', { alertCount, delivery: alertResult });
      }
    }
    await q(
      `insert into monitor_state(site_id,consecutive_failures,last_check_at,last_alert_at,alert_count,incident_id) values(?,?,now(),?,?,?) on duplicate key update consecutive_failures=?,last_check_at=now(),last_alert_at=?,alert_count=?,incident_id=?`,
      [
        site.id,
        failures,
        lastAlert ? new Date(lastAlert) : null,
        alertCount,
        incidentId,
        failures,
        lastAlert ? new Date(lastAlert) : null,
        alertCount,
        incidentId
      ]
    );
  }
  return result;
}
export async function listMonitorChecks(siteId, limit = 50) {
  const site = await getSite(siteId);
  return (
    await q(
      'select id,ok,http_status,response_ms,ssl_days,error,details,created_at from monitor_checks where site_id=? order by created_at desc limit ?',
      [site.id, limit]
    )
  ).rows;
}
let monitorRunning = false;
export function startMonitor() {
  setInterval(async () => {
    if (monitorRunning) return;
    monitorRunning = true;
    try {
      const sites = (
        await q(
          `select s.* from sites s left join monitor_state ms on ms.site_id=s.id where s.enabled=1 and s.monitor_enabled=1 and (ms.last_check_at is null or timestampdiff(second,ms.last_check_at,now())>=s.monitor_interval_seconds)`
        )
      ).rows;
      for (const site of sites) {
        try {
          await processMonitor(site);
        } catch (e) {
          console.error('monitor', site.domain, e);
        }
      }
    } finally {
      monitorRunning = false;
    }
  }, cfg.workerInterval).unref();
}
