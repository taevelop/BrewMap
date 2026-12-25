// 브랜드 그림의 PNG 와 ICO 를 다시 만든다: node scripts/generate-icons.mjs
// 원본은 assets/brewmap-brand-icon.svg(홈 화면, 공유 카드)와 favicon.svg(브라우저 탭)다.
// 공유 카드의 로고도 바뀌므로 이어서 generate-og-image.mjs 를 실행한다. sharp 는 next 와 함께 설치된다.
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const tile = /<rect width="1024" height="1024" rx="220"( fill="[^"]+"\/>)/;

const logo = await readFile('assets/brewmap-brand-icon.svg', 'utf8');
const favicon = await readFile('favicon.svg', 'utf8');
if (!tile.test(logo)) throw new Error('로고에서 바탕 네모를 찾지 못했습니다.');

// iPhone 은 투명한 모서리를 검게 채우므로 모서리까지 칠한다.
const square = logo.replace(tile, '<rect width="1024" height="1024"$1');
// Android 는 가운데에서 40% 안쪽만 남기기도 한다. 컵과 손잡이를 함께 가운데로 옮기고 95% 로 줄인다.
const maskable = square
  .replace(/(<rect width="1024" height="1024" fill="[^"]+"\/>)/, '$1\n<g transform="translate(512 512) scale(.95) translate(-529.75 -512)">')
  .replace('</svg>', '</g></svg>');

const draw = (svg, size) => sharp(Buffer.from(svg)).resize(size, size, { kernel: 'cubic' });
const png = (svg, size) => draw(svg, size).png({ palette: true, compressionLevel: 9, effort: 10 }).toBuffer();

// PNG 를 그대로 담은 ICO.
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map(({ data }) => data)]);
}

const tabs = await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await draw(favicon, size).png().toBuffer() })));
const files = {
  'apple-touch-icon.png': await png(square, 180),
  'android-chrome-192x192.png': await png(logo, 192),
  'android-chrome-512x512.png': await png(logo, 512),
  'android-chrome-maskable-512x512.png': await png(maskable, 512),
  'assets/share/logo.png': await png(logo, 300),
  'favicon-16x16.png': tabs[0].data,
  'favicon-32x32.png': tabs[1].data,
  'favicon.ico': ico(tabs),
};
for (const [name, data] of Object.entries(files)) {
  await writeFile(name, data);
  console.log(name, data.length);
}
