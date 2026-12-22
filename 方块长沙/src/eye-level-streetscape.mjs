import {sourceFacadeWalls} from './facade-wall-plan.mjs';
import {regionContains} from './surface-openings.mjs';
import {waterHeightAt} from './water-bodies.mjs';
import {allowsMotorMarkings} from './road-sections.mjs';
import clearance from './streetscape-clearance.mjs';

const arterial = /^(trunk|primary|secondary|tertiary)$/;
const local = /^(residential|unclassified|living_street)$/;
const pedestrian = /^(pedestrian|footway|path)$/;
const usableGreen = /^(park|recreation_ground|garden|village_green)$/;
const oldStreet = /^(太平街|坡子街|潮宗街|都正街)$/;
const groundRoad = road => !road.bridge && !road.tunnel && !road.areaSpine &&
  !['elevated', 'tunnel', 'underground'].includes(road.elevationMode);
export const isHistoricAlley = road => Boolean(road) && Number.isFinite(road.width) && road.width <= 9 && oldStreet.test(road.name ?? '');

// Estimated Changsha eye-level micro-streetscape dimensions & spacings:
// - Historic stone bollards: ~0.32m base, 0.68m height, 6.5m rhythm along old alleys (2.2m entrance setback).
// - Sidewalk wrought-iron bollards: ~0.22m base, 0.86m height, 12m rhythm on sidewalks >= 1.8m wide.
// - Drainage grates (CJJ 37-2012 curb inlet spacing 15-30m): 0.68m x 0.38m every 18m (14m in historic alleys).
// - Manhole covers (standard DN700 municipal inspection cover): 0.72m x 0.72m every 36m.
// - Bus bay curb yellow no-parking marks (GB 5768.3 bus bay curb zone): 2.0m segments spaced 2.35m over +-12m.
const MICRO_STREETSCAPE_DEFAULTS = Object.freeze({
  historicBollardSpacing: 6.5,
  sidewalkBollardSpacing: 12,
  drainageGrateSpacing: 18,
  historicDrainageSpacing: 14,
  manholeSpacing: 36,
  busBayHalfSpan: 12,
  busBayMarkLength: 2.0,
  busBayMarkPitch: 2.35,
  estimated: true,
});

function finiteNum(value, fallback = null) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizedRoads(entry) {
  if (!entry || typeof entry !== 'object' || !Array.isArray(entry.roads)) return [];
  return entry.roads.filter(r =>
    r && typeof r === 'object' && Array.isArray(r.points) && r.points.length >= 2 &&
    Number.isFinite(r.width) && r.width > 0 &&
    r.points.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.z))
  );
}

function roadHalfExtent(road) {
  const bands = Array.isArray(road.crossSection?.bands) ? road.crossSection.bands : [];
  let extent = road.width / 2;
  for (const b of bands) {
    if (!b) continue;
    if (Number.isFinite(b.min)) extent = Math.max(extent, Math.abs(b.min));
    if (Number.isFinite(b.max)) extent = Math.max(extent, Math.abs(b.max));
  }
  return extent;
}

function insideChunkBounds(entry, x, z, r = 0) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(r)) return false;
  const size = entry?.terrain?.size;
  if (!Number.isFinite(size) || size <= 0) return true;
  const ox = finiteNum(entry.originX, 0);
  const oz = finiteNum(entry.originZ, 0);
  return x - r > ox && x + r < ox + size && z - r > oz && z + r < oz + size;
}

function isProtectedPathClear(entry, x, z, tx, tz, width, depth) {
  const size = entry?.terrain?.size;
  if (size !== clearance.chunkSize) return true;
  const protectedPoints = clearance.chunks[entry.key] ?? [];
  if (!protectedPoints.length) return true;
  const ox = finiteNum(entry.originX, 0);
  const oz = finiteNum(entry.originZ, 0);
  const nx = -tz, nz = tx;
  const halfAlong = width / 2 + 0.46;
  const halfAcross = depth / 2 + 0.46;
  const localX = x - ox, localZ = z - oz;
  const reach = Math.hypot(halfAlong, halfAcross);
  for (let i = 0; i < protectedPoints.length; i += 2) {
    const dx = protectedPoints[i] * clearance.unitMetres - localX;
    if (Math.abs(dx) > reach) continue;
    const dz = protectedPoints[i + 1] * clearance.unitMetres - localZ;
    if (Math.abs(dx * tx + dz * tz) <= halfAlong && Math.abs(dx * nx + dz * nz) <= halfAcross) return false;
  }
  return true;
}

function isGuideStripBlocked(band, offset, halfAcross) {
  if (!band?.guideStrip) return false;
  const min = band.guideStrip.min, max = band.guideStrip.max;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return false;
  const lo = Math.min(min, max), hi = Math.max(min, max);
  return offset + halfAcross + 0.12 >= lo && offset - halfAcross - 0.12 <= hi;
}

function createMicroClearanceChecker(entry, roads, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const { heightAt, surfaceAt, reserved, clear, openings, existing = [] } = opts;
  const byRoad = new Map();
  const partsOf = road => {
    if (!byRoad.has(road)) byRoad.set(road, segments(road));
    return byRoad.get(road);
  };
  const pathDistance = (road, x, z) => {
    let dist = Infinity;
    for (const seg of partsOf(road)) dist = Math.min(dist, project(seg, x, z));
    return dist;
  };
  const extents = new Map(roads.map(r => [r, roadHalfExtent(r)]));
  const nearby = (x, z, r) => entry.roadIndex?.query(x - r, z - r, x + r, z + r) ?? roads;
  const groundAt = (x, z, fallbackY) => {
    const s = surfaceAt?.(x, z, fallbackY);
    if (Number.isFinite(s)) return s;
    const h = heightAt?.(x, z);
    if (Number.isFinite(h)) return h;
    return Number.isFinite(fallbackY) ? fallbackY : 0;
  };

  function check({ x, z, tx, tz, width, depth, height, road, supportY, minRoadMargin, placed, minSelfSpacing = 0.85, role = 'verge', acrossClearanceOnly = false }) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(tx) || !Number.isFinite(tz)) return null;
    if (!Number.isFinite(width) || !Number.isFinite(depth) || width <= 0 || depth <= 0) return null;
    const radius = Math.hypot(width, depth) / 2 + 0.06;
    const roadMarginRadius = acrossClearanceOnly ? depth / 2 + 0.06 : radius;
    if (!insideChunkBounds(entry, x, z, radius)) return null;
    if (!isProtectedPathClear(entry, x, z, tx, tz, width, depth)) return null;
    const y = groundAt(x, z, supportY);
    if (!Number.isFinite(y)) return null;
    const area = { minX: x - radius, maxX: x + radius, minZ: z - radius, maxZ: z + radius };
    if (openings?.overlaps?.(area)) return null;
    if (reserved?.(x, z, y, radius, height, role)) return null;
    if (clear && !clear(x, z, radius, road, null)) return null;
    if (road && Number.isFinite(minRoadMargin) && pathDistance(road, x, z) < minRoadMargin + roadMarginRadius) return null;
    for (const other of nearby(x, z, radius + 1)) {
      if (other === road) continue;
      if (pathDistance(other, x, z) <= radius + 0.55 + (extents.get(other) ?? roadHalfExtent(other))) return null;
    }
    for (const item of existing) {
      if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.z)) continue;
      const otherR = Math.hypot(finiteNum(item.width, 0.4), finiteNum(item.depth, 0.4)) / 2;
      if (Math.hypot(item.x - x, item.z - z) < radius + otherR + 0.16) return null;
    }
    for (const item of placed) {
      if (Math.hypot(item.x - x, item.z - z) < Math.max(minSelfSpacing, radius * 2 + 0.12)) return null;
    }
    return { y, radius };
  }

  return { partsOf, pathDistance, extents, groundAt, check };
}

