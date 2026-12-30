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

function lanePiecesBetweenInto(lane, lo, hi, out) {
  out.length = 0;
  const { pieces, maxEnd } = lane;
  const n = pieces.length;
  let left = 0, right = n;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (maxEnd[mid] <= lo) left = mid + 1;
    else right = mid;
  }
  for (let i = left; i < n && pieces[i].start.s < hi; i++) {
    if (pieces[i].end.s > lo) out.push(pieces[i]);
  }
  return out;
}

function findLanePieceIndexAt(lane, s) {
  const { pieces, maxEnd } = lane;
  const n = pieces.length;
  let left = 0, right = n;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (maxEnd[mid] < s) left = mid + 1;
    else right = mid;
  }
  for (let i = left; i < n && pieces[i].start.s <= s; i++) {
    if (pieces[i].end.s >= s) return i;
  }
  return -1;
}

function findLanePieceAt(lane, s) {
  const idx = findLanePieceIndexAt(lane, s);
  return idx >= 0 ? lane.pieces[idx] : null;
}

const PED_PIECES_SCRATCH = [];
const POSE_COVERING_SCRATCH = [];
const POOL_PIECES_SCRATCH = [];
const CLIP_BUF_A = new Float64Array(48);
const CLIP_BUF_B = new Float64Array(48);
const OVERHEAD_CELL_SIZE = 16;
const SPATIAL_CELL_SIZE = 64;
// 31-bit SMI-safe grid encoding (16384*2 = 32768 => 32768^2 = 2^30, zero HeapNumber allocs in V8).
const SMI_CELL_BIAS = 16384;
const SMI_CELL_STRIDE = 32768;
const SMI_CELL_LIMIT = 16000;
const ACTOR_CELL_SIZE = 24;
const MAX_VEHICLE_REACH = Math.max(
  ...Object.values(VEHICLE_BOUNDS).map(b => Math.hypot(b.halfLength + b.height, b.halfWidth)),
);
const MAX_OVERLAP_DIST = 2 * MAX_VEHICLE_REACH + 2.5;
const MAX_OVERLAP_DIST_SQ = MAX_OVERLAP_DIST * MAX_OVERLAP_DIST;
const TRACKED_CELL_SIZE = Math.ceil(MAX_OVERLAP_DIST);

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
  const reachA = a._reach ?? (a._reach = Math.hypot(a.halfLength, a.halfWidth));
  const reachB = b._reach ?? (b._reach = Math.hypot(b.halfLength, b.halfWidth));
  const reach = reachA + reachB + margin;
  const dx = b.x - a.x, dz = b.z - a.z;
  if (dx * dx + dz * dz > reach * reach) return false;
  const sinA = Math.sin(a.yaw), cosA = Math.cos(a.yaw);
  const sinB = Math.sin(b.yaw), cosB = Math.cos(b.yaw);
  // Test all 4 OBB separating axes without allocating nested arrays.
  let centerProj = Math.abs(dx * sinA + dz * cosA);
  let rA = a.halfLength;
  let rB = b.halfLength * Math.abs(sinB * sinA + cosB * cosA) + b.halfWidth * Math.abs(cosB * sinA - sinB * cosA);
  if (centerProj > rA + rB + margin) return false;

  centerProj = Math.abs(dx * cosA - dz * sinA);
  rA = a.halfWidth;
  rB = b.halfLength * Math.abs(sinB * cosA - cosB * sinA) + b.halfWidth * Math.abs(cosB * cosA + sinB * sinA);
  if (centerProj > rA + rB + margin) return false;

  centerProj = Math.abs(dx * sinB + dz * cosB);
  rA = a.halfLength * Math.abs(sinA * sinB + cosA * cosB) + a.halfWidth * Math.abs(cosA * sinB - sinA * cosB);
  rB = b.halfLength;
  if (centerProj > rA + rB + margin) return false;

  centerProj = Math.abs(dx * cosB - dz * sinB);
  rA = a.halfLength * Math.abs(sinA * cosB - cosA * sinB) + a.halfWidth * Math.abs(cosA * cosB + sinA * sinB);
  rB = b.halfWidth;
  if (centerProj > rA + rB + margin) return false;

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

function testActorAgainstPieces(actor, pieces, pieceCount, minX, maxX, minZ, maxZ, s, direction, halfLength, halfWidth, room) {
  const ax = actor.x, az = actor.z;
  const hasVel = actor.hasVel;
  const velX = hasVel ? Math.abs(actor.vx * 0.7) : 0;
  const velZ = hasVel ? Math.abs(actor.vz * 0.7) : 0;
  if (ax < minX - velX || ax > maxX + velX || az < minZ - velZ || az > maxZ + velZ) return room;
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
  return room;
}

function pedestrianRoom(lane, s, { halfLength, halfWidth }, actorState) {
  const actorCount = actorState.count;
  if (!actorCount) return Infinity;
  const { direction } = lane;
  const rear = s - direction * (halfLength + 2);
  const ahead = s + direction * YIELD_LOOKAHEAD;
  const pieces = lanePiecesBetweenInto(lane, Math.min(rear, ahead), Math.max(rear, ahead), PED_PIECES_SCRATCH);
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
  const pad = halfWidth + actorState.maxRadius + 0.55;
  minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
  const velExpand = actorState.maxVelReach;
  if (maxX + velExpand < actorState.minX || minX - velExpand > actorState.maxX ||
      maxZ + velExpand < actorState.minZ || minZ - velExpand > actorState.maxZ) {
    return Infinity;
  }
  let room = Infinity;
  if (actorCount <= 16 || !actorState.ensureGrid()) {
    const actors = actorState.pool;
    for (let ai = 0; ai < actorCount; ai++) {
      room = testActorAgainstPieces(actors[ai], pieces, pieceCount, minX, maxX, minZ, maxZ, s, direction, halfLength, halfWidth, room);
      if (room === 0) return 0;
    }
    return room;
  }
  const left = Math.floor((minX - velExpand) / ACTOR_CELL_SIZE);
  const right = Math.floor((maxX + velExpand) / ACTOR_CELL_SIZE);
  const top = Math.floor((minZ - velExpand) / ACTOR_CELL_SIZE);
  const bottom = Math.floor((maxZ + velExpand) / ACTOR_CELL_SIZE);
  const cellMap = actorState.cellMap;
  for (let cx = left; cx <= right; cx++) {
    const rowBase = (cx + SMI_CELL_BIAS) * SMI_CELL_STRIDE;
    for (let cz = top; cz <= bottom; cz++) {
      const bucket = cellMap.get(rowBase + (cz + SMI_CELL_BIAS));
      if (!bucket) continue;
      for (let bi = 0; bi < bucket.length; bi++) {
        room = testActorAgainstPieces(bucket[bi], pieces, pieceCount, minX, maxX, minZ, maxZ, s, direction, halfLength, halfWidth, room);
        if (room === 0) return 0;
      }
    }
  }
  return room;
}

