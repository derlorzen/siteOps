import { readFile } from 'node:fs/promises';

const types = { css: 'text/css', js: 'text/javascript' };
// Ausdrückliche Liste: Nur diese Dateien aus public/ sind ohne Anmeldung abrufbar.
const NO_STORE = [
  'allinkl.js',
  'billing-board.js',
  'billing-navigation.js',
  'billing-workflows.js',
  'billing.js',
  'build-footer.css',
  'build-footer.js',
  'coolify-deployer.js',
  'coolify.js',
  'crm-app.css',
  'crm-app.js',
  'jarvis.css',
  'jarvis.js',
  'lorzcms-workspace.css',
  'lorzcms.js',
  'ops-workspace.css',
  'ops-workspace.js',
  'siteops-theme.css',
  'siteops-theme.js',
  'video-studio.css',
  'video-studio.js',
  'video-suite.css',
  'video-suite.js',
  'workspace-search.css',
  'workspace-search.js',
  'workspace-shell.css'
];
const PLAIN = [
  'action-approval.js',
  'ai-usage.js',
  'analytics.css',
  'analytics.js',
  'interaction-states.js',
  'product-workspace.js',
  'project-review.js',
  'search-console.css',
  'search-console.js',
  'security-center.js',
  'website-files.js',
  'website-rows.js',
  'youtube.css',
  'youtube.js'
];
const publicFile = (name, encoding) => readFile(new URL('../../public/' + name, import.meta.url), encoding);

export function registerAssetRoutes(app) {
  const serve = (name, headers = {}, type = types[name.split('.').at(-1)]) =>
    app.get('/assets/' + name, async (_req, reply) =>
      reply
        .type(type)
        .headers(headers)
        .send(await publicFile(name, type === types.css || type === types.js ? 'utf8' : undefined))
    );
  serve('app.css', { 'Cache-Control': 'no-store, max-age=0' });
  for (const name of NO_STORE) serve(name, { 'Cache-Control': 'no-store' });
  for (const name of PLAIN) serve(name);
  serve('jarvis-sw.js', { 'Service-Worker-Allowed': '/jarvis', 'Cache-Control': 'no-cache' });
  serve('jarvis.webmanifest', {}, 'application/manifest+json');
  for (const size of [192, 512]) serve('jarvis-icon-' + size + '.png', {}, 'image/png');
}
