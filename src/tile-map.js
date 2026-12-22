import { getMapProvider } from './map-services.js';

// Use Web Mercator for combined and open-ended city/area views.
export function createTileMap(svg, cafes) {
  const provider = getMapProvider();
  const world = (lng, lat) => provider.project(lat, lng, 0);
  const points = cafes.map((c) => world(c.lng, c.lat));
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
  const credit = document.createElement('a');
  credit.className = 'credit';
  credit.href = provider.attribution.url;
  credit.textContent = provider.attribution.label;
  credit.target = '_blank';
  credit.rel = 'noopener';
  const tiles = new Map();
  const status = document.getElementById('tile-status');
  const failures = new Set();
  function updateStatus() {
    status.hidden = failures.size === 0;
  }
  return {
    maxZoom: Math.min(512, 2 ** 19 * scale),
    project(lng, lat) {
      const p = world(lng, lat);
      return [(p.x - x0) / scale, (p.y - y0) / scale];
    },
    attach() {
      svg.prepend(layer);
      svg.after(credit);
    },
    remove() {
      credit.remove();
      layer.remove();
      failures.clear();
      updateStatus();
    },
    draw(cam) {
      const zoom = Math.min(19, Math.max(1, Math.round(Math.log2(cam.z / scale))));
      const span = 256 / 2 ** zoom;
      const used = new Set();
      for (
        let x = Math.floor((x0 + cam.x * scale) / span);
        x < Math.ceil((x0 + (cam.x + cam.w) * scale) / span);
        x++
      ) {
        for (
          let y = Math.floor((y0 + cam.y * scale) / span);
          y < Math.ceil((y0 + (cam.y + cam.h) * scale) / span);
          y++
        ) {
          const key = [zoom, x, y].join('/');
          used.add(key);
          if (tiles.has(key)) continue;
          const image = document.createElementNS(ns, 'image');
          image.addEventListener('error', () => {
            if (tiles.get(key) !== image || !layer.isConnected) return;
            image.remove();
            failures.add(key);
            updateStatus();
          });
          const size = span / scale;
          for (const [attr, v] of Object.entries({
            x: (x * span - x0) / scale,
            y: (y * span - y0) / scale,
            width: size,
            height: size,
            href: provider.createTileElement({ zoom, x, y }).src,
          }))
            image.setAttribute(attr, v);
          tiles.set(key, image);
          layer.append(image);
        }
      }
      for (const [key, node] of tiles)
        if (!used.has(key)) {
          node.remove();
          tiles.delete(key);
          failures.delete(key);
          updateStatus();
        }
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
