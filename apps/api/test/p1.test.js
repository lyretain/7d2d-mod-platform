import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { analyzeZipBuffer, pickZipAssets } from '../src/analyze.js';
import { createApp } from '../src/app.js';
import { classifyFingerprint, compatibilityMatrix, ingestDiagnostic, shouldBlockInstalls } from '../src/compatibility.js';
import { createMetrics } from '../src/observe.js';
import { s3Sign } from '../src/objects.js';
import { inspectRequest, securityHeaders } from '../src/security.js';
import { SigningService } from '../src/signing.js';
import { JsonStore } from '../src/store.js';
import { totp } from '../src/totp.js';
import { sha256 } from '../src/util.js';
import { chunkByteLength, totalChunks } from '../src/artifact-upload.js';
import { verifyManifest } from '../../updater/src/verify.js';
import { createDeflatedZip, createStoredZip } from '../../updater/test/zip-helper.js';

async function fixture(t, extra = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'mod-platform-p1-'));
  const store = new JsonStore(path.join(dataDir, 'state', 'database.json'));
  const signing = new SigningService({ dataDir });
  await Promise.all([store.init(), signing.init()]);
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  server.removeAllListeners('request');
  server.on('request', createApp({ store, signing, dataDir, adminToken: 'test-admin-token-1234', publicBaseUrl: base, ...extra }));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { base, signing, store };
}

async function jsonRequest(url, options = {}) {
  const response = await fetch(url, options);
  const body = await response.json();
  assert.ok(response.ok, JSON.stringify(body));
  return body;
}

test('analyzes ZIP structure, ModInfo and DLL rules', () => {
  const archive = createStoredZip({
    'ExampleMod/ModInfo.xml': '<ModInfo><Name value="Example" /><Version value="1.0.0" /><Author value="Ada" /></ModInfo>',
    'ExampleMod/Harmony/Example.dll': 'MZ-fake VirtualAlloc password=secret'
  });
  const analysis = analyzeZipBuffer(archive, 'example.zip');
  assert.deepEqual(analysis.roots, ['ExampleMod']);
  assert.equal(analysis.containsDll, true);
  assert.equal(analysis.modInfo.name, 'Example');
  assert.ok(analysis.findings.some((item) => item.rule === 'native-inject'));
  assert.ok(analysis.sbom.components.length >= 1);
});

test('suggests content slots from ZIP folders and description', () => {
  const archive = createStoredZip({
    'Z_CustomAvatars/ModInfo.xml': '<xml><Name value="CustomAvatars" /><DisplayName value="Custom Avatars" /><Description value="Custom Avatars" /></xml>',
    'Z_CustomAvatars/Avatars/hero.avatar3d': 'model',
    'Z_CustomAvatars/Dances/wave.unity3d': 'dance',
    'Z_CustomAvatars/Config/items.xml': '<xml />'
  });
  const analysis = analyzeZipBuffer(archive, 'Z_CustomAvatars.zip');
  assert.deepEqual(analysis.suggestedSlots.map((item) => item.path).sort(), ['Avatars', 'Dances']);
});

test('picks preview images and README paths from ZIP names', () => {
  const named = pickZipAssets(['Avatars/hero.avatar3d', 'Avatars/Preview.png', 'Avatars/README.md']);
  assert.equal(named.previewPath, 'Avatars/Preview.png');
  assert.equal(named.readmePath, 'Avatars/README.md');
  assert.equal(pickZipAssets(['Avatars/a.png', 'Avatars/b.jpg']).previewPath, null);
  assert.equal(pickZipAssets(['cover.jpg']).previewPath, 'cover.jpg');
  const analysis = analyzeZipBuffer(createStoredZip({
    'Avatars/hero.avatar3d': 'hero',
    'Avatars/Preview.png': 'img',
    'Avatars/README.md': '# hero'
  }), 'hero.zip');
  assert.equal(analysis.previewPath, 'Avatars/Preview.png');
  assert.equal(analysis.readmePath, 'Avatars/README.md');
});

test('analyzes deflated DLLs larger than 64 KiB without throwing', () => {
  const archive = createDeflatedZip({
    'ExampleMod/ModInfo.xml': '<ModInfo><Name value="Example" /><Version value="1.0.0" /></ModInfo>',
    'ExampleMod/Harmony/Example.dll': `MZ VirtualAlloc ${'A'.repeat(80_000)}`
  });
  const analysis = analyzeZipBuffer(archive, 'example.zip');
  assert.equal(analysis.containsDll, true);
  assert.equal(analysis.containsHarmony, true);
  assert.ok(analysis.findings.some((item) => item.rule === 'native-inject'));
});

