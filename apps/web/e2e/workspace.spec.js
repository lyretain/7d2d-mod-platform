import { test as base, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import versions from '../../../project-versions.json' with { type: 'json' };
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../../api/src/app.js';
import { JsonStore } from '../../api/src/store.js';
import { SigningService } from '../../api/src/signing.js';

// Run the production SPA and the real API together, never the user's database.
const test = base.extend({
  platform: async ({ page }, use) => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'hordepin-browser-'));
    const store = new JsonStore(path.join(dataDir, 'state', 'database.json'));
    const signing = new SigningService({ dataDir });
    const server = createServer();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    try {
      await Promise.all([store.init(), signing.init()]);
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      const url = `http://127.0.0.1:${server.address().port}`;
      const token = randomUUID();
      const password = randomUUID();
      server.on('request', createApp({ store, signing, dataDir, publicBaseUrl: url, adminToken: token }));
      const setup = await page.request.post(`${url}/api/v1/setup`, { data: { token, username: 'operator', password } });
      expect(setup.ok()).toBeTruthy();
      await store.mutate(draft => {
        const names = ['荒原气象站', '营地照明', '便携工具箱', '废土补给', '远行背包', '机械工作台'];
        names.forEach((name, i) => {
          const id = `sample-${i}`;
          const version = `1.${i}.0`;
          draft.mods[id] = { id, name, versions: {
            [version]: { version, gameVersions: [versions.serverGameVersion], artifactSha: String(i).repeat(64),
              installRoots: [id], artifactSize: (i + 1) * 524288, author: 'Outpost', containsDll: false, requiresRestart: false }
          } };
        });
      });
      await use({ url, password });
      expect(errors).toEqual([]);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await store.queue;
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});

async function preview(page, name) {
  if (process.env.HORDEPIN_PREVIEW_DIR) {
    await page.screenshot({ path: path.join(process.env.HORDEPIN_PREVIEW_DIR, `${name}.png`) });
  }
}

async function signIn(page, platform, target = '/workshop') {
  await page.goto(platform.url + target);
  await expect(page.locator('#login-user')).toBeVisible();
  if (target === '/workshop') await preview(page, 'hordepin-login');
  await page.locator('#login-user').fill('operator');
  await page.locator('#login-pass').fill(platform.password);
  await page.locator('#login-pass').press('Enter');
  await expect(page).toHaveURL(platform.url + target);
}

async function fitsScreen(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

test('catalog request budget, selection, language and deep links', async ({ page, platform }) => {
  const reads = [];
  page.on('request', req => { if (req.method() === 'GET') reads.push(new URL(req.url()).pathname); });
  await signIn(page, platform);
  await expect(page.locator('.mod-entry')).toHaveCount(6);
  expect(reads.filter(p => p === '/api/v1/mods')).toHaveLength(1);
  expect(reads).not.toContain('/api/v1/packs');
  expect(reads).not.toContain('/admin-i18n.js');
  if (process.env.HORDEPIN_PREVIEW_DIR) await page.getByRole('status').filter({ hasText: '登录成功' }).waitFor({ state: 'hidden', timeout: 8000 });
  await preview(page, 'hordepin-workshop');
  await page.getByRole('searchbox').fill('照明');
  await expect(page.locator('.mod-entry')).toHaveCount(1);
  await page.getByRole('button', { name: '加入挑选 营地照明' }).click();
  await page.getByRole('button', { name: '创建新 Pack' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.locator('.mod-entry button').first().click();
  await expect(page.getByRole('heading', { name: '营地照明' })).toBeVisible();
  await page.getByRole('link', { name: '返回列表' }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('照明');
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await expect(page.locator('h1')).toHaveText('Workshop');
  await page.locator('#nav-trigger').click();
  await page.reload();
  await expect(page.locator('#nav-trigger')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('h1')).toHaveText('Workshop');
  await fitsScreen(page);
});

test('publish a pack through the workshop and open its active release', async ({ page, platform }) => {
  await signIn(page, platform);
  await page.getByRole('button', { name: '加入挑选 营地照明' }).click();
  await page.getByRole('button', { name: '创建新 Pack' }).click();
  const published = page.waitForResponse(response =>
    response.request().method() === 'POST' && response.url().endsWith('/releases'), { timeout: 8000 });
  await page.getByRole('dialog').locator('.btn-primary').click();
  const response = await published;
  expect(response.status()).toBe(201);
  const { packId } = await response.json();
  const latest = await page.request.get(`${platform.url}/api/v1/public/packs/${packId}/latest`);
  expect((await latest.json()).mods.map(mod => mod.id)).toEqual(['sample-1']);
  await page.goto(`${platform.url}/packs/${packId}/contents`);
  await expect(page).toHaveURL(`${platform.url}/packs/${packId}`);
  await expect(page.locator('.workspace-split section input').first()).toHaveValue('营地照明');
});

test('an ordinary account does not see management-only actions or enter restricted routes', async ({ page, platform }) => {
  const registered = await page.request.post(`${platform.url}/api/v1/auth/register`, {
    data: { username: 'reader', password: platform.password }
  });
  expect(registered.ok()).toBeTruthy();
  await page.goto(`${platform.url}/signin`);
  await page.locator('#login-user').fill('reader');
  await page.locator('#login-pass').fill(platform.password);
  await page.locator('#login-pass').press('Enter');
  await expect(page.locator('.mod-entry')).toHaveCount(6);
  await expect(page.locator('nav a[href="/mods"], nav a[href="/ops"], .mod-entry .icon-button')).toHaveCount(0);
  await page.goto(`${platform.url}/ops/users`);
  await expect(page).toHaveURL(`${platform.url}/workshop`);
  await page.goto(`${platform.url}/account/invite`);
  await expect(page.locator('main .workspace-list button')).toHaveCount(2);
  await expect(page.locator('main input[type="password"]')).toHaveCount(0);
});

test('mobile drawer, operation tabs, details and page width', async ({ page, platform }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const reads = [];
  page.on('request', req => reads.push(new URL(req.url()).pathname));
  await signIn(page, platform, '/ops/audit');
  await expect.poll(() => reads.includes('/api/v1/admin/audit')).toBe(true);
  expect(reads).not.toContain('/api/v1/admin/stats');
  await page.locator('#nav-trigger').click();
  await expect(page.locator('#nav-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#nav-trigger')).toBeFocused();
  for (const route of ['mods', 'packs', 'servers', 'account', 'about', 'workshop']) {
    await page.locator('#nav-trigger').click();
    await page.locator(`nav a[href="/${route}"]`).click();
    await expect(page).toHaveURL(`${platform.url}/${route}`);
    await expect(page.locator('#workspace-nav')).toBeHidden();
    await fitsScreen(page);
  }
  await page.locator('.mod-entry button').first().click();
  await expect(page.getByRole('link', { name: '返回列表' })).toBeVisible();
  await expect(page.getByRole('searchbox')).toBeHidden();
  await fitsScreen(page);
});
