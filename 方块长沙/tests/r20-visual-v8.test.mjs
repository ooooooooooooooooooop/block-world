import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

import {
  CAMERA_PRESETS,
  DEVICE_PROFILES,
  ENVIRONMENT_PRESETS,
  OBSERVATION_SPECS,
  REPO_ROOT,
  PROJECT_DIR,
  DESIGN_DOC_SHA256,
  assertOutsideRepo,
  buildCameraPose,
  buildObservationMatrix,
  buildCaptureMetrics,
  checkZeroPointLights,
  compareMetricReports,
  comparePngBuffers,
  compareRgbaFrames,
  decodePngToRgba,
  parseArgs,
  resolveObservationAnchors,
  summarizeLightTypes,
  summarizeReport,
  summarizeSamples,
} from '../scripts/r20-visual-walk.mjs';

const SCRIPT_FILE = resolve(PROJECT_DIR, 'scripts', 'r20-visual-walk.mjs');
const SPEC_KEYS = ['wuyi-tea', 'pozi-tofu', 'other-stall', 'dual-docks', 'metro-slope', 'taiping-north-gate'];

function makeFullSnapshot() {
  return {
    streetSpots: [
      { id: 'wuyi-tea', kind: 'tea', label: '湘韵茶铺', district: '五一广场', x: -2778.5, y: 4.2, z: -30, yaw: 1.57, width: 2.8, depth: 1.7, estimated: true },
      { id: 'kaifu-noodles', kind: 'noodles', label: '金街汤粉', x: -3323.5, y: 3.2, z: -347.5, yaw: -0.3559 },
      { id: 'pozi-tofu', kind: 'tofu', label: '豆腐摊', x: -3084.7, y: 3.1, z: 727.9, yaw: 2.96721 },
      { id: 'taiping-noodles', kind: 'noodles', label: '长沙米粉', x: -3306.78, y: 3.5, z: 288.11, yaw: 1.57 },
      { id: 'wuyi-bike-dock', kind: 'bike-dock', x: -2765, y: 4.2, z: -41, yaw: 0, glbSlot: 'wuyi-bikes' },
      { id: 'wuyi-dock', kind: 'scooter-dock', x: -2758, y: 4.2, z: -41, yaw: 0, glbSlot: 'wuyi-scooters' },
    ],
    sceneAnchors: [
      { name: 'wuyi-tea:steam', kind: 'steam', spotId: null, x: -2778.2, y: 5.48, z: -30.5, yaw: 1.57 },
      { name: 'wuyi-bikes', kind: 'glbSlot', spotId: null, x: -2765, y: 4.25, z: -41, yaw: 0 },
      { name: 'wuyi-scooters', kind: 'glbSlot', spotId: null, x: -2758, y: 4.25, z: -41, yaw: 0 },
    ],
    metroExits: [
      {
        id: 'wuyi-exit-1', x: -2790, z: -10, dx: 1, dz: 0, stationName: '五一广场', source: 'osm:node/1',
        slopeY: 1.8, baseY: 4.2, groundY: 4.2,
        profile: { length: 12, landingLength: 2, topRise: 0.3, depth: 4.8, stairSteps: 20, plinthSteps: 2, approach: 2, width: 6.4 },
      },
    ],
    gateNodes: [
      { name: 'heritage-taiping-north-gate', meshCount: 18, min: { x: -3315, y: 3.4, z: 180 }, max: { x: -3301, y: 11.4, z: 182 } },
    ],
  };
}

// ---------------------------------------------------------------------------
// 1. 锚点定位与缺锚点标记
// ---------------------------------------------------------------------------

