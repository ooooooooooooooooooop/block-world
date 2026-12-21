import * as THREE from 'three';
import {partitionRenderItems,renderCellKey} from './render-batches.mjs';
import {positiveMetres} from './building-dimensions.mjs';
import {useInstancedSurfaceUV} from './pixel-surfaces.mjs';
import {fontStack} from './typography.mjs';
import {createSceneSignTexture} from './scene-signs.mjs';
import {chunkKey} from './geo.mjs';
import {createPlanarIndex} from './planar-index.mjs';
import {setCanopyAttributes} from './canopy-foliage.mjs';
import {ENVIRONMENT_VARIANTS,resolveEnvironmentVariant,treeVariantParts,environmentCrownRadius,voxelTreeLook,voxelTreeCrown} from './environment-variants.mjs';
import {FURNITURE_PROFILES,FURNITURE_VARIANTS,resolveFurnitureVariant,validateFurnitureDimensions,furnitureParts,groundFurniture,furnitureEmitters} from './street-furniture.mjs';
export {ENVIRONMENT_VARIANTS,environmentCrownRadius} from './environment-variants.mjs';
export {FURNITURE_VARIANTS,furnitureEmitters} from './street-furniture.mjs';

export const ENVIRONMENT_VERSION=3;
// Presentation estimates, feet at (0,0,0), +Y up, front towards local -Z.
export const ENVIRONMENT_PROFILES=Object.freeze({
 // WorldCover class representative. Estimated mid-sized subtropical broadleaf
 // dimensions, informed by the camphor habit in Flora of China (iPlant).
 'canopy-proxy':Object.freeze({height:10.5,crownDiameter:7.8,trunkDiameter:.32}),
 tree:Object.freeze({height:7.5,crownDiameter:5,trunkDiameter:.35}),
 'woodland-tree':Object.freeze({height:16,crownDiameter:12,trunkDiameter:.55}),
 understorey:Object.freeze({height:1.3,width:2.5,depth:2.2}),
 'rock-outcrop':Object.freeze({height:2,width:4,depth:3}),
 'plaza-tree':Object.freeze({scale:1,height:9.5,crownDiameter:6,trunkDiameter:.28,supportHeight:2.15,supportRadius:.9,supportWidth:.065}),
 ...FURNITURE_PROFILES,
 guidepost:Object.freeze({height:2.4,width:1.2})
});
const directions={N:0,NNE:22.5,NE:45,ENE:67.5,E:90,ESE:112.5,SE:135,SSE:157.5,S:180,SSW:202.5,SW:225,WSW:247.5,W:270,WNW:292.5,NW:315,NNW:337.5};
export function sourceBearing(value){
 if(typeof value!=='string')return null;const v=value.trim().toUpperCase();if(v in directions)return directions[v];
 if(!/^(\d+(?:\.\d+)?)$/.test(v))return null;const n=Number(v);return n>=0&&n<=360?n%360:null;
}
export function validateEnvironmentCatalog(catalog,manifest){
 const binding=manifest.environmentObjects;if(!binding){if(catalog)throw new TypeError('Environment catalog has no manifest binding');return null;}
 if(!catalog||catalog.schemaVersion!==1||catalog.units!=='metres'||catalog.sourceSha256!==binding.sourceSha256||catalog.boundarySha256!==binding.boundarySha256||catalog.boundarySha256!==manifest.productionScope?.boundarySha256||JSON.stringify(catalog.origin)!==JSON.stringify(manifest.origin)||JSON.stringify(catalog.activeChunkKeys)!==JSON.stringify(Object.keys(manifest.chunks).sort()))throw new TypeError('Environment catalog/source/scope mismatch');
 const ids=new Set(),byChunk=new Map();
 for(const row of catalog.objects){
  if(!/^node\/\d+$/.test(row.id)||ids.has(row.id)||!['tree','bench','lamp','guidepost'].includes(row.kind)||![row.x,row.z].every(Number.isFinite)||chunkKey(row.x,row.z,manifest.chunkSize)!==row.chunkKey||!manifest.chunks[row.chunkKey]||!row.source?.url)throw new TypeError('Invalid environment source object');
  ids.add(row.id);if(!byChunk.has(row.chunkKey))byChunk.set(row.chunkKey,[]);byChunk.get(row.chunkKey).push(row);
 }
 if(JSON.stringify([...byChunk.keys()].sort())!==JSON.stringify(Object.keys(catalog.byChunk).sort()))throw new TypeError('Environment chunk ownership mismatch');
 for(const [key,rows]of byChunk)if(JSON.stringify(rows.map(r=>r.id).sort())!==JSON.stringify([...(catalog.byChunk[key]??[])].sort()))throw new TypeError('Environment chunk ownership mismatch');
 for(const kind of ['tree','bench','lamp','guidepost'])if(catalog.counts[kind]!==catalog.objects.filter(r=>r.kind===kind).length)throw new TypeError('Environment source counts mismatch');
 const treeRows=catalog.objects.filter(r=>r.kind==='tree'),treeIndex=createPlanarIndex(treeRows,r=>{const radius=environmentCrownRadius(resolveEnvironmentObject(r));return{minX:r.x-radius,maxX:r.x+radius,minZ:r.z-radius,maxZ:r.z+radius};});
 return {forChunk:key=>byChunk.get(key)??[],suppressesProxy:(x,z,radius=0)=>treeIndex.query(x-radius,z-radius,x+radius,z+radius).some(r=>Math.hypot(r.x-x,r.z-z)<environmentCrownRadius(resolveEnvironmentObject(r))+radius),source:catalog.source,unresolved:catalog.unresolved};
}
export function resolveEnvironmentObject(record,{profiles=ENVIRONMENT_PROFILES,variants=ENVIRONMENT_VARIANTS,furnitureVariants=FURNITURE_VARIANTS}={}){
 const profile=record.profile??record.kind,base=profiles[profile];if(!base||![record.x,record.z].every(Number.isFinite))throw new RangeError('Invalid environment profile/position');
 const tags=record.tags??{},claims={},warnings=[],form=['bench','lamp'].includes(record.kind)?resolveFurnitureVariant(record,{variants:furnitureVariants}):resolveEnvironmentVariant(record,{variants}),dimensions={...base,...form?.shape.dimensions,...record.dimensions};
 if(form&&record.proceduralPublicFurniture)form.shape={...form.shape,source:null,basis:record.formSource?.explanation??'Generic estimated furniture model'};
 const metric=(name,value)=>{const n=positiveMetres(value);if(n!=null){dimensions[name]=n;claims[name]={value,source:record.source?.url??null,state:'source-claim'};}else if(value!=null)warnings.push({field:name,value,reason:'unparsed dimension'});};
 if(record.kind==='tree'){
  metric('height',tags.height??tags.est_height);if(tags.est_height&&!tags.height&&claims.height)claims.height.state='source-estimate';metric('crownDiameter',tags.diameter_crown);
  if(tags.circumference!=null){const circumference=positiveMetres(tags.circumference);if(circumference){dimensions.trunkDiameter=circumference/Math.PI;claims.trunkDiameter={value:tags.circumference,interpretation:'circumference metres divided by pi',source:record.source?.url??null,state:'source-claim'};}else warnings.push({field:'circumference',value:tags.circumference,reason:'unparsed dimension'});}
  else if(tags.diameter!=null&&/^\d+(?:\.\d+)?$/.test(tags.diameter)){dimensions.trunkDiameter=Number(tags.diameter)/1000;claims.trunkDiameter={value:tags.diameter,units:'millimetres DBH',source:record.source?.url??null,state:'source-claim'};}
 }
 if(record.kind==='bench'){metric('length',tags.length);if(['yes','no'].includes(tags.backrest)){dimensions.backrest=tags.backrest==='yes';claims.backrest={value:tags.backrest,source:record.source?.url??null,state:'source-claim'};}}
 if(record.kind==='lamp')metric('height',tags.height);
 for(const [name,value]of Object.entries(dimensions))if(name==='backrest'?typeof value!=='boolean':!Number.isFinite(value)||value<=0)throw new RangeError(`Invalid environment dimension ${name}`);
 const stabilisation=record.stabilisation??(profile==='plaza-tree'?'tripod':'none');
 if(!['none','tripod'].includes(stabilisation)||stabilisation==='tripod'&&(!form||record.kind!=='tree'))throw new RangeError('Invalid environment stabilisation');
 for(const name of record.kind==='tree'&&form?['height','crownDiameter','trunkDiameter',...(stabilisation==='tripod'?['supportHeight','supportRadius','supportWidth']:[])]:[])if(!(dimensions[name]>0&&Number.isFinite(dimensions[name])))throw new RangeError(`Missing environment dimension ${name}`);
 validateFurnitureDimensions({kind:record.kind,dimensions});
 if(record.scale!=null&&!(Number.isFinite(record.scale)&&record.scale>0))throw new RangeError('Invalid environment scale');
 const bearing=sourceBearing(tags.direction),yaw=record.yaw??(bearing==null?0:-bearing*Math.PI/180);
 if(!Number.isFinite(yaw))throw new RangeError('Invalid environment yaw');
 return {...record,...(profile==='canopy-proxy'?{estimated:true}:{}),profile,version:ENVIRONMENT_VERSION,form,stabilisation,dimensions,dimensionClaims:claims,dimensionsEstimated:Object.keys(dimensions).filter(k=>!claims[k]),yaw,
  orientationBasis:record.orientationBasis??(bearing==null?'authored default orientation; estimate':'OSM direction clockwise from north; rotationY=-bearing'),
  warnings,source:record.source??{state:'authored-estimate',observedAt:null,basis:'existing authored/procedural placement'}};
}
export function environmentParts(object){
 const furniture=furnitureParts(object);if(furniture)return furniture;
 const variant=treeVariantParts(object);if(variant)return variant;
 const d=object.dimensions,s=object.scale??d.scale??1,parts=[];
 const box=(role,x,y,z,w,h,depth,solid=false)=>parts.push({role,position:[x*s,(y+h/2)*s,z*s],size:[w*s,h*s,depth*s],solid});
 if(object.profile==='canopy-proxy'){box('bark',0,0,0,d.trunkDiameter,d.height*.53,d.trunkDiameter,true);box('leaf',0,d.height*.40,0,d.crownDiameter,d.height*.60,d.crownDiameter);}
 else if(object.profile==='tree'){
  const h=d.height,w=d.crownDiameter;box('bark',0,0,0,d.trunkDiameter,h*.64,d.trunkDiameter,true);box('leaf',0,h*.4,0,w*.72,h*.6,w*.8);
  for(const sign of [-1,1])box('leaf',sign*w*.22,h*.43,0,w*.56,h*.42,w*.7);
 }else if(object.kind==='shrub'){
  for(const side of [-1,0,1]){
   box('leaf',side*d.width/3,0,0,d.width/3,side===0?d.height:d.height*.82,d.depth*(side===0?1:.87));
   parts.at(-1).tint=side===0?0xa4c879:0x91b46d;
  }
 }else if(object.kind==='rock'){
  box('stone',0,0,0,d.width,d.height*.42,d.depth,true);box('stone',-d.width*.13,d.height*.42,-d.depth*.06,d.width*.74,d.height*.37,d.depth*.77,true);box('stone',d.width*.09,d.height*.79,-d.depth*.1,d.width*.45,d.height*.21,d.depth*.57,true);
 }else if(object.profile==='guidepost'){const post=.12,depth=.08;box('metal',0,0,0,post,d.height,post,true);box('sign',0,d.height-.5,-(post+depth)/2,d.width,.34,depth,true);}
 return parts;
}

