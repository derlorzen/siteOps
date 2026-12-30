import { setTimeout as wait } from 'node:timers/promises';

const minute = 60_000;
// Fixed categories only. No raw URLs, addresses, user input or provider responses in alerts.
export function createGuardrails({ notify, track, now = Date.now, pause = wait } = {}) {
  const events = new Map(),
    actors = new Map(),
    traps = new Map();
  let pending = 0;
  function count(store, key, ttl, maxKeys = 256) {
    const time = now();
    if (store.size >= maxKeys) {
      for (const [id, item] of store) if (item.until <= time) store.delete(id);
      if (store.size >= maxKeys && !store.has(key)) key = 'overflow';
    }
    let item = store.get(key);
    if (!item || time >= item.until) {
      item = { n: 0, until: time + ttl, next: item?.next || 0 };
      store.set(key, item);
      if (store !== events)
        setTimeout(() => {
          if (store.get(key) === item) store.delete(key);
        }, ttl).unref();
    }
    item.n++;
    return item;
  }
  function report(log, subject, threshold = 1) {
    const counter = count(events, subject, minute);
    if (counter.n < threshold || counter.next > now()) return;
    counter.next = now() + 30 * minute;
    log.warn({ count: counter.n }, subject);
    if (notify)
      void Promise.resolve()
        .then(() =>
          notify(subject, counter.n + ' Ereignis(se) innerhalb einer Minute. Bitte den Systemzustand prüfen.')
        )
        .catch(() => log.warn('SiteOps: Alarm konnte nicht zugestellt werden.'));
  }
  async function check(req, reply) {
    if (req.routeOptions.url) return;
    const path = req.url.split('?')[0].toLowerCase();
    if (
      !/^\/(?:\.env(?:\.\w+)?|\.git(?:\/.*)?|wp-login\.php|wp-admin(?:\/.*)?|phpmyadmin\/?|backup\.(?:zip|sql|tar\.gz)|\.siteops-tripwire\/archive)$/i.test(
        path
      )
    )
      return;
    // Socket peer only, discarded after the window. Even behind a shared proxy the
    // stricter limit applies exclusively to these nonexistent paths.
    const hit = count(traps, req.ip, minute);
    reply.header('Cache-Control', 'no-store');
    report(
      req.log,
      path === '/.siteops-tripwire/archive' ? 'SiteOps: Köderlink aufgerufen' : 'SiteOps: Zugriff auf gesperrte Pfade'
    );
    req.securityProbe = true;
    const limited = hit.n > 5 || pending >= 12;
    track?.(
      path.startsWith('/.siteops-tripwire/')
        ? 'tripwire'
        : /^\/backup/i.test(path)
          ? 'archive'
          : path.startsWith('/.')
            ? 'config'
            : 'admin',
      limited
    );
    if (limited) return reply.code(429).header('Retry-After', '60').send({ error: 'RATE_LIMITED' });
    pending++;
    try {
      await pause(120 * hit.n);
    } finally {
      pending--;
    }
    // Harmless, finite local tripwire. No fake login, data collection or real archive.
    reply.code(404);
    if (/^\/backup\./i.test(path)) return reply.type('text/plain').send('Empty archive. /.siteops-tripwire/archive\n');
    return reply.send({ error: 'NOT_FOUND', archive: '/.siteops-tripwire/archive' });
  }
  async function quota(req, reply) {
    if (!req.siteopsAuth?.subject || !['POST', 'PUT', 'PATCH'].includes(req.method)) return;
    const path = req.routeOptions.url;
    const upload = /\/(?:chat-images|uploads?|assets|intro-assets|releases|attachments|files\/upload)$/.test(path);
    const ai = /\/(?:chats\/:id\/(?:messages|retry)|agent|generate|chat|ask|suggest|ai)$/.test(path);
    if (!upload && !ai) return;
    const bucket = count(actors, (upload ? 'files:' : 'ai:') + req.siteopsAuth.subject, minute);
    if (bucket.n <= (upload ? 30 : 15)) return;
    return reply
      .header('Retry-After', String(Math.max(1, Math.ceil((bucket.until - now()) / 1000))))
      .code(429)
      .send({ error: 'RATE_LIMITED', message: 'Zu viele Anfragen. Bitte kurz warten und erneut versuchen.' });
  }
  async function observe(req, reply) {
    if (reply.statusCode >= 500) report(req.log, 'SiteOps: Häufung von Serverfehlern', 5);
    if (reply.elapsedTime >= 5000 && req.routeOptions.url) report(req.log, 'SiteOps: Viele langsame Anfragen', 10);
  }
  return { check, observe, quota };
}
