import { blendPreset } from './time-of-day.mjs';
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {allowsMotorMarkings,roadBridgeSection} from './road-sections.mjs';
import { regionContains } from './surface-openings.mjs';
import { SCENIC_COMPOUNDS, compoundAirClearances } from './scenic-compounds.mjs';
import { conflictsWithLandscapeAir } from './landscape-assembly.mjs';
import { MEMORIAL_FACADES } from './heritage-sites.mjs';
import { canopyCellPoint, setCanopyAttributes } from './canopy-foliage.mjs';
import {voxelTreeLook} from './environment-variants.mjs';
import {addEyeLevelStreetscape, addEyeLevelStreetscapeSteps, intersectionSignalPhase, limitStreetInstances} from './eye-level-streetscape.mjs';
import {createPlanarIndex} from './planar-index.mjs';
import {landSurfaceProfile} from './city-surfaces.mjs';
import {waterHeightAt} from './water-bodies.mjs';
import { GATE_KIT_SPECS, gateDetailItems, gateEaveGeometry } from './historic-gate-kit.mjs';
import { ACCENT_SURFACE, classifyHistoricItem, createStreetscapeMaterials } from './streetscape-materials.mjs';

// Expressive streetscape & architectural visual details (crosswalks, street trees,
// planters, benches, storefront awnings, glowing Changsha signs, rooftop boxes).
// Visual assemblies leave GIS geometry intact. Historic gate feet are separate solids.

const taiping = SCENIC_COMPOUNDS.sites.find(site => site.id === 'taiping-historic-street');
const gates = [
  { name:'坡子街', key:'-4_0', sourceKey:'node/12078195425', road:'184960645', anchor:[-3316.30,670.26] },
  { name:'潮宗街', key:'-4_-1', sourceKey:'node/5286899857', road:'1523744469', anchor:[-3374.89,-763.18] },
  { name:'都正街', key:'-3_1', sourceKey:'node/1955293032', road:'185008691', anchor:[-2332.41,1023.81] },
];
const lanternLevel = {day:0,sunset:.32,night:.78};
const NON_COMMERCIAL_STREETSCAPE_FAMILIES = new Set([
  'residential', 'house', 'apartments', 'dormitory',
  'civic', 'school', 'hospital', 'university', 'college', 'kindergarten', 'public', 'museum', 'fire_station',
  'industrial', 'warehouse', 'manufacture', 'factory', 'hangar', 'barn', 'garage', 'shed',
  'shelter', 'roof', 'carport',
]);
const DEFAULT_OSM_SIGN_SUPPRESSION_RADIUS = 8;

export function shouldSkipGenericStreetscape(building) {
  if (!building || typeof building !== 'object') return false;
  if (building.noStreetscape) return true;
  const rawFamily = typeof building.family === 'string' && building.family.trim() !== ''
    ? building.family
    : (typeof building.tags?.building === 'string' ? building.tags.building : '');
  const family = rawFamily.trim().toLowerCase();
  return family !== '' && NON_COMMERCIAL_STREETSCAPE_FAMILIES.has(family);
}

function normalizeOsmSignAnchors(osmSigns) {
  const list = Array.isArray(osmSigns) ? osmSigns : (Array.isArray(osmSigns?.signs) ? osmSigns.signs : []);
  const anchors = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const x = Number.isFinite(s.worldX) ? s.worldX : Number.isFinite(s.x) ? s.x : Array.isArray(s.position) ? s.position[0] : s.position?.x;
    const z = Number.isFinite(s.worldZ) ? s.worldZ : Number.isFinite(s.z) ? s.z : Array.isArray(s.position) ? s.position[2] : s.position?.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    const radius = Number.isFinite(s.radius) && s.radius > 0 ? s.radius : DEFAULT_OSM_SIGN_SUPPRESSION_RADIUS;
    anchors.push({ x, z, radius });
  }
  return anchors;
}

function isSuppressedByOsmSign(x, z, anchors) {
  if (!anchors.length) return false;
  for (const anchor of anchors) {
    if (Math.hypot(x - anchor.x, z - anchor.z) <= anchor.radius) return true;
  }
  return false;
}
const memorialLabels = [
  ...Object.values(MEMORIAL_FACADES).map(site=>site.name),
  ...gates.map(gate=>gate.name),
];

function gateFrame(entry, gate, heightAt) {
  const road = entry.roads?.find(r => String(r.id) === gate.road);
  if (!road) return null;
  const points = [...road.points];
  const distance = p => Math.hypot(p.x-gate.anchor[0],p.z-gate.anchor[1]);
  if (distance(points.at(-1)) < distance(points[0])) points.reverse();
  if (distance(points[0]) > .2) return null;
  let travelled = 0;
  for (let i = 1; i < points.length && travelled < 30; i++) {
    const a = points[i-1], b = points[i], length = Math.hypot(b.x-a.x,b.z-a.z);
    if (length < .01) continue;
    const ux = (b.z-a.z)/length, uz = -(b.x-a.x)/length;
    const edge = Math.max(road.width/2, ...(road.crossSection?.bands ?? []).flatMap(band =>
      [Math.abs(band.min),Math.abs(band.max)]));
    for (let offset = Math.max(1,7-travelled); offset <= length-1 && travelled+offset <= 30; offset+=1) {
      const x = a.x+(b.x-a.x)*offset/length, z = a.z+(b.z-a.z)*offset/length;
      for (const extra of [.65,1.15,1.65]) {
        const half = edge+extra;
        const feet = [-half,half].map(u => {
          const px=x+ux*u,pz=z+uz*u;
          return {x:px,z:pz,y:heightAt(px,pz),radius:.4};
        });
        if (feet.every(p => Number.isFinite(p.y) && insideGateChunk(entry,p) && vergeClear(entry,p))) return {x,z,ux,uz,half,feet};
      }
    }
    travelled += length;
  }
  return null;
}

function insideGateChunk(entry,{x,z,radius}) {
  const {originX,originZ,terrain:{size}}=entry;
  return x-radius>=originX&&x+radius<originX+size&&z-radius>=originZ&&z+radius<originZ+size;
}

function historicDetails(entry, options) {
  const {heightAt,memorials=[],surfaceAt=heightAt,taipingGate} = options;
  const items=[], colliders=[], evidence=[], eaveFrames=[];
  const box=(x,y,z,ry,sx,sy,sz,color,glow=0,label=0,shade=0)=>items.push({
    x:x-entry.originX,y,z:z-entry.originZ,ry,sx,sy,sz,color,glow,label,shade,
  });
  function addGate(gate, frame, reused=false) {
    const shade = reused || gate.sourceKey === 'node/5286899857' ? 1 : 0;
    const {x,z,ux,uz,half,feet=[]}=frame, yaw=Math.atan2(-uz,ux);
    const floor=(reused?taipingGate?.floor:undefined) ?? Math.max(...Array.from({length:25},(_,i)=>{
      const u=half*(i/12-1),px=x+ux*u,pz=z+uz*u;
      return surfaceAt(px,pz,reused?taiping.baseY:undefined)??heightAt(px,pz)??0;
    }),...feet.map(p=>p.y));
    const beamBottom=floor+4.08, lanternBottom=floor+3.48;
    if(!reused){
      for(const foot of feet){
        colliders.push({kind:'historic-gate-foot',sourceKey:gate.sourceKey,...foot,
          alongX:ux,alongZ:uz,halfAlong:.28,halfAcross:.28,minY:foot.y-.02,maxY:beamBottom});
      }
      eaveFrames.push({x,z,ux,uz,half,floor,beamBottom});
    }
    const labelIndex = reused ? 0 : memorialLabels.indexOf(gate.name) + 1;
    const gateItems = gateDetailItems(frame, {floor, beamBottom, lanternBottom, yaw, shade, reused, labelIndex});
    for(const item of gateItems){
      box(item.x,item.y,item.z,item.ry,item.sx,item.sy,item.sz,item.color,item.glow,item.label,item.shade);
    }
    const lowest=Math.min(lanternBottom,reused?(taipingGate?.beamBottom??taiping.baseY+taiping.claims.gate.centreClearHeightEstimated):beamBottom-.16);
    evidence.push({...gate,estimated:true,curated:true,reused,floor,lowest,clearance:lowest-floor,
      span:{x,z,ux,uz,half},feet,eave:!reused,itemCount:gateItems.length});
  }
  if (heightAt && entry.key === taiping.owner) {
    const {key,frame,centreClearWidthEstimated}=taiping.claims.gate;
    addGate({name:'太平街',sourceKey:key},{
      x:frame.centre[0],z:frame.centre[1],ux:frame.u[0],uz:frame.u[1],half:centreClearWidthEstimated/2,
    },true);
  }
  for (const gate of gates.filter(g => g.key===entry.key && heightAt)) {
    const frame=gateFrame(entry,gate,heightAt);
    if (frame) addGate(gate,frame);
  }
  for (const facade of memorials) {
    const {x,y,z,yaw,trim,plaque}=facade;
    box(x,y+1.63,z,yaw,1.32,.7,.11,trim);
    box(x,y+1.63,z,yaw,1.20,.58,.135,plaque,0,memorialLabels.indexOf(facade.name)+1);
    for (const dy of [-.16,.16]) box(x,y+1.63+dy,z,yaw,.91,.028,.15,0xbca371);
    box(x,y+2.14,z,yaw,2.40,.08,.19,trim);
    box(x,y+.56,z,yaw,2.30,.13,.125,trim);
  }
  return {items,colliders,evidence,memorials,eaveFrames};
}

const LEAF_COLORS = Object.freeze([0x4c8c4a, 0x5d9e4d, 0x3f7d45, 0x6ba654, 0x7cb05b]);
const AWNING_COLORS = Object.freeze([0xc44b3d, 0x2f6d5d, 0xd48b3b, 0x3b5f85, 0xb85c42, 0x8a4b3e]);
const SIGN_COLORS = Object.freeze([0xffc864, 0xff6f59, 0x6be0d6, 0xffe28a, 0xff9b54, 0x82b8ff]);
const BENCH_COLORS = Object.freeze([0x8c5b34, 0x7a4e2d, 0x9b683e]);
const ROOF_COLORS = Object.freeze([0x8c9298, 0x747b82, 0xa2a7ac, 0x697078]);

// Estimated Changsha micro-detail batch specifications (1:1 human scale):
// - treePitCurb: granite border strips framing 1.35m street-tree pits (CJJ/T 75-2023).
// - treePitGrate: cast-iron slotted tree pit grate seated flush on the granite collar.
// - streetDrainGrate: cast-iron curb inlet frame + 4 longitudinal drainage bars (0.68m x 0.38m).
// - bollardCap: chamfered granite cap or wrought-iron top finial + reflective collar band.
// - awningRibs: steel support ribs & brackets spaced ~1.2m under storefront awnings.
export const MICRO_DETAIL_SPECS = Object.freeze({
  treePitCurb: Object.freeze({ outerSize: 1.35, rimWidth: 0.13, rimHeight: 0.14, color: 0x9fa3a6, materialKey: 'planter', estimated: true }),
  treePitGrate: Object.freeze({ span: 1.08, barWidth: 0.055, barHeight: 0.028, color: 0x3b4044, materialKey: 'accent', estimated: true }),
  streetDrainGrate: Object.freeze({ length: 0.68, width: 0.38, height: 0.032, barCount: 4, color: 0x363b3e, materialKey: 'accent', estimated: true }),
  bollardCap: Object.freeze({ stoneWidth: 0.28, ironWidth: 0.16, height: 0.085, color: 0xb5afa3, materialKey: 'accent', estimated: true }),
  awningRibs: Object.freeze({ spacing: 1.25, ribWidth: 0.055, ribHeight: 0.075, color: 0x394247, materialKey: 'accent', estimated: true }),
});

// Municipal streetlamp craft palette (Changsha daytime graphite-metallic grey & warm-white diffuser)
export const STREETSCAPE_LAMP_PALETTE = Object.freeze({
  plinthStone: 0x8d9399,
  flangeBase: 0x4a5564,
  shaftLower: 0x303844,
  shaftUpper: 0x3b4554,
  collarMetal: 0x5b6778,
  armMetal: 0x3e4858,
  luminaireHood: 0x4b5668,
  diffuserRim: 0xf4e8d1,
  diffuserLens: 0xfff1d2,
});

// Multi-tier Changsha camphor canopy palette (understory shade -> emerald core -> sunlit upper -> warm-green shoots)
export const CAMPHOR_CANOPY_PALETTE = Object.freeze({
  understory: Object.freeze([0x2f5f36, 0x35693c, 0x2a5632]),
  mid: Object.freeze([0x447e43, 0x4d8a48, 0x3e7540, 0x56934d]),
  upper: Object.freeze([0x65a053, 0x6ea958, 0x5d974e]),
  tip: Object.freeze([0x8cc15f, 0x9bcc67, 0x7eb558]),
});

// Normalized multi-tier camphor canopy clusters: [x, bottom, z, sx, sy, sz, tier, yawDelta]
const CAMPHOR_CANOPY_CLUSTERS = Object.freeze([
  // Understory shade layer (3 staggered deep-green clusters)
  Object.freeze([-0.24, 0.00, 0.14, 0.44, 0.25, 0.42, 'understory', 0.18]),
  Object.freeze([0.23, 0.02, 0.11, 0.42, 0.26, 0.44, 'understory', -0.22]),
  Object.freeze([0.01, 0.01, -0.24, 0.46, 0.24, 0.40, 'understory', 0.12]),
  // Mid-crown emerald core + 4 asymmetric bough lobes
  Object.freeze([0.00, 0.22, 0.00, 0.56, 0.40, 0.54, 'mid', 0.0]),
  Object.freeze([-0.28, 0.20, -0.06, 0.40, 0.34, 0.44, 'mid', 0.24]),
  Object.freeze([0.27, 0.24, -0.08, 0.42, 0.35, 0.40, 'mid', -0.20]),
  Object.freeze([-0.05, 0.23, 0.27, 0.44, 0.33, 0.38, 'mid', 0.16]),
  Object.freeze([0.06, 0.26, -0.26, 0.40, 0.34, 0.42, 'mid', -0.18]),
  // Upper sunlit shoulder dome (3 clusters)
  Object.freeze([-0.14, 0.50, 0.12, 0.40, 0.30, 0.38, 'upper', -0.14]),
  Object.freeze([0.16, 0.52, -0.09, 0.38, 0.31, 0.40, 'upper', 0.20]),
  Object.freeze([-0.02, 0.56, -0.14, 0.36, 0.28, 0.34, 'upper', -0.10]),
  // Sunlit warm-green new-shoot crown tips (2 clusters)
  Object.freeze([0.07, 0.74, 0.06, 0.30, 0.24, 0.28, 'tip', 0.22]),
  Object.freeze([-0.10, 0.78, -0.04, 0.24, 0.22, 0.26, 'tip', -0.18]),
]);

const CANOPY_SHAPE_PROFILE = Object.freeze({
  camphor: Object.freeze({ spreadX: 1.0, spreadZ: 1.0, heightScale: 1.0 }),
  umbrella: Object.freeze({ spreadX: 1.06, spreadZ: 1.04, heightScale: 0.94 }),
  pine: Object.freeze({ spreadX: 0.84, spreadZ: 0.84, heightScale: 1.0 }),
  willow: Object.freeze({ spreadX: 0.96, spreadZ: 0.96, heightScale: 1.0 }),
});

