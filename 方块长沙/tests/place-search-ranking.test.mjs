import test from 'node:test';
import assert from 'node:assert/strict';
import { rankPlacesByQuery } from '../src/app/place-search.mjs';

// Pre-optimization implementation: the comparator re-scores both operands.
function legacyRankPlacesByQuery(places = [], query = '') {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [...places];
  const score = (p) => {
    const name = String(p?.name || '').trim().toLowerCase();
    const fullName = String(p?.fullName || '').trim().toLowerCase();
    const aliases = Array.isArray(p?.aliases) ? p.aliases.map(a => String(a).trim().toLowerCase()) : [];
    if (name === q || fullName === q) return 0;
    if (aliases.includes(q)) return 1;
    if (name.startsWith(q) || fullName.startsWith(q)) return 2;
    if (name.includes(q) || fullName.includes(q)) return 3;
    if (aliases.some(a => a.includes(q))) return 4;
    return 5;
  };
  return [...places].sort((a, b) => score(a) - score(b));
}

const ids = list => list.map(item => (item && typeof item === 'object' ? item.id : item));

test('ranks exact name, alias, prefix, substring, alias substring, then misses', () => {
  const places = [
    { id: 'miss', name: '无关地点' },
    { id: 'alias-sub', name: '别的', aliases: ['老湘韵茶铺旁'] },
    { id: 'sub', name: '老湘韵茶铺' },
    { id: 'prefix', name: '湘韵茶铺分店' },
    { id: 'alias', name: '茶亭', aliases: ['湘韵茶铺'] },
    { id: 'exact', name: '湘韵茶铺' },
    { id: 'full-exact', name: '简称', fullName: ' 湘韵茶铺 ' },
  ];
  const ranked = rankPlacesByQuery(places, '湘韵茶铺');
  assert.deepEqual(ids(ranked), ['exact', 'full-exact', 'alias', 'prefix', 'sub', 'alias-sub', 'miss']);
  assert.deepEqual(ids(ranked), ids(legacyRankPlacesByQuery(places, '湘韵茶铺')));
  // Returns a new array and leaves the caller's array untouched.
  assert.notEqual(ranked, places);
  assert.equal(places[0].id, 'miss');
  assert.equal(ranked[0], places[5]);
});

test('keeps unmatched and undefined/null entries at the end in input order', () => {
  const places = [
    undefined,
    { id: 'miss-a', name: '阿尔法' },
    null,
    { id: 'hit', name: '茶铺' },
    undefined,
    { id: 'miss-b', name: '贝塔' },
    { id: 'prefix', name: '茶铺二号' },
    { id: 'miss-c', aliases: null },
  ];
  const ranked = rankPlacesByQuery(places, '茶铺');
  assert.deepEqual(ids(ranked), ['hit', 'prefix', 'miss-a', null, 'miss-b', 'miss-c', undefined, undefined]);
  assert.deepEqual(ids(ranked), ids(legacyRankPlacesByQuery(places, '茶铺')));

  // Sparse arrays: holes become undefined via spread and stay at the end.
  const sparse = [];
  sparse[2] = { id: 's', name: '茶铺' };
  sparse[4] = undefined;
  assert.deepEqual(ids(rankPlacesByQuery(sparse, '茶铺')), ['s', undefined, undefined, undefined, undefined]);
  assert.deepEqual(ids(rankPlacesByQuery(sparse, '茶铺')), ids(legacyRankPlacesByQuery(sparse, '茶铺')));
});

test('ties stay stable even when every entry has the same score', () => {
  const places = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, name: `某某${(i * 7) % 13}` }));
  const ranked = rankPlacesByQuery(places, '不存在');
  assert.deepEqual(ids(ranked), places.map(p => p.id));
  const mixed = [
    { id: 'a', name: '店茶铺' },
    { id: 'b', name: 'x茶铺x' },
    { id: 'c', name: '茶铺尾' },
    { id: 'd', name: '茶铺头' },
    { id: 'e', name: '头茶铺' },
  ];
  assert.deepEqual(ids(rankPlacesByQuery(mixed, '茶铺')), ['c', 'd', 'a', 'b', 'e']);
  assert.deepEqual(ids(rankPlacesByQuery(mixed, '茶铺')), ids(legacyRankPlacesByQuery(mixed, '茶铺')));
});

