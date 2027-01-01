(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const api = async (path, data) => {
    const r = await fetch('/api/video-suite/' + path, { method: data === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: data === undefined ? {} : { 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const result = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(result.message || result.error || 'Anfrage fehlgeschlagen.');
    return result;
  };
  function view(id) {
    if (!['overview', 'agent', 'ideas', 'storyboard', 'editing', 'script', 'production', 'assets', 'review', 'publish', 'repurpose', 'media', 'templates', 'settings'].includes(id)) id = 'overview';
    const paneId=['ideas','storyboard','editing'].includes(id)?'agent':id;
    for (const pane of document.querySelectorAll('[data-suite-pane]')) pane.hidden = pane.dataset.suitePane !== paneId;
    for (const item of document.querySelectorAll('[data-suite-nav]')) {
      if (item.dataset.suiteNav === id) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
    }
    document.querySelector('.suite').dataset.suitePage = id;
    // Main areas: the project journey belongs to the studio only.
    const area = id === 'overview' ? 'dashboard' : ['media', 'templates', 'settings'].includes(id) ? id : 'studio';
    document.querySelector('.suite').dataset.suiteArea = area;
    for (const link of document.querySelectorAll('[data-suite-area]')) { if (link.dataset.suiteArea === area) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); }
    for (const part of document.querySelectorAll('[data-suite-studio]')) part.hidden = area !== 'studio';
    if (id === 'media') window.SiteOpsVideoMedia?.load();
    if (id === 'assets') loadSeo();
  }
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-suite-nav],[data-suite-go]');
    if (!link) return;
    event.preventDefault();
    location.hash = link.dataset.suiteNav || link.dataset.suiteGo;
  });
  window.addEventListener('hashchange', () => view(location.hash.slice(1)));
  view(location.hash.slice(1));
  let projectId = '', conversationId, latest, scenes = [], saveTimer, dirty = false, loading = false, sending = false, uploadingImages = false, chatAttachments = [];
  const draftFields = ['vs-title', 'vs-topic', 'vs-script', 'vs-scene-json', 'vs-youtube-json', 'vs-format','suite-intro-select'];
  const snapshot = () => ({ title: $('vs-title').value, topic: $('vs-topic').value, script: $('vs-script').value, scene_json: $('vs-scene-json').value, youtube_json: $('vs-youtube-json').value, format: $('vs-format').value,...(($('suite-intro-select').value || $('suite-intro-select').dataset.pendingIntro)?{intro_id:$('suite-intro-select').value || $('suite-intro-select').dataset.pendingIntro}:{}) });
  function fillDraft(draft) {
    $('vs-title').value = draft?.title || ''; $('vs-topic').value = draft?.topic || '';
    $('vs-script').value = draft?.script || ''; $('vs-scene-json').value = draft?.scene_json || '';
    $('vs-youtube-json').value = draft?.youtube_json || ''; $('vs-format').value = draft?.format || 'landscape';
    $('suite-intro-select').dataset.pendingIntro=draft?.intro_id || '';$('suite-intro-select').value=draft?.intro_id || '';
    document.dispatchEvent(new CustomEvent('suite-intro-draft-loaded',{detail:draft?.intro_id || ''}));
    syncScenes(); loadSeo();
  }
  let saveChain = Promise.resolve();
  function saveCurrent() {
    clearTimeout(saveTimer);
    if (!projectId || !dirty || loading) return saveChain;
    const id = projectId, content = snapshot(); dirty = false;
    $('suite-draft-state').textContent = 'Speichert …';
    saveChain = saveChain.catch(() => {}).then(() => api('drafts/' + id, content)).then(() => {
      if (id === projectId) $('suite-draft-state').textContent = 'Entwurf online gespeichert';
    }).catch(e => { if (id === projectId) { dirty = true; $('suite-draft-state').textContent = 'Nicht gespeichert: ' + e.message; } throw e; });
    return saveChain;
  }
  function changed() {
    if (loading) return;
    dirty = true; $('suite-draft-state').textContent = 'Ungespeicherte Änderungen';
    clearTimeout(saveTimer); saveTimer = setTimeout(() => saveCurrent().catch(() => {}), 900);
  }
  for (const id of draftFields) $(id).addEventListener('input', changed);
  window.addEventListener('beforeunload', event => { if (dirty || sending) { event.preventDefault(); event.returnValue = ''; } });
  $('vs-script').addEventListener('input', () => {
    // Keep text-only scenes and manual narration in agreement. Preserve verified demo actions by index.
    const blocks = $('vs-script').value.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
    const ending=scenes.find(s=>s.outro),regular=scenes.filter(s=>!s.outro);
    const narrationBlocks=ending?blocks.slice(0,-1):blocks;
    if(ending && blocks.length)ending.narration=blocks.at(-1);
    scenes = narrationBlocks.map((narration, i) => ({ ...(regular[i] || {}), headline: regular[i]?.headline || 'Szene ' + (i + 1), narration }));
    if(ending)scenes.push(ending);
    $('vs-scene-json').value = JSON.stringify(scenes, null, 2); drawScenes();
  });
  $('vs-scene-json').addEventListener('change', () => { syncScenes(); if (scenes.length) $('vs-script').value = scenes.map(s => s.narration).join('\n\n'); changed(); });
  function syncScenes() {
    try { scenes = $('vs-scene-json').value.trim() ? JSON.parse($('vs-scene-json').value) : $('vs-script').value.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean).map((narration, i) => ({ headline: 'Szene ' + (i + 1), narration })); if (!Array.isArray(scenes)) scenes = []; }
    catch { scenes = []; }
    drawScenes();
  }
  function commitScenes() {
    $('vs-scene-json').value = JSON.stringify(scenes, null, 2);
    $('vs-script').value = scenes.map(s => s.narration).join('\n\n'); changed();
  }
  let availableTemplates=[];
  const captureTests=new WeakMap();
  const captureMode=scene=>scene.capture_mode || (scene.demoUrl ? (scene.demoSteps?.length ? 'recording' : 'screenshot') : scene.template_id ? 'recording' : 'text');
  const captureLabel=scene=>scene.outro?'Outro & Abschied':({text:'Texttafel',screenshot:'Browser-Standbild',recording:'Bildschirmaufnahme'})[captureMode(scene)] || 'Unbekannte Aufnahmeart';
  const captureSignature=scene=>JSON.stringify({scene,template:availableTemplates.find(t=>t.id===scene.template_id)?.scene,project:projectId,format:$('vs-format').value,language:$('vs-language').value});
  document.addEventListener('suite-templates-loaded',event=>{availableTemplates=event.detail || [];drawScenes();});
  function drawScenes() {
    const container = $('suite-scene-list'); container.replaceChildren();
    const count=mode=>scenes.filter(s=>captureMode(s)===mode).length;
    $('suite-capture-summary').textContent=scenes.length?count('recording')+' Bildschirmaufnahmen · '+count('screenshot')+' Browser-Standbilder · '+count('text')+' Texttafeln. '+(count('recording')?'Aufnahmen vor dem Rendern einzeln testen.':'Es ist keine bewegte Bildschirmaufnahme geplant.'):'Noch keine Szenen geplant.';
    let elapsed=0;
    scenes.forEach((scene, i) => {
      const card = document.createElement('div'); card.className = 'suite-scene-card';
      const head = document.createElement('div'); head.className = 'suite-scene-head';
      const stamp=n=>Math.floor(n/60)+':'+String(n%60).padStart(2,'0');
      const start=elapsed;elapsed+=(scene.outro?.duration_seconds || Math.max(4,Math.ceil((scene.narration || '').split(/\s+/).length/2.5)));
      const title = document.createElement('strong'); title.textContent = 'Szene ' + (i + 1) + ' · '+stamp(start)+'–'+stamp(elapsed)+' (ca.) · '+captureLabel(scene); head.append(title);
      for (const [text, label, action] of [
        ['↑', 'Szene nach oben', () => { if (i && !scene.outro) [scenes[i-1], scenes[i]] = [scenes[i], scenes[i-1]]; }],
        ['↓', 'Szene nach unten', () => { if (i < scenes.length-1 && !scenes[i+1].outro) [scenes[i+1], scenes[i]] = [scenes[i], scenes[i+1]]; }],
        ['Entfernen', 'Szene entfernen', () => scenes.splice(i, 1)]
      ]) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'ghost'; b.textContent = text; b.setAttribute('aria-label', label);
        b.addEventListener('click', () => { action(); commitScenes(); drawScenes(); }); head.append(b);
      }
      card.append(head);
      for (const [key, label, multiline, max] of [['headline','Szenentitel',false,160],['narration','Sprechertext',true,1400],['visual_directions','Aufnahme-Regie: Was ist während dieses Sprechertexts zu sehen?',true,1200]]) {
        const l = document.createElement('label'); l.textContent = label; const field = document.createElement(multiline ? 'textarea' : 'input'); field.value = scene[key] || ''; field.maxLength = max;
        if (multiline) field.rows = key === 'narration' ? 3 : 2;
        field.addEventListener('input', () => { scene[key] = field.value; commitScenes(); }); l.append(field); card.append(l);
      }
      const modeLabel=document.createElement('label');modeLabel.textContent='Geplantes Bild';
      const modeSelect=document.createElement('select');modeSelect.setAttribute('aria-label','Geplantes Bild');
      for(const [value,label] of [['text','Texttafel'],['screenshot','Browser-Standbild'],['recording','Bildschirmaufnahme erforderlich']])modeSelect.append(new Option(label,value));
      modeSelect.value=captureMode(scene);
      modeSelect.addEventListener('change',()=>{scene.capture_mode=modeSelect.value;if(modeSelect.value==='screenshot' && !scene.template_id)delete scene.demoSteps;if(modeSelect.value==='text')for(const key of ['template_id','demoUrl','demoSteps','login_profile_id','test_data_only'])delete scene[key];commitScenes();drawScenes();});
      modeLabel.append(modeSelect);modeLabel.hidden=Boolean(scene.outro);card.append(modeLabel);
      if(scene.outro){
        const note=document.createElement('p');note.className='vs-note';note.textContent='Abschluss mit Dankeschön, zwei freien Videoflächen (eine im Hochformat) und Abo-Bereich. Klickbare Elemente nach dem Upload in YouTube Studio verknüpfen.';card.append(note);
        for(const [key,label,type,max] of [['channel','Kanalname im Outro','text',80],['website','Link im Outro und in der Beschreibung (optional)','url',200]]){
          const l=document.createElement('label'),field=document.createElement('input');l.textContent=label;field.type=type;field.maxLength=max;field.value=scene.outro[key] || '';field.addEventListener('input',()=>{scene.outro[key]=field.value.trim();commitScenes();});l.append(field);card.append(l);
        }
        const l=document.createElement('label'),duration=document.createElement('select');l.textContent='Outro-Dauer';duration.setAttribute('aria-label','Outro-Dauer');for(const seconds of [10,15,20])duration.append(new Option(seconds+' Sekunden',seconds));duration.value=scene.outro.duration_seconds;duration.addEventListener('change',()=>{scene.outro.duration_seconds=Number(duration.value);commitScenes();drawScenes();});l.append(duration);card.append(l);
      }
      const demoLabel=document.createElement('label'); demoLabel.textContent='Ausführbarer Browser-Ablauf';
      const demoSelect=document.createElement('select'); demoSelect.append(new Option('Noch kein Ablauf zugeordnet',''));
      for(const template of availableTemplates.filter(t=>t.language===$('vs-language').value)) demoSelect.append(new Option(template.name+(template.scene.login_profile_id?' · angemeldete Demo':''),template.id));
      demoSelect.value=scene.template_id || '';
      if(scene.demoUrl && !scene.template_id){const custom=new Option('Individueller Browser-Ablauf','custom');demoSelect.append(custom);demoSelect.value='custom';}
      demoSelect.addEventListener('change',()=>{
        const template=availableTemplates.find(t=>t.id===demoSelect.value);
        for(const key of ['template_id','demoUrl','demoSteps','login_profile_id','test_data_only'])delete scene[key];
        if(template)Object.assign(scene,template.scene,{template_id:template.id,narration:scene.narration,headline:scene.headline,capture_mode:template.scene.capture_mode || (template.scene.demoSteps?.length ? 'recording' : 'screenshot')});
        commitScenes();drawScenes();
      });
      if(captureMode(scene)!=='text'){
        demoLabel.append(demoSelect);card.append(demoLabel);
        if(!scene.template_id){
          const urlLabel=document.createElement('label');urlLabel.textContent='Aufnahmeseite';
          const url=document.createElement('input');url.type='url';url.placeholder='https://dein-demo-shop.de/admin/...';url.value=scene.demoUrl || '';url.maxLength=2048;
          url.addEventListener('input',()=>{if(url.value.trim())scene.demoUrl=url.value.trim();else delete scene.demoUrl;commitScenes();});urlLabel.append(url);card.append(urlLabel);
          const loginLabel=document.createElement('label');loginLabel.textContent='Demo-Konto für diese Aufnahme';const login=document.createElement('select');login.setAttribute('aria-label','Demo-Konto für diese Aufnahme');login.append(new Option('Öffentliche Seite / ohne Anmeldung',''));
          for(const profile of demoLoginProfiles)login.append(new Option(profile.name,profile.id));login.value=scene.login_profile_id || '';
          login.addEventListener('change',()=>{if(login.value)scene.login_profile_id=login.value;else delete scene.login_profile_id;commitScenes();});loginLabel.append(login);card.append(loginLabel);
          if(captureMode(scene)==='recording'){
            const motionLabel=document.createElement('label');motionLabel.textContent='Bewegung während der Aufnahme';const motion=document.createElement('select');motion.setAttribute('aria-label','Bewegung während der Aufnahme');
            const presets={still:[{action:'wait',ms:3000}],scroll:[{action:'wait',ms:1500},{action:'scroll',pixels:650},{action:'wait',ms:1500}]};
            motion.append(new Option('Aufnahme-Ablauf auswählen',''),new Option('Seite ruhig zeigen','still'),new Option('Seite zeigen und nach unten scrollen','scroll'));
            const preset=Object.keys(presets).find(key=>JSON.stringify(presets[key])===JSON.stringify(scene.demoSteps));
            if(scene.demoSteps?.length && !preset){motion.append(new Option('Individueller gespeicherter Ablauf','custom'));motion.value='custom';}else motion.value=preset || '';
            motion.addEventListener('change',()=>{if(presets[motion.value])scene.demoSteps=presets[motion.value];else if(motion.value!=='custom')delete scene.demoSteps;commitScenes();});motionLabel.append(motion);card.append(motionLabel);
          }
          const consentLabel=document.createElement('label'),consent=document.createElement('input');consent.type='checkbox';consent.checked=scene.test_data_only===true;
          consent.addEventListener('change',()=>{if(consent.checked)scene.test_data_only=true;else delete scene.test_data_only;commitScenes();});consentLabel.append(consent,document.createTextNode(' Diese Aufnahmeseite enthält ausschließlich Testdaten.'));card.append(consentLabel);
          const help=document.createElement('small');help.textContent='Für einen angemeldeten Bereich ein gespeichertes Demo-Konto wählen. Weitere Klickfolgen lassen sich als wiederverwendbare Demoszene hinterlegen.';card.append(help);
        }
      }
      const hint=document.createElement('p');hint.className='vs-note';hint.setAttribute('role','status');
      const refreshStatus=()=>{
        const checked=captureTests.get(scene),current=checked?.signature===captureSignature(scene);
        const configured={...scene,...(availableTemplates.find(t=>t.id===scene.template_id)?.scene || {})};
        hint.textContent=captureMode(scene)==='text'?'Diese Szene wird als Texttafel gerendert.':current?checked.message:!configured.demoUrl && !scene.template_id?'Aufnahme blockiert: Aufnahmeseite eingeben oder eine Demoszene auswählen.':captureMode(scene)==='recording'&&!configured.demoSteps?.length?'Aufnahme blockiert: Aufnahme-Ablauf auswählen.':configured.test_data_only!==true?'Aufnahme blockiert: Testdaten bestätigen.':'Noch nicht getestet · '+(configured.demoUrl || 'Gespeicherte Demoszene')+' · '+(configured.login_profile_id?'Anmeldung vor der Aufnahme':'ohne gespeicherten Login')+' · '+(configured.demoSteps?.length || 0)+' Aktionen.';
      };
      card.addEventListener('input',refreshStatus);card.addEventListener('change',refreshStatus);refreshStatus();card.append(hint);
      if(captureMode(scene)!=='text'){
        const test=document.createElement('button');test.type='button';test.className='ghost';test.textContent='Aufnahme dieser Szene testen';
        const note=document.createElement('small');note.textContent='Führt den hinterlegten Ablauf mit Testdaten aus, einschließlich seiner Aktionen. Prüft echte Aufnahme und Full HD, ohne Sprachausgabe. Testergebnisse gelten nur für diese Konfiguration.';
        test.addEventListener('click',async()=>{
          const signature=captureSignature(scene);test.disabled=true;hint.textContent='Runner prüft Zielseite, Anmeldung und Aufnahme …';
          try{
            const response=await fetch('/api/video-studio/capture-test',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({project_id:projectId,scene,format:$('vs-format').value})});
            const result=await response.json().catch(()=>({}));
            const message=response.ok?(result.ok?'Aufnahme geprüft: ':'Aufnahme blockiert: ')+result.message:'Aufnahme blockiert: '+(result.message || result.error || 'Test fehlgeschlagen.');
            if(signature===captureSignature(scene))captureTests.set(scene,{signature,message});
          }catch{if(signature===captureSignature(scene))captureTests.set(scene,{signature,message:'Aufnahme blockiert: Runner nicht erreichbar.'});}
          finally{test.disabled=false;refreshStatus();}
        });card.append(test,note);
      }
      container.append(card);
    });
  }
  $('suite-add-scene').addEventListener('click', () => { if (scenes.length >= 24) return; scenes.splice(scenes.at(-1)?.outro?scenes.length-1:scenes.length,0,{ headline: 'Neue Szene', narration: '' }); commitScenes(); drawScenes(); });
  $('suite-add-outro').addEventListener('click',()=>{
    const existing=scenes.findIndex(s=>s.outro);if(existing>=0){$('suite-scene-list').children[existing]?.scrollIntoView({behavior:'smooth',block:'center'});return;}
    if(scenes.length>=24){$('vs-message').textContent='Für das Outro bitte eine Szene entfernen (maximal 24 Szenen).';return;}
    const de=$('vs-language').value==='de';
    scenes.push({headline:de?'Danke fürs Zuschauen.':'Thanks for watching.',narration:de?'Danke fürs Zuschauen! Wenn dir das Video geholfen hat, abonniere den Kanal für weitere praktische Tutorials. Schau dir als Nächstes ein weiteres Video an. Die passenden Links findest du in der Beschreibung. Bis zum nächsten Mal!':'Thanks for watching! If this helped, subscribe for more practical tutorials. Watch another video to keep learning. You can find the relevant links in the description. See you next time!',capture_mode:'text',outro:{duration_seconds:20,channel:$('vs-channel').value || '',website:''}});
    commitScenes();drawScenes();$('suite-scene-list').lastElementChild?.scrollIntoView({behavior:'smooth',block:'center'});
  });
  // Existing demo-template insertion updates the JSON editor; reflect it in the visual scene editor.
  $('vs-template-use').addEventListener('click', () => { syncScenes();scenes=[...scenes.filter(s=>!s.outro),...scenes.filter(s=>s.outro)]; if (scenes.length) commitScenes(); location.hash = 'script'; });
  async function selectProject() {
    const next = $('vs-project').value;
    if (!next || next === projectId || loading || sending || uploadingImages) return;
    if(guidelinesDirty && !window.confirm('Ungespeicherte Produktionsregeln verwerfen und Projekt wechseln?')){$('vs-project').value=projectId;return;}
    guidelinesDirty=false;
    try { await saveCurrent(); }
    catch { $('vs-project').value = projectId; return; }
    const previous = projectId; projectId = next; loading = true;
    $('vs-project').disabled = true;
    try {
      const draft = await api('drafts/' + next);
      chatAttachments=[]; drawAttachments();
      fillDraft(draft); conversationId = undefined; latest = undefined;
      $('suite-chat-log').replaceChildren();
      $('suite-thumbnail-canvas').hidden = true; $('suite-thumbnail-download').hidden = true;
      $('suite-thumbnail-prompt').value = ''; $('suite-social-posts').textContent = 'Lass den Creative Agent passende Posts erstellen.';
      dirty = false; $('suite-draft-state').textContent = draft ? 'Entwurf online geladen' : 'Neuer Entwurf';
      await loadConversations(); await loadAssets(); await loadGuidelines();
    } catch (e) { projectId = previous; $('vs-project').value = previous; $('suite-draft-state').textContent = e.message; }
    finally { loading = false; $('vs-project').disabled = false; }
  }
  $('vs-project').addEventListener('change', selectProject);
  new MutationObserver(() => { selectProject(); }).observe($('vs-project'), { childList: true });
  async function loadConversations() {
    const items = await api('conversations?project_id=' + encodeURIComponent(projectId));
    $('suite-conversation').replaceChildren(new Option('Neue Unterhaltung', ''), ...items.map(x => new Option(x.title, x.id)));
    if (conversationId) $('suite-conversation').value = conversationId;
  }
  function appendMessage(role, text, result, attachments=[]) {
    $('suite-chat-log').querySelector('.suite-chat-empty')?.remove();
    const item = document.createElement('div'); item.className = 'suite-chat-message'; item.dataset.role = role;
    const label = document.createElement('strong'); label.textContent = role === 'user' ? 'Du' : 'Creative Agent';
    const content = document.createElement('div'); content.textContent = text; item.append(label, content);
    for(const attachment of attachments){const link=document.createElement('a');link.href=attachment.url;link.target='_blank';link.rel='noopener';const img=document.createElement('img');img.loading='lazy';img.decoding='async';img.src=attachment.url;img.alt=attachment.name;img.loading='lazy';img.className='suite-chat-image';link.append(img);item.append(link);}
    if (result?.draft) {
      const b = document.createElement('button'); b.type = 'button';
      const packaging=$('suite-agent-mode').value==='seo' && $('suite-production-id').value;
      b.textContent=packaging?'SEO für diese Produktion übernehmen':'Vorschlag ansehen & übernehmen';
      b.addEventListener('click',()=>{if(packaging)document.dispatchEvent(new CustomEvent('suite-seo-proposal',{detail:result.draft.youtube}));else reviewDraft(result.draft);});item.append(b);
    }
    if (result?.thumbnail_prompt) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ghost'; b.textContent = 'Motiv im Thumbnail Studio öffnen';
      b.addEventListener('click', () => { $('suite-thumbnail-prompt').value = result.thumbnail_prompt;document.dispatchEvent(new CustomEvent('suite-thumbnail-prompt',{detail:result.thumbnail_prompt})); location.hash = 'assets'; }); item.append(b);
    }
    if (result?.social_posts?.length) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ghost'; b.textContent = 'Social Posts öffnen';
      b.addEventListener('click', () => { showPosts(result.social_posts); location.hash = 'repurpose'; }); item.append(b);
    }
    $('suite-chat-log').append(item); item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function reviewDraft(draft) {
    let dialog = $('suite-draft-review'); if (dialog) dialog.remove();
    dialog = document.createElement('dialog'); dialog.id = 'suite-draft-review'; dialog.style.cssText = 'max-width:760px;width:90%;max-height:85vh;border:1px solid #dbe2ed;border-radius:14px;padding:25px;';
    const title = document.createElement('h2'); title.textContent = 'Produktionsvorschlag prüfen';
    const note = document.createElement('p'); note.textContent = 'Übernehmen ersetzt Titel, Sprechertext, Szenen und SEO des aktuellen Entwurfs. Bereits gespeicherte Produktionen bleiben erhalten.';
    const preview = document.createElement('pre'); preview.style.cssText = 'white-space:pre-wrap;max-height:50vh;overflow:auto;font:13px/1.7 sans-serif;';
    preview.textContent = draft.title + '\n\n' + draft.scenes.map((s,i) => (i+1) + '. [' + captureLabel(s) + '] ' + s.headline + '\n' + s.narration + (s.visual_directions ? '\nBild: ' + s.visual_directions : '')).join('\n\n') + '\n\nSEO\n' + draft.youtube.title + '\n' + draft.youtube.description;
    const originStage=location.hash.slice(1);
    const apply = document.createElement('button'); apply.textContent = 'In aktuellen Entwurf übernehmen';
    apply.addEventListener('click', () => {
      $('vs-title').value = draft.title; $('vs-script').value = draft.script;
      $('vs-scene-json').value = JSON.stringify(draft.scenes, null, 2); $('vs-youtube-json').value = JSON.stringify(draft.youtube, null, 2);
      syncScenes(); loadSeo(); changed(); dialog.close(); location.hash = ({ideas:'storyboard',storyboard:'editing',editing:'script'}[originStage] || 'script');
    });
    const cancel = document.createElement('button'); cancel.textContent = 'Zurück'; cancel.addEventListener('click', () => dialog.close()); dialog.append(title,note,preview,apply,cancel); document.body.append(dialog); dialog.showModal();
  }
  function showPosts(posts) {
    $('suite-social-posts').replaceChildren();
    for (const post of posts) { const article = document.createElement('article'); const h = document.createElement('h3'); h.textContent = post.platform; const p = document.createElement('p'); p.style.whiteSpace = 'pre-wrap'; p.textContent = post.text; const b = document.createElement('button'); b.type='button'; b.className='ghost'; b.textContent='Text kopieren'; b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(post.text); b.textContent='Kopiert'; } catch { b.textContent='Bitte Text markieren und kopieren'; } }); article.append(h,p,b); $('suite-social-posts').append(article); }
  }
  $('suite-new-chat').addEventListener('click', () => { if (sending || uploadingImages) return; conversationId = undefined; latest = undefined; chatAttachments=[]; drawAttachments(); $('suite-conversation').value = ''; $('suite-chat-log').replaceChildren(); });
  $('suite-conversation').addEventListener('change', async () => {
    if (sending || uploadingImages) return;
    conversationId = $('suite-conversation').value || undefined; $('suite-chat-log').replaceChildren();
    if (!conversationId) return;
    try { const data = await api('conversations/' + conversationId + '?project_id=' + projectId); for (const m of data.messages) appendMessage(m.role, m.text || m.result.reply, m.result, m.attachments || []); latest = data.messages.at(-1)?.result; if (latest?.social_posts) showPosts(latest.social_posts); }
    catch (e) { $('suite-agent-status').textContent = e.message; }
  });
  const presets = {
    review: 'Prüft bitte im Team aus Producer und unabhängiger Qualitätskontrolle meinen aktuellen Szenenplan. Welche echten Bildschirmaufnahmen sind erforderlich, welche Browserabläufe fehlen, und welche Aussagen sind ohne Bildmaterial noch nicht nachgewiesen? Führt nichts aus und verändert keine Szenen.',
    script: 'Erstelle aus meinem Thema ein vollständiges, etwa vierminütiges Tutorial mit Hook, Sprechertext, Szenenplan, Bildanweisungen und YouTube-Metadaten. Nutze die Projektsprache und erfinde keine Produktfunktionen.',
    edit: 'Prüfe mein vorhandenes Skript auf Einstieg, Tempo und Verständlichkeit. Straffe es und schlage eine bessere Szenenfolge vor. Erhalte bestätigte Demo-Aktionen.',
    seo: 'Optimiere das Packaging meines vorhandenen Videos: drei ehrliche Titel, Beschreibung, Keywords, drei Hashtags und Kapitel. Verändere den Sprechertext nicht.',
    thumbnail: 'Entwickle drei deutlich verschiedene Titelbild-Konzepte passend zu meinem Video und einen fertigen Bildprompt. Dunkelblau, Blau und Orange. Keine erfundenen Screenshots oder Funktionen.',
    social: 'Leite aus meinem Skript einen LinkedIn-Beitrag, einen kurzen WhatsApp-Kanalbeitrag und eine Idee für einen YouTube Short ab. Keine neuen unbelegten Behauptungen.'
  };
  document.querySelectorAll('[data-agent-preset]').forEach(b => b.addEventListener('click', () => { $('suite-agent-mode').value = b.dataset.agentPreset; $('suite-agent-mode').dispatchEvent(new Event('change')); $('suite-prompt').value = presets[b.dataset.agentPreset]; $('suite-prompt').focus(); }));
  function drawAttachments(){
    $('suite-chat-attachments').replaceChildren();
    for(const attachment of chatAttachments){
      const card=document.createElement('div'), img=document.createElement('img'), name=document.createElement('span'), remove=document.createElement('button');
      img.src=attachment.url;img.alt=attachment.name;img.className='suite-chat-image';name.textContent=attachment.name;
      remove.type='button';remove.className='ghost';remove.textContent='Entfernen';remove.setAttribute('aria-label','Bild entfernen: '+attachment.name);remove.disabled=sending || uploadingImages;
      remove.addEventListener('click',()=>{chatAttachments=chatAttachments.filter(x=>x.id!==attachment.id);drawAttachments();});
      card.append(img,name,remove);$('suite-chat-attachments').append(card);
    }
  }
  async function attachImages(files){
    if(sending || uploadingImages)return;
    if(!projectId){$('suite-agent-status').textContent='Zuerst ein Projekt auswählen.';return;}
    if(chatAttachments.length+files.length>3){$('suite-agent-status').textContent='Maximal drei Bilder pro Nachricht.';return;}
    uploadingImages=true;$('vs-project').disabled=true;$('suite-conversation').disabled=true;$('suite-send').disabled=true;$('suite-chat-images').disabled=true;drawAttachments();
    try{
      for(const file of files){
        if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Bitte PNG, JPG oder WebP auswählen.');
        if(file.size>10*1024*1024)throw Error('Originalbild ist zu groß (maximal 10 MB).');
        $('suite-agent-status').textContent='Bild vorbereiten und hochladen …';
        const objectUrl=URL.createObjectURL(file),img=new Image();
        try{
          img.src=objectUrl;await img.decode();
          const ratio=Math.min(1,2048/Math.max(img.naturalWidth,img.naturalHeight)),canvas=document.createElement('canvas');
          canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));
          const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
          const webp=canvas.toDataURL('image/webp',.88);
          const supported=webp.startsWith('data:image/webp;');
          const data=(supported?webp:canvas.toDataURL('image/jpeg',.88)).split(',')[1];
          if(data.length>2796204)throw Error('Bild bleibt nach Aufbereitung zu groß. Bitte kleiner zuschneiden.');
          chatAttachments.push(await api('chat-images',{project_id:projectId,name:(file.name || 'Screenshot').slice(0,160),mime_type:supported?'image/webp':'image/jpeg',data}));
        }finally{URL.revokeObjectURL(objectUrl);}
      }
      $('suite-agent-status').textContent=chatAttachments.length+' Bilder angehängt. Beim Absenden werden sie vom Agenten berücksichtigt.';
    }catch(e){$('suite-agent-status').textContent=e.message;}finally{uploadingImages=false;$('vs-project').disabled=false;$('suite-conversation').disabled=false;$('suite-send').disabled=false;$('suite-chat-images').disabled=false;$('suite-chat-images').value='';drawAttachments();}
  }
  $('suite-chat-images').addEventListener('change',event=>attachImages(Array.from(event.target.files || [])));
  $('suite-prompt').addEventListener('paste',event=>{
    const files=Array.from(event.clipboardData?.items || []).filter(x=>x.kind==='file' && x.type.startsWith('image/')).map(x=>x.getAsFile()).filter(Boolean);
    if(files.length){event.preventDefault();attachImages(files);}
  });
  $('suite-agent-form').addEventListener('keydown',event=>{
    if(event.key==='Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing){event.preventDefault();if(!sending && !uploadingImages)$('suite-agent-form').requestSubmit($('suite-send'));}
  });
  $('suite-agent-form').addEventListener('submit', async event => {
    event.preventDefault(); if (sending || uploadingImages) return;
    if (!projectId) { $('suite-agent-status').textContent = 'Bitte zuerst unter Einstellungen ein Projekt anlegen.'; return; }
    const text = $('suite-prompt').value.trim(); if (text.length < 2) return;
    sending = true; $('suite-chat-images').disabled=true; drawAttachments(); $('suite-send').disabled = true; $('vs-project').disabled = true; $('suite-conversation').disabled = true;
    $('suite-agent-status').textContent = 'Der Agent arbeitet an deiner Anfrage …';
    try {
      const data = snapshot();
      const result = await api('chat', { project_id: projectId, conversation_id: conversationId, message: text, image_ids:chatAttachments.map(x=>x.id), mode: $('suite-agent-mode').value, skill: $('suite-agent-skill').value || undefined, context: { title: data.title, topic: data.topic, script: data.script, format: data.format, ...(data.scene_json ? { scenes: JSON.parse(data.scene_json) } : {}), ...(data.youtube_json ? { youtube: JSON.parse(data.youtube_json) } : {}) } });
      appendMessage('user', text, undefined, result.attachments || chatAttachments); chatAttachments=[];drawAttachments(); appendMessage('assistant', result.reply, result); conversationId = result.conversation_id; latest = result;
      $('suite-prompt').value = ''; if (result.social_posts.length) showPosts(result.social_posts);
      $('suite-agent-status').textContent = 'Antwort gespeichert' + (result.usage?.total_tokens ? ' · ' + result.usage.total_tokens + ' Tokens' : '');
      await loadConversations();
    } catch (e) { $('suite-agent-status').textContent = e.message; }
    finally { sending = false; $('suite-chat-images').disabled=false;drawAttachments(); $('suite-send').disabled = false; $('vs-project').disabled = false; $('suite-conversation').disabled = false; }
  });
  // Komplettpaket: mehrere Skills nacheinander, der Server arbeitet im Hintergrund und wird abgefragt.
  const packageLabels = { pending: 'wartet', running: 'läuft …', done: 'fertig', failed: 'fehlgeschlagen' };
  function drawPackage(run) {
    const list = $('suite-package-steps'); list.hidden = false;
    list.replaceChildren(...run.steps.map(step => { const item = document.createElement('li'); item.dataset.state = step.status; const name = document.createElement('b'); name.textContent = step.name; const state = document.createElement('span'); state.textContent = packageLabels[step.status] || step.status; item.append(name, state); return item; }));
  }
  function packageBusy(busy) { sending = busy; $('suite-package-start').disabled = busy; $('suite-send').disabled = busy; $('vs-project').disabled = busy; $('suite-conversation').disabled = busy; }
  async function watchPackage(id, failures = 0) {
    let run;
    try { run = await api('packages/' + id + '?project_id=' + projectId); }
    catch (e) { if (failures >= 3) { packageBusy(false); $('suite-package-status').textContent = e.message; return; } setTimeout(() => watchPackage(id, failures + 1), 3000 * 2 ** failures); return; }
    drawPackage(run);
    if (run.status === 'running') { setTimeout(() => watchPackage(id), document.hidden ? 15000 : 2000); return; }
    packageBusy(false);
    $('suite-package-status').textContent = run.status === 'completed' ? 'Fertig' + (run.total_tokens ? ' · ' + run.total_tokens + ' Tokens' : '') + '. Prüfe die Ergebnisse im Chat und übernimm den Vorschlag.' : 'Abgebrochen: ' + (run.error || 'Schritt fehlgeschlagen.') + ' Bereits fertige Schritte stehen im Chat.';
    if (run.conversation_id) { await loadConversations(); $('suite-conversation').value = run.conversation_id; $('suite-conversation').dispatchEvent(new Event('change')); if (run.status === 'completed') $('suite-prompt').value = ''; }
  }
  $('suite-package-start').addEventListener('click', async () => {
    if (sending || uploadingImages) return;
    if (!projectId) { $('suite-package-status').textContent = 'Bitte zuerst ein Projekt anlegen.'; return; }
    const text = $('suite-prompt').value.trim();
    if (text.length < 2) { $('suite-package-status').textContent = 'Beschreibe zuerst unter „Deine Anfrage“, worum es im Video geht.'; $('suite-prompt').focus(); return; }
    packageBusy(true); $('suite-package-status').textContent = 'Komplettpaket läuft. Du kannst die Seite geöffnet lassen.';
    try {
      const data = snapshot();
      const run = await api('packages', { project_id: projectId, message: text, context: { title: data.title, topic: data.topic, script: data.script, format: data.format, ...(data.scene_json ? { scenes: JSON.parse(data.scene_json) } : {}), ...(data.youtube_json ? { youtube: JSON.parse(data.youtube_json) } : {}) } });
      drawPackage(run); setTimeout(() => watchPackage(run.id), 1500);
    } catch (e) { packageBusy(false); $('suite-package-status').textContent = e.message; }
  });
  function loadSeo() {
    try {
      const meta = JSON.parse($('vs-youtube-json').value || '{}');
      $('suite-seo-title').value = meta.title || $('vs-title').value;
      $('suite-seo-description').value = meta.description || '';
      $('suite-seo-keywords').value = (meta.keywords || []).join(', ');
      $('suite-seo-hashtags').value = (meta.hashtags || []).join(' ');
      $('suite-seo-chapters').value = (meta.chapters || []).map(c => Math.floor(c.start_seconds/60).toString().padStart(2,'0') + ':' + (c.start_seconds%60).toString().padStart(2,'0') + ' ' + c.title).join('\n');
      if (!$('suite-thumbnail-prompt').value && meta.thumbnail_concept) $('suite-thumbnail-prompt').value = meta.thumbnail_concept;
    } catch { $('suite-seo-status').textContent = 'Metadaten-JSON im Skriptbereich prüfen.'; }
  }
  $('suite-seo-save').addEventListener('click', () => {
    try {
      const meta = JSON.parse($('vs-youtube-json').value || '{}');
      const chapters = $('suite-seo-chapters').value.split('\n').filter(x => x.trim()).map(line => { const m = /^(\d{1,4}):([0-5]\d)\s+(.+)$/.exec(line.trim()); if (!m) throw Error('Kapitel im Format MM:SS Titel eingeben.'); return { start_seconds: Number(m[1])*60 + Number(m[2]), title: m[3] }; });
      if (chapters.some((c,i) => i === 0 ? c.start_seconds !== 0 : c.start_seconds <= chapters[i-1].start_seconds)) throw Error('Kapitel müssen bei 00:00 beginnen und aufsteigen.');
      $('vs-youtube-json').value = JSON.stringify({ ...meta, title: $('suite-seo-title').value, description: $('suite-seo-description').value, keywords: $('suite-seo-keywords').value.split(',').map(x=>x.trim()).filter(Boolean), hashtags: $('suite-seo-hashtags').value.split(/\s+/).filter(Boolean), chapters, thumbnail_concept: $('suite-thumbnail-prompt').value || meta.thumbnail_concept || 'Klares Hauptmotiv passend zum Video.', sources: meta.sources || [] },null,2);
      changed(); $('suite-seo-status').textContent = 'Texte im Arbeitsentwurf gespeichert.'; document.dispatchEvent(new CustomEvent('suite-save-package'));
    } catch (e) { $('suite-seo-status').textContent = e.message; }
  });
  let demoLoginProfiles=[];
  async function loadDemoLogins(selected='') {
    const response=await fetch('/api/video-studio/demo-logins',{credentials:'same-origin'}), data=await response.json();
    if(!response.ok) throw Error(data.message || 'Demo-Konten konnten nicht geladen werden.');
    demoLoginProfiles=data;
    const select=$('suite-demo-login-id'); select.replaceChildren(new Option('Neues Demo-Konto',''));
    for(const profile of data) select.append(new Option(profile.name,profile.id));
    select.value=selected;drawScenes();
  }
  $('suite-demo-login-id').addEventListener('change',()=>{
    const profile=demoLoginProfiles.find(x=>x.id===$('suite-demo-login-id').value);
    const mapping={'suite-demo-login-name':'name','suite-demo-login-url':'login_url','suite-demo-landing-url':'landing_url','suite-demo-login-user':'username','suite-demo-user-selector':'username_selector','suite-demo-password-selector':'password_selector','suite-demo-submit-selector':'submit_selector','suite-demo-ready-selector':'ready_selector'};
    const defaults={username_selector:"input[name='email']",password_selector:"input[name='password']",submit_selector:"form button",ready_selector:"body"};
    for(const [id,key] of Object.entries(mapping)) $(id).value=profile?.[key] || defaults[key] || '';
    $('suite-demo-login-password').value=''; $('suite-demo-test-data').checked=profile?.test_data_only===true;
    $('suite-demo-login-status').textContent=profile ? 'Profil-ID: '+profile.id+' · Passwort ist gespeichert.' : '';
  });
  $('suite-demo-login-form').addEventListener('submit', async event=>{
    event.preventDefault();const button=event.submitter;button.disabled=true;
    try {
      const payload={name:$('suite-demo-login-name').value,login_url:$('suite-demo-login-url').value,landing_url:$('suite-demo-landing-url').value,username:$('suite-demo-login-user').value,password:$('suite-demo-login-password').value,username_selector:$('suite-demo-user-selector').value,password_selector:$('suite-demo-password-selector').value,submit_selector:$('suite-demo-submit-selector').value,ready_selector:$('suite-demo-ready-selector').value,test_data_only:$('suite-demo-test-data').checked};
      if($('suite-demo-login-id').value) payload.id=$('suite-demo-login-id').value;
      const response=await fetch('/api/video-studio/demo-logins',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}), result=await response.json();
      if(!response.ok)throw Error(result.message || result.error || 'Speichern fehlgeschlagen.');
      $('suite-demo-login-password').value=''; await loadDemoLogins(result.id);
      $('suite-demo-login-status').textContent='Verschlüsselt gespeichert. Profil-ID: '+result.id+'. Jetzt Anmeldung testen und mit einer Demoszene verknüpfen.';
    } catch(e){$('suite-demo-login-status').textContent=e.message;} finally{button.disabled=false;}
  });
  $('suite-demo-test-login').addEventListener('click',async event=>{
    const button=event.currentTarget,id=$('suite-demo-login-id').value;
    if(!id){$('suite-demo-login-status').textContent='Demo-Konto zuerst speichern oder auswählen.';return;}
    button.disabled=true;$('suite-demo-login-status').textContent='Anmeldung ohne Bildschirmaufnahme prüfen …';
    try{
      const response=await fetch('/api/video-studio/demo-logins/'+encodeURIComponent(id)+'/test',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:'{}'}), result=await response.json();
      if(!response.ok)throw Error(result.message || result.error || 'Anmeldung fehlgeschlagen.');
      $('suite-demo-login-status').textContent=result.message;
    }catch(e){$('suite-demo-login-status').textContent=e.message;}finally{button.disabled=false;}
  });
  loadDemoLogins().catch(e=>{$('suite-demo-login-status').textContent=e.message;});
  $('suite-settings-form').addEventListener('submit', async event => {
    event.preventDefault(); const b = event.submitter; b.disabled = true;
    try { const result = await api('settings', { provider: $('suite-provider').value, openai_api_key: $('suite-api-key').value, nvidia_api_key: $('suite-nvidia-api-key').value, model: $('suite-model').value, image_model: $('suite-image-model').value }); $('suite-api-key').value = ''; $('suite-nvidia-api-key').value = ''; $('suite-settings-status').textContent = 'Verschlüsselt gespeichert. Die nächste Anfrage verwendet den gewählten Anbieter.'; setAiState(result); }
    catch (e) { $('suite-settings-status').textContent = e.message; } finally { b.disabled = false; }
  });
  function setProviderLabels() {
    const provider = $('suite-provider').value;
    const model = $('suite-model').value;
    if (provider === 'nvidia' && !model.includes('/')) $('suite-model').value = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
    if (provider === 'openai' && model.includes('/')) $('suite-model').value = 'gpt-4.1';
    $('suite-api-key').previousElementSibling.textContent = provider === 'nvidia' ? 'OpenAI API-Schlüssel · Titelbilder und Sichtprüfung' : 'OpenAI API-Schlüssel · Agent, Titelbilder und Sichtprüfung';
    $('suite-test-connection').textContent = provider === 'nvidia' ? 'NVIDIA-Verbindung testen' : 'OpenAI-Verbindung testen';
    $('suite-settings-form').querySelector('button[type="submit"]').textContent = provider === 'nvidia' ? 'NVIDIA-Einstellungen speichern' : 'OpenAI-Einstellungen speichern';
    $('suite-load-models').textContent = provider === 'nvidia' ? 'NVIDIA-Modelle laden' : 'OpenAI-Modelle laden';
  }
  $('suite-provider').addEventListener('change', setProviderLabels);
  function setAiState(data) {
    $('suite-provider').value = data.provider || 'openai';
    $('suite-model').value = data.model;
    $('suite-image-model').value = data.image_model;
    setProviderLabels();
    const name = data.provider === 'nvidia' ? 'NVIDIA Playground' : 'OpenAI';
    $('suite-ai-state').textContent = data.configured ? name + ' eingerichtet · ' + data.model : name + ' noch nicht verbunden';
    if (data.provider === 'nvidia' && !data.openai_image_configured) $('suite-ai-state').textContent += ' · OpenAI-Schlüssel für Titelbilder und Sichtprüfung fehlt';
  }
  api('settings').then(setAiState).catch(e => { $('suite-ai-state').textContent = e.message; });
  $('suite-test-connection').addEventListener('click', async event => {
    const button = event.currentTarget; button.disabled = true;
    $('suite-settings-status').textContent = 'Teste gespeichertes Modell und Agent-Ausgabeformat …';
    try {
      const result = await api('test-connection', {});
      $('suite-settings-status').textContent = result.message;
      $('suite-diagnostics').hidden = !result.diagnostic;
      $('suite-diagnostics').textContent = result.diagnostic ? JSON.stringify(result.diagnostic, null, 2) : '';
      $('suite-ai-state').textContent = result.ok ? 'Verbindung geprüft · ' + result.model : ($('suite-provider').value === 'nvidia' ? 'NVIDIA-Test fehlgeschlagen · ' : 'OpenAI-Test fehlgeschlagen · ') + result.model;
    } catch(e) { $('suite-settings-status').textContent = e.message; } finally { button.disabled = false; }
  });
  $('suite-test-audio').addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;$('suite-settings-status').textContent='Prüfe OpenAI-Sprachausgabe über den Browser Runner …';
    try{const response=await fetch('/api/video-studio/openai-audio-test',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:'{}'}),result=await response.json();if(!response.ok)throw Error(result.message || result.error || 'Audio-Test fehlgeschlagen.');$('suite-settings-status').textContent=result.message;}
    catch(e){$('suite-settings-status').textContent=e.message;}finally{button.disabled=false;}
  });
  $('suite-load-models').addEventListener('click', async event => {
    const button = event.currentTarget; button.disabled = true;
    try {
      const result = await api('models'); $('suite-model-options').replaceChildren();
      for (const model of result.models) { const option = document.createElement('option'); option.value = model; $('suite-model-options').append(option); }
      $('suite-settings-status').textContent = result.models.length + ' Modelle geladen. Die Auswahl bleibt unverändert. Mit dem Verbindungstest prüfst du die Anfrage mit dem gewählten Modell.';
    } catch(e) { $('suite-settings-status').textContent = e.message; } finally { button.disabled = false; }
  });
  let guidelineState=null,guidelinesDirty=false,guidelineRequest=0;
  async function loadGuidelines(){
    const ticket=++guidelineRequest,scope=$('suite-guidelines-scope').value;
    const selected=scope==='project'?projectId:null;
    if(scope==='project' && !selected){$('suite-guidelines-source').textContent='Bitte zuerst ein Videoprojekt auswählen.';$('suite-guidelines-save').disabled=true;return;}
    try{
      const p=await api('production-guidelines'+(selected?'?project_id='+encodeURIComponent(selected):''));
      if(ticket!==guidelineRequest)return;
      guidelineState=p;guidelinesDirty=false;$('suite-guidelines-text').value=p.guidelines.join('\n');
      $('suite-guidelines-source').textContent=p.project_id?('Projekt: '+($('vs-project').selectedOptions[0]?.textContent || p.project_id)+' · '+(p.inherited?'übernimmt die globale Grundlage':'eigene Projektregeln')):'Globale Grundlage für Projekte ohne eigene Regeln.';
      $('suite-guidelines-inherit').disabled=!p.project_id || p.inherited;$('suite-guidelines-save').disabled=false;
    }catch(e){$('suite-guidelines-source').textContent=e.message;$('suite-guidelines-save').disabled=true;}
  }
  $('suite-guidelines-text').addEventListener('input',()=>{guidelinesDirty=true;});
  $('suite-guidelines-scope').addEventListener('change',()=>{
    if(guidelinesDirty && !window.confirm('Ungespeicherte Regeln verwerfen und Bereich wechseln?')){$('suite-guidelines-scope').value=guidelineState?.project_id?'project':'global';return;}
    loadGuidelines();
  });
  async function saveGuidelines(inherit=false){
    const p=guidelineState;if(!p)throw Error('Regeln zuerst laden.');
    const currentScope=$('suite-guidelines-scope').value==='project'?projectId:null;
    if(currentScope!==p.project_id)throw Error('Projekt wurde gewechselt. Regeln neu laden.');
    if(inherit && !window.confirm('Eigene Projektregeln durch die globale Grundlage ersetzen?'))return;
    const input={...(p.project_id?{project_id:p.project_id}:{}),expected_revision:p.revision,expected_global_revision:p.global_revision,inherit,...(inherit?{}:{guidelines:$('suite-guidelines-text').value.split('\n').map(x=>x.trim()).filter(Boolean)})};
    await api('production-guidelines',input);guidelinesDirty=false;await loadGuidelines();$('suite-guidelines-status').textContent='Gespeichert. MCP und Videoassistent verwenden ab jetzt dieselben wirksamen Projektregeln.';
  }
  for(const [id,inherit] of [['suite-guidelines-save',false],['suite-guidelines-inherit',true]])$(id).addEventListener('click',async event=>{const b=event.currentTarget;b.disabled=true;try{await saveGuidelines(inherit);}catch(e){$('suite-guidelines-status').textContent=e.message;}finally{b.disabled=false;}});
  function showKnowledge(data) {
    const plugins = data.plugins || [];
    $('suite-knowledge-json').value = JSON.stringify({plugins}, null, 2);
    $('suite-knowledge-count').textContent = plugins.length + ' Plugins im Agent-Kontext';
    $('suite-knowledge-list').replaceChildren();
    for(const plugin of plugins) {
      const item = document.createElement('article'), title = document.createElement('h3'), text = document.createElement('p'), source = document.createElement('small');
      title.textContent = plugin.name + (plugin.version ? ' · ' + plugin.version : ''); text.textContent = plugin.summary;
      source.textContent = ({published:'Veröffentlicht',internal:'Intern',demo:'Demo',unknown:'Verfügbarkeit ungeprüft'}[plugin.availability] || 'Ungeprüft') + ' · Stand ' + plugin.verified_at + ' · ' + plugin.source;
      item.append(title,text,source); $('suite-knowledge-list').append(item);
    }
  }
  api('knowledge').then(showKnowledge).catch(e => { $('suite-knowledge-count').textContent = e.message; });
  $('suite-knowledge-form').addEventListener('submit', async event => {
    event.preventDefault(); const button = event.submitter; button.disabled = true;
    try {
      let data; try { data = JSON.parse($('suite-knowledge-json').value); } catch { throw Error('Bitte gültiges JSON eingeben.'); }
      const result = await api('knowledge',data); showKnowledge(await api('knowledge'));
      $('suite-knowledge-status').textContent = result.count + ' Plugins gespeichert. Der Agent verwendet sie ab der nächsten Anfrage.';
    } catch(e) { $('suite-knowledge-status').textContent = e.message; } finally { button.disabled = false; }
  });

  async function previewAsset(url,expectedProject=projectId) {
    const img = new Image(); img.src = url; await img.decode();
    if(projectId!==expectedProject)throw Error('Projekt wurde gewechselt. Titelbild bitte im ursprünglichen Projekt auswählen.');
    const canvas = $('suite-thumbnail-canvas'), ctx = canvas.getContext('2d');
    const width=Math.min(img.width,img.height*16/9),height=width*9/16;
    ctx.drawImage(img, (img.width-width)/2, (img.height-height)/2, width, height, 0, 0, 1280, 720); canvas.hidden = false;
    $('suite-thumbnail-download').href = canvas.toDataURL('image/jpeg', .9); $('suite-thumbnail-download').hidden = false;
    document.dispatchEvent(new CustomEvent('suite-thumbnail-selected',{detail:canvas.toDataURL('image/jpeg',.9).split(',')[1]}));
  }
  async function loadAssets() {
    const items = await api('assets?project_id=' + projectId);
    $('suite-thumbnail-gallery').replaceChildren();
    for (const item of items) {
      const box = document.createElement('div'); const img = document.createElement('img'); img.src = item.url; img.alt = 'Gespeichertes Titelbild'; img.loading = 'lazy';
      const link = document.createElement('button'); link.type='button';link.className='ghost';link.textContent='Als Titelbild auswählen';link.addEventListener('click',()=>previewAsset(item.url).catch(e=>{$('suite-thumbnail-status').textContent=e.message;}));
      box.append(img,link); $('suite-thumbnail-gallery').append(box);
    }
  }
  $('suite-thumbnail-generate').addEventListener('click', async () => {
    const expectedProject=projectId;
    const b = $('suite-thumbnail-generate'); b.disabled = true; $('suite-thumbnail-status').textContent = 'Titelbild wird generiert. Das kann einige Minuten dauern …';
    try {
      if (!projectId) throw Error('Bitte zuerst ein Projekt auswählen.');
      const result = await api('thumbnails', { project_id: projectId, prompt: $('suite-thumbnail-prompt').value });
      await previewAsset(result.url,expectedProject); await loadAssets();
      $('suite-thumbnail-status').textContent = 'Titelbild erstellt. Prüfe Motiv und Text in der 16:9-Vorschau. Das Motiv ist online gespeichert.';
    } catch (e) { $('suite-thumbnail-status').textContent = e.message; } finally { b.disabled = false; }
  });
  async function metrics() {
    try { const [projects,jobs] = await Promise.all([fetch('/api/video-studio/projects').then(r=>r.json()),fetch('/api/video-studio/jobs').then(r=>r.json())]); $('suite-project-count').textContent=projects.length; $('suite-running-count').textContent=jobs.filter(j=>['queued','running'].includes(j.status)).length; $('suite-done-count').textContent=jobs.filter(j=>j.status==='done').length; }
    catch { /* The production panel provides actionable load errors. */ }
  }
  document.addEventListener('suite-open-production', async event => {
    const job = event.detail;
    if (dirty && !window.confirm('Den aktuellen Arbeitsentwurf durch diese Produktion ersetzen?')) return;
    if (job.project_id !== projectId) { $('vs-project').value = job.project_id; await selectProject(); if (job.project_id !== projectId) return; }
    document.dispatchEvent(new CustomEvent('suite-production-selected',{detail:job}));
    fillDraft({ title:job.title, topic:job.topic, script:job.script, scene_json:JSON.stringify(job.scenes || []), youtube_json:JSON.stringify(job.youtube || {}), format:job.format,intro_id:job.render_settings?.intro?.id }); changed(); location.hash=event.detail.workflowTarget || 'script';
  });
  metrics(); $('vs-refresh').addEventListener('click', metrics);
  // A successful production save switches directly to the production queue.
  new MutationObserver(() => { if ($('vs-message').textContent.startsWith('Videoentwurf gespeichert')) location.hash='production'; }).observe($('vs-message'),{ childList:true });
})();

