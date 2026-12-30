import * as z from 'zod/v4';
import { CUSTOM_RULE_TYPES } from '../../lib/seo-rules.mjs';
import { LOCAL, READ } from '../../lib/capability-registry.mjs';
import {
  qualityOverview,
  seoCompare,
  seoCustomRulesGet,
  seoCustomRulesSet,
  seoGraph,
  seoIssuesList,
  seoLatest,
  seoPageGet,
  seoRunGet
} from './results.mjs';

const seoCustomRuleSchema = z.object({
  name: z.string().min(1).max(80),
  type: z.enum(CUSTOM_RULE_TYPES),
  value: z.string().min(1).max(500),
  attr: z.string().max(40).optional()
});

// Each entry is the MCP tool and the /api route of one function, see lib/actions.mjs.
export const seoActions = [
  {
    tool: 'seo_latest',
    description: 'Get the latest SEO audit and page-level metrics for a website.',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'GET /api/sites/:site/seo/latest',
    request: req => req.params,
    run: ({ site }) => seoLatest(site)
  },
  {
    tool: 'seo_graph',
    description:
      'Get strongest pages and internal links from the latest completed crawl for graphing/site-structure analysis.',
    input: z.object({ site: z.string(), limit: z.number().int().min(5).max(100).default(30) }),
    policy: READ,
    route: 'GET /api/sites/:site/seo/graph',
    request: req => ({ site: req.params.site, limit: Math.min(100, Math.max(5, Number(req.query?.limit || 30))) }),
    run: ({ site, limit }) => seoGraph(site, limit)
  },
  {
    tool: 'seo_issues',
    description: 'List SEO issues from the latest crawl, optionally filtered by severity.',
    input: z.object({
      site: z.string(),
      level: z.enum(['error', 'warn', 'info']).optional(),
      limit: z.number().int().min(1).max(500).default(200)
    }),
    policy: READ,
    route: 'GET /api/sites/:site/seo/issues',
    request: req => ({
      site: req.params.site,
      level: req.query?.level || undefined,
      limit: Math.min(500, Math.max(1, Number(req.query?.limit || 200)))
    }),
    run: ({ site, level, limit }) => seoIssuesList(site, { level, limit })
  },
  {
    tool: 'seo_compare',
    description:
      'Compare the two latest completed SEO audits and return score delta, new/resolved issues, page changes and URL additions/removals.',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'GET /api/sites/:site/seo/compare',
    request: req => req.params,
    run: ({ site }) => seoCompare(site)
  },
  {
    tool: 'seo_custom_rules_get',
    description:
      'Get the custom search/extraction rules of a website that every SEO crawl evaluates (CSS selector present/missing, text present/missing, regex on the HTML, value extraction).',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'GET /api/sites/:site/seo/rules',
    request: req => req.params,
    run: ({ site }) => seoCustomRulesGet(site)
  },
  {
    tool: 'seo_custom_rules_set',
    description:
      'Replace the custom SEO search/extraction rules of a website (max. 30). Types: css_exists, css_missing, text_contains, text_missing, regex_html, regex_html_missing (issue when not met) and extract (CSS selector, optional attr; values are stored per page). Applies from the next crawl. An empty list removes all rules.',
    input: z.object({ site: z.string(), rules: z.array(seoCustomRuleSchema).max(30) }),
    policy: LOCAL,
    route: 'PUT /api/sites/:site/seo/rules',
    request: req => ({
      site: req.params.site,
      rules: z.object({ rules: z.array(z.unknown()).max(30) }).parse(req.body || {}).rules
    }),
    run: ({ site, rules }) => seoCustomRulesSet(site, rules)
  },
  {
    tool: 'quality_overview',
    description:
      'Return a combined SiteOps quality view with SEO health, regression, uptime, incidents and backup state.',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'GET /api/sites/:site/quality',
    request: req => req.params,
    run: ({ site }) => qualityOverview(site)
  },
  {
    tool: 'seo_run_status',
    description: 'Get status and summary of an SEO audit run.',
    input: z.object({ run_id: z.string().uuid() }),
    policy: READ,
    route: 'GET /api/seo-runs/:id',
    request: req => ({ run_id: req.params.id }),
    run: ({ run_id }) => seoRunGet(run_id)
  },
  {
    tool: 'seo_page',
    description: 'Get full SEO details, WDF-IDF terms, Lighthouse values and outgoing links for one crawled page.',
    input: z.object({ page_id: z.number().int().positive() }),
    policy: READ,
    route: 'GET /api/seo-pages/:id',
    request: req => ({ page_id: Number(req.params.id) }),
    run: ({ page_id }) => seoPageGet(page_id)
  }
];
