// 신호가 약하거나 끊긴 곳에서 여는 것과, 새 배포로 넘어가는 것을 실제 서비스 워커로 검사한다. npm run build 뒤에 실행한다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { chromium } from 'playwright';
import { sortCafes } from '../src/cafe-order.js';
import { flakyServer } from './flaky-server.mjs';
import { freePort } from './free-port.mjs';

const require = createRequire(import.meta.url);
const accounts = process.env.NEXT_PUBLIC_ENABLE_ACCOUNTS === 'true';
const appPort = await freePort();
// 검사마다 신호와 배포 상태가 달라, 동시에 도는 검사는 저마다 중계 서버를 쓴다. 주소가 다르면 서비스 워커와 저장소도 나뉜다.
const laneCount = 4;
// 광고 차단 프로그램이 서비스 워커를 바꾸는 PC 에서는 key.pem 과 cert.pem 이 든 폴더를 준다(docs/brewmap-2-release.md).
const tlsFolder = process.env.BREWMAP_TEST_TLS;
const tls = tlsFolder && {
  key: await readFile(path.join(tlsFolder, 'key.pem')),
  cert: await readFile(path.join(tlsFolder, 'cert.pem')),
};
const catalog = JSON.parse(await readFile('data/public-cafes.json', 'utf8'));
const app = spawn(
  process.execPath,
  [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(appPort)],
  { stdio: 'inherit', windowsHide: true },
);
let browser;

const opened = (page, timeout = 8000) => page.waitForSelector('#shell:not([inert]) #list .row', { timeout });
// 「더 보기」를 끝까지 눌러 목록에 나온 카페를 센다.
const listed = (page) =>
  page.evaluate(() => {
    while (!document.querySelector('#more').hidden) document.querySelector('#more').click();
    return document.querySelectorAll('#list .row').length;
  });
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

async function openLane() {
  const server = await flakyServer(appPort, tls);
  const base = `${tls ? 'https' : 'http'}://127.0.0.1:${server.port}`;
  const contexts = new Set();
  const lane = {
    base,
    server,
    async newContext(options = {}) {
      const context = await browser.newContext({ viewport: { width: 390, height: 664 }, ...options });
      contexts.add(context);
      await context.route((url) => url.origin !== base, (route) => route.fulfill({ status: 204 }));
      return context;
    },
    async visited(options) {
      const context = await lane.newContext(options);
      const page = await context.newPage();
      await page.goto(base);
      await opened(page);
      await saved(page);
      await until(page, () => Boolean(navigator.serviceWorker.controller), true);
      return { context, page };
    },
    async cutOff(context) {
      server.set('drop');
      await context.setOffline(true);
    },
    // 새 배포. 서비스 워커의 번호와 화면이 달라진다.
    deploy(build, extra = '') {
      server.rewrite = (url, body) => {
        if (url === '/service-worker.js') return body.toString().replace(/'brewmap-pwa-[^']+'/, `'brewmap-pwa-build-${build}'`);
        if (/^\/(\?|$)/.test(url)) return body.toString().replace('<html ', `<html data-build="${build}" `).replace('</head>', extra + '</head>');
        return body;
      };
    },
    async reset() {
      for (const context of contexts) await context.close();
      contexts.clear();
      server.cafes = catalog;
      server.rewrite = null;
      server.set('ok');
    },
  };
  await lane.reset();
  return lane;
}

// 글자가 있기만 한 것이 아니라 다른 것에 가려지지 않고 보이는 안내.
const seenNotes = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[role=status]')]
      .filter((e) => {
        const box = e.getBoundingClientRect();
        return e.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      })
      .map((e) => e.textContent)
      .join('\n'),
  );

// 화면에 보이고 눌리는 버튼과 그 자리. 안내가 나오거나 바뀔 때 움직이거나 가려지면 달라진다.
const pressable = (page, root) =>
  page.locator(root).evaluate((e) =>
    [...e.querySelectorAll('button, a, input')]
      .filter((b) => !b.closest('[role=status]'))
      .map((b) => [b, b.getBoundingClientRect()])
      .filter(([b, { x, y, width, height }]) => b.contains(document.elementFromPoint(x + width / 2, y + height / 2)))
      .map(([b, { x, y }]) => [b.id || b.className, Math.round(x), Math.round(y)].join(' ')),
  );
const recover = async (context, server) => {
  server.set('ok');
  await context.setOffline(true);
  await context.setOffline(false);
};
const settled = (page, selector) => page.locator(selector).evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));

