import { registerActionRoutes } from '../../lib/actions.mjs';
import { capability } from '../../lib/capability-route.mjs';
import { backupJobs } from '../core/services.mjs';
import { getSite } from '../websites/sites.mjs';
import { backupActions } from './actions.mjs';
import { backupRestorePreview, fullBackup } from './backups.mjs';

export function registerBackupRoutes(app) {
  registerActionRoutes(app, backupActions);
  app.post('/api/sites/:site/backup-jobs', capability('backup_start'), req =>
    backupJobs.start({ ...req.body, site: req.params.site }, req.siteopsAuth.subject)
  );

  app.post('/api/sites/:site/backup', capability('site_backup'), async req => {
    const site = await getSite(req.params.site);
    return fullBackup(site, site.backup_max_files || 10000);
  });
  app.post('/api/backups/:id/restore-preview', capability('backup_restore_preview'), async req =>
    backupRestorePreview(req.params.id, 'dashboard')
  );
}
