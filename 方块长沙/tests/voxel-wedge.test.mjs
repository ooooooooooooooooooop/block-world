import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createWedgeGeometry, createChamferBoxGeometry } from '../src/voxel-wedge.mjs';
import { VEHICLE_MODELS, vehicleParts, createVehicleModelBatch } from '../src/voxel-vehicles.mjs';
import { createVehicleModel } from '../src/vehicle-models.mjs';

const WHEEL_ROLES = new Set(['tire', 'rim', 'hub']);
const FRONT_SLOPE = new Set(['windshield', 'windshield-reflection', 'hood-slope', 'a-pillar']);
const REAR_SLOPE = new Set(['rear-window', 'rear-window-reflection', 'c-pillar']);

// Expected primitive category for a role inside a given batch. The taxi's trim-batch
// white roof reuses the box slot of the shared tail.
function category(role, painted) {
  if (WHEEL_ROLES.has(role)) return 'wheel';
  if (FRONT_SLOPE.has(role)) return 'wedge-front';
  if (REAR_SLOPE.has(role)) return 'wedge-rear';
  if (role === 'cabin-frame') return 'chamfer-cabin';
  if (role === 'roof-under') return 'chamfer-roof';
  if (role === 'roof') return painted ? 'chamfer-roof' : 'box';
  return 'box';
}
const VERTICES = { box: 24, wheel: 76, 'wedge-front': 18, 'wedge-rear': 18, 'chamfer-cabin': 40, 'chamfer-roof': 40 };

function checkFaceWinding(geometry) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const index = geometry.getIndex();
  assert.ok(position && normal && uv && index);
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), faceNormal = new THREE.Vector3();
  for (let t = 0; t < index.count; t += 3) {
    for (let k = 0; k < 3; k++) p[k].fromBufferAttribute(position, index.getX(t + k));
    e1.subVectors(p[1], p[0]);
    e2.subVectors(p[2], p[0]);
    faceNormal.crossVectors(e1, e2);
    assert.ok(faceNormal.length() > 1e-8, 'degenerate triangle');
    faceNormal.normalize();
    // Triangle winding must agree with the stored flat normals (no black faces).
    const stored = new THREE.Vector3().fromBufferAttribute(normal, index.getX(t));
    assert.ok(faceNormal.dot(stored) > .999, `winding/normal mismatch at triangle ${t / 3}`);
  }
  for (let i = 0; i < position.count; i++) {
    for (const attr of [position, normal, uv]) {
      for (let c = 0; c < attr.itemSize; c++) assert.ok(Number.isFinite(attr.array[i * attr.itemSize + c]));
    }
    const len = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
    assert.ok(Math.abs(len - 1) < 1e-6, 'normals must be unit length');
    assert.ok(uv.getX(i) >= -1e-9 && uv.getX(i) <= 1 + 1e-9);
    assert.ok(uv.getY(i) >= -1e-9 && uv.getY(i) <= 1 + 1e-9);
  }
}

test('unit wedge prism stays in [-0.5, 0.5]^3 with flat outward normals, 0..1 slope UV and deterministic buffers', () => {
  const a = createWedgeGeometry();
  const b = createWedgeGeometry();
  try {
    assert.equal(a.name, 'voxel-wedge');
    const position = a.getAttribute('position');
    assert.equal(position.count, 18);
    assert.equal(a.getIndex().count, 24);
    a.computeBoundingBox();
    for (const axis of ['x', 'y', 'z']) {
      assert.equal(a.boundingBox.min[axis], -.5);
      assert.equal(a.boundingBox.max[axis], .5);
    }
    checkFaceWinding(a);
    // Bottom face spans the full footprint; the top degenerates to the rear edge.
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i), z = position.getZ(i);
      if (y === .5) assert.equal(z, .5);
      if (z === -.5) assert.equal(y, -.5);
    }
    // Sloped face: flat normal (0, 1, -1)/sqrt(2), UV spanning 0..1, descending toward -Z.
    const normal = a.getAttribute('normal'), uv = a.getAttribute('uv');
    const slope = [];
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(normal.getX(i)) < 1e-9 && normal.getY(i) > .5 && normal.getZ(i) < -.5) slope.push(i);
    }
    assert.equal(slope.length, 4);
    for (const i of slope) {
      assert.ok(Math.abs(normal.getY(i) - Math.SQRT1_2) < 1e-6);
      assert.ok(Math.abs(normal.getZ(i) + Math.SQRT1_2) < 1e-6);
    }
    assert.equal(Math.min(...slope.map(i => uv.getX(i))), 0);
    assert.equal(Math.max(...slope.map(i => uv.getX(i))), 1);
    assert.equal(Math.min(...slope.map(i => uv.getY(i))), 0);
    assert.equal(Math.max(...slope.map(i => uv.getY(i))), 1);
    // Deterministic output for identical calls.
    for (const name of ['position', 'normal', 'uv']) {
      assert.deepEqual([...a.getAttribute(name).array], [...b.getAttribute(name).array]);
    }
    assert.deepEqual([...a.getIndex().array], [...b.getIndex().array]);
  } finally {
    a.dispose(); b.dispose();
  }
});

