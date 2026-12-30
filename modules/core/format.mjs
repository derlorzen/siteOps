import crypto from 'node:crypto';

export const hash = value => crypto.createHash('sha256').update(value).digest('hex');
export const esc = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[c]
  );
// The dashboard is rendered server-side, so a bare toLocaleString('de-DE') would use the
// server process's own timezone (UTC on most hosting) rather than German local time - the
// locale only controls date/number formatting, not the offset applied. Pin the timezone
// explicitly so displayed times are correct regardless of what TZ the host happens to run.
const DASHBOARD_TIME_ZONE = 'Europe/Berlin';
export const fmtDateTime = value => new Date(value).toLocaleString('de-DE', { timeZone: DASHBOARD_TIME_ZONE });
export const fmtDate = (value = new Date()) =>
  new Date(value).toLocaleDateString('de-DE', { timeZone: DASHBOARD_TIME_ZONE });
