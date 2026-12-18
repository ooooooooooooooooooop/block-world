import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { makeBlockPerson } from '../src/character.mjs';
import { createWorldEmotePisBridge } from '../src/world-emote-pis-bridge.mjs';
import { DEFAULT_DAY_EMISSIVE, DEFAULT_NIGHT_EMISSIVE } from '../src/pis-screen-mount.mjs';
import { computeNextArrivals, layoutPisBoard } from '../src/transit-pis.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_SRC_PATH = path.resolve(__dirname, '../src/world-emote-pis-bridge.mjs');

function makePisSummary(nowS = 10) {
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

function disposeObjectTree(root) {
  const geometries = new Set();
  const materials = new Set();
  root.traverse((node) => {
    if (node.isMesh) {
      if (node.geometry) geometries.add(node.geometry);
      if (Array.isArray(node.material)) {
        for (const m of node.material) if (m) materials.add(m);
      } else if (node.material) {
        materials.add(node.material);
      }
    }
  });
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
}

test('character head material is isolated from neck and nose without polluting them', () => {
  const player = makeBlockPerson({ isNpc: false });
  const head = player.root.getObjectByName('head');
  const neck = player.root.getObjectByName('neck');
  const nose = player.root.getObjectByName('nose');

  assert.ok(head && head.isMesh);
  assert.ok(neck && neck.isMesh);
  assert.ok(nose && nose.isMesh);

  // head has its own cloned material distinct from neck/nose shared skin
  assert.notEqual(head.material, neck.material);
  assert.notEqual(head.material, nose.material);
  assert.equal(neck.material, nose.material);

  // preserves pixelSurface, name, userData, and skin color
  assert.equal(head.material.userData.pixelSurface, 'skin');
  assert.equal(head.material.name, neck.material.name);
  assert.equal(head.material.color.getHex(), neck.material.color.getHex());

  // patching head via emote bridge must NOT pollute neck or nose materials
  const bridge = createWorldEmotePisBridge();
  assert.equal(bridge.attachPlayer(player.root), true);
  assert.equal(bridge.triggerEmote('heart', 7), true);

  assert.ok(head.material.userData.emoteFaceHandle?.applied);
  assert.equal(head.material.userData.emoteFaceHandle.uniforms.uEmoteFaceActive.value, 1);
  assert.equal(neck.material.userData.emoteFaceHandle, undefined);
  assert.equal(nose.material.userData.emoteFaceHandle, undefined);

  // changing skinTone via setPlayerAppearance keeps head and neck colors synced while isolated
  player.setPlayerAppearance({ skinTone: 2 });
  assert.equal(head.material.color.getHex(), neck.material.color.getHex());
  assert.notEqual(head.material, neck.material);

  bridge.dispose();
  disposeObjectTree(player.root);
});

test('triggerEmote, re-attachPlayer after costume change, and update auto-stop when !activeEmote', () => {
  const bridge = createWorldEmotePisBridge({ maxEmotes: 4 });
  const player1 = makeBlockPerson({ isNpc: false });
  const player2 = makeBlockPerson({ isNpc: false, variant: 1 });

  assert.equal(bridge.attachPlayer(null), false);
  assert.equal(bridge.attachPlayer(new THREE.Group()), false);

  assert.equal(bridge.attachPlayer(player1.root), true);
  assert.equal(bridge.triggerEmote('wave', 3), true);
  assert.equal(bridge.evidence().emote.active, 1);

  // update with activeEmote keeps emote running
  bridge.update(0.25, { hour: 12, activeEmote: 'wave' });
  assert.equal(bridge.evidence().emote.active, 1);

  // update with !activeEmote automatically stops player emote
  bridge.update(0.1, { hour: 12, activeEmote: null });
  assert.equal(bridge.evidence().emote.active, 0);

  // triggerEmote with empty/null stops active emote
  assert.equal(bridge.triggerEmote('clap', 1), true);
  assert.equal(bridge.evidence().emote.active, 1);
  assert.equal(bridge.triggerEmote(''), true);
  assert.equal(bridge.evidence().emote.active, 0);
  assert.equal(bridge.triggerEmote(null), false);

  // re-attach on rebuilt player model after costume swap works cleanly
  assert.equal(bridge.attachPlayer(player2.root), true);
  assert.equal(bridge.triggerEmote('heart', 9), true);
  const head2 = player2.root.getObjectByName('head');
  assert.equal(head2.material.userData.emoteFaceHandle.uniforms.uEmoteFaceActive.value, 1);
  assert.equal(bridge.evidence().emote.active, 1);

  bridge.dispose();
  disposeObjectTree(player1.root);
  disposeObjectTree(player2.root);
});

test('mountChunkTransit / unmountChunkTransit: real data only, idempotent, non-mutating, clean unmount', () => {
  const bridge = createWorldEmotePisBridge({ maxPisScreens: 6, maxPisHz: 2 });
  const emptyChunkGroup = new THREE.Group();

  // Chunk without real transit data must mount nothing
  const emptyRes = bridge.mountChunkTransit('0,0', emptyChunkGroup, { buildings: [] }, () => 12);
  assert.deepEqual(emptyRes, { mounted: false, metroCount: 0, busCount: 0, pisMounted: 0 });
  assert.equal(emptyChunkGroup.children.length, 0);
  assert.equal(bridge.evidence().mountedChunks, 0);

  // Chunk with real metro station and bus stop data (deep-frozen to assert zero mutation)
  const chunkData = Object.freeze({
    metroStations: Object.freeze([
      Object.freeze({
        stationName: '五一广场',
        stationNameEn: 'Wuyi Square',
        lineId: 'line-2',
        lineRef: '2',
        x: 10,
        z: -20,
        yaw: 0.25,
      }),
    ]),
    busStops: Object.freeze([
      Object.freeze({
        id: 'bus-stop-wuyi-1',
        name: '五一广场北',
        x: 24,
        z: -12,
        heading: 0.5,
        routes: Object.freeze([
          Object.freeze({ id: 'r-12', lineRef: '12', to: '长沙火车站' }),
        ]),
      }),
    ]),
  });

  const chunkGroup = new THREE.Group();
  const sampleTerrain = (x, z) => 5 + (x + z) * 0.01;
  const firstMount = bridge.mountChunkTransit('1,-1', chunkGroup, chunkData, sampleTerrain);

  assert.equal(firstMount.mounted, true);
  assert.equal(firstMount.metroCount, 1);
  assert.equal(firstMount.busCount, 1);
  assert.ok(firstMount.pisMounted >= 2, 'expected PIS screens mounted on metro + bus stations');
  assert.equal(chunkGroup.children.length, 1);
  assert.equal(bridge.evidence().mountedChunks, 1);
  assert.equal(bridge.evidence().pis.screens, firstMount.pisMounted);

  // Verify zero PointLight in mounted chunk scene graph
  let pointLights = 0;
  chunkGroup.traverse((node) => {
    if (node.isPointLight || node.type === 'PointLight') pointLights += 1;
  });
  assert.equal(pointLights, 0);

  // Idempotent repeat call for same chunkKey must not duplicate geometry
  const repeatMount = bridge.mountChunkTransit('1,-1', chunkGroup, chunkData, sampleTerrain);
  assert.equal(repeatMount.alreadyMounted, true);
  assert.equal(chunkGroup.children.length, 1);
  assert.equal(bridge.evidence().mountedChunks, 1);

  // Clean unmount removes chunk transit group and decrements mountedChunks
  assert.equal(bridge.unmountChunkTransit('1,-1'), true);
  assert.equal(bridge.unmountChunkTransit('1,-1'), false);
  assert.equal(chunkGroup.children.length, 0);
  assert.equal(bridge.evidence().mountedChunks, 0);

  bridge.dispose();
});

test('day/night emissive toggle and 2Hz PIS update throttling', () => {
  const bridge = createWorldEmotePisBridge({ maxPisScreens: 6, maxPisHz: 2 });
  const chunkGroup = new THREE.Group();
  const chunkData = {
    busStops: [{ id: 'stop-2', name: '太平街口', x: 0, z: 0, routes: [] }],
  };

  const res = bridge.mountChunkTransit('2,0', chunkGroup, chunkData, () => 0);
  assert.equal(res.mounted, true);
  assert.equal(res.pisMounted, 1);

  // Daytime (hour = 12): night === false, emissive === DEFAULT_DAY_EMISSIVE (0.6)
  const u0 = bridge.update(0.1, { hour: 12, pisSummary: makePisSummary(0) });
  assert.equal(u0.pisUpdated, true);
  assert.equal(bridge.evidence().pis.night, false);
  assert.equal(bridge.evidence().pis.emissiveIntensity, DEFAULT_DAY_EMISSIVE);

  // Rapid updates within < 0.5s are throttled to <= 2Hz
  let updatedCount = 1;
  for (let i = 1; i < 10; i++) {
    const r = bridge.update(0.1, { hour: 12, pisSummary: makePisSummary(i * 0.1) });
    if (r.pisUpdated) updatedCount += 1;
  }
  assert.ok(updatedCount <= 3, `expected <= 3 renders over 1.0s at 2Hz, got ${updatedCount}`);
  assert.ok(bridge.evidence().pis.updatesPerSec <= 2);

  // Nighttime boundary checks: hour = 19 and hour = 5 -> night === true
  bridge.update(0.05, { hour: 19, pisSummary: makePisSummary(2) });
  assert.equal(bridge.evidence().pis.night, true);
  assert.equal(bridge.evidence().pis.emissiveIntensity, DEFAULT_NIGHT_EMISSIVE);

  bridge.update(0.05, { hour: 5, pisSummary: makePisSummary(3) });
  assert.equal(bridge.evidence().pis.night, true);

  // Hour = 6 -> daytime
  bridge.update(0.05, { hour: 6, pisSummary: makePisSummary(4) });
  assert.equal(bridge.evidence().pis.night, false);
  assert.equal(bridge.evidence().pis.emissiveIntensity, DEFAULT_DAY_EMISSIVE);

  bridge.dispose();
});

test('idempotent dispose zeroes all counters and disables further operations', () => {
  const bridge = createWorldEmotePisBridge();
  const player = makeBlockPerson({ isNpc: false });
  const chunkGroup = new THREE.Group();

  bridge.attachPlayer(player.root);
  bridge.triggerEmote('wave', 1);
  bridge.mountChunkTransit('3,3', chunkGroup, {
    metroStations: [{ stationName: '橘子洲', x: 0, z: 0, lineId: 'line-2', lineRef: '2' }],
  });
  bridge.update(0.5, { hour: 21, pisSummary: makePisSummary(5), activeEmote: 'wave' });

  assert.equal(bridge.evidence().mountedChunks, 1);
  assert.equal(bridge.evidence().emote.active, 1);
  assert.ok(bridge.evidence().pis.screens > 0);

  bridge.dispose();
  bridge.dispose(); // idempotent second call

  const ev = bridge.evidence();
  assert.equal(ev.mountedChunks, 0);
  assert.equal(ev.emote.active, 0);
  assert.equal(ev.emote.pooledTextures, 0);
  assert.equal(ev.emote.bytes, 0);
  assert.equal(ev.pis.screens, 0);
  assert.equal(ev.pis.textures, 0);
  assert.equal(ev.pis.bytes, 0);
  assert.equal(ev.pis.disposed, true);
  assert.equal(chunkGroup.children.length, 0);

  // Operations after dispose are safe no-ops
  assert.equal(bridge.attachPlayer(player.root), false);
  assert.equal(bridge.triggerEmote('wave', 1), false);
  assert.equal(bridge.mountChunkTransit('4,4', chunkGroup, { busStops: [{ x: 1, z: 1 }] }).mounted, false);
  assert.deepEqual(bridge.update(0.5, { hour: 12 }), { pisUpdated: false, renderedTextures: 0 });

  disposeObjectTree(player.root);
});

test('static guard: world-emote-pis-bridge.mjs contains zero PointLight and zero requestAnimationFrame', () => {
  const source = fs.readFileSync(BRIDGE_SRC_PATH, 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false, 'world-emote-pis-bridge.mjs must not reference PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, 'world-emote-pis-bridge.mjs must not call requestAnimationFrame');
});
