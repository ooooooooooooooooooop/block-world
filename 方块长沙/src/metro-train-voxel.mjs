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
 * Build a chamfered/wedge cab nose BufferGeometry in [-0.5, 0.5]^3 local space (+Z is forward).
 * Forms a rounded front face and forward-leaning sloped windshield profile.
 */
function createMetroCabNoseGeometry() {
  // [z, halfWidth, chamferX, yBottom, yMid, yTop]
  const stations = [
    [-0.50, 0.50, 0.44, -0.50,  0.08, 0.50],
    [ 0.05, 0.48, 0.39, -0.50,  0.06, 0.46],
    [ 0.34, 0.44, 0.32, -0.46,  0.02, 0.34],
    [ 0.50, 0.36, 0.24, -0.42, -0.04, 0.14],
  ];
  const ringOf = ([z, hw, cx, yb, ym, yt]) => [
    [-cx, yb, z],
    [-hw, yb + 0.12, z],
    [-hw, ym, z],
    [-cx, yt, z],
    [ cx, yt, z],
    [ hw, ym, z],
    [ hw, yb + 0.12, z],
    [ cx, yb, z],
  ];
  const rings = stations.map(ringOf);
  const pos = [];
  const tri = (a, b, c) => pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };

  for (let s = 0; s < rings.length - 1; s++) {
    const r0 = rings[s], r1 = rings[s + 1];
    for (let k = 0; k < 8; k++) {
      const kn = (k + 1) % 8;
      quad(r0[k], r1[k], r1[kn], r0[kn]);
    }
  }
  // Back cap (-Z) and front cap (+Z)
  const back = rings[0];
  for (let k = 1; k < 7; k++) tri(back[0], back[k], back[k + 1]);
  const front = rings[rings.length - 1];
  for (let k = 1; k < 7; k++) tri(front[0], front[k + 1], front[k]);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.computeVertexNormals();
  return geom;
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

  const solid = [];
  const glow = [];
  const doors = [];
  const noses = [];

  const addSolid = (role, x, y, z, sx, sy, sz, color, rx = 0) =>
    solid.push({ role, x, y, z, sx, sy, sz, color, rx });
  const addGlow = (role, x, y, z, sx, sy, sz, color, rx = 0) =>
    glow.push({ role, x, y, z, sx, sy, sz, color, rx });
  const addNose = (role, x, y, z, sx, sy, sz, color, ry = 0) =>
    noses.push({ role, x, y, z, sx, sy, sz, color, ry });

  // Underframe & side skirts
  addSolid('underframe', 0, 0.56, 0, W * 0.86, 0.36, L - 0.3, BOGIE_STEEL);
  for (const side of [-1, 1]) {
    addSolid('side-skirt', side * (W * 0.46), 0.58, 0, 0.12, 0.32, L - 0.5, DARK_TRIM);
  }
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

  // Streamlined cab nose (car 0 front +Z, car 5 rear -Z)
  if (isHead || isTail) {
    const dir = isHead ? 1 : -1;
    const ry = isHead ? 0 : Math.PI;
    // Wedge/chamfered cab nose shell & sloped windshield in noseParts (+1 DC)
    addNose('cab-nose-wedge', 0, 2.02, dir * (L / 2 + 0.45), W * 0.96, 2.48, 1.02, SHELL_WHITE, ry);
    addNose('cab-windshield-sloped', 0, 2.48, dir * (L / 2 + 0.48), W * 0.78, 0.92, 0.62, CAB_GLASS, ry);
    // Front/rear skirt apron, coupler & livery stripe
    addSolid('cab-skirt', 0, 0.58, dir * (L / 2 + 0.48), W * 0.92, 0.42, 0.76, DARK_TRIM);
    addSolid('cab-coupler-bar', 0, 0.50, dir * (L / 2 + 0.96), 0.22, 0.16, 0.36, BOGIE_STEEL);
    addSolid('cab-coupler-head', 0, 0.50, dir * (L / 2 + 1.12), 0.34, 0.22, 0.16, DARK_TRIM);
    addSolid('cab-livery', 0, 1.72, dir * (L / 2 + 0.92), W * 0.86, 0.22, 0.08, lineColour);
    // LED destination screen + line accent
    addGlow('cab-led-screen', 0, 2.98, dir * (L / 2 + 0.62), W * 0.48, 0.18, 0.06, LED_AMBER);
    if (isHead) {
      // 2 headlight clusters (main outer beam + inner DRL)
      for (const lx of [-0.90, 0.90]) {
        addGlow('headlight-main', lx, 1.16, dir * (L / 2 + 0.95), 0.30, 0.15, 0.06, HEADLIGHT_GLOW);
        addGlow('headlight-drl', lx * 0.62, 1.14, dir * (L / 2 + 0.95), 0.22, 0.09, 0.06, HEADLIGHT_GLOW);
      }
    } else {
      for (const lx of [-0.90, 0.90]) {
        addGlow('taillight', lx, 1.16, dir * (L / 2 + 0.95), 0.32, 0.15, 0.06, TAILLIGHT_GLOW);
      }
    }
  }

  // Inter-car gangway bellows at rear of cars 0..4
  if (!isTail) {
    addSolid('gangway', 0, 1.94, -(L / 2 + METRO_CAR_GAP_M / 2), W * 0.58, 2.18, METRO_CAR_GAP_M + 0.06, GANGWAY_RUBBER);
  }

  return { solid, glow, doors, noses };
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

  // Shared single BoxGeometry template instanced across all 6 cars + 1 wedge nose geometry
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const noseGeometry = createMetroCabNoseGeometry();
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
  let totalNoses = 0;
  for (let i = 0; i < METRO_CAR_COUNT; i++) {
    const bp = buildCarBlueprint(i, METRO_CAR_COUNT, lineColour);
    blueprints.push(bp);
    totalSolid += bp.solid.length + bp.doors.length;
    totalGlow += bp.glow.length;
    totalNoses += bp.noses.length;
  }

  const parts = new THREE.InstancedMesh(geometry, bodyMaterial, totalSolid);
  parts.name = 'metro-train-body';
  parts.castShadow = true;
  parts.receiveShadow = true;
  parts.frustumCulled = false;

  const glowParts = new THREE.InstancedMesh(geometry, glowMaterial, totalGlow);
  glowParts.name = 'metro-train-glow';
  glowParts.frustumCulled = false;

  const noseParts = new THREE.InstancedMesh(noseGeometry, bodyMaterial, totalNoses);
  noseParts.name = 'metro-train-nose';
  noseParts.castShadow = true;
  noseParts.receiveShadow = true;
  noseParts.frustumCulled = false;

  root.add(parts, glowParts, noseParts);

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const doorInstances = [];

  const carOffsetZ = (carIndex) => {
    const centerIndex = (METRO_CAR_COUNT - 1) / 2;
    return (centerIndex - carIndex) * (METRO_CAR_LENGTH_M + METRO_CAR_GAP_M);
  };

  let solidIdx = 0;
  let glowIdx = 0;
  let noseIdx = 0;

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

    for (const n of bp.noses) {
      dummy.position.set(n.x, n.y, cz + n.z);
      dummy.scale.set(n.sx, n.sy, n.sz);
      dummy.rotation.set(0, n.ry || 0, 0);
      dummy.updateMatrix();
      noseParts.setMatrixAt(noseIdx, dummy.matrix);
      noseParts.setColorAt(noseIdx, color.setHex(n.color));
      noseIdx++;
    }
  }

  parts.instanceMatrix.needsUpdate = true;
  if (parts.instanceColor) parts.instanceColor.needsUpdate = true;
  glowParts.instanceMatrix.needsUpdate = true;
  if (glowParts.instanceColor) glowParts.instanceColor.needsUpdate = true;
  noseParts.instanceMatrix.needsUpdate = true;
  if (noseParts.instanceColor) noseParts.instanceColor.needsUpdate = true;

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
    root.remove(parts, glowParts, noseParts);
    parts.dispose();
    glowParts.dispose();
    noseParts.dispose();
    geometry.dispose();
    noseGeometry.dispose();
    bodyMaterial.dispose();
    glowMaterial.dispose();
    doorInstances.length = 0;
  }

  return {
    root,
    parts,
    glowParts,
    noseParts,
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
