import * as THREE from 'three';
import { resolveMetroLineColour } from './metro-train-voxel.mjs';

function asObj(value) {
  return value && typeof value === 'object' ? value : {};
}

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function sampleGround(groundAt, x, z, fallbackY = 0) {
  if (typeof groundAt === 'function') {
    const y = groundAt(x, z);
    if (typeof y === 'number' && Number.isFinite(y)) return y;
  }
  return fallbackY;
}

function disposeGroupResources(group, disposables) {
  group.removeFromParent();
  for (const item of disposables) {
    if (item && typeof item.dispose === 'function') {
      item.dispose();
    }
  }
  disposables.length = 0;
  group.clear();
}

function makeBoxMesh(w, h, d, material, x = 0, y = 0, z = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, geo };
}

function createSignCanvasTexture(title, subtitle, lineColourHex, badgeText) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#f5f7fa';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const hex = `#${(lineColourHex >>> 0).toString(16).padStart(6, '0')}`;
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, canvas.width, 28);

  if (badgeText) {
    ctx.fillStyle = hex;
    ctx.fillRect(20, 44, 56, 56);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(badgeText), 48, 72);
  }

  ctx.fillStyle = '#1a2026';
  ctx.font = 'bold 42px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(title || ''), 94, 68);

  ctx.fillStyle = '#4a5568';
  ctx.font = '24px sans-serif';
  ctx.fillText(String(subtitle || ''), 94, 118);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build platform screen doors (屏蔽门) with tactile warning strip and sliding leaves.
 */
export function buildPlatformScreenDoors(options = {}) {
  const opts = asObj(options);
  const x = finiteOr(opts.x, 0);
  const z = finiteOr(opts.z, 0);
  const yaw = finiteOr(opts.yaw, 0);
  const groundY = sampleGround(opts.groundAt, x, z, finiteOr(opts.y, 0));
  const lineColour = resolveMetroLineColour(opts.lineId, opts.colour);
  const bayCount = Math.max(1, Math.min(24, Math.floor(finiteOr(opts.doorCount, 6))));
  const baySpacing = finiteOr(opts.baySpacing, 4.0);
  const totalLength = bayCount * baySpacing;
  const height = finiteOr(opts.height, 2.55);

  const root = new THREE.Group();
  root.name = 'metro-platform-screen-doors';
  root.position.set(x, groundY, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const disposables = [];
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x2c343c, roughness: 0.45, metalness: 0.35 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x8fb8cc,
    roughness: 0.15,
    metalness: 0.1,
    transparent: true,
    opacity: 0.42,
  });
  const fasciaMat = new THREE.MeshStandardMaterial({ color: lineColour, roughness: 0.4, metalness: 0.2 });
  const tactileMat = new THREE.MeshStandardMaterial({ color: 0xf2c94c, roughness: 0.8 });
  disposables.push(frameMat, glassMat, fasciaMat, tactileMat);

  // Tactile yellow warning strip along platform edge
  const tactile = makeBoxMesh(0.45, 0.02, totalLength, tactileMat, 0.55, 0.01, 0);
  root.add(tactile.mesh);
  disposables.push(tactile.geo);

  // Continuous top header & line-colour fascia
  const header = makeBoxMesh(0.24, 0.28, totalLength, frameMat, 0, height - 0.14, 0);
  const fascia = makeBoxMesh(0.26, 0.10, totalLength, fasciaMat, 0, height - 0.05, 0);
  root.add(header.mesh, fascia.mesh);
  disposables.push(header.geo, fascia.geo);

  const doorLeaves = [];
  const startZ = -totalLength / 2 + baySpacing / 2;

  for (let i = 0; i < bayCount; i++) {
    const bz = startZ + i * baySpacing;
    // Left and right fixed glass panels
    for (const side of [-1, 1]) {
      const post = makeBoxMesh(0.14, height - 0.28, 0.12, frameMat, 0, (height - 0.28) / 2, bz + side * (baySpacing * 0.46));
      const fixedGlass = makeBoxMesh(0.05, height - 0.40, baySpacing * 0.26, glassMat, 0, (height - 0.28) / 2, bz + side * (baySpacing * 0.31));
      root.add(post.mesh, fixedGlass.mesh);
      disposables.push(post.geo, fixedGlass.geo);

      // Sliding door leaf
      const leafWidth = baySpacing * 0.19;
      const baseLeafZ = bz + side * (leafWidth / 2 + 0.01);
      const leaf = makeBoxMesh(0.06, height - 0.38, leafWidth, glassMat, -0.04, (height - 0.28) / 2, baseLeafZ);
      root.add(leaf.mesh);
      disposables.push(leaf.geo);
      doorLeaves.push({ mesh: leaf.mesh, baseZ: baseLeafZ, slideDir: side, slideDist: leafWidth * 0.92 });
    }
  }

  let doorOpen = 0;
  let disposed = false;

  function setDoorOpen(fraction) {
    if (disposed || !Number.isFinite(fraction)) return;
    doorOpen = Math.max(0, Math.min(1, fraction));
    for (const leaf of doorLeaves) {
      leaf.mesh.position.z = leaf.baseZ + leaf.slideDir * leaf.slideDist * doorOpen;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    doorLeaves.length = 0;
    disposeGroupResources(root, disposables);
  }

  return { root, setDoorOpen, isDisposed: () => disposed, dispose };
}

