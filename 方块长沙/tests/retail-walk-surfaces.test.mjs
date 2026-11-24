import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {WUYI} from '../src/wuyi-data.mjs';
import {APPLE_RETAIL,HEIWADO_RETAIL} from '../src/wuyi-place.mjs';
import {IFS_STREET_RETAIL} from '../src/wuyi-retail.mjs';
import {heiwadoCurvedFootprint,heiwadoFascias} from '../src/wuyi-site.mjs';
import {retailEdgeAt,retailEdgeForSpan,recessRetailFrontage,createRetailFrontage,retailPoint,RETAIL_FLOOR_FINISH} from '../src/retail-frontage.mjs';
import {walkSurface,createWalkSurfaceIndex,walkSurfaceAt,walkFootprintFits} from '../src/walk-spaces.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
const material=new T.MeshBasicMaterial(),materials=new Proxy({},{get:()=>material});
function realStores(){
 const ps=WUYI.features['527545435'].polygon,edge=retailEdgeAt(ps,APPLE_RETAIL.anchor,APPLE_RETAIL.width,APPLE_RETAIL.outward),curve=heiwadoCurvedFootprint(WUYI.features['52072595'].polygon);
 return [recessRetailFrontage(ps,edge,{...APPLE_RETAIL,from:edge.from,to:edge.to}),recessRetailFrontage(curve,heiwadoFascias(curve).north,HEIWADO_RETAIL),...IFS_STREET_RETAIL.map(record=>{const e=retailEdgeForSpan(ps,record.sourceSpan);return recessRetailFrontage(ps,e,{...record,from:e.from,to:e.to});})];
}
function make(retail,{finish=RETAIL_FLOOR_FINISH,base=62.5,originX=-3072,originZ=0}={}){
 const entry={key:'owner',originX,originZ},group=new T.Group();group.position.set(originX,0,originZ);
 const ground=(x,z)=>base+(x+2800)*.001+(z-300)*.003;
 const box=(g,m,x,y,z,w,h,d)=>{const mesh=new T.Mesh(new T.BoxGeometry(w,h,d),m);mesh.position.set(x,y+h/2,z);g.add(mesh);return mesh;};
 const made=createRetailFrontage({retail,entry,baseElevation:base,floorFinish:finish,sampleGround:ground,materials,box,beam:()=>{},sign:()=>{}});group.add(made.group);entry.walkSurfaceIndex=createWalkSurfaceIndex(group);
 return{entry,group,...made,ground,dispose(){entry.walkSurfaceIndex.dispose();group.traverse(o=>o.geometry?.dispose());}};
}

test('all six actual street tenants expose model-derived first-floor support, place and source across owner boundaries',()=>{
 for(const retail of realStores()){
  const m=make(retail,{originX:4096,originZ:-3072}),f=m.frame,p=retailPoint(f,-2.3,f.doorOffset),s=walkSurfaceAt([m.entry],p.x,p.z,f.walkingElevation);
  assert.equal(s.id,f.id+'-ground-floor');assert.equal(s.placeName,retail.record.tenant);assert.equal(s.source,retail.record.source);near(s.y,f.walkingElevation);
  const ray=new T.Raycaster(new T.Vector3(p.x,s.y+.05,p.z),new T.Vector3(0,-1,0),0,.1),hit=ray.intersectObject(m.group,true)[0];near(hit.point.y,s.y);
  // The owner is deliberately nowhere near the source coordinate. Selection
  // uses loaded real geometry, not floor(x/chunkSize) or an anchor lookup.
  assert.ok(p.x<m.entry.originX);assert.equal(walkSurfaceAt([{key:'actor-tile'},m.entry],p.x,p.z,s.y).id,s.id);
  assert.equal(walkSurfaceAt([m.entry],p.x,p.z,s.y+retail.record.storeyHeight),null,'decorative upper slab must not acquire public access');
  m.dispose();assert.equal(walkSurfaceAt([m.entry],p.x,p.z,s.y),null);
 }
});

test('one finish edit propagates through different actual buildings to mesh, support, path and indoor port while street contact follows terrain',()=>{
 for(const retail of realStores())for(const base of[62.5,64.3]){
  const a=make(retail,{base}),b=make(retail,{base,finish:{...RETAIL_FLOOR_FINISH,thickness:RETAIL_FLOOR_FINISH.thickness+.12}}),p=retailPoint(a.frame,-2.3,a.frame.doorOffset);
  near(walkSurfaceAt([b.entry],p.x,p.z,b.frame.walkingElevation).y-walkSurfaceAt([a.entry],p.x,p.z,a.frame.walkingElevation).y,.12);
  for(const collection of['pedestrianPaths','walkConnections']){
   const pa=a.entry[collection][0].points,pb=b.entry[collection][0].points;near(pb[1].y-pa[1].y,.12);near(pb[0].y,pa[0].y);near(pb[0].y,b.ground(pb[0].x,pb[0].z));assert.equal(pb[0].x,pa[0].x);assert.equal(pb[1].z,pa[1].z);
  }
  assert.equal(a.entry.walkConnections[0].source,b.entry.walkConnections[0].source);assert.equal(a.frame.doorWidth,b.frame.doorWidth);
  const ceilings=m=>{const list=[];m.group.traverse(o=>{if(o.userData.retailLevelBoundary)list.push([o.name,o.position.toArray(),o.geometry.parameters]);});return list;};assert.deepEqual(ceilings(a),ceilings(b));a.dispose();b.dispose();
 }
});

