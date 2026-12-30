/* Shared accessibility for dynamic scroll regions and native form validation. */
(() => {
  'use strict';
  let scheduled = false,
    fieldNumber = 0;
  function update() {
    scheduled = false;
    for (const wrapper of document.querySelectorAll('.tablewrap,[class*="table-wrap"],.coolify-table')) {
      const scrolls = wrapper.scrollWidth > wrapper.clientWidth + 1;
      if (scrolls) {
        wrapper.tabIndex = 0;
        wrapper.setAttribute('role', 'region');
        wrapper.setAttribute(
          'aria-label',
          (wrapper.closest('section')?.querySelector('h2')?.textContent || 'Tabelle') + ' – horizontal scrollen'
        );
      } else if (
        wrapper.getAttribute('role') === 'region' &&
        wrapper.getAttribute('aria-label')?.endsWith('– horizontal scrollen')
      ) {
        wrapper.removeAttribute('tabindex');
        wrapper.removeAttribute('role');
        wrapper.removeAttribute('aria-label');
      }
    }
  }
  function schedule() {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(update);
    }
  }
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  const dirtyForms = new Set();
  document.addEventListener('input', event => {
    const form = event.target.closest('form[data-unsaved-guard]');
    if (form) dirtyForms.add(form.id);
  });
  document.addEventListener('change', event => {
    const form = event.target.closest('form[data-unsaved-guard]');
    if (form) dirtyForms.add(form.id);
  });
  document.addEventListener('siteops:form-saved', event => dirtyForms.delete(event.detail));
  window.addEventListener('beforeunload', event => {
    if (dirtyForms.size) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  window.addEventListener('resize', schedule, { passive: true });
  schedule();
  document.addEventListener(
    'invalid',
    event => {
      const field = event.target;
      if (!field.id) {
        do {
          field.id = 'siteops-field-' + ++fieldNumber;
        } while (document.querySelectorAll('#' + field.id).length > 1);
      }
      const id = field.id + '-validation';
      let error = document.getElementById(id);
      if (!error) {
        error = document.createElement('p');
        error.id = id;
        error.className = 'ui-field-error';
        field.insertAdjacentElement('afterend', error);
      }
      error.textContent = field.validity.valueMissing
        ? 'Fülle dieses Pflichtfeld aus.'
        : 'Prüfe den eingegebenen Wert und das erwartete Format.';
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute(
        'aria-describedby',
        [...(field.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean), id]
          .filter((value, index, all) => all.indexOf(value) === index)
          .join(' ')
      );
    },
    true
  );
  document.addEventListener('input', event => {
    const field = event.target;
    if (field.validity?.valid && field.getAttribute('aria-invalid') === 'true') {
      field.removeAttribute('aria-invalid');
      document.getElementById(field.id + '-validation')?.remove();
      const refs = (field.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter(id => id && id !== field.id + '-validation');
      if (refs.length) field.setAttribute('aria-describedby', refs.join(' '));
      else field.removeAttribute('aria-describedby');
    }
  });
})();

// A single guide follows the selected tab, also when a view updates by URL.
(() => {
  window.addEventListener('DOMContentLoaded', () => {
    const tabs = document.querySelectorAll('nav.ui-tabs,nav.ops-site-tabs,nav.settings-tabs');
    for (const nav of tabs) {
      let frame;
      function align() {
        const current = nav.querySelector('[aria-selected=true],[aria-current=page]');
        if (!current?.offsetWidth) {
          nav.classList.remove('gliding');
          return;
        }
        nav.classList.toggle('glide-back', current.offsetLeft < parseFloat(nav.style.getPropertyValue('--tab-left')));
        nav.style.setProperty('--tab-right', nav.clientWidth - current.offsetLeft - current.offsetWidth + 'px');
        nav.style.setProperty('--tab-left', current.offsetLeft + 'px');
        nav.style.setProperty('--tab-top', current.offsetTop + current.offsetHeight - nav.clientHeight + 'px');
        nav.classList.add('gliding');
      }
      function queue() {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(align);
      }
      new ResizeObserver(queue).observe(nav);
      new MutationObserver(queue).observe(nav, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['aria-current', 'aria-selected']
      });
      document.fonts.ready.then(queue);
    }
  });
  document.addEventListener('siteops:form-saved', event => {
    const form = document.getElementById(event.detail);
    const status = form?.querySelector('[role=status]') || form;
    if (!status) return;
    status.classList.add('save-confirmed');
    setTimeout(() => status.classList.remove('save-confirmed'), 600);
  });
})();

// The deliberate gesture supplements the server preview, text challenge and approval.
// Keyboard and pointer share one timer. Assistive clicks can explicitly confirm instead.
(() => {
  const target = 'button[data-hold-delete],button[data-hold-action]';
  let active, timer, allowed;
  function cancel() {
    clearTimeout(timer);
    active?.classList.remove('holding');
    active = null;
  }
  function submit(button) {
    cancel();
    if (!button.isConnected || !button.getClientRects().length || button.disabled) return;
    allowed = button.hasAttribute('data-hold-action') ? button : button.form;
    try {
      if (allowed === button) button.click();
      else allowed.requestSubmit(button);
    } finally {
      allowed = null;
    }
  }
  function begin(button) {
    if (active || button.disabled || (button.hasAttribute('data-hold-delete') && !button.form.reportValidity())) return;
    active = button;
    button.classList.add('holding');
    timer = setTimeout(() => submit(button), 1200);
  }
  document.addEventListener(
    'submit',
    e => {
      if (e.target.querySelector('button[data-hold-delete]') && allowed !== e.target) {
        e.preventDefault();
        e.stopImmediatePropagation();
        e.target.querySelector(target).focus();
      }
    },
    true
  );
  document.addEventListener('pointerdown', e => {
    const button = e.target.closest(target);
    if (!button || !e.isPrimary || e.button !== 0) return;
    button.focus();
    begin(button);
  });
  document.addEventListener('pointermove', e => {
    if (!active) return;
    const rect = active.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) cancel();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') cancel();
    if (!e.target.matches(target) || !['Enter', ' '].includes(e.key)) return;
    e.preventDefault();
    if (!e.repeat) begin(e.target);
  });
  document.addEventListener('click', e => {
    const button = e.target.closest(target);
    if (!button || allowed === button) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (
      e.detail === 0 &&
      button === document.activeElement &&
      !active &&
      window.confirm(button.dataset.holdAction || 'Die ausgewählten Daten endgültig löschen?')
    )
      submit(button);
  },true);
  for (const name of ['pointerup', 'pointercancel', 'keyup', 'focusout', 'visibilitychange', 'contextmenu', 'input'])
    document.addEventListener(name, cancel, true);
  window.addEventListener('blur', cancel);
})();

