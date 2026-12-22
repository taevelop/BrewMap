import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const auditDate = '2026-07-14';
const confirmedPath = `artifacts/busan-cafe-inventory-${auditDate}-confirmed.csv`;
const seedPath = 'data/seed-cafes.csv';
const outputPath = `artifacts/busan-cafe-inventory-${auditDate}-supabase-upsert.sql`;

const districtAreas = {
  중구: 'jung',
  서구: 'seo',
  동구: 'dong',
  영도구: 'yeongdo',
  부산진구: 'jeonpo',
  동래구: 'dongnae',
  남구: 'nam',
  북구: 'buk',
  해운대구: 'haeundae',
  사하구: 'saha',
  금정구: 'geumjeong',
  강서구: 'gangseo',
  연제구: 'yeonje',
  수영구: 'gwangan',
  사상구: 'sasang',
  기장군: 'gijang',
};

// The audit originally checked chain names only against permit names. These
// current POI names conflict with BrewMap's explicit non-chain collection rule.
const excludedExternalChains = [
  { label: '와플칸', pattern: /와플칸|waffle\s*khan/iu },
  { label: '할리스', pattern: /할리스|hollys/iu },
  { label: '파스쿠찌', pattern: /파스쿠찌|파스쿠치|pascucci/iu },
  { label: '엔제리너스', pattern: /엔제리너스|엔젤리너스|angelinus/iu },
];

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (inQuotes && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      row.push(cell);
      cell = '';
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }

  if (inQuotes) throw new Error('CSV quote is not closed.');
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function readCsv(text) {
  const rows = parseCsvRows(text);
  const headers = rows[0].map((header, index) => (index === 0 ? header.replace(/^\uFEFF/, '') : header).trim());
  return rows.slice(1).map((row) => Object.fromEntries(headers.map((header, index) => [header, (row[index] || '').trim()])));
}

function normalizeName(value) {
  return value.normalize('NFKC').trim().toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

function normalizeAddress(value) {
  return value
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/^부산광역시\s*/u, '부산 ')
    .replace(/\([^)]*\)/gu, '')
    .replace(/,.*$/u, '')
    .replace(/[\s\p{P}\p{S}]/gu, '');
}

function naturalKey(name, address) {
  return `${normalizeName(name)}|${normalizeAddress(address)}`;
}

function sqlString(value) {
  if (value === undefined || value === null || value === '') return 'null';
  return `'${String(value).replaceAll("'", "''")}'`;
}

function sqlNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`Invalid number: ${value}`);
  return String(number);
}

function valuesBlock(rows) {
  return rows.map((row) => `  (${row.join(', ')})`).join(',\n');
}

function searchUrl(provider, address, name) {
  const query = encodeURIComponent(`${address} ${name}`);
  if (provider === 'naver') return `https://map.naver.com/p/search/${query}`;
  if (provider === 'kakao') return `https://map.kakao.com/link/search/${query}`;
  return `https://www.google.com/maps/search/?api=1&query=${query}`;
}

const [confirmedText, seedText] = await Promise.all([
  readFile(confirmedPath, 'utf8'),
  readFile(seedPath, 'utf8'),
]);
const confirmedRows = readCsv(confirmedText);
const seedRows = readCsv(seedText);

if (confirmedRows.length !== 383) throw new Error(`Expected 383 confirmed rows, found ${confirmedRows.length}.`);

const seedByNaturalKey = new Map();
for (const seed of seedRows) {
  const key = naturalKey(seed.name, seed.address);
  if (seedByNaturalKey.has(key)) throw new Error(`Duplicate seed natural key: ${seed.name} / ${seed.address}`);
  seedByNaturalKey.set(key, seed);
}

const excludedRows = [];
const importRows = [];
for (const row of confirmedRows) {
  const displayName = row.audit_display_name || row.name;
  const externalChain = excludedExternalChains.find(({ pattern }) => pattern.test(row.external_poi_name || displayName));
  if (externalChain) {
    excludedRows.push({ ...row, excluded_chain: externalChain.label });
    continue;
  }

  const area = districtAreas[row.district];
  if (!area) throw new Error(`Unsupported district: ${row.district}`);

  if (row.existing_brewmap_seed === 'Y') {
    const seed = seedByNaturalKey.get(naturalKey(displayName, row.address));
    if (!seed) throw new Error(`Confirmed seed row did not match data/seed-cafes.csv: ${displayName} / ${row.address}`);
    importRows.push({
      id: seed.id,
      name: seed.name,
      city: seed.city,
      area: seed.area,
      address: seed.address,
      latitude: seed.latitude,
      longitude: seed.longitude,
      naverMapUrl: seed.naver_map_url || '#',
      kakaoMapUrl: seed.kakao_map_url || '#',
      googleMapUrl: seed.google_map_url || '#',
      status: 'active',
      importKind: 'existing_seed',
    });
    continue;
  }

  if (!/^\d{7}-\d{3}-\d{4}-\d{5}$/u.test(row.management_no)) {
    throw new Error(`Invalid management_no for ${displayName}: ${row.management_no}`);
  }
  if (!row.permit_latitude || !row.permit_longitude) throw new Error(`Missing coordinates for ${displayName}.`);

  importRows.push({
    id: `busan-${area}-permit-${row.management_no}`,
    name: displayName,
    city: 'busan',
    area,
    address: row.address,
    latitude: row.permit_latitude,
    longitude: row.permit_longitude,
    naverMapUrl: row.naver_map_search || searchUrl('naver', row.address, displayName),
    kakaoMapUrl: row.kakao_map_search || searchUrl('kakao', row.address, displayName),
    googleMapUrl: row.google_map_search || searchUrl('google', row.address, displayName),
    status: 'active',
    importKind: 'new_permit',
  });
}

