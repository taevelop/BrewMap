// 검색·공유 노출 검사. npm run build 뒤에 실행한다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import catalog from '../data/public-cafes.json' with { type: 'json' };
import { shareCafe, siteCardDescription, siteDescription, siteTitle } from '../src/share-card.js';
import { drawable, fitName } from '../src/share-image.js';
import { siteUrl } from '../src/site.js';
import { freePort } from './free-port.mjs';

const require = createRequire(import.meta.url);
const port = await freePort();
const server = spawn(
  process.execPath,
  [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(port)],
  { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true },
);

const get = (path, host = 'www.brewmapkr.com', userAgent = 'check-seo') => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port, path, headers: { host, 'user-agent': userAgent }, timeout: 5000 }, (res) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('error', reject);
    res.on('end', () => {
      const body = Buffer.concat(chunks);
      resolve({ status: res.statusCode, headers: res.headers, body, text: body.toString('utf8') });
    });
  });
  req.on('timeout', () => req.destroy(new Error(`timeout ${path}`)));
  req.on('error', reject);
  req.end();
});

const attributes = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const readHead = (html) => {
  const meta = {};
  for (const [tag] of html.matchAll(/<meta [^>]*>/g)) {
    const a = attributes(tag);
    if (a.property || a.name) meta[a.property || a.name] = a.content;
  }
  const canonical = [...html.matchAll(/<link [^>]*>/g)].map(([tag]) => attributes(tag)).filter((a) => a.rel === 'canonical').map((a) => a.href);
  return { meta, canonical };
};
const sameUrl = (actual, expected) => assert.equal(new URL(actual).href, new URL(expected).href);

