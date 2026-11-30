import * as THREE from 'three';
import { createPlanarIndex } from './planar-index.mjs';
import { activityFalloff } from './regional-ambience.mjs';

const PRESETS = { low: [24, 140], medium: [56, 240], high: [96, 360] };
const EPS = 1e-5;
const SEAM_EPS = .001;
const PAINTS = [0x9ba4aa, 0x263440, 0xe1dfd4, 0x456276, 0x803a32, 0x61645f];
const DECORATION = { decorativeVisual: true, estimated: true };

export function resolveTrafficLanes(road) {
  const reject = reason => ({ lanes: [], reason });
  const tags = road.sourceTags ?? {};
  const kind = road.kind ?? tags.highway;
  if (!/^(trunk|primary|secondary|tertiary)(_link)?$/.test(kind) || road.areaSpine ||
      (road.tunnel && road.tunnel !== 'no') || (tags.tunnel != null && tags.tunnel !== 'no') ||
      tags.highway === 'construction' || tags.construction != null) return reject('road-kind');
  const values = name => tags[name] ?? road[name];
  const access = values('motor_vehicle') ?? values('access');
  if (access != null && !['yes', 'designated', 'permissive'].includes(access)) return reject('motor-access');
  const band = road.crossSection?.bands.find(b => b.role === 'carriageway');
  if (!band || ![band.min, band.max].every(Number.isFinite) || band.max <= band.min) return reject('carriageway');
  const directionTag = values('oneway');
  const direction = directionTag == null ? 0 : ({
    yes: 1, 1: 1, true: 1, '-1': -1, no: 0, 0: 0, false: 0,
  })[String(directionTag)];
  if (!Number.isInteger(direction) || (directionTag == null &&
      (kind.endsWith('_link') || ['roundabout', 'circular'].includes(tags.junction) ||
       tags['oneway:conditional'] != null))) return reject('direction');

  const laneTags = ['lanes', 'lanes:forward', 'lanes:backward', 'lanes:both_ways'].map(values);
  if (laneTags.some(n => n != null && !/^\d+$/.test(String(n)))) return reject('lane-count');
  let [total, forward, backward, centre] = laneTags.map(n => n == null ? null : Number(n));
  if (total === 0 || [total, forward, backward, centre].some(n => n != null && !Number.isSafeInteger(n))) return reject('lane-count');
  if (direction) {
    if (centre || (direction === 1 ? backward : forward)) return reject('lane-direction-conflict');
    const count = (direction === 1 ? forward : backward) ?? total ?? 1;
    forward = direction === 1 ? count : 0;
    backward = direction === -1 ? count : 0;
    centre = 0;
  } else {
    centre ??= forward == null && backward == null && total != null ? total % 2 : 0;
    const open = total == null ? null : total - centre;
    if (forward == null && backward == null) forward = backward = open == null ? 1 : open / 2;
    else {
      forward ??= open == null ? 1 : open - backward;
      backward ??= open == null ? 1 : open - forward;
    }
    if (!Number.isInteger(forward) || !Number.isInteger(backward) || forward < 1 || backward < 1) return reject('lane-direction-conflict');
  }
  const count = forward + backward + centre;
  if (count < 1 || (total != null && total !== count)) return reject('lane-count-conflict');
  const width = (band.max - band.min - .3) / count;
  if (width < 2.75 - EPS) return reject('lane-width');
  const lanes = [];
  for (let i = 0; i < backward; i++) lanes.push({ direction: -1, index: i, width, offset: band.min + .15 + (i + .5) * width });
  for (let i = 0; i < forward; i++) lanes.push({ direction: 1, index: i, width, offset: band.max - .15 - (i + .5) * width });
  return { lanes, basis: directionTag == null || laneTags.every(n => n == null) ? 'visual-estimate' : 'source-tags' };
}

