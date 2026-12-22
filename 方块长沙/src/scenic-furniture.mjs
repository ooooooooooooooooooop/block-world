import {Box3,Vector3} from 'three';
import {boundarySweepInterval,footprintClearance,regionClearance} from './space-boundaries.mjs';
import {environmentColliders,environmentLabel,resolveEnvironmentObject} from './environment-objects.mjs';
import {groundFurniture} from './street-furniture.mjs';

const riversideBasis='Placement estimated from mapped path edges and finished ground in the Du Fu Pavilion waterfront viewing pockets.';
function viewingPocket(id,x,z,side,roadId){
 const basis='Authored viewing pocket on the flat DEM bench beside mapped footway '+roadId+'; positions and orientations are estimates.';
 const yaw=-side*Math.PI/2;
 return [
  {id:id+'-bench',kind:'bench',x,z,yaw},
  {id:id+'-guidepost',kind:'guidepost',x,z:z+3.5,yaw:-yaw},
  {id:id+'-railing',kind:'railing',profile:'stone-post-timber-railing',x:x+side*2.6,z,yaw}
 ].map(row=>({...row,basis,roadId,flatPocket:true}));
}
const placements={
 '-5_2':viewingPocket('orange-statue-viewing',-4301,2928,1,'184970418'),
 '-5_1':viewingPocket('orange-stele-viewing',-4239,1504,1,'184970426'),
 '-5_0':viewingPocket('orange-west-bank-viewing',-4321,138,-1,'1353595021'),
 '-5_3':[
  {id:'wentian-viewing-bench',kind:'bench',x:-4442.02,z:3504,yaw:Math.PI,deck:true,basis:'Placement estimated on the authored Wentian Platform deck alongside the east viewing bypass.'},
  {id:'south-tip-guidepost',kind:'guidepost',x:-4452.42,z:3480,yaw:0,basis:'Placement estimated from the mapped south-tip path edges and finished ground.'}
 ],
 '-4_1':[
  {id:'dufu-north-viewing-bench',kind:'bench',x:-3614,z:1215,yaw:Math.PI/2},
  {id:'dufu-north-guidepost',kind:'guidepost',x:-3614,z:1221,yaw:Math.PI/2},
  {id:'dufu-south-viewing-bench',kind:'bench',x:-3627,z:1340,yaw:Math.PI/2},
  {id:'dufu-south-guidepost',kind:'guidepost',x:-3627,z:1350,yaw:Math.PI/2},
  {id:'dufu-south-railing',kind:'railing',profile:'stone-post-timber-railing',x:-3628,z:1345,yaw:Math.PI/2}
 ]
};
export const SCENIC_CLEARANCE=.525;
export function scenicFurnitureRows(key){
 return (placements[key]??[]).map(row=>({...row,estimated:true,basis:row.basis??riversideBasis,
  interactiveAuthored:row.kind==='bench'||row.kind==='guidepost',
  ...(row.kind==='guidepost'?{dimensions:{height:2.1},tags:{name:'景点导览'}}:{})}));
}

function corners(box){
 const {x,z,alongX:u,alongZ:v,halfAlong:a,halfAcross:b}=box;
 return [[-a,-b],[a,-b],[a,b],[-a,b]].map(([s,t])=>[x+s*u-t*v,z+s*v+t*u]);
}
function edges(ring){
 return ring.map(([x,z],i)=>[{x,z},{x:ring[(i+1)%ring.length][0],z:ring[(i+1)%ring.length][1]}]);
}
export function scenicFootprintTouchesRegion(box,region,margin=SCENIC_CLEARANCE){
 return corners(box).some(p=>regionClearance(region,...p)<margin)||
  [region.polygon,...(region.holes??[])].some(ring=>edges(ring).some(([a,b])=>boundarySweepInterval(box,a,b,margin)));
}

// Compare against the rendered road/footway bands and junction patches,
// including tapers. Their actual mesh envelope is indexed by walking metadata.
export function* scenicRoadConflictSteps(root,box,margin=SCENIC_CLEARANCE,{sliced=true}={}){
 let conflict=null;
 const bounds=new Box3(),vertex=new Vector3();
 const r=Math.hypot(box.halfAlong,box.halfAcross)+margin;
 const roadMeshes=[];
 root.traverse(mesh=>{
  const id=mesh.userData.walkSurface?.id;
  if(id&&/-road-/.test(id))roadMeshes.push(mesh);
 });
 for(let mi=0;mi<roadMeshes.length;mi++){
  const mesh=roadMeshes[mi];
  const id=mesh.userData.walkSurface?.id;
  const {geometry}=mesh;
  if(!geometry.boundingBox)geometry.computeBoundingBox();
  bounds.copy(geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
  if(box.x+r<bounds.min.x||box.x-r>bounds.max.x||box.z+r<bounds.min.z||box.z-r>bounds.max.z)continue;
  const p=geometry.attributes.position,index=geometry.index;
  const triVertCount=index?.count??p.count;
  for(let i=0;i+2<triVertCount;i+=3){
   const polygon=[0,1,2].map(j=>{
    vertex.fromBufferAttribute(p,index?index.getX(i+j):i+j).applyMatrix4(mesh.matrixWorld);
    return [vertex.x,vertex.z];
   });
   const [a,b,c]=polygon;
   if(Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))<1e-8)continue;
   if(scenicFootprintTouchesRegion(box,{polygon},margin)){conflict=id;break;}
   if(sliced&&(i%192)===189)yield;
  }
  if(conflict)break;
  if(sliced)yield;
 }
 return conflict;
}

