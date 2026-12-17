import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
  AMBIENT_DECORATION_USER_DATA,
  LAMP_HDR_INTENSITY,
  createAmbientCityLifeLayer,
} from '../src/ambient-city-life.mjs';

// Simulated H1 aerial scene around Orange Isle Bridge (橘子洲大桥) + East/West riverfront arterials
// and riverside/Wuyi plaza zones, positioned inside the 360m ~ 1500m far-field band from H1 camera.
function buildH1Scenario() {
  const h1Camera = new THREE.Vector3(-4200, 185, 620);

  // Orange Isle Bridge east-west 4-lane deck (~1.1 km long, ~560m..1250m from H1 camera)
  const bridgeLanes = [
    {
      id: 'orange-bridge-main',
      lanes: 4,
      laneWidth: 3.5,
      roadKind: 'bridge',
      points: [
        [-4750, 18, 0],
        [-4300, 21, 0],
        [-3850, 21, 0],
        [-3400, 16, 0],
      ],
    },
  ];

  // East & West riverbank arterial roads + Wuyi Avenue
  const roadPolylines = [
    {
      id: 'xiangjiang-east-arterial',
      lanes: 4,
      laneWidth: 3.4,
      roadKind: 'primary',
      points: [
        [-3420, 4, -550],
        [-3420, 4, 0],
        [-3420, 4, 600],
      ],
    },
    {
      id: 'xiaoxiang-west-arterial',
      lanes: 4,
      laneWidth: 3.4,
      roadKind: 'primary',
      points: [
        [-4780, 4, -500],
        [-4780, 4, 50],
        [-4780, 4, 650],
      ],
    },
    {
      id: 'wuyi-avenue-far',
      lanes: 4,
      laneWidth: 3.4,
      roadKind: 'trunk',
      points: [
        [-3400, 5, 10],
        [-3050, 5, 10],
        [-2850, 5, 10],
      ],
    },
  ];

  // Orange Isle riverside plaza, Wuyi commercial sidewalk, and crosswalk
  const plazaZones = [
    {
      id: 'orange-isle-riverside-plaza',
      kind: 'riverside',
      center: [-4220, 3, -60],
      radius: 35,
      count: 42,
    },
    {
      id: 'wuyi-commercial-sidewalk',
      kind: 'sidewalk',
      points: [
        [-3360, 5, -120],
        [-3360, 5, 160],
      ],
      width: 6,
      count: 36,
    },
    {
      id: 'wuyi-crosswalk',
      kind: 'crosswalk',
      points: [
        [-3405, 5, 18],
        [-3385, 5, 18],
      ],
      width: 5,
      count: 14,
    },
  ];

  return { h1Camera, bridgeLanes, roadPolylines, plazaZones };
}

test('H1 aerial view renders >= 40 vehicles with <= 3 total draw calls (<= 2 vehicle, <= 1 crowd)', () => {
  const { h1Camera, bridgeLanes, roadPolylines, plazaZones } = buildH1Scenario();
  const layer = createAmbientCityLifeLayer({
    roadPolylines,
    bridgeLanes,
    plazaZones,
    qualityTier: 'high',
    deterministicSeed: 20261214,
  });

  try {
    layer.setDeterministicTime(18.5);
    const frame = layer.update(0, { cameraPosition: h1Camera, hour: 15.0 });
    const stats = layer.getStats();

    assert.ok(frame.visibleVehicles >= 40, `Expected >= 40 visible vehicles in H1 view, got ${frame.visibleVehicles}`);
    assert.ok(frame.visiblePedestrians > 0, `Expected visible plaza/riverside pedestrians, got ${frame.visiblePedestrians}`);
    assert.ok(frame.vehicleDrawCalls <= 2, `Vehicle draw calls must be <= 2, got ${frame.vehicleDrawCalls}`);
    assert.ok(frame.crowdDrawCalls <= 1, `Crowd draw calls must be <= 1, got ${frame.crowdDrawCalls}`);
    assert.ok(frame.drawCalls <= 3, `Total draw calls must be <= 3, got ${frame.drawCalls}`);

    // All 3 vehicle archetypes (bus, taxi, sedan) are populated
    assert.ok(stats.vehicleBreakdown.bus > 0, 'Expected city bus instances');
    assert.ok(stats.vehicleBreakdown.taxi > 0, 'Expected Changsha taxi instances');
    assert.ok(stats.vehicleBreakdown.sedan > 0, 'Expected modern sedan instances');

    // Count actual rendered meshes in root
    let meshCount = 0;
    layer.root.traverse(obj => {
      if (obj.isMesh) meshCount++;
    });
    assert.ok(meshCount <= 3, `Expected <= 3 meshes in scene graph, got ${meshCount}`);
  } finally {
    layer.dispose();
  }
});

