import {createHash} from 'node:crypto';
import {ARCH_BRIDGES} from '../../src/arch-bridge-data.mjs';
import {createArchBridgeParts} from '../../src/arch-bridges.mjs';
import {prepareRoadSection,roadBridgeSection,roadBandGeometry,closeRoadDeckGeometry} from '../../src/road-sections.mjs';
import {compoundRoadProfile} from '../../src/scenic-compounds.mjs';
import {sampleTerrain} from '../../src/world.mjs';
import {inPolygon} from '../../src/wuyi-site.mjs';
import {riverBoatPose} from '../../src/river-boat-routes.mjs';
import {RIVER_BOAT_MODELS,RIVER_BOAT_MAX_MOTION} from '../../src/river-boats.mjs';

const radius=9, bankClearance=12, pierClearance=5, passingClearance=2;
const bridgeKeys=['-5_0','-4_0'];
const requiredSpans={east:[12,13],west:[2,3]};
const eps=1e-7;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const wrap=(s,length)=>((s%length)+length)%length;
const bbox=points=>points.reduce(([x0,z0,x1,z1],[x,z])=>
  [Math.min(x0,x),Math.min(z0,z),Math.max(x1,x),Math.max(z1,z)],[Infinity,Infinity,-Infinity,-Infinity]);
const overlaps=([x0,z0,x1,z1],[u0,v0,u1,v1],d)=>x0<=u1+d&&u0<=x1+d&&z0<=v1+d&&v0<=z1+d;
const edges=ring=>ring.map((p,i)=>[p,ring[(i+1)%ring.length]])
  .filter(([a,b])=>a[0]!==b[0]||a[1]!==b[1]);
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);

function pointSegment(p,a,b) {
  const dx=b[0]-a[0],dz=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dz)/(dx*dx+dz*dz||1)));
  return Math.hypot(p[0]-a[0]-dx*t,p[1]-a[1]-dz*t);
}

function segmentDistance(a,b,c,d) {
  if(overlaps(bbox([a,b]),bbox([c,d]),0)&&cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0)return 0;
  return Math.min(pointSegment(a,c,d),pointSegment(b,c,d),pointSegment(c,a,b),pointSegment(d,a,b));
}

function polygonDistance(a,b,ring) {
  if(inPolygon(a[0],a[1],ring)||inPolygon(b[0],b[1],ring))return 0;
  return Math.min(...edges(ring).map(([c,d])=>segmentDistance(a,b,c,d)));
}

function banks(tiles,size) {
  const result=[], seams=new Map();
  for(const {key,originX,originZ,water} of tiles)for(const area of water){
    for(const ring of [area.polygon,...area.holes??[]])for(const [a,b] of edges(ring)){
      const axis=[0,1].find(i=>a[i]===b[i]&&a[i]%size===0);
      if(axis===undefined){result.push([a,b]);continue;}
      const other=1-axis, start=Math.min(a[other],b[other]), end=Math.max(a[other],b[other]);
      const line=`${axis}:${a[axis]}`, spans=seams.get(line)??[];
      spans.push({axis,fixed:a[axis],start,end,key,side:[originX,originZ][axis]===a[axis]?1:-1});
      seams.set(line,spans);
    }
  }
  for(const spans of seams.values()){
    const cuts=[...new Set(spans.flatMap(({start,end})=>[start,end]))].sort((a,b)=>a-b);
    for(let i=1;i<cuts.length;i++){
      const a=cuts[i-1],b=cuts[i],cover=spans.filter(s=>s.start<=a&&s.end>=b);
      if(!cover.length||cover.some(s=>cover.some(t=>s.side!==t.side&&s.key!==t.key)))continue;
      const {axis,fixed}=cover[0];
      result.push(axis===0?[[fixed,a],[fixed,b]]:[[a,fixed],[b,fixed]]);
    }
  }
  return result.map(points=>({points,bounds:bbox(points)}));
}