test('rejects expired or unknown-key manifests', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'mod-platform-sign-'));
  const signing = new SigningService({ dataDir, ttlDays: 90 });
  await signing.init();
  const live = await signing.signObject({ schemaVersion: 1, packId: 'p', packVersion: 1, gameVersion: '2.6', issuedAt: new Date().toISOString(), mods: [] });
  assert.equal(verifyManifest(live, signing.publicJwk().publicKey), true);
  const expired = await signing.signObject({ schemaVersion: 1, packId: 'p', packVersion: 1, gameVersion: '2.6', issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() - 1000).toISOString(), mods: [] });
  assert.equal(verifyManifest(expired, signing.publicJwk().publicKey), false);
  assert.equal(verifyManifest(live, signing.publicJwk().publicKey, { revokedKeyIds: [live.signing.keyId] }), false);
});

test('builds a compatibility matrix and separates crash alerts from manual pauses', () => {
  const draft = { diagnostics: [], fingerprints: {} };
  for (let index = 0; index < 8; index += 1) {
    ingestDiagnostic(draft, { id: `e${index}`, fingerprint: 'fp', receivedAt: new Date().toISOString(), gameVersion: '3.10.14', packId: 'pack', stage: 'crash', mods: [{ id: 'example', version: '1.0.0' }] });
  }
  ingestDiagnostic(draft, { id: 'ok', fingerprint: 'fp', receivedAt: new Date().toISOString(), gameVersion: '3.10.14', packId: 'pack', stage: 'successful_session', exceptionType: 'Success', mods: [{ id: 'example', version: '1.0.0' }] });
  const rows = compatibilityMatrix(draft);
  assert.equal(rows[0].conclusion, 'confirmed');
  assert.deepEqual(shouldBlockInstalls(draft), { blocked: false, alert: true, samples: 9, rate: 8 / 9 });
  draft.settings = { distributionPaused: true };
  assert.equal(shouldBlockInstalls(draft).blocked, true);
  assert.equal(classifyFingerprint({ count: 10, successCount: 10, failCount: 0 }), 'unknown');
  assert.equal(classifyFingerprint({ count: 8, failCount: 8, dismissed: true }), 'unknown');
});

test('pack sync HTTP failures do not trip the crash-rate gate', () => {
  const draft = { diagnostics: [], fingerprints: {} };
  for (let index = 0; index < 10; index += 1) {
    ingestDiagnostic(draft, { id: `e${index}`, fingerprint: 'fp', receivedAt: new Date().toISOString(), gameVersion: '3.10.14', packId: 'pack', stage: 'pack_sync_failed', exceptionType: 'HttpRequestException' });
  }
  assert.equal(draft.fingerprints.fp.conclusion, 'unknown');
  assert.deepEqual(shouldBlockInstalls(draft), { blocked: false, alert: false, samples: 0, rate: 0 });
});

test('diagnostics share metric classification, alert once on threshold crossing and preserve manual state', async (t) => {
  const metrics = createMetrics();
  const config = { webhookUrl: 'https://webhook.invalid', crashRateBlockThreshold: 0.5, crashRateMinSamples: 4 };
  const { base } = await fixture(t, { metrics, config });
  const alerts = [];
  const request = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== config.webhookUrl) return request(url, options);
    alerts.push(JSON.parse(options.body));
    return new Response();
  });
  const headers = { authorization: 'Bearer test-admin-token-1234', 'content-type': 'application/json' };
  const diagnose = (stage) => jsonRequest(`${base}/api/v1/diagnostics`, {
    method: 'POST', headers, body: JSON.stringify({ sessionId: 'test', side: 'client', gameVersion: '3.0', stage })
  });
  const pause = (paused) => jsonRequest(`${base}/api/v1/admin/distribution`, { method: 'POST', headers, body: JSON.stringify({ paused }) });
  const matrix = () => jsonRequest(`${base}/api/v1/diagnostics/matrix`, { headers });
  for (const stage of ['pack_sync_failed', 'pack_sync_current', 'pack_sync_ok', 'startup', 'crash', 'unhandled_exception', 'unobserved_task']) {
    await diagnose(stage);
  }
  assert.deepEqual(alerts, [{ source: 'hordepin', type: 'crash-rate', blocked: false, alert: true, samples: 4, rate: 0.5 }]);
  assert.deepEqual((await matrix()).block, { blocked: false, alert: true, samples: 5, rate: 0.6 });
  assert.equal(metrics.snapshot().syncOk, 2);
  assert.equal(metrics.snapshot().syncFail, 1);
  assert.equal(metrics.snapshot().crashRate, 3 / 5);
  assert.equal((await jsonRequest(`${base}/status`)).distributionPaused, false);
  await pause(true);
  await diagnose('successful_session');
  await diagnose('plugin_initialized');
  assert.deepEqual((await matrix()).block, { blocked: true, alert: false, samples: 7, rate: 3 / 7 });
  await diagnose('crash');
  assert.equal(alerts.filter((event) => event.type === 'crash-rate').length, 2);
  await pause(false);
  assert.deepEqual((await matrix()).block, { blocked: false, alert: true, samples: 8, rate: 0.5 });
});