export function buildCamphorCanopyVoxels(look, diameter, base, crownHeight, crown) {
  if (!look || !isFiniteCoord(diameter) || diameter <= 0 || !isFiniteCoord(base) || !isFiniteCoord(crownHeight) || crownHeight <= 0) {
    return [];
  }
  const shape = CANOPY_SHAPE_PROFILE[look.shape] ? look.shape : 'camphor';
  const profile = CANOPY_SHAPE_PROFILE[shape];
  const tintSeed = isFiniteCoord(look.tint) ? look.tint : 0;
  const yaw = isFiniteCoord(look.yaw) ? look.yaw : 0;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const cx = isFiniteCoord(crown?.x) ? crown.x : 0;
  const cz = isFiniteCoord(crown?.z) ? crown.z : 0;

  // Compute strict radial envelope so every rotated voxel stays within diameter / 2.
  let maxRadial = 0.001;
  const shaped = CAMPHOR_CANOPY_CLUSTERS.map(([lx, ly, lz, sx, sy, sz, tier, yawDelta], idx) => {
    const tierTaper = shape === 'pine' ? (tier === 'tip' ? 0.68 : tier === 'upper' ? 0.82 : 1.0) : 1.0;
    const x = lx * profile.spreadX * tierTaper;
    const z = lz * profile.spreadZ * tierTaper;
    const w = sx * profile.spreadX * tierTaper;
    const d = sz * profile.spreadZ * tierTaper;
    const extent = Math.hypot(x, z) + Math.hypot(w, d) * 0.5;
    if (extent > maxRadial) maxRadial = extent;
    return { x, y: ly, z, w, h: sy, d, tier, yawDelta, idx };
  });
  const radiusScale = (diameter * 0.5) / maxRadial;
  const hScale = crownHeight * profile.heightScale;
  const yOffset = base + (crownHeight - hScale) * 0.5;

  return shaped.map(({ x, y, z, w, h, d, tier, yawDelta, idx }) => {
    const palette = CAMPHOR_CANOPY_PALETTE[tier];
    const color = palette[(idx + Math.floor(tintSeed * palette.length)) % palette.length];
    const rx = x * radiusScale;
    const rz = z * radiusScale;
    const sy = Math.min(crownHeight, h * hScale);
    const rawY = yOffset + (y + h * 0.5) * hScale;
    const clampedY = Math.max(base + sy * 0.5, Math.min(base + crownHeight - sy * 0.5, rawY));
    return {
      x: cx + rx * cos + rz * sin,
      y: clampedY,
      z: cz - rx * sin + rz * cos,
      ry: yaw + yawDelta,
      sx: w * radiusScale,
      sy,
      sz: d * radiusScale,
      color,
      crown,
      tier,
    };
  });
}

export function buildRefinedStreetlampBoxes(prop, originX = 0, originZ = 0) {
  if (!prop || typeof prop !== 'object' || typeof prop.kind !== 'string' || !prop.kind.startsWith('streetlamp')) {
    return [];
  }
  if (!isFiniteCoord(prop.x) || !isFiniteCoord(prop.y) || !isFiniteCoord(prop.z)) return [];
  const ox = isFiniteCoord(originX) ? originX : 0;
  const oz = isFiniteCoord(originZ) ? originZ : 0;
  const tx = isFiniteCoord(prop.tx) ? prop.tx : 1;
  const tz = isFiniteCoord(prop.tz) ? prop.tz : 0;
  const facing = Array.isArray(prop.facing) && prop.facing.length >= 2 && isFiniteCoord(prop.facing[0]) && isFiniteCoord(prop.facing[1])
    ? prop.facing
    : [-tz, tx];
  const nx = facing[0], nz = facing[1];
  const ry = Math.atan2(-tz, tx);
  const municipal = prop.kind !== 'streetlamp';
  const height = isFiniteCoord(prop.height) && prop.height > 1 ? prop.height : (prop.kind === 'streetlamp-primary' ? 10 : municipal ? 8 : 3.26);
  const reach = municipal ? 1.65 : 0.23;
  const p = STREETSCAPE_LAMP_PALETTE;
  const boxes = [];
  const add = (u, h, v, sx, sy, sz, color, glow = 0, part = 'lamp') => {
    boxes.push({
      x: prop.x + tx * u + nx * v - ox,
      y: prop.y + h,
      z: prop.z + tz * u + nz * v - oz,
      ry,
      sx,
      sy,
      sz,
      color,
      glow,
      signal: 0,
      lampPart: part,
    });
  };

  // Stepped granite plinth + bolted metallic flange collar (strictly within <= 0.28m footprint)
  add(0, 0.055, 0, 0.28, 0.11, 0.28, p.plinthStone, 0, 'plinth');
  add(0, 0.17, 0, 0.22, 0.12, 0.22, p.flangeBase, 0, 'flange');
  add(0, 0.265, 0, 0.165, 0.07, 0.165, p.collarMetal, 0, 'flange-collar');

  // Tapered two-stage graphite-metallic shaft with decorative mid collar & finial cap
  const lowerW = municipal ? 0.115 : 0.085;
  const upperW = municipal ? 0.082 : 0.065;
  const collarW = municipal ? 0.145 : 0.112;
  const lowerStart = 0.30;
  const lowerH = Math.max(0.8, (height - lowerStart) * 0.40);
  const splitY = lowerStart + lowerH;
  const upperH = Math.max(0.5, height - splitY - 0.04);
  add(0, lowerStart + lowerH * 0.5, 0, lowerW, lowerH, lowerW, p.shaftLower, 0, 'shaft-lower');
  add(0, splitY, 0, collarW, 0.08, collarW, p.collarMetal, 0, 'shaft-collar');
  add(0, splitY + upperH * 0.5, 0, upperW, upperH, upperW, p.shaftUpper, 0, 'shaft-upper');
  add(0, height + 0.01, 0, municipal ? 0.115 : 0.095, 0.08, municipal ? 0.115 : 0.095, p.collarMetal, 0, 'finial');

  // Refined slender cantilever arm + stepped gusset bracket
  const armW = municipal ? 0.064 : 0.054;
  add(0, height - 0.04, reach * 0.5, armW, armW, reach + 0.06, p.armMetal, 0, 'arm');
  add(0, height - 0.055, 0.03, municipal ? 0.11 : 0.085, 0.10, 0.12, p.collarMetal, 0, 'arm-clamp');
  if (municipal) {
    add(0, height - 0.155, 0.22, 0.052, 0.052, 0.36, p.armMetal, 0, 'arm-brace');
    add(0, height - 0.105, 0.44, 0.046, 0.046, 0.24, p.collarMetal, 0, 'arm-brace-tip');
  }

  // Die-cast luminaire hood + soft warm-white diffuser bezel + glowing lens
  const hoodW = municipal ? 0.30 : 0.21;
  const hoodL = municipal ? 0.46 : 0.23;
  add(0, height - 0.075, reach, hoodW, 0.055, hoodL, p.luminaireHood, 0, 'hood');
  add(0, height - 0.122, reach, hoodW - 0.02, 0.044, hoodL - 0.03, p.diffuserRim, 0.32, 'diffuser-rim');
  add(0, height - 0.156, reach, hoodW - 0.075, 0.03, hoodL - 0.10, p.diffuserLens, 0.78, 'diffuser-lens');
  return boxes;
}

export function refineStreetlampAccents(accents, eyeLevelProps, originX = 0, originZ = 0, startIndex = 0) {
  if (!Array.isArray(accents) || !Array.isArray(eyeLevelProps) || !eyeLevelProps.length) return 0;
  const lamps = eyeLevelProps.filter(p => p && typeof p.kind === 'string' && p.kind.startsWith('streetlamp'));
  if (!lamps.length) return 0;
  const ox = isFiniteCoord(originX) ? originX : 0;
  const oz = isFiniteCoord(originZ) ? originZ : 0;
  const from = Math.max(0, Math.floor(isFiniteCoord(startIndex) ? startIndex : 0));
  // O(A) spatial hash index (2m cells) to avoid O(lamps * accents) quadratic scans in dense chunks.
  const CELL = 2;
  const buckets = new Map();
  for (let i = from; i < accents.length; i++) {
    const it = accents[i];
    if (!it || it.signal) continue;
    const key = `${Math.floor(it.x / CELL)},${Math.floor(it.z / CELL)}`;
    let list = buckets.get(key);
    if (!list) { list = []; buckets.set(key, list); }
    list.push(i);
  }
  const removeIndices = new Set();
  const additions = [];
  const checkedBuckets = new Set();

  for (const lamp of lamps) {
    const lx = lamp.x - ox, lz = lamp.z - oz, ly = lamp.y;
    const municipal = lamp.kind !== 'streetlamp';
    const reach = municipal ? 1.65 : 0.23;
    const facing = Array.isArray(lamp.facing) && lamp.facing.length >= 2 ? lamp.facing : [-(lamp.tz || 0), lamp.tx || 1];
    const headX = lx + facing[0] * reach, headZ = lz + facing[1] * reach;
    const midX = lx + facing[0] * (reach * 0.5), midZ = lz + facing[1] * (reach * 0.5);
    const matched = [];
    checkedBuckets.clear();
    const probePoints = [[lx, lz], [midX, midZ], [headX, headZ]];
    for (let pIdx = 0; pIdx < probePoints.length; pIdx++) {
      const px = probePoints[pIdx][0], pz = probePoints[pIdx][1];
      const cx = Math.floor(px / CELL), cz = Math.floor(pz / CELL);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bKey = `${cx + dx},${cz + dz}`;
          if (checkedBuckets.has(bKey)) continue;
          checkedBuckets.add(bKey);
          const list = buckets.get(bKey);
          if (!list) continue;
          for (let j = 0; j < list.length; j++) {
            const i = list[j];
            if (removeIndices.has(i)) continue;
            const it = accents[i];
            const dlx = it.x - lx, dlz = it.z - lz;
            const dBase2 = dlx * dlx + dlz * dlz;
            const atBase = dBase2 < 0.0025 && Math.abs(it.y - (ly + 0.13)) < 0.05 && Math.abs(it.sy - 0.26) < 0.03;
            const atShaft = dBase2 < 0.0025 && Math.abs(it.sy - lamp.height) < 0.08;
            const dmx = it.x - midX, dmz = it.z - midZ;
            const atArm = (dmx * dmx + dmz * dmz) < 0.0064 && Math.abs(it.y - (ly + lamp.height - 0.04)) < 0.06;
            const dhx = it.x - headX, dhz = it.z - headZ;
            const atHead = (dhx * dhx + dhz * dhz) < 0.0064 && Math.abs(it.y - (ly + lamp.height - 0.12)) < 0.06 && it.glow > 0.5;
            if (atBase || atShaft || atArm || atHead) matched.push(i);
          }
        }
      }
    }
    if (matched.length >= 2) {
      for (const idx of matched) removeIndices.add(idx);
      additions.push(...buildRefinedStreetlampBoxes(lamp, ox, oz));
    }
  }
  if (!removeIndices.size) return 0;
  let write = 0;
  for (let read = 0; read < accents.length; read++) {
    if (!removeIndices.has(read)) accents[write++] = accents[read];
  }
  accents.length = write;
  accents.push(...additions);
  return lamps.length;
}

