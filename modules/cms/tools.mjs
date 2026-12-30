import * as z from 'zod/v4';
import { cmsProjectBeginSchema, cmsProjectFileSchema, cmsProjectIdSchema } from '../../lib/cms-projects.mjs';
import { cmsInstallRequestSchema, cmsScheduleSchema } from '../../lib/lorzcms.mjs';
import { websiteCreateSchema } from '../../lib/website-factory.mjs';
import { websiteFactory, cmsController } from '../core/services.mjs';
import { toolText } from '../mcp/context.mjs';
import { oauthBase } from '../oauth/metadata.mjs';

export function registerCmsTools(registerTool) {
  registerTool(
    'website_create_plan',
    {
      description:
        'Plan a LorzCMS website from a target ALL-INKL subdomain. For company websites use preset=business with companyName and location. For a request about Unfallversicherung, statutory accident coverage and four sports landing pages choose preset=accident-insurance (companyName/location optional): generates a German legal explainer and the four sports with the most ERGO-reported 2025 claims (Fußball, Skisport, Radfahren, Handball), explicitly not a per-athlete risk ranking. Read-only, no provisioning; never invent business facts.',
      inputSchema: websiteCreateSchema
    },
    async input => toolText(await websiteFactory.plan(input))
  );
  registerTool(
    'website_create',
    {
      description:
        'Create a website from one request: preset=business needs companyName and location, or preset=accident-insurance needs only baseUrl (e.g. https://unfall.lorzen.de) and generates an evidence-based accident insurance explainer, statutory vs private comparison and four sport-specific landing pages for Fußball, Skisport, Radfahren and Handball. Auto-select matching ALL-INKL account, prepare isolated webroot, deploy bundled LorzCMS, responsive pages, navigation and SEO via queued install. These are ranked by reported ERGO 2025 claim frequency, not exposure-adjusted injury risk. No indexing until legal/editorial review; SSL may need separate activation. Returns one-time generated admin password. Call only if explicitly asked to create a website; otherwise use website_create_plan.',
      inputSchema: websiteCreateSchema.omit({ previewOnly: true })
    },
    async input => toolText(await websiteFactory.create(input))
  );
  registerTool(
    'website_create_status',
    {
      description:
        'Check the persisted creation state and latest CMS installation job for a website created using website_create. Never returns passwords.',
      inputSchema: z.object({ installationId: z.uuid() })
    },
    async ({ installationId }) => toolText(await websiteFactory.status(installationId))
  );
  registerTool(
    'cms_overview',
    {
      description: 'LorzCMS releases, connected installations and persisted update jobs. Never returns credentials.',
      inputSchema: z.object({})
    },
    async () => toolText(await cmsController.overview())
  );
  registerTool(
    'cms_project_begin',
    {
      description:
        'Stage an immutable existing LorzCMS project manifest before installation. No hosting writes. Include project PHP, public assets/media, the seed export and optionally audit/asset-verification.json; exclude core, credentials and local databases. Returns a packageId for per-file transfer.',
      inputSchema: cmsProjectBeginSchema
    },
    async input => toolText(await cmsController.projects.begin(input))
  );
  registerTool(
    'cms_project_file',
    {
      description:
        'Transfer one declared project file as canonical base64, up to 5 MiB decoded. SHA-256 and size must match the immutable manifest. Idempotent; never writes to hosting or returns file contents.',
      inputSchema: cmsProjectFileSchema
    },
    async input => toolText(await cmsController.projects.put(input))
  );
  registerTool(
    'cms_project_status',
    {
      description: 'Show project upload progress and missing files without returning project code, media or secrets.',
      inputSchema: cmsProjectIdSchema
    },
    async ({ packageId }) => toolText(await cmsController.projects.status(packageId))
  );
  registerTool(
    'cms_project_finish',
    {
      description:
        'Verify every staged project file and content seed. Returns preserved routes and record count. A ready package can be passed as projectPackageId to cms_install or cms_install_allinkl. Does not publish by itself.',
      inputSchema: cmsProjectIdSchema
    },
    async ({ packageId }) => toolText(await cmsController.projects.finish(packageId))
  );
  registerTool(
    'cms_release_bundled',
    {
      description: 'Publish the bundled LorzCMS core as an immutable release. Does not deploy websites.',
      inputSchema: z.object({})
    },
    async () => toolText(await cmsController.publishBundled())
  );
  registerTool(
    'cms_install',
    {
      description:
        'Create a managed website and queue CMS installation into an empty hosting directory. Use projectPackageId from cms_project_finish to deploy an existing complete project including binary media and imported content. Requires the domain document root to be its public subdirectory.',
      inputSchema: cmsInstallRequestSchema
    },
    async input => toolText(await cmsController.create(input))
  );
  registerTool(
    'cms_install_allinkl',
    {
      description:
        'Create an ALL-INKL subdomain, prepare an empty public/ webroot using a saved FTP/SFTP profile, and queue a new LorzCMS website. Requires an existing KAS account, released CMS version and HTTPS readiness.',
      inputSchema: z.object({
        allinklAccountId: z.uuid(),
        slug: z.string().regex(/^[a-z0-9-]{1,100}$/),
        name: z.string().min(1).max(190),
        baseUrl: z.url(),
        version: z.string().min(1),
        remoteRoot: z.string().min(2),
        adminName: z.string().min(1),
        adminEmail: z.email(),
        adminPassword: z.string().min(12),
        projectId: z.uuid().optional(),
        projectPackageId: z.uuid().optional(),
        database: z.discriminatedUnion('engine', [
          z.object({ engine: z.literal('sqlite') }),
          z.object({
            engine: z.literal('mysql'),
            host: z.string(),
            name: z.string(),
            user: z.string(),
            password: z.string()
          })
        ]),
        // Clients with a cached schema may send the flag as text.
        replaceSubdomainPath: z
          .preprocess(value => (value === 'true' ? true : value), z.literal(true))
          .optional()
          .describe(
            'Only on explicit user request: move an already existing subdomain onto the new, empty CMS directory. The old directory stays untouched; its path is returned for rollback.'
          ),
        runAt: z.iso.datetime({ offset: true }).optional()
      })
    },
    async input => toolText(await cmsController.create({ ...input, publicRootReady: true }))
  );
  registerTool(
    'cms_attach',
    {
      description:
        'Queue enrollment of an existing LorzCMS with a stored FTP/SFTP connection; preserve project, data and original core.',
      inputSchema: z.object({ site: z.string(), baseUrl: z.string().url(), publicRootReady: z.literal(true) })
    },
    async input => toolText(await cmsController.attach(input))
  );
  registerTool(
    'cms_update_schedule',
    {
      description: 'Queue a selected release for selected CMS installations, now or at an explicit ISO timestamp.',
      inputSchema: cmsScheduleSchema
    },
    async input => toolText(await cmsController.schedule(input))
  );
  registerTool(
    'cms_rollback',
    {
      description: 'Queue code rollback of a completed CMS update. Does not restore or overwrite editorial data.',
      inputSchema: z.object({ jobId: z.string().uuid(), runAt: z.iso.datetime({ offset: true }).optional() })
    },
    async ({ jobId, runAt }) => toolText(await cmsController.rollback(jobId, runAt))
  );
  registerTool(
    'cms_job_cancel',
    {
      description: 'Cancel a queued CMS job and erase its installation secrets.',
      inputSchema: z.object({ jobId: z.string().uuid() })
    },
    async ({ jobId }) => toolText(await cmsController.cancel(jobId))
  );
  registerTool(
    'cms_job_retry',
    {
      description: 'Retry an interrupted CMS job with its original idempotency key.',
      inputSchema: z.object({ jobId: z.string().uuid() })
    },
    async ({ jobId }) => toolText(await cmsController.retry(jobId))
  );
  registerTool(
    'cms_inspect',
    {
      description:
        'Check the connected CMS version and website health, and reconcile its recorded state. Does not deploy code.',
      inputSchema: z.object({ installationId: z.uuid() })
    },
    async ({ installationId }) => toolText(await cmsController.inspect(installationId))
  );
  registerTool(
    'cms_theme_apply',
    {
      description:
        'Apply a theme designed for a managed LorzCMS website. industrial = Containerdienst/Bau, protection = Unfallversicherung/Sport. Updates only the selected website appearance, preserving existing content and page URLs.',
      inputSchema: z.object({ installationId: z.uuid(), theme: z.enum(['industrial', 'protection']) })
    },
    async ({ installationId, theme }) => toolText(await cmsController.applyTheme(installationId, theme))
  );
  registerTool(
    'cms_media_import',
    {
      description:
        'Import public HTTPS images (JPG, PNG, WebP, max. 10 MB each, up to 30) into the media library of a managed LorzCMS website. SiteOps downloads and checks every file first, then the CMS rotates, resizes and strips metadata. Returns /media/... URLs for image fields. Only on explicit user request and for images the customer may use.',
      inputSchema: z.object({
        installationId: z.uuid(),
        items: z
          .array(z.object({ url: z.string(), name: z.string() }))
          .min(1)
          .max(30)
          .describe('Image source URL and file name shown in the media library')
      })
    },
    async ({ installationId, items }) => toolText(await cmsController.importMedia(installationId, items))
  );
  registerTool(
    'cms_content_fields',
    {
      description:
        'Update fields of one published page of a managed LorzCMS website, addressed by its path. Fields are validated against the project schema (rows fields are replaced as a whole). Creates a database backup and a content revision first. Only on explicit user request.',
      inputSchema: z.object({
        installationId: z.uuid(),
        path: z.string().describe('Published page path, e.g. / or /galerie/'),
        fields: z.record(z.string(), z.unknown()).describe('Field values keyed by field name')
      })
    },
    async ({ installationId, path, fields }) =>
      toolText(await cmsController.updateContentFields(installationId, path, fields))
  );
  registerTool(
    'cms_admin_recovery',
    {
      description:
        'Den persönlichen Einstieg zur Wiederherstellung eines CMS-Administrators abrufen. Setzt kein Passwort zurück. Neue Zugangsdaten werden ausschließlich im geschützten Dashboard angezeigt.',
      inputSchema: z.object({ installationId: z.uuid() }),
      _siteops: { module: 'cms', access: 'read', approval: false, ui: '/lorzcms', service: 'cms.adminRecoveryEntry' }
    },
    async ({ installationId }) => {
      const exists = (await cmsController.overview()).installations.some(
        installation => installation.id === installationId
      );
      if (!exists) throw Object.assign(new Error('Installation not found'), { statusCode: 404 });
      return toolText({
        installation_id: installationId,
        status: 'personal_action_required',
        url: oauthBase() + '/lorzcms/installations/' + installationId,
        message:
          'Öffne die Installation in LorzCMS und wähle Admin-Zugang wiederherstellen. Die Website wurde durch diesen Aufruf nicht verändert.'
      });
    }
  );
}
