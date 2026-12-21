import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { publicHttp } from './coolify-public-http.mjs';
import { createCoolifyClient } from './coolify.mjs';
import { renderLorzoBase } from './lorzobase-ui.mjs';

const hash = v => createHash('sha256').update(v).digest('hex').slice(0, 32);
const version = s => (/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(String(s)) ? String(s) : null);
const uid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const iso = s => (typeof s === 'string' && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : null);
const bytes = n => (/^\d+$/.test(String(n)) && Number.isSafeInteger(Number(n)) ? Number(n) : null);
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode, safeMessage: message });
const json = s => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
function origin(value) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !url.hostname.includes('.')
  )
    throw fail('Öffentliche HTTPS-Adresse ohne Pfad erforderlich.');
  return url.origin;
}

// Private deployment inventory. Only these operator-pinned origins can receive a credential.
export function parseInventory(raw) {
  if (!raw) return [];
  const data = json(raw.trim().startsWith('[') ? raw : Buffer.from(raw, 'base64url').toString('utf8'));
  if (!Array.isArray(data) || data.length > 64) throw fail('Ungültige Instanzliste.');
  const seen = new Set();
  return data.map(item => {
    const url = new URL(item.resource);
    const match = url.pathname.match(/^\/project\/[\w-]+\/environment\/[\w-]+\/(application|service)\/([\w-]{4,191})$/);
    if (
      !match ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !item.name?.trim() ||
      item.name.length > 100
    )
      throw fail('Ungültige Ressource.');
    const base = origin(url.origin),
      api = item.api ? origin(item.api) : null;
    const id = hash(base + '/' + match[1] + '/' + match[2]);
    if (seen.has(id)) throw fail('Doppelte Ressource.');
    seen.add(id);
    return {
      id,
      name: item.name.trim(),
      resource: url.href,
      base,
      api,
      kind: match[1],
      uuid: match[2],
      server: String(item.server || '').slice(0, 90),
      note: String(item.note || '').slice(0, 220),
      configured: version(item.version)
    };
  });
}
export function compareVersions(current, latest) {
  if (!version(current) || !version(latest)) return null;
  const a = current.split('.').map(Number),
    b = latest.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}
function state(raw) {
  const s = String(raw || '').toLowerCase();
  if (/^(exited|stopped|restarting|failed|degraded|paused|dead|unhealthy)|:unhealthy/.test(s)) return 'error';
  if (s === 'running:healthy' || s === 'healthy') return 'healthy';
  return s.startsWith('running') ? 'running' : 'unknown';
}

