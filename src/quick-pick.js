// 「질문 3개로 찾기」에서 보여 줄 카페를 정한다. 화면을 다루지 않아 답 조합을 모두 검사할 수 있다.
export const COFFEES = ['filter_coffee', 'cold_brew', 'decaf', 'flat_white'];
export const EXTRAS = ['single_origin', 'specialty_coffee', 'roastery', 'bean_sales'];
const SIZE = 5;

// 같은 글자면 늘 같은 수. FNV-1a 뒤에 한 번 더 섞어, 비슷한 카페 ID 도 고르게 흩어지게 한다.
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

// 목록 순서대로 고르면 앞쪽 카페만 늘 나온다. 답과 카페 ID 로 자리를 정하면 같은 답은 같은 결과가 되고,
// 답이 바뀌면 다른 카페가 나온다. 카페가 새로 들어와도 그 카페가 5곳에 들 때만 한 곳이 바뀐다.
function shuffled(cafes, seed) {
  const at = new Map(cafes.map((c) => [c.id, hash(seed + '|' + c.id)]));
  return [...cafes].sort((a, b) => at.get(a.id) - at.get(b.id) || (a.id < b.id ? -1 : 1));
}

const nearestFirst = (cafes, far) => [...cafes].sort((a, b) => far(a) - far(b) || (a.id < b.id ? -1 : 1));

function nearestTo(cafes, spot) {
  const mean = (key) => spot.reduce((sum, c) => sum + c[key], 0) / spot.length;
  const [lat, lng] = [mean('lat'), mean('lng')];
  const squeeze = Math.cos((lat * Math.PI) / 180);
  return nearestFirst(cafes, (c) => Math.hypot(c.lat - lat, (c.lng - lng) * squeeze));
}

// total 은 모두 맞는 카페 수. 0 이면 picks 는 조건이 하나만 빠진 카페이고, 무엇이 빠졌는지 lacks 에 담는다('area' 는 동네).
// far 는 현재 위치에서 카페까지의 거리. 「가까운 순」을 켰을 때만 받고, 그때는 가까운 곳부터 고른다.
// 모두 맞는 곳이 없으면 거리보다 고른 동네가 먼저다.
export function pickCafes(cafes, { city, area, tags }, far = null) {
  const wanted = [...tags].sort();
  const seed = [area === 'all' ? city : area, ...wanted].join('|');
  const missing = (c) => wanted.filter((t) => !c.capabilities.includes(t));
  const inCity = cafes.filter((c) => c.city === city);
  const inArea = inCity.filter((c) => area === 'all' || c.area === area);
  const exact = inArea.filter((c) => !missing(c).length);
  if (exact.length) {
    const order = far ? nearestFirst(exact, far) : shuffled(exact, seed);
    return { picks: order.slice(0, SIZE), total: exact.length, lacks: new Map() };
  }

  // 마시려는 커피가 있는 곳을 먼저 두고, 모자라면 가까운 다른 동네에서 채운다.
  const close = wanted.length > 1 ? shuffled(inArea, seed).filter((c) => missing(c).length === 1) : [];
  const lacksCoffee = (c) => Number(COFFEES.includes(missing(c)[0]));
  close.sort((a, b) => lacksCoffee(a) - lacksCoffee(b));
  const elsewhere = inArea.length
    ? nearestTo(inCity.filter((c) => !inArea.includes(c) && !missing(c).length), inArea)
    : [];
  const order = (list) => (far ? nearestFirst(list, far) : list);
  const picks = [...order(close), ...order(elsewhere)].slice(0, SIZE);
  return { picks, total: 0, lacks: new Map(picks.map((c) => [c.id, missing(c)[0] || 'area'])) };
}