function vehiclePose(lane, piece, s, type) {
  const { halfAxle } = VEHICLE_MODELS[type];
  const { halfWidth, halfLength: overhang, height } = VEHICLE_BOUNDS[type];
  const edgeClearance = lane.isBridge ? BRIDGE_EDGE_CLEARANCE : LANE_EDGE_CLEARANCE;
  const lateralRoom = Math.min(.3, lane.width / 2 - halfWidth - edgeClearance);
  if (lateralRoom < 0) return null;
  const { direction } = lane;
  const lo = s - overhang, hi = s + overhang;
  const covering = lanePiecesBetweenInto(lane, lo, hi, POSE_COVERING_SCRATCH);
  const covLen = covering.length;
  let end = lo;
  let previous = null;
  for (let i = 0; i < covLen; i++) {
    const p = covering[i];
    if (p.start.s > end + SEAM_EPS) return null;
    if (p.end.s <= end) continue;
    if (previous && Math.abs(p.start.s - end) <= SEAM_EPS) {
      const prevT = (end - previous.start.s) / (previous.end.s - previous.start.s);
      const prevY = lerp(previous.start.y, previous.end.y, prevT);
      const curT = (end - p.start.s) / (p.end.s - p.start.s);
      const curY = lerp(p.start.y, p.end.y, curT);
      if (Math.abs(prevY - curY) > .05) return null;
    }
    end = p.end.s;
    previous = p;
  }
  if (end < hi - EPS) return null;
  const frontS = s + halfAxle * direction;
  const rearS = s - halfAxle * direction;
  let frontPiece = null, rearPiece = null;
  for (let i = 0; i < covLen; i++) {
    const p = covering[i];
    if (!frontPiece && frontS >= p.start.s - EPS && frontS <= p.end.s + EPS) frontPiece = p;
    if (!rearPiece && rearS >= p.start.s - EPS && rearS <= p.end.s + EPS) rearPiece = p;
    if (frontPiece && rearPiece) break;
  }
  if (!frontPiece || !rearPiece) return null;
  const ft = (frontS - frontPiece.start.s) / (frontPiece.end.s - frontPiece.start.s);
  const fx = lerp(frontPiece.start.x, frontPiece.end.x, ft);
  const fy = lerp(frontPiece.start.y, frontPiece.end.y, ft);
  const fz = lerp(frontPiece.start.z, frontPiece.end.z, ft);
  const rt = (rearS - rearPiece.start.s) / (rearPiece.end.s - rearPiece.start.s);
  const rx = lerp(rearPiece.start.x, rearPiece.end.x, rt);
  const ry = lerp(rearPiece.start.y, rearPiece.end.y, rt);
  const rz = lerp(rearPiece.start.z, rearPiece.end.z, rt);
  const dx = fx - rx, dy = fy - ry, dz = fz - rz;
  const horizontal = Math.hypot(dx, dz);
  if (horizontal < halfAxle) return null;
  const pt = (s - piece.start.s) / (piece.end.s - piece.start.s);
  const posX = lerp(piece.start.x, piece.end.x, pt);
  const posY = lerp(piece.start.y, piece.end.y, pt);
  const posZ = lerp(piece.start.z, piece.end.z, pt);
  const y = (fy + ry) / 2;
  const invHorizSq = 1 / (horizontal * horizontal);
  const invHoriz = 1 / horizontal;
  for (let i = 0; i < covLen; i++) {
    const p = covering[i];
    const a = p.start, b = p.end;
    const invDs = 1 / (b.s - a.s);
    const s0 = lo > a.s ? lo : a.s;
    const t0 = (s0 - a.s) * invDs;
    const x0 = lerp(a.x, b.x, t0) - posX;
    const y0 = lerp(a.y, b.y, t0);
    const z0 = lerp(a.z, b.z, t0) - posZ;
    if (Math.abs(y0 - y - dy * (x0 * dx + z0 * dz) * invHorizSq) > .08 ||
        Math.abs(x0 * dz - z0 * dx) * invHoriz > lateralRoom) return null;
    const s1 = hi < b.s ? hi : b.s;
    const t1 = (s1 - a.s) * invDs;
    const x1 = lerp(a.x, b.x, t1) - posX;
    const y1 = lerp(a.y, b.y, t1);
    const z1 = lerp(a.z, b.z, t1) - posZ;
    if (Math.abs(y1 - y - dy * (x1 * dx + z1 * dz) * invHorizSq) > .08 ||
        Math.abs(x1 * dz - z1 * dx) * invHoriz > lateralRoom) return null;
  }
  const pitch = Math.atan2(dy, horizontal);
  const absSinPitch = Math.abs(Math.sin(pitch));
  return {
    x: posX, z: posZ, roadY: posY, y, yaw: Math.atan2(dx, dz), pitch,
    halfWidth, halfLength: overhang + height * absSinPitch,
    minY: y + BODY_LIFT - overhang * absSinPitch,
    maxY: y + BODY_LIFT + height + overhang * absSinPitch,
  };
}

function clipPolyHalfSpace(src, srcCount, dst, axisOffset, edge, sign) {
  let outCount = 0;
  for (let i = 0; i < srcCount; i++) {
    const ai = i * 3;
    const bi = (i + 1 === srcCount ? 0 : i + 1) * 3;
    const av = src[ai + axisOffset];
    const bv = src[bi + axisOffset];
    const insideA = (edge - av) * sign >= 0;
    const insideB = (edge - bv) * sign >= 0;
    if (insideA) {
      const oi = outCount * 3;
      dst[oi] = src[ai];
      dst[oi + 1] = src[ai + 1];
      dst[oi + 2] = src[ai + 2];
      outCount++;
    }
    if (insideA !== insideB) {
      const t = (edge - av) / (bv - av);
      const oi = outCount * 3;
      dst[oi] = src[ai] + (src[bi] - src[ai]) * t;
      dst[oi + 1] = src[ai + 1] + (src[bi + 1] - src[ai + 1]) * t;
      dst[oi + 2] = src[ai + 2] + (src[bi + 2] - src[ai + 2]) * t;
      outCount++;
    }
  }
  return outCount;
}

function overheadTriangleBlocksPose(v0, v1, v2, depth, x, y, z, sin, cos, halfWidth, halfLength, hi, lo, tanPitch, signHwPos, signHwNeg, signHlPos, signHlNeg) {
  if ((v0.y - depth > hi && v1.y - depth > hi && v2.y - depth > hi) ||
      (v0.y < lo && v1.y < lo && v2.y < lo)) return false;
  const ax = (v0.x - x) * cos - (v0.z - z) * sin;
  const az = (v0.x - x) * sin + (v0.z - z) * cos;
  const bx = (v1.x - x) * cos - (v1.z - z) * sin;
  const bz = (v1.x - x) * sin + (v1.z - z) * cos;
  const cx = (v2.x - x) * cos - (v2.z - z) * sin;
  const cz = (v2.x - x) * sin + (v2.z - z) * cos;
  // Exact affine convexity reject: if all 3 triangle vertices lie at or below
  // the vehicle's own road plane (+0.08 m), no clipped point can exceed it.
  const surfLim = y + .08;
  if (v0.y <= surfLim + az * tanPitch &&
      v1.y <= surfLim + bz * tanPitch &&
      v2.y <= surfLim + cz * tanPitch) return false;
  if (halfWidth > 0 && ((ax > halfWidth && bx > halfWidth && cx > halfWidth) ||
      (ax < -halfWidth && bx < -halfWidth && cx < -halfWidth))) return false;
  if (halfLength > 0 && ((az > halfLength && bz > halfLength && cz > halfLength) ||
      (az < -halfLength && bz < -halfLength && cz < -halfLength))) return false;
  CLIP_BUF_A[0] = ax; CLIP_BUF_A[1] = v0.y; CLIP_BUF_A[2] = az;
  CLIP_BUF_A[3] = bx; CLIP_BUF_A[4] = v1.y; CLIP_BUF_A[5] = bz;
  CLIP_BUF_A[6] = cx; CLIP_BUF_A[7] = v2.y; CLIP_BUF_A[8] = cz;
  let n = clipPolyHalfSpace(CLIP_BUF_A, 3, CLIP_BUF_B, 0, halfWidth, signHwPos);
  if (n === 0) return false;
  n = clipPolyHalfSpace(CLIP_BUF_B, n, CLIP_BUF_A, 0, -halfWidth, signHwNeg);
  if (n === 0) return false;
  n = clipPolyHalfSpace(CLIP_BUF_A, n, CLIP_BUF_B, 2, halfLength, signHlPos);
  if (n === 0) return false;
  n = clipPolyHalfSpace(CLIP_BUF_B, n, CLIP_BUF_A, 2, -halfLength, signHlNeg);
  if (n === 0) return false;
  // The vehicle's own road cap touches its wheels and is valid support.
  let aboveSurface = false;
  let belowTop = false;
  for (let i = 0; i < n; i++) {
    const py = CLIP_BUF_A[i * 3 + 1];
    const pz = CLIP_BUF_A[i * 3 + 2];
    if (py > y + pz * tanPitch + .08) aboveSurface = true;
    if (py - depth < hi) belowTop = true;
    if (aboveSurface && belowTop) return true;
  }
  return false;
}

