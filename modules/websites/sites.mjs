import crypto from 'node:crypto';
import { websiteProvisionSchema, prepareEmptyHostingTarget } from '../../lib/site-provisioning.mjs';
import { backupStatus } from '../backup/backups.mjs';
import { cfg } from '../core/config.mjs';
import { q, db } from '../core/database.mjs';
import { encrypt, decrypt } from '../core/secrets.mjs';
import { connectionProfiles, siteProjectService } from '../core/services.mjs';
import { resolveSiteProfile, connectSite } from './connections.mjs';

export async function listSites() {
  return (await q('select * from sites order by name')).rows;
}
export async function getSite(idOrSlug) {
  const r = await q('select * from sites where id=? or slug=? limit 1', [idOrSlug, idOrSlug]);
  if (!r.rows[0]) throw Object.assign(new Error('Website nicht gefunden.'), { statusCode: 404 });
  return r.rows[0];
}
export function publicSite(site) {
  return {
    id: site.id,
    slug: site.slug,
    name: site.name,
    domain: site.domain,
    siteType: site.site_type,
    deploymentMode: site.deployment_mode || 'webspace',
    enabled: Boolean(site.enabled),
    protocol: site.deployment_mode === 'coolify' ? null : site.protocol,
    host: site.deployment_mode !== 'webspace' ? null : site.host,
    port: site.deployment_mode !== 'webspace' ? null : site.port,
    username: site.deployment_mode !== 'webspace' ? null : site.username,
    remoteRoot: site.deployment_mode !== 'webspace' ? null : site.remote_root,
    credentialsConfigured: site.deployment_mode !== 'coolify' && Boolean(site.encrypted_credentials),
    coolify:
      site.deployment_mode === 'coolify'
        ? {
            deploymentId: site.coolify_deployment_id,
            connectionId: site.coolify_connection_id,
            projectUuid: site.coolify_project_uuid,
            applicationUuid: site.coolify_application_uuid,
            serverUuid: site.coolify_server_uuid,
            resourceKind: site.coolify_resource_kind,
            buildMethod: site.coolify_build_method,
            status: site.deployment_status,
            lastDeployedAt: site.last_deployed_at
          }
        : null,
    sourceRepository: site.source_repository,
    sourceBranch: site.source_branch,
    sourceRoot: site.source_root,
    gitTokenConfigured: Boolean(site.git_credentials),
    hostingerTargetDirectory: site.hostinger_target_directory,
    monitor: {
      enabled: Boolean(site.monitor_enabled),
      url: site.monitor_url,
      intervalSeconds: site.monitor_interval_seconds,
      expectedStatus: site.monitor_expected_status,
      expectedContent: site.monitor_content,
      expectedTitle: site.monitor_expected_title,
      checkDns: Boolean(site.monitor_check_dns),
      checkWordPress: Boolean(site.monitor_check_wordpress),
      timeoutMs: site.monitor_timeout_ms,
      failureThreshold: site.monitor_failure_threshold,
      alertRepeatMinutes: site.alert_repeat_minutes,
      responseWarnMs: site.response_warn_ms,
      sslWarnDays: site.ssl_warn_days
    },
    backup: {
      enabled: Boolean(site.backup_enabled),
      intervalSeconds: site.backup_interval_seconds,
      maxFiles: site.backup_max_files
    },
    exclusions: Array.isArray(site.exclude_patterns) ? site.exclude_patterns : [],
    createdAt: site.created_at,
    updatedAt: site.updated_at
  };
}
export async function createSite(x) {
  x = await resolveSiteProfile(x);
  const id = crypto.randomUUID(),
    gitMode = x.deploymentMode === 'hostinger_git',
    coolifyMode = x.deploymentMode === 'coolify',
    sourceRoot = String(x.sourceRoot || '').replace(/^\/+|\/+$/g, '');
  const remoteRoot = gitMode ? (sourceRoot ? '/' + sourceRoot : '/') : x.remoteRoot || '/';
  const protocol = gitMode ? 'sftp' : x.protocol,
    host = gitMode ? 'github.com' : x.host,
    port = gitMode ? 443 : x.port,
    username = gitMode ? 'git' : x.username;
  await q(
    `insert into sites(id,slug,name,domain,protocol,host,port,username,encrypted_credentials,remote_root,site_type,deployment_mode,source_repository,source_branch,source_root,git_credentials,hostinger_target_directory,monitor_url,exclude_patterns) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      x.slug,
      x.name,
      x.domain,
      protocol,
      host,
      port,
      username,
      encrypt(gitMode ? {} : { password: x.password, privateKey: x.privateKey, passphrase: x.passphrase }),
      remoteRoot,
      x.siteType || 'php',
      coolifyMode ? 'coolify' : gitMode ? 'hostinger_git' : 'webspace',
      gitMode ? String(x.sourceRepository || '').replace(/^\/+|\/+$/g, '') : null,
      gitMode ? x.sourceBranch || 'main' : null,
      gitMode ? sourceRoot : null,
      gitMode ? encrypt({ token: x.gitToken }) : null,
      gitMode ? x.hostingerTargetDirectory || 'public_html' : null,
      x.monitorUrl || `https://${x.domain}`,
      JSON.stringify(['.git', 'node_modules', 'wp-content/cache', 'wp-content/uploads'])
    ]
  );
  await updateSite(id, {
    backup_enabled: x.backupEnabled ?? true,
    backup_interval_seconds: x.backupIntervalSeconds ?? cfg.defaultBackupIntervalSeconds,
    backup_max_files: x.backupMaxFiles ?? cfg.defaultBackupMaxFiles,
    monitor_enabled: x.monitorEnabled ?? true,
    monitor_interval_seconds: x.monitorIntervalSeconds ?? cfg.defaultMonitorIntervalSeconds,
    monitor_failure_threshold: x.monitorFailureThreshold ?? cfg.defaultMonitorFailureThreshold,
    ssl_warn_days: x.sslWarnDays ?? cfg.defaultSslWarnDays
  });
  return getSite(id);
}
export async function provisionWebsite(input) {
  const x = websiteProvisionSchema.parse(input);
  const hosting = x.profileId
    ? await connectionProfiles.resolve(x.profileId, x.remoteRoot)
    : await (async () => {
        const source = await getSite(x.existingSiteId);
        if (source.deployment_mode !== 'webspace')
          throw new Error('Die gewählte Website besitzt keinen FTP-/SFTP-Zugang.');
        return {
          protocol: source.protocol,
          host: source.host,
          port: source.port,
          username: source.username,
          ...decrypt(source.encrypted_credentials)
        };
      })();
  const existing = await listSites();
  if (existing.some(s => s.slug === x.slug || s.domain === x.domain))
    throw new Error('Kurzname oder Domain wird bereits in SiteOps verwendet.');
  if (
    existing.some(
      s =>
        s.deployment_mode === 'webspace' &&
        s.host === hosting.host &&
        s.username === hosting.username &&
        s.remote_root === x.remoteRoot
    )
  )
    throw new Error('Dieses Serververzeichnis ist bereits einer SiteOps-Website zugeordnet.');
  if (x.projectId) {
    const [projects] = await db.query('SELECT id FROM customer_projects WHERE id=? LIMIT 1', [x.projectId]);
    if (!projects.length) throw new Error('Kundenprojekt nicht gefunden.');
  }
  const remote = await connectSite({
    deployment_mode: 'webspace',
    ...hosting,
    remote_root: x.remoteRoot,
    encrypted_credentials: encrypt({
      password: hosting.password,
      privateKey: hosting.privateKey,
      passphrase: hosting.passphrase
    })
  });
  try {
    await prepareEmptyHostingTarget(remote, x.remoteRoot);
  } finally {
    await remote.close();
  }
  const site = await createSite({
    ...x,
    ...hosting,
    deploymentMode: 'webspace',
    monitorUrl: 'https://' + x.domain,
    monitorEnabled: false,
    backupEnabled: false
  });
  if (x.projectId) await siteProjectService.link(site.id, { project_id: x.projectId });
  return {
    id: site.id,
    slug: site.slug,
    domain: site.domain,
    remoteRoot: x.remoteRoot,
    projectId: x.projectId || null,
    state: 'empty_directory_ready',
    nextStep: 'Upload site files via change_preview, then change_apply. Enable monitoring after deployment.'
  };
}
export async function updateSite(idOrSlug, x) {
  const site = await getSite(idOrSlug),
    allowed = [
      'name',
      'domain',
      'enabled',
      'backup_enabled',
      'backup_interval_seconds',
      'backup_max_files',
      'monitor_enabled',
      'monitor_url',
      'monitor_interval_seconds',
      'monitor_expected_status',
      'monitor_content',
      'monitor_expected_title',
      'monitor_check_dns',
      'monitor_check_wordpress',
      'monitor_timeout_ms',
      'monitor_failure_threshold',
      'alert_repeat_minutes',
      'response_warn_ms',
      'ssl_warn_days',
      'exclude_patterns',
      'source_repository',
      'source_branch',
      'source_root',
      'hostinger_target_directory'
    ],
    entries = Object.entries(x).filter(([k, v]) => allowed.includes(k) && v !== undefined);
  if (site.deployment_mode === 'coolify') {
    if (
      x.backup_enabled ||
      (x.domain && x.domain !== site.domain) ||
      (x.monitor_url && x.monitor_url !== site.monitor_url) ||
      ['source_repository', 'source_branch', 'source_root', 'hostinger_target_directory'].some(k => x[k] !== undefined)
    )
      throw new Error(
        'Coolify-Quellen/Domain ausschließlich über den Deployment-Plan verwalten. FTP-Backups sind nicht unterstützt.'
      );
  }
  if (!entries.length) return site;
  const params = [...entries.map(([k, v]) => (k === 'exclude_patterns' ? JSON.stringify(v) : v)), site.id],
    sets = entries.map(([k]) => k + '=?'),
    sql = 'update sites set ' + sets.join(',') + ',updated_at=now() where id=?';
  await q(sql, params);
  return getSite(site.id);
}
export async function deploymentInfo(siteId) {
  const site = await getSite(siteId);
  if (site.deployment_mode === 'coolify')
    return {
      mode: 'coolify',
      ...publicSite(site).coolify,
      repository: site.source_repository,
      branch: site.source_branch
    };
  if (site.deployment_mode !== 'hostinger_git')
    return {
      mode: 'webspace',
      protocol: site.protocol,
      host: site.host,
      port: site.port,
      remoteRoot: site.remote_root
    };
  let headSha = null,
    repositoryReachable = false,
    error = null;
  try {
    const remote = await connectSite(site);
    headSha = remote.headSha || null;
    repositoryReachable = true;
    await remote.close();
  } catch (e) {
    error = String(e.message || e);
  }
  return {
    mode: 'hostinger_git',
    repository: site.source_repository,
    branch: site.source_branch || 'main',
    sourceRoot: site.source_root || '',
    hostingerTargetDirectory: site.hostinger_target_directory || 'public_html',
    repositoryReachable,
    headSha,
    error
  };
}
export async function siteOverview(siteId) {
  const site = await getSite(siteId),
    latestCheck =
      (
        await q(
          'select id,ok,http_status,response_ms,ssl_days,error,details,created_at from monitor_checks where site_id=? order by created_at desc limit 1',
          [site.id]
        )
      ).rows[0] || null,
    state = (await q('select * from monitor_state where site_id=?', [site.id])).rows[0] || null,
    openIncidents = (
      await q(
        "select id,status,title,created_at from incidents where site_id=? and status='open' order by created_at desc",
        [site.id]
      )
    ).rows;
  return {
    site: publicSite(site),
    deployment: await deploymentInfo(site.id),
    monitor: { latestCheck, state, openIncidents },
    backup: await backupStatus(site.id)
  };
}