try {
  for (let i = 0; ; i++) {
    if (server.exitCode !== null) throw new Error(`서버가 시작되지 않았습니다. 포트 ${port} 사용 여부를 확인하세요.`);
    try {
      await get('/robots.txt');
      break;
    } catch (error) {
      if (i >= 50) throw error;
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  const robots = await get('/robots.txt');
  assert.equal(robots.status, 200);
  const lines = robots.text.split(/\r?\n/);
  for (const line of ['Allow: /', 'Disallow: /admin', 'Disallow: /api', 'Disallow: /login', `Sitemap: ${siteUrl}/sitemap.xml`]) {
    assert(lines.includes(line), `robots.txt: ${line}`);
  }
  assert(!lines.includes('Disallow: /'));
  console.log('PASS robots.txt');

  const sitemap = await get('/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers['content-type'], /xml/);
  const urls = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]));
  assert(urls.length > 0);
  for (const url of urls) {
    assert.equal(url.origin, siteUrl);
    assert.equal((await get(url.pathname)).status, 200, `sitemap 주소가 열리지 않음: ${url}`);
  }
  console.log('PASS sitemap.xml', urls.length);

  const home = await get('/?city=seoul');
  const { meta, canonical } = readHead(home.text);
  assert.equal(home.headers['x-robots-tag'], undefined);
  assert.equal(meta.robots, undefined);
  assert.equal(canonical.length, 1);
  sameUrl(canonical[0], siteUrl);
  sameUrl(meta['og:url'], siteUrl);
  for (const key of ['og:title', 'og:description', 'og:image:alt', 'twitter:title', 'twitter:description']) assert(meta[key], key);
  assert.match(home.text, new RegExp(`<title>${siteTitle.replace('|', '\\|')}</title>`));
  for (const key of ['og:title', 'twitter:title']) assert.equal(meta[key], siteTitle);
  // 검색용 설명에는 지역 이름이 남고, 메신저 카드에는 따로 정한 문구가 나온다.
  assert.equal(meta.description, siteDescription);
  for (const key of ['og:description', 'twitter:description']) assert.equal(meta[key], siteCardDescription);
  assert.equal(meta['og:type'], 'website');
  assert.equal(meta['og:locale'], 'ko_KR');
  assert.equal(meta['og:site_name'], '브루맵');
  assert.equal(meta['twitter:card'], 'summary_large_image');
  console.log('PASS home metadata');

  const readImage = async (address) => {
    const url = new URL(address);
    assert.equal(url.origin, siteUrl);
    const image = await get(url.pathname + url.search);
    assert.equal(image.status, 200);
    assert.equal(image.headers['content-type'], 'image/png');
    assert.deepEqual([image.body.readUInt32BE(16), image.body.readUInt32BE(20)], [1200, 630]);
    assert(image.body.length < 1024 * 1024);
    return image;
  };
  const siteImage = await readImage(meta['og:image']);
  assert.equal(meta['twitter:image'], meta['og:image']);
  for (const old of ['/opengraph-image.png', '/share/site-20261224.png']) await readImage(siteUrl + old); // 이미 공유된 카드의 그림
  console.log('PASS share image 1200x630');

  // 홈 화면 이름, 아이콘 주소와 크기, 핀 속 점의 색.
  const manifest = JSON.parse((await get('/manifest.webmanifest')).text.replace(/^\uFEFF/, ''));
  assert.equal(manifest.short_name, '브루맵');
  assert.equal(meta['apple-mobile-web-app-title'], '브루맵');
  assert(manifest.icons.some((icon) => icon.purpose === 'maskable'));
  const icons = new Map(manifest.icons.map(({ src, sizes, purpose }) => [src, { size: Number(sizes.split('x')[0]), purpose }]));
  for (const size of [16, 32]) icons.set(`/favicon-${size}x${size}.png`, { size, purpose: 'tab' });
  const dots = { any: [467.5, 426], maskable: [452.9, 430.3], tab: [512, 384] };
  for (const [path, { size, purpose }] of icons) {
    const icon = await get(path);
    assert.equal(icon.status, 200, path);
    const { data, info } = await sharp(icon.body).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [size, size], path);
    const [x, y] = dots[purpose].map((v) => Math.floor((v / 1024) * size));
    const at = (y * size + x) * 4;
    assert.deepEqual([...data.subarray(at, at + 4)], [0x2d, 0x1b, 0x12, 255], path);
  }
  for (const [path, type] of [['/favicon.ico', /icon/], ['/favicon.svg', /svg/], ['/assets/brewmap-brand-icon.svg', /svg/], ['/assets/brewmap-detail-pin.svg', /svg/]]) {
    const icon = await get(path);
    assert.equal(icon.status, 200, path);
    assert.match(icon.headers['content-type'], type, path);
  }
  console.log('PASS icons', icons.size + 4);

  // 공유 주소는 그 카페의 카드를 보여 주고 상세로 보낸다.
  const unescape = (text) => text.replace(/&(amp|lt|gt|quot|#x27);/g, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'" })[name]);
  const byLength = [...catalog].sort((a, b) => b.name.length - a.name.length);
  const samples = new Set([
    catalog.find((c) => c.city === 'busan'),
    catalog.find((c) => c.city === 'seoul'),
    byLength[0],
    byLength.find((c) => /^[\x20-\x7e]+$/.test(c.name)),
    catalog.find((c) => c.name.includes('&')),
    ...catalog.filter((c) => /[一-龥]/.test(c.name)),
  ].filter(Boolean));
  for (const { id, name, address } of samples) {
    const path = '/cafe/' + id;
    const page = await get(path);
    assert.equal(page.status, 200);
    const card = readHead(page.text);
    const { title, description } = shareCafe(id);
    assert(title.startsWith(name + ' · '));
    // 카드에는 지번 괄호를 뺀 주소만 나온다.
    assert.equal(description, address.replace(/ \([^()]*\)$/, '').replace('부산광역시', '부산').replace('서울특별시', '서울'));
    for (const key of ['og:title', 'twitter:title']) assert.equal(unescape(card.meta[key]), title);
    for (const key of ['og:description', 'twitter:description']) assert.equal(unescape(card.meta[key]), description);
    assert.equal(card.meta['og:url'], siteUrl + path);
    assert.equal(card.meta['og:site_name'], '브루맵');
    assert.equal(card.meta['twitter:card'], 'summary_large_image');
    assert.deepEqual([card.meta['og:image:width'], card.meta['og:image:height']], ['1200', '630']);
    assert.equal(card.canonical.length, 1);
    sameUrl(card.canonical[0], siteUrl + path);
    assert.equal(card.meta.robots, 'noindex');
    assert.match(page.text, /location\.replace\('\/\?cafe='/);
    assert.doesNotMatch(page.text, /http-equiv="refresh"/i);
    assert.deepEqual(readHead((await get('/?cafe=' + id)).text).meta, meta);
    const image = await readImage(card.meta['og:image']);
    assert.equal(card.meta['twitter:image'], card.meta['og:image']);
    assert.match(image.headers['cache-control'], /s-maxage/);
    assert(!image.body.equals(siteImage.body), '카페 그림 대신 공통 그림이 나옴: ' + name);
    for (const agent of ['facebookexternalhit/1.1; kakaotalk-scrap/1.0; +https://devtalk.kakao.com/t/scrap/33984', 'facebookexternalhit/1.1']) {
      assert.deepEqual(readHead((await get(path, undefined, agent)).text), card);
    }
  }
  assert(!robots.text.includes('/cafe'));
  for (const value of ['no-such-cafe', '%3Cscript%3Ealert(1)%3C%2Fscript%3E', '%EC%B9%B4%ED%8E%98', 'a'.repeat(200), '__proto__', 'constructor']) {
    const page = await get('/cafe/' + value);
    assert.equal(page.status, 200, value);
    assert(!page.text.includes('<script>alert(1)'));
    const card = readHead(page.text);
    for (const key of ['og:title', 'og:description', 'og:image', 'twitter:title', 'twitter:description', 'twitter:image']) assert.equal(card.meta[key], meta[key], value + ' ' + key);
    sameUrl(card.meta['og:url'], siteUrl);
  }
  // '/cafe/%'처럼 깨진 인코딩은 Vercel 이 앱에 넘기지 않고 400 으로 답한다.
  for (const path of ['/cafe/%2e%2e%2fadmin', '/cafe/' + 'a'.repeat(3000), '/cafe', '/cafe/a/b']) {
    const { status } = await get(path);
    assert(status < 500, `${status} ${path.slice(0, 40)}`);
  }
  assert((await get('/cafe/no-such-cafe/card.png')).body.equals(siteImage.body));
  assert(catalog.every(({ id }) => /^[\w-]+$/.test(id)), '주소에 그대로 쓸 수 없는 id');
  assert.deepEqual(catalog.filter(({ id, name }) => !drawable.test(name + shareCafe(id).place)).map((c) => c.name), [], '글꼴에 없는 글자가 든 이름');
  assert.deepEqual(catalog.filter(({ name }) => fitName(name).lines.join('').replace(/\s/g, '') !== name.replace(/\s/g, '')).map((c) => c.name), []);
  assert.deepEqual(fitName('가'.repeat(80)).lines.length, 3);
  console.log('PASS cafe share cards', samples.size);

  const retro = readHead((await get('/retro')).text);
  assert.equal(retro.meta.robots, 'noindex');
  assert(!lines.some((line) => line.startsWith('Disallow: /retro')));
  assert(!urls.some((url) => url.pathname === '/retro'));
  sameUrl(retro.canonical[0], `${siteUrl}/retro`);
  sameUrl(retro.meta['og:url'], `${siteUrl}/retro`);
  for (const path of ['/', '/retro']) {
    const preview = await get(path, 'brew-map-git-test-brew-map-kr.vercel.app');
    assert.equal(preview.headers['x-robots-tag'], 'noindex');
    assert(readHead(preview.text).canonical[0].startsWith(siteUrl));
  }
  console.log('PASS preview host noindex');

  for (const path of ['/', '/retro', '/admin', '/api/content', '/manifest.webmanifest']) {
    const { headers } = await get(path);
    assert.equal(headers['content-security-policy'], "frame-ancestors 'none'", path);
    assert.equal(headers['x-frame-options'], 'DENY', path);
    assert.equal(headers['x-content-type-options'], 'nosniff', path);
    assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin', path);
  }
  console.log('PASS response headers');
} finally {
  server.kill();
}
