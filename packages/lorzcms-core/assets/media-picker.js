(() => {
  let control;
  let kind = 'image';
  let images = [];
  let videoLimit = 0;
  const copy = {
    image: {
      title: 'Foto auswählen',
      search: 'Fotos suchen',
      upload: 'Neues Foto hochladen (JPG, PNG, WebP; bis 10 MB)',
      accept: 'image/jpeg,image/png,image/webp',
      found: n => n + ' Fotos gefunden. Die Auswahl wird beim Speichern des Inhalts übernommen.',
      empty: 'Keine Fotos gefunden. Sie können ein neues Foto hochladen.',
      loading: 'Fotos werden geladen …',
      uploading: 'Foto wird hochgeladen …',
      tooLarge: () => 'Das Foto ist größer als 10 MB.'
    },
    video: {
      title: 'Video auswählen',
      search: 'Videos suchen',
      upload: 'Neues Video hochladen (MP4, WebM oder MOV)',
      accept: 'video/mp4,video/webm,video/quicktime',
      found: n => n + ' Videos gefunden. Die Auswahl wird beim Speichern des Inhalts übernommen.',
      empty: 'Keine Videos gefunden. Sie können ein neues Video hochladen.',
      loading: 'Videos werden geladen …',
      uploading: 'Video wird hochgeladen …',
      tooLarge: () => 'Das Video ist größer als ' + Math.floor(videoLimit / 1048576) + ' MB.'
    }
  };
  const dialog = document.createElement('dialog');
  dialog.className = 'image-picker-dialog';
  dialog.innerHTML =
    '<div class="image-picker-heading"><h2 data-picker-title></h2><button type="button" class="secondary" data-close-picker>Schließen</button></div><label class="field"><span data-picker-search-label></span><input type="search" data-image-search placeholder="Name oder Dateiname"></label><label class="field"><span data-picker-upload-label></span><input type="file" data-image-upload></label><progress data-picker-progress max="100" value="0" hidden></progress><p role="status" data-picker-status></p><div class="image-picker-grid"></div>';
  document.body.append(dialog);
  const status = dialog.querySelector('[data-picker-status]');
  const search = dialog.querySelector('[data-image-search]');
  const grid = dialog.querySelector('.image-picker-grid');
  const upload = dialog.querySelector('[data-image-upload]');
  const progress = dialog.querySelector('[data-picker-progress]');
  const text = () => copy[kind];
  const apply = url => {
    const input = control.querySelector('[data-image-url]');
    input.value = url;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const preview = control.querySelector('.image-field-preview');
    preview.src = url;
    preview.hidden = !url;
  };
  const render = () => {
    grid.replaceChildren();
    const query = search.value.toLocaleLowerCase('de');
    const matches = images.filter(image => image.name.toLocaleLowerCase('de').includes(query));
    matches.forEach(image => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'image-picker-option';
      let preview;
      if (kind === 'video') {
        preview = document.createElement('video');
        preview.src = image.url + '#t=0.1';
        preview.preload = 'metadata';
        preview.muted = true;
        preview.playsInline = true;
      } else {
        preview = document.createElement('img');
        preview.src = image.url;
        preview.alt = '';
        preview.loading = 'lazy';
      }
      const label = document.createElement('span');
      label.textContent = image.name;
      button.append(preview, label);
      button.addEventListener('click', () => {
        apply(image.url);
        dialog.close();
      });
      grid.append(button);
    });
    status.textContent = matches.length ? text().found(matches.length) : text().empty;
  };
  const send = payload =>
    new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('POST', '/admin/media-picker/');
      request.withCredentials = true;
      request.setRequestHeader('Accept', 'application/json');
      request.upload.addEventListener('progress', event => {
        if (!event.lengthComputable) return;
        progress.hidden = false;
        progress.value = Math.round((event.loaded / event.total) * 100);
      });
      request.addEventListener('load', () => {
        let body = {};
        try {
          body = JSON.parse(request.responseText);
        } catch {
          body = {};
        }
        if (request.status >= 200 && request.status < 300) resolve(body);
        else reject(new Error(body.error || 'Hochladen fehlgeschlagen. Bitte Dateiformat, Größe und Zugriffsrechte prüfen.'));
      });
      request.addEventListener('error', () => reject(new Error('Verbindung unterbrochen. Bitte erneut versuchen.')));
      request.send(payload);
    });
  document.addEventListener('click', async event => {
    const opener = event.target.closest('[data-open-image-picker]');
    const clearer = event.target.closest('[data-clear-image]');
    if (clearer) {
      control = clearer.closest('[data-image-control]');
      apply('');
      return;
    }
    if (!opener) return;
    control = opener.closest('[data-image-control]');
    kind = control.dataset.mediaKind === 'video' ? 'video' : 'image';
    dialog.setAttribute('aria-label', text().title);
    dialog.querySelector('[data-picker-title]').textContent = text().title;
    dialog.querySelector('[data-picker-search-label]').textContent = text().search;
    dialog.querySelector('[data-picker-upload-label]').textContent = text().upload;
    upload.accept = text().accept;
    search.value = '';
    images = [];
    grid.replaceChildren();
    progress.hidden = true;
    dialog.showModal();
    search.focus();
    status.textContent = text().loading;
    try {
      const response = await fetch('/admin/media-picker/?kind=' + kind, {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) throw new Error('Die Mediathek konnte nicht geladen werden. Bitte Zugriffsrechte prüfen.');
      const body = await response.json();
      images = body.images;
      videoLimit = body.video_limit || 0;
      render();
    } catch (error) {
      status.textContent = error.message;
    }
  });
  dialog.querySelector('[data-close-picker]').addEventListener('click', () => dialog.close());
  search.addEventListener('input', render);
  upload.addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    const limit = kind === 'video' ? videoLimit : 10 * 1024 * 1024;
    if (limit && file.size > limit) {
      status.textContent = text().tooLarge();
      event.target.value = '';
      return;
    }
    const uploadControl = control;
    const payload = new FormData();
    payload.set('file', file);
    payload.set('kind', kind);
    payload.set('csrf', document.querySelector('input[name="csrf"]').value);
    event.target.disabled = true;
    progress.value = 0;
    status.textContent = text().uploading;
    try {
      const media = await send(payload);
      images.unshift(media);
      if (dialog.open && control === uploadControl) {
        apply(media.url);
        dialog.close();
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      event.target.disabled = false;
      event.target.value = '';
      progress.hidden = true;
    }
  });
})();
