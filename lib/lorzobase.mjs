import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { publicHttp } from './coolify-public-http.mjs';
import { createCoolifyClient } from './coolify.mjs';
import { renderLorzoBase } from './lorzobase-ui.mjs';
import {
  createInventory,
  fail,
  hash,
  instanceId,
  json,
  parseForm,
  parseResource,
  tokenKey,
  version
} from './lorzobase-inventory.mjs';
import { compareVersions, createReleaseCheck } from './lorzobase-release.mjs';
import { createLorzoBaseMonitor } from './lorzobase-monitor.mjs';
import { dashboardOnly } from './capability-route.mjs';

const uid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const iso = s => (typeof s === 'string' && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : null);
const bytes = n => (/^\d+$/.test(String(n)) && Number.isSafeInteger(Number(n)) ? Number(n) : null);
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
    readable: tools.has('list_backups'),
    backups: backupList(backups),
    dbBytes: bytes(stats?.database_bytes),
    fileBytes: bytes(stats?.storage_bytes),
    version: version(stats?.version)
  };
}
export function createFleet({
  db,
  locks = db,
  decrypt,
  storeSetting,
  http = publicHttp,
  makeClient = createCoolifyClient,
  inventory = process.env.SITEOPS_LORZOBASE,
  store = createInventory({ db, storeSetting, inventory }),
  release = createReleaseCheck({ http }),
  sendAlert = async () => [],
  alertsConfigured = () => false,
  maxAlerts = () => 3,
  publicUrl = () => ''
}) {
  const pending = new Map(),
    busy = new Set();
  let reading,
    discovered = { until: 0, items: [] };
  async function secret(i) {
    if (!i.api) return null;
    const [[row]] = await db.query('SELECT setting_value FROM app_settings WHERE setting_key=? AND encrypted=1', [
      tokenKey(i)
    ]);
    return row?.setting_value ? decrypt(row.setting_value) : null;
  }
  async function clients() {
    const [rows] = await db.query(
      'SELECT id,base_url,encrypted_token FROM coolify_connections ORDER BY created_at DESC'
    );
    return rows.map(r => ({
      base: r.base_url,
      get: () => makeClient({ baseUrl: r.base_url, token: decrypt(r.encrypted_token) })
    }));
  }
  // Suggestions from Coolify. Discovered hosts are read-only until somebody adds them.
  // Never send a stored credential to an auto-discovered URL.
  async function discover(connections) {
    if (Date.now() < discovered.until) return discovered.items;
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
          const id = instanceId(c.base, kind, r.uuid);
          found.set(id, {
            id,
            name: String(r.name || 'LorzoBase').slice(0, 100),
            kind,
            uuid: r.uuid,
            api: null,
            base: c.base,
            resource: c.base + '/projects',
            server: '',
            note: 'Automatisch erkannt. Für Überwachung und Wartung als Instanz übernehmen.',
            configured: null
          });
        }
      }
    }
    discovered = { until: Date.now() + 600000, items: [...found.values()] };
    return discovered.items;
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
    const items = await store.list();
    const [connections, target, monitored] = await Promise.all([
      clients(),
      release().catch(() => null),
      monitor.summary()
    ]);
    const found = await discover(connections);
    const known = new Set(items.map(i => i.id));
    const rows = await Promise.all((items.length ? items : found).map(item => row(item, connections)));
    const settings = new Map(items.map(i => [i.id, i]));
    return {
      configError: store.configError,
      alertsConfigured: Boolean(alertsConfigured()),
      checked: new Date().toISOString(),
      target,
      candidates: found.filter(i => !known.has(i.id)).map(({ id, name, kind }) => ({ id, name, kind })),
      items: rows.map(r => {
        const item = settings.get(r.id);
        return {
          ...r,
          update: compareVersions(r.current, target),
          managed: !!item,
          monitor: item?.monitor ?? false,
          backupMaxHours: item?.backupMaxHours ?? null,
          watch: (item?.monitor && monitored.get(r.id)) || null
        };
      })
    };
  }
  async function find(id) {
    const i = (await store.list()).find(a => a.id === id);
    if (!i) throw fail('Unbekannte Instanz.', 404);
    return i;
  }
  function dropTickets(id) {
    for (const [k, v] of pending) if (v.id === id) pending.delete(k);
  }
  function uniqueApi(items, id, api) {
    if (api && items.some(i => i.id !== id && i.api === api))
      throw fail('Diese API-Adresse gehört bereits zu einer anderen Instanz.', 409);
  }
  async function create(_id, body) {
    const form = parseForm(body);
    const [items, connections] = [await store.list(), await clients()];
    let resource;
    if (body.candidate) {
      const c = (await discover(connections)).find(i => i.id === body.candidate);
      if (!c) throw fail('Ressource in Coolify nicht mehr gefunden.', 404);
      resource = { id: c.id, resource: c.resource, base: c.base, kind: c.kind, uuid: c.uuid };
    } else resource = parseResource(body.resource);
    if (!connections.some(c => c.base === resource.base))
      throw fail('Zu dieser Coolify-Adresse ist keine Verbindung gespeichert.');
    if (items.length >= 64) throw fail('Höchstens 64 Instanzen möglich.');
    uniqueApi(items, resource.id, form.api);
    await store.add({ ...form, ...resource });
    return { id: resource.id };
  }
  async function update(id, body) {
    const item = await find(id),
      form = parseForm(body);
    uniqueApi(await store.list(), id, form.api);
    await store.update(id, form);
    dropTickets(id);
    if (form.api !== item.api) await storeSetting(tokenKey(item), '', { secret: true });
    if (form.api !== item.api || form.monitor !== item.monitor) await store.resetMonitoring(id);
    return { id, tokenRemoved: !!item.api && form.api !== item.api };
  }
  async function remove(id) {
    const item = await find(id);
    dropTickets(id);
    await storeSetting(tokenKey(item), '', { secret: true });
    await store.remove(id);
    return { removed: true };
  }
  async function connect(id, { token, host }) {
    const i = await find(id);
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
    await storeSetting(tokenKey(i), token, { secret: true });
    await store.recheckBackups(id);
    return { connected: !!token };
  }
  async function prepare(id, { action, backupId }, actor) {
    const item = await find(id);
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
    const item = await find(id),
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
      await store.recheckBackups(id);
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
  // The API decides about public instances. A broken sidecar in the Coolify stack is shown in the
  // overview but is no outage. Internal instances have no other signal than their stack.
  async function probe(item) {
    if (item.api) {
      const r = await readiness(item.api, http);
      if (r.ready === 'ok') return { status: 'healthy', version: r.live, ms: r.ms };
      return {
        status: 'error',
        reason: r.httpStatus ? 'API antwortet mit HTTP ' + r.httpStatus : 'API nicht erreichbar'
      };
    }
    const { data } = await resource(item, await clients());
    if (data.stack === 'error') return { status: 'error', reason: 'Coolify-Stack gestört', version: data.image };
    return { status: data.stack === 'unknown' ? 'unknown' : 'healthy', version: data.image };
  }
  async function backups(item) {
    const token = await secret(item);
    if (!token) return { connected: false };
    const extra = await inspect(http, item, token);
    return { connected: true, readable: extra.readable, backups: extra.backups };
  }
  const monitor = createLorzoBaseMonitor({
    db,
    locks,
    list: () => store.list(),
    probe,
    backups,
    release,
    sendAlert,
    alertsConfigured,
    maxAlerts,
    url: () => publicUrl().replace(/\/$/, '') + '/lorzobase'
  });
  return {
    overview: () =>
      (reading ??= collect().finally(() => {
        reading = null;
      })),
    history: async id => monitor.history((await find(id)).id),
    monitor,
    create,
    update,
    remove,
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
  app.get(
    '/api/lorzobase',
    dashboardOnly('Instanzübersicht und Betriebsdaten der privaten LorzoBase-Konfiguration.', { ui: '/lorzobase' }),
    () => fleet.overview()
  );
  app.get(
    '/api/lorzobase/:id/history',
    dashboardOnly('Verlauf der privaten Instanzüberwachung.', { ui: '/lorzobase' }),
    async (req, reply) => {
      try {
        return await fleet.history(req.params.id);
      } catch (e) {
        return reply.code(e.statusCode || 500).send({ message: e.safeMessage || 'Verlauf nicht verfügbar.' });
      }
    }
  );
  const change = (method, url, name, reason, approval = false) =>
    app[method](url, dashboardOnly(reason, { ui: '/lorzobase', approval }, { bodyLimit: 4096 }), async (req, reply) => {
      if (req.siteopsAuth?.type !== 'dashboard_session')
        return reply.code(403).send({ message: 'Anmeldung erforderlich.' });
      if (!String(req.headers['content-type']).startsWith('application/json'))
        return reply.code(415).send({ message: 'JSON erforderlich.' });
      try {
        return await fleet[name](req.params.id, req.body || {}, req.siteopsSession.tokenHash);
      } catch (e) {
        return reply
          .code([404, 409].includes(e.statusCode) ? e.statusCode : 400)
          .send({ message: e.safeMessage || 'Aktion nicht bestätigt. Zugang und Verlauf prüfen.' });
      }
    });
  const target = 'Das Ziel eines MCP-Tokens wird ausschließlich in einer angemeldeten Sitzung festgelegt.';
  change('post', '/api/lorzobase', 'create', target);
  change('put', '/api/lorzobase/:id', 'update', target);
  change(
    'delete',
    '/api/lorzobase/:id',
    'remove',
    'Entfernt nur den SiteOps-Eintrag samt Token in einer angemeldeten Sitzung.'
  );
  change(
    'post',
    '/api/lorzobase/:id/connect',
    'connect',
    'Das MCP-Token wird ausschließlich in einer angemeldeten Sitzung hinterlegt.'
  );
  change(
    'post',
    '/api/lorzobase/:id/prepare',
    'prepare',
    'Vorschau und Freigabe sind an die aktuelle Sitzung gebunden.'
  );
  change(
    'post',
    '/api/lorzobase/:id/execute',
    'execute',
    'Ausführung erfordert die sitzungsgebundene Vorschau und Bestätigung.',
    true
  );
  return fleet;
}
