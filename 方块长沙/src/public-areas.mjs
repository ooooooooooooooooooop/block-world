import * as THREE from 'three';
import {conformGroundGeometry,conformGroundGeometrySteps,horizontalSurfaceUV} from './city-surfaces.mjs';
import {ROAD_SECTION_DEFAULTS} from './road-sections.mjs';
import {walkSurface} from './walk-spaces.mjs';
import {regionContains,regionShape} from './surface-openings.mjs';

// Only same-source, same-boundary ground areas may replace an old perimeter
// road. Elevated areas deliberately remain on the existing path until their
// actual structure, height and public connections can be assembled together.
export function validatePublicAreas(catalog,manifest,sourceSha256){
 if(catalog==null)return null;
 if(catalog.schemaVersion!==1||catalog.sourceSha256!==sourceSha256||catalog.boundarySha256!==manifest.productionScope?.boundarySha256||catalog.waterCatalogSha256!==(manifest.waterBodies?.catalogSha256??null)||!Array.isArray(catalog.areaIds)||!catalog.chunks||typeof catalog.chunks!=='object')throw new TypeError('公共步行区域与当前城市来源不一致，请重新生成。');
 const ids=new Set(catalog.areaIds),found=new Set();if(ids.size!==catalog.areaIds.length)throw new TypeError('公共步行区域来源重复。');
 for(const [key,areas] of Object.entries(catalog.chunks)){
  if(!manifest.chunks?.[key]||!Array.isArray(areas))throw new TypeError('公共步行区域分块不属于当前地图。');
  for(const a of areas){
   const validRing=r=>Array.isArray(r)&&r.length>=4&&r.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))&&r[0][0]===r.at(-1)[0]&&r[0][1]===r.at(-1)[1];
   if(!ids.has(a.id)||a.sourceKey!=='way/'+a.id||!['pedestrian','footway'].includes(a.kind)||!validRing(a.polygon)||!(a.holes??[]).every(validRing))throw new TypeError('公共步行区域轮廓或身份无效。');
   found.add(a.id);
  }
 }
 if(found.size!==ids.size)throw new TypeError('公共步行区域缺少实际分块。');
 return{catalog,ids,forChunk:key=>catalog.chunks[key]??[],ownsRoad:road=>!road.authored&&ids.has(String(road.id))};
}

export const publicAreaContains=(areas,x,z)=>areas.some(area=>regionContains(area,x,z));

// A ground area must not steal a foot from a separate elevated road whose
// actual surface is closer to the actor's current level.
export function publicAreaStandingHeight(areaSurface,roadSurface,referenceHeight){
 if(areaSurface?.kind==='native-public-area'&&roadSurface?.elevationMode==='elevated'&&Number.isFinite(referenceHeight)&&Number.isFinite(roadSurface.y)&&Math.abs(roadSurface.y-referenceHeight)<Math.abs(areaSurface.y-referenceHeight))return roadSurface.y;
 return areaSurface?.y??null;
}

export function* createPublicAreaMeshSteps(area,entry,material,sampleGround,carveSteps,{sliced=true}={}){
 let geometry=new THREE.ShapeGeometry(regionShape(area,entry));geometry.rotateX(-Math.PI/2);
 geometry=yield* conformGroundGeometrySteps(geometry,entry,sampleGround,ROAD_SECTION_DEFAULTS.surfaceY,{sliced});
 geometry=yield* carveSteps(geometry,entry);
 geometry=horizontalSurfaceUV(geometry,entry,material.map?.userData.repeatMetres??2);
 const mesh=new THREE.Mesh(geometry,material);mesh.receiveShadow=true;
 walkSurface(mesh,{id:entry.key+'-public-area-'+area.id,priority:3,defaultPriority:3,kind:'native-public-area',public:true,sourceKey:area.sourceKey});
 return mesh;
}

export function createPublicAreaMesh(area,entry,material,sampleGround,carve){
 let geometry=new THREE.ShapeGeometry(regionShape(area,entry));geometry.rotateX(-Math.PI/2);
 geometry=conformGroundGeometry(geometry,entry,sampleGround,ROAD_SECTION_DEFAULTS.surfaceY);
 geometry=carve(geometry,entry);
 geometry=horizontalSurfaceUV(geometry,entry,material.map?.userData.repeatMetres??2);
 const mesh=new THREE.Mesh(geometry,material);mesh.receiveShadow=true;
 walkSurface(mesh,{id:entry.key+'-public-area-'+area.id,priority:3,defaultPriority:3,kind:'native-public-area',public:true,sourceKey:area.sourceKey});
 return mesh;
}