const idSet = new Set();
const naturalKeySet = new Set();
for (const row of importRows) {
  if (idSet.has(row.id)) throw new Error(`Duplicate import id: ${row.id}`);
  idSet.add(row.id);
  const key = naturalKey(row.name, row.address);
  if (naturalKeySet.has(key)) throw new Error(`Duplicate import natural key: ${row.name} / ${row.address}`);
  naturalKeySet.add(key);
}

const existingCount = importRows.filter((row) => row.importKind === 'existing_seed').length;
const newCount = importRows.filter((row) => row.importKind === 'new_permit').length;
if (existingCount !== 121) throw new Error(`Expected 121 existing seed rows, found ${existingCount}.`);
if (excludedRows.length !== 5) throw new Error(`Expected 5 external chain conflicts, found ${excludedRows.length}.`);
if (newCount !== 257) throw new Error(`Expected 257 new rows after exclusions, found ${newCount}.`);

const sqlRows = importRows.map((row) => [
  sqlString(row.id),
  sqlString(row.name),
  sqlString(row.city),
  sqlString(row.area),
  sqlString(row.address),
  sqlNumber(row.latitude),
  sqlNumber(row.longitude),
  sqlString(row.naverMapUrl),
  sqlString(row.kakaoMapUrl),
  sqlString(row.googleMapUrl),
  sqlString(row.status),
  sqlString(row.importKind),
]);

const sql = `-- Generated by scripts/generate-confirmed-cafe-upsert.mjs.
-- Source confirmed rows: ${confirmedRows.length}
-- Existing seed rows preserved: ${existingCount}
-- New permit rows: ${newCount}
-- External chain conflicts intentionally withheld: ${excludedRows.length}
-- Withheld: ${excludedRows.map((row) => `${row.audit_display_name} -> ${row.external_poi_name}`).join('; ')}

begin;

create temporary table brewmap_confirmed_cafe_import (
  id text primary key,
  name text not null,
  city text not null,
  area text not null,
  address text not null,
  latitude numeric(10, 7) not null,
  longitude numeric(10, 7) not null,
  naver_map_url text,
  kakao_map_url text,
  google_map_url text,
  status text not null,
  import_kind text not null check (import_kind in ('existing_seed', 'new_permit'))
) on commit drop;

insert into brewmap_confirmed_cafe_import
  (id, name, city, area, address, latitude, longitude, naver_map_url, kakao_map_url, google_map_url, status, import_kind)
values
${valuesBlock(sqlRows)};

do $$
begin
  if (select count(*) from brewmap_confirmed_cafe_import) <> ${importRows.length} then
    raise exception 'Unexpected confirmed import row count';
  end if;

  if exists (
    select 1
    from brewmap_confirmed_cafe_import
    where city <> 'busan'
       or latitude not between 34.8 and 35.5
       or longitude not between 128.6 and 129.4
  ) then
    raise exception 'Confirmed import contains invalid city or coordinates';
  end if;

  if exists (
    select 1
    from brewmap_confirmed_cafe_import incoming
    join public.cafes current
      on lower(regexp_replace(incoming.name, '[[:space:][:punct:]]', '', 'g')) = lower(regexp_replace(current.name, '[[:space:][:punct:]]', '', 'g'))
     and lower(regexp_replace(regexp_replace(regexp_replace(incoming.address, '^부산광역시[[:space:]]*', '부산 '), '\\([^)]*\\)|,.*$', '', 'g'), '[[:space:][:punct:]]', '', 'g')) =
         lower(regexp_replace(regexp_replace(regexp_replace(current.address, '^부산광역시[[:space:]]*', '부산 '), '\\([^)]*\\)|,.*$', '', 'g'), '[[:space:][:punct:]]', '', 'g'))
     and incoming.id <> current.id
  ) then
    raise exception 'Confirmed import conflicts with an existing cafe natural key';
  end if;
end
$$;

insert into public.cafes
  (id, name, city, area, address, latitude, longitude, naver_map_url, kakao_map_url, google_map_url, status)
select
  id, name, city, area, address, latitude, longitude, naver_map_url, kakao_map_url, google_map_url, status
from brewmap_confirmed_cafe_import
where import_kind = 'existing_seed'
on conflict (id) do nothing;

insert into public.cafes
  (id, name, city, area, address, latitude, longitude, naver_map_url, kakao_map_url, google_map_url, status)
select
  id, name, city, area, address, latitude, longitude, naver_map_url, kakao_map_url, google_map_url, status
from brewmap_confirmed_cafe_import
where import_kind = 'new_permit'
on conflict (id) do update set
  name = excluded.name,
  city = excluded.city,
  area = excluded.area,
  address = excluded.address,
  latitude = excluded.latitude,
  longitude = excluded.longitude,
  naver_map_url = excluded.naver_map_url,
  kakao_map_url = excluded.kakao_map_url,
  google_map_url = excluded.google_map_url,
  status = excluded.status;

commit;
`;

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, sql, 'utf8');

console.log(`Wrote ${outputPath}`);
console.log(`Source confirmed rows: ${confirmedRows.length}`);
console.log(`Existing seed rows preserved: ${existingCount}`);
console.log(`New permit rows: ${newCount}`);
console.log(`Rows in idempotent import: ${importRows.length}`);
console.log(`External chain conflicts withheld: ${excludedRows.length}`);
for (const row of excludedRows) {
  console.log(`- ${row.district} ${row.audit_display_name} -> ${row.external_poi_name} (${row.excluded_chain})`);
}
