import { createHash } from 'node:crypto';

// 공개 데이터의 성공 응답에만 쓴다. Vercel 공유 캐시에 두고, 브라우저는 쓸 때마다 서버에 다시 확인한다.
// 5분까지는 그대로 주고, 그 뒤 55분은 예전 응답을 먼저 주면서 뒤에서 갱신한다.
// 따라서 DB 를 고친 내용은 늦어도 60분 뒤에는 보인다. 새로 배포하면 캐시도 새로 시작한다.
export const FRESH_SECONDS = 5 * 60;
export const STALE_SECONDS = 55 * 60;

export const publicCacheHeaders = {
  'cache-control': 'public, max-age=0, must-revalidate',
  'vercel-cdn-cache-control': `max-age=${FRESH_SECONDS}, stale-while-revalidate=${STALE_SECONDS}`,
};

// 내용이 같으면 ETag 도 같아, 다시 온 브라우저는 본문 없이 304 만 받는다.
// 압축 방식이 달라도 같은 내용이므로 약한 ETag 를 쓴다.
export function publicJson(payload) {
  const body = JSON.stringify(payload);
  const etag = `W/"${createHash('sha256').update(body).digest('base64url')}"`;
  return new Response(body, {
    headers: { ...publicCacheHeaders, 'content-type': 'application/json', etag },
  });
}
