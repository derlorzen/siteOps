import * as z from 'zod/v4';
import { renderMailArchive } from '../../lib/mail-archive-ui.mjs';
import { mailArchiveCsv } from '../../lib/mail-service.mjs';
import { registerThemeRoutes } from '../../lib/siteops-theme.mjs';
import { resetBackupRepository, ensureBackupRepository, gh } from '../backup/github.mjs';
import { cfg } from '../core/config.mjs';
import { esc, fmtDateTime } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { themeService, mailService } from '../core/services.mjs';
import { sendAlert } from '../monitoring/alerts.mjs';
import { pageSpeedAudit } from '../seo/crawl.mjs';
import { auditLogList } from './audit.mjs';
import { mailFiltersSchema } from './mail.mjs';
import { settingsPage } from './page.mjs';
import { publicSettings, saveAppSettings } from './settings.mjs';
import { browserRunnerTest } from '../synthetics/runner.mjs';

export function registerSettingsRoutes(app) {
  registerThemeRoutes(app, themeService, () => new URL(cfg.publicBaseUrl).origin);
  app.get('/api/settings', async () => publicSettings());
  app.get('/api/mail-archive', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return mailService.search(mailFiltersSchema.parse(req.query || {}));
  });
  app.get('/api/mail-archive.csv', async (req, reply) => {
    const filters = mailFiltersSchema.parse(req.query || {});
    const records = await mailService.search({ ...filters, limit: 10000, offset: 0 }, 10000);
    return reply
      .header('Cache-Control', 'no-store')
      .header('Content-Disposition', 'attachment; filename="siteops-mail-archive.csv"')
      .type('text/csv; charset=utf-8')
      .send(mailArchiveCsv(records));
  });
  app.get('/api/audit-log', async req => auditLogList(req.query?.limit));
  app.patch('/api/settings', async req => {
    const schema = z.object({
      publicBaseUrl: z.string().url(),
      githubBackupRepo: z.string().max(255),
      githubBackupToken: z.string().max(500).optional(),
      backupBranch: z.string().min(1).max(191),
      backupMaxFileBytes: z.coerce.number().int().min(1048576).max(94371840),
      defaultBackupIntervalSeconds: z.coerce.number().int().min(900).max(2592000),
      defaultBackupMaxFiles: z.coerce.number().int().min(100).max(200000),
      defaultMonitorIntervalSeconds: z.coerce.number().int().min(30).max(86400),
      defaultMonitorFailureThreshold: z.coerce.number().int().min(1).max(20),
      defaultSslWarnDays: z.coerce.number().int().min(1).max(365),
      alertEmail: z.string().max(320),
      maxIncidentAlerts: z.coerce.number().int().min(1).max(10).optional(),
      mailRetentionDays: z.coerce.number().int().min(1).max(3650).optional(),
      webhook: z.string().max(2000),
      smtpHost: z.string().max(255),
      smtpPort: z.coerce.number().int().min(1).max(65535),
      smtpSecure: z.boolean(),
      smtpUser: z.string().max(255),
      smtpPassword: z.string().max(1000).optional(),
      smtpFrom: z.string().max(500),
      seoMaxPages: z.coerce.number().int().min(1).max(500),
      pageSpeedApiKey: z.string().max(1000).optional(),
      browserRunnerUrl: z.string().max(2000),
      browserRunnerToken: z.string().max(2000).optional()
    });
    return { ok: true, settings: await saveAppSettings(schema.parse(req.body)) };
  });
  app.post('/api/settings/github-test', async req => {
    const schema = z.object({
        githubBackupRepo: z.string().max(255).optional(),
        githubBackupToken: z.string().max(500).optional(),
        backupBranch: z.string().max(191).optional()
      }),
      x = schema.parse(req.body || {}),
      previous = { repo: cfg.githubBackupRepo, token: cfg.githubBackupToken, branch: cfg.backupBranch };
    try {
      if (x.githubBackupRepo !== undefined) cfg.githubBackupRepo = x.githubBackupRepo.trim().replace(/^\/+|\/+$/g, '');
      if (x.githubBackupToken) cfg.githubBackupToken = x.githubBackupToken;
      if (x.backupBranch) cfg.backupBranch = x.backupBranch.trim();
      resetBackupRepository();
      await ensureBackupRepository();
      const r = await gh('');
      return {
        ok: true,
        repository: r.full_name,
        private: r.private,
        defaultBranch: r.default_branch,
        branch: cfg.backupBranch
      };
    } finally {
      cfg.githubBackupRepo = previous.repo;
      cfg.githubBackupToken = previous.token;
      cfg.backupBranch = previous.branch;
      resetBackupRepository();
    }
  });
  app.post('/api/settings/alert-test', async (req, reply) => {
    if (!(cfg.webhook || (cfg.alertEmail && cfg.smtpHost)))
      throw new Error('Configure an alert email with SMTP or a webhook first');
    const deliveries = await sendAlert('TEST', 'SiteOps test notification from ' + cfg.publicBaseUrl, {
      source: 'test'
    });
    const ok = deliveries.length > 0 && deliveries.every(x => x.ok);
    return reply.code(ok ? 200 : 502).send({
      ok,
      deliveries,
      message: ok
        ? 'Alle konfigurierten Kanäle haben die Nachricht angenommen. Die endgültige Zustellung kann nicht bestätigt werden.'
        : 'Mindestens ein Benachrichtigungskanal hat die Testnachricht nicht angenommen.'
    });
  });
  app.post('/api/settings/pagespeed-test', async req => {
    const schema = z.object({ pageSpeedApiKey: z.string().max(1000).optional(), url: z.string().url() }),
      x = schema.parse(req.body || {}),
      previous = cfg.pageSpeedApiKey;
    try {
      if (x.pageSpeedApiKey) cfg.pageSpeedApiKey = x.pageSpeedApiKey;
      if (!cfg.pageSpeedApiKey) throw new Error('Kein PageSpeed API-Key konfiguriert');
      const probe = await fetch(x.url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
        headers: { 'User-Agent': cfg.seoUserAgent, accept: 'text/html,application/xhtml+xml' }
      });
      const type = (probe.headers.get('content-type') || '').toLowerCase();
      if (!probe.ok) throw new Error('Test-URL ist öffentlich nicht erfolgreich erreichbar: HTTP ' + probe.status);
      if (!type.includes('text/html') && !type.includes('application/xhtml+xml'))
        throw new Error(
          'Test-URL liefert kein HTML, sondern ' +
            (type || 'unbekannten MIME-Typ') +
            '. Verwende eine öffentliche Website ohne Login.'
        );
      return { ok: true, url: probe.url, result: await pageSpeedAudit(probe.url, 'mobile') };
    } finally {
      cfg.pageSpeedApiKey = previous;
    }
  });
  app.post('/api/settings/browser-runner-test', async req => {
    const schema = z.object({
        browserRunnerUrl: z.string().url(),
        browserRunnerToken: z.string().max(2000).optional()
      }),
      x = schema.parse(req.body || {});
    return {
      ok: true,
      result: await browserRunnerTest({
        url: x.browserRunnerUrl,
        token: x.browserRunnerToken || cfg.browserRunnerToken
      })
    };
  });
  app.get('/settings', async (_r, reply) => reply.type('text/html').send(settingsPage()));
  app.get('/mail-archive', async (req, reply) => {
    const filters = { ...mailFiltersSchema.parse(req.query || {}), limit: 50 };
    const rows = await mailService.search(filters);
    return reply
      .header('Cache-Control', 'no-store')
      .type('text/html')
      .send(
        page('Mailarchiv', renderMailArchive({ rows, filters, esc, fmtDateTime, retentionDays: cfg.mailRetentionDays }))
      );
  });
}
