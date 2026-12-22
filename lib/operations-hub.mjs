import { escapeHtml as e, pageHeading, emptyState, unavailableState } from './product-ui.mjs';
import { diagnose } from './monitor-diagnosis.mjs';
import { operationState, changeLabel } from './operation-status.mjs';
import { readFile } from 'node:fs/promises';
import { statfs } from 'node:fs/promises';
import { freemem, totalmem, loadavg, availableParallelism } from 'node:os';
const encode = encodeURIComponent;
const date = x =>
  x ? new Date(x).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Berlin' }) : '–';
const link = (href, title, sub, label = '', tone = 'neutral') =>
  `<a class="hub-item" href="${e(href)}"><span><strong>${e(title)}</strong><small>${e(sub)}</small></span><span class="hub-end"><span class="ui-status" data-tone="${tone}">${e(label)}</span><span aria-hidden="true">→</span></span></a>`;
const box = (title, body) => `<section class="hub-box"><h2>${e(title)}</h2>${body}</section>`;
const row = (title, sub, label) =>
  `<div class="hub-item"><span><strong>${e(title)}</strong><small>${e(sub)}</small></span><b>${e(label)}</b></div>`;
const blank = () => emptyState('Keine passenden Einträge', 'Für diese Auswahl liegen keine Daten vor.');
const nav = (path, selected, choices) =>
  '<nav aria-label="Ansicht filtern" class="hub-tabs">' +
  choices
    .map(([key, name]) => `<a href="${path}?view=${key}" ${key === selected ? 'aria-current="page"' : ''}>${name}</a>`)
    .join('') +
  '</nav>';
