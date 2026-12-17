import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import {
  createPisScreenMount,
  resolveScreenAnchors,
  DEFAULT_MAX_SCREENS,
  MAX_UPDATES_PER_SEC,
  DEFAULT_DAY_EMISSIVE,
  DEFAULT_NIGHT_EMISSIVE,
} from '../src/pis-screen-mount.mjs';
import { createMetroStationKit, buildArrivalDisplayScreen } from '../src/metro-station-kit.mjs';
import { createMetroTrainVoxel } from '../src/metro-train-voxel.mjs';
import { createBusStopKit } from '../src/bus-stop-kit.mjs';
import { layoutPisBoard, computeNextArrivals } from '../src/transit-pis.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_PATH = path.resolve(__dirname, '../src/pis-screen-mount.mjs');

function makeSampleSummary(nowS = 12) {
  const arrivals = computeNextArrivals({ headwayS: 240, offsetS: 0, nowS, count: 2, provenance: 'estimated' });
  const lines = [
    {
      id: 'line-2',
      ref: '2号线',
      name: '2号线',
      nameEn: 'Line 2',
      colour: '#00AFEC',
      terminus: '光达',
      terminusEn: 'Guangda',
      headwayS: 240,
      offsetS: 0,
      provenance: 'estimated',
    },
  ];
  const board = layoutPisBoard({
    style: 'lcd-platform',
    locale: 'zh',
    nowS,
    reducedMotion: false,
    stationName: '五一广场',
    stationNameEn: 'Wuyi Square',
    lines,
    arrivals,
  });
  return {
    style: 'lcd-platform',
    locale: 'zh',
    nowS,
    reducedMotion: false,
    arrivals,
    board,
  };
}

function makeMockCarInterior() {
  const group = new THREE.Group();
  group.name = 'metro-car-interior';
  const mat = new THREE.MeshStandardMaterial({ color: 0x1a202c });
  const geos = [];
  for (const side of [-1, 1]) {
    const geo = new THREE.BoxGeometry(0.04, 0.14, 15.0);
    geos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(side * 1.22, 2.02, 0);
    group.add(mesh);
  }
  return {
    group,
    dispose() {
      group.clear();
      mat.dispose();
      for (const g of geos) g.dispose();
    },
  };
}

test('no anchors on empty or unrelated geometry -> does not mount and records skipped', () => {
  const mount = createPisScreenMount();

  const emptyGroup = new THREE.Group();
  const unrelatedGroup = new THREE.Group();
  const boxGeo = new THREE.BoxGeometry(3, 3, 3);
  const boxMat = new THREE.MeshStandardMaterial({ color: 0x888888 });
  unrelatedGroup.add(new THREE.Mesh(boxGeo, boxMat));

  assert.deepEqual(resolveScreenAnchors(emptyGroup), []);
  assert.deepEqual(resolveScreenAnchors(unrelatedGroup), []);
  assert.deepEqual(resolveScreenAnchors(null), []);

  const r1 = mount.mountOnStation(emptyGroup);
  const r2 = mount.mountOnStation(unrelatedGroup);
  const r3 = mount.mountOnCabin(unrelatedGroup);
  const r4 = mount.mountOnStation(null);

  assert.equal(r1.mounted, 0);
  assert.equal(r1.skipped, true);
  assert.equal(r2.mounted, 0);
  assert.equal(r3.mounted, 0);
  assert.equal(r4.mounted, 0);

  const ev = mount.evidence();
  assert.equal(ev.screens, 0);
  assert.equal(ev.textures, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.skipped, 4);

  mount.dispose();
  boxGeo.dispose();
  boxMat.dispose();
});

