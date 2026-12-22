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

// 전체 주소로 검색하면 지도 서비스가 매장 대신 주소 화면을 연다. 같은 상호를 구분할 시·구만 붙인다.
export function cafeSearchQuery({ address = '', name = '' }) {
  const [, city = '', district = ''] = address.match(/^(부산|서울)\S*\s+(\S+[구군])(?=\s|$)/) || [];
  const shop = name.replace(/\s*\([^)]*\)/g, '').trim() || name;
  return [city, district, shop].filter(Boolean).join(' ');
}

export function cafeMapLinks({ address, name, links }) {
  const query = encodeURIComponent(cafeSearchQuery({ address, name }));
  return {
    naver: placeUrl('naver', links?.naver) || 'https://map.naver.com/p/search/' + query,
    kakao: placeUrl('kakao', links?.kakao) || 'https://map.kakao.com/link/search/' + query,
    google: placeUrl('google', links?.google) || 'https://www.google.com/maps/search/?api=1&query=' + query,
  };
}
