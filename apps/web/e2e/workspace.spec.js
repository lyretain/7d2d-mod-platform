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
        const descriptions = [
          '在营地查看当前天气、气温和风向。',
          '为营地加入可调亮度的油灯和壁灯。',
          '随身携带维修材料，在野外快速修理工具。',
          '调整补给箱的掉落种类和刷新间隔。',
          '为长途探索增加装备收纳空间。',
          '将机械零件组装成可用的工作台。'
        ];
        names.forEach((name, i) => {
          const id = `sample-${i}`;
          const version = `1.${i}.0`;
          draft.stats.artifacts[String(i).repeat(64)] = 128 + i * 73;
          draft.mods[id] = { id, name, versions: {
            [version]: { version, createdAt: `2026-01-0${6 - i}T12:00:00.000Z`,
              gameVersions: [versions.serverGameVersion], artifactSha: String(i).repeat(64),
              installRoots: [id], artifactSize: (i + 1) * 524288, author: 'Outpost', containsDll: i === 5,
              description: descriptions[i], installSide: i === 3 ? 'server' : i === 0 ? 'client' : 'both', requiresRestart: i === 5 }
          } };
        });
      });
      await use({ url, password, store });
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
  if (target === '/workshop' && page.viewportSize().width > 1000) await preview(page, 'hordepin-login');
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

test('publish a pack, open its active release and register a server', async ({ page, platform }) => {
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
  await page.getByRole('link', { name: '返回列表' }).click();
  await expect(page.locator('.resource-row')).toContainText('Pack 已发布');
  await page.locator('nav a[href="/servers"]').click();
  await page.locator('.resource-toolbar .btn-primary').click();
  await page.locator('#server-name').fill('山谷营地');
  await page.locator('#server-pack').selectOption(packId);
  await page.locator('#server-addresses').fill('valley.example.test:26900');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('#server-id')).toHaveValue(/^srv_/);
  await expect(page.getByRole('heading', { name: '危险操作' })).toBeVisible();
  await expect(page.locator('main form .btn-danger')).toHaveCount(0);
  await page.getByRole('link', { name: '返回列表' }).click();
  await expect(page.locator('.resource-row')).toContainText('山谷营地');
  await expect(page.locator('.resource-badge')).toHaveText('离线');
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

test('workshop sorting, filters, persistent view and upload shortcut', async ({ page, platform }) => {
  await signIn(page, platform);
  const rows = page.locator('.mod-entry');
  await expect(rows).toHaveCount(6);
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.getByRole('button', { name: '下载排行' }).click();
  await expect(rows.first()).toContainText('机械工作台');
  await page.getByRole('button', { name: '最近更新' }).click();
  await expect(rows.first()).toContainText('荒原气象站');
  const filters = page.getByRole('button', { name: '筛选', exact: true });
  await filters.click();
  await page.locator('#filter-side').selectOption('server');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('废土补给');
  await filters.click();
  await page.getByRole('button', { name: '服务端', exact: true }).click();
  await expect(rows).toHaveCount(6);
  await page.getByRole('button', { name: '列表视图' }).click();
  await page.reload();
  await expect(page.locator('.mod-entry.list')).toHaveCount(6);
  await page.getByRole('link', { name: '上传模组' }).click();
  await expect(page.locator('#mod-name')).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.locator('.resource-row')).toHaveCount(6);
  await expect(page.locator('#mod-name')).toBeHidden();
});

test('login feedback, password reveal and form switching', async ({ page, platform }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(`${platform.url}/signin`);
  await page.locator('#login-user').fill('operator');
  await page.locator('#login-pass').fill('incorrect');
  await page.getByRole('button', { name: '显示密码' }).click();
  await expect(page.locator('#login-pass')).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: '隐藏密码' }).click();
  await page.locator('#login-pass').press('Enter');
  await expect(page.getByRole('alert')).toContainText('用户名或密码不正确');
  await page.getByRole('button', { name: '注册' }).click();
  await expect(page.locator('#reg-user')).toBeFocused();
  await expect(page.getByRole('alert')).toBeHidden();
  await fitsScreen(page);
});

