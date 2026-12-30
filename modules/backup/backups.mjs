import crypto from 'node:crypto';
import { joinRemote } from '../../lib/crypto.mjs';
import { createFullBackup } from '../../lib/full-backup.mjs';
import { websitePathAllowed } from '../../lib/website-file-policy.mjs';
import {
  withBackupLock,
  branchState,
  branchHeadMatches,
  gitBlobSha,
  gitTreeChangeFor,
  commitTreeChanges,
  BACKUP_LOCK_FULL_MS,
  BACKUP_LOCK_SNAPSHOT_MS,
  changedFiles,
  readCommitMaybe
} from './github.mjs';
import { cfg } from '../core/config.mjs';
import { q } from '../core/database.mjs';
import { sendAlertWithFixPrompt } from '../monitoring/alerts.mjs';
import { createPreview } from '../websites/changes.mjs';
import { connectSite } from '../websites/connections.mjs';
import { getSite } from '../websites/sites.mjs';

// Reads the website without the backup lock and only locks for the final commit, so a
// change_apply never waits for a download (see lib/full-backup.mjs for the merge rules).
export const fullBackup = createFullBackup({
  withLock: withBackupLock,
  branchState,
  branchHeadMatches,
  connectSite: site => connectSite(site),
  joinRemote,
  pathAllowed: websitePathAllowed,
  gitBlobSha,
  treeChangeFor: gitTreeChangeFor,
  commitTreeChanges,
  recordBackup: ({ site, commit, files, changed }) =>
    q('insert into backups(id,site_id,git_commit,backup_type,file_count,changed) values(?,?,?,?,?,?)', [
      crypto.randomUUID(),
      site.id,
      commit,
      'full',
      files,
      changed
    ]),
  readDeadlineMs: BACKUP_LOCK_FULL_MS,
  commitLockMs: BACKUP_LOCK_SNAPSHOT_MS
});
export async function listBackups(site, limit = 30) {
  return (
    await q(
      'select id,git_commit,backup_type,file_count,changed,created_at from backups where site_id=? order by created_at desc limit ?',
      [site.id, limit]
    )
  ).rows;
}
export async function backupRestorePreview(backupId, actor = 'mcp') {
  const b = (await q('select * from backups where id=?', [backupId])).rows[0];
  if (!b) throw new Error('Backup not found');
  const site = await getSite(b.site_id);
  const safety = await fullBackup(site, site.backup_max_files || 10000);
  const files = await changedFiles(site, b.git_commit, safety.commit);
  if (!files.length)
    return {
      site: site.domain,
      backupId,
      noChanges: true,
      safetyCommit: safety.commit,
      message: 'Live state already matches this backup'
    };
  const proposed = [];
  for (const path of files) {
    const old = await readCommitMaybe(site, path, b.git_commit);
    proposed.push(old === null ? { path, content: null } : { path, sourceCommit: b.git_commit });
  }
  const preview = await createPreview(
    site.id,
    proposed,
    'Restore backup ' + backupId + ' (' + String(b.git_commit).slice(0, 8) + ')',
    actor
  );
  return { ...preview, backupId, safetyCommit: safety.commit };
}
export async function backupStatus(siteId) {
  const site = await getSite(siteId),
    state = (await q('select * from backup_state where site_id=?', [site.id])).rows[0] || null,
    last =
      (
        await q(
          'select id,git_commit,backup_type,file_count,changed,created_at from backups where site_id=? order by created_at desc limit 1',
          [site.id]
        )
      ).rows[0] || null;
  return {
    enabled: Boolean(site.backup_enabled),
    intervalSeconds: site.backup_interval_seconds,
    maxFiles: site.backup_max_files,
    state,
    last
  };
}
let backupRunning = false;
export function startBackupWorker() {
  setInterval(async () => {
    if (backupRunning) return;
    backupRunning = true;
    try {
      const sites = (
        await q(
          `select s.* from sites s left join (select site_id,max(created_at) last_backup_at from backups group by site_id) b on b.site_id=s.id left join backup_state bs on bs.site_id=s.id where s.enabled=1 and s.backup_enabled=1 and (b.last_backup_at is null or timestampdiff(second,b.last_backup_at,now())>=s.backup_interval_seconds) and (bs.last_attempt_at is null or timestampdiff(second,bs.last_attempt_at,now())>=least(s.backup_interval_seconds,900)) order by coalesce(b.last_backup_at,'1970-01-01 00:00:00')`
        )
      ).rows;
      for (const site of sites) {
        // An interactive change is in progress or just finished: let it go first. The site
        // stays due and is picked up on a later round.
        if (fullBackup.changedRecently(site.id)) continue;
        const previous = (await q('select * from backup_state where site_id=?', [site.id])).rows[0];
        await q(
          `insert into backup_state(site_id,last_attempt_at,updated_at) values(?,now(),now()) on duplicate key update last_attempt_at=now(),updated_at=now()`,
          [site.id]
        );
        try {
          await fullBackup(site, site.backup_max_files || 10000);
          await q(`update backup_state set last_success_at=now(),last_error=null,updated_at=now() where site_id=?`, [
            site.id
          ]);
        } catch (e) {
          const msg = String(e.message || e).slice(0, 4000);
          await q(`update backup_state set last_error=?,updated_at=now() where site_id=?`, [msg, site.id]);
          if (!previous?.last_error)
            await sendAlertWithFixPrompt(`BACKUP FAILED: ${site.domain}`, msg, { kind: 'backup', site: site.id });
          console.error('backup', site.domain, e);
        }
      }
    } finally {
      backupRunning = false;
    }
  }, cfg.backupWorkerInterval).unref();
}
