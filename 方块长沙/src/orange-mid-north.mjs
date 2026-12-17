import * as THREE from 'three';
import {regionContains,regionShape} from './surface-openings.mjs';
import {conformGroundGeometry,terrainEdgeCuts,terrainFootprintRange} from './city-surfaces.mjs';
import {boxSurfaceUV} from './pixel-surfaces.mjs';
import {ROAD_SECTION_DEFAULTS} from './road-sections.mjs';
import {walkSolid,walkSurface} from './walk-spaces.mjs';

export const ORANGE_STELE_KEY='way/1546045026';
const rectangle=(x,z,w,d)=>[[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]];
const footprint=[[-4328.75,1606.65],[-4316.80,1606.68],[-4316.78,1599.83],[-4328.73,1599.80],[-4328.75,1606.65]];
const columns=[-4328.20,-4317.35].flatMap(x=>[1600.35,1606.10].map(z=>({x,z,width:.36,depth:.36})));
const specs=[
 {id:'orange-statue-group',key:'node/8066937188',owner:'-5_2',name:'谁主沉浮雕像群',x:-4381.654,z:2900.624,
  tags:{historic:'memorial',memorial:'statue'},
  width:4,depth:2.4,bottom:37.81,top:38.16,
  blocks:[-1.12,0,1.12].map((offset,i)=>({offset,width:.8,depth:.6,height:[1.35,1.70,1.45][i]}))},
 {id:'orange-new-poetry-stele',key:ORANGE_STELE_KEY,owner:'-5_1',name:'《沁园春·长沙》新诗词碑',x:-4322.763,z:1603.238,
  bottom:30.10,roof:{bottom:35.45,top:35.75},columns,core:{width:2.2,depth:.56,top:33.685}},
 {id:'orange-bamboo-garden',key:'node/4393348190',owner:'-5_2',name:'竹园',x:-4343.847,z:2467.441,
  tags:{tourism:'attraction'},
  width:.9,depth:.7,bottom:36.96,top:37.15,tablet:{width:.68,depth:.4,top:37.88}}
];
export const ORANGE_MID_NORTH_SITES=specs.map(spec=>({...spec,shape:'orange-mid-north',
 objectId:'osm:'+spec.key,poiId:'osm-'+spec.key.replace('/','-'),sourceKeys:[spec.key],
 source:'https://www.openstreetmap.org/'+spec.key}));
export const isOrangeMidNorth=site=>site.shape==='orange-mid-north';

