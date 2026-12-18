import { getVenue, VENUES } from './venue-registry.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';
import { createVehicleModel as buildVehicleModel } from './vehicle-models.mjs';

const domain = 'mutable-slot';
const skin = 0.0001;
const defaultRadius = 0.32;
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const hasXZ = p => Number.isFinite(p?.x) && Number.isFinite(p?.z);
const palettes = {
  fashion: [0x33364a, 0xe5c3b2, 0xbf456a],
  barber: [0x2d4d49, 0xe0d2b6, 0x9a3531],
  tea: [0x4b3227, 0xe7dbc1, 0x31816a],
  noodles: [0x653c2d, 0xead7b2, 0xb55528],
  dealership: [0x283747, 0xc8cfda, 0x447fa3],
  residential: [0x3b3836, 0xe7dfd2, 0xa87449],
  convenience: [0x2d3f4d, 0xe8e6df, 0xd46a34],
  office: [0x2b333d, 0xe4dac9, 0x8f7755],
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

export function createVenueInstance(THREE, {
  venueId,
  venue: venueOverride,
  venueSpec,
  createVehicleModel = buildVehicleModel,
} = {}) {
  const venue = venueOverride ?? venueSpec ?? getVenue(venueId);
  if (!venue) throw new RangeError(`Unknown venue: ${venueId}`);
  const resolvedVenueId = venue.id ?? venueId;
  const { width, depth, height, counterZ, entrance } = venue.interior;
  const [dark, light, accent] = palettes[venue.kind] ?? palettes.residential;
  const scene = new THREE.Scene();
  scene.name = venue.name;
  scene.background = new THREE.Color(dark);
  const root = new THREE.Group();
  root.name = venue.id;
  scene.add(root);
  const colliders = [];
  const models = [];
  const materials = new Map();
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const round = (venue.roomLayout || ['barber', 'tea', 'noodles'].includes(venue.kind))
    ? new THREE.CylinderGeometry(0.5, 0.5, 1, 12) : null;
  const actor = new THREE.Group();
  actor.name = 'clerk';
  const arm = new THREE.Group();
  let disposed = false;
  let clerkState = 'idle', stateTime = 0, servedRequest = null;

  function piece(name, x, y, z, w, h, d, color, {
    parent = root, yaw = 0, geometry = cube, glow = false, solid = false,
  } = {}) {
    const key = `${color}:${glow}`;
    if (!materials.has(key)) materials.set(key, glow
      ? new THREE.MeshBasicMaterial({ color })
      : new THREE.MeshStandardMaterial({ color, roughness: 0.78 }));
    const mesh = new THREE.Mesh(geometry, materials.get(key));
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
    piece('floor', 0, -0.09, 0, width + 0.24, 0.18, depth + 0.24, light);
    piece('ceiling', 0, height + 0.08, 0, width + 0.24, 0.16, depth + 0.24, light);
    piece('back-wall', 0, height / 2, -front, width, height, 0.16, dark, { solid: true });
    for (const direction of [-1, 1]) {
      piece('side-wall', direction * side, height / 2, 0, 0.16, height, depth + 0.16, dark, { solid: true });
      piece('baseboard', direction * (side - 0.1), 0.11, 0, 0.05, 0.22, depth, accent);
      piece('front-wall', direction * (side + 0.82) / 2, height / 2, front,
        side - 0.82, height, 0.16, dark, { solid: true });
      piece('door-jamb', direction * 0.78, 1.15, front - 0.02, 0.11, 2.3, 0.17, accent);
    }
    piece('exit-door', 0, 1.1, front, 1.64, 2.2, 0.16, light, { solid: true });
    piece('door-glazing', 0, 1.52, front - 0.09, 1.12, 0.64, 0.025, 0xb6d3d5);
    piece('door-handle', 0.52, 1, front - 0.13, 0.19, 0.055, 0.085, dark);
    piece('exit-lintel', 0, (height + 2.2) / 2, front, 1.64, height - 2.2, 0.16, accent);
    piece('entry-mat', 0, 0.012, front - 0.78, 1.55, 0.024, 1, accent);
    for (const z of [-depth / 3, 0, depth / 3]) {
      piece('ceiling-diffuser', 0, height - 0.03, z, width * 0.64, 0.06, 0.23, 0xffecd5, { glow: true });
    }
    piece('service-sign', 0, 2.5, -front + 0.15, 2.35, 0.28, 0.09, accent, { glow: true });
    piece('counter-shadow', 0, 0.009, counterZ, 4.03, 0.018, 0.99, dark);
    piece('counter', 0, 0.48, counterZ, 3.8, 0.96, 0.82, accent, { solid: true });
    piece('counter-top', 0, 1, counterZ, 3.9, 0.08, 0.88, light);
    piece('counter-trim', 0, 0.81, counterZ + 0.419, 3.78, 0.045, 0.02, light);
    scene.add(new THREE.HemisphereLight(0xffecd6, 0x8b9fb8, 2.15));
  }

  function buildFixtures() {
    const { kind } = venue;
    if (kind === 'dealership') {
      for (const [index, vehicleId] of venue.displayKinds.entries()) {
        const model = createVehicleModel(vehicleId);
        models.push(model);
        const { width: carWidth, length } = vehicleSpec(vehicleId).dimensions;
        const x = index === 0 ? -3.12 : 3.12, yaw = index === 0 ? 0.14 : -0.14;
        piece('showcase-plinth', x, 0.044, 0.5, carWidth + 0.45, 0.088, length + 0.45, dark, { solid: true, yaw });
        model.root.position.set(x, 0.088, 0.5);
        model.root.rotation.y = yaw;
        root.add(model.root);
      }
      return;
    }
    if (kind === 'fashion' || kind === 'barber') {
      piece('mirror-frame', -1.25, 1.84, -depth / 2 + 0.13, 1.22, 1.33, 0.1, accent);
      piece('mirror-pane', -1.25, 1.84, -depth / 2 + 0.19, 1.08, 1.19, 0.02, 0xb1c9d4);
    }
    if (kind === 'fashion') {
      piece('rail-base', width / 2 - 0.56, 0.15, 0.4, 0.65, 0.3, 2.7, dark, { solid: true });
      piece('clothes-rail', width / 2 - 0.56, 1.58, 0.4, 0.063, 0.063, 2.7, light);
      for (const [i, color] of [0xaf4c65, 0x406790, 0xe3b45d, 0x799a80, 0x785e97].entries()) {
        const z = -0.52 + i * 0.46;
        piece('hanger', width / 2 - 0.56, 1.48, z, 0.46, 0.045, 0.04, light);
        piece('display-shirt', width / 2 - 0.56, 1.14, z, 0.49, 0.6, 0.08, color);
      }
    } else if (kind === 'barber') {
      // The barber station denotes the usable seat. The player can approach it
      // from its open side while the pedestal sits just beyond the station.
      const chair = venue.stations[0].position;
      piece('barber-pedestal', chair.x, 0.22, chair.z + 0.67, 0.65, 0.44, 0.65, dark, { geometry: round });
      piece('barber-seat', chair.x, 0.51, chair.z + 0.67, 0.73, 0.16, 0.65, accent, { solid: true });
      piece('barber-back', chair.x, 0.85, chair.z + 0.96, 0.7, 0.58, 0.13, accent);
      for (const x of [chair.x - 0.4, chair.x + 0.4]) {
        piece('chair-armrest', x, 0.74, chair.z + 0.67, 0.09, 0.09, 0.54, dark);
      }
      for (const y of [1.46, 1.84]) {
        piece('towel-shelf', 2.8, y, -1.05, 0.42, 0.11, 1.1, light);
        piece('folded-towel', 2.8, y + 0.12, -1.05, 0.31, 0.13, 0.46, accent);
      }
    } else {
      for (let i = 0; i < 5; i++) {
        const x = -1.66 + i * 0.28;
        if (kind === 'tea') {
          piece('tea-cup', x, 1.14, counterZ, 0.16, 0.2, 0.16, i % 2 ? 0xdbc795 : 0xc69263, { geometry: round });
          piece('cup-seal', x, 1.248, counterZ, 0.17, 0.018, 0.17, light, { geometry: round });
        } else {
          piece('noodle-bowl', x, 1.095, counterZ, 0.23, 0.11, 0.23, light, { geometry: round });
          piece('bowl-broth', x, 1.153, counterZ, 0.18, 0.013, 0.18, 0xc58e4b, { geometry: round });
        }
      }
      piece('pickup-tray', 1.25, 1.052, counterZ, 0.76, 0.028, 0.53, dark);
      const tableX = width / 2 - 0.92;
      piece('side-table', tableX, 0.73, 0.9, 0.94, 0.12, 1.6, light, { solid: true });
      piece('table-leg', tableX, 0.33, 0.9, 0.21, 0.66, 0.21, dark);
    }
  }

  function buildMultiRoomFixture(fixture, cx, cz, solid) {
    const kind = fixture.kind || '';
    const fw = fixture.width;
    const fd = fixture.depth;
    const fh = fixture.height;
    const baseName = `fixture-${fixture.id}`;

    if (/bed/i.test(kind) && !/shampoo/i.test(kind)) {
      const frameH = Math.min(0.28, fh * 0.42);
      const mattressH = Math.min(0.22, fh * 0.34);
      piece(baseName, cx, frameH / 2, cz, fw, frameH, fd, 0x7c593c, { solid });
      piece(`${baseName}-mattress`, cx, frameH + mattressH / 2, cz, fw * 0.94, mattressH, fd * 0.94, 0xf2ece1);
      piece(`${baseName}-pillow`, cx, frameH + mattressH + 0.06, cz - fd * 0.32, fw * 0.72, 0.12, fd * 0.2, 0xdce4ea);
      piece(`${baseName}-headboard`, cx, Math.min(fh, 0.92) / 2, cz - fd * 0.46, fw, Math.min(fh, 0.92), Math.min(0.1, fd * 0.12), 0x5f422b);
      return;
    }

    if (/sofa|bench|lounge|seating/i.test(kind)) {
      const seatH = Math.min(0.42, fh * 0.52);
      piece(baseName, cx, seatH / 2, cz, fw, seatH, fd, 0x6f7b85, { solid });
      piece(`${baseName}-cushion`, cx, seatH + 0.05, cz, fw * 0.92, 0.1, fd * 0.86, 0x9aa6b0);
      if (fh > 0.55) {
        const backH = Math.max(0.24, fh - seatH);
        piece(`${baseName}-back`, cx, seatH + backH / 2, cz - fd * 0.38, fw * 0.96, backH, Math.min(0.22, fd * 0.25), 0x5c6770);
      }
      return;
    }

    if (/noodle|broth|wok|stove|pickles|oden/i.test(kind)) {
      const bodyH = Math.min(0.86, fh * 0.88);
      piece(baseName, cx, bodyH / 2, cz, fw, bodyH, fd, 0x9ba3aa, { solid });
      piece(`${baseName}-top`, cx, bodyH + 0.03, cz, fw + 0.04, 0.06, fd + 0.04, 0xd8dfe3);
      if (/pickles/i.test(kind)) {
        const jarColors = [0xc9422b, 0x7b9644, 0xd8a846, 0x9e3422];
        for (let i = 0; i < 4; i++) {
          const ox = cx + (-0.33 + i * 0.22) * fw;
          piece(`${baseName}-jar-${i}`, ox, bodyH + 0.15, cz, Math.min(0.22, fw * 0.16), 0.18, Math.min(0.22, fd * 0.36), jarColors[i], { geometry: round ?? cube });
        }
      } else {
        piece(`${baseName}-well-l`, cx - fw * 0.22, bodyH + 0.08, cz, Math.min(0.38, fw * 0.3), 0.1, Math.min(0.38, fd * 0.52), 0x454a50, { geometry: round ?? cube });
        piece(`${baseName}-well-r`, cx + fw * 0.22, bodyH + 0.08, cz, Math.min(0.38, fw * 0.3), 0.1, Math.min(0.38, fd * 0.52), 0x454a50, { geometry: round ?? cube });
      }
      return;
    }

    if (/tea-extractor|cream-whipper|pos|espresso|concierge|counter|pass|island|reception|bar/i.test(kind)) {
      const bodyH = Math.min(0.96, fh * 0.86);
      piece(baseName, cx, bodyH / 2, cz, fw, bodyH, fd, accent, { solid });
      piece(`${baseName}-top`, cx, bodyH + 0.035, cz, fw + 0.04, 0.07, fd + 0.04, light);
      if (/tea-extractor|espresso|cream-whipper/i.test(kind)) {
        piece(`${baseName}-machine`, cx - fw * 0.2, bodyH + 0.24, cz, Math.min(0.45, fw * 0.32), 0.34, Math.min(0.36, fd * 0.52), 0xc9d0d6);
        piece(`${baseName}-urn`, cx + fw * 0.22, bodyH + 0.22, cz, Math.min(0.24, fw * 0.2), 0.3, Math.min(0.24, fd * 0.36), 0x4c372b, { geometry: round ?? cube });
      } else if (/pos|reception|concierge/i.test(kind)) {
        piece(`${baseName}-screen`, cx, bodyH + 0.22, cz, Math.min(0.42, fw * 0.28), 0.28, 0.08, 0x262c33);
      }
      return;
    }

    if (/gondola|rack|shelf|cooler|fridge|wardrobe|cabinet|bookcase|sterilizer|washer|closet|wine/i.test(kind)) {
      const isCooler = /cooler|fridge|wine|glass-wardrobe/i.test(kind);
      const bodyColor = isCooler ? 0xdbe3e8 : 0x8f6b4a;
      piece(baseName, cx, fh / 2, cz, fw, fh, fd, bodyColor, { solid });
      if (isCooler) {
        piece(`${baseName}-glass`, cx, fh * 0.52, cz, fw * 0.94, fh * 0.84, fd + 0.02, 0x9ec4d4);
      } else {
        piece(`${baseName}-goods-1`, cx, fh * 0.35, cz, fw + 0.02, 0.14, fd * 0.9, 0xd98a4a);
        piece(`${baseName}-goods-2`, cx, fh * 0.68, cz, fw + 0.02, 0.14, fd * 0.9, 0x5c8f79);
      }
      return;
    }

    if (/table|desk|dining|workstation|ledge|planter/i.test(kind)) {
      const topY = Math.max(0.45, fh);
      piece(baseName, cx, topY - 0.04, cz, fw, 0.08, fd, 0xb88b5a, { solid });
      piece(`${baseName}-leg`, cx, (topY - 0.08) / 2, cz, Math.min(0.32, fw * 0.4), topY - 0.08, Math.min(0.32, fd * 0.4), 0x574334);
      return;
    }

    if (/washbasin|vanity|toilet|shower|tub/i.test(kind)) {
      piece(baseName, cx, fh * 0.36, cz, fw, fh * 0.72, fd, 0xebeef0, { solid });
      if (/shower/i.test(kind)) {
        piece(`${baseName}-glass`, cx, fh * 0.52, cz, fw * 0.92, fh * 0.92, fd * 0.92, 0xb9d4de);
      } else if (/vanity|washbasin/i.test(kind)) {
        piece(`${baseName}-mirror`, cx, fh + 0.45, cz, fw * 0.82, 0.72, 0.06, 0xb5ced9);
      }
      return;
    }

    if (/barber-station|shampoo|elevator|speed-gate|dispatch/i.test(kind)) {
      const color = /elevator|speed-gate|dispatch/i.test(kind) ? 0x7c8691 : 0x3b444c;
      piece(baseName, cx, fh / 2, cz, fw, fh, fd, color, { solid });
      piece(`${baseName}-trim`, cx, Math.min(fh * 0.65, 1.35), cz, fw * 0.82, Math.min(fh * 0.5, 0.95), fd + 0.02, 0xb9cdd6);
      return;
    }

    piece(baseName, cx, fh / 2, cz, fw, fh, fd, 0x9b8672, { solid });
    piece(`${baseName}-cap`, cx, fh + 0.02, cz, fw * 0.96, 0.04, fd * 0.96, light);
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
    const extWallColor = dark;
    const intWallColor = 0xd9d2c5;

    // 1. Per-room distinct floor finish, ceiling slab, and soft emissive light strip
    for (const room of layout.rooms) {
      const rw = room.bounds.width;
      const rd = room.bounds.depth;
      const rh = room.floorHeightM;
      const cx = toLocalX(room.bounds.x + rw / 2);
      const cz = toLocalZ(room.bounds.z + rd / 2);
      const floorColor = resolveRoomFloorColor(room);

      piece(`room-floor-${room.id}`, cx, -0.09, cz, rw + 0.02, 0.18, rd + 0.02, floorColor);
      piece(`room-ceiling-${room.id}`, cx, rh + 0.08, cz, rw + 0.04, 0.16, rd + 0.04, 0xf2eee6);

      const stripW = Math.max(0.42, Math.min(rw * 0.56, 3.2));
      const stripD = Math.max(0.16, Math.min(rd * 0.12, 0.28));
      piece(`room-light-strip-${room.id}`, cx, rh - 0.03, cz, stripW, 0.05, stripD, 0xffeed8, { glow: true });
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
          if (line.axis === 'x') {
            piece(name, toLocalX(mid), wallH / 2, toLocalZ(line.coord), segLen, wallH, thick, wallColor, { solid: true });
          } else {
            piece(name, toLocalX(line.coord), wallH / 2, toLocalZ(mid), thick, wallH, segLen, wallColor, { solid: true });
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

          const opMid = (opStart + opEnd) / 2;
          const lintelH = Math.max(0.08, wallH - op.heightM);
          if (line.axis === 'x') {
            piece(`lintel-${op.id}`, toLocalX(opMid), op.heightM + lintelH / 2, toLocalZ(line.coord), actualW, lintelH, thick, wallColor);
            piece(`jamb-a-${op.id}`, toLocalX(opStart + 0.03), op.heightM / 2, toLocalZ(line.coord), 0.06, op.heightM, thick + 0.02, accent);
            piece(`jamb-b-${op.id}`, toLocalX(opEnd - 0.03), op.heightM / 2, toLocalZ(line.coord), 0.06, op.heightM, thick + 0.02, accent);
          } else {
            piece(`lintel-${op.id}`, toLocalX(line.coord), op.heightM + lintelH / 2, toLocalZ(opMid), thick, lintelH, actualW, wallColor);
            piece(`jamb-a-${op.id}`, toLocalX(line.coord), op.heightM / 2, toLocalZ(opStart + 0.03), thick + 0.02, op.heightM, 0.06, accent);
            piece(`jamb-b-${op.id}`, toLocalX(line.coord), op.heightM / 2, toLocalZ(opEnd - 0.03), thick + 0.02, op.heightM, 0.06, accent);
          }

          if (isExt) {
            if (line.axis === 'x') {
              piece('exit-door', toLocalX(opMid), op.heightM / 2, toLocalZ(line.coord), actualW, op.heightM, thick, light, { solid: true });
              const matOffset = op.edge === 'north' ? 0.55 : -0.55;
              piece('entry-mat', toLocalX(opMid), 0.012, toLocalZ(line.coord) + matOffset, Math.min(actualW, 1.35), 0.024, 0.72, accent);
            } else {
              piece('exit-door', toLocalX(line.coord), op.heightM / 2, toLocalZ(opMid), thick, op.heightM, actualW, light, { solid: true });
              const matOffset = op.edge === 'west' ? 0.55 : -0.55;
              piece('entry-mat', toLocalX(line.coord) + matOffset, 0.012, toLocalZ(opMid), 0.72, 0.024, Math.min(actualW, 1.35), accent);
            }
          } else {
            if (line.axis === 'x') {
              piece(`threshold-${op.id}`, toLocalX(opMid), 0.008, toLocalZ(line.coord), actualW, 0.016, thick + 0.04, 0x8f7c66);
            } else {
              piece(`threshold-${op.id}`, toLocalX(line.coord), 0.008, toLocalZ(opMid), thick + 0.04, 0.016, actualW, 0x8f7c66);
            }
          }

          cursor = opEnd;
        }

        placeWallSegment(cursor, span.end);
      }
    }

    // 4. Exterior windows (visual frames & glazing on inner face of exterior walls)
    for (const win of layout.windows ?? []) {
      const wy = win.sillHeightM + win.heightM / 2;
      const offset = extThick / 2 + 0.02;
      if (win.edge === 'north' || win.edge === 'south') {
        const wz = toLocalZ(win.z) + (win.edge === 'north' ? offset : -offset);
        piece(`window-frame-${win.id}`, toLocalX(win.x), wy, wz, win.widthM + 0.08, win.heightM + 0.08, 0.03, accent);
        piece(`window-pane-${win.id}`, toLocalX(win.x), wy, wz + (win.edge === 'north' ? 0.015 : -0.015), win.widthM, win.heightM, 0.02, 0xb8d8e6, { glow: true });
      } else {
        const wx = toLocalX(win.x) + (win.edge === 'west' ? offset : -offset);
        piece(`window-frame-${win.id}`, wx, wy, toLocalZ(win.z), 0.03, win.heightM + 0.08, win.widthM + 0.08, accent);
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

    // 6. Soft ambient lighting only (strictly 0 PointLight)
    scene.add(new THREE.HemisphereLight(0xfff1dc, 0x8a9cb0, 1.95));
    scene.add(new THREE.AmbientLight(0xfff6ea, 0.35));
  }

  function buildClerk() {
    if (!venue.clerk) return;
    const parent = actor;
    const { x, y, z } = venue.clerk.position;
    actor.position.set(x, y, z);
    root.add(actor);
    piece('clerk-shirt', 0, 1.05, 0, 0.48, 0.62, 0.28, accent, { parent });
    piece('clerk-apron', 0, 0.93, 0.153, 0.37, 0.58, 0.035, light, { parent });
    piece('clerk-head', 0, 1.53, 0, 0.29, 0.32, 0.26, 0xd89a73, { parent });
    piece('clerk-hair', 0, 1.71, -0.018, 0.32, 0.12, 0.3, 0x2d2324, { parent });
    for (const x of [-0.125, 0.125]) {
      piece('clerk-leg', x, 0.38, 0, 0.19, 0.75, 0.21, dark, { parent });
      piece('clerk-shoe', x, 0.055, 0.04, 0.2, 0.11, 0.29, 0x242328, { parent });
    }
    arm.position.set(0.3, 1.29, 0);
    actor.add(arm);
    piece('clerk-arm', 0, -0.24, 0, 0.13, 0.49, 0.13, 0xd89a73, { parent: arm });
    piece('clerk-other-arm', -0.31, 1.02, 0, 0.13, 0.49, 0.13, 0xd89a73, { parent });
    addCollider('clerk', x, z, 0.62, 0.44);
  }

  function getStation(id) {
    return disposed ? null : venue.stations.find(station => station.id === id) ?? null;
  }

  function findStation(position) {
    if (disposed || !hasXZ(position)) return null;
    return venue.stations.find(station => distance(station.position, position) <= station.radius) ?? null;
  }

  function update(dt, playerPosition, { serving = false } = {}) {
    if (disposed || !venue.clerk) return;
    const nextTime = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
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

  function dispose() {
    if (disposed) return;
    disposed = true;
    root.removeFromParent();
    root.clear();
    scene.clear();
    actor.clear();
    arm.clear();
    // Each model owns its own geometry, materials and any textures it created.
    for (const model of models.splice(0)) model?.dispose?.();
    cube.dispose();
    round?.dispose();
    for (const material of materials.values()) material.dispose();
    materials.clear();
  }

  try {
    if (venue.roomLayout) {
      buildMultiRoomLayout();
    } else {
      buildRoom();
      buildFixtures();
    }
    buildClerk();
    scene.traverse(node => {
      if (node.isPointLight) throw new Error('A venue cannot contain local point lights');
      node.userData.renderDomain = domain;
    });
  } catch (error) {
    dispose();
    throw error;
  }

  return Object.freeze({
    venueId: resolvedVenueId, scene, root, entrance, colliders: Object.freeze(colliders), stations: venue.stations,
    roomLayout: venue.roomLayout ?? null,
    get clerkState() { return clerkState; },
    get disposed() { return disposed; },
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
    cooldownUntil = now() + doorCooldownMs;
    state = 'inside';
    return { ...position };
  }

  function moveIndoor(delta, radius) {
    if (state !== 'inside') return null;
    position = instance.resolveIndoorMove(position, delta, radius);
    if (token && instance.findStation(position)?.id !== token.stationId) token = null;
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

  function exit({ active = false } = {}) {
    if (state !== 'inside' || active !== true || now() < cooldownUntil
      || distance(position, instance.entrance) > 1.4) return null;
    state = 'returning';
    token = null;
    const history = verifiedReturns.get(venue.portalId) ?? [];
    const candidates = [
      original, ...venue.outdoorReturnPoints,
      ...[...history].sort((a, b) => distance(a, venue.door) - distance(b, venue.door)),
    ];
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

  return Object.freeze({
    get state() { return state; },
    get instance() { return instance; },
    get position() { return position && { ...position }; },
    beginEnter, completeEnter, cancelEnter, exit, moveIndoor, update,
    issueServiceToken, validateServiceToken, dispose,
  });
}