function buildChunkOverheadGrid(triangles) {
  const rows = new Map();
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let minCx = Infinity, maxCx = -Infinity, minCz = Infinity, maxCz = -Infinity;
  for (let i = 0; i < triangles.length; i++) {
    const tri = triangles[i];
    const verts = tri.vertices;
    const v0 = verts[0], v1 = verts[1], v2 = verts[2];
    const tMinX = Math.min(v0.x, v1.x, v2.x);
    const tMaxX = Math.max(v0.x, v1.x, v2.x);
    const tMinZ = Math.min(v0.z, v1.z, v2.z);
    const tMaxZ = Math.max(v0.z, v1.z, v2.z);
    if (tMinX < minX) minX = tMinX;
    if (tMaxX > maxX) maxX = tMaxX;
    if (tMinZ < minZ) minZ = tMinZ;
    if (tMaxZ > maxZ) maxZ = tMaxZ;
    const left = Math.floor(tMinX / OVERHEAD_CELL_SIZE);
    const right = Math.floor(tMaxX / OVERHEAD_CELL_SIZE);
    const top = Math.floor(tMinZ / OVERHEAD_CELL_SIZE);
    const bottom = Math.floor(tMaxZ / OVERHEAD_CELL_SIZE);
    if (left < minCx) minCx = left;
    if (right > maxCx) maxCx = right;
    if (top < minCz) minCz = top;
    if (bottom > maxCz) maxCz = bottom;
    const rec = {
      v0, v1, v2, depth: tri.depth,
      minX: tMinX, maxX: tMaxX, minZ: tMinZ, maxZ: tMaxZ,
      multiCell: left !== right || top !== bottom,
      stamp: 0,
    };
    for (let cz = top; cz <= bottom; cz++) {
      let row = rows.get(cz);
      if (!row) { row = new Map(); rows.set(cz, row); }
      for (let cx = left; cx <= right; cx++) {
        let cell = row.get(cx);
        if (!cell) { cell = []; row.set(cx, cell); }
        cell.push(rec);
      }
    }
  }
  return { rows, minX, maxX, minZ, maxZ, minCx, maxCx, minCz, maxCz };
}

let overheadQueryStamp = 0;

