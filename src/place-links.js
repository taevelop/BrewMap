// Search URLs are rebuilt from the current record so outdated search strings cannot linger.
export function placeUrl(provider, raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    const host = url.hostname;
    const path = url.pathname;
    if (provider === 'naver') {
      if (host === 'map.naver.com' && /\/place\/\d+(?:\/|$)/.test(path)) return url.href;
      if (['m.place.naver.com', 'pcmap.place.naver.com'].includes(host) && /^\/[\w-]+\/\d+/.test(path))
        return url.href;
      if (host === 'naver.me' && /^\/[\w-]+$/.test(path)) return url.href;
    }
    if (provider === 'kakao') {
      if (host === 'place.map.kakao.com' && /^\/\d+\/?$/.test(path)) return url.href;
      if (
        host === 'map.kakao.com' &&
        (/^\/link\/map\/.+/.test(path) || /^\d+$/.test(url.searchParams.get('itemId')))
      )
        return url.href;
      if (host === 'kko.to' && /^\/[\w-]+$/.test(path)) return url.href;
    }
    if (provider === 'google') {
      if (
        ['www.google.com', 'maps.google.com', 'www.google.co.kr', 'google.com'].includes(host) &&
        (/^\/maps\/place\/.+/.test(path) ||
          (path.startsWith('/maps/search') && url.searchParams.get('query_place_id')))
      )
        return url.href;
      if (host === 'maps.app.goo.gl' && /^\/[\w-]+$/.test(path)) return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

// 흔한 낱말이라 다른 업종이 함께 나오는 상호. 뒤에 「카페」를 붙여 찾는다.
const COMMON_WORD_NAMES = new Set([
  '거처', '리셉션', '모퉁이', '바소', '벌새', '블랭크', '빈방', '셰이커', '에테르', '이즈', '코쿤', '타이드', '토니', '풍류', 'PAP',
]);

// 「카페」를 붙여도 찾기 어렵거나 지도에 다른 이름으로 등록된 곳. 시·구 뒤의 검색어를 통째로 바꾼다.
// 도로명은 모든 곳에 붙이지 않는다. 네이버가 주소로 읽거나 카카오가 결과를 못 찾는 경우가 있다.
const SEARCH_TERMS_BY_ID = {
  'bukchon-012-youngee': '영원이 카페',
  'yongsan-marine-coffee-harrington': '마린커피 서빙고로',
  'yongsan-pont-coffee-yongsan': '폰트커피',
  'yongsan-samgakji-coffee': '한강대로40가길 삼각지',
  'yongsan-son-cafe': '카페손',
};

// 전체 주소로 검색하면 지도 서비스가 매장 대신 주소 화면을 연다. 같은 상호를 구분할 시·구만 붙인다.
export function cafeSearchQuery({ id = '', address = '', name = '' }) {
  const [, city = '', district = ''] = address.match(/^(부산|서울)\S*\s+(\S+[구군])(?=\s|$)/) || [];
  const shop = name.replace(/\s*\([^)]*\)/g, '').trim() || name;
  const term = SEARCH_TERMS_BY_ID[id] || (COMMON_WORD_NAMES.has(shop) ? shop + ' 카페' : shop);
  return [city, district, term].filter(Boolean).join(' ');
}

export function cafeMapLinks({ id, address, name, links }) {
  const query = encodeURIComponent(cafeSearchQuery({ id, address, name }));
  return {
    naver: placeUrl('naver', links?.naver) || 'https://map.naver.com/p/search/' + query,
    kakao: placeUrl('kakao', links?.kakao) || 'https://map.kakao.com/link/search/' + query,
    google: placeUrl('google', links?.google) || 'https://www.google.com/maps/search/?api=1&query=' + query,
  };
}
