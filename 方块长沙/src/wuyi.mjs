import {poleSiteClear} from './eye-level-streetscape.mjs';
import {groundFurniture} from './street-furniture.mjs';
import {allowsMotorMarkings} from './road-sections.mjs';
import {COMMERCIAL_LIGHT_COLORS} from './building-facade-look.mjs';
import { blendPreset } from './time-of-day.mjs';
import {finishedGroundGeometry,finishedGroundGeometrySteps} from './city-surfaces.mjs';
import {createEnvironmentKit,resolveEnvironmentObject,environmentCrownRadius} from './environment-objects.mjs';
import {furniturePlacementAllowed,FURNITURE_EXCLUSIONS} from './street-furniture-sites.mjs';
import {createPlantingBed,rectangularPlantingRegion,PLANTING_PROFILES} from './planting-beds.mjs';
import {ACTOR_BODY} from './actor-motion.mjs';
import {visibleObjectSubjects} from './scene-subjects.mjs';
import {canvasFont} from './typography.mjs';
import {createSceneSignTexture,createTightSceneSignTexture} from './scene-signs.mjs';
import {createImmutableRenderPool} from './immutable-render-pool.mjs';
import * as THREE from 'three';
import {applyFacadeUV,createBuildingGeometry,addBuildingFoundation,createFacadeHalos} from './building-facade.mjs';
import {createBuildingVolumeSet,volumeSpansAt} from './building-volumes.mjs';
import {IFS_MASSING} from './wuyi-massing.mjs';
import {indoorRetailVolumes,resolveIndoorRetail,renderIndoorRetail} from './indoor-retail.mjs';
import {circulationVolumes,createCirculation,renderCirculation,bindPublicApproaches} from './circulation.mjs';
import {HEIWADO_RETAIL,APPLE_RETAIL,retailRecess,LANDSCAPE_CORES,LANDSCAPE_CORE_BASIS,CENTRAL_COURT,inCentralCourt,WUYI_CLADDING,wuyiFacadeBands}from'./wuyi-place.mjs';
import {retailEdgeAt,retailEdgeForSpan,composeRetailShell,createRetailFrontage,createPathFrontage,alignRetailToLevels} from './retail-frontage.mjs';
import {createFacadePath} from './facade-wall-plan.mjs';
import {levelElevation,bindRetailLevels} from './building-levels.mjs';
import {WUYI_LEVELS} from './wuyi-levels.mjs';
import {IFS_STREET_RETAIL} from './wuyi-retail.mjs';
import {wuyiFacadeRegions} from './wuyi-facades.mjs';
import {FACADE_PATTERNS} from './building-appearance.mjs';
import {createCityMaterial} from './city-materials.mjs';
import {createPixelPalette,boxSurfaceUV} from './pixel-surfaces.mjs';
import {decorateWuyiEntrances} from './wuyi-entrances.mjs';
import {decorateSurfaceMetroExits}from'./wuyi-metro-render.mjs';
import {isUndergroundOpening,WUYI_SURFACE_OPENINGS} from './wuyi-underground.mjs';
import { WUYI } from './wuyi-data.mjs';
import { inWuyi, wuyiStart, wuyiGround } from './wuyi-bounds.mjs';
export { inWuyi, wuyiStart, wuyiGround };
import { resolveWuyiHeight, HEIGHT_DECISIONS } from './wuyi-heights.mjs';
import { SCULPTURE_SITE,WUYI_PATHS, inPolygon, pathDistance, isWuyiGarden, heiwadoFascias,heiwadoCurvedFootprint } from './wuyi-site.mjs';
import {createPlanarIndex,furnitureBounds} from './planar-index.mjs';
import {walkSurface,createWalkSurfaceIndex} from './walk-spaces.mjs';
import {clipGroundWalkPath,registerWalkConnection} from './walk-connections.mjs';
import {instanceFacadeRelief} from './facade-relief-instances.mjs';
import {partitionRenderGeometry} from './render-batches.mjs';
import {batchScenicStaticMeshes,SCENIC_QUERY_LAYER} from './scenic-static-batches.mjs';
import {createIndoorResidencyManager} from './indoor-residency.mjs';

const IFS_PODIUM_ID='527545435';
let cachedInteriorData=null;
let interiorDataPromise=null;
export function isWuyiInteriorLoaded(){return cachedInteriorData!==null;}
export function loadWuyiInteriorData(){
 if(cachedInteriorData)return Promise.resolve(cachedInteriorData);
 if(!interiorDataPromise){
  interiorDataPromise=Promise.all([
   import('./wuyi-circulation-plan.mjs'),
   import('./wuyi-indoor-retail.mjs'),
  ]).then(([circulationModule,indoorRetailModule])=>{
   cachedInteriorData={
    IFS_CIRCULATION:circulationModule.IFS_CIRCULATION,
    IFS_INDOOR_RETAIL:indoorRetailModule.IFS_INDOOR_RETAIL,
   };
   return cachedInteriorData;
  }).catch(error=>{
   interiorDataPromise=null;
   throw error;
  });
 }
 return interiorDataPromise;
}
function disposeOwnedSubtree(root){
 root.traverse(o=>{
  if(o.isInstancedMesh&&o.name==='facade-relief-instances'){o.dispose?.();return;}
  if(o.isInstancedMesh)o.dispose();
  if(o.geometry)o.geometry.dispose();
  const materials=Array.isArray(o.material)?o.material:o.material?[o.material]:[];
  for(const m of materials){
   if(m?.userData?.immutablePooled)continue;
   if(m?.userData?.worldShared===false){
    if(!m.map?.userData?.sharedSurface)m.map?.dispose();
    if(m.emissiveMap&&m.emissiveMap!==m.map)m.emissiveMap.dispose();
    m.dispose();
   }
  }
 });
}
function findReliefUnitBox(root){
 let found=null;
 root?.traverse(o=>{if(!found&&o.isInstancedMesh&&o.name==='facade-relief-instances'&&o.geometry)found=o.geometry;});
 return found;
}
function isVisibilityBoundaryNode(node,isBoundary=null){
 if(isBoundary&&isBoundary(node))return true;
 const ud=node.userData;
 if(ud?.referenceLabel||ud?.dynamicVisibility||ud?.visibilityBoundary||
    ud?.visibilityRoot||ud?.visibilityControl||ud?.independentVisibility||
    ud?.indoorResidency||ud?.indoorRetail||ud?.retailRenderLevel)return true;
 const name=node.name||'';
 if(name==='source-indoor-retail'||name==='source-circulation'||
    name.startsWith('indoor-retail-')||name==='wuyi-sunken-commercial-assembly')return true;
 return false;
}
export function batchWuyiStaticSubtree(root,{transparentMaterials=null,skipSubtree=null,isVisibilityBoundary=null}={}){
 root.updateMatrixWorld(true);
 const rootInverse=new THREE.Matrix4().copy(root.matrixWorld).invert();
 const relMatrix=new THREE.Matrix4();
 const buckets=new Map();
 const nestedContainers=[];
 const visit=node=>{
  if(!node.visible||node.userData.tianxinRefined||node.animations?.length)return;
  if(skipSubtree&&node!==root&&skipSubtree(node))return;
  if(node!==root&&isVisibilityBoundaryNode(node,isVisibilityBoundary)){
   if(node.children.length)nestedContainers.push(node);
   return;
  }
  if(node.isMesh){
   const material=node.material;
   if(node.layers.mask===1&&!node.isInstancedMesh&&!node.isBatchedMesh&&!node.isSkinnedMesh&&
      node.children.length===0&&material&&!Array.isArray(material)&&!material.isShaderMaterial&&
      !material.wireframe&&!material.displacementMap&&!material.transmission&&
      ((!material.transparent&&material.opacity>=1)||Boolean(transparentMaterials?.has(material)))&&
      !node.userData.sharedGeometry&&!node.userData.facadeRelief&&!node.userData.scenicStaticSource&&
      !node.userData.scenicStaticBatch&&!node.userData.buildingVolume&&!node.userData.referenceLabel&&
      !node.userData.floorSection&&node.name!=='source-contour-ribbon'&&
      !node.morphTargetInfluences?.length&&
      node.onBeforeRender===THREE.Object3D.prototype.onBeforeRender&&
      node.onAfterRender===THREE.Object3D.prototype.onAfterRender){
    const {attributes,morphAttributes}=node.geometry;
    if(attributes.position&&attributes.normal&&!Object.keys(morphAttributes).length&&
       !Object.keys(attributes).some(k=>k!=='position'&&k!=='normal'&&k!=='uv'&&k!=='color')){
     relMatrix.multiplyMatrices(rootInverse,node.matrixWorld);
     if(relMatrix.determinant()>0){
      const key=`${material.id}:${node.castShadow}:${node.receiveShadow}:${node.renderOrder}:${node.frustumCulled}:${node.customDepthMaterial?.id??''}:${node.customDistanceMaterial?.id??''}`;
      let list=buckets.get(key);
      if(!list){list=[];buckets.set(key,list);}
      list.push({mesh:node,matrix:relMatrix.clone()});
     }
    }
   }
  }
  for(const child of node.children)visit(child);
 };
 visit(root);
 for(const entries of buckets.values()){
  if(entries.length<2)continue;
  const source=entries[0].mesh,material=source.material;
  const hasColor=entries.some(e=>Boolean(e.mesh.geometry.attributes.color));
  const colorSize=entries.some(e=>e.mesh.geometry.attributes.color?.itemSize===4)?4:3;
  const positions=[],normals=[],uvs=[],colors=[];
  for(const {mesh,matrix} of entries){
   const g=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry.clone();
   g.applyMatrix4(matrix);
   const {position,normal,uv,color}=g.attributes;
   const start=Math.max(0,mesh.geometry.drawRange.start),end=Math.min(position.count,start+mesh.geometry.drawRange.count);
   for(let tri=start;tri+2<end;tri+=3){
    for(let v=0;v<3;v++){
     const i=tri+v;
     positions.push(position.getX(i),position.getY(i),position.getZ(i));
     normals.push(normal.getX(i),normal.getY(i),normal.getZ(i));
     uvs.push(uv?.getX(i)??0,uv?.getY(i)??0);
     if(hasColor){
      colors.push(color?.getX(i)??1,color?.getY(i)??1,color?.getZ(i)??1);
      if(colorSize===4)colors.push(color?.itemSize===4?color.getW(i):1);
     }
    }
   }
   g.dispose();
  }
  if(!positions.length)continue;
  const mergedGeometry=new THREE.BufferGeometry();
  mergedGeometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  mergedGeometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  mergedGeometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  if(hasColor)mergedGeometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,colorSize));
  mergedGeometry.computeBoundingBox();
  mergedGeometry.computeBoundingSphere();
  const batch=new THREE.Mesh(mergedGeometry,material);
  batch.name='wuyi-static-batch';
  batch.castShadow=source.castShadow;
  batch.receiveShadow=source.receiveShadow;
  batch.renderOrder=source.renderOrder;
  batch.frustumCulled=source.frustumCulled;
  batch.customDepthMaterial=source.customDepthMaterial;
  batch.customDistanceMaterial=source.customDistanceMaterial;
  batch.userData.scenicStaticBatch=true;
  root.add(batch);
  for(const {mesh} of entries){
   // Plain shop panes own no query surface. The combined glass and the
   // storefront furniture records retain the visual and collision boundaries.
   if(mesh.userData.batchOnlyRetailPane){
    mesh.removeFromParent();
    mesh.geometry.dispose();
    continue;
   }
   mesh.userData.scenicStaticSource=true;
   mesh.layers.set(SCENIC_QUERY_LAYER);
  }
 }
 for(const nested of nestedContainers){
  batchWuyiStaticSubtree(nested,{transparentMaterials,skipSubtree,isVisibilityBoundary});
 }
}
function mergeStaticGroupMeshes(root,{volumeTriangles=8192}={}){
 const groups=[];
 root.traverse(o=>{if(o.isGroup)groups.push(o);});
 for(const group of groups){
  if(group.children.length<2||group.userData.tianxinRefined)continue;
  const references=new Map(),batches=new Map();
  for(const mesh of group.children)if(mesh.isMesh)references.set(mesh.geometry,(references.get(mesh.geometry)??0)+1);
  for(const mesh of group.children){
   const material=mesh.material;
   if(!mesh.isMesh||!material||Array.isArray(material)||mesh.isInstancedMesh||mesh.isSkinnedMesh||!mesh.visible||
      mesh.userData.sharedGeometry||mesh.userData.facadeRelief||mesh.userData.scenicStaticSource||mesh.userData.scenicStaticBatch||
      references.get(mesh.geometry)>1||mesh.morphTargetInfluences?.length||
      mesh.onBeforeRender!==THREE.Object3D.prototype.onBeforeRender||mesh.onAfterRender!==THREE.Object3D.prototype.onAfterRender)continue;
   const {attributes,morphAttributes}=mesh.geometry;
   if(!attributes.position||!attributes.normal||Object.keys(morphAttributes).length)continue;
   if(Object.keys(attributes).some(k=>k!=='position'&&k!=='normal'&&k!=='uv'&&k!=='color'))continue;
   const volume=Boolean(volumeTriangles&&mesh.userData.buildingVolume);
   const key=`${material.id}:${volume}:${mesh.castShadow??''}:${mesh.receiveShadow??''}:${mesh.layers.mask??''}:${mesh.renderOrder??''}:${mesh.frustumCulled??''}:${mesh.customDepthMaterial?.uuid??''}:${mesh.customDistanceMaterial?.uuid??''}`;
   let list=batches.get(key);if(!list){list=[];batches.set(key,list);}
   list.push(mesh);
  }
  const removed=new Set();
  for(const meshes of batches.values()){
   if(meshes.length<2)continue;
   const [source]=meshes,material=source.material;
   const colorSize=meshes.some(m=>m.geometry.attributes.color?.itemSize===4)?4:3;
   const positions=[],normals=[],uvs=[],colors=[];
   for(const mesh of meshes){
    if(mesh.matrixAutoUpdate)mesh.updateMatrix();
    const g=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry.clone();
    g.applyMatrix4(mesh.matrix);
    const {position,normal,uv,color}=g.attributes;
    const start=Math.max(0,mesh.geometry.drawRange.start),end=Math.min(position.count,start+mesh.geometry.drawRange.count);
    const order=mesh.matrix.determinant()<0?[0,2,1]:[0,1,2];
    for(let tri=start;tri+2<end;tri+=3)for(const v of order){
     const i=tri+v;
     positions.push(position.getX(i),position.getY(i),position.getZ(i));
     normals.push(normal.getX(i),normal.getY(i),normal.getZ(i));
     uvs.push(uv?.getX(i)??0,uv?.getY(i)??0);
     colors.push(color?.getX(i)??1,color?.getY(i)??1,color?.getZ(i)??1);
     if(colorSize===4)colors.push(color?.itemSize===4?color.getW(i):1);
    }
    g.dispose();
   }
   const mergedGeometry=new THREE.BufferGeometry();
   mergedGeometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
   mergedGeometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
   mergedGeometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
   mergedGeometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,colorSize));
   mergedGeometry.computeBoundingSphere();
   const maxTriangles=volumeTriangles&&source.userData.buildingVolume?volumeTriangles:undefined;
   const parts=partitionRenderGeometry(mergedGeometry,{maxTriangles});
   for(const mesh of meshes){removed.add(mesh);mesh.parent=null;mesh.geometry.dispose();}
   for(const part of parts){
    if(!part.boundingSphere)part.computeBoundingSphere();
    const merged=new THREE.Mesh(part,material);
    merged.castShadow=source.castShadow;merged.receiveShadow=source.receiveShadow;
    merged.layers.mask=source.layers.mask;merged.renderOrder=source.renderOrder;
    merged.frustumCulled=source.frustumCulled;
    merged.customDepthMaterial=source.customDepthMaterial;
    merged.customDistanceMaterial=source.customDistanceMaterial;
    group.add(merged);
   }
  }
  if(removed.size){
   const children=group.children;
   let write=0;
   for(const child of children)if(!removed.has(child))children[write++]=child;
   children.length=write;
  }
 }
}
function refreshEntrySpatial(entry,buildingId,collisionFootprints,{rebuildWalk=true}={}){
 if(Array.isArray(entry.buildings)&&collisionFootprints){
  const prev=entry.buildings.find(b=>b.id===buildingId);
  if(prev){
   for(let i=entry.buildings.length-1;i>=0;i--)if(entry.buildings[i].id===buildingId)entry.buildings.splice(i,1);
   for(const fp of collisionFootprints)entry.buildings.push({id:buildingId,chunkKey:prev.chunkKey,volumeId:prev.volumeId,height:prev.height,sourceKey:prev.sourceKey,...fp});
   if(entry.buildingIndex){
    entry.buildingIndex=createPlanarIndex(entry.buildings,({polygon})=>({
     minX:Math.min(...polygon.map(p=>p[0])),maxX:Math.max(...polygon.map(p=>p[0])),
     minZ:Math.min(...polygon.map(p=>p[1])),maxZ:Math.max(...polygon.map(p=>p[1])),
    }));
   }
  }
 }
 if(rebuildWalk&&entry.walkSurfaceIndex&&entry.group){
  const oldObstacles=new Set(entry.walkSurfaceIndex.obstacles??[]);
  entry.walkSurfaceIndex.dispose?.();
  if(Array.isArray(entry.furniture)&&oldObstacles.size){
   for(let i=entry.furniture.length-1;i>=0;i--)if(oldObstacles.has(entry.furniture[i]))entry.furniture.splice(i,1);
  }
  entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);
  if(entry.walkBounds){
   entry.walkBounds.makeEmpty();
   const supportBounds=new THREE.Box3(),localSize=new THREE.Vector3();
   entry.group.updateMatrixWorld(true);
   entry.group.traverse(mesh=>{
    if(!mesh.userData.walkSurface&&!mesh.userData.walkSolid)return;
    const {geometry,matrixWorld}=mesh;
    if(!geometry?.boundingBox)geometry?.computeBoundingBox();
    const box=geometry?.boundingBox;
    if(!box||box.isEmpty())return;
    supportBounds.copy(box).applyMatrix4(matrixWorld);
    localSize.set(Math.max(Math.abs(box.min.x),Math.abs(box.max.x)),Math.max(Math.abs(box.min.y),Math.abs(box.max.y)),Math.max(Math.abs(box.min.z),Math.abs(box.max.z)));
    const m=matrixWorld.elements,gain=Math.max(Math.abs(m[0])+Math.abs(m[4])+Math.abs(m[8]),Math.abs(m[2])+Math.abs(m[6])+Math.abs(m[10]));
    entry.walkBounds.union(supportBounds.expandByScalar(.001+Math.max(1,localSize.x,localSize.y,localSize.z)*gain*2**-23));
   });
  }
  entry.furniture??=[];entry.furniture.push(...entry.walkSurfaceIndex.obstacles);
 }
 if(entry.furnitureIndex&&Array.isArray(entry.furniture)){
  entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
 }
}

