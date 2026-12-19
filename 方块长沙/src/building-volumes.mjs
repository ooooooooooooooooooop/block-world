import * as THREE from 'three';
import {originalFogCompileHook} from './height-river-fog.mjs';
import {createBuildingGeometry,addBuildingFoundation,buildingSolidFootprint,partitionFacadeBands,applyFacadeUV,facadeRegionFrame} from './building-facade.mjs';
import {BUILDING_SURFACE as SURFACE} from './building-roofs.mjs';
import {boxSurfaceUV} from './pixel-surfaces.mjs';
import {verticalSurfaceUV} from './city-surfaces.mjs';
import {regionContains} from './surface-openings.mjs';
import {compactRenderGeometry} from './exact-index.mjs';

// Child cladding must follow the final solid too, rather than fill a new void
// with full-height trim. Merge touching storey intervals before instantiation.
export function volumeSpansAt(volumes,x,z){
 const spans=volumes.filter(v=>regionContains(v,x,z)).map(v=>[v.minHeight,v.maxHeight]).sort((a,b)=>a[0]-b[0]),out=[];
 for(const [lo,hi]of spans){const last=out.at(-1);if(last&&lo<=last[1]+1e-6)last[1]=Math.max(last[1],hi);else out.push([lo,hi]);}return out;
}

// Boolean simplification may merge consecutive almost-collinear source edges.
// Cover the entire wall span with their union. Endpoint-only matching would
// also mistake a new diagonal cut across a corner for an exterior wall.
function exteriorSpan(a,b,edges,epsilon=.006){
 const dx=b[0]-a[0],dz=b[1]-a[1],intervals=[];
 for(const e of edges){
  let lo=0,hi=1;
  const ax=a[0]-e.a[0],az=a[1]-e.a[1];
  const across=(ax*e.dz-az*e.dx)/e.length,acrossDelta=(dx*e.dz-dz*e.dx)/e.length;
  if(Math.abs(acrossDelta)<1e-12){
   if(!(across>=-epsilon&&across<=epsilon))continue;
  }else{
   const u=(-epsilon-across)/acrossDelta,v=(epsilon-across)/acrossDelta;
   lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
   if(!(hi>=lo))continue;
  }
  const along=(ax*e.dx+az*e.dz)/e.length,alongDelta=(dx*e.dx+dz*e.dz)/e.length;
  if(Math.abs(alongDelta)<1e-12){
   if(!(along>=-epsilon&&along<=e.length+epsilon))continue;
  }else{
   const u=(-epsilon-along)/alongDelta,v=(e.length+epsilon-along)/alongDelta;
   lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
   if(!(hi>=lo))continue;
  }
  if(lo<=0&&hi>=1)return true;
  intervals.push([lo,hi]);
 }
 intervals.sort((a,b)=>a[0]-b[0]);let through=0;
 for(const [lo,hi]of intervals){if(lo>through+1e-8)return false;through=Math.max(through,hi);if(through>=1-1e-8)return true;}
 return false;
}

// A cut public room creates interior walls, not another exterior facade.
// Classify the actual triangles against the canonical exterior, preserving all
// channels. The same source geometry and collision stay in place.
function surfaceRoles(geometry,canonical,entry,volume){
 if(!volume.interiorMaterial&&!volume.ceilingMaterial)return[{role:'exterior',geometry,temporary:false}];
 const g=geometry.index?geometry.toNonIndexed():geometry,p=g.attributes.position,n=g.attributes.normal;
 const slots={exterior:[],interior:[],ceiling:[]},read=['getX','getY','getZ','getW'];
 const edges=canonical.map((a,i)=>{const b=canonical[(i+1)%canonical.length],dx=b[0]-a[0],dz=b[1]-a[1];return{a,dx,dz,length:Math.hypot(dx,dz)};}).filter(e=>e.length>1e-6);
 try{
  for(let i=0;i<p.count;i+=3){let role='exterior';
   const surface=g.attributes.surfaceRole?.getX(i);
   if((surface===SURFACE.UNDERSIDE||surface==null&&n.getY(i)<-.5)&&volume.ceilingMaterial)role='ceiling';
   else if((surface===SURFACE.WALL||surface==null&&Math.abs(n.getY(i))<.5)&&volume.interiorMaterial){
    const a=[p.getX(i)+entry.originX,p.getZ(i)+entry.originZ];
    const b=[p.getX(i+1)+entry.originX,p.getZ(i+1)+entry.originZ];
    const c=[p.getX(i+2)+entry.originX,p.getZ(i+2)+entry.originZ];
    const distance=p=>Math.hypot(p[0]-a[0],p[1]-a[1]);
    const farthest=entry.fastBuildingWallSpan===false
      ?[b,c].sort((p,q)=>distance(q)-distance(p))[0]
      :distance(c)>distance(b)?c:b;
    const exterior=exteriorSpan(a,farthest,edges);
    if(!exterior)role='interior';
   }
   slots[role].push(i,i+1,i+2);
  }
  return Object.entries(slots).filter(([,ids])=>ids.length).map(([role,ids])=>{
   const made=new THREE.BufferGeometry();
   for(const [name,a] of Object.entries(g.attributes)){
    const size=a.itemSize,data=new Float32Array(ids.length*size);
    if(a.isBufferAttribute&&!a.normalized&&!a.isFloat16BufferAttribute&&size<=4){
     const source=a.array;
     for(let j=0,dest=0;j<ids.length;j++){
      const start=ids[j]*size;
      for(let k=0;k<size;k++)data[dest++]=source[start+k];
     }
    }else for(let j=0;j<ids.length;j++)for(let k=0;k<size;k++)data[j*size+k]=a[read[k]](ids[j]);
    made.setAttribute(name,new THREE.BufferAttribute(data,size));
   }
   made.userData={...geometry.userData,surfaceRole:role};return{role,geometry:made,temporary:true};
  });
 }finally{if(g!==geometry)g.dispose();}
}