// Animate decoration only. Keep the final text, form state and accessible names in place.
(() => {
  // Only animate an intentional toggle. The initial route opens at full target size.
  document.addEventListener('click',event=>{
    event.target.closest('.siteops-nav-group > summary')?.parentElement.classList.add('user-toggle');
  },true);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const motion=()=>!reduced.matches && !document.hidden && Boolean(Element.prototype.animate);
  const ease='cubic-bezier(.42,0,.24,1)';
  function once(key) {
    if(!motion())return false;
    try{
      const k='siteops:motion:'+key;
      if(sessionStorage.getItem(k))return false;
      sessionStorage.setItem(k,'1');
    }catch{ /* Unavailable browser storage must not block navigation. */ }
    return true;
  }
  function decorate(el){
    const layer=document.createElement('span');
    layer.className='motion-layer';
    layer.setAttribute('aria-hidden','true');
    el.classList.add('motion-host');el.append(layer);
    return ()=>{layer.remove();el.classList.remove('motion-host');};
  }
  function roll(el) {
    const value=el.textContent.trim();
    if(!/^[\d.]{1,10}$/.test(value) || !el.offsetWidth)return;
    const finish=decorate(el);
    const layer=el.lastElementChild;
    const tasks=[...value].map((digit,i)=>{
      const wheel=document.createElement('i');
      wheel.dataset.digits=digit==='.'?'.\n.':((Number(digit)+9)%10)+'\n'+digit;
      layer.append(wheel);
      return wheel.animate([{translate:'0 0'},{translate:'0 -100%'}],
        {duration:255,delay:24*i,fill:'both',easing:ease}).finished;
    });
    Promise.allSettled(tasks).then(finish);
  }
  function decode(el) {
    if(!el||el.children.length||el.offsetHeight>parseFloat(getComputedStyle(el).lineHeight)*1.25)return;
    const value=el.textContent.trim();
    if(!/^[\p{L} &-]{3,30}$/u.test(value))return;
    const finish=decorate(el),layer=el.lastElementChild,start=performance.now();
    function frame(t){
      if(!motion() || t-start>325 || !layer.isConnected){finish();return;}
      const done=Math.floor(value.length*(t-start)/310);
      layer.dataset.title=[...value].map((c,i)=>i<done || c===' '?c:'SITEOps'[(i+Math.floor((t-start)/35))%7]).join('');
      requestAnimationFrame(frame);
    }
    frame(start);
  }
  window.addEventListener('DOMContentLoaded',()=>{
    if(document.querySelector('.health-ring')&&once('metrics'))document.querySelectorAll('.health-ring b,.hub-stat b').forEach(roll);
    if(document.querySelector('[data-counter]')&&once('stats'))document.querySelectorAll('[data-counter]').forEach(roll);
    if(['/','/websites','/security'].includes(location.pathname)&&once('title'+location.pathname))
      decode(document.querySelector('.ui-page-heading h1'));
  });
  // The receiving page reuses only geometry, never a screenshot, domain or site name.
  const layoutKey='siteops:last-identity';
  const isSite=path=>/^\/sites\/[^/]+$/.test(path);
  const identity=path=>[...document.querySelectorAll('#websiteRows .ui-identity')].find(link=>link.pathname===path);
  function remember(el,detail){
    if(!motion() || !el)return;
    const {x,y,height}=el.getBoundingClientRect();
    if(!height||y<0||y>innerHeight)return;
    try{sessionStorage.setItem(layoutKey,JSON.stringify({x,y,height,detail,time:Date.now()}));}catch{}
  }
  if(location.pathname==='/websites'){
    document.addEventListener('click',e=>{
      const link=e.target.closest('#websiteRows a');
      if(!e.defaultPrevented&&link&&isSite(link.pathname)&&!e.metaKey&&!e.ctrlKey)remember(identity(link.pathname),true);
    });
  }else if(isSite(location.pathname)){
    window.addEventListener('pagehide',()=>remember(document.querySelector('.ops-main h1'),false));
  }
  window.addEventListener('pageshow',()=>{
    let start;
    try{start=JSON.parse(sessionStorage.getItem(layoutKey));sessionStorage.removeItem(layoutKey);}catch{return;}
    if(!motion()||!start||Date.now()-start.time>5000)return;
    const from=window.navigation?.activation?.from?.url;
    const node=start.detail&&isSite(location.pathname)?document.querySelector('.ops-main h1'):
      !start.detail&&location.pathname==='/websites'&&from?identity(new URL(from).pathname):null;
    if(!node)return;
    const end=node.getBoundingClientRect();
    if(!end.height||end.y<0||end.y>innerHeight)return;
    node.animate([{transform:'translate('+(start.x-end.x)+'px,'+(start.y-end.y)+'px) scale('+start.height/end.height+')',transformOrigin:'left top'},
      {transform:'none',transformOrigin:'left top'}],{duration:285,easing:ease});
  });
  function success(el){
    if(!el||!motion())return;
    el.querySelector('.draw-check')?.remove();
    const mark=document.createElement('span');
    mark.className='draw-check';mark.setAttribute('aria-hidden','true');
    mark.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2"><circle cx="12" cy="12" r="10" pathLength="1"/><path d="m7 12 3 3 7-7" pathLength="1"/></svg>';
    el.prepend(mark);
    setTimeout(()=>mark.remove(),2200);
  }
  function celebrate(el){
    if(!el||!motion())return;
    const rect=el.getBoundingClientRect();
    for(let i=0;i<8;i++){
      const dot=document.createElement('span'),x=(i-3.5)*12;
      dot.className='task-spark';dot.setAttribute('aria-hidden','true');
      dot.style.left=rect.left+rect.width/2+'px';dot.style.top=rect.top+rect.height/2+'px';
      document.body.append(dot);
      dot.animate([{transform:'scale(.4)'},{transform:'translate('+x*.5+'px,'+(-26-i%3*8)+'px)'},{transform:'translate('+x+'px,5px) scale(0)'}],{duration:360,easing:'ease-in-out'}).finished.then(()=>dot.remove());
    }
  }
  async function collapse(row){
    if(!motion()||!row)return;
    const first=row.getBoundingClientRect(),siblings=[...row.parentElement.children].slice([...row.parentElement.children].indexOf(row)+1,17);
    await row.animate([{clipPath:'inset(0)'},{clipPath:'inset(50% 0)',opacity:0}],{duration:145,easing:ease}).finished.catch(()=>{});
    if(!row.isConnected)return;
    row.hidden=true;
    await Promise.allSettled(siblings.map(node=>node.animate([{translate:'0 '+first.height+'px'},{translate:'0 0'}],{duration:150,easing:ease}).finished));
  }
  window.siteopsMotion={success,celebrate,collapse};
  document.addEventListener('siteops:form-saved',e=>success(document.getElementById(e.detail)?.querySelector('[role=status]')));
  document.addEventListener('input',e=>{
    const f=e.target;
    if(!f.matches('input[required]:not([type=hidden]),input[pattern],textarea[required],input[type=email],input[type=url]')||!f.willValidate)return;
    f.classList.toggle('meets-requirements',Boolean(f.value)&&f.validity.valid);
  });
  // Scope the toolbar to editable studio text. Never read credentials or make requests.
  let toolbar;
  function dismiss(){toolbar?.remove();toolbar=null;}
  document.addEventListener('selectionchange',()=>{
    const field=document.activeElement;
    if(!field?.matches('.suite textarea:not([readonly]),#suite-prompt')||field.selectionStart===field.selectionEnd)return dismiss();
    dismiss();
    const rect=field.getBoundingClientRect();
    toolbar=document.createElement('div');toolbar.className='text-selection-actions';
    toolbar.innerHTML='<button type="button">Kopieren</button><button type="button">Alles auswählen</button>';
    toolbar.onpointerdown=e=>e.preventDefault();
    toolbar.firstElementChild.onclick=async()=>{
      const action=toolbar.firstElementChild;
      try{await navigator.clipboard.writeText(field.value.slice(field.selectionStart,field.selectionEnd));dismiss();}
      catch{action.textContent='Mit Strg+C kopieren';}
    };
    toolbar.lastElementChild.onclick=()=>{field.focus();field.select();};
    document.body.append(toolbar);
    toolbar.style.left=Math.max(8,Math.min(innerWidth-toolbar.offsetWidth-8,rect.x))+'px';
    toolbar.style.top=Math.max(8,Math.min(innerHeight-64,rect.y-54))+'px';
  });
  window.addEventListener('scroll',dismiss,true);
  document.addEventListener('pointerdown',e=>{if(!toolbar?.contains(e.target))dismiss();},true);
  document.addEventListener('keydown',e=>{if(e.key==='Escape')dismiss();});
  const busy=new MutationObserver(records=>{
    for(const {target,attributeName,oldValue} of records){
      if(attributeName==='aria-busy'&&oldValue==='true'&&!target.hasAttribute('aria-busy')&&motion()&&!target.matches('button')){
        const content=target.querySelector('.tablewrap')||target;
        content.animate([{clipPath:'inset(0 75% 0 0 round 5px)'},{clipPath:'inset(0 round 5px)'}],{duration:170,easing:ease});
      }
      if(attributeName==='disabled'&&target.matches('button')){
        if(!target.disabled)target.classList.remove('busy-action');
        else if(target.matches(':focus')||target===lastButton)target.classList.add('busy-action');
      }
    }
  });
  let lastButton;
  document.addEventListener('click',e=>{
    lastButton=e.target.closest('button');
    setTimeout(()=>{lastButton=null;},300);
  },true);
  busy.observe(document.body,{subtree:true,attributes:true,attributeOldValue:true,attributeFilter:['aria-busy','disabled']});
})();

