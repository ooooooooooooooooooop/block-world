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