test('resolves and mounts on metro-station-kit, bus-stop-kit, metro-train-voxel, and metro-car-interior', () => {
  const stationKit = createMetroStationKit({ stationName: '五一广场', lineId: 'line-2', lineRef: '2' });
  const busKit = createBusStopKit({ stop: { id: 'stop-1', name: '五一广场北', x: 0, z: 0 }, routes: [] });
  const train = createMetroTrainVoxel({ lineId: 'line-2' });
  const interior = makeMockCarInterior();

  const stationAnchors = resolveScreenAnchors(stationKit.root, { kind: 'station' });
  assert.equal(stationAnchors.length, 2);
  assert.equal(stationAnchors[0].source, 'metro-arrival-screen');
  assert.equal(stationAnchors[0].style, 'lcd-platform');

  const busAnchors = resolveScreenAnchors(busKit.root, { kind: 'station' });
  assert.equal(busAnchors.length, 1);
  assert.equal(busAnchors[0].source, 'bus-stop-electronic-sign');
  assert.equal(busAnchors[0].style, 'bus-eboard');

  const trainAnchors = resolveScreenAnchors(train.root, { kind: 'cabin' });
  assert.equal(trainAnchors.length, 2);
  assert.equal(trainAnchors[0].source, 'metro-train-cab-led');
  assert.equal(trainAnchors[0].style, 'led-strip');

  const interiorAnchors = resolveScreenAnchors(interior.group, { kind: 'cabin' });
  assert.equal(interiorAnchors.length, 2);
  assert.equal(interiorAnchors[0].source, 'metro-car-interior');
  assert.equal(interiorAnchors[0].style, 'led-strip');

  const mount = createPisScreenMount({ maxScreens: 8 });
  const m1 = mount.mountOnStation(stationKit.root, stationAnchors);
  const m1Dup = mount.mountOnStation(stationKit.root, stationAnchors);
  const m2 = mount.mountOnStation(busKit.root);
  const m3 = mount.mountOnCabin(train.root);
  const m4 = mount.mountOnCabin(interior.group);

  assert.equal(m1.mounted, 2);
  assert.equal(m1Dup.mounted, 0);
  assert.equal(m1Dup.skipped, true);
  assert.equal(m2.mounted, 1);
  assert.equal(m3.mounted, 2);
  assert.equal(m4.mounted, 2);

  // Exact bytes: 2 station textures (512*128*4 each) + 2 cabin textures (512*64*4 each)
  const expectedBytes = 2 * (512 * 128 * 4) + 2 * (512 * 64 * 4);
  const ev = mount.evidence();
  assert.equal(ev.screens, 7);
  assert.equal(ev.textures, 4);
  assert.equal(ev.bytes, expectedBytes);
  assert.equal(ev.skipped, 1);

  mount.dispose();
  stationKit.dispose();
  busKit.dispose();
  train.dispose();
  interior.dispose();
});

test('maxScreens cap is enforced strictly', () => {
  const mount = createPisScreenMount({ maxScreens: 3 });
  const s1 = buildArrivalDisplayScreen({ lineId: 'line-1' });
  const s2 = buildArrivalDisplayScreen({ lineId: 'line-2' });
  const s3 = buildArrivalDisplayScreen({ lineId: 'line-3' });

  const r1 = mount.mountOnStation(s1.root);
  const r2 = mount.mountOnStation(s2.root);
  const r3 = mount.mountOnStation(s3.root);

  assert.equal(r1.mounted, 2);
  assert.equal(r2.mounted, 1);
  assert.equal(r3.mounted, 0);
  assert.equal(r3.skipped, true);
  assert.equal(r3.reason, 'max-screens-reached');

  const ev = mount.evidence();
  assert.equal(ev.screens, 3);
  assert.equal(ev.textures, 2);
  assert.equal(ev.bytes, 2 * 512 * 128 * 4);
  assert.equal(ev.skipped, 1);

  mount.dispose();
  s1.dispose();
  s2.dispose();
  s3.dispose();
});

test('texture updates are throttled to <= 2 Hz', () => {
  const station = buildArrivalDisplayScreen({ lineId: 'line-2' });
  const train = createMetroTrainVoxel({ lineId: 'line-2' });
  // Even when maxHz > 2 is requested, it must clamp to MAX_UPDATES_PER_SEC (2)
  const mount = createPisScreenMount({ maxScreens: DEFAULT_MAX_SCREENS, maxHz: 10 });

  mount.mountOnStation(station.root);
  mount.mountOnCabin(train.root);
  assert.equal(mount.evidence().maxHz, MAX_UPDATES_PER_SEC);

  const dt = 1 / 60;
  let actualUpdates = 0;
  for (let frame = 0; frame < 180; frame++) {
    const res = mount.update(makeSampleSummary(frame * dt), dt);
    if (res.updated) {
      actualUpdates += 1;
      assert.equal(res.renderedTextures, 2);
    }
    assert.ok(mount.evidence().updatesPerSec <= MAX_UPDATES_PER_SEC);
  }

  // Over 3.0s at <= 2 Hz: initial frame + at most 5-6 subsequent frames (<= 7 total)
  assert.ok(actualUpdates >= 5 && actualUpdates <= 7, `expected 5..7 updates over 3s, got ${actualUpdates}`);
  assert.ok(mount.evidence().updatesPerSec <= MAX_UPDATES_PER_SEC);

  // Also test exact 0.5s step boundary (half-open 1s window must stay <= 2)
  for (let i = 0; i < 4; i++) {
    mount.update(makeSampleSummary(10 + i * 0.5), 0.5);
    assert.ok(mount.evidence().updatesPerSec <= MAX_UPDATES_PER_SEC);
  }

  mount.dispose();
  station.dispose();
  train.dispose();
});

