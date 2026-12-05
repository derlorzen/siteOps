# LorzCMS Core

Shared PHP core, administration assets and runtime. Website-specific code stays in
the installation's `projects/`; configuration, databases and media stay outside
the public document root. Imported from the project's MIT-licensed SiteCMS 3.2
core. This directory retains that MIT license; SiteOps has its own license.

To produce a release, update `version.json`, run `npm run cms:build`, then import
the generated JSON from the authenticated SiteOps LorzCMS page. Versions are
immutable after import. Schema 1 is the existing additive CMS schema. Renaming or
dropping a table/column requires a new migration and an explicit compatibility
policy before a release may be accepted. The current deployment agent rejects
schema versions other than 1.

Core 3.4 adds reusable header/footer partials and four page layouts. See
[CMS template guide](../../docs/CMS-TEMPLATES.md) for styling, per-page selection,
project extension hooks and compatibility when rolling back to an older core.

## Datenschutz und Cookies

Unter **Verwaltung → Datenschutz & Cookies** lassen sich veröffentlichte Impressums- und Datenschutzseiten für die Installation auswählen. Ohne Vorgabe werden veröffentlichte Standardpfade aus dem CMS erkannt. Bei individuellen Projekt-Routen kann ihr öffentlicher Pfad ausdrücklich hinterlegt werden (zum Beispiel `/impressum.html`). Optionale Kategorien sind ab Werk deaktiviert.

Optionale, lokal bereitgestellte Skripte werden nur aus bewusst markierten Platzhaltern geladen, zum Beispiel `<script type="text/plain" data-lorzcms-consent="statistics" data-src="/assets/statistics.js"></script>`. Die Kategorie muss im CMS aktiviert sein. Solche Skripte und optionale Ressourcen dürfen nicht zusätzlich unmittelbar im Seitentemplate geladen werden. Die Auswahl gilt für die jeweilige Origin und Version der Einstellungen. Beim Widerruf lädt die Seite ohne die widerrufenen Skripte neu. Falls ein Dienst Browserdaten setzt, muss seine Integration die dafür erforderliche Bereinigung separat vorsehen.

Ab 3.7.0 kann unter **Datenschutz & Cookies** eine selbst betriebene Umami-Instanz (Adresse und Website-ID) eingetragen werden. Sie lädt nur nach Einwilligung in „Statistik“; die CSP wird nur für diese Origin erweitert.

## Videos in der Mediathek (ab 3.8.0)

Die Mediathek nimmt zusätzlich Videos als MP4, WebM oder MOV an. Die Obergrenze ist 200 MB bzw. das kleinere PHP-Limit des Hosters (`upload_max_filesize`, `post_max_size`); die Verwaltung zeigt den wirksamen Wert an. `/media/…` liefert Dateien mit `Accept-Ranges` und beantwortet Byte-Range-Anfragen (206/416), damit Videos auf iPhone und iPad abspielen und springen können.

Neue Feldart `video` (auch in `rows`-Spalten): Auswahl- und Upload-Dialog wie bei Bildern, mit Fortschrittsanzeige. Erlaubt sind `/media/…`-Adressen und HTTPS-URLs.

JPG-Fotos werden beim Hochladen nach der EXIF-Ausrichtung gedreht und ohne Metadaten (z. B. GPS) neu gespeichert; Fotos mit mehr als 2400 px Kantenlänge werden verkleinert. Ohne GD oder bei zu wenig Arbeitsspeicher bleibt die Originaldatei unverändert.

Projekte können mit `'frame_sources' => ['https://www.youtube-nocookie.com']` feste HTTPS-Origins für `frame-src` freigeben, etwa für einen Klick-zum-Laden-Player. Ohne Angabe bleiben Einbettungen gesperrt.
