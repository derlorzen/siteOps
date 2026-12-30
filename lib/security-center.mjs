import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as z from 'zod/v4';
import { dashboardOnly } from './capability-route.mjs';
import { renderSecurity } from './security-ui.mjs';

export const categories = ['config', 'archive', 'admin', 'login', 'tripwire', 'limited'];
const digest = value => crypto.createHash('sha256').update(value).digest();
export const reportSchema = z.strictObject({
  batch: z.string().regex(/^[a-f0-9]{32}$/),
  counts: z.strictObject(Object.fromEntries(categories.map(key => [key, z.int().min(0).max(100000).optional()])))
});
const manage = z.strictObject({ action: z.enum(['issue', 'rotate', 'disable']) });
const fields = categories.map(key => key + '_hits').join(',');
const total = categories
  .slice(0, -1)
  .map(key => key + '_hits')
  .join('+');
const MANAGE_SOURCE = dashboardOnly(
  'Nur per Dashboard-Freigabe. Die einmalige PHP-Konfiguration darf nicht in einem KI-Protokoll landen.',
  { approval: true, ui: '/security' }
);
const batchId = () => crypto.randomBytes(16).toString('hex');

export async function makeReporter(baseUrl, token) {
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password)
    throw Object.assign(Error('HTTPS-Basisadresse erforderlich'), { statusCode: 422 });
  const template = await readFile(
    new URL('../packages/lorzcms-core/src/SecurityReporter.php', import.meta.url),
    'utf8'
  );
  return template + "\nSecurityReporter::watch('" + url.origin + "/security/report', '" + token + "', __DIR__);\n";
}

