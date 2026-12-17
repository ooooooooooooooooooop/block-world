import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createCityClouds} from '../src/city-clouds.mjs';
import {CITY_LIGHTING} from '../src/city-lighting.mjs';
import {createCityWater} from '../src/city-water.mjs';
import {createHeightRiverFog} from '../src/height-river-fog.mjs';
import {allowsMotorMarkings, roadCrossSection} from '../src/road-sections.mjs';
import {environmentParts, resolveEnvironmentObject} from '../src/environment-objects.mjs';
import {createWorld, disposeTree, sampleBaseTerrain} from '../src/world.mjs';
import {createWuyiKit} from '../src/wuyi.mjs';
import {compoundRoadProfile} from '../src/scenic-compounds.mjs';
import {file, fixture, rendererFactory} from './helpers/city-route-world.mjs';

const read = path => JSON.parse(readFileSync(file(path)));
const waterBodies = read('data/water-bodies.json');

test('the adjoining Taiping foundation closes the former sky rays from the historic street', async t => {
  const {options} = fixture(t);
  let scene, camera;
  const world = await createWorld({
    ...options, waterBodies, canvas: {...options.canvas, width: 1280, height: 720,
      ownerDocument: {defaultView: {innerWidth: 1280, innerHeight: 720}}},
    rendererFactory: () => ({...rendererFactory(), render(s, c) { scene = s; camera = c; }}),
  });
  t.after(world.dispose);
  world.setCameraMode('first');
  const pose = {x: -3305.1, z: 317, yaw: Math.PI, pitch: .02};
  assert.ok(await world.restore(pose));
  for (let i = 0; i < 200 && world.getState().loading; i++) {
    await new Promise(resolve => setImmediate(resolve));
    world.pumpStreaming();
  }
  assert.equal(world.getState().loading, false);
  assert.ok(Math.abs(world.getState().y - 47.996428843513485) < .001);
  world.render();
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const meshes = [];
  scene.traverseVisible(object => {
    if (object.isMesh && object.name !== 'city-sky' && object !== scene.getObjectByName('city-voxel-clouds')) meshes.push(object);
  });
  const assertFoundation = (x, y) => {
    const ray = new THREE.Raycaster();
    ray.layers.enable(31); // Source geometry retained by scenic render batches.
    ray.setFromCamera(new THREE.Vector2(x / 640 - 1, 1 - y / 360), camera);
    const hit = ray.intersectObjects(meshes, false)[0];
    assert.ok(hit?.distance < 32, `masonry closes the former sky ray at ${x},${y}`);
    assert.ok(Math.abs(hit.face.normal.y) < .1, 'the closure is a vertical foundation face');
  };
  for (const [x, y] of [[55, 425], [67, 489], [145, 520], [200, 525], [226, 523]]) assertFoundation(x,y);
  assert.ok(await world.restore({x:-3304.71853,z:313.25317,yaw:3.09954,pitch:0}));
  world.render();
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  for (const [x,y] of [[5,390],[30,385],[70,390],[125,402],[80,430]]) assertFoundation(x,y);
});

test('the Wuyi decorator emits dashes for the arterial and none for the two historic alleys', t => {
  fixture(t);
  const kit = createWuyiKit();
  const chunk = read('data/chunks/-4_0.json');
  const ids = ['445814171', '542992631', '86424381'];
  const entry = {
    key:chunk.key, originX:chunk.ix*1024, originZ:chunk.iz*1024, terrain:chunk.terrain,
    group:new THREE.Group(), roads:chunk.roads.filter(road => ids.includes(road.id))
      .map(compoundRoadProfile).map(road => ({
        ...road, points:road.points.map(([x,y,z]) => ({x,y,z})),
      })),
  };
  try {
    const root = kit.decorate(entry, chunk, sampleBaseTerrain);
    const sources = new Set();
    root.traverse(object => {
      if (object.name === 'motor-lane-dash') sources.add(object.userData.roadSourceKey);
    });
    assert.deepEqual([...sources], ['way/86424381']);
  } finally {
    disposeTree(entry.group);
    kit.dispose();
  }
});

