import { access, readFile } from 'node:fs/promises';

const requiredFiles = [
  'app/layout.jsx',
  'app/page.jsx',
  'app/admin/page.jsx',
  'app/retro/page.jsx',
  'app/components/BrewMapRuntime.jsx',
  'app/api/admin/session/route.js',
  'app/api/cafes/route.js',
  'app/api/content/route.js',
  'app/api/content/content-store.js',
  'app/api/admin/content/pages/route.js',
  'app/api/admin/content/pages/[id]/route.js',
  'app/api/admin/content/pages/[id]/blocks/route.js',
  'app/api/admin/content/pages/[id]/publish/route.js',
  'proxy.js',
  'next.config.mjs',
  'package.json',
  '.env.example',
  'scripts/sync-public.mjs',
  'scripts/build.mjs',
  'scripts/serve.mjs',
  'scripts/clean.mjs',
  'favicon.ico',
  'favicon.svg',
  'favicon-16x16.png',
  'favicon-32x32.png',
  'apple-touch-icon.png',
  'android-chrome-192x192.png',
  'android-chrome-512x512.png',
  'assets/brewmap-brand-icon.svg',
  'assets/brewmap-cafe-marker.svg',
  'assets/brewmap-cafe-marker-selected.svg',
  'manifest.webmanifest',
  'service-worker.js',
  'src/main.js',
  'src/map-services.js',
  'src/retro-desktop.css',
  'src/retro-desktop.js',
  'src/styles.css',
  'docs/mvp-plan.md',
  'docs/scope.md',
  'docs/taxonomy.md',
  'docs/csv-format.md',
  'docs/supabase-setup.md',
  'db/schema.sql',
  'supabase/migrations/20260625000000_initial_schema.sql',
  'supabase/migrations/20260706000000_content_management.sql',
  'supabase/seed.sql',
  'data/seed-cafes.csv',
  'scripts/check-seed-data.mjs',
  'scripts/generate-supabase-seed.mjs',
];

for (const file of requiredFiles) await access(file);

const packageJson = await readFile('package.json', 'utf8');
const generatedSupabaseSeed = await readFile('supabase/seed.sql', 'utf8');
const layout = await readFile('app/layout.jsx', 'utf8');
const explore = await readFile('src/explore.js', 'utf8');
const exploreCss = await readFile('src/explore.css', 'utf8');
const publicPage = await readFile('app/page.jsx', 'utf8');
const adminPage = await readFile('app/admin/page.jsx', 'utf8');
const retroPage = await readFile('app/retro/page.jsx', 'utf8');
const runtime = await readFile('app/components/BrewMapRuntime.jsx', 'utf8');
const adminSessionRoute = await readFile('app/api/admin/session/route.js', 'utf8');
const cafeApiRoute = await readFile('app/api/cafes/route.js', 'utf8');
const contentApiRoute = await readFile('app/api/content/route.js', 'utf8');
const contentStore = await readFile('app/api/content/content-store.js', 'utf8');
const adminContentPagesRoute = await readFile('app/api/admin/content/pages/route.js', 'utf8');
const adminContentPublishRoute = await readFile('app/api/admin/content/pages/[id]/publish/route.js', 'utf8');
const proxy = await readFile('proxy.js', 'utf8');
const nextConfig = await readFile('next.config.mjs', 'utf8');
const envExample = await readFile('.env.example', 'utf8');
const syncPublic = await readFile('scripts/sync-public.mjs', 'utf8');
const buildScript = await readFile('scripts/build.mjs', 'utf8');
const serveScript = await readFile('scripts/serve.mjs', 'utf8');
const cleanScript = await readFile('scripts/clean.mjs', 'utf8');
const js = await readFile('src/main.js', 'utf8');
const mapServices = await readFile('src/map-services.js', 'utf8');
const retroDesktopCss = await readFile('src/retro-desktop.css', 'utf8');
const retroDesktopJs = await readFile('src/retro-desktop.js', 'utf8');
const css = await readFile('src/styles.css', 'utf8');
const manifest = await readFile('manifest.webmanifest', 'utf8');
const serviceWorker = await readFile('service-worker.js', 'utf8');
const ci = await readFile('.github/workflows/ci.yml', 'utf8');
const scope = await readFile('docs/scope.md', 'utf8');
const csvFormat = await readFile('docs/csv-format.md', 'utf8');
const supabaseSetup = await readFile('docs/supabase-setup.md', 'utf8');
const schema = await readFile('db/schema.sql', 'utf8');
const supabaseMigration = await readFile('supabase/migrations/20260625000000_initial_schema.sql', 'utf8');
const contentMigration = await readFile('supabase/migrations/20260706000000_content_management.sql', 'utf8');
const seedCheck = await readFile('scripts/check-seed-data.mjs', 'utf8');
const seedBytes = await readFile('data/seed-cafes.csv');
const seed = seedBytes.toString('utf8');
const resultPagerStart = js.indexOf('function resultVisibleCount(');
const resultPagerEnd = js.indexOf('\nfunction renderCafeResults(', resultPagerStart);
const resultPagerSource = resultPagerStart >= 0 && resultPagerEnd > resultPagerStart
  ? js.slice(resultPagerStart, resultPagerEnd)
  : '';