// Deterministic stone & wrought-iron bollards for historic alleys and wide sidewalks.
export function computeHistoricBollardSites(entry, options = {}) {
  if (!entry || typeof entry !== 'object') return [];
  const opts = options && typeof options === 'object' ? options : {};
  const roads = normalizedRoads(entry).filter(groundRoad);
  if (!roads.length) return [];
  const historicSpacing = Math.max(3, finiteNum(opts.historicSpacing, MICRO_STREETSCAPE_DEFAULTS.historicBollardSpacing));
  const sidewalkSpacing = Math.max(6, finiteNum(opts.sidewalkSpacing, MICRO_STREETSCAPE_DEFAULTS.sidewalkBollardSpacing));
  const maxCount = Math.max(0, Math.floor(finiteNum(opts.maxCount, 64)));
  if (maxCount === 0) return [];

  const checker = createMicroClearanceChecker(entry, roads, opts);
  const sites = [];

  for (const road of roads) {
    if (sites.length >= maxCount) break;
    const historic = isHistoricAlley(road);
    const allSidewalkBands = (road.crossSection?.bands ?? []).filter(b =>
      b && b.role === 'sidewalk' && Number.isFinite(b.min) && Number.isFinite(b.max)
    );
    const wideSidewalkBands = allSidewalkBands.filter(b => Math.abs(b.max - b.min) >= 1.8);
    if (!historic && !wideSidewalkBands.length) continue;

    const spacing = historic ? historicSpacing : sidewalkSpacing;
    const width = historic ? 0.34 : 0.24;
    const depth = historic ? 0.34 : 0.24;
    const height = historic ? 0.68 : 0.86;
    const kind = historic ? 'stone-bollard' : 'iron-bollard';

    for (const seg of checker.partsOf(road)) {
      if (sites.length >= maxCount || seg.length < 4.4) continue;
      const start = Math.max(2.2, Math.ceil((seg.station + 2.2) / spacing) * spacing - seg.station);
      for (let t = start; t <= seg.length - 2.2 && sites.length < maxCount; t += spacing) {
        const px = seg.a.x + seg.tx * t;
        const pz = seg.a.z + seg.tz * t;
        const supportY = finiteNum(seg.a.y, 0) + (finiteNum(seg.b.y, finiteNum(seg.a.y, 0)) - finiteNum(seg.a.y, 0)) * (t / seg.length);
        for (const side of [1, -1]) {
          if (sites.length >= maxCount) break;
          const sideName = side === 1 ? 'right' : 'left';
          const band = allSidewalkBands.find(b => b.side === sideName)
            ?? allSidewalkBands.find(b => (side > 0 ? b.max > 0 && b.min >= 0 : b.min < 0 && b.max <= 0));
          const isWideSidewalk = Boolean(band && Math.abs(band.max - band.min) >= 1.8);
          if (!historic && !isWideSidewalk) continue;
          // Historic alleys keep >= 2.2m clear walking core; sidewalks place bollards near outer verge.
          const edge = band ? (side > 0 ? band.max : band.min) : side * (road.width / 2);
          const inset = historic ? Math.max(0.28, depth / 2 + 0.14) : depth / 2 + 0.28;
          const offset = edge + side * inset;
          if (allSidewalkBands.some(b => isGuideStripBlocked(b, offset, depth / 2))) continue;
          const x = px - seg.tz * offset;
          const z = pz + seg.tx * offset;
          const nx = -seg.tz * side;
          const nz = seg.tx * side;
          const checked = checker.check({
            x, z, tx: seg.tx, tz: seg.tz, width, depth, height, road,
            supportY: supportY + finiteNum(band?.y, 0),
            minRoadMargin: Math.abs(edge),
            placed: sites,
            minSelfSpacing: historic ? 2.2 : 4.0,
          });
          if (!checked) continue;
          sites.push({
            kind,
            style: historic ? 'granite-chamfer' : 'wrought-iron-post',
            road: roadKey(road),
            x,
            y: checked.y,
            z,
            tx: seg.tx,
            tz: seg.tz,
            nx,
            nz,
            side,
            station: seg.station + t,
            width,
            depth,
            height,
            capHeight: historic ? 0.08 : 0.11,
            estimated: true,
            provenance: 'estimated-eye-level-streetscape',
          });
        }
      }
    }
  }
  return sites;
}

// Deterministic curb drainage grates & sidewalk inspection manhole covers (CJJ 37-2012).
export function computeDrainageGrateSites(entry, options = {}) {
  if (!entry || typeof entry !== 'object') return [];
  const roads = normalizedRoads(entry).filter(r =>
    groundRoad(r) && (isHistoricAlley(r) || arterial.test(r.kind) || local.test(r.kind))
  );
  if (!roads.length) return [];
  const grateSpacing = Math.max(8, finiteNum(options.grateSpacing, MICRO_STREETSCAPE_DEFAULTS.drainageGrateSpacing));
  const historicSpacing = Math.max(6, finiteNum(options.historicSpacing, MICRO_STREETSCAPE_DEFAULTS.historicDrainageSpacing));
  const manholeSpacing = Math.max(16, finiteNum(options.manholeSpacing, MICRO_STREETSCAPE_DEFAULTS.manholeSpacing));
  const maxCount = Math.max(0, Math.floor(finiteNum(options.maxCount, 72)));
  if (maxCount === 0) return [];

  const checker = createMicroClearanceChecker(entry, roads, options);
  const sites = [];

  for (const road of roads) {
    if (sites.length >= maxCount) break;
    const historic = isHistoricAlley(road);
    const spacing = historic ? historicSpacing : grateSpacing;
    const bands = (road.crossSection?.bands ?? []).filter(b => b && b.role === 'sidewalk');

    for (const seg of checker.partsOf(road)) {
      if (sites.length >= maxCount || seg.length < 6) continue;
      const first = Math.max(3, Math.ceil((seg.station + 3) / spacing) * spacing - seg.station);
      for (let t = first; t <= seg.length - 3 && sites.length < maxCount; t += spacing) {
        const px = seg.a.x + seg.tx * t;
        const pz = seg.a.z + seg.tz * t;
        const supportY = finiteNum(seg.a.y, 0) + (finiteNum(seg.b.y, finiteNum(seg.a.y, 0)) - finiteNum(seg.a.y, 0)) * (t / seg.length);
        const station = seg.station + t;
        const stepIdx = Math.round(station / spacing);
        const isManhole = !historic && stepIdx % Math.max(2, Math.round(manholeSpacing / spacing)) === 1;
        const kind = isManhole ? 'manhole-cover' : 'drainage-grate';
        const width = isManhole ? 0.72 : 0.68;
        const depth = isManhole ? 0.72 : 0.38;
        const height = isManhole ? 0.035 : 0.04;

        for (const side of [1, -1]) {
          if (sites.length >= maxCount) break;
          // Alternate manholes to one side to avoid visual clutter
          if (isManhole && side !== (stepIdx % 2 === 0 ? 1 : -1)) continue;
          const band = bands.find(b => b.side === (side === 1 ? 'right' : 'left'));
          const outerEdge = band ? (side > 0 ? band.max : band.min) : side * roadHalfExtent(road);
          const inset = Math.hypot(width, depth) / 2 + (isManhole ? 0.14 : 0.10);
          const offset = outerEdge + side * inset;
          if (band && isGuideStripBlocked(band, offset, depth / 2)) continue;
          const x = px - seg.tz * offset;
          const z = pz + seg.tx * offset;
          const nx = -seg.tz * side;
          const nz = seg.tx * side;
          const checked = checker.check({
            x, z, tx: seg.tx, tz: seg.tz, width, depth, height, road,
            supportY: supportY + finiteNum(band?.y, 0),
            minRoadMargin: Math.abs(outerEdge),
            placed: sites,
            minSelfSpacing: 3.0,
          });
          if (!checked) continue;
          sites.push({
            kind,
            road: roadKey(road),
            x,
            y: checked.y,
            z,
            tx: seg.tx,
            tz: seg.tz,
            nx,
            nz,
            side,
            station,
            width,
            depth,
            height,
            barCount: isManhole ? 0 : 4,
            estimated: true,
            provenance: 'estimated-municipal-drainage',
          });
        }
      }
    }
  }
  return sites;
}

