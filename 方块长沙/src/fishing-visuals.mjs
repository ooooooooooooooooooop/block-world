import * as THREE from 'three';
import { FISH_TROPHY_PALETTE, resolveFishTrophyVisual } from './character.mjs';

const ROD_SEGMENTS = 8;
const LINE_SEGMENTS = 10;
const ROD_BASE_HALF = 0.024;
const ROD_TIP_HALF = 0.009;
const DEFAULT_WATER_DROP_M = 0.85;
const DEFAULT_MAX_ACTORS = 16;

export const FISHING_ACTIVE_PHASES = Object.freeze([
  'charging',
  'casting',
  'waiting',
  'biting',
  'fighting',
  'caught',
]);

const ACTIVE_PHASE_SET = new Set(FISHING_ACTIVE_PHASES);

export const FISHING_ROD_STYLES = Object.freeze({
  'bamboo-rod': Object.freeze({
    color: 0xa87a44,
    lengthM: 2.15,
    action: 'soft',
    actionLabel: '软调大弯弓',
    bendDropFactor: 0.68,
    controlDropRatio: 0.42,
    controlForwardRatio: 0.48,
    tipPullFactor: 0.22,
    tremorScale: 1.18,
  }),
  'fiberglass-rod': Object.freeze({
    color: 0x3e7d82,
    lengthM: 2.35,
    action: 'medium',
    actionLabel: '弹性中调',
    bendDropFactor: 0.56,
    controlDropRatio: 0.26,
    controlForwardRatio: 0.54,
    tipPullFactor: 0.14,
    tremorScale: 1.0,
  }),
  'carbon-rod': Object.freeze({
    color: 0x2d343b,
    lengthM: 2.55,
    action: 'fast',
    actionLabel: '敏锐先调',
    bendDropFactor: 0.46,
    controlDropRatio: 0.10,
    controlForwardRatio: 0.64,
    tipPullFactor: 0.08,
    tremorScale: 0.84,
  }),
});

export const FISHING_LINE_TONES = Object.freeze({
  normal: Object.freeze({ color: 0xeae8cf, opacity: 0.85 }),
  biting: Object.freeze({ color: 0xf7d98c, opacity: 0.90 }),
  tight: Object.freeze({ color: 0xf39c4b, opacity: 0.94 }),
  surge: Object.freeze({ color: 0xff4f38, opacity: 0.98 }),
});

const EXTRA_FISH_PALETTE = Object.freeze({
  'yellow-catfish': 0xe2b63f,
  'black-carp': 0x2e3a44,
});

const EXTRA_FISH_ALIASES = Object.freeze({
  'golden-yellow-catfish': 'yellow-catfish',
  'ink-black-carp': 'black-carp',
});

const ROD_STYLE_ALIASES = Object.freeze({
  'basic-rod': 'bamboo-rod',
  'starter-rod': 'bamboo-rod',
  'elastic-rod': 'fiberglass-rod',
  'river-rod': 'fiberglass-rod',
  'pro-rod': 'fiberglass-rod',
  'master-rod': 'carbon-rod',
  'xiangjiang-rod': 'carbon-rod',
});

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function resolveRodStyleKey(rodSku) {
  if (typeof rodSku !== 'string' || !rodSku) return 'bamboo-rod';
  if (Object.hasOwn(FISHING_ROD_STYLES, rodSku)) return rodSku;
  if (Object.hasOwn(ROD_STYLE_ALIASES, rodSku)) return ROD_STYLE_ALIASES[rodSku];
  return 'bamboo-rod';
}

function buildRodIndexBuffer(segments) {
  const indices = [];
  for (let i = 0; i < segments; i += 1) {
    const a = i * 4;
    const b = (i + 1) * 4;
    for (let s = 0; s < 4; s += 1) {
      const sNext = (s + 1) % 4;
      indices.push(a + s, b + s, b + sNext, a + s, b + sNext, a + sNext);
    }
  }
  return new Uint16Array(indices);
}

