import * as THREE from 'three';
import {resolveBuildingRoof} from './building-roofs.mjs';

const EPS=1e-6,finitePoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
export const BUILDING_EXTERIOR_RULES=Object.freeze({version:3,localFloat32ToleranceMeters:.0001});
const footprint=b=>b.sourceFootprint??b;
const canonicalRing=ring=>{
 const same=(a,b)=>a[0]===b[0]&&a[1]===b[1],p=ring.filter((v,i)=>!i||!same(v,ring[i-1]));
 if(p.length>1&&same(p[0],p.at(-1)))p.pop();
 let first=0;for(let i=1;i<p.length;i++)if(p[i][0]<p[first][0]||p[i][0]===p[first][0]&&p[i][1]<p[first][1])first=i;
 const forward=JSON.stringify(p.map((_,i)=>p[(first+i)%p.length])),backward=JSON.stringify(p.map((_,i)=>p[(first-i+p.length)%p.length]));return forward<backward?forward:backward;
};
const frameKey=b=>JSON.stringify([canonicalRing(footprint(b).polygon),(footprint(b).holes??[]).map(canonicalRing).sort()]);
const validatedCatalogs=new WeakSet();
export function validateBuildingExteriors(catalog,sourceSha256=null){
 if(catalog==null)return null;
 if(typeof catalog!=='object')throw new TypeError('Invalid building exterior catalog identity');
 if(!sourceSha256&&validatedCatalogs.has(catalog))return catalog;
 if(catalog.schemaVersion!==1||catalog.units!=='metres'||catalog.method!=='exposed-source-surfaces'||
    !Number.isFinite(catalog.coordinateStepMeters)||catalog.coordinateStepMeters<=0||catalog.coordinateStepMeters>.1||
    !/^[a-f0-9]{64}$/.test(catalog.sourceSha256??'')||!Array.isArray(catalog.records)||
    sourceSha256&&catalog.sourceSha256!==sourceSha256)throw new TypeError('Invalid building exterior catalog identity');
 for(const [i,r]of catalog.records.entries()){
  const s=r?.source;
  if(!s||typeof s!=='object'||!s.assetSource?.key||!s.baseDatum||![s.baseDatum.x,s.baseDatum.z,s.baseDatum.elevation].every(Number.isFinite)||
     !Array.isArray(s.polygon)||s.polygon.length<3||(s.holes!==undefined&&!Array.isArray(s.holes))||
     ![s.polygon,...(s.holes??[])].every(ring=>Array.isArray(ring)&&ring.length>=3&&ring.every(finitePoint))||!Array.isArray(r.neighbours)||!r.neighbours.length)
   throw new TypeError('Invalid exterior source frame');
  const peers=new Set();for(const n of r.neighbours){
   if(!n||typeof n!=='object'||!Number.isInteger(n.peer)||n.peer===i||!catalog.records[n.peer]||peers.has(n.peer)||!Array.isArray(n.walls)||!Array.isArray(n.caps))throw new TypeError('Invalid exterior peer');
   peers.add(n.peer);
   for(const w of n.walls)if(!w||typeof w!=='object'||!finitePoint(w.a)||!finitePoint(w.b)||!['buried','coincident'].includes(w.kind)||
       ![w.from,w.to].every(Number.isFinite)||w.from<0||w.to<=w.from||w.to>Math.hypot(w.b[0]-w.a[0],w.b[1]-w.a[1])+EPS)throw new TypeError('Invalid exterior wall mask');
   for(const c of n.caps){
    if(!c||typeof c!=='object'||!Array.isArray(c.polygon)||(c.holes!==undefined&&!Array.isArray(c.holes)))throw new TypeError('Invalid exterior cap mask');
    const rings=[c.polygon,...(c.holes??[])];if(!rings.every(ring=>Array.isArray(ring)&&ring.length>=3&&ring.every(finitePoint))||
      (c.sourceBoundaryEdges??[]).some(e=>!Array.isArray(e)||e.length!==2||!e.every(Number.isInteger)||e[0]<0||!rings[e[0]]||e[1]<0||e[1]>=rings[e[0]].length-1))throw new TypeError('Invalid exterior cap mask');
   }
  }
 }
 validatedCatalogs.add(catalog);
 return catalog;
}

