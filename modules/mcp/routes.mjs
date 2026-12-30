import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { capability, dashboardOnly } from '../../lib/capability-route.mjs';
import { runMcpDiagnostics } from '../../lib/mcp-diagnostics.mjs';
import { cfg } from '../core/config.mjs';
import { q } from '../core/database.mjs';
import { hash } from '../core/format.mjs';
import { actionApprovals } from '../core/services.mjs';
import { OAUTH_ACCESS_SCOPE, oauthResource } from '../oauth/metadata.mjs';
import { oauthIssueTokens } from '../oauth/tokens.mjs';
import { mcpContext } from './context.mjs';
import { mcpInfoPage } from './page.mjs';
import { mcpServer } from './server.mjs';

export function registerMcpRoutes(app) {
  const protocolHandler = createMcpHandler(() => mcpServer());
  const nodeHandler = toNodeHandler(protocolHandler);
  app.addHook('onClose', () => protocolHandler.close());
  app.all('/mcp', async (req, reply) =>
    mcpContext.run(req.siteopsAuth, () => nodeHandler(req.raw, reply.raw, req.body))
  );
  app.get('/api/mcp/capabilities', capability('capabilities_list'), () => ({
    items: mcpServer().siteopsCapabilities()
  }));
  app.get(
    '/api/mcp/approvals',
    capability(
      'action_status',
      {},
      'Das Dashboard listet offene Freigaben für die persönliche Prüfung. MCP kann mit action_status ausschließlich den Zustand eigener, bereits bekannter Freigaben abfragen.'
    ),
    req => actionApprovals.pending(req.siteopsAuth)
  );
  app.post(
    '/api/mcp/approvals/:id/approve',
    dashboardOnly('Persönliche Freigabegrenze: Ein KI-Agent darf seine eigenen kritischen Aktionen nicht freigeben.'),
    req => actionApprovals.approve(z.uuid().parse(req.params.id), req.siteopsAuth)
  );
  app.post(
    '/api/mcp/self-test',
    dashboardOnly(
      'Die Administration erzeugt ein temporäres OAuth-Testtoken für den internen HTTP-Test. KI-Clients testen ihre eigene Verbindung direkt mit Discovery und ungefährlichen Tools.',
      {},
      { config: { rateLimit: { max: 3, timeWindow: '1 minute' } } }
    ),
    async () => {
      const tokens = await oauthIssueTokens({
        clientId: 'siteops:local-self-test',
        scope: OAUTH_ACCESS_SCOPE,
        resource: oauthResource(),
        subject: cfg.dashboardUser
      });
      try {
        return await runMcpDiagnostics({ inject: request => app.inject(request), accessToken: tokens.access_token });
      } finally {
        await q('UPDATE oauth_tokens SET revoked_at=NOW() WHERE token_hash IN (?,?)', [
          hash(tokens.access_token),
          hash(tokens.refresh_token)
        ]);
      }
    }
  );
  app.get('/mcp-info', async (_r, reply) => reply.type('text/html').send(mcpInfoPage()));
}
