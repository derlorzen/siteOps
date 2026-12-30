# SiteOps 2.4 · Sicherheit

Unter **Sicherheit** erscheinen SiteOps und alle Einträge der Websiteverwaltung. Der Filter zählt gemeldete Ereignisse nach Empfangszeit, keine Personen. „Zusätzlich begrenzt“ ist eine Teilmenge. Ein fehlgeschlagener Login kann auch ein Tippfehler sein. Die letzten 100 Meldungsgruppen werden angezeigt. Stündlich werden abgelaufene Gruppen nach 30 Tagen in Blöcken von 20.000 entfernt. Die Datenbank enthält für diese Statistik weder Rohpfade noch Besucheradressen. Der normale Hosting-Betrieb und das separate administrative Auditprotokoll haben eigene Aufbewahrungsregeln.

## Anschluss

1. Website auswählen, „Modul verwalten“ öffnen und die Erstellung freigeben. Die einmalig erzeugte PHP-Datei enthält einen widerrufbaren, nur zum Melden berechtigten Schlüssel. Bei Verlust den Zugang erneuern und die alte Datei ersetzen. Schlüssel und Datei aus Quellcodeverwaltung, Chat und öffentlich erreichbaren Verzeichnissen heraushalten.
2. LorzCMS ab 3.9.0 lädt die Datei aus `config/siteops-security.php`. Andere PHP-Websites laden sie per `require_once` aus einem privaten Pfad. PHP 8.3, cURL, ein schreibbarer privater Ordner und ausgehendes HTTPS sind erforderlich. Die Datei enthält das Modul bereits. Alte Installationen werden nicht automatisch verändert.
3. Website normal aufrufen und nach wenigen Sekunden den Status aktualisieren. Bei aktiver Nutzung erfolgt alle sechs Stunden ein Lebenszeichen. Nach 24 Stunden ohne Meldung erscheint ein Hinweis. Webserver, CDN und Firewall können Anfragen abweisen, bevor PHP startet. Das PHP-Modul meldet abgelehnte Anfragen und greift nicht in die Seitenantwort ein.
4. Zum Abschalten in SiteOps deaktivieren und die lokale Einbindung sowie die private Konfiguration und die zugehörige Zählerdatei entfernen. Ein bestätigter Schlüsselwechsel sperrt die alte Datei sofort.

## Andere Serverplattformen

Die Website kann statt der PHP-Datei einen eigenen serverseitigen Sender verwenden. Der Endpunkt `POST /security/report` erwartet HTTPS, `Content-Type: application/json` und einen websitespezifischen Bearer-Zugang. Kein Browser-Skript und kein Dashboard-Cookie. Eine Meldung umfasst maximal 1024 Bytes. Die Website ergibt sich ausschließlich aus dem Zugang. Beispiel mit fiktiver Batch-ID.

```json
{"batch":"40d10354fb4318be62417db20ff901ee","counts":{"config":3,"archive":1,"admin":2,"login":1,"tripwire":0,"limited":2}}
```

Pro Batch eine zufällige ID aus 16 Bytes als 32 kleine Hexziffern generieren. Bei unklarer Übertragung dieselbe ID wiederholen. Die Kombination aus Quelle und ID wird einmal gezählt. `204` bestätigt den Eingang, `401` verlangt eine Überprüfung des Anschlusses. Bei `429` die Wartezeit beachten. Die zulässigen Zähler sind ganze Zahlen von 0 bis 100.000. Ein leeres Objekt unter `counts` ist ein Lebenszeichen. Keine Rohdaten senden. Das PHP-Modul sammelt lokal und sendet höchstens einmal pro Minute bei einem Websiteaufruf. Die nächsten Anfragen lösen Wiederholungen aus. Ein unerreichbarer Empfänger hält die Zielseite nicht dauerhaft auf.

## Betrieb und Rückkehr zur vorherigen Version

- Die interne Erfassung puffert Ereignisse bis zu 15 Sekunden im Prozess. Bei abruptem Abbruch können letzte Treffer fehlen. Alarme verwenden die vorhandene E-Mail- oder Webhook-Konfiguration. Der Versand realer Testalarme ist kein Bestandteil der Tests.
- Die neue Migration legt zwei Tabellen an. Die vorige Anwendung ignoriert sie. Zum Rückbau der Codeversion den Merge mit `git revert -m 1 MERGE_SHA` auf einem aktuellen Branch rückgängig machen, reguläre Tests ausführen und über den Releasepfad veröffentlichen. Keine Tabellen löschen.
- `bash scripts/database-recovery.sh backup` benötigt eine private MySQL-Optionsdatei in `SITEOPS_MYSQL_CNF`, `SITEOPS_DB_NAME`, einen geprüften öffentlichen GPG-Empfänger per `SITEOPS_RECIPIENT` und ein persistentes, zugriffsbeschränktes `SITEOPS_BACKUP_DIR`. Nur auf einem dafür eingerichteten Backup-Host nächtlich einplanen. Anwendungsschlüssel separat sichern.
- `bash scripts/database-recovery.sh verify ARCHIV` entschlüsselt in einem getrennten Wiederherstellungsumfeld per GPG und prüft den Import in einer temporären, netzisolierten MySQL-8-Instanz mit Docker. Genügend Arbeitsspeicher für die Datenbank einplanen. Niemals den Produktionsserver als Wiederherstellungsziel verwenden. Das Skript richtet keine automatische Sicherung ein.
