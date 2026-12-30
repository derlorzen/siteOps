import { createCapabilityRegistry } from '../../lib/capability-registry.mjs';
import { cfg } from '../core/config.mjs';
import { db } from '../core/database.mjs';
import { allInklService, coolifyService, actionApprovals } from '../core/services.mjs';
import { mcpContext } from './context.mjs';
import { oauthBase } from '../oauth/metadata.mjs';
import { recordAudit } from '../settings/audit.mjs';
import { getSite } from '../websites/sites.mjs';

// A digest of the actual local object state binds a prepared action to its source.
// Provider-specific previews additionally retain their own revision checks.
export async function approvalState(tool, args) {
  const sources = [];
  const add = async (table, id) => {
    if (!id) return;
    const [rows] = await db.query('SELECT * FROM ' + table + ' WHERE id=?', [id]);
    sources.push({ table, id, row: rows[0] || null });
  };
  if (args.site) {
    const site = await getSite(args.site);
    sources.push({ table: 'sites', id: site.id, row: site });
  }
  await add('invoices', args.invoice_id);
  if (tool === 'invoice_draft_append_entries' || tool.includes('/append-entries')) {
    for (const entryId of args.entry_ids || []) await add('time_entries', entryId);
  }
  await add('server_profiles', args.profileId || args.configuration?.profileId);
  await add('cms_installations', args.installationId);
  for (const id of args.installationIds || args.installations || []) await add('cms_installations', id);
  await add('cms_jobs', args.jobId);
  await add('coolify_connections', args.connectionId);
  await add('change_previews', args.preview_id || (tool.includes('/api/previews/') ? args.id : null));
  if (tool.includes('/api/billing/invoices/')) await add('invoices', args.id);
  if (tool.includes('/api/lorzcms/installations/')) await add('cms_installations', args.id);
  if (
    ['allinkl_dns_add', 'allinkl_dns_update', 'allinkl_dns_remove'].includes(tool) ||
    (tool.includes('/api/hosting/allinkl/accounts/') && tool.includes('/dns'))
  )
    sources.push({ records: await allInklService.records(args.accountId || args.id, args.zone) });
  const invoiceId = args.invoice_id || (tool.includes('/api/billing/invoices/') ? args.id : null);
  if (invoiceId) {
    const [items] = await db.query('SELECT * FROM invoice_items WHERE invoice_id=? ORDER BY id', [invoiceId]);
    const [sender] = await db.query('SELECT * FROM billing_settings ORDER BY setting_key');
    sources.push({ invoice_items: items, billing_settings: sender });
  }
  if (
    (tool.startsWith('coolify_') || tool.includes('/api/coolify/')) &&
    args.connectionId &&
    (args.applicationUuid || args.uuid)
  )
    sources.push({
      application: await coolifyService.applicationInfo(args.connectionId, args.applicationUuid || args.uuid)
    });
  if (
    tool === 'coolify_install_execute' ||
    tool === 'coolify_app_redeploy' ||
    tool.includes('/api/coolify/installations/')
  )
    await add('coolify_deployments', args.id);
  if (tool === 'ai_limits_update' || tool.includes('/api/ai/limits')) await add('ai_usage_policy', 1);
  return sources;
}
export function capabilityRegistry(principal = () => mcpContext.getStore()) {
  return createCapabilityRegistry({
    principal,
    approvals: actionApprovals,
    approvalMode: cfg.approvalMode,
    audit: recordAudit,
    state: approvalState,
    metadataUrl: oauthBase() + '/.well-known/oauth-protected-resource'
  });
}
