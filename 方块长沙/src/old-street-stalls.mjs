import * as THREE from 'three';
import { QUALITY_TIERS } from './quality-governor.mjs';
import {
  VIGNETTE_KINDS,
  evaluateOperatingIntensity,
  getHeatSourceOffset,
} from './old-street-vignettes.mjs';

export const STALL_KINDS = Object.freeze([...VIGNETTE_KINDS]);

export const STALL_LIMITS = Object.freeze({
  instances: 1200,
});

const NEAR_LOD_RADIUS = 60;
const MID_LOD_RADIUS = 160;
const GROUND_SNAP_MAX_DELTA = 1.5;

const noRaycast = () => {};

/**
 * Helper to freeze a prefab part descriptor.
 * All dimensions and positions are authored estimates (estimated: true) in local stall space (meters),
 * where y = 0 is the ground contact plane and +z is the stall's forward facing direction.
 */
function part(shape, pos, size, color, opts = {}) {
  return Object.freeze({
    shape,
    pos: Object.freeze([pos[0], pos[1], pos[2]]),
    size: Object.freeze([size[0], size[1], size[2]]),
    rot: opts.rot ? Object.freeze([opts.rot[0], opts.rot[1], opts.rot[2]]) : null,
    color,
    contour: Boolean(opts.contour),
    rainOnly: Boolean(opts.rainOnly),
    style: opts.style ?? null,
    heatSource: Boolean(opts.heatSource),
    glowRole: opts.glowRole ?? null,
    estimated: true,
    provenance: 'authored-estimate',
  });
}

function buildStinkyTofuOpen() {
  const parts = [];
  // 1. 小推车车厢与不锈钢台面 (估算 1.4m x 0.75m，台面顶高 0.85m)
  parts.push(part('box', [0, 0.44, 0], [1.4, 0.56, 0.75], 0x6e2c24, { contour: true }));
  parts.push(part('box', [0, 0.74, 0], [1.42, 0.04, 0.77], 0xb8c0c8, { contour: true }));
  // 4 个小轮子 (estimated radius ~0.08m)
  parts.push(part('round', [-0.56, 0.08, -0.28], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }));
  parts.push(part('round', [0.56, 0.08, -0.28], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }));
  parts.push(part('round', [-0.56, 0.08, 0.28], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }));
  parts.push(part('round', [0.56, 0.08, 0.28], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }));
  // 推车扶手 (左侧 2 立杆 + 1 横把)
  parts.push(part('box', [-0.74, 0.82, -0.28], [0.035, 0.22, 0.035], 0x8a929a));
  parts.push(part('box', [-0.74, 0.82, 0.28], [0.035, 0.22, 0.035], 0x8a929a));
  parts.push(part('box', [-0.74, 0.92, 0], [0.035, 0.035, 0.6], 0x2b3036));

  // 2. 黑色油锅 (中心 [0.22, 0.85, 0], 高 0.18 -> 顶面 y = 0.94 对齐热源) + 锅沿
  parts.push(part('round', [0.22, 0.85, 0], [0.42, 0.18, 0.42], 0x1c1e22, { contour: true, heatSource: true }));
  parts.push(part('round', [0.22, 0.935, 0], [0.46, 0.02, 0.46], 0x3b4048));
  parts.push(part('round', [0.22, 0.88, 0], [0.36, 0.08, 0.36], 0x4e3616));

  // 3. 沥油架 (2 根架杆 + 5 根细条格栅)
  parts.push(part('box', [0.22, 0.96, -0.18], [0.34, 0.015, 0.015], 0x9aa2aa));
  parts.push(part('box', [0.22, 0.96, -0.02], [0.34, 0.015, 0.015], 0x9aa2aa));
  for (let i = 0; i < 5; i++) {
    const gx = 0.09 + i * 0.065;
    parts.push(part('box', [gx, 0.965, -0.10], [0.012, 0.012, 0.18], 0xb2bac2));
  }

  // 4. 沥油架上 14 块黑色臭豆腐块 (0.05m 方块)
  for (let i = 0; i < 14; i++) {
    const col = i % 5;
    const row = Math.floor(i / 5);
    const tx = 0.10 + col * 0.058 + (row % 2) * 0.012;
    const tz = -0.15 + row * 0.052;
    parts.push(part('box', [tx, 0.985, tz], [0.05, 0.025, 0.05], 0x1e1b18));
  }

  // 5. 红辣椒酱钵与绿香菜碗
  parts.push(part('round', [-0.20, 0.80, 0.12], [0.16, 0.09, 0.16], 0xd9dce0));
  parts.push(part('round', [-0.20, 0.835, 0.12], [0.13, 0.03, 0.13], 0xb8241e));
  parts.push(part('round', [-0.20, 0.80, -0.12], [0.16, 0.09, 0.16], 0xd9dce0));
  parts.push(part('round', [-0.20, 0.835, -0.12], [0.13, 0.03, 0.13], 0x3b8c32));

  // 6. 竹签筒 + 竹签束 + 纸碗摞
  parts.push(part('round', [-0.42, 0.82, 0.18], [0.09, 0.14, 0.09], 0x9c7240));
  parts.push(part('box', [-0.42, 0.91, 0.18], [0.045, 0.09, 0.045], 0xd8be8b));
  parts.push(part('round', [-0.44, 0.80, -0.16], [0.14, 0.10, 0.14], 0xf0ece1));
  parts.push(part('round', [-0.44, 0.86, -0.16], [0.135, 0.06, 0.135], 0xe8e2d5));

  // 7. 防风玻璃罩 (左、右、后三面薄板，浅蓝灰)
  parts.push(part('box', [0.0, 1.02, -0.36], [1.36, 0.52, 0.018], 0xaec8d6));
  parts.push(part('box', [-0.67, 1.02, 0.0], [0.018, 0.52, 0.72], 0xaec8d6));
  parts.push(part('box', [0.67, 1.02, 0.0], [0.018, 0.52, 0.72], 0xaec8d6));

  // 8. 液化气罐 (灰蓝) + 减压阀 + 软管
  parts.push(part('round', [0.88, 0.28, -0.18], [0.30, 0.54, 0.30], 0x5d7a8c));
  parts.push(part('round', [0.88, 0.58, -0.18], [0.07, 0.06, 0.07], 0xb8862e));
  parts.push(part('box', [0.78, 0.58, -0.14], [0.20, 0.025, 0.025], 0x2c3035));
  parts.push(part('box', [0.68, 0.50, -0.06], [0.025, 0.18, 0.18], 0x2c3035));

  // 9. 木菜单板 (无价格无字，3 条深色伪字条)
  parts.push(part('box', [-0.56, 1.08, 0.34], [0.28, 0.38, 0.022], 0x7c4f2b));
  parts.push(part('box', [-0.56, 1.18, 0.355], [0.18, 0.025, 0.008], 0x2a1d14));
  parts.push(part('box', [-0.56, 1.10, 0.355], [0.20, 0.025, 0.008], 0x2a1d14));
  parts.push(part('box', [-0.56, 1.02, 0.355], [0.15, 0.025, 0.008], 0x2a1d14));

  // 10. LED 灯条 + 挑杆红灯笼 + 灶口暖火 (glow)
  parts.push(part('glow', [0.0, 1.29, -0.32], [1.22, 0.035, 0.035], 0xfff0cc, { glowRole: 'strip' }));
  parts.push(part('box', [0.68, 1.28, -0.26], [0.028, 0.96, 0.028], 0x5c361c));
  parts.push(part('box', [0.68, 1.74, -0.06], [0.026, 0.026, 0.42], 0x5c361c));
  parts.push(part('round', [0.68, 1.66, 0.12], [0.11, 0.024, 0.11], 0xd4a238));
  parts.push(part('glow', [0.68, 1.54, 0.12], [0.18, 0.20, 0.18], 0xff5a2a, { glowRole: 'lantern' }));
  parts.push(part('round', [0.68, 1.42, 0.12], [0.10, 0.022, 0.10], 0xd4a238));
  parts.push(part('glow', [0.22, 0.78, 0.0], [0.30, 0.028, 0.30], 0xff7a22, { glowRole: 'hearth' }));

  // 11. 雨天蓝色防雨布一角
  parts.push(part('box', [-0.38, 0.78, -0.18], [0.68, 0.03, 0.52], 0x2b6cb0, { rot: [0.06, 0.08, -0.12], rainOnly: true }));

  return Object.freeze(parts);
}