export function slimBuildingExteriorsCatalog(catalog){
 validateBuildingExteriors(catalog);
 const records=catalog.records.map(r=>{
  const s=r.source,hp=s.heightProvenance,bd=s.baseDatum,as=s.assetSource;
  const source={
   id:s.id,
   height:s.height,
   heightSource:s.heightSource,
   ...(hp?{heightProvenance:{
    rawHeightTag:hp.rawHeightTag,
    rawBuildingLevelsTag:hp.rawBuildingLevelsTag,
    normalizedHeightMeters:hp.normalizedHeightMeters,
    adoptedHeightMeters:hp.adoptedHeightMeters,
    method:hp.method,
    reviewRequired:hp.reviewRequired,
   }}:{}),
   assetSource:{key:as.key,tags:as.tags},
   baseDatum:{
    x:bd.x,
    z:bd.z,
    elevation:bd.elevation,
    ...(bd.terrainGrading!==undefined?{terrainGrading:bd.terrainGrading}:{}),
   },
   polygon:s.polygon,
   ...(Array.isArray(s.holes)&&s.holes.length>0?{holes:s.holes}:{}),
  };
  return{source,neighbours:r.neighbours};
 });
 return{
  schemaVersion:catalog.schemaVersion,
  units:catalog.units,
  method:catalog.method,
  coordinateStepMeters:catalog.coordinateStepMeters,
  sourceSha256:catalog.sourceSha256,
  ...(catalog.chunksSha256!==undefined?{chunksSha256:catalog.chunksSha256}:{}),
  records,
 };
}

export function partitionBuildingExteriorsByChunk(catalog,chunkAssetKeysMap){
 const slim=slimBuildingExteriorsCatalog(catalog);
 if(!chunkAssetKeysMap||typeof chunkAssetKeysMap!=='object')throw new TypeError('Invalid chunk asset key map');
 const byKey=new Map();
 slim.records.forEach((r,i)=>{
  const key=r.source.assetSource.key;
  let list=byKey.get(key);
  if(!list){list=[];byKey.set(key,list);}
  list.push(i);
 });
 const entries=chunkAssetKeysMap instanceof Map?[...chunkAssetKeysMap.entries()]:Object.entries(chunkAssetKeysMap);
 entries.sort(([a],[b])=>a<b?-1:a>b?1:0);
 const meta={
  schemaVersion:slim.schemaVersion,
  units:slim.units,
  method:slim.method,
  coordinateStepMeters:slim.coordinateStepMeters,
  sourceSha256:slim.sourceSha256,
  ...(slim.chunksSha256!==undefined?{chunksSha256:slim.chunksSha256}:{}),
 };
 const chunkKeys=[],chunks={};
 for(const [chunkKey,assetKeys] of entries){
  if(!assetKeys)continue;
  const primaryIds=new Set();
  for(const key of assetKeys){
   const ids=byKey.get(key);
   if(ids)for(const id of ids)primaryIds.add(id);
  }
  if(!primaryIds.size)continue;
  const includedIds=new Set(primaryIds);
  for(const id of primaryIds){
   for(const n of slim.records[id].neighbours)includedIds.add(n.peer);
  }
  const orderedIds=[...includedIds].sort((a,b)=>a-b);
  const oldToNew=new Map();
  orderedIds.forEach((oldIdx,newIdx)=>oldToNew.set(oldIdx,newIdx));
  const records=orderedIds.map(oldIdx=>{
   const orig=slim.records[oldIdx],neighbours=[];
   const isPrimary=primaryIds.has(oldIdx);
   for(const n of orig.neighbours){
    const mappedPeer=oldToNew.get(n.peer);
    if(mappedPeer!==undefined)neighbours.push({...n,peer:mappedPeer});
   }
   if(!neighbours.length){
    for(const pId of primaryIds){
     if(slim.records[pId].neighbours.some(n=>n.peer===oldIdx)){
      neighbours.push({peer:oldToNew.get(pId),walls:[],caps:[]});
      break;
     }
    }
   }
   return isPrimary?{source:orig.source,neighbours}:{source:orig.source,neighbours,peerOnly:true};
  });
  chunkKeys.push(chunkKey);
  chunks[chunkKey]={...meta,chunkKey,records};
 }
 return{index:{...meta,chunkKeys},chunks};
}