// Deterministic bus-bay curb yellow no-parking zone marks anchored to real shelters/busStops (GB 5768.3).
export function computeBusBayCurbMarks(entry, options = {}) {
  if (!entry || typeof entry !== 'object') return [];
  const roads = normalizedRoads(entry).filter(r => groundRoad(r) && allowsMotorMarkings(r));
  if (!roads.length) return [];

  const shelters = [];
  if (Array.isArray(options.shelters)) shelters.push(...options.shelters);
  if (Array.isArray(entry.busStops)) shelters.push(...entry.busStops);
  if (!shelters.length) return [];

  const halfSpan = Math.max(3, finiteNum(options.halfSpan, MICRO_STREETSCAPE_DEFAULTS.busBayHalfSpan));
  const markLength = Math.max(0.8, finiteNum(options.markLength, MICRO_STREETSCAPE_DEFAULTS.busBayMarkLength));
  const markPitch = Math.max(markLength + 0.2, finiteNum(options.markPitch, MICRO_STREETSCAPE_DEFAULTS.busBayMarkPitch));
  const maxCount = Math.max(0, Math.floor(finiteNum(options.maxCount, 80)));
  if (maxCount === 0) return [];

  const roadMap = new Map(roads.map(r => [roadKey(r), r]));
  const checker = createMicroClearanceChecker(entry, roads, options);
  const marks = [];

  for (let sIdx = 0; sIdx < shelters.length && marks.length < maxCount; sIdx++) {
    const shelter = shelters[sIdx];
    if (!shelter || !Number.isFinite(shelter.x) || !Number.isFinite(shelter.z)) continue;
    const road = (shelter.road && roadMap.get(shelter.road)) ||
      roads.reduce((best, r) => {
        const d = checker.pathDistance(r, shelter.x, shelter.z);
        return (!best || d < best.dist) ? { road: r, dist: d } : best;
      }, null)?.road;
    if (!road) continue;

    // Project shelter onto nearest segment of its road
    let bestSeg = null, bestT = 0, bestDist = Infinity;
    for (const seg of checker.partsOf(road)) {
      const t = Math.max(0, Math.min(seg.length, (shelter.x - seg.a.x) * seg.tx + (shelter.z - seg.a.z) * seg.tz));
      const d = Math.hypot(shelter.x - seg.a.x - t * seg.tx, shelter.z - seg.a.z - t * seg.tz);
      if (d < bestDist) {
        bestDist = d;
        bestSeg = seg;
        bestT = t;
      }
    }
    if (!bestSeg || bestDist > roadHalfExtent(road) + 8) continue;

    const projX = bestSeg.a.x + bestSeg.tx * bestT;
    const projZ = bestSeg.a.z + bestSeg.tz * bestT;
    const sideDot = (shelter.x - projX) * (-bestSeg.tz) + (shelter.z - projZ) * bestSeg.tx;
    const side = sideDot >= 0 ? 1 : -1;
    const bands = (road.crossSection?.bands ?? []).filter(b => b && b.role === 'sidewalk');
    const band = bands.find(b => b.side === (side === 1 ? 'right' : 'left'));
    const curbEdge = band ? (side > 0 ? band.max : band.min) : side * roadHalfExtent(road);
    const markWidth = 0.18;
    const markHeight = 0.06;
    const offset = curbEdge + side * (markWidth / 2 + 0.08);
    const nx = -bestSeg.tz * side;
    const nz = bestSeg.tx * side;
    const shelterId = shelter.id ?? `shelter-${sIdx}`;

    let segIndex = 0;
    for (let delta = -halfSpan; delta <= halfSpan + 1e-6 && marks.length < maxCount; delta += markPitch) {
      const t = bestT + delta;
      if (t < markLength / 2 + 0.4 || t > bestSeg.length - markLength / 2 - 0.4) continue;
      if (band && isGuideStripBlocked(band, offset, markWidth / 2)) continue;
      const x = bestSeg.a.x + bestSeg.tx * t - bestSeg.tz * offset;
      const z = bestSeg.a.z + bestSeg.tz * t + bestSeg.tx * offset;
      const supportY = finiteNum(bestSeg.a.y, 0) +
        (finiteNum(bestSeg.b.y, finiteNum(bestSeg.a.y, 0)) - finiteNum(bestSeg.a.y, 0)) * (t / bestSeg.length);
      const checked = checker.check({
        x, z, tx: bestSeg.tx, tz: bestSeg.tz, width: markLength, depth: markWidth, height: markHeight, road,
        supportY: supportY + finiteNum(band?.y, 0),
        minRoadMargin: Math.abs(curbEdge),
        placed: marks,
        minSelfSpacing: markLength * 0.9,
        acrossClearanceOnly: true,
      });
      if (!checked) continue;
      marks.push({
        kind: 'bus-bay-curb-mark',
        road: roadKey(road),
        shelterId,
        x,
        y: checked.y,
        z,
        tx: bestSeg.tx,
        tz: bestSeg.tz,
        nx,
        nz,
        side,
        station: bestSeg.station + t,
        length: markLength,
        width: markWidth,
        height: markHeight,
        color: segIndex % 2 === 0 ? 0xf2be32 : 0x2c3236,
        segmentIndex: segIndex,
        estimated: true,
        provenance: 'estimated-bus-bay-curb',
      });
      segIndex++;
    }
  }
  return marks;
}

// Keep query instances intact while compacting the submitted prefix by cell.
export function limitStreetInstances(mesh,cellKey,maxDistance) {
 const total=mesh.count,sourceBox=mesh.boundingBox,sourceSphere=mesh.boundingSphere;
 const channels=[mesh.instanceMatrix,mesh.instanceColor,
  ...Object.values(mesh.geometry.attributes).filter(a=>a.isInstancedBufferAttribute)]
  .filter(Boolean).map(attribute=>({attribute,source:attribute.array.slice()}));
 const cells=new Map(),cellSize=64,baseRaycast=mesh.raycast;
 for(let i=0;i<total;i++){
  const [x,z]=cellKey(i),col=Math.floor(x/cellSize),row=Math.floor(z/cellSize),key=col+','+row;
  if(!cells.has(key))cells.set(key,{x:col*cellSize,z:row*cellSize,indices:[]});
  cells.get(key).indices.push(i);
 }
 mesh.raycast=function(ray,hits){
  const count=this.count,attribute=this.instanceMatrix,array=attribute.array;
  this.count=total;attribute.array=channels[0].source;
  try{baseRaycast.call(this,ray,hits);}
  finally{this.count=count;attribute.array=array;}
 };
 let previous='';
 return (x,z,quality)=>{
  const full=quality==='high',step=16;
  const cx=Math.floor(x/step)*step+step/2,cz=Math.floor(z/step)*step+step/2;
  const key=full?'full':cx+','+cz;
  if(key===previous)return;
  previous=key;
  const selected=full?[...cells.values()]:[...cells.values()].filter(cell=>{
   const dx=Math.max(cell.x-cx,cx-cell.x-cellSize,0),dz=Math.max(cell.z-cz,cz-cell.z-cellSize,0);
   return dx*dx+dz*dz<=maxDistance**2;
  });
  const indices=selected.flatMap(cell=>cell.indices).sort((a,b)=>a-b);
  mesh.count=indices.length;
  for(const {attribute,source} of channels){
   const {array,itemSize}=attribute;
   for(const [dest,from] of indices.entries())for(let k=0;k<itemSize;k++)array[dest*itemSize+k]=source[from*itemSize+k];
   attribute.needsUpdate=true;
  }
  mesh.boundingBox=sourceBox;mesh.boundingSphere=sourceSphere;
 };
}
const roadKey = road => road.sourceKey ?? 'way/' + road.id;

// Simulation seconds, not daylight hours. One second of all-red separates
// movements. Consumers classify the same heading using its major world axis.
export function intersectionSignalAxis(dx, dz) {
  return Math.abs(dx) >= Math.abs(dz) ? 'x' : 'z';
}

export function intersectionSignalPhase(seconds, axis) {
  if (!Number.isFinite(seconds) || !['x', 'z'].includes(axis)) {
    throw new RangeError('Expected simulation seconds and signal axis x or z');
  }
  const phase = ((seconds % 40 + 40) % 40 + (axis === 'z' ? 20 : 0)) % 40;
  return phase < 16 ? 'green' : phase < 19 ? 'amber' : 'red';
}

