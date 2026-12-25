// 지도에서 고른 카페의 이름표. 좌표와 크기는 모두 화면 px 이다.
const LINE = 17;
const PAD = { x: 12, y: 7 };
const TAIL = 7;

// 이름을 두 줄까지 나눈다. 띄어쓴 곳에서 먼저 나누고, 그래도 길면 글자에서 자른다. width 는 글자의 너비를 재는 함수다.
export function nameLines(name, width, max) {
  const fits = (text) => {
    let n = text.length;
    while (n > 1 && width(text.slice(0, n)) > max) n--;
    return n;
  };
  const n = fits(name);
  if (n === name.length) return [name];
  const space = name.lastIndexOf(' ', n);
  const cut = space > 0 ? space : n;
  const [first, rest] = [name.slice(0, cut).trim(), name.slice(cut).trim()];
  if (width(rest) <= max) return [first, rest];
  return [first, rest.slice(0, fits(rest + '…') - 1).trimEnd() + '…'];
}

export function nameSize(lines, width) {
  return { w: Math.ceil(Math.max(...lines.map(width))) + PAD.x * 2, h: lines.length * LINE + PAD.y * 2 };
}
export const lineY = (i) => PAD.y + LINE * (i + 0.5);

// 고른 점의 위, 아래, 오른쪽, 왼쪽에 놓아 보고 가장 덜 가리는 곳을 고른다. 비슷하면 위에 가깝게 둔다.
// 꼬리가 점을 가리켜야 하므로 이름표의 너비나 높이를 벗어나 밀지는 않는다.
// marks 는 이름표가 피할 다른 카페의 점과 숫자, last 는 바로 앞에 놓았던 자리다.
const SIDES = { top: 0, bottom: 120, right: 160, left: 160 };
// 바로 옆이 붐비면 꼬리를 이만큼 늘려 조금 떨어진 곳에 놓는다.
// 점 하나를 가운데까지 덮을 때의 값. 가장자리만 걸치면 그만큼 적게 친다.
const USUAL = { lifts: [0, 14, 28, 42], hidden: 600 };
// 추천한 카페는 다섯 곳뿐이라 하나만 가려도 빠진 것처럼 보인다. 꼬리를 더 늘려서라도 피한다.
export const PICKS = { lifts: [...USUAL.lifts, 56, 70], hidden: 1500 };
// 놓은 자리는 점을 눈에 띄게 더 드러낼 때만 옮긴다. 지도를 움직이는 동안(moving)에는 지도 밖이나 버튼에 걸릴 때만 옮긴다.
const STAY = 250;
const STAY_MOVING = 450;
const distance = (box, { x, y }) =>
  Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
export function placeName({ x, y, r }, { w, h }, { width, height, buttons }, marks, last, moving, { lifts, hidden } = USUAL) {
  const edge = 6;
  let best = null;
  // 이름표가 닿을 수 있는 곳의 점만 본다.
  const far = r + TAIL + lifts.at(-1);
  const near = marks.filter((m) => Math.abs(m.x - x) < w + far + m.r && Math.abs(m.y - y) < h + far + m.r);
  for (const lift of lifts)
    for (const [side, dislike] of Object.entries(SIDES)) {
      const upright = side === 'top' || side === 'bottom';
      const reach = Math.max(0, (upright ? w : h) / 2 - 16);
      const gap = r + TAIL + lift;
      const left = upright ? x - w / 2 : side === 'right' ? x + gap : x - gap - w;
      const top = !upright ? y - h / 2 : side === 'bottom' ? y + gap : y - gap - h;
      for (let step = 0; step < reach + 6; step += 6)
        for (const shift of step ? [-Math.min(step, reach), Math.min(step, reach)] : [0]) {
          const box = { left: left + (upright ? shift : 0), top: top + (upright ? 0 : shift) };
          box.right = box.left + w;
          box.bottom = box.top + h;
          const out =
            Math.max(0, edge - box.left) +
            Math.max(0, box.right - width + edge) +
            Math.max(0, edge - box.top) +
            Math.max(0, box.bottom - height + edge);
          const covered = buttons.reduce(
            (sum, b) =>
              sum +
              Math.max(0, Math.min(box.right, b.right) - Math.max(box.left, b.left)) *
                Math.max(0, Math.min(box.bottom, b.bottom) - Math.max(box.top, b.top)),
            0,
          );
          let cost = out * 100 + covered * 10 + Math.abs(shift) + dislike + lift * 3;
          const tail = upright
            ? { left: x, right: x, top: Math.min(y, box.bottom), bottom: Math.max(y, box.top) }
            : { top: y, bottom: y, left: Math.min(x, box.right), right: Math.max(x, box.left) };
          for (const m of near) cost += hidden * Math.max(0, 1 - Math.min(distance(box, m), distance(tail, m)) / m.r);
          if (last?.side === side && last.shift === shift && last.lift === lift) cost -= moving ? STAY_MOVING : STAY;
          if (!best || cost < best.cost) best = { ...box, side, shift, lift, cost };
        }
    }
  // 점이 지도 가장자리에 걸치면 어느 자리도 다 들어가지 않는다. 이름은 읽을 수 있게 지도 안쪽으로 옮긴다.
  const inside = (at, size, room) => Math.max(edge, Math.min(room - size - edge, at));
  const [left, top] = [inside(best.left, w, width), inside(best.top, h, height)];
  return { ...best, left, top, right: left + w, bottom: top + h };
}

// 점을 가리키는 꼬리와, 44px 로 넓힌 누르는 영역. 넓힌 자리는 점의 반대쪽으로만 늘려 점과 그 옆을 덮지 않는다.
export function nameShape({ left, top, side, lift }, { x, y }, { w, h }) {
  const along = (at, size) => Math.max(14, Math.min(size - 14, at));
  const [atX, atY] = [along(x - left, w), along(y - top, h)];
  const long = TAIL + lift;
  // 긴 꼬리는 가늘게 그려 사이에 있는 점을 덜 덮는다.
  const half = lift ? 4 : 6;
  const tail = {
    top: `M${atX - half} ${h - 0.5}h${half * 2}L${atX} ${h + long}Z`,
    bottom: `M${atX - half} 0.5h${half * 2}L${atX} ${-long}Z`,
    right: `M0.5 ${atY - half}v${half * 2}L${-long} ${atY}Z`,
    left: `M${w - 0.5} ${atY - half}v${half * 2}L${w + long} ${atY}Z`,
  }[side];
  const [dx, dy] = [Math.min(0, w - 44), Math.min(0, h - 44)];
  const hit = {
    x: { right: 0, left: dx }[side] ?? dx / 2,
    y: { bottom: 0, top: dy }[side] ?? dy / 2,
  };
  return { tail, hit };
}
