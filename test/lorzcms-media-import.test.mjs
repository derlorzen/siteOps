import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cmsContentFieldsSchema, cmsMediaImportSchema, createCmsController } from '../lib/lorzcms.mjs';

test('media import accepts only HTTPS sources and plain file names', () => {
  assert.ok(
    cmsMediaImportSchema.safeParse({ items: [{ url: 'https://cdn.example.de/a.jpg', name: 'Hecke.jpg' }] }).success
  );
  assert.equal(
    cmsMediaImportSchema.safeParse({ items: [{ url: 'http://cdn.example.de/a.jpg', name: 'a.jpg' }] }).success,
    false
  );
  assert.equal(
    cmsMediaImportSchema.safeParse({ items: [{ url: 'https://cdn.example.de/a.jpg', name: '../a.jpg' }] }).success,
    false
  );
  assert.equal(cmsMediaImportSchema.safeParse({ items: [] }).success, false);
  assert.ok(cmsContentFieldsSchema.safeParse({ path: '/galerie/', fields: { items: [] } }).success);
  assert.equal(cmsContentFieldsSchema.safeParse({ path: 'galerie', fields: { a: 1 } }).success, false);
  assert.equal(cmsContentFieldsSchema.safeParse({ path: '/', fields: {} }).success, false);
});

test('media import verifies every download before it touches the website', async () => {
  let connected = false;
  const controller = createCmsController({
    q: async () => ({ rows: [{ id: 'inst', site_id: 'site', state: 'ready', version: '3.8.0' }] }),
    db: null,
    getSite: async () => ({ remote_root: '/' }),
    createSite: null,
    listSites: async () => [],
    connectSite: async () => {
      connected = true;
      throw new Error('must not connect');
    },
    encrypt: x => x,
    decrypt: () => ({ key: 'k' }),
    downloadPublic: async () => ({ status: 200, body: Buffer.from('<html>kein Bild</html>') })
  });
  await assert.rejects(
    controller.importMedia('inst', [{ url: 'https://cdn.example.de/a.jpg', name: 'a.jpg' }]),
    /Keine JPG-, PNG- oder WebP-Datei/
  );
  assert.equal(connected, false);
});
