import { q } from '../core/database.mjs';

export async function recordAudit(entry) {
  try {
    await q(
      'insert into audit_log(actor_type,actor,client_id,method,path,mcp_tool,status_code,ip) values(?,?,?,?,?,?,?,?)',
      [
        entry.actorType || 'unknown',
        entry.actor || null,
        entry.clientId || null,
        entry.method,
        entry.path,
        entry.mcpTool || null,
        entry.statusCode ?? null,
        entry.ip || null
      ]
    );
  } catch (e) {
    console.error('audit log write failed', e.code);
  }
}
export async function auditLogList(limit = 200) {
  return (
    await q(
      'select id,actor_type,actor,client_id,method,path,mcp_tool,status_code,ip,created_at from audit_log order by created_at desc limit ?',
      [Math.min(500, Math.max(1, Number(limit) || 200))]
    )
  ).rows;
}
export function mcpToolFromBody(body) {
  const msg = Array.isArray(body) ? body[0] : body;
  if (msg?.method === 'tools/call' && typeof msg.params?.name === 'string') return msg.params.name;
  return ['initialize', 'server/discover', 'tools/list'].includes(msg?.method) ? msg.method : null;
}
