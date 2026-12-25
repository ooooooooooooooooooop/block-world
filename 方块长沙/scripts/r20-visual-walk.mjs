#!/usr/bin/env node
/**
 * R20 近景视觉 V8：昼夜实景采集与可复现对比工具（只读）。
 *
 * 来源（Source）：
 * - 设计方案 brain-visual-polish.md V8（SHA-256 e11a07cce5e77635dcd9d8438914a059ebed7205fd451897c371e38312acfeae）
 *   与探图报告 scout-visual-polish.md。
 * - 观测点定位严格依据运行时实际挂载数据，不导入 V1–V7 任何未完成模块：
 *   - 五一茶亭：active `street-life` 挂载列表中的 `wuyi-tea`（优先场景内 `wuyi-tea:steam` 锚点精化位置）。
 *   - 坡子街豆腐：仅 `pozi-tofu`（catalog label 即“坡子街炸豆腐”，district 同名）；缺挂载时记 missing，不回退其他豆腐摊。
 *   - 另一摊：非豆腐小吃分支（`noodles` 类，柜宽 1.55 米、带桌凳分支），优先 `taiping-noodles`、`kaifu-noodles`。
 *   - 双车架：共享单车站点（`bike-dock`，优先 `wuyi-bike-dock`）与共享电单车站点（`scooter-dock`，优先 `wuyi-dock`）成对定位，取中点；任一缺失记 missing。
 *   - 地铁斜坡：`world.debug.getSceneEvidence().surfaceMetro` 已挂载出口记录，在坡道中段取点（高程来自运行时行走面采样或 profile 踏步公式）。
 *   - 太平北口：场景树中 `name === 'heritage-taiping-north-gate'` 且存在可见 Mesh 的节点包围盒中心。
 * - `data/street-life.json` 中的坐标只用于把玩家传送到附近以触发区块流式加载，绝不作为观测锚点输出。
 * - 指标口径：`drawCalls`/`triangles`/`textures` 取 `renderer.info`（与 art-bench 一致，在单次完整渲染期间临时 `autoReset=false` 后复位）；
 *   帧时间取采样窗口内相邻 RAF 间隔 `frameTimeMs` 与单次 `world.render()` CPU 提交耗时 `renderCpuMs`；
 *   GPU 计时仅在 `EXT_disjoint_timer_query_webgl2` 可用且非 disjoint 时给出 `gpuTimeMs`；
 *   HUD 绘制耗时优先给 `#mini-map` Canvas 2D 上下文绘制调用计时（`hudCanvas2dMs`，采样后通过 delete 自有属性恢复原方法），
 *   缺该计时而 `frameMetrics.stageMs.ui` 可用时以 `uiStageMs` 回退并标注 `approximate: true`、`source: 'frameMetrics.stageMs.ui'`。
 * - 图像对比复用既有纯函数模块 `scripts/lib/image-metrics.mjs`（`gen4Metrics`/`resizeMetricImage`）与 Node 内置 `zlib`，
 *   不依赖外部解码库；连帧 A/B 计算 PSNR、MSE、高频闪烁等指标。
 *
 * 适用边界（Scope & Limits）：
 * - 纯只读采集与离线对比：不修改仓库源码、不 route 改写业务模块、不新增点光源（运行时 `pointLightCheck` 要求 PointLight 计数为 0，且缺灯数据时 fail-closed 判不过）。
 * - 所有输出目录必须位于仓库之外（默认 `os.tmpdir()` 下新建 `r20-visual-walk-*` 目录；`--out` 指向仓库内会直接报错，含 realpath 防链接绕过校验）。
 * - 默认 `headless: true`，固定画质（`--quality`）、固定随机种子（LCG seed）、固定 DPR/viewport、时钟暂停（`setManualSimulation(true)`）。
 * - 未构建 `dist` 时本工具不自动构建；请先 `npm run build`，或用 `--url` 指向已在运行的服务。
 * - `frameTimeMs` 与 GPU 计时只在采集环境真实测量后登记；SwiftShader 等软件光栅化器会标注 `gpuClass: 'software'`，其帧时不能代表真实硬件 GPU 帧率，正式性能验收请用 `--native-gpu` 硬件运行。
 * - `hudCanvas2dMs` 只覆盖 `#mini-map` 2D 画布绘制调用段的 CPU 耗时，不含 WebGL 场景合成与 GPU 端呈现；`uiStageMs` 是调度器整个 `ui` 阶段耗时（更宽口径）。两者均不伪装成纯 GPU HUD 合成耗时。
 * - 连帧 PSNR/闪烁指标是在固定机位、模拟暂停下相邻两次渲染帧的像素差，反映 TAA/水面/雨效等着色器时域抖动，不等同于长路线行进录像验收；路线行进闪烁、卸载重进与盲看评分归 V9 联合验收。
 * - 坐标来源诚实契约：街摊点位本身为布景估算（catalog `source: 'curated-street-life-estimate'`），本脚本报告的坐标是运行时场景锚点/节点位置，不是测绘 GPS 坐标。
 *
 * 失效条件（Invalidation Conditions — 满足任一即应复核本脚本定位/口径后再采信）：
 * 1. `src/street-life.mjs` 的 `getStreetLifeSpots` active 过滤口径、`street-life` 根组名或 `:steam`/座位/`glbSlot` 锚点命名约定改变；
 * 2. `data/street-life.json` 中 `wuyi-tea`/`pozi-tofu`/`taiping-noodles`/`wuyi-bike-dock`/`wuyi-dock` id 改名或新增同类布点导致“另一摊”候选顺序歧义；
 * 3. `src/source-architecture.mjs` 门楼节点名 `heritage-taiping-north-gate` 或 `independentGate` 绑定条件改变；
 * 4. `src/metro-entrance-profile.mjs` 的 `profile`（`length`/`landingLength`/`topRise`/`depth`/`stairSteps`/`dx`/`dz`）语义或坡向公式改变；
 * 5. `window.__game` 调试接口（`world.restore`、`world.render`、`setClockHour`、`setWeather`、`getStreetLifeSpots`、`getSceneEvidence`、`debug.getWalkingSurfaceAt`）变更或 `Scene.prototype.onBeforeRender` 捕获主相机顺序改变（例如平面反射先于主相机渲染）；
 * 6. 渲染浮点原点重定基方式改变导致 `renderOrigin = getSceneEvidence().cameraPose - camera.position` 推导不成立（`cameraDriftMeters` 会暴露一部分姿态漂移）；
 * 7. `src/frame-metrics.mjs` stage 名称（`ui`）改变或 `scripts/lib/image-metrics.mjs` `gen4Metrics` 字段结构改变；
 * 8. 对比两次采集时若 `quality`、`seed`、`viewport`/`dpr`、环境 `hour`/`weather` 或 `unmaskedRenderer` 不一致，结果仅作参考并在 `comparison.warnings` 显式标注（`comparable: false`）。
 */

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { gen4Metrics, resizeMetricImage } from './lib/image-metrics.mjs';
import { resolveChromiumPath, resolvePlaywrightPath } from './run-browser-tests.mjs';

export const DESIGN_DOC_SHA256 = 'e11a07cce5e77635dcd9d8438914a059ebed7205fd451897c371e38312acfeae';
export const REPORT_SCHEMA_VERSION = 1;
export const DEFAULT_SEED = 6251;

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const PROJECT_DIR = resolve(SCRIPT_DIR, '..');
export const REPO_ROOT = resolve(PROJECT_DIR, '..');

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

export const OBSERVATION_SPECS = deepFreeze([
  {
    key: 'wuyi-tea',
    label: '五一茶亭',
    kind: 'street',
    spotIds: ['wuyi-tea'],
    fallbackKinds: [],
    lookAtHeightOffset: 1.2,
  },
  {
    key: 'pozi-tofu',
    label: '坡子街豆腐',
    kind: 'street',
    spotIds: ['pozi-tofu'],
    fallbackKinds: [],
    lookAtHeightOffset: 1.15,
  },
  {
    key: 'other-stall',
    label: '另一摊',
    kind: 'street',
    spotIds: ['taiping-noodles', 'kaifu-noodles'],
    fallbackKinds: ['noodles'],
    lookAtHeightOffset: 1.15,
  },
  {
    key: 'dual-docks',
    label: '双车架',
    kind: 'dock-pair',
    bikeIds: ['wuyi-bike-dock'],
    scooterIds: ['wuyi-dock'],
    lookAtHeightOffset: 0.7,
  },
  {
    key: 'metro-slope',
    label: '地铁斜坡',
    kind: 'metro',
    lookAtHeightOffset: 0.4,
  },
  {
    key: 'taiping-north-gate',
    label: '太平北口',
    kind: 'gate',
    nodeName: 'heritage-taiping-north-gate',
    lookAtHeightOffset: 0,
  },
]);

export const CAMERA_PRESETS = deepFreeze([
  { id: 'oblique-2m', label: '2米斜侧', distance: 2, azimuthOffsetDeg: 38, eyeAboveGround: 1.65, fov: 50 },
  { id: 'front-8m', label: '8米正面', distance: 8, azimuthOffsetDeg: 0, eyeAboveGround: 1.7, fov: 50 },
  { id: 'street-distant', label: '街区远景', distance: 36, azimuthOffsetDeg: 22, eyeAboveGround: 18, fov: 50 },
]);

export const ENVIRONMENT_PRESETS = deepFreeze([
  { id: 'sunny-noon', label: '晴午', hour: 12.5, weather: 'clear' },
  { id: 'dusk', label: '黄昏', hour: 18.5, weather: 'clear' },
  { id: 'clear-night', label: '晴夜', hour: 22, weather: 'clear' },
  { id: 'rain-night', label: '雨夜', hour: 22, weather: 'rain' },
]);

export const DEVICE_PROFILES = deepFreeze([
  { id: 'desktop', label: '桌面', viewport: { width: 1440, height: 900 }, mobile: false, touch: false, defaultDpr: 1 },
  { id: 'mobile', label: '手机', viewport: { width: 390, height: 844 }, mobile: true, touch: true, defaultDpr: 2 },
]);

const SPEC_BY_KEY = new Map(OBSERVATION_SPECS.map((s) => [s.key, s]));

// ---------------------------------------------------------------------------
// 纯函数：数值汇总、光照与指标聚合（不依赖 DOM / Three.js）
// ---------------------------------------------------------------------------

function finiteOrNull(value) {
  return Number.isFinite(value) ? value : null;
}

function round4(value) {
  return Number.isFinite(value) ? Math.round(value * 10000) / 10000 : null;
}

export function percentileNearestRank(sortedValues, fraction) {
  if (!sortedValues.length) return null;
  const idx = Math.max(0, Math.min(sortedValues.length - 1, Math.ceil(sortedValues.length * fraction) - 1));
  return sortedValues[idx];
}

/**
 * 非负有限样本汇总。样本为空/全非法时显式 `status: 'missing'` 且 p50/p95/min/max/mean 全为 null，绝不以 0 冒充缺测。
 */
export function summarizeSamples(values, { minValue = 0, missingReason = 'no valid samples collected' } = {}) {
  const sorted = (Array.isArray(values) ? values : [])
    .filter((v) => Number.isFinite(v) && v >= minValue)
    .sort((a, b) => a - b);
  if (!sorted.length) {
    return {
      status: 'missing',
      count: 0,
      p50: null,
      p95: null,
      min: null,
      max: null,
      mean: null,
      missingReason,
    };
  }
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    status: 'measured',
    count: sorted.length,
    p50: round4(percentileNearestRank(sorted, 0.5)),
    p95: round4(percentileNearestRank(sorted, 0.95)),
    min: round4(sorted[0]),
    max: round4(sorted[sorted.length - 1]),
    mean: round4(sum / sorted.length),
    missingReason: null,
  };
}

export function scalarMetric(value, { missingReason = 'value unavailable' } = {}) {
  const valid = Number.isFinite(value) && value >= 0 ? value : null;
  return valid === null
    ? { status: 'missing', value: null, missingReason }
    : { status: 'measured', value: valid, missingReason: null };
}

/**
 * 运行时灯光类型统计。输入为普通记录数组 [{ type, isPointLight, visible }]。
 */
export function summarizeLightTypes(lightRecords) {
  if (!Array.isArray(lightRecords)) return { byType: {}, totalLights: null, pointLights: null, visiblePointLights: null };
  const byType = {};
  let totalLights = 0;
  let pointLights = 0;
  let visiblePointLights = 0;
  for (const rec of lightRecords) {
    if (!rec || typeof rec !== 'object') continue;
    const type = typeof rec.type === 'string' && rec.type ? rec.type : 'UnknownLight';
    byType[type] = (byType[type] || 0) + 1;
    totalLights += 1;
    const isPoint = rec.isPointLight === true || type === 'PointLight';
    if (isPoint) {
      pointLights += 1;
      if (rec.visible !== false) visiblePointLights += 1;
    }
  }
  return { byType, totalLights, pointLights, visiblePointLights };
}

/**
 * 零 PointLight 校验（fail-closed）：pointLights 缺失/非有限数时判 pass=false、status='missing'。
 */
