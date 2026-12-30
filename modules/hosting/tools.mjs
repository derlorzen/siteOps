import * as z from 'zod/v4';
import { READ } from '../../lib/capability-registry.mjs';
import { registerActionTools } from '../../lib/actions.mjs';
import { allinklDnsRecordSchema } from '../../lib/allinkl.mjs';
import { allInklService, connectionProfiles } from '../core/services.mjs';
import { toolText } from '../mcp/context.mjs';
import { hostingActions } from './actions.mjs';

export function registerHostingTools(registerTool) {
  registerActionTools(registerTool, hostingActions);

  registerTool(
    'server_profiles_list',
    {
      description:
        'List reusable FTP/FTPS/SFTP server profiles without credentials. Use the returned profile ID for site_provision or cms_install.',
      inputSchema: z.object({}),
      _siteops: READ
    },
    async () => toolText(await connectionProfiles.list())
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
}
