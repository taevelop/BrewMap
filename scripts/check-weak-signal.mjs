// 신호가 약하거나 끊긴 곳에서 여는 것과, 새 배포로 넘어가는 것을 실제 서비스 워커로 검사한다. npm run build 뒤에 실행한다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { chromium } from 'playwright';
import { sortCafes } from '../src/cafe-order.js';
import { flakyServer } from './flaky-server.mjs';

const require = createRequire(import.meta.url);
const appPort = 37184;
const port = 37185;
// 광고 차단 프로그램이 서비스 워커를 바꾸는 PC 에서는 key.pem 과 cert.pem 이 든 폴더를 준다(docs/brewmap-2-release.md).
const tlsFolder = process.env.BREWMAP_TEST_TLS;
const tls = tlsFolder && {
  key: await readFile(path.join(tlsFolder, 'key.pem')),
  cert: await readFile(path.join(tlsFolder, 'cert.pem')),
};
const base = `${tls ? 'https' : 'http'}://127.0.0.1:${port}`;
const catalog = JSON.parse(await readFile('data/public-cafes.json', 'utf8'));
const app = spawn(
  process.execPath,
  [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(appPort)],
  { stdio: 'inherit', windowsHide: true },
);
let server;
let browser;

async function newContext(options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 664 }, ...options });
  await context.route((url) => url.origin !== base, (route) => route.fulfill({ status: 204 }));
  return context;
}

const opened = (page, timeout = 8000) => page.waitForSelector('#shell:not([inert]) #list .row', { timeout });
const note = (page) => page.locator('#load-state');
const mark = (page) => page.evaluate(() => document.documentElement.dataset.build || '1');

// waitForFunction 은 비동기 함수의 답을 기다리지 않아 직접 되풀이한다.
async function until(page, read, expected) {
  let value;
  for (let i = 0; i < 100; i++) {
    value = await page.evaluate(read);
    if (value === expected) return;
    await page.waitForTimeout(150);
  }
  assert.equal(value, expected);
}

const readSavedBuild = async () => {
  const response = await caches.match('/');
  return response ? (await response.text()).match(/data-build="(\d+)"/)?.[1] || '1' : null;
};
const readStores = async () => (await caches.keys()).filter((key) => key.startsWith('brewmap-')).join();
// 화면과 파일이 저장될 때까지 기다린다.
const saved = (page, build = '1') => until(page, readSavedBuild, build);

async function visited() {
  const context = await newContext();
  const page = await context.newPage();
  await page.goto(base);
  await opened(page);
  await saved(page);
  await until(page, () => Boolean(navigator.serviceWorker.controller), true);
  return { context, page };
}

async function cutOff(context) {
  server.set('drop');
  await context.setOffline(true);
}

// 새 배포. 서비스 워커의 번호와 화면이 달라진다.
function deploy(build, extra = '') {
  server.rewrite = (url, body) => {
    if (url === '/service-worker.js') return body.toString().replace(/'brewmap-pwa-[^']+'/, `'brewmap-pwa-build-${build}'`);
    if (/^\/(\?|$)/.test(url)) return body.toString().replace('<html ', `<html data-build="${build}" `).replace('</head>', extra + '</head>');
    return body;
  };
}