function segments(road) {
  let station = 0;
  return road.points.slice(1).flatMap((b, index) => {
    const a = road.points[index], dx = b.x - a.x, dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < .01) return [];
    const segment = {a, b, length, station, i: index, tx: dx / length, tz: dz / length};
    station += length;
    return [segment];
  });
}

function project(segment, x, z) {
  const {a, tx, tz, length} = segment;
  const t = Math.max(0, Math.min(length, (x - a.x) * tx + (z - a.z) * tz));
  return Math.hypot(x - a.x - t * tx,z - a.z - t * tz);
}

const SLOPE_FOOTPRINT_PAD = 0.25;
const SLOPE_MAX_RELIEF = 0.17;
const SLOPE_MAX_RISE = 0.12;
const ROAD_COVER_MARGIN = 0.55;
const ROAD_BURY_MIN_RISE = 0.10;
const ROAD_BURY_MAX_RISE = 2.5;
const SLOPE_HEIGHT_EPS = 1e-6;

export function isBuriedBySlopeOrRoad({
  x, z, tx, tz, heading, width, depth, floor,
  sample, heightAt, roads = [], getRoadSegments, getRoadHalfExtent,
} = {}) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(width) || !Number.isFinite(depth) ||
      width <= 0 || depth <= 0) return true;
  let ux, uz;
  if (Number.isFinite(tx) && Number.isFinite(tz)) {
    const len = Math.hypot(tx, tz);
    if (len > 1e-6) {
      ux = tx / len;
      uz = tz / len;
    }
  }
  if (ux === undefined) {
    const angle = Number.isFinite(heading) ? heading : 0;
    ux = Math.cos(angle);
    uz = Math.sin(angle);
  }
  const nx = -uz, nz = ux;
  const baseFloor = Number.isFinite(floor) ? floor : (sample ?? heightAt)?.(x, z);
  if (!Number.isFinite(baseFloor)) return true;

  const halfW = width / 2 + SLOPE_FOOTPRINT_PAD;
  const halfD = depth / 2 + SLOPE_FOOTPRINT_PAD;
  const cornerOffsets = [
    [-halfW, -halfD], [-halfW, halfD], [halfW, -halfD], [halfW, halfD],
  ];
  const perimeterOffsets = [
    ...cornerOffsets,
    [-halfW, 0], [halfW, 0], [0, -halfD], [0, halfD],
  ];

  const checkHeightField = (fn, includeCenterAsFloor) => {
    let minY = includeCenterAsFloor ? baseFloor : Infinity;
    let maxY = includeCenterAsFloor ? baseFloor : -Infinity;
    if (!includeCenterAsFloor) {
      const cy = fn(x, z);
      if (!Number.isFinite(cy) || cy > baseFloor + SLOPE_MAX_RISE + SLOPE_HEIGHT_EPS) return true;
      minY = cy;
      maxY = cy;
    }
    for (const [u, v] of perimeterOffsets) {
      const y = fn(x + ux * u + nx * v, z + uz * u + nz * v);
      if (!Number.isFinite(y) || y > baseFloor + SLOPE_MAX_RISE + SLOPE_HEIGHT_EPS) return true;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return maxY - minY > SLOPE_MAX_RELIEF + SLOPE_HEIGHT_EPS;
  };

  if (typeof sample === 'function' && checkHeightField(sample, true)) return true;
  if (typeof heightAt === 'function' && heightAt !== sample && checkHeightField(heightAt, false)) return true;

  if (!Array.isArray(roads) || !roads.length) return false;
  const checkPoints = [
    [x, z],
    ...cornerOffsets.map(([u, v]) => [x + ux * u + nx * v, z + uz * u + nz * v]),
  ];
  const propReach = Math.hypot(halfW, halfD);

  for (const road of roads) {
    if (!road || !groundRoad(road) || !Array.isArray(road.points) || road.points.length < 2) continue;
    const halfExtent = typeof getRoadHalfExtent === 'function' ? getRoadHalfExtent(road) : roadHalfExtent(road);
    if (!Number.isFinite(halfExtent) || halfExtent < 0) continue;
    const hitHalfWidth = halfExtent + ROAD_COVER_MARGIN;
    const bounds = road.sectionBounds;
    if (bounds) {
      const pad = propReach + ROAD_COVER_MARGIN;
      if (x + pad < bounds.minX || x - pad > bounds.maxX || z + pad < bounds.minZ || z - pad > bounds.maxZ) continue;
    }
    const searchR = propReach + hitHalfWidth;
    const segs = typeof getRoadSegments === 'function' ? getRoadSegments(road) : segments(road);
    for (const seg of segs) {
      const {a, b, tx: stx, tz: stz, length} = seg;
      if (!Number.isFinite(a?.y) || !Number.isFinite(b?.y) || !(length > 0)) continue;
      const minX = a.x < b.x ? a.x : b.x;
      const maxX = a.x > b.x ? a.x : b.x;
      const minZ = a.z < b.z ? a.z : b.z;
      const maxZ = a.z > b.z ? a.z : b.z;
      if (x < minX - searchR || x > maxX + searchR || z < minZ - searchR || z > maxZ + searchR) continue;
      for (const [px, pz] of checkPoints) {
        const t = Math.max(0, Math.min(length, (px - a.x) * stx + (pz - a.z) * stz));
        const dist = Math.hypot(px - a.x - t * stx, pz - a.z - t * stz);
        if (dist > hitHalfWidth + SLOPE_HEIGHT_EPS) continue;
        const roadY = a.y + (b.y - a.y) * (t / length);
        if (roadY > baseFloor + ROAD_BURY_MIN_RISE + SLOPE_HEIGHT_EPS &&
            roadY < baseFloor + ROAD_BURY_MAX_RISE - SLOPE_HEIGHT_EPS) {
          return true;
        }
      }
    }
  }
  return false;
}

function discTouchesRing(ring,x,z,radius){
  if(regionContains({polygon:ring},x,z))return true;
  return ring.some(([ax,az],i)=>{
    const [bx,bz]=ring[(i+1)%ring.length],vx=bx-ax,vz=bz-az;
    const t=Math.max(0,Math.min(1,((x-ax)*vx+(z-az)*vz)/(vx*vx+vz*vz||1)));
    return Math.hypot(x-ax-t*vx,z-az-t*vz)<=radius;
  });
}

// Test a vertical cylinder against the actual swept section quadrilaterals.
export function poleSiteClear(entry,x,z,y,radius,height,overheadOnly=false) {
  // sectionBounds includes the full miter extent, including the part outside
  // the ordinary centreline-based nearby-road index.
  for(const area of entry.elevatedPublicAreas??[]){
    if(discTouchesRing(area.polygon,x,z,radius))return false;
  }
  for(const road of entry.roads??[]){
    const bounds=road.sectionBounds;
    if(bounds && (x+radius<bounds.minX || x-radius>bounds.maxX || z+radius<bounds.minZ || z-radius>bounds.maxZ))continue;
    if(road.tunnel)continue;
    const elevated=road.bridge||road.elevationMode==='elevated';
    if(!elevated&&(overheadOnly||!allowsMotorMarkings(road)))continue;
    const bands=road.crossSection?.bands??[{min:-road.width/2,max:road.width/2}];
    for(let i=1;i<road.points.length;i++){
      const a=road.points[i-1],b=road.points[i];
      if(elevated && (Math.min(a.y,b.y)-.5>y+height || Math.max(a.y,b.y)+1<y))continue;
      const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
      if(!len)continue;
      const offset=(p,j,d)=>{
        const [nx,nz]=road.frames?.[j]??[-dz/len,dx/len];
        return [p.x+nx*d,p.z+nz*d];
      };
      for(const band of bands){
        if(!elevated && band.role && band.role!=='carriageway')continue;
        const ring=[offset(a,i-1,band.min),offset(a,i-1,band.max),offset(b,i,band.max),offset(b,i,band.min)];
        if(discTouchesRing(ring,x,z,radius))return false;
      }
    }
  }
  return true;
}

const palettes = {
  timber: 0x855e41, iron: 0x354446, stone: 0x96958b, tile: 0x47756c,
  leaf: 0x577747, tip: 0x789350, teal: 0x25796f, glass: 0x72999a,
};
const signalLift = 1.1;
const shelterSize = {width:3.24,depth:1.58,height:2.65};
const lampHeight = kind => kind === 'streetlamp-primary' ? 10 : kind === 'streetlamp-secondary' ? 8 : 3.26;
const isLamp = kind => kind.startsWith('streetlamp');

