import assert from 'node:assert/strict';
import test from 'node:test';
import { expandPackEntries, packDetail } from '../src/catalog.js';

function fixture() {
  return {
    mods: {
      app: { versions: { '1': { version: '1', dependsOn: ['lib'], artifactSha: 'aa' } } },
      lib: {
        versions: {
          '1': { version: '1', dependsOn: ['base'], artifactSha: 'bb', createdAt: '2025-01-01' },
          '2': { version: '2', artifactSha: 'cc', createdAt: '2026-01-01' }
        },
        contentSlots: [{ id: 'models', path: 'Models' }]
      },
      base: { versions: { '1': { version: '1', artifactSha: 'dd' } } }
    },
    contents: { model: { id: 'model', modId: 'lib', slotId: 'models', artifactSha: 'ee' } }
  };
}

test('explicit prerequisites retain version, dependencies and content in either input order', () => {
  const snapshot = fixture();
  const app = { modId: 'app', version: '1' };
  const lib = { modId: 'lib', version: '1', required: false, contents: { models: ['model'] } };
  const expected = [{ modId: 'base', version: '1', required: true }, lib, { ...app, required: true }];
  for (const entries of [[app, lib], [lib, app]]) {
    assert.deepEqual(expandPackEntries(snapshot, entries, '3.2'), expected);
  }
  assert.deepEqual(expandPackEntries(snapshot, [app], '3.2')[0], { modId: 'lib', version: '2', required: true });
  assert.throws(() => expandPackEntries(snapshot, [app, { ...lib, version: 'missing' }]), /Unknown mod version/);
  assert.throws(() => expandPackEntries(snapshot, [lib, { ...lib, version: '2' }]), /Duplicate pack entry/);
  snapshot.mods.base.versions['1'].dependsOn = ['app'];
  assert.throws(() => expandPackEntries(snapshot, [app, lib]), /Circular prerequisite/);
});

test('pack preview expands prerequisites and reports overlay-only changes at the same version', () => {
  const snapshot = fixture();
  const lib = { modId: 'lib', version: '1', contents: { models: ['model'] } };
  snapshot.packs = { prod: { latestReleaseId: 'rel', entries: [{ modId: 'app', version: '1' }, lib] } };
  snapshot.releases = {
    rel: {
      id: 'rel', packVersion: 1,
      manifest: {
        mods: [
          { id: 'base', version: '1', sha256: 'dd' },
          { id: 'lib', version: '1', sha256: 'bb', overlays: [{ id: 'model', path: 'Models', sha256: 'ee', url: 'download' }] },
          { id: 'app', version: '1', sha256: 'aa' }
        ]
      }
    }
  };
  const preview = () => packDetail(snapshot, 'prod').previewDiff;
  assert.deepEqual(preview(), { added: [], removed: [], changed: [] });
  snapshot.contents.model.artifactSha = 'ff';
  assert.deepEqual(preview(), { added: [], removed: [], changed: ['lib@1->1'] });
  delete lib.contents;
  assert.deepEqual(preview().changed, ['lib@1->1']);
});