const checks = {
  async 'first visit is enough to open offline, with details and records'() {
    const { context, page } = await visited();
    const cafe = catalog[700];
    await page.goto(base + '/?cafe=' + cafe.id);
    await page.click('#d-save');
    await page.click('#d-visit');
    await page.fill('#d-memo', '창가 자리');
    await page.click('#d-memo-save');
    const records = await page.evaluate(() => localStorage.getItem('brewmap.guest.v2'));
    assert.match(records, /창가 자리/);

    await cutOff(context);
    await page.goto(base);
    await opened(page);
    assert.match(await note(page).innerText(), /인터넷이 끊겼어요/);
    assert.match(await page.locator('#more').innerText(), new RegExp(' / ' + catalog.length + '$'));
    // 공유 주소로 열어도 상세가 나오고 기록이 그대로다.
    await page.goto(base + '/cafe/' + cafe.id);
    await opened(page);
    assert.equal(await page.locator('#d-name').innerText(), cafe.name);
    assert.equal(await page.locator('#d-memo').inputValue(), '창가 자리');
    assert.equal(await page.evaluate(() => localStorage.getItem('brewmap.guest.v2')), records);

    server.set('ok');
    await context.setOffline(false);
    await note(page).waitFor({ state: 'hidden' });
    // 보고 있던 화면에서 끊기면 알리고, 돌아오면 지운다.
    await context.setOffline(true);
    await note(page).filter({ hasText: '지금 보이는 카페는 계속 볼 수 있어요' }).waitFor();
    await context.setOffline(false);
    await note(page).waitFor({ state: 'hidden' });
    await context.close();
  },
  async 'a silent server opens the saved page in seconds'() {
    const { context, page } = await visited();
    server.set('hang');
    const start = Date.now();
    await page.goto(base, { waitUntil: 'commit' });
    assert(Date.now() - start >= 2900, 'the new page gets three seconds');
    await opened(page);
    assert(Date.now() - start < 7000, 'took ' + (Date.now() - start));
    assert.match(await note(page).innerText(), /연결이 약해요/);
    await context.close();
  },
  async 'a new deployment and list changes reach returning visitors'() {
    const { context, page } = await visited();
    deploy(2);
    // 목록 맨 앞에 보이는 카페를 닫는다.
    const closed = sortCafes(catalog)[0].id;
    assert.equal(await page.locator(`#list [data-id="${closed}"]`).count(), 1);
    server.cafes = catalog.filter((c) => c.id !== closed);
    await page.goto(base);
    await opened(page);
    assert.equal(await mark(page), '2');
    assert.equal(await page.locator(`#list [data-id="${closed}"]`).count(), 0);
    await saved(page, '2');
    await until(page, readStores, 'brewmap-pwa-build-2');

    // 늦은 화면은 저장본으로 열지만, 뒤에서 마저 받아 다음에 쓴다.
    deploy(3);
    server.set((url) => (/^\/(\?|$)/.test(url) ? { delay: 4000 } : 'ok'));
    await page.goto(base);
    await opened(page);
    assert.equal(await mark(page), '2');
    await saved(page, '3');
    server.set('hang');
    await page.goto(base);
    await opened(page);
    assert.equal(await mark(page), '3');

    // 저장해 둔 목록에는 닫은 카페가 남아 있다. 연결되면 알리고, 누르면 최신 목록이 된다.
    assert.equal(await page.locator(`#list [data-id="${closed}"]`).count(), 1);
    server.set('ok');
    await context.setOffline(true);
    await context.setOffline(false);
    await note(page).getByRole('button', { name: '새로 보기' }).click({ timeout: 20000 });
    await page.waitForFunction((id) => !document.querySelector(`#shell[inert], #list [data-id="${id}"]`), closed);
    assert.equal(await note(page).isVisible(), false);
    await context.close();
  },
  async 'a page is saved only with all of its files'() {
    const { context, page } = await visited();
    deploy(2, '<script async src="/_next/static/chunks/missing.js"></script>');
    await page.goto(base);
    await opened(page);
    assert.equal(await mark(page), '2');
    await until(page, readStores, 'brewmap-pwa-build-2');
    await saved(page, '1');
    await cutOff(context);
    await page.goto(base);
    await opened(page);
    assert.equal(await mark(page), '1');
    await context.close();
  },
  async 'losing the signal while a new version installs keeps a page to open'() {
    const { context, page } = await visited();
    deploy(2);
    let installing = false;
    server.set((url) => {
      if (url === '/service-worker.js') installing = true;
      return installing && url !== '/service-worker.js' ? 'drop' : 'ok';
    });
    await page.goto(base);
    await opened(page);
    await until(page, readStores, 'brewmap-pwa-build-2');
    server.set('hang');
    const start = Date.now();
    await page.goto(base, { waitUntil: 'commit' });
    await opened(page);
    assert(Date.now() - start < 7000, 'took ' + (Date.now() - start));
    await context.close();
  },
  async 'admin and API responses are never saved'() {
    const { context, page } = await visited();
    await page.evaluate(async () => {
      for (const url of ['/api/cafes', '/api/admin/session', '/admin']) await fetch(url);
    });
    await page.goto(base + '/admin').catch(() => {});
    await page.goto(base);
    await opened(page);
    const paths = await page.evaluate(async () => {
      const all = await Promise.all((await caches.keys()).map(async (key) => (await caches.open(key)).keys()));
      return all.flat().map((request) => new URL(request.url).pathname);
    });
    assert(paths.includes('/data/public-cafes.json'));
    assert.deepEqual(paths.filter((p) => /^\/(api|admin)/.test(p)), []);
    await context.close();
  },
  async 'without a saved page the visitor still gets a retry button'() {
    const { context, page } = await visited();
    await page.evaluate(async () => Promise.all((await caches.keys()).map((key) => caches.delete(key))));
    await cutOff(context);
    await page.goto(base);
    const retry = page.getByRole('link', { name: '다시 시도' });
    await retry.waitFor();
    server.set('ok');
    await context.setOffline(false);
    await retry.click();
    await opened(page);
    await context.close();
  },
  async 'every startup file that fails leads to a retry button'() {
    const first = await newContext({ serviceWorkers: 'block' });
    const probe = await first.newPage();
    const files = new Set();
    probe.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/_next/')) files.add(pathname);
    });
    await probe.goto(base);
    await opened(probe);
    await first.close();
    assert(files.size >= 8, String(files.size));
    for (const file of files) {
      const context = await newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();
      let loads = 0;
      page.on('request', (request) => {
        if (request.isNavigationRequest()) loads += 1;
      });
      server.set((url) => (url.startsWith(file) ? 'drop' : 'ok'));
      await page.goto(base);
      const retry = page.getByRole('link', { name: '다시 시도' });
      await retry.waitFor({ timeout: 5000 }).catch(() => assert.fail('no retry button without ' + file));
      // React 가 화면을 바꾼 뒤에도 같은 안내가 남아야 한다.
      await page.waitForTimeout(1500);
      assert.match(await page.locator('body').innerText(), /필요한 파일을 받지 못했어요[^]*다시 시도/, file);
      assert.equal(loads, 1, file + ' reloads by itself');
      server.set('ok');
      // 브라우저가 그 사이 파일을 다시 받아 스스로 열릴 수도 있다.
      await retry.click({ timeout: 2000 }).catch(() => {});
      await opened(page);
      assert.equal(await note(page).isVisible(), false, file);
      await context.close();
    }
  },
  async 'waiting is visible and long waits are explained'() {
    const context = await newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    const opacity = () => page.locator('.search-line').evaluate((e) => Number(getComputedStyle(e).opacity));
    server.set((url) => (url === '/api/cafes' ? { delay: 7000 } : 'ok'));
    await page.goto(base, { waitUntil: 'commit' });
    await page.locator('#list .row').first().waitFor();
    assert.equal(await opacity(), 1);
    await note(page).filter({ hasText: '불러오는 중' }).waitFor({ timeout: 2000 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.search-line')).opacity < 0.5);
    await note(page).filter({ hasText: '연결이 느려요' }).waitFor({ timeout: 6000 });
    await opened(page);
    assert.equal(await opacity(), 1);
    assert.equal(await note(page).isVisible(), false);
    await context.close();

    // 프로그램 파일이 끝내 오지 않으면 15초 뒤에 다시 시도를 권하고, 늦게라도 오면 그대로 연다.
    const late = await newContext({ serviceWorkers: 'block' });
    const tab = await late.newPage();
    server.set((url) => (url.startsWith('/_next/') && url.includes('.js') ? { delay: 17000 } : 'ok'));
    await tab.goto(base, { waitUntil: 'commit' });
    await note(tab).getByRole('link', { name: '다시 시도' }).waitFor({ timeout: 16500 });
    await tab.locator('#more').waitFor({ timeout: 60000 });
    assert.equal(await note(tab).isVisible(), false);
    await late.close();

    // 프로그램이 늦게 시작되고 목록도 오지 않으면, 파일을 못 받았다는 안내 없이 저장해 둔 목록으로 연다.
    const slow = await newContext({ serviceWorkers: 'block' });
    const waiting = await slow.newPage();
    await waiting.addInitScript(() => {
      window.notes = new Set();
      setInterval(() => window.notes.add(document.getElementById('load-state')?.textContent), 50);
    });
    server.set((url) => (url === '/api/cafes' ? 'hang' : url.startsWith('/_next/') && url.includes('.js') ? { delay: 3000 } : 'ok'));
    await waiting.goto(base, { waitUntil: 'commit' });
    await opened(waiting, 40000);
    await note(waiting).filter({ hasText: '저장해 둔 목록' }).waitFor();
    assert.doesNotMatch(await waiting.evaluate(() => [...window.notes].join()), /받지 못했어요/);
    await slow.close();

    // 디자인 파일이 오지 않으면 브라우저가 화면을 그리지 않는다. 그래도 15초 뒤에는 다시 시도가 나온다.
    const unstyled = await newContext({ serviceWorkers: 'block' });
    const blank = await unstyled.newPage();
    server.set((url) => (url.startsWith('/_next/') && url.includes('.css') ? 'hang' : 'ok'));
    await blank.goto(base, { waitUntil: 'commit' });
    await note(blank).getByRole('link', { name: '다시 시도' }).waitFor({ timeout: 20000 });
    server.set('ok');
    await note(blank).getByRole('link', { name: '다시 시도' }).click();
    await opened(blank);
    await unstyled.close();
  },
};

try {
  server = await flakyServer(port, appPort, tls);
  for (let i = 0; i < 60; i++) {
    if (await fetch(`http://127.0.0.1:${appPort}`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  browser = await chromium.launch({
    channel: process.env.BREWMAP_BROWSER || 'chrome',
    headless: true,
    args: tls ? ['--ignore-certificate-errors'] : [],
  });
  const failed = [];
  for (const [name, check] of Object.entries(checks)) {
    server.cafes = catalog;
    server.rewrite = null;
    server.set('ok');
    try {
      await check();
      console.log('PASS', name);
    } catch (error) {
      failed.push(name);
      console.error('FAIL', name, error.stack);
    }
    for (const context of browser.contexts()) await context.close();
  }
  assert.deepEqual(failed, []);
} finally {
  await browser?.close();
  await server?.close();
  app.kill();
}
