import { handshakeVersionsCompatible } from './game-version.js';
import { sha256 } from './util.js';

export const PROTOCOL_VERSION = 1;
export const PLUGIN_VERSION = '0.2.0';

export const PLATFORM_PLUGIN_MODS = {
  'mod-platform-client': { name: 'Mod Platform Client', root: 'ModPlatformClient', side: 'client' },
  'mod-platform-server': { name: 'Mod Platform Server', root: 'ModPlatformServer', side: 'server' }
};

export function platformPluginMod(id) {
  return PLATFORM_PLUGIN_MODS[String(id || '').trim().toLowerCase()] || null;
}

export function artifactApproved(snapshot, sha256, requireReview = false) {
  const hash = String(sha256 || '').toLowerCase();
  if (!hash) return false;
  if (snapshot?.bannedHashes?.[hash]) return false;
  if (!requireReview) return true;
  const review = snapshot?.reviews?.[hash];
  return review?.status === 'approved' && review.licenseConfirmed === true;
}

export function platformPluginDownloads(snapshot, { artifactUrl, requireReview = false } = {}) {
  const plugins = [];
  for (const [id, meta] of Object.entries(PLATFORM_PLUGIN_MODS)) {
    const versions = Object.values(snapshot?.mods?.[id]?.versions || {})
      .filter((item) => artifactApproved(snapshot, item.artifactSha, requireReview))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const latest = versions[0];
    if (!latest) continue;
    plugins.push({
      id,
      name: snapshot?.mods?.[id]?.name || meta.name,
      root: meta.root,
      installSide: meta.side,
      version: latest.version,
      sha256: latest.artifactSha,
      size: Number(latest.artifactSize) || 0,
      gameVersions: latest.gameVersions || [],
      url: typeof artifactUrl === 'function' ? artifactUrl(latest.artifactSha) : null,
      fileName: `${meta.root}-${latest.version}.zip`
    });
  }
  return plugins;
}

export const HANDSHAKE_REASON = {
  OK: 'OK',
  MISSING_PLUGIN: 'MISSING_PLUGIN',
  GAME_VERSION: 'GAME_VERSION',
  PACK_MISMATCH: 'PACK_MISMATCH',
  REVOKED: 'RELEASE_REVOKED',
  DISTRIBUTION_PAUSED: 'DISTRIBUTION_PAUSED',
  TIMEOUT: 'HANDSHAKE_TIMEOUT',
  SYNCING: 'PACK_SYNCING',
  INVALID_HELLO: 'INVALID_HELLO'
};

export function normalizeInstallSide(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'server' || raw === 'client') return raw;
  return 'both';
}

export function modAppliesToSide(mod, side) {
  if (!side) return true;
  const wanted = normalizeInstallSide(side);
  if (wanted === 'both') return true;
  return normalizeInstallSide(mod?.installSide) === 'both' || normalizeInstallSide(mod?.installSide) === wanted;
}

export function modsForInstallSide(mods, side) {
  return (mods || []).filter((mod) => modAppliesToSide(mod, side));
}

// Keep small v1 lists readable. Hash the entire canonical list before relaying
// it when it would exceed the old 4096-character field (64 distinct hashes).
function fingerprintFromHashes(hashes) {
  const unique = new Set(hashes.map((hash) => String(hash).trim().toLowerCase()).filter(Boolean));
  const list = [...unique].sort().join(',');
  return list.length <= 4096 ? list : `sha256:${sha256(list)}`;
}

export function normalizeArtifactFingerprint(value) {
  if (typeof value !== 'string') return null;
  if (value === '') return '';
  const hashes = value.split(',');
  if (hashes.some((hash) => !hash.trim())) return null;
  // An already compact fingerprint is a single token and stays unchanged.
  return fingerprintFromHashes(hashes);
}

export function artifactFingerprint(mods = []) {
  const hashes = [];
  for (const mod of mods) {
    if (normalizeInstallSide(mod?.installSide) !== 'both') continue;
    if (mod?.sha256) hashes.push(mod.sha256);
    for (const overlay of mod?.overlays || []) {
      if (overlay?.sha256) hashes.push(overlay.sha256);
    }
  }
  return fingerprintFromHashes(hashes);
}

