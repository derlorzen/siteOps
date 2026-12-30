import { resetBackupRepository, commitTreeCache } from '../backup/github.mjs';
import { cfg, buildInfo } from '../core/config.mjs';
import { q } from '../core/database.mjs';
import { decrypt, encrypt } from '../core/secrets.mjs';

export async function loadSavedConfig() {
  const rows = (await q('select setting_key,setting_value,encrypted from app_settings')).rows;
  const values = {};
  for (const row of rows) {
    let value = row.setting_value ?? '';
    if (row.encrypted && value) value = decrypt(value);
    values[row.setting_key] = value;
  }
  const apply = (key, target, convert = v => v) => {
    if (values[key] !== undefined && values[key] !== null && values[key] !== '') cfg[target] = convert(values[key]);
  };
  apply('public_base_url', 'publicBaseUrl');
  apply('github_backup_repo', 'githubBackupRepo', v =>
    String(v)
      .trim()
      .replace(/^\/+|\/+$/g, '')
  );
  apply('github_backup_token', 'githubBackupToken');
  apply('backup_branch', 'backupBranch');
  apply('backup_max_file_bytes', 'backupMaxFileBytes', Number);
  apply('default_backup_interval_seconds', 'defaultBackupIntervalSeconds', Number);
  apply('default_backup_max_files', 'defaultBackupMaxFiles', Number);
  apply('default_monitor_interval_seconds', 'defaultMonitorIntervalSeconds', Number);
  apply('default_monitor_failure_threshold', 'defaultMonitorFailureThreshold', Number);
  apply('default_ssl_warn_days', 'defaultSslWarnDays', Number);
  apply('alert_email', 'alertEmail');
  apply('mail_retention_days', 'mailRetentionDays', v => Math.min(3650, Math.max(1, Number(v) || 365)));
  apply('max_incident_alerts', 'maxIncidentAlerts', v => Math.min(10, Math.max(1, Number(v) || 3)));
  apply('alert_webhook', 'webhook');
  apply('smtp_host', 'smtpHost');
  apply('smtp_port', 'smtpPort', Number);
  apply('smtp_secure', 'smtpSecure', v => String(v) === 'true' || String(v) === '1');
  apply('smtp_user', 'smtpUser');
  apply('smtp_password', 'smtpPassword');
  apply('smtp_from', 'smtpFrom');
  apply('pagespeed_api_key', 'pageSpeedApiKey');
  apply('seo_max_pages', 'seoMaxPages', Number);
  apply('browser_runner_url', 'browserRunnerUrl');
  apply('browser_runner_token', 'browserRunnerToken');
}
export async function storeSetting(settingKey, value, { secret = false } = {}) {
  const stored = secret && value ? encrypt(value) : String(value ?? '');
  await q(
    'insert into app_settings(setting_key,setting_value,encrypted) values(?,?,?) on duplicate key update setting_value=values(setting_value),encrypted=values(encrypted),updated_at=now()',
    [settingKey, stored, secret ? 1 : 0]
  );
}
export async function saveAppSettings(x) {
  const plain = [
    ['public_base_url', 'publicBaseUrl'],
    ['github_backup_repo', 'githubBackupRepo'],
    ['backup_branch', 'backupBranch'],
    ['backup_max_file_bytes', 'backupMaxFileBytes'],
    ['default_backup_interval_seconds', 'defaultBackupIntervalSeconds'],
    ['default_backup_max_files', 'defaultBackupMaxFiles'],
    ['default_monitor_interval_seconds', 'defaultMonitorIntervalSeconds'],
    ['default_monitor_failure_threshold', 'defaultMonitorFailureThreshold'],
    ['default_ssl_warn_days', 'defaultSslWarnDays'],
    ['alert_email', 'alertEmail'],
    ['mail_retention_days', 'mailRetentionDays'],
    ['max_incident_alerts', 'maxIncidentAlerts'],
    ['alert_webhook', 'webhook'],
    ['smtp_host', 'smtpHost'],
    ['smtp_port', 'smtpPort'],
    ['smtp_secure', 'smtpSecure'],
    ['smtp_user', 'smtpUser'],
    ['smtp_from', 'smtpFrom'],
    ['seo_max_pages', 'seoMaxPages'],
    ['browser_runner_url', 'browserRunnerUrl']
  ];
  for (const [keyName, target] of plain) {
    if (x[target] === undefined) continue;
    const value =
      target === 'githubBackupRepo'
        ? String(x[target])
            .trim()
            .replace(/^\/+|\/+$/g, '')
        : x[target];
    cfg[target] = value;
    await storeSetting(keyName, value);
  }
  if (x.githubBackupToken) {
    cfg.githubBackupToken = x.githubBackupToken;
    await storeSetting('github_backup_token', x.githubBackupToken, { secret: true });
  }
  if (x.smtpPassword) {
    cfg.smtpPassword = x.smtpPassword;
    await storeSetting('smtp_password', x.smtpPassword, { secret: true });
  }
  if (x.pageSpeedApiKey) {
    cfg.pageSpeedApiKey = x.pageSpeedApiKey;
    await storeSetting('pagespeed_api_key', x.pageSpeedApiKey, { secret: true });
  }
  if (x.browserRunnerToken) {
    cfg.browserRunnerToken = x.browserRunnerToken;
    await storeSetting('browser_runner_token', x.browserRunnerToken, { secret: true });
  }
  resetBackupRepository();
  commitTreeCache.clear();
  return publicSettings();
}
export function publicSettings() {
  return {
    approvalMode: cfg.approvalMode,
    buildVersion: buildInfo.version,
    buildFingerprint: buildInfo.build,
    buildCommit: buildInfo.commitShort,
    sslAcmeDns01PassThrough: true,
    publicBaseUrl: cfg.publicBaseUrl,
    githubBackupRepo: cfg.githubBackupRepo,
    githubBackupTokenConfigured: Boolean(cfg.githubBackupToken),
    backupBranch: cfg.backupBranch,
    backupMaxFileBytes: cfg.backupMaxFileBytes,
    defaultBackupIntervalSeconds: cfg.defaultBackupIntervalSeconds,
    defaultBackupMaxFiles: cfg.defaultBackupMaxFiles,
    defaultMonitorIntervalSeconds: cfg.defaultMonitorIntervalSeconds,
    defaultMonitorFailureThreshold: cfg.defaultMonitorFailureThreshold,
    defaultSslWarnDays: cfg.defaultSslWarnDays,
    alertEmail: cfg.alertEmail,
    mailRetentionDays: cfg.mailRetentionDays,
    maxIncidentAlerts: cfg.maxIncidentAlerts,
    webhook: cfg.webhook,
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    smtpSecure: cfg.smtpSecure,
    smtpUser: cfg.smtpUser,
    smtpPasswordConfigured: Boolean(cfg.smtpPassword),
    smtpFrom: cfg.smtpFrom,
    pageSpeedApiKeyConfigured: Boolean(cfg.pageSpeedApiKey),
    seoMaxPages: cfg.seoMaxPages,
    browserRunnerUrl: cfg.browserRunnerUrl,
    browserRunnerTokenConfigured: Boolean(cfg.browserRunnerToken),
    browserRunnerConfigured: Boolean(cfg.browserRunnerUrl && cfg.browserRunnerToken)
  };
}
