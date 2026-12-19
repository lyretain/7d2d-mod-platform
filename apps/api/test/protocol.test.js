import assert from 'node:assert/strict';
import test from 'node:test';
import { artifactFingerprint, evaluateHello, handshakePolicy, releaseDiff, PROTOCOL_VERSION } from '../src/protocol.js';
import { claimHandshake, sanitizeHello, storeHandshake } from '../src/handshakes.js';

test('handshake accepts a matching hello and rejects spoofed hashes', () => {
  const snapshot = {
    settings: { distributionPaused: false },
    releases: {
      rel_1: {
        id: 'rel_1',
        packVersion: 2,
        revokedAt: null,
        manifest: {
          packVersion: 2,
          gameVersion: '3.10.14',
          signing: { keyId: 'abc' },
          mods: [{ sha256: 'aa' }, { sha256: 'bb' }]
        }
      }
    },
    packs: { prod: { id: 'prod', latestReleaseId: 'rel_1', gameVersion: '3.10.14' } }
  };
  const policy = handshakePolicy(snapshot, snapshot.packs.prod, { keyId: 'abc' }, { publicBaseUrl: 'http://mods.example' });
  const hello = {
    protocolVersion: PROTOCOL_VERSION,
    packId: 'prod',
    packVersion: 2,
    gameVersion: '3.10.14',
    keyId: 'abc',
    artifactFingerprint: 'aa,bb'
  };
  assert.equal(evaluateHello(hello, policy).ok, true);
  assert.equal(evaluateHello({ ...hello, gameVersion: 'V 3.1.0' }, policy).ok, true);
  assert.equal(evaluateHello({ ...hello, gameVersion: '3.1.0 (b14)' }, policy).ok, true);
  assert.equal(evaluateHello({ ...hello, gameVersion: 'V 3.2.0' }, policy).reason, 'GAME_VERSION');
  assert.equal(evaluateHello({ ...hello, gameVersion: '2.6' }, policy).reason, 'GAME_VERSION');
  assert.equal(evaluateHello({ ...hello, artifactFingerprint: 'cc' }, policy).reason, 'PACK_MISMATCH');
  assert.equal(evaluateHello({ ...hello, packVersion: 1 }, policy).reason, 'PACK_MISMATCH');
  snapshot.settings.distributionPaused = true;
  assert.equal(evaluateHello(hello, handshakePolicy(snapshot, snapshot.packs.prod, { keyId: 'abc' })).reason, 'DISTRIBUTION_PAUSED');
});

test('handshake fingerprint ignores server-only and client-only mods', () => {
  const snapshot = {
    settings: { distributionPaused: false },
    releases: {
      rel_1: {
        id: 'rel_1',
        packVersion: 1,
        revokedAt: null,
        manifest: {
          packVersion: 1,
          gameVersion: '3.10.14',
          signing: { keyId: 'abc' },
          mods: [
            { sha256: 'aa', installSide: 'both' },
            { sha256: 'bb', installSide: 'server' },
            { sha256: 'cc', installSide: 'client' }
          ]
        }
      }
    },
    packs: { prod: { id: 'prod', latestReleaseId: 'rel_1', gameVersion: '3.10.14' } }
  };
  const policy = handshakePolicy(snapshot, snapshot.packs.prod, { keyId: 'abc' });
  assert.equal(policy.artifactFingerprint, 'aa');
});