test('resolveObservationAnchors resolves all six anchors from mounted runtime data', () => {
  const out = resolveObservationAnchors(makeFullSnapshot());
  assert.deepEqual(Object.keys(out), SPEC_KEYS);
  for (const key of SPEC_KEYS) {
    assert.equal(out[key].status, 'ok', `${key} should be ok: ${out[key].missingReason}`);
    assert.ok(Number.isFinite(out[key].anchor.x) && Number.isFinite(out[key].anchor.y) && Number.isFinite(out[key].anchor.z));
    assert.ok(Number.isFinite(out[key].viewDir.x) && Math.hypot(out[key].viewDir.x, out[key].viewDir.z) > 0.999);
  }

  // 五一茶亭：优先用场景内 steam 锚点坐标精化，groundY 保留挂载地面高度。
  assert.equal(out['wuyi-tea'].detail.spotId, 'wuyi-tea');
  assert.equal(out['wuyi-tea'].anchor.x, -2778.2);
  assert.equal(out['wuyi-tea'].anchor.z, -30.5);
  assert.equal(out['wuyi-tea'].groundY, 4.2);
  assert.equal(out['wuyi-tea'].lookAtY, 5.48);
  assert.equal(out['wuyi-tea'].source, 'scene-anchor+mounted-spot');

  // 坡子街豆腐只认 pozi-tofu。
  assert.equal(out['pozi-tofu'].detail.spotId, 'pozi-tofu');

  // 另一摊：优先 taiping-noodles 而非数组里靠前的 kaifu-noodles。
  assert.equal(out['other-stall'].detail.spotId, 'taiping-noodles');
  assert.equal(out['other-stall'].detail.matchedBy, 'preferred-id');

  // 双车架：单车+电单车中点，连线沿 X 轴（跨度 7m），视线沿 -Z 并排看。
  assert.deepEqual(out['dual-docks'].anchor, { x: -2761.5, y: 4.2, z: -41 });
  assert.deepEqual(out['dual-docks'].detail.memberSpotIds, ['wuyi-bike-dock', 'wuyi-dock']);
  assert.equal(out['dual-docks'].detail.pairSpacingMeters, 7);
  assert.ok(Math.abs(out['dual-docks'].viewDir.x) < 1e-9);
  assert.equal(Math.sign(out['dual-docks'].viewDir.z), -1);

  // 地铁斜坡：坡道中点 along = (2 + 12) / 2 = 7，沿 dx=1 方向。
  assert.ok(Math.abs(out['metro-slope'].anchor.x - (-2783)) < 1e-9);
  assert.equal(out['metro-slope'].anchor.z, -10);
  assert.equal(out['metro-slope'].anchor.y, 1.8);
  assert.equal(out['metro-slope'].detail.heightSource, 'walking-surface-at-slope-mid');

  // 太平北口：非空挂载门楼 bbox 中心，视线垂直长轴并朝向太平老街摊位一侧。
  assert.equal(out['taiping-north-gate'].anchor.x, -3308);
  assert.equal(out['taiping-north-gate'].anchor.z, 181);
  assert.equal(out['taiping-north-gate'].anchor.y, 3.4);
  assert.ok(Math.abs(out['taiping-north-gate'].lookAtY - 7) < 1e-9);
  assert.deepEqual(out['taiping-north-gate'].viewDir, { x: 0, z: 1 });
});

test('missing anchors are explicitly marked missing and never fall back to catalog or wrong spots', () => {
  // 空挂载快照：即便仓内 data/street-life.json 有坐标，也绝不拿 catalog 坐标伪造。
  const catalog = JSON.parse(readFileSync(join(PROJECT_DIR, 'data', 'street-life.json'), 'utf8'));
  assert.ok(catalog.spots.length > 0, 'catalog sanity');
  const empty = resolveObservationAnchors({ streetSpots: [], sceneAnchors: [], metroExits: [], gateNodes: [] });
  for (const key of SPEC_KEYS) {
    assert.equal(empty[key].status, 'missing');
    assert.equal(empty[key].anchor, null);
    assert.equal(typeof empty[key].missingReason, 'string');
    assert.ok(empty[key].missingReason.length > 0);
  }

  // 坡子街豆腐：其他豆腐摊已挂载也不能冒充 pozi-tofu；五一茶亭同理。
  const swapped = makeFullSnapshot();
  swapped.streetSpots = swapped.streetSpots.filter((s) => s.id !== 'pozi-tofu' && s.id !== 'wuyi-tea');
  swapped.streetSpots.push({ id: 'taiping-tofu', kind: 'tofu', x: -3306.75, y: 3.4, z: 252.73, yaw: 1.57 });
  swapped.streetSpots.push({ id: 'xiangjiang-promenade-tea', kind: 'tea', x: -3512, y: 5, z: 1279, yaw: 2.2 });
  const swappedOut = resolveObservationAnchors(swapped);
  assert.equal(swappedOut['pozi-tofu'].status, 'missing');
  assert.equal(swappedOut['pozi-tofu'].anchor, null);
  assert.equal(swappedOut['wuyi-tea'].status, 'missing');
  assert.equal(swappedOut['wuyi-tea'].anchor, null);
  // 另一摊不受豆腐摊影响，仍可定位（此快照无 noodles 时亦须 missing）。
  assert.equal(swappedOut['other-stall'].status, 'ok');
  swapped.streetSpots = swapped.streetSpots.filter((s) => s.kind !== 'noodles');
  assert.equal(resolveObservationAnchors(swapped)['other-stall'].status, 'missing');

  // 双车架只挂了一边：整体 missing，不得拿单边当双车架。
  const halfDock = makeFullSnapshot();
  halfDock.streetSpots = halfDock.streetSpots.filter((s) => s.kind !== 'scooter-dock');
  const halfDockOut = resolveObservationAnchors(halfDock)['dual-docks'];
  assert.equal(halfDockOut.status, 'missing');
  assert.equal(halfDockOut.anchor, null);
  assert.deepEqual(halfDockOut.detail.missingMembers, ['scooter-dock']);

  // 显式 override 指定的 spotId 未挂载：严格 missing，不静默换其它点。
  const overrideOut = resolveObservationAnchors(makeFullSnapshot(), { overrides: { 'wuyi-tea': { spotId: 'nonexistent-tea' } } });
  assert.equal(overrideOut['wuyi-tea'].status, 'missing');
  assert.match(overrideOut['wuyi-tea'].missingReason, /override spot 'nonexistent-tea'/);
});