export function checkZeroPointLights(lightSummary) {
  const actual = lightSummary && Number.isFinite(lightSummary.pointLights) && lightSummary.pointLights >= 0
    ? lightSummary.pointLights
    : null;
  if (actual === null) {
    return {
      expected: 0,
      actual: null,
      pass: false,
      status: 'missing',
      missingReason: 'runtime PointLight count unavailable',
    };
  }
  const pass = actual === 0;
  return {
    expected: 0,
    actual,
    pass,
    status: pass ? 'pass' : 'fail',
    missingReason: null,
  };
}

/**
 * 由单次原始采集样本构造结构化指标清单。
 */
export function buildCaptureMetrics(raw = {}) {
  const lights = raw.lights && Number.isFinite(raw.lights.pointLights)
    ? raw.lights
    : summarizeLightTypes(raw.lightRecords);
  const pointLightCheck = checkZeroPointLights(lights);

  const gpuMissingReason = raw.gpuMissingReason || 'GPU timer query samples unavailable';
  const gpuTimeMs = summarizeSamples(raw.gpuTimeSamplesMs, { missingReason: gpuMissingReason });

  const hudCanvas2dMs = summarizeSamples(raw.hudCanvasSamplesMs, {
    missingReason: raw.hudMissingReason || 'minimap canvas 2D timing unavailable',
  });
  const uiRaw = raw.uiStageSummary;
  const uiStageMs = uiRaw && Number.isFinite(uiRaw.p50) && Number.isFinite(uiRaw.p95) && Number(uiRaw.count) > 0
    ? { status: 'measured', count: uiRaw.count, p50: round4(uiRaw.p50), p95: round4(uiRaw.p95), missingReason: null }
    : { status: 'missing', count: 0, p50: null, p95: null, missingReason: 'frameMetrics.stageMs.ui unavailable' };

  let hudDrawMs;
  if (hudCanvas2dMs.status === 'measured') {
    hudDrawMs = { ...hudCanvas2dMs, source: 'minimap-canvas-2d', approximate: false };
  } else if (uiStageMs.status === 'measured') {
    hudDrawMs = { ...uiStageMs, source: 'frameMetrics.stageMs.ui', approximate: true };
  } else {
    hudDrawMs = {
      status: 'missing',
      count: 0,
      p50: null,
      p95: null,
      source: null,
      approximate: false,
      missingReason: raw.hudMissingReason || uiStageMs.missingReason,
    };
  }

  const shaderErrors = Array.isArray(raw.shaderErrors) ? raw.shaderErrors.filter((m) => typeof m === 'string') : [];
  return {
    drawCalls: scalarMetric(raw.drawCalls, { missingReason: 'renderer.info.render.calls unavailable' }),
    triangles: scalarMetric(raw.triangles, { missingReason: 'renderer.info.render.triangles unavailable' }),
    textures: scalarMetric(raw.textures, { missingReason: 'renderer.info.memory.textures unavailable' }),
    geometries: scalarMetric(raw.geometries, { missingReason: 'renderer.info.memory.geometries unavailable' }),
    frameTimeMs: summarizeSamples(raw.frameTimeSamplesMs, { missingReason: 'RAF frame interval samples unavailable' }),
    renderCpuMs: summarizeSamples(raw.renderCpuSamplesMs, { missingReason: 'world.render CPU samples unavailable' }),
    gpuTimeMs,
    hudDrawMs,
    hudCanvas2dMs,
    uiStageMs,
    lights: {
      byType: lights.byType || {},
      totalLights: finiteOrNull(lights.totalLights),
      pointLights: finiteOrNull(lights.pointLights),
      visiblePointLights: finiteOrNull(lights.visiblePointLights),
    },
    pointLightCheck,
    shaderErrors: { status: 'measured', count: shaderErrors.length, messages: shaderErrors.slice(0, 20) },
    glError: raw.glError === 0 || (Number.isFinite(raw.glError) && raw.glError > 0)
      ? { status: 'measured', value: raw.glError, missingReason: null }
      : { status: 'missing', value: null, missingReason: 'gl.getError unavailable' },
  };
}

/**
 * 汇总整轮采集的 report（输入 captures 数组）。
 */
export function summarizeReport(captures = []) {
  const list = Array.isArray(captures) ? captures : [];
  const captured = list.filter((c) => c && c.status === 'captured');
  const missingAnchors = list.filter((c) => c && c.status === 'missing').length;
  const errors = list.filter((c) => c && c.status === 'error').length;

  const pool = (selector) => captured.flatMap((c) => (Array.isArray(selector(c)) ? selector(c) : []));
  const medianOf = (arr) => {
    const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
    return s.length ? round4(percentileNearestRank(s, 0.5)) : null;
  };
  const scalars = (selector) => {
    const values = captured
      .map((c) => {
        const node = selector(c);
        return node && node.status === 'measured' ? node.value : null;
      })
      .filter(Number.isFinite);
    return {
      status: values.length ? 'measured' : 'missing',
      count: values.length,
      min: values.length ? round4(Math.min(...values)) : null,
      median: medianOf(values),
      max: values.length ? round4(Math.max(...values)) : null,
      missingReason: values.length ? null : 'no measured capture values',
    };
  };

  const pointViolations = [];
  const pointMissing = [];
  for (const c of list) {
    if (!c || c.status !== 'captured' || !c.metrics) continue;
    const pc = c.metrics.pointLightCheck;
    if (!pc || pc.status === 'missing') pointMissing.push(c.id);
    else if (!pc.pass) pointViolations.push({ id: c.id, pointLights: pc.actual });
  }

  const gpuMeasuredCaptures = captured.filter((c) => c.metrics?.gpuTimeMs?.status === 'measured').length;
  const allPointPass = captured.length > 0 && pointViolations.length === 0 && pointMissing.length === 0;

  return {
    totalMatrixEntries: list.length,
    captured: captured.length,
    missingAnchors,
    captureErrors: errors,
    drawCalls: scalars((c) => c.metrics?.drawCalls),
    triangles: scalars((c) => c.metrics?.triangles),
    textures: scalars((c) => c.metrics?.textures),
    frameTimeMs: summarizeSamples(pool((c) => c.sampleValues?.frameTimeMs), { missingReason: 'no pooled frame intervals' }),
    renderCpuMs: summarizeSamples(pool((c) => c.sampleValues?.renderCpuMs), { missingReason: 'no pooled render CPU samples' }),
    gpuTimeMs: {
      ...summarizeSamples(pool((c) => c.sampleValues?.gpuTimeMs), { missingReason: 'no valid GPU timer samples (extension missing / disjoint / software fallback)' }),
      measuredCaptures: gpuMeasuredCaptures,
      missingGpuCaptures: captured.length - gpuMeasuredCaptures,
    },
    pointLightCheck: {
      expected: 0,
      pass: allPointPass,
      status: allPointPass ? 'pass' : (pointMissing.length ? 'missing' : 'fail'),
      violations: pointViolations,
      missingEvidenceCaptures: pointMissing,
    },
  };
}

// ---------------------------------------------------------------------------
// 纯函数：锚点解析与三机位几何
// ---------------------------------------------------------------------------

function isFinitePointXZ(p) {
  return p && Number.isFinite(p.x) && Number.isFinite(p.z);
}

function normalize2(x, z) {
  const len = Math.hypot(x, z);
  if (!(len > 1e-9)) return null;
  return { x: x / len, z: z / len };
}

function missingAnchorRecord(key, label, missingReason, detail = {}) {
  return {
    key,
    label,
    status: 'missing',
    anchor: null,
    groundY: null,
    lookAtY: null,
    viewDir: null,
    source: null,
    missingReason,
    detail,
  };
}

function findPreferredSpot(streetSpots, preferredIds, fallbackKinds) {
  for (const id of preferredIds || []) {
    const hit = streetSpots.find((s) => s && s.id === id);
    if (hit) return { spot: hit, matchedBy: 'preferred-id' };
  }
  for (const kind of fallbackKinds || []) {
    const matches = streetSpots.filter((s) => s && s.kind === kind).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    if (matches[0]) return { spot: matches[0], matchedBy: 'kind-fallback' };
  }
  return { spot: null, matchedBy: null };
}

function findSceneAnchorForSpot(sceneAnchors, spot, preferKinds = ['steam', 'glbSlot', 'seat']) {
  if (!Array.isArray(sceneAnchors)) return null;
  for (const kind of preferKinds) {
    const candidates = sceneAnchors.filter((a) => {
      if (!a || a.kind !== kind || !isFinitePointXZ(a)) return false;
      if (kind === 'steam') return a.name === `${spot.id}:steam` || a.spotId === spot.id || String(a.name).startsWith(`${spot.id}:`);
      if (kind === 'glbSlot') return (spot.glbSlot && a.name === spot.glbSlot) || a.spotId === spot.id || (spot.glbSlot && a.glbSlot === spot.glbSlot);
      return a.spotId === spot.id;
    });
    if (candidates[0]) return candidates[0];
  }
  return null;
}

function buildSingleStreetAnchor(spec, spot, matchedBy, sceneAnchors) {
  const sa = findSceneAnchorForSpot(sceneAnchors, spot, ['steam', 'glbSlot', 'seat']);
  const sx = sa && isFinitePointXZ(sa) ? sa.x : spot.x;
  const sz = sa && isFinitePointXZ(sa) ? sa.z : spot.z;
  const groundY = Number.isFinite(spot.y) ? spot.y : (sa && Number.isFinite(sa.y) ? sa.y : null);
  if (!Number.isFinite(sx) || !Number.isFinite(sz) || groundY === null) {
    return missingAnchorRecord(spec.key, spec.label, 'mounted spot lacks finite world position', { spotId: spot.id, matchedBy });
  }
  const yaw = Number.isFinite(spot.yaw) ? spot.yaw : (sa && Number.isFinite(sa.yaw) ? sa.yaw : 0);
  const yawFallback = !(Number.isFinite(spot.yaw) || (sa && Number.isFinite(sa.yaw)));
  const viewDir = normalize2(-Math.sin(yaw), -Math.cos(yaw));
  const useSaY = Boolean(sa && sa.kind === 'steam' && Number.isFinite(sa.y));
  const lookAtY = useSaY ? sa.y : groundY + spec.lookAtHeightOffset;
  return {
    key: spec.key,
    label: spec.label,
    status: 'ok',
    anchor: { x: sx, y: groundY, z: sz },
    groundY,
    lookAtY,
    viewDir,
    source: sa ? 'scene-anchor+mounted-spot' : 'mounted-spot',
    missingReason: null,
    detail: {
      spotId: spot.id,
      kind: spot.kind,
      labelText: spot.label ?? null,
      district: spot.district ?? null,
      matchedBy,
      sceneAnchorName: sa?.name ?? null,
      sceneAnchorFound: Boolean(sa),
      heightSource: useSaY ? 'steam-scene-anchor-y' : 'mounted-ground-plus-offset',
      yaw,
      yawFallback,
      width: finiteOrNull(spot.width),
      depth: finiteOrNull(spot.depth),
      estimatedCatalogSpot: Boolean(spot.estimated),
    },
  };
}

function metroSlopeOffset(profile, along) {
  const p = profile || {};
  if (![p.approach, p.topRise, p.landingLength, p.length, p.depth, p.stairSteps, p.plinthSteps].every(Number.isFinite)) return null;
  if (along < 0) {
    const idx = Math.max(0, Math.min(p.plinthSteps - 1, Math.floor((along + p.approach) / (p.approach / p.plinthSteps))));
    return (p.topRise * (idx + 1)) / p.plinthSteps;
  }
  if (along < p.landingLength) return p.topRise;
  const run = p.length - p.landingLength;
  if (!(run > 0 && p.stairSteps > 0)) return p.topRise;
  const idx = Math.max(0, Math.min(p.stairSteps - 1, Math.floor((along - p.landingLength) / (run / p.stairSteps))));
  return p.topRise - ((p.topRise + p.depth) * (idx + 1)) / p.stairSteps;
}

function resolveMetroSlope(spec, exits, override) {
  const valid = exits.filter((e) => e && isFinitePointXZ(e) && Number.isFinite(e.dx) && Number.isFinite(e.dz)
    && Math.hypot(e.dx, e.dz) > 1e-6 && e.profile && Number.isFinite(e.profile.length));
  if (override?.exitId) {
    const hit = valid.find((e) => e.id === override.exitId);
    if (!hit) return missingAnchorRecord(spec.key, spec.label, `override metro exit '${override.exitId}' is not mounted`);
    return buildMetroRecord(spec, hit, 'override-exit-id');
  }
  if (!valid.length) {
    return missingAnchorRecord(spec.key, spec.label, 'no mounted surfaceMetro exits with valid profile in loaded chunks');
  }
  const wuyi = valid.filter((e) => typeof e.stationName === 'string' && e.stationName.includes('五一'));
  const pool = wuyi.length ? wuyi : valid;
  const ref = isFinitePointXZ(override?.referenceXz) ? override.referenceXz : null;
  const sorted = [...pool].sort((a, b) => {
    if (ref) {
      const da = Math.hypot(a.x - ref.x, a.z - ref.z);
      const db = Math.hypot(b.x - ref.x, b.z - ref.z);
      if (Math.abs(da - db) > 1e-6) return da - db;
    }
    return String(a.id).localeCompare(String(b.id));
  });
  return buildMetroRecord(spec, sorted[0], wuyi.length ? 'station-name-and-proximity' : 'id-deterministic');
}

