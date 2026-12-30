import * as z from 'zod/v4';
import { READ } from '../../lib/capability-registry.mjs';
import { testStoredConnection } from './connections.mjs';
import { deploymentInfo, getSite, publicSite, siteOverview } from './sites.mjs';

// Each entry is the MCP tool and the /api route of one function, see lib/actions.mjs.
export const websitesActions = [
  {
    tool: 'site_get',
    description:
      'Get redacted SiteOps configuration for one website. Secrets are represented only as configured/not configured.',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'GET /api/sites/:site',
    request: req => req.params,
    run: async ({ site }) => publicSite(await getSite(site))
  },
  {
    tool: 'site_overview',
    description:
      'Get the main operational picture for a website in one call: redacted config, deployment, latest monitor state, open incidents and backup state.',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'GET /api/sites/:site/overview',
    request: req => req.params,
    run: ({ site }) => siteOverview(site)
  },
  {
    tool: 'site_connection_test',
    description: 'Test the currently stored webspace or Git deployment connection without changing configuration.',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'POST /api/sites/:site/connection-test',
    request: req => req.params,
    run: async ({ site }) => testStoredConnection(await getSite(site))
  },
  {
    tool: 'deployment_info',
    description: 'Show current deployment mode and source state, including Git branch HEAD when available.',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'GET /api/sites/:site/deployment',
    request: req => req.params,
    run: ({ site }) => deploymentInfo(site)
  }
];