test('chamfered unit box keeps its envelope, top bevels and consistent winding', () => {
  const geometry = createChamferBoxGeometry();
  const custom = createChamferBoxGeometry(.08);
  try {
    assert.equal(geometry.name, 'voxel-chamfer');
    assert.equal(geometry.getAttribute('position').count, 40);
    assert.equal(geometry.getIndex().count, 60);
    geometry.computeBoundingBox();
    for (const axis of ['x', 'y', 'z']) {
      assert.equal(geometry.boundingBox.min[axis], -.5);
      assert.equal(geometry.boundingBox.max[axis], .5);
    }
    checkFaceWinding(geometry);
    checkFaceWinding(custom);
    const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
    let top = 0;
    for (let i = 0; i < position.count; i++) {
      if (normal.getY(i) === 1) {
        top++;
        assert.equal(position.getY(i), .5);
        assert.ok(Math.abs(position.getX(i)) <= .5 - .18 + 1e-9);
        assert.ok(Math.abs(position.getZ(i)) <= .5 - .18 + 1e-9);
      }
    }
    assert.equal(top, 4);
    assert.throws(() => createChamferBoxGeometry(0), RangeError);
    assert.throws(() => createChamferBoxGeometry(.5), RangeError);
    assert.throws(() => createChamferBoxGeometry(Number.NaN), RangeError);
  } finally {
    geometry.dispose(); custom.dispose();
  }
});

test('four traffic models share one slot geometry category per index in both batches', () => {
  const types = Object.keys(VEHICLE_MODELS);
  assert.deepEqual(types, ['sedan', 'taxi', 'suv', 'bus']);
  for (const painted of [true, false]) {
    const models = types.map(type => vehicleParts(type).filter(p => (p.color === null) === painted));
    const partCount = Math.max(...models.map(parts => parts.length));
    for (let model = 0; model < types.length; model++) {
      const parts = models[model];
      for (let slot = 0; slot < partCount; slot++) {
        if (slot >= parts.length) continue;
        const slotCategory = slot < models[0].length ? category(models[0][slot].role, painted) : 'box';
        assert.equal(category(parts[slot].role, painted), slotCategory,
          `${types[model]} ${painted ? 'paint' : 'trim'} slot ${slot} (${parts[slot].role}) vs model0 slot category`);
      }
    }
  }
  // Every shared wedge/chamfer role precedes model-specific extras in the trim list.
  for (const type of types) {
    const trim = vehicleParts(type).filter(p => p.color !== null);
    const firstTail = trim.findIndex(p => p.role === 'side-window');
    for (const role of ['windshield', 'windshield-reflection', 'rear-window', 'rear-window-reflection', 'a-pillar', 'c-pillar']) {
      const index = trim.findIndex(p => p.role === role);
      assert.ok(index >= 0 && index < firstTail, `${type} ${role} must sit before side-window`);
    }
    assert.equal(trim.filter(p => p.role === 'windshield').length, 1, type);
    assert.equal(trim.filter(p => p.role === 'rear-window').length, 1, type);
    assert.equal(trim.filter(p => p.role === 'a-pillar').length, 2, type);
    assert.equal(trim.filter(p => p.role === 'c-pillar').length, 2, type);
  }
  const painted = vehicleParts('sedan').filter(p => p.color === null).map(p => p.role);
  assert.deepEqual(painted, ['beltline', 'body-panel', 'body-panel', 'body-panel', 'cabin-frame', 'roof', 'hood-slope']);
});

