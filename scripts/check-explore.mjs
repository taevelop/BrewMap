import { cafeMapLinks, cafeSearchQuery, placeUrl } from '../src/place-links.js';
import { replacedCafes } from '../src/records.js';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const port = 37182;
const base = 'http://127.0.0.1:' + port;
const accounts = process.env.NEXT_PUBLIC_ENABLE_ACCOUNTS === 'true';
const server = spawn(
  process.execPath,
  [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(port)],
  { stdio: 'inherit', windowsHide: true },
);
let browser;
try {
  browser = await chromium.launch({ channel: process.env.BREWMAP_BROWSER || 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on('console', (e) => {
    if (e.type() === 'error') console.error(e.text());
  });
  page.setDefaultTimeout(4500);
  await page.route('**/*', (r) =>
    r.request().url().startsWith(base) ||
    (process.env.BREWMAP_MAP_QA &&
      /^https:\/\/((www|tile)\.openstreetmap|tiles\.openfreemap)\.org\//.test(r.request().url()))
      ? r.continue()
      : r.fulfill({ status: 204 }),
  );
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(base)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  const ready = async () => {
    await page.waitForSelector('#list .row');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  };
  const click = (s) => page.locator(s).first().click();
  const actual = JSON.parse(await readFile('data/public-cafes.json', 'utf8'));
  {
    const ids = new Set();
    let direct = 0;
    for (const cafe of actual) {
      assert(!ids.has(cafe.id));
      ids.add(cafe.id);
      for (const [key, href] of Object.entries(cafeMapLinks(cafe))) {
        if (placeUrl(key, href)) {
          assert.equal(href, cafe.links[key]);
          direct++;
        } else {
          const query = cafeSearchQuery(cafe);
          assert(decodeURIComponent(href).endsWith(query));
          assert.match(query, /^(부산|서울) \S+[구군] \S/);
        }
      }
    }
    console.log('PASS map destinations', direct, 'direct', actual.length * 3 - direct, 'search');
    await page.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: actual } }), { times: 1 });
    await page.goto(base);
    await ready();
    if (process.env.BREWMAP_MAP_QA) await page.waitForLoadState('networkidle', { timeout: 20000 });
    await page.screenshot({ animations: 'disabled', path: '.next/public-catalog.png' });
    assert.match(await page.locator('#count-line').innerText(), new RegExp('^' + actual.length + '곳'));
    assert.equal(await page.locator('.dist-dot-layer circle').count(), actual.length);
    const sample = actual.find((c) => c.links.kakao?.startsWith('https://place.map.kakao.com/'));
    await page.fill('#search', sample.name);
    await click('[data-id="' + sample.id + '"]');
    assert.equal(await page.locator('#d-map-links a').nth(1).getAttribute('href'), sample.links.kakao);
    console.log('PASS public dataset', actual.length);
  }
  await page.route('**/api/cafes', (r) => r.fulfill({ status: 503, json: { error: 'test offline' } }));
  await page.goto(base);
  await ready();
  assert.equal(await page.locator('.dist-dot-layer circle').count(), actual.length);
  assert.equal(await page.locator('.dist-land').count(), 17);
  await click('.dist-cluster:has-text("서울") .city-label');
  assert.equal(await page.locator('.dist-land').count(), 25);
  assert.equal(await page.locator('.dist-land:not(.tier-2, .tier-3)').count(), 0);
  assert.equal(
    await page.locator('.dist-surroundings').evaluate((el) => getComputedStyle(el).pointerEvents),
    'none',
  );
  assert.equal(await page.locator('.dist-river-layer').getAttribute('clip-path'), 'url(#river-clip)');
  assert.equal(await page.locator('.street-layer svg').count(), 0);
  await page.screenshot({ animations: 'disabled', path: '.next/seoul-city.png' });
  assert.equal(
    await page.locator('.dist-dot-layer circle').count(),
    actual.filter((c) => c.city === 'seoul').length,
  );
  await page.locator('#area-row button').filter({ hasText: '서촌' }).click();
  assert.equal(await page.locator('#dist-map-wrap').getAttribute('data-level'), 'street');
  if (process.env.BREWMAP_MAP_QA) {
    await page.waitForSelector('.street-loaded .street-building', { timeout: 20000 });
    await page.waitForSelector('.street-loaded .street-road');
    assert.equal(await page.locator('#tile-status').isVisible(), false);
  } else await page.waitForSelector('#tile-status');
  await page.fill('#search', '인텔리젠시아');
  assert.match(await page.locator('#list').innerText(), /인텔리젠시아 커피 서촌/);
  await click('#search-clear');
  if (process.env.BREWMAP_MAP_QA) await page.waitForLoadState('networkidle', { timeout: 20000 });
  await page.screenshot({ animations: 'disabled', path: '.next/seoul.png' });
  await click('#map-back');
  assert.equal(await page.locator('.street-layer svg').count(), 0);
  assert.equal(await page.locator('#tile-status').isVisible(), false);
  await click('#map-back');
  await click('#city-row [data-key=부산]');
  assert.equal(await page.locator('.dist-land').count(), 16);
  assert.equal(
    await page.locator('.dist-surroundings').evaluate((el) => getComputedStyle(el).pointerEvents),
    'none',
  );
  assert.equal(await page.locator('.dist-river-layer').getAttribute('clip-path'), 'url(#river-clip)');
  await page.screenshot({ animations: 'disabled', path: '.next/mobile.png' });
  await page.locator('#area-row button').filter({ hasText: '전포' }).click();
  if (process.env.BREWMAP_MAP_QA)
    await page.waitForSelector('.street-loaded .street-main', { timeout: 20000 });
  await click('#map-back');
  await click('#map-expand-btn');
  await click('#map-zoom-in');
  await click('#map-expand-btn');
  await page.fill('#search', '에어리커피');
  await click('#list .row');
  const links = page.locator('#d-map-links a');
  assert.equal(await links.count(), 3);
  assert.match(await links.first().getAttribute('href'), /place\/1452367571/);
  assert.deepEqual(await links.allInnerTexts(), [
    '네이버 지도에서 찾기',
    '카카오맵에서 찾기',
    'Google 지도에서 찾기',
  ]);
  assert.deepEqual(await links.evaluateAll((all) => all.map((a) => a.getAttribute('aria-label'))), [
    '네이버 지도에서 찾기: 에어리커피 (새 창)',
    '카카오맵에서 찾기: 에어리커피 (새 창)',
    'Google 지도에서 찾기: 에어리커피 (새 창)',
  ]);
  for (const width of [320, 360, 375, 480, 899, 900]) {
    await page.setViewportSize({ width, height: 812 });
    const clipped = await links.evaluateAll((all) =>
      all.filter((a) => {
        const text = document.createRange();
        text.selectNodeContents(a);
        const box = a.getBoundingClientRect();
        const label = text.getBoundingClientRect();
        return (
          label.left < box.left + 4 || label.right > box.right - 4 || box.left < 0 || box.right > innerWidth || label.height > 24
        );
      }).map((a) => a.textContent),
    );
    assert.deepEqual(clipped, [], 'map buttons fit at ' + width);
    if (width === 360) {
      await page.locator('#d-map-links').scrollIntoViewIfNeeded();
      await page.screenshot({ animations: 'disabled', path: '.next/map-buttons-360.png' });
    }
  }
  await page.setViewportSize({ width: 375, height: 812 });
  assert.match(
    decodeURIComponent(await links.last().getAttribute('href')),
    /부산 중구 에어리커피$/,
  );
  if (process.env.BREWMAP_MAP_QA) {
    await page.waitForFunction(
      () => {
        const images = [...document.querySelectorAll('#d-map img')];
        return images.length > 1 && images.every((img) => img.complete && img.naturalWidth > 0);
      },
      null,
      { timeout: 20000 },
    );
    await page.waitForSelector('.detail-marker[alt="에어리커피 위치"]');
  }
  if (!process.env.BREWMAP_MAP_QA) await page.waitForSelector('#d-map.unavailable [role=status]');
  await page.screenshot({ animations: 'disabled', path: '.next/mobile-detail.png' });
  await click('#d-save');
  await click('#d-visit');
  await page.fill('#d-memo', '내 커피 <test>');
  await click('#d-memo-save');
  await click('#d-close');
  await click('#saved');
  await page.reload();
  await ready();
  assert.equal(await page.locator('#list .row').count(), 1);
  assert.match(await page.locator('#list').innerText(), /내 커피 <test>/);
  await click('[data-tab=visit]');
  assert.equal(await page.locator('#list .row').count(), 1);
  await click('[data-tab=all]');
  await page.fill('#search', '없는커피XYZ');
  await page.waitForSelector('#empty');
  await click('#search-clear');
  await page.context().grantPermissions(['geolocation'], { origin: base });
  await page.context().setGeolocation({ latitude: 35.101829, longitude: 129.036187 });
  await click('#near-btn');
  await page.waitForSelector('#near-btn[aria-pressed=true]');
  assert.match(await page.locator('#list .row').first().innerText(), /에어리커피/);
  await click('#near-btn');
  await click('#more');
  assert.equal(await page.locator('#list .row').count(), 80);
  await click('.dist-cluster');
  await page.waitForSelector('#map-zoom-reset');
  await click('#map-zoom-reset');
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.fill('#search', '에어리커피');
  await click('#list .row');
  if (process.env.BREWMAP_MAP_QA) await page.waitForLoadState('networkidle', { timeout: 20000 });
  await page.screenshot({ animations: 'disabled', path: '.next/desktop.png' });
  await click('#d-close');
  const cafes = ['성수', '연남', '이태원', '을지로', '합정', '중구', '중구'].map((area, i) => ({
    id: 'test-' + i,
    city: i === 6 ? 'busan' : 'seoul',
    area,
    name: area + '커피',
    address: area,
    latitude: i === 6 ? 35.1 : 37.53 + i / 100,
    longitude: i === 6 ? 129 : 127.01 + i / 100,
    capabilities: ['decaf', 'filter_coffee'],
    status: 'active',
  }));
  await page.route('**/api/cafes', (r) => r.fulfill({ json: { cafes } }));
  await page.goto(base);
  await ready();
  assert.equal(await page.locator('#dist-svg image,.street-layer svg').count(), 0);
  if (process.env.BREWMAP_MAP_QA) await page.waitForLoadState('networkidle', { timeout: 20000 });
  if (process.env.BREWMAP_MAP_QA) assert.equal(await page.locator('#tile-status').isVisible(), false);
  await page.screenshot({ animations: 'disabled', path: '.next/combined.png' });
  assert.equal(await page.locator('.dist-cluster').count(), 2);
  await click('#city-row [data-key=서울]');
  assert.equal(await page.locator('#list .row').count(), 6);
  await page.locator('#area-row button').filter({ hasText: '합정' }).click();
  await page.fill('#search', '합정 드립');
  assert.equal(await page.locator('#list .row').count(), 1);
  await page.reload();
  await ready();
  assert.equal(await page.locator('#list .row').count(), 1);
  await click('#list .row');
  assert.match(decodeURIComponent(await links.first().getAttribute('href')), /search\/합정커피$/);
  await click('#d-close');
  await click('#reset-btn');
  assert.equal(await page.locator('#list .row').count(), 7);
  await click('#city-row [data-key=부산]');
  assert.equal(await page.locator('#list .row').count(), 1);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 320, height: 700 });
  await ready();
  await page.screenshot({ animations: 'disabled', path: '.next/dark.png' });
  await page.route('**/auth/v1/logout', (r) => r.fulfill({ status: 204 }));
  await page.route('**/api/saved-cafes', (r) => r.fulfill({ json: { savedCafeIds: ['test-0'] } }));
  await page.route('**/rest/v1/cafe_notes?*', (r) =>
    r.fulfill({ json: [{ cafe_id: 'test-0', memo: 'account', visited_on: '2026-12-01' }] }),
  );
  let note, report;
  await page.route('**/rest/v1/rpc/write_cafe_note', (r) => {
    note = r.request().postDataJSON();
    return r.fulfill({ status: 204 });
  });
  await page.route('**/rest/v1/reports', (r) => {
    report = r.request().postDataJSON();
    return r.fulfill({ status: 201 });
  });
  await page.evaluate(() =>
    localStorage.setItem(
      'brewmap.authSession.v1',
      JSON.stringify({ accessToken: 'test', expiresAt: Date.now() + 60000 }),
    ),
  );
  if (!accounts) {
    // 계정을 켰던 기기에 세션이 남아 있어도 비로그인으로 동작해야 한다.
    const calls = [];
    page.on('request', (r) => {
      if (/auth\/v1|rest\/v1|saved-cafes/.test(r.url())) calls.push(r.url());
    });
    await page.goto(base + '/#access_token=x&refresh_token=y');
    await ready();
    assert.doesNotMatch(page.url(), /access_token/);
    assert.equal(await page.locator('.account-menu').isVisible(), false);
    await click('#list .row');
    assert.equal(await page.locator('#report-this').isVisible(), false);
    assert.doesNotMatch(await page.locator('#record-scope').innerText(), /로그인/);
    await page.fill('#d-memo', 'local');
    await click('#d-memo-save');
    await page.waitForSelector('#d-memo-status:text("메모를 저장했습니다")');
    await click('#d-close');
    await page.fill('#search', '없는커피XYZ');
    await page.waitForSelector('#empty');
    assert.equal(await page.locator('#empty-report-wrap').isVisible(), false);
    await page.goto(base + '/login');
    await ready();
    assert.equal(new URL(page.url()).pathname, '/');
    assert.deepEqual(calls, []);
    assert.equal((await fetch(base + '/api/admin/reports')).status, 401);
    assert.deepEqual(errors, []);
  } else {
    await page.goto(base + '/?tab=saved');
    await ready();
    assert.match(await page.locator('#list').innerText(), /account/);
    await click('#list .row');
    await page.fill('#d-memo', 'updated');
    await click('#d-memo-save');
    await page.waitForSelector('#d-memo-status:text("메모를 저장했습니다")');
    assert.equal(note.val, 'updated');
    await click('#report-this');
    await page.fill('[data-report-detail]', 'changed');
    await click('[data-report-form] button');
    await page.waitForSelector('[data-report-status]:text("접수되었습니다")');
    assert.equal(report.cafe_id, 'test-0');
    await click('.account-menu summary');
    await click('[data-logout-action]');
    await page.waitForSelector('#shell:not([inert])');
    assert.match(await page.locator('#scope').textContent(), /이 기기/);
    assert.doesNotMatch(await page.locator('#list').innerText(), /account|updated/);
    assert.equal((await fetch(base + '/api/admin/reports')).status, 401);
    assert.deepEqual(errors, []);
  }
  {
    // 2.0 이전 저장 목록만 있는 기기. 화면마다 새 저장소에서 시작한다.
    const [duplicate, kept] = [...replacedCafes][0];
    const plain = actual.find((c) => c.id !== kept).id;
    const hidden = 'closed-cafe';
    const old = JSON.stringify([plain, duplicate, hidden]);
    const open = async (path, session) => {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 860 },
        serviceWorkers: 'block',
      });
      const writes = [];
      await context.route('**/*', (r) => {
        const url = r.request().url();
        if (/auth\/v1|rest\/v1|api\/saved-cafes/.test(url) && r.request().method() !== 'GET') writes.push(url);
        if (url.endsWith('/api/cafes')) return r.fulfill({ json: { cafes: actual } });
        if (url.endsWith('/api/saved-cafes')) return r.fulfill({ json: { savedCafeIds: [] } });
        if (url.includes('/rest/v1/cafe_notes')) return r.fulfill({ json: [] });
        return url.startsWith(base) ? r.continue() : r.fulfill({ status: 204 });
      });
      await context.addInitScript(
        ([saved, auth]) => {
          if (localStorage.getItem('test-ready')) return;
          localStorage.setItem('test-ready', '1');
          localStorage.setItem('brewmap.savedCafes.v1', saved);
          if (auth) localStorage.setItem('brewmap.authSession.v1', auth);
        },
        [old, session ? JSON.stringify({ accessToken: 'test', expiresAt: Date.now() + 60000 }) : ''],
      );
      const tab = await context.newPage();
      tab.setDefaultTimeout(4500);
      tab.on('pageerror', (e) => errors.push(e.message));
      await tab.goto(base + path);
      const read = (key) => tab.evaluate((k) => localStorage.getItem(k), key);
      const guest = async () => new Map(JSON.parse(await read('brewmap.guest.v2')));
      return { context, tab, writes, read, guest };
    };

    const home = await open('/?tab=saved');
    await home.tab.waitForSelector('#list .row');
    assert.equal(await home.tab.locator('#list .row').count(), 2);
    assert.equal(await home.tab.locator('#list [data-id="' + kept + '"]').count(), 1);
    assert.equal(await home.read('brewmap.savedCafes.v1'), old);
    await home.tab.locator('#list [data-id="' + plain + '"]').click();
    await home.tab.locator('#d-save[aria-pressed=true]').click();
    await home.tab.waitForSelector('#d-save[aria-pressed=false]');
    await home.tab.goto(base + '/?tab=saved');
    await home.tab.waitForSelector('#list .row');
    assert.equal(await home.tab.locator('#list .row').count(), 1);
    assert.equal((await home.guest()).has(plain), false);
    await home.context.close();

    // /retro 는 저장할 때 목록에 없는 카페를 이전 목록에서 지운다. 그 전에 옮겨져 있어야 한다.
    const retro = await open('/retro');
    const retroSave = retro.tab.locator('[data-retro-save]').first();
    await retroSave.waitFor({ state: 'attached' });
    if (!accounts) {
      await retroSave.dispatchEvent('click');
      assert.doesNotMatch(await retro.read('brewmap.savedCafes.v1'), new RegExp(hidden));
    }
    assert.deepEqual((await retro.guest()).get(hidden), { saved: true });
    assert.deepEqual((await retro.guest()).get(kept), { saved: true });
    await retro.context.close();

    if (accounts) {
      const member = await open('/?tab=saved', true);
      await member.tab.waitForSelector('#shell:not([inert])');
      assert.equal(await member.tab.locator('#merge').getAttribute('hidden'), null);
      assert.equal(await member.tab.locator('#list .row').count(), 0);
      assert.deepEqual((await member.guest()).get(plain), { saved: true });
      assert.deepEqual(member.writes, []);
      await member.context.close();
    }
    assert.deepEqual(errors, []);
    console.log('PASS old saved list restore');
  }
  console.log(
    'PASS mobile, desktop, local records, multi-city, dynamic areas, URL and map links; accounts ' +
      (accounts ? 'enabled' : 'disabled'),
  );
} finally {
  await browser?.close();
  server.kill();
}