test('anchor fallbacks and height derivation stay honest for docks, stalls, metro and gate', () => {
  // 另一摊允许在其它 noodles 挂载点上 kind-fallback，且显式记录 matchedBy。
  const s = makeFullSnapshot();
  s.streetSpots = s.streetSpots.filter((sp) => sp.kind !== 'noodles');
  s.streetSpots.push({ id: 'custom-noodles', kind: 'noodles', x: 10, y: 2, z: 20, yaw: Math.PI / 2 });
  const fb = resolveObservationAnchors(s)['other-stall'];
  assert.equal(fb.status, 'ok');
  assert.equal(fb.detail.spotId, 'custom-noodles');
  assert.equal(fb.detail.matchedBy, 'kind-fallback');
  // yaw = PI/2 → 招牌法线 +X，视线指向 -X。
  assert.ok(Math.abs(fb.viewDir.x - -1) < 1e-9);
  assert.ok(Math.abs(fb.viewDir.z) < 1e-9);

  // 地铁高程回退到 baseY + profile 踏步公式；完全无高程则 missing（绝不填 y=0）。
  const m = makeFullSnapshot();
  m.metroExits[0].slopeY = null;
  m.metroExits[0].baseY = 4.3;
  const mOut = resolveObservationAnchors(m)['metro-slope'];
  assert.equal(mOut.status, 'ok');
  assert.equal(mOut.detail.heightSource, 'baseY+profile-tread');
  assert.ok(Number.isFinite(mOut.anchor.y) && mOut.anchor.y !== 0);

  m.metroExits[0].baseY = null;
  const mMissing = resolveObservationAnchors(m)['metro-slope'];
  assert.equal(mMissing.status, 'missing');
  assert.equal(mMissing.anchor, null);

  // override exitId 优先且严格。
  const mOverride = resolveObservationAnchors(makeFullSnapshot(), { overrides: { 'metro-slope': { exitId: 'no-such-exit' } } })['metro-slope'];
  assert.equal(mOverride.status, 'missing');

  // 空 gateRoot 组（0 个 Mesh）不算已挂载门楼。
  const g = makeFullSnapshot();
  g.gateNodes[0].meshCount = 0;
  assert.equal(resolveObservationAnchors(g)['taiping-north-gate'].status, 'missing');
});

// ---------------------------------------------------------------------------
// 2. 机位矩阵生成
// ---------------------------------------------------------------------------

test('camera presets place eye at exact distance, azimuth and eye height', () => {
  const anchorRecord = {
    status: 'ok',
    anchor: { x: 100, y: 5, z: 200 },
    groundY: 5,
    lookAtY: 6.2,
    viewDir: { x: 0, z: -1 },
  };
  const front = buildCameraPose({ anchorRecord, preset: CAMERA_PRESETS.find((p) => p.id === 'front-8m') });
  assert.ok(Math.abs(front.eye.x - 100) < 1e-9);
  assert.ok(Math.abs(front.eye.z - (200 + 8)) < 1e-9);
  assert.equal(front.eye.y, 5 + 1.7);
  assert.deepEqual(front.target, { x: 100, y: 6.2, z: 200 });

  const oblique = buildCameraPose({ anchorRecord, preset: CAMERA_PRESETS.find((p) => p.id === 'oblique-2m') });
  const hDist = Math.hypot(oblique.eye.x - oblique.target.x, oblique.eye.z - oblique.target.z);
  assert.ok(Math.abs(hDist - 2) < 1e-9);
  assert.equal(oblique.eye.y, 5 + 1.65);
  const dirToTarget = { x: (oblique.target.x - oblique.eye.x) / hDist, z: (oblique.target.z - oblique.eye.z) / hDist };
  const cosAngle = dirToTarget.x * 0 + dirToTarget.z * -1;
  assert.ok(Math.abs(Math.acos(Math.max(-1, Math.min(1, cosAngle))) - (38 * Math.PI) / 180) < 1e-9);

  assert.throws(() => buildCameraPose({ anchorRecord: { status: 'missing' }, preset: CAMERA_PRESETS[0] }), /status="ok"/);
  assert.throws(() => buildCameraPose({ anchorRecord: { ...anchorRecord, viewDir: { x: 0, z: 0 } }, preset: CAMERA_PRESETS[0] }), /viewDir/);
  assert.throws(() => buildCameraPose({ anchorRecord, preset: { ...CAMERA_PRESETS[0], distance: NaN } }), /distance/);
});