// Never return a Coolify response or compose document to the browser.
export function resourceInfo(r) {
  const images = [
    ...(Array.isArray(r.applications) ? r.applications : []),
    ...(Array.isArray(r.databases) ? r.databases : [])
  ].map(a => a.image);
  const text = [r.docker_compose_raw, r.docker_compose, r.docker_registry_image_name, ...images]
    .filter(s => typeof s === 'string')
    .join('\n');
  const tag = text.match(/(?:^|\s|\/)lorzobase:v?(\d+\.\d+\.\d+)(?=@|\s|['"}]|$)/im)?.[1];
  return {
    stack: state(r.status),
    image: version(tag),
    postgres: text.match(/\bpostgres:(\d{1,2})(?=[.\s@'"}-]|$)/i)?.[1] || null,
    branch: /^[\w.\/-]{1,90}$/.test(r.git_branch || '') ? r.git_branch : null,
    revision: hash(JSON.stringify([r.uuid, r.updated_at, r.git_repository, r.git_branch, r.git_commit_sha, text]))
  };
}

async function readiness(api, http) {
  if (!api) return { ready: 'internal' };
  const start = Date.now();
  try {
    const r = await http(api + '/health/ready', { redirects: 0, maxBytes: 8192 });
    const body = json(r.body);
    if (r.status === 200 && body?.status === 'ok')
      return { ready: 'ok', ms: Date.now() - start, live: version(body.version) };
    return { ready: 'error', httpStatus: r.status };
  } catch {
    return { ready: 'unreachable' };
  }
}

const actions = ['create_backup', 'verify_backup', 'test_restore_backup', 'restore_backup'];
async function rpc(http, api, token, method, params) {
  const id = randomUUID();
  const r = await http(api + '/mcp', {
    method: 'POST',
    redirects: 0,
    maxBytes: 262144,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
  });
  const data = json(r.body);
  if (r.status !== 200 || data?.id !== id || !data.result || data.result.isError)
    throw fail('LorzoBase-Zugriff prüfen. Modul, Recht oder Freigabe fehlt.', 502);
  return data.result;
}
async function call(http, item, token, name, args = {}) {
  const result = await rpc(http, item.api, token, 'tools/call', { name, arguments: args });
  const t = result.content?.[0]?.text;
  if (typeof t !== 'string') throw fail('Antwort nicht lesbar.', 502);
  return json(t) ?? t;
}
function backupList(list) {
  if (!Array.isArray(list)) return null;
  return list
    .filter(b => uid.test(b?.id))
    .map(b => ({
      id: b.id,
      status: ['ok', 'failed', 'running', 'pending'].includes(b.status) ? b.status : 'unknown',
      finished: iso(b.finishedAt),
      started: iso(b.startedAt),
      verified: iso(b.verifiedAt),
      size: bytes(b.size),
      encrypted: b.encrypted === true
    }))
    .sort((a, b) => String(b.finished || b.started || '').localeCompare(String(a.finished || a.started || '')))
    .slice(0, 30);
}
async function inspect(http, item, token) {
  const result = await rpc(http, item.api, token, 'tools/list', {});
  const tools = new Set(result.tools.map(t => t.name));
  const read = name => (tools.has(name) ? call(http, item, token, name).catch(() => null) : null);
  const [stats, backups] = await Promise.all([read('overview'), read('list_backups')]);
  return {
    actions: actions.filter(name => tools.has(name)),
    backups: backupList(backups),
    dbBytes: bytes(stats?.database_bytes),
    fileBytes: bytes(stats?.storage_bytes),
    version: version(stats?.version)
  };
}
export function createFleet({
  db,
  decrypt,
  storeSetting,
  http = publicHttp,
  makeClient = createCoolifyClient,
  inventory = process.env.SITEOPS_LORZOBASE
}) {
  let items = [],
    configError = false;
  try {
    items = parseInventory(inventory);
  } catch {
    configError = true;
  }
  const pending = new Map(),
    busy = new Set();
  let release,
    expires = 0,
    reading;
  const key = i => 'lorz_' + hash(i.id + '|' + i.api);
  async function secret(i) {
    if (!i.api) return null;
    const [[row]] = await db.query('SELECT setting_value FROM app_settings WHERE setting_key=? AND encrypted=1', [
      key(i)
    ]);
    return row?.setting_value ? decrypt(row.setting_value) : null;
  }
  async function latest() {
    if (Date.now() < expires) return release;
    try {
      const r = await http('https://raw.githubusercontent.com/derlorzen/LorzoBase/main/package.json', {
        maxBytes: 32768,
        redirects: 0
      });
      release = r.status === 200 ? version(json(r.body)?.version) : null;
    } catch {
      release = null;
    }
    expires = Date.now() + (release ? 3600000 : 60000);
    return release;
  }
  async function clients() {
    const [rows] = await db.query(
      'SELECT id,base_url,encrypted_token FROM coolify_connections ORDER BY created_at DESC'
    );
    return rows
      .filter(r => !inventory || items.some(i => i.base === r.base_url))
      .map(r => ({
        base: r.base_url,
        get: () => makeClient({ baseUrl: r.base_url, token: decrypt(r.encrypted_token) })
      }));
  }
  // Bootstrap from Coolify if no private inventory was supplied. Discovered hosts
  // are read-only. Never send a stored credential to an auto-discovered URL.
  async function discover(connections) {
    const found = new Map();
    for (const c of connections) {
      let api;
      try {
        api = c.get();
      } catch {
        continue;
      }
      const [apps, services] = await Promise.all([api.applications().catch(() => []), api.services().catch(() => [])]);
      for (const [kind, resources] of [
        ['application', apps],
        ['service', services]
      ]) {
        if (!Array.isArray(resources)) continue;
        for (const r of resources) {
          if (!/^[\w-]{4,191}$/.test(r?.uuid || '')) continue;
          const images = (Array.isArray(r.applications) ? r.applications : []).map(x => x.image).join(' ');
          const identity = [
            r.name,
            r.git_repository,
            r.docker_compose_location,
            r.docker_registry_image_name,
            images
          ].join(' ');
          if (
            !/\blorzobase\b/i.test(identity) &&
            !/(?:^|\/)lorzobase[:@]/im.test(String(r.docker_compose_raw || r.docker_compose || ''))
          )
            continue;
          const id = hash(c.base + '/' + kind + '/' + r.uuid);
          found.set(id, {
            id,
            name: String(r.name || 'LorzoBase').slice(0, 100),
            kind,
            uuid: r.uuid,
            api: null,
            base: c.base,
            resource: c.base + '/projects',
            server: '',
            note: 'Automatisch erkannt. Für API und Wartung die Ressource in SITEOPS_LORZOBASE hinterlegen.',
            configured: null
          });
        }
      }
    }
    return [...found.values()];
  }
  async function resource(item, connections) {
    for (const c of connections.filter(c => c.base === item.base)) {
      try {
        const client = c.get();
        const r = await client[item.kind](item.uuid);
        if (r.uuid === item.uuid) return { client, data: resourceInfo(r) };
      } catch {}
    }
    return { data: { stack: 'unknown' } };
  }
  async function row(item, connections) {
    const [probe, { data }, token] = await Promise.all([
      readiness(item.api, http),
      resource(item, connections),
      secret(item).catch(() => null)
    ]);
    const extra = token ? await inspect(http, item, token).catch(() => null) : null;
    const current = probe.live || extra?.version || data.image || item.configured;
    const source =
      probe.live || extra?.version ? 'Laufzeit' : data.image ? 'Image' : item.configured ? 'Bei Aufnahme' : 'Unbekannt';
    const status =
      data.stack === 'error' || ['error', 'unreachable'].includes(probe.ready)
        ? 'error'
        : probe.ready === 'ok' || data.stack === 'healthy'
          ? 'healthy'
          : 'unknown';
    return {
      id: item.id,
      name: item.name,
      api: item.api,
      resource: item.resource,
      server: item.server,
      note: item.note,
      kind: item.kind,
      ...data,
      ...probe,
      status,
      current,
      source,
      connected: !!token,
      extra
    };
  }
  async function collect() {
    const [connections, target] = await Promise.all([clients(), latest()]);
    const visible = inventory ? items : await discover(connections);
    const rows = await Promise.all(visible.map(item => row(item, connections)));
    return {
      configError,
      checked: new Date().toISOString(),
      target,
      items: rows.map(r => ({ ...r, update: compareVersions(r.current, target) }))
    };
  }
  function find(id) {
    const i = items.find(a => a.id === id);
    if (!i) throw fail('Unbekannte Instanz.', 404);
    return i;
  }
  async function connect(id, { token, host }) {
    const i = find(id);
    if (
      !i.api ||
      host !== i.api ||
      typeof token !== 'string' ||
      (token !== '' && !/^lorz_mcp_[a-zA-Z0-9._-]{12,500}$/.test(token))
    )
      throw fail('Adresse oder MCP-Token ungültig.');
    if (token)
      await inspect(http, i, token).catch(() => {
        throw fail('MCP-Zugang nicht bestätigt. Bestehende Verbindung bleibt erhalten.');
      });
    await storeSetting(key(i), token, { secret: true });
    return { connected: !!token };
  }
  async function prepare(id, { action, backupId }, actor) {
    const item = find(id);
    if (!actions.includes(action) && action !== 'deploy') throw fail('Unbekannte Aktion.');
    const token = await secret(item);
    if (!token) throw fail('MCP-Zugang fehlt.');
    const extra = await inspect(http, item, token);
    let code,
      approval,
      revision,
      args = {};
    if (action === 'deploy') {
      const { data } = await resource(item, await clients());
      if (item.kind !== 'application' || !data.branch || !data.revision) throw fail('Kein Git-Deployment verfügbar.');
      if (!recent(extra.backups)) throw fail('Zuerst ein neues, geprüftes Backup erstellen.');
      revision = data.revision;
    } else {
      if (!extra.actions.includes(action)) throw fail('Berechtigung fehlt.', 403);
      if (action !== 'create_backup') {
        if (!extra.backups?.some(b => b.id === backupId && b.status === 'ok'))
          throw fail('Kein erfolgreiches Backup gewählt.');
        args = { id: backupId };
        if (action === 'restore_backup') args.target = item.api + '/mcp';
      }
      const result = await call(http, item, token, action, args);
      code = typeof result === 'string' && result.match(/confirmation: "([\w-]{1,40})"/)?.[1];
      if (!code) throw fail('Keine Bestätigung erhalten. Verlauf vor erneutem Versuch prüfen.', 409);
      approval = result.match(/request ([\da-f-]{36})/i)?.[1];
    }
    for (const [k, v] of pending) if (v.until < Date.now() || (v.id === id && v.actor === actor)) pending.delete(k);
    const ticket = randomUUID();
    pending.set(ticket, {
      id,
      actor,
      action,
      args,
      code,
      revision,
      tokenHash: hash(token),
      until: Date.now() + 285000
    });
    return { ticket, action, approval, instance: item.name, backupId: args.id };
  }
  function recent(list) {
    return list?.some(
      b =>
        b.status === 'ok' &&
        [b.finished, b.verified].every(v => v && Date.parse(v) <= Date.now() && Date.now() - Date.parse(v) < 3600000)
    );
  }
  async function execute(id, { ticket, confirm, action }, actor) {
    const item = find(id),
      p = pending.get(ticket);
    if (
      !p ||
      p.id !== id ||
      p.action !== action ||
      p.actor !== actor ||
      p.until < Date.now() ||
      confirm !== item.name ||
      busy.has(id)
    )
      throw fail('Freigabe fehlt, läuft bereits oder ist abgelaufen.', 409);
    pending.delete(ticket);
    busy.add(id);
    try {
      const token = await secret(item);
      if (!token || p.tokenHash !== hash(token)) throw fail('Verbindung geändert.', 409);
      if (p.action === 'deploy') {
        const { client, data } = await resource(item, await clients());
        if (!client || data.revision !== p.revision || !recent((await inspect(http, item, token)).backups))
          throw fail('Stand geändert oder Backup abgelaufen.', 409);
        const r = await client.startApplication(item.uuid);
        if (!r?.deployment_uuid) throw fail('Auftrag unbestätigt. Bitte Coolify prüfen.', 502);
        return { message: 'Git-Deployment angefordert. Den neuen Versionsstand nach dem Start prüfen.' };
      }
      const result = await call(http, item, token, p.action, { ...p.args, confirmation: p.code });
      if (!result || typeof result !== 'object' || result.ok === false || result.status === 'failed')
        throw fail('Ausführung nicht bestätigt. Freigabe und Verlauf in LorzoBase prüfen.', 409);
      return {
        message:
          p.action === 'restore_backup'
            ? 'Separate Wiederherstellungsdatenbank angelegt. Produktivdaten unverändert.'
            : 'Aktion von LorzoBase bestätigt. Bitte den aktualisierten Verlauf prüfen.'
      };
    } finally {
      busy.delete(id);
    }
  }
  return {
    overview: () =>
      (reading ??= collect().finally(() => {
        reading = null;
      })),
    connect,
    prepare,
    execute
  };
}

export function registerLorzoBase(app, options) {
  const fleet = createFleet(options);
  app.get('/lorzobase', (_req, reply) => reply.type('text/html').send(options.page('LorzoBase', renderLorzoBase())));
  for (const [file, mime] of [
    ['lorzobase.js', 'application/javascript'],
    ['lorzobase.css', 'text/css']
  ]) {
    app.get('/assets/' + file, async (_req, reply) =>
      reply
        .type(mime)
        .header('Cache-Control', 'no-cache')
        .send(await readFile(new URL('../public/' + file, import.meta.url), 'utf8'))
    );
  }
  app.get('/api/lorzobase', () => fleet.overview());
  for (const name of ['connect', 'prepare', 'execute']) {
    app.post('/api/lorzobase/:id/' + name, { bodyLimit: 4096 }, async (req, reply) => {
      if (req.siteopsAuth?.type !== 'dashboard_session')
        return reply.code(403).send({ message: 'Anmeldung erforderlich.' });
      if (!String(req.headers['content-type']).startsWith('application/json'))
        return reply.code(415).send({ message: 'JSON erforderlich.' });
      try {
        return await fleet[name](req.params.id, req.body || {}, req.siteopsSession.tokenHash);
      } catch (e) {
        return reply
          .code(e.statusCode === 409 ? 409 : 400)
          .send({ message: e.safeMessage || 'Aktion nicht bestätigt. Zugang und Verlauf prüfen.' });
      }
    });
  }
}
