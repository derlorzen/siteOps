import { registerActionTools } from '../../lib/actions.mjs';
import { READ } from '../../lib/capability-registry.mjs';
import { coolifyLogsSchema } from '../../lib/coolify-exec.mjs';
import { coolifyDeployer, coolifyService } from '../core/services.mjs';
import { toolText } from '../mcp/context.mjs';
import { coolifyActions } from './actions.mjs';

export function registerCoolifyTools(registerTool) {
  registerActionTools(registerTool, coolifyActions);

  registerTool(
    'coolify_app_logs',
    {
      description:
        'Read the last lines (1-500, default 100) of an application log from Coolify, optionally for one compose service. Read-only; output is capped and Bearer tokens are redacted.',
      inputSchema: coolifyLogsSchema,
      _siteops: READ
    },
    async input =>
      toolText(
        await coolifyDeployer.maskApplicationLogs(
          input.connectionId,
          input.applicationUuid,
          await coolifyService.logs(input)
        )
      )
  );
}
