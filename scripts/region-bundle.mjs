// 서울 새 카페 등록 묶음: 실행 전 확인, 등록, 실행 후 확인, 되돌리기 SQL과 안내, 공개 목록.
import { SQL_NAME_KEY, SQL_ROAD_KEY, hasPhone, nameKey, roadKey } from './region-keys.mjs';

export const BUNDLE_FILES = ['1-실행전-확인.sql', '2-등록.sql', '3-실행후-확인.sql', '4-되돌리기.sql'];
const COLUMNS =
  '(id text, name text, area text, address text, lat numeric, lng numeric, tags jsonb, verified_at date, note text, name_key text, road_key text)';
const count = (list, test) => list.filter(test).length;
const tagTotal = (cafes) => cafes.reduce((sum, cafe) => sum + cafe.tags.length, 0);

export function groupCounts(cafes, key) {
  const counts = new Map();
  for (const cafe of cafes) counts.set(cafe[key], (counts.get(cafe[key]) ?? 0) + 1);
  return counts;
}

function checkCafes(cafes) {
  for (const cafe of cafes) {
    if (cafe.city !== 'seoul') throw new Error(`등록 묶음은 서울 카페만 만듭니다: ${cafe.id}`);
    if (cafe.evidence || cafe.confidence !== 'B' || cafe.source !== 'admin_verified')
      throw new Error(`등록 묶음은 등급 B, 출처 admin_verified 만 받습니다: ${cafe.id}`);
    if (!/^[\p{L}\p{N}·\- ]+$/u.test(cafe.label ?? '') || hasPhone(cafe.label))
      throw new Error(`앱 이름을 쓸 수 없습니다: ${cafe.id}`);
    if (!/^[\p{L}\p{N}·\- ]+$/u.test(cafe.area)) throw new Error(`지역 이름을 쓸 수 없습니다: ${cafe.id}`);
  }
}

