import { startBackupWorker } from '../backup/backups.mjs';
import {
  videoAutopilotService,
  youtubeWorker,
  searchConsoleService,
  calendarBridge,
  mailService,
  billingWorkflows,
  cmsController,
  sslService,
  coolifyService,
  coolifyDeployer
} from '../core/services.mjs';
import { startMonitor } from '../monitoring/monitor.mjs';
import { startSyntheticWorker } from '../synthetics/tests.mjs';
import { changeApplyJobs } from '../websites/changes.mjs';

export function startWorkers(app, { lorzoBase }) {
  const stopVideoAutopilot = videoAutopilotService.startWorker();
  app.addHook('onClose', async () => stopVideoAutopilot());

  youtubeWorker.start();
  const stopSearchConsole = searchConsoleService.start();
  app.addHook('onClose', async () => stopSearchConsole());

  const stopLorzoBase = lorzoBase.monitor.start();
  app.addHook('onClose', async () => stopLorzoBase());

  const stopCalendarBridge = calendarBridge.start();
  app.addHook('onClose', async () => stopCalendarBridge());

  startMonitor();
  mailService.cleanup().catch(() => console.warn('Mail archive cleanup failed'));
  setInterval(() => {
    mailService.cleanup().catch(() => console.warn('Mail archive cleanup failed'));
  }, 86400000).unref();
  // Durable, DB-locked maintenance rules; process overdue rules after startup as well.
  billingWorkflows.runRecurring().catch(error => console.error('recurring billing startup', error));
  billingWorkflows.notifyDue().catch(error => console.error('billing due reminder startup', error));
  setInterval(
    () => {
      billingWorkflows.runRecurring().catch(error => console.error('recurring billing worker', error));
      billingWorkflows.notifyDue().catch(error => console.error('billing due reminder worker', error));
    },
    15 * 60 * 1000
  ).unref();
  startBackupWorker();
  changeApplyJobs.startWorker();
  startSyntheticWorker();
  cmsController.startWorker();
  sslService.startWorker();
  coolifyService.startWorker();
  coolifyDeployer.startWorker();
}
