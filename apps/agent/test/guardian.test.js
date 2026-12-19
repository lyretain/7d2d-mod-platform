import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SigningService } from '../../api/src/signing.js';
import { sha256 } from '../../api/src/util.js';
import { buildStoredZip } from '../../updater/src/zip.js';
import { loadLastGood, syncDedicatedServer } from '../src/server-sync.js';
import { nextRestart, runGuardian } from '../src/supervisor.js';

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'guardian-test-'));
  const signing = new SigningService({ dataDir: dir });
  await signing.init();
  const api = { events: [], requests: 0, zip: buildStoredZip({ 'Example/mod.txt': 'example' }) };
  const server = createServer(async (req, res) => {
    if (req.url === '/api/v1/diagnostics') {
      let body = '';
      for await (const chunk of req) body += chunk;
      api.events.push(JSON.parse(body));
      return res.writeHead(202).end();
    }
    if (req.url === '/api/v1/public-key') return res.end(JSON.stringify(signing.publicJwk()));
    if (req.url === '/example.zip') return res.end(api.zip);
    if (req.url === '/ready') {
      api.ready();
      return res.end();
    }
    if (req.url.endsWith('/latest')) {
      api.requests++;
      api.onManifest?.();
      if (!api.offline) {
        const manifest = await signing.signObject({
          packId: 'test', packVersion: api.requests, gameVersion: '3.2.0', mods: [{
            id: 'example', version: '1', sha256: sha256(api.zip), size: api.zip.length,
            url: `${api.config.baseUrl}/example.zip`, installRoots: ['Example']
          }]
        });
        return res.end(JSON.stringify(manifest));
      }
    }
    res.writeHead(500).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  api.config = {
    baseUrl: `http://127.0.0.1:${server.address().port}`, modsDir: path.join(dir, 'Mods'),
    side: 'server', gameVersion: '3.2.0', packId: 'test', command: process.execPath, args: ['-e', 'process.exit(0)']
  };
  api.control = path.join(api.config.modsDir, '.modplatform');
  return api;
}

test('default policy returns the child exit code; clean exits and spawn errors each report once', async (t) => {
  const { config, events } = await fixture(t);
  assert.equal(await runGuardian({ ...config, args: ['-e', 'process.exit(7)'] }), 7);
  assert.equal(await runGuardian({ ...config, restartPolicy: 'on-failure' }), 0);
  assert.equal(await runGuardian({ ...config, command: path.join(config.modsDir, 'missing.exe') }), 1);
  assert.deepEqual(events.map((event) => event.stage), ['process_exit', 'successful_session', 'process_start']);
  await assert.rejects(runGuardian({ ...config, restartPolicy: 'always' }), /restartPolicy/);
  await assert.rejects(runGuardian({ ...config, maxRestartFailures: 0 }), /maxRestartFailures/);
});

test('backoff is capped and a minute of uptime resets the consecutive failure count', () => {
  assert.deepEqual(nextRestart(0, 0, 3), { failures: 1, delayMs: 1000 });
  assert.deepEqual(nextRestart(1, 59_999, 3), { failures: 2, delayMs: 2000 });
  assert.equal(nextRestart(2, 59_999, 3), null);
  assert.deepEqual(nextRestart(2, 60_000, 3), { failures: 0, delayMs: 1000 });
  assert.equal(nextRestart(10, 100, 20).delayMs, 30_000);
});

test('each restart syncs the current pack and reports a new session until the rapid failure limit', async (t) => {
  const api = await fixture(t);
  const code = await runGuardian({
    ...api.config, syncBeforeStart: true, restartPolicy: 'on-failure', maxRestartFailures: 2,
    args: ['-e', 'process.exit(9)']
  });
  assert.equal(code, 9);
  assert.equal(api.requests, 2);
  assert.deepEqual(api.events.map((event) => event.packVersion), [1, 2]);
  assert.notEqual(api.events[0].sessionId, api.events[1].sessionId);
  assert.notEqual(api.events[0].startedAt, api.events[1].startedAt);
});

test('sync failure only starts an explicitly allowed, matching local installation', async (t) => {
  const api = await fixture(t);
  const config = { ...api.config, syncBeforeStart: true, allowStartOnSyncFailure: true };
  api.offline = true;
  assert.equal(await runGuardian(config), 1);
  api.offline = false;
  const { state } = await syncDedicatedServer(config);
  api.offline = true;
  assert.equal(await runGuardian({ ...config, allowStartOnSyncFailure: false }), 1);
  assert.equal(await runGuardian(config), 0);
  assert.deepEqual(api.events.map((event) => event.stage), ['server_sync', 'server_sync', 'server_sync', 'successful_session']);
  assert.equal(api.events.at(-1).packVersion, state.packVersion);
  for (const change of [{ packId: 'other' }, { packId: undefined }, { gameVersion: 'other' }, { packVersion: 99 }, { publicKey: 'invalid' }]) {
    assert.equal(await loadLastGood({ ...config, ...change }), null);
  }
  for (const file of ['transaction.json', 'plugin-transaction.json', 'plugin-pending.json']) {
    const journal = path.join(api.control, file);
    await writeFile(journal, '{}');
    assert.equal(await loadLastGood(config), null);
    await rm(journal);
  }
  const stateFile = path.join(api.control, 'state.json');
  await writeFile(stateFile, JSON.stringify({ ...state, packVersion: 99 }));
  assert.equal(await loadLastGood(config), null);
  await writeFile(stateFile, JSON.stringify(state));
  const manifestFile = path.join(api.control, 'last-good-manifest.json');
  const manifest = await readFile(manifestFile, 'utf8');
  await writeFile(manifestFile, JSON.stringify({ ...JSON.parse(manifest), name: 'changed' }));
  assert.equal(await loadLastGood(config), null);
  await writeFile(manifestFile, manifest);
  assert.deepEqual(await loadLastGood(config), state);
  await rm(path.join(config.modsDir, 'Example'), { recursive: true });
  assert.equal(await loadLastGood(config), null);
});

test('pre-sync does not create a second control directory before game migration', async (t) => {
  const api = await fixture(t);
  await mkdir(path.join(api.config.modsDir, 'ModPlatformServer', '.modplatform'), { recursive: true });
  await assert.rejects(syncDedicatedServer(api.config), { code: 'LEGACY_STATE' });
  await assert.rejects(stat(api.control), { code: 'ENOENT' });
  assert.equal(api.requests, 0);
});

test('shutdown during sync prevents startup without recording a sync failure', async (t) => {
  const api = await fixture(t);
  const shutdown = new AbortController();
  api.onManifest = () => shutdown.abort('SIGINT');
  const code = await runGuardian({
    ...api.config, syncBeforeStart: true, restartPolicy: 'on-failure'
  }, shutdown.signal);
  assert.equal(code, 0);
  assert.equal(api.requests, 1);
  assert.deepEqual(api.events, []);
  await assert.rejects(readFile(path.join(api.control, 'restart-breaker.json')), { code: 'ENOENT' });
});

test('shutdown stops a running child without a crash report or restart', async (t) => {
  const api = await fixture(t);
  const shutdown = new AbortController();
  let starts = 0;
  api.ready = () => {
    starts++;
    shutdown.abort('SIGTERM');
  };
  const code = await runGuardian({
    ...api.config, restartPolicy: 'on-failure', maxRestartFailures: 2,
    args: ['-e', `setTimeout(() => process.exit(8), 5000); fetch('${api.config.baseUrl}/ready')`]
  }, shutdown.signal);
  assert.equal(code, 0);
  assert.equal(starts, 1);
  assert.deepEqual(api.events, []);
});

test('sync failures cool down separately from child crashes', async (t) => {
  const api = await fixture(t);
  const breaker = path.join(api.control, 'restart-breaker.json');
  const config = { ...api.config, maxRestartFailures: 1 };
  api.offline = true;
  await assert.rejects(syncDedicatedServer(config), /Manifest request failed/);
  await assert.rejects(syncDedicatedServer(config), /circuit breaker/);
  assert.equal(api.requests, 1);
  await writeFile(breaker, JSON.stringify({ failures: 1, lastFailureAt: new Date(0).toISOString() }));
  await assert.rejects(syncDedicatedServer(config), /Manifest request failed/);
  assert.equal(JSON.parse(await readFile(breaker, 'utf8')).failures, 1);
});
