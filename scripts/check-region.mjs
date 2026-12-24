import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BUSAN_AREAS, BUSAN_AREA_CODES, busanAreaName } from './busan-areas.mjs';
import { BUNDLE_FILES } from './region-bundle.mjs';
import { decodeCsv, readRegionCsv } from './region-csv.mjs';
import { hasPhone, hasPhoneId, maskPhone, oneLine } from './region-keys.mjs';
import {
  SQL_NAME_KEY,
  SQL_ROAD_KEY,
  buildSql,
  checkAreas,
  classify,
  dbCounts,
  nameKey,
  openTestDb,
  parseCafes,
  parsePage,
  parseTaxonomy,
  roadKey,
  saveAll,
  verifySql,
} from './register-region.mjs';

const taxonomy = parseTaxonomy(await readFile('docs/taxonomy.md', 'utf8'));
const catalog = JSON.parse(await readFile('data/public-cafes.json', 'utf8'));
assert.equal(taxonomy.tags.size, 21);
assert.equal(taxonomy.coffeeTags.size, 15);
assert.equal(taxonomy.aliases.get('더치커피'), 'cold_brew');
for (const tag of taxonomy.aliases.values()) assert(taxonomy.tags.has(tag), tag);

const code = (extra) =>
  `(function(d){window.BREWMAP_CAFES=d.r.map(function(x){return{id:x[0],name:x[1],area:d.a[x[2]],address:x[3],lat:x[4],lng:x[5],capabilities:x[6].map(function(i){return d.t[i]}),${extra}};});})`;
const plain = code('confidence:"B",verification_source:"admin_verified",verified_at:"2026-12-22"');
const tags = ['espresso_machine', '필터', '더치커피', '수상한태그'];
const cafesJs = (rows, prefix = plain) => `${prefix}(${JSON.stringify({ a: ['guro', 'jung'], t: tags, r: rows })});`;
const areas = new Map([['guro', '구로']]);
const row = (id, name, address, lat, lng, caps = [0, 1]) => [id, name, 0, address, lat, lng, caps];
const current = [
  { id: 'old-one', name: '기존 카페', city: 'seoul', area: '구로', address: '서울 구로구 새말로 10 1층', latitude: 37.5, longitude: 126.88 },
  { id: 'busan-one', name: '새 카페', city: 'busan', area: 'jung', address: '부산 중구 중앙대로 1', latitude: 35.1, longitude: 129.03 },
];
const run = (rows, options) => classify(parseCafes(cafesJs(rows)), current, { taxonomy, areas, ...options });
const ids = (list) => list.map((item) => (item.cafe ?? item).id);

{
  const [cafe] = parseCafes(
    cafesJs(
      [[...row('a', '가', '서울 구로구 새말로 1', 37.5, 126.8), 'C']],
      code('confidence:x[7]||"B",verification_source:x[8]||"admin_verified",verified_at:x[9]||"2026-12-22"'),
    ),
  );
  assert.deepEqual([cafe.confidence, cafe.source, cafe.verifiedAt], ['C', 'admin_verified', '2026-12-22']);
  // 필드 순서가 바뀌었거나 다른 코드가 오면 추측하지 않고, 파일 안의 코드도 실행하지 않는다.
  assert.throws(() => parseCafes(cafesJs([], plain.replace('name:x[1]', 'name:x[3]'))), /형식/);
  parseCafes('globalThis.regionRan=true;' + cafesJs([]));
  assert.equal(globalThis.regionRan, undefined);
  const link = 'https://pickle.com/m/test';
  const html = (base) =>
    `<script type="application/json" id="mini-app-shell">${JSON.stringify({ base })}</script>var AREAS = [\\n['guro', '구로'], ['insa', '인사·안국']\\n];`;
  const page = parsePage(html(`${link}/f/1/`), link);
  assert.equal(page.cafesUrl, `${link}/f/1/cafes.js`);
  assert.equal(page.areas.get('insa'), '인사·안국');
  // 새 앱은 공백 없이 줄여 쓴다. 뒤에 나오는 다른 AREAS 와 TAGS 는 읽지 않는다.
  const short = html(`${link}/f/1/`).replace(/var AREAS[\s\S]*$/, `var AREAS=[['konkuk','건대'],["hwayang","화양"]];var TAGS=[['decaf','디카페인']];AREAS=new Set(['konkuk']);`);
  assert.deepEqual([...parsePage(short, link).areas], [['konkuk', '건대'], ['hwayang', '화양']]);
  assert.throws(() => parsePage(html('https://example.com/f/1/'), link), /위치/);
  console.log('PASS pickle page and cafes.js are read as data only');
}

