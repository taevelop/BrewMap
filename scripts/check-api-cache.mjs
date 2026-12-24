import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sortCafes } from '../src/cafe-order.js';
import { cafeMapLinks, placeUrl } from '../src/place-links.js';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.test';
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'test';

const { GET: getCafes } = await import('../app/api/cafes/route.js');
const { FRESH_SECONDS, STALE_SECONDS } = await import('../app/api/public-cache.js');

const catalog = JSON.parse(await readFile('data/public-cafes.json', 'utf8'));
const cafeRow = (cafe) => ({
  ...cafe,
  naver_map_url: cafe.links.naver || null,
  kakao_map_url: cafe.links.kakao || null,
  google_map_url: null,
  cafe_capabilities: cafe.capabilities.map((id, index) => ({
    capability_id: id,
    confidence: index ? 'C' : 'B',
    verification_source: 'admin_verified',
    verified_at: index ? '2026-01-01' : '2026-12-22',
  })),
});
// 한 번에 500행씩 읽으므로 다음 쪽까지 읽는지도 본다.
const rows = [...catalog, ...catalog.map((cafe) => ({ ...cafe, id: cafe.id + '-copy' }))].map(cafeRow);

let requests = [];
let reply;
globalThis.fetch = async (url) => {
  requests.push(new URL(url));
  return reply(new URL(url));
};
console.error = () => {};
const call = async (handler, path) => {
  requests = [];
  const response = await handler(new Request('https://brewmap.test' + path));
  return { response, body: await response.json() };
};
const assertCached = (response) => {
  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get('vercel-cdn-cache-control'),
    `max-age=${FRESH_SECONDS}, stale-while-revalidate=${STALE_SECONDS}`,
  );
  assert.equal(response.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
  assert.equal(response.headers.get('set-cookie'), null);
};
const assertNotCached = (response) => {
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('vercel-cdn-cache-control'), null);
  assert.equal(response.headers.get('cdn-cache-control'), null);
  assert.equal(response.headers.get('etag'), null);
};

assert.equal(FRESH_SECONDS, 300);
assert.equal(FRESH_SECONDS + STALE_SECONDS, 3600);

reply = (url) => {
  const offset = Number(url.searchParams.get('offset'));
  return Response.json(rows.slice(offset, offset + Number(url.searchParams.get('limit'))));
};
const cafes = await call(getCafes, '/api/cafes');
assertCached(cafes.response);
assert(rows.length > 500);
assert.equal(requests.length, Math.floor(rows.length / 500) + 1);
assert(requests.every((url) => url.pathname === '/rest/v1/cafes' && url.searchParams.get('status') === 'eq.active'));
assert.equal(cafes.body.cafes.length, rows.length);
// DB 가 어떤 순서로 주든 첫 화면(app/page.jsx)과 같은 순서로 내보낸다.
const ids = (list) => list.map((cafe) => cafe.id);
assert.deepEqual(ids(cafes.body.cafes), ids(sortCafes(rows)));
rows.reverse();
assert.deepEqual(ids((await call(getCafes, '/api/cafes')).body.cafes), ids(cafes.body.cafes));
const first = catalog.find((cafe) => cafe.capabilities.length > 1 && cafe.links.naver);
assert.deepEqual(cafes.body.cafes.find((cafe) => cafe.id === first.id), {
  id: first.id,
  name: first.name,
  city: first.city,
  area: first.area,
  address: first.address,
  latitude: first.latitude,
  longitude: first.longitude,
  capabilities: first.capabilities,
  confidence: 'B',
  verifiedAt: '2026-12-22',
  source: 'admin_verified',
  status: 'active',
  links: { naver: first.links.naver, kakao: first.links.kakao || '#', google: '#' },
});

