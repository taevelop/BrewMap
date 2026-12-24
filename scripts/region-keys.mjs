// 등록 도구들이 함께 쓰는 비교값과 전화번호 검사.

// 같은 계산을 SQL에서도 한다. 한쪽만 고치면 숨긴 카페와의 중복을 놓친다.
const ROAD = String.raw`(\S+[로길])\s*(\d+(?:-\d+)?)(?![\d번길-])`;
export const nameKey = (name) => name.toLowerCase().replace(/[^a-z0-9가-힣]/g, '') || name.toLowerCase();
export const roadKey = (address) => address.match(new RegExp(ROAD))?.slice(1, 3).join(' ') ?? address;
export const SQL_NAME_KEY = `coalesce(nullif(regexp_replace(lower(c.name), '[^a-z0-9가-힣]', '', 'g'), ''), lower(c.name))`;
export const SQL_ROAD_KEY = `coalesce(array_to_string(regexp_match(c.address, '${ROAD}'), ' '), c.address)`;

export const PHONE = /(?<!\d)(?:\+82[-\s.]?|0)\d{1,3}[-\s.)]\s?\d{3,4}[-\s.]\d{4}(?!\d)/;
// 붙여 쓴 번호와 1588 같은 대표 번호까지 본다. 주소(URL)의 숫자와 헷갈릴 수 있어 글자에만 쓴다.
const PHONE_TEXT = new RegExp(String.raw`${PHONE.source}|(?<!\d)0\d{8,10}(?!\d)|(?<!\d)1[568]\d\d[-\s.]\d{4}(?!\d)`, 'g');
export const maskPhone = (text) => String(text).replace(PHONE_TEXT, '(전화번호 뺌)');
export const hasPhone = (text) => maskPhone(text) !== String(text);