{
  const rows = [
    row('new-one', "새 카페 'A'", '서울 구로구 디지털로 5 2층', 37.49, 126.89, [0, 1, 2, 2]),
    row('old-one', '기존 카페', '서울 구로구 새말로 10', 37.5, 126.88),
    row('other-id', '기존카페', '서울특별시 구로구 새말로 10 지하', 37.5, 126.88),
    row('same-road', '옆 카페', '서울 구로구 새말로 10 2층', 37.51, 126.88),
    row('near', '앞 카페', '서울 구로구 구로동로 3', 37.49001, 126.89),
    row('unknown', '모름 카페', '서울 구로구 경인로 7', 37.505, 126.87, [0, 3]),
    row('no-address', '주소 없음', '', 37.5, 126.8),
    row('no-number', '번호 없음', '서울 구로구 디지털로31길', 37.48, 126.8),
    row('no-point', '좌표 없음', '서울 구로구 오리로 1', null, 126.8),
    row('phone', '전화 02-123-4567', '서울 구로구 오리로 9', 37.47, 126.85),
    row('new-one', '겹친 ID', '서울 구로구 오리로 20', 37.46, 126.85),
  ];
  const result = run(rows);
  assert.deepEqual(ids(result.fresh), ['new-one']);
  assert.deepEqual(result.fresh[0].tags, ['espresso_machine', 'filter_coffee', 'cold_brew']);
  assert.equal(result.fresh[0].area, '구로');
  assert.deepEqual(ids(result.existing), ['old-one', 'other-id']);
  assert.deepEqual(result.existing.map((item) => item.changed), [[], ['ID']]);
  assert.deepEqual(ids(result.held), ['same-road', 'near', 'unknown', 'no-address', 'no-number', 'no-point', 'phone', 'new-one']);
  assert.deepEqual([...result.unknownTags], [['수상한태그', ['unknown']]]);
  assert.equal(result.total, result.fresh.length + result.existing.length + result.held.length);
  // 확인한 곳만 넣을 수 있고, 주소나 좌표가 없는 곳은 확인해도 넣지 않는다.
  const confirmed = run(rows, { include: ['near', 'unknown', 'no-point'], exclude: ['same-road'] });
  assert.deepEqual(ids(confirmed.fresh), ['new-one', 'near', 'unknown']);
  assert.deepEqual(confirmed.fresh[2].tags, ['espresso_machine']);
  assert.throws(() => run(rows, { include: ['typo'] }), /typo/);
  assert.deepEqual(ids(run([row('x', '가', '서울 구로구 오리로 1', 37.5, 126.8)], { areas: new Map() }).held), ['x']);
  console.log('PASS new, existing, suspicious and incomplete cafes are separated');

  const sql = buildSql(confirmed.fresh, { name: '구로', date: '2026-12-22' });
  const checked = await verifySql(sql, confirmed.fresh, current);
  assert.deepEqual(checked.rows, [{ city: 'seoul', area: '구로', cafes: 4 }]);
  assert.equal(checked.after.tags, 6);
  await assert.rejects(verifySql(sql, confirmed.fresh.slice(1), current), /등록 결과가 다릅니다/);

  const hidden = [
    { ...current[0], id: 'hidden-id', name: '새카페 (a)', address: '서울특별시 구로구 디지털로 5', status: 'hidden' },
    { ...current[0], id: 'near', name: '다른 상호', address: '서울 구로구 가마산로 1', status: 'closed' },
  ];
  for (const cafe of hidden) {
    const db = await openTestDb([cafe]);
    await assert.rejects(db.exec(sql), new RegExp(`이미 등록된 카페.*${cafe.id} \\(${cafe.status}\\)`));
    await db.exec('rollback');
    assert.deepEqual(await dbCounts(db), { cafes: 1, tags: 0, evidences: 0 });
    await db.close();
  }

  const db = await openTestDb(current);
  const before = await dbCounts(db);
  const lastRow = sql.lastIndexOf(',\n{');
  const cuts = [
    sql.slice(0, lastRow) + sql.slice(sql.indexOf(']$brew$')),
    ...[lastRow, sql.indexOf('insert into public.cafe_capabilities'), sql.indexOf('commit;')].map((end) => sql.slice(0, end)),
  ];
  await assert.rejects(db.exec(cuts[0]), /입력 자료가 잘렸습니다/);
  await db.exec('rollback');
  for (const cut of cuts.slice(1)) {
    await db.exec(cut).catch(() => {});
    await db.exec('rollback');
    assert.deepEqual(await dbCounts(db), before);
  }
  await db.close();
  console.log('PASS SQL adds every cafe once and stops on hidden duplicates or cut input');
}