// The four mapped forms complement the four habitat templates from voxelTreeCrown.
// Each row is [centre X, bottom Y, centre Z, width, height, depth] in crown units.
const FORM_CROWNS={
 branching:{colour:0x91b970,blocks:[
  [0,0,0,.54,.53,.56],[-.24,.18,.04,.48,.56,.60],[.22,.14,-.05,.56,.53,.60],
  [-.02,.18,-.25,.58,.48,.50],[.06,.09,.23,.57,.44,.54],
  [-.13,.49,.04,.63,.37,.63],[.19,.47,-.10,.48,.41,.48],[.03,.69,-.02,.41,.31,.42]]},
 spreading:{colour:0xa5c77e,blocks:[
  [0,0,0,.62,.54,.64],[-.27,.14,.02,.46,.59,.61],[.25,.15,-.04,.50,.57,.59],
  [-.03,.14,-.24,.63,.55,.52],[.04,.10,.23,.62,.54,.54],
  [-.13,.47,.05,.64,.38,.64],[.15,.45,-.07,.59,.39,.56],[.03,.71,-.02,.56,.29,.51]]},
 tiered:{colour:0xb5cc76},
 clipped:{colour:0x83b46b,blocks:[
  [0,0,0,.58,.35,.61],[0,.20,0,.71,.55,.72],[-.25,.29,.01,.50,.43,.62],
  [.25,.30,-.01,.50,.43,.62],[0,.30,-.25,.65,.41,.50],[0,.28,.25,.65,.43,.50],
  [0,.67,0,.59,.33,.62]]},
};