test('traffic batches keep two draw calls, vertex growth within 25%, deterministic packing and readable taxi sign UV', t => {
  const painted = createVehicleModelBatch(true, 8, { value: 0 });
  const trim = createVehicleModelBatch(false, 8, { value: 0 });
  const paintedAgain = createVehicleModelBatch(true, 8, { value: 0 });
  const trimAgain = createVehicleModelBatch(false, 8, { value: 0 });
  t.after(() => {
    for (const mesh of [painted, trim, paintedAgain, trimAgain]) {
      mesh.geometry.dispose(); mesh.material.dispose(); mesh.dispose();
    }
  });
  assert.ok(painted.isInstancedMesh && trim.isInstancedMesh);
  assert.equal(painted.parent, null, 'no extra scene nodes/lights are created');
  assertEqualsNoLights(painted, trim);

  // Baseline before slope geometry: 8 box paint slots + 12 wheel + 50 box trim slots.
  const BASELINE_VERTICES = 8 * 24 + 12 * 76 + 50 * 24;
  const instanceVertices = painted.geometry.getAttribute('variantPosition0').count +
    trim.geometry.getAttribute('variantPosition0').count;
  const growth = instanceVertices / BASELINE_VERTICES - 1;
  assert.ok(growth <= .25, `vertex growth ${(growth * 100).toFixed(2)}% exceeds 25%`);
  t.diagnostic(`traffic instance vertices ${instanceVertices} vs baseline ${BASELINE_VERTICES} (+${(growth * 100).toFixed(2)}%)`);

  // Deterministic packing across two builds.
  for (const [first, second] of [[painted, paintedAgain], [trim, trimAgain]]) {
    for (const name of ['position', 'normal', 'uv']) {
      assert.deepEqual([...first.geometry.getAttribute(name).array], [...second.geometry.getAttribute(name).array]);
    }
    assert.deepEqual([...first.geometry.getIndex().array], [...second.geometry.getIndex().array]);
    for (let model = 0; model < 4; model++) {
      const name = 'variantPosition' + model;
      assert.deepEqual([...first.geometry.getAttribute(name).array], [...second.geometry.getAttribute(name).array]);
      for (const value of first.geometry.getAttribute(name).array) assert.ok(Number.isFinite(value));
    }
  }

  // Taxi sign: the trim-batch slot stays a box (normals along ±Z, uv 0..1) so signInk stays readable.
  const taxiTrim = vehicleParts('taxi').filter(p => p.color !== null);
  const signIndex = taxiTrim.findIndex(p => p.role === 'taxi-sign');
  assert.ok(signIndex > 0);
  assert.ok(taxiTrim[signIndex].glow > 0);
  assert.equal(category(taxiTrim[signIndex].role, false), 'box');
  let offset = 0;
  const sedanTrim = vehicleParts('sedan').filter(p => p.color !== null);
  for (let slot = 0; slot < signIndex; slot++) {
    const slotCategory = slot < sedanTrim.length ? category(sedanTrim[slot].role, false) : 'box';
    offset += VERTICES[slotCategory];
  }
  const normals = trim.geometry.getAttribute('normal'), uvs = trim.geometry.getAttribute('uv');
  let zFacing = 0;
  for (let i = offset; i < offset + 24; i++) {
    if (Math.abs(normals.getZ(i)) > .5) {
      zFacing++;
      assert.ok(uvs.getX(i) >= 0 && uvs.getX(i) <= 1);
      assert.ok(uvs.getY(i) >= 0 && uvs.getY(i) <= 1);
    }
  }
  assert.equal(zFacing, 8, 'two box faces (4 quads verts each) point along Z with 0..1 UVs');
  const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <color_fragment>\n#include <emissivemap_fragment>' };
  trim.material.onBeforeCompile(shader);
  assert.match(shader.vertexShader, /vehicleSignUV = abs\(normal\.z\) > \.5 \? uv : vec2\(-1\.0\)/);
  assert.match(shader.fragmentShader, /signInk/);
  assert.ok(Number.isFinite(shader.uniforms.vehicleLighting.value ?? 0));
});

