import * as THREE from 'three';

const clamp = (value, min, max) => (Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : 0);

const BLINK_PERIOD_SEC = 0.72;
const BLINK_DUTY = 0.5;
const STEER_SIGNAL_THRESHOLD_RAD = 0.06;
const MIN_SPRAY_SPEED_MPS = 2.0;

const VALID_ROAD_SURFACES = new Set([
  'alley',
  'street',
  'avenue',
  'road',
  'asphalt',
  'paved',
  'wet-road',
  'concrete',
]);

const INVALID_ROAD_SURFACES = new Set([
  'offroad',
  'grass',
  'dirt',
  'sand',
  'mud',
  'water',
  'indoor',
  'none',
]);

function normalizeTurnSignal(pose = {}) {
  const raw = pose.turnSignal ?? pose.signal ?? pose.indicator;
  if (raw !== undefined && raw !== null) {
    if (raw === 'left' || raw === -1) return { signal: 'left', source: 'explicit' };
    if (raw === 'right' || raw === 1) return { signal: 'right', source: 'explicit' };
    if (raw === 'hazard' || raw === 'both') return { signal: 'hazard', source: 'explicit' };
    return { signal: 'off', source: 'explicit' };
  }
  const steer = Number.isFinite(pose.steer) ? pose.steer : 0;
  if (steer >= STEER_SIGNAL_THRESHOLD_RAD) return { signal: 'left', source: 'steer-fallback' };
  if (steer <= -STEER_SIGNAL_THRESHOLD_RAD) return { signal: 'right', source: 'steer-fallback' };
  return { signal: 'off', source: 'unwired' };
}

function normalizeBraking(pose = {}) {
  const raw = pose.braking ?? pose.brake;
  if (raw === undefined || raw === null) {
    return { braking: false, intensity: 0, source: 'unwired' };
  }
  if (typeof raw === 'boolean') {
    return { braking: raw, intensity: raw ? 1 : 0, source: 'explicit' };
  }
  const intensity = clamp(Number(raw), 0, 1);
  return { braking: intensity > 0.05, intensity, source: 'explicit' };
}

function normalizeWetness(pose = {}) {
  if (pose.wetness !== undefined && pose.wetness !== null) {
    return { wetness: clamp(Number(pose.wetness), 0, 1), source: 'explicit' };
  }
  if (pose.rain !== undefined && pose.rain !== null) {
    return { wetness: pose.rain ? 1 : 0, source: 'explicit' };
  }
  if (typeof pose.weather === 'string') {
    const w = pose.weather.trim().toLowerCase();
    const wet = w === 'rain' || w === 'storm' || w === 'heavy-rain' ? 1 : 0;
    return { wetness: wet, source: 'explicit' };
  }
  return { wetness: 0, source: 'unwired' };
}

function normalizeRoadSurface(pose = {}) {
  if (typeof pose.onRoad === 'boolean') {
    return { valid: pose.onRoad, source: 'explicit' };
  }
  const raw = pose.roadSurface ?? pose.surface ?? pose.groundType;
  if (typeof raw === 'string' && raw.trim()) {
    const key = raw.trim().toLowerCase();
    if (VALID_ROAD_SURFACES.has(key)) return { valid: true, source: 'explicit' };
    if (INVALID_ROAD_SURFACES.has(key)) return { valid: false, source: 'explicit' };
    return { valid: false, source: 'explicit' };
  }
  return { valid: false, source: 'unwired' };
}

function findSharedBoxGeometry(root) {
  let found = null;
  root?.traverse(node => {
    if (!found && node.isMesh && node.geometry?.type === 'BoxGeometry') {
      found = node.geometry;
    }
  });
  return found;
}

function defaultBrakeBoxes({ chassis, dimensions: { width, height, length } }) {
  const twoWheel = chassis === 'human-light' || chassis === 'powered-two-wheel';
  const d = Math.min(0.022, length * 0.022);
  const z = length / 2 - d / 2 - 0.002;
  if (twoWheel) {
    const w = Math.min(0.14, width * 0.28);
    const h = Math.min(0.06, height * 0.06);
    const y = height * 0.56;
    return [[0, y, z, w, h, d]];
  }
  const w = Math.min(0.24, width * 0.14);
  const h = Math.min(0.09, height * 0.07);
  const y = height * 0.52;
  const x = width * 0.36;
  return [
    [-x, y, z, w, h, d],
    [x, y, z, w, h, d],
  ];
}