export function activeRelease(snapshot, pack) {
  if (!pack?.latestReleaseId) return null;
  const release = snapshot.releases[pack.latestReleaseId];
  if (!release || release.revokedAt) return null;
  return release;
}

export function handshakePolicy(snapshot, pack, signing, { launcherUrl, publicBaseUrl } = {}) {
  const paused = Boolean(snapshot.settings?.distributionPaused);
  const release = activeRelease(snapshot, pack);
  const manifest = release?.manifest || null;
  return {
    protocolVersion: PROTOCOL_VERSION,
    pluginRequired: true,
    distributionPaused: paused,
    launcherUrl: launcherUrl || publicBaseUrl || null,
    packId: pack?.id || null,
    packVersion: manifest?.packVersion || null,
    gameVersion: manifest?.gameVersion || pack?.gameVersion || null,
    keyId: manifest?.signing?.keyId || signing?.keyId || null,
    artifactFingerprint: Array.isArray(manifest?.mods) ? artifactFingerprint(manifest.mods) : null,
    releaseId: release?.id || null
  };
}

export function evaluateHello(hello, policy) {
  if (!policy) return { ok: false, reason: HANDSHAKE_REASON.REVOKED };
  if (policy.distributionPaused) return { ok: false, reason: HANDSHAKE_REASON.DISTRIBUTION_PAUSED };
  if (!hello || hello.protocolVersion !== PROTOCOL_VERSION) return { ok: false, reason: HANDSHAKE_REASON.INVALID_HELLO };
  const expected = normalizeArtifactFingerprint(policy.artifactFingerprint);
  if (!policy.packId || !(policy.packVersion > 0) || expected === null) return { ok: false, reason: HANDSHAKE_REASON.REVOKED };
  if (hello.gameVersion && policy.gameVersion && !handshakeVersionsCompatible(hello.gameVersion, policy.gameVersion)) return { ok: false, reason: HANDSHAKE_REASON.GAME_VERSION };
  if (hello.packId !== policy.packId || Number(hello.packVersion) !== Number(policy.packVersion)) return { ok: false, reason: HANDSHAKE_REASON.PACK_MISMATCH };
  if (hello.keyId && policy.keyId && hello.keyId !== policy.keyId) return { ok: false, reason: HANDSHAKE_REASON.PACK_MISMATCH };
  if (normalizeArtifactFingerprint(hello.artifactFingerprint) !== expected) return { ok: false, reason: HANDSHAKE_REASON.PACK_MISMATCH };
  return { ok: true, reason: HANDSHAKE_REASON.OK };
}

export function recordAudit(draft, { actor, action, target, reason, details }) {
  draft.audit = Array.isArray(draft.audit) ? draft.audit : [];
  draft.audit.push({
    id: `aud_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    actor: actor || 'unknown',
    action,
    target: target || null,
    reason: reason || null,
    details: details || null
  });
}

function sameOverlays(before, after) {
  // Extraction order matters when multiple archives write to the same path.
  if (!before?.length) return !after?.length;
  return before.length === after?.length && before.every((overlay, index) => {
    const next = after[index];
    return overlay.id === next.id && overlay.path === next.path && overlay.sha256 === next.sha256;
  });
}

export function releaseDiff(previousManifest, nextManifest) {
  const before = new Map((previousManifest?.mods || []).map((mod) => [mod.id, mod]));
  const after = new Map((nextManifest?.mods || []).map((mod) => [mod.id, mod]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [id, mod] of after) {
    const prior = before.get(id);
    if (!prior) added.push(`${id}@${mod.version}`);
    else if (prior.sha256 !== mod.sha256 || prior.version !== mod.version || !sameOverlays(prior.overlays, mod.overlays)) {
      changed.push(`${id}@${prior.version}->${mod.version}`);
    }
  }
  for (const [id, mod] of before) if (!after.has(id)) removed.push(`${id}@${mod.version}`);
  return { added, removed, changed };
}
