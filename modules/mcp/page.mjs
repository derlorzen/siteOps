import { renderMcpAdmin } from '../../lib/mcp-ui.mjs';
import { cfg } from '../core/config.mjs';
import { page } from '../core/page.mjs';
import { oauthResource } from '../oauth/metadata.mjs';

export function mcpInfoPage() {
  return page('MCP & KI-Zugriff', renderMcpAdmin(oauthResource(), cfg.approvalMode));
}
