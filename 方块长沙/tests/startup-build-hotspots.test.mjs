import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { hitsFurniture } from '../src/world.mjs';
import { createPlanarIndex, furnitureBounds } from '../src/planar-index.mjs';
import { computeBuildingEntrance, ENTRANCE_BASIS } from '../src/world/retail-frontage.mjs';
import { compactRenderGeometry, createIndexedBatchWriter } from '../src/exact-index.mjs';
import { buildChunkGeometryPayload, compactRawGeometryBuffers } from '../src/chunk-geometry-kernel.mjs';
import { decodeChunkPayload } from '../src/chunk-worker.mjs';
import {
  createBuildingGeometry,
  createBuildingKit,
  DEFAULT_FACADE_FALLBACK_REFERENCES,
} from '../src/building-facade.mjs';
import { facadeAtlasPixels } from '../src/building-assets.mjs';
import { BUILDING_SURFACE as SURFACE } from '../src/building-roofs.mjs';
import { resolveBuildingDimensions } from '../src/building-dimensions.mjs';
import { loadBusNetwork, BUS_TRANSIT_SCHEMA } from '../src/bus-network.mjs';
import { CAMPUS_PRECINCTS } from '../src/campus-precincts.mjs';
import { PROGRESS_KEY } from '../src/i18n.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8').replaceAll('\r', '');
}

// ---------------------------------------------------------------------------
// 1. hitsFurniture spatial index parity + addedColliders separation
// ---------------------------------------------------------------------------
test('hitsFurniture: indexed priorFurnitureView matches linear scan and preserves isCurrent across addedColliders', () => {
  const obstacles = [];
  for (let i = 0; i < 600; i++) {
    const ox = -3000 + (i % 30) * 6;
    const oz = Math.floor(i / 30) * 6;
    obstacles.push({
      kind: 'walking-solid',
      triangle: [[ox, oz], [ox + 2, oz], [ox, oz + 2]],
      minY: 45,
      maxY: 50,
      heightTriangle: { bottom: [45, 45, 45], top: [50, 50, 50] },
    });
  }
  const priorFurniture = [...obstacles];
  const furnitureIndex = createPlanarIndex(priorFurniture, furnitureBounds);
  const priorView = { furniture: priorFurniture, furnitureIndex };
  const added = [];
  const addedView = { furniture: added };
  const body = { radius: 0.35, height: 1.72 };

  assert.equal(furnitureIndex.isCurrent(priorFurniture), true);
  assert.equal(furnitureIndex.isCurrent(obstacles), false, 'cloned array reference must not satisfy isCurrent');

  // Verify parity across 120 sample points before and after accumulating added street-life colliders.
  for (let i = 0; i < 120; i++) {
    const x = -2980 + (i % 20) * 4.5;
    const z = 10 + Math.floor(i / 20) * 9.5;
    const expected = hitsFurniture({ furniture: priorFurniture }, x, z, 47.5, body);
    const indexed = hitsFurniture(priorView, x, z, 47.5, body);
    assert.equal(indexed, expected, `mismatch at (${x}, ${z})`);
  }

  // Appending to addedColliders must NOT invalidate furnitureIndex on priorFurniture,
  // while still blocking overlapping points via addedView.
  added.push({
    id: 'test-stall',
    kind: 'street-life',
    x: -2900,
    z: 50,
    minY: 46,
    maxY: 49,
    halfAlong: 1.5,
    halfAcross: 1.0,
    alongX: 1,
    alongZ: 0,
  });
  assert.equal(furnitureIndex.isCurrent(priorFurniture), true);
  assert.equal(hitsFurniture(addedView, -2900, 50, 47, body), true);
  assert.equal(hitsFurniture(addedView, -2890, 50, 47, body), false);

  // Source contract: world.mjs streetLifePlacement uses indexed streetLifeBaseView, not unindexed entry.
  const worldSrc = readText('src/world.mjs');
  assert.match(worldSrc, /hitsFurniture\(streetLifeBaseView,x,z,height,ACTOR_BODY\)/);
});