function buildStinkyTofuClosed() {
  return Object.freeze([
    part('box', [0, 0.44, 0], [1.4, 0.56, 0.75], 0x6e2c24, { contour: true }),
    part('box', [0, 0.74, 0], [1.42, 0.04, 0.77], 0xb8c0c8, { contour: true }),
    part('round', [-0.56, 0.08, -0.28], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }),
    part('round', [0.56, 0.08, -0.28], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }),
    part('round', [-0.56, 0.08, 0.28], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }),
    part('round', [0.56, 0.08, 0.28], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }),
    part('box', [-0.74, 0.82, -0.28], [0.035, 0.22, 0.035], 0x8a929a),
    part('box', [-0.74, 0.82, 0.28], [0.035, 0.22, 0.035], 0x8a929a),
    part('box', [-0.74, 0.92, 0], [0.035, 0.035, 0.6], 0x2b3036),
    // 锅加盖
    part('round', [0.22, 0.85, 0], [0.42, 0.18, 0.42], 0x1c1e22, { heatSource: true }),
    part('round', [0.22, 0.955, 0], [0.44, 0.03, 0.44], 0xa8b0b8),
    part('round', [0.22, 0.985, 0], [0.06, 0.03, 0.06], 0x3b4048),
    // 液化气罐与防雨布盖车
    part('round', [0.88, 0.28, -0.18], [0.30, 0.54, 0.30], 0x5d7a8c),
    part('box', [0.0, 0.82, 0.0], [1.48, 0.14, 0.82], 0x2b6cb0, { contour: true }),
  ]);
}

function buildNoodleSteamOpen() {
  const parts = [];
  // 1. 炉座与大汤锅 (直径 0.6m，中心 [0, 0.74, 0], 高 0.36 -> 顶面 y = 0.92 对齐热源)
  parts.push(part('box', [0, 0.36, 0], [0.76, 0.72, 0.72], 0x6b727a, { contour: true }));
  parts.push(part('round', [0, 0.74, 0], [0.60, 0.36, 0.60], 0xc4ccd4, { contour: true, heatSource: true }));
  parts.push(part('box', [-0.32, 0.80, 0], [0.06, 0.03, 0.10], 0x3c4046));
  parts.push(part('box', [0.32, 0.80, 0], [0.06, 0.03, 0.10], 0x3c4046));

  // 2. 备料案板台 + 木案板 + 3 堆白色粉团
  parts.push(part('box', [0.95, 0.38, 0], [1.05, 0.76, 0.66], 0x8d6342, { contour: true }));
  parts.push(part('box', [0.68, 0.785, 0.06], [0.46, 0.04, 0.34], 0xcba16b));
  parts.push(part('round', [0.56, 0.83, 0.06], [0.12, 0.05, 0.12], 0xf5f5f0));
  parts.push(part('round', [0.70, 0.83, 0.10], [0.12, 0.05, 0.12], 0xf5f5f0));
  parts.push(part('round', [0.80, 0.83, 0.02], [0.12, 0.05, 0.12], 0xf5f5f0));

  // 3. 码子盆 4 个 (肉丝褐、剁辣椒红、酸豆角绿、葱花亮绿)
  const toppings = [
    { x: 1.04, z: -0.16, col: 0x7c4a2d },
    { x: 1.26, z: -0.16, col: 0xc53030 },
    { x: 1.04, z: 0.12, col: 0x4c7c38 },
    { x: 1.26, z: 0.12, col: 0x58a542 },
  ];
  for (const t of toppings) {
    parts.push(part('round', [t.x, 0.80, t.z], [0.17, 0.08, 0.17], 0xd2d6dc));
    parts.push(part('round', [t.x, 0.83, t.z], [0.14, 0.03, 0.14], t.col));
  }

  // 4. 碗摞 2 摞
  parts.push(part('round', [0.58, 0.84, -0.20], [0.16, 0.16, 0.16], 0xf2efe8));
  parts.push(part('round', [0.78, 0.84, -0.20], [0.16, 0.16, 0.16], 0xf2efe8));

  // 5. 折叠矮桌 2 张
  const tables = [
    [-0.25, 1.35],
    [1.15, 1.35],
  ];
  for (const [tx, tz] of tables) {
    parts.push(part('box', [tx, 0.56, tz], [0.84, 0.035, 0.64], 0xc99c68, { contour: true }));
    parts.push(part('box', [tx - 0.34, 0.28, tz], [0.035, 0.54, 0.52], 0x596068));
    parts.push(part('box', [tx + 0.34, 0.28, tz], [0.035, 0.54, 0.52], 0x596068));
  }

  // 6. 塑料凳 6 张 (红/蓝 round 凳面 + 交叉凳腿框，控制总件数在 60 内)
  const stools = [
    [-0.55, 0.90, 0xc8322b],
    [0.05, 0.90, 0x285ea8],
    [-0.25, 1.82, 0xc8322b],
    [0.85, 0.90, 0x285ea8],
    [1.45, 0.90, 0xc8322b],
    [1.15, 1.82, 0x285ea8],
  ];
  for (const [sx, sz, col] of stools) {
    parts.push(part('round', [sx, 0.38, sz], [0.28, 0.04, 0.28], col));
    parts.push(part('box', [sx - 0.09, 0.19, sz], [0.03, 0.36, 0.20], col));
    parts.push(part('box', [sx + 0.09, 0.19, sz], [0.03, 0.36, 0.20], col));
  }

  // 7. 大号遮阳伞 (红伞面 + 立杆 + 配重底座) + 伞下暖红灯笼 + 炉口灶火
  parts.push(part('box', [-0.62, 0.06, 0.42], [0.42, 0.12, 0.42], 0x50565e, { contour: true }));
  parts.push(part('round', [-0.62, 1.24, 0.42], [0.06, 2.32, 0.06], 0x8e969e, { contour: true }));
  parts.push(part('round', [-0.62, 2.38, 0.42], [2.25, 0.14, 2.25], 0xc42f2b, { contour: true }));
  parts.push(part('round', [-0.14, 2.20, 0.36], [0.10, 0.022, 0.10], 0xd4a238));
  parts.push(part('glow', [-0.14, 2.08, 0.36], [0.17, 0.19, 0.17], 0xff5c2b, { glowRole: 'lantern' }));
  parts.push(part('round', [-0.14, 1.97, 0.36], [0.09, 0.02, 0.09], 0xd4a238));
  parts.push(part('glow', [0.0, 0.42, 0.365], [0.24, 0.10, 0.022], 0xff6e1f, { glowRole: 'hearth' }));

  // 8. 雨天防雨布一角
  parts.push(part('box', [0.95, 0.80, 0.24], [0.65, 0.03, 0.36], 0x2b6cb0, { rot: [0.08, 0, 0], rainOnly: true }));

  return Object.freeze(parts);
}

function buildNoodleSteamClosed() {
  const parts = [];
  parts.push(part('box', [0, 0.36, 0], [0.76, 0.72, 0.72], 0x6b727a, { contour: true }));
  parts.push(part('round', [0, 0.74, 0], [0.60, 0.36, 0.60], 0xc4ccd4, { contour: true, heatSource: true }));
  // 锅加盖
  parts.push(part('round', [0, 0.935, 0], [0.62, 0.035, 0.62], 0x9aa2aa));
  parts.push(part('round', [0, 0.97, 0], [0.08, 0.04, 0.08], 0x3b4048));
  // 案台盖防雨布
  parts.push(part('box', [0.95, 0.38, 0], [1.05, 0.76, 0.66], 0x8d6342, { contour: true }));
  parts.push(part('box', [0.95, 0.79, 0], [1.10, 0.08, 0.72], 0x2b6cb0, { contour: true }));
  // 2 张矮桌 + 凳子叠放上桌 (每桌叠 3 张)
  const tables = [-0.25, 1.15];
  for (const tx of tables) {
    parts.push(part('box', [tx, 0.56, 1.35], [0.84, 0.035, 0.64], 0xc99c68, { contour: true }));
    parts.push(part('box', [tx - 0.34, 0.28, 1.35], [0.035, 0.54, 0.52], 0x596068));
    parts.push(part('box', [tx + 0.34, 0.28, 1.35], [0.035, 0.54, 0.52], 0x596068));
    parts.push(part('round', [tx, 0.64, 1.35], [0.28, 0.12, 0.28], 0xc8322b));
    parts.push(part('round', [tx, 0.76, 1.35], [0.28, 0.12, 0.28], 0x285ea8));
  }
  // 伞收拢为竖筒
  parts.push(part('box', [-0.62, 0.06, 0.42], [0.42, 0.12, 0.42], 0x50565e, { contour: true }));
  parts.push(part('round', [-0.62, 1.18, 0.42], [0.06, 2.20, 0.06], 0x8e969e));
  parts.push(part('round', [-0.62, 1.56, 0.42], [0.16, 1.25, 0.16], 0xc42f2b, { contour: true }));
  return Object.freeze(parts);
}

