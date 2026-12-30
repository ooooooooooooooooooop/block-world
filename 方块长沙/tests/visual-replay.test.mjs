import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWorldDebug, exposeWorldDebug } from '../src/world-debug.mjs';
import {
  VISUAL_EVIDENCE_SCHEMA,
  buildReplayPack,
  computeFileSha256,
  parseReplayArgs,
  validateManifestEvidence,
} from '../scripts/visual-replay.mjs';

function makeMockScene(nodes) {
  return {
    traverse(fn) {
      for (const node of nodes) fn(node);
    },
  };
}

function makeDebugContext(overrides = {}) {
  const hiddenParent = { visible: false, parent: null };
  const visibleParent = { visible: true, parent: null };
  const sceneNodes = [
    { isMesh: true, visible: true, parent: visibleParent },
    { isPointLight: true, visible: true, parent: visibleParent },
    { isPointLight: true, visible: false, parent: visibleParent },
    { isPointLight: true, visible: true, parent: hiddenParent },
    { isDirectionalLight: true, visible: true, parent: visibleParent },
  ];

  const entries = new Map([
    ['-3_0', { key: '-3_0' }],
    ['-4_0', { key: '-4_0' }],
  ]);

  return {
    renderer: {
      info: {
        render: { calls: 142, triangles: 86420 },
      },
    },
    scene: makeMockScene(sceneNodes),
    entries,
    size: 1024,
    player: { x: -2863.98, y: 62.5, groundY: 62.5, z: 124.3, yaw: 0, pitch: -0.05, distanceWalked: 0 },
    camera: { position: { x: -2863.98, y: 64.12, z: 124.3 }, fov: 65 },
    findEntry: (x, z) => (x < -3072 ? entries.get('-4_0') : entries.get('-3_0')),
    walkingSurface: () => 62.5,
    sampleTerrain: () => 62.5,
    THREE: { Vector3: class Vector3 {}, Box3: class Box3 {} },
    traffic: { signalVehicles: () => [] },
    streetscapeKit: { getSignalTime: () => 0 },
    npcs: [],
    start: { x: -2863.98, z: 124.3 },
    mobilityState: () => ({ mode: 'walk' }),
    weather: 'clear',
    inflight: new Set(),
    blocked: null,
    getTravelState: () => ({ x: -2863.98, y: 62.5, z: 124.3, yaw: 0 }),
    nearestPoi: () => null,
    authoredSurface: () => null,
    currentPlace: () => null,
    fittedConnections: () => [],
    placeBindings: { arrivals: () => [], publicDestinations: () => ({}), evidence: () => [] },
    SCENIC_DATA: { areas: [] },
    scenicDestination: () => null,
    playerMade: { root: { rotation: { y: 0 } } },
    moveVelocity: { x: 0, z: 0 },
    questPassageSpaceId: () => null,
    poiObjectId: () => null,
    cameraMode: 'first',
    baseFov: 65,
    photoMode: false,
    photoOptions: {},
    photoAim: null,
    timeMode: 'day',
    getClockState: () => ({ hour: 15 }),
    routePoints: [],
    wuyiKit: { setLabelsVisible: () => {} },
    ...overrides,
  };
}

test('world-debug.getRenderStats counts pointLights via scene.traverse and preserves enumerable API surface', () => {
  const ctx = makeDebugContext();
  const debug = createWorldDebug(ctx);
  const stats = debug.getRenderStats();

  assert.deepEqual(stats, {
    calls: 142,
    triangles: 86420,
    pointLights: 3,
    visiblePointLights: 1,
    rainInstances: 0,
    activeChunks: 2,
    chunkKey: '-3_0',
    groundY: 62.5,
    cameraClearance: 1.62,
  });

  // Ensure exposeWorldDebug exposes getRenderStats non-enumerably so world-api-snapshot stays intact.
  const controls = { render() {} };
  const beforeKeys = Object.keys(debug);
  exposeWorldDebug(controls, ctx);
  assert.equal(typeof controls.debug.getRenderStats, 'function');
  assert.equal(typeof controls.getRenderStats, 'function');
  assert.equal(typeof controls.debug.getRoomTestContext, 'function');
  assert.equal(Object.keys(controls).includes('getRenderStats'), false);
  assert.equal(beforeKeys.includes('getRenderStats'), false);
  assert.deepEqual(controls.getRenderStats(), stats);
});

