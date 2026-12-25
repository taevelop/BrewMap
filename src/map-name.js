// 지도에서 고른 카페의 이름표. 좌표와 크기는 모두 화면 px 이다.
const LINE = 17;
const PAD = { x: 12, y: 7 };
export const TAIL = 7;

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

// 점 바로 위에 놓는다. 위가 지도 밖이거나 버튼에 가리면 옆으로 밀고, 그래도 안 되면 점 아래에 놓는다.
// 꼬리가 점을 가리켜야 하므로 이름표의 너비를 벗어나 밀지는 않는다.
export function placeName({ x, y, r }, { w, h }, { width, height, buttons }) {
  const edge = 6;
  const reach = Math.max(0, w / 2 - 16);
  let best = null;
  for (const above of [true, false]) {
    const top = above ? y - r - TAIL - h : y + r + TAIL;
    for (let shift = 0; shift <= reach + 6; shift += 6)
      for (const dx of shift ? [-Math.min(shift, reach), Math.min(shift, reach)] : [0]) {
        const left = x - w / 2 + dx;
        const box = { left, right: left + w, top, bottom: top + h };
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
        const cost = out * 100 + covered * 10 + Math.abs(dx) + (above ? 0 : 200);
        if (!best || cost < best.cost) best = { ...box, above, cost };
      }
  }
  // 점이 지도 가장자리에 걸치면 어느 자리도 다 들어가지 않는다. 이름은 읽을 수 있게 지도 안쪽으로 옮긴다.
  const inside = (at, size, room) => Math.max(edge, Math.min(room - size - edge, at));
  const [left, top] = [inside(best.left, w, width), inside(best.top, h, height)];
  return { left, top, right: left + w, bottom: top + h, above: best.above };
}
