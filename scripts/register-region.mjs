// 피클 지역 자료를 읽어 카페 등록 SQL을 만든다. 운영 DB에는 접속하지 않는다.
// 사용법: docs/region-registration.md
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PGlite } from '@electric-sql/pglite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIVE_API = 'https://www.brewmapkr.com/api/cafes';
const NEAR_METERS = 20;
const CITIES = {
  busan: { label: '부산', bounds: [35.0, 35.4, 128.75, 129.32] },
  seoul: { label: '서울', bounds: [37.41, 37.72, 126.75, 127.2] },
};
const CONFIDENCE = new Set(['A', 'B', 'C', 'D', 'X']);
const SOURCES = new Set(['owner_verified', 'admin_verified', 'user_report', 'menu_photo']);
const PHONE = /(?<!\d)(?:\+82[-\s.]?|0)\d{1,3}[-\s.)]\s?\d{3,4}[-\s.]\d{4}(?!\d)/;

// 같은 계산을 SQL에서도 한다. 한쪽만 고치면 숨긴 카페와의 중복을 놓친다.
const ROAD = String.raw`(\S+[로길])\s*(\d+(?:-\d+)?)(?![\d번길-])`;
export const nameKey = (name) => name.toLowerCase().replace(/[^a-z0-9가-힣]/g, '') || name.toLowerCase();
export const roadKey = (address) => address.match(new RegExp(ROAD))?.slice(1, 3).join(' ') ?? address;
export const SQL_NAME_KEY = `coalesce(nullif(regexp_replace(lower(c.name), '[^a-z0-9가-힣]', '', 'g'), ''), lower(c.name))`;
export const SQL_ROAD_KEY = `coalesce(array_to_string(regexp_match(c.address, '${ROAD}'), ' '), c.address)`;

