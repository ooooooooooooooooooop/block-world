import {sourceFacadeWalls} from './facade-wall-plan.mjs';
import {regionContains} from './surface-openings.mjs';

const arterial = /^(primary|secondary|tertiary)$/;
const mainStreet = /五一大道|黄兴中路|湘江中路/;
const oldStreet = /^(太平街|坡子街|潮宗街|都正街)$/;
const groundRoad = road => !road.bridge && !road.tunnel && !road.areaSpine &&
  !['elevated', 'tunnel', 'underground'].includes(road.elevationMode);
export const isHistoricAlley = road => road.width <= 9 && oldStreet.test(road.name??'');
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
  return Math.hypot(x - a.x - t * tx, z - a.z - t * tz);
}

const palettes = {
  timber: 0x855e41, iron: 0x354446, stone: 0x96958b, tile: 0x47756c,
  leaf: 0x577747, tip: 0x789350, teal: 0x25796f, glass: 0x72999a,
};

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
    for (const u of [-1.10,1.10]) box(u,1.16,-.37,.095,2.32,.095,iron);
    box(0,1.46,-.38,2.17,1.34,.055,glass);
    box(0,2.34,0,2.52,.10,1.10,teal);
    box(0,2.24,.51,2.52,.14,.06,iron);
    furniture('bench',box);
    box(-1.11,1.91,.05,.17,.39,.42,teal);
    box(-1.11,1.94,.28,.12,.06,.012,0xe4e2c8);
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
    for (const u of [-.93,.93]) box(u,.53,0,.24,1.06,.26,stone);
    for (const y of [.25,.91]) box(0,y,0,1.9,.07,.065,iron);
    for (const u of [-.64,-.42,-.21,0,.21,.42,.64]) box(u,.59,0,.045,.69,.045,iron);
  } else {
    box(0,.07,0,.35,.14,.35,stone);
    box(0,.33,0,.26,.48,.26,kind === 'bollard' ? iron : stone);
    box(0,.56,0,.28,.13,.28,kind === 'bollard-light' ? 0xffc076 : stone,
      kind === 'bollard-light' ? .55 : 0);
    box(0,.65,0,.31,.07,.31,stone);
  }
}

