// Read-only sweep of the generated chunks, with the shipped actor and road bands.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import * as THREE from 'three';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {conformGroundGeometry} from '../src/city-surfaces.mjs';
import {roadBandGeometry, roadJointPatches} from '../src/road-sections.mjs';
import {createPlanarIndex, furnitureBounds} from '../src/planar-index.mjs';
import {createWalkSurfaceIndex, walkFootprintFits, walkSurface} from '../src/walk-spaces.mjs';
import {sampleTerrain, segmentHitsFurniture} from '../src/world.mjs';
import {greenwayUnderpassFixture, groundRampConformance, sweepUrbanUnderpasses} from '../tests/helpers/greenway-underpass.mjs';

const [live, stage, requestFile] = process.argv.slice(2);
const read = path => JSON.parse(readFileSync(path));
const chunk = (root, tile) => read(resolve(root, 'chunks', tile+'.json'));
const {constraints} = read(resolve(live, 'bridge-elevations.json'));
const cleanup = [];
const t = {after: fn => cleanup.push(fn)};
const chunkSize = 1024;
const tileAt = (x,z) => `${Math.floor(x/chunkSize)}_${Math.floor(z/chunkSize)}`;
const traversable = band => ['walkway', 'sidewalk', 'carriageway'].includes(band.role);

function groundSupport(entry, material) {
  const {originX:x,originZ:z} = entry;
  const ring = points => points.map(([px,pz])=>new THREE.Vector2(px-x,z-pz));
  const areas = entry.dryGround ?? [{
    polygon:[[x,z],[x+chunkSize,z],[x+chunkSize,z+chunkSize],[x,z+chunkSize]],
  }];
  return areas.map((area,i) => {
    const shape = new THREE.Shape(ring(area.polygon));
    shape.holes = (area.holes??[]).map(hole=>new THREE.Path(ring(hole)));
    const geometry = new THREE.ShapeGeometry(shape).rotateX(-Math.PI/2);
    const mesh = new THREE.Mesh(conformGroundGeometry(geometry,entry,sampleTerrain,0),material);
    walkSurface(mesh,{id:entry.key+'/ground/'+i,footprintOnly:true});
    return mesh;
  });
}

