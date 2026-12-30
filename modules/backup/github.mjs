import crypto from 'node:crypto';
import { joinRemote } from '../../lib/crypto.mjs';
import { createSerialLock } from '../../lib/serial-lock.mjs';
import { siteFilePath } from '../../lib/site-paths.mjs';
import { assertNoRemoteLinks } from '../../lib/website-file-policy.mjs';
import { fullBackup } from './backups.mjs';
import { cfg } from '../core/config.mjs';
import { connectSite } from '../websites/connections.mjs';

// All writes to the shared backup repository are serialised. Each holder gets a bounded hold
// time so one hung FTP/GitHub call can no longer block every later change_apply and backup
// (see lib/serial-lock.mjs). Full backups read the website outside the lock and only hold it
// for their commit; SITEOPS_FULL_BACKUP_LOCK_MS bounds that unlocked read instead.
export const BACKUP_LOCK_SNAPSHOT_MS = Number(process.env.SITEOPS_SNAPSHOT_LOCK_MS || 3 * 60 * 1000);
export const BACKUP_LOCK_FULL_MS = Number(process.env.SITEOPS_FULL_BACKUP_LOCK_MS || 20 * 60 * 1000);
export const withBackupLock = createSerialLock({
  maxHoldMs: BACKUP_LOCK_SNAPSHOT_MS,
  onTimeout: ({ label, maxHoldMs }) => console.error('backup lock released after timeout', label, maxHoldMs)
});
function backupRepoPath(path = '') {
  return '/repos/' + cfg.githubBackupRepo + path;
}
export function gitBlobSha(content) {
  const b = Buffer.isBuffer(content) ? content : Buffer.from(content),
    header = Buffer.from('blob ' + b.length + '\0');
  return crypto.createHash('sha1').update(header).update(b).digest('hex');
}
// GitHub's Git Data API only accepts UTF-8 text for a tree entry's inline `content` field;
// anything else (or anything too large to want inline) must go through a separate blob
// creation call. Preferring inline content for ordinary text files (the bulk of a typical
// website: PHP/HTML/CSS/JS/JSON) cuts the number of GitHub API requests a full backup needs
// roughly in half, which matters because GitHub's hourly rate limit is shared across every
// request a backup makes - one POST /git/blobs per changed file adds up fast on a site's
// first full backup.
const GIT_INLINE_CONTENT_MAX_BYTES = 1024 * 1024;
export function isUtf8Text(buffer) {
  if (buffer.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}
export function gitTreeEntryPayload(content) {
  const b = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (b.length <= GIT_INLINE_CONTENT_MAX_BYTES && isUtf8Text(b)) return { content: b.toString('utf8') };
  return null;
}
export function githubRateLimitMessage(headers) {
  const resetHeader = headers.get('x-ratelimit-reset');
  if (!resetHeader) return null;
  const resetAt = new Date(Number(resetHeader) * 1000);
  if (Number.isNaN(resetAt.getTime())) return null;
  return (
    'GitHub API rate limit exceeded, resets at ' +
    resetAt.toISOString() +
    '. A large first full backup can exhaust the hourly quota by itself; later backups only touch changed files and need far fewer requests.'
  );
}
export function githubRetryDelayMs(headers) {
  const retryAfter = Number(headers.get('retry-after'));
  return retryAfter > 0 && retryAfter <= 60 ? retryAfter * 1000 : null;
}
export async function gh(path, { method = 'GET', body, allow404 = false, allow409 = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://api.github.com' + backupRepoPath(path), {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: 'Bearer ' + cfg.githubBackupToken,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'Lorzen-SiteOps/1.0.0'
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30000)
    });
    const raw = await res.text();
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = raw;
      }
    }
    if (allow404 && res.status === 404) return null;
    if (allow409 && res.status === 409) return null;
    if (!res.ok) {
      if ((res.status === 403 || res.status === 429) && attempt < 2) {
        const delayMs = githubRetryDelayMs(res.headers);
        if (delayMs !== null) {
          await new Promise(resolve => setTimeout(resolve, delayMs));
          continue;
        }
      }
      if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
        const rateLimitMessage = githubRateLimitMessage(res.headers);
        if (rateLimitMessage) throw new Error(rateLimitMessage);
      }
      throw new Error(
        'GitHub ' +
          method +
          ' ' +
          path +
          ' failed (' +
          res.status +
          '): ' +
          (data?.message || String(data || '').slice(0, 500))
      );
    }
    return data;
  }
}
let backupRepoChecked = false,
  backupRepoMeta = null;