/**
 * Build suspended/post-mounted station name sign (站名牌).
 */
export function buildStationNameSign(options = {}) {
  const opts = asObj(options);
  const x = finiteOr(opts.x, 0);
  const z = finiteOr(opts.z, 0);
  const yaw = finiteOr(opts.yaw, 0);
  const groundY = sampleGround(opts.groundAt, x, z, finiteOr(opts.y, 0));
  const lineColour = resolveMetroLineColour(opts.lineId, opts.colour);
  const stationName = typeof opts.stationName === 'string' && opts.stationName ? opts.stationName : '五一广场';
  const stationNameEn = typeof opts.stationNameEn === 'string' ? opts.stationNameEn : 'Wuyi Square';
  const lineRef = typeof opts.lineRef === 'string' ? opts.lineRef : '1';
  const mountHeight = finiteOr(opts.height, 3.30);

  const root = new THREE.Group();
  root.name = `metro-station-sign-${stationName}`;
  root.position.set(x, groundY, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const disposables = [];
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x39424a, roughness: 0.4, metalness: 0.5 });
  const accentMat = new THREE.MeshStandardMaterial({ color: lineColour, roughness: 0.35 });
  const tex = createSignCanvasTexture(stationName, stationNameEn, lineColour, lineRef);
  const faceMat = tex
    ? new THREE.MeshBasicMaterial({ map: tex })
    : new THREE.MeshBasicMaterial({ color: 0xf5f7fa });
  disposables.push(poleMat, accentMat, faceMat);
  if (tex) disposables.push(tex);

  for (const px of [-1.1, 1.1]) {
    const pole = makeBoxMesh(0.10, mountHeight, 0.10, poleMat, px, mountHeight / 2, 0);
    root.add(pole.mesh);
    disposables.push(pole.geo);
  }

  const housing = makeBoxMesh(2.8, 0.88, 0.16, poleMat, 0, mountHeight - 0.35, 0);
  const stripe = makeBoxMesh(2.82, 0.12, 0.18, accentMat, 0, mountHeight + 0.05, 0);
  const frontFace = makeBoxMesh(2.68, 0.76, 0.02, faceMat, 0, mountHeight - 0.35, 0.09);
  const backFace = makeBoxMesh(2.68, 0.76, 0.02, faceMat, 0, mountHeight - 0.35, -0.09);
  root.add(housing.mesh, stripe.mesh, frontFace.mesh, backFace.mesh);
  disposables.push(housing.geo, stripe.geo, frontFace.geo, backFace.geo);

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    disposeGroupResources(root, disposables);
  }

  return { root, stationName, stationNameEn, isDisposed: () => disposed, dispose };
}

/**
 * Build emissive arrival display screen (自发光到站屏).
 */