// One metre-based solid definition drives both visible surfaces and occupancy.
// Layout/Boolean composition belongs to the source or authored model pipeline.
export function createBuildingVolumeSet({building,entry,heightMeters,levels,baseElevation,volumes,bands,materials,transformNormals=null,facadeRegions=[],sampleGround=null}){
 if(![heightMeters,baseElevation,entry?.originX,entry?.originZ].every(Number.isFinite)||heightMeters<=0||!volumes?.length)throw new RangeError('Invalid building volume frame');
 const ids=new Set(),group=new THREE.Group(),collisionFootprints=[],records=[],regions=facadeRegions.map(facadeRegionFrame),reliefSurfaces=new Map();
 for(const r of regions){
  if(!materials[r.material])throw new RangeError(`Missing facade region material for ${r.id}`);
  if(r.volumeIds&&(!Array.isArray(r.volumeIds)||!r.volumeIds.length||r.volumeIds.some(id=>!volumes.some(v=>v.id===id))))throw new RangeError('Invalid facade region volume binding');
  for(const [kind,detail]of Object.entries(r.relief??{})){
   if(!['vertical','horizontal','slots'].includes(kind)||!materials[detail.material]||![detail.width,detail.depth].every(v=>Number.isFinite(v)&&v>0)||((detail.repeat!==false||kind==='slots')&&(!Number.isFinite(detail.spacing)||detail.spacing<=0||detail.spacing<detail.width||Math.max(r.length,r.maxHeight-r.minHeight)/detail.spacing>4096)))throw new RangeError('Invalid facade relief');
   if(kind==='slots'&&(!Array.isArray(detail.rows)||detail.rows.length>64||!Number.isFinite(detail.height)||detail.height<=0||detail.rows.some(y=>!Number.isFinite(y)||y-detail.height/2<r.minHeight||y+detail.height/2>r.maxHeight)))throw new RangeError('Invalid facade light slots');
  }
 }
 try{
  for(const volume of volumes){
   const {id,polygon,holes=[],minHeight,maxHeight,canonical=polygon,material}=volume;
   if(!id||ids.has(id)||![minHeight,maxHeight].every(Number.isFinite)||minHeight<0||maxHeight<=minHeight||maxHeight>heightMeters+1e-6)throw new RangeError('Invalid or duplicate building volume');
   ids.add(id);
   // Authored setback/room edges are real walls. A source chunk-cut mask must
   // not remove them merely because they differ from the old outer outline.
   const roofSource=volume.roofSource??null;
   if(roofSource&&(!roofSource.assetSource?.key||!roofSource.polygon))throw new RangeError('Invalid bound roof source');
   const solid={...building,polygon,holes,sourceFootprint:volume.sourceFootprint??null,roofSource};
   const dimensions={heightMeters:roofSource?maxHeight:heightMeters,geometryTopMeters:maxHeight,minHeightMeters:minHeight,bodyHeightMeters:maxHeight-minHeight};
   const made=createBuildingGeometry(solid,entry,dimensions);
   if(!made.geometry)throw new RangeError(`Invalid volume ${id}: ${made.rejection.reason}`);
   const source=made.geometry;
   try{
    addBuildingFoundation(source,{building:solid,entry,dimensions,baseElevation,sampleGround});
    transformNormals?.(source,volume);
    const profile=material?[{id:`solid-${id}`,minHeight:0,maxHeight:heightMeters,material,repeatWidth:volume.repeatWidth??4,repeatHeight:volume.repeatHeight??3}]:bands;
    if(!profile?.length||profile.some(b=>!materials[b.material])||!materials.pavement)throw new RangeError(`Missing cladding material for ${id}`);
    const parts=[],roles=surfaceRoles(source,canonical,entry,volume),rings=[canonical,...holes].map(r=>r.map(([x,z])=>[x-entry.originX,z-entry.originZ]));
    try{for(const part of roles){
     if(part.role==='exterior')parts.push(...partitionFacadeBands(part.geometry,profile,{regions:regions.filter(r=>!r.volumeIds||r.volumeIds.includes(id))}));
     else{const material=part.role==='interior'?volume.interiorMaterial:volume.ceilingMaterial;if(!materials[material])throw new RangeError(`Missing ${part.role} surface material`);parts.push({band:{id:part.role,material,repeatWidth:3,repeatHeight:3},geometry:part.geometry.clone()});}
    }}catch(error){for(const part of parts)part.geometry.dispose();throw error;}
    finally{for(const part of roles)if(part.temporary)part.geometry.dispose();}
    for(const {band,geometry} of parts){
     try{
      if(band.id==='foundation')verticalSurfaceUV(geometry,entry,2);
      else if(band.id==='roof'||band.id==='ceiling')boxSurfaceUV(geometry,8);
      else applyFacadeUV(geometry,{rings,dimensions:{heightMeters,levels},rules:{bayWidth:band.repeatWidth??4,floorHeight:4,roofShade:.79},repeatHeightMeters:band.repeatHeight??3,
       wallFrame:band.uvFrame==='region'?band:null,uOriginMeters:band.uOriginMeters??0,vOriginMeters:band.vOriginMeters??0});
      const mesh=new THREE.Mesh(geometry,materials[band.material]);mesh.name=`facade-band-${building.id}-${band.id}`;
      mesh.userData.buildingVolume=id;mesh.userData.buildingSurfaceRole=['interior','ceiling','foundation'].includes(band.id)?band.id:'exterior';mesh.position.y=baseElevation;mesh.castShadow=mesh.receiveShadow=true;
      if(band.appearanceVersion)mesh.userData.appearance={version:band.appearanceVersion,band:band.id,source:band.source,module:band.module??null,repeatWidth:band.repeatWidth,repeatHeight:band.repeatHeight,uOriginMeters:band.uOriginMeters??0,vOriginMeters:band.vOriginMeters??0};group.add(mesh);
      if(band.surfaceRegion&&band.relief){const item=reliefSurfaces.get(band.id)??{region:band,geometries:[]};item.geometries.push(geometry);reliefSurfaces.set(band.id,item);}
     }catch(error){geometry.dispose();for(const remaining of parts)if(!group.children.some(m=>m.geometry===remaining.geometry))remaining.geometry.dispose();throw error;}
    }
    collisionFootprints.push(buildingSolidFootprint(source,{building:solid,dimensions,baseElevation}));
    records.push({id,polygon,holes,minHeight,maxHeight,material:material??'facade-bands',roof:source.userData.roofProfile,
     foundation:{dropMeters:-(source.userData.foundationMinY??0),triangles:source.userData.foundationTriangles??0,basis:'common terrain seam closure; not surveyed'}});
   }finally{source.dispose();}
  }
  const facadeRelief=[];for(const item of reliefSurfaces.values())facadeRelief.push(addFacadeRelief(group,item,materials,baseElevation,entry.instanceWuyiRelief));
  if(entry.batchBuildingVolumes)for(const mesh of group.children){
   const material=mesh.material;
   if(mesh.userData.buildingVolume&&!Array.isArray(material)&&!material.userData.cityFacadeAtlas&&
      !material.isShaderMaterial&&originalFogCompileHook(material)===THREE.Material.prototype.onBeforeCompile){
    mesh.geometry.deleteAttribute('surfaceRole');
   }
  }
  for(const mesh of group.children){
   if(!mesh.userData.buildingVolume)continue;
   const compacted=compactRenderGeometry(mesh.geometry);
   if(compacted!==mesh.geometry){mesh.geometry.dispose();mesh.geometry=compacted;}
  }
  group.userData={volumes:records,collisionFootprints,sourceHeightMeters:heightMeters,frame:'metres above common base elevation',baseElevation,facadeRegions:regions,facadeRelief,
   appearance:{version:Math.max(0,...(bands??[]).map(b=>b.appearanceVersion??0),...regions.map(r=>r.appearanceVersion??0)),projectionVersion:2,bands:bands??[],regions:regions.length,patternRegions:regions.filter(r=>r.module).map(r=>({id:r.id,module:r.module,repeatWidth:r.repeatWidth,repeatHeight:r.repeatHeight,uOriginMeters:r.uOriginMeters,vOriginMeters:r.vOriginMeters,source:r.source}))}};
  return group;
 }catch(error){
  const geometries=new Set(group.children.map(mesh=>mesh.geometry));
  for(const geometry of geometries)geometry.dispose();
  throw error;
 }
}