// Original pixel materials. Reference photographs guide form, never become textures.
const inside = inWuyi;

function configureFacadeTexture(t,size){
 t.colorSpace=THREE.SRGBColorSpace;
 t.magFilter=THREE.LinearFilter;
 t.minFilter=THREE.LinearMipmapLinearFilter;
 t.generateMipmaps=true;
 t.anisotropy=8;
 t.wrapS=t.wrapT=THREE.RepeatWrapping;
 t.userData.resolution=size;
 t.needsUpdate=true;
 return t;
}
function linearFill(g,x0,y0,x1,y1,stops,fallback){
 if(typeof g?.createLinearGradient==='function'){
  const grad=g.createLinearGradient(x0,y0,x1,y1);
  if(grad&&typeof grad.addColorStop==='function'){
   for(const [offset,color] of stops)grad.addColorStop(offset,color);
   return grad;
  }
 }
 return fallback;
}
function texture(draw,size=512){
 if(typeof document==='undefined'||typeof document.createElement!=='function'){
  const fallback=new Uint8Array([234,226,212,255,228,220,206,255,228,220,206,255,234,226,212,255]);
  const t=new THREE.DataTexture(fallback,2,2,THREE.RGBAFormat);
  t.userData.headlessFallback=true;
  return configureFacadeTexture(t,size);
 }
 const c=document.createElement('canvas');c.width=c.height=size;
 const g=c.getContext?.('2d');
 if(g)draw(g,size);
 return configureFacadeTexture(new THREE.CanvasTexture(c),size);
}
const hash=(a,b)=>{const n=Math.sin(a*127.1+b*311.7)*43758.5453;return n-Math.floor(n);};
function whiteCladding(){return texture((g,s)=>{
 g.fillStyle=linearFill(g,0,0,0,s,[[0,'#f2ede2'],[.5,'#ebe4d6'],[1,'#e2d9c8']],'#ebe4d6');
 g.fillRect(0,0,s,s);
 // Fine dry-hung architectural stone-composite relief with coffered diamond facets.
 const step=s/16;
 for(let row=0;row<16;row++)for(let col=0;col<16;col++){
  const x=col*step,y=row*step,v=hash(col+3,row+11);
  g.fillStyle=v>.66?'rgba(255,252,246,0.28)':v<.33?'rgba(176,164,146,0.14)':'rgba(241,234,221,0.18)';
  g.fillRect(x+1,y+1,step-2,step-2);
  g.fillStyle='rgba(255,253,248,0.42)';
  g.beginPath();g.moveTo(x+step*.5,y+2);g.lineTo(x+step-2,y+step*.5);g.lineTo(x+step*.5,y+step*.5);g.closePath();g.fill();
  g.fillStyle='rgba(154,142,124,0.18)';
  g.beginPath();g.moveTo(x+step*.5,y+step-2);g.lineTo(x+2,y+step*.5);g.lineTo(x+step*.5,y+step*.5);g.closePath();g.fill();
  g.strokeStyle='#cfc6b6';g.lineWidth=1.1;
  g.beginPath();g.moveTo(x+step*.5,y+1);g.lineTo(x+step-1,y+step*.5);g.lineTo(x+step*.5,y+step-1);g.lineTo(x+1,y+step*.5);g.closePath();g.stroke();
 }
 // Horizontal architectural dry-hung expansion seams and subtle mineral grain.
 for(let row=0;row<4;row++){
  const y=row*(s/4);
  g.fillStyle='#b9ae9c';g.fillRect(0,y,s,2);
  g.fillStyle='rgba(255,252,245,0.55)';g.fillRect(0,y+2,s,1.5);
 }
 for(let i=0;i<320;i++){
  const gx=hash(i,17)*s,gy=hash(i,31)*s,a=.05+hash(i,47)*.07;
  g.fillStyle=i%2?`rgba(130,118,100,${a})`:`rgba(255,252,245,${a})`;
  g.fillRect(gx,gy,1.5,1.5);
 }
},512);}
function heiwadoCladding(){return texture((g,s)=>{
 // Warm ivory dry-hung porcelain & limestone architectural cladding with large-format
 // staggered courses, champagne-bronze vertical reveal fins and crisp spandrel belt lines.
 g.fillStyle=linearFill(g,0,0,0,s,[[0,'#f4efe4'],[.52,'#ede5d6'],[1,'#e3d9c7']],'#ede5d6');
 g.fillRect(0,0,s,s);
 const rows=4,cols=4,rowH=s/rows,colW=s/cols;
 const tones=['#f5f0e5','#efe7d8','#e9e0cf','#f2ecdf'];
 for(let row=0;row<rows;row++){
  const y=row*rowH,offset=(row%2)*(colW*.5);
  for(let col=-1;col<=cols;col++){
   const x=col*colW+offset;
   const tone=tones[Math.floor(hash(col+row*9+5,row+19)*tones.length)];
   g.fillStyle=tone;
   g.fillRect(x+2,y+2,colW-4,rowH-4);
   g.fillStyle=linearFill(g,x,y,x,y+rowH,[[0,'rgba(255,253,248,0.28)'],[.5,'rgba(255,252,246,0)'],[1,'rgba(132,118,98,0.14)']],'rgba(255,253,248,0.10)');
   g.fillRect(x+2,y+2,colW-4,rowH-4);
   g.fillStyle='rgba(255,253,248,0.52)';
   g.fillRect(x+2,y+2,colW-4,2.5);
   g.fillRect(x+2,y+2,2.5,rowH-4);
   g.fillStyle='rgba(128,116,98,0.24)';
   g.fillRect(x+2,y+rowH-4,colW-4,2);
   g.fillStyle='#a69b88';
   g.fillRect(x-1,y,2,rowH);
  }
  g.fillStyle='#9f937f';g.fillRect(0,y-1,s,2.2);
  g.fillStyle='rgba(255,253,247,0.54)';g.fillRect(0,y+1.2,s,1.5);
 }
 // Horizontal architectural cornice / belt course bands at top and bottom of each panel repeat.
 g.fillStyle='#f8f4ea';g.fillRect(0,0,s,8);
 g.fillStyle='#c4b7a0';g.fillRect(0,8,s,3);
 g.fillStyle='rgba(96,86,70,0.26)';g.fillRect(0,11,s,3.5);
 g.fillStyle='rgba(96,86,70,0.24)';g.fillRect(0,s-12,s,3);
 g.fillStyle='#d2c6b0';g.fillRect(0,s-9,s,5.5);
 g.fillStyle='#948774';g.fillRect(0,s-3.5,s,3.5);
 // Subtle champagne vertical bay ribs for crisp medium/far daylight rhythm.
 for(const fx of [0,s*.5]){
  g.fillStyle='rgba(98,86,68,0.28)';g.fillRect(fx+7,0,3.5,s);
  g.fillStyle='#b7a485';g.fillRect(fx,0,7,s);
  g.fillStyle='#e1d3ba';g.fillRect(fx+1.5,0,2.5,s);
 }
 // Fine ceramic mineral texture.
 for(let i=0;i<360;i++){
  const gx=hash(i,19)*s,gy=hash(i,37)*s,a=.04+hash(i,53)*.06;
  g.fillStyle=i%2?`rgba(136,124,106,${a})`:`rgba(255,253,247,${a})`;
  g.fillRect(gx,gy,1.5,1.5);
 }
},512);}
function heiwadoCurtainWall(){return texture((g,s)=>{
 // Curved retail podium curtain-wall glazing with warm illuminated shop interiors,
 // sky-tinted glass reflection and crisp champagne-aluminum mullion framing.
 const cols=FACADE_PATTERNS.glazing.columns,colW=s/cols;
 g.fillStyle=linearFill(g,0,0,0,s,[[0,'#4f6778'],[.18,'#7c9cb0'],[.50,'#69899e'],[.84,'#577487'],[1,'#425766']],'#69899e');
 g.fillRect(0,0,s,s);
 for(let col=0;col<cols;col++){
  const bx=col*colW,warm=.26+hash(col+4,11)*.18;
  g.fillStyle=linearFill(g,bx,s*.16,bx,s*.86,[[0,`rgba(250,224,174,${warm*.65})`],[.45,`rgba(242,202,138,${warm})`],[1,`rgba(116,122,130,${warm*.35})`]],`rgba(242,202,138,${warm})`);
  g.fillRect(bx+4,s*.15,colW-8,s*.71);
  g.fillStyle='rgba(255,244,218,0.22)';
  g.fillRect(bx+6,s*.19,colW-12,s*.045);
  g.fillStyle='rgba(222,239,248,0.16)';
  g.beginPath();g.moveTo(bx+4,s*.15);g.lineTo(bx+colW*.60,s*.15);g.lineTo(bx+colW*.22,s*.85);g.lineTo(bx+4,s*.85);g.closePath();g.fill();
 }
 // Top & bottom anodized spandrel shadow bands.
 g.fillStyle=linearFill(g,0,0,0,s*.14,[[0,'#3b4e5c'],[1,'#536b7c']],'#475d6d');
 g.fillRect(0,0,s,s*.14);
 g.fillStyle=linearFill(g,0,s*.86,0,s,[[0,'#4f6676'],[1,'#364854']],'#435765');
 g.fillRect(0,s*.86,s,s*.14);
 // Horizontal champagne-silver aluminum transoms.
 for(const [ty,th] of [[0,6],[s*.138,5],[s*.52,3],[s*.86,5],[s-4,4]]){
  g.fillStyle='#4e5860';g.fillRect(0,ty+th,s,2);
  g.fillStyle='#c9c4b8';g.fillRect(0,ty,s,th);
  g.fillStyle='#ede8dc';g.fillRect(0,ty,s,Math.max(1,th*.32));
 }
 // Vertical aluminum mullions.
 for(let col=0;col<cols;col++){
  const x=col*colW;
  g.fillStyle='#485258';g.fillRect(x-1,0,8,s);
  g.fillStyle='#cfc9bc';g.fillRect(x,0,6,s);
  g.fillStyle='#f0ebe0';g.fillRect(x+1,0,2,s);
 }
},512);}
function heiwadoCurtainEmissive(){return texture((g,s)=>{
 // Warm staggered night-time commercial showcase & mall gallery windows.
 g.fillStyle='#000000';
 g.fillRect(0,0,s,s);
 const cols=FACADE_PATTERNS.glazing.columns,colW=s/cols;
 for(let col=0;col<cols;col++){
  const v=hash(col+9,23);
  if(v<.24)continue;
  const bx=col*colW;
  const hi=v>.64?'#ffd99b':'#f2c583',mid=v>.64?'#e8a85c':'#cf9354',lo='#6e4d2e';
  g.fillStyle=linearFill(g,bx,s*.16,bx,s*.84,[[0,hi],[.48,mid],[1,lo]],mid);
  g.fillRect(bx+7,s*.16,colW-14,s*.68);
  // Crisp interior ceiling light strip.
  g.fillStyle='rgba(255,244,214,0.82)';
  g.fillRect(bx+9,s*.19,colW-18,s*.04);
  // Subtle transom silhouette.
  g.fillStyle='#000000';
  g.fillRect(bx+6,s*.518,colW-12,s*.014);
 }
},512);}
function podiumPanels(glazed=false){return texture((g,s)=>{
 if(glazed){
  // High-craft pale blue-gray low-E commercial curtain wall with clear aluminum mullions,
  // inter-storey spandrel shadow and subtle warm interior retail depth.
  const cols=FACADE_PATTERNS.glazing.columns,colW=s/cols;
  g.fillStyle=linearFill(g,0,0,0,s,[[0,'#546e7f'],[.16,'#88a9bc'],[.48,'#7295aa'],[.82,'#5f7f93'],[1,'#475e6e']],'#7295aa');
  g.fillRect(0,0,s,s);
  // Subtle warm interior lighting glow & retail depth per bay.
  for(let col=0;col<cols;col++){
   const bx=col*colW,warmth=.14+hash(col+2,7)*.14;
   g.fillStyle=linearFill(g,bx,s*.22,bx,s*.82,[[0,`rgba(232,208,166,${warmth*.55})`],[.45,`rgba(222,192,144,${warmth})`],[1,`rgba(98,118,132,${warmth*.35})`]],`rgba(222,192,144,${warmth})`);
   g.fillRect(bx+4,s*.20,colW-8,s*.64);
   // Faint horizontal interior ceiling louver bands.
   g.fillStyle='rgba(246,232,204,0.16)';
   g.fillRect(bx+6,s*.24,colW-12,s*.04);
   g.fillStyle='rgba(52,70,84,0.18)';
   g.fillRect(bx+6,s*.52,colW-12,s*.025);
   // Subtle diagonal sky reflection sheen across each glass pane.
   g.fillStyle='rgba(220,238,246,0.15)';
   g.beginPath();g.moveTo(bx+4,s*.18);g.lineTo(bx+colW*.62,s*.18);g.lineTo(bx+colW*.24,s*.82);g.lineTo(bx+4,s*.82);g.closePath();g.fill();
  }
  // Top and bottom floor-slab spandrel shadow bands with crisp frit transition.
  g.fillStyle=linearFill(g,0,0,0,s*.17,[[0,'#3e5260'],[.75,'#4d6575'],[1,'#5a7486']],'#4d6575');
  g.fillRect(0,0,s,s*.165);
  g.fillStyle=linearFill(g,0,s*.84,0,s,[[0,'#516a7a'],[.4,'#445a68'],[1,'#384b58']],'#445a68');
  g.fillRect(0,s*.84,s,s*.16);
  // Crisp horizontal anodized aluminum transoms + underside shadow lips.
  for(const [ty,th] of [[0,7],[s*.162,5],[s*.50,3],[s*.838,5],[s-4,4]]){
   g.fillStyle='#566168';g.fillRect(0,ty+th,s,2);
   g.fillStyle='#bcc4c8';g.fillRect(0,ty,s,th);
   g.fillStyle='#e2e7ea';g.fillRect(0,ty,s,Math.max(1,th*.32));
  }
  // Crisp vertical champagne-silver aluminum mullions.
  for(let col=0;col<cols;col++){
   const x=col*colW;
   g.fillStyle='#4a545b';g.fillRect(x-1,0,8,s);
   g.fillStyle='#c4c9cb';g.fillRect(x,0,6,s);
   g.fillStyle='#e5e9eb';g.fillRect(x+1,0,2,s);
  }
  return;
 }
 // Warm cream / light champagne dry-hung natural stone cladding (Changsha IFS / Wangfujing / New World style).
 g.fillStyle=linearFill(g,0,0,0,s,[[0,'#eee6d7'],[.5,'#e6dcc9'],[1,'#dfd3be']],'#e6dcc9');
 g.fillRect(0,0,s,s);
 const rows=3,cols=4,rowH=s/rows,colW=s/cols;
 const tones=['#efe7d8','#e9e0ce','#e4d9c5','#ece3d2'];
 // Staggered dry-hung stone slabs with quarry variation, bevel catch-lights and recessed mortar joints.
 for(let row=0;row<rows;row++){
  const y=row*rowH,offset=(row%2)*(colW*.5);
  for(let col=-1;col<=cols;col++){
   const x=col*colW+offset;
   const idx=Math.floor(hash(col+row*7+13,row+5)*tones.length);
   g.fillStyle=tones[idx];
   g.fillRect(x+2,y+2,colW-4,rowH-4);
   // Subtle top-to-bottom stone face gradation.
   g.fillStyle=linearFill(g,x,y,x,y+rowH,[[0,'rgba(255,252,245,0.22)'],[.5,'rgba(255,252,245,0)'],[1,'rgba(128,113,92,0.14)']],'rgba(255,252,245,0.08)');
   g.fillRect(x+2,y+2,colW-4,rowH-4);
   // Fine horizontal travertine veining inside each slab.
   for(let v=0;v<3;v++){
    const vy=y+12+hash(col*11+v,row*17+3)*(rowH-24);
    g.fillStyle=v%2?'rgba(166,151,129,0.14)':'rgba(255,252,246,0.22)';
    g.fillRect(x+5,vy,colW-10,1.5);
   }
   // Chamfered bevel highlight (top/left) & soft bevel shadow (bottom/right).
   g.fillStyle='rgba(255,253,248,0.52)';
   g.fillRect(x+2,y+2,colW-4,2.5);
   g.fillRect(x+2,y+2,2.5,rowH-4);
   g.fillStyle='rgba(124,110,90,0.26)';
   g.fillRect(x+2,y+rowH-4.5,colW-4,2.5);
   g.fillRect(x+colW-4.5,y+2,2.5,rowH-4);
   // Crisp vertical dry-hung shadow seam.
   g.fillStyle='#9b8f7c';
   g.fillRect(x-1,y,2.5,rowH);
  }
  // Crisp horizontal course joint.
  g.fillStyle='#958976';g.fillRect(0,y-1,s,2.5);
  g.fillStyle='rgba(255,252,246,0.48)';g.fillRect(0,y+1.5,s,1.5);
 }
 // Subtle natural stone mineral speckles across the tile.
 for(let i=0;i<520;i++){
  const gx=hash(i,13)*s,gy=hash(i,29)*s,sz=1+hash(i,41)*1.4,a=.05+hash(i,59)*.08;
  g.fillStyle=i%3?`rgba(138,124,104,${a})`:`rgba(255,252,245,${a*1.1})`;
  g.fillRect(gx,gy,sz,sz);
 }
 // Top & bottom architectural cornice / coping trim lines.
 g.fillStyle='#f5efe3';g.fillRect(0,0,s,9);
 g.fillStyle='#c4b69e';g.fillRect(0,9,s,3);
 g.fillStyle='rgba(92,80,64,0.34)';g.fillRect(0,12,s,4);
 g.fillStyle='rgba(92,80,64,0.28)';g.fillRect(0,s-13,s,3);
 g.fillStyle='#cfc2ac';g.fillRect(0,s-10,s,6);
 g.fillStyle='#8c7f6c';g.fillRect(0,s-4,s,4);
 // Refined vertical champagne anodized aluminum accent fins at primary bay divisions.
 for(const fx of [0,s*.5]){
  g.fillStyle='rgba(88,76,58,0.34)';g.fillRect(fx+8,0,4,s);
  g.fillStyle='#a99473';g.fillRect(fx,0,8,s);
  g.fillStyle='#d9c8aa';g.fillRect(fx+1.5,0,3,s);
  g.fillStyle='#f2e7d2';g.fillRect(fx+2,0,1.2,s);
 }
},512);}
function retailMarble(){const t=texture((g,s)=>{g.fillStyle='#302b2a';g.fillRect(0,0,s,s);for(let i=0;i<9;i++){g.strokeStyle=i%3?'#776653':'#b59c74';g.lineWidth=i%3?1:2;g.beginPath();for(let y=0;y<=s;y+=8){const x=(i*29+Math.sin(y*.026+i)*8+y*.16)%s;y?g.lineTo(x,y):g.moveTo(x,y);}g.stroke();}},128);t.userData.repeatMetres=3;return t;}
// Abstract display inside the existing L1 pane. Colours and layout are estimates.
const showcaseBays=[
 {wall:'#a17b5c', fascia:'#684532', layout:'shelves'},
 {wall:'#65574c', fascia:'#283b39', layout:'entry'},
 {wall:'#bf996e', fascia:'#6d483c', layout:'display'},
 {wall:'#79634f', fascia:'#51402e', layout:'counter'},
 {wall:'#4e4941', fascia:'#364745', layout:'closed'},
 {wall:'#ad8d68', fascia:'#5e4336', layout:'display'},
 {wall:'#96806a', fascia:'#484132', layout:'shelves'},
 {wall:'#6f6657', fascia:'#494b3b', layout:'entry'},
];
function heiwadoShowcase(){return texture((g,s)=>{
 const w=s/showcaseBays.length;
 for(const [bay,{wall,fascia,layout}] of showcaseBays.entries()){
  g.save();g.translate(bay*w,0);g.scale(w/64,s/128);
  g.fillStyle='#32332e';g.fillRect(0,0,64,128);
  g.fillStyle=wall;g.fillRect(3,17,58,106);
  g.fillStyle=fascia;g.fillRect(3,4,58,15);
  g.fillStyle='#cfb790';g.fillRect(9,10,layout==='entry'?46:25,2);
  g.fillStyle=layout==='closed'?'#635948':'#e0bb81';
  g.fillRect(6,23,52,3);
  g.fillStyle='#55483a';g.fillRect(5,105,54,18);
  if(layout==='shelves'){
   for(const y of [48,72,96]){
    g.fillStyle='#56483a';g.fillRect(7,y-19,50,19);
    for(let i=0;i<5;i++){
     const h=5+Math.floor(hash(i+bay,y)*12);
     g.fillStyle=['#c3aa88','#749697','#a36f60'][(i+bay)%3];
     g.fillRect(9+i*9,y-h,5,h);
    }
    g.fillStyle='#c5a375';g.fillRect(7,y,50,2);
   }
  }else if(layout==='display'){
   const x=bay===2?12:32;
   g.fillStyle='#61483b';g.fillRect(x,62,16,35);
   g.fillStyle='#dfbf91';g.fillRect(x-4,96,24,9);
   g.fillStyle='#eee1ba';g.fillRect(x+5,53,6,10);
  }else if(layout==='entry'){
   g.fillStyle='#46514a';g.fillRect(14,39,36,83);
   g.fillStyle='#a9926c';g.fillRect(27,55,10,67);
  }else if(layout==='counter'){
   g.fillStyle='#d7bf9e';g.fillRect(8,73,48,9);
   g.fillStyle='#735543';g.fillRect(10,82,44,25);
  }else{
   g.fillStyle='#524d43';g.fillRect(6,28,52,90);
   g.fillStyle='#6b6354';for(let y=32;y<118;y+=7)g.fillRect(6,y,52,2);
  }
  g.restore();
 }
},512);}
function heiwadoBrand(group,x,y,z,w,h,rotation){
 const c=document.createElement('canvas');c.width=1536;c.height=Math.round(1536*h/w);const g=c.getContext('2d'),q=c.height*.78,left=c.width*.13,top=(c.height-q)/2;
 g.fillStyle='#b91f3b';g.fillRect(left,top,q,q);
 // An original drawing of the photo-visible white/green bird emblem, not a downloaded texture.
 g.save();g.translate(left+q*.5,top+q*.53);g.fillStyle='#ffffff';g.beginPath();g.moveTo(-q*.38,-q*.16);g.bezierCurveTo(-q*.18,-q*.13,-q*.08,q*.17,q*.12,q*.24);g.bezierCurveTo(q*.28,q*.19,q*.36,.0,q*.4,-q*.08);g.bezierCurveTo(q*.13,q*.04,-q*.03,-q*.14,-q*.2,-q*.27);g.closePath();g.fill();
 g.fillStyle='#439a78';g.beginPath();g.moveTo(-q*.06,-q*.08);g.bezierCurveTo(-q*.04,-q*.4,q*.13,-q*.46,q*.29,-q*.45);g.bezierCurveTo(q*.32,-q*.2,q*.19,-q*.05,-q*.06,-q*.08);g.fill();g.restore();
 g.font=canvasFont(c.height*.75,700);g.textAlign='left';g.textBaseline='middle';g.fillStyle='#b91f3b';g.fillText('平和堂',left+q+c.height*.2,c.height*.52);
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;t.anisotropy=4;const m=new THREE.MeshBasicMaterial({map:t,transparent:true,toneMapped:false});m.userData.worldShared=false;m.userData.sign={text:'平和堂',font:g.font,basis:'2025 dated photograph, emblem redrawn'};
 const o=new THREE.Mesh(new THREE.PlaneGeometry(w,h),m);o.position.set(x,y,z);o.rotation.y=rotation;group.add(o);return o;
}

