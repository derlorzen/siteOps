import crypto from 'node:crypto';
import { db } from '../core/database.mjs';
import { encrypt } from '../core/secrets.mjs';

export async function registerCoolifyWebsite({ deployment, config: x, database = db }) {
  const [existing] = await database.query('SELECT * FROM sites WHERE coolify_deployment_id=?', [deployment.id]);
  if (existing.length > 1) throw new Error('Mehrere Websites für denselben Auftrag.');
  if (existing.length) return existing[0];
  const [conflict] = await database.query('SELECT id FROM sites WHERE domain=?', [x.domain]);
  if (conflict.length) throw new Error('Domain gehört bereits zu einer anderen Website.');
  // Creation and mapping are one transaction so restart cannot leave an
  // unidentifiable website. Monitoring uses the regular sites table.
  const conn = await database.getConnection();
  try {
    await conn.beginTransaction();
    const id = crypto.randomUUID(),
      slug = x.domain.replace(/\./g, '-').slice(0, 80) + '-' + deployment.id.slice(0, 8);
    await conn.query(
      `INSERT INTO sites(id,slug,name,domain,protocol,host,port,username,encrypted_credentials,remote_root,site_type,deployment_mode,
      source_repository,source_branch,monitor_url,monitor_enabled,backup_enabled,coolify_deployment_id,coolify_connection_id,coolify_project_uuid,
      coolify_application_uuid,coolify_server_uuid,coolify_resource_kind,coolify_build_method,deployment_status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        id,
        slug,
        x.name,
        x.domain,
        'sftp',
        x.domain,
        443,
        '',
        encrypt({}),
        '/',
        'application',
        'coolify',
        x.gitRepository || null,
        x.gitBranch || null,
        'https://' + x.domain + x.healthPath,
        x.access === 'basic' ? 0 : 1,
        0,
        deployment.id,
        x.connectionId,
        deployment.project_uuid,
        deployment.resource_uuid,
        x.serverUuid,
        deployment.resource_kind,
        x.buildPack,
        'verified'
      ]
    );
    await conn.query('UPDATE sites SET monitor_enabled=1,monitor_expected_status=? WHERE id=?', [x.healthStatus, id]);
    await conn.query('UPDATE coolify_deployments SET site_id=? WHERE id=?', [id, deployment.id]);
    await conn.commit();
    return { id, slug };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}