export function addEyeLevelStreetscape(entry, {accents, heightAt, surfaceAt, reserved, clear, openings}) {
  const props = [], signals = [];
  if (!heightAt || !entry.terrain || !accents.length) return {props, signals};
  const roads = (entry.roads ?? []).filter(r => r.points.length >= 2);
  const historic = roads.filter(r => groundRoad(r) && r.kind === 'pedestrian' && oldStreet.test(r.name));
  const major = roads.filter(r => groundRoad(r) && arterial.test(r.kind) && mainStreet.test(r.name));
  const promenade = (entry.publicAreas ?? []).find(a => a.sourceKey === 'way/1555181677');
  if (!historic.length && !major.length && !promenade) return {props, signals};
  const byRoad = new Map();
  const partsOf = road => {
    if (!byRoad.has(road)) byRoad.set(road, segments(road));
    return byRoad.get(road);
  };
  const pathDistance = (road, x, z) => Math.min(...partsOf(road).map(s => project(s, x, z)));
  const nearby = (x,z,r) => entry.roadIndex?.query(x-r,z-r,x+r,z+r) ?? roads;
  const footprint = (x,z,r) => ({minX:x-r,maxX:x+r,minZ:z-r,maxZ:z+r});
  const ox = entry.originX, oz = entry.originZ, size = entry.terrain.size;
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

  function ground(kind, road, x, z, tx, tz, width, depth, margin, support, publicEdge) {
    const nx = -tz, nz = tx, height = kind === 'signal' ? 5.2 : kind === 'shelter' ? 2.5 : 1.2;
    const floor = groundAt(x,z,support);
    const count = Math.max(1, Math.ceil(width/.25));
    const radius = Math.hypot(width/count/2,depth/2) + .06;
    const points = Array.from({length:count}, (_,i) => {
      const u = width*((i+.5)/count-.5);
      return [x+tx*u,z+tz*u];
    });
    // Each padded disc covers its entire rectangle slice, including corners.
    const valid = Number.isFinite(floor) && points.every(([px,pz]) => {
      const y = groundAt(px,pz,floor);
      const area = footprint(px,pz,radius);
      return inside(px,pz,radius) && Number.isFinite(y) && Math.abs(y-floor)<.17 &&
        [-depth/2,depth/2].every(v=>{
          const cornerY=groundAt(px+nx*v,pz+nz*v,floor);
          return Number.isFinite(cornerY) && Math.abs(cornerY-floor)<.17;
        }) &&
        !reserved?.(px,pz,y,radius,height,publicEdge?'promenade':kind==='signal'?'signal':'verge') &&
        !openings?.overlaps(area) &&
        clear(px,pz,radius,road,publicEdge) &&
        nearby(px,pz,radius+1).every(other => other === road ||
          pathDistance(other,px,pz) > radius+.60+Math.max(other.width/2,
            ...(other.crossSection?.bands ?? []).flatMap(b => [Math.abs(b.min),Math.abs(b.max)]))) &&
        (!road || pathDistance(road,px,pz) >= margin + radius) &&
        (!publicEdge || [[-radius,0],[radius,0],[0,-radius],[0,radius]].every(([dx,dz])=>
          regionContains(publicEdge,px+dx,pz+dz))) &&
        !props.some(p => p.ground && Math.hypot(p.x-px,p.z-pz)<radius+Math.hypot(p.width,p.depth)/2+.18);
    });
    if (!valid) return null;
    const record = {kind,road:road?roadKey(road):publicEdge.sourceKey,x,y:floor,z,tx,tz,width,depth,ground:true,margin,estimated:true};
    props.push(record);
    return record;
  }

  const heritageBuildings = (entry.heritageSites ?? [])
    .filter(site=>site.owner===entry.key && site.id==='taiping-historic-street')
    .flatMap(site=>site.floors.flatMap(f=>f.regions.map(r=>({id:f.id,polygon:r.polygon,height:6,baseY:f.y}))));
  for (const building of historic.length ? [...heritageBuildings,...entry.buildings ?? []] : []) {
    if (building.height < 4.3 || building.polygon.length < 3) continue;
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
  for (const road of roads.filter(groundRoad)) {
    road.nativeNodeIds?.forEach((id,i) => {
      if (!id || !road.points[i]) return;
      if (!junctions.has(id)) junctions.set(id,new Map());
      junctions.get(id).set(roadKey(road),road);
    });
  }
  const seenJunctions = [];
  for (const road of major) {
    road.nativeNodeIds?.forEach((id,i) => {
      const junction = junctions.get(id), p=road.points[i];
      if (!junction || ![...junction.values()].some(other=>other.name &&
        other.name!==road.name && arterial.test(other.kind) && !other.name.endsWith('辅路')) ||
        seenJunctions.some(q=>Math.hypot(p.x-q.x,p.z-q.z)<24)) return;
      for (const s of partsOf(road).filter(s=>project(s,p.x,p.z)<26)) {
        for (const band of road.crossSection.bands.filter(b=>b.role==='sidewalk')) {
          if (band.max-band.min<1.8) continue;
          const side=band.side==='right'?1:-1, edge=side>0?band.min:band.max;
          const outer=side>0?band.max:band.min;
          for (const [offset,t] of [edge+side*.32,outer-side*.28,outer+side*.35]
            .flatMap(offset=>[.2,.5,.8].map(f=>[offset,s.length*f]))) {
            if (band.guideStrip && offset+.3>=band.guideStrip.min && offset-.3<=band.guideStrip.max) continue;
            const nx=-s.tz*side,nz=s.tx*side;
            const x=s.a.x+s.tx*t-s.tz*offset,z=s.a.z+s.tz*t+s.tx*offset;
            const setback=Math.hypot(x-p.x,z-p.z);
            if (setback<9 || setback>24) continue;
            const prop=ground('signal',road,x,z,s.tx,s.tz,.34,.34,road.width/2,p.y+band.y);
            if (!prop) continue;
            const axis=intersectionSignalAxis(s.tx,s.tz);
            const box=boxFrame(x,prop.y,z,s.tx,s.tz,nx,nz);
            box(0,.08,0,.34,.16,.34,palettes.iron);
            box(0,2.66,0,.14,5.32,.14,0x656e6b);
            box(0,5.29,-1.34,.105,.13,2.76,0x656e6b);
            box(0,4.98,-2.63,.29,.70,.32,0x262e2e);
            for(const [j,color] of [0xda2923,0xf6b029,0x49d682].entries()){
              const y=5.21-j*.22;
              box(0,y,-2.63,.33,.08,.36,0x242b2b);
              for (const face of [-1,1]) box(face*.151,y-.055,-2.63,.026,.125,.14,color,0,1+j+(axis==='z'?3:0));
            }
            const approaches=[...junction.values()].map(approach=>({
              sourceKey:roadKey(approach),
              setback:Math.max(...[...junction.values()].filter(other=>other!==approach).map(other=>other.width/2),3)+2,
            }));
            signals.push({...prop,axis,junctionId:id,junction:{x:p.x,y:p.y,z:p.z,approaches}});
            seenJunctions.push(p);
            return;
          }
        }
      }
    });
  }

  for (const road of major) {
    const bands=road.crossSection.bands.filter(b=>b.role==='sidewalk');
    const kinds=[['shelter',2.56,1.14],['planter',1.48,.57],['bins',.94,.51],['bike-rack',2.02,1.53],['bollard',.37,.37]];
    for (const s of partsOf(road)) {
      for (let t=3;t<s.length-2;t+=12) {
        const px=s.a.x+s.tx*t,pz=s.a.z+s.tz*t;
        if (seenJunctions.some(q=>Math.hypot(q.x-px,q.z-pz)<15)) continue;
        for (const band of bands) {
          const side=band.side==='right'?1:-1;
          const edge=side>0?band.max:band.min, nx=-s.tz*side,nz=s.tx*side;
          const n=Math.floor((s.station+t)/12);
          for (let j=0;j<kinds.length;j++) {
            const [kind,width,depth]=kinds[(n+j)%kinds.length];
            if (kind==='shelter' && (n%4!==0 || props.some(p=>p.kind===kind && Math.hypot(px-p.x,pz-p.z)<95))) continue;
            const offset=edge+side*(depth/2+.18);
            if (band.guideStrip && offset+depth/2+.10>=band.guideStrip.min &&
              offset-depth/2-.10<=band.guideStrip.max) continue;
            const x=px-s.tz*offset,z=pz+s.tx*offset;
            const prop=ground(kind,road,x,z,s.tx,s.tz,width,depth,Math.abs(edge),
              s.a.y+(s.b.y-s.a.y)*t/s.length+band.y);
            if (!prop) continue;
            furniture(kind,boxFrame(x,prop.y,z,s.tx,s.tz,-nx,-nz));
            break;
          }
        }
      }
    }
  }
  if (promenade) {
    const kinds=[['railing',2.15,.30],['bollard-light',.37,.37],['bench',1.4,.51],['shrub-edge',1.9,.56]];
    let station=0;
    for(const {a,tx,tz,nx,nz,length} of sourceFacadeWalls([promenade.polygon])){
      if(nx>-.55 || length<2.5)continue;
      for(let t=1.25;t<length-1.2;t+=2.7){
        const [kind,width,depth]=kinds[station++%kinds.length];
        const inset=depth/2+.24, x=a[0]+tx*t-nx*inset,z=a[1]+tz*t-nz*inset;
        // Only furnish the bank edge if a continuous strip remains inland.
        if(![-width/2,0,width/2].every(u=>[.85,1.85,2.85].every(v=>
          regionContains(promenade,x+tx*u-nx*v,z+tz*u-nz*v))))continue;
        const prop=ground(kind,null,x,z,tx,tz,width,depth,0,undefined,promenade);
        if(prop)furniture(kind,boxFrame(x,prop.y,z,tx,tz,nx,nz));
      }
    }
  }
  accents.push(...batches);
  return {props, signals};
}
