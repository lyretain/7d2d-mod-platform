import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { extractZipFile } from './zip.js';
import { changedSlots, manifestArtifacts, overlayKey, remapOverlayEntry } from './overlay.js';
import { verifyManifest } from './verify.js';
import { modsForInstallSide, normalizeInstallSide, PLATFORM_PLUGIN_MODS } from '../../api/src/protocol.js';

const pluginRoots = new Map(Object.entries(PLATFORM_PLUGIN_MODS).map(([id, plugin]) =>
  [plugin.root.toLowerCase(), { ...plugin, id }]));

// Keep machine-specific configuration outside the contents of a released ZIP.
async function preservePluginConfig(plugin, backup, staged) {
  const files = plugin.side === 'server' ? ['server.config.json', 'current-assignment.json'] : ['client.config.json'];
  for (const file of files) {
    const source = path.join(backup, file);
    const info = await fileInfo(source);
    if (!info) continue;
    if (!info.isFile()) throw new Error(`Unexpected plugin configuration type: ${file}`);
    await copyFile(source, path.join(staged, file));
  }
}

async function fileInfo(file) {
  try { return await lstat(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function exists(file) {
  return Boolean(await fileInfo(file));
}

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

async function atomicJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2), { flag: 'wx', flush: true });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

function controlDirFor(modsDir, profile) {
  const resolved = path.resolve(modsDir);
  if (!profile) return path.join(resolved, '.modplatform');
  const safe = String(profile).replace(/[^a-zA-Z0-9._-]/g, '_');
  return path.join(resolved, '.modplatform', 'profiles', safe);
}

function throttle(bytesPerSecond) {
  if (!bytesPerSecond) return new Transform({ transform(chunk, _encoding, callback) { callback(null, chunk); } });
  let windowStart = Date.now();
  let windowBytes = 0;
  return new Transform({
    async transform(chunk, _encoding, callback) {
      windowBytes += chunk.length;
      const elapsed = Date.now() - windowStart;
      if (elapsed < 1000 && windowBytes > bytesPerSecond) {
        await new Promise((resolve) => setTimeout(resolve, 1000 - elapsed));
        windowStart = Date.now();
        windowBytes = 0;
      } else if (elapsed >= 1000) {
        windowStart = Date.now();
        windowBytes = chunk.length;
      }
      callback(null, chunk);
    }
  });
}

async function mapLimit(items, limit, worker) {
  const results = [];
  let index = 0;
  async function run() {
    while (index < items.length) {
      const current = index;
      index += 1;
      results[current] = await worker(items[current], current);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, run));
  return results;
}

async function assertDiskSpace(dir, needed) {
  try {
    await mkdir(dir, { recursive: true });
    const info = await statfs(dir);
    if (info.bavail * info.bsize < needed + 64 * 1024 * 1024) throw new Error('Insufficient disk space for this ModPack');
  } catch (error) {
    if (error.message.startsWith('Insufficient')) throw error;
  }
}

function safeName(name) {
  return typeof name === 'string' && /^[^\\/:*?"<>|.\0][^\\/:*?"<>|\0]{0,127}$/.test(name) && !/[. ]$/.test(name);
}

function transactionPaths(controlDir, modsDir, id, item) {
  if (!safeName(item.root) || (item.slot !== undefined && !safeName(item.slot))) throw new Error('Invalid transaction path');
  const relative = path.join(item.root, item.slot || '');
  return {
    target: path.join(modsDir, relative),
    backup: path.join(controlDir, 'backups', id, relative),
    staged: item.install ? path.join(controlDir, `stage-${id}`, relative) : null
  };
}

async function rollback(controlDir, modsDir, txn) {
  const failures = [];
  for (const item of [...txn.items].reverse()) {
    const { target, backup, staged } = transactionPaths(controlDir, modsDir, txn.id, item);
    try {
      // A missing backup normally means the old target never moved, or was already restored.
      if (item.hadTarget && !await exists(backup)) {
        if (!await exists(target)) throw new Error(`Missing target and backup: ${target}`);
        continue;
      }
      if (await exists(target)) {
        // rename consumes the staged directory. Never infer execution from intent.
        if (staged && !await exists(staged)) await rename(target, staged);
        else if (item.hadTarget) throw new Error(`Cannot restore backup over unexpected directory: ${target}`);
      }
      if (item.hadTarget) await rename(backup, target);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, failures.map((error) => error.message).join('; '));
}

async function recoverLegacy(controlDir, modsDir, txn, state) {
  // Old journals stored absolute paths and intent only. Preserve displaced
  // directories in backups: there is no staging evidence for a fresh install.
  const backups = path.join(controlDir, 'backups');
  const displaced = path.join(backups, `recovered-${randomUUID()}`);
  for (const { target, backup } of txn.items) {
    if (!safeName(path.basename(target)) || path.dirname(target) !== modsDir ||
        path.dirname(path.dirname(backup)) !== backups || path.basename(backup) !== path.basename(target)) {
      throw new Error('Invalid legacy transaction path');
    }
  }
  // The previous updater could crash after publishing state but before marking
  // the journal committed. There is no old state snapshot in that format.
  if (Date.parse(state?.updatedAt) >= Date.parse(txn.startedAt)) {
    let published = true;
    for (const { target, backup, installed, hadTarget } of txn.items) {
      if (Boolean(state.managedRoots?.[path.basename(target)]) !== installed ||
          await exists(target) !== installed || (hadTarget && !await exists(backup))) {
        published = false;
        break;
      }
    }
    if (published) return;
  }
  for (const { target, backup, installed, hadTarget } of [...txn.items].reverse()) {
    if (hadTarget && !await exists(backup)) continue;
    if (installed && await exists(target)) {
      await mkdir(displaced, { recursive: true });
      await rename(target, path.join(displaced, path.basename(target)));
    }
    if (hadTarget) await rename(backup, target);
  }
}

async function recoverTransaction(controlDir, modsDir) {
  const txnFile = path.join(controlDir, 'transaction.json');
  const txn = await readJson(txnFile, null);
  if (!txn) return;
  const state = await readJson(path.join(controlDir, 'state.json'), null);
  if (txn.schemaVersion === 2) {
    if (!/^[a-f0-9-]{36}$/.test(txn.id)) throw new Error('Invalid transaction id');
    if (state?.transactionId !== txn.id) await rollback(controlDir, modsDir, txn);
  } else if (!txn.committed) {
    await recoverLegacy(controlDir, modsDir, txn, state);
  }
  // Keep both journal and staging evidence if any recovery step fails.
  await rm(txnFile, { force: true });
  if (txn.schemaVersion === 2) await rm(path.join(controlDir, `stage-${txn.id}`), { recursive: true, force: true });
}

async function pruneDir(dir, { keep = new Set(), maxAgeMs = 14 * 86400_000 } = {}) {
  try {
    const names = await readdir(dir);
    const cutoff = Date.now() - maxAgeMs;
    for (const name of names) {
      if (keep.has(name)) continue;
      const full = path.join(dir, name);
      const info = await stat(full).catch(() => null);
      if (!info) continue;
      if (info.mtimeMs < cutoff || !keep.size) {
        if (!keep.size && info.mtimeMs >= cutoff) continue;
        await rm(full, { recursive: true, force: true });
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function download(url, target, expectedSha, expectedSize, { signal, onProgress, resume = true, bandwidth } = {}) {
  const partial = `${target}.partial`;
  const info = await fileInfo(partial);
  let existing = resume && info?.isFile() ? info.size : 0;
  if (info && (!existing || (expectedSize && existing >= expectedSize))) {
    if (existing && await cacheMatches(partial, { sha256: expectedSha, size: expectedSize })) {
      await rename(partial, target);
      return;
    }
    await rm(partial, { force: true });
    existing = 0;
  }
  const headers = {};
  if (existing > 0) headers.Range = `bytes=${existing}-`;
  const response = await fetch(url, { redirect: 'follow', headers, signal: signal || AbortSignal.timeout(30 * 60 * 1000) });
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}): ${url}`);
  if (existing && response.status !== 206) {
    existing = 0;
    await rm(partial, { force: true });
  }
  const advertised = Number(response.headers.get('content-length') || 0);
  const total = expectedSize || (existing + advertised) || advertised;
  if (expectedSize && response.status !== 206 && advertised && advertised !== expectedSize) throw new Error(`Download size differs from manifest: ${url}`);
  const hash = createHash('sha256');
  if (existing) {
    for await (const chunk of createReadStream(partial)) hash.update(chunk);
  }
  let size = existing;
  const started = Date.now();
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      hash.update(chunk);
      if (onProgress) onProgress({ phase: 'download', url, bytes: size, total, elapsedMs: Date.now() - started });
      callback(null, chunk);
    }
  });
  await mkdir(path.dirname(target), { recursive: true });
  await pipeline(Readable.fromWeb(response.body), throttle(bandwidth), meter, createWriteStream(partial, { flags: existing ? 'a' : 'wx' }));
  const actual = hash.digest('hex');
  if (actual !== expectedSha || (expectedSize && size !== expectedSize)) {
    await rm(partial, { force: true });
    throw new Error(`Downloaded artifact failed integrity validation: ${expectedSha}`);
  }
  await rename(partial, target);
}

export async function trustPublicKey(baseUrl, controlDir, explicitKey) {
  if (explicitKey) return { publicKey: explicitKey, keys: [{ publicKey: explicitKey }] };
  const trustFile = path.join(controlDir, 'trusted-key.json');
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/api/v1/public-key`);
  if (!response.ok) throw new Error('Unable to retrieve platform public key');
  const remote = await response.json();
  const remoteKeys = remote.keys?.length ? remote.keys : [{ keyId: remote.keyId, publicKey: remote.publicKey, algorithm: remote.algorithm }];
  const trusted = await readJson(trustFile, null);
  if (trusted) {
    const known = new Set((trusted.keys || [{ keyId: trusted.keyId }]).map((item) => item.keyId).filter(Boolean));
    if (known.size && !known.has(remote.keyId) && !remoteKeys.some((item) => known.has(item.keyId))) {
      throw new Error('Platform signing key changed. Explicit administrator approval is required.');
    }
  }
  await atomicJson(trustFile, { ...remote, keys: remoteKeys, trustedAt: trusted?.trustedAt || new Date().toISOString(), trustModel: 'TOFU' });
  return { publicKey: remote.publicKey, keys: remoteKeys };
}

export async function loadVerifiedManifest({ baseUrl, packId, modsDir, explicitPublicKey, profile, signal }) {
  const resolvedMods = path.resolve(modsDir);
  const controlDir = controlDirFor(resolvedMods, profile);
  // Only the game plugin knows how to recover its own swap journal. Do not
  // create a second state directory next to an unmigrated server installation.
  if (await exists(path.join(resolvedMods, 'ModPlatformServer', '.modplatform'))) {
    throw new Error('Legacy server state found. Run the server plugin migration before external sync.');
  }
  if (await exists(path.join(resolvedMods, '.modplatform', 'plugin-transaction.json'))) {
    throw new Error('An unfinished plugin transaction requires recovery by the game plugin before external sync.');
  }
  await mkdir(controlDir, { recursive: true });
  await recoverTransaction(controlDir, resolvedMods);
  const trusted = await trustPublicKey(baseUrl, controlDir, explicitPublicKey);
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/api/v1/public/packs/${encodeURIComponent(packId)}/latest`, { signal: signal || AbortSignal.timeout(30_000) });
  if (response.status === 503) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message || 'Mod distribution is paused'), { code: body.error?.code || 'DISTRIBUTION_PAUSED' });
  }
  if (!response.ok) throw new Error(`Manifest request failed (${response.status})`);
  const manifest = await response.json();
  if (manifest.packId !== packId || !verifyManifest(manifest, trusted.publicKey, { keys: trusted.keys })) throw new Error('Manifest signature verification failed');
  return { manifest, publicKey: trusted.publicKey, keys: trusted.keys, controlDir, resolvedMods };
}

function rootMatches(current, mod) {
  return current?.sha256 === mod.sha256 && overlayKey(current?.overlays) === overlayKey(mod.overlays);
}

export function planFromManifest(manifest, state = { managedRoots: {} }, side) {
  const desired = new Map();
  const items = [];
  const mods = modsForInstallSide(manifest.mods, side);
  for (const mod of mods) {
    const overlaySize = (mod.overlays || []).reduce((sum, item) => sum + (item.size || 0), 0);
    for (const root of mod.installRoots || []) {
      const current = Object.hasOwn(state.managedRoots || {}, root) ? state.managedRoots[root] : null;
      const action = !current ? 'install' : rootMatches(current, mod) ? 'unchanged' : 'update';
      desired.set(root, mod);
      items.push({
        action,
        root,
        modId: mod.id,
        version: mod.version,
        sha256: mod.sha256,
        size: current?.sha256 === mod.sha256 ? overlaySize : (mod.size || 0) + overlaySize,
        containsDll: Boolean(mod.containsDll),
        requiresRestart: Boolean(mod.requiresRestart),
        overlays: mod.overlays || []
      });
    }
  }
  for (const root of Object.keys(state.managedRoots || {})) {
    if (!desired.has(root) && !pluginRoots.has(root.toLowerCase())) items.push({ ...state.managedRoots[root], action: 'remove', root });
  }
  const bytes = items.filter((item) => item.action === 'install' || item.action === 'update').reduce((sum, item) => sum + (item.size || 0), 0);
  return {
    packId: manifest.packId,
    packVersion: manifest.packVersion,
    gameVersion: manifest.gameVersion,
    requiresRestart: mods.some((mod) => mod.requiresRestart),
    containsDll: mods.some((mod) => mod.containsDll),
    downloadBytes: bytes,
    items
  };
}

async function cacheMatches(file, item) {
  const info = await fileInfo(file);
  if (!info?.isFile() || (item.size && info.size !== item.size)) return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex') === item.sha256;
}

async function preparePack(options) {
  const { manifest, controlDir, resolvedMods } = await loadVerifiedManifest(options);
  const cacheDir = path.join(controlDir, 'cache');
  const state = await readJson(path.join(controlDir, 'state.json'), { schemaVersion: 1, managedRoots: {} });
  const current = new Map(Object.entries(state.managedRoots || {}));
  const mods = modsForInstallSide(manifest.mods, options.side);
  const desired = new Map();
  const rootNames = new Map();
  for (const root of [...current.keys(), ...mods.flatMap((mod) => mod.installRoots || [])]) {
    if (!safeName(root)) throw new Error(`Unsafe install root '${root}'`);
    const key = process.platform === 'win32' ? root.toLowerCase() : root;
    if (rootNames.has(key) && rootNames.get(key) !== root) throw new Error(`Conflicting install root names: ${rootNames.get(key)}, ${root}`);
    rootNames.set(key, root);
  }
  const work = new Map();
  const needed = new Map();
  for (const mod of mods) {
    if (!/^[a-f0-9]{64}$/.test(mod.sha256) || !Array.isArray(mod.installRoots) || !mod.installRoots.length) throw new Error(`Manifest contains an invalid artifact entry: ${mod.id}`);
    for (const overlay of mod.overlays || []) {
      if (!/^[a-f0-9]{64}$/.test(overlay.sha256) || !safeName(overlay.path)) throw new Error(`Manifest contains an invalid content overlay: ${mod.id}`);
    }
    const owner = {
      modId: mod.id, version: mod.version, sha256: mod.sha256, installSide: normalizeInstallSide(mod.installSide),
      overlays: (mod.overlays || []).map(({ id, path, sha256 }) => ({ id, path, sha256 }))
    };
    for (const root of mod.installRoots) {
      const plugin = pluginRoots.get(root.toLowerCase());
      if (plugin && (plugin.id !== mod.id || plugin.root !== root)) throw new Error(`Reserved plugin root: ${root}`);
      if (desired.has(root)) throw new Error(`Multiple artifacts own the same install root: ${root}`);
      desired.set(root, owner);
      const info = await fileInfo(path.join(resolvedMods, root));
      if (!info) current.delete(root);
      else if (!info.isDirectory()) throw new Error(`Install root is not a directory: ${root}`);
      const prior = current.get(root);
      if (rootMatches(prior, mod)) continue;
      const full = prior?.sha256 !== mod.sha256;
      const slots = changedSlots(full ? [] : prior.overlays, mod.overlays);
      work.set(root, { mod, full, slots, hadTarget: Boolean(info) });
      // Removing the last overlay restores any original files from the framework.
      if (full || slots.some((slot) => !slot.after.length)) needed.set(mod.sha256, mod);
      for (const slot of slots) {
        if (!safeName(slot.path)) throw new Error(`Invalid previous overlay path: ${slot.path}`);
        for (const item of slot.after) needed.set(item.sha256, item);
      }
    }
  }
  const plan = planFromManifest({ ...manifest, mods }, { managedRoots: Object.fromEntries(current) });
  const downloads = [];
  plan.downloadBytes = 0;
  for (const item of needed.values()) {
    const file = path.join(cacheDir, `${item.sha256}.zip`);
    if (await cacheMatches(file, item)) continue;
    const complete = await cacheMatches(`${file}.partial`, item);
    if (!complete) plan.downloadBytes += item.size || 0;
    downloads.push({ file, item, complete });
  }
  return { manifest, controlDir, resolvedMods, cacheDir, state, mods, desired, work, downloads, plan };
}

export async function planPack(options) {
  const { manifest, plan } = await preparePack(options);
  return { manifest, plan };
}

async function stageRoot(cacheDir, stageDir, root, { mod, full, slots }) {
  const stagedRoot = path.join(stageDir, root);
  const restore = new Set(slots.filter((slot) => !slot.after.length).map((slot) => slot.path));
  if (full || restore.size) {
    await extractZipFile(path.join(cacheDir, `${mod.sha256}.zip`), stageDir, {
      mapName(name) {
        const [entryRoot, slot] = name.split('/');
        return entryRoot === root && (full || restore.has(slot)) ? name : null;
      }
    });
    if (full && !(await fileInfo(stagedRoot))?.isDirectory()) throw new Error(`Staged install root is missing: ${root}`);
  }
  for (const slot of slots) {
    const dest = path.join(stagedRoot, slot.path);
    if (full) await rm(dest, { recursive: true, force: true });
    for (const overlay of slot.after) {
      await extractZipFile(path.join(cacheDir, `${overlay.sha256}.zip`), dest, {
        overwrite: true,
        mapName: (name) => remapOverlayEntry(name, overlay.path, mod.installRoots)
      });
    }
  }
}

export async function syncPack(options = {}) {
  const { profile, force = false, onProgress, signal, concurrency = 2, bandwidth, cacheDays = 14 } = options;
  const { manifest, controlDir, resolvedMods, cacheDir, state, mods, desired, work, downloads, plan } = await preparePack(options);
  const txn = { schemaVersion: 2, id: randomUUID(), items: [] };
  const stageDir = path.join(controlDir, `stage-${txn.id}`);
  const backupDir = path.join(controlDir, 'backups', txn.id);
  const txnFile = path.join(controlDir, 'transaction.json');
  onProgress?.({ phase: 'plan', plan });
  for (const [root, { hadTarget }] of work) {
    if (hadTarget && !Object.hasOwn(state.managedRoots || {}, root) && !force) throw new Error(`Refusing to replace unmanaged Mod directory: ${root}`);
  }
  await assertDiskSpace(controlDir, plan.downloadBytes + plan.items.reduce((sum, item) => sum + (work.has(item.root) ? item.size : 0), 0));
  await mapLimit(downloads, concurrency, async ({ file, item, complete }) => {
    await rm(file, { force: true });
    if (complete) return rename(`${file}.partial`, file);
    await download(item.url, file, item.sha256, item.size, { signal, onProgress, bandwidth });
  });

  let journaled = false;
  try {
    for (const [root, change] of work) {
      await stageRoot(cacheDir, stageDir, root, change);
      if (change.full) {
        txn.items.push({ root, hadTarget: change.hadTarget, install: true });
      } else {
        for (const { path: slot } of change.slots) {
          const hadTarget = await exists(path.join(resolvedMods, root, slot));
          const install = await exists(path.join(stageDir, root, slot));
          if (hadTarget || install) txn.items.push({ root, slot, hadTarget, install });
        }
      }
    }
    for (const root of Object.keys(state.managedRoots || {})) {
      if (desired.has(root) || pluginRoots.has(root.toLowerCase())) continue;
      if (await exists(path.join(resolvedMods, root))) txn.items.push({ root, hadTarget: true, install: false });
    }
    await mkdir(backupDir, { recursive: true });
    await atomicJson(txnFile, txn);
    journaled = true;
    for (const item of txn.items) {
      const { target, backup, staged } = transactionPaths(controlDir, resolvedMods, txn.id, item);
      if (item.hadTarget) {
        await mkdir(path.dirname(backup), { recursive: true });
        await rename(target, backup);
        const plugin = pluginRoots.get(item.root.toLowerCase());
        if (plugin && staged && !item.slot) await preservePluginConfig(plugin, backup, staged);
      } else if (await exists(target)) throw new Error(`Install target appeared during sync: ${target}`);
      if (staged) await rename(staged, target);
    }
    state.packId = manifest.packId;
    state.packVersion = manifest.packVersion;
    state.gameVersion = manifest.gameVersion;
    state.profile = profile || null;
    state.keyId = manifest.signing?.keyId || null;
    state.managedRoots = Object.fromEntries(desired);
    state.installedArtifacts = Object.fromEntries(desired);
    state.updatedAt = new Date().toISOString();
    state.requiresRestart = mods.some((mod) => mod.requiresRestart);
    // Publishing state is the only commit point; until then old state is intact.
    state.transactionId = txn.id;
    await atomicJson(path.join(controlDir, 'state.json'), state);
  } catch (error) {
    try {
      if (journaled) await recoverTransaction(controlDir, resolvedMods);
      else await rm(stageDir, { recursive: true, force: true });
    } catch (recoveryError) {
      throw new AggregateError([error, recoveryError], `${error.message}; recovery failed: ${recoveryError.message}`);
    }
    throw error;
  }

  // Cleanup must never roll back an already published installation.
  try {
    await rm(txnFile, { force: true });
    await rm(stageDir, { recursive: true, force: true });
    await pruneDir(cacheDir, {
      keep: new Set(mods.flatMap((mod) => manifestArtifacts(mod).map((item) => `${item.sha256}.zip`))),
      maxAgeMs: cacheDays * 86400_000
    });
    await pruneDir(path.join(controlDir, 'backups'), { keep: new Set([txn.id]), maxAgeMs: cacheDays * 86400_000 });
  } catch (error) {
    process.emitWarning(`ModPack installed, cleanup failed: ${error.message}`);
  }
  return { manifest, state, backupDir };
}
