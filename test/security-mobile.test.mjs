/* global document, innerWidth */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { renderSecurity } from '../lib/security-ui.mjs';

test(
  'security module on slow mobile connection, isolated download and deliberate revocation',
  {
    skip: process.env.RUN_PRODUCT_BROWSER_TESTS !== '1',
    timeout: 60000
  },
  async t => {
    process.env.SITEOPS_TEST_NO_AUTOSTART = '1';
    const { page: layout, db } = await import('../app.mjs');
    t.after(() => db.end());
    const { chromium } = await import('../runner/node_modules/playwright/index.mjs');
    const browser = await chromium.launch({ executablePath: process.env.SUITE_CHROMIUM_EXECUTABLE || undefined });
    t.after(() => browser.close());
    const page = await browser.newPage({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 360, height: 740 },
      reducedMotion: 'reduce'
    });
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: 180000,
      uploadThroughput: 90000
    });
    const actions = [];
    const id = '00000000-0000-4000-8000-000000000001';
    const source = { name: 'Mobiltest', domain: 'mobil.example', id };
    const server = createServer(async (req, res) => {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path === '/security') {
        res.setHeader('content-type', 'text/html;charset=utf-8');
        return res.end(
          layout('Sicherheit', renderSecurity({ days: 1, sources: [source], stats: [], trend: [], logs: [] }))
        );
      }
      if (path === '/api/security/sources/' + id && req.method === 'POST') {
        let data = '';
        for await (const chunk of req) data += chunk;
        const action = JSON.parse(data).action;
        actions.push(action);
        if (action === 'disable') {
          res.writeHead(204);
          return res.end();
        }
        source.enabled = 1;
        res.setHeader('content-type', 'application/octet-stream');
        return res.end('synthetic-private-fixture');
      }
      if (/^\/assets\/[\w.-]+\.(js|css|svg)$/.test(path)) {
        const extension = path.split('.').at(-1);
        const file = await readFile(new URL('../public/' + path.slice(8), import.meta.url)).catch(() => null);
        if (file) {
          res.setHeader(
            'content-type',
            { js: 'application/javascript', css: 'text/css', svg: 'image/svg+xml' }[extension]
          );
          return res.end(file);
        }
      }
      res.setHeader('content-type', 'application/json');
      return res.end('{}');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto('http://127.0.0.1:' + server.address().port + '/security');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.locator('.security-install summary').tap();
    const download = page.waitForEvent('download');
    await page.locator('[data-security=issue]').tap();
    assert.equal((await download).suggestedFilename(), 'siteops-security.php');
    assert.ok(!(await page.content()).includes('synthetic-private-fixture'));
    await page.reload();
    await page.locator('.security-install summary').tap();
    const disable = page.locator('[data-security=disable]');
    await disable.tap();
    assert.deepEqual(actions, ['issue']);
    await disable.focus();
    await page.keyboard.down('Space');
    await page.getByText('Zugang deaktiviert.', { exact: false }).first().waitFor({ timeout: 8000 });
    await page.keyboard.up('Space');
    assert.deepEqual(actions, ['issue', 'disable']);
    assert.deepEqual(errors, []);
  }
);