test('mobile selection, return from details and cancel resource forms', async ({ page, platform }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, platform);
  await expect(page.locator('.mod-entry')).toHaveCount(6);
  if (process.env.HORDEPIN_PREVIEW_DIR) await page.getByRole('status').filter({ hasText: '登录成功' }).waitFor({ state: 'hidden', timeout: 8000 });
  await preview(page, 'hordepin-mobile');
  await page.locator('.mod-entry button').first().click();
  await page.getByRole('button', { name: '加入挑选', exact: true }).click();
  await page.getByRole('link', { name: '返回列表' }).click();
  await page.getByRole('button', { name: '已选 1 项' }).click();
  await expect(page.locator('#selection-items')).toBeVisible();
  await fitsScreen(page);
  await page.getByRole('button', { name: '清空', exact: true }).click();
  await expect(page.locator('.selection-dock')).toBeHidden();
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 720 });
    await fitsScreen(page);
  }
  await page.setViewportSize({ width: 812, height: 375 });
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await fitsScreen(page);
  await page.setViewportSize({ width: 375, height: 812 });
  for (const [route, field] of [['mods', '#mod-name'], ['packs', '#pack-name'], ['servers', '#server-name']]) {
    await page.goto(`${platform.url}/${route}`);
    await page.locator('.resource-toolbar .btn-primary').click();
    await expect(page.locator(field)).toBeVisible();
    await expect(page.locator('.workspace-list')).toBeHidden();
    await fitsScreen(page);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('.workspace-list')).toBeVisible();
    await fitsScreen(page);
  }
});

test('choice sizing, multi-selection, keyboard focus and the styled select picker', async ({ page, platform }) => {
  await signIn(page, platform, '/mods');
  await page.locator('.resource-toolbar .btn-primary').click();
  const generic = page.locator('#mod-games').locator('..').getByRole('checkbox');
  await expect(generic).toBeVisible();
  const choices = page.locator('main input[type=checkbox]');
  for (const width of [1366, 375, 320]) {
    await page.setViewportSize({ width, height: 812 });
    const dimensions = await choices.evaluateAll(nodes => nodes.map(el => [el.offsetWidth, el.offsetHeight]));
    expect(dimensions.length).toBeGreaterThanOrEqual(4);
    for (const size of dimensions) expect(size).toEqual([18, 18]);
    if (width < 640) expect(await generic.evaluate(el => el.closest('label').offsetHeight)).toBeGreaterThanOrEqual(44);
    await fitsScreen(page);
  }
  await generic.focus();
  await page.keyboard.press('Space');
  await expect(generic).toBeChecked();
  await expect(generic).toHaveCSS('outline-style', 'solid');
  await expect(generic).toHaveCSS('background-color', 'rgb(246, 181, 71)');
  const deps = page.locator('.choice-list input[type=checkbox]');
  await deps.nth(0).check();
  await deps.nth(1).check();
  await deps.nth(0).uncheck();
  await expect(deps.nth(1)).toBeChecked();
  const select = page.locator('#mod-side');
  await expect(select).toHaveCSS('border-radius', '8px');
  await expect(select).toHaveCSS('font-size', '16px');
  await page.setViewportSize({ width: 1366, height: 820 });
  await expect(select).toHaveCSS('min-height', '44px');
  if (process.env.HORDEPIN_PREVIEW_DIR) await page.getByRole('status').filter({ hasText: '登录成功' }).waitFor({ state: 'hidden', timeout: 8000 });
  await select.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await select.click();
  if (await page.evaluate(() => CSS.supports('appearance: base-select') && CSS.supports('selector(select::picker(select))'))) {
    await expect(select).toHaveCSS('appearance', 'base-select');
    await expect(page.locator('#mod-side:open')).toHaveCount(1);
    await preview(page, 'hordepin-form-picker');
  }
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(select).toHaveValue('server');
  await page.setViewportSize({ width: 320, height: 812 });
  await select.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await fitsScreen(page);
  await preview(page, 'hordepin-form-mobile');
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(generic).toHaveCSS('appearance', 'auto');
  await expect(generic).toBeChecked();
});