function furniture(kind, box) {
  const {timber, iron, stone, tile, leaf, tip, teal, glass} = palettes;
  if (kind === 'planter' || kind === 'ceramic-planter' || kind === 'shrub-edge') {
    const width = kind === 'planter' ? 1.4 : kind === 'shrub-edge' ? 1.8 : .56;
    box(0,.17,0,width,.34,.49,kind === 'ceramic-planter' ? tile : stone);
    box(0,.33,0,width + .06,.10,.55,kind === 'ceramic-planter' ? 0x61968b : 0xb0a79a);
    for (const u of [-.31,0,.31]) {
      box(u*width,.47,0,width*.38,.29,.39,leaf);
      box(u*width,.62,.03,width*.22,.14,.27,tip);
    }
  } else if (kind === 'bench' || kind === 'stoop') {
    for (const u of [-.50,.50]) box(u,.20,0,.13,.4,.40,iron);
    for (const v of [-.16,0,.16]) box(0,.43,v,1.35,.08,.15,timber);
    box(0,.66,-.19,1.35,.24,.07,timber);
  } else if (kind === 'bins') {
    for (const u of [-.24,.24]) {
      box(u,.38,0,.43,.76,.47,u < 0 ? teal : iron);
      box(u,.79,0,.45,.10,.49,stone);
      box(u,.65,.239,.27,.105,.012,0x232d2d);
    }
  } else if (kind === 'shelter') {
    const {width,depth,height}=shelterSize;
    for (const u of [-1.42,1.42]) box(u,1.275,-.65,.095,2.55,.095,iron);
    box(0,1.55,-.65,2.84,1.52,.055,glass);
    box(0,height-.05,0,width-.04,.10,depth-.04,teal);
    box(0,2.57,.72,width-.04,.14,.06,iron);
    furniture('bench',(u,h,v,...rest)=>box(u,h,v-.34,...rest));
    box(-1.42,1.91,-.35,.17,.39,.42,teal);
    box(-1.42,1.94,-.12,.12,.06,.012,0xe4e2c8);
  } else if (kind === 'bike-rack') {
    box(0,.13,0,1.95,.12,.1,iron);
    for (const u of [-.68,0,.68]) {
      for (const v of [-.48,.48]) {
        box(u,.34,v,.065,.54,.15,iron);
        box(u,.34,v,.065,.28,.49,iron);
        for (const dv of [-.12,.12]) box(u,.34,v+dv,.055,.42,.035,stone);
      }
      box(u,.43,0,.075,.07,.95,0x3ba47b);
      box(u,.60,0,.075,.07,.62,teal);
      box(u,.57,-.22,.065,.33,.07,teal);
      box(u,.70,-.22,.17,.05,.19,iron);
      box(u,.64,.37,.075,.46,.065,teal);
      box(u,.85,.37,.30,.05,.055,iron);
    }
  } else if (kind === 'railing') {
    box(0,.055,0,2.15,.16,.30,0xb3a799);
    for (const u of [-.93,.93]) box(u,.53,0,.24,1.06,.26,stone);
    for (const y of [.25,.91]) box(0,y,0,1.9,.07,.065,iron);
    for (const u of [-.64,-.42,-.21,0,.21,.42,.64]) box(u,.59,0,.045,.69,.045,iron);
  } else if (kind === 'riprap') {
    box(-.37,.09,.03,.61,.26,.48,0x8f8879);
    box(.06,.13,-.07,.51,.33,.41,stone);
    box(.42,.06,.06,.36,.20,.35,0xb2a48d);
  } else if (isLamp(kind)) {
    box(0,.13,0,.28,.26,.28,stone);
    const height=lampHeight(kind), municipal=kind!=='streetlamp';
    const reach=municipal?1.65:.23, shaft=municipal?.14:.09;
    box(0,height/2,0,shaft,height,shaft,iron);
    box(0,height-.04,reach/2,.08,.08,reach+.08,iron);
    box(0,height-.12,reach,municipal?.31:.20,.10,municipal?.48:.22,0xffcf90,.75);
  } else if (kind === 'stone-bollard' || kind === 'iron-bollard') {
    if (kind === 'stone-bollard') {
      box(0, .06, 0, .34, .12, .34, 0x8a877d);
      box(0, .34, 0, .26, .46, .26, stone);
      box(0, .61, 0, .28, .08, .28, 0xb2aca0);
      box(0, .66, 0, .20, .04, .20, 0xc3beb2);
    } else {
      box(0, .05, 0, .24, .10, .24, 0x2b3336);
      box(0, .43, 0, .12, .68, .12, iron);
      box(0, .69, 0, .135, .06, .135, 0xe8c048);
      box(0, .81, 0, .16, .09, .16, 0x455457);
    }
  } else if (kind === 'drainage-grate') {
    box(0, .016, 0, .68, .032, .38, 0x484d50);
    for (const u of [-.22, -.075, .075, .22]) {
      box(u, .026, 0, .045, .022, .32, 0x2c3033);
    }
  } else if (kind === 'manhole-cover') {
    box(0, .015, 0, .72, .03, .72, 0x4b4f52);
    box(0, .028, 0, .62, .014, .62, 0x5c6064);
    box(0, .034, 0, .42, .008, .06, 0x3b3f42);
    box(0, .034, 0, .06, .008, .42, 0x3b3f42);
  } else if (kind === 'bus-bay-curb-mark') {
    box(0, .03, 0, 2.0, .06, .18, 0xf2be32);
  } else {
    box(0,.07,0,.35,.14,.35,stone);
    box(0,.33,0,.26,.48,.26,kind === 'bollard' ? iron : stone);
    box(0,.56,0,.28,.13,.28,kind === 'bollard-light' ? 0xffc076 : stone,
      kind === 'bollard-light' ? .55 : 0);
    box(0,.65,0,.31,.07,.31,stone);
  }
}

