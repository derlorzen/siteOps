import {
  seoAuditOverviewHtml,
  seoCustomRulesEditorHtml,
  seoSnippetPreviewHtml,
  seoPageExtrasHtml
} from '../../lib/seo-ui.mjs';
import { cfg } from '../core/config.mjs';
import { esc, fmtDateTime } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { seoSiteCustomRules } from './audit.mjs';
import { seoLatest, seoGraph, seoPageGet } from './results.mjs';
import { getSite } from '../websites/sites.mjs';

function seoScoreValue(value) {
  return value == null ? '–' : Math.round(Number(value));
}
function seoMetricMs(value) {
  return value == null ? '–' : Math.round(Number(value)) + ' ms';
}
function seoGraphSvg(graph) {
  const nodes = (graph.nodes || []).slice(0, 24);
  if (!nodes.length) return '<div class="empty-state">Noch keine Linkdaten.</div>';
  const nodeSet = new Set(nodes.map(n => n.url));
  const depths = [...new Set(nodes.map(n => (n.depth == null ? 'Sitemap' : String(Math.min(5, n.depth)))))];
  depths.sort((a, b) => (a === 'Sitemap' ? 1 : b === 'Sitemap' ? -1 : Number(a) - Number(b)));
  const width = 1120,
    height = 520,
    padX = 80,
    padY = 52,
    colGap = depths.length > 1 ? (width - padX * 2) / (depths.length - 1) : 0,
    pos = new Map();
  for (let di = 0; di < depths.length; di++) {
    const d = depths[di],
      group = nodes.filter(n => (n.depth == null ? 'Sitemap' : String(Math.min(5, n.depth))) === d),
      gap = (height - padY * 2) / (group.length + 1);
    group.forEach((n, i) => pos.set(n.url, { x: padX + di * colGap, y: padY + (i + 1) * gap }));
  }
  const maxRank = Math.max(...nodes.map(n => Number(n.pagerank || 0)), 0.000001);
  let svg =
    '<div class="seo-graph-wrap"><svg class="seo-graph" viewBox="0 0 ' +
    width +
    ' ' +
    height +
    '" role="img" aria-label="Interne Seitenstruktur">';
  depths.forEach(
    (d, i) =>
      (svg +=
        '<text class="seo-depth-label" x="' +
        (padX + i * colGap) +
        '" y="24" text-anchor="middle">' +
        esc(d === 'Sitemap' ? 'Sitemap / nicht erreicht' : 'Tiefe ' + d) +
        '</text>')
  );
  for (const e of (graph.edges || [])
    .filter(e => nodeSet.has(e.source_url) && nodeSet.has(e.target_url))
    .slice(0, 220)) {
    const a = pos.get(e.source_url),
      b = pos.get(e.target_url);
    if (a && b) svg += '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" class="seo-edge"/>';
  }
  for (const n of nodes) {
    const p = pos.get(n.url),
      strength = Math.max(0, Number(n.pagerank || 0) / maxRank),
      r = 8 + Math.sqrt(strength) * 15,
      label = String(n.title || n.path || n.url)
        .replace(/\s+/g, ' ')
        .slice(0, 28);
    svg +=
      '<g class="seo-node"><a href="/seo/pages/' +
      n.id +
      '"><circle cx="' +
      p.x +
      '" cy="' +
      p.y +
      '" r="' +
      r.toFixed(1) +
      '"/><text x="' +
      p.x +
      '" y="' +
      (p.y + r + 15) +
      '" text-anchor="middle">' +
      esc(label) +
      '</text><title>' +
      esc(n.url) +
      ' · Stärke ' +
      (strength * 100).toFixed(1) +
      '%</title></a></g>';
  }
  return svg + '</svg></div>';
}
export async function seoDashboardPage(slug) {
  const site = await getSite(slug),
    latest = await seoLatest(site.id),
    graph = await seoGraph(site.id, 24),
    run = latest.run,
    summary = run?.summary || {},
    pages = latest.pages || [];
  const statusClass = run?.status === 'completed' ? 'ok' : run?.status === 'failed' ? 'bad' : '',
    statusLabel = run
      ? { completed: 'Abgeschlossen', failed: 'Fehlgeschlagen', running: 'Läuft', queued: 'Wartet' }[run.status] ||
        'Status unbekannt'
      : 'Noch keine Prüfung';
  const top = pages
      .slice()
      .sort((a, b) => Number(b.pagerank || 0) - Number(a.pagerank || 0))
      .slice(0, 10),
    maxRank = Math.max(...top.map(p => Number(p.pagerank || 0)), 0.000001);
  let strength = '';
  top.forEach((p, i) => {
    strength +=
      '<a class="strength-row" href="/seo/pages/' +
      p.id +
      '"><span class="strength-rank">' +
      (i + 1) +
      '</span><span class="strength-label"><strong>' +
      esc(p.title || p.path) +
      '</strong><small>' +
      esc(p.path) +
      '</small></span><span class="strength-bar"><i style="width:' +
      Math.max(3, (Number(p.pagerank || 0) / maxRank) * 100).toFixed(1) +
      '%"></i></span><span class="strength-num">' +
      (p.incoming_links || 0) +
      ' in</span></a>';
  });
  if (!strength) strength = '<div class="empty-state">Noch keine Daten.</div>';
  let rows = '';
  for (const p of pages) {
    const issues = Array.isArray(p.issues) ? p.issues : [],
      err = issues.filter(x => x.level === 'error').length,
      warn = issues.filter(x => x.level === 'warn').length,
      mob = p.lighthouse_mobile || {};
    const searchValue = esc(((p.title || '') + ' ' + (p.path || '') + ' ' + (p.url || '')).toLowerCase()),
      issueState = err ? 'error' : warn ? 'warn' : 'none',
      httpState = p.status_code === 200 ? 'ok' : 'error';
    rows +=
      '<tr data-row data-search="' +
      searchValue +
      '" data-http="' +
      httpState +
      '" data-issues="' +
      issueState +
      '"><td><a href="/seo/pages/' +
      p.id +
      '"><strong>' +
      esc(p.title || '(ohne Title)') +
      '</strong><small class="table-sub">' +
      esc(p.path) +
      '</small></a></td><td><span class="pill ' +
      (p.status_code === 200 ? 'ok' : 'bad') +
      '">' +
      (p.status_code ?? '–') +
      '</span></td><td>' +
      (p.depth ?? 'Sitemap') +
      '</td><td>' +
      p.incoming_links +
      '</td><td>' +
      p.internal_links +
      '</td><td>' +
      p.word_count +
      '</td><td>' +
      p.response_ms +
      ' ms</td><td>' +
      (err ? '<span class="issue-count error">' + err + '</span>' : '') +
      (warn ? ' <span class="issue-count warn">' + warn + '</span>' : '') +
      (!err && !warn ? '–' : '') +
      '</td><td>' +
      (mob.scores?.performance ?? '–') +
      '</td><td>' +
      (mob.scores?.seo ?? '–') +
      '</td></tr>';
  }
  if (!rows) rows = '<tr><td colspan="10">Noch kein abgeschlossener Crawl.</td></tr>';
  let html = '';
  html +=
    '<header><div><h1>SEO · ' +
    esc(site.name) +
    '</h1><p>Technischer SEO-Crawl, Duplicate-/Linkanalyse, Accessibility, Security-Header, Social Metadata, interne Seitenstärke, WDF×IDF und Lighthouse/PageSpeed.</p></div><div class="actions"><button class="ghost" onclick="siteOpsCopyPrompt({kind:\'seo_site\',site:\'' +
    site.slug +
    '\'},this)">Fix-Prompt für Issues</button><a class="button ghost" href="/sites/' +
    esc(site.slug) +
    '/report">Report</a><span class="pill ' +
    statusClass +
    '">' +
    statusLabel +
    '</span></div></header>';
  html +=
    '<section class="seo-run-panel"><form id="seoRunForm" class="seo-run-form"><label>Max. Seiten<input name="maxPages" type="number" min="1" max="500" value="' +
    (run?.max_pages || cfg.seoMaxPages || 100) +
    '"></label><label>PageSpeed / Lighthouse<select name="pageSpeed"><option value="homepage">Startseite</option><option value="all">Mehrere Seiten</option><option value="none">Nicht abrufen</option></select></label><label>Max. Lighthouse-Seiten<input name="pageSpeedMaxPages" type="number" min="1" max="50" value="10"></label><button type="submit">SEO-Check starten</button><span id="seoRunState"></span></form><p class="lead">Der Crawl folgt internen Links, robots.txt und Sitemaps. Lighthouse und die axe-Barrierefreiheitsprüfung laufen im Browser Runner. Ohne Runner wird Lighthouse über einen hinterlegten PageSpeed API-Key abgerufen.</p></section>';
  if (run?.status === 'running')
    html +=
      '<div class="notice"><strong>Crawl läuft</strong><span>Gestartet ' +
      fmtDateTime(run.started_at) +
      '. Die Seite aktualisiert sich automatisch.</span></div>';
  if (run?.status === 'failed')
    html +=
      '<div class="notice bad"><strong>SEO-Crawl fehlgeschlagen</strong><span>' +
      esc(run.error || 'Unbekannter Fehler') +
      '</span></div>';
  if (run?.status === 'completed') {
    html +=
      '<div class="metrics big seo-metrics"><span>' +
      (summary.healthScore ?? '–') +
      '<em>Health Score</em></span><span>' +
      (summary.pages ?? pages.length) +
      '<em>Seiten</em></span><span>' +
      (summary.issues?.error ?? 0) +
      '<em>Fehler</em></span><span>' +
      (summary.brokenInternalLinks ?? 0) +
      '<em>Defekte Links</em></span><span>' +
      (summary.duplicateContent ?? 0) +
      '<em>Duplicate Content</em></span><span>' +
      (summary.brokenResources ?? 0) +
      '<em>Defekte Assets</em></span><span>' +
      (summary.avgResponseMs ?? '–') +
      ' ms<em>Ø Response</em></span></div>';
    html +=
      '<div class="twocol ops-grid"><section><div class="sectionhead"><div><span class="eyebrow">Linkgraph</span><h2>Seitenstruktur</h2></div><small>Kreisgröße = relative interne Linkstärke.</small></div>' +
      seoGraphSvg(graph) +
      '</section><section><div class="sectionhead"><div><span class="eyebrow">Interne Autorität</span><h2>Stärkste Seiten</h2></div><small>PageRank-artige Berechnung aus internen Links.</small></div><div class="strength-list">' +
      strength +
      '</div></section></div>';
    const aiBotRows = (summary.aiBots || [])
      .map(
        b =>
          '<tr><td>' +
          esc(b.bot) +
          '</td><td><span class="pill ' +
          (b.blocked ? 'bad' : 'ok') +
          '">' +
          (b.blocked ? 'Blockiert' : 'Erlaubt') +
          '</span></td></tr>'
      )
      .join('');
    // Runs completed before this check existed have no value at all for these fields (as
    // opposed to a checked-and-missing `false`) - render that as "nicht geprüft", not as a
    // false "Fehlt", so an old audit isn't misreported as failing a check it never ran.
    const seoCheckPill = (value, trueLabel) =>
      value === undefined
        ? '<span class="pill">Nicht geprüft (alter Crawl)</span>'
        : '<span class="pill ' + (value ? 'ok' : 'bad') + '">' + (value ? trueLabel : 'Fehlt') + '</span>';
    html +=
      '<section><div class="sectionhead"><div><span class="eyebrow">GEO &amp; Vertrauen</span><h2>KI-Sichtbarkeit &amp; Trust-Signale</h2></div><small>Generative Engine Optimization (Zitierbarkeit durch KI-Suchmaschinen) und rechtliche/strukturelle Vertrauenssignale.</small></div><div class="twocol ops-grid"><div class="facts compact-facts"><dl><div><dt>llms.txt</dt><dd>' +
      seoCheckPill(summary.llmsTxtPresent, 'Vorhanden') +
      '</dd></div><div><dt>Organization/LocalBusiness Schema</dt><dd>' +
      seoCheckPill(summary.entitySchemaFound, 'Gefunden') +
      '</dd></div>' +
      (summary.germanSpeakingDomain
        ? '<div><dt>Impressum-Link</dt><dd>' + seoCheckPill(summary.impressumFound, 'Gefunden') + '</dd></div>'
        : '') +
      '</dl></div><div class="tablewrap"><table><thead><tr><th>KI-Bot</th><th>Zugriff via robots.txt</th></tr></thead><tbody>' +
      (aiBotRows || '<tr><td colspan="2">Keine robots.txt gefunden.</td></tr>') +
      '</tbody></table></div></div></section>';
    html += seoAuditOverviewHtml(summary, esc);
    html +=
      '<section><div class="sectionhead"><div><span class="eyebrow">Onpage</span><h2>Alle gecrawlten Seiten</h2></div><small>' +
      pages.length +
      ' URLs · filterbar und seitenweise dargestellt.</small></div><div class="filterbar"><input id="seoPageSearch" type="search" placeholder="URL oder Title filtern"><select id="seoHttpFilter"><option value="all">Alle HTTP-Status</option><option value="ok">HTTP 200</option><option value="error">Fehler / Redirect</option></select><select id="seoIssueFilter"><option value="all">Alle Issue-Stufen</option><option value="error">Mit Fehlern</option><option value="warn">Mit Warnungen</option><option value="none">Ohne Fehler/Warnung</option></select><select id="seoPageSize"><option value="15">15 / Seite</option><option value="25" selected>25 / Seite</option><option value="50">50 / Seite</option><option value="100">100 / Seite</option></select></div><div class="tablewrap"><table id="seoPagesTable"><thead><tr><th>Seite</th><th>HTTP</th><th>Tiefe</th><th>In</th><th>Out</th><th>Wörter</th><th>Response</th><th>Issues</th><th>Perf. M</th><th>SEO M</th></tr></thead><tbody>' +
      rows +
      '</tbody></table></div><div class="pagination-bar" id="seoPagesPager"></div></section>';
  } else if (!run)
    html +=
      '<section><div class="empty-state"><strong>Noch kein SEO-Audit vorhanden.</strong><p>Starte oben den ersten Crawl.</p></div></section>';
  html += seoCustomRulesEditorHtml(site.slug, seoSiteCustomRules(site), esc);
  html +=
    '<script>const seoForm=document.getElementById("seoRunForm"),seoState=document.getElementById("seoRunState");seoForm.addEventListener("submit",async e=>{e.preventDefault();const fd=new FormData(seoForm),data={maxPages:Number(fd.get("maxPages")),pageSpeed:fd.get("pageSpeed"),pageSpeedMaxPages:Number(fd.get("pageSpeedMaxPages"))};seoState.textContent="Starte…";const r=await fetch("/api/sites/' +
    encodeURIComponent(site.slug) +
    '/seo-runs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)}),x=await r.json();seoState.textContent=r.ok?"✓ Crawl gestartet":"✗ "+(x.message||x.error||JSON.stringify(x));if(r.ok)setTimeout(()=>location.reload(),800);});window.addEventListener("DOMContentLoaded",()=>siteOpsTableView({tableId:"seoPagesTable",searchId:"seoPageSearch",pageSizeId:"seoPageSize",pagerId:"seoPagesPager",defaultSize:25,filters:[{id:"seoHttpFilter",data:"http"},{id:"seoIssueFilter",data:"issues"}]}));' +
    (run?.status === 'running' ? 'setTimeout(()=>location.reload(),4000);' : '') +
    '</script>';
  if (latest.search_console?.available) {
    const gsc = latest.search_console;
    html +=
      '<section><h2>Suchleistung bei Google</h2><p>' +
      esc(gsc.range.startDate + ' – ' + gsc.range.endDate) +
      ' · Google-Daten ergänzen die technische SEO-Analyse.</p><div class="metrics"><span>' +
      esc(gsc.totals.clicks) +
      '<em>Klicks</em></span><span>' +
      esc(gsc.totals.impressions) +
      '<em>Impressionen</em></span><span>' +
      (gsc.totals.ctr * 100).toFixed(2) +
      ' %<em>CTR</em></span><span>' +
      gsc.totals.position.toFixed(2) +
      '<em>Position</em></span></div><ul>' +
      gsc.opportunities.map(x => '<li>' + esc(x.value + ': ' + x.suggestion) + '</li>').join('') +
      '</ul></section>';
  }
  return page('SEO · ' + site.name, html);
}
export async function seoPageDetailPage(id) {
  const p = await seoPageGet(Number(id)),
    site = await getSite(p.site_id),
    issues = Array.isArray(p.issues) ? p.issues : [],
    terms = Array.isArray(p.wdfidf) ? p.wdfidf : [],
    h1 = Array.isArray(p.h1) ? p.h1 : [],
    h2 = Array.isArray(p.h2) ? p.h2 : [],
    links = p.links || [],
    mobile = p.lighthouse_mobile || null,
    desktop = p.lighthouse_desktop || null;
  let issueRows = '';
  issues.forEach(
    i =>
      (issueRows +=
        '<li class="seo-issue ' +
        esc(i.level) +
        '"><strong>' +
        esc(i.code) +
        '</strong><span>' +
        esc(i.text) +
        '</span><button class="ghost prompt-button" onclick="siteOpsCopyPrompt({kind:\'seo_page\',id:' +
        p.id +
        ",issueCode:'" +
        String(i.code).replace(/[^a-z0-9_-]/gi, '') +
        '\'},this)">Fix-Prompt</button></li>')
  );
  if (!issueRows) issueRows = '<li class="seo-issue ok"><span>Keine Standardprobleme erkannt.</span></li>';
  let termRows = '';
  terms.forEach(
    t =>
      (termRows +=
        '<tr data-row data-search="' +
        esc(String(t.term || '').toLowerCase()) +
        '"><td><strong>' +
        esc(t.term) +
        '</strong></td><td>' +
        t.freq +
        '</td><td>' +
        t.wdf +
        '</td><td>' +
        t.idf +
        '</td><td>' +
        t.score +
        '</td></tr>')
  );
  if (!termRows) termRows = '<tr><td colspan="5">Keine ausreichenden Textdaten.</td></tr>';
  let linkRows = '';
  links.forEach(l => {
    const type = l.internal_link ? 'intern' : 'extern',
      rel = l.nofollow ? 'nofollow' : 'follow',
      searchValue = esc(((l.target_url || '') + ' ' + (l.anchor_text || '')).toLowerCase());
    linkRows +=
      '<tr data-row data-search="' +
      searchValue +
      '" data-type="' +
      type +
      '" data-rel="' +
      rel +
      '"><td>' +
      type +
      '</td><td><a href="' +
      esc(l.target_url) +
      '" target="_blank" rel="noopener">' +
      esc(l.target_url) +
      '</a></td><td>' +
      esc(l.anchor_text || '–') +
      '</td><td>' +
      rel +
      '</td></tr>';
  });
  if (!linkRows) linkRows = '<tr><td colspan="4">Keine Links.</td></tr>';
  function lh(data, label) {
    if (!data)
      return (
        '<div class="lh-card muted"><strong>' + label + '</strong><p>Keine Lighthouse-Daten für diese URL.</p></div>'
      );
    return (
      '<div class="lh-card"><strong>' +
      label +
      '</strong><div class="lh-scores"><span>' +
      seoScoreValue(data.scores?.performance) +
      '<em>Performance</em></span><span>' +
      seoScoreValue(data.scores?.accessibility) +
      '<em>Accessibility</em></span><span>' +
      seoScoreValue(data.scores?.bestPractices) +
      '<em>Best Practices</em></span><span>' +
      seoScoreValue(data.scores?.seo) +
      '<em>SEO</em></span></div><dl class="facts compact-facts"><div><dt>FCP</dt><dd>' +
      seoMetricMs(data.metrics?.fcp) +
      '</dd></div><div><dt>LCP</dt><dd>' +
      seoMetricMs(data.metrics?.lcp) +
      '</dd></div><div><dt>TBT</dt><dd>' +
      seoMetricMs(data.metrics?.tbt) +
      '</dd></div><div><dt>CLS</dt><dd>' +
      (data.metrics?.cls == null ? '–' : Number(data.metrics.cls).toFixed(3)) +
      '</dd></div><div><dt>Speed Index</dt><dd>' +
      seoMetricMs(data.metrics?.speedIndex) +
      '</dd></div></dl></div>'
    );
  }
  let html =
    '<a class="backlink" href="/sites/' +
    esc(site.slug) +
    '/seo">← SEO · ' +
    esc(site.name) +
    '</a><header><div><h1>' +
    esc(p.title || p.path) +
    '</h1><p><a href="' +
    esc(p.url) +
    '" target="_blank" rel="noopener">' +
    esc(p.url) +
    '</a></p></div><span class="pill ' +
    (p.status_code === 200 ? 'ok' : 'bad') +
    '">HTTP ' +
    p.status_code +
    '</span></header>';
  html +=
    '<div class="metrics big seo-metrics"><span>' +
    p.word_count +
    '<em>Wörter</em></span><span>' +
    p.incoming_links +
    '<em>Interne Links rein</em></span><span>' +
    p.internal_links +
    '<em>Interne Links raus</em></span><span>' +
    p.response_ms +
    ' ms<em>Response</em></span><span>' +
    p.images_missing_alt +
    '/' +
    p.images_total +
    '<em>Bilder ohne Alt</em></span></div>';
  html +=
    '<div class="twocol ops-grid"><section><div class="sectionhead"><div><span class="eyebrow">Meta</span><h2>Onpage-Daten</h2></div></div><dl class="facts"><div><dt>Title</dt><dd>' +
    esc(p.title || '–') +
    '</dd></div><div><dt>Meta Description</dt><dd>' +
    esc(p.meta_description || '–') +
    '</dd></div><div><dt>Canonical</dt><dd>' +
    esc(p.canonical || '–') +
    '</dd></div><div><dt>Robots</dt><dd>' +
    esc(p.robots || '–') +
    '</dd></div><div><dt>H1</dt><dd>' +
    esc(h1.join(' · ') || '–') +
    '</dd></div><div><dt>H2</dt><dd>' +
    esc(h2.slice(0, 12).join(' · ') || '–') +
    '</dd></div><div><dt>Crawl-Tiefe</dt><dd>' +
    (p.depth ?? 'Sitemap / nicht über Links erreicht') +
    '</dd></div><div><dt>Interne Stärke</dt><dd>' +
    Number(p.pagerank || 0).toFixed(6) +
    '</dd></div></dl></section><section><div class="sectionhead"><div><span class="eyebrow">Issues</span><h2>Hinweise</h2></div></div><ul class="seo-issues">' +
    issueRows +
    '</ul></section></div>';
  html += seoSnippetPreviewHtml(p, p.details, esc) + seoPageExtrasHtml(p.details, esc);
  html +=
    '<section><div class="sectionhead"><div><span class="eyebrow">Lighthouse / PSI</span><h2>Performance & Qualität</h2></div></div><div class="lh-grid">' +
    lh(mobile, 'Mobile') +
    lh(desktop, 'Desktop') +
    '</div></section>';
  html +=
    '<section><div class="sectionhead"><div><span class="eyebrow">Content</span><h2>Siteinterne WDF×IDF</h2></div><small>Gewichtung relativ zum Korpus der gecrawlten Website – keine Wettbewerberanalyse.</small></div><div class="filterbar"><input id="wdfSearch" type="search" placeholder="Begriff filtern"><select id="wdfPageSize"><option value="10">10 / Seite</option><option value="15" selected>15 / Seite</option><option value="25">25 / Seite</option><option value="50">50 / Seite</option></select></div><div class="tablewrap"><table id="wdfTable"><thead><tr><th>Term</th><th>Häufigkeit</th><th>WDF</th><th>IDF</th><th>WDF×IDF</th></tr></thead><tbody>' +
    termRows +
    '</tbody></table></div><div class="pagination-bar" id="wdfPager"></div></section>';
  html +=
    '<section><div class="sectionhead"><div><span class="eyebrow">Verlinkung</span><h2>Ausgehende Links</h2></div><small>' +
    links.length +
    ' erkannte Links · intern/extern und Follow-Status filterbar.</small></div><div class="filterbar"><input id="linkSearch" type="search" placeholder="Ziel oder Ankertext filtern"><select id="linkType"><option value="all">Intern + extern</option><option value="intern">Nur intern</option><option value="extern">Nur extern</option></select><select id="linkRel"><option value="all">Follow + nofollow</option><option value="follow">Follow</option><option value="nofollow">Nofollow</option></select><select id="linkPageSize"><option value="15">15 / Seite</option><option value="25" selected>25 / Seite</option><option value="50">50 / Seite</option><option value="100">100 / Seite</option></select></div><div class="tablewrap"><table id="linkTable"><thead><tr><th>Typ</th><th>Ziel</th><th>Ankertext</th><th>Rel</th></tr></thead><tbody>' +
    linkRows +
    '</tbody></table></div><div class="pagination-bar" id="linkPager"></div></section>';
  html +=
    '<script>window.addEventListener("DOMContentLoaded",()=>{siteOpsTableView({tableId:"wdfTable",searchId:"wdfSearch",pageSizeId:"wdfPageSize",pagerId:"wdfPager",defaultSize:15});siteOpsTableView({tableId:"linkTable",searchId:"linkSearch",pageSizeId:"linkPageSize",pagerId:"linkPager",defaultSize:25,filters:[{id:"linkType",data:"type"},{id:"linkRel",data:"rel"}]});});</script>';
  return page('SEO · ' + (p.title || p.path), html);
}