// current: 등록 전 운영 목록. 시작 수와 지역별 정상 값을 여기서 센다.
export function buildBundle(cafes, current, { date }) {
  checkCafes(cafes);
  const active = current.filter((cafe) => (cafe.status ?? 'active') === 'active');
  const total = active.length;
  const seoul = count(active, (cafe) => cafe.city === 'seoul');
  const busan = count(active, (cafe) => cafe.city === 'busan');
  const size = cafes.length;
  const tags = tagTotal(cafes);
  const areas = groupCounts(cafes, 'area');
  const labels = [...groupCounts(cafes, 'label')].map(([label, number]) => `${label} ${number}`).join(', ');
  const areaBefore = (area) => count(active, (cafe) => cafe.city === 'seoul' && cafe.area === area);

  const json = cafes
    .map((cafe) =>
      JSON.stringify({
        id: cafe.id,
        name: cafe.name,
        area: cafe.area,
        address: cafe.address,
        lat: cafe.lat,
        lng: cafe.lng,
        tags: [...cafe.tags].sort(),
        verified_at: cafe.verifiedAt,
        note: `${date} 브루맵 피클 ${cafe.label} 자료 등록 · ${cafe.id}`,
        name_key: nameKey(cafe.name),
        road_key: roadKey(cafe.address),
      }),
    )
    .join(',\n');
  if (/\$(brew|do)\$/.test(json)) throw new Error('자료에 SQL 구분자와 같은 글자가 있습니다.');
  const input = `$brew$[${json}]$brew$::jsonb`;
  const table = 'n_input i';
  const records = `jsonb_to_recordset(n_input) as i${COLUMNS}`;

  // 이번 카페와 id, 이름, 도시, 지역, 주소, 좌표, 태그(등급 · 출처 · 확인일 포함)가 모두 같은 행
  const same = (rows, status) => `select count(*) from ${rows} join public.cafes c on c.id = i.id
    where (c.name, c.city, c.area, c.address, c.latitude, c.longitude, c.status) = (i.name, 'seoul', i.area, i.address, i.lat, i.lng, '${status}')
      and (select jsonb_agg(jsonb_build_array(t.capability_id, t.confidence, t.verification_source, t.verified_at) order by t.capability_id collate "C") from public.cafe_capabilities t where t.cafe_id = c.id)
        = (select jsonb_agg(jsonb_build_array(g.tag, 'B', 'admin_verified', i.verified_at) order by g.tag collate "C") from jsonb_array_elements_text(i.tags) g(tag))`;
  const clash = (rows) =>
    `${rows} join public.cafes c on c.id = i.id or (c.city = 'seoul' and ${SQL_NAME_KEY} = i.name_key and ${SQL_ROAD_KEY} = i.road_key)`;
  const activeCount = (condition = '') => `(select count(*) from public.cafes where status = 'active'${condition})`;
  const report = (rows) => `with n_input as (select * from jsonb_to_recordset(${input}) as x${COLUMNS})
select "항목", "값", "정상 값", case when "값" = "정상 값" then '맞음' else '다름' end as "맞음"
from (values
${rows.map(([name, value, expected], index) => `  (${index + 1}, '${name}', ${value}, ${expected})`).join(',\n')}
) as v(n, "항목", "값", "정상 값") order by n;\n`;
  const cities = (added) => [
    ['운영 중 전체', activeCount(), total + added],
    ['서울', activeCount(" and city = 'seoul'"), seoul + added],
    ['부산', activeCount(" and city = 'busan'"), busan],
  ];
  const zones = (added) =>
    [...areas].map(([area, number]) => [
      area,
      activeCount(` and city = 'seoul' and area = '${area}'`),
      areaBefore(area) + (added ? number : 0),
    ]);
  const menus = [...new Set(cafes.flatMap((cafe) => cafe.tags))].sort();
  const before = report([
    ...cities(0),
    [`이번 ${size}곳과 같은 ID`, '(select count(*) from public.cafes c join n_input i on i.id = c.id)', 0],
    [`이번 ${size}곳과 같은 매장(상호·주소)`, `(select count(distinct i.id) from ${clash(table)})`, 0],
    ...zones(false),
    ['필요한 메뉴 종류', `(select count(*) from public.coffee_capabilities where id in (${menus.map((tag) => `'${tag}'`).join(', ')}))`, menus.length],
  ]);
  const after = report([
    ...cities(size),
    ...zones(true),
    [`이번 ${size}곳 중 정보와 태그가 모두 맞는 곳`, `(${same(table, 'active')})`, size],
    [`이번 ${size}곳의 태그`, '(select count(*) from public.cafe_capabilities t join n_input i on i.id = t.cafe_id)', tags],
    [`이번 ${size}곳의 등록 기록`, '(select count(*) from public.evidences e join n_input i on i.id = e.cafe_id and i.note = e.content)', size],
  ]);
  const undone = report([...cities(0), ...zones(false), ['숨긴 이번 카페', `(${same(table, 'hidden')})`, size]]);

  const start = (declarations) => `begin;
do $do$
declare
  n_input jsonb := ${input};
  n_active int;
  n_hidden int;
${declarations}begin
  if jsonb_array_length(n_input) <> ${size} or (select sum(jsonb_array_length(x->'tags')) from jsonb_array_elements(n_input) x) <> ${tags} then
    raise exception '입력 자료가 잘렸습니다. 파일 전체를 붙여 넣으세요.';
  end if;
  lock table public.cafes, public.cafe_capabilities in share row exclusive mode;
  n_active := (${same(records, 'active')});
  n_hidden := (${same(records, 'hidden')});
`;
  const [first, second, third, fourth] = BUNDLE_FILES;
  const files = {
    [first]: `-- 1. 실행 전 확인. 조회만 한다. 모든 줄이 「맞음」이어야 한다.\n${before}`,
    [second]: `-- 2. 등록. 새 카페 ${size}곳(${labels})을 더한다. 기존 카페는 바꾸지 않는다.
-- 시작 수가 ${total} / ${seoul} / ${busan} 이 아니거나 같은 ID · 같은 매장이 있으면 아무것도 바꾸지 않고 멈춘다. 다시 실행하면 아무것도 바꾸지 않는다.
${start('  n_total int;\n  n_seoul int;\n  n_busan int;\n  n_clash text;\n')}  if n_active = ${size} then
    return; -- 이미 끝난 상태. 아무것도 바꾸지 않는다.
  end if;
  select count(*), count(*) filter (where city = 'seoul'), count(*) filter (where city = 'busan')
    into n_total, n_seoul, n_busan from public.cafes where status = 'active';
  if (n_total, n_seoul, n_busan) <> (${total}, ${seoul}, ${busan}) then
    raise exception '시작 수가 예상과 달라 중단했습니다. 전체 %/${total}, 서울 %/${seoul}, 부산 %/${busan}', n_total, n_seoul, n_busan;
  end if;
  select string_agg(i.id || ' ↔ ' || c.id || ' (' || c.status || ')', ', ' order by i.id) into n_clash
  from ${clash(records)}
  where n_hidden <> ${size} or c.id <> i.id;
  if n_clash is not null then
    raise exception '이미 등록된 카페가 있어 중단했습니다: %', n_clash;
  end if;

  if n_hidden = ${size} then
    -- 4번으로 숨긴 뒤 다시 등록하는 경우. 숨긴 행을 다시 보이게 한다.
    update public.cafes set status = 'active', updated_at = now()
    where id in (select x->>'id' from jsonb_array_elements(n_input) x);
  else
    insert into public.cafes (id, name, city, area, address, latitude, longitude, status)
    select id, name, 'seoul', area, address, lat, lng, 'active' from ${records};
    insert into public.cafe_capabilities (cafe_id, capability_id, confidence, verification_source, verified_at)
    select i.id, t.tag, 'B', 'admin_verified', i.verified_at
    from ${records} cross join lateral jsonb_array_elements_text(i.tags) t(tag);
    insert into public.evidences (cafe_id, evidence_type, content, created_by)
    select id, 'admin_verified', note, null from ${records};
  end if;

  select count(*), count(*) filter (where city = 'seoul'), count(*) filter (where city = 'busan')
    into n_total, n_seoul, n_busan from public.cafes where status = 'active';
  if (n_total, n_seoul, n_busan) <> (${total + size}, ${seoul + size}, ${busan}) then
    raise exception '등록 뒤 수가 예상과 달라 모두 취소했습니다. 전체 %, 서울 %, 부산 %', n_total, n_seoul, n_busan;
  end if;
end $do$;
commit;

${after}`,
    [third]: `-- 3. 실행 후 확인. 조회만 한다. 모든 줄이 「맞음」이어야 한다.\n${after}`,
    [fourth]: `-- 4. 되돌리기. 필요할 때만 실행한다. 이번 ${size}곳만 숨긴다(status = hidden). 행은 지우지 않는다.
-- 저장 기록이 있거나 ${size}곳이 등록 직후와 다르면 아무것도 바꾸지 않고 멈춘다. 다시 실행하면 아무것도 바꾸지 않는다.
${start('  n_saved int;\n  n_notes int := 0;\n')}  if n_hidden = ${size} then
    return; -- 이미 끝난 상태. 아무것도 바꾸지 않는다.
  end if;
  if n_active <> ${size} then
    raise exception '이번 카페가 등록 직후와 달라 중단했습니다. 맞는 곳 %/${size}', n_active;
  end if;
  lock table public.saved_cafes in share row exclusive mode;
  select count(*) into n_saved from public.saved_cafes where cafe_id in (select x->>'id' from jsonb_array_elements(n_input) x);
  if to_regclass('public.cafe_notes') is not null then
    execute 'select count(*) from public.cafe_notes where cafe_id in (select x->>''id'' from jsonb_array_elements($1) x)' into n_notes using n_input;
  end if;
  if n_saved + n_notes > 0 then
    raise exception '저장 기록이 있어 중단했습니다. 저장 %건, 방문 · 메모 %건', n_saved, n_notes;
  end if;
  update public.cafes set status = 'hidden', updated_at = now()
  where id in (select x->>'id' from jsonb_array_elements(n_input) x);
end $do$;
commit;

${undone}`,
  };
  const guide = `# 새 카페 ${size}곳 등록 (${date})

${labels}. 기존 카페는 바꾸지 않는다.

## 실행 순서 (Supabase SQL Editor)

파일마다 **전체를 복사해** 붙여 넣고 실행한다. 결과의 마지막 칸이 모두 「맞음」이어야 한다. 「다름」이나 오류가 나오면 멈추고 알린다.

1. \`${first}\`
2. \`${second}\`: 실행하면 배포 전에도 사이트에 바로 나온다.
3. \`${third}\`
4. \`data/public-cafes.json\` 을 바꾼 PR 을 병합, 배포한다.

| 항목 | 실행 전 | 실행 후 |
|---|---|---|
| 운영 중 전체 | ${total} | ${total + size} |
| 서울 | ${seoul} | ${seoul + size} |
| 부산 | ${busan} | ${busan} |
${[...areas].map(([area, number]) => `| ${area} | ${areaBefore(area)} | ${areaBefore(area) + number} |`).join('\n')}
| 이번 카페의 태그 | (표에 없음) | ${tags} |

## 멈추는 경우

2번은 시작 수가 다르거나, 같은 ID 나 같은 상호와 주소가 이미 있거나(숨긴 카페 포함), 파일이 잘렸으면 아무것도 바꾸지 않고 멈춘다. 이미 끝난 뒤 다시 실행해도 바뀌는 것이 없다.

## 되돌리기

필요할 때만 \`${fourth}\` 을 실행한다. 이번 카페를 숨기고 행은 지우지 않는다. 등록 직후와 다른 곳이 있거나 저장, 방문, 메모 기록이 있으면 멈춘다. 되돌린 뒤 2번을 실행하면 다시 등록된다. PR 도 병합했다면 함께 되돌린다.

도구가 로컬 임시 DB 에서 1 → 2 → 3 → 2 → 4 → 4 → 2 순서로 시험했다. 운영 DB 에는 접속하지 않았다.
`;
  return { files, guide };
}

