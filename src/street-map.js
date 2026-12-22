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
}
