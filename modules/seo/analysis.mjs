import {
  urlIssues,
  headingIssues,
  snippetIssues,
  anchorIssues,
  directiveIssues,
  contentIssues,
  performanceIssues,
  richResultIssues,
  TITLE_MAX_PX,
  DESCRIPTION_MAX_PX
} from '../../lib/seo-rules.mjs';
import { seoNormalizeUrl } from './urls.mjs';

// Grammatical stopwords (articles, pronouns, conjunctions, prepositions - the standard
// German stopword set, e.g. as used by NLTK) plus common discourse/hedge filler words
// (eigentlich, quasi, halt, ...) that carry little topical signal for WDF*IDF. Content-
// bearing adjectives/adverbs are deliberately kept even if frequent, since those can be
// genuine SEO terms.
const SEO_STOPWORDS = new Set(
  (
    'aber alle allem allen aller alles als also am an ander andere anderem anderen anderer anderes anderm andern ' +
    'anderr anders auch auf aus bei bin bis bist da damit dann das dass daß dazu dein deine deinem deinen deiner ' +
    'deines denn der derer des dem den die dies diese diesem diesen dieser dieses dieselbe dieselben denselben ' +
    'desselben demselben derselbe derselben dasselbe dessen dich dir doch dort du durch ein eine einem einen ' +
    'einer eines einig einige einigem einigen einiger einiges einmal er ihn ihm es etwas euer eure eurem euren ' +
    'eurer eures für gegen gewesen hab habe haben hat hatte hatten hier hin hinter ich mich mir ihr ihre ihrem ' +
    'ihren ihrer ihres euch im in indem ins ist ja jede jedem jeden jeder jedes jene jenem jenen jener jenes ' +
    'jetzt kann kein keine keinem keinen keiner keines können könnte machen man manche manchem manchen mancher ' +
    'manches mein meine meinem meinen meiner meines mit muss musste nach nicht nichts noch nun nur ob oben ' +
    'obwohl oder ohne sehr sein seine seinem seinen seiner seines selbst sich sie ihnen sind so solche solchem ' +
    'solchen solcher solches soll sollte sondern sonst über um und uns unse unsem unsen unser unsere unses ' +
    'unter viel vom von vor während war waren warst was weg weil weiter welche welchem welchen welcher welches ' +
    'wenn werde werden wie wieder will wir wird wirst wo wollen wollte würde würden zu zum zur zwar zwischen ' +
    // common discourse/hedge filler words
    'eigentlich quasi sozusagen gewissermaßen irgendwie halt einfach mal schon immer sowieso natürlich wirklich ' +
    'ziemlich praktisch grundsätzlich generell prinzipiell normalerweise üblicherweise heutzutage bzw usw etc ' +
    'ca evtl ggf bzgl inkl exkl'
  ).split(/\s+/)
);
export const GERMAN_SPEAKING_TLDS = /\.(de|at|ch)$/i;
// Heuristic: an entity-establishing JSON-LD type helps both local SEO (Google) and GEO
// (AI assistants quoting the site) attribute content to a real business/author, rather than
// matching every LocalBusiness subtype (Restaurant, Dentist, ...) by name individually.
const SEO_ENTITY_SCHEMA_TYPES = /organization|localbusiness|website|person|store|restaurant|shop|professionalservice/i;
function seoJsonLdHasEntityType(node) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(seoJsonLdHasEntityType);
  const types = [].concat(node['@type'] ?? []);
  if (types.some(t => typeof t === 'string' && SEO_ENTITY_SCHEMA_TYPES.test(t))) return true;
  // Common pattern: a single <script type="application/ld+json"> wraps several entities in
  // an "@graph" array rather than being the entity itself.
  return node['@graph'] ? seoJsonLdHasEntityType(node['@graph']) : false;
}
export function seoHasEntitySchema(structuredDataList) {
  return (structuredDataList || []).some(seoJsonLdHasEntityType);
}
export function seoHasImpressumLink(pages) {
  return (pages || []).some(p => (p.links || []).some(l => /impressum/i.test(l.anchor) || /impressum/i.test(l.target)));
}
export function seoAiBotAccess(robotsTxt) {
  const bots = [
      'GPTBot',
      'OAI-SearchBot',
      'ChatGPT-User',
      'ClaudeBot',
      'Claude-Web',
      'PerplexityBot',
      'Google-Extended'
    ],
    lines = String(robotsTxt || '').split(/\r?\n/),
    groups = [];
  let agents = [],
    rules = [];
  const flush = () => {
    if (agents.length) groups.push({ agents: [...agents], rules: [...rules] });
    agents = [];
    rules = [];
  };
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = line.match(/^([^:]+):\s*(.*)$/);
    if (!m) continue;
    const key = m[1].trim().toLowerCase(),
      value = m[2].trim();
    if (key === 'user-agent') {
      if (rules.length) flush();
      agents.push(value.toLowerCase());
    } else if ((key === 'allow' || key === 'disallow') && agents.length) rules.push({ type: key, path: value });
  }
  flush();
  const wildcard = groups.filter(g => g.agents.includes('*'));
  return bots.map(bot => {
    const name = bot.toLowerCase(),
      specific = groups.filter(g => g.agents.includes(name)),
      selected = specific.length ? specific : wildcard,
      blocked = selected.some(g => g.rules.some(r => r.type === 'disallow' && r.path === '/'));
    return { bot, blocked };
  });
}
export function seoTokens(text) {
  return (
    String(text || '')
      .toLocaleLowerCase('de-DE')
      .normalize('NFKC')
      .match(/[\p{L}\p{N}][\p{L}\p{N}-]{2,}/gu)
      ?.filter(x => !SEO_STOPWORDS.has(x) && !/^\d+$/.test(x)) || []
  );
}
export function seoFingerprint(text) {
  const tokens = seoTokens(text).filter(t => t.length > 2),
    seen = new Set(),
    out = [];
  for (const token of tokens) {
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= 400) break;
  }
  return out;
}
export function seoSimilarity(a, b) {
  const aa = new Set(a || []),
    bb = new Set(b || []);
  if (!aa.size || !bb.size) return 0;
  let intersection = 0;
  for (const x of aa) if (bb.has(x)) intersection++;
  return intersection / (aa.size + bb.size - intersection);
}
export function seoSecurity(headers, url) {
  const val = n => headers?.get?.(n) || '',
    https = String(url || '').startsWith('https://');
  const checks = {
    https,
    hsts: Boolean(val('strict-transport-security')),
    csp: Boolean(val('content-security-policy')),
    xContentTypeOptions: /nosniff/i.test(val('x-content-type-options')),
    referrerPolicy: Boolean(val('referrer-policy')),
    permissionsPolicy: Boolean(val('permissions-policy')),
    frameProtection: Boolean(val('x-frame-options') || /frame-ancestors/i.test(val('content-security-policy')))
  };
  const missing = Object.entries(checks)
    .filter(([k, v]) => k !== 'https' && !v)
    .map(([k]) => k);
  const score = Math.max(0, 100 - (https ? 0 : 30) - missing.length * 10);
  return { score, checks, missing };
}
export function seoAccessibility($) {
  const lang = ($('html').attr('lang') || '').trim(),
    emptyLinks = $('a[href]').filter(
      (_, e) => !($(e).text() || '').trim() && !$(e).attr('aria-label') && !$(e).find('img[alt]').length
    ).length;
  const emptyButtons = $('button').filter(
    (_, e) => !($(e).text() || '').trim() && !$(e).attr('aria-label') && !$(e).attr('title')
  ).length;
  let unlabeledInputs = 0;
  $('input,select,textarea').each((_, e) => {
    const el = $(e),
      type = (el.attr('type') || '').toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image'].includes(type)) return;
    const id = el.attr('id'),
      labelled = Boolean(
        el.attr('aria-label') ||
        el.attr('aria-labelledby') ||
        (id && $('label[for="' + String(id).replace(/"/g, '\\\"') + '"]').length) ||
        el.closest('label').length
      );
    if (!labelled) unlabeledInputs++;
  });
  return {
    langPresent: Boolean(lang),
    emptyLinks,
    emptyButtons,
    unlabeledInputs,
    issueCount: (lang ? 0 : 1) + emptyLinks + emptyButtons + unlabeledInputs
  };
}
export function seoSocial($) {
  const meta = (property, name) =>
    $('meta[' + property + '="' + name + '"]')
      .attr('content')
      ?.trim() || '';
  return {
    ogTitle: meta('property', 'og:title'),
    ogDescription: meta('property', 'og:description'),
    ogImage: meta('property', 'og:image'),
    ogType: meta('property', 'og:type'),
    twitterCard: meta('name', 'twitter:card'),
    twitterTitle: meta('name', 'twitter:title'),
    twitterDescription: meta('name', 'twitter:description')
  };
}
export function seoHealthScore(pages) {
  if (!pages.length) return 0;
  let penalty = 0;
  for (const p of pages)
    for (const i of p.issues || []) penalty += i.level === 'error' ? 5 : i.level === 'warn' ? 2 : 0.5;
  return Math.max(0, Math.round(100 - (penalty / pages.length) * 2));
}
export const SEO_THIN_CONTENT_WORDS = 250;
export function seoIssues(page) {
  const issues = [];
  if (page.statusCode !== 200) issues.push({ level: 'error', code: 'http_status', text: 'HTTP ' + page.statusCode });
  if (page.redirectCount > 0)
    issues.push({
      level: page.redirectCount > 1 ? 'warn' : 'info',
      code: 'redirect_chain',
      text: page.redirectCount + ' Redirect' + (page.redirectCount === 1 ? '' : 's') + ' bis zur finalen URL'
    });
  if (!page.title) issues.push({ level: 'error', code: 'title_missing', text: 'Title fehlt' });
  else if (page.title.length < 25)
    issues.push({ level: 'warn', code: 'title_short', text: 'Title sehr kurz (' + page.title.length + ' Zeichen)' });
  else if (page.title.length > 65)
    issues.push({ level: 'warn', code: 'title_long', text: 'Title lang (' + page.title.length + ' Zeichen)' });
  if (!page.metaDescription)
    issues.push({ level: 'warn', code: 'description_missing', text: 'Meta Description fehlt' });
  else if (page.metaDescription.length < 70)
    issues.push({
      level: 'info',
      code: 'description_short',
      text: 'Meta Description kurz (' + page.metaDescription.length + ' Zeichen)'
    });
  else if (page.metaDescription.length > 170)
    issues.push({
      level: 'warn',
      code: 'description_long',
      text: 'Meta Description lang (' + page.metaDescription.length + ' Zeichen)'
    });
  if (page.h1.length === 0) issues.push({ level: 'error', code: 'h1_missing', text: 'H1 fehlt' });
  if (page.h1.length > 1)
    issues.push({ level: 'warn', code: 'h1_multiple', text: page.h1.length + ' H1-Überschriften' });
  if (!page.canonical && !page.headerCanonical)
    issues.push({ level: 'info', code: 'canonical_missing', text: 'Canonical fehlt' });
  if (/noindex/i.test(page.robots || ''))
    issues.push({ level: 'error', code: 'noindex', text: 'Seite steht auf noindex' });
  if (/nofollow/i.test(page.robots || ''))
    issues.push({ level: 'warn', code: 'page_nofollow', text: 'Robots-Meta enthält nofollow' });
  if (page.wordCount < SEO_THIN_CONTENT_WORDS)
    issues.push({ level: 'warn', code: 'thin_content', text: 'Wenig Text (' + page.wordCount + ' Wörter)' });
  if (page.imagesMissingAlt > 0)
    issues.push({ level: 'warn', code: 'image_alt', text: page.imagesMissingAlt + ' Bilder ohne Alt-Text' });
  if (page.depth !== null && page.depth > 3)
    issues.push({ level: 'info', code: 'crawl_depth', text: 'Tiefe ' + page.depth });
  if (!page.lang) issues.push({ level: 'warn', code: 'html_lang_missing', text: 'HTML lang-Attribut fehlt' });
  if ((page.structuredData || []).some(x => x?.invalid))
    issues.push({ level: 'warn', code: 'structured_data_invalid', text: 'Mindestens ein JSON-LD-Block ist ungültig' });
  if (!page.social?.ogTitle || !page.social?.ogDescription)
    issues.push({ level: 'info', code: 'open_graph_incomplete', text: 'Open-Graph-Titel oder -Beschreibung fehlt' });
  if (!page.social?.ogImage)
    issues.push({ level: 'info', code: 'open_graph_image_missing', text: 'Open-Graph-Bild fehlt' });
  if ((page.accessibility?.issueCount || 0) > 0)
    issues.push({
      level: 'warn',
      code: 'accessibility_quickcheck',
      text: page.accessibility.issueCount + ' statische Accessibility-Auffälligkeiten'
    });
  if ((page.security?.score ?? 100) < 70)
    issues.push({
      level: 'warn',
      code: 'security_headers',
      text: 'Security-Header-Score ' + page.security.score + '/100'
    });
  if ((page.resources || []).some(x => String(x).startsWith('http://')) && String(page.url).startsWith('https://'))
    issues.push({ level: 'warn', code: 'mixed_content', text: 'HTTP-Ressource auf HTTPS-Seite gefunden' });
  // Screaming-Frog-style checks (lib/seo-rules.mjs).
  issues.push(
    ...urlIssues(page.url),
    ...headingIssues(page),
    ...snippetIssues(page).issues,
    ...anchorIssues(page.links),
    ...directiveIssues(page),
    ...contentIssues(page),
    ...performanceIssues(page),
    ...richResultIssues(page.structuredData).issues
  );
  return issues;
}
// Link: <https://example.com/a>; rel="canonical"
export function seoHeaderCanonical(header, baseUrl) {
  for (const part of String(header || '').split(/,(?=\s*<)/)) {
    const m = /<([^>]+)>\s*;(.*)$/.exec(part.trim());
    if (m && /rel\s*=\s*"?canonical"?/i.test(m[2])) return seoNormalizeUrl(m[1], baseUrl) || '';
  }
  return '';
}
// Extra per-page data for the dashboard and MCP (stored as seo_pages.details).
export function seoPageDetails(page, extracted) {
  const snippet = snippetIssues(page);
  return {
    ttfbMs: page.ttfbMs ?? null,
    xRobotsTag: page.xRobotsTag || null,
    headerCanonical: page.headerCanonical || null,
    canonicals: page.canonicals || [],
    viewport: page.viewport ?? null,
    headings: page.headings || [],
    snippet: {
      titlePx: snippet.titlePx,
      descriptionPx: snippet.descriptionPx,
      titleMaxPx: TITLE_MAX_PX,
      descriptionMaxPx: DESCRIPTION_MAX_PX
    },
    richResultTypes: richResultIssues(page.structuredData).types,
    images: (page.images || []).slice(0, 50),
    ...(extracted && Object.keys(extracted).length ? { extracted } : {})
  };
}
export function calcPageRank(urls, links) {
  const n = urls.length;
  if (!n) return new Map();
  const set = new Set(urls),
    out = new Map(urls.map(u => [u, new Set()]));
  for (const l of links)
    if (l.internal && set.has(l.source) && set.has(l.target) && l.source !== l.target) out.get(l.source).add(l.target);
  let rank = new Map(urls.map(u => [u, 1 / n]));
  const damping = 0.85;
  for (let iter = 0; iter < 35; iter++) {
    const next = new Map(urls.map(u => [u, (1 - damping) / n]));
    let sink = 0;
    for (const u of urls) {
      const targets = out.get(u),
        r = rank.get(u) || 0;
      if (!targets.size) {
        sink += r;
        continue;
      }
      for (const t of targets) next.set(t, next.get(t) + (damping * r) / targets.size);
    }
    if (sink) for (const u of urls) next.set(u, next.get(u) + (damping * sink) / n);
    rank = next;
  }
  return rank;
}
export function calcWdfIdf(pages) {
  const docs = pages.map(p => seoTokens(p.text)),
    N = Math.max(1, pages.length),
    df = new Map();
  for (const tokens of docs) for (const t of new Set(tokens)) df.set(t, (df.get(t) || 0) + 1);
  return docs.map(tokens => {
    const counts = new Map();
    for (const t of tokens) counts.set(t, (counts.get(t) || 0) + 1);
    const max = Math.max(1, ...counts.values()),
      rows = [];
    for (const [term, freq] of counts) {
      const wdf = (1 + Math.log2(freq)) / (1 + Math.log2(max)),
        idf = Math.log((N + 1) / ((df.get(term) || 0) + 1)) + 1;
      rows.push({
        term,
        freq,
        wdf: Number(wdf.toFixed(4)),
        idf: Number(idf.toFixed(4)),
        score: Number((wdf * idf).toFixed(4))
      });
    }
    return rows.sort((a, b) => b.score - a.score).slice(0, 40);
  });
}