function buildMetroRecord(spec, exit, matchedBy) {
  const p = exit.profile || {};
  const along = Number.isFinite(p.landingLength) ? (p.landingLength + p.length) / 2 : p.length / 2;
  const d = normalize2(exit.dx, exit.dz);
  if (!d || !Number.isFinite(along)) {
    return missingAnchorRecord(spec.key, spec.label, 'metro exit has degenerate direction or length', { exitId: exit.id });
  }
  const x = exit.x + d.x * along;
  const z = exit.z + d.z * along;
  let y = Number.isFinite(exit.slopeY) ? exit.slopeY : null;
  let heightSource = y !== null ? 'walking-surface-at-slope-mid' : null;
  if (y === null && Number.isFinite(exit.baseY)) {
    const offset = metroSlopeOffset(p, along);
    if (offset !== null) {
      y = exit.baseY + offset;
      heightSource = 'baseY+profile-tread';
    }
  }
  if (y === null) {
    return missingAnchorRecord(spec.key, spec.label, 'metro slope surface height unavailable (no slopeY/baseY)', { exitId: exit.id });
  }
  const groundY = Number.isFinite(exit.groundY) ? exit.groundY : (Number.isFinite(exit.baseY) ? exit.baseY : y);
  return {
    key: spec.key,
    label: spec.label,
    status: 'ok',
    anchor: { x, y, z },
    groundY,
    lookAtY: y + spec.lookAtHeightOffset,
    viewDir: d,
    source: 'metro-exit-slope',
    missingReason: null,
    detail: {
      exitId: exit.id,
      stationName: exit.stationName ?? null,
      matchedBy,
      along,
      profileLength: p.length,
      profileWidth: finiteOrNull(p.width),
      heightSource,
      source: exit.source ?? null,
    },
  };
}

function resolveGate(spec, gateNodes, override) {
  const nodeName = override?.nodeName || spec.nodeName;
  const valid = gateNodes.filter((g) => g && g.name === nodeName && Number(g.meshCount) > 0
    && isFinitePointXZ(g.min) && isFinitePointXZ(g.max)
    && Number.isFinite(g.min.y) && Number.isFinite(g.max.y)
    && g.max.x >= g.min.x && g.max.z >= g.min.z && g.max.y >= g.min.y);
  if (!valid.length) {
    return missingAnchorRecord(spec.key, spec.label, `scene node '${nodeName}' not found or has no visible mesh descendants`);
  }
  const sorted = [...valid].sort((a, b) => (b.meshCount - a.meshCount) || (a.min.x - b.min.x) || (a.min.z - b.min.z));
  const g = sorted[0];
  const cx = (g.min.x + g.max.x) / 2;
  const cz = (g.min.z + g.max.z) / 2;
  const cy = (g.min.y + g.max.y) / 2;
  const spanX = g.max.x - g.min.x;
  const spanZ = g.max.z - g.min.z;
  // 牌坊长轴为跨间宽度方向，正面视线垂直于长轴。
  let vx = spanX >= spanZ ? 0 : 1;
  let vz = spanX >= spanZ ? 1 : 0;
  const from = override?.viewFromXz;
  if (isFinitePointXZ(from)) {
    if (vx * (from.x - cx) + vz * (from.z - cz) < 0) { vx = -vx; vz = -vz; }
  }
  return {
    key: spec.key,
    label: spec.label,
    status: 'ok',
    anchor: { x: cx, y: g.min.y, z: cz },
    groundY: g.min.y,
    lookAtY: g.min.y + (g.max.y - g.min.y) * 0.45,
    viewDir: { x: vx, z: vz },
    source: 'scene-gate-bbox',
    missingReason: null,
    detail: {
      nodeName,
      meshCount: g.meshCount,
      bbox: { min: g.min, max: g.max, spanX, spanZ, centerY: cy },
      viewDirRule: 'perpendicular-to-long-axis' + (isFinitePointXZ(from) ? '-oriented-to-street' : ''),
    },
  };
}

/**
 * 纯函数：由运行时挂载快照解析 6 个观测锚点（缺锚点显式 missing，绝不伪造坐标）。
 * snapshot: { streetSpots?, sceneAnchors?, metroExits?, gateNodes? } —— 全部为运行时实际挂载结果。
 */
export function resolveObservationAnchors(snapshot = {}, options = {}) {
  const streetSpots = Array.isArray(snapshot.streetSpots) ? snapshot.streetSpots : [];
  const sceneAnchors = Array.isArray(snapshot.sceneAnchors) ? snapshot.sceneAnchors : [];
  const metroExits = Array.isArray(snapshot.metroExits) ? snapshot.metroExits : [];
  const gateNodes = Array.isArray(snapshot.gateNodes) ? snapshot.gateNodes : [];
  const overrides = options.overrides || {};

  const out = {};
  for (const spec of OBSERVATION_SPECS) {
    const override = overrides[spec.key] || null;
    if (spec.kind === 'street') {
      if (override?.spotId) {
        const spot = streetSpots.find((s) => s && s.id === override.spotId);
        out[spec.key] = spot
          ? buildSingleStreetAnchor(spec, spot, 'override-id', sceneAnchors)
          : missingAnchorRecord(spec.key, spec.label, `override spot '${override.spotId}' is not mounted`, { overrideSpotId: override.spotId });
        continue;
      }
      const { spot, matchedBy } = findPreferredSpot(streetSpots, spec.spotIds, spec.fallbackKinds);
      out[spec.key] = spot
        ? buildSingleStreetAnchor(spec, spot, matchedBy, sceneAnchors)
        : missingAnchorRecord(spec.key, spec.label, `target spot (${spec.spotIds.join(', ')}) not mounted in active chunks`, { candidateIds: spec.spotIds });
    } else if (spec.kind === 'dock-pair') {
      const bikeIds = override?.bikeSpotId ? [override.bikeSpotId] : spec.bikeIds;
      const scooterIds = override?.scooterSpotId ? [override.scooterSpotId] : spec.scooterIds;
      const bikePick = findPreferredSpot(streetSpots, bikeIds, override?.bikeSpotId ? [] : ['bike-dock']);
      const scooterPick = findPreferredSpot(streetSpots, scooterIds, override?.scooterSpotId ? [] : ['scooter-dock']);
      const missingMembers = [];
      if (!bikePick.spot) missingMembers.push('bike-dock');
      if (!scooterPick.spot) missingMembers.push('scooter-dock');
      if (missingMembers.length) {
        out[spec.key] = missingAnchorRecord(spec.key, spec.label, `incomplete dock pair: missing ${missingMembers.join(', ')}`, {
          missingMembers,
          bikeSpotId: bikePick.spot?.id ?? null,
          scooterSpotId: scooterPick.spot?.id ?? null,
        });
        continue;
      }
      const bSa = findSceneAnchorForSpot(sceneAnchors, bikePick.spot, ['glbSlot']);
      const sSa = findSceneAnchorForSpot(sceneAnchors, scooterPick.spot, ['glbSlot']);
      const bx = bSa && isFinitePointXZ(bSa) ? bSa.x : bikePick.spot.x;
      const bz = bSa && isFinitePointXZ(bSa) ? bSa.z : bikePick.spot.z;
      const sx = sSa && isFinitePointXZ(sSa) ? sSa.x : scooterPick.spot.x;
      const sz = sSa && isFinitePointXZ(sSa) ? sSa.z : scooterPick.spot.z;
      const by = Number.isFinite(bikePick.spot.y) ? bikePick.spot.y : 0;
      const sy = Number.isFinite(scooterPick.spot.y) ? scooterPick.spot.y : by;
      const yaw = Number.isFinite(bikePick.spot.yaw) ? bikePick.spot.yaw : 0;
      const frontX = -Math.sin(yaw), frontZ = -Math.cos(yaw);
      // 让视线尽量垂直于两车架的连线（并排入画），同时偏向车架正面一侧。
      const axisX = sx - bx, axisZ = sz - bz;
      let perp = normalize2(-axisZ, axisX) || { x: frontX, z: frontZ };
      if (perp.x * frontX + perp.z * frontZ < 0) perp = { x: -perp.x, z: -perp.z };
      const groundY = (by + sy) / 2;
      out[spec.key] = {
        key: spec.key,
        label: spec.label,
        status: 'ok',
        anchor: { x: (bx + sx) / 2, y: groundY, z: (bz + sz) / 2 },
        groundY,
        lookAtY: groundY + spec.lookAtHeightOffset,
        viewDir: perp,
        source: 'mounted-dock-pair-midpoint',
        missingReason: null,
        detail: {
          members: [
            { spotId: bikePick.spot.id, kind: 'bike-dock', x: bx, y: by, z: bz, matchedBy: bikePick.matchedBy },
            { spotId: scooterPick.spot.id, kind: 'scooter-dock', x: sx, y: sy, z: sz, matchedBy: scooterPick.matchedBy },
          ],
          memberSpotIds: [bikePick.spot.id, scooterPick.spot.id],
          pairSpacingMeters: round4(Math.hypot(axisX, axisZ)),
        },
      };
    } else if (spec.kind === 'metro') {
      const refOverride = override?.referenceXz
        ? override
        : { ...override, referenceXz: out['wuyi-tea']?.status === 'ok' ? { x: out['wuyi-tea'].anchor.x, z: out['wuyi-tea'].anchor.z } : null };
      out[spec.key] = resolveMetroSlope(spec, metroExits, refOverride);
    } else if (spec.kind === 'gate') {
      const gateOverride = override?.viewFromXz
        ? override
        : { ...override, viewFromXz: out['other-stall']?.status === 'ok' ? { x: out['other-stall'].anchor.x, z: out['other-stall'].anchor.z } : null };
      out[spec.key] = resolveGate(spec, gateNodes, gateOverride);
    }
  }
  return out;
}

/**
 * 纯函数：给定已解析锚点与机位参数，计算世界坐标下的相机位置 eye、注视点 target 与 FOV。
 */
export function buildCameraPose({ anchorRecord, preset }) {
  if (!anchorRecord || anchorRecord.status !== 'ok' || !isFinitePointXZ(anchorRecord.anchor)) {
    throw new Error('buildCameraPose requires an anchorRecord with status="ok" and finite anchor');
  }
  if (!preset || !Number.isFinite(preset.distance) || preset.distance <= 0) throw new Error('Invalid camera preset distance');
  if (!Number.isFinite(preset.azimuthOffsetDeg)) throw new Error('Invalid camera preset azimuthOffsetDeg');
  if (!Number.isFinite(preset.eyeAboveGround) || preset.eyeAboveGround <= 0) throw new Error('Invalid camera preset eyeAboveGround');
  if (!Number.isFinite(preset.fov) || preset.fov <= 0 || preset.fov >= 170) throw new Error('Invalid camera preset fov');
  const v = anchorRecord.viewDir;
  if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.z) || Math.hypot(v.x, v.z) < 1e-9) {
    throw new Error('anchorRecord.viewDir must be a non-zero horizontal vector');
  }
  const base = normalize2(v.x, v.z);
  const theta = (preset.azimuthOffsetDeg * Math.PI) / 180;
  const cos = Math.cos(theta), sin = Math.sin(theta);
  const dx = base.x * cos - base.z * sin;
  const dz = base.x * sin + base.z * cos;
  const groundY = Number.isFinite(anchorRecord.groundY) ? anchorRecord.groundY : anchorRecord.anchor.y;
  const lookAtY = Number.isFinite(anchorRecord.lookAtY) ? anchorRecord.lookAtY : anchorRecord.anchor.y;
  const target = { x: anchorRecord.anchor.x, y: lookAtY, z: anchorRecord.anchor.z };
  const eye = {
    x: target.x - dx * preset.distance,
    y: groundY + preset.eyeAboveGround,
    z: target.z - dz * preset.distance,
  };
  return { eye, target, fov: preset.fov, horizontalDistance: preset.distance, azimuthOffsetDeg: preset.azimuthOffsetDeg };
}

/**
 * 纯函数：生成观测矩阵（6 点 × 3 机位 × 4 环境 × 桌面/手机 × DPR）。
 * 默认每个设备使用 defaultDpr（桌面 1、手机 2，合计 144 项）；传 `dprs: [1, 2]` 时每个设备交叉两种 DPR（288 项）。
 * 缺锚点的组合不会被静默删除，而是保留在矩阵中并标 `status: 'missing'`、`pose: null`。
 */
