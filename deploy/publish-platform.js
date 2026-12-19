#!/usr/bin/env node
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { PLATFORM_PLUGIN_MODS, platformPluginMod } from '../apps/api/src/protocol.js';
import { DEFAULT_CHUNK_BYTES } from '../apps/api/src/artifact-upload.js';
import { validateLauncherEntries, validateLauncherVersion } from '../apps/launcher/src/layout.js';
import { LAUNCHER_VERSION } from '../apps/launcher/src/version.js';
import { buildStoredZip, listZip } from '../apps/updater/src/zip.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_VERSIONS = JSON.parse(await readFile(path.join(ROOT, 'project-versions.json'), 'utf8'));
const SMALL_UPLOAD_BYTES = 8 * 1024 * 1024;
const LOCAL = 0x04034b50;

export function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export async function collectFiles(dir, prefix = '') {
  const files = {};
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(files, await collectFiles(full, relative));
    else files[relative] = await readFile(full);
  }
  return files;
}

export async function zipPluginFolder(folder, rootName) {
  const files = await collectFiles(folder, rootName);
  if (!Object.keys(files).length) throw new Error(`Plugin folder is empty: ${folder}`);
  return buildStoredZip(files);
}

export function unzipStoredFiles(buffer, entries = listZip(buffer)) {
  const files = {};
  for (const entry of entries) {
    if (entry.directory) continue;
    if (buffer.readUInt32LE(entry.localOffset) !== LOCAL) continue;
    const nameLength = buffer.readUInt16LE(entry.localOffset + 26);
    const extraLength = buffer.readUInt16LE(entry.localOffset + 28);
    const start = entry.localOffset + 30 + nameLength + extraLength;
    const compressed = buffer.subarray(start, start + entry.compressedSize);
    files[entry.name] = entry.method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed, { maxOutputLength: entry.size });
  }
  return files;
}

export function pluginVersionFromFiles(files, rootName) {
  const raw = files[`${rootName}/plugin-version.json`];
  if (raw) {
    try {
      const parsed = JSON.parse(String(raw).replace(/^\uFEFF/, ''));
      if (parsed.pluginVersion) return String(parsed.pluginVersion);
    } catch {
      /* fall through */
    }
  }
  const xml = files[`${rootName}/ModInfo.xml`];
  const match = xml && String(xml).match(/<Version\s+value="([^"]+)"/i);
  if (!match) return '0.0.0';
  return String(match[1]).replace(/(\.0)+$/, '') || String(match[1]);
}

export function pluginSpecFromZip(id, zip, gameVersion = PROJECT_VERSIONS.serverGameVersion) {
  const meta = platformPluginMod(id);
  if (!meta) throw new Error(`Unknown platform plugin id: ${id}`);
  const files = unzipStoredFiles(zip);
  return {
    id,
    name: meta.name,
    root: meta.root,
    installSide: meta.side,
    zip,
    sha256: sha256Buffer(zip),
    version: pluginVersionFromFiles(files, meta.root),
    gameVersions: [gameVersion],
    containsDll: true,
    requiresRestart: true
  };
}

export function requestHeaders(env = process.env) {
  const headers = {
    'user-agent': 'HordepinCI/1.0 (+https://github.com/lyretain/7d2d-mod-platform)'
  };
  const skip = env.PLATFORM_CF_SKIP_TOKEN || env.CF_SKIP_TOKEN;
  if (skip) headers['x-hordepin-ci'] = skip;
  if (env.CF_ACCESS_CLIENT_ID) headers['cf-access-client-id'] = env.CF_ACCESS_CLIENT_ID;
  if (env.CF_ACCESS_CLIENT_SECRET) headers['cf-access-client-secret'] = env.CF_ACCESS_CLIENT_SECRET;
  return headers;
}

export function describeApiError(status, text) {
  const body = String(text || '');
  if (/just a moment|cf-mitigated|challenges\.cloudflare\.com/i.test(body)) {
    return `Cloudflare blocked this CI request (${status}). Set repository variable PLATFORM_ORIGIN_IP to the origin public IP so CI bypasses Cloudflare, or skip Bot Fight for /api/v1/* / header x-hordepin-ci.`;
  }
  return body.slice(0, 500) || `HTTP ${status}`;
}