const site = x => '/sites/' + encode(x.slug);
const sources = [
  [
    'Sicherung',
    "SELECT j.id,IF(j.state IN ('waiting','running') AND TIMESTAMPDIFF(SECOND,j.heartbeat_at,NOW())>120,'unknown',j.state) state,j.created_at stamp,s.name,s.slug FROM backup_jobs j LEFT JOIN sites s ON s.id=CONVERT(j.site_id USING utf8mb4) COLLATE utf8mb4_unicode_ci",
    x => (x.slug ? site(x) + '#backups' : '/backups')
  ],
  [
    'Deployment',
    "SELECT id,IF(state='planned' AND approved_at IS NULL AND expires_at<=NOW(),'expired',state) state,updated_at stamp,domain name FROM coolify_deployments",
    x => '/coolify#installation-' + encode(x.id)
  ],
  [
    'LorzCMS',
    'SELECT j.id,j.state,j.created_at stamp,s.name FROM cms_jobs j JOIN cms_installations c ON c.id=j.installation_id JOIN sites s ON s.id=c.site_id',
    () => '/lorzcms/jobs'
  ],
  [
    'SEO',
    "SELECT j.id,IF(j.status='running' AND j.started_at<NOW()-INTERVAL 24 HOUR,'stale',j.status) state,j.started_at stamp,s.name,s.slug FROM seo_runs j JOIN sites s ON s.id=j.site_id",
    x => site(x) + '/seo'
  ],
  [
    'Video',
    "SELECT id,status state,updated_at stamp,title name FROM video_studio_jobs WHERE status<>'draft'",
    () => '/video-suite#production'
  ],
  [
    'Änderung',
    'SELECT j.id,j.status state,j.created_at stamp,s.name,s.slug FROM changes j JOIN sites s ON s.id=j.site_id',
    x => site(x) + '#backups'
  ]
];
const labels = {
  waiting: 'Wartet',
  running: 'Läuft',
  completed: 'Abgeschlossen',
  failed: 'Prüfen',
  cancelled: 'Abgebrochen',
  unknown: 'Status offen'
};
export function jobState(state) {
  return (
    {
      expired: 'cancelled',
      stale: 'unknown',
      applied: 'completed',
      deployed: 'completed',
      deployed_unhealthy: 'failed',
      deploy_triggered: 'unknown',
      rolled_back: 'completed',
      waiting: 'waiting',
      online: 'completed',
      success: 'completed',
      ready: 'completed',
      verifying: 'running',
      needs_attention: 'failed',
      planned: 'waiting',
      needs_input: 'waiting'
    }[state] || operationState({ state }).status
  );
}
export async function collectJobs(db) {
  const parts = await Promise.allSettled(
    sources.map(async ([type, query, url]) => {
      const [rows] = await db.query(
        'SELECT * FROM (' +
          query +
          ") recent ORDER BY CASE WHEN state IN ('running','waiting','verifying','processing','rendering','queued','deploying','pending','needs_attention','needs_input','planned') THEN 0 WHEN state IN ('failed','error','unknown','stale','deployed_unhealthy','deploy_triggered') THEN 1 ELSE 2 END,stamp DESC LIMIT 100"
      );
      return rows.map(x => ({
        type,
        name: x.name || 'Entfernte Website',
        state: jobState(x.state),
        raw: x.state,
        stamp: x.stamp,
        href: url(x)
      }));
    })
  );
  return {
    jobs: parts.flatMap(p => p.value || []).sort((a, b) => new Date(b.stamp) - new Date(a.stamp)),
    missing: parts.flatMap((p, i) => (p.status === 'rejected' ? [sources[i][0]] : []))
  };
}
async function jobsView(db, view) {
  const data = await collectJobs(db),
    choices = [
      ['active', 'Laufend & geplant'],
      ['failed', 'Prüfen (' + data.jobs.filter(x => ['failed', 'unknown'].includes(x.state)).length + ')'],
      ['done', 'Beendet'],
      ['all', 'Alle']
    ];
  if (!choices.some(([key]) => key === view))
    view = data.jobs.some(x => ['waiting', 'running'].includes(x.state))
      ? 'active'
      : data.jobs.some(x => ['failed', 'unknown'].includes(x.state))
        ? 'failed'
        : 'done';
  const shown = data.jobs.filter(
    x =>
      view === 'all' ||
      (view === 'active'
        ? ['waiting', 'running']
        : view === 'failed'
          ? ['failed', 'unknown']
          : ['completed', 'cancelled']
      ).includes(x.state)
  );
  return (
    pageHeading(
      'Aufträge',
      'Je Bereich bis zu 100 Vorgänge. Laufende Aufträge und Fehler haben Vorrang.',
      '<a class="btn ghost" href="?view=' + view + '">Aktualisieren</a>'
    ) +
    nav('/jobs', view, choices) +
    (data.missing.length ? unavailableState(data.missing.join(', ') + ' nicht verfügbar') : '') +
    box(
      shown.length + ' Vorgänge',
      shown
        .map(x =>
          link(
            x.href,
            x.name,
            x.type + ' · ' + date(x.stamp),
            x.type === 'Änderung' && changeLabel(x.raw) !== x.raw
              ? changeLabel(x.raw)
              : x.raw === 'expired'
                ? 'Plan abgelaufen'
                : x.raw === 'stale'
                  ? 'Seit über 24 h offen'
                  : labels[x.state],
            ['failed', 'unknown'].includes(x.state) ? 'danger' : x.state === 'completed' ? 'positive' : 'neutral'
          )
        )
        .join('') || blank()
    )
  );
}
export function backupHealth(x, now = Date.now()) {
  if (x.deployment_mode === 'coolify') return ['external', 'Extern verwaltet', 'neutral'];
  if (!x.enabled || !x.backup_enabled) return ['paused', 'Pausiert', 'neutral'];
  if (x.failed) return ['attention', 'Fehler', 'danger'];
  if (
    !x.saved ||
    !Number.isFinite(new Date(x.saved).getTime()) ||
    new Date(x.saved).getTime() > now ||
    !(x.backup_interval_seconds > 0)
  )
    return ['attention', 'Kein Nachweis', 'warning'];
  if (now - new Date(x.saved).getTime() > Number(x.backup_interval_seconds) * 1000)
    return ['attention', 'Überfällig', 'warning'];
  return ['ok', 'Gesichert', 'positive'];
}
async function backupsView(db, view) {
  const choices = [
    ['all', 'Alle'],
    ['attention', 'Prüfen'],
    ['ok', 'Gesichert'],
    ['paused', 'Pausiert'],
    ['external', 'Extern']
  ];
  if (!choices.some(([key]) => key === view)) view = 'all';
  const [rows] = await db.query(
    `SELECT s.slug,s.name,s.domain,s.enabled,s.deployment_mode,s.backup_enabled,s.backup_interval_seconds,bs.last_success_at saved,IF(COALESCE(bs.last_error,'')='',0,1) failed,bs.last_attempt_at attempted FROM sites s LEFT JOIN backup_state bs ON bs.site_id=s.id ORDER BY s.name`
  );
  const list = rows
    .map(x => ({ x, state: backupHealth(x) }))
    .filter(({ state }) => view === 'all' || view === state[0])
    .sort((a, b) => Number(b.state[0] === 'attention') - Number(a.state[0] === 'attention'));
  return (
    pageHeading(
      'Sicherungen',
      'Automatische Website-Sicherungen nach Zeitplan. Ein erfolgreicher Lauf belegt noch keine Wiederherstellung.',
      '<a class="btn" href="/lorzobase#backup">Datenbank-Backups prüfen</a>'
    ) +
    nav('/backups', view, choices) +
    box(
      list.length + ' Websites',
      list
        .map(({ x, state }) =>
          link(
            site(x) + (state[0] === 'external' ? '#settings' : '#backups'),
            x.name,
            x.domain +
              (state[0] === 'external'
                ? ' · Coolify'
                : ' · Letzter Erfolg ' + date(x.saved) + ' · Versuch ' + date(x.attempted)),
            state[1],
            state[2]
          )
        )
        .join('') || blank()
    )
  );
}
async function incidentsView(db, view) {
  const closed = view === 'closed',
    [rows] = await db.query(
      `SELECT i.id,i.created_at,i.resolved_at,s.name,s.domain,s.enabled,s.monitor_enabled,COALESCE(ev.details,i.details) details FROM incidents i JOIN sites s ON s.id=i.site_id LEFT JOIN incident_events ev ON ev.id=(SELECT id FROM incident_events WHERE incident_id=i.id AND event_type IN ('check_failed','opened') ORDER BY created_at DESC,id DESC LIMIT 1) WHERE i.status=? ORDER BY i.created_at DESC LIMIT 100`,
      [closed ? 'resolved' : 'open']
    );
  return (
    pageHeading(
      'Vorfälle',
      'Die letzten 100 Vorfälle je Ansicht. Wiederholungen bleiben im jeweiligen Verlauf.',
      '<a class="btn ghost" href="/websites?status=unknown">Fehlende Prüfungen</a>'
    ) +
    nav('/incidents', closed ? 'closed' : 'open', [
      ['open', 'Offen'],
      ['closed', 'Behoben']
    ]) +
    box(
      rows.length + ' Vorfälle',
      rows
        .map(x => {
          const d = diagnose(x.details);
          return link(
            '/incidents/' + encode(x.id),
            x.name + ' · ' + d.reason,
            x.domain + ' · ' + d.http + ' · ' + date(x.created_at),
            closed ? 'Behoben' : x.enabled && x.monitor_enabled ? 'Offen' : 'Pausiert',
            closed ? 'positive' : x.enabled && x.monitor_enabled ? 'danger' : 'neutral'
          );
        })
        .join('') || blank()
    )
  );
}
const gb = n => (Number(n) / 1073741824).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' GB';
const readPkg = async p => JSON.parse(await readFile(new URL('../' + p, import.meta.url), 'utf8'));
export function newer(a, b) {
  if (!/^\d+\.\d+\.\d+$/.test(a) || !/^\d+\.\d+\.\d+$/.test(b)) return null;
  const x = a.split('.').map(Number),
    y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] > x[i];
  return false;
}
let releases;
async function available(names) {
  if (releases && Date.now() < releases.until) return releases.promise;
  const promise = Promise.all(
    names.map(async name => {
      try {
        const res = await fetch(
          name === 'node'
            ? 'https://nodejs.org/dist/index.json'
            : 'https://registry.npmjs.org/' + encodeURIComponent(name) + '/latest',
          { redirect: 'error', signal: AbortSignal.timeout(4500) }
        );
        if (!res.ok) return null;
        const result = await res.json();
        return name === 'node' ? result.find(r => r.lts)?.version.slice(1) : result.version;
      } catch {
        return null;
      }
    })
  );
  releases = { promise, until: Date.now() + 900000 };
  return promise;
}
async function versionsView(db, runner) {
  const [app, run] = await Promise.all([
    readPkg('package-lock.json'),
    readPkg('runner/package-lock.json').catch(() => ({ version: 'unbekannt', packages: { '': {} } }))
  ]);
  const packages = [['node', process.versions.node, 'SiteOps · Laufzeit']];
  for (const [lock, name] of [
    [app, 'SiteOps'],
    [run, 'Runner']
  ])
    for (const key of Object.keys({ ...lock.packages[''].dependencies, ...lock.packages[''].devDependencies }))
      packages.push([key, lock.packages['node_modules/' + key]?.version, name + ' · Lockfile']);
  const names = [...new Set(packages.map(x => x[0]))],
    target = await available(names);
  const [dbInfo, runnerInfo, versions] = await Promise.all([
    db.query('SELECT VERSION() ver').catch(() => null),
    runner(),
    db
      .query('SELECT s.name,c.version,c.id FROM cms_installations c JOIN sites s ON s.id=c.site_id ORDER BY s.name')
      .catch(() => null)
  ]);
  const items = packages.map(([name, v, scope]) => {
    const latest = target[names.indexOf(name)],
      update = newer(v, latest);
    return {
      name,
      update,
      html: link(
        name === 'node' ? 'https://nodejs.org/en/download' : 'https://www.npmjs.com/package/' + name,
        name,
        scope + ' · ' + (v || '–'),
        update === null ? 'Stand offen' : update ? 'Neu · ' + latest : 'Aktuell',
        update === null ? 'neutral' : update ? 'warning' : 'positive'
      )
    };
  });
  return (
    pageHeading(
      'Updates',
      'Vergleich mit Node LTS und npm latest. Ergebnisse werden 15 Minuten gespeichert. Versionswechsel erfolgen über getestete Releases.'
    ) +
    box(
      'Laufzeiten',
      row('MySQL', 'Datenbankserver', dbInfo?.[0]?.[0]?.ver || 'Unbekannt') +
        link(
          '/settings#seo',
          'Browser-Runner',
          'Im Repository ' + run.version,
          runnerInfo?.version || 'Nicht bestätigt',
          runnerInfo?.version === run.version ? 'positive' : 'warning'
        ) +
        link('/lorzobase#update', 'LorzoBase', 'Version und Backup-Freigabe', 'Instanzen prüfen')
    ) +
    box(
      'Pakete · ' + items.filter(i => i.update).length + ' neuere Versionen',
      items
        .sort((a, b) => Number(b.update) - Number(a.update))
        .map(i => i.html)
        .join('')
    ) +
    box(
      'LorzCMS',
      versions
        ? versions[0]
            .map(x =>
              link('/lorzcms/installations/' + encode(x.id), x.name, 'Installierte Version', x.version || 'Unbekannt')
            )
            .join('') || blank()
        : unavailableState('CMS-Versionen fehlen')
    )
  );
}
async function infraView(db, runner, coolify) {
  const [disk, connections, runtime, [resources]] = await Promise.all([
    statfs('.').catch(() => null),
    coolify.listConnections(),
    runner(),
    db.query(
      'SELECT name,slug,domain,deployment_status,COALESCE(coolify_server_uuid,host) server_name,deployment_mode FROM sites ORDER BY name'
    )
  ]);
  const clusters = await Promise.all(
    connections.map(async c => {
      try {
        const info = await coolify.connectionInfo(c.id);
        return box(
          c.name + ' · Coolify',
          info.servers
            .map(s =>
              link(
                '/coolify',
                s.name,
                'Zugeordnete Websites',
                String(resources.filter(x => x.server_name === s.uuid).length)
              )
            )
            .join('') || blank()
        );
      } catch {
        return unavailableState(c.name + ' nicht erreichbar');
      }
    })
  );
  return (
    pageHeading(
      'Infrastruktur',
      'Ressourcen des SiteOps-Prozesses und seiner Umgebung. Externe Server werden getrennt aufgeführt.',
      '<a href="/updates" class="btn">Versionen prüfen</a>'
    ) +
    box(
      'SiteOps · Node ' + process.versions.node,
      row(
        'Arbeitsspeicher',
        'Prozess ' + gb(process.memoryUsage().rss) + ' · Host gesamt ' + gb(totalmem()),
        gb(freemem()) + ' frei'
      ) +
        row('Systemlast', 'Letzte Minute · ' + availableParallelism() + ' logische CPUs', loadavg()[0].toFixed(2)) +
        row('Dateisystem', 'Anwendungsverzeichnis', disk ? gb(disk.bavail * disk.bsize) + ' frei' : 'Unbekannt') +
        link(
          '/settings#seo',
          'Browser-Runner',
          'Verbindungstest',
          runtime?.version || 'Nicht bestätigt',
          runtime ? 'positive' : 'warning'
        ) +
        link('/lorzobase', 'LorzoBase', 'Instanzen und Speicher', 'Datenbanken öffnen')
    ) +
    clusters.join('') +
    box(
      'Hosting',
      resources
        .map(x => link(site(x), x.name, x.domain + ' · ' + x.deployment_mode, x.deployment_status || 'Website öffnen'))
        .join('') || blank()
    )
  );
}
export function registerOperationsHub(app, { db, page, browserRunnerTest, coolify }) {
  const runner = async () => {
    let timer;
    try {
      return await Promise.race([
        browserRunnerTest().catch(() => null),
        new Promise(resolve => {
          timer = setTimeout(() => resolve(null), 5000);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  app.get('/favorites', (_req, reply) =>
    reply
      .type('text/html')
      .send(
        page(
          'Schnellzugriff',
          pageHeading(
            'Schnellzugriff',
            'Speichere Seiten über den Stern. Die Auswahl bleibt in diesem Browser.',
            '<button class="ghost" id="clearRecent">Verlauf leeren</button>'
          ) +
            box('Favoriten', '<div id="savedPages"></div>') +
            box('Zuletzt geöffnet', '<div id="recentPages"></div>')
        )
      )
  );
  app.get('/analysis', async (_req, reply) => {
    const [rows] = await db.query('SELECT slug,name,domain FROM sites ORDER BY name');
    return reply.type('text/html').send(
      page(
        'SEO & Tests',
        pageHeading('SEO & Tests', 'Wähle die Website für die Auswertung.') +
          box(
            'Websites',
            rows
              .map(
                x =>
                  '<div class="hub-item"><span><strong>' +
                  e(x.name) +
                  '</strong><small>' +
                  e(x.domain) +
                  '</small></span><div class="hub-tabs">' +
                  [
                    ['seo', 'SEO'],
                    ['search-console', 'Search Console'],
                    ['tests', 'Tests'],
                    ['report', 'Bericht']
                  ]
                    .map(([path, label]) => '<a href="' + site(x) + '/' + path + '">' + label + '</a>')
                    .join('') +
                  '</div></div>'
              )
              .join('') || blank()
          )
      )
    );
  });
  for (const [url, title, view] of [
    ['/jobs', 'Aufträge', jobsView],
    ['/backups', 'Sicherungen', backupsView],
    ['/incidents', 'Vorfälle', incidentsView],
    ['/infrastructure', 'Infrastruktur', () => infraView(db, runner, coolify)],
    ['/updates', 'Updates', () => versionsView(db, runner)]
  ]) {
    app.get(url, async (req, reply) => {
      let html;
      try {
        html = await view(db, req.query.view);
      } catch (error) {
        req.log.warn({ code: error.code }, 'Operations view unavailable');
        html = pageHeading(title, 'Datenquelle prüfen') + unavailableState(title + ' nicht verfügbar');
      }
      return reply.type('text/html').send(page(title, html));
    });
  }
}