function isFiniteCoord(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

export function describeTreePitDetailBoxes(site, originX = 0, originZ = 0) {
  if (!site || typeof site !== 'object' || !isFiniteCoord(site.x) || !isFiniteCoord(site.z) || !isFiniteCoord(site.y)) {
    return { curbBoxes: [], grateBoxes: [], estimated: true };
  }
  const ox = isFiniteCoord(originX) ? originX : 0;
  const oz = isFiniteCoord(originZ) ? originZ : 0;
  const yaw = isFiniteCoord(site.yaw) ? site.yaw : (isFiniteCoord(site.ry) ? site.ry : 0);
  const size = isFiniteCoord(site.size) && site.size >= 0.8 ? Math.min(site.size, 1.8) : MICRO_DETAIL_SPECS.treePitCurb.outerSize;
  const rimW = MICRO_DETAIL_SPECS.treePitCurb.rimWidth;
  const rimH = MICRO_DETAIL_SPECS.treePitCurb.rimHeight;
  const half = (size - rimW) * 0.5;
  const innerSpan = Math.max(0.4, size - rimW * 2);
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const lx = site.x - ox, lz = site.z - oz;
  const curbY = site.y + 0.32 + rimH * 0.5;
  const place = (u, v) => ({ x: lx + u * cos + v * sin, z: lz - u * sin + v * cos });

  const curbBoxes = [
    { ...place(0, half), y: curbY, ry: yaw, sx: size, sy: rimH, sz: rimW, color: 0xa6aaa8, detailKind: 'tree-pit-curb', estimated: true },
    { ...place(0, -half), y: curbY, ry: yaw, sx: size, sy: rimH, sz: rimW, color: 0xa6aaa8, detailKind: 'tree-pit-curb', estimated: true },
    { ...place(half, 0), y: curbY, ry: yaw, sx: rimW, sy: rimH, sz: innerSpan, color: 0x959998, detailKind: 'tree-pit-curb', estimated: true },
    { ...place(-half, 0), y: curbY, ry: yaw, sx: rimW, sy: rimH, sz: innerSpan, color: 0x959998, detailKind: 'tree-pit-curb', estimated: true },
  ];

  const grateY = site.y + 0.335;
  const grateColor = MICRO_DETAIL_SPECS.treePitGrate.color;
  const barW = MICRO_DETAIL_SPECS.treePitGrate.barWidth;
  const barH = MICRO_DETAIL_SPECS.treePitGrate.barHeight;
  const grateBoxes = [];
  for (const offset of [-0.36, 0.36]) {
    grateBoxes.push({ ...place(offset, 0), y: grateY, ry: yaw, sx: barW, sy: barH, sz: innerSpan, color: grateColor, detailKind: 'tree-pit-grate', surfaceKind: ACCENT_SURFACE.CAST_IRON, surfaceSeed: 0.25, estimated: true });
    grateBoxes.push({ ...place(0, offset), y: grateY, ry: yaw, sx: innerSpan, sy: barH, sz: barW, color: grateColor, detailKind: 'tree-pit-grate', surfaceKind: ACCENT_SURFACE.CAST_IRON, surfaceSeed: 0.75, estimated: true });
  }
  return { curbBoxes, grateBoxes, estimated: true };
}

export function describeDrainGrateBoxes(site, originX = 0, originZ = 0) {
  if (!site || typeof site !== 'object' || !isFiniteCoord(site.x) || !isFiniteCoord(site.z) || !isFiniteCoord(site.y)) {
    return [];
  }
  const ox = isFiniteCoord(originX) ? originX : 0;
  const oz = isFiniteCoord(originZ) ? originZ : 0;
  const yaw = isFiniteCoord(site.yaw)
    ? site.yaw
    : (isFiniteCoord(site.tx) && isFiniteCoord(site.tz) ? Math.atan2(-site.tz, site.tx) : 0);
  const length = isFiniteCoord(site.width) && site.width > 0.2 ? site.width : MICRO_DETAIL_SPECS.streetDrainGrate.length;
  const depth = isFiniteCoord(site.depth) && site.depth > 0.2 ? site.depth : MICRO_DETAIL_SPECS.streetDrainGrate.width;
  const h = MICRO_DETAIL_SPECS.streetDrainGrate.height;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const lx = site.x - ox, lz = site.z - oz;
  const boxes = [
    { x: lx, y: site.y + h * 0.5, z: lz, ry: yaw, sx: length, sy: h, sz: depth, color: 0x4b5054, detailKind: 'drain-grate-frame', surfaceKind: ACCENT_SURFACE.CAST_IRON, surfaceSeed: 0.2, estimated: true },
  ];
  const bars = Math.max(2, Math.min(6, Math.floor(isFiniteCoord(site.barCount) ? site.barCount : MICRO_DETAIL_SPECS.streetDrainGrate.barCount)));
  for (let i = 0; i < bars; i++) {
    const u = ((i + 0.5) / bars - 0.5) * (length * 0.78);
    boxes.push({
      x: lx + u * cos,
      y: site.y + h * 0.85,
      z: lz - u * sin,
      ry: yaw,
      sx: 0.042,
      sy: 0.018,
      sz: depth * 0.84,
      color: MICRO_DETAIL_SPECS.streetDrainGrate.color,
      detailKind: 'drain-grate-bar',
      surfaceKind: ACCENT_SURFACE.CAST_IRON,
      surfaceSeed: (i + 0.5) / bars,
      estimated: true,
    });
  }
  return boxes;
}

export function describeBollardCapBoxes(site, originX = 0, originZ = 0) {
  if (!site || typeof site !== 'object' || !isFiniteCoord(site.x) || !isFiniteCoord(site.z) || !isFiniteCoord(site.y)) {
    return [];
  }
  const ox = isFiniteCoord(originX) ? originX : 0;
  const oz = isFiniteCoord(originZ) ? originZ : 0;
  const yaw = isFiniteCoord(site.yaw)
    ? site.yaw
    : (isFiniteCoord(site.tx) && isFiniteCoord(site.tz) ? Math.atan2(-site.tz, site.tx) : 0);
  const lx = site.x - ox, lz = site.z - oz;
  const isIron = site.kind === 'iron-bollard' || site.style === 'wrought-iron-post';
  const baseH = isFiniteCoord(site.height) && site.height > 0.2 ? site.height : (isIron ? 0.86 : 0.68);
  const capW = isIron ? MICRO_DETAIL_SPECS.bollardCap.ironWidth : MICRO_DETAIL_SPECS.bollardCap.stoneWidth;
  const capH = isFiniteCoord(site.capHeight) && site.capHeight > 0.02 ? site.capHeight : MICRO_DETAIL_SPECS.bollardCap.height;
  const boxes = [
    {
      x: lx,
      y: site.y + baseH - capH * 0.5,
      z: lz,
      ry: yaw,
      sx: capW,
      sy: capH,
      sz: capW,
      color: isIron ? 0x455457 : MICRO_DETAIL_SPECS.bollardCap.color,
      detailKind: 'bollard-cap',
      estimated: true,
    },
  ];
  if (isIron) {
    boxes.push({
      x: lx,
      y: site.y + baseH - capH - 0.07,
      z: lz,
      ry: yaw,
      sx: capW * 0.88,
      sy: 0.055,
      sz: capW * 0.88,
      color: 0xe8c048,
      detailKind: 'bollard-reflective-band',
      estimated: true,
    });
  } else {
    boxes.push({
      x: lx,
      y: site.y + baseH + 0.02,
      z: lz,
      ry: yaw,
      sx: capW * 0.72,
      sy: 0.04,
      sz: capW * 0.72,
      color: 0xc8c2b6,
      detailKind: 'bollard-cap-crown',
      estimated: true,
    });
  }
  return boxes;
}

export function describeAwningRibBoxes(awning, originX = 0, originZ = 0) {
  if (!awning || typeof awning !== 'object' || !isFiniteCoord(awning.x) || !isFiniteCoord(awning.z) || !isFiniteCoord(awning.y)) {
    return [];
  }
  const ox = isFiniteCoord(originX) ? originX : 0;
  const oz = isFiniteCoord(originZ) ? originZ : 0;
  const yaw = isFiniteCoord(awning.ry) ? awning.ry : (isFiniteCoord(awning.yaw) ? awning.yaw : 0);
  const length = isFiniteCoord(awning.sz) && awning.sz >= 1.0 ? awning.sz : 3.2;
  const depth = isFiniteCoord(awning.sx) && awning.sx >= 0.4 ? awning.sx : 1.1;
  const count = Math.max(2, Math.min(6, Math.floor(length / MICRO_DETAIL_SPECS.awningRibs.spacing) + 1));
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const lx = awning.x - ox, lz = awning.z - oz;
  const ribY = awning.y - 0.155;
  const boxes = [];
  for (let i = 0; i < count; i++) {
    const along = ((i / (count - 1)) - 0.5) * (length - 0.24);
    boxes.push({
      x: lx + sin * along,
      y: ribY,
      z: lz + cos * along,
      ry: yaw,
      sx: depth * 0.92,
      sy: MICRO_DETAIL_SPECS.awningRibs.ribHeight,
      sz: MICRO_DETAIL_SPECS.awningRibs.ribWidth,
      color: MICRO_DETAIL_SPECS.awningRibs.color,
      detailKind: 'awning-rib',
      surfaceKind: ACCENT_SURFACE.CAST_IRON,
      surfaceSeed: (i + 0.5) / count,
      estimated: true,
    });
  }
  return boxes;
}

export function buildBenchDetailBoxes(bench, originX = 0, originZ = 0) {
  if (!bench || typeof bench !== 'object' || !isFiniteCoord(bench.x) || !isFiniteCoord(bench.y) || !isFiniteCoord(bench.z)) {
    return [];
  }
  const ox = isFiniteCoord(originX) ? originX : 0;
  const oz = isFiniteCoord(originZ) ? originZ : 0;
  const tx = isFiniteCoord(bench.tx) ? bench.tx : 1;
  const tz = isFiniteCoord(bench.tz) ? bench.tz : 0;
  const nx = isFiniteCoord(bench.nx) ? bench.nx : -tz;
  const nz = isFiniteCoord(bench.nz) ? bench.nz : tx;
  const side = bench.side === -1 ? -1 : 1;
  const yaw = isFiniteCoord(bench.ry) ? bench.ry : Math.atan2(tx, tz);
  const seed = isFiniteCoord(bench.seed) ? bench.seed : hash2D(bench.x, bench.z, 47);
  const seatColor = typeof bench.color === 'number'
    ? bench.color
    : BENCH_COLORS[Math.floor(hash2D(bench.x, bench.z, 43) * BENCH_COLORS.length)];
  const backColor = new THREE.Color(seatColor).multiplyScalar(0.92).getHex();
  const lx = bench.x - ox;
  const lz = bench.z - oz;
  const boxes = [
    {
      x: lx,
      y: bench.y + 0.43,
      z: lz,
      ry: yaw,
      sx: 0.52,
      sy: 0.11,
      sz: 1.75,
      color: seatColor,
      detailKind: 'bench-seat',
      surfaceKind: ACCENT_SURFACE.BENCH_WOOD,
      surfaceSeed: seed,
      estimated: true,
    },
    {
      x: lx + nx * side * 0.22,
      y: bench.y + 0.74,
      z: lz + nz * side * 0.22,
      ry: yaw,
      sx: 0.10,
      sy: 0.48,
      sz: 1.75,
      color: backColor,
      detailKind: 'bench-backrest',
      surfaceKind: ACCENT_SURFACE.BENCH_WOOD,
      surfaceSeed: (seed + 0.37) % 1,
      estimated: true,
    },
  ];
  for (const end of [-0.81, 0.81]) {
    boxes.push({
      x: lx + tx * end,
      y: bench.y + 0.34,
      z: lz + tz * end,
      ry: yaw,
      sx: 0.50,
      sy: 0.56,
      sz: 0.07,
      color: 0x3b4249,
      detailKind: 'bench-frame',
      surfaceKind: ACCENT_SURFACE.CAST_IRON,
      surfaceSeed: seed,
      estimated: true,
    });
  }
  return boxes;
}

export function describeMicroDetailBatches(sources = {}, options = {}) {
  if (!sources || typeof sources !== 'object') return [];
  const opts = options && typeof options === 'object' ? options : {};
  const ox = isFiniteCoord(opts.originX) ? opts.originX : 0;
  const oz = isFiniteCoord(opts.originZ) ? opts.originZ : 0;
  const stoneItems = [];
  const metalItems = [];

  for (const pit of Array.isArray(sources.treePits) ? sources.treePits : []) {
    const { curbBoxes, grateBoxes } = describeTreePitDetailBoxes(pit, ox, oz);
    stoneItems.push(...curbBoxes);
    metalItems.push(...grateBoxes);
  }
  for (const grate of Array.isArray(sources.drainGrates) ? sources.drainGrates : []) {
    metalItems.push(...describeDrainGrateBoxes(grate, ox, oz));
  }
  for (const bollard of Array.isArray(sources.bollards) ? sources.bollards : []) {
    metalItems.push(...describeBollardCapBoxes(bollard, ox, oz));
  }
  for (const awning of Array.isArray(sources.awnings) ? sources.awnings : []) {
    metalItems.push(...describeAwningRibBoxes(awning, ox, oz));
  }

  const batches = [];
  if (stoneItems.length) {
    batches.push({
      name: 'streetscape-micro-stone',
      materialKey: 'planter',
      items: stoneItems,
      estimated: true,
      pointLightCount: 0,
    });
  }
  if (metalItems.length) {
    batches.push({
      name: 'streetscape-micro-metal',
      materialKey: 'accent',
      items: metalItems,
      estimated: true,
      pointLightCount: 0,
    });
  }
  return batches;
}
const MAJOR_ROAD_KINDS = new Set(['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street']);
const VERGE_KINDS = new Set(['grass', 'grassland', 'meadow', 'scrub', 'flowerbed', 'greenery', 'planting']);
// Estimated, pruned subtropical broadleaf forms. Crown diameter here is the
// diameter of the enclosing circle, including voxel corners at every yaw.
const STREET_TREE_FORMS = {
  arterial:{height:12,crown:9.5,dbh:.43,spacing:18,minSpacing:10},
  collector:{height:9.8,crown:7.0,dbh:.32,spacing:17,minSpacing:9},
  local:{height:7.5,crown:4.4,dbh:.22,spacing:16,minSpacing:8},
};

function streetTreeForm(road) {
  if(road.kind==='primary' && road.width>=12)return 'arterial';
  if(['primary','secondary','tertiary'].includes(road.kind) && road.width>=8)return 'collector';
  return 'local';
}

function segmentDistance(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - ax - t * dx, z - az - t * dz);
}

function boundaryDistance(ring, x, z) {
  let d = Infinity;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = i + 1 === n ? ring[0] : ring[i + 1];
    const dist = segmentDistance(x, z, a[0], a[1], b[0], b[1]);
    if (dist < d) d = dist;
  }
  return d;
}

function boundaryWithin(ring, x, z, r) {
  const n = ring.length;
  const rSq = r * r;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = i + 1 === n ? ring[0] : ring[i + 1];
    const ax = a[0], az = a[1], bx = b[0], bz = b[1];
    if (x < (ax < bx ? ax : bx) - r || x > (ax > bx ? ax : bx) + r ||
        z < (az < bz ? az : bz) - r || z > (az > bz ? az : bz) + r) {
      continue;
    }
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    const rx = x - ax - t * dx, rz = z - az - t * dz;
    if (rx * rx + rz * rz < rSq) return true;
  }
  return false;
}

const polyBoundsCache = new WeakMap();
function cachedPolygonBounds(polygon) {
  const n = polygon.length;
  if (n < 6) return null;
  const first = polygon[0], last = polygon[n - 1];
  const cached = polyBoundsCache.get(polygon);
  if (cached && cached.n === n && cached.x0 === first[0] && cached.z0 === first[1] &&
      cached.xl === last[0] && cached.zl === last[1]) {
    return cached;
  }
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const px = polygon[i][0], pz = polygon[i][1];
    if (!Number.isFinite(px) || !Number.isFinite(pz)) return null;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }
  const b = { n, x0: first[0], z0: first[1], xl: last[0], zl: last[1], minX, maxX, minZ, maxZ };
  polyBoundsCache.set(polygon, b);
  return b;
}

function regionOverlaps(region, x, z, r) {
  const poly = region?.polygon;
  if (!poly || poly.length < 3) return false;
  if (poly.length >= 6) {
    const b = cachedPolygonBounds(poly);
    if (b && (x + r < b.minX - 1e-6 || x - r > b.maxX + 1e-6 || z + r < b.minZ - 1e-6 || z - r > b.maxZ + 1e-6)) {
      return false;
    }
  }
  if (regionContains(region, x, z)) return true;
  if (boundaryWithin(poly, x, z, r)) return true;
  const holes = region.holes;
  if (holes?.length) {
    for (let i = 0; i < holes.length; i++) {
      if (boundaryWithin(holes[i], x, z, r)) return true;
    }
  }
  return false;
}

function pathOverlaps(points, x, z, r) {
  const n = points.length;
  const rSq = r * r;
  for (let i = 0; i < n; i++) {
    const a = points[i === 0 ? 0 : i - 1], b = points[i];
    const ax = a.x, az = a.z, bx = b.x, bz = b.z;
    if (x < (ax < bx ? ax : bx) - r || x > (ax > bx ? ax : bx) + r ||
        z < (az < bz ? az : bz) - r || z > (az > bz ? az : bz) + r) {
      continue;
    }
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    const rx = x - ax - t * dx, rz = z - az - t * dz;
    if (rx * rx + rz * rz < rSq) return true;
  }
  return false;
}

function streetCrownBase(entry,x,z,ground,top,radius) {
  // CJJ/T 75-2023 §4.3.3. The buffers cover the road deck and canopy sway.
  let base=ground+2.8;
  const roads=entry.roadIndex?.query(x-radius,z-radius,x+radius,z+radius)??entry.roads??[];
  for(const road of roads){
    if(road.tunnel)continue;
    const bands=road.crossSection?.bands??[];
    const motor=allowsMotorMarkings(road);
    const occupiedBands=bands.length?bands.filter(b=>['carriageway','sidewalk','walkway','cycleway'].includes(b.role)):
      [{role:motor?'carriageway':'walkway',min:-(road.width??6)/2,max:(road.width??6)/2,y:0}];
    for(let i=1;i<road.points.length;i++){
      const a=road.points[i-1],b=road.points[i],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
      if(!length)continue;
      const station=((x-a.x)*dx+(z-a.z)*dz)/length;
      const distance=segmentDistance(x,z,a.x,a.z,b.x,b.z);
      const highStation=Math.max(0,Math.min(length,station+Math.sign(b.y-a.y)*radius));
      const lowStation=Math.max(0,Math.min(length,station-Math.sign(b.y-a.y)*radius));
      for(const band of occupiedBands){
        if(distance>=Math.max(Math.abs(band.min),Math.abs(band.max))+radius)continue;
        const surface=a.y+(b.y-a.y)*highStation/length+(band.y??0);
        if(road.bridge&&top<=a.y+(b.y-a.y)*lowStation/length+(band.y??0)-(roadBridgeSection(road,band)?.depth??.75))continue;
        base=Math.max(base,surface+(motor&&band.role==='carriageway'?4.65:2.65));
      }
    }
  }
  return base;
}

