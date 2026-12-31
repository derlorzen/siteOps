// SiteOps CRM workspace — projects first, project board second, time directly on tasks.
// No UI framework or third-party browser dependencies.
(() => {
  'use strict';
  const root = document.getElementById('crmRoot');
  if (!root) return;
  const $ = id => document.getElementById(id);
  const esc = x => String(x ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const eur = cents => (Number(cents || 0)/100).toLocaleString('de-DE',{style:'currency',currency:'EUR'});
  const day = value => value&&Number.isFinite(new Date(value).getTime())?new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value)):'';
  const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const hour = seconds => {
    const s = Math.max(0,Math.floor(Number(seconds)||0));
    return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':');
  };
  const statusOrder = ['backlog','open','in_progress','review','done'];
  const statusName = {backlog:'Ideen',open:'Offen',in_progress:'In Arbeit',review:'Abnahme',done:'Erledigt'};
  const priorityName = {low:'Niedrig',normal:'Normal',high:'Hoch',urgent:'Dringend'};
  const state = {
    customers:[],projects:[],tasks:[],entries:[],invoices:[],sites:[],siteLinks:[],cmsInstallations:{installations:[]},settings:{},
    board:null,boardLoading:false,boardError:'',projectId:'',token:0,saving:false,
    search:'',customerFilter:'',statusFilter:'all',projectSort:'name',view:'board',mobileColumn:'open',
    dialog:'',taskId:'',taskDetail:null,loading:true,recurring:[],timeCustomerFilter:'',timeProjectFilter:'',invoiceDirty:false,
    sourceErrors:{},overview:null,activityEntries:[],activityLoading:false,activityError:'',activityFilter:'all'
  };
  let noticeTimer = 0;
  const userError = error => error?.message || String(error);
  async function api(url, method = 'GET', payload) {
    const response = await fetch(url,{
      method,credentials:'same-origin',signal:AbortSignal.timeout(method==='GET'?30000:120000),
      headers:payload === undefined ? {} : {'content-type':'application/json'},
      body:payload === undefined ? undefined : JSON.stringify(payload)
    });
    const content = await response.json().catch(()=>({}));
    if (!response.ok) throw Error(content.message || content.error || 'HTTP '+response.status);
    return content;
  }
  function notice(message, error=false) {
    const slot=$('crmNotice');
    if (!slot) return;
    slot.textContent=message;
    slot.classList.toggle('is-error',error);
    if(!error)window.siteopsMotion?.success(slot);
    clearTimeout(noticeTimer);
    noticeTimer=setTimeout(()=>{slot.textContent='';slot.classList.remove('is-error');},6500);
  }
  const findProject = id => state.projects.find(p=>p.id===id);
  const findCustomer = id => state.customers.find(c=>c.id===id);
  const findTask = id => state.tasks.find(t=>t.id===id) ||
    statusOrder.flatMap(status => state.board?.columns[status] || []).find(t => t.id===id);
  const projectTasks = id => state.tasks.filter(t=>t.project_id===id);
  const tracked = id => state.entries.filter(e=>projectTasks(id).some(t=>t.id===e.task_id))
    .reduce((n,e)=>n+Number(e.duration_seconds||0),0);
  function currentRoute() {
    const path=window.location.pathname.replace(/\/$/,'')||'/billing';
    const found=path.match(/^\/billing\/projects\/([a-f0-9-]{36})$/i);
    if(found)return {section:'project',id:found[1]};
    if(path==='/billing/customers')return {section:'customers'};
    if(path==='/billing/time')return {section:'time'};
    if(path==='/billing/invoices')return {section:'invoices'};
    if(path==='/billing/settings')return {section:'settings'};
    if(path==='/billing/activity')return {section:'activity'};
    return {section:'projects'};
  }
  function navigation() {
    const active=currentRoute().section;
    const items=[
      ['projects','/billing','▦','Projekte'],
      ['websites','/websites','◎','Websites'],
      ['customers','/billing/customers','◎','Kunden'],
      ['time','/billing/time','◷','Zeiten'],
      ['invoices','/billing/invoices','▤','Rechnungen'],
      ['activity','/billing/activity','◷','Aktivität'],
      ['settings','/billing/settings','⚙','Einstellungen']
    ];
    return items.map(([section,path,icon,label])=>'<a class="crm-nav-link'+
      ((section==='projects'&&active==='project')||active===section?' is-active':'')+
      '" href="'+path+'" data-route="'+path+'"'+
      ((section==='projects'&&active==='project')||active===section?' aria-current="page"':'')+
      '><span class="crm-nav-icon" aria-hidden="true">'+icon+'</span><span>'+label+'</span></a>').join('');
  }
  root.innerHTML=[
    '<div class="crm-app"><aside class="crm-sidebar"><div class="crm-brand"><span class="crm-brand-mark">S</span><div><strong>SiteOps</strong><small>Workspace</small></div></div>',
    '<nav class="crm-nav" aria-label="Kundenverwaltung">'+navigation()+'</nav>',
    '<p class="crm-nav-foot">Kunden <span aria-hidden="true">›</span> Projekte <span aria-hidden="true">›</span> Tasks</p></aside>',
    '<div class="crm-content"><header class="crm-topbar"><div class="crm-topbar-label"><span class="crm-topbar-mark">S</span><strong>Kunden-Workspace</strong></div>',
    '<div id="crmTopActions" class="crm-top-actions"></div></header>',
    '<div id="crmGlobalTimer" class="crm-global-timer" hidden></div>',
    '<div id="crmNotice" class="crm-notice" role="status" aria-live="polite"></div>',
    '<main id="crmMain" class="crm-main"><div class="crm-loading">Projekte werden geladen …</div></main>',
    '<dialog id="crmDialog" class="crm-dialog" aria-label="Bearbeiten"><div id="crmDialogContent"></div></dialog>',
    '</div></div>'
  ].join('');
  const dom = content => {$('crmMain').innerHTML=(Object.keys(state.sourceErrors).length?'<div class="ui-feedback" role="status"><strong>Einige Daten sind nicht aktuell verfügbar.</strong><p>Die zuletzt geladenen Inhalte bleiben sichtbar. Prüfe die Verbindung und lade die Daten erneut.</p>'+button('Erneut laden','reload-workspace','','crm-btn-ghost')+'</div>':'')+content;};
  const heading = (eyebrow,title,sub,actions='') =>
    '<div class="crm-heading"><div><span class="crm-kicker">'+eyebrow+'</span><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div>'+
    '<div class="crm-heading-actions">'+actions+'</div></div>';
  const button = (label,action,extra='',variant='') =>
    '<button type="button" class="crm-btn '+variant+'" data-action="'+action+'" '+extra+'>'+label+'</button>';
  const formVal = (form,name) => form.elements.namedItem(name)?.value || '';
  const field = (label,name,value='',opts='') =>
    '<label class="crm-field"><span>'+label+'</span><input name="'+name+'" value="'+esc(value)+'" '+opts+'></label>';
  const select = (name,items,value='',options='') =>
    '<select name="'+name+'" '+options+'>'+items.map(([key,label])=>'<option value="'+esc(key)+'"'+
    (String(key)===String(value)?' selected':'')+'>'+esc(label)+'</option>').join('')+'</select>';
  const customerOptions = () => state.customers.map(c=>[c.id,c.name]);
  function badge(value,type='') {return '<span class="crm-badge '+type+'">'+esc(value)+'</span>';}
  const taskColor = priority => priority==='urgent'?'danger':priority==='high'?'warning':'';
  const isOverdue = t => t.due_date && day(t.due_date)<today() && t.status!=='done';
  const timer = () => state.entries.find(e=>e.started_at);
  function durationStarted(started) {
    const str=String(started);
    const parsed = started instanceof Date ? started : new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(str)?str:str.replace(' ','T')+'Z');
    return Math.max(0,Math.floor((Date.now()-parsed.getTime())/1000));
  }
  function updateTimer() {
    const running=timer(),target=$('crmGlobalTimer');
    if (!target) return;
    if(!running){target.hidden=true;target.innerHTML='';return;}
    target.hidden=false;
    if(target.dataset.entryId!==running.id){
      target.dataset.entryId=running.id;
      target.innerHTML='<span class="crm-live-dot"></span><div class="crm-timer-info"><strong>Zeiterfassung läuft</strong><small>'+
        esc(running.customer_name||'')+' · '+esc(running.task_name||'Task')+'</small></div>'+
        '<strong id="crmTimerClock" class="crm-clock">00:00:00</strong>'+
        button('Stoppen','stop-timer','','crm-btn-danger');
    }
    const clock=$('crmTimerClock');if(clock)clock.textContent=hour(durationStarted(running.started_at));
    root.querySelectorAll('[data-running-clock]').forEach(e=>{e.textContent=hour(durationStarted(running.started_at));});
  }
  const loadedSources=new Set();
  async function reload(onlyMissing=false) {
    // The board must remain usable even when an unrelated invoice, site or settings endpoint is unavailable.
    const names=['customers','projects','tasks','entries','invoices','sites','settings','siteLinks','cmsInstallations'];
    const urls=[
      '/api/billing/customers','/api/billing/projects','/api/billing/tasks',
      '/api/billing/entries','/api/billing/invoices','/api/sites','/api/billing/settings','/api/site-projects','/api/lorzcms/overview'
    ];
    const section=currentRoute().section;
    const needed=new Set(['customers','projects','entries',...({
      projects:['tasks','sites','siteLinks'], project:['tasks','sites','siteLinks','cmsInstallations','invoices'],
      invoices:['invoices','tasks'],settings:['settings'],time:['tasks'],customers:['invoices','tasks']
    }[section]||[])]);
    const results=await Promise.allSettled(urls.map((url,i)=>needed.has(names[i])&&(!onlyMissing||!loadedSources.has(names[i]))?api(url):undefined));
    for (let i=0;i<names.length;i++){
      const result=results[i];
      if(result.status==='fulfilled'){if(result.value===undefined)continue;loadedSources.add(names[i]);state[names[i]]=result.value;delete state.sourceErrors[names[i]];}
      else if(i<2) throw Error('Kunden und Projekte konnten nicht geladen werden: '+userError(result.reason));
      else {
        state.sourceErrors[names[i]]=true;
        // Keep the most recently loaded data if an optional endpoint temporarily fails.
        if(!state[names[i]]) state[names[i]]=names[i]==='settings'?{}:[];
        console.error('optional CRM endpoint failed:',names[i],result.reason);
      }
    }
    state.loading=false;
    updateTimer();
    render();
  }
  async function reloadAfterChange(reloadBoard=false) {
    loadedSources.clear();await reload();
    if(reloadBoard&&state.projectId)await loadBoard(state.projectId);
  }
  async function loadBoard(id) {
    const token=++state.token;
    state.projectId=id;state.board=null;state.overview=null;state.boardError='';state.boardLoading=true;
    render();
    try {
      const [board,recurring,overview,activity]=await Promise.all([
        api('/api/billing/boards/'+encodeURIComponent(id)),
        api('/api/billing/projects/'+encodeURIComponent(id)+'/recurring').catch(()=>[]),
        api('/api/workspace/projects/'+encodeURIComponent(id)+'/overview').catch(error=>{
          console.error('Project overview',error);return null;
        }),
        api('/api/workspace/activity?project_id='+encodeURIComponent(id)+'&limit=15').catch(()=>({entries:[]}))
      ]);
      if(token!==state.token)return;
      state.board=board;state.recurring=recurring;state.overview=overview;
      state.activityEntries=activity.entries||[];
    } catch(error){
      if(token!==state.token)return;
      state.boardError=userError(error);
    } finally {
      if(token===state.token){
        state.boardLoading=false;render();
        const requestedTask=new URLSearchParams(window.location.search).get('task');
        if(requestedTask && state.board && statusOrder.some(key=>
            (state.board.columns[key]||[]).some(item=>item.id===requestedTask))){
          history.replaceState({},'',window.location.pathname);
          taskModal(requestedTask);
        }
      }
    }
  }
  function navigate(path) {
    if(window.location.pathname!==path)history.pushState({},'',path);
    void reload(true).catch(error=>notice(userError(error),true));
    render();
    const route=currentRoute();
    if(route.section==='project'){
      if(route.id!==state.projectId || !state.board) void loadBoard(route.id);
      else {
        const requestedTask=new URLSearchParams(window.location.search).get('task');
        if(requestedTask && statusOrder.some(key=>(state.board.columns[key]||[]).some(t=>t.id===requestedTask))){
          history.replaceState({},'',window.location.pathname);
          taskModal(requestedTask);
        }
      }
    }
    if(route.section==='activity')void loadWorkspaceActivity();
    window.scrollTo(0,0);
  }
  function render() {
    document.dispatchEvent(new Event('siteops:navigation'));
    const route=currentRoute();
    root.querySelector('.crm-nav').innerHTML=navigation();
    $('crmTopActions').innerHTML=route.section==='project'
      ?'<a class="crm-btn crm-btn-ghost" href="/billing" data-route="/billing">← Alle Projekte</a>':'';
    if(state.loading){dom('<div class="crm-loading">Workspace wird geladen …</div>');return;}
    if(route.section==='project')dom(projectPage(route.id));
    else if(route.section==='projects')dom(projectListPage());
    else if(route.section==='customers')dom(customerPage());
    else if(route.section==='time')dom(timePage());
    else if(route.section==='invoices')dom(invoicePage());
    else if(route.section==='activity')dom(activityPage());
    else dom(settingsPage());
    updateTimer();
  }
  function projectListPage() {
    const visible=state.projects.filter(p=>{
      const customer=findCustomer(p.customer_id);
      const phrase=(p.name+' '+(customer?.name||'')+' '+(p.description||'')).toLocaleLowerCase('de-DE');
      return phrase.includes(state.search.toLocaleLowerCase('de-DE')) &&
        (!state.customerFilter||p.customer_id===state.customerFilter) &&
        (state.statusFilter==='all'||p.status===state.statusFilter);
    });
    visible.sort((a,b)=>{
      const urgent=p=>projectTasks(p.id).filter(isOverdue).length;
      return (state.projectSort==='attention'?urgent(b)-urgent(a):0)||a.name.localeCompare(b.name,'de')||a.id.localeCompare(b.id);
    });
    const rows=visible.map(p=>{
      const tasks=projectTasks(p.id),complete=tasks.filter(t=>t.status==='done').length,overdue=tasks.filter(isOverdue).length,customer=findCustomer(p.customer_id);
      const url='/billing/projects/'+p.id;
      return '<tr><td data-label="Projekt"><a class="ui-identity" href="'+url+'" data-route="'+url+'">'+esc(p.name)+'</a>'+ (overdue?'<small>'+overdue+' Aufgaben überfällig</small>':'')+'</td>'+
        '<td data-label="Kunde">'+esc(customer?.name||'Nicht zugeordnet')+'</td><td data-label="Status">'+badge(p.status==='completed'?'Abgeschlossen':p.status==='paused'?'Pausiert':'Aktiv',p.status==='active'?'positive':'')+'</td>'+
        '<td data-label="Aufgaben">'+(state.sourceErrors.tasks?'Aufgabenstand nicht verfügbar':tasks.length?complete+' von '+tasks.length+' erledigt':'Noch keine Aufgaben')+'</td><td data-label="Zeit">'+(state.sourceErrors.entries?'Nicht verfügbar':new Intl.NumberFormat('de-DE',{maximumFractionDigits:1}).format(tracked(p.id)/3600)+' Std.')+'</td>'+
        '<td><a class="ui-row-action" href="'+url+'" data-route="'+url+'">Projekt öffnen →</a></td></tr>';
    }).join('');
    const assigned=new Set(state.siteLinks.map(link=>link.site_id)),independent=state.sites.filter(site=>!assigned.has(site.id)).length;
    return heading('Kunden & Projekte','Projekte','Aufgaben, Websites, Zeiten und Abrechnung im jeweiligen Kundenprojekt bearbeiten.',
      button('Neues Projekt','new-project','','crm-btn-primary')+button('Kunde anlegen','new-customer','','crm-btn-ghost'))+
      '<dl class="ui-summary">'+[
        [state.projects.length,'Projekte'],[state.sourceErrors.tasks?'–':state.tasks.filter(t=>t.status!=='done').length,'Offene Aufgaben'],
        [state.sourceErrors.tasks?'–':state.tasks.filter(isOverdue).length,'Überfällig'],[state.sourceErrors.entries?'–':new Intl.NumberFormat('de-DE',{maximumFractionDigits:1}).format(state.entries.reduce((sum,entry)=>sum+Number(entry.duration_seconds),0)/3600)+' Std.','Erfasste Zeit']
      ].map(([value,label])=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>'+
      '<div class="crm-filters"><label class="crm-search"><input aria-label="Projekte oder Kunden suchen" type="search" id="crmProjectSearch" placeholder="Projekte oder Kunden suchen" value="'+esc(state.search)+'" autocomplete="off"></label>'+
      '<label class="crm-filter-label">Kunde '+select('crmCustomerFilter',[['','Alle Kunden'],...customerOptions()],state.customerFilter,'id="crmCustomerFilter"')+'</label>'+
      '<label class="crm-filter-label">Status '+select('crmStatusFilter',[['all','Alle'],['active','Aktiv'],['paused','Pausiert'],['completed','Abgeschlossen']],state.statusFilter,'id="crmStatusFilter"')+'</label>'+
      '<label class="crm-filter-label">Sortierung '+select('crmProjectSort',[['name','Name'],['attention','Überfällige Aufgaben']],state.projectSort,'id="crmProjectSort"')+'</label></div>'+
      '<p role="status" class="ui-meta">'+visible.length+' von '+state.projects.length+' Projekten</p><div class="tablewrap"><table class="ui-data-table" id="crmProjectTable"><caption class="ui-sr-only">Kundenprojekte mit Status, Aufgaben und Zeitaufwand</caption><thead><tr><th scope="col">Projekt</th><th scope="col">Kunde</th><th scope="col">Status</th><th scope="col">Aufgaben</th><th scope="col">Zeit</th><th scope="col">Nächster Schritt</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+
      (rows?'':'<div class="crm-empty"><h2>Keine passenden Projekte</h2><p>Ändere die Filter oder lege ein neues Kundenprojekt an.</p></div>')+
      (independent?'<p class="ui-meta">'+independent+' Websites sind noch keinem Projekt zugeordnet. <a href="/websites">Websites zuordnen</a></p>':'');
  }

  function prettyDate(value) {
    if(!value)return '–';
    const d=new Date(value);
    return Number.isNaN(d.valueOf())?String(value).slice(0,16):new Intl.DateTimeFormat('de-DE',
      {dateStyle:'short',timeStyle:'short',timeZone:'Europe/Berlin'}).format(d);
  }
  const activityNames={task:'Tasks',comment:'Kommentare',monitor:'Monitoring',
    backup:'Backups',deploy:'Deployments',time:'Zeiterfassung',invoice:'Rechnungen'};
  function activityTimeline(entries){
    if(!entries.length)return '<div class="crm-empty">Noch keine Aktivitäten vorhanden.</div>';
    return '<div class="crm-timeline">'+entries.map(e=>
      '<a class="crm-timeline-entry" href="'+esc(e.url||'/billing')+'"'+
      ((e.url||'').startsWith('/billing')?' data-route="'+esc(e.url)+'"':'')+'>'+
      '<span class="crm-timeline-icon">'+({task:'☑',comment:'☷',monitor:'◈',backup:'▤',
        deploy:'⇪',time:'◷',invoice:'▧'}[e.kind]||'•')+'</span>'+
      '<span class="crm-timeline-content"><strong>'+esc(e.title)+'</strong>'+
      '<small>'+esc(e.description||'')+'</small></span>'+
      '<span class="crm-timeline-time">'+prettyDate(e.occurred_at)+'</span></a>'
    ).join('')+'</div>';
  }
  const projectSections=[['overview','Übersicht'],['tasks','Aufgaben'],['websites','Websites'],['billing','Zeiten & Abrechnung'],['activity','Aktivität'],['settings','Einstellungen']];
  function projectSection(){
    const hash=location.hash.slice(1);
    return projectSections.some(([key])=>key===hash)?hash:'overview';
  }
  function project360Panel(){
    const data=state.overview;
    if(!data)return '<section class="crm-360-panel"><h2>Projektübersicht</h2><p class="crm-muted">'+(state.boardLoading?'Projektkennzahlen werden geladen …':'Projektkennzahlen sind momentan nicht verfügbar.')+'</p>'+
      button('Erneut laden','retry-board','','crm-btn-ghost')+'</section>';
    const time=data.time||{},activeIncidents=data.incidents||[];
    return '<section class="crm-360-panel"><div class="crm-panel-head"><div><h2>Handlungsbedarf</h2><p>Was steht an und wo gibt es offene Probleme?</p></div></div>'+
      '<div class="crm-360-kpis">'+[
        [data.sites.length,'Websites','websites'],
        [Number(data.task_counts?.overdue||0),'Überfällige Aufgaben','tasks'],
        [(Number(time.unbilled_seconds||0)/3600).toFixed(1)+' h','Noch nicht abgerechnet','billing'],
        [eur(time.unbilled_cents),'Offener Leistungswert','billing']
      ].map(([value,label,section])=>'<button type="button" class="crm-project-kpi" data-action="project-section" data-section="'+section+'"><strong>'+esc(value)+'</strong><small>'+esc(label)+'</small></button>').join('')+'</div>'+
      '<div class="hub-head"><h3>Website-Zustand</h3><a href="/setup?project_id='+encodeURIComponent(state.projectId)+'">Website hinzufügen</a></div>'+
      (data.sites.length?data.sites.map(site=>'<a class="crm-360-site" href="/sites/'+encodeURIComponent(site.slug)+'"><span><strong>'+esc(site.name)+'</strong><small>'+esc(site.domain)+'</small><small>'+esc([({coolify:'Coolify',hostinger_git:'Hostinger Git',webspace:'Webspace'})[site.deployment_mode],site.deployment_status,site.cms_version?'LorzCMS '+site.cms_version:'',site.ssl_days!=null?'SSL · '+site.ssl_days+' Tage':'SSL offen',site.last_backup_at?'Backup · '+day(site.last_backup_at):'Kein Backup-Nachweis'].filter(Boolean).join(' · '))+'</small></span>'+
        badge(site.status?.label||'Status unbekannt',site.status?.tone==='positive'?'positive':site.status?.tone==='danger'?'danger':'')+'</a>').join(''):'<p class="crm-muted">Noch keine Websites im Projekt.</p>')+
      (activeIncidents.length?'<p>'+activeIncidents.length+' offene Störung(en). Details findest du in der Website-Überwachung.</p>':'')+
      button('Websites verwalten','project-section','data-section="websites"','crm-btn-ghost')+' <a class="crm-btn crm-btn-ghost" href="/billing/projects/'+encodeURIComponent(state.projectId)+'/share">Kundenansicht</a></section>';
  }
  function projectBillingPanel(id){
    const data=state.overview,entries=state.entries.filter(e=>e.project_id===id);
    return '<section class="crm-360-panel"><div class="crm-panel-head"><div><h2>Zeiten & Abrechnung</h2><p>Nur erfasste Leistungen und Rechnungen dieses Projekts.</p></div>'+
      '<a class="crm-btn crm-btn-ghost" href="/billing/time?project_id='+encodeURIComponent(id)+'">Zeitbuchungen öffnen</a></div>'+
      (data?'<div class="crm-360-kpis"><div><strong>'+hour(data.time?.total_seconds)+'</strong><small>Erfasst</small></div><div><strong>'+hour(data.time?.unbilled_seconds)+'</strong><small>Noch nicht abgerechnet</small></div><div><strong>'+eur(data.time?.unbilled_cents)+'</strong><small>Offener Leistungswert</small></div></div>':'<p class="crm-muted">Abrechnungsübersicht derzeit nicht verfügbar.</p>')+
      '<h3>Letzte Zeitbuchungen</h3>'+
      (entries.length?entries.slice(0,10).map(e=>'<div class="crm-360-invoice"><span><strong>'+esc(e.task_name)+'</strong><small>'+day(e.entry_date)+' · '+esc(e.description||'')+'</small></span><span>'+hour(e.duration_seconds)+'</span></div>').join(''):'<p class="crm-muted">Noch keine Zeitbuchungen.</p>')+
      '<h3>Rechnungen zu diesem Projekt</h3>'+
      ((data?.invoices||[]).length?data.invoices.map(i=>'<a class="crm-360-invoice" href="/billing/invoices" data-route="/billing/invoices"><span><strong>'+esc(i.invoice_number||'Entwurf')+'</strong><small>'+esc(i.status)+' · Projektanteil netto '+eur(i.project_net_cents)+'</small></span><span>→</span></a>').join(''):data?'<p class="crm-muted">Noch keine Rechnungen aus Projektzeiten.</p>':'')+'</section>';
  }
  async function loadWorkspaceActivity(){
    state.activityLoading=true;state.activityError='';
    render();
    try{
      const result=await api('/api/workspace/activity?limit=80');
      if(currentRoute().section!=='activity')return;
      state.activityEntries=result.entries||[];
    }catch(e){state.activityError=userError(e);}
    finally{
      state.activityLoading=false;
      if(currentRoute().section==='activity')render();
    }
  }
  function activityPage(){
    const all=state.activityEntries||[];
    const filter=state.activityFilter;
    const visible=filter==='all'?all:all.filter(item=>item.kind===filter);
    return heading('WORKSPACE','Aktivitäten','Änderungen an Tasks, Zeiten, Rechnungen und Websites chronologisch.')+
      '<section class="crm-activity-panel"><div class="crm-panel-head"><div>'+
      '<h2>Aktivitätsprotokoll</h2><p>Die letzten 80 Ereignisse aus allen Projekten und Websites.</p></div>'+
      '<div class="crm-inline-row"><label class="crm-field"><span>Art</span>'+
      select('activityFilter',[['all','Alle Ereignisse'],...Object.entries(activityNames)],filter,
        'id="crmActivityFilter"')+'</label>'+
      button('Aktualisieren','refresh-activity','','crm-btn-ghost')+'</div></div>'+
      (state.activityLoading?'<div class="crm-loading">Ereignisse laden …</div>':
      state.activityError?'<p class="crm-error">'+esc(state.activityError)+'</p>':
      activityTimeline(visible))+'</section>';
  }

  function projectPage(id) {
    const project=findProject(id);
    if(!project)return heading('PROJEKT','Projekt nicht gefunden','Bitte zur Projektübersicht zurückkehren.')+
      '<a class="crm-btn" href="/billing" data-route="/billing">Alle Projekte</a>';
    const customer=findCustomer(project.customer_id);
    const taskList=projectTasks(id),complete=taskList.filter(t=>t.status==='done').length;
    const totalSeconds=tracked(id),progress=taskList.length?Math.round(100*complete/taskList.length):0;
    const linkedSites=state.siteLinks.filter(link=>link.project_id===id);
    const availableSites=state.sites.filter(site=>!state.siteLinks.some(link=>link.site_id===site.id));
    const cmsBySite=new Map((state.cmsInstallations.installations||[]).map(c=>[c.siteId,c]));
    const cmsSites=linkedSites.filter(link=>cmsBySite.has(link.site_id));
    const section=projectSection();
    const cmsPanel='<section class="crm-project-websites crm-project-cms">'+
      '<div class="crm-panel-head"><div><h2>LorzCMS in diesem Projekt</h2>'+
      '<p>Installation, CMS-Core und Redaktionszugriff direkt im Projekt verwalten.</p></div>'+
      '<a class="crm-btn crm-btn-ghost" href="/lorzcms">CMS-Zentrale →</a></div>'+
      (cmsSites.length?cmsSites.map(link=>{
        const installation=cmsBySite.get(link.site_id);
        return '<div class="crm-linked-site"><span class="crm-project-icon">◈</span><div>'+
          '<strong>'+esc(link.site_name)+'</strong><small>'+esc(installation.version||'Installation in Vorbereitung')+
          ' · '+esc(installation.state)+'</small></div>'+
          '<a class="crm-btn crm-btn-ghost" href="'+esc(installation.baseUrl)+'/admin/" target="_blank" rel="noopener">Redaktion ↗</a>'+
          '<a class="crm-btn crm-btn-ghost" href="/lorzcms">Verwalten →</a></div>';
      }).join(''):'<p class="crm-muted">Noch kein LorzCMS in diesem Projekt. Eine Installation kann in der CMS-Zentrale zugeordnet werden.</p>')+
      '<a class="crm-btn crm-btn-primary" href="/lorzcms/new">+ LorzCMS-Website anlegen</a></section>';
    const sitePanel='<section class="crm-project-websites"><div class="crm-panel-head"><div><h2>Websites im Projekt</h2>'+
      '<p>Monitoring, SEO, Backups und Deployments direkt mit diesem Projekt verbinden.</p></div></div>'+
      '<div class="crm-linked-site-list">'+(linkedSites.map(link=>
      '<div class="crm-linked-site"><span class="crm-project-icon">◎</span><div><strong>'+esc(link.site_name)+'</strong>'+
      '<small>'+esc(link.domain)+'</small></div>'+
      '<a class="crm-btn crm-btn-ghost" href="/sites/'+encodeURIComponent(link.slug)+'">Öffnen →</a>'+
      button('Verknüpfung lösen','unlink-site','data-site-id="'+esc(link.site_id)+'"','crm-btn-ghost')+'</div>'
      ).join('')||'<p class="crm-muted">Noch keine Websites verknüpft.</p>')+'</div>'+
      '<div class="crm-inline-row"><label class="crm-field"><span>Website verknüpfen</span>'+
      select('attach_site',[['','Website auswählen'],...availableSites.map(s=>[s.id,s.name+' · '+s.domain])],'','id="crmAttachSite"')+
      '</label>'+button('Verknüpfen','attach-site','','crm-btn-primary')+
      '<a class="crm-btn crm-btn-ghost" href="/setup">+ Neue Website</a><a class="crm-btn crm-btn-ghost" href="/coolify?projectId='+encodeURIComponent(project.id)+'">+ Coolify-Anwendung</a></div></section>';
    const stats='<div class="crm-project-stats"><div><strong>'+taskList.length+'</strong><span>Aufgaben</span></div>'+
      '<div><strong>'+complete+'</strong><span>Erledigt</span></div>'+
      '<div><strong>'+(taskList.length?progress+' %':'–')+'</strong><span>Fortschritt</span></div>'+
      '<div><strong>'+Math.round(totalSeconds/3600*10)/10+' h</strong><span>Arbeitszeit</span></div></div>';
    const tabs='<div class="crm-view-tabs" role="group" aria-label="Projektansicht">'+
      '<button type="button" class="'+(state.view==='board'?'selected':'')+'" data-action="view-board">▦ Board</button>'+
      '<button type="button" class="'+(state.view==='list'?'selected':'')+'" data-action="view-list">☷ Liste</button></div>';
    const board=state.boardLoading?'<div class="crm-loading">Kanban wird geladen …</div>':
      state.boardError?'<div class="crm-empty is-error"><h3>Board konnte nicht geladen werden</h3><p>'+esc(state.boardError)+
      '</p>'+button('Erneut versuchen','retry-board','','crm-btn-primary')+'</div>':
      !state.board?'<div class="crm-loading">Board wird vorbereitet …</div>':state.view==='list'?listView():boardView();
    const sectionNav='<nav class="crm-project-sections" aria-label="Projektbereiche">'+projectSections.map(([key,label])=>
      '<button type="button" data-action="project-section" data-section="'+key+'"'+(section===key?' aria-current="page" class="selected"':'')+'>'+label+'</button>').join('')+'</nav>';
    const overview=stats+project360Panel()+'<section class="crm-panel"><h2>Nächster Schritt</h2>'+
      '<p>'+esc(project.description||'Arbeite an offenen Aufgaben, verwalte die Websites oder erfasse deine Leistungen.')+'</p>'+
      button('Aufgaben öffnen','project-section','data-section="tasks"','crm-btn-primary')+'</section>';
    const taskPanel='<div class="crm-project-toolbar"><div>'+tabs+'</div><div class="crm-project-tools">'+button('Board neu laden','retry-board','','crm-btn-ghost')+'</div></div>'+
      board+'<details class="crm-project-maintenance"><summary>Wartungsaufgaben & Vorlagen</summary>'+maintenanceView()+'</details>';
    const activity='<section class="crm-activity-panel"><div class="crm-panel-head"><div><h2>Projektaktivitäten</h2><p>Nur Ereignisse dieses Projekts, chronologisch.</p></div></div>'+activityTimeline(state.activityEntries.slice(0,15))+'</section>';
    const settings='<section class="crm-panel"><h2>Projekteinstellungen</h2><p>Projektname, Beschreibung, Status und Stundensatz.</p>'+
      button('Projekt bearbeiten','edit-project','','crm-btn-ghost')+'</section><section class="crm-panel crm-project-danger"><h2>Projekt entfernen</h2><p>Aufgaben und Projektverläufe entfernen. Websites müssen zuvor gelöst oder separat gelöscht werden. Projekte mit Zeiteinträgen bleiben geschützt.</p>'+
      button('Projekt löschen','delete-project-preview','','crm-btn-ghost')+'</section>';
    const content={overview, tasks:taskPanel, websites:sitePanel+cmsPanel, billing:projectBillingPanel(id), activity, settings}[section];
    return '<div class="crm-breadcrumb"><a href="/billing" data-route="/billing">Projekte</a><span>›</span><span>'+esc(customer?.name||'')+'</span></div>'+
      heading('PROJEKT',project.name,(customer?.name||'')+' · '+({active:'Aktiv',paused:'Pausiert',completed:'Abgeschlossen'}[project.status]||'Status unbekannt'),
        section==='tasks'?button('Aufgabe erstellen','new-task','','crm-btn-primary'):'')+
      sectionNav+'<div data-project-section="'+section+'">'+content+'</div>';
  }
  function statusOptions(value) {return select('status',statusOrder.map(s=>[s,statusName[s]]),value,'data-status-select');}
  function card(task) {
    const sec=Number(task.tracked_seconds||0),running=timer();
    const isRunning=running?.task_id===task.id;
    return '<article class="crm-task-card" draggable="true" data-task-id="'+esc(task.id)+'">'+
      '<div class="crm-card-top"><span class="task-grip" title="Aufgabe ziehen" aria-hidden="true">⠿</span><input type="checkbox" class="task-pick" aria-label="Gemeinsam verschieben: '+esc(task.name)+'" title="Ausgewählte Aufgaben gemeinsam ziehen oder ihren Status ändern">'+badge(priorityName[task.priority]||'Normal',taskColor(task.priority))+
      (task.due_date?badge('◷ '+day(task.due_date),isOverdue(task)?'danger':''):'')+
      '</div><button type="button" class="crm-task-title" data-action="open-task" data-task-id="'+esc(task.id)+'">'+esc(task.name)+'</button>'+
      (task.description?'<p class="crm-task-excerpt">'+esc(task.description)+'</p>':'')+
      '<div class="crm-task-meta"><span>◷ '+Math.round(sec/3600*10)/10+' h erfasst</span>'+
      (isRunning?badge('● Läuft','positive'):'')+'</div>'+
      '<div class="crm-task-actions">'+
      '<label class="crm-task-status-label">Status '+statusOptions(task.status)+'</label>'+
      '<button type="button" class="crm-icon-action '+(isRunning?'recording':'')+'" data-action="task-timer" data-task-id="'+esc(task.id)+'" title="'+(isRunning?'Timer stoppen':'Timer starten')+'" aria-label="'+(isRunning?'Timer stoppen':'Timer starten')+'">'+(isRunning?'■':'▶')+'</button>'+
      '<button type="button" class="crm-icon-action crm-order-action" data-action="task-up" data-task-id="'+esc(task.id)+'" title="Innerhalb der Spalte nach oben" aria-label="Nach oben">↑</button>'+
      '<button type="button" class="crm-icon-action crm-order-action" data-action="task-down" data-task-id="'+esc(task.id)+'" title="Innerhalb der Spalte nach unten" aria-label="Nach unten">↓</button>'+
      '<button type="button" class="crm-icon-action" data-action="open-task" data-task-id="'+esc(task.id)+'" title="Task öffnen" aria-label="Task öffnen">↗</button>'+
      '</div></article>';
  }
  function boardView(){
    const columns=state.board?.columns||{};
    const mobile=state.mobileColumn;
    const tabs='<div class="crm-mobile-columns" aria-label="Kanban-Spalte">'+statusOrder.map(status=>
      '<button type="button" class="'+(mobile===status?'active':'')+'" data-action="column" data-column="'+status+'">'+statusName[status]+' <span>'+(columns[status]?.length||0)+'</span></button>'
    ).join('')+'</div>';
    return tabs+'<div class="crm-kanban">'+statusOrder.map(status=>{
      const tasks=columns[status]||[];
      return '<section class="crm-kanban-lane'+(mobile===status?' mobile-active':'')+'" data-lane="'+status+'">'+
        '<div class="crm-lane-heading"><h2>'+statusName[status]+'</h2><span>'+tasks.length+'</span>'+
        '<button type="button" data-action="new-task" data-status="'+status+'" title="Task in dieser Spalte erstellen" aria-label="Task in '+statusName[status]+' hinzufügen">+</button></div>'+
        '<div class="crm-lane-list">'+tasks.map(card).join('')+'</div></section>';
    }).join('')+'</div>';
  }
  function listView(){
    const tasks=statusOrder.flatMap(s=>state.board?.columns[s]||[]);
    return '<div class="crm-list">'+(tasks.map(t=>
      '<div class="crm-list-item"><button type="button" data-action="open-task" data-task-id="'+esc(t.id)+'"><strong>'+esc(t.name)+
      '</strong><small>'+statusName[t.status]+' · '+priorityName[t.priority]+'</small></button>'+
      (t.due_date?'<span>'+day(t.due_date)+'</span>':'')+
      '<button type="button" class="crm-icon-action" data-action="task-timer" data-task-id="'+esc(t.id)+'">▶ Zeit</button></div>'
    ).join('')||'<div class="crm-empty">Noch keine Tasks. Über + Task kannst du starten.</div>')+'</div>';
  }
  function maintenanceView(){
    return '<div class="crm-maintenance"><div><h3>Projektvorlagen</h3><p>Standardaufgaben für neue Websites oder Wartung erzeugen.</p>'+
      '<div class="crm-inline-row">'+select('template',[['website','Neue Website'],['maintenance','Website-Wartung']],'website','id="crmTemplateKey"')+
      button('Vorlage anwenden','apply-template','','crm-btn-ghost')+'</div></div>'+
      '<div><h3>Regelmäßige Tasks</h3><p>Automatisch neue Aufgaben im Projekt erstellen lassen.</p>'+
      '<form class="crm-stack" data-form="recurring">'+field('Aufgabe','task_name','','maxlength="255" required')+
      '<label class="crm-field"><span>Intervall</span>'+select('every_days',[[7,'Wöchentlich'],[30,'Alle 30 Tage'],[90,'Alle 90 Tage'],[365,'Jährlich']],30)+'</label>'+
      button('Wartung einrichten','submit-recurring','','crm-btn-primary')+'</form>'+
      '<div class="crm-rule-list">'+state.recurring.map(r=>
      '<div class="crm-rule"><span><strong>'+esc(r.task_name)+'</strong><small>Alle '+r.every_days+' Tage</small></span>'+
      button(r.enabled?'Pausieren':'Aktivieren','toggle-recurring','data-id="'+r.id+'" data-enabled="'+(r.enabled?'1':'0')+'"','crm-btn-ghost')+'</div>').join('')+'</div></div></div>';
  }

  function customerPage(){
    return heading('CRM','Kunden','Kontakte und Stammdaten pflegen. Projekte findest du im Arbeitsbereich.',
      button('+ Kunde','new-customer','','crm-btn-primary'))+
      '<div class="crm-customer-grid">'+state.customers.map(c=>{
        const projects=state.projects.filter(p=>p.customer_id===c.id);
        return '<section class="crm-customer-card"><div class="crm-customer-heading"><div class="crm-avatar">'+
          esc(c.name.slice(0,1).toUpperCase())+'</div><div><h3>'+esc(c.name)+'</h3><p>'+esc(c.contact_name||c.email||'')+'</p></div>'+
          button('Bearbeiten','edit-customer','data-id="'+c.id+'"','crm-btn-ghost')+'</div>'+
          '<div class="crm-customer-projects"><strong>'+projects.length+' Projekte</strong>'+
          projects.slice(0,7).map(p=>'<a data-route="/billing/projects/'+p.id+'" href="/billing/projects/'+p.id+'">'+esc(p.name)+' <span>→</span></a>').join('')+
          '</div>'+button('Neues Projekt','new-project','data-customer-id="'+c.id+'"','crm-btn-primary')+'</section>';
      }).join('')+'</div>';
  }
  function timePage(){
    const projects=state.projects.filter(p=>!state.timeCustomerFilter||p.customer_id===state.timeCustomerFilter);
    const entries=state.entries.filter(e=>(!state.timeCustomerFilter||e.customer_id===state.timeCustomerFilter)&&
      (!state.timeProjectFilter||e.project_id===state.timeProjectFilter));
    return heading('ZEITERFASSUNG','Meine Zeiten','Alle Zeitbuchungen und der aktuell laufende Timer.',
      button('+ Zeit erfassen','manual-time','','crm-btn-primary'))+
      '<div class="crm-filters" role="group" aria-label="Zeiten filtern">'+
      '<label class="crm-filter-label">Kunde '+select('time_customer_id',[['','Alle Kunden'],...customerOptions()],state.timeCustomerFilter,'id="crmTimeCustomerFilter" aria-label="Kunde"')+'</label>'+
      '<label class="crm-filter-label">Projekt '+select('time_project_id',[['','Alle Projekte'],...projects.map(p=>[p.id,p.name])],state.timeProjectFilter,'id="crmTimeProjectFilter" aria-label="Projekt"')+'</label>'+
      button('Filter zurücksetzen','reset-time-filters','','crm-btn-ghost')+'</div>'+
      '<p class="crm-muted" role="status">'+entries.length+' von '+state.entries.length+' Zeitbuchungen · '+hour(entries.reduce((sum,e)=>sum+Number(e.duration_seconds||0),0))+'</p>'+
      '<div class="crm-table-wrap"><table class="crm-table"><thead><tr><th>Datum</th><th>Kunde / Projekt</th><th>Task & Leistung</th><th>Dauer</th><th>Status</th><th></th></tr></thead><tbody>'+
      entries.map(e=>'<tr><td>'+day(e.entry_date)+'</td><td><strong>'+esc(e.customer_name)+'</strong><small>'+esc(e.project_name)+'</small></td>'+
        '<td>'+esc(e.task_name)+'<small>'+esc(e.description)+'</small></td><td>'+hour(e.duration_seconds)+
        (e.started_at?' <span class="crm-live-dot"></span>':'')+'</td><td>'+
        badge(e.invoice_id?'Abgerechnet':e.billable?'Abrechenbar':'Intern',e.invoice_id?'positive':'')+'</td><td>'+
        (!e.invoice_id&&!e.started_at?button('Bearbeiten','edit-time','data-id="'+e.id+'"','crm-btn-ghost'):'' )+
        (!e.invoice_id&&!e.started_at?button('✕','delete-time','data-id="'+e.id+'" aria-label="Eintrag löschen"','crm-btn-text'):'')+'</td></tr>').join('')+
      '</tbody></table></div>'+(entries.length?'':'<div class="crm-empty">'+(state.timeCustomerFilter||state.timeProjectFilter?'Keine Zeitbuchungen für diese Auswahl.':'Noch keine Zeitbuchungen.')+'</div>');
  }
  let lagentoPayload=null, lagentoCustomer='', lagentoDraft='', lagentoBusy=false, lagentoKnown=new Set(), lagentoSender=null;
  async function acceptLagentoPayload(payload){
    if(!payload||payload.format!=='lagentools-siteops-v1'||payload.customer!=='Lagento'||
       !Number.isInteger(payload.hourly_cents)||payload.hourly_cents<1||payload.hourly_cents>9999999||
       !Array.isArray(payload.entries)||!payload.entries.length||payload.entries.length>500||
       payload.entries.some(e=>!e||typeof e.source_id!=='string'||!/^[1-9][0-9]{0,18}$/.test(e.source_id)||
         typeof e.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(e.day)||
         !Number.isInteger(e.minutes)||e.minutes<1||e.minutes>10080||
         typeof e.description!=='string'||!e.description.trim()||e.description.length>300))
      throw Error('Keine gültige LagenTOOLS-Importdatei.');
    if(new Set(payload.entries.map(e=>e.source_id)).size!==payload.entries.length)
      throw Error('Doppelte Quell-IDs in der Importdatei.');
    const check=await api('/api/billing/lagentools-status','POST',{source_ids:payload.entries.map(e=>e.source_id)});
    lagentoKnown=new Set(check.statuses.filter(e=>e.invoice_id).map(e=>e.source_id));
    lagentoPayload=payload;lagentoCustomer='';lagentoDraft='';
    render();
  }
  function lagentoImportPanel(){
    const available=state.customers.filter(c=>c.active&&/^lagento(?:\b|$)/i.test(c.name.trim()));
    if(!available.some(c=>c.id===lagentoCustomer))lagentoCustomer=available.length===1?available[0].id:'';
    const drafts=state.invoices.filter(i=>i.customer_id===lagentoCustomer&&i.status==='draft');
    if(lagentoDraft&&!drafts.some(i=>i.id===lagentoDraft))lagentoDraft='';
    const p=lagentoPayload;
    const groups=new Map();
    for(const e of p?.entries||[]){
      if(lagentoKnown.has(e.source_id))continue;
      const key=e.task_id||/^#([0-9]+)(?:\s|$)/.exec(e.description)?.[1]||e.description;
      const g=groups.get(key)||{description:e.description,minutes:0,count:0,from:e.day,to:e.day};
      g.minutes+=e.minutes;g.count++;g.from=[g.from,e.day].sort()[0];g.to=[g.to,e.day].sort().at(-1);groups.set(key,g);
    }
    const grouped=[...groups.values()], minutes=grouped.reduce((n,g)=>n+g.minutes,0);
    const net=p?grouped.reduce((n,g)=>n+Math.round(g.minutes*p.hourly_cents/60),0):0;
    return '<section class="crm-panel"><div class="crm-panel-head"><h2>LagenTOOLS-Zeiten übernehmen</h2><p>Eine Rechnungsposition je Task und Stundensatz. Bereits zugeordnete Zeiten werden übersprungen.</p></div>'+
      '<label class="crm-field"><span>Importdatei (JSON)</span><input id="crmLagentoFile" type="file" accept=".json,application/json" '+(lagentoBusy?'disabled':'')+'></label>'+
      (p?'<div class="crm-form-cols"><label class="crm-field"><span>Kunde</span>'+
        select('customer_id',[['','Bitte wählen'],...available.map(c=>[c.id,c.name])],lagentoCustomer,'id="crmLagentoCustomer" '+(lagentoBusy?'disabled':''))+'</label>'+
        '<label class="crm-field"><span>Rechnungsentwurf</span>'+select('draft_id',[['','Neuen Entwurf erstellen'],...drafts.map(i=>[i.id,day(i.service_from)+' – '+day(i.service_to)+' · '+eur(i.net_cents)+' netto'])],lagentoDraft,'id="crmLagentoDraft" '+(lagentoBusy?'disabled':''))+'</label></div>'+
        '<p><strong>'+grouped.length+' Tasks · '+(minutes/60).toLocaleString('de-DE',{maximumFractionDigits:2})+' Std. · '+eur(net)+' netto</strong> · '+eur(p.hourly_cents)+' / Std. · '+lagentoKnown.size+' bereits zugeordnet</p>'+
        '<div class="crm-table-wrap"><table class="crm-table"><thead><tr><th>Zeitraum</th><th>Task</th><th>Buchungen</th><th>Minuten</th></tr></thead><tbody>'+
        grouped.slice(0,12).map(g=>'<tr><td>'+esc(g.from)+(g.from!==g.to?' – '+esc(g.to):'')+'</td><td>'+esc(g.description)+'</td><td>'+g.count+'</td><td>'+g.minutes+'</td></tr>').join('')+
        '</tbody></table></div>'+(grouped.length>12?'<p class="crm-muted">'+(grouped.length-12)+' weitere Tasks.</p>':'')+
        '<p class="crm-muted">Bitte manuell bereits abgerechnete Zeiten ausschließen. Es wird keine Rechnung ausgestellt oder versendet.</p>'+
        '<div class="crm-panel-foot">'+button(lagentoBusy?'Übernahme läuft …':'Zeiten in Entwurf übernehmen','lagento-import',lagentoCustomer&&!lagentoBusy?'':'disabled','crm-btn-primary')+
        button('Auswahl verwerfen','lagento-clear',lagentoBusy?'disabled':'','crm-btn-ghost')+'</div>':'')+'</section>';
  }
  function invoicePage(){
    const customerId=state.invoiceCustomer||state.customers[0]?.id||'';
    const from=state.invoiceFrom||today().slice(0,8)+'01';
    const to=state.invoiceTo||today();
    const available=state.entries.filter(e=>e.customer_id===customerId&&e.billable&&!e.invoice_id&&!e.started_at&&Number(e.duration_seconds)>0&&day(e.entry_date)>=from&&day(e.entry_date)<=to);
    const invoices=state.invoices.filter(i=>!state.invoiceCustomer||i.customer_id===state.invoiceCustomer);
    const options=customerOptions();
    return heading('ABRECHNUNG','Rechnungen','Zeitbuchungen abrechnen, versenden und Zahlungseingänge nachhalten.')+
      lagentoImportPanel()+
      '<section class="crm-panel"><div class="crm-panel-head"><h2>Rechnung vorbereiten</h2><p>Wähle Kunde, Zeitraum und die abrechenbaren Zeiten aus.</p></div>'+
      '<div class="crm-form-cols"><label class="crm-field"><span>Kunde</span>'+select('customer_id',options,customerId,'id="crmInvoiceCustomer"')+'</label>'+
      field('Von','from',from,'id="crmInvoiceFrom" type="date"')+
      field('Bis','to',to,'id="crmInvoiceTo" type="date"')+'</div>'+
      '<div class="crm-invoice-candidates">'+(available.length?available.map(e=>
      '<label class="crm-candidate"><input type="checkbox" data-bill-entry="'+esc(e.id)+'" checked><span><strong>'+
        esc(e.task_name)+'</strong><small>'+day(e.entry_date)+' · '+hour(e.duration_seconds)+' · '+esc(e.description)+'</small></span>'+
        '<b>'+eur(Math.round(Number(e.duration_seconds)*Number(e.hourly_cents)/3600))+'</b></label>'
      ).join(''):'<p class="crm-muted">Keine offenen abrechenbaren Zeiten in diesem Zeitraum.</p>')+'</div>'+
      '<div class="crm-panel-foot"><span id="crmInvoiceDraftTotal">'+available.length+' Einträge</span>'+
      button(available.length?'Entwurf erstellen':'Entwurf mit eigenen Positionen erstellen','draft-invoice',customerId?'':'disabled','crm-btn-primary')+'</div></section>'+
      '<section class="crm-panel"><div class="crm-panel-head"><h2>Rechnungsübersicht</h2><p>Bereits ausgestellte Rechnungen bleiben unverändert archiviert.</p></div>'+
      '<div class="crm-table-wrap"><table class="crm-table"><thead><tr><th>Rechnung</th><th>Kunde</th><th>Brutto</th><th>Status</th><th>Aktionen</th></tr></thead><tbody>'+
      invoices.map(i=>'<tr><td><strong>'+esc(i.invoice_number||'Entwurf')+'</strong><small>'+day(i.service_from)+' – '+day(i.service_to)+'</small></td>'+
      '<td>'+esc(i.customer_name)+'</td><td>'+eur(i.gross_cents)+'</td><td>'+
      badge({draft:'Entwurf',archiving:'Archivierung',issued:'Offen',paid:'Bezahlt',cancelled:'Storniert'}[i.status]||i.status,
        i.status==='paid'?'positive':i.status==='issued'?'warning':'')+
      (i.paid_at?'<small>Eingang am '+day(i.paid_at).split('-').reverse().join('.')+'</small>':'')+'</td><td class="crm-actions">'+
      (i.status==='draft'?button('Bearbeiten','edit-invoice','data-id="'+i.id+'"','crm-btn-ghost'):'')+
      (i.status==='draft'?'<a class="crm-btn crm-btn-ghost" href="/api/billing/invoices/'+i.id+'/preview" target="_blank" rel="noopener">Vorschau</a>':'')+
      (['draft','archiving'].includes(i.status)?button(i.status==='archiving'?'Archivierung erneut versuchen':'Ausstellen','issue-invoice','data-id="'+i.id+'"','crm-btn-primary'):'')+
      (['issued','paid','cancelled'].includes(i.status)?'<a class="crm-btn crm-btn-ghost" href="/api/billing/invoices/'+i.id+'/pdf">PDF</a>':'')+
      (['issued','paid'].includes(i.status)?button('E-Mail','send-invoice','data-id="'+i.id+'"','crm-btn-ghost'):'')+
      (i.status==='issued'?button('Zahlung erfassen','pay-invoice','data-id="'+i.id+'"','crm-btn-ghost'):'')+
      (!i.paid_at&&(i.status==='issued'||(i.status==='cancelled'&&i.cancellation_reason?.startsWith('Zurücksetzen auf Entwurf: ')))?button('Auf Entwurf zurücksetzen','reset-invoice','data-id="'+i.id+'"','crm-btn-ghost'):'')+
      (i.status==='issued'&&day(i.due_at)<today()?button('Erinnern','remind-invoice','data-id="'+i.id+'"','crm-btn-ghost'):'')+
      (['issued','paid'].includes(i.status)?button('Storno','cancel-invoice','data-id="'+i.id+'"','crm-btn-text'):'')+
      (i.cancellation_status==='issued'?'<a class="crm-btn crm-btn-ghost" href="/api/billing/invoices/'+i.id+'/cancellation-pdf">Stornobeleg</a>':'')+
      (i.status==='draft'?button('Löschen','discard-invoice','data-id="'+i.id+'"','crm-btn-text'):'')+
      '</td></tr>').join('')+'</tbody></table></div></section>'+
      '<section class="crm-panel"><div class="crm-panel-head"><h2>Exporte</h2><p>Prüfbare Unterlagen für die Buchhaltung herunterladen.</p></div>'+
      '<div class="crm-inline-row">'+field('Jahr','year',String(new Date().getFullYear()),'type="number" min="2000" max="2100" id="crmExportYear"')+
      '<a id="crmExportDatev" class="crm-btn crm-btn-ghost" href="/api/billing/datev/'+new Date().getFullYear()+'.csv">DATEV-CSV</a>'+
      '<a id="crmExportArchive" class="crm-btn crm-btn-ghost" href="/api/billing/archive-manifest/'+new Date().getFullYear()+'">Archiv-Manifest</a></div>'+
      '<p class="crm-muted">DATEV-Datei vor der Übernahme prüfen. Das GitHub-Archiv ersetzt kein unveränderliches Langzeitarchiv.</p></section>';
  }
  function settingsPage(){
    const keys=[
      ['name','Firma / Name'],['street','Straße'],['postal_code','PLZ'],['city','Ort'],['email','E-Mail'],
      ['tax_id','Steuernummer'],['vat_id','USt-ID'],['bank_name','Name der Bank'],['iban','IBAN'],['bic','BIC'],['payment_note','Zusätzliche Zahlungshinweise']
    ];
    return heading('VERWALTUNG','Rechnungseinstellungen','Absenderdaten, Bankverbindung und Rechnungsangaben.')+
      '<section class="crm-panel"><form data-form="settings"><div class="crm-form-cols">'+
      keys.map(([name,label])=>field(label,name,state.settings[name]||'','maxlength="500"')).join('')+
      field('Nummernkreis / Präfix','invoice_prefix',state.settings.invoice_prefix||'RE','pattern="[A-Z0-9][A-Z0-9_-]{0,19}" maxlength="20" required')+
      field('Startnummer','invoice_start_number',state.settings.invoice_start_number||'1','type="number" min="1" max="999999999" step="1" required')+
      '<label class="crm-field"><span>Zahlungsziel</span>'+select('payment_terms_days',[
        ['0','Sofort fällig, ohne Abzug'],['7','7 Tage ohne Abzug'],['14','14 Tage ohne Abzug (Standard)'],['30','30 Tage ohne Abzug']
      ],state.settings.payment_terms_days||'14','aria-label="Zahlungsziel"')+'</label>'+
      '</div><p class="crm-muted">Nummernformat: PRÄFIX-JAHR-00001. Die Startnummer gilt als Untergrenze; bereits vergebene Nummern werden nicht erneut vergeben. Jeder Nummernkreis zählt pro Kalenderjahr separat. Rechnungen und Stornobelege teilen den gewählten Kreis.</p><p class="crm-muted">Das Zahlungsziel berechnet die Fälligkeit ab Rechnungsdatum. Diese Angaben gelten für künftig ausgestellte Rechnungen.</p><div class="crm-form-footer"><button class="crm-btn crm-btn-primary">Einstellungen speichern</button></div></form></section>'+
      '<section class="crm-panel"><h2>Archivierung</h2><p>Ausgestellte Rechnungen werden in SiteOps und im GitHub-Rechnungsarchiv gespeichert. Für die langfristige revisionssichere Aufbewahrung wird ein zusätzliches externes Archiv benötigt.</p></section>'+
      '<section class="crm-panel siteops-appearance-section"><h2>Design & Farben</h2>'+
      '<p>Die Akzentfarbe gilt für die Kundenverwaltung und alle weiteren SiteOps-Bereiche.</p>'+
      '<button type="button" class="siteops-theme-settings-button" data-siteops-theme-open aria-label="Design und Farben anpassen">'+
      '<span class="siteops-theme-button-dot" aria-hidden="true"></span>Design anpassen</button></section>';
  }
  function modal(html,kind){
    state.dialog=kind;
    $('crmDialogContent').innerHTML=html;
    const dialog=$('crmDialog');
    if(!dialog.open)dialog.showModal();
    dialog.querySelector('input:not([type=hidden]),select,textarea')?.focus();
  }
  function closeModal(){
    if(state.invoiceDirty&&!confirm('Ungespeicherte Änderungen am Rechnungsentwurf verwerfen?'))return;
    if($('crmDialog').open)$('crmDialog').close();
    state.dialog='';state.taskId='';state.taskDetail=null;state.invoiceDirty=false;
  }
  function modalFrame(title,sub,content,buttonText='Speichern'){
    return '<div class="crm-modal-top"><div><h2>'+esc(title)+'</h2><p>'+esc(sub||'')+'</p></div>'+
      button('×','close-modal','aria-label="Schließen"','crm-close')+'</div>'+
      '<div class="crm-modal-main">'+content+'</div>';
  }
  function customerModal(id=''){
    const c=findCustomer(id);
    modal(modalFrame(c?'Kunde bearbeiten':'Neuer Kunde','Kundenstammdaten für Projekte und Rechnungen.',
      '<form class="crm-stack" data-form="customer" data-id="'+esc(id)+'">'+
      field('Name / Firma','name',c?.name,'required maxlength="255"')+
      '<div class="crm-form-cols">'+field('Kontakt','contact_name',c?.contact_name)+
      field('E-Mail','email',c?.email,'type="email"')+
      field('Straße','street',c?.street)+field('PLZ','postal_code',c?.postal_code)+
      field('Ort','city',c?.city)+field('Stundensatz €','rate_eur',c?Number(c.default_hourly_cents)/100:75,'type="number" min="0" step=".01"')+
      '</div><button class="crm-btn crm-btn-primary">Kunde speichern</button></form>'
    ),'customer');
  }
  function projectModal(id='',customerPref=''){
    const p=findProject(id);
    const customerId=p?.customer_id||customerPref||state.customers[0]?.id||'';
    // Websites are linked independently from project form; one project can hold many.
    if(!state.customers.length){notice('Bitte zuerst einen Kunden anlegen.',true);customerModal();return;}
    modal(modalFrame(p?'Projekt bearbeiten':'Neues Projekt','Projekte gehören immer zu einem Kunden.',
      '<form class="crm-stack" data-form="project" data-id="'+esc(id)+'"><label class="crm-field"><span>Kunde</span>'+
      select('customer_id',customerOptions(),customerId,p?'disabled':'required')+'</label>'+
      field('Projektname','name',p?.name,'required maxlength="255"')+
      '<label class="crm-field"><span>Beschreibung</span><textarea name="description" rows="3" maxlength="5000">'+esc(p?.description||'')+'</textarea></label>'+
      '<div class="crm-form-cols">'+
      field('Stundensatz € (optional)','rate_eur',p?.hourly_cents==null?'':Number(p.hourly_cents)/100,'type="number" min="0" step=".01"')+'</div>'+
      (p?'<label class="crm-field"><span>Projektstatus</span>'+select('project_status',[['active','Aktiv'],['paused','Pausiert'],['completed','Abgeschlossen']],p.status)+'</label>':'')+
      '<button class="crm-btn crm-btn-primary">Projekt speichern</button></form>'
    ),'project');
  }
  function taskModal(id='',status='open'){
    const t=findTask(id);
    const projectId=t?.project_id||currentRoute().id;
    if(!projectId){notice('Bitte zuerst ein Projekt öffnen.',true);return;}
    state.taskId=id;
    const running=timer();
    const isRunning=running?.task_id===id;
    const header=modalFrame(t?'Task bearbeiten':'Neuer Task',
      esc(findProject(projectId)?.name||'Projekt')+' · Status, Details und Zeit an einer Stelle.',
      '<form class="crm-stack" data-form="task" data-id="'+esc(id)+'" data-project-id="'+esc(projectId)+'">'+
      field('Titel','name',t?.name,'required maxlength="255"')+
      '<label class="crm-field"><span>Beschreibung</span><textarea name="description" rows="4" maxlength="3000">'+esc(t?.description||'')+'</textarea></label>'+
      '<div class="crm-form-cols"><label class="crm-field"><span>Status</span>'+statusOptions(t?.status||status)+'</label>'+
      '<label class="crm-field"><span>Priorität</span>'+
      select('priority',[['low','Niedrig'],['normal','Normal'],['high','Hoch'],['urgent','Dringend']],t?.priority||'normal')+'</label>'+
      field('Fällig am','due_date',day(t?.due_date),'type="date"')+
      field('Stundensatz € (optional)','rate_eur',t?.hourly_cents==null?'':Number(t.hourly_cents)/100,'type="number" step=".01" min="0"')+
      '</div><button class="crm-btn crm-btn-primary">Task speichern</button></form>'+
      (t?'<div class="crm-task-timebox"><div><strong>Zeit direkt am Task erfassen</strong><p>Erfasste Zeit bleibt mit dem Projekt und der Rechnung verknüpft.</p></div>'+
      button(isRunning?'■ Timer stoppen':'▶ Timer starten','task-timer','data-task-id="'+esc(id)+'"',isRunning?'crm-btn-danger':'crm-btn-primary')+
      '<form data-form="quick-time" class="crm-inline-time">'+
      field('Minuten','duration_minutes','','type="number" min="0.01" step="0.01" required')+
      field('Tätigkeit','description','','placeholder="Was wurde erledigt?" maxlength="1000"')+
      '<label class="crm-checkbox"><input type="checkbox" name="billable" checked> Abrechenbar</label>'+
      '<button class="crm-btn crm-btn-ghost">Zeit buchen</button></form></div>'+
      '<div class="crm-detail-extra" id="crmTaskDetailExtra"><p class="crm-muted">Details werden geladen …</p></div>':''));
    modal(header,'task');
    if(id)void loadTaskExtras(id);
  }
  async function loadTaskExtras(id){
    try {
      const details=await api('/api/billing/tasks/'+id+'/detail');
      if(state.dialog!=='task'||state.taskId!==id)return;
      state.taskDetail=details;
      const extra=$('crmTaskDetailExtra');
      if(!extra)return;
      extra.innerHTML=[
        '<section class="crm-detail-section"><h3>Checkliste <span>'+details.checklist.filter(x=>x.completed).length+'/'+details.checklist.length+'</span></h3>',
        details.checklist.map(x=>'<label class="crm-check-item"><input type="checkbox" data-action="toggle-check" data-id="'+x.id+'"'+(x.completed?' checked':'')+'><span>'+esc(x.text)+'</span>'+
          button('×','remove-check','data-id="'+x.id+'" aria-label="Eintrag entfernen"','crm-btn-text')+'</label>').join(''),
        '<form class="crm-inline-row" data-form="checklist">'+field('Neuer Punkt','text','','required maxlength="500" placeholder="Aufgabe ergänzen"')+
        '<button class="crm-btn crm-btn-ghost">Hinzufügen</button></form></section>',
        '<section class="crm-detail-section"><h3>Kommentare</h3>'+
        details.comments.map(c=>'<div class="crm-comment"><strong>'+esc(c.actor)+'</strong><small>'+esc(day(c.created_at))+'</small><p>'+esc(c.text)+'</p></div>').join('')+
        '<form data-form="comment" class="crm-stack"><label class="crm-field"><span>Kommentar</span><textarea name="text" maxlength="4000" rows="2" required></textarea></label>'+
        '<button class="crm-btn crm-btn-ghost">Kommentar hinzufügen</button></form></section>',
        '<section class="crm-detail-section"><h3>Anhänge</h3>'+
        details.files.map(f=>'<div class="crm-file"><a href="/api/billing/tasks/'+id+'/files/'+f.id+'">'+esc(f.filename)+'</a>'+
        button('×','remove-file','data-id="'+f.id+'"','crm-btn-text')+'</div>').join('')+
        '<form data-form="attachment" class="crm-inline-row"><input type="file" name="file" aria-label="Datei (maximal 2 MB)" required>'+
        '<button class="crm-btn crm-btn-ghost">Hochladen</button></form><small>Maximal 2 MB je Datei.</small></section>',
        '<section class="crm-detail-section"><h3>Aktivität</h3>'+
        details.events.map(e=>'<div class="crm-comment"><small>'+esc(day(e.created_at))+'</small><p>'+esc(e.details||e.event_type)+'</p></div>').join('')+
        '</section>'
      ].join('');
    } catch(error){
      if(state.dialog==='task'&&state.taskId===id){
        $('crmTaskDetailExtra').innerHTML='<p class="crm-error">Details konnten nicht geladen werden: '+esc(userError(error))+'</p>';
      }
    }
  }
  function manualTimeModal(entryId=''){
    const e=state.entries.find(x=>x.id===entryId);
    const taskOptions=state.tasks.map(t=>[t.id,(findProject(t.project_id)?.name||'Projekt')+' / '+t.name]);
    modal(modalFrame(e?'Zeit korrigieren':'Zeit erfassen','Arbeitszeit einem Task zuordnen.',
      '<form class="crm-stack" data-form="time" data-id="'+esc(entryId)+'">'+
      (e?'<p><strong>'+esc(e.task_name)+'</strong></p>':'<label class="crm-field"><span>Task</span>'+select('task_id',taskOptions,taskOptions[0]?.[0])+'</label>')+
      '<div class="crm-form-cols">'+field('Datum','entry_date',day(e?.entry_date)||today(),'type="date" required')+
      field('Dauer (Min.)','duration_minutes',e?Number(e.duration_seconds)/60:'','type="number" min="0.01" step="0.01" required')+'</div>'+
      field('Leistung','description',e?.description||'','maxlength="1000"')+
      '<label class="crm-checkbox"><input type="checkbox" name="billable" '+(e&&!e.billable?'':'checked')+'> Abrechenbar</label>'+
      '<button class="crm-btn crm-btn-primary">Zeit speichern</button></form>'),'time');
  }

  function invoiceFormPayload(form){
    const items=[...form.querySelectorAll('[data-invoice-row]')].map(row=>{
          const value=name=>row.querySelector('[name="'+name+'"]').value;
          return {...(row.dataset.itemId?{id:row.dataset.itemId}:{}),entry_date:value('entry_date'),description:value('description'),
            quantity:Number(value('quantity')),unit:value('unit'),hourly_cents:Math.round(Number(value('rate_eur'))*100),amount_cents:Math.round(Number(value('amount_eur'))*100)};
        });
    return {service_from:formVal(form,'service_from'),service_to:formVal(form,'service_to'),items};
  }
  function invoiceRow(item={},position=1){
    const quantity=Number(item.quantity??Number(item.duration_seconds||0)/3600);
    return '<fieldset class="crm-invoice-row" data-invoice-row data-item-id="'+esc(item.id||'')+'"><legend>Position '+position+'</legend>'+
      field('Leistungsdatum','entry_date',day(item.entry_date)||today(),'type="date" required')+
      '<label class="crm-field crm-invoice-description"><span>Beschreibung</span><textarea name="description" aria-label="Beschreibung" rows="2" maxlength="1000" required>'+esc(item.description||'')+'</textarea></label>'+
      field('Menge','quantity',Number(quantity.toFixed(6)),'type="number" min="0" max="100000" step="0.000001" required')+
      field('Einheit','unit',item.unit||'Std.','maxlength="40" required autocomplete="off"')+
      field('Einzelpreis netto €','rate_eur',Number(item.hourly_cents||0)/100,'type="number" min="0" max="100000" step="0.01" required')+
      field('Betrag netto €','amount_eur',Number(item.amount_cents||0)/100,'type="number" min="0" max="10000000000" step="0.01" required')+
      '<div class="crm-invoice-row-actions">'+button('↑','invoice-row-up','aria-label="Position nach oben"','crm-btn-ghost')+
      button('↓','invoice-row-down','aria-label="Position nach unten"','crm-btn-ghost')+
      button('Entfernen','remove-invoice-row','','crm-btn-text')+'</div></fieldset>';
  }
  function updateInvoiceTotals(){
    const form=document.querySelector('form[data-form="invoice-draft"]');
    if(!form)return;
    let net=0;
    form.querySelectorAll('[data-invoice-row]').forEach((row,index)=>{
      row.querySelector('legend').textContent='Position '+(index+1);
      net+=Math.round(Number(row.querySelector('[name="amount_eur"]').value||0)*100);
    });
    const tax=Math.round(net*0.19);
    $('crmDraftTotals').textContent='Netto '+eur(net)+' · Umsatzsteuer (19 %) '+eur(tax)+' · Gesamt '+eur(net+tax);
  }
  async function invoiceModal(invoiceId){
    const invoice=await api('/api/billing/invoices/'+invoiceId);
    if(invoice.status!=='draft')throw Error('Nur Entwürfe können bearbeitet werden.');
    modal(modalFrame('Rechnungsentwurf bearbeiten',findCustomer(invoice.customer_id)?.name||'Rechnung',
      '<form class="crm-stack" data-form="invoice-draft" data-id="'+esc(invoice.id)+'">'+
      '<div class="crm-form-cols">'+field('Leistungszeitraum von','service_from',day(invoice.service_from),'type="date" required')+
      field('Leistungszeitraum bis','service_to',day(invoice.service_to),'type="date" required')+'</div>'+
      '<p class="crm-muted">Menge und Einzelpreis berechnen den Betrag. Der Betrag kann zusätzlich direkt angepasst werden. Änderungen gelten nur für diesen Entwurf.</p>'+
      '<div id="crmInvoiceRows">'+invoice.items.map((item,index)=>invoiceRow(item,index+1)).join('')+'</div>'+
      button('+ Eigene Position','add-invoice-row','','crm-btn-ghost')+
      '<p id="crmDraftError" class="crm-error" role="alert"></p>'+
      '<footer class="crm-invoice-footer"><p id="crmDraftTotals" class="crm-draft-totals" role="status" aria-live="polite"></p>'+
      '<div class="crm-invoice-row-actions">'+button('Vorschau','preview-invoice','','crm-btn-ghost')+'<button type="submit" class="crm-btn crm-btn-primary">Entwurf speichern</button></div></footer></form>'),'invoice');
    state.invoiceDirty=false;
    updateInvoiceTotals();
  }

  async function startOrStop(taskId=''){
    const active=timer();
    if(active&&taskId&&active.task_id!==taskId)
      throw Error('Es läuft bereits ein Timer für „'+active.task_name+'“. Bitte zuerst stoppen.');
    if(active){
      await api('/api/billing/timer/'+active.id+'/stop','POST',{});
      notice('Zeitbuchung gespeichert.');
    } else {
      const current=findTask(taskId);
      if(!current)throw Error('Task nicht gefunden.');
      await api('/api/billing/timer/start','POST',{
        task_id:taskId,kind:'work',description:current.name,billable:true
      });
      notice('Timer läuft für „'+current.name+'“.');
    }
    await reloadAfterChange(currentRoute().section==='project');
    if(state.dialog==='task'&&state.taskId){
      const id=state.taskId;
      taskModal(id);
    }
  }
  async function persistMove(taskId,status,referenceId='',after=false){
    if(state.saving||!state.board) return;
    if(!statusOrder.includes(status))return;
    const previous=state.board;
    const columns=Object.fromEntries(statusOrder.map(key=>[key,[...(previous.columns[key]||[])]]));
    const ids=chosenTasks(taskId);
    if(ids.has(referenceId))return;
    const moving=[];
    for(const key of statusOrder){
      for(const task of columns[key])if(ids.has(task.id))moving.push({...task,status});
      columns[key]=columns[key].filter(t=>!ids.has(t.id));
    }
    if(!moving.length)return;
    const insertion=referenceId?columns[status].findIndex(t=>t.id===referenceId):-1;
    if(insertion<0)columns[status].push(...moving);
    else columns[status].splice(insertion+(after?1:0),0,...moving);
    state.board={...previous,columns};
    state.saving=true;
    render();
    try{
      const saved=await api('/api/billing/boards/'+encodeURIComponent(previous.project.id),'PUT',{
        revision:previous.revision,
        columns:Object.fromEntries(statusOrder.map(key=>[key,columns[key].map(t=>t.id)]))
      });
      if(state.projectId===previous.project.id){
        state.board=saved;
        for(const id of ids){const task=findTask(id);if(task)task.status=status;}
        notice(ids.size===1?'Task verschoben.':ids.size+' Aufgaben verschoben.');
        if(status==='done')window.siteopsMotion?.celebrate($('crmNotice'));
      }
    }catch(error){
      notice('Verschieben nicht gespeichert: '+userError(error)+'. Board wird neu geladen.',true);
      if(state.projectId===previous.project.id)await loadBoard(previous.project.id);
    }finally{
      state.saving=false;
      render();
    }
  }
  function moveByStep(taskId,step) {
    if(!state.board)return;
    for(const column of statusOrder){
      const tasks=state.board.columns[column]||[];
      const at=tasks.findIndex(t=>t.id===taskId);
      if(at<0)continue;
      const target=at+step;
      if(target<0||target>=tasks.length)return;
      void persistMove(taskId,column,tasks[target].id,step>0);
      return;
    }
  }
  async function refreshCurrentProject(){
    if(state.projectId)await loadBoard(state.projectId);
  }
  async function action(actionName,source){
    const id=source.dataset.id;
    const taskId=source.dataset.taskId;
    const project=currentRoute().id;
    switch(actionName){
      case 'reload-workspace':await reload();if(currentRoute().section==='project')await loadBoard(currentRoute().id);break;
      case 'new-customer':customerModal();break;
      case 'edit-customer':customerModal(id);break;
      case 'attach-site':{
        const siteId=$('crmAttachSite')?.value;
        if(!siteId)throw Error('Bitte zuerst eine Website auswählen.');
        await api('/api/sites/'+encodeURIComponent(siteId)+'/project','PUT',{project_id:project});
        await reloadAfterChange(true);
        notice('Website mit Kundenprojekt verknüpft.');
        break;
      }
      case 'unlink-site':{
        if(!confirm('Website eigenständig verwalten und aus diesem Projekt lösen?'))return;
        await api('/api/sites/'+encodeURIComponent(source.dataset.siteId)+'/project','PUT',{project_id:null});
        await reloadAfterChange(true);
        notice('Website wird jetzt eigenständig verwaltet.');
        break;
      }
      case 'new-project':projectModal('',source.dataset.customerId);break;
      case 'edit-project':projectModal(project);break;
      case 'project-section':{
        const section=source.dataset.section;
        if(!projectSections.some(([key])=>key===section))break;
        history.pushState({},'',location.pathname+location.search+'#'+section);
        render();
        root.querySelector('[data-action="project-section"][data-section="'+section+'"]')?.focus();
        break;
      }
      case 'delete-project-preview':{
        source.disabled=true;
        try{
          const plan=await api('/api/billing/projects/'+encodeURIComponent(project)+'/delete-preview','POST',{});
          const summary='<p>'+esc(plan.tasks)+' Aufgaben · '+esc(plan.recurring_rules)+' wiederkehrende Regeln · '+esc(plan.websites)+' Websites · '+esc(plan.time_entries)+' Zeitbuchungen</p><p>'+esc(plan.warning)+'</p>';
          modal(modalFrame('Projekt löschen',plan.name,summary+
            (plan.blockers.length?'<div class="crm-error" role="alert">'+plan.blockers.map(x=>'<p>'+esc(x)+'</p>').join('')+'</div><button type="button" class="crm-btn" data-action="close-modal">Schließen</button>':
              '<form class="crm-stack" data-form="project-delete" data-id="'+esc(plan.token)+'">'+
              field('Zur Bestätigung Projektname eingeben','confirmation','','required autocomplete="off" placeholder="'+esc(plan.confirmation)+'"')+
              '<button type="submit" class="crm-btn crm-btn-primary" data-hold-delete>Zum Löschen halten</button><small>1,2 Sekunden gedrückt halten. Mit der Tastatur die Leertaste oder Eingabetaste halten.</small></form>')),'project-delete');
        }finally{source.disabled=false;}
        break;
      }
      case 'new-task':taskModal('',source.dataset.status||'open');break;
      case 'open-task':taskModal(taskId);break;
      case 'manual-time':manualTimeModal();break;
      case 'edit-time':manualTimeModal(id);break;
      case 'close-modal':closeModal();break;
      case 'reset-time-filters':state.timeCustomerFilter='';state.timeProjectFilter='';syncTimeFilters();render();break;
      case 'edit-invoice':await invoiceModal(id);break;
      case 'preview-invoice':{
        const form=source.closest('form');
        if(!form.reportValidity())break;
        const previewWindow=window.open('about:blank','_blank');
        if(!previewWindow)throw Error('Bitte Pop-ups für die Rechnungsvorschau erlauben.');
        try{
          previewWindow.opener=null;
          const response=await fetch('/api/billing/invoices/'+form.dataset.id+'/preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(invoiceFormPayload(form))});
          if(!response.ok){const error=await response.json();throw Error(error.error||error.message||'Vorschau fehlgeschlagen.');}
          const url=URL.createObjectURL(await response.blob());previewWindow.location.href=url;
          setTimeout(()=>URL.revokeObjectURL(url),60000);
        }catch(error){previewWindow.close();throw error;}
        break;
      }
      case 'reset-invoice':
        modal(modalFrame('Auf Entwurf zurücksetzen','Nur ohne verbuchten Zahlungseingang möglich.',
          '<form class="crm-stack" data-form="invoice-reset" data-id="'+esc(id)+'">'+
          '<p>Die Originalrechnung bleibt archiviert. Sie wird mit einem eigenen Stornobeleg ausgeglichen. Die Positionen werden in einen neuen Entwurf übernommen; beim erneuten Ausstellen erhält er eine neue Rechnungsnummer.</p>'+
          field('Grund für die Korrektur','reason','','minlength="5" maxlength="1800" required')+
          '<p class="crm-muted">Im nächsten Schritt musst du genau diesen Vorgang ausdrücklich freigeben.</p>'+
          '<button type="submit" class="crm-btn crm-btn-primary">Rücksetzen zur Freigabe vorbereiten</button></form>'),'invoice-reset');break;
      case 'add-invoice-row':{
        const rows=$('crmInvoiceRows');
        if(rows.children.length>=500)throw Error('Maximal 500 Positionen.');
        rows.insertAdjacentHTML('beforeend',invoiceRow({entry_date:formVal(rows.closest('form'),'service_to')},rows.children.length+1));
        state.invoiceDirty=true;updateInvoiceTotals();rows.lastElementChild.querySelector('[name="description"]').focus();break;
      }
      case 'remove-invoice-row':{
        if(!confirm('Diese Position aus dem Entwurf entfernen?'))return;
        source.closest('[data-invoice-row]').remove();state.invoiceDirty=true;updateInvoiceTotals();break;
      }
      case 'invoice-row-up':case 'invoice-row-down':{
        const row=source.closest('[data-invoice-row]');
        const adjacent=actionName==='invoice-row-up'?row.previousElementSibling:row.nextElementSibling;
        if(adjacent){if(actionName==='invoice-row-up')adjacent.before(row);else adjacent.after(row);
          state.invoiceDirty=true;updateInvoiceTotals();source.focus();}break;
      }
      case 'task-timer':case 'stop-timer':await startOrStop(taskId);break;
      case 'view-board':state.view='board';render();break;
      case 'view-list':state.view='list';render();break;
      case 'column':state.mobileColumn=source.dataset.column;render();break;
      case 'task-up':moveByStep(taskId,-1);break;
      case 'task-down':moveByStep(taskId,1);break;
      case 'retry-board':await refreshCurrentProject();break;
      case 'refresh-activity':await loadWorkspaceActivity();break;
      case 'apply-template':{
        if(!project)return;
        const key=$('crmTemplateKey').value;
        if(!confirm('Die Tasks der gewählten Vorlage in diesem Projekt anlegen?'))return;
        const result=await api('/api/billing/projects/'+project+'/template','POST',{key});
        notice(result.created.length+' Tasks erstellt.');
        await reloadAfterChange(true);
        break;
      }
      case 'toggle-recurring':{
        await api('/api/billing/recurring/'+id,'PATCH',{enabled:source.dataset.enabled!=='1'});
        await refreshCurrentProject();break;
      }
      case 'submit-recurring':{
        const form=source.closest('form');
        if(!form.reportValidity())return;
        await api('/api/billing/projects/'+project+'/recurring','POST',{
          task_name:formVal(form,'task_name'),every_days:Number(formVal(form,'every_days')),
          description:'Regelmäßige Wartung'
        });
        notice('Wartungsregel gespeichert.');await refreshCurrentProject();break;
      }
      case 'delete-time':{
        if(!confirm('Diesen noch nicht abgerechneten Eintrag löschen?'))return;
        await api('/api/billing/entries/'+id,'DELETE',{});
        await window.siteopsMotion?.collapse(source.closest('tr'));
        await reloadAfterChange(currentRoute().section==='project');notice('Zeitbuchung gelöscht.');break;
      }
      case 'lagento-clear':{lagentoPayload=null;lagentoCustomer='';lagentoDraft='';lagentoSender=null;render();break;}
      case 'lagento-import':{
        if(lagentoBusy||!lagentoPayload||!lagentoCustomer)return;
        lagentoBusy=true;render();
        try{
          const result=await api('/api/billing/lagentools-import','POST',{customer_id:lagentoCustomer,draft_id:lagentoDraft||null,payload:lagentoPayload});
          if(lagentoSender)lagentoSender.postMessage({type:'lagentools-billing-confirmed',statuses:result.statuses},'https://lagento.lorzen.de');
          lagentoSender=null;lagentoPayload=null;lagentoDraft='';state.invoiceCustomer=lagentoCustomer;
          await reloadAfterChange();
          const invoice=state.invoices.find(i=>i.id===result.invoice_id);
          if(invoice?.status==='draft')await invoiceModal(invoice.id);
          notice(result.imported+' Zeiten in '+result.positions+' Task-Positionen übernommen, '+result.skipped+' bereits zugeordnet.');
        }catch(error){notice('Übernahme nicht bestätigt. Auswahl bleibt erhalten; erneute Übernahme ist durch Quell-IDs abgesichert. '+userError(error),true);}
        finally{lagentoBusy=false;render();}
        break;
      }
      case 'draft-invoice':{
        const ids=[...document.querySelectorAll('[data-bill-entry]:checked')].map(i=>i.dataset.billEntry);
        const customerId=state.invoiceCustomer||state.customers[0]?.id;
        const draft=await api('/api/billing/invoices','POST',{
          customer_id:customerId,service_from:state.invoiceFrom||today().slice(0,8)+'01',
          service_to:state.invoiceTo||today(),entry_ids:ids
        });
        await reload();await invoiceModal(draft.id);notice('Rechnungsentwurf erstellt.');break;
      }
      case 'issue-invoice':{
        if(!confirm('Rechnung verbindlich ausstellen und im GitHub-Archiv ablegen?'))return;
        await api('/api/billing/invoices/'+id+'/issue','POST',{});
        await reload();notice('Rechnung ausgestellt und archiviert.');break;
      }
      case 'pay-invoice':{
        const invoice=state.invoices.find(i=>i.id===id);
        const current=today();
        modal(modalFrame('Zahlung erfassen','Rechnung '+invoice.invoice_number+' · '+invoice.customer_name+' · '+eur(invoice.gross_cents),
          '<form class="crm-stack" data-form="invoice-payment" data-id="'+esc(id)+'">'+
          field('Zahlungseingangsdatum','paid_date',current,'type="date" required max="'+current+'"')+
          '<button type="submit" class="crm-btn crm-btn-primary">Als bezahlt markieren</button></form>'),'invoice-payment');break;
      }
      case 'send-invoice':case 'remind-invoice':{
        const kind=actionName==='send-invoice'?'invoice':'reminder';
        if(!confirm(kind==='invoice'?'Rechnung mit PDF wirklich per E-Mail senden?':'Zahlungserinnerung senden?'))return;
        await api('/api/billing/invoices/'+id+'/send','POST',{kind});
        notice(kind==='invoice'?'Rechnung per E-Mail verschickt.':'Erinnerung verschickt.');break;
      }
      case 'cancel-invoice':{
        const reason=prompt('Grund für die Stornierung (mindestens 5 Zeichen):');
        if(!reason)return;
        if(!confirm('Nummerierten Stornobeleg ausstellen?'))return;
        await api('/api/billing/invoices/'+id+'/cancel','POST',{reason});
        await reload();notice('Rechnung storniert.');break;
      }
      case 'discard-invoice':{
        if(!confirm('Rechnungsentwurf löschen?'))return;
        await api('/api/billing/invoices/'+id,'DELETE',{});
        await reload();notice('Entwurf gelöscht.');break;
      }
      case 'toggle-check':{
        const item=state.taskDetail?.checklist.find(t=>t.id===id);
        const completed=source.checked;
        await api('/api/billing/tasks/'+state.taskId+'/checklist/'+id,'PATCH',{completed});
        await loadTaskExtras(state.taskId);
        break;
      }
      case 'remove-check':{
        await api('/api/billing/tasks/'+state.taskId+'/checklist/'+id,'DELETE',{});
        await loadTaskExtras(state.taskId);break;
      }
      case 'remove-file':{
        if(!confirm('Anhang löschen?'))return;
        await api('/api/billing/tasks/'+state.taskId+'/files/'+id,'DELETE',{});
        await window.siteopsMotion?.collapse(source.closest('li,tr,.crm-file'));
        await loadTaskExtras(state.taskId);break;
      }
    }
  }
  async function submit(form) {
    const kind=form.dataset.form;
    const id=form.dataset.id||'';
    switch(kind){
      case 'project-delete':{
        await api('/api/billing/project-deletions/confirm','POST',{token:id,confirmation:formVal(form,'confirmation')});
        closeModal();state.projectId='';state.board=null;await reload();navigate('/billing');notice('Projekt gelöscht.');break;
      }
      case 'invoice-payment':{
        await api('/api/billing/invoices/'+id+'/pay','POST',{paid_date:formVal(form,'paid_date')});
        closeModal();await reload();
        notice('Rechnung als bezahlt markiert.');break;
      }
      case 'invoice-reset':{
        const draft=await api('/api/billing/invoices/'+id+'/reset-draft','POST',{reason:formVal(form,'reason')});
        closeModal();await reload();
        if(draft.status==='draft')await invoiceModal(draft.id);
        notice('Originalrechnung storniert. Folgeentwurf ist angelegt.');break;
      }
      case 'invoice-draft':{
        try{
          await api('/api/billing/invoices/'+id,'PATCH',invoiceFormPayload(form));
        }catch(error){$('crmDraftError').textContent=userError(error);throw error;}
        state.invoiceDirty=false;closeModal();await reload();notice('Rechnungsentwurf gespeichert.');break;
      }
      case 'customer':{
        const payload={
          name:formVal(form,'name'),contact_name:formVal(form,'contact_name'),
          email:formVal(form,'email'),street:formVal(form,'street'),
          postal_code:formVal(form,'postal_code'),city:formVal(form,'city'),
          default_hourly_cents:Math.round(Number(formVal(form,'rate_eur'))*100)
        };
        await api('/api/billing/customers'+(id?'/'+id:''),id?'PATCH':'POST',payload);
        closeModal();await reload();notice('Kunde gespeichert.');break;
      }
      case 'project':{
        const value=formVal(form,'rate_eur');
        const payload={
          name:formVal(form,'name'),description:formVal(form,'description'),
          hourly_cents:value===''?null:Math.round(Number(value)*100)
        };
        if(!id)payload.customer_id=formVal(form,'customer_id');
        else payload.status=formVal(form,'project_status');
        const saved=await api('/api/billing/projects'+(id?'/'+id:''),id?'PATCH':'POST',payload);
        closeModal();
        await reload();
        navigate('/billing/projects/'+(id||saved.id));
        notice('Projekt gespeichert.');break;
      }
      case 'task':{
        const raw=formVal(form,'rate_eur');
        const payload={
          name:formVal(form,'name'),description:formVal(form,'description'),
          due_date:formVal(form,'due_date')||null,priority:formVal(form,'priority'),
          status:formVal(form,'status'),hourly_cents:raw===''?null:Math.round(Number(raw)*100)
        };
        if(!id)payload.project_id=form.dataset.projectId;
        await api('/api/billing/tasks'+(id?'/'+id:''),id?'PATCH':'POST',payload);
        closeModal();await reloadAfterChange(true);notice('Task gespeichert.');break;
      }
      case 'time':{
        const entry=state.entries.find(e=>e.id===id);
        const payload={
          entry_date:formVal(form,'entry_date'),
          duration_minutes:Number(formVal(form,'duration_minutes')),
          description:formVal(form,'description'),
          billable:form.elements.namedItem('billable').checked
        };
        if(!id){payload.task_id=formVal(form,'task_id');payload.kind='work';}
        if(!entry&&!payload.task_id)throw Error('Bitte einen Task auswählen.');
        await api('/api/billing/entries'+(id?'/'+id:''),id?'PATCH':'POST',payload);
        closeModal();await reloadAfterChange(currentRoute().section==='project');
        notice('Zeit gespeichert.');break;
      }
      case 'quick-time':{
        await api('/api/billing/entries','POST',{
          task_id:state.taskId,entry_date:today(),kind:'work',
          description:formVal(form,'description'),
          duration_minutes:Number(formVal(form,'duration_minutes')),
          billable:form.elements.namedItem('billable').checked
        });
        form.reset();await reloadAfterChange(true);notice('Zeit am Task gebucht.');break;
      }
      case 'settings':{
        const values=Object.fromEntries(new FormData(form));
        await api('/api/billing/settings','POST',values);
        await reload();notice('Einstellungen gespeichert.');break;
      }
      case 'checklist':{
        await api('/api/billing/tasks/'+state.taskId+'/checklist','POST',{text:formVal(form,'text')});
        await loadTaskExtras(state.taskId);notice('Checklistenpunkt ergänzt.');break;
      }
      case 'comment':{
        await api('/api/billing/tasks/'+state.taskId+'/comments','POST',{text:formVal(form,'text')});
        await loadTaskExtras(state.taskId);notice('Kommentar gespeichert.');break;
      }
      case 'attachment':{
        const file=form.elements.namedItem('file').files[0];
        if(!file)throw Error('Bitte Datei auswählen.');
        if(file.size>2*1024*1024)throw Error('Maximal 2 MB pro Anhang.');
        const bytes=new Uint8Array(await file.arrayBuffer());
        let binary='';
        for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
        await api('/api/billing/tasks/'+state.taskId+'/files','POST',{
          filename:file.name,mime_type:file.type||'application/octet-stream',data_base64:btoa(binary)
        });
        await loadTaskExtras(state.taskId);notice('Datei angehängt.');break;
      }
    }
  }
  root.addEventListener('click',event=>{
    const link=event.target.closest('a[data-route]');
    if(link&&event.button===0&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){
      event.preventDefault();navigate(link.getAttribute('href'));return;
    }
    const actionEl=event.target.closest('[data-action]');
    if(!actionEl)return;
    // Checkboxes have their own change event, not a click handler.
    if(actionEl.dataset.action==='toggle-check')return;
    event.preventDefault();
    void action(actionEl.dataset.action,actionEl).catch(error=>notice(userError(error),true));
  });
  root.addEventListener('submit',event=>{
    const form=event.target.closest('form[data-form]');
    if(!form)return;
    event.preventDefault();
    if(form.dataset.submitting)return;
    form.dataset.submitting='1';
    form.querySelector('button[type=submit],button:not([type])')?.setAttribute('disabled','');
    void submit(form).catch(error=>notice(userError(error),true)).finally(()=>{
      delete form.dataset.submitting;
      form.querySelector('button[type=submit],button:not([type])')?.removeAttribute('disabled');
    });
  });
  root.addEventListener('change',event=>{
    const target=event.target;
    if(target.id==='crmLagentoFile'){
      const file=target.files?.[0];
      if(file)void (async()=>{
        try{
          if(file.size>512*1024)throw Error('Importdatei ist zu groß.');
          lagentoSender=null;await acceptLagentoPayload(JSON.parse(await file.text()));
          notice('Importdatei geladen. Bitte Zeiten prüfen.');
        }catch(error){notice(userError(error),true);}
      })();
      return;
    }
    if(target.id==='crmLagentoCustomer'){lagentoCustomer=target.value;lagentoDraft='';render();return;}
    if(target.id==='crmLagentoDraft'){lagentoDraft=target.value;return;}
    if(target.matches('[data-status-select]')){
      const card=target.closest('[data-task-id]');
      if(card)void persistMove(card.dataset.taskId,target.value);
      return;
    }
    if(target.matches('[data-action="toggle-check"]')){
      void action('toggle-check',target).catch(error=>notice(userError(error),true));return;
    }
    if(target.id==='crmCustomerFilter'){state.customerFilter=target.value;render();}
    if(target.id==='crmTimeCustomerFilter'){
      state.timeCustomerFilter=target.value;
      if(state.timeProjectFilter&&findProject(state.timeProjectFilter)?.customer_id!==target.value&&target.value)state.timeProjectFilter='';
      syncTimeFilters();render();
    }
    if(target.id==='crmTimeProjectFilter'){state.timeProjectFilter=target.value;syncTimeFilters();render();}
    if(target.id==='crmStatusFilter'){state.statusFilter=target.value;render();}
    if(target.id==='crmProjectSort'){state.projectSort=target.value;render();}
    if(target.id==='crmActivityFilter'){state.activityFilter=target.value;render();}
    if(target.id==='crmInvoiceCustomer'){state.invoiceCustomer=target.value;render();}
    if(target.id==='crmInvoiceFrom'){state.invoiceFrom=target.value;render();}
    if(target.id==='crmInvoiceTo'){state.invoiceTo=target.value;render();}
    if(target.id==='crmExportYear'){
      $('crmExportDatev').href='/api/billing/datev/'+Number(target.value)+'.csv';
      $('crmExportArchive').href='/api/billing/archive-manifest/'+Number(target.value);
    }
  });
  root.addEventListener('input',event=>{
    const row=event.target.closest('[data-invoice-row]');
    if(event.target.closest('form[data-form="invoice-draft"]'))state.invoiceDirty=true;
    if(row){
      if(['quantity','rate_eur'].includes(event.target.name)){
        const quantity=Number(row.querySelector('[name="quantity"]').value);
        const cents=Math.round(Number(row.querySelector('[name="rate_eur"]').value)*100);
        row.querySelector('[name="amount_eur"]').value=(Math.round(quantity*cents)/100).toFixed(2);
      }
      updateInvoiceTotals();
    }
    if(event.target.id==='crmProjectSearch'){
      const cursor=event.target.selectionStart;
      state.search=event.target.value;render();
      const input=$('crmProjectSearch');
      if(input){input.focus();if(cursor!==null)input.setSelectionRange(cursor,cursor);}
    }
  });
  function chosenTasks(id){
    const checked=[...root.querySelectorAll('.task-pick:checked')].map(input=>input.closest('.crm-task-card').dataset.taskId);
    return new Set(checked.includes(id)?checked:[id]);
  }
  // Pointer capture keeps the grip attached on touch. Native drag remains available on the card.
  let lift;
  root.addEventListener('pointerdown',e=>{
    const handle=e.target.closest('.task-grip');
    if(!handle||state.saving||lift||!e.isPrimary||e.button!==0)return;
    e.preventDefault();
    const card=handle.closest('.crm-task-card'),rect=card.getBoundingClientRect();
    const ghost=card.cloneNode(true),id=card.dataset.taskId,ids=chosenTasks(id);
    ghost.inert=true;ghost.setAttribute('aria-hidden','true');
    ghost.classList.add('task-lift');ghost.removeAttribute('data-task-id');
    Object.assign(ghost.style,{width:rect.width+'px',left:rect.left+'px',top:rect.top+'px'});
    if(ids.size>1)ghost.dataset.stack=String(ids.size);
    root.append(ghost);card.classList.add('is-dragging');
    handle.setPointerCapture(e.pointerId);
    lift={id,ids,card,handle,ghost,pid:e.pointerId,x:e.clientX,y:e.clientY,last:e.clientX,time:e.timeStamp};
  });
  root.addEventListener('pointermove',e=>{
    if(!lift||lift.pid!==e.pointerId)return;
    const l=lift;
    const tilt=matchMedia('(prefers-reduced-motion: reduce)').matches?0:Math.min(5,Math.max(-5,5*(e.clientX-l.last)/Math.max(1,e.timeStamp-l.time)));
    l.last=e.clientX;l.time=e.timeStamp;
    l.ghost.style.transform='translate3d('+(e.clientX-l.x)+'px,'+(e.clientY-l.y)+'px,0) rotate('+tilt+'deg)';
    const target=document.elementFromPoint(e.clientX,e.clientY);
    const lane=target?.closest('[data-lane],[data-column]');
    highlightDrop(lane);
    l.status=lane?.dataset.lane||lane?.dataset.column;
    const row=target?.closest('.crm-task-card');
    const next=row&&!l.ids.has(row.dataset.taskId)?row:null;
    const rect=next?.getBoundingClientRect();
    const after=Boolean(rect&&e.clientY>rect.top+rect.height/2);
    if(l.next!==next||l.after!==after){
      l.next?.classList.remove('gap-before','gap-after');
      next?.classList.add(after?'gap-after':'gap-before');l.next=next;l.after=after;
    }
    const board=target?.closest('.crm-kanban,.crm-mobile-columns');
    if(board){
      const bounds=board.getBoundingClientRect();
      if(e.clientX<bounds.left+36)board.scrollLeft-=12;
      if(e.clientX>bounds.right-36)board.scrollLeft+=12;
    }
  });
  function dropLift(commit){
    if(!lift)return;
    const l=lift;lift=null;
    l.card.classList.remove('is-dragging');l.ghost.remove();highlightDrop(null);
    l.next?.classList.remove('gap-before','gap-after');
    if(commit&&l.status)
      void persistMove(l.id,l.status,l.next?.dataset.taskId,l.after);
  }
  root.addEventListener('pointerup',e=>{if(lift?.pid===e.pointerId)dropLift(Math.hypot(e.clientX-lift.x,e.clientY-lift.y)>5);});
  root.addEventListener('lostpointercapture',()=>dropLift(false));
  window.addEventListener('blur',()=>dropLift(false));
  window.addEventListener('keydown',e=>{if(e.key==='Escape')dropLift(false);});
  let dragging='',dropTarget;
  function highlightDrop(lane){
    if(lane===dropTarget)return;
    dropTarget?.classList.remove('drop-target');
    dropTarget=lane;
    dropTarget?.classList.add('drop-target');
  }
  root.addEventListener('dragstart',event=>{
    const card=event.target.closest('.crm-task-card');
    if(!card||state.saving||lift){event.preventDefault();return;}
    dragging=card.dataset.taskId;
    event.dataTransfer.effectAllowed='move';
    event.dataTransfer.setData('text/plain',dragging);
    card.classList.add('is-dragging');
  });
  root.addEventListener('dragend',()=>{highlightDrop(null);
    dragging='';
    root.querySelectorAll('.is-dragging').forEach(card=>card.classList.remove('is-dragging'));
  });
  root.addEventListener('dragover',event=>{
    if(dragging)highlightDrop(event.target.closest('[data-lane]'));
    if(dragging&&dropTarget){
      event.preventDefault();event.dataTransfer.dropEffect='move';
    }
  });
  root.addEventListener('drop',event=>{highlightDrop(null);
    const lane=event.target.closest('[data-lane]');
    if(!dragging||!lane)return;
    event.preventDefault();
    const moved=dragging;dragging='';
    const nearest=event.target.closest('.crm-task-card');
    if(nearest&&nearest.dataset.taskId!==moved){
      const after=event.clientY>nearest.getBoundingClientRect().top+nearest.getBoundingClientRect().height/2;
      void persistMove(moved,lane.dataset.lane,nearest.dataset.taskId,after);
    }else void persistMove(moved,lane.dataset.lane);
  });
  $('crmDialog').addEventListener('close',()=>{
    state.dialog='';state.taskId='';state.taskDetail=null;state.invoiceDirty=false;
  });
  $('crmDialog').addEventListener('cancel',event=>{
    if(state.invoiceDirty){event.preventDefault();closeModal();}
  });
  window.addEventListener('beforeunload',event=>{
    if(state.invoiceDirty){event.preventDefault();event.returnValue='';}
  });
  function readTimeFilters(){
    const params=new URLSearchParams(window.location.search);
    state.timeCustomerFilter=params.get('customer_id')||'';
    state.timeProjectFilter=params.get('project_id')||'';
  }
  function syncTimeFilters(){
    const url=new URL(window.location.href);
    for(const [key,value] of [['customer_id',state.timeCustomerFilter],['project_id',state.timeProjectFilter]]){
      if(value)url.searchParams.set(key,value);else url.searchParams.delete(key);
    }
    window.history.replaceState(null,'',url);
  }
  window.addEventListener('popstate',()=>{
    void reload(true).catch(error=>notice(userError(error),true));
    if(currentRoute().section==='time')readTimeFilters();
    render();const route=currentRoute();
    if(route.section==='project'&&route.id!==state.projectId)void loadBoard(route.id);
    if(route.section==='activity')void loadWorkspaceActivity();
  });
  const route=currentRoute();
  if(route.section==='time')readTimeFilters();
  void reload().then(async()=>{
    if(route.section==='project')await loadBoard(route.id);
    if(route.section==='activity')await loadWorkspaceActivity();
  }).catch(error=>{
    state.loading=false;
    dom('<div class="crm-empty is-error"><h2>Workspace konnte nicht geladen werden</h2><p>'+esc(userError(error))+'</p>'+
    button('Erneut versuchen','reload-workspace','','crm-btn-primary')+'</div>');
  });
  // No ticket data in URLs, storage or cross-origin fetches. Handshake is limited
  // to the dedicated Lagento instance and the actual opener. SiteOps session is required.
  if(new URLSearchParams(location.search).get('lagentools')==='1'&&window.opener){
    const origin='https://lagento.lorzen.de', opener=window.opener;
    const ready=()=>opener.postMessage({type:'lagentools-billing-ready'},origin);
    const interval=setInterval(ready,1000);
    const timeout=setTimeout(()=>{clearInterval(interval);window.removeEventListener('message',receive);},120000);
    async function receive(event){
      if(event.origin!==origin||event.source!==opener||!['lagentools-billing-data','lagentools-billing-status'].includes(event.data?.type))return;
      clearInterval(interval);clearTimeout(timeout);window.removeEventListener('message',receive);
      try{
        if(event.data.type==='lagentools-billing-status'){
          const ids=event.data.source_ids;
          if(!Array.isArray(ids)||ids.length>5000||!ids.length||ids.some(id=>typeof id!=='string'||!/^[1-9][0-9]{0,18}$/.test(id)))throw Error('Ungültige Quell-IDs.');
          const statuses=[];
          for(let offset=0;offset<ids.length;offset+=500){
            const result=await api('/api/billing/lagentools-status','POST',{source_ids:ids.slice(offset,offset+500)});
            statuses.push(...result.statuses);
          }
          opener.postMessage({type:'lagentools-billing-status-result',statuses},origin);
          notice('Abrechnungsstatus an LagenTOOLS gemeldet.');
        }else{
          await acceptLagentoPayload(event.data.payload);
          lagentoSender=opener;
          opener.postMessage({type:'lagentools-billing-received'},origin);
          notice('Ausgewählte Tasks empfangen. Bitte Entwurf prüfen.');
        }
        history.replaceState({},'',location.pathname);
      }catch(error){opener.postMessage({type:'lagentools-billing-error'},origin);notice(userError(error),true);}
    }
    window.addEventListener('message',receive);ready();
  }
  setInterval(updateTimer,1000);
})();
