import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import * as T from 'three';
import {prepareRoadSection,roadBandGeometry,roadBridgeSection,closeRoadDeckGeometry,roadSectionSurfaceAt,roadJointPatches} from '../src/road-sections.mjs';
import {horizontalSurfaceUV,cutGroundGeometry} from '../src/city-surfaces.mjs';
import {createSurfaceOpenings} from '../src/surface-openings.mjs';
import {walkSurface,walkSolid,createWalkSurfaceIndex} from '../src/walk-spaces.mjs';
import {hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';import {ACTOR_BODY} from '../src/actor-motion.mjs';
const make=(raw,e)=>prepareRoadSection({...raw,points:raw.points.map(([x,y,z])=>({x,y,z})),groundConforming:raw.elevationMode==='ground'},e);

test('the Daximen central seam follows the rising ribbon edge at the clipped vertices',()=>{
 const entry={originX:-4096,originZ:0};
 const ids=['1519654501','1112911795'];
 const {roads}=JSON.parse(fs.readFileSync('data/chunks/-4_0.json'));
 const incident=ids.map(id=>make(roads.find(road=>road.id===id),entry));
 const patches=roadJointPatches(incident,entry,()=>0);
 try{
  assert.equal(patches.length,1);
  const [patch]=patches;
  assert.equal(patch.nativeNodeId,7792259522);
  assert.equal(patch.carriageway,true);
  const points=patch.geometry.attributes.position;
  const ribbon=roadBandGeometry(incident[0],incident[0].crossSection.bands[0],entry);
  try{
   const r=ribbon.attributes.position;
   const a=new T.Vector3().fromBufferAttribute(r,0),b=new T.Vector3().fromBufferAttribute(r,2);
   const dx=b.x-a.x,dz=b.z-a.z,length2=dx*dx+dz*dz;
   const contacts=[];
   for(let i=0;i<points.count;i++){
    const p=new T.Vector3().fromBufferAttribute(points,i);
    const t=((p.x-a.x)*dx+(p.z-a.z)*dz)/length2;
    if(t<0||t>1||Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz)>1e-4)continue;
    assert.ok(Math.abs(p.y-(a.y+t*(b.y-a.y)))<.01,JSON.stringify({p,t,expected:a.y+t*(b.y-a.y)}));
    contacts.push(p.y);
   }
   assert.ok(Math.max(...contacts)-Math.min(...contacts)>.01);
  }finally{ribbon.dispose();}
 }finally{for(const patch of patches)patch.geometry.dispose();}
});
function closed(g){const p=g.attributes.position,edges=new Map(),key=i=>[p.getX(i),p.getY(i),p.getZ(i)].join(',');let volume=0;for(let i=0;i<p.count;i+=3){for(let j=0;j<3;j++){const k=[key(i+j),key(i+(j+1)%3)].sort().join('/');edges.set(k,(edges.get(k)??0)+1);}const a=new T.Vector3().fromBufferAttribute(p,i),b=new T.Vector3().fromBufferAttribute(p,i+1),c=new T.Vector3().fromBufferAttribute(p,i+2);volume+=a.dot(b.cross(c))/6;}assert.ok([...edges.values()].every(n=>n===2),'All structural edges must be paired');assert.ok(volume>0,'Outward shell winding');}
test('both real native bridge sections retain exact deck/support, close below and allow physical bodies on rising caps',()=>{for(const[tile,id]of[['-12_1','785866822'],['-10_0','1350612777']]){const raw=JSON.parse(fs.readFileSync('data/chunks/'+tile+'.json')).roads.find(r=>r.id===id),[tx,tz]=tile.split('_').map(Number),e={originX:tx*1024,originZ:tz*1024,group:new T.Group()},r=make(raw,e),band=r.crossSection.bands[0],profile=roadBridgeSection(r,band),g=closeRoadDeckGeometry(horizontalSurfaceUV(roadBandGeometry(r,band,e),e,8),e,profile.depth,8),m=new T.Mesh(g,new T.MeshBasicMaterial());closed(g);e.group.position.set(e.originX,0,e.originZ);walkSurface(m,{id,footprintOnly:true});walkSolid(m,{id,mode:'profiled-solid',kind:'native-bridge-deck',walkableCap:true,footContactSkin:.025});e.group.add(m);e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture=e.walkSurfaceIndex.obstacles;
 try{for(let i=1;i<r.points.length;i++){const a=r.points[i-1],b=r.points[i],at=t=>({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t}),height=(x,z)=>roadSectionSurfaceAt(r,x,z,0).y;for(const t of[.15,.5,.85]){const p=at(t),y=height(p.x,p.z),hit=new T.Raycaster(new T.Vector3(p.x,y+3,p.z),new T.Vector3(0,-1,0)).intersectObject(m)[0],low=new T.Raycaster(new T.Vector3(p.x,y-3,p.z),new T.Vector3(0,1,0)).intersectObject(m)[0];assert.ok(Math.abs(hit.point.y+.03-y)<1e-5);assert.ok(Math.abs(low.point.y+.36+.03-y)<1e-5);assert.equal(hitsFurniture(e,p.x,p.z,y,ACTOR_BODY),false);assert.equal(hitsFurniture(e,p.x,p.z,y-.8,ACTOR_BODY),true);assert.equal(hitsFurniture(e,p.x,p.z,y-3,ACTOR_BODY),false);}for(const[aa,bb]of[[at(.1),at(.9)],[at(.9),at(.1)]])assert.equal(segmentHitsFurniture(e,{...aa,y:height(aa.x,aa.z)},{...bb,y:height(bb.x,bb.z)},height,ACTOR_BODY),false,id+' sloping cap sweep');}}finally{e.walkSurfaceIndex.dispose();g.dispose();m.material.dispose();}}});