// ---------------------------------------------------------------------------
// 2. computeBuildingEntrance spatial road & building index parity + cache safety
// ---------------------------------------------------------------------------
test('computeBuildingEntrance: spatial index matches deterministic winding, distant roads, and array mutation', () => {
  const chunk = JSON.parse(readText('data/chunks/-3_0.json'));
  const roads = chunk.roads;
  const buildings = chunk.buildings;

  // Deterministic parity under reversed polygon winding and reversed roads array.
  const sample = buildings.find((b) => Array.isArray(b.polygon) && b.polygon.length >= 4);
  assert.ok(sample);
  const e1 = computeBuildingEntrance(sample, { roads, buildings });
  const e2 = computeBuildingEntrance(
    { ...sample, polygon: [...sample.polygon].reverse() },
    { roads: [...roads].reverse(), buildings: [...buildings].reverse() },
  );
  assert.deepEqual(e2.doorCenter, e1.doorCenter);
  assert.deepEqual(e2.outwardNormal, e1.outwardNormal);
  assert.equal(e2.yaw, e1.yaw);
  assert.deepEqual(e2.edge, e1.edge);
  assert.deepEqual(e2.road, e1.road);
  assert.ok(Math.abs((e1.ratio + e2.ratio) - 1) < 1e-3);

  // Expanding radius stages: road at 90m (Stage 2) and road at 260m (Stage 3 full fallback).
  const box = { id: 'b-box', polygon: [[0, 0], [12, 0], [12, 8], [0, 8]] };
  const road90 = [{ id: 'r-90', kind: 'residential', points: [[-20, 98], [40, 98]] }];
  const e90 = computeBuildingEntrance(box, { roads: road90 });
  assert.equal(e90.road.id, 'r-90');
  assert.equal(e90.basis, ENTRANCE_BASIS.FACADE_ROAD_DERIVED);
  assert.ok(e90.outwardNormal.z > 0.99);

  const road260 = [{ id: 'r-260', kind: 'residential', points: [[-20, 268], [40, 268]] }];
  const e260 = computeBuildingEntrance(box, { roads: road260, maxRoadDistanceM: 400 });
  assert.equal(e260.road.id, 'r-260');
  assert.ok(e260.road.distanceM > 255 && e260.road.distanceM < 265);

  // WeakMap cache must invalidate if caller mutates roads/buildings array in-place.
  const mutableRoads = [{ id: 'r-far', kind: 'residential', points: [[-20, 80], [40, 80]] }];
  const beforePush = computeBuildingEntrance(box, { roads: mutableRoads });
  assert.equal(beforePush.road.id, 'r-far');
  mutableRoads.push({ id: 'r-near', kind: 'residential', points: [[-20, -4], [40, -4]] });
  const afterPush = computeBuildingEntrance(box, { roads: mutableRoads });
  assert.equal(afterPush.road.id, 'r-near');
  assert.ok(afterPush.outwardNormal.z < -0.99);

  // Neighbor building blocking penalty works with spatial building index.
  const blockingNeighbor = { id: 'blocker', polygon: [[-2, -5], [14, -5], [14, -0.5], [-2, -0.5]] };
  const mutableBuildings = [box];
  const unblocked = computeBuildingEntrance(box, { roads: mutableRoads, buildings: mutableBuildings });
  assert.ok(unblocked.outwardNormal.z < -0.99);
  mutableBuildings.push(blockingNeighbor);
  const blocked = computeBuildingEntrance(box, { roads: mutableRoads, buildings: mutableBuildings });
  assert.notEqual(blocked.outwardNormal.z, unblocked.outwardNormal.z);

  // Pure ES module invariant preserved (zero repository imports).
  const rfSrc = readText('src/world/retail-frontage.mjs');
  assert.equal(/^\s*import\s+/m.test(rfSrc), false, 'src/world/retail-frontage.mjs must remain zero-import pure ESM');
});

