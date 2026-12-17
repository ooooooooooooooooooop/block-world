import * as THREE from 'three';

/**
 * Voxel EMU (high-speed Fuxing-inspired / intercity / conventional) train builder.
 * Generic liveries only (no trademarks/logos), stepped aerodynamic voxel nose,
 * emissive cabin windows & head/tail lamps, 0 PointLight, 0 rAF, idempotent dispose().
 */

export const RAIL_TRAIN_SPECS = Object.freeze({
  'high-speed': Object.freeze({
    service: 'high-speed',
    livery: 'generic-silver-crimson',
    carLengthMeters: 25.0,
    carWidthMeters: 3.36,
    carHeightMeters: 3.85,
    noseLengthMeters: 6.4,
    gangwayGapMeters: 0.55,
    defaultCarCount: 4,
    bodyColor: 0xeaecef,
    stripeColor: 0xb8242c,
    roofColor: 0xc9cfd6,
    skirtColor: 0x3b424c,
    windowFrameColor: 0x1d232b,
    windowEmissive: 0xffd48f,
    doorColor: 0xd8dde3,
    noseSteps: 9,
  }),
  intercity: Object.freeze({
    service: 'intercity',
    livery: 'generic-white-riverblue',
    carLengthMeters: 24.0,
    carWidthMeters: 3.3,
    carHeightMeters: 3.78,
    noseLengthMeters: 5.2,
    gangwayGapMeters: 0.5,
    defaultCarCount: 4,
    bodyColor: 0xf3f5f8,
    stripeColor: 0x1c6ea4,
    roofColor: 0xd2d8df,
    skirtColor: 0x3a434f,
    windowFrameColor: 0x1a2532,
    windowEmissive: 0xffe0a3,
    doorColor: 0xdce4ec,
    noseSteps: 7,
  }),
  conventional: Object.freeze({
    service: 'conventional',
    livery: 'generic-olive-ochre',
    carLengthMeters: 23.6,
    carWidthMeters: 3.1,
    carHeightMeters: 4.1,
    noseLengthMeters: 2.6,
    gangwayGapMeters: 0.65,
    defaultCarCount: 4,
    bodyColor: 0x265c3b,
    stripeColor: 0xd8a82e,
    roofColor: 0x454c54,
    skirtColor: 0x2a2e33,
    windowFrameColor: 0x1d2428,
    windowEmissive: 0xffcf7d,
    doorColor: 0x214f33,
    noseSteps: 4,
  }),
});

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampInt(value, min, max, fallback) {
  if (!isFiniteNum(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function createVoxelCollector() {
  const buckets = new Map();
  function add(materialKey, x, y, z, sx, sy, sz, rotX = 0, rotY = 0, rotZ = 0) {
    if (!buckets.has(materialKey)) buckets.set(materialKey, []);
    buckets.get(materialKey).push({ x, y, z, sx, sy, sz, rotX, rotY, rotZ });
  }
  return { buckets, add };
}

function buildSteppedNose(add, spec, carCenterZ, zSign) {
  // Progressive stepped voxel aerodynamic nose cone along +zSign
  const steps = spec.noseSteps;
  const noseLen = spec.noseLengthMeters;
  const baseHalfLen = (spec.carLengthMeters - noseLen) / 2;
  const startZ = carCenterZ + zSign * baseHalfLen;
  const sliceLen = noseLen / steps;
  const baseY = 0.72;
  const bodyH = spec.carHeightMeters - baseY;

  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps; // 0 = cab join, 1 = nose tip
    const easeW = Math.pow(1 - t * 0.78, 0.72);
    const easeH = Math.pow(1 - t * 0.82, 0.85);
    const w = Math.max(0.82, spec.carWidthMeters * easeW);
    const h = Math.max(0.62, bodyH * easeH);
    const cz = startZ + zSign * ((i + 0.5) * sliceLen);

    // Main aerodynamic stepped fuselage slice
    add('body', 0, baseY + h * 0.5, cz, w, h, sliceLen + 0.04);

    // Tapered aerodynamic waist stripe along nose sides
    const stripeH = Math.max(0.18, 0.32 * (1 - t * 0.35));
    const stripeY = baseY + Math.min(h * 0.42, 0.78 - t * 0.25);
    add('stripe', 0, stripeY, cz, w + 0.04, stripeH, sliceLen + 0.05);

    // Recessed sloped cab windshield voxels on upper mid-nose
    if (i >= 1 && i <= Math.max(2, Math.floor(steps * 0.55))) {
      const winW = w * 0.86;
      const winH = Math.max(0.28, h * 0.28);
      const winY = baseY + h - winH * 0.65;
      add('windowFrame', 0, winY, cz, winW + 0.05, winH, sliceLen * 0.92);
      add('windowGlow', 0, winY, cz + zSign * 0.02, winW * 0.92, winH * 0.68, sliceLen * 0.84);
    }

    // Underbody cowcatcher / skirt fairing
    add('skirt', 0, baseY * 0.56, cz, w * 0.94, baseY * 0.52, sliceLen + 0.02);
  }

  // Front/rear head & tail lamp strips (emissive only, 0 PointLight)
  const lampZ = startZ + zSign * (noseLen * 0.78);
  const lampKey = zSign > 0 ? 'headlight' : 'taillight';
  for (const side of [-1, 1]) {
    add(lampKey, side * (spec.carWidthMeters * 0.24), baseY + 0.48, lampZ, 0.34, 0.16, 0.28);
  }
  // Coupler hatch at tip
  add('skirt', 0, baseY + 0.22, startZ + zSign * (noseLen + 0.08), 0.72, 0.34, 0.22);
}

function buildCarBody(add, spec, carCenterZ, isLead, isTail, hasPantograph) {
  const noseCut = (isLead || isTail) ? spec.noseLengthMeters : 0;
  const bodyLen = spec.carLengthMeters - noseCut;
  const bodyOffsetZ = isLead ? -noseCut * 0.5 : (isTail ? noseCut * 0.5 : 0);
  const cz = carCenterZ + bodyOffsetZ;
  const baseY = 0.72;
  const bodyH = spec.carHeightMeters - baseY;
  const w = spec.carWidthMeters;

  // Lower skirt & chassis frame
  add('skirt', 0, baseY * 0.58, cz, w * 0.94, baseY * 0.56, bodyLen - 0.1);
  // Main passenger shell
  add('body', 0, baseY + bodyH * 0.5, cz, w, bodyH, bodyLen);
  // Roof fairing & HVAC shroud
  add('roof', 0, spec.carHeightMeters + 0.09, cz, w * 0.82, 0.18, bodyLen * 0.94);
  add('roof', 0, spec.carHeightMeters + 0.26, cz, w * 0.56, 0.18, bodyLen * 0.42);
  // Continuous waist stripe on both sides
  add('stripe', 0, baseY + 0.78, cz, w + 0.05, 0.34, bodyLen + 0.02);
  // Continuous charcoal window ribbon
  add('windowFrame', 0, baseY + 1.62, cz, w + 0.04, 0.82, bodyLen - 0.6);

  // Individual emissive passenger cabin windows along both sides
  const windowSpacing = 1.65;
  const usableLen = Math.max(2, bodyLen - 2.6);
  const windowCount = Math.max(2, Math.floor(usableLen / windowSpacing));
  const startWinZ = cz - ((windowCount - 1) * windowSpacing) * 0.5;
  for (let i = 0; i < windowCount; i++) {
    const wz = startWinZ + i * windowSpacing;
    // Skip door positions near car ends
    if (i === 0 || i === windowCount - 1) {
      for (const side of [-1, 1]) {
        add('door', side * (w * 0.5 + 0.025), baseY + 1.18, wz, 0.04, 2.02, 1.05);
      }
      continue;
    }
    for (const side of [-1, 1]) {
      add('windowGlow', side * (w * 0.5 + 0.03), baseY + 1.62, wz, 0.03, 0.62, 1.16);
    }
  }

  // Two bogies with twin wheelsets per car
  const bogieSpan = Math.max(4, bodyLen * 0.34);
  for (const bSign of [-1, 1]) {
    const bz = cz + bSign * bogieSpan;
    add('bogie', 0, 0.42, bz, 2.25, 0.34, 2.55);
    for (const aSign of [-1, 1]) {
      const az = bz + aSign * 0.92;
      add('bogie', 0, 0.36, az, 1.82, 0.16, 0.16);
      for (const wSide of [-1, 1]) {
        add('wheel', wSide * 0.76, 0.42, az, 0.14, 0.84, 0.84);
      }
    }
  }

  // Roof single-arm pantograph assembly
  if (hasPantograph) {
    const pz = cz;
    const py = spec.carHeightMeters + 0.32;
    add('bogie', 0, py + 0.08, pz, 1.4, 0.14, 1.6);
    add('pantograph', 0, py + 0.58, pz - 0.35, 0.12, 1.05, 0.12, 0.48, 0, 0);
    add('pantograph', 0, py + 1.15, pz + 0.18, 0.1, 1.15, 0.1, -0.52, 0, 0);
    add('pantograph', 0, py + 1.62, pz - 0.15, 1.65, 0.08, 0.24);
  }

  // Stepped aerodynamic nose for lead/tail cars
  if (isLead) buildSteppedNose(add, spec, carCenterZ, 1);
  if (isTail) buildSteppedNose(add, spec, carCenterZ, -1);
}

export function createVoxelRailTrain(options = {}) {
  const opts = isRecord(options) ? options : {};
  const serviceKey = typeof opts.service === 'string' && Object.hasOwn(RAIL_TRAIN_SPECS, opts.service)
    ? opts.service
    : 'high-speed';
  const spec = RAIL_TRAIN_SPECS[serviceKey];
  const carCount = clampInt(opts.carCount, 2, 16, spec.defaultCarCount);
  const scale = isFiniteNum(opts.scale) && opts.scale > 0.05 && opts.scale <= 10 ? opts.scale : 1;
  const initialCabinLight = isFiniteNum(opts.cabinLightIntensity)
    ? Math.max(0, Math.min(2.5, opts.cabinLightIntensity))
    : 0.65;

  const root = new THREE.Group();
  root.name = `rail-train-${serviceKey}-${carCount}car`;

  const materials = {
    body: new THREE.MeshStandardMaterial({ color: spec.bodyColor, roughness: 0.36, metalness: 0.22 }),
    stripe: new THREE.MeshStandardMaterial({ color: spec.stripeColor, roughness: 0.32, metalness: 0.18 }),
    roof: new THREE.MeshStandardMaterial({ color: spec.roofColor, roughness: 0.52, metalness: 0.25 }),
    skirt: new THREE.MeshStandardMaterial({ color: spec.skirtColor, roughness: 0.68, metalness: 0.3 }),
    door: new THREE.MeshStandardMaterial({ color: spec.doorColor, roughness: 0.4, metalness: 0.2 }),
    windowFrame: new THREE.MeshStandardMaterial({ color: spec.windowFrameColor, roughness: 0.22, metalness: 0.1 }),
    windowGlow: new THREE.MeshStandardMaterial({
      color: 0x3b4d5e,
      emissive: new THREE.Color(spec.windowEmissive),
      emissiveIntensity: initialCabinLight,
      roughness: 0.18,
      metalness: 0.12,
    }),
    headlight: new THREE.MeshStandardMaterial({
      color: 0xfff8e0,
      emissive: new THREE.Color(0xfff1c2),
      emissiveIntensity: 1.4,
      roughness: 0.15,
    }),
    taillight: new THREE.MeshStandardMaterial({
      color: 0xcc2020,
      emissive: new THREE.Color(0xff3030),
      emissiveIntensity: 1.2,
      roughness: 0.2,
    }),
    bogie: new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.78, metalness: 0.45 }),
    wheel: new THREE.MeshStandardMaterial({ color: 0x4b535c, roughness: 0.42, metalness: 0.7 }),
    pantograph: new THREE.MeshStandardMaterial({ color: 0x9aa4ae, roughness: 0.35, metalness: 0.72 }),
    gangway: new THREE.MeshStandardMaterial({ color: 0x252a30, roughness: 0.85, metalness: 0.1 }),
  };

  const collector = createVoxelCollector();
  const pitch = spec.carLengthMeters + spec.gangwayGapMeters;
  const totalLengthMeters = carCount * spec.carLengthMeters + (carCount - 1) * spec.gangwayGapMeters;
  const halfTotal = totalLengthMeters * 0.5;

  for (let i = 0; i < carCount; i++) {
    const carCenterZ = halfTotal - spec.carLengthMeters * 0.5 - i * pitch;
    const isLead = i === 0;
    const isTail = i === carCount - 1;
    const hasPantograph = i === 1 || (carCount >= 6 && i === carCount - 2);
    buildCarBody(collector.add, spec, carCenterZ, isLead, isTail, hasPantograph);

    // Articulated gangway bellows between cars
    if (i < carCount - 1) {
      const gapZ = carCenterZ - spec.carLengthMeters * 0.5 - spec.gangwayGapMeters * 0.5;
      collector.add(
        'gangway',
        0,
        0.72 + (spec.carHeightMeters - 0.72) * 0.5,
        gapZ,
        spec.carWidthMeters * 0.84,
        (spec.carHeightMeters - 0.72) * 0.88,
        spec.gangwayGapMeters + 0.12,
      );
    }
  }

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const dummy = new THREE.Object3D();
  const meshes = [];
  let totalInstances = 0;

  for (const [matKey, items] of collector.buckets.entries()) {
    if (items.length === 0) continue;
    const im = new THREE.InstancedMesh(unitBox, materials[matKey], items.length);
    im.name = `rail-train-part-${matKey}`;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(it.rotX, it.rotY, it.rotZ);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = true;
    im.receiveShadow = true;
    root.add(im);
    meshes.push(im);
    totalInstances += items.length;
  }

  if (scale !== 1) {
    root.scale.setScalar(scale);
  }

  let disposed = false;

  function setCabinLights(intensity) {
    if (disposed || !isFiniteNum(intensity)) return false;
    materials.windowGlow.emissiveIntensity = Math.max(0, Math.min(2.5, intensity));
    return true;
  }

  function setPose(pose) {
    if (disposed || !isRecord(pose)) return false;
    if (!isFiniteNum(pose.x) || !isFiniteNum(pose.y) || !isFiniteNum(pose.z)) return false;
    root.position.set(pose.x, pose.y, pose.z);
    if (isFiniteNum(pose.yaw)) root.rotation.y = pose.yaw;
    if (isFiniteNum(pose.pitch)) root.rotation.x = pose.pitch;
    return true;
  }

  function dispose() {
    if (disposed) return { ok: true, alreadyDisposed: true };
    disposed = true;
    for (const mesh of meshes) {
      if (mesh.parent) mesh.parent.remove(mesh);
      if (typeof mesh.dispose === 'function') mesh.dispose();
    }
    unitBox.dispose();
    for (const mat of Object.values(materials)) {
      mat.dispose();
    }
    root.clear();
    return { ok: true, alreadyDisposed: false };
  }

  return Object.freeze({
    root,
    service: serviceKey,
    livery: spec.livery,
    carCount,
    totalLengthMeters,
    noseSteps: spec.noseSteps,
    metrics: Object.freeze({
      drawCalls: meshes.length,
      voxelInstances: totalInstances,
      pointLights: 0,
    }),
    setCabinLights,
    setPose,
    isDisposed: () => disposed,
    dispose,
  });
}