const bounds = points => ({
  minX: Math.min(...points.map(p => p.x)), maxX: Math.max(...points.map(p => p.x)),
  minZ: Math.min(...points.map(p => p.z)), maxZ: Math.max(...points.map(p => p.z)),
});
const lerp = (a, b, t) => a + (b - a) * t;

// Clip an affine coordinate against a half-space.
function clip(span, a, b) {
  if (a < 0 && b < 0) return false;
  if (a < 0) span[0] = Math.max(span[0], a / (a - b));
  if (b < 0) span[1] = Math.min(span[1], a / (a - b));
  return span[0] < span[1];
}

function topTriangles(geometry) {
  const { index, attributes: { position } } = geometry;
  const triangles = [];
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    const vertices = [i, i + 1, i + 2].map(j => {
      const k = index ? index.getX(j) : j;
      return { x: position.getX(k), y: position.getY(k), z: position.getZ(k) };
    });
    const [a, b, c] = vertices;
    const det = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
    if (Math.abs(det) < 1e-10) continue;
    triangles.push({ vertices, weights(p) {
      const u = ((p.x - a.x) * (c.z - a.z) - (p.z - a.z) * (c.x - a.x)) / det;
      const v = ((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x)) / det;
      return [1 - u - v, u, v];
    } });
  }
  return createPlanarIndex(triangles, t => bounds(t.vertices));
}

export function compileTrafficRoad(entry, road, topGeometry) {
  const resolved = resolveTrafficLanes(road);
  const sourceKey = road.sourceKey ?? (!road.authored && road.id != null && String(road.id).trim() ? 'way/' + road.id : null);
  const { stations, frames, points, sourceLength } = road;
  if (resolved.reason) return resolved;
  if (typeof sourceKey !== 'string' || !sourceKey.trim() || !Number.isFinite(sourceLength) || sourceLength <= 0 ||
      points?.length < 2 || !points || stations?.length !== points.length || frames?.length !== points.length ||
      stations.some((s, i) => !Number.isFinite(s) || s < 0 || s > sourceLength + SEAM_EPS || (i > 0 && s <= stations[i - 1])) ||
      points.some(p => ![p.x, p.z].every(Number.isFinite)) ||
      frames.some(f => !Array.isArray(f) || ![f[0], f[1]].every(Number.isFinite))) {
    return { lanes: [], reason: 'source-stations' };
  }
  const surface = topTriangles(topGeometry);
  const { originX: ox = 0, originZ: oz = 0, terrain } = entry;
  const size = terrain?.size ?? Infinity;
  const lanes = resolved.lanes.map(lane => {
    const path = points.map((p, i) => ({
      x: p.x - ox + frames[i][0] * lane.offset, z: p.z - oz + frames[i][1] * lane.offset,
    }));
    const pieces = [];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], box = bounds([a, b]);
      const owned = [0, 1];
      if (!clip(owned, a.x, b.x) || !clip(owned, a.z, b.z) ||
          Math.min(a.x, b.x) >= size || Math.min(a.z, b.z) >= size ||
          !clip(owned, size - a.x, size - b.x) || !clip(owned, size - a.z, size - b.z)) continue;
      for (const tri of surface.query(box.minX, box.minZ, box.maxX, box.maxZ)) {
        const wa = tri.weights(a), wb = tri.weights(b);
        const span = [...owned];
        if (!wa.every((w, j) => clip(span, w + 1e-8, wb[j] + 1e-8))) continue;
        const point = t => ({
          x: ox + lerp(a.x, b.x, t), z: oz + lerp(a.z, b.z, t),
          y: tri.vertices.reduce((sum, p, j) => sum + p.y * lerp(wa[j], wb[j], t), 0),
          s: lerp(stations[i - 1], stations[i], t),
        });
        const start = point(span[0]), end = point(span[1]);
        if (end.s - start.s > EPS) pieces.push({ start, end });
      }
    }
    return { ...lane, pieces, key: JSON.stringify([sourceKey, lane.direction, lane.index]) };
  }).filter(lane => lane.pieces.length);
  return { sourceKey, lanes, basis: resolved.basis, reason: lanes.length ? null : 'no-supported-surface' };
}

