// 동네 지도의 역. 카페와 지도 버튼에 가리지 않는 역만 보여 준다.
const SAME_STATION_METERS = 500;

// 노선마다 따로 들어 있는 같은 역을 하나로 합친다. 이름이 같아도 멀면 다른 역이다(신촌역, 동래역).
export function mergeStations(points, metersPerUnit) {
  const groups = [];
  for (const point of points) {
    const near = groups.filter(
      (g) =>
        g.name === point.name &&
        g.points.some((p) => Math.hypot(p.x - point.x, p.y - point.y) * metersPerUnit <= SAME_STATION_METERS),
    );
    const group = { name: point.name, points: [point, ...near.flatMap((g) => g.points)] };
    for (const g of near) groups.splice(groups.indexOf(g), 1);
    groups.push(group);
  }
  return groups
    .map(({ name, points: all }) => ({
      name,
      lines: all.length,
      x: all.reduce((sum, p) => sum + p.x, 0) / all.length,
      y: all.reduce((sum, p) => sum + p.y, 0) / all.length,
    }))
    .sort((a, b) => b.lines - a.lines || a.name.localeCompare(b.name, 'ko') || a.x - b.x);
}

const boxAt = (x, y, w, h) => ({ left: x - w, right: x + w, top: y - h, bottom: y + h });
const hits = (box, o) =>
  o.r === undefined
    ? box.left < o.right && box.right > o.left && box.top < o.bottom && box.bottom > o.top
    : Math.hypot(
        o.x - Math.max(box.left, Math.min(o.x, box.right)),
        o.y - Math.max(box.top, Math.min(o.y, box.bottom)),
      ) < o.r;

// 카페(원)와 지도 버튼(사각형)을 피해 이름을 놓는다. 좌표는 지도 왼쪽 위에서 잰 px 이다.
// 버튼 뒤에 있거나 둘레가 모두 막힌 역은 돌려주지 않는다. 앞에 놓은 이름을 뒤의 이름이 피한다.
// gap 을 준 것(카페 이름)은 그 반지름의 원 바로 바깥에 놓는다.
export function placeStations(stations, obstacles, { width, height, size }) {
  const taken = [...obstacles];
  const placed = [];
  const dot = 4.5;
  for (const station of stations) {
    const { name, x, y } = station;
    if (x < dot || y < dot || x > width - dot || y > height - dot) continue;
    const mark = boxAt(x, y, dot, dot);
    if (taken.some((o) => o.r === undefined && hits(mark, o))) continue;
    const w = (name.length * size) / 2 + 2;
    const h = size * 0.62 + 1;
    // 역 점이 카페 숫자에 가리면 이름을 숫자 바로 바깥에 놓는다.
    const spot = (station.gap ? [station.gap] : [dot, 13])
      .flatMap((gap) => [
        [0, gap + 2 + h],
        [0, -gap - 2 - h],
        [gap + 3 + w, 0],
        [-gap - 3 - w, 0],
        [w, gap + h],
        [-w, gap + h],
        [w, -gap - h],
        [-w, -gap - h],
      ])
      .find(([dx, dy]) => {
        const box = boxAt(x + dx, y + dy, w, h);
        const inside = box.left >= 2 && box.top >= 2 && box.right <= width - 2 && box.bottom <= height - 2;
        return inside && !taken.some((o) => hits(box, o));
      });
    if (!spot) continue;
    const [dx, dy] = spot;
    taken.push(mark, boxAt(x + dx, y + dy, w, h));
    placed.push({ ...station, dx, dy });
  }
  return placed;
}
