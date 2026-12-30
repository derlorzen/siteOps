(() => {
  'use strict';
  const form = document.getElementById('aiLimitsForm');
  if (!form) return;
  function update({ limits, summary }) {
    const warnings = document.getElementById('aiWarnings');
    const format = value => new Intl.NumberFormat('de-DE').format(Number(value || 0));
    const checks = [
      ['Anfragen', summary.calls, limits.monthly_calls, 'aiCallCount'],
      ['Tokens', summary.accounted_tokens, limits.monthly_tokens, 'aiTokenCount'],
      ['Kosten', summary.estimated_usd, limits.monthly_usd, 'aiSpend']
    ];
    const messages = [];
    for (const [name, value, max, id] of checks) {
      const cell = document.getElementById(id);
      const unknown = id === 'aiSpend' && (summary.unknown_costs > 0 || value == null);
      cell.textContent =
        id === 'aiSpend'
          ? unknown
            ? 'Unbekannt'
            : new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD' }).format(Number(value))
          : format(value) + ' / ' + format(max);
      let bar = cell.querySelector('progress');
      if (!bar) {
        bar = document.createElement('progress');
        bar.setAttribute('aria-label', name + ' im Monatsbudget');
        cell.append(bar);
      }
      bar.hidden = unknown || !(max > 0);
      if (!bar.hidden) {
        bar.max = Number(max);
        bar.value = Number(value) || 0;
        const percent = Math.floor((value / max) * 100);
        if (percent >= 80)
          messages.push(name + ' bei ' + percent + ' % des Monatslimits.' + (percent >= 100 ? ' Limit erreicht.' : ''));
      }
    }
    if (summary.unknown_costs > 0)
      messages.push(
        'Für ' +
          format(summary.unknown_costs) +
          ' Aufrufe fehlt eine Kostenschätzung. Bitte Modellpreise und offene Aufrufe prüfen.'
      );
    warnings.textContent = messages.join(' ');
  }
  update(JSON.parse(document.getElementById('aiInitial').textContent));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.querySelector('button[type=submit]').disabled) return;
    const status = document.getElementById('aiLimitsStatus'),
      button = form.querySelector('button[type=submit]');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    status.textContent = 'Limits werden geprüft und gespeichert …';
    try {
      const input = new FormData(form),
        body = {
          monthly_calls: Number(input.get('monthly_calls')),
          monthly_tokens: Number(input.get('monthly_tokens')),
          monthly_usd: input.get('monthly_usd') ? Number(input.get('monthly_usd')) : null,
          prices: JSON.parse(input.get('prices'))
        };
      const response = await fetch('/api/ai/limits', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!response.ok) throw Error();
      const saved = await response.json().catch(() => {
        throw Error('Antwort nicht lesbar');
      });
      update(saved);
      if ([...input].some(([name, value]) => form.elements.namedItem(name)?.value !== value)) {
        status.textContent = 'Gespeichert. Neuere Änderungen sind noch offen.';
        return;
      }
      document.dispatchEvent(new CustomEvent('siteops:form-saved', { detail: 'aiLimitsForm' }));
      status.textContent = 'Limits gespeichert. Die Werte gelten für künftige Aufrufe.';
    } catch (error) {
      if (error instanceof SyntaxError) {
        const field = form.elements.prices;
        field.closest('details').open = true;
        field.focus();
        status.textContent = 'Modellpreise müssen gültiges JSON sein.';
        return;
      }
      status.textContent =
        'Die Limits konnten nicht gespeichert werden. Prüfe Zahlenwerte, Modellpreise und Verbindung.';
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  });
})();
