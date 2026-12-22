import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { readGuest, writeGuest } from '../src/records.js';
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
