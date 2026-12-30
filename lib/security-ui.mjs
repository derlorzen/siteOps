import { pageHeading, emptyState, escapeHtml as esc } from './product-ui.mjs';
import { relativeTime, time } from '../public/website-rows.js';

const types = {
  config: 'Konfiguration & Git',
  archive: 'Backup-Dateien',
  admin: 'Admin-Pfade',
  login: 'Anmeldefehler',
  tripwire: 'Köderlink'
};
const n = value => Number(value || 0).toLocaleString('de-DE');
const count = row => Object.keys(types).reduce((sum, key) => sum + Number(row?.[key + '_hits'] || 0), 0);
const url = (site, days) => '/security?days=' + days + (site ? '&amp;site=' + encodeURIComponent(site) : '');
function connection(site) {
  if (site.id === 'local') return 'Intern aktiv';
  if (!site.enabled) return site.source ? 'Deaktiviert' : 'Nicht verbunden';
  if (!site.seen) return 'Wartet auf erste Meldung';
  return site.age >= 24 ? 'Seit 24 h ohne Meldung' : 'Verbunden';
}
function controls(site) {
  if (site.id === 'local') return '';
  const button = (action, label) =>
    '<button type="button" class="ghost" data-security="' +
    action +
    '" data-site="' +
    esc(site.id) +
    '"' +
    (action === 'issue' ? '' : ' data-hold-action="Anschluss wirklich ändern?"') +
    '>' +
    label +
    '</button>';
  return (
    '<details class="security-install"><summary>Modul verwalten</summary><p>Die Datei enthält den Zugang nur für ' +
    esc(site.domain) +
    '. Privat verwahren. PHP 8.3, cURL, HTTPS und Schreibrechte im privaten Ordner sind erforderlich.</p>' +
    (site.enabled
      ? '<p>Eine neue Datei oder das Abschalten macht den bisherigen Zugang sofort ungültig. Zur Bestätigung 1,2 Sekunden halten.</p><div class="actions">' +
        button('rotate', 'Zugang erneuern') +
        button('disable', 'Deaktivieren') +
        '</div>'
      : button('issue', 'Moduldatei erstellen')) +
    '<p role="status"></p></details>'
  );
}
export function renderSecurity({ days, sources, selected, stats, logs, trend }) {
  const bySource = new Map(sources.filter(x => x.source).map(x => [x.source, x]));
  const totals = new Map(stats.map(x => [x.source_id, x]));
  const visible = (selected ? [selected] : [...sources]).sort(
    (a, b) => count(totals.get(b.source)) - count(totals.get(a.source))
  );
  const hits = stats.reduce((v, row) => v + count(row), 0);
  const throttled = stats.reduce((v, row) => v + Number(row.limited_hits || 0), 0);
  const live = visible.filter(x => x.id === 'local' || (x.enabled && x.seen && x.age < 24)).length;
  const buckets = Array.from({ length: days === 1 ? 24 : days }, (_, i) =>
    Number(trend.find(t => Number(t.bucket) === i)?.hits || 0)
  ).reverse();
  const max = Math.max(1, ...buckets);
  const options = sources
    .map(
      s => '<option value="' + esc(s.id) + '"' + (s === selected ? ' selected' : '') + '>' + esc(s.name) + '</option>'
    )
    .join('');
  const selection = selected?.id;
  return (
    pageHeading(
      'Sicherheit',
      'Verdächtige Anfragen und Verbindungsstatus',
      '<a class="btn" href="' + url(selection, days) + '">Aktualisieren</a>'
    ) +
    `<div class="security-center">
    <form class="security-filter" action="/security"><label>Website<select name="site"><option value="">Alle Websites</option>${options}</select></label>
    <label>Zeitraum<select name="days">${[1, 7, 30].map(v => '<option value="' + v + '"' + (v === days ? ' selected' : '') + '>' + (v === 1 ? '24 Stunden' : v + ' Tage') + '</option>').join('')}</select></label>
    <button class="ghost">Anzeigen</button>${selected ? '<a href="' + url('', days) + '">Alle Websites</a>' : ''}</form>
    <div class="security-insights">
      <section><h2>Verdächtige Anfragen</h2><strong data-counter>${n(hits)}</strong>
      <p>${n(throttled)} davon zusätzlich begrenzt</p>
      <div class="security-trend" role="img" aria-label="${days === 1 ? 'Stündliche' : 'Tägliche'} Treffer von links nach rechts, aktueller Zeitraum rechts. ${buckets.join(', ')}">${buckets.map((v, i) => '<i title="' + (buckets.length - 1 - i) + ' ' + (days === 1 ? 'Stunden' : 'Tage') + ' zurück · ' + n(v) + ' Treffer" style="--bar:' + Math.round((v / max) * 100) + '%"' + (v ? ' class="has-hits"' : '') + '></i>').join('')}</div>
      <div class="security-axis"><span>Vor ${days === 1 ? '24 Stunden' : days + ' Tagen'}</span><span>Jetzt</span></div></section>
      <section><h2>Nach Kategorie</h2><dl>${Object.entries(types)
        .map(
          ([key, title]) =>
            '<div><dt>' +
            title +
            '</dt><dd>' +
            n(stats.reduce((v, r) => v + Number(r[key + '_hits'] || 0), 0)) +
            '</dd></div>'
        )
        .join('')}</dl></section>
    </div>
    <section><h2>Website-Anschlüsse</h2><p>${live} von ${visible.length} aktiv oder mit Meldung innerhalb von 24 Stunden. Ohne Meldungen ist keine Aussage über den Schutz möglich.</p>
    <ul class="security-sites">${visible
      .map(site => {
        const stats = totals.get(site.source);
        return (
          '<li><div><a href="' +
          url(site.id, days) +
          '">' +
          esc(site.name) +
          '</a><small>' +
          esc(site.domain) +
          '</small></div><div>' +
          connection(site) +
          '<small>' +
          (site.id === 'local'
            ? 'Direkt in SiteOps'
            : site.seen
              ? 'Zuletzt ' + esc(relativeTime(Number(site.seen) * 1000))
              : '') +
          '</small></div><b>' +
          (stats || site.seen || site.id === 'local' ? n(count(stats)) + ' Treffer' : '—') +
          '</b>' +
          controls(site) +
          '</li>'
        );
      })
      .join('')}</ul>
    <details class="security-help"><summary>Einrichtung für LorzCMS und andere PHP-Websites</summary>
      <ol><li>Bei der gewünschten Website „Modul verwalten“ öffnen und die persönliche Moduldatei herunterladen. Der Schlüssel ist nur in diesem Download verfügbar.</li>
      <li>Bei LorzCMS ab 3.9.0 als <code>config/siteops-security.php</code> außerhalb des öffentlichen Verzeichnisses ablegen. Bei anderen PHP-Websites die Datei im privaten Ordner speichern und im Einstiegsskript mit <code>require_once dirname(__DIR__).'/private/siteops-security.php'&#59;</code> laden. Pfad an die Installation anpassen.</li>
      <li>Die Website einmal aufrufen und hier aktualisieren. Bei weiteren Aufrufen folgt spätestens nach sechs Stunden ein neues Lebenszeichen. Nur Anfragen, die PHP erreichen, werden erfasst. Eine vorgeschaltete Firewall kann bereits vorher blockieren.</li>
      <li>Zum Abschalten Zugang deaktivieren und Einbindung sowie Datei auf der Website entfernen.</li></ol></details></section>
    <section><h2>Ereignisprotokoll</h2><p>Gruppiert nach Eingang in SiteOps. Ein Treffer ist kein Nachweis eines Einbruchs. Die Statistik enthält keine Besucher-IP und keine eingegebenen Daten.</p>
    ${
      !logs.length
        ? emptyState('Keine Treffer gemeldet', 'Für diese Auswahl liegen keine Ereignisse vor.')
        : `<ol class="security-log">${logs
            .map(
              row =>
                '<li><time>' +
                esc(time(Number(row.stamp) * 1000)) +
                '</time><strong>' +
                esc(bySource.get(row.source_id)?.name || 'Abgemeldeter Anschluss') +
                '</strong><span>' +
                Object.entries(types)
                  .filter(([key]) => Number(row[key + '_hits']))
                  .map(([key, label]) => n(row[key + '_hits']) + ' × ' + label)
                  .join(' · ') +
                (Number(row.limited_hits) ? ' · davon ' + n(row.limited_hits) + ' begrenzt' : '') +
                '</span></li>'
            )
            .join('')}</ol><small>Bis zu 100 aktuelle Gruppen aus maximal 30 Tagen.</small>`
    }
    </section></div><script src="/assets/security-center.js" defer></script>`
  );
}