// Resolve neighbours with the SAME dimension/base consumers as their visible
// source. Height edits and GBA adoption must never use stale clipped Y values.
export function createBuildingExteriorResolver(catalog,{resolveDimensions,resolveBase,baseRevision=()=>0,excludedSourceKeys=new Set()}={}){
 if(!catalog)return{forBuilding:()=>null};
 validateBuildingExteriors(catalog);
 if(typeof resolveDimensions!=='function'||typeof resolveBase!=='function')throw new TypeError('Exterior dimensions/base resolver required');
 const bySource=new Map(),states=new Map();let revision=baseRevision();
 catalog.records.forEach((r,i)=>{
  const key=r.source.assetSource.key;
  let list=bySource.get(key);
  if(!list){list=[];bySource.set(key,list);}
  list.push({i,key:null});
 });
 const state=i=>{
  const next=baseRevision();if(next!==revision){states.clear();revision=next;}
  if(states.has(i))return states.get(i);
  const r=catalog.records[i],source=r.source,key=source.assetSource.key,d=resolveDimensions(source),base=resolveBase(source);
  if(!Number.isFinite(base))throw new RangeError('Invalid exterior base elevation');
  const roof=resolveBuildingRoof(source,d),value={index:i,sourceKey:key,dimensions:d,base,low:base+(d.minHeightMeters??0),top:base+(d.geometryTopMeters??d.heightMeters),
    grounded:(d.minHeightMeters??0)===0,supported:!excludedSourceKeys.has(key)&&roof.status!=='pitched'};
  states.set(i,value);return value;
 };
 return{forBuilding(building){
  const matches=bySource.get(building.assetSource?.key);if(!matches)return null;
  const key=frameKey(building),found=matches.find(m=>{
   if(m.key===null)m.key=frameKey(catalog.records[m.i].source);
   return m.key===key;
  });if(!found)return null;
  const own=state(found.i);if(!own.supported)return null;
  const peers=catalog.records[found.i].neighbours.map(n=>{
   const peer=state(n.peer),wins=peer.top>own.top+EPS||Math.abs(peer.top-own.top)<=EPS&&peer.index<own.index;
   return{...n,...peer,wins};
  }).filter(p=>p.supported);
  return peers.length?{own,peers,precision:{...BUILDING_EXTERIOR_RULES,coordinateStepMeters:catalog.coordinateStepMeters,
    wallMatchMeters:Math.SQRT2*catalog.coordinateStepMeters+2*BUILDING_EXTERIOR_RULES.localFloat32ToleranceMeters}}:null;
 }};
}

