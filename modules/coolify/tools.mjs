import * as z from 'zod/v4';
import { coolifyCommandRunSchema, coolifyLogsSchema, coolifyRestartSchema } from '../../lib/coolify-exec.mjs';
import { coolifyProjectCreateSchema, coolifyGitApplicationSchema } from '../../lib/coolify-git.mjs';
import { coolifySupabaseSchema } from '../../lib/coolify.mjs';
import { coolifyService, coolifyDeployer } from '../core/services.mjs';
import { toolText } from '../mcp/context.mjs';

export function registerCoolifyTools(registerTool) {
  registerTool(
    'coolify_connections',
    {
      description:
        'List saved Coolify connections (token never returned). API URL and token must be saved once through SiteOps /coolify dashboard, not pasted into ChatGPT.',
      inputSchema: z.object({})
    },
    async () => toolText(await coolifyService.listConnections())
  );
  registerTool(
    'coolify_connection_info',
    {
      description:
        'Read connected Coolify projects and server choices, verify existing credentials. No resource creation or secret disclosure.',
      inputSchema: z.object({ connectionId: z.uuid() })
    },
    async ({ connectionId }) => toolText(await coolifyService.connectionInfo(connectionId))
  );
  registerTool(
    'coolify_services_list',
    {
      description:
        'List existing Coolify services, including manually created Supabase stacks not managed by SiteOps. Read-only; returns IDs, names, types, timestamps only, never secrets or Docker Compose.',
      inputSchema: z.object({ connectionId: z.uuid() })
    },
    async ({ connectionId }) => toolText(await coolifyService.remoteServices(connectionId))
  );
  registerTool(
    'coolify_service_info',
    {
      description:
        'Read metadata of one existing Coolify service by its UUID, including manually created Supabase stacks. Read-only; no secrets or Docker Compose.',
      inputSchema: z.object({ connectionId: z.uuid(), serviceUuid: z.string().regex(/^[a-zA-Z0-9_-]{4,191}$/) })
    },
    async ({ connectionId, serviceUuid }) => toolText(await coolifyService.remoteServiceInfo(connectionId, serviceUuid))
  );
  registerTool(
    'coolify_projects_list',
    {
      description: 'List existing projects in one connected Coolify account. Read-only, no secrets.',
      inputSchema: z.object({ connectionId: z.uuid() })
    },
    async ({ connectionId }) => toolText(await coolifyService.projects(connectionId))
  );
  registerTool(
    'coolify_project_create',
    {
      description:
        'Create a regular Coolify project using a unique projectKey. Idempotent: same key reuses only a SiteOps-owned project. Real remote write; call ONLY on explicit project creation intent. Does not deploy an application.',
      inputSchema: coolifyProjectCreateSchema
    },
    async input => toolText(await coolifyService.createProject(input))
  );
  registerTool(
    'coolify_sources_list',
    {
      description:
        'List Git sources already connected in Coolify (GitHub Apps and deploy keys) with UUID, name and type, to choose sourceType and sourceUuid for coolify_app_create with a private repository. Read-only; never returns key material or secrets.',
      inputSchema: z.object({ connectionId: z.uuid() })
    },
    async ({ connectionId }) => toolText(await coolifyService.sources(connectionId))
  );
  registerTool(
    'coolify_apps_list',
    {
      description:
        'Read existing Git applications of a saved Coolify connection, including manually created apps. Returns only safe fields; never environment secrets.',
      inputSchema: z.object({ connectionId: z.uuid() })
    },
    async ({ connectionId }) => toolText(await coolifyService.applications(connectionId))
  );
  registerTool(
    'coolify_app_info',
    {
      description: 'Read one Coolify application by UUID. Only safe application metadata is returned.',
      inputSchema: z.object({ connectionId: z.uuid(), applicationUuid: z.string().regex(/^[a-zA-Z0-9_-]{4,191}$/) })
    },
    async ({ connectionId, applicationUuid }) =>
      toolText(await coolifyService.applicationInfo(connectionId, applicationUuid))
  );
  registerTool(
    'coolify_app_create',
    {
      description:
        'Create a Git-based Coolify app inside an existing Coolify project. Supports public HTTPS Git, pre-configured private deploy-key UUID or private GitHub App UUID, branch, build pack, server, domain, docker compose file path (dockerComposeLocation), per-service compose domains (dockerComposeDomains, e.g. service app with https://host:8080) and environment variables (set before any deployment; values are sent only to Coolify, never stored or returned) and optional immediate deployment. AppKey prevents duplicate creation and rejects conflicting configuration. Requires explicit request to create the app; deployNow only when the user explicitly requests deployment. Never creates credentials or alters existing apps.',
      inputSchema: coolifyGitApplicationSchema
    },
    async input => toolText(await coolifyService.createApplication(input))
  );
  registerTool(
    'coolify_command_list',
    {
      description:
        'List the allowlisted commands of one Coolify application (key, label, fixed command, container, whether extra arguments are allowed). Read-only. The allowlist can only be changed by an administrator in the SiteOps dashboard, never through this tool.',
      inputSchema: z.object({ connectionId: z.uuid(), applicationUuid: z.string().regex(/^[a-zA-Z0-9_-]{4,191}$/) })
    },
    async input => toolText(await coolifyService.listCommands(input))
  );
  registerTool(
    'coolify_command_run',
    {
      description:
        'Run one allowlisted command in a Coolify application through a Coolify scheduled task (no shell, no free input). Takes the commandKey from coolify_command_list and optional plain arguments if the entry allows them (letters, digits and _ . : = @ / + - only). Real execution inside the app container; call ONLY when the user explicitly asks to run that command. Returns status and output, or status running if Coolify has not answered yet.',
      inputSchema: coolifyCommandRunSchema
    },
    async input => toolText(await coolifyService.runCommand(input))
  );
  registerTool(
    'coolify_app_logs',
    {
      description:
        'Read the last lines (1-500, default 100) of an application log from Coolify, optionally for one compose service. Read-only; output is capped and Bearer tokens are redacted.',
      inputSchema: coolifyLogsSchema
    },
    async input =>
      toolText(
        await coolifyDeployer.maskApplicationLogs(
          input.connectionId,
          input.applicationUuid,
          await coolifyService.logs(input)
        )
      )
  );
  registerTool(
    'coolify_app_restart',
    {
      description:
        'Restart an existing Coolify application. Creates a real restart job; call ONLY when the user explicitly asks to restart this app.',
      inputSchema: coolifyRestartSchema
    },
    async input => toolText(await coolifyService.restart(input))
  );
  registerTool(
    'coolify_app_deploy',
    {
      description:
        'Start/deploy an existing application in Coolify. Creates a real deployment job; call ONLY when the user explicitly asks to deploy this app.',
      inputSchema: z.object({
        connectionId: z.uuid(),
        applicationUuid: z.string().regex(/^[a-zA-Z0-9_-]{4,191}$/)
      })
    },
    async input => toolText(await coolifyService.deployApplication(input))
  );
  registerTool(
    'coolify_supabase_list',
    {
      description:
        'List stored dedicated self-hosted Supabase deployments per SiteOps project and their rollout states.',
      inputSchema: z.object({})
    },
    async () => toolText(await coolifyService.instances())
  );
  registerTool(
    'coolify_supabase_create',
    {
      description:
        'Provision one dedicated Supabase one-click service on the saved Coolify installation for a project. Creates a separate Coolify project by default; optionally use a specified existing Coolify project, server and SiteOps customerProjectId. The projectKey must be stable and unique; repeated requests with the same key never create another service. This is an actual paid-resource deployment: use ONLY when the user explicitly asks to create a Supabase instance for a project.',
      inputSchema: coolifySupabaseSchema
    },
    async input => toolText(await coolifyService.enqueue(input))
  );
  registerTool(
    'coolify_supabase_status',
    {
      description:
        'Get persisted Supabase deployment status and remote Coolify service metadata without secrets. deployment_requested does not prove a healthy Supabase API.',
      inputSchema: z.object({ id: z.uuid() })
    },
    async ({ id }) => toolText(await coolifyService.status(id))
  );
  registerTool(
    'coolify_supabase_retry',
    {
      description:
        'Resume an interrupted Coolify Supabase provisioning job. Reconciles existing project and service before a new remote create request; never deletes existing resources.',
      inputSchema: z.object({ id: z.uuid() })
    },
    async ({ id }) => toolText(await coolifyService.retry(id))
  );
}