function buildSugarOilBabaOpen() {
  const parts = [];
  // 1. 小推车 (1.2m x 0.7m) + 4 轮 + 扶手
  parts.push(part('box', [0, 0.44, 0], [1.2, 0.56, 0.70], 0x7c4828, { contour: true }));
  parts.push(part('box', [0, 0.74, 0], [1.22, 0.04, 0.72], 0xb8c0c8, { contour: true }));
  parts.push(part('round', [-0.48, 0.08, -0.26], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }));
  parts.push(part('round', [0.48, 0.08, -0.26], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }));
  parts.push(part('round', [-0.48, 0.08, 0.26], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }));
  parts.push(part('round', [0.48, 0.08, 0.26], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }));
  parts.push(part('box', [-0.64, 0.82, -0.24], [0.035, 0.22, 0.035], 0x8a929a));
  parts.push(part('box', [-0.64, 0.82, 0.24], [0.035, 0.22, 0.035], 0x8a929a));
  parts.push(part('box', [-0.64, 0.92, 0], [0.035, 0.035, 0.52], 0x2b3036));

  // 2. 浅口大铁锅 + 暖橙油温 glow (中心 [0.18, 0.84, 0], 高 0.12 -> 顶面 y = 0.90 对齐热源)
  parts.push(part('round', [0.18, 0.83, 0], [0.60, 0.12, 0.60], 0x232529, { contour: true, heatSource: true }));
  parts.push(part('glow', [0.18, 0.88, 0], [0.48, 0.035, 0.48], 0xf28c28, { glowRole: 'hearth' }));

  // 3. 锅内 9 个琥珀色圆饼 (糖油粑粑)
  const babaCoords = [
    [0.04, -0.10], [0.18, -0.12], [0.32, -0.09],
    [0.02, 0.03], [0.18, 0.02], [0.33, 0.04],
    [0.06, 0.14], [0.20, 0.15], [0.31, 0.13],
  ];
  for (let i = 0; i < babaCoords.length; i++) {
    const [bx, bz] = babaCoords[i];
    parts.push(part('round', [bx, 0.905, bz], [0.095, 0.032, 0.095], i % 2 === 0 ? 0xc96f1a : 0xd97e24));
  }

  // 4. 竹签杯 + 竹签束
  parts.push(part('round', [-0.26, 0.82, 0.18], [0.09, 0.14, 0.09], 0xa67a44));
  parts.push(part('box', [-0.26, 0.91, 0.18], [0.045, 0.09, 0.045], 0xe0c792));
  parts.push(part('box', [-0.25, 0.90, 0.19], [0.03, 0.08, 0.03], 0xd4b67c));

  // 5. 糖浆盆 + 糖浆面 + 铁锅铲
  parts.push(part('round', [-0.28, 0.80, -0.14], [0.20, 0.09, 0.20], 0xd4d8de));
  parts.push(part('round', [-0.28, 0.835, -0.14], [0.17, 0.025, 0.17], 0x8a3e10));
  parts.push(part('box', [-0.08, 0.88, 0.24], [0.26, 0.015, 0.035], 0x8c949c, { rot: [0, 0.4, 0] }));
  parts.push(part('box', [0.03, 0.88, 0.19], [0.08, 0.012, 0.06], 0x9aa2aa, { rot: [0, 0.4, 0] }));

  // 6. 纸袋摞 (3 个牛皮纸袋叠放)
  parts.push(part('box', [-0.46, 0.77, 0.04], [0.16, 0.02, 0.20], 0xc49a6c));
  parts.push(part('box', [-0.46, 0.79, 0.05], [0.15, 0.02, 0.19], 0xcc9f72));
  parts.push(part('box', [-0.46, 0.81, 0.03], [0.15, 0.02, 0.19], 0xb88d60));

  // 7. 防风小挡板 + 老街红灯笼挂灯
  parts.push(part('box', [0.18, 0.92, -0.34], [0.68, 0.34, 0.02], 0x9cb4c2));
  parts.push(part('box', [-0.52, 1.12, -0.32], [0.03, 0.72, 0.03], 0x5c361c));
  parts.push(part('box', [-0.52, 1.46, -0.18], [0.026, 0.026, 0.30], 0x5c361c));
  parts.push(part('round', [-0.52, 1.38, -0.06], [0.10, 0.022, 0.10], 0xd4a238));
  parts.push(part('glow', [-0.52, 1.27, -0.06], [0.16, 0.18, 0.16], 0xff642e, { glowRole: 'lantern' }));
  parts.push(part('round', [-0.52, 1.16, -0.06], [0.09, 0.02, 0.09], 0xd4a238));

  // 8. 雨天防雨布一角
  parts.push(part('box', [-0.36, 0.78, -0.14], [0.56, 0.03, 0.48], 0x2b6cb0, { rot: [0.05, 0, -0.10], rainOnly: true }));

  return Object.freeze(parts);
}

function buildSugarOilBabaClosed() {
  return Object.freeze([
    part('box', [0, 0.44, 0], [1.2, 0.56, 0.70], 0x7c4828, { contour: true }),
    part('box', [0, 0.74, 0], [1.22, 0.04, 0.72], 0xb8c0c8, { contour: true }),
    part('round', [-0.48, 0.08, -0.26], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }),
    part('round', [0.48, 0.08, -0.26], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }),
    part('round', [-0.48, 0.08, 0.26], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }),
    part('round', [0.48, 0.08, 0.26], [0.16, 0.06, 0.16], 0x22252a, { rot: [Math.PI * 0.5, 0, 0], contour: true }),
    part('box', [-0.64, 0.82, -0.24], [0.035, 0.22, 0.035], 0x8a929a),
    part('box', [-0.64, 0.82, 0.24], [0.035, 0.22, 0.035], 0x8a929a),
    part('box', [-0.64, 0.92, 0], [0.035, 0.035, 0.52], 0x2b3036),
    part('round', [0.18, 0.83, 0], [0.60, 0.12, 0.60], 0x232529, { heatSource: true }),
    part('round', [0.18, 0.905, 0], [0.62, 0.03, 0.62], 0x9aa2aa),
    part('box', [0, 0.82, 0], [1.28, 0.12, 0.78], 0x2b6cb0, { contour: true }),
  ]);
}

function buildBbqCharcoalOpen() {
  const parts = [];
  // 1. 长条炭炉 (1.6m x 0.35m) + 4 炉腿
  parts.push(part('box', [0, 0.74, 0], [1.60, 0.16, 0.35], 0x35393f, { contour: true }));
  parts.push(part('box', [-0.74, 0.34, -0.14], [0.04, 0.68, 0.04], 0x25282c, { contour: true }));
  parts.push(part('box', [0.74, 0.34, -0.14], [0.04, 0.68, 0.04], 0x25282c, { contour: true }));
  parts.push(part('box', [-0.74, 0.34, 0.14], [0.04, 0.68, 0.04], 0x25282c, { contour: true }));
  parts.push(part('box', [0.74, 0.34, 0.14], [0.04, 0.68, 0.04], 0x25282c, { contour: true }));

  // 2. 炉膛炭火 glow (中心 [0, 0.82, 0], 高 0.04 -> 顶面 y = 0.84 对齐热源)
  parts.push(part('glow', [0, 0.82, 0], [1.46, 0.04, 0.27], 0xff4c12, { heatSource: true, glowRole: 'hearth' }));

  // 3. 烤网铁条 (3 根横向)
  parts.push(part('box', [0, 0.845, -0.09], [1.52, 0.012, 0.014], 0x7e858e));
  parts.push(part('box', [0, 0.845, 0.0], [1.52, 0.012, 0.014], 0x7e858e));
  parts.push(part('box', [0, 0.845, 0.09], [1.52, 0.012, 0.014], 0x7e858e));

  // 4. 两排烤串 (每排 8 串 = 16 串，细条 + 彩色肉块)
  const skewerColors = [0xa84228, 0xc8742a, 0x8f3422, 0x4f8a36];
  for (let row = 0; row < 2; row++) {
    const sz = row === 0 ? -0.07 : 0.07;
    for (let col = 0; col < 8; col++) {
      const sx = -0.63 + col * 0.18;
      parts.push(part('box', [sx, 0.865, sz], [0.11, 0.024, 0.032], skewerColors[(col + row) % skewerColors.length]));
    }
  }

  // 5. 啤酒箱 2 个 (黄/绿塑料格)
  parts.push(part('box', [-1.06, 0.16, -0.10], [0.36, 0.32, 0.28], 0xd9a826));
  parts.push(part('box', [-1.06, 0.48, -0.10], [0.36, 0.32, 0.28], 0x2f7d44));

  // 6. 折叠桌 2 张
  const tables = [-0.50, 0.82];
  for (const tx of tables) {
    parts.push(part('box', [tx, 0.56, 1.15], [0.84, 0.035, 0.64], 0x3b6998, { contour: true }));
    parts.push(part('box', [tx - 0.34, 0.28, 1.15], [0.035, 0.54, 0.52], 0x596068));
    parts.push(part('box', [tx + 0.34, 0.28, 1.15], [0.035, 0.54, 0.52], 0x596068));
  }

  // 7. 塑料凳 6 张 (红/蓝 round 凳面 + 2 凳腿框 = 18 件)
  const stools = [
    [-0.78, 0.72, 0xc8322b],
    [-0.22, 0.72, 0x285ea8],
    [-0.50, 1.60, 0xc8322b],
    [0.54, 0.72, 0x285ea8],
    [1.10, 0.72, 0xc8322b],
    [0.82, 1.60, 0x285ea8],
  ];
  for (const [sx, sz, col] of stools) {
    parts.push(part('round', [sx, 0.38, sz], [0.28, 0.04, 0.28], col));
    parts.push(part('box', [sx - 0.09, 0.19, sz], [0.03, 0.36, 0.20], col));
    parts.push(part('box', [sx + 0.09, 0.19, sz], [0.03, 0.36, 0.20], col));
  }

  // 8. 蒲扇 1 把 + 串串桶 1 个
  parts.push(part('round', [0.88, 0.85, -0.02], [0.24, 0.014, 0.28], 0xd4b678));
  parts.push(part('box', [0.88, 0.85, 0.16], [0.024, 0.016, 0.16], 0xa67a44));
  parts.push(part('round', [1.06, 0.24, 0.04], [0.22, 0.48, 0.22], 0xb8c0c8));
  parts.push(part('box', [1.06, 0.54, 0.04], [0.10, 0.18, 0.10], 0xdcc084));

  // 9. 雨天防雨布一角
  parts.push(part('box', [-0.46, 0.86, -0.02], [0.68, 0.03, 0.42], 0x2b6cb0, { rot: [0.05, 0, -0.08], rainOnly: true }));

  return Object.freeze(parts);
}