test('only motor carriageways qualify for dashed markings', () => {
  const tagged = (kind, extra = {}) => ({kind, width: 7, sourceTags: {highway:kind, ...extra}});
  for (const kind of ['pedestrian', 'footway', 'steps', 'path', 'cycleway', 'plaza'])
    assert.equal(allowsMotorMarkings(tagged(kind, {surface: 'sett'})), false);
  assert.equal(allowsMotorMarkings({...tagged('residential'), areaSpine: true}), false);
  assert.equal(allowsMotorMarkings(tagged('service', {motor_vehicle: 'no'})), false);
  const arterial = tagged('secondary');
  assert.equal(allowsMotorMarkings({...arterial, crossSection: roadCrossSection(arterial)}), true);
  assert.equal(allowsMotorMarkings({...arterial, crossSection:{bands:[{min:-5,max:5}]}}), true);
  assert.equal(allowsMotorMarkings(tagged('residential', {surface: 'cobblestone'})), true);
});

test('water octaves have distinct directions and keep the fog, reflection and numeric guards', t => {
  const material = new THREE.MeshLambertMaterial();
  const water = createCityWater({material});
  const fog = createHeightRiverFog(waterBodies);
  fog.attach(new THREE.Mesh(undefined, material));
  t.after(() => {fog.dispose(); water.dispose();});
  for (const [tier, layers] of [['low', 1], ['medium', 2], ['high', 3]]) {
    water.setQuality(tier);
    const shader = {...THREE.ShaderLib.lambert, uniforms:{}};
    material.onBeforeCompile(shader);
    const source = shader.fragmentShader;
    const dirs = [...source.matchAll(/vec2 wDir[123] = normalize\(vec2\(([-.\d]+), ([-.\d]+)\)\)/g)]
      .map(([, x, z]) => [Number(x), Number(z)]);
    assert.equal(dirs.length, layers);
    dirs.forEach(([x,z], i) => dirs.slice(0, i).forEach(([u,v]) =>
      assert.ok(Math.abs(x*v-z*u) > .2 && Math.abs(x*u+z*v) > .15)));
    assert.match(source, /dot\(wWarped, wMicroDir\)/);
    assert.match(source, /smoothstep\(75\.0, 420\.0, length\(wViewVec\)\)/);
    assert.match(source, /wSpec \* wSparkle/);
    assert.match(source, /wHalfVec \/ max\(length\(wHalfVec\), 1e-4\)/);
    assert.match(source, /wViewVec \/ max\(length\(wViewVec\), 1e-4\)/);
    assert.match(source, /max\(diffuse, vec3\(1e-4\)\)/);
    assert.match(source, /uCityFogStrength/);
    assert.equal(source.includes('uArchRibbonCount'), tier !== 'low');
  }
});

test('clouds have stepped tiers in one instance batch and night fill keeps a day/night range', () => {
  const scene = new THREE.Scene();
  const clouds = createCityClouds(scene, {cloudCount:3});
  try {
    assert.deepEqual(scene.children, [clouds.mesh]);
    assert.ok(clouds.mesh.isInstancedMesh);
    const transform = new THREE.Matrix4();
    const tiers = new Set();
    const {scale} = new THREE.Object3D();
    for (let i = 0; i < clouds.mesh.count; ++i) {
      clouds.mesh.getMatrixAt(i, transform);
      tiers.add(scale.setFromMatrixScale(transform).y.toFixed(2));
    }
    assert.ok(clouds.mesh.count >= 30 && tiers.size >= 6);
    clouds.setTime('sunset');
    const sunset = clouds.mesh.material.emissive.clone();
    clouds.setTime('night');
    assert.ok(sunset.r > sunset.b);
    assert.ok(clouds.mesh.material.emissive.b > clouds.mesh.material.emissive.r);
    assert.ok(CITY_LIGHTING.night.hemi > 0 && CITY_LIGHTING.night.hemi < CITY_LIGHTING.day.hemi);
    assert.ok(CITY_LIGHTING.night.fill > CITY_LIGHTING.day.fill && CITY_LIGHTING.night.key < CITY_LIGHTING.day.key / 4);
  } finally {clouds.dispose();}
  assert.equal(scene.children.length, 0);
});

