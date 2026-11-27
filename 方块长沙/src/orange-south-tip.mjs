import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {compilePrecinct} from './heritage-precinct.mjs';
import {boxSurfaceUV} from './pixel-surfaces.mjs';
import {boundarySegment} from './space-boundaries.mjs';
import {registerWalkConnection} from './walk-connections.mjs';
import {walkSolid,walkSurface} from './walk-spaces.mjs';
import {ROAD_SECTION_DEFAULTS,roadSectionSurfaceAt} from './road-sections.mjs';

const rectangle=(x,z,w,d)=>[[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]];
const ramp=rectangle(-4446.42,3486.305,2.8,12.61);
const approach=[-4446.42,3472.167];
export const WENTIAN_APPROACH_ROAD_ID='1353595021';
const deckY=29.4;
const railWidth=.24,railHeight=1.08;
const specs=[
 {id:'wentian-platform',node:4393297493,name:'问天台',tag:{tourism:'viewpoint'},shape:'viewpoint-platform',x:-4446.420,z:3500.610,width:14,depth:16,bottom:25.6,top:deckY,height:railHeight},
 {id:'zhidian-jiangshan',node:4393295094,name:'指点江山',tag:{memorial:'stone'},shape:'monument-stone',x:-4441.951,z:3445.691,width:1.6,depth:1,bottom:31.95,top:32.43,stone:[1.30,.66,1.10]},
 {id:'qinyuanchun-changsha-stele',node:12669416201,name:'《沁园春·长沙》诗词碑',tag:{memorial:'stele'},shape:'monument-stone',x:-4411.631,z:3113.696,width:1.8,depth:.9,bottom:36.60,top:37,stone:[1.45,.40,1.35]}
];
export const ORANGE_SOUTH_TIP_SITES=specs.map(spec=>{
 const key='node/'+spec.node,source='https://www.openstreetmap.org/'+key;
 return {...spec,source,objectId:'osm:'+key,poiId:'osm-node-'+spec.node,sourceKeys:[key],claims:{key,name:spec.name,tags:spec.tag,source},
  dimensionsEstimated:{estimated:true,width:spec.width,depth:spec.depth,bottomY:spec.bottom,topY:spec.top,yaw:0,form:spec.shape,
   ...(spec.stone?{stone:spec.stone}:{railWidth,railHeight,ramp:{width:2.8,length:12.61,bottomY:27.4},terrace:{width:3.6,depth:2.4,topY:30.05}}),
   basis:'Schematic footprints and forms derived from the mapped feature types; elevations fitted to the local DEM and approach.'},
  platform:{region:{polygon:rectangle(spec.x,spec.z,spec.width,spec.depth),holes:[]},bottomY:spec.bottom,topY:spec.top},
  maxY:spec.top+(spec.stone?.[2]??spec.height)};
});
export const isOrangeSouthTip=site=>site.shape==='viewpoint-platform'||site.shape==='monument-stone';

export function orangeSouthTipPrecinct(site){
 if(site.shape==='monument-stone')return {gradeOpenings:[]};
 const regions=[{id:'deck',polygon:site.platform.region.polygon},{id:'ramp',polygon:ramp}];
 const compiled=compilePrecinct({id:site.id,regions,ports:[{from:[site.x,3479],to:[site.x,3480.01],width:2.8}]});
 return {...compiled,gradeOpenings:regions.map(r=>({id:site.id+':'+r.id,polygon:r.polygon,
  layers:['ground'],source:site.source,objectId:site.objectId,role:'authored-public-floor-replacement',estimated:true}))};
}

// The two top triangles are also the collision cap. The remaining faces close
// the prism to the skirt datum with the same seam vertices as the cap.
function prism(ring,top,bottom,entry){
 const p=ring.map(([x,z],i)=>[x-entry.originX,top[i],z-entry.originZ]);
 const q=ring.map(([x,z],i)=>[x-entry.originX,Array.isArray(bottom)?bottom[i]:bottom,z-entry.originZ]);
 const vertices=[p[0],p[3],p[1],p[1],p[3],p[2],q[0],q[1],q[3],q[1],q[2],q[3]];
 for(let i=0;i<4;i++){
  const j=(i+1)%4;
  vertices.push(p[i],p[j],q[i],p[j],q[j],q[i]);
 }
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute(vertices.flat(),3));
 g.computeVertexNormals();
 return g;
}