// ---------------------------------------------------------------------------
// 3. exact-index.mjs Murmur3 + zero-subarray & chunk-geometry-kernel.mjs
// ---------------------------------------------------------------------------
test('exact-index & chunk-geometry-kernel: bit-exact deduplication including -0/+0 and mixed TypedArrays', () => {
  // Distinguish -0.0 and +0.0 raw IEEE-754 bit patterns, plus Uint16 & Uint8 attributes.
  const g = new THREE.BufferGeometry();
  // 24 draw vertices: 4 distinct vertices repeated 6x so indexing achieves net byte savings.
  const patternPos = [
    0, 0, 0,
    -0, 0, 0, // distinct sign bit from +0!
    1, 2, 3,
    4, 5, 6,
  ];
  const pos = new Float32Array(24 * 3);
  const uv = new Float32Array(24 * 2);
  const pal = new Uint16Array(24);
  const flag = new Uint8Array(24);
  for (let i = 0; i < 24; i++) {
    const k = i % 4;
    pos[i * 3] = patternPos[k * 3];
    pos[i * 3 + 1] = patternPos[k * 3 + 1];
    pos[i * 3 + 2] = patternPos[k * 3 + 2];
    uv[i * 2] = k * 0.25;
    uv[i * 2 + 1] = k * 0.5;
    pal[i] = k * 10;
    flag[i] = k + 1;
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('palette', new THREE.BufferAttribute(pal, 1));
  g.setAttribute('flag', new THREE.BufferAttribute(flag, 1));

  const compacted = compactRenderGeometry(g);
  assert.notEqual(compacted, g);
  assert.equal(compacted.userData.__exactIndexed, true);
  assert.equal(compacted.attributes.position.count, 4, '-0 and +0 must remain distinct vertices');
  assert.equal(compacted.index.count, 24);
  assert.equal(compacted.index.array.constructor, Uint16Array);
  assert.equal(Object.is(compacted.attributes.position.array[0], 0), true);
  assert.equal(Object.is(compacted.attributes.position.array[3], -0), true);
  assert.deepEqual(Array.from(compacted.attributes.palette.array), [0, 10, 20, 30]);
  assert.deepEqual(Array.from(compacted.attributes.flag.array), [1, 2, 3, 4]);

  // Streaming createIndexedBatchWriter produces identical deduplication.
  const writer = createIndexedBatchWriter({
    position: { itemSize: 3, arrayType: Float32Array },
    palette: { itemSize: 1, arrayType: Uint16Array },
  });
  for (let i = 0; i < 24; i++) {
    writer.appendVertex(g.attributes, i);
  }
  const streamed = writer.finish();
  assert.equal(streamed.attributes.position.count, 4);
  assert.deepEqual(Array.from(streamed.index.array), Array.from(compacted.index.array));
  g.dispose();
  compacted.dispose();
  streamed.dispose();

  // chunk-geometry-kernel: tight ArrayBuffer sizing even when degenerate edges are skipped.
  const chunkWithDegenerate = {
    key: 'deg_0_0',
    terrain: { resolution: 3, size: 10, heights: [0, 1, 0, 1, 2, 1, 0, 1, 0] },
    buildings: [
      { polygon: [[0, 0], [0, 0], [4, 0], [4, 4], [0, 4]], baseY: 0, height: 6 },
    ],
    roads: [
      { points: [[0, 0], [0, 0], [10, 0]], width: 4, curbWidth: 0.5, curbHeight: 0.1 },
    ],
    walkSurfaces: [
      { polygon: [[5, 5], [8, 5], [8, 8], [5, 8]], y: 0.05 },
    ],
  };
  const payload = buildChunkGeometryPayload(chunkWithDegenerate, { compact: false });
  assert.equal(payload.positions.byteLength, payload.positions.buffer.byteLength);
  assert.equal(payload.normals.byteLength, payload.normals.buffer.byteLength);
  assert.equal(payload.uvs.byteLength, payload.uvs.buffer.byteLength);
  assert.equal(payload.indices.byteLength, payload.indices.buffer.byteLength);

  // Real chunk 0_0 decoded vs raw byte equality
  const raw00 = JSON.parse(readText('data/chunks/0_0.json'));
  const dec00 = decodeChunkPayload(raw00, { key: '0_0', worldGen: 0, requestGen: 1 });
  const pRaw = buildChunkGeometryPayload(raw00);
  const pDec = buildChunkGeometryPayload(dec00);
  assert.equal(Buffer.compare(Buffer.from(pRaw.positions.buffer), Buffer.from(pDec.positions.buffer)), 0);
  assert.equal(Buffer.compare(Buffer.from(pRaw.indices.buffer), Buffer.from(pDec.indices.buffer)), 0);

  // compactRawGeometryBuffers direct check
  const rawComp = compactRawGeometryBuffers({
    positions: payload.positions,
    normals: payload.normals,
    uvs: payload.uvs,
    indices: payload.indices,
  });
  assert.equal(rawComp.indexCount, payload.indices.length);
});

// ---------------------------------------------------------------------------
// 4. building-facade.mjs analytical flat prism + lazy fallbackReferences
// ---------------------------------------------------------------------------
test('building-facade: analytical prism handles CW/CCW quads, concave chevrons, courtyard holes, and exact fallback refs', () => {
  const entry = { originX: 100, originZ: 50 };
  const cases = [
    { name: 'rect-cw', polygon: [[100, 50], [110, 50], [110, 56], [100, 56]], holes: [], area: 2 * 60 + 2 * (10 + 6) * 12 },
    { name: 'rect-ccw', polygon: [[100, 50], [100, 56], [110, 56], [110, 50]], holes: [], area: 2 * 60 + 2 * (10 + 6) * 12 },
    // Concave 4-vertex dart: MUST NOT take convex quad shortcut!
    { name: 'concave-dart', polygon: [[100, 50], [110, 50], [103, 53], [100, 60]], holes: [], area: null },
    // Rotated concave L with repeated closing vertex and courtyard hole
    {
      name: 'l-with-hole',
      polygon: [[100, 50], [120, 50], [120, 60], [110, 60], [110, 70], [100, 70], [100, 50]],
      holes: [[[102, 52], [106, 52], [106, 56], [102, 56], [102, 52]]],
      area: 2 * (300 - 16) + (20 + 10 + 10 + 10 + 10 + 20 + 16) * 12,
    },
  ];

  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), vn = new THREE.Vector3();
  for (const tc of cases) {
    const b = { id: tc.name, polygon: tc.polygon, holes: tc.holes, height: 12 };
    const { geometry, rejection } = createBuildingGeometry(b, entry, resolveBuildingDimensions(b));
    assert.equal(rejection, null, `${tc.name} unexpectedly rejected`);
    assert.ok(geometry.attributes.position && geometry.attributes.normal && geometry.attributes.uv && geometry.attributes.surfaceRole);
    const p = geometry.attributes.position;
    const n = geometry.attributes.normal;
    const uv = geometry.attributes.uv;
    const role = geometry.attributes.surfaceRole;
    assert.ok(p.array.every(Number.isFinite));
    assert.ok(n.array.every(Number.isFinite));
    assert.ok(uv.array.every(Number.isFinite));

    let totalArea = 0;
    let roofCount = 0, underCount = 0, wallCount = 0;
    for (let i = 0; i < p.count; i += 3) {
      va.fromBufferAttribute(p, i);
      vb.fromBufferAttribute(p, i + 1);
      vc.fromBufferAttribute(p, i + 2);
      vn.fromBufferAttribute(n, i);
      const cross = vb.clone().sub(va).cross(vc.clone().sub(va));
      assert.ok(cross.dot(vn) > 0, `${tc.name}: triangle ${i / 3} has inverted winding`);
      totalArea += cross.length() * 0.5;
      const r = role.getX(i);
      if (r === SURFACE.ROOF) roofCount++;
      else if (r === SURFACE.UNDERSIDE) underCount++;
      else if (r === SURFACE.WALL) wallCount++;
    }
    assert.ok(roofCount > 0 && underCount > 0 && wallCount > 0);
    if (tc.area !== null) {
      assert.ok(Math.abs(totalArea - tc.area) < 1e-3, `${tc.name}: area ${totalArea} != ${tc.area}`);
    }
    // Verify concave dart roof has exact area 30 (NOT convex hull 50!)
    if (tc.name === 'concave-dart') {
      let roofArea = 0;
      for (let i = 0; i < p.count; i += 3) {
        if (role.getX(i) !== SURFACE.ROOF) continue;
        va.fromBufferAttribute(p, i);
        vb.fromBufferAttribute(p, i + 1);
        vc.fromBufferAttribute(p, i + 2);
        roofArea += vb.clone().sub(va).cross(vc.clone().sub(va)).length() * 0.5;
      }
      assert.ok(Math.abs(roofArea - 30) < 1e-3, `concave dart roof area should be 30, got ${roofArea}`);
    }
    geometry.dispose();
  }

  // Exact sync between DEFAULT_FACADE_FALLBACK_REFERENCES and facadeAtlasPixels({separateRoles:true}).references
  const procedural = facadeAtlasPixels({ separateRoles: true }).references;
  assert.deepEqual(DEFAULT_FACADE_FALLBACK_REFERENCES, procedural);

  // Lazy kit creation with facadeV2=true and supplied facadeReferences
  const dummyTex = new THREE.DataTexture(new Uint8Array(16), 2, 2);
  dummyTex.colorSpace = THREE.SRGBColorSpace;
  const kit = createBuildingKit({
    surfaces: { texture: () => dummyTex, getFacadeMeta: () => ({ emissiveAtlas: null }) },
    facadeReferences: procedural,
    facadeV2: true,
    enhancedFacades: true,
  });
  assert.ok(kit.material);
  kit.dispose();
  dummyTex.dispose();
});

