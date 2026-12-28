import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import * as z from 'zod/v4';
import { joinRemote } from './crypto.mjs';
import { hostingTargetSchema, prepareEmptyHostingTarget } from './site-provisioning.mjs';
import { createCmsProjects } from './cms-projects.mjs';
import { publicHttp } from './coolify-public-http.mjs';
import {
  cmsAdoptError,
  cmsAgentHttpError,
  connectorOwners,
  proveAdoptTarget,
  repairAdoptConnector
} from './lorzcms-adopt.mjs';

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const versionPattern = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/;
const pathPattern =
  /^(?:src\/[a-zA-Z0-9_/-]+\.php|runtime\/(?:bootstrap|index)\.php|assets\/(?:[a-zA-Z0-9._-]+\.(?:css|js|svg|txt)|fonts\/[a-zA-Z0-9._-]+\.(?:woff2?|ttf|txt)))$/;
const requiredPaths = [
  'src/Store.php',
  'src/Access.php',
  'src/Admin.php',
  'src/Content.php',
  'runtime/bootstrap.php',
  'runtime/index.php'
];
const agentDir = new URL('./lorzcms/', import.meta.url);
const coreDir = new URL('../packages/lorzcms-core/', import.meta.url);
const uuid = () => crypto.randomUUID();

export function cmsOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Eine HTTPS-Domain ohne Unterpfad ist erforderlich.');
  }
  return url.origin;
}

export function validateRelease(input, { legacy = false } = {}) {
  if (
    !input ||
    input.format !== 'lorzcms-release-v1' ||
    (!versionPattern.test(input.version) && !(legacy && /^legacy-[a-f0-9]{12}$/.test(input.version)))
  ) {
    throw new Error('Ungültige LorzCMS-Version.');
  }
  if (
    input.schemaVersion !== 1 ||
    !Array.isArray(input.compatibleSchemas) ||
    !input.compatibleSchemas.includes(1) ||
    input.compatibleSchemas.some(x => x !== 1)
  ) {
    throw new Error('Diese Datenbankversion wird noch nicht unterstützt.');
  }
  if (
    !/^8\.[3-9](?:\.\d+)?$/.test(input.minPhp) ||
    typeof input.notes !== 'string' ||
    input.notes.length > 10000 ||
    !Array.isArray(input.files) ||
    input.files.length > 500
  ) {
    throw new Error('Ungültiges Release-Manifest.');
  }
  let size = 0;
  const seen = new Set();
  const files = input.files
    .map(file => {
      if (
        !pathPattern.test(file.path) ||
        file.path.includes('..') ||
        seen.has(file.path) ||
        typeof file.content !== 'string' ||
        file.content.length > 7 * 1024 * 1024
      ) {
        throw new Error('Unzulässige oder doppelte Paketdatei.');
      }
      seen.add(file.path);
      const bytes = Buffer.from(file.content, 'base64');
      size += bytes.length;
      if (
        bytes.toString('base64') !== file.content ||
        bytes.length > 5 * 1024 * 1024 ||
        size > 12 * 1024 * 1024 ||
        digest(bytes) !== file.sha256
      ) {
        throw new Error('Paket-Prüfsumme oder Dateigröße ungültig.');
      }
      return { path: file.path, sha256: file.sha256, content: file.content };
    })
    .sort((a, b) => a.path.localeCompare(b.path, 'en'));
  if (requiredPaths.some(path => !seen.has(path))) throw new Error('Das CMS-Paket ist unvollständig.');
  const manifest = {
    format: 'lorzcms-release-v1',
    version: input.version,
    schemaVersion: input.schemaVersion,
    compatibleSchemas: input.compatibleSchemas,
    minPhp: input.minPhp,
    notes: input.notes,
    files: files.map(({ path, sha256 }) => ({ path, sha256 }))
  };
  const manifestText = JSON.stringify(manifest);
  return { ...manifest, files, digest: digest(manifestText), manifestText };
}

export async function bundledRelease() {
  const metadata = JSON.parse(await readFile(new URL('version.json', coreDir), 'utf8'));
  const files = [];
  async function walk(path) {
    for (const entry of await readdir(new URL(path + '/', coreDir), { withFileTypes: true })) {
      const name = path + '/' + entry.name;
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) {
        const bytes = await readFile(new URL(name, coreDir));
        files.push({ path: name, sha256: digest(bytes), content: bytes.toString('base64') });
      }
    }
  }
  for (const path of ['src', 'assets', 'runtime']) await walk(path);
  return validateRelease({ format: 'lorzcms-release-v1', ...metadata, files });
}

const websiteBlueprintSchema = z.object({
  companyName: z.string().trim().min(2).max(190),
  tagline: z.string().trim().max(255),
  location: z.string().trim().min(2).max(190),
  contactEmail: z.union([z.email(), z.literal('')]),
  accent: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  themeCss: z.string().max(10000).optional(),
  pages: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(190),
        path: z.string().regex(/^\/(?:[a-z0-9-]{1,90})?$/),
        body: z.string().min(10).max(25000),
        seo: z.object({
          title: z.string().max(255),
          description: z.string().max(1000),
          canonical: z.url()
        })
      })
    )
    .min(2)
    .max(8)
    .refine(
      pages => new Set(pages.map(p => p.path)).size === pages.length && pages.some(p => p.path === '/'),
      'Eindeutige Seitenpfade inklusive Startseite erforderlich.'
    ),
  menu: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]{1,64}$/),
        label: z.string().trim().min(1).max(100),
        url: z.string().regex(/^\/(?:[a-z0-9-]{1,90})?$/),
        parent: z.literal(''),
        location: z.literal('header')
      })
    )
    .min(1)
    .max(8),
  reviewRequired: z.literal(true),
  seoIndexing: z.literal('disabled'),
  legalNotice: z.string().max(500)
});

export const cmsInstallSchema = z
  .object({
    slug: z.string().regex(/^[a-z0-9-]{1,100}$/),
    name: z.string().trim().min(1).max(190),
    baseUrl: z
      .string()
      .url()
      .refine(value => {
        try {
          cmsOrigin(value);
          return true;
        } catch {
          return false;
        }
      }, 'Eine HTTPS-Domain ohne Unterpfad ist erforderlich.'),
    version: z.string().regex(versionPattern),
    protocol: z.enum(['sftp', 'ftps', 'ftp']),
    host: z.string().min(1).max(255),
    port: z.coerce.number().int().min(1).max(65535),
    username: z.string().min(1).max(255),
    password: z.string().max(4096).optional(),
    privateKey: z.string().max(16384).optional(),
    passphrase: z.string().max(4096).optional(),
    remoteRoot: hostingTargetSchema,
    adminName: z.string().trim().min(1).max(190),
    adminEmail: z.email().max(190),
    adminPassword: z
      .string()
      .refine(x => Buffer.byteLength(x) >= 12 && Buffer.byteLength(x) <= 72, 'Passwort muss 12–72 Bytes lang sein.'),
    projectId: z.uuid().optional(),
    database: z.discriminatedUnion('engine', [
      z.object({ engine: z.literal('sqlite') }),
      z.object({
        engine: z.literal('mysql'),
        host: z.string().regex(/^[a-zA-Z0-9_.-]+$/),
        name: z.string().regex(/^[a-zA-Z0-9_-]+$/),
        user: z.string().min(1).max(190),
        password: z.string().max(4096)
      })
    ]),
    publicRootReady: z.literal(true),
    websiteBlueprint: websiteBlueprintSchema.optional(),
    projectPackageId: z.uuid().optional(),
    allinklAccountId: z.uuid().optional(),
    replaceSubdomainPath: z.literal(true).optional(),
    runAt: z.iso.datetime({ offset: true }).optional()
  })
  .refine(x => Boolean(x.password || x.privateKey), 'Hosting-Zugang erforderlich.')
  .refine(x => !(x.websiteBlueprint && x.projectPackageId), 'Projektpaket und Website-Bauplan nicht kombinieren.');

