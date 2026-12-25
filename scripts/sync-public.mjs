import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = join(repoRoot, 'public');

const fileCopies = [
  ['favicon.ico', 'favicon.ico'],
  ['favicon.svg', 'favicon.svg'],
  ['favicon-16x16.png', 'favicon-16x16.png'],
  ['favicon-32x32.png', 'favicon-32x32.png'],
  ['apple-touch-icon.png', 'apple-touch-icon.png'],
  ['android-chrome-192x192.png', 'android-chrome-192x192.png'],
  ['android-chrome-512x512.png', 'android-chrome-512x512.png'],
  ['android-chrome-maskable-512x512.png', 'android-chrome-maskable-512x512.png'],
  ['manifest.webmanifest', 'manifest.webmanifest'],
  ['assets/share/site-20261225.png', 'share/site-20261225.png'],
  // 이미 공유된 카드가 쓰는 예전 그림 주소도 계속 열려야 한다.
  ['assets/share/site-20261224.png', 'share/site-20261224.png'],
  ['assets/share/opengraph-image.png', 'opengraph-image.png'],
  ['data/public-cafes.json', 'data/public-cafes.json'],
  ['data/seed-cafes.csv', 'data/seed-cafes.csv'],
  ['assets/brewmap-brand-icon.svg', 'assets/brewmap-brand-icon.svg'],
  ['assets/brewmap-detail-pin.svg', 'assets/brewmap-detail-pin.svg'],
  ['assets/brewmap-cafe-marker.svg', 'assets/brewmap-cafe-marker.svg'],
  ['assets/brewmap-cafe-marker-selected.svg', 'assets/brewmap-cafe-marker-selected.svg'],
  ['assets/curation/jeonpo-local-espresso.webp', 'assets/curation/jeonpo-local-espresso.webp'],
  ['assets/curation/haeundae-seaside-cafe.webp', 'assets/curation/haeundae-seaside-cafe.webp'],
  ['assets/curation/handdrip-detail-tools.webp', 'assets/curation/handdrip-detail-tools.webp'],
  // 운영 DB 에 저장된 예전 PNG 주소도 계속 열려야 한다.
  ['assets/curation/jeonpo-local-espresso.png', 'assets/curation/jeonpo-local-espresso.png'],
  ['assets/curation/haeundae-seaside-cafe.png', 'assets/curation/haeundae-seaside-cafe.png'],
  ['assets/curation/handdrip-detail-tools.png', 'assets/curation/handdrip-detail-tools.png'],
];

async function copyFileToPublic([source, target]) {
  const targetPath = join(publicRoot, target);
  await mkdir(dirname(targetPath), { recursive: true });
  await cp(join(repoRoot, source), targetPath);
}

function buildId() {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 12);
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().slice(0, 12);
  } catch {
    // 커밋을 알 수 없으면 예전 저장소가 남지 않도록 매번 새 이름을 쓴다.
    return `local-${Date.now()}`;
  }
}

async function writeServiceWorker() {
  const source = await readFile(join(repoRoot, 'service-worker.js'), 'utf8');
  const output = source.replace("'brewmap-pwa-__BUILD_ID__'", `'brewmap-pwa-${buildId()}'`);
  if (output === source) throw new Error('service-worker.js 에서 __BUILD_ID__ 를 찾지 못했습니다.');
  await writeFile(join(publicRoot, 'service-worker.js'), output);
}

await rm(publicRoot, { recursive: true, force: true });
await mkdir(publicRoot, { recursive: true });
await Promise.all([...fileCopies.map(copyFileToPublic), writeServiceWorker()]);

console.log('Synced BrewMap public assets for Next.js.');