// ---------------------------------------------------------------------------
// 5. bus-network.mjs spatial grid stop-distance parity + fallback resilience
// ---------------------------------------------------------------------------
test('bus-network: spatial grid matches brute-force projection including >256m displaced stops and reversed routes', () => {
  const doc = {
    schema: BUS_TRANSIT_SCHEMA,
    fares: { model: 'flat', fareYuan: 2, currency: 'CNY', cardDiscountRate: 0.7, note: '2元7折' },
    stops: [
      { id: 's1', name: '起点站', x: 0, z: 5 },
      { id: 's2', name: '中途偏离站', x: 500, z: 420 }, // >256m off polyline -> exercises full fallback
      { id: 's3', name: '折返邻近站', x: 1000, z: -8 },
      { id: 's4', name: '终点远坐标站', x: 1500, z: 4 },
    ],
    routes: [
      {
        id: 'r-rev',
        lineRef: 'TEST1',
        name: '长沙公交测试反转线',
        // Reversed segment direction relative to stop order s1->s4!
        segments: [
          [[1500, 0], [1000, 0], [500, 0], [0, 0]],
        ],
        stopIds: ['s1', 's2', 's3', 's4'],
        playableNodeRatio: 1,
      },
    ],
  };

  const net = loadBusNetwork(doc);
  const seq = net.getRouteStops('r-rev');
  assert.equal(seq.length, 4);
  assert.ok(Math.abs(seq[0].distanceMeters - 0) < 1e-6);
  assert.ok(Math.abs(seq[1].distanceMeters - 500) < 1e-6);
  assert.ok(Math.abs(seq[2].distanceMeters - 1000) < 1e-6);
  assert.ok(Math.abs(seq[3].distanceMeters - 1500) < 1e-6);
});

