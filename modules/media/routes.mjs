import { registerGoogleReconnectRoutes } from '../../lib/google-reconnect.mjs';
import { registerSearchConsoleRoutes } from '../../lib/search-console-api.mjs';
import { renderSearchConsole, renderSearchConsoleOverview } from '../../lib/search-console-ui.mjs';
import { registerVideoAutopilotRoutes } from '../../lib/video-autopilot.mjs';
import { renderVideoStudio } from '../../lib/video-studio-ui.mjs';
import { registerVideoStudioRoutes } from '../../lib/video-studio.mjs';
import { registerVideoSuiteRoutes } from '../../lib/video-suite-agent.mjs';
import { registerVideoTestFileRoutes } from '../../lib/video-test-files.mjs';
import { registerYouTubeRoutes } from '../../lib/youtube-api.mjs';
import { renderYouTube } from '../../lib/youtube-ui.mjs';
import { buildInfo, cfg } from '../core/config.mjs';
import { page } from '../core/page.mjs';
import {
  searchConsoleService,
  videoAutopilotService,
  videoStudioService,
  videoSuiteService,
  youtubeService,
  youtubeWorker
} from '../core/services.mjs';
import { getSite, listSites } from '../websites/sites.mjs';

export function registerMediaRoutes(app) {
  registerVideoSuiteRoutes(app, videoSuiteService, {
    page,
    render: renderVideoStudio,
    origin: () => new URL(cfg.publicBaseUrl).origin
  });
  registerVideoStudioRoutes(app, videoStudioService, page, renderVideoStudio, () => new URL(cfg.publicBaseUrl).origin);
  registerVideoAutopilotRoutes(app, videoAutopilotService);
  registerVideoTestFileRoutes(app, videoStudioService.testFiles);
  registerYouTubeRoutes(app, youtubeService, {
    page,
    render: () => renderYouTube(buildInfo.build),
    origin: () => new URL(cfg.publicBaseUrl).origin,
    worker: youtubeWorker
  });
  app.get('/search-console', async (_req, reply) => {
    const [sites, status, overview] = await Promise.all([
      listSites(),
      searchConsoleService.status(),
      searchConsoleService.overview()
    ]);
    const html = renderSearchConsoleOverview(sites, status, overview, buildInfo.build);
    return reply.type('text/html').send(page('Google Search Console', html));
  });
  registerGoogleReconnectRoutes(app, { youtube: youtubeService, searchConsole: searchConsoleService });
  registerSearchConsoleRoutes(app, searchConsoleService, {
    page,
    render: site => renderSearchConsole(site, buildInfo.build),
    getSite,
    origin: () => new URL(cfg.publicBaseUrl).origin
  });
}