// Clip each candidate deck triangle to the vehicle's horizontal footprint.
// The clipped vertices bound the affine deck height above the entire vehicle.
function hasOverheadRoom(overheadByChunk, pose) {
  if (!overheadByChunk || overheadByChunk.size === 0) return true;
  const { x, y, z, yaw, halfWidth, halfLength, minY, maxY } = pose;
  const reach = pose._reach ?? (pose._reach = Math.hypot(halfLength, halfWidth));
  const e = 1e-7;
  const qMinX = x - reach - e, qMaxX = x + reach + e;
  const qMinZ = z - reach - e, qMaxZ = z + reach + e;
  const left = Math.floor((x - reach) / OVERHEAD_CELL_SIZE);
  const right = Math.floor((x + reach) / OVERHEAD_CELL_SIZE);
  const top = Math.floor((z - reach) / OVERHEAD_CELL_SIZE);
  const bottom = Math.floor((z + reach) / OVERHEAD_CELL_SIZE);
  let sin = 0, cos = 0, hi = 0, lo = 0, tanPitch = 0;
  let signHwPos = 0, signHwNeg = 0, signHlPos = 0, signHlNeg = 0;
  let prepared = false;
  let stamp = 0;
  for (const chunk of overheadByChunk.values()) {
    if (chunk.maxX < qMinX || chunk.minX > qMaxX || chunk.maxZ < qMinZ || chunk.minZ > qMaxZ) continue;
    const z0 = top > chunk.minCz ? top : chunk.minCz;
    const z1 = bottom < chunk.maxCz ? bottom : chunk.maxCz;
    const x0 = left > chunk.minCx ? left : chunk.minCx;
    const x1 = right < chunk.maxCx ? right : chunk.maxCx;
    if (!prepared) {
      sin = Math.sin(yaw);
      cos = Math.cos(yaw);
      hi = maxY + .05;
      lo = minY + .05;
      tanPitch = Math.tan(pose.pitch);
      signHwPos = Math.sign(halfWidth);
      signHwNeg = Math.sign(-halfWidth);
      signHlPos = Math.sign(halfLength);
      signHlNeg = Math.sign(-halfLength);
      stamp = ++overheadQueryStamp;
      prepared = true;
    }
    const rows = chunk.rows;
    for (let cz = z0; cz <= z1; cz++) {
      const row = rows.get(cz);
      if (!row) continue;
      for (let cx = x0; cx <= x1; cx++) {
        const cell = row.get(cx);
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const tri = cell[i];
          if (tri.multiCell) {
            if (tri.stamp === stamp) continue;
            tri.stamp = stamp;
          }
          if (tri.maxX < qMinX || tri.minX > qMaxX || tri.maxZ < qMinZ || tri.minZ > qMaxZ) continue;
          if (overheadTriangleBlocksPose(
            tri.v0, tri.v1, tri.v2, tri.depth,
            x, y, z, sin, cos, halfWidth, halfLength, hi, lo, tanPitch,
            signHwPos, signHwNeg, signHlPos, signHlNeg,
          )) return false;
        }
      }
    }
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
  const cosPitch = Math.cos(pose.pitch);
  const reach = (start + length) * cosPitch;
  const end = s + direction * reach / metresPerStation;
  const pieces = lanePiecesBetweenInto(lane, Math.min(s, end), Math.max(s, end), POOL_PIECES_SCRATCH);
  if (direction < 0 && pieces.length > 1) pieces.sort((p, q) => q.end.s - p.end.s);

  let cursor = s, distance = 0;
  for (let i = 0; i < pieces.length; i++) {
    const support = pieces[i];
    const enter = direction > 0 ? support.start.s : support.end.s;
    const exit = direction > 0 ? Math.min(end, support.end.s) : Math.max(end, support.start.s);
    if ((exit - cursor) * direction <= EPS) continue;
    if ((enter - cursor) * direction > SEAM_EPS) break;
    const t = (exit - support.start.s) / (support.end.s - support.start.s);
    const sx = lerp(support.start.x, support.end.x, t);
    const sy = lerp(support.start.y, support.end.y, t);
    const sz = lerp(support.start.z, support.end.z, t);
    const dx = sx - pose.x, dz = sz - pose.z;
    const forward = dx * forwardX + dz * forwardZ;
    // Stop at a seam, turn or grade break instead of extending the tangent off the road.
    if (Math.abs(sy - pose.roadY - forward * grade) > .02 ||
        Math.abs(dx * forwardZ - dz * forwardX) > .24) break;
    cursor = exit;
    distance = forward;
  }
  return Math.min(length, distance / cosPitch - start);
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
  const ownerState = new Map();
  const dirtyOwners = new Set();
  const laneOwners = new Map();
  const compiledLanes = new Map();
  const lanesBySourceKey = new Map();
  const junctionOwners = new Map();
  const activeJunctions = new Map();
  const junctionsBySourceKey = new Map();
  const byRoad = new Map();
  const spatialRows = new Map();
  const overheadByChunk = new Map();
  let spatialQueryStamp = 0;
  let overheadRevision = 0;
  const audible = [];
  const actorState = {
    active: false,
    count: 0,
    anyHasVel: false,
    maxRadius: ACTOR_BODY.radius,
    maxVelReach: 0,
    minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity,
    pool: [],
    cellMap: new Map(),
    activeKeys: [],
    bucketPool: [],
    gridDirty: false,
    gridValid: true,
    ensureGrid() {
      if (!this.gridDirty) return this.gridValid;
      this.gridDirty = false;
      const cellMap = this.cellMap;
      const activeKeys = this.activeKeys;
      const bucketPool = this.bucketPool;
      for (let i = 0; i < activeKeys.length; i++) {
        const key = activeKeys[i];
        const bucket = cellMap.get(key);
        if (bucket) {
          bucket.length = 0;
          bucketPool.push(bucket);
          cellMap.delete(key);
        }
      }
      activeKeys.length = 0;
      let valid = true;
      const pool = this.pool;
      const count = this.count;
      for (let i = 0; i < count; i++) {
        const actor = pool[i];
        const cx = Math.floor(actor.x / ACTOR_CELL_SIZE);
        const cz = Math.floor(actor.z / ACTOR_CELL_SIZE);
        if (cx <= -SMI_CELL_LIMIT || cx >= SMI_CELL_LIMIT || cz <= -SMI_CELL_LIMIT || cz >= SMI_CELL_LIMIT) {
          valid = false;
          break;
        }
        const key = (cx + SMI_CELL_BIAS) * SMI_CELL_STRIDE + (cz + SMI_CELL_BIAS);
        let bucket = cellMap.get(key);
        if (!bucket) {
          bucket = bucketPool.length ? bucketPool.pop() : [];
          cellMap.set(key, bucket);
          activeKeys.push(key);
        }
        bucket.push(actor);
      }
      this.gridValid = valid;
      return valid;
    },
  };
  // Reusable per-tick spatial grid & scratch sets for syncTraffic / sync.
  const trackedGridMap = new Map();
  const trackedGridKeys = [];
  const trackedBucketPool = [];
  const trackedFallbackList = [];
  const newlyActive = new Set();
  const nearbyLanes = new Set();
  const seenCandidates = new Set();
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
  let rejections = {}, counts = {};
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
  function compareGroups(a, b) {
    const la = a.lane, lb = b.lane;
    if (la !== lb) {
      if (la.orderOwnerKey < lb.orderOwnerKey) return -1;
      if (la.orderOwnerKey > lb.orderOwnerKey) return 1;
      if (la.orderRoadIdx !== lb.orderRoadIdx) return la.orderRoadIdx - lb.orderRoadIdx;
      if (la.orderLaneIdx !== lb.orderLaneIdx) return la.orderLaneIdx - lb.orderLaneIdx;
      if (la.key < lb.key) return -1;
      if (la.key > lb.key) return 1;
    }
    return a.first - b.first;
  }
  function removeGroupsFromSpatialGrid(groups) {
    if (!groups) return;
    for (let gi = 0; gi < groups.length; gi++) {
      const group = groups[gi];
      for (let cz = group.top; cz <= group.bottom; cz++) {
        const row = spatialRows.get(cz);
        if (!row) continue;
        for (let cx = group.left; cx <= group.right; cx++) {
          const cell = row.get(cx);
          if (!cell) continue;
          const idx = cell.indexOf(group);
          if (idx >= 0) {
            cell.splice(idx, 1);
            if (cell.length === 0) row.delete(cx);
          }
        }
        if (row.size === 0) spatialRows.delete(cz);
      }
    }
  }
  function addGroupsToSpatialGrid(groups, dirtyCells) {
    for (let gi = 0; gi < groups.length; gi++) {
      const group = groups[gi];
      for (let cz = group.top; cz <= group.bottom; cz++) {
        let row = spatialRows.get(cz);
        if (!row) { row = new Map(); spatialRows.set(cz, row); }
        for (let cx = group.left; cx <= group.right; cx++) {
          let cell = row.get(cx);
          if (!cell) { cell = []; row.set(cx, cell); }
          cell.push(group);
          if (cell.length > 1) dirtyCells.add(cell);
        }
      }
    }
  }
  function detachJunctionFromSourceKeys(jId, junction, dirtySignalSourceKeys) {
    const approaches = junction?.approaches;
    if (!approaches) return;
    for (const approach of approaches) {
      const set = junctionsBySourceKey.get(approach.sourceKey);
      if (set) {
        set.delete(jId);
        if (set.size === 0) junctionsBySourceKey.delete(approach.sourceKey);
      }
      dirtySignalSourceKeys.add(approach.sourceKey);
    }
  }
  function attachJunctionToSourceKeys(jId, junction, dirtySignalSourceKeys) {
    const approaches = junction?.approaches;
    if (!approaches) return;
    for (const approach of approaches) {
      let set = junctionsBySourceKey.get(approach.sourceKey);
      if (!set) { set = new Set(); junctionsBySourceKey.set(approach.sourceKey, set); }
      set.add(jId);
      dirtySignalSourceKeys.add(approach.sourceKey);
    }
  }
  function selectDeterministicJunction(jOwners) {
    let bestKey = null;
    let bestJunction = null;
    for (const [oKey, junction] of jOwners) {
      if (bestKey === null || oKey > bestKey) {
        bestKey = oKey;
        bestJunction = junction;
      }
    }
    return bestJunction;
  }
  function computeLaneStops(lane) {
    lane.stops = [];
    const approaches = byRoad.get(lane.sourceKey);
    if (!approaches) return;
    const pieces = lane.pieces;
    const pieceCount = pieces.length;
    for (let ai = 0; ai < approaches.length; ai++) {
      const { id, junction, setback } = approaches[ai];
      const jx = junction.x, jy = junction.y, jz = junction.z;
      let bestDist = Infinity, bestS = 0, bestAxis = null;
      for (let pi = 0; pi < pieceCount; pi++) {
        const piece = pieces[pi];
        const a = piece.start, b = piece.end;
        const minX = a.x < b.x ? a.x : b.x, maxX = a.x > b.x ? a.x : b.x;
        if (jx < minX - 14 || jx > maxX + 14) continue;
        const minZ = a.z < b.z ? a.z : b.z, maxZ = a.z > b.z ? a.z : b.z;
        if (jz < minZ - 14 || jz > maxZ + 14) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        const lenSq = dx * dx + dz * dz;
        const t = THREE.MathUtils.clamp(((jx - a.x) * dx + (jz - a.z) * dz) / (lenSq || 1), 0, 1);
        const s = lerp(a.s, b.s, t);
        const px = a.x + dx * t, py = lerp(a.y, b.y, t), pz = a.z + dz * t;
        const distance = Math.hypot(px - jx, pz - jz);
        if (Math.abs(py - jy) > 1.5 || distance > 14 || distance >= bestDist) continue;
        bestDist = distance;
        bestS = s;
        bestAxis = intersectionSignalAxis(dx, dz);
      }
      if (bestAxis !== null) {
        lane.stops.push({ id, axis: bestAxis, line: bestS - lane.direction * setback, junctionS: bestS, setback });
      }
    }
  }
  function syncTrackedForLane(laneKey, lane) {
    const cars = tracked.get(laneKey);
    if (!cars) return;
    if (!lane.stops.length && !actorState.active) {
      tracked.delete(laneKey);
    } else {
      for (const car of cars.values()) {
        car.lane = lane;
        car.pieceLane = null;
        car.x = NaN;
        car.z = NaN;
        car.cachedPoseValid = false;
        car.cachedOverheadRev = -1;
      }
    }
  }
  function register(key, roads, signals = []) {
    if (disposed || !enabled) return;
    owners.set(key, roads);
    signalOwners.set(key, signals);
    dirtyOwners.add(key);
    dirty = true;
    clear();
  }
  function unregister(key) {
    if (!owners.delete(key)) return;
    signalOwners.delete(key);
    dirtyOwners.add(key);
    dirty = true;
    clear();
  }
  function rebuild() {
    if (dirtyOwners.size === 0) {
      dirty = false;
      return;
    }
    const dirtyLaneKeys = new Set();
    const dirtySignalSourceKeys = new Set();
    let overheadChanged = false;

    for (const ownerKey of dirtyOwners) {
      // 1. Remove previous contribution of this owner (if any).
      const prev = ownerState.get(ownerKey);
      if (prev) {
        if (prev.rejections) {
          for (const [reason, count] of prev.rejections) {
            const next = (rejections[reason] ?? 0) - count;
            if (next <= 0) delete rejections[reason];
            else rejections[reason] = next;
          }
        }
        for (const laneKey of prev.laneKeys) {
          const ownerMap = laneOwners.get(laneKey);
          if (ownerMap) {
            ownerMap.delete(ownerKey);
            if (ownerMap.size === 0) laneOwners.delete(laneKey);
          }
          dirtyLaneKeys.add(laneKey);
        }
        if (prev.junctionIds) {
          for (const jId of prev.junctionIds) {
            const jOwners = junctionOwners.get(jId);
            if (jOwners) {
              jOwners.delete(ownerKey);
              const oldActive = activeJunctions.get(jId);
              if (oldActive) detachJunctionFromSourceKeys(jId, oldActive, dirtySignalSourceKeys);
              if (jOwners.size === 0) {
                junctionOwners.delete(jId);
                activeJunctions.delete(jId);
              } else {
                const replacement = selectDeterministicJunction(jOwners);
                activeJunctions.set(jId, replacement);
                attachJunctionToSourceKeys(jId, replacement, dirtySignalSourceKeys);
              }
            }
          }
        }
        if (prev.hasOverhead) {
          overheadByChunk.delete(ownerKey);
          overheadChanged = true;
        }
        ownerState.delete(ownerKey);
      }

      // 2. Add new contribution if owner is still registered.
      const roads = owners.get(ownerKey);
      if (roads) {
        const signals = signalOwners.get(ownerKey) ?? [];
        const laneKeys = new Set();
        const perLanePieces = new Map();
        let ownerRejections = null;
        let chunkOverhead = null;

        for (let ri = 0; ri < roads.length; ri++) {
          const road = roads[ri];
          if (road.overhead && road.overhead.length) {
            if (!chunkOverhead) chunkOverhead = [];
            for (let oi = 0; oi < road.overhead.length; oi++) chunkOverhead.push(road.overhead[oi]);
          }
          if (road.reason) {
            rejections[road.reason] = (rejections[road.reason] ?? 0) + 1;
            if (!ownerRejections) ownerRejections = new Map();
            ownerRejections.set(road.reason, (ownerRejections.get(road.reason) ?? 0) + 1);
          }
          const roadLanes = road.lanes;
          if (!roadLanes) continue;
          for (let li = 0; li < roadLanes.length; li++) {
            const lane = roadLanes[li];
            const laneKey = lane.key;
            let contrib = perLanePieces.get(laneKey);
            if (!contrib) {
              contrib = { meta: lane, sourceKey: road.sourceKey, roadIdx: ri, laneIdx: li, pieces: [] };
              perLanePieces.set(laneKey, contrib);
              laneKeys.add(laneKey);
            }
            const lp = lane.pieces;
            for (let pi = 0; pi < lp.length; pi++) contrib.pieces.push(lp[pi]);
          }
        }

        for (const [laneKey, contrib] of perLanePieces) {
          let ownerMap = laneOwners.get(laneKey);
          if (!ownerMap) { ownerMap = new Map(); laneOwners.set(laneKey, ownerMap); }
          ownerMap.set(ownerKey, contrib);
          dirtyLaneKeys.add(laneKey);
        }

        let hasOverhead = false;
        if (chunkOverhead && chunkOverhead.length) {
          overheadByChunk.set(ownerKey, buildChunkOverheadGrid(chunkOverhead));
          hasOverhead = true;
          overheadChanged = true;
        }

        let junctionIds = null;
        for (let si = 0; si < signals.length; si++) {
          const signal = signals[si];
          if (!signal.junction) continue;
          const jId = signal.junctionId;
          if (!junctionIds) junctionIds = new Set();
          junctionIds.add(jId);
          const oldActive = activeJunctions.get(jId);
          if (oldActive) detachJunctionFromSourceKeys(jId, oldActive, dirtySignalSourceKeys);
          let jOwners = junctionOwners.get(jId);
          if (!jOwners) { jOwners = new Map(); junctionOwners.set(jId, jOwners); }
          jOwners.set(ownerKey, signal.junction);
          const chosen = selectDeterministicJunction(jOwners);
          activeJunctions.set(jId, chosen);
          attachJunctionToSourceKeys(jId, chosen, dirtySignalSourceKeys);
        }

        ownerState.set(ownerKey, { laneKeys, rejections: ownerRejections, junctionIds, hasOverhead });
      }
    }
    dirtyOwners.clear();
    if (overheadChanged) overheadRevision++;

    // 3. Rebuild byRoad entries ONLY for affected signal sourceKeys.
    const dirtyStopLanes = new Set();
    for (const sourceKey of dirtySignalSourceKeys) {
      const jSet = junctionsBySourceKey.get(sourceKey);
      if (!jSet || jSet.size === 0) {
        byRoad.delete(sourceKey);
      } else {
        const list = [];
        for (const jId of jSet) {
          const junction = activeJunctions.get(jId);
          if (!junction) continue;
          for (const approach of junction.approaches) {
            if (approach.sourceKey === sourceKey) {
              list.push({ id: jId, junction, setback: approach.setback });
            }
          }
        }
        if (list.length > 1) {
          list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        }
        if (list.length) byRoad.set(sourceKey, list);
        else byRoad.delete(sourceKey);
      }
      const laneSet = lanesBySourceKey.get(sourceKey);
      if (laneSet) {
        for (const laneKey of laneSet) {
          if (!dirtyLaneKeys.has(laneKey)) dirtyStopLanes.add(laneKey);
        }
      }
    }

    // 4. Recompile ONLY affected lanes and update spatialGrid incrementally.
    const dirtyCells = new Set();
    for (const laneKey of dirtyLaneKeys) {
      const oldLane = compiledLanes.get(laneKey);
      if (oldLane) {
        removeGroupsFromSpatialGrid(oldLane.groups);
        const oldSourceSet = lanesBySourceKey.get(oldLane.sourceKey);
        if (oldSourceSet) {
          oldSourceSet.delete(laneKey);
          if (oldSourceSet.size === 0) lanesBySourceKey.delete(oldLane.sourceKey);
        }
      }
      const ownerMap = laneOwners.get(laneKey);
      if (!ownerMap || ownerMap.size === 0) {
        compiledLanes.delete(laneKey);
        tracked.delete(laneKey);
        continue;
      }
      // Preserve exact load-order independence: lane metadata comes from the
      // lexicographically smallest owner key (identical to sorted owners scan).
      let baseOwnerKey = null;
      let baseContrib = null;
      let totalPieces = 0;
      for (const [oKey, contrib] of ownerMap) {
        totalPieces += contrib.pieces.length;
        if (baseOwnerKey === null || oKey < baseOwnerKey) {
          baseOwnerKey = oKey;
          baseContrib = contrib;
        }
      }
      const pieces = new Array(totalPieces);
      let cursor = 0;
      let isSorted = true;
      let prevStartS = -Infinity, prevEndS = -Infinity;
      const contribs = ownerMap.size === 1
        ? ownerMap.values()
        : [...ownerMap.keys()].sort().map(k => ownerMap.get(k));
      for (const contrib of contribs) {
        const cp = contrib.pieces;
        for (let i = 0; i < cp.length; i++) {
          const piece = cp[i];
          const ss = piece.start.s, es = piece.end.s;
          if (ss < prevStartS || (ss === prevStartS && es < prevEndS)) isSorted = false;
          prevStartS = ss;
          prevEndS = es;
          pieces[cursor++] = piece;
        }
      }
      if (!isSorted) pieces.sort((a, b) => a.start.s - b.start.s || a.end.s - b.end.s);

      const spacing = oldLane ? oldLane.spacing : (28 + hash(laneKey) * 14);
      const phase = oldLane ? oldLane.phase : (spacing * hash(laneKey + ':phase'));
      const maxEnd = new Float64Array(totalPieces);
      let end = -Infinity;
      for (let i = 0; i < totalPieces; i++) {
        const es = pieces[i].end.s;
        if (es > end) end = es;
        maxEnd[i] = end;
      }

      const lane = {
        ...baseContrib.meta,
        sourceKey: baseContrib.sourceKey,
        orderOwnerKey: baseOwnerKey,
        orderRoadIdx: baseContrib.roadIdx,
        orderLaneIdx: baseContrib.laneIdx,
        pieces,
        spacing,
        phase,
        maxEnd,
        stops: [],
        groups: [],
      };
      computeLaneStops(lane);

      // Consecutive pieces in the exact same broad-phase cells have the same
      // query order. Index their combined box and keep exact per-piece tests.
      let group = null;
      const groups = lane.groups;
      for (let i = 0; i < totalPieces; i++) {
        const { start, end: pieceEnd } = pieces[i];
        const minX = start.x < pieceEnd.x ? start.x : pieceEnd.x;
        const maxX = start.x > pieceEnd.x ? start.x : pieceEnd.x;
        const minZ = start.z < pieceEnd.z ? start.z : pieceEnd.z;
        const maxZ = start.z > pieceEnd.z ? start.z : pieceEnd.z;
        const left = Math.floor(minX / SPATIAL_CELL_SIZE);
        const right = Math.floor(maxX / SPATIAL_CELL_SIZE);
        const top = Math.floor(minZ / SPATIAL_CELL_SIZE);
        const bottom = Math.floor(maxZ / SPATIAL_CELL_SIZE);
        if (group && group.left === left && group.right === right && group.top === top && group.bottom === bottom) {
          group.end = i + 1;
          if (minX < group.minX) group.minX = minX;
          if (maxX > group.maxX) group.maxX = maxX;
          if (minZ < group.minZ) group.minZ = minZ;
          if (maxZ > group.maxZ) group.maxZ = maxZ;
        } else {
          group = {
            lane, first: i, end: i + 1,
            left, right, top, bottom,
            minX, maxX, minZ, maxZ,
            multiCell: left !== right || top !== bottom,
            stamp: 0,
          };
          groups.push(group);
        }
      }
      addGroupsToSpatialGrid(groups, dirtyCells);
      compiledLanes.set(laneKey, lane);
      let sourceSet = lanesBySourceKey.get(lane.sourceKey);
      if (!sourceSet) { sourceSet = new Set(); lanesBySourceKey.set(lane.sourceKey, sourceSet); }
      sourceSet.add(laneKey);
      syncTrackedForLane(laneKey, lane);
    }
    for (const cell of dirtyCells) {
      if (cell.length > 1) cell.sort(compareGroups);
    }

    // 5. Recompute stops only for existing lanes whose signal sourceKey changed.
    for (const laneKey of dirtyStopLanes) {
      const lane = compiledLanes.get(laneKey);
      if (!lane) continue;
      computeLaneStops(lane);
      syncTrackedForLane(laneKey, lane);
    }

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
  function resolveCarPiece(car, lane, s) {
    if (car.pieceLane === lane && car.piece && car.piece.start.s <= s && car.piece.end.s >= s) {
      const idx = car.pieceIdx;
      if (idx === 0 || lane.maxEnd[idx - 1] < s) return car.piece;
    }
    const idx = findLanePieceIndexAt(lane, s);
    if (idx < 0) {
      car.piece = null;
      car.pieceIdx = -1;
      car.pieceLane = null;
      return null;
    }
    const piece = lane.pieces[idx];
    car.piece = piece;
    car.pieceIdx = idx;
    car.pieceLane = lane;
    return piece;
  }
  function resolveCarPose(car) {
    if (car.cachedPoseValid && car.cachedLane === car.lane && car.cachedS === car.s) {
      return car.cachedPose;
    }
    const piece = resolveCarPiece(car, car.lane, car.s);
    const pose = piece ? vehiclePose(car.lane, piece, car.s, car.type) : null;
    car.cachedLane = car.lane;
    car.cachedS = car.s;
    car.cachedPose = pose;
    car.cachedPoseValid = true;
    return pose;
  }
  function syncTraffic(candidates, x, z, range, signalSeconds) {
    const dt = Math.min(.25, time - simulatedAt);
    simulatedAt = time;
    newlyActive.clear();
    nearbyLanes.clear();

    // Build a lazy 20m spatial grid of tracked cars ONLY if a new candidate
    // reaches the footprint overlap check. Within 3x3 cells, vehiclePose() is
    // computed lazily only for nearby tracked cars instead of all tracked cars.
    let trackedGridReady = false;
    function insertTrackedIntoGrid(car, cx, cz) {
      if (cx > -SMI_CELL_LIMIT && cx < SMI_CELL_LIMIT && cz > -SMI_CELL_LIMIT && cz < SMI_CELL_LIMIT) {
        const key = (cx + SMI_CELL_BIAS) * SMI_CELL_STRIDE + (cz + SMI_CELL_BIAS);
        let bucket = trackedGridMap.get(key);
        if (!bucket) {
          bucket = trackedBucketPool.length ? trackedBucketPool.pop() : [];
          trackedGridMap.set(key, bucket);
          trackedGridKeys.push(key);
        }
        bucket.push(car);
      } else {
        trackedFallbackList.push(car);
      }
    }
    function ensureTrackedGrid() {
      if (trackedGridReady) return;
      trackedGridReady = true;
      for (let i = 0; i < trackedGridKeys.length; i++) {
        const key = trackedGridKeys[i];
        const bucket = trackedGridMap.get(key);
        if (bucket) {
          bucket.length = 0;
          trackedBucketPool.push(bucket);
          trackedGridMap.delete(key);
        }
      }
      trackedGridKeys.length = 0;
      trackedFallbackList.length = 0;
      for (const cars of tracked.values()) {
        for (const car of cars.values()) {
          let cxPos = car.x, czPos = car.z;
          if (!Number.isFinite(cxPos)) {
            const p = resolveCarPiece(car, car.lane, car.s);
            if (!p) continue;
            const t = (car.s - p.start.s) / (p.end.s - p.start.s);
            cxPos = lerp(p.start.x, p.end.x, t);
            czPos = lerp(p.start.z, p.end.z, t);
            car.x = cxPos;
            car.z = czPos;
          }
          insertTrackedIntoGrid(car, Math.floor(cxPos / TRACKED_CELL_SIZE), Math.floor(czPos / TRACKED_CELL_SIZE));
        }
      }
    }
    function poseOverlapsTracked(pose) {
      ensureTrackedGrid();
      const cx = Math.floor(pose.x / TRACKED_CELL_SIZE);
      const cz = Math.floor(pose.z / TRACKED_CELL_SIZE);
      if (cx > -SMI_CELL_LIMIT && cx < SMI_CELL_LIMIT && cz > -SMI_CELL_LIMIT && cz < SMI_CELL_LIMIT) {
        for (let ox = -1; ox <= 1; ox++) {
          const rowBase = (cx + ox + SMI_CELL_BIAS) * SMI_CELL_STRIDE;
          for (let oz = -1; oz <= 1; oz++) {
            const bucket = trackedGridMap.get(rowBase + (cz + oz + SMI_CELL_BIAS));
            if (!bucket) continue;
            for (let bi = 0; bi < bucket.length; bi++) {
              const other = bucket[bi];
              const dx = pose.x - other.x, dz = pose.z - other.z;
              if (dx * dx + dz * dz > MAX_OVERLAP_DIST_SQ) continue;
              const otherPose = resolveCarPose(other);
              if (otherPose && vehicleFootprintsOverlap(pose, otherPose, 0.5)) return true;
            }
          }
        }
        for (let i = 0; i < trackedFallbackList.length; i++) {
          const otherPose = resolveCarPose(trackedFallbackList[i]);
          if (otherPose && vehicleFootprintsOverlap(pose, otherPose, 0.5)) return true;
        }
        return false;
      }
      for (const cars of tracked.values()) {
        for (const other of cars.values()) {
          const otherPose = resolveCarPose(other);
          if (otherPose && vehicleFootprintsOverlap(pose, otherPose, 0.5)) return true;
        }
      }
      return false;
    }

    const yieldActive = actorState.active;
    const hasYieldActors = yieldActive && actorState.count > 0;
    for (let ci = 0; ci < candidates.length; ci++) {
      const candidate = candidates[ci];
      const { lane, id, s, piece } = candidate;
      if (!lane.stops.length && !yieldActive) continue;
      nearbyLanes.add(lane.key);
      let cars = tracked.get(lane.key);
      if (!cars) { tracked.set(lane.key, cars = new Map()); newlyActive.add(lane.key); }
      if (cars.has(id)) continue;
      const type = vehicleType(id, lane), envelope = VEHICLE_BOUNDS[type];
      const { halfLength } = envelope;
      // Cheap pure-rejection checks first before pose/overhead/pedestrian geometry work.
      const wasActive = !newlyActive.has(lane.key);
      let blockedByStop = false;
      const stops = lane.stops;
      for (let si = 0; si < stops.length; si++) {
        const stop = stops[si];
        const progress = (s - stop.line) * lane.direction;
        const boxSpan = (stop.setback ?? 8) * 2 + halfLength + 1.5;
        if (wasActive ? (progress >= -halfLength - 1 && progress < Math.max(65, boxSpan))
          : (progress >= -halfLength - 1 && progress < boxSpan)) {
          blockedByStop = true;
          break;
        }
      }
      if (blockedByStop) continue;
      let stoppedInLane = 0;
      let tooCloseInLane = false;
      for (const car of cars.values()) {
        if (car.speed < 0.5) stoppedInLane++;
        if (Math.abs(car.s - s) < car.halfLength + halfLength + QUEUE_STOPPED_GAP) {
          tooCloseInLane = true;
          break;
        }
      }
      if (tooCloseInLane || stoppedInLane >= MAX_STOPPED_QUEUE_PER_LANE) continue;
      const pose = vehiclePose(lane, piece, s, type);
      if (!pose || !hasOverheadRoom(overheadByChunk, pose)) continue;
      if (hasYieldActors && pedestrianRoom(lane, s, envelope, actorState) < YIELD_CLEARANCE + 1.5) continue;
      if (poseOverlapsTracked(pose)) continue;
      const newCar = {
        id, lane, s, speed: 9, halfLength, type, enteredAt: time,
        x: pose.x, z: pose.z,
        piece, pieceIdx: -1, pieceLane: null,
        cachedLane: lane, cachedS: s, cachedPose: pose, cachedPoseValid: true,
        cachedOverheadRev: overheadRevision, cachedOverheadOk: true,
      };
      cars.set(id, newCar);
      if (trackedGridReady) {
        insertTrackedIntoGrid(newCar, Math.floor(pose.x / TRACKED_CELL_SIZE), Math.floor(pose.z / TRACKED_CELL_SIZE));
      }
    }
    const output = yieldActive ? [] : candidates.filter(candidate => !candidate.lane.stops.length);
    const rangeSq = range * range;
    const keepRangeSq = (range + 35) * (range + 35);
    for (const [key, cars] of tracked) {
      let ordered;
      if (cars.size === 1) {
        ordered = cars.values();
      } else {
        ordered = [...cars.values()].sort((a, b) => (b.s - a.s) * a.lane.direction);
      }
      let leader = null;
      for (const car of ordered) {
        const { lane, halfLength } = car, direction = lane.direction;
        const elapsed = car.enteredAt === time ? 0 : dt;
        const progress = car.s * direction;
        const minFollowGap = leader && leader.speed < 0.5 ? QUEUE_STOPPED_GAP : 2;
        let room = leader ? Math.max(0, leader.s * direction - progress - leader.halfLength - halfLength - minFollowGap) : Infinity;
        const stops = lane.stops;
        for (let si = 0; si < stops.length; si++) {
          const stop = stops[si];
          const gap = stop.line * direction - progress - halfLength;
          if (gap >= -EPS) {
            const redOrYellow = intersectionSignalPhase(signalSeconds, stop.axis) !== 'green';
            const junctionExit = (stop.junctionS ?? stop.line) * direction + (stop.setback ?? 8) + halfLength * 2 + 2;
            const exitBlocked = Boolean(leader && leader.speed < 1.5 && (leader.s * direction - leader.halfLength) < junctionExit);
            if (redOrYellow || exitBlocked) room = Math.min(room, Math.max(0, gap));
          }
        }
        const actorRoom = hasYieldActors ? pedestrianRoom(lane, car.s, VEHICLE_BOUNDS[car.type], actorState) : Infinity;
        const brakingDist = computeBrakingDistance(car.speed, 3.0);
        const yielding = Number.isFinite(actorRoom) && actorRoom <= room && actorRoom < Math.max(CRUISE_SPEED ** 2 / 6, brakingDist + 2.0);
        room = Math.min(room, actorRoom);
        const target = Math.min(CRUISE_SPEED, Math.sqrt(2 * 3 * room));
        const maxDecel = yielding ? 5.5 : 4.0;
        const speed = THREE.MathUtils.clamp(target, car.speed - maxDecel * elapsed, car.speed + 2 * elapsed);
        const travel = Math.min(room, (car.speed + speed) * .5 * elapsed);
        car.speed = travel >= room ? 0 : speed;
        if (travel !== 0) {
          car.s += direction * travel;
          car.cachedPoseValid = false;
          car.cachedOverheadRev = -1;
        }
        const piece = resolveCarPiece(car, lane, car.s);
        if (!piece) { cars.delete(car.id); continue; }
        const pt = (car.s - piece.start.s) / (piece.end.s - piece.start.s);
        const px = lerp(piece.start.x, piece.end.x, pt);
        const pz = lerp(piece.start.z, piece.end.z, pt);
        car.x = px;
        car.z = pz;
        const distance = (px - x) * (px - x) + (pz - z) * (pz - z);
        if (distance > keepRangeSq) { cars.delete(car.id); continue; }
        leader = car;
        if (distance <= rangeSq) {
          output.push({
            car, id: car.id, lane, s: car.s, speed: car.speed, halfLength, type: car.type,
            enteredAt: car.enteredAt, piece, distance, yielding,
          });
        }
      }
      if (!cars.size && !nearbyLanes.has(key)) tracked.delete(key);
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
    seenCandidates.clear();
    const seen = seenCandidates;
    const { x, z } = cameraWorld;
    const rangeSq = range * range;
    const e = 1e-7;
    const loX = x - range - e, hiX = x + range + e;
    const loZ = z - range - e, hiZ = z + range + e;
    const left = Math.floor((x - range) / SPATIAL_CELL_SIZE);
    const right = Math.floor((x + range) / SPATIAL_CELL_SIZE);
    const top = Math.floor((z - range) / SPATIAL_CELL_SIZE);
    const bottom = Math.floor((z + range) / SPATIAL_CELL_SIZE);
    const stamp = ++spatialQueryStamp;
    for (let cz = top; cz <= bottom; cz++) {
      const row = spatialRows.get(cz);
      if (!row) continue;
      for (let cx = left; cx <= right; cx++) {
        const cell = row.get(cx);
        if (!cell) continue;
        for (let gi = 0; gi < cell.length; gi++) {
          const group = cell[gi];
          if (group.multiCell) {
            if (group.stamp === stamp) continue;
            group.stamp = stamp;
          }
          if (group.maxX < loX || group.minX > hiX || group.maxZ < loZ || group.minZ > hiZ) continue;
          const { lane, first, end } = group;
          const { spacing, pieces } = lane;
          const phase = lane.phase + time * lane.direction * 9;
          const laneKeyPrefix = lane.key + ':';
          for (let j = first; j < end; j++) {
            const piece = pieces[j];
            const a = piece.start, b = piece.end;
            const invDs = 1 / (b.s - a.s);
            for (let i = Math.ceil((a.s - phase) / spacing); phase + i * spacing < b.s; i++) {
              const id = laneKeyPrefix + i;
              if (seen.has(id)) continue;
              const s = phase + i * spacing;
              const t = (s - a.s) * invDs;
              const px = a.x + (b.x - a.x) * t;
              const pz = a.z + (b.z - a.z) * t;
              const distance = (px - x) * (px - x) + (pz - z) * (pz - z);
              if (distance > rangeSq) continue;
              seen.add(id);
              candidates.push({ id, s, lane, piece, distance });
            }
          }
        }
      }
    }
    candidates = syncTraffic(candidates, x, z, range, signalSeconds);
    candidates.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
    const tCandEnd = syncNowMs();

    // Phase 2: pose transform, instance matrices, colors & collision envelopes
    const tTransformStart = tCandEnd;
    root.position.set(renderOriginX, 0, renderOriginZ);
    clear();
    let count = 0;
    const bodyModelAttr = meshes[0]?.geometry?.attributes?.vehicleModel ?? null;
    const trimModelAttr = meshes[1]?.geometry?.attributes?.vehicleModel ?? null;
    for (let ci = 0; ci < candidates.length; ci++) {
      if (count >= limit) break;
      const cand = candidates[ci];
      const { id, s, lane, piece, speed = CRUISE_SPEED, yielding = false, car } = cand;
      const type = cand.type ?? vehicleType(id, lane);
      let pose;
      if (car && car.cachedPoseValid && car.cachedLane === lane && car.cachedS === s) {
        pose = car.cachedPose;
      } else {
        pose = vehiclePose(lane, piece, s, type);
        if (car) {
          car.cachedLane = lane;
          car.cachedS = s;
          car.cachedPose = pose;
          car.cachedPoseValid = true;
          car.cachedOverheadRev = -1;
        }
      }
      if (!pose) continue;
      let overheadOk;
      if (car && car.cachedOverheadRev === overheadRevision) {
        overheadOk = car.cachedOverheadOk;
      } else {
        overheadOk = hasOverheadRoom(overheadByChunk, pose);
        if (car) {
          car.cachedOverheadRev = overheadRevision;
          car.cachedOverheadOk = overheadOk;
        }
      }
      if (!overheadOk) continue;
      if (excludeVehicle && Math.abs(pose.y - excludeVehicle.y) < 3.5 &&
          Math.hypot(pose.x - excludeVehicle.x, pose.z - excludeVehicle.z) < (excludeVehicle.radius ?? 7.5)) continue;
      const bus = type === 'bus', { width, length, height, lampY } = VEHICLE_MODELS[type];
      body.position.set(pose.x - renderOriginX, pose.y + BODY_LIFT, pose.z - renderOriginZ);
      body.rotation.set(-pose.pitch, pose.yaw, 0, 'YXZ');
      body.updateMatrix();
      placePart(meshes[0], height / 2, 0, width, height, length, count);
      meshes[1].setMatrixAt(count, matrix);
      const modelIdx = modelIndexByType[type] ?? -1;
      if (bodyModelAttr) bodyModelAttr.setX(count, modelIdx);
      if (trimModelAttr) trimModelAttr.setX(count, modelIdx);
      placePart(meshes[2], lampY, length / 2 - .0125, width, .18, .025, count * 2);
      placePart(meshes[2], lampY, -length / 2 + .0125, width, .15, .025, count * 2 + 1);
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
      audible.push({
        id, type, x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, speed, yielding,
        state: speed === 0 ? 'stopped' : yielding ? 'yielding' : 'moving',
        halfWidth: pose.halfWidth, halfLength: pose.halfLength, minY: pose.minY, maxY: pose.maxY,
        roadY: pose.roadY, grade,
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
    ownerState.clear();
    dirtyOwners.clear();
    laneOwners.clear();
    compiledLanes.clear();
    lanesBySourceKey.clear();
    junctionOwners.clear();
    activeJunctions.clear();
    junctionsBySourceKey.clear();
    byRoad.clear();
    spatialRows.clear();
    overheadByChunk.clear();
    tracked.clear();
    trackedGridMap.clear();
    trackedGridKeys.length = 0;
    trackedBucketPool.length = 0;
    trackedFallbackList.length = 0;
    newlyActive.clear();
    nearbyLanes.clear();
    seenCandidates.clear();
    actorState.active = false;
    actorState.count = 0;
    actorState.minX = Infinity;
    actorState.maxX = -Infinity;
    actorState.minZ = Infinity;
    actorState.maxZ = -Infinity;
    actorState.pool.length = 0;
    actorState.cellMap.clear();
    actorState.activeKeys.length = 0;
    actorState.bucketPool.length = 0;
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
    update(dt, options) {
      if (disposed || !enabled) return;
      if (options?.yieldActors || actorState.active) {
        actorState.active = true;
        const src = options?.yieldActors;
        const pool = actorState.pool;
        let count = 0;
        let anyHasVel = false;
        let maxRadius = ACTOR_BODY.radius;
        let maxVelReach = 0;
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        if (src && src.length) {
          for (let i = 0; i < src.length; i++) {
            const actor = src[i];
            if (!actor) continue;
            const ax = actor.x, ay = actor.y, az = actor.z;
            if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az)) continue;
            let slot = pool[count];
            if (!slot) {
              slot = { x: 0, y: 0, z: 0, radius: ACTOR_BODY.radius, vx: 0, vz: 0, hasVel: false };
              pool[count] = slot;
            }
            slot.x = ax;
            slot.y = ay;
            slot.z = az;
            if (ax < minX) minX = ax;
            if (ax > maxX) maxX = ax;
            if (az < minZ) minZ = az;
            if (az > maxZ) maxZ = az;
            const r = actor.radius;
            const radius = Number.isFinite(r) && r > 0 ? r : ACTOR_BODY.radius;
            slot.radius = radius;
            if (radius > maxRadius) maxRadius = radius;
            const vx = actor.vx, vz = actor.vz;
            const hasVel = Number.isFinite(vx) && Number.isFinite(vz) && (vx * vx + vz * vz > 0.0625);
            slot.vx = hasVel ? vx : 0;
            slot.vz = hasVel ? vz : 0;
            slot.hasVel = hasVel;
            if (hasVel) {
              anyHasVel = true;
              const reach = Math.max(Math.abs(vx), Math.abs(vz)) * 0.7;
              if (reach > maxVelReach) maxVelReach = reach;
            }
            count++;
          }
        }
        actorState.count = count;
        actorState.anyHasVel = anyHasVel;
        actorState.maxRadius = maxRadius;
        actorState.maxVelReach = maxVelReach;
        actorState.minX = minX;
        actorState.maxX = maxX;
        actorState.minZ = minZ;
        actorState.maxZ = maxZ;
        actorState.gridDirty = true;
      }
      if (Number.isFinite(dt) && dt > 0) time += dt;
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
