import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceNavigation, renderWorkspaceShell } from '../lib/workspace-shell.mjs';
import { readFile } from 'node:fs/promises';

test('navigation groups by workflow, with one destination per tool', () => {
  const links = workspaceNavigation.flatMap(item => item.children || [item]).map(item => item.href);
  assert.equal(links.length, new Set(links).size);
  for (const href of [
    '/hosting',
    '/lorzobase',
    '/coolify',
    '/search-console',
    '/youtube',
    '/calendar-bridge',
    '/video-suite',
    '/mcp-info',
    '/jobs',
    '/updates'
  ])
    assert.ok(links.includes(href));
  const html = renderWorkspaceShell('<h1>Test</h1>', 'Test');
  assert.equal((html.match(/class="siteops-sidebar/g) || []).length, 1);
});
test('settings links target the existing sections and preserve one form implementation', async () => {
  const group = workspaceNavigation.find(item => item.label === 'Einstellungen');
  assert.deepEqual(
    group.children.map(item => item.href),
    [
      '/settings#system',
      '/settings#backups',
      '/settings#defaults',
      '/settings#alerts',
      '/mail-archive',
      '/settings#seo'
    ]
  );
  const script = await readFile(new URL('../public/ops-workspace.js', import.meta.url), 'utf8');
  assert.match(script, /panel\.dataset\.settings/);
  const server = await readFile(new URL('../app.mjs', import.meta.url), 'utf8');
  assert.equal((server.match(/<form id="configForm"/g) || []).length, 1);
  for (const key of ['system', 'backups', 'defaults', 'alerts', 'seo'])
    assert.ok(server.includes('data-settings="' + key + '"'));
  assert.match(script, /hashchange/);
});
test('integration routes remain available and Search Console links to the website context', async () => {
  const app = await readFile(new URL('../app.mjs', import.meta.url), 'utf8');
  assert.ok(app.includes("app.get('/hosting',"));
  assert.ok(app.includes("app.get('/search-console',"));
  assert.match(app, /searchConsoleService.status/);
});
