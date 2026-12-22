import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

let template;
async function tileTemplate() {
  const response = await fetch('https://tiles.openfreemap.org/planet', {
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Tile metadata unavailable');
  const url = (await response.json()).tiles[0];
  if (!url.startsWith('https://tiles.openfreemap.org/')) throw new Error('Unexpected tile host');
  return url;
}

function style(layer, feature, zoom) {
  const kind = feature.properties.class;
  if (layer === 'transportation') {
    if (feature.type !== 2 || ['rail', 'transit', 'aerialway', 'ferry'].includes(kind)) return;
    if (['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(kind)) return 'main';
    if (zoom >= 13 || kind === 'minor') return 'road';
  }
  if (feature.type !== 3) return;
  if (layer === 'water') return 'water';
  if (layer === 'building' && zoom >= 14) return 'building';
  if (layer === 'park' || ['wood', 'grass', 'forest', 'park', 'garden'].includes(kind)) return 'green';
}

// 도시철도역(subway)과 기차역(station)은 자료에서 뒤섞여 있어 함께 쓴다.
// 관광용 해변열차 정류장은 tram_stop 이라 빠지는데, 이 한 곳만 station 으로도 들어 있다.
const TOURIST_STOPS = new Set(['다릿돌전망대']);

// 타일은 가장자리 바깥의 역도 담고 있다. 자기 칸의 역만 써야 이웃 타일과 겹치지 않는다.
function readStations(layer) {
  const stations = [];
  for (let i = 0; i < (layer?.length || 0); i++) {
    const feature = layer.feature(i);
    const { class: kind, subclass, name } = feature.properties;
    if (kind !== 'railway' || !['subway', 'station'].includes(subclass)) continue;
    if (!name || TOURIST_STOPS.has(name)) continue;
    const [[{ x, y }]] = feature.loadGeometry();
    if (x < 0 || y < 0 || x >= feature.extent || y >= feature.extent) continue;
    stations.push({ name: name.replace(/역$/, '') + '역', x: x / feature.extent, y: y / feature.extent });
  }
  return stations;
}

// 도로를 그리고, 이 타일에 있는 역을 돌려준다. 역의 좌표는 타일 안의 비율이다.
export async function drawStreetTile(node, zoom, x, y, signal) {
  template ??= tileTemplate().catch((error) => {
    template = null;
    throw error;
  });
  const url = (await template).replace('{z}', zoom).replace('{x}', x).replace('{y}', y);
  signal.throwIfAborted();
  const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
  if (!res.ok) throw new Error('Street tile unavailable');
  const { layers } = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())));
  signal.throwIfAborted();
  const paths = { green: [], water: [], building: [], road: [], main: [] };
  for (const name of ['landcover', 'landuse', 'park', 'water', 'building', 'transportation']) {
    const layer = layers[name];
    if (!layer || (name === 'building' && zoom < 14)) continue;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      const key = style(name, f, zoom);
      if (!key) continue;
      const scale = 4096 / f.extent;
      for (const line of f.loadGeometry()) {
        paths[key].push(
          'M' +
            line.map((p) => Math.round(p.x * scale) + ' ' + Math.round(p.y * scale)).join(' ') +
            (f.type === 3 ? 'Z' : ''),
        );
      }
    }
  }
  for (const [key, parts] of Object.entries(paths)) {
    if (!parts.length) continue;
    const path = document.createElementNS(node.namespaceURI, 'path');
    path.setAttribute('class', 'street-' + key);
    path.setAttribute('d', parts.join(''));
    node.append(path);
  }
  node.classList.add('street-loaded');
  // 장소가 수천 곳이라 읽는 데 시간이 든다. 도로를 먼저 보여 주고 따로 읽는다.
  await new Promise((done) => setTimeout(done));
  return signal.aborted ? [] : readStations(layers.poi);
}
