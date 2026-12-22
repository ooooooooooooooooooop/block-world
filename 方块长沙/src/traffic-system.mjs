import * as THREE from 'three';
import {createVehicleModelBatch, VEHICLE_MODELS, vehicleParts} from './voxel-vehicles.mjs';
import {ACTOR_BODY} from './actor-motion.mjs';
import { createPlanarIndex } from './planar-index.mjs';
import { activityFalloff } from './regional-ambience.mjs';
import {intersectionSignalAxis,intersectionSignalPhase} from './eye-level-streetscape.mjs';
import {roadBridgeSection} from './road-sections.mjs';

const PRESETS = { low: [24, 140], medium: [56, 240], high: [96, 360] };
const EPS = 1e-5;
const SEAM_EPS = .001;
const PAINTS = [0xaec2ca, 0x25374c, 0xf1ece0, 0x408799, 0xb74637, 0x687f59];
const DECORATION = { decorativeVisual: true, estimated: true };
const POOL_OPACITY = { day: 0, sunset: .26, night: .46 };
const PRESET_MODE_HOURS = Object.freeze({ day: 12, sunset: 17.5, night: 21 });
const TRAFFIC_LIGHT_CLAMP = Object.freeze({
  headlightGlow: 1.25,
  taillightGlow: 1.2,
  cabinTintWarmth: 1.0,
  rainHaloScale: 1.4,
});
const ZERO_LIGHT_GRADE = Object.freeze({
  headlightGlow: 0,
  taillightGlow: 0,
  cabinTintWarmth: 0,
  rainHaloScale: 0,
});
const POOL_LIFT = .027;

function smoothstep01(edge0, edge1, x) {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function evaluateTrafficNightLightGrade(hour, weather = 'clear') {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) {
    return { ...ZERO_LIGHT_GRADE };
  }
  const h = ((hour % 24) + 24) % 24;
  let base = 0;
  if (h >= 8.5 && h <= 16.5) {
    base = 0;
  } else if (h > 16.5 && h < 20.0) {
    base = smoothstep01(16.5, 19.6, h);
  } else if (h >= 20.0 || h <= 5.0) {
    base = 1;
  } else {
    base = 1 - smoothstep01(5.0, 8.5, h);
  }
  if (base <= 0) {
    return { ...ZERO_LIGHT_GRADE };
  }
  const w = typeof weather === 'string' ? weather.trim().toLowerCase() : 'clear';
  const isStorm = w === 'storm';
  const isRain = w === 'rain' || isStorm;
  const isFog = w === 'fog' || w === 'mist';
  const headlightBoost = isStorm ? 1.18 : isRain ? 1.14 : isFog ? 1.12 : 1.0;
  const taillightBoost = isStorm ? 1.2 : isRain ? 1.16 : isFog ? 1.14 : 1.0;
  const haloBoost = isStorm ? 1.32 : isRain ? 1.24 : isFog ? 1.18 : 1.0;
  const eveningPeak = Math.exp(-(((h - 19.5) / 2.2) ** 2));
  return {
    headlightGlow: THREE.MathUtils.clamp(base * headlightBoost, 0, TRAFFIC_LIGHT_CLAMP.headlightGlow),
    taillightGlow: THREE.MathUtils.clamp(base * 0.92 * taillightBoost, 0, TRAFFIC_LIGHT_CLAMP.taillightGlow),
    cabinTintWarmth: THREE.MathUtils.clamp(base * (0.78 + 0.12 * eveningPeak), 0, TRAFFIC_LIGHT_CLAMP.cabinTintWarmth),
    rainHaloScale: THREE.MathUtils.clamp(base * haloBoost, 0, TRAFFIC_LIGHT_CLAMP.rainHaloScale),
  };
}
const SAME_LEVEL_TOLERANCE = .8;
const LANE_EDGE_CLEARANCE = .07;
const BRIDGE_EDGE_CLEARANCE = .14;
const BRIDGE_BUS_MIN_LANE_WIDTH = 3.25;
const BRIDGE_BUS_MIN_CARRIAGEWAY_WIDTH = 3.8;
const CRUISE_SPEED = 9, YIELD_LOOKAHEAD = 22, YIELD_CLEARANCE = 1.15;
const QUEUE_STOPPED_GAP = 2.8;
const MAX_STOPPED_QUEUE_PER_LANE = 4;
const BODY_LIFT = .018;
const VEHICLE_BOUNDS = Object.fromEntries(Object.keys(VEHICLE_MODELS).map(type=>{
  const parts=vehicleParts(type);
  return [type,{
    halfWidth:Math.max(...parts.map(p=>Math.abs(p.x)+p.sx/2)),
    halfLength:Math.max(...parts.map(p=>Math.abs(p.z)+p.sz/2)),
    height:Math.max(...parts.map(p=>p.y+p.sy/2)),
  }];
}));

export function inspectBridgeLaneClearance(lane, type = 'bus') {
  const bounds = VEHICLE_BOUNDS[type] ?? VEHICLE_BOUNDS.sedan;
  const isBridge = Boolean(lane?.isBridge);
  const laneWidth = Number(lane?.width) || 0;
  const carriagewayWidth = Number.isFinite(lane?.carriagewayWidth) ? lane.carriagewayWidth : laneWidth;
  const edgeClearance = isBridge ? BRIDGE_EDGE_CLEARANCE : LANE_EDGE_CLEARANCE;
  const lateralMargin = laneWidth / 2 - bounds.halfWidth - edgeClearance;
  const bridgeWidthOk = !isBridge || type !== 'bus'
    || (laneWidth >= BRIDGE_BUS_MIN_LANE_WIDTH && carriagewayWidth >= BRIDGE_BUS_MIN_CARRIAGEWAY_WIDTH);
  return {
    allowed: lateralMargin >= 0 && bridgeWidthOk,
    isBridge,
    laneWidth,
    carriagewayWidth,
    vehicleHalfWidth: bounds.halfWidth,
    edgeClearance,
    lateralMargin,
  };
}

function vehicleType(id, lane) {
  const pick=hash(id+':type');
  const busClearance = inspectBridgeLaneClearance(lane, 'bus');
  const busLane = /^(trunk|primary|secondary)$/.test(lane.roadKind) && busClearance.allowed;
  if(busLane && pick>=.91)return 'bus';
  return pick>= (busLane ? .81 : .86) && pick< (busLane ? .91 : .96)?'taxi':pick>=.61?'suv':'sedan';
}