test('buildObservationMatrix covers 6 points x 3 presets x 4 environments x desktop/mobile with DPR 1 and 2', () => {
  const entries = buildObservationMatrix();
  assert.equal(entries.length, 144);
  assert.equal(new Set(entries.map((e) => e.id)).size, 144);
  for (const e of entries) assert.match(e.id, /^[a-zA-Z0-9._-]+$/, `id must be filename-safe: ${e.id}`);

  assert.deepEqual([...new Set(entries.map((e) => e.anchorKey))].sort(), [...SPEC_KEYS].sort());
  assert.deepEqual([...new Set(entries.map((e) => e.cameraPresetId))], CAMERA_PRESETS.map((p) => p.id));
  assert.deepEqual([...new Set(entries.map((e) => e.environmentId))], ['sunny-noon', 'dusk', 'clear-night', 'rain-night']);
  assert.equal(entries.find((e) => e.environmentId === 'sunny-noon').weather, 'clear');
  assert.equal(entries.find((e) => e.environmentId === 'dusk').weather, 'clear');
  assert.equal(entries.find((e) => e.environmentId === 'clear-night').weather, 'clear');
  assert.equal(entries.find((e) => e.environmentId === 'rain-night').weather, 'rain');

  for (const e of entries.filter((x) => x.deviceId === 'desktop')) assert.equal(e.dpr, 1);
  for (const e of entries.filter((x) => x.deviceId === 'mobile')) assert.equal(e.dpr, 2);
  assert.equal(DEVICE_PROFILES.find((d) => d.id === 'mobile').mobile, true);

  // dprs:[1,2] 交叉模式覆盖 desktop/mobile 各自的 DPR 1 与 DPR 2。
  const fullDpr = buildObservationMatrix({ dprs: [1, 2] });
  assert.equal(fullDpr.length, 288);
  const combos = new Set(fullDpr.map((e) => `${e.deviceId}@${e.dpr}`));
  assert.deepEqual([...combos].sort(), ['desktop@1', 'desktop@2', 'mobile@1', 'mobile@2']);

  // 缺锚点不丢项，标 status='missing' 且 pose=null。
  const anchors = resolveObservationAnchors(makeFullSnapshot());
  anchors['wuyi-tea'] = { ...anchors['wuyi-tea'], status: 'missing', anchor: null, missingReason: 'synthetic missing for test' };
  const withAnchors = buildObservationMatrix({ anchors });
  const missingEntries = withAnchors.filter((e) => e.anchorKey === 'wuyi-tea');
  assert.equal(missingEntries.length, 24);
  for (const e of missingEntries) {
    assert.equal(e.status, 'missing');
    assert.equal(e.pose, null);
    assert.equal(e.missingReason, 'synthetic missing for test');
  }
  const readyEntries = withAnchors.filter((e) => e.anchorKey !== 'wuyi-tea');
  assert.equal(readyEntries.length, 120);
  for (const e of readyEntries) {
    assert.equal(e.status, 'ready');
    assert.ok(Number.isFinite(e.pose.eye.x) && Number.isFinite(e.pose.target.y));
  }

  assert.equal(buildObservationMatrix({ pointKeys: ['pozi-tofu'], dprs: [1] }).length, 24);
  assert.equal(buildObservationMatrix({ pointKeys: ['pozi-tofu'], deviceIds: ['desktop'], dprs: [1] }).length, 12);
  assert.throws(() => buildObservationMatrix({ pointKeys: ['no-such-point'] }), /Unknown pointKey/);
  assert.throws(() => buildObservationMatrix({ environmentIds: ['noon-fog'] }), /Unknown environmentId/);
});

// ---------------------------------------------------------------------------
// 3. 指标聚合与零 PointLight / 缺测校验
// ---------------------------------------------------------------------------

test('summarizeSamples reports explicit missing instead of zero when samples absent or invalid', () => {
  const empty = summarizeSamples([]);
  assert.deepEqual(empty, {
    status: 'missing', count: 0, p50: null, p95: null, min: null, max: null, mean: null,
    missingReason: 'no valid samples collected',
  });
  const invalid = summarizeSamples([NaN, Infinity, -5], { minValue: 0, missingReason: 'GPU timer disjoint' });
  assert.equal(invalid.status, 'missing');
  assert.equal(invalid.p50, null);
  assert.equal(invalid.missingReason, 'GPU timer disjoint');

  const s = summarizeSamples([10, 20, 30, 40, 100]);
  assert.equal(s.status, 'measured');
  assert.equal(s.p50, 30); // 最近秩法不插值
  assert.equal(s.p95, 100);
});

