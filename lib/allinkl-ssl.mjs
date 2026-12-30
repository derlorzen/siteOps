import crypto, { X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import { promises as dns } from 'node:dns';
import * as z from 'zod/v4';
import { normalizeHost, splitSubdomain, kasDomainNames } from './allinkl.mjs';
import { createAllInklHttpChallenge } from './allinkl-http-challenge.mjs';
import { createBackoff } from './scheduler.mjs';

const RENEW_WINDOW_MS = 30 * 86400_000;
// ALL-INKL's DNS changes can require several hours before authoritative
// nameservers serve a fresh TXT record; four minutes was insufficient.
const MAX_DNS_WAIT_MS = 6 * 60 * 60 * 1000;

export const allinklSslRequestSchema = z.object({
  accountId: z.uuid(),
  hostname: z.string().trim().max(253),
  email: z.email(),
  autoRenew: z.boolean().default(true)
});

export function sslDnsName(hostname, domains) {
  const host = normalizeHost(hostname);
  const { parent, label } = splitSubdomain(host, domains);
  return { zone: parent, relative: '_acme-challenge.' + label, fqdn: '_acme-challenge.' + host };
}

export function inspectCertificate({ hostname, certificate, privateKey }) {
  const host = normalizeHost(hostname);
  const pem = String(certificate);
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
  if (!blocks.length || blocks.length > 10) throw new Error('Ungültiges X.509-Zertifikat.');
  const leaf = new X509Certificate(blocks[0]);
  if (!leaf.checkHost(host)) throw new Error('Zertifikat gilt nicht für die angefragte Subdomain.');
  if (new Date(leaf.validTo).getTime() <= Date.now()) throw new Error('Das Zertifikat ist abgelaufen.');
  const key = crypto.createPrivateKey(privateKey);
  const publicFromKey = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
  const publicFromCert = leaf.publicKey.export({ type: 'spki', format: 'der' });
  if (!publicFromKey.equals(publicFromCert))
    throw new Error('SSL-Zertifikat und privater Schlüssel passen nicht zusammen.');
  const fingerprint = leaf.fingerprint256.toLowerCase().replaceAll(':', '');
  return {
    leaf: blocks[0] + '\n',
    chain: blocks
      .slice(1)
      .map(x => x + '\n')
      .join(''),
    expiresAt: new Date(leaf.validTo),
    fingerprint
  };
}

export async function checkHostTls(hostname, { connect = tls.connect, timeoutMs = 7000 } = {}) {
  const host = normalizeHost(hostname);
  return new Promise(resolve => {
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(value);
    };
    const socket = connect({ host, port: 443, servername: host, rejectUnauthorized: true, timeout: timeoutMs }, () => {
      try {
        if (!socket.authorized) return finish({ ok: false });
        const cert = socket.getPeerCertificate(true);
        if (!cert?.fingerprint256) return finish({ ok: false });
        finish({ ok: true, fingerprint: cert.fingerprint256.toLowerCase().replaceAll(':', '') });
      } catch {
        finish({ ok: false });
      }
    });
    socket.on('timeout', () => finish({ ok: false }));
    socket.on('error', () => finish({ ok: false }));
  });
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function waitForDnsTxt(
  host,
  expected,
  { resolveTxt = dns.resolveTxt, sleep = delay, timeoutMs = MAX_DNS_WAIT_MS } = {}
) {
  const stop = Date.now() + timeoutMs;
  while (Date.now() < stop) {
    try {
      const values = (await resolveTxt(host)).map(chunks => chunks.join(''));
      if (values.includes(expected)) return;
    } catch {
      // DNS propagation may be incomplete.
    }
    await sleep(Math.min(10000, Math.max(0, stop - Date.now())));
  }
  throw new Error('ACME DNS-TXT-Eintrag wurde nicht öffentlich sichtbar. Nameserver/DNS-Verteilung prüfen.');
}

/** acme-client 5 returns the final DNS-01 TXT value, not the raw token.keythumbprint.
 * Hashing it again breaks both library-side verification and Let's Encrypt.
 */
export function acmeDns01TxtValue(keyAuthorization) {
  if (typeof keyAuthorization !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(keyAuthorization))
    throw new Error('Ungültiger DNS-01-Prüfwert des ACME-Clients.');
  return keyAuthorization;
}

async function defaultIssuer({ hostname, email, accountKey, addTxt, removeTxt, checkTxt, httpChallenge, staging }) {
  const acme = (await import('acme-client')).default;
  const key = accountKey || (await acme.crypto.createPrivateKey());
  const [privateKey, csr] = await acme.crypto.createCsr({ commonName: hostname, altNames: [hostname] });
  const client = new acme.Client({
    directoryUrl: staging ? acme.directory.letsencrypt.staging : acme.directory.letsencrypt.production,
    accountKey: key
  });
  const challengeType = httpChallenge ? 'http-01' : 'dns-01';
  const active = [];
  const cleanup = async item => {
    if (item.type === 'http-01') await httpChallenge.remove(item.token, item.authorization);
    else await removeTxt(item.authorization);
  };
  let certificate;
  try {
    certificate = await client.auto({
      csr,
      email,
      termsOfServiceAgreed: true,
      // ALL-INKL TXT records may take 3-4 hours to propagate. Existing
      // SiteOps webspace sites can use immediate file-based HTTP-01 instead.
      challengePriority: [challengeType],
      challengeCreateFn: async (authz, challenge, keyAuthorization) => {
        if (challenge.type !== challengeType || authz.identifier?.value !== hostname)
          throw new Error('Unerwartete ACME-Identität oder Challenge.');
        if (challengeType === 'http-01') {
          const item = { type: 'http-01', token: challenge.token, authorization: keyAuthorization };
          await httpChallenge.put(item.token, item.authorization);
          active.push(item);
          await httpChallenge.verify(item.token, item.authorization);
        } else {
          const value = acmeDns01TxtValue(keyAuthorization);
          await addTxt(value);
          active.push({ type: 'dns-01', authorization: value });
          await checkTxt(value);
        }
      },
      challengeRemoveFn: async (_authz, challenge, keyAuthorization) => {
        if (challenge.type !== challengeType) return;
        const item =
          challengeType === 'http-01'
            ? { type: 'http-01', token: challenge.token, authorization: keyAuthorization }
            : { type: 'dns-01', authorization: acmeDns01TxtValue(keyAuthorization) };
        await cleanup(item);
        const index = active.findIndex(
          entry => entry.type === item.type && entry.authorization === item.authorization && entry.token === item.token
        );
        if (index >= 0) active.splice(index, 1);
      }
    });
  } finally {
    for (const item of active) {
      try {
        await cleanup(item);
      } catch {
        // Never replace the original ACME error; cleanup touches only the
        // exact file or TXT record created for this order.
      }
    }
  }
  return { accountKey: key, privateKey, certificate };
}

function safeError(error) {
  return String(error?.message || 'Unbekannter SSL-Fehler')
    .replace(/-----BEGIN [\s\S]*?-----END [^-]+-----/g, '[redacted]')
    .slice(0, 420);
}

function publicRow(row) {
  if (!row) return null;
  return {
    hostname: row.hostname,
    accountId: row.account_id,
    state: row.state,
    autoRenew: Boolean(row.auto_renew),
    expiresAt: row.expires_at,
    lastAttemptAt: row.last_attempt_at,
    lastError: row.last_error,
    updatedAt: row.updated_at
  };
}

/**
 * Diagnose live authoritative delegation and DNS-01 publication without
 * making DNS changes or exposing ACME values to the caller.
 */
export async function inspectAcmeDns({
  hostname,
  domains,
  records,
  lookupNs = dns.resolveNs,
  lookupTxt = dns.resolveTxt,
  lookupSoa = dns.resolveSoa
}) {
  const details = sslDnsName(hostname, domains);
  const reported = {
    hostname: normalizeHost(hostname),
    zone: details.zone,
    recordName: details.fqdn,
    relativeName: details.relative,
    authoritativeNameservers: [],
    nameserverProvider: 'unknown',
    soaPrimary: null,
    kasTxtCount: 0,
    publicTxtCount: 0,
    publishedMatchesKas: false,
    dnsError: null
  };
  try {
    reported.authoritativeNameservers = (await lookupNs(details.zone)).map(x =>
      String(x).replace(/\.$/, '').toLowerCase()
    );
    reported.nameserverProvider =
      reported.authoritativeNameservers.length &&
      reported.authoritativeNameservers.every(n => n.endsWith('.kasserver.com'))
        ? 'allinkl'
        : 'external_or_unknown';
  } catch (error) {
    reported.dnsError = 'NS: ' + String(error.code || error.message || 'unknown').slice(0, 80);
  }
  try {
    reported.soaPrimary = String((await lookupSoa(details.zone)).nsname || '')
      .replace(/\.$/, '')
      .toLowerCase();
  } catch {}
  const kasValues = new Set(
    records
      .filter(
        r =>
          r.type === 'TXT' &&
          String(r.name || '')
            .replace(/\.$/, '')
            .toLowerCase() === details.relative
      )
      .map(r => String(r.value || '').replace(/^"|"$/g, ''))
  );
  reported.kasTxtCount = kasValues.size;
  try {
    const values = (await lookupTxt(details.fqdn)).map(chunks => chunks.join(''));
    reported.publicTxtCount = values.length;
    reported.publishedMatchesKas = values.some(value => kasValues.has(value));
  } catch (error) {
    reported.dnsError = [reported.dnsError, 'TXT: ' + String(error.code || error.message || 'unknown').slice(0, 80)]
      .filter(Boolean)
      .join('; ');
  }
  reported.finding =
    reported.nameserverProvider === 'external_or_unknown'
      ? 'Die autoritativen Nameserver sind nicht ausschließlich ALL-INKL. TXT-Einträge in KAS sind möglicherweise nicht öffentlich wirksam.'
      : reported.kasTxtCount && !reported.publishedMatchesKas
        ? 'KAS hat TXT-Einträge, aber das öffentliche DNS liefert sie nicht. Autoritative Zone/TTL prüfen.'
        : reported.kasTxtCount && reported.publishedMatchesKas
          ? 'KAS- und öffentliche DNS-TXT-Einträge stimmen überein.'
          : 'Es gibt aktuell keinen ACME-TXT-Prüfeintrag. Autoritative Nameserver wurden unabhängig davon geprüft.';
  return reported;
}

const lockNameFor = name => 'siteops:ssl:' + crypto.createHash('sha256').update(name).digest('hex').slice(0, 40);
const problem = (statusCode, message) => Object.assign(new Error(message), { statusCode });

export function createAllInklSslService({
  db,
  locks = db,
  allInklService,
  encrypt,
  decrypt,
  connectSite,
  issuer = defaultIssuer,
  tlsCheck = checkHostTls,
  dnsCheck = waitForDnsTxt,
  staging = process.env.SITEOPS_ACME_STAGING === 'true',
  now = Date.now
}) {
  // A certificate that keeps failing is tried after 1, 2, 4 … minutes, at most every six hours.
  const backoff = createBackoff({ base: 60_000, max: 6 * 3600_000, now });
  const httpStore = connectSite ? createAllInklHttpChallenge({ db, allInklService, connectSite }) : null;
  const get = async hostname => {
    const [rows] = await db.query('select * from allinkl_ssl_certificates where hostname=? limit 1', [
      normalizeHost(hostname)
    ]);
    return rows[0] || null;
  };
  async function ensureAccountHost(accountId, hostname) {
    const names = kasDomainNames(await allInklService.domains(accountId));
    const dnsName = sslDnsName(hostname, names);
    // Never create certificates for unrelated or non-existent subdomains.
    const subdomains = await allInklService.subdomains(accountId);
    const found = subdomains.some(s =>
      [s.subdomain_name, s.hostname, s.name].some(
        v =>
          String(v || '')
            .replace(/\.$/, '')
            .toLowerCase() === hostname
      )
    );
    if (!found) throw new Error('Die Subdomain existiert nicht im gewählten ALL-INKL-Konto.');
    return dnsName;
  }
  async function diagnose(accountId, hostname) {
    const host = normalizeHost(hostname);
    const details = await ensureAccountHost(accountId, host);
    const records = await allInklService.records(accountId, details.zone);
    return inspectAcmeDns({
      hostname: host,
      domains: await allInklService.domains(accountId),
      records
    });
  }
  async function list() {
    const [rows] = await db.query(
      'select hostname,account_id,state,auto_renew,expires_at,last_attempt_at,last_error,updated_at from allinkl_ssl_certificates order by hostname'
    );
    return rows.map(publicRow);
  }
  async function status(hostname) {
    const row = await get(hostname);
    if (!row) return { hostname: normalizeHost(hostname), state: 'unmanaged', autoRenew: false };
    return publicRow(row);
  }
  async function enqueue(input) {
    const x = allinklSslRequestSchema.parse(input),
      hostname = normalizeHost(x.hostname);
    await ensureAccountHost(x.accountId, hostname);
    const previous = await get(hostname);
    if (previous && previous.account_id !== x.accountId)
      throw new Error('SSL-Verwaltung gehört bereits zu einem anderen ALL-INKL-Konto.');
    await db.query(
      `insert into allinkl_ssl_certificates (id,account_id,hostname,email,state,auto_renew)
       values (?,?,?,?,?,?) on duplicate key update
       email=values(email),auto_renew=values(auto_renew),
       state=if(state='active' and expires_at > UTC_TIMESTAMP() + interval 30 day,'active','queued'),
       last_error=null`,
      [crypto.randomUUID(), x.accountId, hostname, x.email, 'queued', x.autoRenew ? 1 : 0]
    );
    backoff.clear(hostname);
    return status(hostname);
  }
  // Ends the management in SiteOps only. A certificate already installed at ALL-INKL stays there
  // until it expires, so this also works for subdomains that no longer exist.
  async function remove(hostname) {
    const name = normalizeHost(hostname);
    const lock = await locks.getConnection();
    let acquired = false;
    try {
      const [[result]] = await lock.query('select GET_LOCK(?,0) as acquired', [lockNameFor(name)]);
      acquired = Boolean(result.acquired);
      if (!acquired) throw problem(409, 'Das Zertifikat wird gerade bearbeitet. Bitte später erneut versuchen.');
      const [deleted] = await db.query('delete from allinkl_ssl_certificates where hostname=?', [name]);
      if (!deleted.affectedRows) throw problem(404, 'Für diese Subdomain gibt es keinen SSL-Eintrag.');
      backoff.clear(name);
      return { hostname: name, removed: true };
    } finally {
      if (acquired) await lock.query('select RELEASE_LOCK(?)', [lockNameFor(name)]);
      lock.release();
    }
  }
  async function removeTxt(accountId, details, value) {
    const rows = await allInklService.records(accountId, details.zone);
    const matching = rows.filter(
      r =>
        r.type === 'TXT' &&
        String(r.name).replace(/\.$/, '').toLowerCase() === details.relative &&
        String(r.value).replace(/^"|"$/g, '') === value
    );
    for (const entry of matching)
      if (entry.id != null) await allInklService.removeRecord(accountId, details.zone, entry.id);
  }
  async function issue(hostname, { forceRenew = false } = {}) {
    const name = normalizeHost(hostname);
    const lockName = lockNameFor(name);
    const lock = await locks.getConnection();
    let acquired = false;
    try {
      const [[result]] = await lock.query('select GET_LOCK(?,0) as acquired', [lockName]);
      acquired = Boolean(result.acquired);
      if (!acquired) return { ...(await status(name)), busy: true };
      const row = await get(name);
      if (!row) throw new Error('SSL muss zunächst für ein ALL-INKL-Konto eingerichtet werden.');
      const https = await tlsCheck(name);
      // Preserve HTTPS already served by a separate certificate manager. ACME
      // should never silently replace a valid, externally managed certificate.
      if (!forceRenew && !row.certificate_pem && https.ok) {
        await db.query(
          "update allinkl_ssl_certificates set state='external',auto_renew=0,last_error=null where hostname=?",
          [name]
        );
        return { ...(await status(name)), https: true, managedBySiteOps: false };
      }
      if (!forceRenew && row.certificate_pem && row.fingerprint_sha256 === https.fingerprint && https.ok) {
        if (row.state !== 'active')
          await db.query("update allinkl_ssl_certificates set state='active',last_error=null where hostname=?", [name]);
        if (new Date(row.expires_at).getTime() - Date.now() > RENEW_WINDOW_MS)
          return { ...(await status(name)), https: true };
      }
      if (
        !forceRenew &&
        row.certificate_pem &&
        row.state === 'pending' &&
        new Date(row.expires_at).getTime() > Date.now() + 7 * 86400_000
      )
        return { ...(await status(name)), https: false, waitingForActivation: true };
      const details = await ensureAccountHost(row.account_id, name);
      await db.query(
        "update allinkl_ssl_certificates set state='issuing',last_error=null,last_attempt_at=UTC_TIMESTAMP() where hostname=?",
        [name]
      );
      try {
        const previousKey = row.account_key_encrypted ? decrypt(row.account_key_encrypted) : null;
        const httpTarget = httpStore ? await httpStore.resolve(row.account_id, name) : null;
        const httpReachable = httpTarget ? await httpStore.probe(row.account_id, name) : false;
        const httpChallenge = httpReachable
          ? {
              put: (token, authorization) => httpStore.put(row.account_id, name, token, authorization),
              remove: (token, authorization) => httpStore.remove(row.account_id, name, token, authorization),
              verify: (token, authorization) => httpStore.verify(name, token, authorization)
            }
          : null;
        const generated = await issuer({
          hostname: name,
          email: row.email,
          accountKey: previousKey,
          staging,
          httpChallenge,
          addTxt: value =>
            allInklService.addRecord(row.account_id, {
              zone: details.zone,
              name: details.relative,
              type: 'TXT',
              value
            }),
          removeTxt: value => removeTxt(row.account_id, details, value),
          checkTxt: async value => {
            await db.query("update allinkl_ssl_certificates set state='dns_propagating' where hostname=?", [name]);
            await dnsCheck(details.fqdn, value);
          }
        });
        const validated = inspectCertificate({
          hostname: name,
          certificate: generated.certificate,
          privateKey: generated.privateKey
        });
        // Persist secret key and cert BEFORE calling KAS, so an interrupted
        // remote install can be reconciled without issuing a second certificate.
        await db.query(
          `update allinkl_ssl_certificates set account_key_encrypted=?,private_key_encrypted=?,
            certificate_pem=?,chain_pem=?,fingerprint_sha256=?,expires_at=?,
            state='installing',last_error=null where hostname=?`,
          [
            encrypt(generated.accountKey),
            encrypt(generated.privateKey),
            validated.leaf,
            validated.chain,
            validated.fingerprint,
            validated.expiresAt,
            name
          ]
        );
        await allInklService.installCertificate(row.account_id, name, {
          certificate: validated.leaf,
          chain: validated.chain,
          privateKey: generated.privateKey
        });
        await db.query("update allinkl_ssl_certificates set state='pending' where hostname=?", [name]);
        return { ...(await status(name)), https: false, waitingForActivation: true };
      } catch (error) {
        // Never log, save or expose private keys or raw ACME credentials.
        await db.query("update allinkl_ssl_certificates set state='failed',last_error=? where hostname=?", [
          safeError(error),
          name
        ]);
        // The original cause may contain ACME credentials.
        // eslint-disable-next-line preserve-caught-error
        throw new Error('SSL-Ausstellung oder KAS-Einbindung fehlgeschlagen: ' + safeError(error));
      }
    } finally {
      if (acquired) await lock.query('select RELEASE_LOCK(?)', [lockName]);
      lock.release();
    }
  }
  async function tick() {
    // After a process restart, a very old in-flight ACME order cannot be
    // resumed. Requeue only after its maximum DNS propagation window.
    await db.query(
      "update allinkl_ssl_certificates set state='queued',last_error='Vorheriger ACME-Lauf unterbrochen; wird wiederholt.' where state in ('issuing','dns_propagating') and last_attempt_at < UTC_TIMESTAMP() - interval 7 hour and auto_renew=1"
    );
    const [waiting] = await db.query(
      `select hostname,state from allinkl_ssl_certificates
         where state in ('queued','pending','installing') or
           (state='active' and auto_renew=1 and expires_at < UTC_TIMESTAMP() + interval 30 day)
         order by case when state='pending' then 0 else 1 end,updated_at`
    );
    const rows = waiting.filter(row => backoff.due(row.hostname)).slice(0, 8);
    // Each hostname has its own database lock. DNS-01 propagation for one
    // domain must not block the other domain's certificate request.
    await Promise.all(
      rows.map(async row => {
        try {
          if (row.state === 'pending' || row.state === 'installing') {
            const stored = await get(row.hostname);
            const tlsStatus = await tlsCheck(row.hostname);
            if (stored.fingerprint_sha256 !== tlsStatus.fingerprint || !tlsStatus.ok) {
              if (row.state === 'installing' && stored.private_key_encrypted && stored.certificate_pem) {
                await allInklService.installCertificate(stored.account_id, stored.hostname, {
                  certificate: stored.certificate_pem,
                  chain: stored.chain_pem || '',
                  privateKey: decrypt(stored.private_key_encrypted)
                });
                await db.query("update allinkl_ssl_certificates set state='pending' where hostname=?", [row.hostname]);
              }
              return;
            }
            await db.query("update allinkl_ssl_certificates set state='active',last_error=null where hostname=?", [
              row.hostname
            ]);
            // Resume only interrupted first-install CMS jobs on this precise host.
            // Failures with other causes are left to operators.
            const [cms] = await db.query(
              `select j.id from cms_jobs j
               join cms_installations i on i.id=j.installation_id
               where i.base_url in (?,?) and j.kind='install' and j.state='needs_attention' and j.phase='preflight'
               order by j.created_at desc limit 1`,
              ['https://' + row.hostname, 'https://' + row.hostname + '/']
            );
            if (cms.length)
              await db.query(
                "update cms_jobs set state='queued',phase='queued',error=null,run_at=UTC_TIMESTAMP(),finished_at=null where id=? and state='needs_attention'",
                [cms[0].id]
              );
          } else await issue(row.hostname);
          backoff.clear(row.hostname);
        } catch (error) {
          const pause = backoff.failed(row.hostname);
          // Problems found before the request starts leave the state as it was; show them as well.
          await db.query(
            "update allinkl_ssl_certificates set last_error=? where hostname=? and state in ('queued','active')",
            [safeError(error), row.hostname]
          );
          // Only controlled summary; background failures remain visible via status.
          console.warn(
            `ALL-INKL SSL worker: ${row.hostname}, nächster Versuch in ${Math.round(pause / 60_000)} min:`,
            safeError(error)
          );
        }
      })
    );
  }
  const worker = { name: 'allinkl-ssl', every: 60_000, run: tick };
  return { list, status, diagnose, enqueue, remove, issue, tick, worker };
}
