export function renderLorzoBase() {
  return `<link rel="stylesheet" href="/assets/lorzobase.css">
<div id="lb">
  <div class="lb-top">
    <div><h1>LorzoBase</h1><p id="lb-summary" role="status">Die Instanzen werden geprüft …</p></div>
    <div class="lb-links"><button id="lb-add" type="button" class="ghost">Instanz hinzufügen</button><button id="lb-refresh" type="button" disabled>Jetzt prüfen</button></div>
  </div>
  <div class="lb-toolbar">
    <div id="lb-filters" role="group" aria-label="Instanzen filtern"></div>
    <span id="lb-release"></span>
  </div>
  <div id="lb-message" role="alert"></div>
  <div id="lb-hint"></div>
  <div id="lb-rows" aria-busy="true"></div>
  <div id="lb-candidates"></div>
  <p class="lb-foot">SiteOps prüft überwachte Instanzen alle fünf Minuten im Hintergrund. „Bereit“ bestätigt die Datenbankverbindung über die API. Bei internen Diensten zeigt SiteOps den Zustand des Coolify-Stacks.</p>
  <dialog id="lb-dialog" aria-labelledby="lb-title"></dialog>
</div><script src="/assets/lorzobase.js" defer></script>`;
}
