# 브루맵 2.0

마시고 싶은 커피로 카페를 찾고, 다녀온 곳을 기록하는 웹 지도입니다.

부산과 서울을 한 지도에서 탐색할 수 있습니다. 서울은 서촌·북촌, 용산, 압구정, 성수, 연남, 이태원, 을지로·명동, 합정·망원, 홍대·신촌, 삼성·역삼, 잠실·송파, 영등포 일대를 다룹니다. `서촌 디카페인`처럼 지역과 메뉴를 함께 검색하거나, 카페를 저장하고 방문일과 메모를 남겨 보세요. 기록은 사용 중인 기기에만 저장됩니다.

## 빠른 시작

Node.js 22와 npm이 필요합니다.

```sh
npm ci
npm run dev
```

[로컬 브루맵](http://localhost:3000)을 엽니다. Supabase 설정 없이도 기본 카페 목록과 기기 내 기록을 사용할 수 있습니다.

## 검사

```sh
npm run lint
npm run data:check
npm run test:records
npm run test:region
npm run build
npm run test:explore
npm run test:seo
npm run test:signal
```

`test:explore`, `test:seo`, `test:signal`은 빌드한 뒤 실행합니다. `test:explore`와 `test:signal`에는 Chrome이 필요합니다.

## 배포와 미리보기

`main`에 병합하면 Vercel이 운영에 배포합니다. 하루 배포 한도를 아끼려고 다른 브랜치와 PR은 자동으로 배포하지 않습니다([vercel.json](vercel.json)). PR에 Vercel 상태가 없는 것이 정상입니다.

미리보기가 필요하면 확인할 커밋을 `preview/`로 시작하는 브랜치에 올리고, 다 본 뒤 지웁니다. 올릴 때마다 배포 한도를 1회 씁니다.

```sh
git push origin HEAD:refs/heads/preview/<주제>
git push origin --delete preview/<주제>
```

## 더 알아보기

- [작업 현황](docs/work-board.md)
- [2.0 변경 사항과 검수·배포 절차](docs/brewmap-2-release.md)
- [Supabase 설정](docs/supabase-setup.md)
- [카페 데이터 형식](docs/csv-format.md)과 [태그 기준](docs/taxonomy.md)
- [지도 자료 출처](docs/map-sources.md)와 [외부 지도 연결 방식](docs/place-links-research.md)