{
  // 부산은 상권 이름으로 등록한다. 여러 상권으로 나뉜 예전 코드는 추측하지 않고 멈춘다.
  assert.equal(BUSAN_AREAS.length, 21);
  assert.deepEqual([busanAreaName('jeonpo'), busanAreaName('정관'), busanAreaName('gwangan'), busanAreaName('seo')], ['서면·전포', '정관', null, null]);
  const busan = (id, area, number) => ({
    id,
    name: `부산 ${id}`,
    area,
    address: `부산 수영구 시험로 ${number}`,
    lat: 35.1 + number / 1000,
    lng: 129.1,
    capabilities: ['decaf'],
    confidence: 'B',
    verification_source: 'admin_verified',
    verified_at: '2026-12-22',
  });
  const sort = (items, options) => classify(parseCafes(JSON.stringify(items)), current, { taxonomy, ...options });
  const named = sort([busan('b-1', '망미·수영', 1), busan('b-2', 'jeonpo', 2), busan('b-3', '광안리', 3)]);
  assert.deepEqual(named.fresh.map((cafe) => cafe.area), ['망미·수영', '서면·전포']);
  assert.match(named.held[0].problems.join(), /상권 목록에 없는 지역\(광안리\)/);
  const mixed = [busan('b-1', '망미·수영', 1), busan('b-4', 'gwangan', 4), busan('b-5', 'seo', 5)];
  assert.throws(() => sort(mixed), /b-4 .*gwangan → 광안리·남천, 망미·수영\n.*b-5 .*seo → 정한 상권 없음/);
  assert.deepEqual(ids(sort(mixed, { exclude: ['b-4', 'b-5'] }).fresh), ['b-1']);
  assert.equal(sort([busan('b-4', 'gwangan', 4)], { areas: new Map([['gwangan', '광안리·남천']]) }).fresh[0].area, '광안리·남천');
  // 이미 등록된 카페는 예전 코드로 와도 등록 대상이 아니므로 멈추지 않는다.
  assert.deepEqual(ids(sort([busan('busan-one', 'jung', 6)]).existing), ['busan-one']);
  await verifySql(buildSql(named.fresh, { name: '부산', date: '2026-12-22' }), named.fresh, current);
  for (const cafe of catalog.filter((cafe) => cafe.city === 'busan'))
    assert(BUSAN_AREAS.includes(cafe.area) || BUSAN_AREA_CODES[cafe.area]?.length, `${cafe.id}: ${cafe.area}`);
  console.log('PASS Busan cafes use fixed area names and split old codes stop the run');
}

