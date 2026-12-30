// Shared SiteOps workspace: modern navigation, websites portfolio and project assignment.
// Existing monitoring, backup, deployment, SEO, CMS and settings forms remain untouched.
(() => {
  'use strict';
  if (!document.body.classList.contains('ops-mode') && !document.body.classList.contains('crm-mode')) return;
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const path=location.pathname;
  const main=$('#siteopsMain');
  if(!main)return;
  const sidebar=$('#siteopsSidebar'),toggle=$('.siteops-menu-toggle'),backdrop=$('.siteops-nav-backdrop');
  const mobile=window.matchMedia('(max-width: 900px)');
  function closeMenu(restore=false){
    document.body.classList.remove('siteops-nav-open');toggle.setAttribute('aria-expanded','false');
    toggle.setAttribute('aria-label','Hauptmenü öffnen');backdrop.hidden=true;
    sidebar.inert=mobile.matches;$('.siteops-content').inert=false;sidebar.removeAttribute('role');sidebar.removeAttribute('aria-modal');
    if(restore)toggle.focus();
  }
  function openMenu(){
    document.body.classList.add('siteops-nav-open');toggle.setAttribute('aria-expanded','true');
    toggle.setAttribute('aria-label','Hauptmenü schließen');backdrop.hidden=false;sidebar.inert=false;$('.siteops-content').inert=true;
    sidebar.setAttribute('role','dialog');sidebar.setAttribute('aria-modal','true');sidebar.setAttribute('aria-label','Hauptnavigation');
    (sidebar.querySelector('[aria-current="page"]')||sidebar.querySelector('a,summary'))?.focus();
  }
  toggle.addEventListener('click',()=>document.body.classList.contains('siteops-nav-open')?closeMenu(true):openMenu());
  backdrop.addEventListener('click',()=>closeMenu(true));
  mobile.addEventListener('change',()=>closeMenu());closeMenu();
  document.addEventListener('keydown',event=>{
    if(!document.body.classList.contains('siteops-nav-open'))return;
    if(event.key==='Escape'){event.preventDefault();closeMenu(true);}
    if(event.key==='Tab'){
      const nodes=[...sidebar.querySelectorAll('a,summary,button')].filter(el=>el.getClientRects().length);
      const first=nodes[0],last=nodes.at(-1);
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    }
  });
  function currentHref(){
    const current=location.pathname;
    if(['/video-suite','/video-studio'].includes(current))return '/video-suite';
    if(current==='/youtube')return '/youtube';
    if(current==='/settings')return '/settings'+(['system','backups','defaults','alerts','seo'].includes(location.hash.slice(1))?location.hash:'#system');
    if(current.startsWith('/billing/projects'))return '/billing';
    if(current.startsWith('/incidents/'))return '/incidents';
    if(current.startsWith('/sites/'))return '/websites';
    if(current.startsWith('/lorzcms'))return '/lorzcms';
    if(current.startsWith('/hosting'))return '/hosting';
    if(current==='/setup')return '/websites';
    return current;
  }
  function syncNavigation(){
    const href=currentHref();
    let selected;
    document.querySelectorAll('[data-workspace-href]').forEach(a=>{
      const active=a.dataset.workspaceHref===href;
      a.classList.toggle('is-active',active);
      if(active){a.setAttribute('aria-current','page');selected=a;}else a.removeAttribute('aria-current');
    });
    document.querySelectorAll('[data-nav-group]').forEach(group=>{
      const active=Boolean(group.querySelector('[aria-current="page"]'));
      group.classList.toggle('is-section-active',active);if(active)group.open=true;
    });
    const label=selected?.querySelector('span:last-child')?.textContent || document.title.split(' · ')[0];
    const parent=selected?.dataset.navParent;
    $('#siteopsCurrentPage').textContent=parent?parent+' / '+label:label;
    if(location.pathname.startsWith('/billing') && !location.pathname.includes('/projects/'))document.title=label+' · SiteOps';
    const video=href.startsWith('/video-suite')||href==='/youtube';
    const action=$('.ops-top-new');
    const target=video?['/video-suite#ideas','+ Neues Video']:href==='/'?['/setup','+ Website']:href==='/incidents'?['/websites','Websites']:null;
    action.hidden=!target;
    if(target){
      [action.href,action.textContent]=target;
      action.setAttribute('aria-label',href==='/'?'Website hinzufügen':target[1].replace(/^\+ /,''));
      action.classList.toggle('is-add',target[1].startsWith('+'));
    }
    if(typeof window.refreshShortcuts==='function')window.refreshShortcuts();
  }
  // Keep one live form. The URL controls visibility, including Back/Forward.
  if(path==='/settings' && $('.settings-tabs')){
    const tabs=[...document.querySelectorAll('.settings-tabs a')];
    const panels=[...document.querySelectorAll('[data-settings]')];
    const show=key=>{
      const active=tabs.find(tab=>tab.hash==='#'+key)||tabs[0];
      tabs.forEach(tab=>tab===active?tab.setAttribute('aria-current','page'):tab.removeAttribute('aria-current'));
      panels.forEach(panel=>panel.hidden=panel.dataset.settings!==active.hash.slice(1));
      $('#configForm .sticky-save').hidden=active===tabs[0]&&!$('#configForm').matches('[data-dirty]');
      document.title=active.textContent+' · Einstellungen · SiteOps';
    };
    const sync=()=>show(location.hash.slice(1));
    $('#configForm').addEventListener('input',event=>event.currentTarget.dataset.dirty='true');
    $('#configForm').addEventListener('invalid',event=>{
      const panel=event.target.closest('[data-settings]');
      if(!panel?.hidden||$('#configForm').querySelector(':invalid')!==event.target)return;
      history.replaceState(null,'','#'+panel.dataset.settings);
      sync(); syncNavigation();
    },true);
    window.addEventListener('hashchange',sync);sync();
  }
  sidebar.addEventListener('click',event=>{if(event.target.closest('a')&&mobile.matches){closeMenu();main.focus({preventScroll:true});}});
  window.addEventListener('hashchange',syncNavigation);window.addEventListener('popstate',syncNavigation);
  document.addEventListener('siteops:navigation',syncNavigation);syncNavigation();

  const notice=(msg,error=false)=>{
    const host=$('dialog[open]')||document.body;
    let stack=host.querySelector(':scope > .notice-stack');
    if(!stack){stack=document.createElement('div');stack.className='notice-stack';stack.setAttribute('aria-live','polite');host.append(stack);}
    const box=document.createElement('button');box.type='button';box.className='ops-toast';
    box.textContent=msg;box.title='Meldung schließen';
    box.classList.toggle('is-error',error);
    const dismiss=()=>{box.remove();if(!stack.children.length)stack.remove()};
    box.addEventListener('click',dismiss);
    stack.append(box);
    while(stack.children.length>3)stack.firstChild.remove();
    const expire=()=>box.matches(':hover,:focus')?setTimeout(expire,1500):dismiss();
    setTimeout(expire,error?10000:5500);
  };
  const fetchJSON=async(url,method='GET',body)=>{
    const res=await fetch(url,{method,credentials:'same-origin',headers:body?{'content-type':'application/json'}:{},
      signal:AbortSignal.timeout(method==='GET'?30000:120000),body:body?JSON.stringify(body):undefined});
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw Error(data.message||data.error||'HTTP '+res.status);
    return data;
  };
  let projects=[],links=[],searchConsoleStatuses=[],searchConsoleAvailable=false;
  const searchConsoleStatus=site=>searchConsoleStatuses.find(item=>item.site_id===site.id);
  const assignment=site=>links.find(link=>link.site_id===site.id);
  function gscBadge(site){
    const state=searchConsoleStatus(site);
    const label=!searchConsoleAvailable?'Status unbekannt':state?.invalidated?'Zuordnung prüfen':state?.verified?'Bei Google bestätigt':state?.connected?'Verknüpft':'Noch nicht verbunden';
    return '<a href="/sites/'+encodeURIComponent(site.slug)+'/search-console">'+esc(label)+'</a>';
  }
  async function fetchRelations(){
    [projects,links]=await Promise.all([
      fetchJSON('/api/billing/projects'),fetchJSON('/api/site-projects')
    ]);
    try { searchConsoleStatuses=await fetchJSON('/api/search-console/overview'); searchConsoleAvailable=true; }
    catch (error) { searchConsoleStatuses=[]; searchConsoleAvailable=false; console.warn('Search Console status unavailable',error); }
  }
  function assignmentDialog(site){
    const linked=assignment(site);
    const options=projects.map(project=>
      '<option value="'+esc(project.id)+'"'+(linked?.project_id===project.id?' selected':'')+'>'+
      esc(project.customer_name+' / '+project.name)+'</option>').join('');
    let dlg=$('#opsAssignmentDialog');
    if(!dlg){
      dlg=document.createElement('dialog');
      dlg.id='opsAssignmentDialog';dlg.className='ops-assignment-dialog';
      document.body.appendChild(dlg);
    }
    dlg.innerHTML='<form id="opsAssignmentForm" class="ops-assign-form"><div class="ops-assign-heading">'+
      '<div><strong>Website zuordnen</strong><p>'+esc(site.name)+' · '+esc(site.domain)+'</p></div>'+
      '<button type="button" data-ops-close aria-label="Schließen">×</button></div>'+
      '<label>Zuordnung<select name="project_id"><option value="">Eigenständige Website / kein Projekt</option>'+options+
      '</select></label><p>Eine Website gehört zu höchstens einem Kundenprojekt. Ein Projekt kann mehrere Websites enthalten.</p>'+
      '<div class="ops-assignment-actions"><button type="button" data-ops-close class="ghost">Abbrechen</button>'+
      '<button type="submit">Zuordnung speichern</button></div></form>';
    dlg.querySelectorAll('[data-ops-close]').forEach(b=>b.addEventListener('click',()=>dlg.close()));
    dlg.querySelector('form').addEventListener('submit',async event=>{
      event.preventDefault();
      const btn=dlg.querySelector('[type="submit"]');btn.disabled=true;
      try{
        const projectId=dlg.querySelector('select').value||null;
        await fetchJSON('/api/sites/'+encodeURIComponent(site.id)+'/project','PUT',{project_id:projectId});
        await fetchRelations();
        dlg.close();
        notice(projectId?'Website mit Projekt verknüpft.':'Website ist jetzt eigenständig.');
        if(/^\/sites\/[^/]+$/.test(path))renderSiteAssignment(site);
      }catch(error){notice('Zuordnung fehlgeschlagen: '+error.message,true);}
      finally{btn.disabled=false;}
    });
    dlg.showModal();
  }
  function renderSiteAssignment(site){
    const link=assignment(site);
    let box=$('#opsSiteProject');
    if(!box){
      box=document.createElement('div');box.className='ops-site-project';box.id='opsSiteProject';
      const header=$('.ops-main > header');
      ($('.ops-main .ops-diagnosis')||header)?.insertAdjacentElement('afterend',box);
    }
    if(!box)return;
    box.innerHTML='<div><strong>'+
      (link?'Teil des Kundenprojekts':'Eigenständige Website')+'</strong><p>'+
      (link?'<a href="/billing/projects/'+link.project_id+'">'+esc(link.customer_name)+' / '+esc(link.project_name)+'</a>':
      'Monitoring, SEO, Backups und Deployments werden unabhängig verwaltet.')+
      '</p><p>Google Search Console: '+gscBadge(site)+'</p></div><button type="button" class="ghost" id="opsSiteProjectEdit">Zuordnung ändern</button>';
    $('#opsSiteProjectEdit')?.addEventListener('click',()=>assignmentDialog(site));
  }
  function siteTabs(){
    const match=path.match(/^\/sites\/([^/]+)(?:\/(files|seo|search-console|tests|report))?$/);
    if(!match)return;
    const slug=match[1], sub=match[2]||'overview', base='/sites/'+esc(slug);
    // One website, one set of areas. SEO and Search Console are two views of "Sichtbarkeit".
    let coolify=Boolean($('[data-site-kind="coolify"]'));
    const tabs=[['overview','Übersicht',''],['history','Überwachung','#history'],['files','Dateien','/files'],['visibility','Sichtbarkeit','/seo'],['tests','Tests','/tests'],['report','Bericht','/report'],['backups','Sicherungen','#backups'],['settings','Einstellungen','#settings']];
    const current=()=>sub==='overview'?((coolify?['settings','history']:['settings','history','backups']).includes(location.hash.slice(1))?location.hash.slice(1):'overview'):(['seo','search-console'].includes(sub)?'visibility':sub);
    const main=$('.ops-main');
    for(const old of main.querySelectorAll(':scope > a.backlink'))old.remove();
    const back=document.createElement('a');back.className='ops-site-back';back.href='/websites';back.textContent='← Alle Websites';
    const bar=document.createElement('nav');bar.className='ops-site-tabs';bar.setAttribute('aria-label','Website-Bereiche');
    const render=()=>{bar.innerHTML=tabs.filter(([key])=>!coolify||!['files','backups'].includes(key)).map(([key,label,tail])=>'<a href="'+base+tail+'"'+
      (key===current()?' aria-current="page" class="is-active"':'')+'>'+label+'</a>').join('');};
    render();
    main.insertBefore(bar,main.firstChild);main.insertBefore(back,bar);
    window.addEventListener('hashchange',render);
    if(sub!=='overview')fetchJSON('/api/sites/'+slug).then(site=>{coolify=(site.deployment_mode||site.deploymentMode)==='coolify';render();}).catch(()=>{});
    if(['seo','search-console'].includes(sub)){
      const views=document.createElement('nav');views.className='ops-site-subtabs';views.setAttribute('aria-label','Ansichten der Sichtbarkeit');
      views.innerHTML=[['seo','SEO-Prüfung','/seo'],['search-console','Google-Suchleistung','/search-console']].map(([key,label,tail])=>
        '<a href="'+base+tail+'"'+(key===sub?' aria-current="page"':'')+'>'+label+'</a>').join('');
      bar.insertAdjacentElement('afterend',views);
    }
  }
  // Generic in-page tabs: [data-ui-tabs] holds [data-ui-tab] buttons, panels carry [data-ui-panel].
  // The open tab is kept in the address (#key) so links and reloads land on the same view.
  function uiTabs(){
    const nav=$('[data-ui-tabs]');if(!nav)return;
    const tabs=[...nav.querySelectorAll('[data-ui-tab]')],keys=tabs.map(tab=>tab.dataset.uiTab);
    const select=(key,focus)=>{
      if(!keys.includes(key))key=keys[0];
      for(const tab of tabs){const on=tab.dataset.uiTab===key;tab.setAttribute('aria-selected',String(on));tab.tabIndex=on?0:-1;if(on&&focus)tab.focus();}
      for(const panel of document.querySelectorAll('[data-ui-panel]'))panel.hidden=panel.dataset.uiPanel!==key;
      return key;
    };
    for(const tab of tabs){
      tab.addEventListener('click',()=>{history.replaceState(null,'','#'+select(tab.dataset.uiTab));});
      tab.addEventListener('keydown',event=>{
        const move={ArrowRight:1,ArrowLeft:-1}[event.key],index=tabs.indexOf(tab);
        const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:move?(index+move+tabs.length)%tabs.length:null;
        if(next===null)return;event.preventDefault();history.replaceState(null,'','#'+select(keys[next],true));
      });
    }
    select(location.hash.slice(1));
    window.addEventListener('hashchange',()=>select(location.hash.slice(1)));
    // A link or script that targets something inside a hidden panel opens that panel first.
    window.SiteOpsTabs={show:id=>{const panel=document.getElementById(id)?.closest('[data-ui-panel]');if(panel)select(panel.dataset.uiPanel);}};
  }
  function monitorControl(){
    const control=$('[data-monitor-control]');if(!control)return;
    const button=control.querySelector('[data-monitor-toggle]'),feedback=control.querySelector('[data-monitor-feedback]');
    button.addEventListener('click',async()=>{
      const active=control.dataset.monitorActive==='true', enabled=control.dataset.siteEnabled==='true';
      button.disabled=true;button.setAttribute('aria-busy','true');feedback.hidden=false;feedback.textContent='Speichere …';
      try{
        const payload={monitor_enabled:!active};
        if(!active&&!enabled)payload.enabled=true;
        const response=await fetch('/api/sites/'+encodeURIComponent(control.dataset.slug),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
        const result=await response.json();if(!response.ok)throw Error(result.message||result.error||'Speichern fehlgeschlagen.');
        feedback.textContent=active?'Überwachung pausiert.':'Überwachung aktiviert.';
        location.reload();
      }catch(error){feedback.textContent=error.message;button.disabled=false;button.removeAttribute('aria-busy');}
    });
  }
  uiTabs();
  siteTabs();
  monitorControl();
  if(/^\/sites\/[^/]+$/.test(path)){
    void Promise.all([fetchRelations(),fetchJSON('/api/sites/'+decodeURIComponent(path.split('/')[2]))])
      .then(([,site])=>renderSiteAssignment(site))
      .catch(error=>notice('Projektzuordnung konnte nicht geladen werden: '+error.message,true));
  }
})();

(() => {
 const byId=id=>document.getElementById(id);
 if(!byId('siteopsMain'))return;
 const read=(key,fallback=[])=>{try{return JSON.parse(localStorage.getItem('siteops:'+key))??fallback}catch{return fallback}};
 const save=(key,value)=>{try{localStorage.setItem('siteops:'+key,JSON.stringify(value))}catch{}};
 const theme=byId('toggleTheme');
 function apply(dark){document.body.classList.toggle('ops-night',dark);theme?.setAttribute('aria-pressed',String(dark));document.querySelector('meta[name="theme-color"]')?.setAttribute('content',dark?'#182536':'#f3f6fa')}
 apply(read('dark',false));
 theme?.addEventListener('click',()=>{
   const v=!document.body.classList.contains('ops-night');
   const change=()=>{apply(v);save('dark',v)};
   if(!document.startViewTransition||matchMedia('(prefers-reduced-motion: reduce)').matches)return change();
   const rect=theme.getBoundingClientRect();
   document.documentElement.style.setProperty('--mode-origin',(rect.right-22)+'px '+(rect.y+rect.height/2)+'px');
   document.documentElement.classList.add('theme-switch');
   const wipe=document.startViewTransition(change);
   wipe.ready.catch(()=>{});
   const cleanup=()=>document.documentElement.classList.remove('theme-switch');
   wipe.finished.then(cleanup,cleanup);
 });
 const star=document.createElement('button');star.type='button';star.className='ghost hub-star';
 document.querySelector('.ops-top-actions')?.prepend(star);
 const pages=key=>{const data=read(key);return Array.isArray(data)?data.filter(x=>typeof x?.path==='string'&&/^\/[A-Za-z0-9_/%.-]+$/.test(x.path)&&!x.path.includes('//')):[]};
 function list(node,rows,empty){
   if(!node)return;node.replaceChildren();
   if(!rows.length)node.textContent=empty;
   for(const item of rows){const a=document.createElement('a');a.textContent=item.title;a.href=item.path;a.className='hub-item';node.append(a)}
 }
 function refresh(){
   const path=location.pathname, title=document.querySelector('.ops-main h1')?.textContent?.trim()||document.title.split(' · ')[0];
   const saved=pages('favorites'),pinned=saved.some(x=>x.path===path);
   star.hidden=path==='/'||path==='/favorites';star.replaceChildren(document.querySelector('[data-workspace-href="/favorites"] svg').cloneNode(true));star.setAttribute('aria-pressed',String(pinned));
   star.title=pinned?'Favorit entfernen':'Als Favorit speichern';star.setAttribute('aria-label',star.title);
   star.onclick=()=>{
     const before=star.firstElementChild.cloneNode(true);
     before.style.fill=pinned?'currentColor':'none';
     save('favorites',pinned?saved.filter(x=>x.path!==path):[{path,title},...saved]);refresh();
     if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
       before.classList.add('outgoing-star');before.setAttribute('aria-hidden','true');star.append(before);
       before.animate([{filter:'blur(0)'},{opacity:0,filter:'blur(3px)'}],{duration:190,easing:'ease-in-out'}).finished.then(()=>before.remove());
       const icon=star.firstElementChild;
       icon.animate([{filter:'blur(3px)',opacity:0},{filter:'blur(0)',opacity:1}],{duration:190,easing:'ease-in-out'});
       if(!pinned) icon.animate([{clipPath:'polygon(0 100%,100% 100%,100% 100%,0 100%)'},{clipPath:'polygon(0 25%,100% 46%,100% 100%,0 100%)'},{clipPath:'polygon(0 10%,100% 0,100% 100%,0 100%)'},{clipPath:'polygon(0 0,100% 0,100% 100%,0 100%)'}],{duration:340,easing:'ease-in-out'});
     }
   };
   let recent=pages('recent');
   if(!star.hidden&&title){recent=[{path,title},...recent.filter(x=>x.path!==path)].slice(0,12);save('recent',recent)}
   list(byId('savedPages'),saved,'Noch keine Favoriten. Nutze den Stern in der Kopfzeile.');
   list(byId('recentPages'),recent,'Noch keine besuchten Seiten.');
   if(byId('homeRecent')){byId('homeRecent').hidden=!recent.length;list(byId('homeRecent').querySelector('div'),recent.slice(0,4),'')}
 }
 window.refreshShortcuts=()=>requestAnimationFrame(refresh);refresh();
 byId('clearRecent')?.addEventListener('click',()=>{save('recent',[]);refresh()});
 const metric=byId('fleetMetric');
 if(metric){
 const message=(title,hint)=>{const a=document.createElement('a'),strong=document.createElement('strong'),sub=document.createElement('small'),span=document.createElement('span');a.href=metric.href;a.className='hub-item';strong.textContent=title;sub.textContent=hint;span.append(strong,sub);a.append(span);byId('fleetIssues').append(a)};
 fetch('/api/lorzobase',{signal:AbortSignal.timeout(18000)}).then(r=>r.ok?r.json():Promise.reject()).then(data=>{
   if(data.configError||!data.items?.length)throw Error();
   const n=data.items.length,verified=data.items.filter(x=>x.extra?.backups?.some(b=>b.verified&&b.status==='ok')).length;
   metric.querySelector('strong').textContent=verified+' / '+n;metric.querySelector('small').textContent='LorzoBase · Integrität nachgewiesen';
   if(n>verified)message((n-verified)+' von '+n+' Datenbanken ohne Backup-Nachweis','Zugriff und letzte Sicherung in LorzoBase prüfen →');
   const failures=data.items.filter(x=>x.status!=='healthy');
   if(failures.length){message('Instanz prüfen · '+failures.map(x=>x.name).join(', '),'LorzoBase öffnen →');byId('fleetIssues').lastChild.href='/lorzobase'}
 }).catch(()=>{metric.querySelector('small').textContent='LorzoBase · Nachweise nicht verfügbar'}).finally(()=>metric.removeAttribute('aria-busy'));
 }
 document.addEventListener('click',event=>{if(event.target.closest('[data-reload]')&&!document.querySelector('[src*="product-workspace"]'))location.reload()});
})();