export function parseOriginAddress(value) {
  const raw = String(value || '').trim();
  if (!raw) return { ip: '', port: '' };
  const bracket = raw.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (bracket) return { ip: bracket[1], port: bracket[2] || '' };
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(raw)) {
    const index = raw.lastIndexOf(':');
    return { ip: raw.slice(0, index), port: raw.slice(index + 1) };
  }
  return { ip: raw, port: '' };
}

export function resolvePublishTarget({
  baseUrl = 'https://mods.aic.la',
  originIp = '',
  originScheme = '',
  originPort = '',
  publicHost = '',
  insecure = false
} = {}) {
  const publicUrl = new URL(String(baseUrl || 'https://mods.aic.la').replace(/\/$/, '') + '/');
  const hostHeader = String(publicHost || publicUrl.host || publicUrl.hostname).trim() || publicUrl.hostname;
  const parsed = parseOriginAddress(originIp);
  if (!parsed.ip) {
    return {
      protocol: publicUrl.protocol,
      connectHost: publicUrl.hostname,
      port: Number(publicUrl.port || (publicUrl.protocol === 'https:' ? 443 : 80)),
      host: publicUrl.host,
      sni: publicUrl.hostname,
      insecure: false
    };
  }
  const port = String(originPort || parsed.port || '').trim();
  const scheme = String(originScheme || (port === '80' || port === '8080' ? 'http' : 'https')).replace(':', '').toLowerCase();
  const resolvedPort = Number(port || (scheme === 'http' ? 80 : 443));
  return {
    protocol: `${scheme}:`,
    connectHost: parsed.ip,
    port: resolvedPort,
    host: hostHeader,
    sni: hostHeader.split(':')[0],
    insecure: Boolean(insecure)
  };
}

const publishContext = new AsyncLocalStorage();

function currentPublish() {
  return publishContext.getStore() || {};
}

export function parseArgs(argv = process.argv.slice(2), env = process.env) {
  const options = {
    baseUrl: env.PLATFORM_BASE_URL || env.PUBLIC_BASE_URL || 'https://mods.aic.la',
    originIp: env.PLATFORM_ORIGIN_IP || '',
    originScheme: env.PLATFORM_ORIGIN_SCHEME || '',
    originPort: env.PLATFORM_ORIGIN_PORT || '',
    publicHost: env.PLATFORM_PUBLIC_HOST || '',
    insecure: env.PLATFORM_ORIGIN_INSECURE === 'true',
    token: env.PLATFORM_TOKEN || '',
    username: env.PLATFORM_USERNAME || '',
    password: env.PLATFORM_PASSWORD || '',
    packId: env.PLATFORM_PACK_ID || '',
    packName: env.PLATFORM_PACK_NAME || 'Hordepin Platform',
    gameVersion: env.PLATFORM_GAME_VERSION || PROJECT_VERSIONS.serverGameVersion,
    publishLauncher: env.PLATFORM_PUBLISH_LAUNCHER !== 'false',
    clientDir: path.join(ROOT, 'artifacts', 'plugins', 'ModPlatformClient'),
    serverDir: path.join(ROOT, 'artifacts', 'plugins', 'ModPlatformServer'),
    launcherZip: '',
    outputDir: path.join(ROOT, 'artifacts'),
    packOnly: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--pack-only') options.packOnly = true;
    else if (value === '--no-launcher') options.publishLauncher = false;
    else if (value.startsWith('--')) {
      const key = value.slice(2).replace(/-([a-z])/g, (_, char) => char.toUpperCase());
      options[key] = argv[++index];
    }
  }
  return options;
}

