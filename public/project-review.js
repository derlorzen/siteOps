(() => {
  const $ = id => document.getElementById(id),
    notice = $('reviewNotice');
  async function send(url, body, token) {
    const r = await fetch(url, {
      method: body ? 'POST' : 'DELETE',
      credentials: token ? 'omit' : 'same-origin',
      headers: body ? { 'content-type': 'application/json', ...(token ? { 'x-project-review': token } : {}) } : {},
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await r.json();
    if (!r.ok) throw Error(data.message || 'Anfrage fehlgeschlagen.');
    return data;
  }
  if ($('sharedProject')) {
    const token = location.hash.slice(1);
    history.replaceState(null, '', location.pathname);
    async function load(response) {
      $('reviewDecisions').hidden = true;
      try {
        const item = await send('/project-review/read', { response }, token);
        $('reviewText').textContent = item.content;
        notice.textContent = item.response
          ? 'Deine Rückmeldung · ' + item.response
          : 'Bitte prüfe den Stand. Die Rückmeldung kann nur einmal abgegeben werden.';
        $('reviewDecisions').hidden = !!item.response;
      } catch (error) {
        notice.textContent = error.message;
      }
    }
    for (const b of document.querySelectorAll('[data-response]'))
      b.onclick = () => {
        if (confirm(b.textContent + '?')) load(b.dataset.response);
      };
    load();
    return;
  }
  const form = $('reviewForm'),
    preview = $('reviewPreview'),
    create = $('shareReview'),
    link = $('reviewLink');
  let keys;
  form.onchange = () => {
    create.hidden = preview.hidden = true;
  };
  form.onsubmit = async e => {
    e.preventDefault();
    notice.textContent = '';
    form.onchange();
    keys = new FormData(form).getAll('entry');
    if (!keys.length) {
      notice.textContent = 'Bitte mindestens eine Zeile auswählen.';
      return;
    }
    try {
      preview.textContent = (await send(location.pathname, { keys })).content;
      preview.hidden = create.hidden = false;
    } catch (error) {
      notice.textContent = error.message;
    }
  };
  create.onclick = async () => {
    create.disabled = true;
    try {
      const result = await send(location.pathname, { keys, preview: preview.textContent });
      link.value = location.origin + '/project-review#' + result.token;
      link.hidden = false;
      link.select();
      notice.textContent = 'Link jetzt kopieren. Er wird nur einmal angezeigt. Zum Widerrufen diese Seite neu laden.';
      create.hidden = true;
      form.hidden = true;
      $('revokeReview')?.closest('section').setAttribute('hidden', '');
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      create.disabled = false;
    }
  };
  $('revokeReview')?.addEventListener('click', async () => {
    try {
      await send(location.pathname);
      location.reload();
    } catch (error) {
      notice.textContent = error.message;
    }
  });
})();
