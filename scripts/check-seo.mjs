// 검색·공유 노출 검사. npm run build 뒤에 실행한다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { siteUrl } from '../src/site.js';

const require = createRequire(import.meta.url);
const port = 37183;
const server = spawn(
  process.execPath,
  [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(port)],
  { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true },
);

const get = (path, host = 'www.brewmapkr.com') => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port, path, headers: { host }, timeout: 5000 }, (res) => {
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
  assert.equal(meta['og:type'], 'website');
  assert.equal(meta['og:locale'], 'ko_KR');
  assert.equal(meta['og:site_name'], '브루맵');
  assert.equal(meta['twitter:card'], 'summary_large_image');
  console.log('PASS home metadata');

  for (const key of ['og:image', 'twitter:image']) {
    const url = new URL(meta[key]);
    assert.equal(url.origin, siteUrl);
    const image = await get(url.pathname + url.search);
    assert.equal(image.status, 200);
    assert.equal(image.headers['content-type'], 'image/png');
    assert.deepEqual([image.body.readUInt32BE(16), image.body.readUInt32BE(20)], [1200, 630]);
    assert(image.body.length < 1024 * 1024);
  }
  console.log('PASS share image 1200x630');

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
