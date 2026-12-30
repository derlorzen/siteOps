// The per-site script is a one-time download. Never store it in DOM or browser storage.
document.querySelector('.security-center')?.addEventListener('click',async event=>{
  const button=event.target.closest('button[data-security]');
  if(!button||button.disabled)return;
  const panel=button.closest('details'),status=panel.querySelector('[role=status]');
  const action=button.dataset.security;
  const buttons=panel.querySelectorAll('button');
  buttons.forEach(b=>b.disabled=true);
  button.setAttribute('aria-busy','true');
  status.textContent='Anschluss wird geprüft …';
  try {
    const response=await fetch('/api/security/sources/'+encodeURIComponent(button.dataset.site),{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action}),signal:AbortSignal.timeout(120000)
    });
    if(response.redirected)throw Error('Bitte erneut anmelden.');
    if(!response.ok)throw Error(response.status===428?'Freigabe abgebrochen.':'Anschluss konnte nicht geändert werden. Ansicht aktualisieren und erneut prüfen.');
    if(action==='disable'){
      status.textContent='Zugang deaktiviert. Entferne die Datei auf dem Webserver.';
    }else{
      if(!response.headers.get('content-type')?.startsWith('application/octet-stream')) throw Error('Download nicht verfügbar. Bitte erneut anmelden.');
      const link=document.createElement('a');
      link.href=URL.createObjectURL(await response.blob());
      link.download='siteops-security.php';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      status.textContent='Download angefordert. Die Datei enthält den privaten Schlüssel. Folge der Einrichtung unter der Liste.';
      document.querySelector('.security-help').open=true;
    }
    const refresh=document.createElement('a');
    refresh.href=location.href;
    refresh.textContent='Verbindung prüfen';
    status.append(' ',refresh);
    panel.closest('li').children[1].textContent=action==='disable'?'Deaktiviert':'Wartet auf erste Meldung';
    buttons.forEach(b=>b.hidden=true);
    refresh.focus({preventScroll:true});
  }catch(error){
    status.textContent=error.name==='TimeoutError'?'Zeitüberschreitung. Bitte den Status neu laden.':error.message;
    buttons.forEach(b=>b.disabled=false);
  }finally{button.removeAttribute('aria-busy');}
});
