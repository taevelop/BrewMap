// 카페 목록의 한 줄. 서버가 미리 넣는 첫 목록(app/page.jsx)과 화면의 목록(explore.js)이 함께 쓴다.
export const TAGS = [
  ['filter_coffee', '필터커피'],
  ['cold_brew', '콜드브루'],
  ['decaf', '디카페인'],
  ['decaf_bean', '디카페인 원두'],
  ['single_origin', '싱글오리진'],
  ['house_blend', '하우스블렌드'],
  ['flat_white', '플랫화이트'],
  ['roastery', '로스터리'],
  ['bean_sales', '원두판매'],
  ['dripbag_sales', '드립백'],
  ['specialty_coffee', '스페셜티'],
  ['espresso_machine', '에스프레소'],
];

// 카페에는 마시는 메뉴부터 적는다. 자리가 모자라면 뒤쪽이 「…」로 잘린다.
const MENU_ORDER = [
  'filter_coffee',
  'decaf',
  'cold_brew',
  'flat_white',
  'single_origin',
  'roastery',
  'specialty_coffee',
  'bean_sales',
  'decaf_bean',
  'dripbag_sales',
  'house_blend',
  'espresso_machine',
];
export const menuOf = (c) =>
  MENU_ORDER.filter((tag) => c.capabilities.includes(tag)).concat(c.capabilities.filter((tag) => !MENU_ORDER.includes(tag)));
// 에스프레소는 거의 모든 카페에 있어 고르는 데 도움이 되지 않는다. 다른 메뉴가 없거나 조건으로 골랐을 때만 적는다.
export function shortMenuOf(c, chosen = new Set()) {
  const menu = menuOf(c);
  return menu.length > 1 ? menu.filter((tag) => tag !== 'espresso_machine' || chosen.has(tag)) : menu;
}

// 괄호 속 영문 이름은 상세에만 적는다. 「(F1963)」 같은 장소와 한글이 든 괄호는 남긴다.
export const shortName = (name) =>
  name.replace(/\s*\(([^()]*)\)/g, (all, inside) => (/[A-Za-z]{2}/.test(inside) && !/[가-힣]/.test(inside) ? '' : all));
// 새 주소와 같은 곳을 가리키는 괄호 속 동과 옛 번지를 뺀다. 함께 적힌 건물이나 층은 남긴다.
const OLD_LOT = /^[가-힣]+(동|동?\d가)( 산?\d+(-\d+)?)?$/;
export const plainAddress = (address) =>
  address
    .replace(/^부산광역시/, '부산')
    .replace(/^서울특별시/, '서울')
    .replace(/\s*\(((?:[^()]|\([^()]*\))*)\)/g, (all, inside) => {
      const parts = inside.split(', ');
      const rest = parts.filter((part) => !OLD_LOT.test(part));
      return rest.length === parts.length ? all : rest.length ? ' (' + rest.join(', ') + ')' : '';
    });
// 목록에는 길 이름과 번호만 적는다. 길 이름을 찾지 못한 주소는 구 뒤를 그대로 적는다.
export function shortAddress(address) {
  const local = plainAddress(address).replace(/^\S+ \S+[구군] (\S+[읍면] )?/, '');
  return local.match(/^.*?[로길](?: 지하)? ?\d+(?:-\d+)?(?=[\s,(]|$)/)?.[0] ?? local;
}
// 짧은 주소에 빠진 건물 이름, 층, 호수.
export function addressRest(address) {
  const [full, short] = [plainAddress(address), shortAddress(address)];
  return full.slice(full.indexOf(short) + short.length).replace(/^[\s,]+/, '');
}

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (text) => String(text).replace(/[&<>"']/g, (char) => escapes[char]);
const glyph = (name) => `<svg class="glyph" aria-hidden="true"><use href="#glyph-${name}"></use></svg>`;

// tags 의 앞쪽 chosen 개는 사용자가 필터로 고른 메뉴다.
export const menuHtml = ({ tags, chosen = 0, confidence }) =>
  [
    ...(confidence === 'X' ? ['<b>메뉴 미확인</b>'] : []),
    ...tags.map((tag, i) => (i < chosen ? `<b>${esc(tag)}</b>` : esc(tag))),
  ].join(' · ');
// fullName, before, after 는 검색한 말이 짧은 줄에 보이지 않을 때만 온다. 그때는 줄을 바꿔서라도 끝까지 보인다.
export function cafeRowHtml(row) {
  const { id, name, area, address, tags, chosen, confidence, saved, visited, distance, memo, active, fit, memoOnly } = row;
  const { fullName = false, before = [], after = [] } = row;
  const wrap = (on) => (on ? ' is-full' : '');
  const marks =
    (saved ? `<span class="tag tag-saved">${glyph('bookmark')}저장</span>` : '') +
    (visited ? `<span class="tag tag-visit">${glyph('check')}방문</span>` : '') +
    (memoOnly ? `<span class="tag tag-memo">${glyph('pencil')}메모만 있음</span>` : '');
  return (
    `<button class="row${active ? ' is-active' : ''}" type="button" data-id="${esc(id)}"${active ? ' aria-current="true"' : ''}>` +
    `<span class="row-top"><span class="row-name${wrap(fullName)}">${esc(fullName ? name : shortName(name))}</span><span class="row-marks">${marks}</span></span>` +
    `<span class="row-meta"><span class="row-where${wrap(before.length || after.length)}">${esc(area + ' · ' + [...before, shortAddress(address), ...after].join(' '))}</span>` +
    (distance ? `<span class="row-dist">${esc(distance)}</span>` : '') +
    `</span><span class="row-tags">${menuHtml({ tags, chosen, confidence })}</span>` +
    (fit
      ? `<span class="row-fit"><span class="fit-has">맞는 조건 <b>${esc(fit.has.join(', '))}</b></span> <span class="fit-lack">빠진 조건 <b>${esc(fit.lack)}</b></span></span>`
      : '') +
    (memo
      ? `<span class="memo-preview">${glyph('pencil')}<span class="memo-preview-text">${esc(memo.replace(/\s+/g, ' '))}</span></span>`
      : '') +
    '</button>'
  );
}