export function buildObservationMatrix(options = {}) {
  const pickList = (filter, catalog, idField, name) => {
    if (filter == null) return catalog.map((item) => item[idField]);
    const list = Array.isArray(filter) ? filter : [filter];
    const known = new Set(catalog.map((item) => item[idField]));
    for (const id of list) if (!known.has(id)) throw new Error(`Unknown ${name}: ${id}`);
    return catalog.map((item) => item[idField]).filter((id) => list.includes(id));
  };
  const pointKeys = pickList(options.pointKeys, OBSERVATION_SPECS, 'key', 'pointKey');
  const cameraPresetIds = pickList(options.cameraPresetIds, CAMERA_PRESETS, 'id', 'cameraPresetId');
  const environmentIds = pickList(options.environmentIds, ENVIRONMENT_PRESETS, 'id', 'environmentId');
  const deviceIds = pickList(options.deviceIds, DEVICE_PROFILES, 'id', 'deviceId');
  if (options.dprs != null) {
    const dprs = Array.isArray(options.dprs) ? options.dprs : [options.dprs];
    if (!dprs.length || dprs.some((d) => !Number.isFinite(d) || d <= 0 || d > 4)) throw new Error('Invalid dprs filter');
  }

  const anchors = options.anchors || null;
  const presetsById = new Map(CAMERA_PRESETS.map((p) => [p.id, p]));
  const envsById = new Map(ENVIRONMENT_PRESETS.map((e) => [e.id, e]));
  const devicesById = new Map(DEVICE_PROFILES.map((d) => [d.id, d]));
  const specsByKey = new Map(OBSERVATION_SPECS.map((s) => [s.key, s]));
  const entries = [];

  for (const pointKey of pointKeys) {
    const anchorRecord = anchors ? anchors[pointKey] : null;
    for (const cameraPresetId of cameraPresetIds) {
      const preset = presetsById.get(cameraPresetId);
      for (const environmentId of environmentIds) {
        const env = envsById.get(environmentId);
        for (const deviceId of deviceIds) {
          const device = devicesById.get(deviceId);
          const dprs = options.dprs != null
            ? (Array.isArray(options.dprs) ? [...new Set(options.dprs)] : [options.dprs])
            : [device.defaultDpr];
          for (const dpr of dprs) {
            const id = `${pointKey}__${cameraPresetId}__${environmentId}__${deviceId}-dpr${dpr}`;
            let status = 'missing';
            let missingReason = null;
            let pose = null;
            if (anchorRecord) {
              if (anchorRecord.status === 'ok' && anchorRecord.anchor) {
                status = 'ready';
                pose = buildCameraPose({ anchorRecord, preset });
              } else {
                missingReason = anchorRecord.missingReason || 'anchor missing';
              }
            } else {
              missingReason = 'anchor not resolved';
            }
            entries.push({
              id,
              anchorKey: pointKey,
              label: specsByKey.get(pointKey)?.label ?? pointKey,
              cameraPresetId,
              cameraPresetLabel: preset.label,
              environmentId,
              environmentLabel: env.label,
              hour: env.hour,
              weather: env.weather,
              deviceId,
              deviceLabel: device.label,
              viewport: { ...device.viewport },
              mobile: device.mobile,
              touch: device.touch,
              dpr,
              anchorStatus: anchorRecord ? anchorRecord.status : 'unresolved',
              status,
              missingReason,
              pose,
            });
          }
        }
      }
    }
  }
  return entries;
}

// ---------------------------------------------------------------------------
// 纯函数：PNG 解码（8-bit 非隔行，colorType 0/2/4/6）与图像/指标对比
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePngToRgba(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Invalid PNG signature');
  let offset = 8;
  let ihdr = null;
  const idats = [];
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) throw new Error('Corrupt PNG chunk length');
    if (type === 'IHDR') {
      if (length !== 13) throw new Error('Invalid IHDR length');
      ihdr = {
        width: buf.readUInt32BE(dataStart),
        height: buf.readUInt32BE(dataStart + 4),
        bitDepth: buf[dataStart + 8],
        colorType: buf[dataStart + 9],
        compression: buf[dataStart + 10],
        filterMethod: buf[dataStart + 11],
        interlace: buf[dataStart + 12],
      };
    } else if (type === 'IDAT') {
      idats.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }
  if (!ihdr || !ihdr.width || !ihdr.height || !idats.length) throw new Error('PNG missing IHDR/IDAT');
  if (ihdr.bitDepth !== 8 || ihdr.interlace !== 0 || ihdr.compression !== 0 || ihdr.filterMethod !== 0 || !(ihdr.colorType in PNG_CHANNELS)) {
    throw new Error(`Unsupported PNG format (bitDepth=${ihdr.bitDepth}, colorType=${ihdr.colorType}, interlace=${ihdr.interlace})`);
  }
  const channels = PNG_CHANNELS[ihdr.colorType];
  const stride = ihdr.width * channels;
  const expected = ihdr.height * (stride + 1);
  const inflated = inflateSync(Buffer.concat(idats));
  if (inflated.length !== expected) throw new Error(`PNG scanline byte count mismatch (${inflated.length} != ${expected})`);

  const rawLines = Buffer.alloc(ihdr.height * stride);
  for (let y = 0; y < ihdr.height; y++) {
    const inStart = y * (stride + 1);
    const filter = inflated[inStart];
    if (filter < 0 || filter > 4) throw new Error(`Invalid PNG row filter ${filter}`);
    const outStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const rawByte = inflated[inStart + 1 + x];
      const left = x >= channels ? rawLines[outStart + x - channels] : 0;
      const up = y > 0 ? rawLines[outStart + x - stride] : 0;
      const upLeft = x >= channels && y > 0 ? rawLines[outStart + x - stride - channels] : 0;
      let value;
      if (filter === 0) value = rawByte;
      else if (filter === 1) value = rawByte + left;
      else if (filter === 2) value = rawByte + up;
      else if (filter === 3) value = rawByte + ((left + up) >> 1);
      else value = rawByte + paethPredictor(left, up, upLeft);
      rawLines[outStart + x] = value & 0xff;
    }
  }

  const data = new Uint8ClampedArray(ihdr.width * ihdr.height * 4);
  for (let i = 0, px = ihdr.width * ihdr.height; i < px; i++) {
    const s = i * channels;
    const d = i * 4;
    if (ihdr.colorType === 0) {
      data[d] = data[d + 1] = data[d + 2] = rawLines[s];
      data[d + 3] = 255;
    } else if (ihdr.colorType === 2) {
      data[d] = rawLines[s]; data[d + 1] = rawLines[s + 1]; data[d + 2] = rawLines[s + 2];
      data[d + 3] = 255;
    } else if (ihdr.colorType === 4) {
      data[d] = data[d + 1] = data[d + 2] = rawLines[s];
      data[d + 3] = rawLines[s + 1];
    } else {
      data[d] = rawLines[s]; data[d + 1] = rawLines[s + 1]; data[d + 2] = rawLines[s + 2];
      data[d + 3] = rawLines[s + 3];
    }
  }
  return { data, width: ihdr.width, height: ihdr.height };
}

export function compareRgbaFrames(frameA, frameB) {
  if (!frameA || !frameB) return { status: 'missing', missingReason: 'missing RGBA frame' };
  try {
    const b = frameB.width === frameA.width && frameB.height === frameA.height
      ? frameB
      : resizeMetricImage(frameB, { width: frameA.width, height: frameA.height });
    const result = gen4Metrics(frameA, b);
    return {
      status: 'measured',
      width: frameA.width,
      height: frameA.height,
      psnrDb: round4(result.temporal.psnrDb),
      mse: result.temporal.mse,
      meanAbsDiff: round4(result.temporal.meanAbsDiff),
      highFreqFlicker: round4(result.temporal.highFreqFlicker),
      stabilityScore: round4(result.temporal.stabilityScore),
      indirectLift: round4(result.gi.indirectLift),
      shadowDetailRetentionRatio: round4(result.gi.shadowDetailRetentionRatio),
      scatterLayerContrastDelta: round4(result.volumetric.tyndallShaftContrastDelta),
    };
  } catch (error) {
    return { status: 'missing', missingReason: `image metric failed: ${error.message}` };
  }
}

export function comparePngBuffers(bufA, bufB) {
  if (!bufA || !bufB) return { status: 'missing', missingReason: 'missing PNG buffer on one or both sides' };
  try {
    const a = decodePngToRgba(bufA);
    const b = decodePngToRgba(bufB);
    const size = { width: 640, height: 360 };
    return compareRgbaFrames(resizeMetricImage(a, size), resizeMetricImage(b, size));
  } catch (error) {
    return { status: 'missing', missingReason: `PNG decode failed: ${error.message}` };
  }
}

function metricDelta(before, after) {
  const bVal = before && before.status === 'measured'
    ? (Number.isFinite(before.value) ? before.value : before.p50)
    : null;
  const aVal = after && after.status === 'measured'
    ? (Number.isFinite(after.value) ? after.value : after.p50)
    : null;
  if (bVal === null || aVal === null) return { status: 'missing', before: bVal, after: aVal, delta: null, deltaPct: null };
  const delta = round4(aVal - bVal);
  const deltaPct = bVal !== 0 ? round4(((aVal - bVal) / bVal) * 100) : null;
  return { status: 'measured', before: bVal, after: aVal, delta, deltaPct };
}

function indexCaptures(report) {
  const map = new Map();
  for (const c of report?.captures || []) if (c && typeof c.id === 'string') map.set(c.id, c);
  return map;
}

/**
 * 纯函数：对比两份采集报告（结构化指标 + 光照红线）。图像指标可通过 options.imageComparisons 注入。
 */
export function compareMetricReports(baselineReport, candidateReport, options = {}) {
  const warnings = [];
  const bMeta = baselineReport?.meta || {};
  const cMeta = candidateReport?.meta || {};
  for (const field of ['quality', 'seed']) {
    if (bMeta[field] != null && cMeta[field] != null && bMeta[field] !== cMeta[field]) {
      warnings.push(`meta.${field} differs: baseline=${bMeta[field]} candidate=${cMeta[field]}`);
    }
  }
  if (bMeta.unmaskedRenderer && cMeta.unmaskedRenderer && bMeta.unmaskedRenderer !== cMeta.unmaskedRenderer) {
    warnings.push(`GPU renderer differs: baseline=${bMeta.unmaskedRenderer} candidate=${cMeta.unmaskedRenderer}`);
  }

  const bIndex = indexCaptures(baselineReport);
  const cIndex = indexCaptures(candidateReport);
  const ids = [...new Set([...bIndex.keys(), ...cIndex.keys()])].sort();
  const pairs = [];
  let comparedPairs = 0, missingPairs = 0, candidatePointLightFailures = 0, drawCallRegressions = 0;

  for (const id of ids) {
    const b = bIndex.get(id);
    const c = cIndex.get(id);
    if (!b || !c || b.status !== 'captured' || c.status !== 'captured') {
      missingPairs += 1;
      const missingSide = [!b || b.status !== 'captured' ? 'baseline' : null, !c || c.status !== 'captured' ? 'candidate' : null].filter(Boolean);
      pairs.push({ id, status: 'missing', missingSide, pointLightRegression: Boolean(c && c.status === 'captured' && c.metrics?.pointLightCheck?.pass !== true) });
      continue;
    }
    comparedPairs += 1;
    const bm = b.metrics || {}, cm = c.metrics || {};
    const pointLightRegression = cm.pointLightCheck?.pass !== true;
    if (pointLightRegression) candidatePointLightFailures += 1;
    const drawCalls = metricDelta(bm.drawCalls, cm.drawCalls);
    const textures = metricDelta(bm.textures, cm.textures);
    if (drawCalls.status === 'measured' && drawCalls.delta > 0) drawCallRegressions += 1;
    const gpuTimeMsP50 = metricDelta(bm.gpuTimeMs && { status: bm.gpuTimeMs.status, value: bm.gpuTimeMs.p50 }, cm.gpuTimeMs && { status: cm.gpuTimeMs.status, value: cm.gpuTimeMs.p50 });
    const hudDrawMsP50 = metricDelta(bm.hudDrawMs && { status: bm.hudDrawMs.status, value: bm.hudDrawMs.p50 }, cm.hudDrawMs && { status: cm.hudDrawMs.status, value: cm.hudDrawMs.p50 });
    pairs.push({
      id,
      status: 'compared',
      pointLightRegression,
      metrics: {
        drawCalls,
        triangles: metricDelta(bm.triangles, cm.triangles),
        textures,
        frameTimeMsP50: metricDelta(bm.frameTimeMs && { status: bm.frameTimeMs.status, value: bm.frameTimeMs.p50 }, cm.frameTimeMs && { status: cm.frameTimeMs.status, value: cm.frameTimeMs.p50 }),
        frameTimeMsP95: metricDelta(bm.frameTimeMs && { status: bm.frameTimeMs.status, value: bm.frameTimeMs.p95 }, cm.frameTimeMs && { status: cm.frameTimeMs.status, value: cm.frameTimeMs.p95 }),
        gpuTimeMsP50,
        hudDrawMsP50,
      },
      image: options.imageComparisons?.[id] || { status: 'missing', missingReason: 'image comparison not supplied' },
    });
  }

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    kind: 'r20-visual-walk-comparison',
    baselineLabel: baselineReport?.label ?? null,
    candidateLabel: candidateReport?.label ?? null,
    comparable: warnings.length === 0,
    warnings,
    summary: {
      totalIds: ids.length,
      comparedPairs,
      missingPairs,
      candidatePointLightFailures,
      drawCallRegressions,
      candidateZeroPointLightPass: candidatePointLightFailures === 0,
    },
    pairs,
  };
}

// ---------------------------------------------------------------------------
// 路径与参数（纯函数/同步工具）
// ---------------------------------------------------------------------------