// 새 목록에서 빠진, 목록 맨 앞의 카페.
const closed = sortCafes(catalog)[0];
const withoutClosed = catalog.filter((c) => c.id !== closed.id);
// 「새로 보기」로 새 목록이 열릴 때까지 기다린다. 다시 여는 사이의 빈 화면에도 닫은 카페가 없으므로 목록이 나왔는지 함께 본다.
const renewed = (page) =>
  page.waitForFunction(
    (id) => document.querySelector('#shell:not([inert]) #list .row') && !document.querySelector(`#list [data-id="${id}"]`),
    closed.id,
  );

const checks = {
  // 파일마다 17초씩 늦어 1분 넘게 걸리므로 먼저 시작한다.
  async 'late program files still open the page after the retry button'({ base, server, newContext }) {
    const late = await newContext({ serviceWorkers: 'block' });
    const tab = await late.newPage();
    server.set((url) => (url.startsWith('/_next/') && url.includes('.js') ? { delay: 17000 } : 'ok'));
    await tab.goto(base, { waitUntil: 'commit' });
    await note(tab).getByRole('link', { name: '다시 시도' }).waitFor({ timeout: 16500 });
    await tab.locator('#more').waitFor({ timeout: 60000 });
    assert.equal(await note(tab).isVisible(), false);
    await late.close();
  },
  async 'first visit is enough to open offline, with details and records'({ base, server, visited, cutOff }) {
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
    assert.equal(await listed(page), catalog.length);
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
  async 'a silent server opens the saved page in seconds'({ base, server, visited }) {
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
  async 'a new deployment and list changes reach returning visitors'({ base, server, visited, deploy }) {
    const { context, page } = await visited();
    deploy(2);
    assert.equal(await page.locator(`#list [data-id="${closed.id}"]`).count(), 1);
    server.cafes = withoutClosed;
    await page.goto(base);
    await opened(page);
    assert.equal(await mark(page), '2');
    assert.equal(await page.locator(`#list [data-id="${closed.id}"]`).count(), 0);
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
    assert.equal(await page.locator(`#list [data-id="${closed.id}"]`).count(), 1);
    server.set('ok');
    await context.setOffline(true);
    await context.setOffline(false);
    await note(page).getByRole('button', { name: '새로 보기' }).click({ timeout: 20000 });
    await renewed(page);
    assert.equal(await note(page).isVisible(), false);
    await context.close();
  },
  async 'a page is saved only with all of its files'({ base, visited, cutOff, deploy }) {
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
  async 'losing the signal while a new version installs keeps a page to open'({ base, server, visited, deploy }) {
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
  async 'admin and API responses are never saved'({ base, visited }) {
    // 로그인 정보를 주지 않으면 Chrome 이 관리자 화면에서 로그인 창을 띄우고 멈춘다. 틀린 정보라 401 화면이 그대로 나온다.
    const { context, page } = await visited({ httpCredentials: { username: 'x', password: 'x' } });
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
  async 'without a saved page the visitor still gets a retry button'({ base, server, visited, cutOff }) {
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
  ...Object.fromEntries([0, 1, 2].map((part) => [`every startup file that fails leads to a retry button (${part + 1}/3)`, async ({ base, server, newContext }) => {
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
    for (const file of [...files].sort().filter((_, i) => i % 3 === part)) {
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
  }])),
  async 'waiting is visible and long waits are explained'({ base, server, newContext }) {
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
  },
  async 'a late program without a list opens the saved list, not a file error'({ base, server, newContext }) {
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
  },
  async 'a missing design file leads to a retry button'({ base, server, newContext }) {
    // 디자인 파일이 오지 않으면 브라우저가 화면을 그리지 않는다. 그래도 15초 뒤에는 다시 시도가 나온다.
    const unstyled = await newContext({ serviceWorkers: 'block' });
    const blank = await unstyled.newPage();
    server.set((url) => (url.startsWith('/_next/') && url.includes('.css') ? 'hang' : 'ok'));
    await blank.goto(base, { waitUntil: 'commit' });
    await note(blank).getByRole('link', { name: '다시 시도' }).waitFor({ timeout: 20000 });
    server.set('ok');
    // 브라우저가 그 사이 파일을 다시 받아 스스로 열릴 수도 있다.
    await note(blank).getByRole('link', { name: '다시 시도' }).click({ timeout: 2000 }).catch(() => {});
    await opened(blank);
    await unstyled.close();
  },
  async 'an open cafe on a phone still shows that the list is old'({ base, server, visited }) {
    for (const [width, height] of [[320, 568], [390, 664], [844, 390]]) {
      const { context, page } = await visited({ viewport: { width, height } });
      // 그 사이 폐업한 카페를 저장본으로 연다.
      server.cafes = withoutClosed;
      server.set('hang');
      await page.goto(base + '/cafe/' + closed.id);
      await opened(page);
      assert.equal(await page.locator('#d-name').innerText(), closed.name);
      assert.match(await seenNotes(page), /저장해 둔 목록이라 최신 정보와 다를 수 있어요/, String(width));
      await page.fill('#d-memo', '창가 자리');
      const places = () => page.locator('#detail :is(button, a, input, textarea)').evaluateAll((all) => all.map((e) => JSON.stringify(e.getBoundingClientRect())));
      // 상세가 올라오는 움직임이 끝난 뒤의 자리와 비교한다.
      await page.locator('#detail').evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
      const before = await places();

      server.set('ok');
      await context.setOffline(true);
      await context.setOffline(false);
      const reload = page.locator('#detail-note').getByRole('button', { name: '새로 보기' });
      await reload.waitFor({ timeout: 20000 });
      assert.match(await seenNotes(page), /카페 정보가 바뀌었어요/, String(width));
      assert.deepEqual(await places(), before, 'buttons under the finger stay');
      const [note, button, close, detail] = await Promise.all(
        [page.locator('#detail-note'), reload, page.locator('#d-close'), page.locator('#detail')].map((l) => l.boundingBox()),
      );
      assert(button.width >= 44 && button.height >= 44, JSON.stringify(button));
      assert(note.x >= 0 && note.y >= 0 && note.x + note.width <= width, JSON.stringify(note));
      assert(note.y + note.height <= detail.y && detail.y <= close.y, JSON.stringify([note, detail]));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      // 쓰던 메모를 저장하고 최신 목록을 연다.
      await reload.click();
      await renewed(page);
      assert.match(await page.evaluate(() => localStorage.getItem('brewmap.guest.v2')), /창가 자리/);
      await context.close();
      server.cafes = catalog;
    }
  },
  async 'a list that always comes late is used after 새로 보기'({ base, server, visited }) {
    const { context, page } = await visited();
    server.cafes = withoutClosed;
    server.set((url) => (url === '/api/cafes' ? { delay: 6000 } : 'ok'));
    await page.goto(base);
    await opened(page);
    assert.equal(await page.locator(`#list [data-id="${closed.id}"]`).count(), 1);
    await note(page).getByRole('button', { name: '새로 보기' }).click();
    await page.waitForFunction(() => document.querySelector('#shell').inert);
    await opened(page);
    assert.equal(await page.locator(`#list [data-id="${closed.id}"]`).count(), 0);
    assert.equal(await listed(page), withoutClosed.length);
    await note(page).waitFor({ state: 'hidden' });
    await context.close();
  },
  async 'the note and 새로 보기 stay on top of the big map and the quick pick'({ base, server, visited }) {
    for (const [width, height] of [[320, 568], [390, 664], [844, 390], [1440, 900]]) {
      for (const [view, open] of [['#dist-map-wrap', '#map-expand-btn'], ['#quick', '#quick-open']]) {
        const at = `${view} ${width}`;
        const { context, page } = await visited({ viewport: { width, height } });
        server.cafes = withoutClosed;
        await page.click(open);
        await settled(page, view);
        const calm = await pressable(page, view);
        assert(calm.length >= 3, at + calm);
        server.set('hang');
        // 같은 주소를 다시 열면 열려 있던 큰 지도나 질문 창도 다시 열린다.
        await page.goto(base);
        await opened(page);
        await settled(page, view);
        assert.match(await seenNotes(page), /저장해 둔 목록이라 최신 정보와 다를 수 있어요/, at);
        assert.deepEqual(await pressable(page, view), calm, at);
        if (view === '#quick') {
          await page.locator('#quick-options button').nth(1).click();
          await page.waitForFunction(() => document.querySelector('#quick-step').textContent.startsWith('2'));
          await page.waitForSelector('#quick:not(.is-turning)');
        } else await page.click('#map-zoom-in');
        const before = await pressable(page, view);
        const seenMap = await page.locator('#dist-svg').getAttribute('viewBox');

        await recover(context, server);
        const reload = page.locator(view === '#quick' ? '#quick-note' : '#detail-note').getByRole('button', { name: '새로 보기' });
        await reload.waitFor({ timeout: 20000 });
        assert.match(await seenNotes(page), /카페 정보가 바뀌었어요/, at);
        assert.deepEqual(await pressable(page, view), before, at);
        const box = await reload.boundingBox();
        assert(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.y >= 0 && box.x + box.width <= width, at + JSON.stringify(box));
        await reload.click();
        await renewed(page);
        // 보던 자리와 고르던 답이 그대로다.
        if (view === '#quick') {
          assert.match(await page.locator('#quick-step').innerText(), /^2/, at);
          await page.click('#quick-prev');
          await page.waitForFunction(() => document.querySelector('#quick-step').textContent.startsWith('1'));
          assert.equal(await page.locator('#quick-options button').nth(1).getAttribute('aria-pressed'), 'true', at);
        } else {
          assert.equal(await page.locator('#dist-map-wrap').evaluate((e) => e.classList.contains('is-expanded')), true, at);
          assert.equal(await page.locator('#dist-svg').getAttribute('viewBox'), seenMap, at);
        }
        await context.close();
        server.cafes = catalog;
      }
    }
  },
  // 누르는 사이 연결됐다는 신호가 또 와도 버튼을 새로 만들지 않는다. 새로 만들면 손을 뗄 때 눌리지 않고 키보드 초점도 잃는다.
  async '새로 보기 keeps the press and the focus when the connection comes back again'({ base, server, visited }) {
    for (const [open, place] of [[null, '#load-state'], ['#map-expand-btn', '#detail-note'], ['#quick-open', '#quick-note']]) {
      const { context, page } = await visited();
      server.cafes = withoutClosed;
      if (open) await page.click(open);
      server.set('hang');
      await page.goto(base);
      await opened(page);
      await recover(context, server);
      const reload = page.locator(place).getByRole('button', { name: '새로 보기' });
      await reload.waitFor({ timeout: 20000 });
      const again = () =>
        page.evaluate(async () => {
          dispatchEvent(new Event('online'));
          await new Promise((done) => setTimeout(done, 100));
        });
      await again();
      await reload.focus();
      await again();
      assert.equal(await reload.evaluate((e) => e === document.activeElement), true, place + ' focus');
      const { x, y, width, height } = await reload.boundingBox();
      await page.mouse.move(x + width / 2, y + height / 2);
      await page.mouse.down();
      await again();
      await page.mouse.up();
      await renewed(page);
      await context.close();
      server.cafes = catalog;
    }
  },
  async 'a memo that cannot be saved is not lost by 새로 보기 in the quick pick'({ base, server, visited }) {
    const { context, page } = await visited();
    server.cafes = withoutClosed;
    server.set('hang');
    await page.goto(base);
    await opened(page);
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new Error('full');
      };
    });
    const id = await page.locator('#list .row').nth(1).getAttribute('data-id');
    await page.locator('#list .row').nth(1).click();
    await page.fill('#d-memo', '창가 자리');
    await page.click('#d-close');
    await page.locator('#detail').waitFor({ state: 'hidden' });
    await page.click('#quick-open');
    await recover(context, server);
    await page.locator('#quick-note').getByRole('button', { name: '새로 보기' }).click({ timeout: 20000 });
    await page.waitForTimeout(500);
    assert.match(await seenNotes(page), /메모를 저장하지 못해/);
    await page.click('#quick-close');
    await page.locator(`#list [data-id="${id}"]`).click();
    assert.equal(await page.locator('#d-memo').inputValue(), '창가 자리');
    await context.close();
  },
  async 'buttons on the list stay where they are when the note comes and goes'({ base, server, visited }) {
    for (const [width, height] of [[320, 568], [390, 664], [1440, 900]]) {
      const { context, page } = await visited({ viewport: { width, height } });
      const calm = await pressable(page, '.main-col');
      assert(calm.length > 8, String(calm));
      await context.setOffline(true);
      await note(page).filter({ hasText: '인터넷이 끊겼어요' }).waitFor();
      assert.deepEqual(await pressable(page, '.main-col'), calm, 'offline ' + width);
      await context.setOffline(false);
      await note(page).waitFor({ state: 'hidden' });
      server.cafes = withoutClosed;
      server.set('hang');
      await page.goto(base);
      await opened(page);
      assert.match(await seenNotes(page), /저장해 둔 목록이라/, String(width));
      assert.deepEqual(await pressable(page, '.main-col'), calm, 'saved ' + width);
      await recover(context, server);
      await note(page).getByRole('button', { name: '새로 보기' }).waitFor({ timeout: 20000 });
      assert.deepEqual(await pressable(page, '.main-col'), calm, 'outdated ' + width);
      await context.close();
      server.cafes = catalog;
    }
  },
  async 'a newer saved list wins over an older one received late'({ base, server, visited, deploy }) {
    const { context, page } = await visited();
    const shown = (id) => page.locator(`#list [data-id="${id}"]`).count();
    server.cafes = withoutClosed;
    server.set((url) => (url === '/api/cafes' ? { delay: 6000 } : 'ok'));
    await page.goto(base);
    await opened(page);
    await note(page).getByRole('button', { name: '새로 보기' }).waitFor({ timeout: 20000 });
    // 며칠 뒤 새 배포가 저장된다. 그 목록에서는 다른 카페가 빠졌다.
    const gone = sortCafes(catalog)[1];
    deploy(2);
    const { rewrite } = server;
    server.rewrite = (url, body) =>
      url === '/data/public-cafes.json' ? JSON.stringify(catalog.filter((c) => c.id !== gone.id)) : rewrite(url, body);
    server.set('ok');
    await page.goto(base);
    await saved(page, '2');
    await until(page, readStores, 'brewmap-pwa-build-2');
    server.set((url) => (url === '/api/cafes' ? 'hang' : 'ok'));
    await page.goto(base);
    await opened(page);
    assert.deepEqual([await shown(closed.id), await shown(gone.id)], [1, 0]);
    await context.close();
  },
  async 'losing the signal again while checking still says it is lost'({ base, server, visited }) {
    const { context, page } = await visited();
    server.set('hang');
    await page.goto(base, { waitUntil: 'commit' });
    await opened(page);
    await context.setOffline(true);
    await note(page).filter({ hasText: '인터넷이 끊겼어요' }).waitFor();
    server.requests.length = 0;
    await context.setOffline(false);
    for (let i = 0; i < 100 && !server.requests.includes('/api/cafes'); i++) await page.waitForTimeout(50);
    assert(server.requests.includes('/api/cafes'), 'no check after the signal came back');
    await context.setOffline(true);
    server.set('drop');
    await page.waitForTimeout(1500);
    assert.match(await note(page).innerText(), /인터넷이 끊겼어요/);
    await context.close();
  },
  ...(accounts && {
    async 'a failed account record keeps its explanation'({ base, server, newContext }) {
      const context = await newContext({ serviceWorkers: 'block' });
      await context.addInitScript(() =>
        localStorage.setItem('brewmap.authSession.v1', JSON.stringify({ accessToken: 'test', expiresAt: Date.now() + 600000 })),
      );
      const page = await context.newPage();
      await page.route('**/api/saved-cafes', (route) => route.fulfill({ json: { savedCafeIds: [] } }));
      server.set((url) => (url.startsWith('/rest/v1/') ? 500 : 'ok'));
      await page.goto(base);
      await opened(page);
      const explained = () => note(page).filter({ hasText: '방문과 메모를 불러오지 못했습니다' }).waitFor({ timeout: 3000 });
      await explained();
      await context.setOffline(true);
      await note(page).filter({ hasText: '인터넷이 끊겼어요' }).waitFor();
      await context.setOffline(false);
      await explained();
      await context.close();
    },
  }),
};

const lanes = [];
try {
  for (let i = 0; i < 60; i++) {
    if (await fetch(`http://127.0.0.1:${appPort}`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  browser = await chromium.launch({
    channel: process.env.BREWMAP_BROWSER || 'chrome',
    headless: true,
    args: tls ? ['--ignore-certificate-errors'] : [],
  });
  for (let i = 0; i < laneCount; i++) lanes.push(await openLane());
  const waiting = Object.entries(checks);
  const failed = [];
  await Promise.all(lanes.map(async (lane) => {
    while (waiting.length) {
      const [name, check] = waiting.shift();
      const start = Date.now();
      const took = () => ((Date.now() - start) / 1000).toFixed(1) + 's';
      try {
        await check(lane);
        console.log('PASS', name, took());
      } catch (error) {
        failed.push(name);
        console.error('FAIL', name, took(), error.stack);
      }
      await lane.reset();
    }
  }));
  assert.deepEqual(failed, []);
} finally {
  await browser?.close();
  for (const lane of lanes) await lane.server.close();
  app.kill();
}
