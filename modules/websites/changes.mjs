import crypto from 'node:crypto';
import PHPParser from 'php-parser';
import { createChangeApplyJobs } from '../../lib/change-apply-jobs.mjs';
import { joinRemote } from '../../lib/crypto.mjs';
import { normalizeChangeFiles } from '../../lib/site-paths.mjs';
import { assertNoRemoteLinks } from '../../lib/website-file-policy.mjs';
import { readCommitMaybe, commitPaths, diffCommits, changedFiles } from '../backup/github.mjs';
import { q } from '../core/database.mjs';
import { hash } from '../core/format.mjs';
import { checkSiteNow } from '../monitoring/monitor.mjs';
import { scheduleSyntheticValidation } from '../synthetics/tests.mjs';
import { connectSite } from './connections.mjs';
import { getSite } from './sites.mjs';

export const phpParser = new PHPParser({
  parser: { suppressErrors: false, extractDoc: false },
  ast: { withPositions: false }
});
async function validateFiles(files) {
  const results = [];
  for (const f of files) {
    if (f.content === null || !f.path.endsWith('.php')) continue;
    try {
      phpParser.parseCode(f.content.toString('utf8'), f.path);
      results.push({ path: f.path, ok: true, output: 'PHP syntax parsed' });
    } catch (e) {
      results.push({ path: f.path, ok: false, output: String(e.message || e) });
    }
  }
  return results;
}
export async function createPreview(siteId, files, description, actor = 'mcp') {
  files = normalizeChangeFiles(files);
  const site = await getSite(siteId),
    remote = await connectSite(site),
    details = [],
    validationFiles = [];
  try {
    for (const f of files) {
      await assertNoRemoteLinks(remote, site.remote_root, f.path);
      const rp = joinRemote(site.remote_root, f.path),
        exists = await remote.exists(rp),
        old = exists ? await remote.read(rp) : null;
      let afterBuffer = null,
        afterEncoding = 'utf8',
        after = null;
      if (f.content === null) {
        afterBuffer = null;
      } else if (f.sourceCommit) {
        afterBuffer = await readCommitMaybe(site, f.path, f.sourceCommit);
        if (afterBuffer === null) throw new Error(`File missing in source commit: ${f.path}`);
        afterEncoding = 'git';
        after = f.sourceCommit;
      } else {
        afterBuffer = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content);
        afterEncoding = Buffer.isBuffer(f.content) ? 'base64' : 'utf8';
        after = Buffer.isBuffer(f.content) ? afterBuffer.toString('base64') : f.content;
      }
      if (afterBuffer !== null) validationFiles.push({ path: f.path, content: afterBuffer });
      details.push({
        path: f.path,
        beforeExists: exists,
        beforeHash: old ? hash(old) : null,
        afterExists: afterBuffer !== null,
        afterHash: afterBuffer ? hash(afterBuffer) : null,
        afterEncoding,
        after
      });
    }
  } finally {
    await remote.close();
  }
  const validation = await validateFiles(validationFiles);
  if (validation.some(v => !v.ok)) throw new Error(`Validation failed: ${JSON.stringify(validation)}`);
  const previewId = crypto.randomUUID();
  await q(
    `insert into change_previews(id,site_id,description,actor,changes,validation,expires_at) values(?,?,?,?,?,?,date_add(now(),interval 24 hour))`,
    [previewId, site.id, description, actor, JSON.stringify(details), JSON.stringify(validation)]
  );
  return {
    previewId,
    site: site.domain,
    description,
    files: details.map(d => ({
      path: d.path,
      beforeExists: d.beforeExists,
      beforeHash: d.beforeHash,
      afterExists: d.afterExists,
      afterHash: d.afterHash
    })),
    validation
  };
}
async function restoreRemoteSnapshot(site, paths, commit) {
  const remote = await connectSite(site);
  try {
    for (const path of paths) {
      await assertNoRemoteLinks(remote, site.remote_root, path);
      const old = await readCommitMaybe(site, path, commit),
        rp = joinRemote(site.remote_root, path);
      if (old === null) await remote.remove(rp);
      else await remote.write(rp, old);
    }
  } finally {
    await remote.close();
  }
}
// Executes one claimed preview (status 'applying'); driven by changeApplyJobs, which makes
// it durable and resumable. Idempotent on purpose: an attempt may have been interrupted at
// any point (proxy timeout, recycled process), so every step checks what is already done:
// - the pre-change snapshot commit is stored on the preview and reused,
// - files that already have the target content are not written again,
// - an existing changes row for this preview is reused instead of inserting a second one.
async function runPreviewApply(previewId, { stage = async () => {} } = {}) {
  const preview = (await q(`select * from change_previews where id=? and status='applying'`, [previewId])).rows[0];
  if (!preview) throw new Error('Preview not found or expired');
  const site = await getSite(preview.site_id),
    changes = normalizeChangeFiles(preview.changes),
    paths = changes.map(c => c.path);
  let preCommit = preview.apply_pre_commit || null,
    preCommitState = null;
  if (!preCommit) {
    await stage('pre_snapshot');
    ({ sha: preCommit, state: preCommitState } = await commitPaths(site, paths, 'Pre-change snapshot').catch(error => {
      error.siteopsStage = 'pre_snapshot';
      throw error;
    }));
    await q('update change_previews set apply_pre_commit=? where id=?', [preCommit, preview.id]);
  }
  await stage('write');
  const remote = await connectSite(site),
    touched = [];
  let writeError = null;
  try {
    for (const c of changes) {
      await assertNoRemoteLinks(remote, site.remote_root, c.path);
      const rp = joinRemote(site.remote_root, c.path),
        exists = await remote.exists(rp),
        current = exists ? hash(await remote.read(rp)) : null;
      let payload = null;
      if (c.after !== null) {
        if (c.afterEncoding === 'git') {
          payload = await readCommitMaybe(site, c.path, c.after);
          if (payload === null) throw new Error(`File missing in source commit during apply: ${c.path}`);
        } else payload = c.afterEncoding === 'base64' ? Buffer.from(c.after, 'base64') : Buffer.from(c.after);
      }
      // Already in the target state (written by an interrupted earlier attempt): nothing to do.
      if (payload === null ? !exists : exists && current === hash(payload)) continue;
      if (exists !== c.beforeExists) throw new Error(`Remote existence changed: ${c.path}`);
      if (exists && current !== c.beforeHash) throw new Error(`Remote file changed since preview: ${c.path}`);
      touched.push(c.path);
      if (payload === null) await remote.remove(rp);
      else await remote.write(rp, payload);
    }
  } catch (e) {
    writeError = e;
  } finally {
    try {
      await remote.close();
    } catch {}
  }
  if (writeError) {
    if (touched.length) {
      try {
        await restoreRemoteSnapshot(site, touched, preCommit);
      } catch (restoreError) {
        console.error('restore after transfer failure', site.domain, restoreError);
      }
    }
    writeError.siteopsStage ||= 'write';
    throw writeError;
  }
  await stage('post_snapshot');
  let postCommit;
  try {
    ({ sha: postCommit } = await commitPaths(site, paths, preview.description, preCommitState));
  } catch (e) {
    try {
      await restoreRemoteSnapshot(site, paths, preCommit);
    } catch (restoreError) {
      console.error('restore after Git snapshot failure', site.domain, restoreError);
    }
    throw Object.assign(new Error(`Live files restored after Git snapshot failure: ${e.message || e}`), {
      siteopsStage: 'post_snapshot'
    });
  }
  await stage('health_check');
  const health = site.monitor_enabled ? await checkSiteNow(site).catch(() => null) : null,
    status =
      site.deployment_mode === 'hostinger_git'
        ? 'deploy_triggered'
        : health && !health.ok
          ? 'deployed_unhealthy'
          : 'deployed';
  await stage('record');
  const existing = (await q('select id from changes where preview_id=? limit 1', [preview.id])).rows[0];
  const changeId = existing?.id || crypto.randomUUID();
  if (!existing)
    await q(
      `insert into changes(id,site_id,preview_id,description,actor,files,pre_commit,post_commit,status,health_result) values(?,?,?,?,?,?,?,?,?,?)`,
      [
        changeId,
        site.id,
        preview.id,
        preview.description,
        preview.actor,
        JSON.stringify(paths),
        preCommit,
        postCommit,
        status,
        health ? JSON.stringify(health) : null
      ]
    );
  await q(`update change_previews set status='applied',apply_stage='done',change_id=?,apply_error=null where id=?`, [
    changeId,
    preview.id
  ]);
  const syntheticValidation = await scheduleSyntheticValidation(site).catch(() => null);
  return { changeId, preCommit, postCommit, files: paths, status, health, syntheticValidation };
}
export const changeApplyJobs = createChangeApplyJobs({
  q,
  execute: runPreviewApply,
  waitMs: Number(process.env.SITEOPS_APPLY_WAIT_MS || 20000),
  staleSeconds: Number(process.env.SITEOPS_APPLY_STALE_SECONDS || 180)
});
export async function applyPreview(previewId) {
  return changeApplyJobs.apply(previewId);
}
export async function applyStatus(previewId) {
  return changeApplyJobs.status(previewId);
}
export async function listHistory(siteId, limit = 30) {
  const site = await getSite(siteId);
  return (
    await q(
      'select id,description,actor,files,pre_commit,post_commit,status,created_at from changes where site_id=? order by created_at desc limit ?',
      [site.id, limit]
    )
  ).rows;
}
export async function changeDiff(changeId) {
  const r = await q('select * from changes where id=?', [changeId]),
    ch = r.rows[0];
  if (!ch) throw new Error('Change not found');
  return diffCommits(await getSite(ch.site_id), ch.pre_commit, ch.post_commit);
}
export async function rollbackPreview(changeId, actor = 'mcp') {
  const r = await q('select * from changes where id=?', [changeId]),
    ch = r.rows[0];
  if (!ch) throw new Error('Change not found');
  const site = await getSite(ch.site_id),
    files = await changedFiles(site, ch.pre_commit, ch.post_commit),
    proposed = [];
  for (const path of files) {
    const old = await readCommitMaybe(site, path, ch.pre_commit);
    proposed.push(old === null ? { path, content: null } : { path, sourceCommit: ch.pre_commit });
  }
  return createPreview(site.id, proposed, `Rollback ${changeId}: ${ch.description}`, actor);
}