// Guided publishing: keep one production in context from packaging to upload.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const stages=[['ideas','Strategie & Ideen','Finde Thema, Zielgruppe und Nutzen.','strategy'],['storyboard','Skript & Storyboard','Entwickle Sprechertext und passende Bilder für jede Szene.','script'],['editing','Schnitt & Dramaturgie','Prüfe Einstieg, Rhythmus, Übergänge und den roten Faden.','edit'],['script','Skript & Szenen','Lege fest, was aufgenommen wird, und teste deine Bildschirmaufnahmen.'],['production','Full-HD-Produktion','Speichere deinen Szenenplan und rendere das Video.'],['review','Vorschau','Sieh dir das gerenderte Video an und prüfe es vollständig.'],['assets','SEO & Titelbild','Bereite die fertige Produktion für deinen Kanal vor.'],['publish','YouTube-Upload','Übertrage dein geprüftes Video zuerst privat auf deinen Kanal.'],['repurpose','Shorts & Social Media','Entwickle aus deinem Video weitere Inhalte.']];
  let job=null, publication=null, thumbnail=null, packageDirty=false, pending=null, reviewed=null, requestNo=0, packageVersion=0, project='', saveChain=Promise.resolve();
  const endpoint=id=>'/api/video-studio/jobs/'+encodeURIComponent(id)+'/publication';
  const api=async(path,data)=>{
    const r=await fetch(path,{method:data===undefined?'GET':'POST',credentials:'same-origin',headers:data===undefined?{}:{'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
    const result=await r.json().catch(()=>({}));if(!r.ok)throw Error(result.message || result.error || 'Die Anfrage konnte nicht abgeschlossen werden.');return result;
  };
  const signature=p=>JSON.stringify({id:p?.job_id,youtube:p?.youtube,thumbnail:p?.thumbnail_url,resolution:p?.resolution,media_source:p?.media_source});
  const stage=()=>location.hash.slice(1) || 'overview';
  const status=message=>{$('suite-package-state').textContent=message;};
  function invalidate(){pending=null;reviewed=null;$('suite-upload-confirm').hidden=true;}
  function metadata(){
    const base=publication?.youtube || JSON.parse($('vs-youtube-json').value || '{}');
    const chapters=$('suite-seo-chapters').value.split('\n').filter(x=>x.trim()).map(line=>{const m=/^(\d{1,4}):([0-5]\d)\s+(.+)$/.exec(line.trim());if(!m)throw Error('Kapitel bitte als MM:SS Titel eingeben.');return {start_seconds:Number(m[1])*60+Number(m[2]),title:m[3]};});
    return {...base,title:$('suite-seo-title').value.trim(),description:$('suite-seo-description').value.trim(),keywords:$('suite-seo-keywords').value.split(',').map(x=>x.trim()).filter(Boolean),hashtags:$('suite-seo-hashtags').value.split(/\s+/).filter(Boolean),chapters,thumbnail_concept:$('suite-thumbnail-prompt').value || base.thumbnail_concept || 'Titelbild passend zum Video.',sources:base.sources || []};
  }
  function fillMetadata(p,keepImage=false){
    const m=p.youtube || {};$('vs-youtube-json').value=JSON.stringify(m,null,2);
    $('suite-seo-title').value=m.title || job?.title || '';$('suite-seo-description').value=m.description || '';
    $('suite-seo-keywords').value=(m.keywords || []).join(', ');$('suite-seo-hashtags').value=(m.hashtags || []).join(' ');
    $('suite-seo-chapters').value=(m.chapters || []).map(c=>Math.floor(c.start_seconds/60)+':'+String(c.start_seconds%60).padStart(2,'0')+' '+c.title).join('\n');
    $('suite-thumbnail-prompt').value=m.thumbnail_concept || '';
    if(keepImage)return;
    const canvas=$('suite-thumbnail-canvas');canvas.hidden=true;$('suite-thumbnail-download').hidden=true;
    if(p.thumbnail_url){const img=new Image();img.onload=()=>{if(publication?.thumbnail_url!==p.thumbnail_url)return;canvas.getContext('2d').drawImage(img,0,0,1280,720);canvas.hidden=false;};img.src=p.thumbnail_url;}
  }
  function savePackage(){
    if(!job || job.status!=='done')return Promise.reject(Error('Bitte eine fertig gerenderte Produktion auswählen.'));
    const id=job.id,version=packageVersion,input={youtube:metadata(),...(thumbnail?{thumbnail}:{})};
    status('Veröffentlichungspaket wird gespeichert …');
    saveChain=saveChain.catch(()=>{}).then(()=>api(endpoint(id),input)).then(p=>{if(job?.id===id){publication=p;if(version===packageVersion){packageDirty=false;thumbnail=null;status('Texte und Titelbild für diese Produktion gespeichert.');}else status('Gespeichert. Neuere Änderungen sind noch offen.');}return p;});
    return saveChain;
  }
  async function selectProduction(id){
    if(packageDirty && job?.id!==id && !window.confirm('Ungespeicherte Texte oder das Titelbild verwerfen und die andere Produktion öffnen?'))return;
    const ticket=++requestNo;invalidate();
    const data=await api('/api/video-studio/jobs/'+encodeURIComponent(id));
    const p=await api(endpoint(id));
    if(ticket!==requestNo || data.project_id!==$('vs-project').value)return;
    job=data;publication=p;thumbnail=null;packageDirty=false;$('suite-production-id').value=id;$('suite-finished-production').value=id;
    sessionStorage.setItem('siteops-video-production:'+data.project_id,id);fillMetadata(p);status('Aktuelle Produktion: '+data.title);drawReview();
  }
  async function loadProductions(){
    const pid=$('vs-project').value;if(!pid)return;
    const rows=await api('/api/video-studio/jobs?project_id='+encodeURIComponent(pid));
    if(pid!==$('vs-project').value)return;
    const selector=$('suite-finished-production');selector.replaceChildren(new Option('Fertige Produktion auswählen',''));
    for(const row of rows.filter(x=>x.status==='done'))selector.append(new Option(row.title,row.id));
    const wanted=(job?.project_id===pid?job.id:null) || sessionStorage.getItem('siteops-video-production:'+pid);
    if(rows.some(x=>x.id===wanted && x.status==='done')){selector.value=wanted;if(job?.id!==wanted || !publication)await selectProduction(wanted);}
  }
  function drawReview(){
    const p=publication,ready=Boolean(job && p);$('suite-review-empty').hidden=ready;$('suite-review-content').hidden=!ready;
    if(!ready)return;
    const source='/api/video-suite/preview/'+encodeURIComponent(job.id)+'?version='+encodeURIComponent(p.final_video?.id || 'runner'),video=$('suite-review-video');if(video.getAttribute('src')!==source)video.src=source;
    $('suite-final-state').textContent=p.final_video?'Gespeicherte Endfassung: '+p.final_video.filename+' · '+Number(p.final_video.duration_seconds).toFixed(1)+' Sekunden':'Quelle: ursprüngliche Runner-Aufnahme';
    $('suite-final-original').hidden=!p.final_video || Boolean(job.result?.imported);$('suite-final-original').href='/api/video-studio/jobs/'+encodeURIComponent(job.id)+'/file?kind=original';
    $('suite-review-title').textContent=p.youtube?.title || 'Titel fehlt';$('suite-review-description').textContent=p.description || 'Beschreibung fehlt';
    $('suite-review-keywords').textContent=(p.youtube?.keywords || []).join(', ') || 'Keine Keywords hinterlegt';
    $('suite-review-format').textContent=(job.render_settings?.language==='de'?'Deutsch':'Englisch')+' · '+(job.format==='portrait'?'9:16 Hochformat':'16:9 YouTube');
    $('suite-review-script').textContent=job.script || '';
    $('suite-review-intro').textContent=p.intro?'Vorangestelltes Intro: '+(job.render_settings?.intro?.name || 'Intro-Clip')+' · '+Number(p.intro.duration || 0).toFixed(1)+' Sekunden mit Originalton. Kapitelzeiten einschließlich Intro prüfen.':'Kein Intro in dieser Produktion.';
    const ending=job.scenes?.at(-1)?.outro;
    $('suite-review-outro').textContent=ending?'Outro: '+ending.duration_seconds+' Sekunden · '+(ending.channel || 'Kanal')+(ending.website?' · '+ending.website:'')+(p.outro?' · Ab '+Math.floor(p.outro.start_seconds/60)+':'+String(Math.floor(p.outro.start_seconds%60)).padStart(2,'0'):'')+'. Nach dem Upload Video- und Abo-Elemente in YouTube Studio verknüpfen.':'Kein Outro in dieser Produktion.';
    $('suite-review-sources').replaceChildren();for(const s of p.youtube?.sources || []){const line=document.createElement('p');line.textContent=s.url+' — '+s.note;$('suite-review-sources').append(line);}
    const hd=p.resolution && Math.min(p.resolution.width,p.resolution.height)>=1080;
    $('suite-review-resolution').textContent=p.resolution?p.resolution.width+' × '+p.resolution.height+(Math.min(p.resolution.width,p.resolution.height)>=2160?' · 4K UHD':hd?' · Full HD':' · Auflösung prüfen'):'Auflösung nicht bestätigt';
    const captures=p.captures || [];$('suite-review-captures').textContent=captures.length?captures.map(c=>'Szene '+c.scene+': '+({recording:'Bildschirmaufnahme',screenshot:'Browser-Standbild',text:'Texttafel'}[c.mode] || c.mode)).join(' · '):'Für diese ältere Produktion liegt kein Aufnahmeprotokoll vor. Prüfe das Video vollständig.';
    const av=job.result?.quality,sceneChecks=av?.audiovisual_scene_reports || job.result?.av_scenes || [];
    const blocked=sceneChecks.filter(scene=>scene.status==='blocked');
    const cautions=sceneChecks.filter(scene=>scene.status==='needs_review');
    const issueDetails=cautions.map(scene=>'Szene '+scene.scene+': '+(scene.warnings || []).join(', ')+(Number.isFinite(scene.audio_alignment?.offset_ms)?' (gemessener Audioversatz '+scene.audio_alignment.offset_ms+' ms)':'')).join(' · ');
    $('suite-review-av-quality').textContent=!av?'Keine audiovisuelle Qualitätsmessung vorhanden (ältere Produktion). Das gesamte Video persönlich kontrollieren.':blocked.length?'Audiovisuelle Prüfung blockiert: '+blocked.map(scene=>'Szene '+scene.scene+': '+scene.blockers.join(', ')).join(' · '):sceneChecks.length?'Geprüfte Szenen: '+sceneChecks.length+'. '+(cautions.length?cautions.length+' benötigen Sichtkontrolle. '+issueDetails+'. ':'')+'Automatische Messwerte ersetzen keine persönliche Inhaltskontrolle.':'Technische Dateiprüfung vorhanden; keine audiovisuelle Szenenmessung.';
    const visual=job.result?.visual_review,visualList=$('suite-visual-findings');
    visualList.replaceChildren();
    if(visual){
      const heading=document.createElement('strong');heading.textContent='KI-Bildprüfung vom '+new Date(visual.reviewed_at).toLocaleString('de-DE')+': '+visual.summary;visualList.append(heading);
      for(const finding of visual.findings){
        const line=document.createElement('p');
        line.textContent='Szene '+finding.scene+' · '+({matches:'Kein sichtbarer Widerspruch',mismatch:'Abweichung erkannt',uncertain:'Nicht eindeutig'}[finding.verdict]||finding.verdict)+': '+finding.visible_observation+' · '+finding.reason+(finding.suggested_fix?' · Vorschlag: '+finding.suggested_fix:'');
        visualList.append(line);
      }
      const reminder=document.createElement('p');reminder.textContent='Nur Einzelbilder durch KI geprüft. Finale persönliche Video- und Tonkontrolle bleibt erforderlich.';visualList.append(reminder);
    }
    $('suite-visual-review').disabled=!$('suite-visual-consent').checked;
    $('suite-review-thumbnail').hidden=!p.has_thumbnail;if(p.thumbnail_url)$('suite-review-thumbnail').src=p.thumbnail_url;
    $('suite-review-thumbnail-note').textContent=p.has_thumbnail?'Dieses Bild wird beim Upload übernommen.':'Titelbild fehlt. Wähle unter SEO & Titelbild ein Motiv aus.';
    const checks=[[job.result?.imported?'Video importiert':'Video fertig gerendert',job.status==='done'],['Full HD bestätigt',hd],['Titel und Beschreibung vorhanden',Boolean(p.youtube?.title && p.youtube?.description)],['Titelbild ausgewählt',p.has_thumbnail]];
    $('suite-review-checks').replaceChildren();for(const [label,ok] of checks){const li=document.createElement('li');li.textContent=(ok?'✓ ':'Noch offen: ')+label;$('suite-review-checks').append(li);}
    $('suite-review-continue').disabled=!checks.every(x=>x[1]);$('suite-review-note').textContent=checks.every(x=>x[1])?'Alles vollständig. Prüfe nun Inhalt, Schnitt und Texte.':'Ergänze die offenen Punkte, bevor du weitergehst.';
    const short=$('suite-short-preview');short.hidden=!job.result?.files?.includes('short');if(!short.hidden){short.src='/api/video-studio/jobs/'+job.id+'/file?kind=short';$('suite-short-download').href=short.src;$('suite-short-download').hidden=false;$('suite-short-upload').href='/youtube#upload?job='+job.id+'&kind=short';$('suite-short-upload').hidden=false;}
  }
  $('suite-visual-consent').addEventListener('change',()=>{
    $('suite-visual-review').disabled=!$('suite-visual-consent').checked || !job;
  });
  $('suite-visual-review').addEventListener('click',async()=>{
    const button=$('suite-visual-review');
    if(!job || job.status!=='done' || !$('suite-visual-consent').checked)return;
    const recording=job.scenes.map((scene,index)=>({index:index+1,scene}))
      .filter(item=>item.scene.capture_mode==='recording' || (!item.scene.capture_mode && item.scene.demoSteps?.length))
      .map(item=>item.index);
    const answer=window.prompt('Welche Szenen mit echten Videoframes prüfen? Bis zu drei Nummern, durch Komma getrennt.',(recording.length?recording:[1]).slice(0,3).join(','));
    if(answer===null)return;
    const selected=answer.split(',').map(s=>Number(s.trim()));
    if(!selected.length || selected.length>3 || selected.some(n=>!Number.isSafeInteger(n)||n<1||n>job.scenes.length) || new Set(selected).size!==selected.length){
      $('suite-visual-status').textContent='Bitte 1–3 unterschiedliche Szenennummern dieser Produktion angeben.';
      return;
    }
    const original=job.id;button.disabled=true;
    $('suite-visual-status').textContent='Echte Standbilder werden gelesen und mit OpenAI geprüft …';
    try{
      const review=await api('/api/video-suite/visual-review',{
        project_id:job.project_id,job_id:original,scene_numbers:selected,approved_to_send_frames:true
      });
      if(job?.id===original){
        job=await api('/api/video-studio/jobs/'+encodeURIComponent(original));
        drawReview();
        $('suite-visual-status').textContent='KI-Prüfung gespeichert: '+review.findings.length+' Szenen. Bitte Befunde und gesamte Videovorschau selbst überprüfen.';
      }
    }catch(e){
      $('suite-visual-status').textContent='KI-Bildprüfung fehlgeschlagen: '+e.message;
    }finally{
      button.disabled=!$('suite-visual-consent').checked;
    }
  });
  async function navigate(){
    const id=stage(),index=stages.findIndex(x=>x[0]===id),current=stages[index];
    document.querySelectorAll('[data-journey]').forEach(link=>{if(link.dataset.journey===id)link.setAttribute('aria-current','step');else link.removeAttribute('aria-current');});
    const phases=[...document.querySelectorAll('.suite-phase')],phaseIndex=phases.findIndex(phase=>phase.querySelector('[data-journey="'+id+'"]'));
    phases.forEach((phase,i)=>{phase.classList.toggle('is-current',i===phaseIndex);phase.classList.toggle('is-before',phaseIndex>=0&&i<phaseIndex);});
    phases[phaseIndex]?.scrollIntoView({block:'nearest',inline:'nearest'});
    $('suite-stage-kicker').textContent=phaseIndex>=0?'Phase '+(phaseIndex+1)+' von '+phases.length+' · '+phases[phaseIndex].querySelector('.suite-phase-name').lastChild.textContent:'Dein Studio';
    $('suite-stage-title').textContent=current?.[1] || 'Ein Video, ein durchgängiger Ablauf.';$('suite-stage-help').textContent=current?.[2] || 'Beginne mit einer Idee oder setze eine Produktion fort.';
    const next=stages[Math.min(index+1,stages.length-1)] || stages[0],link=$('suite-stage-next');link.href='#'+next[0];link.dataset.suiteGo=next[0];link.textContent='Weiter: '+next[1]+' →';link.hidden=['assets','review','publish','repurpose'].includes(id);
    $('suite-production-context').hidden=!['assets','review','publish','repurpose'].includes(id);
    if(current?.[3]){$('suite-agent-mode').value=current[3];$('suite-agent-mode').dispatchEvent(new Event('change'));$('suite-agent-heading').textContent=current[1];}
    try{
      if(['assets','review','publish','repurpose'].includes(id))await loadProductions();
      if(id==='review'){if(packageDirty)await savePackage();if(job){publication=await api(endpoint(job.id));drawReview();}}
      if(id==='assets' && publication && !packageDirty)fillMetadata(publication);
      if(id==='publish'){
        if(!publication || reviewed!==signature(publication)){$('suite-upload-prepare').disabled=true;const hint=$('suite-upload-status');hint.textContent='Bitte zuerst die Gesamtvorschau prüfen. ';const go=document.createElement('a');go.href='#review';go.dataset.suiteGo='review';go.textContent='Zur Gesamtvorschau →';hint.append(go);}
        else{$('suite-upload-prepare').disabled=false;$('suite-upload-status').textContent='Geprüftes Paket: '+publication.youtube.title;}
        await channels();await uploads();
      }
      if(id==='repurpose')drawReview();
    }catch(e){status(e.message);}
  }
  $('suite-finished-production').addEventListener('change',event=>{if(event.target.value)selectProduction(event.target.value).catch(e=>status(e.message));});
  document.addEventListener('suite-production-selected',event=>{const data=event.detail;$('suite-production-id').value=data.id;sessionStorage.setItem('siteops-video-production:'+data.project_id,data.id);if(data.status==='done')selectProduction(data.id).catch(e=>status(e.message));});
  document.addEventListener('suite-thumbnail-selected',event=>{thumbnail=event.detail;packageDirty=true;packageVersion++;invalidate();status('Titelbild ausgewählt. Mit „Gesamtvorschau öffnen“ für diese Produktion speichern.');});
  document.addEventListener('suite-save-package',()=>{if(job?.status==='done')savePackage().then(()=>$('suite-seo-status').textContent='Texte an der fertigen Produktion gespeichert. Kein erneutes Rendern erforderlich.').catch(e=>$('suite-seo-status').textContent=e.message);});
  ['suite-seo-title','suite-seo-description','suite-seo-keywords','suite-seo-hashtags','suite-seo-chapters','suite-thumbnail-prompt'].forEach(id=>$(id).addEventListener('input',()=>{packageDirty=true;packageVersion++;invalidate();}));
  const importsUrl='/api/video-studio/imports/';
  const digestPart=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
  const encodePart=blob=>new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=()=>reject(Error('Videodatei konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
  async function transfer(file,title,target,note){
    const project=$('vs-project').value;
    if(!project || !file || !/\.mp4$/i.test(file.name) || !file.size || file.size>5000000000)throw Error('Bitte Projekt und MP4 mit maximal 5 GB auswählen.');
    const key='siteops-import:'+JSON.stringify([project,target,file.name,file.size,file.lastModified]);
    let id=localStorage.getItem(key), stopped=false;
    const progress=document.createElement('progress'),stop=document.createElement('button');
    progress.max=file.size; progress.value=0;progress.setAttribute('aria-label','Übertragene Videodaten');
    stop.type='button';stop.textContent='Pausieren';stop.onclick=()=>{stopped=true;stop.disabled=true;};
    note.after(progress,stop);
    note.textContent='Import wird vorbereitet …';
    try{
      let state;
      if(id){
        const res=await fetch(importsUrl+'status?import_id='+encodeURIComponent(id),{credentials:'same-origin',cache:'no-store'});
        if(res.status===404){localStorage.removeItem(key);id=null;}
        else if(!res.ok)throw Error('Importstatus nicht abrufbar. Erneut versuchen.');
        else state=await res.json();
      }
      if(!id){
        state=await api(importsUrl+'begin',{project_id:project,job_id:target||undefined,title,filename:file.name,byte_size:file.size});
        id=state.import_id;localStorage.setItem(key,id);
      }
      if(state.byte_size!==file.size || !state.part_size || (state.project_id && (state.project_id!==project || state.target_id!==(target||null))))throw Error('Import gehört zu einer anderen Produktion.');
      const size=state.part_size,received=state.received;
      progress.value=received;
      for(let offset=0;offset<file.size;offset+=size){
        if(stopped)throw Error('Pausiert. Zum Fortsetzen dieselbe Datei auswählen und erneut importieren.');
        const part=file.slice(offset,offset+size);
        note.textContent=(offset<received?'Prüfe bisherige Teile':'Übertrage Video')+' · '+Math.floor(100*offset/file.size)+' %';
        const sha256=await digestPart(part);
        if(offset<received){
          if(state.hashes[offset/size]!==sha256)throw Error('Die gewählte Datei weicht vom bisherigen Import ab.');
          continue;
        }
        const data_base64=await encodePart(part);
        let result;
        for(let attempt=0;;attempt++){
          const response=await fetch(importsUrl+'append',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({import_id:id,offset,sha256,data_base64})});
          if(response.status===429 && attempt<2){
            const delay=Math.max(1,Math.min(65,Number(response.headers.get('retry-after'))||60));
            note.textContent='Kurze Pause. Die Übertragung geht in '+delay+' Sekunden weiter.';
            await new Promise(resolve=>setTimeout(resolve,delay*1000));
            if(stopped)throw Error('Pausiert.');
            continue;
          }
          result=await response.json();
          if(!response.ok)throw Error(result.message || result.error || 'Übertragung fehlgeschlagen.');
          break;
        }
        if(result.received!==offset+part.size)throw Error('Importstatus hat sich geändert. Bitte erneut fortsetzen.');
        progress.value=result.received;
      }
      stop.disabled=true;note.textContent='Prüfe MP4, Bildgröße und Tonspur …';
      const done=await api(importsUrl+'complete',{import_id:id});
      localStorage.removeItem(key);
      return done.job_id;
    }catch(error){
      if(id && localStorage.getItem(key)===id){
        note.textContent=error.message+' Zum Fortsetzen erneut importieren. Offene Teile bleiben 48 Stunden gespeichert. ';
        const discard=document.createElement('button');discard.type='button';discard.textContent='Offene Teile verwerfen';
        discard.onclick=async()=>{try{await api(importsUrl+'cancel',{import_id:id});localStorage.removeItem(key);note.textContent='Offene Teile verworfen.';}catch(e){note.textContent=e.message;}};
        note.append(discard);
        error.displayed=true;
      }
      throw error;
    }finally{progress.remove();stop.remove();}
  }
  $('suite-import-file').addEventListener('change',event=>{
    $('suite-import-title').value=(event.target.files[0]?.name||'').replace(/\.mp4$/i,'').replace(/[-_]+/g,' ').slice(0,100);
  });
  $('suite-import-start').addEventListener('click',async event=>{
    const button=event.currentTarget, note=$('suite-import-state'),pid=$('vs-project').value;
    const title=$('suite-import-title').value.trim();
    if(title.length<3){note.textContent='Bitte einen Titel mit mindestens drei Zeichen eingeben.';return;}
    button.disabled=true;note.textContent='Import wird vorbereitet …';
    try{
      const id=await transfer($('suite-import-file').files[0],title,null,note);
      if(!id)throw Error('Import nicht bestätigt. Bitte Anmeldestatus prüfen.');
      $('suite-import-file').value='';$('suite-import-title').value='';
      note.textContent='MP4 gespeichert. Du findest sie unter SEO & Titelbild im ausgewählten Projekt.';
      if(pid!==$('vs-project').value)return;
      await loadProductions();await selectProduction(id);
      if(job?.id===id)location.hash='assets';
    }catch(e){if(!e.displayed)note.textContent=e.message;}finally{button.disabled=false;}
  });
  $('suite-final-import').addEventListener('click',async event=>{
    const button=event.currentTarget,file=$('suite-final-file').files[0],selectedId=job?.id;
    button.disabled=true;
    try{
      if(!selectedId || !file)throw Error('Eine fertige Produktion und eine MP4 auswählen.');

      if(packageDirty)await savePackage();
      if(file.size>5*1024*1024){
        await transfer(file,(job.title || 'MP4').slice(0,100),selectedId,$('suite-final-state'));
      }else{
      const bytes=await file.arrayBuffer(),digest=await crypto.subtle.digest('SHA-256',bytes);
      const sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      const data_base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('Datei konnte nicht gelesen werden.'));r.readAsDataURL(file);});
      $('suite-final-state').textContent='Endfassung wird geprüft und gespeichert …';
      await api('/api/video-studio/jobs/'+encodeURIComponent(selectedId)+'/final-video',{filename:file.name,sha256,data_base64});
      }
      if(job?.id!==selectedId)return;
      invalidate();publication=await api(endpoint(selectedId));drawReview();$('suite-final-file').value='';status('Endfassung gespeichert. Bitte die neue Gesamtvorschau prüfen.');
    }catch(e){if(!e.displayed)$('suite-final-state').textContent=e.message;}finally{button.disabled=false;}
  });
  $('suite-review-continue').addEventListener('click',()=>{reviewed=signature(publication);location.hash='publish';});
  const packageNext=document.createElement('button');packageNext.type='button';packageNext.className='suite-package-next';packageNext.textContent='Speichern & Gesamtvorschau öffnen →';packageNext.addEventListener('click',async()=>{packageNext.disabled=true;try{await savePackage();invalidate();location.hash='review';}catch(e){status(e.message);}finally{packageNext.disabled=false;}});document.querySelector('[data-suite-pane="assets"]').append(packageNext);
  $('suite-thumbnail-file').addEventListener('change',async event=>{
    const file=event.target.files[0];if(!file)return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>10*1024*1024){$('suite-thumbnail-status').textContent='Bitte PNG, JPG oder WebP bis 10 MB auswählen.';return;}
    const url=URL.createObjectURL(file),img=new Image();try{img.src=url;await img.decode();const canvas=$('suite-thumbnail-canvas'),width=Math.min(img.width,img.height*16/9),height=width*9/16;canvas.getContext('2d').drawImage(img,(img.width-width)/2,(img.height-height)/2,width,height,0,0,1280,720);canvas.hidden=false;const data=canvas.toDataURL('image/jpeg',.9);$('suite-thumbnail-download').href=data;$('suite-thumbnail-download').hidden=false;document.dispatchEvent(new CustomEvent('suite-thumbnail-selected',{detail:data.split(',')[1]}));}catch{$('suite-thumbnail-status').textContent='Bild konnte nicht geöffnet werden.';}finally{URL.revokeObjectURL(url);event.target.value='';}
  });
  async function channels(){const data=await api('/api/youtube/status'),select=$('suite-upload-account'),old=select.value;select.replaceChildren(new Option('YouTube-Kanal auswählen',''));for(const a of data.accounts || [])select.append(new Option(a.title,a.id));if(data.accounts?.some(a=>a.id===old))select.value=old;else if(data.accounts?.length===1)select.value=data.accounts[0].id;}
  const uploadSettings=()=>({account_id:$('suite-upload-account').value,job_id:job?.id,kind:'video',made_for_kids:$('suite-upload-kids').checked,contains_synthetic_media:$('suite-upload-synthetic').checked});
  async function uploads(){
    const account=$('suite-upload-account').value;if(!account)return [];
    const rows=await api('/api/youtube/uploads?account_id='+encodeURIComponent(account));$('suite-upload-list').replaceChildren();
    const relevant=rows.filter(r=>r.video_job_id===job?.id && r.kind==='video');
    if(!relevant.length)$('suite-upload-list').textContent='Für diese Produktion wurde noch kein Upload gestartet.';
    const labels={queued:'Upload wartet',uploading:'Video wird übertragen',retry:'Übertragung wird fortgesetzt',done:'Upload abgeschlossen',failed:'Übertragung benötigt deine Aufmerksamkeit'};
    for(const row of relevant){const p=document.createElement('p');p.textContent=(labels[row.status] || row.status)+(row.total_bytes?' · '+Math.round(Number(row.uploaded_bytes)/Number(row.total_bytes)*100)+' %':'')+(row.error?' · '+row.error:'');$('suite-upload-list').append(p);if(row.remote_video_id){const a=document.createElement('a');a.textContent='Privates Video auf YouTube prüfen →';a.href='https://www.youtube.com/watch?v='+encodeURIComponent(row.remote_video_id);a.target='_blank';a.rel='noopener noreferrer';$('suite-upload-list').append(a);if(job?.scenes?.some(s=>s.outro)){const studio=document.createElement('a');studio.href='https://studio.youtube.com/video/'+encodeURIComponent(row.remote_video_id)+'/editor';studio.target='_blank';studio.rel='noopener noreferrer';studio.textContent='In YouTube Studio den klickbaren Abspann ergänzen →';$('suite-upload-list').append(studio);}}if(row.status==='done'){const a=document.createElement('a');a.href='#repurpose';a.dataset.suiteGo='repurpose';a.textContent='Weiter: Shorts & Social Media →';$('suite-upload-list').append(a);}}
    return relevant;
  }
  ['suite-upload-account','suite-upload-kids','suite-upload-synthetic'].forEach(id=>$(id).addEventListener('change',()=>{pending=null;$('suite-upload-confirm').hidden=true;}));
  $('suite-upload-prepare').addEventListener('click',async event=>{
    const b=event.currentTarget;b.disabled=true;try{
      if(!job || !publication || reviewed!==signature(publication))throw Error('Zuerst Gesamtvorschau prüfen.');
      if(!$('suite-upload-account').value)throw Error('YouTube-Kanal auswählen.');
      const fresh=await api(endpoint(job.id));if(signature(fresh)!==reviewed)throw Error('Das Paket wurde geändert. Gesamtvorschau erneut prüfen.');
      if((await uploads()).length)throw Error('Für diese Produktion existiert bereits ein Upload. Prüfe dessen Fortschritt, bevor du ein weiteres Video anlegst.');
      const settings=uploadSettings(),result=await api('/api/youtube/upload-preview',settings);
      const sourceKey=s=>JSON.stringify({type:s?.type || 'runner',asset_id:s?.asset_id,sha256:s?.sha256});
      if(sourceKey(result.body.source)!==sourceKey(fresh.media_source))throw Error('Die Videofassung wurde inzwischen geändert. Gesamtvorschau erneut prüfen.');
      pending={result,settings:JSON.stringify(settings),signature:reviewed};
      $('suite-upload-confirm-title').textContent=result.body.title;$('suite-upload-confirm-channel').textContent='Kanal: '+result.channel.title+' · Privat · Titelbild '+(result.body.has_thumbnail?'enthalten':'fehlt');$('suite-upload-confirm').hidden=false;$('suite-upload-status').textContent='Geprüft. Mit dem nächsten Klick startet der private Upload.';
    }catch(e){$('suite-upload-status').textContent=e.message;}finally{b.disabled=false;}
  });
  $('suite-upload-execute').addEventListener('click',async event=>{
    const b=event.currentTarget;b.disabled=true;try{if(!pending || pending.settings!==JSON.stringify(uploadSettings()) || pending.signature!==reviewed)throw Error('Upload bitte erneut prüfen.');const result=await api('/api/youtube/execute',{preview_token:pending.result.preview_token,approved:true});pending=null;$('suite-upload-confirm').hidden=true;$('suite-upload-status').textContent=result.status==='done'?'Upload freigegeben. Die Übertragung läuft im Hintergrund.':'Upload-Status prüfen.';await uploads();}catch(e){$('suite-upload-status').textContent=e.message;}finally{b.disabled=false;}
  });
  $('suite-upload-refresh').addEventListener('click',()=>uploads().catch(e=>$('suite-upload-status').textContent=e.message));
  document.addEventListener('suite-seo-proposal',event=>{if(!publication)return;fillMetadata({...publication,youtube:event.detail},true);packageDirty=true;packageVersion++;invalidate();location.hash='assets';status('SEO-Vorschlag übernommen. Prüfen und für diese Produktion speichern.');});
  document.addEventListener('suite-thumbnail-prompt',event=>{$('suite-thumbnail-prompt').value=event.detail;packageDirty=true;packageVersion++;invalidate();});
  document.querySelectorAll('[data-workflow-agent]').forEach(b=>b.addEventListener('click',()=>{
    const mode=b.dataset.workflowAgent;$('suite-agent-mode').value=mode;$('suite-agent-mode').dispatchEvent(new Event('change'));
    const task={seo:'Optimiere Titel, Beschreibung, Keywords, Hashtags und Kapitel für dieses fertige Video. Bewahre Sprechertext und Szenen. Liefere einen vollständigen Vorschlag mit youtube-Metadaten.',thumbnail:'Entwickle drei passende Titelbild-Konzepte und einen Bildprompt zu diesem fertigen Video.',social:'Erstelle aus dieser Produktion einen eigenständigen Short mit starkem Hook sowie passende Social-Media-Beiträge.'}[mode];
    $('suite-prompt').value=task+' Verwende nur belegte Aussagen. Die folgende ausgewählte Produktion ist maßgeblich. Video: '+(job?.title || $('vs-title').value)+'\nSprechertext:\n'+(job?.script || $('vs-script').value)+'\nMetadaten:\n'+JSON.stringify(publication?.youtube || {});location.hash='agent';
  }));
  window.addEventListener('hashchange',navigate);
  $('vs-project').addEventListener('change',()=>{if(project!==$('vs-project').value){project=$('vs-project').value;++requestNo;job=null;publication=null;thumbnail=null;packageDirty=false;invalidate();$('suite-production-id').value='';navigate();}});
  navigate();
})();

