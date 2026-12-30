import { escapeHtml as esc } from './product-ui.mjs';

import { icon } from './ui-icons.mjs';
export { icon };
export const workspaceNavigation = [
  { href: '/', label: 'Arbeitszentrale', icon: 'home' },
  { href: '/favorites', label: 'Schnellzugriff', icon: 'star' },
  { href: '/security', label: 'Sicherheit', icon: 'shield' },
  {
    label: 'Betrieb',
    icon: 'globe',
    children: [
      { href: '/websites', label: 'Websites', icon: 'globe' },
      { href: '/incidents', label: 'Vorfälle', icon: 'alert' },
      { href: '/backups', label: 'Sicherungen', icon: 'database' },
      { href: '/jobs', label: 'Aufträge', icon: 'clock' }
    ]
  },
  {
    label: 'Infrastruktur',
    icon: 'database',
    children: [
      { href: '/infrastructure', label: 'Server & Ressourcen', icon: 'database' },
      { href: '/coolify', label: 'Coolify & Supabase', icon: 'cms' },
      { href: '/lorzobase', label: 'LorzoBase', icon: 'database' },
      { href: '/hosting', label: 'Hosting, DNS & SSL', icon: 'globe' },
      { href: '/updates', label: 'Updates', icon: 'tools' }
    ]
  },
  {
    label: 'Kunden & Projekte',
    icon: 'project',
    children: [
      { href: '/billing', label: 'Projekte', icon: 'project' },
      { href: '/billing/customers', label: 'Kunden', icon: 'person' },
      { href: '/billing/time', label: 'Zeiterfassung', icon: 'clock' },
      { href: '/billing/invoices', label: 'Rechnungen', icon: 'receipt' },
      { href: '/billing/activity', label: 'Aktivitäten', icon: 'clock' },
      { href: '/billing/settings', label: 'Abrechnung', icon: 'settings' }
    ]
  },
  {
    label: 'Inhalte',
    icon: 'cms',
    children: [
      { href: '/lorzcms', label: 'LorzCMS', icon: 'cms' },
      { href: '/video-suite', label: 'Video Suite', icon: 'video' },
      { href: '/youtube', label: 'YouTube & Kanäle', icon: 'video' }
    ]
  },
  {
    label: 'Analyse',
    icon: 'pulse',
    children: [
      { href: '/analysis', label: 'SEO & Tests', icon: 'tools' },
      { href: '/search-console', label: 'Google Search Console', icon: 'globe' }
    ]
  },
  {
    label: 'Automatisierung',
    icon: 'connection',
    children: [
      { href: '/jarvis', label: 'Jarvis', icon: 'jarvis' },
      { href: '/mcp-info', label: 'MCP & KI-Zugriff', icon: 'connection' },
      { href: '/ai', label: 'KI & Kosten', icon: 'receipt' },
      { href: '/calendar-bridge', label: 'Kalender-Brücke', icon: 'clock' },
      { href: '/tools', label: 'Werkzeuge', icon: 'tools' }
    ]
  },
  {
    label: 'Einstellungen',
    icon: 'settings',
    children: [
      { href: '/settings#system', label: 'Darstellung', icon: 'settings' },
      { href: '/settings#backups', label: 'GitHub & Backups', icon: 'project' },
      { href: '/settings#defaults', label: 'Website-Standards', icon: 'project' },
      { href: '/settings#alerts', label: 'Benachrichtigungen', icon: 'clock' },
      { href: '/mail-archive', label: 'Mailarchiv', icon: 'receipt' },
      { href: '/settings#seo', label: 'SEO & Tests', icon: 'globe' }
    ]
  }
];
export function renderWorkspaceShell(body, title) {
  const link = (item, parent) =>
    `<a href="${esc(item.href)}" class="ops-nav-item${parent ? ' ops-nav-subitem' : ''}" data-workspace-href="${esc(item.href)}"${parent ? ` data-nav-parent="${esc(parent)}"` : ''}><span class="ops-nav-icon" aria-hidden="true">${icon(item.icon)}</span><span>${esc(item.label)}</span></a>`;
  const menu = workspaceNavigation
    .map(item =>
      item.children
        ? `<details class="siteops-nav-group" data-nav-group="${esc(item.label)}"><summary><span class="ops-nav-icon" aria-hidden="true">${icon(item.icon)}</span><span>${esc(item.label)}</span><span class="siteops-nav-chevron" aria-hidden="true">${icon('down')}</span></summary><div class="siteops-nav-children">${item.children.map(child => link(child, item.label)).join('')}</div></details>`
        : link(item)
    )
    .join('');
  return `<div class="siteops-shell ops-workspace"><a class="siteops-skip" href="#siteopsMain">Zum Inhalt springen</a><header class="siteops-topbar ops-workspace-bar"><button type="button" class="siteops-menu-toggle" aria-controls="siteopsSidebar" aria-expanded="false" aria-label="Hauptmenü öffnen">${icon('menu')}</button><a class="siteops-brand" href="/"><img width="34" height="34" src="/assets/siteops.svg" alt=""><span>SiteOps</span></a><nav class="siteops-breadcrumb" aria-label="Aktueller Arbeitsbereich"><strong id="siteopsCurrentPage">${esc(title)}</strong></nav><div class="ops-top-actions"><a href="/setup" class="ops-top-new" hidden>Website hinzufügen</a></div></header><aside class="siteops-sidebar ops-sidebar" id="siteopsSidebar"><nav class="ops-side-links" aria-label="SiteOps-Navigation">${menu}</nav><div class="ops-side-footer"><button type="button" class="ghost" id="toggleTheme" aria-pressed="false">${icon('moon')}<span>Dunkelmodus</span><i aria-hidden="true"></i></button><a href="/logout" class="siteops-logout">${icon('logout')}Abmelden</a></div></aside><button type="button" class="siteops-nav-backdrop" aria-label="Hauptmenü schließen" hidden></button><div class="siteops-content ops-content"><main class="ops-main" id="siteopsMain" tabindex="-1">${body}</main></div></div>`;
}
