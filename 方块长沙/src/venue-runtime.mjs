import { planHospitalLayout } from './r17-hospital-layout.mjs';
import { getVenue, isMedicalBuilding, VENUES } from './venue-registry.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';
import { createVehicleModel as buildVehicleModel } from './vehicle-models.mjs';
import {
  buildClerkNpcMesh,
  buildCounterDrinkDisplay,
  createInteriorPolish,
  createInteriorSignageTexture,
  createSharedMaterialPool,
  resolveSurfaceForFloorFinish,
} from './venue-interior-polish.mjs';
import {
  HOSPITAL_LOBBY_DIRECTORY_SPEC,
  OFFICE_LOBBY_DIRECTORY_SPEC,
  resolveHospitalLobbyDirectory,
  resolveOfficeLobbyDirectory,
  YUEFANG_MILKTEA_DISPLAY_SPEC,
} from './changsha-building-interiors.mjs';
import { selectNearestServiceStation, SERVICE_COUNTER_MAX_DIST } from './walk-safety.mjs';
import { makeBlockPerson } from './character.mjs';
import { createPixelPalette } from './pixel-surfaces.mjs';
import { applyCharacterV2Decorations, normalizeCharacterIdentityV2 } from './character-creator-v2.mjs';

const domain = 'mutable-slot';
const skin = 0.0001;
const defaultRadius = 0.32;
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const hasXZ = p => Number.isFinite(p?.x) && Number.isFinite(p?.z);

export const COUNTER_VISIBILITY_DEFAULTS = Object.freeze({
  fadeOpacity: 0.24,
  enterOverlap: 0.06,
  exitOverlap: 0.02,
  closeBoomEnterOverlap: 0.03,
  closeBoomDistanceM: 1.35,
  serviceExitHysteresisM: 0.45,
  minBetweenMarginM: 0.12,
  fadeInRate: 14,
  fadeOutRate: 7.5,
  fullOpaqueEpsilon: 0.004,
});

function transformPointMat4(x, y, z, e) {
  const w = e[3] * x + e[7] * y + e[11] * z + e[15];
  return {
    x: e[0] * x + e[4] * y + e[8] * z + e[12],
    y: e[1] * x + e[5] * y + e[9] * z + e[13],
    z: e[2] * x + e[6] * y + e[10] * z + e[14],
    w,
  };
}

export function projectBoxToNdcRect(bounds, camera, { transform = null } = {}) {
  const view = camera?.matrixWorldInverse?.elements;
  const proj = camera?.projectionMatrix?.elements;
  if (!bounds || !view || !proj || view.length < 16 || proj.length < 16) return null;
  const near = Math.max(0.05, Number.isFinite(camera.near) ? camera.near : 0.1);
  const { minX, maxX, minY, maxY, minZ, maxZ } = bounds;
  if (![minX, maxX, minY, maxY, minZ, maxZ].every(Number.isFinite)) return null;

  const tx = Number.isFinite(transform?.x) ? transform.x : 0;
  const ty = Number.isFinite(transform?.y) ? transform.y : 0;
  const tz = Number.isFinite(transform?.z) ? transform.z : 0;
  const yaw = Number.isFinite(transform?.yaw) ? transform.yaw : 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);

  const viewPts = [];
  let maxDepth = -Infinity;
  for (const lx of [minX, maxX]) {
    for (const ly of [minY, maxY]) {
      for (const lz of [minZ, maxZ]) {
        const wx = transform ? tx + lx * cos + lz * sin : lx;
        const wy = transform ? ty + ly : ly;
        const wz = transform ? tz - lx * sin + lz * cos : lz;
        const vp = transformPointMat4(wx, wy, wz, view);
        if (!Number.isFinite(vp.x) || !Number.isFinite(vp.y) || !Number.isFinite(vp.z)) return null;
        const depth = -vp.z;
        if (depth > maxDepth) maxDepth = depth;
        viewPts.push(vp);
      }
    }
  }
  if (!(maxDepth > 0.05)) return null;

  let ndcMinX = Infinity, ndcMaxX = -Infinity;
  let ndcMinY = Infinity, ndcMaxY = -Infinity;
  for (const vp of viewPts) {
    const vz = vp.z > -near ? -near : vp.z;
    const clip = transformPointMat4(vp.x, vp.y, vz, proj);
    if (!Number.isFinite(clip.x) || !Number.isFinite(clip.y) || !Number.isFinite(clip.w)) return null;
    const invW = Math.abs(clip.w) > 1e-6 ? 1 / clip.w : 1;
    const nx = clip.x * invW;
    const ny = clip.y * invW;
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
    if (nx < ndcMinX) ndcMinX = nx;
    if (nx > ndcMaxX) ndcMaxX = nx;
    if (ny < ndcMinY) ndcMinY = ny;
    if (ny > ndcMaxY) ndcMaxY = ny;
  }

  const cMinX = Math.max(-1, ndcMinX);
  const cMaxX = Math.min(1, ndcMaxX);
  const cMinY = Math.max(-1, ndcMinY);
  const cMaxY = Math.min(1, ndcMaxY);
  if (!(cMaxX > cMinX && cMaxY > cMinY)) return null;
  return {
    minX: cMinX,
    maxX: cMaxX,
    minY: cMinY,
    maxY: cMaxY,
    area: (cMaxX - cMinX) * (cMaxY - cMinY),
  };
}

export function computeRectOverlapRatio(occluderRect, targetRect) {
  if (!occluderRect || !targetRect || !(targetRect.area > 0)) return 0;
  const ix0 = Math.max(occluderRect.minX, targetRect.minX);
  const ix1 = Math.min(occluderRect.maxX, targetRect.maxX);
  const iy0 = Math.max(occluderRect.minY, targetRect.minY);
  const iy1 = Math.min(occluderRect.maxY, targetRect.maxY);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  return ((ix1 - ix0) * (iy1 - iy0)) / targetRect.area;
}

export function evaluateCounterVisibilityOcclusion({
  camera,
  playerPosition,
  playerYaw = 0,
  avatarLocalBounds,
  targetBoxes,
  inServiceRange = false,
  wasFading = false,
  isBlockedByWall = null,
  config = COUNTER_VISIBILITY_DEFAULTS,
} = {}) {
  const camPos = camera?.position;
  if (!inServiceRange || !hasXZ(playerPosition) || !hasXZ(camPos) || !Array.isArray(targetBoxes) || targetBoxes.length === 0) {
    return {
      shouldFade: false,
      overlapRatio: 0,
      boomDistance: Number.isFinite(camPos?.x) && hasXZ(playerPosition)
        ? Math.hypot(camPos.x - playerPosition.x, camPos.z - playerPosition.z)
        : 0,
      betweenTarget: false,
    };
  }
  const py = Number.isFinite(playerPosition.y) ? playerPosition.y : 0;
  const cy = Number.isFinite(camPos.y) ? camPos.y : 1.5;
  const boomDistance = Math.hypot(camPos.x - playerPosition.x, camPos.z - playerPosition.z);
  const avatarRect = projectBoxToNdcRect(avatarLocalBounds, camera, {
    transform: { x: playerPosition.x, y: py, z: playerPosition.z, yaw: playerYaw },
  });
  if (!avatarRect) {
    return { shouldFade: false, overlapRatio: 0, boomDistance, betweenTarget: false };
  }

  const playerCenter = { x: playerPosition.x, y: py + 1.25, z: playerPosition.z };
  let maxOverlap = 0;
  let anyBetween = false;
  for (const box of targetBoxes) {
    const center = {
      x: (box.minX + box.maxX) * 0.5,
      y: (box.minY + box.maxY) * 0.5,
      z: (box.minZ + box.maxZ) * 0.5,
    };
    if (typeof isBlockedByWall === 'function') {
      if (isBlockedByWall(camPos, center) || isBlockedByWall(playerPosition, center)) continue;
    }
    const tx = center.x - camPos.x;
    const ty = center.y - cy;
    const tz = center.z - camPos.z;
    const distTarget = Math.hypot(tx, ty, tz);
    if (!(distTarget > config.minBetweenMarginM * 2)) continue;
    const px = playerCenter.x - camPos.x;
    const pyOff = playerCenter.y - cy;
    const pz = playerCenter.z - camPos.z;
    const projDepth = (px * tx + pyOff * ty + pz * tz) / distTarget;
    if (!(projDepth > config.minBetweenMarginM && projDepth < distTarget - config.minBetweenMarginM)) continue;
    anyBetween = true;
    const targetRect = projectBoxToNdcRect(box, camera);
    if (!targetRect) continue;
    const ratio = computeRectOverlapRatio(avatarRect, targetRect);
    if (ratio > maxOverlap) maxOverlap = ratio;
  }

  const enterThreshold = boomDistance < config.closeBoomDistanceM
    ? config.closeBoomEnterOverlap
    : config.enterOverlap;
  const shouldFade = anyBetween && (wasFading ? maxOverlap > config.exitOverlap : maxOverlap >= enterThreshold);
  return {
    shouldFade,
    overlapRatio: maxOverlap,
    boomDistance,
    betweenTarget: anyBetween,
  };
}
const palettes = {
  fashion: [0x33364a, 0xe5c3b2, 0xbf456a],
  barber: [0x2d4d49, 0xe0d2b6, 0x9a3531],
  tea: [0x4b3227, 0xe7dbc1, 0x31816a],
  noodles: [0x653c2d, 0xead7b2, 0xb55528],
  dealership: [0x283747, 0xc8cfda, 0x447fa3],
  residential: [0x3b3836, 0xe7dfd2, 0xa87449],
  convenience: [0x2d3f4d, 0xe8e6df, 0xd46a34],
  office: [0x2b333d, 0xe4dac9, 0x8f7755],
  hospital: [0x2a4554, 0xedf3f6, 0x2f8799],
};

const FLOOR_FINISH_COLORS = Object.freeze({
  'composite-oak-floor': 0xc8a276,
  'herringbone-oak-floor': 0xc39a6b,
  'engineered-walnut-floor': 0x8c6244,
  'wide-plank-walnut': 0x7c5439,
  'teak-deck-tile': 0x9c6f46,
  'wood-grain-vinyl': 0xb9936a,
  'wood-grain-outdoor-tile': 0xa57c52,
  'anti-slip-terrazzo-tile': 0xc7cac8,
  'mosaic-anti-slip-tile': 0xbad0d6,
  'matte-grey-porcelain': 0xb2b7bc,
  'matte-slate-tile': 0x8e99a2,
  'warm-marble-tile': 0xe3dacb,
  'dark-slate-porcelain': 0x5d656d,
  'drain-channel-quarry-tile': 0x8c685a,
  'anti-slip-quarry-tile': 0x9c7260,
  'anti-slip-dark-tile': 0x545d66,
  'polished-granite-tile': 0xd5cfc4,
  'warm-ceramic-tile': 0xe4d5be,
  'textured-outdoor-tile': 0xb8afa2,
  'light-grey-porcelain': 0xd8dce0,
  'large-format-porcelain': 0xe5e2da,
  'veined-marble-slab': 0xebe7df,
  'anti-slip-commercial-tile': 0xd6cab8,
  'terrazzo-commercial-slab': 0xddd6c9,
  'recessed-entry-mat': 0x4c5259,
  'terrazzo-tile': 0xdad1c1,
  'sealed-concrete': 0x9ea2a6,
  'bright-commercial-tile': 0xe8e6df,
  'honed-granite-slab': 0xc7c4bc,
  'polished-travertine-slab': 0xe4dac9,
  'terrazzo-and-wood-inlay': 0xcfb99b,
});

const ROLE_FLOOR_COLORS = Object.freeze({
  bedroom: 0xc49c70,
  'master-bedroom': 0xb5885c,
  study: 0xc29868,
  kitchen: 0xc4c8c9,
  'western-kitchen': 0xe2dcd0,
  bathroom: 0xb7ced6,
  'ensuite-bathroom': 0xd8d3c8,
  entry: 0xdad3c5,
  'living-dining': 0xe4d9c8,
  balcony: 0xb6ab9c,
  atrium: 0xe4dac9,
});

const NON_SOLID_FIXTURE_KINDS = new Set([
  'revolving-door-vestibule',
  'wall-menu-board',
  'coat-hooks-meter',
  'smart-intercom-panel',
  'pickup-call-screen',
  'air-curtain-umbrella',
  'clothes-drying-rack',
]);

function resolveRoomFloorColor(room) {
  return FLOOR_FINISH_COLORS[room.floorFinish]
    ?? ROLE_FLOOR_COLORS[room.role]
    ?? 0xded5c5;
}

function quantizeCoord(value) {
  return Math.round(value * 1000) / 1000;
}

