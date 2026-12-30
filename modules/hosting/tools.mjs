import * as z from 'zod/v4';
import { allinklSslRequestSchema } from '../../lib/allinkl-ssl.mjs';
import { allinklDnsRecordSchema, allinklProvisionSchema } from '../../lib/allinkl.mjs';
import { allInklService, connectionProfiles, sslService } from '../core/services.mjs';
import { toolText } from '../mcp/context.mjs';

export function registerHostingTools(registerTool) {
  registerTool(
    'allinkl_subdomains',
    {
      description:
        'Vorhandene Subdomains eines gespeicherten Hostingkontos lesen, bevor DNS oder eine neue Website vorbereitet werden.',
      inputSchema: z.object({ accountId: z.uuid() }),
      _siteops: { module: 'hosting', service: 'hosting.subdomains', ui: '/hosting', access: 'read', approval: false }
    },
    async ({ accountId }) => toolText(await allInklService.subdomains(accountId))
  );
  registerTool(
    'server_profiles_list',
    {
      description:
        'List reusable FTP/FTPS/SFTP server profiles without credentials. Use the returned profile ID for site_provision or cms_install.',
      inputSchema: z.object({})
    },
    async () => toolText(await connectionProfiles.list())
  );
  registerTool(
    'allinkl_accounts',
    { description: 'List configured ALL-INKL KAS accounts without revealing passwords.', inputSchema: z.object({}) },
    async () => toolText(await allInklService.list())
  );
  registerTool(
    'allinkl_domains',
    {
      description: 'List domains managed in the selected ALL-INKL account.',
      inputSchema: z.object({ accountId: z.uuid() })
    },
    async ({ accountId }) => toolText(await allInklService.domains(accountId))
  );
  registerTool(
    'allinkl_diagnostics',
    {
      description:
        'Run read-only KAS checks for domains, subdomains and optionally DNS records in an owned zone. No hosting or DNS modifications.',
      inputSchema: z.object({ accountId: z.uuid(), zone: z.string().optional() })
    },
    async ({ accountId, zone }) => toolText(await allInklService.diagnostics(accountId, zone))
  );
  registerTool(
    'allinkl_dns_list',
    {
      description: 'Read DNS records for an ALL-INKL zone. Never changes records.',
      inputSchema: z.object({ accountId: z.uuid(), zone: z.string() })
    },
    async ({ accountId, zone }) => toolText(await allInklService.records(accountId, zone))
  );
  registerTool(
    'allinkl_dns_add',
    {
      description:
        'Create a new A/AAAA/CNAME/TXT DNS record; rejects conflicting CNAMEs. Does not modify mail or NS settings.',
      inputSchema: allinklDnsRecordSchema.extend({ accountId: z.uuid() })
    },
    async ({ accountId, ...record }) => toolText(await allInklService.addRecord(accountId, record))
  );
  registerTool(
    'allinkl_dns_update',
    {
      description: 'Explicitly modify an existing A/AAAA/CNAME/TXT record by ID; mail and NS records are protected.',
      inputSchema: allinklDnsRecordSchema.extend({ accountId: z.uuid(), recordId: z.union([z.string(), z.number()]) })
    },
    async ({ accountId, recordId, ...record }) =>
      toolText(await allInklService.updateRecord(accountId, recordId, record))
  );
  registerTool(
    'allinkl_provision',
    {
      description:
        'Create a LorzCMS webroot and ALL-INKL subdomain, or safely repair a legacy KAS document-root mismatch for an already registered SiteOps-owned LorzCMS scaffold. Never overwrites existing files or unrelated subdomain mappings. HTTPS certificate may still require activation.',
      inputSchema: allinklProvisionSchema
    },
    async input => toolText(await allInklService.provision(input))
  );
  registerTool(
    'allinkl_ssl_list',
    {
      description:
        'List ALL-INKL ACME SSL domains, certificate lifecycle, expiration dates and errors without passwords or private keys.',
      inputSchema: z.object({})
    },
    async () => toolText(await sslService.list())
  );
  registerTool(
    'allinkl_ssl_diagnostics',
    {
      description:
        'Read-only diagnosis for a specific owned ALL-INKL SSL subdomain: query real public NS/SOA and TXT records, compare with KAS DNS, reveal the authoritative provider without exposing challenge values or credentials. Use when ACME DNS-01 fails.',
      inputSchema: z.object({ accountId: z.uuid(), hostname: z.string().min(4).max(253) })
    },
    async ({ accountId, hostname }) => toolText(await sslService.diagnose(accountId, hostname))
  );
  registerTool(
    'allinkl_ssl_status',
    {
      description:
        'Read the certificate activation or renewal status of a specific managed ALL-INKL subdomain. Never returns private keys.',
      inputSchema: z.object({ hostname: z.string().min(4).max(253) })
    },
    async ({ hostname }) => toolText(await sslService.status(hostname))
  );
  registerTool(
    'allinkl_ssl_enable',
    {
      description:
        "Queue automatic Let's Encrypt issuance and 30-day-before-expiry renewal through ACME DNS-01 and the KAS update_ssl action for an existing owned ALL-INKL subdomain. Verify account, zone, existing subdomain, mail contact. This is a real live certificate request; only call on explicit SSL activation intent. The durable worker also resumes interrupted new LorzCMS installs when HTTPS is active.",
      inputSchema: allinklSslRequestSchema
    },
    async input => toolText(await sslService.enqueue(input))
  );
  registerTool(
    'allinkl_ssl_remove',
    {
      description:
        'Remove one subdomain from the SiteOps SSL management, e.g. after it was deleted at ALL-INKL. Stops automatic renewal and deletes the stored keys. DNS, the website and a certificate already installed at ALL-INKL are not changed. Only call when the user explicitly asks to remove this entry.',
      inputSchema: z.object({ hostname: z.string().min(4).max(253) })
    },
    async ({ hostname }) => toolText(await sslService.remove(hostname))
  );
}
