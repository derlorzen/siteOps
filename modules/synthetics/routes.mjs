import * as z from 'zod/v4';
import { registerActionRoutes } from '../../lib/actions.mjs';
import { capability } from '../../lib/capability-route.mjs';
import { q } from '../core/database.mjs';
import { syntheticsActions } from './actions.mjs';
import { syntheticTestsPage } from './page.mjs';
import { runSyntheticTest, syntheticCreate, syntheticUpdate } from './tests.mjs';

export function registerSyntheticsRoutes(app) {
  registerActionRoutes(app, syntheticsActions);
  const syntheticInputSchema = z.object({
    name: z.string().min(1).max(255),
    enabled: z.boolean().optional(),
    startUrl: z.string().url().optional(),
    steps: z.array(z.object({ action: z.string().min(1) }).passthrough()),
    secrets: z.record(z.string(), z.string()).optional(),
    intervalSeconds: z.coerce.number().int().min(300).max(2592000).optional(),
    timeoutMs: z.coerce.number().int().min(3000).max(120000).optional(),
    viewportWidth: z.coerce.number().int().min(320).max(2560).optional(),
    viewportHeight: z.coerce.number().int().min(320).max(2000).optional(),
    visualEnabled: z.boolean().optional(),
    visualThreshold: z.coerce.number().min(0).max(1).optional()
  });

  app.post('/api/sites/:site/synthetics', capability('synthetic_create'), async (req, reply) =>
    reply.code(201).send(await syntheticCreate(req.params.site, syntheticInputSchema.parse(req.body || {})))
  );
  app.patch('/api/synthetic-tests/:id', capability('synthetic_update'), async req =>
    syntheticUpdate(
      req.params.id,
      syntheticInputSchema
        .partial()
        .extend({ clearSecrets: z.boolean().optional() })
        .parse(req.body || {})
    )
  );
  app.post('/api/synthetic-tests/:id/run', capability('synthetic_run'), async req => {
    const x = z.object({ saveBaseline: z.boolean().default(false) }).parse(req.body || {});
    return runSyntheticTest(req.params.id, { saveBaseline: x.saveBaseline, actor: 'dashboard' });
  });

  app.get('/api/synthetic-runs/:id/screenshot', capability('synthetic_screenshot'), async (req, reply) => {
    const row = (await q('select screenshot_image from synthetic_runs where id=?', [req.params.id])).rows[0];
    if (!row?.screenshot_image) return reply.code(404).send('No screenshot');
    return reply.type('image/png').send(Buffer.from(row.screenshot_image, 'base64'));
  });
  app.get('/api/synthetic-tests/:id/baseline', capability('synthetic_baseline'), async (req, reply) => {
    const row = (await q('select baseline_image from synthetic_tests where id=?', [req.params.id])).rows[0];
    if (!row?.baseline_image) return reply.code(404).send('No baseline');
    return reply.type('image/png').send(Buffer.from(row.baseline_image, 'base64'));
  });
  app.get('/sites/:slug/tests', async (req, reply) =>
    reply.type('text/html').send(await syntheticTestsPage(req.params.slug))
  );
}