function sendRequest(target, { method, pathname, headers, body }) {
  const payload = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(body));
  const lib = target.protocol === 'https:' ? https : http;
  const reqHeaders = { host: target.host, ...headers };
  if (payload) reqHeaders['content-length'] = String(payload.length);
  const options = {
    protocol: target.protocol,
    hostname: target.connectHost,
    port: target.port,
    path: pathname,
    method,
    headers: reqHeaders
  };
  if (target.protocol === 'https:') {
    options.servername = target.sni;
    if (target.insecure) {
      options.rejectUnauthorized = false;
      options.checkServerIdentity = () => undefined;
    } else {
      options.checkServerIdentity = (_host, cert) => tls.checkServerIdentity(target.sni, cert);
    }
  }
  return new Promise((resolve, reject) => {
    const req = lib.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function api(baseUrl, token, pathname, { method = 'GET', headers = {}, body } = {}) {
  const options = currentPublish();
  const target = resolvePublishTarget({
    baseUrl,
    originIp: options.originIp || process.env.PLATFORM_ORIGIN_IP,
    originScheme: options.originScheme || process.env.PLATFORM_ORIGIN_SCHEME,
    originPort: options.originPort || process.env.PLATFORM_ORIGIN_PORT,
    publicHost: options.publicHost || process.env.PLATFORM_PUBLIC_HOST,
    insecure: options.insecure || process.env.PLATFORM_ORIGIN_INSECURE === 'true'
  });
  const response = await sendRequest(target, {
    method,
    pathname,
    headers: {
      ...requestHeaders(process.env),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body
  });
  const text = response.text;
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text }; }
  if (!response.ok) {
    const message = parsed?.error?.message || parsed?.error?.code || describeApiError(response.status, text);
    throw Object.assign(new Error(message), { status: response.status, body: parsed?.error ? parsed : { raw: String(text || '').slice(0, 200) } });
  }
  return parsed;
}

export async function login(baseUrl, { token, username, password }) {
  if (token) return token;
  if (!username || !password) return '';
  const result = await api(baseUrl, '', '/api/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  if (result.requiresTotp) throw new Error('CI account has TOTP enabled; use a bot account without 2FA or pass PLATFORM_TOKEN');
  return result.token;
}

export async function uploadArtifact(baseUrl, token, buffer, fileName) {
  const hash = sha256Buffer(buffer);
  if (buffer.length <= SMALL_UPLOAD_BYTES) {
    return api(baseUrl, token, `/api/v1/artifacts/${hash}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/zip', 'x-file-name': encodeURIComponent(fileName) },
      body: buffer
    });
  }
  const session = await api(baseUrl, token, `/api/v1/artifacts/${hash}/uploads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ size: buffer.length, chunkSize: DEFAULT_CHUNK_BYTES, fileName })
  });
  const chunkSize = session.chunkSize || DEFAULT_CHUNK_BYTES;
  const received = new Set(session.received || []);
  const chunks = Math.ceil(buffer.length / chunkSize) || 1;
  for (let index = 0; index < chunks; index += 1) {
    if (received.has(index)) continue;
    const slice = buffer.subarray(index * chunkSize, Math.min(buffer.length, (index + 1) * chunkSize));
    await api(baseUrl, token, `/api/v1/artifacts/${hash}/uploads/${session.uploadId}/${index}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream' },
      body: slice
    });
  }
  return api(baseUrl, token, `/api/v1/artifacts/${hash}/uploads/${session.uploadId}/complete`, { method: 'POST' });
}

export async function approveReview(baseUrl, token, sha256) {
  try {
    return await api(baseUrl, token, `/api/v1/reviews/${sha256}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'approved', licenseConfirmed: true, license: 'platform-first-party' })
    });
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

export async function registerMod(baseUrl, token, spec) {
  if (!platformPluginMod(spec.id)) throw new Error(`Refusing to register non-platform plugin id: ${spec.id}`);
  return api(baseUrl, token, '/api/v1/mods', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: spec.id,
      name: spec.name,
      version: spec.version,
      artifactSha: spec.sha256,
      gameVersions: spec.gameVersions,
      gameVersionRange: 'major',
      installRoots: [spec.root],
      installSide: spec.installSide,
      containsDll: true,
      requiresRestart: true,
      r18: false
    })
  });
}

export async function publishLauncher(baseUrl, token, { sha256, version, platform = 'win32', notes, fileName }) {
  const confirm = await api(baseUrl, token, '/api/v1/admin/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'launcher.publish' })
  });
  return api(baseUrl, token, '/api/v1/admin/launcher', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sha256,
      version,
      platform,
      notes,
      fileName,
      confirmToken: confirm.token
    })
  });
}

