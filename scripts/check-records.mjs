import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import {
  makeRecordsFile,
  mergeRecords,
  readGuest,
  readRecordsFile,
  rememberNames,
  inAppName,
  replacedCafes,
  restoreSaved,
  writeGuest,
} from '../src/records.js';
import { boardCells, stampBoards } from '../src/stamp-board.js';
{
  // 기록한 카페의 이름은 목록에서 빠져도 남고, 기록을 지우면 함께 빠진다.
  const data = new Map();
  const names = { getItem: (key) => data.get(key) ?? null, setItem: (key, v) => data.set(key, v) };
  const cafes = new Map([
    ['a', { name: '카페 A', area: '부산/서면·전포' }],
    ['b', { name: '카페 B', area: '서울/성수' }],
  ]);
  const rows = (...ids) => new Map(ids.map((id) => [id, { visit: '2026-12-01' }]));
  assert.deepEqual(rememberNames(names, cafes, rows('a', 'b')), {
    a: { name: '카페 A', area: '부산/서면·전포' },
    b: { name: '카페 B', area: '서울/성수' },
  });
  // 카페 A 가 문을 닫아 목록에서 빠졌다.
  cafes.delete('a');
  assert.deepEqual(rememberNames(names, cafes, rows('a', 'b')).a, { name: '카페 A', area: '부산/서면·전포' });
  const saved = data.get('brewmap.recordNames.v1');
  rememberNames(names, cafes, rows('a', 'b'));
  assert.equal(data.get('brewmap.recordNames.v1'), saved);
  assert.deepEqual(Object.keys(rememberNames(names, cafes, rows('b'))), ['b']);
  // 전에 이름을 적어 두지 못했으면 모른다. 망가진 값은 버린다.
  assert.deepEqual(rememberNames(names, cafes, rows('c', 'b')).c, undefined);
  data.set('brewmap.recordNames.v1', '{');
  assert.deepEqual(rememberNames(names, cafes, rows('b')), { b: { name: '카페 B', area: '서울/성수' } });

  const ua = (app) => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 ' + app;
  assert.equal(inAppName(ua('Instagram 360.0.0.0 (iPhone14,2; iOS 18_0; ko_KR)')), '인스타그램');
  assert.equal(inAppName(ua('KAKAOTALK 10.9.0')), '카카오톡');
  assert.equal(inAppName(ua('[FBAN/FBIOS;FBAV/480.0]')), '페이스북');
  assert.equal(inAppName(ua('NAVER(inapp; search; 2000; 12.10.0)')), '네이버');
  assert.equal(inAppName(ua('Safari Line/14.0.0')), '라인');
  assert.equal(inAppName(ua('Version/18.0 Safari/604.1')), '');
  assert.equal(inAppName('Mozilla/5.0 (Linux; Android 15) Chrome/131.0 Mobile Safari/537.36'), '');
}

