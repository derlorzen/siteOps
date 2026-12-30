import * as z from 'zod/v4';
import { umamiSite, umamiTrackingSet } from './umami.mjs';
import { umami } from '../core/services.mjs';
import { toolText } from '../mcp/context.mjs';

export function registerAnalyticsTools(registerTool) {
  registerTool(
    'umami_status',
    {
      description:
        'Verbindung zur selbst betriebenen Umami-Instanz prüfen (Erreichbarkeit, Anzahl Websites). Zugangsdaten kommen aus UMAMI_URL, UMAMI_USERNAME und UMAMI_PASSWORD.',
      inputSchema: z.object({}),
      _siteops: { module: 'analytics', service: 'umami.status', ui: '/websites', access: 'read', approval: false }
    },
    async () => toolText(await umami.status())
  );
  registerTool(
    'umami_stats',
    {
      description:
        'Cookielose Umami-Besucherstatistik einer Website lesen: Seitenaufrufe, Besucher, Besuche, Absprünge, Top-Seiten und Verweise für die letzten Tage.',
      inputSchema: z.object({ site: z.string().min(1).max(255), days: z.number().int().min(1).max(366).default(30) }),
      _siteops: { module: 'analytics', service: 'umami.stats', ui: '/websites', access: 'read', approval: false }
    },
    async ({ site, days }) => {
      const { site: row, domain } = await umamiSite(site);
      const website = await umami.findWebsite(domain);
      if (!website)
        return toolText({
          site: row.slug,
          domain,
          tracked: false,
          message: 'Für diese Domain gibt es keine Umami-Website.'
        });
      return toolText({ site: row.slug, domain, tracked: true, ...(await umami.stats(website.id, { days })) });
    }
  );
  registerTool(
    'umami_tracking_set',
    {
      description:
        'Umami-Statistik für eine verwaltete Website ein- oder ausschalten. Legt die Website bei Bedarf in Umami an. Bei LorzCMS (ab 3.7.0) wird Umami unter Datenschutz & Cookies gesetzt und lädt erst nach Einwilligung in „Statistik“. Bei anderen Websites wird nur das Snippet geliefert. Datenschutzerklärung separat ergänzen.',
      inputSchema: z.object({
        site: z.string().min(1).max(255),
        enabled: z.boolean(),
        privacyPath: z
          .string()
          .max(500)
          .regex(/^\/[a-zA-Z0-9_\/.-]*$/)
          .optional()
      }),
      _siteops: { module: 'analytics', service: 'umami.tracking', ui: '/lorzcms', access: 'write', approval: true }
    },
    async input => toolText(await umamiTrackingSet(input))
  );
}