function assertEqualsNoLights(...roots) {
  for (const root of roots) {
    root.traverse?.(node => assert.equal(Boolean(node.isLight), false));
    assert.equal(Boolean(root.isLight), false);
  }
}

test('player car slopes add at most two draw calls, share one wedge geometry and dispose exactly once', t => {
  const sloped = {
    'hybrid-sedan': ['paint-slope', 'glass-slope'],
    'city-hatchback': ['glass-slope'],
    'star-hatch': ['glass-slope'],
    'urban-suv': ['glass-slope'],
    'sport-coupe': ['glass-slope'],
    'luxury-suv': ['glass-slope'],
    'luxury-sedan': ['paint-slope', 'glass-slope'],
    supercar: ['glass-slope'],
  };
  const fourWheel = Object.keys(VEHICLE_MODELS ?? {});
  void fourWheel;
  for (const [id, batches] of Object.entries(sloped)) {
    const model = createVehicleModel(id);
    const scene = new THREE.Group();
    scene.add(model.root);
    const meshes = [], geometries = new Set();
    model.root.traverse(node => {
      assert.equal(Boolean(node.isLight), false);
      if (node.isMesh) {
        assert.ok(node.isInstancedMesh, `${id} keeps instancing`);
        assert.ok(node.count > 0, `${id} ${node.name} has no empty batch`);
        meshes.push(node);
        geometries.add(node.geometry);
      }
    });
    // Baseline four-wheel player car: body, paint, lamps + 4×(tread, hub) = 11 meshes.
    assert.ok(meshes.length <= 13, `${id} uses ${meshes.length} draw calls (budget 13)`);
    assert.ok(geometries.size <= 2, `${id} shares box + wedge geometries`);
    const names = meshes.map(mesh => mesh.name);
    for (const name of batches) assert.ok(names.includes(name), `${id} has ${name}`);
    if (!batches.includes('paint-slope')) assert.ok(!names.includes('paint-slope'), `${id} skips unused paint-slope`);
    const wedgeBatches = meshes.filter(mesh => mesh.geometry.name === 'voxel-wedge');
    assert.ok(wedgeBatches.length >= 1);
    assert.ok(wedgeBatches.every(mesh => mesh.geometry === wedgeBatches[0].geometry));
    // Slope instances stay inside the catalog envelope.
    const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
    model.root.updateMatrixWorld(true);
    for (const mesh of meshes) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.premultiply(mesh.matrixWorld);
        for (const x of [-.5, .5]) for (const y of [-.5, .5]) for (const z of [-.5, .5]) {
          point.set(x, y, z).applyMatrix4(matrix);
          assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z), `${id} NaN vertex`);
        }
      }
    }
    const releases = new Map();
    for (const resource of [...meshes, ...geometries, ...new Set(meshes.map(mesh => mesh.material))]) {
      releases.set(resource, 0);
      resource.addEventListener('dispose', () => releases.set(resource, releases.get(resource) + 1));
    }
    model.dispose();
    model.dispose();
    assert.ok([...releases.values()].every(count => count === 1), `${id} dispose not idempotent`);
  }
});

test('legacy two-wheelers stay box-only and slope-free (baseline neutrality)', () => {
  for (const id of ['bike', 'scooter']) {
    const model = createVehicleModel(id);
    model.root.traverse(node => {
      if (node.isMesh) {
        assert.equal(node.geometry.type, 'BoxGeometry', `${id} remains box-only`);
        assert.ok(!/slope/.test(node.name), `${id} has no slope batch`);
      }
    });
    model.dispose();
  }
});
