import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);

// The entry file and every area as one text, for tests that check wiring in the source.
export async function applicationSource() {
  const files = (await readdir(new URL('modules/', root), { recursive: true })).filter(x => x.endsWith('.mjs')).sort();
  const parts = await Promise.all(
    ['app.mjs', ...files.map(x => 'modules/' + x)].map(x => readFile(new URL(x, root), 'utf8'))
  );
  return parts.join('\n');
}
