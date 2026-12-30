import { billingDashboardBody } from '../../lib/billing-ui.mjs';
import { registerBillingWorkflowRoutes } from '../../lib/billing-workflows.mjs';
import { registerBillingRoutes } from '../../lib/billing.mjs';
import { registerSiteProjectRoutes } from '../../lib/site-projects.mjs';
import { cfg } from '../core/config.mjs';
import { page } from '../core/page.mjs';
import { billingController, billingWorkflows, siteProjectService } from '../core/services.mjs';

export function registerBillingArea(app) {
  registerBillingRoutes(app, billingController, {
    baseUrl: () => cfg.publicBaseUrl,
    page,
    dashboardBody: billingDashboardBody
  });
  registerBillingWorkflowRoutes(app, billingWorkflows);
  registerSiteProjectRoutes(app, siteProjectService);
}
