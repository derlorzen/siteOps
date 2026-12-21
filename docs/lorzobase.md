# LorzoBase in SiteOps

Unter **Integrationen → LorzoBase** zeigt SiteOps eine gemeinsame Übersicht. Ohne eigene Liste durchsucht SiteOps die hinterlegten Coolify-Verbindungen nach erkennbaren LorzoBase-Ressourcen. Diese Treffer sind schreibgeschützt. Eingebettete Dienste benötigen unter Umständen eine explizite Zuordnung.

## Instanzen festlegen

Die optionale Laufzeitvariable `SITEOPS_LORZOBASE` enthält die vollständige private Auswahl als JSON-Array oder dessen UTF-8-Base64url-Kodierung. Sie enthält keine Zugangsdaten. Beispiel für zwei verschiedene Installationsarten

```json
[
  {
    "name": "Projekt Nord",
    "server": "vps-1",
    "resource": "https://panel.example.org/project/demo/environment/prod/application/nord",
    "api": "https://api.example.org",
    "note": "Projektverwaltung"
  },
  {
    "name": "Interne Anmeldung",
    "server": "vps-2",
    "resource": "https://panel.example.org/project/demo/environment/prod/service/auth",
    "version": "0.6.0"
  }
]
```

Verwende den vollständigen Link aus der Coolify-Ressourcenliste und nur eigene HTTPS-Origins. Die Panel-Adresse muss zur gespeicherten Coolify-Verbindung passen. Änderungen an der Variablen werden beim nächsten SiteOps-Start geladen. Bei einem internen Container entfällt das Feld `api`. SiteOps öffnet keine Ports. Das optionale Feld `version` dient als beschrifteter Ausgangsstand. Laufzeitwerte und anschließend Image-Tags haben Vorrang. Der Vergleich bezieht sich auf die Paketversion im main-Branch von LorzoBase. Er garantiert keine Kompatibilität der Anwendung mit einem neuen Image.

## Zugang und Betrieb

- Beim Öffnen und bei „Jetzt prüfen“ liest SiteOps Coolify und für öffentliche APIs `/health/ready`. Es gibt keine Hintergrundänderungen. Ein grüner Stack allein belegt keine Umstellung einer Frontend-Domain.
- Pro erreichbarer Instanz unter „MCP verbinden“ einen eigenen LorzoBase-Token hinterlegen. Für Speicher und Sicherungsliste genügen `monitoring:read` und `backup:read`. Die Ansicht enthält keine Dateien, SQL-Daten oder Backup-Fehlermeldungen. Eine separate Anwendungsdatenbank ist in den Angaben nicht enthalten.
- Nur bei Bedarf `backup:create` oder `backup:restore` vergeben. SiteOps zeigt die angebotenen Aktionen an. Jede Aktion ist an die Sitzung und eine einmalige Vorschau gebunden. Je nach Token ist eine zweite Freigabe im LorzoBase-Admin nötig. Vor dem Bestätigen den Instanznamen eingeben. Ein Neustart verwirft offene Vorschauen. Nach Zeitüberschreitungen zuerst den Verlauf prüfen.
- Der Test nutzt eine temporäre Datenbank. Die Wiederherstellung erzeugt eine getrennte Datenbank. Sie schaltet die Produktion nicht um und kopiert keine Storage-Dateien. Die zusätzliche Datenbank anschließend im Zielsystem verwalten.
- Für Updates zuerst die Zielversion im Git-Projekt festlegen und die Kompatibilität prüfen. „Git-Stand ausrollen“ deployt den in Coolify konfigurierten Branch einschließlich aller Änderungen zum Zeitpunkt des Deployments. Benötigt ein innerhalb der letzten Stunde erstelltes und geprüftes LorzoBase-Backup. Weitere Datenbanken separat sichern. Bei einem Coolify-Service den Image-Tag direkt in Coolify verwalten. Abschließend die Laufzeitversion prüfen.
- „Zugang entfernen“ löscht den Token aus den verschlüsselten SiteOps-Einstellungen. Den Token zusätzlich bei LorzoBase widerrufen.