function hash(key) {
  let value = 2166136261;
  for (let i = 0; i < key.length; i++) value = Math.imul(value ^ key.charCodeAt(i), 16777619);
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d);
  value ^= value >>> 15;
  return (value >>> 0) / 4294967296;
}

function pointAt(piece, s) {
  const { start: a, end: b } = piece;
  const t = (s - a.s) / (b.s - a.s);
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

function vehiclePose(lane, piece, s, overhang, halfAxle) {
  const { pieces, direction } = lane;
  const lo = s - overhang, hi = s + overhang;
  let left = 0, right = pieces.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (lane.maxEnd[mid] <= lo) left = mid + 1;
    else right = mid;
  }
  const covering = [];
  for (let i = left; i < pieces.length && pieces[i].start.s < hi; i++) {
    if (pieces[i].end.s > lo) covering.push(pieces[i]);
  }
  let end = lo;
  let previous = null;
  for (const p of covering) {
    if (p.start.s > end + SEAM_EPS) return null;
    if (p.end.s <= end) continue;
    if (previous && Math.abs(p.start.s - end) <= SEAM_EPS &&
        Math.abs(pointAt(previous, end).y - pointAt(p, end).y) > .05) return null;
    end = p.end.s;
    previous = p;
  }
  if (end < hi - EPS) return null;
  const at = station => {
    const p = covering.find(p => station >= p.start.s - EPS && station <= p.end.s + EPS);
    return p ? pointAt(p, station) : null;
  };
  const front = at(s + halfAxle * direction), rear = at(s - halfAxle * direction);
  if (!front || !rear) return null;
  const dx = front.x - rear.x, dy = front.y - rear.y, dz = front.z - rear.z;
  const horizontal = Math.hypot(dx, dz);
  if (horizontal < halfAxle) return null;
  const position = pointAt(piece, s);
  const y = (front.y + rear.y) / 2;
  for (const p of covering) {
    for (const station of [Math.max(lo, p.start.s), Math.min(hi, p.end.s)]) {
      const q = pointAt(p, station), x = q.x - position.x, z = q.z - position.z;
      if (Math.abs(q.y - y - dy * (x * dx + z * dz) / (horizontal * horizontal)) > .08 ||
          Math.abs(x * dz - z * dx) / horizontal > .3) return null;
    }
  }
  return { ...position, y, yaw: Math.atan2(dx, dz), pitch: Math.atan2(dy, horizontal) };
}

