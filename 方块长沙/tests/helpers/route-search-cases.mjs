import assert from 'node:assert/strict';

// Synthetic geometry. The first two parallel streets are disconnected, then
// a zero-cost diamond joins a long chain. The final island is never connected.
export function streetFixture() {
  const nodes = [['dead', 0, 0, 0], ['end', 20, 0, 0], ['osm:1', 0, 0, 2],
    [9e12, 20, 0, 2], ['left', 30, 0, 4], ['right', 30, 0, 0],
    ['island', 3400, 0, 2], ['island-end', 3410, 0, 2]];
  const edges = [['dead', 'end', 20, true], ['osm:1', 9e12, 20],
    [9e12, 'left', 0], [9e12, 'right', 0], ['left', 0, 10], ['right', 0, 10],
    ['island', 'island-end', 10]];
  for (let i = 0; i <= 320; i++) {
    nodes.push([i, 40 + 10 * i, 0, 2]);
    if (i) edges.push([i - 1, i, 10]);
  }
  return { nodes, edges: edges.map(([a,b,d,dir], i) =>
    [a,b,d,dir,{roadClass: i === 0 ? null : 'street'}]), snapRadius: 0.5 };
}

const at = (x, z = 2) => ({ x, y: 0, z });
const walk = { allStarts: true, compareByTotalDistance: true };
export const cases = [
  ['same edge', at(55), at(59), walk, null],
  ['equal cost junction', at(10), at(45), walk, null],
  ['one-way reverse', at(15,0), at(5,0), {maxStartDistance: 0.1}, 'disconnected-road-network'],
  ['secondary start', at(5,0), at(3225), {startAccept: () => true}, null],
  ['merged diagnostics', at(5,0), at(3405), {startAccept: () => true}, 'disconnected-road-network'],
  ['reject all', at(5), at(3225), {segmentAccept: () => false}, 'disconnected-road-network'],
  ['snap limit', at(5), at(3225,5), {...walk,targetRadius:5,maxTargetSnapDistance:1}, 'target-off-road-unreachable'],
  ['partial end', at(5), at(3225,5), {...walk,targetRadius:5,interactionRadius:1,
    targetEndTrace: (_,target) => ({allowed:false,last:{...target,z:4.5}})}, null],
  ['taxi', at(5,0), {x:3225,z:2}, {allStarts:true, maxStartDistance:16, maxStartVertical:2.4,
    targetRadius:110, startAccept: ({edge}) => !!edge.roadClass,
    targetAccept: ({edge}) => !!edge.roadClass}, null],
  ['dynamic callbacks', at(10), at(3225,3), {...walk, targetRadius:16, requireClearEnd:true,
    targetEndTrace: p => ({allowed:false,last:p,reason:'blocked'}), edgeCost: (e,d) => e.id % 3 ? d : 6*d}, 'blocked'],
  ['cancel', at(10), at(3225), walk, 'cancelled'],
  ['exception', at(10), at(3225), walk, 'cost error'],
];

export async function observe(api, graph, [name, start, target, options, expected], asyncMode = true) {
  const events = [];
  let checks = 0, calls = 0;
  const callbacks = { ...options };
  if (name === 'dynamic callbacks') callbacks.segmentAccept = () => ++calls % 7 !== 0 || calls > 10;
  if (name === 'exception') callbacks.edgeCost = (edge,d) => {
    if (edge.id === 180) throw new TypeError('cost error');
    return d;
  };
  for (const fn of ['startAccept','targetAccept','segmentAccept','edgeCost','targetEndTrace']) {
    const callback = callbacks[fn];
    if (!callback && fn !== 'segmentAccept') continue;
    callbacks[fn] = (...args) => {
      events.push([fn, ...args]);
      return callback ? callback(...args) : true;
    };
  }
  callbacks.checkpoint = async () => {
    events.push(['checkpoint', ++checks]);
    if (name === 'cancel' && checks === 3) throw new Error('cancelled');
    if (name === 'dynamic callbacks') await new Promise(resolve => setTimeout(resolve, 1));
  };
  let result;
  try {
    result = asyncMode ? await api.findRouteAsync(graph, start, target, callbacks)
      : api.findRoute(graph, start, target, callbacks);
  } catch (error) {
    if (error.message !== expected) throw error;
    return { events, error: [error.name, error.message] };
  }
  assert.equal(result.reason, expected, name);
  return { result, events };
}