const checks = [
  ['Package uses Next.js dev/build/start scripts', packageJson.includes('"dev": "next dev"') && packageJson.includes('"build": "next build"') && packageJson.includes('"start": "next start"')],
  ['Package syncs public assets before dev/build/start', ['"predev"', '"prebuild"', '"prestart"'].every((script) => packageJson.includes(script)) && packageJson.includes('scripts/sync-public.mjs')],
  ['Package declares Next and React dependencies', ['"next"', '"react"', '"react-dom"'].every((dependency) => packageJson.includes(dependency))],
  ['Package declares Supabase seed SQL generation script', packageJson.includes('"supabase:seed:sql"') && packageJson.includes('scripts/generate-supabase-seed.mjs')],
  ['Environment example declares Supabase and Admin variables', ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'BREWMAP_ADMIN_PASSWORD'].every((variable) => envExample.includes(variable))],
  ['Route-specific styles isolate explore and operations', publicPage.includes('src/explore.css') && adminPage.includes('src/styles.css') && retroPage.includes('src/retro-desktop.css') && exploreCss.includes('prefers-color-scheme')],
  ['Root layout defines Korean metadata and PWA assets', layout.includes('<html lang="ko">') && layout.includes('manifest:') && layout.includes('/manifest.webmanifest') && layout.includes('/favicon.ico') && layout.includes('/apple-touch-icon.png') && layout.includes("themeColor: '#F6F7F9'")],
  ['Public explore, map, account and report contracts', ['search', 'city-row','area-row','tag-row','list','dist-svg','d-visit','d-memo','d-save','detail'].every(id => publicPage.includes('id="'+id+'"')) && publicPage.includes('data-report-form') && explore.includes('mountExplore')],
  ['Public page exposes published notices', ['data-home-notice', 'data-home-notice-title', 'data-home-notice-body'].every(selector => publicPage.includes(selector))],
  ['Next pages preserve Korean interface copy', layout.includes('\uBE0C\uB8E8\uB9F5') && publicPage.includes('브루맵') && adminPage.includes('\uC6B4\uC601 \uB3C4\uAD6C') && retroPage.includes('\uAC80\uC0C9 \uC911\uC2EC')],
  ['All static public glyphs have inline definitions', [...publicPage.matchAll(/href="#(glyph-[^"]+)"/g)].every(([, id]) => publicPage.includes('id="'+id+'"'))],
  ['Public page omits Admin workspace controls', !publicPage.includes('data-admin-cafe-form') && !publicPage.includes('data-csv-input')],
  ['Admin page preserves operations DOM contract', ['data-admin-auth-status', 'data-admin-cafe-form', 'data-admin-cafe-list', 'data-admin-tag-form', 'data-csv-input', 'data-admin-log-list'].every((selector) => adminPage.includes(selector))],
  ['Admin page exposes content management controls', ['#admin-content', 'data-admin-content-form', 'data-admin-content-page-list', 'data-admin-content-block-form', 'data-admin-content-preview'].every((selector) => adminPage.includes(selector))],
  ['Admin page links back to the public Next route', adminPage.includes('/#home') && !adminPage.includes('index.html#home')],
  ['Retro page preserves standalone retro route contract', retroPage.includes('data-retro-desktop') && retroPage.includes('retro-main-shell') && retroPage.includes('/#home')],
  ['Runtime starts the legacy DOM engine only on the client', runtime.includes("'use client'") && runtime.includes('useEffect') && runtime.includes("import('../../src/main.js')")],
  ['Proxy protects Admin routes with Basic Auth env vars', proxy.includes('BREWMAP_ADMIN_PASSWORD') && proxy.includes('BREWMAP_ADMIN_USER') && proxy.includes('www-authenticate') && proxy.includes('export function proxy') && proxy.includes("'/admin'") && proxy.includes("'/api/admin/:path*'")],
  ['Admin session route exposes guarded admin session JSON', adminSessionRoute.includes("role: 'admin'") && adminSessionRoute.includes('cache-control') && adminSessionRoute.includes('force-dynamic')],
  ['Cafe API route reads Supabase public tables', cafeApiRoute.includes('NEXT_PUBLIC_SUPABASE_URL') && cafeApiRoute.includes('/rest/v1/') && cafeApiRoute.includes('cafe_capabilities') && cafeApiRoute.includes('cache-control')],
  ['Content API exposes published pages with fallback', contentApiRoute.includes('readPublicContentPage') && contentApiRoute.includes('fallbackContentPage') && contentStore.includes('site_pages') && contentStore.includes('content_blocks')],
  ['Public home uses content API with static fallback', js.includes("fetch('/api/content?slug=home'") && js.includes("payload.source !== 'supabase'") && js.includes('applyPublicHomeContent') && js.includes('Using static home content fallback')],
  ['Admin content API rechecks Basic Auth and keeps service key server-side', adminContentPagesRoute.includes('isAdminRequestAuthorized') && adminContentPublishRoute.includes('publishAdminContentPage') && contentStore.includes('SUPABASE_SERVICE_ROLE_KEY') && !adminPage.includes('SUPABASE_SERVICE_ROLE_KEY')],
  ['Next config keeps old HTML URLs redirected', nextConfig.includes('/index.html') && nextConfig.includes('/admin.html') && nextConfig.includes('/retro.html')],
  ['Public sync copies Vercel-served static assets', ['manifest.webmanifest', 'service-worker.js', 'data/seed-cafes.csv', 'assets/brewmap-brand-icon.svg', 'assets/brewmap-cafe-marker.svg', 'assets/brewmap-cafe-marker-selected.svg'].every((file) => syncPublic.includes(file))],
  ['Build and serve wrappers invoke Next.js after public sync', buildScript.includes("import('./sync-public.mjs')") && buildScript.includes("['build']") && serveScript.includes("import('./sync-public.mjs')") && serveScript.includes("'dev'")],
  ['Clean script removes only generated Next outputs', ['.next', 'out', 'dist', 'public'].every((directory) => cleanScript.includes(`'${directory}'`)) && cleanScript.includes('assertGeneratedPath')],
  ['Main runtime fetches Supabase cafe API with CSV fallback', js.includes("fetch('/api/cafes'") && js.includes("fetch('/data/seed-cafes.csv'") && js.includes('async function loadCafes()') && js.includes("register('/service-worker.js'")],
  ['Main runtime restores saved auth sessions with refresh tokens', js.includes('authSessionExpired') && js.includes('refreshAuthSession') && js.includes('/auth/v1/token?grant_type=refresh_token') && js.includes('await currentAccessToken()')],
  ['Main runtime distinguishes saved auth UI states', ['checking', 'syncing', 'link_sent', 'authenticated', 'offline', 'expired'].every((state) => js.includes(`'${state}'`)) && js.includes('savedScopeText') && js.includes('savedAuthStateText')],
  ['Main runtime rejects HTML deployment-protection data responses', js.includes('assertExpectedResponse') && js.includes('returned an HTML page') && js.includes('Vercel Deployment Protection') && js.includes('Cafe API response is not valid JSON')],
  ['Main runtime avoids top-level await for Next client bundling', js.includes('async function startBrewMap()') && js.includes('startBrewMap().catch') && js.includes("import('./retro-desktop.js')") && !js.includes("await import('./retro-desktop.js?v=" )],
  ['JavaScript defines launch coffee capabilities', js.includes('filter_coffee') && js.includes('bean_sales')],
  ['JavaScript syncs filters to URL state', js.includes('syncSearchStateFromUrl') && js.includes('writeSearchStateToUrl') && js.includes('URLSearchParams')],
  ['JavaScript renders cafe primary tags with known label helper', js.includes('map(tagLabel)') && !js.includes('capabilityLabel')],
  ['JavaScript uses accurate progressive cafe result copy', Boolean(resultPagerSource) && ['개 표시 중', '지도에는', '개 전체가 표시됩니다', '목록에', '개 더 표시'].every((copy) => resultPagerSource.includes(copy)) && !js.includes('더 불러오세요')],
  ['JavaScript appends only the next cafe result page', Boolean(resultPagerSource) && resultPagerSource.includes('items.slice(previousCount, nextVisibleCount)') && resultPagerSource.includes('document.createDocumentFragment()') && resultPagerSource.includes('cafeGrid.insertBefore(fragment, pager)') && !resultPagerSource.includes('replaceChildren')],
  ['Cafe result paging preserves the map and announces visible counts', Boolean(resultPagerSource) && resultPagerSource.includes('resultCount.textContent') && !resultPagerSource.includes('renderCafeResults(') && !resultPagerSource.includes('renderMapPins(') && publicPage.includes('data-result-count aria-live="polite"')],
  ['Map selections reveal hidden cafe result cards', js.includes('function revealCafeResult(') && js.includes('if (options.scrollList) revealCafeResult(cafeId)')],
  ['JavaScript wires public saved/report/detail flows', js.includes('data-saved-list') && js.includes('toggleSaved') && js.includes('data-report-form') && js.includes('submitReport') && js.includes('data-detail-dialog') && js.includes('openDetail')],
  ['JavaScript wires Admin operations and session check', js.includes('verifyAdminSession') && js.includes('/api/admin/session') && js.includes('saveCafeFromAdmin') && js.includes('saveTagFromAdmin') && js.includes('validateCsvImportText')],
  ['JavaScript wires Admin content management', js.includes('renderAdminContent') && js.includes('saveContentPageFromAdmin') && js.includes('publishContentPageFromAdmin') && js.includes('/api/admin/content/pages')],
  ['JavaScript renders map through provider adapter', js.includes('getMapProvider') && js.includes('activeMapProvider') && js.includes('renderMapBaseLayer')],
  ['Map services define provider registry and OSM adapter', mapServices.includes('mapProviders') && mapServices.includes('openStreetMap') && mapServices.includes('renderBaseLayer') && mapServices.includes('tile.openstreetmap.org')],
  ['Manifest uses root-relative Vercel/PWA paths', manifest.includes('"start_url": "/"') && manifest.includes('"scope": "/"') && manifest.includes('"src": "/apple-touch-icon.png"') && manifest.includes('"src": "/android-chrome-512x512.png"')],
  ['Service worker cache name follows the deployed commit', serviceWorker.includes("'brewmap-pwa-__BUILD_ID__'") && syncPublic.includes('VERCEL_GIT_COMMIT_SHA') && syncPublic.includes('__BUILD_ID__')],
  ['Service worker caches public app shell only', serviceWorker.includes("'/'") && serviceWorker.includes("'/retro'") && serviceWorker.includes("'/manifest.webmanifest'") && serviceWorker.includes("'/data/seed-cafes.csv'") && !serviceWorker.includes("'./index.html'") && !serviceWorker.includes("'./admin.html'")],
  ['Service worker skips Vercel login HTML when caching runtime assets', serviceWorker.includes('isVercelLoginResponse') && serviceWorker.includes('Login [–-] Vercel') && serviceWorker.includes('precacheAppShell') && serviceWorker.includes('shouldCacheResponse')],
  ['Service worker excludes Admin and API requests', serviceWorker.includes("requestUrl.pathname === '/admin'") && serviceWorker.includes("requestUrl.pathname.startsWith('/api/')")],
  ['Service worker falls back navigations to Next root route', serviceWorker.includes("request.mode === 'navigate'") && serviceWorker.includes("caches.match('/')")],
  ['CSS applies v4 brand palette tokens', css.includes('--brewmap-espresso: #2d1b12') && css.includes('--brewmap-cream: #f8ebd2') && css.includes('--brewmap-orange: #d96b2b')],
  ['CSS styles map and Admin surfaces', css.includes('.map-base-layer') && css.includes('.map-marker-layer') && css.includes('.admin-workspace') && css.includes('.admin-grid')],
  ['CSS styles Admin content management', css.includes('.admin-content-grid') && css.includes('.content-preview-page') && css.includes('.admin-content-summary')],
  ['CSS keeps responsive and accessible layout basics', css.includes('@media (max-width: 900px)') && css.includes('word-break: keep-all') && css.includes('button:focus-visible') && css.includes('.map-surface:focus-visible')],
  ['CSS styles saved auth state labels', css.includes('.saved-auth-state') && css.includes('data-state="authenticated"') && css.includes('data-state="expired"')],
  ['Retro desktop supports standalone route and compact mobile menu', retroDesktopJs.includes('is-retro-main') && retroDesktopJs.includes("id: 'nearby-map'") && retroDesktopJs.includes('NEARBY_MAP.EXE') && retroDesktopCss.includes('body.is-retro-main')],
  ['CI installs dependencies before validation', ci.includes('npm ci') && ci.includes('npm run lint') && ci.includes('npm run data:check') && ci.includes('npm run build')],
  ['Scope includes required Admin work', scope.includes('CSV Import')],
  ['Schema includes core tables', ['cafes', 'coffee_capabilities', 'cafe_capabilities', 'reports', 'admin_logs'].every((table) => schema.includes(`create table if not exists ${table}`))],
  ['Schema includes content management tables', ['site_pages', 'content_blocks', 'content_revisions'].every((table) => schema.includes(`create table if not exists ${table}`))],
  ['Schema uses text cafe IDs matching seed slugs', schema.includes('id text primary key') && schema.includes('cafe_id text references cafes(id)')],
  ['Supabase migration includes RLS and grants', supabaseMigration.includes('alter table cafes enable row level security') && supabaseMigration.includes('grant usage on schema public to anon, authenticated') && supabaseMigration.includes('create policy "Anyone can read active cafes"')],
  ['Content migration includes explicit grants and RLS', contentMigration.includes('create table if not exists site_pages') && contentMigration.includes('alter table content_blocks enable row level security') && contentMigration.includes('grant select on site_pages, content_blocks to anon, authenticated') && contentMigration.includes('create policy "Anyone can read published site pages"')],
  ['Supabase setup doc records project and SQL editor flow', supabaseSetup.includes('tymgcvdlbpmikxriboel') && supabaseSetup.includes('SQL Editor') && supabaseSetup.includes('20260625000000_initial_schema.sql')],
  ['Generated Supabase seed SQL includes launch data', generatedSupabaseSeed.includes('insert into cafes') && generatedSupabaseSeed.includes('insert into cafe_capabilities') && generatedSupabaseSeed.includes('busan-jung-airy-coffee')],
  ['Seed CSV is UTF-8 BOM for Excel', seedBytes[0] === 0xef && seedBytes[1] === 0xbb && seedBytes[2] === 0xbf],
  ['Seed CSV includes Busan launch area rows', seed.includes('city,area') && ['busan', 'jeonpo', 'gwangan', 'haeundae'].every((area) => seed.includes(area))],
  ['Seed data QA covers launch readiness targets', seedCheck.includes('150') && seedCheck.includes('averageCoffeeCapabilities') && seedCheck.includes('mvpCapabilities')],
  ['CSV docs explain seed data QA', csvFormat.includes('npm run data:check')],
];

const failed = checks.filter(([, ok]) => !ok);
checks.forEach(([name, ok]) => console.log((ok ? 'PASS' : 'FAIL') + ' ' + name));

if (failed.length) process.exit(1);
