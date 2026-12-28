import { json, version } from './lorzobase-inventory.mjs';

const REPO = 'derlorzen/lorzobase';
const HOUR = 3600000;

export function compareVersions(current, latest) {
  if (!version(current) || !version(latest)) return null;
  const a = current.split('.').map(Number),
    b = latest.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

// A GitHub release appears minutes before its image. Offer a version only once the image can
// be pulled. Failed lookups keep the last confirmed version.
export function createReleaseCheck({ http, now = Date.now }) {
  let confirmed = null,
    expires = 0,
    running;
  async function imageExists(tag) {
    const auth = await http('https://ghcr.io/token?scope=repository:' + REPO + ':pull', {
      maxBytes: 32768,
      redirects: 0
    });
    const token = json(auth.body)?.token;
    if (auth.status !== 200 || typeof token !== 'string') return false;
    const manifest = await http('https://ghcr.io/v2/' + REPO + '/manifests/' + tag, {
      maxBytes: 262144,
      redirects: 0,
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json'
      }
    });
    return manifest.status === 200;
  }
  async function lookup() {
    let ok = false;
    try {
      const r = await http('https://api.github.com/repos/' + REPO + '/releases/latest', {
        maxBytes: 524288,
        redirects: 0,
        headers: { Accept: 'application/vnd.github+json' }
      });
      const found = r.status === 200 ? version(String(json(r.body)?.tag_name || '').replace(/^v/, '')) : null;
      if (found && (found === confirmed || (await imageExists(found)))) {
        confirmed = found;
        ok = true;
      }
    } catch {}
    expires = now() + (ok ? HOUR : HOUR / 6);
    return confirmed;
  }
  return () => {
    if (now() < expires) return Promise.resolve(confirmed);
    return (running ??= lookup().finally(() => {
      running = null;
    }));
  };
}