// Give horizontally scrollable tab strips a soft stop without intercepting native scroll.
(() => {
  let drag;
  document.addEventListener('touchstart',e=>{
    const scroller=e.target.closest('.suite-journey,.crm-mobile-columns,nav.ui-tabs,nav.ops-site-tabs');
    if(!scroller || scroller.scrollWidth<=scroller.clientWidth || matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    drag={scroller,x:e.touches[0].clientX};
  },{passive:true});
  document.addEventListener('touchmove',e=>{
    if(!drag)return;
    const {scroller,x}=drag,dx=e.touches[0].clientX-x;
    if((scroller.scrollLeft<=0&&dx>0)||(scroller.scrollLeft+scroller.clientWidth>=scroller.scrollWidth-1&&dx<0)){
      scroller.style.translate=Math.sign(dx)*Math.min(13,Math.sqrt(Math.abs(dx)))+'px';
    }else scroller.style.removeProperty('translate');
  },{passive:true});
  function release(){
    if(!drag)return;
    const {scroller}=drag;drag=null;
    const translate=scroller.style.translate;
    scroller.style.removeProperty('translate');
    if(translate)scroller.animate([{translate},{translate:'0px'}],{duration:225,easing:'cubic-bezier(.15,.55,.3,1.4)'});
  }
  document.addEventListener('touchend',release,{passive:true});
  document.addEventListener('touchcancel',release,{passive:true});
})();
