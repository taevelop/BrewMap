import { cafeMapLinks, cafeSearchQuery, placeUrl } from '../src/place-links.js';
import { replacedCafes } from '../src/records.js';
import { plainAddress, shortAddress, shortMenuOf, shortName, TAGS } from '../src/cafe-row.js';
import { cafeReportUrl, newCafeReportUrl } from '../src/report-form.js';
import { getMapProvider } from '../src/map-services.js';
import { COFFEES, EXTRAS, pickCafes, placesIn } from '../src/quick-pick.js';
import { AREA_ALIAS } from '../src/search.js';
import { busanAreas } from '../src/busan-areas.js';
import { BUSAN_AREAS, BUSAN_AREA_CODES } from './busan-areas.mjs';
import { mergeStations, placeStations } from '../src/station-labels.js';
import { stampBoards } from '../src/stamp-board.js';
import Pbf from 'pbf';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { freePort } from './free-port.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// DB 가 준 행을 실제 /api/cafes 코드로 바꾼 목록. 자료 파일의 순서를 그대로 쓰면 첫 화면과 순서가 달라도 알 수 없다.
async function apiCafes(cafes) {
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://supabase.test';
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||= 'test';
  const { GET } = await import('../app/api/cafes/route.js');
  const rows = cafes
    .map(({ links, capabilities, confidence, verifiedAt, source, ...cafe }) => ({
      ...cafe,
      naver_map_url: links.naver,
      kakao_map_url: links.kakao,
      google_map_url: links.google,
      cafe_capabilities: capabilities.map((id) => ({
        capability_id: id,
        confidence,
        verified_at: verifiedAt,
        verification_source: source,
      })),
    }))
    .reverse();
  const { fetch } = globalThis;
  globalThis.fetch = async (url) => {
    const { searchParams } = new URL(url);
    const offset = Number(searchParams.get('offset'));
    return Response.json(rows.slice(offset, offset + Number(searchParams.get('limit'))));
  };
  try {
    return (await (await GET(new Request('https://brewmap.test/api/cafes'))).json()).cafes;
  } finally {
    globalThis.fetch = fetch;
  }
}

// 역만 들어 있는 벡터 타일. 실제 타일처럼 가장자리 바깥의 역도 담는다.
function stationTile(places, z, x, y) {
  const words = ['railway'];
  const word = (w) => (words.includes(w) ? words.indexOf(w) : words.push(w) - 1);
  const pbf = new Pbf();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeVarintField(15, 2);
    layer.writeStringField(1, 'poi');
    for (const [name, kind, lng, lat] of places) {
      const at = getMapProvider().project(lat, lng, 0);
      const [px, py] = [at.x, at.y].map((v, i) => Math.round(((v / 256) * 2 ** z - [x, y][i]) * 4096));
      if (Math.min(px, py) < -1024 || Math.max(px, py) > 5120) continue;
      layer.writeMessage(2, (_, feature) => {
        feature.writePackedVarint(2, [0, 0, 1, word(kind), 2, word(name)]);
        feature.writeVarintField(3, 1);
        feature.writePackedVarint(4, [9, (px << 1) ^ (px >> 31), (py << 1) ^ (py >> 31)]);
      });
    }
    for (const key of ['class', 'subclass', 'name']) layer.writeStringField(3, key);
    for (const w of words) layer.writeMessage(4, (text, value) => value.writeStringField(1, text), w);
    layer.writeVarintField(5, 4096);
  });
  return Buffer.from(pbf.finish());
}
// 큰 도로 하나가 가운데를 가로지르는 벡터 타일.
function roadTile() {
  const pbf = new Pbf();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeVarintField(15, 2);
    layer.writeStringField(1, 'transportation');
    layer.writeMessage(2, (_, feature) => {
      feature.writePackedVarint(2, [0, 0]);
      feature.writeVarintField(3, 2);
      feature.writePackedVarint(4, [9, 0, 4096, 10, 8192, 0]);
    });
    layer.writeStringField(3, 'class');
    layer.writeMessage(4, (_, value) => value.writeStringField(1, 'primary'));
    layer.writeVarintField(5, 4096);
  });
  return Buffer.from(pbf.finish());
}
const port = await freePort();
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
    await page.waitForSelector('#shell:not([inert]) #list .row');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  };
  const click = (s) => page.locator(s).first().click();
  // 확대하기 전에는 숫자 원이 모든 카페를 나타내고 점은 아직 없다.
  const showsAll = async (total) => {
    // 「더 보기」를 끝까지 눌러 목록에 나온 카페를 센다.
    const listed = await page.evaluate(() => {
      while (!document.querySelector('#more').hidden) document.querySelector('#more').click();
      return document.querySelectorAll('#list .row').length;
    });
    assert.equal(listed, total);
    const numbers = await page.locator('.dist-cluster-text').allTextContents();
    assert.equal(numbers.reduce((sum, n) => sum + Number(n), 0), total);
    assert.equal(await page.locator('.dist-dot-layer circle').count(), 0);
  };
  // 부산 지역 값이 바뀌기 전(영문 구 코드)과 바뀐 뒤(한글 상권)의 목록. 어느 쪽이 저장돼 있어도 둘 다 만든다.
  // BREWMAP_BUSAN_AREAS=old|new 를 주면 전체 검사를 그 목록으로 돌린다.
  const catalog = JSON.parse(await readFile('data/public-cafes.json', 'utf8'));
  const districtOf = (c) => c.address.split(' ')[1];
  const countByDistrict = (cafes) => {
    const counts = {};
    for (const c of cafes) counts[districtOf(c)] = (counts[districtOf(c)] || 0) + 1;
    return counts;
  };
  const busanLists = await (async () => {
    const { districts } = JSON.parse(await readFile('src/busan.json', 'utf8'));
    const codes = new Map(districts.map((d) => [d.name, d.area]));
    const fixture = JSON.parse(await readFile('scripts/busan-areas-fixture.json', 'utf8'));
    const areas = new Map(Object.entries(fixture).flatMap(([area, ids]) => ids.map((id) => [id, area])));
    const list = (area) => catalog.map((c) => (c.city === 'busan' ? { ...c, area: area(c) } : c));
    return { old: list((c) => codes.get(districtOf(c))), new: list((c) => areas.get(c.id) || c.area) };
  })();
  const actual = busanLists[process.env.BREWMAP_BUSAN_AREAS] || catalog;
  // 서울과 부산의 도시 지도는 실제 구·군 이름을 쓰고, 이름과 색의 규칙이 같다.
  const checkDistricts = async (city) => {
    const { districts } = JSON.parse(await readFile('src/' + city + '.json', 'utf8'));
    const shown = await page.evaluate(() => ({
      names: [...document.querySelectorAll('.dist-map-label')].map((e) => e.textContent),
      visible: [...document.querySelectorAll('.dist-map-label')].filter((e) => e.style.opacity !== '0').length,
      tiers: [...document.querySelectorAll('.dist-land')].map((e) => e.getAttribute('class')),
    }));
    assert.deepEqual(
      shown.names,
      districts.map((d) => d.name),
    );
    assert(shown.visible > 0, city);
    assert.deepEqual(
      shown.tiers,
      districts.map((d) => {
        const count = actual.filter((c) => c.city === city && c.address.split(' ').includes(d.name)).length;
        return 'dist-land ' + (count >= 16 ? 'tier-3' : 'tier-2');
      }),
    );
    const looks = [];
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme });
      looks.push(
        await page.evaluate(async () => {
          await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
          const style = (selector) => {
            const el = document.querySelector(selector);
            const { fill, stroke, strokeWidth, fontWeight } = getComputedStyle(el);
            return [fill, stroke, strokeWidth, fontWeight, el.getAttribute('font-size')];
          };
          const label = [...document.querySelectorAll('.dist-map-label')].findIndex((e) => e.style.opacity !== '0');
          return [
            style('.dist-land.tier-2'),
            style('.dist-land.tier-3'),
            style('.dist-map-label:nth-child(' + (label + 1) + ')'),
          ];
        }),
      );
    }
    assert.notDeepEqual(looks[0], looks[1]);
    return looks;
  };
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
    await showsAll(actual.length);
    const sample = actual.find((c) => c.links.kakao?.startsWith('https://place.map.kakao.com/'));
    await page.fill('#search', sample.name);
    await click('[data-id="' + sample.id + '"]');
    assert.equal(await page.locator('#d-map-links a').nth(1).getAttribute('href'), sample.links.kakao);
    console.log('PASS public dataset', actual.length);
  }
  await page.route('**/data/public-cafes.json', (r) => r.fulfill({ json: actual }));
  await page.route('**/api/cafes', (r) => r.fulfill({ status: 503, json: { error: 'test offline' } }));
  await page.goto(base);
  await ready();
  await showsAll(actual.length);
  assert.equal(await page.locator('.dist-land').count(), 17);
  async function checkRivers() {
    assert.equal(await page.locator('.dist-river-layer path:not([data-w])').evaluate((p) => getComputedStyle(p).fillRule), 'evenodd');
    assert.equal(await page.locator('.dist-river-layer').getAttribute('pointer-events'), 'none');
    const credit = await page.locator('#geo-credit').boundingBox();
    const zoom = await page.locator('#map-zoom-out').boundingBox();
    assert(zoom.y + zoom.height <= credit.y + 1, 'river credits clear the zoom controls');
    assert.match(await page.locator('#district-credit').innerText(), /OpenStreetMap.*Overture Maps/s);
    assert.equal(await page.locator('.dist-river-layer').getAttribute('clip-path'), 'url(#river-clip)');
  }
  assert.equal(await page.locator('.dist-river-layer').count(), 0);
  await click('.dist-cluster:has-text("서울") .city-label');
  assert.equal(await page.locator('.dist-land').count(), 25);
  const seoulLooks = await checkDistricts('seoul');
  assert.equal(
    await page.locator('.dist-surroundings').evaluate((el) => getComputedStyle(el).pointerEvents),
    'none',
  );
  await checkRivers();
  assert.equal(await page.locator('.street-layer svg').count(), 0);
  await page.screenshot({ animations: 'disabled', path: '.next/seoul-city.png' });
  await showsAll(actual.filter((c) => c.city === 'seoul').length);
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
  assert.deepEqual(await checkDistricts('busan'), seoulLooks);
  console.log('PASS district names and colors');
  assert.equal(
    await page.locator('.dist-surroundings').evaluate((el) => getComputedStyle(el).pointerEvents),
    'none',
  );
  await checkRivers();
  await page.screenshot({ animations: 'disabled', path: '.next/mobile.png' });
  await page.locator('#area-row button').filter({ hasText: '전포' }).click();
  if (process.env.BREWMAP_MAP_QA)
    await page.waitForSelector('.street-loaded .street-main', { timeout: 20000 });
  if (process.env.BREWMAP_MAP_QA)
    await page.waitForSelector('.dist-station-layer text:text-is("서면역")', { timeout: 20000 });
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
    '네이버 지도',
    '카카오맵',
    'Google 지도',
  ]);
  assert.deepEqual(await links.evaluateAll((all) => all.map((a) => a.getAttribute('aria-label'))), [
    '네이버 지도에서 찾기: 에어리커피 (새 창)',
    '카카오맵에서 찾기: 에어리커피 (새 창)',
    'Google 지도에서 찾기: 에어리커피 (새 창)',
  ]);
  for (const width of [320, 360, 375, 390, 480, 768, 899, 900, 1440]) {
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
    const boxes = await links.evaluateAll((all) => all.map((a) => a.getBoundingClientRect().toJSON()));
    assert.equal(new Set(boxes.map((b) => b.top)).size, 1, 'map buttons share one row at ' + width);
    assert(boxes.every((b) => b.height >= 44), 'map buttons are tall enough at ' + width);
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
  // 켠 버튼을 0.5초 안에 다시 누르면 받지 않는다.
  await page.waitForTimeout(500);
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
  // 조건을 지운 뒤 0.5초 동안은 누름을 받지 않는다.
  await page.waitForTimeout(500);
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
  await page.route('**/rest/v1/rpc/write_cafe_note', async (r) => {
    note = r.request().postDataJSON();
    await new Promise((done) => setTimeout(done, 150));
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
    assert.equal(await page.evaluate(() => document.activeElement.id), 'd-memo-save');
    // 저장을 누르지 않고 떠나도 계정에 남는다. 바꾸지 않았으면 보내지 않는다.
    const hide = () => page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    note = null;
    await hide();
    await page.waitForTimeout(300);
    assert.equal(note, null);
    await page.fill('#d-memo', 'updated later');
    await hide();
    await page.waitForSelector('#d-memo-status:text("메모를 저장했습니다")');
    assert.equal(note.val, 'updated later');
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
    await home.tab.waitForSelector('#shell:not([inert]) #list .row');
    assert.equal(await home.tab.locator('#list .row').count(), 2);
    assert.equal(await home.tab.locator('#list [data-id="' + kept + '"]').count(), 1);
    assert.equal(await home.read('brewmap.savedCafes.v1'), old);
    await home.tab.locator('#list [data-id="' + plain + '"]').click();
    await home.tab.locator('#d-save[aria-pressed=true]').click();
    await home.tab.waitForSelector('#d-save[aria-pressed=false]');
    await home.tab.goto(base + '/?tab=saved');
    await home.tab.waitForSelector('#shell:not([inert]) #list .row');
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
      assert.equal(await member.tab.locator('#records-file').isVisible(), false);
      assert.equal(await member.tab.locator('#merge').getAttribute('hidden'), null);
      assert.equal(await member.tab.locator('#list .row').count(), 0);
      assert.deepEqual((await member.guest()).get(plain), { saved: true });
      assert.deepEqual(member.writes, []);
      await member.context.close();
    }
    assert.deepEqual(errors, []);
    console.log('PASS old saved list restore');
  }
  {
    // 화면 수정 1차. 항목마다 새 저장소에서 돌리고, 실패한 항목을 모두 보여 준다.
    const settle = (tab) => tab.waitForTimeout(150);
    // 부드러운 스크롤이 끝날 때까지 기다린다. 「보기」는 목록이 화면 끝에 닿으면 먼저 사라지므로 도착한 표시가 아니다.
    const arrive = (tab) =>
      tab.evaluate(async () => {
        for (let still = 0, last = -1; still < 15; last = scrollY) {
          await new Promise(requestAnimationFrame);
          still = scrollY === last ? still + 1 : 0;
        }
      });
    // 켜고 끄는 버튼은 0.5초 안에 다시 누르면 받지 않는다. 다시 누르기 전에 기다린다.
    const pause = (tab) => tab.waitForTimeout(500);
    // 창을 열고 질문을 읽은 뒤 답한다. 0.5초 안에 같은 자리를 누르면 빠르게 두 번 누른 것으로 본다. 답이 그 자리에 오는지는 글꼴마다 다르다.
    const startQuick = async (tab, button = '#quick-open') => {
      await tab.click(button);
      await pause(tab);
    };
    // 창을 닫으면 방문 기록이 창을 열기 전으로 옮겨진다. 컴퓨터가 바쁘면 settle 보다 늦다.
    const closed = async (tab) => {
      await tab.waitForFunction(() => !history.state?.brewmapOverlay);
      await settle(tab);
    };
    const focused = (tab) =>
      tab.evaluate(() => {
        const e = document.activeElement;
        return e.dataset.key || e.dataset.areaKey || e.id || e.dataset.id || e.dataset.tab || e.tagName;
      });
    // 서버가 미리 넣은 줄이 아니라 최신 목록으로 만든 줄.
    const rows = (tab) => tab.locator('#shell:not([inert]) #list .row');
    const param = (tab, key) => new URL(tab.url()).searchParams.get(key);
    // 지도 안에서 버튼에 가리지 않은 곳에 마우스를 올린다.
    const overMap = async (tab) => {
      const at = await tab.evaluate(() => {
        const svg = document.querySelector('#dist-svg');
        const box = svg.getBoundingClientRect();
        for (const [fx, fy] of [[0.3, 0.4], [0.3, 0.6], [0.5, 0.5]]) {
          const [x, y] = [box.left + box.width * fx, box.top + box.height * fy];
          if (svg.contains(document.elementFromPoint(x, y))) return { x, y };
        }
      });
      await tab.mouse.move(at.x - 10, at.y - 10);
      await tab.mouse.move(at.x, at.y);
      return at;
    };
    // 지도 배율, 마우스 밑의 지도 좌표, 페이지 위치
    const wheelState = (tab, at) =>
      tab.evaluate(({ x, y }) => {
        const svg = document.querySelector('#dist-svg');
        const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM().inverse());
        return { zoom: +(320 / svg.viewBox.baseVal.width).toFixed(3), x: p.x, y: p.y, scroll: scrollY };
      }, at);
    // 14m 떨어진 두 곳만 두고, 숫자를 눌러 끝까지 확대한 뒤 두 점을 하나씩 누른다.
    const openNearDots = async (tab, press) => {
      const one = actual.find((c) => c.city === 'seoul');
      const pair = [one, { ...one, id: 'near-by', name: '옆 카페', latitude: one.latitude + 14 / 111320 }];
      await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: pair } }));
      await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
      const number = tab.locator('.dist-cluster').filter({ hasText: /^2$/ });
      const layer = (name) => tab.locator('.dist-' + name + '-layer').evaluate((e) => getComputedStyle(e).opacity);
      for (const round of ['first', 'again']) {
        await number.waitFor();
        for (let i = 0; i < 10 && (await tab.locator('#map-zoom-in').isEnabled()) && (await number.isVisible()); i++) {
          const box = await number.locator('.dist-cluster-bg').boundingBox();
          await press(box.x + box.width / 2, box.y + box.height / 2);
          await settle(tab);
        }
        await settle(tab);
        assert.deepEqual([await layer('dot'), await layer('cluster')], ['1', '0'], round);
        for (const cafe of pair) {
          const dot = tab.locator('.dist-dot-layer circle[aria-label^=' + JSON.stringify(shortName(cafe.name) + ',') + ']');
          const box = await dot.boundingBox();
          await press(box.x + box.width / 2, box.y + box.height / 2);
          await settle(tab);
          assert.equal(await tab.locator('#dist-preview').isVisible(), true, round + ' ' + cafe.name + ' opens');
          assert.equal(await tab.locator('#dp-title').innerText(), shortName(cafe.name));
          assert.equal(await tab.locator('.map-name').getAttribute('aria-label'), shortName(cafe.name) + ' 상세 보기');
          await tab.click('#dp-close');
          assert.equal(await tab.locator('.map-name').count(), 0);
          // 작은 점을 조금 빗나가게 눌러도 골라진다.
          const again = await dot.boundingBox();
          await press(again.x + again.width / 2 - 18, again.y + again.height / 2);
          await settle(tab);
          assert.equal(await tab.locator('#dp-title').innerText(), shortName(cafe.name));
          await tab.click('#dp-close');
        }
        // 축소하면 숫자가 다시 나오고 다시 눌린다.
        await tab.click('#map-zoom-reset');
        await settle(tab);
      }
    };
    // 화면과 같은 도시·지역 값으로 바꾼 목록.
    const placed = actual.map((c) => {
      const city = { seoul: '서울', busan: '부산' }[c.city];
      return { ...c, city, areaName: c.area, area: city + '/' + c.area, district: city + '/' + districtOf(c), lat: c.latitude, lng: c.longitude };
    });
    // 같은 자리를 이어 누른다. 마우스는 브라우저처럼 몇 번째 누름인지도 센다.
    // 화면이 바뀌기를 기다렸다 누르면 간격이 늘어나므로, 앞의 누름이 끝나지 않아도 정한 때에 누른다.
    // 컴퓨터가 바빠 손가락 누름이 0.5초 가까이 벌어지면 이어 누른 것이 아니다. 실제 간격을 재어 두고, 실패하면 그 검사만 다시 돌린다.
    const slowPresses = new Set();
    const mice = new WeakMap();
    // 마우스는 누른 시각을 함께 보낸다. 실제 마우스처럼, 컴퓨터가 바빠 늦게 전해져도 화면은 정한 간격으로 받는다.
    const pressAt = async (tab, { x, y }, when, clickCount = 1) => {
      if (!mice.has(tab)) mice.set(tab, await tab.context().newCDPSession(tab));
      const send = (type) => mice.get(tab).send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount, timestamp: when / 1000 });
      await Promise.all([send('mousePressed'), send('mouseReleased')]);
    };
    const pressAgain = async (tab, touch, { x, y }, times, gap) => {
      if (!touch) await tab.mouse.move(x, y);
      await tab.evaluate(() => {
        if (!window.pressedAt) addEventListener('pointerdown', (e) => window.pressedAt.push(e.timeStamp), true);
        window.pressedAt = [];
      });
      const start = Date.now();
      const sent = [];
      for (let i = 1; i <= times; i++) {
        await new Promise((done) => setTimeout(done, start + (i - 1) * gap - Date.now()));
        if (touch) sent.push(tab.touchscreen.tap(x, y));
        else sent.push(pressAt(tab, { x, y }, start + (i - 1) * gap, i));
      }
      await Promise.all(sent);
      const widest = await tab.evaluate(() => Math.max(0, ...window.pressedAt.slice(1).map((at, i) => at - window.pressedAt[i])));
      if (widest > 450) slowPresses.add(tab);
    };
    const middle = async (locator) => {
      const { x, y, width, height } = await locator.boundingBox();
      return { x: x + width / 2, y: y + height / 2 };
    };
    // 조건을 지운 자리를 이어 눌러도 한 번 누른 것과 화면이 같다.
    const clearOnce = async (tab, touch, width) => {
      const area = actual.find((c) => c.city === 'seoul' && c.capabilities.includes('decaf')).area;
      await tab.goto(base);
      await rows(tab).first().waitFor();
      await tab.evaluate(
        (id) => localStorage.setItem('brewmap.guest.v2', JSON.stringify([[id, { saved: true, visit: '2026-11-03', memo: '산미가 좋았다' }]])),
        actual[0].id,
      );
      const look = () =>
        tab.evaluate(() => ({
          search: decodeURIComponent(location.search),
          conds: [...document.querySelectorAll('.cond')].map((e) => e.textContent),
          open: ['#detail', '#dist-preview'].filter((s) => !document.querySelector(s).hidden),
          map: document.querySelector('#dist-svg').getAttribute('viewBox'),
          large: !!document.querySelector('.is-expanded'),
          records: localStorage.getItem('brewmap.guest.v2'),
        }));
      const open = async (query, scroll) => {
        await tab.goto('about:blank');
        await tab.goto(base + '/?' + new URLSearchParams(query));
        await rows(tab).first().waitFor();
        await tab.evaluate((y) => scrollTo(0, y), scroll);
        await settle(tab);
      };
      const last = tab.locator('.cond').last();
      const reset = tab.locator('#reset-btn');
      await tab.setViewportSize({ width, height: 844 });
      for (const [query, button, left] of [
        [{ city: '서울', coffee: 'decaf' }, reset, 0],
        [{ area: '서울/' + area, coffee: 'decaf', q: '커피' }, reset, 0],
        [{ city: '서울', coffee: 'decaf' }, last, 1],
        [{ city: '서울', coffee: 'decaf,filter_coffee' }, last, 2],
      ])
        for (const scroll of [0, 1500]) {
          const results = [];
          for (const [times, gap] of [[1, 0], [2, 150], [4, 300]]) {
            await open(query, scroll);
            if (button === last) await last.evaluate((e) => e.scrollIntoView({ block: 'nearest', inline: 'end' }));
            const at = await middle(button);
            if (button === last) at.x += (await last.boundingBox()).width / 2 - 14;
            await pressAgain(tab, touch, at, times, gap);
            await tab.waitForTimeout(350);
            results.push(await look());
            const name = [width, JSON.stringify(query), button === last ? '×' : '조건 지우기', scroll, times, gap].join(' ');
            assert.equal(results[0].conds.length, left, name);
            assert.deepEqual(results.at(-1), results[0], name);
          }
        }
    };
    // 천천히 누른 것은 받는다. 막는 동안에도 키보드와 스크롤은 그대로다.
    const clearSlowly = async (tab, touch) => {
      const open = async (query) => {
        await tab.goto('about:blank');
        await tab.goto(base + '/?' + new URLSearchParams(query));
        await rows(tab).first().waitFor();
        await settle(tab);
      };
      await tab.setViewportSize({ width: 390, height: 844 });
      const query = { city: '서울', coffee: 'decaf,filter_coffee', q: '커피' };
      await open(query);
      await pressAgain(tab, touch, await middle(tab.locator('.cond').first()), 1, 0);
      await tab.waitForTimeout(600);
      await pressAgain(tab, touch, await middle(tab.locator('.cond').first()), 1, 0);
      await settle(tab);
      assert.equal(await tab.locator('.cond').count(), 2);
      await open(query);
      await pressAgain(tab, touch, await middle(tab.locator('.cond').first()), 1, 0);
      await tab.locator('.cond').first().press('Enter');
      assert.equal(await tab.locator('.cond').count(), 2);
      if (!touch) {
        const from = await tab.evaluate(() => scrollY);
        await tab.mouse.move(5, 400);
        await tab.mouse.wheel(0, 300);
        await tab.waitForFunction((y) => scrollY > y, from, { timeout: 400 });
      }
    };
    // 이어 눌러도 한 번 누른 것과 같다. 두 번째 누름이 새로 나온 창이나 그 자리에 온 카페에 닿거나, 켠 것을 바로 끄지 않는다.
    const pressScreens = { 320: 568, 390: 664, 430: 932, 844: 390, 1440: 900 };
    const nearby = { latitude: 37.5446, longitude: 127.0557, accuracy: 20 };
    const pressTargets = [
      ['#result-go', { city: '서울' }, {}],
      ['#quick-open', {}, { step: '커피' }],
      ['#pick-again', { city: '서울', coffee: 'decaf', pick: '1' }, { step: '커피' }],
      ['#area-row [data-key="서울/망원"]', { city: '서울' }, { area: '서울/망원', on: 'true' }],
      ['#tag-row [data-key=decaf]', {}, { coffee: 'decaf', on: 'true' }],
      ['#near-btn', {}, { on: 'true' }],
      ['#d-save', { cafe: actual[0].id }, { detail: true, on: 'true' }],
    ];
    const openPress = async (tab, selector, query) => {
      await tab.goto('about:blank');
      await tab.goto(base + '/?' + new URLSearchParams(query));
      await tab.waitForSelector('#shell:not([inert]) #list .row');
      const button = tab.locator(selector);
      // 화면 가장자리에 두면 아래에 붙은 조건 줄이 가린다. 「보기」는 그 줄에 있어 늘 보인다.
      if (selector !== '#result-go') await button.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }));
      await settle(tab);
      return button;
    };
    const pressOnce = async (tab, touch, width) => {
      await tab.context().grantPermissions(['geolocation'], { origin: base });
      await tab.context().setGeolocation(nearby);
      for (const [selector, query, wanted] of pressTargets) {
        // 화면이 높으면 목록이 처음부터 보여 「보기」가 없다.
        const height = pressScreens[width];
        await tab.setViewportSize({ width, height: selector === '#result-go' ? Math.min(height, 664) : height });
        for (const [times, gap] of [[2, 120], [3, 350]]) {
          await tab.goto(base);
          await tab.evaluate(() => localStorage.clear());
          const button = await openPress(tab, selector, query);
          await pressAgain(tab, touch, await middle(button), times, gap);
          await tab.waitForTimeout(500);
          await settle(tab);
          const seen = {
            detail: await tab.locator('#detail').isVisible(),
            step: (await tab.locator('#quick').isVisible()) ? await tab.locator('#quick-step').innerText() : null,
            on: await button.getAttribute('aria-pressed'),
            area: param(tab, 'area'),
            coffee: param(tab, 'coffee'),
          };
          const nothing = { detail: false, step: null, on: null, area: null, coffee: query.coffee ?? null };
          assert.deepEqual(seen, { ...nothing, ...wanted }, [width, selector, times, gap].join(' '));
        }
      }
    };
    // 천천히 다시 누르면 꺼지고, 서로 다른 버튼은 빠르게 이어 눌러도 모두 받는다. 키보드는 막지 않는다.
    const pressFreely = async (tab, touch) => {
      const press = async (button) => pressAgain(tab, touch, await middle(button), 1, 0);
      await tab.setViewportSize({ width: 390, height: 664 });
      await tab.context().grantPermissions(['geolocation'], { origin: base });
      await tab.context().setGeolocation(nearby);
      for (const [selector, query, { on }] of pressTargets) {
        if (!on) continue;
        const button = await openPress(tab, selector, query);
        const pressed = (value) => tab.waitForSelector(selector + '[aria-pressed=' + value + ']');
        await press(button);
        await pressed(true);
        await tab.waitForTimeout(600);
        await press(button);
        await pressed(false);
        for (const value of [true, false]) {
          await button.press('Enter');
          await pressed(value);
        }
      }
      const coffee = tab.locator('#tag-row .chip');
      await openPress(tab, '#tag-row .chip >> nth=0', {});
      const [one, two] = [await middle(coffee.nth(0)), await middle(coffee.nth(1))];
      await tab.evaluate(() => (window.pressedAt = null));
      if (touch) await Promise.all([tab.touchscreen.tap(one.x, one.y), tab.touchscreen.tap(two.x, two.y)]);
      else for (const { x, y } of [one, two]) await tab.mouse.click(x, y);
      await settle(tab);
      assert.deepEqual([await coffee.nth(0).getAttribute('aria-pressed'), await coffee.nth(1).getAttribute('aria-pressed')], ['true', 'true']);
      // 창을 연 자리가 아니면 첫 답도 바로 받는다.
      const open = await middle(await openPress(tab, '#quick-open', {}));
      await pressAgain(tab, touch, open, 1, 0);
      const answers = await tab.locator('#quick-options button').evaluateAll((l) => l.map((e) => e.getBoundingClientRect().toJSON()));
      const far = answers.map((b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })).find((p) => Math.abs(p.y - open.y) > 60);
      await pressAgain(tab, touch, far, 1, 0);
      await settle(tab);
      assert.equal(await tab.locator('#quick-step').innerText(), '카페');
    };
    // 화살표를 끝까지, 그리고 끝난 뒤에도 이어 누른다.
    const pressArrows = async (tab, width) => {
      const tags = 'filter_coffee,decaf,bean_sales';
      const on = () => tab.locator('#area-row .is-on, #tag-row .is-on').evaluateAll((l) => l.map((e) => e.dataset.key));
      for (const gap of [150, 300]) {
        const at = width + ' ' + gap;
        // 넓은 화면에서도 줄이 넘치도록 조건을 더 건다.
        const coffee = width < 500 ? tags : tags + ',single_origin,flat_white,cold_brew';
        await tab.setViewportSize({ width, height: 844 });
        await tab.goto('about:blank');
        await tab.goto(base + '/?' + new URLSearchParams({ city: '서울', coffee, tab: 'unvisited' }));
        await rows(tab).first().waitFor();
        const search = new URL(tab.url()).search;
        const chosen = await on();
        const conds = tab.locator('#result-conds');
        const left = () => conds.evaluate((e) => [e.scrollLeft, e.scrollWidth - e.clientWidth - e.scrollLeft].map(Math.round));
        const arrows = tab.locator('#result-bar .row-arrow').filter({ visible: true });
        assert((await left())[1] > 0, at + ' 조건 줄이 넘치지 않음 ' + (await left()));
        // 화살표는 조건 줄 밖에 있고, 끝에 닿아도 그 자리에 남는다.
        const places = () => arrows.evaluateAll((l) => l.map((e) => [e.getBoundingClientRect().x, e.getBoundingClientRect().y].map(Math.round).join()));
        const before = await places();
        const [prev, next] = [await middle(arrows.first()), await middle(arrows.last())];
        const line = await conds.boundingBox();
        assert(prev.y - 22 >= line.y + line.height || next.x + 22 <= line.x, at + ' 화살표 자리 ' + JSON.stringify([prev, next, line]));
        const bar = await tab.locator('#result-bar').boundingBox();
        assert(bar.height <= 100, at + ' 결과 줄 높이 ' + bar.height);
        const [, room] = await left();
        await pressAgain(tab, false, next, 1, 0);
        await tab.waitForTimeout(500);
        assert((await left())[0] >= Math.min(room, line.width - 70), at + ' ' + (await left()));
        await pressAgain(tab, false, next, 8, gap);
        await tab.waitForTimeout(500);
        assert.deepEqual([(await left())[1], await places(), new URL(tab.url()).search], [0, before, search], at);
        await pressAgain(tab, false, prev, 8, gap);
        await tab.waitForTimeout(500);
        assert.deepEqual([(await left())[0], await places(), new URL(tab.url()).search], [0, before, search], at);
        // 지역과 커피 줄도 처음부터 끝까지 이어 눌러 밑의 버튼이 눌리지 않는다.
        for (const row of ['#area-row', '#tag-row']) {
          const arrow = tab.locator(row + ' ~ .row-arrow.is-next');
          if (!(await arrow.isVisible())) continue;
          await pressAgain(tab, false, await middle(arrow), 12, gap);
          await tab.waitForTimeout(500);
          assert.deepEqual([await on(), new URL(tab.url()).search], [chosen, search], at + ' ' + row);
        }
      }
      // 끝에 닿은 뒤 어떤 빠르기로 더 눌러도 지역과 커피는 한순간도 바뀌지 않는다. 화살표는 흐려진 채 남고 버튼을 가리지 않는다.
      await tab.goto('about:blank');
      await tab.goto(base + '/?' + new URLSearchParams({ city: '서울' }));
      await rows(tab).first().waitFor();
      await tab.evaluate(() => {
        const on = () => [...document.querySelectorAll('#area-row .is-on, #tag-row .is-on')].map((e) => e.dataset.key).join();
        window.picks = [on()];
        new MutationObserver(() => window.picks.at(-1) === on() || window.picks.push(on())).observe(document.querySelector('.filters'), { subtree: true, attributeFilter: ['class'] });
      });
      for (const row of ['#area-row', '#tag-row'])
        for (const side of ['next', 'prev']) {
          const at = [width, row, side].join(' ');
          const line = tab.locator(row);
          const arrow = tab.locator(row + ' ~ .row-arrow.is-' + side);
          const chip = line.locator('.chip').nth(side === 'next' ? -1 : 0);
          // 한 번만 더 누르면 끝에 닿는 곳에서 시작해, 끝을 지나 세 번 더 누른다.
          for (const gap of [300, 520, 600]) {
            await line.evaluate((e, next) => (e.scrollLeft = next ? e.scrollWidth - e.clientWidth - 80 : 80), side === 'next');
            await settle(tab);
            await pressAgain(tab, false, await middle(arrow), 4, gap);
            await settle(tab);
            assert.equal((await tab.evaluate(() => window.picks)).length, 1, at + ' ' + gap);
          }
          assert.match(await arrow.getAttribute('class'), /is-end/, at);
          const [a, c] = [await arrow.boundingBox(), await chip.boundingBox()];
          assert(side === 'next' ? c.x + c.width <= a.x + 1 : c.x >= a.x + a.width - 1, at + ' 가림 ' + JSON.stringify([a, c]));
          // 화살표를 누른 바로 뒤에도 옆 버튼은 가장자리까지 눌린다.
          await tab.mouse.click(a.x + 22, a.y + 22);
          await tab.mouse.click(side === 'next' ? c.x + c.width - 5 : c.x + 5, c.y + 22);
          await settle(tab);
          assert.equal(await chip.getAttribute('aria-pressed'), 'true', at + ' 옆 버튼');
          if (row + side !== '#area-rowprev') {
            await pause(tab);
            await chip.click();
            await settle(tab);
          }
          await tab.evaluate(() => (window.picks = window.picks.slice(-1)));
        }
    };
    // 동네를 고르기까지 누르는 답. 동네가 하나뿐인 구는 구에서 끝난다.
    const placeKeys = (area) => {
      const { city, district } = placed.find((c) => c.area === area);
      return new Set(placed.filter((c) => c.district === district).map((c) => c.area)).size > 1 ? [city, district, area] : [city, district];
    };
    const checks = {
      async 'back closes detail only'(tab) {
        await tab.goto('about:blank');
        await tab.goto(base);
        await rows(tab).first().click();
        await tab.goBack();
        await tab.waitForSelector('#detail', { state: 'hidden' });
        assert.equal(new URL(tab.url()).origin, base);
        await tab.goForward();
        await tab.waitForSelector('#detail:not([hidden])');
        await tab.reload();
        await tab.waitForSelector('#detail:not([hidden])');
        await tab.click('#d-close');
        await settle(tab);
        await tab.click('#map-expand-btn');
        await tab.goBack();
        await tab.waitForSelector('#dist-map-wrap:not(.is-expanded)');
        await tab.click('#map-expand-btn');
        await tab.keyboard.press('Escape');
        await settle(tab);
        await tab.goBack();
        assert.equal(tab.url(), 'about:blank');
      },
      async 'cafe links open the detail'(tab) {
        const cafe = actual.find((c) => c.city === 'seoul' && c.capabilities.includes('decaf'));
        const heading = () => tab.locator('#d-name').innerText();
        const open = async (query) => {
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await tab.waitForSelector('#shell:not([inert])');
        };
        // 목록에서 열면 필터 옆에 카페가 붙고, 닫으면 빠진다.
        await open({ city: '서울', coffee: 'decaf' });
        const list = tab.url();
        for (const close of [() => tab.goBack(), () => tab.click('#d-close'), () => tab.keyboard.press('Escape')]) {
          await rows(tab).nth(1).click();
          const id = await rows(tab).nth(1).getAttribute('data-id');
          assert.deepEqual([param(tab, 'cafe'), param(tab, 'city'), param(tab, 'coffee')], [id, '서울', 'decaf']);
          await rows(tab).first().click();
          assert.equal(param(tab, 'cafe'), await rows(tab).first().getAttribute('data-id'));
          await tab.reload();
          await tab.waitForSelector('#detail:not([hidden])');
          await close();
          await tab.waitForSelector('#detail', { state: 'hidden' });
          await settle(tab);
          assert.equal(tab.url(), list);
        }
        await tab.goForward();
        await tab.waitForSelector('#detail:not([hidden])');
        assert.equal(param(tab, 'cafe'), await rows(tab).first().getAttribute('data-id'));
        // 상세를 연 채 저장하거나 필터를 바꿔도 카페가 주소에 남는다.
        await tab.click('#d-save');
        await settle(tab);
        await tab.click('#tag-row [data-key=decaf]');
        assert.deepEqual([!!param(tab, 'cafe'), param(tab, 'coffee')], [true, null]);

        // 카페 주소로 들어오면 상세가 열리고, 닫거나 뒤로 가면 목록이 남는다.
        for (const close of [() => tab.goBack(), () => tab.click('#d-close')]) {
          await open({ cafe: cafe.id });
          assert.equal(await heading(), cafe.name);
          assert.equal(await focused(tab), 'd-name');
          assert.equal(tab.url(), base + '/?cafe=' + cafe.id);
          await tab.reload();
          await tab.waitForSelector('#detail:not([hidden])');
          await close();
          await tab.waitForSelector('#detail', { state: 'hidden' });
          await settle(tab);
          assert.equal(tab.url(), base + '/');
          assert.equal(await rows(tab).count(), 40);
          await tab.goBack();
          assert.equal(tab.url(), 'about:blank');
        }
        // 공유 주소는 상세로 바로 넘어가고 방문 기록에 남지 않는다.
        for (const [id, name] of [[cafe.id, cafe.name], ['no-such-cafe', null]]) {
          await tab.goto('about:blank');
          await tab.goto(base + '/cafe/' + id);
          await tab.waitForURL((url) => url.pathname === '/');
          await tab.waitForSelector('#shell:not([inert])');
          assert.equal(tab.url(), base + (name ? '/?cafe=' + id : '/'));
          if (name) {
            assert.equal(await heading(), name);
            await tab.goBack();
            await tab.waitForSelector('#detail', { state: 'hidden' });
            await settle(tab);
          } else assert.match(await tab.locator('#loc-note').innerText(), /지금 목록에 없어요/);
          await tab.goBack();
          assert.equal(tab.url(), 'about:blank');
        }
        await open({ cafe: cafe.id, city: '부산' });
        assert.deepEqual([await heading(), param(tab, 'city')], [cafe.name, '부산']);
        // 합쳐진 중복 카페의 예전 주소는 남긴 카페를 연다.
        for (const [before, after] of replacedCafes) {
          await open({ cafe: before });
          assert.equal(param(tab, 'cafe'), after);
          assert.equal(await heading(), actual.find((c) => c.id === after).name);
        }
        for (const id of ['no-such-cafe', 'constructor', '__proto__', 'toString', 'map', '<b>x</b>']) {
          await open({ cafe: id });
          assert.match(await tab.locator('#loc-note').innerText(), /지금 목록에 없어요/, id);
          assert.equal(await tab.locator('#detail').isVisible(), false);
          assert.deepEqual([await rows(tab).count(), tab.url()], [40, base + '/']);
        }
        await rows(tab).first().click();
        assert.equal(await tab.locator('#loc-note').isVisible(), false);
        // 목록을 바꿔도 안내가 사라진다.
        for (const change of ['#city-row [data-key=서울]', '#tag-row [data-key=decaf]', '[data-tab=saved]']) {
          await open({ cafe: 'no-such-cafe' });
          assert.equal(await tab.locator('#loc-note').isVisible(), true);
          await tab.click(change);
          assert.equal(await tab.locator('#loc-note').isVisible(), false, change);
        }
        await open({ cafe: '' });
        assert.equal(await tab.locator('#loc-note').isVisible(), false);
      },
      async 'records move through a file'(tab) {
        const [a, b, c] = actual.filter((x) => x.city === 'busan');
        const key = 'brewmap.guest.v2';
        const raw = () => tab.evaluate((k) => localStorage.getItem(k), key);
        const status = tab.locator('#records-file-status');
        // 저장과 방문 탭의 결과 수. 보던 탭으로 돌아온다.
        const count = (t) =>
          t.evaluate(() => {
            const now = document.querySelector('#tabs .is-on');
            const found = ['saved', 'visit'].map((name) => {
              document.querySelector('#tabs [data-tab=' + name + ']').click();
              return document.querySelector('#result-count').textContent;
            });
            now.click();
            return found;
          });
        // 사용자처럼 디스크의 파일을 고른다. 내용을 검사 도구로 넘기면 20MB 를 옮기다 느린 컴퓨터에서 시간이 넘는다.
        const load = async (value, message) => {
          const folder = await mkdtemp(join(tmpdir(), 'brewmap-check-'));
          const path = join(folder, 'records.json');
          await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value));
          const [chooser] = await Promise.all([tab.waitForEvent('filechooser'), tab.click('#records-import')]);
          await chooser.setFiles(path);
          await tab.waitForFunction((m) => document.querySelector('#records-file-status').textContent.includes(m), message);
          await rm(folder, { recursive: true });
        };
        const file = (records) => ({ app: 'brewmap', version: 1, created: '2026-12-23', records });
        await tab.goto(base);
        await rows(tab).first().waitFor();
        const panel = tab.locator('#records-file');
        assert.equal(await panel.isVisible(), false);
        await tab.click('[data-tab=saved]');
        assert.equal(await panel.isVisible(), true);
        await tab.click('[data-tab=visit]');
        // 키보드로 열고, 기록이 없으면 파일을 만들지 않고 안내한다.
        await tab.locator('#records-file summary').press('Enter');
        assert.match(await panel.innerText(), /메모가 그대로 들어 있어요. 공용 PC에서는 받은 파일을 지워 주세요/);
        const save = tab.getByRole('button', { name: '파일로 저장', exact: true });
        await save.press('Enter');
        await status.filter({ hasText: '저장할 기록이 없어요' }).waitFor();

        // 불러오면 목록, 지도, 숫자와 열려 있는 다른 탭에 바로 나온다. 메모는 글자로만 나온다.
        const other = await tab.context().newPage();
        await other.goto(base + '/?cafe=' + b.id);
        await other.waitForSelector('#detail:not([hidden])');
        await other.fill('#d-memo', '쓰던 메모');
        const memo = '<img src=x onerror="window.hacked=1">';
        const first = file([
          { id: a.id, saved: true, visit: '2026-12-01', memo },
          { id: b.id, visit: '2026-12-02' },
          { id: '__proto__', memo: 'x' },
          { id: 'gone-cafe', saved: true },
        ]);
        await load(first, '불러왔어요');
        assert.deepEqual((await status.innerText()).split('\n'), [
          '불러왔어요. 추가: 저장 2곳, 방문일 2건, 메모 2건',
          '지금 목록에 없는 카페 2곳의 기록은 저장·방문 탭의 목록 아래에 따로 보여요.',
        ]);
        assert.equal(await rows(tab).count(), 2);
        assert.deepEqual(await count(tab), ['카페 1곳', '카페 2곳']);
        assert.match(await tab.locator('.dist-cluster').first().getAttribute('aria-label'), /방문/);
        assert.equal(await focused(tab), 'records-import');
        await other.waitForSelector('#d-visit[aria-pressed=true]');
        assert.deepEqual(await count(other), ['카페 1곳', '카페 2곳']);
        assert.equal(await other.inputValue('#d-memo'), '쓰던 메모');
        await other.close();
        await tab.locator('#list [data-id="' + a.id + '"]').click();
        assert.equal(await tab.inputValue('#d-memo'), memo);
        assert.equal(await tab.evaluate(() => window.hacked), undefined);

        // 두 번 불러와도 같다. 내용이 다르면 이 기기의 것을 남긴다.
        let before = await raw();
        await load(first, '새로 추가할 기록이 없어요');
        assert.match(await status.innerText(), /이미 있어 그대로 둔 기록: 6건/);
        assert.equal(await raw(), before);
        await load(file([{ id: a.id, visit: '2026-12-09', memo: '다른 메모' }, { id: c.id, saved: true }]), '추가: 저장 1곳');
        assert.match(await status.innerText(), /이 기기의 것을 남긴 기록: 방문일 1건, 메모 1건/);
        assert.equal(await tab.inputValue('#d-memo'), memo);

        // 저장하면 쓰던 메모까지 들어가고, 받은 파일을 빈 기기에서 불러오면 같아진다.
        await tab.fill('#d-memo', '고친 메모');
        const [download] = await Promise.all([tab.waitForEvent('download'), save.click()]);
        assert.match(download.suggestedFilename(), /^brewmap-records-\d{4}-\d\d-\d\d\.json$/);
        assert.match(await status.innerText(), /카페 5곳의 기록을 파일로 만들었어요/);
        const text = await readFile(await download.path(), 'utf8');
        const data = JSON.parse(text);
        assert.deepEqual(Object.keys(data), ['app', 'version', 'created', 'records']);
        assert.equal(data.records.find((r) => r.id === a.id).memo, '고친 메모');
        assert(data.records.every((r) => Object.keys(r).every((k) => ['id', 'saved', 'visit', 'memo'].includes(k))));
        before = await raw();
        await tab.evaluate((k) => localStorage.removeItem(k), key);
        await load(text, '불러왔어요');
        assert.deepEqual(new Map(JSON.parse(await raw())), new Map(JSON.parse(before)));

        // 합쳐진 카페의 예전 기록은 따로 보관했다고 알린다.
        const [from, to] = [...replacedCafes].at(-1);
        await load(file([{ id: from, memo: '예전' }, { id: to, memo: '지금' }]), '추가: 메모 1건');
        assert.match(await status.innerText(), /합쳐진 카페의 예전 기록은 화면에 보이지 않지만 이 기기에 보관했어요: 메모 1건/);
        assert.doesNotMatch(await status.innerText(), /이 기기의 것을 남긴/);

        // 잘못된 파일과 저장 실패는 기존 기록을 바꾸지 않는다.
        before = await raw();
        const good = { id: actual.at(-1).id, saved: true };
        for (const [value, message] of [
          ['{broken', '손상됐어요'],
          [' '.repeat(20 * 1024 * 1024 + 1), '너무 커요'],
          [file([good, { id: 'x', visit: '2026-02-30' }]), '날짜가 잘못된'],
          [file([good, { id: 'x', memo: 'x'.repeat(2001) }]), '2,000자가 넘는'],
        ]) {
          await load(value, message);
          assert.match(await status.innerText(), /기존 기록은 그대로예요/);
          assert.equal(await raw(), before);
        }
        await tab.evaluate(() => {
          Storage.prototype.setItem = () => {
            throw new DOMException('full', 'QuotaExceededError');
          };
        });
        const numbers = await count(tab);
        await load(file([good]), '저장 공간이 부족하거나');
        assert.deepEqual([await raw(), await count(tab)], [before, numbers]);
      },
      async 'other tabs keep the newest memo'(tab) {
        const open = async (t) => {
          await t.goto(base + '/?cafe=' + actual[0].id);
          await t.waitForSelector('#detail:not([hidden])');
        };
        const memo = (t) => t.inputValue('#d-memo');
        const saved = () =>
          tab.evaluate((id) => new Map(JSON.parse(localStorage.getItem('brewmap.guest.v2'))).get(id).memo, actual[0].id);
        const other = await tab.context().newPage();
        const save = async (text) => {
          await other.fill('#d-memo', text);
          await other.click('#d-memo-save');
          await other.waitForFunction(() => /저장했습니다/.test(document.querySelector('#d-memo-status').textContent));
          await settle(tab);
        };
        await Promise.all([open(tab), open(other)]);
        await save('처음');
        assert.equal(await memo(tab), '처음');
        // 빈칸이나 줄바꿈만 친 것은 고친 글이 아니다. 다른 탭의 새 메모를 옛 메모로 덮지 않는다.
        for (const [i, extra] of [' ', '\n', '  \n'].entries()) {
          await tab.fill('#d-memo', (await memo(tab)) + extra);
          await save('새 메모 ' + i);
          assert.equal(await memo(tab), '새 메모 ' + i);
          await tab.click('#d-close');
          await settle(tab);
          assert.equal(await saved(), '새 메모 ' + i);
          await open(tab);
        }
        // 메모가 그대로면 치던 빈칸을 지우지 않고, 실제로 고치던 글도 남긴다.
        await tab.fill('#d-memo', '새 메모 2 ');
        await other.click('#d-save');
        await tab.waitForSelector('#d-save[aria-pressed=true]');
        assert.equal(await memo(tab), '새 메모 2 ');
        await tab.fill('#d-memo', '고치던 글');
        await save('다른 탭');
        assert.equal(await memo(tab), '고치던 글');
        await other.close();
      },
      // 저장을 누르지 않고 새로고침하거나, 다른 곳으로 가거나, 탭을 닫거나, 다른 앱으로 넘어간다.
      async 'a memo being typed survives leaving'(tab) {
        const stored = (t) => t.evaluate(() => localStorage.getItem('brewmap.guest.v2'));
        const open = async (t) => {
          await t.goto(base + '/?cafe=' + actual[0].id);
          await t.waitForSelector('#shell:not([inert]) #detail:not([hidden])');
        };
        const hide = (t) =>
          t.evaluate(() => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
          });
        const leave = {
          reload: (t) => t.reload(),
          address: (t) => t.goto('about:blank'),
          close: (t) => t.close({ runBeforeUnload: true }),
          hide,
        };
        await open(tab);
        for (const [name, go] of Object.entries(leave)) {
          await tab.evaluate(() => localStorage.clear());
          // 바꾸지 않았거나 빈칸만 친 메모로는 기록이 생기지 않는다.
          for (const [text, memo] of [[null, null], [' \n', null], ['쓰던 ' + name, '쓰던 ' + name]]) {
            const other = await tab.context().newPage();
            await open(other);
            if (text) await other.fill('#d-memo', text);
            const gone = name === 'close' && other.waitForEvent('close');
            await go(other);
            await gone;
            const saved = JSON.parse(await stored(tab));
            assert.deepEqual(saved, memo && [[actual[0].id, { memo }]], name + ' ' + JSON.stringify(text));
            if (name !== 'close') await other.close();
          }
          // 저장한 메모를 고치지 않고 떠나면 그대로다.
          const before = await stored(tab);
          const again = await tab.context().newPage();
          await open(again);
          assert.equal(await again.inputValue('#d-memo'), '쓰던 ' + name);
          await hide(again);
          await again.close();
          assert.equal(await stored(tab), before);
        }
      },
      async 'place words with endings still find cafes'(tab) {
        const conds = () => tab.locator('.cond').allTextContents();
        const find = async (q, query = {}) => {
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await rows(tab).first().waitFor();
          await tab.fill('#search', q);
          return {
            ids: await rows(tab).evaluateAll((l) => l.map((e) => e.dataset.id)),
            count: await tab.locator('#result-count').innerText(),
          };
        };
        for (const [q, plain] of [
          ['해운대에서 디카페인', '해운대 디카페인'],
          ['성수역 핸드드립', '성수 핸드드립'],
          ['서면역 디카페인', '서면 디카페인'],
          ['서면역 근처 디카페인', '서면 디카페인'],
          ['전포동', '전포'],
          ['망원동', '망원'],
          ['해운대역근처에서', '해운대'],
          // 주소에 역 이름이 든 카페가 있어도 그 동네를 모두 찾는다. 「성수역 근처」와 같아야 한다.
          ['성수역', '성수'],
          ['성수역 근처', '성수'],
          ['강남역 디카페인', '강남 디카페인'],
          ['선릉역에서', '선릉'],
          // 「서울」이 되면 서울 전체가 나온다.
          ['서울역 근처', '서울역'],
          ['서울역에서', '서울역'],
        ]) {
          const wanted = await find(plain);
          assert(wanted.ids.length > 0, plain);
          assert.deepEqual(await find(q), wanted, q);
          // 무엇으로 찾았는지는 걸린 조건에 나온다. 친 글과 주소는 그대로 둔다.
          assert.deepEqual([await conds(), await tab.inputValue('#search'), param(tab, 'q')], [['“' + plain + '”'], q, q]);
          assert.equal(await tab.locator('#empty-report-wrap').isVisible(), false);
        }
        // 다른 도시에만 있으면 0곳이지만, 도시 버튼으로 어디에 있는지 보이고 새 카페 제보를 권하지 않는다.
        assert.equal((await find('성수역 핸드드립', { city: '부산' })).ids.length, 0);
        assert.deepEqual(await tab.locator('#city-row .is-empty').allTextContents(), []);
        assert.equal(await tab.locator('#empty-report-wrap').isVisible(), false);
        // 그대로 찾아 나오는 것이 있으면 떼지 않는다. 「명동」을 「명」으로, 「동」을 빈말로 바꾸지도 않는다.
        for (const q of ['서울역', '명동', '동', '성수']) {
          const { count } = await find(q);
          assert.deepEqual(await conds(), ['“' + q + '”']);
          assert(Number(count.match(/(\d+)곳/)[1]) > 0, q);
        }
        // 주소에만 「성수역」이 든 카페도 빠지지 않는다. 「서울역」은 서울 전체가 아니다.
        const station = actual.filter((c) => c.address.includes('성수역'));
        const { count: seongsu } = await find('성수역');
        assert(station.length > 0 && Number(seongsu.match(/(\d+)곳/)[1]) > station.length, seongsu);
        for (const c of station) assert((await find('성수역 ' + c.name)).ids.includes(c.id), c.name);
        assert.equal(Number((await find('서울역')).count.match(/(\d+)곳/)[1]), actual.filter((c) => [c.name, c.area, c.areaName, c.address].join(' ').includes('서울역')).length);
        // 떼고 찾아도 없으면 친 글 그대로 보여 주고 제보를 권한다.
        for (const q of ['없는커피XYZ역', '근처', '에서']) {
          assert.equal((await find(q)).ids.length, 0, q);
          assert.deepEqual([await conds(), await tab.locator('#empty-report-wrap').isVisible()], [['“' + q + '”'], true]);
        }
      },
      async 'everyday place names find their neighborhoods'(tab) {
        const cityName = { busan: '부산', seoul: '서울' };
        const areaOf = (c) => cityName[c.city] + '/' + c.area;
        const known = new Set(catalog.map(areaOf));
        for (const [word, areas] of AREA_ALIAS) for (const area of areas) assert(known.has(area), word + ' ' + area);
        // 예전 부산 목록에는 새 상권이 없다.
        if (actual !== catalog) return;
        const open = async (q, query = {}) => {
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + new URLSearchParams({ ...query, q }));
          await tab.waitForSelector('#shell:not([inert])');
          return tab.evaluate(() => {
            while (!document.querySelector('#more').hidden) document.querySelector('#more').click();
            return [...document.querySelectorAll('#list .row')].map((e) => e.dataset.id);
          });
        };
        const openSorted = async (...query) => (await open(...query)).sort();
        const inAreas = (areas, more = () => true) => catalog.filter((c) => areas.includes(c.area) && more(c)).map((c) => c.id);
        const everyone = await open('');
        assert.equal(everyone.length, catalog.length);
        const seongsu = ['성수2가', '연무장길', '뚝섬', '서울숲'];
        const anguk = ['북촌', '삼청', '인사·안국'];
        const hongdae = ['홍대입구', '연남동', '상수'];
        for (const area of ['홍대입구', '신촌', '송리단', '방이', '잠실']) assert(known.has('서울/' + area), area);
        for (const [q, areas] of [
          ['남포', ['남포·광복', '중앙동']],
          ['남포동', ['남포·광복', '중앙동']],
          ['온천장', ['부산대·금정']],
          ['온천장역 근처', ['부산대·금정']],
          ['자갈치역', ['남포·광복']],
          ['을지로4가역', ['을지로', '광희동', '필동']],
          ['신용산', ['용산']],
          ['한강진역 근처', ['한남동']],
          ['영등포구청', ['당산']],
          ['경복궁역', ['서촌']],
          ['숙대입구역', ['남영·서울역']],
          ['삼성중앙역', ['삼성']],
          ['한티', ['선릉·대치']],
          ['효창공원앞역', ['효창']],
          ['문래창작촌', ['문래']],
          ['부산대', ['부산대·금정']],
          ['장전동', ['부산대·금정']],
          ['센텀', ['센텀시티']],
          ['초량', ['동구']],
          ['부산역', ['동구']],
          ['부산역 근처', ['동구']],
          ['성수동', seongsu],
          ['성수동에서', seongsu],
          ['안국', anguk],
          ['안국역', anguk],
          ['북촌', ['북촌', '삼청']],
          ['삼청동', ['북촌', '삼청']],
          ['인사동', ['인사·안국']],
          ['종로', ['인사·안국']],
          ['충무로', ['필동']],
          ['동대문', ['광희동']],
          ['신사', ['가로수길']],
          ['신사역', ['가로수길']],
          ['도산공원', ['압구정']],
          ['용리단길', ['용산']],
          ['홍대', hongdae],
          ['홍대역', hongdae],
          ['홍대입구역', hongdae],
          ['홍대입구역 근처에서', hongdae],
          ['서교동', hongdae],
          ['잠실역', ['잠실']],
          ['방이동', ['방이']],
          ['송리단', ['송리단']],
          ['신촌역', ['신촌']],
          // 주소에 동을 적은 카페가 몇 곳뿐이어도 그 이름의 지역을 모두 찾는다.
          ['역삼동', ['역삼']],
          ['청담동', ['청담']],
          ['망미동', ['망미·수영']],
          ['광안동', ['광안리·남천']],
        ]) {
          const list = await open(q);
          const ids = new Set(list);
          // 찾은 말이 글자로 든 카페가 먼저 나온다. 두 무리 안의 순서는 검색하지 않은 목록과 같다.
          const text = (await tab.locator('.cond').first().textContent()).slice(1, -1);
          const direct = (id) => {
            const c = catalog.find((c) => c.id === id);
            return [c.name, c.address, areaOf(c)].join(' ').includes(text);
          };
          const first = everyone.filter((id) => ids.has(id) && direct(id));
          assert.deepEqual(list, [...first, ...everyone.filter((id) => ids.has(id) && !direct(id))], q);
          for (const id of inAreas(areas)) assert(ids.has(id), q + ' ' + id);
          assert.equal(await tab.locator('#empty-report-wrap').isVisible(), false, q);
        }
        // 글자로 찾던 카페는 별명이 생겨도 남는다. 종로구의 다른 동네도 그대로 나온다.
        const jongno = new Set(await open('종로'));
        for (const c of catalog.filter((c) => c.address.includes('종로'))) assert(jongno.has(c.id), c.id);
        // 이름이 비슷해도 다른 곳은 섞이지 않는다.
        for (const [q, areas] of [
          ['부산역', ['동구']],
          ['성수동', seongsu],
          ['홍대', hongdae],
          ['서교동', hongdae],
          ['도산공원', ['압구정']],
          ['동대문', ['광희동']],
        ])
          assert.deepEqual(await openSorted(q), inAreas(areas).sort(), q);
        assert.deepEqual(await open('동대문구'), []);
        assert.match(await tab.locator('#empty').innerText(), /동대문구에는 아직 등록된 카페가 없어요/);
        // 메뉴와 함께 써도 되고, 주소로 열거나 직접 쳐도 같다.
        // 자유 검색은 디카페인 음료와 디카페인 원두를 모두 찾는다.
        const decaf = inAreas(hongdae, (c) => c.capabilities.some((tag) => tag === 'decaf' || tag === 'decaf_bean')).sort();
        const beans = inAreas(hongdae, (c) => c.capabilities.includes('decaf_bean')).sort();
        assert(beans.length > 0);
        assert.deepEqual(await openSorted('홍대 디카페인원두'), beans);
        assert.deepEqual(await openSorted('홍대입구역 근처 디카페인'), decaf);
        const bangiFlatWhites = inAreas(['방이'], (c) => c.capabilities.includes('flat_white')).sort();
        assert(bangiFlatWhites.includes('bangi-entete-coffee-roastery'));
        assert.deepEqual(await openSorted('방이동 플랫화이트'), bangiFlatWhites);
        // 신촌 상권 외에도 신촌로 주소가 검색된다.
        const sinchonDecaf = await open('신촌역 디카페인');
        assert(sinchonDecaf.includes('sinchon-coffee-doga-heritage'));
        assert(sinchonDecaf.includes('hongdae-teal-roasters'));
        const stationFlatWhites = inAreas(['동구'], (c) => c.capabilities.includes('flat_white')).sort();
        assert(stationFlatWhites.includes('busan-de-mer-station'));
        assert(stationFlatWhites.includes('busan-andgrey-station'));
        assert.deepEqual(await openSorted('부산역 플랫화이트'), stationFlatWhites);
        await tab.goto(base);
        await rows(tab).first().waitFor();
        await tab.fill('#search', '홍대 디카페인');
        assert.equal(await tab.locator('#result-count').innerText(), '카페 ' + decaf.length + '곳');
        assert.deepEqual(await tab.locator('.cond').allTextContents(), ['“홍대 디카페인”']);
        // 「온천장」이 이름에 든 두 곳이 먼저 나온다. 「가까운 순」을 켜면 거리만 따른다.
        const named = (await open('온천장')).slice(0, 2).map((id) => catalog.find((c) => c.id === id));
        assert(named.every((c) => c.name.includes('온천장')), named.map((c) => c.name).join());
        const far = catalog.find((c) => c.area === '부산대·금정' && !(c.name + c.address).includes('온천장'));
        await tab.context().grantPermissions(['geolocation'], { origin: base });
        await tab.context().setGeolocation({ latitude: far.latitude, longitude: far.longitude, accuracy: 10 });
        await tab.click('#near-btn');
        await tab.waitForSelector('#near-btn[aria-pressed=true]');
        assert.equal(await rows(tab).first().getAttribute('data-id'), far.id);
        // 다른 도시를 고르면 0곳이지만 새 카페 제보는 권하지 않는다.
        assert.deepEqual(await open('홍대', { city: '부산' }), []);
        assert.equal(await tab.locator('#empty-report-wrap').isVisible(), false);
      },
      // 영문 이름, 메뉴의 다른 이름, 구 이름처럼 짧은 줄에 없는 말로 찾아도 왜 나왔는지 보인다.
      async 'rows show the words that found them'(tab) {
        await tab.setViewportSize({ width: 320, height: 740 });
        const plain = async (id) => {
          const c = actual.find((c) => c.id === id);
          await tab.goto(base + '/?q=' + encodeURIComponent(shortName(c.name)));
          return tab.locator('#list [data-id="' + id + '"]').innerText();
        };
        const e55 = actual.find((c) => c.name.includes('E55'));
        assert.doesNotMatch(await plain(e55.id), /E55/);
        for (const q of ['E55', '라떼', '핸드드립', 'decaf', 'cold brew', '강남구', '구포동', 'roasters', '강남구 라떼']) {
          await tab.goto(base + '/?q=' + encodeURIComponent(q));
          await rows(tab).first().waitFor();
          const seen = await rows(tab).evaluateAll((list) =>
            list.map((row) => ({
              text: row.innerText,
              cut: [...row.querySelectorAll('.is-full')].some((e) => e.scrollWidth > e.clientWidth),
              // 찾은 메뉴는 맨 앞에 굵게 있어 「…」 뒤에 숨지 않는다.
              strong: [...row.querySelectorAll('.row-tags b')].every((b) => b.getBoundingClientRect().right <= row.getBoundingClientRect().right),
            })),
          );
          for (const { text, cut, strong } of seen) {
            for (const word of q.toLowerCase().split(' ')) assert(text.toLowerCase().includes(word), q + ' ' + text);
            assert.deepEqual([cut, strong], [false, true], q + ' ' + text);
          }
        }
        // 검색하지 않은 목록과, 찾은 말이 이미 보이는 줄은 짧은 모양 그대로다.
        for (const url of ['/', '/?q=' + encodeURIComponent('망원'), '/?q=' + encodeURIComponent('망원 카페')]) {
          await tab.goto(base + url);
          await rows(tab).first().waitFor();
          assert.equal(await tab.locator('#list .is-full, #list .row-tags b').count(), 0, url);
        }
      },
      async 'a cafe is found by its other spelling'(tab) {
        await tab.goto(base + '/?q=' + encodeURIComponent('까페한약방'));
        await tab.waitForSelector('#shell:not([inert])');
        assert.deepEqual(await rows(tab).evaluateAll((l) => l.map((e) => e.dataset.id)), ['myeongdong-coffee-hanyakbang']);
        // 화면에는 등록된 이름이 나온다.
        assert.match(await rows(tab).first().innerText(), /커피한약방/);
        assert.doesNotMatch(await tab.locator('#list').innerText(), /까페한약방/);
      },
      // 버튼에 카페 수를 적지 않는다. 대신 누르면 0곳이 되는 버튼은 점선으로 구별된다.
      async 'buttons carry no counts and show dead ends'(tab) {
        const looks = () =>
          tab.evaluate(() => {
            // 켜지 않은 버튼을 하나씩 눌러 결과 수를 보고 되돌린다. 다시 그린 버튼은 이름으로 찾는다.
            const at = (row, key) => document.querySelector(row + ' [data-key="' + CSS.escape(key) + '"]');
            const found = () =>
              document.querySelector('#result-bar').hidden
                ? document.querySelectorAll('#list .row').length
                : Number(document.querySelector('#result-count').textContent.match(/(\d+)곳$/)[1]);
            return ['#area-row', '#tag-row'].flatMap((row) => {
              const on = document.querySelector(row + ' .is-on')?.dataset.key;
              return [...document.querySelectorAll(row + ' .chip:not(.is-on)')].map(({ dataset: { key } }) => {
                const chip = at(row, key);
                const [marked, title, line] = [chip.classList.contains('is-empty'), chip.title, getComputedStyle(chip).borderTopStyle];
                const { width } = chip.getBoundingClientRect();
                chip.classList.toggle('is-empty');
                const same = Math.abs(chip.getBoundingClientRect().width - width) < 3;
                chip.classList.toggle('is-empty');
                chip.click();
                const count = found();
                if (row === '#area-row') at(row, on).click();
                else chip.click();
                return { key, marked, told: !!title && line === 'dashed', count, same };
              });
            });
          });
        let empty = 0;
        for (const width of [320, 390, 844, 1440]) {
          await tab.setViewportSize({ width, height: 844 });
          for (const query of [{}, { city: '서울' }, { city: '부산', coffee: 'flat_white,cold_brew' }, { city: '서울', q: '모모스' }, { city: '서울', tab: 'saved' }]) {
            const at = width + ' ' + JSON.stringify(query);
            await tab.goto('about:blank');
            await tab.goto(base + '/?' + new URLSearchParams(query));
            await tab.waitForSelector('#shell:not([inert])');
            for (const { key, marked, told, count, same } of await looks()) {
              assert.deepEqual([marked, told, same], [count === 0, count === 0, true], at + ' ' + key);
              empty += marked;
            }
            const names = new Set([...placed.map((c) => c.areaName), '서울', '부산', '전체']);
            for (const name of await tab.locator('#city-row .chip, #area-row .chip').allTextContents()) assert(names.has(name), at + ' ' + name);
            for (const name of await tab.locator('#tag-row .chip').allTextContents()) assert.doesNotMatch(name, /\d/, at);
            assert.doesNotMatch(await tab.locator('.dist-side').innerText(), /\d/, at);

            assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, at);
          }
        }
        assert(empty > 20);
        // 0곳이 되는 도시도 알 수 있다.
        await tab.goto(base + '/?q=' + encodeURIComponent('망원'));
        await rows(tab).first().waitFor();
        assert.deepEqual(await tab.locator('#city-row .is-empty').allTextContents(), ['부산']);
        assert.equal(await tab.getByRole('button', { name: '서울', exact: true }).count(), 1);
        // 빠른 추천의 도시, 구 버튼에도 수가 없다.
        await tab.goto(base);
        await rows(tab).first().waitFor();
        await tab.click('#quick-open');
        for (const key of ['decaf', '', '서울']) {
          await tab.locator('#quick-options [data-key="' + key + '"]').press('Enter');
          for (const text of await tab.locator('#quick-options button').allInnerTexts()) assert.doesNotMatch(text, /\d+(곳|개)/);
        }
      },
      async 'numbers stay clear of the map buttons'(tab) {
        const covered = (district) =>
          tab.evaluate((district) => {
            const map = document.querySelector('#dist-map-wrap');
            const frame = map.getBoundingClientRect();
            const boxes = [...map.querySelectorAll('button, .map-zoom-badge, .credit')]
              .map((e) => e.getBoundingClientRect())
              .filter((b) => b.width);
            const numbers = [...document.querySelectorAll('.dist-cluster')].filter(
              (g) => !district || window.districtOf[g.dataset.key] === district,
            );
            const at = numbers.map((g) => {
              const b = g.querySelector('.dist-cluster-hit').getBoundingClientRect();
              return { name: g.getAttribute('aria-label'), x: b.left + b.width / 2, y: b.top + b.height / 2 };
            });
            const inside = (p, b) => p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom;
            return {
              count: at.length,
              bad: at.filter((p) => !inside(p, frame) || boxes.some((b) => inside(p, b))).map((p) => p.name),
            };
          }, district);
        for (const width of [320, 390]) {
          await tab.setViewportSize({ width, height: 780 });
          for (const [city, code] of [['서울', 'seoul'], ['부산', 'busan']]) {
            const cafes = actual.filter((c) => c.city === code);
            await tab.goto(base + '/?city=' + encodeURIComponent(city));
            await tab.waitForSelector('#shell:not([inert])');
            await tab.evaluate((map) => (window.districtOf = map), Object.fromEntries(cafes.map((c) => [c.id, districtOf(c)])));
            const press = (selector) => tab.locator(selector).evaluate((e) => e.dispatchEvent(new MouseEvent('click', { bubbles: true })));
            const areas = await tab.locator('#area-row [data-key]').evaluateAll((all) => all.map((e) => e.dataset.key));
            for (const area of areas.filter((a) => a !== 'all')) {
              await press('#area-row [data-key="' + area + '"]');
              const { count, bad } = await covered();
              assert(count > 0, area);
              assert.deepEqual(bad, [], width + ' ' + area);
            }
            for (const district of Object.keys(countByDistrict(cafes))) {
              await press('#area-row [data-key=all]');
              await press('.dist-land[data-district="' + district + '"]');
              const { count, bad } = await covered(district);
              assert(count > 0, district);
              assert.deepEqual(bad, [], width + ' ' + district);
              assert.equal(await tab.locator('#map-zoom-badge').innerText(), district);
            }
          }
        }
      },
      async 'the detail pin points at the cafe'(tab) {
        const image = await readFile('favicon-16x16.png');
        await tab.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ contentType: 'image/png', body: image }));
        const cafe = actual[0];
        const world = getMapProvider().project(cafe.latitude, cafe.longitude, 16);
        for (const width of [390, 1440]) {
          await tab.setViewportSize({ width, height: 844 });
          await tab.goto(base + '/?cafe=' + cafe.id);
          await tab.waitForFunction(() => {
            const images = [...document.querySelectorAll('#d-map img')];
            return images.length > 1 && images.every((img) => img.complete && img.naturalWidth > 0);
          });
          const gap = await tab.evaluate((at) => {
            const tile = document.querySelector('.detail-tiles img');
            const [x, y] = tile.src.match(/16\/(\d+)\/(\d+)\.png$/).slice(1).map(Number);
            const from = tile.getBoundingClientRect();
            const pin = document.querySelector('.detail-marker').getBoundingClientRect();
            return [pin.left + pin.width / 2 - (from.left + at.x - x * 256), pin.bottom - (from.top + at.y - y * 256)];
          }, world);
          assert(gap.every((v) => Math.abs(v) <= 1), width + ' ' + gap);
        }
      },
      async 'first cafes show before the program is ready'(tab) {
        const early = tab.locator('#shell[inert] #list .row');
        const html = () => tab.locator('#list .row').evaluateAll((all) => all.map((e) => e.outerHTML));
        const errors = [];
        tab.on('pageerror', (e) => errors.push(e.message));
        const latest = await apiCafes(actual);
        assert.equal(latest.length, actual.length);
        let cafes = latest;
        let asked = 0;
        let release;
        await tab.route('**/api/cafes', async (r) => {
          asked++;
          await new Promise((done) => (release = done));
          return cafes ? r.fulfill({ json: { cafes } }) : r.fulfill({ status: 503, json: {} });
        });
        // 프로그램을 받지 못한 동안에도 첫 목록이 보이고 최신 목록은 이미 요청했다.
        let scripts;
        await tab.route('**/_next/**/*.js', async (r) => {
          await scripts;
          return r.continue();
        });
        const open = async (query = '') => {
          asked = 0;
          release = null;
          let start;
          scripts = new Promise((done) => (start = done));
          await tab.goto('about:blank');
          await tab.goto(base + '/' + query, { waitUntil: 'commit' });
          await tab.waitForSelector('#more', { state: 'attached' });
          while (!release) await tab.waitForTimeout(20);
          return async () => {
            start();
            release();
            await tab.waitForSelector('#shell:not([inert])');
            assert.equal(asked, 1, query);
          };
        };
        let finish;
        // 최신 목록이나 예비 목록으로 바뀌어도 첫 20곳은 자리와 내용이 그대로다.
        for (const width of [390, 1440]) {
          await tab.setViewportSize({ width, height: 844 });
          for (cafes of [latest, null]) {
            finish = await open();
            assert.equal(await early.count(), 20);
            assert(await early.first().isVisible());
            const first = await html();
            await finish();
            if (actual === catalog) assert.deepEqual((await html()).slice(0, 20), first, width + (cafes ? ' latest' : ' fallback'));
          }
        }

        // 그 사이 폐업한 카페는 최신 목록이 오면 사라진다.
        cafes = latest.slice(1);
        finish = await open();
        if (actual === catalog) assert.equal(await early.first().getAttribute('data-id'), latest[0].id);
        await finish();
        assert.equal(await tab.locator('#list [data-id="' + latest[0].id + '"]').count(), 0);
        assert.equal(await rows(tab).first().getAttribute('data-id'), latest[1].id);

        // 조건이 있는 주소에서는 조건에 맞지 않는 카페를 먼저 보여 주지 않는다.
        cafes = latest;
        for (const query of ['?q=서촌', '?city=서울', '?coffee=decaf', '?tab=saved', '#saved']) {
          finish = await open(query);
          assert.equal(await early.count(), 0, query);
          await finish();
        }

        // 목록을 내려 보는 동안 앞 카페에 메모가 붙어도 보던 카페가 밀리지 않는다.
        await tab.evaluate(
          (ids) => localStorage.setItem('brewmap.guest.v2', JSON.stringify(ids.map((id) => [id, { memo: '메모' }]))),
          latest.slice(0, 4).map((c) => c.id),
        );
        const top = (id) => tab.locator('#list [data-id="' + id + '"]').evaluate((e) => e.getBoundingClientRect().top);
        for (const width of [390, 1440]) {
          await tab.setViewportSize({ width, height: 844 });
          finish = await open();
          await tab.evaluate(() => scrollTo(0, 1700));
          const id = await tab.evaluate(
            () => [...document.querySelectorAll('#list .row')].find((e) => e.getBoundingClientRect().bottom > 0).dataset.id,
          );
          const before = await top(id);
          await finish();
          await settle(tab);
          assert.equal(await tab.locator('#list .memo-preview').count(), 4);
          assert(Math.abs((await top(id)) - before) < 2, width + ' ' + before + ' ' + (await top(id)));
        }

        // 이름과 메모에 든 기호는 글자로만 보인다.
        const odd = '<img src=x onerror=alert(1)> & "커피" \'집\'';
        cafes = [{ ...latest[0], name: odd, address: odd }, ...latest.slice(1)];
        await tab.evaluate(
          ([id, memo]) => localStorage.setItem('brewmap.guest.v2', JSON.stringify([[id, { saved: true, visit: '2026-12-01', memo }]])),
          [latest[0].id, odd],
        );
        await (await open())();
        const row = rows(tab).first();
        assert.equal(await row.locator('.row-name').textContent(), odd);
        assert.equal(await row.locator('.memo-preview-text').textContent(), odd);
        assert((await row.locator('.row-where').textContent()).endsWith(odd));
        assert.deepEqual(await row.locator('.tag').allTextContents(), ['저장', '방문']);
        assert.equal(await row.locator('img').count(), 0);
        assert.deepEqual(errors, []);
      },
      async 'a silent API falls back 12 seconds after the program starts'(tab) {
        // 시계를 멈춰 두어, 느린 컴퓨터에서 확인하는 동안 흐른 시간이 12초에 섞이지 않게 한다.
        // 설치한 뒤 pauseAt 까지 실제 시간이 흐르므로 넉넉히 앞의 시각에서 멈춘다. 그 전에는 화면을 열지 않는다.
        await tab.clock.install({ time: 0 });
        await tab.clock.pauseAt(5000);
        await tab.addInitScript(() => {
          const { match } = CacheStorage.prototype;
          CacheStorage.prototype.match = async function (...args) {
            const saved = await match.apply(this, args);
            window.savedChecked = true;
            return saved;
          };
        });
        await tab.route('**/api/cafes', () => {});
        await tab.goto(base, { waitUntil: 'commit' });
        // 12초는 프로그램이 저장해 둔 목록이 있는지 찾아본 뒤부터 센다. 그 전에 시계를 돌리면 돌린 만큼 늦게 끝난다.
        await tab.waitForFunction(() => window.savedChecked);
        await tab.clock.runFor(11000);
        assert.equal(await tab.locator('#shell').evaluate((e) => e.inert), true);
        await tab.clock.runFor(2000);
        await tab.waitForSelector('#shell:not([inert])');
        assert.match(await tab.locator('#load-state').innerText(), /저장해 둔 목록/);
      },
      async 'cafe links do not move the page sideways'(tab) {
        await tab.addInitScript(() => {
          window.moved = 0;
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) if (!e.hadRecentInput) window.moved += e.value;
          }).observe({ type: 'layout-shift', buffered: true });
        });
        await tab.setViewportSize({ width: 1440, height: 900 });
        const left = () => tab.locator('.app-title').evaluate((e) => Math.round(e.getBoundingClientRect().left));
        const seoul = 'city=' + encodeURIComponent('서울') + '&';
        for (const id of [actual[0].id, 'no-such-cafe', seoul]) {
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + (id === seoul ? seoul + 'cafe=' + actual[0].id : 'cafe=' + id), { waitUntil: 'commit' });
          await tab.waitForSelector('#shell:not([inert])');
          await settle(tab);
          assert.equal(await tab.locator('#shell').evaluate((e) => e.classList.contains('has-detail')), true);
          const moved = await tab.evaluate(() => window.moved);
          assert(moved < 0.1, id + ' ' + moved);
        }
        await tab.goto(base + '/?cafe=no-such-cafe');
        await tab.waitForSelector('#shell:not([inert])');
        // 없는 카페 주소에서도 카페를 열 때 목록이 움직이지 않고, 닫으면 평소 자리로 돌아간다.
        const before = await left();
        await rows(tab).first().click();
        assert.equal(await left(), before);
        await tab.click('#d-close');
        await settle(tab);
        assert((await left()) - before > 100);
      },
      async 'detail explains how it was checked'(tab) {
        await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
        await rows(tab).first().waitFor();
        await rows(tab).first().click();
        const how = tab.locator('#d-how');
        const opened = () => how.evaluate((e) => e.open);
        assert.equal(await opened(), false);
        const summary = how.locator('summary');
        assert.equal(await summary.innerText(), '어떻게 확인했나요?');
        await summary.press('Enter');
        const id = new URL(tab.url()).searchParams.get('cafe');
        const [year, month, day] = actual.find((c) => c.id === id).verifiedAt.split('-').map(Number);
        assert.deepEqual(await how.locator('li').allInnerTexts(), [
          '브루맵이 모은 자료로 정리했어요. 매장의 전체 메뉴는 아니에요.',
          `${year}년 ${month}월 ${day}일에 정리했어요. 매장을 방문한 날은 아니에요.`,
          '바뀌었을 수 있으니, 가기 전에 지도나 매장에서 확인해 주세요.',
        ]);
        // 저장해도 펼친 채로 있고, 근처 카페나 목록에서 다른 카페로 옮기거나 다시 열면 접힌다.
        await tab.click('#d-save');
        await settle(tab);
        assert.equal(await opened(), true);
        const moves = ['.nearby-cafe >> nth=0', '#list .row >> nth=2', null];
        for (const next of moves) {
          if (next) await tab.click(next);
          else {
            await tab.click('#d-close');
            await settle(tab);
            await rows(tab).nth(2).click();
          }
          assert.equal(await opened(), false, String(next));
          await summary.press(' ');
          assert.equal(await opened(), true);
        }
        assert.doesNotMatch(await tab.locator('body').innerText(), /최근 확인/);
        assert.doesNotMatch(await tab.locator('meta[name=description]').getAttribute('content'), /최근 확인/);
      },
      async 'only an unchecked menu is marked'(tab) {
        const [plain, unchecked] = actual.filter((c) => c.city === 'seoul' && c.capabilities.length > 1);
        const cafes = [plain, { ...unchecked, capabilities: [], confidence: 'X', verifiedAt: '' }];
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes } }));
        await tab.setViewportSize({ width: 390, height: 844 });
        const marks = async (selector) => (await tab.locator(selector).innerText()).match(/메뉴 미확인|메뉴 확인|운영자|자료 정리|검증/g) || [];
        for (const [cafe, expected] of [[plain, []], [unchecked, ['메뉴 미확인']]]) {
          await tab.goto(base + '/?' + new URLSearchParams({ q: cafe.name }));
          await rows(tab).first().waitFor();
          assert.deepEqual(await marks('#list'), expected, 'list ' + cafe.name);
          await tab.click('#map-expand-btn');
          const label = shortName(cafe.name) + ',';
          for (let i = 0; i < 20 && !(await tab.locator('#dist-svg [role=button][aria-label^="' + label + '"]').count()); i++)
            await tab.click('#map-zoom-in');
          await tab.locator('#dist-svg [role=button][aria-label^="' + label + '"]').first().press('Enter');
          assert.deepEqual(await marks('#dist-preview'), expected, 'preview ' + cafe.name);
          await tab.click('#dp-open');
          assert.deepEqual(await marks('#detail'), expected, 'detail ' + cafe.name);
          await tab.click('#d-how summary');
          assert.equal(await tab.locator('#d-how li').filter({ visible: true }).count(), cafe === plain ? 3 : 2);
        }
      },
      async 'nearby cafes open in the same detail'(tab) {
        const at = (c) => [c.latitude, c.longitude].map((v) => (v * Math.PI) / 180);
        const meters = (a, b) => {
          const [[lat1, lng1], [lat2, lng2]] = [at(a), at(b)];
          const cos = Math.sin(lat1) * Math.sin(lat2) + Math.cos(lat1) * Math.cos(lat2) * Math.cos(lng1 - lng2);
          return 6371000 * Math.acos(Math.min(1, cos));
        };
        const near = (cafe, list = actual) =>
          list
            .filter((c) => c !== cafe && meters(cafe, c) <= 1000)
            .sort((a, b) => meters(cafe, a) - meters(cafe, b))
            .slice(0, 3);
        const names = () => tab.locator('.nearby-cafe span:first-child').allTextContents();
        const open = async (query) => {
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await tab.waitForSelector('#shell:not([inert])');
        };
        // 세 곳의 거리가 서로 뚜렷이 다른 카페로 순서를 본다.
        const apart = (c) => {
          const d = near(c).map((o) => meters(c, o));
          return d.length === 3 && d[0] > 30 && d[1] - d[0] > 20 && d[2] - d[1] > 20 && d[2] < 900;
        };
        const cafe = actual.find((c) => c.city === 'seoul' && c.name.length > 2 && apart(c));
        const expected = near(cafe).map((c) => shortName(c.name));
        // 검색어로 목록에 한 곳만 남아도 등록된 카페 전체에서 찾는다.
        await open({ q: cafe.name });
        await tab.locator('#list [data-id="' + cafe.id + '"]').click();
        assert.deepEqual(await names(), expected);
        assert.match(await tab.locator('#d-nearby-title').innerText(), /직선거리/);
        assert.doesNotMatch(await tab.locator('#d-nearby').innerText(), /분|도보|걸어/);
        const shown = Math.round(meters(cafe, near(cafe)[0]) / 10) * 10;
        await tab.getByRole('button', { name: expected[0] + ', 직선거리 ' + shown + 'm', exact: true }).press('Enter');
        const next = near(cafe)[0];
        assert.equal(await tab.locator('#d-name').innerText(), next.name);
        assert.deepEqual([param(tab, 'cafe'), param(tab, 'q')], [next.id, cafe.name]);
        assert.equal(await focused(tab), 'd-name');
        assert.equal(await tab.locator('#detail').evaluate((e) => e.scrollTop), 0);
        assert.equal((await names()).includes(shortName(next.name)), false);
        // 옮겨 다녀도 뒤로 가기 한 번이면 목록으로 돌아가고, 초점은 처음 연 줄로 간다.
        await tab.locator('.nearby-cafe').first().click();
        for (const close of [() => tab.goBack(), () => tab.click('#d-close'), () => tab.keyboard.press('Escape')]) {
          if (!(await tab.locator('#detail').isVisible())) {
            await tab.locator('#list [data-id="' + cafe.id + '"]').click();
            await tab.locator('.nearby-cafe').first().click();
          }
          await close();
          await tab.waitForSelector('#detail', { state: 'hidden' });
          await settle(tab);
          assert.deepEqual([param(tab, 'cafe'), param(tab, 'q')], [null, cafe.name]);
          assert.equal(await tab.evaluate(() => document.activeElement.dataset.id), cafe.id);
        }
        await tab.goBack();
        assert.equal(tab.url(), 'about:blank');
        // 목록에서 빠진 카페는 나오지 않고, 1km 안에 아무도 없으면 칸을 숨긴다.
        const rest = actual.filter((c) => c !== next);
        const serve = (cafes) => tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes } }));
        await serve(rest);
        await open({ cafe: cafe.id });
        assert.deepEqual(await names(), near(cafe, rest).map((c) => shortName(c.name)));
        await tab.unroute('**/api/cafes');
        const alone = actual.find((c) => !near(c).length);
        await open({ cafe: alone.id });
        assert.equal(await tab.locator('#d-name').innerText(), alone.name);
        assert.equal(await tab.locator('#d-nearby').isVisible(), false);
        // 근처 카페가 없으면 제보 안내가 메모 바로 아래에 다른 칸과 같은 간격으로 온다.
        if (!accounts) {
          const gaps = await tab.locator('.detail-body').evaluate((e) => {
            const shown = [...e.children].filter((o) => o.getClientRects().length).map((o) => o.getBoundingClientRect());
            return [Math.round(shown.at(-1).top - shown.at(-2).bottom), parseFloat(getComputedStyle(e).rowGap)];
          });
          assert.equal(gaps[0], gaps[1]);
        }
      },
      async 'share sends only the cafe'(tab) {
        await tab.addInitScript(() => {
          window.shared = [];
          window.copied = [];
          const set = (key, value) => Object.defineProperty(navigator, key, { configurable: true, value });
          window.setShare = (name) =>
            set('share', name === null ? undefined : async (data) => {
              shared.push(data);
              if (name) throw new DOMException('x', name);
            });
          window.setCopy = (works) =>
            set('clipboard', works === null ? undefined : {
              async writeText(text) {
                if (!works) throw new DOMException('x', 'NotAllowedError');
                copied.push(text);
              },
            });
          setShare('');
          setCopy(true);
        });
        await tab.goto(base + '/?' + new URLSearchParams({ city: '서울', q: '강남구', coffee: 'decaf', tab: 'unvisited' }));
        await rows(tab).first().click();
        const id = await rows(tab).first().getAttribute('data-id');
        const cafe = actual.find((c) => c.id === id);
        const url = base + '/cafe/' + id;
        const button = tab.getByRole('button', { name: '공유', exact: true });
        const press = async (share, copy) => {
          await tab.evaluate(([share, copy]) => (setShare(share), setCopy(copy), (shared.length = copied.length = 0)), [share, copy]);
          await button.press('Enter');
          await settle(tab);
          return tab.evaluate(() => ({
            shared: window.shared,
            copied: window.copied,
            status: document.querySelector('#share-status').textContent,
            shown: document.querySelector('#share-url').hidden ? '' : document.querySelector('#share-url').value,
          }));
        };
        const data = { title: cafe.name + ' · 서울 ' + cafe.area, url };
        const quiet = { shared: [data], copied: [], status: '', shown: '' };
        assert.deepEqual(await press('', true), quiet);
        assert.deepEqual(await press('AbortError', true), quiet, 'closing the share sheet is not an error');
        for (const share of [null, 'NotAllowedError']) {
          const result = await press(share, true);
          assert.deepEqual([result.copied, result.shown], [[url], '']);
          assert.match(result.status, /주소를 복사했어요/);
          assert.equal(await focused(tab), 'd-share');
        }
        for (const copy of [false, null]) {
          const result = await press(null, copy);
          assert.match(result.status, /복사하지 못했어요/);
          assert.equal(result.shown, url);
          assert.equal(await tab.evaluate(() => getSelection().toString() || document.activeElement.value), url);
        }
        await rows(tab).nth(1).click();
        assert.deepEqual([await tab.locator('#share-status').innerText(), await tab.locator('#share-url').isVisible()], ['', false]);
        // 공유가 늦게 실패하는 사이 다른 카페로 옮기거나 닫으면 예전 카페 주소를 복사하지 않는다.
        for (const leave of ['#list .row >> nth=0', '#d-close', null]) {
          if (!(await tab.locator('#detail').isVisible())) await rows(tab).nth(1).click();
          await tab.evaluate(() => {
            setCopy(true);
            copied.length = 0;
            const share = () => new Promise((_, fail) => (window.failShare = () => fail(new DOMException('x', 'NotAllowedError'))));
            Object.defineProperty(navigator, 'share', { configurable: true, value: share });
          });
          await button.click();
          if (leave) await tab.click(leave);
          await tab.evaluate(() => failShare());
          await settle(tab);
          assert.equal(await tab.evaluate(() => copied.length), leave ? 0 : 1);
          assert.equal(await tab.locator('#share-status').textContent(), leave ? '' : '주소를 복사했어요. 원하는 곳에 붙여 넣으세요.');
        }
      },
      async 'switching cafes keeps one entry'(tab) {
        await tab.goto('about:blank');
        await tab.goto(base);
        for (const i of [0, 1, 2]) await rows(tab).nth(i).click();
        await tab.fill('#search', '원두');
        await tab.evaluate(() => scrollTo(0, 500));
        await tab.click('#d-close');
        await tab.waitForFunction(() => !history.state?.brewmapOverlay);
        await settle(tab);
        assert.equal(param(tab, 'q'), '원두');
        assert.equal(await tab.evaluate(() => scrollY), 500);
        // 닫자마자 다시 열어도 새 창이 닫히지 않는다.
        await tab.evaluate(() => {
          const row = document.querySelector('#list .row');
          row.click();
          document.querySelector('#d-close').click();
          row.click();
        });
        await settle(tab);
        assert.equal(await tab.locator('#detail').isVisible(), true);
        await tab.goBack();
        await tab.waitForSelector('#detail', { state: 'hidden' });
        await tab.goBack();
        assert.equal(tab.url(), 'about:blank');
      },
      async 'page scrolls over the small map'(tab) {
        await tab.goto(base);
        await rows(tab).first().waitFor();
        const cdp = await tab.context().newCDPSession(tab);
        const swipe = async (fingers) => {
          const send = (type, points) =>
            cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
          await send('touchStart', fingers(0));
          for (let i = 1; i <= 10; i++) {
            await send('touchMove', fingers(i));
            await tab.waitForTimeout(16);
          }
          await send('touchEnd', []);
          await settle(tab);
        };
        // 손을 뗀 뒤 이어지는 관성 이동이 끝날 때까지 기다린다.
        const scroll = async () => {
          for (let last = -1; ; await settle(tab)) {
            const now = await tab.evaluate(() => scrollY);
            if (now === last) return Math.round(now);
            last = now;
          }
        };
        const top = () => tab.locator('#dist-svg').evaluate((e) => e.getBoundingClientRect().top);
        const zoom = () => tab.evaluate(() => 320 / document.querySelector('#dist-svg').viewBox.baseVal.width);
        let y = await top();
        await swipe((i) => [[120, y + 200 - i * 15]]);
        const moved = await scroll();
        assert(moved > 60, 'one finger scrolls the page: ' + moved);
        y = await top();
        await swipe((i) => [
          [150 - i * 6, y + 120],
          [170 + i * 6, y + 120],
        ]);
        assert((await zoom()) > 1.5, 'pinch zooms');
        assert.equal(await scroll(), moved);
        const viewBox = () => tab.locator('#dist-svg').getAttribute('viewBox');
        await tab.click('#map-expand-btn');
        const before = await viewBox();
        await swipe((i) => [[120, 400 - i * 15]]);
        assert.notEqual(await viewBox(), before, 'one finger moves the large map');
      },
      async 'wheel zooms the small map at the pointer'(tab) {
        for (const city of ['all', '서울', '부산']) {
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await tab.click('#city-row [data-key="' + city + '"]');
          const at = await overMap(tab);
          const start = await wheelState(tab, at);
          assert.equal(start.zoom, 1, city);
          await tab.mouse.wheel(0, -100);
          await tab.mouse.wheel(0, -100);
          await settle(tab);
          const zoomed = await wheelState(tab, at);
          assert(Math.abs(zoomed.zoom - 1.5625) < 0.01, city + ' zoom ' + zoomed.zoom);
          assert(Math.hypot(zoomed.x - start.x, zoomed.y - start.y) < 0.5, city + ' keeps the point under the mouse');
          assert.equal(zoomed.scroll, 0);
          // 트랙패드처럼 조금씩 굴리면 굴린 양만큼만 확대한다.
          for (let i = 0; i < 10; i++) await tab.mouse.wheel(0, -10);
          await settle(tab);
          const smooth = await wheelState(tab, at);
          assert(Math.abs(smooth.zoom / zoomed.zoom - 1.25) < 0.01, city + ' smooth ' + smooth.zoom);
          for (let i = 0; i < 4; i++) await tab.mouse.wheel(0, 100);
          await settle(tab);
          assert.deepEqual([(await wheelState(tab, at)).zoom, (await wheelState(tab, at)).scroll], [1, 0], city);
          // 더 축소할 수 없으면 페이지가 움직인다.
          await tab.waitForTimeout(600);
          await tab.mouse.wheel(0, 100);
          await tab.waitForFunction(() => scrollY === 100);
          assert.equal((await wheelState(tab, at)).zoom, 1);
        }
      },
      async 'sideways wheel does not stop the map zoom'(tab) {
        // 트랙패드로 밀면 가로로 조금 흔들린 신호가 섞인다. 그래도 지도가 계속 확대·축소된다.
        const roll = async (count, dy) => {
          for (let i = 0; i < count; i++) await tab.mouse.wheel(0, dy);
        };
        const shift = async () => {
          await tab.keyboard.down('Shift');
          await tab.mouse.wheel(0, 100);
          await tab.keyboard.up('Shift');
        };
        const result = {};
        for (const [name, wheel] of [
          ['start', async () => (await tab.mouse.wheel(-2, -1), await roll(12, -30))],
          ['zoom in', async () => (await roll(6, -30), await tab.mouse.wheel(-2, -1), await roll(6, -30))],
          ['zoom out', async () => (await roll(20, -30), await tab.mouse.wheel(2, 1), await roll(8, 30))],
          ['shift', async () => (await roll(6, -30), await shift(), await roll(6, -30))],
        ]) {
          await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
          await rows(tab).first().waitFor();
          const at = await overMap(tab);
          await wheel();
          await settle(tab);
          const { zoom, scroll } = await wheelState(tab, at);
          result[name] = [zoom.toFixed(2), scroll];
        }
        const all = (1.25 ** 3.6).toFixed(2);
        assert.deepEqual(result, { start: [all, 0], 'zoom in': [all, 0], 'zoom out': [all, 0], shift: [all, 0] });
      },
      async 'page wheel passes over the map'(tab) {
        await tab.goto(base);
        await rows(tab).first().waitFor();
        const box = await tab.locator('#dist-svg').boundingBox();
        const x = box.x + 100;
        const y = box.y - 100;
        const inMap = () => tab.evaluate(([x, y]) => !!document.elementFromPoint(x, y).closest('#dist-svg'), [x, y]);
        await tab.mouse.move(x, y);
        assert.equal(await inMap(), false);
        for (let i = 1; i <= 4; i++) {
          await tab.mouse.wheel(0, 80);
          await tab.waitForFunction((top) => scrollY === top, i * 80);
          // 쉬었다 굴려도 마우스를 움직이지 않았으면 페이지가 움직인다.
          await tab.waitForTimeout(600);
        }
        assert.equal(await inMap(), true);
        await tab.mouse.wheel(0, -80);
        await tab.waitForFunction(() => scrollY === 240);
        assert.equal(await tab.evaluate(() => 320 / document.querySelector('#dist-svg').viewBox.baseVal.width), 1);
        // 마우스를 움직이면 그때부터 지도가 확대된다.
        await tab.waitForTimeout(600);
        await tab.mouse.move(x + 20, y + 10, { steps: 4 });
        await tab.mouse.wheel(0, -100);
        await tab.waitForFunction(() => 320 / document.querySelector('#dist-svg').viewBox.baseVal.width > 1);
        assert.equal(await tab.evaluate(() => scrollY), 240);
      },
      async 'wheel leaves a district for the city map'(tab) {
        for (const [city, district] of [
          ['서울', '강남구'],
          ['부산', '해운대구'],
        ]) {
          await tab.goto(base + '/?city=' + encodeURIComponent(city));
          await tab.locator('.dist-cluster[data-key="' + district + '"]').dispatchEvent('click');
          const level = () => tab.locator('#dist-map-wrap').getAttribute('data-level');
          assert.equal(await level(), 'street', district);
          const at = await overMap(tab);
          await tab.mouse.wheel(0, 100);
          await settle(tab);
          assert.equal(await level(), 'city', district + ' to ' + city);
          assert.equal(await tab.locator('#map-back').innerText(), '← 전국');
          assert((await tab.locator('.dist-cluster').count()) > 1);
          for (let i = 0; i < 30 && (await wheelState(tab, at)).zoom > 1; i++) await tab.mouse.wheel(0, 100);
          const end = await wheelState(tab, at);
          assert.deepEqual([end.zoom, end.scroll], [1, 0]);
          assert.deepEqual([param(tab, 'city'), param(tab, 'area')], [city, null]);
        }
      },
      async 'wheel in the large map and with ctrl'(tab) {
        await tab.goto(base);
        await rows(tab).first().waitFor();
        // 페이지를 굴리던 자리에서도 Ctrl + 휠은 지도를 확대한다.
        const at = await overMap(tab);
        await tab.mouse.wheel(0, 100);
        await tab.waitForFunction(() => scrollY === 100);
        await tab.keyboard.down('Control');
        await tab.mouse.wheel(0, -100);
        await settle(tab);
        assert.equal((await wheelState(tab, at)).zoom, 1.25);
        for (let i = 0; i < 3; i++) await tab.mouse.wheel(0, 100);
        await tab.keyboard.up('Control');
        await settle(tab);
        assert.deepEqual([(await wheelState(tab, at)).zoom, (await wheelState(tab, at)).scroll], [1, 100]);
        await tab.click('#map-expand-btn');
        const large = await overMap(tab);
        await tab.mouse.wheel(0, -100);
        await settle(tab);
        assert.equal((await wheelState(tab, large)).zoom, 1.25);
        for (let i = 0; i < 4; i++) {
          await tab.mouse.wheel(0, 100);
          await tab.waitForTimeout(200);
        }
        assert.deepEqual([(await wheelState(tab, large)).zoom, (await wheelState(tab, large)).scroll], [1, 100]);
      },
      async 'keyboard opens detail with focus'(tab) {
        await tab.goto(base);
        const id = await rows(tab).first().getAttribute('data-id');
        await rows(tab).first().press('Enter');
        assert.equal(await focused(tab), 'd-name');
        await tab.keyboard.press('Escape');
        await settle(tab);
        assert.equal(await focused(tab), id);
      },
      async 'focus survives redraws'(tab) {
        await tab.goto(base);
        const press = async (selector) => {
          await tab.locator(selector).first().press('Enter');
          await settle(tab);
          return focused(tab);
        };
        assert.equal(await press('#city-row [data-key="서울"]'), '서울');
        assert.equal(await press('#area-row [data-key="서울/서촌"]'), '서울/서촌');
        await press('#tag-row [data-key=decaf]');
        await press('#reset-btn');
        assert.equal(await tab.evaluate(() => document.activeElement === document.querySelector('#tabs .is-on')), true);
        await press('#city-row [data-key="서울"]');
        await press('#area-row [data-key="서울/서촌"]');
        assert.equal(await press('#map-back'), 'map-back');
        assert.equal(await press('#map-back'), 'map-expand-btn');
        await press('#list .row');
        await press('#d-save');
        await tab.keyboard.press('Escape');
        await press('#saved');
        await press('#list .row');
        await press('#d-save');
        await tab.keyboard.press('Escape');
        await settle(tab);
        assert.equal(await focused(tab), 'saved');
      },
      async 'controls appear only when they help'(tab) {
        const seen = () =>
          tab.evaluate(() => {
            const shown = (s) => !!document.querySelector(s).getClientRects().length;
            return { unvisited: shown('[data-tab=unvisited]'), legend: shown('#legend'), go: shown('#result-go'), badge: shown('#map-zoom-badge') };
          });
        const open = async (query) => {
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await tab.waitForSelector('#shell:not([inert])');
          await settle(tab);
        };
        const read = async () => {
          const cdp = await tab.context().newCDPSession(tab);
          const { nodes } = await cdp.send('Accessibility.getFullAXTree');
          return nodes.filter((n) => !n.ignored).map((n) => n.name?.value || '').join('\n');
        };
        const empty = { unvisited: false, legend: false, go: false, badge: false };
        for (const width of [390, 1440]) {
          await tab.setViewportSize({ width, height: 844 });
          await open({});
          await tab.evaluate(() => localStorage.clear());
          await open({});
          assert.deepEqual(await seen(), empty);
          assert.doesNotMatch(await read(), /미방문|추천 검색|\dx|운영자|자료 정리/);
          const columns = () => tab.locator('#tabs').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length);
          assert.equal(await columns(), 3);
          // 확대해도 배율을 적지 않고, 누른 구의 이름만 적는다.
          await tab.click('#map-zoom-in');
          assert.equal((await seen()).badge, false);
          // 볼 카페가 없으면 「보기」도 없다.
          await open({ q: '없는카페이름' });
          assert.deepEqual([await tab.locator('#result-count').innerText(), (await seen()).go], ['카페 0곳', false]);

          // 저장하면 범례가, 도장을 찍으면 「미방문」이 나온다.
          await open({ cafe: actual[0].id });
          await tab.click('#d-save');
          await tab.waitForSelector('#d-save[aria-pressed=true]');
          await tab.click('#d-close');
          await settle(tab);
          assert.deepEqual(await seen(), { ...empty, legend: true });
          await open({ cafe: actual[0].id });
          await tab.click('#d-visit');
          await tab.waitForSelector('#d-visit[aria-pressed=true]');
          await tab.click('#d-close');
          await settle(tab);
          assert.deepEqual([await seen(), await columns()], [{ ...empty, legend: true, unvisited: true }, 4]);

          // 미방문을 보다가 마지막 도장을 지워도 탭이 남아 나갈 수 있다. 나가면 숨고, 뒤로 가면 다시 나온다.
          await open({ tab: 'unvisited', cafe: actual[0].id });
          await tab.waitForTimeout(800);
          await tab.click('#d-visit');
          await tab.waitForSelector('#d-visit[aria-pressed=false]');
          await tab.click('#d-close');
          await settle(tab);
          const stuck = async () => [(await seen()).unvisited, await tab.locator('[data-tab=unvisited]').getAttribute('aria-pressed'), await rows(tab).count()];
          assert.deepEqual(await stuck(), [true, 'true', 40]);
          await tab.click('[data-tab=all]');
          assert.deepEqual([(await seen()).unvisited, await tab.locator('[data-tab=all]').getAttribute('aria-pressed'), await rows(tab).count()], [false, 'true', 40]);
          // 기록 없이 주소로 바로 열어도 같다. 조건 단추로도 나갈 수 있다.
          await open({ tab: 'unvisited' });
          assert.deepEqual(await stuck(), [true, 'true', 40]);
          await tab.click('#home-link');
          await settle(tab);
          assert.equal((await seen()).unvisited, false);
          await tab.goBack();
          await settle(tab);
          assert.deepEqual(await stuck(), [true, 'true', 40]);
          await tab.click('.cond');
          assert.deepEqual([(await seen()).unvisited, param(tab, 'tab'), await rows(tab).count()], [false, null, 40]);
        }
      },
      async 'area row follows the city'(tab) {
        const row = tab.locator('.filter-line:has(> #area-row)');
        const chosen = () =>
          tab.evaluate(() => {
            const line = document.querySelector('#area-row').getBoundingClientRect();
            const chip = document.querySelector('#area-row .is-on').getBoundingClientRect();
            return {
              city: document.querySelector('#city-row .is-on').dataset.key,
              area: document.querySelector('#area-row .is-on').dataset.key,
              visible: chip.left >= line.left && chip.right <= line.right,
              q: document.querySelector('#search').value,
            };
          });
        const open = async (query) => {
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await tab.waitForSelector('#shell:not([inert])');
        };
        await open({});
        assert.equal(await row.isVisible(), false);
        await tab.click('#map-zoom-in');
        await tab.click('#map-zoom-reset');
        for (const name of ['서울', '부산']) {
          await tab.click('#city-row [data-key=' + name + ']');
          assert.equal(await row.isVisible(), true);
          const totals = {};
          for (const c of placed) if (c.city === name) totals[c.areaName] = (totals[c.areaName] || 0) + 1;
          const sorted = Object.keys(totals).sort((a, b) => totals[b] - totals[a] || a.localeCompare(b, 'ko'));
          assert.deepEqual(await tab.locator('#area-row button').allTextContents(), ['전체', ...sorted]);
          assert.equal(await tab.locator('.row-arrow').filter({ visible: true }).count(), 0);
        }
        await tab.click('#city-row [data-key=all]');
        assert.equal(await row.isVisible(), false);
        for (const query of [
          { area: '서울/이촌' },
          { city: '서울', area: '서울/이촌' },
          { city: '부산', area: '서울/이촌' },
        ]) {
          await open(query);
          assert.deepEqual(await chosen(), { city: '서울', area: '서울/이촌', visible: true, q: '' });
        }
        await open({ area: '부산/서구' });
        assert.deepEqual(await chosen(), { city: '부산', area: 'all', visible: true, q: '서구' });
        await open({});
        await tab.locator('.dist-cluster[aria-label^="서울 카페"]').dispatchEvent('click');
        assert.deepEqual(await chosen(), { city: '서울', area: 'all', visible: true, q: '' });
        // 도시 주소로 열면 목록이 오기 전에도 지역 줄과 초기화 줄의 자리가 있어 지도가 밀리지 않는다.
        let release;
        const held = new Promise((resolve) => (release = resolve));
        await tab.route('**/api/cafes', async (r) => {
          await held;
          await r.fulfill({ json: { cafes: actual } });
        });
        const filtersHeight = () => tab.evaluate(() => document.querySelector('.filters').getBoundingClientRect().height);
        await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
        assert.equal(await tab.locator('#shell[inert]').count(), 1);
        const loading = await filtersHeight();
        release();
        await tab.waitForSelector('#shell:not([inert])');
        assert.equal(await filtersHeight(), loading);
      },
      async 'memo is saved on close and switch'(tab) {
        await tab.goto(base);
        await rows(tab).nth(0).click();
        await tab.fill('#d-memo', '첫 메모');
        await rows(tab).nth(1).click();
        assert.equal(await tab.inputValue('#d-memo'), '');
        await tab.fill('#d-memo', '둘째 메모');
        await tab.keyboard.press('Escape');
        await settle(tab);
        assert.match(await focused(tab), /./);
        assert.notEqual(await focused(tab), 'BODY');
        await tab.reload();
        assert.match(await rows(tab).nth(0).innerText(), /첫 메모/);
        assert.match(await rows(tab).nth(1).innerText(), /둘째 메모/);
        await tab.evaluate(() => {
          window.realSet = Storage.prototype.setItem;
          Storage.prototype.setItem = () => {
            throw new Error('full');
          };
        });
        await rows(tab).nth(2).click();
        await tab.fill('#d-memo', '실패한 메모');
        await tab.click('#d-close');
        await tab.waitForSelector('.memo-alert:not([hidden])');
        await rows(tab).nth(2).click();
        assert.equal(await tab.inputValue('#d-memo'), '실패한 메모');
        await tab.evaluate(() => (Storage.prototype.setItem = window.realSet));
        await tab.click('#d-close');
        await settle(tab);
        assert.match(await rows(tab).nth(2).innerText(), /실패한 메모/);
      },
      async 'district names match whole words'(tab) {
        await tab.goto(base + '/?city=' + encodeURIComponent('부산'));
        await tab.fill('#search', '서구');
        assert.equal(await rows(tab).count(), 0);
        assert.match(await tab.locator('#empty').innerText(), /부산 서구에는 아직 등록된 카페가 없어요/);
        await tab.fill('#search', '강서구');
        assert.equal(await rows(tab).count(), actual.filter((c) => / 강서구 /.test(c.address)).length);
        await tab.click('#search-clear');
        await tab.click('#city-row [data-key=서울]');
        await tab.fill('#search', '도봉구');
        assert.match(await tab.locator('#empty').innerText(), /서울 도봉구에는 아직 등록된 카페가 없어요/);
      },
      async 'busan areas work before and after the change'(tab) {
        let list;
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: list } }));
        const open = async (query) => {
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await tab.waitForSelector('#shell:not([inert])');
          return {
            city: param(tab, 'city'),
            area: param(tab, 'area'),
            q: param(tab, 'q'),
            count: Number((await tab.locator('#result-count').innerText()).match(/(\d+)곳$/)?.[1]),
          };
        };
        const busan = (test) => list.filter((c) => c.city === 'busan' && test(c)).length;
        const inArea = (area) => busan((c) => c.area === area);
        const inDistrict = (name) => busan((c) => districtOf(c) === name);
        // 지역을 하나씩 켰을 때의 결과 수.
        const chips = () =>
          tab.locator('#area-row button').evaluateAll((all) =>
            Object.fromEntries(
              all.slice(1).map((b) => {
                b.click();
                const found = document.querySelector('#result-count').textContent.match(/(\d+)곳$/)[1];
                b.click();
                return [b.dataset.key, Number(found)];
              }),
            ),
          );

        list = busanLists.new;
        await open({ city: '부산' });
        const areas = [...new Set(list.filter((c) => c.city === 'busan').map((c) => c.area))];
        assert.equal(areas.length, 21);
        assert.deepEqual([...areas].sort(), [...BUSAN_AREAS].sort());
        const split = Object.values(busanAreas).flatMap((d) => d.areas);
        assert.deepEqual(split.filter((a) => !BUSAN_AREAS.includes(a)), []);
        const { districts } = JSON.parse(await readFile('src/busan.json', 'utf8'));
        for (const old of Object.values(busanAreas))
          assert.deepEqual(old.areas, BUSAN_AREA_CODES[districts.find((d) => d.name === old.district).area]);
        assert.deepEqual(await chips(), Object.fromEntries(areas.map((a) => ['부산/' + a, inArea(a)])));
        for (const [before, after] of [
          ['전포', '서면·전포'],
          ['금정', '부산대·금정'],
        ])
          for (const query of [{ area: '부산/' + before }, { area: before }, { city: '부산', area: '부산/' + before }])
            assert.deepEqual(await open(query), { city: '부산', area: '부산/' + after, q: null, count: inArea(after) });
        for (const [before, district] of [
          ['광안리', '수영구'],
          ['해운대', '해운대구'],
          ['기장', '기장군'],
          ['중구', '중구'],
          ['연제', '연제구'],
          ['서구', '서구'],
        ])
          for (const query of [{ area: '부산/' + before }, { area: before }, { city: '부산', area: '부산/' + before }]) {
            // 「부산/중구」는 이제 중구 전체를 고른 주소와 같다. 나오는 카페는 예전 주소와 같다.
            const whole = query.area === '부산/중구';
            assert.deepEqual(await open(query), {
              city: '부산',
              area: whole ? query.area : null,
              q: whole ? null : district,
              count: inDistrict(district),
            });
          }
        assert.equal((await open({ area: '부산/영도' })).area, '부산/영도');
        // 이제 상권 이름과 구 이름 어느 쪽으로도 찾는다. 「남포」처럼 별명이 있는 말은 따로 검사한다.
        for (const word of ['서면', '광복', '오시리아', '망미', '광안리'])
          assert.equal(
            (await open({ city: '부산', q: word })).count,
            busan((c) => [c.area, c.name, c.address].join(' ').includes(word)),
            word,
          );

        list = busanLists.old;
        await open({ city: '부산' });
        const old = await chips();
        const sizes = Object.values(old);
        assert.deepEqual(sizes, [...sizes].sort((a, b) => b - a), 'areas with more cafes come first');
        for (const name of ['전포', '해운대', '기장', '중구']) assert(old['부산/' + name] > 0, name);
        for (const [name, district] of [
          ['전포', '부산진구'],
          ['해운대', '해운대구'],
          ['중구', '중구'],
        ])
          assert.deepEqual(await open({ area: '부산/' + name }), {
            city: '부산',
            area: '부산/' + name,
            q: null,
            count: inDistrict(district),
          });
        assert.deepEqual(await open({ area: '부산/서구' }), { city: '부산', area: null, q: '서구', count: 0 });
        // 새 주소를 받았는데 목록이 아직 예전 것이면 그 상권이 있던 지역을 연다.
        for (const [after, before] of [
          ['서면·전포', '전포'],
          ['센텀시티', '해운대'],
          ['정관', '기장'],
        ])
          assert.equal((await open({ area: '부산/' + after })).area, '부산/' + before);
      },
      async 'city map shows one number per district'(tab) {
        const numbers = () =>
          tab.evaluate(() =>
            [...document.querySelectorAll('.dist-cluster')].map((g) => {
              const bg = g.querySelector('.dist-cluster-bg');
              const at = document.querySelector('#dist-svg').createSVGPoint();
              [at.x, at.y] = [Number(bg.getAttribute('cx')), Number(bg.getAttribute('cy'))];
              return {
                district: g.dataset.key,
                count: Number(g.querySelector('.dist-cluster-text').textContent),
                label: g.getAttribute('aria-label'),
                inside: !!document.querySelector('[data-district="' + g.dataset.key + '"]')?.isPointInFill(at),
                at: [at.x, at.y, Number(bg.getAttribute('r'))],
                hit: g.querySelector('.dist-cluster-hit').getBoundingClientRect().width,
              };
            }),
          );
        const check = async (cafes, message) => {
          const shown = await numbers();
          assert.deepEqual(Object.fromEntries(shown.map((n) => [n.district, n.count])), countByDistrict(cafes), message);
          assert.equal(shown.reduce((sum, n) => sum + n.count, 0), cafes.length, message);
          for (const n of shown) {
            assert(n.inside, message + ' ' + n.district + ' is inside');
            assert(n.label.startsWith(n.district + ', 카페 ' + n.count + '곳') && n.label.endsWith(', 확대'), n.label);
          }
          for (const [i, a] of shown.entries())
            for (const b of shown.slice(i + 1))
              assert(
                Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) >= a.at[2] + b.at[2],
                message + ' ' + a.district + ' covers ' + b.district,
              );
        };
        for (const [city, code] of [
          ['서울', 'seoul'],
          ['부산', 'busan'],
        ]) {
          const cafes = actual.filter((c) => c.city === code);
          const { districts } = JSON.parse(await readFile('src/' + code + '.json', 'utf8'));
          for (const c of cafes)
            assert.equal(districts.filter((d) => c.address.split(' ').includes(d.name)).length, 1, c.id);
          const open = async (query = {}) => {
            await tab.goto(base + '/?' + new URLSearchParams({ city, ...query }));
            await tab.waitForSelector('#shell:not([inert])');
          };
          await open();
          for (let step = 0; (await tab.locator('#dist-map-wrap').getAttribute('data-level')) === 'city'; step++) {
            await check(cafes, city + ' ' + step);
            await tab.click('#map-zoom-in');
          }
          const total = await tab.locator('.dist-cluster-text').allTextContents();
          const dots = await tab.locator('.dist-cluster > [class^="dot-"]').count();
          assert.equal(total.reduce((sum, n) => sum + Number(n), dots), cafes.length, 'street map keeps every cafe');
          await open({ coffee: 'decaf' });
          await check(cafes.filter((c) => c.capabilities.includes('decaf')), city + ' decaf');
          const word = districts.find((d) => cafes.some((c) => districtOf(c) === d.name)).name;
          await open({ q: word });
          await check(cafes.filter((c) => districtOf(c) === word), city + ' ' + word);
          // 어느 구든 숫자를 한 번 누르면 위치별 숫자가 나온다. 더 축소하면 구별 숫자로 돌아온다.
          for (const district of Object.keys(countByDistrict(cafes))) {
            await open();
            await tab.locator('.dist-cluster[data-key="' + district + '"]').dispatchEvent('click');
            assert.equal(await tab.locator('#dist-map-wrap').getAttribute('data-level'), 'street', district);
            assert.equal(param(tab, 'q') || param(tab, 'area'), null);
          }
          for (let i = 0; i < 12; i++) await tab.click('#map-zoom-out');
          await check(cafes, city + ' zoomed out');
        }
      },
      async 'district names avoid the numbers'(tab) {
        for (const list of Object.values(busanLists)) {
          await tab.unroute('**/api/cafes');
          await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: list } }));
          for (const city of ['서울', '부산']) {
            await tab.goto(base + '/?city=' + encodeURIComponent(city));
            await tab.waitForSelector('#shell:not([inert])');
            const seen = new Set();
            for (let step = 0; step < 8; step++) {
              if ((await tab.locator('#dist-map-wrap').getAttribute('data-level')) !== 'city') break;
              const { names, bad } = await tab.evaluate(() => {
                const svg = document.querySelector('#dist-svg');
                const labels = [...document.querySelectorAll('.dist-map-label')].filter((e) => e.style.opacity !== '0');
                const boxes = labels.map((e) => {
                  const { x, y, width, height } = e.getBBox();
                  return { x, y, r: x + width, b: y + height, name: e.textContent };
                });
                const numbers = [...document.querySelectorAll('.dist-cluster-bg')].map((e) =>
                  ['cx', 'cy', 'r'].map((key) => Number(e.getAttribute(key))),
                );
                const bad = [];
                labels.forEach((label, i) => {
                  const a = boxes[i];
                  const at = svg.createSVGPoint();
                  [at.x, at.y] = [Number(label.getAttribute('x')), Number(label.getAttribute('y'))];
                  // 구 밖에 있는 이름은 그 구의 숫자에 붙어 있어야 한다.
                  const own = document.querySelector('.dist-cluster[data-key="' + a.name + '"] .dist-cluster-bg');
                  const [ox, oy, or] = own ? ['cx', 'cy', 'r'].map((key) => Number(own.getAttribute(key))) : [];
                  const attached = own && Math.hypot(Math.max(a.x - ox, 0, ox - a.r), Math.max(a.y - oy, 0, oy - a.b)) < or * 1.5;
                  if (!attached && !document.querySelector('[data-district="' + a.name + '"]').isPointInFill(at)) bad.push(a.name);
                  for (const b of boxes.slice(i + 1))
                    if (a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b) bad.push(a.name + ' / ' + b.name);
                  for (const [x, y, r] of numbers)
                    if (Math.hypot(Math.max(a.x - x, 0, x - a.r), Math.max(a.y - y, 0, y - a.b)) < r)
                      bad.push(a.name + ' / number');
                });
                return { names: labels.map((e) => e.textContent), bad };
              });
              assert.deepEqual(bad, [], city + ' ' + step);
              names.forEach((name) => seen.add(name));
              await tab.click('#map-zoom-in');
            }
            assert(seen.has(city === '부산' ? '수영구' : '종로구'), city + ' ' + [...seen].join(' '));
          }
        }
      },
      async 'districts zoom without changing filters'(tab) {
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: busanLists.new } }));
        const map = () =>
          tab.evaluate(() => ({
            view: document.querySelector('#dist-svg').getAttribute('viewBox').split(' ').map(Number),
            caption: document.querySelector('#map-caption').textContent,
            badge: document.querySelector('#map-zoom-badge').textContent,
            numbers: Object.fromEntries(
              [...document.querySelectorAll('.dist-cluster')].map((g) => [g.dataset.key, Number(g.querySelector('.dist-cluster-text')?.textContent ?? 1)]),
            ),
            active: [...document.querySelectorAll('.dist-land.is-active')].map((e) => e.dataset.district),
          }));
        // 숫자와 버튼에 가리지 않은 곳을 찾아 실제로 누른다.
        const spot = (name) =>
          tab.evaluate((name) => {
            const land = document.querySelector('.dist-land[data-district="' + name + '"]');
            const box = land.getBoundingClientRect();
            for (let y = box.top + 2; y < box.bottom; y += 3)
              for (let x = box.left + 2; x < box.right; x += 3)
                if (document.elementFromPoint(x, y) === land) return { x, y };
          }, name);
        const press = async (name) => {
          const { x, y } = await spot(name);
          await tab.mouse.click(x, y);
          const fits = await tab.evaluate((name) => {
            const box = document.querySelector('.dist-land[data-district="' + name + '"]').getBBox();
            const [x, y, w, h] = document.querySelector('#dist-svg').getAttribute('viewBox').split(' ').map(Number);
            return box.x >= x && box.y >= y && box.x + box.width <= x + w && box.y + box.height <= y + h && w < 320;
          }, name);
          assert(fits, name + ' fits the map');
          return map();
        };
        const zoomOut = async () => {
          for (let i = 0; i < 12 && (await tab.locator('#map-zoom-out').isVisible()); i++) await tab.click('#map-zoom-out');
        };
        for (const [city, code, full, empty] of [
          ['서울', 'seoul', '강남구', '도봉구'],
          ['부산', 'busan', '수영구', '서구'],
        ]) {
          await tab.goto(base + '/?city=' + encodeURIComponent(city));
          await tab.waitForSelector('#shell:not([inert])');
          const counts = countByDistrict(busanLists.new.filter((c) => c.city === code));
          const start = await map();
          assert.deepEqual(start.numbers, counts);
          assert.match(start.caption, /숫자를 눌러 확대/);
          assert.equal(await tab.locator('.dist-land[tabindex]').count(), 0);
          const result = await tab.locator('#result-count').innerText();
          const url = tab.url();
          // 끌면 확대하지 않는다.
          const { x, y } = await spot(full);
          await tab.mouse.move(x, y);
          await tab.mouse.down();
          await tab.mouse.move(x + 30, y, { steps: 4 });
          await tab.mouse.up();
          assert.deepEqual((await map()).view, start.view);
          const opened = await press(full);
          assert.doesNotMatch(opened.caption, /없어요/);
          assert.equal(opened.badge, full);
          assert.equal(tab.url(), url);
          assert.equal(await tab.locator('#result-count').innerText(), result);
          await tab.click('#map-zoom-reset');
          assert.deepEqual((await map()).view, start.view);
          const { caption, badge } = await press(empty);
          assert.deepEqual([caption, badge], [city + ' ' + empty + '에는 아직 등록된 카페가 없어요.', empty + ' 카페 없음']);
          assert.equal(tab.url(), url);
        }
        for (const [area, active, other] of [
          ['부산/송정·오시리아', ['해운대구', '기장군'], '수영구'],
          ['부산/서면·전포', ['부산진구'], '수영구'],
          ['서울/압구정', ['강남구'], '마포구'],
        ]) {
          await tab.goto(base + '/?area=' + encodeURIComponent(area));
          await tab.waitForSelector('#shell:not([inert])');
          const label = area.split('/')[1];
          const inArea = busanLists.new.filter((c) => c.area === label).length;
          assert.equal(await tab.locator('#result-count').innerText(), '카페 ' + inArea + '곳');
          await zoomOut();
          const seen = await map();
          assert.deepEqual(seen.active, active);
          assert.deepEqual(Object.keys(seen.numbers).sort(), [...active].sort(), 'city map counts districts');
          assert.equal(Object.values(seen.numbers).reduce((sum, n) => sum + n, 0), inArea);
          // 다른 구를 눌러도 필터는 남고, 비어 보이는 까닭을 알린다.
          assert.match((await press(other)).caption, new RegExp(other + '에는 「' + label + '」 카페가 없어요'));
          assert.equal(param(tab, 'area'), area);
          await tab.click('#area-row [data-key=all]');
          assert.equal((await map()).active.length, 0);
        }
      },
      async 'renamed areas open from old links'(tab) {
        for (const [before, after] of [
          ['도산', '청담'],
          ['삼각지', '남영·서울역'],
        ])
          for (const query of [{ city: '서울', area: '서울/' + before }, { area: '서울/' + before }, { area: before }]) {
            await tab.goto(base + '/?' + new URLSearchParams(query));
            const chip = tab.locator(`#area-row [data-key="서울/${after}"]`);
            await chip.waitFor();
            assert.equal(await chip.getAttribute('aria-pressed'), 'true');
            assert.equal(param(tab, 'area'), '서울/' + after);
            assert.equal(param(tab, 'q'), null);
            assert.equal(await tab.inputValue('#search'), '');
            const count = actual.filter((c) => c.city === 'seoul' && c.area === after).length;
            assert(count > 0);
            assert.equal(await tab.locator('#result-count').innerText(), '카페 ' + count + '곳');
            assert.equal(await rows(tab).count(), count);
          }
        await tab.goto(base + '/?q=' + encodeURIComponent('도산'));
        await tab.waitForSelector('#shell:not([inert]) #list .row');
        assert.equal(await tab.inputValue('#search'), '도산');
        assert.equal(param(tab, 'area'), null);
      },
      async 'unknown area links show no results'(tab) {
        // 객체의 기본 속성 이름도 없는 지역으로 다룬다.
        for (const area of ['없는지역', 'constructor', 'toString', '__proto__', '서울/constructor', '부산/constructor']) {
          await tab.goto(base + '/?' + new URLSearchParams({ area }));
          await tab.waitForSelector('#shell:not([inert])');
          assert.equal(await tab.locator('#empty').isVisible(), true, area);
          assert.match(await tab.locator('#empty').innerText(), /조건에 맞는 카페가 없어요/);
          assert.equal(await tab.inputValue('#search'), area);
        }
        await tab.goto(base + '/?coffee=constructor');
        await tab.waitForSelector('#shell:not([inert])');
        assert.deepEqual([await rows(tab).count(), param(tab, 'coffee')], [40, null], 'unknown coffee is ignored');
      },
      async 'large map keeps focus and controls'(tab) {
        await tab.goto(base + '/?city=' + encodeURIComponent('서울') + '&area=' + encodeURIComponent('서울/이촌'));
        await tab.click('#map-expand-btn');
        await tab.locator('.dist-cluster[aria-label$="미리보기"]').first().click();
        await settle(tab);
        const covered = await tab.evaluate(() =>
          ['map-expand-btn', 'map-zoom-reset', 'map-locate-btn', 'map-zoom-in', 'map-zoom-out'].filter((id) => {
            const e = document.getElementById(id);
            // 처음 지도에서는 「원위치」를 숨긴다.
            if (e.hidden) return false;
            const box = e.getBoundingClientRect();
            return !e.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          }),
        );
        assert.deepEqual(covered, []);
        for (let i = 0; i < 20; i++) {
          await tab.keyboard.press('Tab');
          const outside = await tab.evaluate(() => {
            const e = document.activeElement;
            return e === document.body || e.closest('.dist-body') ? '' : e.outerHTML.slice(0, 80);
          });
          assert.equal(outside, '', 'focus stays in the large map');
        }
        await tab.keyboard.press('Escape');
        await settle(tab);
        assert.equal(await tab.locator('[inert]').count(), 0);
      },
      async 'touch targets are 44px'(tab) {
        await tab.goto(base + '/?city=' + encodeURIComponent('서울') + '&area=' + encodeURIComponent('서울/이촌'));
        await tab.locator('.dist-cluster[aria-label$="미리보기"]').first().dispatchEvent('click');
        const small = await tab.evaluate(() =>
          [...document.querySelectorAll('#quick-open, #map button')]
            .filter((e) => e.getClientRects().length)
            .map((e) => [e.id || e.textContent, e.offsetWidth, e.offsetHeight])
            .filter(([, w, h]) => w < 44 || h < 44),
        );
        assert.deepEqual(small, []);
        // 가장 좁은 화면에서 질문과 결과의 버튼은 44px 이상이고 옆으로 넘치지 않는다.
        await startQuick(tab);
        for (const key of ['decaf', 'bean_sales', ...placeKeys('서울/선릉·대치'), null]) {
          const { tight, wide } = await tab.evaluate(() => ({
            tight: [...document.querySelectorAll('#quick button')]
              .filter((e) => e.getClientRects().length && (e.offsetWidth < 44 || e.offsetHeight < 44))
              .map((e) => e.id || e.textContent),
            wide: document.querySelector('#quick').scrollWidth - document.querySelector('#quick').clientWidth,
          }));
          assert.deepEqual([tight, wide], [[], 0], String(key));
          if (key) await tab.click('#quick-options [data-key="' + key + '"]');
        }
        await tab.click('#quick-close');
        await settle(tab);
        const boxes = await tab.evaluate(() =>
          ['map-expand-btn', 'map-zoom-reset', 'map-locate-btn', 'map-zoom-in', 'map-zoom-out', 'map-back', 'map-zoom-badge', 'map-credit'].map(
            (id) => {
              const b = document.getElementById(id).getBoundingClientRect();
              return { id, l: b.left, r: b.right, t: b.top, b: b.bottom };
            },
          ),
        );
        for (const [i, a] of boxes.entries())
          for (const b of boxes.slice(i + 1))
            assert(
              a.l >= b.r - 1 || b.l >= a.r - 1 || a.t >= b.b - 1 || b.t >= a.b - 1,
              a.id + ' overlaps ' + b.id,
            );
        await tab.click('#map-back');
        const [credit, zoom] = await Promise.all(['#geo-credit', '#map-zoom-out'].map((s) => tab.locator(s).boundingBox()));
        assert(zoom.y + zoom.height <= credit.y + 1, 'credit does not cover the zoom button');
      },
      async 'map numbers work with the keyboard'(tab) {
        await tab.goto(base);
        const spot = () => tab.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.id);
        await tab.locator('.dist-cluster[aria-label^="서울 카페"]').press('Enter');
        assert.match(await spot(), /^\S+구, 카페 \d+곳, 확대$/);
        await tab.keyboard.press(' ');
        assert.equal(await tab.locator('#dist-map-wrap').getAttribute('data-level'), 'street');
        assert.match(await spot(), /^카페 \d+곳, 확대$|미리보기$/);
        for (let i = 0; i < 8 && !(await tab.locator('#dist-preview').isVisible()); i++) {
          const one = tab.locator('.dist-cluster[tabindex="0"][aria-label$="미리보기"]');
          if (await one.count()) await one.first().focus();
          await tab.keyboard.press('Enter');
        }
        assert.equal(await spot(), 'dp-open');
        await tab.keyboard.press('Enter');
        assert.equal(await focused(tab), 'd-name');
      },
      async 'map dots match the cafes in view'(tab) {
        // 지도 좌표를 데이터에서 따로 계산해, 화면에 있어야 할 점과 실제 점을 비교한다.
        const { bounds } = JSON.parse(await readFile('src/seoul.json', 'utf8'));
        const world = (lng, lat) => getMapProvider().project(lat, lng, 0);
        const cafes = actual.filter((c) => c.city === 'seoul').map((c) => ({ ...c, at: world(c.longitude, c.latitude) }));
        const all = [...cafes.map((c) => c.at), world(bounds[0], bounds[2]), world(bounds[1], bounds[3])];
        const [xs, ys] = [all.map((p) => p.x), all.map((p) => p.y)];
        const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        const scale = Math.max((right - left) / 266, (bottom - top) / 196);
        for (const c of cafes) {
          c.x = (c.at.x - (left + right) / 2) / scale + 160;
          c.y = (c.at.y - (top + bottom) / 2) / scale + 120;
        }
        const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
        const maxZoom = 2 ** 18 * scale;
        // 함께 보이되 겹치지 않는 두 곳과, 거기서 멀리 떨어진 한 곳
        let a, b;
        for (const c of cafes) {
          b = cafes.find((o) => distance(c, o) * maxZoom > 25 && distance(c, o) * maxZoom < 60);
          if (b) {
            a = c;
            break;
          }
        }
        const far = cafes.reduce((best, c) => (distance(a, c) > distance(a, best) ? c : best));

        await tab.goto(base);
        await tab.evaluate((id) => localStorage.setItem('brewmap.guest.v2', JSON.stringify([[id, { saved: true }]])), a.id);
        await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
        await rows(tab).first().waitFor();
        const circles = tab.locator('.dist-dot-layer circle');
        assert.equal(await circles.count(), 0);
        await tab.evaluate(() => {
          for (let i = 0; i < 40; i++) document.querySelector('#map-zoom-in').click();
        });
        const moveTo = (cafe) =>
          tab.evaluate(({ x, y }) => {
            const svg = document.querySelector('#dist-svg');
            const box = svg.getBoundingClientRect();
            const [vx, vy, vw, vh] = svg.getAttribute('viewBox').split(' ').map(Number);
            const unit = Math.max(vw / box.width, vh / box.height);
            const at = { clientX: (vx + vw / 2 - x) / unit, clientY: (vy + vh / 2 - y) / unit };
            for (const [type, point] of [['pointerdown', { clientX: 0, clientY: 0 }], ['pointermove', at], ['pointerup', at]])
              svg.dispatchEvent(new PointerEvent(type, { pointerId: 1, bubbles: true, ...point }));
          }, cafe);
        const dot = (cafe) => tab.locator('.dist-dot-layer circle[aria-label^=' + JSON.stringify(shortName(cafe.name) + ',') + ']');
        const look = async (cafe) => [await dot(cafe).getAttribute('class'), await dot(cafe).getAttribute('tabindex')];
        // shown: 필터에 맞는 카페. 화면 안에 있으면 모두 점이 있고 Tab 으로 갈 수 있어야 한다.
        const matchesData = async (shown) => {
          const seen = await tab.evaluate(() => {
            const svg = document.querySelector('#dist-svg');
            const [x, y, w, h] = svg.getAttribute('viewBox').split(' ').map(Number);
            const wide = Math.max(w, (h * svg.clientWidth) / svg.clientHeight);
            const tall = Math.max(h, (w * svg.clientHeight) / svg.clientWidth);
            return {
              view: [x + w / 2 - wide / 2, y + h / 2 - tall / 2, x + w / 2 + wide / 2, y + h / 2 + tall / 2],
              dots: [...document.querySelectorAll('.dist-dot-layer circle')].map((e) => ({
                x: Number(e.getAttribute('cx')),
                y: Number(e.getAttribute('cy')),
                name: e.getAttribute('aria-label').replace(/(, 방문)?(, 저장)?, 미리보기$/, ''),
                focusable: e.getAttribute('tabindex') === '0' && e.getAttribute('aria-hidden') === 'false',
              })),
            };
          });
          const inside = ({ x, y }) => x >= seen.view[0] && x <= seen.view[2] && y >= seen.view[1] && y <= seen.view[3];
          const expected = cafes.filter(inside);
          assert(expected.length > 0);
          const names = (list) => list.map((c) => shortName(c.name)).sort();
          assert.deepEqual(names(seen.dots.filter(inside)), names(expected));
          assert.deepEqual(names(seen.dots.filter((d) => d.focusable)), names(expected.filter(shown)));
          for (const d of seen.dots) assert(cafes.some((c) => shortName(c.name) === d.name && distance(c, d) < 0.0001), d.name);
          assert(seen.dots.length < cafes.length / 4, 'only nearby dots are made: ' + seen.dots.length);
        };

        await moveTo(a);
        await matchesData(() => true);
        assert.deepEqual(await look(a), ['dot-saved', '0']);
        assert.deepEqual(await look(b), ['dot-on', '0']);
        // 지도를 옮겨도 초점이 있던 점은 남는다.
        await dot(a).focus();
        const focusedName = () => tab.evaluate(() => document.activeElement.getAttribute('aria-label'));
        const name = await focusedName();
        assert.equal(name, shortName(a.name) + ', 저장, 미리보기');
        await moveTo(far);
        assert.equal(await focusedName(), name);
        await moveTo(a);
        await matchesData(() => true);
        assert.equal(await focusedName(), name);

        // 필터를 건 뒤 처음 나타난 점과 이미 있던 점이 모두 최신 상태다.
        await tab.goto(base + '/?city=' + encodeURIComponent('서울') + '&tab=saved');
        await rows(tab).first().waitFor();
        await tab.evaluate(() => {
          for (let i = 0; i < 40; i++) document.querySelector('#map-zoom-in').click();
        });
        await moveTo(a);
        await matchesData((c) => c.id === a.id);
        assert.deepEqual(await look(a), ['dot-saved', '0']);
        assert.deepEqual(await look(b), ['dot-base', '-1']);
        await tab.click('[data-tab=all]');
        assert.deepEqual(await look(b), ['dot-on', '0']);
        await moveTo(far);
        await matchesData(() => true);
        for (const key of ['Enter', ' ']) {
          await dot(far).press(key);
          assert.equal(await focused(tab), 'dp-open');
          assert.equal((await look(far))[0], 'dot-on dot-selected');
          await tab.click('#dp-close');
          assert.equal((await look(far))[0], 'dot-on');
        }
        await dot(far).press('Enter');
        await tab.keyboard.press('Enter');
        assert.equal(await tab.locator('#d-name').innerText(), far.name);
        await tab.click('#d-save');
        await tab.waitForSelector('#d-save[aria-pressed=true]');
        await tab.click('#d-visit');
        await tab.waitForSelector('#d-visit[aria-pressed=true]');
        await tab.click('#d-close');
        assert.equal((await look(far))[0], 'dot-visit dot-selected');
        assert.equal(await dot(far).getAttribute('aria-label'), shortName(far.name) + ', 방문, 저장, 미리보기');
      },
      async 'near dots open with the mouse'(tab) {
        await openNearDots(tab, (x, y) => tab.mouse.click(x, y));
      },
      async 'near dots open with a finger'(tab) {
        await openNearDots(tab, (x, y) => tab.touchscreen.tap(x, y));
      },
      async 'stations keep clear of cafes and buttons'(tab) {
        const edge = (13970 / 2 ** 14) * 360 - 180;
        const places = [
          ['경계', 'subway', edge, 37.575],
          ['환승', 'subway', 126.985, 37.587],
          ['환승', 'station', 126.986, 37.587],
          ['먼곳', 'subway', 126.98, 37.583],
          ['먼곳', 'station', 126.992, 37.583],
          ['서울역', 'station', 126.985, 37.58],
          ['해변', 'tram_stop', 126.985, 37.574],
          ['다릿돌전망대', 'station', 126.99, 37.574],
          // 카페가 몰린 곳에도 역을 둬서 자리를 다투게 한다.
          ...actual.filter((c) => c.id.startsWith('seochon')).map((c, i) => ['붐빔' + i, 'subway', c.longitude, c.latitude]),
        ];
        const outside = new Set();
        await tab.route('https://**/*', (r) => {
          const url = r.request().url();
          outside.add(url.replace(/\d+\/\d+\/\d+\.pbf$/, 'tile'));
          const tile = url.match(/test\/(\d+)\/(\d+)\/(\d+)\.pbf$/);
          const headers = { 'access-control-allow-origin': '*' };
          if (tile) return r.fulfill({ headers, body: stationTile(places, ...tile.slice(1).map(Number)) });
          return r.fulfill({ headers, json: { tiles: ['https://tiles.openfreemap.org/test/{z}/{x}/{y}.pbf'] } });
        });
        const loaded = async () => {
          await tab.waitForFunction(() => {
            const tiles = [...document.querySelectorAll('.street-layer > svg')];
            return tiles.length && tiles.every((t) => t.classList.contains('street-loaded'));
          });
          await tab.waitForTimeout(150);
        };
        const look = () =>
          tab.evaluate(() => {
            const box = (e) => e.getBoundingClientRect();
            const names = [...document.querySelectorAll('.dist-station-layer text')];
            const dots = document.querySelector('.dist-cluster-layer').style.opacity === '0';
            const cafes = [...document.querySelectorAll(dots ? '.dist-dot-layer circle' : '.dist-cluster-bg, .dist-cluster > [class^="dot-"]')].map(box);
            const buttons = [...document.querySelectorAll('.map-ctrl-top, .map-ctrl > *, #map-back, #map-credit, #map-zoom-badge')]
              .map(box)
              .filter((b) => b.width);
            const covered = names.filter((text) => {
              const b = box(text);
              // 글자 상자의 위아래 여백은 뺀다.
              const [top, bottom] = [b.top + b.height * 0.18, b.bottom - b.height * 0.18];
              return (
                buttons.some((o) => b.left < o.right && b.right > o.left && top < o.bottom && bottom > o.top) ||
                cafes.some((c) => {
                  const [x, y, r] = [(c.left + c.right) / 2, (c.top + c.bottom) / 2, c.width / 2];
                  return (
                    Math.hypot(x - Math.max(b.left, Math.min(x, b.right)), y - Math.max(top, Math.min(y, bottom))) < r - 0.5
                  );
                })
              );
            });
            return { names: names.map((e) => e.textContent), covered: covered.map((e) => e.textContent) };
          });

        await tab.setViewportSize({ width: 1440, height: 900 });
        await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
        await rows(tab).first().waitFor();
        assert.equal(await tab.locator('.dist-station-layer > *').count(), 0);
        await tab.locator('#area-row button').filter({ hasText: '서촌' }).click();
        await tab.click('#map-expand-btn');
        await loaded();
        const wide = await look();
        const count = (name) => wide.names.filter((n) => n === name).length;
        assert.deepEqual(['경계역', '환승역', '먼곳역', '서울역'].map(count), [1, 1, 2, 1]);
        assert.deepEqual(wide.names.filter((n) => /해변|다릿돌|역역/.test(n)), []);
        assert.deepEqual(wide.covered, []);
        const layer = tab.locator('.dist-station-layer');
        assert.equal(await layer.getAttribute('aria-hidden'), 'true');
        assert.equal(await layer.locator('[tabindex], [role]').count(), 0);
        assert.equal(await layer.evaluate((e) => getComputedStyle(e).pointerEvents), 'none');
        await tab.click('#map-expand-btn');
        for (const width of [390, 1440]) {
          await tab.setViewportSize({ width, height: 900 });
          for (const step of ['#tag-row [data-key=decaf]', '#map-zoom-in', '#map-zoom-in', '#tag-row [data-key=decaf]', '#map-zoom-out']) {
            await tab.click(step);
            await loaded();
            assert.deepEqual((await look()).covered, [], step + ' at ' + width);
          }
        }
        // 끝까지 확대하면 숫자 대신 점을 피한다.
        await tab.evaluate(() => {
          for (let i = 0; i < 20; i++) document.querySelector('#map-zoom-in').click();
        });
        await loaded();
        assert.deepEqual((await look()).covered, []);
        await tab.click('#map-back');
        assert.equal(await tab.locator('.dist-station-layer > *').count(), 0);
        assert.deepEqual([...outside].sort(), [
          'https://tiles.openfreemap.org/planet',
          'https://tiles.openfreemap.org/test/tile',
        ]);

        const at = (name, x, y = 0) => ({ name, x, y });
        assert.deepEqual(
          mergeStations([at('가역', 0), at('가역', 900), at('가역', 450), at('나역', 0), at('나역', 501)], 1).map((s) => s.name + s.x),
          ['가역450', '나역0', '나역501'],
        );
        const room = { width: 200, height: 200, size: 12 };
        const place = (obstacles) => placeStations([at('가역', 100, 100)], obstacles, room);
        assert.equal(place([]).length, 1);
        assert.equal(place([{ x: 100, y: 100, r: 10 }]).length, 1, 'name sits beside a cafe on the station');
        assert.equal(place([{ x: 100, y: 100, r: 60 }]).length, 0);
        assert.equal(place([{ left: 90, right: 110, top: 90, bottom: 110 }]).length, 0, 'station behind a button');
      },
      // 한 곳짜리 점에는 카페 이름이 붙는다. 「원위치」는 고른 지역의 처음 지도로만 돌아간다.
      async 'single cafes carry names and home keeps the filters'(tab) {
        const area = '서울/성수2가';
        const cam = () => tab.locator('#dist-svg').getAttribute('viewBox');
        // 이름은 서로, 숫자와 점, 지도 버튼과 겹치지 않고 모두 보여 주는 카페의 이름이다.
        const checkNames = () =>
          tab.evaluate(() => {
            const box = (e) => e.getBoundingClientRect();
            const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
            const texts = [...document.querySelectorAll('.dist-cafe-name-layer text')];
            const marks = [
              ...document.querySelectorAll('.dist-cluster-layer[style*="visible"] :is(.dist-cluster-bg, .dist-cluster > [class^="dot-"]), .dist-dot-layer[style*="opacity: 1"] circle[aria-hidden="false"]'),
              ...document.querySelectorAll('#map-back, .map-ctrl button, .map-ctrl-top button, #map-zoom-reset:not([hidden])'),
            ].map(box);
            const bad = [];
            texts.forEach((t, i) => {
              const a = box(t);
              for (const b of texts.slice(i + 1)) if (hit(a, box(b))) bad.push(t.textContent + ' / ' + b.textContent);
              if (marks.some((m) => hit(a, m))) bad.push(t.textContent + ' / mark');
            });
            return { names: texts.map((t) => t.textContent), bad };
          });
        // 이름을 누르면 그 이름의 카페가 열린다. 누를 때마다 이름이 다시 놓이므로 글자로 찾아 그 가운데를 누른다.
        const pressNames = async (list, at) => {
          for (const name of list) {
            const box = await tab.evaluate((name) => {
              const e = [...document.querySelectorAll('.dist-cafe-name-layer text')].find((t) => t.textContent === name);
              const b = e?.getBoundingClientRect();
              return b && { x: b.x + b.width / 2, y: b.y + b.height / 2 };
            }, name);
            if (!box) continue;
            await tab.mouse.click(box.x, box.y);
            assert.equal(await tab.locator('#dp-title').innerText(), name, at);
            await tab.click('#dp-close');
          }
        };
        for (const [width, height] of [[390, 844], [1440, 900]]) {
          await tab.setViewportSize({ width, height });
          await tab.goto(base + '/?' + new URLSearchParams({ city: '서울', area, coffee: 'decaf' }));
          await rows(tab).first().waitFor();
          const home = await cam();
          const count = await tab.locator('#result-count').innerText();
          const shown = new Set(
            placed.filter((c) => c.area === area && c.capabilities.includes('decaf')).map((c) => shortName(c.name)),
          );
          assert.equal(await tab.locator('#map-zoom-reset').isVisible(), false, width);
          const first = await checkNames();
          assert(first.names.length > 0, width);
          assert.deepEqual(first.bad, [], width);
          for (const name of first.names) assert(shown.has(name), name);
          // 이름을 눌러도 그 카페를 고른다. 숫자 원 단계에서 이름 가까이에 다른 카페가 묶여 있어도 그 이름의 카페다.
          await pressNames(first.names, width);
          // 한 곳짜리 점을 가운데 두고 끝까지 확대하면 점 옆에 이름이 남는다.
          const single = await tab.locator('.dist-cluster[tabindex="0"] > [class^="dot-"]').first().boundingBox();
          await tab.mouse.move(single.x + single.width / 2, single.y + single.height / 2);
          await tab.keyboard.down('Control');
          for (let i = 0; i < 40; i++) await tab.mouse.wheel(0, -100);
          await tab.keyboard.up('Control');
          await settle(tab);
          assert(await tab.locator('.dist-dot-layer circle[aria-hidden="false"]').count(), width);
          const deep = await checkNames();
          assert(deep.names.length > 0, width);
          assert.deepEqual(deep.bad, [], width);
          // 보여 주는 카페의 점은 알아보기 쉬운 크기다.
          const dot = await tab.locator('.dist-dot-layer circle[aria-hidden="false"]').first().boundingBox();
          assert(dot.width >= 11, width + ' ' + dot.width);
          await tab.click('#map-zoom-reset');
          await settle(tab);
          assert.deepEqual(
            [await cam(), param(tab, 'area'), param(tab, 'coffee'), await tab.locator('#result-count').innerText()],
            [home, area, 'decaf', count],
          );
          assert.equal(await tab.locator('#map-zoom-reset').isVisible(), false, width);
          assert.equal(await tab.locator('#map-zoom-reset').getAttribute('aria-label'), '지도를 처음 위치로');
        }
        // 넓은 화면에서 지도를 크게 펴도 숫자 원과 점은 커지지 않고 더 잘게 나뉜다.
        const numbers = () =>
          tab.evaluate(() =>
            [...document.querySelectorAll('.dist-cluster-bg, .dist-cluster > [class^="dot-"]')].map((e) => e.getBoundingClientRect().width / 2),
          );
        const small = await numbers();
        await tab.click('#map-expand-btn');
        await settle(tab);
        const large = await numbers();
        assert(Math.max(...large) <= 11.2 * 1.5 * 1.2 + 1, String(large));
        assert(large.length >= small.length, small.length + ' ' + large.length);
        await tab.click('#map-expand-btn');
        // 연남동은 이름 옆에 다른 카페가 붙어 있다(「리틈」 옆 「온뒤」). 크게 펴고 끝까지 확대해도 점마다 이름이 남는다.
        await tab.setViewportSize({ width: 390, height: 844 });
        await tab.goto(base + '/?' + new URLSearchParams({ city: '서울', area: '서울/연남동' }));
        await rows(tab).first().waitFor();
        const crowded = await checkNames();
        assert(crowded.names.length > 0);
        await pressNames(crowded.names, 'crowded');
        await tab.setViewportSize({ width: 1440, height: 900 });
        await tab.click('#map-expand-btn');
        for (let i = 0; i < 15; i++) await tab.locator('#map-zoom-in').evaluate((e) => e.click());
        await settle(tab);
        const expanded = await checkNames();
        assert(await tab.locator('.dist-dot-layer circle[aria-hidden="false"]').count());
        assert(expanded.names.length > 0, 'expanded max zoom');
        assert.deepEqual(expanded.bad, []);
        await tab.click('#map-expand-btn');
        // 도시 지도에서 숫자가 있는 구는 절반 넘게 이름이 보인다.
        await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
        await rows(tab).first().waitFor();
        const districts = await tab.evaluate(() =>
          [...document.querySelectorAll('.dist-cluster[data-key]')].map((g) => ({
            name: g.dataset.key,
            label: [...document.querySelectorAll('.dist-map-label')].some((e) => e.textContent === g.dataset.key && e.style.opacity !== '0'),
          })),
        );
        assert(districts.filter((d) => d.label).length * 2 >= districts.length, JSON.stringify(districts));
      },
      // 숫자는 여러 곳이 모인 자리에만 나온다. 한 곳은 어느 배율에서나 끝까지 확대했을 때와 같은 점이다.
      async 'one cafe is a dot at every zoom'(tab) {
        const one = actual.find((c) => c.city === 'seoul' && c.area === '서촌');
        const other = actual.find((c) => c.city === 'seoul' && districtOf(c) !== districtOf(one));
        const near = (id, name, north) => ({ ...one, id, name, latitude: one.latitude + north / 111320 });
        const cafes = [near('left', '왼쪽 카페', 0), near('right', '오른쪽 카페', 60), near('alone', '떨어진 카페', 900), other];
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes } }));
        await tab.goto(base);
        await tab.evaluate(() =>
          localStorage.setItem('brewmap.guest.v2', JSON.stringify([['left', { saved: true }], ['right', { visit: '2026-12-01' }]])),
        );
        // 이름 → 보이는 글자, 점의 모양과 지름, 누르는 너비와 가운데
        const look = () =>
          tab.evaluate(() =>
            Object.fromEntries(
              [...document.querySelectorAll('.dist-cluster-layer[style*="visible"] .dist-cluster, .dist-dot-layer[style*="opacity: 1"] circle')].map((e) => {
                const dot = e.matches('circle') ? e : e.querySelector('[class^="dot-"]');
                const { fill, stroke, opacity } = dot ? getComputedStyle(dot) : {};
                const hit = e.querySelector('.dist-cluster-hit')?.getBoundingClientRect();
                return [
                  e.getAttribute('aria-label'),
                  {
                    text: e.textContent,
                    dot: dot && [dot.getAttribute('class'), fill, stroke, opacity].join(' '),
                    width: dot?.getBoundingClientRect().width,
                    hit: hit?.width,
                    at: hit && [hit.x + hit.width / 2, hit.y + hit.height / 2],
                  },
                ];
              }),
            ),
          );
        const zoomIn = () => tab.locator('#map-zoom-in').evaluate((e) => e.click());
        const names = { left: '왼쪽 카페, 저장, 미리보기', right: '오른쪽 카페, 방문, 미리보기', alone: '떨어진 카페, 미리보기' };
        for (const [width, height, large] of [[390, 844, false], [390, 844, true], [1440, 900, false], [1440, 900, true]])
          for (const colorScheme of ['light', 'dark']) {
            const at = [width, large, colorScheme].join(' ');
            await tab.setViewportSize({ width, height });
            await tab.emulateMedia({ colorScheme });
            // 구의 카페 수는 한 곳이어도 숫자로 적는다.
            await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
            await rows(tab).first().waitFor();
            assert.equal((await look())[districtOf(other) + ', 카페 1곳, 확대'].text, '1', at);
            await tab.goto(base + '/?area=' + encodeURIComponent('서울/서촌'));
            await rows(tab).first().waitFor();
            if (large) await tab.click('#map-expand-btn');
            for (let i = 0; i < 4; i++) await tab.locator('#map-zoom-out').evaluate((e) => e.click());
            const dots = new Map(Object.values(names).map((name) => [name, new Set()]));
            const widths = [];
            let grouped = 0;
            for (let view = '', step = 0; step < 30; step++) {
              const seen = await look();
              for (const [name, mark] of Object.entries(seen)) {
                const count = name.match(/^카페 (\d+)곳/)?.[1];
                assert.equal(mark.text, count || '', at + ' ' + step + ' ' + name);
                assert.equal(!mark.dot, !!count, at + ' ' + step + ' ' + name);
                if (count) grouped++;
                else {
                  dots.get(name)?.add(mark.dot);
                  widths.push(mark.width);
                }
              }
              // 누르는 너비는 44px 이고, 옆 표시가 그보다 가까우면 서로 겹치지 않는 만큼이다.
              const marks = Object.values(seen).filter((mark) => mark.hit);
              for (const mark of marks) {
                const gaps = marks.filter((o) => o !== mark).map((o) => Math.hypot(o.at[0] - mark.at[0], o.at[1] - mark.at[1]));
                assert(mark.hit >= Math.min(44, ...gaps) - 0.1, at + ' ' + step + ' ' + mark.hit);
              }
              const now = await tab.locator('#dist-svg').getAttribute('viewBox');
              if (now === view) break;
              view = now;
              await zoomIn();
              // 배율을 넘어갈 때 점이 깜박이지 않는다.
              assert.equal(await tab.locator('.dist-cluster-layer[style*="visible"], .dist-dot-layer[style*="opacity: 1"]').evaluate((e) => getComputedStyle(e).opacity), '1', at);
            }
            assert(grouped, at + ' has a number');
            assert(Math.max(...widths) - Math.min(...widths) < 0.5, at + ' ' + widths);
            for (const [name, kinds] of dots) assert.equal(kinds.size, 1, at + ' ' + name + ' ' + [...kinds].join(' / '));
            assert.match([...dots.get(names.left)][0], /^dot-saved /);
            assert.match([...dots.get(names.right)][0], /^dot-visit /);
            assert.match([...dots.get(names.alone)][0], /^dot-on /);
          }
        // 점은 숫자 원이던 때처럼 눌러서 고르고, 키보드 초점이 점 둘레에 보인다.
        await tab.goto(base + '/?area=' + encodeURIComponent('서울/서촌'));
        await rows(tab).first().waitFor();
        const alone = tab.locator('.dist-cluster[aria-label^="떨어진 카페"]');
        const box = await alone.locator('.dist-cluster-hit').boundingBox();
        await tab.mouse.click(box.x + box.width / 2 - 18, box.y + box.height / 2);
        assert.equal(await tab.locator('#dp-title').innerText(), '떨어진 카페');
        assert.equal(await tab.locator('.map-name').getAttribute('aria-label'), '떨어진 카페 상세 보기');
        assert.equal(await alone.getAttribute('aria-pressed'), 'true');
        assert.equal(await alone.locator('.dot-selected').count(), 1);
        await tab.click('#dp-close');
        assert.equal(await alone.locator('.dot-selected').count(), 0);
        await alone.focus();
        await tab.keyboard.press('Shift+Tab');
        await tab.keyboard.press('Tab');
        assert.equal(await alone.evaluate((e) => e === document.activeElement), true);
        assert.equal(await alone.locator('[class^="dot-"]').evaluate((e) => getComputedStyle(e).outlineStyle), 'solid');
        await tab.keyboard.press('Enter');
        assert.equal(await focused(tab), 'dp-open');
      },
      // 끝까지 확대해도 점이 붙어 있으면 숫자로 남고, 누르면 그 자리의 카페를 이름으로 고른다.
      async 'cafes on one spot stay a number to choose from'(tab) {
        const one = actual.find((c) => c.city === 'seoul' && c.area === '서촌');
        const near = (id, name, north, menu) => ({ ...one, id, name, latitude: one.latitude + north / 111320, capabilities: [menu] });
        const stack = [near('up', '위층 카페', 0, 'filter_coffee'), near('down', '아래층 카페', 0, 'filter_coffee'), near('yard', '마당 카페', 2, 'decaf')];
        const cafes = [...stack, near('next', '옆집 카페', 20, 'decaf'), near('away', '떨어진 카페', 900, 'filter_coffee')];
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes } }));
        await tab.goto(base);
        await tab.evaluate(() => localStorage.setItem('brewmap.guest.v2', JSON.stringify([['up', { saved: true }], ['yard', { visit: '2026-12-01' }]])));
        const title = () => tab.locator('#dp-title').innerText();
        // 화면에 보이고 화면 읽기 프로그램이 읽는 표시의 이름과 가운데
        const marks = () =>
          tab.evaluate(() =>
            Object.fromEntries(
              [...document.querySelectorAll('.dist-cluster, .dist-dot-layer circle')]
                .filter((e) => e.getAttribute('aria-hidden') === 'false' && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
                .map((e) => {
                  const box = (e.querySelector('.dist-cluster-bg') || e).getBoundingClientRect();
                  return [e.getAttribute('aria-label'), { text: e.textContent, x: box.x + box.width / 2, y: box.y + box.height / 2 }];
                }),
            ),
          );
        const number = '카페 3곳, 방문 1곳, 저장 1곳, 고르기';
        const names = stack.map((c) => c.name);
        const press = async (label, dx = 0, dy = 0) => {
          await tab.locator('#dist-svg').scrollIntoViewIfNeeded();
          const mark = (await marks())[label];
          assert(mark, label + ' is on the map');
          await tab.mouse.click(mark.x + dx, mark.y + dy);
        };
        // 숫자를 이어 눌러 끝까지 확대한다.
        const deepest = async (large) => {
          await tab.goto(base + '/?area=' + encodeURIComponent('서울/서촌'));
          await rows(tab).first().waitFor();
          if (large) await tab.click('#map-expand-btn');
          for (let i = 0; i < 8; i++) {
            const label = Object.keys(await marks()).find((name) => name.endsWith(', 확대'));
            if (!label) break;
            await press(label);
            await settle(tab);
          }
        };
        for (const [width, height, large] of [[390, 844, false], [390, 844, true], [844, 390, true], [1440, 900, false], [1440, 900, true]])
          for (const colorScheme of ['light', 'dark']) {
            const at = [width, large, colorScheme].join(' ');
            await tab.setViewportSize({ width, height });
            await tab.emulateMedia({ colorScheme });
            await deepest(large);
            const seen = await marks();
            assert.deepEqual(Object.keys(seen).sort(), [number, '옆집 카페, 미리보기'].sort(), at);
            assert.equal(seen[number].text, '3', at);
            assert.match(await tab.locator('#map-caption').textContent(), /^숫자를 누르면 카페를 고르고,/);
            for (const name of names) {
              await press(number);
              assert.equal(await title(), '카페 3곳 중에서 고르세요', at);
              // 이름이 모두 잘리지 않고 화면 안에 보인다.
              const choice = tab.locator('#dist-preview .row');
              assert.deepEqual(await choice.locator('.row-name').allInnerTexts(), names, at);
              const cut = await choice.evaluateAll((all) =>
                all.filter((e) => {
                  const [box, text] = [e.getBoundingClientRect(), e.querySelector('.row-name')];
                  return box.height < 44 || box.left < 0 || box.right > innerWidth || text.scrollWidth > text.clientWidth || text.getBoundingClientRect().bottom > e.parentElement.getBoundingClientRect().bottom;
                }).length,
              );
              assert.equal(cut, 0, at);
              if (large) assert((await tab.locator('#dist-preview').boundingBox()).y >= 0, at);
              assert.equal(await tab.locator('#dp-open').isVisible(), false, at);
              // 작은 지도에서는 화면이 굴러가 누른 자리에 이름이 올 수 있다. 0.5초 안에 그 자리를 또 누르면 받지 않으므로 읽을 만큼 기다린다.
              if (!large) await pause(tab);
              await choice.filter({ hasText: name }).click();
              assert.equal(await title(), name, at);
              assert.equal(await tab.locator('#dist-preview .row').first().isVisible(), false, at);
              assert.equal(await tab.locator('.map-name').getAttribute('aria-label'), name + ' 상세 보기', at);
              await tab.waitForTimeout(550);
            }
            await tab.click('#dp-close');
            await press('옆집 카페, 미리보기');
            assert.equal(await title(), '옆집 카페', at);
            // 닫기나 지도의 빈 곳을 누르면 고르지 않고 닫힌다.
            await press(number);
            await tab.click('#dp-close');
            assert.equal(await tab.locator('#dist-preview').isVisible(), false, at);
            await press(number);
            await tab.locator('#dist-svg').click({ position: { x: 90, y: 90 } });
            assert.equal(await tab.locator('#dist-preview').isVisible(), false, at);
          }
        // 숫자 가까이를 눌러도 고를 수 있고, 저장과 방문 표시가 함께 나온다.
        await press(number, -19, 0);
        assert.deepEqual(await tab.locator('#dist-preview .row-marks').allInnerTexts(), ['저장', '', '방문']);
        // 고른 카페의 상세를 닫으면 큰 지도의 그 카페로 돌아온다.
        await tab.locator('#dist-preview .row').nth(1).click();
        await tab.click('#dp-open');
        assert.equal(await tab.locator('#d-name').innerText(), names[1]);
        await tab.goBack();
        await tab.waitForSelector('.dist-map-wrap.is-expanded');
        assert.equal(await title(), names[1]);
        assert((await marks())[number]);
        // 고르는 중에 뒤로 가면 큰 지도만 접히고, 그 자리에서 그대로 고를 수 있다.
        await press(number);
        await tab.goBack();
        await tab.waitForSelector('.dist-map-wrap:not(.is-expanded)');
        await tab.waitForTimeout(550);
        await tab.locator('#dist-preview .row').nth(2).click();
        assert.equal(await title(), names[2]);
        // 키보드로도 고르고, 초점은 고르는 줄과 「상세 보기」로 이어진다.
        await tab.locator('.dist-cluster[aria-label="' + number + '"]').focus();
        await tab.keyboard.press('Enter');
        assert.equal(await tab.evaluate(() => document.activeElement.querySelector('.row-name')?.textContent), names[0]);
        await tab.keyboard.press('Tab');
        await tab.keyboard.press('Enter');
        assert.deepEqual([await title(), await focused(tab)], [names[1], 'dp-open']);
        await tab.keyboard.press('Enter');
        assert.equal(await tab.locator('#d-name').innerText(), names[1]);
        // 빠르게 두 번 눌러도 그 자리에 올라온 줄이나 목록의 카페가 눌리지 않는다.
        await tab.setViewportSize({ width: 390, height: 844 });
        await deepest(true);
        const from = (await marks())[number];
        await tab.mouse.move(from.x + 60, from.y);
        await tab.mouse.down();
        await tab.mouse.move(from.x + 60, 760, { steps: 4 });
        await tab.mouse.up();
        await settle(tab);
        const low = (await marks())[number];
        await tab.mouse.dblclick(low.x, low.y);
        assert(await tab.evaluate(({ x, y }) => !!document.elementFromPoint(x, y).closest('#dist-preview .row'), low), 'a choice covers the number');
        assert.equal(await title(), '카페 3곳 중에서 고르세요');
        await deepest(false);
        await press(number);
        await pause(tab);
        await tab.locator('#dist-preview .row').last().dblclick();
        assert.equal(await title(), names[2]);
        assert.equal(await tab.locator('#detail').isVisible(), false);
        // 조건에 맞는 카페가 한 곳뿐이면 점이고, 바로 그 카페가 나온다. 고르는 중에 조건을 바꾸면 닫힌다.
        await deepest(false);
        await press(number);
        await tab.click('#tag-row [data-key=decaf]');
        assert.equal(await tab.locator('#dist-preview').isVisible(), false);
        assert.deepEqual(Object.keys(await marks()).sort(), ['마당 카페, 방문, 미리보기', '옆집 카페, 미리보기']);
        await press('마당 카페, 방문, 미리보기');
        assert.equal(await title(), '마당 카페');
        // 목록이나 주소로 연 카페는 고르는 과정 없이 그 카페의 상세가 나온다.
        await tab.goto(base + '/?cafe=down');
        await tab.waitForSelector('#detail:not([hidden])');
        assert.equal(await tab.locator('#d-name').innerText(), '아래층 카페');
        await tab.goto(base + '/?area=' + encodeURIComponent('서울/서촌'));
        await rows(tab).filter({ hasText: '아래층 카페' }).click();
        assert.equal(await tab.locator('#d-name').innerText(), '아래층 카페');
      },
      // 휴대폰에서 스크롤하지 않고 숫자를 이어 눌러도, 고르는 줄이 화면 아래에 붙은 막대 위에 보인다.
      async 'choices show above the result bar'(tab) {
        const one = actual.find((c) => c.city === 'seoul' && c.area === '서촌');
        const near = (id, name, unit, north) => ({ ...one, id, name, address: '서울 종로구 자하문로 1 ' + unit, latitude: one.latitude + north / 111320, capabilities: ['filter_coffee'] });
        const cafes = [near('up', '위층 카페', '3층 301호', 0), near('down', '아래층 카페', '1층', 0), near('next', '옆집 카페', '', 20), near('away', '떨어진 카페', '', -900)];
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes } }));
        // 화면에 그대로 드러나 손이 닿는지 그 자리의 가운데에서 확인한다.
        const shown = (selector) =>
          tab.locator(selector).evaluateAll((all) =>
            all.map((e) => {
              const box = e.getBoundingClientRect();
              const top = document.elementFromPoint(box.x + Math.min(20, box.width / 2), box.y + box.height / 2);
              return box.top >= 0 && box.bottom <= innerHeight && !!top && (e.contains(top) || top.contains(e));
            }),
          );
        for (const [width, height, reducedMotion] of [[390, 664, 'no-preference'], [390, 664, 'reduce'], [375, 667, 'reduce'], [360, 740, 'reduce'], [430, 740, 'reduce'], [390, 844, 'reduce']]) {
          const at = [width, height, reducedMotion].join(' ');
          await tab.setViewportSize({ width, height });
          await tab.emulateMedia({ reducedMotion });
          await tab.goto('about:blank');
          await tab.goto(base + '/?area=' + encodeURIComponent('서울/서촌'));
          await rows(tab).first().waitFor();
          const number = tab.locator('.dist-cluster[tabindex="0"]').filter({ has: tab.locator('.dist-cluster-text') });
          for (let i = 0; i < 8 && !(await tab.locator('#dist-preview').isVisible()); i++) {
            assert.equal(await tab.evaluate(() => scrollY), 0, at);
            const box = await number.first().locator('.dist-cluster-bg').boundingBox();
            await tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await settle(tab);
          }
          await arrive(tab);
          assert.equal(await tab.locator('#dp-title').innerText(), '카페 2곳 중에서 고르세요', at);
          assert.deepEqual(await shown('#dp-title, #dp-list .row-name'), [true, true, true], at);
          assert.deepEqual(await shown('.dist-cluster.is-selected .dist-cluster-bg'), [true], at);
          // 주소가 같은 카페는 층과 호수로 구별한다. 목록에는 짧은 주소만 적는다.
          assert.deepEqual(await tab.locator('#dp-list .row-where').allInnerTexts(), ['서촌 · 자하문로 1 3층 301호', '서촌 · 자하문로 1 1층'], at);
          assert.deepEqual(await rows(tab).locator('.row-where').evaluateAll((all) => [...new Set(all.map((e) => e.textContent))]), ['서촌 · 자하문로 1'], at);
        }
        // 화면이 굴러가는 동안 같은 자리를 또 눌러도 고르는 줄이 닫히거나 다른 것이 눌리지 않는다. 숫자를 조금 빗나가게 눌러도 같다.
        await tab.emulateMedia({ reducedMotion: 'no-preference' });
        await tab.setViewportSize({ width: 390, height: 664 });
        for (const dx of [0, 18]) {
          await pause(tab);
          await tab.click('#dp-close');
          await tab.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
          await arrive(tab);
          const box = await tab.locator('.dist-cluster[aria-label$="고르기"] .dist-cluster-bg').boundingBox();
          const [x, y] = [box.x + box.width / 2 + dx, box.y + box.height / 2];
          await tab.mouse.click(x, y);
          await tab.waitForTimeout(200);
          await tab.mouse.click(x, y);
          await arrive(tab);
          assert.equal(await tab.locator('#dp-title').innerText(), '카페 2곳 중에서 고르세요');
          assert.deepEqual(await shown('#dp-title, #dp-list .row-name'), [true, true, true]);
        }
        // 키보드로 눌러도 보이고, 초점은 첫 카페에 있다.
        await tab.click('#dp-close');
        await tab.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        await tab.locator('.dist-cluster[aria-label$="고르기"]').evaluate((e) => e.focus({ preventScroll: true }));
        await tab.keyboard.press('Enter');
        await arrive(tab);
        assert.equal(await tab.evaluate(() => document.activeElement.querySelector('.row-name')?.textContent), '위층 카페');
        assert.deepEqual(await shown('#dp-title, #dp-list .row-name'), [true, true, true]);
      },
      // 점이 겹치지 않으면 묶지 않는다. 가까워도 두 점을 따로 누를 수 있다.
      async 'dots that do not overlap stay apart'(tab) {
        const one = actual.find((c) => c.city === 'seoul' && c.area === '서촌');
        // 최대 배율에서 1m 는 지도 2.1단위쯤이고, 점의 지름은 테두리까지 14단위다.
        const near = (id, name, east) => ({ ...one, id, name, longitude: one.longitude + east / 111320 / Math.cos((one.latitude * Math.PI) / 180), capabilities: ['filter_coffee'] });
        let cafes;
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes } }));
        const labels = () =>
          tab.evaluate(() =>
            [...document.querySelectorAll('.dist-cluster, .dist-dot-layer circle')]
              .filter((e) => e.getAttribute('aria-hidden') === 'false' && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
              .map((e) => e.getAttribute('aria-label'))
              .sort(),
          );
        const apart = ['오른쪽 카페, 미리보기', '왼쪽 카페, 미리보기'];
        for (const metres of [5.7, 7.2, 12.8])
          for (const [width, large] of [[320, false], [390, false], [390, true], [1440, true]]) {
            const at = [metres, width, large].join(' ');
            // 큰 화면에서 크게 편 지도는 같은 거리가 더 벌어져 보인다.
            const joined = metres < 6 && !(large && width > 1000);
            cafes = [near('left', '왼쪽 카페', 0), near('right', '오른쪽 카페', metres)];
            await tab.setViewportSize({ width, height: 844 });
            await tab.goto('about:blank');
            await tab.goto(base + '/?area=' + encodeURIComponent('서울/서촌'));
            await rows(tab).first().waitFor();
            if (large) await tab.click('#map-expand-btn');
            const svg = tab.locator('#dist-svg');
            await svg.scrollIntoViewIfNeeded();
            // 조금씩 확대한다. 한 번 풀린 숫자는 끝까지 확대해도 다시 묶이지 않는다.
            let split = false;
            for (let last = '', still = 0; still < 2; ) {
              const view = await svg.getAttribute('viewBox');
              still = view === last ? still + 1 : 0;
              last = view;
              const now = (await labels()).length === 2;
              assert(now || !split, at + ' joined again');
              split = now;
              await svg.evaluate((e) => {
                const { x, y, width, height } = e.getBoundingClientRect();
                const move = (type, id, dx) => e.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: id, clientX: x + width / 2 + dx, clientY: y + height / 2 }));
                move('pointerdown', 1, -50);
                move('pointerdown', 2, 50);
                move('pointermove', 1, -52);
                move('pointermove', 2, 52);
                move('pointerup', 1, -52);
                move('pointerup', 2, 52);
              });
            }
            await settle(tab);
            assert.deepEqual(await labels(), joined ? ['카페 2곳, 고르기'] : apart, at);
            if (joined) continue;
            for (const name of ['왼쪽 카페', '오른쪽 카페', '왼쪽 카페']) {
              const box = await tab.locator('.dist-dot-layer circle[aria-label^="' + name + '"]').boundingBox();
              await tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
              assert.equal(await tab.locator('#dp-title').innerText(), name, at);
              await settle(tab);
            }
          }
      },
      // 고르는 줄은 그 숫자가 지도에 있는 동안만 남는다.
      async 'choices close when their number changes'(tab) {
        const one = actual.find((c) => c.city === 'seoul' && c.area === '서촌');
        const near = (id, name, north, menu = 'filter_coffee') => ({ ...one, id, name, latitude: one.latitude + north / 111320, capabilities: [menu] });
        const cafes = [near('up', '위층 카페', 0), near('yard', '마당 카페', 4), near('hall', '복도 카페', 2, 'decaf'), near('next', '옆집 카페', 40), near('away', '떨어진 카페', 900)];
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes } }));
        const title = () => tab.evaluate(() => (document.querySelector('#dist-preview').hidden ? null : document.querySelector('#dp-title').textContent));
        const selected = () => tab.locator('.dist-cluster.is-selected').count();
        const choose = async (width) => {
          await tab.setViewportSize({ width, height: 844 });
          await tab.goto('about:blank');
          await tab.goto(base + '/?area=' + encodeURIComponent('서울/서촌') + '&coffee=filter_coffee');
          await rows(tab).first().waitFor();
          for (let i = 0; i < 8 && !(await title()); i++) {
            await tab.locator('.dist-cluster[tabindex="0"]').filter({ has: tab.locator('.dist-cluster-text') }).first().click();
            await settle(tab);
          }
        };
        const two = '카페 2곳 중에서 고르세요';
        // 큰 지도에서는 두 점이 떨어져 숫자가 없어진다.
        await choose(1440);
        assert.equal(await title(), two);
        await tab.click('#map-expand-btn');
        await settle(tab);
        assert.deepEqual([await title(), await selected()], [null, 0]);
        assert.equal(await tab.locator('.dist-dot-layer circle[tabindex="0"]').count() >= 2, true);
        // 휴대폰에서는 크게 펴도 같은 숫자라 그대로 고른다.
        await choose(390);
        await tab.click('#map-expand-btn');
        await settle(tab);
        assert.deepEqual([await title(), await selected()], [two, 1]);
        // 조금 축소해도 두 곳만 묶여 있으면 남고, 다른 카페까지 묶이면 닫힌다.
        await tab.click('#map-zoom-out');
        assert.deepEqual([await title(), await selected()], [two, 1]);
        for (let i = 0; i < 4; i++) await tab.click('#map-zoom-out');
        assert.deepEqual([await title(), await selected()], [null, 0]);
        // 조건을 풀어 한 곳이 더 묶여도 닫힌다.
        await choose(390);
        assert.equal(await title(), two);
        await tab.click('#tag-row [data-key=filter_coffee]');
        assert.equal(await title(), null);
        assert.equal(await tab.locator('.dist-cluster[aria-label="카페 3곳, 고르기"]').count(), 1);
      },
      async 'main roads stay thinner than cafe marks'(tab) {
        await tab.route('https://**/*', (r) => {
          const headers = { 'access-control-allow-origin': '*' };
          if (r.request().url().endsWith('.pbf')) return r.fulfill({ headers, body: roadTile() });
          return r.fulfill({ headers, json: { tiles: ['https://tiles.openfreemap.org/test/{z}/{x}/{y}.pbf'] } });
        });
        const zoomIn = tab.locator('#map-zoom-in');
        for (const [width, large] of [[390, false], [390, true], [1440, true]]) {
          await tab.setViewportSize({ width, height: 844 });
          await tab.goto(base + '/?' + new URLSearchParams({ city: '부산', area: '전포' }));
          await rows(tab).first().waitFor();
          if (large) await tab.click('#map-expand-btn');
          let dot = 0;
          let zoom = '';
          for (let step = 0; step < 20; step++) {
            await tab.waitForSelector('.street-loaded .street-main', { state: 'attached' });
            const now = await tab.evaluate(() => {
              const road = document.querySelector('.street-main');
              return {
                zoom: document.querySelector('#dist-svg').getAttribute('viewBox'),
                road: parseFloat(getComputedStyle(road).strokeWidth) * road.getScreenCTM().a,
                dot: document.querySelector('.dist-cluster > .dot-on')?.getBoundingClientRect().width,
              };
            });
            if (now.zoom === zoom) break;
            zoom = now.zoom;
            // 화면에 한 곳짜리 점이 없는 배율에서는 앞서 본 점과 비교한다.
            dot = now.dot || dot;
            assert(dot && now.road < dot, [width, large, step, now.road, dot].join(' '));
            await zoomIn.evaluate((e) => e.click());
          }
          assert.equal(await tab.locator('.dist-cluster-layer').evaluate((e) => e.style.opacity), '0', 'zoomed to the end');
        }
      },
      async 'map numbers have enough contrast'(tab) {
        await tab.goto(base);
        await rows(tab).first().waitFor();
        for (const colorScheme of ['light', 'dark']) {
          await tab.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
          const low = await tab.evaluate(() => {
            const light = (color) => {
              const [r, g, b] = color
                .match(/[\d.]+/g)
                .map((v) => v / 255)
                .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
              return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            };
            const cluster = document.querySelector('.dist-cluster');
            const bg = cluster.querySelector('.dist-cluster-bg');
            bg.style.transition = 'none';
            return ['', ' has-visit', ' has-saved']
              .map((state) => {
                bg.setAttribute('class', 'dist-cluster-bg' + state);
                const [a, b] = [bg, cluster.querySelector('.dist-cluster-text')]
                  .map((e) => light(getComputedStyle(e).fill))
                  .sort((x, y) => y - x);
                return [state, (a + 0.05) / (b + 0.05)];
              })
              .filter(([, ratio]) => ratio < 4.5);
          });
          assert.deepEqual(low, [], colorScheme);
        }
      },
      async 'group marks show partial records'(tab) {
        const cafes = actual.filter((c) => c.city === 'seoul' && c.area === '이촌');
        const ichon = cafes.map((c) => c.id);
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes } }));
        const look = async (rows) => {
          await tab.goto(base);
          await tab.evaluate((r) => localStorage.setItem('brewmap.guest.v2', JSON.stringify(r)), rows);
          await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
          const group = tab.locator('.dist-cluster').filter({ hasText: new RegExp('^' + ichon.length + '$') });
          await group.waitFor();
          return group.evaluate((g) => [
            g.querySelector('.dist-cluster-bg').getAttribute('class').split(' ')[1] || '',
            [...g.querySelectorAll('.dist-cluster-mark')].map((e) => e.getAttribute('class').split(' ')[1]).join(),
            g.getAttribute('aria-label'),
          ]);
        };
        const n = ichon.length;
        const visit = { visit: '2026-12-01' };
        const all = (row) => ichon.map((id) => [id, row]);
        assert.deepEqual(await look([]), ['', '', '용산구, 카페 ' + n + '곳, 확대']);
        assert.deepEqual(await look([[ichon[0], visit]]), ['', 'has-visit', '용산구, 카페 ' + n + '곳, 방문 1곳, 확대']);
        assert.deepEqual(await look([[ichon[0], visit], [ichon[1], { saved: true }]]), [
          '',
          'has-visit,has-saved',
          '용산구, 카페 ' + n + '곳, 방문 1곳, 저장 1곳, 확대',
        ]);
        assert.deepEqual(await look(all(visit)), ['has-visit', '', '용산구, 카페 ' + n + '곳, 방문 ' + n + '곳, 확대']);
        assert.deepEqual(await look([[ichon[0], { saved: true, ...visit }], ...all({ saved: true }).slice(1)]), [
          'has-saved',
          'has-visit',
          '용산구, 카페 ' + n + '곳, 방문 1곳, 저장 ' + n + '곳, 확대',
        ]);
      },
      async 'reports open the survey with public cafe facts'(tab) {
        const form =
          'https://docs.google.com/forms/d/e/1FAIpQLSc3xNpCwO70QV5BnW1KHpSPc2887jVRpQsELJUZuDVh4xwRxA/viewform';
        const answers = (href) => {
          const url = new URL(href);
          assert.equal(url.origin + url.pathname + url.hash, form);
          return Object.fromEntries(url.searchParams);
        };
        const expected = (c) => ({
          usp: 'pp_url',
          'entry.727372910': c.name,
          'entry.1299031188': c.address + ' · https://www.brewmapkr.com/?cafe=' + encodeURIComponent(c.id),
        });
        const newCafe = { usp: 'pp_url', 'entry.626320222': '새 카페 추가' };
        const odd = { id: 'a&b#c', name: '커피 & 빵 #1 +50% "=?"', address: '서울 중구 을지로 1, 2층 #3&4' };
        assert.deepEqual(answers(cafeReportUrl(odd)), expected(odd));
        assert.deepEqual(answers(newCafeReportUrl), newCafe);
        for (const c of actual) assert.deepEqual(answers(cafeReportUrl(c)), expected(c));

        const opened = [];
        await tab.context().route('https://docs.google.com/**', (r) => {
          opened.push(r.request().method() + ' ' + r.request().url());
          return r.fulfill({ contentType: 'text/html', body: '<title>survey</title>' });
        });
        const link = tab.locator('#d-report-link');
        const wrap = tab.locator('#empty-report-wrap');
        const goodLink = async (a) => {
          assert.equal(await a.getAttribute('target'), '_blank');
          assert.equal(await a.getAttribute('rel'), 'noopener noreferrer');
          assert.match(await a.getAttribute('aria-label'), /Google 설문, 새 탭/);
          assert((await a.boundingBox()).height >= 44);
        };
        const open = async (query) => {
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await tab.waitForSelector('#shell:not([inert])');
        };
        await open({ q: '디카페인' });
        const [first, second] = await rows(tab).evaluateAll((all) => all.map((e) => e.dataset.id));
        const cafe = (id) => actual.find((c) => c.id === id);
        await rows(tab).first().click();
        await tab.click('#d-save');
        await tab.click('#d-visit');
        await tab.fill('#d-memo', '비밀메모');
        await tab.click('#d-memo-save');
        await tab.waitForSelector('#d-memo-status:text("메모를 저장했습니다")');
        if (accounts) {
          assert.equal(await tab.locator('#d-report').isVisible(), false);
          assert.equal(await tab.locator('#report-this').isVisible(), true);
        } else {
          for (const id of [first, second]) {
            await tab.locator('#list [data-id="' + id + '"]').click();
            assert.equal(await tab.locator('#report-this').isVisible(), false);
            await goodLink(link);
            assert.match(await link.getAttribute('aria-label'), /^폐업·메뉴 수정 제보: /);
            assert((await link.getAttribute('aria-label')).includes(cafe(id).name));
            // 저장, 방문, 메모, 검색어가 없는 것까지 통째로 비교한다.
            assert.deepEqual(answers(await link.getAttribute('href')), expected(cafe(id)));
          }
          assert.deepEqual(
            await tab.locator('.detail-body > section').evaluateAll((all) => all.slice(-2).map((e) => e.id)),
            ['d-nearby', 'd-report'],
          );
          assert.match(await tab.locator('#d-report').innerText(), /틀린 정보가 있나요\?[^]*Google 설문이 새 탭/);
          const [popup] = await Promise.all([tab.waitForEvent('popup'), link.click()]);
          await popup.waitForLoadState();
          assert.equal(await popup.evaluate(() => window.opener), null);
          assert.deepEqual(opened, ['GET ' + (await link.getAttribute('href'))]);
          await popup.close();
          const gap = await tab.locator('.detail-body').evaluate((e) => parseFloat(getComputedStyle(e).rowGap));
          for (const width of [320, 390, 900, 1440]) {
            await tab.setViewportSize({ width, height: 860 });
            await link.scrollIntoViewIfNeeded();
            const box = await tab.locator('#d-report').evaluate((e) => {
              const a = e.querySelector('a');
              const b = e.getBoundingClientRect();
              // 근처 카페가 없으면 그 칸은 높이가 없다. 그때는 바로 위에 보이는 칸과 견준다.
              const before = [...document.querySelectorAll('.detail-body > *')].filter((o) => o !== e && o.getClientRects().length).pop().getBoundingClientRect();
              return {
                overflow: document.documentElement.scrollWidth > innerWidth || a.scrollWidth > a.clientWidth,
                gap: Math.round(b.top - before.bottom),
              };
            });
            assert.deepEqual(box, { overflow: false, gap }, String(width));
          }
          await tab.setViewportSize({ width: 1280, height: 860 });
        }

        const offered = async (query, want) => {
          await open(query);
          assert.equal(await rows(tab).count(), 0, JSON.stringify(query));
          assert.equal(await wrap.isVisible(), want, JSON.stringify(query));
        };
        const word = '없는커피XYZ';
        await offered({ q: word }, true);
        const shown = wrap.locator('.link-btn:visible');
        assert.equal(await shown.count(), 1);
        assert.equal(await shown.innerText(), '새 카페 제보하기');
        assert.equal(await shown.evaluate((e) => e.tagName), accounts ? 'BUTTON' : 'A');
        if (!accounts) {
          await goodLink(shown);
          assert.deepEqual(answers(await shown.getAttribute('href')), newCafe);
          await tab.setViewportSize({ width: 320, height: 700 });
          assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
          await tab.setViewportSize({ width: 1280, height: 860 });
        }
        await tab.click('#search-clear');
        assert.equal(await wrap.isVisible(), false);
        // 이미 등록된 카페가 탭이나 필터에 가렸을 때는 권하지 않는다.
        const other = actual.find((c) => c.id !== first && !c.capabilities.includes('decaf_bean'));
        await offered({ q: other.address, tab: 'saved' }, false);
        await offered({ q: other.address, coffee: 'decaf_bean' }, false);
        await tab.evaluate(() => localStorage.clear());
        await offered({ tab: 'saved' }, false);
        await offered({ tab: 'saved', q: word }, false);
        await offered({ tab: 'visit' }, false);
        // 최신 목록 대신 기본 목록을 보고 있으면 없는 카페인지 알 수 없다.
        await tab.route('**/api/cafes', (r) => r.fulfill({ status: 503, json: {} }));
        await offered({ q: word }, false);
        // 목록을 아예 못 불러왔다.
        await tab.route(/\/data\/.*$/, (r) => r.fulfill({ status: 503, json: {} }));
        await tab.goto('about:blank');
        await tab.goto(base + '/?q=' + word);
        await tab.locator('#load-state a').waitFor();
        assert.equal(await wrap.isVisible(), false);
        assert.equal(opened.length, accounts ? 0 : 1);
      },
      async 'top report button stays put'(tab) {
        const form =
          'https://docs.google.com/forms/d/e/1FAIpQLSc3xNpCwO70QV5BnW1KHpSPc2887jVRpQsELJUZuDVh4xwRxA/viewform';
        const button = tab.locator('#top-report');
        const layout = () =>
          tab.evaluate(() => {
            const box = (s) => {
              const e = document.querySelector(s);
              const b = e.getBoundingClientRect();
              return b.width ? { l: b.left, r: b.right, t: b.top, b: b.bottom, cut: e.scrollWidth > e.clientWidth } : null;
            };
            return {
              title: box('.app-title'),
              report: box('#top-report'),
              account: box('.account-menu summary'),
              search: box('.search-line'),
              right: box('.title-line').r,
              wide: document.documentElement.scrollWidth > innerWidth,
            };
          });
        let release;
        await tab.route('**/api/cafes', async (r) => {
          await new Promise((done) => (release = done));
          return r.fulfill({ json: { cafes: actual } });
        });
        for (const records of [0, 200]) {
          await tab.goto(base + '/robots.txt');
          await tab.evaluate(
            (v) => localStorage.setItem('brewmap.guest.v2', v),
            JSON.stringify(actual.slice(0, records).map((c) => [c.id, { saved: true, visit: '2026-12-01' }])),
          );
          for (const width of [320, 360, 375, 390, 481, 900, 1440]) {
            for (const query of width === 900 ? ['', '?cafe=' + actual[0].id] : ['']) {
              const at = [width, records, query].join(' ');
              release = null;
              await tab.setViewportSize({ width, height: 860 });
              await tab.goto(base + '/' + query);
              while (!release) await tab.waitForTimeout(20);
              const loading = await layout();
              release();
              await tab.waitForSelector('#shell:not([inert])');
              const now = await layout();
              assert.equal(await tab.getByRole('heading', { level: 1, name: /^브루맵/ }).count(), 1, at);
              // 제목 줄에는 카페 수와 기록 수를 적지 않는다.
              assert.doesNotMatch(await tab.locator('.title-line').innerText(), /\d/, at);
              // 자료를 받은 뒤에도 제목과 버튼, 아래 검색창이 그대로다.
              for (const key of ['title', 'report', 'account', 'search']) assert.deepEqual(now[key], loading[key], at + ' ' + key);
              const { title, report, account, search } = now;
              assert.equal(now.wide, false, at);
              assert(!title.cut, at);
              assert.equal(!!report, !accounts, at);
              assert.equal(!!account, accounts, at);
              const last = report || account;
              assert(Math.abs(last.r - now.right) < 1 && title.r <= last.l, at);
              assert(Math.abs((title.t + title.b) / 2 - (last.t + last.b) / 2) < 2, at + ' one line');
              if (report) {
                assert(report.b - report.t >= 44 && report.r - report.l >= 44, at);
                assert(report.b <= search.t, at);
              }
            }
          }
        }
        await tab.unroute('**/api/cafes');
        if (accounts) return;
        assert.equal(await button.innerText(), '+ 제보');
        assert.equal(await button.getAttribute('aria-label'), '제보 (Google 설문, 새 탭)');
        assert.equal(await button.getAttribute('rel'), 'noopener noreferrer');
        const opened = [];
        await tab.context().route('https://docs.google.com/**', (r) => {
          opened.push(r.request().url());
          return r.fulfill({ contentType: 'text/html', body: '<title>survey</title>' });
        });
        await tab.goto(base + '/?q=' + encodeURIComponent('디카페인'));
        await rows(tab).first().waitFor();
        const [popup] = await Promise.all([tab.waitForEvent('popup'), button.click()]);
        await popup.waitForLoadState();
        assert.equal(await popup.evaluate(() => window.opener), null);
        // 미리 채운 값이 하나도 없는 주소 그대로다.
        assert.deepEqual(opened, [form]);
        assert.equal(popup.url(), form);
      },
      // 답 조합 전체. 모두 맞는 곳과 하나만 빠진 곳이 섞이지 않고, 같은 답이면 목록 순서가 달라도 같은 카페가 나온다.
      async 'quick pick covers every answer'(tab) {
        await tab.goto(base);
        const cafes = placed;
        const reversed = [...cafes].reverse();
        const far = (c) => Math.hypot(c.lat - 37.5, c.lng - 127.03);
        const cities = [...new Set(cafes.map((c) => c.city))];
        const places = cities.flatMap((city) => [
          [city, 'all'],
          ...[...new Set(cafes.filter((c) => c.city === city).flatMap((c) => [c.area, c.district]))].map((area) => [city, area]),
        ]);
        // 구마다 센 카페를 더하면 도시 전체이고, 동네는 모두 구를 거쳐 닿는다. 두 구에 걸친 동네는 양쪽에 있고 고르면 한 번씩만 나온다.
        for (const city of cities) {
          const all = cafes.filter((c) => c.city === city);
          const list = placesIn(cafes, city);
          const inside = (key) => all.filter((c) => c.district === key).length;
          assert.equal(list.reduce((sum, p) => sum + inside(p.key), 0), all.length, city);
          assert.equal(list.reduce((sum, p) => sum + p.areas.reduce((n, a) => n + a.count, 0), 0), all.length, city);
          assert.deepEqual(new Set(list.flatMap((p) => p.areas.map((a) => a.key))), new Set(all.map((c) => c.area)), city);
          for (const p of list) assert.equal(p.areas.reduce((n, a) => n + a.count, 0), inside(p.key), p.key);
          console.log('districts:', city, list.map((p) => p.name + ' ' + inside(p.key)).join(', '));
        }
        const wide = placesIn(cafes, '부산').filter((p) => p.areas.some((a) => a.name === '송정·오시리아')).map((p) => p.name);
        if (cafes.some((c) => c.areaName === '송정·오시리아')) assert.deepEqual(wide, ['기장군', '해운대구']);
        // 새 자료에 구를 알 수 없는 카페가 있어도 동네로 바로 고를 수 있다.
        const lost = placesIn([...cafes, { ...cafes[0], id: 'x', district: undefined, area: cafes[0].city + '/새동네', areaName: '새동네' }], cafes[0].city);
        assert.deepEqual(lost.find((p) => p.name === '새동네').areas.map((a) => a.key), [cafes[0].city + '/새동네']);
        const seen = { exact: 0, partial: 0, none: [] };
        const shown = new Set();
        let fromFront = 0;
        for (const [city, area] of places)
          for (const coffee of [...COFFEES, ''])
            for (const extra of [...EXTRAS, '']) {
              const tags = [coffee, extra].filter(Boolean);
              const at = [city, area, ...tags].join(' ');
              const pick = pickCafes(cafes, { city, area, tags });
              assert.deepEqual(pick, pickCafes(reversed, { city, area, tags: [...tags].reverse() }), at);
              const exact = cafes.filter(
                (c) => c.city === city && (area === 'all' || [c.area, c.district].includes(area)) && tags.every((t) => c.capabilities.includes(t)),
              );
              assert.equal(pick.total, exact.length, at);
              // 위치가 있으면 같은 조건에서 가까운 곳부터. 고르지 않은 후보가 고른 곳보다 가까우면 안 된다.
              const near = pickCafes(cafes, { city, area, tags }, far);
              assert.equal(near.total, pick.total, at);
              const pool = exact.length
                ? exact
                : cafes.filter((c) => {
                    const lacking = tags.filter((t) => !c.capabilities.includes(t)).length;
                    const away = area !== 'all' && ![c.area, c.district].includes(area);
                    return c.city === city && lacking + away === 1 && lacking < tags.length;
                  });
              // 일부 일치는 거리보다 고른 동네가 먼저다.
              const away = (c) => Number(area !== 'all' && ![c.area, c.district].includes(area));
              const nearest = [...pool].sort((a, b) => away(a) - away(b) || far(a) - far(b)).slice(0, 5);
              assert.deepEqual(near.picks.map(far), nearest.map(far), at + ' near');
              assert.equal(new Set(pick.picks).size, pick.picks.length, at);
              if (exact.length) {
                seen.exact++;
                assert.equal(pick.picks.length, Math.min(5, exact.length), at);
                assert(pick.picks.every((c) => exact.includes(c)), at);
                assert.equal(pick.lacks.size, 0, at);
                pick.picks.forEach((c) => shown.add(c.id));
                if (exact.length > 5) fromFront += pick.picks.filter((c) => exact.indexOf(c) < 5).length === 5;
                continue;
              }
              if (!pick.picks.length) seen.none.push(at);
              else seen.partial++;
              for (const c of pick.picks) {
                const lacks = [...tags.filter((t) => !c.capabilities.includes(t)), ...(area === 'all' || [c.area, c.district].includes(area) ? [] : ['area'])];
                assert.deepEqual(lacks, [pick.lacks.get(c.id)], at + ' ' + c.name);
              }
            }
        console.log('quick pick:', places.length * (COFFEES.length + 1) * (EXTRAS.length + 1), 'answers,', seen.exact, 'exact,', seen.partial, 'partial,', seen.none.length, 'empty,', shown.size, 'cafes shown,', fromFront, 'equal to list front');
        assert.deepEqual(seen.none, []);
      },
      async 'quick pick asks, shows five and shares'(tab) {
        const option = (key) => tab.locator('#quick-options [data-key="' + key + '"]');
        const text = (id) => tab.locator('#quick-' + id).innerText();
        const ids = () => rows(tab).evaluateAll((list) => list.map((row) => row.dataset.id));
        const cards = () => tab.locator('.quick-cafe').evaluateAll((list) => list.map((card) => card.dataset.id));
        const isOpen = () => tab.locator('#quick').evaluate((d) => d.open);
        const filters = () => ['city', 'area', 'coffee', 'tab', 'q', 'pick'].map((k) => param(tab, k));
        await tab.goto('about:blank');
        await tab.goto(base);
        await rows(tab).first().waitFor();
        // 뒤로 가기, Esc, 닫기 버튼, 바깥 누르기는 창만 닫고 누른 버튼으로 돌아온다.
        for (const close of [
          () => tab.goBack(),
          () => tab.keyboard.press('Escape'),
          () => tab.click('#quick-close'),
          () => tab.mouse.click(5, 5),
        ]) {
          await tab.locator('#quick-open').press('Enter');
          assert.equal(await isOpen(), true);
          assert.equal(await tab.locator('#quick-open').textContent(), '빠른 추천 →');
          assert.equal(await focused(tab), 'quick-title');
          await close();
          await settle(tab);
          assert.deepEqual([await isOpen(), await focused(tab), tab.url()], [false, 'quick-open', base + '/']);
        }
        await tab.goForward();
        await settle(tab);
        assert.equal(await isOpen(), true);
        await tab.reload();
        await tab.waitForSelector('#quick[open]');

        // 답은 버튼뿐이고 카페 수를 적지 않는다. 화면 읽기 프로그램에는 이름과 설명을 나누어 준다. 도시를 고르기 전에는 동네가 없다.
        const cdp = await tab.context().newCDPSession(tab);
        const spoken = async () => {
          const { nodes } = await cdp.send('Accessibility.getFullAXTree');
          const names = nodes.filter((n) => n.role?.value === 'button').map((n) => [n.name.value, n.description?.value || '']);
          return names.filter(([name]) => !['이전 질문', '닫기'].includes(name));
        };
        const coffees = [
          ['필터커피', '물을 부어 천천히 내린 커피, 핸드드립 포함'],
          ['디카페인', '카페인을 줄인 커피'],
          ['콜드브루', '찬물로 오래 우린 커피'],
          ['플랫화이트', '에스프레소에 우유를 넣은 부드러운 커피'],
          ['상관없음', ''],
        ];
        const extras = [
          ['싱글오리진', '한 산지의 원두로 내린 커피가 있는 곳'],
          ['하우스블렌드', '여러 원두를 섞어 고유한 맛을 내는 곳'],
          ['스페셜티', '품질 평가가 높은 원두를 쓰는 곳'],
          ['로스터리', '원두를 직접 볶는 곳'],
          ['원두판매', '원두를 사 갈 수 있는 곳'],
          ['상관없음', ''],
        ];
        const onScreen = (answers) => answers.map(([name, note]) => (note ? name + '\n' + note : name));
        assert.deepEqual(
          [await text('step'), await text('title'), await text('hint'), await tab.locator('#quick-options button').allInnerTexts()],
          ['커피', '어떤 커피를 마시고 싶나요?', '', onScreen(coffees)],
        );
        assert.deepEqual(await spoken(), coffees);
        // 답의 이름은 필터에서 쓰는 이름과 같다.
        const chips = await tab.locator('#tag-row [data-key]').evaluateAll((all) => all.map((chip) => chip.textContent.replace(/[\d\s]+$/, '')));
        for (const [name] of [...coffees, ...extras]) assert(name === '상관없음' || chips.includes(name), name);
        // 섞은 원두를 찾는 사람도 볼 수 있게 두 이름을 나란히 둔다.
        assert.equal(chips.indexOf('하우스블렌드'), chips.indexOf('싱글오리진') + 1);
        assert.equal(await tab.locator('#quick-prev').isVisible(), false);
        await option('decaf').press('Enter');
        assert.deepEqual(
          [await text('step'), await text('title'), await focused(tab), await tab.locator('#quick-options button').allInnerTexts()],
          ['카페', '어떤 카페가 좋나요?', 'quick-title', onScreen(extras)],
        );
        assert.deepEqual(await spoken(), extras);
        await tab.click('#quick-prev');
        await settle(tab);
        assert.equal(await option('decaf').getAttribute('aria-pressed'), 'true');
        // 빠르게 두 번 눌러도 다음 질문까지 답하지 않는다.
        await option('decaf').dblclick();
        assert.equal(await text('step'), '카페');
        await option('roastery').press('Enter');
        assert.deepEqual(
          [await text('step'), await text('title'), await tab.locator('#quick-options [role=group]').count()],
          ['도시', '어느 도시로 갈까요?', 1],
        );
        await option('서울').press('Enter');
        assert.deepEqual([await text('step'), await text('title'), await focused(tab), await text('hint')], ['구', '어느 구로 갈까요?', 'quick-title', '서울 › 구를 골라 주세요']);
        assert.equal(await option('all').innerText(), '서울 전체');
        await option('all').press('Enter');

        // 결과는 같은 창 안에 나오고 뒤 화면은 그대로다.
        const matched = actual.filter((c) => c.city === 'seoul' && ['decaf', 'roastery'].every((t) => c.capabilities.includes(t)));
        assert.deepEqual([await isOpen(), await text('step'), await text('title'), await focused(tab)], [true, '결과', '추천 카페', 'quick-title']);
        assert.equal(await text('hint'), '서울 전체 · 디카페인 · 로스터리 · 조건에 모두 맞는 ' + matched.length + '곳 중 5곳');
        assert.deepEqual(filters(), [null, null, null, null, null, null]);
        assert.equal(await tab.locator('#pick').isVisible(), false);
        const five = await cards();
        assert.equal(new Set(five).size, 5);
        for (const [i, id] of five.entries()) {
          const cafe = matched.find((c) => c.id === id);
          const card = tab.locator('.quick-cafe').nth(i);
          assert.equal(await card.locator('b').innerText(), shortName(cafe.name));
          assert.equal(await card.locator('.quick-cafe-place').textContent(), cafe.area + ' · ' + shortAddress(cafe.address));
          assert.equal(await card.locator('.quick-cafe-fit').count(), 0);
        }

        // 카페를 눌러 상세를 보고 나오면 어떻게 닫아도, 새로고침한 뒤에도 같은 결과의 그 카페로 돌아온다.
        const leave = [() => tab.goBack(), () => tab.click('#d-close'), () => tab.keyboard.press('Escape'), async () => {
          await tab.reload();
          await tab.waitForSelector('#detail:not([hidden])');
          await tab.goBack();
        }];
        for (const [i, close] of leave.entries()) {
          await tab.locator('.quick-cafe').nth(i).press('Enter');
          assert.deepEqual([await isOpen(), await focused(tab), param(tab, 'cafe')], [false, 'd-name', five[i]]);
          await close();
          await tab.waitForSelector('#quick[open]');
          await settle(tab);
          assert.deepEqual([await cards(), await focused(tab), await tab.locator('#detail').isVisible(), param(tab, 'cafe')], [five, five[i], false, null]);
        }
        await tab.reload();
        await tab.waitForSelector('#quick[open]');
        assert.deepEqual(await cards(), five);
        // 상세까지 갔다 왔어도 창을 닫으면 처음 화면이고 방문 기록이 더 남지 않는다.
        await tab.click('#quick-close');
        await closed(tab);
        assert.deepEqual([await isOpen(), await focused(tab), filters()], [false, 'quick-open', ['서울', null, null, null, null, null]]);
        // 앞으로 가면 질문을 하나씩 지나 같은 결과로 간다.
        for (const step of ['커피', '카페', '도시', '구', '결과']) {
          await tab.goForward();
          await settle(tab);
          assert.deepEqual([await isOpen(), await text('step')], [true, step]);
        }
        assert.deepEqual(await cards(), five);

        // 이전 질문과 다시 고르기는 답을 남겨 둔다.
        await tab.click('#quick-prev');
        await settle(tab);
        assert.deepEqual([await text('step'), await option('all').getAttribute('aria-pressed')], ['구', 'true']);
        await option('all').click();
        await tab.click('#quick-again');
        await settle(tab);
        assert.deepEqual([await text('step'), await option('decaf').getAttribute('aria-pressed')], ['커피', 'true']);
        await option('decaf').click();
        await option('roastery').click();
        assert.equal(await option('서울').getAttribute('aria-pressed'), 'true');
        await option('서울').click();
        await option('all').click();

        // 지도에서 보기를 눌러야 조건이 들어가고, 지도와 목록은 창에서 본 그 카페다.
        await tab.click('#quick-map');
        await settle(tab);
        assert.deepEqual([await isOpen(), filters()], [false, ['서울', null, 'decaf,roastery', null, null, '1']]);
        assert.equal(await tab.evaluate(() => document.activeElement.className), 'dist-title');
        assert(Math.abs(await tab.evaluate(() => document.querySelector('#map').getBoundingClientRect().top)) < 20);
        assert.equal(await tab.locator('#pick-title').innerText(), '조건에 맞는 ' + matched.length + '곳 중 5곳');
        assert.match(await tab.locator('#pick-how').innerText(), /^순위가 아니에요\. 답에 맞는 카페 중에서 골랐어요\./);
        assert.deepEqual(await ids(), five);
        assert.equal(await tab.locator('.dist-cluster.is-pick').count(), 5);

        // 상세를 열고 닫아도, 새로고침해도, 주소를 받아 열어도 같은 5곳이다.
        const link = tab.url();
        await rows(tab).nth(2).click();
        await tab.goBack();
        await settle(tab);
        assert.deepEqual([await isOpen(), await ids(), tab.url()], [false, five, link]);
        await tab.goBack();
        assert.equal(tab.url(), 'about:blank');
        await tab.goto(link);
        await rows(tab).first().waitFor();
        assert.deepEqual([await ids(), tab.url()], [five, link]);

        // 다시 고르면 지금 답이 눌려 있다. 모두 보기와 필터는 보통 목록으로 돌아간다.
        await tab.click('#pick-again');
        assert.equal(await option('decaf').getAttribute('aria-pressed'), 'true');
        await tab.keyboard.press('Escape');
        await settle(tab);
        await tab.locator('#pick-all').press('Enter');
        assert.equal(await tab.locator('#pick').isVisible(), false);
        assert.equal(await focused(tab), 'result-count');
        assert.match(await tab.locator('#result-count').innerText(), new RegExp(' ' + matched.length + '곳$'));
        assert.equal(param(tab, 'pick'), null);
        await tab.goto(link);
        await tab.click('#tag-row [data-key=roastery]');
        assert.deepEqual([await tab.locator('#pick').isVisible(), param(tab, 'pick'), param(tab, 'coffee')], [false, null, 'decaf']);

        // 고른 동네는 마지막 질문에서 도시, 구, 동네가 차례로 눌려 있다. 상세가 열려 있어도 창이 하나만 남는다.
        // 도시를 바꿨다가 돌아와도 그대로고, 보던 검색어와 탭은 지도에서 보기를 눌러야 풀린다.
        const area = placed.find((c) => c.city === '서울' && placeKeys(c.area).length === 3).area;
        const path = placeKeys(area);
        await tab.goto(base + '/?' + new URLSearchParams({ city: '서울', area, tab: 'unvisited' }));
        await rows(tab).first().click();
        await startQuick(tab);
        await settle(tab);
        assert.deepEqual([await tab.locator('#detail').isVisible(), param(tab, 'cafe')], [false, null]);
        await option('').click();
        await option('').click();
        for (const key of path) {
          assert.deepEqual(await tab.locator('#quick-options [aria-pressed=true]').evaluateAll((all) => all.map((b) => b.dataset.key)), [key]);
          await option(key).click();
        }
        assert.deepEqual([param(tab, 'tab'), param(tab, 'pick')], ['unvisited', null]);
        const inArea = await cards();
        await tab.click('#quick-map');
        await settle(tab);
        assert.deepEqual([param(tab, 'area'), param(tab, 'tab'), param(tab, 'pick'), await ids()], [area, null, '1', inArea]);

        await tab.goto(base);
        await rows(tab).first().waitFor();
        await startQuick(tab);
        for (const key of ['', '', '부산', 'all']) await option(key).click();
        assert.equal(await text('hint'), '부산 전체 · 조건에 모두 맞는 ' + placed.filter((c) => c.city === '부산').length + '곳 중 5곳');
        assert.deepEqual([(await cards()).length, await tab.locator('.quick-cafe-fit').count()], [5, 0]);
        const motion = () => tab.locator('#quick').evaluate((d) => getComputedStyle(d).animationName);
        assert.equal(await motion(), 'sheet-in');
        await tab.emulateMedia({ reducedMotion: 'reduce' });
        assert.equal(await motion(), 'none');
      },
      async 'quick pick finds flat whites'(tab) {
        const option = (key) => tab.locator('#quick-options [data-key="' + key + '"]');
        const cards = () => tab.locator('.quick-cafe').evaluateAll((list) => list.map((card) => card.dataset.id));
        const has = (c, ...tags) => tags.every((t) => c.capabilities.includes(t));
        // 필터에서 고른 플랫화이트는 질문에서도 눌려 있다.
        await tab.goto(base + '/?coffee=flat_white');
        await rows(tab).first().waitFor();
        await startQuick(tab);
        assert.equal(await option('flat_white').getAttribute('aria-pressed'), 'true');
        for (const key of ['flat_white', 'roastery', '서울', 'all']) await option(key).click();
        const matched = placed.filter((c) => c.city === '서울' && has(c, 'flat_white', 'roastery'));
        const five = await cards();
        assert.equal(five.length, 5);
        assert(five.every((id) => matched.some((c) => c.id === id)));
        assert.equal(await tab.locator('#quick-hint').innerText(), '서울 전체 · 플랫화이트 · 로스터리 · 조건에 모두 맞는 ' + matched.length + '곳 중 5곳');
        assert.equal(await tab.locator('.quick-cafe-fit').count(), 0);
        await tab.goBack();
        await settle(tab);
        assert.equal(await tab.locator('#quick-step').innerText(), '구');
        await tab.goForward();
        await settle(tab);
        assert.deepEqual(await cards(), five);
        await tab.reload();
        await tab.waitForSelector('#quick[open]');
        assert.deepEqual(await cards(), five);
        await tab.click('#quick-map');
        await settle(tab);
        assert.deepEqual([param(tab, 'coffee'), param(tab, 'pick')], ['flat_white,roastery', '1']);
        assert.equal(await tab.locator('#tag-row [data-key=flat_white]').getAttribute('aria-pressed'), 'true');
        assert.deepEqual(await rows(tab).evaluateAll((list) => list.map((row) => row.dataset.id)), five);
      },
      // 단계가 바뀌어도 창과 제목, 버튼이 같은 자리에 있어야 다음 답을 고르기 쉽다.
      async 'quick pick keeps its size'(tab) {
        for (const [width, height] of [[390, 844], [320, 568], [667, 375], [768, 1024], [1440, 900]]) {
          const at = width + 'x' + height;
          await tab.setViewportSize({ width, height });
          await tab.emulateMedia({ reducedMotion: 'reduce' });
          await tab.goto('about:blank');
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await startQuick(tab);
          const places = () =>
            tab.evaluate(() => {
              const box = (id) => {
                const { x, y, width, height } = document.getElementById(id).getBoundingClientRect();
                return [x, y, width, height].map(Math.round).join(' ');
              };
              const title = box('quick-title').split(' ', 2).join(' ');
              return { window: box('quick'), title, close: box('quick-close'), prev: box('quick-prev') };
            });
          const { prev: hidden, ...first } = await places();
          assert.equal(hidden, '0 0 0 0');
          let prev;
          for (const key of ['decaf', 'roastery', ...placeKeys('서울/망원')]) {
            await tab.click('#quick-options [data-key="' + key + '"]');
            const now = await places();
            prev ??= now.prev;
            assert.deepEqual(now, { ...first, prev }, at + ' ' + key);
          }
          await tab.waitForSelector('.quick:not(.is-turning)');
          // 결과의 아래 버튼은 늘 보이고, 끝까지 내리면 마지막 카페가 그 위로 다 올라온다.
          const { actions, last } = await tab.evaluate(() => {
            const quick = document.getElementById('quick');
            const box = (e) => e.getBoundingClientRect();
            const actions = [...quick.querySelectorAll('.quick-actions button')].map((e) => {
              const { x, y, width, height } = box(e);
              return e.contains(document.elementFromPoint(x + width / 2, y + 2)) && e.contains(document.elementFromPoint(x + width / 2, y + height - 2));
            });
            quick.scrollTop = quick.scrollHeight;
            return { actions, last: box(quick.querySelector('li:last-child')).bottom < box(quick.querySelector('.quick-actions')).top + 1 };
          });
          assert.deepEqual([actions, last], [[true, true], true], at);
        }
      },
      async 'quick pick follows the nearby switch'(tab) {
        const here = { latitude: 37.4979, longitude: 127.0276 };
        const sent = [];
        await tab.context().grantPermissions(['geolocation'], { origin: base });
        await tab.context().setGeolocation(here);
        tab.on('request', (r) => sent.push(r.url() + (r.postData() || '')));
        const rad = Math.PI / 180;
        const far = (c) => {
          const s =
            Math.sin(((c.lat - here.latitude) * rad) / 2) ** 2 +
            Math.cos(c.lat * rad) * Math.cos(here.latitude * rad) * Math.sin(((c.lng - here.longitude) * rad) / 2) ** 2;
          return Math.asin(Math.sqrt(s));
        };
        const ids = () => rows(tab).evaluateAll((list) => list.map((row) => row.dataset.id));
        const how = () => tab.locator('#pick-how').innerText();
        const nearest = (list) => [...list].sort((a, b) => far(a) - far(b)).slice(0, 5).map((c) => c.id);
        const matched = placed.filter((c) => c.city === '서울' && c.capabilities.includes('decaf'));

        // 켠 채 답하면 가까운 5곳, 끄면 원래 5곳, 다시 켜면 가까운 5곳.
        await tab.goto(base);
        await rows(tab).first().waitFor();
        await tab.click('#near-btn');
        await tab.waitForSelector('#near-btn[aria-pressed=true]');
        await startQuick(tab);
        await tab.click('#quick-options [data-key=decaf]');
        await tab.click('#quick-options [data-key=""]');
        await tab.click('#quick-options [data-key=서울]');
        await tab.click('#quick-options [data-key=all]');
        assert.match(await tab.locator('#quick-hint').innerText(), / · 가까운 순$/);
        const cards = () => tab.locator('.quick-cafe').evaluateAll((list) => list.map((card) => card.dataset.id));
        assert.deepEqual(await cards(), nearest(matched));
        const inState = await tab.evaluate(() => JSON.stringify(history.state));
        assert.doesNotMatch(inState, /37\.4979|127\.0276/);
        await tab.click('#quick-map');
        await settle(tab);
        assert.deepEqual(await ids(), nearest(matched));
        assert.match(await how(), /가까운 곳부터/);
        const link = tab.url();
        await tab.click('#near-btn');
        const plain = await ids();
        assert.notDeepEqual(plain, nearest(matched));
        assert.doesNotMatch(await how(), /가까운/);
        await pause(tab);
        await tab.click('#near-btn');
        await tab.waitForSelector('#near-btn[aria-pressed=true]');
        assert.deepEqual(await ids(), nearest(matched));

        // 위치는 주소, 저장소, 요청에 남지 않고, 주소를 연 사람은 위치 없이 고른 5곳을 본다.
        assert.equal(tab.url(), link);
        const kept = await tab.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state, document.cookie]));
        assert.doesNotMatch([kept, link, ...sent].join(' '), /37\.4979|127\.0276/);
        await tab.goto(link);
        await rows(tab).first().waitFor();
        assert.deepEqual(await ids(), plain);

        // 모두 맞는 곳이 없으면 고른 동네의 하나만 빠진 카페를 먼저, 모자라면 다른 동네를 가까운 곳부터.
        // 고른 동네에 하나만 빠진 카페가 있고, 다른 동네에 그보다 가까운 카페가 있는 답.
        let query;
        const lackIn = (tags, c) => tags.filter((t) => !c.capabilities.includes(t)).length;
        const seoul = placed.filter((c) => c.city === '서울');
        for (const area of new Set(seoul.map((c) => c.area)))
          for (const coffee of COFFEES)
            for (const extra of EXTRAS) {
              const tags = [coffee, extra];
              const { total, picks } = pickCafes(placed, { city: '서울', area, tags });
              const inside = seoul.filter((c) => c.area === area && lackIn(tags, c) === 1);
              if (total || inside.length < 2 || picks.every((c) => c.area === area)) continue;
              const closer = seoul.some((c) => c.area !== area && !lackIn(tags, c) && inside.every((i) => far(c) < far(i)));
              if (closer) query ??= { city: '서울', area, coffee: tags.join(',') };
            }
        assert(query);
        await tab.goto(base + '/?' + new URLSearchParams({ ...query, pick: 1 }));
        await rows(tab).first().waitFor();
        await tab.click('#near-btn');
        await tab.waitForSelector('#near-btn[aria-pressed=true]');
        const tags = query.coffee.split(',');
        const almost = placed.filter((c) => {
          const lacking = tags.filter((t) => !c.capabilities.includes(t)).length;
          return c.city === '서울' && lacking + (c.area !== query.area) === 1;
        });
        const inside = almost.filter((c) => c.area === query.area);
        const expected = [...nearest(inside), ...nearest(almost.filter((c) => c.area !== query.area))].slice(0, 5);
        assert.deepEqual(await ids(), expected);
        assert.notDeepEqual(expected, nearest(almost));
        assert.equal(await tab.locator('.row-fit').count(), 5);
        assert.match(await how(), /하나만 빠진 카페 5곳을 고른 동네부터, 그 안에서는 지금 위치에서 가까운 순서로/);
      },
      async 'quick pick zooms to nearby cafes'(tab) {
        await tab.context().grantPermissions(['geolocation'], { origin: base });
        const cam = () => tab.locator('#dist-svg').getAttribute('viewBox');
        const near = async (on) => {
          await tab.click('#near-btn');
          await tab.waitForSelector('#near-btn[aria-pressed=' + on + ']');
          await settle(tab);
          await pause(tab);
        };
        const city = '/?' + new URLSearchParams({ city: '서울', coffee: 'decaf' });
        for (const width of [390, 1440]) {
          await tab.setViewportSize({ width, height: 860 });
          // 잠실, 강남역, 연남동, 노원, 과천(서울 밖).
          for (const [latitude, longitude] of [[37.5133, 127.1001], [37.4979, 127.0276], [37.5627, 126.9236], [37.6542, 127.0568], [37.4292, 126.9877]]) {
            const at = [width, latitude, longitude].join(' ');
            await tab.context().setGeolocation({ latitude, longitude });
            await tab.goto(base + city);
            await rows(tab).first().waitFor();
            const usual = await cam();
            // 질문 결과가 아니면 가까운 순을 켜도 지도가 그대로다.
            await near(true);
            assert.equal(await cam(), usual, at);
            await startQuick(tab);
            await tab.click('#quick-options [data-key=decaf]');
            await tab.click('#quick-options [data-key=""]');
            await tab.click('#quick-options [data-key=서울]');
            await tab.click('#quick-options [data-key=all]');
            await tab.click('#quick-map');
            await settle(tab);
            const fitted = await cam();
            assert.notEqual(fitted, usual, at);
            const seen = await tab.evaluate(() => {
              const middle = (e) => {
                const b = e.getBoundingClientRect();
                return [b.left + b.width / 2, b.top + b.height / 2];
              };
              const frame = document.querySelector('#dist-svg').getBoundingClientRect();
              const inFrame = ([x, y]) => x > frame.left && x < frame.right && y > frame.top && y < frame.bottom;
              const numbers = [...document.querySelectorAll('.dist-cluster-bg')].map(middle);
              const me = document.querySelector('.user-loc-dot');
              const covers = [...document.querySelectorAll('#map-back, .map-ctrl button, .map-ctrl-top button')]
                .filter((e) => e.getClientRects().length)
                .map((e) => e.getBoundingClientRect());
              const under = ([x, y]) => covers.some((b) => x > b.left && x < b.right && y > b.top && y < b.bottom);
              return {
                pins: document.querySelectorAll('.dist-cluster.is-pick').length,
                inside: numbers.every(inFrame),
                covered: numbers.filter(under).length,
                me: inFrame(middle(me)) && !under(middle(me)),
                gap: Math.min(...numbers.map(([x, y]) => Math.hypot(x - middle(me)[0], y - middle(me)[1]))),
              };
            });
            console.log('nearby map', at, JSON.stringify(seen));
            assert.deepEqual([seen.pins, seen.inside, seen.covered], [5, true, 0], at);
            if (latitude === 37.5133) assert(seen.me, at);
            // 끄면 위치 없이 고른 5곳, 다시 켜면 가까운 5곳, 모두 보기로 나가면 원래 범위.
            await near(false);
            assert(![usual, fitted].includes(await cam()), at);
            await near(true);
            assert.equal(await cam(), fitted, at);
            await tab.click('#pick-all');
            await settle(tab);
            assert.equal(await cam(), usual, at);
          }
          // 직접 움직인 지도는 끄거나 나가도 그대로다.
          await tab.goto(base + city + '&pick=1');
          await rows(tab).first().waitFor();
          await near(true);
          await tab.click('#map-zoom-in');
          const moved = await cam();
          await near(false);
          assert.equal(await cam(), moved);
          await near(true);
          assert.equal(await cam(), moved);
          await tab.click('#pick-all');
          await settle(tab);
          assert.equal(await cam(), moved);
        }
      },
      // 도시, 구, 동네를 한 단계씩 고르고, 이전 버튼과 뒤로 가기로 한 단계씩 돌아온다.
      async 'quick pick narrows a place step by step'(tab) {
        const { district } = placed.find((c) => c.area === '서울/망원');
        const name = district.split('/')[1];
        const option = (key) => tab.locator('#quick-options [data-key="' + key + '"]');
        const look = async () => [await tab.locator('#quick-step').innerText(), await tab.locator('#quick-hint').innerText()];
        const on = () => tab.locator('#quick-options [aria-pressed=true]').evaluateAll((all) => all.map((b) => b.dataset.key));
        const city = ['도시', '도시, 구, 동네 순서로 좁혀 가요'];
        const gu = ['구', '서울 › 구를 골라 주세요'];
        const dong = ['동네', '서울 › ' + name + ' › 동네를 골라 주세요'];
        await tab.goto('about:blank');
        await tab.goto(base);
        await rows(tab).first().waitFor();
        await startQuick(tab);
        await option('decaf').click();
        await option('roastery').click();
        assert.deepEqual(await look(), city);
        await option('서울').click();
        assert.deepEqual(await look(), gu);
        // 구마다 그 구의 동네를 카페가 많은 순서로 적는다. 화면 읽기 프로그램에는 이름과 나누어 준다.
        const inside = placed.filter((c) => c.district === district);
        const size = (area) => inside.filter((c) => c.areaName === area).length;
        const names = [...new Set(inside.map((c) => c.areaName))].sort((a, b) => size(b) - size(a) || a.localeCompare(b, 'ko'));
        assert.equal(await option(district).innerText(), name + '\n' + names.join(' · '));
        assert.equal(await option(district).getAttribute('aria-label'), name);
        await option(district).click();
        assert.deepEqual([...(await look()), await tab.locator('#quick-title').innerText()], [...dong, '어느 동네로 갈까요?']);
        assert.deepEqual(await tab.locator('#quick-options button').allInnerTexts(), [name + ' 전체', ...names]);
        await option('서울/망원').click();
        assert.equal((await look())[0], '결과');
        const back = [() => tab.goBack(), () => tab.click('#quick-prev')];
        for (const step of back) {
          for (const [place, key] of [[dong, '서울/망원'], [gu, district], [city, '서울']]) {
            await step();
            await settle(tab);
            assert.deepEqual([await look(), await on()], [place, [key]]);
          }
          await step();
          await settle(tab);
          assert.deepEqual([(await look())[0], await on()], ['카페', ['roastery']]);
          for (const key of ['roastery', '서울', district, '서울/망원']) await option(key).click();
        }
        // 가운데 단계에서 새로고침해도 그 단계이고, 앞으로 가면 이미 고른 결과다.
        const cards = () => tab.locator('.quick-cafe').evaluateAll((list) => list.map((card) => card.dataset.id));
        const five = await cards();
        await tab.goBack();
        await settle(tab);
        await tab.reload();
        await tab.waitForSelector('#quick[open]');
        assert.deepEqual(await look(), dong);
        await tab.goForward();
        await settle(tab);
        assert.deepEqual(await cards(), five);
        // 어느 단계에서 닫아도 창을 열기 전으로 한 번에 간다.
        await tab.goBack();
        await settle(tab);
        await tab.click('#quick-close');
        await settle(tab);
        assert.deepEqual([await tab.locator('#quick').isVisible(), tab.url()], [false, base + '/']);
        await tab.goBack();
        assert.equal(tab.url(), 'about:blank');

        // 두 구에 걸친 동네는 다른 구의 카페도 나온다고 알린다.
        if (placed.some((c) => c.area === '부산/송정·오시리아')) {
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await startQuick(tab);
          for (const key of ['', '', '부산']) await option(key).click();
          assert.equal(await tab.locator('#quick-title').innerText(), '어느 구·군으로 갈까요?');
          await option('부산/해운대구').click();
          assert.equal(await option('부산/송정·오시리아').innerText(), '송정·오시리아\n기장군 카페도 함께 나와요');
        }
      },
      // 도시와 동네를 한 화면에서 고르던 때의 방문 기록과 주소로 들어와도 이어서 쓸 수 있다.
      async 'quick pick resumes the older history'(tab) {
        const look = async () => [await tab.locator('#quick-step').innerText(), await tab.locator('#quick-hint').innerText()];
        const resume = async (mode, kept) => {
          await tab.goto('about:blank');
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await tab.evaluate(([mode, kept]) => history.pushState({ ...history.state, brewmapOverlay: mode, brewmapQuick: { mode, ...kept } }, ''), [mode, kept]);
          await tab.reload();
          await tab.waitForSelector('#quick[open]');
        };
        const prev = async () => {
          await tab.click('#quick-prev');
          await settle(tab);
          return (await look()).join(' ');
        };
        const close = async () => {
          await tab.click('#quick-close');
          await settle(tab);
          assert.equal(await tab.locator('#quick').isVisible(), false);
          await tab.goBack();
          assert.equal(tab.url(), 'about:blank');
        };
        const asked = { step: 2, coffee: 'decaf', extra: '', city: '서울', area: null, first: null };
        await resume('quick', asked);
        assert.deepEqual(await look(), ['구', '서울 › 구를 골라 주세요']);
        assert.match(await prev(), /^도시 도시/);
        assert.match(await prev(), /^카페/);
        assert.match(await prev(), /^커피/);
        await close();
        await resume('quick', { ...asked, step: 3, area: '서울/망원', first: '서울/망원' });
        assert.match((await look()).join(' '), /^결과 서울 · 망원 · 디카페인/);
        assert.match(await prev(), /^도시 도시/);
        for (const key of placeKeys('서울/망원')) {
          assert.equal(await tab.locator('#quick-options [data-key="' + key + '"]').getAttribute('aria-pressed'), 'true', key);
          await tab.click('#quick-options [data-key="' + key + '"]');
        }
        await tab.click('#quick-again');
        await settle(tab);
        assert.match((await look()).join(' '), /^커피/);
        await close();
        await resume('area', { ...asked, coffee: null, extra: null });
        assert.equal((await look())[0], '지역 고르기 2 / 3');
        assert.match(await prev(), /조건은 그대로/);
        assert.equal(await tab.locator('#quick-prev').isVisible(), false);
        await close();
        // 없어진 동네가 적힌 기록은 처음 질문부터 다시 연다.
        await resume('quick', { ...asked, step: 3, area: '서울/없는동네' });
        assert.match((await look()).join(' '), /^커피/);
        await close();
      },
      // 추천한 카페는 숫자로 묶이지 않고, 고른 곳이 보이는 지도 안에 한 곳씩 떨어져 있다.
      async 'quick pick map follows the chosen place'(tab) {
        const area = '서울/망원';
        const { district } = placed.find((c) => c.area === area);
        const wide = '부산/송정·오시리아';
        const paths = [['서울', 'all'], ['부산', 'all'], ['서울', district, district], placeKeys(area)];
        // 두 구에 걸친 동네는 어느 구로 들어가도 같은 결과다.
        if (placed.some((c) => c.area === wide)) paths.push(['부산', '부산/해운대구', wide], ['부산', '부산/기장군', wide]);
        const cam = () => tab.locator('#dist-svg').getAttribute('viewBox');
        const zoom = async () => 320 / Number((await cam()).split(' ')[2]);
        const shared = [];
        for (const [width, height] of [[390, 844], [667, 375], [1440, 900]]) {
          await tab.setViewportSize({ width, height });
          for (const path of paths) {
            const at = [width, ...path].join(' ');
            const place = path.at(-1);
            await tab.goto(base);
            await rows(tab).first().waitFor();
            await startQuick(tab);
            for (const key of ['decaf', '', ...path]) await tab.click('#quick-options [data-key="' + key + '"]');
            const ids = await tab.locator('.quick-cafe').evaluateAll((all) => all.map((card) => card.dataset.id));
            assert.equal(new Set(ids).size, ids.length, at);
            if (place === wide) shared.push(ids.join());
            await tab.click('#quick-map');
            await settle(tab);
            assert.deepEqual([param(tab, 'city'), param(tab, 'area'), param(tab, 'pick')], [path[0], place === 'all' ? null : place, '1'], at);
            const seen = await tab.evaluate(() => {
              const box = (e) => e.getBoundingClientRect();
              const frame = box(document.querySelector('#dist-svg'));
              const pins = [...document.querySelectorAll('.dist-cluster.is-pick')].map((g) => ({ id: g.dataset.key, b: box(g.querySelector('.dist-cluster-bg')) }));
              const covers = [...document.querySelectorAll('#map-back, .map-ctrl button, .map-ctrl-top button, #map-zoom-badge, #map-credit, #geo-credit')]
                .filter((e) => e.getClientRects().length)
                .map(box);
              const mid = (b) => [b.x + b.width / 2, b.y + b.height / 2];
              return {
                ids: pins.map((p) => p.id).sort(),
                numbers: document.querySelectorAll('.dist-cluster-text').length,
                outside: pins.filter(({ b }) => b.left < frame.left || b.right > frame.right || b.top < frame.top || b.bottom > frame.bottom).length,
                covered: pins.filter(({ b }) => covers.some((c) => mid(b)[0] > c.left && mid(b)[0] < c.right && mid(b)[1] > c.top && mid(b)[1] < c.bottom)).length,
                touching: pins.some((p, i) => pins.slice(i + 1).some((o) => Math.hypot(mid(p.b)[0] - mid(o.b)[0], mid(p.b)[1] - mid(o.b)[1]) < p.b.width)),
              };
            });
            assert.deepEqual(seen, { ids: [...ids].sort(), numbers: 0, outside: 0, covered: 0, touching: false }, at);
            const level = await tab.locator('#dist-map-wrap').getAttribute('data-level');
            const picked = await zoom();
            if (place === 'all') assert.deepEqual([level, picked <= 1.21], ['city', true], at);
            else assert.equal(level, 'street', at);
            // 모두 보기로 나가면 고른 곳에 맞춘 보통 지도다. 추천 지도는 거기서 크게 더 확대되지 않는다.
            if (await tab.locator('#pick-all').isVisible()) {
              await tab.click('#pick-all');
              await settle(tab);
              assert.equal(await tab.locator('.is-pick').count(), 0, at);
              assert(picked <= (await zoom()) * 2, at);
            }
            // 구 전체를 고르면 지역 줄에 그 구가 켜져 있고, 다시 누르면 풀린다.
            if (place === district) {
              const chip = tab.locator('#area-row [data-key="' + district + '"]');
              const inside = placed.filter((c) => c.district === district && c.capabilities.includes('decaf')).length;
              assert.deepEqual([await chip.getAttribute('aria-pressed'), await tab.locator('#result-count').innerText()], ['true', '카페 ' + inside + '곳']);
              await chip.click();
              assert.deepEqual([param(tab, 'area'), await chip.getAttribute('aria-pressed')], [null, 'false']);
            }
          }
        }
        assert.equal(new Set(shared).size, shared.length ? 1 : 0);
        // 지도 아래 안내는 눌러야 할 것을 말한다. 모두 보기로 나가면 동네 지도는 숫자와 점을, 점이 없는 도시 지도는 숫자만 말한다.
        const caption = () => tab.locator('#map-caption').innerText();
        for (const [place, usual] of [
          ['서울/마포구', '숫자를 누르면 확대되고, 점을 누르면 카페 정보가 나와요.'],
          [null, '구나 숫자를 눌러 확대해 보세요.'],
        ]) {
          await tab.goto(base + '/?' + new URLSearchParams({ city: '서울', ...(place && { area: place }), coffee: 'decaf', pick: 1 }));
          await rows(tab).first().waitFor();
          assert.equal(await caption(), '컵을 누르면 카페 정보가 나와요.');
          await tab.click('#pick-all');
          assert.equal(await caption(), usual);
        }
        // 벌려 놓은 표시도 지도 버튼에 조금도 가리지 않는다.
        for (const width of [320, 390]) {
          await tab.setViewportSize({ width, height: 844 });
          for (const query of [{ city: '부산', area: '부산/부산진구' }, { city: '부산', area: '부산/금정구' }, { city: '서울', coffee: 'flat_white' }]) {
            await tab.goto(base + '/?' + new URLSearchParams({ ...query, pick: 1 }));
            await rows(tab).first().waitFor();
            const covered = await tab.evaluate(() => {
              const box = (e) => e.getBoundingClientRect();
              const covers = [...document.querySelectorAll('#map-back, .map-ctrl button, .map-ctrl-top button, #map-zoom-badge, #map-credit, #geo-credit')].filter((e) => e.getClientRects().length).map(box);
              return [...document.querySelectorAll('.is-pick .dist-cluster-bg')].filter((e) => {
                const { x, y, width } = box(e);
                const [cx, cy] = [x + width / 2, y + width / 2];
                return covers.some((c) => Math.hypot(Math.max(c.left - cx, 0, cx - c.right), Math.max(c.top - cy, 0, cy - c.bottom)) < width / 2 - 0.5);
              }).length;
            });
            assert.equal(covered, 0, width + ' ' + JSON.stringify(query));
          }
        }
        await tab.setViewportSize({ width: 1440, height: 900 });
        // 표시를 누르면 이름표와 미리보기가 나온다. 「원위치」는 추천에 맞춘 처음 지도로만 돌아가고 지역과 추천은 그대로다.
        // 「← 서울」은 도시 전체, 「전국」은 처음 지도로 돌아간다.
        await tab.goto(base + '/?' + new URLSearchParams({ city: '서울', area: district, coffee: 'decaf', pick: 1 }));
        await rows(tab).first().waitFor();
        const home = await cam();
        assert.equal(await tab.locator('#map-zoom-reset').isVisible(), false);
        await tab.locator('.is-pick').first().dispatchEvent('click');
        assert.equal(await tab.locator('.map-name').count(), 1);
        await tab.click('#map-zoom-in');
        await tab.click('#map-zoom-reset');
        await settle(tab);
        assert.deepEqual([await cam(), param(tab, 'area'), param(tab, 'pick')], [home, district, '1']);
        assert.equal(await tab.locator('#map-zoom-reset').isVisible(), false);
        await tab.click('#map-back');
        assert.deepEqual([await zoom(), param(tab, 'area')], [1, null]);
        await tab.click('#map-back');
        assert.deepEqual([param(tab, 'city'), await tab.locator('#dist-map-wrap').getAttribute('data-level')], [null, 'country']);
        // 도시 지도에서도 추천한 카페를 누르면 이름표가 나온다.
        await tab.goto(base + '/?' + new URLSearchParams({ city: '서울', coffee: 'decaf', pick: 1 }));
        await rows(tab).first().waitFor();
        const cityHome = await cam();
        await tab.locator('.is-pick').first().dispatchEvent('click');
        assert.equal(await tab.locator('.map-name').count(), 1);
        await tab.click('#map-zoom-in');
        await tab.click('#map-zoom-reset');
        assert.equal(await cam(), cityHome);
      },
      // 결과만 보고 닫으면, 아무 조건도 없던 화면은 고른 도시로 가고 조건을 걸어 둔 화면은 그대로다. 지도와 목록은 늘 같은 곳이다.
      async 'closing the result keeps list and map together'(tab) {
        const { district } = placed.find((c) => c.area === '서울/망원');
        const look = async () => ({
          filters: ['city', 'area', 'coffee', 'q', 'tab', 'pick'].map((k) => param(tab, k)),
          list: await rows(tab).evaluateAll((l) => l.map((e) => e.dataset.id)),
          map: await tab.locator('#dist-svg').getAttribute('viewBox'),
          level: await tab.locator('#dist-map-wrap').getAttribute('data-level'),
          title: await tab.locator('.dist-title').innerText(),
        });
        const at = async (query) => {
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await tab.waitForSelector('#shell:not([inert])');
          return look();
        };
        const see = async (path, close = () => tab.click('#quick-close')) => {
          await startQuick(tab);
          for (const key of ['decaf', '', ...path]) await tab.click('#quick-options [data-key="' + key + '"]');
          await close();
          await closed(tab);
          return look();
        };
        for (const close of [() => tab.click('#quick-close'), () => tab.keyboard.press('Escape'), () => tab.mouse.click(5, 400)])
          for (const [city, ...rest] of [['서울', district, district], placeKeys('서울/망원'), ['부산', 'all']]) {
            await at({});
            const after = await see([city, ...rest], close);
            // 도시 버튼을 누른 것과 같은 화면이다.
            assert.deepEqual(after, await at({ city }), city + rest);
            assert.equal(after.level, 'city');
          }
        for (const query of [
          { city: '부산', area: '부산/센텀시티' },
          { city: '서울', area: '서울/역삼' },
          { city: '서울', area: '서울/역삼', coffee: 'roastery', pick: '1' },
          { city: '부산' },
          { coffee: 'cold_brew' },
          { q: '해운대구' },
          { tab: 'saved' },
        ])
          for (const path of [['서울', district, district], ['부산', 'all']]) {
            const before = await at(query);
            assert.deepEqual(await see(path), before, JSON.stringify([query, path]));
          }
        // 결과까지 가지 않고 닫으면 아무것도 바뀌지 않는다.
        const home = await at({});
        await startQuick(tab);
        for (const key of ['decaf', '', '서울']) await tab.click('#quick-options [data-key="' + key + '"]');
        await tab.click('#quick-close');
        await closed(tab);
        assert.deepEqual(await look(), home);
      },
      // 추천 결과에서 연 상세를 둔 채 다시 추천을 받아도, 끝내면 한 번에 끝나고 앞 추천이 나오지 않는다.
      async 'a new quick pick replaces the one under the detail'(tab) {
        const isOpen = () => tab.locator('#quick').isVisible();
        const step = () => tab.locator('#quick-step').innerText();
        const pick = async (...keys) => {
          for (const key of keys) await tab.click('#quick-options [data-key="' + key + '"]');
        };
        const openCafe = async () => {
          await tab.goto('about:blank');
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await startQuick(tab);
          await pick('decaf', '', ...placeKeys('서울/망원'));
          await tab.locator('.quick-cafe').first().click();
          await tab.waitForSelector('#detail:not([hidden])');
        };
        const again = async () => {
          await openCafe();
          await tab.click('#quick-open');
          await settle(tab);
          assert.deepEqual([await isOpen(), await step(), await tab.locator('#detail').isVisible(), param(tab, 'cafe')], [true, '커피', false, null]);
        };
        for (const [width, height] of [[1440, 900], [1024, 768]]) {
          await tab.setViewportSize({ width, height });
          const leave = {
            close: () => tab.click('#quick-close'),
            back: () => tab.goBack(),
            'reload and close': async () => {
              await tab.reload();
              await tab.waitForSelector('#quick[open]');
              await tab.click('#quick-close');
            },
            'answer and close': async () => {
              await pick('cold_brew', '', '부산');
              await tab.click('#quick-close');
            },
          };
          for (const [name, close] of Object.entries(leave)) {
            await again();
            await close();
            await closed(tab);
            assert.deepEqual([await isOpen(), await tab.locator('#detail').isVisible(), tab.url()], [false, false, base + '/'], width + ' ' + name);
            await tab.goBack();
            assert.equal(tab.url(), 'about:blank', width + ' ' + name);
          }
          await again();
          await pick('cold_brew', '', '부산', 'all');
          await tab.click('#quick-map');
          await closed(tab);
          assert.deepEqual([await isOpen(), param(tab, 'city'), param(tab, 'coffee'), param(tab, 'pick')], [false, '부산', 'cold_brew', '1']);
          await tab.goBack();
          assert.equal(tab.url(), 'about:blank');
        }
        // 상세를 둔 채 지도를 크게 봤다 접어도 상세를 닫으면 결과로 돌아온다.
        await openCafe();
        await tab.click('#map-expand-btn');
        await tab.click('#map-expand-btn');
        await settle(tab);
        assert.equal(await tab.locator('#detail').isVisible(), true);
        await tab.click('#d-close');
        await settle(tab);
        assert.deepEqual([await isOpen(), await step()], [true, '결과']);
        await tab.click('#quick-close');
        await closed(tab);
        await tab.goBack();
        assert.equal(tab.url(), 'about:blank');
      },
      // 결과에서 연 상세를 둔 채 뒤 화면을 쓰기 시작했으면, 창을 닫아도 옛 결과가 덮지 않는다.
      async 'old results never cover a page in use'(tab) {
        await tab.setViewportSize({ width: 1440, height: 900 });
        const look = async () => [await tab.locator('#quick').isVisible(), await tab.locator('#detail').isVisible(), await tab.locator('.is-expanded').count(), param(tab, 'coffee')];
        const close = async () => {
          await tab.click('#d-close');
          await settle(tab);
        };
        const reload = async () => {
          await tab.reload();
          await tab.waitForSelector('#shell:not([inert])');
          await settle(tab);
        };
        // 큰 지도에서 한 곳짜리 표시를 골라 상세를 연다.
        const openOnMap = async () => {
          await tab.click('#map-expand-btn');
          const number = tab.locator('.dist-cluster[tabindex="0"]').first();
          for (let i = 0; i < 12 && (await tab.locator('#dist-preview').isHidden()); i++) {
            const single = tab.locator('[aria-label$="미리보기"][tabindex="0"]').first();
            await ((await single.count()) ? single : number).dispatchEvent('click');
            await settle(tab);
          }
          await tab.click('#dp-open');
          await settle(tab);
        };
        const uses = {
          condition: async () => {
            await tab.click('#tag-row [data-key=cold_brew]');
            await settle(tab);
          },
          'another cafe': async () => {
            await rows(tab).nth(3).click();
            await settle(tab);
          },
          'nearby cafe': async () => {
            await tab.locator('.nearby-cafe').first().click();
            await settle(tab);
          },
        };
        const start = async () => {
          await tab.goto('about:blank');
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await startQuick(tab);
          for (const key of ['decaf', '', ...placeKeys('서울/망원')]) await tab.click('#quick-options [data-key="' + key + '"]');
          await tab.locator('.quick-cafe').first().click();
          await tab.waitForSelector('#detail:not([hidden])');
        };
        const gone = async (name) => {
          assert.deepEqual((await look()).slice(0, 3), [false, false, 0], name);
          assert.equal(param(tab, 'cafe'), null, name);
          await tab.goBack();
          assert.equal(tab.url(), 'about:blank', name);
        };
        for (const [name, use] of Object.entries(uses))
          for (const [way, leave] of Object.entries({
            close,
            back: async () => {
              await tab.goBack();
              await settle(tab);
            },
            'reload and close': async () => {
              await reload();
              await close();
            },
          })) {
            await start();
            await use();
            assert.equal(await tab.locator('#detail').isVisible(), true, name);
            await leave();
            if (name === 'condition') assert.equal(param(tab, 'coffee'), 'cold_brew', way);
            await gone(name + ' ' + way);
          }
        // 큰 지도에서 다른 카페를 열었다 닫으면 큰 지도로, 지도를 접으면 보던 화면으로 간다.
        for (const again of [false, true]) {
          await start();
          await openOnMap();
          if (again) await reload();
          await close();
          assert.deepEqual((await look()).slice(0, 3), [false, false, 1]);
          await tab.click('#map-expand-btn');
          await settle(tab);
          await gone('large map ' + again);
        }
        // 큰 지도를 새로고침하면 밑의 상세가 없어진다. 접어도 결과가 덮지 않는다.
        await start();
        await tab.click('#map-expand-btn');
        await settle(tab);
        await reload();
        await tab.click('#map-expand-btn');
        await settle(tab);
        await gone('large map after reload');
        // 결과에서 연 카페를 바로 닫으면, 새로고침한 뒤에도 결과로 돌아간다.
        for (const again of [false, true]) {
          await start();
          if (again) await reload();
          await close();
          assert.deepEqual((await look()).slice(0, 2), [true, false]);
        }
      },
      // 추천한 곳만 보는 동안에는 조건 줄이 없다. 몇 곳이 나왔든 그 자리에서 조건을 한 번에 지울 수 있다.
      async 'clear all works while the picks are shown'(tab) {
        for (const width of [320, 390, 1440])
          for (const query of [{ city: '서울', coffee: 'decaf', pick: '1' }, { city: '부산', coffee: 'flat_white,single_origin,decaf,roastery,bean_sales', pick: '1' }]) {
            await tab.setViewportSize({ width, height: 844 });
            await tab.goto('about:blank');
            await tab.goto(base + '/?' + new URLSearchParams(query));
            await tab.waitForSelector('#shell:not([inert]) #pick:not([hidden])');
            const button = tab.locator('#pick').getByRole('button', { name: '고른 조건 지우기' });
            await button.scrollIntoViewIfNeeded();
            assert((await button.boundingBox()).height >= 44);
            await pressAgain(tab, false, await middle(button), 3, 150);
            await settle(tab);
            assert.deepEqual([new URL(tab.url()).search, await tab.locator('#pick').isVisible(), await tab.locator('#detail').isVisible(), await tab.locator('#dist-preview').isVisible()], ['', false, false, false], width + ' ' + query.city);
          }
      },
      // 앞 추천에서 따라간 도시는 사용자가 건 조건이 아니다. 다음 추천이 다른 도시면 그 도시를 보여 준다.
      async 'the page follows the city of the last result'(tab) {
        const see = async (city, button = '#quick-close') => {
          await startQuick(tab);
          for (const key of ['decaf', '', city, 'all']) await tab.click('#quick-options [data-key="' + key + '"]');
          await tab.click(button);
          await closed(tab);
          return param(tab, 'city');
        };
        const start = async () => {
          await tab.goto('about:blank');
          await tab.goto(base);
          await rows(tab).first().waitFor();
        };
        await start();
        assert.deepEqual([await see('서울'), await see('부산'), await see('서울')], ['서울', '부산', '서울']);
        // 다른 조건을 걸면 그대로 두고, 풀면 다시 따라간다.
        await tab.click('#tag-row [data-key=decaf]');
        assert.equal(await see('부산'), '서울');
        await tab.click('#tag-row [data-key=decaf]');
        assert.equal(await see('부산'), '부산');
        // 사용자가 고른 도시와 지역은 그대로다.
        const area = '부산/' + placed.find((c) => c.city === '부산').areaName;
        for (const choose of [
          () => tab.click('#city-row [data-key=부산]'),
          () => tab.click('#area-row [data-key="' + area + '"]'),
          () => tab.click('#area-row [data-key=all]'),
          () => see('부산', '#quick-map'),
        ]) {
          await start();
          assert.equal(await see('부산'), '부산');
          // 창을 닫은 자리에 지역 버튼이 온다. 사람처럼 잠깐 쉬었다 누른다.
          await pause(tab);
          await choose();
          assert.equal(await see('서울'), '부산', String(choose));
        }
        // 「조건 지우기」 뒤에는 처음과 같다.
        await start();
        await see('서울');
        await tab.click('#tag-row [data-key=decaf]');
        await tab.click('#reset-btn');
        await tab.waitForTimeout(600);
        await tab.click('#city-row [data-key=서울]');
        assert.equal(await see('부산'), '서울');
      },
      async 'quick pick marks partial matches'(tab) {
        const cafes = placed;
        // 동네 안에서 찾은 경우와 가까운 동네에서 채운 경우를 하나씩 본다.
        const found = {};
        for (const { city, area } of cafes)
          for (const coffee of COFFEES)
            for (const extra of EXTRAS) {
              const { total, lacks } = pickCafes(cafes, { city, area, tags: [coffee, extra] });
              if (!total) found[[...lacks.values()].includes('area') ? 'near' : 'inside'] ??= { city, area, coffee: coffee + ',' + extra };
            }
        assert.deepEqual(Object.keys(found).sort(), ['inside', 'near']);
        for (const query of Object.values(found)) {
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await startQuick(tab);
          for (const key of [...query.coffee.split(','), ...placeKeys(query.area)]) await tab.click('#quick-options [data-key="' + key + '"]');
          assert.equal(await tab.locator('#quick-title').innerText(), '모두 맞는 곳이 없어요');
          const cards = await tab.locator('.quick-cafe').evaluateAll((all) =>
            all.map((card) => [
              card.dataset.id,
              card.querySelector('.quick-cafe-fit').textContent.replace('일치: ', '').replaceAll(' · ', ', '),
              card.querySelector('.is-lack').textContent.replace('빠짐: ', ''),
            ]),
          );
          assert.deepEqual([...new Set(await tab.locator('.quick-cafe .fit-lack').allTextContents())], ['일부 일치 2/3']);
          // 지도에서 보기는 창에서 본 그 카페들만 보여 준다.
          await tab.click('#quick-map');
          await settle(tab);
          assert.equal(await tab.locator('#pick-title').innerText(), '모두 맞는 카페는 없어요');
          const list = await rows(tab).evaluateAll((all) =>
            all.map((row) => [row.dataset.id, row.querySelector('.fit-has b').textContent, row.querySelector('.fit-lack b').textContent]),
          );
          assert.deepEqual(cards, list);
          const names = { filter_coffee: '필터커피', cold_brew: '콜드브루', decaf: '디카페인', flat_white: '플랫화이트', single_origin: '싱글오리진', house_blend: '하우스블렌드', specialty_coffee: '스페셜티', roastery: '로스터리', bean_sales: '원두판매' };
          for (const [id, has, lack] of list) {
            const c = cafes.find((x) => x.id === id);
            const all = [['동네(' + cafes.find((x) => x.area === query.area).areaName + ')', c.area === query.area], ...query.coffee.split(',').map((t) => [names[t], c.capabilities.includes(t)])];
            assert.equal(has, all.filter(([, ok]) => ok).map(([n]) => n).join(', '), id);
            assert.equal(lack, all.filter(([, ok]) => !ok).map(([n]) => n).join(', '), id);
          }
          // 지도의 표시도 같은 카페다.
          await settle(tab);
          assert.equal(await tab.locator('.dist-cluster.is-pick').count(), list.length);
          // 일반 필터로 돌아가면 예전처럼 비어 있다.
          await tab.click('#tag-row [data-key=decaf_bean]');
          assert.equal(await tab.locator('#empty').isVisible(), true);
          assert.equal(await tab.locator('.row-fit').count(), 0);
        }
      },
      async 'no location offers an area'(tab) {
        const fail = (code) =>
          tab.addInitScript((code) => {
            const geolocation = code && { getCurrentPosition: (ok, no) => setTimeout(() => no({ code }), 20) };
            Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geolocation });
          }, code);
        const { district } = placed.find((c) => c.area === '서울/망원');
        const messages = { 0: /지원하지 않습니다/, 1: /설정에서 위치를 허용한 뒤 다시/, 2: /확인할 수 없습니다/, 3: /시간이 초과/ };
        for (const [code, message] of Object.entries(messages)) {
          await fail(Number(code));
          await tab.goto(base);
          await rows(tab).first().waitFor();
          assert.equal(await tab.locator('#loc-area').isVisible(), false);
          await tab.click('#near-btn');
          await tab.locator('#loc-note').filter({ hasText: message }).waitFor();
          await tab.locator('#loc-area').press('Enter');
          assert.deepEqual([await tab.locator('#quick-step').innerText(), await tab.locator('#quick-title').innerText()], ['지역 고르기 1 / 3', '어느 도시로 갈까요?']);
          // 동네가 하나뿐인 구는 바로 끝난다. 구 전체를 골라도 지역 줄에 그 버튼이 생겨 초점이 간다.
          const path = code === '1' ? ['서울', district, district] : placeKeys('서울/연희동');
          for (const key of path) await tab.locator('#quick-options [data-key="' + key + '"]').press('Enter');
          await settle(tab);
          assert.equal(param(tab, 'area'), code === '1' ? district : '서울/연희동');
          assert.equal(await focused(tab), param(tab, 'area'));
          assert.deepEqual([param(tab, 'pick'), await tab.locator('#loc-area').isVisible(), await tab.locator('#loc-note').isVisible()], [null, false, false]);
        }
        // 큰 지도에서는 위쪽 안내가 가려지므로 지도 안에서 고른다. 지금 필터는 그대로다.
        await tab.goto(base + '/?coffee=decaf');
        await rows(tab).first().waitFor();
        await tab.click('#map-expand-btn');
        await tab.click('#map-locate-btn');
        await tab.waitForSelector('#map-note:not([hidden])');
        await tab.locator('#map-note-area').press('Enter');
        await tab.keyboard.press('Escape');
        await settle(tab);
        assert.deepEqual([await focused(tab), await tab.locator('.is-expanded').count()], ['map-locate-btn', 0]);
        await startQuick(tab, '#loc-area');
        await tab.click('#quick-options [data-key=서울]');
        await tab.click('#quick-options [data-key=all]');
        await settle(tab);
        assert.deepEqual([param(tab, 'city'), param(tab, 'area'), param(tab, 'coffee')], ['서울', null, 'decaf']);
      },
      async 'chosen conditions stay in sight and clear'(tab) {
        const inSight = (s) =>
          tab.locator(s).first().evaluate((e) => {
            const { x, y, width, height } = e.getBoundingClientRect();
            return e.contains(document.elementFromPoint(x + width / 2, y + height / 2));
          });
        const conds = () => tab.locator('.cond').evaluateAll((list) => list.map((e) => e.textContent));
        const count = async () => Number((await tab.locator('#result-count').innerText()).match(/카페 (\d+)곳/)[1]);
        const area = actual.find((c) => c.city === 'seoul' && c.capabilities.includes('decaf')).area;
        const inArea = actual.filter((c) => c.city === 'seoul' && c.area === area);
        for (const [width, height] of [[320, 568], [390, 664], [768, 1024], [1024, 768], [1440, 900]]) {
          const at = width + 'x' + height;
          await tab.setViewportSize({ width, height });
          await tab.goto('about:blank');
          await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
          await rows(tab).first().waitFor();
          // 같은 지역을 다시 누르면 풀린다. 결과 수와 목록으로 가는 버튼은 내려 보지 않아도 보인다.
          const chip = tab.locator('#area-row [data-key="서울/' + area + '"]');
          await chip.click();
          assert.deepEqual([await conds(), await count()], [[area], inArea.length], at);
          assert.equal(await inSight('#result-count'), true, at);
          // 큰 화면은 목록이 이미 보인다. 그때는 버튼이 없다.
          assert.equal((await tab.locator('#result-go').isVisible()) !== (await inSight('#list .row')), true, at);
          await pause(tab);
          await chip.click();
          assert.deepEqual([await conds(), param(tab, 'area'), param(tab, 'city')], [['서울'], null, '서울'], at);
          await pause(tab);
          await chip.click();
          await tab.click('#tag-row [data-key=decaf]');
          assert.deepEqual([await conds(), await count()], [[area, '디카페인'], inArea.filter((c) => c.capabilities.includes('decaf')).length], at);
          assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, at);
          for (const box of await tab.locator('.cond:visible, #result-go:visible').evaluateAll((l) => l.map((e) => e.getBoundingClientRect().height)))
            assert(box >= 44, at + ' ' + box);
          // 목록으로 가면 첫 줄이 보이고, 조건을 풀면 바뀐 목록의 처음부터 보인다.
          if (await tab.locator('#result-go').isVisible()) await tab.click('#result-go');
          await tab.waitForFunction(() => document.querySelector('#result-go').hidden);
          await arrive(tab);
          assert.equal(await inSight('#list .row'), true, at);
          await tab.locator('.cond', { hasText: '디카페인' }).click();
          await arrive(tab);
          assert.deepEqual([await conds(), await count(), await inSight('#list .row')], [[area], inArea.length, true], at);
        }
        // 글자를 치는 동안에는 화면이 그대로 있고, Enter 를 누르면 목록으로 간다.
        await tab.setViewportSize({ width: 390, height: 664 });
        await tab.goto(base);
        await rows(tab).first().waitFor();
        await tab.locator('#search').pressSequentially('커피');
        assert.deepEqual([await tab.evaluate(() => scrollY), await focused(tab), await inSight('#result-count')], [0, 'search', true]);
        await tab.keyboard.press('Enter');
        await tab.waitForFunction(() => document.querySelector('#result-go').hidden);
        await arrive(tab);
        assert.deepEqual([await focused(tab), await inSight('#list .row'), await conds()], ['result-count', true, ['“커피”']]);
      },
      async 'many conditions stay in one row'(tab) {
        const query = new URLSearchParams({ city: '서울', coffee: 'filter_coffee,decaf,bean_sales', q: '커피', tab: 'unvisited' });
        for (const [width, height] of [[320, 568], [390, 664], [1440, 900]]) {
          await tab.setViewportSize({ width, height });
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + query);
          await rows(tab).first().waitFor();
          assert.equal(await tab.locator('.cond').count(), 6);
          assert((await tab.locator('#result-bar').boundingBox()).height <= 100, width);
          // 조건 줄에서 온전히 보이는 조건의 번호.
          const seen = () =>
            tab.evaluate(() => {
              const line = document.querySelector('#result-conds').getBoundingClientRect();
              const inside = (e) => e.getBoundingClientRect().left >= line.left - 1 && e.getBoundingClientRect().right <= line.right + 1;
              return [...document.querySelectorAll('.cond')].flatMap((e, i) => (inside(e) ? [i] : []));
            });
          const fixed = () =>
            tab.evaluate(() =>
              ['#reset-btn', '#result-count', '#result-go'].every((s) => {
                const e = document.querySelector(s);
                const { x, y, width, height } = e.getBoundingClientRect();
                return e.contains(document.elementFromPoint(x + width / 2, y + height / 2));
              }),
            );
          const faded = () => tab.locator('#result-conds').evaluate((e) => ['--fade-start', '--fade-end'].map((n) => getComputedStyle(e).getPropertyValue(n) === 'transparent'));
          assert.equal(await fixed(), true);
          if (width < 1440) {
            assert(!(await seen()).includes(5), width);
            assert.deepEqual(await faded(), [false, true]);
          }
          // Tab 으로 가면 가려진 조건이 보이는 곳으로 온다.
          await tab.locator('.cond').first().focus();
          for (let i = 0; i < 6; i++) {
            assert((await seen()).includes(i), width + ' ' + i);
            await tab.keyboard.press('Tab');
          }
          assert.equal(await focused(tab), 'reset-btn');
          assert.equal(await fixed(), true);
          // 흐린 끝은 스크롤이 끝난 뒤에 바뀐다.
          await settle(tab);
          if (width < 1440) assert.deepEqual(await faded(), [true, false]);
        }
      },
      async 'clear all sits next to the conditions'(tab) {
        const reset = tab.locator('#reset-btn');
        const open = async (query) => {
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await tab.waitForSelector('#shell:not([inert])');
        };
        const onTop = () => tab.locator('#list .row').first().evaluate((e) => {
          const { x, y, width, height } = e.getBoundingClientRect();
          return e.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        });
        // 하나일 때는 × 로 충분하다.
        for (const query of [{ city: '서울' }, { coffee: 'decaf' }, { tab: 'unvisited' }]) {
          await open(query);
          assert.deepEqual([await tab.locator('.cond').count(), await reset.isVisible()], [1, false]);
        }
        await open({ city: '서울', coffee: 'decaf', q: '커피', tab: 'unvisited' });
        assert.deepEqual([await reset.innerText(), await reset.getAttribute('aria-label')], ['조건 지우기', '고른 조건 지우기']);
        const [last, box] = [await tab.locator('.cond').last().boundingBox(), await reset.boundingBox()];
        assert(box.x >= last.x + last.width && box.x - last.x - last.width < 24 && Math.abs(box.y - last.y) < 2);
        await tab.evaluate(() => scrollTo(0, 1500));
        await reset.click();
        await settle(tab);
        assert.deepEqual([await tab.locator('.cond').count(), new URL(tab.url()).search, await onTop()], [0, '', true]);
        assert.equal(await focused(tab), await rows(tab).first().getAttribute('data-id'));
        // 조건 줄이 사라지면 보고 있던 목록에서 이어 간다.
        await open({ city: '서울', coffee: 'decaf' });
        await tab.evaluate(() => scrollTo(0, 1500));
        await reset.press('Enter');
        await settle(tab);
        assert.deepEqual([await tab.locator('#result-bar').isVisible(), await onTop()], [false, true]);
        assert.equal(await focused(tab), await rows(tab).first().getAttribute('data-id'));
        // 0곳이어도 지울 수 있다.
        await open({ coffee: 'decaf', q: '없는커피XYZ' });
        assert.match(await tab.locator('#empty').innerText(), /검색어나 조건을 바꿔 보세요/);
        await reset.click();
        await rows(tab).first().waitFor();
        assert.equal(await tab.locator('.cond').count(), 0);
      },
      async 'clear all turns off the record tabs and nearby but keeps the records'(tab) {
        const here = actual.find((c) => c.city === 'seoul' && c.capabilities.includes('decaf'));
        // 위치를 몇 번 물었는지 센다. 대략적인 위치로 답해 안내 문구도 나오게 한다.
        await tab.addInitScript(({ latitude, longitude }) => {
          window.asked = 0;
          window.answer = null;
          const getCurrentPosition = (ok) => {
            window.asked++;
            window.answer = () => ok({ coords: { latitude, longitude, accuracy: 1500 } });
          };
          Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
        }, here);
        await tab.goto(base);
        await rows(tab).first().waitFor();
        await tab.evaluate(
          (id) => localStorage.setItem('brewmap.guest.v2', JSON.stringify([[id, { saved: true, visit: '2026-12-01', memo: '산미가 좋았다' }]])),
          here.id,
        );
        const records = () => tab.evaluate(() => localStorage.getItem('brewmap.guest.v2'));
        const written = await records();
        const reset = tab.locator('#reset-btn');
        const ask = async () => {
          await tab.click('#near-btn');
          await tab.waitForFunction(() => window.answer);
        };
        const open = async (query, near) => {
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await rows(tab).first().waitFor();
          if (!near) return;
          await ask();
          await tab.evaluate(() => window.answer());
          await tab.locator('.user-loc-area').waitFor();
        };
        const look = () =>
          tab.evaluate(() => ({
            conds: [...document.querySelectorAll('.cond')].map((e) => e.textContent),
            bar: !document.querySelector('#result-bar').hidden,
            tab: document.querySelector('#tabs .is-on').dataset.tab,
            near: ['#near-btn', '#map-locate-btn'].map((s) => document.querySelector(s).classList.contains('is-on')),
            busy: document.querySelectorAll('[aria-busy]').length,
            notes: ['#loc-note', '#loc-area', '#map-note'].map((s) => !document.querySelector(s).hidden),
            me: document.querySelectorAll('.user-loc-area, .user-loc-dot').length,
            search: location.search,
            input: document.querySelector('#search').value,
            records: localStorage.getItem('brewmap.guest.v2'),
            list: [...document.querySelectorAll('#list .row')].map((e) => e.dataset.id),
            asked: window.asked,
          }));
        // 「가까운 순」 하나만 걸고 × 로 끈 모습을 기준으로 삼는다.
        await open({}, true);
        assert.deepEqual((await look()).notes, [true, true, true]);
        await tab.locator('.cond').click();
        await settle(tab);
        const plain = await look();
        assert.deepEqual(
          [plain.conds, plain.bar, plain.tab, plain.near, plain.notes, plain.me, plain.search, plain.asked],
          [[], false, 'all', [false, false], [false, false, false], 0, '', 1],
        );
        assert.match(plain.records, /"saved":true/);
        assert.match(plain.records, /"visit":"\d/);
        for (const width of [390, 1440]) {
          await tab.setViewportSize({ width, height: 844 });
          for (const [query, near, labels] of [
            [{ tab: 'saved' }, true, ['저장', '가까운 순']],
            [{ tab: 'visit' }, true, ['방문', '가까운 순']],
            [{ tab: 'unvisited' }, true, ['미방문', '가까운 순']],
            [{ tab: 'saved', coffee: 'decaf' }, false, ['저장', '디카페인']],
            [{ tab: 'saved', city: '서울', area: '서울/' + here.area, coffee: 'decaf', q: here.name }, true, ['저장', here.areaName || here.area, '디카페인', '“' + here.name + '”', '가까운 순']],
          ]) {
            const at = width + ' ' + JSON.stringify(query);
            await open(query, near);
            const before = await look();
            assert.equal(before.conds.length, labels.length, at + ' ' + before.conds);
            for (const label of [labels[0], labels.at(-1)]) assert(before.conds.includes(label), at + ' ' + before.conds);
            await reset.click();
            await settle(tab);
            assert.deepEqual(await look(), { ...plain, asked: near ? 1 : 0 }, at);
            assert.equal(await records(), written, at);
            // 새로고침해도 풀린 채로 있고 위치를 다시 묻지 않는다.
            await tab.reload();
            await rows(tab).first().waitFor();
            assert.deepEqual(await look(), { ...plain, asked: 0 }, at);
          }
        }
        // 위치를 확인하는 도중에 지우면 늦게 온 위치가 「가까운 순」을 다시 켜지 않는다.
        await open({ city: '서울', coffee: 'decaf' });
        await ask();
        await reset.click();
        await tab.evaluate(() => window.answer());
        await settle(tab);
        assert.deepEqual(await look(), plain);
      },
      async 'clearing on the way to the list still lands on it'(tab) {
        const area = actual.find((c) => c.city === 'seoul' && c.capabilities.includes('decaf')).area;
        for (const width of [390, 1440])
          for (const name of ['디카페인', area, '조건 지우기'])
            for (const part of [0.05, 0.4, 0.8]) {
              const at = [width, name, part].join(' ');
              await tab.setViewportSize({ width, height: 664 });
              await tab.goto('about:blank');
              await tab.goto(base + '/?' + new URLSearchParams({ area: '서울/' + area, coffee: 'decaf' }));
              await rows(tab).first().waitFor();
              // 가는 길의 정해진 만큼 내려간 순간에 누른다. 시간으로 재면 컴퓨터마다 순서가 달라진다.
              const from = await tab.evaluate(
                async ([name, part]) => {
                  const frame = () => new Promise(requestAnimationFrame);
                  const goal = document.querySelector('.list-card').getBoundingClientRect().top - 120;
                  document.querySelector('#result-go').click();
                  while (scrollY < goal * part) await frame();
                  const from = scrollY / goal;
                  [...document.querySelectorAll('.cond, #reset-btn')].find((e) => e.textContent === name).click();
                  return from;
                },
                [name, part],
              );
              await arrive(tab);
              assert(from < 1, at);
              const gap = await tab.evaluate(() => {
                const bar = document.querySelector('#result-bar');
                return document.querySelector('.list-card').getBoundingClientRect().top - (bar.hidden ? 0 : bar.getBoundingClientRect().bottom);
              });
              assert(gap >= 0 && gap < 40, at + ' ' + gap);
            }
      },
      async 'list text stays short and tells cafes apart'(tab) {
        const seen = new Map();
        for (const c of catalog) {
          const [name, address] = [shortName(c.name), shortAddress(c.address)];
          assert(name && c.name.startsWith(name.slice(0, 1)), c.name);
          assert.match(address, /^[가-힣A-Za-z0-9·.]+[로길]( 지하)? \d+(-\d+)?$/, c.address);
          const rest = c.address.slice(c.address.indexOf(address) + address.length);
          assert(c.address.includes(address) && !/^[-\d]/.test(rest), c.address);
          const key = [name, c.area, address].join(' · ');
          assert(!seen.has(key), key + ' ' + seen.get(key) + ' ' + c.id);
          seen.set(key, c.id);
          const menu = shortMenuOf(c);
          assert(menu.length, c.id);
          assert.equal(menu.includes('espresso_machine'), c.capabilities.length === 1 && c.capabilities[0] === 'espresso_machine', c.id);
        }
        for (const [full, short] of [
          ['노아브루어스 (Noah Brewers)', '노아브루어스'],
          ['산(SAAN) 을지로점', '산 을지로점'],
          ['테라로사 수영점 (F1963)', '테라로사 수영점 (F1963)'],
          ['라운지 (Lounge, 연산동)', '라운지 (Lounge, 연산동)'],
          ['아게 (구 스릴온더머그)', '아게 (구 스릴온더머그)'],
        ])
          assert.equal(shortName(full), short);
        for (const [full, plain] of [
          ['부산광역시 동구 중앙대로 399, 1층 (수정동 1-62)', '부산 동구 중앙대로 399, 1층'],
          ['부산 영도구 절영로 234 (영선동4가 1102)', '부산 영도구 절영로 234'],
          ['부산 수영구 수영로 566 (광안동 507-8, 지하 1층~3층)', '부산 수영구 수영로 566 (지하 1층~3층)'],
          ['서울 영등포구 당산로36길 12 201동(상가) 104호', '서울 영등포구 당산로36길 12 201동(상가) 104호'],
          ['서울 서대문구 연희로11나길 7-5 (연희동, 1층(반지층))', '서울 서대문구 연희로11나길 7-5 (1층(반지층))'],
        ])
          assert.equal(plainAddress(full), plain);

        await tab.setViewportSize({ width: 390, height: 844 });
        await tab.goto(base);
        await rows(tab).first().waitFor();
        const row = rows(tab).first();
        const first = actual.find((c) => c.name === '그랜드하브');
        const text = (part) => tab.locator('#list [data-id="' + first.id + '"] ' + part).textContent();
        assert.equal(await text('.row-where'), '부산 ' + first.area + ' · ' + shortAddress(first.address));
        await tab.goto(base + '/?' + new URLSearchParams({ city: '부산', q: first.name }));
        await row.waitFor();
        assert.equal(await text('.row-where'), first.area + ' · ' + shortAddress(first.address));

        // 메뉴가 가장 많은 카페도 상세를 열면 메뉴와 지도, 외부 지도 버튼이 이 순서로 한 화면에 들어온다.
        const most = Math.max(...actual.map((c) => c.capabilities.length));
        await tab.goto(base + '/?cafe=' + actual.find((c) => c.capabilities.length === most).id);
        await tab.waitForSelector('#detail:not([hidden])');
        const ends = await tab.evaluate(() => ['#d-address', '#d-how', '#d-tags', '#d-map', '#d-map-links'].map((s) => document.querySelector(s).getBoundingClientRect().bottom));
        assert.deepEqual(ends, [...ends].sort((a, b) => a - b));
        assert(ends.at(-1) <= 844, 'map links end at ' + ends.at(-1));

        // 줄인 이름과 주소는 상세에 남고, 줄인 글자로도 찾을 수 있다.
        const noah = actual.find((c) => c.name === '노아브루어스 (Noah Brewers)');
        const labels = new Map(TAGS);
        for (const q of ['Noah Brewers', '광안동 153-32']) {
          await tab.goto(base + '/?' + new URLSearchParams({ q }));
          await tab.locator('#list [data-id="' + noah.id + '"]').click();
          assert.equal(await tab.locator('#d-name').innerText(), noah.name);
          assert.equal(await tab.locator('#d-sub').innerText(), noah.area);
          assert.equal(await tab.locator('#d-address').innerText(), plainAddress(noah.address));
          assert.deepEqual((await tab.locator('#d-tags .tag-pill').allInnerTexts()).sort(), noah.capabilities.map((t) => labels.get(t)).sort());
        }
        assert.equal(await tab.locator('#tag-row [data-key=espresso_machine]').count(), 0);
        await tab.goto(base + '/?coffee=espresso_machine');
        await row.waitFor();
        assert.deepEqual(await tab.locator('.cond-label').allInnerTexts(), ['에스프레소']);
        assert.match(await row.locator('.row-tags').innerText(), /^에스프레소/);
      },
      async 'chosen menus show on every row'(tab) {
        const wanted = ['espresso_machine', 'decaf'];
        const many = actual.filter((c) => c.capabilities.length > 5 && wanted.every((t) => c.capabilities.includes(t)));
        assert(many.length);
        await tab.goto(base + '/?coffee=' + wanted.join(','));
        await rows(tab).first().waitFor();
        const shown = await rows(tab).evaluateAll((l) => l.map((e) => [...e.querySelectorAll('.row-tags b')].map((b) => b.textContent)));
        assert(shown.length);
        for (const tags of shown) assert.deepEqual([...tags].sort(), ['디카페인', '에스프레소']);
        await tab.click('#tag-row [data-key=decaf]');
        await tab.click('.cond[aria-label^=에스프레소]');
        assert.equal(await tab.locator('.row-tags b').count(), 0);
      },
      async 'arrows show only when the chips overflow'(tab) {
        const areas = [...new Set(actual.filter((c) => c.city === 'seoul').map((c) => c.area))].filter((area) => area.length === 2).slice(0, 5);
        const few = actual.filter((c) => c.city !== 'seoul' || areas.includes(c.area));
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: few } }));
        await tab.setViewportSize({ width: 320, height: 844 });
        await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
        await tab.waitForFunction((n) => document.querySelectorAll('#area-row .chip').length === n, areas.length + 1);
        const seen = () =>
          tab.locator('#area-row').evaluate((row) => [
            [...row.parentElement.querySelectorAll('.row-arrow')].filter((e) => e.offsetWidth).length,
            Math.round(row.firstChild.getBoundingClientRect().left - row.getBoundingClientRect().left),
          ]);
        // 500 에서는 버튼만 들어가고 화살표까지는 못 들어간다. 넓어지면 화살표와 그 자리가 함께 없어진다.
        for (const width of [320, 500, 1440, 500, 320]) {
          await tab.setViewportSize({ width, height: 844 });
          await settle(tab);
          assert.deepEqual(await seen(), width === 320 ? [2, 44] : [0, 0], String(width));
        }
        // 화살표는 초점과 낭독기에 없고, Tab 으로 간 버튼은 화살표에 가리지 않는다.
        for (const row of ['#area-row', '#tag-row'])
          for (const key of ['Tab', 'Shift+Tab']) {
            const chips = tab.locator(row + ' .chip');
            await chips.nth(key === 'Tab' ? 0 : -1).focus();
            for (let i = (await chips.count()) - 1; i > 0; i--) {
              await tab.keyboard.press(key);
              const [chip, inside] = await tab.evaluate((row) => {
                const e = document.activeElement, line = document.querySelector(row);
                const [a, b] = [e, line].map((n) => n.getBoundingClientRect());
                return [line.contains(e), a.left >= b.left + 43 && a.right <= b.right - 43];
              }, row);
              assert.deepEqual([chip, inside], [true, true], [row, key, i].join(' '));
            }
          }
        assert.equal(await tab.locator('.row-arrow:not([aria-hidden=true][tabindex="-1"])').count(), 0);
      },
      async 'arrows move the chip rows with the mouse'(tab) {
        await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
        await rows(tab).first().waitFor();
        const row = tab.locator('#area-row');
        const at = () => row.evaluate((e) => [e.scrollLeft, e.scrollWidth - e.clientWidth - e.scrollLeft].map(Math.round));
        const arrow = (name) => tab.locator('.row-arrow.is-' + name).filter({ visible: true }).first();
        const [start, more] = await at();
        assert.equal(start, 0);
        assert(more > 0);
        for (let i = 0; i < 20 && (await at())[1] > 1; i++) {
          await arrow('next').click();
          await tab.waitForTimeout(500);
        }
        assert((await at())[1] <= 1);
        await arrow('prev').click();
        await tab.waitForTimeout(500);
        assert((await at())[1] > 1);
      },
      ...Object.fromEntries(
        [320, 390, 1440].flatMap((width) => [
          ['fast mouse presses clear one thing ' + width, (tab) => clearOnce(tab, false, width)],
          ['fast finger taps clear one thing ' + width, (tab) => clearOnce(tab, true, width)],
        ]),
      ),
      ...Object.fromEntries(
        [320, 390, 430, 844].map((width) => ['fast finger taps act once ' + width, (tab) => pressOnce(tab, true, width)]),
      ),
      'fast mouse presses act once 1440': (tab) => pressOnce(tab, false, 1440),
      'separate mouse presses all count': (tab) => pressFreely(tab, false),
      'separate finger taps all count': (tab) => pressFreely(tab, true),
      'slow mouse presses clear again': (tab) => clearSlowly(tab, false),
      'slow finger taps clear again': (tab) => clearSlowly(tab, true),
      ...Object.fromEntries(
        [320, 390, 500, 1440].map((width) => ['fast presses on an arrow never reach a chip ' + width, (tab) => pressArrows(tab, width)]),
      ),
      async 'a removed stamp comes back with its old day'(tab) {
        const id = actual[0].id;
        await tab.goto(base);
        await rows(tab).first().waitFor();
        const visit = () => tab.evaluate((id) => Object.fromEntries(JSON.parse(localStorage.getItem('brewmap.guest.v2')))[id].visit ?? null, id);
        const day = () => tab.locator('#d-date').inputValue();
        const today = await tab.evaluate(() => new Date().toLocaleDateString('sv'));
        for (const width of [320, 390, 1440])
          for (const gap of [150, 400]) {
            await tab.setViewportSize({ width, height: 844 });
            await tab.evaluate(
              (id) => localStorage.setItem('brewmap.guest.v2', JSON.stringify([[id, { saved: true, visit: '2026-11-03', memo: '산미가 좋았다' }]])),
              id,
            );
            await tab.goto('about:blank');
            await tab.goto(base + '/?cafe=' + id);
            await tab.waitForSelector('#d-visit[aria-pressed=true]');
            await tab.locator('#d-visit').scrollIntoViewIfNeeded();
            const at = await middle(tab.locator('#d-visit'));
            await pressAgain(tab, false, at, 2, gap);
            await settle(tab);
            assert.deepEqual([await visit(), await day()], [null, '2026-11-03'], width + ' ' + gap);
            // 저장을 눌러도 날짜는 남는다.
            await tab.click('#d-save');
            await settle(tab);
            assert.equal(await day(), '2026-11-03');
            await tab.mouse.move(at.x, at.y);
            // 0.7초가 지나면 브라우저가 이어 누른 것으로 세어도 받는다.
            await tab.waitForTimeout(750);
            await tab.mouse.down({ clickCount: 3 });
            await tab.mouse.up({ clickCount: 3 });
            await settle(tab);
            assert.equal(await visit(), '2026-11-03', width + ' ' + gap);
            await tab.waitForTimeout(750);
            await tab.mouse.down({ clickCount: 4 });
            await tab.mouse.up({ clickCount: 4 });
            await settle(tab);
            assert.equal(await visit(), null, width + ' ' + gap);
            // 상세를 닫았다 다시 열면 오늘부터 고른다.
            await tab.click('#d-close');
            await settle(tab);
            await tab.evaluate((id) => document.querySelector('.row[data-id="' + CSS.escape(id) + '"]').click(), id);
            assert.equal(await day(), today);
          }
      },
      async 'a removed stamp can be undone'(tab) {
        const id = actual[0].id;
        const visit = () => tab.evaluate((id) => Object.fromEntries(JSON.parse(localStorage.getItem('brewmap.guest.v2')))[id]?.visit ?? null, id);
        await tab.goto(base);
        await tab.evaluate((id) => localStorage.setItem('brewmap.guest.v2', JSON.stringify([[id, { visit: '2026-11-03' }]])), id);
        await tab.goto(base + '/?cafe=' + id);
        await tab.waitForSelector('#d-visit[aria-pressed=true]');
        await tab.click('#d-visit');
        await tab.waitForSelector('#d-visit[aria-pressed=false]');
        assert.equal(await visit(), null);
        assert.equal(await tab.locator('#record-status').innerText(), '방문 기록을 지웠어요. 되돌리기');
        await tab.click('#record-status button');
        await tab.waitForSelector('#d-visit[aria-pressed=true]');
        assert.equal(await visit(), '2026-11-03');
        assert.equal(await tab.locator('#record-status button').count(), 0);
      },
      async 'cafes off the list keep their records and count'(tab) {
        const busan = actual.filter((c) => c.city === 'busan');
        const area = busan.find((c) => busan.filter((x) => x.area === c.area).length >= 3).area;
        const [shut, moved, open] = busan.filter((c) => c.area === area);
        const records = [
          [shut.id, { visit: '2026-11-03', memo: '창가 자리' }],
          [moved.id, { saved: true }],
        ];
        await tab.goto(base);
        await tab.evaluate((r) => localStorage.setItem('brewmap.guest.v2', JSON.stringify(r)), records);
        // 목록에서 빠지기 전에 한 번 열어 이름을 적어 둔다.
        await tab.goto(base + '/?tab=visit');
        await rows(tab).first().waitFor();
        const rest = actual.filter((c) => ![shut.id, moved.id].includes(c.id));
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: rest } }));
        // 이 기능 전에 빠져 이름을 모르는 카페의 기록도 남는다.
        await tab.evaluate((r) => localStorage.setItem('brewmap.guest.v2', JSON.stringify([...r, ['gone-cafe', { visit: '2026-10-01' }]])), records);
        await tab.goto(base + '/?tab=visit');
        const gone = tab.locator('#gone');
        await gone.waitFor();
        assert.equal(await tab.locator('#empty').isVisible(), false);
        assert.equal(await tab.locator('#gone-title').innerText(), '지금 목록에 없는 카페 2곳');
        const names = await gone.locator('.row-name').allTextContents();
        assert.deepEqual(names.sort(), [shortName(shut.name), '이름을 알 수 없는 카페'].sort());
        const row = gone.locator('.gone-row').filter({ hasText: shortName(shut.name) });
        // 숨긴 카페는 폐업이 확인된 것이 아니어서 줄마다 문을 닫았다고 적지 않는다.
        assert.doesNotMatch(await gone.locator('#gone-list').innerText(), /문 닫/);
        assert.match(await row.innerText(), new RegExp(area + ' · 2026.11.03 방문'));
        assert.equal(await row.locator('.memo-preview-text').innerText(), '창가 자리');
        await tab.click('[data-tab=saved]');
        assert.deepEqual((await gone.locator('.row-name').allTextContents()).sort(), [shortName(moved.name), shortName(shut.name)].sort());
        // 목록에 없는 카페의 기록은 확인한 뒤 지우고, 바로 되살릴 수 있다.
        const stored = () => tab.evaluate(() => localStorage.getItem('brewmap.guest.v2'));
        const kept = await stored();
        tab.once('dialog', (d) => d.dismiss());
        await gone.locator('.gone-row').filter({ hasText: shortName(moved.name) }).locator('.gone-forget').click();
        assert.equal(await stored(), kept);
        tab.once('dialog', (d) => d.accept());
        await gone.locator('.gone-row').filter({ hasText: shortName(moved.name) }).locator('.gone-forget').click();
        await tab.locator('#gone-status').filter({ hasText: '기록을 지웠어요' }).waitFor();
        assert.deepEqual(await gone.locator('.row-name').allTextContents(), [shortName(shut.name)]);
        assert.equal(new Map(JSON.parse(await stored())).has(moved.id), false);
        await tab.click('#gone-status button');
        await tab.locator('#gone-status').filter({ hasText: '되살렸어요' }).waitFor();
        assert.deepEqual(new Map(JSON.parse(await stored())), new Map(JSON.parse(kept)));
        assert.equal(await gone.locator('.gone-row').count(), 2);
        // 되살린 카페의 이름과 동네도 돌아온다. 동네를 골라도 보인다.
        const back = gone.locator('.gone-row').filter({ hasText: shortName(moved.name) });
        assert.match(await back.locator('.row-meta').innerText(), new RegExp('^' + area));
        // 다른 탭으로 가면 지웠다는 안내는 사라진다.
        await tab.click('[data-tab=visit]');
        assert.equal(await tab.locator('#gone-status').innerText(), '');
        await tab.goto(base + '/?tab=saved&city=' + encodeURIComponent('부산') + '&area=' + encodeURIComponent('부산/' + area));
        await gone.waitFor();
        assert.deepEqual((await gone.locator('.row-name').allTextContents()).sort(), [shortName(moved.name), shortName(shut.name)].sort());
        await tab.goto(base + '/?tab=saved');
        await gone.waitFor();
        await tab.click('[data-tab=all]');
        assert.equal(await gone.isVisible(), false);
        // 같은 동네에서 찍으면 문 닫은 카페의 도장까지 센다. 좁은 화면에서도 두 줄 안이다.
        await tab.setViewportSize({ width: 320, height: 700 });
        await tab.goto(base + '/?cafe=' + open.id);
        await tab.waitForSelector('#d-visit[aria-pressed=false]');
        await tab.click('#d-visit');
        await tab.waitForSelector('#d-visit[aria-pressed=true]');
        const status = tab.locator('#record-status');
        assert.equal(await status.innerText(), area + '에서 2곳째예요. 지금까지 3곳에 다녀왔어요.');
        const lines = await status.evaluate((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)));
        assert(lines <= 2, String(lines));
        // 새로고침하면 안내는 사라지고, 지웠다가 다시 찍어도 같은 수다.
        await tab.reload();
        await tab.waitForSelector('#d-visit[aria-pressed=true]');
        assert.equal(await status.innerText(), '');
        await tab.waitForTimeout(750);
        await tab.click('#d-visit');
        await tab.waitForSelector('#d-visit[aria-pressed=false]');
        await tab.waitForTimeout(750);
        await tab.click('#d-visit');
        await tab.waitForSelector('#d-visit[aria-pressed=true]');
        assert.equal(await status.innerText(), area + '에서 2곳째예요. 지금까지 3곳에 다녀왔어요.');
      },
      async 'stamp board counts stamps and closed cafes'(tab) {
        const { area, cafes } = stampBoards[0];
        const [fm, hytte, downt, month, vice] = cafes.map(([id]) => id);
        await tab.goto(base);
        await tab.evaluate((r) => localStorage.setItem('brewmap.guest.v2', JSON.stringify(r)), [
          [fm, { visit: '2026-12-06' }],
          [vice, { visit: '2026-12-20' }],
        ]);
        const board = tab.locator('.stamp-board');
        const shown = () => tab.locator('#stamp-boards').isVisible();
        // 방문 탭에서 부산이나 서면·전포를 볼 때만 보인다.
        const other = actual.find((c) => c.city === 'busan' && '부산/' + c.area !== area).area;
        for (const [query, wanted] of [
          [{ tab: 'visit' }, true],
          [{ tab: 'visit', city: '부산' }, true],
          [{ tab: 'visit', city: '부산', area }, true],
          [{}, false],
          [{ tab: 'saved' }, false],
          [{ tab: 'unvisited' }, false],
          [{ tab: 'visit', city: '서울' }, false],
          [{ tab: 'visit', city: '부산', area: '부산/' + other }, false],
        ]) {
          await tab.goto(base + '/?' + new URLSearchParams(query));
          await tab.waitForSelector('#shell:not([inert])');
          assert.equal(await shown(), wanted, JSON.stringify(query));
        }
        await tab.goto(base + '/?tab=visit');
        await board.waitFor();
        assert.equal(await board.locator('.stamp-title').innerText(), '서면·전포 카페 5곳 도장판');
        assert.equal(await board.locator('.stamp-count').innerText(), '5곳 중 2곳 방문');
        assert.equal(await board.locator('.visit-stamp').count(), 2);
        assert.equal(await tab.locator('.stamp-cell[data-id="' + fm + '"]').getAttribute('aria-label'), '에프엠커피, 12월 6일 방문');
        assert.equal(await tab.locator('.stamp-cell[data-id="' + fm + '"] .visit-day').textContent(), '12.06');
        // 제목은 Jua 다.
        assert.equal(
          await tab.evaluate(async () => (await document.fonts.load('22px "Stamp Title"', '도장판')).length),
          1,
        );
        // 문을 닫은 카페: 다녀온 곳은 도장이 남고, 못 가 본 곳은 칸을 빼고 나머지로 센다.
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: actual.filter((c) => ![month, vice].includes(c.id)) } }));
        await tab.goto(base + '/?tab=visit');
        await board.waitFor();
        assert.equal(await board.locator('.stamp-title').innerText(), '서면·전포 카페 4곳 도장판');
        assert.equal(await board.locator('.stamp-count').innerText(), '4곳 중 2곳 방문');
        assert.match(await board.locator('.stamp-note').innerText(), /^먼스커피바는 문을 닫아 뺐어요.\n\S/);
        const closed = board.locator('div.stamp-cell');
        assert.equal(await closed.count(), 1);
        assert.equal(await closed.getAttribute('aria-label'), '바이스벌사 로스터리, 12월 20일 방문, 문 닫음');
        assert.equal(await closed.getAttribute('role'), 'img');
        // 목록을 다 받지 못한 동안에는 빠진 카페를 빼지 않고 「지금 목록에 없음」으로 적는다.
        const partial = actual.filter((c) => ![month, vice].includes(c.id));
        await tab.route('**/api/cafes', (r) => r.fulfill({ status: 503, json: { error: 'test offline' } }));
        await tab.route('**/data/public-cafes.json', (r) => r.fulfill({ json: partial }));
        await tab.goto(base + '/?tab=visit');
        await board.waitFor();
        assert.equal(await board.locator('.stamp-title').innerText(), '서면·전포 카페 5곳 도장판');
        assert.deepEqual(await board.locator('div.stamp-cell').evaluateAll((e) => e.map((n) => n.getAttribute('aria-label'))), [
          '먼스커피바, 아직 안 감, 지금 목록에 없음',
          '바이스벌사 로스터리, 12월 20일 방문, 지금 목록에 없음',
        ]);
        assert.doesNotMatch(await board.innerText(), /문 닫음|뺐어요/);
        // 폭 320 에서도 표가 칸 밖으로 나가지 않는다.
        await tab.setViewportSize({ width: 320, height: 700 });
        for (const cell of await board.locator('div.stamp-cell').all()) {
          const [outer, tag] = await Promise.all([cell.boundingBox(), cell.locator('.tag').boundingBox()]);
          assert(tag.x >= outer.x && tag.x + tag.width <= outer.x + outer.width, JSON.stringify([outer, tag]));
        }
        await tab.setViewportSize({ width: 1280, height: 860 });
        await tab.unroute('**/data/public-cafes.json');
        // 카페 이름이 바뀌면 칸도 목록의 이름을 따른다.
        const renamed = actual.map((c) => (c.id === fm ? { ...c, name: '에프엠커피 서면' } : c)).filter((c) => ![month, vice].includes(c.id));
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: renamed } }));
        await tab.goto(base + '/?tab=visit');
        await board.waitFor();
        assert.equal(await tab.locator('.stamp-cell[data-id="' + fm + '"] .stamp-name').innerText(), '에프엠커피 서면');
        // 칸을 눌러 상세에서 찍으면 상세의 도장판 줄과 방문 탭의 도장판이 함께 바뀐다.
        await tab.click('.stamp-cell[data-id="' + downt + '"]');
        await tab.waitForSelector('#d-visit[aria-pressed=false]');
        assert.equal(await tab.locator('#d-name').innerText(), actual.find((c) => c.id === downt).name);
        assert.equal(await tab.locator('#d-board').innerText(), '서면·전포 카페 4곳 도장판\n4곳 중 2곳 방문');
        await tab.click('#d-visit');
        await tab.waitForSelector('#d-visit[aria-pressed=true]');
        assert.equal(await tab.locator('#d-board').innerText(), '서면·전포 카페 4곳 도장판\n4곳 중 3곳 방문');
        assert.equal(await tab.locator('#d-board .is-on').count(), 3);
        await tab.click('#d-close');
        assert.equal(await board.locator('.stamp-count').innerText(), '4곳 중 3곳 방문');
        await tab.click('.stamp-cell[data-id="' + hytte + '"]');
        // 찍은 뒤 0.7초 안의 누름은 받지 않는다.
        await tab.waitForTimeout(750);
        await tab.click('#d-visit');
        await tab.waitForSelector('#d-visit[aria-pressed=true]');
        await tab.click('#d-close');
        assert.equal(await board.locator('.stamp-count').innerText(), '모두 다녀왔어요.');
        assert.equal(await board.locator('.stamp-hint').count(), 0);
      },
      async 'unvisited button keeps coffee, drops search and comes back'(tab) {
        const [[fm, fmName]] = stampBoards[0].cafes;
        const here = actual.filter((c) => c.city === 'busan' && c.area === '서면·전포');
        const tag = 'filter_coffee';
        const count = async () => {
          await tab.evaluate(() => {
            while (!document.querySelector('#more').hidden) document.querySelector('#more').click();
          });
          return rows(tab).count();
        };
        await tab.goto(base);
        await tab.evaluate((id) => localStorage.setItem('brewmap.guest.v2', JSON.stringify([[id, { visit: '2026-12-06' }]])), fm);
        await tab.goto(base + '/?' + new URLSearchParams({ q: '에프엠', coffee: tag, cafe: fm }));
        const button = tab.locator('#d-unvisited');
        await button.waitFor();
        const left = here.filter((c) => c.capabilities.includes(tag) && c.id !== fm).length;
        assert.equal(await button.innerText(), '서면·전포에서 안 가 본 필터커피 카페 ' + left + '곳 보기');
        await button.click();
        await tab.waitForSelector('#detail', { state: 'hidden' });
        assert.equal(param(tab, 'tab'), 'unvisited');
        assert.equal(param(tab, 'coffee'), tag);
        assert.equal(param(tab, 'area'), '부산/서면·전포');
        assert.equal(param(tab, 'q'), null);
        assert.equal(await tab.inputValue('#search'), '');
        assert.equal(await tab.locator('#result-count').innerText(), '카페 ' + left + '곳');
        assert.equal(await count(), left);
        // 뒤로 가면 보던 카페의 상세와 검색어가 돌아온다.
        await tab.goBack();
        await tab.waitForSelector('#detail:not([hidden])');
        assert.equal(await tab.locator('#d-name').innerText(), fmName);
        assert.equal(await tab.inputValue('#search'), '에프엠');
        // 이 동네에 도장이 없으면 동네의 모든 카페로 간다.
        await tab.evaluate(() => localStorage.setItem('brewmap.guest.v2', '[]'));
        await tab.goto(base + '/?cafe=' + fm);
        await button.waitFor();
        assert.equal(await button.innerText(), '서면·전포 카페 ' + here.length + '곳 보기');
        await button.click();
        await tab.waitForSelector('#detail', { state: 'hidden' });
        assert.equal(param(tab, 'tab'), null);
        assert.equal(await count(), here.length);
        // 도장판에 없는 카페에는 도장판 줄이 없다.
        await tab.goto(base + '/?cafe=' + here.find((c) => !stampBoards[0].cafes.some(([id]) => id === c.id)).id);
        await button.waitFor();
        assert.equal(await tab.locator('#d-board').isVisible(), false);
      },
      async 'detail board line goes to the board and back'(tab) {
        const [, , [downt, name]] = stampBoards[0].cafes;
        await tab.goto(base + '/?cafe=' + downt);
        await tab.click('#d-board');
        await tab.waitForSelector('#detail', { state: 'hidden' });
        assert.equal(param(tab, 'tab'), 'visit');
        assert.equal(param(tab, 'area'), '부산/서면·전포');
        assert.equal(await tab.evaluate(() => document.activeElement.className), 'stamp-title');
        assert.equal(await tab.locator('.stamp-count').innerText(), '5곳 중 0곳 방문');
        await tab.goBack();
        await tab.waitForSelector('#detail:not([hidden])');
        assert.equal(await tab.locator('#d-name').innerText(), name);
      },
      async 'unvisited button finger taps twice'(tab) {
        const [[fm, fmName]] = stampBoards[0].cafes;
        await tab.goto(base);
        await tab.evaluate((id) => localStorage.setItem('brewmap.guest.v2', JSON.stringify([[id, { visit: '2026-12-06' }]])), fm);
        await tab.goto(base + '/?cafe=' + fm);
        const button = tab.locator('#d-unvisited');
        await button.scrollIntoViewIfNeeded();
        const box = await button.boundingBox();
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        await tab.touchscreen.tap(x, y);
        await tab.waitForTimeout(120);
        await tab.touchscreen.tap(x, y);
        await tab.waitForTimeout(700);
        assert.equal(await tab.locator('#detail').isVisible(), false);
        assert.equal(param(tab, 'tab'), 'unvisited');
        await tab.goBack();
        await tab.waitForSelector('#detail:not([hidden])');
        assert.equal(await tab.locator('#d-name').innerText(), fmName);
      },
      async 'unreadable records are told above the list'(tab) {
        await tab.goto(base);
        await tab.evaluate(() => localStorage.setItem('brewmap.guest.v2', '{broken'));
        await tab.goto(base);
        await rows(tab).first().waitFor();
        const state = tab.locator('#load-state');
        assert.equal(await state.isVisible(), true);
        assert.equal(await state.innerText(), '이 기기에 남긴 기록을 읽지 못했어요. 지우지 않고 그대로 두었어요.');
        // 연결 안내가 와도 기록 안내는 남는다.
        await tab.context().setOffline(true);
        await state.filter({ hasText: '인터넷이 끊겼어요' }).waitFor();
        assert.match(await state.innerText(), /^이 기기에 남긴 기록을 읽지 못했어요. 지우지 않고 그대로 두었어요. 인터넷이 끊겼어요./);
        await tab.context().setOffline(false);
        await rows(tab).first().click();
        await tab.click('#d-visit');
        await tab.locator('#record-status').filter({ hasText: '저장하지 못했습니다' }).waitFor();
        assert.equal(await tab.evaluate(() => localStorage.getItem('brewmap.guest.v2')), '{broken');
      },
      async 'memo only cafes can be found again'(tab) {
        const [a, b] = actual;
        await tab.goto(base);
        await tab.evaluate((id) => localStorage.setItem('brewmap.guest.v2', JSON.stringify([[id, { memo: '창가 자리 좋음' }]])), b.id);
        await tab.goto(base + '/?tab=saved');
        await rows(tab).first().waitFor();
        assert.deepEqual(await rows(tab).evaluateAll((r) => r.map((e) => e.dataset.id)), [b.id]);
        assert.deepEqual(await rows(tab).first().locator('.tag').allTextContents(), ['메모만 있음']);
        // 메모가 있는 카페를 저장에서 빼면 저장 탭에 남는다고 알린다.
        await rows(tab).first().click();
        await tab.click('#d-save');
        await tab.waitForSelector('#d-save[aria-pressed=true]');
        await tab.waitForTimeout(600);
        await tab.click('#d-save');
        await tab.waitForSelector('#d-save[aria-pressed=false]');
        assert.equal(await tab.locator('#record-status').innerText(), '저장에서 뺐어요. 메모가 있어 저장 탭에 남아요.');
        await tab.click('#d-close');
        assert.deepEqual(await rows(tab).evaluateAll((r) => r.map((e) => e.dataset.id)), [b.id]);
        await tab.goto(base + '/?q=' + encodeURIComponent('창가'));
        await rows(tab).first().waitFor();
        assert.deepEqual(await rows(tab).evaluateAll((r) => r.map((e) => e.dataset.id)), [b.id]);
        assert.notEqual(a.id, b.id);
      },
      async 'records in an in-app browser say they stay in the app'(tab) {
        const id = actual[0].id;
        await tab.goto(base + '/?cafe=' + id);
        await tab.waitForSelector('#detail:not([hidden])');
        if (!accounts)
          assert.equal(await tab.locator('#record-scope').innerText(), '기록은 이 브라우저에만 남아요. 오래 열지 않거나 데이터를 지우면 사라질 수 있어요.');
        await tab.addInitScript(() =>
          Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone) Mobile/15E148 Instagram 360.0.0.0' }),
        );
        await tab.goto(base + '/?cafe=' + id);
        await tab.waitForSelector('#detail:not([hidden])');
        assert.equal(await tab.locator('#record-scope').innerText(), '기록은 인스타그램 앱 안에만 남아요. Safari나 Chrome에서 열면 보이지 않아요.');
        await tab.goto(base + '/?tab=saved');
        await tab.locator('#records-file summary').click();
        assert.match(await tab.locator('#records-where').innerText(), /^지금은 인스타그램 앱 안에서 열었어요./);
      },
      async 'a swallowed close does not lock the windows'(tab) {
        await tab.goto(base);
        await rows(tab).first().waitFor();
        await tab.click('#quick-open');
        await tab.waitForSelector('#quick[open]');
        // 닫자마자 새로 고친 것처럼 브라우저가 뒤로 가는 이동을 버린다.
        await tab.evaluate(() => {
          const { go } = history;
          history.go = () => (history.go = go);
        });
        const shut = () => tab.waitForFunction(() => !document.querySelector('#quick').open);
        await tab.click('#quick-close');
        await shut();
        await tab.waitForTimeout(2100);
        await tab.click('#quick-open');
        await tab.waitForSelector('#quick[open]');
        await tab.goBack();
        await shut();
      },
      async 'title goes home and back restores'(tab) {
        const look = () =>
          tab.evaluate(() => [
            decodeURIComponent(location.pathname + location.search),
            document.querySelectorAll('.cond').length,
            document.querySelector('#search').value,
            document.querySelector('#detail').hidden,
            document.querySelector('#quick').open,
            !!document.querySelector('.is-expanded'),
          ]);
        const home = ['/', 0, '', true, false, false];
        await tab.goto('about:blank');
        await tab.goto(base + '/?' + new URLSearchParams({ city: '서울', coffee: 'decaf', q: '커피' }));
        await rows(tab).first().click();
        await tab.click('#d-save');
        await tab.waitForSelector('#d-save[aria-pressed=true]');
        await tab.click('#d-visit');
        await tab.waitForSelector('#d-visit[aria-pressed=true]');
        await tab.click('#d-close');
        await settle(tab);
        await tab.click('[data-tab=unvisited]');
        await tab.click('#more');
        const count = await rows(tab).count();
        const from = await look();
        assert.equal(from[1], 4);
        await tab.evaluate(() => scrollTo(0, 1500));
        // 내려 보던 중에도 화면 읽기 프로그램이나 키보드로 누를 수 있다.
        await tab.locator('#home-link').evaluate((e) => e.click());
        await settle(tab);
        assert.deepEqual([await look(), await tab.evaluate(() => scrollY)], [home, 0]);
        assert.match(await tab.evaluate(() => localStorage.getItem('brewmap.guest.v2')), /"saved":true/);
        await tab.click('.app-mark');
        await tab.goBack();
        await settle(tab);
        assert.deepEqual([await look(), await rows(tab).count(), await tab.evaluate(() => scrollY)], [from, count, 1500]);
        await tab.goForward();
        await settle(tab);
        assert.deepEqual(await look(), home);
        await tab.reload();
        await rows(tab).first().waitFor();
        await tab.goBack();
        await settle(tab);
        assert.deepEqual(await look(), from);
        // 상세, 큰 지도에서 가도 뒤로 가면 그 창으로 돌아온다. 질문 창은 답하던 자리로 돌아온다.
        await rows(tab).first().click();
        const detail = await look();
        await tab.locator('#home-link').evaluate((e) => e.click());
        await settle(tab);
        assert.deepEqual(await look(), home);
        await tab.goBack();
        await settle(tab);
        assert.deepEqual(await look(), detail);
        await tab.goBack();
        await settle(tab);
        assert.deepEqual(await look(), from);
        await tab.evaluate(() => scrollTo(0, 0));
        await startQuick(tab);
        await tab.click('#quick-options [data-key=filter_coffee]');
        const title = await tab.getByRole('heading', { level: 1 }).getByRole('link', { name: '브루맵 커피 지도, 처음 화면으로', exact: true }).boundingBox();
        assert(title.height >= 44);
        assert.match(await tab.locator('.app-title').innerText(), /^브루맵/);
        await tab.mouse.click(title.x + 40, title.y + title.height / 2);
        await settle(tab);
        assert.deepEqual(await look(), home);
        await tab.goBack();
        await settle(tab);
        assert.deepEqual([await tab.locator('#quick-step').innerText(), (await look())[4]], ['카페', true]);
        await tab.goBack();
        await settle(tab);
        assert.deepEqual([await tab.locator('#quick-step').innerText(), (await look())[4]], ['커피', true]);
        await tab.goBack();
        await settle(tab);
        assert.deepEqual(await look(), from);
        await tab.goBack();
        assert.equal(tab.url(), 'about:blank');
      },
      async 'large map comes back after a detail'(tab) {
        for (const size of [{ width: 390, height: 664 }, { width: 1440, height: 900 }]) {
          await tab.setViewportSize(size);
          await tab.goto('about:blank');
          await tab.goto(base + '/?area=' + encodeURIComponent('서울/망원'));
          await rows(tab).first().waitFor();
          await tab.click('#map-expand-btn');
          await tab.click('#map-zoom-in');
          await settle(tab);
          await tab.locator('.dist-cluster[tabindex="0"][aria-label$="미리보기"]').first().dispatchEvent('click');
          const look = () =>
            tab.evaluate(() => [
              document.querySelector('#dist-svg').getAttribute('viewBox'),
              document.querySelector('.map-name')?.getAttribute('aria-label'),
              document.querySelector('#dp-title').textContent,
              !!document.querySelector('.is-expanded'),
              document.querySelector('#detail').hidden,
            ]);
          const seen = await look();
          assert.deepEqual(seen.slice(3), [true, true]);
          for (const close of [
            () => tab.click('#d-close'),
            () => tab.goBack(),
            () => tab.keyboard.press('Escape'),
            async () => {
              await tab.reload();
              await tab.waitForSelector('#detail:not([hidden])');
              await tab.goBack();
            },
          ]) {
            await tab.click('#dp-open');
            assert.deepEqual((await look()).slice(3), [false, false]);
            await close();
            await settle(tab);
            assert.deepEqual(await look(), seen, close.toString());
          }
          await tab.goBack();
          await settle(tab);
          assert.deepEqual((await look()).slice(3), [false, true]);
          await tab.goBack();
          assert.equal(tab.url(), 'about:blank');
        }
      },
      async 'map shows the name of the chosen cafe'(tab) {
        const one = actual.find((c) => c.city === 'seoul');
        const long = '이름이 아주 길어서 두 줄로도 다 적을 수 없는 동네 커피 로스터리 카페';
        // 60m 떨어진 두 곳. 확대하면 따로 보인다.
        const pair = [one, { ...one, id: 'long-name', name: long, latitude: one.latitude + 60 / 111320 }];
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: pair } }));
        const mark = (name) =>
          tab.locator('.dist-dot-layer circle[tabindex="0"], .dist-cluster[tabindex="0"]').and(tab.locator('[aria-label^=' + JSON.stringify(name + ',') + ']'));
        const look = () =>
          tab.evaluate(() => {
            const name = document.querySelector('.map-name');
            if (!name) return null;
            const box = (e) => e.getBoundingClientRect();
            const body = box(name.querySelector('.map-name-body rect'));
            const hit = box(name.querySelector('.map-name-hit'));
            const map = box(document.querySelector('#dist-svg'));
            const over = (b) => !b.width || Math.min(b.right, body.right) - Math.max(b.x, body.x) < 1 || Math.min(b.bottom, body.bottom) - Math.max(b.y, body.y) < 1;
            const buttons = [...document.querySelectorAll('.map-ctrl-top, .map-ctrl > *, #map-back')].map(box);
            return {
              label: name.getAttribute('aria-label'),
              lines: name.querySelectorAll('text').length,
              x: body.x + body.width / 2,
              bottom: body.bottom,
              inside: body.x >= map.x && body.right <= map.right && body.y >= map.y && body.bottom <= map.bottom,
              clear: buttons.every(over),
              big: hit.width > 43.9 && hit.height > 43.9,
            };
          });
        for (const [width, height] of [[320, 568], [390, 664], [1440, 900]])
          for (const large of [false, true]) {
            const at = [width, height, large].join(' ');
            await tab.setViewportSize({ width, height });
            await tab.goto('about:blank');
            await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
            await rows(tab).first().waitFor();
            if (large) await tab.click('#map-expand-btn');
            else await tab.locator('#dist-map-wrap').evaluate((e) => e.scrollIntoView({ block: 'center' }));
            const number = tab.locator('.dist-cluster').filter({ hasText: /^2$/ });
            for (let i = 0; i < 10 && (await number.count()) && (await number.isVisible()); i++) {
              await number.dispatchEvent('click');
              await settle(tab);
            }
            // 크게 편 넓은 지도는 더 일찍 나뉜다. 끝까지 확대해 두 점이 떨어져 보이게 한다.
            for (let i = 0; i < 10 && (await tab.locator('#map-zoom-in').isEnabled()); i++) await tab.locator('#map-zoom-in').evaluate((e) => e.click());
            await settle(tab);
            assert.equal(await look(), null, at);
            await mark(shortName(one.name)).dispatchEvent('click');
            const first = await look();
            assert.deepEqual([first.label, first.lines <= 2, first.inside, first.clear, first.big], [shortName(one.name) + ' 상세 보기', true, true, true, true], at);
            const dot = await mark(shortName(one.name)).boundingBox();
            assert(first.bottom <= dot.y + dot.height / 2 && dot.y - first.bottom < 16, at + ' 점 바로 위');
            assert.equal(await mark(shortName(one.name)).getAttribute('aria-pressed'), 'true');
            // 다른 카페를 누르면 옮겨 간다. 긴 이름은 두 줄까지만 쓰고, 읽어 주는 이름은 줄이지 않는다.
            await mark(long).dispatchEvent('click');
            const second = await look();
            assert.deepEqual([second.label, second.lines, second.inside], [long + ' 상세 보기', 2, true], at);
            // 끌면 따라간다.
            const drag = await tab.evaluate(() => {
              const map = document.querySelector('#dist-svg').getBoundingClientRect();
              for (let y = map.y + 10; y < Math.min(map.bottom, innerHeight) - 20; y += 8)
                for (let x = map.x + 10; x < map.right - 30; x += 8) {
                  const e = document.elementFromPoint(x, y);
                  if (e?.closest('#dist-svg') && !e.closest('[role=button]')) return { x, y };
                }
            });
            await tab.mouse.move(drag.x, drag.y);
            await tab.mouse.down();
            await tab.mouse.move(drag.x + 12, drag.y + 8, { steps: 3 });
            await tab.mouse.up();
            await settle(tab);
            const moved = await look();
            assert(moved.label === second.label && moved.bottom !== second.bottom, at);
            // 이름표를 누르거나 Enter 를 누르면 상세가 열린다. 닫으면 이름표가 그대로 있다.
            for (const press of [
              () => tab.locator('.map-name').press('Enter'),
              () => tab.locator('.map-name-body').click(),
            ]) {
              await press();
              assert.equal(await tab.locator('#d-name').innerText(), long, at);
              await tab.goBack();
              await settle(tab);
              assert.deepEqual([(await look()).label, await tab.locator('.is-expanded').count()], [second.label, Number(large)], at);
            }
            // 지도의 빈 곳을 누르면 고른 카페를 놓는다.
            const blank = await tab.evaluate(() => {
              const map = document.querySelector('#dist-svg').getBoundingClientRect();
              const dots = [...document.querySelectorAll('.dist-dot-layer circle, .dist-cluster')].map((e) => e.getBoundingClientRect());
              for (let y = map.y + 10; y < Math.min(map.bottom, innerHeight) - 20; y += 8)
                for (let x = map.x + 10; x < map.right - 30; x += 8) {
                  const e = document.elementFromPoint(x, y);
                  if (e?.closest('#dist-svg') && !e.closest('[role=button]') && dots.every((d) => Math.hypot(d.x + d.width / 2 - x, d.y + d.height / 2 - y) > 40)) return { x, y };
                }
            });
            await tab.mouse.click(blank.x, blank.y);
            await settle(tab);
            assert.deepEqual([await look(), await tab.locator('#dist-preview').isVisible()], [null, false], at);
            // 손가락이 점을 조금 빗나가도 골라진다.
            await mark(shortName(one.name)).scrollIntoViewIfNeeded();
            const near = await mark(shortName(one.name)).boundingBox();
            await tab.mouse.click(near.x + near.width / 2 - 18, near.y + near.height / 2);
            await settle(tab);
            assert.equal((await look())?.label, shortName(one.name) + ' 상세 보기', at);
          }
      },
      // 추천 지도의 이름표는 벌려 놓은 다른 컵과, 선이 가리키는 실제 자리를 덮지 않는다.
      async 'cafe name keeps off the picks'(tab) {
        const one = actual.find((c) => c.city === 'busan');
        // 붙은 두 곳은 벌어지고 선이 생긴다. 이름이 길면 한 줄로는 옆 카페를 가리는 자리다.
        const spots = [[0, 0], [-3, 4], [-120, 40], [60, -90], [30, -60]];
        const cafes = spots.map(([north, east], i) => ({
          ...one,
          id: 'pick-' + i,
          name: ['문래커피', '양지커피', '스테레오스코프 갤러리아 명품관', '앤드쏘온', '러스트'][i],
          latitude: one.latitude + north / 111320,
          longitude: one.longitude + east / (111320 * Math.cos((one.latitude * Math.PI) / 180)),
        }));
        await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes } }));
        for (const width of [320, 390, 1024, 1440]) {
          await tab.setViewportSize({ width, height: 844 });
          await tab.goto('about:blank');
          await tab.goto(base + '/?' + new URLSearchParams({ city: '부산', area: '부산/' + one.area, pick: '1' }));
          await rows(tab).first().waitFor();
          const picks = tab.locator('.dist-cluster.is-pick');
          assert.equal(await picks.count(), 5);
          for (let i = 0; i < 5; i++) {
            await picks.nth(i).dispatchEvent('click');
            await tab.waitForTimeout(250);
            const [hidden, lines] = await tab.evaluate(() => {
              const name = document.querySelector('.map-name-body rect').getBoundingClientRect();
              const spots = [...document.querySelectorAll('.pick-spot')];
              const marks = [...spots, ...document.querySelectorAll('.is-pick .dist-cluster-bg')].map((e) => e.getBoundingClientRect());
              const under = marks.filter((b) => {
                const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
                return x > name.left && x < name.right && y > name.top && y < name.bottom;
              });
              return [under.length, spots.length];
            });
            assert.equal(hidden, 0, width + ' ' + i);
            assert(lines > 0, width + ' ' + i);
          }
        }
      },
      async 'cafe name keeps off the other cafes'(tab) {
        const one = actual.find((c) => c.city === 'seoul');
        const near = (id, north, east) => ({
          ...one,
          id,
          name: id,
          latitude: one.latitude + north / 111320,
          longitude: one.longitude + east / (111320 * Math.cos((one.latitude * Math.PI) / 180)),
        });
        // 가운데 카페의 위, 아래, 양옆 가운데 세 곳에 다른 카페가 있다. 비어 있는 쪽에 이름표가 놓여야 한다.
        const around = { north: [45, 0], south: [-45, 0], east: [0, 45], west: [0, -45] };
        const mark = (id) => tab.locator('.dist-dot-layer circle[tabindex="0"], .dist-cluster[tabindex="0"]').and(tab.locator('[aria-label^="' + id + ',"]'));
        const middle = async (l) => {
          const { x, y, width, height } = await l.boundingBox();
          return { x: x + width / 2, y: y + height / 2 };
        };
        const number = tab.locator('.dist-cluster').filter({ hasText: /^4$/ });
        await tab.setViewportSize({ width: 390, height: 664 });
        for (const open of Object.keys(around)) {
          const others = Object.keys(around).filter((id) => id !== open);
          await tab.unroute('**/api/cafes');
          await tab.route('**/api/cafes', (r) => r.fulfill({ json: { cafes: [near('center', 0, 0), ...others.map((id) => near(id, ...around[id]))] } }));
          await tab.goto('about:blank');
          await tab.goto(base + '/?city=' + encodeURIComponent('서울'));
          await rows(tab).first().waitFor();
          await tab.click('#map-expand-btn');
          for (let i = 0; i < 10 && (await number.count()) && (await number.isVisible()); i++) {
            await number.dispatchEvent('click');
            await settle(tab);
          }
          // 이름표가 이웃을 덮을 만큼 가깝게 축소한다. 25px 보다 가까우면 한 숫자로 묶인다.
          const apart = async () => {
            const [a, b] = [await middle(mark('center')), await middle(mark(others[0]))];
            return Math.hypot(a.x - b.x, a.y - b.y);
          };
          while ((await apart()) > 46) {
            await tab.click('#map-zoom-out');
            await settle(tab);
          }
          const place = async () => {
            const [dot, name] = [await middle(mark('center')), await middle(tab.locator('.map-name-body rect'))];
            return [name.x - dot.x, name.y - dot.y].map((n) => Math.round(n) + 0);
          };
          for (const id of others) {
            await mark('center').dispatchEvent('click');
            assert.equal(await tab.locator('.map-name').getAttribute('aria-label'), 'center 상세 보기');
            const at = await middle(mark(id));
            await tab.mouse.click(at.x, at.y);
            assert.equal(await tab.locator('.map-name').getAttribute('aria-label'), id + ' 상세 보기', open + ' ' + id);
            assert.equal(await tab.locator('#detail').isVisible(), false);
          }
          // 지도를 끌어도 점에 대한 이름표의 자리는 그대로다.
          await mark('center').dispatchEvent('click');
          const before = await place();
          // 버튼에 닿으면 옮겨 간다. 글꼴에 따라 이름표가 넓어도 오른쪽 버튼에 닿지 않게, 오른쪽에 놓였으면 왼쪽으로 끈다.
          const way = open === 'east' ? -1 : 1;
          await tab.mouse.move(60, 300);
          await tab.mouse.down();
          for (let i = 1; i <= 6; i++) {
            await tab.mouse.move(60 + i * 4 * way, 300 + i * 3);
            assert.deepEqual(await place(), before, open);
          }
          await tab.mouse.up();
          await tab.waitForTimeout(300);
          assert.deepEqual(await place(), before, open);
        }
      },
      async 'location says what it is for and how exact it is'(tab) {
        const here = actual.find((c) => c.city === 'seoul');
        // 브라우저가 묻는 순간에 화면에 있던 안내와 요청한 값을 남긴다.
        await tab.addInitScript(() => {
          window.asked = [];
          window.permission = 'prompt';
          Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: async () => ({ state: window.permission }) } });
          const getCurrentPosition = (ok, no, options) => {
            window.asked.push([document.querySelector('#loc-note').textContent, options.maximumAge]);
            const { code, ...coords } = window.next;
            setTimeout(() => (code ? no({ code }) : ok({ coords })), 30);
          };
          Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
        });
        const at = (north, accuracy) => ({ latitude: here.latitude + north / 111320, longitude: here.longitude, accuracy });
        const answer = (next) => tab.evaluate((next) => { window.next = next; }, next);
        const note = () => tab.locator('#loc-note').innerText();
        const distances = () => rows(tab).evaluateAll((l) => l.slice(0, 3).map((e) => e.innerText.match(/(약 )?[\d.]+(m|km)(?=\s|$)/m)?.[0] || ''));
        const near = () => tab.locator('#near-btn').getAttribute('aria-pressed');
        const start = async (next) => {
          await tab.goto('about:blank');
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await answer(next);
          await tab.click('#near-btn');
          await tab.waitForFunction(() => window.asked.length && !document.querySelector('#near-btn[aria-busy]'));
          await settle(tab);
        };
        await start(at(0, 20));
        const [[purpose, age]] = await tab.evaluate(() => window.asked);
        assert.match(purpose, /거리 계산과 지도 표시에만 쓰고 저장하지 않아요.*지도 서버가 대략 어느 동네인지 알 수 있어요/);
        assert.doesNotMatch(purpose, /보내지 않/);
        assert.deepEqual([age, await near(), await tab.locator('#loc-note').isVisible()], [0, 'true', false]);
        for (const text of await distances()) assert.match(text, /^\d+0m$/);
        // 옮겨 간 뒤 「내 위치」를 다시 누르면 새 위치로 다시 줄을 세운다.
        const place = () => tab.locator('.user-loc-dot').getAttribute('cy');
        const before = [await rows(tab).first().getAttribute('data-id'), await place()];
        await tab.evaluate(() => (window.permission = 'granted'));
        await answer(at(-2500, 20));
        await tab.click('#map-locate-btn');
        await tab.waitForFunction((cy) => document.querySelector('.user-loc-dot').getAttribute('cy') !== cy, before[1]);
        assert.notEqual(await rows(tab).first().getAttribute('data-id'), before[0]);
        assert.match((await tab.evaluate(() => window.asked))[1][0], /확인하는 중/);
        // 새 위치를 받지 못하면 조금 전 위치를 그대로 쓰고 알린다.
        const kept = await place();
        await answer({ code: 3 });
        await tab.click('#map-locate-btn');
        await tab.locator('#loc-note').filter({ hasText: /조금 전 위치/ }).waitFor();
        assert.deepEqual([await place(), await near()], [kept, 'true']);
        // 오차가 100m 를 넘으면 반올림하고, 500m 를 넘으면 거리 대신 대략적인 위치라고 알린다.
        await start(at(0, 300));
        for (const text of await distances()) assert.match(text, /^약 \d+00m$/);
        await start(at(0, 1500));
        assert.match(await note(), /대략적인 위치예요\(오차 약 1.5km\)/);
        assert.deepEqual([await distances(), await tab.locator('#loc-area').isVisible()], [['', '', ''], true]);
        assert.deepEqual([await tab.locator('.user-loc-area').count(), await tab.locator('.user-loc-dot').count()], [1, 0]);
        // 가장 가까운 카페가 3km 보다 멀면 거리와 함께 알리고, 지도에 그 카페까지 보인다.
        await start({ latitude: 37.2636, longitude: 127.0286, accuracy: 20 });
        assert.match(await note(), /가장 가까운 카페가 약 2\dkm 떨어져 있어요.*부산·서울의 일부 동네 카페만/);
        await tab.click('#map-locate-btn');
        await tab.waitForFunction(() => window.asked.length === 2 && !document.querySelector('#map-locate-btn[aria-busy]'));
        await settle(tab);
        const inMap = (s) =>
          tab.locator(s).evaluateAll((l) => {
            const map = document.querySelector('#dist-svg').getBoundingClientRect();
            return l.filter((e) => {
              const b = e.getBoundingClientRect();
              return b.x >= map.x && b.right <= map.right && b.y >= map.y && b.bottom <= map.bottom;
            }).length;
          });
        assert.deepEqual([await inMap('.user-loc-dot'), await inMap('.dist-cluster')], [1, 1]);
      },
      async 'visit stamp lands and nothing moves'(tab) {
        for (const [width, height, reducedMotion] of [[320, 568], [390, 844], [390, 844, 'reduce'], [768, 1024], [1440, 900]]) {
          const at = [width, height, reducedMotion].join(' ');
          await tab.setViewportSize({ width, height });
          await tab.emulateMedia({ reducedMotion: reducedMotion || 'no-preference' });
          await tab.goto('about:blank');
          await tab.goto(base);
          // 작은 지도를 늦게 못 받아도 그 아래 버튼이 움직이지 않는다.
          let fail;
          const failed = new Promise((done) => (fail = done));
          const tiles = (url) => /tile/.test(url.hostname);
          await tab.route(tiles, async (r) => {
            await failed;
            await r.abort().catch(() => {});
          });
          await rows(tab).first().click();
          // 화면 끝에 걸쳐 있으면 누를 때 Playwright 가 화면을 민다. 가운데에 두고 잰다.
          await tab.locator('#d-visit').evaluate((e) => e.scrollIntoView({ block: 'center' }));
          // 상세가 올라오는 움직임이 끝난 뒤에 잰다.
          await tab.locator('#detail').evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
          const places = () =>
            tab.evaluate(() =>
              ['d-visit', 'd-date', 'visit-slot', 'd-memo'].map((id) => {
                const { x, y, width, height } = document.getElementById(id).getBoundingClientRect();
                return [x, y, width, height].map(Math.round).join(' ');
              }),
            );
          const before = await places();
          const map = tab.locator('#d-map');
          assert.equal(await map.evaluate((e) => e.classList.contains('unavailable')), false, at);
          fail();
          await tab.waitForSelector('#d-map.unavailable [role=status]');
          assert.deepEqual([await places(), (await map.boundingBox()).height], [before, 200], at);
          const moving = () => tab.evaluate(() => document.getAnimations().filter((a) => a.animationName?.startsWith('stamp-')).length);
          assert.equal(await tab.locator('.visit-stamp').isVisible(), false);
          await tab.click('#d-visit');
          await tab.waitForSelector('#d-visit[aria-pressed=true]');
          assert.equal((await moving()) > 0, !reducedMotion, at);
          assert.deepEqual(await places(), before, at);
          assert.match(await tab.locator('#record-status').innerText(), /^첫 방문 도장을 찍었어요.$/);
          const day = await tab.locator('#d-date').inputValue();
          assert.equal(await tab.locator('#visit-day').textContent(), day.replaceAll('-', '.'));
          // 도장을 눌러도 지워지지 않는다. 도장이 다 내려온 뒤 버튼으로 지운다.
          await tab.locator('.visit-stamp').click();
          assert.equal(await tab.locator('#d-visit').getAttribute('aria-pressed'), 'true');
          await tab.waitForTimeout(750);
          await tab.click('#d-visit');
          await tab.waitForSelector('#d-visit[aria-pressed=false]');
          assert.deepEqual([await places(), await tab.locator('.visit-stamp').isVisible()], [before, false], at);
          // 이미 다녀온 카페를 다시 열면 도장만 보이고 찍는 효과는 없다.
          await tab.locator('#visit-slot').click();
          await tab.waitForSelector('#d-visit[aria-pressed=true]');
          await tab.click('#d-close');
          await settle(tab);
          await rows(tab).first().click();
          assert.deepEqual([await tab.locator('.visit-stamp').isVisible(), await moving()], [true, 0], at);
          await tab.waitForTimeout(750);
          await tab.click('#d-visit');
          await tab.waitForSelector('#d-visit[aria-pressed=false]');
          // 빠르게 두 번 눌러도 한 번 찍힌다. 휴대폰은 두 번째 누름도 첫 번째로 세기도 한다.
          const button = await tab.locator('#d-visit').boundingBox();
          const press = (clickCount) => tab.mouse.click(button.x + button.width / 2, button.y + button.height / 2, { clickCount });
          for (const twice of [() => press(2), () => press(1).then(() => press(1))]) {
            // 지운 뒤 0.7초 동안은 누름을 받지 않는다.
            await tab.waitForTimeout(750);
            await twice();
            await settle(tab);
            assert.equal(await tab.locator('#d-visit').getAttribute('aria-pressed'), 'true', at);
            // 키보드로는 바로 지울 수 있다.
            await tab.locator('#d-visit').press('Enter');
            await tab.waitForSelector('#d-visit[aria-pressed=false]');
          }
          await tab.unroute(tiles);
        }
      },
      async 'quick pick turns sideways and ignores fast taps'(tab) {
        for (const reducedMotion of ['no-preference', 'reduce']) {
          await tab.emulateMedia({ reducedMotion });
          await tab.goto('about:blank');
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await tab.click('#quick-open');
          await tab.waitForTimeout(250);
          const step = () => tab.locator('#quick-step').innerText();
          const from = () => tab.locator('#quick-options').evaluate((e) => e.getAnimations().map((a) => new DOMMatrix(a.effect.getKeyframes()[0].transform).e));
          const wide = () => tab.locator('#quick').evaluate((e) => e.scrollWidth > e.clientWidth);
          const box = await tab.locator('#quick-options [data-key=decaf]').boundingBox();
          // 조금씩 다른 자리를 빠르게 누르면 브라우저가 두 번 누른 것으로 세지 않는다.
          for (let i = 0; i < 4; i++) await tab.mouse.click(box.x + 40 + i * 12, box.y + 10 + i * 6);
          assert.equal(await step(), '카페');
          await tab.waitForTimeout(350);
          assert.equal(await step(), '카페');
          const next = () => tab.locator('#quick-options [data-key=roastery]').evaluate((e) => e.click());
          await next();
          const ahead = (await from()).pop();
          assert.deepEqual([await step(), await wide()], ['도시', false]);
          // 이전으로 가는 동안 여러 번 눌러도 한 단계만 돌아간다.
          const behind = await tab.evaluate(async () => {
            for (let i = 0; i < 3; i++) document.querySelector('#quick-prev').click();
            while (document.querySelector('#quick-step').textContent === '도시') await new Promise(requestAnimationFrame);
            return document.querySelector('#quick-options').getAnimations().map((a) => new DOMMatrix(a.effect.getKeyframes()[0].transform).e).pop();
          });
          await settle(tab);
          assert.equal(await step(), '카페');
          if (reducedMotion === 'reduce') assert.deepEqual([ahead, behind], [undefined, undefined]);
          else assert(ahead > 0 && behind < 0, ahead + ' ' + behind);
          assert.equal(await tab.locator('#quick-options [data-key=roastery]').getAttribute('aria-pressed'), 'true');
        }
      },
      // 질문이 다 넘어왔으면(0.24초) 같은 자리를 이어 눌러도 받는다. 브라우저가 두 번 누름으로 세는 0.5초를 기다리지 않는다.
      async 'quick pick takes the next tap in the same place'(tab) {
        for (const width of [320, 390, 1440]) {
          await tab.setViewportSize({ width, height: 844 });
          for (const [gap, step] of [[100, '카페'], [400, '도시']]) {
            await tab.goto('about:blank');
            await tab.goto(base);
            await rows(tab).first().waitFor();
            await tab.click('#quick-open');
            await tab.waitForTimeout(300);
            await pressAgain(tab, false, await middle(tab.locator('#quick-options button').nth(1)), 2, gap);
            await settle(tab);
            assert.equal(await tab.locator('#quick-step').innerText(), step, width + ' ' + gap);
          }
        }
      },
      // 창 밖에 답이 더 있으면 화살표가 보이고, 끝까지 내리면 사라진다.
      async 'quick pick answers fit a small phone'(tab) {
        for (const [width, height] of [[320, 568], [390, 664]]) {
          await tab.setViewportSize({ width, height });
          await tab.goto('about:blank');
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await startQuick(tab);
          for (const [codes, answer] of [[COFFEES, 'decaf'], [EXTRAS, 'house_blend']]) {
            await tab.waitForSelector('.quick:not(.is-turning)');
            const answers = await tab.locator('#quick-options button').evaluateAll((all) => all.map((e) => [e.dataset.key, e.getBoundingClientRect().bottom <= innerHeight]));
            assert.deepEqual(answers, [...codes, ''].map((code) => [code, true]), width + 'x' + height);
            await tab.click('#quick-options [data-key="' + answer + '"]');
          }
        }
      },
      async 'quick pick shows when more is below'(tab) {
        for (const [width, height] of [[667, 375], [320, 568], [390, 844], [1440, 900]]) {
          await tab.setViewportSize({ width, height });
          await tab.goto('about:blank');
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await startQuick(tab);
          for (const key of ['decaf', '', ...placeKeys('서울/망원'), null]) {
            const at = [width, key].join(' ');
            await tab.waitForSelector('.quick:not(.is-turning)');
            const look = () =>
              tab.evaluate(() => {
                const quick = document.getElementById('quick');
                const actions = document.getElementById('quick-actions');
                const end = actions.hidden ? quick.getBoundingClientRect().bottom : actions.getBoundingClientRect().top;
                const answers = [...document.querySelectorAll('#quick-options button')].map((e) => e.getBoundingClientRect().bottom);
                const more = document.querySelector('#quick-down');
                const box = more.getBoundingClientRect();
                return [Math.max(...answers) > end + 10, more.getClientRects().length > 0 && box.bottom <= end + 1 && box.top > quick.getBoundingClientRect().top];
              });
            const [cut, told] = await look();
            assert.equal(told, cut, at);
            if (width === 667 && key === 'decaf') assert.equal(told, true);
            await tab.evaluate(() => (document.getElementById('quick').scrollTop = 9999));
            await settle(tab);
            assert.deepEqual(await look(), [false, false], at);
            if (key !== null) await tab.click('#quick-options [data-key="' + key + '"]');
          }
        }
      },
      // 화살표를 누르면 아래로 내려가기만 한다. 끝까지 빠르게 눌러도 가려져 있던 답이나 카페가 골라지지 않는다.
      async 'quick pick arrow only moves down'(tab) {
        const quick = () =>
          tab.evaluate(() => {
            const down = document.getElementById('quick-down')?.getBoundingClientRect() ?? document.querySelector('#quick-more .glyph').getBoundingClientRect();
            return {
              asked: document.getElementById('quick').open && document.getElementById('quick-step').textContent + document.getElementById('quick-hint').textContent,
              top: document.getElementById('quick').scrollTop,
              down: down.width && { x: down.x + down.width / 2, y: down.y + down.height / 2, width: down.width, height: down.height },
            };
          });
        let seen = 0;
        for (const reducedMotion of ['no-preference', 'reduce'])
          for (const [width, height] of [[320, 568], [390, 844], [667, 375], [1440, 900]]) {
            await tab.emulateMedia({ reducedMotion });
            await tab.setViewportSize({ width, height });
            await tab.goto('about:blank');
            await tab.goto(base);
            await rows(tab).first().waitFor();
            await startQuick(tab);
            for (const key of ['filter_coffee', '', '서울', 'all', null]) {
              const at = [reducedMotion, width, key].join(' ');
              await tab.waitForSelector('.quick:not(.is-turning)');
              const before = await quick();
              if (before.down) {
                seen++;
                assert(before.down.width >= 44 && before.down.height >= 44, at);
                const { x, y } = before.down;
                await tab.mouse.click(x, y);
                await tab.waitForTimeout(400);
                assert((await quick()).top > before.top, at);
                await tab.evaluate(() => (document.getElementById('quick').scrollTop = 0));
                await tab.waitForSelector('#quick-down');
                // 화살표가 사라진 직후까지 이어서 누른다. 컴퓨터가 바빠도 간격이 벌어지지 않게 화면 안에서 누른다.
                const widest = await tab.evaluate(async ({ x, y }) => {
                  const times = [];
                  const tap = () => times.push(performance.now()) && document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
                  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
                  for (let i = 0; i < 30 && !document.getElementById('quick-more').hidden; i++) {
                    tap();
                    await wait(120);
                  }
                  tap();
                  await wait(100);
                  tap();
                  return Math.max(...times.slice(1).map((at, i) => at - times[i]));
                }, { x, y });
                if (widest > 450) slowPresses.add(tab);
                // 잠시 뒤에는 그 자리의 답도 고를 수 있다.
                await tab.waitForTimeout(600);
                const after = await quick();
                assert.deepEqual([after.asked, after.down], [before.asked, 0], at);
              }
              if (key !== null) await tab.click('#quick-options [data-key="' + key + '"]');
            }
          }
        assert(seen >= 8, 'arrows ' + seen);
        // 키보드로도 내려가고, 화살표가 사라지면 초점은 마지막 답에 있다. Tab 으로 간 답은 화살표에 가리지 않는다.
        await tab.setViewportSize({ width: 667, height: 375 });
        await tab.goto('about:blank');
        await tab.goto(base);
        await rows(tab).first().waitFor();
        await tab.click('#quick-open');
        await tab.waitForSelector('.quick:not(.is-turning)');
        const count = await tab.locator('#quick-options button').count();
        for (let i = 0; i < count; i++) {
          await tab.keyboard.press('Tab');
          await settle(tab);
          const [covered, name] = await tab.evaluate(() => {
            const [a, b] = [document.activeElement, document.getElementById('quick-down')].map((e) => e.getBoundingClientRect());
            return [b.width > 0 && a.bottom > b.top + 1, document.activeElement.className];
          });
          assert.deepEqual([covered, name.includes('quick-option')], [false, true], 'tab ' + i);
        }
        await tab.evaluate(() => (document.getElementById('quick').scrollTop = 0));
        await tab.getByRole('button', { name: '아래로 더 보기' }).focus();
        for (let i = 0; i < 8 && (await tab.locator('#quick-down').isVisible()); i++) {
          await tab.keyboard.press('Enter');
          await settle(tab);
        }
        assert.equal(await tab.evaluate(() => document.activeElement === [...document.querySelectorAll('#quick-options button')].pop()), true);
        assert.equal(await tab.locator('#quick-step').innerText(), '커피');
      },
      // 화살표를 눌러 본 뒤 직접 끝까지 내렸으면 이어 누른 것이 아니다. 드러난 답을 바로 고를 수 있다.
      async 'an answer reached by scrolling counts at once'(tab) {
        await tab.setViewportSize({ width: 667, height: 375 });
        for (const reducedMotion of ['no-preference', 'reduce']) {
          await tab.emulateMedia({ reducedMotion });
          await tab.goto('about:blank');
          await tab.goto(base);
          await rows(tab).first().waitFor();
          await startQuick(tab);
          const { x, y } = await middle(tab.locator('#quick-down'));
          await tab.mouse.click(x, y);
          await tab.waitForTimeout(1000);
          assert((await tab.locator('#quick').evaluate((e) => e.scrollTop)) > 0);
          // 사람은 사라진 화살표의 자리를 바로 누를 수 있다. 화살표가 사라지는 순간에 누른다.
          const pressed = tab.evaluate(
            ({ x, y }) =>
              new Promise((done) => {
                const more = document.getElementById('quick-more');
                new MutationObserver((_, watch) => {
                  if (!more.hidden) return;
                  watch.disconnect();
                  setTimeout(() => {
                    const answer = document.elementFromPoint(x, y).closest('.quick-option');
                    answer?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
                    done(!!answer);
                  }, 100);
                }).observe(more, { attributes: true, attributeFilter: ['hidden'] });
              }),
            { x, y },
          );
          await tab.mouse.wheel(0, -1000);
          await tab.waitForFunction(() => document.getElementById('quick').scrollTop === 0);
          await tab.mouse.wheel(0, 2000);
          assert.equal(await pressed, true);
          await tab.locator('#quick-step').filter({ hasText: '카페' }).waitFor();
        }
      },
      // 창 바깥을 눌러 닫은 뒤에는 뒤 화면을 바로 누를 수 있다.
      async 'closing from outside leaves the page ready'(tab) {
        await tab.setViewportSize({ width: 390, height: 844 });
        await tab.goto(base);
        await rows(tab).first().waitFor();
        await tab.click('#quick-open');
        await tab.waitForTimeout(300);
        const { x, y, width, height } = await tab.locator('#tabs [data-tab=saved]').boundingBox();
        await tab.mouse.click(x + width / 2, y + height / 2);
        await closed(tab);
        await tab.mouse.click(x + width / 2, y + height / 2);
        await settle(tab);
        assert.equal(param(tab, 'tab'), 'saved');
      },
      // 창을 닫는 버튼을 빠르게 두 번 눌러도 뒤 화면은 눌리지 않는다. 잠시 뒤에 누르면 눌린다.
      async 'fast second tap does not reach the page'(tab) {
        const seen = () => tab.evaluate(() => [document.querySelector('#detail').hidden, document.querySelector('#dist-preview').hidden, location.search]);
        const hit = {};
        for (const [width, height] of [[390, 844], [667, 375], [1440, 900]])
          for (const id of ['quick-map', 'quick-close']) {
            await tab.setViewportSize({ width, height });
            await tab.goto('about:blank');
            await tab.goto(base);
            await rows(tab).first().waitFor();
            await startQuick(tab);
            for (const key of ['decaf', '', '서울', 'all']) await tab.click('#quick-options [data-key="' + key + '"]');
            await tab.waitForSelector('.quick:not(.is-turning)');
            const { x, y, width: w, height: h } = await tab.locator('#' + id).boundingBox();
            const tap = (dx = 0) => tab.mouse.click(x + w / 2 + dx, y + h / 2);
            await tap();
            await tab.waitForTimeout(90);
            const before = await seen();
            await tap(4);
            await settle(tab);
            const after = await seen();
            assert.deepEqual(after.slice(0, 2), [true, true], width + ' ' + id);
            assert.equal(after[2], before[2] || after[2], width + ' ' + id);
            await tab.waitForTimeout(600);
            await tap();
            await settle(tab);
            hit[id] = hit[id] || String(await seen()) !== String(after);
          }
        assert.equal(hit['quick-map'], true);
      },
      async 'total failure shows only retry'(tab) {
        await tab.route(/\/(api\/cafes|data\/.*)$/, (r) => r.fulfill({ status: 503, json: {} }));
        await tab.goto(base);
        const retry = tab.locator('#load-state a');
        await retry.waitFor();
        assert((await retry.boundingBox()).height >= 44);
        for (const s of ['#map', '.filters', '.tabs', '.search-line', '#quick-open'])
          assert.equal(await tab.locator(s).isVisible(), false, s);
        await tab.unroute(/\/(api\/cafes|data\/.*)$/);
        await retry.click();
        await rows(tab).first().waitFor();
        assert.equal(await tab.locator('#map').isVisible(), true);
      },
      async 'small fixes'(tab) {
        await tab.goto(base + '/?city=' + encodeURIComponent('부산') + '&tab=saved');
        await tab.waitForSelector('#empty:not([hidden])');
        assert.match(await tab.locator('#empty').innerText(), /아직 저장한 카페가 없어요[^]*전체 카페 둘러보기/);
        await tab.click('#city-row [data-key=서울]');
        assert.match(await tab.locator('#map-caption').innerText(), /^구나 숫자를 눌러/);
        await tab.click('[data-tab=all]');
        await rows(tab).first().click();
        assert.equal(await tab.locator('.detail-head').evaluate((e) => getComputedStyle(e).borderTopLeftRadius), '0px');
        const color = () => tab.locator('#record-status').evaluate((e) => getComputedStyle(e).color);
        await tab.click('#d-save');
        await settle(tab);
        const ok = await color();
        await tab.evaluate(() => {
          Storage.prototype.setItem = () => {
            throw new Error('full');
          };
        });
        await pause(tab);
        await tab.click('#d-save');
        await settle(tab);
        assert.match(await tab.locator('#record-status').innerText(), /저장하지 못했습니다/);
        assert.notEqual(await color(), ok);
      },
    };
    const touch = ['quick pick answers fit a small phone', 'near dots open with a finger', 'area row follows the city', 'large map keeps focus and controls', 'touch targets are 44px', 'back closes detail only', 'page scrolls over the small map'];
    const failed = [];
    const again = new Set();
    // 모두 한꺼번에 열면 페이지를 여는 데만 4초 넘게 걸려 시간 제한을 넘길 수 있다. 4개씩 돌린다.
    // 이어 누르기 검사는 대부분 기다리는 시간이라 옆에서 2개씩 따로 돌린다. 오래 걸리는 것부터 시작해 끝에 하나만 남지 않게 한다.
    const long = /^(quick pick (map|zooms|arrow)|closing the result|old results|a new quick pick|the page follows)/;
    const queue = Object.entries(checks).sort(([a], [b]) => long.test(b) - long.test(a));
    const presses = queue.filter(([name]) => name.startsWith('fast ') && /\d$/.test(name));
    const others = queue.filter((check) => !presses.includes(check));
    const work = async (queue) => {
      for (let next; (next = queue.shift()); ) {
        const [name, check] = next;
        const context = await browser.newContext({
          serviceWorkers: 'block',
          ...(touch.includes(name) || name.includes('finger taps')
            ? { viewport: { width: name === 'touch targets are 44px' ? 320 : 375, height: 780 }, hasTouch: true, isMobile: true }
            : { viewport: { width: 1280, height: 860 } }),
        });
        await context.route('**/*', (r) => {
          const url = r.request().url();
          if (url.endsWith('/api/cafes')) return r.fulfill({ json: { cafes: actual } });
          return url.startsWith(base) ? r.continue() : r.fulfill({ status: 204 });
        });
        const tab = await context.newPage();
        tab.setDefaultTimeout(6000);
        tab.on('pageerror', (e) => errors.push(name + ': ' + e.message));
        try {
          await check(tab);
          console.log('PASS', name);
        } catch (error) {
          if (slowPresses.has(tab) && !again.has(name)) {
            again.add(name);
            queue.push(next);
            console.log('AGAIN', name);
          } else {
            failed.push(name);
            console.error('FAIL', name, error.message);
          }
        }
        await context.close();
      }
    };
    await Promise.all([...Array(4).fill(others), ...Array(2).fill(presses)].map(work));
    assert.deepEqual(failed, []);
    assert.deepEqual(errors, []);
  }
  console.log(
    'PASS mobile, desktop, local records, multi-city, dynamic areas, URL and map links; accounts ' +
      (accounts ? 'enabled' : 'disabled'),
  );
} finally {
  await browser?.close();
  server.kill();
}
