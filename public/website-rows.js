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

export function websiteRows(items) {
  return items
    .map(
      site =>
        `<tr><td data-label="Website"><a class="ui-identity" href="${siteUrl(site)}">${esc(site.name)}</a><small>${esc(site.domain)}</small></td><td data-label="Status">${statusLabel(site.status)}<small>${site.http_status ? 'HTTP ' + esc(site.http_status) + ' · ' : ''}${esc(time(site.last_checked_at))}</small></td><td data-label="Kunde / Projekt">${site.project_id ? `<a href="/billing/projects/${encodeURIComponent(site.project_id)}">${esc(site.project_name)}</a><small>${esc(site.customer_name)}</small>` : '<span class="ui-muted">Eigenständige Website</span>'}</td><td data-label="Nächster Schritt"><a class="ui-row-action" href="${siteUrl(site)}">${site.status.code === 'attention' ? 'Problem prüfen' : site.status.code === 'unknown' ? 'Status prüfen' : 'Website öffnen'} <span aria-hidden="true">→</span></a></td></tr>`
    )
    .join('');
}