test('accepts any iterable and returns an array without consuming it twice', () => {
  const set = new Set([
    { id: 'miss', name: '别的' },
    { id: 'exact', name: '湘韵茶铺' },
    { id: 'alias', name: '茶亭', aliases: ['湘韵茶铺'] },
  ]);
  assert.deepEqual(ids(rankPlacesByQuery(set, '湘韵茶铺')), ['exact', 'alias', 'miss']);

  function* stream() {
    yield { id: 'miss', name: '别的' };
    yield undefined;
    yield { id: 'prefix', name: '湘韵茶铺北门' };
  }
  const fromGenerator = rankPlacesByQuery(stream(), '湘韵茶铺');
  assert.ok(Array.isArray(fromGenerator));
  assert.deepEqual(ids(fromGenerator), ['prefix', 'miss', undefined]);

  const custom = { *[Symbol.iterator]() { yield { id: 'x', name: 'abc' }; yield { id: 'y', name: 'abc' }; } };
  assert.deepEqual(ids(rankPlacesByQuery(custom, 'abc')), ['x', 'y']);
  // Empty query behaves as before for iterables too: spread into a new array.
  assert.deepEqual(ids(rankPlacesByQuery(set, '  ')), ['miss', 'exact', 'alias']);
  assert.deepEqual(ids(rankPlacesByQuery(new Set(['a', 'b']), '')), ['a', 'b']);
  assert.deepEqual(rankPlacesByQuery(undefined, undefined), []);
});

test('scores each place exactly once', () => {
  const reads = { name: 0, fullName: 0, aliases: 0 };
  const makeItem = (id, name, aliases = []) => ({
    id,
    get name() { reads.name += 1; return name; },
    get fullName() { reads.fullName += 1; return name; },
    get aliases() { reads.aliases += 1; return aliases; },
  });
  const places = Array.from({ length: 50 }, (_, i) => makeItem(
    `p${i}`,
    i % 5 === 0 ? '湘韵茶铺' : i % 3 === 0 ? `湘韵茶铺${i}` : `地点${i}`,
    i % 4 === 0 ? ['茶亭', '幽兰'] : [],
  ));
  const ranked = rankPlacesByQuery(places, '湘韵茶铺');
  assert.equal(ranked.length, places.length);
  // Exactly one score() call per place: `name`/`fullName` are read once per
  // score and `aliases` twice (Array.isArray(p?.aliases) then p.aliases.map).
  assert.deepEqual(reads, { name: places.length, fullName: places.length, aliases: places.length * 2 });
  // The legacy comparator re-scores inside sort and touches entries many times.
  const legacy = legacyRankPlacesByQuery(places, '湘韵茶铺');
  assert.deepEqual(ids(ranked), ids(legacy));
  assert.ok(reads.name > places.length, 'legacy implementation is expected to re-read properties');
});

test('matches legacy ranking on randomized inputs', () => {
  let seed = 20261226;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const pick = list => list[Math.floor(rand() * list.length)];
  const vocabulary = ['湘韵茶铺', '湘韵', '茶铺', '茶亭', '五一茶', '幽兰', '长沙', '湘', '铺', '', '  '];
  const queries = ['湘韵茶铺', '茶铺', '湘', '茶', '幽兰', '不存在', ' CHA ', ''];
  for (let round = 0; round < 200; round += 1) {
    const count = Math.floor(rand() * 12);
    const places = [];
    for (let i = 0; i < count; i += 1) {
      const roll = rand();
      if (roll < 0.08) places.push(undefined);
      else if (roll < 0.14) places.push(null);
      else if (roll < 0.2) places.push({ id: `bare${i}` });
      else {
        const aliases = [];
        for (let j = 0; j < Math.floor(rand() * 3); j += 1) aliases.push(pick(vocabulary));
        places.push({
          id: `r${round}-${i}`,
          name: pick(vocabulary),
          fullName: rand() < 0.4 ? pick(vocabulary) : undefined,
          aliases: rand() < 0.2 ? null : aliases,
        });
      }
    }
    const query = pick(queries);
    const actual = rankPlacesByQuery(places, query);
    const expected = legacyRankPlacesByQuery(places, query);
    assert.equal(actual.length, expected.length);
    for (let i = 0; i < expected.length; i += 1) assert.equal(actual[i], expected[i], `round ${round} index ${i} q=${query}`);
  }
});
