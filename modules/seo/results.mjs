import { CUSTOM_RULE_TYPES, validateCustomRules } from '../../lib/seo-rules.mjs';
import { backupStatus } from '../backup/backups.mjs';
import { q } from '../core/database.mjs';
import { searchConsoleService } from '../core/services.mjs';
import { listIncidents } from '../monitoring/incidents.mjs';
import { listMonitorChecks } from '../monitoring/monitor.mjs';
import { seoSiteCustomRules } from './audit.mjs';
import { syntheticStatus } from '../synthetics/tests.mjs';
import { getSite } from '../websites/sites.mjs';

export async function seoCustomRulesGet(siteId) {
  const site = await getSite(siteId);
  return { site: site.slug, rules: seoSiteCustomRules(site), types: CUSTOM_RULE_TYPES };
}
export async function seoCustomRulesSet(siteId, rules) {
  const site = await getSite(siteId);
  let clean;
  try {
    clean = validateCustomRules(rules);
  } catch (e) {
    throw Object.assign(new Error(e.message), { statusCode: 400 });
  }
  await q('update sites set seo_custom_rules=? where id=?', [clean.length ? JSON.stringify(clean) : null, site.id]);
  return { site: site.slug, rules: clean, note: 'Gilt ab dem nächsten SEO-Crawl.' };
}
export async function seoRunGet(runId) {
  const run = (await q('select * from seo_runs where id=?', [runId])).rows[0];
  if (!run) throw new Error('SEO run not found');
  return run;
}
export async function seoLatest(siteId) {
  const site = await getSite(siteId),
    run =
      (await q('select * from seo_runs where site_id=? order by started_at desc limit 1', [site.id])).rows[0] || null;
  let searchConsole;
  try {
    searchConsole = await searchConsoleService.performance(site.id, { limit: 20 });
  } catch {
    searchConsole = { available: false, reason: 'Google-Verbindung im Search-Console-Bereich prüfen.' };
  }
  if (!run) return { site: site.slug, run: null, pages: [], search_console: searchConsole };
  const pages = (
    await q(
      'select id,url,path,status_code,response_ms,content_bytes,title,meta_description,canonical,robots,h1,h2,word_count,internal_links,external_links,incoming_links,depth,pagerank,issues,wdfidf,images_total,images_missing_alt,lighthouse_mobile,lighthouse_desktop,final_url,redirect_count,lang,hreflang,social,security,accessibility,content_hash,indexable,details from seo_pages where run_id=? order by pagerank desc',
      [run.id]
    )
  ).rows;
  return { site: site.slug, run, pages, search_console: searchConsole };
}
export async function seoPageGet(pageId) {
  const page = (await q('select * from seo_pages where id=?', [pageId])).rows[0];
  if (!page) throw new Error('SEO page not found');
  const links = (
    await q(
      'select source_url,target_url,anchor_text,internal_link,nofollow from seo_links where run_id=? and source_url=?',
      [page.run_id, page.url]
    )
  ).rows;
  return { ...page, links };
}
export async function seoGraph(siteId, limit = 30) {
  const site = await getSite(siteId),
    run = (
      await q("select * from seo_runs where site_id=? and status='completed' order by started_at desc limit 1", [
        site.id
      ])
    ).rows[0];
  if (!run) return { run: null, nodes: [], edges: [] };
  const nodes = (
    await q(
      'select id,url,path,title,depth,pagerank,incoming_links,internal_links,status_code from seo_pages where run_id=? order by pagerank desc limit ?',
      [run.id, limit]
    )
  ).rows;
  const set = new Set(nodes.map(n => n.url));
  const links = (
    await q('select source_url,target_url,anchor_text,nofollow from seo_links where run_id=? and internal_link=1', [
      run.id
    ])
  ).rows;
  const edges = links.filter(l => set.has(l.source_url) && set.has(l.target_url)).slice(0, 300);
  return { run: { id: run.id, started_at: run.started_at, finished_at: run.finished_at }, nodes, edges };
}
export async function seoIssuesList(siteId, { level, limit = 200 } = {}) {
  const latest = await seoLatest(siteId);
  if (!latest.run) return { run: null, issues: [] };
  const issues = [];
  for (const p of latest.pages)
    for (const issue of Array.isArray(p.issues) ? p.issues : [])
      if (!level || issue.level === level)
        issues.push({ pageId: p.id, url: p.url, path: p.path, title: p.title, ...issue });
  return { run: latest.run, issues: issues.slice(0, limit) };
}
export async function seoCompare(siteId) {
  const site = await getSite(siteId),
    runs = (
      await q("select * from seo_runs where site_id=? and status='completed' order by started_at desc limit 2", [
        site.id
      ])
    ).rows;
  if (runs.length < 2)
    return {
      site: site.slug,
      current: runs[0] || null,
      previous: null,
      available: false,
      newIssues: [],
      resolvedIssues: [],
      changedPages: [],
      newPages: [],
      removedPages: []
    };
  const [current, previous] = runs,
    [curPages, prevPages] = await Promise.all([
      (
        await q('select url,title,meta_description,canonical,status_code,issues from seo_pages where run_id=?', [
          current.id
        ])
      ).rows,
      (
        await q('select url,title,meta_description,canonical,status_code,issues from seo_pages where run_id=?', [
          previous.id
        ])
      ).rows
    ]);
  const issueSet = pages =>
    new Map(
      pages.flatMap(p =>
        (Array.isArray(p.issues) ? p.issues : []).map(i => [p.url + '|' + i.code, { url: p.url, ...i }])
      )
    );
  const curIssues = issueSet(curPages),
    prevIssues = issueSet(prevPages),
    newIssues = [...curIssues]
      .filter(([k]) => !prevIssues.has(k))
      .map(([, v]) => v)
      .slice(0, 250),
    resolvedIssues = [...prevIssues]
      .filter(([k]) => !curIssues.has(k))
      .map(([, v]) => v)
      .slice(0, 250);
  const cm = new Map(curPages.map(p => [p.url, p])),
    pm = new Map(prevPages.map(p => [p.url, p])),
    newPages = [...cm.keys()].filter(u => !pm.has(u)),
    removedPages = [...pm.keys()].filter(u => !cm.has(u)),
    changedPages = [];
  for (const [url, p] of cm) {
    const old = pm.get(url);
    if (!old) continue;
    const changed = {};
    for (const key of ['title', 'meta_description', 'canonical', 'status_code'])
      if ((p[key] ?? null) !== (old[key] ?? null)) changed[key] = { before: old[key] ?? null, after: p[key] ?? null };
    if (Object.keys(changed).length) changedPages.push({ url, changed });
  }
  const currentScore = Number(current.summary?.healthScore ?? 0),
    previousScore = Number(previous.summary?.healthScore ?? 0);
  return {
    site: site.slug,
    available: true,
    current: { id: current.id, startedAt: current.started_at, healthScore: currentScore },
    previous: { id: previous.id, startedAt: previous.started_at, healthScore: previousScore },
    scoreDelta: currentScore - previousScore,
    newIssues,
    resolvedIssues,
    changedPages: changedPages.slice(0, 200),
    newPages: newPages.slice(0, 200),
    removedPages: removedPages.slice(0, 200)
  };
}
export async function qualityOverview(siteId) {
  const site = await getSite(siteId),
    latest = await seoLatest(site.id),
    compare = await seoCompare(site.id),
    checks = await listMonitorChecks(site.id, 20),
    incidents = await listIncidents(site.id, 20),
    backup = await backupStatus(site.id),
    last = checks[0] || null;
  const uptime = checks.length ? Math.round((checks.filter(x => x.ok).length / checks.length) * 10000) / 100 : null,
    seoScore = latest.run?.summary?.healthScore ?? null;
  return {
    site: { id: site.id, slug: site.slug, name: site.name, domain: site.domain, type: site.site_type },
    qualityScore: seoScore,
    seo: latest.run
      ? {
          runId: latest.run.id,
          status: latest.run.status,
          startedAt: latest.run.started_at,
          summary: latest.run.summary
        }
      : null,
    regression: compare,
    operations: { uptime, lastCheck: last, openIncidents: incidents.filter(x => x.status === 'open').length, backup },
    synthetics: await syntheticStatus(site.id)
  };
}
