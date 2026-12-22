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