test('setDeterministicTime produces bit-for-bit identical instance matrices across repeated updates', () => {
  const { h1Camera, bridgeLanes, roadPolylines, plazaZones } = buildH1Scenario();
  const layer = createAmbientCityLifeLayer({
    roadPolylines,
    bridgeLanes,
    plazaZones,
    qualityTier: 'high',
    deterministicSeed: 777123,
  });

  try {
    layer.setDeterministicTime(42.25);
    const first = layer.update(0.016, { cameraPosition: h1Camera, hour: 21.0 });
    const vMat1 = new Float32Array(layer.vehicleMesh.instanceMatrix.array.subarray(0, first.visibleVehicles * 16));
    const cMat1 = new Float32Array(layer.crowdMesh.instanceMatrix.array.subarray(0, first.visiblePedestrians * 16));

    // Advance freely to another timestamp, then freeze back to 42.25
    layer.setDeterministicTime(null);
    layer.update(12.5, { cameraPosition: h1Camera, hour: 21.0 });
    layer.setDeterministicTime(42.25);
    const second = layer.update(0.033, { cameraPosition: h1Camera, hour: 21.0 });
    const vMat2 = new Float32Array(layer.vehicleMesh.instanceMatrix.array.subarray(0, second.visibleVehicles * 16));
    const cMat2 = new Float32Array(layer.crowdMesh.instanceMatrix.array.subarray(0, second.visiblePedestrians * 16));

    assert.equal(first.visibleVehicles, second.visibleVehicles);
    assert.equal(first.visiblePedestrians, second.visiblePedestrians);
    assert.deepEqual(
      new Uint32Array(vMat1.buffer),
      new Uint32Array(vMat2.buffer),
      'Vehicle instance matrices must be bit-for-bit identical at frozen deterministic time',
    );
    assert.deepEqual(
      new Uint32Array(cMat1.buffer),
      new Uint32Array(cMat2.buffer),
      'Crowd instance matrices must be bit-for-bit identical at frozen deterministic time',
    );
  } finally {
    layer.dispose();
  }
});

