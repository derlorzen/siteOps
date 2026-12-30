import * as z from 'zod/v4';
import { registerActionTools } from '../../lib/actions.mjs';
import { toolText } from '../mcp/context.mjs';
import { seoActions } from './actions.mjs';
import { startSeoAudit } from './audit.mjs';

export function registerSeoTools(registerTool) {
  registerActionTools(registerTool, seoActions);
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
}
