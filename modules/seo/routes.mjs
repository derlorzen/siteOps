import * as z from 'zod/v4';
import { startSeoAudit } from './audit.mjs';
import { seoDashboardPage, seoPageDetailPage } from './pages.mjs';
import {
  seoLatest,
  seoGraph,
  seoIssuesList,
  seoCompare,
  seoCustomRulesGet,
  seoCustomRulesSet,
  qualityOverview,
  seoRunGet,
  seoPageGet
} from './results.mjs';

export function registerSeoRoutes(app) {
  app.post('/api/sites/:site/seo-runs', async req => {
    const schema = z.object({
      maxPages: z.coerce.number().int().min(1).max(500).optional(),
      pageSpeed: z.enum(['none', 'homepage', 'all']).default('homepage'),
      pageSpeedMaxPages: z.coerce.number().int().min(1).max(50).default(10)
    });
    return startSeoAudit(req.params.site, schema.parse(req.body || {}));
  });
  app.get('/api/sites/:site/seo/latest', async req => seoLatest(req.params.site));
  app.get('/api/sites/:site/seo/graph', async req =>
    seoGraph(req.params.site, Math.min(100, Math.max(5, Number(req.query?.limit || 30))))
  );
  app.get('/api/sites/:site/seo/issues', async req =>
    seoIssuesList(req.params.site, {
      level: req.query?.level || undefined,
      limit: Math.min(500, Math.max(1, Number(req.query?.limit || 200)))
    })
  );
  app.get('/api/sites/:site/seo/compare', async req => seoCompare(req.params.site));
  app.get('/api/sites/:site/seo/rules', async req => seoCustomRulesGet(req.params.site));
  app.put('/api/sites/:site/seo/rules', async req =>
    seoCustomRulesSet(req.params.site, z.object({ rules: z.array(z.unknown()).max(30) }).parse(req.body || {}).rules)
  );
  app.get('/api/sites/:site/quality', async req => qualityOverview(req.params.site));
  app.get('/api/seo-runs/:id', async req => seoRunGet(req.params.id));
  app.get('/api/seo-pages/:id', async req => seoPageGet(Number(req.params.id)));
  app.get('/sites/:slug/seo', async (req, reply) =>
    reply.type('text/html').send(await seoDashboardPage(req.params.slug))
  );
  app.get('/seo/pages/:id', async (req, reply) => reply.type('text/html').send(await seoPageDetailPage(req.params.id)));
}