function streetCrownRoom(entry,x,z,base,top,radius){
  const buildings=entry.buildingIndex?.query(x-radius,z-radius,x+radius,z+radius)??entry.buildings??[];
  const protectedRegions=[...(entry.heritageFootprints??[]),...(entry.sourceModelFootprints??[])];
  let room=radius;
  for(const b of [...buildings,...protectedRegions]){
    if(!b.polygon||b.polygon.length<3||(b.maxY??Infinity)<=base||(b.minY??-Infinity)>=top)continue;
    if(regionContains(b,x,z))return 0;
    room=Math.min(room,...[b.polygon,...(b.holes??[])].map(ring=>boundaryDistance(ring,x,z)));
  }
  return room;
}

const vergeEntryCache = new WeakMap();
const vergeRoadCache = new WeakMap();

function finiteRegionBounds(region) {
  const poly = region?.polygon;
  if (!Array.isArray(poly) || poly.length < 3) return null;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const px = poly[i][0], pz = poly[i][1];
    if (!Number.isFinite(px) || !Number.isFinite(pz)) return null;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }
  return { minX, maxX, minZ, maxZ };
}

function getVergeEntryIndexes(entry) {
  const water = entry.water ?? null;
  const pub = entry.publicAreas ?? null;
  const elev = entry.elevatedPublicAreas ?? null;
  const conns = entry.walkConnections ?? null;
  const wLen = water?.length ?? 0;
  const pLen = pub?.length ?? 0;
  const eLen = elev?.length ?? 0;
  const cLen = conns?.length ?? 0;
  const cached = vergeEntryCache.get(entry);
  if (cached &&
      cached.water === water && cached.wLen === wLen &&
      cached.pub === pub && cached.pLen === pLen &&
      cached.elev === elev && cached.eLen === eLen &&
      cached.conns === conns && cached.cLen === cLen) {
    return cached;
  }

  const areaItems = [];
  const areaFallback = [];
  for (const list of [water, pub, elev]) {
    if (!list) continue;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const bounds = finiteRegionBounds(a);
      if (bounds) areaItems.push({ area: a, bounds });
      else if (a?.polygon?.length >= 3) areaFallback.push(a);
    }
  }
  const areaIndex = areaItems.length
    ? createPlanarIndex(areaItems, (item) => item.bounds, { cellSize: 32 })
    : null;

  const connItems = [];
  const connFallback = [];
  if (conns) {
    for (let i = 0; i < conns.length; i++) {
      const c = conns[i];
      const pts = c?.points;
      if (!Array.isArray(pts) || !pts.length) continue;
      const pad = Math.max(0.9, (c.width ?? 0) / 2);
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      let valid = Number.isFinite(pad);
      if (valid) {
        for (let j = 0; j < pts.length; j++) {
          const px = pts[j].x, pz = pts[j].z;
          if (!Number.isFinite(px) || !Number.isFinite(pz)) { valid = false; break; }
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (pz < minZ) minZ = pz;
          if (pz > maxZ) maxZ = pz;
        }
      }
      if (valid) {
        connItems.push({ conn: c, pad, minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad });
      } else {
        connFallback.push(c);
      }
    }
  }
  const connIndex = connItems.length
    ? createPlanarIndex(connItems, (item) => item, { cellSize: 32 })
    : null;

  const built = { water, wLen, pub, pLen, elev, eLen, conns, cLen, areaIndex, areaFallback, connIndex, connFallback };
  vergeEntryCache.set(entry, built);
  return built;
}

function getCompiledVergeRoad(road) {
  const points = road.points;
  const frames = road.frames ?? null;
  const bands = road.crossSection?.bands ?? null;
  const pLen = points?.length ?? 0;
  const bLen = bands?.length ?? 0;
  const cached = vergeRoadCache.get(road);
  if (cached && cached.points === points && cached.pLen === pLen &&
      cached.frames === frames && cached.bands === bands && cached.bLen === bLen) {
    return cached;
  }
  const footprint = bands ? bands.filter((b) => !VERGE_KINDS.has(b.role)) : [];
  if (!footprint.length || pLen === 0) {
    const empty = { points, pLen, frames, bands, bLen, kind: 'empty', items: null };
    vergeRoadCache.set(road, empty);
    return empty;
  }
  if (!frames) {
    let maxBandHalf = 0;
    for (let i = 0; i < footprint.length; i++) {
      const h = Math.max(Math.abs(footprint[i].min), Math.abs(footprint[i].max));
      if (h > maxBandHalf) maxBandHalf = h;
    }
    const built = { points, pLen, frames, bands, bLen, kind: 'unframed', maxBandHalf };
    vergeRoadCache.set(road, built);
    return built;
  }
  const quads = [];
  for (let bi = 0; bi < footprint.length; bi++) {
    const b = footprint[bi];
    const bMin = b.min, bMax = b.max;
    for (let i = 1; i < pLen; i++) {
      const p0 = points[i - 1], p1 = points[i];
      const f0 = frames[i - 1], f1 = frames[i];
      const x0 = p0.x + f0[0] * bMin, z0 = p0.z + f0[1] * bMin;
      const x1 = p0.x + f0[0] * bMax, z1 = p0.z + f0[1] * bMax;
      const x2 = p1.x + f1[0] * bMax, z2 = p1.z + f1[1] * bMax;
      const x3 = p1.x + f1[0] * bMin, z3 = p1.z + f1[1] * bMin;
      const minX = Math.min(x0, x1, x2, x3);
      const maxX = Math.max(x0, x1, x2, x3);
      const minZ = Math.min(z0, z1, z2, z3);
      const maxZ = Math.max(z0, z1, z2, z3);
      quads.push({
        minX, maxX, minZ, maxZ,
        region: { polygon: [[x0, z0], [x1, z1], [x2, z2], [x3, z3]] },
      });
    }
  }
  const built = { points, pLen, frames, bands, bLen, kind: 'framed', quads };
  vergeRoadCache.set(road, built);
  return built;
}

function vergeClear(entry, candidate, supportingRoad, supportingArea, supportingSolidId) {
  const { x, z, radius: r } = candidate;
  const box = { minX: x - r, minZ: z - r, maxX: x + r, maxZ: z + r };
  const query = index => index?.query(box.minX, box.minZ, box.maxX, box.maxZ);
  if (entry.groundOpenings?.overlaps(box) || query(entry.furnitureIndex)?.some(item=>!supportingSolidId || item.spaceId!==supportingSolidId) ||
      (query(entry.buildingIndex) ?? entry.buildings ?? []).some(b => regionOverlaps(b, x, z, r))) return false;
  const idx = getVergeEntryIndexes(entry);
  if (idx.areaIndex) {
    const nearbyAreas = idx.areaIndex.query(box.minX, box.minZ, box.maxX, box.maxZ);
    for (let i = 0; i < nearbyAreas.length; i++) {
      const a = nearbyAreas[i].area;
      if (a !== supportingArea && regionOverlaps(a, x, z, r)) return false;
    }
  }
  for (let i = 0; i < idx.areaFallback.length; i++) {
    const a = idx.areaFallback[i];
    if (a !== supportingArea && regionOverlaps(a, x, z, r)) return false;
  }
  if (idx.connIndex) {
    const nearbyConns = idx.connIndex.query(box.minX, box.minZ, box.maxX, box.maxZ);
    for (let i = 0; i < nearbyConns.length; i++) {
      const item = nearbyConns[i];
      if (pathOverlaps(item.conn.points, x, z, r + item.pad)) return false;
    }
  }
  for (let i = 0; i < idx.connFallback.length; i++) {
    const c = idx.connFallback[i];
    if (pathOverlaps(c.points, x, z, r + Math.max(.9, (c.width ?? 0) / 2))) return false;
  }
  const roads = query(entry.roadIndex) ?? entry.roads ?? [];
  for (let ri = 0; ri < roads.length; ri++) {
    const road = roads[ri];
    if (road === supportingRoad) continue;
    const compiled = getCompiledVergeRoad(road);
    if (compiled.kind === 'empty') continue;
    if (compiled.kind === 'unframed') {
      if (pathOverlaps(road.points, x, z, r + compiled.maxBandHalf)) return false;
      continue;
    }
    const quads = compiled.quads;
    for (let qi = 0; qi < quads.length; qi++) {
      const q = quads[qi];
      if (x + r < q.minX - 1e-6 || x - r > q.maxX + 1e-6 || z + r < q.minZ - 1e-6 || z - r > q.maxZ + 1e-6) {
        continue;
      }
      if (regionOverlaps(q.region, x, z, r)) return false;
    }
  }
  return true;
}

export const GROUND_PLANT_PALETTE = Object.freeze({
  grassBase: Object.freeze([0x507a3d, 0x568241, 0x4c743a]),
  grassMid: Object.freeze([0x609148, 0x67994c, 0x5b8b44]),
  grassTip: Object.freeze([0x78ab54, 0x82b45a, 0x71a34f]),
  shrubShade: Object.freeze([0x36603b, 0x3c6840]),
  shrubMid: Object.freeze([0x437645, 0x4b814b, 0x467a48]),
  shrubSun: Object.freeze([0x59934e, 0x649f54]),
  shrubTip: Object.freeze([0x76b05c, 0x80b864]),
  wildflowerPetal: Object.freeze([0xf4efe2, 0xf2d7dc, 0xefe7d6, 0xead0d8]),
  reedBase: Object.freeze([0x2e5942, 0x346148]),
  reedLeaf: Object.freeze([0x3f7352, 0x4c855d, 0x5c9668]),
  reedTip: Object.freeze([0x74ab76, 0x6ba16e]),
});
const naturalColours = GROUND_PLANT_PALETTE.grassMid;
const groundPlantRadius=.55; // Includes the largest cluster and full wind excursion.
const boundsOfRegion=({polygon})=>{
  let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
  for(const [x,z] of polygon){minX=Math.min(minX,x);minZ=Math.min(minZ,z);maxX=Math.max(maxX,x);maxZ=Math.max(maxZ,z);}
  return {minX,minZ,maxX,maxZ};
};

export function naturalGroundPlants(entry, areas, heightAt, streetTrees=[], view=null) {
  if (!entry || typeof entry !== 'object' || !entry.terrain || !Array.isArray(areas) || typeof heightAt !== 'function') return [];
  const {originX:ox,originZ:oz}=entry,size=entry.terrain.size, plants=new Map();
  const inView=(x,z)=>!view||(x-view.x)**2+(z-view.z)**2<=view.distance**2;
  const green=/^(park|garden|grass|grassland|meadow|forest|wood|scrub|greenfield|recreation_ground|construction|brownfield|flowerbed)$/;
  const mapped=areas.filter(a=>a.polygon?.length>=3).map(a=>{
    const texture=landSurfaceProfile(a)?.texture;
    return {polygon:a.polygon,holes:a.holes,eligible:texture?['grass','earth'].includes(texture):green.test(a.kind),hard:!!texture&&!['grass','earth'].includes(texture)};
  });
  const regions=createPlanarIndex(mapped,boundsOfRegion,{cellSize:64});
  const footprints=createPlanarIndex([...(entry.heritageFootprints??[]),...(entry.sourceModelFootprints??[])].filter(a=>a.polygon?.length>=3),boundsOfRegion,{cellSize:32});
  const add=(x,z,kind,shore)=>{
    const r=groundPlantRadius;
    if(x-r<ox||z-r<oz||x+r>=ox+size||z+r>=oz+size||!inView(x,z))return;
    const key=Math.floor(x*1.4)+':'+Math.floor(z*1.4);
    if(plants.has(key))return;
    const nearby=regions.query(x-r,z-r,x+r,z+r);
    if(nearby.some(a=>a.hard&&regionOverlaps(a,x,z,r)))return;
    const layer=entry.groundCover?.layerAt(x-ox,z-oz);
    if(!kind){
      const mappedGreen=nearby.some(a=>a.eligible&&regionContains(a,x,z));
      if(!mappedGreen&&layer==='built')return;
      if(!mappedGreen&&hash2D(x,z,312)>(layer==='wet'?.27:.62))return;
      kind=hash2D(x,z,297)<.09?'wildflower':'grass';
    }
    const y=heightAt(x,z);
    if(!Number.isFinite(y)||!vergeClear(entry,{x,z,radius:r})||
       shore&&y<waterHeightAt(shore,x,z)+.06||
       entry.walkSurfaceIndex?.footprintPatches(x,z,r,y,.6,s=>!s.footprintOnly).length||
       footprints.query(x-r,z-r,x+r,z+r).some(a=>regionOverlaps(a,x,z,r)))return;
    if(Math.max(...[[x+r,z],[x-r,z],[x,z+r],[x,z-r]].map(([a,b])=>Math.abs(heightAt(a,b)-y)))>.32)return;
    plants.set(key,{x,z,y,kind,decorativeVisual:true});
  };
  // Sample both sides of source shore lines. Excluding water polygons with
  // a footprint margin resolves the inland side, including lake islands.
  let shoreSamples=0;
  for(const water of entry.water??[])for(const line of water.shoreLines??[]) {
    let remaining=1.4;
    for(let i=1;i<line.length&&shoreSamples<1800;i++){
      const [ax,az]=line[i-1],[bx,bz]=line[i],dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz);
      for(;remaining<len&&shoreSamples<1800;remaining+=2.8,shoreSamples++){
        const x=ax+dx*remaining/len,z=az+dz*remaining/len;
        for(const side of [-1,1]){
          const r=hash2D(x,z,251+side),offset=side*(.85+r*3.05);
          add(x-dz/len*offset,z+dx/len*offset,r<.31?'pebbles':'reeds',water);
          const stone=side*(1.1+r*2.4);
          add(x+dx/len*.9-dz/len*stone,z+dz/len*.9+dx/len*stone,'pebbles',water);
        }
      }
      remaining-=len;
    }
  }
  for(const {x,z} of [...entry.trees??[],...streetTrees].slice(0,1500)){
    const angle=hash2D(x,z,292)*Math.PI*2;
    for(let i=0;i<3;i++){
      const a=angle+i*2.094,r=1.4+i*.5;
      add(x+r*Math.cos(a),z+r*Math.sin(a),i===0?'shrub':null);
    }
  }
  const step=Math.max(7.5,size/136),last=Math.floor(size/step)-1;
  const first=(world,origin)=>view?Math.max(0,Math.floor((world-view.distance-2-origin)/step)):0;
  const end=(world,origin)=>view?Math.min(last,Math.floor((world+view.distance+2-origin)/step)):last;
  for(let j=first(view?.z,oz);j<=end(view?.z,oz);j++)for(let i=first(view?.x,ox);i<=end(view?.x,ox);i++){
    const x=ox+(i+.12+.76*hash2D(ox+i,oz+j,281))*step;
    const z=oz+(j+.12+.76*hash2D(ox+i,oz+j,283))*step;
    add(x,z,null);
    const kind=plants.get(Math.floor(x*1.4)+':'+Math.floor(z*1.4))?.kind;
    if(kind==='grass'&&hash2D(x,z,284)<.62){
      add(x+1.1,z+.7,'grass');
      add(x-.8,z+1.2,'grass');
    }
  }
  return [...plants.values()];
}