function targets(root, request) {
  const grouped = new Map();
  for (const i of request.targetIndices) {
    const row = constraints[i], key = tileAt(row.x, row.z)+'/'+row.upper;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return [...grouped].flatMap(([key, rows]) => {
    const [tile, upper] = key.split('/');
    return sweepUrbanUnderpasses(t, chunk(root, tile), [Number(upper)],
      [...new Set(rows.map(r => r.lower))], rows).map(row => ({tile, upper: Number(upper), ...row}));
  });
}

function localChecks(root, request, reference) {
  const ways = new Set(request.ways.map(String));
  const material = new THREE.MeshBasicMaterial();
  t.after(() => material.dispose());
  const entries = request.chunks.map(tile => {
    const raw = chunk(root, tile);
    // All road bands in the affected tiles participate in seam/support and
    // occupancy queries, including unchanged approaches and other decks.
    const entry = greenwayUnderpassFixture(t, raw, new Set(raw.roads.map(r => r.id)));
    entry.key = tile;
    const support = new THREE.Group();
    support.position.copy(entry.group.position);
    support.add(...groundSupport(entry,material));
    for (const road of entry.roads) for (const band of road.crossSection.bands.filter(traversable)) {
      const strip = roadBandGeometry(road, band, entry);
      const mesh = new THREE.Mesh(road.groundConforming
        ? conformGroundGeometry(strip,entry,sampleTerrain,band.y) : strip, material);
      walkSurface(mesh, {id: road.id});
      support.add(mesh);
    }
    for (const patch of roadJointPatches(entry.roads, entry, sampleTerrain)) {
      const mesh = new THREE.Mesh(patch.geometry, material);
      walkSurface(mesh, {id: patch.roads.join('/')});
      support.add(mesh);
    }
    const walkSurfaceIndex = createWalkSurfaceIndex(support);
    t.after(() => {walkSurfaceIndex.dispose(); support.traverse(mesh => mesh.geometry?.dispose());});
    entry.support = {walkSurfaceIndex};
    return entry;
  });
  const routes = new Map(), solids = entries.flatMap(entry => entry.furniture);
  for (const id of new Set(entries.flatMap(entry => entry.roads.map(r => r.id)))) {
    const items = solids.filter(solid => solid.spaceId !== id && (ways.has(id) || ways.has(solid.spaceId)));
    routes.set(id, {furniture: items, furnitureIndex: createPlanarIndex(items, furnitureBounds)});
  }
  const blocked = new Set(), gaps = new Set(), steps = new Set(), seam = new Set(), landings = new Set();
  const native = new Map(), slices = new Map();
  const support = entries.map(entry => entry.support);
  for (const entry of entries) for (const road of entry.roads) {
    const changed = ways.has(road.id);
    const band = road.crossSection.bands.find(b => ['walkway','carriageway'].includes(b.role));
    if (!band) continue;
    const point = (i, offset=0) => {
      const p = road.points[i], f = road.frames[i], x = p.x+offset*f[0], z = p.z+offset*f[1];
      return {x,z,y:(road.groundConforming ? sampleTerrain(entry,x,z) : p.y)+band.y};
    };
    for (const [i, node] of road.nativeNodeIds.entries()) {
      if (node == null) continue;
      const p = point(i);
      if (tileAt(p.x,p.z) !== entry.key) continue;
      if (!native.has(node)) native.set(node, []);
      native.get(node).push({road, i, y:p.y-band.y, ground:sampleTerrain(entry,p.x,p.z)});
    }
    if (changed) for (const [i, station] of road.stations.entries()) {
      const key = road.id+'/'+station, p = road.points[i];
      const signature = JSON.stringify([p.x,p.y,p.z,road.frames[i]]);
      const previous = slices.get(key);
      if (previous && previous.tile !== entry.key && previous.signature !== signature) seam.add(key);
      if (!previous) slices.set(key,{tile:entry.key,signature});
    }
    const obstacle = routes.get(road.id);
    if (!changed && !obstacle.furniture.length) continue;
    for (let i=1; i<road.points.length; i++) {
      const a = point(i-1), b = point(i);
      const length = Math.hypot(b.x-a.x,b.z-a.z);
      if (length < 1e-6) continue;
      // Use the same station grid even when the solver adds ribbon knots.
      const interp = (start,end,f) => start+(end-start)*f;
      const station0 = road.stations[i-1], station1 = road.stations[i];
      for (let s=Math.ceil(station0*2); s/2<station1; s++) {
          const at = (s/2-station0)/(station1-station0);
          const x = interp(a.x,b.x,at), z = interp(a.z,b.z,at);
          if (tileAt(x,z) !== entry.key) continue;
          const key = road.id+'/'+s;
          const y = road.groundConforming ? sampleTerrain(entry,x,z)+band.y : interp(a.y,b.y,at);
          if (changed && !walkFootprintFits(support,x,z,y,ACTOR_BODY.radius+ACTOR_BODY.gap/2,
              {maxStep:.12})) gaps.add(key);
          if (!obstacle.furniture.length) continue;
          for (const direction of [-1,1]) {
            const f = Math.min(1,Math.max(0,at+direction*.25/length));
            const to = {x:interp(a.x,b.x,f),z:interp(a.z,b.z,f),y:interp(a.y,b.y,f)};
            if (road.groundConforming) to.y = sampleTerrain(entry,to.x,to.z)+band.y;
            if (segmentHitsFurniture(obstacle,{x,y,z},to,null,ACTOR_BODY)) blocked.add(key+'/'+direction);
          }
      }
    }
  }
  for (const [node, records] of native) {
    if (!records.some(r => ways.has(r.road.id))) continue;
    for (const [i, a] of records.entries()) for (const b of records.slice(i+1)) {
      if (a.road.id === b.road.id) continue;
      if (a.road.layer !== b.road.layer &&
          ![a,b].some(r => r.i===0 && r.road.stations[0]===0 ||
            r.i===r.road.points.length-1 && r.road.stations[r.i]===r.road.sourceLength)) continue;
      if (Math.abs(a.y-b.y)>.015) steps.add(String(node));
      if (ways.has(a.road.id) !== ways.has(b.road.id)) {
        const outside = ways.has(a.road.id) ? b : a;
        const inside = outside === a ? b : a;
        if (Math.abs(inside.y-(outside.road.groundConforming ? outside.ground : outside.y))>.015) landings.add(String(node));
      }
    }
  }
  const illegalGrades = new Set();
  const priorChunks = reference && new Map(entries.map(e => [e.key,chunk(reference,e.key)]));
  if (priorChunks) for (const entry of entries) for (const road of entry.roads.filter(r => ways.has(r.id))) {
    if (road.groundConforming) continue;
    const old = priorChunks.get(entry.key).roads.find(r => r.id===road.id);
    for (let i=1; i<road.stations.length; i++) {
      const s = road.stations[i-1], end = road.stations[i];
      const breaks = [s,...old.stations.filter(v=>s<v&&v<end),end];
      function oldHeight(at) {
        const j = old.stations.findIndex(station => station >= at);
        if (j <= 0 || at === old.stations[j]) return old.points[j < 0 ? old.points.length-1 : j][1];
        const f = (at-old.stations[j-1])/(old.stations[j]-old.stations[j-1]);
        const [x,y,z] = old.points[j-1].map((v,k)=>v+(old.points[j][k]-v)*f);
        return old.elevationMode==='ground' ? sampleTerrain(entry,x,z) : y;
      }
      const rise = road.points[i].y-road.points[i-1].y;
      for (let j=1;j<breaks.length;j++) {
        const a=breaks[j-1], b=breaks[j], span=b-a;
        const prior=oldHeight(b)-oldHeight(a), fitted=rise*span/(end-s);
        if (span>0 && (Math.abs(fitted-prior)>.12*span+.021 ||
            Math.abs(fitted)>Math.max(.12*span,Math.abs(prior))+.021)) illegalGrades.add(road.id+'/'+s);
      }
    }
  }
  return {blocked,gaps,steps,seam,landings,illegalGrades};
}

const between = (after,before) => [...after].filter(x => !before.has(x));
try {
  const results = read(requestFile).map(request => {
    const baseline = targets(live,request), staged = targets(stage,request);
    if (!baseline.length || baseline.some(row=>row.total===0)) throw new Error('Missing target sweep');
    const before = localChecks(live,request), after = localChecks(stage,request,live);
    const component = read(resolve(stage,'bridge-elevations.json')).coupledComponents
      ?.find(record=>record.id===request.id);
    const spans = component?.groundRampSpans ?? {};
    const changedWays = new Set(component?.changedWays?.map(String));
    const tiles = new Map(request.chunks.map(tile=>[tile,chunk(stage,tile)]));
    const terrainConformance = Object.fromEntries([...tiles].map(([tile,raw])=>[
      tile,groundRampConformance(raw,spans,key=>tiles.get(key)??chunk(stage,key)),
    ]));
    const untrackedGroundWays = [...new Set([...tiles.values()].flatMap(raw=>raw.roads
      .filter(road=>changedWays.has(road.id) && !road.bridge && !road.tunnel && !spans[road.id])
      .map(road=>road.id)))];
    const sum = (rows, field) => rows.reduce((total,r)=>total+r[field],0);
    const out = {id:request.id, body:ACTOR_BODY, baseline, staged, terrainConformance, untrackedGroundWays,
      baselineBlocks:sum(baseline,'blocked'), stagedBlocks:sum(staged,'blocked'),
      baselineSupportGaps:[...before.gaps],
      newActorBlocks:between(after.blocked,before.blocked),
      supportGaps:[...after.gaps], newSupportGaps:between(after.gaps,before.gaps),
      nodeSteps:[...after.steps], seamMisalignments:[...after.seam],
      landingSteps:[...after.landings], illegalGrades:[...after.illegalGrades]};
    out.passed = out.baselineBlocks === request.baselineBlocks && out.stagedBlocks===0 &&
      sum(baseline,'total')===sum(staged,'total') &&
      Object.values(terrainConformance).every(r=>r.floating===0 && r.buried===0 && r.segmentModes===0) &&
      ['newActorBlocks','supportGaps','nodeSteps','seamMisalignments','landingSteps','illegalGrades','untrackedGroundWays']
        .every(key=>out[key].length===0);
    return out;
  });
  console.log(JSON.stringify(results,null,2));
} finally {
  cleanup.reverse().forEach(fn => fn());
}
