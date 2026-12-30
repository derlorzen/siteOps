import { renderSiteOperations } from '../../lib/site-operations-page.mjs';
import { listBackups } from '../backup/backups.mjs';
import { q } from '../core/database.mjs';
import { esc, fmtDate, fmtDateTime } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { listIncidents } from '../monitoring/incidents.mjs';
import { listMonitorChecks } from '../monitoring/monitor.mjs';
import { qualityOverview } from '../seo/results.mjs';
import { listHistory } from './changes.mjs';
import { getSite } from './sites.mjs';

export async function clientReportPage(slug) {
  const qv = await qualityOverview(slug),
    site = await getSite(slug),
    s = qv.seo?.summary || {},
    r = qv.regression || {},
    ops = qv.operations || {},
    syn = qv.synthetics || {},
    score = s.healthScore ?? '–';
  const delta = r.available ? (r.scoreDelta > 0 ? '+' : '') + r.scoreDelta : '–';
  let html =
    '<a class="backlink" href="/sites/' +
    esc(site.slug) +
    '">← ' +
    esc(site.name) +
    '</a><header><div><h1>' +
    esc(site.name) +
    '</h1><p>' +
    esc(site.domain) +
    ' · Bericht ' +
    fmtDate() +
    '</p></div><div class="actions"><button onclick="window.print()">Drucken / PDF</button></div></header>';
  html +=
    '<div class="metrics big seo-metrics"><span>' +
    score +
    '<em>Health Score</em></span><span>' +
    delta +
    '<em>vs. vorheriger Audit</em></span><span>' +
    (ops.uptime ?? '–') +
    '%<em>Uptime letzte Checks</em></span><span>' +
    (ops.openIncidents ?? 0) +
    '<em>Offene Incidents</em></span><span>' +
    (syn.failed ?? 0) +
    '<em>Browser-Test-Fehler</em></span><span>' +
    (s.pages ?? 0) +
    '<em>Gecrawlte Seiten</em></span><span>' +
    (s.issues?.error ?? 0) +
    '<em>SEO-Fehler</em></span></div>';
  html +=
    '<div class="twocol ops-grid"><section><div class="sectionhead"><div><span class="eyebrow">SEO</span><h2>Technische Qualität</h2></div></div><dl class="facts compact-facts"><div><dt>Indexierbare Seiten</dt><dd>' +
    (s.indexablePages ?? '–') +
    '</dd></div><div><dt>Defekte interne Links</dt><dd>' +
    (s.brokenInternalLinks ?? 0) +
    '</dd></div><div><dt>Redirect-Links</dt><dd>' +
    (s.redirectingInternalLinks ?? 0) +
    '</dd></div><div><dt>Duplicate Content</dt><dd>' +
    (s.duplicateContent ?? 0) +
    '</dd></div><div><dt>Near-Duplicates</dt><dd>' +
    (s.nearDuplicateContent ?? 0) +
    '</dd></div><div><dt>Defekte Ressourcen</dt><dd>' +
    (s.brokenResources ?? 0) +
    '</dd></div></dl></section><section><div class="sectionhead"><div><span class="eyebrow">Betrieb</span><h2>Website Care</h2></div></div><dl class="facts compact-facts"><div><dt>Letzter HTTP-Status</dt><dd>' +
    (ops.lastCheck?.http_status ?? '–') +
    '</dd></div><div><dt>Response</dt><dd>' +
    (ops.lastCheck?.response_ms ?? '–') +
    ' ms</dd></div><div><dt>SSL Restlaufzeit</dt><dd>' +
    (ops.lastCheck?.ssl_days ?? '–') +
    ' Tage</dd></div><div><dt>Domain Restlaufzeit</dt><dd>' +
    esc(ops.lastCheck?.details?.domainExpiryDays ?? '–') +
    ' Tage</dd></div><div><dt>Backup zuletzt</dt><dd>' +
    esc(ops.backup?.last?.created_at ? fmtDateTime(ops.backup.last.created_at) : '–') +
    '</dd></div></dl></section></div>';
  if (r.available)
    html +=
      '<section><div class="sectionhead"><div><span class="eyebrow">Regression</span><h2>Seit dem letzten Audit</h2></div></div><div class="metrics"><span>' +
      r.newIssues.length +
      '<em>Neue Issues</em></span><span>' +
      r.resolvedIssues.length +
      '<em>Gelöste Issues</em></span><span>' +
      r.changedPages.length +
      '<em>Meta-/Status-Änderungen</em></span><span>' +
      r.newPages.length +
      '<em>Neue Seiten</em></span><span>' +
      r.removedPages.length +
      '<em>Entfernte Seiten</em></span></div></section>';
  return page('Report · ' + site.name, html);
}
export function siteOperationsPage(slug) {
  return renderSiteOperations(slug, {
    getSite,
    page,
    listMonitorChecks,
    listIncidents,
    listHistory,
    listBackups,
    q,
    esc,
    fmtDateTime
  });
}
