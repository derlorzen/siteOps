import { icon } from './ui-icons.mjs';
import { escapeHtml, statusLabel, websiteRows, siteUrl, time, relativeTime } from '../public/website-rows.js';
export { escapeHtml, statusLabel, websiteRows };
const esc = escapeHtml;
export const emptyState = (title, description, action = '') =>
  `<div class="ui-empty"><strong>${esc(title)}</strong><p>${esc(description)}</p>${action}</div>`;
export const unavailableState = title =>
  `<div class="ui-feedback" role="status"><strong>${esc(title)}</strong><p>Die Daten sind gerade nicht verfügbar. Prüfe die Verbindung und lade die Ansicht erneut.</p><button type="button" class="ghost" data-reload>Erneut laden</button></div>`;
export const pageHeading = (title, description, actions = '') =>
  `<header class="ui-page-heading"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div><div class="actions">${actions}</div></header>`;
const day = value =>
  value && Number.isFinite(new Date(value).getTime())
    ? new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date(value))
    : 'Termin offen';
export function renderWebsiteList(data) {
  return (
    pageHeading('Websites', 'Überwachung und Projektzuordnung', '<a class="btn" href="/setup">Website hinzufügen</a>') +
    `<section class="ui-collection" id="websiteCollection"><form class="ui-toolbar" id="websiteFilters" role="search"><label>Websites durchsuchen<input name="query" type="search" maxlength="90" placeholder="Name, Domain, Kunde oder Projekt …" value="${esc(data.filters.query)}"></label><label>Status<select name="status">${[
      ['all', 'Alle Zustände'],
      ['attention', 'Handlungsbedarf'],
      ['online', 'Bestanden'],
      ['unknown', 'Status unbekannt'],
      ['paused', 'Überwachung aus']
    ]
      .map(
        ([key, label]) => `<option value="${key}"${data.filters.status === key ? ' selected' : ''}>${label}</option>`
      )
      .join('')}</select></label><label>Sortierung<select name="sort">${[
      ['name', 'Name'],
      ['status', 'Dringlichkeit'],
      ['checked', 'Letzte Prüfung']
    ]
      .map(([key, label]) => `<option value="${key}"${data.filters.sort === key ? ' selected' : ''}>${label}</option>`)
      .join(
        ''
      )}</select></label><button class="ghost" type="reset" id="websiteReset">Zurücksetzen</button><noscript><button type="submit">Anwenden</button></noscript></form><p class="ui-meta" id="websiteResultCount" role="status" aria-live="polite">${data.total} von ${data.total_sites} Websites</p><div id="websiteLoadError" hidden></div><div class="tablewrap"><table class="ui-data-table"><caption class="ui-sr-only">Verwaltete Websites mit Betriebszustand und Projektzuordnung</caption><thead><tr><th scope="col">Website</th><th scope="col">Letzte Prüfung</th><th scope="col">Kunde / Projekt</th><th scope="col">Nächster Schritt</th></tr></thead><tbody id="websiteRows">${websiteRows(data.items)}</tbody></table></div><div id="websiteEmpty"${data.items.length ? ' hidden' : ''}>${emptyState(data.total_sites ? 'Keine passenden Websites' : 'Die erste Website hinzufügen', data.total_sites ? 'Ändere den Suchbegriff oder setze den Statusfilter zurück.' : 'Verbinde eine bestehende Website oder bereite eine neue vor.', data.total_sites ? '<a href="/websites">Alle Websites anzeigen</a>' : '')}</div><div class="ui-pagination"><button type="button" class="ghost" id="websitePrevious"${data.filters.offset ? '' : ' disabled'}>Zurück</button><span id="websiteRange">${data.total ? data.filters.offset + 1 : 0}–${Math.min(data.filters.offset + data.items.length, data.total)} von ${data.total}</span><button type="button" class="ghost" id="websiteNext"${data.next_offset == null ? ' disabled' : ''}>Weitere Websites</button></div></section><script type="application/json" id="websiteInitialData">${JSON.stringify(data).replace(/</g, '\\u003c')}</script><script type="module" src="/assets/product-workspace.js"></script>`
  );
}