// ---------------------------------------------------------------------------
// 6. readProgress memoization/invalidation & latchFirstRevealFrameOnce gating
// ---------------------------------------------------------------------------
test('readProgress: memoizes repeated reads and invalidates on saveProgress, direct storage writes, storage event, and bad JSON', () => {
  const appSrc = readText('src/app.mjs');
  const a = appSrc.indexOf('function clearPendingResidentDraft()');
  const b = appSrc.indexOf('let welcomeBootStallTimer', a);
  assert.ok(a >= 0 && b > a);
  const snippet = appSrc.slice(a, b);

  const data = new Map();
  let parseCount = 0;
  const listeners = new Map();
  const mockJSON = {
    parse(text) {
      parseCount++;
      return JSON.parse(text);
    },
    stringify: JSON.stringify,
  };
  const localStorage = {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
  const window = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };
  let savedPayload = { x: 10, z: 20, savedAt: '2026-12-30T00:00:00Z' };
  const ctx = {
    JSON: mockJSON,
    localStorage,
    window,
    PROGRESS_KEY,
    PENDING_RESIDENT_KEY: 'pending',
    world: {},
    session: { started: true },
    friendsPanel: null,
    progress: () => savedPayload,
    playerAppearance: { nickname: '测试' },
    profileMetadata: { importId: 'imp-1' },
    onlinePanels: null,
    toast: () => {},
    localizedText: (x) => x.zh,
    t: (x) => x,
  };

  const api = vm.runInNewContext(`${snippet}\n({ readProgress, saveProgress })`, ctx);

  // Repeated null reads parse only once.
  assert.equal(api.readProgress(), null);
  assert.equal(api.readProgress(), null);
  assert.equal(parseCount, 1);

  // External localStorage write invalidates cache and subsequent reads reuse cached value.
  localStorage.setItem(PROGRESS_KEY, JSON.stringify({ x: 1, z: 2 }));
  const r1 = api.readProgress();
  const r2 = api.readProgress();
  const r3 = api.readProgress();
  assert.deepEqual(r1, { x: 1, z: 2 });
  assert.equal(r2, r1);
  assert.equal(r3, r1);
  assert.equal(parseCount, 2);

  // saveProgress updates cache directly without triggering JSON.parse on subsequent readProgress.
  api.saveProgress();
  const afterSave = api.readProgress();
  assert.equal(afterSave.x, 10);
  assert.equal(afterSave.portableImport, 'imp-1');
  assert.equal(parseCount, 2, 'readProgress after saveProgress must not re-parse');

  // Cross-tab storage event invalidates cache.
  for (const fn of listeners.get('storage') ?? []) fn({ key: PROGRESS_KEY });
  const afterStorageEvent = api.readProgress();
  assert.equal(afterStorageEvent.x, 10);
  assert.equal(parseCount, 3);

  // Corrupted JSON falls back cleanly to null and does not poison subsequent valid writes.
  localStorage.setItem(PROGRESS_KEY, '{corrupted');
  assert.equal(api.readProgress(), null);
  localStorage.setItem(PROGRESS_KEY, JSON.stringify({ x: 99 }));
  assert.deepEqual(api.readProgress(), { x: 99 });

  // removeItem resets back to null.
  localStorage.removeItem(PROGRESS_KEY);
  assert.equal(api.readProgress(), null);
});