test('finished surface holes produce closed inner walls and stay open to rays and bodies',()=>{const e={originX:0,originZ:0},top=new T.PlaneGeometry(10,10);top.rotateX(-Math.PI/2);const opening=createSurfaceOpenings([{id:'hole',polygon:[[-1,-1],[1,-1],[1,1],[-1,1]],layers:['ground']}]),g=closeRoadDeckGeometry(cutGroundGeometry(top,e,opening),e),m=new T.Mesh(g,new T.MeshBasicMaterial());m.updateMatrixWorld(true);try{closed(g);assert.equal(new T.Raycaster(new T.Vector3(0,2,0),new T.Vector3(0,-1,0)).intersectObject(m).length,0);assert.ok(new T.Raycaster(new T.Vector3(2,2,0),new T.Vector3(0,-1,0)).intersectObject(m).length>0);assert.throws(()=>closeRoadDeckGeometry(new T.BufferGeometry(),e,-1),/Invalid road deck/);}finally{g.dispose();m.material.dispose();}});
test('at-grade paths and vehicle carriageways keep their own section policy',()=>{for(const r of[{bridge:true,kind:'footway',groundConforming:true},{bridge:false,kind:'footway'},{bridge:true,kind:'primary'}])assert.equal(roadBridgeSection(r,{role:'walkway'}),null);});

test('a source vehicle bridge has a visible underside and a solid span with usable clearance',()=>{
 const raw=JSON.parse(fs.readFileSync('data/chunks/-3_0.json')).roads.find(r=>r.id==='389262293');
 const e={originX:-3072,originZ:0,group:new T.Group()},r=make(raw,e),band=r.crossSection.bands.find(b=>b.role==='carriageway'),section=roadBridgeSection(r,band);
 assert.ok(section&&section.depth>0);
 const g=closeRoadDeckGeometry(roadBandGeometry(r,band,e),e,section.depth),m=new T.Mesh(g,new T.MeshBasicMaterial());closed(g);e.group.position.set(e.originX,0,e.originZ);
 walkSurface(m,{id:'carriageway',footprintOnly:true});walkSolid(m,{id:'carriageway',mode:'profiled-solid',kind:'native-bridge-deck',walkableCap:true,footContactSkin:.025});e.group.add(m);e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture=e.walkSurfaceIndex.obstacles;
 try{const a=r.points[8],b=r.points[9],x=(a.x+b.x)/2,z=(a.z+b.z)/2,y=roadSectionSurfaceAt(r,x,z,0).y;
  const above=new T.Raycaster(new T.Vector3(x,y+3,z),new T.Vector3(0,-1,0)).intersectObject(m)[0],below=new T.Raycaster(new T.Vector3(x,y-3,z),new T.Vector3(0,1,0)).intersectObject(m)[0];
  assert.ok(above&&below);assert.ok(Math.abs(below.point.y-(y-.03-section.depth))<1e-5);
  assert.equal(hitsFurniture(e,x,z,y,ACTOR_BODY),false);assert.equal(hitsFurniture(e,x,z,y-.8,ACTOR_BODY),true);assert.equal(hitsFurniture(e,x,z,y-3,ACTOR_BODY),false);
 }finally{e.walkSurfaceIndex.dispose();g.dispose();m.material.dispose();}
});

