// 등록 도구들이 함께 쓰는 비교값과 전화번호 검사.

// 같은 계산을 SQL에서도 한다. 한쪽만 고치면 숨긴 카페와의 중복을 놓친다.
const ROAD = String.raw`(\S+[로길])\s*(\d+(?:-\d+)?)(?![\d번길-])`;
export const nameKey = (name) => name.toLowerCase().replace(/[^a-z0-9가-힣]/g, '') || name.toLowerCase();
export const roadKey = (address) => address.match(new RegExp(ROAD))?.slice(1, 3).join(' ') ?? address;
export const SQL_NAME_KEY = `coalesce(nullif(regexp_replace(lower(c.name), '[^a-z0-9가-힣]', '', 'g'), ''), lower(c.name))`;
export const SQL_ROAD_KEY = `coalesce(array_to_string(regexp_match(c.address, '${ROAD}'), ' '), c.address)`;

export const PHONE = /(?<!\d)(?:\+82[-\s.]?|0)\d{1,3}[-\s.)]\s?\d{3,4}[-\s.]\d{4}(?!\d)/;

// 사람이 읽는 글(상호, 주소, 화면 출력)에서는 넓게 찾는다. 전각 숫자, 특수 줄표, 띄어 쓴 구분 기호까지 본다.
const flat = (value) =>
  String(value)
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/[\p{Pd}\u2212]/gu, '-');
const GAP = String.raw`[\s./\\()_~·•‧∙・ㆍ-]{0,4}`;
const AREA_CODE = '(?:2|3[1-3]|4[1-4]|5[1-5]|6[0-4]|1[016789]|[78]0|50[2-8]|30)';
const PHONE_TEXT = new RegExp(
  [
    // 0으로 시작하는 번호와 국가 번호 82
    String.raw`(?:(?<!\d)0|(?:\+|(?<!\d)00)${GAP}82${GAP}0?|(?<!\d)82-?0?(?=1[016789]))${AREA_CODE}${GAP}\d{3,4}${GAP}\d{4}(?!\d)`,
    // 1588 같은 대표 번호. 화면에 함께 나오는 ID의 장소 번호(kakao-15957176)는 가리지 않는다.
    String.raw`(?<!\d)(?<!(?:kakao|naver|google)-)1[568]\d\d${GAP}\d{4}(?!\d)`,
    // 지역 번호를 뺀 번호. 짧은 숫자가 이어지는 주소와 헷갈리지 않게 붙임표만 본다.
    String.raw`(?<![\d-])\d{3,4} ?- ?\d{4}(?![\d-])`,
  ].join('|'),
  'g',
);
const PHONE_ID = new RegExp(String.raw`(?<!\d)0${AREA_CODE}-?\d{3,4}-?\d{4}(?!\d)`);

export const hasPhone = (text) => flat(text).search(PHONE_TEXT) >= 0;
// ID에는 지도 서비스의 장소 번호가 들어가므로 0으로 시작하는 번호만 본다.
export const hasPhoneId = (id) => PHONE_ID.test(id);
// 전화번호가 있는 줄만 바꾼다. 줄을 넘는 번호는 oneLine으로 한 줄로 만든 뒤 가린다.
export const maskPhone = (text) =>
  String(text)
    .split('\n')
    .map((line) => (hasPhone(line) ? flat(line).replace(PHONE_TEXT, '(전화번호 뺌)') : line))
    .join('\n');
export const oneLine = (text) => maskPhone(String(text).replace(/\p{Cf}/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').trim());
export const hasHidden = (text) => /[\p{Cc}\p{Cf}]/u.test(text);
