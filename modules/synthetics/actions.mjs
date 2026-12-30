import * as z from 'zod/v4';
import { READ } from '../../lib/capability-registry.mjs';
import { syntheticRunGet, syntheticTestsList } from './tests.mjs';

// Each entry is the MCP tool and the /api route of one function, see lib/actions.mjs.
export const syntheticsActions = [
  {
    tool: 'synthetics_list',
    description:
      'List synthetic browser journeys for a managed website with latest run state. Secrets and screenshot bytes are never returned.',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'GET /api/sites/:site/synthetics',
    request: req => req.params,
    run: ({ site }) => syntheticTestsList(site)
  },
  {
    tool: 'synthetic_run_get',
    description: 'Get one synthetic run result without screenshot bytes.',
    input: z.object({ run_id: z.string().uuid() }),
    policy: READ,
    route: 'GET /api/synthetic-runs/:id',
    request: req => ({ run_id: req.params.id }),
    run: ({ run_id }) => syntheticRunGet(run_id)
  }
];