function resolveBrakeBoxes(spec, lampParts = []) {
  const { width, height, length } = spec.dimensions;
  const rearRed = lampParts.filter(([, , z, , , , hex]) => {
    if (z <= 0) return false;
    const r = (hex >> 16) & 0xff;
    const g = (hex >> 8) & 0xff;
    return r >= 0xa0 && g <= 0x80;
  });
  if (!rearRed.length) return defaultBrakeBoxes(spec);
  return rearRed.map(([x, y, z, w, h, d]) => {
    const depth = Math.max(0.012, d);
    const clampedZ = Math.min(length / 2 - depth / 2, z + 0.002);
    return [x, y, clampedZ, Math.max(0.03, w * 0.96), Math.max(0.025, h * 0.96), depth];
  });
}

function resolveTurnBoxes(spec) {
  const { width, height, length, trackWidth } = spec.dimensions;
  const isWide = trackWidth > 0;
  const w = isWide ? Math.min(0.09, width * 0.065) : Math.min(0.055, width * 0.12);
  const h = Math.min(0.06, height * 0.055);
  const d = Math.min(0.045, length * 0.025);
  const xOffset = isWide
    ? Math.min(width / 2 - w / 2 - 0.004, width * 0.43)
    : Math.min(width / 2 - w / 2 - 0.002, Math.max(0.08, width * 0.34));
  const yFront = isWide ? height * 0.49 : height * 0.62;
  const yRear = isWide ? height * 0.50 : height * 0.56;
  const zFront = -Math.min(length / 2 - d / 2 - 0.004, isWide ? length * 0.475 : length * 0.38);
  const zRear = Math.min(length / 2 - d / 2 - 0.004, isWide ? length * 0.475 : length * 0.42);
  return {
    left: [
      [-xOffset, yFront, zFront, w, h, d],
      [-xOffset, yRear, zRear, w, h, d],
    ],
    right: [
      [xOffset, yFront, zFront, w, h, d],
      [xOffset, yRear, zRear, w, h, d],
    ],
  };
}

function resolveSprayEmitters(spec) {
  const { wheelbase, trackWidth, length } = spec.dimensions;
  const zRear = Math.min(length / 2, wheelbase / 2 + 0.22);
  if (trackWidth > 0) {
    return [-trackWidth / 2, trackWidth / 2].map(x => ({ x, z: zRear }));
  }
  return [{ x: 0, z: zRear }];
}

/**
 * Creates visual driving-feedback effects (brake lights, turn signals, wet-road spray)
 * using the vehicle's shared BoxGeometry and opaque/emissive InstancedMeshes with 0 PointLights.
 */
