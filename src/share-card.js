// 메신저 미리보기 카드의 문구. 첫 화면, 카페별 카드, 카드 그림이 함께 쓴다.
import catalog from '../data/public-cafes.json' with { type: 'json' };

export const siteTagline = '커피로 찾는 카페 지도';
export const siteTitle = '브루맵 | ' + siteTagline;
// 메신저 카드의 설명. 문구를 바꿀 때는 여기만 고친다. 카카오톡은 설명을 37자쯤에서 자른다.
export const siteCardDescription = '커피와 동네를 고르면 맞는 카페를 추천해 드려요';
// 검색 결과에 나오는 설명. 지역 이름을 남긴다.
export const siteDescription = '부산과 서울의 디카페인·필터커피 카페를 메뉴와 동네로 찾아보세요.';
// 메신저는 그림을 주소별로 오래 보관한다. 그림을 바꾸면 파일 이름도 바꾼다.
export const siteImagePath = '/share/site-20261225.png';

const image = (url, alt) => ({ url, width: 1200, height: 630, type: 'image/png', alt });
const siteName = { type: 'website', locale: 'ko_KR', siteName: '브루맵' };
export const siteOpenGraph = {
  ...siteName,
  description: siteCardDescription,
  images: [image(siteImagePath, `브루맵 로고와 「${siteTagline}」 문구`)],
};

const cafes = new Map(catalog.filter((c) => c.status === 'active').map((c) => [c.id, c]));
export const cityNames = { busan: '부산', seoul: '서울' };

// 공개 목록에 없는 카페(숨김, 없는 id)는 undefined.
export function shareCafe(id) {
  const c = cafes.get(id);
  if (!c) return;
  const place = (cityNames[c.city] || c.city) + ' ' + c.area;
  // 카드에서는 지번 괄호를 빼고 도시 이름을 줄여 주소가 잘리지 않게 한다.
  const address = c.address.replace(/\s*\([^()]*\)$/, '').replace(/^부산광역시/, '부산').replace(/^서울특별시/, '서울');
  return {
    name: c.name,
    place,
    title: `${c.name} · ${place}`,
    description: address,
  };
}

export function cafeOpenGraph(id) {
  const cafe = shareCafe(id);
  if (!cafe) return { ...siteOpenGraph, title: siteTitle, url: '/' };
  return {
    ...siteName,
    title: cafe.title,
    description: cafe.description,
    // 상세 주소(/?cafe=id)를 적으면 일부 메신저가 첫 화면의 카드를 대신 읽는다.
    url: '/cafe/' + id,
    images: [image(`/cafe/${id}/card.png`, cafe.title)],
  };
}