// MCP clients can select a stored server connection without ever seeing its secret.
// The controller resolves it server-side and validates the complete install schema.
export const cmsInstallRequestSchema = z
  .object({
    ...cmsInstallSchema.shape,
    protocol: cmsInstallSchema.shape.protocol.optional(),
    host: cmsInstallSchema.shape.host.optional(),
    port: cmsInstallSchema.shape.port.optional(),
    username: cmsInstallSchema.shape.username.optional(),
    profileId: z.uuid().optional(),
    existingSiteId: z.uuid().optional()
  })
  .refine(x => [x.profileId, x.existingSiteId, x.allinklAccountId].filter(Boolean).length <= 1, {
    message: 'Bitte nur eine gespeicherte Hosting-Verbindung auswählen.'
  })
  .refine(
    x =>
      Boolean(x.profileId || x.existingSiteId || x.allinklAccountId) ||
      Boolean(x.protocol && x.host && x.port && x.username && (x.password || x.privateKey)),
    { message: 'FTP-Zugang oder gespeichertes Serverprofil erforderlich.' }
  );

export const cmsScheduleSchema = z.object({
  installations: z.array(z.uuid()).min(1).max(100),
  version: z.string().regex(versionPattern),
  runAt: z.iso.datetime({ offset: true }).optional()
});

export function cmsRunAt(value, now = new Date()) {
  const date = value ? new Date(value) : now;
  if (!Number.isFinite(date.getTime())) throw new Error('Ungültiger Zeitpunkt.');
  return date.toISOString().replace('T', ' ').replace('Z', '');
}

function publicInstallation(row) {
  return {
    id: row.id,
    siteId: row.site_id,
    slug: row.slug,
    name: row.name,
    baseUrl: row.base_url,
    version: row.version,
    state: row.state,
    lastCheckedAt: row.last_checked_at
  };
}
function parse(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}
function publicJob(row) {
  return {
    id: row.id,
    installationId: row.installation_id,
    name: row.name,
    version: row.release_version,
    previousVersion: row.previous_version,
    kind: row.kind,
    state: row.state,
    runAt: row.run_at,
    phase: row.phase,
    result: row.result ? parse(row.result) : null,
    error: row.error,
    finishedAt: row.finished_at
  };
}
function phpString(value) {
  return "'" + String(value).replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'";
}

// Apache must dispatch the authenticated connector before the old catch-all CMS rewrite.
// Keep all original rules intact; the final CMS .htaccess replaces this temporary rule after activation.
export function cmsAgentRoutingHtaccess(input) {
  const source = Buffer.isBuffer(input) ? input.toString('utf8') : String(input);
  const rule = 'RewriteRule ^siteops\\.php$ - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization},L]';
  if (source.includes(rule)) return source;
  if (!/^RewriteEngine\s+On\s*$/im.test(source))
    throw new Error('Bestehende Apache-Regeln müssen vor dem CMS-Anschluss geprüft werden.');
  return source.replace(/^(RewriteEngine\s+On\s*)$/im, '$1\n' + rule);
}

// Before adopting a legacy CMS, accept only byte-identical, audited startup files.
// A previous SiteOps connector preview may have added its *own* rewrite exception
// and dropped a final newline. Normalize that narrow case only if the restored
// file's SHA-256 matches a known, supported original.
export function verifiedLegacyStartFile(path, bytes, supported) {
  const accepted = supported[path] || [];
  if (accepted.includes(digest(bytes))) return bytes;
  if (path === 'public/.htaccess') {
    const source = bytes.toString('utf8');
    const ownRule = /^RewriteRule \^siteops\\\.php\$ - \[E=HTTP_AUTHORIZATION:%\{HTTP:Authorization\},L\]\r?\n/gm;
    const matches = source.match(ownRule) || [];
    if (matches.length === 1) {
      const stripped = source.replace(ownRule, '');
      const candidates = [Buffer.from(stripped)];
      if (!stripped.endsWith('\n')) {
        candidates.push(Buffer.from(stripped + (source.includes('\r\n') ? '\r\n' : '\n')));
      }
      const verified = candidates.find(candidate => accepted.includes(digest(candidate)));
      if (verified) return verified;
    }
  }
  throw new Error('Individuell veränderte Startdatei ' + path + ': Anschluss muss zuerst geprüft werden.');
}

export const cmsMediaImportSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            url: z.url().refine(value => value.startsWith('https://'), 'Nur HTTPS-Bildquellen.'),
            name: z
              .string()
              .trim()
              .min(1)
              .max(190)
              .regex(/^[^/\\\0]+$/)
          })
          .strict()
      )
      .min(1)
      .max(30)
  })
  .strict();
export const cmsContentFieldsSchema = z
  .object({
    path: z
      .string()
      .regex(/^\/[A-Za-z0-9._~\/-]*$/)
      .max(500),
    fields: z
      .record(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), z.unknown())
      .refine(value => Object.keys(value).length > 0, 'Mindestens ein Feld erforderlich.')
  })
  .strict();

