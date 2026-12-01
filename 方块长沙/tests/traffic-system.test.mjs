import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { prepareRoadSection, roadBandGeometry } from '../src/road-sections.mjs';
import { createSurfaceOpenings } from '../src/surface-openings.mjs';
import { carveSurfaceOpenings } from '../src/world.mjs';
import { compileTrafficRoad, createTrafficSystem, resolveTrafficLanes } from '../src/traffic-system.mjs';

const entry = { originX: 0, originZ: 0 };
const road = (sourceTags = {}, overrides = {}) => prepareRoadSection({
  id: '5', kind: 'primary', width: 10, sourceTags, sourceLength: 160, stations: [0, 160],
  points: [{ x: 0, y: 2, z: 0 }, { x: 0, y: 10, z: 160 }], ...overrides,
}, entry);
const top = r => roadBandGeometry(r, r.crossSection.bands[0], entry);

test('traffic resolves access, direction, lane allocation, and margins from the carriageway', () => {
  assert.equal(resolveTrafficLanes(road()).basis, 'visual-estimate');
  for (const value of ['yes', '1', true, '-1', 'no', '0', false]) {
    assert.ok(resolveTrafficLanes(road({ oneway: value })).lanes.length);
  }
  assert.equal(resolveTrafficLanes(road({ oneway: 'reversible' })).reason, 'direction');
  assert.equal(resolveTrafficLanes(road({}, { kind: 'primary_link' })).reason, 'direction');
  assert.equal(resolveTrafficLanes(road({ junction: 'roundabout' })).reason, 'direction');
  assert.equal(resolveTrafficLanes(road({ access: 'yes', motor_vehicle: 'destination' })).reason, 'motor-access');
  for (const overrides of [{ tunnel: true }, { kind: 'living_street' }, { areaSpine: true }, { kind: 'construction' }]) {
    assert.equal(resolveTrafficLanes(road({}, overrides)).reason, 'road-kind');
  }
  const odd = resolveTrafficLanes(road({ lanes: '3' })).lanes;
  assert.deepEqual(odd.map(l => l.direction), [-1, 1]);
  assert.ok(odd.every(l => Math.abs(l.offset) > 3 && l.width >= 2.75));
  const split = resolveTrafficLanes(road({ lanes: '4', 'lanes:forward': '2', 'lanes:backward': '1', 'lanes:both_ways': '1' }, { width: 12 })).lanes;
  assert.deepEqual(split.map(l => l.direction), [-1, 1, 1]);
  assert.equal(split[1].offset + split[1].width / 2, 6 - .15);
  assert.equal(resolveTrafficLanes(road({ lanes: '4' })).reason, 'lane-width');
  assert.equal(resolveTrafficLanes(road({ lanes: '2', 'lanes:forward': '2', 'lanes:backward': '1' })).reason, 'lane-count-conflict');
  const allowed = road({ access: 'private', motor_vehicle: 'yes' }, { walkable: false });
  assert.ok(resolveTrafficLanes(allowed).lanes.length);
  const geometry = top(allowed);
  assert.equal(compileTrafficRoad(entry, { ...allowed, stations: null }, geometry).reason, 'source-stations');
  geometry.dispose();
});

test('traffic uses the right side in all four directions including reverse one-way', () => {
  for (const [x, z] of [[160, 0], [-160, 0], [0, 160], [0, -160]]) {
    for (const oneway of ['no', '-1']) {
      const r = road({ oneway, lanes: '2' }, { points: [{ x: 0, y: 0, z: 0 }, { x, y: 0, z }] });
      const geometry = top(r);
      const fixture = { originX: -256, originZ: -256, terrain: { size: 512 } };
      geometry.translate(256, 0, 256);
      const compiled = compileTrafficRoad(fixture, r, geometry);
      assert.equal(compiled.lanes.length, 2);
      for (const lane of compiled.lanes.filter(l => l.index === 0)) {
        const p = lane.pieces[0].start;
        const offset = ((-z * p.x + x * p.z) / 160) * lane.direction;
        assert.ok(offset > 0 && offset < 4.85, JSON.stringify({ x, z, oneway, lane }));
      }
      geometry.dispose();
    }
  }
});

