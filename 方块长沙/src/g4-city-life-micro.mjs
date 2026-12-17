import * as THREE from 'three';

const TAU = Math.PI * 2;
const DEFAULT_LOOP_DURATION_SEC = 5.5;
const NOOP_RAYCAST = () => {};

const DECORATIVE_USER_DATA = Object.freeze({
  decorative: true,
  decorativeVisual: true,
  estimated: true,
});

export const G4_CITY_LIFE_QUALITY_PRESETS = Object.freeze({
  ultra: Object.freeze({ enabled: true, gulls: 28, lanterns: 64, trafficStreaks: 72 }),
  high: Object.freeze({ enabled: true, gulls: 20, lanterns: 48, trafficStreaks: 56 }),
  medium: Object.freeze({ enabled: true, gulls: 12, lanterns: 30, trafficStreaks: 36 }),
  low: Object.freeze({ enabled: false, gulls: 0, lanterns: 0, trafficStreaks: 0 }),
});

// Estimated Changsha riverfront, Pozi Street, and arterial corridor anchors
// (aligned with Orange Isle / Dufu Pavilion / Xiangjiang River world coordinates).
const DEFAULT_GULL_CENTER = Object.freeze({ x: -4060, y: 54, z: 2180 });

const DEFAULT_LANTERN_CORRIDORS = Object.freeze([
  // 坡子街民俗美食街双侧檐下灯笼
  Object.freeze({ start: Object.freeze([-3490, 35.4, 1185]), end: Object.freeze([-3270, 35.4, 1195]), lateral: 5.5 }),
  Object.freeze({ start: Object.freeze([-3490, 35.4, 1185]), end: Object.freeze([-3270, 35.4, 1195]), lateral: -5.5 }),
  // 湘江中路滨江风光带 / 杜甫江阁亲水灯笼带
  Object.freeze({ start: Object.freeze([-3628, 34.6, 1140]), end: Object.freeze([-3614, 34.6, 1460]), lateral: 4.0 }),
  Object.freeze({ start: Object.freeze([-3628, 34.6, 1140]), end: Object.freeze([-3614, 34.6, 1460]), lateral: -4.0 }),
]);

const DEFAULT_TRAFFIC_CORRIDORS = Object.freeze([
  // 湘江中路滨江大道（南北主轴：西侧南行尾灯暖红 / 东侧北行前灯冷白）
  Object.freeze({ start: Object.freeze([-3596, 30.85, 860]), end: Object.freeze([-3588, 30.85, 1760]), kind: 'taillight', cycles: 1 }),
  Object.freeze({ start: Object.freeze([-3578, 30.85, 1760]), end: Object.freeze([-3586, 30.85, 860]), kind: 'headlight', cycles: 1 }),
  // 橘子洲大桥 / 五一大道（东西主轴）
  Object.freeze({ start: Object.freeze([-4460, 36.2, 1020]), end: Object.freeze([-3260, 36.2, 1024]), kind: 'taillight', cycles: 1 }),
  Object.freeze({ start: Object.freeze([-3260, 36.2, 1034]), end: Object.freeze([-4460, 36.2, 1030]), kind: 'headlight', cycles: 1 }),
  // 解放西路 / 坡子街口（东西次轴）
  Object.freeze({ start: Object.freeze([-3575, 31.15, 1264]), end: Object.freeze([-3060, 31.15, 1268]), kind: 'taillight', cycles: 2 }),
  Object.freeze({ start: Object.freeze([-3060, 31.15, 1276]), end: Object.freeze([-3575, 31.15, 1272]), kind: 'headlight', cycles: 2 }),
]);

const LANTERN_PALETTE = Object.freeze([
  new THREE.Color(0xff4c24), // 暖朱红
  new THREE.Color(0xff6828), // 丹橘红
  new THREE.Color(0xff9630), // 暖琥珀
  new THREE.Color(0xf55422), // 宫灯红
]);

const TAILLIGHT_COLOR = new THREE.Color(2.4, 0.34, 0.28);
const TAILLIGHT_WARM_COLOR = new THREE.Color(2.2, 0.56, 0.24);
const HEADLIGHT_COLOR = new THREE.Color(2.05, 2.35, 2.75);
const HEADLIGHT_WARM_COLOR = new THREE.Color(2.35, 2.22, 1.85);

function normalizeQuality(tier) {
  return Object.hasOwn(G4_CITY_LIFE_QUALITY_PRESETS, tier) ? tier : 'high';
}