// 내용이 같으면 ETag 가 같고, 한 곳만 바뀌어도 달라져야 304 로 옛 목록이 남지 않는다.
const etag = cafes.response.headers.get('etag');
assert.match(etag, /^W\/"[\w-]{43}"$/);
assert.equal((await call(getCafes, '/api/cafes')).response.headers.get('etag'), etag);
const originalName = rows[0].name;
rows[0].name += ' 변경';
assert.notEqual((await call(getCafes, '/api/cafes')).response.headers.get('etag'), etag);
rows[0].name = originalName;
// 화면은 저장한 목록을 서버에 확인하고 쓴다. no-store 면 304 를 받지 못하고, 기본값이면 확인을 건너뛸 수 있다.
assert.match(await readFile('src/main.js', 'utf8'), /fetch\('\/api\/cafes' \+ \(hasAdminSurface \? '\?links=full' : ''\), \{ cache: 'no-cache'/);

// 검색 주소는 사용자 응답에서만 빠지고, 버튼이 여는 주소는 저장된 값을 모두 보낼 때와 같아야 한다.
for (const row of rows) {
  const search = encodeURIComponent('옛 검색어 ' + row.name);
  row.naver_map_url ||= 'https://map.naver.com/p/search/' + search;
  row.kakao_map_url ||= 'https://map.kakao.com/link/search/' + search;
  row.google_map_url ||= 'https://www.google.com/maps/search/?api=1&query=' + search;
}
const slim = (await call(getCafes, '/api/cafes')).body.cafes;
const full = await call(getCafes, '/api/cafes?links=full');
assertCached(full.response);
let placeLinks = 0;
const rowById = new Map(rows.map((row) => [row.id, row]));
full.body.cafes.forEach((cafe, index) => {
  const row = rowById.get(cafe.id);
  assert.deepEqual(cafe.links, { naver: row.naver_map_url, kakao: row.kakao_map_url, google: row.google_map_url });
  assert.deepEqual({ ...slim[index], links: null }, { ...cafe, links: null });
  assert.deepEqual(cafeMapLinks(slim[index]), cafeMapLinks(cafe));
  for (const [provider, url] of Object.entries(slim[index].links)) {
    if (url === '#') continue;
    assert(placeUrl(provider, url), url);
    placeLinks++;
  }
});
assert.equal(
  placeLinks,
  2 * catalog.flatMap((cafe) => Object.entries(cafe.links)).filter(([provider, url]) => placeUrl(provider, url)).length,
);

// 첫 쪽은 성공하고 다음 쪽이 실패해도 일부만 담긴 목록을 내보내지 않는다.
const pages = reply;
reply = (url) => (url.searchParams.get('offset') === '0' ? pages(url) : new Response('down', { status: 500 }));
const partial = await call(getCafes, '/api/cafes');
assert.equal(partial.response.status, 503);
assertNotCached(partial.response);

for (const failure of [
  () => new Response('down', { status: 500 }),
  () => Response.json({ message: 'not a list' }),
  () => Promise.reject(new Error('network')),
]) {
  reply = failure;
  const cafesFailed = await call(getCafes, '/api/cafes');
  assert.equal(cafesFailed.response.status, 503);
  assertNotCached(cafesFailed.response);
}

reply = () => Response.json([]);
assertNotCached((await call(getCafes, '/api/cafes')).response);

// 관리자와 저장 목록 응답에는 공유 캐시를 쓰지 않는다.
for (const path of [
  'admin/reports/route.js',
  'admin/session/route.js',
  'saved-cafes/route.js',
]) {
  assert.doesNotMatch(await readFile('app/api/' + path, 'utf8'), /public-cache|s-maxage|cdn-cache-control/i, path);
}

// 제보 검토는 관리자 인증을 거쳐 서버 키로만 읽고 바꾼다.
{
  process.env.BREWMAP_ADMIN_USER = 'admin';
  process.env.BREWMAP_ADMIN_PASSWORD = 'pass';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  const { GET, PATCH } = await import('../app/api/admin/reports/route.js');
  const id = '00000000-0000-4000-8000-000000000001';
  let sent = [];
  let result = [{ id }];
  globalThis.fetch = async (url, options) => {
    sent.push({ url: new URL(url), ...options });
    return Response.json(result);
  };
  const ask = async (handler, { password = 'pass', body } = {}) => {
    sent = [];
    const response = await handler(
      new Request('https://brewmap.test/api/admin/reports', {
        method: body ? 'PATCH' : 'GET',
        headers: { authorization: 'Basic ' + btoa('admin:' + password), 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      }),
    );
    assertNotCached(response);
    return response;
  };
  assert.equal((await ask(GET, { password: 'wrong' })).status, 401);
  assert.equal((await ask(PATCH, { password: 'wrong', body: { id, status: 'approved' } })).status, 401);
  assert.equal(sent.length, 0);
  assert.deepEqual(await (await ask(GET)).json(), { rows: result });
  assert.equal(sent[0].headers.apikey, 'service');
  for (const status of ['approved', 'rejected']) {
    assert.equal((await ask(PATCH, { body: { id, status } })).status, 200);
    assert.equal(sent[0].method, 'PATCH');
    assert.equal(sent[0].url.searchParams.get('status'), 'eq.pending');
    assert.equal(JSON.parse(sent[0].body).status, status);
  }
  result = [];
  assert.equal((await ask(PATCH, { body: { id, status: 'approved' } })).status, 409);
}

console.log('PASS public API cache headers, uncached errors, cafe response shape, admin report review');
