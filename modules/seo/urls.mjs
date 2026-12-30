import * as cheerio from 'cheerio';
import { cfg } from '../core/config.mjs';

export function seoNormalizeUrl(value, base) {
  try {
    const u = new URL(value, base);
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^utm_|^(fbclid|gclid)$/i.test(k)) u.searchParams.delete(k);
    if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) u.port = '';
    // A trailing slash can be the destination of a canonical redirect (for example WordPress).
    // Preserve it so the redirect target is not rewritten back to the source URL. Crawl-queue
    // deduplication already ignores trailing slashes independently via seoSiteUrlKey().
    return u.toString();
  } catch {
    return null;
  }
}
export function seoHostKey(host) {
  return String(host || '')
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^www\./, '');
}
export function seoSameSiteHost(a, b) {
  return Boolean(a && b && seoHostKey(a) === seoHostKey(b));
}
export function seoSiteUrlKey(value) {
  try {
    const u = new URL(value);
    return seoHostKey(u.hostname) + '|' + u.pathname.replace(/\/+$/, '') + '|' + u.search;
  } catch {
    return String(value || '');
  }
}
export function seoCrawlableUrl(value, rootHost) {
  try {
    const u = new URL(value);
    if (!['http:', 'https:'].includes(u.protocol) || !seoSameSiteHost(u.hostname, rootHost)) return false;
    if (
      /\.(?:jpg|jpeg|png|gif|webp|avif|svg|ico|pdf|zip|rar|7z|gz|mp4|mp3|mov|avi|wmv|css|js|json|xml|woff2?|ttf|eot)(?:$|\?)/i.test(
        u.pathname + u.search
      )
    )
      return false;
    return true;
  } catch {
    return false;
  }
}
export async function seoDiscoverSitemaps(rootUrl, maxUrls) {
  const root = new URL(rootUrl),
    sitemapUrls = new Set([new URL('/sitemap.xml', root).toString(), new URL('/sitemap_index.xml', root).toString()]),
    pages = new Set();
  let robotsTxt = '';
  try {
    const robots = await fetch(new URL('/robots.txt', root), {
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': cfg.seoUserAgent }
    });
    if (robots.ok) {
      const txt = await robots.text();
      robotsTxt = txt;
      for (const m of txt.matchAll(/^sitemap:\s*(\S+)/gim)) sitemapUrls.add(m[1]);
    }
  } catch {}
  let llmsTxt = false;
  try {
    const res = await fetch(new URL('/llms.txt', root), {
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': cfg.seoUserAgent }
    });
    llmsTxt = res.ok;
  } catch {}
  const seenMaps = new Set(),
    queue = [...sitemapUrls];
  while (queue.length && seenMaps.size < 12 && pages.size < maxUrls) {
    const sitemap = queue.shift();
    if (seenMaps.has(sitemap)) continue;
    seenMaps.add(sitemap);
    try {
      const res = await fetch(sitemap, {
        signal: AbortSignal.timeout(12000),
        headers: { 'User-Agent': cfg.seoUserAgent, accept: 'application/xml,text/xml,*/*' }
      });
      if (!res.ok) continue;
      const xml = await res.text(),
        $ = cheerio.load(xml, { xmlMode: true });
      if ($('sitemapindex sitemap loc').length) {
        $('sitemapindex sitemap loc').each((_, e) => {
          const loc = $(e).text().trim();
          if (loc && !seenMaps.has(loc) && queue.length < 30) queue.push(loc);
        });
      } else {
        $('urlset url loc').each((_, e) => {
          const loc = seoNormalizeUrl($(e).text().trim(), rootUrl);
          if (
            loc &&
            seoSameSiteHost(new URL(loc).hostname, root.hostname) &&
            seoCrawlableUrl(loc, root.hostname) &&
            pages.size < maxUrls
          )
            pages.add(loc);
        });
      }
    } catch {}
  }
  return { pages: [...pages], sitemaps: [...seenMaps], robotsTxt, llmsTxt };
}
