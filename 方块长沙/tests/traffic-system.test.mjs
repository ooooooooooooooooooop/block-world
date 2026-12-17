import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { prepareRoadSection, roadBandGeometry } from '../src/road-sections.mjs';
import { createSurfaceOpenings } from '../src/surface-openings.mjs';
import { carveSurfaceOpenings } from '../src/world.mjs';
import { compileTrafficRoad, createTrafficSystem, resolveTrafficLanes } from '../src/traffic-system.mjs';
import { VEHICLE_MODELS, vehicleParts } from '../src/voxel-vehicles.mjs';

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

test('each packed vehicle model matches its road pose, finished roof, wheels and collision envelope', t => {
  const r=road({oneway:'yes',lanes:'1'},{width:4, sourceLength:3000,stations:[0,3000],
    points:[{x:0,y:0,z:0},{x:0,y:0,z:3000}]});
  const cap=top(r), root=new THREE.Group(), traffic=createTrafficSystem({worldRoot:root,quality:'high'});
  t.after(()=>{traffic.dispose();cap.dispose();});
  traffic.register('test',[compileTrafficRoad(entry,r,cap)]);
  const names=Object.keys(VEHICLE_MODELS), seen=new Set();
  const batches=['traffic-body','traffic-cabin'].map(name=>root.getObjectByName(name));
  const matrix=new THREE.Matrix4(),p=new THREE.Vector3();
  for(let z=300;z<3000 && seen.size<names.length;z+=600){
    traffic.sync({cameraWorld:{x:0,z}});
    for(let i=0;i<batches[0].count;i++){
      const model=batches[0].geometry.attributes.vehicleModel.getX(i),type=names[model];
      if(seen.has(type))continue;
      seen.add(type);
      const dims=VEHICLE_MODELS[type],parts=vehicleParts(type),roof=parts.find(p=>p.role==='roof');
      assert.ok(Math.abs(roof.y+roof.sy/2-dims.height)<1e-8);
      batches[0].getMatrixAt(i,matrix);
      const centre=p.set(0,-.5,0).applyMatrix4(matrix).clone();
      const [obstacle]=traffic.queryVehicleObstacles(centre.x,centre.z,centre.y,0);
      assert.equal(obstacle.type,type);
      const box=new THREE.Box3();
      for(const batch of batches){
        const packed=batch.geometry.attributes['variantPosition'+model];
        batch.getMatrixAt(i,matrix);
        for(let j=0;j<packed.count;j++)box.expandByPoint(p.fromBufferAttribute(packed,j).applyMatrix4(matrix));
      }
      assert.ok(Math.abs(box.min.y-obstacle.roadY-.018)<1e-5);
      assert.ok(Math.abs(box.max.y-obstacle.maxY)<1e-5);
      assert.ok(Math.abs(box.max.x-centre.x-obstacle.halfWidth)<1e-5);
      assert.ok(Math.abs(box.max.z-centre.z-obstacle.halfLength)<1e-5);
      assert.ok(obstacle.halfWidth<resolveTrafficLanes(r).lanes[0].width/2);
    }
  }
  assert.deepEqual([...seen].sort(),names.sort());
});

test('a low bridge underside excludes a city bus and a higher copy admits it without moving the road', t => {
  const lower=road({oneway:'yes',lanes:'1'},{width:4,sourceLength:3000,stations:[0,3000],
    points:[{x:0,y:0,z:0},{x:0,y:0,z:3000}]});
  const cap=top(lower), traffic=createTrafficSystem({worldRoot:new THREE.Group(),quality:'high'});
  t.after(()=>{traffic.dispose();cap.dispose();});
  const ground=compileTrafficRoad(entry,lower,cap);
  traffic.register('ground',[ground]);
  const groundY=ground.lanes[0].pieces[0].start.y;
  const frame=z=>traffic.sync({cameraWorld:{x:0,z}});
  const near=(z,radius)=>traffic.queryVehicleObstacles(0,z,groundY,radius);
  let bus;
  for(let z=300;z<3000&&!bus;z+=600){
    frame(z);
    bus=near(z,250).find(v=>v.type==='bus');
  }
  assert.ok(bus);
  for(const [y,admitted] of [[3,false],[5,true]]){
    const crossing=road({access:'private'},{id:'overpass',bridge:true,width:8,
      sourceLength:80,stations:[0,80],points:[{x:-40,y,z:bus.z},{x:40,y,z:bus.z}]});
    const deck=top(crossing);
    const compiled=compileTrafficRoad(entry,crossing,deck);
    assert.equal(compiled.reason,'motor-access');
    traffic.register('overpass',[compiled]);
    frame(bus.z);
    assert.equal(near(bus.z,8).some(v=>v.id===bus.id),admitted);
    deck.dispose();
  }
});