test('latchFirstRevealFrameOnce: zero gl.readPixels in normal mode, latches __r15FirstRevealFrame in debug/probe mode', () => {
  const appSrc = readText('src/app.mjs');
  const start = appSrc.indexOf('  let firstRevealFrameLatched=false;');
  const end = appSrc.indexOf('  const worldReady=createWorld(', start);
  assert.ok(start >= 0 && end > start);
  const snippet = appSrc.slice(start, end);

  const runProbeCase = ({ search = '', probeGlobal = null, samples = 0 }) => {
    let readPixelsCalls = [];
    let blitCalls = 0;
    const gl = {
      SAMPLES: 0x80a9,
      READ_FRAMEBUFFER: 0x8ca8,
      DRAW_FRAMEBUFFER: 0x8ca9,
      READ_FRAMEBUFFER_BINDING: 0x8caa,
      DRAW_FRAMEBUFFER_BINDING: 0x8ca6,
      RENDERBUFFER: 0x8d41,
      RENDERBUFFER_BINDING: 0x8ca7,
      RGBA8: 0x8058,
      COLOR_ATTACHMENT0: 0x8ce0,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      COLOR_BUFFER_BIT: 0x4000,
      NEAREST: 0x2600,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      NO_ERROR: 0,
      drawingBufferWidth: 1280,
      drawingBufferHeight: 800,
      getParameter(p) { return p === this.SAMPLES ? samples : null; },
      createFramebuffer: () => ({ id: 'fbo' }),
      createRenderbuffer: () => ({ id: 'rbo' }),
      bindFramebuffer: () => {},
      bindRenderbuffer: () => {},
      renderbufferStorage: () => {},
      framebufferRenderbuffer: () => {},
      checkFramebufferStatus: () => 0x8cd5,
      blitFramebuffer: () => { blitCalls++; },
      deleteFramebuffer: () => {},
      deleteRenderbuffer: () => {},
      getError: () => 0,
      readPixels(_x, _y, w, h, _fmt, _type, buf) {
        readPixelsCalls.push({ w, h, bytes: buf.byteLength });
        for (let py = 0; py < h; py++) {
          for (let px = 0; px < w; px++) {
            const i = (py * w + px) * 4;
            buf[i] = (px * 13 + py * 7) & 255;
            buf[i + 1] = (px * 29 + py * 11) & 255;
            buf[i + 2] = (px * 47 + py * 19) & 255;
            buf[i + 3] = 255;
          }
        }
      },
    };
    const windowObj = probeGlobal ? { [probeGlobal]: true } : {};
    const ctx = {
      window: windowObj,
      perfOptions: new URLSearchParams(search),
      welcomeRevealGate: { getState: () => ({ canReveal: true }) },
      $: () => ({ hidden: true }),
      getComputedStyle: () => ({ display: 'none', visibility: 'hidden' }),
      isCharacterCreatorOpen: () => false,
      localStorage: { getItem: () => null },
      performance: { now: () => 1234.5 },
      Uint8Array,
      Set,
      Number,
      Math,
      Object,
      Boolean,
    };
    const latch = vm.runInNewContext(`${snippet}\nlatchFirstRevealFrameOnce`, ctx);
    latch({ getRenderTarget: () => null, getContext: () => gl });
    return { readPixelsCalls, blitCalls, snapshot: windowObj.__r15FirstRevealFrame ?? null };
  };

  // Normal user (no ?debug=1, no probe flags): ZERO readPixels calls!
  const normal = runProbeCase({});
  assert.equal(normal.readPixelsCalls.length, 0);
  assert.equal(normal.snapshot, null);

  // Debug mode (non-MSAA): uses tiny 16x16 blit + readPixels (1,024 bytes vs 4.1 MB!)
  const debugNonMsaa = runProbeCase({ search: '?debug=1', samples: 0 });
  assert.equal(debugNonMsaa.blitCalls, 1);
  assert.equal(debugNonMsaa.readPixelsCalls.length, 1);
  assert.equal(debugNonMsaa.readPixelsCalls[0].w, 16);
  assert.equal(debugNonMsaa.readPixelsCalls[0].h, 16);
  assert.equal(debugNonMsaa.readPixelsCalls[0].bytes, 1024);
  assert.ok(debugNonMsaa.snapshot);
  assert.equal(debugNonMsaa.snapshot.width, 1280);
  assert.equal(debugNonMsaa.snapshot.height, 800);
  assert.equal(debugNonMsaa.snapshot.raf_offset, 0);
  assert.ok(debugNonMsaa.snapshot.unique_colors > 4);
  assert.ok(debugNonMsaa.snapshot.luma_std >= 6.0);

  // Probe flag with MSAA (samples > 0): falls back safely to full readPixels without WebGL2 MSAA blit error.
  const probeMsaa = runProbeCase({ probeGlobal: '__r15Probe', samples: 4 });
  assert.equal(probeMsaa.blitCalls, 0);
  assert.equal(probeMsaa.readPixelsCalls.length, 1);
  assert.equal(probeMsaa.readPixelsCalls[0].w, 1280);
  assert.ok(probeMsaa.snapshot && probeMsaa.snapshot.unique_colors > 4);
});

