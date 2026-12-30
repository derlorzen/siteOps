import * as z from 'zod/v4';
import { PREPARE, READ } from '../../lib/capability-registry.mjs';
import { registerActionTools } from '../../lib/actions.mjs';
import { backupJobInput } from '../../lib/backup-jobs.mjs';
import { websiteToolResult } from '../../lib/website-tool-result.mjs';
import { backupJobs } from '../core/services.mjs';
import { mcpContext, toolText } from '../mcp/context.mjs';
import { getSite } from '../websites/sites.mjs';
import { backupActions } from './actions.mjs';
import { backupRestorePreview, fullBackup, listBackups } from './backups.mjs';

export function registerBackupTools(registerTool, { principal }) {
  registerActionTools(registerTool, backupActions);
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
    'site_backup',
    {
      description: 'Create a full Git-backed SiteOps snapshot from the current source of truth.',
      inputSchema: z.object({ site: z.string() })
    },
    async ({ site }) => websiteToolResult('site_backup', async () => fullBackup(await getSite(site)))
  );

  registerTool(
    'backups_list',
    {
      description: 'List full backups.',
      inputSchema: z.object({ site: z.string(), limit: z.number().int().min(1).max(100).default(30) }),
      _siteops: READ
    },
    async ({ site, limit }) => toolText(await listBackups(await getSite(site), limit))
  );
  registerTool(
    'backup_restore_preview',
    {
      description: 'Create a safe restore preview from a full backup. A fresh safety backup is created first.',
      inputSchema: z.object({ backup_id: z.string().uuid() }),
      _siteops: PREPARE
    },
    async ({ backup_id }) => toolText(await backupRestorePreview(backup_id))
  );
}