test('nearCutoff (360m) and farCutoff (1500m) enforce zero overlap with near-field traffic and NPCs', () => {
  const layer = createAmbientCityLifeLayer({
    roadPolylines: [
      {
        id: 'near-road',
        lanes: 2,
        points: [[0, 0, -50], [0, 0, 50]],
      },
      {
        id: 'mid-band-road',
        lanes: 2,
        points: [[600, 0, -120], [600, 0, 120]],
      },
      {
        id: 'too-far-road',
        lanes: 2,
        points: [[2000, 0, -100], [2000, 0, 100]],
      },
    ],
    plazaZones: [
      { id: 'near-plaza', center: [20, 0, 20], radius: 15, count: 12 },
      { id: 'mid-plaza', center: [620, 0, 0], radius: 15, count: 12 },
      { id: 'too-far-plaza', center: [2100, 0, 0], radius: 15, count: 12 },
    ],
    nearCutoff: 360,
    farCutoff: 1500,
    qualityTier: 'high',
    deterministicSeed: 42,
  });

  try {
    const viewer = new THREE.Vector3(0, 10, 0);
    layer.setDeterministicTime(5.0);
    const frame = layer.update(0, { cameraPosition: viewer, hour: 12 });

    assert.ok(frame.visibleVehicles > 0, 'Vehicles inside 360m..1500m band must be visible');
    assert.ok(frame.visiblePedestrians > 0, 'Pedestrians inside 360m..1500m band must be visible');

    // Every active vehicle and pedestrian matrix translation must lie strictly within (360, 1500)
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    for (let i = 0; i < layer.vehicleMesh.count; i++) {
      layer.vehicleMesh.getMatrixAt(i, mat);
      pos.setFromMatrixPosition(mat);
      const d = Math.hypot(pos.x - viewer.x, pos.z - viewer.z);
      assert.ok(d > 360 && d < 1500, `Vehicle ${i} distance ${d.toFixed(1)}m violated (360, 1500) band`);
    }
    for (let i = 0; i < layer.crowdMesh.count; i++) {
      layer.crowdMesh.getMatrixAt(i, mat);
      pos.setFromMatrixPosition(mat);
      const d = Math.hypot(pos.x - viewer.x, pos.z - viewer.z);
      assert.ok(d > 360 && d < 1500, `Pedestrian ${i} distance ${d.toFixed(1)}m violated (360, 1500) band`);
    }
  } finally {
    layer.dispose();
  }
});

test('missing or non-finite viewer position conservatively hides vehicles and crowd (zero near-field leakage)', () => {
  const layer = createAmbientCityLifeLayer({
    roadPolylines: [
      {
        id: 'near-0-200m-road',
        lanes: 4,
        points: [[0, 0, -180], [0, 0, 180]],
      },
      {
        id: 'far-band-road',
        lanes: 4,
        points: [[650, 0, -250], [650, 0, 250]],
      },
    ],
    plazaZones: [
      { id: 'near-0-200m-plaza', center: [60, 0, 40], radius: 25, count: 24 },
      { id: 'far-band-plaza', center: [680, 0, 0], radius: 25, count: 24 },
    ],
    nearCutoff: 360,
    farCutoff: 1500,
    qualityTier: 'high',
    deterministicSeed: 20261217,
  });

  try {
    layer.setDeterministicTime(10.0);

    // Baseline: valid viewer shows far-band instances only
    const validViewer = new THREE.Vector3(0, 15, 0);
    const baseline = layer.update(0, { cameraPosition: validViewer, hour: 15 });
    assert.ok(baseline.visibleVehicles > 0, 'Baseline valid viewer must render far-band vehicles');
    assert.ok(baseline.visiblePedestrians > 0, 'Baseline valid viewer must render far-band crowd');
    assert.equal(layer.vehicleMesh.visible, true);
    assert.equal(layer.crowdMesh.visible, true);

    const invalidContexts = [
      { label: 'undefined frameContext', ctx: undefined },
      { label: 'missing viewer fields', ctx: { hour: 15 } },
      { label: 'null cameraPosition', ctx: { cameraPosition: null, hour: 15 } },
      { label: 'NaN x in Vector3', ctx: { cameraPosition: new THREE.Vector3(NaN, 15, 0), hour: 15 } },
      { label: 'NaN y in Vector3', ctx: { cameraPosition: new THREE.Vector3(0, NaN, 0), hour: 15 } },
      { label: 'Infinity z in Vector3', ctx: { cameraPosition: new THREE.Vector3(0, 15, Infinity), hour: 15 } },
      { label: '-Infinity z in array cameraPos', ctx: { cameraPos: [0, 15, -Infinity], hour: 15 } },
      { label: 'NaN z in plain object', ctx: { cameraPosition: { x: 0, z: NaN }, hour: 15 } },
    ];

    for (const { label, ctx } of invalidContexts) {
      const frame = ctx === undefined ? layer.update(0) : layer.update(0, ctx);
      const stats = layer.getStats();
      assert.equal(frame.visibleVehicles, 0, `${label}: visibleVehicles must be 0`);
      assert.equal(frame.visiblePedestrians, 0, `${label}: visiblePedestrians must be 0`);
      assert.equal(frame.drawCalls, 0, `${label}: drawCalls must be 0`);
      assert.equal(frame.vehicleDrawCalls, 0, `${label}: vehicleDrawCalls must be 0`);
      assert.equal(frame.crowdDrawCalls, 0, `${label}: crowdDrawCalls must be 0`);
      assert.equal(layer.vehicleMesh.visible, false, `${label}: vehicleMesh.visible must be false`);
      assert.equal(layer.vehicleMesh.count, 0, `${label}: vehicleMesh.count must be 0`);
      assert.equal(layer.crowdMesh.visible, false, `${label}: crowdMesh.visible must be false`);
      assert.equal(layer.crowdMesh.count, 0, `${label}: crowdMesh.count must be 0`);
      assert.equal(stats.visibleVehicles, 0, `${label}: stats.visibleVehicles must be 0`);
      assert.equal(stats.visiblePedestrians, 0, `${label}: stats.visiblePedestrians must be 0`);
    }

    // Recovery: valid viewer restores far-band visibility cleanly
    const recovered = layer.update(0, { cameraPosition: validViewer, hour: 15 });
    assert.equal(recovered.visibleVehicles, baseline.visibleVehicles);
    assert.equal(recovered.visiblePedestrians, baseline.visiblePedestrians);
    assert.equal(layer.vehicleMesh.visible, true);
    assert.equal(layer.crowdMesh.visible, true);
  } finally {
    layer.dispose();
  }
});