// ---------------------------------------------------------------------------
// 7. campus-precincts.mjs zero static pois.json import + verbatim sync
// ---------------------------------------------------------------------------
test('campus-precincts: no static pois.json import and all 6 anchors match data/pois.json verbatim', () => {
  const src = readText('src/campus-precincts.mjs');
  assert.equal(/import\s+.*pois\.json/.test(src), false, 'campus-precincts.mjs must not statically import data/pois.json');

  const poisJson = JSON.parse(readText('data/pois.json'));
  const byId = new Map(poisJson.records.map((r) => [r.id, r]));
  for (const p of CAMPUS_PRECINCTS) {
    const primary = byId.get(p.poiId);
    assert.ok(primary, `Missing primary POI ${p.poiId}`);
    assert.equal(p.poiName, primary.name);
    assert.equal(p.district, primary.district);
    assert.equal(p.poiSource, primary.position?.source ?? null);
    assert.deepEqual(p.anchorWorld, primary.world);
    for (const sub of p.subAnchors) {
      const subRec = byId.get(sub.poiId);
      assert.ok(subRec, `Missing sub POI ${sub.poiId}`);
      assert.equal(sub.name, subRec.name);
      assert.equal(sub.district, subRec.district);
      assert.equal(sub.source, subRec.position?.source ?? null);
      assert.deepEqual(sub.anchorWorld, subRec.world);
    }
  }
});
