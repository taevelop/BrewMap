import {
  adminUnauthorizedResponse,
  isAdminRequestAuthorized,
  supabaseRest,
} from '../../content/content-store';

export const dynamic = 'force-dynamic';
const respond = (body, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(request) {
  if (!isAdminRequestAuthorized(request)) return adminUnauthorizedResponse();
  try {
    const rows = await supabaseRest(
      'reports?select=id,cafe_id,report_type,payload,status,created_at&status=eq.pending&order=created_at.asc&limit=100',
      { admin: true },
    );
    return respond({ rows });
  } catch {
    return respond({ error: 'reports_unavailable' }, 503);
  }
}

export async function PATCH(request) {
  if (!isAdminRequestAuthorized(request)) return adminUnauthorizedResponse();
  if (request.headers.get('content-type') !== 'application/json')
    return respond({ error: 'invalid_type' }, 415);
  const { id, status } = (await request.json().catch(() => null)) ?? {};
  if (!/^[a-f0-9-]{36}$/i.test(id) || !['approved', 'rejected'].includes(status))
    return respond({ error: 'invalid_report' }, 400);
  try {
    const rows = await supabaseRest('reports?id=eq.' + id + '&status=eq.pending&select=id', {
      method: 'PATCH',
      admin: true,
      body: { status, reviewed_at: new Date().toISOString() },
      prefer: 'return=representation',
    });
    return rows?.length ? respond({ id }) : respond({ error: 'already_reviewed' }, 409);
  } catch {
    return respond({ error: 'reports_unavailable' }, 503);
  }
}
