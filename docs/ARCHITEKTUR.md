# Aufbau von SiteOps

`app.mjs` ist nur der Einstieg. Der Code liegt an zwei Stellen:

- `modules/<bereich>/` enthält alles zu einem Bereich der Oberfläche: Logik, `routes.mjs`,
  `tools.mjs` (MCP), `actions.mjs` (beides zusammen) und Seiten.
- `lib/` enthält Bausteine, die ihre Abhängigkeiten übergeben bekommen und sich ohne
  Datenbank testen lassen.

| Ordner in `modules/` | Inhalt |
| --- | --- |
| `core` | Konfiguration, Datenbank, Migrationen, Seitengerüst; `services.mjs` baut alle Dienste zusammen |
| `http` | Aufbau der Anwendung, Anmeldung, Assets, Zustandsabfragen, Hintergrundaufgaben |
| `mcp`, `oauth` | MCP-Server mit Tool-Verzeichnis, Anmeldung der KI-Clients |
| `websites`, `backup`, `monitoring`, `synthetics`, `seo`, `analytics` | Verwaltung und Prüfung der Websites |
| `coolify`, `hosting`, `cms` | Coolify und LorzoBase, ALL-INKL, LorzCMS |
| `billing`, `media`, `workspace`, `settings` | Abrechnung, Video und YouTube, Arbeitsübersicht, Einstellungen |

## Neue Funktion

Eine Funktion mit Dashboard-Route und MCP-Tool ist ein Eintrag in `actions.mjs` des Bereichs. Die
Felder stehen in `lib/actions.mjs`. Beispiel:

```js
{
  tool: 'allinkl_ssl_remove',
  description: '…',
  input: z.object({ hostname: z.string() }),
  route: 'DELETE /api/hosting/allinkl/ssl/:hostname',
  request: req => req.params,
  run: ({ hostname }) => sslService.remove(hostname)
}
```

Unterscheiden sich Route und Tool stärker, stehen sie getrennt in `routes.mjs` und `tools.mjs`. Die
Route nennt dann ihr Tool:

```js
app.post('/api/sites', capability('site_register'), handler);
app.post('/api/settings/github-test', dashboardOnly('Warum es dafür kein Tool gibt.'), handler);
```

## Freigaben

Ob eine Aktion im Modus `required` eine Freigabe braucht, steht nur am Tool (`policy` in
`actions.mjs`, `_siteops` in `registerTool`):

| Angabe | Bedeutung |
| --- | --- |
| keine | Änderung mit Freigabe |
| `READ` | nur lesen |
| `LOCAL` | ändert nur Daten in SiteOps, ohne Freigabe |
| `PREPARE` | erstellt eine Vorschau, ohne Freigabe |
| `approval: 'always'` | Freigabe auch im Direktmodus |

Die Route übernimmt die Regel ihres Tools. Eine ändernde `/api`-Route ohne Angabe braucht im Modus
`required` immer eine Freigabe, und `test/capability-coverage.test.mjs` schlägt fehl. Nach Änderungen
`npm run capabilities` ausführen, das erzeugt [UI-MCP-COVERAGE.md](UI-MCP-COVERAGE.md).

## Hintergrundaufgaben

`modules/http/workers.mjs` listet alles, was SiteOps ohne Anfrage tut. Die Angaben (`name`, `every`,
`run`, `lock`, `atStart`) stehen beim jeweiligen Dienst, die Ausführung übernimmt `lib/scheduler.mjs`:

- Die Pause beginnt nach dem Ende einer Runde. Runden derselben Aufgabe überschneiden sich nie.
- Mit `lock` arbeitet immer nur ein SiteOps-Prozess, auch während eines Rollouts.
- Ein Fehler beendet weder SiteOps noch andere Aufgaben. Die Pause verdoppelt sich, höchstens auf
  fünf Minuten oder die normale Pause, falls diese länger ist.
- Bei `SIGTERM` starten keine neuen Runden. Laufende bekommen fünf Sekunden Zeit.

Für einzelne Aufträge, die immer wieder scheitern, gibt es `createBackoff`. SSL-Zertifikate nutzen es:
erneuter Versuch nach 1, 2, 4 … Minuten, höchstens alle sechs Stunden.