// Intersect pattern lines with the actual clipped wall triangles, then merge
// adjoining intervals. Trim follows openings, setbacks and volume boundaries.
function wallIntervals(geometries,r,value,vertical){
 const spans=[],eps=1e-5;
 for(const g of geometries){const p=g.attributes.position;
  for(let i=0;i<p.count;i+=3){const tri=[0,1,2].map(k=>[(p.getX(i+k)-r.a[0])*r.tx+(p.getZ(i+k)-r.a[1])*r.tz,p.getY(i+k)]),points=[];
   for(let k=0;k<3;k++){const a=tri[k],b=tri[(k+1)%3],d=a[vertical?0:1]-value,e=b[vertical?0:1]-value;
    if(Math.abs(d)<eps)points.push(a[vertical?1:0]);
    if(d*e<0){const t=d/(d-e);points.push(a[vertical?1:0]+(b[vertical?1:0]-a[vertical?1:0])*t);}
   }
   if(points.length>=2){const lo=Math.min(...points),hi=Math.max(...points);if(hi-lo>eps)spans.push([lo,hi]);}
  }
 }
 spans.sort((a,b)=>a[0]-b[0]);const merged=[];
 for(const span of spans){const last=merged.at(-1);if(last&&span[0]<=last[1]+1e-4)last[1]=Math.max(last[1],span[1]);else merged.push([...span]);}
 return merged;
}
function addFacadeRelief(group,{region:r,geometries},materials,baseElevation,instanceRelief){
 let unit=null;const counts={vertical:0,horizontal:0,slots:0};
 const bar=(kind,detail,u,y,width,height)=>{
  if(width<1e-5||height<1e-5)return;
  // Pending batches own their source boxes individually so replacement cannot
  // dispose a geometry used by another node. The fallback shares per region.
  const geometry=instanceRelief?new THREE.BoxGeometry(1,1,1):(unit??=new THREE.BoxGeometry(1,1,1));
  const depth=detail.depth,mesh=new THREE.Mesh(geometry,materials[detail.material]);mesh.name=`facade-relief-${r.id}-${kind}`;
  mesh.position.set(r.a[0]+r.tx*u+r.nx*(depth/2+.015),baseElevation+y+height/2,r.a[1]+r.tz*u+r.nz*(depth/2+.015));
  mesh.rotation.y=-Math.atan2(r.tz,r.tx);mesh.scale.set(width,height,depth);mesh.castShadow=mesh.receiveShadow=true;
  mesh.userData.facadeRelief={region:r.id,kind,minAlong:u-width/2,maxAlong:u+width/2,minHeight:y,maxHeight:y+height,depth,structuralOccupancy:false};group.add(mesh);counts[kind]++;
 };
 for(const kind of ['vertical','horizontal']){const d=r.relief[kind];if(!d)continue;const vertical=kind==='vertical',lo=vertical?r.minAlong:r.minHeight,hi=vertical?r.maxAlong:r.maxHeight;
  const lines=[];if(d.repeat!==false)for(let at=lo+d.spacing/2;at<hi-d.width/2;at+=d.spacing)lines.push(at);
  if(d.borders)lines.push(lo+d.width/2,hi-d.width/2);
  lines.sort((a,b)=>a-b);
  for(const [index,at]of lines.entries())if(!index||at-lines[index-1]>1e-4)for(const[a,b]of wallIntervals(geometries,r,at,vertical)){
   if(vertical)bar(kind,d,at,a,d.width,b-a);else bar(kind,d,(a+b)/2,at-d.width/2,b-a,d.width);
  }
 }
 const slots=r.relief.slots;
 if(slots)for(const[index,y]of slots.rows.entries())for(const[a,b]of wallIntervals(geometries,r,y,false)){
  for(let at=r.minAlong+slots.spacing*(index%2?.75:.25);at<r.maxAlong;at+=slots.spacing)
   if(at-slots.width/2>=a+1e-4&&at+slots.width/2<=b-1e-4)bar('slots',slots,at,y-slots.height/2,slots.width,slots.height);
 }
 return {region:r.id,counts,nonStructural:true,method:'shared metre frame; line intersections of clipped source walls; merged across volume seams'};
}
