import * as z from 'zod/v4';
import { LOCAL, READ } from '../../lib/capability-registry.mjs';
import { registerActionTools } from '../../lib/actions.mjs';
import { cmsProjectBeginSchema, cmsProjectFileSchema, cmsProjectIdSchema } from '../../lib/cms-projects.mjs';
import { cmsController } from '../core/services.mjs';
import { toolText } from '../mcp/context.mjs';
import { oauthBase } from '../oauth/metadata.mjs';
import { cmsActions } from './actions.mjs';

export function registerCmsTools(registerTool) {
  registerActionTools(registerTool, cmsActions);

  registerTool(
    'cms_project_begin',
    {
      description:
        'Stage an immutable existing LorzCMS project manifest before installation. No hosting writes. Include project PHP, public assets/media, the seed export and optionally audit/asset-verification.json; exclude core, credentials and local databases. Returns a packageId for per-file transfer.',
      inputSchema: cmsProjectBeginSchema,
      _siteops: LOCAL
    },
    async input => toolText(await cmsController.projects.begin(input))
  );
  registerTool(
    'cms_project_file',
    {
      description:
        'Transfer one declared project file as canonical base64, up to 5 MiB decoded. SHA-256 and size must match the immutable manifest. Idempotent; never writes to hosting or returns file contents.',
      inputSchema: cmsProjectFileSchema,
      _siteops: LOCAL
    },
    async input => toolText(await cmsController.projects.put(input))
  );
  registerTool(
    'cms_project_status',
    {
      description: 'Show project upload progress and missing files without returning project code, media or secrets.',
      inputSchema: cmsProjectIdSchema,
      _siteops: READ
    },
    async ({ packageId }) => toolText(await cmsController.projects.status(packageId))
  );
  registerTool(
    'cms_project_finish',
    {
      description:
        'Verify every staged project file and content seed. Returns preserved routes and record count. A ready package can be passed as projectPackageId to cms_install or cms_install_allinkl. Does not publish by itself.',
      inputSchema: cmsProjectIdSchema,
      _siteops: LOCAL
    },
    async ({ packageId }) => toolText(await cmsController.projects.finish(packageId))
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