test('setNight toggles emissiveIntensity between day (0.6) and night (1.0)', () => {
  const station = buildArrivalDisplayScreen({ lineId: 'line-1' });
  const mount = createPisScreenMount();
  mount.mountOnStation(station.root);

  const mountedMeshes = [];
  station.root.traverse((n) => {
    if (n.userData?.pisMountedScreen) mountedMeshes.push(n);
  });
  assert.equal(mountedMeshes.length, 2);
  assert.equal(mountedMeshes[0].material.emissiveIntensity, DEFAULT_DAY_EMISSIVE);
  assert.equal(mount.evidence().emissiveIntensity, DEFAULT_DAY_EMISSIVE);
  assert.equal(mount.evidence().night, false);

  mount.setNight(true);
  for (const m of mountedMeshes) {
    assert.equal(m.material.emissiveIntensity, DEFAULT_NIGHT_EMISSIVE);
  }
  assert.equal(mount.evidence().emissiveIntensity, DEFAULT_NIGHT_EMISSIVE);
  assert.equal(mount.evidence().night, true);

  mount.setNight(false);
  for (const m of mountedMeshes) {
    assert.equal(m.material.emissiveIntensity, DEFAULT_DAY_EMISSIVE);
  }
  assert.equal(mount.evidence().night, false);

  mount.dispose();
  station.dispose();
});

test('bytes exact and dispose detaches meshes and zeroes all counters idempotently', () => {
  const station = buildArrivalDisplayScreen({ lineId: 'line-1' });
  const train = createMetroTrainVoxel({ lineId: 'line-1' });
  const initialStationChildren = station.root.children.length;
  const initialTrainChildren = train.root.children.length;

  const mount = createPisScreenMount({
    stationTexWidth: 256,
    stationTexHeight: 64,
    cabinTexWidth: 256,
    cabinTexHeight: 32,
  });

  mount.mountOnStation(station.root);
  mount.mountOnCabin(train.root);
  mount.update(makeSampleSummary(0), 0.5);

  const expectedBytes = 256 * 64 * 4 + 256 * 32 * 4;
  assert.equal(mount.evidence().bytes, expectedBytes);
  assert.equal(mount.evidence().screens, 4);
  assert.equal(station.root.children.length, initialStationChildren + 2);
  assert.equal(train.root.children.length, initialTrainChildren + 2);

  mount.dispose();
  mount.dispose(); // idempotent

  const ev = mount.evidence();
  assert.equal(ev.screens, 0);
  assert.equal(ev.textures, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.updatesPerSec, 0);
  assert.equal(ev.skipped, 0);
  assert.equal(ev.disposed, true);

  assert.equal(station.root.children.length, initialStationChildren);
  assert.equal(train.root.children.length, initialTrainChildren);

  // Operations after dispose are safe no-ops
  assert.equal(mount.mountOnStation(station.root).mounted, 0);
  assert.equal(mount.update(makeSampleSummary(1), 1.0).updated, false);

  station.dispose();
  train.dispose();
});

test('source obeys Wave 7A static guards (no rAF, no PointLight, no bench-only branches)', () => {
  const src = fs.readFileSync(SRC_PATH, 'utf8');
  const forbiddenRaf = 'request' + 'AnimationFrame';
  const forbiddenLight = 'Point' + 'Light';
  assert.equal(src.includes(forbiddenRaf), false, 'must not contain rAF');
  assert.equal(src.includes(forbiddenLight), false, 'must not contain PointLight');
  assert.equal(/isArtBenchContext|artBench|bench=/.test(src), false, 'must not contain bench-only branches');
});
