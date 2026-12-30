import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';

const compress = promisify(gzip);
const font = new URL(
  import.meta.resolve('@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2')
);
const icon = new URL('../public/siteops.svg', import.meta.url);

// Store only the route template. Calendar feeds, OAuth and downloads may carry secrets.
export const requestLogger = {
  serializers: {
    req: req => ({ method: req.method, route: req.routeOptions?.url || 'unmatched' })
  }
};

export function registerWorkspaceHttp(app, build, notFound) {
  const packed = new Map();
  let probes = 0;
  let nextReport = 0;
  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Robots-Tag', 'noindex, nofollow')
      .header('Content-Security-Policy', "object-src 'none'; base-uri 'self'; frame-ancestors 'self'");
    // Count only known non-routes. Never collect IPs, guesses or request bodies.
    if (
      !req.routeOptions.url &&
      /^\/(?:\.env(?:\.\w+)?|\.git(?:\/.*)?|wp-login\.php|wp-admin\/?|backup\.(?:zip|sql|tar\.gz))$/i.test(
        req.url.split('?')[0]
      )
    ) {
      probes++;
      if (Date.now() >= nextReport) {
        req.log.warn({ probes }, 'SiteOps: blocked requests for private files');
        nextReport = Date.now() + 60000;
      }
      return reply.code(404).header('Cache-Control', 'no-store').send({ error: 'NOT_FOUND' });
    }
  });
  app.addHook('onResponse', async (req, reply) => {
    if (reply.elapsedTime >= 1500)
      req.log.warn(
        { route: req.routeOptions.url, ms: Math.round(reply.elapsedTime), status: reply.statusCode },
        'SiteOps: slow request'
      );
  });
  app.addHook('onSend', async (req, reply, payload) => {
    // Only registered, fixed public resources. Never cache or compress session/API responses.
    const path = req.routeOptions.url;
    if (
      reply.statusCode !== 200 ||
      !/^\/assets\/[\w.-]+\.(?:js|css|svg|woff2|png)$/.test(path) ||
      !['GET', 'HEAD'].includes(req.method)
    )
      return payload;
    const etag = 'W/"siteops-' + build + '-' + path.slice(8) + '"';
    reply.header('Cache-Control', 'public, no-cache').header('ETag', etag).header('Vary', 'Accept-Encoding');
    if (req.headers['if-none-match'] === etag) {
      reply.code(304).removeHeader('Content-Length');
      return null;
    }
    if (
      typeof payload !== 'string' ||
      payload.length < 1024 ||
      reply.hasHeader('Content-Encoding') ||
      !String(req.headers['accept-encoding'] || '')
        .split(',')
        .some(x => /^\s*gzip\s*(;\s*q\s*=\s*(?:1(?:\.0+)?|0?\.\d*[1-9]\d*))?\s*$/i.test(x))
    )
      return payload;
    if (!packed.has(path))
      packed.set(
        path,
        compress(payload).catch(error => {
          packed.delete(path);
          throw error;
        })
      );
    const bytes = await packed.get(path);
    reply.header('Content-Encoding', 'gzip').removeHeader('Content-Length');
    return bytes;
  });
  app.get('/assets/siteops.svg', async (_req, reply) => reply.type('image/svg+xml').send(await readFile(icon)));
  app.get('/assets/plex-latin.woff2', async (_req, reply) => reply.type('font/woff2').send(await readFile(font)));
  app.get('/robots.txt', async (_req, reply) => reply.type('text/plain').send('User-agent: *\nDisallow: /\n'));
  app.setNotFoundHandler((req, reply) => {
    reply.code(404).header('Cache-Control', 'no-store');
    if (
      req.method === 'GET' &&
      req.headers.accept?.includes('text/html') &&
      !/^\/(?:api|assets|oauth|mcp)(?:[/?]|$)/.test(req.url)
    )
      return reply.type('text/html').send(notFound);
    return reply.send({ error: 'NOT_FOUND', message: 'Nicht gefunden.' });
  });
}