// Private, chunked intro uploads keep large clips off the application database.
(() => {
  'use strict';
  const $=id=>document.getElementById(id),select=$('suite-intro-select');
  let assets=[],uploading=false,request=0;
  const api=async(path,data)=>{const response=await fetch('/api/video-studio/intro-assets'+path,{method:data===undefined?'GET':'POST',credentials:'same-origin',headers:data===undefined?{}:{'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});const result=await response.json().catch(()=>({}));if(!response.ok)throw Error(result.message || result.error || 'Intro-Anfrage fehlgeschlagen.');return result;};
  const show=()=>{const id=select.value,asset=assets.find(a=>a.id===id),video=$('suite-intro-preview');video.pause();video.hidden=!asset;if(asset){video.src='/api/video-studio/intro-assets/'+encodeURIComponent(id)+'/file';$('suite-intro-status').textContent=asset.name+' · '+Number(asset.metadata.duration).toFixed(1)+' Sekunden · '+asset.metadata.width+' × '+asset.metadata.height+' · wird vor das Video gesetzt.';}else{video.removeAttribute('src');$('suite-intro-status').textContent='Dieses Video beginnt direkt mit der ersten Szene.';}};
  async function load(preferred){const project=$('vs-project').value;if(!project)return;const ticket=++request,items=await api('?project_id='+encodeURIComponent(project));if(ticket!==request || project!==$('vs-project').value)return;assets=items;const selected=preferred ?? select.dataset.pendingIntro ?? select.value;select.replaceChildren(new Option('Ohne Intro',''));for(const asset of assets)select.append(new Option(asset.name+' · '+Number(asset.metadata.duration).toFixed(1)+' s',asset.id));select.value=assets.some(a=>a.id===selected)?selected:'';select.dataset.pendingIntro='';show();}
  select.addEventListener('change',()=>{select.dataset.pendingIntro='';show();});
  $('vs-project').addEventListener('change',()=>{if(!uploading)load('').catch(e=>$('suite-intro-status').textContent=e.message);});
  document.addEventListener('suite-intro-draft-loaded',event=>load(event.detail).catch(e=>$('suite-intro-status').textContent=e.message));
  $('suite-intro-file').addEventListener('change',async event=>{
    const file=event.target.files[0],project=$('vs-project').value;if(!file || uploading)return;
    if(!project){$('suite-intro-status').textContent='Bitte zuerst ein Projekt auswählen.';return;}
    if(file.size===0 || file.size>50*1024*1024 || !/\.(mp4|mov|webm)$/i.test(file.name)){$('suite-intro-status').textContent='Bitte MP4, MOV oder WebM bis 50 MB auswählen.';event.target.value='';return;}
    uploading=true;event.target.disabled=true;select.disabled=true;$('vs-project').disabled=true;$('vs-create').disabled=true;
    let upload;
    try{
      $('suite-intro-status').textContent='Intro-Upload vorbereiten …';upload=await api('',{project_id:project,name:file.name.slice(0,160)});
      const size=1024*1024;
      for(let offset=0,index=0;offset<file.size;offset+=size,index++){
        const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Dateiblock konnte nicht gelesen werden.'));reader.readAsDataURL(file.slice(offset,offset+size));});
        try{await api('/'+upload.id+'/chunks',{index,data});}catch{await api('/'+upload.id+'/chunks',{index,data});}$('suite-intro-status').textContent='Intro hochladen: '+Math.min(99,Math.round((offset+size)/file.size*100))+' %';
      }
      $('suite-intro-status').textContent='Intro auf Format, Auflösung und Länge prüfen …';try{await api('/'+upload.id+'/complete',{});}catch{await api('/'+upload.id+'/complete',{});}await load(upload.id);select.dispatchEvent(new Event('input',{bubbles:true}));
    }catch(error){$('suite-intro-status').textContent=error.message;if(upload)api('/'+upload.id+'/cancel',{}).catch(()=>{});}
    finally{uploading=false;event.target.value='';event.target.disabled=false;select.disabled=false;$('vs-project').disabled=false;$('vs-create').disabled=false;}
  });
  window.addEventListener('beforeunload',event=>{if(uploading){event.preventDefault();event.returnValue='';}});
  if($('vs-project').value)load().catch(e=>$('suite-intro-status').textContent=e.message);
})();
// Without a project there is nothing to continue with: "Weiter" points at the project
// selection instead of opening an empty step.
(() => {
  'use strict';
  const select = document.getElementById('vs-project'), next = document.getElementById('suite-stage-next'), suite = document.querySelector('.suite');
  if (!select || !next || !suite) return;
  const sync = () => { suite.dataset.project = select.value ? 'selected' : 'missing'; };
  select.addEventListener('change', sync);
  new MutationObserver(sync).observe(select, { childList: true });
  sync();
  next.addEventListener('click', event => {
    if (select.value) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    select.focus();
    const note = document.getElementById('vs-message');
    if (note) note.textContent = 'Wähle zuerst ein Projekt aus. Danach geht es mit dem nächsten Schritt weiter.';
  }, true);
})();


// Skills: named working methods for the agent. The list comes from the server and is the same one MCP uses.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const picker = $('suite-agent-skill');
  if (!picker) return;
  const call = async (path, data) => {
    const response = await fetch('/api/video-suite/' + path, { method: data === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: data === undefined ? {} : { 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(result.message || result.error || 'Anfrage fehlgeschlagen.');
    return result;
  };
  const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
  const sources = { builtin: 'Mitgeliefert', adjusted: 'Angepasst', custom: 'Eigener Skill' };
  let skills = [], modes = {};
  const find = id => skills.find(skill => skill.id === id);
  const status = text => { $('suite-skill-status').textContent = text; };
  function choose(id, fill) {
    const skill = find(id);
    picker.value = skill ? id : '';
    $('suite-agent-mode').hidden = Boolean(skill);
    document.querySelector('label[for=suite-agent-mode]').hidden = Boolean(skill);
    $('suite-skill-hint').textContent = skill ? skill.summary : 'Ein Skill gibt dem Agenten eine feste Arbeitsmethode vor. Über MCP stehen dieselben Skills bereit.';
    document.querySelectorAll('[data-skill]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.skill === picker.value)));
    if (!skill) return;
    $('suite-agent-mode').value = skill.mode;
    if (fill && skill.starter) { $('suite-prompt').value = skill.starter; $('suite-prompt').focus(); }
  }
  function draw() {
    const current = picker.value;
    picker.replaceChildren(el('option', { value: '', textContent: 'Ohne Skill · freie Anfrage' }));
    const list = $('suite-skill-list'), table = $('suite-skill-table');
    list.replaceChildren(); table.replaceChildren();
    for (const [mode, label] of Object.entries(modes)) {
      const group = skills.filter(skill => skill.mode === mode);
      if (!group.length) continue;
      picker.append(el('optgroup', { label }, ...group.map(skill => el('option', { value: skill.id, textContent: skill.name }))));
      list.append(el('h3', { textContent: label }), ...group.map(skill => {
        const button = el('button', { type: 'button' }, el('b', { textContent: skill.name }), el('small', { textContent: skill.summary }));
        button.dataset.skill = skill.id; button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', () => choose(skill.id, true));
        return button;
      }));
      table.append(el('h3', { textContent: label }), el('ul', {}, ...group.map(skill => {
        const edit = el('button', { type: 'button', className: 'ghost', textContent: skill.source === 'builtin' ? 'Anpassen' : 'Bearbeiten' });
        edit.setAttribute('aria-label', (skill.source === 'builtin' ? 'Anpassen: ' : 'Bearbeiten: ') + skill.name);
        edit.addEventListener('click', () => open(skill));
        const copy = el('button', { type: 'button', className: 'ghost', textContent: 'Als Vorlage' });
        copy.setAttribute('aria-label', 'Als Vorlage verwenden: ' + skill.name);
        copy.addEventListener('click', () => open({ ...skill, id: '', name: skill.name + ' (Kopie)' }));
        const actions = el('div', { className: 'suite-skill-row-actions' }, edit, copy);
        if (skill.source !== 'builtin') {
          const remove = el('button', { type: 'button', className: 'ghost', textContent: skill.source === 'adjusted' ? 'Zurücksetzen' : 'Löschen' });
          remove.setAttribute('aria-label', (skill.source === 'adjusted' ? 'Zurücksetzen: ' : 'Löschen: ') + skill.name);
          remove.addEventListener('click', async () => {
            if (remove.dataset.armed !== '1') { remove.dataset.armed = '1'; remove.textContent = 'Wirklich?'; setTimeout(() => { remove.dataset.armed = ''; remove.textContent = skill.source === 'adjusted' ? 'Zurücksetzen' : 'Löschen'; }, 4000); return; }
            try { const result = await call('skills/remove', { id: skill.id }); await load(); status(result.restored ? 'Skill auf den Standard zurückgesetzt.' : 'Skill gelöscht.'); }
            catch (error) { status(error.message); }
          });
          actions.append(remove);
        }
        return el('li', {}, el('div', {}, el('b', { textContent: skill.name }), el('span', { className: 'suite-badge', textContent: sources[skill.source] || '' }), el('p', { textContent: skill.summary }), el('code', { textContent: skill.id })), actions);
      })));
    }
    choose(find(current) ? current : '', false);
  }
  async function load() {
    try { const data = await call('skills'); skills = data.skills || []; modes = data.modes || {}; if (skills.length) draw(); else $('suite-skill-table').replaceChildren(el('p', { textContent: 'Keine Skills vorhanden.' })); }
    catch (error) { status(error.message); }
  }
  const slug = text => text.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  function open(skill) {
    $('suite-skill-form').hidden = false;
    $('suite-skill-form-title').textContent = skill.id ? 'Skill bearbeiten: ' + skill.name : 'Eigener Skill';
    $('suite-skill-id').value = skill.id || '';
    $('suite-skill-name').value = skill.name || '';
    $('suite-skill-mode').value = skill.mode || 'script';
    $('suite-skill-summary').value = skill.summary || '';
    $('suite-skill-starter').value = skill.starter || '';
    $('suite-skill-instructions').value = skill.instructions || '';
    status('');
    $('suite-skill-name').focus();
  }
  $('suite-skill-new').addEventListener('click', () => open({}));
  $('suite-skill-cancel').addEventListener('click', () => { $('suite-skill-form').hidden = true; $('suite-skill-new').focus(); });
  $('suite-skill-form').addEventListener('submit', async event => {
    event.preventDefault();
    const name = $('suite-skill-name').value.trim();
    let id = $('suite-skill-id').value;
    if (!id) { id = slug(name); let n = 2; const base = id; while (find(id)) id = base.slice(0, 56) + '-' + n++; }
    try {
      await call('skills', { id, name, mode: $('suite-skill-mode').value, summary: $('suite-skill-summary').value.trim(), starter: $('suite-skill-starter').value.trim(), instructions: $('suite-skill-instructions').value.trim() });
      $('suite-skill-form').hidden = true;
      await load();
      status('Skill gespeichert. Er steht im Agenten und über MCP bereit.');
    } catch (error) { status(error.message); }
  });
  picker.addEventListener('change', () => choose(picker.value, !$('suite-prompt').value.trim()));
  $('suite-agent-mode').addEventListener('change', () => { const skill = find(picker.value); if (skill && skill.mode !== $('suite-agent-mode').value) choose('', false); });
  load();
})();

// Autopilot: one request, then the server plans, records and renders. This view only starts runs
// and shows what the server reports.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form = $('ap-form');
  if (!form) return;
  const call = async (path, data) => {
    const response = await fetch(path, { method: data === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: data === undefined ? {} : { 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(result.message || result.error || 'Anfrage fehlgeschlagen.');
    return result;
  };
  const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter(Boolean)); return node; };
  const project = () => $('vs-project')?.value || '';
  const phaseText = { done: 'fertig', running: 'läuft', failed: 'Fehler', waiting: 'wartet', pending: '' };
  const captureText = { recording: 'Bildschirmaufnahme', screenshot: 'Standbild', text: 'Texttafel' };
  const stateText = run => run.status === 'completed' ? 'Fertig gerendert. Sieh dir das Video an, bevor du es veröffentlichst.'
    : run.status === 'failed' ? 'Angehalten: ' + (run.error || 'Schritt fehlgeschlagen.')
    : run.status === 'cancelled' ? 'Abgebrochen.'
    : run.status === 'needs_input' ? 'Storyboard und Aufnahmen sind geplant. Prüfe die Szenen und gib das Rendern frei.'
    : ({ plan: 'Der Agent schreibt Skript und Storyboard …', explore: 'Die Demo wird gelesen, Aufnahmen werden geplant und geprüft …', render: 'Produktion wird angelegt …', rendering: 'Aufnahme, Vertonung und Schnitt laufen. Das dauert einige Minuten.' })[run.stage] || '';
  let current = null, timer = null, shownVideo = '';
  function draw(run) {
    current = run;
    form.hidden = Boolean(run); $('ap-run').hidden = !run;
    if (!run) return;
    $('ap-title').textContent = run.title || run.prompt.slice(0, 120);
    $('ap-state').textContent = stateText(run) + (run.total_tokens ? ' · ' + run.total_tokens.toLocaleString('de-DE') + ' Tokens' : '');
    $('ap-phases').replaceChildren(...run.phases.map(phase => { const item = el('li', {}, el('b', { textContent: phase.label }), el('span', { textContent: phaseText[phase.state] || '' })); item.dataset.state = phase.state; if (phase.state === 'running') item.setAttribute('aria-current', 'step'); return item; }));
    $('ap-scenes').replaceChildren(...run.scenes.map(scene => {
      const item = el('li', {}, el('span', { className: 'ap-scene-kind', textContent: 'Szene ' + scene.number + ' · ' + (captureText[scene.capture_mode] || scene.capture_mode) }), el('b', { textContent: scene.headline || 'Ohne Titel' }), el('p', { textContent: scene.narration }),
        scene.url ? el('small', { textContent: new URL(scene.url).pathname + ' · ' + scene.actions + (scene.actions === 1 ? ' Aktion' : ' Aktionen') + ' geprüft' }) : scene.capture_mode !== 'text' ? el('small', { textContent: 'Aufnahme wird noch geplant' }) : null,
        scene.note ? el('small', { textContent: scene.note }) : null);
      item.dataset.state = scene.status; return item;
    }));
    $('ap-log').replaceChildren(...run.log.map(entry => { const item = el('li', { textContent: new Date(entry.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' · ' + entry.text }); item.dataset.level = entry.level; return item; }));
    const active = ['running', 'needs_input'].includes(run.status);
    $('ap-approve').hidden = run.awaiting !== 'approve'; $('ap-retry').hidden = run.status !== 'failed';
    $('ap-cancel').hidden = !active && run.status !== 'failed'; $('ap-new').hidden = active; $('ap-open').hidden = !run.job_id;
    $('ap-revise').hidden = !run.can_revise;
    const video = $('ap-video'); video.hidden = run.status !== 'completed';
    if (run.status === 'completed' && shownVideo !== run.job_id) { shownVideo = run.job_id; video.src = '/api/video-suite/preview/' + encodeURIComponent(run.job_id); }
    clearTimeout(timer);
    if (run.status === 'running') timer = setTimeout(refresh, document.hidden ? 20000 : 4000);
  }
  async function refresh() {
    if (!current) return;
    try { draw(await call('/api/video-suite/autopilot/' + current.id)); }
    catch { timer = setTimeout(refresh, 8000); }
  }
  async function load() {
    const asked = project(); clearTimeout(timer); draw(null); $('ap-status').textContent = '';
    if (!asked) return;
    try {
      const { runs } = await call('/api/video-suite/autopilot?project_id=' + encodeURIComponent(project()));
      const open = runs.find(run => ['running', 'needs_input', 'failed'].includes(run.status)) || (runs[0]?.can_revise ? runs[0] : null) || (runs[0]?.status === 'completed' && Date.now() - new Date(runs[0].updated_at) < 6 * 3600 * 1000 ? runs[0] : null);
      if (open && !current && asked === project()) draw(open);
    } catch { /* The start form stays usable without history. */ }
  }
  // Where to record: the storefront and the signed-in area of every demo login, or any other address.
  const whereOther = () => { const other = $('ap-where').value === 'other'; $('ap-url').hidden = !other; $('ap-url-label').hidden = !other; $('ap-url').required = other; };
  const target = value => value.startsWith('login:') ? { login_profile_id: value.slice(6) } : value.startsWith('url:') ? { start_url: value.slice(4) } : {};
  async function logins() {
    try {
      const list = await call('/api/video-studio/demo-logins'), options = [];
      for (const item of Array.isArray(list) ? list : []) {
        const origin = new URL(item.login_url).origin;
        if (!options.some(option => option.value === 'url:' + origin + '/')) options.push({ value: 'url:' + origin + '/', textContent: 'Shop-Frontend · ' + new URL(origin).host });
        options.push({ value: 'login:' + item.id, textContent: 'Adminbereich · ' + item.name + ' (angemeldet)' });
      }
      $('ap-where').prepend(...options.map(option => el('option', option)));
      $('ap-revise-where').append(...options.map(option => el('option', option)));
      if (options.length) $('ap-where').value = options[0].value;
    } catch { /* The address field stays available. */ }
    whereOther();
  }
  $('ap-where').addEventListener('change', whereOther);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!project()) { $('ap-status').textContent = 'Bitte zuerst oben ein Projekt wählen oder anlegen.'; return; }
    $('ap-start').disabled = true; $('ap-status').textContent = 'Wird gestartet …';
    try {
      draw(await call('/api/video-suite/autopilot', { project_id: project(), prompt: $('ap-prompt').value.trim(), format: $('ap-format').value, minutes: Number($('ap-minutes').value), style: $('ap-style').value, audience: $('ap-audience').value.trim(), mode: form.querySelector('[name=ap-mode]:checked').value, allow_changes: $('ap-changes').checked, ...($('ap-where').value === 'other' ? { start_url: $('ap-url').value.trim() } : target($('ap-where').value)) }));
      $('ap-run').scrollIntoView({ block: 'start', behavior: 'smooth' });
    } catch (error) { $('ap-status').textContent = error.message; }
    finally { $('ap-start').disabled = false; }
  });
  for (const [id, action] of [['ap-approve', 'approve'], ['ap-retry', 'retry'], ['ap-cancel', 'cancel']])
    $(id).addEventListener('click', async () => {
      try { draw(await call('/api/video-suite/autopilot/' + current.id + '/action', { action })); }
      catch (error) { $('ap-state').textContent = error.message; }
    });
  $('ap-new').addEventListener('click', () => { const last = current?.prompt || ''; clearTimeout(timer); draw(null); if (!$('ap-prompt').value.trim()) $('ap-prompt').value = last; $('ap-prompt').focus(); });
  $('ap-revise').addEventListener('submit', async event => {
    event.preventDefault();
    const where = $('ap-revise-where').value, place = target(where);
    try {
      // A demo login records from its start page; the server needs that as an address.
      if (place.login_profile_id) { const list = await call('/api/video-studio/demo-logins'); const item = list.find(entry => entry.id === place.login_profile_id); place.start_url = item?.landing_url || item?.login_url; delete place.login_profile_id; }
      draw(await call('/api/video-suite/autopilot/' + current.id + '/action', { action: 'revise', feedback: $('ap-feedback').value.trim(), ...place }));
      $('ap-feedback').value = '';
    } catch (error) { $('ap-state').textContent = error.message; }
  });
  $('vs-project')?.addEventListener('change', load);
  logins();
  // The project list arrives asynchronously; look for an open run once a project is selected.
  let waited = 0; const ready = setInterval(() => { if (current || ++waited > 40) return clearInterval(ready); if (project()) { clearInterval(ready); load(); } }, 250);
})();

// Media library: finished videos and generated thumbnails of the selected project.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  if (!$('suite-media-videos')) return;
  const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter(Boolean)); return node; };
  const get = async path => { const response = await fetch(path, { credentials: 'same-origin' }); const data = await response.json().catch(() => ({})); if (!response.ok) throw Error(data.message || data.error || 'Anfrage fehlgeschlagen.'); return data; };
  const date = value => new Date(value).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  async function load() {
    const project = $('vs-project')?.value || '';
    $('suite-media-player').hidden = true; $('suite-media-video').removeAttribute('src');
    $('suite-media-videos').replaceChildren(); $('suite-media-images').replaceChildren();
    if (!project) { $('suite-media-status').textContent = 'Wähle oben ein Projekt.'; return; }
    $('suite-media-status').textContent = 'Medien werden geladen …';
    try {
      const [jobs, images] = await Promise.all([get('/api/video-studio/jobs?project_id=' + encodeURIComponent(project)), get('/api/video-suite/assets?project_id=' + encodeURIComponent(project))]);
      const done = (Array.isArray(jobs) ? jobs : []).filter(job => job.status === 'done');
      $('suite-media-videos').replaceChildren(...(done.length ? done.map(job => {
        const play = el('button', { type: 'button', textContent: 'Abspielen' });
        play.setAttribute('aria-label', 'Abspielen: ' + job.title);
        play.addEventListener('click', () => { $('suite-media-player').hidden = false; $('suite-media-video').src = '/api/video-suite/preview/' + encodeURIComponent(job.id); $('suite-media-playing').textContent = job.title; $('suite-media-video').play().catch(() => {}); $('suite-media-player').scrollIntoView({ block: 'nearest' }); });
        return el('li', {}, el('div', {}, el('b', { textContent: job.title }), el('small', { textContent: 'Gerendert am ' + date(job.updated_at || job.created_at) })), play);
      }) : [el('li', { className: 'suite-media-empty', textContent: 'Noch kein fertiges Video in diesem Projekt.' })]));
      const list = Array.isArray(images) ? images : [];
      $('suite-media-images').replaceChildren(...(list.length ? list.map(image => el('li', {}, el('a', { href: image.url, target: '_blank', rel: 'noopener' }, el('img', { src: image.url, alt: 'Titelbild vom ' + date(image.created_at), loading: 'lazy' })))) : [el('li', { className: 'suite-media-empty', textContent: 'Noch kein Titelbild erzeugt.' })]));
      $('suite-media-status').textContent = '';
    } catch (error) { $('suite-media-status').textContent = error.message; }
  }
  window.SiteOpsVideoMedia = { load };
  $('vs-project')?.addEventListener('change', () => { if (location.hash === '#media') load(); });
  if (location.hash === '#media') setTimeout(load, 800);
})();