export const publicRow = (cafe) => ({
  id: cafe.id,
  name: cafe.name,
  address: cafe.address,
  city: cafe.city,
  area: cafe.area,
  status: 'active',
  capabilities: [...cafe.tags].sort(),
  latitude: cafe.lat,
  longitude: cafe.lng,
  links: {},
  confidence: cafe.confidence,
  verifiedAt: cafe.verifiedAt,
  source: cafe.source,
});

// 공개 목록 끝에 새 카페를 붙인다. 기존 줄은 그대로 둔다. 운영 목록과 다르면 멈춘다.
// inputIds: 이번 자료의 모든 ID. 앞서 실행할 때 붙인 줄(운영 목록에 없는 것)은 빼고 다시 붙인다.
export function updatePublicList(text, cafes, current, inputIds) {
  const live = new Set(current.map((cafe) => cafe.id));
  const mine = new Set(inputIds.filter((id) => !live.has(id)));
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.trimEnd().split(/\r?\n/);
  if (lines[0] !== '[' || lines.at(-1) !== ']') throw new Error('공개 목록의 모양이 예상과 다릅니다. 한 줄에 카페 하나여야 합니다.');
  const kept = lines
    .slice(1, -1)
    .map((line) => line.replace(/,$/, ''))
    .map((line) => ({ line, cafe: JSON.parse(line) }))
    .filter(({ cafe }) => !mine.has(cafe.id));
  const key = (cafe) => JSON.stringify([cafe.id, cafe.name, cafe.city, cafe.area, cafe.address]);
  const listedKeys = new Set(kept.map(({ cafe }) => key(cafe)));
  const liveKeys = new Set(current.map(key));
  const different = [...listedKeys].filter((item) => !liveKeys.has(item)).concat([...liveKeys].filter((item) => !listedKeys.has(item)));
  if (different.length) {
    const ids = [...new Set(different.map((item) => JSON.parse(item)[0]))];
    throw new Error(`공개 목록과 운영 목록이 ${ids.length}곳 다릅니다. 최신 main 인지, 먼저 병합할 등록 PR 이 있는지 확인하세요: ${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ' 등' : ''}`);
  }
  // 태그와 좌표는 SQL의 시작 확인에 쓰지 않으므로 멈추지 않고 다른 곳만 돌려준다.
  const detail = (cafe) => JSON.stringify([[...(cafe.capabilities ?? [])].sort(), Number(cafe.latitude), Number(cafe.longitude)]);
  const details = new Map(current.map((cafe) => [cafe.id, detail(cafe)]));
  const changed = kept.filter(({ cafe }) => detail(cafe) !== details.get(cafe.id)).map(({ cafe }) => cafe.id);
  const rows = [...kept.map(({ line }) => line), ...cafes.map((cafe) => JSON.stringify(publicRow(cafe)))];
  return { text: `[${eol}${rows.join(`,${eol}`)}${eol}]${eol}`, changed };
}