function resolveWithExistingRealpath(target) {
  let current = resolve(target);
  const suffix = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    suffix.unshift(current.slice(parent.length).replace(/^[/\\]/, ''));
    current = parent;
  }
  let baseReal = existsSync(current) ? realpathSync(current) : current;
  for (const part of suffix) baseReal = resolve(baseReal, part);
  return baseReal;
}

export function assertOutsideRepo(targetDir, repoRoot = REPO_ROOT) {
  if (!targetDir || typeof targetDir !== 'string') throw new Error('Output directory is required');
  const root = resolveWithExistingRealpath(repoRoot);
  const target = resolveWithExistingRealpath(targetDir);
  const rel = relative(root, target);
  const inside = rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
  if (inside) {
    throw new Error(`Refusing to write inside repository: target=${target} repo=${root}. Choose a temp directory outside the repo.`);
  }
  return target;
}

const CLI_OPTION_SPEC = Object.freeze({
  '--out': 'value', '--url': 'value', '--root': 'value', '--quality': 'value', '--label': 'value',
  '--point': 'multi', '--preset': 'multi', '--env': 'multi', '--device': 'multi', '--dpr': 'value',
  '--samples': 'value', '--warmup-frames': 'value', '--max-stream-iters': 'value', '--timeout-ms': 'value',
  '--compare': 'two', '--baseline': 'value',
  '--native-gpu': 'bool', '--strict': 'bool', '--help': 'bool',
});

function splitMulti(values) {
  if (!values) return null;
  return [...new Set(values.flatMap((v) => String(v).split(',').map((s) => s.trim()).filter(Boolean)))];
}

