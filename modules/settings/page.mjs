import { esc } from '../core/format.mjs';
import { page } from '../core/page.mjs';
import { publicSettings } from './settings.mjs';

export function settingsPage() {
  const s = publicSettings(),
    backupMiB = Math.round(s.backupMaxFileBytes / 1024 / 1024),
    backupHours = Math.round(s.defaultBackupIntervalSeconds / 360) / 10;
  return page(
    'Einstellungen',
    `
    <header><div><h1>Einstellungen</h1><p>Wähle einen Bereich. Änderungen an der Konfiguration werden gemeinsam gespeichert.</p></div></header>
    <nav class="ui-tabs settings-tabs" aria-label="Einstellungsbereiche">
      <a href="#system">Darstellung</a><a href="#backups">Backups</a><a href="#defaults">Websites</a><a href="#alerts">Meldungen</a><a href="#seo">SEO & Tests</a>
    </nav>
    <section data-settings="system" class="form-card siteops-appearance-section" aria-labelledby="siteopsAppearanceHeading">
      <div class="sectionhead"><div><span class="eyebrow">Darstellung</span><h2 id="siteopsAppearanceHeading">Design & Farben</h2></div></div>
      <p class="lead">Passe die Akzentfarbe des gesamten SiteOps-Workspaces an. Die Einstellung gilt auch für die Kundenverwaltung.</p>
      <button type="button" class="siteops-theme-settings-button" data-siteops-theme-open aria-label="Design und Farben anpassen"><span class="siteops-theme-button-dot" aria-hidden="true"></span>Design anpassen</button>
    </section>
    <form id="configForm" class="config-form" data-unsaved-guard>
      <section data-settings="backups" class="form-card"><div class="sectionhead"><div><span class="eyebrow">Backup-Ziel</span><h2>GitHub</h2></div><span class="pill ${s.githubBackupTokenConfigured && s.githubBackupRepo ? 'ok' : ''}">${s.githubBackupTokenConfigured && s.githubBackupRepo ? 'KONFIGURIERT' : 'OFFEN'}</span></div>
        <p class="lead">SiteOps legt Versionsstände aller verwalteten Websites in einem separaten privaten GitHub-Repository ab. Der Token wird verschlüsselt in MySQL gespeichert.</p>
        <div class="formgrid">
          <label>Backup-Repository <small>Format: Besitzer/Repository, z. B. your-org/siteops-backups</small><input name="githubBackupRepo" value="${esc(s.githubBackupRepo)}" placeholder="your-org/siteops-backups"></label>
          <label>Branch <small>Normalerweise <code>main</code>.</small><input name="backupBranch" value="${esc(s.backupBranch)}"></label>
          <label class="span2">GitHub Fine-grained PAT <small>${s.githubBackupTokenConfigured ? 'Ein Token ist gespeichert. Leer lassen, um ihn unverändert zu behalten.' : 'Benötigt Contents: Read and write sowie Metadata: Read für genau das Backup-Repository.'}</small><input name="githubBackupToken" type="password" autocomplete="new-password" placeholder="${s.githubBackupTokenConfigured ? 'Token bereits gespeichert' : 'github_pat_…'}"></label>
          <label>Max. Dateigröße <small>Einzeldateien oberhalb dieses Limits werden nicht gesichert.</small><div class="inputsuffix"><input name="backupMaxFileMiB" type="number" min="1" max="90" value="${backupMiB}"><span>MiB</span></div></label>
          <label>SiteOps Basis-URL <small>Für Links und externe Integrationen.</small><input name="publicBaseUrl" type="url" value="${esc(s.publicBaseUrl)}"></label>
        </div>
        <div class="buttonrow"><button type="button" class="ghost" id="testGitHub">GitHub-Verbindung testen</button><span class="inline-status" id="githubStatus"></span></div>
      </section>

      <section data-settings="defaults" class="form-card"><div class="sectionhead"><div><span class="eyebrow">Neue Websites</span><h2>Standardwerte</h2></div></div>
        <p class="lead">Diese Werte werden beim Anlegen einer neuen Website vorgeschlagen. Pro Website kannst du sie danach separat ändern.</p>
        <div class="formgrid">
          <label>Backup-Intervall <small>Empfehlung für normale Websites: 24 Stunden.</small><div class="inputsuffix"><input name="defaultBackupHours" type="number" min="0.25" max="720" step="0.25" value="${backupHours}"><span>Std.</span></div></label>
          <label>Max. Dateien pro Backup <small>Schutz vor versehentlich zu großen Verzeichnissen.</small><input name="defaultBackupMaxFiles" type="number" min="100" max="200000" value="${s.defaultBackupMaxFiles}"></label>
          <label>Monitoring-Intervall <small>Wie oft die Website geprüft wird.</small><div class="inputsuffix"><input name="defaultMonitorIntervalSeconds" type="number" min="30" max="86400" value="${s.defaultMonitorIntervalSeconds}"><span>Sek.</span></div></label>
          <label>Fehler bis Alarm <small>Verhindert Alarm bei einem einzelnen kurzen Aussetzer.</small><input name="defaultMonitorFailureThreshold" type="number" min="1" max="20" value="${s.defaultMonitorFailureThreshold}"></label>
          <label>SSL-Warnung <small>Alarm, wenn das Zertifikat in weniger als X Tagen abläuft.</small><div class="inputsuffix"><input name="defaultSslWarnDays" type="number" min="1" max="365" value="${s.defaultSslWarnDays}"><span>Tage</span></div></label>
        </div>
      </section>

      <section data-settings="alerts" class="form-card"><div class="sectionhead"><div><span class="eyebrow">Alarme</span><h2>Benachrichtigungen</h2></div></div>
        <p class="lead">E-Mail und Webhook können parallel genutzt werden. Das SMTP-Passwort wird wie der GitHub-Token verschlüsselt gespeichert.</p>
        <div class="formgrid">
          <label>Maximale Fehlermeldungen pro Monitoring-Vorfall <small>Inklusive Erstmeldung; Wiederholungen frühestens nach 6 bzw. weiteren 24 Stunden. Entwarnung zählt nicht.</small><input name="maxIncidentAlerts" type="number" min="1" max="10" value="${s.maxIncidentAlerts}"></label>
          <label>Mailarchiv-Aufbewahrung (Tage)<input name="mailRetentionDays" type="number" min="1" max="3650" value="${s.mailRetentionDays}"></label>
          <label>Alarm-E-Mail <small>Empfänger für DOWN-, RECOVERED- und Backup-Fehler.</small><input name="alertEmail" type="email" value="${esc(s.alertEmail)}" placeholder="alerts@example.com"></label>
          <label>Webhook-URL <small>Optional, z. B. für eigene Automationen.</small><input name="webhook" type="url" value="${esc(s.webhook)}" placeholder="https://…"></label>
          <label>SMTP-Host<input name="smtpHost" value="${esc(s.smtpHost)}" placeholder="smtp.example.de"></label>
          <label>SMTP-Port<input name="smtpPort" type="number" min="1" max="65535" value="${s.smtpPort}"></label>
          <label>SMTP-Benutzer<input name="smtpUser" value="${esc(s.smtpUser)}"></label>
          <label>SMTP-Passwort <small>${s.smtpPasswordConfigured ? 'Passwort gespeichert – leer lassen für unverändert.' : 'Noch kein Passwort gespeichert.'}</small><input name="smtpPassword" type="password" autocomplete="new-password" placeholder="${s.smtpPasswordConfigured ? 'Passwort bereits gespeichert' : 'Passwort'}"></label>
          <label>Absender<input name="smtpFrom" value="${esc(s.smtpFrom)}" placeholder="SiteOps <siteops@example.com>"></label>
          <label class="check standalone"><input name="smtpSecure" type="checkbox" ${s.smtpSecure ? 'checked' : ''}> SMTP direkt mit TLS verbinden</label>
        </div>
        <div class="buttonrow"><button type="button" class="ghost" id="testAlert">Testbenachrichtigung senden</button><span class="inline-status" id="alertStatus"></span></div>
      </section>

      <section data-settings="seo" class="form-card"><div class="sectionhead"><div><span class="eyebrow">SEO / Lighthouse</span><h2>SEO-Audits</h2></div><span class="pill ${s.pageSpeedApiKeyConfigured ? 'ok' : ''}">${s.pageSpeedApiKeyConfigured ? 'PAGESPEED AKTIV' : 'OHNE PAGESPEED'}</span></div>
        <p class="lead">Der normale SEO-Crawl funktioniert ohne externe API. SiteOps prüft die Lighthouse-Unterstützung direkt beim Browser-Runner. Ohne Unterstützung wird ein Google PageSpeed Insights API-Key benötigt.</p>
        <div class="formgrid">
          <label>Standard: maximale Seiten pro Crawl <small>Schützt große Websites vor sehr langen Crawls. Pro Lauf kann der Wert angepasst werden.</small><input name="seoMaxPages" type="number" min="1" max="500" value="${s.seoMaxPages || 100}"></label>
          <label class="span2">Google PageSpeed Insights API-Key <small>${s.pageSpeedApiKeyConfigured ? 'API-Key gespeichert – leer lassen für unverändert.' : 'Optional. Benötigt für Lighthouse Performance, Accessibility, Best Practices und SEO.'}</small><input name="pageSpeedApiKey" type="password" autocomplete="new-password" placeholder="${s.pageSpeedApiKeyConfigured ? 'API-Key bereits gespeichert' : 'AIza…'}"></label>
          <label class="span2">Öffentliche Test-URL <small>Muss ohne Login öffentlich als HTML erreichbar sein. SiteOps selbst ist wegen Basic Auth kein geeignetes Testziel.</small><input name="pageSpeedTestUrl" type="url" value="https://example.com/" placeholder="https://deine-website.de/"></label>
        </div>
        <div class="buttonrow"><button type="button" class="ghost" id="testPageSpeed">PageSpeed API testen</button><span class="inline-status" id="pageSpeedStatus"></span></div>
      </section>

      <section data-settings="seo" class="form-card"><div class="sectionhead"><div><span class="eyebrow">Browser / Playwright</span><h2>Synthetic Runner</h2></div><span class="pill ${s.browserRunnerConfigured ? 'ok' : ''}">${s.browserRunnerConfigured ? 'VERBUNDEN' : 'OPTIONAL'}</span></div>
        <p class="lead">Der Browser Runner führt echte Chromium-Journeys, Formular-/Checkout-Checks und visuelle Regressionstests aus. Er läuft separat auf einem Host, der Chromium starten kann.</p>
        <div class="formgrid">
          <label class="span2">Browser Runner URL <small>Beispiel: <code>https://browser.example.com</code></small><input name="browserRunnerUrl" type="url" value="${esc(s.browserRunnerUrl || '')}" placeholder="https://browser.example.de"></label>
          <label class="span2">Runner Bearer Token <small>${s.browserRunnerTokenConfigured ? 'Token gespeichert – leer lassen für unverändert.' : 'Muss dem BROWSER_RUNNER_TOKEN des Runner-Dienstes entsprechen.'}</small><input name="browserRunnerToken" type="password" autocomplete="new-password" placeholder="${s.browserRunnerTokenConfigured ? 'Token bereits gespeichert' : 'langes zufälliges Token'}"></label>
        </div>
        <div class="buttonrow"><button type="button" class="ghost" id="testBrowserRunner">Browser Runner testen</button><span class="inline-status" id="browserRunnerStatus"></span></div>

        <details class="runner-guide" ${s.browserRunnerConfigured ? '' : 'open'}>
          <summary><span><strong>Browser Runner auf einem VPS einrichten</strong><small>Node.js + systemd · kein Docker erforderlich</small></span><span class="summary-hint">Anleitung öffnen</span></summary>
          <div class="runner-guide-body">
            <div class="notice"><strong>Architektur</strong><span>Die Hauptanwendung bleibt auf deinem normalen Node.js-Hosting. Nur Playwright/Chromium läuft als separater Dienst auf einem Linux-VPS. SiteOps verbindet sich anschließend per HTTPS und Bearer-Token mit diesem Runner.</span></div>
            <ol class="setup-steps runner-steps">
              <li><strong>Voraussetzungen prüfen</strong><span>Empfohlen: Ubuntu/Debian, Node.js 22+, npm, Git sowie sudo/root.</span>
                <pre class="codeblock"><code>node -v
npm -v
git --version</code></pre>
              </li>
              <li><strong>SiteOps auf dem VPS auschecken</strong><span>Das Repository wird nur als Quelle für den Runner benötigt.</span>
                <pre class="codeblock"><code>cd /opt
sudo git clone https://github.com/YOUR-ORG/siteOps.git siteops-source
cd /opt/siteops-source</code></pre>
              </li>
              <li><strong>Runner automatisch installieren</strong><span>Das Install-Skript legt einen eingeschränkten Systemnutzer an, installiert Chromium/Playwright, erzeugt ein Token und aktiviert den systemd-Dienst.</span>
                <pre class="codeblock"><code>sudo bash runner/install-systemd.sh</code></pre>
                <p class="runner-note">Den ausgegebenen <strong>BROWSER_RUNNER_TOKEN</strong> sicher kopieren. Er wird später in SiteOps eingetragen.</p>
              </li>
              <li><strong>Lokalen Dienst prüfen</strong><span>Der Runner lauscht standardmäßig nur auf <code>127.0.0.1:3200</code>.</span>
                <pre class="codeblock"><code>sudo systemctl status siteops-browser-runner
curl http://127.0.0.1:3200/health</code></pre>
              </li>
              <li><strong>Eigene HTTPS-Subdomain davor schalten</strong><span>Zum Beispiel <code>browser.example.com</code> → <code>127.0.0.1:3200</code>. Im Repository liegt <code>runner/nginx-siteops-browser-runner.conf.example</code> als Vorlage. Der Port 3200 sollte nicht direkt öffentlich freigegeben werden.</span></li>
              <li><strong>SiteOps verbinden</strong><span>Oben bei <em>Browser Runner URL</em> die öffentliche HTTPS-Adresse und bei <em>Runner Bearer Token</em> das erzeugte Token eintragen. Einstellungen speichern und danach <strong>Browser Runner testen</strong>.</span></li>
              <li><strong>Ersten Browser-Test anlegen</strong><span>Bei einer Website auf <em>Browser Tests</em> gehen, Journey definieren und zunächst manuell ausführen. Danach kann SiteOps die Journey geplant sowie automatisch nach Änderungen starten.</span></li>
            </ol>
            <div class="runner-guide-grid">
              <div><strong>Logs</strong><pre class="codeblock"><code>sudo journalctl -u siteops-browser-runner -f</code></pre></div>
              <div><strong>Neustart</strong><pre class="codeblock"><code>sudo systemctl restart siteops-browser-runner</code></pre></div>
              <div><strong>Token ändern</strong><pre class="codeblock"><code>sudo nano /etc/siteops-browser-runner.env
sudo systemctl restart siteops-browser-runner</code></pre></div>
              <div><strong>Update</strong><pre class="codeblock"><code>cd /opt/siteops-source
sudo git pull
sudo bash runner/install-systemd.sh</code></pre></div>
            </div>
            <div class="notice"><strong>Sicherheitsregel</strong><span>Chromium läuft nicht in der SiteOps-Hauptanwendung. Der Runner sollte lokal gebunden bleiben, nur über HTTPS veröffentlicht werden und ein langes zufälliges Token verwenden.</span></div>
          </div>
        </details>
      </section>

      <div class="sticky-save"><button type="submit">Einstellungen speichern</button><span id="configStatus" role="status"></span></div>
    </form>
    <script>
    const form=document.getElementById('configForm');
    function payload(){
      const fd=new FormData(form);
      return {
        publicBaseUrl:fd.get('publicBaseUrl'),githubBackupRepo:fd.get('githubBackupRepo').trim(),githubBackupToken:fd.get('githubBackupToken'),
        backupBranch:fd.get('backupBranch').trim(),backupMaxFileBytes:Number(fd.get('backupMaxFileMiB'))*1024*1024,
        defaultBackupIntervalSeconds:Math.round(Number(fd.get('defaultBackupHours'))*3600),defaultBackupMaxFiles:Number(fd.get('defaultBackupMaxFiles')),
        defaultMonitorIntervalSeconds:Number(fd.get('defaultMonitorIntervalSeconds')),defaultMonitorFailureThreshold:Number(fd.get('defaultMonitorFailureThreshold')),
        defaultSslWarnDays:Number(fd.get('defaultSslWarnDays')),alertEmail:fd.get('alertEmail').trim(),webhook:fd.get('webhook').trim(),
        smtpHost:fd.get('smtpHost').trim(),smtpPort:Number(fd.get('smtpPort')),smtpSecure:form.smtpSecure.checked,smtpUser:fd.get('smtpUser').trim(),
        smtpPassword:fd.get('smtpPassword'),smtpFrom:fd.get('smtpFrom').trim(),
        maxIncidentAlerts:Number(fd.get('maxIncidentAlerts')),mailRetentionDays:Number(fd.get('mailRetentionDays')),
        seoMaxPages:Number(fd.get('seoMaxPages')),pageSpeedApiKey:fd.get('pageSpeedApiKey'),browserRunnerUrl:String(fd.get('browserRunnerUrl')||'').trim(),browserRunnerToken:String(fd.get('browserRunnerToken')||'')
      };
    }
    form.onsubmit=async e=>{
      e.preventDefault();
      const button=form.querySelector('button[type=submit]');
      if(button.disabled)return;
      const body=JSON.stringify(payload());
      button.disabled=true;button.setAttribute('aria-busy','true');
      configStatus.textContent='Speichere …';
      try{
        const r=await fetch('/api/settings',{method:'PATCH',headers:{'content-type':'application/json'},body});
        const x=await r.json();
        if(!r.ok){configStatus.textContent='Fehler: '+(x.message||x.error||'Bitte Eingaben prüfen.');return;}
        if(body!==JSON.stringify(payload())){configStatus.textContent='Gespeichert. Neuere Änderungen sind noch offen.';return;}
        configStatus.textContent='Gespeichert.';
        document.dispatchEvent(new CustomEvent('siteops:form-saved',{detail:'configForm'}));
        setTimeout(()=>{if(body===JSON.stringify(payload()))location.reload()},650);
      }catch{configStatus.textContent='Speichern nicht bestätigt. Bitte Verbindung prüfen.'}
      finally{button.disabled=false;button.removeAttribute('aria-busy')}
    };
    testGitHub.onclick=async()=>{githubStatus.textContent='Prüfe…';const p=payload();const r=await fetch('/api/settings/github-test',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({githubBackupRepo:p.githubBackupRepo,githubBackupToken:p.githubBackupToken,backupBranch:p.backupBranch})}),x=await r.json();githubStatus.textContent=r.ok?'✓ '+x.repository+' erreichbar und privat':'✗ '+(x.message||x.error||JSON.stringify(x));};
    testAlert.onclick=async()=>{alertStatus.textContent='Sende…';try{const r=await fetch('/api/settings/alert-test',{method:'POST'}),x=await r.json();const details=(x.deliveries||[]).map(d=>d.channel==='email'?(d.ok?'SMTP: vom Server angenommen'+(d.messageId?' ('+d.messageId+')':''):'SMTP: '+(d.error||d.code||'fehlgeschlagen')):(d.ok?'Webhook: bestätigt':'Webhook: '+(d.error||'fehlgeschlagen'))).join(' · ');alertStatus.textContent=(r.ok?'✓ ':'✗ ')+(details||x.message||x.error||'Kein Versandstatus verfügbar.');}catch(e){alertStatus.textContent='✗ SiteOps-Server nicht erreichbar.';}};
    testPageSpeed.onclick=async()=>{pageSpeedStatus.textContent='Prüfe…';const p=payload(),url=String(form.elements.namedItem('pageSpeedTestUrl')?.value||'').trim();const r=await fetch('/api/settings/pagespeed-test',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pageSpeedApiKey:p.pageSpeedApiKey,url})}),x=await r.json();pageSpeedStatus.textContent=r.ok?'✓ '+x.url+' · Performance '+(x.result?.scores?.performance??'–')+' · SEO '+(x.result?.scores?.seo??'–'):'✗ '+(x.message||x.error||JSON.stringify(x));};
    testBrowserRunner.onclick=async()=>{browserRunnerStatus.textContent='Prüfe…';const p=payload();if(!p.browserRunnerUrl){browserRunnerStatus.textContent='✗ URL fehlt';return;}const r=await fetch('/api/settings/browser-runner-test',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({browserRunnerUrl:p.browserRunnerUrl,browserRunnerToken:p.browserRunnerToken})}),x=await r.json();browserRunnerStatus.textContent=r.ok?'✓ Runner '+(x.result?.version||'')+' erreichbar und authentifiziert':'✗ '+(x.message||x.error||JSON.stringify(x));};
    </script>`
  );
}