test('light type counting and zero PointLight check are fail-closed', () => {
  const lights = summarizeLightTypes([
    { type: 'DirectionalLight', visible: true },
    { type: 'HemisphereLight', visible: true },
    { type: 'AmbientLight', visible: true },
    { type: 'SpotLight', visible: false },
    { type: 'PointLight', isPointLight: true, visible: true },
    { type: 'PointLight', visible: false },
  ]);
  assert.equal(lights.totalLights, 6);
  assert.equal(lights.pointLights, 2);
  assert.equal(lights.visiblePointLights, 1);
  assert.equal(lights.byType.DirectionalLight, 1);
  assert.equal(lights.byType.PointLight, 2);

  assert.deepEqual(checkZeroPointLights({ pointLights: 0 }), { expected: 0, actual: 0, pass: true, status: 'pass', missingReason: null });
  const fail = checkZeroPointLights({ pointLights: 2 });
  assert.equal(fail.pass, false);
  assert.equal(fail.status, 'fail');

  // 缺灯数据绝不判 PASS。
  const missing = checkZeroPointLights({});
  assert.equal(missing.pass, false);
  assert.equal(missing.status, 'missing');
  assert.equal(missing.actual, null);
});

test('buildCaptureMetrics distinguishes measured values, missing GPU metrics and HUD timing sources', () => {
  const measured = buildCaptureMetrics({
    drawCalls: 120, triangles: 45000, textures: 88, geometries: 300,
    frameTimeSamplesMs: [16.6, 16.7, 16.5, 16.7], renderCpuSamplesMs: [4.1, 4.2, 4.0, 4.3],
    gpuTimeSamplesMs: [5.1, 5.2, 5.3],
    hudCanvasSamplesMs: [0.4, 0.5, 0.6],
    lightRecords: [{ type: 'DirectionalLight' }, { type: 'HemisphereLight' }],
    shaderErrors: [], glError: 0,
  });
  assert.equal(measured.drawCalls.value, 120);
  assert.equal(measured.triangles.value, 45000);
  assert.equal(measured.textures.value, 88);
  assert.equal(measured.frameTimeMs.status, 'measured');
  assert.equal(measured.gpuTimeMs.status, 'measured');
  assert.equal(measured.hudDrawMs.status, 'measured');
  assert.equal(measured.hudDrawMs.source, 'minimap-canvas-2d');
  assert.equal(measured.hudDrawMs.approximate, false);
  assert.equal(measured.pointLightCheck.pass, true);

  const missingGpu = buildCaptureMetrics({
    drawCalls: null, triangles: undefined, textures: NaN,
    frameTimeSamplesMs: [33.3, 33.4],
    gpuTimeSamplesMs: [], gpuMissingReason: 'EXT_disjoint_timer_query_webgl2 unavailable',
    hudCanvasSamplesMs: [], hudMissingReason: '#mini-map hidden',
    uiStageSummary: { p50: 1.25, p95: 2.5, count: 30 },
    lightRecords: [],
  });
  assert.equal(missingGpu.drawCalls.status, 'missing');
  assert.equal(missingGpu.drawCalls.value, null);
  assert.equal(missingGpu.textures.status, 'missing');
  assert.equal(missingGpu.gpuTimeMs.status, 'missing');
  assert.equal(missingGpu.gpuTimeMs.p50, null);
  assert.equal(missingGpu.gpuTimeMs.p95, null);
  assert.equal(missingGpu.gpuTimeMs.missingReason, 'EXT_disjoint_timer_query_webgl2 unavailable');
  assert.equal(missingGpu.hudDrawMs.status, 'measured');
  assert.equal(missingGpu.hudDrawMs.approximate, true);
  assert.equal(missingGpu.hudDrawMs.source, 'frameMetrics.stageMs.ui');
  assert.equal(missingGpu.hudDrawMs.p50, 1.25);

  const hudMissing = buildCaptureMetrics({ lightRecords: [] });
  assert.equal(hudMissing.hudDrawMs.status, 'missing');
  assert.equal(hudMissing.hudDrawMs.p50, null);
});