export function buildArrivalDisplayScreen(options = {}) {
  const opts = asObj(options);
  const x = finiteOr(opts.x, 0);
  const z = finiteOr(opts.z, 0);
  const yaw = finiteOr(opts.yaw, 0);
  const groundY = sampleGround(opts.groundAt, x, z, finiteOr(opts.y, 0));
  const lineColour = resolveMetroLineColour(opts.lineId, opts.colour);
  const mountHeight = finiteOr(opts.height, 3.1);

  const root = new THREE.Group();
  root.name = 'metro-arrival-screen';
  root.position.set(x, groundY, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const disposables = [];
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x1d232a, roughness: 0.4, metalness: 0.5 });
  const barMat = new THREE.MeshBasicMaterial({ color: lineColour });
  const screenMat = new THREE.MeshBasicMaterial();
  disposables.push(housingMat, barMat, screenMat);

  for (const sx of [-0.65, 0.65]) {
    const hanger = makeBoxMesh(0.06, 0.7, 0.06, housingMat, sx, mountHeight + 0.55, 0);
    root.add(hanger.mesh);
    disposables.push(hanger.geo);
  }

  const box = makeBoxMesh(1.85, 0.62, 0.18, housingMat, 0, mountHeight, 0);
  const topStrip = makeBoxMesh(1.87, 0.07, 0.20, barMat, 0, mountHeight + 0.28, 0);
  const screenFront = makeBoxMesh(1.72, 0.46, 0.02, screenMat, 0, mountHeight - 0.03, 0.095);
  const screenBack = makeBoxMesh(1.72, 0.46, 0.02, screenMat, 0, mountHeight - 0.03, -0.095);
  root.add(box.mesh, topStrip.mesh, screenFront.mesh, screenBack.mesh);
  disposables.push(box.geo, topStrip.geo, screenFront.geo, screenBack.geo);

  let state = {
    destination: typeof opts.destination === 'string' ? opts.destination : '',
    etaSeconds: finiteOr(opts.etaSeconds, 60),
    statusText: typeof opts.statusText === 'string' ? opts.statusText : '即将进站',
  };
  let disposed = false;
  let brightness = 1;

  function refreshColor() {
    screenMat.color.setHex(state.etaSeconds <= 15 ? 0x6ee7b7 : 0xffc857).multiplyScalar(brightness);
  }
  refreshColor();

  function update(patch = {}) {
    if (disposed || !patch || typeof patch !== 'object') return;
    if (typeof patch.destination === 'string') state.destination = patch.destination;
    if (Number.isFinite(patch.etaSeconds)) state.etaSeconds = Math.max(0, patch.etaSeconds);
    if (typeof patch.statusText === 'string') state.statusText = patch.statusText;
    refreshColor();
  }

  function setNightWeight(weight) {
    if (disposed || !Number.isFinite(weight)) return;
    brightness = 0.65 + 0.35 * Math.max(0, Math.min(1, weight));
    refreshColor();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    disposeGroupResources(root, disposables);
  }

  return {
    root,
    update,
    setNightWeight,
    getState: () => ({ ...state }),
    isDisposed: () => disposed,
    dispose,
  };
}

/**
 * Build metro fare gates (闸机) array with emissive status indicators & flap barriers.
 */