{
  // 도장판: 문을 닫은 카페는 다녀왔으면 도장을 남기고, 못 가 봤으면 칸을 뺀다.
  const board = { area: '부산/서면·전포', cafes: [['a', '가'], ['b', '나'], ['c', '다']] };
  // 목록에 있는 카페는 목록의 이름(이름이 바뀌었으면 바뀐 이름)을 쓴다.
  const listed = new Map([['a', '가 커피']]);
  const visits = new Map([['a', '2026-12-06'], ['b', '2026-12-13']]);
  const state = (partial) => boardCells(board, { nameOf: (id) => listed.get(id), visitOf: (id) => visits.get(id), partial });
  assert.deepEqual(state(), {
    cells: [
      { id: 'a', name: '가 커피', visit: '2026-12-06', state: 'open' },
      { id: 'b', name: '나', visit: '2026-12-13', state: 'closed' },
    ],
    dropped: ['다'],
    stamped: 2,
  });
  // 목록을 다 받지 못했으면 빠진 카페를 문 닫았다고 보지 않고 「지금 목록에 없음」으로 둔다.
  assert.deepEqual(state(true).dropped, []);
  assert.deepEqual(state(true).cells.map((c) => c.state), ['open', 'missing', 'missing']);

  // 표의 카페는 지금 목록에서 그 동네에 있다. 문을 닫아 목록에서 빠진 카페는 검사하지 않는다.
  const catalog = new Map(JSON.parse(await readFile('data/public-cafes.json', 'utf8')).map((c) => [c.id, c]));
  const cities = { busan: '부산', seoul: '서울' };
  for (const { area, cafes } of stampBoards) {
    assert.equal(new Set(cafes.map(([id]) => id)).size, cafes.length, area);
    for (const [id] of cafes) {
      const c = catalog.get(id);
      if (c) assert.equal(cities[c.city] + '/' + c.area, area, id);
    }
    assert(cafes.some(([id]) => catalog.has(id)), area);
  }

  // 제목 글자가 Jua 글꼴 파일에 모두 있다. 가운뎃점은 Jua 에 없어 평소 글꼴로 나온다.
  const woff = await readFile('assets/fonts/Jua-stamp-title.woff');
  const table = (tag) => {
    for (let i = 0; i < woff.readUInt16BE(12); i++) {
      const at = 44 + i * 20;
      if (woff.toString('latin1', at, at + 4) !== tag) continue;
      const [offset, size, full] = [4, 8, 12].map((n) => woff.readUInt32BE(at + n));
      const data = woff.subarray(offset, offset + size);
      return size < full ? inflateSync(data) : data;
    }
  };
  const cmap = table('cmap');
  const sub = [...Array(cmap.readUInt16BE(2)).keys()]
    .map((i) => cmap.readUInt32BE(4 + i * 8 + 4))
    .find((at) => cmap.readUInt16BE(at) === 4);
  const segs = cmap.readUInt16BE(sub + 6) / 2;
  const glyph = (code) => {
    for (let i = 0; i < segs; i++) {
      const word = (n) => sub + 14 + n * segs * 2 + (n ? 2 : 0) + i * 2;
      const [end, start, delta, range] = [0, 1, 2, 3].map((n) => cmap.readUInt16BE(word(n)));
      if (code > end || code < start) continue;
      if (!range) return (code + delta) & 0xffff;
      const g = cmap.readUInt16BE(word(3) + range + (code - start) * 2);
      return g && (g + delta) & 0xffff;
    }
    return 0;
  };
  for (const { area } of stampBoards)
    for (const char of area.split('/')[1] + ' 카페 0123456789곳 도장판')
      if (char !== '·') assert(glyph(char.charCodeAt(0)), 'Jua-stamp-title.woff 에 없는 글자: ' + char);
  assert.equal(glyph('·'.charCodeAt(0)), 0);
}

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
  for (const [hidden, kept] of replacedCafes) {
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
  }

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
  pairs.push(['ichon-at-roast-works', 'ichon-coffee-at-works-dongbuichon']);
  assert.deepEqual([...replacedCafes], pairs);
  const active = new Set(JSON.parse(await readFile('data/public-cafes.json', 'utf8')).map((c) => c.id));
  for (const [from, to] of pairs) assert(!active.has(from) && active.has(to), from);
  console.log('PASS old saved list restore, repeat visits, replaced cafes and damaged storage');
}

