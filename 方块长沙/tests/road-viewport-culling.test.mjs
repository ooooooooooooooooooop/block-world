import test from 'node:test';
import assert from 'node:assert/strict';
import {createMapController} from '../src/app-map.mjs';

function createFixture(t, {roads = [], mapView = {cx: 0, cz: 0, scale: 1}, rect = {width: 200, height: 200}, publicAreaCatalog = null} = {}) {
  const frames = new Map();
  let serial = 0;

  function makeCanvas() {
    const node = {
      width: 0,
      height: 0,
      getBoundingClientRect: () => rect,
      strokeLog: [],
      images: [],
    };
    let currentPath = [];
    const ctx = new Proxy({
      canvas: node,
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      beginPath() { currentPath = []; },
      moveTo(x, y) { currentPath.push([x, y]); },
      lineTo(x, y) { currentPath.push([x, y]); },
      stroke() {
        node.strokeLog.push({
          strokeStyle: this.strokeStyle,
          lineWidth: this.lineWidth,
          lineCap: this.lineCap,
          lineJoin: this.lineJoin,
          points: currentPath.slice(),
        });
      },
      drawImage(image) { node.images.push(image); },
      measureText: s => ({width: String(s).length * 6}),
    }, {get: (obj, key) => obj[key] ?? (() => {})});
    node.getContext = () => ctx;
    return node;
  }

  const display = makeCanvas();
  for (const [name, value] of Object.entries({
    document: {hidden: false, createElement: makeCanvas},
    devicePixelRatio: 1,
    requestAnimationFrame: fn => { frames.set(++serial, fn); return serial; },
    cancelAnimationFrame: id => frames.delete(id),
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
    globalThis[name] = value;
  }

  const ui = {
    $: id => id === 'city-map' ? display : {hidden: true, textContent: '', getBoundingClientRect: () => ({width: 0, height: 0})},
    visible: id => id === 'map-panel',
    mapView: {...mapView},
    mapData: {bounds: {minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000}, boundary: [], water: [], roads},
    publicAreaCatalog,
    world: {getPublicElevatedAreaMap: () => [], getScenicRoutes: () => [], getMapPose: () => ({x: 0, z: 0, yaw: 0})},
    trail: {points: () => []},
    journey: {exploration: {current: () => null}},
    filteredPois: () => [],
    visited: new Set(),
  };

  const map = createMapController(ui);
  function tick() {
    assert.equal(frames.size, 1, 'expected exactly 1 queued animation frame');
    const [[id, fn]] = frames;
    frames.delete(id);
    fn();
  }
  return {ui, map, display, frames, tick, rect};
}

function roadStrokesOf(canvas) {
  // Terrain/compound strokes happen before road passes; road passes set lineCap='round'
  return canvas.strokeLog.filter(entry => entry.lineCap === 'round');
}

test('cross-viewport long segment is drawn while far outside road is culled', t => {
  const roads = [
    {id: 'cross', kind: 'motorway', points: [[-5000, 0], [5000, 0]]},
    {id: 'far', kind: 'primary', points: [[4000, 4000], [4500, 4500]]},
  ];
  const {ui, map, tick} = createFixture(t, {roads});
  map.drawMap();
  tick();
  const strokes = roadStrokesOf(ui.mapBase);
  // motorway produces Pass 1 casing (#d5a142) + Pass 2 fill (#f7d27d); far primary (#ffffff) must be culled
  assert.deepEqual(strokes.map(s => s.strokeStyle), ['#d5a142', '#f7d27d']);
  assert.deepEqual(strokes[0].points, [[-4900, 100], [5100, 100]]);
});

test('edge bridges (bridge:true and name regex) within stroke padding are kept', t => {
  // Viewport is 200x200 at scale=1, cx=0, cz=0 => world [-100, 100].
  // At scale=1, padPx = ceil(max(4.2*2.6, 2.8*2.6+1.8)/2) + 2 = 6 + 2 = 8 => world [-108, 108].
  const roads = [
    {id: 'b1', kind: 'residential', bridge: true, points: [[104, -10], [104, 10]]},
    {id: 'b2', kind: 'residential', name: '橘子洲大桥', points: [[-104, -10], [-104, 10]]},
    {id: 'b3', kind: 'residential', name: 'North Bridge', points: [[-10, 104], [10, 104]]},
    {id: 'outside', kind: 'motorway', bridge: true, points: [[200, -10], [200, 10]]},
  ];
  const {ui, map, tick} = createFixture(t, {roads});
  map.drawMap();
  tick();
  const strokes = roadStrokesOf(ui.mapBase);
  const bridgeBorders = strokes.filter(s => s.strokeStyle === '#9b9485');
  assert.equal(bridgeBorders.length, 3);
  // 3 bridges * (Pass 1 border + Pass 2 fill) = 6 strokes; outside motorway bridge is culled
  assert.equal(strokes.length, 6);
  assert.equal(strokes.some(s => s.strokeStyle === '#f7d27d'), false);
});

test('non-finite points are conservatively kept, empty/invalid points are culled, and {x,z} format works', t => {
  const roads = [
    {id: 'nan-pt', kind: 'motorway', points: [[NaN, 0], [5000, 5000]]},
    {id: 'inf-pt', kind: 'trunk', points: [[Infinity, 0], [5000, 5000]]},
    {id: 'empty', kind: 'primary', points: []},
    {id: 'null-pts', kind: 'primary', points: null},
    {id: 'obj-in', kind: 'secondary', points: [{x: -10, z: 0}, {x: 10, z: 0}]},
    {id: 'obj-out', kind: 'tertiary', points: [{x: 5000, z: 5000}, {x: 5100, z: 5100}]},
  ];
  const {ui, map, tick} = createFixture(t, {roads});
  map.drawMap();
  tick();
  const strokes = roadStrokesOf(ui.mapBase);
  // Kept: obj-in (rank 2: casing #d1ccc0 + fill #fcfbf7), inf-pt (rank 3: #c9b38c + #fdf3d6), nan-pt (rank 4: #d5a142 + #f7d27d)
  // Culled: empty, null-pts, obj-out
  assert.deepEqual(
    strokes.map(s => s.strokeStyle),
    ['#d1ccc0', '#c9b38c', '#d5a142', '#fcfbf7', '#fdf3d6', '#f7d27d'],
  );
});

test('non-positive or NaN scale disables culling and falls back to full draw', t => {
  const roads = [
    {id: 'far-a', kind: 'motorway', points: [[50000, 50000], [50100, 50100]]},
    {id: 'far-b', kind: 'primary', points: [[-50000, -50000], [-50100, -50100]]},
  ];
  for (const badScale of [0, -0.5, Number.NaN]) {
    const {ui, map, tick} = createFixture(t, {roads, mapView: {cx: 0, cz: 0, scale: badScale}});
    map.drawMap();
    tick();
    const strokes = roadStrokesOf(ui.mapBase);
    // Both far roads drawn when culling is disabled (note: scale < 0.007 filters only non-major, motorway/primary always pass)
    assert.equal(strokes.length, 4, `expected full draw for scale=${badScale}`);
    assert.ok(strokes.some(s => s.strokeStyle === '#f7d27d'));
    assert.ok(strokes.some(s => s.strokeStyle === '#ffffff'));
  }
});

test('same-viewport mapData, roads replacement, in-place roads.push, and publicAreaCatalog replacement all invalidate cache and pendingBase', t => {
  const initialRoads = [{id: 'r1', kind: 'motorway', points: [[-10, 0], [10, 0]]}];
  const {ui, map, tick} = createFixture(t, {roads: initialRoads});

  // Initial sync render
  map.drawMap();
  tick();
  const base1 = ui.mapBase;
  assert.equal(roadStrokesOf(base1).length, 2);

  // 1) Same-viewport ui.mapData replacement
  ui.mapData = {
    bounds: ui.mapData.bounds,
    boundary: [],
    water: [],
    roads: [{id: 'r2', kind: 'primary', points: [[-5, 0], [5, 0]]}],
  };
  map.drawMap();
  tick();
  const base2 = ui.mapBase;
  assert.notEqual(base2, base1);
  assert.deepEqual(roadStrokesOf(base2).map(s => s.strokeStyle), ['#c8c2b5', '#ffffff']);

  // 2) Same-viewport ui.mapData.roads array replacement
  ui.mapData.roads = [{id: 'r3', kind: 'secondary', points: [[-5, 0], [5, 0]]}];
  map.drawMap();
  tick();
  const base3 = ui.mapBase;
  assert.notEqual(base3, base2);
  assert.deepEqual(roadStrokesOf(base3).map(s => s.strokeStyle), ['#d1ccc0', '#fcfbf7']);

  // 3) Same-viewport in-place roads.push (same array reference, changed length)
  ui.mapData.roads.push({id: 'r4', kind: 'motorway', points: [[-8, 5], [8, 5]]});
  map.drawMap();
  tick();
  const base4 = ui.mapBase;
  assert.notEqual(base4, base3);
  assert.deepEqual(roadStrokesOf(base4).map(s => s.strokeStyle), ['#d1ccc0', '#d5a142', '#fcfbf7', '#f7d27d']);

  // 4) Same-viewport ui.publicAreaCatalog replacement (filters out r4)
  ui.publicAreaCatalog = {areaIds: ['r4'], chunks: {}};
  map.drawMap();
  tick();
  const base5 = ui.mapBase;
  assert.notEqual(base5, base4);
  assert.deepEqual(roadStrokesOf(base5).map(s => s.strokeStyle), ['#d1ccc0', '#fcfbf7']);

  // 5) Pending base (>= 1000 visible roads) must not be reused if roads are mutated in-place before tick 2
  const bigRoads = Array.from({length: 1005}, (_, i) => ({
    id: `big-${i}`,
    kind: 'tertiary',
    points: [[-20, (i % 40) - 20], [20, (i % 40) - 20]],
  }));
  ui.publicAreaCatalog = null;
  ui.mapData.roads = bigRoads;
  map.drawMap();
  tick(); // Creates pendingBase for 1005 roads and queues tick 2
  assert.equal(ui.mapBase, base5, 'pendingBase has not finished yet');

  // Mutate roads in-place before tick 2 runs -> stale pendingBase must be discarded
  bigRoads.push({id: 'added-during-pending', kind: 'motorway', points: [[-10, 0], [10, 0]]});
  tick(); // Discards stale pendingBase, creates fresh pendingBase for 1006 roads, queues tick 3
  assert.equal(ui.mapBase, base5, 'stale pendingBase must be discarded, not committed');
  tick(); // Completes fresh pendingBase with 1006 roads including the newly pushed motorway
  assert.notEqual(ui.mapBase, base5);
  const finalStrokes = roadStrokesOf(ui.mapBase);
  assert.ok(finalStrokes.some(s => s.strokeStyle === '#f7d27d'), 'newly pushed motorway must be present in final base');
  assert.equal(finalStrokes.length, 1005 + 2);
});

test('road rank order and Pass 1 / Pass 2 order are preserved', t => {
  const roads = [
    {id: 'm', kind: 'motorway', points: [[-10, 0], [10, 0]]},
    {id: 'res', kind: 'residential', points: [[-10, 2], [10, 2]]},
    {id: 'sec', kind: 'secondary', points: [[-10, 4], [10, 4]]},
    {id: 'ter', kind: 'tertiary', points: [[-10, 6], [10, 6]]},
    {id: 'pri', kind: 'primary', points: [[-10, 8], [10, 8]]},
  ];
  const {ui, map, tick} = createFixture(t, {roads});
  map.drawMap();
  tick();
  const strokes = roadStrokesOf(ui.mapBase);
  // Rank order: residential(0), tertiary(1), secondary(2), primary(3), motorway(4)
  // Pass 1 (casings for rank 2,3,4): #d1ccc0, #c8c2b5, #d5a142
  // Pass 2 (fills for rank 0,1,2,3,4): #f6f3eb, #faf8f2, #fcfbf7, #ffffff, #f7d27d
  assert.deepEqual(
    strokes.map(s => s.strokeStyle),
    ['#d1ccc0', '#c8c2b5', '#d5a142', '#f6f3eb', '#faf8f2', '#fcfbf7', '#ffffff', '#f7d27d'],
  );
});

test('sync branch (< 1000 visible roads) completes in 1 tick while async branch (>= 1000) uses preview + final frame', t => {
  // 999 visible + 200 far-out => visibleRoads = 999 (< 1000) => synchronous completion in 1 tick
  const syncRoads = [
    ...Array.from({length: 999}, (_, i) => ({id: `in-${i}`, kind: 'tertiary', points: [[-10, 0], [10, 0]]})),
    ...Array.from({length: 200}, (_, i) => ({id: `out-${i}`, kind: 'motorway', points: [[9000, 9000 + i], [9100, 9000 + i]]})),
  ];
  const syncFx = createFixture(t, {roads: syncRoads});
  syncFx.map.drawMap();
  syncFx.tick();
  assert.ok(syncFx.ui.mapBase, '< 1000 visible roads should complete synchronously on tick 1');
  assert.equal(syncFx.frames.size, 0, 'no follow-up frame should be scheduled');
  assert.equal(roadStrokesOf(syncFx.ui.mapBase).length, 999);

  // 1000 visible (1 motorway + 999 tertiary) => preview on tick 1, complete on tick 2
  const asyncRoads = [
    {id: 'hw', kind: 'motorway', points: [[-10, 0], [10, 0]]},
    ...Array.from({length: 999}, (_, i) => ({id: `in-${i}`, kind: 'tertiary', points: [[-10, 0], [10, 0]]})),
  ];
  const asyncFx = createFixture(t, {roads: asyncRoads});
  asyncFx.map.drawMap();
  asyncFx.tick();
  assert.equal(asyncFx.ui.mapBase, undefined, '>= 1000 visible roads should defer completion to tick 2');
  assert.equal(asyncFx.frames.size, 1, 'follow-up frame should be scheduled');
  assert.ok(asyncFx.display.strokeLog.some(s => s.strokeStyle === '#f7d27d'), 'preview should draw rank >= 3 motorway on display');
  asyncFx.tick();
  assert.ok(asyncFx.ui.mapBase, 'tick 2 should commit completed base');
  assert.equal(asyncFx.frames.size, 0);
  assert.equal(roadStrokesOf(asyncFx.ui.mapBase).length, 1001); // 1 motorway casing + 1000 fills
});
