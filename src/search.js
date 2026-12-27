// 검색어로 카페를 찾는다. 화면을 다루지 않아 많은 검색어를 한꺼번에 검사할 수 있다.
import { shortAddress, shortName, TAGS } from './cafe-row.js';

const TAG_SYNONYM = {
  espresso_machine: '에스프레소 아메리카노 라떼 카페라떼 카푸치노 espresso americano latte',
  filter_coffee: '핸드드립 드립 필터 브루잉 푸어오버 filter drip handdrip pour over brewing',
  cold_brew: '콜드브루 더치 더치커피 cold brew dutch',
  decaf: '디카페인 디카프 카페인프리 decaf decaffeinated',
  decaf_bean: '디카페인원두 디카페인 원두 decaf bean',
  single_origin: '싱글오리진 싱글 단종 single origin',
  house_blend: '하우스블렌드 블렌드 블렌딩 house blend',
  roastery: '로스터리 로스팅 자가배전 roastery roasting',
  bean_sales: '원두 원두판매 홀빈 bean beans',
  dripbag_sales: '드립백 드립백판매 dripbag drip bag',
  flat_white: '플랫화이트 flat white',
  specialty_coffee: '스페셜티 specialty',
};
// 이름을 달리 적어 찾는 카페. 검색에만 쓰고 화면에는 나오지 않는다.
const CAFE_ALIAS = {
  'myeongdong-coffee-hanyakbang': '까페한약방', // 커피한약방
};
// 사람들이 평소 부르는 동네와 역의 이름. 글자로 찾은 카페에 이 지역의 카페를 모두 더한다.
// 「역」이나 「동」을 붙인 말은 따로 적지 않는다. 「부산역」만은 「부산」이 되면 도시 전체라 그대로 적는다.
export const AREA_ALIAS = new Map(
  Object.entries({
    자갈치: ['부산/남포·광복'],
    남포: ['부산/남포·광복', '부산/중앙동'],
    온천장: ['부산/부산대·금정'],
    부산대: ['부산/부산대·금정'],
    장전: ['부산/부산대·금정'],
    센텀: ['부산/센텀시티'],
    초량: ['부산/동구'],
    부산역: ['부산/동구'],
    을지로4가: ['서울/을지로', '서울/광희동', '서울/필동'],
    신용산: ['서울/용산'],
    한강진: ['서울/한남동'],
    영등포구청: ['서울/당산'],
    경복궁: ['서울/서촌'],
    숙대입구: ['서울/남영·서울역'],
    삼성중앙: ['서울/삼성'],
    한티: ['서울/선릉·대치'],
    효창공원앞: ['서울/효창'],
    문래창작촌: ['서울/문래'],
    성수동: ['서울/성수2가', '서울/연무장길', '서울/뚝섬', '서울/서울숲'],
    안국: ['서울/북촌', '서울/삼청', '서울/인사·안국'],
    북촌: ['서울/북촌', '서울/삼청'],
    삼청동: ['서울/북촌', '서울/삼청'],
    인사동: ['서울/인사·안국'],
    종로: ['서울/인사·안국'],
    충무로: ['서울/필동'],
    동대문: ['서울/광희동'],
    신사: ['서울/가로수길'],
    도산공원: ['서울/압구정'],
    용리단길: ['서울/용산'],
    홍대: ['서울/홍대입구', '서울/연남동', '서울/상수'],
    홍대입구: ['서울/홍대입구', '서울/연남동', '서울/상수'],
    서교: ['서울/홍대입구', '서울/연남동', '서울/상수'],
  }),
);

const suffix = /(에서|근처)+$/;
const wordsOf = (text) => text.split(/\s+/).filter(Boolean);

