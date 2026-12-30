import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { routeNeedsApproval } from '../lib/capability-route.mjs';
process.env.SITEOPS_TEST_NO_AUTOSTART = '1';
// The matrix describes the approval boundary itself, also where direct mode lifts it.
process.env.SITEOPS_APPROVAL_MODE = 'required';

export async function collectCapabilities() {
  const { buildApplication, mcpServer, db } = await import('../app.mjs');
  const routes = [];
  const app = await buildApplication({
    initialize: false,
    routeObserver: route => {
      if (route.url.startsWith('/api/') && route.method !== 'HEAD')
        routes.push({ method: route.method, path: route.url, siteops: route.config?.siteops });
    }
  });
  try {
    const tools = mcpServer().siteopsCapabilities();
    const byName = new Map(tools.map(tool => [tool.name, tool]));
    const missing = [],
      rows = routes.map(({ siteops: entry, ...route }) => {
        const key = route.method + ' ' + route.path;
        if (!entry) {
          missing.push(key);
          return { ...route, status: 'missing', tools: [] };
        }
        for (const tool of entry.tools) if (!byName.has(tool)) missing.push(key + ' → ' + tool);
        if (!entry.tools.length && !entry.reason) missing.push(key + ' → unreviewed exception');
        const mapped = entry.tools.map(name => byName.get(name)).filter(Boolean);
        return {
          ...route,
          module: mapped[0]?.module || route.path.split('/')[2],
          tools: entry.tools,
          service: [...new Set(mapped.map(tool => tool.service))].join(', ') || 'Dashboard-Administration',
          ui: mapped[0]?.ui || entry.ui || '/mcp-info',
          access: mapped.some(tool => tool.access === 'write')
            ? 'write'
            : mapped.length
              ? 'read'
              : ['GET', 'HEAD'].includes(route.method)
                ? 'read'
                : 'write',
          approval:
            !['GET', 'HEAD'].includes(route.method) &&
            routeNeedsApproval(entry, {
              approvalMode: 'required',
              toolNeedsApproval: name => byName.get(name)?.approval
            }),
          status: entry.tools.length ? 'mapped' : 'ui_only',
          reason: entry.reason || ''
        };
      });
    return { rows, tools, missing };
  } finally {
    await app.close();
    await db.end();
  }
}
const cell = value =>
  String(value ?? '')
    .replaceAll('|', '\\|')
    .replaceAll('\n', ' ');
async function generate() {
  const data = await collectCapabilities();
  if (data.missing.length) throw Error('Routes without a valid declaration:\n' + data.missing.join('\n'));
  const referenced = new Set(data.rows.flatMap(row => row.tools));
  const lines = [
    '# UI-/MCP-Abdeckungsmatrix',
    '',
    'Automatisch aus den tatsächlichen Fastify-Routen, der zentralen MCP-Registrierung und der Angabe an jeder Route (`lib/capability-route.mjs`) erzeugt. Neu erzeugen: `npm run capabilities`. API-Routen ohne Angabe sowie nicht existierende MCP-Tools lassen den Abdeckungstest fehlschlagen.',
    '',
    `Bestand: ${data.rows.length} API-Funktionen, ${data.tools.length} MCP-Tools, ${data.rows.filter(row => row.status === 'ui_only').length} begründete Dashboard-Ausnahmen. „Zugeordnet“ bezeichnet fachliche Adapterabdeckung, keine erfolgreiche Live-Prüfung eines externen Providers oder Clients.`,
    '',
    'Die UI-Funktion wird durch API-Methode und Pfad eindeutig bezeichnet. Der UI-Einstieg und Service benennen ihren Arbeitskontext. Bei zusammengesetzten Abläufen können mehrere Tool-Aufrufe erforderlich sein. Einzelne Credential- und Binärtransferwege bleiben bewusst im Dashboard. Die Spalte Freigabe beschreibt den Modus `required`; im Direktmodus entfällt die zusätzliche Freigabe, außer beim Zurücksetzen einer Rechnung.',
    '',
    '| Modul | UI-Einstieg / Funktion | Geschäftsprozess / Service | API | MCP | Recht | Freigabe | Stand | Abweichung |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...data.rows
      .sort((a, b) => (a.module + a.path + a.method).localeCompare(b.module + b.path + b.method))
      .map(
        row =>
          `| ${cell(row.module)} | ${cell(row.ui)} | ${cell(row.service)} | ${cell(row.method + ' ' + row.path)} | ${cell(row.tools.join(', ') || '–')} | ${row.access === 'write' ? 'Ändern' : 'Lesen'} | ${row.approval ? 'Gebundene Freigabe' : row.status === 'ui_only' ? 'Dashboard-Entscheidung' : 'Keine zusätzliche'} | ${row.status === 'mapped' ? 'Zugeordnet' : 'Begründete Ausnahme'} | ${cell(row.reason)} |`
      ),
    '',
    '## Zusätzliche fachliche MCP-Aktionen',
    '',
    'Diese Tools ergänzen zusammengesetzte Abläufe oder vorhandene Website-Services; es existiert nicht zwingend ein separater gleichnamiger REST-Endpunkt. Der Arbeitskontext ist ausgewiesen.',
    '',
    '| Tool | Modul | UI-Kontext | Recht | Freigabe | Aufgabe |',
    '| --- | --- | --- | --- | --- | --- |',
    ...data.tools
      .filter(tool => !referenced.has(tool.name))
      .map(
        tool =>
          `| ${cell(tool.name)} | ${cell(tool.module)} | ${cell(tool.ui)} | ${cell(tool.access)} | ${tool.approval ? 'Ja' : 'Nein'} | ${cell(tool.description)} |`
      ),
    ''
  ];
  await writeFile(new URL('../docs/UI-MCP-COVERAGE.md', import.meta.url), lines.join('\n'));
  console.log(
    `${data.rows.length} routes, ${data.tools.length} tools, ${data.rows.filter(row => row.status === 'ui_only').length} explicit exceptions`
  );
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await generate();
