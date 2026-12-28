(() => {
  'use strict';
  const $ = id => document.getElementById('lb-' + id);
  const esc = value =>
    String(value ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const labels = {
    deploy: 'Git-Stand ausrollen',
    create_backup: 'Backup erstellen',
    verify_backup: 'Integrität prüfen',
    test_restore_backup: 'Wiederherstellung testen',
    restore_backup: 'Isoliert wiederherstellen'
  };
  const hints = {
    deploy:
      'Coolify baut den aktuell konfigurierten Git-Branch neu. Das betrifft den ganzen Stack und kann den Betrieb kurz unterbrechen. Die LorzoBase-Version ändert sich nur, wenn der neue Stand eine andere Version festlegt.',
    create_backup: 'Erstellt ein Backup der LorzoBase-Datenbank. Separate Anwendungsdatenbanken sind nicht enthalten.',
    verify_backup: 'Liest das Backup und prüft die Integrität.',
    test_restore_backup: 'Prüft die Daten in einer temporären Datenbank. Dafür wird zusätzlicher Speicher benötigt.',
    restore_backup:
      'Legt eine separate Wiederherstellungsdatenbank an. Die Produktion bleibt verbunden. Storage-Dateien werden nicht zurückgespielt.'
  };
  const link = (url, title) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(title)} ↗</a>`;
  const time = s =>
    s
      ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Berlin' })
      : '–';
  const size = n => {
    if (n == null) return 'Nicht erfasst';
    let unit = 0;
    while (n >= 1024 && unit < 4) {
      unit++;
      n /= 1024;
    }
    return n.toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit];
  };
  const filter = {
    all: ['Alle', () => true],
    attention: [
      'Prüfen',
      x =>
        x.status !== 'healthy' ||
        x.watch?.alerts.some(a => a.kind !== 'update') ||
        x.extra?.backups?.[0]?.status === 'failed' || (x.connected && !x.extra)
    ],
    update: ['Updates', x => x.update === true],
    backup: ['Ohne Backup-Nachweis', x => !x.extra?.backups?.some(b => b.verified && b.status === 'ok')]
  };
  let active = Object.hasOwn(filter,location.hash.slice(1)) ? location.hash.slice(1) : 'all',
    items = [],
    candidates = [],
    target,
    selected;
  const dialog = $('dialog');
  async function api(path = '', data, method = 'POST') {
    const res = await fetch(
      '/api/lorzobase' + path,
      data
        ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
        : { cache: 'no-store' }
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
      throw Error(
        res.status === 401
          ? 'Bitte erneut bei SiteOps anmelden.'
          : res.status === 428
            ? 'Freigabe abgebrochen.'
            : body.message || 'Abfrage fehlgeschlagen.'
      );
    return body;
  }
  const action = (item, name, id = '') =>
    item.extra?.actions.includes(name) || name === 'deploy'
      ? `<button type="button" class="ghost" data-action="${name}" data-backup="${esc(id)}">${labels[name]}</button>`
      : '';
  const stack = x => ({ healthy: 'Gesund', running: 'Läuft', error: 'Gestört', unknown: 'Unbekannt' })[x.stack];
  const percent = n => (n == null ? 'Noch offen' : n.toLocaleString('de-DE') + ' %');
  function watch(x) {
    if (!x.managed) return '';
    const alerts = x.watch?.alerts || [];
    return `<div class="lb-block"><h3>Überwachung</h3>
      <p>${x.monitor ? (x.watch ? 'Zuletzt geprüft ' + time(x.watch.checked) : 'Erste Prüfung steht noch aus') + ' · ' + (x.backupMaxHours ? 'Backup-Alarm nach ' + x.backupMaxHours + ' Stunden' : 'Kein Alarm bei altem Backup') : 'Pausiert. Es werden keine Alarme verschickt.'}</p>
      ${alerts.map(a => `<p class="lb-warn">${esc(a.title[0].toUpperCase() + a.title.slice(1))} · ${esc(a.detail)} · seit ${time(a.since)}</p>`).join('')}
      ${x.monitor && x.api && !x.connected ? '<p>Backups werden erst überwacht, wenn der MCP-Zugang verbunden ist.</p>' : ''}
      <div data-history></div></div>`;
  }
  async function loadHistory(details) {
    const box = details.querySelector('[data-history]');
    if (!box || box.dataset.loaded) return;
    box.dataset.loaded = '1';
    box.innerHTML = '<p>Verlauf wird geladen …</p>';
    try {
      const h = await api('/' + details.dataset.id + '/history');
      box.innerHTML =
        `<p>Verfügbar: 24 Stunden ${percent(h.day)} · 30 Tage ${percent(h.month)}${h.averageMs == null ? '' : ' · Antwortzeit im Mittel ' + h.averageMs + ' ms'}${h.since ? ' · Messung seit ' + time(h.since) : ''}</p>` +
        (h.events.length
          ? h.events
              .map(
                e =>
                  `<div class="lb-back"><div>${time(e.at)} · ${esc(e.title[0].toUpperCase() + e.title.slice(1))}<small>${esc(e.detail)}</small></div></div>`
              )
              .join('')
          : '<p>Bisher keine Ereignisse.</p>');
    } catch (error) {
      delete box.dataset.loaded;
      box.innerHTML = '<p>' + esc(error.message) + '</p>';
    }
  }
  function row(x) {
    const last = x.extra?.backups?.[0];
    const health =
      x.ready === 'ok'
        ? 'Bereit'
        : x.ready === 'internal'
          ? stack(x)
          : x.httpStatus
            ? 'HTTP ' + x.httpStatus
            : 'Nicht erreichbar';
    const backup = !last
      ? x.extra?.backups
        ? 'Keine Sicherung'
        : 'Kein Nachweis'
      : { ok: last.verified ? 'Geprüft' : 'Gesichert', failed: 'Fehlgeschlagen', running: 'Läuft', pending: 'Geplant' }[
          last.status
        ] || 'Status offen';
    return `<details data-id="${x.id}"><summary>
      <span class="lb-name"><strong>${esc(x.name)}</strong><small>${esc(x.api ? new URL(x.api).hostname : 'Intern · ' + x.server)}</small></span>
      <span><b class="lb-state" data-tone="${x.status}">${health}</b><small>${x.ready === 'internal' ? 'Coolify-Stack' : x.ms != null ? x.ms + ' ms · API' : 'API-Prüfung'}${x.stack === 'error' ? ' · Stack gestört' : ''}${x.managed && !x.monitor ? ' · Alarme aus' : ''}</small></span>
      <span><small class="lb-key">Version</small><strong>${esc(x.current || 'Offen')}</strong><small class="${x.update ? 'lb-warn' : ''}">${x.update ? 'Neu · ' + esc(target) : esc(x.source)}</small></span>
      <span><small class="lb-key">Datenbank</small>${size(x.extra?.dbBytes)}<small>${x.postgres ? 'PostgreSQL ' + esc(x.postgres) : 'PostgreSQL'}</small></span>
      <span><small class="lb-key">Letztes Backup</small>${backup}<small>${last ? time(last.finished || last.started) : x.connected ? 'Zugriff prüfen' : 'Ohne MCP'}</small></span>
      <span class="lb-chevron" aria-hidden="true">⌄</span>
      </summary><div class="lb-detail">
      <div class="lb-info"><div><strong>${esc(x.server || 'Server unbekannt')}</strong> · Coolify · ${stack(x)}<p>${esc(x.note)}</p></div><div class="lb-links">${link(x.resource, 'Coolify')}${x.api ? link(x.api + '/admin/system', 'LorzoBase öffnen') : ''}${x.managed ? '<button type="button" class="ghost" data-edit>Bearbeiten</button><button type="button" class="ghost" data-drop>Entfernen</button>' : ''}</div></div>
      ${watch(x)}
      <div class="lb-block"><h3>Version &amp; Deployment</h3>
      <p>${x.current ? esc(x.current) + ' · ' + esc(x.source) : 'Version nicht ermittelt'}${target ? ' · Neuestes Release ' + esc(target) : ''}${x.branch ? ' · Branch ' + esc(x.branch) : ''}</p>
      <p>${x.kind === 'service' ? 'Den Image-Tag nach einem geprüften Backup in Coolify ändern.' : 'Die Zielversion zuerst im Git-Projekt festlegen. Vor dem Deployment ist ein geprüftes Backup aus der letzten Stunde erforderlich.'}</p>
      <div class="lb-links">${link('https://github.com/derlorzen/LorzoBase/blob/main/docs/operations/upgrade.md', 'Update-Anleitung')}${x.kind === 'application' && x.extra && x.branch ? (x.extra.backups?.some(b=>b.status==='ok'&&[b.finished,b.verified].every(v=>v&&Date.parse(v)<=Date.now()&&Date.now()-Date.parse(v)<3600000))?action(x, 'deploy'):'<strong>Freigabe fehlt · Neues Backup erstellen und prüfen</strong>') : ''}</div></div>
      <div class="lb-block"><h3>Speicher &amp; Backups</h3>
      <p>Datenbank · ${size(x.extra?.dbBytes)} &nbsp; Dateien · ${size(x.extra?.fileBytes)}</p>
      ${x.extra?.backups?.length ? x.extra.backups.map(b => `<div class="lb-back"><div>${time(b.finished || b.started)} · ${size(b.size)} · ${esc(b.status)}<small>${b.encrypted ? 'Verschlüsselt' : 'Ohne Verschlüsselungsnachweis'} · ${b.verified ? 'Geprüft am ' + time(b.verified) : 'Ungeprüft'}</small></div><div class="lb-links">${b.status === 'ok' ? ['verify_backup', 'test_restore_backup', 'restore_backup'].map(k => action(x, k, b.id)).join('') : ''}</div></div>`).join('') : '<p>' + (x.extra?.backups ? 'Keine Sicherungen vorhanden.' : x.api ? 'Für Größe und Sicherungsverlauf werden die MCP-Leserechte für Monitoring und Backups benötigt.' : 'Der Dienst ist nur im internen Netzwerk erreichbar. Speicher und Backups im jeweiligen Stack prüfen.') + '</p>'}
      ${action(x, 'create_backup')}
      ${x.api && x.managed ? `<div class="lb-links">${link(x.api + '/admin/mcp', 'MCP verwalten')}<button class="ghost" data-connect>${x.connected ? 'Zugang ändern' : 'MCP verbinden'}</button>${x.connected ? '<button class="ghost" data-remove>Zugang entfernen</button>' : ''}</div>` : ''}
      </div></div></details>`;
  }
  function render() {
    const opened = new Set([...$('rows').querySelectorAll('details[open]')].map(e => e.dataset.id));
    $('filters').innerHTML = Object.entries(filter)
      .map(
        ([id, [label, test]]) =>
          `<button class="ghost" aria-pressed="${id === active}" data-filter="${id}">${label} <span>${items.filter(test).length}</span></button>`
      )
      .join('');
    const shown = items.filter(filter[active][1]);
    $('rows').innerHTML = shown.length
      ? '<div class="lb-head"><span>Instanz</span><span>Verfügbarkeit</span><span>Version</span><span>Datenbank</span><span>Letztes Backup</span></div>' +
        shown.map(row).join('')
      : '<p class="lb-empty">' +
        (items.length
          ? 'Keine Instanz passt zu diesem Filter.'
          : 'Noch keine Instanz eingetragen. Über „Instanz hinzufügen“ den Coolify-Link hinterlegen.') +
        '</p>';
    for (const d of $('rows').querySelectorAll('details')) d.open = opened.has(d.dataset.id);
    $('candidates').innerHTML = candidates.length
      ? '<h2>In Coolify gefunden</h2><p>Diese Ressourcen sehen nach LorzoBase aus und sind noch nicht eingetragen.</p>' +
        candidates
          .map(
            c =>
              `<div class="lb-back"><div>${esc(c.name)}<small>${c.kind === 'service' ? 'Coolify-Service' : 'Coolify-Anwendung'}</small></div><button type="button" class="ghost" data-adopt="${esc(c.id)}">Übernehmen</button></div>`
          )
          .join('')
      : '';
  }
  async function refresh() {
    $('refresh').disabled = true;
    $('refresh').textContent = 'Prüfe …';
    $('rows').setAttribute('aria-busy', 'true');
    try {
      const data = await api();
      if (data.configError)
        $('message').textContent = 'SITEOPS_LORZOBASE ist ungültig und wurde nicht übernommen. Instanzen hier eintragen.';
      items = data.items;
      candidates = data.candidates;
      $('hint').innerHTML = data.alertsConfigured
        ? ''
        : '<p class="lb-warn">Alarme werden noch nicht verschickt. <a href="/settings#alerts">E-Mail oder Webhook einrichten</a></p>';
      target = data.target;
      $('summary').textContent =
        items.filter(i => i.status === 'healthy').length +
        ' von ' +
        items.length +
        ' verfügbar · Geprüft am ' +
        time(data.checked) +
        ' Uhr';
      $('release').textContent = target ? 'Neuestes Release · ' + target : 'Versionsvergleich offen';
      render();
    } catch (e) {
      $('summary').textContent = 'Prüfung fehlgeschlagen · Werte eventuell veraltet';
      $('message').textContent = e.message;
    } finally {
      $('refresh').disabled = false;
      $('refresh').textContent = 'Jetzt prüfen';
      $('rows').setAttribute('aria-busy', 'false');
    }
  }
  $('refresh').onclick = () => {
    $('message').textContent = '';
    refresh();
  };
  $('filters').onclick = e => {
    const b = e.target.closest('button');
    if (b) {
      active = b.dataset.filter; history.replaceState(null,'','#'+active);
      render();
      $('filters').querySelector('[aria-pressed=true]').focus();
    }
  };
  function promptFor(title, html, button) {
    dialog.innerHTML = `<form><h2 id="lb-title">${esc(title)}</h2>${selected ? '<p>' + esc([selected.name, selected.api].filter(Boolean).join(' · ')) + '</p>' : ''}${html}<p role="alert"></p><div class="lb-links"><button type="button" class="ghost" data-cancel>Abbrechen</button><button type="submit">${esc(button)}</button></div></form>`;
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    if (!dialog.open) dialog.showModal();
  }
  let pending;
  dialog.onclose = () => {
    pending = null;
    dialog.replaceChildren();
  };
  const field = (label, name, value, extra = '', hint = '') =>
    `<label>${label}<input name="${name}" value="${esc(value)}" ${extra}>${hint ? '<small>' + hint + '</small>' : ''}</label>`;
  function instanceForm(x, resource) {
    return (
      field('Name', 'name', x.name, 'required maxlength="100" autocomplete="off"') +
      (resource
        ? field(
            'Coolify-Link',
            'resource',
            '',
            'type="url" required autocomplete="off" placeholder="https://…/project/…/environment/…/service/…"',
            'Adresse der geöffneten Anwendung oder des Service in Coolify.'
          )
        : '') +
      field(
        'API-Adresse',
        'api',
        x.api,
        'type="url" autocomplete="off" placeholder="https://api.example.org"',
        'Leer lassen, wenn der Dienst nur intern erreichbar ist.' +
          (x.connected ? ' Eine Änderung entfernt den MCP-Zugang.' : '')
      ) +
      field('Server', 'server', x.server, 'maxlength="90" autocomplete="off"') +
      field('Notiz', 'note', x.note, 'maxlength="220" autocomplete="off"') +
      field(
        'Backup-Alarm nach Stunden',
        'backupMaxHours',
        x.backupMaxHours ?? 36,
        'type="number" min="0" max="720" required',
        '0 schaltet diesen Alarm aus.'
      ) +
      `<label class="lb-check"><input type="checkbox" name="monitor" ${x.monitor === false ? '' : 'checked'}> Überwachen und Alarme senden</label>`
    );
  }
  function openCreate(candidate) {
    selected = null;
    pending = { create: true, candidate: candidate?.id };
    promptFor('Instanz hinzufügen', instanceForm({ name: candidate?.name }, !candidate), 'Speichern');
  }
  $('add').onclick = () => openCreate();
  $('candidates').onclick = e => {
    const b = e.target.closest('[data-adopt]');
    if (b) openCreate(candidates.find(c => c.id === b.dataset.adopt));
  };
  $('rows').addEventListener(
    'toggle',
    e => {
      if (e.target.open) loadHistory(e.target);
    },
    true
  );
  $('rows').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    selected = items.find(i => i.id === b.closest('details').dataset.id);
    pending = { ...b.dataset };
    if ('edit' in pending) promptFor('Instanz bearbeiten', instanceForm(selected), 'Speichern');
    else if ('drop' in pending)
      promptFor(
        'Instanz entfernen',
        '<p>Entfernt den Eintrag, den gespeicherten MCP-Zugang und den Verlauf aus SiteOps. LorzoBase und Coolify bleiben unverändert.</p>',
        'Entfernen'
      );
    else if (pending.action) {
      promptFor(
        labels[pending.action],
        `<p>${esc(hints[pending.action])}</p>${pending.backup ? '<p>Backup · ' + esc(pending.backup) + '</p>' : ''}`,
        'Freigabe vorbereiten'
      );
    } else if ('remove' in pending)
      promptFor('MCP-Zugang entfernen', '<p>Nur der in SiteOps gespeicherte Zugang wird entfernt.</p>', 'Entfernen');
    else
      promptFor(
        'LorzoBase verbinden',
        '<label>MCP-Token<input name="token" type="password" required autocomplete="off"></label><p>SiteOps prüft den Zugang und speichert ihn verschlüsselt. Für die Übersicht genügen Leserechte.</p>',
        'Prüfen und speichern'
      );
  };
  dialog.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target,
      b = f.querySelector('[type=submit]'),
      x = selected,
      p = pending;
    const post = (route, data) => api('/' + x.id + '/' + route, data);
    b.disabled = true;
    try {
      let message;
      if (p.create || 'edit' in p) {
        const data = Object.fromEntries(new FormData(f));
        const body = { ...data, monitor: f.elements.monitor.checked, backupMaxHours: Number(data.backupMaxHours) };
        if (p.candidate) body.candidate = p.candidate;
        const result = await (p.create ? api('', body) : api('/' + x.id, body, 'PUT'));
        if (pending === p) dialog.close();
        $('message').textContent =
          body.name + ' · Gespeichert.' + (result.tokenRemoved ? ' MCP-Zugang für die neue Adresse neu verbinden.' : '');
        await refresh();
        return;
      }
      if ('drop' in p) {
        await api('/' + x.id, {}, 'DELETE');
        message = 'Aus SiteOps entfernt.';
      } else if (!p.action) {
        const result = await post('connect', { host: x.api, token: f.elements.token?.value || '' });
        message = result.connected ? 'MCP verbunden.' : 'MCP-Zugang entfernt.';
      } else if (!p.ticket) {
        const r = await post('prepare', { action: p.action, backupId: p.backup || undefined });
        if (!dialog.open || pending !== p) return;
        p.ticket = r.ticket;
        promptFor(
          labels[p.action],
          `<p>${esc(hints[p.action])}</p>${r.approval ? '<p>Zuerst in ' + link(x.api + '/admin/mcp', 'LorzoBase') + ' freigeben · ' + esc(r.approval) + '</p>' : ''}<label>Zur Bestätigung „${esc(x.name)}“ eingeben<input name="confirm" required autocomplete="off"></label>`,
          'Jetzt ausführen'
        );
        return;
      } else
        message = (await post('execute', { ticket: p.ticket, action: p.action, confirm: f.elements.confirm.value }))
          .message;
      if (pending === p) dialog.close();
      $('message').textContent = x.name + ' · ' + message;
      await refresh();
    } catch (error) {
      f.querySelector('[role=alert]').textContent = error.message;
    } finally {
      b.disabled = false;
    }
  });
  refresh();
})();
