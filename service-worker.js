// __BUILD_ID__ 는 scripts/sync-public.mjs 가 커밋 번호로 바꾼다. 배포가 바뀌면 예전 저장소가 지워진다.
const CACHE_NAME = 'brewmap-pwa-__BUILD_ID__';
const CARRIED_HEADER = 'x-brewmap-carried';
const CATALOG = '/data/public-cafes.json';
// 저장본이 있으면 새 응답을 3초까지만 기다린다. 왕복에 0.4초가 걸리는 느린 연결도 첫 응답은 왕복 네 번, 약 1.6초라
// 답이 오는 연결에서는 새 화면이 먼저 나온다. 저장본을 준 뒤에도 새 화면은 계속 받아 다음에 쓴다.
const SAVED_WAIT = 3000;
// 저장본도 없으면 30초 뒤에 포기하고 이유를 알린다.
const GIVE_UP = 30000;
// 오프라인에서도 여는 화면. 화면이 쓰는 파일과 카페 목록을 모두 저장했을 때만 저장한다.
const PAGES = ['/', '/retro'];
// 큰 앱 아이콘(512)은 설치할 때만 쓰이고 그때는 연결되어 있어 미리 받지 않는다.
const APP_SHELL = [
  '/favicon.ico',
  '/favicon.svg',
  '/favicon-16x16.png',
  '/favicon-32x32.png',
  '/apple-touch-icon.png',
  '/android-chrome-192x192.png',
  '/assets/brewmap-brand-icon.svg',
  '/assets/brewmap-detail-pin.svg',
  '/assets/brewmap-cafe-marker.svg',
  '/assets/brewmap-cafe-marker-selected.svg',
  '/manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    precacheAppShell()
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    replaceOldCaches()
      .then(() => self.clients.claim()),
  );
});

async function replaceOldCaches() {
  const oldKeys = (await caches.keys()).filter((key) => key.startsWith('brewmap-pwa-') && key !== CACHE_NAME);
  await Promise.all(oldKeys.map(async (key) => {
    await carryStaticFiles(key).catch(() => {});
    await carryPages(key).catch(() => {});
    await caches.delete(key);
  }));
}

// 설치하는 동안 신호가 끊겨 새 화면을 저장하지 못했으면 예전 화면과 목록이라도 남긴다.
// activate 가 끝날 때까지 화면이 열리지 않으므로 여기서는 새로 받지 않고, 옮긴 파일만으로 온전할 때만 남긴다.
async function carryPages(oldKey) {
  const [oldCache, cache] = await Promise.all([caches.open(oldKey), caches.open(CACHE_NAME)]);
  const oldList = await oldCache.match(CATALOG);
  if (oldList && !(await cache.match(CATALOG))) await cache.put(CATALOG, oldList);
  await Promise.all(PAGES.map(async (path) => {
    const response = await oldCache.match(path);
    if (response && !(await cache.match(path))) await storePage(path, response, () => Response.error()).catch(() => {});
  }));
}

// 배포 직후 화면의 JS·CSS 는 예전 서비스 워커가 예전 저장소에 넣는다. 바로 오프라인이 되어도 열리도록 옮긴다.
// 옮긴 뒤 다시 받지 않은 파일은 표시가 남아 있어 다음 배포 때 버려진다.
async function carryStaticFiles(oldKey) {
  const [oldCache, cache] = await Promise.all([caches.open(oldKey), caches.open(CACHE_NAME)]);
  const requests = (await oldCache.keys()).filter((request) => new URL(request.url).pathname.startsWith('/_next/static/'));
  await Promise.all(requests.map(async (request) => {
    const response = await oldCache.match(request);
    if (!response || response.headers.has(CARRIED_HEADER) || await cache.match(request)) return;
    const headers = new Headers(response.headers);
    headers.set(CARRIED_HEADER, '1');
    await cache.put(request, new Response(await response.blob(), { status: response.status, headers }));
  }));
}

function responseContentType(response) {
  return response.headers.get('content-type')?.toLowerCase() || '';
}

function isHtmlResponse(response) {
  return responseContentType(response).includes('text/html');
}

async function isVercelLoginResponse(response) {
  if (!isHtmlResponse(response)) return false;

  const body = await response.clone().text().catch(() => '');
  return /<title>\s*Login [–-] Vercel\s*<\/title>/i.test(body) || body.includes('data-dpl-id=');
}

async function shouldCacheResponse(request, response) {
  if (!response || !response.ok) return false;
  if (await isVercelLoginResponse(response)) return false;

  const requestUrl = new URL(request.url, self.location.origin);
  if (isHtmlResponse(response)) return PAGES.includes(requestUrl.pathname);

  return true;
}

async function precacheAppShell() {
  const cache = await caches.open(CACHE_NAME);

  await Promise.all(['/', ...APP_SHELL].map(async (url) => {
    try {
      // 배포마다 다시 받으므로, 바뀌지 않은 파일은 서버가 304 로만 답하게 한다.
      const request = new Request(url, { cache: 'no-cache' });
      const response = await fetch(request);
      if (!(await shouldCacheResponse(request, response))) return;
      if (url === '/') await storePage(url, response);
      else await cache.put(url, response);
    } catch {
      // A protected or offline asset should not block service worker activation.
    }
  }));
}

async function cacheFreshResponse(request, response) {
  if (!(await shouldCacheResponse(request, response))) return response;
  const copy = response.clone();
  caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
  return response;
}