test('real curved carriageway caps build physical indexes even where ribbon triangles reverse',()=>{
 for(const[tile,id]of[['-2_0','307003476'],['-4_0','121994392'],['-3_1','1517646615'],['-3_-4','30611648']]){
  const raw=JSON.parse(fs.readFileSync('data/chunks/'+tile+'.json')).roads.find(r=>r.id===id),[ix,iz]=tile.split('_').map(Number),e={originX:ix*1024,originZ:iz*1024,group:new T.Group()};
  assert.ok(raw,id);e.group.position.set(e.originX,0,e.originZ);const r=make(raw,e),band=r.crossSection.bands.find(b=>b.role==='carriageway'),g=closeRoadDeckGeometry(roadBandGeometry(r,band,e),e),m=new T.Mesh(g,new T.MeshBasicMaterial());
  const top=roadBandGeometry(r,band,e),positions=top.attributes.position,idx=top.index;
  for(let k=0;k<idx.count;k+=3){
    const [a,b,c]=[0,1,2].map(j=>new T.Vector3().fromBufferAttribute(positions,idx.getX(k+j)));
    const normal=b.clone().sub(a).cross(c.clone().sub(a));
    assert.ok(normal.y>=0,id+' folded top triangle '+k);
    if(normal.y<1e-5)continue;
    const centre=a.add(b).add(c).divideScalar(3);
    const support=roadSectionSurfaceAt(r,centre.x+e.originX,centre.z+e.originZ,0);
    assert.ok(support && Math.abs(support.y-centre.y-.03)<1e-4,id+' support mismatch');
  }
  top.dispose();
  walkSurface(m,{id});walkSolid(m,{id,mode:'profiled-solid',walkableCap:true});e.group.add(m);
  let index;try{index=createWalkSurfaceIndex(e.group);assert.ok(index.obstacles.length>0,id);}finally{index?.dispose();g.dispose();m.material.dispose();}
 }
});

test('captured native bridge crease clears both directions while the slab below the feet stays solid',()=>{const raw=JSON.parse(fs.readFileSync('data/chunks/-12_1.json')).roads.find(r=>r.id==='785866822'),e={originX:-12288,originZ:1024,group:new T.Group()},r=make(raw,e),g=closeRoadDeckGeometry(roadBandGeometry(r,r.crossSection.bands[0],e),e),m=new T.Mesh(g,new T.MeshBasicMaterial());e.group.position.set(e.originX,0,e.originZ);walkSurface(m,{id:'crease',footprintOnly:true});walkSolid(m,{id:'crease',mode:'profiled-solid',walkableCap:true,footContactSkin:.025});e.group.add(m);e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture=e.walkSurfaceIndex.obstacles;const floor=(x,z)=>roadSectionSurfaceAt(r,x,z,0).y,from={x:-11457.304818830487,z:1915.4396286741558},to={x:-11448.79,z:1918.12};try{assert.ok(e.furniture.some(o=>o.footSlopeContacts?.length));const old={...e,furniture:e.furniture.map(o=>{const{footSlopeContacts,...record}=o;return record;})};assert.equal(segmentHitsFurniture(old,{...from,y:floor(from.x,from.z)},{...to,y:floor(to.x,to.z)},floor,ACTOR_BODY),true,'Recorded old per-triangle allowance reproduces the real blockage');for(const[a,b]of[[from,to],[to,from]]){assert.equal(hitsFurniture(e,a.x,a.z,floor(a.x,a.z),ACTOR_BODY),false);assert.equal(segmentHitsFurniture(e,{...a,y:floor(a.x,a.z)},{...b,y:floor(b.x,b.z)},floor,ACTOR_BODY),false);}assert.equal(hitsFurniture(e,from.x,from.z,floor(from.x,from.z)-.8,ACTOR_BODY),true);}finally{e.walkSurfaceIndex.dispose();g.dispose();m.material.dispose();}});
