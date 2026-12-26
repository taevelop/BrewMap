import { cafeMapLinks, cafeSearchQuery, placeUrl } from '../src/place-links.js';
import { readFile } from 'node:fs/promises';
import { BUSAN_AREAS, BUSAN_AREA_CODES, isBusanAreaCode } from './busan-areas.mjs';

const seedPath = 'data/seed-cafes.csv';
const requiredColumns = ['id', 'name', 'city', 'area', 'address', 'latitude', 'longitude', 'capabilities', 'confidence', 'verification_source'];
const optionalColumns = ['verified_at', 'naver_map_url', 'kakao_map_url', 'google_map_url'];
const allowedColumns = new Set([...requiredColumns, ...optionalColumns]);
const allowedCities = new Set(['busan', 'seoul']);
// 공개 목록은 예전 코드와 상권 이름을 모두 받는다. 초기 자료는 상권 이름만 받는다.
const busanAreas = new Set([...Object.keys(BUSAN_AREA_CODES), ...BUSAN_AREAS]);
const coffeeCapabilities = new Set([
  'filter_coffee',
  'cold_brew',
  'decaf',
  'flat_white',
  'einspanner',
  'single_origin',
  'house_blend',
  'decaf_bean',
  'hand_drip',
  'batch_brew',
  'espresso_machine',
  'bean_sales',
  'dripbag_sales',
  'roastery',
  'specialty_coffee',
]);
const optionCapabilities = new Set(['pet_friendly', 'kids_zone', 'no_kids_zone', 'outdoor_seating', 'discount_available', 'rewards_available']);
const allowedCapabilities = new Set([...coffeeCapabilities, ...optionCapabilities]);
const mvpCapabilities = new Set(['filter_coffee', 'decaf', 'cold_brew', 'flat_white', 'single_origin', 'bean_sales']);
const confidenceLevels = new Set(['A', 'B', 'C', 'D', 'X']);
const verificationSources = new Set(['owner_verified', 'admin_verified', 'user_report', 'menu_photo']);
const confidenceLabels = { A: 'A 등급', B: 'B 등급', C: 'C 등급', D: 'D 등급', X: '검증 필요' };
const verificationSourceLabels = {
  owner_verified: '사장님 확인',
  admin_verified: '관리자 확인',
  user_report: '사용자 제보',
  menu_photo: '메뉴 사진',
};
const busanBounds = { minLatitude: 35.0, maxLatitude: 35.37, minLongitude: 128.8, maxLongitude: 129.27 };
const detailedAddressPattern = /(?:\bB\d|\uC9C0\uD558\s*\d*\uCE35|\d+(?:-\d+)?\uCE35|\d+(?:~\d+)?\uD638|[A-Z\uAC00-\uD7A3]\uB3D9\s*\d+\uD638)/;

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

function isValidExternalLink(value) {
  return !value || value === '#' || /^https?:\/\//i.test(value);
}

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function formatCountMap(map, labels = {}) {
  return [...map.entries()].map(([key, count]) => `${labels[key] || key} ${count}`).join(', ') || '-';
}

function addCount(map, key) {
  map.set(key, (map.get(key) || 0) + 1);
}

const seedBytes = await readFile(seedPath);
const errors = [];
const warnings = [];

if (!(seedBytes[0] === 0xef && seedBytes[1] === 0xbb && seedBytes[2] === 0xbf)) {
  errors.push('seed CSV must be UTF-8 with BOM for Excel compatibility.');
}

let rows = [];
try {
  rows = parseCsvRows(seedBytes.toString('utf8'));
} catch (error) {
  errors.push(error.message);
}

if (rows.length < 2) {
  errors.push('seed CSV must include a header and at least one data row.');
}

const headers = rows[0]?.map((header, index) => (index === 0 ? header.replace(/^\uFEFF/, '') : header).trim()) || [];
const headerSet = new Set(headers);
const duplicateHeaders = headers.filter((header, index) => headers.indexOf(header) !== index);
const missingHeaders = requiredColumns.filter((column) => !headerSet.has(column));
const unknownHeaders = headers.filter((header) => !allowedColumns.has(header));