export function createChunkedBuildingExteriorResolver(config={},options={}){
 const{
  index=null,
  loadChunkExteriors=null,
  fallbackCatalog=null,
  resolveDimensions,
  resolveBase,
  baseRevision=()=>0,
  excludedSourceKeys=new Set(),
 }={...(config??{}),...(options??{})};
 if(!index){
  if(fallbackCatalog){
   const fallback=createBuildingExteriorResolver(fallbackCatalog,{resolveDimensions,resolveBase,baseRevision,excludedSourceKeys});
   return{forBuilding:b=>fallback.forBuilding(b),ensureChunk:async()=>false,evictChunk:()=>false,hasChunk:()=>false,isChunkLoaded:()=>false};
  }
  return{forBuilding:()=>null,ensureChunk:async()=>false,evictChunk:()=>false,hasChunk:()=>false,isChunkLoaded:()=>false};
 }
 if(typeof index!=='object'||index.schemaVersion!==1||index.units!=='metres'||index.method!=='exposed-source-surfaces'||
    !Number.isFinite(index.coordinateStepMeters)||index.coordinateStepMeters<=0||index.coordinateStepMeters>.1||
    !/^[a-f0-9]{64}$/.test(index.sourceSha256??'')||!Array.isArray(index.chunkKeys)||
    !index.chunkKeys.every(k=>typeof k==='string'&&k.length>0)){
  throw new TypeError('Invalid building exterior index identity');
 }
 if(typeof resolveDimensions!=='function'||typeof resolveBase!=='function'){
  throw new TypeError('Exterior dimensions/base resolver required');
 }
 if(index.chunkKeys.length>0&&typeof loadChunkExteriors!=='function'){
  throw new TypeError('Exterior chunk loader required');
 }
 const fallbackResolver=fallbackCatalog
  ?createBuildingExteriorResolver(validateBuildingExteriors(fallbackCatalog,index.sourceSha256),{resolveDimensions,resolveBase,baseRevision,excludedSourceKeys})
  :null;
 const knownChunks=new Set(index.chunkKeys),loadedChunks=new Set(),inflight=new Map(),bySource=new Map(),chunkAssetKeys=new Map();
 const mergeShard=(chunkKey,shard)=>{
  const chunkResolver=createBuildingExteriorResolver(shard,{resolveDimensions,resolveBase,baseRevision,excludedSourceKeys});
  const keys=new Set();
  for(const r of shard.records){
   if(r.peerOnly)continue;
   const assetKey=r.source.assetSource.key;
   keys.add(assetKey);
   let list=bySource.get(assetKey);
   if(!list){list=[];bySource.set(assetKey,list);}
   list.push({chunkKey,resolver:chunkResolver,neighbourCount:r.neighbours.length,source:r.source,key:null});
  }
  chunkAssetKeys.set(chunkKey,keys);
 };
 return{
  index:Object.freeze({...index,chunkKeys:Object.freeze([...index.chunkKeys])}),
  hasChunk:chunkKey=>knownChunks.has(chunkKey),
  isChunkLoaded:chunkKey=>loadedChunks.has(chunkKey),
  evictChunk(chunkKey){
   inflight.delete(chunkKey);
   if(!loadedChunks.delete(chunkKey))return false;
   const keys=chunkAssetKeys.get(chunkKey);
   chunkAssetKeys.delete(chunkKey);
   if(keys){
    for(const assetKey of keys){
     const list=bySource.get(assetKey);
     if(!list)continue;
     const remaining=list.filter(m=>m.chunkKey!==chunkKey);
     if(remaining.length)bySource.set(assetKey,remaining);
     else bySource.delete(assetKey);
    }
   }
   return true;
  },
  async ensureChunk(chunkKey){
   if(!knownChunks.has(chunkKey))return false;
   if(loadedChunks.has(chunkKey))return true;
   if(inflight.has(chunkKey))return inflight.get(chunkKey);
   let promise;
   promise=(async()=>{
    const shard=await loadChunkExteriors(chunkKey);
    if(inflight.get(chunkKey)!==promise)return false;
    if(!shard||typeof shard!=='object')throw new TypeError(`Invalid exterior chunk payload for ${chunkKey}`);
    if(typeof shard.chunkKey!=='string'||shard.chunkKey!==chunkKey)throw new TypeError(`Exterior chunk key mismatch: expected ${chunkKey}, got ${shard.chunkKey}`);
    if(index.chunksSha256!==undefined&&shard.chunksSha256!==index.chunksSha256)throw new TypeError(`Exterior chunk chunksSha256 mismatch for ${chunkKey}`);
    validateBuildingExteriors(shard,index.sourceSha256);
    if(inflight.get(chunkKey)!==promise)return false;
    mergeShard(chunkKey,shard);
    loadedChunks.add(chunkKey);
    return true;
   })();
   inflight.set(chunkKey,promise);
   try{return await promise;}
   finally{if(inflight.get(chunkKey)===promise)inflight.delete(chunkKey);}
  },
  forBuilding(building){
   const matches=bySource.get(building?.assetSource?.key);
   if(matches){
    const key=frameKey(building);
    let best=null;
    for(const m of matches){
     if(m.key===null)m.key=frameKey(m.source);
     if(m.key===key&&(!best||m.neighbourCount>best.neighbourCount))best=m;
    }
    if(best)return best.resolver.forBuilding(building);
   }
   return fallbackResolver?fallbackResolver.forBuilding(building):null;
  },
 };
}