function buildBbqCharcoalClosed() {
  const parts = [];
  parts.push(part('box', [0, 0.74, 0], [1.60, 0.16, 0.35], 0x35393f, { contour: true, heatSource: true }));
  parts.push(part('box', [-0.74, 0.34, -0.14], [0.04, 0.68, 0.04], 0x25282c, { contour: true }));
  parts.push(part('box', [0.74, 0.34, -0.14], [0.04, 0.68, 0.04], 0x25282c, { contour: true }));
  parts.push(part('box', [-0.74, 0.34, 0.14], [0.04, 0.68, 0.04], 0x25282c, { contour: true }));
  parts.push(part('box', [0.74, 0.34, 0.14], [0.04, 0.68, 0.04], 0x25282c, { contour: true }));
  // 炭炉盖防雨布 (无 glow)
  parts.push(part('box', [0, 0.84, 0], [1.64, 0.05, 0.40], 0x2b6cb0, { contour: true }));
  parts.push(part('box', [-1.06, 0.16, -0.10], [0.36, 0.32, 0.28], 0xd9a826));
  const tables = [-0.50, 0.82];
  for (const tx of tables) {
    parts.push(part('box', [tx, 0.56, 1.15], [0.84, 0.035, 0.64], 0x3b6998, { contour: true }));
    parts.push(part('box', [tx - 0.34, 0.28, 1.15], [0.035, 0.54, 0.52], 0x596068));
    parts.push(part('box', [tx + 0.34, 0.28, 1.15], [0.035, 0.54, 0.52], 0x596068));
    parts.push(part('round', [tx, 0.64, 1.15], [0.28, 0.12, 0.28], 0xc8322b));
    parts.push(part('round', [tx, 0.76, 1.15], [0.28, 0.12, 0.28], 0x285ea8));
  }
  return Object.freeze(parts);
}

function buildTeahouseZipaiOpen() {
  const parts = [];
  // 1. 小方桌 (0.92m x 0.92m，桌面顶高 0.74m) + 4 桌腿
  parts.push(part('box', [0, 0.72, 0], [0.92, 0.04, 0.92], 0x7c4a26, { contour: true }));
  parts.push(part('box', [-0.38, 0.35, -0.38], [0.05, 0.70, 0.05], 0x62381c));
  parts.push(part('box', [0.38, 0.35, -0.38], [0.05, 0.70, 0.05], 0x62381c));
  parts.push(part('box', [-0.38, 0.35, 0.38], [0.05, 0.70, 0.05], 0x62381c));
  parts.push(part('box', [0.38, 0.35, 0.38], [0.05, 0.70, 0.05], 0x62381c));

  // 2. 竹椅 4 把 (每把：椅面 + 底座框 + 靠背 3 条竹片 + 1 靠背框 = 6 件 x 4 = 24 件)
  const chairs = [
    { x: 0, z: -0.72, ry: 0 },
    { x: 0, z: 0.72, ry: Math.PI },
    { x: -0.72, z: 0, ry: Math.PI * 0.5 },
    { x: 0.72, z: 0, ry: -Math.PI * 0.5 },
  ];
  for (const ch of chairs) {
    const cos = Math.cos(ch.ry);
    const sin = Math.sin(ch.ry);
    const place = (lx, ly, lz, sx, sy, sz, col) => {
      const wx = ch.x + lx * cos + lz * sin;
      const wz = ch.z - lx * sin + lz * cos;
      parts.push(part('box', [wx, ly, wz], [sx, sy, sz], col, { rot: [0, ch.ry, 0] }));
    };
    place(0, 0.43, 0, 0.40, 0.035, 0.38, 0xb88c4a);
    place(0, 0.21, 0, 0.36, 0.40, 0.34, 0x9c7238);
    place(0, 0.68, -0.17, 0.38, 0.48, 0.03, 0x9c7238);
    // 靠背 3 条竹片
    place(0, 0.60, -0.16, 0.32, 0.04, 0.018, 0xcba15c);
    place(0, 0.70, -0.16, 0.32, 0.04, 0.018, 0xcba15c);
    place(0, 0.80, -0.16, 0.32, 0.04, 0.018, 0xcba15c);
  }

  // 3. 搪瓷杯 3 个 (白身)
  parts.push(part('round', [-0.28, 0.78, -0.24], [0.08, 0.08, 0.08], 0xf4f4ef));
  parts.push(part('round', [0.26, 0.78, -0.26], [0.08, 0.08, 0.08], 0xf4f4ef));
  parts.push(part('round', [-0.26, 0.78, 0.26], [0.08, 0.08, 0.08], 0xf4f4ef));

  // 4. 茶壶 (中心 [0, 0.75, 0] -> 顶面 y = 0.78 对齐热源) + 壶嘴
  parts.push(part('round', [0.0, 0.75, 0.0], [0.14, 0.06, 0.14], 0x8b4528, { heatSource: true }));
  parts.push(part('box', [0.08, 0.76, 0.0], [0.06, 0.025, 0.025], 0x8b4528));

  // 5. 桌面字牌 20 张 (白色小牌 0.03 x 0.002 x 0.045)
  for (let i = 0; i < 20; i++) {
    const ring = i < 10 ? 0.18 : 0.24;
    const ang = (i / 10) * Math.PI * 2 + (i >= 10 ? 0.25 : 0);
    const px = Math.cos(ang) * ring;
    const pz = Math.sin(ang) * ring;
    parts.push(part('box', [px, 0.742, pz], [0.03, 0.002, 0.045], 0xf6f3ea, { rot: [0, ang + 0.3, 0] }));
  }

  // 6. 暖水瓶 1 个 (红壳)
  parts.push(part('round', [0.30, 0.88, 0.28], [0.13, 0.28, 0.13], 0xb82c24));

  // 7. 长条木凳 1 张
  parts.push(part('box', [0, 0.42, -1.24], [1.10, 0.04, 0.28], 0x7c4a26, { contour: true }));
  parts.push(part('box', [-0.42, 0.20, -1.24], [0.05, 0.40, 0.24], 0x62381c));
  parts.push(part('box', [0.42, 0.20, -1.24], [0.05, 0.40, 0.24], 0x62381c));

  // 8. 雨天防雨布一角
  parts.push(part('box', [-0.22, 0.76, -0.22], [0.48, 0.03, 0.48], 0x2b6cb0, { rot: [0.04, 0.2, 0], rainOnly: true }));

  return Object.freeze(parts);
}