function reconstruct(tiles) {
  const piers=[], triangles=[], hash=createHash('sha256');
  let archTriangles=0;
  for(const tile of tiles){
    const {originX,originZ}=tile;
    function consume(geometry,id,pier=false,arch=false){
      const p=geometry.attributes.position;
      if(arch){
        archTriangles+=p.count/3;
        hash.update(Buffer.from(p.array.buffer,p.array.byteOffset,p.array.byteLength));
      }
      const index=geometry.index;
      const order=i=>index?index.getX(i):i;
      for(let i=0;i<(index?.count??p.count);i+=3){
        const indices=[order(i),order(i+1),order(i+2)];
        const points=indices.map(j=>[p.getX(j)+originX,p.getZ(j)+originZ]);
        triangles.push({id,points,bounds:bbox(points),bottom:Math.min(...indices.map(j=>p.getY(j)))});
      }
      if(pier){
        geometry.computeBoundingBox();
        const {min,max}=geometry.boundingBox,x0=min.x+originX,z0=min.z+originZ,x1=max.x+originX,z1=max.z+originZ;
        piers.push({id,bounds:[x0,z0,x1,z1],points:[[x0,z0],[x1,z0],[x1,z1],[x0,z1]],center:[(x0+x1)/2,(z0+z1)/2]});
      }
      geometry.dispose();
    }
    for(const raw of tile.roads){
      const road=prepareRoadSection({...compoundRoadProfile(raw),points:raw.points.map(([x,y,z])=>({x,y,z}))},tile);
      for(const spec of ARCH_BRIDGES){
        if(spec.hostRoad!==String(road.id))continue;
        for(const part of createArchBridgeParts(road,tile,spec,{groundAt:(x,z)=>sampleTerrain(tile,x,z)}).parts)
          consume(part.geometry,part.id,['pier-cap','bridge-pier'].includes(part.kind),true);
      }
      for(const band of road.crossSection.bands){
        const section=roadBridgeSection(road,band);
        if(section)consume(closeRoadDeckGeometry(roadBandGeometry(road,band,tile),tile,section.depth),road.id);
      }
    }
  }
  return {piers,triangles,archTriangles,archDigest:hash.digest('hex')};
}

function passingDistance(route) {
  let minimum=Infinity;
  for(let i=1;i<=Math.floor(route.boats/2);i++){
    const shift=i*route.length/route.boats;
    // Relative position is affine between every pair of path breakpoints.
    const cuts=[...route.arc.map(p=>p[2]),...route.arc.map(p=>wrap(p[2]-shift,route.length))].sort((a,b)=>a-b);
    function relative(s){
      const a=riverBoatPose(route,s),b=riverBoatPose(route,s+shift);
      return [a.x-b.x,a.z-b.z];
    }
    let a=relative(0);
    for(const cut of cuts){
      const b=relative(cut);
      minimum=Math.min(minimum,pointSegment([0,0],a,b));
      a=b;
    }
  }
  return minimum-2*radius;
}

function checkEnvelope(plan,fail) {
  const {limits}=plan,[heave,roll]=RIVER_BOAT_MAX_MOTION;
  if(limits?.radius!==radius||!(limits.height>0&&limits.height<=6)||limits.heave!==heave||limits.roll!==roll){
    fail('envelope','Invalid certified radius, height or rain motion');
    return;
  }
  for(const model of RIVER_BOAT_MODELS){
    if(model.length>16)fail('envelope','More than 16 parts');
    for(const [,x,y,z,w,h,l] of model){
      const dx=Math.abs(x)+w/2,dy=Math.abs(y)+h/2,dz=Math.abs(z)+l/2;
      // A bound over every part corner, every roll phase and every heading.
      if(Math.hypot(dx+dy*Math.sin(roll),dz)>radius||y+h/2+dx*Math.sin(roll)>limits.height)
        fail('envelope','Maximum rain posture exceeds certified dimensions');
    }
  }
}

