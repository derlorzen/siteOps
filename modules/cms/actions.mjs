import * as z from 'zod/v4';
import { LOCAL, PREPARE, READ } from '../../lib/capability-registry.mjs';
import { cmsInstallRequestSchema, cmsScheduleSchema } from '../../lib/lorzcms.mjs';
import { websiteCreateSchema } from '../../lib/website-factory.mjs';
import { cmsController, websiteFactory } from '../core/services.mjs';

// Each entry is the MCP tool and the /api route of one function, see lib/actions.mjs.
export const cmsActions = [
  {
    tool: 'cms_overview',
    description: 'LorzCMS releases, connected installations and persisted update jobs. Never returns credentials.',
    input: z.object({}),
    policy: READ,
    route: 'GET /api/lorzcms/overview',
    run: () => cmsController.overview()
  },
  {
    tool: 'cms_release_bundled',
    description: 'Publish the bundled LorzCMS core as an immutable release. Does not deploy websites.',
    input: z.object({}),
    route: 'POST /api/lorzcms/releases/bundled',
    run: () => cmsController.publishBundled()
  },
  {
    tool: 'cms_install',
    description:
      'Create a managed website and queue CMS installation into an empty hosting directory. Use projectPackageId from cms_project_finish to deploy an existing complete project including binary media and imported content. Requires the domain document root to be its public subdirectory.',
    input: cmsInstallRequestSchema,
    route: 'POST /api/lorzcms/installations',
    request: req => req.body,
    status: 202,
    run: input => cmsController.create(input)
  },
  {
    tool: 'cms_attach',
    description:
      'Queue enrollment of an existing LorzCMS with a stored FTP/SFTP connection; preserve project, data and original core.',
    input: z.object({ site: z.string(), baseUrl: z.string().url(), publicRootReady: z.literal(true) }),
    route: 'POST /api/lorzcms/installations/attach',
    request: req => req.body,
    status: 202,
    run: input => cmsController.attach(input)
  },
  {
    tool: 'cms_update_schedule',
    description: 'Queue a selected release for selected CMS installations, now or at an explicit ISO timestamp.',
    input: cmsScheduleSchema,
    route: 'POST /api/lorzcms/updates',
    request: req => req.body,
    status: 202,
    run: input => cmsController.schedule(input)
  },
  {
    tool: 'cms_inspect',
    description:
      'Check the connected CMS version and website health, and reconcile its recorded state. Does not deploy code.',
    input: z.object({ installationId: z.uuid() }),
    policy: READ,
    route: 'POST /api/lorzcms/installations/:id/inspect',
    request: req => ({ installationId: z.uuid().parse(req.params.id) }),
    run: ({ installationId }) => cmsController.inspect(installationId)
  },
  {
    tool: 'cms_rollback',
    description: 'Queue code rollback of a completed CMS update. Does not restore or overwrite editorial data.',
    input: z.object({ jobId: z.string().uuid(), runAt: z.iso.datetime({ offset: true }).optional() }),
    route: 'POST /api/lorzcms/jobs/:id/rollback',
    request: req => ({
      jobId: z.uuid().parse(req.params.id),
      runAt: z.iso.datetime({ offset: true }).optional().parse(req.body?.runAt)
    }),
    run: ({ jobId, runAt }) => cmsController.rollback(jobId, runAt)
  },
  {
    tool: 'cms_job_cancel',
    description: 'Cancel a queued CMS job and erase its installation secrets.',
    input: z.object({ jobId: z.string().uuid() }),
    policy: LOCAL,
    route: 'POST /api/lorzcms/jobs/:id/cancel',
    request: req => ({ jobId: z.uuid().parse(req.params.id) }),
    run: ({ jobId }) => cmsController.cancel(jobId)
  },
  {
    tool: 'cms_job_retry',
    description: 'Retry an interrupted CMS job with its original idempotency key.',
    input: z.object({ jobId: z.string().uuid() }),
    route: 'POST /api/lorzcms/jobs/:id/retry',
    request: req => ({ jobId: z.uuid().parse(req.params.id) }),
    run: ({ jobId }) => cmsController.retry(jobId)
  },
  {
    tool: 'website_create_plan',
    description:
      'Plan a LorzCMS website from a target ALL-INKL subdomain. For company websites use preset=business with companyName and location. For a request about Unfallversicherung, statutory accident coverage and four sports landing pages choose preset=accident-insurance (companyName/location optional): generates a German legal explainer and the four sports with the most ERGO-reported 2025 claims (Fußball, Skisport, Radfahren, Handball), explicitly not a per-athlete risk ranking. Read-only, no provisioning; never invent business facts.',
    input: websiteCreateSchema,
    policy: PREPARE,
    route: 'POST /api/website-factory/plan',
    request: req => req.body,
    run: input => websiteFactory.plan(input)
  },
  {
    tool: 'website_create',
    description:
      'Create a website from one request: preset=business needs companyName and location, or preset=accident-insurance needs only baseUrl (e.g. https://unfall.lorzen.de) and generates an evidence-based accident insurance explainer, statutory vs private comparison and four sport-specific landing pages for Fußball, Skisport, Radfahren and Handball. Auto-select matching ALL-INKL account, prepare isolated webroot, deploy bundled LorzCMS, responsive pages, navigation and SEO via queued install. These are ranked by reported ERGO 2025 claim frequency, not exposure-adjusted injury risk. No indexing until legal/editorial review; SSL may need separate activation. Returns one-time generated admin password. Call only if explicitly asked to create a website; otherwise use website_create_plan.',
    input: websiteCreateSchema.omit({ previewOnly: true }),
    route: 'POST /api/website-factory/create',
    request: req => req.body,
    run: input => websiteFactory.create(input)
  },
  {
    tool: 'website_create_status',
    description:
      'Check the persisted creation state and latest CMS installation job for a website created using website_create. Never returns passwords.',
    input: z.object({ installationId: z.uuid() }),
    policy: READ,
    route: 'GET /api/website-factory/:installationId',
    request: req => req.params,
    run: ({ installationId }) => websiteFactory.status(installationId)
  }
];