function buildTeahouseZipaiClosed() {
  return Object.freeze([
    part('box', [0, 0.72, 0], [0.92, 0.04, 0.92], 0x7c4a26, { contour: true, heatSource: true }),
    part('box', [-0.38, 0.35, -0.38], [0.05, 0.70, 0.05], 0x62381c),
    part('box', [0.38, 0.35, -0.38], [0.05, 0.70, 0.05], 0x62381c),
    part('box', [-0.38, 0.35, 0.38], [0.05, 0.70, 0.05], 0x62381c),
    part('box', [0.38, 0.35, 0.38], [0.05, 0.70, 0.05], 0x62381c),
    // 竹椅倒扣叠在桌上
    part('box', [-0.22, 0.88, 0], [0.38, 0.30, 0.38], 0xb88c4a),
    part('box', [0.22, 0.88, 0], [0.38, 0.30, 0.38], 0xb88c4a),
    // 防雨布盖桌
    part('box', [0, 0.76, 0], [0.96, 0.04, 0.96], 0x2b6cb0, { contour: true }),
    // 长条木凳
    part('box', [0, 0.42, -1.24], [1.10, 0.04, 0.28], 0x7c4a26, { contour: true }),
    part('box', [-0.42, 0.20, -1.24], [0.05, 0.40, 0.24], 0x62381c),
    part('box', [0.42, 0.20, -1.24], [0.05, 0.40, 0.24], 0x62381c),
  ]);
}

function buildStreetPerformerOpen() {
  const parts = [];
  // 1. 艺人小木凳 (7 件)
  parts.push(part('box', [0, 0.44, -0.22], [0.34, 0.035, 0.26], 0x7c4d2b, { contour: true }));
  parts.push(part('box', [-0.14, 0.21, -0.32], [0.035, 0.42, 0.035], 0x5c371d));
  parts.push(part('box', [0.14, 0.21, -0.32], [0.035, 0.42, 0.035], 0x5c371d));
  parts.push(part('box', [-0.14, 0.21, -0.12], [0.035, 0.42, 0.035], 0x5c371d));
  parts.push(part('box', [0.14, 0.21, -0.12], [0.035, 0.42, 0.035], 0x5c371d));
  parts.push(part('box', [-0.14, 0.14, -0.22], [0.025, 0.025, 0.20], 0x5c371d));
  parts.push(part('box', [0.14, 0.14, -0.22], [0.025, 0.025, 0.20], 0x5c371d));

  // 2. 打开的琴盒 (内衬红色，无金额无字，6 件)
  parts.push(part('box', [0.42, 0.04, 0.36], [0.48, 0.07, 0.28], 0x222428, { rot: [0, -0.2, 0], contour: true }));
  parts.push(part('box', [0.42, 0.076, 0.36], [0.44, 0.015, 0.24], 0x9b2226, { rot: [0, -0.2, 0] }));
  parts.push(part('box', [0.42, 0.18, 0.22], [0.48, 0.26, 0.04], 0x222428, { rot: [-0.35, -0.2, 0] }));
  parts.push(part('box', [0.42, 0.18, 0.24], [0.44, 0.22, 0.015], 0x9b2226, { rot: [-0.35, -0.2, 0] }));
  parts.push(part('box', [0.30, 0.06, 0.48], [0.035, 0.025, 0.02], 0xd4af37, { rot: [0, -0.2, 0] }));
  parts.push(part('box', [0.54, 0.06, 0.43], [0.035, 0.025, 0.02], 0xd4af37, { rot: [0, -0.2, 0] }));

  // 3. 小音箱 (6 件)
  parts.push(part('box', [-0.46, 0.18, 0.18], [0.28, 0.36, 0.22], 0x25282e, { rot: [0, 0.25, 0], contour: true }));
  parts.push(part('box', [-0.44, 0.18, 0.28], [0.24, 0.28, 0.02], 0x15171b, { rot: [0, 0.25, 0] }));
  parts.push(part('box', [-0.46, 0.37, 0.18], [0.14, 0.025, 0.03], 0x454a52, { rot: [0, 0.25, 0] }));
  parts.push(part('round', [-0.52, 0.36, 0.24], [0.03, 0.02, 0.03], 0xb8c0c8));
  parts.push(part('round', [-0.46, 0.36, 0.24], [0.03, 0.02, 0.03], 0xb8c0c8));
  parts.push(part('glow', [-0.38, 0.34, 0.26], [0.025, 0.02, 0.02], 0x48bb78));

  // 4. 谱架/话筒架 (7 件)
  parts.push(part('box', [-0.08, 0.04, 0.32], [0.24, 0.02, 0.025], 0x2b3036, { rot: [0, 0.4, 0] }));
  parts.push(part('box', [-0.08, 0.04, 0.32], [0.24, 0.02, 0.025], 0x2b3036, { rot: [0, -0.8, 0] }));
  parts.push(part('box', [-0.08, 0.04, 0.32], [0.24, 0.02, 0.025], 0x2b3036, { rot: [0, 1.5, 0] }));
  parts.push(part('round', [-0.08, 0.56, 0.32], [0.025, 1.04, 0.025], 0x3b4048));
  parts.push(part('box', [-0.08, 1.08, 0.32], [0.36, 0.24, 0.02], 0x22252a, { rot: [-0.45, 0, 0] }));
  parts.push(part('box', [-0.16, 1.09, 0.33], [0.14, 0.20, 0.008], 0xf5f2e8, { rot: [-0.45, 0, 0] }));
  parts.push(part('box', [0.00, 1.09, 0.33], [0.14, 0.20, 0.008], 0xf5f2e8, { rot: [-0.45, 0, 0] }));

  // 5a. 二胡 (style === 'erhu')
  parts.push(part('round', [0.0, 0.52, -0.02], [0.11, 0.14, 0.11], 0x5c3317, { rot: [Math.PI * 0.5, 0, 0], style: 'erhu' }));
  parts.push(part('round', [0.0, 0.52, 0.05], [0.09, 0.015, 0.09], 0xc9b48a, { rot: [Math.PI * 0.5, 0, 0], style: 'erhu' }));
  parts.push(part('box', [0.0, 0.88, -0.02], [0.024, 0.72, 0.024], 0x4a2810, { style: 'erhu' }));
  parts.push(part('round', [-0.04, 1.16, -0.02], [0.02, 0.08, 0.02], 0x3b200c, { rot: [0, 0, Math.PI * 0.5], style: 'erhu' }));
  parts.push(part('round', [-0.04, 1.10, -0.02], [0.02, 0.08, 0.02], 0x3b200c, { rot: [0, 0, Math.PI * 0.5], style: 'erhu' }));
  parts.push(part('box', [0.16, 0.62, 0.03], [0.56, 0.014, 0.014], 0xd2b478, { rot: [0, 0, 0.12], style: 'erhu' }));

  // 5b. 长沙弹词鼓板 (style === 'changsha-tanci')
  parts.push(part('box', [-0.14, 0.42, 0.06], [0.03, 0.82, 0.03], 0x62381c, { rot: [0, 0, -0.15], style: 'changsha-tanci' }));
  parts.push(part('box', [0.14, 0.42, 0.06], [0.03, 0.82, 0.03], 0x62381c, { rot: [0, 0, 0.15], style: 'changsha-tanci' }));
  parts.push(part('round', [0.0, 0.78, 0.06], [0.26, 0.09, 0.26], 0xa63428, { rot: [0.35, 0, 0], style: 'changsha-tanci' }));
  parts.push(part('round', [0.0, 0.80, 0.08], [0.22, 0.02, 0.22], 0xe6d4aa, { rot: [0.35, 0, 0], style: 'changsha-tanci' }));
  parts.push(part('box', [-0.06, 0.88, 0.14], [0.02, 0.22, 0.02], 0xcba16b, { rot: [0.4, 0.2, 0.3], style: 'changsha-tanci' }));
  parts.push(part('box', [0.16, 0.50, -0.02], [0.04, 0.16, 0.02], 0x42220e, { style: 'changsha-tanci' }));
  parts.push(part('box', [0.18, 0.50, -0.02], [0.04, 0.16, 0.02], 0x42220e, { style: 'changsha-tanci' }));

  // 5c. 吉他 / 默认乐器 (style === 'guitar')
  parts.push(part('round', [0.0, 0.56, 0.0], [0.32, 0.09, 0.38], 0xb86d2c, { rot: [Math.PI * 0.5, 0, 0.25], style: 'guitar' }));
  parts.push(part('round', [0.0, 0.56, 0.045], [0.09, 0.015, 0.09], 0x22160c, { rot: [Math.PI * 0.5, 0, 0], style: 'guitar' }));
  parts.push(part('box', [-0.22, 0.72, 0.02], [0.46, 0.045, 0.03], 0x4c2b14, { rot: [0, 0, -0.55], style: 'guitar' }));
  parts.push(part('box', [-0.42, 0.86, 0.02], [0.12, 0.065, 0.028], 0x3b200c, { rot: [0, 0, -0.55], style: 'guitar' }));
  parts.push(part('box', [-0.43, 0.90, 0.02], [0.09, 0.018, 0.018], 0xd2d6dc, { rot: [0, 0, -0.55], style: 'guitar' }));
  parts.push(part('box', [-0.41, 0.82, 0.02], [0.09, 0.018, 0.018], 0xd2d6dc, { rot: [0, 0, -0.55], style: 'guitar' }));

  // 6. 雨天蓝色防雨布一角
  parts.push(part('box', [-0.46, 0.38, 0.18], [0.34, 0.03, 0.28], 0x2b6cb0, { rot: [0.05, 0.25, 0], rainOnly: true }));

  return Object.freeze(parts);
}