function triangleArea(a,b,c){
 const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
 return Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)/2;
}
function area(poly){
 let value=0;
 for(let i=1;i<poly.length-1;i++)value+=triangleArea(poly[0],poly[i],poly[i+1]);
 return value;
}
function split(poly,distance,inside,outside){
 inside.length=outside.length=0;
 const first=distance(poly[0]);
 let da=first;
 for(let i=0;i<poly.length;i++){
  const a=poly[i],b=poly[(i+1)%poly.length],db=i+1<poly.length?distance(b):first;
  (da>=0?inside:outside).push(a);
  if(da>0&&db<0||da<0&&db>0){
   const t=da/(da-db),v=new Array(a.length);
   for(let k=0;k<a.length;k++)v[k]=a[k]+(b[k]-a[k])*t;
   inside.push(v);outside.push(v);
  }
  // Include a boundary vertex on both sides so a cut is closed without moving it.
  if(da===0)outside.push(a);
  da=db;
 }
}
function subtract(poly,planes,output,scratch){
 const start=output.length;
 const {insideA,insideB,outside}=scratch;
 let pending=poly,inside=insideA;
 for(const plane of planes){
  split(pending,plane,inside,outside);
  if(inside.length<3){
   output.length=start;
   output.push(poly);
   return;
  }
  if(outside.length>=3&&area(outside)>1e-9)output.push(outside.slice());
  pending=inside;
  inside=inside===insideA?insideB:insideA;
 }
 // If the intersection has no area, retain the original polygon and its order.
 if(area(pending)<1e-9){
  output.length=start;
  output.push(poly);
 }
}
const capTriangles=new WeakMap();
function capPlanes(foot,entry,precision){
 let data=capTriangles.get(foot);
 if(!data){
  const clean=r=>r.length>1&&r[0][0]===r.at(-1)[0]&&r[0][1]===r.at(-1)[1]?r.slice(0,-1):r;
  const rings=[foot.polygon,...(foot.holes??[])].map(r=>clean(r).map(([x,z])=>new THREE.Vector2(x,z))),points=rings.flat();
  const edgeKey=(a,b)=>[`${a[0]},${a[1]}`,`${b[0]},${b[1]}`].sort().join('|'),sourceEdges=new Set(),boundaryEdges=new Set();
  rings.forEach((ring,index)=>ring.forEach((a,i)=>{const b=ring[(i+1)%ring.length],key=edgeKey([a.x,a.y],[b.x,b.y]);boundaryEdges.add(key);if((foot.sourceBoundaryEdges??[]).some(e=>e[0]===index&&e[1]===i))sourceEdges.add(key);}));
  const triangles=THREE.ShapeUtils.triangulateShape(rings[0],rings.slice(1)).map(ids=>ids.map(i=>[points[i].x,points[i].y]));data={triangles,sourceEdges,boundaryEdges,edgeKey};capTriangles.set(foot,data);
 }
 return data.triangles.map(tri=>{
  const sign=((tri[1][0]-tri[0][0])*(tri[2][1]-tri[0][1])-(tri[1][1]-tri[0][1])*(tri[2][0]-tri[0][0]))>=0?1:-1;
  return tri.map((a,i)=>{const b=tri[(i+1)%3],x=a[0]-entry.originX,z=a[1]-entry.originZ,dx=b[0]-a[0],dz=b[1]-a[1],key=data.edgeKey(a,b),padding=data.sourceEdges.has(key)?precision.wallMatchMeters:data.boundaryEdges.has(key)?precision.localFloat32ToleranceMeters:0;
   const margin=padding*Math.hypot(dx,dz);
   return v=>sign*(dx*(v[2]-z)-dz*(v[0]-x))+margin;});
 });
}