test('account lifecycle, 2FA and health endpoints', async (t) => {
  const { base } = await fixture(t);
  const live = await jsonRequest(`${base}/health/live`);
  assert.equal(live.status, 'live');
  const ready = await jsonRequest(`${base}/health/ready`);
  assert.equal(ready.status, 'ready');
  const bootstrap = { authorization: 'Bearer test-admin-token-1234', 'content-type': 'application/json' };
  const invitation = await jsonRequest(`${base}/api/v1/invites`, { method: 'POST', headers: bootstrap, body: JSON.stringify({ role: 'admin', maxUses: 1, expiresInHours: 24 }) });
  await jsonRequest(`${base}/api/v1/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'TotpAdmin', password: 'correct horse battery staple', inviteCode: invitation.code }) });
  const login = await jsonRequest(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'totpadmin', password: 'correct horse battery staple' }) });
  const headers = { authorization: `Bearer ${login.token}`, 'content-type': 'application/json' };
  const setup = await jsonRequest(`${base}/api/v1/auth/totp/setup`, { method: 'POST', headers, body: '{}' });
  await jsonRequest(`${base}/api/v1/auth/totp/confirm`, { method: 'POST', headers, body: JSON.stringify({ code: totp(setup.secret) }) });
  await jsonRequest(`${base}/api/v1/auth/logout`, { method: 'POST', headers, body: '{}' });
  const challenged = await jsonRequest(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'totpadmin', password: 'correct horse battery staple' }) });
  assert.equal(challenged.requiresTotp, true);
  const completed = await jsonRequest(`${base}/api/v1/auth/login/totp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket: challenged.ticket, code: totp(setup.secret) }) });
  assert.ok(completed.token);
  const users = await jsonRequest(`${base}/api/v1/users`, { headers: { authorization: `Bearer ${completed.token}` } });
  assert.equal(users.users[0].totpEnabled, true);
  await jsonRequest(`${base}/api/v1/users/${users.users[0].id}`, { method: 'PATCH', headers: { authorization: `Bearer ${completed.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ disabled: true }) });
});

test('chunk sizes cover a file without overlap or gap', () => {
  const size = 114066860;
  const chunkSize = 8 * 1024 * 1024;
  const chunks = totalChunks(size, chunkSize);
  let covered = 0;
  for (let index = 0; index < chunks; index += 1) {
    covered += chunkByteLength(size, chunkSize, index);
  }
  assert.equal(covered, size);
  assert.equal(chunks, 14);
});

test('chunked artifact upload assembles and verifies sha256', async (t) => {
  const { base } = await fixture(t);
  const archive = createStoredZip({
    'ExampleMod/ModInfo.xml': '<xml />',
    'ExampleMod/Data/blob.bin': 'A'.repeat(400_000)
  });
  const artifactSha = sha256(archive);
  const chunkSize = 256 * 1024;
  const admin = { authorization: 'Bearer test-admin-token-1234' };
  const session = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads`, {
    method: 'POST',
    headers: { ...admin, 'content-type': 'application/json' },
    body: JSON.stringify({ size: archive.length, chunkSize, fileName: 'chunked.zip' })
  });
  assert.ok(session.totalChunks > 1);
  assert.equal(session.chunkSize, chunkSize);
  for (let index = 0; index < session.totalChunks; index += 1) {
    const part = archive.subarray(index * chunkSize, index * chunkSize + chunkSize);
    const uploaded = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads/${session.uploadId}/${index}`, {
      method: 'PUT',
      headers: { ...admin, 'content-type': 'application/octet-stream' },
      body: part
    });
    assert.equal(uploaded.index, index);
    assert.equal(uploaded.size, part.length);
  }
  const completed = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads/${session.uploadId}/complete`, {
    method: 'POST',
    headers: admin
  });
  assert.equal(completed.sha256, artifactSha);
  assert.equal(completed.size, archive.length);
  assert.equal(completed.fileName, 'chunked.zip');
  assert.equal(completed.review.status, 'approved');
});