{
  const review = '후기에만 있는 문구';
  const evidence = (tag, confidence, source_type, checked_at, url = `https://example.com/${tag}`) => ({
    tag,
    confidence,
    source_type,
    url,
    quote: review,
    checked_at,
  });
  const item = (id, number, extra = {}) => ({
    id,
    name: `카페 ${id}`,
    area: 'guro',
    address: `서울 구로구 오리로 ${number}`,
    lat: 37.49 + number / 1000,
    lng: 126.85,
    capabilities: ['filter_coffee', 'decaf'],
    confidence: 'C',
    verification_source: 'admin_verified',
    verified_at: '2026-12-22',
    evidence_summary: review,
    sources: [
      { label: review, url: 'https://example.com/place' },
      { label: '같은 출처', url: `https://example.com/place#:~:text=${encodeURIComponent(review)}` },
    ],
    tag_evidence: [
      evidence('filter_coffee', 'C', 'user_report', '2026-12-21'),
      evidence('filter_coffee', 'B', 'menu_photo', '2026-12-10'),
      evidence('filter_coffee', 'B', 'owner_verified', '2026-12-20'),
      evidence('decaf', 'C', 'user_report', '2026-12-19'),
    ],
    decision: 'register',
    hold_reasons: [],
    ...extra,
  });
  const bad = (id, number, change) =>
    item(id, number, { tag_evidence: [{ ...evidence('filter_coffee', 'B', 'menu_photo', '2026-12-20'), ...change }, evidence('decaf', 'C', 'user_report', '2026-12-19')] });
  const items = [
    item('good', 1),
    bad('bad-grade', 2, { confidence: 'D' }),
    bad('bad-source', 3, { source_type: 'blog' }),
    bad('bad-url', 4, { url: 'javascript:alert(1)' }),
    bad('no-url', 5, { url: null }),
    bad('bad-date', 6, { checked_at: '2026-02-30' }),
    bad('bad-tag', 7, { tag: 'pet_friendly' }),
    item('no-evidence', 8, { tag_evidence: undefined }),
    item('extra-evidence', 9, { capabilities: ['decaf'] }),
    item('bad-place', 10, { sources: [{ url: 'ftp://example.com' }] }),
    item('phone-url', 11, { sources: [{ url: 'https://example.com/?tel=010-1234-5678' }] }),
    item('bad-decision', 12, { decision: 'maybe' }),
    item('late-hold', 13, { decision: 'hold', hold_reasons: ['single_source'] }),
    item('both', 14),
  ];
  const survey = {
    verified_at: '2026-12-22',
    items,
    holds: [item('held', 15, { name: null, address: null, lat: null, capabilities: null, tag_evidence: null, decision: 'register' })],
    excluded: [item('both', 14, { decision: 'exclude' })],
  };
  const sort = (text, options) => classify(parseCafes(text), current, { taxonomy, areas, ...options });
  const result = sort(JSON.stringify(survey), { include: ['bad-grade', 'bad-url', 'late-hold', 'held'] });
  assert.deepEqual(ids(result.fresh), ['good']);
  assert.deepEqual(ids(result.surveyHeld), ['late-hold', 'held']);
  assert.deepEqual(ids(result.surveyExcluded), ['both']);
  assert.deepEqual(ids(result.held), [
    ...['bad-grade', 'bad-source', 'bad-url', 'no-url', 'bad-date', 'bad-tag', 'no-evidence', 'extra-evidence'],
    ...['bad-place', 'phone-url', 'bad-decision', 'both'],
  ]);
  const why = new Map(result.held.map(({ cafe, problems }) => [cafe.id, problems.join()]));
  for (const [id, reason] of [
    ['bad-grade', /등급 D/],
    ['bad-source', /출처 종류 blog/],
    ['bad-url', /주소/],
    ['bad-date', /확인일 2026-02-30/],
    ['bad-tag', /근거가 없는 태그: filter_coffee/],
    ['no-evidence', /근거가 없는 태그: filter_coffee, decaf/],
    ['extra-evidence', /목록에 없는 태그의 근거: filter_coffee/],
    ['bad-decision', /maybe/],
    ['both', /보류·제외한 목록/],
  ])
    assert.match(why.get(id), reason);
  assert.deepEqual([...result.unknownTags], [['pet_friendly', ['bad-tag']]]);

  // cafes.js에 담긴 JSON도 같은 결과여야 한다. 근거를 담은 줄인 형식은 근거를 버리지 않고 중단한다.
  assert.deepEqual(ids(sort(`window.BREWMAP_CAFES = ${JSON.stringify(items.slice(0, 1))};\n`).fresh), ['good']);
  assert.throws(() => parseCafes(cafesJs([], plain.replace('confidence:', 'tag_evidence:x[7],confidence:'))), /줄이지 않은 JSON/);
  assert.throws(() => parseCafes('{"cafes":[]}'), /items/);

  // 기존 형식과 새 형식을 한 SQL로 실행해 태그별 값과 공개되는 근거를 확인한다.
  const old = run([row('plain', '근거 없는 형식', '서울 구로구 디지털로 5', 37.49, 126.89)]).fresh;
  const cafes = [...result.fresh, ...old];
  const sql = buildSql(cafes, { name: '구로', date: '2026-12-22' });
  await verifySql(sql, cafes, current);
  const db = await openTestDb(current);
  await db.exec(sql);
  const all = async (query) => (await db.query(query)).rows.map((line) => Object.values(line));
  assert.deepEqual(
    await all(`select cafe_id, capability_id, confidence, verification_source, verified_at::text
from cafe_capabilities order by cafe_id, capability_id`),
    [
      ['good', 'decaf', 'C', 'user_report', '2026-12-19'],
      ['good', 'filter_coffee', 'B', 'owner_verified', '2026-12-20'],
      ['plain', 'espresso_machine', 'B', 'admin_verified', '2026-12-22'],
      ['plain', 'filter_coffee', 'B', 'admin_verified', '2026-12-22'],
    ],
  );
  assert.deepEqual(
    await all(`select cafe_id, capability_id, evidence_type, content from evidences
order by cafe_id, capability_id nulls first, content, evidence_type`),
    [
      ['good', null, 'admin_verified', '2026-12-22 브루맵 피클 구로 교차검증 완료 · good'],
      ['good', null, 'admin_verified', '2026-12-22 확인 · https://example.com/place'],
      ['good', 'decaf', 'user_report', '2026-12-19 확인 · https://example.com/decaf'],
      ['good', 'filter_coffee', 'menu_photo', '2026-12-10 확인 · https://example.com/filter_coffee'],
      ['good', 'filter_coffee', 'owner_verified', '2026-12-20 확인 · https://example.com/filter_coffee'],
      ['good', 'filter_coffee', 'user_report', '2026-12-21 확인 · https://example.com/filter_coffee'],
      ['plain', null, 'admin_verified', '2026-12-22 브루맵 피클 구로 교차검증 완료 · plain'],
    ],
  );
  await db.close();
  assert(!sql.includes(review) && !sql.includes(encodeURIComponent(review)));
  console.log('PASS tag evidence is stored per tag without review text, and survey holds stay out of SQL');
}