function positiveInt(value, flag) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${flag} expects a positive integer, got '${value}'`);
  return n;
}

export function parseArgs(argv = process.argv.slice(2)) {
  const raw = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) { positionals.push(arg); continue; }
    const eq = arg.indexOf('=');
    const key = eq === -1 ? arg : arg.slice(0, eq);
    const kind = CLI_OPTION_SPEC[key];
    if (!kind) throw new Error(`Unknown option: ${key}`);
    if (kind === 'bool') { raw[key] = true; continue; }
    if (kind === 'two') {
      const a = eq === -1 ? argv[++i] : arg.slice(eq + 1);
      const b = argv[++i];
      if (!a || !b || a.startsWith('--') || b.startsWith('--')) throw new Error(`${key} expects two values`);
      raw[key] = [a, b];
      continue;
    }
    const val = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (val == null || val.startsWith('--')) throw new Error(`${key} expects a value`);
    if (kind === 'multi') (raw[key] ||= []).push(val);
    else raw[key] = val;
  }
  if (positionals.length) throw new Error(`Unexpected positional arguments: ${positionals.join(', ')}`);
  if (raw['--help']) return { help: true };

  const quality = raw['--quality'] || 'high';
  if (!['ultra', 'high', 'medium', 'low'].includes(quality)) throw new Error(`Invalid --quality: ${quality}`);

  let dprs = null;
  if (raw['--dpr'] !== undefined) {
    if (raw['--dpr'] === 'all') dprs = [1, 2];
    else {
      dprs = String(raw['--dpr']).split(',').map((s) => Number(s.trim()));
      if (!dprs.length || dprs.some((d) => !Number.isFinite(d) || d <= 0 || d > 4)) throw new Error(`Invalid --dpr: ${raw['--dpr']}`);
    }
  }

  const pointKeys = splitMulti(raw['--point']);
  const cameraPresetIds = splitMulti(raw['--preset']);
  const environmentIds = splitMulti(raw['--env']);
  const deviceIds = splitMulti(raw['--device']);
  // 通过一次空矩阵校验过滤 id 合法性（纯校验）。
  buildObservationMatrix({ pointKeys, cameraPresetIds, environmentIds, deviceIds, dprs: dprs || [1] });

  return {
    help: false,
    compare: raw['--compare'] || null,
    baseline: raw['--baseline'] || null,
    out: raw['--out'] || null,
    url: raw['--url'] || null,
    root: raw['--root'] || null,
    quality,
    label: raw['--label'] || 'r20-visual-walk',
    pointKeys,
    cameraPresetIds,
    environmentIds,
    deviceIds,
    dprs,
    samples: raw['--samples'] ? positiveInt(raw['--samples'], '--samples') : 12,
    warmupFrames: raw['--warmup-frames'] ? positiveInt(raw['--warmup-frames'], '--warmup-frames') : 16,
    maxStreamIters: raw['--max-stream-iters'] ? positiveInt(raw['--max-stream-iters'], '--max-stream-iters') : 360,
    timeoutMs: raw['--timeout-ms'] ? positiveInt(raw['--timeout-ms'], '--timeout-ms') : 180000,
    nativeGpu: Boolean(raw['--native-gpu']) || process.env.BROWSER_QA_NATIVE_GPU === '1',
    strict: Boolean(raw['--strict']),
  };
}

// ---------------------------------------------------------------------------
// 浏览器端执行函数（自包含，不引用模块作用域变量；只读采集）
// ---------------------------------------------------------------------------

// 传送到候选点附近并驱动流式加载，返回当前实际挂载快照。
async function pageVisitAndSnapshot({ hint, maxStreamIters, gateNodeName }) {
  const app = window.__game;
  const world = app?.world;
  if (!world) throw new Error('window.__game.world unavailable (page must load with ?debug=1)');
  app.setManualSimulation?.(true);

  let restoreOk = false;
  if (hint) {
    const offsets = [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2], [4, 0], [-4, 0]];
    for (const [dx, dz] of offsets) {
      try {
        if (await world.restore({ x: hint.x + dx, z: hint.z + dz })) { restoreOk = true; break; }
      } catch { /* try next offset */ }
    }
  }
  for (let i = 0; i < maxStreamIters; i++) {
    try { world.pumpStreaming?.(16); } catch { /* ignore */ }
    if (i >= 12 && world.hasBuiltNeighborhood?.()) break;
    await new Promise((r) => requestAnimationFrame(r));
  }

  // 惰性捕获主场景与相机引用：首个 Scene.prototype.onBeforeRender 的透视相机调用即主渲染入口。
  let refs = globalThis.__r20WalkRefs || null;
  if (!refs) {
    const THREE = await import('three');
    const orig = THREE.Scene.prototype.onBeforeRender;
    let captured = null;
    THREE.Scene.prototype.onBeforeRender = function onBeforeRenderHook(r, s, c, ...rest) {
      if (!captured && c && c.isPerspectiveCamera) captured = { renderer: r, scene: this, camera: c };
      return orig.call(this, r, s, c, ...rest);
    };
    try { world.render(); } finally { THREE.Scene.prototype.onBeforeRender = orig; }
    if (captured) {
      refs = captured;
      globalThis.__r20WalkRefs = refs;
    }
  }
  if (!refs) return { restoreOk, neighborhoodReady: Boolean(world.hasBuiltNeighborhood?.()), refsMissing: true, streetSpots: [], sceneAnchors: [], metroExits: [], gateNodes: [] };

  const { scene, camera, renderer } = refs;
  world.render();
  const ev = world.getSceneEvidence();
  const ox = (Number(ev?.cameraPose?.x) || 0) - (Number(camera.position.x) || 0);
  const oz = (Number(ev?.cameraPose?.z) || 0) - (Number(camera.position.z) || 0);

  const THREE = await import('three');
  const vec = new THREE.Vector3();
  const toWorldXZ = (obj) => {
    obj.updateWorldMatrix(true, false);
    vec.setFromMatrixPosition(obj.matrixWorld);
    return { x: vec.x + ox, y: vec.y, z: vec.z + oz };
  };

  const streetSpots = (world.getStreetLifeSpots?.() || []).map((s) => ({
    id: s.id, kind: s.kind, label: s.label ?? null, district: s.district ?? null,
    x: s.x, y: s.y, z: s.z, yaw: s.yaw, width: s.width, depth: s.depth,
    glbSlot: s.glbSlot ?? null, estimated: Boolean(s.estimated),
  })).filter((s) => s.id && Number.isFinite(s.x) && Number.isFinite(s.z));

  const sceneAnchors = [];
  const gateNodes = [];
  scene.traverse((o) => {
    if (o.name === 'street-life') {
      for (const child of o.children || []) {
        if (!child.isGroup || !child.name) continue;
        const p = toWorldXZ(child);
        if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
        const kind = child.userData?.effectAnchor ? 'steam'
          : child.userData?.seatAnchor ? 'seat'
            : child.userData?.glbSlot ? 'glbSlot' : 'group';
        sceneAnchors.push({
          name: child.name, kind, x: p.x, y: p.y, z: p.z, yaw: child.rotation.y,
          spotId: child.userData?.spotId ?? (child.name.includes(':') ? child.name.split(':')[0] : null),
          glbSlot: child.userData?.glbSlot ?? null,
        });
      }
    }
    if (o.name === gateNodeName) {
      let meshCount = 0;
      o.traverse((m) => { if (m.isMesh && m.visible !== false) meshCount += 1; });
      if (meshCount > 0) {
        const box = new THREE.Box3().setFromObject(o, true);
        if (Number.isFinite(box.min.x) && Number.isFinite(box.max.x) && box.max.x >= box.min.x) {
          gateNodes.push({
            name: o.name, meshCount,
            min: { x: box.min.x + ox, y: box.min.y, z: box.min.z + oz },
            max: { x: box.max.x + ox, y: box.max.y, z: box.max.z + oz },
          });
        }
      }
    }
  });

  const safeSurfaceY = (x, z) => {
    try {
      const y = world.debug?.getWalkingSurfaceAt?.({ x, z });
      return Number.isFinite(y) ? y : null;
    } catch { return null; }
  };
  const rawSurface = (() => { try { return world.getState(); } catch { return null; } })();
  const baseYProbe = rawSurface && Number.isFinite(rawSurface.groundY) ? rawSurface.groundY : null;

  const metroExits = (ev.surfaceMetro || []).filter((e) => e && Number.isFinite(e.x) && Number.isFinite(e.z)).map((exit) => {
    const p = exit.profile || {};
    const along = Number.isFinite(p.landingLength) ? (p.landingLength + p.length) / 2 : p.length / 2;
    const slopeX = exit.x + exit.dx * along;
    const slopeZ = exit.z + exit.dz * along;
    const approachOffset = -Math.max(1, Number(p.approach) || 2) * 0.5;
    const gx = exit.x + exit.dx * approachOffset;
    const gz = exit.z + exit.dz * approachOffset;
    const groundY = safeSurfaceY(gx, gz) ?? safeSurfaceY(exit.x, exit.z) ?? baseYProbe;
    const baseY = safeSurfaceY(exit.x, exit.z) ?? baseYProbe;
    return {
      id: exit.id, x: exit.x, z: exit.z, dx: exit.dx, dz: exit.dz,
      stationName: exit.stationName ?? null, source: exit.source ?? null,
      slopeY: safeSurfaceY(slopeX, slopeZ),
      baseY,
      groundY,
      profile: {
        width: p.width, length: p.length, depth: p.depth, approach: p.approach,
        landingLength: p.landingLength, topRise: p.topRise, stairSteps: p.stairSteps,
        plinthSteps: p.plinthSteps, boundaryBand: p.boundaryBand,
      },
    };
  });

  return {
    restoreOk,
    neighborhoodReady: Boolean(world.hasBuiltNeighborhood?.()),
    refsMissing: false,
    renderOrigin: { x: ox, z: oz },
    streetSpots,
    sceneAnchors,
    metroExits,
    gateNodes,
  };
}

// 固定机位采集：只读渲染 + 性能/灯光采样，返回原始样本和 PNG dataURL。
async function pageCapturePose({ pose, env, samples, warmupFrames, maxStreamIters, expectedAnchor, restoreHints }) {
  const streamLimit = Number.isFinite(maxStreamIters) && maxStreamIters > 0 ? Math.min(maxStreamIters, 1200) : 360;
  const app = window.__game;
  const world = app.world;
  app.setManualSimulation?.(true);
  world.setClockSuspended?.(true);
  world.setWeather?.(env.weather);
  if (typeof world.setClockHour === 'function') world.setClockHour(env.hour, { playing: false, immediate: true });
  else app.setTestTime?.(env.hour);

  let playerRestored = false;
  for (const r of restoreHints || []) {
    for (const [dx, dz] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5], [3, 0], [-3, 0], [0, 3], [0, -3]]) {
      try {
        if (await world.restore({ x: r.x + dx, z: r.z + dz })) { playerRestored = true; break; }
      } catch { /* next */ }
    }
    if (playerRestored) break;
  }
  for (let i = 0; i < streamLimit; i++) {
    try { world.pumpStreaming?.(16); } catch { /* ignore */ }
    if (i >= 12 && world.hasBuiltNeighborhood?.()) break;
    await new Promise((r) => requestAnimationFrame(r));
  }

  const refs = globalThis.__r20WalkRefs;
  if (!refs) return { status: 'error', errorMessage: 'renderer/scene/camera refs missing' };
  const { scene, camera, renderer } = refs;
  const THREE = await import('three');
  const gl = renderer.getContext();

  // 灯光类型清单与 PointLight 计数（纯遍历场景图，不增删任何灯）。
  const lightRecords = [];
  scene.traverse((o) => {
    if (o && o.isLight) {
      lightRecords.push({
        type: o.type || o.constructor?.name || 'Light',
        isPointLight: Boolean(o.isPointLight),
        visible: o.visible !== false,
      });
    }
  });

  const anchorStillMounted = () => {
    if (!expectedAnchor || expectedAnchor.status !== 'ok') return false;
    const active = new Set((world.getStreetLifeSpots?.() || []).map((s) => s.id));
    if (expectedAnchor.key === 'taiping-north-gate') {
      const nodeName = expectedAnchor.detail?.nodeName || 'heritage-taiping-north-gate';
      let found = false;
      scene.traverse((o) => {
        if (found || o.name !== nodeName || !o.children?.length) return;
        const wp = new THREE.Vector3();
        o.getWorldPosition(wp);
        if (Number.isFinite(wp.x)) found = true;
      });
      return found;
    }
    if (expectedAnchor.key === 'metro-slope') {
      const exitId = expectedAnchor.detail?.exitId;
      const ev = world.getSceneEvidence?.();
      return Boolean(exitId && (ev?.surfaceMetro || []).some((e) => e.id === exitId));
    }
    if (expectedAnchor.key === 'dual-docks') {
      return (expectedAnchor.detail?.memberSpotIds || []).every((id) => active.has(id));
    }
    const spotId = expectedAnchor.detail?.spotId;
    return spotId ? active.has(spotId) : false;
  };

  if (!anchorStillMounted()) {
    return { status: 'missing', missingReason: 'anchor is no longer mounted in active scene after streaming', neighborhoodReady: Boolean(world.hasBuiltNeighborhood?.()) };
  }

  // 计算当前 renderOrigin 偏移后施加固定机位（渲染坐标 = 世界坐标 - renderOrigin）。
  const evBefore = world.getSceneEvidence();
  const ox = (Number(evBefore?.cameraPose?.x) || 0) - (Number(camera.position.x) || 0);
  const oz = (Number(evBefore?.cameraPose?.z) || 0) - (Number(camera.position.z) || 0);
  const applyPose = () => {
    camera.position.set(pose.eye.x - ox, pose.eye.y, pose.eye.z - oz);
    camera.up.set(0, 1, 0);
    camera.lookAt(pose.target.x - ox, pose.target.y, pose.target.z - oz);
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  };
  applyPose();

  // 收集渲染/控制台错误（仅本页监听器范围内的 shader/上下文错误）。
  const localErrors = [];
  const onErr = (e) => { localErrors.push(String(e?.message || e)); };
  window.addEventListener('error', onErr);

  // 预热（含 TAA 子像素收敛与平面反射纹理刷新）。
  for (let i = 0; i < warmupFrames; i++) {
    applyPose();
    world.render();
    await new Promise((r) => requestAnimationFrame(r));
  }

  // 对 #mini-map 的 2D context 实例设置临时自有方法计时包装（结束后 delete 恢复原型方法）。
  const miniCanvas = document.getElementById('mini-map');
  const ctx2d = miniCanvas && typeof miniCanvas.getContext === 'function' ? miniCanvas.getContext('2d') : null;
  let hudAccumMs = 0;
  const wrappedNames = [];
  const restoreHudWrap = () => {
    for (const name of wrappedNames) {
      try { delete ctx2d[name]; } catch { /* ignore */ }
    }
    wrappedNames.length = 0;
  };
  if (ctx2d) {
    try {
      const proto = Object.getPrototypeOf(ctx2d);
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (name === 'constructor') continue;
        const desc = Object.getOwnPropertyDescriptor(proto, name);
        if (!desc || typeof desc.value !== 'function') continue;
        const fn = desc.value;
        Object.defineProperty(ctx2d, name, {
          configurable: true,
          writable: true,
          value: function hudTimedWrapper(...args) {
            const t0 = performance.now();
            try { return fn.apply(this, args); } finally { hudAccumMs += performance.now() - t0; }
          },
        });
        wrappedNames.push(name);
      }
    } catch {
      restoreHudWrap();
    }
  }

  const frameTimeSamplesMs = [];
  const renderCpuSamplesMs = [];
  const hudCanvasSamplesMs = [];
  let lastLoopTime = null;
  let lastHudAccum = 0;

  const timerExt = gl && typeof gl.getExtension === 'function' ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
  const pendingQueries = [];
  let gpuDisjointObserved = false;

  try {
    for (let i = 0; i < samples; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      const nowMs = performance.now();
      if (lastLoopTime !== null) frameTimeSamplesMs.push(Math.max(0, nowMs - lastLoopTime));
      lastLoopTime = nowMs;
      const hudDelta = hudAccumMs - lastHudAccum;
      lastHudAccum = hudAccumMs;

      applyPose();
      let query = null;
      if (timerExt && typeof gl.createQuery === 'function') {
        try { query = gl.createQuery(); } catch { query = null; }
      }
      const t0 = performance.now();
      if (query) {
        try { gl.beginQuery(timerExt.TIME_ELAPSED_EXT, query); } catch { /* leave query null */ }
      }
      world.render();
      if (query) {
        try {
          gl.endQuery(timerExt.TIME_ELAPSED_EXT);
          pendingQueries.push(query);
        } catch {
          try { gl.deleteQuery(query); } catch { /* ignore */ }
        }
      }
      renderCpuSamplesMs.push(performance.now() - t0);
      if (ctx2d && wrappedNames.length) hudCanvasSamplesMs.push(Math.max(0, hudDelta));
    }

    // 收 GPU 查询结果（非阻塞轮询，不伪造未完成或 disjoint 的数值）。
    let gpuTimeSamplesMs = [];
    let gpuMissingReason = null;
    if (!timerExt) {
      gpuMissingReason = 'EXT_disjoint_timer_query_webgl2 unavailable';
    } else if (!pendingQueries.length) {
      gpuMissingReason = 'no GPU timer queries created';
    } else {
      for (let wait = 0; wait < 90; wait++) {
        const allReady = pendingQueries.every((q) => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE));
        if (allReady) break;
        await new Promise((r) => requestAnimationFrame(r));
      }
      const disjoint = Boolean(gl.getParameter(timerExt.GPU_DISJOINT_EXT));
      gpuDisjointObserved = disjoint;
      for (const q of pendingQueries) {
        try {
          if (!disjoint && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
            const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
            if (Number.isFinite(ns) && ns >= 0) gpuTimeSamplesMs.push(ns / 1e6);
          }
        } catch { /* skip */ }
        try { gl.deleteQuery(q); } catch { /* ignore */ }
      }
      if (!gpuTimeSamplesMs.length) {
        gpuMissingReason = disjoint
          ? 'GPU_DISJOINT_EXT true during sampling; all GPU timer samples discarded'
          : 'GPU timer queries never became available within timeout';
      }
    }

    // draw calls / triangles / textures（单次完整渲染口径，与 art-bench 一致；测完恢复 autoReset）。
    const prevAutoReset = renderer.info.autoReset;
    let drawCalls = null, triangles = null, textures = null, geometries = null;
    try {
      renderer.info.autoReset = false;
      renderer.info.reset();
      applyPose();
      world.render();
      drawCalls = renderer.info.render.calls;
      triangles = renderer.info.render.triangles;
      textures = renderer.info.memory?.textures ?? null;
      geometries = renderer.info.memory?.geometries ?? null;
    } finally {
      renderer.info.autoReset = prevAutoReset;
      renderer.info.reset();
    }

    let uiStageSummary = null;
    try {
      const fm = app.frameMetrics?.snapshot?.();
      if (fm?.stageMs?.ui) uiStageSummary = { p50: fm.stageMs.ui.p50, p95: fm.stageMs.ui.p95, count: fm.stageMs.ui.count };
    } catch { uiStageSummary = null; }

    const glError = typeof gl.getError === 'function' ? gl.getError() : null;

    // 连帧 A/B（用于固定机位时域稳定性与亮度跳变参考）。
    applyPose();
    world.render();
    const canvas = document.querySelector('#world');
    const pngABase64 = canvas ? canvas.toDataURL('image/png').split(',')[1] : null;
    await new Promise((r) => requestAnimationFrame(r));
    applyPose();
    world.render();
    const pngBBase64 = canvas ? canvas.toDataURL('image/png').split(',')[1] : null;

    const evAfter = world.getSceneEvidence();
    const actualWorldEye = {
      x: Number.isFinite(evAfter?.cameraPose?.x) ? evAfter.cameraPose.x : camera.position.x + ox,
      y: camera.position.y,
      z: Number.isFinite(evAfter?.cameraPose?.z) ? evAfter.cameraPose.z : camera.position.z + oz,
    };
    const cameraDriftMeters = Math.hypot(
      actualWorldEye.x - pose.eye.x,
      actualWorldEye.y - pose.eye.y,
      actualWorldEye.z - pose.eye.z,
    );

    return {
      status: 'captured',
      raw: {
        drawCalls, triangles, textures, geometries,
        frameTimeSamplesMs, renderCpuSamplesMs, gpuTimeSamplesMs, gpuMissingReason,
        hudCanvasSamplesMs, hudMissingReason: ctx2d ? null : '#mini-map canvas or 2D context unavailable',
        uiStageSummary, lightRecords, shaderErrors: localErrors, glError,
      },
      gpuDiagnostics: {
        timerExtensionAvailable: Boolean(timerExt),
        gpuDisjointObserved,
        gpuSampleCount: gpuTimeSamplesMs.length,
      },
      cameraDriftMeters: roundLocal(cameraDriftMeters),
      neighborhoodReady: Boolean(world.hasBuiltNeighborhood?.()),
      playerRestored,
      pngABase64,
      pngBBase64,
    };
  } finally {
    restoreHudWrap();
    window.removeEventListener('error', onErr);
  }
}

function roundLocal(v) {
  return Number.isFinite(v) ? Math.round(v * 10000) / 10000 : null;
}

// ---------------------------------------------------------------------------
// Node 端运行编排（Playwright / 本地静态服务器 / 报告落盘）
// ---------------------------------------------------------------------------

function readCatalogSpots(projectDir = PROJECT_DIR) {
  const file = join(projectDir, 'data', 'street-life.json');
  if (!existsSync(file)) return [];
  const data = JSON.parse(readFileSync(file, 'utf8'));
  return Array.isArray(data?.spots) ? data.spots : [];
}

function findHintSpotsForPoint(pointKey, catalogSpots, overrides = {}) {
  const spec = SPEC_BY_KEY.get(pointKey);
  const ov = overrides[pointKey] || {};
  const out = [];
  const push = (s) => { if (s && Number.isFinite(s.x) && Number.isFinite(s.z) && !out.some((o) => o.x === s.x && o.z === s.z)) out.push(s); };
  if (spec.kind === 'street') {
    const ids = ov.spotId ? [ov.spotId] : spec.spotIds;
    for (const id of ids) push(catalogSpots.find((s) => s.id === id));
    for (const kind of spec.fallbackKinds || []) for (const s of catalogSpots.filter((c) => c.kind === kind)) push(s);
  } else if (spec.kind === 'dock-pair') {
    for (const id of (ov.bikeSpotId ? [ov.bikeSpotId] : spec.bikeIds)) push(catalogSpots.find((s) => s.id === id));
    for (const id of (ov.scooterSpotId ? [ov.scooterSpotId] : spec.scooterIds)) push(catalogSpots.find((s) => s.id === id));
    for (const s of catalogSpots.filter((c) => c.kind === 'bike-dock' || c.kind === 'scooter-dock')) push(s);
  } else if (spec.kind === 'metro') {
    // 地铁出口优先在五一广场周边块内出现；若该处无挂载，再尝试其它站点所在区片。
    const tea = catalogSpots.find((s) => s.id === 'wuyi-tea');
    if (tea) push(tea);
    for (const s of catalogSpots.filter((c) => ['scooter-dock', 'tea', 'tofu'].includes(c.kind))) push(s);
  } else if (spec.kind === 'gate') {
    // 太平老街北口位于太平老街一带；用 catalog 中的太平点位驱动区块加载，绝不作为锚点输出。
    for (const id of ['taiping-noodles', 'taiping-tofu', 'taiping-dock']) push(catalogSpots.find((s) => s.id === id));
    const t0 = out[0];
    if (t0) {
      for (const [dx, dz] of [[0, -120], [0, -60], [0, -200], [60, -120], [-60, -120]]) push({ x: t0.x + dx, z: t0.z + dz });
    }
  }
  return out.slice(0, spec.kind === 'gate' ? 8 : 5);
}

function dedupeSearchHints(list) {
  const out = [];
  for (const item of list) {
    if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.z)) continue;
    if (!out.some((o) => Math.hypot(o.x - item.x, o.z - item.z) < 15)) out.push({ x: item.x, z: item.z });
  }
  return out;
}

async function startLocalServer(rootDir) {
  const absRoot = resolve(rootDir);
  if (!existsSync(join(absRoot, 'index.html'))) {
    throw new Error(`Serving root missing index.html: ${absRoot}. Build with npm run build or pass --root/--url.`);
  }
  const serverRoot = join(absRoot, 'vendor', 'three');
  if (!existsSync(serverRoot)) {
    throw new Error(`Missing built vendor/three under ${absRoot}. Run "npm run build" in 方块长沙 first (or pass --url to an existing server).`);
  }
  const child = spawn(process.execPath, ['scripts/serve.mjs', absRoot], {
    cwd: PROJECT_DIR,
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const [firstChunk] = await new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error('Timed out waiting for local game server to listen')), 30_000);
    child.stdout.once('data', (chunk) => { clearTimeout(timer); resolvePromise([chunk]); });
    child.once('exit', (code) => { clearTimeout(timer); rejectPromise(new Error(`Game server exited early (code=${code})`)); });
  });
  const info = JSON.parse(String(firstChunk).trim().split(/\r?\n/)[0]);
  return {
    url: info.local,
    async stop() {
      child.kill();
      await new Promise((r) => { child.once('exit', r); setTimeout(r, 3000).unref(); });
    },
  };
}

async function openGamePage(browser, baseUrl, deviceRun, opts, errors) {
  const page = await browser.newPage({
    viewport: deviceRun.viewport,
    deviceScaleFactor: deviceRun.dpr,
    isMobile: deviceRun.mobile,
    hasTouch: deviceRun.touch,
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(opts.timeoutMs);
  page.on('pageerror', (e) => errors.push(String(e?.message || e)));
  page.on('console', (msg) => {
    const text = msg.text();
    if (/Shader Error|VALIDATE_STATUS false|THREE\.WebGLProgram|CONTEXT_LOST|GL_INVALID/.test(text)) errors.push(text);
  });
  await page.addInitScript(({ seed, quality }) => {
    let s = seed >>> 0;
    Math.random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    try { localStorage.setItem('block-changsha-quality', quality); } catch { /* storage disabled */ }
  }, { seed: DEFAULT_SEED, quality: opts.quality });

  await page.goto(new URL('?debug=1', baseUrl).href, { waitUntil: 'domcontentloaded' });
  await page.locator('#welcome[data-boot-state="ready"]').waitFor({ timeout: opts.timeoutMs });
  const clickIfVisible = async (selector) => {
    const loc = page.locator(selector).first();
    if (await loc.count()) {
      try { await loc.click({ timeout: 15000 }); return true; } catch { return false; }
    }
    return false;
  };
  await clickIfVisible('#start-button');
  await clickIfVisible('#character-next');
  const nick = page.locator('#character-nickname');
  if (await nick.count() && await nick.isVisible().catch(() => false)) {
    await nick.fill('R20观测员');
    await clickIfVisible('#character-confirm');
  }
  await page.locator('#topbar').waitFor({ state: 'visible', timeout: opts.timeoutMs });
  await page.evaluate(async () => {
    const app = window.__game;
    app.world.setCameraMode?.('first');
    app.setManualSimulation?.(true);
    await document.fonts?.ready;
  });
  return page;
}

async function readRuntimeMeta(page) {
  return page.evaluate(() => {
    const w = window.__game?.world;
    const canvas = document.querySelector('#world');
    const gl = canvas?.getContext('webgl2');
    let unmasked = null;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) unmasked = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
    }
    const rendererName = w?.getSceneEvidence?.()?.unmaskedRenderer ?? unmasked;
    const str = String(rendererName || '');
    return {
      unmaskedRenderer: rendererName || null,
      glRenderer: gl ? gl.getParameter(gl.RENDERER) : null,
      gpuClass: !str ? 'unknown' : (/swiftshader|llvmpipe|software/i.test(str) ? 'software' : 'hardware'),
      pageQuality: w?.debug?.artLayerHost?.getProfile?.()?.id ?? null,
      innerSize: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
    };
  });
}

function base64ToBuffer(b64) {
  if (typeof b64 !== 'string' || !b64) return null;
  return Buffer.from(b64, 'base64');
}

async function runCaptureCli(opts) {
  const safeLabel = opts.label.replace(/[^a-zA-Z0-9._-]/g, '_');
  const outDir = opts.out
    ? assertOutsideRepo(opts.out)
    : assertOutsideRepo(await mkdtemp(join(tmpdir(), `r20-visual-walk-${safeLabel}-`)));
  await mkdir(outDir, { recursive: true });
  const shotsDir = join(outDir, 'shots');
  await mkdir(shotsDir, { recursive: true });

  let server = null;
  let browser = null;
  const pageErrors = [];
  try {
    let baseUrl = opts.url;
    if (!baseUrl) {
      server = await startLocalServer(opts.root || join(PROJECT_DIR, 'dist'));
      baseUrl = server.url;
    }
    const require = createRequire(import.meta.url);
    const { chromium } = require(resolvePlaywrightPath() || 'playwright');
    const gpuArgs = opts.nativeGpu
      ? ['--use-gl=angle', '--use-angle=d3d11', '--disable-software-rasterizer']
      : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    browser = await chromium.launch({
      executablePath: resolveChromiumPath() || undefined,
      headless: true,
      args: [...gpuArgs, '--enable-webgl', '--ignore-gpu-blocklist'],
    });

    // 先算设备×DPR 运行列表（每组一个独立 page，以便精确设置 deviceScaleFactor）。
    const deviceIds = opts.deviceIds || DEVICE_PROFILES.map((d) => d.id);
    const deviceRuns = [];
    for (const did of deviceIds) {
      const device = DEVICE_PROFILES.find((d) => d.id === did);
      const dprList = opts.dprs || [device.defaultDpr];
      for (const dpr of dprList) {
        deviceRuns.push({ deviceId: did, dpr, viewport: device.viewport, mobile: device.mobile, touch: device.touch, key: `${did}-dpr${dpr}` });
      }
    }

    const pointKeys = opts.pointKeys || OBSERVATION_SPECS.map((s) => s.key);
    const cameraPresetIds = opts.cameraPresetIds || CAMERA_PRESETS.map((p) => p.id);
    const environmentIds = opts.environmentIds || ENVIRONMENT_PRESETS.map((e) => e.id);
    const envById = new Map(ENVIRONMENT_PRESETS.map((e) => [e.id, e]));
    const presetById = new Map(CAMERA_PRESETS.map((p) => [p.id, p]));
    const catalogSpots = readCatalogSpots();
    const overrides = {};
    const perDeviceAnchors = {};
    const captures = [];
    let runtimeMeta = null;
    let totalMatrixEntries = 0;

    for (const dr of deviceRuns) {
      const page = await openGamePage(browser, baseUrl, dr, opts, pageErrors);
      try {
        const meta = await readRuntimeMeta(page);
        if (!runtimeMeta) runtimeMeta = meta;

        // 先解析该设备页内 6 个观测点的实际挂载锚点（逐点传送到邻近流式触发区）。
        const anchors = {};
        for (const pk of pointKeys) {
          const spec = SPEC_BY_KEY.get(pk);
          const hints = dedupeSearchHints(findHintSpotsForPoint(pk, catalogSpots, overrides));
          let resolved = null;
          let lastSnapshot = null;
          let refsUnavailable = false;
          let triedCount = 0;
          for (const hint of hints.length ? hints : [null]) {
            triedCount += 1;
            const snapshot = await page.evaluate(pageVisitAndSnapshot, {
              hint, maxStreamIters: opts.maxStreamIters, gateNodeName: spec.nodeName || 'heritage-taiping-north-gate',
            });
            lastSnapshot = snapshot;
            if (snapshot.refsMissing) { refsUnavailable = true; break; }
            const all = resolveObservationAnchors(snapshot, { overrides });
            resolved = all[pk];
            if (resolved.status === 'ok') break;
          }
          if (refsUnavailable || !resolved) {
            anchors[pk] = {
              key: pk, label: spec.label, status: 'missing', anchor: null, groundY: null, lookAtY: null,
              viewDir: null, source: null, missingReason: 'render refs unavailable in browser session', detail: {},
            };
          } else {
            if (!resolved.detail) resolved.detail = {};
            resolved.detail.hintsTried = triedCount;
            resolved.detail.restoreOkAtDiscovery = Boolean(lastSnapshot?.restoreOk);
            resolved.detail.neighborhoodReadyAtDiscovery = Boolean(lastSnapshot?.neighborhoodReady);
            anchors[pk] = resolved;
          }
        }
        perDeviceAnchors[dr.key] = anchors;

        // 一次性生成该设备页的完整矩阵条目（含缺锚点 missing 项）。
        const matrixForDevice = buildObservationMatrix({
          pointKeys, cameraPresetIds, environmentIds, deviceIds: [dr.deviceId], dprs: [dr.dpr], anchors,
        });
        totalMatrixEntries += matrixForDevice.length;

        // 按观测点分组采集，复用已加载街区，减少重复传送。
        for (const pk of pointKeys) {
          const group = matrixForDevice.filter((m) => m.anchorKey === pk);
          const anchorRecord = anchors[pk];
          const hints = dedupeSearchHints(findHintSpotsForPoint(pk, catalogSpots, overrides));
          const restoreHints = hints.slice(0, 3);

          for (const envId of environmentIds) {
            const env = envById.get(envId);
            for (const cell of group.filter((g) => g.environmentId === envId)) {
              const common = {
                id: cell.id, anchorKey: cell.anchorKey, cameraPresetId: cell.cameraPresetId, cameraPresetLabel: cell.cameraPresetLabel,
                environmentId: cell.environmentId, environmentLabel: cell.environmentLabel, hour: cell.hour, weather: cell.weather,
                deviceId: cell.deviceId, deviceLabel: cell.deviceLabel, dpr: cell.dpr, viewport: cell.viewport,
                anchorStatus: cell.anchorStatus, anchorSummary: summarizeAnchorForReport(anchorRecord),
              };
              if (cell.status !== 'ready' || !cell.pose) {
                captures.push({
                  ...common, status: 'missing', missingReason: cell.missingReason || 'anchor missing', metrics: null,
                  screenshotFile: null, image: { status: 'missing', missingReason: 'anchor missing, no screenshot fabricated' }, temporal: { status: 'missing', missingReason: 'anchor missing' },
                });
                continue;
              }
              try {
                const result = await page.evaluate(pageCapturePose, {
                  pose: cell.pose,
                  env: { hour: env.hour, weather: env.weather },
                  samples: opts.samples,
                  warmupFrames: opts.warmupFrames,
                  maxStreamIters: opts.maxStreamIters,
                  expectedAnchor: anchorRecord,
                  restoreHints,
                });
                if (result.status !== 'captured') {
                  captures.push({
                    ...common,
                    status: result.status === 'error' ? 'error' : 'missing',
                    missingReason: result.missingReason || result.errorMessage || 'capture aborted',
                    errorMessage: result.errorMessage ?? null,
                    neighborhoodReady: result.neighborhoodReady ?? null,
                    metrics: null, screenshotFile: null,
                    image: { status: 'missing', missingReason: 'capture not completed' },
                    temporal: { status: 'missing', missingReason: 'capture not completed' },
                  });
                  continue;
                }
                const screenshotRel = `shots/${cell.id}.png`;
                const bufA = base64ToBuffer(result.pngABase64);
                const bufB = base64ToBuffer(result.pngBBase64);
                if (bufA) await writeFile(join(outDir, screenshotRel), bufA);
                const metrics = buildCaptureMetrics(result.raw || {});
                const temporal = bufA && bufB
                  ? comparePngBuffers(bufA, bufB)
                  : { status: 'missing', missingReason: 'consecutive frame PNG capture unavailable' };
                captures.push({
                  ...common,
                  status: 'captured',
                  screenshotFile: bufA ? screenshotRel : null,
                  cameraPoseWorld: cell.pose,
                  cameraDriftMeters: result.cameraDriftMeters,
                  neighborhoodReady: result.neighborhoodReady,
                  playerRestored: result.playerRestored,
                  gpuDiagnostics: result.gpuDiagnostics,
                  metrics,
                  image: {
                    status: bufA ? 'captured' : 'missing',
                    file: bufA ? screenshotRel : null,
                    missingReason: bufA ? null : 'canvas.toDataURL returned empty',
                  },
                  temporal: {
                    ...temporal,
                    note: 'fixed-camera consecutive rendered frames under suspended simulation (TAA/shader temporal delta, not a locomotion route)',
                  },
                  sampleValues: {
                    frameTimeMs: (result.raw.frameTimeSamplesMs || []).filter(Number.isFinite),
                    renderCpuMs: (result.raw.renderCpuSamplesMs || []).filter(Number.isFinite),
                    gpuTimeMs: (result.raw.gpuTimeSamplesMs || []).filter(Number.isFinite),
                    hudCanvas2dMs: (result.raw.hudCanvasSamplesMs || []).filter(Number.isFinite),
                  },
                });
              } catch (error) {
                captures.push({
                  ...common, status: 'error', missingReason: `capture threw: ${error.message}`, errorMessage: String(error.stack || error.message),
                  metrics: null, screenshotFile: null,
                  image: { status: 'missing', missingReason: 'capture error' },
                  temporal: { status: 'missing', missingReason: 'capture error' },
                });
              }
            }
          }
        }
      } finally {
        await page.close().catch(() => {});
      }
    }

    const gitHead = readGitHead();
    const report = {
      schemaVersion: REPORT_SCHEMA_VERSION,
      kind: 'r20-visual-walk',
      label: opts.label,
      generatedAt: new Date().toISOString(),
      meta: {
        gitHead,
        quality: opts.quality,
        seed: DEFAULT_SEED,
        samples: opts.samples,
        warmupFrames: opts.warmupFrames,
        headless: true,
        nativeGpuRequested: opts.nativeGpu,
        unmaskedRenderer: runtimeMeta?.unmaskedRenderer ?? null,
        gpuClass: runtimeMeta?.gpuClass ?? 'unknown',
        designDocSha256: DESIGN_DOC_SHA256,
        sourceDesign: 'brain-visual-polish.md#V8',
      },
      environment: {
        cameraPresets: CAMERA_PRESETS,
        environmentPresets: ENVIRONMENT_PRESETS,
        deviceProfiles: DEVICE_PROFILES,
        dprsRequested: opts.dprs || 'device-default (desktop 1, mobile 2)',
      },
      anchorsByDevice: perDeviceAnchors,
      summary: summarizeReport(captures),
      pageErrors: pageErrors.slice(0, 50),
      captures,
    };
    await writeReportFiles(outDir, report);
    return { report, outDir };
  } finally {
    await browser?.close().catch(() => {});
    await server?.stop().catch(() => {});
  }
}

function summarizeAnchorForReport(a) {
  if (!a) return null;
  return {
    key: a.key, label: a.label, status: a.status, anchor: a.anchor, lookAtY: a.lookAtY,
    viewDir: a.viewDir, source: a.source, missingReason: a.missingReason,
    spotId: a.detail?.spotId ?? null,
    memberSpotIds: a.detail?.memberSpotIds ?? null,
    exitId: a.detail?.exitId ?? null,
  };
}

function readGitHead() {
  try {
    const head = readFileSync(join(REPO_ROOT, '.git', 'HEAD'), 'utf8').trim();
    if (head.startsWith('ref: ')) {
      const ref = head.slice(5);
      const refPath = join(REPO_ROOT, '.git', ...ref.split('/'));
      if (existsSync(refPath)) return readFileSync(refPath, 'utf8').trim();
    }
    return head;
  } catch {
    return null;
  }
}

function formatVal(node, digits = 1) {
  if (!node || node.status !== 'measured') return '缺测(missing)';
  const v = Number.isFinite(node.value) ? node.value : node.p50;
  return Number.isFinite(v) ? Number(v.toFixed(digits)) : '缺测(missing)';
}

export function renderSummaryMarkdown(report) {
  const s = report.summary;
  const lines = [
    `# R20 实景采集报告（${report.label}）`,
    '',
    `- 生成时间：${report.generatedAt}`,
    `- Git HEAD：${report.meta.gitHead ?? '未知'}`,
    `- 画质 / 随机种子 / 样本数：${report.meta.quality} / ${report.meta.seed} / ${report.meta.samples}（预热 ${report.meta.warmupFrames} 帧）`,
    `- 渲染器：${report.meta.unmaskedRenderer ?? '缺测'}（gpuClass=${report.meta.gpuClass}）${report.meta.gpuClass === 'software' ? ' —— **软件光栅化，帧时不代表真实 GPU 帧率**' : ''}`,
    `- 矩阵与捕获：总 ${s.totalMatrixEntries} 项，已采 ${s.captured}，锚点缺失 ${s.missingAnchors}，采集异常 ${s.captureErrors}`,
    `- 零 PointLight 校验：${s.pointLightCheck.pass ? '通过 PASS' : `未通过 ${s.pointLightCheck.status}`}（违规 ${s.pointLightCheck.violations.length} 项，灯计数缺证据 ${s.pointLightCheck.missingEvidenceCaptures.length} 项）`,
    `- Draw calls 中位数：${formatVal(s.drawCalls)}（min=${s.drawCalls.min ?? '缺测'} max=${s.drawCalls.max ?? '缺测'}）；纹理数中位数：${formatVal(s.textures)}`,
    `- 帧时 p50/p95：${s.frameTimeMs.status === 'measured' ? `${s.frameTimeMs.p50} / ${s.frameTimeMs.p95} ms` : '缺测(missing)'}`,
    `- GPU 帧时 p50/p95：${s.gpuTimeMs.status === 'measured' ? `${s.gpuTimeMs.p50} / ${s.gpuTimeMs.p95} ms` : '缺测(missing)'}（GPU 数值缺测组合 ${s.gpuTimeMs.missingGpuCaptures} 个）`,
    '',
    '## 观测锚点解析（按设备×DPR 会话）',
    '',
    '| 会话 | 观测点 | 状态 | 位置(世界米) / 缺测原因 |',
    '|---|---|---|---|',
  ];
  for (const [devKey, anchors] of Object.entries(report.anchorsByDevice || {})) {
    for (const a of Object.values(anchors)) {
      const pos = a.anchor ? `(${a.anchor.x.toFixed(2)}, ${a.anchor.y.toFixed(2)}, ${a.anchor.z.toFixed(2)})` : a.missingReason;
      lines.push(`| ${devKey} | ${a.label} (${a.key}) | ${a.status} | ${pos} |`);
    }
  }
  lines.push('', '## 说明与边界', '');
  lines.push('- 缺锚点的组合不生成伪造截图，显式记为 `status: "missing"`。');
  lines.push('- GPU 数值缺测时 `gpuTimeMs.p50/p95` 为 `null`（`status: "missing"`），绝不填 0。');
  lines.push('- HUD 绘制耗时口径见每条 `metrics.hudDrawMs.source` / `approximate`。');
  lines.push('- 对比旧版/新版：使用 `node scripts/r20-visual-walk.mjs --compare <旧目录> <新目录> --out <仓库外目录>`。');
  lines.push('');
  return lines.join('\n');
}

