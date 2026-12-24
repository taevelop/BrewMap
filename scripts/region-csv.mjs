// 검증을 마친 카페 CSV를 읽는다. 아래에 적은 칸만 읽고, 전화번호 같은 다른 칸은 버린다.
const REQUIRED = ['앱', '지역', 'ID', '상호', '주소', '위도', '경도', '태그', '분류'];
// 분류에 쓸 수 있는 말. 여기에 없는 말은 등록하지 않는다.
const GROUPS = new Map([
  ['문제 없음', 'register'],
  ['문제 없음(출처만 없음)', 'register'],
  ['확인 필요', 'hold'],
  ['제외 추천', 'exclude'],
]);

export function decodeCsv(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('CSV가 UTF-8이 아닙니다. Excel에서 「CSV UTF-8」로 저장하세요.');
  }
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  const endCell = () => {
    row.push(cell);
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some((value) => value.trim())) rows.push(row);
    row = [];
  };
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === ',') endCell();
    else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
  }
  if (quoted) throw new Error('CSV의 따옴표가 닫히지 않았습니다. 파일이 잘렸는지 확인하세요.');
  if (cell || row.length) endRow();
  return rows;
}

// verified: 확인일 칸이 없을 때 쓸 날짜. 앱 이름별로 적은 값이 먼저이고, 빈 이름은 모든 앱에 쓴다.
export function readRegionCsv(text, { verified = new Map() } = {}) {
  const [head = [], ...rows] = parseCsv(text.normalize('NFC'));
  const names = head.map((name) => name.trim());
  const missing = REQUIRED.filter((name) => !names.includes(name));
  if (missing.length) throw new Error(`CSV에 필요한 칸이 없습니다: ${missing.join(', ')}`);
  const repeated = names.filter((name, index) => name && names.indexOf(name) !== index);
  if (repeated.length) throw new Error(`CSV에 같은 이름의 칸이 있습니다: ${repeated.join(', ')}`);
  if (!rows.length) throw new Error('CSV에 카페가 없습니다.');
  return rows.map((cells, index) => {
    if (cells.length !== names.length)
      throw new Error(`CSV의 ${index + 1}번째 카페는 칸이 ${cells.length}개입니다. 제목은 ${names.length}개입니다. 쉼표가 든 값은 따옴표로 묶으세요.`);
    // Excel이 수식으로 읽지 않게 앞에 붙인 작은따옴표는 뺀다.
    const get = (name) => (cells[names.indexOf(name)] ?? '').trim().replace(/^'(?=[=+@])/, '');
    const number = (name) => (get(name) ? Number(get(name)) : null);
    const written = get('분류');
    const group = GROUPS.has(written) ? written : written ? '정해 두지 않은 말' : '비어 있음';
    const label = get('앱');
    return {
      id: get('ID'),
      name: get('상호'),
      area: get('지역').replace(/\s+/g, ' '),
      address: get('주소'),
      lat: number('위도'),
      lng: number('경도'),
      tags: get('태그').split(/[\s,|]+/).filter(Boolean),
      confidence: get('등급') || 'B',
      source: 'admin_verified',
      verifiedAt: get('확인일') || verified.get(label) || verified.get(''),
      decision: GROUPS.get(group) ?? 'hold',
      // 「확인할 점」은 사람이 쓴 글이라 읽지 않는다. 까닭은 CSV에서 본다.
      holdReasons: [`분류: ${group}`],
      surveyed: false,
      sources: [],
      evidence: [],
      group,
      label,
    };
  });
}