test('night mode drives HDR headlight=8 and taillight=4 while daytime lowers lamp glow, with zero PointLight', async () => {
  const { h1Camera, bridgeLanes, roadPolylines, plazaZones } = buildH1Scenario();
  const layer = createAmbientCityLifeLayer({
    roadPolylines,
    bridgeLanes,
    plazaZones,
    qualityTier: 'medium',
  });

  try {
    layer.update(0, { cameraPosition: h1Camera, hour: 21.5 });
    const nightStats = layer.getStats();
    assert.equal(nightStats.nightFactor, 1);
    assert.equal(nightStats.headlightIntensity, LAMP_HDR_INTENSITY.headlightNight);
    assert.equal(nightStats.taillightIntensity, LAMP_HDR_INTENSITY.taillightNight);
    assert.equal(nightStats.headlightIntensity, 8);
    assert.equal(nightStats.taillightIntensity, 4);

    layer.update(0, { cameraPosition: h1Camera, hour: 13.0 });
    const dayStats = layer.getStats();
    assert.equal(dayStats.nightFactor, 0);
    assert.ok(dayStats.headlightIntensity < 1, 'Daytime headlight glow must stay below bloom threshold');
    assert.ok(dayStats.taillightIntensity < 1, 'Daytime taillight glow must stay below bloom threshold');

    // Verify shader compilation hooks inject expected uniforms and HDR emissive logic
    const mockVehicleShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.lambert.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    };
    layer.vehicleMesh.material.onBeforeCompile(mockVehicleShader);
    assert.ok(mockVehicleShader.fragmentShader.includes('uHeadlightIntensity'));
    assert.ok(mockVehicleShader.fragmentShader.includes('uTaillightIntensity'));
    assert.ok(mockVehicleShader.vertexShader.includes('variantPos2'));

    const mockCrowdShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.lambert.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    };
    layer.crowdMesh.material.onBeforeCompile(mockCrowdShader);
    assert.ok(mockCrowdShader.vertexShader.includes('uCrowdTime'));
    assert.ok(mockCrowdShader.fragmentShader.includes('vCrowdColor'));

    // Scene graph contains zero PointLights
    let pointLights = 0;
    layer.root.traverse(obj => {
      if (obj.isPointLight) pointLights++;
    });
    assert.equal(pointLights, 0);

    // Source file contains zero PointLight or requestAnimationFrame calls
    const source = await readFile(new URL('../src/ambient-city-life.mjs', import.meta.url), 'utf8');
    assert.equal(/\bPointLight\s*\(/.test(source), false);
    assert.equal(/\brequestAnimationFrame\s*\(/.test(source), false);
  } finally {
    layer.dispose();
  }
});

