export function renderLorzoBase() {
  return `<link rel="stylesheet" href="/assets/lorzobase.css">
<div id="lb">
  <div class="lb-top">
    <div><h1>LorzoBase</h1><p id="lb-summary" role="status">Die Instanzen werden geprüft …</p></div>
    <button id="lb-refresh" type="button" disabled>Jetzt prüfen</button>
  </div>
  <div class="lb-toolbar">
    <div id="lb-filters" role="group" aria-label="Instanzen filtern"></div>
    <span id="lb-release"></span>
  </div>
  <div id="lb-message" role="alert"></div>
  <div id="lb-rows" aria-busy="true"></div>
  <p class="lb-foot">„Bereit“ bestätigt die Datenbankverbindung über die API. Bei internen Diensten zeigt SiteOps den Zustand des Coolify-Stacks.</p>
  <dialog id="lb-dialog" aria-labelledby="lb-title"></dialog>
</div><script src="/assets/lorzobase.js" defer></script>`;
}
