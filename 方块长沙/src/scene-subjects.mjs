import * as THREE from 'three';
import {reliefSamples} from './facade-relief-instances.mjs';
import {SCENIC_QUERY_LAYER} from './scenic-static-batches.mjs';
import {subjectIdentity} from './place-bindings.mjs';
const sourceRenderLayers = new THREE.Layers();
const canopyName='五一广场钢廊架';
const canopyId='site:wuyi-steel-canopy';
const canopyAliases=Array.from({length:5},(_,i)=>1552467172+i)
 .flatMap(id=>['osm:way/'+id,'osm:'+id]);

export function dedupePhotoSubjects(subjects){
 const groups=new Map();
 for(const subject of subjects){
  let id;
  try{id=subjectIdentity(subject);}catch{groups.set(Symbol(),subject);continue;}
  const name=subject.name?.normalize?.('NFKC').trim().replace(/\s+/g,' ');
  const canopy=name===canopyName||id===canopyId||canopyAliases.includes(id);
  const key=canopy?canopyId:id??(name?'name:'+name:Symbol());
  const previous=groups.get(key);
  if(!previous&&!canopy){groups.set(key,subject);continue;}
  const strongest=previous?.visibleSamples>subject.visibleSamples?previous:subject;
  const union=field=>[...new Set([...(previous?.[field]??[]),...(subject[field]??[])])];
  const merged={...strongest,poiIds:union('poiIds'),sourceKeys:union('sourceKeys'),
   sourceRefs:[...new Map(union('sourceRefs').map(ref=>[JSON.stringify(ref),ref])).values()],
   legacySubjectKeys:union('legacySubjectKeys')};
  if(canopy){
   merged.objectId=canopyId;merged.name=canopyName;
   merged.legacySubjectKeys=[...new Set([...merged.legacySubjectKeys,...canopyAliases])];
   delete merged.osmId;delete merged.osmType;
  }
  groups.set(key,merged);
 }
 return [...groups.values()];
}

