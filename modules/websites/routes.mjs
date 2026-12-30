import * as z from 'zod/v4';
import { renderSiteDeletion } from '../../lib/site-deletion-ui.mjs';
import { siteCreateSchema } from '../../lib/site-registration.mjs';
import { renderWebsiteFiles } from '../../lib/website-files-ui.mjs';
import { cfg } from '../core/config.mjs';
import { esc } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { siteDeletion, allInklService } from '../core/services.mjs';
import { createPreview, rollbackPreview, applyPreview, applyStatus } from './changes.mjs';
import { testStoredConnection, updateSiteConnection, testSiteConnection } from './connections.mjs';
import { listRemote, readRemoteText } from './files.mjs';
import { buildFixPrompt } from './fix-prompt.mjs';
import { clientReportPage, siteOperationsPage } from './pages.mjs';
import { setupPage } from './setup-page.mjs';
import { getSite, listSites, publicSite, siteOverview, deploymentInfo, createSite, updateSite } from './sites.mjs';

export function registerWebsiteRoutes(app) {
  app.get('/api/sites/:site/files', async req => ({
    items: (
      await listRemote(
        req.params.site,
        z
          .string()
          .max(500)
          .parse(req.query.path || '')
      )
    ).map(({ name, type, size, modifiedAt }) => ({ name, type, size, modifiedAt }))
  }));
  app.get('/api/sites/:site/file', async req => ({
    path: z.string().min(1).max(500).parse(req.query.path),
    content: await readRemoteText(req.params.site, req.query.path)
  }));
  app.post('/api/sites/:site/file-preview', async req => {
    const input = z.object({ path: z.string().min(1).max(500), content: z.string().max(524288) }).parse(req.body);
    return createPreview(req.params.site, [input], 'Datei bearbeiten: ' + input.path, 'dashboard');
  });
  app.get('/sites/:slug/files', async (req, reply) =>
    reply.type('text/html').send(page('Dateien', renderWebsiteFiles(await getSite(req.params.slug))))
  );
  app.get('/api/sites', async () =>
    (await listSites()).map(({ encrypted_credentials: _credentials, git_credentials: _git, ...site }) => site)
  );
  app.addHook('preHandler', async (req, reply) => {
    const path = req.url.split('?')[0];
    if (req.method !== 'POST' || !(path.endsWith('/delete-preview') || path === '/api/site-deletions/confirm')) return;
    if (!String(req.headers['content-type'] || '').startsWith('application/json'))
      return reply.code(415).send({ error: 'JSON erforderlich.' });
    if (req.headers.origin && req.headers.origin !== new URL(cfg.publicBaseUrl).origin)
      return reply.code(403).send({ error: 'Fremde Herkunft abgelehnt.' });
  });
  app.post('/api/sites/:site/delete-preview', req => siteDeletion.preview({ ...req.body, site: req.params.site }));
  app.post('/api/site-deletions/confirm', req => siteDeletion.confirm(req.body));
  app.get('/api/sites/:site', async req => publicSite(await getSite(req.params.site)));
  app.get('/api/sites/:site/overview', async req => siteOverview(req.params.site));
  app.post('/api/sites/:site/connection-test', async req => testStoredConnection(await getSite(req.params.site)));
  app.patch('/api/sites/:site/connection', async req => {
    const schema = z.object({
      deploymentMode: z.enum(['webspace', 'hostinger_git']),
      protocol: z.enum(['sftp', 'ftps', 'ftp']).optional(),
      host: z.string().optional(),
      port: z.coerce.number().int().min(1).max(65535).optional(),
      username: z.string().optional(),
      password: z.string().optional(),
      privateKey: z.string().optional(),
      passphrase: z.string().optional(),
      remoteRoot: z.string().optional(),
      sourceRepository: z.string().optional(),
      sourceBranch: z.string().optional(),
      sourceRoot: z.string().optional(),
      gitToken: z.string().optional(),
      hostingerTargetDirectory: z.string().optional()
    });
    return { ok: true, site: publicSite(await updateSiteConnection(req.params.site, schema.parse(req.body))) };
  });
  app.get('/api/sites/:site/deployment', async req => deploymentInfo(req.params.site));
  app.post('/api/sites', async (req, reply) => {
    const site = await createSite(siteCreateSchema.parse(req.body));
    return reply.code(201).send({ id: site.id, slug: site.slug });
  });
  app.post('/api/site-connection-test', async req => testSiteConnection(siteCreateSchema.parse(req.body)));
  app.patch('/api/sites/:site', async req => {
    const schema = z.object({
      name: z.string().min(1).optional(),
      domain: z.string().min(1).optional(),
      enabled: z.boolean().optional(),
      backup_enabled: z.boolean().optional(),
      backup_interval_seconds: z.coerce.number().int().min(900).max(2592000).optional(),
      backup_max_files: z.coerce.number().int().min(100).max(200000).optional(),
      monitor_enabled: z.boolean().optional(),
      monitor_url: z.string().url().optional(),
      monitor_interval_seconds: z.coerce.number().int().min(30).max(86400).optional(),
      monitor_expected_status: z.coerce.number().int().min(100).max(599).optional(),
      monitor_content: z.string().nullable().optional(),
      monitor_expected_title: z.string().nullable().optional(),
      monitor_check_dns: z.boolean().optional(),
      monitor_check_wordpress: z.boolean().optional(),
      monitor_timeout_ms: z.coerce.number().int().min(1000).max(60000).optional(),
      monitor_failure_threshold: z.coerce.number().int().min(1).max(20).optional(),
      alert_repeat_minutes: z.coerce.number().int().min(1).max(1440).optional(),
      response_warn_ms: z.coerce.number().int().min(1).max(60000).nullable().optional(),
      ssl_warn_days: z.coerce.number().int().min(1).max(365).optional(),
      exclude_patterns: z.array(z.string()).optional()
    });
    const site = await updateSite(req.params.site, schema.parse(req.body));
    return { ok: true, site: publicSite(site) };
  });
  app.post('/api/changes/:id/rollback-preview', async req => rollbackPreview(req.params.id, 'dashboard'));
  app.post('/api/previews/:id/apply', async req => applyPreview(req.params.id));
  app.get('/api/previews/:id/status', async req => applyStatus(req.params.id));
  app.post('/api/fix-prompt', async req => {
    const x = z
      .object({
        kind: z.enum(['seo_page', 'seo_site', 'incident', 'synthetic', 'monitor', 'backup']),
        site: z.string().optional(),
        id: z.union([z.string(), z.number()]).optional(),
        issueCode: z.string().optional()
      })
      .parse(req.body || {});
    return buildFixPrompt(x);
  });
  app.get('/setup', async (_r, reply) => reply.type('text/html').send(setupPage()));
  app.get('/sites/:slug/delete', async (req, reply) => {
    const site = await getSite(req.params.slug);
    return reply
      .type('text/html')
      .send(page('Website löschen', renderSiteDeletion(site, await allInklService.list(), esc)));
  });
  app.get('/sites/:slug/report', async (req, reply) =>
    reply.type('text/html').send(await clientReportPage(req.params.slug))
  );
  app.get('/sites/:slug', async (req, reply) =>
    reply.type('text/html').send(await siteOperationsPage(req.params.slug))
  );
}
