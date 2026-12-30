import { toolResult } from './capability-registry.mjs';
import { capability } from './capability-route.mjs';

// One entry describes one function for the dashboard and for MCP:
//
//   {
//     tool: 'allinkl_ssl_remove',            name of the MCP tool
//     description, input,                    shown to MCP clients; input is checked there
//     policy: { access: 'read' },            optional; without it: a write that needs approval
//     route: 'DELETE /api/…/ssl/:hostname',  the same function over HTTP
//     request: req => req.params,            HTTP request → input of run (default: none)
//     status: 202, routeOptions: { … },      optional
//     run: ({ hostname }) => …               the work itself
//   }
//
// The services validate their own input, so run gets the HTTP values unchanged.

export function registerActionTools(registerTool, actions) {
  for (const { tool, description, input, policy, run } of actions)
    registerTool(tool, { description, inputSchema: input, ...(policy ? { _siteops: policy } : {}) }, async args =>
      toolResult(await run(args))
    );
}

export function registerActionRoutes(app, actions) {
  for (const { tool, route, request, status = 200, routeOptions, run } of actions) {
    const [method, url] = route.split(' ');
    app.route({
      method,
      url,
      ...capability(tool, routeOptions),
      handler: async (req, reply) => {
        const result = await run(request?.(req));
        reply.code(status);
        return result;
      }
    });
  }
}
