// 첫 화면의 공유 그림(1200x630)을 다시 만든다: node scripts/generate-og-image.mjs
// 그림을 바꿀 때는 src/share-card.js 의 파일 이름도 바꾸고, 예전 그림은 지우지 않는다.
import { writeFile } from 'node:fs/promises';
import { ImageResponse } from 'next/og.js';
import { siteImagePath } from '../src/share-card.js';
import { drawCard } from '../src/share-image.js';

await writeFile('assets' + siteImagePath, await drawCard(ImageResponse));
