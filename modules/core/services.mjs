import nodemailer from 'nodemailer';
import { createActionApprovals } from '../../lib/action-approvals.mjs';
import { createAiUsage } from '../../lib/ai-usage.mjs';
import { createAllInklSslService } from '../../lib/allinkl-ssl.mjs';
import { createAllInklService } from '../../lib/allinkl.mjs';
import { createBackupJobs } from '../../lib/backup-jobs.mjs';
import { createBillingWorkflows } from '../../lib/billing-workflows.mjs';
import { createBillingController } from '../../lib/billing.mjs';
import { createCalendarBridge } from '../../lib/calendar-bridge.mjs';
import { createConnectionProfiles } from '../../lib/connection-profiles.mjs';
import { createCoolifyService } from '../../lib/coolify.mjs';
import { createCmsController } from '../../lib/lorzcms.mjs';
import { createMailService } from '../../lib/mail-service.mjs';
import { createProjectOverview } from '../../lib/project-overview.mjs';
import { createSearchConsoleService } from '../../lib/search-console.mjs';
import { createSiteDeletion } from '../../lib/site-deletion.mjs';
import { createSiteProjectService } from '../../lib/site-projects.mjs';
import { createThemeService } from '../../lib/siteops-theme.mjs';
import { createToolsService } from '../../lib/tools.mjs';
import { createUmamiClient } from '../../lib/umami.mjs';
import { createVideoAutopilot } from '../../lib/video-autopilot.mjs';
import { createVideoStudio } from '../../lib/video-studio.mjs';
import { createVideoSuiteAgent } from '../../lib/video-suite-agent.mjs';
import { createWebsiteFactory } from '../../lib/website-factory.mjs';
import { createWorkspaceActivity } from '../../lib/workspace-activity.mjs';
import { createWorkspaceOverview } from '../../lib/workspace-overview.mjs';
import { createWorkspaceSearch } from '../../lib/workspace-search.mjs';
import { createYouTubeUploadWorker } from '../../lib/youtube-upload.mjs';
import { createYouTubeService } from '../../lib/youtube.mjs';
import { fullBackup } from '../backup/backups.mjs';
import { archiveIssuedInvoice } from '../billing/archive.mjs';
import { registerCoolifyWebsite } from '../coolify/websites.mjs';
import { cfg } from './config.mjs';
import { q, db, locks } from './database.mjs';
import { encrypt, decrypt, key } from './secrets.mjs';
import { sendAlert } from '../monitoring/alerts.mjs';
import { storeSetting } from '../settings/settings.mjs';
import { connectSite } from '../websites/connections.mjs';
import { getSite, createSite, listSites } from '../websites/sites.mjs';

export const umami = createUmamiClient({ url: cfg.umamiUrl, username: cfg.umamiUsername, password: cfg.umamiPassword });
export const cmsController = createCmsController({
  q,
  db,
  locks,
  getSite,
  createSite,
  listSites,
  connectSite,
  encrypt,
  decrypt,
  resolveHostingConnection: async ({ profileId, existingSiteId, remoteRoot }) => {
    if (profileId) return connectionProfiles.resolve(profileId, remoteRoot);
    if (!existingSiteId) throw new Error('Gespeicherte Hosting-Verbindung fehlt.');
    const site = await getSite(existingSiteId);
    if (site.deployment_mode !== 'webspace') throw new Error('Diese Website besitzt keinen FTP-/SFTP-Zugang.');
    return {
      protocol: site.protocol,
      host: site.host,
      port: site.port,
      username: site.username,
      ...decrypt(site.encrypted_credentials),
      remoteRoot
    };
  },
  getAllInklProfile: accountId => allInklService.profileFor(accountId),
  prepareAllInkl: async input => {
    const provisioned = await allInklService.provision(input);
    // KAS does not issue Let's Encrypt certificates directly. Schedule a
    // managed ACME DNS-01 certificate after safely provisioning the subdomain.
    await sslService.enqueue({
      accountId: input.accountId,
      hostname: new URL(input.baseUrl).hostname,
      email: input.adminEmail
    });
    return provisioned;
  },
  linkSiteToProject: async (siteId, projectId) => siteProjectService.link(siteId, { project_id: projectId })
});
export const billingController = createBillingController({ db, archive: archiveIssuedInvoice });
export const siteProjectService = createSiteProjectService(db);
export const connectionProfiles = createConnectionProfiles({ db, encrypt, decrypt });
export const coolifyService = createCoolifyService({ db, locks, encrypt, decrypt });
export const allInklService = createAllInklService({ db, encrypt, decrypt, profiles: connectionProfiles, connectSite });
export const siteDeletion = createSiteDeletion({ db, getSite, listSites, connectSite, allInklService });
export const coolifyDeployer = coolifyService.deploymentManager({
  allInklService,
  registerWebsite: registerCoolifyWebsite
});
export const sslService = createAllInklSslService({ db, locks, encrypt, decrypt, allInklService, connectSite });
export const websiteFactory = createWebsiteFactory({
  allInklService,
  cmsController,
  defaultAdminEmail: cfg.websiteAdminEmail,
  hostingRootBase: cfg.websiteRootBase
});
export const mailService = createMailService({
  q,
  config: () => cfg,
  createTransport: options => nodemailer.createTransport(options)
});
export const billingWorkflows = createBillingWorkflows({
  db,
  billing: billingController,
  reminderEmail: () => cfg.alertEmail,
  sendMail: (message, metadata) => mailService.send(message, metadata)
});
export const workspaceSearch = createWorkspaceSearch({ db });
export const toolsService = createToolsService(db);
export const calendarBridge = createCalendarBridge({ db, encrypt, decrypt, publicBaseUrl: () => cfg.publicBaseUrl });
export const aiUsage = createAiUsage({ db, notify: sendAlert });
export const backupJobs = createBackupJobs({
  db,
  getSite,
  backup: site => fullBackup(site, site.backup_max_files || 10000)
});
export const workspaceActivity = createWorkspaceActivity(db);
export const projectOverview = createProjectOverview(db);
export const workspaceOverview = createWorkspaceOverview({
  db,
  activity: workspaceActivity,
  dueTasks: () => billingWorkflows.dueTasks()
});
export const actionApprovals = createActionApprovals({ db, encrypt, decrypt });
export const youtubeService = createYouTubeService({
  db,
  encrypt,
  decrypt,
  publicBaseUrl: () => cfg.publicBaseUrl,
  studio: () => videoStudioService
});
export const youtubeWorker = createYouTubeUploadWorker(youtubeService);
export const searchConsoleService = createSearchConsoleService({
  db,
  encrypt,
  decrypt,
  getSite,
  allInklService,
  owner: () => cfg.dashboardUser,
  publicBaseUrl: () => cfg.publicBaseUrl
});
export const videoStudioService = createVideoStudio({
  db,
  encrypt,
  decrypt,
  runnerUrl: () => cfg.browserRunnerUrl,
  runnerToken: () => cfg.browserRunnerToken,
  publicBaseUrl: () => cfg.publicBaseUrl,
  downloadKey: () => key()
});
export const videoSuiteService = createVideoSuiteAgent({
  db,
  encrypt,
  decrypt,
  studio: videoStudioService,
  usageService: aiUsage
});
export const videoAutopilotService = createVideoAutopilot({ db, studio: videoStudioService, suite: videoSuiteService });
export const themeService = createThemeService({ q, storeSetting });