async function writeReportFiles(outDir, report) {
  await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  await writeFile(join(outDir, 'summary.md'), renderSummaryMarkdown(report), 'utf8');
}

export function renderComparisonMarkdown(comparison) {
  const lines = [
    `# R20 实景前后对比（${comparison.baselineLabel ?? '?'} → ${comparison.candidateLabel ?? '?'}）`,
    '',
    `- 条件一致性 comparable：${comparison.comparable}`,
    ...(comparison.warnings.length ? comparison.warnings.map((w) => `- 警告：${w}`) : []),
    `- 可对比机位：${comparison.summary.comparedPairs} / ${comparison.summary.totalIds}（缺失对 ${comparison.summary.missingPairs}）`,
    `- 候选版零 PointLight 校验：${comparison.summary.candidateZeroPointLightPass ? 'PASS' : 'FAIL'}（PointLight 异常机位 ${comparison.summary.candidatePointLightFailures}）`,
    `- Draw calls 增加机位数：${comparison.summary.drawCallRegressions}`,
    '',
    '| 机位 id | 状态 | ΔdrawCalls | Δtextures | Δ帧时p95(ms) | PSNR(dB) / 图像状态 |',
    '|---|---|---|---|---|---|',
  ];
  for (const p of comparison.pairs.slice(0, 500)) {
    if (p.status !== 'compared') {
      lines.push(`| ${p.id} | missing (${p.missingSide.join(',')}) | - | - | - | - |`);
      continue;
    }
    const m = p.metrics;
    const img = p.image?.status === 'measured' ? p.image.psnrDb : `缺测`;
    lines.push(`| ${p.id} | compared | ${m.drawCalls.delta ?? '缺测'} | ${m.textures.delta ?? '缺测'} | ${m.frameTimeMsP95.delta ?? '缺测'} | ${img} |`);
  }
  lines.push('');
  return lines.join('\n');
}

