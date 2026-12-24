# CSV Import Format

BrewMap 카페 입력 CSV는 Excel에서 바로 열 수 있도록 **UTF-8 with BOM**으로 저장합니다.

## 파일

- 기본 입력 파일: `data/seed-cafes.csv`
- 공개 화면은 `/api/cafes`(Supabase), `data/public-cafes.json`, 이 파일 순서로 읽습니다. 앞의 목록을 읽지 못했을 때만 다음 목록을 사용하며, 모두 실패하면 오류를 표시합니다. 다만 `data/public-cafes.json`의 앞 20곳은 배포할 때 첫 화면에 항상 미리 넣고, 목록을 읽으면 그 목록으로 바꿉니다. 첫 화면, `/api/cafes`, 예비 목록은 모두 `src/cafe-order.js`로 정렬하므로 `data/public-cafes.json` 안의 순서는 맞추지 않아도 됩니다.
- 이 파일은 2026년 7월까지 모은 부산 초기 입력 자료 중 현재 공개 목록에 있는 128곳입니다. 공개 목록에서 뺀 카페는 이 파일에서도 빼고 `npm run supabase:seed:sql`로 `supabase/seed.sql`을 다시 만듭니다. 운영 목록 전체와는 다르며, 여기를 고쳐도 운영 DB는 바뀌지 않습니다. 관리자 화면의 CSV 가져오기도 열려 있는 화면에만 반영되고 운영 DB에는 저장되지 않습니다.
- 구분자: comma(`,`)
- 인코딩: UTF-8 with BOM
- 줄바꿈: CRLF 또는 LF 모두 허용
- 여러 값이 들어가는 `capabilities` 컬럼은 pipe(`|`)로 구분합니다.

## 컬럼

| 컬럼 | 필수 | 예시 | 설명 |
| --- | --- | --- | --- |
| `id` | Y | `jeonpo-archive` | 카페 식별용 slug. 소문자 영문, 숫자, hyphen 권장 |
| `name` | Y | `Archive Beans` | 카페명 |
| `city` | Y | `busan` | 도시 코드. `busan` 또는 `seoul` |
| `area` | Y | `서면·전포` | 부산은 아래 상권 이름이나 예전 코드, 서울은 한글 동네 이름. 예: `서면·전포`, `서촌` |
| `address` | Y | `부산 부산진구 전포대로 209` | 한글 주소 |
| `latitude` | Y | `35.1549000` | 위도 |
| `longitude` | Y | `129.0632000` | 경도 |
| `capabilities` | Y | `filter_coffee|single_origin|bean_sales` | 가능한 커피 태그 ID 목록 |
| `confidence` | Y | `A` | 신뢰도. `A`, `B`, `C`, `D`, `X` |
| `verification_source` | Y | `admin_verified` | 검증 출처 |
| `verified_at` | N | `2026-06-01` | 최근 확인일. `YYYY-MM-DD` |
| `naver_map_url` | N | `#` | 네이버 지도 매장 URL. 없으면 앱이 검색 링크를 만듦 |
| `kakao_map_url` | N | `#` | 카카오맵 매장 URL. 없으면 앱이 검색 링크를 만듦 |
| `google_map_url` | N | `#` | Google Maps 매장 URL. 없으면 앱이 검색 링크를 만듦 |

## 허용 값

### `city`

- `busan`
- `seoul`

### `area`

부산은 상권 이름을 쓴다. `data/seed-cafes.csv`에는 상권 이름만 쓸 수 있다. 관리자 화면의 CSV 입력은 상권 이름과 예전 코드를 모두 받지만, 한 파일 안에서 두 형식을 섞지 않는다.

| 구·군 | 예전 코드 | 상권 이름 |
| --- | --- | --- |
| 부산진구 | `jeonpo` | `서면·전포` |
| 강서구 | `gangseo` | `강서` |
| 금정구 | `geumjeong` | `부산대·금정` |
| 해운대구 | `haeundae` | `해운대·달맞이`, `센텀시티`, `송정·오시리아` |
| 수영구 | `gwangan` | `광안리·남천`, `망미·수영` |
| 중구 | `jung` | `남포·광복`, `중앙동` |
| 영도구 | `yeongdo` | `영도` |
| 기장군 | `gijang` | `기장·일광`, `정관`, `송정·오시리아` |
| 연제구 | `yeonje` | `교대`, `연산·시청` |
| 동구 | `dong` | `동구` |
| 동래구 | `dongnae` | `동래` |
| 사하구 | `saha` | `사하` |
| 남구 | `nam` | `남구` |
| 북구 | `buk` | `북구` |
| 사상구 | `sasang` | `사상` |
| 서구 | `seo` | 카페가 없어 정하지 않음 |

스크립트는 `scripts/busan-areas.mjs`의 목록을 쓴다. 상권을 추가하거나 이름을 바꾸면 그 파일과 이 표를 함께 고친다.

### `capabilities`

허용 태그는 `docs/taxonomy.md`의 MVP 필터 태그 15종과 옵션 태그 6종(총 21종)을 따릅니다. 태그 목록, 동의어 매핑, 상호배타 규칙(`kids_zone`/`no_kids_zone` 동시 입력 금지 등)은 taxonomy 문서를 단일 소스로 관리하며 여기에 복제하지 않습니다.

### `verification_source`

`docs/taxonomy.md`의 검증 상태 4종을 따릅니다.

## Excel 저장 주의사항

Excel에서 수정 후 저장할 때는 `CSV UTF-8 (쉼표로 분리) (*.csv)` 형식으로 저장합니다. 일반 `CSV (쉼표로 분리) (*.csv)`를 선택하면 한글이 깨질 수 있습니다.

## Seed 데이터 QA

카페 데이터를 추가하거나 Excel에서 다시 저장한 뒤에는 아래 명령으로 구조와 MVP 준비도를 확인합니다. 데이터 보강 우선순위와 입력 후보는 `npm run data:gaps`로 함께 확인합니다.

```bash
npm run data:check
```

검증 항목:

- UTF-8 BOM 유지 여부
- 필수 컬럼, 중복 헤더, 알 수 없는 컬럼
- `id` 중복과 slug 형식
- 부산 권역 허용값
- 위도/경도 숫자 형식과 부산 카페의 대략 범위
- 층·호수를 뺀 도로명 주소
- 허용된 커피 태그, 중복 태그, 평균 태그 수
- 신뢰도, 검증 출처, 최근 확인일 형식
- 외부 지도 URL 형식

스크립트는 CSV 구조 오류가 있으면 실패합니다. 카페 수 150개 미만, MVP 필터 커버리지 부족, 평균 태그 수 부족 같은 런칭 준비도 항목은 데이터 구축 중에도 계속 실행할 수 있도록 경고로 표시합니다.
