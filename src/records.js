const guestKey = 'brewmap.guest.v2';

export function readGuest(storage) {
  const entries = JSON.parse(storage.getItem(guestKey) || '[]');
  if (!Array.isArray(entries)) throw new Error('Invalid local records');
  return new Map(entries);
}
export function writeGuest(storage, id, field, value) {
  const entries = readGuest(storage);
  const row = { ...entries.get(id) };
  if (value) row[field] = value;
  else delete row[field];
  if (Object.keys(row).length) entries.set(id, row);
  else entries.delete(id);
  storage.setItem(guestKey, JSON.stringify([...entries]));
}

// 기록한 카페의 이름과 동네. 카페가 문을 닫아 목록에서 빠져도 기록을 알아볼 수 있게 남긴다.
// 기록이 남은 카페의 것만 둔다. 지금 목록에 없는 카페는 전에 적어 둔 것을 그대로 쓴다.
const namesKey = 'brewmap.recordNames.v1';
export function rememberNames(storage, cafes, rows) {
  let names;
  try {
    names = JSON.parse(storage.getItem(namesKey) || '{}');
  } catch {
    names = {};
  }
  if (!isObject(names)) names = {};
  const next = {};
  for (const id of rows.keys()) {
    const c = cafes.get(id);
    if (c) next[id] = { name: c.name, area: c.area };
    else if (isObject(names[id]) && typeof names[id].name === 'string') next[id] = names[id];
  }
  if (JSON.stringify(next) !== JSON.stringify(names)) storage.setItem(namesKey, JSON.stringify(next));
  return next;
}