function mappedCrown(object,look,hosts){
 const shape=object.form.shape,{colour,blocks}=FORM_CROWNS[shape.form];
 const tiers=shape.form==='tiered'?Array.from({length:4},(_,i)=>{
  const width=shape.tierWidths[Math.round(i*(shape.tierWidths.length-1)/3)];
  return [[0,i/4,0,width,.25,width*.70],[0,i/4,0,width*.70,.25,width]];
 }).flat():blocks;
 const bottom=Math.min(...hosts.map(p=>p.position[1]-p.size[1]/2));
 const top=Math.max(...hosts.map(p=>p.position[1]+p.size[1]/2));
 const diameter=object.dimensions.crownDiameter*(object.scale??object.dimensions.scale??1);
 const tint=new THREE.Color(colour).offsetHSL((look.tint-.5)*.045,(look.tint-.5)*.08,0);
 return tiers.map(([x,y,z,w,h,d])=>({role:'leaf',position:[x*diameter,bottom+(y+h/2)*(top-bottom),z*diameter],
  size:[w*diameter,h*(top-bottom),d*diameter],tint}));
}

function treePresentation(object,parts){
 if(!['tree','canopy-proxy'].includes(object.kind))return null;
 const proxy=object.profile==='canopy-proxy';
 const look=voxelTreeLook(object.x,object.z,object.treeHabitat);
 const stem=parts.find(p=>p.role==='bark'), hosts=parts.filter(p=>p.role==='leaf');
 if(object.form){
  const leaves=mappedCrown(object,look,hosts);
  const replacements=new Map(hosts.map((host,i)=>[host,leaves.filter((_,j)=>j%hosts.length===i)]));
  return {yaw:0,replacements};
 }
 const scale=object.scale??object.dimensions.scale??1;
 const stemTop=stem.size[1], height=object.dimensions.height*scale;
 const width=object.dimensions.crownDiameter*scale, base=proxy?height*.40:stemTop*.75;
 // Proxy size already varies through WorldCover scale. Keep rendered crown
 // corners and tops in the envelope consumed by the aerial clearance check.
 const leaves=voxelTreeCrown({...look,height:1},width,base,height-base,{fitRadius:proxy});
 for(const p of leaves){
  p.tint=new THREE.Color(0x7eb152).multiply(new THREE.Color(p.tint)).offsetHSL((look.tint-.5)*.045,0,0);
 }
 const forkTop=stemTop+Math.min(height-stemTop,.3)*.4;
 const branches=[-1,1].map(side=>({role:'bark',lodDetail:true,from:[0,proxy?base+stem.size[0]/2:stemTop*.62,0],
  to:[side*width*.125,forkTop,side*width*.046],width:stem.size[0]*.55}));
 const lower={...stem,position:[0,stemTop*.31,0],size:[stem.size[0],stemTop*.62,stem.size[2]]};
 const upper={...stem,position:[0,stemTop*.81,0],size:[stem.size[0]*.72,stemTop*.38,stem.size[2]*.72]};
 // Keep visual additions in the spatial partitions of the existing envelope.
 const replacements=new Map([[stem,[lower,upper,...branches]]]);
 hosts.forEach((host,i)=>replacements.set(host,leaves.filter((_,j)=>j%hosts.length===i)));
 return {yaw:look.yaw,replacements};
}
export function environmentLabel(object){
 const board=environmentParts(object).find(p=>p.role==='sign'),text=object.tags?.name;if(!board||!text)return null;
 return {text,width:board.size[0]*.94,height:board.size[1]*.88,position:[board.position[0],board.position[1],board.position[2]-board.size[2]/2-.003],yaw:Math.PI};
}
const up=new THREE.Vector3(0,1,0);
function componentTransform(part,transform={position:new THREE.Vector3(),rotation:new THREE.Quaternion(),size:new THREE.Vector3(),
 from:new THREE.Vector3(),to:new THREE.Vector3(),delta:new THREE.Vector3()}){
 const {position,rotation,size,from,to,delta}=transform;
 if(part.from){
  from.fromArray(part.from);to.fromArray(part.to);delta.subVectors(to,from);
  position.copy(from).add(to).multiplyScalar(.5);
  size.set(part.width,delta.length(),part.width);
  rotation.setFromUnitVectors(up,delta.normalize());
 }else{position.fromArray(part.position);size.fromArray(part.size);rotation.identity();}
 return transform;
}
// Store finished solid dimensions. The shared actor sweep adds body clearance.
export function environmentColliders(object,{baseElevation=0,parts=environmentParts(object)}={}){
 const rotation=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),object.yaw),result=[];
 let transform;
 const bounds=new THREE.Box3(),corner=new THREE.Vector3(),center=new THREE.Vector3(),size=new THREE.Vector3();
 const alongX=Math.cos(object.yaw),alongZ=-Math.sin(object.yaw);
 for(const part of parts){
  if(!part.solid)continue;
  transform=componentTransform(part,transform);
  const t=transform;
  bounds.makeEmpty();
  for(let i=0;i<8;i++){
   corner.set((i&1?1:-1)*t.size.x/2,(i&2?1:-1)*t.size.y/2,(i&4?1:-1)*t.size.z/2);
   bounds.expandByPoint(corner.applyQuaternion(t.rotation).add(t.position));
  }
  bounds.getCenter(center).applyQuaternion(rotation);bounds.getSize(size);
  result.push({x:object.x+center.x,z:object.z+center.z,alongX,alongZ,halfAlong:size.x/2,halfAcross:size.z/2,
   minY:baseElevation+bounds.min.y,maxY:baseElevation+bounds.max.y,kind:object.kind,environmentId:object.id,physicalSize:[size.x,size.y,size.z]});
 }
 return result;
}
function createWoodPass(unit, sources, shadowFrustum, shadow) {
 const capacity=sources.reduce((total,source)=>total+source.count,0);
 // Depth rendering uses the shared unit box and needs only the transforms.
 const geometry=shadow?unit:unit.clone();
 if(!shadow&&sources[0].geometry.hasAttribute('color'))geometry.setAttribute('color',sources[0].geometry.attributes.color.clone());
 const sizes=shadow?null:new THREE.InstancedBufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage);
 if(sizes)geometry.setAttribute('instancePartSize',sizes);
 const crownAttributes=[];
 if(!shadow)for(const name of ['instanceCrown','instanceCrownWindBase']){
  const source=sources[0].geometry.getAttribute(name);
  if(!source)continue;
  const attribute=new THREE.InstancedBufferAttribute(new Float32Array(capacity*source.itemSize),source.itemSize).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute(name,attribute);
  crownAttributes.push([name,attribute]);
 }
 const mesh=new THREE.InstancedMesh(geometry,sources[0].material,capacity);
 mesh.name=sources[0].name;
 mesh.userData.environment=true;
 mesh.userData.woodPass=shadow?'shadow':'main';
 mesh.userData.sharedGeometry=shadow;
 mesh.count=0;
 mesh.castShadow=shadow;
 mesh.receiveShadow=!shadow;
 mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
 if(!shadow)mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage);
 const attributes=shadow?[mesh.instanceMatrix]:[mesh.instanceMatrix,mesh.instanceColor,sizes,...crownAttributes.map(([,attribute])=>attribute)];
 // The original spatial batches remain the authoritative CPU ray targets.
 mesh.raycast=()=>{};
 const box=new THREE.Box3(),worldMatrix=new THREE.Matrix4(),inverse=new THREE.Matrix4();
 const previous=new THREE.Frustum(),local=new THREE.Frustum();
 const instance=new THREE.Matrix4(),instanceCenter=new THREE.Vector3();
 const detailDistance=35;
 let initialized=false, selected=[];
 mesh.boundingSphere=new THREE.Sphere();
 mesh.boundingBox=new THREE.Box3();
 mesh.intersectsFrustum=frustum=>{
  // WebGLShadowMap passes the directional light's own Frustum instance.
  // Select before Three.js uploads geometry and instance attributes.
  if((frustum===shadowFrustum)!==shadow)return false;
  if(initialized&&worldMatrix.equals(mesh.matrixWorld)&&frustum.planes.every((plane,i)=>plane.equals(previous.planes[i])))return mesh.count>0;
  initialized=true;
  worldMatrix.copy(mesh.matrixWorld);
  previous.copy(frustum);
  local.copy(frustum);
  inverse.copy(worldMatrix).invert();
  for(const plane of local.planes)plane.applyMatrix4(inverse);
  const visible=[];
  const near=local.planes[5];
  let sourceOrder=sources;
  if(!shadow){
   // Match the original opaque z order within this material and chunk.
   sourceOrder=[...sources].sort((a,b)=>near.distanceToPoint(a.boundingSphere.center)-near.distanceToPoint(b.boundingSphere.center)||a.id-b.id);
  }
  for(const source of sourceOrder){
   const cell=source.boundingBox;
   const singleSource=sources.length===1;
   if(singleSource?!local.intersectsSphere(source.boundingSphere):!local.intersectsBox(box.copy(cell).expandByScalar(.002)))continue;
   const contained=local.planes.every(({normal,constant})=>constant+
    normal.x*(normal.x<0?cell.max.x:cell.min.x)+
    normal.y*(normal.y<0?cell.max.y:cell.min.y)+
    normal.z*(normal.z<0?cell.max.z:cell.min.z)>.002);
   const details=shadow?null:source.userData.treeLodDetails;
   const useLod=details&&near.distanceToPoint(source.boundingSphere.center)+source.boundingSphere.radius>detailDistance;
   if(contained&&!useLod){
    visible.push(source,0,source.count);
    continue;
   }
   // Refine cells cut by the frustum and keep the source instance order.
   let start=-1;
   for(let i=0;i<source.count;i++){
    source.getMatrixAt(i,instance);
    const m=instance.elements;
    const x=(Math.abs(m[0])+Math.abs(m[4])+Math.abs(m[8]))*.5+.002;
    const y=(Math.abs(m[1])+Math.abs(m[5])+Math.abs(m[9]))*.5+.002;
    const z=(Math.abs(m[2])+Math.abs(m[6])+Math.abs(m[10]))*.5+.002;
    box.min.set(m[12]-x,m[13]-y,m[14]-z);
    box.max.set(m[12]+x,m[13]+y,m[14]+z);
    // Keep the trunk and at least three connected tiers at distance.
    const omit=useLod&&details[i]&&near.distanceToPoint(instanceCenter.set(m[12],m[13],m[14]))>detailDistance;
    if(!omit&&(contained||local.intersectsBox(box))){
     if(start<0)start=i;
    }else if(start>=0){
     visible.push(source,start,i);
     start=-1;
    }
   }
   if(start>=0)visible.push(source,start,source.count);
  }
  if(visible.length===selected.length&&visible.every((value,i)=>value===selected[i]))return mesh.count>0;
  selected=visible;
  mesh.count=0;
  mesh.boundingBox.makeEmpty();
  for(let i=0;i<visible.length;i+=3){
   const [source,start,end]=[visible[i],visible[i+1],visible[i+2]];
   mesh.instanceMatrix.array.set(source.instanceMatrix.array.subarray(16*start,16*end),16*mesh.count);
   if(sizes){
    mesh.instanceColor.array.set(source.instanceColor.array.subarray(3*start,3*end),3*mesh.count);
    sizes.array.set(source.geometry.attributes.instancePartSize.array.subarray(3*start,3*end),3*mesh.count);
    for(const [name,attribute] of crownAttributes){
     const n=attribute.itemSize;
     attribute.array.set(source.geometry.getAttribute(name).array.subarray(n*start,n*end),n*mesh.count);
    }
   }
   mesh.boundingBox.union(source.boundingBox);
   mesh.count+=end-start;
  }
  if(mesh.count){
   mesh.boundingBox.getBoundingSphere(mesh.boundingSphere);
   for(const attribute of attributes){
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0,mesh.count*attribute.itemSize);
    attribute.needsUpdate=true;
   }
  }
  return mesh.count>0;
 };
 return mesh;
}

