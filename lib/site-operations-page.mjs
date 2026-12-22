import { changeLabel } from './operation-status.mjs';
import { diagnosisBlock } from './monitor-diagnosis.mjs';
import { renderMonitorControl } from './site-monitor-ui.mjs';
import { monitoringState } from './workspace-overview.mjs';
import { renderCoolifySite } from './coolify-deployer-ui.mjs';
export async function renderSiteOperations(
  slug,
  { getSite, page, listMonitorChecks, listIncidents, listHistory, listBackups, q, esc, fmtDateTime }
) {
  const site = await getSite(slug);
  if (site.deployment_mode === 'coolify')
    return page(
      'Website · ' + site.name,
      renderCoolifySite(site, await listMonitorChecks(site.id, 50), esc, await listIncidents(site.id, 30))
    );
  const [hist, backups, checks, incidents, backupState, monitorState, cms] = await Promise.all([
    listHistory(site.id, 30),
    listBackups(site, 30),
    listMonitorChecks(site.id, 200),
    listIncidents(site.id, 30),
    ...['backup_state', 'monitor_state', 'cms_installations'].map(
      async table =>
        (
          await q('select ' + (table === 'cms_installations' ? 'id' : '*') + ' from ' + table + ' where site_id=?', [
            site.id
          ])
        ).rows[0] || null
    )
  ]);
  const latest = checks[0] || null,
    latestDetails = latest?.details || {},
    uptime = checks.length ? Math.round((checks.filter(x => x.ok).length / checks.length) * 10000) / 100 : '–';
  const viewStatus = monitoringState({ ...site, last_check_ok: latest?.ok, last_checked_at: latest?.created_at });
  const mode = site.deployment_mode || 'webspace',
    isGit = mode === 'hostinger_git',
    openIncidents = incidents.filter(x => x.status === 'open');
  const checkRows =
    checks
      .map(x => {
        const d = x.details || {},
          search = esc(((d.finalUrl || '') + ' ' + (x.http_status ?? '')).toLowerCase());
        return `<tr data-row data-search="${search}" data-status="${x.ok ? 'ok' : 'error'}"><td>${fmtDateTime(x.created_at)}</td><td><span class="pill ${x.ok ? 'ok' : 'bad'}">${x.ok ? 'OK' : 'FEHLER'}</span></td><td>${x.http_status ?? '–'}</td><td>${x.response_ms ?? '–'} ms</td><td>${x.ssl_days ?? '–'} d</td><td>${esc(d.finalUrl || '–')}</td><td>${Array.isArray(d.redirects) ? d.redirects.length : 0}</td></tr>`;
      })
      .join('') || '<tr><td colspan="7">Noch keine Prüfungen.</td></tr>';
  const incidentRows =
    incidents
      .map(i => {
        const ended = i.resolved_at ? new Date(i.resolved_at) : null,
          started = new Date(i.created_at),
          duration = ended ? Math.max(0, Math.round((ended - started) / 60000)) + ' min' : 'laufend';
        return `<tr><td><a href="/incidents/${i.id}">${esc(i.title)}</a></td><td><span class="pill ${i.status === 'open' ? 'bad' : 'ok'}">${esc(i.status.toUpperCase())}</span></td><td>${fmtDateTime(started)}</td><td>${ended ? fmtDateTime(ended) : '–'}</td><td>${duration}</td></tr>`;
      })
      .join('') || '<tr><td colspan="5">Keine Incidents.</td></tr>';
  const backupRows =
    backups
      .map(
        b =>
          `<tr><td>${fmtDateTime(b.created_at)}</td><td><code>${esc(String(b.git_commit).slice(0, 8))}</code></td><td>${b.file_count ?? '–'}</td><td>${b.changed ? 'geändert' : 'identisch'}</td><td><button class="ghost" onclick="restoreBackup('${b.id}')">Restore</button></td></tr>`
      )
      .join('') || '<tr><td colspan="5">Noch keine Backups.</td></tr>';
  const historyRows =
    hist
      .map(
        h =>
          `<tr><td>${fmtDateTime(h.created_at)}</td><td>${esc(h.description)}</td><td>${esc(h.actor)}</td><td><span class="pill">${esc(changeLabel(h.status))}</span></td><td><button class="ghost" onclick="rollback('${h.id}')">Rollback</button></td></tr>`
      )
      .join('') || '<tr><td colspan="5">Noch keine Änderungen.</td></tr>';
  return page(
    site.name,
    `
    <header><div><h1>${esc(site.name)}</h1><p><a href="https://${esc(site.domain)}" target="_blank" rel="noopener noreferrer">${esc(site.domain)} ↗</a> · <span class="ui-status" data-tone="${viewStatus.code === 'online' ? 'positive' : viewStatus.code === 'attention' ? 'danger' : 'neutral'}">${esc(viewStatus.label)}</span>${site.enabled ? '' : ' · pausiert'}</p></div><div class="actions"><button class="ghost" id="checkNow">Erreichbarkeit prüfen</button><button id="backupNow">Sicherung erstellen</button><details class="ui-more-actions"><summary>Weitere Aktionen</summary><button type="button" class="ghost" id="monitorNow">Monitoring protokollieren</button><a class="button ghost" href="#settings">Einstellungen</a></details></div></header>
    ${diagnosisBlock(site, latest, esc)}
    ${renderMonitorControl(site, esc)}
    <div data-site-view="overview">
    ${site.enabled && site.monitor_enabled && latest && !latest.ok ? `<details class="ops-event"><summary>Technische Meldung und Fix-Prompt</summary><span>${esc(latest.error || latestDetails.error || 'Prüfregeln kontrollieren')}</span><button class="ghost" onclick="siteOpsCopyPrompt({kind:'monitor',site:'${site.slug}'},this)">Fix-Prompt kopieren</button></details>` : ''}
    ${site.enabled && site.monitor_enabled && openIncidents.length ? `<div class="notice bad"><strong>${openIncidents.length} offener Incident</strong><span><a href="/incidents/${openIncidents[0].id}">${esc(openIncidents[0].title)}</a> · seit ${fmtDateTime(openIncidents[0].created_at)}</span></div>` : ''}
    ${site.enabled && site.backup_enabled && backupState?.last_error ? `<div class="notice bad"><strong>Backupfehler</strong><span>${esc(backupState.last_error)}</span><button class="ghost" onclick="siteOpsCopyPrompt({kind:'backup',site:'${site.slug}'},this)">Fix-Prompt kopieren</button></div>` : ''}
    <div class="metrics big ops-metrics"><span>${checks.length ? Math.round((checks.filter(c => Number(c.http_status) >= 100).length * 1000) / checks.length) / 10 + '%' : '–'}<em>HTTP-Antwort erhalten</em></span><span>${uptime}%<em>Prüfregeln erfüllt · ${checks.length} Messungen</em></span><span>${latest?.response_ms ?? '–'} ms<em>Response</em></span><span>${latest?.ssl_days ?? '–'} d<em>SSL</em></span><span>${latest?.http_status ?? '–'}<em>HTTP</em></span><span>${backups[0]?.created_at ? fmtDateTime(backups[0].created_at) : '–'}<em>Letztes Backup</em></span></div>

    <div class="twocol ops-grid">
      <section>
        <div class="sectionhead"><div><h2>Diagnose</h2></div></div>
        <dl class="facts compact-facts">
          <div><dt>Finale URL</dt><dd>${esc(latestDetails.finalUrl || '–')}</dd></div>
          <div><dt>Titel</dt><dd>${esc(latestDetails.title || '–')}</dd></div>
          <div><dt>DNS</dt><dd>${Array.isArray(latestDetails.dns) ? esc(latestDetails.dns.join(', ')) : '–'}</dd></div>
          <div><dt>Redirects</dt><dd>${Array.isArray(latestDetails.redirects) ? latestDetails.redirects.length : 0}</dd></div>
          <div><dt>WordPress</dt><dd>${latestDetails.wordpress ? (latestDetails.wordpress.ok ? 'OK' : 'Fehler') : 'nicht geprüft'}</dd></div><div><dt>Domain-Ablauf</dt><dd>${latestDetails.domainExpiryDays ?? '–'} Tage</dd></div>
          <div><dt>Fehler in Folge</dt><dd>${monitorState?.consecutive_failures || 0}</dd></div>
          <div><dt>Alerts im Incident</dt><dd>${monitorState?.alert_count || 0}</dd></div>
        </dl>
      </section>
      <section>
        <div class="sectionhead"><div><h2>Sicherung</h2></div><a href="#backups">Alle Sicherungen</a></div>
        <dl class="facts compact-facts"><div><dt>Letzter Versuch</dt><dd>${backupState?.last_attempt_at ? fmtDateTime(backupState.last_attempt_at) : '–'}</dd></div><div><dt>Letzter Erfolg</dt><dd>${backupState?.last_success_at ? fmtDateTime(backupState.last_success_at) : '–'}</dd></div><div><dt>Backup-Pfad</dt><dd><code>sites/${esc(site.slug)}/public</code></dd></div></dl>
      </section>
    </div>
      <section class="site-links" aria-labelledby="siteLinksTitle"><div class="sectionhead"><div><h2 id="siteLinksTitle">Weiterarbeiten</h2></div></div>
        <ul class="ui-link-cards">
          <li><a href="/sites/${esc(site.slug)}/files"><strong>Dateien</strong><span>Inhalte ansehen und mit Vorschau ändern</span></a></li>
          <li><a href="/sites/${esc(site.slug)}/seo"><strong>Sichtbarkeit</strong><span>SEO-Prüfung und Google-Suchleistung</span></a></li>
          <li><a href="${cms ? '/lorzcms/installations/' + encodeURIComponent(cms.id) : '/lorzcms/connect?site=' + encodeURIComponent(site.id)}"><strong>Inhalte im CMS</strong><span>LorzCMS-Installationen, Updates und Versionen</span></a></li>
          <li><a href="/hosting?domain=${encodeURIComponent(site.domain)}#ssl"><strong>Domain & SSL</strong><span>DNS-Einträge und Zertifikate beim Hoster</span></a></li>
        </ul>
      </section>
    </div>

    <div data-site-view="settings" hidden>
      <section>
        <div class="sectionhead"><div><h2>Verbindung & Deployment</h2></div><span class="pill ${isGit ? 'ok' : ''}">${isGit ? 'GIT SOURCE' : 'WEBSPACE'}</span></div>
        <details class="ui-settings-disclosure" open><summary>Verbindung bearbeiten</summary><p class="lead">Änderungen an Zugangsdaten werden vor dem Speichern getestet. Leere Secret-Felder behalten das bisher gespeicherte Secret.</p>
        <form id="connectionForm" class="inner-form" data-unsaved-guard>
          <label>Deployment-Methode<select name="deploymentMode"><option value="webspace" ${!isGit ? 'selected' : ''}>Direkter Webspace</option><option value="hostinger_git" ${isGit ? 'selected' : ''}>Hostinger Git Deploy</option></select></label>
          <div id="connWeb" ${isGit ? 'hidden' : ''}>
            <div class="formgrid">
              <label>Protokoll<select name="protocol"><option value="sftp" ${site.protocol === 'sftp' ? 'selected' : ''}>SFTP</option><option value="ftps" ${site.protocol === 'ftps' ? 'selected' : ''}>FTPS</option><option value="ftp" ${site.protocol === 'ftp' ? 'selected' : ''}>FTP</option></select></label>
              <label>Port<input name="port" type="number" value="${site.port || 22}"></label>
              <label class="span2">Host<input name="host" value="${esc(isGit ? '' : site.host || '')}"></label>
              <label>Benutzer<input name="username" value="${esc(isGit ? '' : site.username || '')}"></label>
              <label>Neues Passwort <small>${site.encrypted_credentials ? 'Zugangsdaten gespeichert. Leer lassen = unverändert.' : 'Noch keine Zugangsdaten.'}</small><input name="password" type="password" autocomplete="new-password"></label>
              <label class="span2">Remote Root<input name="remoteRoot" value="${esc(isGit ? '/' : site.remote_root || '/')}"></label>
            </div>
          </div>
          <div id="connGit" ${!isGit ? 'hidden' : ''}>
            <div class="formgrid">
              <label class="span2">Repository<input name="sourceRepository" value="${esc(site.source_repository || '')}" placeholder="owner/repository"></label>
              <label>Branch<input name="sourceBranch" value="${esc(site.source_branch || 'main')}"></label>
              <label>Repository-Unterordner<input name="sourceRoot" value="${esc(site.source_root || '')}"></label>
              <label class="span2">Neuer GitHub PAT <small>${site.git_credentials ? 'Token gespeichert. Leer lassen = unverändert.' : 'Noch kein Token gespeichert.'}</small><input name="gitToken" type="password" autocomplete="new-password"></label>
              <label class="span2">Hostinger Zielverzeichnis<input name="hostingerTargetDirectory" value="${esc(site.hostinger_target_directory || 'public_html')}"></label>
            </div>
          </div>
          <div class="buttonrow"><button type="button" class="ghost" id="testStoredConnection">Aktuelle Verbindung testen</button><button type="submit">Testen & speichern</button><span id="connectionState" class="inline-status"></span></div>
        </form></details>
      </section>
      <section>
        <div class="sectionhead"><div><h2>Monitoring & Alarmierung</h2></div><span class="pill ${viewStatus.code === 'online' ? 'ok' : viewStatus.code === 'attention' ? 'bad' : ''}">${esc(viewStatus.label)}</span></div>
        <details class="ui-settings-disclosure" open><summary>Prüfregeln und Alarmierung bearbeiten</summary><form id="monitorForm" class="inner-form" data-unsaved-guard>
          <label class="check"><input type="checkbox" name="enabled" ${site.enabled ? 'checked' : ''}> Website-Verwaltung aktiv (auch automatische Sicherungen)</label>
          <label class="check"><input type="checkbox" name="monitor_enabled" ${site.monitor_enabled ? 'checked' : ''}> Automatische Überwachung aktiv</label>
          <label>Monitor-URL<input name="monitor_url" value="${esc(site.monitor_url || 'https://' + site.domain)}"></label>
          <div class="formgrid">
            <label>Erwarteter HTTP-Status<input name="monitor_expected_status" type="number" value="${site.monitor_expected_status}"></label>
            <label>Prüfintervall (Sek.)<input name="monitor_interval_seconds" type="number" min="30" value="${site.monitor_interval_seconds}"></label>
            <label>Erwarteter Seitentitel <small>Leer = nicht prüfen.</small><input name="monitor_expected_title" value="${esc(site.monitor_expected_title || '')}"></label>
            <label>Erwarteter Text <small>Leer = nicht prüfen.</small><input name="monitor_content" value="${esc(site.monitor_content || '')}"></label>
            <label>Timeout (ms)<input name="monitor_timeout_ms" type="number" min="1000" value="${site.monitor_timeout_ms}"></label>
            <label>Response-Warnung (ms)<input name="response_warn_ms" type="number" min="1" value="${site.response_warn_ms ?? ''}" placeholder="optional"></label>
            <label>Fehler bis Alarm<input name="monitor_failure_threshold" type="number" min="1" value="${site.monitor_failure_threshold}"></label>
            <label>Alarm wiederholen (Min.)<input name="alert_repeat_minutes" type="number" min="1" value="${site.alert_repeat_minutes || 60}"></label>
            <label>SSL-Warnung (Tage)<input name="ssl_warn_days" type="number" min="1" value="${site.ssl_warn_days}"></label>
          </div>
          <label class="check"><input type="checkbox" name="monitor_check_dns" ${site.monitor_check_dns ? 'checked' : ''}> DNS-Auflösung prüfen</label>
          <label class="check"><input type="checkbox" name="monitor_check_wordpress" ${site.monitor_check_wordpress ? 'checked' : ''}> WordPress REST API unter <code>/wp-json/</code> prüfen</label>
          <button>Monitoring speichern</button><span id="monitorState" class="inline-status"></span>
        </form></details>
      </section>
      <section>
        <div class="sectionhead"><div><h2>Automatische Sicherung</h2></div></div>
        <details class="ui-settings-disclosure" open><summary>Automatische Sicherung einstellen</summary><form id="backupForm" class="inner-form" data-unsaved-guard>
          <label class="check"><input type="checkbox" name="backup_enabled" ${site.backup_enabled ? 'checked' : ''}> Automatische Backups</label>
          <label>Backup-Intervall (Sek.)<input name="backup_interval_seconds" type="number" min="900" value="${site.backup_interval_seconds}"></label>
          <label>Max. Dateien<input name="backup_max_files" type="number" min="100" value="${site.backup_max_files}"></label>
          <label>Ausschlüsse <small>Eine Zeile pro Muster. Standardmäßig u. a. Cache und Uploads.</small><textarea name="exclude_patterns" rows="6">${esc((Array.isArray(site.exclude_patterns) ? site.exclude_patterns : []).join('\n'))}</textarea></label>
          <button>Backup-Einstellungen speichern</button><span id="backupState" class="inline-status"></span>
        </form></details>
      </section>
      <section class="site-danger"><div class="sectionhead"><div><h2>Website entfernen</h2></div></div><p class="lead">Entfernt den SiteOps-Eintrag. Externe Dateien oder Domains werden nur gelöscht, wenn du sie in der Vorschau ausdrücklich auswählst.</p><a class="button ghost" href="/sites/${esc(site.slug)}/delete">Website löschen</a></section>
    </div>

    <div data-site-view="history" hidden>
    <section><div class="sectionhead"><div><h2>Prüfverlauf</h2></div><small>Bis zu ${checks.length} aktuelle Prüfungen · filterbar und paginiert.</small></div><div class="filterbar"><input id="monitorSearch" type="search" placeholder="URL oder HTTP-Status filtern"><select id="monitorStatus" aria-label="Prüfungen nach Status filtern"><option value="all">OK + Fehler</option><option value="ok">Nur OK</option><option value="error">Nur Fehler</option></select><select id="monitorPageSize" aria-label="Prüfungen pro Seite"><option value="10">10 / Seite</option><option value="20" selected>20 / Seite</option><option value="50">50 / Seite</option><option value="100">100 / Seite</option></select></div><div class="tablewrap"><table id="monitorTable"><thead><tr><th>Zeit</th><th>Status</th><th>HTTP</th><th>Response</th><th>SSL</th><th>Finale URL</th><th>Redirects</th></tr></thead><tbody>${checkRows}</tbody></table></div><div class="pagination-bar" id="monitorPager"></div></section>
    <section><div class="sectionhead"><div><h2>Störungen</h2></div><small>Öffnen für vollständige Ereignis- und Alert-Timeline.</small></div><div class="tablewrap"><table><thead><tr><th>Incident</th><th>Status</th><th>Start</th><th>Ende</th><th>Dauer</th></tr></thead><tbody>${incidentRows}</tbody></table></div></section>
    </div>
    <div data-site-view="backups" hidden>
    <section><div class="sectionhead"><div><h2>Sicherungen</h2></div><small>Restore erstellt zuerst automatisch einen Safety-Snapshot.</small></div><div class="tablewrap"><table><thead><tr><th>Zeit</th><th>Commit</th><th>Dateien</th><th>Stand</th><th></th></tr></thead><tbody>${backupRows}</tbody></table></div></section>
    <section><div class="sectionhead"><div><h2>Änderungen</h2></div></div><div class="tablewrap"><table><thead><tr><th>Zeit</th><th>Änderung</th><th>Quelle</th><th>Status</th><th></th></tr></thead><tbody>${historyRows}</tbody></table></div></section>
    </div>

    <script>
    const slug=${JSON.stringify(site.slug)};
    // Website-Ansichten sind per Hash direkt erreichbar; Details bleiben im fachlich passenden Bereich.
    function showSiteView(){const view=['settings','history','backups'].includes(location.hash.slice(1))?location.hash.slice(1):'overview';for(const el of document.querySelectorAll('[data-site-view]'))el.hidden=el.dataset.siteView!==view;document.body.dataset.siteCurrent=view;document.dispatchEvent(new CustomEvent('siteops:site-view',{detail:view}));}
    window.addEventListener('hashchange',showSiteView);showSiteView();
    window.addEventListener('DOMContentLoaded',()=>siteOpsTableView({tableId:'monitorTable',searchId:'monitorSearch',pageSizeId:'monitorPageSize',pagerId:'monitorPager',defaultSize:20,filters:[{id:'monitorStatus',data:'status'}]}));
    const byId=id=>document.getElementById(id);
    const connectionForm=byId('connectionForm'),monitorForm=byId('monitorForm'),backupForm=byId('backupForm');
    const cfield=name=>connectionForm.elements.namedItem(name);
    function syncConnectionMode(){const git=cfield('deploymentMode').value==='hostinger_git';byId('connWeb').hidden=git;byId('connGit').hidden=!git;}
    cfield('deploymentMode').addEventListener('change',syncConnectionMode);syncConnectionMode();
    byId('testStoredConnection').addEventListener('click',async()=>{byId('connectionState').textContent='Prüfe…';const r=await fetch('/api/sites/'+encodeURIComponent(slug)+'/connection-test',{method:'POST'}),x=await r.json();byId('connectionState').textContent=r.ok?'✓ Verbindung OK':'✗ '+(x.message||x.error||JSON.stringify(x));});
    connectionForm.addEventListener('submit',async e=>{e.preventDefault();const fd=new FormData(connectionForm),git=fd.get('deploymentMode')==='hostinger_git',data={deploymentMode:fd.get('deploymentMode')};if(git){data.sourceRepository=String(fd.get('sourceRepository')||'').trim();data.sourceBranch=String(fd.get('sourceBranch')||'main').trim();data.sourceRoot=String(fd.get('sourceRoot')||'').trim();data.gitToken=String(fd.get('gitToken')||'');data.hostingerTargetDirectory=String(fd.get('hostingerTargetDirectory')||'public_html').trim();}else{data.protocol=fd.get('protocol');data.host=String(fd.get('host')||'').trim();data.port=Number(fd.get('port'));data.username=String(fd.get('username')||'').trim();data.password=String(fd.get('password')||'');data.remoteRoot=String(fd.get('remoteRoot')||'/').trim();}byId('connectionState').textContent='Teste & speichere…';const r=await fetch('/api/sites/'+encodeURIComponent(slug)+'/connection',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(data)}),x=await r.json();byId('connectionState').textContent=r.ok?'✓ Verbindung geprüft und gespeichert':'✗ '+(x.message||x.error||JSON.stringify(x));if(r.ok){document.dispatchEvent(new CustomEvent('siteops:form-saved',{detail:'connectionForm'}));setTimeout(()=>location.reload(),500);}});
    monitorForm.addEventListener('submit',async e=>{e.preventDefault();const fd=new FormData(monitorForm),warn=String(fd.get('response_warn_ms')||'').trim();const data={enabled:cbox(monitorForm,'enabled'),monitor_enabled:cbox(monitorForm,'monitor_enabled'),monitor_url:String(fd.get('monitor_url')||''),monitor_expected_status:Number(fd.get('monitor_expected_status')),monitor_interval_seconds:Number(fd.get('monitor_interval_seconds')),monitor_expected_title:String(fd.get('monitor_expected_title')||'').trim()||null,monitor_content:String(fd.get('monitor_content')||'').trim()||null,monitor_check_dns:cbox(monitorForm,'monitor_check_dns'),monitor_check_wordpress:cbox(monitorForm,'monitor_check_wordpress'),monitor_timeout_ms:Number(fd.get('monitor_timeout_ms')),response_warn_ms:warn?Number(warn):null,monitor_failure_threshold:Number(fd.get('monitor_failure_threshold')),alert_repeat_minutes:Number(fd.get('alert_repeat_minutes')),ssl_warn_days:Number(fd.get('ssl_warn_days'))};byId('monitorState').textContent='Speichere…';const r=await fetch('/api/sites/'+encodeURIComponent(slug),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(data)}),x=await r.json();byId('monitorState').textContent=r.ok?'Gespeichert':'Speichern fehlgeschlagen. '+(x.message||'Prüfe die Eingaben und versuche es erneut.');if(r.ok)document.dispatchEvent(new CustomEvent('siteops:form-saved',{detail:'monitorForm'}));});
    backupForm.addEventListener('submit',async e=>{e.preventDefault();const fd=new FormData(backupForm),patterns=String(fd.get('exclude_patterns')||'').split('\\n').map(x=>x.trim()).filter(Boolean),data={backup_enabled:cbox(backupForm,'backup_enabled'),backup_interval_seconds:Number(fd.get('backup_interval_seconds')),backup_max_files:Number(fd.get('backup_max_files')),exclude_patterns:patterns};byId('backupState').textContent='Speichere…';const r=await fetch('/api/sites/'+encodeURIComponent(slug),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(data)}),x=await r.json();byId('backupState').textContent=r.ok?'Gespeichert':'Speichern fehlgeschlagen. '+(x.message||'Prüfe die Eingaben und versuche es erneut.');if(r.ok)document.dispatchEvent(new CustomEvent('siteops:form-saved',{detail:'backupForm'}));});
    function cbox(form,name){return Boolean(form.elements.namedItem(name)?.checked);}
    function setMsg(message,failed=false){let box=byId('siteActionStatus');if(!box){box=document.createElement('p');box.id='siteActionStatus';box.setAttribute('aria-live','polite');document.querySelector('.ops-main>header')?.insertAdjacentElement('afterend',box);}box.setAttribute('role',failed?'alert':'status');box.className=failed?'notice bad':'notice';box.textContent=message;}
    byId('backupNow').addEventListener('click',async()=>{
      const button=byId('backupNow');button.disabled=true;let id;
      try{const r=await fetch('/api/sites/'+encodeURIComponent(slug)+'/backup-jobs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({idempotency_key:crypto.randomUUID()})}),job=await r.json();if(!r.ok)throw Error(job.message||'Sicherung konnte nicht gestartet werden.');id=job.id;try{sessionStorage.setItem('siteops-backup:'+slug,id);}catch{}await pollBackup(id);}
      catch(error){setMsg(error.message,true);}finally{button.disabled=false;}
    });
    async function pollBackup(id){
      for(;;){const response=await fetch('/api/backup-jobs/'+encodeURIComponent(id)),job=await response.json();if(!response.ok)throw Error('Auftragsstatus nicht erreichbar. Öffne die Website erneut, um den Status nachzuladen.');setMsg(job.phase);
        if(job.status==='completed'){try{sessionStorage.removeItem('siteops-backup:'+slug);}catch{}setMsg('Sicherung erstellt und im Sicherungsverlauf gespeichert.');return;}
        if(['failed','unknown','cancelled'].includes(job.status))throw Error(job.error?.message||job.phase);
        await new Promise(resolve=>setTimeout(resolve,2000));
      }
    }
    try{const active=sessionStorage.getItem('siteops-backup:'+slug);if(active){byId('backupNow').disabled=true;pollBackup(active).catch(error=>setMsg(error.message,true)).finally(()=>{byId('backupNow').disabled=false;});}}catch{}

    async function runCheck(button,record){button.disabled=true;setMsg(record?'Monitoringprüfung läuft. Konfigurierte Alarmierungsregeln werden angewendet.':'Erreichbarkeit wird geprüft …');try{const r=await fetch('/api/sites/'+encodeURIComponent(slug)+(record?'/check':'/status'),{method:'POST'}),x=await r.json();if(!r.ok)throw Error(x.message||'Die Prüfung konnte nicht abgeschlossen werden. Prüfe Verbindung und Website-Adresse.');setMsg(x.ok?(record?'Website erreichbar. Die Prüfung wurde im Monitoring gespeichert.':'Website erreichbar. Dieser Test hat keine Monitoring-Alarme ausgelöst.'):'Die Website hat die Prüfung nicht bestanden. Prüfe URL, erwarteten Status und die Diagnose.',!x.ok);}catch(error){setMsg(error.message,true);}finally{button.disabled=false;}}
    byId('checkNow').addEventListener('click',event=>runCheck(event.currentTarget,false));
    byId('monitorNow').addEventListener('click',event=>runCheck(event.currentTarget,true));
    async function prepareSiteChange(kind,id){
      setMsg('Änderung wird geprüft. Bei einer Wiederherstellung wird zuerst der aktuelle Stand gesichert.');
      try{const url=kind==='restore'?'/api/backups/'+encodeURIComponent(id)+'/restore-preview':'/api/changes/'+encodeURIComponent(id)+'/rollback-preview';const r=await fetch(url,{method:'POST'}),preview=await r.json();if(!r.ok)throw Error(preview.message||'Die Änderung konnte nicht vorbereitet werden. Prüfe den Sicherungsverlauf.');if(preview.noChanges){setMsg(preview.message||'Es sind keine Änderungen nötig.');return;}
        let panel=byId('siteChangeReview');if(!panel){panel=document.createElement('section');panel.id='siteChangeReview';panel.className='ui-panel';byId('siteActionStatus').insertAdjacentElement('afterend',panel);}panel.replaceChildren();
        const title=document.createElement('h2');title.textContent=kind==='restore'?'Wiederherstellung prüfen':'Änderung zurücknehmen';const help=document.createElement('p');help.textContent='Die folgenden Dateien sind betroffen. Es wurde noch nichts an der Website geändert. Prüfe den Umfang und fordere anschließend die Freigabe für genau diesen Stand an.';const list=document.createElement('ul');for(const file of preview.files||[]){const row=document.createElement('li');row.textContent=file.path+' · '+(file.afterExists===false?'Entfernen':file.beforeExists?'Ersetzen':'Anlegen');list.append(row);}const apply=document.createElement('button');apply.type='button';apply.textContent='Geprüften Stand anwenden';const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost';cancel.textContent='Vorschau schließen';cancel.onclick=()=>panel.remove();panel.append(title,help,list,apply,cancel);panel.scrollIntoView({block:'nearest'});setMsg('Vorschau bereit. Die Website wurde noch nicht geändert.');
        apply.onclick=async()=>{apply.disabled=true;try{const result=await fetch('/api/previews/'+encodeURIComponent(preview.previewId)+'/apply',{method:'POST'});let data=await result.json();if(!result.ok)throw Error(data.message||'Die Änderung wurde nicht ausgeführt. Erstelle bei abgelaufener Freigabe eine neue Vorschau.');for(let i=0;data.status==='applying'&&i<120;i++){setMsg('Änderung wird übertragen ('+(data.stage||'läuft')+') …');await new Promise(r=>setTimeout(r,3000));const st=await fetch('/api/previews/'+encodeURIComponent(preview.previewId)+'/status');data=await st.json();if(!st.ok)throw Error(data.message||'Status der Änderung konnte nicht gelesen werden.');}if(data.status==='applying')throw Error('Die Änderung läuft noch im Hintergrund. Prüfe den Änderungsverlauf in einigen Minuten.');if(data.status==='failed')throw Error('Die Änderung ist fehlgeschlagen: '+(data.error||'unbekannter Fehler'));panel.remove();setMsg(data.status==='deploy_triggered'?'Änderung im Repository gespeichert. Das Deployment wurde angestoßen; prüfe anschließend den Hostingstatus.':data.health?.ok?'Änderung übertragen und Erreichbarkeit erfolgreich geprüft.':data.health?'Änderung übertragen. Die Websiteprüfung meldet weiterhin ein Problem. Prüfe Diagnose und Änderungsverlauf.':'Änderung übertragen. Eine erfolgreiche Websiteprüfung wurde noch nicht bestätigt.',Boolean(data.health&&!data.health.ok));}catch(error){setMsg(error.message,true);}finally{apply.disabled=false;}};
      }catch(error){setMsg(error.message,true);}
    }
    async function rollback(id){await prepareSiteChange('rollback',id);}
    async function restoreBackup(id){await prepareSiteChange('restore',id);}
    </script>`
  );
}