export function plantBoxes(plant, ox = 0, oz = 0) {
  if (!plant || typeof plant !== 'object' || !Number.isFinite(plant.x) || !Number.isFinite(plant.z) || !Number.isFinite(plant.y)) {
    return [];
  }
  const { x, z, y, kind } = plant;
  const r = hash2D(x, z, 144);
  const r2 = hash2D(x, z, 157);
  const r3 = hash2D(x, z, 173);
  const s = .74 + r * .53;
  const pick = (arr, t) => arr[Math.floor(t * arr.length) % arr.length];
  const boxes = [];
  const angle = r * Math.PI * 2, cos = Math.cos(angle), sin = Math.sin(angle);
  const box = (dx, bottom, dz, sx, sy, sz, tint, lean = 0, sway = 1, yawOffset = 0, tiltX = 0) => {
    boxes.push({
      x: x - ox + (dx * cos - dz * sin) * s,
      z: z - oz + (dx * sin + dz * cos) * s,
      y: y + (bottom + sy / 2) * s,
      sx: sx * s,
      sy: sy * s,
      sz: sz * s,
      rx: tiltX,
      ry: angle + yawOffset,
      rz: lean,
      color: tint,
      wind: [x, z, y, sway + 1],
    });
  };
  if (kind === 'pebbles') {
    box(-.12, -.03, 0, .22, .12, .16, 0xa4a69c, 0, 0, .18);
    box(-.10, .065, -.01, .14, .045, .11, 0xb5b4a7, 0, 0, -.32);
    box(.11, -.025, .10, .14, .095, .11, 0x8a8e85, 0, 0, .55);
  } else if (kind === 'shrub') {
    // Multi-tier Changsha holly hedge ball / shrub cluster: shaded deep base -> lush mid -> sunlit crown -> tender tip
    box(0, -.025, 0, .50, .17, .44, pick(GROUND_PLANT_PALETTE.shrubShade, r), 0, .32, 0);
    box(-.05, .11, .03, .36, .19, .33, pick(GROUND_PLANT_PALETTE.shrubMid, r), 0, .46, .42);
    box(.06, .13, -.04, .34, .18, .31, pick(GROUND_PLANT_PALETTE.shrubMid, r2), 0, .50, -.52);
    box(.02, .25, -.02, .29, .14, .26, pick(GROUND_PLANT_PALETTE.shrubSun, r3), 0, .58, .24);
    box(.04, .35, -.01, .18, .085, .16, pick(GROUND_PLANT_PALETTE.shrubTip, r), 0, .64, -.35);
  } else if (kind === 'reeds') {
    // Lush blue-green waterside sedge/reeds cluster without dead brown stakes
    box(0, -.02, 0, .24, .18, .22, pick(GROUND_PLANT_PALETTE.reedBase, r), 0, .35, .20);
    box(-.07, .02, .03, .058, .66, .040, pick(GROUND_PLANT_PALETTE.reedLeaf, r), .15, .95, .38, .08);
    box(.02, .01, -.02, .062, .84, .044, pick(GROUND_PLANT_PALETTE.reedLeaf, r2), -.08, 1.05, -.28, -.06);
    box(.09, .02, .05, .054, .58, .038, pick(GROUND_PLANT_PALETTE.reedLeaf, r3), -.18, .90, .86, .12);
    box(-.01, .03, -.07, .052, .72, .038, pick(GROUND_PLANT_PALETTE.reedTip, r2), .10, 1.08, -.74, -.12);
  } else if (kind === 'wildflower') {
    // Slim lawn-blended cushion with airy tilted leaf blades and soft warm off-white / pale pink blossoms
    box(0, -.012, 0, .28, .045, .25, pick(GROUND_PLANT_PALETTE.grassBase, r), 0, .32, .15);
    box(-.07, .005, .04, .115, .155, .088, pick(GROUND_PLANT_PALETTE.grassMid, r2), .22, .85, .45, .14);
    box(.07, .005, -.04, .11, .165, .085, pick(GROUND_PLANT_PALETTE.grassTip, r3), -.22, .90, -.52, -.14);
    box(.065, .145, -.045, .092, .044, .084, pick(GROUND_PLANT_PALETTE.wildflowerPetal, r), -.08, .96, .32);
    box(-.065, .13, .045, .078, .040, .074, pick(GROUND_PLANT_PALETTE.wildflowerPetal, r2), .09, .94, -.46);
  } else {
    // Airy, natural 5-tuft staggered lawn grass clump: low ground-blended base + slender splaying blades + sunlit tip
    box(0, -.012, 0, .28, .045, .25, pick(GROUND_PLANT_PALETTE.grassBase, r), 0, .32, .12);
    box(-.085, .005, -.045, .115, .155, .086, pick(GROUND_PLANT_PALETTE.grassMid, r), .24, .88, .35, -.14);
    box(.09, .005, -.03, .108, .175, .082, pick(GROUND_PLANT_PALETTE.grassMid, r2), -.26, .96, -.48, -.12);
    box(-.01, .005, .085, .118, .145, .086, pick(GROUND_PLANT_PALETTE.grassMid, r3), .12, .82, 1.08, .22);
    box(.015, .025, -.01, .102, .185, .082, pick(GROUND_PLANT_PALETTE.grassTip, r2), -.16, 1.06, .64, -.16);
  }
  return boxes;
}

function fitVerge(heightAt, x, z, yaw, sx, sz) {
  if (!heightAt) return null;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const corners = [];
  const heights = [];
  for (const u of [-sx / 2, sx / 2]) for (const v of [-sz / 2, sz / 2]) {
    const px = x + c * u + s * v, pz = z - s * u + c * v;
    corners.push([px, pz]);
    heights.push(heightAt(px, pz));
  }
  const [a, b, d, e] = heights, centre = heightAt(x, z);
  if (![...heights, centre].every(Number.isFinite)) return null;
  const y = (a + b + d + e) / 4;
  const riseX = (d + e - a - b) / 2, riseZ = (b + e - a - d) / 2;
  if (Math.max(Math.abs(centre - y), Math.abs(a + e - b - d) / 4) > .03 ||
      Math.hypot(riseX / sx, riseZ / sz) > Math.tan(Math.PI / 15)) return null;
  return { y, riseX, riseZ, corners };
}

import {hash2D,pointInPolygon as pointInPolygon2D} from './util/geom.mjs';


function polygonSignedArea(ring) {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += (ring[j][0] * ring[i][1]) - (ring[i][0] * ring[j][1]);
  }
  return area * 0.5;
}

function buildInstancedBoxes(items, material, name, capacity=items.length) {
  if (!capacity) return null;
  let geometry = new THREE.BoxGeometry(1, 1, 1);
  if (name === 'streetscape-trunk') {
    // Tapered camphor trunk with subtle root flare and 4 staggered primary boughs (single merged InstancedMesh)
    const parts = [
      new THREE.BoxGeometry(1.26, 0.16, 1.26).translate(0, -0.42, 0),
      new THREE.BoxGeometry(1.0, 0.56, 1.0).translate(0, -0.14, 0),
      new THREE.BoxGeometry(0.82, 0.46, 0.82).translate(0, 0.27, 0),
      new THREE.BoxGeometry(0.50, 0.38, 0.48).rotateZ(-0.98).rotateY(0.32).translate(0.56, 0.34, 0.18),
      new THREE.BoxGeometry(0.48, 0.36, 0.46).rotateZ(1.04).rotateY(0.28).translate(-0.54, 0.39, -0.16),
      new THREE.BoxGeometry(0.44, 0.34, 0.46).rotateX(0.96).rotateY(-0.24).translate(-0.14, 0.43, 0.52),
      new THREE.BoxGeometry(0.42, 0.32, 0.44).rotateX(-1.02).rotateY(-0.30).translate(0.16, 0.46, -0.48),
    ];
    geometry.dispose();
    geometry = mergeGeometries(parts);
    parts.forEach(part=>part.dispose());
  }
  if (name === 'streetscape-canopy') setCanopyAttributes(geometry, items.map(item => item.crown));
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData = { decorativeVisual: true, estimated: true, role: name };
  writeBoxInstances(mesh,items);
  mesh.count=items.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  if (name === 'streetscape-roof' || name === 'streetscape-sign' || name === 'streetscape-crosswalk') {
    // Scattered fixtures can share a sphere that covers streets with no
    // instances. Confirm one box intersects before submitting the batch.
    geometry.computeBoundingBox();
    const matrix = new THREE.Matrix4(), worldBox = new THREE.Box3();
    const bounds = items.map((_, i) => {
      mesh.getMatrixAt(i, matrix);
      return geometry.boundingBox.clone().applyMatrix4(matrix);
    });
    mesh.intersectsFrustum = frustum => frustum.intersectsObject(mesh) &&
      bounds.some(bound => frustum.intersectsBox(worldBox.copy(bound).applyMatrix4(mesh.matrixWorld)));
  }
  return mesh;
}

function buildStoneDetails(planters, bridgeParts, material) {
  const mesh=buildInstancedBoxes([...planters,...bridgeParts],material,'streetscape-planter');
  if(!bridgeParts.length)return mesh;

  // Distant bridge pieces can shift the shared sphere off the original
  // planter cluster or make it intersect empty space between the two.
  mesh.count=planters.length;
  mesh.computeBoundingSphere();
  const planterSphere=mesh.boundingSphere.clone();
  mesh.count=planters.length+bridgeParts.length;
  mesh.computeBoundingSphere();
  const matrix=new THREE.Matrix4(),sphere=new THREE.Sphere(),box=new THREE.Box3();
  const bridgeBounds=bridgeParts.map((_,i)=>{
    mesh.getMatrixAt(planters.length+i,matrix);
    return mesh.geometry.boundingBox.clone().applyMatrix4(matrix);
  });
  mesh.intersectsFrustum=frustum=>{
    if(planters.length&&frustum.intersectsSphere(sphere.copy(planterSphere).applyMatrix4(mesh.matrixWorld)))return true;
    return frustum.intersectsObject(mesh)&&bridgeBounds.some(bound=>
      frustum.intersectsBox(box.copy(bound).applyMatrix4(mesh.matrixWorld)));
  };
  mesh.userData.bridgeInstanceStart=planters.length;
  return mesh;
}

const boxTransform=new THREE.Object3D(), boxTint=new THREE.Color();
function writeBoxInstances(mesh,items,offset=0) {
  for(const [i,it] of items.entries()){
    boxTransform.position.set(it.x,it.y,it.z);
    boxTransform.rotation.set(it.rx||0,it.ry||0,it.rz||0);
    boxTransform.scale.set(it.sx,it.sy,it.sz);
    boxTransform.updateMatrix();
    if(it.riseX!==undefined){boxTransform.matrix.elements[1]=it.riseX;boxTransform.matrix.elements[9]=it.riseZ;}
    mesh.setMatrixAt(offset+i,boxTransform.matrix);
    if(it.color!==undefined)mesh.setColorAt(offset+i,boxTint.setHex(it.color));
  }
}

