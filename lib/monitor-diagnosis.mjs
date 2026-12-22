const rules = {
  deployment: ['Anwendungszustand unbestätigt', 'Containerstatus und Prüfpfad in Coolify vergleichen.'],
  dns: ['DNS-Auflösung prüfen', 'Domain und DNS-Einträge beim Hoster abgleichen.'],
  http: ['HTTP-Status weicht ab', 'Zieladresse, Weiterleitungen und erwarteten Status prüfen.'],
  ssl: ['Zertifikat prüfen', 'Gültigkeit und automatische Verlängerung kontrollieren.'],
  domain: ['Domain läuft bald ab', 'Verlängerung beim Registrar kontrollieren.'],
  title: ['Seitentitel weicht ab', 'Den aktuellen Titel mit der Prüfregel vergleichen.'],
  content: ['Erwarteter Text fehlt', 'Seiteninhalt und hinterlegten Suchtext abgleichen.'],
  wordpress: ['WordPress-Prüfung fehlgeschlagen', 'Die WordPress-Schnittstelle prüfen.'],
  speed: ['Antwortzeit überschritten', 'Antwortzeit mit dem eingestellten Grenzwert vergleichen.']
};
export function diagnose(raw) {
  let data = raw;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      data = null;
    }
  }
  const result = data?.result || data || {};
  const failed = Object.keys(rules).filter(key => result.checks?.[key] === false);
  const first = failed[0];
  const http =
    result.status != null && Number.isInteger(Number(result.status))
      ? 'HTTP ' + Number(result.status)
      : 'HTTP-Status fehlt';
  const reason =
    first === 'http' && result.status == null ? 'Keine HTTP-Antwort' : rules[first]?.[0] || 'Prüfung fehlgeschlagen';
  return {
    reason,
    http,
    hint: rules[first]?.[1] || 'Letzte Messung und Prüfregeln vergleichen.',
    failed: failed.map(k => rules[k][0]),
    title: first === 'title' ? String(result.title || '–').slice(0, 200) : ''
  };
}
export function alertTitle(domain, result) {
  return (
    (result.status == null ? 'Prüfung unbestätigt' : 'HTTP ' + result.status) +
    ' · ' +
    domain +
    ' · ' +
    diagnose(result).reason
  );
}
export function diagnosisBlock(site, latest, esc) {
  if (!site.enabled || !site.monitor_enabled || !latest || latest.ok) return '';
  const d = diagnose(latest.details || { status: latest.http_status });
  return `<div class="ops-diagnosis"><strong>${esc(d.reason)}</strong><p>${esc(d.http)} · ${esc(d.hint)}</p>${d.title ? '<p>Ist: ' + esc(d.title) + ' · Soll: ' + esc(site.monitor_expected_title || '–') + '</p>' : ''}${d.failed.length > 1 ? '<p>' + esc(d.failed.slice(1).join(' · ')) + '</p>' : ''}<a href="#settings">Prüfregeln öffnen</a> <a href="#history">Verlauf ansehen</a></div>`;
}
