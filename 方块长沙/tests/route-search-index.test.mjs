import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/routes.mjs';
import { cases, observe, streetFixture } from './helpers/route-search-cases.mjs';

const graph = await api.buildGraphAsync(streetFixture());
for (const scenario of cases) {
  test(`indexed and external graph agree on ${scenario[0]}`, async () => {
    const reference = await observe(api, {...graph}, scenario);
    const actual = await observe(api, graph, scenario);
    assert.deepStrictEqual(actual, reference);
    if (actual.result) {
      const sync = await observe(api, graph, scenario, false);
      assert.deepStrictEqual(sync.result, actual.result);
      assert.deepStrictEqual(sync.events, actual.events.filter(([fn]) => fn !== 'checkpoint'));
    }
  });
}

test('overlapping searches do not share predecessors, costs or cancellation', async () => {
  const expected = [];
  for (const scenario of cases) expected.push(await observe(api, {...graph}, scenario));
  assert.deepStrictEqual(await Promise.all(cases.map(c => observe(api, graph, c))), expected);
});

test('a suspended route can be cancelled while another call completes on the same graph', async () => {
  const start = {x:10, z:2}, target = {x:3225, z:2};
  let resume, suspended;
  const waiting = new Promise(resolve => { suspended = resolve; });
  const gate = new Promise(resolve => { resume = resolve; });
  const disconnected = new Error('navigation-environment-changed');
  let calls = 0;
  const pending = api.findRouteAsync(graph, start, target, {
    async checkpoint() {
      if (++calls === 2) {
        suspended();
        await gate;
        throw disconnected;
      }
    },
  });
  await waiting;
  const independent = await api.findRouteAsync(graph, start, target);
  resume();
  await assert.rejects(pending, error => error === disconnected);
  assert.equal(calls, 2);
  assert.equal(independent.reachable, true);
  assert.deepStrictEqual(api.findRoute(graph, start, target), independent);
});

test('search reads adjacency after set, delete or clear', async () => {
  const start = { x: 10, y: 0, z: 2 }, target = { x: 3225, y: 0, z: 2 };
  const replaced = api.buildGraph(streetFixture());
  assert.equal(api.findRoute(replaced, start, target).reachable, true);
  replaced.adjacency.set(0, []);
  const replacedSync = api.findRoute(replaced, start, target);
  const replacedAsync = await api.findRouteAsync(replaced, start, target);
  const replacedRef = api.findRoute({ ...replaced }, start, target);
  assert.equal(replacedSync.reachable, false);
  assert.equal(replacedSync.reason, 'disconnected-road-network');
  assert.deepStrictEqual(replacedSync, replacedRef);
  assert.deepStrictEqual(replacedAsync, replacedRef);

  const deleted = api.buildGraph(streetFixture());
  assert.equal(api.findRoute(deleted, start, target).reachable, true);
  deleted.adjacency.delete(0);
  assert.deepStrictEqual(api.findRoute(deleted, start, target), api.findRoute({ ...deleted }, start, target));
  assert.equal(api.findRoute(deleted, start, target).reachable, false);

  const cleared = api.buildGraph(streetFixture());
  cleared.adjacency.clear();
  assert.deepStrictEqual(api.findRoute(cleared, start, target), api.findRoute({ ...cleared }, start, target));
  assert.equal(api.findRoute(cleared, start, target).reachable, false);
});

test('in-place link.id mutations (known and unknown ids) match baseline ID semantics', async () => {
  const g = api.buildGraph({
    nodes: [
      ['a', 0, 0, 0],
      ['b', 10, 0, 0],
      ['c', 20, 0, 0],
      ['d', 30, 0, 0],
    ],
    edges: [
      ['a', 'b', 10, true],
      ['b', 'c', 100, true],
      ['c', 'd', 10, true],
    ],
    snapRadius: 2,
  });
  // Warm up dense index and scratch pool first.
  const initial = api.findRoute(g, { x: 1, z: 0 }, { x: 29, z: 0 });
  assert.equal(initial.reachable, true);
  assert.equal(initial.distance, 118);

  // Rewrite link.id in place so b jumps straight to d (skipping c).
  g.adjacency.get('b')[0].id = 'd';
  const shortcutRef = api.findRoute({ ...g }, { x: 1, z: 0 }, { x: 29, z: 0 });
  const shortcutSync = api.findRoute(g, { x: 1, z: 0 }, { x: 29, z: 0 });
  const shortcutAsync = await api.findRouteAsync(g, { x: 1, z: 0 }, { x: 29, z: 0 });
  assert.deepStrictEqual(shortcutSync, shortcutRef);
  assert.deepStrictEqual(shortcutAsync, shortcutRef);

  // Rewrite link.id to an unknown ghost node not in graph.nodes.
  g.adjacency.get('b')[0].id = 'ghost-node';
  const ghostRef = api.findRoute({ ...g }, { x: 1, z: 0 }, { x: 29, z: 0 });
  const ghostSync = api.findRoute(g, { x: 1, z: 0 }, { x: 29, z: 0 });
  const ghostAsync = await api.findRouteAsync(g, { x: 1, z: 0 }, { x: 29, z: 0 });
  assert.equal(ghostSync.reachable, false);
  assert.deepStrictEqual(ghostSync, ghostRef);
  assert.deepStrictEqual(ghostAsync, ghostRef);
});

