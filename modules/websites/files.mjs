import { joinRemote } from '../../lib/crypto.mjs';
import { assertWebsitePath, assertNoRemoteLinks, websitePathAllowed } from '../../lib/website-file-policy.mjs';
import { connectSite } from './connections.mjs';
import { getSite } from './sites.mjs';

export async function listRemote(siteId, path = '') {
  assertWebsitePath(path);
  const site = await getSite(siteId),
    r = await connectSite(site);
  try {
    await assertNoRemoteLinks(r, site.remote_root, path);
    return (await r.list(joinRemote(site.remote_root, path))).filter(
      item => item.type !== 'link' && websitePathAllowed(path + '/' + item.name)
    );
  } finally {
    await r.close();
  }
}
export async function readRemoteText(siteId, path) {
  assertWebsitePath(path);
  const site = await getSite(siteId),
    r = await connectSite(site);
  try {
    await assertNoRemoteLinks(r, site.remote_root, path);
    const b = await r.read(joinRemote(site.remote_root, path));
    if (b.length > 524288) throw Object.assign(new Error('Die Textdatei ist größer als 512 KB.'), { statusCode: 413 });
    if (b.includes(0))
      throw Object.assign(new Error('Diese Datei enthält Binärdaten. Öffne eine Textdatei.'), { statusCode: 415 });
    return b.toString('utf8');
  } finally {
    await r.close();
  }
}
export async function findFiles(siteId, needle, limit = 100) {
  const site = await getSite(siteId),
    remote = await connectSite(site),
    results = [],
    qneedle = String(needle || '').toLowerCase(),
    patterns = Array.isArray(site.exclude_patterns) ? site.exclude_patterns : [];
  const excluded = p => patterns.some(x => p.includes(x));
  async function walk(rel = '') {
    if (results.length >= limit) return;
    for (const e of await remote.list(joinRemote(site.remote_root, rel))) {
      if (results.length >= limit) break;
      const child = rel ? rel + '/' + e.name : e.name;
      if (excluded(child) || !websitePathAllowed(child)) continue;
      if (child.toLowerCase().includes(qneedle)) results.push({ path: child, type: e.type, size: e.size ?? null });
      if (e.type === 'directory') await walk(child);
    }
  }
  try {
    await walk();
    return results;
  } finally {
    await remote.close();
  }
}
export async function searchText(siteId, needle, { maxFiles = 50, maxBytes = 524288 } = {}) {
  const site = await getSite(siteId),
    remote = await connectSite(site),
    matches = [],
    patterns = Array.isArray(site.exclude_patterns) ? site.exclude_patterns : [],
    term = String(needle || '').toLowerCase();
  let scanned = 0;
  const excluded = p => patterns.some(x => p.includes(x));
  async function walk(rel = '') {
    if (scanned >= maxFiles) return;
    for (const e of await remote.list(joinRemote(site.remote_root, rel))) {
      if (scanned >= maxFiles) break;
      const child = rel ? rel + '/' + e.name : e.name;
      if (excluded(child) || !websitePathAllowed(child)) continue;
      if (e.type === 'directory') {
        await walk(child);
        continue;
      }
      if (e.type !== 'file' || Number(e.size || 0) > maxBytes) continue;
      scanned++;
      try {
        const b = await remote.read(joinRemote(site.remote_root, child));
        if (b.includes(0)) continue;
        const txt = b.toString('utf8'),
          idx = txt.toLowerCase().indexOf(term);
        if (idx >= 0)
          matches.push({
            path: child,
            index: idx,
            excerpt: txt
              .slice(Math.max(0, idx - 100), Math.min(txt.length, idx + term.length + 180))
              .replace(/\s+/g, ' ')
          });
      } catch {}
    }
  }
  try {
    await walk();
    return { needle, scanned, matches };
  } finally {
    await remote.close();
  }
}
