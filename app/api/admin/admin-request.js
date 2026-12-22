// 관리자 API 공통: Basic Auth 확인과 서버 키를 쓰는 Supabase 요청.
export async function supabaseAdminRest(path, { method = 'GET', body, prefer = '' } = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase URL and service role key are required.');

  const headers = {
    accept: 'application/json',
    apikey: key,
    authorization: `Bearer ${key}`,
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (prefer) headers.prefer = prefer;

  const response = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Supabase request failed with ${response.status}`);

  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function parseBasicAuthorization(header) {
  if (!header?.startsWith('Basic ')) return null;

  try {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator < 0) return null;
    return {
      user: decoded.slice(0, separator),
      password: decoded.slice(separator + 1),
    };
  } catch {
    return null;
  }
}

export function isAdminRequestAuthorized(request) {
  const adminPassword = process.env.BREWMAP_ADMIN_PASSWORD || '';
  if (!adminPassword) return false;
  const adminUser = process.env.BREWMAP_ADMIN_USER || 'admin';
  const credentials = parseBasicAuthorization(request.headers.get('authorization'));
  return credentials?.user === adminUser && credentials.password === adminPassword;
}

export function adminUnauthorizedResponse() {
  return Response.json(
    { error: 'admin_auth_required' },
    {
      status: 401,
      headers: {
        'cache-control': 'no-store',
        'www-authenticate': 'Basic realm="BrewMap Admin", charset="UTF-8"',
      },
    },
  );
}
