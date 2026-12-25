// 미리보기 카드 그림(1200x630). 첫 화면 그림은 scripts/generate-og-image.mjs 가 만들고, 카페 그림은 요청이 오면 만든다.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { siteTagline } from './share-card.js';

// 앞의 글꼴에 없는 글자는 다음 글꼴로 그린다. 영문은 Fredoka, 한글과 숫자는 Jua, Jua 에 없는 한글과 한자는 Noto Sans KR 이다.
const fonts = [
  { name: 'Fredoka', file: 'assets/fonts/Fredoka-SemiBold-subset.ttf' },
  { name: 'Jua', file: 'assets/fonts/Jua-Regular-subset.ttf' },
  { name: 'Noto Sans KR', file: 'assets/fonts/NotoSansKR-Bold-subset.otf' },
];
const fontFamily = fonts.map(({ name }) => name).join(', ');
const cream = '#f8ebd2';
const ink = '#2d1b12';
const el = (type, style, children) => ({ type, key: null, props: { style, children } });
const row = (style, text) => el('div', { display: 'flex', whiteSpace: 'nowrap', ...style }, text);

// 글꼴 파일에 넣은 글자(assets/fonts/README.md). 없는 글자가 있으면 next/og 가 외부에서 글꼴을 받으려 하므로 그리지 않는다.
export const drawable = /^[\x20-\x7e\xa0-\xff‐-―‘’“”…\u3000-\u303fぁ-ゖ゛-ヿㄱ-ㆎ가-힣喫茶店]+$/;

const charWidth = (char) => (/[\u2e80-\uffff]/.test(char) ? 0.83 : /[MWmw@%&]/.test(char) ? 0.84 : /[A-Z]/.test(char) ? 0.68 : /[ijlI .,:'()]/.test(char) ? 0.32 : 0.57);
const textWidth = (text) => [...text].reduce((sum, char) => sum + charWidth(char), 0);

// 낱말을 자르지 않고 세 줄에 들어가는 가장 큰 글자를 고른다.
export function fitName(name, width = 610) {
  const words = name.trim().split(/(?<=\s)|(?=\()/);
  for (const size of [124, 108, 92, 78, 66, 58]) {
    const lines = [''];
    for (const word of words) {
      const next = lines.at(-1) + word;
      if (textWidth(next.trimEnd()) * size <= width || !lines.at(-1)) lines[lines.length - 1] = next;
      else lines.push(word);
    }
    const limit = size > 92 ? 2 : 3;
    if (lines.length <= limit && lines.every((line) => textWidth(line.trimEnd()) * size <= width)) return { size, lines: lines.map((line) => line.trimEnd()) };
  }
  // 띄어쓰기로 나눌 수 없을 만큼 길면 글자에서 끊고, 남으면 줄인다.
  const size = 58;
  const lines = [''];
  for (const char of name.trim()) {
    if (textWidth(lines.at(-1) + char) * size > width - size) lines.push('');
    lines[lines.length - 1] += char;
  }
  return { size, lines: lines.length > 3 ? [...lines.slice(0, 2), lines[2] + '…'] : lines };
}

// 지도는 직접 그린 도형이다. 실제 경계나 외부 지도 자료를 쓰지 않는다.
const map = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="630" viewBox="0 0 500 630">
<g stroke="${cream}" stroke-width="9" stroke-linejoin="round">
<path fill="#ead9b8" d="M70-20 190-20 214 92 120 160 18 118Z"/>
<path fill="#e1cba3" d="M190-20 372-20 356 104 214 92Z"/>
<path fill="#ead9b8" d="M372-20 520-20 520 150 420 170 356 104Z"/>
<path fill="#e1cba3" d="M18 118 120 160 132 300 34 330-8 226Z"/>
<path fill="#ead9b8" d="M120 160 214 92 356 104 420 170 404 330 300 400 132 300Z"/>
<path fill="#e1cba3" d="M420 170 520 150 520 372 404 330Z"/>
<path fill="#ead9b8" d="M34 330 132 300 150 470 62 520 6 430Z"/>
<path fill="#e1cba3" d="M132 300 300 400 296 520 210 560 150 470Z"/>
<path fill="#ead9b8" d="M300 400 404 330 520 372 520 520 390 548 296 520Z"/>
<path fill="#ead9b8" d="M62 520 150 470 210 560 196 650 96 650Z"/>
<path fill="#e1cba3" d="M210 560 296 520 390 548 410 650 196 650Z"/>
<path fill="#ead9b8" d="M390 548 520 520 520 650 410 650Z"/></g>
<g fill="#6b4429" stroke="#fff8ea" stroke-width="4" opacity=".5"><circle cx="140" cy="70" r="18"/><circle cx="438" cy="90" r="14"/><circle cx="64" cy="404" r="16"/><circle cx="456" cy="490" r="19"/><circle cx="292" cy="586" r="15"/></g></svg>`;

const img = (type, data, style) => {
  const src = `data:image/${type};base64,` + Buffer.from(data).toString('base64');
  return { type: 'img', key: null, props: { src, width: style.width, height: style.height, style } };
};

function card(logo, text) {
  return el('div', { display: 'flex', width: 1200, height: 630, background: cream, color: ink, fontFamily }, [
    el('div', { display: 'flex', flexDirection: 'column', justifyContent: 'center', width: 700, height: 630, paddingLeft: 72 }, text),
    img('svg+xml', map, { width: 500, height: 630 }),
    img('png', logo, { position: 'absolute', left: 806, top: 165, width: 300, height: 300 }),
  ]);
}

const siteText = () => [
  row({ fontSize: 172, lineHeight: 1.05, letterSpacing: '-0.03em' }, '브루맵'),
  row({ marginTop: 22, fontSize: 68, lineHeight: 1.2, letterSpacing: '-0.02em' }, siteTagline),
];

function cafeText({ name, place }) {
  const { size, lines } = fitName(name);
  return [
    row({ marginBottom: 24, fontSize: 46, color: '#a84e1c', letterSpacing: '-0.02em' }, '브루맵'),
    ...lines.map((line) => row({ fontSize: size, lineHeight: 1.1, letterSpacing: '-0.02em' }, line)),
    row({ marginTop: 24, fontSize: 54, color: '#6b4429', letterSpacing: '-0.02em' }, place),
  ];
}

// cafe 가 없으면 첫 화면 그림을 그린다.
export async function drawCard(ImageResponse, cafe) {
  if (cafe && !drawable.test(cafe.name + cafe.place)) throw new Error('글꼴에 없는 글자: ' + cafe.name);
  const [logo, ...files] = await Promise.all([
    // 로고의 흐림 효과를 요청마다 그리지 않도록 미리 그린 그림을 쓴다. scripts/generate-icons.mjs 가 만든다.
    readFile(join(process.cwd(), 'assets/share/logo.png')),
    ...fonts.map(({ file }) => readFile(join(process.cwd(), file))),
  ]);
  const response = new ImageResponse(card(logo, cafe ? cafeText(cafe) : siteText()), {
    width: 1200,
    height: 630,
    fonts: fonts.map(({ name }, i) => ({ name, data: files[i], weight: 700, style: 'normal' })),
  });
  return Buffer.from(await response.arrayBuffer());
}
