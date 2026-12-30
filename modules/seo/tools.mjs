import * as z from 'zod/v4';
import { CUSTOM_RULE_TYPES } from '../../lib/seo-rules.mjs';
import { toolText } from '../mcp/context.mjs';
import { startSeoAudit } from './audit.mjs';
import {
  seoCustomRulesGet,
  seoCustomRulesSet,
  seoRunGet,
  seoLatest,
  seoPageGet,
  seoGraph,
  seoIssuesList,
  seoCompare,
  qualityOverview
} from './results.mjs';

export function registerSeoTools(registerTool) {
  registerTool(
    'seo_start',
    {
      description:
        'Start an asynchronous SEO crawl. Includes on-page checks, internal link graph, PageRank-style link strength and site-corpus WDF-IDF. Lighthouse runs in the configured Browser Runner (no API key needed) or, without one, through a configured PageSpeed API key; the Browser Runner also adds axe-core accessibility checks and a privacy check (third parties and cookies before consent). Also checks robots.txt, sitemap hygiene, canonical/hreflang targets, snippet pixel widths, URLs, headings, anchors, image weight, TTFB, rich-result fields, soft 404, Search Console data per URL and the custom rules of the site (seo_custom_rules_set).',
      inputSchema: z.object({
        site: z.string(),
        max_pages: z.number().int().min(1).max(500).optional(),
        page_speed: z.enum(['none', 'homepage', 'all']).default('homepage'),
        page_speed_max_pages: z.number().int().min(1).max(50).default(10)
      })
    },
    async ({ site, max_pages, page_speed, page_speed_max_pages }) =>
      toolText(
        await startSeoAudit(site, {
          maxPages: max_pages,
          pageSpeed: page_speed,
          pageSpeedMaxPages: page_speed_max_pages
        })
      )
  );
  const seoCustomRuleSchema = z.object({
    name: z.string().min(1).max(80),
    type: z.enum(CUSTOM_RULE_TYPES),
    value: z.string().min(1).max(500),
    attr: z.string().max(40).optional()
  });
  registerTool(
    'seo_custom_rules_get',
    {
      description:
        'Get the custom search/extraction rules of a website that every SEO crawl evaluates (CSS selector present/missing, text present/missing, regex on the HTML, value extraction).',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => toolText(await seoCustomRulesGet(site))
  );
  registerTool(
    'seo_custom_rules_set',
    {
      description:
        'Replace the custom SEO search/extraction rules of a website (max. 30). Types: css_exists, css_missing, text_contains, text_missing, regex_html, regex_html_missing (issue when not met) and extract (CSS selector, optional attr; values are stored per page). Applies from the next crawl. An empty list removes all rules.',
      inputSchema: z.object({ site: z.string(), rules: z.array(seoCustomRuleSchema).max(30) })
    },
    async ({ site, rules }) => toolText(await seoCustomRulesSet(site, rules))
  );
  registerTool(
    'seo_run_status',
    {
      description: 'Get status and summary of an SEO audit run.',
      inputSchema: z.object({ run_id: z.string().uuid() })
    },
    async ({ run_id }) => toolText(await seoRunGet(run_id))
  );
  registerTool(
    'seo_latest',
    {
      description: 'Get the latest SEO audit and page-level metrics for a website.',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => toolText(await seoLatest(site))
  );
  registerTool(
    'seo_page',
    {
      description: 'Get full SEO details, WDF-IDF terms, Lighthouse values and outgoing links for one crawled page.',
      inputSchema: z.object({ page_id: z.number().int().positive() })
    },
    async ({ page_id }) => toolText(await seoPageGet(page_id))
  );
  registerTool(
    'seo_graph',
    {
      description:
        'Get strongest pages and internal links from the latest completed crawl for graphing/site-structure analysis.',
      inputSchema: z.object({ site: z.string(), limit: z.number().int().min(5).max(100).default(30) })
    },
    async ({ site, limit }) => toolText(await seoGraph(site, limit))
  );
  registerTool(
    'seo_issues',
    {
      description: 'List SEO issues from the latest crawl, optionally filtered by severity.',
      inputSchema: z.object({
        site: z.string(),
        level: z.enum(['error', 'warn', 'info']).optional(),
        limit: z.number().int().min(1).max(500).default(200)
      })
    },
    async ({ site, level, limit }) => toolText(await seoIssuesList(site, { level, limit }))
  );
  registerTool(
    'seo_compare',
    {
      description:
        'Compare the two latest completed SEO audits and return score delta, new/resolved issues, page changes and URL additions/removals.',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => toolText(await seoCompare(site))
  );
  registerTool(
    'quality_overview',
    {
      description:
        'Return a combined SiteOps quality view with SEO health, regression, uptime, incidents and backup state.',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => toolText(await qualityOverview(site))
  );
}