{
  const device = (rows) => {
    const data = new Map([['brewmap.guest.v2', typeof rows === 'string' ? rows : JSON.stringify(rows)]]);
    let writes = 0;
    return {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, v) => (writes++, data.set(key, v)),
      raw: () => data.get('brewmap.guest.v2'),
      writes: () => writes,
    };
  };
  const records = (d) => Object.fromEntries(readGuest(d));
  const file = (value) => new Blob([typeof value === 'string' ? value : JSON.stringify(value)]);
  const make = (rows, more) => file({ app: 'brewmap', version: 1, created: '2026-12-23', records: rows, ...more });
  const valid = new Set(['one', 'two', 'three', ...replacedCafes.values()]);
  const [hidden, kept] = [...replacedCafes][0];

  // 저장한 파일을 빈 기기에서 불러오면 기록이 같고, 다른 값은 들어가지 않는다.
  const memo = '<img src=x onerror=alert(1)> "따옴표"\n둘째 줄 ☕';
  const rows = [
    ['one', { saved: true, visit: '2026-02-28', memo }],
    ['two', { memo: 'x'.repeat(2000) }],
    ['gone-cafe', { visit: '2024-02-29' }],
    ['__proto__', { saved: true }],
  ];
  const made = makeRecordsFile(device(rows), '2026-12-23');
  assert.deepEqual([made.count, made.skipped], [4, 0]);
  assert.deepEqual(Object.keys(JSON.parse(made.text)), ['app', 'version', 'created', 'records']);
  let d = device([]);
  const parsed = await readRecordsFile(file(made.text));
  assert.deepEqual(mergeRecords(d, parsed, valid), {
    added: { saved: 2, visit: 2, memo: 2 },
    kept: { visit: 0, memo: 0 },
    apart: { visit: 0, memo: 0 },
    same: 0,
    missing: 2,
  });
  assert.deepEqual(readGuest(d), new Map(rows));
  assert.equal({}.saved, undefined);
  // 두 번 불러와도 같고 다시 쓰지 않는다.
  let before = d.raw();
  const again = mergeRecords(d, parsed, valid);
  assert.deepEqual([again.added, again.same, d.raw(), d.writes()], [{ saved: 0, visit: 0, memo: 0 }, 6, before, 1]);
  assert.equal(makeRecordsFile(device([]), '2026-12-23').count, 0);
  // 불러올 수 없는 값은 파일에 넣지 않아, 만든 파일은 언제나 불러올 수 있다.
  const odd = makeRecordsFile(device([['one', { saved: true, visit: '202612-12-12', memo: 'x'.repeat(2001) }]]), '2026-12-23');
  assert.deepEqual([odd.count, odd.skipped], [1, 2]);
  assert.equal((await readRecordsFile(file(odd.text))).length, 1);

  // 이 기기의 기록은 지우거나 바꾸지 않고, 없는 것만 더한다.
  d = device([
    ['one', { visit: '2026-12-01', memo: 'mine' }],
    ['three', { saved: true }],
  ]);
  const overlap = await readRecordsFile(
    make([{ id: 'one', saved: true, visit: '2026-12-02', memo: 'theirs' }, { id: 'three', saved: true }]),
  );
  assert.deepEqual(mergeRecords(d, overlap, valid), {
    added: { saved: 1, visit: 0, memo: 0 },
    kept: { visit: 1, memo: 1 },
    apart: { visit: 0, memo: 0 },
    same: 1,
    missing: 0,
  });
  assert.deepEqual(records(d), {
    one: { visit: '2026-12-01', memo: 'mine', saved: true },
    three: { saved: true },
  });

  // 합쳐진 카페의 예전 ID 는 남긴 카페로 옮기고, 남긴 카페의 기록을 먼저 쓴다.
  d = device([]);
  const old = await readRecordsFile(
    make([{ id: hidden, visit: '2026-12-01', memo: 'old' }, { id: kept, memo: 'new' }]),
  );
  const moved = mergeRecords(d, old, valid);
  assert.deepEqual([moved.kept.memo, moved.apart.memo, moved.missing], [0, 1, 0]);
  assert.deepEqual(records(d), { [kept]: { memo: 'new', visit: '2026-12-01' }, [hidden]: { memo: 'old' } });

  // 예전 ID 아래 남은 기록도 빈 기기로 그대로 옮겨진다. 저장한 파일, 다시 불러오기, 다시 열기에서 모두 같다.
  for (const leftFirst of [true, false]) {
    const pair = [
      [hidden, { visit: '2026-11-01', memo: 'old' }],
      [kept, { saved: true, visit: '2026-12-01', memo: 'new' }],
    ];
    const source = device([['one', { memo: 'x' }], ...(leftFirst ? pair : pair.reverse())]);
    const out = makeRecordsFile(source, '2026-12-23');
    assert.equal(out.count, 2, 'both IDs are one cafe');
    const list = await readRecordsFile(file(out.text));
    d = device([]);
    const result = mergeRecords(d, list, valid);
    assert.deepEqual([result.kept, result.apart], [{ visit: 0, memo: 0 }, { visit: 1, memo: 1 }]);
    assert.deepEqual(records(d), records(source));
    assert.equal(makeRecordsFile(d, '2026-12-23').text, out.text);
    before = d.raw();
    const repeat = mergeRecords(d, list, valid);
    assert.deepEqual([repeat.same, repeat.kept, repeat.apart], [6, { visit: 0, memo: 0 }, { visit: 0, memo: 0 }]);
    restoreSaved(d);
    assert.deepEqual([d.raw(), d.writes()], [before, 1]);
  }
  // 예전 ID 아래에도 다른 값이 있으면 이 기기의 것을 남긴다.
  d = device([[hidden, { memo: 'left' }], [kept, { memo: 'mine' }]]);
  before = d.raw();
  const both = mergeRecords(d, old, valid);
  assert.deepEqual([both.kept.memo, both.apart.memo, both.added.visit], [2, 0, 1]);
  assert.deepEqual(records(d), { [hidden]: { memo: 'left' }, [kept]: { memo: 'mine', visit: '2026-12-01' } });

  // 하나라도 잘못된 파일은 거절한다.
  const good = { id: 'one', saved: true };
  const bad = [
    ['', /손상/],
    ['{broken', /손상/],
    ['null', /손상/],
    ['[]', /손상/],
    [{ records: [good] }, /손상/],
    [new Blob([new Uint8Array([0x22, 0xb0, 0xa1, 0x22])]), /손상/],
    [make([good], { app: 'other' }), /손상/],
    [make([good], { version: '1' }), /손상/],
    [make([good], { version: 2 }), /더 새로운/],
    [make([good], { created: 'today' }), /손상/],
    [make({ one: good }), /손상/],
    [make([good, null]), /손상/],
    [make([good, []]), /손상/],
    [make([good, good]), /손상/],
    [make([good, { id: 'two' }]), /손상/],
    [make([good, { id: '', saved: true }]), /손상/],
    [make([good, { id: 7, saved: true }]), /손상/],
    [make([good, { id: 'two', saved: 'yes' }]), /손상/],
    [make([good, { id: 'two', memo: { a: 1 } }]), /손상/],
    [make([good, { id: 'two', memo: 'x'.repeat(2001) }]), /2,000자/],
    ...['2026-02-29', '2026-13-01', '2026-1-1', '0000-01-01', '2026-12-01T00:00', 20261201, null].map((visit) => [
      make([good, { id: 'two', visit }]),
      /날짜/,
    ]),
    [{ size: 20 * 1024 * 1024 + 1, arrayBuffer: () => assert.fail('큰 파일은 읽지 않는다') }, /너무 커요/],
    [{ size: 1, arrayBuffer: async () => { throw Error('gone'); } }, /읽지 못했어요/],
  ];
  for (const [value, message] of bad)
    await assert.rejects(readRecordsFile(value.arrayBuffer ? value : file(value)), (error) => {
      assert.match(error.message, message);
      return error.friendly;
    });

  // 저장 공간이 부족하거나 이 기기의 기록이 손상됐으면 아무것도 바꾸지 않는다.
  d = device([['one', { memo: 'mine' }]]);
  before = d.raw();
  assert.throws(() => mergeRecords({ ...d, setItem() { throw Error('full'); } }, parsed, valid));
  assert.equal(d.raw(), before);
  d = device('{broken');
  assert.throws(() => mergeRecords(d, parsed, valid));
  assert.throws(() => makeRecordsFile(d, '2026-12-23'));
  assert.equal(d.raw(), '{broken');
  console.log('PASS records file round trip, merge, repeat import, bad files and full storage');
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
