import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { extractZipFile } from '../../updater/src/zip.js';
import { LAUNCHER_VERSION } from '../src/version.js';

const exec = promisify(execFile);

test('update --skip-self-update completes without fetching another manifest', async () => {
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const { stdout } = await exec(process.execPath, [cli, 'update', '--base-url', 'invalid:', '--skip-self-update']);
  assert.deepEqual(JSON.parse(stdout), { ok: true, update: false, version: LAUNCHER_VERSION, reason: 'skipped' });
});

test('Windows portable ZIP runs standalone and the EXE preserves arguments', { skip: process.platform !== 'win32' }, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'launcher build '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'output');
  await mkdir(path.join(output, 'apps/web/node_modules'), { recursive: true });
  await writeFile(path.join(output, 'apps/web/node_modules/stale.js'), 'stale');
  const build = fileURLToPath(new URL('../../../deploy/build-launcher.ps1', import.meta.url));
  const built = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', build, '-OutputDir', output]);
  const zip = path.join(dir, `ModPlatformLauncher-${LAUNCHER_VERSION}-win32.zip`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(zip)) hash.update(chunk);
  assert.equal(built.stdout.match(/^SHA-256: ([a-f0-9]{64})$/m)?.[1], hash.digest('hex'));

  const publish = fileURLToPath(new URL('../../../deploy/publish-platform.js', import.meta.url));
  const client = path.join(dir, 'client');
  await mkdir(client);
  await writeFile(path.join(client, 'plugin-version.json'), JSON.stringify({ pluginVersion: '1.0.0' }));
  await writeFile(path.join(client, 'example.dll'), Buffer.alloc(128 * 1024));
  const packed = await exec(process.execPath, [publish, '--pack-only', '--output-dir', dir,
    '--client-dir', client, '--server-dir', path.join(dir, 'server')], {
    env: { ...process.env, PLATFORM_PUBLISH_LAUNCHER: 'true' }, maxBuffer: 8192
  });
  assert.equal(JSON.parse(packed.stdout).skipped, 'pack-only');

  const portable = path.join(dir, 'Portable & Test');
  const entries = await extractZipFile(zip, portable);
  for (const { name } of entries) {
    assert.doesNotMatch(name, /node_modules|LauncherStub|\/test\/|apps\/(web|agent)\/|apps\/api\/src\/server\.js/);
  }
  assert.equal(JSON.parse(await readFile(path.join(portable, 'launcher-version.json'))).version, LAUNCHER_VERSION);
  const exe = path.join(portable, 'ModPlatformLauncher.exe');
  const gameDir = 'C:\\My Games\\7 Days & Mods\\';
  const { stdout } = await exec(exe, ['discover', '--game-dir', gameDir]);
  assert.equal(JSON.parse(stdout).gameDir, gameDir);
  assert.equal(JSON.parse(stdout).version, LAUNCHER_VERSION);

  const args = ['join', '', '玩家 "A" & B', 'a\\"b', gameDir];
  await writeFile(path.join(portable, 'apps/launcher/src/cli.js'), 'console.log(JSON.stringify(process.argv.slice(2)))');
  assert.deepEqual(JSON.parse((await exec(exe, args)).stdout), args);
});