duplicateHeaders.forEach((header) => errors.push(`duplicate header: ${header}`));
missingHeaders.forEach((header) => errors.push(`missing required header: ${header}`));
unknownHeaders.forEach((header) => errors.push(`unknown header: ${header}`));

const cafeRows = [];
const seenIds = new Set();
const areaCounts = new Map();
const confidenceCounts = new Map();
const sourceCounts = new Map();
const capabilityCounts = new Map();
let coffeeCapabilityTotal = 0;
const linkCounts = new Map();
const destinations = new Map();

if (!missingHeaders.length && !duplicateHeaders.length && !unknownHeaders.length) {
  rows.slice(1).forEach((row, index) => {
    const rowNumber = index + 2;
    const record = Object.fromEntries(headers.map((header, headerIndex) => [header, (row[headerIndex] || '').trim()]));

    requiredColumns.forEach((column) => {
      if (!record[column]) errors.push(`${rowNumber}: ${column} is required.`);
    });

    if (record.id && !/^[a-z0-9-]+$/.test(record.id)) errors.push(`${rowNumber}: id must use lowercase letters, numbers, and hyphens.`);
    if (record.id && seenIds.has(record.id)) errors.push(`${rowNumber}: duplicate id ${record.id}.`);
    if (record.id) seenIds.add(record.id);
    if (record.address && detailedAddressPattern.test(record.address)) errors.push(`${rowNumber}: address should stay road-level; remove floor or unit details.`);

    if (record.city && !allowedCities.has(record.city)) errors.push(`${rowNumber}: city must be busan or seoul.`);
    if (record.city === 'busan' && record.area && !BUSAN_AREAS.includes(record.area)) errors.push(`${rowNumber}: Busan area must be a current area name (${record.area}).`);

    const links = { naver: record.naver_map_url, kakao: record.kakao_map_url, google: record.google_map_url };
    const resolved = cafeMapLinks({ ...record, links });
    for (const [provider, url] of Object.entries(resolved)) {
      const direct = placeUrl(provider, url);
      addCount(linkCounts, provider + (direct ? ' place' : ' search'));
      if (direct && direct !== links[provider]) errors.push(rowNumber + ': direct place URL changed.');
      if (!direct && !url.includes(encodeURIComponent(cafeSearchQuery(record)))) {
        errors.push(rowNumber + ': map search must include the district and cafe name.');
      }
      if (destinations.has(url)) warnings.push(rowNumber + ': shared map destination with ' + destinations.get(url));
      destinations.set(url, record.id);
    }

    const latitude = Number(record.latitude);
    const longitude = Number(record.longitude);
    if (!inRange(latitude, -90, 90)) errors.push(`${rowNumber}: latitude is invalid.`);
    if (!inRange(longitude, -180, 180)) errors.push(`${rowNumber}: longitude is invalid.`);
    if (record.city === 'busan' && (!inRange(latitude, busanBounds.minLatitude, busanBounds.maxLatitude) || !inRange(longitude, busanBounds.minLongitude, busanBounds.maxLongitude))) {
      warnings.push(`${rowNumber}: coordinates are outside the broad Busan QA bounds.`);
    }

    const capabilities = record.capabilities.split('|').map((tag) => tag.trim()).filter(Boolean);
    const duplicateCapabilities = capabilities.filter((tag, capabilityIndex) => capabilities.indexOf(tag) !== capabilityIndex);
    if (!capabilities.length) errors.push(`${rowNumber}: capabilities must include at least one tag.`);
    duplicateCapabilities.forEach((tag) => errors.push(`${rowNumber}: duplicate capability ${tag}.`));
    if (capabilities.includes('kids_zone') && capabilities.includes('no_kids_zone')) errors.push(`${rowNumber}: kids_zone and no_kids_zone cannot be used together.`);
    capabilities.forEach((tag) => {
      if (!allowedCapabilities.has(tag)) errors.push(`${rowNumber}: unknown capability ${tag}.`);
      addCount(capabilityCounts, tag);
    });

    if (record.confidence && !confidenceLevels.has(record.confidence)) errors.push(`${rowNumber}: confidence must be A, B, C, D, or X.`);
    if (record.verification_source && !verificationSources.has(record.verification_source)) errors.push(`${rowNumber}: verification_source is not allowed.`);
    if (record.verified_at && !/^\d{4}-\d{2}-\d{2}$/.test(record.verified_at)) errors.push(`${rowNumber}: verified_at must use YYYY-MM-DD.`);

    ['naver_map_url', 'kakao_map_url', 'google_map_url'].forEach((column) => {
      if (!isValidExternalLink(record[column])) errors.push(`${rowNumber}: ${column} must be http(s) URL or #.`);
    });

    addCount(areaCounts, record.area || 'missing');
    addCount(confidenceCounts, record.confidence || 'missing');
    addCount(sourceCounts, record.verification_source || 'missing');
    coffeeCapabilityTotal += capabilities.filter((tag) => coffeeCapabilities.has(tag)).length;
    cafeRows.push({ ...record, capabilities });
  });
}