export function scenicRoadConflict(root,box,margin=SCENIC_CLEARANCE){
 return scenicRoadConflictSteps(root,box,margin,{sliced:false}).next().value;
}

function furnitureFootprint(object,colliders){
 const u=Math.cos(object.yaw),v=-Math.sin(object.yaw);
 const local=colliders.flatMap(corners).map(([x,z])=>[(x-object.x)*u+(z-object.z)*v,(z-object.z)*u-(x-object.x)*v]);
 const label=environmentLabel(object);
 if(label){
  const [x,,z]=label.position;
  local.push([x-label.width/2,z],[x+label.width/2,z]);
 }
 const bounds=[0,1].map(i=>[Math.min(...local.map(p=>p[i])),Math.max(...local.map(p=>p[i]))]);
 const [[a,b],[c,d]]=bounds,s=(a+b)/2,t=(c+d)/2;
 return {x:object.x+s*u-t*v,z:object.z+s*v+t*u,alongX:u,alongZ:v,halfAlong:(b-a)/2,halfAcross:(d-c)/2};
}

export function* validateScenicFurnitureSteps(entry,heightAt,occupiedRegions=[],{sliced=true}={}){
 const rows=scenicFurnitureRows(entry.key),objects=[],rejected=[],colliders=[...(entry.furniture??[])];
 if(!rows.length)return {objects,rejected};
 entry.group.updateWorldMatrix(true,true);
 const platform=entry.heritageSites?.find(s=>s.id==='wentian-platform')?.platform;
 for(const row of rows){
  if(sliced)yield;
  const supportAt=row.deck?(x,z)=>platform&&regionClearance(platform.region,x,z)<=0?platform.topY:null:heightAt;
  const y=supportAt(row.x,row.z);
  if(!Number.isFinite(y)){rejected.push({id:row.id,reason:'missing support'});continue;}
  const resolved=resolveEnvironmentObject({...row,y});
  const box=furnitureFootprint(resolved,environmentColliders(resolved,{baseElevation:y}));
  const footprint=corners(box);
  const support=footprint.map(p=>supportAt(...p));
  const tolerance=row.flatPocket ? .001 : .15;
  if(support.some(h=>!Number.isFinite(h)||Math.abs(h-y)>tolerance)){
   rejected.push({id:row.id,reason:'uneven or missing support'});
   continue;
  }
  const object=groundFurniture(resolved,supportAt);
  const solids=environmentColliders(object,{baseElevation:object.y});
  const top=row.flatPocket?Math.max(...solids.map(s=>s.maxY)):object.y+2.1;
  const blocked=colliders.find(c=>c.maxY>object.y+.025&&c.minY<top&&(
   footprint.some(p=>footprintClearance(c,...p)<SCENIC_CLEARANCE)||
   footprintClearance(box,c.x,c.z)<SCENIC_CLEARANCE+(c.radius??0)||
   edges(footprint).some(([a,b])=>boundarySweepInterval(c,a,b,SCENIC_CLEARANCE))));
  const region=[...(entry.buildings??[]),...(entry.water??[]),...(row.flatPocket?occupiedRegions:[])].find(r=>scenicFootprintTouchesRegion(box,r));
  const road=yield* scenicRoadConflictSteps(entry.group,box,SCENIC_CLEARANCE,{sliced});
  if(blocked||region||road){
   rejected.push({id:row.id,reason:blocked?.environmentId??blocked?.spaceId??blocked?.id??
    (blocked?'existing collider':region?.id??(region?'occupied region':road))});
   continue;
  }
  objects.push(object);colliders.push(...solids);
 }
 return {objects,rejected};
}

export function validateScenicFurniture(entry,heightAt,occupiedRegions=[]){
 return validateScenicFurnitureSteps(entry,heightAt,occupiedRegions,{sliced:false}).next().value;
}
