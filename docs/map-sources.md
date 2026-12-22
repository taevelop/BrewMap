# 브루맵 탐색 지도

전국과 도시 화면은 저장소의 경계를 사용한다. 카페 수와 위치는 현재 필터에 맞는 카페에서 집계한다. 동네 선택 시 카페 좌표 범위로 화면을 맞춘다. 서울에 동네를 추가할 때 구 경계를 편집할 필요는 없다.

- `src/korea.json`은 [geoBoundaries gbOpen KOR ADM1](https://www.geoboundaries.org/api/current/gbOpen/KOR/ADM1/)의 Natural Earth 2021 자료를 사용한다. Public Domain.
- `src/seoul.json`은 [geoBoundaries gbOpen KOR ADM2](https://www.geoboundaries.org/api/current/gbOpen/KOR/ADM2/)에서 서울 25개 구를 추출했다. 같은 자료에서 부산과 서울 인근의 육지를 병합해 선택할 수 없는 배경인 `src/surroundings.json`을 만들었다. © geoBoundaries, [citypopulation.de](https://www.citypopulation.de/en/southkorea/admin/), 2020. [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- 두 자료의 simplified GeoJSON에서 작은 도형을 생략하고 경계를 단순화했다. 좌표는 소수점 네 자리로 반올림하고 지명은 한글로 표기했다. 행정 경계와 강은 탐색용 약도다.
- `src/busan.json`은 기존 브루맵 부산 지도를 유지한다.
- 동네 화면은 [OpenFreeMap](https://openfreemap.org/quick_start/)의 [OpenMapTiles](https://openmaptiles.org/) 벡터 타일에서 도로, 건물, 녹지와 물을 그린다. 상세 화면은 기존 래스터 지도를 쓴다. 지도 데이터 © [OpenStreetMap 기여자](https://www.openstreetmap.org/copyright).

빌드 후 `npm run test:explore`로 외부 연결 실패 시의 동작을 확인한다. 환경 변수 `BREWMAP_MAP_QA=1`을 설정하면 서울 서촌과 부산 전포의 벡터 타일 및 상세 지도 연결도 확인한다.