function createSharedFishGeometry() {
  // Single blocky fish silhouette (body + tail-stem + tail-fin) merged into one shared BufferGeometry.
  const parts = [
    [0.36, 0.16, 0.11, 0, 0, 0],
    [0.10, 0.10, 0.08, 0.19, 0, 0],
    [0.07, 0.20, 0.05, 0.26, 0, 0],
  ];
  const positions = [];
  const normals = [];
  const indices = [];
  let vertexOffset = 0;
  for (const [w, h, d, ox, oy, oz] of parts) {
    const box = new THREE.BoxGeometry(w, h, d);
    const pos = box.attributes.position;
    const norm = box.attributes.normal;
    const idx = box.index;
    for (let i = 0; i < pos.count; i += 1) {
      positions.push(pos.getX(i) + ox, pos.getY(i) + oy, pos.getZ(i) + oz);
      normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
    }
    for (let i = 0; i < idx.count; i += 1) {
      indices.push(idx.getX(i) + vertexOffset);
    }
    vertexOffset += pos.count;
    box.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setIndex(indices);
  return merged;
}

function normalizeUpdateInput(actorIdOrState, stateOrDt, maybeDt) {
  if (typeof actorIdOrState === 'string') {
    return {
      actorId: actorIdOrState || 'local',
      state: stateOrDt ?? null,
      dt: Number.isFinite(Number(maybeDt)) ? Math.max(0, Number(maybeDt)) : 0,
    };
  }
  const state = actorIdOrState && typeof actorIdOrState === 'object' ? actorIdOrState : null;
  const actorId = typeof state?.actorId === 'string' && state.actorId
    ? state.actorId
    : (typeof state?.id === 'string' && state.id ? state.id : 'local');
  const dt = Number.isFinite(Number(stateOrDt)) ? Math.max(0, Number(stateOrDt)) : 0;
  return { actorId, state, dt };
}

function normalizeFishingPayload(state) {
  if (!state || typeof state !== 'object') return null;
  const remote = state.fishing && typeof state.fishing === 'object' ? state.fishing : null;
  const phase = remote?.phase ?? state.phase ?? 'idle';
  if (!ACTIVE_PHASE_SET.has(phase)) return null;

  const originSrc = state.origin ?? state.position;
  if (!originSrc || !Number.isFinite(Number(originSrc.x)) || !Number.isFinite(Number(originSrc.y)) || !Number.isFinite(Number(originSrc.z))) {
    return null;
  }

  let faceX = 0;
  let faceZ = -1;
  if (state.facing && Number.isFinite(Number(state.facing.x)) && Number.isFinite(Number(state.facing.z))) {
    const len = Math.hypot(Number(state.facing.x), Number(state.facing.z));
    if (len > 1e-5) {
      faceX = Number(state.facing.x) / len;
      faceZ = Number(state.facing.z) / len;
    }
  } else if (Number.isFinite(Number(state.yaw))) {
    // Matches character.mjs / multiplayer-peers.mjs: yaw = 0 faces -Z.
    const yaw = Number(state.yaw);
    faceX = -Math.sin(yaw);
    faceZ = -Math.cos(yaw);
  }

  const rod = state.rod && typeof state.rod === 'object' ? state.rod : null;
  const catchData = state.catch && typeof state.catch === 'object' ? state.catch : null;
  const rodSku = remote?.rodSku ?? state.rodSku ?? rod?.rodSku ?? 'bamboo-rod';
  const castProgress = clamp01(remote?.castProgress ?? rod?.castProgress ?? state.castProgress ?? (phase === 'casting' ? 0.5 : 1));
  const charge = clamp01(rod?.charge ?? state.charge ?? (phase === 'charging' ? 0.5 : 0));
  const tension = clamp01(remote?.tension ?? rod?.tension ?? state.tension ?? (phase === 'fighting' ? 0.5 : 0));
  const bend = clamp01(remote?.bend ?? rod?.bend ?? state.bend ?? (phase === 'fighting' ? Math.max(0.25, tension) : phase === 'biting' ? 0.22 : 0));
  const telegraph = remote?.telegraph ?? state.telegraph ?? state.hudCue?.telegraph ?? null;
  const tensionZone = state.hudCue?.tensionZone ?? state.tensionZone ?? null;
  const fishId = remote?.fishId ?? catchData?.id ?? catchData?.heldVisual ?? state.fishId ?? null;
  const weightG = remote?.weightG ?? catchData?.weightG ?? state.weightG ?? null;
  const lengthCm = catchData?.lengthCm ?? state.lengthCm ?? null;
  const water = state.water && Number.isFinite(Number(state.water.x)) && Number.isFinite(Number(state.water.y)) && Number.isFinite(Number(state.water.z))
    ? { x: Number(state.water.x), y: Number(state.water.y), z: Number(state.water.z) }
    : null;
  const waterY = Number.isFinite(Number(state.waterY)) ? Number(state.waterY) : (water ? water.y : Number(originSrc.y) - DEFAULT_WATER_DROP_M);

  return {
    phase,
    originX: Number(originSrc.x),
    originY: Number(originSrc.y),
    originZ: Number(originSrc.z),
    faceX,
    faceZ,
    water,
    waterY,
    rodSku,
    castProgress,
    charge,
    tension,
    bend,
    telegraph,
    tensionZone,
    bobber: rod?.bobber ?? null,
    fishId,
    weightG,
    lengthCm,
    showHeldFish: Boolean(state.showHeldFish),
    handAnchor: state.handAnchor ?? null,
  };
}

export function createFishingVisuals(parentOrOptions = {}, maybeOptions = {}) {
  const isObject3D = Boolean(parentOrOptions && typeof parentOrOptions === 'object' && typeof parentOrOptions.add === 'function');
  const options = isObject3D ? (maybeOptions ?? {}) : (parentOrOptions ?? {});
  const parent = isObject3D ? parentOrOptions : (options.parent ?? null);
  const maxActors = Math.max(1, Math.trunc(Number(options.maxActors) || DEFAULT_MAX_ACTORS));
  const onRipple = typeof options.onRipple === 'function' ? options.onRipple : null;

  const root = new THREE.Group();
  root.name = 'fishing-visuals';
  root.visible = false;
  if (parent?.add) parent.add(root);

  // Shared geometries & materials (zero PointLight, zero per-frame Mesh allocation).
  const sharedRodIndex = buildRodIndexBuffer(ROD_SEGMENTS);
  const sharedBobberGeometry = new THREE.BoxGeometry(0.15, 0.20, 0.15);
  const sharedFishGeometry = createSharedFishGeometry();

  const rodMaterials = new Map();
  for (const [sku, style] of Object.entries(FISHING_ROD_STYLES)) {
    const mat = new THREE.MeshLambertMaterial({ color: style.color });
    mat.userData.worldShared = true;
    rodMaterials.set(sku, mat);
  }
  const lineMaterials = new Map();
  for (const [toneKey, tone] of Object.entries(FISHING_LINE_TONES)) {
    const mat = new THREE.LineBasicMaterial({ color: tone.color, transparent: true, opacity: tone.opacity });
    mat.userData.worldShared = true;
    lineMaterials.set(toneKey, mat);
  }
  const lineMaterial = lineMaterials.get('normal');
  const bobberMaterial = new THREE.MeshLambertMaterial({ color: 0xff5a3d });
  bobberMaterial.userData.worldShared = true;

  const fishMaterials = new Map();
  const defaultFishMat = new THREE.MeshLambertMaterial({ color: 0x8eb8b2 });
  defaultFishMat.userData.worldShared = true;
  fishMaterials.set('default', defaultFishMat);
  for (const [speciesId, palette] of Object.entries(FISH_TROPHY_PALETTE)) {
    const mat = new THREE.MeshLambertMaterial({ color: palette.body });
    mat.userData.worldShared = true;
    fishMaterials.set(speciesId, mat);
  }
  for (const [speciesId, bodyHex] of Object.entries(EXTRA_FISH_PALETTE)) {
    if (fishMaterials.has(speciesId)) continue;
    const mat = new THREE.MeshLambertMaterial({ color: bodyHex });
    mat.userData.worldShared = true;
    fishMaterials.set(speciesId, mat);
  }

  const rigs = new Map();
  let disposed = false;

  // Scratch vectors reused across all actors & frames (zero GC pressure).
  const grip = new THREE.Vector3();
  const control = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const spine = Array.from({ length: ROD_SEGMENTS + 1 }, () => new THREE.Vector3());
  const tangent = new THREE.Vector3();
  const sideVec = new THREE.Vector3();
  const upVec = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const fallbackSide = new THREE.Vector3(1, 0, 0);

  function createRig(actorId) {
    const group = new THREE.Group();
    group.name = `fishing-rig-${actorId}`;
    group.visible = false;

    const rodPositions = new Float32Array((ROD_SEGMENTS + 1) * 4 * 3);
    const rodGeometry = new THREE.BufferGeometry();
    const rodAttr = new THREE.BufferAttribute(rodPositions, 3);
    rodAttr.setUsage(THREE.DynamicDrawUsage);
    rodGeometry.setAttribute('position', rodAttr);
    rodGeometry.setIndex(new THREE.BufferAttribute(sharedRodIndex, 1));

    const rodMesh = new THREE.Mesh(rodGeometry, rodMaterials.get('bamboo-rod'));
    rodMesh.name = 'fishing-rod';
    rodMesh.frustumCulled = false;
    rodMesh.visible = false;

    const linePositions = new Float32Array((LINE_SEGMENTS + 1) * 3);
    const lineGeometry = new THREE.BufferGeometry();
    const lineAttr = new THREE.BufferAttribute(linePositions, 3);
    lineAttr.setUsage(THREE.DynamicDrawUsage);
    lineGeometry.setAttribute('position', lineAttr);

    const line = new THREE.Line(lineGeometry, lineMaterial);
    line.name = 'fishing-line';
    line.frustumCulled = false;
    line.visible = false;

    const bobber = new THREE.Mesh(sharedBobberGeometry, bobberMaterial);
    bobber.name = 'fishing-bobber';
    bobber.visible = false;

    const leapFish = new THREE.Mesh(sharedFishGeometry, defaultFishMat);
    leapFish.name = 'fishing-leap-fish';
    leapFish.visible = false;

    const heldFish = new THREE.Mesh(sharedFishGeometry, defaultFishMat);
    heldFish.name = 'fishing-held-fish';
    heldFish.visible = false;

    group.add(rodMesh, line, bobber, leapFish, heldFish);
    root.add(group);

    return {
      actorId,
      group,
      rodMesh,
      rodGeometry,
      rodAttr,
      line,
      lineGeometry,
      lineAttr,
      bobber,
      leapFish,
      heldFish,
      elapsed: 0,
      lastPhase: 'idle',
      rippleCooldown: 0,
      rodStyleKey: 'bamboo-rod',
      lineTone: 'normal',
      lineJitterAmp: 0,
      rodMid: new THREE.Vector3(),
      rodTip: new THREE.Vector3(),
      bobberPos: new THREE.Vector3(),
    };
  }

  function hideRig(rig) {
    rig.group.visible = false;
    rig.rodMesh.visible = false;
    rig.line.visible = false;
    rig.bobber.visible = false;
    rig.leapFish.visible = false;
    rig.heldFish.visible = false;
    rig.lastPhase = 'idle';
  }

  function syncRootVisibility() {
    let anyVisible = false;
    for (const rig of rigs.values()) {
      if (rig.group.visible) {
        anyVisible = true;
        break;
      }
    }
    root.visible = anyVisible;
  }

  function writeRodMesh(rig, gripPos, controlPos, tipPos) {
    for (let i = 0; i <= ROD_SEGMENTS; i += 1) {
      const t = i / ROD_SEGMENTS;
      const omt = 1 - t;
      spine[i].set(
        omt * omt * gripPos.x + 2 * omt * t * controlPos.x + t * t * tipPos.x,
        omt * omt * gripPos.y + 2 * omt * t * controlPos.y + t * t * tipPos.y,
        omt * omt * gripPos.z + 2 * omt * t * controlPos.z + t * t * tipPos.z,
      );
    }
    const arr = rig.rodAttr.array;
    for (let i = 0; i <= ROD_SEGMENTS; i += 1) {
      const prev = spine[Math.max(0, i - 1)];
      const next = spine[Math.min(ROD_SEGMENTS, i + 1)];
      tangent.subVectors(next, prev);
      if (tangent.lengthSq() < 1e-8) tangent.set(0, 1, 0);
      else tangent.normalize();
      sideVec.crossVectors(tangent, worldUp);
      if (sideVec.lengthSq() < 1e-6) sideVec.crossVectors(tangent, fallbackSide);
      sideVec.normalize();
      upVec.crossVectors(sideVec, tangent).normalize();

      const t = i / ROD_SEGMENTS;
      const half = ROD_BASE_HALF + (ROD_TIP_HALF - ROD_BASE_HALF) * t;
      const p = spine[i];
      const base = i * 12;
      // 4 corners around spine[i]
      arr[base] = p.x - sideVec.x * half - upVec.x * half;
      arr[base + 1] = p.y - sideVec.y * half - upVec.y * half;
      arr[base + 2] = p.z - sideVec.z * half - upVec.z * half;

      arr[base + 3] = p.x + sideVec.x * half - upVec.x * half;
      arr[base + 4] = p.y + sideVec.y * half - upVec.y * half;
      arr[base + 5] = p.z + sideVec.z * half - upVec.z * half;

      arr[base + 6] = p.x + sideVec.x * half + upVec.x * half;
      arr[base + 7] = p.y + sideVec.y * half + upVec.y * half;
      arr[base + 8] = p.z + sideVec.z * half + upVec.z * half;

      arr[base + 9] = p.x - sideVec.x * half + upVec.x * half;
      arr[base + 10] = p.y - sideVec.y * half + upVec.y * half;
      arr[base + 11] = p.z - sideVec.z * half + upVec.z * half;
    }
    rig.rodAttr.needsUpdate = true;
    rig.rodGeometry.computeVertexNormals();
    rig.rodMid.copy(spine[Math.floor(ROD_SEGMENTS / 2)]);
    rig.rodTip.copy(spine[ROD_SEGMENTS]);
  }

  function resolveLineTone(phase, tension, telegraph, tensionZone) {
    if (telegraph === 'surge-incoming' || (phase === 'fighting' && tension >= 0.82)) return 'surge';
    if (phase === 'fighting' && (tensionZone === 'tight' || tension > 0.68)) return 'tight';
    if (phase === 'biting') return 'biting';
    return 'normal';
  }

  function writeLinePoints(rig, start, end, sag, castArc, jitterAmp = 0, jitterPhase = 0, rightX = 1, rightZ = 0) {
    const attr = rig.lineAttr;
    for (let i = 0; i <= LINE_SEGMENTS; i += 1) {
      const t = i / LINE_SEGMENTS;
      const parabola = 4 * t * (1 - t);
      const vib = jitterAmp > 0 ? Math.sin(t * Math.PI * 3 + jitterPhase) * jitterAmp * parabola : 0;
      const x = start.x + (end.x - start.x) * t + rightX * vib;
      const y = start.y + (end.y - start.y) * t - sag * parabola + castArc * parabola + vib * 0.45;
      const z = start.z + (end.z - start.z) * t + rightZ * vib;
      attr.setXYZ(i, x, y, z);
    }
    attr.needsUpdate = true;
  }

  function update(actorIdOrState, stateOrDt, maybeDt) {
    if (disposed) return false;
    const { actorId, state, dt } = normalizeUpdateInput(actorIdOrState, stateOrDt, maybeDt);
    const payload = normalizeFishingPayload(state);
    if (!payload) {
      const existing = rigs.get(actorId);
      if (existing) hideRig(existing);
      syncRootVisibility();
      return false;
    }

    let rig = rigs.get(actorId);
    if (!rig) {
      if (rigs.size >= maxActors) {
        // Reclaim a hidden rig slot if available so departed/hidden actor IDs never saturate the pool.
        for (const [oldId, candidate] of rigs) {
          if (!candidate.group.visible) {
            rigs.delete(oldId);
            candidate.actorId = actorId;
            candidate.group.name = `fishing-rig-${actorId}`;
            candidate.elapsed = 0;
            candidate.rippleCooldown = 0;
            candidate.lastPhase = 'idle';
            rigs.set(actorId, candidate);
            rig = candidate;
            break;
          }
        }
        if (!rig) return false;
      } else {
        rig = createRig(actorId);
        rigs.set(actorId, rig);
      }
    }

    rig.elapsed += dt;
    rig.rippleCooldown = Math.max(0, rig.rippleCooldown - dt);

    const {
      phase,
      originX,
      originY,
      originZ,
      faceX,
      faceZ,
      water,
      waterY,
      rodSku,
      castProgress,
      charge,
      tension,
      bend,
      telegraph,
      tensionZone,
      bobber: bobberData,
      fishId,
      weightG,
      lengthCm,
      showHeldFish,
      handAnchor,
    } = payload;

    const styleKey = resolveRodStyleKey(rodSku);
    const style = FISHING_ROD_STYLES[styleKey];
    const rodMat = rodMaterials.get(styleKey);
    if (rig.rodMesh.material !== rodMat) rig.rodMesh.material = rodMat;
    rig.rodStyleKey = styleKey;

    // Right-hand basis from facing vector (right = (-faceZ, faceX))
    const rightX = -faceZ;
    const rightZ = faceX;

    grip.set(
      originX + rightX * 0.24 + faceX * 0.28,
      originY + 1.06,
      originZ + rightZ * 0.24 + faceZ * 0.28,
    );

    const swing = phase === 'casting' ? Math.sin(castProgress * Math.PI) : 0;
    const chargeBack = phase === 'charging' ? charge : 0;
    const surgeWarning = telegraph === 'surge-incoming';
    const fightTremor = phase === 'fighting'
      ? Math.sin(rig.elapsed * (surgeWarning ? 42 : 28)) * (0.03 + tension * 0.05 + (surgeWarning ? 0.028 : 0)) * style.tremorScale
      : (phase === 'biting' ? Math.sin(rig.elapsed * 32) * 0.018 * style.tremorScale : 0);

    const rodLength = style.lengthM;
    const forwardReach = phase === 'caught'
      ? rodLength * 0.35
      : rodLength * (0.86 - 0.52 * swing - 0.38 * chargeBack);
    const tipLift = phase === 'caught'
      ? rodLength * 0.62
      : rodLength * (0.42 + 0.45 * swing + 0.34 * chargeBack);
    const effectiveBend = clamp01(bend + (surgeWarning ? 0.08 : 0));
    const bendDrop = effectiveBend * rodLength * style.bendDropFactor;
    const bendPullForward = effectiveBend * rodLength * style.tipPullFactor;

    tip.set(
      grip.x + faceX * (forwardReach + bendPullForward) + rightX * fightTremor,
      grip.y + tipLift - bendDrop,
      grip.z + faceZ * (forwardReach + bendPullForward) + rightZ * fightTremor,
    );
    control.set(
      grip.x + faceX * (forwardReach * style.controlForwardRatio + bendPullForward * 0.35),
      grip.y + tipLift * 0.62 - bendDrop * style.controlDropRatio,
      grip.z + faceZ * (forwardReach * style.controlForwardRatio + bendPullForward * 0.35),
    );

    writeRodMesh(rig, grip, control, tip);
    rig.rodMesh.visible = true;

    // Water target point: use explicit water if provided, otherwise synthesize near-shore point along facing.
    const synthDist = 4.2 + 1.8 * castProgress;
    const targetWaterX = water ? water.x : originX + faceX * synthDist;
    const targetWaterY = water ? water.y : waterY;
    const targetWaterZ = water ? water.z : originZ + faceZ * synthDist;

    let lateral = 0;
    let heightOffset = 0;
    let submerged = false;
    if (bobberData) {
      lateral = Number(bobberData.lateralOffsetM) || 0;
      heightOffset = Number(bobberData.heightOffsetM) || 0;
      submerged = Boolean(bobberData.submerged);
    } else if (phase === 'waiting') {
      lateral = Math.sin(rig.elapsed * 1.6) * 0.045;
      heightOffset = Math.sin(rig.elapsed * 2.8) * 0.025;
    } else if (phase === 'biting') {
      lateral = Math.sin(rig.elapsed * 18) * 0.065;
      heightOffset = -0.10 + Math.sin(rig.elapsed * 22) * 0.035;
      submerged = true;
    } else if (phase === 'fighting') {
      lateral = Math.sin(rig.elapsed * 11) * (0.14 + tension * 0.22);
      heightOffset = -0.13 - tension * 0.06 + Math.sin(rig.elapsed * 17) * 0.03;
      submerged = true;
    }

    const bx = targetWaterX + rightX * lateral;
    const by = targetWaterY + heightOffset + 0.06;
    const bz = targetWaterZ + rightZ * lateral;
    rig.bobberPos.set(bx, by, bz);

    const showBobber = phase === 'waiting' || phase === 'biting' || phase === 'fighting';
    rig.bobber.visible = showBobber;
    if (showBobber) {
      rig.bobber.position.copy(rig.bobberPos);
      rig.bobber.rotation.set(
        submerged ? Math.sin(rig.elapsed * 20) * 0.28 : 0,
        0,
        submerged ? Math.cos(rig.elapsed * 18) * 0.24 : 0,
      );
    }

    // Fishing line
    const showLine = phase !== 'caught';
    rig.line.visible = showLine;
    const lineTone = resolveLineTone(phase, tension, telegraph, tensionZone);
    rig.lineTone = lineTone;
    const nextLineMat = lineMaterials.get(lineTone) ?? lineMaterial;
    if (rig.line.material !== nextLineMat) rig.line.material = nextLineMat;
    rig.lineJitterAmp = 0;
    if (showLine) {
      if (phase === 'charging') {
        const lureEnd = upVec.set(rig.rodTip.x, rig.rodTip.y - 0.55, rig.rodTip.z);
        writeLinePoints(rig, rig.rodTip, lureEnd, 0.04, 0);
      } else if (phase === 'casting') {
        const lureEnd = upVec.set(
          THREE.MathUtils.lerp(rig.rodTip.x, bx, castProgress),
          THREE.MathUtils.lerp(rig.rodTip.y, by, castProgress),
          THREE.MathUtils.lerp(rig.rodTip.z, bz, castProgress),
        );
        writeLinePoints(rig, rig.rodTip, lureEnd, 0, swing * 0.75);
      } else {
        const sag = (1 - tension) * (surgeWarning ? 0.18 : 0.34);
        const jitterAmp = phase === 'biting'
          ? 0.014
          : (phase === 'fighting' ? (0.008 + tension * 0.022 + (surgeWarning ? 0.018 : 0)) : 0);
        const jitterFreq = surgeWarning ? 48 : phase === 'fighting' ? 34 : 26;
        rig.lineJitterAmp = jitterAmp;
        writeLinePoints(rig, rig.rodTip, rig.bobberPos, sag, 0, jitterAmp, rig.elapsed * jitterFreq, rightX, rightZ);
      }
    }

    // Fish material & weight scaling (shared with character.mjs 8-species palette + V2 species accents)
    const fishInfo = resolveFishTrophyVisual(fishId || 'fish-trophy', { fishId, weightG, lengthCm });
    const extraFishKey = typeof fishId === 'string'
      ? (Object.hasOwn(EXTRA_FISH_PALETTE, fishId) ? fishId : (EXTRA_FISH_ALIASES[fishId] ?? null))
      : null;
    const fishMat = (extraFishKey ? fishMaterials.get(extraFishKey) : null)
      ?? fishMaterials.get(fishInfo?.speciesId ?? 'default')
      ?? defaultFishMat;
    const fishScale = (fishInfo?.weightScale ?? 1) * 0.72;

    // Fish leap during fighting or landing arc during caught
    const leapCycle = (rig.elapsed * 0.95) % 1;
    const fightingLeap = phase === 'fighting' && (bend > 0.25 || tension > 0.25) && leapCycle < 0.45;
    const caughtLeap = phase === 'caught' && !showHeldFish;
    if (fightingLeap) {
      const u = leapCycle / 0.45;
      const arc = Math.sin(u * Math.PI);
      rig.leapFish.material = fishMat;
      rig.leapFish.scale.setScalar(fishScale);
      rig.leapFish.position.set(
        bx + rightX * ((u - 0.5) * 0.48),
        targetWaterY + 0.04 + arc * (0.45 + tension * 0.35),
        bz + rightZ * ((u - 0.5) * 0.48),
      );
      rig.leapFish.rotation.set(0, Math.atan2(faceX, faceZ), (0.5 - u) * 1.1);
      rig.leapFish.visible = true;
    } else if (caughtLeap) {
      const u = Math.min(1, rig.elapsed * 1.4);
      const arc = Math.sin(u * Math.PI);
      rig.leapFish.material = fishMat;
      rig.leapFish.scale.setScalar(fishScale);
      rig.leapFish.position.set(
        THREE.MathUtils.lerp(targetWaterX, grip.x, u),
        THREE.MathUtils.lerp(targetWaterY + 0.1, grip.y + 0.32, u) + arc * 0.55,
        THREE.MathUtils.lerp(targetWaterZ, grip.z, u),
      );
      rig.leapFish.rotation.set(0, Math.atan2(faceX, faceZ), 0.25);
      rig.leapFish.visible = true;
    } else {
      rig.leapFish.visible = false;
    }

    // Optional standalone held trophy fish
    if (showHeldFish && phase === 'caught') {
      rig.heldFish.material = fishMat;
      rig.heldFish.scale.setScalar(fishScale);
      if (handAnchor && Number.isFinite(Number(handAnchor.x))) {
        rig.heldFish.position.set(Number(handAnchor.x), Number(handAnchor.y), Number(handAnchor.z));
      } else {
        rig.heldFish.position.set(
          originX + rightX * 0.28 + faceX * 0.32,
          originY + 1.38,
          originZ + rightZ * 0.28 + faceZ * 0.32,
        );
      }
      rig.heldFish.rotation.set(0, Math.atan2(faceX, faceZ) + Math.PI / 2, 0);
      rig.heldFish.visible = true;
    } else {
      rig.heldFish.visible = false;
    }

    // Optional local water ripple notifications on phase edges / active struggle
    if (onRipple) {
      const phaseChanged = rig.lastPhase !== phase;
      if (phaseChanged && phase === 'waiting') {
        onRipple({ x: bx, y: targetWaterY, z: bz, maxRadius: 1.35, duration: 0.85, strength: 0.85 });
        rig.rippleCooldown = 0.4;
      } else if (phaseChanged && phase === 'biting') {
        onRipple({ x: bx, y: targetWaterY, z: bz, maxRadius: 1.55, duration: 0.75, strength: 1 });
        rig.rippleCooldown = 0.35;
      } else if (phase === 'fighting' && rig.rippleCooldown <= 0) {
        onRipple({ x: bx, y: targetWaterY, z: bz, maxRadius: 1.65 + tension * 0.35, duration: 0.7, strength: 0.9 });
        rig.rippleCooldown = 0.45;
      }
    }

    rig.lastPhase = phase;
    rig.group.visible = true;
    root.visible = true;
    return true;
  }

  function updateAll(entries = [], dt = 0) {
    if (disposed) return;
    const validEntries = [];
    const activeById = new Map();
    for (const entry of entries ?? []) {
      if (!entry) continue;
      const id = typeof entry.actorId === 'string' && entry.actorId
        ? entry.actorId
        : (typeof entry.id === 'string' && entry.id ? entry.id : null);
      if (!id) continue;
      validEntries.push({ id, entry });
      activeById.set(id, Boolean(normalizeFishingPayload(entry)));
    }
    for (const [id, rig] of rigs) {
      if (!activeById.get(id)) hideRig(rig);
    }
    for (const { id, entry } of validEntries) {
      update(id, entry, dt);
    }
    syncRootVisibility();
  }

  function hide(actorId) {
    if (disposed) return;
    if (typeof actorId === 'string') {
      const rig = rigs.get(actorId);
      if (rig) hideRig(rig);
      syncRootVisibility();
      return;
    }
    for (const rig of rigs.values()) hideRig(rig);
    root.visible = false;
  }

  function countVisibleDraws() {
    if (disposed || !root.visible) return 0;
    let draws = 0;
    for (const rig of rigs.values()) {
      if (!rig.group.visible) continue;
      if (rig.rodMesh.visible) draws += 1;
      if (rig.line.visible) draws += 1;
      if (rig.bobber.visible) draws += 1;
      if (rig.leapFish.visible) draws += 1;
      if (rig.heldFish.visible) draws += 1;
    }
    return draws;
  }

  function countPointLights() {
    let lights = 0;
    root.traverse((node) => {
      if (node.isPointLight) lights += 1;
    });
    return lights;
  }

  function getState() {
    let visibleActors = 0;
    for (const rig of rigs.values()) {
      if (rig.group.visible) visibleActors += 1;
    }
    return {
      activeActors: rigs.size,
      visibleActors,
      drawCalls: countVisibleDraws(),
      pointLights: countPointLights(),
      disposed,
      sharedGeometries: disposed ? 0 : 2,
      sharedMaterials: disposed ? 0 : rodMaterials.size + fishMaterials.size + lineMaterials.size + 1,
      meshCount: rigs.size * 5,
    };
  }

  function getRigSnapshot(actorId = 'local') {
    const rig = rigs.get(actorId);
    if (!rig || !rig.group.visible) return null;
    return {
      actorId: rig.actorId,
      rodStyleKey: rig.rodStyleKey,
      rodAction: FISHING_ROD_STYLES[rig.rodStyleKey]?.action ?? 'soft',
      lineTone: rig.lineTone,
      lineColorHex: rig.line.material?.color?.getHex?.() ?? null,
      lineJitterAmp: rig.lineJitterAmp,
      rodMid: { x: rig.rodMid.x, y: rig.rodMid.y, z: rig.rodMid.z },
      rodTip: { x: rig.rodTip.x, y: rig.rodTip.y, z: rig.rodTip.z },
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const rig of rigs.values()) {
      hideRig(rig);
      rig.rodGeometry.dispose();
      rig.lineGeometry.dispose();
      rig.group.removeFromParent();
    }
    rigs.clear();
    root.visible = false;
    root.removeFromParent();
    sharedBobberGeometry.dispose();
    sharedFishGeometry.dispose();
    for (const mat of rodMaterials.values()) mat.dispose();
    rodMaterials.clear();
    for (const mat of fishMaterials.values()) mat.dispose();
    fishMaterials.clear();
    for (const mat of lineMaterials.values()) mat.dispose();
    lineMaterials.clear();
    bobberMaterial.dispose();
  }

  return {
    root,
    update,
    updateAll,
    hide,
    dispose,
    getState,
    getRigSnapshot,
    evidence: getState,
  };
}
