import * as z from 'zod/v4';
import { READ } from '../../lib/capability-registry.mjs';
import { registerActionTools } from '../../lib/actions.mjs';
import { toolText } from '../mcp/context.mjs';
import { monitoringActions } from './actions.mjs';
import { getIncident } from './incidents.mjs';

export function registerMonitoringTools(registerTool) {
  registerActionTools(registerTool, monitoringActions);

  registerTool(
    'incident_get',
    {
      description:
        'Get an incident, its latest diagnosis and 50 events newest first. Pass next_offset as offset to read older events.',
      inputSchema: z.object({ incident_id: z.string().uuid(), offset: z.number().int().nonnegative().optional() }),
      _siteops: READ
    },
    async ({ incident_id, offset }) => toolText(await getIncident(incident_id, { offset }))
  );
}