test('voxel trim uses the source trunk and lamp batches with physical solids preserved', () => {
  const tree = resolveEnvironmentObject({id:'tree', kind:'tree', profile:'plaza-tree', x:0, y:0, z:0});
  const lamp = resolveEnvironmentObject({id:'lamp', kind:'lamp', profile:'path-light', x:0, y:0, z:0});
  const treeParts = environmentParts(tree), lampParts = environmentParts(lamp);
  const roots = treeParts.filter(p => p.detailOf === 0);
  assert.equal(roots.length, 6);
  assert.ok(roots.every(p => p.role === 'bark' && !p.solid));
  assert.equal(treeParts.filter(p => p.role === 'wood' && p.solid).length, 3);
  assert.equal(lampParts.filter(p => p.solid).length, 1);
  assert.ok(lampParts.filter(p => p.detailOf === 0).length >= 7);
  assert.equal(lampParts.filter(p => p.role === 'light').length, 1);
});

test('ten world disposals release voxel cloud and environment batches, surfaces and renderer exactly once', async t => {
  const {options} = fixture(t);
  const origin = {lon:113, lat:28.2};
  const chunk = {key:'0_0', ix:0, iz:0, terrain:{size:128, resolution:17, heights:Array(289).fill(32)}};
  const manifest = {
    schemaVersion:1, origin, chunkSize:128, start:{x:64,z:64}, chunks:{'0_0':chunk},
    environmentObjects:{sourceSha256:'fixture',boundarySha256:'fixture'}, productionScope:{boundarySha256:'fixture'},
  };
  const environmentObjects = {
    schemaVersion:1, units:'metres', sourceSha256:'fixture', boundarySha256:'fixture', origin,
    activeChunkKeys:['0_0'], byChunk:{'0_0':['node/1','node/2']}, counts:{tree:1,lamp:1,bench:0,guidepost:0},
    objects:[
      {id:'node/1',kind:'tree',x:72,z:55,chunkKey:'0_0',source:{url:'https://example.test/tree'}},
      {id:'node/2',kind:'lamp',x:76,z:52,chunkKey:'0_0',source:{url:'https://example.test/lamp'}},
    ],
  };
  for (let round = 0; round < 10; round++) {
    let scene, rendererDisposals = 0;
    const world = await createWorld({canvas:options.canvas, manifest, environmentObjects, waterBodies,
      sourceModelFactory:options.sourceModelFactory,
      rendererFactory:()=>({...rendererFactory(),render(s){scene=s;},dispose(){rendererDisposals++;}}),
    });
    try {
      world.render();
      const cloud = scene.getObjectByName('city-voxel-clouds');
      const bark = scene.getObjectByName('environment-bark');
      const iron = scene.getObjectByName('environment-metal');
      const glass = scene.getObjectByName('environment-light');
      assert.ok([cloud,bark,iron,glass].every(mesh=>mesh?.isInstancedMesh));
      assert.equal(bark.material.map.userData.pixelSurface, 'bark');
      assert.equal(iron.material.map.userData.pixelSurface, 'iron');
      world.setTime('day');
      const dayGlow = glass.material.emissiveIntensity;
      const pointLights = () => {let count=0;scene.traverse(object=>{count+=Number(Boolean(object.isPointLight));});return count;};
      const dayLights = pointLights();
      world.setTime('night');
      world.render();
      assert.equal(pointLights(), dayLights);
      assert.ok(glass.material.emissiveIntensity > dayGlow);
      const resources = new Map();
      for (const mesh of [cloud,bark,iron,glass]) {
        for (const resource of [mesh,mesh.geometry,mesh.material,mesh.material.map].filter(Boolean)) {
          if (resources.has(resource)) continue;
          resources.set(resource, 0);
          resource.addEventListener('dispose', ()=>resources.set(resource,resources.get(resource)+1));
        }
      }
      world.dispose();
      world.dispose();
      assert.equal(rendererDisposals, 1);
      assert.ok([...resources.values()].every(count=>count===1), `round ${round+1}`);
    } finally {world.dispose();}
  }
});

