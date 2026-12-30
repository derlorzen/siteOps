import { backupStatus, fullBackup, backupRestorePreview } from './backups.mjs';
import { backupJobs } from '../core/services.mjs';
import { getSite } from '../websites/sites.mjs';

export function registerBackupRoutes(app) {
  app.post('/api/sites/:site/backup-jobs', req =>
    backupJobs.start({ ...req.body, site: req.params.site }, req.siteopsAuth.subject)
  );
  app.get('/api/backup-jobs/:id', req => backupJobs.get(req.params.id));
  app.get('/api/sites/:site/backup-status', async req => backupStatus(req.params.site));
  app.post('/api/sites/:site/backup', async req => {
    const site = await getSite(req.params.site);
    return fullBackup(site, site.backup_max_files || 10000);
  });
  app.post('/api/backups/:id/restore-preview', async req => backupRestorePreview(req.params.id, 'dashboard'));
}