test('v1 relay keeps 63 unique hashes and compacts the complete 64-hash list', () => {
  const hashes = Array.from({ length: 64 }, (_, i) => i.toString(16).padStart(64, '0'));
  const small = hashes.slice(0, 63).join(',');
  const legacy = hashes.join(',');
  const compact = 'sha256:8d83a7c45fc986b88cb6d09208a7a2249797141a486db0a7d2d84c3981212094';
  const mods = hashes.slice(0, 63).reverse().map((sha256) => ({ sha256 }));
  mods.push({ sha256: ` ${hashes[61].toUpperCase()} `, overlays: [{ sha256: hashes[0] }] });
  assert.equal(artifactFingerprint(mods), small);
  const hello = { protocolVersion: 1, packId: 'prod', packVersion: 1 };
  assert.equal(sanitizeHello({ ...hello, artifactFingerprint: `${small},${hashes[0]}` }).artifactFingerprint, small);

  mods[0].overlays = [{ sha256: hashes[63].toUpperCase() }];
  const policy = handshakePolicy({ releases: { rel: { id: 'rel', manifest: { packVersion: 1, mods } } } }, { id: 'prod', latestReleaseId: 'rel' });
  assert.equal(policy.artifactFingerprint, compact);
  for (const input of [legacy, legacy.toUpperCase().split(',').reverse().join(','), compact]) {
    const draft = {};
    storeHandshake(draft, 'srv', ['player'], sanitizeHello({ ...hello, artifactFingerprint: input }));
    const claimed = claimHandshake(draft, 'srv', ['player']);
    assert.equal(claimed.artifactFingerprint, compact);
    assert.equal(evaluateHello(claimed, policy).ok, true);
    assert.equal(evaluateHello(claimed, { ...policy, artifactFingerprint: legacy }).ok, true);
  }
  for (const input of [legacy.slice(0, 4096), `${legacy.slice(0, -2)}40`, small, '']) {
    assert.equal(evaluateHello(sanitizeHello({ ...hello, artifactFingerprint: input }), policy).reason, 'PACK_MISMATCH');
  }
  const large = Array.from({ length: 600 }, (_, i) => ({ sha256: i.toString(16).padStart(64, '0') }));
  const fingerprint = artifactFingerprint(large);
  assert.match(fingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.equal(sanitizeHello({ ...hello, artifactFingerprint: fingerprint }).artifactFingerprint, fingerprint);
});

test('an empty shared set is valid, but missing fingerprints and revoked releases are not', () => {
  const mods = ['client', 'server'].map((installSide) => ({ installSide, sha256: 'aa', overlays: [{ sha256: 'bb' }] }));
  const snapshot = { releases: { rel: { id: 'rel', manifest: { packVersion: 1, mods } } } };
  const pack = { id: 'prod', latestReleaseId: 'rel' };
  const policy = handshakePolicy(snapshot, pack);
  const hello = sanitizeHello({ protocolVersion: 1, packId: 'prod', packVersion: 1, artifactFingerprint: '' });
  assert.equal(policy.artifactFingerprint, '');
  assert.equal(evaluateHello(hello, policy).ok, true);
  for (const value of [null, undefined, [], ' ', ',', 'aa']) {
    assert.equal(evaluateHello(sanitizeHello({ ...hello, artifactFingerprint: value }), policy).reason, 'PACK_MISMATCH');
  }
  assert.equal(evaluateHello({ ...hello, packVersion: 2 }, policy).reason, 'PACK_MISMATCH');
  assert.equal(evaluateHello(hello, { ...policy, artifactFingerprint: null }).reason, 'RELEASE_REVOKED');
  assert.equal(evaluateHello(hello, null).reason, 'RELEASE_REVOKED');
  delete snapshot.releases.rel.manifest.mods;
  assert.equal(evaluateHello(hello, handshakePolicy(snapshot, pack)).reason, 'RELEASE_REVOKED');
  snapshot.releases.rel.manifest.mods = mods;
  snapshot.releases.rel.revokedAt = '2026-12-19';
  assert.equal(evaluateHello(hello, handshakePolicy(snapshot, pack)).reason, 'RELEASE_REVOKED');
});

test('release diff compares overlays in merge order, ignoring download URLs and display names', () => {
  const a = { id: 'one', path: 'Avatars', sha256: 'aa' };
  const b = { id: 'two', path: 'Avatars', sha256: 'bb' };
  const manifest = (overlays) => ({ mods: [{ id: 'mod', version: '1', sha256: 'cc', overlays }] });
  const before = manifest([a, b]);
  for (const overlays of [undefined, [a], [b, a], [a, { ...b, sha256: 'dd' }], [a, { ...b, path: 'Other' }], [a, { ...b, id: 'three' }]]) {
    assert.deepEqual(releaseDiff(before, manifest(overlays)).changed, ['mod@1->1']);
  }
  assert.deepEqual(releaseDiff(before, manifest([{ ...a, url: 'new', name: 'New' }, b])).changed, []);
  assert.deepEqual(releaseDiff(manifest(), manifest([])).changed, []);
});

test('release diff lists added removed and changed mods', () => {
  const diff = releaseDiff(
    { mods: [{ id: 'a', version: '1', sha256: '1' }, { id: 'b', version: '1', sha256: '2' }] },
    { mods: [{ id: 'a', version: '2', sha256: '9' }, { id: 'c', version: '1', sha256: '3' }] }
  );
  assert.deepEqual(diff.added, ['c@1']);
  assert.deepEqual(diff.removed, ['b@1']);
  assert.deepEqual(diff.changed, ['a@1->2']);
});