export function securityCenter({ db, baseUrl, notify }) {
  let queue = {},
    pending;
  const recent = new Map();
  function track(key, limited = false) {
    if (!categories.includes(key)) return;
    queue[key] = (queue[key] || 0) + 1;
    if (limited) queue.limited = (queue.limited || 0) + 1;
  }
  async function save(conn, id, batch, counts) {
    const values = categories.map(key => counts[key] || 0);
    if (!values.some(Boolean)) return false;
    try {
      await conn.query(
        'INSERT INTO security_reports (source_id,batch_id,received_at,' +
          fields +
          ') VALUES (?,?,UTC_TIMESTAMP(),?,?,?,?,?,?)',
        [id, batch, ...values]
      );
      return true;
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return false;
      throw error;
    }
  }
  function flush() {
    if (pending) return pending;
    if (!Object.keys(queue).length) return Promise.resolve();
    const counts = queue;
    queue = {};
    pending = save(db, 'local', batchId(), counts)
      .catch(() => {
        for (const [key, n] of Object.entries(counts)) queue[key] = (queue[key] || 0) + n;
        console.warn('SiteOps: Sicherheitsstatistik wird erneut gespeichert.');
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }
  async function accept(token, body) {
    const { batch, counts } = reportSchema.parse(body);
    const conn = await db.getConnection();
    let source, fresh;
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        'SELECT id,site_id FROM security_sources WHERE token_hash=? AND site_id IS NOT NULL FOR UPDATE',
        [digest(token)]
      );
      source = rows[0];
      if (!source) {
        await conn.rollback();
        return false;
      }
      fresh = await save(conn, source.id, batch, counts);
      await conn.query('UPDATE security_sources SET last_report=UTC_TIMESTAMP() WHERE id=?', [source.id]);
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    if (
      fresh &&
      notify &&
      (counts.tripwire || categories.slice(0, -1).reduce((s, k) => s + (counts[k] || 0), 0) >= 10) &&
      !(recent.get(source.id) > Date.now())
    ) {
      recent.set(source.id, Date.now() + 1800000);
      void Promise.resolve()
        .then(() =>
          notify(
            'SiteOps: Auffällige Website-Anfragen',
            'Prüfe die Sicherheitsstatistik unter ' + new URL('/security?site=' + source.site_id, baseUrl).href
          )
        )
        .catch(() => console.warn('SiteOps: Statistik-Alarm fehlgeschlagen.'));
    }
    return true;
  }
  async function configure(site, action) {
    const token = crypto.randomBytes(32).toString('base64url');
    const file = action === 'disable' ? null : await makeReporter(baseUrl, token);
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      const [sites] = await connection.query('SELECT id FROM sites WHERE id=? FOR UPDATE', [site]);
      if (!sites.length) throw Object.assign(Error('Website unbekannt'), { statusCode: 404 });
      const [rows] = await connection.query(
        'SELECT id,token_hash IS NOT NULL AS enabled FROM security_sources WHERE site_id=? FOR UPDATE',
        [site]
      );
      if (Boolean(rows[0]?.enabled) === (action === 'issue'))
        throw Object.assign(Error('Status geändert'), { statusCode: 409 });
      if (!rows.length)
        await connection.query('INSERT INTO security_sources(id,site_id,token_hash) VALUES(?,?,?)', [
          crypto.randomUUID(),
          site,
          digest(token)
        ]);
      else
        await connection.query('UPDATE security_sources SET token_hash=?,last_report=NULL WHERE site_id=?', [
          file ? digest(token) : null,
          site
        ]);
      await connection.commit();
      return file;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
  async function overview(query) {
    await flush();
    const days = ['1', '7', '30'].includes(query.days) ? Number(query.days) : 7;
    const [sources] = await db.query(
      'SELECT s.id,s.name,s.domain,c.id AS source,c.token_hash IS NOT NULL AS enabled,UNIX_TIMESTAMP(c.last_report) AS seen,TIMESTAMPDIFF(HOUR,c.last_report,UTC_TIMESTAMP()) AS age FROM sites s LEFT JOIN security_sources c ON c.site_id=s.id ORDER BY s.name'
    );
    sources.unshift({ id: 'local', name: 'SiteOps', domain: new URL(baseUrl).hostname, source: 'local', enabled: 1 });
    const selected = sources.find(row => row.id === query.site);
    if (query.site && !selected) throw Object.assign(Error('Website unbekannt'), { statusCode: 404 });
    const scope = selected ? ' AND source_id=?' : '';
    const params = selected ? [days, selected.source || 'unconnected'] : [days];
    const filter = ' FROM security_reports WHERE received_at>=UTC_TIMESTAMP()-INTERVAL ? DAY' + scope;
    const sums = categories.map(key => 'SUM(' + key + '_hits) AS ' + key + '_hits').join(',');
    const [[stats], [logs], [trend]] = await Promise.all([
      db.query('SELECT source_id,' + sums + filter + ' GROUP BY source_id', params),
      db.query(
        'SELECT source_id,UNIX_TIMESTAMP(received_at) AS stamp,' +
          fields +
          filter +
          ' ORDER BY received_at DESC LIMIT 100',
        params
      ),
      db.query(
        'SELECT FLOOR(TIMESTAMPDIFF(SECOND,received_at,UTC_TIMESTAMP())/? ) AS bucket,SUM(' +
          total +
          ') AS hits' +
          filter +
          ' GROUP BY bucket',
        [days === 1 ? 3600 : 86400, ...params]
      )
    ]);
    return { days, sources, selected, stats, logs, trend };
  }
  function register(app, page) {
    app.get('/security', async (req, reply) =>
      reply.type('text/html').send(page('Sicherheit', renderSecurity(await overview(req.query))))
    );
    app.post(
      '/security/report',
      { bodyLimit: 1024, config: { rateLimit: { max: 90, timeWindow: '1 minute' } } },
      async (req, reply) => {
        const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization || '')?.[1];
        if (!token || !(await accept(token, req.body))) return reply.code(401).send({ error: 'UNAUTHORIZED' });
        return reply.code(204).send();
      }
    );
    app.post('/api/security/sources/:site', MANAGE_SOURCE, async (req, reply) => {
      const site = z.uuid().parse(req.params.site);
      const { action } = manage.parse(req.body);
      const file = await configure(site, action);
      if (!file) return reply.code(204).send();
      return reply
        .header('Cache-Control', 'no-store')
        .header('Content-Disposition', 'attachment; filename="siteops-security.php"')
        .type('application/octet-stream')
        .send(Buffer.from(file));
    });
    app.addHook('onClose', async () => {
      await flush();
    });
  }
  async function cleanup() {
    for (const [key, end] of recent) if (end < Date.now()) recent.delete(key);
    await db.query('DELETE FROM security_reports WHERE received_at<UTC_TIMESTAMP()-INTERVAL 30 DAY LIMIT 20000');
  }
  const workers = [
    { name: 'security-counters', every: 15000, atStart: false, run: flush },
    { name: 'security-retention', every: 3600000, atStart: false, run: cleanup }
  ];
  return { workers, register, track, accept, configure, overview, flush };
}