// 인스타그램, 카카오톡 같은 앱 안의 브라우저는 저장 공간이 따로라 기록이 그 앱 안에만 남는다.
const inApps = [
  [/Instagram/, '인스타그램'],
  [/KAKAOTALK/i, '카카오톡'],
  [/FBAN|FBAV/, '페이스북'],
  [/NAVER\(inapp/, '네이버'],
  [/ Line\//, '라인'],
];
export const inAppName = (ua) => inApps.find(([test]) => test.test(ua))?.[1] || '';

const oldSavedKey = 'brewmap.savedCafes.v1';
const seenSavedKey = 'brewmap.savedCafesSeen.v1';
// 숨긴 중복 카페와 남긴 카페의 ID. 부산 18쌍은 artifacts/busan-duplicates-2026-12-22-hide.sql 과 같아야 한다.
export const replacedCafes = new Map([
  ['busan-dong-permit-3270000-104-2016-00006', 'dong-brown-hands'],
  ['busan-dongnae-permit-3300000-104-2018-00027', 'dongnae-suan-coffee-company'],
  ['busan-geumjeong-permit-3350000-104-2015-00008', 'geumjeong-northcoffee-pnu-north-gate-2'],
  ['busan-geumjeong-permit-3350000-104-2013-00040', 'geumjeong-momos-main'],
  ['busan-geumjeong-permit-3350000-104-2021-00077', 'geumjeong-kakao-1640572395'],
  ['busan-gijang-permit-3400000-101-2018-00108', 'gijang-visitbusan-1464'],
  ['busan-gwangan-permit-3380000-104-2016-00055', 'gwangan-kakao-752977632'],
  ['busan-gwangan-permit-3380000-104-2016-00065', 'gwangan-present-cafe'],
  ['busan-haeundae-permit-3330000-104-2021-00099', 'haeundae-tide-coffee-roasters'],
  ['busan-jeonpo-permit-3290000-104-2011-00022', 'jeonpo-blackup-seomyeon'],
  ['busan-jeonpo-permit-3290000-104-2010-00051', 'jeonpo-kakao-13318273'],
  ['busan-jung-permit-3250000-104-2023-00025', 'jung-blackup-lotte-gwangbok'],
  ['busan-jung-permit-3250000-101-2017-00123', 'jung-caffeinated'],
  ['busan-saha-permit-3340000-104-2020-00118', 'saha-duf-coffee'],
  ['busan-saha-permit-3340000-104-2021-00056', 'saha-blackup-eulsukdo'],
  ['busan-yeongdo-permit-3280000-101-2016-00068', 'yeongdo-kakao-1905406624'],
  ['busan-yeonje-permit-3370000-104-2017-00085', 'yeonje-monoscope'],
  ['busan-yeonje-permit-3370000-104-2011-00037', 'yeonje-coffee-geeks'],
  // 서울 이촌의 앳로스트웍스와 커피앳웍스 동부이촌동점 (2026-12-23)
  ['ichon-at-roast-works', 'ichon-coffee-at-works-dongbuichon'],
]);

function readIds(storage, key) {
  try {
    const ids = JSON.parse(storage.getItem(key) || '[]');
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{1,160}$/.test(id)) : null;
  } catch {
    return null;
  }
}

// 2.0 이전 저장 목록과 숨긴 중복 카페의 기록을 옮긴다. 이전 목록은 /retro 도 쓰므로 고치지 않는다.
// 지난번에 본 목록을 남겨 두어, 옮긴 뒤 저장을 해제한 카페가 되살아나지 않게 한다.
export function restoreSaved(storage) {
  const entries = readGuest(storage);
  const before = JSON.stringify([...entries]);
  for (const [from, to] of replacedCafes) {
    if (!entries.has(from)) continue;
    const left = { ...entries.get(from) };
    const kept = { ...entries.get(to) };
    for (const field of Object.keys(left)) {
      kept[field] ??= left[field];
      if (kept[field] === left[field]) delete left[field];
    }
    entries.set(to, kept);
    if (Object.keys(left).length) entries.set(from, left);
    else entries.delete(from);
  }
  const old = readIds(storage, oldSavedKey);
  const seen = new Set(readIds(storage, seenSavedKey));
  for (const id of old || []) {
    if (seen.has(id)) continue;
    const to = replacedCafes.get(id) || id;
    entries.set(to, { ...entries.get(to), saved: true });
  }
  const after = JSON.stringify([...entries]);
  if (after !== before) storage.setItem(guestKey, after);
  if (old && storage.getItem(oldSavedKey)) storage.setItem(seenSavedKey, JSON.stringify(old));
}

// 기록 파일. 브라우저 저장 공간을 가득 채운 기록도 20MB 를 넘지 않는다.
const fileVersion = 1;
const maxFileSize = 20 * 1024 * 1024;
const refuse = (message) => {
  throw Object.assign(new Error(message), { friendly: true });
};
function isDate(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
const isMemo = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= 2000;
const isId = (value) => typeof value === 'string' && value !== '' && value.length <= 200;
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

// 불러올 때 거절될 값은 파일에 넣지 않고 몇 건인지 센다.
export function makeRecordsFile(storage, created) {
  const records = [];
  let skipped = 0;
  for (const [id, row] of readGuest(storage)) {
    const record = { id };
    for (const [field, ok] of [['saved', (v) => v === true], ['visit', isDate], ['memo', isMemo]]) {
      if (!row?.[field]) continue;
      if (isId(id) && ok(row[field])) record[field] = row[field];
      else skipped += 1;
    }
    if (Object.keys(record).length > 1) records.push(record);
  }
  // 불러온 기기에서 다시 저장해도 파일이 같도록 순서를 맞춘다.
  records.sort((a, b) => (a.id < b.id ? -1 : 1));
  const text = JSON.stringify({ app: 'brewmap', version: fileVersion, created, records }, null, 1);
  // 합쳐진 카페의 예전 ID 와 남긴 ID 는 한 곳으로 센다.
  const count = new Set(records.map(({ id }) => replacedCafes.get(id) || id)).size;
  return { text, count, skipped };
}

// 하나라도 잘못되면 오류를 내고, 저장 공간은 건드리지 않는다.
export async function readRecordsFile(file) {
  if (file.size > maxFileSize) refuse('파일이 너무 커요. 브루맵에서 저장한 기록 파일인지 확인해 주세요.');
  const bytes = await file.arrayBuffer().catch(() => refuse('파일을 읽지 못했어요. 다시 선택해 주세요.'));
  const broken = '브루맵 기록 파일이 아니거나 내용이 손상됐어요.';
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    refuse(broken);
  }
  if (!isObject(data) || data.app !== 'brewmap' || !Number.isInteger(data.version) || data.version < 1)
    refuse(broken);
  if (data.version > fileVersion)
    refuse('더 새로운 브루맵에서 저장한 파일이에요. 화면을 새로고침한 뒤 다시 불러와 주세요.');
  if (!isDate(data.created) || !Array.isArray(data.records)) refuse(broken);
  const ids = new Set();
  return data.records.map((record) => {
    if (!isObject(record) || !isId(record.id) || ids.has(record.id)) refuse(broken);
    ids.add(record.id);
    const { id, saved, visit, memo } = record;
    if (saved === undefined && visit === undefined && memo === undefined) refuse(broken);
    if (saved !== undefined && saved !== true) refuse(broken);
    if (visit !== undefined && !isDate(visit)) refuse('파일에 날짜가 잘못된 방문 기록이 있어 불러오지 않았어요.');
    if (typeof memo === 'string' && memo.length > 2000)
      refuse('파일에 2,000자가 넘는 메모가 있어 불러오지 않았어요.');
    if (memo !== undefined && !isMemo(memo)) refuse(broken);
    return { id, saved, visit, memo };
  });
}

// 이 기기의 기록은 지우거나 바꾸지 않고 없는 것만 더한다. 한 번에 저장하므로 실패하면 모두 그대로 남는다.
export function mergeRecords(storage, records, valid) {
  const entries = readGuest(storage);
  const result = {
    added: { saved: 0, visit: 0, memo: 0 },
    kept: { visit: 0, memo: 0 },
    apart: { visit: 0, memo: 0 },
    same: 0,
    missing: 0,
  };
  const missing = new Set();
  // 합쳐진 중복 카페의 기록이 함께 있으면 남긴 카페의 것을 먼저 쓴다.
  // 예전 ID 의 값이 남긴 카페와 다르면 restoreSaved 처럼 예전 ID 아래에 남긴다.
  const ordered = [...records].sort((a, b) => replacedCafes.has(a.id) - replacedCafes.has(b.id));
  for (const record of ordered) {
    const id = replacedCafes.get(record.id) || record.id;
    if (!valid.has(id)) missing.add(id);
    const row = { ...entries.get(id) };
    const left = id === record.id ? null : { ...entries.get(record.id) };
    for (const field of Object.keys(result.added)) {
      if (!record[field]) continue;
      if (!row[field]) {
        row[field] = record[field];
        result.added[field] += 1;
      } else if ([row[field], left?.[field]].includes(record[field])) result.same += 1;
      else if (left && !left[field]) {
        left[field] = record[field];
        result.apart[field] += 1;
      } else result.kept[field] += 1;
    }
    entries.set(id, row);
    if (left && Object.keys(left).length) entries.set(record.id, left);
  }
  result.missing = missing.size;
  if ([result.added, result.apart].some((n) => Object.values(n).some(Boolean))) storage.setItem(guestKey, JSON.stringify([...entries]));
  return result;
}

export async function createRecords({ cafes, account, savedIds, save, rest }) {
  const byId = new Map(cafes.map((c) => [c.id, c]));
  const valid = new Set(byId.keys());
  // 지금 목록에 없는 카페의 이 기기 기록. 문을 닫아도 기록은 남겨 보여 준다.
  const gone = new Map();
  const saved = new Set(account ? savedIds : []),
    visits = new Map(),
    memos = new Map();
  const scope = document.getElementById('scope');
  const status = document.getElementById('sync-status');
  const merge = document.getElementById('merge');
  const fields = { saved, visit: visits, memo: memos };
  let notesReady = true;
  function apply(id, field, value) {
    if (!valid.has(id)) return;
    if (!value) fields[field].delete(id);
    else if (field === 'saved') saved.add(id);
    else fields[field].set(id, value);
  }
  let guest = new Map();
  try {
    guest = readGuest(localStorage);
  } catch {
    guest = null;
    // 계정 메뉴는 닫혀 있거나 숨어 있다. 목록 위에 보이게 한다. 기록은 지우지 않고 그대로 둔다.
    status.textContent = '이 기기에 남긴 기록을 읽지 못했어요. 지우지 않고 그대로 두었어요.';
    document.getElementById('load-state').hidden = false;
    document.getElementById('load-state').textContent = status.textContent;
  }
  scope.textContent = account ? '계정 기록' : '이 기기에만 저장';
  if (account) {
    try {
      for (let offset = 0; ;) {
        const rows = await rest(
          'cafe_notes?select=cafe_id,visited_on,memo&order=cafe_id&limit=500&offset=' + offset,
        );
        if (!rows.length) break;
        for (const row of rows) {
          apply(row.cafe_id, 'visit', row.visited_on);
          apply(row.cafe_id, 'memo', row.memo);
        }
        offset += rows.length;
        if (rows.length < 500) break;
      }
    } catch {
      notesReady = false;
      status.textContent = '방문과 메모를 불러오지 못했습니다. 새로고침해 주세요.';
      document.getElementById('load-state').hidden = false;
      document.getElementById('load-state').textContent = status.textContent;
      for (const id of ['d-visit', 'd-date', 'd-memo', 'd-memo-save'])
        document.getElementById(id).disabled = true;
      document
        .querySelectorAll('[data-tab="visit"],[data-tab="unvisited"]')
        .forEach((b) => (b.disabled = true));
    }
  } else if (guest) show(guest);
  guest ??= new Map();
  function show(rows) {
    for (const values of Object.values(fields)) values.clear();
    gone.clear();
    let names = {};
    try {
      names = rememberNames(localStorage, byId, rows);
    } catch {
      // 이름을 적어 두지 못해도 기록은 보여 준다.
    }
    for (const [id, row] of rows) {
      for (const field of Object.keys(fields)) apply(id, field, row[field]);
      // 합쳐진 카페의 예전 기록은 남긴 카페에 보인다.
      if (valid.has(id) || replacedCafes.has(id)) continue;
      const kept = { id, name: names[id]?.name, area: names[id]?.area };
      for (const field of Object.keys(fields)) if (row[field]) kept[field] = row[field];
      if (Object.keys(kept).some((key) => Object.hasOwn(fields, key))) gone.set(id, kept);
    }
  }
  async function change(id, field, value, importing = false) {
    if (!valid.has(id) || !Object.hasOwn(fields, field)) throw new Error('Invalid record');
    if (!account) {
      writeGuest(localStorage, id, field, value);
      try {
        rememberNames(localStorage, byId, readGuest(localStorage));
      } catch {
        // 이름을 적어 두지 못해도 기록은 저장했다.
      }
    } else if (field === 'saved') await save(value ? 'POST' : 'DELETE', id);
    else {
      if (!notesReady) throw new Error('Records unavailable');
      await rest('rpc/write_cafe_note', { cafe: id, field, val: value, importing });
    }
    if (!importing) apply(id, field, value);
  }
  if (account && notesReady && [...guest.keys()].some((id) => valid.has(id))) {
    merge.hidden = false;
    merge.closest('details').querySelector('summary').textContent = '기록 가져오기';
    merge.onclick = async () => {
      if (
        !confirm(
          '이 기기의 저장·방문·메모를 현재 계정으로 옮길까요? 다른 내용이 있는 항목은 기기에 남깁니다.',
        )
      )
        return;
      merge.disabled = true;
      try {
        for (const [id, row] of guest) {
          if (!valid.has(id)) continue;
          for (const field of Object.keys(fields)) {
            if (!row[field]) continue;
            if (field !== 'saved' && fields[field].has(id) && fields[field].get(id) !== row[field]) continue;
            await change(id, field, row[field], true);
            if (field !== 'saved') {
              const [check] = await rest(
                'cafe_notes?select=visited_on,memo&cafe_id=eq.' + encodeURIComponent(id),
              );
              if (check?.[field === 'memo' ? 'memo' : 'visited_on'] !== row[field]) continue;
            }
            if (readGuest(localStorage).get(id)?.[field] === row[field])
              writeGuest(localStorage, id, field, null);
          }
        }
        location.reload();
      } catch {
        status.textContent = '가져오기를 중단했습니다. 반영되지 않은 기록은 기기에 남아 있습니다.';
        merge.disabled = false;
      }
    };
  }
  return {
    saved,
    visits,
    memos,
    gone,
    account,
    change,
    notesReady,
    guestKey,
    // 다른 탭이나 파일에서 바뀐 이 기기의 기록을 다시 읽는다.
    reload: () => show(readGuest(localStorage)),
    // 지금 목록에 없는 카페의 이 기기 기록을 지우거나 되살린다. 지운 값을 돌려주어 되살릴 수 있게 한다.
    forget(id) {
      const row = gone.get(id);
      if (!row || account) throw new Error('Invalid record');
      for (const field of Object.keys(fields)) if (row[field]) writeGuest(localStorage, id, field, null);
      show(readGuest(localStorage));
      return row;
    },
    restore(row) {
      if (account || valid.has(row.id)) throw new Error('Invalid record');
      for (const field of Object.keys(fields)) if (row[field]) writeGuest(localStorage, row.id, field, row[field]);
      // 지울 때 빠진 이름과 동네도 되살린다. 지금 목록에 없어 다시 알 길이 없다.
      if (row.name) {
        try {
          const names = JSON.parse(localStorage.getItem(namesKey) || '{}');
          if (isObject(names)) {
            names[row.id] = { name: row.name, area: row.area };
            localStorage.setItem(namesKey, JSON.stringify(names));
          }
        } catch {
          // 이름을 되살리지 못해도 기록은 되살렸다.
        }
      }
      show(readGuest(localStorage));
    },
    makeFile: (created) => makeRecordsFile(localStorage, created),
    importFile: async (file) => mergeRecords(localStorage, await readRecordsFile(file), valid),
  };
}
