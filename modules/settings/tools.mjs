import * as z from 'zod/v4';
import { aiLimitsSchema } from '../../lib/ai-usage.mjs';
import { aiUsage, mailService } from '../core/services.mjs';
import { toolText } from '../mcp/context.mjs';
import { oauthConnections } from '../oauth/tokens.mjs';
import { auditLogList } from './audit.mjs';
import { mailFiltersSchema } from './mail.mjs';
import { saveAppSettings, publicSettings } from './settings.mjs';

export function registerSettingsTools(registerTool) {
  registerTool(
    'ai_usage_get',
    {
      description:
        'Gemessene Video-Suite-Nutzung, konfigurierte Monatslimits und Kostenschätzungen lesen. Tatsächliche Anbieterrechnungen und Runner-Sprachausgabe sind nicht enthalten.',
      inputSchema: z.object({}),
      _siteops: { module: 'ai', service: 'ai.overview', ui: '/ai', access: 'read', approval: false }
    },
    async () => toolText(await aiUsage.overview())
  );
  registerTool(
    'ai_limits_update',
    {
      description:
        'Monatslimits und eigene Modellpreise für künftige Video-Suite-Anfragen ändern. Ohne bekannten Modellpreis werden Anfragen bei aktivem Kostenlimit blockiert. Persönliche Freigabe erforderlich.',
      inputSchema: aiLimitsSchema,
      _siteops: { module: 'ai', service: 'ai.configure', ui: '/ai', access: 'write', approval: true }
    },
    async input => toolText(await aiUsage.configure(input))
  );
  registerTool(
    'mail_archive_list',
    {
      description:
        'Versandprotokoll mit Empfängern, Betreff, Zeitpunkt, SMTP-Status und Referenzen lesen; keine Inhalte oder Anhänge.',
      inputSchema: mailFiltersSchema,
      _siteops: {
        module: 'settings',
        service: 'mailArchive.search',
        ui: '/mail-archive',
        access: 'read',
        approval: false
      }
    },
    async filters => toolText(await mailService.search(filters))
  );
  registerTool(
    'audit_log_list',
    {
      description:
        'Letzte sicherheitsrelevante Aufrufe mit verantwortlichem Benutzer, Client und protokolliertem Ergebnis lesen. Keine Tokens oder Anfrageinhalte.',
      inputSchema: z.object({ limit: z.number().int().min(1).max(100).default(40) }),
      _siteops: { module: 'mcp', service: 'audit.list', ui: '/mcp-info', access: 'read', approval: false }
    },
    async ({ limit }) => toolText(await auditLogList(limit))
  );
  registerTool(
    'mcp_connections_list',
    {
      description:
        'Autorisierte MCP-Verbindungen und serverseitige Tokenzustände ohne Tokenwerte lesen, inklusive gewährter Scopes (canWrite = siteops:write). Bestätigt keine gerade aktive externe Sitzung.',
      inputSchema: z.object({}),
      _siteops: { module: 'mcp', service: 'oauth.connections', ui: '/mcp-info', access: 'read', approval: false }
    },
    async () => toolText(await oauthConnections())
  );
  registerTool(
    'settings_update_defaults',
    {
      description:
        'Zulässige Standardwerte für neue Websites ändern. Zugangsdaten, OAuth-Endpunkte und Benachrichtigungsempfänger werden ausschließlich im Dashboard verwaltet.',
      inputSchema: z
        .object({
          defaultBackupIntervalSeconds: z.number().int().min(900).max(2592000).optional(),
          defaultBackupMaxFiles: z.number().int().min(100).max(200000).optional(),
          defaultMonitorIntervalSeconds: z.number().int().min(30).max(86400).optional(),
          defaultMonitorFailureThreshold: z.number().int().min(1).max(20).optional(),
          defaultSslWarnDays: z.number().int().min(1).max(365).optional(),
          seoMaxPages: z.number().int().min(1).max(500).optional()
        })
        .refine(value => Object.keys(value).length > 0, 'Mindestens einen Standardwert angeben.'),
      _siteops: {
        module: 'settings',
        service: 'settings.saveAppSettings',
        ui: '/settings#defaults',
        access: 'write',
        approval: false
      }
    },
    async input => toolText(await saveAppSettings(input))
  );
  registerTool(
    'settings_get',
    { description: 'Get redacted global SiteOps settings. Secrets are never returned.', inputSchema: z.object({}) },
    async () => toolText(publicSettings())
  );
}
