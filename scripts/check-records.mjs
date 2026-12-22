import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { readGuest, replacedCafes, restoreSaved, writeGuest } from '../src/records.js';
const store = new Map();
const storage = { getItem: (key) => store.get(key), setItem: (key, v) => store.set(key, v) };
writeGuest(storage, 'one', 'memo', 'private');
writeGuest(storage, 'one', 'visit', '2026-12-22');
writeGuest(storage, 'one', 'saved', true);
writeGuest(storage, 'one', 'saved', false);
assert.deepEqual(readGuest(storage).get('one'), { visit: '2026-12-22', memo: 'private' });
assert.throws(() =>
  writeGuest(
    {
      ...storage,
      setItem() {
        throw Error('full');
      },
    },
    'one',
    'memo',
    'lost',
  ),
);
assert.equal(readGuest(storage).get('one').memo, 'private');

{
  const v1 = 'brewmap.savedCafes.v1';
  const v2 = 'brewmap.guest.v2';
  const device = (old, guest) => {
    const data = new Map();
    if (old !== undefined) data.set(v1, typeof old === 'string' ? old : JSON.stringify(old));
    if (guest !== undefined) data.set(v2, typeof guest === 'string' ? guest : JSON.stringify(guest));
    return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, v) => data.set(key, v) };
  };
  const records = (d) => Object.fromEntries(readGuest(d));
  const [hidden, kept] = [...replacedCafes][0];

  // 이전 목록은 그대로 두고, 이미 있는 방문일과 메모를 유지하며, 목록에 없는 카페도 보존한다.
  let d = device(['one', 'two', 'gone-cafe'], [['one', { visit: '2026-12-01', memo: 'keep' }]]);
  const original = d.data.get(v1);
  restoreSaved(d);
  assert.deepEqual(records(d), {
    one: { visit: '2026-12-01', memo: 'keep', saved: true },
    two: { saved: true },
    'gone-cafe': { saved: true },
  });
  assert.equal(d.data.get(v1), original);

  // 여러 번 열어도 같고, 해제한 카페는 되살아나지 않으며, 나중에 더한 카페만 옮긴다.
  let snapshot = JSON.stringify([...d.data]);
  restoreSaved(d);
  assert.equal(JSON.stringify([...d.data]), snapshot);
  writeGuest(d, 'two', 'saved', null);
  restoreSaved(d);
  assert.equal(records(d).two, undefined);
  d.data.set(v1, JSON.stringify(['one', 'two', 'three']));
  restoreSaved(d);
  assert.equal(records(d).two, undefined);
  assert.deepEqual(records(d).three, { saved: true });

  // 숨긴 중복 카페는 남긴 카페로 옮긴다. 서로 다른 메모는 덮어쓰지 않는다.
  d = device([hidden]);
  restoreSaved(d);
  assert.deepEqual(records(d), { [kept]: { saved: true } });
  d = device([hidden, kept]);
  restoreSaved(d);
  assert.deepEqual(records(d), { [kept]: { saved: true } });
  d = device(undefined, [
    [hidden, { saved: true, visit: '2026-12-22', memo: 'old' }],
    [kept, { memo: 'new' }],
  ]);
  restoreSaved(d);
  assert.deepEqual(records(d), {
    [hidden]: { memo: 'old' },
    [kept]: { memo: 'new', saved: true, visit: '2026-12-22' },
  });
  snapshot = JSON.stringify([...d.data]);
  restoreSaved(d);
  assert.equal(JSON.stringify([...d.data]), snapshot);

  // 이전 목록이 없거나 손상되면 아무것도 바꾸지 않는다.
  for (const broken of [undefined, '{broken', '{"one":true}', 'null']) {
    d = device(broken, [['one', { memo: 'keep' }]]);
    snapshot = JSON.stringify([...d.data]);
    restoreSaved(d);
    assert.equal(JSON.stringify([...d.data]), snapshot);
  }
  d = device([null, 7, {}, '<b>', 'one']);
  restoreSaved(d);
  assert.deepEqual(records(d), { one: { saved: true } });

  // 새 기록이 손상됐거나 쓰지 못하면 그대로 두고, 다음에 다시 옮긴다.
  d = device(['one'], '{broken');
  snapshot = JSON.stringify([...d.data]);
  assert.throws(() => restoreSaved(d));
  assert.equal(JSON.stringify([...d.data]), snapshot);
  d = device(['one'], [['two', { memo: 'keep' }]]);
  snapshot = JSON.stringify([...d.data]);
  assert.throws(() =>
    restoreSaved({
      ...d,
      setItem() {
        throw Error('full');
      },
    }),
  );
  assert.equal(JSON.stringify([...d.data]), snapshot);
  restoreSaved(d);
  assert.deepEqual(records(d), { two: { memo: 'keep' }, one: { saved: true } });

  const sql = await readFile('artifacts/busan-duplicates-2026-12-22-hide.sql', 'utf8');
  const pairs = [...sql.matchAll(/\('([^']+)', '([^']+)'\)/g)].map((m) => [m[1], m[2]]);
  assert.equal(pairs.length, 18);
  assert.deepEqual([...replacedCafes], pairs);
  const active = new Set(JSON.parse(await readFile('data/public-cafes.json', 'utf8')).map((c) => c.id));
  for (const [from, to] of pairs) assert(!active.has(from) && active.has(to), from);
  console.log('PASS old saved list restore, repeat visits, replaced cafes and damaged storage');
}

const db = new PGlite();
const user = (n) => '00000000-0000-0000-0000-00000000000' + n;
const run = (sql) => db.exec(sql);
const rows = async () => (await db.query('select memo,visited_on::text as day from cafe_notes')).rows;
try {
  await run(`create role authenticated; create role anon;
create schema auth;
create function auth.uid() returns uuid language sql as $$select current_setting('app.uid')::uuid$$;
grant usage on schema auth to authenticated;
create table users(id uuid primary key);
create table cafes(id text primary key);
insert into users values ('${user(1)}'),('${user(2)}');
insert into cafes values ('one');`);
  const migration = await readFile('supabase/migrations/20261222000000_cafe_notes.sql', 'utf8');
  await run(migration);
  await run(migration);
  await run(`set role authenticated;set app.uid='${user(1)}';
select write_cafe_note('one','memo','private');
select write_cafe_note('one','visit','2026-12-22');
select write_cafe_note('one','memo','no overwrite',true);`);
  assert.deepEqual(await rows(), [{ memo: 'private', day: '2026-12-22' }]);
  await run(`set app.uid='${user(2)}';`);
  assert.deepEqual(await rows(), []);
  await assert.rejects(
    run(`insert into cafe_notes(user_id,cafe_id,memo) values ('${user(1)}','one','test')`),
    /row-level security/,
  );
  await run("select write_cafe_note('one','memo','second');select write_cafe_note('one','memo',null);");
  assert.deepEqual(await rows(), []);
  await run(`set app.uid='${user(1)}';`);
  assert.equal((await rows())[0].memo, 'private');
  await run('set role anon;');
  await assert.rejects(rows(), /permission denied/);
  await assert.rejects(run("select write_cafe_note('one','memo','no')"), /permission denied/);
  console.log(
    'PASS guest persistence, migration replay, two-user isolation, import conflict and anonymous denial',
  );
} finally {
  await db.close();
}