function buildStreetPerformerClosed() {
  return Object.freeze([
    part('box', [0, 0.44, -0.22], [0.34, 0.035, 0.26], 0x7c4d2b, { contour: true }),
    part('box', [-0.14, 0.21, -0.32], [0.035, 0.42, 0.035], 0x5c371d),
    part('box', [0.14, 0.21, -0.32], [0.035, 0.42, 0.035], 0x5c371d),
    part('box', [-0.14, 0.21, -0.12], [0.035, 0.42, 0.035], 0x5c371d),
    part('box', [0.14, 0.21, -0.12], [0.035, 0.42, 0.035], 0x5c371d),
    // 收起的装备箱盖防雨布
    part('box', [-0.44, 0.16, 0.18], [0.32, 0.32, 0.26], 0x2b6cb0, { contour: true }),
    part('box', [-0.08, 0.32, 0.32], [0.06, 0.64, 0.06], 0x3b4048),
  ]);
}

export const STALL_PREFABS = Object.freeze({
  'stinky-tofu-smoke': Object.freeze({
    open: buildStinkyTofuOpen(),
    closed: buildStinkyTofuClosed(),
  }),
  'noodle-steam': Object.freeze({
    open: buildNoodleSteamOpen(),
    closed: buildNoodleSteamClosed(),
  }),
  'sugar-oil-baba': Object.freeze({
    open: buildSugarOilBabaOpen(),
    closed: buildSugarOilBabaClosed(),
  }),
  'bbq-charcoal': Object.freeze({
    open: buildBbqCharcoalOpen(),
    closed: buildBbqCharcoalClosed(),
  }),
  'teahouse-zipai': Object.freeze({
    open: buildTeahouseZipaiOpen(),
    closed: buildTeahouseZipaiClosed(),
  }),
  'street-performer': Object.freeze({
    open: buildStreetPerformerOpen(),
    closed: buildStreetPerformerClosed(),
  }),
});

function parsePosition(raw) {
  if (Array.isArray(raw)) {
    return {
      x: Number.isFinite(raw[0]) ? raw[0] : 0,
      y: Number.isFinite(raw[1]) ? raw[1] : 0,
      z: Number.isFinite(raw[2]) ? raw[2] : 0,
    };
  }
  if (raw && typeof raw === 'object') {
    return {
      x: Number.isFinite(raw.x) ? raw.x : 0,
      y: Number.isFinite(raw.y) ? raw.y : 0,
      z: Number.isFinite(raw.z) ? raw.z : 0,
    };
  }
  return { x: 0, y: 0, z: 0 };
}

function parseCameraPosition(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    if (!Number.isFinite(raw[0]) || !Number.isFinite(raw[1]) || !Number.isFinite(raw[2])) return null;
    return { x: raw[0], y: raw[1], z: raw[2] };
  }
  if (typeof raw === 'object') {
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y) || !Number.isFinite(raw.z)) return null;
    return { x: raw.x, y: raw.y, z: raw.z };
  }
  return null;
}

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function normalizeHour(hour) {
  if (!Number.isFinite(hour)) return 12;
  const wrapped = ((hour % 24) + 24) % 24;
  return wrapped === 24 ? 0 : wrapped;
}

function resolveRainIntensity(weather) {
  if (typeof weather === 'number') {
    return clamp01(weather);
  }
  if (typeof weather === 'string') {
    const label = weather.toLowerCase();
    if (label.includes('storm') || (label.includes('heavy') && label.includes('rain'))) return 0.9;
    if (label.includes('drizzle') || (label.includes('light') && label.includes('rain'))) return 0.45;
    if (label.includes('rain') || label.includes('shower')) return 0.7;
    if (label.includes('fog') || label.includes('mist')) return 0.15;
    return 0;
  }
  if (weather && typeof weather === 'object') {
    if (Number.isFinite(weather.rain)) return clamp01(weather.rain);
    const label = String(weather.kind ?? weather.type ?? weather.name ?? '');
    return resolveRainIntensity(label);
  }
  return 0;
}

function isRainWeather(weather) {
  return resolveRainIntensity(weather) > 0.3;
}

/**
 * Pure atmosphere evaluator for Pozi/Taiping old-street snack stalls.
 * Computes warm gold-red lantern glow, frying-pan/hearth pulse (locked static under reducedMotion),
 * and steam visibility (softly dampened in rain, naturally light in daytime).
 */
export function evaluateStallAtmosphere(hour, weather = 'clear', timeSec = 0, reducedMotion = false) {
  const h = normalizeHour(hour);
  const rainIntensity = resolveRainIntensity(weather);
  const isRain = rainIntensity > 0.3;
  const rm = Boolean(reducedMotion);
  const t = Number.isFinite(timeSec) ? timeSec : 0;

  let phase = 'day';
  if (h >= 20.0 && h <= 23.5) {
    phase = 'night-market';
  } else if (h >= 18.0 && h < 20.0) {
    phase = 'blue-hour';
  } else if (h > 23.5 || h < 5.0) {
    phase = 'late-night';
  } else if (h >= 5.0 && h < 7.5) {
    phase = 'dawn';
  }

  let nightFactor = 0;
  if (h >= 20.0 && h <= 23.5) {
    nightFactor = 1.0;
  } else if (h >= 17.5 && h < 20.0) {
    nightFactor = smoothstep(17.5, 20.0, h);
  } else if (h > 23.5) {
    nightFactor = 1.0 - 0.28 * smoothstep(23.5, 26.0, h);
  } else if (h < 2.0) {
    nightFactor = 1.0 - 0.28 * smoothstep(23.5, 26.0, h + 24.0);
  } else if (h < 5.0) {
    nightFactor = 0.72;
  } else if (h < 7.5) {
    nightFactor = 0.72 * (1.0 - smoothstep(5.0, 7.5, h));
  }

  // Red-gold lantern glow: faint in daylight, rising through blue hour (19.05h), rich at night-market peak (20.0h-23.5h)
  const lanternBase = 0.08 + 0.88 * nightFactor;
  const lanternSway = rm ? 0 : 0.022 * Math.sin(t * 1.9 + 0.4) * (0.25 + 0.75 * nightFactor);
  const lanternGlow = clamp01(lanternBase * (1 - 0.12 * rainIntensity) + lanternSway);

  // Oil-pan & charcoal hearth warm pulse: organic dual-frequency breath, locked static under reducedMotion
  const hearthBase = 0.20 + 0.68 * nightFactor;
  const pulseWave = rm ? 0 : (0.65 * Math.sin(t * 3.1) + 0.35 * Math.sin(t * 7.3 + 0.85));
  const pulseAmp = 0.11 * (0.35 + 0.65 * nightFactor);
  const hearthPulse = clamp01(hearthBase * (1 - 0.14 * rainIntensity) * (1 + pulseAmp * pulseWave));

  // Steam visibility: light in daytime, cozy morning noodle lift, rich under night-market lanterns, softened by rain
  const morningBoost = 0.16 * Math.exp(-Math.pow((h - 7.0) / 1.3, 2));
  const steamBase = 0.34 + 0.58 * nightFactor + morningBoost;
  const steamVisibility = clamp01(steamBase * (1 - 0.46 * rainIntensity));

  let warmTintHex = 0xffcfa0;
  if (phase === 'night-market') {
    warmTintHex = isRain ? 0xf08c38 : 0xff7e2e;
  } else if (phase === 'blue-hour') {
    warmTintHex = isRain ? 0xeb9240 : 0xff9a3c;
  } else if (phase === 'late-night') {
    warmTintHex = isRain ? 0xe68436 : 0xf58232;
  }

  return Object.freeze({
    hour: h,
    phase,
    isRain,
    rainIntensity,
    reducedMotion: rm,
    nightFactor,
    lanternGlow,
    hearthPulse,
    steamVisibility,
    warmTintHex,
  });
}

function shouldRenderPart(p, siteStyle, lod, rain) {
  if (p.rainOnly && !rain) return false;
  if (lod === 'mid' && !p.contour) return false;
  if (p.style !== null) {
    const activeStyle = siteStyle === 'erhu' || siteStyle === 'changsha-tanci' || siteStyle === 'guitar'
      ? siteStyle
      : 'guitar';
    if (p.style !== activeStyle) return false;
  }
  return true;
}

