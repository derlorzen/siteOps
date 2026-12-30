import * as z from 'zod/v4';
import { deletionPlanSchema, deletionConfirmSchema } from '../../lib/site-deletion.mjs';
import { websiteProvisionSchema } from '../../lib/site-provisioning.mjs';
import { siteCreateSchema } from '../../lib/site-registration.mjs';
import { websiteToolResult } from '../../lib/website-tool-result.mjs';
import { siteDeletion } from '../core/services.mjs';
import { toolText } from '../mcp/context.mjs';
import { createPreview, applyPreview, applyStatus, listHistory, changeDiff, rollbackPreview } from './changes.mjs';
import { testStoredConnection, updateSiteConnection } from './connections.mjs';
import { listRemote, findFiles, searchText, readRemoteText } from './files.mjs';
import { buildFixPrompt } from './fix-prompt.mjs';
import {
  publicSite,
  createSite,
  listSites,
  provisionWebsite,
  getSite,
  siteOverview,
  updateSite,
  deploymentInfo
} from './sites.mjs';

export function registerWebsiteTools(registerTool) {
  registerTool(
    'site_register',
    {
      description:
        'Eine vorhandene Website als verwaltete Website registrieren. Verwendet dieselbe Konfigurationsprüfung und denselben Service wie das Dashboard. Zugangsdaten werden verschlüsselt gespeichert und nie zurückgegeben. Erst Vorschau vorbereiten und freigeben; anschließend site_connection_test und site_status prüfen.',
      inputSchema: z.object({ configuration: siteCreateSchema }),
      _siteops: { module: 'websites', service: 'sites.createSite', ui: '/setup', access: 'write', approval: true }
    },
    async ({ configuration }) => toolText(publicSite(await createSite(configuration)))
  );
  registerTool(
    'sites_list',
    {
      description: 'List managed websites with deployment and monitor mode. Never returns credentials.',
      inputSchema: z.object({})
    },
    async () =>
      toolText(
        (await listSites()).map(x => ({
          id: x.id,
          slug: x.slug,
          name: x.name,
          domain: x.domain,
          site_type: x.site_type,
          deployment_mode: x.deployment_mode,
          protocol: x.deployment_mode !== 'webspace' ? null : x.protocol,
          monitor_enabled: Boolean(x.monitor_enabled),
          backup_enabled: Boolean(x.backup_enabled)
        }))
      )
  );
  registerTool(
    'site_provision',
    {
      description:
        'Create a SiteOps website with an existing FTP/SFTP connection, recursively create its dedicated empty server directory, and register the website. Never overwrites existing content. Use change_preview/change_apply to upload files afterwards; hosting domain document root must be configured separately.',
      inputSchema: websiteProvisionSchema
    },
    async input => toolText(await provisionWebsite(input))
  );
  registerTool(
    'site_get',
    {
      description:
        'Get redacted SiteOps configuration for one website. Secrets are represented only as configured/not configured.',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => toolText(publicSite(await getSite(site)))
  );
  registerTool(
    'site_overview',
    {
      description:
        'Get the main operational picture for a website in one call: redacted config, deployment, latest monitor state, open incidents and backup state.',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => toolText(await siteOverview(site))
  );
  registerTool(
    'site_delete_preview',
    {
      description:
        'Prepare website deletion. ALWAYS ask the user whether to delete only the SiteOps entry or also the FTP folder and/or ALL-INKL domain. Explicit scope required. Present returned targets and obtain user confirmation before calling site_delete_confirm. No deletion occurs here.',
      inputSchema: deletionPlanSchema,
      annotations: { readOnlyHint: true }
    },
    async input => toolText(await siteDeletion.preview(input))
  );
  registerTool(
    'site_delete_confirm',
    {
      description:
        'Execute a single-use deletion preview ONLY after the user explicitly confirmed its exact scope and targets. confirmation must equal the website slug. Token expires after 10 minutes. External deletions are irreversible; partial failure is reported.',
      inputSchema: deletionConfirmSchema,
      annotations: { destructiveHint: true, idempotentHint: false }
    },
    async input => toolText(await siteDeletion.confirm(input))
  );
  registerTool(
    'site_update',
    {
      description: 'Update non-secret site operations settings. Does not alter connection credentials.',
      inputSchema: z.object({
        site: z.string(),
        name: z.string().min(1).optional(),
        domain: z.string().min(1).optional(),
        enabled: z.boolean().optional(),
        backup_enabled: z.boolean().optional(),
        backup_interval_seconds: z.number().int().min(900).max(2592000).optional(),
        backup_max_files: z.number().int().min(100).max(200000).optional(),
        monitor_enabled: z.boolean().optional(),
        monitor_url: z.string().url().optional(),
        monitor_interval_seconds: z.number().int().min(30).max(86400).optional(),
        monitor_expected_status: z.number().int().min(100).max(599).optional(),
        monitor_content: z.string().nullable().optional(),
        monitor_expected_title: z.string().nullable().optional(),
        monitor_check_dns: z.boolean().optional(),
        monitor_check_wordpress: z.boolean().optional(),
        monitor_timeout_ms: z.number().int().min(1000).max(60000).optional(),
        monitor_failure_threshold: z.number().int().min(1).max(20).optional(),
        alert_repeat_minutes: z.number().int().min(1).max(1440).optional(),
        response_warn_ms: z.number().int().min(1).max(60000).nullable().optional(),
        ssl_warn_days: z.number().int().min(1).max(365).optional(),
        exclude_patterns: z.array(z.string()).optional()
      })
    },
    async args => {
      const { site, ...changes } = args;
      return toolText(publicSite(await updateSite(site, changes)));
    }
  );
  registerTool(
    'site_connection_test',
    {
      description: 'Test the currently stored webspace or Git deployment connection without changing configuration.',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => toolText(await testStoredConnection(await getSite(site)))
  );
  registerTool(
    'site_connection_update',
    {
      description:
        'Test and then save connection/deployment settings. Blank secret fields preserve existing secrets. Secrets are never returned.',
      inputSchema: z.object({
        site: z.string(),
        deploymentMode: z.enum(['webspace', 'hostinger_git']),
        protocol: z.enum(['sftp', 'ftps', 'ftp']).optional(),
        host: z.string().optional(),
        port: z.number().int().min(1).max(65535).optional(),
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
      })
    },
    async args => {
      const { site, ...changes } = args;
      return toolText(publicSite(await updateSiteConnection(site, changes)));
    }
  );
  registerTool(
    'deployment_info',
    {
      description: 'Show current deployment mode and source state, including Git branch HEAD when available.',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => toolText(await deploymentInfo(site))
  );
  registerTool(
    'files_list',
    {
      description:
        'List files/directories in the current source of truth. For Hostinger Git sites this is the source repository; otherwise the live webspace.',
      inputSchema: z.object({ site: z.string(), path: z.string().default('') })
    },
    async ({ site, path }) => toolText(await listRemote(site, path))
  );
  registerTool(
    'files_find',
    {
      description: 'Recursively find files/directories by path/name substring, bounded by a result limit.',
      inputSchema: z.object({
        site: z.string(),
        query: z.string().min(1),
        limit: z.number().int().min(1).max(200).default(100)
      })
    },
    async ({ site, query, limit }) => toolText(await findFiles(site, query, limit))
  );
  registerTool(
    'text_search',
    {
      description:
        'Search bounded text file contents in the current source of truth. Binary and large files are skipped.',
      inputSchema: z.object({
        site: z.string(),
        query: z.string().min(1),
        max_files: z.number().int().min(1).max(200).default(50),
        max_bytes: z.number().int().min(1024).max(2097152).default(524288)
      })
    },
    async ({ site, query, max_files, max_bytes }) =>
      toolText(await searchText(site, query, { maxFiles: max_files, maxBytes: max_bytes }))
  );
  registerTool(
    'file_read',
    {
      description: 'Read a text file from the current source of truth.',
      inputSchema: z.object({ site: z.string(), path: z.string() })
    },
    async ({ site, path }) => toolText(await readRemoteText(site, path))
  );
  registerTool(
    'change_preview',
    {
      description: 'Prepare safe file changes. content=null deletes. No production/source write yet.',
      inputSchema: z.object({
        site: z.string(),
        description: z.string().min(3),
        files: z.array(z.object({ path: z.string(), content: z.string().nullable() })).min(1)
      })
    },
    async ({ site, description, files }) => toolText(await createPreview(site, files, description))
  );
  registerTool(
    'change_apply',
    {
      description:
        'Apply an approved preview with pre/post snapshots and health check. Git-deployed sites commit to their deployment branch. Runs as a durable background job: answers within ~20 s with the result or status "applying"; then poll change_status. Calling change_apply again for the same preview is safe (never runs twice, resumes an interrupted apply).',
      inputSchema: z.object({ preview_id: z.string().uuid() })
    },
    async ({ preview_id }) => websiteToolResult('change_apply', () => applyPreview(preview_id))
  );
  registerTool(
    'change_status',
    {
      description:
        'State of a change_apply job: pending, applying (with stage), applied (with changeId/commits) or failed (with error, retryable). Resumes an apply whose process was interrupted.',
      inputSchema: z.object({ preview_id: z.string().uuid() })
    },
    async ({ preview_id }) => websiteToolResult('change_status', () => applyStatus(preview_id))
  );
  registerTool(
    'history_list',
    {
      description: 'List recent recorded changes.',
      inputSchema: z.object({ site: z.string(), limit: z.number().int().min(1).max(100).default(30) })
    },
    async ({ site, limit }) => toolText(await listHistory(site, limit))
  );
  registerTool(
    'history_diff',
    {
      description: 'Get Git diff for a recorded SiteOps change.',
      inputSchema: z.object({ change_id: z.string().uuid() })
    },
    async ({ change_id }) => toolText(await changeDiff(change_id))
  );
  registerTool(
    'rollback_preview',
    {
      description: 'Prepare rollback of a recorded change; does not write until change_apply.',
      inputSchema: z.object({ change_id: z.string().uuid() })
    },
    async ({ change_id }) => toolText(await rollbackPreview(change_id))
  );
  registerTool(
    'fix_prompt',
    {
      description:
        'Generate a ready-to-copy repair prompt for ChatGPT/Claude from a SiteOps finding. The prompt instructs the agent to diagnose with MCP and create a preview without applying it.',
      inputSchema: z.object({
        kind: z.enum(['seo_page', 'seo_site', 'incident', 'synthetic', 'monitor', 'backup']),
        site: z.string().optional(),
        id: z.union([z.string(), z.number()]).optional(),
        issue_code: z.string().optional()
      })
    },
    async ({ kind, site, id, issue_code }) => toolText(await buildFixPrompt({ kind, site, id, issueCode: issue_code }))
  );
}
