import { diagnose } from './monitor-diagnosis.mjs';
import * as z from 'zod/v4';

export const portfolioQuery = z.object({
  query: z.string().trim().max(90).default(''),
  status: z.enum(['all', 'attention', 'online', 'unknown', 'paused']).default('all'),
  customer_id: z.uuid().optional(),
  project_id: z.uuid().optional(),
  sort: z.enum(['name', 'status', 'checked']).default('name'),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(25)
});

export function monitoringState(site, now = Date.now()) {
  if (!site.monitor_enabled || site.enabled === false || site.enabled === 0)
    return { code: 'paused', label: 'Überwachung aus', tone: 'neutral' };
  const checked = site.last_checked_at ? new Date(site.last_checked_at).getTime() : NaN;
  if (!Number.isFinite(checked) || site.last_check_ok == null)
    return { code: 'unknown', label: 'Noch nicht geprüft', tone: 'neutral' };
  if (now - checked > Math.max(Number(site.monitor_interval_seconds || 300) * 3000, 900000))
    return { code: 'unknown', label: 'Prüfung veraltet', tone: 'warning' };
  return Number(site.last_check_ok) === 1
    ? { code: 'online', label: 'Bestanden', tone: 'positive' }
    : { code: 'attention', label: 'Prüfung fehlgeschlagen', tone: 'danger' };
}

// Explicit columns: this service never reads or serializes connection credentials.
export function createWorkspaceOverview({ db, activity, dueTasks, now = () => Date.now() }) {
  async function portfolio(input = {}) {
    const filters = portfolioQuery.parse(input),
      stamp = now();
    const where = [],
      values = [];
    for (const key of ['project_id', 'customer_id'])
      if (filters[key]) {
        where.push(key + '=?');
        values.push(filters[key]);
      }
    if (filters.status !== 'all') {
      where.push('health=?');
      values.push(filters.status);
    }
    if (filters.query) {
      where.push("CONCAT_WS(' ',name,domain,project_name,customer_name) LIKE ? ESCAPE '!'");
      values.push('%' + filters.query.replace(/[!%_]/g, c => '!' + c) + '%');
    }
    const match = where.join(' AND ') || '1=1';
    const order = {
      status: "FIELD(health,'attention','unknown','online','paused'),",
      checked: 'last_checked_at DESC,',
      name: ''
    }[filters.sort];
    const cte = `WITH portfolio AS (
      SELECT s.id,s.slug,s.name,s.domain,s.site_type,s.enabled,s.monitor_enabled,s.monitor_interval_seconds,s.backup_enabled,
       mc.id check_id,mc.ok last_check_ok,mc.created_at last_checked_at,mc.http_status,mc.response_ms,mc.ssl_days,
       ps.project_id,p.name project_name,p.customer_id,c.name customer_name,
       CASE WHEN s.enabled=0 OR s.monitor_enabled=0 THEN 'paused'
        WHEN mc.ok IS NULL OR TIMESTAMPDIFF(MICROSECOND,mc.created_at,?)>GREATEST(900,COALESCE(NULLIF(s.monitor_interval_seconds,0),300)*3)*1000000 THEN 'unknown'
        WHEN mc.ok=1 THEN 'online' ELSE 'attention' END health
      FROM sites s LEFT JOIN monitor_checks mc ON mc.id=(SELECT m.id FROM monitor_checks m WHERE m.site_id=s.id ORDER BY m.created_at DESC,m.id DESC LIMIT 1)
      LEFT JOIN project_sites ps ON ps.site_id=s.id LEFT JOIN customer_projects p ON p.id=ps.project_id
      LEFT JOIN customers c ON c.id=p.customer_id
    ) `;
    const params = [new Date(stamp), ...values];
    const [[[summary]], [rows]] = await Promise.all([
      db.query(
        cte +
          `SELECT COUNT(*) total_sites,COUNT(CASE WHEN ${match} THEN 1 END) total,
      SUM(health='unknown') n_unknown,SUM(health='attention') n_attention,SUM(health='online') n_online,SUM(health='paused') n_paused FROM portfolio`,
        params
      ),
      db.query(
        cte +
          `SELECT page_rows.*,m.details check_details,
       (SELECT MAX(b.created_at) FROM backups b WHERE b.site_id=page_rows.id) last_backup_at
       FROM (SELECT * FROM portfolio WHERE ${match} ORDER BY ${order}name,id LIMIT ? OFFSET ?) page_rows
       LEFT JOIN monitor_checks m ON m.id=page_rows.check_id ORDER BY ${order}name,page_rows.id`,
        [...params, filters.limit, filters.offset]
      )
    ]);
    const items = rows.map(({ check_details, health: _health, check_id: _id, ...site }) => {
      const status = monitoringState(site, stamp);
      if (status.code === 'attention' && check_details) status.label = diagnose(check_details).reason;
      return { ...site, monitor_enabled: Boolean(site.monitor_enabled), status };
    });
    const total = Number(summary.total);
    const counts = Object.fromEntries(
      ['attention', 'online', 'unknown', 'paused'].map(key => [key, Number(summary['n_' + key] || 0)])
    );
    return {
      items,
      total,
      total_sites: Number(summary.total_sites),
      counts,
      filters,
      next_offset: filters.offset + filters.limit < total ? filters.offset + filters.limit : null,
      observed_at: new Date(stamp).toISOString()
    };
  }
  async function overview() {
    const results = await Promise.allSettled([
      portfolio({ sort: 'status', limit: 8 }),
      dueTasks(),
      activity.list({ limit: 40 })
    ]);
    const [websites, tasks, events] = results.map(result => (result.status === 'fulfilled' ? result.value : null));
    return {
      websites,
      tasks,
      activity: events,
      sources: Object.fromEntries(
        ['websites', 'tasks', 'activity'].map((key, i) => [
          key,
          {
            status: results[i].status === 'fulfilled' ? 'available' : 'unavailable',
            ...(results[i].status === 'rejected'
              ? { message: 'Daten konnten nicht geladen werden. Verbindung prüfen und erneut laden.' }
              : {})
          }
        ])
      ),
      observed_at: new Date(now()).toISOString()
    };
  }
  return { portfolio, overview };
}
