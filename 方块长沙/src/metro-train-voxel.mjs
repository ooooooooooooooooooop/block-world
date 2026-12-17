import * as THREE from 'three';

export const METRO_CAR_COUNT = 6;
export const METRO_CAR_LENGTH_M = 19.2;
export const METRO_CAR_WIDTH_M = 2.8;
export const METRO_CAR_HEIGHT_M = 3.6;
export const METRO_CAR_GAP_M = 0.6;
export const METRO_TOTAL_LENGTH_M =
  METRO_CAR_COUNT * METRO_CAR_LENGTH_M + (METRO_CAR_COUNT - 1) * METRO_CAR_GAP_M;

export const METRO_LINE_COLOURS = Object.freeze({
  'line-1': 0xE60012,
  'line-2': 0x00AFEC,
  'line-3': 0xABCD03,
  'line-4': 0x920783,
  'line-5': 0xFFE200,
  'line-6': 0x005BAC,
  '1': 0xE60012,
  '2': 0x00AFEC,
  '3': 0xABCD03,
  '4': 0x920783,
  '5': 0xFFE200,
  '6': 0x005BAC,
});

const SHELL_WHITE = 0xE8ECEF;
const ROOF_GREY = 0xCFD6DC;
const DARK_TRIM = 0x242A30;
const BOGIE_STEEL = 0x3A434B;
const WHEEL_STEEL = 0x67747E;
const HVAC_SILVER = 0xBCC5CC;
const GANGWAY_RUBBER = 0x1D2227;
const CAB_GLASS = 0x253847;
const WINDOW_GLOW = 0xFFECC2;
const HEADLIGHT_GLOW = 0xFFF7DC;
const TAILLIGHT_GLOW = 0xFF3344;
const LED_AMBER = 0xFFB84D;

export function resolveMetroLineColour(lineId, overrideColour) {
  if (typeof overrideColour === 'number' && Number.isFinite(overrideColour)) {
    return overrideColour >>> 0;
  }
  if (typeof overrideColour === 'string' && /^#[0-9a-fA-F]{6}$/.test(overrideColour)) {
    return Number.parseInt(overrideColour.slice(1), 16);
  }
  if (typeof lineId === 'string' && Object.hasOwn(METRO_LINE_COLOURS, lineId)) {
    return METRO_LINE_COLOURS[lineId];
  }
  return METRO_LINE_COLOURS['line-1'];
}

/**
 * Build a single-car voxel template (shared geometry blueprint across all 6 cars & 6 lines).
 * Car local +Z is forward toward car 0 nose.
 */
