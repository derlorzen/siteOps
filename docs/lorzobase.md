# LorzoBase in SiteOps

Unter **Infrastruktur → LorzoBase** zeigt SiteOps alle eingetragenen Instanzen, prüft sie im Hintergrund und verschickt Alarme. Jedes Projekt behält seine eigene LorzoBase-Instanz und Datenbank.

## Instanzen eintragen

- **Instanz hinzufügen:** den vollständigen Link der Anwendung oder des Service aus Coolify einfügen. Die Coolify-Adresse muss zu einer gespeicherten Verbindung gehören.
- **In Coolify gefunden:** SiteOps schlägt Ressourcen vor, die nach LorzoBase aussehen. Vorschläge werden erst nach dem Übernehmen überwacht. Dienste mit neutralem Namen erkennt die Suche unter Umständen nicht.
- **API-Adresse:** eigene öffentliche HTTPS-Adresse ohne Pfad. Bei rein internen Containern leer lassen, dann zählt der Zustand des Coolify-Stacks. SiteOps öffnet keine Ports.
- **Bearbeiten:** Eine geänderte API-Adresse entfernt den gespeicherten MCP-Zugang. Ein Token geht nie an eine andere Adresse.
- **Entfernen:** löscht Eintrag, Token und Verlauf in SiteOps. LorzoBase und Coolify bleiben unverändert.

### Übernahme aus `SITEOPS_LORZOBASE`

Die Variable wird beim ersten Start **einmalig** in die Datenbank übernommen, gespeicherte MCP-Zugänge bleiben gültig. Danach gilt nur noch die Liste in der Oberfläche. Die Variable kann anschließend entfernt werden. Format (JSON-Array oder dessen UTF-8-Base64url-Kodierung, keine Zugangsdaten):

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

## Überwachung und Alarme

| Prüfung | Abstand | Alarm |
| --- | --- | --- |
| Verfügbarkeit | 5 Minuten, nach einem Fehler jede Minute | nach 3 Fehlern in Folge, Wiederholung wie bei Websites, Entwarnung |
| Coolify-Zustand (nur ohne API-Adresse) | 5 Minuten | bei gestörtem Stack, oder wenn 1 Stunde kein Ergebnis vorliegt |
| Backups (nur mit MCP-Zugang) | 30 Minuten | letztes Backup fehlgeschlagen, kein Erfolg innerhalb der eingestellten Stunden (Standard 36), Status 3 Stunden nicht abrufbar |
| Neues Release | 1 Stunde | einmal je Version |

- Alarme gehen an E-Mail und Webhook aus **Einstellungen → Benachrichtigungen**. Mehrere Meldungen einer Runde kommen in einer Nachricht. Schlägt der Versand fehl, versucht SiteOps es nach 15 Minuten erneut.
- Die Version wird mit dem neuesten GitHub-Release verglichen, sobald dessen Image in der Registry abrufbar ist. Das garantiert keine Kompatibilität der Anwendung mit dem neuen Image.
- Hat eine Instanz eine API-Adresse, löst ein gestörter Nebendienst im Coolify-Stack keinen Alarm aus. Er bleibt in der Übersicht sichtbar.
- Messwerte bleiben 30 Tage, Ereignisse ein Jahr. „Überwachen“ abschalten löscht den aktuellen Zustand und offene Alarme, nicht den Verlauf.
- **Grenze:** SiteOps meldet keinen Ausfall des Servers, auf dem es selbst läuft. Dafür ist eine unabhängige Prüfung von außen nötig.

## Zugang und Betrieb

- Die Hintergrundprüfung liest nur. Beim Öffnen und bei „Jetzt prüfen“ liest SiteOps zusätzlich den aktuellen Stand aus Coolify und `/health/ready`. Ein grüner Stack allein belegt keine Umstellung einer Frontend-Domain.
- Pro erreichbarer Instanz unter „MCP verbinden“ einen eigenen LorzoBase-Token hinterlegen. Für Speicher und Sicherungsliste genügen `monitoring:read` und `backup:read`. Die Ansicht enthält keine Dateien, SQL-Daten oder Backup-Fehlermeldungen. Eine separate Anwendungsdatenbank ist in den Angaben nicht enthalten.
- Nur bei Bedarf `backup:create` oder `backup:restore` vergeben. SiteOps zeigt die angebotenen Aktionen an. Jede Aktion ist an die Sitzung und eine einmalige Vorschau gebunden. Je nach Token ist eine zweite Freigabe im LorzoBase-Admin nötig. Vor dem Bestätigen den Instanznamen eingeben. Ein Neustart verwirft offene Vorschauen. Nach Zeitüberschreitungen zuerst den Verlauf prüfen.
- Der Test nutzt eine temporäre Datenbank. Die Wiederherstellung erzeugt eine getrennte Datenbank. Sie schaltet die Produktion nicht um und kopiert keine Storage-Dateien. Die zusätzliche Datenbank anschließend im Zielsystem verwalten.
- Für Updates zuerst die Zielversion im Git-Projekt festlegen und die Kompatibilität prüfen. „Git-Stand ausrollen“ deployt den in Coolify konfigurierten Branch einschließlich aller Änderungen zum Zeitpunkt des Deployments. Benötigt ein innerhalb der letzten Stunde erstelltes und geprüftes LorzoBase-Backup. Weitere Datenbanken separat sichern. Bei einem Coolify-Service den Image-Tag direkt in Coolify verwalten. Abschließend die Laufzeitversion prüfen.
- „Zugang entfernen“ löscht den Token aus den verschlüsselten SiteOps-Einstellungen. Den Token zusätzlich bei LorzoBase widerrufen.
