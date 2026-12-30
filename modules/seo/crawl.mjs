import * as cheerio from 'cheerio';
import { evaluateCustomRules } from '../../lib/seo-rules.mjs';
import { cfg } from '../core/config.mjs';
import { hash } from '../core/format.mjs';
import {
  seoSecurity,
  seoHeaderCanonical,
  SEO_THIN_CONTENT_WORDS,
  seoIssues,
  seoPageDetails,
  seoSocial,
  seoAccessibility,
  seoTokens,
  seoFingerprint
} from './analysis.mjs';
import { seoNormalizeUrl, seoSameSiteHost } from './urls.mjs';
import { browserRunnerRequest } from '../synthetics/runner.mjs';

export async function pageSpeedAudit(url, strategy = 'mobile') {
  if (!cfg.pageSpeedApiKey) return null;
  const p = new URLSearchParams({ url, strategy, key: cfg.pageSpeedApiKey });
  for (const category of ['PERFORMANCE', 'ACCESSIBILITY', 'BEST_PRACTICES', 'SEO']) p.append('category', category);
  const res = await fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?' + p.toString(), {
    signal: AbortSignal.timeout(120000)
  });
  const raw = await res.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = { error: { message: raw.slice(0, 500) } };
  }
  if (!res.ok)
    throw new Error('PageSpeed ' + strategy + ' ' + res.status + ': ' + (data?.error?.message || 'unknown error'));
  const lhr = data.lighthouseResult || {},
    cats = lhr.categories || {},
    audits = lhr.audits || {},
    score = k => (cats[k]?.score == null ? null : Math.round(cats[k].score * 100)),
    num = id => audits[id]?.numericValue ?? null;
  return {
    strategy,
    fetchTime: lhr.fetchTime,
    finalUrl: lhr.finalUrl,
    lighthouseVersion: lhr.lighthouseVersion,
    scores: {
      performance: score('performance'),
      accessibility: score('accessibility'),
      bestPractices: score('best-practices'),
      seo: score('seo')
    },
    metrics: {
      fcp: num('first-contentful-paint'),
      lcp: num('largest-contentful-paint'),
      tbt: num('total-blocking-time'),
      cls: num('cumulative-layout-shift'),
      speedIndex: num('speed-index'),
      tti: num('interactive')
    },
    field: data.loadingExperience?.metrics || null
  };
}
export async function seoFetchDocument(url) {
  let current = url;
  const redirects = [];
  for (let i = 0; i < 10; i++) {
    const started = Date.now(),
      res = await fetch(current, {
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
        headers: { 'User-Agent': cfg.seoUserAgent, accept: 'text/html,application/xhtml+xml' }
      });
    const status = res.status,
      location = res.headers.get('location');
    if (status >= 300 && status < 400 && location) {
      const next = seoNormalizeUrl(location, current);
      redirects.push({ status, from: current, to: next || location });
      if (!next) return { res, html: '', finalUrl: current, redirects, responseMs: Date.now() - started };
      current = next;
      continue;
    }
    // fetch() resolves once the response headers arrived: time to first byte of the final hop.
    const ttfbMs = Date.now() - started;
    return { res, html: await res.text(), finalUrl: current, redirects, responseMs: Date.now() - started, ttfbMs };
  }
  throw new Error('Zu viele Redirects');
}
export async function crawlSeoPage(url, rootHost, depth, renderBudget, { customRules = [] } = {}) {
  const started = Date.now();
  let res,
    html = '',
    error = null,
    finalUrl = url,
    redirects = [],
    ttfbMs = null;
  try {
    const doc = await seoFetchDocument(url);
    res = doc.res;
    html = doc.html;
    finalUrl = doc.finalUrl;
    redirects = doc.redirects;
    ttfbMs = doc.ttfbMs;
  } catch (e) {
    error = String(e.message || e);
  }
  const statusCode = res?.status ?? 0,
    responseMs = Date.now() - started,
    contentBytes = Buffer.byteLength(html || ''),
    contentType = res?.headers?.get('content-type') || '';
  const empty = {
    url,
    finalUrl,
    path: new URL(url).pathname,
    statusCode,
    responseMs,
    ttfbMs,
    contentBytes,
    error,
    title: '',
    metaDescription: '',
    canonical: '',
    robots: '',
    h1: [],
    h2: [],
    wordCount: 0,
    imagesTotal: 0,
    imagesMissingAlt: 0,
    structuredData: [],
    links: [],
    resources: [],
    text: '',
    depth,
    redirectCount: redirects.length,
    lang: '',
    hreflang: [],
    social: {},
    security: seoSecurity(res?.headers, finalUrl),
    accessibility: { issueCount: 0 },
    contentHash: null,
    contentFingerprint: [],
    indexable: false,
    details: { ttfbMs }
  };
  if (error || !contentType.includes('text/html'))
    return {
      ...empty,
      issues: [{ level: 'error', code: error ? 'fetch_error' : 'not_html', text: error || 'Kein HTML-Dokument' }]
    };
  const security = seoSecurity(res.headers, finalUrl),
    xRobotsTag = res.headers.get('x-robots-tag') || '',
    headerCanonical = seoHeaderCanonical(res.headers.get('link'), finalUrl);
  let $doc = cheerio.load(html),
    docHtml = html;
  let extracted = seoExtractDocument($doc, { finalUrl, rootHost, sourceUrl: finalUrl, statusCode });
  let renderedFallback = false;
  if (
    extracted.wordCount < SEO_THIN_CONTENT_WORDS &&
    cfg.browserRunnerUrl &&
    cfg.browserRunnerToken &&
    renderBudget?.remaining > 0
  ) {
    renderBudget.remaining--;
    try {
      const rendered = await browserRunnerRequest('/render', {
        method: 'POST',
        body: { url: finalUrl, timeoutMs: 20000, waitUntil: 'networkidle' }
      });
      if (rendered.ok && rendered.html) {
        const reExtracted = seoExtractDocument(cheerio.load(rendered.html), {
          finalUrl: rendered.finalUrl || finalUrl,
          rootHost,
          sourceUrl: rendered.finalUrl || finalUrl,
          statusCode
        });
        if (reExtracted.wordCount > extracted.wordCount) {
          extracted = reExtracted;
          renderedFallback = true;
          $doc = cheerio.load(rendered.html);
          docHtml = rendered.html;
        }
      }
    } catch {
      // Browser Runner not reachable/misconfigured - keep the raw-HTML extraction instead of failing the crawl.
    }
  }
  const page = {
    url: finalUrl,
    requestedUrl: url,
    finalUrl,
    path: new URL(finalUrl).pathname + (new URL(finalUrl).search || ''),
    statusCode,
    responseMs,
    ttfbMs,
    contentBytes,
    depth,
    redirectCount: redirects.length,
    redirects,
    security,
    xRobotsTag,
    headerCanonical,
    ...extracted
  };
  // X-Robots-Tag noindex makes the page non-indexable just like the meta tag.
  if (/noindex/i.test(xRobotsTag)) page.indexable = false;
  const custom = customRules.length
    ? evaluateCustomRules(customRules, { $: $doc, html: docHtml, text: page.text })
    : null;
  page.issues = seoIssues(page);
  if (custom) page.issues.push(...custom.issues);
  page.details = seoPageDetails(page, custom?.extracted);
  if (renderedFallback)
    page.issues.push({
      level: 'info',
      code: 'content_rendered',
      text: 'Inhalt wurde über gerendertes DOM ermittelt (rohes HTML lieferte zu wenig Text, z.B. clientseitig gerenderte Inhalte)'
    });
  return page;
}
export function seoExtractDocument($, { finalUrl, rootHost, sourceUrl, statusCode }) {
  const title = $('title').first().text().replace(/\s+/g, ' ').trim(),
    metaDescription = $('meta[name="description"]').attr('content')?.trim() || '',
    canonicalHref = $('link[rel="canonical"]').attr('href') || '',
    canonical = canonicalHref ? seoNormalizeUrl(canonicalHref, finalUrl) : '',
    robots = $('meta[name="robots"]').attr('content') || '',
    lang = ($('html').attr('lang') || '').trim(),
    canonicals = $('link[rel="canonical"]')
      .map((_, e) => seoNormalizeUrl($(e).attr('href') || '', finalUrl))
      .get()
      .filter(Boolean),
    viewport = $('meta[name="viewport"]').length > 0,
    headings = $('h1,h2,h3,h4,h5,h6')
      .map((_, e) => Number(e.tagName?.slice(1) || e.name?.slice(1)))
      .get()
      .filter(Boolean)
      .slice(0, 200);
  const h1 = $('h1')
      .map((_, e) => $(e).text().replace(/\s+/g, ' ').trim())
      .get()
      .filter(Boolean),
    h2 = $('h2')
      .map((_, e) => $(e).text().replace(/\s+/g, ' ').trim())
      .get()
      .filter(Boolean);
  const structuredData = [];
  $('script[type="application/ld+json"]').each((_, e) => {
    const raw = $(e).text().trim();
    if (raw) {
      try {
        structuredData.push(JSON.parse(raw));
      } catch {
        structuredData.push({ invalid: true, preview: raw.slice(0, 300) });
      }
    }
  });
  const hreflang = [];
  $('link[rel="alternate"][hreflang]').each((_, e) => {
    const el = $(e),
      href = seoNormalizeUrl(el.attr('href') || '', finalUrl);
    if (href) hreflang.push({ lang: (el.attr('hreflang') || '').trim(), href });
  });
  const social = seoSocial($),
    accessibility = seoAccessibility($);
  const images = $('img').length,
    imagesMissingAlt = $('img').filter((_, e) => !($(e).attr('alt') || '').trim()).length,
    imageList = [];
  $('img').each((_, e) => {
    if (imageList.length >= 100) return;
    const el = $(e),
      raw = el.attr('src') || el.attr('data-src') || '',
      src = raw && !/^data:/i.test(raw) ? seoNormalizeUrl(raw, finalUrl) : null;
    if (!src) return;
    imageList.push({
      src,
      alt: (el.attr('alt') || '').trim().slice(0, 300),
      width: el.attr('width') || null,
      height: el.attr('height') || null
    });
  });
  const stripped = el => {
    const clone = el.clone();
    clone.find('script,style,noscript,svg,template').remove();
    return clone.text().replace(/\s+/g, ' ').trim();
  };
  const bodyText = stripped($('body').length ? $('body') : $.root());
  const mainCandidate = $('main,article').first();
  // Prefer <main>/<article> to exclude nav/header/footer boilerplate, but fall back to the
  // full body when that candidate is suspiciously empty relative to it (e.g. a Next.js/React
  // shell where the real content is a client-rendered child that hasn't hydrated into it).
  const mainText = mainCandidate.length ? stripped(mainCandidate) : '';
  const bodyWords = seoTokens(bodyText).length,
    mainWords = seoTokens(mainText).length;
  const text = mainCandidate.length && (mainWords >= 40 || mainWords >= bodyWords * 0.6) ? mainText : bodyText;
  const wordCount = seoTokens(text).length,
    contentHash = hash(Buffer.from(text.toLowerCase())),
    contentFingerprint = seoFingerprint(text);
  const links = [];
  $('a[href]').each((_, e) => {
    const href = $(e).attr('href');
    if (!href || /^(mailto:|tel:|javascript:)/i.test(href)) return;
    const target = seoNormalizeUrl(href, finalUrl);
    if (!target) return;
    const tu = new URL(target),
      internal = seoSameSiteHost(tu.hostname, rootHost),
      anchor = $(e).text().replace(/\s+/g, ' ').trim().slice(0, 250),
      nofollow = /\bnofollow\b/i.test($(e).attr('rel') || ''),
      imageAlt = anchor
        ? ''
        : ($(e).find('img[alt]').first().attr('alt') || $(e).attr('aria-label') || $(e).attr('title') || '')
            .trim()
            .slice(0, 250);
    links.push({ source: sourceUrl, target, anchor, internal, nofollow, ...(imageAlt ? { imageAlt } : {}) });
  });
  const resources = [];
  $('img[src],script[src],link[rel="stylesheet"][href]').each((_, e) => {
    const el = $(e),
      raw = el.attr('src') || el.attr('href'),
      target = raw ? seoNormalizeUrl(raw, finalUrl) : null;
    if (target) resources.push(target);
  });
  const indexable = statusCode === 200 && !/noindex/i.test(robots || '');
  return {
    title,
    metaDescription,
    canonical,
    canonicals,
    robots,
    lang,
    viewport,
    headings,
    h1,
    h2,
    wordCount,
    images: imageList,
    imagesTotal: images,
    imagesMissingAlt,
    structuredData,
    links,
    resources,
    text,
    hreflang,
    social,
    accessibility,
    contentHash,
    contentFingerprint,
    indexable
  };
}