function lightPair() {
  const box = new THREE.BoxGeometry(.24, 1, 1);
  const positions = box.toNonIndexed();
  box.dispose();
  const vertices = [];
  const source = positions.attributes.position;
  for (const side of [-1, 1]) for (let i = 0; i < source.count; i++) {
    vertices.push(source.getX(i) + side * .34, source.getY(i), source.getZ(i));
  }
  positions.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function createTrafficSystem({ worldRoot, quality = 'medium', enabled = true }) {
  const owners = new Map();
  const root = new THREE.Group();
  root.name = 'traffic';
  root.userData = { ...DECORATION };
  if (enabled) worldRoot.add(root);
  const meshes = enabled ? ['body', 'cabin', 'headlights', 'taillights'].map((role, i) => {
    const glow = i === 2 ? 0xffdcaa : 0xff3030;
    const material = i < 2 ? new THREE.MeshLambertMaterial({ color: i ? 0x344657 : 0xffffff }) :
      new THREE.MeshLambertMaterial({ color: glow, emissive: glow, emissiveIntensity: 1.25 });
    const mesh = new THREE.InstancedMesh(i < 2 ? new THREE.BoxGeometry() : lightPair(), material, PRESETS.high[0]);
    mesh.name = 'traffic-' + role;
    mesh.userData = { ...DECORATION };
    mesh.raycast = () => {};
    mesh.castShadow = false;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (i === 0) {
      mesh.setColorAt(0, new THREE.Color(0xffffff));
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    mesh.count = 0;
    mesh.visible = i < 2;
    root.add(mesh);
    return mesh;
  }) : [];
  const body = new THREE.Object3D(), part = new THREE.Object3D(), matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const coordinates = new Float64Array(PRESETS.high[0] * 3);
  const contacts = new Float64Array(PRESETS.high[0] * 7);
  let vehicleCount = 0;
  let disposed = false, time = 0, mode = 'day', dirty = true;
  let spatialIndex = null, rejections = {}, counts = {};
  function clear() {
    vehicleCount = 0;
    for (const mesh of meshes) mesh.count = 0;
    counts = {};
  }
  function register(key, roads) {
    if (disposed || !enabled) return;
    owners.set(key, roads);
    dirty = true;
    clear();
  }
  function unregister(key) {
    if (!owners.delete(key)) return;
    spatialIndex = null;
    dirty = true;
    clear();
  }
  function rebuild() {
    const lanes = new Map();
    rejections = {};
    for (const key of [...owners.keys()].sort()) for (const road of owners.get(key)) {
      if (road.reason) rejections[road.reason] = (rejections[road.reason] ?? 0) + 1;
      for (const lane of road.lanes) {
        if (!lanes.has(lane.key)) lanes.set(lane.key, { ...lane, pieces: [] });
        for (const piece of lane.pieces) lanes.get(lane.key).pieces.push(piece);
      }
    }
    const indexed = [];
    for (const lane of lanes.values()) {
      lane.pieces.sort((a, b) => a.start.s - b.start.s || a.end.s - b.end.s);
      lane.spacing = 28 + hash(lane.key) * 14;
      lane.phase = lane.spacing * hash(lane.key + ':phase');
      let end = -Infinity;
      lane.maxEnd = lane.pieces.map(piece => end = Math.max(end, piece.end.s));
      for (const piece of lane.pieces) indexed.push({ lane, piece });
    }
    spatialIndex = createPlanarIndex(indexed, ({ piece }) => bounds([piece.start, piece.end]), { cellSize: 64 });
    dirty = false;
  }
  function setTime(value) {
    if (!['day', 'sunset', 'night'].includes(value)) return;
    mode = value;
    for (const mesh of meshes.slice(2)) {
      mesh.visible = mode !== 'day';
      mesh.material.emissiveIntensity = 1.25;
    }
  }
  function setLightingSample(sample) {
    mode = sample.time;
    for (let i=2;i<meshes.length;i++) {
      meshes[i].visible = true;
      meshes[i].material.emissiveIntensity = 1.25 * sample.glow.traffic;
    }
  }
  function sync({ cameraWorld, renderOriginX = 0, renderOriginZ = 0 }) {
    if (!enabled || disposed) return;
    if (dirty) rebuild();
    const [limit, range] = PRESETS[quality] ?? PRESETS.medium;
    const candidates = [], seen = new Set();
    const { x, z } = cameraWorld;
    for (const { lane, piece } of spatialIndex.query(x - range, z - range, x + range, z + range)) {
      const { start: a, end: b } = piece, { spacing } = lane;
      const phase = lane.phase + time * lane.direction * 9;
      for (let i = Math.ceil((a.s - phase) / spacing); phase + i * spacing < b.s; i++) {
        const id = lane.key + ':' + i;
        if (seen.has(id)) continue;
        const s = phase + i * spacing, p = pointAt(piece, s);
        const distance = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (distance > range ** 2) continue;
        seen.add(id);
        candidates.push({ id, s, lane, piece, distance });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
    root.position.set(renderOriginX, 0, renderOriginZ);
    clear();
    let count = 0;
    for (const { id, s, lane, piece } of candidates) {
      if (count >= limit) break;
      const pick = hash(id + ':type');
      const busPose = pick >= .96 && lane.width >= 3.2 && vehiclePose(lane, piece, s, 5.1, 2.8);
      const type = busPose ? 'bus' : pick >= .86 && pick < .96 ? 'taxi' : 'car';
      const pose = busPose || vehiclePose(lane, piece, s, 2.18, 1.36);
      if (!pose) continue;
      const bus = type === 'bus', width = bus ? 2.45 : 1.78, length = bus ? 10.1 : 4.25;
      const height = bus ? 2.24 : .8;
      body.position.set(pose.x - renderOriginX, pose.y + .018, pose.z - renderOriginZ);
      body.rotation.set(-pose.pitch, pose.yaw, 0, 'YXZ');
      body.updateMatrix();
      const place = (mesh, y, z, sx, sy, sz) => {
        part.position.set(0, y, z);
        part.scale.set(sx, sy, sz);
        part.updateMatrix();
        mesh.setMatrixAt(count, matrix.multiplyMatrices(body.matrix, part.matrix));
      };
      place(meshes[0], height / 2, 0, width, height, length);
      place(meshes[1], height + (bus ? .35 : .24), -.08, width * .84, bus ? .7 : .48, length * (bus ? .94 : .54));
      place(meshes[2], height * .56, length / 2, width, .19, .1);
      place(meshes[3], height * .56, -length / 2, width, .16, .1);
      meshes[0].setColorAt(count, color.setHex(type === 'taxi' ? 0xe5b635 :
        type === 'bus' ? 0x528478 : PAINTS[Math.floor(hash(id + ':paint') * PAINTS.length)]));
      counts[type] = (counts[type] ?? 0) + 1;
      coordinates[count * 3] = pose.x;
      coordinates[count * 3 + 1] = pose.y;
      coordinates[count * 3 + 2] = pose.z;
      const grade = Math.tan(pose.pitch);
      const offset = count * 7;
      contacts[offset] = pose.x;
      contacts[offset + 1] = pose.y;
      contacts[offset + 2] = pose.z;
      contacts[offset + 3] = pose.yaw;
      contacts[offset + 4] = width + 1.45;
      contacts[offset + 5] = length + 1.85;
      contacts[offset + 6] = grade;
      count++;
    }
    vehicleCount = count;
    for (const mesh of meshes) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    clear();
    root.removeFromParent();
    root.clear();
    for (const mesh of meshes) {
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    meshes.length = 0;
    owners.clear();
    spatialIndex = null;
    rejections = {};
  }
  return {
    register, unregister, sync, setTime, setLightingSample, dispose,
    forEachContact(visit) {
      for (let i = 0; i < vehicleCount * 7; i += 7) {
        const yaw = contacts[i + 3], grade = contacts[i + 6];
        visit(contacts[i], contacts[i + 1], contacts[i + 2], yaw, contacts[i + 4],
          contacts[i + 5], grade * Math.sin(yaw), grade * Math.cos(yaw));
      }
    },
    activityAt(x, y, z) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return 0;
      let activity = 0;
      for (let i = 0; i < vehicleCount * 3; i += 3) {
        activity += activityFalloff(coordinates[i] - x, coordinates[i + 1] - y, coordinates[i + 2] - z, 65, 8);
      }
      return Math.min(1, activity / 5);
    },
    setQuality(value) { if (value !== quality && Object.hasOwn(PRESETS, value)) { quality = value; clear(); } },
    update(dt) { if (!disposed && enabled && Number.isFinite(dt) && dt > 0) time += dt; },
    evidence: () => ({
      enabled, quality, mode, estimated: true, chunkCount: owners.size, vehicles: vehicleCount,
      drawCalls: meshes.filter(m => m.count && m.visible).length, counts: { ...counts }, rejections: { ...rejections },
    }),
  };
}
