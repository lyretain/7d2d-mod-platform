function failureCount(item) {
  // Only legacy count-only records used count to mean failures.
  return item.failCount ?? (item.successCount == null ? item.count ?? 0 : 0);
}

export function classifyFingerprint(item) {
  if (item.dismissed) return 'unknown';
  const success = item.successCount ?? 0;
  const fail = failureCount(item);
  const total = success + fail;
  const rate = total ? fail / total : 0;
  if (total >= 8 && rate >= 0.7) return 'confirmed';
  if (total >= 4 && rate >= 0.4) return 'suspected';
  return 'unknown';
}

const crashStages = new Set(['unhandled_exception', 'unobserved_task', 'crash']);
const successStages = new Set(['successful_session', 'plugin_initialized', 'pack_sync_ok', 'pack_sync_current']);

export function normalizeFingerprints(fingerprints) {
  for (const item of Object.values(fingerprints)) {
    item.failCount = failureCount(item);
    item.successCount ??= 0;
    item.gameVersions ??= {};
    item.packs ??= {};
    item.mods ??= {};
    item.conclusion = classifyFingerprint(item);
  }
}

export function diagnosticOutcome(event) {
  if (event?.exceptionType === 'Success' || successStages.has(event?.stage)) return 'success';
  if (crashStages.has(event?.stage)) return 'crash';
  return 'other';
}

export function ingestDiagnostic(draft, event) {
  draft.diagnostics.push(event);
  if (draft.diagnostics.length > 10_000) draft.diagnostics.splice(0, draft.diagnostics.length - 10_000);
  const fingerprint = draft.fingerprints[event.fingerprint] || {
    fingerprint: event.fingerprint,
    count: 0,
    successCount: 0,
    failCount: 0,
    firstSeenAt: event.receivedAt,
    lastSeenAt: event.receivedAt,
    gameVersions: {},
    packs: {},
    mods: {},
    sampleEventId: event.id,
    conclusion: 'unknown',
    dismissed: false
  };
  const outcome = diagnosticOutcome(event);
  fingerprint.count += 1;
  if (outcome === 'success') fingerprint.successCount += 1;
  else if (outcome === 'crash') fingerprint.failCount += 1;
  fingerprint.lastSeenAt = event.receivedAt;
  fingerprint.gameVersions[event.gameVersion] = (fingerprint.gameVersions[event.gameVersion] || 0) + 1;
  if (event.packId) fingerprint.packs[event.packId] = (fingerprint.packs[event.packId] || 0) + 1;
  for (const mod of event.mods || []) {
    const key = `${mod.id}@${mod.version}`;
    fingerprint.mods[key] = (fingerprint.mods[key] || 0) + 1;
  }
  fingerprint.conclusion = classifyFingerprint(fingerprint);
  draft.fingerprints[event.fingerprint] = fingerprint;
  return fingerprint;
}

export function compatibilityMatrix(snapshot) {
  const rows = [];
  for (const item of Object.values(snapshot.fingerprints || {})) {
    for (const [gameVersion, count] of Object.entries(item.gameVersions || {})) {
      for (const [mod, modCount] of Object.entries(item.mods || { unknown: count })) {
        rows.push({
          gameVersion,
          mod,
          events: Math.min(count, modCount),
          failCount: item.failCount || 0,
          successCount: item.successCount || 0,
          crashRate: (item.successCount + item.failCount) ? item.failCount / (item.successCount + item.failCount) : 0,
          conclusion: item.dismissed ? 'unknown' : item.conclusion
        });
      }
    }
  }
  return rows.sort((a, b) => b.crashRate - a.crashRate);
}

export function shouldBlockInstalls(snapshot, { threshold = 0.35, minSamples = 8 } = {}) {
  const events = snapshot.diagnostics || [];
  const totals = events.reduce((acc, event) => {
    const outcome = diagnosticOutcome(event);
    if (outcome === 'success') acc.ok += 1;
    else if (outcome === 'crash') acc.fail += 1;
    return acc;
  }, { fail: 0, ok: 0 });
  const samples = totals.fail + totals.ok;
  const rate = samples ? totals.fail / samples : 0;
  // Anonymous diagnostics can trigger an alert, never a change in distribution policy.
  return { blocked: Boolean(snapshot.settings?.distributionPaused), alert: samples >= minSamples && rate >= threshold, samples, rate };
}

export function pruneDiagnostics(draft, { diagnosticDays = 30, auditDays = 0 } = {}) {
  const diagnosticCutoff = Date.now() - diagnosticDays * 86400_000;
  draft.diagnostics = (draft.diagnostics || []).filter((item) => Date.parse(item.receivedAt || item.occurredAt || 0) >= diagnosticCutoff);
  if (Number(auditDays) > 0) {
    const auditCutoff = Date.now() - auditDays * 86400_000;
    draft.audit = (draft.audit || []).filter((item) => Date.parse(item.at || 0) >= auditCutoff);
  }
  return { diagnostics: draft.diagnostics.length, audit: (draft.audit || []).length };
}