export function buildFareGates(options = {}) {
  const opts = asObj(options);
  const x = finiteOr(opts.x, 0);
  const z = finiteOr(opts.z, 0);
  const yaw = finiteOr(opts.yaw, 0);
  const groundY = sampleGround(opts.groundAt, x, z, finiteOr(opts.y, 0));
  const lineColour = resolveMetroLineColour(opts.lineId, opts.colour);
  const gateCount = Math.max(1, Math.min(16, Math.floor(finiteOr(opts.gateCount, 4))));
  const laneWidth = finiteOr(opts.laneWidth, 0.92);
  const mode = opts.mode === 'exit' ? 'exit' : 'entry';

  const root = new THREE.Group();
  root.name = `metro-fare-gates-${mode}`;
  root.position.set(x, groundY, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const disposables = [];
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xc5ced6, roughness: 0.32, metalness: 0.65 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x262d34, roughness: 0.5, metalness: 0.3 });
  const lineMat = new THREE.MeshStandardMaterial({ color: lineColour, roughness: 0.4 });
  const readerGlowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const statusGlowMat = new THREE.MeshBasicMaterial({ color: mode === 'entry' ? 0x22c55e : 0xf59e0b });
  const flapMat = new THREE.MeshStandardMaterial({ color: 0xe63946, roughness: 0.35, transparent: true, opacity: 0.85 });
  disposables.push(steelMat, trimMat, lineMat, readerGlowMat, statusGlowMat, flapMat);

  const totalWidth = gateCount * laneWidth;
  const startX = -totalWidth / 2;
  const flaps = [];

  for (let i = 0; i <= gateCount; i++) {
    const px = startX + i * laneWidth;
    const body = makeBoxMesh(0.22, 1.02, 1.38, steelMat, px, 0.51, 0);
    const cap = makeBoxMesh(0.24, 0.06, 1.40, trimMat, px, 1.04, 0);
    const stripe = makeBoxMesh(0.25, 0.08, 1.32, lineMat, px, 0.88, 0);
    const reader = makeBoxMesh(0.14, 0.03, 0.16, readerGlowMat, px, 1.08, 0.46);
    const status = makeBoxMesh(0.14, 0.08, 0.03, statusGlowMat, px, 0.94, 0.70);
    root.add(body.mesh, cap.mesh, stripe.mesh, reader.mesh, status.mesh);
    disposables.push(body.geo, cap.geo, stripe.geo, reader.geo, status.geo);

    if (i < gateCount) {
      const laneCenterX = px + laneWidth / 2;
      for (const side of [-1, 1]) {
        const flap = makeBoxMesh(laneWidth * 0.38, 0.62, 0.04, flapMat, laneCenterX + side * (laneWidth * 0.21), 0.58, 0);
        root.add(flap.mesh);
        disposables.push(flap.geo);
        flaps.push({ mesh: flap.mesh, closedX: laneCenterX + side * (laneWidth * 0.21), openX: laneCenterX + side * (laneWidth * 0.42) });
      }
    }
  }

  let disposed = false;
  function setGateOpen(fraction) {
    if (disposed || !Number.isFinite(fraction)) return;
    const t = Math.max(0, Math.min(1, fraction));
    for (const f of flaps) {
      f.mesh.position.x = f.closedX + (f.openX - f.closedX) * t;
      f.mesh.scale.x = 1 - 0.85 * t;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    flaps.length = 0;
    disposeGroupResources(root, disposables);
  }

  return { root, gateCount, mode, setGateOpen, isDisposed: () => disposed, dispose };
}

/**
 * Assemble a complete station platform & concourse kit with unified disposal.
 */
export function createMetroStationKit(options = {}) {
  const opts = asObj(options);
  const x = finiteOr(opts.x, 0);
  const z = finiteOr(opts.z, 0);
  const yaw = finiteOr(opts.yaw, 0);
  const groundAt = typeof opts.groundAt === 'function' ? opts.groundAt : null;
  const lineId = typeof opts.lineId === 'string' ? opts.lineId : 'line-1';
  const lineRef = typeof opts.lineRef === 'string' ? opts.lineRef : '1';
  const colour = opts.colour;

  const root = new THREE.Group();
  root.name = `metro-station-kit-${opts.stationName || 'station'}`;

  const screenDoors = buildPlatformScreenDoors({
    x, z, yaw, lineId, colour, groundAt,
    doorCount: opts.doorCount,
  });
  const stationSign = buildStationNameSign({
    x, z, yaw, lineId, lineRef, colour, groundAt,
    stationName: opts.stationName,
    stationNameEn: opts.stationNameEn,
  });
  const arrivalScreen = buildArrivalDisplayScreen({
    x: x + Math.cos(yaw) * 2.2,
    z: z - Math.sin(yaw) * 2.2,
    yaw,
    lineId,
    colour,
    groundAt,
    destination: opts.destination,
    etaSeconds: opts.etaSeconds,
  });
  const fareGates = buildFareGates({
    x: x + Math.cos(yaw) * 5.0,
    z: z - Math.sin(yaw) * 5.0,
    yaw,
    lineId,
    colour,
    groundAt,
    gateCount: opts.gateCount,
    mode: opts.gateMode,
  });

  root.add(screenDoors.root, stationSign.root, arrivalScreen.root, fareGates.root);

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    screenDoors.dispose();
    stationSign.dispose();
    arrivalScreen.dispose();
    fareGates.dispose();
    root.removeFromParent();
    root.clear();
  }

  return {
    root,
    screenDoors,
    stationSign,
    arrivalScreen,
    fareGates,
    isDisposed: () => disposed,
    dispose,
  };
}