test('all nodes carry decorative/estimated userData and block raycasting completely', () => {
  const { h1Camera, bridgeLanes, roadPolylines, plazaZones } = buildH1Scenario();
  const layer = createAmbientCityLifeLayer({
    roadPolylines,
    bridgeLanes,
    plazaZones,
    qualityTier: 'high',
  });

  try {
    layer.update(0, { cameraPosition: h1Camera, hour: 10 });
    layer.root.updateMatrixWorld(true);

    let visited = 0;
    layer.root.traverse(node => {
      visited++;
      assert.equal(node.userData.decorative, AMBIENT_DECORATION_USER_DATA.decorative);
      assert.equal(node.userData.decorativeVisual, AMBIENT_DECORATION_USER_DATA.decorativeVisual);
      assert.equal(node.userData.estimated, AMBIENT_DECORATION_USER_DATA.estimated);
      assert.equal(typeof node.raycast, 'function');
      assert.notEqual(node.raycast, THREE.Mesh.prototype.raycast);
      assert.notEqual(node.raycast, THREE.InstancedMesh.prototype.raycast);
    });
    assert.ok(visited >= 3);

    // Cast a ray directly through the first visible vehicle and pedestrian
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    layer.vehicleMesh.getMatrixAt(0, mat);
    pos.setFromMatrixPosition(mat);
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(pos.x, pos.y + 20, pos.z),
      new THREE.Vector3(0, -1, 0),
    );
    const hits = raycaster.intersectObject(layer.root, true);
    assert.equal(hits.length, 0, 'Decorative ambient layer must never return raycast hits');
  } finally {
    layer.dispose();
  }
});

test('dispose releases geometries, materials, and instanced meshes cleanly and is idempotent', () => {
  const { h1Camera, bridgeLanes, roadPolylines, plazaZones } = buildH1Scenario();
  const layer = createAmbientCityLifeLayer({
    roadPolylines,
    bridgeLanes,
    plazaZones,
    qualityTier: 'medium',
  });

  layer.update(0, { cameraPosition: h1Camera, hour: 19 });

  let disposedCount = 0;
  for (const mesh of [layer.vehicleMesh, layer.crowdMesh]) {
    const origGeom = mesh.geometry.dispose.bind(mesh.geometry);
    const origMat = mesh.material.dispose.bind(mesh.material);
    const origMesh = mesh.dispose.bind(mesh);
    mesh.geometry.dispose = () => { disposedCount++; origGeom(); };
    mesh.material.dispose = () => { disposedCount++; origMat(); };
    mesh.dispose = () => { disposedCount++; origMesh(); };
  }

  layer.dispose();
  assert.equal(disposedCount, 6, 'Expected geometry, material, and InstancedMesh dispose on both batches');
  assert.equal(layer.root.children.length, 0);
  assert.equal(layer.vehicleMesh.count, 0);
  assert.equal(layer.crowdMesh.count, 0);
  assert.equal(layer.getStats().disposed, true);
  assert.equal(layer.getStats().drawCalls, 0);

  // Idempotent second dispose and safe post-dispose update
  layer.dispose();
  assert.equal(disposedCount, 6);
  const after = layer.update(1, { cameraPosition: h1Camera, hour: 20 });
  assert.equal(after.drawCalls, 0);
  assert.equal(after.visibleVehicles, 0);
  assert.equal(after.visiblePedestrians, 0);
});