export function orangeMidNorthSites(entry,data,pois,heightAt){
 return ORANGE_MID_NORTH_SITES.filter(site=>site.owner===entry.key).flatMap(site=>{
  const poi=pois.find(p=>p.id===site.poiId);
  const stele=site.key===ORANGE_STELE_KEY;
  let polygon=rectangle(site.x,site.z,site.width,site.depth),building=null;
  const claims={key:site.key,source:site.source,name:site.name,tags:{...site.tags,...poi?.position?.osmTags}};
  if(stele){
   const matches=(data.buildings??[]).filter(b=>b.assetSource?.key===site.key);
   if(matches.length!==1)return [];
   [building]=matches;
   const original=building.polygon;
   if(original?.length!==footprint.length||!footprint.every(([x,z],i)=>original[i]?.[0]===x&&original[i]?.[1]===z))return [];
   polygon=original.slice(0,-1).map(p=>[...p]);
   Object.assign(claims,{tags:{...claims.tags,...building.assetSource.tags},footprint:original.map(p=>[...p]),
    legacyHeight:{meters:building.height,status:building.heightSource}});
  }
  const region={polygon,holes:[]};
  let topY=site.top;
  if(stele){
   const inOwner=polygon.every(([x,z])=>x>=entry.originX&&x<entry.originX+entry.terrain.size&&z>=entry.originZ&&z<entry.originZ+entry.terrain.size);
   if(!inOwner)return [];
   const supports=[...columns,{...site.core,x:site.x,z:site.z}];
   if(!supports.every(s=>rectangle(s.x,s.z,s.width,s.depth).every(p=>regionContains(region,...p))))return [];
   const terrain=terrainFootprintRange(region,entry,heightAt);
   topY=terrain.maxY+ROAD_SECTION_DEFAULTS.surfaceY;
   if(terrain.minY<=site.bottom||topY>=site.core.top||site.roof.bottom-topY<1.96)return [];
  }
  const maxY=stele?site.roof.top:site.tablet?.top??site.top+Math.max(...site.blocks.map(b=>b.height));
  const dimensionsEstimated={estimated:true,bottomY:site.bottom,topY,yaw:site.tablet?Math.PI:0,
   ...(stele?{form:'open canopy and central stele',roof:site.roof,columns,core:site.core,deckOffset:ROAD_SECTION_DEFAULTS.surfaceY}
    :{width:site.width,depth:site.depth,form:site.tablet?'stone garden marker':'three stylized relief blocks',blocks:site.blocks,tablet:site.tablet}),
   basis:stele?'Authored canopy, supports and stele fitted to the retained OSM footprint and triangulated DEM; deck uses the adjacent plaza datum.'
    :'Authored schematic form from the mapped feature type, with the base fitted to the local DEM.'};
  return [{...site,building,claims,dimensionsEstimated,materialOptions:{dark:{polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}},
   platform:{region,bottomY:site.bottom,topY},maxY}];
 });
}

export function orangeMidNorthPrecinct(site){
 return {gradeOpenings:site.building?[{id:site.id+':deck',...site.platform.region,layers:['ground'],
  source:site.source,objectId:site.objectId,role:'authored-public-floor-replacement',estimated:true}]:[]};
}

function deckGeometry(region,entry,heightAt,bottom){
 const ring=region.polygon;
 const shape=new THREE.ShapeGeometry(regionShape(region,entry)).rotateX(-Math.PI/2);
 const offset=ROAD_SECTION_DEFAULTS.surfaceY;
 const cap=conformGroundGeometry(shape,entry,(_entry,x,z)=>heightAt(x,z),offset);
 const positions=[];
 const p=cap.attributes.position;
 for(let i=0;i<cap.index.count;i+=3){
  const triangle=[0,1,2].map(j=>{const k=cap.index.getX(i+j);return [p.getX(k),p.getY(k),p.getZ(k)];});
  positions.push(...triangle.flat(),...triangle.reverse().flatMap(([x,,z])=>[x,bottom,z]));
 }
 cap.dispose();
 for(const [i,a] of ring.entries()){
  const b=ring[(i+1)%ring.length];
  const edge=terrainEdgeCuts(a,b,entry).map(t=>{
   const x=a[0]+t*(b[0]-a[0]),z=a[1]+t*(b[1]-a[1]);
   return [x-entry.originX,heightAt(x,z)+offset,z-entry.originZ];
  });
  for(let j=1;j<edge.length;j++){
   const u=edge[j-1],v=edge[j],loU=[u[0],bottom,u[2]],loV=[v[0],bottom,v[2]];
   positions.push(...u,...loU,...v,...v,...loU,...loV);
  }
 }
 const geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 geometry.computeVertexNormals();
 return geometry;
}

