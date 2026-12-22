# 외부 지도 장소 링크 조사

기준: 2026-12-22. 부산은 피클에서 검증한 131곳만 남기고 295곳을 숨기는 확정안을, 서울은 용산 101곳을 더한 196곳을 반영해 327곳을 대상으로 했다. 2026-12-22 운영 DB 에 적용된 기준과 같다(관리 세션 확인).
등록 방법은 아직 정하지 않았다.

## 장소 ID 를 얻는 방법

| | 카카오 로컬 API | 네이버 지역 검색 API | Google Places API (New) |
| --- | --- | --- | --- |
| 장소 주소 | `id`, `place_url` 제공 | 장소 ID 없음. `link` 의 예시는 업체 홈페이지 | `places.id` 제공. `query_place_id` 로 링크를 만듦 |
| 상호·위치 대조 | 좌표, 반경, 카페 분류(CE7)로 좁힐 수 있음 | 상호, 주소, 좌표가 나오지만 ID 가 없어 쓸모없음 | 상호와 좌표를 함께 요청 |
| 저장 | 운영정책에는 장소 ID 언급이 없음. 데브톡 답변은 ID 와 URL 저장을 허용하고 상호·주소·좌표 저장은 허용하지 않음 | 약관 원문을 읽지 못함. 2차 자료는 저장·캐시와 AI 입력을 금지한다고 전함 | 장소 ID 는 기한 없이 저장 가능. 상호와 주소는 저장 불가, 좌표는 최대 30일 |
| 비용 | 키워드 검색 하루 100,000건 무료(계정에서 처음 활성화한 앱), 초과 2원/건 | API HUB 는 한시 무료, 하루 25,000건 | 상호까지 받는 Text Search Pro 는 월 5,000건 무료, 이후 1,000건당 32달러. ID 만 받으면 무료지만 상호를 대조할 수 없음 |
| 준비 | 앱 생성과 REST API 키. 무료 범위에서 카드가 필요하다는 안내는 없음 | 네이버 클라우드 가입과 키 | API 키. 결제 계정이 필요한지는 읽은 문서로 확정하지 못함 |

확인하지 못한 것:

- 카카오 데브톡 답변자(Map, C.L)가 직원인지 페이지에 표시되지 않는다. 운영자가 한 번에 일괄 대조하는 방식을 물은 글(151335)에는 최종 답변이 없다.
- 네이버 개발자센터 문서와 약관은 자동 조회가 막혀 읽지 못했다. 네이버 지도 URL 문서에는 장소 ID 로 여는 방법이 없다.
- Google 서비스별 약관 원문은 읽지 않았다. 정책 문서 기준이다.

구현할 때 지킬 것:

- 카카오 응답 예시의 `place_url` 은 `http://` 다. `placeUrl` 은 `https:` 만 받으므로 `https://place.map.kakao.com/{id}` 로 저장한다.
- 카카오 상호와 좌표는 대조할 때만 쓰고 파일이나 DB 에 남기지 않는다.
- Google 은 `googleMapsUri` 대신 장소 ID 로 만든 `https://www.google.com/maps/search/?api=1&query=...&query_place_id=...` 를 쓴다. 지금 코드가 이 형식을 받는다. 12개월이 지난 ID 는 새로 확인하라고 안내한다(무료).

출처:

