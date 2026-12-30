import * as z from 'zod/v4';
import { toolText } from '../mcp/context.mjs';
import { listIncidents, getIncident } from './incidents.mjs';
import { processMonitor, checkSiteNow, listMonitorChecks } from './monitor.mjs';
import { getSite } from '../websites/sites.mjs';

export function registerMonitoringTools(registerTool) {
  registerTool(
    'monitor_check_run',
    {
      description:
        'Eine echte Monitoringprüfung protokollieren und konfigurierte Vorfalls- und Alarmierungsregeln anwenden. Kann Benachrichtigungen auslösen; persönliche Freigabe erforderlich. Für einen reinen Erreichbarkeitstest ohne Protokollierung site_status verwenden.',
      inputSchema: z.object({ site: z.string().min(1).max(255) }),
      _siteops: {
        module: 'websites',
        service: 'monitoring.processMonitor',
        ui: '/websites',
        access: 'write',
        approval: true
      }
    },
    async ({ site }) => toolText(await processMonitor(await getSite(site)))
  );
  registerTool(
    'site_status',
    {
      description:
        'Run an immediate detailed health check including HTTP, redirects, DNS, SSL, title/content and optional WordPress REST check.',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => toolText(await checkSiteNow(await getSite(site)))
  );
  registerTool(
    'monitor_history',
    {
      description: 'List recent monitoring checks with detailed check results.',
      inputSchema: z.object({ site: z.string(), limit: z.number().int().min(1).max(200).default(50) })
    },
    async ({ site, limit }) => toolText(await listMonitorChecks(site, limit))
  );
  registerTool(
    'incidents_list',
    {
      description: 'List recent incidents for a website.',
      inputSchema: z.object({ site: z.string(), limit: z.number().int().min(1).max(100).default(30) })
    },
    async ({ site, limit }) => toolText(await listIncidents(site, limit))
  );
  registerTool(
    'incident_get',
    {
      description:
        'Get an incident, its latest diagnosis and 50 events newest first. Pass next_offset as offset to read older events.',
      inputSchema: z.object({ incident_id: z.string().uuid(), offset: z.number().int().nonnegative().optional() })
    },
    async ({ incident_id, offset }) => toolText(await getIncident(incident_id, { offset }))
  );
}