test('chunked artifact upload resumes from received chunks', async (t) => {
  const { base } = await fixture(t);
  const archive = createStoredZip({
    'ExampleMod/ModInfo.xml': '<xml />',
    'ExampleMod/Data/blob.bin': 'D'.repeat(400_000)
  });
  const artifactSha = sha256(archive);
  const chunkSize = 256 * 1024;
  const admin = { authorization: 'Bearer test-admin-token-1234' };
  const first = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads`, {
    method: 'POST',
    headers: { ...admin, 'content-type': 'application/json' },
    body: JSON.stringify({ size: archive.length, chunkSize, fileName: 'resume.zip' })
  });
  await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads/${first.uploadId}/0`, {
    method: 'PUT',
    headers: { ...admin, 'content-type': 'application/octet-stream' },
    body: archive.subarray(0, chunkSize)
  });
  const reused = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads`, {
    method: 'POST',
    headers: { ...admin, 'content-type': 'application/json' },
    body: JSON.stringify({ size: archive.length, chunkSize, fileName: 'resume.zip' })
  });
  assert.equal(reused.uploadId, first.uploadId);
  assert.deepEqual(reused.received, [0]);
  assert.ok(reused.missing.includes(1));
  const status = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads/${first.uploadId}`, { headers: admin });
  assert.deepEqual(status.received, [0]);
  const skipped = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads/${first.uploadId}/0`, {
    method: 'PUT',
    headers: { ...admin, 'content-type': 'application/octet-stream' },
    body: archive.subarray(0, chunkSize)
  });
  assert.equal(skipped.skipped, true);
  for (const index of reused.missing) {
    await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads/${first.uploadId}/${index}`, {
      method: 'PUT',
      headers: { ...admin, 'content-type': 'application/octet-stream' },
      body: archive.subarray(index * chunkSize, index * chunkSize + chunkSize)
    });
  }
  const completed = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads/${first.uploadId}/complete`, {
    method: 'POST',
    headers: admin
  });
  assert.equal(completed.sha256, artifactSha);
  assert.equal(completed.fileName, 'resume.zip');
});

test('chunked artifact upload rejects missing chunks and hash mismatch', async (t) => {
  const { base } = await fixture(t);
  const archive = createStoredZip({ 'ExampleMod/ModInfo.xml': '<xml />', 'ExampleMod/Data/blob.bin': 'B'.repeat(300_000) });
  const other = createStoredZip({ 'OtherMod/ModInfo.xml': '<xml />', 'OtherMod/Data/blob.bin': 'C'.repeat(300_000) });
  const artifactSha = sha256(archive);
  const admin = { authorization: 'Bearer test-admin-token-1234' };
  const chunkSize = 256 * 1024;
  const missing = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads`, {
    method: 'POST',
    headers: { ...admin, 'content-type': 'application/json' },
    body: JSON.stringify({ size: archive.length, chunkSize, fileName: 'missing.zip' })
  });
  const first = archive.subarray(0, chunkSize);
  await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads/${missing.uploadId}/0`, {
    method: 'PUT',
    headers: { ...admin, 'content-type': 'application/octet-stream' },
    body: first
  });
  const incomplete = await fetch(`${base}/api/v1/artifacts/${artifactSha}/uploads/${missing.uploadId}/complete`, { method: 'POST', headers: admin });
  assert.equal(incomplete.status, 422);

  const mismatched = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads`, {
    method: 'POST',
    headers: { ...admin, 'content-type': 'application/json' },
    body: JSON.stringify({ size: other.length, chunkSize, fileName: 'mismatch.zip' })
  });
  for (let index = 0; index < mismatched.totalChunks; index += 1) {
    const part = other.subarray(index * chunkSize, index * chunkSize + chunkSize);
    await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}/uploads/${mismatched.uploadId}/${index}`, {
      method: 'PUT',
      headers: { ...admin, 'content-type': 'application/octet-stream' },
      body: part
    });
  }
  const wrongHash = await fetch(`${base}/api/v1/artifacts/${artifactSha}/uploads/${mismatched.uploadId}/complete`, { method: 'POST', headers: admin });
  assert.equal(wrongHash.status, 422);
  const body = await wrongHash.json();
  assert.equal(body.error.code, 'HASH_MISMATCH');
});

test('upload accepts a deflated ZIP whose DLL exceeds 64 KiB', async (t) => {
  const { base } = await fixture(t);
  const archive = createDeflatedZip({
    'ExampleMod/ModInfo.xml': '<ModInfo><Name value="Example" /><Version value="1.0.0" /></ModInfo>',
    'ExampleMod/Harmony/Example.dll': `MZ VirtualAlloc ${'A'.repeat(80_000)}`
  });
  const artifactSha = sha256(archive);
  const uploaded = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}`, {
    method: 'PUT',
    headers: { authorization: 'Bearer test-admin-token-1234', 'content-type': 'application/zip' },
    body: archive
  });
  assert.equal(uploaded.sha256, artifactSha);
  assert.equal(uploaded.review.status, 'pending');
  assert.equal(uploaded.review.analysis.containsDll, true);
  assert.ok(uploaded.review.analysis.findings.some((item) => item.rule === 'native-inject'));
});

