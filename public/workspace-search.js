// Global quick switcher (Ctrl/Cmd+K) across all SiteOps pages.
(() => {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const typeLabel = { customer: 'Kunde', project: 'Projekt', task: 'Aufgabe', site: 'Website', invoice: 'Rechnung' };
  const routes = {customer:'/billing/customers',project:'/billing',task:'/billing/activity',site:'/websites',invoice:'/billing/invoices'};
  const magnifier='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>';

  const header = document.querySelector('.siteops-topbar') || document.querySelector('.crm-topbar') || document.querySelector('.ops-workspace-bar');
  if (!header) return;
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'workspace-search-trigger';
  trigger.innerHTML = '<span class="workspace-search-icon" aria-hidden="true">' + magnifier + '</span><span>Alles durchsuchen</span><kbd>Strg K</kbd>';
  trigger.setAttribute('aria-label', 'Globale Suche öffnen (Strg+K)');
  // Keep search inside the right-hand topbar actions on both mobile and desktop.
  const actions = header.querySelector('.crm-top-actions, .ops-top-actions');
  if (actions) actions.prepend(trigger);
  else header.appendChild(trigger);

  const dialog = document.createElement('dialog');
  dialog.className = 'workspace-search-dialog';
  dialog.setAttribute('aria-label', 'SiteOps Suche');
  dialog.innerHTML = '<div class="workspace-search-field"><span aria-hidden="true">' + magnifier + '</span>' +
    '<input type="search" id="workspaceSearchInput" placeholder="Kunden, Projekte, Aufgaben, Websites, Rechnungen …"' +
    ' maxlength="90" role="combobox" aria-expanded="false" aria-autocomplete="list" autocomplete="off" aria-label="Alle Bereiche durchsuchen" aria-controls="workspaceSearchResults">' +
    '<button type="button" class="workspace-search-close" aria-label="Schließen">ESC</button></div>' +
    '<div id="workspaceSearchResults" class="workspace-search-results" role="listbox" aria-label="Suchergebnisse">' +
    '<p class="workspace-search-empty">Gib mindestens zwei Zeichen ein, um SiteOps zu durchsuchen.</p></div>' +
    '<div class="workspace-search-footer">↑↓ Auswählen <span>↵ Öffnen</span><span>ESC Schließen</span></div>';
  document.body.appendChild(dialog);

  const input = dialog.querySelector('#workspaceSearchInput');
  const results = dialog.querySelector('#workspaceSearchResults');
  let closing;
  const close = () => {
    if(!dialog.open || closing) return;
    if(matchMedia('(prefers-reduced-motion: reduce)').matches || !dialog.animate) return dialog.close();
    const rect=trigger.getBoundingClientRect(), box=dialog.getBoundingClientRect();
    closing=dialog.animate([{clipPath:'inset(0 round 16px)',translate:'0 0'},
      {clipPath:'inset(0 40% 90% 40% round 20px)',translate:(rect.x+rect.width/2-box.x-box.width/2)+'px '+(rect.y+rect.height/2-box.y-box.height*.05)+'px'}],
      {duration:165,easing:'ease-in-out'});
    closing.onfinish=()=>{closing=null;dialog.close();};
  };
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.querySelector('.workspace-search-close').addEventListener('click', close);
  dialog.addEventListener('click', e => { if (e.target === dialog) close(); });
  let hits = [];
  let selected = 0;
  let generation = 0;
  let debounce,request,latest;

  function choose(index) {
    const url = hits[index]?.url;
    if (!url || !url.startsWith('/')) return;
    close();
    window.location.assign(url);
  }
  function updateActive() {
    input.setAttribute('aria-expanded','true');
    input.setAttribute('aria-activedescendant','workspaceHit'+selected);
    results.querySelectorAll('[data-index]').forEach(button => {
      const active = Number(button.dataset.index) === selected;
      button.classList.toggle('selected', active);
      button.setAttribute('aria-selected', String(active));
    });
  }
  function draw() {
    if (!hits.length) {
      results.innerHTML = '<p class="workspace-search-empty">Keine passenden Einträge gefunden.</p>';
      return;
    }
    results.innerHTML = hits.map((row, index) =>
      '<a role="option" aria-selected="false" id="workspaceHit' + index + '" data-index="' + index +
      '" class="workspace-search-hit" href="' + esc(row.url) + '">' +
      '<span class="workspace-search-hit-icon" aria-hidden="true">' + (document.querySelector('[data-workspace-href="'+routes[row.type]+'"] svg')?.outerHTML || magnifier) + '</span>' +
      '<span class="workspace-search-hit-content"><strong>' + esc(row.title) + '</strong>' +
      '<small>' + esc(row.subtitle) + '</small></span>' +
      '<span class="workspace-search-hit-type">' + esc(typeLabel[row.type] || row.type) + '</span></a>'
    ).join('');
    updateActive();
  }
  function reset() {
    request?.abort();
    if(!dialog.open)latest=null;
    input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-expanded','false');
    clearTimeout(debounce);
    generation++;
    hits = [];
    selected = 0;
    results.innerHTML = '<p class="workspace-search-empty">Gib mindestens zwei Zeichen ein, um SiteOps zu durchsuchen.</p>';
  }
  async function search(term) {
    if(latest?.term===term && performance.now()-latest.time<6000){ hits=latest.hits;draw();return; }
    const run = ++generation; request = new AbortController();
    results.innerHTML = '<p class="workspace-search-empty result-placeholder" role="status">Suche läuft …</p>';
    try {
      const response = await fetch('/api/workspace/search?q=' + encodeURIComponent(term), { credentials: 'same-origin',signal:AbortSignal.any([request.signal,AbortSignal.timeout(10000)]) });
      if (!response.ok) throw Error('HTTP ' + response.status);
      const result = await response.json();
      if (run !== generation || !dialog.open) return;
      hits = Array.isArray(result.results) ? result.results.filter(row=>/^\/(?!\/)/.test(row.url)&&!/[\\\x00-\x1f]/.test(row.url)) : [];
      latest={term,time:performance.now(),hits};
      selected = 0;
      draw();
    } catch (error) {
      if (run !== generation) return;
      results.innerHTML = '<p class="workspace-search-empty is-error">Suche derzeit nicht verfügbar: ' + esc(error.message) + '</p>';
    }
  }
  function open() {
    if (dialog.open) return;
    input.value = '';
    reset();
    const rect=trigger.getBoundingClientRect();
    dialog.style.setProperty('--search-x',rect.x+rect.width/2-innerWidth/2+'px');
    dialog.showModal();
    input.focus();
  }

  trigger.addEventListener('click', open);
  dialog.addEventListener('close', reset);
  input.addEventListener('input', () => {
    const value = input.value.trim();
    reset();
    if (value.length < 2) return;
    debounce = setTimeout(() => search(value), 160);
  });
  dialog.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hits.length) return;
      e.preventDefault();
      selected = (selected + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length;
      updateActive();
      results.querySelector('[data-index="' + selected + '"]')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && hits.length) {
      e.preventDefault();
      choose(selected);
    }
  });
  results.addEventListener('click', e => {
    const link = e.target.closest('[data-index]');
    if (link && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      choose(Number(link.dataset.index));
    }
  });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (dialog.open) close();
      else open();
    }
  });
})();