export function createVehicleFeedbackFx({
  spec,
  bodyParent,
  groundParent,
  sharedGeometry,
  lampParts = [],
} = {}) {
  const geometry = sharedGeometry ?? findSharedBoxGeometry(bodyParent) ?? findSharedBoxGeometry(groundParent);
  if (!geometry) {
    throw new Error(`createVehicleFeedbackFx(${spec?.id ?? 'unknown'}): missing shared BoxGeometry`);
  }

  const brakeBoxes = resolveBrakeBoxes(spec, lampParts);
  const turnBoxes = resolveTurnBoxes(spec);
  const sprayEmitters = resolveSprayEmitters(spec);
  const sprayPerEmitter = 4;
  const sprayCount = sprayEmitters.length * sprayPerEmitter;

  // Emissive opaque materials: no transparent sorting, no PointLights.
  const brakeMaterial = new THREE.MeshStandardMaterial({
    color: 0x450606,
    emissive: 0xff261b,
    emissiveIntensity: 0,
    roughness: 0.3,
    metalness: 0.05,
  });

  const turnMaterial = new THREE.MeshStandardMaterial({
    color: 0x422400,
    emissive: 0xffa619,
    emissiveIntensity: 1.6,
    roughness: 0.32,
    metalness: 0.05,
  });

  const sprayMaterial = new THREE.MeshStandardMaterial({
    color: 0xd4e6ef,
    roughness: 0.92,
    metalness: 0.02,
  });

  const local = new THREE.Object3D();
  const color = new THREE.Color();

  const brakeMesh = new THREE.InstancedMesh(geometry, brakeMaterial, brakeBoxes.length);
  brakeMesh.name = 'fx-brake-lamps';
  brakeMesh.raycast = () => {};
  brakeMesh.visible = false;
  brakeBoxes.forEach(([x, y, z, w, h, d], idx) => {
    local.position.set(x, y, z);
    local.scale.set(w, h, d);
    local.rotation.set(0, 0, 0);
    local.updateMatrix();
    brakeMesh.setMatrixAt(idx, local.matrix);
    brakeMesh.setColorAt(idx, color.setHex(0xff3426));
  });
  brakeMesh.instanceMatrix.needsUpdate = true;
  if (brakeMesh.instanceColor) brakeMesh.instanceColor.needsUpdate = true;
  brakeMesh.computeBoundingSphere();

  const turnAll = [...turnBoxes.left, ...turnBoxes.right];
  const turnMesh = new THREE.InstancedMesh(geometry, turnMaterial, turnAll.length);
  turnMesh.name = 'fx-turn-signals';
  turnMesh.raycast = () => {};
  turnMesh.visible = false;
  turnAll.forEach(([x, y, z, w, h, d], idx) => {
    local.position.set(x, y, z);
    local.scale.set(w, h, d);
    local.rotation.set(0, 0, 0);
    local.updateMatrix();
    turnMesh.setMatrixAt(idx, local.matrix);
    turnMesh.setColorAt(idx, color.setHex(0xffa619));
  });
  turnMesh.instanceMatrix.needsUpdate = true;
  if (turnMesh.instanceColor) turnMesh.instanceColor.needsUpdate = true;
  turnMesh.computeBoundingSphere();

  const sprayMesh = new THREE.InstancedMesh(geometry, sprayMaterial, sprayCount);
  sprayMesh.name = 'fx-wet-spray';
  sprayMesh.raycast = () => {};
  sprayMesh.visible = false;
  for (let i = 0; i < sprayCount; i++) {
    local.position.set(0, 0.05, 0);
    local.scale.set(0.05, 0.05, 0.05);
    local.rotation.set(0, 0, 0);
    local.updateMatrix();
    sprayMesh.setMatrixAt(i, local.matrix);
    sprayMesh.setColorAt(i, color.setHex(0xd4e6ef));
  }
  sprayMesh.instanceMatrix.needsUpdate = true;
  if (sprayMesh.instanceColor) sprayMesh.instanceColor.needsUpdate = true;
  sprayMesh.computeBoundingSphere();

  bodyParent.add(brakeMesh, turnMesh);
  (groundParent ?? bodyParent).add(sprayMesh);

  let disposed = false;
  let blinkElapsed = 0;
  let sprayPhase = 0;
  let lastSignal = 'off';

  let state = {
    parked: false,
    braking: false,
    brakeIntensity: 0,
    turnSignal: 'off',
    blinkOn: false,
    blinkPhase: 0,
    wetness: 0,
    speed: 0,
    validRoadSurface: false,
    sprayActive: false,
    sprayIntensity: 0,
    wiring: {
      braking: 'unwired',
      turnSignal: 'unwired',
      wetness: 'unwired',
      roadSurface: 'unwired',
    },
    counts: {
      brakeInstances: brakeBoxes.length,
      turnInstances: turnAll.length,
      sprayInstances: sprayCount,
      pointLights: 0,
    },
  };

  function applyTurnMatrices(activeSignal, blinkOn) {
    const showLeft = blinkOn && (activeSignal === 'left' || activeSignal === 'hazard');
    const showRight = blinkOn && (activeSignal === 'right' || activeSignal === 'hazard');
    turnMesh.visible = showLeft || showRight;
    if (!turnMesh.visible) return;
    for (let i = 0; i < turnAll.length; i++) {
      const isLeft = i < turnBoxes.left.length;
      const active = isLeft ? showLeft : showRight;
      const [x, y, z, w, h, d] = turnAll[i];
      local.position.set(x, y, z);
      local.scale.set(active ? w : 0, active ? h : 0, active ? d : 0);
      local.rotation.set(0, 0, 0);
      local.updateMatrix();
      turnMesh.setMatrixAt(i, local.matrix);
    }
    turnMesh.instanceMatrix.needsUpdate = true;
  }

  function applySprayMatrices(intensity, phase) {
    sprayMesh.visible = intensity > 0;
    if (!sprayMesh.visible) return;
    let idx = 0;
    for (const emitter of sprayEmitters) {
      for (let p = 0; p < sprayPerEmitter; p++) {
        const life = (phase + p / sprayPerEmitter) % 1;
        const spreadX = ((p % 2 === 0 ? -1 : 1) * (0.03 + 0.05 * life));
        const backZ = emitter.z + 0.08 + life * (0.35 + 0.35 * intensity);
        const liftY = 0.04 + Math.sin(life * Math.PI) * (0.14 + 0.12 * intensity);
        const size = (0.045 + 0.04 * intensity) * (1 - life * 0.55);
        local.position.set(emitter.x + spreadX, liftY, backZ);
        local.scale.set(size, size, size * 1.35);
        local.rotation.set(0, 0, 0);
        local.updateMatrix();
        sprayMesh.setMatrixAt(idx++, local.matrix);
      }
    }
    sprayMesh.instanceMatrix.needsUpdate = true;
  }

  function update(pose = {}, { parked = false } = {}) {
    if (disposed) return state;

    const dt = clamp(Number(pose.dt ?? 0), 0, 0.1);
    const nightWeight = clamp(Number(pose.nightWeight ?? 0), 0, 1);
    const speed = Number.isFinite(pose.speed) ? Math.abs(pose.speed) : 0;

    const brakeInfo = normalizeBraking(pose);
    const turnInfo = normalizeTurnSignal(pose);
    const wetInfo = normalizeWetness(pose);
    const roadInfo = normalizeRoadSurface(pose);

    const activeBraking = !parked && brakeInfo.braking;
    const brakeIntensity = activeBraking ? brakeInfo.intensity : 0;
    brakeMesh.visible = activeBraking;
    brakeMaterial.emissiveIntensity = activeBraking
      ? 1.5 + brakeIntensity * 0.7 + nightWeight * 0.3
      : 0;

    const activeSignal = parked ? 'off' : turnInfo.signal;
    if (activeSignal === 'off') {
      blinkElapsed = 0;
      lastSignal = 'off';
    } else {
      if (activeSignal !== lastSignal) {
        blinkElapsed = 0;
        lastSignal = activeSignal;
      } else if (dt > 0) {
        blinkElapsed = (blinkElapsed + dt) % BLINK_PERIOD_SEC;
      }
    }
    const blinkPhase = activeSignal === 'off' ? 0 : blinkElapsed / BLINK_PERIOD_SEC;
    const blinkOn = activeSignal !== 'off' && blinkPhase < BLINK_DUTY;
    applyTurnMatrices(activeSignal, blinkOn);

    const sprayActive = !parked
      && wetInfo.wetness > 0.05
      && roadInfo.valid
      && speed >= MIN_SPRAY_SPEED_MPS;
    const sprayIntensity = sprayActive
      ? clamp((speed - MIN_SPRAY_SPEED_MPS) / 10, 0.25, 1) * wetInfo.wetness
      : 0;
    if (sprayActive && dt > 0) {
      sprayPhase = (sprayPhase + dt * (1.8 + speed * 0.22)) % 1;
    } else if (!sprayActive) {
      sprayPhase = 0;
    }
    applySprayMatrices(sprayIntensity, sprayPhase);

    state = {
      parked,
      braking: activeBraking,
      brakeIntensity,
      turnSignal: activeSignal,
      blinkOn,
      blinkPhase,
      wetness: wetInfo.wetness,
      speed,
      validRoadSurface: roadInfo.valid,
      sprayActive,
      sprayIntensity,
      wiring: {
        braking: brakeInfo.source,
        turnSignal: parked ? 'unwired' : turnInfo.source,
        wetness: wetInfo.source,
        roadSurface: roadInfo.source,
      },
      counts: {
        brakeInstances: brakeBoxes.length,
        turnInstances: turnAll.length,
        sprayInstances: sprayCount,
        pointLights: 0,
      },
    };
    return state;
  }

  function getState() {
    return state;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const mesh of [brakeMesh, turnMesh, sprayMesh]) {
      mesh.removeFromParent();
      mesh.dispose();
    }
    brakeMaterial.dispose();
    turnMaterial.dispose();
    sprayMaterial.dispose();
  }

  return {
    update,
    getState,
    dispose,
    meshes: { brakeMesh, turnMesh, sprayMesh },
  };
}
