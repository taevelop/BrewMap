# Supabase Setup

This document tracks the BrewMapKR Supabase setup steps.

> **운영 DB에서 다시 실행하지 않는다.** 아래 SQL은 새 프로젝트를 만들 때 쓴다. 운영 DB에는 이미 카페 데이터가 있고 이후 변경도 적용됐다. 특히 `supabase/seed.sql`을 다시 실행하면 숨긴 카페가 나타나고 카페 정보와 태그가 7월 자료로 돌아간다. 카페 변경 기록은 [2.0 운영 반영 기록](brewmap-2-release.md)에 있다.

## Project

- Project name: BrewMapKR
- Project ref: tymgcvdlbpmikxriboel
- Project URL: https://tymgcvdlbpmikxriboel.supabase.co
- Region: ap-northeast-1, Tokyo

## Local Environment

The local project URL and publishable key are stored in `.env.local`.
This file is ignored by Git. Keep `SUPABASE_SERVICE_ROLE_KEY` out of browser code and do not share it in screenshots or chat.

Environment variables (see `.env.example`):

```text
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
SUPABASE_SERVICE_ROLE_KEY
BREWMAP_ADMIN_USER
BREWMAP_ADMIN_PASSWORD
NEXT_PUBLIC_ENABLE_ACCOUNTS
NEXT_PUBLIC_ENABLE_APPLE_LOGIN
```

`NEXT_PUBLIC_ENABLE_ACCOUNTS` is off unless it is `true`. Login, account sync, and reports stay hidden while it is off.

## Step 5: Create Tables And RLS

1. Open Supabase Dashboard.
2. Go to `SQL Editor`.
3. Create a new query.
4. Paste the full contents of `supabase/migrations/20260625000000_initial_schema.sql`.
5. Click `Run`.
6. Confirm these tables exist in `Table Editor`:
   - `users`
   - `cafes`
   - `coffee_capabilities`
   - `cafe_capabilities`
   - `evidences`
   - `saved_lists`
   - `saved_cafes`
   - `reports`
   - `admin_logs`

## Admin Role

`/admin` and `/api/admin/*` use Basic Auth (`BREWMAP_ADMIN_USER`, `BREWMAP_ADMIN_PASSWORD`). The `admin` role below is separate and is used by the database policies. After creating your first Supabase Auth user, promote that user manually in SQL Editor:

```sql
update public.users
set role = 'admin'
where email = 'YOUR_ADMIN_EMAIL@example.com';
```

## 관리자 화면

`/admin`의 메뉴마다 저장되는 곳이 다르다.

| 메뉴 | 저장 |
| --- | --- |
| 제보 검토 | 운영 DB. 승인·반려 상태만 바꾸며 카페 정보는 바꾸지 않는다 |
| 카페 관리, 태그 관리, CSV 가져오기 | 열려 있는 화면에만 반영된다. 새로고침하면 사라진다 |
| 변경 기록 | 사용 중인 브라우저 |

## Step 6: Import Seed Cafe Data

Generate the SQL seed file from the CSV:

```bash
npm run supabase:seed:sql
```

Then import it in Supabase:

1. Open `SQL Editor`.
2. Create a new query.
3. Paste the full contents of `supabase/seed.sql`.
4. Click `Run`.
5. Confirm row counts in `Table Editor`:
   - `coffee_capabilities`: 21 rows
   - `cafes`: 167 rows
   - `cafe_capabilities`: 438 rows

The generated SQL upserts capabilities and cafes, resets their status to the seed value, then replaces the capability links of the seed cafes. Run it only on a new project.

## Step 7: Read Public Cafes From Supabase

The public cafe read path uses the Next API route `app/api/cafes/route.js`:

```text
Browser -> /api/cafes -> Supabase REST API -> cafes + cafe_capabilities
```

`src/main.js` calls `/api/cafes` first. If it fails, the app reads `/data/public-cafes.json`, then `/data/seed-cafes.csv`.

## Step 8: Apply Cafe Notes Migration

`supabase/migrations/20261222000000_cafe_notes.sql` stores visit dates and memos for signed-in users. It has not been applied to the production database. Apply it only after the checks in [2.0 운영 반영 기록](brewmap-2-release.md).
