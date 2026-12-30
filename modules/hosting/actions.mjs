import * as z from 'zod/v4';
import { READ } from '../../lib/capability-registry.mjs';
import { allinklSslRequestSchema } from '../../lib/allinkl-ssl.mjs';
import { allinklProvisionSchema } from '../../lib/allinkl.mjs';
import { allInklService, sslService } from '../core/services.mjs';

// Each entry is the MCP tool and the /api route of one function, see lib/actions.mjs.
export const hostingActions = [
  {
    tool: 'allinkl_accounts',
    description: 'List configured ALL-INKL KAS accounts without revealing passwords.',
    input: z.object({}),
    policy: READ,
    route: 'GET /api/hosting/allinkl/accounts',
    run: () => allInklService.list()
  },
  {
    tool: 'allinkl_domains',
    description: 'List domains managed in the selected ALL-INKL account.',
    input: z.object({ accountId: z.uuid() }),
    policy: READ,
    route: 'GET /api/hosting/allinkl/accounts/:id/domains',
    request: req => ({ accountId: req.params.id }),
    run: ({ accountId }) => allInklService.domains(accountId)
  },
  {
    tool: 'allinkl_diagnostics',
    description:
      'Run read-only KAS checks for domains, subdomains and optionally DNS records in an owned zone. No hosting or DNS modifications.',
    input: z.object({ accountId: z.uuid(), zone: z.string().optional() }),
    policy: READ,
    route: 'GET /api/hosting/allinkl/accounts/:id/diagnostics',
    request: req => ({ accountId: req.params.id, zone: req.query?.zone }),
    run: ({ accountId, zone }) => allInklService.diagnostics(accountId, zone)
  },
  {
    tool: 'allinkl_subdomains',
    description:
      'Vorhandene Subdomains eines gespeicherten Hostingkontos lesen, bevor DNS oder eine neue Website vorbereitet werden.',
    input: z.object({ accountId: z.uuid() }),
    policy: { module: 'hosting', service: 'hosting.subdomains', ui: '/hosting', access: 'read', approval: false },
    route: 'GET /api/hosting/allinkl/accounts/:id/subdomains',
    request: req => ({ accountId: req.params.id }),
    run: ({ accountId }) => allInklService.subdomains(accountId)
  },
  {
    tool: 'allinkl_dns_list',
    description: 'Read DNS records for an ALL-INKL zone. Never changes records.',
    input: z.object({ accountId: z.uuid(), zone: z.string() }),
    policy: READ,
    route: 'GET /api/hosting/allinkl/accounts/:id/dns',
    request: req => ({ accountId: req.params.id, zone: req.query.zone }),
    run: ({ accountId, zone }) => allInklService.records(accountId, zone)
  },
  {
    tool: 'allinkl_provision',
    description:
      'Create a LorzCMS webroot and ALL-INKL subdomain, or safely repair a legacy KAS document-root mismatch for an already registered SiteOps-owned LorzCMS scaffold. Never overwrites existing files or unrelated subdomain mappings. HTTPS certificate may still require activation.',
    input: allinklProvisionSchema,
    route: 'POST /api/hosting/allinkl/provision',
    request: req => req.body,
    run: input => allInklService.provision(input)
  },
  {
    tool: 'allinkl_ssl_diagnostics',
    description:
      'Read-only diagnosis for a specific owned ALL-INKL SSL subdomain: query real public NS/SOA and TXT records, compare with KAS DNS, reveal the authoritative provider without exposing challenge values or credentials. Use when ACME DNS-01 fails.',
    input: z.object({ accountId: z.uuid(), hostname: z.string().min(4).max(253) }),
    policy: READ,
    route: 'GET /api/hosting/allinkl/ssl/diagnostics',
    request: req => ({ accountId: req.query.accountId, hostname: req.query.hostname }),
    run: ({ accountId, hostname }) => sslService.diagnose(accountId, hostname)
  },
  {
    tool: 'allinkl_ssl_list',
    description:
      'List ALL-INKL ACME SSL domains, certificate lifecycle, expiration dates and errors without passwords or private keys.',
    input: z.object({}),
    policy: READ,
    route: 'GET /api/hosting/allinkl/ssl',
    run: () => sslService.list()
  },
  {
    tool: 'allinkl_ssl_status',
    description:
      'Read the certificate activation or renewal status of a specific managed ALL-INKL subdomain. Never returns private keys.',
    input: z.object({ hostname: z.string().min(4).max(253) }),
    policy: READ,
    route: 'GET /api/hosting/allinkl/ssl/:hostname',
    request: req => req.params,
    run: ({ hostname }) => sslService.status(hostname)
  },
  {
    tool: 'allinkl_ssl_enable',
    description:
      "Queue automatic Let's Encrypt issuance and 30-day-before-expiry renewal through ACME DNS-01 and the KAS update_ssl action for an existing owned ALL-INKL subdomain. Verify account, zone, existing subdomain, mail contact. This is a real live certificate request; only call on explicit SSL activation intent. The durable worker also resumes interrupted new LorzCMS installs when HTTPS is active.",
    input: allinklSslRequestSchema,
    route: 'POST /api/hosting/allinkl/ssl',
    request: req => req.body,
    run: input => sslService.enqueue(input)
  },
  {
    tool: 'allinkl_ssl_remove',
    description:
      'Remove one subdomain from the SiteOps SSL management, e.g. after it was deleted at ALL-INKL. Stops automatic renewal and deletes the stored keys. DNS, the website and a certificate already installed at ALL-INKL are not changed. Only call when the user explicitly asks to remove this entry.',
    input: z.object({ hostname: z.string().min(4).max(253) }),
    route: 'DELETE /api/hosting/allinkl/ssl/:hostname',
    request: req => req.params,
    run: ({ hostname }) => sslService.remove(hostname)
  }
];
