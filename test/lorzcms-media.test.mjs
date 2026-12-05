import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const php = process.env.SITEOPS_PHP || 'php';
const ini = process.env.SITEOPS_PHP_INI ? ['-c', process.env.SITEOPS_PHP_INI] : [];
const available =
  spawnSync(php, [...ini, '-r', "exit(PHP_VERSION_ID>=80300 && extension_loaded('pdo_sqlite') ? 0 : 1);"], {
    windowsHide: true
  }).status === 0;
if (process.env.CI && !available) throw new Error('Media tests require PHP 8.3 with SQLite.');

test('LorzCMS media: video byte ranges, video fields and opt-in frame sources', { skip: !available }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lorzcms-media-'));
  const port = 18000 + Math.floor(Math.random() * 2000);
  const server = spawn(
    php,
    [...ini, '-S', '127.0.0.1:' + port, fileURLToPath(new URL('./fixtures/media-video.php', import.meta.url))],
    { env: { ...process.env, MEDIA_DIR: directory }, stdio: 'ignore', windowsHide: true }
  );
  t.after(async () => {
    server.kill();
    await rm(directory, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + port;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      await fetch(base + '/checks');
      break;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }

  const full = await fetch(base + '/media');
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal((await full.arrayBuffer()).byteLength, 10000);

  const part = await fetch(base + '/media', { headers: { Range: 'bytes=100-199' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 100-199/10000');
  const bytes = new Uint8Array(await part.arrayBuffer());
  assert.equal(bytes.length, 100);
  assert.equal(bytes[0], 100);
  assert.equal(bytes[99], 199);

  const suffix = await fetch(base + '/media', { headers: { Range: 'bytes=-10' } });
  assert.equal(suffix.status, 206);
  assert.equal(suffix.headers.get('content-range'), 'bytes 9990-9999/10000');

  const open = await fetch(base + '/media', { headers: { Range: 'bytes=9000-' } });
  assert.equal(open.headers.get('content-range'), 'bytes 9000-9999/10000');

  const invalid = await fetch(base + '/media', { headers: { Range: 'bytes=20000-' } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), 'bytes */10000');

  const checks = await (await fetch(base + '/checks')).json();
  assert.equal(checks.media, '/media/' + 'a'.repeat(32));
  assert.equal(checks.https, 'https://example.de/a.mp4');
  assert.equal(checks.rejected, true);
  assert.ok(!checks.csp_plain.includes('frame-src'));
  assert.match(checks.csp_frames, /; frame-src https:\/\/www\.youtube-nocookie\.com$/);
  assert.ok(!checks.csp_frames.includes('insecure') && !checks.csp_frames.includes('evil'));
});