function positiveMod(value, mod) {
  if (!(mod > 0)) return 0;
  const r = value % mod;
  return r < 0 ? r + mod : r;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mulberry32(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mergeVoxelBoxes(boxes) {
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const srcPos = unitBox.attributes.position;
  const srcNorm = unitBox.attributes.normal;
  const srcIdx = unitBox.index;
  const vertPerBox = srcPos.count;
  const idxPerBox = srcIdx.count;

  const totalVerts = boxes.length * vertPerBox;
  const totalIndices = boxes.length * idxPerBox;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint16Array(totalIndices);

  const tmpVec = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpColor = new THREE.Color();

  for (let b = 0; b < boxes.length; b++) {
    const spec = boxes[b];
    const [sx, sy, sz] = spec.size;
    const [px, py, pz] = spec.pos ?? [0, 0, 0];
    const [rx, ry, rz] = spec.rot ?? [0, 0, 0];
    tmpEuler.set(rx, ry, rz, 'YXZ');
    tmpQuat.setFromEuler(tmpEuler);
    tmpColor.setHex(spec.color ?? 0xffffff);

    const vOffset = b * vertPerBox;
    for (let i = 0; i < vertPerBox; i++) {
      tmpVec.set(srcPos.getX(i) * sx, srcPos.getY(i) * sy, srcPos.getZ(i) * sz);
      tmpVec.applyQuaternion(tmpQuat);
      const out = (vOffset + i) * 3;
      positions[out] = tmpVec.x + px;
      positions[out + 1] = tmpVec.y + py;
      positions[out + 2] = tmpVec.z + pz;

      tmpNorm.set(srcNorm.getX(i), srcNorm.getY(i), srcNorm.getZ(i)).applyQuaternion(tmpQuat).normalize();
      normals[out] = tmpNorm.x;
      normals[out + 1] = tmpNorm.y;
      normals[out + 2] = tmpNorm.z;

      const shade = spec.unshaded ? 1.0 : (tmpNorm.y > 0.3 ? 1.0 : tmpNorm.y < -0.3 ? 0.68 : 0.86);
      colors[out] = tmpColor.r * shade;
      colors[out + 1] = tmpColor.g * shade;
      colors[out + 2] = tmpColor.b * shade;
    }

    const iOffset = b * idxPerBox;
    for (let i = 0; i < idxPerBox; i++) {
      indices[iOffset + i] = srcIdx.getX(i) + vOffset;
    }
  }

  unitBox.dispose();

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function buildVoxelGullGeometry() {
  // Concise voxel gull double-wing silhouette (body + head/bill + tail + dihedral inner/outer wings)
  return mergeVoxelBoxes([
    { size: [0.22, 0.16, 0.56], pos: [0, 0, 0], color: 0xfaf5e8 },
    { size: [0.15, 0.14, 0.22], pos: [0, 0.055, 0.31], color: 0xfdfaf2 },
    { size: [0.06, 0.05, 0.12], pos: [0, 0.035, 0.45], color: 0xd4a456 },
    { size: [0.26, 0.05, 0.22], pos: [0, 0.01, -0.34], color: 0xe6edf4 },
    // Left inner & outer swept wing
    { size: [0.58, 0.06, 0.25], pos: [-0.37, 0.06, 0.02], rot: [0, 0.12, -0.22], color: 0xf0f5fa },
    { size: [0.52, 0.045, 0.18], pos: [-0.85, 0.09, -0.07], rot: [0, -0.18, 0.14], color: 0x485666 },
    // Right inner & outer swept wing
    { size: [0.58, 0.06, 0.25], pos: [0.37, 0.06, 0.02], rot: [0, -0.12, 0.22], color: 0xf0f5fa },
    { size: [0.52, 0.045, 0.18], pos: [0.85, 0.09, -0.07], rot: [0, 0.18, -0.14], color: 0x485666 },
  ]);
}

function buildVoxelLanternGeometry() {
  // Pivot at y = 0 (top hanging cord) so X/Z rotation swings like a hanging street lantern
  return mergeVoxelBoxes([
    { size: [0.035, 0.22, 0.035], pos: [0, -0.11, 0], color: 0x473324 },
    { size: [0.22, 0.07, 0.22], pos: [0, -0.25, 0], color: 0xdca03a },
    { size: [0.38, 0.42, 0.38], pos: [0, -0.49, 0], color: 0xffffff, unshaded: true },
    { size: [0.44, 0.26, 0.44], pos: [0, -0.49, 0], color: 0xffffff, unshaded: true },
    { size: [0.20, 0.06, 0.20], pos: [0, -0.73, 0], color: 0xdca03a },
    { size: [0.07, 0.24, 0.07], pos: [0, -0.88, 0], color: 0xd93828 },
  ]);
}

function buildVoxelTrafficStreakGeometry() {
  // Ultra-slim elongated voxel light-ribbon with tapered trailing core
  return mergeVoxelBoxes([
    { size: [0.34, 0.14, 5.2], pos: [0, 0, 0], color: 0xffffff, unshaded: true },
    { size: [0.20, 0.09, 8.0], pos: [0, 0, -1.2], color: 0xa6a6a6, unshaded: true },
  ]);
}

function geometryByteSize(geometry) {
  if (!geometry) return 0;
  let bytes = 0;
  for (const attr of Object.values(geometry.attributes)) {
    if (attr?.array?.byteLength) bytes += attr.array.byteLength;
  }
  if (geometry.index?.array?.byteLength) bytes += geometry.index.array.byteLength;
  return bytes;
}

function instancedMeshByteSize(mesh) {
  if (!mesh) return 0;
  let bytes = geometryByteSize(mesh.geometry);
  if (mesh.instanceMatrix?.array?.byteLength) bytes += mesh.instanceMatrix.array.byteLength;
  if (mesh.instanceColor?.array?.byteLength) bytes += mesh.instanceColor.array.byteLength;
  return bytes;
}

function resolveAtmosphereWeights(state) {
  if (!state || typeof state !== 'object') {
    return { gullWeight: 1, lanternWeight: 0, trafficWeight: 0, windFactor: 1, isRain: false };
  }
  if (state.interior) {
    return { gullWeight: 0, lanternWeight: 0, trafficWeight: 0, windFactor: 1, isRain: false };
  }

  const weather = typeof state.weather === 'string' ? state.weather : 'clear';
  const isRain = weather === 'rain' || Boolean(state.isRain) || (Number.isFinite(state.rainFactor) && state.rainFactor > 0.35);
  const rawPhase = state.timeOfDay ?? state.time ?? state.phase;

  let nightFactor = 0;
  let duskFactor = 0;

  if (Number.isFinite(state.nightFactor)) {
    nightFactor = THREE.MathUtils.clamp(state.nightFactor, 0, 1);
    duskFactor = 1 - Math.abs(nightFactor * 2 - 1);
  } else if (Number.isFinite(state.hour)) {
    const h = positiveMod(state.hour, 24);
    if (h >= 19.0 || h < 5.2) {
      nightFactor = 1;
    } else if (h >= 17.0) {
      nightFactor = smoothstep(17.0, 19.0, h);
      duskFactor = Math.sin(nightFactor * Math.PI);
    } else if (h < 7.0) {
      nightFactor = 1 - smoothstep(5.2, 7.0, h);
      duskFactor = Math.sin(nightFactor * Math.PI) * 0.7;
    }
  } else if (rawPhase === 'night') {
    nightFactor = 1;
    duskFactor = 0;
  } else if (rawPhase === 'sunset' || rawPhase === 'dusk') {
    nightFactor = 0.55;
    duskFactor = 1;
  } else if (rawPhase === 'dawn') {
    nightFactor = 0.32;
    duskFactor = 0.65;
  } else {
    // 'day' | 'morning' | default
    nightFactor = 0;
    duskFactor = 0;
  }

  // 1) Gulls: active in day / morning / dawn, roost at night
  let gullWeight = 1 - smoothstep(0.45, 0.78, nightFactor);
  if (isRain) gullWeight *= 0.28;
  if (gullWeight < 0.05) gullWeight = 0;

  // 2) Lanterns: lit at dusk / night (especially rainy night), converged in clear daytime
  let lanternWeight = Math.max(smoothstep(0.32, 0.85, nightFactor), duskFactor * 0.78);
  if (isRain && nightFactor >= 0.4) lanternWeight = Math.min(1, lanternWeight * 1.15);
  if (lanternWeight < 0.05) lanternWeight = 0;

  // 3) Traffic light ribbons: active at night / rainy night (and subtle at dusk)
  let trafficWeight = smoothstep(0.42, 0.88, nightFactor);
  if (isRain && trafficWeight > 0) trafficWeight = Math.min(1, trafficWeight * 1.18);
  if (trafficWeight < 0.05) trafficWeight = 0;

  const baseWind = Number.isFinite(state.windStrength) ? Math.max(0.1, state.windStrength) : 1.0;
  const windFactor = baseWind * (isRain ? 1.35 : 1.0);

  return { gullWeight, lanternWeight, trafficWeight, windFactor, isRain };
}

function extractOriginXZ(state) {
  if (!state || typeof state !== 'object') return { ox: 0, oz: 0 };
  if (Number.isFinite(state.originX) && Number.isFinite(state.originZ)) {
    return { ox: state.originX, oz: state.originZ };
  }
  if (state.origin && Number.isFinite(state.origin.x) && Number.isFinite(state.origin.z)) {
    return { ox: state.origin.x, oz: state.origin.z };
  }
  return { ox: 0, oz: 0 };
}

function generateGullSeeds(maxCount, center, rng) {
  const list = new Array(maxCount);
  for (let i = 0; i < maxCount; i++) {
    const flockBand = i % 3;
    list[i] = {
      cx: center.x + (rng() - 0.5) * 420 + (flockBand - 1) * 110,
      cy: center.y + (rng() - 0.5) * 18 + flockBand * 4.5,
      cz: center.z + (rng() - 0.5) * 520,
      rx: 26 + rng() * 44,
      rz: 22 + rng() * 38,
      harmonicX: 4 + rng() * 6,
      harmonicZ: 3 + rng() * 5,
      bobAmp: 1.4 + rng() * 2.2,
      // Integer harmonic cycles per loopDurationSec for exact 5.5s seamless closure
      orbitCycles: rng() > 0.72 ? 2 : 1,
      bobCycles: rng() > 0.5 ? 2 : 1,
      flapCycles: 4 + Math.floor(rng() * 6), // 4..9 wingbeats per 5.5s
      glideCycles: 1,
      phase: rng() * TAU,
      bobPhase: rng() * TAU,
      flapPhase: rng() * TAU,
      glidePhase: rng() * TAU,
      scale: 0.92 + rng() * 0.42,
      direction: rng() > 0.5 ? 1 : -1,
    };
  }
  return list;
}

function generateLanternSeeds(maxCount, corridors, rng) {
  const list = new Array(maxCount);
  const perCorridor = Math.max(1, Math.ceil(maxCount / corridors.length));
  let idx = 0;
  for (let c = 0; c < corridors.length && idx < maxCount; c++) {
    const seg = corridors[c];
    const [sx, sy, sz] = seg.start;
    const [ex, ey, ez] = seg.end;
    const dx = ex - sx;
    const dz = ez - sz;
    const len = Math.hypot(dx, dz) || 1;
    const rx = -dz / len;
    const rz = dx / len;
    const lateral = seg.lateral ?? 0;

    for (let k = 0; k < perCorridor && idx < maxCount; k++) {
      const frac = perCorridor === 1 ? 0.5 : (k + 0.5) / perCorridor;
      list[idx] = {
        x: sx + dx * frac + rx * lateral + (rng() - 0.5) * 0.4,
        y: sy + (ey - sy) * frac + (rng() - 0.5) * 0.35,
        z: sz + dz * frac + rz * lateral + (rng() - 0.5) * 0.4,
        yaw: Math.atan2(dx, dz) + (rng() - 0.5) * 0.3,
        swayAmpZ: 0.08 + rng() * 0.09,
        swayAmpX: 0.05 + rng() * 0.06,
        swayCyclesZ: rng() > 0.45 ? 2 : 1,
        swayCyclesX: 1,
        breathCycles: rng() > 0.4 ? 2 : 1,
        phaseZ: rng() * TAU,
        phaseX: rng() * TAU,
        breathPhase: rng() * TAU,
        corridorIndex: c,
        scale: 0.88 + rng() * 0.30,
        colorIndex: idx % LANTERN_PALETTE.length,
      };
      idx++;
    }
  }
  return list;
}

function generateTrafficSeeds(maxCount, corridors, rng) {
  const list = new Array(maxCount);
  for (let i = 0; i < maxCount; i++) {
    const corridor = corridors[i % corridors.length];
    const [sx, sy, sz] = corridor.start;
    const [ex, ey, ez] = corridor.end;
    const dx = ex - sx;
    const dy = ey - sy;
    const dz = ez - sz;
    const yaw = Math.atan2(dx, dz);
    const laneSlot = Math.floor(i / corridors.length);
    const perLane = Math.max(1, Math.ceil(maxCount / corridors.length));

    list[i] = {
      sx, sy, sz,
      dx, dy, dz,
      yaw,
      baseU: positiveMod((laneSlot + 0.15 + 0.7 * rng()) / perLane, 1),
      // Integer cycle count per loopDurationSec for exact seamless wrap
      cycles: Number.isInteger(corridor.cycles) && corridor.cycles > 0 ? corridor.cycles : 1,
      kind: corridor.kind === 'headlight' ? 'headlight' : 'taillight',
      warmVariant: rng() > 0.55,
      lengthScale: 0.82 + rng() * 0.56,
      lateralJitter: (rng() - 0.5) * 1.4,
      perpX: -(dz / (Math.hypot(dx, dz) || 1)),
      perpZ: dx / (Math.hypot(dx, dz) || 1),
    };
  }
  return list;
}

export function createG4CityLifeMicro(options = {}) {
  const loopPeriodSec = Number.isFinite(options.loopDurationSec) && options.loopDurationSec > 0
    ? options.loopDurationSec
    : DEFAULT_LOOP_DURATION_SEC;
  let quality = normalizeQuality(options.quality ?? 'high');
  const rng = mulberry32(Number.isFinite(options.seed) ? options.seed : 20261217);

  const gullCenter = options.gullCenter ?? DEFAULT_GULL_CENTER;
  const lanternCorridors = Array.isArray(options.lanternCorridors) && options.lanternCorridors.length > 0
    ? options.lanternCorridors
    : DEFAULT_LANTERN_CORRIDORS;
  const trafficCorridors = Array.isArray(options.trafficCorridors) && options.trafficCorridors.length > 0
    ? options.trafficCorridors
    : DEFAULT_TRAFFIC_CORRIDORS;

  const maxPreset = G4_CITY_LIFE_QUALITY_PRESETS.ultra;
  const gullSeeds = generateGullSeeds(maxPreset.gulls, gullCenter, rng);
  const lanternSeeds = generateLanternSeeds(maxPreset.lanterns, lanternCorridors, rng);
  const trafficSeeds = generateTrafficSeeds(maxPreset.trafficStreaks, trafficCorridors, rng);

  const root = new THREE.Group();
  root.name = 'g4-city-life-micro';
  Object.assign(root.userData, DECORATIVE_USER_DATA);

  // 1) Xiangjiang circling voxel gulls (1 DrawCall)
  const gullGeo = buildVoxelGullGeometry();
  const gullMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const gullMesh = new THREE.InstancedMesh(gullGeo, gullMat, maxPreset.gulls);
  gullMesh.name = 'g4-city-life-gulls';
  gullMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  gullMesh.frustumCulled = false;
  gullMesh.castShadow = false;
  gullMesh.receiveShadow = false;
  gullMesh.raycast = NOOP_RAYCAST;
  gullMesh.count = 0;
  gullMesh.visible = false;
  Object.assign(gullMesh.userData, DECORATIVE_USER_DATA);

  // 2) Pozi Street / Riverside swaying lanterns (1 DrawCall, pure emissive, 0 PointLight)
  const lanternGeo = buildVoxelLanternGeometry();
  const lanternMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.45,
    metalness: 0.08,
    emissive: new THREE.Color(0xff5a22),
    emissiveIntensity: 0,
  });
  const lanternMesh = new THREE.InstancedMesh(lanternGeo, lanternMat, maxPreset.lanterns);
  lanternMesh.name = 'g4-city-life-lanterns';
  lanternMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  lanternMesh.frustumCulled = false;
  lanternMesh.castShadow = false;
  lanternMesh.receiveShadow = false;
  lanternMesh.raycast = NOOP_RAYCAST;
  lanternMesh.count = 0;
  lanternMesh.visible = false;
  Object.assign(lanternMesh.userData, DECORATIVE_USER_DATA);
  for (let i = 0; i < maxPreset.lanterns; i++) {
    lanternMesh.setColorAt(i, LANTERN_PALETTE[lanternSeeds[i].colorIndex]);
  }
  if (lanternMesh.instanceColor) lanternMesh.instanceColor.needsUpdate = true;

  // 3) Arterial warm-red / cool-white miniature traffic light ribbons (1 DrawCall, 0 PointLight)
  const trafficGeo = buildVoxelTrafficStreakGeometry();
  const trafficMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    toneMapped: false,
  });
  const trafficMesh = new THREE.InstancedMesh(trafficGeo, trafficMat, maxPreset.trafficStreaks);
  trafficMesh.name = 'g4-city-life-traffic-streaks';
  trafficMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  trafficMesh.frustumCulled = false;
  trafficMesh.castShadow = false;
  trafficMesh.receiveShadow = false;
  trafficMesh.raycast = NOOP_RAYCAST;
  trafficMesh.count = 0;
  trafficMesh.visible = false;
  Object.assign(trafficMesh.userData, DECORATIVE_USER_DATA);
  for (let i = 0; i < maxPreset.trafficStreaks; i++) {
    const seed = trafficSeeds[i];
    const color = seed.kind === 'headlight'
      ? (seed.warmVariant ? HEADLIGHT_WARM_COLOR : HEADLIGHT_COLOR)
      : (seed.warmVariant ? TAILLIGHT_WARM_COLOR : TAILLIGHT_COLOR);
    trafficMesh.setColorAt(i, color);
  }
  if (trafficMesh.instanceColor) trafficMesh.instanceColor.needsUpdate = true;

  root.add(gullMesh, lanternMesh, trafficMesh);

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  let attachedScene = null;
  let disposed = false;
  let lastTimeSec = 0;
  let lastState = { timeOfDay: 'day', weather: 'clear' };
  let lastActivations = { gulls: 0, lanterns: 0, traffic: 0 };

  function computeAllocatedBytes() {
    if (disposed) return 0;
    return instancedMeshByteSize(gullMesh)
      + instancedMeshByteSize(lanternMesh)
      + instancedMeshByteSize(trafficMesh);
  }

  function clearAllMeshes() {
    gullMesh.count = 0;
    gullMesh.visible = false;
    lanternMesh.count = 0;
    lanternMesh.visible = false;
    lanternMat.emissiveIntensity = 0;
    trafficMesh.count = 0;
    trafficMesh.visible = false;
    lastActivations = { gulls: 0, lanterns: 0, traffic: 0 };
  }

  function update(timeSec = 0, state = lastState) {
    if (disposed) return;
    const safeTime = Number.isFinite(timeSec) ? timeSec : 0;
    lastTimeSec = safeTime;
    if (state && typeof state === 'object') {
      lastState = state;
    }

    const preset = G4_CITY_LIFE_QUALITY_PRESETS[quality];
    if (!preset.enabled) {
      clearAllMeshes();
      return;
    }

    const effectiveTime = state?.reducedMotion ? 0 : safeTime;
    const loopU = positiveMod(effectiveTime, loopPeriodSec) / loopPeriodSec;
    const theta = loopU * TAU;

    const { gullWeight, lanternWeight, trafficWeight, windFactor, isRain } = resolveAtmosphereWeights(state);
    const { ox, oz } = extractOriginXZ(state);
    lastActivations = { gulls: gullWeight, lanterns: lanternWeight, traffic: trafficWeight };

    // --- Group 1: Xiangjiang circling voxel gulls ---
    const gullCount = gullWeight > 0 ? Math.max(1, Math.round(preset.gulls * gullWeight)) : 0;
    if (gullCount > 0) {
      for (let i = 0; i < gullCount; i++) {
        const g = gullSeeds[i];
        const phi = g.direction * g.orbitCycles * theta + g.phase;
        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);
        const cos2P = Math.cos(2 * phi);
        const sin2P = Math.sin(2 * phi);

        const px = g.cx + g.rx * cosP + g.harmonicX * cos2P - ox;
        const pz = g.cz + g.rz * sinP + g.harmonicZ * sin2P - oz;
        const py = g.cy + g.bobAmp * Math.sin(g.bobCycles * theta + g.bobPhase);

        // Analytic tangent & curvature for smooth heading yaw and aerodynamic banking roll
        const vx = g.direction * (-g.rx * sinP - 2 * g.harmonicX * sin2P);
        const vz = g.direction * (g.rz * cosP + 2 * g.harmonicZ * cos2P);
        const ax = -g.rx * cosP - 4 * g.harmonicX * cos2P;
        const az = -g.rz * sinP - 4 * g.harmonicZ * sin2P;
        const speedSq = vx * vx + vz * vz + 1e-4;
        const turnRate = (vz * ax - vx * az) / speedSq;
        const yaw = Math.atan2(vx, vz);

        const glideEnvelope = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(g.glideCycles * theta + g.glidePhase));
        const flapWave = Math.sin(g.flapCycles * theta + g.flapPhase) * glideEnvelope;
        const pitch = 0.08 * Math.cos(g.bobCycles * theta + g.bobPhase) - 0.06 * flapWave;
        const bankRoll = THREE.MathUtils.clamp(g.direction * 0.22 + turnRate * 0.32, -0.62, 0.62) + 0.12 * flapWave;

        dummy.position.set(px, py, pz);
        dummy.rotation.set(pitch, yaw, bankRoll, 'YXZ');
        dummy.scale.set(
          g.scale * (1.0 - 0.08 * flapWave),
          g.scale * (1.0 + 0.36 * flapWave),
          g.scale
        );
        dummy.updateMatrix();
        gullMesh.setMatrixAt(i, dummy.matrix);
      }
      gullMesh.count = gullCount;
      gullMesh.visible = true;
      gullMesh.instanceMatrix.needsUpdate = true;
    } else {
      gullMesh.count = 0;
      gullMesh.visible = false;
    }

    // --- Group 2: Pozi Street / Riverside swaying lanterns ---
    const lanternCount = lanternWeight > 0 ? preset.lanterns : 0;
    if (lanternCount > 0) {
      const shimmer = 1.0 + 0.07 * Math.sin(2 * theta);
      lanternMat.emissiveIntensity = (isRain ? 2.85 : 2.15) * lanternWeight * shimmer;

      for (let i = 0; i < lanternCount; i++) {
        const l = lanternSeeds[i];
        const breezeLag = l.corridorIndex * 0.65 - (l.x + l.z) * 0.035;
        const corridorWave = 0.24 * Math.sin(theta - breezeLag);
        const swayZ = (l.swayAmpZ * windFactor) * (
          Math.sin(l.swayCyclesZ * theta + l.phaseZ - breezeLag * 0.35)
          + 0.28 * Math.sin(2 * l.swayCyclesZ * theta + l.phaseZ * 0.7)
          + corridorWave
        );
        const swayX = (l.swayAmpX * windFactor) * (
          Math.cos(l.swayCyclesX * theta + l.phaseX - breezeLag * 0.25)
          + 0.18 * Math.cos(theta - breezeLag)
        );

        const breath = 0.88 + 0.14 * Math.sin(l.breathCycles * theta + l.breathPhase);
        tmpColor.copy(LANTERN_PALETTE[l.colorIndex]).multiplyScalar(breath * (isRain ? 1.06 : 1.0));
        lanternMesh.setColorAt(i, tmpColor);

        dummy.position.set(l.x - ox, l.y, l.z - oz);
        dummy.rotation.set(swayX, l.yaw, swayZ, 'YXZ');
        const s = l.scale * (0.78 + 0.22 * lanternWeight);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        lanternMesh.setMatrixAt(i, dummy.matrix);
      }
      lanternMesh.count = lanternCount;
      lanternMesh.visible = true;
      lanternMesh.instanceMatrix.needsUpdate = true;
      if (lanternMesh.instanceColor) lanternMesh.instanceColor.needsUpdate = true;
    } else {
      lanternMesh.count = 0;
      lanternMesh.visible = false;
      lanternMat.emissiveIntensity = 0;
    }

    // --- Group 3: Arterial warm-red / cool-white traffic light ribbons ---
    const trafficCount = trafficWeight > 0 ? Math.max(1, Math.round(preset.trafficStreaks * trafficWeight)) : 0;
    if (trafficCount > 0) {
      trafficMat.opacity = (isRain ? 0.96 : 0.84) * trafficWeight;
      for (let i = 0; i < trafficCount; i++) {
        const tr = trafficSeeds[i];
        const rawU = positiveMod(tr.baseU + tr.cycles * loopU, 1);
        // Smooth speed pulse near intersections (decelerate at junctions, stretch between)
        const progress = positiveMod(rawU - 0.022 * Math.sin(rawU * TAU * 2.0), 1);
        const edgeFade = smoothstep(0.0, 0.08, progress) * (1 - smoothstep(0.92, 1.0, progress));
        const junctionProximity = 0.5 + 0.5 * Math.cos(progress * TAU * 2.0);
        const pulseStretch = 1.0 + 0.18 * Math.cos(progress * TAU * 2.0);

        if (tr.kind === 'headlight') {
          tmpColor.copy(HEADLIGHT_COLOR).lerp(
            HEADLIGHT_WARM_COLOR,
            tr.warmVariant ? 0.55 + 0.35 * junctionProximity : 0.35 * junctionProximity,
          );
        } else {
          tmpColor.copy(TAILLIGHT_COLOR).lerp(
            TAILLIGHT_WARM_COLOR,
            tr.warmVariant ? 0.45 + 0.35 * junctionProximity : 0.25 * junctionProximity,
          );
          if (junctionProximity > 0.5) {
            tmpColor.multiplyScalar(1.0 + 0.12 * (junctionProximity - 0.5));
          }
        }
        if (isRain) tmpColor.multiplyScalar(1.08);
        trafficMesh.setColorAt(i, tmpColor);

        const px = tr.sx + tr.dx * progress + tr.perpX * tr.lateralJitter - ox;
        const py = tr.sy + tr.dy * progress;
        const pz = tr.sz + tr.dz * progress + tr.perpZ * tr.lateralJitter - oz;

        dummy.position.set(px, py, pz);
        dummy.rotation.set(0, tr.yaw, 0, 'YXZ');
        const s = Math.max(0.001, edgeFade * trafficWeight);
        dummy.scale.set(s, s, s * tr.lengthScale * pulseStretch);
        dummy.updateMatrix();
        trafficMesh.setMatrixAt(i, dummy.matrix);
      }
      trafficMesh.count = trafficCount;
      trafficMesh.visible = true;
      trafficMesh.instanceMatrix.needsUpdate = true;
      if (trafficMesh.instanceColor) trafficMesh.instanceColor.needsUpdate = true;
    } else {
      trafficMesh.count = 0;
      trafficMesh.visible = false;
    }
  }

  function attach(scene) {
    if (disposed || !scene || typeof scene.add !== 'function') return root;
    if (attachedScene && attachedScene !== scene && typeof attachedScene.remove === 'function') {
      attachedScene.remove(root);
    }
    attachedScene = scene;
    if (root.parent !== scene) {
      scene.add(root);
    }
    return root;
  }

  function setQuality(tier) {
    const next = normalizeQuality(tier);
    quality = next;
    if (disposed) return quality;
    if (!G4_CITY_LIFE_QUALITY_PRESETS[quality].enabled) {
      clearAllMeshes();
    } else {
      update(lastTimeSec, lastState);
    }
    return quality;
  }

  function dispose() {
    if (disposed) return;
    if (attachedScene && typeof attachedScene.remove === 'function') {
      attachedScene.remove(root);
    } else if (root.parent && typeof root.parent.remove === 'function') {
      root.parent.remove(root);
    }
    attachedScene = null;
    clearAllMeshes();
    gullMesh.dispose();
    gullGeo.dispose();
    gullMat.dispose();
    lanternMesh.dispose();
    lanternGeo.dispose();
    lanternMat.dispose();
    trafficMesh.dispose();
    trafficGeo.dispose();
    trafficMat.dispose();
    root.clear();
    disposed = true;
  }

  function evidence() {
    const gullActive = !disposed && gullMesh.visible && gullMesh.count > 0;
    const lanternActive = !disposed && lanternMesh.visible && lanternMesh.count > 0;
    const trafficActive = !disposed && trafficMesh.visible && trafficMesh.count > 0;
    const drawCalls = (gullActive ? 1 : 0) + (lanternActive ? 1 : 0) + (trafficActive ? 1 : 0);
    const instanceCount = (gullActive ? gullMesh.count : 0)
      + (lanternActive ? lanternMesh.count : 0)
      + (trafficActive ? trafficMesh.count : 0);

    return {
      quality,
      attached: Boolean(attachedScene && !disposed),
      disposed,
      drawCalls,
      instanceCount,
      pointLights: 0,
      loopPeriodSec,
      allocatedBytes: computeAllocatedBytes(),
      lastTimeSec,
      groups: {
        gulls: {
          visible: gullActive,
          count: gullActive ? gullMesh.count : 0,
          activation: lastActivations.gulls,
        },
        lanterns: {
          visible: lanternActive,
          count: lanternActive ? lanternMesh.count : 0,
          activation: lastActivations.lanterns,
          emissiveIntensity: disposed ? 0 : lanternMat.emissiveIntensity,
        },
        traffic: {
          visible: trafficActive,
          count: trafficActive ? trafficMesh.count : 0,
          activation: lastActivations.traffic,
        },
      },
    };
  }

  return {
    root,
    meshes: Object.freeze({
      gulls: gullMesh,
      lanterns: lanternMesh,
      traffic: trafficMesh,
    }),
    attach,
    update,
    setQuality,
    dispose,
    evidence,
  };
}