function buildCarBlueprint(carIndex, carCount, lineColour) {
  const isHead = carIndex === 0;
  const isTail = carIndex === carCount - 1;
  const isPantographCar = carIndex === 1 || carIndex === 4;
  const W = METRO_CAR_WIDTH_M;
  const L = METRO_CAR_LENGTH_M;
  const H = METRO_CAR_HEIGHT_M;

  const solid = [];
  const glow = [];
  const doors = [];

  const addSolid = (role, x, y, z, sx, sy, sz, color, rx = 0) =>
    solid.push({ role, x, y, z, sx, sy, sz, color, rx });
  const addGlow = (role, x, y, z, sx, sy, sz, color, rx = 0) =>
    glow.push({ role, x, y, z, sx, sy, sz, color, rx });

  // Underframe & skirt
  addSolid('underframe', 0, 0.56, 0, W * 0.86, 0.36, L - 0.3, BOGIE_STEEL);
  addSolid('floor-deck', 0, 0.82, 0, W * 0.96, 0.16, L - 0.1, DARK_TRIM);

  // Two bogies with 2 axles each
  for (const bz of [-L * 0.31, L * 0.31]) {
    addSolid('bogie-frame', 0, 0.36, bz, W * 0.68, 0.24, 2.3, BOGIE_STEEL);
    for (const az of [-0.75, 0.75]) {
      addSolid('axle', 0, 0.32, bz + az, W * 0.74, 0.10, 0.10, BOGIE_STEEL);
      for (const side of [-1, 1]) {
        addSolid('wheel', side * 0.74, 0.34, bz + az, 0.14, 0.64, 0.64, WHEEL_STEEL);
      }
    }
  }

  // Lower & upper body shell
  addSolid('lower-body', 0, 1.36, 0, W, 0.92, L - 0.08, SHELL_WHITE);
  addSolid('line-waist-stripe', 0, 1.72, 0, W + 0.03, 0.22, L - 0.10, lineColour);
  addSolid('window-band-bg', 0, 2.42, 0, W * 0.97, 1.12, L - 0.12, DARK_TRIM);
  addSolid('line-cantrail-stripe', 0, 3.04, 0, W + 0.02, 0.14, L - 0.12, lineColour);
  addSolid('roof-crown', 0, 3.24, 0, W * 0.92, 0.26, L - 0.16, ROOF_GREY);

  // Roof HVAC pods (2 per car)
  for (const hz of [-L * 0.24, L * 0.24]) {
    addSolid('hvac-pod', 0, 3.46, hz, W * 0.54, 0.22, 2.4, HVAC_SILVER);
  }

  // Pantograph on motor cars (cars 2 & 5, 0-based 1 & 4)
  if (isPantographCar) {
    addSolid('panto-base', 0, 3.42, 0, 0.9, 0.10, 1.1, DARK_TRIM);
    addSolid('panto-arm-low', 0, 3.62, -0.18, 0.12, 0.38, 0.12, WHEEL_STEEL, 0.45);
    addSolid('panto-arm-hi', 0, 3.84, 0.08, 0.12, 0.38, 0.12, WHEEL_STEEL, -0.55);
    addSolid('panto-head', 0, 3.98, 0.18, 1.25, 0.06, 0.14, DARK_TRIM);
  }

  // 4 door bays per side + 3 intermediate window bays + 2 end window bays
  const doorPositionsZ = [-5.85, -1.95, 1.95, 5.85];
  for (const side of [-1, 1]) {
    const xDoor = side * (W / 2 + 0.005);
    const xWin = side * (W / 2 - 0.005);
    for (const dz of doorPositionsZ) {
      addSolid('door-header', xDoor, 2.94, dz, 0.04, 0.10, 1.38, DARK_TRIM);
      // Left and right sliding door leaves (animated by setDoorOpen)
      for (const leaf of [-1, 1]) {
        const leafZ = dz + leaf * 0.33;
        doors.push({
          x: xDoor,
          y: 1.96,
          z: leafZ,
          sx: 0.035,
          sy: 1.90,
          sz: 0.62,
          color: SHELL_WHITE,
          slideDir: leaf,
        });
      }
      addGlow('door-window', xWin + side * 0.02, 2.38, dz, 0.02, 0.72, 0.86, WINDOW_GLOW);
    }

    const windowPositionsZ = [-7.8, -3.9, 0, 3.9, 7.8];
    for (const wz of windowPositionsZ) {
      addGlow('side-window', xWin, 2.42, wz, 0.03, 0.84, 1.95, WINDOW_GLOW);
      addSolid('window-mullion', xWin + side * 0.012, 2.42, wz, 0.02, 0.88, 0.07, DARK_TRIM);
    }
  }

  // Cab nose (car 0 front +Z, car 5 rear -Z)
  if (isHead || isTail) {
    const dir = isHead ? 1 : -1;
    const zNose = dir * (L / 2 + 0.14);
    addSolid('cab-nose', 0, 1.48, zNose, W * 0.94, 1.18, 0.42, SHELL_WHITE);
    addSolid('cab-bumper', 0, 0.78, dir * (L / 2 + 0.24), W * 0.92, 0.34, 0.24, DARK_TRIM);
    addSolid('cab-livery', 0, 1.72, dir * (L / 2 + 0.35), W * 0.96, 0.22, 0.05, lineColour);
    addSolid('cab-windshield', 0, 2.52, dir * (L / 2 + 0.08), W * 0.82, 0.98, 0.22, CAB_GLASS, dir * -0.14);
    addGlow('cab-led-strip', 0, 3.04, dir * (L / 2 + 0.16), W * 0.52, 0.16, 0.06, LED_AMBER);
    for (const lx of [-0.95, 0.95]) {
      addGlow(
        isHead ? 'headlight' : 'taillight',
        lx,
        1.14,
        dir * (L / 2 + 0.35),
        0.34,
        0.16,
        0.05,
        isHead ? HEADLIGHT_GLOW : TAILLIGHT_GLOW,
      );
    }
  }

  // Inter-car gangway bellows at rear of cars 0..4
  if (!isTail) {
    addSolid('gangway', 0, 1.94, -(L / 2 + METRO_CAR_GAP_M / 2), W * 0.58, 2.18, METRO_CAR_GAP_M + 0.06, GANGWAY_RUBBER);
  }

  return { solid, glow, doors };
}