function createHeadlightPools(capacity) {
  const geometry = new THREE.PlaneGeometry().rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true,
    polygonOffsetFactor: -1, polygonOffsetUnits: -2, toneMapped: false,
    uniforms: { strength: { value: 0 }, fadeRange: { value: new THREE.Vector2() },
      amber: { value: new THREE.Color(0xffb367) } },
    vertexShader: `
      varying vec2 poolUv;
      varying vec3 viewPosition;
      void main() {
        poolUv = vec2(uv.x, 1.0 - uv.y);
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        viewPosition = mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
      }`,
    fragmentShader: `
      uniform float strength;
      uniform vec2 fadeRange;
      uniform vec3 amber;
      varying vec2 poolUv;
      varying vec3 viewPosition;
      void main() {
        float t = poolUv.y;
        float x = abs(poolUv.x * 2.0 - 1.0);
        float beamCenter = mix(0.40, 0.32, t);
        float beamWidth = mix(0.20, 0.64, t);
        float beam = 1.0 - smoothstep(0.05, beamWidth, abs(x - beamCenter));
        float shape = beam * smoothstep(0.0, 0.19, t) * (1.0 - smoothstep(0.21, 1.0, t));
        float distanceFade = 1.0 - smoothstep(fadeRange.x, fadeRange.y, length(viewPosition));
        gl_FragColor = vec4(amber, strength * shape * distanceFade);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = 'traffic-headlight-pools';
  mesh.userData = { ...DECORATION };
  mesh.renderOrder = 1;
  mesh.raycast = () => {};
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.visible = false;
  return mesh;
}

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

function bounds(a,b,c=b) {
  return {minX:Math.min(a.x,b.x,c.x),maxX:Math.max(a.x,b.x,c.x),
    minZ:Math.min(a.z,b.z,c.z),maxZ:Math.max(a.z,b.z,c.z)};
}
const lerp = (a, b, t) => a + (b - a) * t;

// Clip an affine coordinate against a half-space.
function clip(span, a, b) {
  if (a < 0 && b < 0) return false;
  if (a < 0) span[0] = Math.max(span[0], a / (a - b));
  if (b < 0) span[1] = Math.min(span[1], a / (a - b));
  return span[0] < span[1];
}

// Index face offsets. The Three.js buffer already owns the vertices, so only
// the candidate currently being clipped needs transformed lane weights.
function topTriangles(geometry) {
  const {index,attributes:{position}}=geometry;
  const a={},b={},c={};
  function vertex(out,offset){
    const i=index?index.getX(offset):offset;
    out.x=position.getX(i);out.y=position.getY(i);out.z=position.getZ(i);
  }
  function read(offset){
    vertex(a,offset);vertex(b,offset+1);vertex(c,offset+2);
    return (b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
  }
  const offsets=[];
  for(let i=0;i<(index?.count??position.count);i+=3){
    if(Math.abs(read(i))>=1e-10)offsets.push(i);
  }
  const spatial=createPlanarIndex(offsets,offset=>{
    read(offset);
    return bounds(a,b,c);
  });
  function weights(out,p,det){
    const u=((p.x-a.x)*(c.z-a.z)-(p.z-a.z)*(c.x-a.x))/det;
    const v=((b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x))/det;
    out[0]=1-u-v;out[1]=u;out[2]=v;
  }
  return {query:spatial.query,read,weights,offsets,vertices:[a,b,c]};
}

export function compileTrafficRoad(entry, road, topGeometry) {
  const resolved = resolveTrafficLanes(road);
  const sourceKey = road.sourceKey ?? (!road.authored && road.id != null && String(road.id).trim() ? 'way/' + road.id : null);
  const { stations, frames, points, sourceLength } = road;
  const { originX: ox = 0, originZ: oz = 0, terrain } = entry;
  const band = road.crossSection?.bands.find(b=>b.role==='carriageway');
  const bridge = band && roadBridgeSection(road,band);
  const overhead = bridge || road.elevationMode==='elevated' ? [] : null;
  const surface = overhead || !resolved.reason ? topTriangles(topGeometry) : null;
  if (overhead) {
    for (const tri of surface.offsets) {
      surface.read(tri);
      const vertices=surface.vertices.map(({x,y,z})=>({x:x+ox,y,z:z+oz}));
      overhead.push({vertices,depth:bridge?.depth??0});
    }
  }
  if (resolved.reason) return {...resolved,overhead};
  if (typeof sourceKey !== 'string' || !sourceKey.trim() || !Number.isFinite(sourceLength) || sourceLength <= 0 ||
      points?.length < 2 || !points || stations?.length !== points.length || frames?.length !== points.length ||
      stations.some((s, i) => !Number.isFinite(s) || s < 0 || s > sourceLength + SEAM_EPS || (i > 0 && s <= stations[i - 1])) ||
      points.some(p => ![p.x, p.z].every(Number.isFinite)) ||
      frames.some(f => !Array.isArray(f) || ![f[0], f[1]].every(Number.isFinite))) {
    return { lanes: [], reason: 'source-stations', overhead };
  }
  const wa=new Float64Array(3),wb=new Float64Array(3);
  const size = terrain?.size ?? Infinity;
  const lanes = resolved.lanes.map(lane => {
    const path = points.map((p, i) => ({
      x: p.x - ox + frames[i][0] * lane.offset, z: p.z - oz + frames[i][1] * lane.offset,
    }));
    const pieces = [];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], box = bounds(a,b);
      const owned = [0, 1];
      if (!clip(owned, a.x, b.x) || !clip(owned, a.z, b.z) ||
          Math.min(a.x, b.x) >= size || Math.min(a.z, b.z) >= size ||
          !clip(owned, size - a.x, size - b.x) || !clip(owned, size - a.z, size - b.z)) continue;
      for (const tri of surface.query(box.minX, box.minZ, box.maxX, box.maxZ)) {
        const det=surface.read(tri);
        surface.weights(wa,a,det);surface.weights(wb,b,det);
        const span = [...owned];
        if (!wa.every((w, j) => clip(span, w + 1e-8, wb[j] + 1e-8))) continue;
        const point = t => ({
          x: ox + lerp(a.x, b.x, t), z: oz + lerp(a.z, b.z, t),
          y: surface.vertices.reduce((sum, p, j) => sum + p.y * lerp(wa[j], wb[j], t), 0),
          s: lerp(stations[i - 1], stations[i], t),
        });
        if (lerp(stations[i-1],stations[i],span[1])-lerp(stations[i-1],stations[i],span[0])>EPS)
          pieces.push({start:point(span[0]),end:point(span[1])});
      }
    }
    return { ...lane, roadKind: road.kind ?? road.sourceTags?.highway,
      isBridge: Boolean(bridge || road.elevationMode === 'elevated'),
      carriagewayWidth: band ? band.max - band.min : lane.width,
      pieces,
      key: JSON.stringify([sourceKey, lane.direction, lane.index]) };
  }).filter(lane => lane.pieces.length);
  return { sourceKey, lanes, overhead, basis: resolved.basis, reason: lanes.length ? null : 'no-supported-surface' };
}

import {trafficHash as hash} from './util/geom.mjs';

function pointAt(piece, s) {
  const { start: a, end: b } = piece;
  const t = (s - a.s) / (b.s - a.s);
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

function lanePiecesBetween(lane, lo, hi) {
  const { pieces, maxEnd } = lane;
  let left = 0, right = pieces.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (maxEnd[mid] <= lo) left = mid + 1;
    else right = mid;
  }
  const covering = [];
  for (let i = left; i < pieces.length && pieces[i].start.s < hi; i++) {
    if (pieces[i].end.s > lo) covering.push(pieces[i]);
  }
  return covering;
}

export function computeBrakingDistance(speed, decel = 3.0) {
  const v = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  const a = Number.isFinite(decel) && decel > 0.1 ? decel : 3.0;
  return (v * v) / (2 * a);
}

export function predictVehicleOccupancy(vehicle, horizonSec = 1.2, decel = 3.0) {
  if (!vehicle || ![vehicle.x, vehicle.z, vehicle.yaw, vehicle.halfLength, vehicle.halfWidth].every(Number.isFinite)) {
    return null;
  }
  const speed = Number.isFinite(vehicle.speed) ? Math.max(0, vehicle.speed) : 0;
  const horizon = Number.isFinite(horizonSec) ? Math.max(0, horizonSec) : 1.2;
  const brakingDistance = computeBrakingDistance(speed, decel);
  const forwardReach = speed > 0.15 ? Math.max(speed * horizon, brakingDistance) : 0;
  const sin = Math.sin(vehicle.yaw), cos = Math.cos(vehicle.yaw);
  const centerShift = forwardReach * 0.5;
  return {
    x: vehicle.x + sin * centerShift,
    z: vehicle.z + cos * centerShift,
    y: vehicle.y,
    roadY: vehicle.roadY ?? vehicle.y,
    grade: vehicle.grade ?? 0,
    yaw: vehicle.yaw,
    halfLength: vehicle.halfLength + centerShift,
    halfWidth: vehicle.halfWidth,
    minY: vehicle.minY,
    maxY: vehicle.maxY,
    speed,
    brakingDistance,
    forwardReach,
  };
}

export function vehicleObstaclePenetration(vehicle, x, z, y, radius = ACTOR_BODY.radius) {
  if (!vehicle || ![x, z, y, radius].every(Number.isFinite) || radius < 0) return 0;
  if (!(vehicle.minY < y + ACTOR_BODY.height && vehicle.maxY > y)) return 0;
  const dx = x - vehicle.x, dz = z - vehicle.z;
  const sin = Math.sin(vehicle.yaw), cos = Math.cos(vehicle.yaw);
  const forward = dx * sin + dz * cos, side = dx * cos - dz * sin;
  const deckY = (vehicle.roadY ?? vehicle.y) + (vehicle.grade ?? 0) * THREE.MathUtils.clamp(forward, -vehicle.halfLength, vehicle.halfLength);
  if (Math.abs(y - deckY) > SAME_LEVEL_TOLERANCE) return 0;
  const df = Math.abs(forward) - vehicle.halfLength;
  const ds = Math.abs(side) - vehicle.halfWidth;
  const outside = Math.hypot(Math.max(0, df), Math.max(0, ds));
  const inside = Math.min(0, Math.max(df, ds));
  const signedDist = outside > 0 ? outside : inside;
  return Math.max(0, radius - signedDist);
}

function vehicleFootprintsOverlap(a, b, margin = 0.5) {
  if (!a || !b || Math.abs(a.y - b.y) > SAME_LEVEL_TOLERANCE) return false;
  const reach = Math.hypot(a.halfLength, a.halfWidth) + Math.hypot(b.halfLength, b.halfWidth) + margin;
  const dx = b.x - a.x, dz = b.z - a.z;
  if (dx * dx + dz * dz > reach * reach) return false;
  const sinA = Math.sin(a.yaw), cosA = Math.cos(a.yaw);
  const sinB = Math.sin(b.yaw), cosB = Math.cos(b.yaw);
  const axes = [
    [sinA, cosA],
    [cosA, -sinA],
    [sinB, cosB],
    [cosB, -sinB],
  ];
  for (const [ax, az] of axes) {
    const centerProj = Math.abs(dx * ax + dz * az);
    const rA = a.halfLength * Math.abs(sinA * ax + cosA * az) + a.halfWidth * Math.abs(cosA * ax - sinA * az);
    const rB = b.halfLength * Math.abs(sinB * ax + cosB * az) + b.halfWidth * Math.abs(cosB * ax - sinB * az);
    if (centerProj > rA + rB + margin) return false;
  }
  return true;
}

function checkPedestrianSample(a, b, dx, dz, lengthSquared, s, direction, halfLength, halfWidth, actor, ax, az, extraClearance, room) {
  const t = THREE.MathUtils.clamp(((ax - a.x) * dx + (az - a.z) * dz) / lengthSquared, 0, 1);
  const progress = (lerp(a.s, b.s, t) - s) * direction;
  if (progress < -halfLength - actor.radius || progress > YIELD_LOOKAHEAD) return room;
  if (Math.abs(actor.y - lerp(a.y, b.y, t)) > SAME_LEVEL_TOLERANCE) return room;
  const range = halfWidth + actor.radius + .5;
  const px = lerp(a.x, b.x, t), pz = lerp(a.z, b.z, t);
  const ex = ax - px, ez = az - pz;
  if (ex * ex + ez * ez > range * range) return room;
  const clearance = YIELD_CLEARANCE + extraClearance;
  const candidate = Math.max(0, progress - halfLength - actor.radius - clearance);
  return candidate < room ? candidate : room;
}

function pedestrianRoom(lane, s, {halfLength,halfWidth}, actors) {
  const actorCount = actors.length;
  if (!actorCount) return Infinity;
  const { direction } = lane;
  const rear = s - direction * (halfLength + 2);
  const ahead = s + direction * YIELD_LOOKAHEAD;
  const pieces = lanePiecesBetween(lane, Math.min(rear, ahead), Math.max(rear, ahead));
  const pieceCount = pieces.length;
  if (!pieceCount) return Infinity;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < pieceCount; i++) {
    const { start: a, end: b } = pieces[i];
    if (a.x < minX) minX = a.x;
    if (a.x > maxX) maxX = a.x;
    if (b.x < minX) minX = b.x;
    if (b.x > maxX) maxX = b.x;
    if (a.z < minZ) minZ = a.z;
    if (a.z > maxZ) maxZ = a.z;
    if (b.z < minZ) minZ = b.z;
    if (b.z > maxZ) maxZ = b.z;
  }
  const pad = halfWidth + 4.0;
  minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
  let room = Infinity;
  for (let ai = 0; ai < actorCount; ai++) {
    const actor = actors[ai];
    const ax = actor.x, az = actor.z;
    const hasVel = Number.isFinite(actor.vx) && Number.isFinite(actor.vz) && (actor.vx * actor.vx + actor.vz * actor.vz > 0.0625);
    const velPad = hasVel ? 3.5 : 0;
    if (ax < minX - velPad || ax > maxX + velPad || az < minZ - velPad || az > maxZ + velPad) continue;
    for (let pi = 0; pi < pieceCount; pi++) {
      const piece = pieces[pi];
      const { start: a, end: b } = piece;
      const dx = b.x - a.x, dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;
      if (!lengthSquared) continue;
      room = checkPedestrianSample(a, b, dx, dz, lengthSquared, s, direction, halfLength, halfWidth, actor, ax, az, 0.35, room);
      if (hasVel) {
        room = checkPedestrianSample(a, b, dx, dz, lengthSquared, s, direction, halfLength, halfWidth, actor, ax + actor.vx * 0.7, az + actor.vz * 0.7, 0.15, room);
      }
      if (room === 0) return 0;
    }
  }
  return room;
}

function vehiclePose(lane, piece, s, type) {
  const {halfAxle}=VEHICLE_MODELS[type];
  const {halfWidth,halfLength:overhang,height}=VEHICLE_BOUNDS[type];
  const edgeClearance=lane.isBridge?BRIDGE_EDGE_CLEARANCE:LANE_EDGE_CLEARANCE;
  const lateralRoom=Math.min(.3,lane.width/2-halfWidth-edgeClearance);
  if (lateralRoom < 0) return null;
  const { direction } = lane;
  const lo = s - overhang, hi = s + overhang;
  const covering = lanePiecesBetween(lane, lo, hi);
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
          Math.abs(x * dz - z * dx) / horizontal > lateralRoom) return null;
    }
  }
  const pitch=Math.atan2(dy,horizontal);
  return { ...position, roadY: position.y, y, yaw: Math.atan2(dx, dz), pitch,
    halfWidth,halfLength:overhang+height*Math.abs(Math.sin(pitch)),
    minY:y+BODY_LIFT-overhang*Math.abs(Math.sin(pitch)),
    maxY:y+BODY_LIFT+height+overhang*Math.abs(Math.sin(pitch)),
  };
}

// Clip each candidate deck triangle to the vehicle's horizontal footprint.
// The clipped vertices bound the affine deck height above the entire vehicle.
function hasOverheadRoom(index, pose) {
  const {x,y,z,yaw,halfWidth,halfLength,minY,maxY}=pose;
  const reach=Math.hypot(halfLength,halfWidth);
  const sin=Math.sin(yaw),cos=Math.cos(yaw);
  for(const {vertices,depth} of index.query(x-reach,z-reach,x+reach,z+reach)){
    if(vertices.every(p=>p.y-depth>maxY+.05)||vertices.every(p=>p.y<minY+.05))continue;
    let polygon=vertices.map(p=>({x:(p.x-x)*cos-(p.z-z)*sin,y:p.y,
      z:(p.x-x)*sin+(p.z-z)*cos}));
    for(const [axis,edge] of [['x',halfWidth],['x',-halfWidth],['z',halfLength],['z',-halfLength]]){
      polygon=polygon.flatMap((a,i)=>{
        const b=polygon[(i+1)%polygon.length],sign=Math.sign(edge);
        const insideA=(edge-a[axis])*sign>=0,insideB=(edge-b[axis])*sign>=0;
        if(insideA===insideB)return insideA?[a]:[];
        const t=(edge-a[axis])/(b[axis]-a[axis]);
        const crossing={x:lerp(a.x,b.x,t),y:lerp(a.y,b.y,t),z:lerp(a.z,b.z,t)};
        return insideA?[a,crossing]:[crossing];
      });
    }
    // The vehicle's own road cap touches its wheels and is valid support.
    const surfaceY=p=>y+p.z*Math.tan(pose.pitch);
    if(polygon.some(p=>p.y>surfaceY(p)+.08) && polygon.some(p=>p.y-depth<maxY+.05))return false;
  }
  return true;
}

function supportedPoolLength(lane, piece, s, pose, start, length) {
  const { direction } = lane;
  const forwardX = Math.sin(pose.yaw), forwardZ = Math.cos(pose.yaw);
  const grade = Math.tan(pose.pitch);
  const { start: a, end: b } = piece;
  const metresPerStation = Math.hypot(b.x - a.x, b.z - a.z) / (b.s - a.s);
  if (!(metresPerStation > EPS)) return 0;
  const reach = (start + length) * Math.cos(pose.pitch);
  const end = s + direction * reach / metresPerStation;
  const pieces = lanePiecesBetween(lane, Math.min(s, end), Math.max(s, end));
  if (direction < 0) pieces.sort((p, q) => q.end.s - p.end.s);

  let cursor = s, distance = 0;
  for (const support of pieces) {
    const enter = direction > 0 ? support.start.s : support.end.s;
    const exit = direction > 0 ? Math.min(end, support.end.s) : Math.max(end, support.start.s);
    if ((exit - cursor) * direction <= EPS) continue;
    if ((enter - cursor) * direction > SEAM_EPS) break;
    const sample = pointAt(support, exit);
    const dx = sample.x - pose.x, dz = sample.z - pose.z;
    const forward = dx * forwardX + dz * forwardZ;
    // Stop at a seam, turn or grade break instead of extending the tangent off the road.
    if (Math.abs(sample.y - pose.roadY - forward * grade) > .02 ||
        Math.abs(dx * forwardZ - dz * forwardX) > .24) break;
    cursor = exit;
    distance = forward;
  }
  return Math.min(length, distance / Math.cos(pose.pitch) - start);
}

function lightPair() {
  const box = new THREE.BoxGeometry();
  const positions = box.toNonIndexed();
  box.dispose();
  const vertices = [], colors = [];
  const source = positions.attributes.position;
  for (const side of [-1, 1]) for(const [x,y,w,h,d,tint] of [
    [.34,.01,.24,.75,1,.46], [.331,.08,.184,.37,1.1,1], [.442,-.17,.042,.45,1.04,.67],
  ]){
    for (let i = 0; i < source.count; i++) {
      vertices.push(side*x+source.getX(i)*w,y+source.getY(i)*h,source.getZ(i)*d);
      colors.push(tint,tint,tint);
    }
  }
  positions.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function createTrafficSystem({ worldRoot, quality = 'medium', enabled = true }) {
  const owners = new Map();
  const signalOwners = new Map(), tracked = new Map();
  const audible = [];
  let yieldActors = null;
  const root = new THREE.Group();
  root.name = 'traffic';
  root.userData = { ...DECORATION };
  const modelLighting = { value: 0 };
  const modelNames = Object.keys(VEHICLE_MODELS);
  if (enabled) worldRoot.add(root);
  const meshes = enabled ? ['body', 'cabin', 'lights'].map((role, i) => {
    const mesh = i < 2 ? createVehicleModelBatch(i === 0, PRESETS.high[0], modelLighting) :
      new THREE.InstancedMesh(lightPair(), new THREE.MeshLambertMaterial({
        color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true,
      }), PRESETS.high[0] * 2);
    if (i === 2) {
      const lampGain = Float32Array.from({length:mesh.instanceMatrix.count},(_,slot) => slot%2===0 ? 8 : 4);
      mesh.geometry.setAttribute('lampGain',new THREE.InstancedBufferAttribute(lampGain,1));
      mesh.material.onBeforeCompile = shader => {
        shader.vertexShader = 'attribute float lampGain; varying float vLampGain;\n' + shader.vertexShader
          .replace('#include <begin_vertex>','#include <begin_vertex>\n vLampGain = lampGain;');
        shader.fragmentShader = 'varying float vLampGain;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\n totalEmissiveRadiance *= diffuseColor.rgb * vLampGain;');
      };
    }
    mesh.name = 'traffic-' + role;
    mesh.userData = { ...DECORATION };
    mesh.raycast = () => {};
    mesh.castShadow = false;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (i !== 1) {
      mesh.setColorAt(0, new THREE.Color(0xffffff));
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    mesh.count = 0;
    mesh.visible = i < 2;
    root.add(mesh);
    return mesh;
  }) : [];
  let pools = enabled ? createHeadlightPools(PRESETS.high[0]) : null;
  if (pools) root.add(pools);
  const batches = pools ? [...meshes, pools] : meshes;
  const body = new THREE.Object3D(), part = new THREE.Object3D(), matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const headColor = new THREE.Color(0xffe7bd), tailColor = new THREE.Color(0xff4032);
  const headWarm = new THREE.Color(0xffe4b5), headCrisp = new THREE.Color(0xfff1d6);
  const tailDusk = new THREE.Color(0xff4c38), tailCrimson = new THREE.Color(0xff2d2a);
  const poolAmberBase = new THREE.Color(0xffb367), poolAmberWarm = new THREE.Color(0xffbc73);
  const coordinates = new Float64Array(PRESETS.high[0] * 3);
  const contacts = new Float64Array(PRESETS.high[0] * 7);
  let vehicleCount = 0;
  let disposed = false, time = 0, simulatedAt = 0, mode = 'day', dirty = true;
  let currentHour = PRESET_MODE_HOURS.day, currentWeather = 'clear', explicitGlow = null;
  let lightGrade = evaluateTrafficNightLightGrade(currentHour, currentWeather);
  let poolOpacity = 0;
  let spatialIndex = null, overheadIndex = null, rejections = {}, counts = {};
  const modelIndexByType = Object.fromEntries(modelNames.map((name, idx) => [name, idx]));
  const syncNowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now());
  function createEmptySyncStats() {
    return {
      calls: 0,
      last: {
        totalMs: 0,
        candidateMs: 0,
        transformMs: 0,
        uploadMs: 0,
        candidateCount: 0,
        vehicleCount: 0,
      },
      totals: {
        totalMs: 0,
        candidateMs: 0,
        transformMs: 0,
        uploadMs: 0,
      },
      max: {
        totalMs: 0,
        candidateMs: 0,
        transformMs: 0,
        uploadMs: 0,
      },
    };
  }
  let syncStats = createEmptySyncStats();
  function placePart(mesh, y, z, sx, sy, sz, index) {
    part.position.set(0, y, z);
    part.scale.set(sx, sy, sz);
    part.updateMatrix();
    mesh.setMatrixAt(index, matrix.multiplyMatrices(body.matrix, part.matrix));
  }
  function clear() {
    vehicleCount = 0;
    audible.length = 0;
    for (const mesh of batches) mesh.count = 0;
    counts = {};
  }
  function register(key, roads, signals = []) {
    if (disposed || !enabled) return;
    owners.set(key, roads);
    signalOwners.set(key, signals);
    dirty = true;
    clear();
  }
  function unregister(key) {
    if (!owners.delete(key)) return;
    signalOwners.delete(key);
    spatialIndex = null;
    dirty = true;
    clear();
  }
  function rebuild() {
    const lanes = new Map();
    const overhead=[];
    rejections = {};
    for (const key of [...owners.keys()].sort()) for (const road of owners.get(key)) {
      if(road.overhead)for(const triangle of road.overhead)overhead.push(triangle);
      if (road.reason) rejections[road.reason] = (rejections[road.reason] ?? 0) + 1;
      for (const lane of road.lanes) {
        if (!lanes.has(lane.key)) lanes.set(lane.key, { ...lane, sourceKey:road.sourceKey, pieces: [] });
        for (const piece of lane.pieces) lanes.get(lane.key).pieces.push(piece);
      }
    }
    const junctions = new Map();
    for (const signals of signalOwners.values()) for (const signal of signals) {
      if(signal.junction) junctions.set(signal.junctionId,signal.junction);
    }
    const byRoad = new Map();
    for (const [id,junction] of junctions) for (const approach of junction.approaches) {
      if (!byRoad.has(approach.sourceKey)) byRoad.set(approach.sourceKey,[]);
      byRoad.get(approach.sourceKey).push({id,junction,setback:approach.setback});
    }
    const indexed = [];
    for (const lane of lanes.values()) {
      lane.pieces.sort((a, b) => a.start.s - b.start.s || a.end.s - b.end.s);
      lane.spacing = 28 + hash(lane.key) * 14;
      lane.phase = lane.spacing * hash(lane.key + ':phase');
      let end = -Infinity;
      lane.maxEnd = lane.pieces.map(piece => end = Math.max(end, piece.end.s));
      lane.stops = [];
      for (const {id,junction,setback} of byRoad.get(lane.sourceKey) ?? []) {
        const nearest = lane.pieces.reduce((best,piece)=>{
          const {start:a,end:b}=piece,dx=b.x-a.x,dz=b.z-a.z;
          const t=THREE.MathUtils.clamp(((junction.x-a.x)*dx+(junction.z-a.z)*dz)/(dx*dx+dz*dz||1),0,1);
          const s=lerp(a.s,b.s,t),p=pointAt(piece,s);
          const distance=Math.hypot(p.x-junction.x,p.z-junction.z);
          if(Math.abs(p.y-junction.y)>1.5||distance>14||distance>=(best?.distance??Infinity))return best;
          return {s,distance,axis:intersectionSignalAxis(dx,dz)};
        },null);
        if(nearest)lane.stops.push({id,axis:nearest.axis,line:nearest.s-lane.direction*setback,junctionS:nearest.s,setback});
      }
      const cars=tracked.get(lane.key);
      if(cars&&!lane.stops.length&&!yieldActors)tracked.delete(lane.key);
      else if(cars)for(const car of cars.values())car.lane=lane;
      // Consecutive pieces in the exact same broad-phase cells have the same
      // query order. Index their combined box and keep exact per-piece tests.
      let group;
      for(let i=0;i<lane.pieces.length;i++){
        const {start,end}=lane.pieces[i];
        const box=bounds(start,end);
        const left=Math.floor(box.minX/64),right=Math.floor(box.maxX/64);
        const top=Math.floor(box.minZ/64),bottom=Math.floor(box.maxZ/64);
        if(group && group.left===left && group.right===right && group.top===top && group.bottom===bottom){
          group.end=i+1;
          group.minX=Math.min(group.minX,box.minX);group.maxX=Math.max(group.maxX,box.maxX);
          group.minZ=Math.min(group.minZ,box.minZ);group.maxZ=Math.max(group.maxZ,box.maxZ);
        }else{
          group={lane,first:i,end:i+1,left,right,top,bottom,minX:box.minX,maxX:box.maxX,minZ:box.minZ,maxZ:box.maxZ};
          indexed.push(group);
        }
      }
    }
    for(const key of tracked.keys())if(!lanes.has(key))tracked.delete(key);
    spatialIndex = createPlanarIndex(indexed, group=>group, { cellSize: 64 });
    overheadIndex = createPlanarIndex(overhead, ({vertices})=>bounds(...vertices));
    dirty = false;
  }
  function applyLightState() {
    const rawGrade = evaluateTrafficNightLightGrade(currentHour, currentWeather);
    const hasExplicit = explicitGlow !== null;
    const validExplicit = !hasExplicit || Number.isFinite(explicitGlow);
    if (mode === 'day' || !validExplicit) {
      lightGrade = { ...ZERO_LIGHT_GRADE };
      modelLighting.value = 0;
      setPoolOpacity(0);
      for (let i = 2; i < meshes.length; i++) {
        meshes[i].visible = false;
        meshes[i].material.emissiveIntensity = 0;
      }
      return;
    }
    const glowScale = hasExplicit ? THREE.MathUtils.clamp(explicitGlow, 0, 1) : 1;
    lightGrade = hasExplicit
      ? {
          headlightGlow: THREE.MathUtils.clamp(rawGrade.headlightGlow * glowScale, 0, TRAFFIC_LIGHT_CLAMP.headlightGlow),
          taillightGlow: THREE.MathUtils.clamp(rawGrade.taillightGlow * glowScale, 0, TRAFFIC_LIGHT_CLAMP.taillightGlow),
          cabinTintWarmth: THREE.MathUtils.clamp(rawGrade.cabinTintWarmth * glowScale, 0, TRAFFIC_LIGHT_CLAMP.cabinTintWarmth),
          rainHaloScale: THREE.MathUtils.clamp(rawGrade.rainHaloScale * glowScale, 0, TRAFFIC_LIGHT_CLAMP.rainHaloScale),
        }
      : rawGrade;
    const active = lightGrade.headlightGlow > 0 || lightGrade.taillightGlow > 0;
    modelLighting.value = active
      ? THREE.MathUtils.clamp(1.25 * Math.min(1, lightGrade.headlightGlow) * (0.72 + 0.28 * lightGrade.cabinTintWarmth), 0, 1.35)
      : 0;
    const targetPool = !active
      ? 0
      : hasExplicit
        ? POOL_OPACITY.night * glowScale
        : (POOL_OPACITY[mode] ?? POOL_OPACITY.night) * Math.min(1, Math.max(lightGrade.headlightGlow, mode === 'sunset' ? 1 : 0));
    setPoolOpacity(targetPool);
    for (let i = 2; i < meshes.length; i++) {
      meshes[i].visible = active;
      meshes[i].material.emissiveIntensity = active ? lightGrade.headlightGlow : 0;
    }
  }
  function setTime(value) {
    if (!['day', 'sunset', 'night'].includes(value)) return;
    mode = value;
    currentHour = PRESET_MODE_HOURS[mode];
    explicitGlow = null;
    applyLightState();
  }
  function setLightingSample(sample) {
    if (!sample || typeof sample !== 'object') return;
    const hasHour = typeof sample.hour === 'number' && Number.isFinite(sample.hour);
    const wrappedHour = hasHour ? ((sample.hour % 24) + 24) % 24 : null;
    mode = ['day', 'sunset', 'night'].includes(sample.time)
      ? sample.time
      : hasHour
        ? (wrappedHour >= 19 || wrappedHour < 5.5 ? 'night' : wrappedHour >= 17 || wrappedHour < 7 ? 'sunset' : 'day')
        : mode;
    currentHour = hasHour ? sample.hour : (PRESET_MODE_HOURS[mode] ?? PRESET_MODE_HOURS.day);
    if (typeof sample.weather === 'string') currentWeather = sample.weather;
    const hasTrafficGlow = sample.glow != null && Object.hasOwn(sample.glow, 'traffic');
    const trafficGlow = hasTrafficGlow ? sample.glow.traffic : null;
    if (hasTrafficGlow && !Number.isFinite(trafficGlow)) {
      explicitGlow = NaN;
    } else {
      explicitGlow = hasHour ? null : (hasTrafficGlow ? trafficGlow : null);
    }
    applyLightState();
  }
  function setPoolOpacity(value) {
    poolOpacity = value;
    if (pools && value === 0) {
      pools.visible = false;
      pools.count = 0;
    }
  }
  function syncTraffic(candidates, x, z, range, signalSeconds) {
    const dt=Math.min(.25,time-simulatedAt);
    simulatedAt=time;
    const newlyActive=new Set(), nearbyLanes=new Set();
    const activePoses=[];
    for(const cars of tracked.values()){
      for(const car of cars.values()){
        const p=lanePiecesBetween(car.lane,car.s-EPS,car.s+EPS).find(pc=>pc.start.s<=car.s&&pc.end.s>=car.s);
        const pose=p?vehiclePose(car.lane,p,car.s,car.type):null;
        if(pose)activePoses.push(pose);
      }
    }
    for(const candidate of candidates){
      const {lane,id,s,piece}=candidate;
      if(!lane.stops.length&&!yieldActors)continue;
      nearbyLanes.add(lane.key);
      let cars=tracked.get(lane.key);
      if(!cars){tracked.set(lane.key,cars=new Map());newlyActive.add(lane.key);}
      if(cars.has(id))continue;
      const type=vehicleType(id,lane), envelope=VEHICLE_BOUNDS[type];
      const {halfLength}=envelope;
      const pose=vehiclePose(lane,piece,s,type);
      if(!pose || !hasOverheadRoom(overheadIndex,pose))continue;
      if(yieldActors&&pedestrianRoom(lane,s,envelope,yieldActors)<YIELD_CLEARANCE+1.5)continue;
      const wasActive=!newlyActive.has(lane.key);
      if(lane.stops.some(stop=>{
        const progress=(s-stop.line)*lane.direction;
        const boxSpan=(stop.setback??8)*2+halfLength+1.5;
        return wasActive?progress>=-halfLength-1&&progress<Math.max(65,boxSpan):
          progress>=-halfLength-1&&progress<boxSpan;
      }))continue;
      let stoppedInLane=0;
      for(const car of cars.values())if(car.speed<0.5)stoppedInLane++;
      if(stoppedInLane>=MAX_STOPPED_QUEUE_PER_LANE)continue;
      let tooCloseInLane = false;
      for (const car of cars.values()) {
        if (Math.abs(car.s - s) < car.halfLength + halfLength + QUEUE_STOPPED_GAP) {
          tooCloseInLane = true;
          break;
        }
      }
      if (tooCloseInLane) continue;
      if(activePoses.some(other=>vehicleFootprintsOverlap(pose,other,0.5)))continue;
      cars.set(id,{id,lane,s,speed:9,halfLength,type,enteredAt:time});
      activePoses.push(pose);
    }
    const output=yieldActors?[]:candidates.filter(candidate=>!candidate.lane.stops.length);
    for(const [key,cars] of tracked){
      const ordered=[...cars.values()].sort((a,b)=>(b.s-a.s)*a.lane.direction);
      let leader=null;
      for(const car of ordered){
        const {lane,halfLength}=car,direction=lane.direction;
        const elapsed=car.enteredAt===time?0:dt;
        const progress=car.s*direction;
        const minFollowGap=leader&&leader.speed<0.5?QUEUE_STOPPED_GAP:2;
        let room=leader?Math.max(0,leader.s*direction-progress-leader.halfLength-halfLength-minFollowGap):Infinity;
        for(const stop of lane.stops){
          const gap=stop.line*direction-progress-halfLength;
          if(gap>=-EPS){
            const redOrYellow=intersectionSignalPhase(signalSeconds,stop.axis)!=='green';
            const junctionExit=(stop.junctionS??stop.line)*direction+(stop.setback??8)+halfLength*2+2;
            const exitBlocked=Boolean(leader&&leader.speed<1.5&&(leader.s*direction-leader.halfLength)<junctionExit);
            if(redOrYellow||exitBlocked)room=Math.min(room,Math.max(0,gap));
          }
        }
        const actorRoom=yieldActors?pedestrianRoom(lane,car.s,VEHICLE_BOUNDS[car.type],yieldActors):Infinity;
        const brakingDist=computeBrakingDistance(car.speed,3.0);
        const yielding=Number.isFinite(actorRoom)&&actorRoom<=room&&actorRoom<Math.max(CRUISE_SPEED**2/6,brakingDist+2.0);
        room=Math.min(room,actorRoom);
        const target=Math.min(CRUISE_SPEED,Math.sqrt(2*3*room));
        const maxDecel=yielding?5.5:4.0;
        const speed=THREE.MathUtils.clamp(target,car.speed-maxDecel*elapsed,car.speed+2*elapsed);
        const travel=Math.min(room,(car.speed+speed)*.5*elapsed);
        car.speed=travel>=room?0:speed;
        car.s+=direction*travel;
        const piece=lanePiecesBetween(lane,car.s-EPS,car.s+EPS).find(p=>p.start.s<=car.s&&p.end.s>=car.s);
        if(!piece){cars.delete(car.id);continue;}
        const p=pointAt(piece,car.s),distance=(p.x-x)**2+(p.z-z)**2;
        if(distance>(range+35)**2){cars.delete(car.id);continue;}
        leader=car;
        if(distance<=range**2)output.push({...car,piece,distance,yielding});
      }
      if(!cars.size&&!nearbyLanes.has(key))tracked.delete(key);
    }
    return output;
  }
  function sync({ cameraWorld, renderOriginX = 0, renderOriginZ = 0, weather = 'clear', signalSeconds = time, excludeVehicle = null }) {
    if (!enabled || disposed) return;
    const tSyncStart = syncNowMs();
    if (dirty) rebuild();
    if (weather !== currentWeather) {
      currentWeather = weather;
      applyLightState();
    }
    const [limit, range] = PRESETS[quality] ?? PRESETS.medium;
    pools.visible = poolOpacity > 0;
    const rainy = weather === 'rain' || weather === 'storm';
    pools.material.uniforms.strength.value = poolOpacity * (rainy ? .57 : 1);
    pools.material.uniforms.amber.value.copy(poolAmberBase).lerp(poolAmberWarm, lightGrade.cabinTintWarmth * 0.35);
    const fadeEnd = range * (weather === 'clear' ? .86 : .68);
    pools.material.uniforms.fadeRange.value.set(fadeEnd * .44, fadeEnd);
    headColor.copy(headWarm).lerp(headCrisp, lightGrade.cabinTintWarmth * 0.55);
    tailColor.copy(tailDusk).lerp(tailCrimson, lightGrade.cabinTintWarmth * 0.65);
    if (lightGrade.headlightGlow > EPS) {
      const tailRatio = THREE.MathUtils.clamp(lightGrade.taillightGlow / lightGrade.headlightGlow, 0.55, 1.25);
      tailColor.multiplyScalar(tailRatio);
    }

    // Phase 1: candidate discovery, traffic simulation & ordering
    const tCandStart = syncNowMs();
    let candidates = [];
    const seen = new Set();
    const { x, z } = cameraWorld;
    for (const {lane,first,end} of spatialIndex.query(x-range,z-range,x+range,z+range)) for(let j=first;j<end;j++){
      const piece=lane.pieces[j];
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
    candidates=syncTraffic(candidates,x,z,range,signalSeconds);
    candidates.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
    const tCandEnd = syncNowMs();

    // Phase 2: pose transform, instance matrices, colors & collision envelopes
    const tTransformStart = tCandEnd;
    root.position.set(renderOriginX, 0, renderOriginZ);
    clear();
    let count = 0;
    const bodyModelAttr = meshes[0]?.geometry?.attributes?.vehicleModel ?? null;
    const trimModelAttr = meshes[1]?.geometry?.attributes?.vehicleModel ?? null;
    for (const { id, s, lane, piece, speed = CRUISE_SPEED, yielding = false } of candidates) {
      if (count >= limit) break;
      const type = vehicleType(id,lane);
      const pose = vehiclePose(lane, piece, s, type);
      if (!pose || !hasOverheadRoom(overheadIndex,pose)) continue;
      if (excludeVehicle && Math.abs(pose.y - excludeVehicle.y) < 3.5 &&
          Math.hypot(pose.x - excludeVehicle.x, pose.z - excludeVehicle.z) < (excludeVehicle.radius ?? 7.5)) continue;
      const bus = type === 'bus', {width, length, height, lampY} = VEHICLE_MODELS[type];
      body.position.set(pose.x - renderOriginX, pose.y + BODY_LIFT, pose.z - renderOriginZ);
      body.rotation.set(-pose.pitch, pose.yaw, 0, 'YXZ');
      body.updateMatrix();
      placePart(meshes[0], height / 2, 0, width, height, length, count);
      meshes[1].setMatrixAt(count, matrix);
      const modelIdx = modelIndexByType[type] ?? -1;
      if (bodyModelAttr) bodyModelAttr.setX(count, modelIdx);
      if (trimModelAttr) trimModelAttr.setX(count, modelIdx);
      placePart(meshes[2], lampY, length / 2-.0125, width, .18, .025, count * 2);
      placePart(meshes[2], lampY, -length / 2+.0125, width, .15, .025, count * 2 + 1);
      meshes[2].setColorAt(count * 2, headColor);
      meshes[2].setColorAt(count * 2 + 1, tailColor);
      const poolStart = length / 2 + 1;
      const span = pools.visible && pools.count < pools.instanceMatrix.count
        ? supportedPoolLength(lane, piece, s, pose, poolStart, bus ? 12 : 10) : 0;
      if (span >= 2) {
        body.position.y = pose.roadY + POOL_LIFT;
        body.updateMatrix();
        part.position.set(0, 0, poolStart + span / 2);
        part.scale.set(Math.min(lane.width - .5, width * 1.75), 1, span);
        part.updateMatrix();
        pools.setMatrixAt(pools.count++, matrix.multiplyMatrices(body.matrix, part.matrix));
      }
      meshes[0].setColorAt(count, color.setHex(type === 'taxi' ? (hash(id + ':paint') < .5 ? 0x35a486 : 0x418fba) :
        type === 'bus' ? 0x519d87 : PAINTS[Math.floor(hash(id + ':paint') * PAINTS.length)]));
      counts[type] = (counts[type] ?? 0) + 1;
      coordinates[count * 3] = pose.x;
      coordinates[count * 3 + 1] = pose.y;
      coordinates[count * 3 + 2] = pose.z;
      const grade = Math.tan(pose.pitch);
      audible.push({id,type,x:pose.x,y:pose.y,z:pose.z,yaw:pose.yaw,speed,yielding,
        state:speed===0?'stopped':yielding?'yielding':'moving',
        halfWidth:pose.halfWidth,halfLength:pose.halfLength,minY:pose.minY,maxY:pose.maxY,
        roadY:pose.roadY,grade,
      });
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
    const tTransformEnd = syncNowMs();

    // Phase 3: GPU buffer dirty-flag & count upload handoff
    const tUploadStart = tTransformEnd;
    for (const mesh of meshes) {
      mesh.count = mesh === meshes[2] ? count * 2 : count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.geometry.attributes.vehicleModel) mesh.geometry.attributes.vehicleModel.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    if (pools.count) pools.instanceMatrix.needsUpdate = true;
    const tUploadEnd = syncNowMs();

    const candidateMs = Math.max(0, tCandEnd - tCandStart);
    const transformMs = Math.max(0, tTransformEnd - tTransformStart);
    const uploadMs = Math.max(0, tUploadEnd - tUploadStart);
    const totalMs = Math.max(0, tUploadEnd - tSyncStart);

    syncStats.calls++;
    syncStats.last.totalMs = totalMs;
    syncStats.last.candidateMs = candidateMs;
    syncStats.last.transformMs = transformMs;
    syncStats.last.uploadMs = uploadMs;
    syncStats.last.candidateCount = candidates.length;
    syncStats.last.vehicleCount = count;

    syncStats.totals.totalMs += totalMs;
    syncStats.totals.candidateMs += candidateMs;
    syncStats.totals.transformMs += transformMs;
    syncStats.totals.uploadMs += uploadMs;

    if (totalMs > syncStats.max.totalMs) syncStats.max.totalMs = totalMs;
    if (candidateMs > syncStats.max.candidateMs) syncStats.max.candidateMs = candidateMs;
    if (transformMs > syncStats.max.transformMs) syncStats.max.transformMs = transformMs;
    if (uploadMs > syncStats.max.uploadMs) syncStats.max.uploadMs = uploadMs;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    clear();
    root.removeFromParent();
    root.clear();
    for (const mesh of batches) {
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    pools = null;
    batches.length = 0;
    meshes.length = 0;
    owners.clear();
    signalOwners.clear();
    tracked.clear();
    spatialIndex = null;
    overheadIndex = null;
    rejections = {};
  }
  return {
    register, unregister, sync, setTime, setLightingSample, dispose,
    // World coordinates, with y at the querying actor's feet.
    queryVehicleObstacles(x,z,y,radius) {
      if (![x,z,y,radius].every(Number.isFinite)||radius<0) return [];
      return audible.filter(vehicle=>{
        const dx=x-vehicle.x,dz=z-vehicle.z,sin=Math.sin(vehicle.yaw),cos=Math.cos(vehicle.yaw);
        const forward=dx*sin+dz*cos,side=dx*cos-dz*sin;
        const deckY=vehicle.roadY+vehicle.grade*THREE.MathUtils.clamp(forward,-vehicle.halfLength,vehicle.halfLength);
        return Math.abs(y-deckY)<=SAME_LEVEL_TOLERANCE&&
          Math.hypot(Math.max(0,Math.abs(forward)-vehicle.halfLength),Math.max(0,Math.abs(side)-vehicle.halfWidth))<=radius;
      }).map(vehicle=>({...vehicle}));
    },
    queryPredictedVehicleObstacles(x, z, y, radius, horizonSec = 1.2) {
      if (![x, z, y, radius].every(Number.isFinite) || radius < 0) return [];
      const hits = [];
      for (const vehicle of audible) {
        const predicted = predictVehicleOccupancy(vehicle, horizonSec, 3.0);
        if (!predicted) continue;
        const dx = x - predicted.x, dz = z - predicted.z;
        const sin = Math.sin(predicted.yaw), cos = Math.cos(predicted.yaw);
        const forward = dx * sin + dz * cos, side = dx * cos - dz * sin;
        const deckY = predicted.roadY + predicted.grade * THREE.MathUtils.clamp(forward, -predicted.halfLength, predicted.halfLength);
        if (Math.abs(y - deckY) > SAME_LEVEL_TOLERANCE) continue;
        const clearance = Math.hypot(Math.max(0, Math.abs(forward) - predicted.halfLength), Math.max(0, Math.abs(side) - predicted.halfWidth));
        if (clearance <= radius) {
          hits.push({
            ...vehicle,
            brakingDistance: predicted.brakingDistance,
            predictedForwardReach: predicted.forwardReach,
            corridorClearance: clearance,
          });
        }
      }
      return hits;
    },
    vehiclePenetrationAt(x,z,y,radius=ACTOR_BODY.radius) {
      if (![x,z,y,radius].every(Number.isFinite)||radius<0) return 0;
      let maxPenetration = 0;
      for (const vehicle of audible) {
        const pen = vehicleObstaclePenetration(vehicle, x, z, y, radius);
        if (pen > maxPenetration) maxPenetration = pen;
      }
      return maxPenetration;
    },
    nearestMoving(x,y,z) {
      let nearest=null,minimum=14**2;
      for(const vehicle of audible){
        if(vehicle.speed<=2||Math.abs(y-vehicle.y)>=4)continue;
        const distance=(x-vehicle.x)**2+(z-vehicle.z)**2;
        if(distance<minimum){nearest=vehicle;minimum=distance;}
      }
      return nearest;
    },
    signalVehicles:()=>[...tracked.values()].flatMap(cars=>[...cars.values()].filter(car=>car.lane.stops.length).map(({id,s,speed,halfLength,lane})=>({
      id,s,speed,halfLength,direction:lane.direction,stops:lane.stops,
    }))),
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
    update(dt,options) {
      if (disposed||!enabled) return;
      if (options?.yieldActors||yieldActors) {
        yieldActors=(options?.yieldActors??[]).filter(actor=>[actor.x,actor.y,actor.z].every(Number.isFinite))
          .map(({x,y,z,radius,vx,vz})=>({
            x,y,z,
            radius:Number.isFinite(radius)&&radius>0?radius:ACTOR_BODY.radius,
            ...(Number.isFinite(vx)&&Number.isFinite(vz)?{vx,vz}:{}),
          }));
      }
      if (Number.isFinite(dt)&&dt>0) time+=dt;
    },
    getSyncStats: () => ({
      calls: syncStats.calls,
      last: { ...syncStats.last },
      totals: { ...syncStats.totals },
      max: { ...syncStats.max },
    }),
    resetSyncStats: () => {
      syncStats = createEmptySyncStats();
    },
    evidence: () => ({
      enabled, quality, mode, estimated: true, chunkCount: owners.size, vehicles: vehicleCount,
      drawCalls: batches.filter(m => m.count && m.visible).length, counts: { ...counts }, rejections: { ...rejections },
      nightLightGrade: { ...lightGrade },
      syncTiming: {
        calls: syncStats.calls,
        last: { ...syncStats.last },
        max: { ...syncStats.max },
      },
    }),
  };
}
