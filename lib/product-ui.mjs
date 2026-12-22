import { escapeHtml, statusLabel, websiteRows, siteUrl, time } from '../public/website-rows.js';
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
    pageHeading(
      'Websites',
      'Zustand prüfen, Probleme bearbeiten und im Projekt weiterarbeiten.',
      '<a class="btn" href="/setup">Website hinzufügen</a>'
    ) +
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
      )}</select></label><button class="ghost" type="submit">Anwenden</button></form><p class="ui-meta" id="websiteResultCount" role="status" aria-live="polite">${data.total} von ${data.total_sites} Websites</p><div id="websiteLoadError" hidden></div><div class="tablewrap"><table class="ui-data-table"><caption class="ui-sr-only">Verwaltete Websites mit Betriebszustand und Projektzuordnung</caption><thead><tr><th scope="col">Website</th><th scope="col">Letzte Prüfung</th><th scope="col">Kunde / Projekt</th><th scope="col">Nächster Schritt</th></tr></thead><tbody id="websiteRows">${websiteRows(data.items)}</tbody></table></div><div id="websiteEmpty"${data.items.length ? ' hidden' : ''}>${emptyState(data.total_sites ? 'Keine passenden Websites' : 'Die erste Website hinzufügen', data.total_sites ? 'Ändere den Suchbegriff oder setze den Statusfilter zurück.' : 'Verbinde eine bestehende Website oder bereite eine neue vor.', '<a href="/setup">Website hinzufügen</a>')}</div><div class="ui-pagination"><button type="button" class="ghost" id="websitePrevious"${data.filters.offset ? '' : ' disabled'}>Zurück</button><span id="websiteRange">${data.total ? data.filters.offset + 1 : 0}–${Math.min(data.filters.offset + data.items.length, data.total)} von ${data.total}</span><button type="button" class="ghost" id="websiteNext"${data.next_offset == null ? ' disabled' : ''}>Weitere Websites</button></div></section><script type="application/json" id="websiteInitialData">${JSON.stringify(data).replace(/</g, '\\u003c')}</script><script type="module" src="/assets/product-workspace.js"></script>`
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
  const card = (url, title, value, hint, extra = '') =>
    `<a href="${url}" class="hub-metric" ${extra}><span>${title}</span><strong>${value}</strong><small>${hint}</small></a>`;
  const box = (title, body, url, label = 'Alle ansehen') =>
    `<section class="hub-box"><div class="hub-head"><h2>${title}</h2><a href="${url}">${label}</a></div>${body}</section>`;
  const line = (url, title, hint, action, tone = 'neutral') =>
    `<a class="hub-item" href="${esc(url)}"><span><strong>${esc(title)}</strong><small>${esc(hint)}</small></span><span class="hub-end">${statusLabel({ label: action, tone })}<span aria-hidden="true">→</span></span></a>`;
  const issues = p?.items.filter(s => ['attention', 'unknown'].includes(s.status.code)) || [];
  const jobs = data.jobs?.jobs.filter(x => ['running', 'waiting'].includes(x.state));
  const states = [
    ['online', 'Bestanden', 'var(--positive)'],
    ['attention', 'Auffällig', 'var(--danger)'],
    ['unknown', 'Unbekannt', 'var(--warning)'],
    ['paused', 'Pausiert', 'var(--ink-muted)']
  ];
  return (
    pageHeading(
      'Arbeitszentrale',
      'Stand ' + time(data.observed_at || new Date()) + ' Uhr · Berlin',
      '<a class="btn ghost" href="/">Aktualisieren</a>'
    ) +
    '<div class="hub-dashboard"><div class="hub-metrics">' +
    (p
      ? card(
          '/websites?status=attention',
          'Auffällige Websites',
          c.attention,
          'Prüfergebnisse ansehen',
          c.attention ? 'data-alert' : ''
        ) +
        card(
          '/websites?sort=status',
          'Prüfungen bestanden',
          c.online + ' / ' + (p.total_sites - c.paused),
          c.paused + ' pausiert · ' + c.unknown + ' unbekannt'
        )
      : unavailableState('Website-Zustand nicht verfügbar')) +
    card('/lorzobase#backup', 'Geprüfte Backups', '–', 'LorzoBase · Nachweise laden', 'id="fleetMetric"') +
    '</div><div class="hub-grid"><div>' +
    box(
      'Was braucht Aufmerksamkeit?',
      (!p
        ? unavailableState('Websites konnten nicht geladen werden')
        : issues.length
          ? issues
              .map(s =>
                line(
                  siteUrl(s),
                  s.name + ' · ' + s.status.label,
                  s.domain +
                    ' · ' +
                    (s.http_status ? 'HTTP ' + s.http_status : 'HTTP-Status fehlt') +
                    ' · ' +
                    time(s.last_checked_at),
                  'Diagnose',
                  s.status.tone
                )
              )
              .join('')
          : emptyState(
              'Keine aktuellen Fehlermeldungen',
              p.total_sites === c.paused ? 'Keine aktive Überwachung.' : 'Die aktuellen Prüfungen sind unauffällig.'
            )) + '<div id="fleetIssues" aria-live="polite"></div>',
      '/incidents',
      'Vorfälle'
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
                t.customer_name + ' · ' + t.project_name,
                day(t.due_date)
              )
            )
            .join('') || emptyState('Keine fälligen Aufgaben', 'Plane deine nächsten Schritte im Projekt.'),
      '/billing',
      'Projekte'
    ) +
    box(
      'Letzte Aktivitäten',
      data.sources.activity.status !== 'available'
        ? unavailableState('Aktivitäten konnten nicht geladen werden')
        : events
            .slice(0, 5)
            .map(x => line(x.url, x.title, x.description, time(x.occurred_at)))
            .join('') || emptyState('Noch keine Aktivitäten', 'Hier erscheinen die letzten Änderungen.'),
      '/billing/activity',
      'Verlauf'
    ) +
    '</div><div>' +
    (p
      ? box(
          p.total_sites + ' Websites',
          '<div class="hub-bar" aria-hidden="true">' +
            states.map(([k, , color]) => '<i style="flex:' + c[k] + ';background:' + color + '"></i>').join('') +
            '</div>' +
            states
              .map(
                ([k, name, color]) =>
                  '<a class="hub-stat" href="/websites?status=' +
                  k +
                  '"><span><i style="background:' +
                  color +
                  '"></i>' +
                  name +
                  '</span><b>' +
                  c[k] +
                  '</b></a>'
              )
              .join(''),
          '/websites'
        )
      : '') +
    box(
      'Betrieb',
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
      'Infrastruktur'
    ) +
    '<section class="hub-box" id="homeRecent" hidden><h2>Zuletzt geöffnet</h2><div></div></section></div></div></div>'
  );
}
