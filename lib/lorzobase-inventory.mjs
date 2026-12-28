import { createHash } from 'node:crypto';
import { z } from 'zod';

export const hash = v => createHash('sha256').update(v).digest('hex').slice(0, 32);
export const version = s => (/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(String(s)) ? String(s) : null);
export const fail = (message, statusCode = 400) =>
  Object.assign(new Error(message), { statusCode, safeMessage: message });
export const json = s => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
// The token is bound to the instance AND its API origin. A changed address never inherits it.
export const tokenKey = i => 'lorz_' + hash(i.id + '|' + i.api);
export const instanceId = (base, kind, uuid) => hash(base + '/' + kind + '/' + uuid);
const IMPORTED = 'lorzobase_inventory_imported';

function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    throw fail('Ungültige Adresse.');
  }
}
function origin(value) {
  const url = parseUrl(value);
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
export function parseResource(value) {
  const url = parseUrl(value);
  const match = url.pathname.match(/^\/project\/[\w-]+\/environment\/[\w-]+\/(application|service)\/([\w-]{4,191})$/);
  if (!match || url.href.length > 1000 || url.username || url.password || url.search || url.hash)
    throw fail('Vollständigen Link der Anwendung oder des Service aus Coolify einfügen.');
  const base = origin(url.origin);
  return {
    id: instanceId(base, match[1], match[2]),
    resource: url.href,
    base,
    kind: match[1],
    uuid: match[2]
  };
}

// Private deployment inventory. Only these operator-pinned origins can receive a credential.
export function parseInventory(raw) {
  if (!raw) return [];
  const data = json(raw.trim().startsWith('[') ? raw : Buffer.from(raw, 'base64url').toString('utf8'));
  if (!Array.isArray(data) || data.length > 64) throw fail('Ungültige Instanzliste.');
  const seen = new Set();
  return data.map(item => {
    const resource = parseResource(item.resource);
    if (!item.name?.trim() || item.name.length > 100) throw fail('Ungültige Ressource.');
    if (seen.has(resource.id)) throw fail('Doppelte Ressource.');
    seen.add(resource.id);
    return {
      ...resource,
      name: item.name.trim(),
      api: item.api ? origin(item.api) : null,
      server: String(item.server || '').slice(0, 90),
      note: String(item.note || '').slice(0, 220),
      configured: version(item.version),
      monitor: true,
      backupMaxHours: 36
    };
  });
}

const formSchema = z.object({
  name: z.string().trim().min(1).max(100),
  api: z.string().trim().max(255).default(''),
  server: z.string().trim().max(90).default(''),
  note: z.string().trim().max(220).default(''),
  monitor: z.boolean().default(true),
  backupMaxHours: z.number().int().min(0).max(720).default(36)
});
export function parseForm(input) {
  const result = formSchema.safeParse(input);
  if (!result.success) throw fail('Eingaben prüfen: ' + result.error.issues[0].path.join('.'));
  return { ...result.data, api: result.data.api ? origin(result.data.api) : null };
}

const fromRow = r => ({
  id: r.id,
  name: r.name,
  base: r.base_url,
  kind: r.kind,
  uuid: r.resource_uuid,
  resource: r.resource_url,
  api: r.api_url || null,
  server: r.server_label,
  note: r.note,
  configured: r.configured_version,
  monitor: Boolean(r.monitor_enabled),
  backupMaxHours: Number(r.backup_max_hours)
});

// SITEOPS_LORZOBASE seeds the table once. Afterwards the dashboard is authoritative, so an
// instance removed there does not come back with the next restart.
export function createInventory({ db, storeSetting, inventory }) {
  let imported = !inventory,
    configError = false;
  const insert = (i, ignore = '') =>
    db.query(
      `INSERT ${ignore} INTO lorzobase_instances(id,name,base_url,kind,resource_uuid,resource_url,api_url,server_label,note,configured_version,monitor_enabled,backup_max_hours) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        i.id,
        i.name,
        i.base,
        i.kind,
        i.uuid,
        i.resource,
        i.api,
        i.server,
        i.note,
        i.configured || null,
        i.monitor ? 1 : 0,
        i.backupMaxHours
      ]
    );
  async function seed() {
    if (imported) return;
    const [[done]] = await db.query('SELECT setting_value FROM app_settings WHERE setting_key=?', [IMPORTED]);
    if (!done?.setting_value) {
      let items;
      try {
        items = parseInventory(inventory);
      } catch {
        configError = true;
        return;
      }
      for (const item of items) await insert(item, 'IGNORE');
      await storeSetting(IMPORTED, '1');
    }
    configError = false;
    imported = true;
  }
  return {
    get configError() {
      return configError;
    },
    async list() {
      await seed();
      const [rows] = await db.query('SELECT * FROM lorzobase_instances ORDER BY name,id');
      return rows.map(fromRow);
    },
    async add(item) {
      try {
        await insert(item);
      } catch (error) {
        if (error?.code === 'ER_DUP_ENTRY') throw fail('Diese Ressource ist bereits eingetragen.', 409);
        throw error;
      }
    },
    async update(id, i) {
      await db.query(
        'UPDATE lorzobase_instances SET name=?,api_url=?,server_label=?,note=?,monitor_enabled=?,backup_max_hours=? WHERE id=?',
        [i.name, i.api, i.server, i.note, i.monitor ? 1 : 0, i.backupMaxHours, id]
      );
    },
    // Observations belong to one address. After a change they would describe the wrong target.
    async resetMonitoring(id) {
      await db.query('DELETE FROM lorzobase_state WHERE instance_id=?', [id]);
      await db.query('DELETE FROM lorzobase_alerts WHERE instance_id=?', [id]);
    },
    // Look at the backups with the next check instead of waiting for the regular interval.
    async recheckBackups(id) {
      await db.query('UPDATE lorzobase_state SET backup_try_ms=NULL WHERE instance_id=?', [id]);
    },
    async remove(id) {
      await db.query('DELETE FROM lorzobase_instances WHERE id=?', [id]);
    }
  };
}
