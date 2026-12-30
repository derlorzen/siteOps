import * as z from 'zod/v4';
import { registerActionRoutes } from '../../lib/actions.mjs';
import { capability } from '../../lib/capability-route.mjs';
import { seoActions } from './actions.mjs';
import { startSeoAudit } from './audit.mjs';
import { seoDashboardPage, seoPageDetailPage } from './pages.mjs';

export function registerSeoRoutes(app) {
  registerActionRoutes(app, seoActions);
  app.post('/api/sites/:site/seo-runs', capability('seo_start'), async req => {
    const schema = z.object({
      maxPages: z.coerce.number().int().min(1).max(500).optional(),
      pageSpeed: z.enum(['none', 'homepage', 'all']).default('homepage'),
      pageSpeedMaxPages: z.coerce.number().int().min(1).max(50).default(10)
    });
    return startSeoAudit(req.params.site, schema.parse(req.body || {}));
  });

  app.get('/sites/:slug/seo', async (req, reply) =>
    reply.type('text/html').send(await seoDashboardPage(req.params.slug))
  );
  app.get('/seo/pages/:id', async (req, reply) => reply.type('text/html').send(await seoPageDetailPage(req.params.id)));
}
