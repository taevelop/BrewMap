// 카페 목록의 한 줄. 서버가 미리 넣는 첫 목록(app/page.jsx)과 화면의 목록(explore.js)이 함께 쓴다.
export const TAGS = [
  ['filter_coffee', '필터커피'],
  ['cold_brew', '콜드브루'],
  ['decaf', '디카페인'],
  ['decaf_bean', '디카페인 원두'],
  ['single_origin', '싱글오리진'],
  ['flat_white', '플랫화이트'],
  ['roastery', '로스터리'],
  ['bean_sales', '원두판매'],
  ['dripbag_sales', '드립백'],
  ['house_blend', '하우스블렌드'],
  ['specialty_coffee', '스페셜티'],
  ['espresso_machine', '에스프레소'],
];
const tagOrder = new Map(TAGS.map(([code], i) => [code, i]));

// 드문 메뉴부터 보여 준다.
export function tagSorter(cafes) {
  const freq = new Map();
  for (const c of cafes) for (const t of c.capabilities || []) freq.set(t, (freq.get(t) || 0) + 1);
  return (c) =>
    [...(c.capabilities || [])].sort(
      (a, b) =>
        (freq.get(a) || 0) - (freq.get(b) || 0) || (tagOrder.get(a) ?? 99) - (tagOrder.get(b) ?? 99),
    );
}

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (text) => String(text).replace(/[&<>"']/g, (char) => escapes[char]);
const glyph = (name) => `<svg class="glyph" aria-hidden="true"><use href="#glyph-${name}"></use></svg>`;

// tags 의 앞쪽 chosen 개는 사용자가 필터로 고른 메뉴다. 「+4」에 가리지 않게 모두 보여 준다.
export function cafeRowHtml({ id, name, area, address, tags, chosen = 0, confidence, verifiedAt, saved, visited, distance, memo, active, fit }) {
  const marks =
    (saved ? `<span class="tag tag-saved">${glyph('bookmark')}저장</span>` : '') +
    (visited ? `<span class="tag tag-visit">${glyph('check')}방문</span>` : '');
  const shown = Math.max(4, chosen);
  const more = tags.length > shown ? ` <span class="row-more">+${tags.length - shown}</span>` : '';
  const menu = tags.length
    ? tags.slice(0, shown).map((tag, i) => (i < chosen ? `<b>${esc(tag)}</b>` : esc(tag))).join(' · ') + more
    : '<span class="row-more">메뉴 미확인</span>';
  const pill =
    confidence === 'X'
      ? '<span class="grade-pill grade-x" aria-label="메뉴 확인 대기">메뉴 미확인</span>'
      : '<span class="grade-pill grade-ok" aria-label="메뉴 확인됨">메뉴 확인</span>';
  return (
    `<button class="row${active ? ' is-active' : ''}" type="button" data-id="${esc(id)}"${active ? ' aria-current="true"' : ''}>` +
    `<span class="row-top"><span class="row-name">${esc(name)}</span><span class="row-marks">${marks}</span></span>` +
    `<span class="row-meta"><span class="row-where">${esc(area + ' · ' + address)}</span>` +
    (distance ? `<span class="row-dist">${esc(distance)}</span>` : '') +
    `</span><span class="row-tags">${menu}</span>` +
    (fit
      ? `<span class="row-fit"><span class="fit-has">맞는 조건 <b>${esc(fit.has.join(', '))}</b></span> <span class="fit-lack">빠진 조건 <b>${esc(fit.lack)}</b></span></span>`
      : '') +
    `<span class="row-foot">${pill}<span class="row-date">${verifiedAt ? '자료 정리 ' + esc(verifiedAt) : '검증 전'}</span></span>` +
    (memo
      ? `<span class="memo-preview">${glyph('pencil')}<span class="memo-preview-text">${esc(memo.replace(/\s+/g, ' '))}</span></span>`
      : '') +
    '</button>'
  );
}
