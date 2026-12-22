// 공유 미리보기 그림(1200x630)을 다시 만든다: node scripts/generate-og-image.mjs
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const icon = await readFile('assets/brewmap-brand-icon.svg', 'base64');
const svg = (data) => `data:image/svg+xml;base64,${data}`;
const html = `<!doctype html><html lang="ko"><style>
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;background:#f8ebd2;color:#2d1b12;overflow:hidden;position:relative;font-family:"Pretendard","Noto Sans KR","Malgun Gothic",sans-serif;word-break:keep-all}
.map{position:absolute;inset:0}
.text{position:absolute;left:80px;top:0;height:630px;width:640px;display:flex;flex-direction:column;justify-content:center}
h1{font-size:124px;line-height:1.1;font-weight:800;letter-spacing:-.04em}
p{margin-top:28px;font-size:46px;line-height:1.4;font-weight:600;letter-spacing:-.03em}
.icon{position:absolute;right:90px;top:135px;width:360px;height:360px}
</style><body>
<svg class="map" viewBox="0 0 1200 630"><rect x="700" width="500" height="630" fill="#ead9b8"/>
<g stroke="#f8ebd2" stroke-width="22"><path d="M700 90H1200M700 545H1200M770 0V630M1150 0V630M700 330L1200 210"/></g></svg>
<div class="text"><h1>브루맵</h1><p>부산과 서울에서<br>원하는 커피를 찾는 지도</p></div>
<img class="icon" src="${svg(icon)}"></body></html>`;

const browser = await chromium.launch({ channel: process.env.BREWMAP_BROWSER || 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(html, { waitUntil: 'load' });
  await page.screenshot({ path: 'app/opengraph-image.png' });
} finally {
  await browser.close();
}
