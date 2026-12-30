import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { publicIp, publicAddresses } from '../../lib/coolify-public-http.mjs';
import { crawlSeoSite } from '../../lib/seo-crawler.mjs';
import { checkUrls } from '../../lib/seo-link-check.mjs';
import {
  imageIssues,
  validateCustomRules,
  parseRobotsTxt,
  crossPageIssues,
  searchConsoleIssues,
  privacyIssues
} from '../../lib/seo-rules.mjs';
import { cfg } from '../core/config.mjs';
import { q } from '../core/database.mjs';
import { searchConsoleService } from '../core/services.mjs';
import {
  calcPageRank,
  calcWdfIdf,
  GERMAN_SPEAKING_TLDS,
  seoHasImpressumLink,
  seoHasEntitySchema,
  seoSimilarity,
  seoHealthScore,
  seoAiBotAccess
} from './analysis.mjs';
import { crawlSeoPage, pageSpeedAudit } from './crawl.mjs';
import { seoSameSiteHost, seoNormalizeUrl, seoDiscoverSitemaps, seoSiteUrlKey, seoCrawlableUrl } from './urls.mjs';
import { browserRunnerRequest } from '../synthetics/runner.mjs';
import { getSite } from '../websites/sites.mjs';

function seoCollectTargets(pages, pick, limit) {
  const owners = new Map();
  for (const p of pages)
    for (const url of pick(p)) {
      if (!owners.has(url)) {
        if (owners.size >= limit) continue;
        owners.set(url, new Set());
      }
      owners.get(url).add(p);
    }
  return owners;
}
async function seoAuditResources(pages, rootHost, limit = 250) {
  const owners = seoCollectTargets(
    pages,
    p =>
      (p.resources || []).filter(resource => {
        try {
          return seoSameSiteHost(new URL(resource).hostname, rootHost);
        } catch {
          return false;
        }
      }),
    limit
  );
  const results = await checkUrls([...owners.keys()], { userAgent: cfg.seoUserAgent });
  let broken = 0;
  for (const [url, r] of results) {
    if (r.kind !== 'broken') continue;
    broken++;
    for (const p of owners.get(url))
      p.issues.push({
        level: 'warn',
        code: 'broken_resource',
        text: 'Ressource nicht erreichbar (' + (r.status || r.error || 'Netzwerkfehler') + '): ' + url
      });
  }
  return { checked: results.size, broken, results };
}
// Image weight and format: HEAD (or a one-byte ranged GET) per image, reusing the resource
// check results for same-site images. External images only on public addresses.
async function seoAuditImages(pages, rootHost, known = new Map(), limit = cfg.seoImageMaxChecks) {
  const sizes = new Map();
  for (const [url, r] of known) if (r.bytes) sizes.set(url, r);
  const owners = seoCollectTargets(
    pages,
    p => (p.images || []).map(i => i.src).filter(src => /^https?:/i.test(src) && !known.has(src)),
    Math.max(0, limit)
  );
  if (owners.size) {
    const results = await checkUrls([...owners.keys()], {
      userAgent: cfg.seoUserAgent,
      guard: async url => {
        if (!seoSameSiteHost(url.hostname, rootHost)) await seoPublicLinkGuard(url);
      },
      concurrency: 8,
      perHost: 4
    });
    for (const [url, r] of results) {
      if (r.bytes) sizes.set(url, r);
      if (r.kind === 'broken')
        for (const p of owners.get(url))
          p.issues.push({
            level: 'warn',
            code: 'broken_resource',
            text: 'Bild nicht erreichbar (' + (r.status || r.error || 'Netzwerkfehler') + '): ' + url
          });
    }
  }
  const maxBytes = Math.max(10, cfg.seoImageMaxKb || 100) * 1024;
  let large = 0,
    totalBytes = 0;
  for (const p of pages) {
    const images = p.images || [];
    if (!images.length) continue;
    p.issues.push(...imageIssues(images, sizes, { maxBytes }));
    for (const img of images) {
      const size = sizes.get(img.src);
      if (size?.bytes) {
        img.bytes = size.bytes;
        img.contentType = size.contentType || null;
        totalBytes += size.bytes;
        if (size.bytes > maxBytes) large++;
      }
    }
    if (p.details) p.details.images = images.slice(0, 50);
  }
  return { checked: owners.size + known.size, measured: sizes.size, large, totalBytes };
}
// Search Console page rows from the last completed sync (no API call during the crawl).
async function seoSearchConsoleRows(siteId) {
  const rows = [];
  try {
    for (let offset = 0; offset < 5000; offset += 500) {
      const result = await searchConsoleService.performance(siteId, { dimension: 'page', limit: 500, offset });
      if (!result?.available) return { available: false, reason: result?.reason || null, rows };
      rows.push(...(result.rows || []));
      if (result.next_offset == null) break;
    }
    return { available: true, rows };
  } catch (e) {
    return { available: false, reason: String(e.message || e).slice(0, 200), rows };
  }
}
export function seoSiteCustomRules(site) {
  try {
    return site?.seo_custom_rules ? validateCustomRules(site.seo_custom_rules) : [];
  } catch {
    return [];
  }
}
// Outgoing links are checked only against public addresses: page content is untrusted and must
// not make SiteOps probe internal networks.
export async function seoPublicLinkGuard(url) {
  if (url.username || url.password) throw new Error('Link mit Zugangsdaten nicht geprüft');
  if (isIP(url.hostname.replace(/^\[|\]$/g, ''))) {
    if (!publicIp(url.hostname.replace(/^\[|\]$/g, ''))) throw new Error('Interne Adresse nicht geprüft');
    return;
  }
  if (/\.(?:local|localhost|internal)$|^localhost$/i.test(url.hostname)) throw new Error('Interner Host nicht geprüft');
  await publicAddresses(url.hostname);
}
async function seoAuditExternalLinks(pages, limit = cfg.seoExternalLinkMaxChecks) {
  if (!(limit > 0)) return { checked: 0, broken: 0, blocked: 0, skipped: 0 };
  const owners = seoCollectTargets(
    pages,
    p => (p.links || []).filter(l => !l.internal && /^https?:/i.test(l.target)).map(l => l.target),
    limit
  );
  const results = await checkUrls([...owners.keys()], {
    userAgent: cfg.seoUserAgent,
    guard: seoPublicLinkGuard,
    concurrency: 8,
    perHost: 2
  });
  const summary = { checked: 0, broken: 0, blocked: 0, skipped: 0 };
  for (const [url, r] of results) {
    if (r.kind === 'skipped') {
      summary.skipped++;
      continue;
    }
    summary.checked++;
    if (r.kind === 'broken') {
      summary.broken++;
      for (const p of owners.get(url))
        p.issues.push({
          level: 'warn',
          code: 'broken_external_link',
          text: 'Externer Link nicht erreichbar (' + (r.status || r.error || 'Netzwerkfehler') + '): ' + url
        });
    } else if (r.kind === 'blocked') summary.blocked++;
  }
  return summary;
}
async function seoRunnerCapabilities() {
  if (!cfg.browserRunnerUrl || !cfg.browserRunnerToken) return null;
  try {
    const caps = await browserRunnerRequest('/seo/capabilities');
    return caps?.seoAuditVersion === 1 ? caps : null;
  } catch {
    return null;
  }
}
async function seoRunnerAudit(url, { axe, lighthouse, privacy = false }) {
  const body = { url, axe, privacy, lighthouse: lighthouse ? ['mobile', 'desktop'] : false, timeoutMs: 45000 };
  try {
    return await browserRunnerRequest('/seo/audit', { method: 'POST', body });
  } catch (e) {
    // Shared browser capacity (synthetics, video) is busy: wait once, then report.
    if (!/Browser Runner 503/.test(String(e.message))) throw e;
    await new Promise(resolve => setTimeout(resolve, 5000));
    return browserRunnerRequest('/seo/audit', { method: 'POST', body });
  }
}
const SEO_AXE_IMPACT_DE = { critical: 'kritisch', serious: 'schwer', moderate: 'mittel', minor: 'gering' };
function seoApplyAxe(page, axe) {
  if (!axe) return;
  page.accessibility = { ...(page.accessibility || {}), axe };
  for (const v of (axe.violations || []).slice(0, 10))
    page.issues.push({
      level: v.impact === 'critical' || v.impact === 'serious' ? 'warn' : 'info',
      code: 'accessibility_axe',
      text:
        'Barrierefreiheit (axe ' +
        v.id +
        ', ' +
        (SEO_AXE_IMPACT_DE[v.impact] || v.impact) +
        ', ' +
        v.nodes +
        (v.nodes === 1 ? ' Element' : ' Elemente') +
        '): ' +
        v.help
    });
}
async function runSeoAudit(
  runId,
  site,
  { maxPages = cfg.seoMaxPages, pageSpeed = 'homepage', pageSpeedMaxPages = 10 } = {}
) {
  const configured = seoNormalizeUrl(site.monitor_url || 'https://' + site.domain);
  if (!configured) throw new Error('Invalid site URL');
  const configuredUrl = new URL(configured),
    root = seoNormalizeUrl(configuredUrl.origin + '/'),
    rootUrl = new URL(root),
    rootHost = rootUrl.hostname,
    renderBudget = { remaining: cfg.seoRenderMaxPages },
    customRules = seoSiteCustomRules(site);
  const sitemap = await seoDiscoverSitemaps(root, Math.min(maxPages * 3, 1500)),
    sitemapKeySet = new Set(sitemap.pages.map(seoSiteUrlKey)),
    rootKey = seoSiteUrlKey(root);
  try {
    // Queue, deduplication, concurrency, rate limit and retries: Crawlee (lib/seo-crawler.mjs).
    const pages = await crawlSeoSite({
        root,
        sitemapPages: sitemap.pages,
        maxPages,
        keyOf: seoSiteUrlKey,
        isCrawlable: url => seoCrawlableUrl(url, rootHost),
        fetchPage: (url, depth) => crawlSeoPage(url, rootHost, depth, renderBudget, { customRules }),
        concurrency: cfg.seoCrawlConcurrency,
        maxRequestsPerMinute: cfg.seoCrawlMaxRequestsPerMinute,
        retries: cfg.seoCrawlRetries
      }),
      links = pages.flatMap(p => p.links);
    const canonicalUrlByKey = new Map(pages.map(p => [seoSiteUrlKey(p.url), p.url])),
      graphLinks = links.map(l =>
        l.internal
          ? {
              ...l,
              source: canonicalUrlByKey.get(seoSiteUrlKey(l.source)) || l.source,
              target: canonicalUrlByKey.get(seoSiteUrlKey(l.target)) || l.target
            }
          : l
      ),
      pageMap = new Map(pages.map(p => [seoSiteUrlKey(p.url), p])),
      urls = pages.map(p => p.url),
      rank = calcPageRank(urls, graphLinks),
      incoming = new Map(urls.map(u => [seoSiteUrlKey(u), 0]));
    for (const l of graphLinks) {
      const targetKey = seoSiteUrlKey(l.target);
      if (l.internal && incoming.has(targetKey)) incoming.set(targetKey, incoming.get(targetKey) + 1);
    }
    const wdfidf = calcWdfIdf(pages),
      titleMap = new Map(),
      descMap = new Map(),
      h1Map = new Map(),
      contentMap = new Map();
    pages.forEach((p, i) => {
      p.pagerank = rank.get(p.url) || 0;
      p.incomingLinks = incoming.get(seoSiteUrlKey(p.url)) || 0;
      p.internalLinks = p.links.filter(x => x.internal).length;
      p.externalLinks = p.links.filter(x => !x.internal).length;
      p.wdfidf = wdfidf[i];
      for (const [value, map] of [
        [p.title, titleMap],
        [p.metaDescription, descMap],
        [p.h1?.[0] || '', h1Map],
        [p.contentHash, contentMap]
      ])
        if (value) {
          if (!map.has(value)) map.set(value, []);
          map.get(value).push(p.url);
        }
    });
    for (const p of pages) {
      if (p.depth == null && p.url !== root && p.incomingLinks === 0)
        p.issues.push({
          level: 'warn',
          code: 'orphan_page',
          text: 'In Sitemap gefunden, aber von keiner gecrawlten Seite intern verlinkt'
        });
      if (p.title && (titleMap.get(p.title)?.length || 0) > 1)
        p.issues.push({
          level: 'warn',
          code: 'duplicate_title',
          text: 'Title auf ' + titleMap.get(p.title).length + ' Seiten identisch'
        });
      if (p.metaDescription && (descMap.get(p.metaDescription)?.length || 0) > 1)
        p.issues.push({ level: 'warn', code: 'duplicate_description', text: 'Meta Description mehrfach identisch' });
      if (p.h1?.[0] && (h1Map.get(p.h1[0])?.length || 0) > 1)
        p.issues.push({
          level: 'info',
          code: 'duplicate_h1',
          text: 'H1 auf ' + h1Map.get(p.h1[0]).length + ' Seiten identisch'
        });
      if (p.contentHash && (contentMap.get(p.contentHash)?.length || 0) > 1)
        p.issues.push({
          level: 'error',
          code: 'duplicate_content',
          text: 'Hauptinhalt auf ' + contentMap.get(p.contentHash).length + ' Seiten identisch'
        });
      if (p.canonical) {
        try {
          if (!seoSameSiteHost(new URL(p.canonical).hostname, rootHost))
            p.issues.push({ level: 'warn', code: 'canonical_external', text: 'Canonical zeigt auf andere Domain' });
          else if (p.indexable && seoSiteUrlKey(p.canonical) !== seoSiteUrlKey(p.url))
            p.issues.push({
              level: 'info',
              code: 'canonical_to_other',
              text: 'Indexierbare Seite canonicalisiert auf andere URL'
            });
        } catch {
          p.issues.push({ level: 'warn', code: 'canonical_invalid', text: 'Canonical ist ungültig' });
        }
      }
      if (
        sitemapKeySet.size &&
        p.indexable &&
        !sitemapKeySet.has(seoSiteUrlKey(p.url)) &&
        seoSiteUrlKey(p.url) !== rootKey
      )
        p.issues.push({ level: 'info', code: 'not_in_sitemap', text: 'Indexierbare Seite fehlt in der Sitemap' });
      for (const l of p.links.filter(x => x.internal)) {
        const target = pageMap.get(seoSiteUrlKey(l.target));
        if (!target) continue;
        if (target.statusCode >= 400 || target.statusCode === 0)
          p.issues.push({
            level: 'error',
            code: 'broken_internal_link',
            text: 'Interner Link auf HTTP ' + target.statusCode + ': ' + l.target
          });
        else if (target.redirectCount > 0)
          p.issues.push({
            level: 'warn',
            code: 'redirecting_internal_link',
            text: 'Interner Link zeigt auf Redirect: ' + l.target
          });
      }
      for (const h of p.hreflang || []) {
        if (!h.lang || (!/^x-default$/i.test(h.lang) && !/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(h.lang)))
          p.issues.push({
            level: 'warn',
            code: 'hreflang_invalid',
            text: 'Ungewöhnlicher hreflang-Wert: ' + (h.lang || '(leer)')
          });
      }
    }
    const germanSpeakingDomain = GERMAN_SPEAKING_TLDS.test(rootHost),
      impressumFound = seoHasImpressumLink(pages),
      entitySchemaFound = seoHasEntitySchema(pages.flatMap(p => p.structuredData || [])),
      rootPage = pageMap.get(rootKey) || pages[0];
    if (rootPage) {
      if (germanSpeakingDomain && !impressumFound)
        rootPage.issues.push({
          level: 'warn',
          code: 'impressum_missing',
          text: 'Kein Impressum-Link gefunden (in DE/AT/CH gesetzlich vorgeschrieben)'
        });
      if (!entitySchemaFound)
        rootPage.issues.push({
          level: 'info',
          code: 'entity_schema_missing',
          text: 'Keine Organization/LocalBusiness/WebSite Structured Data gefunden – hilft Google (Local SEO) und KI-Suchmaschinen (GEO), die Seite einem Unternehmen zuzuordnen'
        });
    }
    for (let i = 0; i < pages.length; i++)
      for (let j = i + 1; j < pages.length; j++) {
        const a = pages[i],
          b = pages[j];
        if (a.contentHash === b.contentHash || a.wordCount < 200 || b.wordCount < 200) continue;
        const similarity = seoSimilarity(a.contentFingerprint, b.contentFingerprint);
        if (similarity >= 0.88) {
          a.issues.push({
            level: 'warn',
            code: 'near_duplicate_content',
            text: 'Sehr ähnlich zu ' + b.url + ' (' + Math.round(similarity * 100) + '%)'
          });
          b.issues.push({
            level: 'warn',
            code: 'near_duplicate_content',
            text: 'Sehr ähnlich zu ' + a.url + ' (' + Math.round(similarity * 100) + '%)'
          });
        }
      }
    // Canonical/hreflang targets, robots.txt and sitemap hygiene across the whole crawl.
    const robotsGroups = parseRobotsTxt(sitemap.robotsTxt),
      crossPage = crossPageIssues({
        pages,
        keyOf: seoSiteUrlKey,
        sitemapPages: sitemap.pages,
        robots: robotsGroups
      });
    const resourceAudit = await seoAuditResources(pages, rootHost),
      imageAudit = await seoAuditImages(pages, rootHost, resourceAudit.results),
      externalLinkAudit = await seoAuditExternalLinks(pages);
    const gsc = await seoSearchConsoleRows(site.id),
      gscResult = gsc.rows.length ? searchConsoleIssues({ pages, keyOf: seoSiteUrlKey, rows: gsc.rows }) : null;
    for (const p of pages) if (p.searchConsole && p.details) p.details.searchConsole = p.searchConsole;
    // Lighthouse and axe-core run in the Browser Runner when it supports them; otherwise
    // Lighthouse falls back to the Google PageSpeed API (with a configured key).
    const runnerSeo = await seoRunnerCapabilities(),
      lighthouseSource = runnerSeo?.lighthouse ? 'runner' : cfg.pageSpeedApiKey ? 'pagespeed' : null;
    const htmlPages = pages.filter(p => p.statusCode === 200 && !p.error),
      psiCandidates = lighthouseSource
        ? htmlPages.slice(
            0,
            pageSpeed === 'all' ? Math.min(pageSpeedMaxPages, pages.length) : pageSpeed === 'homepage' ? 1 : 0
          )
        : [],
      axeCandidates = runnerSeo?.axe ? htmlPages.slice(0, Math.max(0, cfg.seoAxeMaxPages)) : [],
      privacyCandidates = runnerSeo?.privacy ? htmlPages.slice(0, Math.max(0, cfg.seoPrivacyMaxPages)) : [];
    let axePages = 0;
    const privacyPages = [];
    for (const p of [...new Set([...psiCandidates, ...axeCandidates, ...privacyCandidates])]) {
      const wantLighthouse = psiCandidates.includes(p),
        wantAxe = axeCandidates.includes(p),
        wantPrivacy = privacyCandidates.includes(p);
      try {
        if (lighthouseSource === 'runner' || ((wantAxe || wantPrivacy) && runnerSeo)) {
          const audit = await seoRunnerAudit(p.url, {
            axe: wantAxe,
            privacy: wantPrivacy,
            lighthouse: wantLighthouse && lighthouseSource === 'runner'
          });
          if (audit.privacy) {
            const privacy = privacyIssues(audit.privacy, rootHost);
            p.issues.push(...privacy.issues);
            if (p.details) p.details.privacy = privacy.summary;
            privacyPages.push({ url: p.url, ...privacy.summary });
          }
          if (audit.lighthouse?.mobile) p.lighthouseMobile = audit.lighthouse.mobile;
          if (audit.lighthouse?.desktop) p.lighthouseDesktop = audit.lighthouse.desktop;
          for (const report of [audit.lighthouse?.mobile, audit.lighthouse?.desktop])
            if (report?.runtimeError)
              p.issues.push({
                level: 'info',
                code: 'pagespeed_error',
                text: 'Lighthouse ' + report.strategy + ': ' + String(report.runtimeError).slice(0, 300)
              });
          if (audit.axe) {
            seoApplyAxe(p, audit.axe);
            axePages++;
          }
          for (const message of audit.errors || [])
            p.issues.push({ level: 'info', code: 'browser_audit_error', text: String(message).slice(0, 500) });
        }
        if (wantLighthouse && lighthouseSource === 'pagespeed') {
          p.lighthouseMobile = await pageSpeedAudit(p.url, 'mobile');
          p.lighthouseDesktop = await pageSpeedAudit(p.url, 'desktop');
        }
      } catch (e) {
        p.issues.push({
          level: 'warn',
          code: wantLighthouse ? 'pagespeed_error' : 'browser_audit_error',
          text: String(e.message || e).slice(0, 500)
        });
      }
    }
    for (const p of pages) {
      await q(
        `insert into seo_pages(run_id,site_id,url,path,status_code,response_ms,content_bytes,title,meta_description,canonical,robots,h1,h2,word_count,internal_links,external_links,incoming_links,depth,pagerank,issues,wdfidf,structured_data,images_total,images_missing_alt,lighthouse_mobile,lighthouse_desktop,final_url,redirect_count,lang,hreflang,social,security,accessibility,content_hash,content_fingerprint,indexable,details) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          runId,
          site.id,
          p.url,
          p.path,
          p.statusCode,
          p.responseMs,
          p.contentBytes,
          p.title,
          p.metaDescription,
          p.canonical,
          p.robots,
          JSON.stringify(p.h1),
          JSON.stringify(p.h2),
          p.wordCount,
          p.internalLinks,
          p.externalLinks,
          p.incomingLinks,
          p.depth,
          p.pagerank,
          JSON.stringify(p.issues),
          JSON.stringify(p.wdfidf),
          JSON.stringify(p.structuredData),
          p.imagesTotal,
          p.imagesMissingAlt,
          p.lighthouseMobile ? JSON.stringify(p.lighthouseMobile) : null,
          p.lighthouseDesktop ? JSON.stringify(p.lighthouseDesktop) : null,
          p.finalUrl,
          p.redirectCount,
          p.lang,
          JSON.stringify(p.hreflang),
          JSON.stringify(p.social),
          JSON.stringify(p.security),
          JSON.stringify(p.accessibility),
          p.contentHash,
          JSON.stringify(p.contentFingerprint),
          p.indexable ? 1 : 0,
          p.details ? JSON.stringify(p.details) : null
        ]
      );
    }
    for (const l of graphLinks)
      await q(
        'insert into seo_links(run_id,site_id,source_url,target_url,anchor_text,internal_link,nofollow) values(?,?,?,?,?,?,?)',
        [runId, site.id, l.source, l.target, l.anchor, l.internal, l.nofollow]
      );
    const allIssues = pages.flatMap(p => (p.issues || []).map(i => ({ ...i, url: p.url }))),
      count = code => allIssues.filter(i => i.code === code).length;
    const categories = {
      technical: allIssues.filter(
        i =>
          [
            'http_status',
            'redirect_chain',
            'canonical_missing',
            'canonical_external',
            'canonical_invalid',
            'canonical_to_other',
            'noindex',
            'page_nofollow',
            'not_in_sitemap',
            'orphan_page'
          ].includes(i.code) ||
          /^(canonical_|hreflang_|robots_|sitemap_|x_robots_|url_|viewport_|noindex_with)/.test(i.code)
      ).length,
      content: allIssues.filter(i =>
        /title|description|h1|heading|content|word|wdf|duplicate|soft_404|placeholder|rich_result/.test(i.code)
      ).length,
      links: allIssues.filter(i => /link|crawl_depth|anchor|nofollow/.test(i.code)).length,
      media: allIssues.filter(i => /image|resource|mixed_content/.test(i.code)).length,
      performance: allIssues.filter(i => /^(ttfb_slow|page_large|pagespeed_error)$/.test(i.code)).length,
      accessibility: allIssues.filter(i => /accessibility|html_lang/.test(i.code)).length,
      security: allIssues.filter(i => /security|mixed_content/.test(i.code)).length,
      privacy: allIssues.filter(i => /^privacy_/.test(i.code)).length,
      searchConsole: allIssues.filter(i => /^gsc_/.test(i.code)).length,
      custom: allIssues.filter(i => /^custom_rule/.test(i.code)).length,
      social: allIssues.filter(i => /open_graph|twitter/.test(i.code)).length,
      trust: allIssues.filter(i => /impressum|entity_schema/.test(i.code)).length
    };
    const ttfbValues = pages.map(p => p.ttfbMs).filter(v => Number.isFinite(v)),
      privacyProviders = new Map();
    for (const entry of privacyPages)
      for (const provider of entry.providers || [])
        privacyProviders.set(provider.name, { name: provider.name, level: provider.level });
    const summary = {
      healthScore: seoHealthScore(pages),
      pages: pages.length,
      indexablePages: pages.filter(p => p.indexable).length,
      okPages: pages.filter(p => p.statusCode === 200).length,
      errorPages: pages.filter(p => p.statusCode >= 400 || p.error).length,
      issues: {
        error: allIssues.filter(i => i.level === 'error').length,
        warn: allIssues.filter(i => i.level === 'warn').length,
        info: allIssues.filter(i => i.level === 'info').length
      },
      categories,
      brokenInternalLinks: count('broken_internal_link'),
      redirectingInternalLinks: count('redirecting_internal_link'),
      duplicateContent: count('duplicate_content'),
      nearDuplicateContent: count('near_duplicate_content'),
      brokenResources: resourceAudit.broken,
      resourcesChecked: resourceAudit.checked,
      avgResponseMs: pages.length ? Math.round(pages.reduce((n, p) => n + p.responseMs, 0) / pages.length) : 0,
      avgWordCount: pages.length ? Math.round(pages.reduce((n, p) => n + p.wordCount, 0) / pages.length) : 0,
      strongestPages: [...pages]
        .sort((a, b) => b.pagerank - a.pagerank)
        .slice(0, 10)
        .map(p => ({
          url: p.url,
          title: p.title,
          pagerank: Number(p.pagerank.toFixed(6)),
          incomingLinks: p.incomingLinks
        })),
      pageSpeedEnabled: Boolean(lighthouseSource),
      lighthouseSource,
      pageSpeedPages: psiCandidates.length,
      axePages,
      brokenExternalLinks: externalLinkAudit.broken,
      externalLinksChecked: externalLinkAudit.checked,
      externalLinksBlocked: externalLinkAudit.blocked,
      avgTtfbMs: ttfbValues.length ? Math.round(ttfbValues.reduce((n, v) => n + v, 0) / ttfbValues.length) : null,
      images: imageAudit,
      robotsTxtFound: Boolean(sitemap.robotsTxt),
      robotsBlockedPages: count('robots_blocked'),
      sitemapHygiene: crossPage.sitemap,
      hreflangIssues: allIssues.filter(i => /^hreflang_/.test(i.code)).length,
      canonicalIssues: allIssues.filter(i => /^canonical_(target|chain|conflict|multiple)/.test(i.code)).length,
      softPages404: count('soft_404'),
      searchConsole: gsc.available
        ? {
            available: true,
            rows: gsc.rows.length,
            matchedPages: pages.filter(p => p.searchConsole).length,
            uncrawledWithImpressions: gscResult?.uncrawledCount || 0,
            uncrawled: gscResult?.uncrawled?.slice(0, 20) || []
          }
        : { available: false, reason: gsc.reason },
      privacy: privacyPages.length
        ? {
            pages: privacyPages.length,
            consentTool: privacyPages.find(p => p.consentTool)?.consentTool || null,
            providers: [...privacyProviders.values()],
            trackingCookies: [
              ...new Set(
                privacyPages.flatMap(p => (p.cookies || []).filter(c => c.tracking || c.thirdParty).map(c => c.name))
              )
            ].slice(0, 30)
          }
        : null,
      customRules: customRules.length,
      customRuleFailures: count('custom_rule'),
      sitemapUrls: sitemap.sitemaps.length,
      sitemapPages: sitemap.pages.length,
      aiBots: seoAiBotAccess(sitemap.robotsTxt),
      llmsTxtPresent: sitemap.llmsTxt,
      germanSpeakingDomain,
      impressumFound,
      entitySchemaFound
    };
    await q('update seo_runs set status=?,pages_crawled=?,summary=?,finished_at=now() where id=?', [
      'completed',
      pages.length,
      JSON.stringify(summary),
      runId
    ]);
  } catch (e) {
    await q('update seo_runs set status=?,error=?,finished_at=now() where id=?', [
      'failed',
      String(e.message || e).slice(0, 10000),
      runId
    ]);
    throw e;
  }
}
export async function startSeoAudit(siteId, options = {}) {
  const site = await getSite(siteId),
    runId = crypto.randomUUID(),
    maxPages = Math.max(1, Math.min(500, Number(options.maxPages || cfg.seoMaxPages || 100)));
  await q('insert into seo_runs(id,site_id,status,max_pages) values(?,?,?,?)', [runId, site.id, 'running', maxPages]);
  setImmediate(() =>
    runSeoAudit(runId, site, { ...options, maxPages }).catch(e => console.error('seo audit', site.domain, e))
  );
  return {
    id: runId,
    status: 'running',
    site: site.slug,
    maxPages,
    pageSpeed: options.pageSpeed || 'homepage',
    pageSpeedConfigured: Boolean(cfg.pageSpeedApiKey || (cfg.browserRunnerUrl && cfg.browserRunnerToken))
  };
}