{
  // 앱의 실제 목록에서 JS와 SQL의 상호·주소 비교값이 같아야 한다.
  const db = await openTestDb(catalog);
  const { rows } = await db.query(`select c.id, ${SQL_NAME_KEY} as name, ${SQL_ROAD_KEY} as road from cafes c`);
  await db.close();
  const byId = new Map(catalog.map((cafe) => [cafe.id, cafe]));
  assert.equal(rows.length, catalog.length);
  for (const { id, name, road } of rows)
    assert.deepEqual([name, road], [nameKey(byId.get(id).name), roadKey(byId.get(id).address)]);
  assert.equal(roadKey('부산 동구 중앙대로180번길'), '부산 동구 중앙대로180번길');
  assert.equal(roadKey('서울 용산구 한강대로84길 5-8 데일리루틴'), '한강대로84길 5-8');
  console.log('PASS duplicate keys match between JS and SQL for', rows.length, 'cafes');
}

{
  // 검증을 마친 CSV
  const head = '앱,지역,ID,상호,주소,위도,경도,태그,분류,확인할 점,전화번호,확인일';
  const line = (id, change = {}) => {
    const cafe = {
      app: '건대·화양', area: '건대', id, name: `카페 ${id}`, address: `서울 광진구 ${id}로 1`, lat: 37.54, lng: 127.07,
      tags: 'espresso_machine decaf', group: '문제 없음(출처만 없음)', check: '', phone: '02-123-4567', day: '2026-12-24', ...change,
    };
    return Object.values(cafe).map((value) => (/[",\n]/.test(value) ? `"${String(value).replaceAll('"', '""')}"` : value)).join(',');
  };
  const csv = (...lines) => `\uFEFF${[head, ...lines].join('\r\n')}\r\n`;
  const [quoted] = readRegionCsv(csv(line('q', { address: '서울 광진구 능동로 1, 2층', name: '"따옴표" 카페' })));
  assert.deepEqual([quoted.address, quoted.name, quoted.tags], ['서울 광진구 능동로 1, 2층', '"따옴표" 카페', ['espresso_machine', 'decaf']]);
  assert(!JSON.stringify(quoted).includes('123-4567'));
  assert.deepEqual(
    ['문제 없음', '문제 없음(출처만 없음)', '문제 없음(폐업)', '문제 없음 아님', '확인 필요', '제외 추천', ''].map((group) => readRegionCsv(csv(line('g', { group })))[0].decision),
    ['register', 'register', 'hold', 'hold', 'hold', 'exclude', 'hold'],
  );
  assert.throws(() => readRegionCsv(csv(line('x')).replace('위도', '위 도')), /칸이 없습니다: 위도/);
  assert.throws(() => readRegionCsv(csv(line('x')).replace('확인할 점', '상호')), /같은 이름의 칸/);
  assert.throws(() => readRegionCsv(csv('건대·화양,건대,x')), /1번째 카페는 칸이 3개/);
  assert.throws(() => readRegionCsv(csv(line('x')) + '건대·화양,"잘린'), /따옴표가 닫히지/);
  assert.throws(() => readRegionCsv(csv()), /카페가 없습니다/);
  assert.throws(() => decodeCsv(Buffer.from([0xb0, 0xa1])), /UTF-8/);
  const phones = [
    ...['02-123-4567', '0212345678', '02-9876543', '050713987654', '0507-1398-7654', '1588-1234', '15889876', '010 1234 5678'],
    ...['+821098765432', '+82 10-9876-5432', '821098765432', '02–123–4567', '010—1234—5678', '０２－１２３－４５６７', '02 - 123 - 4567'],
    ...['02/123/4567', '010·1234·5678', '010-1234\n-5678', '02)123-4567', '(031) 123.4567', '010\u200b1234\u200b5678', '123-4567'],
  ];
  for (const phone of phones) {
    assert(hasPhone(`가 ${phone}`) && hasPhone(`서울 광진구 능동로 1 ${phone}`), phone);
    assert(!/\d{4}/.test(oneLine(`가 ${phone}`)), phone);
  }
  for (const text of ['서울 송파구 백제고분로48나길 3-31 1층', '서울 송파구 올림픽로 240 1층 1023호, 1024호', '2026-12-24', '2026-12-24 1024 → 1135'])
    assert(!hasPhone(text), text);
  assert(!hasPhoneId('buk-kakao-1617612165') && hasPhoneId('cafe-010-1234-5678') && hasPhoneId('cafe-0212345678'));
  assert.equal(maskPhone('문의 02-123-4567'), '문의 (전화번호 뺌)');
  for (const { id, name, address } of catalog) {
    assert(!hasPhone(name) && !hasPhone(address) && !hasPhoneId(id), id);
    const shown = `${name} | ${address} | ${id}`;
    assert.equal(maskPhone(shown), shown);
  }

  const near = (area, address) => [{ id: 'z', city: 'seoul', area, address }];
  assert.throws(() => checkAreas(near('건대', '서울 광진구 능동로 1'), current), /--new-areas "건대"\n새 지역\n  건대 \| 광진구 \| 1곳/);
  assert.deepEqual(checkAreas(near('건대', '서울 광진구 능동로 1'), current, ['건대']), [{ area: '건대', gu: '광진구', count: 1, mixed: false }]);
  assert.throws(() => checkAreas(near('구로', '서울 구로구 새말로 1'), current, ['구로']), /새 지역이 아닙니다: 구로/);
  assert.throws(
    () => checkAreas([...near('건대', '서울 광진구 능동로 1'), ...near('건대', '서울 성동구 능동로 1')], current, ['건대']),
    /구가 둘 이상임: 광진구 1, 성동구 1/,
  );
  for (const address of ['서울 능동로 1', '서울 광진귀구 능동로 1'])
    assert.throws(() => checkAreas(near('건대', address), current, ['건대']), /구를 읽을 수 없음/);
  checkAreas(near('구로', '서울 구로구 새말로 1'), current);
  assert.throws(() => checkAreas(near('구로', '서울 금천구 새말로 1'), current), /「구로」 은 구로구 인데 주소는 금천구/);
  assert.throws(() => checkAreas(near('구 로', '서울 구로구 새말로 1'), current), /이미 쓰는 이름은 「구로」/);

  // 뺀 곳과 같은 매장, 지역 가운데에서 먼 좌표는 보류하고 --include 로만 넣는다.
  const sort = (lines, include = []) => classify(readRegionCsv(csv(...lines)), current, { taxonomy, include });
  const spot = (id, lat, change) => line(id, { lat, ...change });
  const twin = { name: '같은 카페', address: '서울 광진구 능동로 9 2층' };
  const twins = [spot('t-1', 37.54, twin), spot('t-1', 37.54, { ...twin, group: '제외 추천' }), spot('t-2', 37.55, { ...twin, name: '같은카페', group: '확인 필요' })];
  assert.deepEqual(sort(twins).held[0].checks, ['조사에서 보류한 곳과 상호·주소가 같음: t-2', '조사에서 제외한 곳과 상호·주소가 같음: t-1']);
  assert.deepEqual(ids(sort(twins, ['t-1']).fresh), ['t-1']);
  const spread = [spot('s-1', 37.54), spot('s-2', 37.541), spot('s-3', 37.542), spot('s-4', 37.543), spot('s-5', 37.6)];
  assert.deepEqual(ids(sort(spread).fresh), ['s-1', 's-2', 's-3', 's-4']);
  assert.match(sort(spread).held[0].checks[0], /「건대」 의 가운데에서 6\.\dkm/);
  assert.equal(sort(spread, ['s-5']).fresh.length, 5);

  const folder = await mkdtemp(path.join(tmpdir(), 'brewmap-region-'));
  const at = (name) => path.join(folder, name);
  const list = `[\r\n${current.map((cafe) => JSON.stringify(cafe)).join(',\r\n')}\r\n]\r\n`;
  await writeFile(at('current.json'), JSON.stringify(current));
  await writeFile(at('list.json'), list);
  await mkdir(at('out'));
  const cli = async (text, ...options) => {
    await writeFile(at('in.csv'), text);
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ['scripts/register-region.mjs', at('in.csv'), '--name', '건대', '--date', '2026-12-24', '--current', at('current.json'), '--out', at('out'), '--list', at('list.json'), ...options],
      { encoding: 'utf8' },
    );
    return { status, text: stdout + stderr };
  };
  const stops = async (text, reason, ...options) => {
    const before = [await readdir(at('out')), await readFile(at('list.json'), 'utf8')];
    const result = await cli(text, ...options);
    assert.match(result.text, reason);
    assert(!result.text.includes('123-4567'), result.text);
    assert.deepEqual([await readdir(at('out')), await readFile(at('list.json'), 'utf8')], before);
  };
  try {
    await stops(csv(line('a', { day: '' })), /확인일이 없는 카페가 1곳/);
    await stops(csv(line('a', { area: '구로' })), /「구로」 은 구로구 인데 주소는 광진구/);
    await stops(csv(line('a', { app: "건대'" })), /앱 이름을 쓸 수 없습니다/, '--new-areas', '건대');
    await stops(csv(line('a', { day: '2999-01-01' })), /오늘\(.*\)보다 뒤인 카페가 1곳 있습니다: a/);
    await stops(csv(line('a', { day: '' })), /--verified 의 확인일이 오늘/, '--verified', '2999-01-01');
    await stops(csv(line('a')), /허용하지 않은 새 지역이 있습니다/);
    await stops(csv(line('a', { area: '건데' })), /새 지역이 아닙니다: 건대[\s\S]*건데 \| 광진구/, '--new-areas', '건대');
    await stops(csv(line('a', { group: '확인 필요', check: '문의 02-123-4567' })), /조사에서 보류한 곳[\s\S]*카페 a[\s\S]*등록할 새 카페가 없어/);
    await stops(csv(`${line('a')},더 있는 칸`), /칸이 13개입니다/);
    await stops(csv(line('a')).replace('확인일', '등급').replace('2026-12-24', 'C'), /등급 B/, '--verified', '2026-12-24', '--new-areas', '건대');
    await stops(
      csv(line('a', { name: '카페 02-123-4567' }), line('b', { lat: '' }), line('c', { lat: '삼십칠' }), line('d', { tags: '' }), line('e', { day: '2026.12.24' }), line('f', { area: '' }), line('g', { id: 'G 1' }), line('h', { name: '줄\n바꿈' }), line('i', { name: '숨은\u200b글자' }), line('j', { address: '서울 광진구 j로 1 [전화번호 삭제]' })),
      /신규 0 \+ 이미 있음 0 \+ 보류 10/,
    );
    await writeFile(at('list.json'), list.replace('기존 카페', '이름이 다름'));
    await stops(csv(line('a')), /공개 목록과 운영 목록이 1곳 다릅니다.*old-one/, '--new-areas', '건대');
    await writeFile(at('list.json'), list);

    // 하나는 중복 의심으로 빠진다. 확인하고 다시 실행하면 목록에 겹치지 않게 들어간다.
    const good = csv(line('a'), line('b', { address: '서울 광진구 b로 1', lat: 37.5400123456, area: '화양' }), line('c', { lat: 37.6, group: '제외 추천' }), line('old-one', { name: '기존 카페', address: current[0].address, area: '구로' }));
    const allow = ['--new-areas', '건대,화양'];
    const first = await cli(good, ...allow);
    assert.equal(first.status, 0, first.text);
    assert.match(first.text, /신규 1 \+ 이미 있음 1 \+ 보류 1 [\s\S]*조사 제외 1/);
    await stops(good, /--replace 를 붙여/, '--include', 'b', ...allow);
    const second = await cli(good, '--include', 'b', '--replace', ...allow);
    assert.equal(second.status, 0, second.text);
    const text = await readFile(at('list.json'), 'utf8');
    assert(text.startsWith(list.slice(0, -5)) && text.endsWith('}\r\n]\r\n'));
    assert.deepEqual(JSON.parse(text).map((cafe) => cafe.id), ['old-one', 'busan-one', 'a', 'b']);
    assert.equal(JSON.parse(text)[3].latitude, 37.5400123);
    const [made] = await readdir(at('out'));
    assert.equal(made, '새카페-건대-20261224');
    assert.deepEqual((await readdir(at(`out/${made}`))).sort(), [...BUNDLE_FILES, '안내.md'].sort());
    for (const name of await readdir(at(`out/${made}`))) assert(!(await readFile(at(`out/${made}/${name}`), 'utf8')).includes('123-4567'), name);
    assert(!text.includes('123-4567') && !(first.text + second.text).includes('123-4567'));

    // 앞에서 만든 공개 목록을 --current 로 주면 이어서 만든다. 태그가 다른 곳은 수만 알린다.
    await writeFile(at('after.json'), text.replace('["decaf","espresso_machine"]', '["decaf"]'));
    const next = await cli(csv(line('n', { app: '여의도', lat: 37.52, area: '화양' })), '--name', '여의도', '--current', at('after.json'));
    assert.equal(next.status, 0, next.text);
    assert.match(next.text, /태그나 좌표가 1곳 다릅니다[^\n]*: a\n/);
    assert.match(await readFile(at('out/새카페-여의도-20261224/2-등록.sql'), 'utf8'), /시작 수가 4 \/ 3 \/ 1 이/);

    // 쓰다가 실패하면 앞의 파일을 그대로 두고, 일부가 바뀌었으면 쓰지 말라고 알린다.
    const pair = ['x', 'y'].map((name) => ({ file: at(`save/${name}.sql`), text: 'new' }));
    await saveAll(pair.map((entry) => ({ ...entry, text: 'old' })));
    const failAt = (number, work) => {
      let calls = 0;
      return (...args) => ((calls += 1) === number ? Promise.reject(new Error('막힘')) : work(...args));
    };
    const saved = () => Promise.all(pair.map(({ file }) => readFile(file, 'utf8')));
    await assert.rejects(saveAll(pair, true, { write: failAt(2, writeFile) }), /바뀐 파일은 없습니다/);
    await assert.rejects(saveAll(pair, true, { move: failAt(1, rename) }), /바뀐 파일은 없습니다/);
    assert.deepEqual(await saved(), ['old', 'old']);
    await assert.rejects(saveAll(pair, true, { move: failAt(2, rename) }), /SQL은 쓰지 말고 --replace/);
    assert.deepEqual((await readdir(at('save'))).sort(), ['x.sql', 'y.sql']);
    await saveAll(pair, true);
    assert.deepEqual(await saved(), ['new', 'new']);

    // 2번은 시작 수가 다르거나, 숨긴 카페와 겹치거나, 잘린 입력이면 아무것도 바꾸지 않는다.
    const sql = await readFile(at(`out/${made}/${BUNDLE_FILES[1]}`), 'utf8');
    const hidden = { ...current[0], id: 'hidden-a', name: '카페 A', address: '서울특별시 광진구 a로 1 3층', status: 'hidden' };
    for (const [cafes, input, reason] of [
      [current.slice(1), sql, /시작 수가 예상과 달라/],
      [[...current, hidden], sql, /이미 등록된 카페가 있어 중단했습니다: a ↔ hidden-a \(hidden\)/],
      [current, sql.replace(/\{"id":"a".*\n/, ''), /입력 자료가 잘렸습니다/],
    ]) {
      const db = await openTestDb(cafes);
      const before = await dbCounts(db);
      await assert.rejects(db.exec(input), reason);
      await db.exec('rollback');
      assert.deepEqual(await dbCounts(db), before);
      await db.close();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  console.log('PASS verified CSV makes four SQL files and the public list, and wrong input changes nothing');
}
