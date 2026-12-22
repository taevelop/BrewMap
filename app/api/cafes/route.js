import { publicJson } from '../public-cache.js';

export const dynamic = 'force-dynamic';

function supabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '');
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    throw new Error('Supabase URL and publishable key are required.');
  }

  return { url, key };
}

async function readSupabase(path) {
  const rows = [];
  while (true) {
    const batch = await readPage(path + '&limit=500&offset=' + rows.length);
    if (!Array.isArray(batch)) throw new Error('Invalid cafe data');
    rows.push(...batch);
    if (batch.length < 500) return rows;
  }
}

async function readPage(path) {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    headers: {
      accept: 'application/json',
      apikey: key,
      authorization: `Bearer ${key}`,
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Supabase request failed with ${response.status}: ${body.slice(0, 240)}`);
  }

  return response.json();
}

function primaryCapability(rows) {
  return rows.reduce((selected, row) => {
    if (!selected) return row;
    return String(row.verified_at || '') > String(selected.verified_at || '') ? row : selected;
  }, null);
}

function mapCafe(row) {
  const capabilityRows = row.cafe_capabilities || [];
  const primary = primaryCapability(capabilityRows);

  return {
    id: row.id,
    name: row.name,
    city: row.city,
    area: row.area,
    address: row.address,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    capabilities: capabilityRows.map((capability) => capability.capability_id),
    confidence: primary?.confidence || 'X',
    verifiedAt: primary?.verified_at || '',
    source: primary?.verification_source || 'admin_verified',
    status: row.status,
    links: {
      naver: row.naver_map_url || '#',
      kakao: row.kakao_map_url || '#',
      google: row.google_map_url || '#',
    },
  };
}

export async function GET() {
  try {
    // 메뉴 특성은 공개 카페에 딸린 것만 같은 요청으로 읽는다.
    const cafeRows = await readSupabase('cafes?select=id,name,city,area,address,latitude,longitude,naver_map_url,kakao_map_url,google_map_url,status,cafe_capabilities(capability_id,confidence,verification_source,verified_at)&status=eq.active&order=city.asc,area.asc,name.asc,id.asc&cafe_capabilities.order=capability_id.asc');
    const cafes = cafeRows.map(mapCafe);

    const payload = { source: 'supabase', cafes };
    // 빈 목록은 정상 상태가 아니므로 남겨 두지 않는다.
    if (!cafes.length) return Response.json(payload, { headers: { 'cache-control': 'no-store' } });
    return publicJson(payload);
  } catch (error) {
    console.error(`BrewMap cafe API failed. ${error.message}`);
    return Response.json(
      { error: 'cafe_load_failed', message: 'Cafe data unavailable' },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    );
  }
}