// 화면에 적힌 파일과, 그 파일 안에 이름이 적힌 나머지 프로그램 파일까지 모두 저장한다.
// 파일 이름은 내용에 따라 정해지므로 이름이 같으면 이미 저장한 것을 쓴다. 하나라도 받지 못하면 실패한다.
async function storeFiles(cache, urls, seen, getFile) {
  await Promise.all(urls.map(async (url) => {
    if (seen.has(url)) return;
    seen.add(url);
    let response = await cache.match(url, { ignoreSearch: true });
    if (!response || response.headers.has(CARRIED_HEADER)) {
      const fresh = await getFile(url);
      if (fresh.ok && !isHtmlResponse(fresh)) {
        await cache.put(url, fresh.clone());
        response = fresh;
      }
    }
    if (!response) throw new Error(`Missing ${url}`);
    if (!/\.js(\?|$)/.test(url)) return;
    const names = (await response.text()).match(/static\/chunks\/[\w.~-]+\.(?:js|css)/g) || [];
    await storeFiles(cache, names.map((name) => '/_next/' + name), seen, getFile);
  }));
}

// 새 화면에 예전 프로그램이 섞이지 않도록, 화면은 파일을 모두 저장한 뒤 마지막에 바꾼다.
async function storePage(path, response, getFile = (url) => fetch(url).catch(() => Response.error())) {
  const cache = await caches.open(CACHE_NAME);
  const html = await response.clone().text();
  const saved = await cache.match(path);
  if (saved && (await saved.text()) === html) return;
  // noModule 파일은 오래된 브라우저만 받는다.
  const urls = html.replace(/<script[^>]*nomodule[^>]*>/gi, '').match(/\/_next\/static\/[^"'\\\s<>]+\.(?:js|css)[^"'\\\s<>]*/g) || [];
  await storeFiles(cache, [CATALOG, ...new Set(urls)], new Set(), getFile);
  await cache.put(path, response);
}

// 주소의 검색 조건을 뺀 경로로 저장해, 어떤 조건으로 열어도 저장한 화면이 나오게 한다.
async function refreshCachedPage(request, response) {
  const { pathname } = new URL(request.url);
  if (!PAGES.includes(pathname) || response.redirected) return;
  if (!isHtmlResponse(response) || !(await shouldCacheResponse(request, response))) return;
  await storePage(pathname, response);
}

function after(ms, next) {
  return new Promise((resolve) => setTimeout(resolve, ms)).then(next);
}

// 새 응답이 먼저다. 실패하거나 SAVED_WAIT 안에 오지 않으면 저장본을 쓴다.
async function freshOrSaved(fresh, findSaved, giveUp) {
  try {
    return await Promise.race([
      fresh,
      after(SAVED_WAIT, async () => (await findSaved()) || fresh),
      after(GIVE_UP, giveUp),
    ]);
  } catch {
    return (await findSaved()) || giveUp();
  }
}

function networkFirst(request) {
  return freshOrSaved(
    fetch(request).then((response) => cacheFreshResponse(request, response)),
    () => caches.match(request),
    () => Response.error(),
  );
}

// 이름이 내용에 따라 정해지는 파일(immutable)은 바뀌지 않으므로 저장본을 바로 쓴다.
async function programFile(request) {
  const saved = await caches.match(request, { ignoreSearch: true });
  return saved?.headers.get('cache-control')?.includes('immutable') ? saved : networkFirst(request);
}

function openPage(event) {
  const { request } = event;
  const { pathname } = new URL(request.url);
  let stored;
  const fresh = fetch(request).then((response) => {
    stored = refreshCachedPage(request, response.clone()).catch(() => {});
    return response;
  });
  event.waitUntil(fresh.then(() => stored).catch(() => {}));
  let failed = false;
  fresh.catch(() => {
    failed = true;
  });
  return freshOrSaved(
    fresh,
    async () => {
      if (PAGES.includes(pathname)) return caches.match(pathname);
      return failed ? caches.match('/') : undefined;
    },
    offlinePage,
  );
}

// 저장한 화면이 없을 때. 설치한 앱에는 새로고침 버튼이 없어 다시 시도할 방법을 준다.
function offlinePage() {
  return new Response(
    '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
      '<title>브루맵</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;margin:20vh auto 0;max-width:20em;padding:0 20px;word-break:keep-all}' +
      'a{display:inline-block;padding:10px 18px;border:1px solid;border-radius:99px;color:inherit;font-weight:600;text-decoration:none}</style>' +
      '<h1>브루맵을 열지 못했어요</h1><p>인터넷이 끊겼거나 연결이 약해요. 연결을 확인한 뒤 다시 시도해 주세요.</p>' +
      '<a href="" onclick="location.reload();return false">다시 시도</a>',
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const requestUrl = new URL(request.url);

  if (request.method !== 'GET' || requestUrl.origin !== self.location.origin) return;

  if (requestUrl.pathname === '/admin' || requestUrl.pathname.startsWith('/admin/') || requestUrl.pathname === '/admin.html' || requestUrl.pathname.startsWith('/api/')) {
    return;
  }

  if (request.mode === 'navigate') {
    // 공유 주소의 화면은 /?cafe=ID 로 넘기는 일만 한다(app/cafe). 여기서 바로 넘기면 오프라인에서도 상세가 열린다.
    const [, sharedId] = requestUrl.pathname.match(/^\/cafe\/([^/]+)\/?$/) || [];
    event.respondWith(sharedId ? Response.redirect('/?cafe=' + sharedId) : openPage(event));
    return;
  }

  if (requestUrl.pathname.endsWith('/data/seed-cafes.csv') || requestUrl.pathname === CATALOG) {
    event.respondWith(networkFirst(request));
    return;
  }

  if (['script', 'style', 'worker'].includes(request.destination)) {
    event.respondWith(programFile(request));
    return;
  }

  event.respondWith(
    caches.match(request)
      .then((cached) => cached || fetch(request).then((response) => cacheFreshResponse(request, response))),
  );
});