export async function upsertPlatformPack(baseUrl, token, { packId, packName, gameVersion, specs }) {
  if (!packId || !specs.length) return null;
  let existing = null;
  try {
    existing = await api(baseUrl, token, `/api/v1/packs/${encodeURIComponent(packId)}`);
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  const kept = (existing?.pack?.entries || []).filter((entry) => !platformPluginMod(entry.modId));
  const entries = kept.concat(specs.map((spec) => ({ modId: spec.id, version: spec.version, required: true })));
  const pack = await api(baseUrl, token, '/api/v1/packs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: packId,
      name: existing?.pack?.name || packName,
      gameVersion: existing?.pack?.gameVersion || gameVersion,
      entries
    })
  });
  const release = await api(baseUrl, token, `/api/v1/packs/${encodeURIComponent(pack.id)}/releases`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reason: `ci:${process.env.GITHUB_SHA || 'local'}` })
  });
  return { pack, release };
}

async function readLauncherZip({ outputDir, launcherZip }) {
  const file = launcherZip || path.join(outputDir, `ModPlatformLauncher-${LAUNCHER_VERSION}-win32.zip`);
  let zip;
  try {
    zip = await readFile(file);
  } catch (error) {
    if (!launcherZip && error.code === 'ENOENT') return null;
    throw error;
  }
  const entries = listZip(zip);
  validateLauncherEntries(entries);
  const metadata = unzipStoredFiles(zip, entries.filter(({ name }) => name === 'package.json' || name === 'launcher-version.json'));
  validateLauncherVersion(metadata['package.json'], metadata['launcher-version.json'], LAUNCHER_VERSION);
  return { zip, fileName: path.basename(file) };
}

export async function packArtifacts(options) {
  await mkdir(options.outputDir, { recursive: true });
  const result = { files: [], specs: [] };
  for (const id of Object.keys(PLATFORM_PLUGIN_MODS)) {
    const meta = PLATFORM_PLUGIN_MODS[id];
    const folder = id === 'mod-platform-client' ? options.clientDir : options.serverDir;
    try { await stat(folder); } catch { continue; }
    const zip = await zipPluginFolder(folder, meta.root);
    const spec = pluginSpecFromZip(id, zip, options.gameVersion);
    const file = path.join(options.outputDir, `${meta.root}-${spec.version}.zip`);
    await writeFile(file, zip);
    result.files.push({ id, file, sha256: spec.sha256, version: spec.version, size: zip.length });
    result.specs.push(spec);
  }
  return result;
}

export async function publishPlatform(options) {
  const packed = await packArtifacts(options);
  const launcherZip = options.publishLauncher ? await readLauncherZip(options) : null;
  if (options.packOnly) return { packed, published: false, skipped: 'pack-only' };
  return publishContext.run(options, async () => {
    const target = resolvePublishTarget(options);
    if (options.originIp) {
      console.log(`Publishing via origin ${target.connectHost}:${target.port} (${target.protocol}) Host: ${target.host}`);
    }
    const token = await login(options.baseUrl, options);
    if (!token) return { packed, published: false, skipped: 'no credentials' };
    const uploaded = [];
    for (const spec of packed.specs) {
      const fileName = `${spec.root}-${spec.version}.zip`;
      const artifact = await uploadArtifact(options.baseUrl, token, spec.zip, fileName);
      await approveReview(options.baseUrl, token, spec.sha256);
      const mod = await registerMod(options.baseUrl, token, spec);
      uploaded.push({ id: spec.id, version: spec.version, sha256: spec.sha256, size: spec.zip.length, artifact, mod });
    }
    let launcher = null;
    if (launcherZip) {
      const { zip, fileName } = launcherZip;
      const hash = sha256Buffer(zip);
      await uploadArtifact(options.baseUrl, token, zip, fileName);
      await approveReview(options.baseUrl, token, hash);
      launcher = await publishLauncher(options.baseUrl, token, {
        sha256: hash,
        version: LAUNCHER_VERSION,
        fileName,
        notes: process.env.GITHUB_SHA ? `github:${process.env.GITHUB_SHA}` : 'ci'
      });
    }
    const pack = await upsertPlatformPack(options.baseUrl, token, {
      packId: options.packId,
      packName: options.packName,
      gameVersion: options.gameVersion,
      specs: packed.specs
    });
    return { packed: { files: packed.files }, published: true, uploaded, launcher, pack };
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishPlatform(parseArgs());
  // Buffer.toJSON runs before a JSON replacer and would dump every DLL byte into CI logs.
  for (const spec of result.packed?.specs || []) delete spec.zip;
  console.log(JSON.stringify(result, null, 2));
}