async function resolveReportDir(inputPath) {
  const abs = resolve(inputPath);
  const reportFile = existsSync(abs) && statSync(abs).isDirectory()
    ? join(abs, 'report.json')
    : abs;
  if (!existsSync(reportFile)) throw new Error(`Report file not found: ${reportFile}`);
  const dir = dirname(reportFile);
  const report = JSON.parse(await readFile(reportFile, 'utf8'));
  return { dir, report };
}

async function runCompareCli(beforeInput, afterInput, opts) {
  const before = await resolveReportDir(beforeInput);
  const after = await resolveReportDir(afterInput);
  const imageComparisons = {};
  const aById = new Map((before.report.captures || []).map((c) => [c.id, c]));
  for (const c of after.report.captures || []) {
    const b = aById.get(c.id);
    if (!b || b.status !== 'captured' || c.status !== 'captured') continue;
    if (!b.screenshotFile || !c.screenshotFile) {
      imageComparisons[c.id] = { status: 'missing', missingReason: 'screenshot file path absent in report' };
      continue;
    }
    const bPath = resolve(before.dir, b.screenshotFile);
    const aPath = resolve(after.dir, c.screenshotFile);
    const bBuf = existsSync(bPath) ? await readFile(bPath) : null;
    const aBuf = existsSync(aPath) ? await readFile(aPath) : null;
    imageComparisons[c.id] = comparePngBuffers(bBuf, aBuf);
  }
  const comparison = compareMetricReports(before.report, after.report, { imageComparisons });
  comparison.generatedAt = new Date().toISOString();
  comparison.baselineSource = before.dir;
  comparison.candidateSource = after.dir;

  const outDir = opts.out
    ? assertOutsideRepo(opts.out)
    : assertOutsideRepo(await mkdtemp(join(tmpdir(), 'r20-visual-compare-')));
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'comparison.json'), JSON.stringify(comparison, null, 2) + '\n', 'utf8');
  await writeFile(join(outDir, 'comparison.md'), renderComparisonMarkdown(comparison), 'utf8');
  return { comparison, outDir };
}

function printHelp() {
  process.stdout.write(`R20 实景采集与可复现对比（只读，输出必须在仓库外）\n\n` +
    `用法：\n` +
    `  node scripts/r20-visual-walk.mjs [--label before] [--url http://127.0.0.1:4173 | --root dist]\n` +
    `      [--quality high] [--point wuyi-tea,...] [--preset oblique-2m,...] [--env sunny-noon,...]\n` +
    `      [--device desktop|mobile] [--dpr 1|2|1,2|all] [--samples 12] [--warmup-frames 16]\n` +
    `      [--native-gpu] [--out <仓库外目录>] [--baseline <旧报告目录或report.json>] [--strict]\n` +
    `  node scripts/r20-visual-walk.mjs --compare <旧报告目录|report.json> <新报告目录|report.json> [--out <目录>] [--strict]\n\n` +
    `默认：桌面 DPR 1、手机 DPR 2，共 6×3×4×2=144 个机位组合；--dpr all（或 1,2）覆盖 288 个组合。\n` +
    `缺锚点记 status='missing'，不伪造截图；GPU 数值缺测记 status='missing'，p50/p95=null。\n`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { printHelp(); return; }

  if (opts.compare) {
    const { comparison, outDir } = await runCompareCli(opts.compare[0], opts.compare[1], opts);
    process.stdout.write(`[r20-visual-walk] 对比完成：${outDir}（compared=${comparison.summary.comparedPairs}, missing=${comparison.summary.missingPairs}, pointLightOk=${comparison.summary.candidateZeroPointLightPass}, comparable=${comparison.comparable}）\n`);
    if (opts.strict && (!comparison.comparable || !comparison.summary.candidateZeroPointLightPass || comparison.summary.missingPairs > 0)) process.exitCode = 1;
    return;
  }

  const { report, outDir } = await runCaptureCli(opts);
  if (opts.baseline) {
    const { dir: baselineDir, report: baseline } = await resolveReportDir(opts.baseline);
    const imageComparisons = {};
    const bMap = new Map((baseline.captures || []).map((c) => [c.id, c]));
    for (const c of report.captures) {
      const b = bMap.get(c.id);
      if (!b || b.status !== 'captured' || c.status !== 'captured') continue;
      const bPath = b.screenshotFile ? resolve(baselineDir, b.screenshotFile) : null;
      const aPath = c.screenshotFile ? resolve(outDir, c.screenshotFile) : null;
      const bBuf = bPath && existsSync(bPath) ? await readFile(bPath) : null;
      const aBuf = aPath && existsSync(aPath) ? await readFile(aPath) : null;
      imageComparisons[c.id] = comparePngBuffers(bBuf, aBuf);
    }
    const comparison = compareMetricReports(baseline, report, { imageComparisons });
    comparison.generatedAt = new Date().toISOString();
    await writeFile(join(outDir, 'comparison.json'), JSON.stringify(comparison, null, 2) + '\n', 'utf8');
    await writeFile(join(outDir, 'comparison.md'), renderComparisonMarkdown(comparison), 'utf8');
  }

  process.stdout.write(`[r20-visual-walk] 采集完成：${outDir}\n` +
    `  捕获 ${report.summary.captured}/${report.summary.totalMatrixEntries}，缺锚点 ${report.summary.missingAnchors}，异常 ${report.summary.captureErrors}\n` +
    `  零 PointLight 校验：${report.summary.pointLightCheck.pass ? 'PASS' : report.summary.pointLightCheck.status}\n` +
    `  GPU 渲染器：${report.meta.unmaskedRenderer}（gpuClass=${report.meta.gpuClass}）\n`);
  if (opts.strict) {
    if (!report.summary.pointLightCheck.pass || report.summary.captureErrors > 0 || report.summary.missingAnchors > 0) process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[r20-visual-walk] ERROR: ${error?.stack || error}`);
    process.exitCode = 1;
  });
}