export function assembleOrangeSouthTip(site,entry,{material,heightAt,signTexture,version}){
 const group=new THREE.Group();
 group.name=site.id;
 group.userData.heritage={id:site.id,objectId:site.objectId,name:site.name,poiId:site.poiId,source:site.source,sourceKeys:site.sourceKeys};
 const spaceId=site.id+':public-deck',precinct=site.precinct??orangeSouthTipPrecinct(site),rails=[];
 const add=(geometry,role,id,lightingRole=null)=>{
  const m=material(site,role,lightingRole);
  boxSurfaceUV(geometry,m.map?.userData.repeatMetres??2);
  const mesh=new THREE.Mesh(geometry,m);
  mesh.name=site.id+':'+id;mesh.receiveShadow=true;
  group.add(mesh);
  return mesh;
 };
 const box=(x,z,width,depth,bottom,top,role,id,light=null)=>{
  const mesh=add(new THREE.BoxGeometry(width,top-bottom,depth),role,id,light);
  mesh.position.set(x-entry.originX,(bottom+top)/2,z-entry.originZ);
  return mesh;
 };
 const solid=(m,id)=>walkSolid(m,{id:site.id+':'+id,kind:'scenic-stone'});
 let connection=null;
 if(site.shape==='monument-stone'){
  const [width,depth,height]=site.stone;
  solid(box(site.x,site.z,site.width,site.depth,site.bottom,site.top,'stone','base'),'base');
  solid(box(site.x,site.z,width,depth,site.top,site.top+height,'masonry','stone'),'stone');
  const inscription=signTexture?.(site,site.name,width*.86,height*.35);
  if(inscription){
   const mesh=new THREE.Mesh(new THREE.PlaneGeometry(width*.86,height*.35),inscription);
   mesh.position.set(site.x-entry.originX,site.top+height*.65,site.z-entry.originZ-depth/2-.003);
   mesh.rotation.y=Math.PI;group.add(mesh);
  }
 }else{
  const north=ramp.slice(0,2).map(p=>heightAt(...p));
  const top=[...north,deckY,deckY];
  const caps=[['deck',site.platform.region.polygon,Array(4).fill(deckY),site.bottom],['ramp',ramp,top,27.4]];
  for(const [name,ring,ys,bottom] of caps){
   const id=site.id+':'+name,mesh=add(prism(ring,ys,bottom,entry),'stone',name);
   walkSurface(mesh,{id,spaceId,objectId:site.objectId,placeName:site.name,placeId:site.poiId,source:site.source,kind:'floor',public:true});
   walkSolid(mesh,{id,mode:'profiled-solid',contactGroup:spaceId,walkableCap:true,footContactSkin:.025});
  }
  const railGeometry=[];
  const northZ=ramp[0][1],southZ=ramp[3][1];
  for(const run of precinct.boundaryRuns){
   const dx=run.b[0]-run.a[0],dz=run.b[1]-run.a[1],length=Math.hypot(dx,dz);
   const nx=-dz/length*railWidth,nz=dx/length*railWidth;
   const ring=[run.a,run.b,[run.b[0]+nx,run.b[1]+nz],[run.a[0]+nx,run.a[1]+nz]];
   const yAt=([x,z])=>run.region==='deck'?deckY:north[x<site.x?0:1]+(deckY-north[x<site.x?0:1])*(z-northZ)/(southZ-northZ);
   const ys=ring.map(yAt);
   railGeometry.push(prism(ring,ys.map(y=>y+railHeight),ys,entry));
   const endpoint=(p,y)=>({x:p[0]+nx/2,z:p[1]+nz/2,minY:y,maxY:y+railHeight});
   rails.push(boundarySegment(endpoint(run.a,ys[0]),endpoint(run.b,ys[1]),railWidth,{id:run.id,kind:'scenic-balustrade'}));
  }
  add(mergeGeometries(railGeometry),'stone','balustrades');
  for(const geometry of railGeometry)geometry.dispose();
  entry.furniture??=[];entry.furniture.push(...rails);
  solid(box(site.x,site.z,3.6,2.4,deckY,30.05,'masonry','viewing-terrace'),'viewing-terrace');
  box(site.x,site.z-1.201,3.15,.02,29.57,29.615,'dark','terrace-trim','porch');
  box(site.x,site.z+7.754,13,.024,30.10,30.14,'dark','balustrade-trim','porch');
  const road=entry.roads?.find(r=>String(r.id)===WENTIAN_APPROACH_ROAD_ID);
  const roadY=road&&roadSectionSurfaceAt(road,...approach,heightAt(...approach))?.y;
  if(Number.isFinite(roadY)){
   const points=[[...approach,roadY-ROAD_SECTION_DEFAULTS.feetClearance],[site.x,3480,(north[0]+north[1])/2],
    [site.x,3492.61,deckY],[site.x,3495.40,deckY],[-4443.62,3495.40,deckY],[-4443.62,3503,deckY]]
    .map(([x,z,y])=>({x,y,z}));
   points[0].roadAccess=true;
   connection=registerWalkConnection(entry,{id:site.id+':road-approach',spaceId,objectId:site.objectId,
    kind:'public-floor-path',source:site.source,sourceVersion:version,approachRoadId:WENTIAN_APPROACH_ROAD_ID,
    physicalValidation:'body',anchorRole:'entrance',estimated:true,basis:'Mapped road centreline and finished model walk surfaces',width:2,points});
  }
 }
 const evidence={id:site.id,name:site.name,objectId:site.objectId,source:site.source,sourceKeys:site.sourceKeys,
  shape:site.shape,claims:site.claims,dimensionsEstimated:site.dimensionsEstimated,platform:site.platform,
  precinct,rails,connection,components:group.children.length,assemblyVersion:version};
 entry.heritage??=[];entry.heritage.push(evidence);
 entry.heritageFootprints??=[];entry.heritageFootprints.push(site.platform.region,...precinct.gradeOpenings.filter(r=>r.id.endsWith(':ramp')));
 return {group,evidence};
}