export function createStreetscapeKit(options) {
  const { surfaces, createMaterial, streamingRenderDetails = false, createCanvas, canRenderChar } = options && typeof options === 'object' ? options : {};
  if (!surfaces || typeof surfaces.texture !== 'function' || typeof createMaterial !== 'function') return null;
  const streetscapeMaterials = createStreetscapeMaterials({ memorialLabels, createCanvas, canRenderChar });
  const matMarking = createMaterial(0xf3f1e8);
  const matPlanter = createMaterial(0xb4b8bc, { map: surfaces.texture('stone') });
  const matTrunk = createMaterial(0x7c5a3c, { map: surfaces.texture('bark') });
  const leafTexture = surfaces.texture('leaf');
  const matLeaf = createMaterial(0xffffff, { map: leafTexture });
  streetscapeMaterials.applyCanopyMaterial(matLeaf);
  const matGroundcover = createMaterial(0xffffff, { map: leafTexture });
  const groundWind={value:0},groundClock={value:0};
  function applyGroundWind(shader, preserveLeafMap){
    Object.assign(shader.uniforms,{groundWind,groundClock});
    shader.vertexShader='attribute vec4 groundPlant; uniform float groundWind, groundClock; varying float vGroundPlant;\n'+
      shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
        vGroundPlant=groundPlant.w;
        if(groundWind>0.0 && groundPlant.w>1.0){
          float y=(instanceMatrix*vec4(transformed,1.0)).y;
          float bend=clamp((y-groundPlant.z)*1.65,0.0,1.0);
          float phase=dot(groundPlant.xy,vec2(.18,.124))+groundClock;
          vec3 wind=vec3(sin(phase),0.0,.58*cos(phase*2.0))*(groundWind*(groundPlant.w-1.0)*bend*bend);
          mvPosition.xyz+=mat3(viewMatrix)*wind;
          gl_Position=projectionMatrix*mvPosition;
        }`);
    if(preserveLeafMap)shader.fragmentShader='varying float vGroundPlant;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
      vec4 untexturedGround=diffuseColor;
      #include <map_fragment>
      if(vGroundPlant>0.0)diffuseColor=untexturedGround;
    `);
  };
  matGroundcover.onBeforeCompile=shader=>applyGroundWind(shader,true);
  matGroundcover.customProgramCacheKey=()=>'ground-plant-wind-v1';
  const matAccent = createMaterial(0xffffff, { roughness: 0.56, metalness: 0.22 });
  const signalColours = {red:1,amber:2,green:3};
  const signalAspect = {value:new THREE.Vector2(3,4)};
  const accentGlow = {value:0};
  streetscapeMaterials.applyAccentMaterial(matAccent, { applyGroundWind, signalAspect, accentGlow });
  let signalSeconds = 0;
  function updateSignals(dt) {
    signalSeconds += dt;
    if(Number.isFinite(dt))groundClock.value=(groundClock.value+Math.max(0,Math.min(.1,dt))*1.65)%(Math.PI*2);
    signalAspect.value.set(signalColours[intersectionSignalPhase(signalSeconds,'x')],
      3+signalColours[intersectionSignalPhase(signalSeconds,'z')]);
  }
  const matRoof = createMaterial(0xffffff, { map: surfaces.texture('stone') });
  const matSign = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    emissive: 0xffd28a,
    emissiveIntensity: 0.0,
  });
  const matHistoric = new THREE.MeshLambertMaterial({color:0xffffff,emissive:0xe94c27,emissiveIntensity:0});
  streetscapeMaterials.applyHistoricMaterial(matHistoric);
  const matGateEave = new THREE.MeshLambertMaterial({ color: GATE_KIT_SPECS.eave.color });
  streetscapeMaterials.applyGateEaveMaterial(matGateEave);

  const sharedMaterials = [matMarking, matPlanter, matTrunk, matLeaf, matGroundcover, matAccent, matRoof, matSign, matHistoric, matGateEave];
  for (const m of sharedMaterials) m.userData.worldShared = true;

  let timeMode = 'day';
  let ecologyEvidence = { chunks: 0, instances: 0, drawCalls: 0 };
  const signColors = {day:0xffd28a,sunset:0xffc97a,night:0xffe0a8};
  const signLevel = {day:0.0,sunset:0.28,night:0.48};
  const signBlend = new THREE.Color();
  function setTime(mode) {
    if (!['day', 'sunset', 'night'].includes(mode)) return;
    timeMode = mode;
    matHistoric.emissiveIntensity = lanternLevel[mode];
    accentGlow.value = lanternLevel[mode];
    matSign.emissive.setHex(signColors[mode]);
    matSign.emissiveIntensity = signLevel[mode];
  }

  function setLightingSample(sample) {
    timeMode = sample.time;
    const {a,b,weight} = sample.pmrem;
    matSign.emissive.setHex(signColors[a]).lerp(signBlend.setHex(signColors[b]),weight);
    matSign.emissiveIntensity = blendPreset(signLevel,sample);
    matHistoric.emissiveIntensity = blendPreset(lanternLevel,sample);
    accentGlow.value = matHistoric.emissiveIntensity;
  }

  function* buildChunkDetailsSteps(entry, { heightAt, buildingsAt, waterAt, roadHeight, reserved, ecologyAllowed, ecologyEnabled = true, naturalEcology=false, eyeLevelStreetscape = true, eyeLevelReserved = reserved, greenAreas = entry.landuse ?? [], surfaceAt, memorials, taipingGate, deferAccents = false, osmSigns = entry.osmSigns } = {}, { sliced = true } = {}) {
    const group = new THREE.Group();
    group.name = `streetscape-${entry.key}`;
    group.userData = { decorativeVisual: true, estimated: true, role: 'expressive-streetscape-visual' };

    const markings = [];
    const planters = [];
    const trunks = [];
    const leaves = [];
    const accents = [];
    const roofs = [];
    const signs = [];
    const groundcover = [], extraGroundcover = [], vergeCandidates = [], verges = [];

    const ox = entry.originX;
    const oz = entry.originZ;
    const size=entry.terrain?.size;
    const inside=(x,z,r)=>size==null||(x-r>ox&&z-r>oz&&x+r<ox+size&&z+r<oz+size);
    const blockedSpot = (wx, wz, y) => {
      if (buildingsAt?.(wx, wz, y)) return true;
      if (waterAt?.(entry, wx, wz, y)) return true;
      return false;
    };

    const bridgeParts=[],laneMarks=[];
    const airClearances=Number.isFinite(size)?compoundAirClearances(entry):[];
    // 1) Crosswalks, street trees, planters & street furniture along major roads
    const microCounts = { treePitCurbs: 0, treePitGrates: 0, awningRibs: 0, drainGrates: 0, bollardCaps: 0, estimated: true, pointLightCount: 0 };
    const treeOccupied = [];
    const roadTreeEvidence = [], streetTreeRows=[], treeRoads=[];
    const tooCloseToTree = (wx, wz, minD = 9) => {
      const m2 = minD * minD;
      for (const t of treeOccupied) {
        const dx = t[0] - wx;
        const dz = t[1] - wz;
        if (dx * dx + dz * dz < m2) return true;
      }
      return false;
    };

    const nodeOwners=new Map(),junctions=new Set(), junctionPoints = [];
    for(const road of entry.roads??[]){
      for(const node of road.nativeNodeIds??[]){
        if(node==null)continue;
        if(nodeOwners.has(node)&&nodeOwners.get(node)!==road.id)junctions.add(node);
        else nodeOwners.set(node,road.id);
      }
    }
    for(const road of entry.roads??[]){
      const bands=road.crossSection?.bands??[];
      const carriageway=bands.find(b=>b.role==='carriageway');
      const section=carriageway && roadBridgeSection(road,carriageway);
      if(road.areaSpine || !section || !road.frames || !road.stations)continue;
      const edges=[bands.reduce((a,b)=>a.min<b.min?a:b),bands.reduce((a,b)=>a.max>b.max?a:b)];
      for(let i=1;i<road.points.length;i++){
        const a=road.points[i-1],b=road.points[i],s0=road.stations[i-1],s1=road.stations[i];
        if(!(s1>s0))continue;
        for(const [side,band] of edges.entries()){
          const offset=side?band.max-.12:band.min+.12;
          const edge=(p,j)=>({x:p.x+road.frames[j][0]*offset,z:p.z+road.frames[j][1]*offset});
          const start=edge(a,i-1),end=edge(b,i);
          const dx=end.x-start.x,dz=end.z-start.z;
          // Leave the source approaches and shared road junctions open.
          const first=junctions.has(road.nativeNodeIds?.[i-1])?s0+4:4;
          const last=junctions.has(road.nativeNodeIds?.[i])?s1-4:road.sourceLength-4;
          let lo=Math.max(0,(first-s0)/(s1-s0)),hi=Math.min(1,(last-s0)/(s1-s0));
          for(const [v,delta,min] of [[start.x,dx,ox],[start.z,dz,oz]]){
            if(!delta){if(v<min || v>=min+size)hi=-1;continue;}
            const u=(min-v)/delta,w=(min+size-v)/delta;
            lo=Math.max(lo,Math.min(u,w));hi=Math.min(hi,Math.max(u,w));
          }
          if(!(hi>lo))continue;
          const mid=(hi+lo)/2,x=start.x+dx*mid,z=start.z+dz*mid;
          const top=a.y+(b.y-a.y)*mid+band.y;
          bridgeParts.push({x:x-ox,z:z-oz,y:top+(.75-section.depth)/2,ry:Math.atan2(dx,dz),
            sx:.24,sy:.75+section.depth,sz:Math.hypot(dx,dz)*(hi-lo),riseX:0,riseZ:(b.y-a.y)*(hi-lo)});
        }
        if(entry.surfaceEvidence?.some(e=>e.role==='source-arch-bridge' && e.sourceKey==='way/'+road.id))continue;
        for(let station=Math.ceil(Math.max(12,s0)/32)*32;station<s1 && station<road.sourceLength-12;station+=32){
          const t=(station-s0)/(s1-s0),x=a.x+(b.x-a.x)*t,z=a.z+(b.z-a.z)*t;
          const top=a.y+(b.y-a.y)*t+carriageway.y-section.depth,base=heightAt?.(x,z);
          if(!Number.isFinite(base)||top-base<3||!inside(x,z,1.6)||blockedSpot(x,z,base)||
             !vergeClear(entry,{x,z,radius:1.6},road,null,entry.key+'-bridge-'+road.id))continue;
          bridgeParts.push({x:x-ox,z:z-oz,y:(top+base)/2,ry:Math.atan2(b.x-a.x,b.z-a.z),sx:2.2,sy:top-base,sz:1.4});
        }
      }
    }
    if (ecologyEnabled) for (const road of entry.roads ?? []) {
      for (let i = 0; i < (road.points?.length ?? 0); i++) {
        const s = road.stations?.[i];
        const endpoint = i === 0 || i === road.points.length - 1;
        if (junctions.has(road.nativeNodeIds?.[i]) || (endpoint &&
          (s == null || s <= .05 || s >= road.sourceLength - .05))) junctionPoints.push(road.points[i]);
      }
    }
    for (const road of entry.roads ?? []) {
      if (sliced) yield;
      if (road.bridge || road.tunnel || road.areaSpine) continue;
      if (!MAJOR_ROAD_KINDS.has(road.kind)) continue;
      const pts = road.points;
      if (!Array.isArray(pts) || pts.length < 2) continue;

      const bands = road.crossSection?.bands ?? [];
      let halfExtent = Math.max((road.width || 6) * 0.5, 3);
      for (const b of bands) {
        halfExtent = Math.max(halfExtent, Math.abs(b.min || 0), Math.abs(b.max || 0));
      }
      const roadHalf = Math.min(Math.max((road.width || 6) * 0.5, 2.6), halfExtent);

      // Compute total road length inside chunk
      let totalLen = 0;
      for (let i = 1; i < pts.length; i += 1) {
        totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      }
      if (totalLen < 16) continue;

      // 1a) Crosswalk stripes near road ends (for roads >= 24m)
      if (totalLen >= 24 && markings.length < 220 && allowsMotorMarkings(road)) {
        for (const endIdx of [0, pts.length - 1]) {
          const p0 = pts[endIdx];
          const node=road.nativeNodeIds?.[endIdx],station=road.stations?.[endIdx];
          if(!inside(p0.x,p0.z,.05)||(road.nativeNodeIds && node==null))continue;
          if(station>.05 && station<road.sourceLength-.05 && !junctions.has(node))continue;
          const p1 = endIdx === 0 ? pts[1] : pts[pts.length - 2];
          const dx = p1.x - p0.x;
          const dz = p1.z - p0.z;
          const segLen = Math.hypot(dx, dz);
          if (segLen < 6) continue;
          const tx = dx / segLen;
          const tz = dz / segLen;
          const nx = -tz;
          const nz = tx;
          const yaw = Math.atan2(tx, tz);
          const slope=(p1.y-p0.y)/segLen;
          const stripeSpan = Math.max(2.6, Math.min(roadHalf * 1.65, 11));
          const stripeCount = Math.max(4, Math.min(8, Math.floor(stripeSpan / 1.15)));
          function addMark(distance,offset,width,length){
            if(markings.length>=220)return;
            const x=p0.x+tx*distance+nx*offset,z=p0.z+tz*distance+nz*offset;
            if(!inside(x,z,Math.hypot(width,length)/2))return;
            const heights=[];
            for(const along of [-length/2,length/2])for(const across of [-width/2,width/2]){
              const wx=x+tx*along+tz*across,wz=z+tz*along-tx*across;
              const y=roadHeight?roadHeight(road,wx,wz):p0.y+slope*(distance+along)+(bands[0]?.y??0);
              if(!Number.isFinite(y))return;
              heights.push(y);
            }
            const [a,b,c,d]=heights;
            if(Math.abs(a+d-b-c)>.03)return;
            markings.push({x:x-ox,z:z-oz,y:(a+b+c+d)/4+.025,ry:yaw,sx:width,sy:.015,sz:length,
              riseX:(b-a+d-c)/2,riseZ:(c-a+d-b)/2});
          }
          for(let s=0;s<stripeCount;s++)addMark(3.6,((s+.5)/stripeCount-.5)*stripeSpan,.45,2.4);
          addMark(5.8,0,stripeSpan,.28);
        }
      }

      const tags=road.sourceTags??{};
      const lanes=Number(tags.lanes??(tags.lane_markings==='yes' && roadHalf>=3?2:0));
      if(tags.lane_markings!=='no' && roadHeight && Number.isInteger(lanes) && lanes>=2 && lanes<=8 && allowsMotorMarkings(road)){
        for(let i=1;i<pts.length;i++){
          const a=pts[i-1],b=pts[i],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
          const tx=dx/len,tz=dz/len;
          for(let d=8;d<len-8 && laneMarks.length<200;d+=12){
            for(let lane=1;lane<lanes && laneMarks.length<200;lane++){
              const offset=roadHalf*(2*lane/lanes-1);
              const x=a.x+tx*d-tz*offset,z=a.z+tz*d+tx*offset;
              if(!inside(x,z,1.6))continue;
              const h=[-1.5,0,1.5].map(u=>roadHeight(road,x+tx*u,z+tz*u));
              if(!h.every(Number.isFinite)||Math.abs(h[0]+h[2]-2*h[1])>.025)continue;
              laneMarks.push({x:x-ox,z:z-oz,y:h[1]+.025,ry:Math.atan2(tx,tz),sx:.14,sy:.012,sz:3,riseX:0,riseZ:h[2]-h[0],
                color:road.sourceTags?.oneway!=='yes' && !(road.sourceTags?.oneway==='-1') && lane*2===lanes?0xf2ca68:0xffffff});
            }
          }
        }
      }

      treeRoads.push({road,pts,totalLen,halfExtent,form:streetTreeForm(road)});
    }

    function* plantStreetRow({road,pts,totalLen,halfExtent,form}){
      const profile=STREET_TREE_FORMS[form],{spacing}=profile;
      const treeEvidence={roadId:road.id,name:road.name??null,kind:road.kind,form,spacing,candidates:0,trees:0,benches:0,
        rejected:{owner:0,grade:0,reserved:0,blocked:0,spacing:0,junction:0,canopyRoom:0,air:0,budget:0}};
      const rejected=treeEvidence.rejected;
      roadTreeEvidence.push(treeEvidence);
      let previousEnd=0;
      for (let i = 1; i < pts.length; i += 1) {
        const a = pts[i - 1];
        const b = pts[i];
        const segLen = Math.hypot(b.x - a.x, b.z - a.z);
        const s0=road.stations?.[i-1]??previousEnd,s1=road.stations?.[i]??s0+segLen;
        previousEnd=s1;
        if (!(s1>s0&&segLen>0)) continue;
        const tx = (b.x - a.x) / segLen;
        const tz = (b.z - a.z) / segLen;
        const nx = -tz;
        const nz = tx;
        const yaw = Math.atan2(tx, tz);
        // Source stations keep the rhythm across clipped parts and chunks.
        // The stem owns one tile; the crown may extend over its boundary.
        for(let station=9+Math.max(0,Math.ceil((s0-9)/spacing))*spacing;
          station<s1&&station<(road.sourceLength??totalLen)-4;station+=spacing){
          const t = (station-s0)/(s1-s0);
          const px = a.x + (b.x - a.x) * t;
          const pz = a.z + (b.z - a.z) * t;
          const py = a.y + (b.y - a.y) * t;
          for (const side of [-1, 1]) {
            const offset = halfExtent + 2.4;
            const wx = px + nx * offset * side;
            const wz = pz + nz * offset * side;
            treeEvidence.candidates++;
            if(size!=null&&(wx<ox||wz<oz||wx>=ox+size||wz>=oz+size)){rejected.owner++;continue;}
            const wy = heightAt ? heightAt(wx, wz) : py;
            if (!Number.isFinite(wy) || Math.abs(wy - py) > 1.2){rejected.grade++;continue;}
            const r = hash2D(wx, wz, side + 7);
            const isTree=r<.72;
            const scale=.91+hash2D(wx,wz,19)*.18;
            const height=profile.height*scale,diameter=profile.crown*scale,dbh=profile.dbh*scale;
            if(reserved?.(wx,wz,wy,2.35,isTree?height:6.5)){rejected.reserved++;continue;}
            if(blockedSpot(wx,wz,wy)){rejected.blocked++;continue;}
            if(tooCloseToTree(wx,wz,profile.minSpacing)){rejected.spacing++;continue;}
            if(junctions.has(road.nativeNodeIds?.[i-1])&&station-s0<7||
               junctions.has(road.nativeNodeIds?.[i])&&s1-station<7){rejected.junction++;continue;}

            if (isTree) {
              if(trunks.length>=220){rejected.budget++;continue;}
              const base=streetCrownBase(entry,wx,wz,wy,wy+height,diameter/2+.18);
              if(base>wy+height-1.2){rejected.grade++;continue;}
              const fitted=2*(streetCrownRoom(entry,wx,wz,base,wy+height,diameter/2+.18)-.18);
              if(fitted<diameter*.7){rejected.canopyRoom++;continue;}
              const swayingDiameter=fitted+.36;
              if(conflictsWithLandscapeAir({x:wx,z:wz,y:wy,dimensions:{height,crownDiameter:swayingDiameter}},airClearances)){
                rejected.air++;continue;
              }
              // Voxel street tree + granite planter box
              const look = {...voxelTreeLook(wx,wz,'street'),height:1};
              const anchor=base+(wy+height-base)*.26,trunkH=anchor-wy-.32;
              treeOccupied.push([wx,wz]);
              treeEvidence.trees++;
              streetTreeRows.push({x:wx,y:wy,z:wz,roadId:road.id,name:road.name??null,form,station,side,estimated:true});
              planters.push({ x: wx - ox, y: wy + 0.16, z: wz - oz, ry: yaw, sx: 1.35, sy: 0.32, sz: 1.35 });
              const pitDetail = describeTreePitDetailBoxes({ x: wx, y: wy, z: wz, yaw, size: 1.35 }, ox, oz);
              planters.push(...pitDetail.curbBoxes);
              microCounts.treePitCurbs += pitDetail.curbBoxes.length;
              if (accents.length + pitDetail.grateBoxes.length <= 540) {
                accents.push(...pitDetail.grateBoxes);
                microCounts.treePitGrates += pitDetail.grateBoxes.length;
              }
              if (ecologyEnabled) {
                const count = 2 + Math.floor(hash2D(wx, wz, 67) * 3);
                const turn = Math.floor(hash2D(wx, wz, 73) * 4);
                for (let j = 0; j < count; j++) {
                  const [u, v] = [[-.38, -.38], [.38, .38], [-.38, .38], [.38, -.38]][(turn + j) % 4];
                  const x = wx + tz * u + tx * v, z = wz - tx * u + tz * v;
                  const h = .1 + hash2D(x, z, 79) * .17, y = wy + .32;
                  if (ecologyAllowed?.({ kind: 'groundcover', entry, road, x, y, z, radius: .19 }) === false) continue;
                  (j < 2 ? groundcover : extraGroundcover).push({
                    x: x - ox, y: y + h / 2, z: z - oz, ry: yaw, sx: .26, sy: h, sz: .26,
                    color: LEAF_COLORS[Math.floor(hash2D(x, z, 83) * LEAF_COLORS.length)],
                  });
                }
                vergeCandidates.push({ road, yaw, side, x: wx + nx * side * 1.15, z: wz + nz * side * 1.15 });
              }
              trunks.push({ x: wx - ox, y: wy + 0.32 + trunkH * 0.5, z: wz - oz, ry: look.yaw, sx: dbh, sy: trunkH, sz: dbh });
              const crown = {x:wx-ox,z:wz-oz,base,anchor,top:wy+height};
              for(const leaf of buildCamphorCanopyVoxels(look,fitted,base,crown.top-base,crown)){
                leaves.push(leaf);
              }
              yield;
            } else if (accents.length < 260) {
              treeOccupied.push([wx,wz]);
              treeEvidence.benches++;
              // Slatted wooden street bench with cast-iron end frames + granite pedestal
              const benchColor = BENCH_COLORS[Math.floor(hash2D(wx, wz, 43) * BENCH_COLORS.length)];
              accents.push(...buildBenchDetailBoxes({ x: wx, y: wy, z: wz, tx, tz, nx, nz, side, ry: yaw, color: benchColor, seed: hash2D(wx, wz, 47) }, ox, oz));
              planters.push({ x: wx - ox, y: wy + 0.18, z: wz - oz, ry: yaw, sx: 0.48, sy: 0.36, sz: 1.5 });
            } else rejected.budget++;
          }
        }
      }
    }
    // Give each eligible road a turn before the first long road can fill the
    // tile budget. Continue scanning after the cap to account for rejections.
    let rows=treeRoads.sort((a,b)=>STREET_TREE_FORMS[b.form].height-STREET_TREE_FORMS[a.form].height).map(plantStreetRow);
    while(rows.length){
      rows=rows.filter(row=>!row.next().done);
      if(sliced)yield;
    }
    group.userData.streetTrees={roads:roadTreeEvidence,rows:streetTreeRows};

    const green = greenAreas.filter(a => VERGE_KINDS.has(a.kind) && a.polygon?.length >= 3);
    let vergeWork = 0;
    for (const candidate of vergeCandidates) {
      if (sliced && ++vergeWork >= 4) { vergeWork = 0; yield; }
      const { x, z, yaw, side, road } = candidate;
      const sx = .52, sy = .12, sz = 1.6, radius = Math.hypot(sx, sz) / 2;
      if (!Number.isFinite(size) || !inside(x, z, radius) ||
        !green.some(a => regionContains(a, x, z) &&
          [a.polygon, ...(a.holes ?? [])].every(ring => boundaryDistance(ring, x, z) > radius)) ||
        junctionPoints.some(p => Math.hypot(x - p.x, z - p.z) < 8 + radius) ||
        markings.some(m => Math.hypot(x - ox - m.x, z - oz - m.z) < 3 + radius + Math.hypot(m.sx, m.sz) / 2)) continue;
      const fit = fitVerge(heightAt, x, z, yaw, sx, sz);
      if (!fit || !vergeClear(entry, { x, z, radius }) || reserved?.(x, z, fit.y, radius, sy) ||
          [[x, z], ...fit.corners].some(([px, pz]) => blockedSpot(px, pz, heightAt(px, pz))) ||
          ecologyAllowed?.({ kind: 'verge', entry, road, x, y: fit.y, z, radius, side, footprint: fit.corners }) === false) continue;
      verges.push({ x: x - ox, y: fit.y + sy / 2 - .015, z: z - oz, ry: yaw, sx, sy, sz,
        riseX: fit.riseX, riseZ: fit.riseZ, color: 0x4d7139 });
    }

    // 2) Building storefront awnings, glowing Changsha signs & rooftop silhouette boxes
    const osmSignAnchors = normalizeOsmSignAnchors(osmSigns);
    let bldgWork = 0;
    for (const b of entry.buildings ?? []) {
      if (sliced && ++bldgWork >= 4) { bldgWork = 0; yield; }
      if (b.noStreetscape) continue;
      const ring = b.polygon;
      if (!Array.isArray(ring) || ring.length < 3) continue;
      if(!ring.every(([x,z])=>inside(x,z,0)))continue;
      const baseY = Number(b.minY);
      const topY = Number(b.maxY);
      const height = topY - baseY;
      if (!Number.isFinite(baseY) || !Number.isFinite(topY) || height < 4.8) continue;

      const ccw = polygonSignedArea(ring) > 0;
      let cx = 0;
      let cz = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const p of ring) {
        cx += p[0];
        cz += p[1];
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minZ) minZ = p[1];
        if (p[1] > maxZ) maxZ = p[1];
      }
      cx /= ring.length;
      cz /= ring.length;

      // 2a) Rooftop mechanical / water-tank blocks for buildings >= 9m tall
      if (height >= 9 && roofs.length < 320 && (maxX - minX) >= 7 && (maxZ - minZ) >= 7) {
        const rRoof = hash2D(cx, cz, 101);
        if (rRoof < 0.72 && pointInPolygon2D(cx, cz, ring)) {
          const rw = Math.min((maxX - minX) * 0.26, 5.2);
          const rd = Math.min((maxZ - minZ) * 0.26, 4.4);
          const rh = 1.4 + hash2D(cx, cz, 107) * 1.8;
          const roofColor = ROOF_COLORS[Math.floor(hash2D(cx, cz, 113) * ROOF_COLORS.length)];
          if(!reserved?.(cx,cz,topY,Math.hypot(Math.max(1.8,rw),Math.max(1.8,rd))/2,rh))roofs.push({ x: cx - ox, y: topY + rh * 0.5, z: cz - oz, sx: Math.max(1.8, rw), sy: rh, sz: Math.max(1.8, rd), color: roofColor });
          if (rRoof < 0.35 && !reserved?.(cx+rw*.45,cz-rd*.35,topY,.82,1.1)) {
            // Secondary smaller rooftop AC/vent unit
            roofs.push({ x: cx + rw * 0.45 - ox, y: topY + 0.55, z: cz - rd * 0.35 - oz, sx: 1.2, sy: 1.1, sz: 1.2, color: 0xadb3b8 });
          }
        }
      }

      // 2b) Ground-floor awnings & glowing street signs along long outer walls
      if (!shouldSkipGenericStreetscape(b) && (accents.length < 520 || signs.length < 280)) {
        for (let i = 0; i < ring.length; i += 1) {
          const p0 = ring[i];
          const p1 = ring[(i + 1) % ring.length];
          const dx = p1[0] - p0[0];
          const dz = p1[1] - p0[1];
          const edgeLen = Math.hypot(dx, dz);
          if (edgeLen < 7) continue;

          // Outward normal for polygon ring
          let nx = ccw ? dz / edgeLen : -dz / edgeLen;
          let nz = ccw ? -dx / edgeLen : dx / edgeLen;
          const midX = (p0[0] + p1[0]) * 0.5;
          const midZ = (p0[1] + p1[1]) * 0.5;
          // Double check outward direction
          if (pointInPolygon2D(midX + nx * 0.35, midZ + nz * 0.35, ring)) {
            nx = -nx;
            nz = -nz;
          }
          const yaw = Math.atan2(dx, dz);
          const radius=Math.hypot(Math.min(edgeLen*.62,7.5)/2,1.25);
          if(!inside(midX,midZ,radius)||reserved?.(midX,midZ,baseY+3,radius,4.3))continue;
          if(isSuppressedByOsmSign(midX,midZ,osmSignAnchors))continue;
          const seed = hash2D(midX, midZ, 211);

          // Storefront angled awning
          if (seed < 0.52 && accents.length < 560) {
            const awnLen = Math.min(edgeLen * 0.62, 7.5);
            const awnColor = AWNING_COLORS[Math.floor(hash2D(midX, midZ, 223) * AWNING_COLORS.length)];
            const awningBox = {
              x: midX + nx * 0.62 - ox,
              y: baseY + 3.25,
              z: midZ + nz * 0.62 - oz,
              ry: yaw,
              sx: 1.15,
              sy: 0.24,
              sz: awnLen,
              color: awnColor,
              detailKind: 'storefront-awning',
              surfaceKind: ACCENT_SURFACE.AWNING_CANVAS,
              surfaceSeed: hash2D(midX, midZ, 229),
            };
            accents.push(awningBox);
            const ribs = describeAwningRibBoxes(awningBox, 0, 0);
            if (accents.length + ribs.length <= 620) {
              accents.push(...ribs);
              microCounts.awningRibs += ribs.length;
            }
          }

          // Glowing horizontal or vertical Changsha street sign
          if (seed > 0.25 && seed < 0.68 && signs.length < 300) {
            const signColor = SIGN_COLORS[Math.floor(hash2D(midX, midZ, 239) * SIGN_COLORS.length)];
            const vertical = height >= 10 && hash2D(midX, midZ, 251) > 0.58;
            if (vertical) {
              signs.push({
                x: midX + nx * 0.55 - ox,
                y: baseY + 5.8,
                z: midZ + nz * 0.55 - oz,
                ry: yaw,
                sx: 0.82,
                sy: 2.8,
                sz: 0.26,
                color: signColor,
              });
            } else {
              signs.push({
                x: midX + nx * 0.24 - ox,
                y: baseY + 3.95,
                z: midZ + nz * 0.24 - oz,
                ry: yaw,
                sx: 0.22,
                sy: 0.72,
                sz: Math.min(edgeLen * 0.45, 4.4),
                color: signColor,
              });
            }
          }
        }
      }
    }

    if (sliced) yield;
    const historic = historicDetails(entry,{heightAt,surfaceAt,memorials,taipingGate});
    if (sliced) yield;
    const priorGroundProps = [...trunks,...planters,...historic.colliders.map(p=>({x:p.x-ox,z:p.z-oz,sx:p.radius*2,sz:p.radius*2}))];
    const historicMesh = buildInstancedBoxes(historic.items,matHistoric,'historic-street-details');
    if (historicMesh) {
      historicMesh.geometry.setAttribute('lanternGlow',new THREE.InstancedBufferAttribute(
        Float32Array.from(historic.items,item=>item.glow),1));
      historicMesh.geometry.setAttribute('lanternShade',new THREE.InstancedBufferAttribute(
        Float32Array.from(historic.items,item=>item.shade),1));
      historicMesh.geometry.setAttribute('memorialLabel',new THREE.InstancedBufferAttribute(
        Float32Array.from(historic.items,item=>item.label),1));
      const surfaceValues=new Float32Array(historic.items.length*2);
      for(const [i,item] of historic.items.entries()){
        const {kind,seed}=classifyHistoricItem(item);
        surfaceValues.set([kind,seed],i*2);
      }
      historicMesh.geometry.setAttribute('historicSurface',new THREE.InstancedBufferAttribute(surfaceValues,2));
      Object.assign(historicMesh.userData,{curated:true,gates:historic.evidence,memorials:historic.memorials});
    }
    const eaveGeometry = gateEaveGeometry(historic.eaveFrames, { x: ox, z: oz });
    let eaveMesh = null;
    if (eaveGeometry) {
      eaveMesh = new THREE.Mesh(eaveGeometry, matGateEave);
      eaveMesh.name = 'historic-gate-eave';
      eaveMesh.castShadow = false;
      eaveMesh.receiveShadow = true;
      eaveMesh.raycast = () => {};
      eaveMesh.userData = { decorativeVisual: true, estimated: true, curated: true, role: 'historic-gate-eave' };
    }
    markings.push(...laneMarks.slice(0,Math.max(0,420-markings.length)));
    const meshes = [
      buildInstancedBoxes(markings, matMarking, 'streetscape-crosswalk'),
      buildStoneDetails(planters,bridgeParts,matPlanter),
      buildInstancedBoxes(trunks, matTrunk, 'streetscape-trunk'),
      buildInstancedBoxes(leaves, matLeaf, 'streetscape-canopy'),
      buildInstancedBoxes(roofs, matRoof, 'streetscape-roof'),
      buildInstancedBoxes(signs, matSign, 'streetscape-sign'),
      historicMesh,
      eaveMesh,
    ].filter(Boolean);

    const distanceLimits=new Map([
      ['streetscape-crosswalk',220],['streetscape-planter',255],['streetscape-trunk',310],
      ['streetscape-canopy',310],['streetscape-roof',255],['streetscape-sign',220],
    ]);
    const viewLimits=[];
    for (const mesh of meshes) {
      group.add(mesh);
      const distance=distanceLimits.get(mesh.name);
      if(streamingRenderDetails&&distance && !(mesh.name==='streetscape-planter'&&bridgeParts.length)){
        const matrices=mesh.instanceMatrix.array;
        const point=mesh.name==='streetscape-canopy'?i=>canopyCellPoint(mesh,i):i=>[matrices[i*16+12],matrices[i*16+14]];
        viewLimits.push(limitStreetInstances(mesh,point,distance));
      }
    }
    const medium = groundcover.slice(0, 48);
    const highGroundcover = [...groundcover.slice(48), ...extraGroundcover].slice(0, 96 - medium.length);
    const highVerges = verges.slice(0, 144 - medium.length - highGroundcover.length);
    const legacy=[...medium,...highGroundcover,...highVerges];
    const streetTrees=treeOccupied.map(([x,z])=>({x,z}));
    const plantsAt=naturalEcology&&ecologyEnabled
      ? naturalGroundPlants.bind(null,entry,greenAreas,heightAt,streetTrees):null;
    const capacity=legacy.length+(plantsAt?1600:0);
    const ecology = {
      mesh: buildInstancedBoxes(legacy, matGroundcover, 'streetscape-ecology',capacity),
      mediumCount: medium.length,
      highCount: medium.length + highGroundcover.length + highVerges.length,
      counts: { groundcover: medium.length + highGroundcover.length, verges: highVerges.length },
      plantsAt,legacy,
    };
    if (ecology.mesh) {
      const {mesh}=ecology;
      ecology.baseBox=mesh.boundingBox.clone();
      ecology.baseSphere=mesh.boundingSphere.clone();
      mesh.geometry.setAttribute('groundPlant',new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4));
      if(plantsAt){
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.geometry.getAttribute('groundPlant').setUsage(THREE.DynamicDrawUsage);
      }
      ecology.mesh.raycast = () => {};
      ecology.mesh.count = 0;
      ecology.mesh.visible = false;
      group.add(ecology.mesh);
    }
    if (group.children.length) entry.group.add(group);

    const details = {
      group,
      ecology,
      eyeLevel:{props:[],signals:[]},
      microDetails: microCounts,
      treeContacts: trunks.map(({ x, y, z, ry, sy }) => ({
        x: x + ox, y: y - sy / 2, z: z + oz, yaw: ry, width: 1.3, gradeX: 0, gradeZ: 0,
      })),
      historic:{mesh:historicMesh,eaveMesh,gates:historic.evidence,memorials:historic.memorials,colliders:historic.colliders,
        drawCalls:Number(Boolean(historicMesh))+Number(Boolean(eaveMesh))},
      occupancy: [markings, planters, trunks, leaves, accents, roofs, signs, medium, highGroundcover, highVerges,historic.items]
        .flatMap(items => items.map(item => {
          const x=ox+item.x,z=oz+item.z;
          if(item.rx||item.rz){
            const radius=Math.hypot(item.sx,item.sy,item.sz)/2;
            return {x,z,radius,minY:item.y-radius,maxY:item.y+radius};
          }
          return {x,z,alongX:Math.cos(item.ry??0),alongZ:-Math.sin(item.ry??0),
            halfAlong:item.sx/2,halfAcross:item.sz/2,minY:item.y-item.sy/2,maxY:item.y+item.sy/2};
        })),
      counts: {
        markings: markings.length,
        trees: trunks.length,
        accents: accents.length,
        roofs: roofs.length,
        signs: signs.length,
        drawCalls: meshes.length,
      },
    };
    // Let physical public furniture claim its existing positions before
    // fitting cosmetic accents. Only one accent buffer is ever allocated.
    details.viewLimits=viewLimits;
    function* finalizeAccentsSteps({ sliced: finalizeSliced = true } = {}){
      const baseCount=accents.length;
      if(eyeLevelStreetscape){
        const propCellSize=16;
        const propGrid=new Map();
        for(let i=0;i<priorGroundProps.length;i++){
          const p=priorGroundProps[i];
          const wx=p.x+ox,wz=p.z+oz,pr=Math.hypot(p.sx,p.sz)*0.5+0.16;
          const item={wx,wz,pr};
          const minCx=Math.floor((wx-pr)/propCellSize),maxCx=Math.floor((wx+pr)/propCellSize);
          const minCz=Math.floor((wz-pr)/propCellSize),maxCz=Math.floor((wz+pr)/propCellSize);
          for(let cx=minCx;cx<=maxCx;cx++)for(let cz=minCz;cz<=maxCz;cz++){
            const k=cx+','+cz;
            let bucket=propGrid.get(k);
            if(!bucket){bucket=[];propGrid.set(k,bucket);}
            bucket.push(item);
          }
        }
        const hitsPriorProp=(x,z,r)=>{
          const minCx=Math.floor((x-r)/propCellSize),maxCx=Math.floor((x+r)/propCellSize);
          const minCz=Math.floor((z-r)/propCellSize),maxCz=Math.floor((z+r)/propCellSize);
          for(let cx=minCx;cx<=maxCx;cx++)for(let cz=minCz;cz<=maxCz;cz++){
            const bucket=propGrid.get(cx+','+cz);
            if(!bucket)continue;
            for(let i=0;i<bucket.length;i++){
              const p=bucket[i];
              const lim=r+p.pr;
              const dx=p.wx-x,dz=p.wz-z;
              if(dx*dx+dz*dz<lim*lim)return true;
            }
          }
          return false;
        };
        details.eyeLevel=yield* addEyeLevelStreetscapeSteps(entry,{
          accents,heightAt,surfaceAt,reserved:eyeLevelReserved,openings:entry.groundOpenings,greenAreas,
          clear:(x,z,r,road,area)=>vergeClear(entry,{x,z,radius:r},road,area) && !hitsPriorProp(x,z,r),
        },{sliced:finalizeSliced});
        if(finalizeSliced)yield;
        refineStreetlampAccents(accents, details.eyeLevel?.props, ox, oz, baseCount);
      }
      if (details.eyeLevel?.details) {
        microCounts.drainGrates = details.eyeLevel.details.drainageGrates?.length ?? 0;
        microCounts.bollardCaps = details.eyeLevel.details.bollards?.length ?? 0;
      }
      const mesh=accents.length?buildInstancedBoxes(accents,matAccent,'streetscape-accent',accents.length+(plantsAt?1600:0)):null;
      if(mesh){
        const lightValues=new Float32Array(mesh.instanceMatrix.count*2);
        const surfaceValues=new Float32Array(mesh.instanceMatrix.count*2);
        for(const [i,item] of accents.entries()){
          lightValues.set([item.glow??0,item.signal??0],i*2);
          surfaceValues.set([item.surfaceKind??ACCENT_SURFACE.DEFAULT,item.surfaceSeed??0],i*2);
        }
        const lights=new THREE.InstancedBufferAttribute(lightValues,2);
        lights.count=mesh.count;
        mesh.geometry.setAttribute('streetLight',lights);
        const surfacesAttr=new THREE.InstancedBufferAttribute(surfaceValues,2);
        surfacesAttr.count=mesh.count;
        mesh.geometry.setAttribute('accentSurface',surfacesAttr);
        mesh.geometry.setAttribute('groundPlant',new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count*4),4));
        if(baseCount<mesh.count||plantsAt){
          const full={count:mesh.count,box:mesh.boundingBox,sphere:mesh.boundingSphere};
          mesh.count=baseCount;
          mesh.boundingBox=null;
          mesh.boundingSphere=null;
          mesh.computeBoundingBox();
          mesh.computeBoundingSphere();
          details.accents={mesh,lights,surfaces:surfacesAttr,full,base:{count:baseCount,box:mesh.boundingBox,sphere:mesh.boundingSphere}};
          mesh.count=full.count;
          mesh.boundingBox=full.box;
          mesh.boundingSphere=full.sphere;
        }
        group.add(mesh);
        if(!group.parent)entry.group.add(group);
        ++details.counts.drawCalls;
      }
      details.counts.accents=accents.length;
      delete details.finalizeAccents;
      delete details.finalizeAccentsSteps;
    }
    function finalizeAccents(){
      finalizeAccentsSteps({sliced:false}).next();
    }
    if(deferAccents){details.finalizeAccents=finalizeAccents;details.finalizeAccentsSteps=finalizeAccentsSteps;}
    else yield* finalizeAccentsSteps({sliced});
    return details;
  }

  function syncAccents(entries,cameraWorld){
    for(const entry of entries){
      const accents=entry.streetscape?.accents;
      if(!accents)continue;
      const {mesh,lights,surfaces:surfacesAttr,base,full}=accents;
      const size=entry.terrain.size;
      const dx=Math.max(entry.originX-cameraWorld.x,cameraWorld.x-entry.originX-size,0);
      const dz=Math.max(entry.originZ-cameraWorld.z,cameraWorld.z-entry.originZ-size,0);
      const active=Math.hypot(dx,dz)<=128?full:base;
      if(mesh.count===active.count)continue;
      // Both ranges share the same GPU buffers and material. Instance
      // attributes expose the active prefix while retaining their capacity.
      mesh.count=active.count;
      lights.count=active.count;
      if(surfacesAttr)surfacesAttr.count=active.count;
      mesh.visible=active.count>0;
      mesh.boundingBox=active.box;
      mesh.boundingSphere=active.sphere;
    }
  }

  const ecologyFrustum=new THREE.Frustum(),viewProjection=new THREE.Matrix4(),worldSphere=new THREE.Sphere();
  function syncEcology(entries, { quality, cameraWorld, enabled = true, reducedMotion=false,
    camera,originX=0,originZ=0 }) {
    groundWind.value=reducedMotion?0:.068;
    if(camera){
      camera.updateMatrixWorld();
      ecologyFrustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    const intersects=(entry,sphere)=>{
      if(!camera||sphere.isEmpty())return false;
      worldSphere.copy(sphere);
      worldSphere.center.x+=entry.originX-originX;
      worldSphere.center.z+=entry.originZ-originZ;
      return ecologyFrustum.intersectsSphere(worldSphere);
    };
    const [countKey, radius, limit] = quality === 'high' ? ['highCount', 160, 3] : ['mediumCount', 100, 2];
    const candidates = [],fallback=[];
    for (const entry of entries) {
      const ecology = (entry.streetscape ?? entry).ecology;
      if (!ecology?.mesh) continue;
      const size = entry.terrain?.size ?? 0;
      const dx = Math.max(entry.originX - cameraWorld.x, cameraWorld.x - entry.originX - size, 0);
      const dz = Math.max(entry.originZ - cameraWorld.z, cameraWorld.z - entry.originZ - size, 0);
      const distance = Math.hypot(dx, dz), active = ecology.mesh.visible;
      if (enabled && quality !== 'low' && distance <= radius + (active ? 15 : 0)) {
        const candidate={ecology,entry,key:entry.key,score:distance-(active?15:0)};
        if(ecology[countKey])candidates.push(candidate);
        else if(ecology.plantsAt)fallback.push(candidate);
      }
      ecology.mesh.count = 0;
      ecology.mesh.visible = false;
    }
    const order=(a,b)=>a.score-b.score||String(a.key).localeCompare(String(b.key));
    const selected=candidates.sort(order).slice(0,limit);
    const nearestFallback=fallback.sort(order)[0];
    if(nearestFallback&&(!selected.length||nearestFallback.score<selected[0].score))selected.push(nearestFallback);
    ecologyEvidence = { chunks: 0, instances: 0, drawCalls: 0 };
    for (const { ecology,entry } of selected) {
      const {mesh,plantsAt}=ecology;
      mesh.count=ecology[countKey];
      if(plantsAt){
        const cell=8,x=Math.floor(cameraWorld.x/cell)*cell+cell/2,z=Math.floor(cameraWorld.z/cell)*cell+cell/2;
        const distance=quality==='high'?68:51;
        const accent=entry.streetscape?.accents;
        const shareAccent=Boolean(accent&&accent.mesh.count===accent.full.count&&
          !intersects(entry,ecology.baseSphere)&&intersects(entry,accent.full.sphere));
        const target=shareAccent?accent.mesh:mesh;
        const targetBase=target.count;
        const key=x+':'+z+':'+quality+':'+shareAccent;
        if(ecology.viewKey!==key){
          const near=plantsAt({x,z,distance})
            .map(p=>({p,d:(p.x-x)**2+(p.z-z)**2})).sort((a,b)=>a.d-b.d);
          const boxes=[];
          for(const {p} of near.slice(0,320))boxes.push(...plantBoxes(p,entry.originX,entry.originZ));
          if(quality==='high'){
            writeBoxInstances(mesh,ecology.legacy);
            mesh.geometry.getAttribute('groundPlant').array.fill(0,0,mesh.count*4);
            mesh.geometry.getAttribute('groundPlant').needsUpdate=true;
            mesh.instanceMatrix.needsUpdate=true;
            if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
          }
          writeBoxInstances(target,boxes,targetBase);
          const wind=target.geometry.getAttribute('groundPlant');
          // High-quality legacy instances can occupy slots used by medium flora.
          wind.array.fill(0,0,targetBase*4);
          for(const [i,b] of boxes.entries())wind.array.set(b.wind,(targetBase+i)*4);
          wind.needsUpdate=true;
          target.instanceMatrix.needsUpdate=true;
          if(target.instanceColor)target.instanceColor.needsUpdate=true;
          ecology.plantCount=boxes.length;
          ecology.viewKey=key;
          target.count+=boxes.length;
          target.boundingBox=null;
          target.boundingSphere=null;
          target.computeBoundingBox();
          target.computeBoundingSphere();
          const baseBox=shareAccent?accent.full.box:ecology.baseBox;
          const baseSphere=shareAccent?accent.full.sphere:ecology.baseSphere;
          target.boundingBox.union(baseBox).expandByScalar(.075);
          target.boundingSphere.union(baseSphere);
          if(boxes.length)target.boundingSphere.radius+=.075;
          ecology.plantBounds={box:target.boundingBox,sphere:target.boundingSphere};
        }else{
          target.count+=ecology.plantCount;
          target.boundingBox=ecology.plantBounds.box;
          target.boundingSphere=ecology.plantBounds.sphere;
        }
        if(shareAccent){
          accent.lights.count=target.count;
          if(accent.surfaces)accent.surfaces.count=target.count;
          mesh.boundingBox=ecology.baseBox;
          mesh.boundingSphere=ecology.baseSphere;
        }
      }
      mesh.visible=mesh.count>0;
      if(!mesh.visible)continue;
      ecologyEvidence.instances += ecology.mesh.count;
      ecologyEvidence.chunks++;
      ecologyEvidence.drawCalls++;
    }
  }

  const materialByKey = {
    planter: matPlanter,
    accent: matAccent,
    marking: matMarking,
    roof: matRoof,
  };

  function describeKitMicroDetailBatches(sources = {}, options = {}) {
    return describeMicroDetailBatches(sources, options).map(batch => ({
      ...batch,
      material: materialByKey[batch.materialKey] ?? matAccent,
    }));
  }

  function buildMicroDetailMeshes(sources = {}, options = {}) {
    const batches = describeKitMicroDetailBatches(sources, options);
    const meshes = [];
    for (const batch of batches) {
      const mesh = buildInstancedBoxes(batch.items, batch.material, batch.name);
      if (!mesh) continue;
      if (batch.material === matAccent) {
        mesh.geometry.setAttribute('streetLight', new THREE.InstancedBufferAttribute(new Float32Array(mesh.count * 2), 2));
        const surfaceValues = new Float32Array(mesh.count * 2);
        for (const [i, item] of batch.items.entries()) {
          surfaceValues.set([item.surfaceKind ?? ACCENT_SURFACE.DEFAULT, item.surfaceSeed ?? 0], i * 2);
        }
        mesh.geometry.setAttribute('accentSurface', new THREE.InstancedBufferAttribute(surfaceValues, 2));
        mesh.geometry.setAttribute('groundPlant', new THREE.InstancedBufferAttribute(new Float32Array(mesh.count * 4), 4));
      }
      mesh.userData.pointLightCount = 0;
      mesh.userData.estimated = true;
      meshes.push(mesh);
    }
    return meshes;
  }

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    streetscapeMaterials.dispose();
    for (const m of sharedMaterials) m.dispose();
  }

  function buildChunkDetails(entry, options) {
    return buildChunkDetailsSteps(entry, options, { sliced: false }).next().value;
  }

  return {
    buildChunkDetails,
    buildChunkDetailsSteps,
    describeMicroDetailBatches: describeKitMicroDetailBatches,
    buildMicroDetailMeshes,
    updateSignals,
    getSignalTime:()=>signalSeconds,
    syncEcology,
    syncAccents,
    setTime,
    setLightingSample,
    dispose,
    evidence: () => ({ timeMode, role: 'expressive-streetscape-visual', ecology: { ...ecologyEvidence }, materials: streetscapeMaterials.evidence(), pointLightCount: 0 }),
  };
}
