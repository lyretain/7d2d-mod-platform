import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { SigningService } from '../../api/src/signing.js';
import { sha256 } from '../../api/src/util.js';
import { planPack, syncPack } from '../src/installer.js';
import { createStoredZip } from './zip-helper.js';

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'mod-updater-txn-'));
  const modsDir = path.join(dir, 'Mods');
  const control = path.join(modsDir, '.modplatform');
  const signing = new SigningService({ dataDir: dir });
  await signing.init();
  const archives = new Map();
  const requests = [];
  let manifest;
  const server = createServer((req, res) => {
    if (req.url.endsWith('/latest')) return res.end(JSON.stringify(manifest));
    const hash = req.url.slice(1);
    requests.push(hash);
    if (!archives.has(hash)) return res.writeHead(404).end();
    res.end(archives.get(hash));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const options = { modsDir, baseUrl, packId: 'test', explicitPublicKey: signing.publicJwk().publicKey };
  function artifact(id, files) {
    const zip = createStoredZip(files);
    const hash = sha256(zip);
    archives.set(hash, zip);
    return { id, sha256: hash, size: zip.length, url: `${baseUrl}/${hash}` };
  }
  function mod(root, text = 'old') {
    return { ...artifact(root, { [`${root}/file`]: text }), installRoots: [root], version: text };
  }
  async function publish(...mods) {
    const packVersion = (manifest?.packVersion || 0) + 1;
    manifest = await signing.signObject({ schemaVersion: 1, packId: options.packId, packVersion, gameVersion: '3.1', mods });
    requests.length = 0;
  }
  return {
    options, control, artifact, mod, publish, requests,
    file: (...parts) => path.join(modsDir, ...parts),
    text: (...parts) => readFile(path.join(modsDir, ...parts), 'utf8'),
    journal: path.join(control, 'transaction.json'),
    state: path.join(control, 'state.json')
  };
}

test('refusing a later unmanaged root does not remove an earlier planned update', async (t) => {
  const f = await fixture(t);
  await f.publish(f.mod('First'));
  await syncPack(f.options);
  const old = await readFile(f.state);
  await mkdir(f.file('Other'));
  await writeFile(f.file('Other', 'file'), 'user');
  await f.publish(f.mod('First', 'new'), f.mod('Other'));
  await assert.rejects(syncPack(f.options), /unmanaged Mod directory: Other/);
  assert.equal(await f.text('First', 'file'), 'old');
  assert.equal(await f.text('Other', 'file'), 'user');
  assert.deepEqual(await readFile(f.state), old);
  await assert.rejects(readFile(f.journal), { code: 'ENOENT' });
});

test('official plugin replacements keep local config and pack changes leave bootstrap files installed', async (t) => {
  const f = await fixture(t);
  const plugin = (side, version) => {
    const root = `ModPlatform${side}`;
    return { ...f.artifact(`mod-platform-${side.toLowerCase()}`, {
      [`${root}/ModPlatform.${side}.dll`]: version,
      [`${root}/${side.toLowerCase()}.config.json`]: 'default'
    }), version, installRoots: [root] };
  };
  await f.publish(plugin('Server', '1'), plugin('Client', '1'));
  await syncPack(f.options);
  await writeFile(f.file('ModPlatformServer', 'server.config.json'), 'server-local');
  await writeFile(f.file('ModPlatformClient', 'client.config.json'), 'client-local');
  await f.publish(plugin('Server', '2'), plugin('Client', '2'));
  await syncPack(f.options);
  await f.publish(f.mod('Example'));
  const { plan } = await planPack(f.options);
  assert.deepEqual(plan.items.map(item => item.root), ['Example']);
  await syncPack(f.options);
  assert.equal(await f.text('ModPlatformServer', 'server.config.json'), 'server-local');
  assert.equal(await f.text('ModPlatformClient', 'client.config.json'), 'client-local');
  assert.equal(await f.text('ModPlatformServer', 'ModPlatform.Server.dll'), '2');
  await f.publish(f.mod('ModPlatformClient'));
  await assert.rejects(syncPack(f.options), /Reserved plugin root/);
});

test('legacy recovery restores only moved roots and leaves committed installs alone', async (t) => {
  const f = await fixture(t);
  await f.publish(f.mod('Untouched'), f.mod('Replaced'), f.mod('Removed'));
  await syncPack(f.options);
  const old = await readFile(f.state);
  const backups = path.join(f.control, 'backups', 'legacy');
  await mkdir(backups);
  const items = ['Untouched', 'Replaced', 'Removed', 'Added'].map((root) => ({
    target: f.file(root), backup: path.join(backups, root), hadTarget: root !== 'Added', installed: root !== 'Removed'
  }));
  for (const item of items.slice(1, 3)) await rename(item.target, item.backup);
  for (const root of ['Replaced', 'Added']) {
    await mkdir(f.file(root));
    await writeFile(f.file(root, 'file'), 'new');
  }
  await writeFile(f.journal, JSON.stringify({ committed: false, items }));
  await planPack(f.options);
  for (const root of ['Untouched', 'Replaced', 'Removed']) assert.equal(await f.text(root, 'file'), 'old');
  await assert.rejects(readdir(f.file('Added')), { code: 'ENOENT' });
  assert.deepEqual(await readFile(f.state), old);
  await writeFile(f.journal, JSON.stringify({ committed: true, items }));
  await planPack(f.options);
  assert.equal(await f.text('Untouched', 'file'), 'old');
  await assert.rejects(readFile(f.journal), { code: 'ENOENT' });
});

// Run a real sync in an isolated process, terminating exactly at a filesystem
// boundary. This exercises the actual journal rather than a hand-built v2 log.
async function interrupt(f, phase) {
  const script = `
    import fs from 'node:fs/promises';
    import { syncBuiltinESMExports } from 'node:module';
    import path from 'node:path';
    import { syncPack } from ${JSON.stringify(new URL('../src/installer.js', import.meta.url).href)};
    const options = JSON.parse(process.argv[1]);
    const phase = process.argv[2];
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      const name = path.basename(to);
      const backup = from === path.join(options.modsDir, 'First');
      if (phase === 'fail-state' && name === 'state.json') throw new Error('simulated state failure');
      if (phase === 'fail-backup' && backup) throw new Error('simulated backup failure');
      if (phase === 'fail-swap' && to === path.join(options.modsDir, 'First') && from.includes('stage-')) throw new Error('simulated swap failure');
      await rename(from, to);
      if ((phase === 'journal' && name === 'transaction.json') ||
          (phase === 'backup' && backup) ||
          (phase === 'swap' && to === path.join(options.modsDir, 'First')) ||
          (phase === 'commit' && name === 'state.json')) process.exit(75);
    };
    syncBuiltinESMExports();
    await syncPack(options);
  `;
  await assert.rejects(
    promisify(execFile)(process.execPath, ['--input-type=module', '--eval', script, JSON.stringify(f.options), phase]),
    phase.startsWith('fail-') ? { code: 1, stderr: /simulated .* failure/ } : { code: 75 }
  );
}

for (const phase of ['journal', 'backup', 'swap', 'commit', 'fail-backup', 'fail-swap', 'fail-state']) {
  test(`transaction survives ${phase} boundary and preserves matching state`, async (t) => {
    const f = await fixture(t);
    await f.publish(f.mod('First'), f.mod('Last'), f.mod('Removed'));
    await syncPack(f.options);
    const old = await readFile(f.state);
    await f.publish(f.mod('Added', 'new'), f.mod('First', 'new'), f.mod('Last', 'new'));
    await interrupt(f, phase);
    if (phase.startsWith('fail-')) await assert.rejects(readFile(f.journal), { code: 'ENOENT' });
    else await readFile(f.journal);
    await planPack(f.options);
    const committed = phase === 'commit';
    for (const root of ['First', 'Last']) assert.equal(await f.text(root, 'file'), committed ? 'new' : 'old');
    assert.equal(await f.text(committed ? 'Added' : 'Removed', 'file'), committed ? 'new' : 'old');
    await assert.rejects(readdir(f.file(committed ? 'Removed' : 'Added')), { code: 'ENOENT' });
    if (committed) assert.equal(JSON.parse(await readFile(f.state)).packVersion, 2);
    else assert.deepEqual(await readFile(f.state), old);
    await assert.rejects(readFile(f.journal), { code: 'ENOENT' });
  });
}

test('failed recovery retains evidence for retry, without touching unrelated directories', async (t) => {
  const f = await fixture(t);
  await f.publish(f.mod('Earlier'), f.mod('First'), f.mod('Last'));
  await syncPack(f.options);
  await f.publish(f.mod('Earlier', 'new'), f.mod('First', 'new'), f.mod('Last', 'new'));
  await interrupt(f, 'backup');
  await mkdir(f.file('First'));
  await writeFile(f.file('First', 'file'), 'unexpected');
  await assert.rejects(planPack(f.options), /unexpected directory/);
  assert.equal(await f.text('Earlier', 'file'), 'old');
  assert.equal(await f.text('First', 'file'), 'unexpected');
  assert.equal(await f.text('Last', 'file'), 'old');
  await readFile(f.journal);
  await rename(f.file('First'), f.file('Rescued'));
  await planPack(f.options);
  assert.equal(await f.text('Earlier', 'file'), 'old');
  assert.equal(await f.text('First', 'file'), 'old');
  assert.equal(await f.text('Rescued', 'file'), 'unexpected');
});

test('failed first publication removes only newly installed data and leaves state absent', async (t) => {
  const f = await fixture(t);
  await f.publish(f.mod('First'));
  await interrupt(f, 'fail-state');
  await assert.rejects(readFile(f.state), { code: 'ENOENT' });
  await assert.rejects(readdir(f.file('First')), { code: 'ENOENT' });
  await assert.rejects(readFile(f.journal), { code: 'ENOENT' });
});

test('failed overlay publication restores old slots and removes new ones', async (t) => {
  const f = await fixture(t);
  const base = f.mod('Base');
  const overlay = { ...f.artifact('a', { file: 'original' }), path: 'Before' };
  await f.publish({ ...base, overlays: [overlay] });
  await syncPack(f.options);
  const old = await readFile(f.state);
  await f.publish({ ...base, overlays: [{ ...overlay, path: 'After' }] });
  await interrupt(f, 'fail-state');
  assert.deepEqual(await readFile(f.state), old);
  assert.equal(await f.text('Base', 'Before', 'file'), 'original');
  await assert.rejects(readdir(f.file('Base', 'After')), { code: 'ENOENT' });
});

test('overlay-only additions, replacements, order, moves and removals change disk and preserve local settings', async (t) => {
  const f = await fixture(t);
  const base = { ...f.artifact('base', { 'Base/file': 'main', 'Base/Slot/default': 'original' }), installRoots: ['Base'] };
  const a = { ...f.artifact('a', { shared: 'a', first: 'only a' }), path: 'Slot' };
  const b = { ...f.artifact('b', { shared: 'b' }), path: 'Slot' };
  const replacement = { ...f.artifact('b', { shared: 'replacement' }), path: 'Slot' };
  await f.publish(base);
  await syncPack(f.options);
  await writeFile(f.file('Base', 'file'), 'personal settings');
  async function apply(overlays, expected, hashes) {
    await f.publish({ ...base, overlays });
    assert.equal((await planPack(f.options)).plan.items[0].action, 'update');
    const result = await syncPack(f.options);
    assert.deepEqual(f.requests.sort(), hashes.sort());
    assert.equal(await f.text('Base', 'file'), 'personal settings');
    if (expected) assert.equal(await f.text('Base', overlays[0].path, 'shared'), expected);
    assert.deepEqual(result.state.managedRoots.Base.overlays, overlays.map(({ id, path, sha256 }) => ({ id, path, sha256 })));
    assert.equal((await planPack(f.options)).plan.items[0].action, 'unchanged');
  }
  await apply([a, b], 'b', [a.sha256, b.sha256]);
  await apply([b, a], 'a', []);
  await apply([b], 'b', []);
  await assert.rejects(f.text('Base', 'Slot', 'first'), { code: 'ENOENT' });
  await apply([replacement], 'replacement', [replacement.sha256]);
  await apply([{ ...replacement, path: 'Moved' }], 'replacement', []);
  assert.equal(await f.text('Base', 'Slot', 'default'), 'original');
  await apply([], null, []);
  await assert.rejects(readdir(f.file('Base', 'Moved')), { code: 'ENOENT' });
});

test('missing roots are repaired independently, reusing valid cache and fetching corrupt entries once', async (t) => {
  const f = await fixture(t);
  const overlay = { ...f.artifact('extra', { file: 'extra' }), path: 'Slot' };
  const base = { ...f.artifact('base', { 'First/file': 'main', 'Last/file': 'main' }), installRoots: ['First', 'Last'], overlays: [overlay] };
  await f.publish(base);
  assert.equal((await planPack(f.options)).plan.downloadBytes, base.size + overlay.size);
  await syncPack(f.options);
  assert.deepEqual(f.requests.sort(), [base.sha256, overlay.sha256].sort());
  f.requests.length = 0;
  await writeFile(f.file('First', 'file'), 'local');
  await rm(f.file('Last'), { recursive: true });
  const { plan } = await planPack(f.options);
  assert.deepEqual(plan.items.map((item) => item.action), ['unchanged', 'install']);
  assert.equal(plan.downloadBytes, 0);
  await syncPack(f.options);
  assert.deepEqual(f.requests, []);
  assert.equal(await f.text('First', 'file'), 'local');
  assert.equal(await f.text('Last', 'Slot', 'file'), 'extra');
  await writeFile(path.join(f.control, 'cache', `${base.sha256}.zip`), Buffer.alloc(base.size));
  await syncPack(f.options);
  assert.deepEqual(f.requests, []);
  await rm(f.file('Last'), { recursive: true });
  assert.equal((await planPack(f.options)).plan.downloadBytes, base.size);
  await syncPack(f.options);
  assert.deepEqual(f.requests, [base.sha256]);
  assert.equal(await f.text('Last', 'file'), 'main');
});

test('complete partial cache survives interruption and empty partial files restart cleanly', async (t) => {
  const f = await fixture(t);
  const first = f.mod('First');
  const second = f.mod('Second');
  await f.publish(first, second);
  await syncPack(f.options);
  f.requests.length = 0;
  for (const mod of [first, second]) {
    await rm(f.file(mod.id), { recursive: true });
    const cache = path.join(f.control, 'cache', `${mod.sha256}.zip`);
    await rename(cache, `${cache}.partial`);
    if (mod === second) await writeFile(`${cache}.partial`, '');
  }
  assert.equal((await planPack(f.options)).plan.downloadBytes, second.size);
  await syncPack(f.options);
  assert.deepEqual(f.requests, [second.sha256]);
  assert.equal(await f.text('First', 'file'), 'old');
  assert.equal(await f.text('Second', 'file'), 'old');
});