test('summarizeReport aggregates real samples and flags PointLight and missing-data regressions', () => {
  const capOk = (id) => ({
    id, status: 'captured',
    metrics: buildCaptureMetrics({
      drawCalls: 100, triangles: 10000, textures: 50, gpuTimeSamplesMs: [4, 5, 6],
      frameTimeSamplesMs: [16, 17], lightRecords: [{ type: 'DirectionalLight' }],
    }),
    sampleValues: { frameTimeMs: [16, 17], renderCpuMs: [3], gpuTimeMs: [4, 5, 6] },
  });
  const capBadLightNoGpu = (id) => ({
    id, status: 'captured',
    metrics: buildCaptureMetrics({
      drawCalls: 110, triangles: 11000, textures: 50, gpuTimeSamplesMs: [],
      lightRecords: [{ type: 'DirectionalLight' }, { type: 'PointLight', isPointLight: true }],
    }),
    sampleValues: { frameTimeMs: [18], renderCpuMs: [4], gpuTimeMs: [] },
  });
  const missing = { id: 'm', status: 'missing', metrics: null };
  const error = { id: 'e', status: 'error', metrics: null };

  const summary = summarizeReport([capOk('a'), capBadLightNoGpu('b'), missing, error]);
  assert.equal(summary.totalMatrixEntries, 4);
  assert.equal(summary.captured, 2);
  assert.equal(summary.missingAnchors, 1);
  assert.equal(summary.captureErrors, 1);
  assert.equal(summary.pointLightCheck.pass, false);
  assert.equal(summary.pointLightCheck.violations.length, 1);
  assert.deepEqual(summary.pointLightCheck.violations, [{ id: 'b', pointLights: 1 }]);
  assert.equal(summary.gpuTimeMs.status, 'measured');
  assert.equal(summary.gpuTimeMs.missingGpuCaptures, 1);
  assert.equal(summary.gpuTimeMs.measuredCaptures, 1);

  // 全部 missing 时零 PointLight 校验不能假 PASS。
  assert.equal(summarizeReport([missing]).pointLightCheck.pass, false);
});

// ---------------------------------------------------------------------------
// PNG 测试编码器与解码/图像对比测试
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([len, typeAndData, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
}

function encodeTestPng({ width, height, rgba, colorType = 6, filterType = 0, bitDepth = 8, interlace = 0 }) {
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const stride = width * channels;
  const unfiltered = [];
  for (let y = 0; y < height; y++) {
    const line = new Uint8Array(stride);
    for (let i = 0; i < width; i++) {
      const si = (y * width + i) * 4;
      const di = i * channels;
      line[di] = rgba[si];
      if (channels >= 3) { line[di + 1] = rgba[si + 1]; line[di + 2] = rgba[si + 2]; }
      if (channels === 4) line[di + 3] = rgba[si + 3];
    }
    unfiltered.push(line);
  }
  const filtered = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const line = unfiltered[y];
    const up = y > 0 ? unfiltered[y - 1] : new Uint8Array(stride);
    const base = y * (stride + 1);
    filtered[base] = filterType;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0;
      const b = up[x];
      const c = x >= channels ? up[x - channels] : 0;
      let outByte;
      if (filterType === 0) outByte = line[x];
      else if (filterType === 1) outByte = line[x] - a;
      else if (filterType === 2) outByte = line[x] - b;
      else if (filterType === 3) outByte = line[x] - ((a + b) >> 1);
      else outByte = line[x] - paeth(a, b, c);
      filtered[base + 1 + x] = outByte & 0xff;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = interlace;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(filtered)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makePixels(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fn(x, y);
      data.set([r, g, b, 255], 4 * (y * width + x));
    }
  }
  return data;
}

test('decodePngToRgba round-trips all PNG row filters (0-4) and color types', () => {
  const width = 9, height = 6;
  const rgba = makePixels(width, height, (x, y) => [(x * 37 + y * 11) & 255, (x * 13 + y * 53) & 255, (x * 91 + y * 7) & 255]);
  for (const filterType of [0, 1, 2, 3, 4]) {
    for (const colorType of [6, 2, 0]) {
      const png = encodeTestPng({ width, height, rgba, colorType, filterType });
      const decoded = decodePngToRgba(png);
      assert.equal(decoded.width, width);
      assert.equal(decoded.height, height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = (y * width + x) * 4;
          assert.equal(decoded.data[idx], rgba[idx], `filter=${filterType} type=${colorType} r at ${x},${y}`);
          if (colorType !== 0) assert.equal(decoded.data[idx + 1], rgba[idx + 1]);
          if (colorType === 0) assert.equal(decoded.data[idx + 1], rgba[idx]);
          assert.equal(decoded.data[idx + 3], 255);
        }
      }
    }
  }
});

test('unsupported or missing PNGs produce explicit missing image metrics, never fake numbers', () => {
  const rgba = makePixels(4, 4, () => [128, 64, 32]);
  const interlaced = encodeTestPng({ width: 4, height: 4, rgba, interlace: 1 });
  assert.throws(() => decodePngToRgba(interlaced), /Unsupported PNG format/);
  const cmp = comparePngBuffers(interlaced, interlaced);
  assert.equal(cmp.status, 'missing');
  assert.match(cmp.missingReason, /PNG decode failed/);
  assert.equal(cmp.psnrDb, undefined);

  const nullCmp = comparePngBuffers(null, Buffer.from('not png'));
  assert.equal(nullCmp.status, 'missing');
});