export function createEnvironmentKit({materialFor,woodShadowFrustum=null,profiles=ENVIRONMENT_PROFILES,variants=ENVIRONMENT_VARIANTS,furnitureVariants=FURNITURE_VARIANTS}={}){
 const materials=new Map(),labels=new Map(),unit=new THREE.BoxGeometry(1,1,1);let disposed=false,time='day';
 let clockGlow=null;
 const lampIntensity=()=>clockGlow===null?(time==='night'?1.2:.15):THREE.MathUtils.lerp(.15,1.2,clockGlow);
 const material=role=>{if(!materials.has(role)){const m=materialFor(role);m.userData.worldShared=true;if(role==='leaf'){m.map=null;m.vertexColors=true;}if(role==='metal'){if(m.color?.isColor)m.color.setHex(0xffffff);if(typeof m.roughness==='number')m.roughness=.52;if(typeof m.metalness==='number')m.metalness=.35;}if(m.map)useInstancedSurfaceUV(m,m.map.userData.repeatMetres);if(role==='light'){if(m.emissive?.isColor)m.emissive.setHex(0xffd494);m.emissiveIntensity=lampIntensity();}materials.set(role,m);}return materials.get(role);};
 function build(entry,records,{heightAt=null,castShadow=true,woodPassBatching=false}={}){
  if(disposed)throw new Error('Environment kit disposed');const root=new THREE.Group();root.name='shared-environment';const batches=new Map(),objects=[];
  // Large forest chunks can stage tens of thousands of transforms. Keep the
  // original doubles for spatial partitioning without one Matrix4 per part.
  const blocks=[],blockSize=4096,stride=22,matrix=new THREE.Matrix4();
  const origin=new THREE.Vector3(),tint=new THREE.Color(),partTint=new THREE.Color();
  const transform={position:new THREE.Vector3(),rotation:new THREE.Quaternion(),size:new THREE.Vector3(),
   from:new THREE.Vector3(),to:new THREE.Vector3(),delta:new THREE.Vector3()};
  let partCount=0;
  const blockOf=slot=>blocks[Math.floor(slot/blockSize)];
  const offsetOf=slot=>slot%blockSize*stride;
  for(const row of records){
   const object=groundFurniture(resolveEnvironmentObject(row,{profiles,variants,furnitureVariants}),heightAt);if(!Number.isFinite(object.y))throw new RangeError('Environment object has no finite ground elevation');const q=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),object.yaw);objects.push(object);
   const parts=environmentParts(object);
   const presentation=treePresentation(object,parts);
   const rendered=parts.flatMap(p=>presentation?.replacements.get(p)??[p]);
   const treeRotation=presentation?.yaw?new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),object.yaw+presentation.yaw):q;
   const leaves=rendered.filter(part=>part.role==='leaf');
   let crown;
   if(leaves.length){
    const base=Math.min(...leaves.map(part=>part.position[1]-part.size[1]/2));
    const top=Math.max(...leaves.map(part=>part.position[1]+part.size[1]/2));
    const anchor=Math.max(base,...rendered.filter(part=>part.role==='bark').map(part=>
     part.from?Math.max(part.from[1],part.to[1])+part.width/2:part.position[1]+part.size[1]/2));
    crown={x:object.x-entry.originX,z:object.z-entry.originZ,base:object.y+base,top:object.y+top,anchor:object.y+anchor};
   }
   origin.set(object.x-entry.originX,object.y,object.z-entry.originZ);
   const itemFor=(part,rotation)=>{
    const t=componentTransform(part,transform);t.position.applyQuaternion(rotation).add(origin);t.rotation.premultiply(rotation);
    const defaultTint=part.role==='metal'?0x55606c:0xffffff;
    tint.set(part.role==='leaf'?(object.leafTint??0xffffff):(part.tint??defaultTint));
    if(part.role==='leaf'){
     tint.multiply(partTint.set(part.tint??0xffffff));
     const rawTier=THREE.MathUtils.clamp((object.y+part.position[1]-crown.base)/Math.max(.01,crown.top-crown.base),0,1);
     const smoothTier=rawTier*rawTier*(3-2*rawTier);
     const lumaGain=THREE.MathUtils.lerp(.90,1.14,smoothTier);
     tint.r*=lumaGain*THREE.MathUtils.lerp(.96,1.05,smoothTier);
     tint.g*=lumaGain*THREE.MathUtils.lerp(1.00,1.02,smoothTier);
     tint.b*=lumaGain*THREE.MathUtils.lerp(1.04,.93,smoothTier);
    }
    const slot=partCount++,offset=offsetOf(slot);
    if(offset===0)blocks.push(new Float64Array(blockSize*stride));
    const block=blockOf(slot);
    block.set(matrix.compose(t.position,t.rotation,t.size).elements,offset);
    t.size.toArray(block,offset+16);
    tint.toArray(block,offset+19);
    return {slot,id:object.id,crown,lodDetail:part.lodDetail};
   };
   const batchParts = [];
   for(const part of parts){
    const item=itemFor(part,q);
    const replacements=presentation?.replacements.get(part);
    if(replacements)item.replacements=replacements.map(p=>itemFor(p,p===part?q:treeRotation));
    batchParts.push(item);
    if(part.detailOf!=null){
     // Trim inherits the host part's spatial partition and material batch.
     (batchParts[part.detailOf].details??=[]).push(item);
    }else{
     if(!batches.has(part.role))batches.set(part.role,[]);
     batches.get(part.role).push(item);
    }
   }
   entry.furniture??=[];entry.furniture.push(...environmentColliders(object,{baseElevation:object.y,parts}));
   entry.environmentLightEmitters??=[];
   if(object.emitLight!==false)entry.environmentLightEmitters.push(...furnitureEmitters(object));
   const labelSpec=object.kind==='guidepost'?environmentLabel(object):null;
   if(labelSpec){
    const text=labelSpec.text,key=JSON.stringify([text,labelSpec.width,labelSpec.height,fontStack()]);if(!labels.has(key)){const texture=createSceneSignTexture(text,{width:labelSpec.width,height:labelSpec.height,background:'#e1e6dc',color:'#233d43'});const m=new THREE.MeshBasicMaterial({map:texture});m.userData.worldShared=true;m.userData.sign={...texture.userData.sign};labels.set(key,{texture,material:m});}
    const label=new THREE.Mesh(new THREE.PlaneGeometry(labelSpec.width,labelSpec.height),labels.get(key).material);label.position.fromArray(labelSpec.position);label.rotation.y=labelSpec.yaw;
    const group=new THREE.Group();group.position.set(object.x-entry.originX,object.y,object.z-entry.originZ);group.rotation.y=object.yaw;group.add(label);root.add(group);
   }
  }
  const evidence=[],woodSources=new Map();
  const partCentre=({slot})=>{
   const block=blockOf(slot),offset=offsetOf(slot);
   return [block[offset+12],block[offset+13],block[offset+14]];
  };
  for(const [role,all]of batches)for(const partition of partitionRenderItems(all,partCentre,{
   trianglesPerItem:12,maxTriangles:role==='leaf'||role==='bark'?12288:undefined
  })){
   const parts=partition.flatMap(item=>item.replacements??(item.details?[item,...item.details]:[item]));
   if(!parts.length)continue;
   const geometry=unit.clone(),sizes=new Float32Array(parts.length*3),colors=new Float32Array(parts.length*3);
   geometry.setAttribute('instancePartSize',new THREE.InstancedBufferAttribute(sizes,3));
   if(role==='leaf')setCanopyAttributes(geometry,parts.map(p=>p.crown));
   const mesh=new THREE.InstancedMesh(geometry,material(role),parts.length);mesh.name=`environment-${role}`;
   mesh.instanceColor=new THREE.InstancedBufferAttribute(colors,3);
   for(const [i,{slot}] of parts.entries()){
    const block=blockOf(slot),offset=offsetOf(slot);
    for(let k=0;k<16;k++)mesh.instanceMatrix.array[i*16+k]=block[offset+k];
    for(let k=0;k<3;k++){sizes[i*3+k]=block[offset+16+k];colors[i*3+k]=block[offset+19+k];}
   }
   const isLightRole=role==='light';
   mesh.castShadow=isLightRole?false:castShadow;mesh.receiveShadow=!isLightRole;mesh.computeBoundingBox();mesh.computeBoundingSphere();const centre=mesh.boundingBox.getCenter(new THREE.Vector3()),cell=renderCellKey(centre.x,centre.y,centre.z);mesh.userData.environment=true;mesh.userData.renderCell=cell;mesh.userData.instanceOwners=parts.map(p=>p.id);root.add(mesh);evidence.push({role,cell,instances:parts.length,metreUv:!!mesh.material.map,dimensionEntries:geometry.attributes.instancePartSize.count,castShadow:mesh.castShadow});
   if(woodPassBatching&&woodShadowFrustum&&(role==='leaf'||role==='bark')){
    if(parts.some(p=>p.lodDetail))mesh.userData.treeLodDetails=Uint8Array.from(parts,p=>Number(Boolean(p.lodDetail)));
    if(!woodSources.has(role))woodSources.set(role,[]);
    woodSources.get(role).push(mesh);
   }
  }
  batches.clear();
  blocks.length=0;
  entry.group.add(root);
  function attachWoodPasses(){
   for(const sources of woodSources.values()){
    if(sources.length<2&&!sources[0].userData.treeLodDetails)continue;
    for(const source of sources)source.intersectsFrustum=()=>false;
    root.add(createWoodPass(unit,sources,woodShadowFrustum,false));
    if(castShadow)root.add(createWoodPass(unit,sources,woodShadowFrustum,true));
   }
   woodSources.clear();
  }
  return {root,objects,batches:evidence,attachWoodPasses};
 }
 function updateLamp(){if(materials.has('light'))materials.get('light').emissiveIntensity=lampIntensity();}
 return {build,setTime(mode){time=mode;clockGlow=null;updateLamp();},
  setLightingSample(sample){time=sample.time;clockGlow=sample.glow.lamp;updateLamp();},evidence:()=>({version:ENVIRONMENT_VERSION,materials:materials.size,labelTextures:labels.size,disposed,roles:[...materials].map(([role,m])=>({role,metreUv:!!m.map,emissiveIntensity:m.emissiveIntensity,worldShared:m.userData.worldShared}))}),dispose(){for(const m of materials.values())m.dispose();for(const v of labels.values()){v.material.dispose();v.texture.dispose();}materials.clear();labels.clear();unit.dispose();disposed=true;}};
}