const rowCount = cafeRows.length;
const averageCoffeeCapabilities = rowCount ? coffeeCapabilityTotal / rowCount : 0;
const missingAreas = BUSAN_AREAS.filter((area) => !areaCounts.has(area));
const missingMvpFilters = [...mvpCapabilities].filter((capability) => !capabilityCounts.has(capability));

if (rowCount < 150) warnings.push(`MVP target gap: ${rowCount}/150 cafes. Add ${150 - rowCount} more verified rows for closed beta readiness.`);
if (averageCoffeeCapabilities < 3) warnings.push(`MVP target gap: average coffee capabilities is ${averageCoffeeCapabilities.toFixed(1)}; target is 3.0 or higher.`);
if (missingAreas.length) warnings.push(`MVP area gap: no rows for ${missingAreas.join(', ')}.`);
if (missingMvpFilters.length) warnings.push(`MVP filter coverage gap: no rows for ${missingMvpFilters.join(', ')}.`);

// 지도 검색어 규칙. 바꾸기로 한 곳만 바뀌고 나머지는 「시·구 상호」 그대로여야 한다.
const changedSearches = {
  'bangi-binbang': '서울 송파구 빈방 카페',
  'bangi-shaker': '서울 송파구 셰이커 카페',
  'bukchon-012-youngee': '서울 종로구 영원이 카페',
  'haeundae-tide-coffee-roasters': '부산 해운대구 타이드 카페',
  'hyochang-cocoon': '서울 용산구 코쿤 카페',
  'hyochang-tony': '서울 용산구 토니 카페',
  'insa-geocheo': '서울 종로구 거처 카페',
  'jamsil-blank': '서울 송파구 블랭크 카페',
  'seochon-beolsae': '서울 종로구 벌새 카페',
  'seochon-poongryu': '서울 종로구 풍류 카페',
  'seochon-reception': '서울 종로구 리셉션 카페',
  'songridan-ease': '서울 송파구 이즈 카페',
  'songridan-motung-i': '서울 송파구 모퉁이 카페',
  'yeongdo-visitbusan-920': '부산 영도구 에테르 카페',
  'yongsan-marine-coffee-harrington': '서울 용산구 마린커피 서빙고로',
  'yongsan-pap': '서울 용산구 PAP 카페',
  'yongsan-pont-coffee-yongsan': '서울 용산구 폰트커피',
  'yongsan-samgakji-coffee': '서울 용산구 한강대로40가길 삼각지',
  'yongsan-son-cafe': '서울 용산구 카페손',
  'yongsan-vaso': '서울 용산구 바소 카페',
};
const publicCafes = JSON.parse(await readFile('data/public-cafes.json', 'utf8'));
// 공개 목록의 부산 지역은 모두 예전 코드이거나 모두 상권 이름이어야 한다. 섞이면 같은 곳이 필터 두 개로 나뉜다.
const publicBusan = publicCafes.filter((cafe) => cafe.city === 'busan');
for (const cafe of publicBusan) {
  if (!busanAreas.has(cafe.area)) errors.push(`${cafe.id}: public Busan area is not supported (${cafe.area}).`);
}
const publicCodes = publicBusan.filter((cafe) => isBusanAreaCode(cafe.area)).length;
if (publicCodes && publicCodes !== publicBusan.length) {
  errors.push(`data/public-cafes.json mixes ${publicCodes} old Busan area codes with new area names.`);
}
for (const cafe of publicCafes) {
  const [, city, district] = cafe.address.match(/^(부산|서울)\S*\s+(\S+[구군])\s/) || [];
  const plain = `${city} ${district} ${cafe.name.replace(/\s*\([^)]*\)/g, '').trim()}`;
  const expected = changedSearches[cafe.id] || plain;
  const actual = cafeSearchQuery(cafe);
  if (actual !== expected) errors.push(`${cafe.id}: map search is "${actual}", expected "${expected}".`);
}
// 상호 전체가 흔한 낱말일 때만 「카페」를 붙인다.
for (const [name, term] of [
  ...['이즈', '블랭크', '모퉁이', '빈방', '셰이커'].map((word) => [word, word + ' 카페']),
  ['네임이즈마빈 망원한강점', '네임이즈마빈 망원한강점'],
]) {
  const actual = cafeSearchQuery({ name, address: '서울 마포구 망원로 24' });
  if (actual !== '서울 마포구 ' + term) errors.push(`${name}: map search is "${actual}".`);
}
for (const id of Object.keys(changedSearches)) {
  if (!publicCafes.some((cafe) => cafe.id === id)) errors.push(`${id}: map search rule has no cafe.`);
}

