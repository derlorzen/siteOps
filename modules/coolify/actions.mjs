import * as z from 'zod/v4';
import { READ } from '../../lib/capability-registry.mjs';
import { coolifyCommandRunSchema, coolifyRestartSchema } from '../../lib/coolify-exec.mjs';
import { coolifyGitApplicationSchema, coolifyProjectCreateSchema } from '../../lib/coolify-git.mjs';
import { coolifySupabaseSchema } from '../../lib/coolify.mjs';
import { coolifyService } from '../core/services.mjs';

// Each entry is the MCP tool and the /api route of one function, see lib/actions.mjs.
export const coolifyActions = [
  {
    tool: 'coolify_connections',
    description:
      'List saved Coolify connections (token never returned). API URL and token must be saved once through SiteOps /coolify dashboard, not pasted into ChatGPT.',
    input: z.object({}),
    policy: READ,
    route: 'GET /api/coolify/connections',
    run: () => coolifyService.listConnections()
  },
  {
    tool: 'coolify_connection_info',
    description:
      'Read connected Coolify projects and server choices, verify existing credentials. No resource creation or secret disclosure.',
    input: z.object({ connectionId: z.uuid() }),
    policy: READ,
    route: 'GET /api/coolify/connections/:id/info',
    request: req => ({ connectionId: req.params.id }),
    run: ({ connectionId }) => coolifyService.connectionInfo(connectionId)
  },
  {
    tool: 'coolify_services_list',
    description:
      'List existing Coolify services, including manually created Supabase stacks not managed by SiteOps. Read-only; returns IDs, names, types, timestamps only, never secrets or Docker Compose.',
    input: z.object({ connectionId: z.uuid() }),
    policy: READ,
    route: 'GET /api/coolify/connections/:id/services',
    request: req => ({ connectionId: req.params.id }),
    run: ({ connectionId }) => coolifyService.remoteServices(connectionId)
  },
  {
    tool: 'coolify_service_info',
    description:
      'Read metadata of one existing Coolify service by its UUID, including manually created Supabase stacks. Read-only; no secrets or Docker Compose.',
    input: z.object({ connectionId: z.uuid(), serviceUuid: z.string().regex(/^[a-zA-Z0-9_-]{4,191}$/) }),
    policy: READ,
    route: 'GET /api/coolify/connections/:id/services/:uuid',
    request: req => ({ connectionId: req.params.id, serviceUuid: req.params.uuid }),
    run: ({ connectionId, serviceUuid }) => coolifyService.remoteServiceInfo(connectionId, serviceUuid)
  },
  {
    tool: 'coolify_projects_list',
    description: 'List existing projects in one connected Coolify account. Read-only, no secrets.',
    input: z.object({ connectionId: z.uuid() }),
    policy: READ,
    route: 'GET /api/coolify/connections/:id/projects',
    request: req => ({ connectionId: req.params.id }),
    run: ({ connectionId }) => coolifyService.projects(connectionId)
  },
  {
    tool: 'coolify_sources_list',
    description:
      'List Git sources already connected in Coolify (GitHub Apps and deploy keys) with UUID, name and type, to choose sourceType and sourceUuid for coolify_app_create with a private repository. Read-only; never returns key material or secrets.',
    input: z.object({ connectionId: z.uuid() }),
    policy: READ,
    route: 'GET /api/coolify/connections/:id/sources',
    request: req => ({ connectionId: req.params.id }),
    run: ({ connectionId }) => coolifyService.sources(connectionId)
  },
  {
    tool: 'coolify_project_create',
    description:
      'Create a regular Coolify project using a unique projectKey. Idempotent: same key reuses only a SiteOps-owned project. Real remote write; call ONLY on explicit project creation intent. Does not deploy an application.',
    input: coolifyProjectCreateSchema,
    route: 'POST /api/coolify/projects',
    request: req => req.body,
    run: input => coolifyService.createProject(input)
  },
  {
    tool: 'coolify_apps_list',
    description:
      'Read existing Git applications of a saved Coolify connection, including manually created apps. Returns only safe fields; never environment secrets.',
    input: z.object({ connectionId: z.uuid() }),
    policy: READ,
    route: 'GET /api/coolify/connections/:id/applications',
    request: req => ({ connectionId: req.params.id }),
    run: ({ connectionId }) => coolifyService.applications(connectionId)
  },
  {
    tool: 'coolify_app_info',
    description: 'Read one Coolify application by UUID. Only safe application metadata is returned.',
    input: z.object({ connectionId: z.uuid(), applicationUuid: z.string().regex(/^[a-zA-Z0-9_-]{4,191}$/) }),
    policy: READ,
    route: 'GET /api/coolify/connections/:id/applications/:uuid',
    request: req => ({ connectionId: req.params.id, applicationUuid: req.params.uuid }),
    run: ({ connectionId, applicationUuid }) => coolifyService.applicationInfo(connectionId, applicationUuid)
  },
  {
    tool: 'coolify_app_create',
    description:
      'Create a Git-based Coolify app inside an existing Coolify project. Supports public HTTPS Git, pre-configured private deploy-key UUID or private GitHub App UUID, branch, build pack, server, domain, docker compose file path (dockerComposeLocation), per-service compose domains (dockerComposeDomains, e.g. service app with https://host:8080) and environment variables (set before any deployment; values are sent only to Coolify, never stored or returned) and optional immediate deployment. AppKey prevents duplicate creation and rejects conflicting configuration. Requires explicit request to create the app; deployNow only when the user explicitly requests deployment. Never creates credentials or alters existing apps.',
    input: coolifyGitApplicationSchema,
    route: 'POST /api/coolify/applications',
    request: req => req.body,
    run: input => coolifyService.createApplication(input)
  },
  {
    tool: 'coolify_app_deploy',
    description:
      'Start/deploy an existing application in Coolify. Creates a real deployment job; call ONLY when the user explicitly asks to deploy this app.',
    input: z.object({
      connectionId: z.uuid(),
      applicationUuid: z.string().regex(/^[a-zA-Z0-9_-]{4,191}$/)
    }),
    route: 'POST /api/coolify/applications/:uuid/deploy',
    request: req => ({ connectionId: req.body?.connectionId, applicationUuid: req.params.uuid }),
    run: input => coolifyService.deployApplication(input)
  },
  {
    tool: 'coolify_command_list',
    description:
      'List the allowlisted commands of one Coolify application (key, label, fixed command, container, whether extra arguments are allowed). Read-only. The allowlist can only be changed by an administrator in the SiteOps dashboard, never through this tool.',
    input: z.object({ connectionId: z.uuid(), applicationUuid: z.string().regex(/^[a-zA-Z0-9_-]{4,191}$/) }),
    policy: READ,
    route: 'GET /api/coolify/connections/:id/commands',
    request: req => ({ connectionId: req.params.id, applicationUuid: req.query?.applicationUuid }),
    run: input => coolifyService.listCommands(input)
  },
  {
    tool: 'coolify_command_run',
    description:
      'Run one allowlisted command in a Coolify application through a Coolify scheduled task (no shell, no free input). Takes the commandKey from coolify_command_list and optional plain arguments if the entry allows them (letters, digits and _ . : = @ / + - only). Real execution inside the app container; call ONLY when the user explicitly asks to run that command. Returns status and output, or status running if Coolify has not answered yet.',
    input: coolifyCommandRunSchema,
    route: 'POST /api/coolify/commands/run',
    request: req => req.body,
    run: input => coolifyService.runCommand(input)
  },
  {
    tool: 'coolify_app_restart',
    description:
      'Restart an existing Coolify application. Creates a real restart job; call ONLY when the user explicitly asks to restart this app.',
    input: coolifyRestartSchema,
    route: 'POST /api/coolify/applications/:uuid/restart',
    request: req => ({ connectionId: req.body?.connectionId, applicationUuid: req.params.uuid }),
    run: input => coolifyService.restart(input)
  },
  {
    tool: 'coolify_supabase_list',
    description: 'List stored dedicated self-hosted Supabase deployments per SiteOps project and their rollout states.',
    input: z.object({}),
    policy: READ,
    route: 'GET /api/coolify/supabase',
    run: () => coolifyService.instances()
  },
  {
    tool: 'coolify_supabase_create',
    description:
      'Provision one dedicated Supabase one-click service on the saved Coolify installation for a project. Creates a separate Coolify project by default; optionally use a specified existing Coolify project, server and SiteOps customerProjectId. The projectKey must be stable and unique; repeated requests with the same key never create another service. This is an actual paid-resource deployment: use ONLY when the user explicitly asks to create a Supabase instance for a project.',
    input: coolifySupabaseSchema,
    route: 'POST /api/coolify/supabase',
    request: req => req.body,
    status: 202,
    run: input => coolifyService.enqueue(input)
  },
  {
    tool: 'coolify_supabase_status',
    description:
      'Get persisted Supabase deployment status and remote Coolify service metadata without secrets. deployment_requested does not prove a healthy Supabase API.',
    input: z.object({ id: z.uuid() }),
    policy: READ,
    route: 'GET /api/coolify/supabase/:id',
    request: req => req.params,
    run: ({ id }) => coolifyService.status(id)
  },
  {
    tool: 'coolify_supabase_retry',
    description:
      'Resume an interrupted Coolify Supabase provisioning job. Reconciles existing project and service before a new remote create request; never deletes existing resources.',
    input: z.object({ id: z.uuid() }),
    route: 'POST /api/coolify/supabase/:id/retry',
    request: req => req.params,
    run: ({ id }) => coolifyService.retry(id)
  }
];
