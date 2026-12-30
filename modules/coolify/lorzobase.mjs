import { registerLorzoBase } from '../../lib/lorzobase.mjs';
import { cfg } from '../core/config.mjs';
import { db, locks } from '../core/database.mjs';
import { page } from '../core/page.mjs';
import { decrypt } from '../core/secrets.mjs';
import { sendAlert } from '../monitoring/alerts.mjs';
import { storeSetting } from '../settings/settings.mjs';

export function registerLorzoBaseArea(app) {
  return registerLorzoBase(app, {
    db,
    locks,
    decrypt,
    storeSetting,
    page,
    sendAlert,
    alertsConfigured: () => cfg.webhook || (cfg.alertEmail && cfg.smtpHost),
    maxAlerts: () => cfg.maxIncidentAlerts,
    publicUrl: () => cfg.publicBaseUrl
  });
}