// 공개 목록에서 뺀 카페가 초기 데이터로 되살아나지 않게 한다.
const publicAreas = new Map(publicCafes.map((cafe) => [cafe.id, cafe.area]));
const seedSql = await readFile('supabase/seed.sql', 'utf8');
const seedSqlCafes = [
  ...seedSql.matchAll(/^  \('([a-z0-9-]+)', '((?:[^']|'')*)', '(busan|seoul)', '((?:[^']|'')*)', '((?:[^']|'')*)', ([\d.-]+), ([\d.-]+), /gm),
].map((match) => match.slice(1).map((value) => value.replaceAll("''", "'")));
for (const { id, area } of cafeRows) {
  if (!publicAreas.has(id)) errors.push(`${id}: not in data/public-cafes.json. Remove it from ${seedPath} and run npm run supabase:seed:sql.`);
  else if (publicAreas.get(id) !== area) errors.push(`${id}: area is ${area} in ${seedPath} but ${publicAreas.get(id)} in data/public-cafes.json.`);
}
// 카페 ID만 비교하면 seed.sql의 지역이나 주소만 틀린 경우를 놓친다.
const seedRowKey = ([id, name, city, area, address, latitude, longitude]) =>
  JSON.stringify([id, name, city, area, address, Number(latitude), Number(longitude)]);
const seedSqlKeys = new Set(seedSqlCafes.map(seedRowKey));
const staleSqlIds = cafeRows
  .filter((cafe) => !seedSqlKeys.has(seedRowKey([cafe.id, cafe.name, cafe.city, cafe.area, cafe.address, cafe.latitude, cafe.longitude])))
  .map((cafe) => cafe.id);
if (seedSqlCafes.length !== cafeRows.length || staleSqlIds.length) {
  const detail = staleSqlIds.length ? ` (${staleSqlIds.slice(0, 5).join(', ')})` : '';
  errors.push(`supabase/seed.sql does not match ${seedPath}${detail}. Run npm run supabase:seed:sql.`);
}

console.log('BrewMap seed data check');
console.log(`Rows: ${rowCount}`);
console.log(`Areas: ${formatCountMap(areaCounts)}`);
console.log(`Average coffee capabilities: ${averageCoffeeCapabilities.toFixed(1)}`);
console.log(`Confidence: ${formatCountMap(confidenceCounts, confidenceLabels)}`);
console.log(`Sources: ${formatCountMap(sourceCounts, verificationSourceLabels)}`);
console.log(`MVP filter coverage: ${[...mvpCapabilities].filter((capability) => capabilityCounts.has(capability)).length}/${mvpCapabilities.size}`);

if (warnings.length) {
  console.log('\nWarnings');
  warnings.forEach((warning) => console.log(`- ${warning}`));
}

if (errors.length) {
  console.log('\nErrors');
  errors.forEach((error) => console.log(`- ${error}`));
  process.exit(1);
}

console.log('\nSeed CSV structure is valid.');

console.log('Resolved map links: ' + formatCountMap(linkCounts));
