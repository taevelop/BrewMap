// 피클 지역 자료를 읽어 카페 등록 SQL을 만든다. 운영 DB에는 접속하지 않는다.
// 사용법: docs/region-registration.md
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PGlite } from '@electric-sql/pglite';
import { BUSAN_AREA_CODES, busanAreaName, isBusanAreaCode } from './busan-areas.mjs';
import { buildBundle, groupCounts, updatePublicList, verifyBundle } from './region-bundle.mjs';
import { decodeCsv, readRegionCsv } from './region-csv.mjs';
import { PHONE, SQL_NAME_KEY, SQL_ROAD_KEY, hasPhone, maskPhone, nameKey, roadKey } from './region-keys.mjs';

export { SQL_NAME_KEY, SQL_ROAD_KEY, nameKey, roadKey };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIVE_API = 'https://www.brewmapkr.com/api/cafes';
const NEAR_METERS = 20;
const CITIES = {
  busan: { label: '부산', bounds: [35.0, 35.4, 128.75, 129.32] },
  seoul: { label: '서울', bounds: [37.41, 37.72, 126.75, 127.2] },
};
const CONFIDENCE = new Set(['A', 'B', 'C', 'D', 'X']);
const SOURCES = new Set(['owner_verified', 'admin_verified', 'user_report', 'menu_photo']);
// 태그에는 A·B·C 근거만 쓴다. 앞에 있을수록 좋은 등급이다.
const TAG_GRADES = ['A', 'B', 'C'];