export function assembleOrangeMidNorth(site,entry,{material,heightAt,signTexture,version}){
 const group=new THREE.Group();
 group.name='heritage-'+site.id;
 const {id,objectId,name,poiId,source,sourceKeys,claims,dimensionsEstimated,platform,x,z}=site;
 group.userData.heritage={id,objectId,name,poiId,source,sourceKeys};
 const add=(geometry,role,part,light=null)=>{
  const m=material(site,role,light);
  boxSurfaceUV(geometry,m.map?.userData.repeatMetres??2);
  const mesh=new THREE.Mesh(geometry,m);
  mesh.name=id+':'+part;
  mesh.receiveShadow=true;
  group.add(mesh);
  return mesh;
 };
 const box=(part,bx,bz,w,d,lo,hi,role='stone',light=null)=>{
  const mesh=add(new THREE.BoxGeometry(w,hi-lo,d),role,part,light);
  mesh.position.set(bx-entry.originX,(lo+hi)/2,bz-entry.originZ);
  return light?mesh:walkSolid(mesh,{id:mesh.name});
 };
 const plaque=(width,height,y,frontZ)=>{
  const m=signTexture?.(site,name,width,height);
  if(!m)return;
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(width,height),m);
  mesh.position.set(x-entry.originX,y,frontZ-entry.originZ);
  mesh.rotation.y=Math.PI;
  group.add(mesh);
 };
 const trimFace=(part,width,height,y,frontZ)=>{
  const mesh=add(new THREE.PlaneGeometry(width,height),'dark',part,'porch');
  mesh.position.set(x-entry.originX,y,frontZ-entry.originZ);
  mesh.rotation.y=Math.PI;
 };
 if(site.building){
  const deck=add(deckGeometry(platform.region,entry,heightAt,site.bottom),'floor','deck');
  const spaceId=id+':public-deck';
  walkSurface(deck,{id:deck.name,spaceId,objectId,placeId:poiId,placeName:name,source,kind:'floor',public:true});
  walkSolid(deck,{id:deck.name,mode:'profiled-solid',contactGroup:spaceId,walkableCap:true,footContactSkin:.025});
  const g=new THREE.ExtrudeGeometry(regionShape(platform.region,entry),{depth:site.roof.top-site.roof.bottom,bevelEnabled:false}).rotateX(-Math.PI/2);
  const roof=add(g,'stone','canopy');
  roof.position.y=site.roof.bottom;
  walkSolid(roof,{id:roof.name});
  const support=(part,bx,bz,w,d,hi)=>{
   const region={polygon:rectangle(bx,bz,w,d),holes:[]};
   const lo=terrainFootprintRange(region,entry,heightAt).minY+ROAD_SECTION_DEFAULTS.surfaceY-.02;
   box(part,bx,bz,w,d,lo,hi);
  };
  for(const [i,c] of columns.entries())support('column-'+i,c.x,c.z,c.width,c.depth,site.roof.bottom);
  support('core',x,z,site.core.width,site.core.depth,site.core.top);
  plaque(2.04,.27,33.34,z-.283);
  trimFace('stele-trim',2.16,.04,33.60,z-site.core.depth/2);
  for(const [i,a] of platform.region.polygon.entries()){
   const b=platform.region.polygon[(i+1)%4],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
   const trim=box('eave-'+i,(a[0]+b[0])/2+dz/length*.06,(a[1]+b[1])/2-dx/length*.06,
    length-.12,.05,35.42,35.45,'dark','porch');
   trim.rotation.y=-Math.atan2(dz,dx);
  }
 }else{
  box('base',x,z,site.width,site.depth,site.bottom,site.top);
  if(site.tablet){
   box('tablet',x,z,site.tablet.width,site.tablet.depth,site.top,site.tablet.top,'masonry');
   plaque(.57,.24,37.62,z-.203);
  }else{
   for(const [i,b] of site.blocks.entries())box('relief-'+i,x+b.offset,z,b.width,b.depth,site.top,site.top+b.height,'masonry');
   trimFace('plinth-trim',3.7,.04,38.06,z-site.depth/2);
  }
 }
 const evidence={...group.userData.heritage,shape:site.shape,claims,dimensionsEstimated,platform,
  precinct:site.precinct??orangeMidNorthPrecinct(site),components:group.children.length,assemblyVersion:version};
 (entry.heritage??=[]).push(evidence);
 (entry.heritageFootprints??=[]).push(platform.region);
 return {group,evidence};
}
