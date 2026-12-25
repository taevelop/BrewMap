import { getMapProvider } from './map-services.js';
import { mergeStations } from './station-labels.js';

// Use Web Mercator for combined and open-ended city/area views.
export function createTileMap(svg, cafes, bounds, onStations) {
  const provider = getMapProvider();
  const world = (lng, lat) => provider.project(lat, lng, 0);
  const points = cafes.map((c) => world(c.lng, c.lat));
  if (bounds) points.push(world(bounds[0], bounds[2]), world(bounds[1], bounds[3]));
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  const scale = Math.max((right - left) / 266, (bottom - top) / 196, 1 / 16384);
  const x0 = (left + right) / 2 - 160 * scale,
    y0 = (top + bottom) / 2 - 120 * scale;
  const ns = 'http://www.w3.org/2000/svg';
  const layer = document.createElementNS(ns, 'g');
  layer.setAttribute('pointer-events', 'none');
  layer.setAttribute('class', 'street-layer');
  const tiles = new Map();
  const metersPerUnit = ((40075016.7 * Math.cos((cafes[0].lat * Math.PI) / 180)) / 256) * scale;
  let stations = null;
  const status = document.getElementById('tile-status');
  function discardUnused(used) {
    for (const [key, tile] of tiles) {
      if (used.has(key)) continue;
      tile.controller.abort();
      tile.node.remove();
      tiles.delete(key);
      stations = null;
    }
    status.hidden = ![...tiles.values()].some((t) => t.failed);
  }
  function addTile(key, zoom, x, y, span) {
    const node = document.createElementNS(ns, 'svg');
    const controller = new AbortController();
    const tile = { node, controller };
    tiles.set(key, tile);
    const size = span / scale;
    for (const [attr, value] of Object.entries({
      x: (x * span - x0) / scale,
      y: (y * span - y0) / scale,
      width: size,
      height: size,
      viewBox: '0 0 4096 4096',
      overflow: 'hidden',
    }))
      node.setAttribute(attr, value);
    layer.append(node);
    import('./street-map.js')
      .then(({ drawStreetTile }) => drawStreetTile(node, zoom, x, y, controller.signal))
      .then((found) => {
        if (controller.signal.aborted || !found.length) return;
        tile.stations = found.map((s) => ({
          name: s.name,
          x: ((x + s.x) * span - x0) / scale,
          y: ((y + s.y) * span - y0) / scale,
        }));
        stations = null;
        onStations();
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        tile.failed = true;
        status.hidden = false;
      });
  }
  return {
    maxZoom: Math.max(1, 2 ** 18 * scale),
    locationZoom: 2 ** 15 * scale,
    project(lng, lat) {
      const p = world(lng, lat);
      return [(p.x - x0) / scale, (p.y - y0) / scale];
    },
    attach() {
      svg.insertBefore(layer, svg.querySelector('.dist-station-layer'));
    },
    stations() {
      stations ??= mergeStations([...tiles.values()].flatMap((t) => t.stations || []), metersPerUnit);
      return stations;
    },
    remove() {
      discardUnused(new Set());
      layer.remove();
    },
    // ink 는 지도를 크게 폈을 때 숫자 원을 줄인 비율이다. 큰 도로도 같은 만큼 가늘게 한다.
    draw(cam, areaSelected, ink = 1) {
      const level = Math.log2(cam.z / scale);
      const used = new Set();
      if (cam.z <= 1 || (level < 12 && !areaSelected)) {
        discardUnused(used);
        return false;
      }
      const zoom = Math.min(14, Math.round(level));
      const span = 256 / 2 ** zoom;
      // 타일은 14단계까지만 있어 더 확대하면 도로도 함께 커진다. 카페 숫자보다 굵어지지 않게 늦춘다.
      layer.style.setProperty('--road-scale', 2 ** (Math.min(0, zoom - level) / 2) / ink);
      // Include the extra area exposed by SVG's xMidYMid meet at wide or tall aspect ratios.
      const ratio = svg.clientWidth / (svg.clientHeight || 1) || 4 / 3;
      const dx = Math.max(0, cam.h * ratio - cam.w) / 2;
      const dy = Math.max(0, cam.w / ratio - cam.h) / 2;
      for (
        let x = Math.floor((x0 + (cam.x - dx) * scale) / span);
        x < Math.ceil((x0 + (cam.x + cam.w + dx) * scale) / span);
        x++
      ) {
        for (
          let y = Math.floor((y0 + (cam.y - dy) * scale) / span);
          y < Math.ceil((y0 + (cam.y + cam.h + dy) * scale) / span);
          y++
        ) {
          const key = [zoom, x, y].join('/');
          used.add(key);
          if (!tiles.has(key)) addTile(key, zoom, x, y, span);
        }
      }
      discardUnused(used);
      return true;
    },
  };
}

export function createDetailMap(root) {
  const provider = getMapProvider();
  const tiles = root.querySelector('.detail-tiles');
  const notice = root.querySelector('[role=status]');
  let cafe;
  let width = 0;
  function render() {
    if (!cafe || !root.clientWidth || root.clientWidth === width) return;
    width = root.clientWidth;
    root.classList.remove('unavailable');
    notice.hidden = true;
    provider.renderBaseLayer({
      container: tiles,
      viewport: { latitude: cafe.lat, longitude: cafe.lng, zoom: 16 },
      surfaceSize: { width, height: root.clientHeight },
    });
    for (const image of tiles.children) {
      image.addEventListener('error', () => {
        if (!tiles.contains(image)) return;
        root.classList.add('unavailable');
        notice.hidden = false;
      });
    }
  }
  new ResizeObserver(render).observe(root);
  return (selected) => {
    if (cafe?.id !== selected.id || !notice.hidden) width = 0;
    cafe = selected;
    root.querySelector('.detail-marker').alt = selected.name + ' 위치';
    render();
  };
}