export function* addEyeLevelStreetscapeSteps(entry, {accents, heightAt, surfaceAt, reserved, clear, openings, greenAreas=[]}, {sliced = true} = {}) {
  const props = [], signals = [];
  if (!heightAt || !entry.terrain) return {props, signals};
  const roads = (entry.roads ?? []).filter(r => r.points.length >= 2);
  const historic = roads.filter(r => groundRoad(r) && r.kind === 'pedestrian' && oldStreet.test(r.name));
  const major = roads.filter(r => groundRoad(r) && arterial.test(r.kind) && allowsMotorMarkings(r));
  const neighborhood = roads.filter(r => groundRoad(r) && (local.test(r.kind) && allowsMotorMarkings(r) ||
    pedestrian.test(r.kind) && r.walkable!==false && !historic.includes(r)));
  const publicAreas = entry.publicAreas ?? [];
  const byRoad = new Map();
  const partsOf = road => {
    if (!byRoad.has(road)) byRoad.set(road, segments(road));
    return byRoad.get(road);
  };
  const pathDistance = (road, x, z) => {
    let distance = Infinity;
    for (const segment of partsOf(road)) distance = Math.min(distance,project(segment,x,z));
    return distance;
  };
  const roadExtent = new Map(roads.map(r=>[r,Math.max(r.width/2,
    ...(r.crossSection?.bands ?? []).flatMap(b=>[Math.abs(b.min),Math.abs(b.max)]))]));
  const nearby = (x,z,r) => entry.roadIndex?.query(x-r,z-r,x+r,z+r) ?? roads;
  const footprint = (x,z,r) => ({minX:x-r,maxX:x+r,minZ:z-r,maxZ:z+r});
  const ox = entry.originX, oz = entry.originZ, size = entry.terrain.size;
  const protectedPoints=size===clearance.chunkSize ? clearance.chunks[entry.key] ?? [] : [];
  const inside = (x,z,r) => x-r>ox && x+r<ox+size && z-r>oz && z+r<oz+size;
  const groundAt = (x,z,y) => surfaceAt?.(x,z,y) ?? heightAt(x,z);
  const batches = [];
  function boxFrame(x, y, z, tx, tz, nx, nz) {
    return (u, h, v, sx, sy, sz, color, glow = 0, signal = 0) => {
      // Box rotation has local +Z = (-tz,tx). Flipping local depth only
      // changes the offset because the boxes are symmetric on that axis.
      batches.push({x:x+tx*u+nx*v-ox,y:y+h,z:z+tz*u+nz*v-oz,
        ry:Math.atan2(-tz,tx),sx,sy,sz,color,glow,signal});
    };
  }

  function ground(kind, road, x, z, tx, tz, width, depth, margin, support, publicEdge, water, facing) {
    const nx = -tz, nz = tx;
    if(road && facing){
      // At a bend, another part of the same source road can be nearer than
      // the candidate's sampling segment. Keep the frontage facing inward.
      let nearest=Infinity, heading=0;
      for(const {a,tx,tz,length} of partsOf(road)){
        const t=Math.max(0,Math.min(length,(x-a.x)*tx+(z-a.z)*tz));
        const dx=x-a.x-t*tx,dz=z-a.z-t*tz,distance=dx*dx+dz*dz;
        if(distance<nearest){
          nearest=distance;
          heading=-dx*facing[0]-dz*facing[1];
        }
      }
      if(heading<=0)return null;
    }
    // The .01 m source quantization fits inside the extra centimetre here.
    const halfAlong=width/2+.46,halfAcross=depth/2+.46;
    const localX=x-ox,localZ=z-oz,reach=Math.hypot(halfAlong,halfAcross);
    for(let i=0;i<protectedPoints.length;i+=2){
      const dx=protectedPoints[i]*clearance.unitMetres-localX;
      if(Math.abs(dx)>reach)continue;
      const dz=protectedPoints[i+1]*clearance.unitMetres-localZ;
      if(Math.abs(dx*tx+dz*tz)<=halfAlong && Math.abs(dx*nx+dz*nz)<=halfAcross)return null;
    }
    const height = isLamp(kind)?lampHeight(kind):kind==='signal'?5.4+signalLift:
      kind==='shelter'?shelterSize.height:1.2;
    const sample = water ? heightAt : (px,pz) => groundAt(px,pz,support);
    const floor = sample(x,z);
    if (!Number.isFinite(floor)) return null;
    const slopeReach = Math.hypot(width / 2 + SLOPE_FOOTPRINT_PAD, depth / 2 + SLOPE_FOOTPRINT_PAD);
    if (isBuriedBySlopeOrRoad({
      x, z, tx, tz, width, depth, floor,
      sample, heightAt,
      roads: nearby(x, z, slopeReach + 16),
      getRoadSegments: partsOf,
      getRoadHalfExtent: r => roadExtent.get(r) ?? roadHalfExtent(r),
    })) return null;
    if ((isLamp(kind) || kind==='signal') && !poleSiteClear(entry,x,z,floor,Math.hypot(width,depth)/2,height))return null;
    if (isLamp(kind) && kind!=='streetlamp' &&
        !poleSiteClear(entry,x+facing[0]*.91,z+facing[1]*.91,floor+height-.18,1.04,.18,true))return null;
    const count = Math.max(1, Math.ceil(width/.25));
    const radius = Math.hypot(width/count/2,depth/2) + .06;
    const points = Array.from({length:count}, (_,i) => {
      const u = width*((i+.5)/count-.5);
      return [x+tx*u,z+tz*u];
    });
    // Each padded disc covers its entire rectangle slice, including corners.
    const valid = Number.isFinite(floor) && points.every(([px,pz]) => {
      const y = sample(px,pz);
      const area = footprint(px,pz,radius);
      return inside(px,pz,radius) && Number.isFinite(y) && Math.abs(y-floor)<.17 &&
        [-depth/2,depth/2].every(v=>{
          const cornerY=sample(px+nx*v,pz+nz*v);
          return Number.isFinite(cornerY) && Math.abs(cornerY-floor)<.17;
        }) &&
        !reserved?.(px,pz,y,radius,height,water||publicEdge?'promenade':kind==='signal'?'signal':'verge') &&
        !openings?.overlaps(area) &&
        clear(px,pz,radius,road,publicEdge) &&
        nearby(px,pz,radius+1).every(other => other === road ||
          pathDistance(other,px,pz) > radius+.60+roadExtent.get(other)) &&
        (!road || pathDistance(road,px,pz) >= margin + radius) &&
        (!publicEdge || [[-radius,0],[radius,0],[0,-radius],[0,radius]].every(([dx,dz])=>
          regionContains(publicEdge,px+dx,pz+dz))) &&
        !props.some(p => p.ground && Math.hypot(p.x-px,p.z-pz)<radius+Math.hypot(p.width,p.depth)/2+.18);
    });
    if (!valid) return null;
    const record = {kind,road:road?roadKey(road):publicEdge?.sourceKey??water?.sourceKey,
      x,y:floor,z,tx,tz,width,depth,height,ground:true,margin,estimated:true,
      ...(water && {water:water.sourceKey}),...(facing && {facing})};
    props.push(record);
    return record;
  }

  const heritageBuildings = (entry.heritageSites ?? [])
    .filter(site=>site.owner===entry.key && site.id==='taiping-historic-street')
    .flatMap(site=>{
      const floors=(site.floors??[]).filter(f=>Number.isFinite(f.y));
      if(!floors.length)return [];
      const groundLevelY=Math.min(...floors.map(f=>f.y));
      const siteTopY=Number.isFinite(site.topY)?site.topY:null;
      return floors
        .filter(f=>f.y<=groundLevelY+0.5)
        .flatMap(f=>f.regions.map(r=>{
          const maxY=Number.isFinite(f.maxY)?f.maxY:siteTopY;
          const height=Number.isFinite(maxY)&&maxY>f.y?maxY-f.y:null;
          return height!=null?{id:f.id,polygon:r.polygon,height,baseY:f.y,maxY}:null;
        }).filter(Boolean));
    });
  let bldgWork = 0;
  for (const building of historic.length ? [...heritageBuildings,...entry.buildings ?? []] : []) {
    if (sliced && ++bldgWork >= 4) { bldgWork = 0; yield; }
    if (building.noStreetscape || !(building.height >= 4.3) || building.polygon.length < 3) continue;
    for (const wall of sourceFacadeWalls([building.polygon])) {
      const {a,b,tx,tz,nx,nz,length} = wall;
      if (length < 2.8) continue;
      const x=(a[0]+b[0])/2,z=(a[1]+b[1])/2;
      const road=historic.find(r=>nearby(x,z,7).includes(r) &&
        pathDistance(r,x+nx*.75,z+nz*.75)+.35<pathDistance(r,x,z) &&
        pathDistance(r,x,z)<7);
      if (!road || !inside(x,z,1.7)) continue;
      const floorSamples = [-1.1,0,1.1].flatMap(u=>[.06,.6,1.12].map(v=>groundAt(x+tx*u+nx*v,z+tz*u+nz*v)));
      if (!floorSamples.every(Number.isFinite)) continue;
      const floor = Math.max(building.baseY??-Infinity,...floorSamples);
      const wallTopY = Number.isFinite(building.maxY)
        ? building.maxY
        : (Number.isFinite(building.topY)
          ? building.topY
          : (Number.isFinite(building.baseY) ? building.baseY : Math.min(...floorSamples)) + building.height);
      // Only mount overhead lantern beams & bracket signs when the physical wall top reaches above the beam (floor + 4.15m).
      if (!(wallTopY >= floor + 4.15)) continue;
      if (reserved?.(x+nx*.55,z+nz*.55,floor+2.95,1.35,1.35,'overhead')) continue;
      const box = boxFrame(x,floor,z,tx,tz,nx,nz);
      const first=batches.length;
      box(0,3.96,.54,2.28,.065,.065,palettes.timber);
      for (const u of [-1.06,1.06]) box(u,3.96,.27,.09,.095,.57,palettes.timber);
      for (const u of [-.86,0,.86]) {
        box(u,3.80,.54,.035,.32,.035,0x674536);
        box(u,3.51,.54,.30,.38,.30,0xb53220,1);
        box(u,3.51,.54,.39,.26,.39,0xdc4f28,1);
        for(const du of [-.16,.16]) box(u+du,3.51,.54,.026,.27,.402,0xf47138,.75);
        box(u,3.28,.54,.085,.12,.085,0xdb973b,.6);
      }
      const evidence=(kind,from)=>({kind,x,y:floor,z,
        clearance:Math.min(...batches.slice(from).map(part=>part.y-part.sy/2-floor)),
        road:roadKey(road),building:building.id,estimated:true});
      props.push(evidence('lantern-string',first));
      const signStart=batches.length;
      box(0,3.94,.71,.10,.09,1.43,palettes.timber);
      box(0,3.40,.99,.103,.89,.36,0x6b402b);
      box(0,3.41,.99,.114,.74,.28,0x9b6438);
      for (const h of [3.16,3.37,3.58]) box(0,h,.99,.12,.045,.18,0xdfb16d);
      props.push(evidence('bracket-sign',signStart));
      // Wall ends leave the main frontage bay free. Any separate circulation,
      // street branch or authored site reservation can still veto this spot.
      if (length < 3.5 || road.width < 5) continue;
      const u = length/2-1.05, px=x+tx*u+nx*.43, pz=z+tz*u+nz*.43;
      const kind=length>8?'stoop':length>6.5?'stone-drum':'ceramic-planter';
      const prop=ground(kind,road,px,pz,tx,tz,kind==='stoop'?1.39:.66,.56,2.2);
      if (prop) furniture(kind,boxFrame(px,prop.y,pz,tx,tz,nx,nz));
    }
  }

  // Use native junction nodes, with a buffer for crossings and curb ramps.
  const junctions = new Map();
  for (const road of roads.filter(r=>groundRoad(r)&&allowsMotorMarkings(r))) {
    road.nativeNodeIds?.forEach((id,i) => {
      if (!id || !road.points[i]) return;
      if (!junctions.has(id)) junctions.set(id,new Map());
      junctions.get(id).set(roadKey(road),road);
    });
  }
  const seenJunctions = [];
  for (const road of major) {
    if (sliced) yield;
    road.nativeNodeIds?.forEach((id,i) => {
      const junction = junctions.get(id), p=road.points[i];
      if (signals.length>=24 || !junction || !p || !inside(p.x,p.z,.05) ||
        ![...junction.values()].some(other=>other!==road && other.width>=4 &&
          partsOf(other).some(b=>project(b,p.x,p.z)<.1 &&
            partsOf(road).some(a=>project(a,p.x,p.z)<.1 && Math.abs(a.tx*b.tz-a.tz*b.tx)>.45 &&
              intersectionSignalAxis(a.tx,a.tz)!==intersectionSignalAxis(b.tx,b.tz)))) ||
        seenJunctions.some(q=>Math.hypot(p.x-q.x,p.z-q.z)<24)) return;
      for (const s of partsOf(road).filter(s=>project(s,p.x,p.z)<26)) {
        for (const side of [1,-1]) {
          const band=road.crossSection?.bands.find(b=>b.role==='sidewalk' && b.side===(side===1?'right':'left'));
          const edge=band?(side>0?band.min:band.max):side*road.width/2;
          const outer=band?(side>0?band.max:band.min):edge;
          const along=(p.x-s.a.x)*s.tx+(p.z-s.a.z)*s.tz;
          const usableSidewalk=band && band.max-band.min>=1.8;
          const offsets=usableSidewalk
            ? [edge+side*.32,outer-side*.28,outer+side*.4]
            : [outer+side*1.55,outer+side*2.05];
          for (const [offset,t] of offsets
            .flatMap(offset=>[10,14,19,7,-10,-14,-19,-7].map(d=>[offset,along+d]))) {
            if(t<.5 || t>s.length-.5)continue;
            if (band?.guideStrip && offset+.3>=band.guideStrip.min && offset-.3<=band.guideStrip.max) continue;
            const nx=-s.tz*side,nz=s.tx*side;
            const x=s.a.x+s.tx*t-s.tz*offset,z=s.a.z+s.tz*t+s.tx*offset;
            const setback=Math.hypot(x-p.x,z-p.z);
            if (setback<9 || setback>24) continue;
            const approachY=s.a.y+(s.b.y-s.a.y)*t/s.length;
            const support=usableSidewalk?approachY+band.y:undefined;
            const floor=groundAt(x,z,support);
            if(!usableSidewalk && ![.6,1,1.3].every(d=>
              Math.abs(groundAt(x-nx*d,z-nz*d)-floor)<.25 &&
              clear(x-nx*d,z-nz*d,.3,road)))continue;
            const armRoadY=Math.max(...[0,1.4,2.82].flatMap(d=>[-.18,.18].map(u=>
              groundAt(x-nx*d+s.tx*u,z-nz*d+s.tz*u,approachY))));
            if (floor+4.605+signalLift-armRoadY<5.5 ||
                !poleSiteClear(entry,x-nx*1.4,z-nz*1.4,floor+4.55+signalLift,1.5,.85,true))continue;
            const prop=ground('signal',road,x,z,s.tx,s.tz,.34,.34,road.width/2,support,null,null,[-nx,-nz]);
            if (!prop) continue;
            const axis=intersectionSignalAxis(s.tx,s.tz);
            const box=boxFrame(x,prop.y,z,s.tx,s.tz,nx,nz);
            box(0,.08,0,.34,.16,.34,palettes.iron);
            box(0,(5.32+signalLift)/2,0,.14,5.32+signalLift,.14,0x656e6b);
            box(0,5.29+signalLift,-1.34,.105,.13,2.76,0x656e6b);
            box(0,4.98+signalLift,-2.63,.29,.70,.32,0x262e2e);
            for(const [j,color] of [0xda2923,0xf6b029,0x49d682].entries()){
              const y=5.21-j*.22+signalLift;
              box(0,y,-2.63,.33,.08,.36,0x242b2b);
              for (const face of [-1,1]) box(face*.151,y-.055,-2.63,.026,.125,.14,color,0,1+j+(axis==='z'?3:0));
            }
            const approaches=[...junction.values()].map(approach=>({
              sourceKey:roadKey(approach),
              setback:Math.max(...[...junction.values()].filter(other=>other!==approach).map(other=>other.width/2),3)+2,
            }));
            signals.push({...prop,axis,clearance:prop.y+4.605+signalLift-armRoadY,
              junctionId:id,junction:{x:p.x,y:p.y,z:p.z,approaches}});
            seenJunctions.push(p);
            return;
          }
        }
      }
    });
  }

  const streetKinds=[['shelter',shelterSize.width,shelterSize.depth],['planter',1.52,.57],['bins',.94,.51],
    ['bike-rack',2.02,1.53],['bollard',.37,.37],['bench',1.4,.51]];
  const walkKinds=[streetKinds[1],streetKinds[5],['bollard-light',.37,.37],['streetlamp',.32,.78]];
  const localKinds=[streetKinds[1],streetKinds[5],streetKinds[2],streetKinds[4],['streetlamp',.32,.78]];
  const cellCounts=new Map();
  for (const road of [...major,...neighborhood]) {
    if (sliced) yield;
    const isMajor=arterial.test(road.kind), isWalk=pedestrian.test(road.kind);
    const bands=(road.crossSection?.bands ?? []).filter(b=>b.role==='sidewalk');
    const municipalLamp=road.kind==='trunk'||road.kind==='primary'?'streetlamp-primary':'streetlamp-secondary';
    const kinds=isMajor?streetKinds:isWalk?walkKinds:localKinds;
    const spacing=isMajor?17:28;
    let roadCount=0;
    let segWork=0;
    for (const s of partsOf(road)) {
      if(roadCount>=18)break;
      if(sliced && ++segWork >= 4){segWork=0;yield;}
      const first=6+Math.max(0,Math.ceil((s.station-6)/spacing))*spacing-s.station;
      const start=s.length>=5 && s.length<spacing && first>=s.length-2?s.length/2:Math.max(2.5,first);
      for (let t=start;t<s.length-2&&roadCount<18;t+=spacing) {
        const px=s.a.x+s.tx*t,pz=s.a.z+s.tz*t;
        if(!inside(px,pz,0))continue;
        const cell=Math.floor((px-ox)/128)+','+Math.floor((pz-oz)/128);
        const count=cellCounts.get(cell)??0;
        if(count>=3)continue;
        if ([s.i,s.i+1].some(i=>junctions.get(road.nativeNodeIds?.[i])?.size>1 &&
          Math.hypot(road.points[i].x-px,road.points[i].z-pz)<9)) continue;
        for (const side of [1,-1]) {
          if((cellCounts.get(cell)??0)>=3 || roadCount>=18)break;
          const band=bands.find(b=>b.side===(side===1?'right':'left'));
          const edge=band?(side>0?band.max:band.min):side*roadExtent.get(road);
          const nx=-s.tz*side,nz=s.tx*side;
          const n=Math.floor((s.station+t)/spacing)+(side===1?0:2);
          const rotated=kinds.map((_,j)=>kinds[(n+j)%kinds.length]);
          const lamp=[municipalLamp,.34,.34];
          const candidates=isMajor
            ? rotated[0][0]==='shelter'?[rotated[0],lamp,...rotated.slice(1)]:[lamp,...rotated]
            : rotated;
          for (const [kind,width,depth] of candidates) {
            if (kind==='shelter' && (road.width<10 || !band || band.max-band.min<1.5 ||
              props.some(p=>p.kind===kind && Math.hypot(px-p.x,pz-p.z)<95))) continue;
            if (isLamp(kind) && ((!isMajor && road.sourceTags?.lit==='yes') ||
              props.some(p=>p.kind===kind && Math.hypot(px-p.x,pz-p.z)<70))) continue;
            // Footpath verges reserve the full horizontal prop radius around
            // the walk band, including construction overhangs and bends.
            const vergeInset=isWalk?Math.max(depth/2+.42,Math.hypot(width,depth)/2+.10):depth/2+.42;
            const offset=edge+side*vergeInset;
            const x=px-s.tz*offset,z=pz+s.tx*offset;
            if(isWalk&&pathDistance(road,x,z)<Math.abs(edge)+Math.hypot(width,depth)/2+.06)continue;
            const prop=ground(kind,road,x,z,s.tx,s.tz,width,depth,Math.abs(edge),
              undefined,null,null,[-nx,-nz]);
            if (!prop) continue;
            furniture(kind,boxFrame(x,prop.y,z,s.tx,s.tz,...prop.facing));
            ++roadCount;
            cellCounts.set(cell,(cellCounts.get(cell)??0)+1);
            break;
          }
        }
      }
    }
  }
  const green=greenAreas.filter(a=>usableGreen.test(a.kind));
  let plazaCount=0;
  for(const area of publicAreas){
    if(sliced)yield;
    if(!area.polygon || plazaCount>=12)continue;
    for(const {a,tx,tz,nx,nz,length} of sourceFacadeWalls([area.polygon])){
      for(let t=3;t<length-2&&plazaCount<12;t+=23){
        const [kind,width,depth]=walkKinds[plazaCount%walkKinds.length];
        const x=a[0]+tx*t-nx*.72,z=a[1]+tz*t-nz*.72;
        if(![1.2,2.6,3.9].every(v=>regionContains(area,x-nx*v,z-nz*v)))continue;
        const prop=ground(kind,null,x,z,tx,tz,width,depth,0,undefined,area,null,[-nx,-nz]);
        if(prop){
          furniture(kind,boxFrame(x,prop.y,z,tx,tz,...prop.facing));
          ++plazaCount;
        }
      }
    }
  }

  // Source shoreLines exclude tile cuts. Probe both sides to handle outer
  // banks and islands without assuming a particular ring winding.
  const shoreKinds=[['railing',2.15,.30],['riprap',1.42,.57],['railing',2.15,.30],
    ['bollard-light',.37,.37],['railing',2.15,.30],['bench',1.4,.51],['shrub-edge',2.02,.56]];
  const shoreCells=new Map();
  const shores=(entry.water ?? []).flatMap(water=>water.surface?
    (water.shoreLines ?? []).map(line=>({water,line,length:line.slice(1)
      .reduce((sum,b,i)=>sum+Math.hypot(b[0]-line[i][0],b[1]-line[i][1]),0)})) : []);
  const shoreSpacing=Math.max(3.4,shores.reduce((sum,s)=>sum+s.length,0)/190);
  for(const {water,line} of shores){
      if(sliced)yield;
      let station=0, next=1.6;
      const spacing=shoreSpacing;
      for(let i=1;i<line.length;i++){
        if(sliced&&(i&7)===7)yield;
        const a=line[i-1], b=line[i], length=Math.hypot(b[0]-a[0],b[1]-a[1]);
        if(length<.01)continue;
        const tx=(b[0]-a[0])/length,tz=(b[1]-a[1])/length;
        for(;next<station+length;next+=spacing){
          const t=next-station,sx=a[0]+tx*t,sz=a[1]+tz*t;
          const leftWet=regionContains(water,sx-tz*.45,sz+tx*.45);
          if(leftWet===regionContains(water,sx+tz*.45,sz-tx*.45))continue;
          const nx=leftWet?tz:-tz,nz=leftWet?-tx:tx;
          const [kind,width,depth]=shoreKinds[Math.round((next-1.6)/spacing)%shoreKinds.length];
          const inset=kind==='riprap'?.57:kind==='railing'?.95:1.45;
          const x=sx+nx*inset,z=sz+nz*inset;
          if(!inside(x,z,1))continue;
          const cell=Math.floor((x-ox)/32)+','+Math.floor((z-oz)/32);
          if((shoreCells.get(cell)??0)>=6)continue;
          const floor=heightAt(x,z), level=waterHeightAt(water,sx,sz);
          if(!Number.isFinite(floor)||floor<level-.10||floor>level+6)continue;
          const area=publicAreas.find(a=>regionContains(a,x,z));
          const access=area || green.some(a=>regionContains(a,x+nx*2,z+nz*2)) ||
            nearby(x,z,55).some(r=>groundRoad(r)&&r.walkable!==false&&
              pathDistance(r,x,z)<(pedestrian.test(r.kind)?32:45));
          if(!access)continue;
          if(kind!=='riprap'&&[2,3.6].some(d=>{
            const y=heightAt(x+nx*d,z+nz*d);
            return !Number.isFinite(y)||Math.abs(y-floor)>d*.40||
              regionContains(water,x+nx*d,z+nz*d);
          }))continue;
          const facing=kind==='bench'?[-nx,-nz]:[nx,nz];
          const prop=ground(kind,null,x,z,tx,tz,width,depth,0,undefined,area,water,facing);
          if(!prop)continue;
          furniture(kind,boxFrame(x,prop.y,z,tx,tz,...facing));
          shoreCells.set(cell,(shoreCells.get(cell)??0)+1);
        }
        station+=length;
      }
  }
  if (sliced) yield;
  const microOptions = { heightAt, surfaceAt, reserved, clear, openings, existing: props };
  const bollards = computeHistoricBollardSites(entry, { ...microOptions, maxCount: 24 });
  for (const b of bollards) {
    furniture(b.kind, boxFrame(b.x, b.y, b.z, b.tx, b.tz, b.nx, b.nz));
    props.push({ ...b, ground: true });
  }
  if (sliced) yield;
  const drainageGrates = computeDrainageGrateSites(entry, { ...microOptions, existing: props, maxCount: 28 });
  for (const g of drainageGrates) {
    furniture(g.kind, boxFrame(g.x, g.y, g.z, g.tx, g.tz, g.nx, g.nz));
    props.push({ ...g, ground: true });
  }
  if (sliced) yield;
  const shelters = props.filter(p => p.kind === 'shelter');
  const busBayCurbMarks = computeBusBayCurbMarks(entry, { ...microOptions, shelters, existing: props, maxCount: 32 });
  for (const m of busBayCurbMarks) {
    const box = boxFrame(m.x, m.y, m.z, m.tx, m.tz, m.nx, m.nz);
    box(0, m.height / 2, 0, m.length, m.height, m.width, m.color);
    props.push({ ...m, ground: true });
  }

  accents.push(...batches);
  return { props, signals, details: { bollards, drainageGrates, busBayCurbMarks } };
}

export function addEyeLevelStreetscape(entry, options) {
  return addEyeLevelStreetscapeSteps(entry, options, { sliced: false }).next().value;
}
