import * as z from 'zod/v4';
import { READ } from '../../lib/capability-registry.mjs';
import { getSite } from '../websites/sites.mjs';
import { listIncidents } from './incidents.mjs';
import { checkSiteNow, listMonitorChecks, processMonitor } from './monitor.mjs';

// Each entry is the MCP tool and the /api route of one function, see lib/actions.mjs.
export const monitoringActions = [
  {
    tool: 'site_status',
    description:
      'Run an immediate detailed health check including HTTP, redirects, DNS, SSL, title/content and optional WordPress REST check.',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'POST /api/sites/:site/status',
    request: req => req.params,
    run: async ({ site }) => checkSiteNow(await getSite(site))
  },
  {
    tool: 'monitor_history',
    description: 'List recent monitoring checks with detailed check results.',
    input: z.object({ site: z.string(), limit: z.number().int().min(1).max(200).default(50) }),
    policy: READ,
    route: 'GET /api/sites/:site/monitor-checks',
    request: req => ({ site: req.params.site, limit: Math.min(200, Math.max(1, Number(req.query?.limit || 50))) }),
    run: ({ site, limit }) => listMonitorChecks(site, limit)
  },
  {
    tool: 'incidents_list',
    description: 'List recent incidents for a website.',
    input: z.object({ site: z.string(), limit: z.number().int().min(1).max(100).default(30) }),
    policy: READ,
    route: 'GET /api/sites/:site/incidents',
    request: req => ({ site: req.params.site, limit: Math.min(100, Math.max(1, Number(req.query?.limit || 30))) }),
    run: ({ site, limit }) => listIncidents(site, limit)
  },
  {
    tool: 'monitor_check_run',
    description:
      'Eine echte Monitoringprüfung protokollieren und konfigurierte Vorfalls- und Alarmierungsregeln anwenden. Kann Benachrichtigungen auslösen; persönliche Freigabe erforderlich. Für einen reinen Erreichbarkeitstest ohne Protokollierung site_status verwenden.',
    input: z.object({ site: z.string().min(1).max(255) }),
    policy: {
      module: 'websites',
      service: 'monitoring.processMonitor',
      ui: '/websites',
      access: 'write',
      approval: true
    },
    route: 'POST /api/sites/:site/check',
    request: req => req.params,
    run: async ({ site }) => processMonitor(await getSite(site))
  }
];
