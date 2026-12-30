export const escapeHtml = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const esc = escapeHtml;
export const statusLabel = state =>
  `<span class="ui-status" data-tone="${esc(state.tone || 'neutral')}">${esc(state.label)}</span>`;
export const siteUrl = site => '/sites/' + encodeURIComponent(site.slug);
export const time = value =>
  value
    ? new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }).format(
        new Date(value)
      )
    : 'Noch keine Prüfung';

const berlinDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' });
export function relativeTime(value, reference = new Date()) {
  const stamp = new Date(value),
    now = new Date(reference);
  if (!value || !Number.isFinite(stamp.getTime())) return 'Noch keine Prüfung';
  const elapsed = now - stamp;
  if (elapsed < 0 || !Number.isFinite(elapsed)) return time(stamp);
  if (elapsed < 60000) return 'Gerade eben';
  if (elapsed < 3600000) return 'Vor ' + Math.floor(elapsed / 60000) + ' Min.';
  const days = (Date.parse(berlinDay.format(now)) - Date.parse(berlinDay.format(stamp))) / 86400000;
  return days <= 1 ? (days ? 'Gestern, ' : 'Heute, ') + time(stamp).slice(-5) : time(stamp);
}

export function websiteRows(items) {
  return items
    .map(
      site =>
        `<tr><td data-label="Website"><a class="ui-identity" href="${siteUrl(site)}">${esc(site.name)}</a><small>${esc(site.domain)}</small></td><td data-label="Status">${statusLabel(site.status)}<small>${site.http_status ? 'HTTP ' + esc(site.http_status) + ' · ' : ''}${esc(relativeTime(site.last_checked_at))}</small></td><td data-label="Kunde / Projekt">${site.project_id ? `<a href="/billing/projects/${encodeURIComponent(site.project_id)}">${esc(site.project_name)}</a><small>${esc(site.customer_name)}</small>` : '<span class="ui-muted">Eigenständige Website</span>'}</td><td data-label="Nächster Schritt"><a class="ui-row-action" href="${siteUrl(site)}">${site.status.code === 'attention' ? 'Problem prüfen' : site.status.code === 'unknown' ? 'Status prüfen' : 'Website öffnen'} <span aria-hidden="true">→</span></a></td></tr>`
    )
    .join('');
}
