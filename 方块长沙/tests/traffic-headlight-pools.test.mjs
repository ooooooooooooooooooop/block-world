import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createTrafficSystem } from '../src/traffic-system.mjs';
import { createWorld } from '../src/world.mjs';
import { rendererFactory } from './helpers/city-route-world.mjs';

const cameraWorld = { x: 4100, z: 4100 };
const grade = .1;
const poolName = 'traffic-headlight-pools';

function trafficFixture(t, laneCount = 1) {
  const root = new THREE.Group();
  const traffic = createTrafficSystem({ worldRoot: root, quality: 'high' });
  t.after(traffic.dispose);
  const lanes = Array.from({ length: laneCount }, (_, i) => ({
    key: `lane-${i}`, direction: i % 2 ? -1 : 1, width: 3.6,
    pieces: [{ start: { s: 0, x: 3600, y: 10, z: 4100 + i * 4 },
      end: { s: 1000, x: 4600, y: 110, z: 4100 + i * 4 } }],
  }));
  traffic.register('bridge', [{ lanes }]);
  return { root, traffic, lanes, pool: root.getObjectByName(poolName) };
}

test('headlight pools add at most one draw, zero lights, and cap writes at capacity', t => {
  const { root, traffic, pool } = trafficFixture(t, 16);
  let lights = 0, pools = 0;
  root.traverse(mesh => { lights += Number(Boolean(mesh.isPointLight)); pools += Number(mesh.name === poolName); });
  assert.equal(lights, 0);
  assert.equal(pools, 1);
  assert.ok(pool.isInstancedMesh && pool.material.transparent && pool.material.polygonOffset);
  assert.equal(pool.material.depthWrite, false);
  const write = pool.setMatrixAt;
  pool.setMatrixAt = function (i, matrix) {
    assert.ok(i < this.instanceMatrix.count);
    write.call(this, i, matrix);
  };
  for (const [mode, calls] of [['day', 2], ['sunset', 4], ['night', 4], ['day', 2]]) {
    traffic.setTime(mode);
    traffic.sync({ cameraWorld });
    assert.equal(traffic.evidence().vehicles, pool.instanceMatrix.count);
    assert.equal(traffic.evidence().drawCalls, calls);
    assert.equal(pool.visible, mode !== 'day');
    assert.equal(pool.count, mode === 'day' ? 0 : pool.instanceMatrix.count);
  }
  traffic.setLightingSample({ time: 'day', glow: { traffic: .25 } });
  traffic.sync({ cameraWorld });
  assert.equal(pool.count, 0);
  traffic.setTime('night');
  pool.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(16), 16);
  traffic.sync({ cameraWorld });
  assert.ok(traffic.evidence().vehicles > 1);
  assert.equal(pool.count, 1);
  traffic.unregister('bridge');
  traffic.sync({ cameraWorld });
  assert.equal(pool.count, 0);
  assert.equal(traffic.evidence().drawCalls, 0);
});

test('pools follow the road grade beyond the nose as traffic moves and rebases', t => {
  const { root, traffic, pool } = trafficFixture(t);
  traffic.setTime('night');
  const snapshot = (renderOriginX, renderOriginZ) => {
    root.position.set(-renderOriginX, 0, -renderOriginZ);
    traffic.sync({ cameraWorld, renderOriginX, renderOriginZ });
    root.updateMatrixWorld(true);
    const centres = [];
    traffic.forEachContact((x, y, z, yaw, width, length) => centres.push({ x, y, z, yaw, length }));
    const matrix = new THREE.Matrix4();
    assert.equal(pool.count, centres.length);
    return centres.map(({ x, z, yaw, length }, i) => {
      pool.getMatrixAt(i, matrix);
      const world = localZ => new THREE.Vector3(0, 0, localZ).applyMatrix4(matrix)
        .applyMatrix4(pool.matrixWorld).add(new THREE.Vector3(renderOriginX, 0, renderOriginZ));
      const front = world(-.5), end = world(.5);
      assert.ok((front.x - x) * Math.sin(yaw) + (front.z - z) * Math.cos(yaw) > length / 2);
      for (const p of [front, end]) assert.ok(Math.abs(p.y - (40 + (p.x - 3900) * grade + .027)) < .001);
      return world(0);
    });
  };
  const first = snapshot(4096, 4096);
  assert.ok(first.length > 0);
  const rebased = snapshot(8192, -4096);
  first.forEach((p, i) => assert.ok(p.distanceTo(rebased[i]) < .001));
  traffic.update(.1);
  const moved = snapshot(8192, -4096);
  assert.ok(Math.abs(first[0].distanceTo(moved[0]) - .9 * Math.hypot(1, grade)) < .001);
});

