import * as THREE from 'three';
import {poiObjectId} from './place-bindings.mjs';
import {terrainFootprintRange} from './city-surfaces.mjs';
import {walkSolid} from './walk-spaces.mjs';

const node=3741318540;
const sourceKey='node/'+node;
const source='https://www.openstreetmap.org/'+sourceKey;
const provenance='data/authoring/orange-tip.json';
const estimated={estimated:true,status:'reference-estimate',basis:provenance};
const footwayKeys=['way/370432272','way/1225622617'];
// Full precision from the retained routing graph. The POI catalogue rounds x/z.
const junction={x:-4427.506351583815,y:36.661578170305134,z:3316.860287301902};
const offset={x:-2.25,z:2.25};
const dimensions={plinth:[2.7,1.45,.29],stele:[2.15,.56,1.72],cap:[2.25,.65,.12]};
export const ORANGE_TIP_LOCALITY=Object.freeze({
 id:'orange-tip-locality',objectId:'osm:'+sourceKey,poiId:'osm-node-'+node,
 owner:'-5_3',shape:'orange-tip-locality',source,sourceKeys:[sourceKey],
});
export const isOrangeTipLocality=site=>site.shape===ORANGE_TIP_LOCALITY.shape;

export function orangeTipLocality(entry,data,pois,heightAt){
 if(entry.key!==ORANGE_TIP_LOCALITY.owner)return null;
 const poi=pois.find(p=>poiObjectId(p)===ORANGE_TIP_LOCALITY.objectId);
 if(!poi?.world||!footwayKeys.every(key=>data.roads?.some(road=>(road.sourceKey??'way/'+road.id)===key)))return null;
 const x=junction.x-6,z=junction.z+6,yaw=-Math.PI/4;
 const [width,depth,plinthHeight]=dimensions.plinth;
 const polygon=[[-width,-depth],[width,-depth],[width,depth],[-width,depth]].map(([u,v])=>[
  x+(u*Math.cos(yaw)+v*Math.sin(yaw))/2,z+(-u*Math.sin(yaw)+v*Math.cos(yaw))/2,
 ]);
 const region={polygon,holes:[]};
 const terrain=terrainFootprintRange(region,entry,heightAt);
 const topY=terrain.maxY+plinthHeight;
 return {...ORANGE_TIP_LOCALITY,name:poi.name,poiId:poi.id,x,z,yaw,estimated:true,provenance,
  claims:{sourceKey,footways:footwayKeys,plaza:'way/1522142590',surveyedBuildingFootprint:false},
  dimensionsEstimated:estimated,appearance:{palette:{stone:0x9c9b91,dark:0x494a43,gold:0x927248}},
  platform:{region,topY,bottomY:terrain.minY-.08},maxY:topY+dimensions.stele[2]+dimensions.cap[2],
  observation:{offset,source:provenance,approach:junction,graphNode:node},
  frame:{centre:[junction.x,junction.z]},precinct:{gradeOpenings:[]},
 };
}

export function assembleOrangeTipLocality(site,entry,{material,signTexture,version}){
 const {id,x,z,yaw,platform,observation,provenance}=site;
 const group=new THREE.Group();
 group.name='heritage-'+id;
 group.position.set(x-entry.originX,platform.topY,z-entry.originZ);
 group.rotation.y=yaw;
 const box=(part,role,width,depth,bottom,top,faceZ=0,lighting=null)=>{
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(width,top-bottom,depth),material(site,role,lighting));
  mesh.name=id+':'+part;
  mesh.position.set(0,(top+bottom)/2,faceZ);
  mesh.receiveShadow=true;
  group.add(mesh);
  return mesh;
 };
 const solid=(part,role,[width,depth],bottom,top)=>{
  const mesh=box(part,role,width,depth,bottom,top);
  walkSolid(mesh,{id:mesh.name,kind:'heritage-solid',source:site.source,estimated:true});
 };
 const steleTop=dimensions.stele[2];
 solid('plinth','stone',dimensions.plinth,platform.bottomY-platform.topY,0);
 solid('stele','stone',dimensions.stele,0,steleTop);
 solid('cap','stone',dimensions.cap,steleTop,steleTop+dimensions.cap[2]);
 const face=-dimensions.stele[1]/2;
 box('name-panel','dark',1.72,.025,.59,1.42,face);
 box('accent','gold',1.74,.025,.54,.57,face,'porch');
 const sign=signTexture?.(site,site.name,1.57,.53,'#eae0c4');
 if(sign){
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(1.57,.53),sign);
  mesh.position.set(0,1.02,face-.015);
  mesh.rotation.y=Math.PI;
  group.add(mesh);
 }
 const evidence={id,objectId:site.objectId,poiId:site.poiId,name:site.name,source:site.source,
  sourceKeys:site.sourceKeys,kind:'locality',claims:site.claims,dimensionsEstimated:estimated,
  shape:site.shape,frame:site.frame,observation,provenance,estimated:true,platform,
  components:group.children.length,assemblyVersion:version};
 group.userData.heritage=evidence;
 (entry.heritage??=[]).push(evidence);
 (entry.heritageFootprints??=[]).push(platform.region);
 return {group,evidence};
}