test('traffic reads independent ground and bridge caps and clips holes from continuous support', () => {
  const r = road({}, { points: [{ x: 30, y: 2, z: 0 }, { x: 30, y: 10, z: 160 }] });
  const geometry = top(r);
  const openings = createSurfaceOpenings([{ id: 'hole', layers: ['ground'], polygon: [[24, 79], [36, 79], [36, 81], [24, 81]] }]);
  const ground = carveSurfaceOpenings(geometry.clone(), entry, openings);
  const bridge = geometry.clone().translate(0, 14, 0);
  const g = compileTrafficRoad(entry, r, ground), b = compileTrafficRoad(entry, { ...r, id: '6', bridge: true }, bridge);
  assert.ok(g.lanes.every(l => l.pieces.every(p => p.end.s <= 79.001 || p.start.s >= 80.999)));
  assert.ok(b.lanes.every(l => l.pieces.some(p => p.start.s < 80 && p.end.s > 80)));
  assert.ok(Math.abs(b.lanes[0].pieces[0].start.y - g.lanes[0].pieces[0].start.y - 14) < 1e-5);

  const root = new THREE.Group(), traffic = createTrafficSystem({ worldRoot: root });
  traffic.register('tile', [g, b]);
  traffic.sync({ cameraWorld: { x: 30, z: 80 } });
  const body = root.getObjectByName('traffic-body'), matrix = new THREE.Matrix4();
  assert.ok(body.count > 4);
  for (let i = 0; i < body.count; i++) {
    body.getMatrixAt(i, matrix);
    for (const axial of [-.5, .5]) {
      const p = new THREE.Vector3(0, -.5, axial).applyMatrix4(matrix);
      const h = .05 * p.z + 2 + r.crossSection.bands[0].y + (p.y > 14 ? 14 : 0);
      assert.ok(Math.abs(p.y - h) <= .10);
      if (p.y < 14) assert.ok(p.z < 79 || p.z > 81);
    }
  }
  traffic.dispose();
  for (const surface of [geometry, ground, bridge]) surface.dispose();
});

test('traffic brakes for same-level pedestrians, retains stopped envelopes and resumes', t => {
  const r = road({ oneway:'yes', lanes:'1' }, {
    width:5, points:[{x:0,y:2,z:0},{x:0,y:2,z:160}],
  });
  const ground = top(r), bridge = ground.clone().translate(0,7,0);
  const traffic = createTrafficSystem({worldRoot:new THREE.Group()});
  t.after(()=>{traffic.dispose();ground.dispose();bridge.dispose();});
  traffic.register('tile',[compileTrafficRoad(entry,r,ground),
    compileTrafficRoad(entry,{...r,id:'bridge',bridge:true},bridge)]);
  const frame = (actors,dt=.05) => {
    traffic.update(dt,{yieldActors:actors});
    traffic.sync({cameraWorld:{x:0,z:80},renderOriginZ:73});
  };
  const atLevel = y => traffic.queryVehicleObstacles(0,80,y,80);
  const deckY=2+r.crossSection.bands[0].y;
  frame([],0);
  const lower = atLevel(deckY).find(v=>v.z>35&&v.z<100);
  const upper = atLevel(deckY+7).find(v=>v.z>35&&v.z<100);
  assert.ok(lower&&upper);
  for (const [car,other] of [[lower,upper],[upper,lower]]) {
    assert.ok(traffic.queryVehicleObstacles(car.x,car.z,car.roadY,0).some(v=>v.id===car.id));
    assert.ok(traffic.queryVehicleObstacles(car.x,car.z,other.roadY,0).every(v=>v.id!==car.id));
  }
  const pedestrian = {x:lower.x,y:lower.roadY,z:lower.z+14};
  const elevatedPedestrian = {x:upper.x,y:upper.roadY,z:upper.z+14};
  for (const [car,actor,other] of [[lower,pedestrian,upper],[upper,elevatedPedestrian,lower]]) {
    // A pedestrian on the opposite deck at the same XZ must have no effect.
    const isolated = {...actor,y:other.roadY};
    frame([isolated]);
    assert.equal(atLevel(car.roadY).find(v=>v.id===car.id).speed,9);
  }
  let slowing=false, stopped;
  for(let i=0;i<75;i++){
    frame([pedestrian,elevatedPedestrian]);
    const vehicle=atLevel(lower.roadY).find(v=>v.id===lower.id);
    assert.ok(vehicle);
    assert.ok(vehicle.z+vehicle.halfLength<pedestrian.z);
    slowing ||= vehicle.speed>0&&vehicle.speed<9&&vehicle.yielding;
    if(vehicle.speed===0)stopped=vehicle;
  }
  assert.ok(slowing&&stopped);
  assert.equal(stopped.state,'stopped');
  assert.ok(stopped.yielding&&stopped.halfWidth>0&&stopped.minY<stopped.maxY);
  assert.equal(atLevel(upper.roadY).find(v=>v.id===upper.id).state,'stopped');
  frame([]);
  const resumed=atLevel(lower.roadY).find(v=>v.id===lower.id);
  assert.ok(resumed.speed>0&&resumed.z>stopped.z);
});