// Test files that recordings may upload.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const list = $('suite-test-file-list');
  if (!list) return;
  const status = text => { $('suite-test-file-status').textContent = text; };
  const call = async (path, data) => {
    const response = await fetch('/api/video-suite/' + path, { method: data ? 'POST' : 'GET', credentials: 'same-origin', headers: data ? { 'content-type': 'application/json' } : {}, body: data ? JSON.stringify(data) : undefined });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(result.message || result.error || 'Anfrage fehlgeschlagen.');
    return result;
  };
  const size = bytes => bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
  async function load() {
    try {
      const { files } = await call('test-files');
      list.replaceChildren(...(files.length ? files.map(file => {
        const item = document.createElement('li');
        const label = document.createElement('div');
        const name = document.createElement('b'); name.textContent = file.name;
        const meta = document.createElement('small'); meta.textContent = size(file.size) + ' · ' + file.sha256.slice(0, 12);
        label.append(name, meta);
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'ghost'; remove.textContent = 'Löschen';
        remove.setAttribute('aria-label', 'Testdatei löschen: ' + file.name);
        remove.addEventListener('click', async () => {
          if (remove.dataset.armed !== '1') { remove.dataset.armed = '1'; remove.textContent = 'Wirklich?'; setTimeout(() => { remove.dataset.armed = ''; remove.textContent = 'Löschen'; }, 4000); return; }
          try { await call('test-files/remove', { id: file.id }); status('Testdatei gelöscht.'); load(); } catch (error) { status(error.message); }
        });
        item.append(label, remove); return item;
      }) : [Object.assign(document.createElement('li'), { className: 'suite-media-empty', textContent: 'Noch keine Testdatei.' })]));
    } catch (error) { status(error.message); }
  }
  $('suite-test-file-input').addEventListener('change', async event => {
    const file = event.target.files[0]; event.target.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { status('Die Datei ist größer als 8 MiB.'); return; }
    status('Wird hochgeladen …');
    try {
      const buffer = new Uint8Array(await file.arrayBuffer());
      let binary = ''; for (let i = 0; i < buffer.length; i += 0x8000) binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
      await call('test-files', { name: file.name, mime: file.type || 'application/octet-stream', data: btoa(binary) });
      status('Testdatei gespeichert. Der Autopilot kann sie in Aufnahmen hochladen.'); load();
    } catch (error) { status(error.message); }
  });
  load();
})();