// memoOf 는 카페에 남긴 메모를 준다. 메모는 바뀌므로 찾을 때마다 읽는다.
export function createSearch({ cafes, districtNames, tagLabel, memoOf = () => '' }) {
  const labels = new Map(TAGS);
  const labelOf = (tag) => labels.get(tag) || tagLabel(tag);
  const texts = new Map(
    cafes.map((c) => {
      const tags = c.capabilities.map((t) => labelOf(t) + ' ' + (TAG_SYNONYM[t] || ''));
      return [c.id, [c.city, c.name, CAFE_ALIAS[c.id], c.address, c.areaName, c.area, ...tags].join(' ').toLowerCase()];
    }),
  );
  // 구 이름은 낱말 전체로 찾는다. 「서구」가 「강서구」와 맞으면 안 된다.
  const hasText = (c, text) =>
    (districtNames.has(text) ? wordsOf(texts.get(c.id)).includes(text) : texts.get(c.id).includes(text)) ||
    Boolean(memoOf(c.id)?.toLowerCase().includes(text));

  const partsOf = (areaName) => areaName.split('·');
  // 등록된 동네와 구의 이름. 「성수2가」는 「성수」, 「강남구」는 「강남」으로도 부른다.
  const placeNames = new Set(
    [...cafes.map((c) => c.areaName), ...districtNames]
      .flatMap(partsOf)
      .flatMap((name) => [name, name.replace(/(\d*가|[동구군])$/, '')])
      .filter((name) => name.length > 1),
  );
  // 주소에 동을 적은 카페는 일부뿐이다. 「역삼동」을 글자로만 찾으면 「역삼」의 카페가 거의 다 빠지므로 그 지역을 더한다.
  const dongs = new Map();
  for (const { area, areaName } of cafes)
    for (const part of partsOf(areaName)) {
      const dong = part.replace(/(\d*가|[동구군리])$/, '') + '동';
      if (dong.length > 2) dongs.set(dong, (dongs.get(dong) || new Set()).add(area));
    }
  function areasOf(word) {
    const place = word.replace(suffix, '');
    const names = [place, place.replace(/역$/, ''), place.replace(/동$/, '')];
    return new Set([...names.flatMap((name) => AREA_ALIAS.get(name) || []), ...(dongs.get(place) || [])]);
  }

  // 「성수역」의 「성수」처럼 등록된 곳의 역이면 그곳 전체를 찾는다. 주소에 「성수역」이 든 카페도 여기에 든다.
  const placeOfStation = (word) => (word.endsWith('역') && placeNames.has(word.slice(0, -1)) ? word.slice(0, -1) : word);
  const cityNames = new Set(cafes.map((c) => c.city));
  // 「해운대에서」, 「성수역」처럼 장소 이름에 붙여 쓴 말을 뗀다. 「명동」이 「명」이 되지 않게 두 글자는 남긴다.
  // 「서울역」은 「서울」이 되면 도시 전체가 나오므로 「역」을 남긴다.
  const plainWord = (word) => {
    const place = word.replace(/^(에서|근처)+$/, '').replace(/^(..+?)(에서|근처)+$/, '$1');
    const short = place.replace(/^(..+)[역동]$/, '$1');
    return cityNames.has(short) ? place : short;
  };

  const passWord = (c, { text, areas }) => hasText(c, text) || areas.has(c.area);
  const passAll = (c, words) => words.every((word) => passWord(c, word));
  // 등록된 곳의 역 이름은 늘 그곳으로 찾는다. 그 밖에는 글자로 찾은 카페가 하나도 없을 때만 붙여 쓴 말을 떼고 찾는다.
  // 지역은 무엇으로 찾을지 정한 뒤에 더한다. 그래야 글자로 찾던 카페가 빠지지 않는다.
  function read(query) {
    const as = (change) =>
      wordsOf(query)
        .map((word) => ({ shown: change(word), areas: areasOf(word) }))
        .filter(({ shown }) => shown)
        .map((word) => ({ ...word, text: word.shown.toLowerCase() }));
    const typed = as(placeOfStation);
    const tries = [typed, as(plainWord)].filter((words) => words.length);
    return (
      tries.find((words) => cafes.some((c) => words.every(({ text }) => hasText(c, text)))) ||
      tries.find((words) => cafes.some((c) => passAll(c, words))) ||
      as((word) => word)
    );
  }
  let last = null;
  let words = [];
  function wordsFor(query) {
    if (query !== last) [last, words] = [query, read(query)];
    return words;
  }

  // 낱말이 맞은 메뉴와, 메뉴 이름에 그 낱말이 없을 때 함께 적을 다른 이름.
  function tagsFor(c, text) {
    const found = c.capabilities.flatMap((tag) => {
      if (labelOf(tag).toLowerCase().includes(text)) return [{ tag, exact: true }];
      const names = wordsOf(TAG_SYNONYM[tag] || '');
      const other = names.find((name) => name === text) || names.find((name) => name.includes(text));
      return other ? [{ tag, other, exact: other === text }] : [];
    });
    return found.some(({ exact }) => exact) ? found.filter(({ exact }) => exact) : found;
  }

  return {
    // 실제로 찾은 말. 걸린 조건에 보여 준다.
    used: (query) => wordsFor(query).map(({ shown }) => shown).join(' '),
    passes: (c, query) => passAll(c, wordsFor(query)),
    // 찾은 말이 이름, 주소, 지역 이름에 직접 든 카페를 먼저, 별명으로 더한 카페를 그 뒤에 둔다. 각각의 안에서는 받은 순서 그대로다.
    directFirst(list, query) {
      const direct = (c) => wordsFor(query).every(({ text }) => hasText(c, text));
      return [...list.filter(direct), ...list.filter((c) => !direct(c))];
    },
    // 찾은 말이 목록의 짧은 줄에 보이지 않을 때, 그 말이 보이도록 줄에 더 적을 것.
    reasons(c, query) {
      const short = shortAddress(c.address);
      const seen = [c.city, shortName(c.name), c.areaName, short].join(' ').toLowerCase();
      const reasons = { fullName: false, tags: new Map(), before: [], after: [] };
      for (const { text, areas } of wordsFor(query)) {
        // 목록에는 카페뿐이라 「카페」와 「커피」는 까닭을 적지 않는다.
        if (seen.includes(text) || areas.has(c.area) || ['카페', '커피'].includes(text)) continue;
        if (c.name.toLowerCase().includes(text)) {
          reasons.fullName = true;
          continue;
        }
        const tags = tagsFor(c, text);
        for (const { tag, other } of tags) reasons.tags.set(tag, [...(reasons.tags.get(tag) || []), ...(other ? [other] : [])]);
        if (tags.length) continue;
        const part = c.address.split(/[\s(),]+/).find((p) => p.toLowerCase().includes(text));
        if (!part) continue;
        const side = c.address.indexOf(part) < c.address.indexOf(short) ? reasons.before : reasons.after;
        if (!side.includes(part)) side.push(part);
      }
      return reasons;
    },
  };
}
