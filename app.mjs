import { db } from './modules/core/database.mjs';
import { migrate } from './modules/core/migrations.mjs';
import { start } from './modules/http/app.mjs';
import { checkRuntime } from './modules/mcp/runtime-check.mjs';

// Entry point only. Every area lives in modules/<area>/, the shared parts in modules/core/
// and the construction of all services in modules/core/services.mjs. See docs/ARCHITEKTUR.md.
export { buildApplication } from './modules/http/app.mjs';
export { page } from './modules/core/page.mjs';
export { settingsPage } from './modules/settings/page.mjs';
export { mcpInfoPage } from './modules/mcp/page.mjs';
export { siteOperationsPage } from './modules/websites/pages.mjs';
export { seoDashboardPage } from './modules/seo/pages.mjs';
export { syntheticTestsPage } from './modules/synthetics/page.mjs';
export { setupPage } from './modules/websites/setup-page.mjs';
export { FtpAdapter } from './modules/websites/connections.mjs';
export {
  commitPaths,
  readCommitMaybe,
  isUtf8Text,
  gitTreeEntryPayload,
  githubRateLimitMessage,
  githubRetryDelayMs,
  gitBlobSha,
  applyTreeMapUpdates,
  commitTreeChanges,
  branchHeadMatches
} from './modules/backup/github.mjs';
export { createPreview } from './modules/websites/changes.mjs';
export { registerCoolifyWebsite } from './modules/coolify/websites.mjs';
export { mcpAuth } from './modules/mcp/auth.mjs';
export { mcpServer } from './modules/mcp/server.mjs';
export { migrate } from './modules/core/migrations.mjs';
export { q, db } from './modules/core/database.mjs';
export { seoExtractDocument, seoFetchDocument, crawlSeoPage } from './modules/seo/crawl.mjs';
export { seoHostKey, seoSameSiteHost, seoSiteUrlKey, seoCrawlableUrl } from './modules/seo/urls.mjs';
export { seoPublicLinkGuard } from './modules/seo/audit.mjs';
export { fmtDateTime, fmtDate } from './modules/core/format.mjs';
export {
  seoTokens,
  calcWdfIdf,
  seoHasEntitySchema,
  seoHasImpressumLink,
  seoAiBotAccess
} from './modules/seo/analysis.mjs';

// Some hosts (e.g. Hostinger's Node.js hosting) run the entry file through a
// wrapper/loader where `import.meta.url` never equals the resolved
// `process.argv[1]` path, so a "was this file run directly" check silently
// never fires and the app never calls listen(). Always run on import; tests
// that need to import app.mjs without booting the server opt out explicitly
// via SITEOPS_TEST_NO_AUTOSTART instead.
if (!process.env.SITEOPS_TEST_NO_AUTOSTART) await runCli();

async function runCli() {
  if (process.argv.includes('--check-runtime')) {
    await checkRuntime();
  } else if (process.argv.includes('--migrate')) {
    await migrate();
    await db.end();
    console.log('Database schema applied.');
  } else {
    start().catch(e => {
      console.error(e);
      process.exit(1);
    });
  }
}
