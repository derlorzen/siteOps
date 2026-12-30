import { validateApprovalMode } from './approval-mode.mjs';
import { routeNeedsApproval } from './capability-route.mjs';

// Business effects need the same server-bound approval over HTTP as through MCP. Which tool a
// route stands for is declared at the route (lib/capability-route.mjs). The matched route
// decides, not the raw URL. An /api route without a declaration needs approval.
export function registerHttpActionGuard(
  app,
  { approvals, state, approvalMode = 'required', toolNeedsApproval = () => true }
) {
  validateApprovalMode(approvalMode);
  // Authentication, write scopes and origin checks are installed independently.
  app.addHook('preHandler', async (req, reply) => {
    const route = req.routeOptions;
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !route?.url?.startsWith('/api/')) return;
    if (!routeNeedsApproval(route.config?.siteops, { approvalMode, toolNeedsApproval })) return;
    const path = req.url.split('?')[0];
    const actor = req.siteopsAuth;
    if (actor?.type !== 'dashboard_session')
      return reply.code(403).send({
        error: 'PERMISSION_DENIED',
        message: 'Melde dich im SiteOps-Dashboard an, um diese Änderung freizugeben.'
      });
    const tool = req.method + ' ' + route.url;
    const args = { path, params: req.params || {}, query: req.query || {}, body: req.body ?? null };
    const snapshot = await state(tool, { ...req.body, ...req.query, ...req.params });
    const id = req.headers['x-siteops-approval'];
    if (id) {
      await approvals.consume({ id, tool, args, actor, state: snapshot });
      return;
    }
    const approval = await approvals.prepare({ tool, args, actor, state: snapshot });
    return reply.code(428).send({
      error: 'APPROVAL_REQUIRED',
      message: 'Prüfe die konkrete Änderung und gib sie vor der Ausführung frei.',
      approval
    });
  });
}