test('comparePngBuffers and compareRgbaFrames measure PSNR/flicker/luma changes reproducibly', () => {
  const width = 16, height = 12;
  const base = makePixels(width, height, (x, y) => [x * 12 % 256, y * 19 % 256, (x + y) * 7 % 256]);
  const bright = makePixels(width, height, (x, y) => {
    const px = base[4 * (y * width + x)];
    const clamp = (v) => Math.min(255, Math.max(0, v + 40));
    return [clamp(px), clamp(px + 5), clamp(px + 10)];
  });
  const same = comparePngBuffers(encodeTestPng({ width, height, rgba: base }), encodeTestPng({ width, height, rgba: base }));
  assert.equal(same.status, 'measured');
  assert.equal(same.mse, 0);
  assert.equal(same.psnrDb, 99);
  assert.equal(same.highFreqFlicker, 0);

  const diff = comparePngBuffers(encodeTestPng({ width, height, rgba: base }), encodeTestPng({ width, height, rgba: bright }));
  assert.equal(diff.status, 'measured');
  assert.ok(diff.mse > 0);
  assert.ok(diff.psnrDb < 99 && Number.isFinite(diff.psnrDb));
  assert.ok(diff.indirectLift !== null);
  // 同一对输入重复运行结果完全一致（可复现对比）。
  const repeat = comparePngBuffers(encodeTestPng({ width, height, rgba: base }), encodeTestPng({ width, height, rgba: bright }));
  assert.deepEqual(repeat, diff);
  assert.equal(compareRgbaFrames(null, { width, height, data: base }).status, 'missing');
});

// ---------------------------------------------------------------------------
// 4. 报告对比与条件一致性
// ---------------------------------------------------------------------------

function makeReport(label, overrides = {}) {
  const baseMetrics = buildCaptureMetrics({
    drawCalls: 100, triangles: 20000, textures: 40, frameTimeSamplesMs: [16, 16],
    gpuTimeSamplesMs: [5, 5], hudCanvasSamplesMs: [0.4, 0.4],
    lightRecords: [{ type: 'DirectionalLight' }],
  });
  return {
    schemaVersion: 1, kind: 'r20-visual-walk', label,
    meta: { quality: 'high', seed: 6251, unmaskedRenderer: 'NVIDIA RTX', ...overrides.meta },
    captures: [
      { id: 'a', status: 'captured', screenshotFile: 'shots/a.png', metrics: overrides.aMetrics || baseMetrics },
      { id: 'b', status: overrides.bMissing ? 'missing' : 'captured', screenshotFile: overrides.bMissing ? null : 'shots/b.png', metrics: overrides.bMissing ? null : baseMetrics },
    ],
  };
}

test('compareMetricReports compares matched pairs, marks missing pairs and flags regressions', () => {
  const before = makeReport('before');
  const after = makeReport('after', {
    bMissing: true,
    aMetrics: buildCaptureMetrics({
      drawCalls: 120, triangles: 21000, textures: 40, frameTimeSamplesMs: [20, 20],
      gpuTimeSamplesMs: [], hudCanvasSamplesMs: [0.5, 0.5],
      lightRecords: [{ type: 'PointLight', isPointLight: true }],
    }),
  });
  const cmp = compareMetricReports(before, after);
  assert.equal(cmp.summary.comparedPairs, 1);
  assert.equal(cmp.summary.missingPairs, 1);
  assert.equal(cmp.summary.candidatePointLightFailures, 1);
  assert.equal(cmp.summary.candidateZeroPointLightPass, false);
  assert.equal(cmp.summary.drawCallRegressions, 1);

  const a = cmp.pairs.find((p) => p.id === 'a');
  assert.equal(a.status, 'compared');
  assert.equal(a.metrics.drawCalls.delta, 20);
  assert.equal(a.metrics.drawCalls.deltaPct, 20);
  assert.equal(a.metrics.gpuTimeMsP50.status, 'missing');
  assert.equal(a.pointLightRegression, true);

  const b = cmp.pairs.find((p) => p.id === 'b');
  assert.equal(b.status, 'missing');
  assert.deepEqual(b.missingSide, ['candidate']);

  const mismatch = compareMetricReports(before, { ...before, meta: { ...before.meta, quality: 'low' } });
  assert.equal(mismatch.comparable, false);
  assert.equal(mismatch.warnings.length, 1);

  // baseline=0 时 deltaPct 不伪造为 0。
  const zeroBefore = makeReport('z', { aMetrics: buildCaptureMetrics({ drawCalls: 0, textures: 40, lightRecords: [] }) });
  const zeroAfter = makeReport('z2', { aMetrics: buildCaptureMetrics({ drawCalls: 5, textures: 40, lightRecords: [] }) });
  const zCmp = compareMetricReports(zeroBefore, zeroAfter);
  assert.equal(zCmp.pairs.find((p) => p.id === 'a').metrics.drawCalls.deltaPct, null);
});

// ---------------------------------------------------------------------------
// 5. 输出目录安全、CLI 参数与静态红线契约
// ---------------------------------------------------------------------------