function support(polygon,y,metadata,holes=[]){const shape=new T.Shape(polygon.map(([x,z])=>new T.Vector2(x,-z)));shape.holes=holes.map(h=>new T.Path(h.map(([x,z])=>new T.Vector2(x,-z))));const mesh=walkSurface(new T.Mesh(new T.ShapeGeometry(shape).rotateX(-Math.PI/2),material),metadata);mesh.position.y=y;return mesh;}
test('a doorway body can stand on the union of actual floor and street; street is footprint-only and never overrides standing or place',()=>{
 for(const angle of[0,.71])for(const mirror of[1,-1]){
  const group=new T.Group();group.rotation.y=angle;group.scale.x=mirror;group.position.set(1024,0,-2048);
  group.add(support([[-4,0],[4,0],[4,5],[-4,5]],.08,{id:'room'}));group.add(support([[-4,-5],[4,-5],[4,0],[-4,0]],.055,{id:'street',footprintOnly:true}));const entry={walkSurfaceIndex:createWalkSurfaceIndex(group)},p=new T.Vector3(0,.08,.1).applyMatrix4(group.matrixWorld),street=new T.Vector3(0,.055,-1).applyMatrix4(group.matrixWorld);
  assert.equal(walkFootprintFits([entry],p.x,p.z,p.y,.525),true);assert.equal(walkSurfaceAt([entry],street.x,street.z,street.y),null);assert.equal(walkSurfaceAt([entry],p.x,p.z,p.y).id,'room');assert.equal(entry.walkSurfaceIndex.evidence().groundTriangles,2);
  entry.walkSurfaceIndex.dispose();assert.equal(entry.walkSurfaceIndex.evidence().groundTriangles,0);group.traverse(o=>o.geometry?.dispose());
 }
});
test('footprint-only ground preserves cut openings and cannot fill a missing lower floor or a bridge at another level',()=>{
 const group=new T.Group();group.add(support([[-4,-4],[4,-4],[4,4],[-4,4]],5,{id:'ground',footprintOnly:true},[[[.2,.2],[.3,.2],[.3,.3],[.2,.3]]]));const entry={walkSurfaceIndex:createWalkSurfaceIndex(group)};
 assert.equal(walkFootprintFits([entry],0,0,5,.525),false,'small actual shaft remains uncovered');assert.equal(walkFootprintFits([entry],-1,-1,5,.525),true);assert.equal(walkFootprintFits([entry],-1,-1,0,.525),false);assert.equal(walkFootprintFits([entry],-1,-1,9,.525),false);entry.walkSurfaceIndex.dispose();group.traverse(o=>o.geometry?.dispose());
});
test('invalid finish dimensions fail before publishing impossible paths',()=>{
 const retail=realStores()[0];for(const finish of[{bottom:-.1,thickness:.1},{bottom:0,thickness:0},{bottom:0,thickness:NaN},{bottom:0,thickness:100}])assert.throws(()=>make(retail,{finish}),/floor finish/);
});


test('one floor-finish edit moves all actual floor-standing display geometry and derived occupation, while upper displays stay structural',()=>{
 for(const retail of realStores()){
  const a=make(retail),b=make(retail,{finish:{...RETAIL_FLOOR_FINISH,thickness:RETAIL_FLOOR_FINISH.thickness+.12}});
  const mounts=m=>{m.group.updateWorldMatrix(true,true);const values=[];m.group.traverse(o=>{if(o.userData.floorAnchor)values.push({anchor:o.userData.floorAnchor,bounds:new T.Box3().setFromObject(o),name:o.name});});return values;},am=mounts(a),bm=mounts(b);
  assert.ok(am.length>=2);assert.equal(am.length,bm.length);
  for(let i=0;i<am.length;i++){const x=am[i],y=bm[i],ground=x.anchor.id===a.frame.floorAnchor.id;near(y.bounds.min.y-x.bounds.min.y,ground?.12:0);near(y.bounds.max.y-x.bounds.max.y,ground?.12:0);near(x.bounds.min.y,x.anchor.y);}
  const ac=a.entry.furniture.filter(f=>f.mountAnchorId),bc=b.entry.furniture.filter(f=>f.mountAnchorId);assert.equal(ac.length,retail.record.display==='electronics'?6:2);
  for(let i=0;i<ac.length;i++){near(bc[i].minY-ac[i].minY,.12);near(bc[i].maxY-ac[i].maxY,.12);near(ac[i].minY,a.frame.walkingElevation);assert.equal(ac[i].x,bc[i].x);assert.equal(ac[i].halfAlong,bc[i].halfAlong);assert.equal(ac[i].halfAcross,bc[i].halfAcross);}
  a.dispose();b.dispose();
 }
});
