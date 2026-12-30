/* Shared accessibility for dynamic scroll regions and native form validation. */
(() => {
  'use strict';
  let scheduled = false,
    fieldNumber = 0;
  function update() {
    scheduled = false;
    for (const wrapper of document.querySelectorAll('.tablewrap,[class*="table-wrap"],.coolify-table')) {
      const scrolls = wrapper.scrollWidth > wrapper.clientWidth + 1;
      if (scrolls) {
        wrapper.tabIndex = 0;
        wrapper.setAttribute('role', 'region');
        wrapper.setAttribute(
          'aria-label',
          (wrapper.closest('section')?.querySelector('h2')?.textContent || 'Tabelle') + ' – horizontal scrollen'
        );
      } else if (
        wrapper.getAttribute('role') === 'region' &&
        wrapper.getAttribute('aria-label')?.endsWith('– horizontal scrollen')
      ) {
        wrapper.removeAttribute('tabindex');
        wrapper.removeAttribute('role');
        wrapper.removeAttribute('aria-label');
      }
    }
  }
  function schedule() {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(update);
    }
  }
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  const dirtyForms = new Set();
  document.addEventListener('input', event => {
    const form = event.target.closest('form[data-unsaved-guard]');
    if (form) dirtyForms.add(form.id);
  });
  document.addEventListener('change', event => {
    const form = event.target.closest('form[data-unsaved-guard]');
    if (form) dirtyForms.add(form.id);
  });
  document.addEventListener('siteops:form-saved', event => dirtyForms.delete(event.detail));
  window.addEventListener('beforeunload', event => {
    if (dirtyForms.size) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  window.addEventListener('resize', schedule, { passive: true });
  schedule();
  document.addEventListener(
    'invalid',
    event => {
      const field = event.target;
      if (!field.id) {
        do {
          field.id = 'siteops-field-' + ++fieldNumber;
        } while (document.querySelectorAll('#' + field.id).length > 1);
      }
      const id = field.id + '-validation';
      let error = document.getElementById(id);
      if (!error) {
        error = document.createElement('p');
        error.id = id;
        error.className = 'ui-field-error';
        field.insertAdjacentElement('afterend', error);
      }
      error.textContent = field.validity.valueMissing
        ? 'Fülle dieses Pflichtfeld aus.'
        : 'Prüfe den eingegebenen Wert und das erwartete Format.';
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute(
        'aria-describedby',
        [...(field.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean), id]
          .filter((value, index, all) => all.indexOf(value) === index)
          .join(' ')
      );
    },
    true
  );
  document.addEventListener('input', event => {
    const field = event.target;
    if (field.validity?.valid && field.getAttribute('aria-invalid') === 'true') {
      field.removeAttribute('aria-invalid');
      document.getElementById(field.id + '-validation')?.remove();
      const refs = (field.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter(id => id && id !== field.id + '-validation');
      if (refs.length) field.setAttribute('aria-describedby', refs.join(' '));
      else field.removeAttribute('aria-describedby');
    }
  });
})();

// A single guide follows the selected tab, also when a view updates by URL.
(() => {
  window.addEventListener('DOMContentLoaded', () => {
    const tabs = document.querySelectorAll('nav.ui-tabs,nav.ops-site-tabs');
    for (const nav of tabs) {
      let frame;
      function align() {
        const current = nav.querySelector('[aria-selected=true],[aria-current=page]');
        if (!current?.offsetWidth) {
          nav.classList.remove('gliding');
          return;
        }
        nav.style.setProperty('--tab-width', current.offsetWidth + 'px');
        nav.style.setProperty('--tab-left', current.offsetLeft + 'px');
        nav.style.setProperty('--tab-top', current.offsetTop + current.offsetHeight - nav.clientHeight + 'px');
        nav.classList.add('gliding');
      }
      function queue() {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(align);
      }
      new ResizeObserver(queue).observe(nav);
      new MutationObserver(queue).observe(nav, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['aria-current', 'aria-selected']
      });
      document.fonts.ready.then(queue);
    }
  });
  document.addEventListener('siteops:form-saved', event => {
    const form = document.getElementById(event.detail);
    const status = form?.querySelector('[role=status]') || form;
    if (!status) return;
    status.classList.add('save-confirmed');
    setTimeout(() => status.classList.remove('save-confirmed'), 600);
  });
})();

// The deliberate gesture supplements the server preview, text challenge and approval.
// Keyboard and pointer share one timer. Assistive clicks can explicitly confirm instead.
(() => {
  const target = 'button[data-hold-delete]';
  let active, timer, allowed;
  function cancel() {
    clearTimeout(timer);
    active?.classList.remove('holding');
    active = null;
  }
  function submit(button) {
    cancel();
    if (!button.isConnected || !button.getClientRects().length || button.disabled) return;
    allowed = button.form;
    try {
      allowed.requestSubmit(button);
    } finally {
      allowed = null;
    }
  }
  function begin(button) {
    if (active || button.disabled || !button.form.reportValidity()) return;
    active = button;
    button.classList.add('holding');
    timer = setTimeout(() => submit(button), 1000);
  }
  document.addEventListener(
    'submit',
    e => {
      if (e.target.querySelector(target) && allowed !== e.target) {
        e.preventDefault();
        e.stopImmediatePropagation();
        e.target.querySelector(target).focus();
      }
    },
    true
  );
  document.addEventListener('pointerdown', e => {
    const button = e.target.closest(target);
    if (!button || !e.isPrimary || e.button !== 0) return;
    button.focus();
    begin(button);
  });
  document.addEventListener('pointermove', e => {
    if (!active) return;
    const rect = active.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) cancel();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') cancel();
    if (!e.target.matches(target) || !['Enter', ' '].includes(e.key)) return;
    e.preventDefault();
    if (!e.repeat) begin(e.target);
  });
  document.addEventListener('click', e => {
    const button = e.target.closest(target);
    if (!button) return;
    e.preventDefault();
    if (
      e.detail === 0 &&
      button === document.activeElement &&
      !active &&
      window.confirm('Die ausgewählten Daten endgültig löschen?')
    )
      submit(button);
  });
  for (const name of ['pointerup', 'pointercancel', 'keyup', 'focusout', 'visibilitychange', 'contextmenu', 'input'])
    document.addEventListener(name, cancel, true);
  window.addEventListener('blur', cancel);
})();
