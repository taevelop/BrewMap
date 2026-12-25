import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { shareCafe } from '../../../../src/share-card.js';
import { drawCard } from '../../../../src/share-image.js';

const png = (body, cacheControl) =>
  new Response(body, { headers: { 'content-type': 'image/png', 'cache-control': cacheControl } });

export async function GET(request, { params }) {
  const cafe = shareCafe((await params).id);
  // CDN 은 다음 배포까지 보관하고, 받는 쪽은 하루만 보관한다.
  const cached = 'public, max-age=86400, s-maxage=31536000';
  if (cafe) {
    try {
      return png(await drawCard(ImageResponse, cafe), cached);
    } catch (error) {
      console.error('카페 카드 그림을 만들지 못했습니다.', error);
    }
  }
  const common = await readFile(join(process.cwd(), 'assets/share/site-20261225.png'));
  return png(common, cafe ? 'no-store' : cached);
}
