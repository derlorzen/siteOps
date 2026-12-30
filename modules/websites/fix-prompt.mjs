import { backupStatus } from '../backup/backups.mjs';
import { q } from '../core/database.mjs';
import { getIncident } from '../monitoring/incidents.mjs';
import { seoPageGet, seoIssuesList } from '../seo/results.mjs';
import { getSite } from './sites.mjs';

function fixPromptBase(site) {
  return `Arbeite an der verwalteten Website "${site.name}" (${site.domain}) über das verbundene SiteOps-MCP. Website-Typ: ${site.site_type}. Deployment: ${site.deployment_mode || 'webspace'}.

Wichtig:
- Untersuche zuerst die Ursache, statt nur das Symptom zu verstecken.
- Nutze zunächst site_overview und danach files_find/text_search/file_read für die relevanten Quelldateien.
- Bei Git-Deployment ist das konfigurierte Repository die Source of Truth; ändere nicht parallel den Live-Webspace.
- Erstelle für Änderungen ausschließlich einen change_preview mit einer möglichst kleinen, nachvollziehbaren Änderung.
- Rufe change_apply NICHT auf. Gib mir zuerst preview_id, betroffene Dateien, Ursache, Änderung und erwartete Wirkung zurück.
- Deaktiviere keine Prüfungen, Monitoring-, Security-, SEO- oder Accessibility-Regeln, nur damit der Fehler verschwindet.
- Nach meiner späteren Freigabe soll die Änderung mit site_status und dem passenden SEO-/Synthetic-Test validiert werden.

`;
}
export async function buildFixPrompt({ kind, site: siteRef, id, issueCode }) {
  if (kind === 'seo_page') {
    const p = await seoPageGet(Number(id)),
      site = await getSite(p.site_id),
      issues = (Array.isArray(p.issues) ? p.issues : []).filter(x => !issueCode || x.code === issueCode),
      problem = issues.length
        ? issues.map(x => x.level.toUpperCase() + ' ' + x.code + ': ' + x.text).join('\n')
        : 'SEO-/Quality-Problem auf dieser Seite';
    return {
      title: 'Fix ' + (issueCode || 'SEO issues') + ' · ' + site.domain,
      prompt:
        fixPromptBase(site) +
        `Problemquelle: SiteOps Website Quality Audit
URL: ${p.url}
Title: ${p.title || '(kein Title)'}
HTTP: ${p.status_code}
Canonical: ${p.canonical || '(kein Canonical)'}
H1: ${JSON.stringify(p.h1 || [])}
Probleme:
${problem}

Behebe die technische Ursache passend zur vorhandenen Codebasis. Prüfe insbesondere Templates/Layouts, SEO-Konfiguration, interne Links oder Header-Konfiguration, je nach Fehlerart. Erzeuge anschließend den change_preview.`
    };
  }
  if (kind === 'seo_site') {
    const site = await getSite(siteRef),
      data = await seoIssuesList(site.id, { limit: 80 }),
      issues = data.issues.filter(x => x.level !== 'info').slice(0, 40);
    return {
      title: 'Fix Website Quality · ' + site.domain,
      prompt:
        fixPromptBase(site) +
        `Problemquelle: letzter SiteOps Website Quality Audit
Aktuelle Fehler/Warnungen:
${issues.map(x => x.level.toUpperCase() + ' ' + x.code + ' · ' + x.url + ' · ' + x.text).join('\n') || 'Keine Fehlerdetails vorhanden.'}

Priorisiere gemeinsame Root Causes und Template-Probleme, damit nicht dieselbe Korrektur seitenweise dupliziert wird. Erzeuge einen oder mehrere logisch getrennte change_preview-Vorschläge, aber wende nichts an.`
    };
  }
  if (kind === 'incident') {
    const incident = await getIncident(id),
      site = await getSite(incident.site_id);
    return {
      title: 'Fix Incident · ' + site.domain,
      prompt:
        fixPromptBase(site) +
        `Problemquelle: SiteOps Monitoring Incident
Incident: ${incident.title}
Status: ${incident.status}
Gestartet: ${incident.created_at}
Details:
${JSON.stringify(incident.details || {}, null, 2)}
Letzte Ereignisse:
${JSON.stringify((incident.events || []).slice(0, 8), null, 2)}

Diagnostiziere, ob die Ursache im Deployment/Code, Redirect/DNS/SSL, WordPress oder in einer externen Abhängigkeit liegt. Wenn eine Codeänderung sinnvoll ist, erzeuge einen change_preview; wenn nicht, nenne die konkrete operative Maßnahme.`
    };
  }
  if (kind === 'monitor') {
    const site = await getSite(siteRef),
      check = (
        await q(
          'select id,ok,http_status,response_ms,ssl_days,error,details,created_at from monitor_checks where site_id=? order by created_at desc limit 1',
          [site.id]
        )
      ).rows[0];
    if (!check) throw new Error('No monitor check available');
    return {
      title: 'Fix Monitoring · ' + site.domain,
      prompt:
        fixPromptBase(site) +
        `Problemquelle: SiteOps Monitoring
Letzter Check: ${check.created_at}
Status: ${check.ok ? 'OK' : 'FEHLER'}
HTTP: ${check.http_status ?? 'unbekannt'}
Response: ${check.response_ms ?? 'unbekannt'} ms
SSL-Restlaufzeit: ${check.ssl_days ?? 'unbekannt'} Tage
Fehler: ${check.error || '(kein allgemeiner Fehlertext)'}
Diagnose:
${JSON.stringify(check.details || {}, null, 2)}

Prüfe zuerst mit site_status, ob der Fehler noch besteht. Analysiere danach Redirects, erwarteten Inhalt/Titel, DNS/SSL, WordPress REST sowie relevante Quelldateien. Wenn die Ursache in Code oder Konfiguration der Website liegt, erzeuge einen change_preview. Wenn DNS, Zertifikat, Hosting oder eine externe Abhängigkeit die Ursache ist, nenne stattdessen die konkrete operative Maßnahme. Wende nichts ungefragt an.`
    };
  }
  if (kind === 'backup') {
    const site = await getSite(siteRef),
      status = await backupStatus(site.id);
    return {
      title: 'Fix Backup · ' + site.domain,
      prompt:
        fixPromptBase(site) +
        `Problemquelle: SiteOps Backup
Backup aktiviert: ${status.enabled}
Intervall: ${status.intervalSeconds} Sekunden
Max. Dateien: ${status.maxFiles}
Letztes Backup:
${JSON.stringify(status.last || {}, null, 2)}
Backup-State:
${JSON.stringify(status.state || {}, null, 2)}

Analysiere mit backup_status, deployment_info und site_connection_test, warum das Backup fehlschlägt. Prüfe insbesondere Source-of-Truth, Dateilimits/Ausschlüsse, GitHub-Backupziel und Verbindungszugriff. Wenn der Fehler in der verwalteten Website bzw. ihrer Struktur liegt, erzeuge einen sicheren change_preview. Wenn es eine SiteOps-/Credential-/Hosting-Konfiguration ist, nenne exakt die Einstellung oder operative Maßnahme und ändere keine Prüfung, um den Fehler zu verstecken.`
    };
  }
  if (kind === 'synthetic') {
    const run = (
      await q(
        'select r.*,t.name,t.start_url,t.steps,s.name site_name,s.domain,s.site_type,s.deployment_mode from synthetic_runs r join synthetic_tests t on t.id=r.test_id join sites s on s.id=r.site_id where r.id=?',
        [id]
      )
    ).rows[0];
    if (!run) throw new Error('Synthetic run not found');
    const site = {
      name: run.site_name,
      domain: run.domain,
      site_type: run.site_type,
      deployment_mode: run.deployment_mode
    };
    return {
      title: 'Fix Browser Test · ' + run.name,
      prompt:
        fixPromptBase(site) +
        `Problemquelle: SiteOps Synthetic Browser Test
Test: ${run.name}
Start-URL: ${run.start_url}
Status: ${run.status}
Fehler: ${run.error || '(kein Fehlertext)'}
Visual mismatch: ${run.visual_mismatch == null ? 'nicht geprüft' : (Number(run.visual_mismatch) * 100).toFixed(2) + '%'}
Testschritte:
${JSON.stringify(run.steps || [], null, 2)}
Runner-Ergebnis:
${JSON.stringify(run.result || {}, null, 2)}

Reproduziere den fehlschlagenden Schritt gedanklich anhand des Codes. Achte besonders auf geänderte Selektoren, Navigation, JavaScript-Fehler, API-/Asset-Fehler und visuelle Regressionen. Passe den Test nur dann an, wenn die Website absichtlich geändert wurde und der Test nachweislich veraltet ist; ansonsten behebe die Website. Erzeuge bei Codeänderungen einen change_preview und wende ihn nicht an.`
    };
  }
  throw new Error('Unknown fix prompt kind');
}