// db: 등록 전 목록을 넣은 임시 DB. 실행 순서대로 돌려 표가 모두 맞는지, 다시 실행해도 그대로인지 본다.
export async function verifyBundle(db, files, cafes) {
  const run = async (index) => (await db.exec(files[BUNDLE_FILES[index - 1]])).at(-1).rows;
  const snapshot = async () =>
    JSON.stringify([
      (await db.query('select * from cafes order by id')).rows,
      (await db.query('select * from cafe_capabilities order by cafe_id, capability_id')).rows,
      (await db.query('select * from evidences order by id')).rows,
    ]);
  const others = async () =>
    JSON.stringify((await db.query('select * from cafes where not (id = any($1)) order by id', [cafes.map((cafe) => cafe.id)])).rows);
  const old = await others();
  // [파일 번호, 자료가 바뀌면 안 되는지]
  for (const [index, unchanged] of [[1, true], [2, false], [3, true], [2, true], [4, false], [4, true], [2, false]]) {
    const name = BUNDLE_FILES[index - 1];
    const before = await snapshot();
    const rows = await run(index);
    const wrong = rows.filter((row) => row['맞음'] !== '맞음').map((row) => row['항목']);
    if (!rows.length || wrong.length) throw new Error(`임시 DB에서 ${name} 결과가 다릅니다: ${wrong.join(', ')}`);
    if (unchanged && (await snapshot()) !== before) throw new Error(`임시 DB에서 ${name} 이 자료를 바꿨습니다.`);
    if ((await others()) !== old) throw new Error(`임시 DB에서 ${name} 이 기존 카페를 바꿨습니다.`);
  }
}
