import * as z from 'zod/v4';
import { READ } from '../../lib/capability-registry.mjs';
import { auditLogList } from './audit.mjs';
import { publicSettings } from './settings.mjs';

// Each entry is the MCP tool and the /api route of one function, see lib/actions.mjs.
export const settingsActions = [
  {
    tool: 'settings_get',
    description: 'Get redacted global SiteOps settings. Secrets are never returned.',
    input: z.object({}),
    policy: READ,
    route: 'GET /api/settings',
    run: () => publicSettings()
  },
  {
    tool: 'audit_log_list',
    description:
      'Letzte sicherheitsrelevante Aufrufe mit verantwortlichem Benutzer, Client und protokolliertem Ergebnis lesen. Keine Tokens oder Anfrageinhalte.',
    input: z.object({ limit: z.number().int().min(1).max(100).default(40) }),
    policy: { module: 'mcp', service: 'audit.list', ui: '/mcp-info', access: 'read', approval: false },
    route: 'GET /api/audit-log',
    request: req => ({ limit: req.query?.limit }),
    run: ({ limit }) => auditLogList(limit)
  }
];
