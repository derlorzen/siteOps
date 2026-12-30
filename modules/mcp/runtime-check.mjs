import { createMcpHandler } from '@modelcontextprotocol/server';
import crypto from 'node:crypto';
import { db } from '../core/database.mjs';
import { mcpServer } from './server.mjs';
import {
  oauthPkceChallenge,
  oauthAuthorizationServerMetadata,
  oauthProtectedResourceMetadata,
  oauthIssuer,
  oauthResource
} from '../oauth/metadata.mjs';
import { phpParser } from '../websites/changes.mjs';

export async function checkRuntime() {
  phpParser.parseCode('<?php echo 1;', 'smoke.php');
  const verifier = 'siteops-oauth-runtime-check',
    challenge = oauthPkceChallenge(verifier);
  if (challenge !== crypto.createHash('sha256').update(verifier).digest('base64url'))
    throw new Error('OAuth PKCE self-check failed');
  const meta = oauthAuthorizationServerMetadata(),
    prm = oauthProtectedResourceMetadata();
  if (
    !meta.code_challenge_methods_supported.includes('S256') ||
    meta.issuer !== oauthIssuer() ||
    prm.resource !== oauthResource()
  )
    throw new Error('OAuth discovery self-check failed');
  // Connecting an OAuth client is not sufficient: ChatGPT immediately
  // requests tools/list. Catch invalid tool schemas before deployment.
  const discoveryHandler = createMcpHandler(() => mcpServer());
  try {
    const response = await discoveryHandler.fetch(
      new globalThis.Request('http://localhost:3000/mcp', {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      })
    );
    const payload = await response.text();
    if (
      !response.ok ||
      ![
        'website_create',
        'sites_list',
        'coolify_app_analyze',
        'coolify_app_plan',
        'coolify_install_execute',
        'coolify_app_status',
        'domain_dns_ensure'
      ].every(name => payload.includes('"' + name + '"'))
    ) {
      throw new Error('MCP tool discovery failed: HTTP ' + response.status + ' (' + payload.slice(0, 350) + ')');
    }
    console.log('MCP tools/list self-check OK.');
  } finally {
    await discoveryHandler.close();
  }
  await db.end();
  console.log('Runtime imports + OAuth checks OK.');
}