function mergeWallIntervals(intervals, eps = 1e-3) {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur.start <= last.end + eps) {
      last.end = Math.max(last.end, cur.end);
      last.height = Math.max(last.height, cur.height);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

// Sweep the upright capsule's footprint against each yawed box expanded by its
// radius. Square expansions are conservative at corners and leave a small skin.
function sweepBox(x, z, dx, dz, box, radius) {
  const { cos, sin } = box;
  const px = x - box.x, pz = z - box.z;
  const axes = [
    [px * cos - pz * sin, dx * cos - dz * sin, box.halfX + radius],
    [px * sin + pz * cos, dx * sin + dz * cos, box.halfZ + radius],
  ];
  let enter = -Infinity, leave = Infinity, axis = 0, sign = 0;
  for (const [i, [p, d, extent]] of axes.entries()) {
    if (Math.abs(d) < 1e-12) {
      if (Math.abs(p) >= extent) return null;
      continue;
    }
    const a = (-extent - p) / d, b = (extent - p) / d;
    const near = Math.min(a, b), far = Math.max(a, b);
    if (near > enter) {
      enter = near;
      axis = i;
      sign = -Math.sign(d);
    }
    leave = Math.min(leave, far);
  }
  if (enter >= leave || leave <= 0 || enter > 1) return null;
  return {
    time: enter,
    nx: sign * (axis === 0 ? cos : sin),
    nz: sign * (axis === 0 ? -sin : cos),
  };
}

function slide(colliders, pos, delta, radius) {
  let { x, z } = pos;
  let { x: dx, z: dz } = delta;
  for (let contact = 0; contact < 6 && Math.hypot(dx, dz) > skin; contact++) {
    let hit = null;
    for (const box of colliders) {
      const next = sweepBox(x, z, dx, dz, box, radius);
      if (next && (!hit || next.time < hit.time)) hit = next;
    }
    if (!hit) return { ...pos, x: x + dx, z: z + dz };
    // A penetrating start can only come from a caller bypassing the valid spawn
    // and movement path. Keep that position blocked instead of tunnelling out.
    if (hit.time < -skin) break;
    const approach = -(dx * hit.nx + dz * hit.nz);
    const stop = Math.max(0, hit.time - skin / approach);
    x += dx * stop;
    z += dz * stop;
    dx = dx * (1 - stop) + approach * (1 - stop) * hit.nx;
    dz = dz * (1 - stop) + approach * (1 - stop) * hit.nz;
  }
  return { ...pos, x, z };
}

function segmentIntersectsBox(ax, az, bx, bz, box, pad = 0) {
  const { cos, sin } = box;
  const dx0 = ax - box.x, dz0 = az - box.z;
  const dx1 = bx - box.x, dz1 = bz - box.z;
  const x0 = dx0 * cos - dz0 * sin, z0 = dx0 * sin + dz0 * cos;
  const x1 = dx1 * cos - dz1 * sin, z1 = dx1 * sin + dz1 * cos;
  const vx = x1 - x0, vz = z1 - z0;
  const hx = box.halfX + pad, hz = box.halfZ + pad;
  let tMin = 0, tMax = 1;
  for (const [p, d, extent] of [[x0, vx, hx], [z0, vz, hz]]) {
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p) > extent) return false;
      continue;
    }
    const a = (-extent - p) / d, b = (extent - p) / d;
    tMin = Math.max(tMin, Math.min(a, b));
    tMax = Math.min(tMax, Math.max(a, b));
    if (tMin > tMax) return false;
  }
  return tMax >= 0 && tMin <= 1;
}