export function createMetroTrainVoxel(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const lineId = typeof opts.lineId === 'string' && opts.lineId ? opts.lineId : 'line-1';
  const lineColour = resolveMetroLineColour(lineId, opts.colour);
  let nightWeight = Number.isFinite(opts.nightWeight)
    ? Math.max(0, Math.min(1, opts.nightWeight))
    : 0.5;
  let doorOpen = 0;
  let disposed = false;

  const root = new THREE.Group();
  root.name = `metro-train-${lineId}`;
  root.rotation.order = 'YXZ';

  // Shared single BoxGeometry template instanced across all 6 cars
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const bodyMaterial = new THREE.MeshStandardMaterial({
    roughness: 0.48,
    metalness: 0.18,
  });
  const glowMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
  });

  const blueprints = [];
  let totalSolid = 0;
  let totalGlow = 0;
  for (let i = 0; i < METRO_CAR_COUNT; i++) {
    const bp = buildCarBlueprint(i, METRO_CAR_COUNT, lineColour);
    blueprints.push(bp);
    totalSolid += bp.solid.length + bp.doors.length;
    totalGlow += bp.glow.length;
  }

  const parts = new THREE.InstancedMesh(geometry, bodyMaterial, totalSolid);
  parts.name = 'metro-train-body';
  parts.castShadow = true;
  parts.receiveShadow = true;
  parts.frustumCulled = false;

  const glowParts = new THREE.InstancedMesh(geometry, glowMaterial, totalGlow);
  glowParts.name = 'metro-train-glow';
  glowParts.frustumCulled = false;

  root.add(parts, glowParts);

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const doorInstances = [];

  const carOffsetZ = (carIndex) => {
    const centerIndex = (METRO_CAR_COUNT - 1) / 2;
    return (centerIndex - carIndex) * (METRO_CAR_LENGTH_M + METRO_CAR_GAP_M);
  };

  let solidIdx = 0;
  let glowIdx = 0;

  for (let c = 0; c < METRO_CAR_COUNT; c++) {
    const cz = carOffsetZ(c);
    const bp = blueprints[c];

    for (const p of bp.solid) {
      dummy.position.set(p.x, p.y, cz + p.z);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.rotation.set(p.rx || 0, 0, 0);
      dummy.updateMatrix();
      parts.setMatrixAt(solidIdx, dummy.matrix);
      parts.setColorAt(solidIdx, color.setHex(p.color));
      solidIdx++;
    }

    for (const d of bp.doors) {
      dummy.position.set(d.x, d.y, cz + d.z);
      dummy.scale.set(d.sx, d.sy, d.sz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      parts.setMatrixAt(solidIdx, dummy.matrix);
      parts.setColorAt(solidIdx, color.setHex(d.color));
      doorInstances.push({ index: solidIdx, baseZ: cz + d.z, ...d });
      solidIdx++;
    }

    for (const g of bp.glow) {
      dummy.position.set(g.x, g.y, cz + g.z);
      dummy.scale.set(g.sx, g.sy, g.sz);
      dummy.rotation.set(g.rx || 0, 0, 0);
      dummy.updateMatrix();
      glowParts.setMatrixAt(glowIdx, dummy.matrix);
      glowParts.setColorAt(glowIdx, color.setHex(g.color));
      glowIdx++;
    }
  }

  parts.instanceMatrix.needsUpdate = true;
  if (parts.instanceColor) parts.instanceColor.needsUpdate = true;
  glowParts.instanceMatrix.needsUpdate = true;
  if (glowParts.instanceColor) glowParts.instanceColor.needsUpdate = true;

  function applyNightWeight() {
    const brightness = 0.45 + 0.55 * nightWeight;
    glowMaterial.color.setScalar(brightness);
  }
  applyNightWeight();

  function setNightWeight(weight) {
    if (disposed || !Number.isFinite(weight)) return;
    nightWeight = Math.max(0, Math.min(1, weight));
    applyNightWeight();
  }

  function setDoorOpen(fraction) {
    if (disposed || !Number.isFinite(fraction)) return;
    const clamped = Math.max(0, Math.min(1, fraction));
    if (clamped === doorOpen) return;
    doorOpen = clamped;
    const slideMeters = 0.56 * doorOpen;
    for (const d of doorInstances) {
      dummy.position.set(d.x, d.y, d.baseZ + d.slideDir * slideMeters);
      dummy.scale.set(d.sx, d.sy, d.sz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      parts.setMatrixAt(d.index, dummy.matrix);
    }
    parts.instanceMatrix.needsUpdate = true;
  }

  function setPose(pose) {
    if (disposed || !pose || typeof pose !== 'object') return;
    const { x, y, z, yaw } = pose;
    if (Number.isFinite(x)) root.position.x = x;
    if (Number.isFinite(y)) root.position.y = y;
    if (Number.isFinite(z)) root.position.z = z;
    if (Number.isFinite(yaw)) root.rotation.y = yaw;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    root.removeFromParent();
    root.remove(parts, glowParts);
    parts.dispose();
    glowParts.dispose();
    geometry.dispose();
    bodyMaterial.dispose();
    glowMaterial.dispose();
    doorInstances.length = 0;
  }

  return {
    root,
    parts,
    glowParts,
    carCount: METRO_CAR_COUNT,
    lineId,
    lineColour,
    setPose,
    setDoorOpen,
    setNightWeight,
    isDisposed: () => disposed,
    dispose,
  };
}