test('review, license gate, hash ban and public key ring', async (t) => {
  const { base, signing } = await fixture(t, { requireReview: true });
  const admin = { authorization: 'Bearer test-admin-token-1234', 'content-type': 'application/json' };
  const archive = createStoredZip({ 'ExampleMod/ModInfo.xml': '<xml />' });
  const artifactSha = sha256(archive);
  const uploaded = await jsonRequest(`${base}/api/v1/artifacts/${artifactSha}`, { method: 'PUT', headers: { authorization: admin.authorization, 'content-type': 'application/zip', 'x-file-name': encodeURIComponent('载具扩展.zip') }, body: archive });
  assert.equal(uploaded.fileName, '载具扩展.zip');
  assert.equal(uploaded.review.status, 'approved');
  const denied = await fetch(`${base}/api/v1/mods`, { method: 'POST', headers: admin, body: JSON.stringify({ id: 'example', name: 'Example', version: '1.0.0', artifactSha, gameVersions: ['2.6'], installRoots: ['ExampleMod'] }) });
  assert.equal(denied.status, 422);
  await jsonRequest(`${base}/api/v1/reviews/${artifactSha}`, { method: 'POST', headers: admin, body: JSON.stringify({ status: 'approved', licenseConfirmed: true, license: 'CC-BY' }) });
  await jsonRequest(`${base}/api/v1/mods`, { method: 'POST', headers: admin, body: JSON.stringify({ id: 'example', name: 'Example', version: '1.0.0', artifactSha, gameVersions: ['2.6'], installRoots: ['ExampleMod'] }) });
  const keys = await jsonRequest(`${base}/api/v1/public-key`);
  assert.equal(keys.keyId, signing.publicJwk().keyId);
  assert.ok(keys.keys.some((item) => item.keyId === keys.keyId));
  await jsonRequest(`${base}/api/v1/bans`, { method: 'POST', headers: admin, body: JSON.stringify({ sha256: artifactSha, reason: 'malware' }) });
  const banned = await fetch(`${base}/api/v1/artifacts/${artifactSha}`, { method: 'PUT', headers: { authorization: admin.authorization, 'content-type': 'application/zip' }, body: archive });
  assert.equal(banned.status, 409);
});

test('production signing refuses generated development keys', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'mod-platform-prod-sign-'));
  await assert.rejects(() => new SigningService({ dataDir, production: true }).init(), /SIGNING_PRIVATE_KEY|SIGNING_SERVICE_URL/);
});

test('S3 SigV4 string and CSRF same-origin policy', () => {
  const authorization = s3Sign({
    method: 'GET',
    url: 'https://minio.local/bucket/objects/abc',
    headers: { host: 'minio.local', 'x-amz-date': '20260816T000000Z', 'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
    bodyHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    accessKey: 'AKIA',
    secretKey: 'secret',
    region: 'us-east-1'
  });
  assert.match(authorization, /^AWS4-HMAC-SHA256 Credential=AKIA\/20260816\/us-east-1\/s3\/aws4_request/);
  assert.equal(inspectRequest({ method: 'POST', url: '/api/v1/auth/login', headers: { host: 'mods.example', origin: 'https://mods.example' } }).blocked, false);
  assert.equal(inspectRequest({ method: 'POST', url: '/api/v1/auth/login', headers: { host: '127.0.0.1:8850', origin: 'https://mods.aic.la', 'x-forwarded-host': 'mods.aic.la' } }).blocked, false);
  assert.equal(inspectRequest({ method: 'POST', url: '/api/v1/setup', headers: { host: '127.0.0.1:8850', origin: 'https://mods.aic.la' } }, { publicBaseUrl: 'https://mods.aic.la' }).blocked, false);
  assert.equal(inspectRequest({ method: 'POST', url: '/api/v1/auth/login', headers: { host: 'mods.example', origin: 'https://evil.example' } }).blocked, true);
  const csp = securityHeaders({ headers: {}, url: '/' })['content-security-policy'];
  assert.match(csp, /script-src[^;]*'self'/);
  assert.match(csp, /style-src[^;]*'self'/);
  assert.match(csp, /challenges\.cloudflare\.com/);
});