export function createVenueInstance(THREE, {
  venueId,
  venue: venueOverride,
  venueSpec,
  createVehicleModel = buildVehicleModel,
  quality = 'high',
  transitionDuration,
  playerAppearance,
} = {}) {
  const venue = venueOverride ?? venueSpec ?? getVenue(venueId);
  if (!venue) throw new RangeError(`Unknown venue: ${venueId}`);
  const resolvedVenueId = venue.id ?? venueId;
  const isHospitalVenue = venue.kind === 'hospital'
    || venue.archetypeId === HOSPITAL_LOBBY_DIRECTORY_SPEC.archetypeId
    || isMedicalBuilding({
      building: venue.building ?? '',
      amenity: venue.amenity ?? '',
      name: venue.buildingName || venue.name || '',
    });
  const { width, depth, height, counterZ, entrance } = venue.interior;
  const [dark, light, accent] = (isHospitalVenue ? palettes.hospital : palettes[venue.kind]) ?? palettes.residential;
  const scene = new THREE.Scene();
  scene.name = venue.name;
  scene.background = new THREE.Color(dark);
  const root = new THREE.Group();
  root.name = venue.id;
  scene.add(root);
  const colliders = [];
  const models = [];
  const ownedDisposables = new Set();
  const resolvedStations = Array.isArray(venue.stations) && venue.stations.length > 0 ? [...venue.stations] : [];
  let counterShowcase = null;
  let lobbyDirectory = null;
  let hospitalLayout = null;
  let receptionistPosition = null;
  const materialPool = createSharedMaterialPool(THREE, { quality });
  const polish = createInteriorPolish(THREE, { root, quality, transitionDuration });
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const round = (typeof THREE.CylinderGeometry === 'function'
    && (venue.roomLayout || ['barber', 'tea', 'noodles'].includes(venue.kind)))
    ? new THREE.CylinderGeometry(0.5, 0.5, 1, 12) : null;
  const actor = new THREE.Group();
  actor.name = 'clerk';
  const arm = new THREE.Group();
  let disposed = false;
  let clerkState = 'idle', stateTime = 0, servedRequest = null;

  function piece(name, x, y, z, w, h, d, color, {
    parent = root, yaw = 0, geometry = cube, glow = false, solid = false, surface = 'default',
  } = {}) {
    const material = materialPool.get(color, { glow, surface });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.rotation.y = yaw;
    parent.add(mesh);
    if (solid) addCollider(name, x, z, w, d, yaw);
    return mesh;
  }

  function addCollider(id, x, z, w, d, yaw = 0) {
    colliders.push(Object.freeze({
      id, x, z, halfX: w / 2, halfZ: d / 2, yaw, cos: Math.cos(yaw), sin: Math.sin(yaw),
    }));
  }

  function buildRoom() {
    const front = depth / 2, side = width / 2;
    piece('floor', 0, -0.09, 0, width + 0.24, 0.18, depth + 0.24, light, { surface: 'stone' });
    piece('ceiling', 0, height + 0.08, 0, width + 0.24, 0.16, depth + 0.24, light, { surface: 'matte' });
    piece('back-wall', 0, height / 2, -front, width, height, 0.16, dark, { solid: true, surface: 'matte' });
    for (const direction of [-1, 1]) {
      piece('side-wall', direction * side, height / 2, 0, 0.16, height, depth + 0.16, dark, { solid: true, surface: 'matte' });
      piece('baseboard', direction * (side - 0.1), 0.11, 0, 0.05, 0.22, depth, accent, { surface: 'wood' });
      piece('front-wall', direction * (side + 0.82) / 2, height / 2, front,
        side - 0.82, height, 0.16, dark, { solid: true, surface: 'matte' });
      piece('door-jamb', direction * 0.78, 1.3, front - 0.02, 0.11, 2.6, 0.17, accent, { surface: 'wood' });
    }
    piece('exit-door', 0, 1.25, front, 1.64, 2.5, 0.16, light, { solid: true, surface: 'wood' });
    piece('door-glazing', 0, 1.72, front - 0.09, 1.12, 0.64, 0.025, 0xb6d3d5, { surface: 'glass' });
    piece('door-handle', 0.52, 1, front - 0.13, 0.19, 0.055, 0.085, dark, { surface: 'metal' });
    piece('exit-lintel', 0, (height + 2.5) / 2, front, 1.64, height - 2.5, 0.16, accent, { surface: 'wood' });
    piece('exit-sign-glow', 0, 2.64, front - 0.11, 0.72, 0.13, 0.04, 0xdff7e2, { glow: true });
    piece('entry-threshold', 0, 0.008, front - 0.14, 1.64, 0.016, 0.2, 0x8f887d, { surface: 'stone' });
    piece('entry-mat', 0, 0.012, front - 0.78, 1.55, 0.024, 1, accent, { surface: 'fabric' });
    polish.addContactShadow('entry-mat-shadow', 0, front - 0.78, 1.72, 1.15, { opacity: 0.18 });
    polish.addGlowDecal('entry-glow', 0, front - 0.85, 2.2, 1.8, { color: 0xfff0d4, opacity: 0.22 });
    for (const [idx, z] of [-depth / 3, 0, depth / 3].entries()) {
      piece('ceiling-diffuser', 0, height - 0.03, z, width * 0.64, 0.06, 0.23, 0xffecd5, { glow: true });
      polish.addGlowDecal(`ceiling-glow-${idx}`, 0, z, width * 0.52, 2.1, { color: 0xfff1dc, opacity: 0.14 });
    }
    piece('service-sign', 0, 2.5, -front + 0.15, 2.35, 0.28, 0.09, accent, { glow: true });
    piece('counter-shadow', 0, 0.009, counterZ, 4.03, 0.018, 0.99, dark, { surface: 'matte' });
    piece('counter', 0, 0.48, counterZ, 3.8, 0.96, 0.82, accent, { solid: true, surface: 'wood' });
    piece('counter-top', 0, 1, counterZ, 3.9, 0.08, 0.88, light, { surface: 'stone' });
    piece('counter-trim', 0, 0.81, counterZ + 0.419, 3.78, 0.045, 0.02, light, { surface: 'metal' });
    const hemiLight = new THREE.HemisphereLight(0xffecd6, 0x8b9fb8, 2.15);
    scene.add(hemiLight);
    polish.registerLight(hemiLight, 2.15);
  }

  function buildHospitalSignboard({ x, y, z, signWidth, signHeight, title }) {
    piece('hospital-department-board-frame', x, y, z - 0.025, signWidth + 0.14, signHeight + 0.14, 0.04, 0x244352, { surface: 'metal' });
    piece('hospital-cross-h', x - signWidth / 2 + 0.28, y + signHeight / 2 + 0.2, z, 0.32, 0.09, 0.03, 0x2a9d8f, { glow: true });
    piece('hospital-cross-v', x - signWidth / 2 + 0.28, y + signHeight / 2 + 0.2, z, 0.09, 0.32, 0.03, 0x2a9d8f, { glow: true });
    const signageTex = createInteriorSignageTexture(THREE, {
      title: `${title} · 门诊导诊与科室指引`,
      subtitle: '请按指引前往对应楼层候诊 · 急诊优先',
      items: [
        { name: '导诊分诊台 / 挂号缴费', price: '1F 大厅' },
        { name: '急诊科 / 门诊药房', price: '1F 东侧' },
        { name: '内科 / 外科门诊', price: '2F' },
        { name: '检验科 / 影像中心', price: '3F' },
      ],
    });
    if (signageTex && typeof THREE.PlaneGeometry === 'function' && typeof THREE.MeshBasicMaterial === 'function') {
      const signGeom = new THREE.PlaneGeometry(signWidth, signHeight);
      const signMat = new THREE.MeshBasicMaterial({ map: signageTex });
      ownedDisposables.add(signGeom);
      ownedDisposables.add(signMat);
      ownedDisposables.add(signageTex);
      const signMesh = new THREE.Mesh(signGeom, signMat);
      signMesh.name = 'hospital-department-sign';
      signMesh.userData.isHospital = true;
      signMesh.userData.buildingName = title;
      signMesh.position.set(x, y, z);
      root.add(signMesh);
    }
  }

  function buildHospitalWaitingBench(name, x, z, benchWidth, benchDepth, { yaw = 0, solid = true } = {}) {
    const seatY = 0.44;
    piece(`${name}-base`, x, 0.2, z, benchWidth * 0.9, 0.4, benchDepth * 0.72, 0x7c8f99, { solid, yaw, surface: 'metal' });
    piece(`${name}-seat`, x, seatY, z, benchWidth, 0.08, benchDepth, 0x3b8ea5, { yaw, surface: 'fabric' });
    const backOffset = Math.max(0.18, benchDepth * 0.38);
    const bx = x - Math.sin(yaw) * backOffset;
    const bz = z - Math.cos(yaw) * backOffset;
    piece(`${name}-back`, bx, seatY + 0.26, bz, benchWidth * 0.96, 0.44, 0.1, 0x2f758a, { yaw, surface: 'fabric' });
    polish.addContactShadow(`${name}-shadow`, x, z, benchWidth + 0.18, benchDepth + 0.18, { yaw, opacity: 0.18 });
  }

  function buildFixtures() {
    const { kind } = venue;
    if (isHospitalVenue) {
      const title = venue.buildingName || venue.name || '社区医院门诊大厅';
      // 落地导诊台台面设备与标识（复用 buildRoom 的落地主柜台，保持 0 PointLight）
      piece('hospital-triage-screen', -0.45, 1.24, counterZ - 0.04, 0.56, 0.34, 0.08, 0x1e2c36, { surface: 'glass' });
      piece('hospital-triage-stand', 0.85, 1.18, counterZ + 0.12, 0.46, 0.24, 0.12, 0x2f8799, { surface: 'metal' });
      buildHospitalSignboard({
        x: 0,
        y: Math.min(height - 0.65, 2.38),
        z: -depth / 2 + 0.2,
        signWidth: Math.min(2.6, Math.max(1.6, width * 0.48)),
        signHeight: 1.0,
        title,
      });
      // 沿左右侧墙放置候诊排椅，严格保留中央主通道（>=1.6m）及门口/柜台碰撞净空
      const sideClearX = width / 2 - 0.65;
      const benchZList = depth >= 6.4 ? [0.1, 1.5] : [0.55];
      if (sideClearX >= 1.75) {
        benchZList.forEach((bz, idx) => {
          if (Math.hypot(sideClearX - entrance.x, bz - entrance.z) > 1.55) {
            buildHospitalWaitingBench(`hospital-waiting-bench-r-${idx}`, sideClearX, bz, 0.56, 1.15, { yaw: -Math.PI / 2, solid: true });
          }
        });
      }
      return;
    }
    if (kind === 'dealership') {
      for (const [index, vehicleId] of venue.displayKinds.entries()) {
        const model = createVehicleModel(vehicleId);
        models.push(model);
        const { width: carWidth, length } = vehicleSpec(vehicleId).dimensions;
        const x = index === 0 ? -3.12 : 3.12, yaw = index === 0 ? 0.14 : -0.14;
        piece('showcase-plinth', x, 0.044, 0.5, carWidth + 0.45, 0.088, length + 0.45, dark, { solid: true, yaw, surface: 'stone' });
        polish.addContactShadow(`plinth-shadow-${index}`, x, 0.5, carWidth + 0.72, length + 0.72, { yaw, opacity: 0.26 });
        polish.addGlowDecal(`plinth-glow-${index}`, x, 0.5, carWidth + 1.05, length + 1.05, { yaw, color: 0xeaf4ff, opacity: 0.12 });
        model.root.position.set(x, 0.088, 0.5);
        model.root.rotation.y = yaw;
        root.add(model.root);
      }
      return;
    }
    if (kind === 'fashion' || kind === 'barber') {
      piece('mirror-frame', -1.25, 1.84, -depth / 2 + 0.13, 1.22, 1.33, 0.1, accent, { surface: 'wood' });
      piece('mirror-pane', -1.25, 1.84, -depth / 2 + 0.19, 1.08, 1.19, 0.02, 0xb1c9d4, { surface: 'glass' });
    }
    if (kind === 'fashion') {
      piece('rail-base', width / 2 - 0.56, 0.15, 0.4, 0.65, 0.3, 2.7, dark, { solid: true, surface: 'metal' });
      polish.addContactShadow('rail-shadow', width / 2 - 0.56, 0.4, 0.85, 2.9, { opacity: 0.2 });
      piece('clothes-rail', width / 2 - 0.56, 1.58, 0.4, 0.063, 0.063, 2.7, light, { surface: 'metal' });
      for (const [i, color] of [0xaf4c65, 0x406790, 0xe3b45d, 0x799a80, 0x785e97].entries()) {
        const z = -0.52 + i * 0.46;
        piece('hanger', width / 2 - 0.56, 1.48, z, 0.46, 0.045, 0.04, light, { surface: 'metal' });
        piece('display-shirt', width / 2 - 0.56, 1.14, z, 0.49, 0.6, 0.08, color, { surface: 'fabric' });
      }
    } else if (kind === 'barber') {
      // The barber station denotes the usable seat. The player can approach it
      // from its open side while the pedestal sits just beyond the station.
      const chair = venue.stations[0].position;
      piece('barber-pedestal', chair.x, 0.22, chair.z + 0.67, 0.65, 0.44, 0.65, dark, { geometry: round ?? cube, surface: 'metal' });
      polish.addContactShadow('barber-chair-shadow', chair.x, chair.z + 0.67, 0.92, 0.92, { opacity: 0.22 });
      piece('barber-seat', chair.x, 0.51, chair.z + 0.67, 0.73, 0.16, 0.65, accent, { solid: true, surface: 'fabric' });
      piece('barber-back', chair.x, 0.85, chair.z + 0.96, 0.7, 0.58, 0.13, accent, { surface: 'fabric' });
      for (const x of [chair.x - 0.4, chair.x + 0.4]) {
        piece('chair-armrest', x, 0.74, chair.z + 0.67, 0.09, 0.09, 0.54, dark, { surface: 'metal' });
      }
      for (const y of [1.46, 1.84]) {
        piece('towel-shelf', 2.8, y, -1.05, 0.42, 0.11, 1.1, light, { surface: 'wood' });
        piece('folded-towel', 2.8, y + 0.12, -1.05, 0.31, 0.13, 0.46, accent, { surface: 'fabric' });
      }
    } else {
      for (let i = 0; i < 5; i++) {
        const x = -1.66 + i * 0.28;
        if (kind === 'tea') {
          piece('tea-cup', x, 1.14, counterZ, 0.16, 0.2, 0.16, i % 2 ? 0xdbc795 : 0xc69263, { geometry: round ?? cube, surface: 'ceramic' });
          piece('cup-seal', x, 1.248, counterZ, 0.17, 0.018, 0.17, light, { geometry: round ?? cube, surface: 'ceramic' });
        } else {
          piece('noodle-bowl', x, 1.095, counterZ, 0.23, 0.11, 0.23, light, { geometry: round ?? cube, surface: 'ceramic' });
          piece('bowl-broth', x, 1.153, counterZ, 0.18, 0.013, 0.18, 0xc58e4b, { geometry: round ?? cube, surface: 'ceramic' });
        }
      }
      if (kind === 'tea') {
        const clerkSpec = YUEFANG_MILKTEA_DISPLAY_SPEC.clerk;
        mountInteriorCounterShowcase({
          counterX: -0.45,
          counterY: 1.04,
          counterZ,
          wallZ: -depth / 2 + 0.19,
          signY: 2.35,
          clerkX: clerkSpec.offsetFromCounterM.x,
          clerkZ: counterZ + clerkSpec.offsetFromCounterM.z,
          clerkYaw: 0,
        });
      }
      piece('pickup-tray', 1.25, 1.052, counterZ, 0.76, 0.028, 0.53, dark, { surface: 'metal' });
      const tableX = width / 2 - 0.92;
      piece('side-table', tableX, 0.73, 0.9, 0.94, 0.12, 1.6, light, { solid: true, surface: 'wood' });
      piece('table-leg', tableX, 0.33, 0.9, 0.21, 0.66, 0.21, dark, { surface: 'metal' });
      polish.addContactShadow('side-table-shadow', tableX, 0.9, 1.16, 1.82, { opacity: 0.22 });
    }
  }

  function mountInteriorCounterShowcase({
    counterX = 0,
    counterY = 1.04,
    counterZ = 0,
    counterWidth = 1.7,
    counterDepth = 0.7,
    wallZ = 0,
    signY = 2.35,
    signWidth = 2.4,
    signHeight = 1.12,
    clerkX = 0,
    clerkZ = 0,
    clerkYaw = 0,
  } = {}) {
    const identityText = `${venue.id ?? ''} ${venue.name ?? ''} ${venue.buildingName ?? ''} ${venue.communityName ?? ''}`;
    const isYuefang = /yuefang|悦方/i.test(identityText);
    const title = isYuefang
      ? YUEFANG_MILKTEA_DISPLAY_SPEC.signboard.title
      : (venue.name || '茶饮铺子');
    const subtitle = isYuefang
      ? YUEFANG_MILKTEA_DISPLAY_SPEC.signboard.subtitle
      : '现制茶饮 · 柜台点单';
    const items = isYuefang
      ? YUEFANG_MILKTEA_DISPLAY_SPEC.menuItems
      : [
          { name: '鲜萃茶', price: '12元' },
          { name: '招牌奶茶', price: '16元' },
          { name: '果茶', price: '15元' },
        ];

    const clerkMesh = buildClerkNpcMesh(THREE, materialPool, {
      x: clerkX,
      y: 0,
      z: clerkZ,
      yaw: clerkYaw,
    });
    if (clerkMesh) {
      for (const geom of clerkMesh.userData?.ownedGeometries ?? []) ownedDisposables.add(geom);
      root.add(clerkMesh);
    }

    const drinkDisplay = buildCounterDrinkDisplay(THREE, materialPool, {
      x: counterX,
      y: counterY,
      z: counterZ,
      count: 4,
      spacing: Math.min(0.26, Math.max(0.18, (counterWidth - 0.4) / 4)),
      detailed: isYuefang,
    });
    if (drinkDisplay) {
      for (const geom of drinkDisplay.userData?.ownedGeometries ?? []) ownedDisposables.add(geom);
      root.add(drinkDisplay);
    }

    // Add a warm timber backing frame behind the menu signboard for crisp contrast (0 PointLight).
    if (isYuefang) {
      piece('interior-signboard-frame', counterX, signY, wallZ - 0.025, signWidth + 0.14, signHeight + 0.14, 0.04, 0x3b271c, { surface: 'wood' });
    }

    const signageTex = createInteriorSignageTexture(THREE, { title, subtitle, items });
    if (signageTex && typeof THREE.PlaneGeometry === 'function' && typeof THREE.MeshBasicMaterial === 'function') {
      const signGeom = new THREE.PlaneGeometry(signWidth, signHeight);
      const signMat = new THREE.MeshBasicMaterial({ map: signageTex });
      ownedDisposables.add(signGeom);
      ownedDisposables.add(signMat);
      ownedDisposables.add(signageTex);
      const signMesh = new THREE.Mesh(signGeom, signMat);
      signMesh.name = 'interior-signboard-menu';
      signMesh.userData.signTitle = title;
      signMesh.userData.signSubtitle = subtitle;
      signMesh.userData.isYuefang = isYuefang;
      signMesh.position.set(counterX, signY, wallZ);
      root.add(signMesh);
    }

    counterShowcase = Object.freeze({
      isYuefang,
      counter: Object.freeze({ x: quantizeCoord(counterX), y: quantizeCoord(counterY), z: quantizeCoord(counterZ), width: counterWidth, depth: counterDepth }),
      clerk: Object.freeze({ x: quantizeCoord(clerkX), y: 0, z: quantizeCoord(clerkZ), yaw: clerkYaw }),
      signboard: Object.freeze({ x: quantizeCoord(counterX), y: quantizeCoord(signY), z: quantizeCoord(wallZ) }),
      frontNormal: Object.freeze({ x: 0, z: 1 }),
    });
  }

  const hall = venue.roomLayout?.openHall;
  const warm = hall?.compactBays;
  const department = venue.retailClass === 'department_store';
  const stone = warm ? 0xead3b0 : 0xc5d6e1;
  const metal = warm ? (department ? 0x77432c : 0x976537) : (department ? 0x305967 : 0x40647a);
  const lamp = warm ? 0xffedd0 : 0xf1fcff;

  function column(name, x, z, size, solid = true) {
    piece(name, x, height / 2, z, size, height, size, stone, { surface: 'stone', solid });
    piece('column-flute', x, height / 2, z, size * 0.23, height - 0.56, size + 0.015, warm ? 0xc59464 : 0x829eae);
    piece('column-plinth', x, 0.14, z, size + 0.1, 0.28, size + 0.1, metal);
    piece('column-capital', x, height - 0.35, z, size + 0.4, 0.32, size + 0.4, metal);
    piece('column-light', x, height - 0.54, z, size + 0.1, 0.07, size + 0.1, lamp, { glow: true });
  }

  function buildConcourse(layout) {
    const { bayWidth, bayDepth } = hall;
    const front = depth / 2;
    const side = width / 2;
    const fixtures = layout.rooms.flatMap(room => room.fixtures);
    // Recessed light runs over the central walk, inside the narrow portrait view.
    for (const sign of [-1, 1]) {
      const x = sign * bayWidth * 0.18;
      piece('linear-recess', x, height - 0.05, 0, 0.32, 0.09, depth, metal);
      piece('linear-light', x, height - 0.11, 0, 0.17, 0.04, depth, lamp, { glow: true });
    }
    for (let x = -side + 1; x < side - 0.9; x += 2) {
      piece('fluted-end-wall', x, height / 2, -front + 0.11, 0.15, height, 0.08, metal);
    }
    piece('end-wall-cove', 0, height - 0.62, -front + 0.18, width, 0.18, 0.12, lamp, { glow: true });
    // Small halls retain the template columns alone. Keep grid columns off furniture.
    for (let z = front - bayDepth; z > -front + 1; z -= bayDepth) {
      piece('coffer-beam', 0, height - 0.1, z, width, 0.2, 0.38, stone);
      piece('coffer-cross-light', 0, height - 0.21, z, width, 0.025, 0.09, lamp, { glow: true });
      polish.addGlowDecal('aisle-wash', 0, z, bayWidth, bayDepth, { color: lamp, opacity: 0.32, y: 0.019 });
      if (width < 16) continue;
      for (let x = bayWidth / 2; x < side - 1; x += bayWidth) {
        for (const cx of [-x, x]) {
          if (fixtures.some(f => Math.abs(cx + side - f.x) < f.width / 2 + 1.1
            && Math.abs(z + front - f.z) < f.depth / 2 + 1.1)) continue;
          column('grid-column', cx, z, 0.78);
        }
      }
    }
    for (const sign of [-1, 1]) {
      for (let x = bayWidth / 2; x < side; x += bayWidth) {
        piece('coffer-spine', sign * x, height - 0.14, 0, 0.74, 0.28, depth, stone);
        piece('coffer-recess', sign * x, height - 0.29, 0, 0.45, 0.025, depth, metal);
        piece('coffer-light', sign * x, height - 0.31, 0, 0.26, 0.025, depth, lamp, { glow: true });
      }
      const lane = sign * bayWidth * 0.31;
      piece('aisle-inlay', lane, 0.009, 0, 0.24, 0.012, depth, metal);
      piece('aisle-trim', lane * 0.91, 0.009, 0, 0.045, 0.012, depth, stone);
    }
    for (let z = front - bayDepth / 5; z > -front; z -= bayDepth / 5)
      piece('slab-joint', 0, 0.002, z, width, 0.004, 0.025, metal);
    for (let x = -side + bayWidth / 5; x < side; x += bayWidth / 5)
      piece('slab-joint', x, 0.003, 0, 0.025, 0.004, depth, metal);

    // South-facing curtain wall. The wash beyond the glass represents daylight only.
    const door = layout.rooms.flatMap(room => room.doorways).find(d => d.connectsTo === 'exterior');
    const dx = door.x - side, span = door.widthM, top = door.heightM;
    piece('daylight', 0, height / 2, front + 0.3, width, height, 0.05, 0xe1f6ff, { glow: true });
    piece('curtain-glass', 0, height / 2, front, width, height, 0.06, 0x83bed8, { surface: 'glass' });
    for (const sign of [-1, 1]) {
      for (let x = span / 2; x < side; x += 1.65)
        piece('curtain-mullion', dx + sign * x, height / 2, front - 0.06, 0.11, height, 0.14, metal);
      piece('portal-jamb', dx + sign * span / 2, top / 2, front - 0.16, 0.18, top, 0.28, metal);
      piece('door-pull', dx + sign * span * 0.23, 1.08, front - 0.15, 0.065, 0.86, 0.12, metal);
      piece('glass-door-rail', dx + sign * span / 4, 0.86, front - 0.08, span / 2, 0.08, 0.04, metal);
    }
    piece('exit-door', dx, top / 2, front - 0.05, span, top, 0.04, 0xc5e8eb, { surface: 'glass', solid: true });
    piece('portal-seam', dx, top / 2, front - 0.09, 0.045, top, 0.05, metal);
    piece('portal-header', dx, top + 0.16, front - 0.19, span + 0.32, 0.32, 0.42, metal);
    piece(`exit-sign-${door.id}`, dx, top + 0.09, front - 0.41, span, 0.07, 0.02, lamp, { glow: true });
    piece('transom', 0, top + 0.32, front - 0.1, width, 0.09, 0.16, metal);
  }

  // Batch repeated static details while leaving semantic fixture roots addressable.
  function batchConcourse() {
    const groups = new Map();
    for (const mesh of root.children) {
      if (mesh.geometry !== cube || mesh.material.transparent || mesh.name.startsWith('fixture-')) continue;
      const key = mesh.name + mesh.material.uuid;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(mesh);
    }
    for (const meshes of groups.values()) {
      if (meshes.length < 4) continue;
      const batch = new THREE.InstancedMesh(cube, meshes[0].material, meshes.length);
      batch.name = meshes[0].name;
      meshes.forEach((mesh, index) => {
        mesh.updateMatrix();
        batch.setMatrixAt(index, mesh.matrix);
        mesh.removeFromParent();
      });
      ownedDisposables.add(batch);
      root.add(batch);
    }
  }

  function hallFixture(f, name, x, z, solid) {
    const { width: w, depth: d, height: h } = f;
    if (f.kind.startsWith('structural-column')) return column(name, x, z, w, solid);
    if (f.kind === 'entrance-floor-grille') {
      const center = depth / 2 - d / 2 - 0.16;
      piece(name, x, 0.018, center, w, 0.032, d, 0x394650);
      for (let i = 1; i < 18; i++)
        piece('grille-slat', x, 0.037, center + d * (i / 18 - 0.5), w, 0.008, 0.026, 0x929d9f);
      return;
    }
    if (f.kind === 'public-bench-row') {
      piece(name, x, h - 0.06, z, w, 0.12, d, 0xa56842, { surface: 'wood', solid });
      for (const side of [-1, 1]) piece('bench-leg', x + side * w * 0.38, h / 2, z, 0.12, h, d * 0.8, metal);
      piece('bench-back', x, h + 0.2, z - d * 0.44, w, 0.4, 0.1, 0xb88151);
    } else if (f.kind === 'indoor-planter-generic') {
      piece(name, x, h / 2, z, w, h, d, stone, { solid });
      for (let i = -1; i <= 1; i++)
        piece('foliage', x + i * w * 0.28, h + 0.16, z, w * 0.39, i ? 0.51 : 0.91, d * 0.79, i ? 0x518156 : 0x30613e);
    } else if (f.kind === 'public-wayfinding-totem') {
      piece(name, x, h / 2, z, w, h, d, metal, { solid });
      piece('directory-face', x, h * 0.61, z + d / 2, w * 0.85, h * 0.66, 0.04, stone);
      for (let i = 0; i < 4; i++)
        piece('directory-band', x, h * (0.78 - i * 0.1), z + d / 2 + 0.03, w * 0.6, 0.07, 0.02, metal);
    } else {
      piece(name, x, h / 2, z, w, h, d, stone, { solid });
      piece('desk-reveal', x, h - 0.13, z, w + 0.04, 0.08, d + 0.04, metal);
      piece('desk-light', x, h - 0.2, z, w + 0.02, 0.04, d + 0.02, lamp, { glow: true });
    }
  }

  function buildMultiRoomFixture(fixture, cx, cz, solid) {
    const kind = fixture.kind || '';
    const fw = fixture.width;
    const fd = fixture.depth;
    const fh = fixture.height;
    const baseName = `fixture-${fixture.id}`;
    if (hall) return hallFixture(fixture, baseName, cx, cz, solid);
    const isWallMounted = NON_SOLID_FIXTURE_KINDS.has(kind);
    if (!isWallMounted) {
      polish.addContactShadow(`${baseName}-shadow`, cx, cz, fw + 0.16, fd + 0.16, { opacity: 0.2 });
    }

    if (/bed/i.test(kind) && !/shampoo/i.test(kind)) {
      const frameH = Math.min(0.28, fh * 0.42);
      const mattressH = Math.min(0.22, fh * 0.34);
      piece(baseName, cx, frameH / 2, cz, fw, frameH, fd, 0x7c593c, { solid, surface: 'wood' });
      piece(`${baseName}-mattress`, cx, frameH + mattressH / 2, cz, fw * 0.94, mattressH, fd * 0.94, 0xf2ece1, { surface: 'fabric' });
      piece(`${baseName}-pillow`, cx, frameH + mattressH + 0.06, cz - fd * 0.32, fw * 0.72, 0.12, fd * 0.2, 0xdce4ea, { surface: 'fabric' });
      piece(`${baseName}-headboard`, cx, Math.min(fh, 0.92) / 2, cz - fd * 0.46, fw, Math.min(fh, 0.92), Math.min(0.1, fd * 0.12), 0x5f422b, { surface: 'wood' });
      return;
    }

    if (/sofa|bench|lounge|seating/i.test(kind)) {
      const seatH = Math.min(0.42, fh * 0.52);
      piece(baseName, cx, seatH / 2, cz, fw, seatH, fd, 0x6f7b85, { solid, surface: 'fabric' });
      piece(`${baseName}-cushion`, cx, seatH + 0.05, cz, fw * 0.92, 0.1, fd * 0.86, 0x9aa6b0, { surface: 'fabric' });
      if (fh > 0.55) {
        const backH = Math.max(0.24, fh - seatH);
        piece(`${baseName}-back`, cx, seatH + backH / 2, cz - fd * 0.38, fw * 0.96, backH, Math.min(0.22, fd * 0.25), 0x5c6770, { surface: 'fabric' });
      }
      return;
    }

    if (/noodle|broth|wok|stove|pickles|oden/i.test(kind)) {
      const bodyH = Math.min(0.86, fh * 0.88);
      piece(baseName, cx, bodyH / 2, cz, fw, bodyH, fd, 0x9ba3aa, { solid, surface: 'metal' });
      piece(`${baseName}-top`, cx, bodyH + 0.03, cz, fw + 0.04, 0.06, fd + 0.04, 0xd8dfe3, { surface: 'metal' });
      if (/pickles/i.test(kind)) {
        const jarColors = [0xc9422b, 0x7b9644, 0xd8a846, 0x9e3422];
        for (let i = 0; i < 4; i++) {
          const ox = cx + (-0.33 + i * 0.22) * fw;
          piece(`${baseName}-jar-${i}`, ox, bodyH + 0.15, cz, Math.min(0.22, fw * 0.16), 0.18, Math.min(0.22, fd * 0.36), jarColors[i], { geometry: round ?? cube, surface: 'ceramic' });
        }
      } else {
        piece(`${baseName}-well-l`, cx - fw * 0.22, bodyH + 0.08, cz, Math.min(0.38, fw * 0.3), 0.1, Math.min(0.38, fd * 0.52), 0x454a50, { geometry: round ?? cube, surface: 'metal' });
        piece(`${baseName}-well-r`, cx + fw * 0.22, bodyH + 0.08, cz, Math.min(0.38, fw * 0.3), 0.1, Math.min(0.38, fd * 0.52), 0x454a50, { geometry: round ?? cube, surface: 'metal' });
      }
      return;
    }

    if (/tea-extractor|cream-whipper|pos|espresso|concierge|counter|pass|island|reception|bar/i.test(kind)) {
      const bodyH = Math.min(0.96, fh * 0.86);
      piece(baseName, cx, bodyH / 2, cz, fw, bodyH, fd, accent, { solid, surface: 'wood' });
      piece(`${baseName}-top`, cx, bodyH + 0.035, cz, fw + 0.04, 0.07, fd + 0.04, light, { surface: 'stone' });
      if (/tea-extractor|espresso|cream-whipper/i.test(kind)) {
        piece(`${baseName}-machine`, cx - fw * 0.2, bodyH + 0.24, cz, Math.min(0.45, fw * 0.32), 0.34, Math.min(0.36, fd * 0.52), 0xc9d0d6, { surface: 'metal' });
        piece(`${baseName}-urn`, cx + fw * 0.22, bodyH + 0.22, cz, Math.min(0.24, fw * 0.2), 0.3, Math.min(0.24, fd * 0.36), 0x4c372b, { geometry: round ?? cube, surface: 'metal' });
      } else if (/pos|reception|concierge/i.test(kind)) {
        piece(`${baseName}-screen`, cx, bodyH + 0.22, cz, Math.min(0.42, fw * 0.28), 0.28, 0.08, 0x262c33, { surface: 'glass' });
      }
      return;
    }

    if (/gondola|rack|shelf|cooler|fridge|wardrobe|cabinet|bookcase|sterilizer|washer|closet|wine/i.test(kind)) {
      const isCooler = /cooler|fridge|wine|glass-wardrobe/i.test(kind);
      const bodyColor = isCooler ? 0xdbe3e8 : 0x8f6b4a;
      piece(baseName, cx, fh / 2, cz, fw, fh, fd, bodyColor, { solid, surface: isCooler ? 'metal' : 'wood' });
      if (isCooler) {
        piece(`${baseName}-glass`, cx, fh * 0.52, cz, fw * 0.94, fh * 0.84, fd + 0.02, 0x9ec4d4, { surface: 'glass' });
      } else {
        piece(`${baseName}-goods-1`, cx, fh * 0.35, cz, fw + 0.02, 0.14, fd * 0.9, 0xd98a4a, { surface: 'matte' });
        piece(`${baseName}-goods-2`, cx, fh * 0.68, cz, fw + 0.02, 0.14, fd * 0.9, 0x5c8f79, { surface: 'matte' });
      }
      return;
    }

    if (/table|desk|dining|workstation|ledge|planter/i.test(kind)) {
      const topY = Math.max(0.45, fh);
      piece(baseName, cx, topY - 0.04, cz, fw, 0.08, fd, 0xb88b5a, { solid, surface: 'wood' });
      piece(`${baseName}-leg`, cx, (topY - 0.08) / 2, cz, Math.min(0.32, fw * 0.4), topY - 0.08, Math.min(0.32, fd * 0.4), 0x574334, { surface: 'metal' });
      return;
    }

    if (/washbasin|vanity|toilet|shower|tub/i.test(kind)) {
      piece(baseName, cx, fh * 0.36, cz, fw, fh * 0.72, fd, 0xebeef0, { solid, surface: 'ceramic' });
      if (/shower/i.test(kind)) {
        piece(`${baseName}-glass`, cx, fh * 0.52, cz, fw * 0.92, fh * 0.92, fd * 0.92, 0xb9d4de, { surface: 'glass' });
      } else if (/vanity|washbasin/i.test(kind)) {
        piece(`${baseName}-mirror`, cx, fh + 0.45, cz, fw * 0.82, 0.72, 0.06, 0xb5ced9, { surface: 'glass' });
      }
      return;
    }

    if (/barber-station|shampoo|elevator|speed-gate|dispatch/i.test(kind)) {
      const color = /elevator|speed-gate|dispatch/i.test(kind) ? 0x7c8691 : 0x3b444c;
      piece(baseName, cx, fh / 2, cz, fw, fh, fd, color, { solid, surface: 'metal' });
      piece(`${baseName}-trim`, cx, Math.min(fh * 0.65, 1.35), cz, fw * 0.82, Math.min(fh * 0.5, 0.95), fd + 0.02, 0xb9cdd6, { surface: 'metal' });
      return;
    }

    piece(baseName, cx, fh / 2, cz, fw, fh, fd, 0x9b8672, { solid, surface: 'wood' });
    piece(`${baseName}-cap`, cx, fh + 0.02, cz, fw * 0.96, 0.04, fd * 0.96, light, { surface: 'stone' });
  }

  function buildMultiRoomLayout() {
    const layout = venue.roomLayout;
    const widthM = layout.footprint.widthM;
    const depthM = layout.footprint.depthM;
    const halfW = widthM / 2;
    const halfD = depthM / 2;
    const toLocalX = x => x - halfW;
    const toLocalZ = z => z - halfD;
    const eps = 1e-3;
    const extThick = 0.16;
    const intThick = 0.12;
    const extWallColor = hall ? stone : dark;
    if (hall) buildConcourse(layout);
    const intWallColor = 0xd9d2c5;

    // 1. Per-room distinct floor finish, ceiling slab, soft emissive light strip & floor glow pool
    for (const room of layout.rooms) {
      const rw = room.bounds.width;
      const rd = room.bounds.depth;
      const rh = room.floorHeightM;
      const cx = toLocalX(room.bounds.x + rw / 2);
      const cz = toLocalZ(room.bounds.z + rd / 2);
      const floorColor = hall
        ? (room.role === 'entry-foyer' ? stone : warm ? 0xdfc6a6 : 0xafc4d0)
        : resolveRoomFloorColor(room);
      const floorSurface = resolveSurfaceForFloorFinish(room.floorFinish, room.role);

      piece(`room-floor-${room.id}`, cx, -0.09, cz, rw + 0.02, 0.18, rd + 0.02, floorColor, { surface: floorSurface });
      piece(`room-ceiling-${room.id}`, cx, rh + 0.08, cz, rw + 0.04, 0.16, rd + 0.04, 0xf2eee6, { surface: 'matte' });

      const stripW = Math.max(0.42, Math.min(rw * 0.56, 3.2));
      const stripD = Math.max(0.16, Math.min(rd * 0.12, 0.28));
      piece(`room-light-strip-${room.id}`, cx, rh - 0.03, cz, stripW, 0.05, stripD, 0xffeed8, { glow: true });
      polish.addGlowDecal(`room-glow-${room.id}`, cx, cz, Math.min(rw * 0.72, 3.6), Math.min(rd * 0.72, 3.6), {
        color: 0xfff2dc,
        opacity: 0.14,
      });
    }

    // 2. Collect unique exterior & interior wall lines and doorway openings
    const wallLines = new Map();
    const keepClearPoints = [{ x: entrance.x, z: entrance.z, radius: 0.45 }];

    function getWallLine(axis, coord, isExterior) {
      const q = quantizeCoord(coord);
      const key = `${axis}:${q}`;
      if (!wallLines.has(key)) {
        wallLines.set(key, { axis, coord: q, isExterior, intervals: [], openings: [] });
      }
      const line = wallLines.get(key);
      if (isExterior) line.isExterior = true;
      return line;
    }

    for (const room of layout.rooms) {
      const x0 = quantizeCoord(room.bounds.x);
      const x1 = quantizeCoord(room.bounds.x + room.bounds.width);
      const z0 = quantizeCoord(room.bounds.z);
      const z1 = quantizeCoord(room.bounds.z + room.bounds.depth);
      const rh = room.floorHeightM;

      getWallLine('x', z0, Math.abs(z0) <= eps).intervals.push({ start: x0, end: x1, height: rh });
      getWallLine('x', z1, Math.abs(z1 - depthM) <= eps).intervals.push({ start: x0, end: x1, height: rh });
      getWallLine('z', x0, Math.abs(x0) <= eps).intervals.push({ start: z0, end: z1, height: rh });
      getWallLine('z', x1, Math.abs(x1 - widthM) <= eps).intervals.push({ start: z0, end: z1, height: rh });

      for (const door of room.doorways) {
        const coord = door.axis === 'x' ? door.z : door.x;
        const center = door.axis === 'x' ? door.x : door.z;
        const isExt = door.connectsTo === 'exterior';
        const line = getWallLine(door.axis, coord, isExt);
        if (!line.openings.some(op => Math.abs(op.center - center) <= eps)) {
          line.openings.push({
            id: door.id,
            center,
            widthM: door.widthM,
            heightM: door.heightM,
            connectsTo: door.connectsTo,
            edge: door.edge,
            kind: door.kind,
          });
          if (!isExt) {
            keepClearPoints.push({
              x: toLocalX(door.x),
              z: toLocalZ(door.z),
              radius: 0.45,
            });
          }
        }
      }
    }

    // 3. Build solid wall segments with real passable interior doorway openings
    let wallIndex = 0;
    for (const line of wallLines.values()) {
      if (hall && !line.isExterior) continue;
      const thick = line.isExterior ? extThick : intThick;
      const wallColor = line.isExterior ? extWallColor : intWallColor;
      const merged = mergeWallIntervals(line.intervals, eps);

      for (const span of merged) {
        const spanLen = span.end - span.start;
        if (spanLen <= 0.02) continue;

        const spanOpenings = line.openings
          .filter(op => op.center >= span.start - eps && op.center <= span.end + eps)
          .sort((a, b) => a.center - b.center);

        let cursor = span.start;
        const wallH = span.height;

        const placeWallSegment = (segStart, segEnd) => {
          const segLen = segEnd - segStart;
          if (segLen <= 0.02) return;
          const mid = (segStart + segEnd) / 2;
          const name = line.isExterior ? `ext-wall-${++wallIndex}` : `partition-wall-${++wallIndex}`;
          if (hall && line.axis === 'x' && Math.abs(line.coord - depthM) < eps) {
            addCollider(name, toLocalX(mid), halfD, segLen, thick);
          } else if (line.axis === 'x') {
            piece(name, toLocalX(mid), wallH / 2, toLocalZ(line.coord), segLen, wallH, thick, wallColor, { solid: true, surface: 'matte' });
          } else {
            piece(name, toLocalX(line.coord), wallH / 2, toLocalZ(mid), thick, wallH, segLen, wallColor, { solid: true, surface: 'matte' });
          }
        };

        for (const op of spanOpenings) {
          const isExt = op.connectsTo === 'exterior';
          const targetWidth = isExt
            ? Math.min(spanLen - 0.04, op.widthM)
            : Math.min(spanLen - 0.04, Math.max(op.widthM, 0.76));
          const opStart = Math.max(cursor, op.center - targetWidth / 2);
          const opEnd = Math.min(span.end, opStart + targetWidth);
          const actualW = opEnd - opStart;
          if (actualW <= 0.04) continue;

          placeWallSegment(cursor, opStart);

          if (hall && isExt) { cursor = opEnd; continue; }
          const opMid = (opStart + opEnd) / 2;
          const lintelH = Math.max(0.08, wallH - op.heightM);
          if (line.axis === 'x') {
            piece(`lintel-${op.id}`, toLocalX(opMid), op.heightM + lintelH / 2, toLocalZ(line.coord), actualW, lintelH, thick, wallColor, { surface: 'matte' });
            piece(`jamb-a-${op.id}`, toLocalX(opStart + 0.03), op.heightM / 2, toLocalZ(line.coord), 0.06, op.heightM, thick + 0.02, accent, { surface: 'wood' });
            piece(`jamb-b-${op.id}`, toLocalX(opEnd - 0.03), op.heightM / 2, toLocalZ(line.coord), 0.06, op.heightM, thick + 0.02, accent, { surface: 'wood' });
          } else {
            piece(`lintel-${op.id}`, toLocalX(line.coord), op.heightM + lintelH / 2, toLocalZ(opMid), thick, lintelH, actualW, wallColor, { surface: 'matte' });
            piece(`jamb-a-${op.id}`, toLocalX(line.coord), op.heightM / 2, toLocalZ(opStart + 0.03), thick + 0.02, op.heightM, 0.06, accent, { surface: 'wood' });
            piece(`jamb-b-${op.id}`, toLocalX(line.coord), op.heightM / 2, toLocalZ(opEnd - 0.03), thick + 0.02, op.heightM, 0.06, accent, { surface: 'wood' });
          }

          if (isExt) {
            if (line.axis === 'x') {
              piece('exit-door', toLocalX(opMid), op.heightM / 2, toLocalZ(line.coord), actualW, op.heightM, thick, light, { solid: true, surface: 'wood' });
              const matOffset = op.edge === 'north' ? 0.55 : -0.55;
              const signOffset = op.edge === 'north' ? 0.11 : -0.11;
              piece(`exit-sign-${op.id}`, toLocalX(opMid), op.heightM + 0.08, toLocalZ(line.coord) + signOffset, Math.min(actualW * 0.6, 0.68), 0.11, 0.04, 0xdff7e2, { glow: true });
              piece('entry-mat', toLocalX(opMid), 0.012, toLocalZ(line.coord) + matOffset, Math.min(actualW, 1.35), 0.024, 0.72, accent, { surface: 'fabric' });
              polish.addGlowDecal(`entry-glow-${op.id}`, toLocalX(opMid), toLocalZ(line.coord) + matOffset, Math.min(actualW * 1.4, 2), 1.45, { color: 0xfff0d4, opacity: 0.2 });
            } else {
              piece('exit-door', toLocalX(line.coord), op.heightM / 2, toLocalZ(opMid), thick, op.heightM, actualW, light, { solid: true, surface: 'wood' });
              const matOffset = op.edge === 'west' ? 0.55 : -0.55;
              const signOffset = op.edge === 'west' ? 0.11 : -0.11;
              piece(`exit-sign-${op.id}`, toLocalX(line.coord) + signOffset, op.heightM + 0.08, toLocalZ(opMid), 0.04, 0.11, Math.min(actualW * 0.6, 0.68), 0xdff7e2, { glow: true });
              piece('entry-mat', toLocalX(line.coord) + matOffset, 0.012, toLocalZ(opMid), 0.72, 0.024, Math.min(actualW, 1.35), accent, { surface: 'fabric' });
              polish.addGlowDecal(`entry-glow-${op.id}`, toLocalX(line.coord) + matOffset, toLocalZ(opMid), 1.45, Math.min(actualW * 1.4, 2), { color: 0xfff0d4, opacity: 0.2 });
            }
          } else {
            if (line.axis === 'x') {
              piece(`threshold-${op.id}`, toLocalX(opMid), 0.008, toLocalZ(line.coord), actualW, 0.016, thick + 0.04, 0x8f7c66, { surface: 'stone' });
            } else {
              piece(`threshold-${op.id}`, toLocalX(line.coord), 0.008, toLocalZ(opMid), thick + 0.04, 0.016, actualW, 0x8f7c66, { surface: 'stone' });
            }
          }

          cursor = opEnd;
        }

        placeWallSegment(cursor, span.end);
      }
    }

    // 4. Exterior windows (visual frames & glazing on inner face of exterior walls)
    for (const win of layout.windows ?? []) {
      if (hall && win.edge === 'south') continue;
      const wy = win.sillHeightM + win.heightM / 2;
      const offset = extThick / 2 + 0.02;
      if (win.edge === 'north' || win.edge === 'south') {
        const wz = toLocalZ(win.z) + (win.edge === 'north' ? offset : -offset);
        piece(`window-frame-${win.id}`, toLocalX(win.x), wy, wz, win.widthM + 0.08, win.heightM + 0.08, 0.03, accent, { surface: 'wood' });
        piece(`window-pane-${win.id}`, toLocalX(win.x), wy, wz + (win.edge === 'north' ? 0.015 : -0.015), win.widthM, win.heightM, 0.02, 0xb8d8e6, { glow: true });
      } else {
        const wx = toLocalX(win.x) + (win.edge === 'west' ? offset : -offset);
        piece(`window-frame-${win.id}`, wx, wy, toLocalZ(win.z), 0.03, win.heightM + 0.08, win.widthM + 0.08, accent, { surface: 'wood' });
        piece(`window-pane-${win.id}`, wx + (win.edge === 'west' ? 0.015 : -0.015), wy, toLocalZ(win.z), 0.02, win.heightM, win.widthM, 0xb8d8e6, { glow: true });
      }
    }

    // 5. Place low-DrawCall voxel fixtures per room without blocking spawn or doorways
    for (const room of layout.rooms) {
      for (const fixture of room.fixtures) {
        const fx = toLocalX(fixture.x);
        const fz = toLocalZ(fixture.z);
        const blocksWalkway = NON_SOLID_FIXTURE_KINDS.has(fixture.kind) || keepClearPoints.some(pt =>
          Math.abs(pt.x - fx) <= fixture.width / 2 + pt.radius
          && Math.abs(pt.z - fz) <= fixture.depth / 2 + pt.radius,
        );
        buildMultiRoomFixture(fixture, fx, fz, !blocksWalkway);
      }
    }

    // 5b. Mount counter showcase (clerk NPC, drink cup display, identity-aware signboard) and aligned stations for tea / Yuefang multi-room venues
    const multiIdentity = `${venue.id ?? ''} ${venue.name ?? ''} ${venue.buildingName ?? ''} ${venue.communityName ?? ''} ${venue.archetypeId ?? ''}`;
    const isTeaMultiRoom = !hall && (venue.kind === 'tea'
      || venue.archetypeId === YUEFANG_MILKTEA_DISPLAY_SPEC.archetypeId
      || /yuefang|悦方|tea|milk|cafe|beverage/i.test(multiIdentity));
    if (isTeaMultiRoom) {
      let counterFixture = null;
      let counterRoom = null;
      const preferredRoom = layout.rooms.find(r => r.id === YUEFANG_MILKTEA_DISPLAY_SPEC.clerk.roomId)
        ?? layout.rooms.find(r => r.role === 'checkout')
        ?? null;
      if (preferredRoom) {
        counterFixture = (preferredRoom.fixtures ?? []).find(f => /pos|counter/i.test(f.kind || '')) ?? null;
        if (counterFixture) counterRoom = preferredRoom;
      }
      if (!counterFixture) {
        for (const room of layout.rooms) {
          for (const fixture of room.fixtures ?? []) {
            if (/pos|counter|bar|pass|tea-extractor|espresso|reception|concierge|island/i.test(fixture.kind || '')) {
              counterFixture = fixture;
              counterRoom = room;
              break;
            }
          }
          if (counterFixture) break;
        }
      }
      const targetRoom = counterRoom ?? layout.rooms[0];
      const cx = counterFixture ? toLocalX(counterFixture.x) : toLocalX(targetRoom.bounds.x + targetRoom.bounds.width / 2);
      const cz = counterFixture ? toLocalZ(counterFixture.z) : toLocalZ(targetRoom.bounds.z + targetRoom.bounds.depth * 0.65);
      const counterW = counterFixture ? counterFixture.width : Math.min(2.0, targetRoom.bounds.width * 0.6);
      const counterD = counterFixture ? counterFixture.depth : 0.7;
      const cy = counterFixture ? Math.min(0.96, counterFixture.height * 0.86) + 0.07 : 1.03;
      const roomNorthWallZ = toLocalZ(targetRoom.bounds.z);
      const roomBackWallZ = roomNorthWallZ + 0.2;
      const clerkSpec = YUEFANG_MILKTEA_DISPLAY_SPEC.clerk;
      const rawClerkZ = cz + clerkSpec.offsetFromCounterM.z;
      const shelfFixture = (targetRoom.fixtures ?? []).find(f => f.kind === YUEFANG_MILKTEA_DISPLAY_SPEC.shelfDisplay.fixtureKind);
      const minClerkZ = shelfFixture
        ? Math.max(roomNorthWallZ + 0.36, toLocalZ(shelfFixture.z) + shelfFixture.depth / 2 + 0.24)
        : roomNorthWallZ + 0.36;
      const maxClerkZ = cz - counterD / 2 - 0.18;
      const clerkZ = minClerkZ <= maxClerkZ
        ? Math.max(minClerkZ, Math.min(maxClerkZ, rawClerkZ))
        : Math.max(roomNorthWallZ + 0.32, rawClerkZ);
      const signWidth = Math.min(2.2, Math.max(1.4, targetRoom.bounds.width - 0.45));
      const signHeight = 0.96;
      const shelfTopY = shelfFixture ? shelfFixture.height : 1.65;
      const signY = Math.min(targetRoom.floorHeightM - signHeight / 2 - 0.12, Math.max(2.35, shelfTopY + signHeight / 2 + 0.08));

      mountInteriorCounterShowcase({
        counterX: cx,
        counterY: cy,
        counterZ: cz,
        counterWidth: counterW,
        counterDepth: counterD,
        wallZ: roomBackWallZ + 0.02,
        signY,
        signWidth,
        signHeight,
        clerkX: cx + clerkSpec.offsetFromCounterM.x,
        clerkZ,
        clerkYaw: 0,
      });

      // Align interactive service stations with the visual counter front (standard 0.85m radius, never enlarged).
      if (resolvedStations.length === 0) {
        const isSolidBlocked = (x, z) => colliders.some(box => {
          const dx = x - box.x, dz = z - box.z;
          const lx = dx * box.cos - dz * box.sin;
          const lz = dx * box.sin + dz * box.cos;
          return Math.abs(lx) < box.halfX + 0.28 && Math.abs(lz) < box.halfZ + 0.28;
        });
        let orderZ = cz + counterD / 2 + 0.55;
        for (const offset of [0, 0.2, 0.4, -0.15]) {
          const testZ = cz + counterD / 2 + 0.55 + offset;
          if (!isSolidBlocked(cx, testZ)) {
            orderZ = testZ;
            break;
          }
        }
        resolvedStations.push(Object.freeze({
          id: 'order',
          position: Object.freeze({ x: quantizeCoord(cx), y: 0, z: quantizeCoord(orderZ) }),
          radius: 0.85,
        }));

        const waitingRoom = layout.rooms.find(r => r.id === 'pickup-waiting');
        const pickupFixture = waitingRoom?.fixtures?.find(f => /pickup/i.test(f.kind || ''));
        if (pickupFixture) {
          const px = quantizeCoord(toLocalX(pickupFixture.x));
          const pz = quantizeCoord(toLocalZ(pickupFixture.z) + pickupFixture.depth / 2 + 0.35);
          const farEnoughFromOrder = Math.hypot(px - cx, pz - orderZ) >= 1.6;
          const farEnoughFromExit = Math.hypot(px - entrance.x, pz - entrance.z) > 1.5;
          if (farEnoughFromOrder && farEnoughFromExit && !isSolidBlocked(px, pz)) {
            resolvedStations.push(Object.freeze({
              id: 'pickup',
              position: Object.freeze({ x: px, y: 0, z: pz }),
              radius: 0.85,
            }));
          }
        }
      }
    } else if (isHospitalVenue || venue.archetypeId === OFFICE_LOBBY_DIRECTORY_SPEC.archetypeId || venue.kind === 'office') {
      const buildingLabel = venue.buildingName || venue.name || (isHospitalVenue ? '门诊大厅' : '写字楼首层大堂');
      lobbyDirectory = isHospitalVenue
        ? resolveHospitalLobbyDirectory({ buildingName: buildingLabel })
        : resolveOfficeLobbyDirectory({
            buildingName: buildingLabel,
            buildingPos: venue.door ?? venue.world ?? null,
            venues: VENUES,
          });
      const receptionRoom = layout.rooms.find(r => r.id === (isHospitalVenue ? HOSPITAL_LOBBY_DIRECTORY_SPEC.triage.roomId : OFFICE_LOBBY_DIRECTORY_SPEC.concierge.roomId))
        ?? layout.rooms.find(r => r.role === 'reception')
        ?? layout.rooms[0];
      const conciergeFixture = (receptionRoom?.fixtures ?? []).find(f => /triage|concierge|reception|counter/i.test(f.kind || '')) ?? null;
      const cx = conciergeFixture ? toLocalX(conciergeFixture.x) : toLocalX(receptionRoom.bounds.x + receptionRoom.bounds.width / 2);
      const cz = conciergeFixture ? toLocalZ(conciergeFixture.z) : toLocalZ(receptionRoom.bounds.z + receptionRoom.bounds.depth * 0.52);
      const counterD = conciergeFixture ? conciergeFixture.depth : 1.05;
      const roomNorthWallZ = toLocalZ(receptionRoom.bounds.z);
      const clerkOffsetZ = isHospitalVenue
        ? HOSPITAL_LOBBY_DIRECTORY_SPEC.triage.offsetFromCounterM.z
        : OFFICE_LOBBY_DIRECTORY_SPEC.concierge.offsetFromCounterM.z;
      const clerkZ = Math.max(roomNorthWallZ + 0.36, cz + clerkOffsetZ);

      if (isHospitalVenue && !conciergeFixture) {
        piece('hospital-triage-desk', cx, 0.48, cz, Math.min(2.6, receptionRoom.bounds.width * 0.48), 0.96, counterD, accent, { solid: true, surface: 'wood' });
        piece('hospital-triage-desk-top', cx, 1.0, cz, Math.min(2.68, receptionRoom.bounds.width * 0.48 + 0.08), 0.08, counterD + 0.06, light, { surface: 'stone' });
      }
      if (isHospitalVenue) {
        piece('hospital-triage-screen', cx - 0.38, 1.24, cz, 0.52, 0.32, 0.08, 0x1e2c36, { surface: 'glass' });
        piece('hospital-triage-stand', cx + 0.48, 1.18, cz + 0.14, 0.44, 0.22, 0.12, 0x2f8799, { surface: 'metal' });
      }

      if (isHospitalVenue) {
        hospitalLayout = planHospitalLayout({
          reception: { ...receptionRoom.bounds, x: toLocalX(receptionRoom.bounds.x), z: roomNorthWallZ },
          entrance, colliders, doors: keepClearPoints, clerkZ, signZ: roomNorthWallZ + 0.22,
          counter: { x: cx, z: cz, depth: counterD, width: conciergeFixture?.width ?? Math.min(2.6, receptionRoom.bounds.width * 0.48) },
          rooms: layout.rooms.filter(r => ['waiting', 'atrium', 'lobby'].includes(r.role))
            .map(({ bounds: b }) => ({ ...b, x: toLocalX(b.x), z: toLocalZ(b.z) })),
        });
      }
      const receptionistMesh = buildClerkNpcMesh(THREE, materialPool, {
        x: hospitalLayout?.clerk.x ?? cx,
        y: 0,
        z: hospitalLayout?.clerk.z ?? clerkZ,
        yaw: 0,
      });
      if (receptionistMesh) {
        receptionistMesh.name = isHospitalVenue ? 'hospital-triage-npc' : 'lobby-concierge-npc';
        for (const geom of receptionistMesh.userData?.ownedGeometries ?? []) ownedDisposables.add(geom);
        root.add(receptionistMesh);
        receptionistPosition = Object.freeze({
          x: hospitalLayout?.clerk.x ?? cx,
          y: 0,
          z: hospitalLayout?.clerk.z ?? clerkZ,
        });
      }

      const signWidth = Math.min(2.6, Math.max(1.6, receptionRoom.bounds.width * 0.58));
      const signHeight = 1.05;
      const signY = Math.min(receptionRoom.floorHeightM - signHeight / 2 - 0.15, 2.55);
      const signZ = roomNorthWallZ + 0.22;
      if (isHospitalVenue) {
        buildHospitalSignboard({
          x: hospitalLayout.sign.x,
          y: signY,
          z: hospitalLayout.sign.z,
          signWidth,
          signHeight,
          title: buildingLabel,
        });
      } else {
        const directoryItems = lobbyDirectory.nearbyShops.map(shop => ({
          name: shop.directionZh ? `${shop.name}（${shop.directionZh}）` : shop.name,
          price: Number.isFinite(shop.distanceMeters) ? `约${shop.distanceMeters}米` : '周边门店',
        }));
        const signageTex = createInteriorSignageTexture(THREE, {
          title: `${buildingLabel} · 首层大堂`,
          subtitle: OFFICE_LOBBY_DIRECTORY_SPEC.signboard.subtitleZh,
          items: directoryItems.length > 0 ? directoryItems : [{ name: '物业前台与访客登记', price: '1F' }],
        });
        piece('interior-lobby-directory-frame', cx, signY, signZ - 0.025, signWidth + 0.14, signHeight + 0.14, 0.04, 0x3a322b, { surface: 'wood' });
        if (signageTex && typeof THREE.PlaneGeometry === 'function' && typeof THREE.MeshBasicMaterial === 'function') {
          const signGeom = new THREE.PlaneGeometry(signWidth, signHeight);
          const signMat = new THREE.MeshBasicMaterial({ map: signageTex });
          ownedDisposables.add(signGeom);
          ownedDisposables.add(signMat);
          ownedDisposables.add(signageTex);
          const signMesh = new THREE.Mesh(signGeom, signMat);
          signMesh.name = 'interior-lobby-directory-sign';
          signMesh.userData.isRetail = false;
          signMesh.userData.buildingName = buildingLabel;
          signMesh.position.set(cx, signY, signZ);
          root.add(signMesh);
        }
      }

      const isSolidBlocked = (x, z, padX = 0.28, padZ = 0.28) => colliders.some(box => {
        const dx = x - box.x, dz = z - box.z;
        const lx = dx * box.cos - dz * box.sin;
        const lz = dx * box.sin + dz * box.cos;
        return Math.abs(lx) < box.halfX + padX && Math.abs(lz) < box.halfZ + padZ;
      });

      if (isHospitalVenue) {
        for (const [idx, cand] of hospitalLayout.benches.entries()) {
          buildHospitalWaitingBench('hospital-waiting-bench-' + idx, cand.x, cand.z, 1.16, 0.54, { yaw: cand.yaw });
        }
      }

      if (resolvedStations.length === 0) {
        let stationZ = cz + counterD / 2 + 0.55;
        for (const offset of [0, 0.25, 0.5, -0.15]) {
          const testZ = cz + counterD / 2 + 0.55 + offset;
          if (!isSolidBlocked(cx, testZ)) {
            stationZ = testZ;
            break;
          }
        }
        resolvedStations.push(Object.freeze({
          id: isHospitalVenue
            ? HOSPITAL_LOBBY_DIRECTORY_SPEC.triage.stationId
            : OFFICE_LOBBY_DIRECTORY_SPEC.concierge.stationId,
          position: Object.freeze({ x: quantizeCoord(cx), y: 0, z: quantizeCoord(stationZ) }),
          radius: 0.85,
        }));
      }
    }

    if (hall) {
      batchConcourse();
      materialPool.get(lamp, { glow: true }).toneMapped = false;
      materialPool.get(0xe1f6ff, { glow: true }).toneMapped = false;
    }
    // 6. Soft ambient lighting only (strictly 0 PointLight)
    const hemiLight = new THREE.HemisphereLight(0xfff1dc, 0x8a9cb0, 1.95);
    const ambientLight = new THREE.AmbientLight(0xfff6ea, 0.35);
    scene.add(hemiLight);
    scene.add(ambientLight);
    polish.registerLight(hemiLight, hall ? 2.5 : 1.95);
    polish.registerLight(ambientLight, hall ? 0.72 : 0.35);
  }

  function buildClerk() {
    if (!venue.clerk) return;
    const parent = actor;
    const { x, y, z } = venue.clerk.position;
    actor.position.set(x, y, z);
    root.add(actor);
    piece('clerk-shirt', 0, 1.05, 0, 0.48, 0.62, 0.28, accent, { parent, surface: 'fabric' });
    piece('clerk-apron', 0, 0.93, 0.153, 0.37, 0.58, 0.035, light, { parent, surface: 'fabric' });
    piece('clerk-head', 0, 1.53, 0, 0.29, 0.32, 0.26, 0xd89a73, { parent, surface: 'matte' });
    piece('clerk-hair', 0, 1.71, -0.018, 0.32, 0.12, 0.3, 0x2d2324, { parent, surface: 'matte' });
    for (const lx of [-0.125, 0.125]) {
      piece('clerk-leg', lx, 0.38, 0, 0.19, 0.75, 0.21, dark, { parent, surface: 'fabric' });
      piece('clerk-shoe', lx, 0.055, 0.04, 0.2, 0.11, 0.29, 0x242328, { parent, surface: 'matte' });
    }
    arm.position.set(0.3, 1.29, 0);
    actor.add(arm);
    piece('clerk-arm', 0, -0.24, 0, 0.13, 0.49, 0.13, 0xd89a73, { parent: arm, surface: 'matte' });
    piece('clerk-other-arm', -0.31, 1.02, 0, 0.13, 0.49, 0.13, 0xd89a73, { parent, surface: 'matte' });
    polish.addContactShadow('clerk-shadow', x, z, 0.72, 0.56, { opacity: 0.24 });
    addCollider('clerk', x, z, 0.62, 0.44);
  }

  function getStation(id) {
    return disposed ? null : resolvedStations.find(station => station.id === id) ?? null;
  }

  function isBlockedByWall(from, to) {
    if (!venue.roomLayout) return false;
    for (const box of colliders) {
      if (!/wall/i.test(box.id)) continue;
      if (segmentIntersectsBox(from.x, from.z, to.x, to.z, box, 0.01)) return true;
    }
    return false;
  }

  function findStation(position) {
    if (disposed || !hasXZ(position)) return null;
    const { station } = selectNearestServiceStation(position, resolvedStations, {
      maxDistance: SERVICE_COUNTER_MAX_DIST,
      isBlockedByWall,
    });
    return station;
  }

  function update(dt, playerPosition, { serving = false } = {}) {
    if (disposed) return;
    const nextTime = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
    if (nextTime > 0) pendingVisibilityDt = Math.min(0.1, pendingVisibilityDt + nextTime);
    polish.update(dt);
    if (!venue.clerk) return;
    const near = hasXZ(playerPosition) && distance(actor.position, playerPosition) <= 3.5;
    const station = near && findStation(playerPosition);
    if (!serving) servedRequest = null;
    stateTime += nextTime;
    let next = clerkState;
    if (clerkState === 'idle' && near) next = 'gaze';
    if (clerkState === 'gaze') {
      if (!near) next = 'reset';
      else if (serving && station && serving !== servedRequest) {
        next = 'serve';
        servedRequest = serving;
      }
    }
    if (clerkState === 'serve') {
      if (!station || serving !== servedRequest) next = 'reset';
      else if (stateTime >= 0.45) next = 'handoff';
    }
    if (clerkState === 'handoff' && (!station || serving !== servedRequest || stateTime >= 0.3)) next = 'reset';
    if (clerkState === 'reset' && stateTime >= 0.25) next = near ? 'gaze' : 'idle';
    if (next !== clerkState) {
      clerkState = next;
      stateTime = 0;
    }
    const facing = near && next !== 'reset'
      ? Math.atan2(playerPosition.x - actor.position.x, playerPosition.z - actor.position.z)
      : venue.clerk.yaw;
    actor.rotation.y += (facing - actor.rotation.y) * Math.min(1, nextTime * 10);
    const reach = next === 'handoff' ? -1.35 : next === 'serve' ? -0.65 : 0;
    arm.rotation.x += (reach - arm.rotation.x) * Math.min(1, nextTime * 12);
  }

  function resolveIndoorMove(pos, delta, radius = defaultRadius) {
    if (!hasXZ(pos) || !hasXZ(delta) || !Number.isFinite(radius) || radius < 0) {
      throw new RangeError('Invalid indoor movement');
    }
    return disposed ? { ...pos } : slide(colliders, pos, delta, radius);
  }

  const playerAvatar = new THREE.Group();
  playerAvatar.name = 'venue-player-avatar';
  playerAvatar.visible = false;
  let avatarPhase = 0, avatarBody, decorations;
  let upstreamAvatarVisible = false;
  let pendingVisibilityDt = 0;
  let lastVisibilityRenderMs = null;
  const avatarMeshes = [];
  const avatarLocalBounds = { minX: -0.36, maxX: 0.36, minY: 0, maxY: 1.92, minZ: -0.38, maxZ: 0.32 };
  const clerkTargets = [];
  const activeClones = new Map();
  let materialsCloned = false;
  let lastActiveStation = null;
  let visibilityFading = false;
  let visibilityOpacity = 1;
  let visibilityOverlapRatio = 0;
  let visibilityBetweenTarget = false;
  let visibilityInServiceRange = false;
  let cloneCreatedCount = 0;
  let cloneDisposedCount = 0;

  function collectClerkTargets() {
    clerkTargets.length = 0;
    const pushUnique = pt => {
      if (!hasXZ(pt)) return;
      const y = Number.isFinite(pt.y) ? pt.y : 0;
      if (clerkTargets.some(existing => distance(existing, pt) < 0.25)) return;
      clerkTargets.push({ x: pt.x, y, z: pt.z });
    };
    if (venue.clerk?.position) pushUnique(actor.position);
    if (counterShowcase?.clerk) pushUnique(counterShowcase.clerk);
    if (receptionistPosition) pushUnique(receptionistPosition);
  }

  function computeAvatarLocalBounds() {
    avatarMeshes.length = 0;
    if (!avatarBody?.root) return;
    if (typeof playerAvatar.updateMatrixWorld === 'function') {
      playerAvatar.updateMatrixWorld(true);
    }
    let minX = -0.34, maxX = 0.34, minY = 0, maxY = 1.85, minZ = -0.32, maxZ = 0.28;
    const invRoot = typeof THREE.Matrix4 === 'function' && playerAvatar.matrixWorld?.elements
      ? new THREE.Matrix4().copy(playerAvatar.matrixWorld).invert()
      : null;
    avatarBody.root.traverse(node => {
      if (!node.isMesh) return;
      avatarMeshes.push({
        mesh: node,
        originalMaterial: node.material,
        originalRenderOrder: Number.isFinite(node.renderOrder) ? node.renderOrder : 0,
      });
      if (!node.visible || !node.geometry) return;
      if (typeof node.geometry.computeBoundingBox === 'function' && !node.geometry.boundingBox) {
        node.geometry.computeBoundingBox();
      }
      const bb = node.geometry.boundingBox;
      if (!bb?.min || !bb?.max || !node.matrixWorld?.elements || !invRoot?.elements) return;
      const localMat = new THREE.Matrix4().multiplyMatrices(invRoot, node.matrixWorld);
      const e = localMat.elements;
      for (const x of [bb.min.x, bb.max.x]) {
        for (const y of [bb.min.y, bb.max.y]) {
          for (const z of [bb.min.z, bb.max.z]) {
            const p = transformPointMat4(x, y, z, e);
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
            if (p.z < minZ) minZ = p.z;
            if (p.z > maxZ) maxZ = p.z;
          }
        }
      }
    });
    avatarLocalBounds.minX = minX;
    avatarLocalBounds.maxX = maxX;
    avatarLocalBounds.minY = minY;
    avatarLocalBounds.maxY = maxY;
    avatarLocalBounds.minZ = minZ;
    avatarLocalBounds.maxZ = maxZ;
  }

  function ensureClonedAvatarMaterials() {
    if (materialsCloned) return;
    materialsCloned = true;
    for (const entry of avatarMeshes) {
      const orig = entry.originalMaterial;
      if (!orig) continue;
      if (Array.isArray(orig)) {
        entry.mesh.material = orig.map(mat => getOrCreateClone(mat));
      } else {
        entry.mesh.material = getOrCreateClone(orig);
      }
    }
  }

  function getOrCreateClone(mat) {
    if (!mat || typeof mat.clone !== 'function') return mat;
    let rec = activeClones.get(mat);
    if (!rec) {
      let cloned;
      try {
        cloned = mat.clone();
      } catch {
        return mat;
      }
      if (!cloned || typeof cloned !== 'object') return mat;
      cloned.userData = { ...(mat.userData ?? {}), shared: false, counterVisibilityClone: true };
      rec = {
        cloned,
        baseOpacity: Number.isFinite(mat.opacity) ? mat.opacity : 1,
        baseTransparent: Boolean(mat.transparent),
        baseDepthWrite: mat.depthWrite !== false,
      };
      activeClones.set(mat, rec);
      cloneCreatedCount += 1;
    }
    return rec.cloned;
  }

  function releaseClonedAvatarMaterials() {
    if (materialsCloned) {
      for (const entry of avatarMeshes) {
        entry.mesh.material = entry.originalMaterial;
        entry.mesh.renderOrder = entry.originalRenderOrder;
      }
      materialsCloned = false;
    }
    if (activeClones.size === 0) return;
    for (const rec of activeClones.values()) {
      try {
        rec.cloned?.dispose?.();
      } catch {
        // Ignore custom material dispose errors so remaining clones still release.
      }
      cloneDisposedCount += 1;
    }
    activeClones.clear();
  }

  function applyAvatarFadeOpacity(opacity) {
    const safeOpacity = Number.isFinite(opacity) ? opacity : 1;
    const clamped = Math.max(0.05, Math.min(1, safeOpacity));
    if (clamped >= 1 - COUNTER_VISIBILITY_DEFAULTS.fullOpaqueEpsilon) {
      visibilityOpacity = 1;
      releaseClonedAvatarMaterials();
      return;
    }
    visibilityOpacity = clamped;
    ensureClonedAvatarMaterials();
    for (const rec of activeClones.values()) {
      rec.cloned.transparent = true;
      rec.cloned.opacity = rec.baseOpacity * clamped;
      rec.cloned.depthWrite = false;
    }
    if (activeClones.size > 0) {
      for (const entry of avatarMeshes) {
        const current = entry.mesh.material;
        const hasClonedMat = Array.isArray(current)
          ? current.some(m => m?.userData?.counterVisibilityClone === true)
          : current?.userData?.counterVisibilityClone === true;
        if (hasClonedMat) {
          entry.mesh.renderOrder = Math.max(entry.originalRenderOrder, 2);
        }
      }
    }
  }

  function resolveServiceStationWithHysteresis(pos) {
    const active = findStation(pos);
    if (active) {
      lastActiveStation = active;
      return active;
    }
    if (visibilityFading && lastActiveStation && hasXZ(pos)) {
      const limit = Math.min(
        SERVICE_COUNTER_MAX_DIST,
        Number.isFinite(lastActiveStation.radius) ? lastActiveStation.radius : SERVICE_COUNTER_MAX_DIST,
      ) + COUNTER_VISIBILITY_DEFAULTS.serviceExitHysteresisM;
      if (distance(pos, lastActiveStation.position) <= limit && !isBlockedByWall(pos, lastActiveStation.position)) {
        return lastActiveStation;
      }
    }
    lastActiveStation = null;
    return null;
  }

  function buildTargetBoxes(station) {
    if (!station) return [];
    let nearestClerk = null;
    let bestDist = Infinity;
    for (const clerk of clerkTargets) {
      const d = distance(clerk, station.position);
      if (d < bestDist) {
        bestDist = d;
        nearestClerk = clerk;
      }
    }
    const boxes = [];
    if (nearestClerk) {
      boxes.push({
        minX: nearestClerk.x - 0.32,
        maxX: nearestClerk.x + 0.32,
        minY: nearestClerk.y + 0.92,
        maxY: nearestClerk.y + 1.82,
        minZ: nearestClerk.z - 0.26,
        maxZ: nearestClerk.z + 0.26,
      });
      const hx = (nearestClerk.x + station.position.x) * 0.5;
      const hz = (nearestClerk.z + station.position.z) * 0.5;
      boxes.push({
        minX: hx - 0.42,
        maxX: hx + 0.42,
        minY: 0.82,
        maxY: 1.48,
        minZ: hz - 0.34,
        maxZ: hz + 0.34,
      });
    }
    return boxes;
  }

  function syncCounterVisibilityUserData() {
    playerAvatar.userData.counterVisibility = {
      fading: visibilityFading,
      opacity: Number(visibilityOpacity.toFixed(4)),
      overlapRatio: Number(visibilityOverlapRatio.toFixed(4)),
      inServiceRange: visibilityInServiceRange,
      betweenTarget: visibilityBetweenTarget,
      activeCloneCount: activeClones.size,
      cloneCreatedCount,
      cloneDisposedCount,
    };
  }

  function updateCounterVisibility(camera, explicitDt = null) {
    if (disposed) return;
    const nowMs = typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
    let dt = 0;
    if (Number.isFinite(explicitDt) && explicitDt >= 0) {
      dt = Math.min(0.1, explicitDt);
      pendingVisibilityDt = 0;
      lastVisibilityRenderMs = nowMs;
    } else if (pendingVisibilityDt > 0) {
      dt = Math.min(0.1, pendingVisibilityDt);
      pendingVisibilityDt = 0;
      lastVisibilityRenderMs = nowMs;
    } else if (lastVisibilityRenderMs != null) {
      dt = Math.max(0, Math.min(0.1, (nowMs - lastVisibilityRenderMs) / 1000));
      lastVisibilityRenderMs = nowMs;
    } else {
      dt = 1 / 60;
      lastVisibilityRenderMs = nowMs;
    }

    if (!upstreamAvatarVisible || !playerAvatar.visible || !camera) {
      visibilityFading = false;
      visibilityOverlapRatio = 0;
      visibilityBetweenTarget = false;
      visibilityInServiceRange = false;
      lastActiveStation = null;
      applyAvatarFadeOpacity(1);
      syncCounterVisibilityUserData();
      return;
    }

    const pos = playerAvatar.position;
    const station = resolveServiceStationWithHysteresis(pos);
    visibilityInServiceRange = Boolean(station);
    const targetBoxes = buildTargetBoxes(station);
    const evaluation = evaluateCounterVisibilityOcclusion({
      camera,
      playerPosition: pos,
      playerYaw: playerAvatar.rotation.y,
      avatarLocalBounds,
      targetBoxes,
      inServiceRange: visibilityInServiceRange,
      wasFading: visibilityFading,
      isBlockedByWall,
    });
    visibilityFading = evaluation.shouldFade;
    visibilityOverlapRatio = evaluation.overlapRatio;
    visibilityBetweenTarget = evaluation.betweenTarget;

    const targetOpacity = visibilityFading ? COUNTER_VISIBILITY_DEFAULTS.fadeOpacity : 1;
    const rate = visibilityFading ? COUNTER_VISIBILITY_DEFAULTS.fadeInRate : COUNTER_VISIBILITY_DEFAULTS.fadeOutRate;
    const blend = dt > 0 ? 1 - Math.exp(-rate * dt) : 0;
    const nextOpacity = visibilityOpacity + (targetOpacity - visibilityOpacity) * blend;
    applyAvatarFadeOpacity(nextOpacity);
    syncCounterVisibilityUserData();
  }

  function getCounterVisibilityState() {
    return Object.freeze({
      fading: visibilityFading,
      opacity: visibilityOpacity,
      overlapRatio: visibilityOverlapRatio,
      inServiceRange: visibilityInServiceRange,
      betweenTarget: visibilityBetweenTarget,
      activeCloneCount: activeClones.size,
      cloneCreatedCount,
      cloneDisposedCount,
    });
  }

  function buildPlayerAvatar() {
    const look = normalizeCharacterIdentityV2(playerAppearance);
    const surfaces = createPixelPalette();
    ownedDisposables.add(surfaces);
    avatarBody = makeBlockPerson({ surfaces, playerAppearance: look, appearance: { bag: 0 } });
    decorations = applyCharacterV2Decorations(avatarBody.root, look);
    playerAvatar.add(avatarBody.root);
    root.add(playerAvatar);
    playerAvatar.userData.indoorPlayerAvatar = true;
    computeAvatarLocalBounds();
    syncCounterVisibilityUserData();
  }

  function syncPlayerAvatar({ position: at, yaw = 0, moving = false, dt = 0, visible = true } = {}) {
    if (disposed || !hasXZ(at)) return;
    playerAvatar.position.set(at.x, Number.isFinite(at.y) ? at.y : 0, at.z);
    playerAvatar.rotation.y = -(Number.isFinite(yaw) ? yaw : 0);
    upstreamAvatarVisible = visible !== false;
    playerAvatar.visible = upstreamAvatarVisible;
    const stepDt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
    if (stepDt > 0) pendingVisibilityDt = Math.min(0.1, pendingVisibilityDt + stepDt);
    if (!upstreamAvatarVisible) {
      visibilityFading = false;
      visibilityOverlapRatio = 0;
      visibilityBetweenTarget = false;
      visibilityInServiceRange = false;
      lastActiveStation = null;
      applyAvatarFadeOpacity(1);
      syncCounterVisibilityUserData();
    }
    if (moving) avatarPhase += stepDt * 11.5;
    avatarBody.pose({ mode: moving ? 'walk' : 'idle', phase: avatarPhase, speed: moving ? 1 : 0, dt: stepDt });
    playerAvatar.userData.moving = Boolean(moving);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.onBeforeRender = null;
    releaseClonedAvatarMaterials();
    decorations?.dispose();
    avatarBody?.root.traverse(node => {
      if (!node.isMesh) return;
      ownedDisposables.add(node.geometry);
      for (const mat of [node.material].flat()) {
        if (mat && !mat.userData?.shared) ownedDisposables.add(mat);
      }
    });
    avatarMeshes.length = 0;
    clerkTargets.length = 0;
    root.removeFromParent();
    root.clear();
    scene.clear();
    actor.clear();
    arm.clear();
    // Each model owns its own geometry, materials and any textures it created.
    for (const model of models.splice(0)) model?.dispose?.();
    for (const res of ownedDisposables) res?.dispose?.();
    ownedDisposables.clear();
    cube.dispose();
    round?.dispose();
    polish.dispose();
    materialPool.dispose();
  }

  try {
    if (venue.roomLayout) {
      buildMultiRoomLayout();
    } else {
      buildRoom();
      buildFixtures();
    }
    buildClerk();
    collectClerkTargets();
    buildPlayerAvatar();
    if (clerkTargets.length > 0 && resolvedStations.length > 0) {
      scene.onBeforeRender = (_renderer, _scene, camera) => {
        updateCounterVisibility(camera);
      };
    }
    scene.traverse(node => {
      if (node.isPointLight) throw new Error('A venue cannot contain local point lights');
      node.userData.renderDomain = domain;
    });
  } catch (error) {
    dispose();
    throw error;
  }

  const isRetailVenue = !lobbyDirectory && venue.kind !== 'office' && venue.kind !== 'residential';
  const serviceBinding = Object.freeze({
    venueId: resolvedVenueId,
    portalId: venue.portalId ?? resolvedVenueId,
    name: venue.name ?? venue.buildingName ?? resolvedVenueId,
    kind: venue.kind ?? 'residential',
    archetypeId: venue.archetypeId ?? venue.roomLayout?.archetypeId ?? null,
    isRetail: isRetailVenue,
    stations: Object.freeze(resolvedStations.map(s => s.id)),
    nearbyShops: lobbyDirectory ? lobbyDirectory.nearbyShops : Object.freeze([]),
  });

  return Object.freeze({
    venueId: resolvedVenueId, scene, root, entrance, colliders: Object.freeze(colliders),
    stations: Object.freeze(resolvedStations),
    counterShowcase,
    lobbyDirectory, hospitalLayout,
    serviceBinding,
    roomLayout: venue.roomLayout ?? null,
    get quality() { return polish.quality; },
    get transition() { return polish.getTransitionState(); },
    get clerkState() { return clerkState; },
    get disposed() { return disposed; },
    playerAvatar,
    syncPlayerAvatar,
    getCounterVisibilityState,
    resolveIndoorMove, getStation, findStation, update, dispose,
  });
}

