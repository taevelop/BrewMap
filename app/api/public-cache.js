// 공개 데이터의 성공 응답에만 쓴다. 브라우저에는 저장하지 않고 Vercel 공유 캐시에만 둔다.
// 5분까지는 그대로 주고, 그 뒤 55분은 예전 응답을 먼저 주면서 뒤에서 갱신한다.
// 따라서 DB 를 고친 내용은 늦어도 60분 뒤에는 보인다. 새로 배포하면 캐시도 새로 시작한다.
export const FRESH_SECONDS = 5 * 60;
export const STALE_SECONDS = 55 * 60;

export const publicCacheHeaders = {
  'cache-control': 'public, max-age=0, must-revalidate',
  'vercel-cdn-cache-control': `max-age=${FRESH_SECONDS}, stale-while-revalidate=${STALE_SECONDS}`,
};