export function renderWorkHome(data) {
  const p = data.websites,
    c = p?.counts,
    tasks = Array.isArray(data.tasks) ? data.tasks : data.tasks?.tasks || [];
  const events = [
    ...new Map(
      (data.activity?.entries || [])
        .slice()
        .reverse()
        .map(x => [x.incident_id || x.id || x.kind + '|' + x.url + '|' + x.title, x])
    ).values()
  ].reverse();
  const box = (title, body, url, label, name) =>
    `<section class="hub-box"><div class="hub-head"><h2>${icon(name)}${esc(title)}</h2><a href="${url}">${label}</a></div>${body}</section>`;
  const line = (url, title, hint, action) =>
    `<a class="hub-item" href="${esc(url)}"><span><strong>${esc(title)}</strong><small>${esc(hint)}</small></span><span class="hub-end">${esc(action)}${icon('arrow')}</span></a>`;
  const issues = p?.items.filter(s => ['attention', 'unknown'].includes(s.status.code)) || [];
  const jobs = data.jobs?.jobs.filter(x => ['running', 'waiting'].includes(x.state));
  const states = [
    ['attention', 'Auffällig', 'var(--danger)'],
    ['online', 'Bestanden', 'var(--positive)'],
    ['unknown', 'Unbekannt', 'var(--warning)'],
    ['paused', 'Pausiert', 'var(--ink-muted)']
  ];
  const stamp = data.observed_at || new Date();
  const total = p?.total_sites || 0;
  let offset = 0;
  const chart =
    p &&
    `<div class="health-summary">
    <a class="health-ring" href="/websites" aria-label="Alle ${total} Websites">
      <i aria-hidden="true" style="background:${
        !total
          ? 'var(--line)'
          : 'conic-gradient(' +
            states
              .map(([key, , color]) => {
                const start = offset;
                offset += (100 * c[key]) / total;
                return color + ' ' + start + '% ' + offset + '%';
              })
              .join(',') +
            ')'
      }"></i><span><b>${total}</b>${total === 1 ? 'Website' : 'Websites'}</span>
    </a>
    <div>${states.map(([key, label, color]) => `<a class="hub-stat" href="/websites?status=${key}"><span><i style="background:${color}"></i>${label}</span><b>${c[key]}</b></a>`).join('')}</div>
  </div>`;
  const queue = !p
    ? unavailableState('Websites nicht verfügbar')
    : issues.length
      ? issues
          .map(
            site => `<a class="hub-item diagnosis-link" href="${siteUrl(site)}">
      <span><strong>${esc(site.name)}</strong><small>${esc(site.domain)} · ${esc(relativeTime(site.last_checked_at, stamp))}</small></span>
      ${statusLabel({ ...site.status, label: site.status.label + (site.http_status ? ' · HTTP ' + site.http_status : '') })}
      <span class="hub-end">Diagnose ${icon('arrow')}</span></a>`
          )
          .join('') +
        (c.attention + c.unknown > issues.length
          ? '<a class="queue-more" href="/websites?sort=status">Alle nach Dringlichkeit anzeigen</a>'
          : '')
      : !total
        ? emptyState(
            'Noch keine Websites',
            'Füge deine erste Website hinzu, um die Überwachung zu starten.',
            '<a href="/setup">Website hinzufügen</a>'
          )
        : total === c.paused
          ? emptyState(
              'Überwachung pausiert',
              'Für keine Website sind Prüfungen aktiv.',
              '<a href="/websites?status=paused">Pausierte Websites ansehen</a>'
            )
          : emptyState('Alle aktiven Websites erreichbar', 'Die letzten Prüfungen sind unauffällig.');
  return (
    pageHeading(
      'Arbeitszentrale',
      'Stand ' + time(stamp) + ' Uhr · Berlin',
      `<a class="btn ghost sync-action" href="/" aria-label="Aktualisieren">${icon('refresh')}<span>Aktualisieren</span></a>`
    ) +
    '<div class="hub-dashboard work-home"><div class="hub-grid"><div>' +
    box(
      'Was braucht Aufmerksamkeit?',
      queue + '<div id="fleetIssues" aria-live="polite"></div>',
      '/incidents',
      'Vorfälle',
      'alert'
    ) +
    box(
      'Nächste Aufgaben',
      data.sources.tasks.status !== 'available'
        ? unavailableState('Aufgaben konnten nicht geladen werden')
        : tasks
            .slice(0, 5)
            .map(t =>
              line(
                '/billing/projects/' + encodeURIComponent(t.project_id) + '?task=' + encodeURIComponent(t.id),
                t.name,
                [t.customer_name, t.project_name].filter(Boolean).join(' · '),
                day(t.due_date)
              )
            )
            .join('') || emptyState('Keine fälligen Aufgaben', 'Plane deine nächsten Schritte im Projekt.'),
      '/billing',
      'Projekte',
      'check'
    ) +
    box(
      'Letzte Aktivitäten',
      data.sources.activity.status !== 'available'
        ? unavailableState('Aktivitäten konnten nicht geladen werden')
        : events
            .slice(0, 5)
            .map(x => line(x.url, x.title, x.description, relativeTime(x.occurred_at, stamp)))
            .join('') || emptyState('Noch keine Aktivitäten', 'Hier erscheinen die letzten Änderungen.'),
      '/billing/activity',
      'Verlauf',
      'clock'
    ) +
    '</div><div>' +
    (chart ? box('Überwachung', chart, '/websites', 'Websites', 'pulse') : '') +
    box(
      'Betrieb',
      `<a class="hub-item" id="fleetMetric" href="/lorzobase#backup" aria-busy="true"><span>Geprüfte Backups<small>LorzoBase · Nachweise laden</small></span><strong>–</strong></a>` +
        line(
          '/jobs',
          'Aufträge',
          data.jobs?.missing.length ? 'Teilweise verfügbar' : 'Laufend und geplant',
          jobs?.length ?? '–'
        ) +
        line('/backups?view=attention', 'Sicherungen', 'Website-Backups', 'Prüfen') +
        line('/updates', 'Updates', 'Laufzeiten und Pakete', 'Versionen') +
        line('/billing/invoices', 'Rechnungen', 'Offene Rechnungen', data.invoices ?? '–'),
      '/infrastructure',
      'Infrastruktur',
      'jobs'
    ) +
    '<section class="hub-box" id="homeRecent" hidden><h2>Zuletzt geöffnet</h2><div></div></section></div></div></div>'
  );
}
