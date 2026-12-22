# 외부 지도 연결 방식

2026-12-22 확정. 상세 화면의 지도 버튼은 매장 링크가 있으면 그 링크를, 없으면 검색 링크를 연다.
기준 목록은 327곳(부산 131, 서울 196)이고 매장 링크는 99개(카카오 72, 네이버 27)다. 있는 링크는 그대로 쓴다.
지도 API 키는 쓰지 않고 매장 링크를 새로 모으지도 않는다.

## 검색어

코드는 `src/place-links.js` 의 `cafeSearchQuery`, 검사는 `npm run data:check` 에 있다.

1. 기본은 `시 구 상호` 다. 괄호 안의 다른 이름은 뺀다.
2. 상호가 흔한 낱말이면 뒤에 「카페」를 붙인다. 예: `서울 용산구 토니 카페`
3. 그래도 찾기 어렵거나 지도에 다른 이름으로 등록된 곳만 카페 ID 별로 검색어를 정한다. 예: `012` 는 `영원이 카페`

도로명은 모든 곳에 붙이지 않는다. 2026-12-22 표본에서 네이버는 `북촌로5길 블루보틀 삼청 카페` 를 `북촌로 5` 주소로 열었고, 카카오는 `블루보틀 삼청 카페 북촌로5길` 의 결과를 찾지 못했다.
지점명이 있는 매장도 기본 검색어를 쓴다. 비슷한 매장이 함께 나올 수 있다.

## API 를 쓰지 않는 이유와 확인한 범위

- 네이버 지역 검색 API 문서의 응답 항목에는 장소 ID 가 없다. 약관 원문은 읽지 못했다.
- 카카오 로컬 API 와 Google Places API 는 장소 ID 를 주지만 키가 필요하다. 저장 조건은 다시 쓰게 될 때 약관 원문으로 확인한다.

참고: [네이버 지역 검색](https://api.ncloud-docs.com/docs/naver-api-hub-search-local), [카카오 로컬](https://developers.kakao.com/docs/ko/local/dev-guide), [Google 장소 ID](https://developers.google.com/maps/documentation/places/web-service/place-id)
