import { cfg } from '../core/config.mjs';
import { page } from '../core/page.mjs';

export function setupPage() {
  return page(
    'Website hinzufügen',
    `
    <header><div><h1>Website hinzufügen</h1><p>Verbinde einen Webspace oder ein Git-Repository und lege fest, wie die Website überwacht wird.</p></div><a class="btn ghost" href="/coolify">Anwendung über Coolify</a></header>
    <nav id="setupSteps" class="hub-tabs" aria-label="Einrichtung"></nav>
        <form id="siteForm" class="config-form" data-unsaved-guard>
      <section class="form-card">
        <div class="sectionhead"><div><span class="eyebrow">1 · Zuordnung</span><h2>Website & Deployment</h2></div></div>
        <div class="formgrid">
          <label class="span2">Kunde und Projekt<select id="chooseProject" required><option value="">Bitte auswählen</option><option value="none">Eigenständige Website</option><option value="new">Neues Projekt anlegen</option></select><small id="projectInfo" role="status">Projekte werden geladen …</small></label>
          <label hidden>Kunde<select id="chooseCustomer" disabled><option value="">Bitte auswählen</option><option value="new">Neuer Kunde</option></select></label>
          <label hidden>Kundenname<input id="createCustomerName" maxlength="255" disabled></label>
          <label hidden>Projektname<input id="createProjectName" maxlength="255" disabled></label>

          <label>Anzeigename <small>Nur für SiteOps, z. B. „Dagos Shop“ oder „HSG Angeln“.</small><input name="name" required placeholder="Dagos Shop"></label>
          <label>Domain <small>Ohne https:// und ohne Pfad.</small><input name="domain" required placeholder="dagos.shop"></label>
          <label>Slug <small>Interne kurze Kennung. Wird aus der Domain vorgeschlagen.</small><input name="slug" required pattern="[a-z0-9-]+" placeholder="dagos-shop"></label>
          <label>Website-Typ <small>Bestimmt spätere Prüfungen und typische Ausschlüsse.</small><select name="siteType"><option value="wordpress">WordPress</option><option value="php" selected>PHP / HTML</option><option value="static">Statische Website</option><option value="node">Node.js Web App</option></select></label>
          <label class="span2">Deployment-Methode <small>Bei Hostinger Git ist das GitHub-Repository die Source of Truth. SiteOps schreibt dann nicht direkt auf den Live-Webspace.</small><select name="deploymentMode"><option value="webspace" selected>Direkter Webspace – SFTP / FTPS / FTP</option><option value="hostinger_git">Hostinger Git Deploy – GitHub</option></select></label>
        </div>
      </section>

      <section class="form-card" id="webspaceSection">
        <div class="sectionhead"><div><span class="eyebrow">2 · Webspace</span><h2>Direkter Dateizugriff</h2></div></div>
        <div class="notice"><strong>SFTP ist die erste Wahl.</strong><span>Nutze FTPS oder unverschlüsseltes FTP nur, wenn der Hoster kein SFTP anbietet. Zugangsdaten werden verschlüsselt gespeichert.</span></div>
        <div class="server-profile-panel">
          <label>Gespeicherte Serververbindung <small>Bei mehreren Websites auf demselben Server: Zugangsdaten übernehmen, nur den Website-Ordner ändern.</small>
            <select name="profileId" id="serverProfileSelect"><option value="">Neue Verbindung eingeben</option></select></label>
          <p id="serverProfileHint" class="lead">Noch kein Profil ausgewählt. Du kannst bestehende Zugangsdaten einmalig als Serverprofil speichern.</p>
          <div class="server-profile-save">
            <label>Profilname <input id="serverProfileName" placeholder="z. B. Hostinger Hauptserver" maxlength="120"></label>
            <button type="button" class="ghost" id="saveServerProfile">Aktuelle Zugangsdaten als Profil speichern</button>
          </div>
          <details><summary>Zugang einer bereits eingerichteten Website als Serverprofil übernehmen</summary>
            <div class="buttonrow"><select id="serverProfileSource"><option value="">Website wählen …</option></select>
              <button type="button" class="ghost" id="importServerProfile">Übernehmen</button></div>
            <small>Passwort oder SSH-Schlüssel bleiben verschlüsselt auf dem Server; sie werden nicht an deinen Browser übertragen.</small>
          </details>
        </div>
        <div class="formgrid">
          <label>Verbindungsart <small>SFTP verschlüsselt die komplette Verbindung.</small><select name="protocol"><option value="sftp" selected>SFTP – empfohlen</option><option value="ftps">FTPS</option><option value="ftp">FTP – unverschlüsselt</option></select></label>
          <label>Port <small>SFTP meist 22, FTP/FTPS meist 21.</small><input name="port" type="number" value="22"></label>
          <label class="span2">Host / Server <small>Der Servername des Hosters, nicht zwingend die Website-Domain.</small><input name="host" placeholder="ssh.example-host.de"></label>
          <label>Benutzername <small>FTP-/SFTP-Benutzer des Webspaces.</small><input name="username" autocomplete="username"></label>
          <label>Passwort <small>Wird mit dem SiteOps-Master-Key verschlüsselt gespeichert.</small><input name="password" type="password" autocomplete="new-password"></label>
          <label class="span2">Webroot / Remote Root <small>Der Ordner, in dem die Website tatsächlich liegt. Wenn der Login direkt dort startet, ist <code>/</code> richtig.</small><input name="remoteRoot" value="/" placeholder="/"></label>
        </div>
      </section>

      <section class="form-card" id="gitSection" hidden>
        <div class="sectionhead"><div><span class="eyebrow">2 · Hostinger Git</span><h2>GitHub als Source of Truth</h2></div><span class="pill">AUTO-DEPLOY</span></div>
        <div class="notice"><strong>Kein SFTP-Schreiben bei Git-Deploy.</strong><span>SiteOps committed Änderungen gesammelt in genau einem Commit auf den Deployment-Branch. Hostinger übernimmt danach den automatischen Build/Deploy. In hPanel muss das Repository bereits mit der Website verbunden und Auto-Deployment aktiviert sein.</span></div>
        <div class="formgrid">
          <label class="span2">GitHub-Repository <small>Format Besitzer/Repository, z. B. <code>your-org/customer-website</code>.</small><input name="sourceRepository" placeholder="your-org/project"></label>
          <label>Deployment-Branch <small>Der Branch, den Hostinger deployed. Normalerweise <code>main</code>.</small><input name="sourceBranch" value="main"></label>
          <label>Repository-Unterordner <small>Optional. Leer lassen, wenn die Website im Repository-Root liegt.</small><input name="sourceRoot" placeholder="z. B. website"></label>
          <label class="span2">GitHub Fine-grained PAT für dieses Quell-Repo <small>Benötigt <strong>Contents: Read and write</strong>. Dieser Token ist getrennt vom Backup-Token und wird verschlüsselt gespeichert.</small><input name="gitToken" type="password" autocomplete="new-password" placeholder="github_pat_…"></label>
          <label>Hostinger Zielverzeichnis <small>Bei klassischem PHP/HTML-Git-Deploy meist <code>public_html</code>. Dient SiteOps zur Dokumentation.</small><input name="hostingerTargetDirectory" value="public_html"></label>
          <label>Live-Domain <small>SiteOps überwacht weiterhin die echte Website nach dem Deploy.</small><input value="wird aus der Domain oben übernommen" disabled></label>
        </div>
        <div class="callout"><strong>Ablauf:</strong> SiteOps prüft und ändert GitHub → ein Commit landet auf dem Deployment-Branch → Hostinger erkennt den Push und deployed → Monitoring prüft die Live-Domain.</div>
      </section>

      <section class="form-card">
        <div class="sectionhead"><div><span class="eyebrow">3 · Verbindung</span><h2>Zugriff prüfen</h2></div></div>
        <p class="lead" id="connectionHelp">Teste den Webspace, bevor du die Website speicherst.</p>
        <div class="buttonrow"><button type="button" class="ghost" id="testConnection">Webspace-Verbindung testen</button><span class="inline-status" id="connectionStatus"></span></div>
        <div id="connectionFiles" class="file-preview"></div>
      </section>

      <section class="form-card">
        <div class="sectionhead"><div><span class="eyebrow">4 · Betrieb</span><h2>Backup & Monitoring</h2></div></div>
        <p class="lead">Auch Git-deployte Websites erhalten SiteOps-Snapshots im separaten Backup-Repository. Monitoring prüft immer die öffentliche Live-Domain.</p>
        <div class="formgrid">
          <label class="check standalone"><input name="backupEnabled" type="checkbox" checked> Automatische Backups aktivieren</label>
          <label>Backup-Intervall <div class="inputsuffix"><input name="backupHours" type="number" min="0.25" max="720" step="0.25" value="${Math.round(cfg.defaultBackupIntervalSeconds / 360) / 10}"><span>Std.</span></div></label>
          <label>Max. Dateien pro Backup<input name="backupMaxFiles" type="number" min="100" max="200000" value="${cfg.defaultBackupMaxFiles}"></label>
          <label class="check standalone"><input name="monitorEnabled" type="checkbox" checked> Erreichbarkeit überwachen</label>
          <label>Prüfintervall <div class="inputsuffix"><input name="monitorIntervalSeconds" type="number" min="30" max="86400" value="${cfg.defaultMonitorIntervalSeconds}"><span>Sek.</span></div></label>
          <label>Fehler bis Alarm<input name="monitorFailureThreshold" type="number" min="1" max="20" value="${cfg.defaultMonitorFailureThreshold}"></label>
          <label>Google Search Console<select id="chooseSearch" required><option value="">Bitte auswählen</option><option value="yes">Im Anschluss einrichten</option><option value="no">Überspringen</option></select></label>
          <label>SSL-Warnung <div class="inputsuffix"><input name="sslWarnDays" type="number" min="1" max="365" value="${cfg.defaultSslWarnDays}"><span>Tage</span></div></label>
        </div>
      </section>

      <div class="sticky-save"><button type="button" class="ghost" id="stepBack">Zurück</button><button type="button" id="stepNext">Weiter</button><button type="submit">Website anlegen</button><span id="saveSiteStatus" role="status"></span></div>
    </form>
    <script>
    const form=document.getElementById('siteForm');
    const field=name=>form.elements.namedItem(name);
    const protocol=field('protocol');
    const port=field('port');
    const domain=field('domain');
    const slug=field('slug');
    const deployment=field('deploymentMode');
    const webspaceSection=document.getElementById('webspaceSection');
    const gitSection=document.getElementById('gitSection');
    const connectionHelp=document.getElementById('connectionHelp');
    const testConnectionButton=document.getElementById('testConnection');
    const connectionStatusEl=document.getElementById('connectionStatus');
    const connectionFilesEl=document.getElementById('connectionFiles');
    const saveSiteStatusEl=document.getElementById('saveSiteStatus');
    const profileSelect=document.getElementById('serverProfileSelect');
    const profileName=document.getElementById('serverProfileName');
    const profileHint=document.getElementById('serverProfileHint');
    const profileSource=document.getElementById('serverProfileSource');
    let serverProfiles=[];
    async function loadServerProfiles(selected){
      const r=await fetch('/api/server-profiles');if(!r.ok)throw new Error('Serverprofile konnten nicht geladen werden');
      serverProfiles=await r.json();
      profileSelect.replaceChildren(new Option('Neue Verbindung eingeben',''));
      for(const p of serverProfiles){
        profileSelect.add(new Option(p.name+' · '+p.protocol.toUpperCase()+' · '+p.host,p.id));
      }
      if(selected)profileSelect.value=selected;
    }
    function selectServerProfile(){
      const chosen=serverProfiles.find(p=>p.id===profileSelect.value);
      if(chosen){
        protocol.value=chosen.protocol;
        port.value=chosen.port;
        field('host').value=chosen.host;
        field('username').value=chosen.username;
        field('password').value='';
        profileHint.textContent='Gespeicherte Zugangsdaten werden serverseitig verwendet. Passe nur den Webroot unten für diese Website an.';
      }else{
        profileHint.textContent='Neue Zugangsdaten eingeben und bei Bedarf als Profil speichern.';
      }
      for(const name of ['protocol','port','host','username','password']){
        field(name).readOnly=!!chosen;
      }
    }
    profileSelect.addEventListener('change',selectServerProfile);
    async function setupExistingSites(){
      profileSource.replaceChildren(new Option('Websites werden geladen …',''));
      profileSource.disabled=true;
      try{
        const r=await fetch('/api/server-profiles/source-sites');
        if(!r.ok)throw new Error('HTTP '+r.status);
        const sites=await r.json();
        if(!Array.isArray(sites))throw new Error('Ungültige Antwort der Website-Liste');
        profileSource.replaceChildren(new Option(
          sites.length?'Website wählen …':'Keine Website mit FTP-/SFTP-Zugang vorhanden',''));
        for(const site of sites){
          profileSource.add(new Option(site.name+' · '+site.domain+' ('+site.protocol.toUpperCase()+')',site.id));
        }
        profileSource.disabled=!sites.length;
      }catch(error){
        profileSource.replaceChildren(new Option('Websites konnten nicht geladen werden',''));
        profileSource.disabled=true;
        profileHint.textContent='Fehler beim Laden bestehender Websites: '+String(error.message||error);
      }
    }
    async function saveProfile(fromExisting){
      const name=profileName.value.trim();
      if(!name){profileHint.textContent='Bitte zuerst einen Profilnamen eingeben.';profileName.focus();return;}
      const endpoint=fromExisting?'/api/server-profiles/from-site':'/api/server-profiles';
      const body=fromExisting?{name,site_id:profileSource.value}:{
        name,protocol:protocol.value,host:field('host').value,port:Number(port.value),
        username:field('username').value,password:field('password').value
      };
      if(fromExisting&&!body.site_id){profileHint.textContent='Bitte eine bestehende Website auswählen.';return;}
      const r=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const result=await r.json();if(!r.ok)throw new Error(result.message||result.error||'Profil konnte nicht gespeichert werden');
      await loadServerProfiles(result.id);
      selectServerProfile();
      profileHint.textContent='Serverprofil gespeichert. Das Passwort bleibt verschlüsselt auf dem Server.';
    }
    document.getElementById('saveServerProfile').addEventListener('click',()=>{
      saveProfile(false).catch(e=>profileHint.textContent='Fehler: '+e.message);
    });
    document.getElementById('importServerProfile').addEventListener('click',()=>{
      saveProfile(true).catch(e=>profileHint.textContent='Fehler: '+e.message);
    });
    loadServerProfiles().catch(e=>profileHint.textContent='Fehler: '+e.message);
    setupExistingSites();

    let slugTouched=false;
    slug.addEventListener('input',()=>slugTouched=true);

    function stripProtocol(value){
      let v=String(value||'').trim();
      if(v.toLowerCase().startsWith('https://'))v=v.slice(8);
      else if(v.toLowerCase().startsWith('http://'))v=v.slice(7);
      if(v.toLowerCase().startsWith('www.'))v=v.slice(4);
      while(v.endsWith('/'))v=v.slice(0,-1);
      return v;
    }
    function trimSlashes(value){
      let v=String(value||'').trim();
      while(v.startsWith('/'))v=v.slice(1);
      while(v.endsWith('/'))v=v.slice(0,-1);
      return v;
    }
    function slugify(value){
      return stripProtocol(value).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
    }

    domain.addEventListener('input',()=>{if(!slugTouched)slug.value=slugify(domain.value);});
    protocol.addEventListener('change',()=>{port.value=protocol.value==='sftp'?22:21;});

    function syncDeployment(){
      const git=deployment.value==='hostinger_git';
      webspaceSection.hidden=git;
      gitSection.hidden=!git;
      webspaceSection.style.display=git?'none':'';
      gitSection.style.display=git?'':'none';
      webspaceSection.dataset.visible=git?'false':'true';
      gitSection.dataset.visible=git?'true':'false';
      testConnectionButton.textContent=git?'GitHub-Quelle testen':'Webspace-Verbindung testen';
      connectionHelp.textContent=git
        ?'Prüft Repository, Branch und Schreibzugriff auf das GitHub-Quell-Repository.'
        :'Teste den Webspace, bevor du die Website speicherst.';
      connectionStatusEl.textContent='';
      connectionFilesEl.innerHTML='';
    }

    deployment.addEventListener('change',syncDeployment);
    syncDeployment();

    function data(){
      const fd=new FormData(form);
      return {
        name:String(fd.get('name')||'').trim(),
        domain:stripProtocol(fd.get('domain')),
        slug:String(fd.get('slug')||'').trim(),
        siteType:fd.get('siteType'),
        deploymentMode:fd.get('deploymentMode'),
        protocol:fd.get('protocol'),
        profileId:fd.get('profileId')||undefined,
        host:String(fd.get('host')||'').trim(),
        port:Number(fd.get('port')),
        username:String(fd.get('username')||'').trim(),
        password:String(fd.get('password')||''),
        remoteRoot:String(fd.get('remoteRoot')||'/').trim()||'/',
        sourceRepository:trimSlashes(fd.get('sourceRepository')),
        sourceBranch:String(fd.get('sourceBranch')||'main').trim()||'main',
        sourceRoot:trimSlashes(fd.get('sourceRoot')),
        gitToken:String(fd.get('gitToken')||''),
        hostingerTargetDirectory:String(fd.get('hostingerTargetDirectory')||'public_html').trim()||'public_html',
        backupEnabled:field('backupEnabled').checked,
        backupIntervalSeconds:Math.round(Number(fd.get('backupHours'))*3600),
        backupMaxFiles:Number(fd.get('backupMaxFiles')),
        monitorEnabled:field('monitorEnabled').checked,
        monitorIntervalSeconds:Number(fd.get('monitorIntervalSeconds')),
        monitorFailureThreshold:Number(fd.get('monitorFailureThreshold')),
        sslWarnDays:Number(fd.get('sslWarnDays'))
      };
    }

    testConnectionButton.addEventListener('click',async()=>{
      connectionStatusEl.textContent='Prüfe…';
      connectionFilesEl.innerHTML='';
      try{
        const r=await fetch('/api/site-connection-test',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data())});
        const x=await r.json();
        if(!r.ok){
          connectionStatusEl.textContent='✗ '+(x.message||x.error||JSON.stringify(x));
          return;
        }
        connectionStatusEl.textContent='✓ '+(x.mode==='hostinger_git'?'GitHub-Quelle erreichbar':'Verbindung erfolgreich');
        const prefix=x.repository?'<strong>'+x.repository+' · '+x.branch+'</strong><br>':'';
        connectionFilesEl.innerHTML=prefix+(x.entries.length
          ?'Gefundene Einträge: '+x.entries.map(e=>(e.type==='directory'?'Ordner: ':'Datei: ')+e.name).join(' · ')
          :'Verbindung erfolgreich, Ordner ist leer.');
      }catch(error){
        connectionStatusEl.textContent='✗ '+String(error?.message||error);
      }
    });

    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(form.dataset.step!=='4'){document.getElementById('stepNext').click();return}
      if(form.dataset.saving)return;
      form.dataset.saving='1';
      saveSiteStatusEl.textContent='Lege Website an …';
      try{
        const payload=data();
        const r=await fetch('/api/sites',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
        const x=await r.json();
        if(!r.ok)throw Error(x.message||x.error||'Anlegen fehlgeschlagen');
        document.dispatchEvent(new CustomEvent('siteops:form-saved',{detail:'siteForm'}));
        form.hidden=true;
        document.getElementById('setupSteps').hidden=true;
        await window.finishSiteSetup(x,payload.domain);
      }catch(error){
        saveSiteStatusEl.textContent='Fehler: '+String(error?.message||error);
      }finally{if(!form.hidden)delete form.dataset.saving}
    });
    </script>`
  );
}