(() => {
 const $=id=>document.getElementById(id),form=$('siteForm');
 if(!form||!$('setupSteps'))return;
 const [intro,web,git,test,monitor]=form.querySelectorAll(':scope > section.form-card');
 const sections=[intro,web,git,test,monitor],positions=[1,2,2,3,4];
 const project=$('chooseProject'),customer=$('chooseCustomer'),newName=$('createCustomerName'),projectName=$('createProjectName');
 const submit=form.querySelector('button[type="submit"]'),mode=form.elements.namedItem('deploymentMode');
 const active=()=>mode.value==='hostinger_git'?git:web;
 const nav=$('setupSteps');
 let step=1;
 function show(n){
   step=n;form.dataset.step=String(n);
   sections.forEach((s,i)=>s.hidden=positions[i]!==n||(n===2&&s!==active()));
   [...nav.children].forEach((a,i)=>{
     a.classList.toggle('is-done',i<n-1);
     a.disabled=i>n;
     if(i===n-1)a.setAttribute('aria-current','step');else a.removeAttribute('aria-current');
   });
   $('stepBack').hidden=n===1;$('stepNext').hidden=n===4;submit.hidden=n!==4;
   $('saveSiteStatus').textContent='';
 }
 function move(n){
   if(n<1||n>4)return;
   if(n>step){
     for(const el of form.elements)if(el.closest('section')&&!el.closest('section').hidden&&!el.reportValidity())return;
     if(n>step+1)n=step+1;
   }
   show(n);nav.scrollIntoView({block:'start'});nav.children[n-1].focus({preventScroll:true});
 }
 ['Website','Hosting','Verbindung','Betrieb'].forEach((name,i)=>{
    const b=document.createElement('button');b.type='button';b.className='ghost';b.innerHTML='<span>'+(i+1)+'</span>'+name;b.onclick=()=>move(i+1);nav.append(b);
 });
 form.addEventListener('invalid',e=>{const i=sections.indexOf(e.target.closest('section'));if(i>=0&&positions[i]!==step)show(positions[i])},true);
 $('stepBack').onclick=()=>move(step-1);$('stepNext').onclick=()=>move(step+1);
 mode.addEventListener('change',()=>show(step));show(1);
 function fields(){
   for(const [el,on] of [[customer,project.value==='new'],[newName,project.value==='new'&&customer.value==='new'],[projectName,project.value==='new']]){
     el.parentElement.hidden=!on;el.disabled=!on;el.required=on;
     if(el instanceof HTMLInputElement)el.pattern='.*\\S.*';
   }
 }
 project.onchange=customer.onchange=fields;
 async function api(url,body,method='POST'){
   const r=await fetch(url,body?{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
   const x=await r.json();if(!r.ok)throw Error(x.message||'Anfrage fehlgeschlagen');return x;
 }
 Promise.all([api('/api/billing/projects'),api('/api/billing/customers')]).then(([projects,customers])=>{
   for(const x of projects)project.add(new Option(x.customer_name+' / '+x.name,x.id));
   for(const x of customers)customer.add(new Option(x.name,x.id));
   const initial=new URLSearchParams(location.search).get('project_id');
   if(!project.value&&projects.some(x=>x.id===initial))project.value=initial;
   $('projectInfo').textContent='Neue Kunden und Projekte werden erst nach dem Speichern der Website angelegt.';fields();
 }).catch(()=>{$('projectInfo').textContent='Kunden und Projekte konnten nicht geladen werden. Die Zuordnung ist später in der Website möglich.'});
 window.finishSiteSetup=async(x,domain)=>{
   const base='/sites/'+encodeURIComponent(x.slug),out=document.createElement('section');
   out.className='hub-box';out.tabIndex=-1;
   out.innerHTML='<h2>Website angelegt</h2><p role="status"></p><div class="hub-tabs"></div>';
   form.after(out);out.focus();const status=out.querySelector('p');
   function action(url,text){const a=document.createElement('a');a.href=url;a.textContent=text;out.lastChild.append(a)}
   action('/hosting?domain='+encodeURIComponent(domain)+'#ssl','SSL prüfen und einrichten');
   if($('chooseSearch').value==='yes')action(base+'/search-console','Search Console verbinden');
   action(base,'Website öffnen');
   status.textContent='Die Überwachung verwendet HTTPS. Prüfe das Zertifikat beim zuständigen Hoster.';
   if(project.value==='none')return;
   let cid=customer.value,pid=project.value;
   try{
     if(pid==='new'){
       if(cid==='new')cid=(await api('/api/billing/customers',{name:newName.value.trim()})).id;
       pid=(await api('/api/billing/projects',{customer_id:cid,name:projectName.value.trim()})).id;
     }
     await api('/api/sites/'+encodeURIComponent(x.id)+'/project',{project_id:pid},'PUT');
     action('/billing/projects/'+encodeURIComponent(pid),'Zum Projekt');
     status.textContent='Projekt zugeordnet. '+status.textContent;
   }catch(error){
     status.textContent='Die Website ist gespeichert. Zuordnung offen. '+error.message+' Prüfe vorhandene Kunden und Projekte und ergänze die Zuordnung in der Website.';
     action('/billing','Zuordnung prüfen');
   }
 };
})();
