import { cmsController, umami } from '../core/services.mjs';
import { getSite } from '../websites/sites.mjs';

export async function umamiSite(siteRef) {
  const site = await getSite(siteRef);
  const domain = String(site.domain || '').replace(/^www\./, '');
  return { site, domain };
}
export async function umamiTrackingSet({ site: siteRef, enabled, privacyPath }) {
  const { site, domain } = await umamiSite(siteRef);
  const installation = (await cmsController.overview()).installations.find(i => i.siteId === site.id) || null;
  const website = enabled ? await umami.ensureWebsite({ domain, name: site.name }) : await umami.findWebsite(domain);
  const base = {
    site: site.slug,
    domain,
    umami: website ? { websiteId: website.id, created: Boolean(website.created), url: umami.origin } : null
  };
  if (installation) {
    const applied = await cmsController.applyUmami(installation.id, {
      enabled,
      host: umami.origin,
      websiteId: website?.id,
      privacyPath
    });
    return {
      ...base,
      lorzcms: applied,
      message: applied.umamiEnabled
        ? applied.consentReady
          ? 'Umami lädt nach Einwilligung in „Statistik“. Datenschutzerklärung um Umami ergänzen.'
          : 'Umami ist eingetragen, aber ohne erkannte Datenschutzseite erscheint kein Einwilligungsdialog. privacyPath angeben.'
        : 'Umami ist für diese Website ausgeschaltet.'
    };
  }
  return {
    ...base,
    lorzcms: null,
    snippet: website
      ? '<script defer src="' +
        umami.origin +
        '/script.js" data-website-id="' +
        website.id +
        '" data-domains="' +
        domain +
        '"></script>'
      : null,
    message:
      'Keine LorzCMS-Installation. Das Snippet nur nach Einwilligung in Statistik laden und in der Datenschutzerklärung beschreiben.'
  };
}
