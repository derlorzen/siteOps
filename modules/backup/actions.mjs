import * as z from 'zod/v4';
import { READ } from '../../lib/capability-registry.mjs';
import { backupJobs } from '../core/services.mjs';
import { backupStatus } from './backups.mjs';

// Each entry is the MCP tool and the /api route of one function, see lib/actions.mjs.
export const backupActions = [
  {
    tool: 'backup_job_get',
    description:
      'Tatsächlichen Zustand und Ergebnis einer Sicherung über ihre Job-ID nach einer Unterbrechung abrufen. Bei fehlendem Server-Heartbeat bleibt der Zustand unbekannt; vor Wiederholung den Sicherungsverlauf prüfen.',
    input: z.object({ job_id: z.uuid() }),
    policy: { module: 'websites', service: 'backups.get', ui: '/websites', access: 'read', approval: false },
    route: 'GET /api/backup-jobs/:id',
    request: req => ({ job_id: req.params.id }),
    run: ({ job_id }) => backupJobs.get(job_id)
  },
  {
    tool: 'backup_status',
    description: 'Get scheduled backup state and the latest backup.',
    input: z.object({ site: z.string() }),
    policy: READ,
    route: 'GET /api/sites/:site/backup-status',
    request: req => req.params,
    run: ({ site }) => backupStatus(site)
  }
];