- 카카오: [로컬 API](https://developers.kakao.com/docs/ko/local/dev-guide), [쿼터](https://developers.kakao.com/docs/ko/getting-started/quota), [운영정책](https://developers.kakao.com/terms/ko/site-policies), 데브톡 [151335](https://devtalk.kakao.com/t/db-id/151335), [152228](https://devtalk.kakao.com/t/api-id/152228), [152308](https://devtalk.kakao.com/t/api-1/152308)
- 네이버: [지역 검색](https://api.ncloud-docs.com/docs/naver-api-hub-search-local), [API HUB 요금](https://guide.ncloud-docs.com/docs/apihub-spec), [지도 URL](https://guide.ncloud-docs.com/docs/application-maps-url-scheme-vpc.md), 약관은 2차 자료 [waffleboard](https://waffleboard.io/blog/naver-search-api-terms-ai-ads-storage), [뉴스웨이](https://newsway.co.kr/news/view?ud=2026090215314059117)
- Google: [정책](https://developers.google.com/maps/documentation/places/web-service/policies), [장소 ID](https://developers.google.com/maps/documentation/places/web-service/place-id), [텍스트 검색](https://developers.google.com/maps/documentation/places/web-service/text-search), [가격](https://developers.google.com/maps/billing-and-pricing/pricing), [지도 URL](https://developers.google.com/maps/documentation/urls/get-started)

## 대상 매장

우리 데이터 안에서 상호만 비교해 골랐다. 등록하지 않은 주변 카페는 알 수 없고, 지도에서 목록이 실제로 열리는지 확인하지 않았다. 2순위는 상호를 보고 판단해 골랐다.
브루맵에서 숨기는 카페도 지도에는 계속 나온다. 숨김 때문에 겹치는 상대가 모두 사라져 1순위에서 빠진 유지 매장은 없다.

장소 링크가 없는 곳:

| | 매장 | 네이버 | 카카오 | Google |
| --- | --- | --- | --- | --- |
| 전체 | 327 | 300 | 255 | 327 |
| 1순위 | 34 | 31 | 32 | 34 |
| 2순위 | 19 | 19 | 19 | 19 |
| 3순위 | 62 | 59 | 45 | 62 |

### 1순위: 같은 구에 같은 상호나 겹치는 상호가 있는 곳 (34곳)

| 구 | 카페 | 지금 있는 장소 링크 | ID |
| --- | --- | --- | --- |
| 금정구 | 노스커피 문창점 (노스커피 리마스터 문창점) | 없음 | `geumjeong-northcoffee-remaster-munchang` |
| 금정구 | 노스커피 부산대북문점 (부산대북문1호점) | 없음 | `geumjeong-northcoffee-pnu-north-gate-1` |
| 금정구 | 노스커피 온천장역점 | naver | `geumjeong-northcoffee-oncheonjang` |
| 금정구 | 노스커피 장전점 (구 노스커피 부산대북문2호점) | 없음 | `geumjeong-northcoffee-pnu-north-gate-2` |
| 금정구 | 노스커피 리마스터 부산대사거리점 | 없음 | `geumjeong-northcoffee-remaster-pnu-crossroads` |
| 금정구 | 노스커피 부산대 정문점 | naver | `geumjeong-northcoffee-busan-univ` |
| 용산구 | 도화아파트먼트 용산 | 없음 | `yongsan-dohwa-apartment-yongsan` |
| 용산구 | 도화아파트먼트 한강로 | 없음 | `yongsan-dohwa-apartment-hangangno` |
| 용산구 | 마린커피 이촌점 | 없음 | `ichon-marine-coffee-ichon` |
| 용산구 | 마린커피 | 없음 | `yongsan-marine-coffee-harrington` |
| 용산구 | 모닝사이드카페 | 없음 | `yongsan-morningside-cafe` |
| 용산구 | 모닝사이드카페 화이트하우스 | 없음 | `samgakji-morningside-whitehouse` |
| 용산구 | 온오프커피 남영 | 없음 | `samgakji-onoff-coffee-namyeong` |
| 용산구 | 온오프커피 효창 | 없음 | `hyochang-onoff-coffee-hyochang` |
| 용산구 | 피롤츠커피하우스 숙대입구역점 | 없음 | `samgakji-pirultz-coffeehouse-sookdae` |
| 용산구 | 피롤츠 커피하우스 용산점 | 없음 | `yongsan-pirultz-coffeehouse-yongsan` |
| 종로구 | 블루보틀 삼청 카페 | 없음 | `samcheong-blue-bottle-samcheong` |
| 종로구 | 블루보틀 삼청 한옥 | 없음 | `samcheong-blue-bottle-samcheong-hanok` |
| 종로구 | 서울커피 익선본점 | 없음 | `insa-seoul-coffee-ikseon` |
| 종로구 | 서울커피상회 | 없음 | `insa-seoul-coffee-sanghoe` |
| 종로구 | 콤포타블 커피 광화문점 | 없음 | `insa-komfortable-gwanghwamun` |
| 종로구 | 콤포타블 커피 궁정동 | 없음 | `seochon-komfortabel-gungjeong` |
| 종로구 | 콤포타블 커피 북촌 | 없음 | `bukchon-komfortable-bukchon` |
| 종로구 | 콤포타블 커피 안국 | 없음 | `samcheong-komfortabel-anguk` |
| 종로구 | 테라로사 국립현대미술관서울점 | 없음 | `samcheong-terarosa-mmca` |
| 종로구 | 테라로사 광화문점 | 없음 | `insa-terarosa-gwanghwamun` |
| 종로구 | 커피투어 로스터스 경복궁점 | 없음 | `seochon-coffee-tour-gyeongbokgung` |
| 종로구 | 커피투어 로스터스 광화문점 | 없음 | `seochon-coffee-tour-gwanghwamun` |
| 종로구 | 펠트커피 서촌점 | 없음 | `seochon-felt-coffee-seochon` |
| 종로구 | 펠트커피 광화문점 | 없음 | `insa-felt-coffee-gwanghwamun` |
| 중구 | 바우노바 | kakao | `jung-kakao-19041969` |
| 중구 | 바우노바백산 | kakao | `jung-kakao-2071981011` |
| 해운대구 | 노스커피 리마스터 센텀시티점 | naver | `haeundae-northcoffee-remaster-centum` |
| 해운대구 | 노스커피 리마스터 센텀인텔리움점 | 없음 | `haeundae-northcoffee-remaster-centum-intellium` |

### 2순위: 상호가 흔한 낱말이거나 동네 이름인 곳 (19곳)

| 구 | 카페 | 지금 있는 장소 링크 | ID |
| --- | --- | --- | --- |
| 해운대구 | 타이드 (Tide Coffee Roasters) | 없음 | `haeundae-tide-coffee-roasters` |
| 중구 | 카페 B4 | 없음 | `jung-cafe-b4` |
| 영도구 | 에테르 | 없음 | `yeongdo-visitbusan-920` |
| 종로구 | 012 | 없음 | `bukchon-012-youngee` |
| 종로구 | 리셉션 | 없음 | `seochon-reception` |
| 종로구 | 벌새 | 없음 | `seochon-beolsae` |
| 종로구 | 커피한잔 | 없음 | `seochon-coffee-hanjam` |
| 종로구 | 풍류 | 없음 | `seochon-poongryu` |
| 종로구 | 거처 | 없음 | `insa-geocheo` |
| 종로구 | 더커피 안국점 | 없음 | `insa-the-coffee-anguk` |
| 용산구 | 폰트 용산점 | 없음 | `yongsan-pont-coffee-yongsan` |
| 용산구 | 카펫 용산점 | 없음 | `yongsan-capet-yongsan` |
| 용산구 | son | 없음 | `yongsan-son-cafe` |
| 용산구 | 토니 | 없음 | `hyochang-tony` |
| 용산구 | PAP | 없음 | `yongsan-pap` |
| 용산구 | 인커피 | 없음 | `yongsan-inn-coffee` |
| 용산구 | 바소 | 없음 | `yongsan-vaso` |
| 용산구 | 삼각지 | 없음 | `yongsan-samgakji-coffee` |
| 용산구 | 코쿤 | 없음 | `hyochang-cocoon` |

### 3순위: 상호가 짧은 나머지 (62곳)

북구 카페 비밀 (비:밀, be:meal), 동래구 그레인 (Grein), 강서구 비아조, 강서구 토북베이커리, 강서구 흐른, 강서구 히떼로스터리 강서점, 금정구 아이리 (iliiiiii), 기장군 오시랑, 수영구 카페이플 (eple), 수영구 커피당, 수영구 히떼로스터리 광안점 (HYTTE ROASTERY), 해운대구 앤드커피 해운대본점, 해운대구 하브커피 (Hav Coffee), 부산진구 비콩피, 부산진구 히떼 로스터리, 중구 노티스, 중구 연경재, 사하구 더프커피 (DUF Coffee), 사하구 카페 만디 (Cafe Mandi), 영도구 아게 (구 스릴온더머그), 영도구 양다방, 영도구 커피미미, 연제구 구자윤과자점 교대점, 연제구 라운지 (Lounge, 연산동), 연제구 커피긱스 (COFFEE GEEKS), 종로구 마노커피하우스, 종로구 무에, 종로구 이채 카페, 종로구 카페상국, 종로구 톤티커피, 종로구 해례커피 안국점, 종로구 오종종, 종로구 카페 꼬뮨, 종로구 카페 로쏘, 종로구 카페 수달, 종로구 카페호미, 종로구 9coffeeroasters, 종로구 FN COFFEE, 종로구 연흔 로스터스, 종로구 팀트, 종로구 로켓커피, 종로구 수수커피 디타워점, 종로구 자후, 종로구 킵댓 안국점, 용산구 로칼커피, 용산구 커피품격, 용산구 카키문, 용산구 카페미우, 용산구 에피하우스 용산점, 용산구 올딧세, 용산구 코르츠, 용산구 아투, 용산구 키하라, 용산구 카브커피, 용산구 벨다커피, 용산구 크림즈, 용산구 뉴블커피, 용산구 당케커피, 용산구 차차 용리단길점, 용산구 부클레, 용산구 팟팟, 용산구 고효동
