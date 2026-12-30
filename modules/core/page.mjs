import { renderWorkspaceShell } from '../../lib/workspace-shell.mjs';
import { buildInfo } from './config.mjs';
import { esc } from './format.mjs';

export function page(title, body) {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · SiteOps</title><meta name="theme-color" content="#f3f6fa"><meta name="robots" content="noindex,nofollow"><meta name="description" content="${esc(title)} im geschützten SiteOps-Arbeitsbereich."><link rel="apple-touch-icon" href="/assets/siteops-180.png"><link rel="icon" sizes="512x512" href="/assets/siteops-512.png"><link rel="icon" type="image/svg+xml" href="/assets/siteops.svg"><script defer src="/assets/action-approval.js"></script><script defer src="/assets/interaction-states.js"></script><meta name="siteops-build" content="${esc(buildInfo.build)}"><link rel="stylesheet" href="/assets/app.css?v=1.1.0">${title === 'Kunden & Abrechnung' ? '<link rel="stylesheet" href="/assets/crm-app.css"><link rel="stylesheet" href="/assets/ops-workspace.css">' : '<link rel="stylesheet" href="/assets/ops-workspace.css">'}<link rel="stylesheet" href="/assets/siteops-theme.css"><link rel="stylesheet" href="/assets/workspace-search.css"><link rel="stylesheet" href="/assets/build-footer.css"><link rel="stylesheet" href="/assets/workspace-shell.css">${title === 'LorzCMS' ? '<link rel="stylesheet" href="/assets/lorzcms-workspace.css">' : ''}${title === 'Jarvis' ? '<link rel="stylesheet" href="/assets/jarvis.css"><link rel="manifest" href="/assets/jarvis.webmanifest"><link rel="apple-touch-icon" href="/assets/jarvis-icon-192.png">' : ''} </head><body class="${title === 'Kunden & Abrechnung' ? 'crm-mode siteops-workspace' : 'ops-mode siteops-workspace'}">${renderWorkspaceShell(body, title)}<script>
async function siteOpsCopyPrompt(payload,button){
  const old=button?.textContent||'Prompt';
  try{
    if(button)button.textContent='Erzeuge…';
    const r=await fetch('/api/fix-prompt',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}),x=await r.json();
    if(!r.ok)throw new Error(x.message||x.error||JSON.stringify(x));
    try{await navigator.clipboard.writeText(x.prompt);}catch{const ta=document.createElement('textarea');ta.value=x.prompt;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();}
    if(button){button.textContent='✓ Prompt kopiert';setTimeout(()=>button.textContent=old,1800);}
  }catch(e){if(button)button.textContent='✗ '+String(e.message||e).slice(0,80);}
}
function siteOpsTableView(cfg){
  const table=document.getElementById(cfg.tableId);
  if(!table)return;
  const rows=Array.from(table.querySelectorAll('tbody tr[data-row]'));
  const search=cfg.searchId?document.getElementById(cfg.searchId):null;
  const pageSizeEl=cfg.pageSizeId?document.getElementById(cfg.pageSizeId):null;
  const pager=cfg.pagerId?document.getElementById(cfg.pagerId):null;
  let page=1;
  const controls=[search,pageSizeEl,...(cfg.filters||[]).map(f=>document.getElementById(f.id))].filter(Boolean);
  function filtered(){
    const q=String(search?.value||'').trim().toLowerCase();
    return rows.filter(row=>{
      if(q&&!String(row.dataset.search||row.textContent||'').toLowerCase().includes(q))return false;
      for(const f of cfg.filters||[]){
        const el=document.getElementById(f.id),value=String(el?.value||'all');
        if(value&&value!=='all'&&String(row.dataset[f.data]||'')!==value)return false;
      }
      return true;
    });
  }
  function render(){
    const list=filtered(),size=Math.max(1,Number(pageSizeEl?.value||cfg.defaultSize||20)),pages=Math.max(1,Math.ceil(list.length/size));
    if(page>pages)page=pages;
    rows.forEach(row=>row.hidden=true);
    list.slice((page-1)*size,page*size).forEach(row=>row.hidden=false);
    if(pager){
      const from=list.length?(page-1)*size+1:0,to=Math.min(page*size,list.length);
      pager.innerHTML='<span>'+from+'–'+to+' von '+list.length+'</span><div><button type="button" class="ghost" data-prev '+(page<=1?'disabled':'')+'>←</button><strong>Seite '+page+' / '+pages+'</strong><button type="button" class="ghost" data-next '+(page>=pages?'disabled':'')+'>→</button></div>';
      pager.querySelector('[data-prev]')?.addEventListener('click',()=>{page=Math.max(1,page-1);render();});
      pager.querySelector('[data-next]')?.addEventListener('click',()=>{page=Math.min(pages,page+1);render();});
    }
  }
  controls.forEach(el=>el.addEventListener(el.tagName==='INPUT'?'input':'change',()=>{page=1;render();}));
  render();
}
</script><script defer src="/assets/ops-workspace.js"></script><script defer src="/assets/siteops-theme.js"></script><script defer src="/assets/workspace-search.js"></script><script defer src="/assets/build-footer.js"></script></body></html>`;
}
