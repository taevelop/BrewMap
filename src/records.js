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

const oldSavedKey = 'brewmap.savedCafes.v1';
const seenSavedKey = 'brewmap.savedCafesSeen.v1';
// 숨긴 중복 카페와 남긴 카페의 ID. artifacts/busan-duplicates-2026-12-22-hide.sql 과 같아야 한다.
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

export async function createRecords({ cafes, account, savedIds, save, rest }) {
  const valid = new Set(cafes.map((c) => c.id));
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
    status.textContent = '이 기기의 기록을 읽을 수 없습니다.';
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
  } else {
    for (const [id, row] of guest) for (const field of Object.keys(fields)) apply(id, field, row[field]);
  }
  async function change(id, field, value, importing = false) {
    if (!valid.has(id) || !Object.hasOwn(fields, field)) throw new Error('Invalid record');
    if (!account) writeGuest(localStorage, id, field, value);
    else if (field === 'saved') await save(value ? 'POST' : 'DELETE', id);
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
  return { saved, visits, memos, account, change, notesReady };
}
