import { lstat, mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { syncPack, planFromManifest } from '../../updater/src/installer.js';
import { verifyManifest } from '../../updater/src/verify.js';

async function atomicJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2));
  await rename(temporary, file);
}

export async function loadLastGood(config) {
  // An address alone cannot establish which pack is expected while offline.
  if (config.allowStartOnSyncFailure !== true || config.allowLastGood === false || !config.packId) return null;
  const dir = path.join(config.modsDir, '.modplatform');
  const read = async (file) => JSON.parse(await readFile(path.join(dir, file), 'utf8'));
  try {
    for (const name of ['transaction.json', 'plugin-transaction.json', 'plugin-pending.json']) {
      const journal = await lstat(path.join(dir, name)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (journal) return null;
    }
    const manifest = await read('last-good-manifest.json');
    const state = await read('state.json');
    if (manifest.packId !== config.packId || state.packId !== manifest.packId ||
        !Number.isSafeInteger(manifest.packVersion) || manifest.packVersion < 1 ||
        state.packVersion !== manifest.packVersion || (config.packVersion != null && config.packVersion !== state.packVersion) ||
        manifest.gameVersion !== config.gameVersion || state.gameVersion !== manifest.gameVersion ||
        state.keyId !== manifest.signing?.keyId || !Array.isArray(manifest.mods) || !state.managedRoots) return null;
    const trust = config.publicKey ? { publicKey: config.publicKey } : await read('trusted-key.json');
    if (!verifyManifest(manifest, trust.publicKey, trust)) return null;
    const plan = planFromManifest(manifest, state, 'server');
    for (const item of plan.items) {
      if (item.action !== 'unchanged' || !(await lstat(path.join(config.modsDir, item.root))).isDirectory()) return null;
    }
    return state;
  } catch {
    // Missing or unreadable local evidence must never turn into permission to start.
    return null;
  }
}

async function report(config, status, signal) {
  if (!config.serverId || !config.serverToken) return;
  try {
    await fetch(`${config.baseUrl.replace(/\/$/, '')}/api/v1/servers/${encodeURIComponent(config.serverId)}/sync-status`, {
      method: 'POST',
      headers: { authorization: `Bearer ${config.serverToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(status),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000)
    });
  } catch (error) {
    console.error(`Unable to report sync status: ${error.message}`);
  }
}

export async function syncDedicatedServer(config, signal) {
  const modsDir = config.modsDir;
  const legacy = await lstat(path.join(modsDir, 'ModPlatformServer', '.modplatform')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (legacy) throw Object.assign(new Error('Start the server plugin once without Guardian pre-sync to migrate legacy state.'), { code: 'LEGACY_STATE' });
  const controlDir = path.join(modsDir, '.modplatform');
  const lastGoodFile = path.join(controlDir, 'last-good-manifest.json');
  const breakerFile = path.join(controlDir, 'restart-breaker.json');
  const breaker = JSON.parse(await readFile(breakerFile, 'utf8').catch(() => '{"failures":0}'));
  const failures = Date.now() - Date.parse(breaker.lastFailureAt) < 30 * 60 * 1000 ? breaker.failures : 0;
  if (failures >= (config.maxRestartFailures || 3)) {
    throw new Error('Server sync circuit breaker is open after repeated failures');
  }
  await report(config, { stage: 'sync_start', ok: true, packId: config.packId }, signal);
  signal?.throwIfAborted();
  try {
    let packId = config.packId;
    if (!packId && config.serverAddress) {
      const resolved = await fetch(`${config.baseUrl.replace(/\/$/, '')}/api/v1/public/servers/resolve?address=${encodeURIComponent(config.serverAddress)}`, { signal });
      if (!resolved.ok) throw new Error(`Unable to resolve server pack (${resolved.status})`);
      packId = (await resolved.json()).packId;
    }
    if (!packId) throw new Error('Server sync requires a packId or resolvable serverAddress');
    let plan;
    const result = await syncPack({
      baseUrl: config.baseUrl, packId, modsDir, explicitPublicKey: config.publicKey, force: Boolean(config.force), side: 'server',
      signal: signal && AbortSignal.any([signal, AbortSignal.timeout(30 * 60_000)]),
      onProgress(event) { if (event.phase === 'plan') plan = event.plan; }
    });
    await atomicJson(lastGoodFile, result.manifest);
    await atomicJson(breakerFile, { failures: 0, lastSuccessAt: new Date().toISOString() });
    await report(config, { stage: 'sync_ok', ok: true, packId: result.state.packId, packVersion: result.state.packVersion, requiresRestart: result.state.requiresRestart }, signal);
    return { ...result, plan };
  } catch (error) {
    if (signal?.aborted) throw error;
    await atomicJson(breakerFile, { failures: failures + 1, lastFailureAt: new Date().toISOString(), message: error.message });
    await report(config, { stage: 'sync_failed', ok: false, packId: config.packId, message: error.message }, signal);
    throw error;
  }
}