export function parseTaxonomy(markdown) {
  const section = (title) => markdown.split(/^## /m).find((part) => part.startsWith(title)) ?? '';
  const cells = (text) =>
    text
      .split('\n')
      .filter((line) => line.startsWith('|') && !/^\|\s*---/.test(line))
      .slice(1)
      .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
  const list = (text) => text.split(',').map((item) => item.trim());
  const tags = new Set([...cells(section('MVP 필터')), ...cells(section('옵션 태그'))].flatMap((row) => list(row[1])));
  const aliases = new Map(
    cells(section('동의어 매핑')).flatMap(([words, tag]) => list(words).map((word) => [word.toLowerCase(), tag])),
  );
  if (!tags.size || !aliases.size) throw new Error('docs/taxonomy.md 에서 태그 표를 찾지 못했습니다.');
  return { tags, aliases };
}

// cafes.js를 실행하지 않고 안에 든 JSON만 읽는다. 코드 부분이 아는 모양이 아니면 중단한다.
export function parseCafesJs(text) {
  const start = text.indexOf('({"') + 1;
  const end = text.lastIndexOf('}') + 1;
  const code = text.slice(0, start);
  const fields = ['id:x[0]', 'name:x[1]', 'area:d.a[x[2]]', 'address:x[3]', 'lat:x[4]', 'lng:x[5]', 'capabilities:x[6].map('];
  if (!start || !fields.every((field) => code.includes(field)))
    throw new Error('cafes.js 형식이 예상과 다릅니다. 필드 순서를 확인하고 parseCafesJs를 고치세요.');
  const fallback = (field, index) => {
    const match = code.match(new RegExp(`${field}:(x\\[${index}\\]\\|\\|)?"([^"]+)"`));
    if (!match) throw new Error(`cafes.js 에서 ${field} 값을 찾지 못했습니다.`);
    return (row) => (match[1] && row[index]) || match[2];
  };
  const confidence = fallback('confidence', 7);
  const source = fallback('verification_source', 8);
  const verifiedAt = fallback('verified_at', 9);
  const data = JSON.parse(text.slice(start, end));
  return data.r.map((row) => ({
    id: row[0],
    name: row[1],
    area: data.a[row[2]],
    address: row[3],
    lat: row[4],
    lng: row[5],
    tags: (row[6] ?? []).map((index) => data.t[index] ?? `태그 번호 ${index}`),
    confidence: confidence(row),
    source: source(row),
    verifiedAt: verifiedAt(row),
  }));
}

export function parsePage(html, link) {
  const shell = html.match(/<script[^>]*id="mini-app-shell"[^>]*>([\s\S]*?)<\/script>/);
  const base = shell && JSON.parse(shell[1]).base;
  if (!base?.startsWith(`${link}/f/`)) throw new Error('피클 페이지에서 cafes.js 위치를 찾지 못했습니다.');
  const text = html.replaceAll('\\n', '\n');
  const areas = text.match(/var AREAS = \[([\s\S]*?)\];/)?.[1] ?? '';
  return {
    cafesUrl: new URL('cafes.js', base).href,
    areas: new Map([...areas.matchAll(/\['([^']+)',\s*'([^']+)'\]/g)].map(([, code, label]) => [code, label])),
  };
}

const distance = (a, b) =>
  Math.hypot((a.lat - b.lat) * 111_000, (a.lng - b.lng) * 111_000 * Math.cos((a.lat * Math.PI) / 180));

function normalize(raw, { tags, aliases }, areas) {
  const cafe = { ...raw };
  const problems = [];
  const text = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');
  for (const key of ['id', 'name', 'address']) cafe[key] = text(raw[key]);
  if (!/^[a-z0-9-]+$/.test(cafe.id)) problems.push('ID 형식이 다름');
  if (!cafe.name) problems.push('상호 없음');
  cafe.city = Object.keys(CITIES).find((city) => cafe.address.startsWith(CITIES[city].label));
  if (!cafe.address) problems.push('주소 없음');
  else if (!cafe.city) problems.push('부산·서울 주소가 아님');
  else if (roadKey(cafe.address) === cafe.address) problems.push('도로명 주소에 건물 번호 없음');
  if (![cafe.lat, cafe.lng].every((value) => typeof value === 'number' && Number.isFinite(value)))
    problems.push('좌표 없음');
  else if (cafe.city) {
    const [south, north, west, east] = CITIES[cafe.city].bounds;
    if (cafe.lat < south || cafe.lat > north || cafe.lng < west || cafe.lng > east)
      problems.push('좌표가 도시 범위를 벗어남');
  }
  // 부산은 기존 영문 지역 코드를, 서울은 한글 동네 이름을 쓴다.
  if (cafe.city !== 'busan') cafe.area = areas.get(raw.area) ?? (/[가-힣]/.test(raw.area) ? raw.area : '');
  if (!cafe.area) problems.push(`지역 이름을 모름(${raw.area})`);
  if (!CONFIDENCE.has(cafe.confidence) || !SOURCES.has(cafe.source) || !/^\d{4}-\d\d-\d\d$/.test(cafe.verifiedAt))
    problems.push('등급·검증 출처·확인일이 허용값이 아님');
  if (PHONE.test(`${cafe.name} ${cafe.address}`)) problems.push('상호나 주소에 전화번호가 있음');
  const mapped = raw.tags.map((tag) => {
    const word = String(tag).trim();
    return tags.has(word) ? word : aliases.get(word.toLowerCase());
  });
  cafe.unknownTags = raw.tags.filter((_, index) => !mapped[index]);
  cafe.tags = [...new Set(mapped.filter(Boolean))];
  if (cafe.tags.includes('kids_zone') && cafe.tags.includes('no_kids_zone'))
    problems.push('kids_zone과 no_kids_zone이 함께 있음');
  if (!cafe.tags.length) problems.push('아는 태그가 없음');
  return { cafe, problems };
}

function similarity(cafe, other) {
  if (cafe.city !== other.city) return null;
  const sameName = nameKey(cafe.name) === nameKey(other.name);
  const sameRoad = roadKey(cafe.address) === roadKey(other.address);
  if (sameName && sameRoad) return 'same';
  const reasons = [];
  if (sameName) reasons.push('상호 같음');
  if (sameRoad) reasons.push('주소 같음');
  const meters = distance(cafe, other);
  if (meters <= NEAR_METERS) reasons.push(`${Math.round(meters)}m 거리`);
  return reasons.length ? reasons.join(', ') : null;
}

// 결과: fresh(등록), existing(이미 있음), held(사람이 확인할 때까지 등록하지 않음)
export function classify(rows, current, { taxonomy, areas = new Map(), include = [], exclude = [] }) {
  const result = { total: rows.length, fresh: [], existing: [], held: [], excluded: [], unknownTags: new Map() };
  const known = current.map((cafe) => ({ ...cafe, lat: cafe.latitude, lng: cafe.longitude }));
  const byId = new Map(known.map((cafe) => [cafe.id, cafe]));
  const ids = new Set(rows.map((row) => row.id));
  for (const id of [...include, ...exclude])
    if (!ids.has(id)) throw new Error(`--include 또는 --exclude 의 ID가 자료에 없습니다: ${id}`);
  const seen = [];
  for (const row of rows) {
    const { cafe, problems } = normalize(row, taxonomy, areas);
    for (const tag of cafe.unknownTags) result.unknownTags.set(tag, [...(result.unknownTags.get(tag) ?? []), cafe.id]);
    if (exclude.includes(cafe.id)) {
      result.excluded.push(cafe);
      continue;
    }
    const sameId = byId.get(cafe.id);
    if (sameId) {
      const changed = [
        nameKey(sameId.name) !== nameKey(cafe.name) && '상호',
        roadKey(sameId.address) !== roadKey(cafe.address) && '주소',
      ].filter(Boolean);
      result.existing.push({ cafe, match: sameId, changed });
      continue;
    }
    if (seen.some((other) => other.id === cafe.id)) problems.push('자료 안에서 ID가 겹침');
    const suspects = [];
    if (!problems.length) {
      const matches = [...known, ...seen]
        .map((other) => ({ other, reason: similarity(cafe, other) }))
        .filter(({ reason }) => reason);
      const same = matches.find(({ reason }) => reason === 'same');
      if (same && byId.has(same.other.id)) {
        result.existing.push({ cafe, match: same.other, changed: ['ID'] });
        continue;
      }
      if (same) problems.push(`자료 안에서 상호·주소가 겹침: ${same.other.id}`);
      suspects.push(...matches.filter(({ reason }) => reason !== 'same'));
      seen.push(cafe);
    }
    const checks = [
      ...suspects.map(({ other, reason }) => `중복 의심: ${other.name} (${other.id}) - ${reason}`),
      ...(cafe.unknownTags.length ? [`모르는 태그: ${cafe.unknownTags.join(', ')}`] : []),
    ];
    if (problems.length || (checks.length && !include.includes(cafe.id)))
      result.held.push({ cafe, problems, checks });
    else result.fresh.push(cafe);
  }
  return result;
}

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const cityList = (cafes) => [...new Set(cafes.map((cafe) => cafe.city))].sort();

export function buildSql(cafes, { name, date }) {
  const tagCount = cafes.reduce((sum, cafe) => sum + cafe.tags.length, 0);
  const json = cafes
    .map((cafe) =>
      JSON.stringify({
        id: cafe.id,
        name: cafe.name,
        city: cafe.city,
        area: cafe.area,
        address: cafe.address,
        lat: cafe.lat,
        lng: cafe.lng,
        caps: cafe.tags,
        confidence: cafe.confidence,
        source: cafe.source,
        verified_at: cafe.verifiedAt,
        name_key: nameKey(cafe.name),
        road_key: roadKey(cafe.address),
      }),
    )
    .join(',\n');
  if (json.includes('$brew$')) throw new Error('자료에 SQL 구분자와 같은 글자가 있습니다.');
  return `-- ${name.replace(/\s+/g, ' ')} 카페 ${cafes.length}곳 신규 등록 (${date})
-- 새 카페만 추가한다. 숨긴 카페를 포함해 같은 ID나 같은 상호·주소가 있으면 아무것도 바꾸지 않고 중단한다.
begin;
create temp table region_input on commit drop as
select * from jsonb_to_recordset($brew$[${json}]$brew$::jsonb)
  as x(id text, name text, city text, area text, address text, lat numeric, lng numeric, caps jsonb,
    confidence text, source text, verified_at date, name_key text, road_key text);

do $$
declare
  conflicts text;
begin
  if (select count(distinct id) from region_input) <> ${cafes.length}
    or (select sum(jsonb_array_length(caps)) from region_input) <> ${tagCount} then
    raise exception '입력 자료가 잘렸습니다. 파일 전체를 붙여넣으세요.';
  end if;
  select string_agg(i.id || ' ↔ ' || c.id || ' (' || c.status || ')', ', ' order by i.id) into conflicts
  from region_input i join public.cafes c
    on c.id = i.id or (c.city = i.city
      and ${SQL_NAME_KEY} = i.name_key
      and ${SQL_ROAD_KEY} = i.road_key);
  if conflicts is not null then
    raise exception '이미 등록된 카페가 있어 중단했습니다: %', conflicts;
  end if;
end $$;

insert into public.cafes (id, name, city, area, address, latitude, longitude, status)
select id, name, city, area, address, lat, lng, 'active' from region_input;

insert into public.cafe_capabilities (cafe_id, capability_id, confidence, verification_source, verified_at)
select i.id, t.tag, i.confidence, i.source, i.verified_at
from region_input i cross join lateral jsonb_array_elements_text(i.caps) t(tag);

insert into public.evidences (cafe_id, evidence_type, content, created_by)
select id, source, ${quote(`${date} 브루맵 피클 ${name} 교차검증 완료 · `)} || id, null from region_input;
commit;

select city, area, count(*)::int as cafes from public.cafes
where city in (${cityList(cafes).map(quote).join(', ')}) and status = 'active' group by city, area order by city, area;
`;
}

export async function openTestDb(current) {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql as 'select null::uuid';
create function auth.role() returns text language sql as 'select null::text';`);
  const schema = await readFile(path.join(root, 'supabase/migrations/20260625000000_initial_schema.sql'), 'utf8');
  await db.exec(schema.replace('create extension if not exists pgcrypto;', ''));
  await db.exec(await readFile(path.join(root, 'supabase/seed.sql'), 'utf8'));
  await db.exec('delete from evidences; delete from cafe_capabilities; delete from cafes;');
  await db.query(
    `insert into cafes (id, name, city, area, address, latitude, longitude, status)
select id, name, city, area, address, latitude, longitude, coalesce(status, 'active')
from jsonb_to_recordset($1::jsonb) as x(id text, name text, city text, area text, address text,
  latitude numeric, longitude numeric, status text)`,
    [JSON.stringify(current)],
  );
  return db;
}

export const dbCounts = async (db) =>
  (
    await db.query(`select (select count(*)::int from cafes) cafes,
(select count(*)::int from cafe_capabilities) tags, (select count(*)::int from evidences) evidences`)
  ).rows[0];

export const areaCounts = (cafes, cities) => {
  const counts = new Map();
  for (const cafe of cafes)
    if (cities.includes(cafe.city)) {
      const key = `${cafe.city} ${cafe.area}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  return counts;
};

// 임시 DB에 현재 목록을 넣고 SQL을 두 번 실행한다. 수가 다르거나 두 번째가 막히지 않으면 오류를 낸다.
export async function verifySql(sql, cafes, current) {
  const db = await openTestDb(current);
  try {
    const before = await dbCounts(db);
    const rows = (await db.exec(sql)).at(-1).rows;
    const after = await dbCounts(db);
    const expected = {
      cafes: before.cafes + cafes.length,
      tags: before.tags + cafes.reduce((sum, cafe) => sum + cafe.tags.length, 0),
      evidences: before.evidences + cafes.length,
    };
    if (JSON.stringify(after) !== JSON.stringify(expected))
      throw new Error(`임시 DB의 등록 결과가 다릅니다: ${JSON.stringify({ after, expected })}`);
    const planned = areaCounts([...current, ...cafes], cityList(cafes));
    if (rows.length !== planned.size || rows.some((row) => planned.get(`${row.city} ${row.area}`) !== row.cafes))
      throw new Error('임시 DB의 지역별 수가 예상과 다릅니다.');
    let blocked = '';
    try {
      await db.exec(sql);
    } catch (error) {
      blocked = error.message;
      await db.exec('rollback');
    }
    if (!blocked.includes('이미 등록된 카페가 있어 중단했습니다'))
      throw new Error(`같은 SQL을 다시 실행했을 때 중복 검사로 중단되지 않았습니다: ${blocked || '실행됨'}`);
    if (JSON.stringify(await dbCounts(db)) !== JSON.stringify(after))
      throw new Error('중단된 재실행이 DB를 바꿨습니다.');
    return { before, after, rows };
  } finally {
    await db.close();
  }
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url} 을 받지 못했습니다 (${response.status}).`);
  return response.text();
}

async function readInput(input) {
  if (!/^https?:/.test(input)) return { text: await readFile(input, 'utf8'), areas: new Map() };
  const link = input.match(/^https:\/\/pickle\.com\/m\/[\w-]+/)?.[0];
  if (!link) throw new Error('https://pickle.com/m/... 링크만 읽을 수 있습니다.');
  const page = parsePage(await download(link), link);
  return { text: await download(page.cafesUrl), areas: page.areas };
}

async function readCurrent(file) {
  const data = JSON.parse(file ? await readFile(file, 'utf8') : await download(LIVE_API));
  if (Array.isArray(data)) return data;
  // DB를 읽지 못하면 API가 다른 출처의 목록을 줄 수 있다. 그 목록으로 대조하면 중복을 놓친다.
  if (data.source !== 'supabase' || !data.cafes?.length) throw new Error('운영 DB의 현재 목록을 받지 못했습니다.');
  return data.cafes;
}

async function save(file, text, replace) {
  const old = await readFile(file, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (old !== null && old !== text && !replace)
    throw new Error(`내용이 다른 파일이 이미 있습니다. 아직 실행하지 않은 SQL이면 --replace 를 붙여 바꾸세요: ${file}`);
  if (old !== text) await writeFile(file, text);
}

const describe = (cafe) => `${cafe.name} | ${cafe.address} | ${cafe.id}`;

function printSummary(result, current) {
  const { total, fresh, existing, held, excluded, unknownTags } = result;
  const suspects = held.filter(({ checks }) => checks.some((check) => check.startsWith('중복 의심')));
  const incomplete = held.filter(({ problems }) => problems.some((problem) => /주소|좌표/.test(problem)));
  console.log(`\n자료 ${total}곳 = 신규 ${fresh.length} + 이미 있음 ${existing.length} + 보류 ${held.length} + 제외 ${excluded.length}`);
  console.log(`중복 의심 ${suspects.length}곳, 주소·좌표 문제 ${incomplete.length}곳, 모르는 태그 ${unknownTags.size}종`);
  for (const [tag, ids] of unknownTags) console.log(`  모르는 태그 「${tag}」: ${ids.length}곳 (${ids.join(', ')})`);
  const changed = existing.filter((item) => item.changed.length);
  if (changed.length) console.log('\n이미 있지만 정보가 다른 곳 (SQL에 넣지 않음)');
  for (const item of changed)
    console.log(`  ${item.changed.join('·')} 다름: ${describe(item.cafe)}\n    운영: ${describe(item.match)}`);
  if (held.length) console.log('\n보류한 곳 (SQL에 넣지 않음)');
  for (const { cafe, problems, checks } of held)
    console.log([`  ${describe(cafe)}`, ...[...problems, ...checks].map((line) => `    ${line}`)].join('\n'));
  const confirmable = held.filter(({ problems }) => !problems.length).map(({ cafe }) => cafe.id);
  if (confirmable.length)
    console.log(`  확인한 뒤 등록하려면 해당 ID만 남겨 다시 실행: --replace --include ${confirmable.join(',')}`);
  if (!fresh.length) return;
  const cities = cityList(fresh);
  const before = areaCounts(current, cities);
  const after = areaCounts([...current, ...fresh], cities);
  console.log('\nSQL을 실행한 뒤 나와야 할 수');
  for (const city of cities) {
    const count = (list) => list.filter((cafe) => cafe.city === city).length;
    console.log(`  ${CITIES[city].label} ${count(current)} → ${count([...current, ...fresh])}`);
    for (const [key, number] of [...after].filter(([key]) => key.startsWith(`${city} `)).sort()) {
      const old = before.get(key) ?? 0;
      console.log(`    ${key.slice(city.length + 1)} ${number}${old === number ? '' : ` (${old ? `+${number - old}` : '새 지역'})`}`);
    }
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      date: { type: 'string' },
      out: { type: 'string' },
      areas: { type: 'string', default: '' },
      include: { type: 'string', default: '' },
      exclude: { type: 'string', default: '' },
      current: { type: 'string' },
      replace: { type: 'boolean', default: false },
    },
  });
  if (positionals.length !== 1 || !/^[\p{L}\p{N}·-]+$/u.test(values.name ?? ''))
    throw new Error('사용법: npm run region:sql -- <피클 링크 또는 cafes.js 경로> --name <지역 이름>');
  const date = values.date ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('--date 는 YYYY-MM-DD 로 적으세요.');
  const out = path.resolve(values.out ?? path.join(root, '..', '관리', '자료'));
  if (!(await stat(out).catch(() => null))?.isDirectory()) throw new Error(`저장할 폴더가 없습니다: ${out}`);
  const list = (text) => text.split(',').map((item) => item.trim()).filter(Boolean);

  const [{ text, areas }, current, taxonomy] = await Promise.all([
    readInput(positionals[0]),
    readCurrent(values.current),
    readFile(path.join(root, 'docs/taxonomy.md'), 'utf8').then(parseTaxonomy),
  ]);
  for (const pair of list(values.areas)) {
    const [code, label] = pair.split('=');
    if (!code || !label) throw new Error('--areas 는 yongsan=용산,ichon=이촌 처럼 적으세요.');
    areas.set(code, label);
  }
  const result = classify(parseCafesJs(text), current, {
    taxonomy,
    areas,
    include: list(values.include),
    exclude: list(values.exclude),
  });
  printSummary(result, current);

  const file = (suffix) => path.join(out, `${values.name}-${date}-${suffix}`);
  if (!result.fresh.length) {
    console.log('\n등록할 새 카페가 없어 SQL을 만들지 않았습니다.');
    return;
  }
  const sql = buildSql(result.fresh, { name: values.name, date });
  const check = await verifySql(sql, result.fresh, current);
  await save(file('cafes.js'), text, values.replace);
  await save(file('insert.sql'), sql, values.replace);
  console.log(`\n임시 DB 검증 통과: 카페 ${check.before.cafes} → ${check.after.cafes}, 태그 ${check.after.tags - check.before.tags}건 추가, 재실행은 중단됨`);
  console.log(`SQL: ${file('insert.sql')}\n받은 자료: ${file('cafes.js')}\n운영 DB에는 아무것도 적용하지 않았습니다.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main().catch((error) => {
    console.error(`중단: ${error.message}`);
    process.exitCode = 1;
  });