test('number controls enforce limits, tooltip dismisses and legacy controls use the same styles', async ({ page, platform }) => {
  await signIn(page, platform, '/account/invite');
  const uses = page.locator('#invite-uses');
  const minus = page.getByRole('button', { name: '减少可用次数' });
  const plus = page.getByRole('button', { name: '增加可用次数' });
  await expect(minus).toBeDisabled();
  await plus.click();
  await expect(uses).toHaveValue('2');
  await uses.fill('100');
  await expect(plus).toBeDisabled();
  await minus.click();
  await expect(uses).toHaveValue('99');
  await uses.press('ArrowDown');
  await expect(uses).toHaveValue('98');
  await page.locator('#nav-trigger').hover();
  await expect(page.getByRole('tooltip')).toHaveText('切换导航');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden();
  await page.setViewportSize({ width: 320, height: 740 });
  await fitsScreen(page);
  await page.goto(`${platform.url}/legacy`);
  await page.locator('[data-tab="mods"]').click();
  const legacy = page.locator('#genericGameVersion');
  await expect(legacy).toHaveCSS('width', '18px');
  await legacy.check();
  await expect(legacy).toHaveCSS('background-color', 'rgb(246, 181, 71)');
  await page.locator('[data-tab="account"]').click();
  await expect(page.locator('#inviteRole')).toHaveCSS('min-height', '44px');
  await page.getByRole('button', { name: '增加可用次数' }).click();
  await expect(page.locator('#inviteUses')).toHaveValue('2');
});

test('searching a long pack list keeps the selected value; Escape clears search before closing a dialog', async ({ page, platform }) => {
  await platform.store.mutate(draft => {
    for (let i = 0; i < 12; i++) {
      const id = `pack-${i}`;
      draft.packs[id] = { id, name: `Camp ${i}`, entries: [], gameVersion: versions.serverGameVersion };
    }
  });
  await signIn(page, platform);
  await page.getByRole('button', { name: '加入挑选 营地照明' }).click();
  await page.getByRole('button', { name: '创建新 Pack' }).click();
  const publish = page.getByRole('switch');
  await expect(publish).toBeChecked();
  await publish.press('Space');
  await expect(publish).not.toBeChecked();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '加入已有 Pack' }).click();
  const dialog = page.getByRole('dialog');
  const search = dialog.getByRole('searchbox');
  const packs = dialog.getByRole('combobox');
  await search.fill('Camp 11');
  await search.press('Enter');
  await expect(packs).toHaveValue('pack-11');
  await search.fill('not found');
  await expect(dialog.getByRole('status')).toHaveText('没有匹配的结果');
  await expect(packs).toHaveValue('pack-11');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(dialog).toBeVisible();
  await search.press('Escape');
  await expect(dialog).toBeHidden();
  await page.goto(`${platform.url}/legacy`);
  await page.locator('[data-tab="servers"]').click();
  const legacySearch = page.locator('#serverPackId-search');
  await legacySearch.fill('pack-11');
  // Exercise the same two responses as showTab('servers'), deliberately
  // completing them between typing the query and confirming the match.
  await page.evaluate(() => window.loadServers({ silent: true }));
  await expect(legacySearch).toHaveValue('pack-11');
  await page.evaluate(() => window.loadPacks({ silent: true }));
  await expect(legacySearch).toHaveValue('pack-11');
  await expect(page.locator('#serverPackId option:not([hidden]):not([value=""])')).toHaveCount(1);
  await legacySearch.press('Enter');
  await expect(page.locator('#serverPackId')).toHaveValue('pack-11');
  await expect(legacySearch).toHaveValue('');
  await expect(page.locator('#serverPackId option[hidden]')).toHaveCount(0);
  await page.evaluate(() => window.loadPacks({ silent: true }));
  await expect(page.locator('#serverPackId')).toHaveValue('pack-11');
});