// Hollow subtraction: retain only original visible surface fragments, without
// inventing cut walls, changing source solids, offsetting faces or restarting UV.
export function clipBuildingExterior(geometry,{plan,entry,baseElevation}={}){
 if(!plan?.peers.length)return null;
 const attrs=Object.entries(geometry.attributes).map(([name,a])=>({name,array:a.array,size:a.itemSize}));
 let stride=0;
 for(const attr of attrs){attr.offset=stride;stride+=attr.size;}
 if(attrs[0].name!=='position')throw new TypeError('Exterior clipping requires position-first geometry');
 const n=geometry.attributes.normal,p=geometry.attributes.position,output=[],beforeCount=p.count;
 let beforeArea=0,afterArea=0;
 const vertex=i=>{
  const result=new Array(stride);
  for(const {array,size,offset} of attrs)for(let k=0;k<size;k++)result[offset+k]=array[i*size+k];
  return result;
 };
 const scratch={insideA:[],insideB:[],outside:[]},walls=new Map(),caps=new Map();
 let pieces=[],next=[];
 const apply=planes=>{
  next.length=0;
  for(const poly of pieces)subtract(poly,planes,next,scratch);
  const previous=pieces;pieces=next;next=previous;
 };
 for(let i=0;i<p.count;i+=3){
  const tri=[vertex(i),vertex(i+1),vertex(i+2)];
  beforeArea+=triangleArea(...tri);
  pieces.length=1;pieces[0]=tri;
  const ny=n.getY(i);
  for(const peer of plan.peers){
   if(Math.abs(ny)<1e-5){
    let prepared=walls.get(peer);
    if(!prepared){prepared=new Map();walls.set(peer,prepared);}
    for(const w of peer.walls){
     if(w.kind==='coincident'&&!peer.wins)continue;
     let wall=prepared.get(w);
     if(!wall){
      const dx=w.b[0]-w.a[0],dz=w.b[1]-w.a[1],length=Math.hypot(dx,dz);
      const tx=dx/length,tz=dz/length,ax=w.a[0]-entry.originX,az=w.a[1]-entry.originZ;
      const u=v=>(v[0]-ax)*tx+(v[2]-az)*tz;
      const top=peer.top-baseElevation,low=peer.low-baseElevation;
      const planes=[v=>u(v)-w.from,v=>w.to-u(v),v=>top-v[1]];
      // A grounded peer occupies the original foundation above the terrain.
      if(!peer.grounded)planes.push(v=>v[1]-low);
      wall={tx,tz,ax,az,planes};prepared.set(w,wall);
     }
     const {tx,tz,ax,az,planes}=wall;
     // Chunk intersections and canonical footprints share the producer's
     // coordinate quantum. A fixed angular epsilon rejects short rounded cuts.
     if(tri.some(v=>Math.abs((v[0]-ax)*tz-(v[2]-az)*tx)>plan.precision.wallMatchMeters))continue;
     apply(planes);
    }
   }else if(Math.abs(ny)>.9999){
    const y=tri[0][1]+baseElevation,epsilon=.0005,out=y+ny*epsilon,into=y-ny*epsilon;
    const occupied=value=>value>peer.low&&value<peer.top;
    if(occupied(out)||occupied(into)&&peer.wins)for(const cap of peer.caps){
     let prepared=caps.get(cap);
     if(!prepared){prepared=capPlanes(cap,entry,plan.precision);caps.set(cap,prepared);}
     for(const planes of prepared)apply(planes);
    }
   }
   if(!pieces.length)break;
  }
  for(const poly of pieces)for(let k=1;k<poly.length-1;k++){
   const a=poly[0],b=poly[k],c=poly[k+1],value=triangleArea(a,b,c);
   const maxEdge=Math.max(Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]),
    Math.hypot(b[0]-c[0],b[1]-c[1],b[2]-c[2]),Math.hypot(c[0]-a[0],c[1]-a[1],c[2]-a[2]));
   // Coincident float64 source edges can leave sub-Float32 slivers after
   // splitting a Float32 mesh, including original cap triangulation dust.
   // Discard sub-quantum fragments in affected meshes without moving faces.
   if(value<1e-9||2*value/maxEdge<=plan.precision.localFloat32ToleranceMeters)continue;
   afterArea+=value;output.push(...a,...b,...c);
  }
 }
 const count=output.length/stride;
 for(const {name,size,offset} of attrs){
  const values=new Float32Array(count*size);for(let i=0;i<count;i++)for(let k=0;k<size;k++)values[i*size+k]=output[i*stride+offset+k];
  geometry.setAttribute(name,new THREE.BufferAttribute(values,size));
 }
 geometry.clearGroups();geometry.boundingBox=null;geometry.boundingSphere=null;
 const evidence={version:1,ruleVersion:plan.precision.version,coordinateStepMeters:plan.precision.coordinateStepMeters,sourcePlanIndex:plan.own.index,peerCount:plan.peers.length,trianglesBefore:beforeCount/3,trianglesAfter:count/3,
  areaBefore:beforeArea,areaAfter:afterArea,hiddenArea:Math.max(0,beforeArea-afterArea),basis:'source-wide surface masks; current adopted dimensions; original occupancy and source facade retained'};
 geometry.userData.exteriorComposition=evidence;return evidence;
}