test('rain dims the warm pool and brings in the bounded distance fade', t => {
  const { traffic, pool } = trafficFixture(t);
  traffic.setTime('night');
  const { strength, fadeRange, amber } = pool.material.uniforms;
  traffic.sync({ cameraWorld });
  const dry = strength.value, dryEnd = fadeRange.value.y;
  assert.ok(amber.value.r > amber.value.g && amber.value.g > amber.value.b);
  traffic.sync({ cameraWorld, weather: 'rain' });
  const { x: near, y: far } = fadeRange.value;
  assert.ok(strength.value > 0 && strength.value < dry && dry <= 1);
  assert.ok(Number.isFinite(near) && Number.isFinite(far) && 0 < near && near < far && far < dryEnd);
  const fadeAt = d => 1 - THREE.MathUtils.smoothstep(d, near, far);
  assert.equal(fadeAt(0), 1);
  assert.ok(Math.abs(fadeAt((near + far) / 2) - .5) < 1e-12);
  assert.equal(fadeAt(far), 0);
  traffic.setLightingSample({ time: 'night', glow: { traffic: NaN } });
  traffic.sync({ cameraWorld });
  assert.equal(pool.count, 0);
  assert.equal(strength.value, 0);
});

test('a crest ahead shortens the pool to the supported part of the approach', t => {
  const { traffic, lanes, pool } = trafficFixture(t);
  traffic.setTime('night');
  traffic.sync({ cameraWorld });
  let nearestX;
  traffic.forEachContact(x => { nearestX ??= x; });
  const crestX = nearestX + 7;
  const [{ start, end }] = lanes[0].pieces;
  const crest = { x: crestX, s: crestX - start.x, z: start.z, y: start.y + (crestX - start.x) * grade };
  lanes[0].pieces = [{ start, end: crest }, { start: crest, end: { ...end, y: crest.y } }];
  traffic.register('bridge', [{ lanes }]);
  traffic.sync({ cameraWorld });
  const matrix = new THREE.Matrix4();
  pool.getMatrixAt(0, matrix);
  const front = new THREE.Vector3(0, 0, -.5).applyMatrix4(matrix);
  const limit = new THREE.Vector3(0, 0, .5).applyMatrix4(matrix);
  assert.ok(front.x > nearestX + 3);
  assert.ok(Math.abs(limit.x - crestX) < .001);
  assert.ok(Math.abs(limit.y - crest.y - .027) < .001);
});

test('ten world disposal cycles release each pool batch, geometry and material once', async t => {
  const { document, fetch } = globalThis;
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({ measureText: text => ({ width: text.length * 10 }) }, {
    get: (object, key) => object[key] ?? (() => gradient),
  });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  globalThis.fetch = async path => new Response(readFileSync(new URL('../' + String(path).replace(/^\//, ''), import.meta.url)));
  t.after(() => { globalThis.document = document; globalThis.fetch = fetch; });
  const canvas = { style: {}, ownerDocument: { defaultView: { innerWidth: 320, innerHeight: 240 } }, width: 320, height: 240 };
  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(32) };
  const manifest = { schemaVersion: 1, chunkSize: 128, start: { x: 64, z: 64 },
    chunks: { '0_0': { key: '0_0', ix: 0, iz: 0, terrain } } };
  const sourceModelFactory = async () => ({ definitions: () => [], evidence: () => [], mapBuildings: () => [], dispose() {} });
  for (let round = 0; round < 10; round++) {
    let scene;
    const world = await createWorld({ canvas, manifest, sourceModelFactory,
      rendererFactory: () => ({ ...rendererFactory(), render(value) { scene = value; } }) });
    try {
      world.render();
      const pool = scene.getObjectByName(poolName);
      assert.ok(pool);
      const releases = [0, 0, 0];
      [pool, pool.geometry, pool.material].forEach((resource, i) => resource.addEventListener('dispose', () => releases[i]++));
      world.dispose();
      world.dispose();
      assert.deepEqual(releases, [1, 1, 1]);
      assert.equal(pool.parent, null);
    } finally { world.dispose(); }
  }
});