test('in-place edge endpoint mutation and edges.push match baseline ID semantics', () => {
  const g = api.buildGraph({
    nodes: [
      ['a', 0, 0, 0],
      ['b', 10, 0, 0],
      ['c', 20, 0, 0],
    ],
    edges: [
      ['a', 'b', 10, true],
      ['b', 'c', 10, true],
    ],
    snapRadius: 2,
  });
  assert.equal(api.findRoute(g, { x: 1, z: 0 }, { x: 19, z: 0 }).reachable, true);
  // Mutate target edge's fromId in place so it no longer connects to 'b'.
  g.edges[1].fromId = 'detached';
  assert.deepStrictEqual(
    api.findRoute(g, { x: 1, z: 0 }, { x: 19, z: 0 }),
    api.findRoute({ ...g }, { x: 1, z: 0 }, { x: 19, z: 0 }),
  );
  assert.equal(api.findRoute(g, { x: 1, z: 0 }, { x: 19, z: 0 }).reachable, false);

  // Restore and append an edge without rebuilding the graph.
  g.edges[1].fromId = 'b';
  g.edges.push({ ...g.edges[1], id: 2 });
  assert.deepStrictEqual(
    api.findRoute(g, { x: 1, z: 0 }, { x: 19, z: 0 }),
    api.findRoute({ ...g }, { x: 1, z: 0 }, { x: 19, z: 0 }),
  );
});

for (const [name, mutate] of [
  ['instance set', g => g.adjacency.set(200, [])],
  ['replace map', g => { g.adjacency = new Map(); }],
  ['prototype clear', g => Map.prototype.clear.call(g.adjacency)],
  ['prototype set', g => Map.prototype.set.call(g.adjacency, 200, [])],
]) {
  for (const asyncMode of [true, false]) {
    test(`live adjacency on ${asyncMode ? 'second checkpoint' : 'segment callback'}: ${name}`, async () => {
      const start = { x: 10, y: 0, z: 2 }, target = { x: 3225, y: 0, z: 2 };
      const run = async g => {
        const events = [];
        let checks = 0, segments = 0;
        const options = {
          checkpoint() {
            events.push('checkpoint');
            if (++checks === 2) mutate(g);
          },
          segmentAccept(edge) {
            events.push(edge.id);
            if (!asyncMode && ++segments === 128) mutate(g);
            return true;
          },
        };
        const result = asyncMode ? await api.findRouteAsync(g, start, target, options)
          : api.findRoute(g, start, target, options);
        assert.ok(asyncMode ? checks >= 2 : segments >= 128);
        return { result, events };
      };
      const expected = await run({ ...api.buildGraph(streetFixture()) });
      const actual = await run(api.buildGraph(streetFixture()));
      assert.equal(expected.result.reachable, false);
      assert.equal(actual.result.reachable, expected.result.reachable);
      assert.deepStrictEqual(actual, expected);
    });
  }
}

test('new IDs retain discovery order during disconnected route diagnostics', async () => {
  const g = api.buildGraph(streetFixture());
  const links = g.adjacency.get(100);
  g.nodes.set('added', { ...g.nodes.get(100), id: 'added' });
  g.adjacency.set('added', links);
  for (const id of [99, 101]) {
    g.adjacency.get(id).find(link => link.id === 100).id = 'added';
  }
  const scenario = cases.find(([name]) => name === 'merged diagnostics');
  assert.deepStrictEqual(await observe(api, g, scenario), await observe(api, { ...g }, scenario));
});

test('reused scratch buffers leave no stale costs or predecessors across sequential searches', () => {
  const g = api.buildGraph(streetFixture());
  const queries = [
    [{ x: 10, y: 0, z: 2 }, { x: 3225, y: 0, z: 2 }, { allStarts: true, compareByTotalDistance: true }],
    [{ x: 5, y: 0, z: 0 }, { x: 3405, y: 0, z: 2 }, { startAccept: () => true }],
    [{ x: 55, y: 0, z: 2 }, { x: 59, y: 0, z: 2 }, { allStarts: true }],
    [{ x: 10, y: 0, z: 2 }, { x: 3225, y: 0, z: 2 }, { edgeCost: (e, d) => (e.id % 2 ? d * 3 : d) }],
    [{ x: 5, y: 0, z: 0 }, { x: 3225, y: 0, z: 2 }, { startAccept: () => true }],
  ];
  for (const [start, target, options] of queries) {
    assert.deepStrictEqual(api.findRoute(g, start, target, options), api.findRoute({ ...g }, start, target, options));
  }
});
