// Every /api route says next to its path which MCP tool performs the same function. Approval
// and the coverage matrix follow from that, so there is no second list to keep in sync.

const declare = (siteops, options = {}) => ({ ...options, config: { ...options.config, siteops } });

/** The route does the same as one or more MCP tools and needs the same approval as they do.
    note explains a difference between the two in docs/UI-MCP-COVERAGE.md. */
export const capability = (tools, options, note) =>
  declare({ tools: [tools].flat(), ...(note ? { reason: note } : {}) }, options);

/** Deliberately without an MCP tool. The reason ends up in docs/UI-MCP-COVERAGE.md. */
export const dashboardOnly = (reason, { approval = false, ui } = {}, options) =>
  declare({ tools: [], reason, approval, ...(ui ? { ui } : {}) }, options);

// Reasons shared by several areas.
export const PROVIDER_SETUP =
  'Administrative Einrichtung oder Entfernung eines Zugangsdaten enthaltenden Providerkontos bleibt im Dashboard. MCP verwendet ausschließlich die gespeicherten Verbindungen.';
export const PERSONAL_CONSENT =
  'Anmeldung, Tokenfreigabe und Widerruf sind persönliche Sicherheitsentscheidungen im Dashboard oder beim OAuth-Client, keine vom Agenten ausführbaren Rechtevergaben.';
export const PROVIDER_RECONNECT =
  'Trennen und erneutes Autorisieren eines Providerkontos bleibt im persönlichen Verbindungsdialog. MCP darf dadurch seine Sicherheitsgrenzen nicht selbst verändern.';

/** What a request to this route needs, given the policy of its MCP tools. Unknown means approval. */
export function routeNeedsApproval(siteops, { approvalMode, toolNeedsApproval }) {
  if (siteops?.tools.length) return siteops.tools.some(name => toolNeedsApproval(name) !== false);
  return approvalMode === 'required' && siteops?.approval !== false;
}
