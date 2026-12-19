import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { createObjectStore } from '../src/objects.js';
import { PostgresStore } from '../src/store-pg.js';
import { JsonStore } from '../src/store.js';

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hordepin-storage-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('JSON persistence failure leaves the last committed state visible and the queue usable', async (t) => {
  const file = path.join(await tempDir(t), 'database.json');
  const store = new JsonStore(file);
  await store.init();
  const blocked = `${file}.${process.pid}.tmp`;
  await mkdir(blocked);
  await assert.rejects(store.mutate((draft) => { draft.settings.distributionPaused = true; }));
  assert.equal(store.snapshot().settings.distributionPaused, false);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).settings.distributionPaused, false);
  await rm(blocked, { recursive: true });
  await store.mutate((draft) => { draft.maintenance.enabled = true; });
  const reopened = new JsonStore(file);
  await reopened.init();
  assert.equal(reopened.snapshot().settings.distributionPaused, false);
  assert.equal(reopened.snapshot().maintenance.enabled, true);
});

test('JSON hydration repairs stale zero-failure conclusions and retains legacy failure counts', async (t) => {
  const file = path.join(await tempDir(t), 'database.json');
  await writeFile(file, JSON.stringify({ fingerprints: {
    ok: { count: 10, failCount: 0, successCount: 10, conclusion: 'suspected' },
    legacy: { count: 8 },
    dismissed: { count: 8, failCount: 8, dismissed: true }
  } }));
  const store = new JsonStore(file);
  await store.init();
  const { ok, legacy, dismissed } = store.snapshot().fingerprints;
  assert.equal(ok.conclusion, 'unknown');
  assert.equal(legacy.failCount, 8);
  assert.equal(legacy.conclusion, 'confirmed');
  assert.equal(dismissed.conclusion, 'unknown');
});

test('Postgres API reads check version and never replace a newer snapshot with a late reply', async (t) => {
  const store = new PostgresStore('postgres://localhost/test');
  let version = 0;
  let payloads = 0;
  let queries = 0;
  let delay;
  store.pool.query = async (sql, [known]) => {
    assert.match(sql, /CASE WHEN version > \$1 THEN data/);
    queries++;
    const row = { version: String(version), data: null };
    if (version > known) {
      payloads++;
      row.data = JSON.stringify({ settings: { distributionPaused: version === 1 } });
    }
    if (delay) await delay;
    return { rows: [row] };
  };
  await store.refresh();
  const server = createServer(createApp({ store, dataDir: await tempDir(t), publicBaseUrl: 'http://localhost' }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  await (await fetch(`${base}/health/live`)).json();
  assert.equal(queries, 1);
  assert.equal((await (await fetch(`${base}/status`)).json()).distributionPaused, false);
  assert.equal(queries, 2);
  assert.equal(payloads, 1);
  version = 1;
  const pending = Promise.withResolvers();
  delay = pending.promise;
  const slow = store.refresh();
  delay = null;
  assert.equal((await fetch(`${base}/api/v1/public/packs/test/latest`)).status, 503);
  version = 2;
  assert.equal((await (await fetch(`${base}/status`)).json()).distributionPaused, false);
  pending.resolve();
  await slow;
  assert.equal(store.version, 2);
  assert.equal(store.snapshot().settings.distributionPaused, false);
});

test('Postgres only publishes drafts after COMMIT succeeds', async () => {
  const store = new PostgresStore('postgres://localhost/test');
  const row = { data: '{}', version: '4' };
  store.pool.query = async () => ({ rows: [row] });
  await store.refresh();
  let fail = true;
  store.pool.transaction = async (fn) => {
    const result = await fn({
      async query(sql, params) {
        if (sql.endsWith('FOR UPDATE')) return { rows: [row] };
        assert.match(sql, /^UPDATE platform_state/);
        assert.equal(params[1], 5);
        assert.equal(JSON.parse(params[0]).maintenance.enabled, true);
      }
    });
    assert.equal(store.snapshot().maintenance.enabled, false);
    if (fail) throw new Error('commit failed');
    return result;
  };
  const write = () => store.mutate((draft) => { draft.maintenance.enabled = true; return 'saved'; });
  await assert.rejects(write(), /commit failed/);
  assert.equal(store.version, 4);
  assert.equal(store.snapshot().maintenance.enabled, false);
  fail = false;
  assert.equal(await write(), 'saved');
  assert.equal(store.version, 5);
  assert.equal(store.snapshot().maintenance.enabled, true);
});

test('S3 PUT sends a signed, fixed-length stream and propagates upload failures', async (t) => {
  const dataDir = await tempDir(t);
  const source = path.join(dataDir, 'archive.zip');
  const bytes = Buffer.alloc(512 * 1024 + 1, 17);
  const sha = createHash('sha256').update(bytes).digest('hex');
  await writeFile(source, bytes);
  const objects = createObjectStore({
    dataDir, s3: { endpoint: 'https://s3.invalid', bucket: 'test', accessKey: 'test', secretKey: 'test' }
  });
  let status = 200;
  t.mock.method(globalThis, 'fetch', async (url, { method, body, headers, duplex }) => {
    assert.equal(url, `https://s3.invalid/test/objects/${sha}`);
    assert.equal(method, 'PUT');
    assert.equal(duplex, 'half');
    assert.equal(typeof body.pipe, 'function');
    assert.equal(headers['x-amz-content-sha256'], sha);
    assert.equal(headers['content-length'], String(bytes.length));
    assert.match(headers.authorization, /^AWS4-HMAC-SHA256 /);
    const hash = createHash('sha256');
    for await (const chunk of body) hash.update(chunk);
    assert.equal(hash.digest('hex'), sha);
    return new Response(null, { status });
  });
  assert.equal((await objects.put(sha, source)).stored, 's3+local');
  status = 503;
  await assert.rejects(objects.put(sha, path.join(objects.localDir, sha)), /S3 PUT failed \(503\)/);
});