const portals = new Map(VENUES.map(venue => [venue.portalId, venue]));
const doorCooldownMs = 500;

// The host starts preparation on an explicit input edge. It then builds an
// instance and commits with the same ticket and the latest world position.
// The controller owns committed instances and disposes rejected late arrivals.
export function createVenueTransitionController({
  checkOutdoorSafe, canUsePortal = () => true, now = () => performance.now(), resolvePortal,
} = {}) {
  if (typeof checkOutdoorSafe !== 'function') throw new TypeError('Outdoor safety check is required');
  let state = 'outside', generation = 0, cooldownUntil = -Infinity;
  let pending = null, instance = null, venue = null, original = null, position = null, token = null;
  let disposed = false;
  const verifiedReturns = new Map();

  function isAtDoor(entry, outdoorPosition) {
    if (!entry || !hasXZ(outdoorPosition)) return false;
    const { x, z, yaw } = entry.door;
    const dx = outdoorPosition.x - x, dz = outdoorPosition.z - z;
    const lateral = dx * Math.cos(yaw) - dz * Math.sin(yaw);
    const outward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    return Math.abs(lateral) <= 1.3 && outward >= 0 && outward <= 2.8
      && canUsePortal(entry, outdoorPosition) === true;
  }

  function beginEnter({ portalId, venue: portalVenue, position: outdoorPosition, active = false } = {}) {
    if (disposed || state !== 'outside' || active !== true || now() < cooldownUntil) return null;
    const entry = portalVenue ?? resolvePortal?.(portalId) ?? portals.get(portalId);
    if (!isAtDoor(entry, outdoorPosition)) return null;
    const resolvedPortalId = portalId ?? entry.portalId;
    const ticket = Object.freeze({ portalId: resolvedPortalId, venueId: entry.id, generation: ++generation });
    pending = { ticket, entry, original: { ...outdoorPosition } };
    state = 'preparing';
    return ticket;
  }

  function cancelEnter(ticket) {
    if (state !== 'preparing' || pending.ticket !== ticket) return false;
    pending = null;
    state = 'outside';
    return true;
  }

  function completeEnter(ticket, next, outdoorPosition) {
    if (state !== 'preparing' || pending.ticket !== ticket) {
      if (next !== instance) next?.dispose();
      return null;
    }
    if (!next || next.disposed || next.venueId !== ticket.venueId || !isAtDoor(pending.entry, outdoorPosition)) {
      cancelEnter(ticket);
      next?.dispose();
      return null;
    }
    ({ entry: venue, original } = pending);
    pending = null;
    instance = next;
    position = { ...next.entrance };
    if (hasXZ(original) && venue?.portalId) {
      const history = verifiedReturns.get(venue.portalId) ?? [];
      verifiedReturns.set(venue.portalId, [
        Object.freeze({ ...original }),
        ...history.filter(p => distance(p, original) > 0.01),
      ].slice(0, 8));
    }
    cooldownUntil = now() + doorCooldownMs;
    state = 'inside';
    return { ...position };
  }

  function moveIndoor(delta, radius) {
    if (state !== 'inside') return null;
    const previous = position;
    position = instance.resolveIndoorMove(position, delta, radius);
    // Discovery may extend to 3.5 m, even across the entrance in a small shop.
    // Leaving a station's own service area ends that visit without hiding the card.
    if (token) {
      const station = instance.findStation(position);
      if (station?.id !== token.stationId || (distance(previous, station.position) <= station.radius
        && distance(position, station.position) > station.radius)) token = null;
    }
    return { ...position };
  }

  function issueServiceToken(stationId) {
    if (state !== 'inside') return null;
    const station = instance.findStation(position);
    if (!station || station.id !== stationId) return null;
    if (token) return token;
    token = Object.freeze({ venueId: venue.id, stationId, generation });
    return token;
  }

  function validateServiceToken(candidate) {
    return state === 'inside' && !!token && token === candidate
      && instance.findStation(position)?.id === token.stationId;
  }

  function update(dt) {
    if (state === 'inside') instance.update(dt, position, { serving: validateServiceToken(token) && token });
  }

  function exit({ active = false, explicit = false } = {}) {
    if (state !== 'inside' || active !== true) return null;
    if (!explicit && (now() < cooldownUntil || distance(position, instance.entrance) > 1.4)) return null;
    state = 'returning';
    token = null;
    const history = verifiedReturns.get(venue.portalId) ?? [];
    const candidates = [
      original, ...(venue.outdoorReturnPoints ?? []),
      ...[...history].sort((a, b) => distance(a, venue.door) - distance(b, venue.door)),
    ].filter(hasXZ);
    const seen = new Set();
    let landing = null;
    try {
      for (const candidate of candidates) {
        const key = `${candidate.x}:${candidate.z}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // The host may return true or a checked point with sampled ground Y.
        // A result cannot redirect recovery away from the requested candidate.
        const checked = checkOutdoorSafe({ ...candidate }, venue);
        if (checked === true) landing = { ...candidate };
        else if (checked?.x === candidate.x && checked?.z === candidate.z && Number.isFinite(checked.y)) {
          landing = { ...candidate, y: checked.y };
        }
        if (landing) break;
      }
    } finally {
      if (!disposed) state = 'inside';
    }
    if (!landing || disposed) return null;
    verifiedReturns.set(venue.portalId, [Object.freeze({ ...landing }),
      ...history.filter(p => distance(p, landing) > 0.01)].slice(0, 8));
    const previous = instance;
    instance = venue = original = position = null;
    cooldownUntil = now() + doorCooldownMs;
    state = 'outside';
    previous.dispose();
    return landing;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const previous = instance;
    pending = instance = venue = original = position = token = null;
    verifiedReturns.clear();
    state = 'outside';
    previous?.dispose();
  }

  function setIndoorPosition(next) {
    if (state !== 'inside' || !hasXZ(next)) return false;
    position = {
      x: next.x,
      y: Number.isFinite(next.y) ? next.y : (position?.y ?? 0),
      z: next.z,
    };
    return true;
  }

  return Object.freeze({
    get state() { return state; },
    get instance() { return instance; },
    get position() { return position && { ...position }; },
    get transition() { return instance?.transition ?? null; },
    beginEnter, completeEnter, cancelEnter, exit, moveIndoor, setIndoorPosition, update,
    issueServiceToken, validateServiceToken, dispose,
  });
}