test('visual-replay CLI parser and wuyi-taiping ReplayPack contract', () => {
  const parsed = parseReplayArgs(['--pack', 'wuyi-taiping', '--out', 'tmp/out', '--wire', '--video']);
  assert.equal(parsed.pack, 'wuyi-taiping');
  assert.equal(parsed.out, 'tmp/out');
  assert.equal(parsed.wire, true);
  assert.equal(parsed.video, true);

  const pack = buildReplayPack('wuyi-taiping', {
    manifest: { start: { x: -2864, z: 124 } },
    graph: {
      nodes: [
        [13771849605, -3051.75, 62.25, 123.8],
        [4431625168, -3304.71, 48.64, 313.25],
      ],
    },
  });
  assert.equal(pack.id, 'wuyi-taiping');
  assert.equal(pack.blockOnlineApi, true);
  assert.equal(pack.shots.length, 4);
  assert.deepEqual(
    pack.shots.map((s) => s.npcPolicy),
    ['frozen', 'frozen', 'frozen', 'live'],
  );
  assert.equal(pack.shots[2].osmNodeId, 4431625168);
});

test('validateManifestEvidence enforces strict 1:1 PNG mapping, sha256, positive render metrics, and pointLightCheck.delta === 0', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'visual-replay-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const png1 = join(dir, 'shot-1.png');
  const png2 = join(dir, 'shot-2.png');
  await writeFile(png1, Buffer.from('fake-png-bytes-1'));
  await writeFile(png2, Buffer.from('fake-png-bytes-2'));
  const sha1 = await computeFileSha256(png1);
  const sha2 = await computeFileSha256(png2);

  const validManifest = {
    schema: VISUAL_EVIDENCE_SCHEMA,
    pack: 'wuyi-taiping',
    shots: [
      {
        id: 'shot-1',
        file: 'shot-1.png',
        sha256: sha1,
        state: { x: -2864, z: 124, chunkKey: '-3_0' },
        metrics: { calls: 120, triangles: 50000, activeChunks: 4, pointLights: 2 },
      },
      {
        id: 'shot-2',
        file: 'shot-2.png',
        sha256: sha2,
        state: { x: -3304, z: 313, chunkKey: '-4_0' },
        metrics: { calls: 135, triangles: 61000, activeChunks: 5, pointLights: 2 },
      },
    ],
    projectGates: {
      'block-changsha': {
        pointLightCheck: { baseline: 2, observed: 2, delta: 0, passed: true },
      },
    },
    notTested: ['online-api-and-multiplayer'],
  };

  const passRes = await validateManifestEvidence(validManifest, dir);
  assert.equal(passRes.ok, true, JSON.stringify(passRes.errors));
  assert.equal(passRes.pngCount, 2);
  assert.equal(passRes.shotCount, 2);

  // 1) Extra unindexed PNG on disk must fail.
  const strayPng = join(dir, 'stray.png');
  await writeFile(strayPng, Buffer.from('stray'));
  const extraRes = await validateManifestEvidence(validManifest, dir);
  assert.equal(extraRes.ok, false);
  assert.ok(extraRes.errors.some((e) => e.includes('Unindexed PNG')));
  await rm(strayPng);

  // 2) Non-zero pointLightCheck.delta must fail.
  const badLightManifest = structuredClone(validManifest);
  badLightManifest.projectGates['block-changsha'].pointLightCheck = { baseline: 2, observed: 3, delta: 1 };
  const lightRes = await validateManifestEvidence(badLightManifest, dir);
  assert.equal(lightRes.ok, false);
  assert.ok(lightRes.errors.some((e) => e.includes('pointLightCheck.delta must be 0')));

  // 3) SHA-256 mismatch must fail.
  const badShaManifest = structuredClone(validManifest);
  badShaManifest.shots[0].sha256 = '0'.repeat(64);
  const shaRes = await validateManifestEvidence(badShaManifest, dir);
  assert.equal(shaRes.ok, false);
  assert.ok(shaRes.errors.some((e) => e.includes('SHA-256 mismatch')));

  // 4) Non-positive calls metric must fail.
  const badMetricManifest = structuredClone(validManifest);
  badMetricManifest.shots[1].metrics.calls = 0;
  const metricRes = await validateManifestEvidence(badMetricManifest, dir);
  assert.equal(metricRes.ok, false);
  assert.ok(metricRes.errors.some((e) => e.includes('metric calls must be a positive integer')));
});
