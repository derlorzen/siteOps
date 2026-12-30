import * as z from 'zod/v4';
import { backupJobInput } from '../../lib/backup-jobs.mjs';
import { websiteToolResult } from '../../lib/website-tool-result.mjs';
import { fullBackup, backupStatus, listBackups, backupRestorePreview } from './backups.mjs';
import { backupJobs } from '../core/services.mjs';
import { toolText, mcpContext } from '../mcp/context.mjs';
import { getSite } from '../websites/sites.mjs';

export function registerBackupTools(registerTool, { principal }) {
  registerTool(
    'backup_start',
    {
      description:
        'Eine dauerhafte Sicherung im Hintergrund starten. Vorher freigeben. Eine stabile idempotency_key pro beabsichtigter Sicherung verhindert doppelte Aufträge. Gibt einen wartenden/laufenden Auftrag zurück, niemals vorzeitig einen Sicherungserfolg. Danach backup_job_get verwenden.',
      inputSchema: backupJobInput,
      _siteops: { module: 'websites', service: 'backups.start', ui: '/websites', access: 'write', approval: true }
    },
    async input => toolText(await backupJobs.start(input, (principal || mcpContext.getStore())?.subject))
  );
  registerTool(
    'backup_job_get',
    {
      description:
        'Tatsächlichen Zustand und Ergebnis einer Sicherung über ihre Job-ID nach einer Unterbrechung abrufen. Bei fehlendem Server-Heartbeat bleibt der Zustand unbekannt; vor Wiederholung den Sicherungsverlauf prüfen.',
      inputSchema: z.object({ job_id: z.uuid() }),
      _siteops: { module: 'websites', service: 'backups.get', ui: '/websites', access: 'read', approval: false }
    },
    async ({ job_id }) => toolText(await backupJobs.get(job_id))
  );
  registerTool(
    'site_backup',
    {
      description: 'Create a full Git-backed SiteOps snapshot from the current source of truth.',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => websiteToolResult('site_backup', async () => fullBackup(await getSite(site)))
  );
  registerTool(
    'backup_status',
    { description: 'Get scheduled backup state and the latest backup.', inputSchema: z.object({ site: z.string() }) },
    async ({ site }) => toolText(await backupStatus(site))
  );
  registerTool(
    'backups_list',
    {
      description: 'List full backups.',
      inputSchema: z.object({ site: z.string(), limit: z.number().int().min(1).max(100).default(30) })
    },
    async ({ site, limit }) => toolText(await listBackups(await getSite(site), limit))
  );
  registerTool(
    'backup_restore_preview',
    {
      description: 'Create a safe restore preview from a full backup. A fresh safety backup is created first.',
      inputSchema: z.object({ backup_id: z.string().uuid() })
    },
    async ({ backup_id }) => toolText(await backupRestorePreview(backup_id))
  );
}