function projectedArea(bounds,camera){
 const points=[];
 for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z]){
  const point=new THREE.Vector3(x,y,z).applyMatrix4(camera.matrixWorldInverse);
  if(point.z>=-camera.near)return 1;
  points.push(point.applyMatrix4(camera.projectionMatrix));
 }
 const span=axis=>Math.max(0,Math.min(.98,Math.max(...points.map(p=>p[axis])))-
  Math.max(-.98,Math.min(...points.map(p=>p[axis]))));
 return span('x')*span('y')/4;
}
export function isDecorativeVisual(object){
 for(let p=object;p;p=p.parent)if(p.userData?.decorativeVisual)return true;
 return false;
}
function isOpaqueHit(hit,camera,root){
 const {object,face}=hit;
 const material=Array.isArray(object.material)?object.material[face?.materialIndex]:object.material;
 const layers=object.userData.scenicStaticSource?sourceRenderLayers:object.layers;
 if(!object.isMesh||!material||material.visible===false||material.transparent||!camera.layers.test(layers))return false;
 for(let p=object;p;p=p.parent){if(!p.visible)return false;if(p===root)break;}
 return true;
}
// A compound object's box can contain a courtyard or a gap between wings.
// Fall back to bounded samples ON its rendered geometry, not more empty box
// centres. Large projected parts come first; each contributes actual triangle
// centroids, so annex/entry extents cannot move every ray off the main building.
function surfaceSamples(root,frustum,origin,maxDistance){
 const meshes=[];
 const add=(mesh,bounds)=>{
  if(bounds.isEmpty()||!frustum.intersectsBox(bounds)||bounds.distanceToPoint(origin)>=maxDistance)return;
  const size=bounds.getSize(new THREE.Vector3()),distance=Math.max(1,bounds.distanceToPoint(origin));
  meshes.push({mesh,score:(size.x*size.y+size.x*size.z+size.y*size.z)/(distance*distance)});
 };
 root.traverseVisible(mesh=>{
  if(mesh.userData.scenicStaticBatch||isDecorativeVisual(mesh)||!mesh.isMesh||!mesh.geometry?.attributes.position||mesh.material?.transparent)return;
  const sources=reliefSamples.get(mesh);
  if(sources){
   for(const source of sources){
    source.matrixWorld.multiplyMatrices(mesh.matrixWorld,source.matrix);
    add(source,source.geometry.boundingBox.clone().applyMatrix4(source.matrixWorld));
   }
  }else if(!mesh.isInstancedMesh)add(mesh,new THREE.Box3().setFromObject(mesh));
 });
 meshes.sort((a,b)=>b.score-a.score);const samples=[];
 for(const {mesh}of meshes.slice(0,8)){const g=mesh.geometry,p=g.attributes.position,n=Math.floor((g.index?.count??p.count)/3);for(const i of new Set([0,Math.floor(n/3),Math.floor(2*n/3),n-1])){if(i<0)continue;const point=new THREE.Vector3();for(let k=0;k<3;k++)point.add(new THREE.Vector3().fromBufferAttribute(p,g.index?g.index.getX(i*3+k):i*3+k));point.multiplyScalar(1/3).applyMatrix4(mesh.matrixWorld);samples.push(point);}}
 return samples;
}
// The same identity owns every loaded physical fragment. Visibility follows the
// current rendered world, including complete fog occlusion, never POI proximity.
export function visibleObjectSubjects(objects,camera,root,{maxDistance=Infinity,includeDecorativeOccluders=false}={}){
 root.updateMatrixWorld(true);camera.updateMatrixWorld(true);
 const projection=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),frustum=new THREE.Frustum().setFromProjectionMatrix(projection),ray=new THREE.Raycaster(),origin=camera.getWorldPosition(new THREE.Vector3()),subjects=[];
 ray.layers.enable(SCENIC_QUERY_LAYER);
 for(const object of objects){const roots=new Set(object.roots instanceof Map?object.roots.keys():object.roots);let visibleSamples=0,score=0,visibleArea=0,visibleCentrality=0;
  for(const obj of roots){const bounds=new THREE.Box3().setFromObject(obj);if(bounds.isEmpty()||bounds.distanceToPoint(origin)>=maxDistance||!frustum.intersectsBox(bounds))continue;const center=bounds.getCenter(new THREE.Vector3());let visible=0;
   const area=projectedArea(bounds,camera);if(area<.00015)continue;
   const check=point=>{const projected=point.clone().project(camera);if(Math.abs(projected.x)>.98||Math.abs(projected.y)>.98||projected.z>1||projected.z< -1||origin.distanceTo(point)>=maxDistance)return false;
    ray.far=Math.min(maxDistance,origin.distanceTo(point)+.02);ray.set(origin,point.clone().sub(origin).normalize());const hit=ray.intersectObject(root,true).find(h=>h.distance<maxDistance&&isOpaqueHit(h,camera,root)&&(includeDecorativeOccluders||!isDecorativeVisual(h.object)));let parent=hit?.object;while(parent&&!roots.has(parent))parent=parent.parent;
    if(!parent)return false;
    const hitNdc=hit.point.clone().project(camera);
    const centrality=Math.max(Math.abs(hitNdc.x),Math.abs(hitNdc.y));
    if(centrality>.9&&area<.015)return false;
    const sampleScore=area*(1-.8*centrality**2);
    if(sampleScore>score){
     // Expose centredness from the subject bounds centre so visual trim with identical bounds stays invariant.
     const centerNdc=center.clone().project(camera);
     const centerOffset=Math.max(Math.abs(centerNdc.x),Math.abs(centerNdc.y));
     score=sampleScore;visibleArea=area;visibleCentrality=THREE.MathUtils.clamp(1-centerOffset,0,1);
    }
    return true;
   };
   for(const fraction of[.25,.5,.85]){const point=center.clone();point.y=bounds.min.y+(bounds.max.y-bounds.min.y)*fraction;if(check(point))visible++;}
   if(!visible){let probes=0;for(const point of surfaceSamples(obj,frustum,origin,maxDistance)){const projected=point.clone().project(camera);if(Math.abs(projected.x)>1||Math.abs(projected.y)>1||projected.z>1||projected.z< -1)continue;if(probes++>=12)break;if(check(point)&&++visible>=3)break;}}
   visibleSamples=Math.max(visibleSamples,visible);
  }
  if(visibleSamples){
   // A landmark can own geometry from another OSM element. Keep that provenance in sourceKeys.
   const sourceKey=object.objectId?.startsWith('osm:')?object.objectId.slice(4):[...object.sourceKeys??[]][0];
   const match=sourceKey?.match(/^(node|way|relation)\/(\d+)$/);subjects.push({score,subject:{objectId:object.objectId,name:object.name,poiIds:[...object.poiIds??[]],sourceKeys:[...object.sourceKeys??[]],legacySubjectKeys:[...object.legacySubjectKeys??[]],sourceRefs:structuredClone(object.sources??[]),...(match?{osmType:match[1],osmId:match[2]}:{}),visibleSamples,area:visibleArea,centrality:visibleCentrality}});}
 }
 return dedupePhotoSubjects(subjects.sort((a,b)=>b.score-a.score).map(({subject})=>subject));
}