test('assertOutsideRepo enforces output outside the repository and CLI parsing validates options', () => {
  const outside = assertOutsideRepo(join(tmpdir(), 'r20-v8-safe-output-dir'), REPO_ROOT);
  assert.ok(isAbsolute(outside));
  assert.throws(() => assertOutsideRepo(join(REPO_ROOT, 'r20-test-inside'), REPO_ROOT), /Refusing to write inside repository/);
  assert.throws(() => assertOutsideRepo(PROJECT_DIR, REPO_ROOT), /Refusing to write inside repository/);

  assert.deepEqual(parseArgs(['--help']), { help: true });
  const parsed = parseArgs(['--point', 'wuyi-tea,pozi-tofu', '--env', 'dusk', '--dpr', '1,2', '--quality', 'medium', '--native-gpu']);
  assert.deepEqual(parsed.pointKeys, ['wuyi-tea', 'pozi-tofu']);
  assert.deepEqual(parsed.environmentIds, ['dusk']);
  assert.deepEqual(parsed.dprs, [1, 2]);
  assert.equal(parsed.quality, 'medium');
  assert.equal(parsed.nativeGpu, true);
  assert.deepEqual(parseArgs(['--dpr', 'all']).dprs, [1, 2]);
  assert.deepEqual(parseArgs(['--compare', 'dirA', 'dirB']).compare, ['dirA', 'dirB']);
  assert.throws(() => parseArgs(['--dpr', 'abc']), /Invalid --dpr/);
  assert.throws(() => parseArgs(['--quality', 'ultra-mega']), /Invalid --quality/);
  assert.throws(() => parseArgs(['--unknown-flag']), /Unknown option/);
  assert.throws(() => parseArgs(['positional-only']), /positional/);
  assert.throws(() => parseArgs(['--point', 'bad-key']), /Unknown pointKey/);
});

test('CLI --help runs without browser and --out inside repository is rejected before launching anything', () => {
  const help = spawnSync(process.execPath, [SCRIPT_FILE, '--help'], { cwd: PROJECT_DIR, encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /R20 实景采集与可复现对比/);

  const insideOut = spawnSync(process.execPath, [SCRIPT_FILE, '--out', join(PROJECT_DIR, 'forbidden-out-dir')], {
    cwd: PROJECT_DIR, encoding: 'utf8',
  });
  assert.notEqual(insideOut.status, 0);
  assert.match(insideOut.stderr, /Refusing to write inside repository/);
  assert.equal(existsSync(join(PROJECT_DIR, 'forbidden-out-dir')), false);
});

test('script source obeys read-only, headless, PointLight and module-isolation contracts', () => {
  const source = readFileSync(SCRIPT_FILE, 'utf8');
  // 文档注释必须写明来源、适用边界与失效条件。
  assert.match(source.slice(0, 4000), /来源（Source）/);
  assert.match(source.slice(0, 4000), /适用边界（Scope & Limits）/);
  assert.match(source.slice(0, 4000), /失效条件（Invalidation Conditions/);
  assert.ok(source.includes(DESIGN_DOC_SHA256));

  assert.doesNotMatch(source, /\bheadless\s*:\s*false\b/);
  const pointCtor = new RegExp('\\bnew\\s+(?:[A-Za-z_$][\\w$]*\\s*\\.\\s*)*Point' + 'Light\\b');
  assert.doesNotMatch(source, pointCtor);
  const reflectCtor = new RegExp('Reflect\\s*\\.\\s*construct\\s*\\([^)]*Point' + 'Light');
  assert.doesNotMatch(source, reflectCtor);

  const specifiers = [];
  for (const m of source.matchAll(/\bimport\s+(?:[^'"]+\s+from\s+)?['"]([^'"]+)['"]/g)) specifiers.push(m[1]);
  for (const m of source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) specifiers.push(m[1]);
  assert.ok(specifiers.length >= 8);
  const unfinished = ['r20-tea', 'r20-snack', 'r20-docks', 'r20-finish', 'r20-mini-icons', 'metro-entrance-render', 'source-architecture'];
  for (const spec of specifiers) {
    for (const mod of unfinished) assert.ok(!spec.includes(mod), `must not import unfinished module ${mod} via ${spec}`);
    if (spec.startsWith('./')) assert.ok(existsSync(resolve(PROJECT_DIR, 'scripts', spec)), `import exists: ${spec}`);
  }
  assert.ok(specifiers.every((s) => s.startsWith('node:') || s.startsWith('./') || s === 'three'), `unexpected non-local import: ${specifiers.join(',')}`);
  // three 只能在浏览器端 evaluate 内通过动态 import 使用，Node 顶层不依赖 three 包。
  assert.equal(specifiers.includes('three'), true);
  const topLevelBlock = source.slice(0, source.indexOf('const SCRIPT_DIR'));
  assert.ok(!topLevelBlock.includes("from 'three'"));
});