export function createCmsController({
  q,
  db,
  locks = db,
  getSite,
  createSite,
  listSites,
  connectSite,
  encrypt,
  decrypt,
  resolveHostingConnection = null,
  getAllInklProfile = null,
  prepareAllInkl = null,
  linkSiteToProject = null,
  request = fetch,
  downloadPublic = (url, options) => publicHttp(url, options)
}) {
  let ticking = false;
  const projects = createCmsProjects({ q });
  async function installation(id) {
    const row = (await q('select * from cms_installations where id=?', [id])).rows[0];
    if (!row) throw new Error('CMS-Installation nicht gefunden.');
    return row;
  }
  async function release(version) {
    const row = (await q('select * from cms_releases where version=?', [version])).rows[0];
    if (!row) throw new Error('CMS-Version nicht freigegeben.');
    const pkg = validateRelease(parse(row.package));
    if (pkg.digest !== row.digest) throw new Error('Gespeicherte Version wurde verändert.');
    return pkg;
  }
  async function importRelease(input) {
    const pkg = validateRelease(input);
    // Duplicate imports with the same digest are harmless; versions cannot be changed.
    const existing = (await q('select digest from cms_releases where version=?', [pkg.version])).rows[0];
    if (existing && existing.digest !== pkg.digest)
      throw new Error('Diese Version existiert bereits mit anderem Inhalt. Neue Versionsnummer verwenden.');
    if (!existing)
      await q('insert into cms_releases(version,digest,package,notes) values(?,?,?,?)', [
        pkg.version,
        pkg.digest,
        JSON.stringify(pkg),
        pkg.notes
      ]);
    return { version: pkg.version, digest: pkg.digest, notes: pkg.notes };
  }
  async function overview() {
    const [releases, installations, jobs, sites] = await Promise.all([
      q('select version,digest,notes,created_at from cms_releases order by created_at desc'),
      q('select c.*,s.name,s.slug from cms_installations c join sites s on s.id=c.site_id order by s.name'),
      q(
        "select j.*,DATE_FORMAT(j.run_at,'%Y-%m-%dT%H:%i:%s.%fZ') run_at,s.name from cms_jobs j join cms_installations c on c.id=j.installation_id join sites s on s.id=c.site_id order by j.created_at desc limit 100"
      ),
      listSites()
    ]);
    return {
      releases: releases.rows,
      installations: installations.rows.map(publicInstallation),
      jobs: jobs.rows.map(publicJob),
      existingSites: sites.map(s => ({
        id: s.id,
        slug: s.slug,
        name: s.name,
        domain: s.domain,
        deploymentMode: s.deployment_mode,
        protocol: s.protocol,
        host: s.host,
        port: s.port,
        username: s.username,
        remoteRoot: s.remote_root
      }))
    };
  }
  async function agentCall(inst, body = null) {
    const key = decrypt(inst.agent_credentials).key;
    let response;
    try {
      response = await request(cmsOrigin(inst.base_url) + '/siteops.php', {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(120000),
        headers: {
          authorization: 'Bearer ' + key,
          ...(body ? { 'content-type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
    } catch {
      throw cmsAdoptError(
        'CMS-Anschluss nicht erreichbar. HTTPS-Domain, Weiterleitungen und FTP-Ziel prüfen.',
        'CMS_AGENT_UNREACHABLE'
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw cmsAgentHttpError(response.status);
    }
    let data;
    try {
      data = await response.json();
    } catch {
      throw cmsAdoptError(
        'CMS-Anschluss liefert kein JSON. PHP-Agent und Routing von /siteops.php prüfen.',
        'CMS_AGENT_INVALID_RESPONSE'
      );
    }
    if (!data || data.instanceId !== inst.id)
      throw cmsAdoptError(
        'Domain zeigt auf eine andere CMS-Installation. FTP-Ziel und Website-Zuordnung prüfen.',
        'CMS_WRONG_INSTANCE'
      );
    return data;
  }
  async function emptyTarget(remote, root, allowEmptyPublic = false) {
    let entries;
    try {
      entries = await remote.list(root);
    } catch {
      const parent = root.slice(0, root.lastIndexOf('/')) || '/';
      const siblings = await remote.list(parent);
      if (siblings.some(x => x.name === root.slice(root.lastIndexOf('/') + 1)))
        throw new Error('Ziel ist kein leeres Verzeichnis.');
      return;
    }
    const other = entries.filter(x => !['.', '..'].includes(x.name));
    if (allowEmptyPublic && other.length === 1 && other[0].name === 'public' && other[0].type === 'directory') {
      if (!(await remote.list(joinRemote(root, 'public'))).some(x => !['.', '..'].includes(x.name))) return;
    }
    if (other.length)
      throw new Error('Erstinstallation benötigt ein leeres Zielverzeichnis. Bestehendes CMS stattdessen anschließen.');
  }
  async function insertJob(inst, kind, version, payload = null, runAt = null) {
    const id = uuid();
    await q(
      'insert into cms_jobs(id,installation_id,release_version,previous_version,kind,run_at,encrypted_payload) values(?,?,?,?,?,?,?)',
      [id, inst.id, version, inst.version || null, kind, cmsRunAt(runAt), payload ? encrypt(payload) : null]
    );
    return { jobId: id, installationId: inst.id, state: 'queued' };
  }
  async function cancelledEnrollment(inst, kind) {
    if (inst.version) throw new Error('Dieses CMS ist bereits angeschlossen.');
    const open = (
      await q("select id from cms_jobs where installation_id=? and state in ('queued','running','needs_attention')", [
        inst.id
      ])
    ).rows;
    if (open.length) throw new Error('Für diese Installation ist noch ein Auftrag offen.');
    const job = (
      await q(
        "select * from cms_jobs where installation_id=? and kind=? and state='cancelled' order by created_at desc limit 1",
        [inst.id, kind]
      )
    ).rows[0];
    if (!job) throw new Error('Für diese Website gibt es keine abgebrochene Einrichtung.');
    return job;
  }
  async function resumeEnrollment(inst, job, version, payload = null, runAt = null) {
    const changed = await q(
      "update cms_jobs set state='queued',phase='queued',release_version=?,encrypted_payload=?,error=null,finished_at=null,run_at=? where id=? and state='cancelled'",
      [version, payload ? encrypt(payload) : null, cmsRunAt(runAt), job.id]
    );
    if (!changed.meta.affectedRows) throw new Error('Der Auftrag wurde bereits erneut gestartet.');
    await q("update cms_installations set state='pending' where id=?", [inst.id]);
    return { jobId: job.id, installationId: inst.id, state: 'queued' };
  }
  async function create(input) {
    // A stored profile/website is resolved exclusively on the server. Credentials are never sent to the client.
    const usingProfile = input?.profileId != null && input.profileId !== '';
    const usingSite = input?.existingSiteId != null && input.existingSiteId !== '';
    const usingAllInkl = input?.allinklAccountId != null && input.allinklAccountId !== '';
    if ([usingProfile, usingSite, usingAllInkl].filter(Boolean).length > 1)
      throw new Error('Bitte nur eine Hosting-Verbindung auswählen.');
    let resolved = input;
    if (usingProfile || usingSite || usingAllInkl) {
      if (!resolveHostingConnection) throw new Error('Serverprofile sind derzeit nicht verfügbar.');
      if (usingAllInkl && !getAllInklProfile) throw new Error('ALL-INKL ist nicht eingerichtet.');
      const connection = await resolveHostingConnection(
        usingAllInkl
          ? { profileId: await getAllInklProfile(z.uuid().parse(input.allinklAccountId)), remoteRoot: input.remoteRoot }
          : usingProfile
            ? { profileId: z.uuid().parse(input.profileId), remoteRoot: input.remoteRoot }
            : { existingSiteId: z.uuid().parse(input.existingSiteId), remoteRoot: input.remoteRoot }
      );
      resolved = {
        ...input,
        ...connection,
        remoteRoot: input.remoteRoot,
        publicRootReady: usingAllInkl ? true : input.publicRootReady
      };
    }
    const x = cmsInstallSchema.parse(resolved);
    x.baseUrl = cmsOrigin(x.baseUrl);
    if (x.projectId) {
      const [rows] = await db.query('SELECT id FROM customer_projects WHERE id=?', [x.projectId]);
      if (!rows.length) throw new Error('Das ausgewählte Kundenprojekt existiert nicht.');
    }
    await release(x.version);
    // Validate the complete immutable package before any hosting mutation.
    if (x.projectPackageId) await projects.load(x.projectPackageId);
    const existingSite = (await listSites()).find(site => site.slug === x.slug);
    let existingInstallation = null,
      cancelledJob = null;
    if (existingSite) {
      existingInstallation = (await q('select * from cms_installations where site_id=?', [existingSite.id])).rows[0];
      if (!existingInstallation) throw new Error('Dieser Kurzname gehört bereits zu einer anderen Website.');
      cancelledJob = await cancelledEnrollment(existingInstallation, 'install');
      if (x.baseUrl !== existingInstallation.base_url || x.remoteRoot !== existingSite.remote_root)
        throw new Error('Für den Neustart dieselbe Website-Adresse und dasselbe CMS-Verzeichnis verwenden.');
    }
    let hosting = null;
    if (usingAllInkl && !existingInstallation) {
      if (!prepareAllInkl) throw new Error('ALL-INKL ist nicht eingerichtet.');
      hosting = await prepareAllInkl({
        accountId: x.allinklAccountId,
        baseUrl: x.baseUrl,
        remoteRoot: x.remoteRoot,
        adminEmail: x.adminEmail,
        ...(x.replaceSubdomainPath ? { replaceSubdomainPath: true } : {})
      });
    }
    const candidate = {
      deployment_mode: 'webspace',
      protocol: x.protocol,
      host: x.host,
      port: x.port,
      username: x.username,
      remote_root: x.remoteRoot,
      encrypted_credentials: encrypt({ password: x.password, privateKey: x.privateKey, passphrase: x.passphrase })
    };
    const remote = await connectSite(candidate);
    try {
      const ownerPath = joinRemote(x.remoteRoot, '.lorzcms/owner.json');
      if (existingInstallation && (await remote.exists(ownerPath))) {
        const owner = JSON.parse((await remote.read(ownerPath)).toString());
        if (owner.instanceId !== existingInstallation.id)
          throw new Error('Das Ziel gehört zu einer anderen Installation.');
      } else if (usingAllInkl) await emptyTarget(remote, x.remoteRoot, true);
      else await prepareEmptyHostingTarget(remote, x.remoteRoot);
    } finally {
      await remote.close();
    }
    const payload = {
      siteName: x.name,
      ...(x.websiteBlueprint ? { websiteBlueprint: x.websiteBlueprint } : {}),
      ...(x.projectPackageId ? { projectPackageId: x.projectPackageId } : {}),
      adminName: x.adminName,
      adminEmail: x.adminEmail,
      adminPassword: x.adminPassword,
      database: x.database
    };
    if (existingInstallation) {
      await q('update sites set name=?,protocol=?,host=?,port=?,username=?,encrypted_credentials=? where id=?', [
        x.name,
        x.protocol,
        x.host,
        x.port,
        x.username,
        candidate.encrypted_credentials,
        existingSite.id
      ]);
      const job = await resumeEnrollment(existingInstallation, cancelledJob, x.version, payload, x.runAt);
      if (x.projectId && linkSiteToProject) await linkSiteToProject(existingSite.id, x.projectId);
      return { ...job, siteId: existingSite.id };
    }
    const site = await createSite({
      ...x,
      deploymentMode: 'webspace',
      domain: new URL(x.baseUrl).hostname,
      siteType: 'php',
      monitorUrl: x.baseUrl,
      monitorEnabled: false,
      backupEnabled: false
    });
    const inst = {
      id: uuid(),
      site_id: site.id,
      base_url: x.baseUrl,
      agent_credentials: encrypt({ key: crypto.randomBytes(32).toString('hex') }),
      version: null
    };
    await q('insert into cms_installations(id,site_id,base_url,agent_credentials) values(?,?,?,?)', [
      inst.id,
      site.id,
      inst.base_url,
      inst.agent_credentials
    ]);
    await q('update sites set exclude_patterns=? where id=?', [
      JSON.stringify(['.git', '.lorzcms', 'config', 'var', 'node_modules']),
      site.id
    ]);
    const job = await insertJob(inst, 'install', x.version, payload, x.runAt);
    if (x.projectId && linkSiteToProject) await linkSiteToProject(site.id, x.projectId);
    return {
      ...job,
      siteId: site.id,
      ...(hosting?.replaced ? { subdomain: { replaced: true, previousPath: hosting.previousPath } } : {})
    };
  }
  async function attach(input) {
    const x = z
      .object({
        site: z.string(),
        baseUrl: z.string().transform(cmsOrigin),
        publicRootReady: z.literal(true),
        projectId: z.uuid().optional()
      })
      .parse(input);
    const site = await getSite(x.site);
    if (x.projectId) {
      const [rows] = await db.query('SELECT id FROM customer_projects WHERE id=?', [x.projectId]);
      if (!rows.length) throw new Error('Das ausgewählte Kundenprojekt existiert nicht.');
    }
    if (site.deployment_mode === 'hostinger_git')
      throw new Error('Der CMS-Anschluss benötigt derzeit einen direkten FTP-/SFTP-Zugang.');
    // Serialize attach for the same site, including the installation/job creation gap.
    const lock = await locks.getConnection();
    const lockName = 'siteops:cms-attach:' + site.id;
    let acquired = false;
    try {
      const [[row]] = await lock.query('SELECT GET_LOCK(?,5) acquired', [lockName]);
      acquired = Boolean(row.acquired);
      if (!acquired)
        return { ok: true, state: 'busy', message: 'Ein Anschluss wird bereits vorbereitet. Erneut abrufen.' };
      const existing = (await q('select * from cms_installations where site_id=?', [site.id])).rows[0];
      if (existing) {
        const latest = (
          await q('select * from cms_jobs where installation_id=? order by created_at desc limit 1', [existing.id])
        ).rows[0];
        if (x.baseUrl !== existing.base_url) {
          return {
            ok: true,
            installationId: existing.id,
            jobId: latest?.id || null,
            state: existing.state,
            message: 'Anschluss existiert bereits mit einer anderen Website-Adresse. Gespeicherte Zuordnung prüfen.'
          };
        }
        let job;
        if (latest?.kind === 'adopt' && latest.state === 'cancelled' && !existing.version) {
          job = await resumeEnrollment(existing, latest, null);
        } else if (latest || existing.version) {
          job = {
            ok: true,
            installationId: existing.id,
            jobId: latest?.id || null,
            state: latest?.state || existing.state,
            phase: latest?.phase || null,
            version: existing.version,
            error: latest?.error || null,
            message:
              latest?.state === 'needs_attention'
                ? 'Anschluss existiert bereits, nutze cms_job_retry.'
                : 'Anschluss existiert bereits.'
          };
        } else {
          job = await insertJob(existing, 'adopt', null);
        }
        if (x.projectId && linkSiteToProject) await linkSiteToProject(site.id, x.projectId);
        return job;
      }
      await q('update sites set exclude_patterns=? where id=?', [
        JSON.stringify([
          ...new Set([
            ...(Array.isArray(site.exclude_patterns) ? site.exclude_patterns : []),
            '.lorzcms',
            'config',
            'var'
          ])
        ]),
        site.id
      ]);
      const inst = {
        id: uuid(),
        site_id: site.id,
        base_url: x.baseUrl,
        agent_credentials: encrypt({ key: crypto.randomBytes(32).toString('hex') }),
        version: null
      };
      await q('insert into cms_installations(id,site_id,base_url,agent_credentials) values(?,?,?,?)', [
        inst.id,
        site.id,
        inst.base_url,
        inst.agent_credentials
      ]);
      const job = await insertJob(inst, 'adopt', null);
      if (x.projectId && linkSiteToProject) await linkSiteToProject(site.id, x.projectId);
      return job;
    } finally {
      try {
        if (acquired) await lock.query('SELECT RELEASE_LOCK(?)', [lockName]);
      } finally {
        lock.release();
      }
    }
  }
  async function schedule(input) {
    const x = cmsScheduleSchema.parse(input);
    await release(x.version);
    const ids = [...new Set(x.installations)];
    const installations = await Promise.all(ids.map(installation));
    for (const inst of installations)
      if (inst.state !== 'ready' || !inst.version)
        throw new Error('Alle ausgewählten Installationen müssen bereit sein.');
    if (installations.some(inst => inst.version === x.version))
      throw new Error('Die ausgewählte Version ist bereits auf einer Website aktiv.');
    const jobs = installations.map(inst => ({ jobId: uuid(), installationId: inst.id, state: 'queued' }));
    const values = jobs.flatMap((job, index) => [
      job.jobId,
      job.installationId,
      x.version,
      installations[index].version,
      'update',
      cmsRunAt(x.runAt)
    ]);
    await q(
      'insert into cms_jobs(id,installation_id,release_version,previous_version,kind,run_at) values ' +
        jobs.map(() => '(?,?,?,?,?,?)').join(','),
      values
    );
    return { jobs };
  }
  async function rollback(jobId, runAt = null) {
    const job = (await q('select * from cms_jobs where id=?', [jobId])).rows[0];
    if (!job || job.state !== 'succeeded' || !job.previous_version)
      throw new Error('Dieser Auftrag hat keinen verfügbaren Rückfallstand.');
    const inst = await installation(job.installation_id);
    if (inst.version !== job.release_version)
      throw new Error('Die Website wurde seit diesem Auftrag weiter aktualisiert.');
    return insertJob(inst, 'rollback', job.previous_version, null, runAt);
  }
  async function cancel(id) {
    const changed = await q(
      "update cms_jobs set state='cancelled',encrypted_payload=null,finished_at=UTC_TIMESTAMP(3) where id=? and state in ('queued','needs_attention')",
      [id]
    );
    if (!changed.meta.affectedRows)
      throw new Error('Nur wartende oder unterbrochene Aufträge können abgebrochen werden.');
    return { ok: true };
  }
  async function retry(id) {
    const job = (await q('select * from cms_jobs where id=?', [id])).rows[0];
    if (!job) return { ok: true, jobId: id, state: 'not_found', message: 'CMS-Auftrag nicht gefunden.' };
    if (job.state !== 'needs_attention')
      return {
        ok: true,
        jobId: id,
        installationId: job.installation_id,
        state: job.state,
        message: 'Nur unterbrochene Aufträge können erneut gestartet werden.'
      };
    let encryptedPayload = job.encrypted_payload;
    if (job.kind === 'adopt' && encryptedPayload) {
      const payload = decrypt(encryptedPayload);
      if (Array.isArray(payload.pendingAdoptOwners) && job.error?.includes('Schlüssel wird ersetzt')) {
        // Deliberate retry after the visible ownership warning confirms exactly those owners.
        payload.confirmedAdoptOwners = payload.pendingAdoptOwners;
        delete payload.pendingAdoptOwners;
        encryptedPayload = encrypt(payload);
      }
    }
    const changed = await q(
      "update cms_jobs set state='queued',phase='queued',error=null,finished_at=null,encrypted_payload=?,run_at=UTC_TIMESTAMP(3) where id=? and state='needs_attention'",
      [encryptedPayload, id]
    );
    if (changed.meta.affectedRows)
      await q("update cms_installations set state='pending' where id=? and version is null", [job.installation_id]);
    return {
      ok: true,
      jobId: id,
      installationId: job.installation_id,
      state: changed.meta.affectedRows ? 'queued' : 'already_retried'
    };
  }
  async function resumeIncomplete(id) {
    const inst = await installation(id);
    if (inst.version) {
      const error = new Error(
        'Der CMS-Core ist bereits aktiv. Bitte Zustand prüfen oder den Auftrag unter Aufträge erneut starten.'
      );
      error.statusCode = 409;
      throw error;
    }
    const jobs = (await q('select * from cms_jobs where installation_id=? order by created_at desc limit 1', [id]))
      .rows;
    const latest = jobs[0];
    if (latest && ['queued', 'running'].includes(latest.state)) {
      const error = new Error('Ein Anschlussauftrag läuft bereits oder ist eingeplant.');
      error.statusCode = 409;
      throw error;
    }
    if (latest?.state === 'needs_attention') {
      await retry(latest.id);
      await q("update cms_installations set state='pending' where id=?", [id]);
      return { jobId: latest.id, installationId: id, state: 'queued', resumed: true };
    }
    if (latest?.kind === 'adopt' && latest.state === 'cancelled') {
      return resumeEnrollment(inst, latest, null);
    }
    if (!latest || latest.kind === 'adopt') {
      if (inst.version) {
        const error = new Error('Vorhandene Core-Version bitte zuerst über Zustand prüfen abgleichen.');
        error.statusCode = 409;
        throw error;
      }
      // An interrupted legacy enrollment needs no initial admin credentials or new installation.
      await q("update cms_installations set state='pending' where id=?", [id]);
      return insertJob(inst, 'adopt', null);
    }
    const error = new Error(
      'Die ursprüngliche Erstinstallation benötigt erneut ihre Einrichtungsdaten. ' +
        'Bitte den Auftrag unter Neue Website mit den bisherigen Parametern fortsetzen.'
    );
    error.statusCode = 409;
    throw error;
  }
  async function inspect(id) {
    const inst = await installation(id);
    const job = (
      await q(
        'select id,kind,state,phase,error from cms_jobs where installation_id=? order by created_at desc limit 1',
        [id]
      )
    ).rows[0];
    const incomplete = (code, message, agentStatus = null) => ({
      ok: false,
      code,
      message,
      agentStatus,
      state: inst.state,
      installationId: id,
      version: inst.version,
      jobId: job?.id || null,
      jobState: job?.state || null,
      jobPhase: job?.phase || null,
      canResume: !job || job.kind === 'adopt' || job.state === 'needs_attention',
      jobError: job?.error || null
    });
    if (job && ['running', 'queued'].includes(job.state)) {
      return incomplete('CMS_JOB_ACTIVE', 'Ein CMS-Auftrag läuft bereits oder ist eingeplant.');
    }
    try {
      const live = await agentCall(inst);
      if (!live.version)
        return incomplete(
          'incomplete_enrollment',
          'Der CMS-Core ist noch nicht aktiviert. Anschluss mit cms_job_retry fortsetzen.'
        );
      if (!/^legacy-[a-f0-9]{12}$/.test(live.version)) {
        const available = (await q('select version from cms_releases where version=?', [live.version])).rows[0];
        if (!available)
          return incomplete(
            'CMS_RELEASE_UNKNOWN',
            'Die gemeldete CMS-Version ist nicht freigegeben. Passendes Release importieren.'
          );
      }
      const health = await check(inst, live.version);
      await q("update cms_installations set version=?,state='ready',last_checked_at=UTC_TIMESTAMP(3) where id=?", [
        live.version,
        id
      ]);
      return { ...health, state: 'ready', installationId: id };
    } catch (error) {
      if (!error.cmsCode) throw error;
      return incomplete(error.cmsCode, error.message, error.agentStatus || null);
    }
  }
  async function stage(remote, site, pkg) {
    const prefix = '.lorzcms/releases/' + pkg.version + '/';
    const manifestPath = joinRemote(site.remote_root, prefix + 'manifest.json');
    if (await remote.exists(manifestPath)) {
      if (digest(await remote.read(manifestPath)) !== pkg.digest)
        throw new Error('Zielversion existiert mit anderem Inhalt.');
      return;
    }
    for (const file of pkg.files)
      await remote.write(joinRemote(site.remote_root, prefix + file.path), Buffer.from(file.content, 'base64'));
    // Completion marker is uploaded last; the agent rechecks every file.
    await remote.write(manifestPath, Buffer.from(pkg.manifestText));
  }
  async function uploadConnector(remote, site, inst) {
    const key = decrypt(inst.agent_credentials).key;
    const config = `<?php\nreturn ['instance_id'=>${phpString(inst.id)},'key_hash'=>${phpString(digest(key))}];\n`;
    const marker = '.lorzcms/owner.json';
    if (await remote.exists(joinRemote(site.remote_root, marker))) {
      const owner = JSON.parse((await remote.read(joinRemote(site.remote_root, marker))).toString());
      if (owner.instanceId !== inst.id) throw new Error('Das Ziel gehört zu einer anderen Installation.');
    } else
      await remote.write(joinRemote(site.remote_root, marker), Buffer.from(JSON.stringify({ instanceId: inst.id })));
    await remote.write(joinRemote(site.remote_root, 'config/siteops.php'), Buffer.from(config));
    for (const [source, target] of [
      ['agent.php', '.lorzcms/agent.php'],
      ['project.php', '.lorzcms/project.php'],
      ['siteops.php', 'public/siteops.php']
    ])
      await remote.write(joinRemote(site.remote_root, target), await readFile(new URL(source, agentDir)));
  }
  async function uploadEntries(remote, site) {
    for (const [source, target] of [
      ['bootstrap.php', 'bootstrap.php'],
      ['index.php', 'public/index.php'],
      ['router.php', 'public/router.php'],
      ['htaccess.txt', 'public/.htaccess']
    ])
      await remote.write(joinRemote(site.remote_root, target), await readFile(new URL(source, agentDir)));
  }
  async function adoptTargetProof(remote, site, inst) {
    const sameRoot = other =>
      other.id !== site.id &&
      other.deployment_mode === site.deployment_mode &&
      String(other.host).toLowerCase() === String(site.host).toLowerCase() &&
      String(other.port) === String(site.port) &&
      other.username === site.username &&
      joinRemote(other.remote_root, '') === joinRemote(site.remote_root, '');
    const peers = (await listSites()).filter(sameRoot);
    const origins = [];
    for (const peer of peers) {
      const connected = (await q('select base_url from cms_installations where site_id=?', [peer.id])).rows[0];
      if (connected) origins.push(cmsOrigin(connected.base_url));
    }
    return proveAdoptTarget({
      remote,
      root: site.remote_root,
      origin: cmsOrigin(inst.base_url),
      otherOrigins: origins,
      request
    });
  }
  async function enroll(remote, site, inst, confirmedOwners = []) {
    const shim = await readFile(new URL('index.php', agentDir));
    const indexPath = joinRemote(site.remote_root, 'public/index.php');
    const current = await remote.read(indexPath);
    const source = current.toString();
    // Older managed shims may differ in bytes but still load the immutable active core.
    const managed =
      current.equals(shim) ||
      (source.includes('/.lorzcms/active.json') && source.includes("LORZCMS_CORE.'/runtime/index.php'"));
    if (managed) {
      const activePath = joinRemote(site.remote_root, '.lorzcms/active.json');
      if (!(await remote.exists(activePath)))
        throw cmsAdoptError('CMS-Anschluss ist unvollständig: aktiver Core fehlt.');
      let active;
      try {
        active = JSON.parse((await remote.read(activePath)).toString());
      } catch {
        throw cmsAdoptError('Aktiver CMS-Core ist ungültig. Vor dem Anschluss prüfen.');
      }
      if (
        !active ||
        !(versionPattern.test(active.version) || /^legacy-[a-f0-9]{12}$/.test(active.version)) ||
        !/^[a-f0-9]{64}$/.test(active.digest || '')
      )
        throw cmsAdoptError('Aktiver CMS-Core ist ungültig. Vor dem Anschluss prüfen.');
      const manifestPath = joinRemote(site.remote_root, '.lorzcms/releases/' + active.version + '/manifest.json');
      if (!(await remote.exists(manifestPath)) || digest(await remote.read(manifestPath)) !== active.digest)
        throw cmsAdoptError('Aktiver CMS-Core: Release-Prüfsumme stimmt nicht. Vor dem Anschluss prüfen.');
      if (!/^legacy-[a-f0-9]{12}$/.test(active.version)) {
        const available = (await q('select version from cms_releases where version=?', [active.version])).rows[0];
        if (!available) throw cmsAdoptError('Aktive CMS-Version ist nicht freigegeben. Passendes Release importieren.');
      }
      const files = new Map();
      for (const [source, target] of [
        ['agent.php', '.lorzcms/agent.php'],
        ['project.php', '.lorzcms/project.php'],
        ['siteops.php', 'public/siteops.php']
      ])
        files.set(target, await readFile(new URL(source, agentDir)));
      // Verify the live home page before changing connector files.
      let homepage;
      try {
        homepage = await request(cmsOrigin(inst.base_url) + '/', {
          redirect: 'error',
          signal: AbortSignal.timeout(15000)
        });
      } catch {
        throw cmsAdoptError(
          'Startseite vor Anschlussreparatur nicht erreichbar. HTTPS-Domain und Weiterleitungen prüfen.'
        );
      }
      const baselineStatus = homepage.status;
      await homepage.body?.cancel();
      if (baselineStatus !== 200)
        throw cmsAdoptError(
          'Startseite vor Anschlussreparatur meldet HTTP ' + baselineStatus + '. Website zunächst prüfen.'
        );
      // No legacy bootstrap changes, no release deployment and no database migration.
      return repairAdoptConnector({
        remote,
        root: site.remote_root,
        instanceId: inst.id,
        key: decrypt(inst.agent_credentials).key,
        files,
        confirmedOwners,
        proveTarget: () => adoptTargetProof(remote, site, inst),
        verify: async () => {
          const live = await agentCall(inst);
          if (!live.installed || live.version !== active.version)
            throw cmsAdoptError('CMS-Anschluss meldet nicht den erwarteten aktiven Core.');
          const health = await check(inst, live.version);
          return { ...live, health };
        }
      });
    }
    // Legacy startup files still require the audited original byte hashes.
    // Never silently take over a foreign marker in the legacy migration path.
    const ownerFile = joinRemote(site.remote_root, '.lorzcms/owner.json');
    const configFile = joinRemote(site.remote_root, 'config/siteops.php');
    const owners = connectorOwners(
      (await remote.exists(configFile)) ? await remote.read(configFile) : null,
      (await remote.exists(ownerFile)) ? await remote.read(ownerFile) : null
    );
    if (owners.unknown || owners.owners.some(id => id !== inst.id))
      throw cmsAdoptError(
        'Legacy-CMS enthält einen fremden oder unklaren Anschluss. Startdateien und Eigentümer vor einer Übernahme manuell prüfen.',
        'CMS_LEGACY_OWNER_CONFLICT'
      );
    const supported = JSON.parse(await readFile(new URL('supported-legacy.json', agentDir), 'utf8'));
    const originals = {};
    for (const path of ['bootstrap.php', 'public/index.php', 'public/.htaccess', 'public/router.php']) {
      const bytes = await remote.read(joinRemote(site.remote_root, path));
      originals[path] = verifiedLegacyStartFile(path, bytes, supported);
    }
    const files = [];
    async function collect(path, dest) {
      for (const entry of await remote.list(joinRemote(site.remote_root, path))) {
        if (entry.type === 'link') throw new Error('Symlinks im bisherigen Core werden nicht übernommen.');
        if (entry.type === 'directory') await collect(path + '/' + entry.name, dest + '/' + entry.name);
        else if (entry.type === 'file') {
          const bytes = await remote.read(joinRemote(site.remote_root, path + '/' + entry.name));
          files.push({ path: dest + '/' + entry.name, sha256: digest(bytes), content: bytes.toString('base64') });
        }
      }
    }
    await collect('packages/cms/src', 'src');
    const base = await bundledRelease();
    for (const file of base.files.filter(f => f.path.startsWith('assets/'))) {
      const path = joinRemote(site.remote_root, 'public/' + file.path);
      if (await remote.exists(path)) {
        const bytes = await remote.read(path);
        files.push({ path: file.path, sha256: digest(bytes), content: bytes.toString('base64') });
      }
    }
    const runtimeIndex = Buffer.from(
      originals['public/index.php'].toString().replace("require dirname(__DIR__).'/bootstrap.php';", '')
    );
    const runtimeBootstrap = await readFile(new URL('runtime/bootstrap.php', coreDir));
    for (const [path, bytes] of [
      ['runtime/index.php', runtimeIndex],
      ['runtime/bootstrap.php', runtimeBootstrap]
    ])
      files.push({ path, sha256: digest(bytes), content: bytes.toString('base64') });
    const version = 'legacy-' + digest(JSON.stringify(files)).slice(0, 12);
    const pkg = validateRelease(
      {
        format: 'lorzcms-release-v1',
        version,
        schemaVersion: 1,
        compatibleSchemas: [1],
        minPhp: '8.3',
        notes: 'Gesicherter Core vor dem SiteOps-Anschluss.',
        files
      },
      { legacy: true }
    );
    await stage(remote, site, pkg);
    for (const [path, bytes] of Object.entries(originals))
      await remote.write(joinRemote(site.remote_root, '.lorzcms/original/' + path), bytes);
    await uploadConnector(remote, site, inst);
    const htaccessPath = joinRemote(site.remote_root, 'public/.htaccess');
    const temporaryRules = cmsAgentRoutingHtaccess(originals['public/.htaccess']);
    await remote.write(htaccessPath, Buffer.from(temporaryRules));
    try {
      await agentCall(inst, { action: 'preflight', version, digest: pkg.digest });
    } catch (error) {
      // A failed preflight must never break the public legacy website.
      await remote.write(htaccessPath, originals['public/.htaccess']);
      throw error;
    }
    const active = { version, digest: pkg.digest, schemaVersion: 1, activatedAt: new Date().toISOString() };
    await remote.write(joinRemote(site.remote_root, '.lorzcms/active.json'), Buffer.from(JSON.stringify(active)));
    try {
      await uploadEntries(remote, site);
    } catch (error) {
      for (const [path, bytes] of Object.entries(originals))
        await remote.write(joinRemote(site.remote_root, path), bytes);
      throw error;
    }
    return agentCall(inst);
  }
  async function check(inst, version) {
    const status = await agentCall(inst);
    if (status.version !== version || status.maintenance)
      throw cmsAdoptError('Die erwartete CMS-Version ist nicht aktiv.', 'CMS_VERSION_MISMATCH');
    for (const path of ['/', '/admin/login/']) {
      let response;
      try {
        response = await request(cmsOrigin(inst.base_url) + path, {
          redirect: 'error',
          signal: AbortSignal.timeout(15000)
        });
      } catch {
        throw cmsAdoptError(
          'Website-Prüfung fehlgeschlagen: ' + path + ' nicht erreichbar.',
          'CMS_HEALTH_CHECK_FAILED'
        );
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw cmsAdoptError(
          'Website-Prüfung fehlgeschlagen: ' + path + ' meldet HTTP ' + response.status + '.',
          'CMS_HEALTH_CHECK_FAILED'
        );
      }
      await response.body?.cancel();
    }
    return { ok: true, version, checks: ['CMS-Version', 'Startseite', 'Admin-Anmeldung'] };
  }
  async function stageProject(remote, site, pkg, progress) {
    let done = 0;
    for (const file of pkg.files) {
      const target = joinRemote(site.remote_root, file.path);
      if (await remote.exists(target)) {
        if (digest(await remote.read(target)) !== file.sha256)
          throw new Error('Projektdatei im Ziel wurde verändert: ' + file.path);
      } else {
        await remote.write(target, file.content);
        if (digest(await remote.read(target)) !== file.sha256)
          throw new Error('Projektdatei wurde nicht unverändert übertragen: ' + file.path);
      }
      if (++done % 10 === 0) await progress('project:' + done + '/' + pkg.files.length);
    }
    const manifestPath = '.lorzcms/projects/' + pkg.id + '/manifest.json';
    await remote.write(joinRemote(site.remote_root, manifestPath), Buffer.from(JSON.stringify(pkg.manifest)));
    return { id: pkg.id, digest: pkg.digest, project: pkg.manifest.project, seedPath: pkg.manifest.seedPath };
  }
  async function execute(job) {
    const inst = await installation(job.installation_id),
      site = await getSite(inst.site_id);
    let remote,
      payload = {},
      activated = false,
      phase = 'connection';
    const setPhase = async value => {
      phase = value;
      await q('update cms_jobs set phase=?,heartbeat_at=UTC_TIMESTAMP(3) where id=?', [value, job.id]);
    };
    try {
      payload = job.encrypted_payload ? decrypt(job.encrypted_payload) : {};
      const projectPackage = payload.projectPackageId ? await projects.load(payload.projectPackageId) : null;
      delete payload.projectPackageId;
      remote = await connectSite(site);
      await setPhase('preparing');
      if (job.kind === 'adopt') {
        const live = await enroll(remote, site, inst, payload.confirmedAdoptOwners || []);
        const health = live.health || (await check(inst, live.version));
        await q("update cms_installations set version=?,state='ready',last_checked_at=UTC_TIMESTAMP(3) where id=?", [
          live.version,
          inst.id
        ]);
        await q(
          "update cms_jobs set state='succeeded',release_version=?,phase='done',finished_at=UTC_TIMESTAMP(3),encrypted_payload=null,result=? where id=?",
          [live.version, JSON.stringify(health), job.id]
        );
        return;
      }
      const pkg = job.release_version.startsWith('legacy-') ? null : await release(job.release_version);
      if (job.kind === 'install') {
        const ownerPath = joinRemote(site.remote_root, '.lorzcms/owner.json');
        if (!(await remote.exists(ownerPath))) await emptyTarget(remote, site.remote_root, true);
        await uploadConnector(remote, site, inst);
        await remote.write(
          joinRemote(site.remote_root, 'projects/base/project.php'),
          await readFile(new URL('projects/base/project.php', coreDir))
        );
        await uploadEntries(remote, site);
        if (projectPackage) payload.projectPackage = await stageProject(remote, site, projectPackage, setPhase);
      }
      if (pkg) await stage(remote, site, pkg);
      const manifestRaw = await remote.read(
        joinRemote(site.remote_root, '.lorzcms/releases/' + job.release_version + '/manifest.json')
      );
      const manifestDigest = digest(manifestRaw);
      await setPhase('preflight');
      await agentCall(inst, { action: 'preflight', version: job.release_version, digest: manifestDigest });
      const live = await agentCall(inst);
      const completed = live.version === job.release_version;
      if (completed && live.jobId && live.jobId !== job.id)
        throw new Error('Die Version wurde durch einen anderen Auftrag aktiviert.');
      if (!completed && job.kind !== 'install' && live.version !== job.previous_version)
        throw new Error('Installierter Stand hat sich seit der Planung geändert.');
      await setPhase('activating');
      let activation = null;
      if (!completed)
        activation = await agentCall(inst, {
          ...payload,
          action: job.kind === 'install' ? 'provision' : 'activate',
          version: job.release_version,
          digest: manifestDigest,
          expectedVersion: job.previous_version,
          baseUrl: inst.base_url,
          jobId: job.id
        });
      activated = true;
      await setPhase('checking');
      const health = await check(inst, job.release_version);
      if (projectPackage) {
        await setPhase('checking-project-routes');
        for (const path of projectPackage.summary.routes) {
          const response = await request(cmsOrigin(inst.base_url) + path, {
            redirect: 'error',
            signal: AbortSignal.timeout(15000)
          });
          if (!response.ok) throw new Error('Übernommener Seitenpfad nicht erreichbar: ' + path);
          await response.body?.cancel();
        }
        health.project = {
          packageId: projectPackage.id,
          files: projectPackage.files.length,
          ...projectPackage.summary
        };
      }
      await q("update cms_installations set version=?,state='ready',last_checked_at=UTC_TIMESTAMP(3) where id=?", [
        job.release_version,
        inst.id
      ]);
      await q('update sites set monitor_enabled=1 where id=?', [site.id]);
      await q(
        "update cms_jobs set state='succeeded',phase='done',encrypted_payload=null,finished_at=UTC_TIMESTAMP(3),result=? where id=?",
        [JSON.stringify({ ...health, backupId: activation?.backupId || null }), job.id]
      );
    } catch (error) {
      const failurePhase = phase;
      let state = 'needs_attention',
        result = null;
      if (!activated && phase === 'activating') {
        try {
          const live = await agentCall(inst);
          activated = live.version === job.release_version && live.jobId === job.id;
        } catch {}
      }
      if (activated && job.previous_version) {
        await setPhase('rolling_back');
        try {
          const manifest = await remote.read(
            joinRemote(site.remote_root, '.lorzcms/releases/' + job.previous_version + '/manifest.json')
          );
          await agentCall(inst, {
            action: 'activate',
            version: job.previous_version,
            digest: digest(manifest),
            expectedVersion: job.release_version,
            jobId: job.id + '-rollback'
          });
          result = await check(inst, job.previous_version);
          state = 'rolled_back';
          await q("update cms_installations set version=?,state='ready',last_checked_at=UTC_TIMESTAMP(3) where id=?", [
            job.previous_version,
            inst.id
          ]);
        } catch {
          state = 'needs_attention';
        }
      }
      if (state === 'needs_attention')
        await q("update cms_installations set state='needs_attention' where id=?", [inst.id]);
      if (job.kind === 'adopt' && error.cmsCode === 'CMS_FOREIGN_OWNER') {
        payload.pendingAdoptOwners = error.foreignOwners;
        delete payload.confirmedAdoptOwners;
        await q('update cms_jobs set encrypted_payload=? where id=?', [encrypt(payload), job.id]);
      }
      console.error(
        JSON.stringify({
          event: 'cms_job_failure',
          jobId: job.id,
          installationId: inst.id,
          phase: failurePhase,
          code:
            error.cmsCode ||
            (typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'UNEXPECTED'),
          frames: String(error.stack || '')
            .split('\n')
            .slice(1, 7)
            .filter(line => /^\s+at /.test(line))
        })
      );
      await q(
        "update cms_jobs set state=?,phase=?,error=?,result=?,finished_at=UTC_TIMESTAMP(3),encrypted_payload=IF(?='rolled_back',NULL,encrypted_payload) where id=?",
        [
          state,
          phase,
          state === 'rolled_back'
            ? 'Website-Prüfung fehlgeschlagen; vorheriger Core wieder aktiv.'
            : 'Auftrag in Phase ' +
              failurePhase +
              ' unterbrochen. ' +
              (error.cmsCode ||
              /^(CMS-Anschluss meldet HTTP|Domain zeigt auf|Installierter Stand|Die Version wurde|Individuell veränderte|Zielversion existiert|Erstinstallation benötigt|Das Ziel gehört)/.test(
                error?.message || ''
              )
                ? error.message
                : 'Hosting-Zugang, Domain-Ziel und CMS-Anschluss prüfen.'),
          result ? JSON.stringify(result) : null,
          state,
          job.id
        ]
      );
    } finally {
      if (remote) await remote.close();
    }
  }
  async function tick() {
    if (ticking) return;
    ticking = true;
    let lockConnection;
    try {
      // A database session lock survives event-loop stalls and prevents two SiteOps instances deploying concurrently.
      lockConnection = await locks.getConnection();
      const [[lock]] = await lockConnection.query("select GET_LOCK('siteops:lorzcms-worker',0) acquired");
      if (!lock.acquired) return;
      await q(
        "update cms_jobs set state='needs_attention',error='SiteOps wurde während des Auftrags neu gestartet. Auftrag prüfen und erneut starten.' where state='running'"
      );
      const job = (
        await q(
          "select * from cms_jobs where state='queued' and run_at<=UTC_TIMESTAMP(3) order by run_at,created_at limit 1"
        )
      ).rows[0];
      if (!job) return;
      const claim = await q(
        "update cms_jobs set state='running',heartbeat_at=UTC_TIMESTAMP(3) where id=? and state='queued'",
        [job.id]
      );
      if (claim.meta.affectedRows) await execute(job);
    } finally {
      if (lockConnection) {
        try {
          await lockConnection.query("select RELEASE_LOCK('siteops:lorzcms-worker')");
        } finally {
          lockConnection.release();
        }
      }
      ticking = false;
    }
  }
  async function refreshSecureAgent(inst) {
    if (inst.state !== 'ready' || !inst.version) throw new Error('CMS-Installation ist nicht bereit.');
    const running = (await q("select id from cms_jobs where installation_id=? and state='running'", [inst.id])).rows;
    if (running.length) throw new Error('Ein CMS-Auftrag läuft bereits.');
    const site = await getSite(inst.site_id);
    const remote = await connectSite(site);
    try {
      await uploadConnector(remote, site, inst);
    } finally {
      await remote.close();
    }
    const live = await agentCall(inst);
    if (!live.installed || live.version !== inst.version) throw new Error('LorzCMS-Anschluss muss geprüft werden.');
  }
  async function applyTheme(id, theme) {
    if (!['industrial', 'protection'].includes(theme)) throw new Error('Unbekanntes Website-Theme.');
    const inst = await installation(id);
    await refreshSecureAgent(inst);
    const source = await readFile(new URL('./themes/' + theme + '.json', import.meta.url), 'utf8');
    const selected = JSON.parse(source);
    const result = await agentCall(inst, { action: 'theme-apply', appearance: selected.appearance });
    return {
      ok: Boolean(result.ok),
      theme,
      name: selected.name,
      version: selected.version,
      backupId: result.backupId || null,
      appearanceVersion: result.appearanceVersion
    };
  }
  async function applyUmami(id, { enabled, host, websiteId, privacyPath } = {}) {
    if (typeof enabled !== 'boolean') throw new Error('Umami muss ausdrücklich ein- oder ausgeschaltet werden.');
    const inst = await installation(id);
    const [major = 0, minor = 0] = String(inst.version || '')
      .split('.')
      .map(Number);
    if (major < 3 || (major === 3 && minor < 7))
      throw Object.assign(new Error('Umami benötigt LorzCMS 3.7.0 oder neuer. Zuerst das CMS aktualisieren.'), {
        statusCode: 409
      });
    await refreshSecureAgent(inst);
    const umami = enabled ? { enabled, host, websiteId, ...(privacyPath ? { privacyPath } : {}) } : { enabled };
    const result = await agentCall(inst, { action: 'analytics-apply', umami });
    return {
      ok: Boolean(result.ok),
      installationId: inst.id,
      siteId: inst.site_id,
      umamiEnabled: Boolean(result.umamiEnabled),
      statistics: result.statistics || null,
      consentReady: Boolean(result.consentReady),
      privacyVersion: result.privacyVersion,
      backupId: result.backupId || null
    };
  }
  async function resetAdminPassword(id) {
    const inst = await installation(id);
    await refreshSecureAgent(inst);
    const temporaryPassword = crypto.randomBytes(24).toString('base64url');
    const result = await agentCall(inst, { action: 'admin-password-reset', newPassword: temporaryPassword });
    if (!result.passwordUpdated || !result.email)
      throw new Error('Administrator-Passwort konnte nicht zurückgesetzt werden.');
    return {
      ok: true,
      email: result.email,
      temporaryPassword,
      loginUrl: cmsOrigin(inst.base_url) + '/admin/login/',
      recommendation: 'Passwort nach dem ersten Login unter Benutzer ändern.'
    };
  }
  const IMAGE_SIGNATURES = [
    [Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg'],
    [Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png']
  ];
  function imageType(bytes) {
    for (const [signature, mime] of IMAGE_SIGNATURES)
      if (bytes.subarray(0, signature.length).equals(signature)) return mime;
    if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP')
      return 'image/webp';
    return null;
  }
  async function importMedia(id, items) {
    const list = cmsMediaImportSchema.parse({ items }).items;
    const inst = await installation(id);
    // Download and verify every image before anything is written to the website.
    const downloads = [];
    for (const item of list) {
      let response;
      try {
        response = await downloadPublic(item.url, { maxBytes: 10 * 1024 * 1024, binary: true });
      } catch (error) {
        throw new Error('Bild konnte nicht geladen werden (' + item.name + '): ' + error.message, { cause: error });
      }
      if (response.status !== 200)
        throw new Error('Bildquelle meldet HTTP ' + response.status + ' (' + item.name + ').');
      const bytes = Buffer.isBuffer(response.body) ? response.body : Buffer.from(response.body);
      if (!imageType(bytes)) throw new Error('Keine JPG-, PNG- oder WebP-Datei: ' + item.name);
      downloads.push({ inbox: crypto.randomBytes(16).toString('hex'), name: item.name, bytes });
    }
    await refreshSecureAgent(inst);
    const site = await getSite(inst.site_id);
    const remote = await connectSite(site);
    try {
      for (const file of downloads)
        await remote.write(joinRemote(site.remote_root, '.lorzcms/inbox/' + file.inbox), file.bytes);
    } finally {
      await remote.close();
    }
    const result = await agentCall(inst, {
      action: 'media-import',
      files: downloads.map(file => ({ inbox: file.inbox, name: file.name }))
    });
    if (!result.ok || !Array.isArray(result.media) || result.media.length !== downloads.length)
      throw new Error('Mediathek-Import unvollständig. Mediathek im CMS prüfen.');
    return { ok: true, installationId: inst.id, media: result.media };
  }
  async function updateContentFields(id, path, fields) {
    const input = cmsContentFieldsSchema.parse({ path, fields });
    const inst = await installation(id);
    await refreshSecureAgent(inst);
    const result = await agentCall(inst, { action: 'content-fields', path: input.path, fields: input.fields });
    if (!result.ok) throw new Error('Inhalt konnte nicht gespeichert werden.');
    return {
      ok: true,
      installationId: inst.id,
      contentId: result.contentId,
      path: result.path,
      version: result.version,
      backupId: result.backupId || null
    };
  }
  function startWorker() {
    const timer = setInterval(
      () => tick().catch(() => console.error('LorzCMS worker could not complete a job; inspect its persisted state.')),
      10000
    );
    timer.unref();
    tick().catch(() => console.error('LorzCMS worker startup failed.'));
    return timer;
  }
  return {
    projects,
    overview,
    importRelease,
    publishBundled: async () => importRelease(await bundledRelease()),
    create,
    attach,
    schedule,
    rollback,
    cancel,
    retry,
    resumeIncomplete,
    inspect,
    applyTheme,
    applyUmami,
    resetAdminPassword,
    importMedia,
    updateContentFields,
    tick,
    startWorker
  };
}
