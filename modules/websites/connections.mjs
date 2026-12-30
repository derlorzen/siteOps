import { Client as FtpClient } from 'basic-ftp';
import { posix as pathPosix } from 'node:path';
import { Writable, Readable } from 'node:stream';
import SftpClient from 'ssh2-sftp-client';
import { joinRemote } from '../../lib/crypto.mjs';
import { gitBlobSha } from '../backup/github.mjs';
import { q } from '../core/database.mjs';
import { decrypt, encrypt } from '../core/secrets.mjs';
import { coolifyDeployer, connectionProfiles } from '../core/services.mjs';
import { getSite } from './sites.mjs';

class SftpAdapter {
  constructor(client) {
    this.client = client;
  }
  static async connect(site, cred) {
    const c = new SftpClient();
    await c.connect({
      host: site.host,
      port: site.port,
      username: site.username,
      password: cred.password,
      privateKey: cred.privateKey,
      passphrase: cred.passphrase,
      readyTimeout: 15000
    });
    return new SftpAdapter(c);
  }
  async list(path) {
    return (await this.client.list(path)).map(r => ({
      name: r.name,
      path: `${path.replace(/\/$/, '')}/${r.name}`,
      type: r.type === 'd' ? 'directory' : r.type === 'l' ? 'link' : 'file',
      size: r.size,
      modifiedAt: r.modifyTime
    }));
  }
  async read(path) {
    const x = await this.client.get(path);
    return Buffer.isBuffer(x) ? x : Buffer.from(x);
  }
  async ensureDirectory(path) {
    const type = await this.client.exists(path);
    if (type === 'd') return;
    if (type) throw new Error('Das Ziel ist kein Verzeichnis.');
    await this.client.mkdir(path, true);
  }
  async write(path, content) {
    await this.client.mkdir(pathPosix.dirname(path), true);
    await this.client.put(content, path);
  }
  async rename(from, to) {
    // POSIX rename replaces an existing file without an intermediate missing-file window.
    // If unsupported, fail closed for an existing target; never delete it first.
    if (await this.exists(to)) return this.client.posixRename(from, to);
    return this.client.rename(from, to);
  }
  async exists(path) {
    return Boolean(await this.client.exists(path));
  }
  async remove(path) {
    if (await this.exists(path)) await this.client.delete(path);
  }
  async removeDirectory(path) {
    await this.client.rmdir(path, true);
  }
  async close() {
    await this.client.end();
  }
}
export class FtpAdapter {
  constructor(client) {
    this.client = client;
  }
  static async connect(site, cred, secure) {
    const c = new FtpClient(15000);
    await c.access({
      host: site.host,
      port: site.port,
      user: site.username,
      password: cred.password,
      secure,
      secureOptions: secure ? { rejectUnauthorized: true } : undefined
    });
    return new FtpAdapter(c);
  }
  async list(path) {
    return (await this.client.list(path)).map(r => ({
      name: r.name,
      path: `${path.replace(/\/$/, '')}/${r.name}`,
      type: r.isDirectory ? 'directory' : r.isSymbolicLink ? 'link' : 'file',
      size: r.size,
      modifiedAt: r.modifiedAt?.getTime()
    }));
  }
  async read(path) {
    const chunks = [];
    const w = new Writable({
      write(chunk, _e, cb) {
        chunks.push(Buffer.from(chunk));
        cb();
      }
    });
    await this.client.downloadTo(w, path);
    return Buffer.concat(chunks);
  }
  async ensureDirectory(path) {
    await this.client.ensureDir(path);
  }
  async write(path, content) {
    const dir = pathPosix.dirname(path);
    await this.client.ensureDir(dir);
    await this.client.uploadFrom(Readable.from(content), pathPosix.basename(path));
  }
  async rename(from, to) {
    // RNFR/RNTO in the same directory: never remove the destination before renaming.
    await this.client.rename(from, to);
  }
  async exists(path) {
    try {
      await this.client.size(path);
      return true;
    } catch {
      return false;
    }
  }
  async remove(path) {
    try {
      await this.client.remove(path);
    } catch {}
  }
  async removeDirectory(path) {
    await this.client.removeDir(path);
  }
  async close() {
    this.client.close();
  }
}
class GitHubSourceAdapter {
  constructor(site, token, state) {
    this.site = site;
    this.token = token;
    this.repo = String(site.source_repository || '').replace(/^\/+|\/+$/g, '');
    this.branch = site.source_branch || 'main';
    this.headSha = state.headSha;
    this.rootTreeSha = state.rootTreeSha;
    this.treeMap = state.treeMap;
    this.staged = new Map();
  }
  static async connect(site, cred) {
    const repo = String(site.source_repository || '').replace(/^\/+|\/+$/g, '');
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('Source repository must be owner/repository');
    if (!cred?.token) throw new Error('GitHub deploy token is missing');
    const api = async (path, { method = 'GET', body, allow404 = false } = {}) => {
      const res = await fetch('https://api.github.com/repos/' + repo + path, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: 'Bearer ' + cred.token,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'Lorzen-SiteOps/1.0.0'
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30000)
      });
      const raw = await res.text();
      let data = null;
      if (raw) {
        try {
          data = JSON.parse(raw);
        } catch {
          data = raw;
        }
      }
      if (allow404 && res.status === 404) return null;
      if (!res.ok)
        throw new Error(
          'GitHub source ' +
            method +
            ' ' +
            path +
            ' failed (' +
            res.status +
            '): ' +
            (data?.message || String(data || '').slice(0, 500))
        );
      return data;
    };
    const meta = await api('');
    if (meta.archived) throw new Error('Source repository is archived');
    const branch = encodeURIComponent(site.source_branch || meta.default_branch || 'main'),
      ref = await api('/git/ref/heads/' + branch, { allow404: true });
    if (!ref) throw new Error('Source branch not found: ' + (site.source_branch || 'main'));
    const commit = await api('/git/commits/' + ref.object.sha),
      tree = await api('/git/trees/' + commit.tree.sha + '?recursive=1');
    if (tree.truncated) throw new Error('Source repository tree is too large for safe processing');
    const state = {
      headSha: ref.object.sha,
      rootTreeSha: commit.tree.sha,
      treeMap: new Map((tree.tree || []).filter(x => x.type === 'blob').map(x => [x.path, x]))
    };
    const a = new GitHubSourceAdapter(site, cred.token, state);
    a.api = api;
    a.meta = meta;
    return a;
  }
  clean(path) {
    return String(path || '')
      .replaceAll('\\', '/')
      .replace(/^\/+|\/+$/g, '');
  }
  async list(path) {
    const prefix = this.clean(path),
      base = prefix ? prefix + '/' : '',
      seen = new Map();
    const paths = new Set([...this.treeMap.keys(), ...this.staged.keys()]);
    for (const full of paths) {
      if (base && !full.startsWith(base)) continue;
      const rel = base ? full.slice(base.length) : full;
      if (!rel || rel.startsWith('../')) continue;
      const first = rel.split('/')[0],
        child = base + first,
        staged = this.staged.get(child);
      if (rel.includes('/')) seen.set(first, { name: first, path: '/' + child, type: 'directory' });
      else if (staged !== null)
        seen.set(first, { name: first, path: '/' + child, type: 'file', size: staged ? staged.length : undefined });
    }
    return [...seen.values()];
  }
  async read(path) {
    const p = this.clean(path);
    if (this.staged.has(p)) {
      const v = this.staged.get(p);
      if (v === null) throw new Error('File not found: ' + p);
      return v;
    }
    const e = this.treeMap.get(p);
    if (!e) throw new Error('File not found: ' + p);
    const blob = await this.api('/git/blobs/' + e.sha);
    return Buffer.from(String(blob.content || '').replace(/\n/g, ''), 'base64');
  }
  async exists(path) {
    const p = this.clean(path);
    if (this.staged.has(p)) return this.staged.get(p) !== null;
    return this.treeMap.has(p);
  }
  async write(path, content) {
    this.staged.set(this.clean(path), Buffer.isBuffer(content) ? content : Buffer.from(content));
  }
  async remove(path) {
    this.staged.set(this.clean(path), null);
  }
  async close() {
    if (!this.staged.size) return;
    const changes = [];
    for (const [path, content] of this.staged) {
      if (content === null) {
        if (this.treeMap.has(path)) changes.push({ path, mode: '100644', type: 'blob', sha: null });
        continue;
      }
      const existing = this.treeMap.get(path),
        sha = gitBlobSha(content);
      if (existing?.sha === sha) continue;
      const blob = await this.api('/git/blobs', {
        method: 'POST',
        body: { content: content.toString('base64'), encoding: 'base64' }
      });
      changes.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    if (!changes.length) {
      this.staged.clear();
      return;
    }
    const tree = await this.api('/git/trees', { method: 'POST', body: { base_tree: this.rootTreeSha, tree: changes } });
    const commit = await this.api('/git/commits', {
      method: 'POST',
      body: { message: 'SiteOps: update ' + this.site.domain, tree: tree.sha, parents: [this.headSha] }
    });
    await this.api('/git/refs/heads/' + encodeURIComponent(this.branch), {
      method: 'PATCH',
      body: { sha: commit.sha, force: false }
    });
    this.headSha = commit.sha;
    this.rootTreeSha = tree.sha;
    for (const ch of changes) {
      if (ch.sha === null) this.treeMap.delete(ch.path);
      else this.treeMap.set(ch.path, { path: ch.path, type: 'blob', sha: ch.sha });
    }
    this.staged.clear();
  }
}
export async function connectSite(site) {
  if (site.deployment_mode === 'coolify')
    throw new Error(
      'Coolify-Anwendungen werden über die Anwendungsverwaltung betrieben. Datei- und FTP-Operationen sind nicht verfügbar.'
    );
  if (site.deployment_mode === 'hostinger_git') {
    const cred = site.git_credentials ? decrypt(site.git_credentials) : {};
    return GitHubSourceAdapter.connect(site, cred);
  }
  const cred = decrypt(site.encrypted_credentials);
  return site.protocol === 'sftp'
    ? SftpAdapter.connect(site, cred)
    : FtpAdapter.connect(site, cred, site.protocol === 'ftps');
}
export async function testStoredConnection(site) {
  if (site.deployment_mode === 'coolify') return coolifyDeployer.verify(site.coolify_deployment_id);
  const remote = await connectSite(site);
  try {
    const entries = await remote.list(joinRemote(site.remote_root, ''));
    return {
      ok: true,
      mode: site.deployment_mode || 'webspace',
      path: site.remote_root,
      repository: site.source_repository || undefined,
      branch: site.source_branch || undefined,
      entries: entries.slice(0, 20).map(e => ({ name: e.name, type: e.type }))
    };
  } finally {
    await remote.close();
  }
}
export async function updateSiteConnection(idOrSlug, x) {
  const site = await getSite(idOrSlug),
    mode = x.deploymentMode || site.deployment_mode || 'webspace';
  if (site.deployment_mode === 'coolify')
    throw new Error('Coolify-Verbindungen ausschließlich über die Anwendungsverwaltung ändern.');
  if (mode === 'hostinger_git') {
    const repo = String(x.sourceRepository ?? site.source_repository ?? '')
      .trim()
      .replace(/^\/+|\/+$/g, '');
    const branch = String(x.sourceBranch ?? site.source_branch ?? 'main').trim() || 'main',
      root = String(x.sourceRoot ?? site.source_root ?? '')
        .trim()
        .replace(/^\/+|\/+$/g, '');
    let creds = site.git_credentials;
    if (x.gitToken) creds = encrypt({ token: x.gitToken });
    if (!creds) throw new Error('GitHub source token is required');
    const candidate = {
      ...site,
      deployment_mode: 'hostinger_git',
      source_repository: repo,
      source_branch: branch,
      source_root: root,
      remote_root: root ? '/' + root : '/',
      git_credentials: creds,
      hostinger_target_directory: x.hostingerTargetDirectory ?? site.hostinger_target_directory ?? 'public_html'
    };
    await testStoredConnection(candidate);
    await q(
      'update sites set deployment_mode=?,source_repository=?,source_branch=?,source_root=?,remote_root=?,git_credentials=?,hostinger_target_directory=?,updated_at=now() where id=?',
      ['hostinger_git', repo, branch, root, candidate.remote_root, creds, candidate.hostinger_target_directory, site.id]
    );
  } else {
    const protocol = x.protocol ?? site.protocol,
      host = String(x.host ?? site.host ?? '').trim(),
      port = Number(x.port ?? site.port),
      username = String(x.username ?? site.username ?? '').trim(),
      remoteRoot = String(x.remoteRoot ?? site.remote_root ?? '/').trim() || '/';
    let creds = site.encrypted_credentials;
    if (x.password || x.privateKey || x.passphrase) {
      const previous = site.encrypted_credentials ? decrypt(site.encrypted_credentials) : {};
      creds = encrypt({
        password: x.password || previous.password,
        privateKey: x.privateKey || previous.privateKey,
        passphrase: x.passphrase || previous.passphrase
      });
    }
    if (!creds) throw new Error('Webspace credentials are required');
    const candidate = {
      ...site,
      deployment_mode: 'webspace',
      protocol,
      host,
      port,
      username,
      remote_root: remoteRoot,
      encrypted_credentials: creds
    };
    await testStoredConnection(candidate);
    await q(
      'update sites set deployment_mode=?,protocol=?,host=?,port=?,username=?,remote_root=?,encrypted_credentials=?,updated_at=now() where id=?',
      ['webspace', protocol, host, port, username, remoteRoot, creds, site.id]
    );
  }
  return getSite(site.id);
}
export async function resolveSiteProfile(x) {
  if (x.deploymentMode !== 'webspace' || !x.profileId) return x;
  const server = await connectionProfiles.resolve(x.profileId, x.remoteRoot);
  return { ...x, ...server, remoteRoot: x.remoteRoot || '/' };
}
export async function testSiteConnection(x) {
  x = await resolveSiteProfile(x);
  const gitMode = x.deploymentMode === 'hostinger_git',
    sourceRoot = String(x.sourceRoot || '').replace(/^\/+|\/+$/g, '');
  const site = gitMode
    ? {
        domain: x.domain,
        deployment_mode: 'hostinger_git',
        source_repository: String(x.sourceRepository || '').replace(/^\/+|\/+$/g, ''),
        source_branch: x.sourceBranch || 'main',
        remote_root: sourceRoot ? '/' + sourceRoot : '/',
        git_credentials: encrypt({ token: x.gitToken })
      }
    : {
        protocol: x.protocol,
        host: x.host,
        port: x.port,
        username: x.username,
        remote_root: x.remoteRoot,
        encrypted_credentials: encrypt({ password: x.password, privateKey: x.privateKey, passphrase: x.passphrase })
      };
  const remote = await connectSite(site);
  try {
    const entries = await remote.list(joinRemote(site.remote_root, ''));
    return {
      ok: true,
      mode: gitMode ? 'hostinger_git' : 'webspace',
      path: site.remote_root,
      repository: gitMode ? site.source_repository : undefined,
      branch: gitMode ? site.source_branch : undefined,
      entries: entries.slice(0, 12).map(e => ({ name: e.name, type: e.type }))
    };
  } finally {
    await remote.close();
  }
}