function validRoute(route) {
  return route?.estimated===true&&Number.isFinite(route.speed)&&route.speed>0&&route.boats===6&&
    Array.isArray(route.arc)&&route.arc.length>=4&&route.arc.every((p,i)=>{
      if(!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite))return false;
      if(!i)return p[2]===0;
      const q=route.arc[i-1],d=Math.hypot(p[0]-q[0],p[1]-q[1]);
      return d>eps&&d<=5&&Math.abs(p[2]-q[2]-d)<eps;
    })&&route.arc.at(-1)[2]===route.length&&route.arc.at(-1).slice(0,2).every((n,i)=>n===route.arc[0][i]);
}

export async function auditRiverBoatRoutes({manifest,readChunk,routePlan}) {
  const routes=[],failures=[],inputDigests={};
  const fail=(code,detail,route)=>failures.push({code,detail,...(route?{route}:{})});
  const result=()=>({ok:failures.length===0,routes,failures,inputDigests});
  const size=manifest.chunkSize;
  if(size!==1024||routePlan?.chunkSize!==size||routePlan?.estimated!==true||routePlan.waterSource!=='relation/8727387'||
    routePlan.routes?.length!==2||!Object.keys(requiredSpans).every(id=>routePlan.routes.some(r=>r.id===id))){
    fail('plan','Invalid route, water source or manifest binding');
    return result();
  }
  checkEnvelope(routePlan,fail);
  if(failures.length)return result();
  if(!routePlan.routes.every(validRoute)){fail('arc','Invalid closed arc-length polyline');return result();}
  const needed=new Set(bridgeKeys);
  for(const route of routePlan.routes)for(const [x,z] of route.arc){
    // Include the full capsule and a one-segment margin around chunk cuts.
    const pad=radius+bankClearance+5;
    for(let ix=Math.floor((x-pad)/size);ix<=Math.floor((x+pad)/size);ix++)
      for(let iz=Math.floor((z-pad)/size);iz<=Math.floor((z+pad)/size);iz++)needed.add(`${ix}_${iz}`);
  }
  const tiles=[];
  for(const key of [...needed].sort()){
    try{
      const path=manifest.chunks[key];
      if(!path)throw new Error('missing from manifest');
      const raw=await readChunk(path,key);
      const [ix,iz]=key.split('_').map(Number);
      if(raw.ix!==ix||raw.iz!==iz||raw.terrain?.size!==size)throw new Error('invalid chunk binding');
      tiles.push({...raw,key,originX:ix*size,originZ:iz*size,water:raw.water.filter(w=>w.sourceKey===routePlan.waterSource),
        roads:raw.roads.filter(r=>r.bridge&&!r.replacementId)});
    }catch(error){fail('chunk',`${key}: ${error.message}`);}
  }
  inputDigests.water=digest(tiles.map(t=>[t.key,manifest.chunks[t.key],t.water]));
  inputDigests.bridge=digest(tiles.map(t=>[t.key,t.roads,bridgeKeys.includes(t.key)?t.terrain:null]));
  let bridge;
  try{bridge=reconstruct(tiles);}catch(error){fail('bridge',error.message);return result();}
  inputDigests.archTriangles=bridge.archDigest;
  if(bridge.piers.length!==66||bridge.archTriangles!==172100||
    new Set(bridge.piers.map(p=>p.id)).size!==66)fail('pier-inventory','Expected 66 unique bents components and 172100 arch triangles');
  const shoreline=banks(tiles,size),water=tiles.flatMap(t=>t.water);
  const waterTop=Math.max(...water.flatMap(({surface})=>surface?.mode==='level'?[surface.level]:
    surface?.mode==='flow-profile'?surface.points.map(p=>p[1]):[NaN]));
  if(!Number.isFinite(waterTop))fail('water-height','Missing or invalid water surface');
  const segmentsByRoute=[],facesByZ=new Map(),binSize=32;
  for(const face of bridge.triangles){
    for(let bin=Math.floor((face.bounds[1]-radius)/binSize);bin<=Math.floor((face.bounds[3]+radius)/binSize);bin++){
      if(!facesByZ.has(bin))facesByZ.set(bin,[]);
      facesByZ.get(bin).push(face);
    }
  }
  for(const route of routePlan.routes){
    const log=(code,detail)=>{if(!failures.some(f=>f.code===code&&f.route===route.id))fail(code,detail,route.id);};
    const segments=route.arc.slice(1).map((b,i)=>({a:route.arc[i],b,bounds:bbox([route.arc[i],b])}));
    segmentsByRoute.push(segments);
    const [first,last]=requiredSpans[route.id].map(i=>bridge.piers.find(p=>p.id===ARCH_BRIDGES[0].id+':pier-'+i+':cap')?.center);
    const crossings=[];
    let minBank=Infinity,minPier=Infinity,minClearance=Infinity;
    for(const {a,b,bounds} of segments){
      if(!water.some(w=>inPolygon(a[0],a[1],w.polygon)&&!(w.holes??[]).some(h=>inPolygon(a[0],a[1],h))))
        log('water',`Dry centerline at ${a.slice(0,2)}`);
      for(const edge of shoreline)if(overlaps(bounds,edge.bounds,minBank)){
        const d=segmentDistance(a,b,...edge.points);
        minBank=Math.min(minBank,d);
        if(d<radius+bankClearance)log('bank',`Swept capsule near bank at ${a.slice(0,2)} (${d.toFixed(3)} m to centerline)`);
      }
      for(const pier of bridge.piers)if(overlaps(bounds,pier.bounds,minPier)){
        const d=polygonDistance(a,b,pier.points);
        minPier=Math.min(minPier,d);
        if(d<radius+pierClearance)log('pier',pier.id);
      }
      if(first&&last){
        const u=cross(first,last,a),v=cross(first,last,b);
        if((u<=0&&v>0)||(v<=0&&u>0)){
          const t=u/(u-v),x=a[0]+(b[0]-a[0])*t,z=a[1]+(b[1]-a[1])*t;
          const projection=((x-first[0])*(last[0]-first[0])+(z-first[1])*(last[1]-first[1]))/
            ((last[0]-first[0])**2+(last[1]-first[1])**2);
          crossings.push({x,z,projection});
        }
      }
      for(let bin=Math.floor(bounds[1]/binSize);bin<=Math.floor(bounds[3]/binSize);bin++){
        for(const face of facesByZ.get(bin)??[])if(overlaps(bounds,face.bounds,radius)&&polygonDistance(a,b,face.points)<=radius){
          const clearance=face.bottom-waterTop-routePlan.limits.height-routePlan.limits.heave;
          minClearance=Math.min(minClearance,clearance);
          if(clearance<2)log('clearance',`${face.id}: ${clearance.toFixed(3)} m`);
        }
      }
    }
    if(JSON.stringify(route.piers)!==JSON.stringify(requiredSpans[route.id])||
      crossings.length!==2||crossings.some(c=>c.projection<=0||c.projection>=1)||!Number.isFinite(minClearance))
      log('span','Expected two passes through the designated main span with reconstructed underside coverage');
    const separation=passingDistance(route);
    if(separation+eps<passingClearance)log('passing',`Same-loop clearance ${separation.toFixed(3)} m`);
    routes.push({id:route.id,segments:segments.length,crossings,minBank:minBank-radius,minPier:minPier-radius,
      minClearance,minPassing:separation,estimated:true});
  }
  const [east,west]=segmentsByRoute, minimum=2*radius+passingClearance;
  if(overlaps(bbox(routePlan.routes[0].arc),bbox(routePlan.routes[1].arc),minimum)&&
    east.some(({a,b,bounds})=>west.some(w=>overlaps(bounds,w.bounds,minimum)&&segmentDistance(a,b,w.a,w.b)<minimum)))
    fail('passing','Opposite routes approach within 2 m at arbitrary phases');
  for(const [name,value] of Object.entries(inputDigests))
    if(routePlan.inputDigests?.[name]!==value)fail('digest',`${name}: ${value}`);
  return result();
}