export function createOldStreetStalls(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  let currentQuality = QUALITY_TIERS.includes(opts.quality) ? opts.quality : 'high';
  let reducedMotion = Boolean(opts.reducedMotion);
  const groundAt = typeof opts.groundAt === 'function' ? opts.groundAt : null;
  let disposed = false;

  const rawSites = Array.isArray(opts.sites) ? opts.sites : [];
  const sites = [];
  let maxBodyCount = 0;
  let maxRoundCount = 0;
  let maxGlowCount = 0;

  for (let i = 0; i < rawSites.length; i++) {
    const raw = rawSites[i];
    if (!raw || typeof raw !== 'object') continue;
    if (!STALL_KINDS.includes(raw.kind)) continue;
    const pos = parsePosition(raw.position);
    const facing = Number.isFinite(raw.facing) ? raw.facing : 0;
    const seed = Number.isFinite(raw.seed) ? Math.floor(raw.seed) : (i + 1) * 7919;

    let baseY = pos.y;
    let snapped = false;
    let groundDelta = null;
    if (groundAt) {
      const gy = groundAt(pos.x, pos.z);
      if (Number.isFinite(gy)) {
        groundDelta = gy - pos.y;
        if (Math.abs(groundDelta) <= GROUND_SNAP_MAX_DELTA) {
          baseY = gy;
          snapped = true;
        }
      }
    }

    const prefab = STALL_PREFABS[raw.kind];
    let bOpen = 0, rOpen = 0, gOpen = 0;
    for (let k = 0; k < prefab.open.length; k++) {
      const p = prefab.open[k];
      if (!shouldRenderPart(p, raw.style ?? null, 'near', true)) continue;
      if (p.shape === 'box') bOpen++;
      else if (p.shape === 'round') rOpen++;
      else if (p.shape === 'glow') gOpen++;
    }
    let bClosed = 0, rClosed = 0, gClosed = 0;
    for (let k = 0; k < prefab.closed.length; k++) {
      const p = prefab.closed[k];
      if (!shouldRenderPart(p, raw.style ?? null, 'near', true)) continue;
      if (p.shape === 'box') bClosed++;
      else if (p.shape === 'round') rClosed++;
      else if (p.shape === 'glow') gClosed++;
    }
    maxBodyCount += Math.max(bOpen, bClosed);
    maxRoundCount += Math.max(rOpen, rClosed);
    maxGlowCount += Math.max(gOpen, gClosed);

    sites.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `${raw.kind}-${i}`,
      kind: raw.kind,
      style: typeof raw.style === 'string' ? raw.style : null,
      position: { x: pos.x, y: baseY, z: pos.z },
      rawY: pos.y,
      facing,
      seed,
      snapped,
      groundDelta,
      open: false,
      lod: 'culled',
      lastOpen: null,
      lastLod: null,
      lastRain: null,
    });
  }

  // Cap instance pool within STALL_LIMITS.instances
  const totalRequested = maxBodyCount + maxRoundCount + maxGlowCount;
  let bodyCap = maxBodyCount;
  let roundCap = maxRoundCount;
  let glowCap = maxGlowCount;
  if (totalRequested > STALL_LIMITS.instances && totalRequested > 0) {
    const scale = STALL_LIMITS.instances / totalRequested;
    bodyCap = Math.floor(maxBodyCount * scale);
    roundCap = Math.floor(maxRoundCount * scale);
    glowCap = Math.max(0, STALL_LIMITS.instances - bodyCap - roundCap);
  }

  const root = new THREE.Group();
  root.name = 'old-street-stalls';
  root.raycast = noRaycast;

  const ownedGeometries = [];
  const ownedMaterials = [];

  let bodyMesh = null;
  let roundMesh = null;
  let glowMesh = null;

  const _scratchColor = new THREE.Color();
  const _warmTintColor = new THREE.Color();
  const glowBaseColors = glowCap > 0 ? new Uint32Array(glowCap) : null;
  const glowRoles = glowCap > 0 ? new Array(glowCap).fill('strip') : null;

  if (bodyCap > 0) {
    const geom = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    bodyMesh = new THREE.InstancedMesh(geom, mat, bodyCap);
    bodyMesh.name = 'stall-body';
    bodyMesh.count = 0;
    bodyMesh.frustumCulled = false;
    bodyMesh.raycast = noRaycast;
    bodyMesh.setColorAt(0, _scratchColor.setHex(0xffffff));
    root.add(bodyMesh);
    ownedGeometries.push(geom);
    ownedMaterials.push(mat);
  }

  if (roundCap > 0) {
    const geom = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    roundMesh = new THREE.InstancedMesh(geom, mat, roundCap);
    roundMesh.name = 'stall-round';
    roundMesh.count = 0;
    roundMesh.frustumCulled = false;
    roundMesh.raycast = noRaycast;
    roundMesh.setColorAt(0, _scratchColor.setHex(0xffffff));
    root.add(roundMesh);
    ownedGeometries.push(geom);
    ownedMaterials.push(mat);
  }

  if (glowCap > 0) {
    const geom = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    glowMesh = new THREE.InstancedMesh(geom, mat, glowCap);
    glowMesh.name = 'stall-glow';
    glowMesh.count = 0;
    glowMesh.frustumCulled = false;
    glowMesh.raycast = noRaycast;
    glowMesh.setColorAt(0, _scratchColor.setHex(0xffffff));
    root.add(glowMesh);
    ownedGeometries.push(geom);
    ownedMaterials.push(mat);
  }

  // Reusable scratch objects (zero allocations in update path)
  const _sitePos = new THREE.Vector3();
  const _localPos = new THREE.Vector3();
  const _siteQuat = new THREE.Quaternion();
  const _localQuat = new THREE.Quaternion();
  const _finalQuat = new THREE.Quaternion();
  const _euler = new THREE.Euler(0, 0, 0, 'XYZ');
  const _scale = new THREE.Vector3();
  const _mat4 = new THREE.Matrix4();
  const _upAxis = new THREE.Vector3(0, 1, 0);

  let lastHour = 12;
  let lastRain = false;
  let lastWeather = 'clear';
  let elapsedSec = 0;
  let dirty = true;
  let currentAtmosphere = evaluateStallAtmosphere(lastHour, lastWeather, 0, reducedMotion);
  let lastAppliedLantern = -1;
  let lastAppliedHearth = -1;
  let lastAppliedTint = -1;
  let lastAppliedHasOpen = null;

  function applyAtmosphere(atmo, forceGlowColorUpdate) {
    currentAtmosphere = atmo;

    let hasOpenStalls = false;
    for (let i = 0; i < sites.length; i++) {
      if (sites[i].open && sites[i].lod !== 'culled') {
        hasOpenStalls = true;
        break;
      }
    }

    const lanternChanged = Math.abs(atmo.lanternGlow - lastAppliedLantern) > 1e-4;
    const hearthChanged = Math.abs(atmo.hearthPulse - lastAppliedHearth) > 1e-4;
    const tintChanged = atmo.warmTintHex !== lastAppliedTint;
    const openStateChanged = hasOpenStalls !== lastAppliedHasOpen;

    if (!forceGlowColorUpdate && !lanternChanged && !hearthChanged && !tintChanged && !openStateChanged) {
      return;
    }

    const ambientEmissive = hasOpenStalls ? atmo.lanternGlow * 0.14 : 0;
    if (bodyMesh && bodyMesh.material && bodyMesh.material.emissive) {
      bodyMesh.material.emissive.setHex(atmo.warmTintHex);
      bodyMesh.material.emissiveIntensity = ambientEmissive;
    }
    if (roundMesh && roundMesh.material && roundMesh.material.emissive) {
      roundMesh.material.emissive.setHex(atmo.warmTintHex);
      roundMesh.material.emissiveIntensity = ambientEmissive;
    }

    if (glowMesh && glowMesh.count > 0 && glowBaseColors && glowRoles) {
      _warmTintColor.setHex(atmo.warmTintHex);
      for (let i = 0; i < glowMesh.count; i++) {
        const baseHex = glowBaseColors[i];
        const role = glowRoles[i];
        _scratchColor.setHex(baseHex);
        if (role === 'lantern') {
          _scratchColor.lerp(_warmTintColor, 0.25 * atmo.lanternGlow);
          _scratchColor.multiplyScalar(0.32 + 0.68 * atmo.lanternGlow);
        } else if (role === 'hearth') {
          _scratchColor.lerp(_warmTintColor, 0.18 * atmo.hearthPulse);
          _scratchColor.multiplyScalar(0.30 + 0.70 * atmo.hearthPulse);
        } else {
          _scratchColor.multiplyScalar(0.35 + 0.65 * atmo.lanternGlow);
        }
        glowMesh.setColorAt(i, _scratchColor);
      }
      if (glowMesh.instanceColor) glowMesh.instanceColor.needsUpdate = true;
    }

    lastAppliedLantern = atmo.lanternGlow;
    lastAppliedHearth = atmo.hearthPulse;
    lastAppliedTint = atmo.warmTintHex;
    lastAppliedHasOpen = hasOpenStalls;
  }

  function rebuildInstances(rain) {
    let bIdx = 0;
    let rIdx = 0;
    let gIdx = 0;

    for (let i = 0; i < sites.length; i++) {
      const site = sites[i];
      if (site.lod === 'culled') continue;

      const list = site.open ? STALL_PREFABS[site.kind].open : STALL_PREFABS[site.kind].closed;
      _sitePos.set(site.position.x, site.position.y, site.position.z);
      _siteQuat.setFromAxisAngle(_upAxis, site.facing);

      for (let k = 0; k < list.length; k++) {
        const p = list[k];
        if (!shouldRenderPart(p, site.style, site.lod, rain)) continue;

        _localPos.set(p.pos[0], p.pos[1], p.pos[2]).applyQuaternion(_siteQuat).add(_sitePos);
        if (p.rot) {
          _euler.set(p.rot[0], p.rot[1], p.rot[2], 'XYZ');
          _localQuat.setFromEuler(_euler);
          _finalQuat.copy(_siteQuat).multiply(_localQuat);
        } else {
          _finalQuat.copy(_siteQuat);
        }
        _scale.set(p.size[0], p.size[1], p.size[2]);
        _mat4.compose(_localPos, _finalQuat, _scale);
        _scratchColor.setHex(p.color);

        if (p.shape === 'box') {
          if (bodyMesh && bIdx < bodyCap) {
            bodyMesh.setMatrixAt(bIdx, _mat4);
            bodyMesh.setColorAt(bIdx, _scratchColor);
            bIdx++;
          }
        } else if (p.shape === 'round') {
          if (roundMesh && rIdx < roundCap) {
            roundMesh.setMatrixAt(rIdx, _mat4);
            roundMesh.setColorAt(rIdx, _scratchColor);
            rIdx++;
          }
        } else if (p.shape === 'glow') {
          if (glowMesh && gIdx < glowCap) {
            glowMesh.setMatrixAt(gIdx, _mat4);
            glowMesh.setColorAt(gIdx, _scratchColor);
            if (glowBaseColors) glowBaseColors[gIdx] = p.color;
            if (glowRoles) glowRoles[gIdx] = p.glowRole || 'strip';
            gIdx++;
          }
        }
      }
    }

    if (bodyMesh) {
      bodyMesh.count = bIdx;
      bodyMesh.instanceMatrix.needsUpdate = true;
      if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
    }
    if (roundMesh) {
      roundMesh.count = rIdx;
      roundMesh.instanceMatrix.needsUpdate = true;
      if (roundMesh.instanceColor) roundMesh.instanceColor.needsUpdate = true;
    }
    if (glowMesh) {
      glowMesh.count = gIdx;
      glowMesh.instanceMatrix.needsUpdate = true;
      if (glowMesh.instanceColor) glowMesh.instanceColor.needsUpdate = true;
    }
  }

  function update(dt, ctx = {}) {
    if (disposed) return;

    const context = ctx && typeof ctx === 'object' ? ctx : {};
    const hour = Number.isFinite(context.hour) ? context.hour : lastHour;
    lastHour = hour;
    const weather = context.weather !== undefined ? context.weather : lastWeather;
    lastWeather = weather;
    const rain = isRainWeather(weather);
    const camPos = parseCameraPosition(context.cameraPosition);

    if (Number.isFinite(context.timeSec)) {
      elapsedSec = context.timeSec;
    } else if (!reducedMotion && Number.isFinite(dt) && dt > 0) {
      elapsedSec += Math.min(dt, 0.25);
    }
    const atmo = evaluateStallAtmosphere(hour, weather, elapsedSec, reducedMotion);

    let changed = dirty || (rain !== lastRain);

    for (let i = 0; i < sites.length; i++) {
      const site = sites[i];
      const open = evaluateOperatingIntensity(site.kind, hour) > 0.05;
      let lod = 'near';

      if (camPos) {
        const dx = site.position.x - camPos.x;
        const dy = site.position.y - camPos.y;
        const dz = site.position.z - camPos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (currentQuality === 'low') {
          lod = dist < NEAR_LOD_RADIUS ? 'mid' : 'culled';
        } else if (dist < NEAR_LOD_RADIUS) {
          lod = 'near';
        } else if (dist <= MID_LOD_RADIUS) {
          lod = 'mid';
        } else {
          lod = 'culled';
        }
      } else if (currentQuality === 'low') {
        lod = 'mid';
      }

      site.open = open;
      site.lod = lod;

      if (open !== site.lastOpen || lod !== site.lastLod || rain !== site.lastRain) {
        changed = true;
      }
    }

    if (changed) {
      for (let i = 0; i < sites.length; i++) {
        const site = sites[i];
        site.lastOpen = site.open;
        site.lastLod = site.lod;
        site.lastRain = rain;
      }
      lastRain = rain;
      dirty = false;

      rebuildInstances(rain);
      applyAtmosphere(atmo, true);
    } else {
      applyAtmosphere(atmo, false);
    }
  }

  function setQuality(q) {
    if (typeof q === 'string' && QUALITY_TIERS.includes(q) && q !== currentQuality) {
      currentQuality = q;
      dirty = true;
    }
    return currentQuality;
  }

  function setReducedMotion(b) {
    const next = Boolean(b);
    if (next !== reducedMotion) {
      reducedMotion = next;
      lastAppliedLantern = -1;
      lastAppliedHearth = -1;
    }
    return reducedMotion;
  }

  function getFootprints() {
    if (disposed) return [];
    const footprints = [];
    for (let i = 0; i < sites.length; i++) {
      const site = sites[i];
      const list = STALL_PREFABS[site.kind].open;
      let minX = Infinity, maxX = -Infinity;
      let minZ = Infinity, maxZ = -Infinity;
      let maxY = 0;

      for (let k = 0; k < list.length; k++) {
        const p = list[k];
        if (!shouldRenderPart(p, site.style, 'near', false)) continue;
        const hx = p.size[0] * 0.5;
        const hy = p.size[1] * 0.5;
        const hz = p.size[2] * 0.5;
        if (p.pos[0] - hx < minX) minX = p.pos[0] - hx;
        if (p.pos[0] + hx > maxX) maxX = p.pos[0] + hx;
        if (p.pos[2] - hz < minZ) minZ = p.pos[2] - hz;
        if (p.pos[2] + hz > maxZ) maxZ = p.pos[2] + hz;
        if (p.pos[1] + hy > maxY) maxY = p.pos[1] + hy;
      }

      if (!Number.isFinite(minX)) {
        minX = -0.5; maxX = 0.5; minZ = -0.5; maxZ = 0.5; maxY = 1.0;
      }

      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const cosF = Math.cos(site.facing);
      const sinF = Math.sin(site.facing);

      footprints.push({
        id: site.id,
        kind: site.kind,
        x: site.position.x + cx * cosF + cz * sinF,
        z: site.position.z - cx * sinF + cz * cosF,
        halfAlong: (maxZ - minZ) * 0.5,
        halfAcross: (maxX - minX) * 0.5,
        yaw: site.facing,
        minY: site.position.y,
        maxY: site.position.y + maxY,
      });
    }
    return footprints;
  }

  function getState() {
    return {
      quality: currentQuality,
      reducedMotion,
      disposed,
      rain: lastRain,
      hour: lastHour,
      atmosphere: currentAtmosphere,
      limits: STALL_LIMITS,
      counts: {
        body: bodyMesh ? bodyMesh.count : 0,
        round: roundMesh ? roundMesh.count : 0,
        glow: glowMesh ? glowMesh.count : 0,
        total: (bodyMesh ? bodyMesh.count : 0) + (roundMesh ? roundMesh.count : 0) + (glowMesh ? glowMesh.count : 0),
      },
      sites: sites.map((s) => ({
        id: s.id,
        kind: s.kind,
        open: s.open,
        lod: s.lod,
        baseY: s.position.y,
        rawY: s.rawY,
        snapped: s.snapped,
        groundDelta: s.groundDelta,
      })),
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (let i = 0; i < ownedGeometries.length; i++) {
      ownedGeometries[i].dispose();
    }
    for (let i = 0; i < ownedMaterials.length; i++) {
      ownedMaterials[i].dispose();
    }
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;

    if (bodyMesh) {
      bodyMesh.count = 0;
      if (typeof bodyMesh.dispose === 'function') bodyMesh.dispose();
    }
    if (roundMesh) {
      roundMesh.count = 0;
      if (typeof roundMesh.dispose === 'function') roundMesh.dispose();
    }
    if (glowMesh) {
      glowMesh.count = 0;
      if (typeof glowMesh.dispose === 'function') glowMesh.dispose();
    }
    root.clear();
  }

  return {
    root,
    update,
    setQuality,
    setReducedMotion,
    getFootprints,
    getState,
    dispose,
  };
}
