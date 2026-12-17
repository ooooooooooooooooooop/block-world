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
};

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

export function createVenueInstance(THREE, { venueId, createVehicleModel = buildVehicleModel } = {}) {
  const venue = getVenue(venueId);
  if (!venue) throw new RangeError(`Unknown venue: ${venueId}`);
  const { width, depth, height, counterZ, entrance } = venue.interior;
  const [dark, light, accent] = palettes[venue.kind];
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
  const round = ['barber', 'tea', 'noodles'].includes(venue.kind)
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

  function buildClerk() {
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
    if (disposed) return;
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
    buildRoom();
    buildFixtures();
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
    venueId, scene, root, entrance, colliders: Object.freeze(colliders), stations: venue.stations,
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
  checkOutdoorSafe, canUsePortal = () => true, now = () => performance.now(),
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

  function beginEnter({ portalId, position: outdoorPosition, active = false } = {}) {
    if (disposed || state !== 'outside' || active !== true || now() < cooldownUntil) return null;
    const entry = portals.get(portalId);
    if (!isAtDoor(entry, outdoorPosition)) return null;
    const ticket = Object.freeze({ portalId, venueId: entry.id, generation: ++generation });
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
