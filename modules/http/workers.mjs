import { createScheduler } from '../../lib/scheduler.mjs';
import { backupWorker } from '../backup/backups.mjs';
import { locks } from '../core/database.mjs';
import {
  billingWorkflows,
  calendarBridge,
  cmsController,
  coolifyDeployer,
  coolifyService,
  mailService,
  searchConsoleService,
  sslService,
  videoAutopilotService,
  videoStudioService,
  youtubeWorker
} from '../core/services.mjs';
import { monitorWorker } from '../monitoring/monitor.mjs';
import { syntheticWorker } from '../synthetics/tests.mjs';
import { changeApplyJobs } from '../websites/changes.mjs';

const MINUTE = 60_000;

// Everything SiteOps does without a request. Name, pause and lock are stated at each worker.
export const backgroundWorkers = ({ lorzoBase, security }) => [
  monitorWorker,
  backupWorker,
  syntheticWorker,
  changeApplyJobs.worker,
  cmsController.worker,
  sslService.worker,
  coolifyService.worker,
  coolifyDeployer.worker,
  lorzoBase.monitor.worker,
  calendarBridge.worker,
  searchConsoleService.worker,
  videoAutopilotService.worker,
  youtubeWorker.worker,
  { name: 'video-import-cleanup', every: 60 * MINUTE, run: () => videoStudioService.imports.cleanup() },
  ...security.workers,
  { name: 'mail-archive', every: 24 * 60 * MINUTE, run: () => mailService.cleanup() },
  // The rules themselves are locked in the database, overdue ones also run right after a start.
  { name: 'billing-recurring', every: 15 * MINUTE, run: () => billingWorkflows.runRecurring() },
  { name: 'billing-due', every: 15 * MINUTE, run: () => billingWorkflows.notifyDue() }
];

export function startWorkers(app, services) {
  const scheduler = createScheduler({ locks });
  for (const worker of backgroundWorkers(services)) scheduler.add(worker);
  scheduler.start();
  app.addHook('onClose', () => scheduler.stop());
}