export function resetBackupRepository() {
  backupRepoChecked = false;
  backupRepoMeta = null;
}
export async function ensureBackupRepository() {
  cfg.githubBackupRepo = String(cfg.githubBackupRepo || '')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  if (!cfg.githubBackupRepo || !cfg.githubBackupToken)
    throw new Error('GitHub backup is not configured. Set GITHUB_BACKUP_REPO and GITHUB_BACKUP_TOKEN.');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cfg.githubBackupRepo))
    throw new Error('GITHUB_BACKUP_REPO must be owner/repository');
  if (backupRepoChecked && backupRepoMeta) return backupRepoMeta;
  const r = await gh('');
  if (!r.private) throw new Error('Backup repository must be private');
  if (r.archived) throw new Error('Backup repository is archived');
  backupRepoMeta = r;
  backupRepoChecked = true;
  return r;
}
async function initializeEmptyBackupRepository(repoMeta) {
  const marker = Buffer.from('SiteOps backup repository\n').toString('base64');
  try {
    await gh('/contents/.siteops', {
      method: 'PUT',
      body: { message: 'Initialize SiteOps backup repository', content: marker }
    });
  } catch (e) {
    // A concurrent request may have initialized the repository in the meantime.
    const defaultBranch = encodeURIComponent(repoMeta?.default_branch || 'main');
    const existing = await gh('/git/ref/heads/' + defaultBranch, { allow404: true, allow409: true });
    if (!existing) throw e;
  }
}
export async function branchState() {
  const repoMeta = await ensureBackupRepository();
  const configuredBranch = String(cfg.backupBranch || repoMeta.default_branch || 'main');
  const defaultBranch = String(repoMeta.default_branch || 'main');

  let ref = await gh('/git/ref/heads/' + encodeURIComponent(configuredBranch), { allow404: true, allow409: true });
  if (!ref) {
    let defaultRef = await gh('/git/ref/heads/' + encodeURIComponent(defaultBranch), {
      allow404: true,
      allow409: true
    });
    if (!defaultRef) {
      await initializeEmptyBackupRepository(repoMeta);
      defaultRef = await gh('/git/ref/heads/' + encodeURIComponent(defaultBranch), { allow404: true });
      if (!defaultRef) throw new Error('Backup repository initialization succeeded but no default branch is available');
    }
    if (configuredBranch === defaultBranch) ref = defaultRef;
    else {
      try {
        await gh('/git/refs', {
          method: 'POST',
          body: { ref: 'refs/heads/' + configuredBranch, sha: defaultRef.object.sha }
        });
      } catch (e) {
        const raced = await gh('/git/ref/heads/' + encodeURIComponent(configuredBranch), { allow404: true });
        if (!raced) throw e;
      }
      ref = await gh('/git/ref/heads/' + encodeURIComponent(configuredBranch));
    }
  }

  const commit = await gh('/git/commits/' + ref.object.sha);
  const tree = await gh('/git/trees/' + commit.tree.sha + '?recursive=1');
  if (tree.truncated) throw new Error('Backup repository tree is too large for safe recursive processing');
  const map = new Map((tree.tree || []).filter(x => x.type === 'blob').map(x => [x.path, x]));
  return { headSha: ref.object.sha, rootTreeSha: commit.tree.sha, treeMap: map, branch: configuredBranch };
}
// Cheap check for whether a previously-resolved branchState() is still current - just the
// ref, not the full recursive tree. withBackupLock serializes everything _inside_ a single
// commitPaths call, but applyPreview's pre- and post-change snapshots are two separate
// commitPaths calls with the live FTP write in between, so the lock is released and
// reacquired between them; some other site's scheduled backup could land in that window and
// move the branch, which would make a reused pre-commit state stale.
export async function branchHeadMatches(branch, expectedSha) {
  const ref = await gh('/git/ref/heads/' + encodeURIComponent(branch), { allow404: true, allow409: true });
  return Boolean(ref && ref.object.sha === expectedSha);
}
async function createGitBlob(content) {
  const b = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (b.length > cfg.backupMaxFileBytes)
    throw new Error('Backup file exceeds BACKUP_MAX_FILE_BYTES (' + b.length + ' bytes)');
  return gh('/git/blobs', { method: 'POST', body: { content: b.toString('base64'), encoding: 'base64' } });
}
export async function gitTreeChangeFor(repoPath, content) {
  const inline = gitTreeEntryPayload(content);
  if (inline) return { path: repoPath, mode: '100644', type: 'blob', ...inline };
  const blob = await createGitBlob(content);
  return { path: repoPath, mode: '100644', type: 'blob', sha: blob.sha };
}
// Returns the resulting tree sha alongside the commit sha so a caller that already knows
// exactly which paths it just changed (e.g. applyPreview's post-change snapshot, right after
// its own pre-change snapshot) can patch its already-fetched treeMap locally instead of
// paying for another full recursive GET /git/trees of the whole backup repo.
export async function commitTreeChanges(state, changes, message) {
  if (!changes.length) return { sha: state.headSha, treeSha: state.rootTreeSha };
  const treeBody = { tree: changes, base_tree: state.rootTreeSha };
  const tree = await gh('/git/trees', { method: 'POST', body: treeBody });
  if (tree.sha === state.rootTreeSha) return { sha: state.headSha, treeSha: tree.sha };
  const commit = await gh('/git/commits', {
    method: 'POST',
    body: { message, tree: tree.sha, parents: [state.headSha] }
  });
  await gh('/git/refs/heads/' + encodeURIComponent(cfg.backupBranch), {
    method: 'PATCH',
    body: { sha: commit.sha, force: false }
  });
  return { sha: commit.sha, treeSha: tree.sha };
}
export function applyTreeMapUpdates(treeMap, updates) {
  const next = new Map(treeMap);
  for (const u of updates) {
    if (u.sha === null) next.delete(u.path);
    else next.set(u.path, u);
  }
  return next;
}
// `knownState` lets a caller that already holds a fresh branchState() (returned by a prior
// commitPaths/commitTreeChanges call) skip the expensive full recursive tree refetch - see
// the comment on commitTreeChanges. It's revalidated with a cheap ref check (not a full
// branchState()) before use, in case something else committed to the backup repo in the
// window between that prior call and this one (see the comment on branchHeadMatches);
// always safe to omit, or to pass a now-stale one - branchState() is fetched fresh instead.
export async function commitPaths(site, paths, message, knownState = null) {
  // Scheduled backups of this website step aside while changes are being applied.
  fullBackup.noteChange(site.id);
  return withBackupLock(
    async () => {
      const state =
          (knownState && (await branchHeadMatches(knownState.branch, knownState.headSha)) && knownState) ||
          (await branchState()),
        remote = await connectSite(site),
        changes = [],
        treeUpdates = [];
      try {
        for (const inputPath of paths) {
          const path = siteFilePath(inputPath);
          await assertNoRemoteLinks(remote, site.remote_root, path);
          const repoPath = 'sites/' + site.slug + '/public/' + path,
            rp = joinRemote(site.remote_root, path),
            existing = state.treeMap.get(repoPath);
          if (await remote.exists(rp)) {
            const content = await remote.read(rp),
              sha = gitBlobSha(content);
            if (existing?.sha !== sha) {
              changes.push(await gitTreeChangeFor(repoPath, content));
              treeUpdates.push({ path: repoPath, mode: '100644', type: 'blob', sha });
            }
          } else if (existing) {
            changes.push({ path: repoPath, mode: '100644', type: 'blob', sha: null });
            treeUpdates.push({ path: repoPath, sha: null });
          }
        }
      } finally {
        await remote.close();
      }
      const { sha, treeSha } = await commitTreeChanges(state, changes, '[' + site.domain + '] ' + message);
      return {
        sha,
        state: {
          headSha: sha,
          rootTreeSha: treeSha,
          treeMap: applyTreeMapUpdates(state.treeMap, treeUpdates),
          branch: state.branch
        }
      };
    },
    { maxHoldMs: BACKUP_LOCK_SNAPSHOT_MS, label: 'snapshot ' + site.domain }
  );
}
export const commitTreeCache = new Map();
async function treeForCommit(commit) {
  if (commitTreeCache.has(commit)) return commitTreeCache.get(commit);
  const c = await gh('/git/commits/' + commit),
    tree = await gh('/git/trees/' + c.tree.sha + '?recursive=1');
  if (tree.truncated) throw new Error('Commit tree is too large for safe recursive processing');
  const map = new Map((tree.tree || []).filter(x => x.type === 'blob').map(x => [x.path, x]));
  commitTreeCache.set(commit, map);
  if (commitTreeCache.size > 50) commitTreeCache.delete(commitTreeCache.keys().next().value);
  return map;
}
export async function readCommitMaybe(site, path, commit) {
  const map = await treeForCommit(commit),
    entry = map.get('sites/' + site.slug + '/public/' + siteFilePath(path));
  if (!entry) return null;
  const blob = await gh('/git/blobs/' + entry.sha);
  return Buffer.from(String(blob.content || '').replace(/\n/g, ''), 'base64');
}
export async function diffCommits(site, before, after) {
  const cmp = await gh('/compare/' + before + '...' + after),
    prefix = 'sites/' + site.slug + '/public/';
  const files = (cmp.files || []).filter(x => x.filename.startsWith(prefix));
  if (!files.length) return 'No file differences.';
  return files
    .map(f => {
      const name = f.filename.slice(prefix.length),
        head = '--- ' + name + ' [' + f.status + ', +' + f.additions + ' -' + f.deletions + ']';
      return head + '\n' + (f.patch || '[binary file or patch unavailable]');
    })
    .join('\n\n');
}
export async function changedFiles(site, before, after) {
  const [a, b] = await Promise.all([treeForCommit(before), treeForCommit(after)]),
    prefix = 'sites/' + site.slug + '/public/',
    paths = new Set();
  for (const p of a.keys()) if (p.startsWith(prefix)) paths.add(p);
  for (const p of b.keys()) if (p.startsWith(prefix)) paths.add(p);
  return [...paths]
    .filter(p => a.get(p)?.sha !== b.get(p)?.sha)
    .map(p => p.slice(prefix.length))
    .sort();
}