function extruded(polygon,height,material,base=0){const shape=new THREE.Shape();polygon.forEach(([x,z],i)=>i?shape.lineTo(x,-z):shape.moveTo(x,-z));shape.closePath();const g=new THREE.ExtrudeGeometry(shape,{depth:height,bevelEnabled:false});g.rotateX(-Math.PI/2);uvWorld(g,12,16);const o=new THREE.Mesh(g,material);o.position.y=base;o.castShadow=o.receiveShadow=true;return o;}
export function smoothHeiwadoArcNormals(geometry,originX=0,originZ=0){
 const p=geometry.attributes.position,n=geometry.attributes.normal,cx=-2785.41-originX,cz=214.67-originZ,rx=46.26,rz=38.78;
 for(let i=0;i<p.count;i++){const x=p.getX(i)-cx,z=p.getZ(i)-cz;if(Math.abs(n.getY(i))>.1||x>.01||z>.01||Math.abs(x*x/(rx*rx)+z*z/(rz*rz)-1)>.015)continue;const nx=x/(rx*rx),nz=z/(rz*rz),l=Math.hypot(nx,nz);if(l)n.setXYZ(i,nx/l,0,nz/l);}
 n.needsUpdate=true;return geometry;
}
function beam(group,m,a,b,width=.18){const av=new THREE.Vector3(...a),bv=new THREE.Vector3(...b),o=new THREE.Mesh(boxSurfaceUV(new THREE.BoxGeometry(width,av.distanceTo(bv),width),m.map?.userData.repeatMetres||1),m);o.position.copy(av.add(bv).multiplyScalar(.5));o.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),bv.sub(new THREE.Vector3(...a)).normalize());o.castShadow=o.receiveShadow=true;group.add(o);return o;}
function windowLights(){return texture((g,s)=>{
 g.fillStyle='#000';g.fillRect(0,0,s,s);
 for(let y=0;y<4;y++)for(let x=0;x<8;x++){
  if(hash(x+8,y+9)<.48)continue;
  g.fillStyle=['#d99f5d','#8d9fa6','#b2926d','#e0b982'][Math.floor(hash(x,y+16)*4)];
  g.fillRect(x*s/8+3,y*s/4+10,s/8-6,s/4-16);
 }
});}
function uvWorld(geometry,scaleX=12,scaleY=18){const p=geometry.attributes.position,n=geometry.attributes.normal,u=new Float32Array(p.count*2);for(let i=0;i<p.count;i++){u[i*2]=(Math.abs(n.getY(i))>.5?p.getX(i):Math.abs(n.getX(i))>.5?p.getZ(i):p.getX(i))/scaleX;u[i*2+1]=(Math.abs(n.getY(i))>.5?p.getZ(i):p.getY(i))/scaleY;}geometry.setAttribute('uv',new THREE.BufferAttribute(u,2));}
function box(group,m,x,y,z,sx,sy,sz){const geometry=new THREE.BoxGeometry(sx,sy,sz);if(m.map?.userData.repeatMetres)boxSurfaceUV(geometry,m.map.userData.repeatMetres);const o=new THREE.Mesh(geometry,m);o.position.set(x,y+sy/2,z);o.castShadow=o.receiveShadow=true;group.add(o);return o;}
function sign(group,text,x,y,z,w,h,rotation=0,bg='#243d46',fg='#fff1cb',illuminated=false,pool=null){
 const str=String(text??'');
 if(bg!=null&&h>0&&w/h>2.2&&!str.includes('\n')){
  const tight=createTightSceneSignTexture(str,{width:w,height:h,background:null,color:fg,pool});
  const t=tight.texture;
  const createBoardMat=()=>{
   const m=illuminated
    ?new THREE.MeshLambertMaterial({color:bg,side:THREE.FrontSide})
    :new THREE.MeshBasicMaterial({color:bg,side:THREE.FrontSide,toneMapped:false,transparent:false,depthWrite:true});
   m.userData.worldShared=false;
   m.userData.sign={...t.userData.sign};
   return m;
  };
  const boardMat=pool
   ?pool.acquireMaterial({
    model:illuminated?'diffuse':'basic',
    color:bg,
    map:null,
    side:THREE.FrontSide,
    toneMapped:illuminated,
    transparent:false,
    depthWrite:true,
    environmentScope:'none',
   },createBoardMat,{immutable:true}).material
   :createBoardMat();
  const createLabelMat=()=>{
   const m=illuminated
    ?new THREE.MeshLambertMaterial({map:t,emissive:0xffffff,emissiveMap:t,emissiveIntensity:.72,side:THREE.FrontSide,transparent:true,alphaTest:.05,depthWrite:false})
    :new THREE.MeshBasicMaterial({map:t,side:THREE.FrontSide,toneMapped:false,transparent:true,alphaTest:.05,depthWrite:false});
   if(illuminated)m.userData.bloomRole='sign';
   m.userData.worldShared=false;
   m.userData.sign={...t.userData.sign};
   return m;
  };
  const labelMat=pool
   ?pool.acquireMaterial({
    model:illuminated?'diffuse':'basic',
    map:t,
    emissive:illuminated?0xffffff:null,
    emissiveMap:illuminated?t:null,
    emissiveIntensity:illuminated?.72:1,
    side:THREE.FrontSide,
    toneMapped:illuminated,
    transparent:true,
    alphaTest:.05,
    depthWrite:false,
    bloomRole:illuminated?'sign':null,
    environmentScope:'none',
   },createLabelMat,{immutable:true}).material
   :createLabelMat();
  const o=new THREE.Mesh(new THREE.PlaneGeometry(w,h),boardMat);
  const tightMeta={...t.userData.tightSign,canvasWidth:tight.canvasWidth,canvasHeight:tight.canvasHeight,patchWidthMeters:tight.patchWidthMeters,patchHeightMeters:tight.patchHeightMeters};
  o.userData.referenceLabel=true;
  o.userData.sign={...t.userData.sign};
  o.userData.tightSign=tightMeta;
  const patchW=Math.min(w,tight.patchWidthMeters),patchH=Math.min(h,tight.patchHeightMeters);
  const labelMesh=new THREE.Mesh(new THREE.PlaneGeometry(patchW,patchH),labelMat);
  labelMesh.position.z=.005;
  labelMesh.userData.referenceLabel=true;
  labelMesh.userData.sign={...t.userData.sign};
  labelMesh.userData.tightSign=tightMeta;
  o.add(labelMesh);
  o.position.set(x,y,z);o.rotation.y=rotation;group.add(o);return o;
 }
 const t=createSceneSignTexture(text,{width:w,height:h,background:bg,color:fg,pool});
 const createMat=()=>{
  const m=illuminated
   ?new THREE.MeshLambertMaterial({map:t,emissive:0xffffff,emissiveMap:t,emissiveIntensity:.72})
   :new THREE.MeshBasicMaterial({map:t,side:THREE.FrontSide,toneMapped:false,transparent:bg==null,depthWrite:bg!=null});
  if(illuminated)m.userData.bloomRole='sign';
  m.userData.worldShared=false;m.userData.sign={...t.userData.sign};
  return m;
 };
 const m=pool
  ?pool.acquireMaterial({
   model:illuminated?'diffuse':'basic',
   map:t,
   emissive:illuminated?0xffffff:null,
   emissiveMap:illuminated?t:null,
   emissiveIntensity:illuminated?.72:1,
   side:THREE.FrontSide,
   toneMapped:illuminated,
   transparent:!illuminated&&bg==null,
   depthWrite:illuminated||bg!=null,
   bloomRole:illuminated?'sign':null,
   environmentScope:'none',
  },createMat,{immutable:true}).material
  :createMat();
 const o=new THREE.Mesh(new THREE.PlaneGeometry(w,h),m);o.userData.referenceLabel=true;o.position.set(x,y,z);o.rotation.y=rotation;group.add(o);return o;
}
function footprintSurface(polygon,m,y,holes=[]){const s=new THREE.Shape();polygon.forEach(([x,z],i)=>i?s.lineTo(x,-z):s.moveTo(x,-z));s.closePath();for(const ring of holes){const h=new THREE.Path();ring.forEach(([x,z],i)=>i?h.lineTo(x,-z):h.moveTo(x,-z));h.closePath();s.holes.push(h);}const g=new THREE.ShapeGeometry(s);g.rotateX(-Math.PI/2);uvWorld(g,8,8);const o=new THREE.Mesh(g,m);o.position.y=y;o.receiveShadow=true;return o;}
// Keep authored surfaces inside their owning tile before sampling its terrain.
export function clipTilePolygon(poly,size=1024){for(const[axis,bound,greater]of[[0,0,true],[0,size,false],[1,0,true],[1,size,false]]){const out=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],ai=greater?a[axis]>=bound:a[axis]<=bound,bi=greater?b[axis]>=bound:b[axis]<=bound;if(ai)out.push(a);if(ai!==bi){const t=(bound-a[axis])/(b[axis]-a[axis]);out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);}}poly=out;if(poly.length<3)return[];}return poly;}
export function createWuyiKit({anisotropy=1,surfaces=null,levelSchedules=WUYI_LEVELS,createMaterial=createCityMaterial,environmentSource=null,plantingProfiles=PLANTING_PROFILES,outdoorPavement=null,outdoorGrass=null,prepareOutdoorRoad=null,streamingRenderDetails=false,onInteriorHydrated=null,eagerInterior=false,pool=null}={}){
 const renderPool=pool??createImmutableRenderPool();
 const ownsPool=!pool;
 const kitSign=(group,text,x,y,z,w,h,rotation=0,bg='#243d46',fg='#fff1cb',illuminated=false)=>sign(group,text,x,y,z,w,h,rotation,bg,fg,illuminated,renderPool);
 const mat=(color,extra={})=>{const m=createMaterial(color,extra);m.userData.worldShared=true;return m;};
 const ownsSurfaces=!surfaces;surfaces??=createPixelPalette({anisotropy});
 const facadeHalos=createFacadeHalos();
 const lights=windowLights(),glass=mat(0xffffff,{map:surfaces.texture('glass'),metalness:.08,roughness:.28,emissive:0xffffff,emissiveMap:lights,emissiveIntensity:.04}),stone=mat(0xf2eee2,{map:surfaces.texture('stone-facade'),emissive:0xffffff,emissiveMap:lights,emissiveIntensity:.025});
 const pavement=mat(0xffffff,{map:surfaces.texture('paving')}),asphalt=mat(0xffffff,{map:surfaces.texture('asphalt')}),trim=mat(0xd5ddda,{emissive:0x7cadca,emissiveIntensity:0}),dark=mat(0x31464e),cream=mat(0xd9d5c8),wood=mat(0x946d45),leaf=mat(0xffffff,{map:surfaces.texture('leaf')}),trunk=mat(0xffffff,{map:surfaces.texture('bark')}),hedge=mat(0x53733b),glow=mat(0xffeed0,{emissive:0xffdf9d,emissiveIntensity:.15}),red=mat(0xa55743);
 const grass=outdoorGrass??mat(0xffffff,{map:surfaces.texture('grass')});
 const white=mat(0xf8f5ee,{map:whiteCladding(),roughness:.68,metalness:.06,emissive:0xd9d4c7,emissiveIntensity:.12}),aqua=mat(0xc0e5de,{map:surfaces.texture('glass'),roughness:.24,metalness:.18}),goldLeaf=mat(0xd0b545),bronze=mat(0x785d3c),flower=mat(0xd7a441),sculpture=mat(0xe9ebe1,{metalness:.25,roughness:.4}),clearGlass=mat(0xc9e6df,{transparent:true,opacity:.28,roughness:.18,side:THREE.DoubleSide}),orange=mat(0xd67b2a);
 const heiwadoWhite=mat(0xfaf7f0,{map:heiwadoCladding(),roughness:.64,metalness:.04});
 const heiwadoGlass=mat(0xeef5f8,{map:heiwadoCurtainWall(),emissive:0xffdfa8,emissiveMap:heiwadoCurtainEmissive(),emissiveIntensity:0,roughness:.24,metalness:.26});
 const podiumStone=mat(0xf8f3e8,{map:podiumPanels(),roughness:.78,metalness:.04}),podiumGlass=mat(0xeef6f9,{map:podiumPanels(true),roughness:.22,metalness:.28}),retailMarbleMaterial=mat(0xffffff,{map:retailMarble()});
 const gradientGlass=mat(0xffffff,{vertexColors:true,transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true});
 const paneGlass=mat(0xc9e6df,{transparent:true,opacity:.28,roughness:.18,side:THREE.DoubleSide,forceSinglePass:true});
 // Thin cladding ribbons share the real exterior plane. Depth bias prevents
 // coplanar flicker without expanding the building into its bounding rectangle.
 const ribbonTrim=trim.clone();ribbonTrim.polygonOffset=true;ribbonTrim.polygonOffsetFactor=-1;ribbonTrim.polygonOffsetUnits=-1;
 const facadeMetal=mat(0x5b5852,{roughness:.38,metalness:.62}),facadePale=mat(0xe8e1d4,{roughness:.72,metalness:.06}),facadeLight=mat(0xfff0d2,{emissive:0xffe6b4,emissiveIntensity:.4});
 const crownTrim=ribbonTrim.clone();
 const crownLighting={day:0,sunset:.07,night:.32,estimated:true};
 crownTrim.emissive.setHex(COMMERCIAL_LIGHT_COLORS.violet).multiplyScalar(8/crownLighting.night);
 crownTrim.userData.bloomRole='sign';crownTrim.emissiveIntensity=crownLighting.day;
 crownTrim.userData.crownLighting=crownLighting;
 const showcaseAtlas=heiwadoShowcase();
 const showcase=mat(0xffffff,{map:showcaseAtlas,emissiveMap:showcaseAtlas,emissive:0xffdfb4,emissiveIntensity:0,transparent:true,opacity:.58,roughness:.24,side:THREE.DoubleSide});
 showcase.name='heiwado-l1-showcase';showcase.userData.estimated=true;
 glass.userData.bloomRole=stone.userData.bloomRole='window';
 prepareOutdoorRoad?.(asphalt,'asphalt');
 const pooled=[facadeMetal,facadePale,facadeLight,podiumStone,podiumGlass,retailMarbleMaterial,gradientGlass,ribbonTrim,heiwadoWhite,heiwadoGlass,glass,stone,pavement,asphalt,trim,dark,cream,wood,leaf,trunk,hedge,glow,red,white,aqua,goldLeaf,bronze,flower,sculpture,clearGlass,paneGlass,showcase,orange];
 if(!outdoorGrass)pooled.push(grass);
 for(const m of pooled)for(const t of[m.map,m.emissiveMap])if(t){
  const next=Math.max(t.anisotropy||1,anisotropy);
  if(t.anisotropy!==next){t.anisotropy=next;t.needsUpdate=true;}
 }
 for(const [name,m]of Object.entries({glass,aqua,sculpture,clearGlass})){m.name=`city-${name}`;m.userData.cityMaterial.colourSource={state:'authored-default',source:null,observedAt:null,basis:'existing model inputs; colour and optical values remain estimates'};}
 const interiorWall=mat(0xd8d4c8),interiorCeiling=mat(0xefeee7);pooled.push(interiorWall,interiorCeiling);
 const indoorFloor=mat(0xe9dfc8,{map:surfaces.texture('paving')}),indoorDisplay=mat(0x343533),indoorMannequin=mat(0xe9e4d8);pooled.push(indoorFloor,indoorDisplay,indoorMannequin);
 const indoorMaterials={floor:indoorFloor,wall:interiorWall,ceiling:interiorCeiling,back:glow,metal:facadeMetal,glass:paneGlass,light:facadeLight,stone:cream,wood,display:indoorDisplay,mannequin:indoorMannequin};
 const claddingMaterials={podiumStone,podiumGlass,heiwadoWhite,heiwadoGlass,dark,pavement,facadeMetal,facadePale,facadeLight,interiorWall,interiorCeiling};
 const retailMaterials={pavement,cream,dark,trim,clearGlass:paneGlass,gradientGlass,wood,glow,red,orange,aqua,retailMarble:retailMarbleMaterial};
 const buildings=new Map(),objects=new Map(),siteRoots=[],lampPositions=[],releasedEntries=new WeakSet(),indoorResidencies=new Map();let currentEnvironmentTime='day',disposed=false,labelsVisible=true,fallbackReliefUnitBox=null,lastResidencyPlayerPos=null;
 function registerIndoorResidency(entry,manager){
  if(!indoorResidencies.has(entry))indoorResidencies.set(entry,[]);
  indoorResidencies.get(entry).push(manager);
  entry.indoorResidencies=indoorResidencies.get(entry);
  return manager;
 }
 function updateIndoorResidency(playerPos,nowMs=Date.now()){
  if(playerPos&&Number.isFinite(playerPos.x)&&Number.isFinite(playerPos.z))lastResidencyPlayerPos={x:playerPos.x,y:Number.isFinite(playerPos.y)?playerPos.y:null,z:playerPos.z};
  for(const managers of indoorResidencies.values())for(const manager of managers)manager.update(playerPos,nowMs);
 }
 function requestInteriorHydrate(reason='explicit'){
  const tasks=[];
  for(const managers of indoorResidencies.values())for(const manager of managers)tasks.push(manager.requestHydrate(reason));
  return Promise.all(tasks);
 }
 const noShadowMaterials=new Set([glow,facadeLight,crownTrim,ribbonTrim,clearGlass,paneGlass,gradientGlass,showcase]);
 const batchableTransparent=new Set([clearGlass,paneGlass]);
 const shadowSize=new THREE.Vector3();
 function applyWuyiShadowPolicy(root,{pruneRecessed=false}={}){
  root.traverse(o=>{
   if(!o.isMesh||!o.castShadow)return;
   const mats=Array.isArray(o.material)?o.material:[o.material];
   const hasNoShadowMat=mats.some(m=>!m||m.isMeshBasicMaterial||m.isShaderMaterial||m.transparent||noShadowMaterials.has(m)||m.userData?.bloomRole==='sign'||m.userData?.bloomRole==='lamp');
   const parentName=o.parent?.name??'';
   const inRecessedShop=pruneRecessed||parentName==='ifs-tower-ribs'||parentName==='heiwado-uniqlo'||parentName==='heiwado-curved-street'||parentName.startsWith('court-west-')||parentName.startsWith('court-east-');
   if(hasNoShadowMat||inRecessedShop||o.userData.referenceLabel||o.userData.decorativeVisual||o.userData.facadeRelief||
      o.name==='motor-lane-dash'||o.name==='wuyi-stepped-planter'||o.name==='wuyi-layered-mountain-sculpture'){
    o.castShadow=false;
    return;
   }
   if(o.userData.buildingVolume||o.userData.walkSurface||o.userData.walkSolid||o.isInstancedMesh||!o.geometry)return;
   if(!o.geometry.boundingBox)o.geometry.computeBoundingBox();
   const bb=o.geometry.boundingBox;
   if(!bb||bb.isEmpty())return;
   bb.getSize(shadowSize);
   shadowSize.x*=Math.abs(o.scale.x);shadowSize.y*=Math.abs(o.scale.y);shadowSize.z*=Math.abs(o.scale.z);
   const maxDim=Math.max(shadowSize.x,shadowSize.y,shadowSize.z);
   const dims=[shadowSize.x,shadowSize.y,shadowSize.z].sort((a,b)=>a-b);
   // Prune shadows on thin decorative strips, mullions, nozzles, and low trim while preserving primary massing.
   if(maxDim<=0.6||(dims[0]<=0.22&&dims[1]<=0.22)||(dims[0]<=0.16&&shadowSize.y<=1.5)){
    o.castShadow=false;
   }
  });
 }
 function optimizeAsyncSubtrees(roots,entry,sharedUnitBox=null){
  // If buildChunk has not yet run its instancing + static-merge pass, world.mjs will optimize these roots directly.
  if(!entry.cameraOccluders)return;
  for(const root of roots){
   if(!root)continue;
   applyWuyiShadowPolicy(root);
   if(entry.instanceWuyiRelief){
    instanceFacadeRelief(root,()=>sharedUnitBox??findReliefUnitBox(entry.group)??(fallbackReliefUnitBox??=new THREE.BoxGeometry(1,1,1)));
   }
   batchWuyiStaticSubtree(root,{transparentMaterials:batchableTransparent});
   mergeStaticGroupMeshes(root,{volumeTriangles:8192});
   batchScenicStaticMeshes(root,{includeRetailDetails:streamingRenderDetails});
  }
 }
 const signsByEntry=new Map();
 let signGlow=0;
 function setSignGlow(value){
  signGlow=value;
  for(const signs of signsByEntry.values())for(const sign of signs)sign.emissiveIntensity=THREE.MathUtils.lerp(.72,4,signGlow);
 }
 const environmentKit=createEnvironmentKit({materialFor:role=>{const original={bark:trunk,leaf,wood,stone:cream,metal:dark,light:glow,sign:cream}[role];const material=mat(original.color.getHex(),{map:role==='metal'?surfaces.texture('iron'):role==='wood'?surfaces.texture('wood'):original.map,emissive:original.emissive,emissiveIntensity:original.emissiveIntensity});if(role==='light')material.userData.bloomRole='lamp';return material;}});
 function ground(entry,sample,x,z,offset=.03){return (sample(entry,x+entry.originX,z+entry.originZ)??0)+offset;}
 function detailBuilding(building,geometry,y,entry,{sampleGround}={}){
  const id=String(building.id),known=WUYI.features[id];if(!known)return null;const tower=['527545451','527545453'].includes(id),podium=id==='527545435',hospital=id==='273260415';
  const halos=[];
  const wetSigns=[];
  const ps=building.polygon,center=ps.reduce((a,p)=>[a[0]+p[0]/ps.length,a[1]+p[1]/ps.length],[0,0]);if(!inside(...center))return null;
  const adopted=resolveWuyiHeight(building),levels=levelSchedules[id],height=levels?.topMeters??adopted.heightMeters;
  // Keep the common terrain seam even when a place supplies its own cladding.
  // Open landscape canopies retain their actual supports and clear underside.
  if(known.kind!=='landscape-canopy')addBuildingFoundation(geometry,{building,entry,dimensions:adopted,baseElevation:y,sampleGround});
  const footprint=building.facadeFootprint??building.sourceFootprint??building;
  const facadeRings=[footprint.polygon,...(footprint.holes??[])].map(r=>r.map(([x,z])=>[x-entry.originX,z-entry.originZ]));
  // Both existing glass/stone tiles contain four storeys. Reuse the ordinary
  // city edge projection so diagonal walls keep the same physical bay width.
  // Replacement volumes provide their own UVs. The source mesh still supplies
  // foundation, height and facade projection evidence before it is disposed.
  const replaceSourceMesh=tower||podium||id==='52072595'||known.kind==='landscape-canopy';
  const facadeMapping=applyFacadeUV(geometry,{rings:facadeRings,dimensions:{heightMeters:height,levels:adopted.levels},writeAttributes:!replaceSourceMesh,
   rules:{bayWidth:tower?18:16,floorHeight:4,roofShade:.79},repeatHeightMeters:levels?4*(levelElevation(levels,'L2')-levelElevation(levels,'L1')):adopted.levels>0?4*height/adopted.levels:16});
  const group=new THREE.Group(),mesh=new THREE.Mesh(geometry,tower||height>90?glass:stone);mesh.position.y=y;mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);
  const foundationVertices=(geometry.userData.foundationTriangles??0)*3;
  if(foundationVertices){const bodyVertices=geometry.attributes.position.count-foundationVertices;geometry.clearGroups();geometry.addGroup(0,bodyVertices,0);geometry.addGroup(bodyVertices,foundationVertices,1);mesh.material=[mesh.material,pavement];}
  const xs=ps.map(p=>p[0]-entry.originX),zs=ps.map(p=>p[1]-entry.originZ),minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs),cx=(minX+maxX)/2,cz=(minZ+maxZ)/2,w=maxX-minX,d=maxZ-minZ;
  group.name=`wuyi-building-${id}`;group.userData={osmId:id,name:building.name,heightMeters:height,sourceHeightMeters:adopted.sourceHeightMeters,heightDecision:adopted.decision,heightEvidence:HEIGHT_DECISIONS[id]??null,reviewRequired:adopted.reviewRequired,heightSource:building.heightSource,geometryHeightMeters:(geometry.computeBoundingBox(),geometry.boundingBox.max.y-Math.max(0,geometry.boundingBox.min.y)),verification:'source-footprint; facade authored from references; not fidelity-approved'};group.userData.ownerKey=entry.key??null;buildings.set(id,group.userData);if(!objects.has(id))objects.set(id,new Set());objects.get(id).add(group);
  group.userData.foundation={dropMeters:-(geometry.userData.foundationMinY??0),triangles:geometry.userData.foundationTriangles??0,basis:'common terrain seam closure; not surveyed'};
  const rawLevels=Number(building.assetSource?.tags?.['building:levels']??building.tags?.['building:levels']??building.levelsTag??known.levelsTag),sourceLevels=Number.isFinite(rawLevels)&&rawLevels>0?rawLevels:null;
  group.userData.facadeMapping={...facadeMapping,sourceLevels,adoptedLevels:adopted.levels,storeysPerTextureRepeat:4,method:'shared canonical exterior-edge projection; presentation spacing, not surveyed pane locations'};
  if(levels)group.userData.levelSchedule=levels;
  function addCladVolumes(volumes,curved=false,facadeRegions=[]){
   const bands=wuyiFacadeBands(id,height,levels),set=createBuildingVolumeSet({building,entry,heightMeters:height,levels:adopted.levels,baseElevation:y,volumes,bands,materials:claddingMaterials,
    transformNormals:curved?g=>smoothHeiwadoArcNormals(g,entry.originX,entry.originZ):null,facadeRegions,sampleGround});
   group.add(set);group.userData.collisionFootprints=[...set.userData.collisionFootprints];group.userData.volumeAssembly=set.userData;
   group.userData.geometryHeightMeters=Math.max(...volumes.map(v=>v.maxHeight))-Math.min(...volumes.map(v=>v.minHeight));
   group.userData.facadeBands={...WUYI_CLADDING[id],bands,regions:set.userData.facadeRegions,relief:set.userData.facadeRelief,method:'base bands plus explicit source-wall regions and clipped physical relief; occupancy from unchanged volume records'};
   const facadeLabels=[];
   for(const r of set.userData.facadeRegions)for(const label of r.labels??[]){
    const along=r.minAlong+(r.maxAlong-r.minAlong)*label.alongFraction;
    const object=kitSign(group,label.text,r.a[0]+r.tx*along+r.nx*.12,y+label.atHeight,r.a[1]+r.tz*along+r.nz*.12,label.width,label.height,Math.atan2(r.nx,r.nz),null);
    object.userData.facadeLabel={region:r.id,...label};
    facadeLabels.push(object);
   }
   set.userData._facadeLabels=facadeLabels;
   return set;
  }
  if(tower){
   const spaceBaseElevation=entry.buildingBases?.get(IFS_PODIUM_ID);
   if(!Number.isFinite(spaceBaseElevation))throw new RangeError('Missing circulation assembly host datum: '+id);
   const baseVolumes=[{id:'source-tower',polygon:ps,holes:building.holes??[],minHeight:0,maxHeight:height}];
   group.remove(mesh);geometry.dispose();
   const levels=id==='527545453'?[28/94,43/94,56/94,70/94,83/94]:[34/63];
   const addRibbon=(bottom,thickness,{crown=false}={})=>{
    const result=createBuildingGeometry(building,entry,{heightMeters:thickness,bodyHeightMeters:thickness,minHeightMeters:0});
    if(!result.geometry)throw new Error(`Invalid tower ribbon ${id}: ${result.rejection.reason}`);
    const ribbon=new THREE.Mesh(result.geometry,crown?crownTrim:ribbonTrim);ribbon.name='source-contour-ribbon';ribbon.position.y=y+bottom;ribbon.castShadow=ribbon.receiveShadow=true;group.add(ribbon);
   };
   for(const fraction of levels)addRibbon(height*fraction,1.1);
   addRibbon(height-.8,.8,{crown:id==='527545453'||id==='527545451'});
   group.userData.contourRibbons={count:levels.length+1,footprint:'source outline including rotation and holes',topMeters:height};
   // Place ribs on all actual edges, including rotated side elevations.
   const local=ps.map(([x,z])=>[x-entry.originX,z-entry.originZ]);
   let area=0;for(let i=0;i<local.length;i++){const a=local[i],b=local[(i+1)%local.length];area+=a[0]*b[1]-b[0]*a[1];}
   const winding=area>=0?1:-1;
   const buildTowerRibs=volumes=>{
    const ribs=new THREE.Group();ribs.name='ifs-tower-ribs';
    for(let i=0;i<local.length;i++){
     const a=local[i],b=local[(i+1)%local.length],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);if(length<1e-5)continue;
     const nx=winding*dz/length,nz=-winding*dx/length,reverse=a[0]>b[0]||a[0]===b[0]&&a[1]>b[1],start=reverse?b:a,tx=(reverse?-dx:dx)/length,tz=(reverse?-dz:dz)/length;
     for(let along=0;along<length;along+=4.5){const x=start[0]+tx*along,z=start[1]+tz*along;
      for(const[lo,hi]of volumeSpansAt(volumes,x+entry.originX-nx*.05,z+entry.originZ-nz*.05)){const rib=box(ribs,trim,x+nx*.06,y+lo,z+nz*.06,along===0?.28:.12,hi-lo,.12);rib.rotation.y=-Math.atan2(tz,tx);}
     }
    }
    applyWuyiShadowPolicy(ribs);
    batchWuyiStaticSubtree(ribs);
    return ribs;
   };
   const mountTowerBody=(volumes,circulationPlan=null)=>{
    const set=createBuildingVolumeSet({building,entry,heightMeters:height,levels:adopted.levels,baseElevation:y,volumes,
     bands:[{id:'tower-glass',minHeight:0,maxHeight:height,material:'towerGlass',repeatWidth:18,repeatHeight:16}],materials:{...claddingMaterials,towerGlass:glass},sampleGround});
    const ribs=buildTowerRibs(volumes);
    group.add(set);group.add(ribs);
    group.userData.collisionFootprints=set.userData.collisionFootprints;group.userData.volumeAssembly=set.userData;
    if(circulationPlan){
     group.userData.publicClearance={spaceId:circulationPlan.id,ownerId:circulationPlan.buildingId,hostId:id,spaceBaseElevation,hostBaseElevation:y,levelScheduleId:WUYI_LEVELS[circulationPlan.buildingId].id,source:circulationPlan.source,mapVersion:circulationPlan.mapVersion,basis:circulationPlan.clearanceBasis};
     group.userData.interiorLoaded=true;
    }else{
     group.userData.interiorLoaded=false;
    }
    return {set,ribs};
   };
   if(cachedInteriorData){
    const {IFS_CIRCULATION}=cachedInteriorData;
    if(!IFS_CIRCULATION.assemblyHosts?.some(h=>h.hostId===id))throw new RangeError('Missing circulation assembly host datum: '+id);
    const volumes=circulationVolumes(baseVolumes,IFS_CIRCULATION,WUYI_LEVELS[IFS_CIRCULATION.buildingId],{spaceBaseElevation,hostBaseElevation:y,hostId:id});
    mountTowerBody(volumes,IFS_CIRCULATION);
   }else{
    let initial=mountTowerBody(baseVolumes,null);
    const portalWorld={x:entry.originX+cx,z:entry.originZ+cz};
    const manager=registerIndoorResidency(entry,createIndoorResidencyManager({
     loadData:loadWuyiInteriorData,
     portals:[portalWorld],
     hydrate:({IFS_CIRCULATION})=>{
      if(disposed||releasedEntries.has(entry)||!objects.get(id)?.has(group))return null;
      if(!IFS_CIRCULATION.assemblyHosts?.some(h=>h.hostId===id))return null;
      const volumes=circulationVolumes(baseVolumes,IFS_CIRCULATION,WUYI_LEVELS[IFS_CIRCULATION.buildingId],{spaceBaseElevation,hostBaseElevation:y,hostId:id});
      group.remove(initial.set,initial.ribs);
      disposeOwnedSubtree(initial.set);disposeOwnedSubtree(initial.ribs);
      initial=mountTowerBody(volumes,IFS_CIRCULATION);
      refreshEntrySpatial(entry,id,group.userData.collisionFootprints,{rebuildWalk:false});
      onInteriorHydrated?.(entry,{id,group,roots:[initial.set,initial.ribs],rebuildWalk:false});
      optimizeAsyncSubtrees([initial.set,initial.ribs],entry);
      return {id,roots:[initial.set,initial.ribs]};
     },
     evict:({reason})=>{
      if(reason==='dispose'||disposed||releasedEntries.has(entry)||!objects.get(id)?.has(group))return;
      group.remove(initial.set,initial.ribs);
      disposeOwnedSubtree(initial.set);disposeOwnedSubtree(initial.ribs);
      initial=mountTowerBody(baseVolumes,null);
      delete group.userData.publicClearance;
      refreshEntrySpatial(entry,id,group.userData.collisionFootprints,{rebuildWalk:false});
     },
    }));
    group.userData.indoorResidency=manager;
    if(eagerInterior)manager.requestHydrate('eager');
   }
  }
  if(id==='273260769'||id==='273251507'){
   const frontage=new THREE.Mesh(new THREE.BoxGeometry(w,9,.32),glass);frontage.position.set(cx,y+4.5,minZ-.3);group.add(frontage);
   box(group,cream,cx,y+9.2,minZ-.7,w,1.1,1.5);
   for(let x=minX+3;x<maxX;x+=7.5)box(group,trim,x,y,minZ-.65,.55,9.2,.65);
   const title=podium?'IFS  长沙国金中心':id==='52072595'?'平和堂 HEIWADO':id==='273260769'?'新世界百货':'王府井百货';
   const signY=y+Math.min(height-4,17),signWidth=Math.min(w*.82,88);
   box(group,dark,cx,signY-3.15,minZ-.84,signWidth+.6,6.3,.28);
   const cyan=id==='273260769',signColor=cyan?'#3ee4ff':'#f05ccf';
   const lightbox=kitSign(group,title,cx,signY,minZ-1,signWidth,6,Math.PI,'#172430',signColor,true);
   lightbox.userData.referenceLabel=false;
   if(!signsByEntry.has(entry))signsByEntry.set(entry,new Set());
   signsByEntry.get(entry).add(lightbox.material);
   lightbox.material.emissiveIntensity=THREE.MathUtils.lerp(.72,4,signGlow);
   if(!cyan)wetSigns.push({x:cx,y:signY,z:minZ-1,yaw:Math.PI,width:signWidth,tint:Number.parseInt(signColor.slice(1),16)});
   if(id==='273260769')halos.push({x:cx,y:signY,z:minZ-1.05,yaw:Math.PI,width:signWidth*1.09,height:9.4,tint:COMMERCIAL_LIGHT_COLORS.cyan});
  }
  if(podium){
   const edge=retailEdgeAt(ps,APPLE_RETAIL.anchor,APPLE_RETAIL.width,APPLE_RETAIL.outward);
   const massing=IFS_MASSING,lowerTop=levelElevation(levels,massing.verticalAnchors.lowerWingTop),deckTop=levelElevation(levels,massing.verticalAnchors.roofDeck);
   const requests=[{edge,record:bindRetailLevels({...APPLE_RETAIL,from:edge.from,to:edge.to},levels)},...IFS_STREET_RETAIL.map(record=>{const edge=retailEdgeForSpan(ps,record.sourceSpan);return{edge,record:bindRetailLevels({...record,from:edge.from,to:edge.to},levels)};})];
   const shell=composeRetailShell(ps,requests,{baseElevation:y,ceilingHeight:lowerTop,floorAt:(x,z)=>sampleGround?.(x,z)??y});
   group.remove(mesh);geometry.dispose();
   const baseVolumes=[...shell.volumes,
    ...massing.upperSolids.map(v=>({...v,minHeight:lowerTop,maxHeight:deckTop})),
    ...massing.roofSolids.map(v=>({...v,minHeight:deckTop,maxHeight:height}))];
   const ENTRY_INTERIOR_ARRAYS=['walkConnections','circulations','pedestrianPaths','navigationPaths','furniture','indoorRetail','retailRenderLevels'];
   const mountPodiumInterior=({IFS_CIRCULATION,IFS_INDOOR_RETAIL})=>{
    const priorEntryItems=new Map(ENTRY_INTERIOR_ARRAYS.map(k=>[k,new Set(entry[k]??[])]));
    const circulation=createCirculation(IFS_CIRCULATION,{levels,baseElevation:y}),floorBindings={baseElevation:y,floors:circulation.floors};
    const volumes=indoorRetailVolumes(circulationVolumes(baseVolumes,IFS_CIRCULATION,levels),IFS_INDOOR_RETAIL,levels,floorBindings);
    const clad=addCladVolumes(volumes,false,wuyiFacadeRegions({id,polygon:ps,entry,heightMeters:height,baseElevation:y,frontages:shell.frontages,lowerTop,volumes,levels}));
    entry.furniture??=[];
    const circGroup=renderCirculation(circulation,entry,{floor:indoorFloor,metal:facadeMetal,glass:clearGlass,light:facadeLight,instanceTrim:true});
    circGroup.userData.visibilityBoundary=true;
    group.add(circGroup);
    const approaches=bindPublicApproaches(circulation,entry,{heightAt:sampleGround});
    const retailGroup=renderIndoorRetail(resolveIndoorRetail(IFS_INDOOR_RETAIL,{levels,...floorBindings}),entry,{
     materials:indoorMaterials,box,sign:kitSign,pool:renderPool,instanceTrim:true,visibility:streamingRenderDetails?front=>({
      volume:{polygon:ps,holes:building.holes},minY:front.floorY-.25,
      maxY:y+levelElevation(levels,front.nextLevel)+.25,
      portals:approaches.filter(path=>path.supportDomain.level===front.level)
       .flatMap(path=>path.points.filter(point=>point.supportRole==='indoor')
        .map(point=>({...point,y:point.y+1.65}))),
     }):null,
    });
    retailGroup.userData.visibilityBoundary=true;
    applyWuyiShadowPolicy(circGroup,{pruneRecessed:true});
    batchWuyiStaticSubtree(circGroup,{transparentMaterials:batchableTransparent});
    group.add(retailGroup);
    applyWuyiShadowPolicy(retailGroup,{pruneRecessed:true});
    batchWuyiStaticSubtree(retailGroup,{transparentMaterials:batchableTransparent});
    if(!labelsVisible){
     for(const root of [clad,circGroup,retailGroup,...(clad.userData._facadeLabels??[])])root.traverse(o=>{if(o.userData.referenceLabel)o.visible=false;});
    }
    group.userData.publicCirculation={id:circulation.id,floors:circulation.floors.map(f=>({id:f.id,level:f.level,y:f.y})),stairs:circulation.stairs,source:circulation.source,mapVersion:circulation.mapVersion,dimensionsEstimated:circulation.dimensionsEstimated};
    group.userData.interiorLoaded=true;
    const addedEntryItems=new Map(ENTRY_INTERIOR_ARRAYS.map(k=>{
     const before=priorEntryItems.get(k);
     return [k,new Set((entry[k]??[]).filter(item=>!before.has(item)))];
    }));
    const detachEntryRecords=()=>{
     for(const [k,added] of addedEntryItems){
      if(!added.size||!Array.isArray(entry[k]))continue;
      entry[k]=entry[k].filter(item=>!added.has(item));
     }
    };
    return {clad,circGroup,retailGroup,detachEntryRecords};
   };
   const localRing=ring=>ring.map(([x,z])=>[x-entry.originX,z-entry.originZ]);
   for(const p of massing.deck){const surface=footprintSurface(localRing(p.polygon),pavement,y+deckTop+.02,p.holes.map(localRing));surface.name='ifs-open-roof-deck';group.add(surface);}
   const ifsRoofBeds=new THREE.Group();ifsRoofBeds.name='ifs-roof-planting-beds';
   for(const p of massing.plantings){
    const bed=createPlantingBed({id:`ifs-${p.id}`,region:p,entry,support:{kind:'level',id:levels.id+':'+massing.verticalAnchors.roofDeck+':finished-deck',y:y+deckTop+.02},profile:plantingProfiles.contour,materials:{cover:grass},source:massing.reference});ifsRoofBeds.add(bed.group);
   }
   batchScenicStaticMeshes(ifsRoofBeds,{includeRetailDetails:true});
   group.add(ifsRoofBeds);
   group.userData.massing={...massing.reference,levelScheduleId:levels.id,heightBasis:levels.metricBasis,lowerWingTopMeters:lowerTop,roofDeckMeters:deckTop,roofRoomsTopMeters:height,roofPlantingCount:massing.plantings.length,roofSolidCount:massing.roofSolids.length};
   group.userData.roofAccess=massing.reference.roofAccess;
   const streetRetailGroup=new THREE.Group();streetRetailGroup.name='ifs-street-retail';group.add(streetRetailGroup);
   for(const retail of shell.frontages){
    const store=createRetailFrontage({retail,entry,baseElevation:retail.floorElevation,materials:retailMaterials,box,beam,sign:kitSign,sampleGround});streetRetailGroup.add(store.group);
    if(retail.record.id===APPLE_RETAIL.id){group.userData.retail=retail;group.userData.retailFrontage=store.frame;}
   }
   applyWuyiShadowPolicy(streetRetailGroup,{pruneRecessed:true});
   batchWuyiStaticSubtree(streetRetailGroup,{transparentMaterials:batchableTransparent});
   group.userData.retailInstances=shell.frontages.map(f=>({id:f.record.id,unit:f.record.unit??null,tenant:f.record.tenant,source:f.record.source,facadeVersion:f.record.facadeVersion??null}));
   if(cachedInteriorData){
    mountPodiumInterior(cachedInteriorData);
   }else{
    let currentClad=addCladVolumes(baseVolumes,false,wuyiFacadeRegions({id,polygon:ps,entry,heightMeters:height,baseElevation:y,frontages:shell.frontages,lowerTop,volumes:baseVolumes,levels}));
    let currentCirc=null,currentRetail=null,currentDetachEntryRecords=null;
    group.userData.interiorLoaded=false;
    // Only the deferred podium adds walking surfaces. Tower / adjacent tiles never do.
    entry.pendingWuyiWalkHydration=true;
    const podiumPortals=shell.frontages.length
     ?shell.frontages.map(f=>({x:(f.start[0]+f.end[0])/2,z:(f.start[1]+f.end[1])/2}))
     :[{x:entry.originX+cx,z:entry.originZ+cz}];
    const clearMountedInterior=()=>{
     if(currentDetachEntryRecords){currentDetachEntryRecords();currentDetachEntryRecords=null;}
     if(currentCirc){group.remove(currentCirc);disposeOwnedSubtree(currentCirc);currentCirc=null;}
     if(currentRetail){group.remove(currentRetail);disposeOwnedSubtree(currentRetail);currentRetail=null;}
    };
    const manager=registerIndoorResidency(entry,createIndoorResidencyManager({
     loadData:loadWuyiInteriorData,
     portals:podiumPortals,
     hydrate:data=>{
      if(disposed||releasedEntries.has(entry)||!objects.get(id)?.has(group))return null;
      const sharedUnitBox=findReliefUnitBox(entry.group);
      clearMountedInterior();
      for(const label of currentClad.userData._facadeLabels??[]){group.remove(label);disposeOwnedSubtree(label);}
      group.remove(currentClad);
      disposeOwnedSubtree(currentClad);
      const {clad,circGroup,retailGroup,detachEntryRecords}=mountPodiumInterior(data);
      currentClad=clad;currentCirc=circGroup;currentRetail=retailGroup;currentDetachEntryRecords=detachEntryRecords;
      refreshEntrySpatial(entry,id,group.userData.collisionFootprints,{rebuildWalk:!onInteriorHydrated});
      entry.pendingWuyiWalkHydration=false;
      onInteriorHydrated?.(entry,{id,group,roots:[clad,circGroup,retailGroup],rebuildWalk:true});
      optimizeAsyncSubtrees([clad,circGroup,retailGroup],entry,sharedUnitBox);
      return {id,roots:[clad,circGroup,retailGroup]};
     },
     evict:({reason,playerPos}={})=>{
      if(reason==='dispose'||disposed||releasedEntries.has(entry)||!objects.get(id)?.has(group))return;
      const pos=playerPos??lastResidencyPlayerPos;
      if(pos&&Number.isFinite(pos.x)&&Number.isFinite(pos.z)&&(entry.indoorRetail??[]).some(f=>{
       if(!f?.openEntry)return false;
       const dx=pos.x-f.x,dz=pos.z-f.z;
       const dot=dx*f.nx+dz*f.nz,along=dx*f.nz-dz*f.nx;
       const inY=!Number.isFinite(pos.y)||(pos.y>=f.floorY-.5&&pos.y<=f.topY+.5);
       return inY&&dot>=-f.depth-.6&&dot<=.8&&Math.abs(along)<=f.width/2+.6;
      }))return;
      for(const label of currentClad.userData._facadeLabels??[]){group.remove(label);disposeOwnedSubtree(label);}
      group.remove(currentClad);disposeOwnedSubtree(currentClad);
      clearMountedInterior();
      delete group.userData.publicCirculation;
      currentClad=addCladVolumes(baseVolumes,false,wuyiFacadeRegions({id,polygon:ps,entry,heightMeters:height,baseElevation:y,frontages:shell.frontages,lowerTop,volumes:baseVolumes,levels}));
      group.userData.interiorLoaded=false;
      refreshEntrySpatial(entry,id,group.userData.collisionFootprints,{rebuildWalk:!onInteriorHydrated});
     },
    }));
    group.userData.indoorResidency=manager;
    if(eagerInterior)manager.requestHydrate('eager');
   }
  }
  if(id==='52072595'){
   // Separate commercial podium and office tower. The OSM 40 m is a podium claim.
   group.remove(mesh);geometry.dispose();
   const curved=heiwadoCurvedFootprint(ps),streetEdge=heiwadoFascias(curved).north,retail=retailRecess(curved,streetEdge,bindRetailLevels(HEIWADO_RETAIL,levels));
   const lp=curved.map(([x,z])=>[x-entry.originX,z-entry.originZ]);
   const mx=(retail.start[0]+retail.end[0])/2,mz=(retail.start[1]+retail.end[1])/2,floorY=sampleGround?.(mx,mz)??y;
   alignRetailToLevels(retail,{baseElevation:y,floorElevation:floorY});const split=floorY+retail.height-y;
   group.userData.renderFootprint=curved;group.userData.retail=retail;
   group.userData.facadeBasis='curved NW podium; post-2025-09-26 three-storey UNIQLO north storefront, official photograph; plan/dimensions estimated';
   addCladVolumes([{id:'street-with-uniqlo-opening',polygon:retail.polygon,canonical:curved,minHeight:0,maxHeight:split},
    {id:'curved-podium',polygon:curved,canonical:curved,minHeight:split,maxHeight:height}],true,wuyiFacadeRegions({id,polygon:curved,entry,heightMeters:height,levels}));
   const store=createRetailFrontage({retail,entry,baseElevation:floorY,materials:retailMaterials,box,beam,sign:kitSign,sampleGround});group.add(store.group);group.userData.retailFrontage=store.frame;
   const {nx,nz,tx:frontageX,tz:frontageZ,width}=store.frame;
   for(const logo of retail.record.upperLogos??[]){
    const along=width*logo.xFraction;
    halos.push({x:store.group.position.x+frontageX*along+nx*.28,y:floorY+logo.y,
     z:store.group.position.z+frontageZ*along+nz*.28,yaw:store.group.rotation.y,width:logo.width*1.08,height:logo.height*1.12,tint:0xe8b8a8});
   }
   const edges=heiwadoFascias(lp);
   function fascia(text,edge,yy,width,h,bg,fg){if(!edge)return;const{a,b,length,nx,nz}=edge;return kitSign(group,text,(a[0]+b[0])/2+nx*.35,yy,(a[1]+b[1])/2+nz*.35,Math.min(width,length-.6),h,Math.atan2(nx,nz),bg,fg);}
   heiwadoBrand(group,-2818.6-entry.originX,y+height*.67,186.8-entry.originZ,16,2.9,-Math.PI*.75);
   heiwadoBrand(group,minX-.4,y+height*.67,cz,18,3.4,-Math.PI/2);
   // The old July-2025 advertisement is superseded on this north frontage by the opened flagship.
   // 28-floor existence is documented; 110 m and tower plan are photo-calibrated estimates.
   const th=110,tw=51,td=43,tx=minX+tw/2+6,tz=maxZ-td/2-7;
   // The old whole-podium prism up to 110m blocked empty air outside this
   // office tower. Match the actual authored office plan above the podium.
   group.userData.collisionFootprints.push({polygon:[[tx-tw/2+entry.originX,tz-td/2+entry.originZ],[tx+tw/2+entry.originX,tz-td/2+entry.originZ],[tx+tw/2+entry.originX,tz+td/2+entry.originZ],[tx-tw/2+entry.originX,tz+td/2+entry.originZ]],minY:y+height,maxY:y+th});
   box(group,aqua,tx,y+height,tz,tw,th-height-5,td);
   for(let i=0;i<22;i++){const yy=y+height+i*(th-height-5)/22;box(group,white,tx,yy,tz,tw+.4,1.15,td+.4);for(const zz of[tz-td/2-.22,tz+td/2+.22])for(let xx=tx-tw/2+2;xx<tx+tw/2;xx+=4.2)box(group,trim,xx,yy+1.15,zz,.1,(th-height-5)/22-1.15,.13);}
   const cornerHeight=th-height-5;
   // The photograph shows a glazed vertical corner, not a cylindrical corner tower.
   box(group,aqua,tx-tw/2+5.2,y+height,tz-td/2-.26,7,cornerHeight,.42);
   box(group,aqua,tx-tw/2-.26,y+height,tz-td/2+5.2,.42,cornerHeight,7);
   box(group,white,tx+4,y+th-5,tz+5,tw-6,5,td-10);
   heiwadoBrand(group,tx+2,y+th-9,tz-td/2-.5,17,3.7,Math.PI);
   // Roof deck, low access/mechanical volumes and planted perimeter follow the curved podium outline.
   // These are visual-only details; the source does not establish a public rooftop route.
   const roofY=y+height+.08;group.add(footprintSurface(lp,pavement,roofY));group.userData.roofAccess='visual-only; not walkable';
   const curveStart=lp.findIndex(([x,z])=>Math.abs(x+entry.originX+2831.67)<.25&&Math.abs(z+entry.originZ-214.67)<.25);
   const curveEnd=lp.findIndex(([x,z])=>Math.abs(x+entry.originX+2785.41)<.25&&Math.abs(z+entry.originZ-175.89)<.25);
   const roofArc=curveStart>=0&&curveEnd>curveStart?lp.slice(curveStart,curveEnd+1):[];
   const worldArc=roofArc.map(([x,z])=>[x+entry.originX,z+entry.originZ]),arcPath=createFacadePath(worldArc),openRing=curved.slice(0,-1),returnStart=openRing[(curveStart-1+openRing.length)%openRing.length],streetPath=createFacadePath([returnStart,...worldArc]);
   const rimPath=createFacadePath(curved,{normalSign:Math.sign(curved.reduce((n,a,i)=>{const b=curved[(i+1)%curved.length];return n+a[0]*b[1]-b[0]*a[1];},0))});
   for(const p of rimPath.panels({offset:-.12})){const a=[p.a[0]-entry.originX,y+height-.18,p.a[1]-entry.originZ],b=[p.b[0]-entry.originX,y+height-.18,p.b[1]-entry.originZ];beam(group,heiwadoWhite,a,b,.30);}
   const heiwadoRoofBeds=new THREE.Group();heiwadoRoofBeds.name='heiwado-roof-planting-beds';
   for(const [i,p]of arcPath.panels({offset:-1.15}).entries()){
    const len=p.length;if(len<.5)continue;const centre={x:(p.a[0]+p.b[0])/2,z:(p.a[1]+p.b[1])/2,yaw:Math.atan2(-p.tz,p.tx)},bed=createPlantingBed({id:`heiwado-roof-bed-${i+1}`,region:rectangularPlantingRegion({...centre,width:len+.08,depth:1.12}),coverRegion:rectangularPlantingRegion({...centre,width:len*.72,depth:.62}),entry,support:{kind:'level',id:levels.id+':podium-roof-finish',y:roofY},profile:plantingProfiles.raisedLinear,materials:{base:dark,cover:(i+1)%5===0?flower:hedge},source:{state:'authored-estimate',basis:'existing unverified roof planting retained; dimensions estimated, mounting now follows the same facade path',publicAccess:false}});heiwadoRoofBeds.add(bed.group);
   }
   batchScenicStaticMeshes(heiwadoRoofBeds,{includeRetailDetails:true});
   group.add(heiwadoRoofBeds);
   group.userData.envelope={version:'path-envelope-r108',source:'https://toki.co.jp/tokistar/en/gallery/heiwado-changsha-city/',epoch:'undated contractor photographs; 2025 brand frontage separately bound',curve:arcPath.points,curveLength:arcPath.length,street:streetPath.points,streetLength:streetPath.length,rim:rimPath.points,roofY,roofPlantingObserved:false,dimensionsEstimated:true};
   // A small equipment room sits wholly inside the original curved footprint and clear of the tower.
   function roofRectInside(px,pz,hx,hz){return[[-hx,-hz],[hx,-hz],[hx,hz],[-hx,hz]].every(([dx,dz])=>inPolygon(px+dx+entry.originX,pz+dz+entry.originZ,curved));}
   let roofCore=null,roofCoreScore=Infinity;const roofTargetX=tx+12,roofTargetZ=tz-td/2-13;
   for(let px=minX+7;px<maxX-7;px+=2)for(let pz=minZ+7;pz<maxZ-7;pz+=2){
    if(Math.abs(px-tx)<tw/2+7&&Math.abs(pz-tz)<td/2+7)continue;
    if(!roofRectInside(px,pz,5.5,3.7))continue;
    const score=(px-roofTargetX)**2+(pz-roofTargetZ)**2;if(score<roofCoreScore){roofCore=[px,pz];roofCoreScore=score;}
   }
   if(roofCore){const[rx,rz]=roofCore;box(group,cream,rx,roofY,rz,11,3.1,7.4);box(group,trim,rx,roofY+3.1,rz,8.2,.28,5.1);box(group,dark,rx,roofY+.7,rz-3.76,2.2,1.8,.12);
    for(const[dx,dz]of[[-7,-5],[7,-5],[-7,5],[7,5]]){const ax=rx+dx,az=rz+dz;if(roofRectInside(ax,az,.95,.7)){box(group,dark,ax,roofY,az,1.9,.92,1.4);for(let rib=-.65;rib<=.65;rib+=.32)box(group,trim,ax+rib,roofY+.08,az-.72,.075,.7,.06);}}
    group.userData.roofEquipment='access and mechanical blocks are photo-calibrated estimates';
   }
   const curvedFront=createPathFrontage({id:'heiwado-curved-street',path:streetPath,offset:.28,entry,spacing:2.6,source:{url:'https://toki.co.jp/tokistar/en/gallery/heiwado-changsha-city/',state:'photo-informed-estimate',tenantIdentity:'unknown',basis:'continuous curved lower frontage and piers; local dimensions estimated'},levels:[{id:'L1',floorAt:(x,z)=>sampleGround?.(x,z)??y,sill:.45,height:4.15,glassAtlasColumns:showcaseBays.length,fasciaAt:4.6,fasciaHeight:.28,transoms:[]}],materials:{glass:showcase,frame:trim,back:dark,fascia:cream}});group.add(curvedFront.group);group.userData.curvedFrontages=curvedFront.evidence;
   for(const level of curvedFront.evidence)for(const {from,to,minY,maxY} of level.pieces){
    const span=to-from;
    if(span<.7)continue;
    const p=streetPath.at((from+to)/2,level.offset+.09);
    halos.push({x:p.x-entry.originX,y:(minY[0]+minY[1]+maxY[0]+maxY[1])/4,z:p.z-entry.originZ,
     yaw:Math.atan2(p.nx,p.nz),width:span*1.05,height:4.9,tint:0xc27a42});
   }
   // The external golden arches are visible at the right end of the 2025 image. The bay position is photo-estimated; no current tenant or floor is inferred.
   if(arcPath.length>4){const p=arcPath.at(arcPath.length*.88),q=[p.x-entry.originX,p.z-entry.originZ],nx=p.nx,nz=p.nz;
    const logo=new THREE.Group();logo.position.set(q[0]+nx*.43,y+2.85,q[1]+nz*.43);logo.rotation.y=Math.atan2(nx,nz);
    const boardMat=new THREE.MeshBasicMaterial({color:0xd9232e,toneMapped:false,side:THREE.DoubleSide}),archMat=new THREE.MeshBasicMaterial({color:0xffc72c,toneMapped:false});boardMat.userData.worldShared=false;archMat.userData.worldShared=false;
    const board=new THREE.Mesh(new THREE.PlaneGeometry(2.7,1.6),boardMat);logo.add(board);
    for(const points of[[[-.72,-.48],[-.7,.05],[-.58,.51],[-.4,.68],[-.23,.55],[0,-.48]],[[0,-.48],[.23,.55],[.4,.68],[.58,.51],[.7,.05],[.72,-.48]]]){const curve=new THREE.CatmullRomCurve3(points.map(([x,yy])=>new THREE.Vector3(x,yy,.035)));logo.add(new THREE.Mesh(new THREE.TubeGeometry(curve,24,.055,6,false),archMat));}
    group.add(logo);
    halos.push({x:logo.position.x+nx*.105,y:logo.position.y,z:logo.position.z+nz*.105,
     yaw:logo.rotation.y,width:3.1,height:2.0,tint:0xe6b472});
   }

   group.userData.parts=[{part:'commercial-podium',heightMeters:height,basis:'OSM height tag; not independent measurement'},{part:'office-tower',heightMeters:th,basis:'2025 contractor photo: tower plan width approximately 0.60 of podium width; documented floor 28; height/plan remain estimates',reviewRequired:true}];
   group.userData.geometryHeightMeters=th;
  }
  if(known?.kind==='landscape-canopy'){
   group.remove(mesh);geometry.dispose();const lp=ps.map(([x,z])=>[x-entry.originX,z-entry.originZ]);
   // Keep each source OSM arc as an open steel canopy: no solid wood extrusion or filled roof slab.
   const roofLevel=y+6.25,width=maxX-minX,cx=(minX+maxX)/2;group.userData.renderFootprint=ps.map(p=>[...p]);group.userData.noSolidFootprint=true;
   const core=LANDSCAPE_CORES[id];
   if(core){
    const coreLocal=core.polygon.map(([x,z])=>[x-entry.originX,z-entry.originZ]);group.add(extruded(coreLocal,core.height,wood,y));group.add(extruded(coreLocal,.24,cream,y+core.height));
    group.userData.noSolidFootprint=false;group.userData.collisionFootprints=[{polygon:core.polygon,minY:y,maxY:y+core.height+.24}];group.userData.landscapeCore={...core,...LANDSCAPE_CORE_BASIS,CENTRAL_COURT,inCentralCourt};
    for(let i=0;i<coreLocal.length;i++){const a=coreLocal[i],b=coreLocal[(i+1)%coreLocal.length],len=Math.hypot(b[0]-a[0],b[1]-a[1]);for(let d=.4;d<len;d+=.8){const t=d/len;box(group,cream,a[0]+(b[0]-a[0])*t,y+.15,a[1]+(b[1]-a[1])*t,.055,core.height-.2,.055);}}
   }
   entry.furniture??=[];
   let perimeter=0,nextPost=0;
   for(let i=0;i<lp.length;i++){
    const a=lp[i],b=lp[(i+1)%lp.length],dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz);if(len<.6)continue;
    beam(group,trim,[a[0],roofLevel,a[1]],[b[0],roofLevel,b[1]],.15);
    for(;nextPost<perimeter+len;nextPost+=10){const t=(nextPost-perimeter)/len,px=a[0]+dx*t,pz=a[1]+dz*t,wx=px+entry.originX,wz=pz+entry.originZ;box(group,white,px,y,pz,.17,6.12,.17);entry.furniture.push({x:wx,z:wz,radius:.22,kind:'canopy-column'});}perimeter+=len;
   }
   const yAt=x=>y+6.25+.2*(1-Math.pow((x-cx)/Math.max(1,width/2),2));
   // Curved transverse ribs follow the source footprint intersections along the canopy's long axis.
   for(let x=minX+.6;x<maxX;x+=1.15){const hits=[];for(let i=0,j=lp.length-1;i<lp.length;j=i++){const a=lp[j],b=lp[i];if((a[0]>x)!==(b[0]>x))hits.push(a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]));}hits.sort((a,b)=>a-b);for(let i=1;i<hits.length;i+=2){const yy=yAt(x);beam(group,white,[x,yy,hits[i-1]],[x,yy,hits[i]],.095);}}
   // Fine open purlins make a visible lattice instead of a flat opaque lid.
   for(let z=minZ+.6;z<maxZ;z+=1.25){const hits=[];for(let i=0,j=lp.length-1;i<lp.length;j=i++){const a=lp[j],b=lp[i];if((a[1]>z)!==(b[1]>z))hits.push(a[0]+(b[0]-a[0])*(z-a[1])/(b[1]-a[1]));}hits.sort((a,b)=>a-b);for(let i=1;i<hits.length;i+=2){for(let x=hits[i-1];x<hits[i];){const next=Math.min(hits[i],x+1.45);beam(group,white,[x,yAt(x),z],[next,yAt(next),z],.075);x=next;}}}
   group.userData.geometryHeightMeters=6.45;group.userData.reviewRequired=true;group.userData.verification='OSM arc footprint preserved; open white steel canopy form matched to 2018/2019 site photographs; three partial concrete/wood cores and covered passages reconstructed; function, plan and heights estimated';
  }

  if(hospital){
   mesh.material=cream;
   for(let i=0;i<5;i++)box(group,red,cx,y+height+i*.55,cz,w-i*2,.6,Math.max(1,d-i*4));
   kitSign(group,'长沙口腔医院',cx,y+height*.6,minZ-.7,w*.7,2.4,Math.PI,'#e6e3d5','#395552');
  }
  facadeHalos.add(group,halos);
  for(const source of [...wetSigns,...halos]){
   const facingX=Math.sin(source.yaw),facingZ=Math.cos(source.yaw);
   const x=source.x+entry.originX,z=source.z+entry.originZ;
   const surfaceY=sampleGround?.(x+facingX,z+facingZ);
   if(!Number.isFinite(surfaceY)||surfaceY>=source.y)continue;
   (entry.wetSignEmitters??=[]).push({x,y:source.y,z,surfaceY,facingX,facingZ,
    color:source.tint,width:Math.min(1.20,.28+source.width*.12),gain:1.35});
  }
  applyWuyiShadowPolicy(group);
  if(!tower&&!podium)batchWuyiStaticSubtree(group,{transparentMaterials:batchableTransparent});
  const materialInputs=new Map();group.traverse(o=>{if(o.isMesh&&o.material?.userData?.cityMaterial){const m=o.material,c=m.userData.cityMaterial;materialInputs.set(m.uuid,{name:m.name,...c,roughness:m.roughness??null,metalness:m.metalness??null,environmentBound:Boolean(m.envMap)});}});group.userData.materialInputs=[...materialInputs.values()];
  if(!known){group.remove(mesh);return mesh;}return group;
 }
 function* decorateSteps(entry,data,sample,{sliced=true}={}){
  const b=WUYI.sampleBounds,x0=Math.max(b.minX,entry.originX),x1=Math.min(b.maxX,entry.originX+1024),z0=Math.max(b.minZ,entry.originZ),z1=Math.min(b.maxZ,entry.originZ+1024);if(x0>=x1||z0>=z1)return;
  const group=new THREE.Group();group.name='wuyi-streetscape';siteRoots.push(group);entry.group.add(group);entry.pedestrianPaths??=[];entry.furniture??=[];const environmentRows=[],localLampPositions=[];
  const positions=[],indices=[],step=12;
  for(let z=z0;z<z1;z+=step)for(let x=x0;x<x1;x+=step){const xx=Math.min(x1,x+step),zz=Math.min(z1,z+step),base=positions.length/3;for(const [px,pz]of[[x,z],[xx,z],[x,zz],[xx,zz]]){positions.push(px-entry.originX,(sample(entry,px,pz)??0)+.005,pz-entry.originZ);}indices.push(base,base+2,base+1,base+1,base+2,base+3);}
  const g=yield* finishedGroundGeometrySteps(positions,indices,entry,sample,entry.groundOpenings??WUYI_SURFACE_OPENINGS,.005,{sliced});uvWorld(g,8,8);const surface=new THREE.Mesh(g,outdoorPavement??pavement);surface.receiveShadow=true;group.add(surface);
  if(sliced)yield;
  function eligible(x,z){return x>=entry.originX&&x<entry.originX+1024&&z>=entry.originZ&&z<entry.originZ+1024;}
  function local(x,z){return[x-entry.originX,z-entry.originZ];}
  function tree(x,z,scale=1,variant='spreading-crown',dimensions={}){if(!eligible(x,z)||isUndergroundOpening(x,z)||Math.hypot(x-wuyiStart.x,z-wuyiStart.z)<12)return;const[lx,lz]=local(x,z),row={id:`wuyi-tree:${x}:${z}`,kind:'tree',profile:'plaza-tree',variant,dimensions,stabilisation:variant==='pruned-round'?'none':'tripod',x,z,y:ground(entry,sample,lx,lz),scale,formSource:{state:'photo-informed-estimate',source:'https://www.hunantoday.cn/news/xhn/201902/14546786.html',explanation:'Completed photographs distinguish spreading crowns, upright ginkgo corridor and clipped standard crowns; individual position and dimensions estimated'},source:{state:'authored-estimate',basis:'existing photographed-border composition; individual position/size estimated',observedAt:null}};if(environmentSource?.suppressesProxy(x,z,environmentCrownRadius(resolveEnvironmentObject(row))))return;environmentRows.push(row);} 
  // Ownership is half-open and density selection uses only immutable owning-chunk
  // candidates. The loaded light budget must never decide the object layout.
  function lamp(x,z){
   if(!eligible(x,z)||isUndergroundOpening(x,z)||inCentralCourt(x,z,2)||Math.hypot(x-wuyiStart.x,z-wuyiStart.z)<5.5||localLampPositions.some(p=>Math.hypot(p[0]-x,p[1]-z)<18))return true;
   const [lx,lz]=local(x,z);
   const row={id:`wuyi-lamp:${x}:${z}`,kind:'lamp',x,z,y:ground(entry,sample,lx,lz),source:{state:'authored-estimate',basis:'existing streetscape lighting estimate; density selected within owning chunk',observedAt:null}};
   const {y,dimensions:d}=groundFurniture(resolveEnvironmentObject(row),(wx,wz)=>sample(entry,wx,wz));
   const plinth=Math.min(d.poleWidth*1.9,.27);
   if(!poleSiteClear(entry,x,z,y,plinth*Math.SQRT1_2,d.height))return;
   // Double-head model extends along the world X axis at the default yaw.
   const reach=d.armLength+d.headLength/2;
   const radius=Math.hypot(reach/2,Math.max(d.headWidth,d.poleWidth)/2);
   const armBottom=d.height-1.5*d.headThickness;
   for(const side of [-1,1]){
    if(!poleSiteClear(entry,x+side*reach/2,z,y+armBottom,radius,d.height-armBottom,true))return;
   }
   localLampPositions.push([x,z]);
   environmentRows.push(row);
   return true;
  }
  function bench(x,z,rotation=0){if(!eligible(x,z)||isUndergroundOpening(x,z))return;const[lx,lz]=local(x,z);environmentRows.push({id:`wuyi-bench:${x}:${z}`,kind:'bench',x,z,y:ground(entry,sample,lx,lz),yaw:rotation,dimensions:{length:2.5,depth:.75,seatHeight:.46,backrest:true},source:{state:'authored-estimate',basis:'existing plaza furnishing estimate',observedAt:null}});} 
  // Dense islands separated by the observed winding path structure. Placement is
  // photo-calibrated within the real park polygon, never claimed as surveyed.
  const plaza=WUYI.features['268748336'].polygon;
  const localBuildings=(data.buildings||[]).filter(b=>b.polygon);
  const indexedBuildings=[],otherBuildings=[];
  for(const building of localBuildings){
   let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
   for(const [x,z] of building.polygon){
    minX=Math.min(minX,x);minZ=Math.min(minZ,z);maxX=Math.max(maxX,x);maxZ=Math.max(maxZ,z);
   }
   if([minX,minZ,maxX,maxZ].every(Number.isFinite))indexedBuildings.push({building,minX,minZ,maxX,maxZ});
   else otherBuildings.push(building);
  }
  const buildingIndex=createPlanarIndex(indexedBuildings,row=>row);
  const garden=(x,z)=>isWuyiGarden(x,z,plaza)
   &&!buildingIndex.query(x,z).some(({building})=>inPolygon(x,z,building.polygon))
   &&!otherBuildings.some(building=>inPolygon(x,z,building.polygon));
  // Continuous ground and curved planting borders replace the coarse3.5m grid.
  const parkLocal=plaza.map(([x,z])=>[x-entry.originX,z-entry.originZ]);const green=footprintSurface(parkLocal,grass,0),sourcePositions=green.geometry.attributes.position,sourceIndices=green.geometry.index?.array??Array.from({length:sourcePositions.count},(_,i)=>i),greenPositions=[],greenIndices=[];
  // A large polygon cannot be draped using only its boundary heights: its long
  // triangles would bridge across the terrain and bury pedestrians. Subdivide
  // before sampling so the visible planting surface follows the actual ground.
  function groundTriangle(a,b,c){if(Math.max(a[0],b[0],c[0])<0||Math.min(a[0],b[0],c[0])>1024||Math.max(a[1],b[1],c[1])<0||Math.min(a[1],b[1],c[1])>1024)return;const vertices=[a,b,c],lengths=[[0,1],[1,2],[2,0]].map(([i,j])=>Math.hypot(vertices[i][0]-vertices[j][0],vertices[i][1]-vertices[j][1])),longest=lengths.indexOf(Math.max(...lengths));if(lengths[longest]>6){const i=longest,j=(longest+1)%3,k=(longest+2)%3,m=[(vertices[i][0]+vertices[j][0])/2,(vertices[i][1]+vertices[j][1])/2];groundTriangle(vertices[i],m,vertices[k]);groundTriangle(m,vertices[j],vertices[k]);return;}const poly=clipTilePolygon([a,b,c]);for(let k=1;k<poly.length-1;k++){const offset=greenPositions.length/3;for(const[x,z]of[poly[0],poly[k],poly[k+1]])greenPositions.push(x,(sample(entry,x+entry.originX,z+entry.originZ)??0)+.015,z);greenIndices.push(offset,offset+1,offset+2);}}
  for(let i=0;i<sourceIndices.length;i+=3)groundTriangle(...[0,1,2].map(k=>[sourcePositions.getX(sourceIndices[i+k]),sourcePositions.getZ(sourceIndices[i+k])]));
  green.geometry.dispose();green.geometry=yield* finishedGroundGeometrySteps(greenPositions,greenIndices,entry,sample,entry.groundOpenings??WUYI_SURFACE_OPENINGS,.015,{sliced});uvWorld(green.geometry,8,8);group.add(green);
  if(sliced)yield;
  function* gardenRibbonSteps(points,width,material,offset=.15,support=null){const borders=points.map((p,i)=>{const a=points[Math.max(0,i-1)],b=points[Math.min(points.length-1,i+1)],dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz)||1;return[-1,1].map(side=>[p[0]-dz/len*width/2*side-entry.originX,p[1]+dx/len*width/2*side-entry.originZ]);}),positions=[],indices=[];for(let i=1;i<borders.length;i++){const poly=clipTilePolygon([borders[i-1][0],borders[i-1][1],borders[i][1],borders[i][0]]);for(let k=1;k<poly.length-1;k++){const n=positions.length/3;for(const[x,z]of[poly[0],poly[k],poly[k+1]])positions.push(x,(sample(entry,x+entry.originX,z+entry.originZ)??0)+offset,z);indices.push(n,n+1,n+2);}}const g=yield* finishedGroundGeometrySteps(positions,indices,entry,sample,entry.groundOpenings??WUYI_SURFACE_OPENINGS,offset,{sliced});uvWorld(g,8,8);const o=new THREE.Mesh(g,material);o.receiveShadow=true;if(support)walkSurface(o,support);group.add(o);}
  // The inner gathering court is paved in the completed aerial. Keep the
  // continuous visible surface at grade and light poles outside its open centre.
  const centralRing=Array.from({length:65},(_,i)=>{const t=i/64*Math.PI*2;return[CENTRAL_COURT.x+Math.cos(t)*CENTRAL_COURT.rx-entry.originX,CENTRAL_COURT.z+Math.sin(t)*CENTRAL_COURT.rz-entry.originZ];});
  const publicGround={spaceId:'wuyi-public-ground',kind:'public-ground',source:'https://www.hunantoday.cn/news/xhn/201902/14546786.html',dimensionsEstimated:true};
  const centralClip=clipTilePolygon(centralRing);if(centralClip.length){const plazaPad=footprintSurface(centralClip,outdoorPavement??pavement,0),p=plazaPad.geometry.attributes.position;for(let i=0;i<p.count;i++)p.setY(i,(sample(entry,p.getX(i)+entry.originX,p.getZ(i)+entry.originZ)??0)+.027);plazaPad.geometry.computeVertexNormals();plazaPad.userData.placeSurface=CENTRAL_COURT;walkSurface(plazaPad,{...publicGround,id:'wuyi-central-court'});group.add(plazaPad);}
  for(const path of WUYI_PATHS){if(sliced)yield;yield* gardenRibbonSteps(path.points,path.width,outdoorPavement??pavement,.025,{...publicGround,id:'wuyi-'+path.id});for(const side of[-1,1]){let part=[];for(let i=0;i<path.points.length;i++){const p=path.points[i],a=path.points[Math.max(0,i-1)],b=path.points[Math.min(path.points.length-1,i+1)],dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1,x=p[0]-dz/l*(path.width/2+1.1)*side,z=p[1]+dx/l*(path.width/2+1.1)*side;if(garden(x,z))part.push([x,z]);else{if(part.length>1)yield* gardenRibbonSteps(part,1.2,hedge,.45);part=[];}}if(part.length>1)yield* gardenRibbonSteps(part,1.2,hedge,.45);}}
  if(sliced)yield;
  // Tree spacing follows the observed dense northern/western planted borders.
  for(let z=-88;z<82;z+=11)for(let x=-2828;x<-2700;x+=11){if(eligible(x,z)&&garden(x,z)&&hash(x,z)>.51)tree(x,z,.9+hash(z,x)*.3);}
  for(const path of WUYI_PATHS)for(let i=1;i<path.points.length;i++){
   const a=path.points[i-1],b=path.points[i],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
   for(let d=0;d<length;d+=.7)for(const side of[-1,1]){
    const offset=(path.width/2+1.65)*side;
    const x=a[0]+(dx*d-dz*offset)/length,z=a[1]+(dz*d+dx*offset)/length;
    if(!eligible(x,z)||!garden(x,z))continue;
    const [lx,lz]=local(x,z),y=ground(entry,sample,lx,lz);
    for(const [material,base,width,height,depth] of [
     [cream,-.05,.94,.21,.70],[hedge,.16,.76,.25,.70],[hedge,.41,.56,.15,.68],
     [flower,.55,.32,.095,.45],
    ]){
     const tier=box(group,material,lx,y+base,lz,width,height,depth);
     tier.name='wuyi-stepped-planter';tier.rotation.y=Math.atan2(dx,dz);
    }
   }
  }
  // Open south-west corner and linear ginkgo corridor are located by the designer.
  for(let i=0;i<9;i++){const x=-2821+i*14,z=79+Math.sin(i*.5)*4;tree(x,z,1.1,'ginkgo-upright',{height:9.5,crownDiameter:4});}
  for(let z=-83;z<85;z+=21){tree(-2848,z,1.15,'pruned-round',{height:3.5,crownDiameter:2.7,trunkDiameter:.18,supportHeight:1.1,supportRadius:.55,supportWidth:.055});}
  for(const[x,z,rot]of[[-2818,83,0],[-2780,84,0],[-2742,88,0],[-2834,48,Math.PI/2],[-2842,-3.5,Math.PI/2],[-2780,31,.6],[-2715,52,-.5]])bench(x,z,rot);
  // Place path lights by travelled metres and the path's real perpendicular,
  // not by spline sample index or a fixed +X shift into the gathering area.
  for(const path of WUYI_PATHS){let lengthSoFar=0,nextLight=8;for(let i=1;i<path.points.length;i++){
   const a=path.points[i-1],b=path.points[i],dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz);if(!len)continue;
   for(;nextLight<lengthSoFar+len;nextLight+=18){const t=(nextLight-lengthSoFar)/len,off=path.width/2+.8,x=a[0]+dx*t-dz/len*off,z=a[1]+dz*t+dx/len*off;
    if(!eligible(x,z)||isUndergroundOpening(x,z)||inCentralCourt(x,z,2)||Math.hypot(x-wuyiStart.x,z-wuyiStart.z)<5.5||localBuildings.some(b=>inPolygon(x,z,b.polygon)))continue;
    const[lx,lz]=local(x,z),y=ground(entry,sample,lx,lz);environmentRows.push({id:`wuyi-path-light:${x}:${z}`,kind:'lamp',profile:'path-light',x,z,y,source:{state:'authored-estimate',basis:'existing path-distance lighting estimate',observedAt:null}});
   }lengthSoFar+=len;
  }}
  if(eligible(-2835,98)){const[lx,lz]=local(-2835,98),y=ground(entry,sample,lx,lz);box(group,cream,lx,y,lz,6,1.15,.45);kitSign(group,'五一广场  Wuyi Square',lx,y+.65,lz-.24,5.7,.6,Math.PI,'#d9d7cb','#3c4d46');}
  // Paving, people and public navigation share the same source controls. Tile
  // crossings retain real boundary knots instead of joining filtered vertices.
  for(const path of WUYI_PATHS){const parts=clipGroundWalkPath(path.points.map(([x,z])=>({x,z})),{minX:entry.originX,maxX:entry.originX+1024,minZ:entry.originZ,maxZ:entry.originZ+1024},(x,z)=>sample(entry,x,z));
   for(const [partIndex,part]of parts.entries()){const id='wuyi-'+path.id+(parts.length>1?':part-'+partIndex:''),points=part.map(p=>({...p,level:'ground',roadAccess:true,bind:'outdoor-ground'}));entry.pedestrianPaths.push({id,kind:'footway',width:path.width,points,authored:true,source:publicGround.source,placement:'photo-calibrated estimate'});}
   // Source-control sections are separate navigation components. One obstructed
   // section must not discard the accessible remainder of a long public path;
   // the unchanged complete curve remains the natural pedestrian path.
   entry.navigationPaths??=[];
   for(const section of path.sections){const clips=clipGroundWalkPath(section.points.map(([x,z])=>({x,z})),{minX:entry.originX,maxX:entry.originX+1024,minZ:entry.originZ,maxZ:entry.originZ+1024},(x,z)=>sample(entry,x,z));for(const [partIndex,part]of clips.entries()){
    const id='wuyi-'+path.id+':'+section.index+(clips.length>1?':part-'+partIndex:''),points=part.map(p=>({...p,level:'ground',roadAccess:true,bind:'outdoor-ground'})),joins=(path.joins??[]).flatMap(j=>{const at=path.controls[j.atControl],pointIndex=points.findIndex(p=>Math.hypot(p.x-at[0],p.z-at[1])<1e-7);return pointIndex<0?[]:[{id:j.id,pointIndex,targetRecord:'wuyi-'+j.targetPath+':'+j.targetSection,maxDistance:j.maxDistance}];});entry.navigationPaths.push({id,kind:'footway',width:path.width,points,authored:true,source:publicGround.source});registerWalkConnection(entry,{id,spaceId:publicGround.spaceId,kind:'public-ground-path',width:path.width,source:publicGround.source,sourcePathId:path.id,sourceSection:section.index,dimensionsEstimated:true,points,...(joins.length?{joins}:{})});
   }}
  }
  // Ground photograph #200 shows the white layered mountain-line sculpture.
  // Its shape is observed; dimensions and site position below are calibrated estimates.
  const sx=SCULPTURE_SITE.x,sz=SCULPTURE_SITE.z;if(eligible(sx,sz)){
   const[lx,lz]=local(sx,sz),bed=createPlantingBed({id:'wuyi-sculpture-bed',region:rectangularPlantingRegion({x:sx,z:sz,width:SCULPTURE_SITE.width,depth:SCULPTURE_SITE.depth}),entry,support:{kind:'terrain',id:'wuyi-public-square-ground',heightAt:(x,z)=>sample(entry,x,z)},profile:plantingProfiles.ground,materials:{cover:hedge},source:{state:'photo-calibrated-estimate',basis:SCULPTURE_SITE.basis,url:'https://www.hunantoday.cn/news/xhn/201902/14546786.html'}});group.add(bed.group);const sculptureBaseY=bed.frame.topY;
   function mountain(x){return 2.85*Math.exp(-Math.pow((x+1.7)/1.6,2))+1.45*Math.exp(-Math.pow((x+5.7)/1.25,2))+.9*Math.exp(-Math.pow((x-2.4)/1.05,2))+1.4*Math.exp(-Math.pow((x-6.3)/1.65,2));}
   // Separate fine rods follow the same mountain profile; lowering each nested
   // profile avoids the crossing lattice produced by the former raised bases.
   const strands=30,segments=150,rods=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),sculpture,strands*segments),rod=new THREE.Object3D(),up=new THREE.Vector3(0,1,0);let index=0;
   for(let strand=0;strand<strands;strand++){let previous;for(let j=0;j<=segments;j++){const x=-9+j*18/segments,point=new THREE.Vector3(lx+x,sculptureBaseY+mountain(x)*(1-strand*.025),lz+(strand-14.5)*.045);if(previous){const delta=point.clone().sub(previous);rod.position.copy(previous).add(point).multiplyScalar(.5);rod.quaternion.setFromUnitVectors(up,delta.clone().normalize());const thickness=strand%6===0?.052:.032;rod.scale.set(thickness,delta.length(),thickness);rod.updateMatrix();rods.setMatrixAt(index++,rod.matrix);}previous=point;}}
   rods.name='wuyi-layered-mountain-sculpture';
   rods.castShadow=rods.receiveShadow=true;group.add(rods);
  }
  // The 300 m² northern dry-fountain fact is documented; exact jets are estimated.
  const fx=-2779,fz=-78;if(eligible(fx,fz)){const[lx,lz]=local(fx,fz),y=ground(entry,sample,lx,lz,.2);const disc=[];for(let i=0;i<40;i++){const a=i/40*Math.PI*2;disc.push([lx+Math.cos(a)*9.8,lz+Math.sin(a)*9.8]);}group.add(footprintSurface(disc,cream,y));for(let x=-6;x<=6;x+=3)for(let z=-6;z<=6;z+=3){if(Math.hypot(x,z)>8)continue;box(group,trim,lx+x,y+.05,lz+z,.18,.08,.18);}}
  for(const road of entry.roads){if(!inside(road.points[0].x,road.points[0].z)||road.width<6)continue;const mark=allowsMotorMarkings(road);for(let i=1;i<road.points.length;i++){const a=road.points[i-1],b=road.points[i],len=Math.hypot(b.x-a.x,b.z-a.z);if(len<8)continue;const dx=(b.x-a.x)/len,dz=(b.z-a.z)/len;
   if(mark)for(let d=3;d<len-2;d+=8){const x=a.x+dx*d,z=a.z+dz*d;if(!eligible(x,z)||isUndergroundOpening(x,z))continue;const[lx,lz]=local(x,z),yy=a.y+(b.y-a.y)*d/len+.125;for(const offset of[-road.width/6,road.width/6]){const dash=box(group,cream,lx-dz*offset,yy,lz+dx*offset,.12,.025,3.5);dash.name='motor-lane-dash';dash.userData.roadSourceKey=road.sourceKey??'way/'+road.id;dash.rotation.y=Math.atan2(dx,dz);}}
   for(let d=8;d<len;d+=32){
    const x=a.x+dx*d,z=a.z+dz*d,shoulder=road.width/2+1.5;
    if(lamp(x-dz*shoulder,z+dx*shoulder))continue;
    for(const extra of [1,2,3]){
     const px=x-dz*(shoulder+extra),pz=z+dx*(shoulder+extra);
     if(localBuildings.some(b=>inPolygon(px,pz,b.polygon)))continue;
     if(lamp(px,pz))break;
    }
   }
  }}
  const courtGroup=new THREE.Group();courtGroup.name='wuyi-sunken-commercial-assembly';courtGroup.userData.ownerKey=entry.key;group.add(courtGroup);
  decorateWuyiEntrances(courtGroup,entry,sample,{pavement,cream,dark,trim,clearGlass,orange,glow,leaf,hedge},kitSign);
  const binding=courtGroup.userData.subjectBinding;if(binding){if(!objects.has(binding.objectId))objects.set(binding.objectId,new Set());objects.get(binding.objectId).add(courtGroup);}
  decorateSurfaceMetroExits(group,entry,sample,{pavement,cream,dark,trim,clearGlass,orange,glow,leaf,hedge},kitSign);
  const allowed=environmentRows.filter(r=>furniturePlacementAllowed(r)),excluded=environmentRows.filter(r=>!furniturePlacementAllowed(r));for(const r of allowed)if(r.kind==='lamp')lampPositions.push([r.x,r.z,entry.key]);
  const environment=environmentKit.build(entry,allowed,{heightAt:(x,z)=>sample(entry,x,z)});entry.wuyiEnvironment={version:2,objects:environment.objects,batches:environment.batches,excluded,exclusionRules:FURNITURE_EXCLUSIONS};if(!clockLighting)setTime(currentEnvironmentTime);
  applyWuyiShadowPolicy(group);
  if(sliced)yield;
  batchWuyiStaticSubtree(courtGroup,{transparentMaterials:batchableTransparent});
  if(sliced)yield;
  batchWuyiStaticSubtree(group,{transparentMaterials:batchableTransparent,skipSubtree:node=>node===courtGroup});
  return group;
 }
 function decorate(entry,data,sample){
  return decorateSteps(entry,data,sample,{sliced:false}).next().value;
 }
 function subjectObjects(){return [...objects].filter(([id,roots])=>[...roots][0]?.userData.subjectBinding||WUYI.features[id]&&id!=='268748336').map(([id,roots])=>{const binding=[...roots][0]?.userData.subjectBinding;if(binding)return{...binding,roots};const points=WUYI.features[id].polygon.slice(0,-1),world={x:points.reduce((s,p)=>s+p[0],0)/points.length,z:points.reduce((s,p)=>s+p[1],0)/points.length};return{objectId:'osm:way/'+id,name:({'527545453':'长沙国金中心 T1','527545451':'长沙国金中心 T2'}[id]??WUYI.features[id].name),sourceKeys:['way/'+id],legacySubjectKeys:['osm:'+id],poiIds:[],representatives:[{id:'way/'+id,role:'representative',world,entranceVerified:false,source:{snapshot:'src/wuyi-data.mjs',method:'source polygon representative'}}],sources:[{url:'https://www.openstreetmap.org/way/'+id,snapshot:'src/wuyi-data.mjs',referencePeriod:WUYI.referencePeriod}],roots};});}
 function photoSubjects(camera,root,options){return visibleObjectSubjects(subjectObjects(),camera,root,options);}
 let clockLighting=false;
 function setTime(mode){if(!['day','sunset','night'].includes(mode))return;clockLighting=false;crownTrim.emissiveIntensity=crownLighting[mode];currentEnvironmentTime=mode;environmentKit.setTime(mode);const night=mode==='night';setSignGlow(night?1:0);facadeHalos.setStrength(night?.34:0);glass.emissiveIntensity=night?.48:0;heiwadoGlass.emissiveIntensity=night?.88:mode==='sunset'?.32:0;showcase.emissiveIntensity=night?1.25:mode==='sunset'?.36:0;white.emissiveIntensity=night?.035:.12;trim.emissiveIntensity=ribbonTrim.emissiveIntensity=night?.32:0;stone.emissiveIntensity=night?.62:.025;glow.emissiveIntensity=night?1.25:.15;}
 function releaseEntry(entry){
  releasedEntries.add(entry);
  const managers=indoorResidencies.get(entry);
  if(managers){for(const manager of managers)manager.dispose();indoorResidencies.delete(entry);}
  signsByEntry.delete(entry);
  const owned=root=>{for(let p=root;p;p=p.parent)if(p===entry.group)return true;return false;};
  for(let i=lampPositions.length-1;i>=0;i--)if(lampPositions[i][2]===entry.key)lampPositions.splice(i,1);
  for(let i=siteRoots.length-1;i>=0;i--)if(owned(siteRoots[i]))siteRoots.splice(i,1);
  for(const [id,roots]of objects){
   for(const root of roots)if(owned(root))roots.delete(root);
   if(roots.size){if(buildings.has(id))buildings.set(id,[...roots].at(-1).userData);}else{objects.delete(id);buildings.delete(id);}
  }
 }
 function dispose(){disposed=true;for(const managers of indoorResidencies.values())for(const manager of managers)manager.dispose();indoorResidencies.clear();fallbackReliefUnitBox?.dispose();fallbackReliefUnitBox=null;crownTrim.dispose();facadeHalos.dispose();environmentKit.dispose();signsByEntry.clear();siteRoots.length=lampPositions.length=0;objects.clear();buildings.clear();for(const m of pooled){if(!m.map?.userData.sharedSurface)m.map?.dispose();if(m.emissiveMap!==m.map)m.emissiveMap?.dispose();m.dispose();}if(ownsSurfaces)surfaces.dispose();if(ownsPool)renderPool.dispose();}
 function setLightingSample(sample){
  clockLighting=true;currentEnvironmentTime=sample.time;
  environmentKit.setLightingSample(sample);
  facadeHalos.setStrength(.34*sample.palette.nightWeight);
  crownTrim.emissiveIntensity=blendPreset(crownLighting,sample);
  const glowLevel=sample.glow.landmark;
  setSignGlow(glowLevel);
  glass.emissiveIntensity=.48*glowLevel;
  heiwadoGlass.emissiveIntensity=.88*sample.glow.lamp;
  showcase.emissiveIntensity=1.25*sample.glow.lamp;
  white.emissiveIntensity=THREE.MathUtils.lerp(.12,.035,glowLevel);
  trim.emissiveIntensity=ribbonTrim.emissiveIntensity=.32*glowLevel;
  stone.emissiveIntensity=THREE.MathUtils.lerp(.025,.62,glowLevel);
  glow.emissiveIntensity=THREE.MathUtils.lerp(.15,1.25,sample.glow.lamp);
 }
 function setLabelsVisible(visible){labelsVisible=visible;for(const root of [...[...objects.values()].flatMap(roots=>[...roots]),...siteRoots])root.traverse(o=>{if(o.userData.referenceLabel)o.visible=visible;});}
 return{surfaceOpenings:WUYI_SURFACE_OPENINGS,ensureLoaded:loadWuyiInteriorData,isInteriorLoaded:isWuyiInteriorLoaded,updateIndoorResidency,requestInteriorHydrate,releaseEntry,poolStats:()=>renderPool.stats(),environmentEvidence:()=>({...environmentKit.evidence(),sceneRoots:siteRoots.length,subjectRoots:[...objects.values()].reduce((n,roots)=>n+roots.size,0),sourceSubjects:objects.size,subjectOwners:[...objects].map(([sourceId,roots])=>({sourceId,instances:roots.size,owners:[...new Set([...roots].map(root=>root.userData.ownerKey))]})),lightSlots:lampPositions.length,pointLights:0,dynamicLighting:'world shared emitter pool'}),setLabelsVisible,detailBuilding,decorate,decorateSteps,subjectObjects,photoSubjects,setTime,setLightingSample,setScreenBloom:facadeHalos.setScreenBloom,dispose,pavement,asphalt,buildings,WUYI};
}