export function parseTaxonomy(markdown) {
  const section = (title) => markdown.split(/^## /m).find((part) => part.startsWith(title)) ?? '';
  const cells = (text) =>
    text
      .split('\n')
      .filter((line) => line.startsWith('|') && !/^\|\s*---/.test(line))
      .slice(1)
      .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
  const list = (text) => text.split(',').map((item) => item.trim());
  const coffeeTags = new Set(cells(section('MVP 필터')).flatMap((row) => list(row[1])));
  const tags = new Set([...coffeeTags, ...cells(section('옵션 태그')).flatMap((row) => list(row[1]))]);
  const aliases = new Map(
    cells(section('동의어 매핑')).flatMap(([words, tag]) => list(words).map((word) => [word.toLowerCase(), tag])),
  );
  if (!tags.size || !aliases.size) throw new Error('docs/taxonomy.md 에서 태그 표를 찾지 못했습니다.');
  return { tags, coffeeTags, aliases };
}

// 조사 자료의 필드 이름은 여기서만 읽는다. 이름이 바뀌면 이 함수만 고친다.
// 후기 문구(quote)와 evidence_summary는 공개될 수 있어 읽지 않는다.
function readCafe(item, { decision, verifiedAt }) {
  const array = (value) => (Array.isArray(value) ? value : []);
  const surveyed = ['tag_evidence', 'sources', 'evidence_summary', 'decision'].some((key) => item[key] !== undefined);
  return {
    id: item.id,
    name: item.name,
    area: item.area,
    address: item.address,
    lat: item.lat,
    lng: item.lng,
    tags: array(item.capabilities),
    confidence: item.confidence,
    source: item.verification_source,
    verifiedAt: item.verified_at ?? verifiedAt,
    // holds·excluded에 있으면 decision 값과 관계없이 등록하지 않는다.
    decision: decision ?? item.decision ?? 'register',
    holdReasons: array(item.hold_reasons),
    surveyed,
    sources: array(item.sources).map((source) => source?.url),
    evidence: array(item.tag_evidence).map((entry) => ({
      tag: entry?.tag,
      confidence: entry?.confidence,
      source: entry?.source_type,
      url: entry?.url,
      checkedAt: entry?.checked_at,
    })),
  };
}

function readSurvey(data) {
  const { items, holds = [], excluded = [], verified_at: verifiedAt } = Array.isArray(data) ? { items: data } : data;
  if (![items, holds, excluded].every(Array.isArray)) throw new Error('조사 자료에서 items 목록을 찾지 못했습니다.');
  return [
    ...items.map((item) => readCafe(item, { verifiedAt })),
    ...holds.map((item) => readCafe(item, { verifiedAt, decision: 'hold' })),
    ...excluded.map((item) => readCafe(item, { verifiedAt, decision: 'exclude' })),
  ];
}

// 조사 JSON, 그 JSON을 담은 cafes.js, 태그를 번호로 줄인 기존 cafes.js를 읽는다.
// 파일 안의 코드는 실행하지 않는다. 코드 부분이 아는 모양이 아니면 중단한다.
export function parseCafes(text) {
  const json = text.match(/^\uFEFF?\s*(?:window\.BREWMAP_CAFES\s*=\s*)?([[{][\s\S]*[\]}])\s*;?\s*$/)?.[1];
  return json ? readSurvey(JSON.parse(json)) : parseShortCafesJs(text);
}

function parseShortCafesJs(text) {
  const start = text.indexOf('({"') + 1;
  const end = text.lastIndexOf('}') + 1;
  const code = text.slice(0, start);
  const fields = ['id:x[0]', 'name:x[1]', 'area:d.a[x[2]]', 'address:x[3]', 'lat:x[4]', 'lng:x[5]', 'capabilities:x[6].map('];
  if (!start || !fields.every((field) => code.includes(field)))
    throw new Error('cafes.js 형식이 예상과 다릅니다. 필드 순서를 확인하고 parseShortCafesJs를 고치세요.');
  // 줄인 형식의 근거 위치는 정해진 것이 없다. 조용히 빠뜨리지 않고 중단한다.
  if (/tag_evidence|sources|evidence_summary|decision/.test(code))
    throw new Error('근거가 있는 자료는 줄이지 않은 JSON이어야 합니다: window.BREWMAP_CAFES = [...];');
  const fallback = (field, index) => {
    const match = code.match(new RegExp(`${field}:(x\\[${index}\\]\\|\\|)?"([^"]+)"`));
    if (!match) throw new Error(`cafes.js 에서 ${field} 값을 찾지 못했습니다.`);
    return (row) => (match[1] && row[index]) || match[2];
  };
  const confidence = fallback('confidence', 7);
  const source = fallback('verification_source', 8);
  const verifiedAt = fallback('verified_at', 9);
  const data = JSON.parse(text.slice(start, end));
  return readSurvey(
    data.r.map((row) => ({
      id: row[0],
      name: row[1],
      area: data.a[row[2]],
      address: row[3],
      lat: row[4],
      lng: row[5],
      capabilities: (row[6] ?? []).map((index) => data.t[index] ?? `태그 번호 ${index}`),
      confidence: confidence(row),
      verification_source: source(row),
      verified_at: verifiedAt(row),
    })),
  );
}

export function parsePage(html, link) {
  const shell = html.match(/<script[^>]*id="mini-app-shell"[^>]*>([\s\S]*?)<\/script>/);
  const base = shell && JSON.parse(shell[1]).base;
  if (!base?.startsWith(`${link}/f/`)) throw new Error('피클 페이지에서 cafes.js 위치를 찾지 못했습니다.');
  const text = html.replaceAll('\\n', '\n');
  // 앱마다 공백과 따옴표가 다르다: var AREAS = [ ['guro', '구로'] ]; 또는 var AREAS=[['guro','구로']];
  const areas = text.match(/\bAREAS\s*=\s*\[(\s*\[[\s\S]*?\]\s*,?\s*)\]/)?.[1] ?? '';
  return {
    cafesUrl: new URL('cafes.js', base).href,
    areas: new Map([...areas.matchAll(/\[\s*(['"])(.+?)\1\s*,\s*(['"])(.+?)\3\s*\]/g)].map((match) => [match[2], match[4]])),
  };
}

const distance = (a, b) =>
  Math.hypot((a.lat - b.lat) * 111_000, (a.lng - b.lng) * 111_000 * Math.cos((a.lat * Math.PI) / 180));

const isDate = (value) => {
  if (!/^\d{4}-\d\d-\d\d$/.test(value ?? '')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

// 저장할 http(s) 주소를 돌려준다. 주소 끝의 #:~:text= 에는 후기 문구가 들어갈 수 있어 뺀다.
function webUrl(value) {
  if (typeof value !== 'string' || !URL.canParse(value.trim())) return null;
  const url = new URL(value.trim());
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || PHONE.test(value)) return null;
  return url.href.replace(/#?:~:.*$/, '');
}

const unique = (list) => [...new Map(list.map((item) => [JSON.stringify(item), item])).values()];

// 태그의 대표 근거: 등급이 가장 좋은 것, 같으면 가장 최근에 확인한 것, 그것도 같으면 자료에서 먼저 나온 것.
const bestEvidence = (list) =>
  [...list].sort(
    (a, b) =>
      TAG_GRADES.indexOf(a.confidence) - TAG_GRADES.indexOf(b.confidence) || b.checkedAt.localeCompare(a.checkedAt),
  )[0];

// 태그별 근거를 확인해 cafe.evidence(저장할 근거)와 cafe.grades(태그별 대표값)를 채운다.
function checkEvidence(cafe, raw, toTag) {
  const problems = [];
  const sources = raw.sources.map(webUrl);
  if (sources.includes(null)) problems.push('출처 주소를 저장할 수 없음(http(s) 아님 또는 개인정보 포함)');
  const entries = raw.evidence.map((entry) => ({ ...entry, tag: toTag(entry.tag), word: entry.tag, url: webUrl(entry.url) }));
  for (const entry of entries) {
    const wrong = [
      !TAG_GRADES.includes(entry.confidence) && `등급 ${entry.confidence}`,
      !SOURCES.has(entry.source) && `출처 종류 ${entry.source}`,
      !entry.url && '주소',
      !isDate(entry.checkedAt) && `확인일 ${entry.checkedAt}`,
    ].filter(Boolean);
    if (wrong.length) problems.push(`근거 값이 허용값이 아님(${entry.word}): ${wrong.join(', ')}`);
    if (entry.tag && !cafe.tags.includes(entry.tag)) problems.push(`태그 목록에 없는 태그의 근거: ${entry.word}`);
  }
  const missing = cafe.tags.filter((tag) => !entries.some((entry) => entry.tag === tag));
  if (missing.length) problems.push(`근거가 없는 태그: ${missing.join(', ')}`);
  if (problems.length) return problems;
  const known = entries.filter((entry) => entry.tag);
  cafe.grades = Object.fromEntries(
    cafe.tags.map((tag) => {
      const { confidence, source, checkedAt } = bestEvidence(known.filter((entry) => entry.tag === tag));
      return [tag, { confidence, source, verified_at: checkedAt }];
    }),
  );
  const line = (date, url) => `${date} 확인 · ${url}`;
  cafe.evidence = unique([
    ...sources.map((url) => ({ tag: null, type: cafe.source, content: line(cafe.verifiedAt, url) })),
    ...known.map((entry) => ({ tag: entry.tag, type: entry.source, content: line(entry.checkedAt, entry.url) })),
  ]);
  return problems;
}

function normalize(raw, { tags, coffeeTags, aliases }, areas) {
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
    // DB는 소수 7자리까지 저장한다. 그대로 두면 등록 뒤 비교에서 다르다고 나온다.
    for (const key of ['lat', 'lng']) cafe[key] = Number(cafe[key].toFixed(7));
    const [south, north, west, east] = CITIES[cafe.city].bounds;
    if (cafe.lat < south || cafe.lat > north || cafe.lng < west || cafe.lng > east)
      problems.push('좌표가 도시 범위를 벗어남');
  }
  // 부산은 정해 둔 상권 이름만 쓴다. 서울은 한글 동네 이름을 그대로 쓴다.
  const area = areas.get(raw.area) ?? raw.area;
  cafe.area = cafe.city === 'busan' ? busanAreaName(area) : /[가-힣]/.test(area) ? area : '';
  if (cafe.city === 'busan' && !cafe.area) {
    if (isBusanAreaCode(area)) cafe.areaCode = area;
    else problems.push(`부산 상권 목록에 없는 지역(${area})`);
  } else if (!cafe.area) problems.push(`지역 이름을 모름(${raw.area})`);
  if (!CONFIDENCE.has(cafe.confidence) || !SOURCES.has(cafe.source) || !isDate(cafe.verifiedAt))
    problems.push('등급·검증 출처·확인일이 허용값이 아님');
  if ([cafe.id, cafe.name, cafe.address, cafe.area].some((value) => hasPhone(value ?? '')))
    problems.push('ID·상호·주소·지역에 전화번호가 있음');
  // 근거가 있는 새 형식은 커피 태그만 받는다.
  const allowed = raw.surveyed ? coffeeTags : tags;
  const toTag = (tag) => {
    const word = String(tag).trim();
    return [word, aliases.get(word.toLowerCase())].find((name) => allowed.has(name));
  };
  const mapped = raw.tags.map(toTag);
  cafe.unknownTags = [...new Set([...raw.tags, ...raw.evidence.map((entry) => entry.tag)].filter((tag) => !toTag(tag)))];
  cafe.tags = [...new Set(mapped.filter(Boolean))];
  if (cafe.tags.includes('kids_zone') && cafe.tags.includes('no_kids_zone'))
    problems.push('kids_zone과 no_kids_zone이 함께 있음');
  if (!cafe.tags.length) problems.push('아는 태그가 없음');
  if (raw.decision !== 'register') problems.push(`decision 값을 모름(${raw.decision})`);
  delete cafe.evidence;
  if (raw.surveyed) problems.push(...checkEvidence(cafe, raw, toTag));
  return { cafe, problems };
}

const guOf = (address) => address.match(/^\S+\s+(\S+구)(?=\s)/)?.[1] ?? null;

// 서울의 지역 이름이 이미 있으면 같은 구여야 한다. 띄어쓰기만 다른 이름도 필터가 둘로 나뉘므로 멈춘다.
export function checkAreas(cafes, current) {
  const known = new Map();
  for (const { city, area, address } of current)
    if (city === 'seoul') known.set(area, (known.get(area) ?? new Set()).add(guOf(address)));
  const names = new Map([...known.keys()].map((area) => [nameKey(area), area]));
  const wrong = [];
  for (const cafe of cafes) {
    if (cafe.city !== 'seoul' || !cafe.area) continue;
    const name = names.get(nameKey(cafe.area));
    const gu = guOf(cafe.address);
    if (!name) names.set(nameKey(cafe.area), cafe.area);
    else if (name !== cafe.area) wrong.push(`  ${cafe.id} | 지역 「${cafe.area}」 → 이미 쓰는 이름은 「${name}」`);
    else if (known.has(name) && !known.get(name).has(gu))
      wrong.push(`  ${cafe.id} | 지역 「${name}」 은 ${[...known.get(name)].join(', ')} 인데 주소는 ${gu ?? '구 이름 없음'}`);
  }
  if (wrong.length)
    throw new Error(`이미 있는 지역 이름과 맞지 않습니다. 자료의 지역이나 주소를 고치거나 --exclude 로 빼세요.\n${wrong.join('\n')}`);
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

// 결과: fresh(등록), existing(이미 있음), held(사람이 확인할 때까지 등록하지 않음),
// surveyHeld·surveyExcluded(조사에서 보류·제외로 판정, --include로도 등록하지 않음)
export function classify(rows, current, { taxonomy, areas = new Map(), include = [], exclude = [] }) {
  const result = {
    total: rows.length,
    fresh: [],
    existing: [],
    held: [],
    excluded: [],
    surveyHeld: rows.filter((row) => row.decision === 'hold'),
    surveyExcluded: rows.filter((row) => row.decision === 'exclude'),
    unknownTags: new Map(),
  };
  const decided = [...result.surveyHeld, ...result.surveyExcluded];
  const known = current.map((cafe) => ({ ...cafe, lat: cafe.latitude, lng: cafe.longitude }));
  const byId = new Map(known.map((cafe) => [cafe.id, cafe]));
  const ids = new Set(rows.map((row) => row.id));
  for (const id of [...include, ...exclude])
    if (!ids.has(id)) throw new Error(`--include 또는 --exclude 의 ID가 자료에 없습니다: ${id}`);
  const seen = [];
  const undecided = [];
  for (const row of rows) {
    if (decided.includes(row)) continue;
    const { cafe, problems } = normalize(row, taxonomy, areas);
    if (decided.some((other) => other.id === cafe.id)) problems.push('조사에서 보류·제외한 목록에도 있음');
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
    if (cafe.areaCode) undecided.push(cafe);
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
  if (undecided.length) {
    const lines = undecided.map((cafe) => {
      const names = BUSAN_AREA_CODES[cafe.areaCode];
      return `  ${cafe.id} | ${cafe.address} | ${cafe.areaCode} → ${names.join(', ') || '정한 상권 없음'}`;
    });
    throw new Error(`부산 상권을 정할 수 없습니다. 자료의 area를 상권 이름으로 고치거나 --exclude로 빼세요.\n${lines.join('\n')}`);
  }
  return result;
}

const evidenceCount = (cafes) => cafes.reduce((sum, cafe) => sum + (cafe.evidence?.length ?? 0), 0);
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
        grades: cafe.grades,
        evidence: cafe.evidence,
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
    confidence text, source text, verified_at date, name_key text, road_key text, grades jsonb, evidence jsonb);

do $$
declare
  conflicts text;
begin
  if (select count(distinct id) from region_input) <> ${cafes.length}
    or (select sum(jsonb_array_length(caps)) from region_input) <> ${tagCount}
    or (select coalesce(sum(jsonb_array_length(evidence)), 0) from region_input) <> ${evidenceCount(cafes)} then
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
select i.id, t.tag, coalesce(i.grades->t.tag->>'confidence', i.confidence),
  coalesce(i.grades->t.tag->>'source', i.source), coalesce((i.grades->t.tag->>'verified_at')::date, i.verified_at)
from region_input i cross join lateral jsonb_array_elements_text(i.caps) t(tag);

insert into public.evidences (cafe_id, evidence_type, content, created_by)
select id, source, ${quote(`${date} 브루맵 피클 ${name} 교차검증 완료 · `)} || id, null from region_input;

insert into public.evidences (cafe_id, capability_id, evidence_type, content, created_by)
select i.id, e.tag, e.type, e.content, null
from region_input i cross join lateral jsonb_to_recordset(i.evidence) e(tag text, type text, content text);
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
      evidences: before.evidences + cafes.length + evidenceCount(cafes),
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

// 모두 확인한 뒤에 쓴다. 하나라도 내용이 다른 파일이 있으면 아무것도 쓰지 않는다.
async function saveAll(files, replace) {
  const changed = [];
  for (const { file, text, overwrite } of files) {
    const old = await readFile(file, 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (old !== null && old !== text && !replace && !overwrite)
      throw new Error(`내용이 다른 파일이 이미 있습니다. 아직 실행하지 않은 SQL이면 --replace 를 붙여 바꾸세요: ${file}`);
    if (old !== text) changed.push({ file, text });
  }
  for (const { file, text } of changed) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }
}

// 화면에 나가는 글은 모두 전화번호를 가린다.
const print = (text) => console.log(maskPhone(text));
const describe = (cafe) => `${cafe.name} | ${cafe.address} | ${cafe.id}`;

function printSummary(result, current) {
  const { total, fresh, existing, held, excluded, surveyHeld, surveyExcluded, unknownTags } = result;
  const suspects = held.filter(({ checks }) => checks.some((check) => check.startsWith('중복 의심')));
  const incomplete = held.filter(({ problems }) => problems.some((problem) => /주소|좌표/.test(problem)));
  print(`\n자료 ${total}곳 = 신규 ${fresh.length} + 이미 있음 ${existing.length} + 보류 ${held.length} + 제외 ${excluded.length} + 조사 보류 ${surveyHeld.length} + 조사 제외 ${surveyExcluded.length}`);
  print(`중복 의심 ${suspects.length}곳, 주소·좌표 문제 ${incomplete.length}곳, 모르는 태그 ${unknownTags.size}종`);
  for (const [tag, ids] of unknownTags) print(`  모르는 태그 「${tag}」: ${ids.length}곳 (${ids.join(', ')})`);
  const changed = existing.filter((item) => item.changed.length);
  if (changed.length) print('\n이미 있지만 정보가 다른 곳 (SQL에 넣지 않음)');
  for (const item of changed)
    print(`  ${item.changed.join('·')} 다름: ${describe(item.cafe)}\n    운영: ${describe(item.match)}`);
  for (const [title, list] of [['보류', surveyHeld], ['제외', surveyExcluded]]) {
    if (list.length) print(`\n조사에서 ${title}한 곳 (SQL에 넣지 않음)`);
    for (const cafe of list) {
      const reasons = cafe.holdReasons.length ? ` - ${cafe.holdReasons.join(', ')}` : '';
      print(`  ${cafe.name ?? '상호 없음'} | ${cafe.address ?? '주소 없음'} | ${cafe.id ?? 'ID 없음'}${reasons}`);
    }
  }
  if (held.length) print('\n보류한 곳 (SQL에 넣지 않음)');
  for (const { cafe, problems, checks } of held)
    print([`  ${describe(cafe)}`, ...[...problems, ...checks].map((line) => `    ${line}`)].join('\n'));
  const confirmable = held.filter(({ problems }) => !problems.length).map(({ cafe }) => cafe.id);
  if (confirmable.length)
    print(`  확인한 뒤 등록하려면 해당 ID만 남겨 다시 실행: --replace --include ${confirmable.join(',')}`);
  if (!fresh.length) return;
  const cities = cityList(fresh);
  if (cities.includes('busan') && current.some((cafe) => cafe.city === 'busan' && isBusanAreaCode(cafe.area)))
    print('\n주의: 운영 목록의 부산 지역이 아직 예전 영문 코드입니다. 운영 DB를 상권 이름으로 바꾼 뒤에 등록하세요.');
  const before = areaCounts(current, cities);
  const after = areaCounts([...current, ...fresh], cities);
  print('\nSQL을 실행한 뒤 나와야 할 수');
  for (const city of cities) {
    const count = (list) => list.filter((cafe) => cafe.city === city).length;
    print(`  ${CITIES[city].label} ${count(current)} → ${count([...current, ...fresh])}`);
    for (const [key, number] of [...after].filter(([key]) => key.startsWith(`${city} `)).sort()) {
      const old = before.get(key) ?? 0;
      print(`    ${key.slice(city.length + 1)} ${number}${old === number ? '' : ` (${old ? `+${number - old}` : '새 지역'})`}`);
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
      bundle: { type: 'boolean', default: false },
      verified: { type: 'string', default: '' },
      list: { type: 'string', default: path.join(root, 'data/public-cafes.json') },
    },
  });
  const csv = positionals.length > 0 && positionals.every((input) => /\.csv$/i.test(input));
  if ((!csv && positionals.length !== 1) || !/^[\p{L}\p{N}·-]+$/u.test(values.name ?? ''))
    throw new Error('사용법: npm run region:sql -- <피클 링크, cafes.js·조사 JSON 경로 또는 CSV 경로(여러 개 가능)> --name <지역 이름>');
  const date = values.date ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('--date 는 YYYY-MM-DD 로 적으세요.');
  const out = path.resolve(values.out ?? path.join(root, '..', '관리', '자료'));
  if (!(await stat(out).catch(() => null))?.isDirectory()) throw new Error(`저장할 폴더가 없습니다: ${out}`);
  const list = (text) => text.split(',').map((item) => item.trim()).filter(Boolean);

  const verified = new Map(
    list(values.verified).map((item) => {
      const [label, day] = item.includes('=') ? item.split('=').map((part) => part.trim()) : ['', item];
      if (!isDate(day)) throw new Error('--verified 는 2026-12-24 또는 앱이름=2026-12-24 로 적으세요.');
      return [label, day];
    }),
  );
  const [{ text, areas }, current, taxonomy] = await Promise.all([
    csv ? { areas: new Map() } : readInput(positionals[0]),
    readCurrent(values.current),
    readFile(path.join(root, 'docs/taxonomy.md'), 'utf8').then(parseTaxonomy),
  ]);
  for (const pair of list(values.areas)) {
    const [code, label] = pair.split('=');
    if (!code || !label) throw new Error('--areas 는 yongsan=용산,ichon=이촌 처럼 적으세요.');
    areas.set(code, label);
  }
  const rows = csv
    ? (await Promise.all(positionals.map((file) => readFile(file)))).flatMap((bytes) => readRegionCsv(decodeCsv(bytes), { verified }))
    : parseCafes(text).map((row) => ({ ...row, label: values.name }));
  if (csv) {
    print('CSV의 분류');
    for (const [group, number] of groupCounts(rows, 'group'))
      print(`  ${group || '분류 없음'}: ${number}곳${rows.some((row) => row.group === group && row.decision === 'register') ? '' : ' (SQL에 넣지 않음)'}`);
    const labels = new Set(rows.map((row) => row.label));
    for (const label of verified.keys())
      if (label && !labels.has(label)) throw new Error(`--verified 의 앱 이름이 자료에 없습니다: ${label}`);
    const noDate = rows.filter((row) => row.decision === 'register' && !row.verifiedAt);
    if (noDate.length)
      throw new Error(`확인일이 없는 카페가 ${noDate.length}곳 있습니다. CSV에 「확인일」 칸을 넣거나 --verified 로 적으세요.`);
  }
  const result = classify(rows, current, {
    taxonomy,
    areas,
    include: list(values.include),
    exclude: list(values.exclude),
  });
  printSummary(result, current);
  checkAreas([...result.fresh, ...result.held.map(({ cafe }) => cafe)], current);

  const file = (suffix) => path.join(out, `${values.name}-${date}-${suffix}`);
  if (!result.fresh.length) {
    print('\n등록할 새 카페가 없어 SQL을 만들지 않았습니다.');
    return;
  }
  if (csv || values.bundle) {
    const { files, guide } = buildBundle(result.fresh, current, { date });
    const listText = updatePublicList(await readFile(values.list, 'utf8'), result.fresh, current, rows.map((row) => row.id));
    const db = await openTestDb(current);
    try {
      await verifyBundle(db, files, result.fresh);
    } finally {
      await db.close();
    }
    const folder = path.join(out, `새카페-${values.name}-${date.replaceAll('-', '')}`);
    await saveAll(
      [
        ...Object.entries({ ...files, '안내.md': guide }).map(([name, body]) => ({ file: path.join(folder, name), text: body })),
        { file: values.list, text: listText, overwrite: true },
      ],
      values.replace,
    );
    print(`\n임시 DB 검증 통과: 새 카페 ${result.fresh.length}곳. 확인, 등록, 재실행, 되돌리기, 다시 등록이 모두 「맞음」`);
    print(`SQL과 안내: ${folder}\n공개 목록: ${values.list}\n운영 DB에는 아무것도 적용하지 않았습니다.`);
    return;
  }
  const sql = buildSql(result.fresh, { name: values.name, date });
  const check = await verifySql(sql, result.fresh, current);
  // 조사 JSON을 직접 읽었을 때도 받은 그대로 남긴다.
  const source = file(/\.json$/i.test(positionals[0]) ? 'cafes.json' : 'cafes.js');
  await saveAll([{ file: source, text }, { file: file('insert.sql'), text: sql }], values.replace);
  print(`\n임시 DB 검증 통과: 카페 ${check.before.cafes} → ${check.after.cafes}, 태그 ${check.after.tags - check.before.tags}건, 근거 ${check.after.evidences - check.before.evidences}건 추가, 재실행은 중단됨`);
  print(`SQL: ${file('insert.sql')}\n받은 자료: ${source}\n운영 DB에는 아무것도 적용하지 않았습니다.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main().catch((error) => {
    console.error(maskPhone(`중단: ${error.message}`));
    process.exitCode = 1;
  });
