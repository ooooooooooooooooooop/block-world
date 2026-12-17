import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {createPassageLayout} from '../src/space-boundaries.mjs';
import {createPassageNetwork,passageCorridor,passageArchLayout,passageFloorCutouts} from '../src/passage-network.mjs';
import {createSolidClearance} from '../src/space-clearances.mjs';
import {regionContains} from '../src/surface-openings.mjs';
import {decorateWuyiEntrances} from '../src/wuyi-entrances.mjs';
import {createWalkSurfaceIndex,walkSurfaceAt,walkFootprintFits} from '../src/walk-spaces.mjs';
import {hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';
import {COURT_TRANSIT,createCourtTransit} from '../src/wuyi-transit.mjs';
import {COURT_PORTALS,COURT_PORTAL_PROFILE} from '../src/wuyi-place.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {undergroundBoundary,undergroundOffset} from '../src/wuyi-underground.mjs';
const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);
const area=p=>Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-b[0]*a[1];},0))/2;
const transform=(p,angle,shift)=>[shift+Math.cos(angle)*p[0]-Math.sin(angle)*p[1],-shift+Math.sin(angle)*p[0]+Math.cos(angle)*p[1]];
const assembled=(options={},rise=0)=>{const e={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]},g=new T.Group(),m=new T.MeshBasicMaterial();g.position.x=e.originX;decorateWuyiEntrances(g,e,(entry,x,z)=>62.5+(z-124)*.0035+(x+2864)*.0013+rise,new Proxy({},{get:()=>m}),null,options);e.walkSurfaceIndex=createWalkSurfaceIndex(g);e.furniture.push(...e.walkSurfaceIndex.obstacles);return{e,g,dispose(){e.walkSurfaceIndex.dispose();g.traverse(o=>o.geometry?.dispose());m.dispose();}};};

test('partial wall ports retain jambs and the lower neighbour header in rotated, translated rooms',()=>{
 for(const angle of[0,.73,Math.PI/2])for(const shift of[0,14000])for(const floorY of[0,56.2]){
  const move=p=>transform(p,angle,shift),p=createPassageLayout({id:'a',polygon:[[0,0],[10,0],[10,6],[0,6]].map(move),floorY,clearHeight:3.2,openings:[{id:'door',a:move([10,2]),b:move([10,4]),height:2.4}]});
  const e={furniture:p.walls.map(w=>w.collision)},s=(x,z,y)=>{const q=move([x,z]);return{x:q[0],z:q[1],y};};
  assert.equal(segmentHitsFurniture(e,s(9,3,floorY),s(11,3,floorY)),false);assert.equal(segmentHitsFurniture(e,s(9,1,floorY),s(11,1,floorY)),true);assert.equal(segmentHitsFurniture(e,s(9,3,floorY+1),s(11,3,floorY+1)),true);
  const header=p.walls.find(w=>Math.abs(w.collision.minY-floorY-2.4)<1e-5);assert.ok(header);near(header.collision.maxY,floorY+3.2);
 }
 assert.throws(()=>createPassageLayout({id:'bad',polygon:[[0,0],[4,0],[4,4],[0,4]],floorY:0,clearHeight:3,openings:[{id:'detached',a:[2,2],b:[3,2]}]}),/boundary/);
});

test('room links share one datum and propagate the lower head while rejecting unmatched or unbound ports',()=>{
 const input={id:'joined',floorY:56.2,rooms:[{id:'a',polygon:[[0,0],[4,0],[4,6],[0,6]],clearHeight:3.2},{id:'b',polygon:[[4,1],[8,1],[8,5],[4,5]],clearHeight:2.8}],ports:[{id:'a:b',room:'a',a:[4,2],b:[4,4]},{id:'b:a',room:'b',a:[4,4],b:[4,2]}],links:[['a:b','b:a']]};
 const n=createPassageNetwork(input);assert.ok(n.rooms.every(r=>r.floorY===56.2));assert.ok(n.ports.every(p=>p.clearHeight===2.8));assert.ok(n.rooms[0].walls.some(w=>Math.abs(w.collision.minY-59)<1e-6));
 const changed=createPassageNetwork({...input,floorY:100,rooms:input.rooms.map(r=>({...r,clearHeight:r.clearHeight+.5}))});assert.ok(changed.ports.every(p=>p.clearHeight===3.3));
 assert.throws(()=>createPassageNetwork({...input,ports:[input.ports[0],{...input.ports[1],a:[4,4.1]}]}),/coincide/);
 assert.throws(()=>createPassageNetwork({...input,links:[]}),/Unbound/);
 assert.throws(()=>createPassageNetwork({...input,ports:[...input.ports,{id:'missing',room:'absent',external:true}]}),/room/);
});

test('a declared room removes only its finite prism from rotated stair bases, retaining the exact structural cap',()=>{
 for(const angle of[0,.7])for(const shift of[0,14000]){
  const move=p=>transform(p,angle,shift),polygon=[[0,0],[10,0],[10,6],[0,6]].map(move),clearance={id:'lower-room',polygon:[[2,-1],[8,-1],[8,7],[2,7]].map(move),minY:0,maxY:3};
  const c=createSolidClearance([clearance],{minimumCap:.2}),r=c.slices({polygon,minY:-1,maxY:5});assert.equal(r.changed,true);
  near(r.parts.filter(p=>p.minY>=0&&p.maxY<=3).reduce((s,p)=>s+area(p.polygon)*(p.maxY-p.minY),0),72,1e-5);
  near(r.parts.reduce((s,p)=>s+area(p.polygon)*(p.maxY-p.minY),0),252,1e-4);near(r.parts.filter(p=>p.cap).reduce((s,p)=>s+area(p.polygon),0),60,1e-5);
  assert.ok(r.parts.some(p=>p.minY===-1&&p.maxY===0));assert.ok(r.parts.some(p=>p.minY===3&&p.maxY===4.8));
  assert.equal(c.slices({polygon:polygon.map(([x,z])=>[x+100,z]),minY:0,maxY:5}).changed,false);
  assert.throws(()=>createSolidClearance([{...clearance,maxY:4.9}],{minimumCap:.2}).slices({polygon,minY:0,maxY:5}),/structural slab/);
 }
});

test('constant-width corridor turns and public-room seams survive rotation without closing an interior join',()=>{
 for(const angle of[0,.8]){
  const move=p=>transform(p,angle,700),polygon=passageCorridor([[0,0],[10,0],[10,10]].map(move),4);
  for(const q of[[1,0],[9,0],[10,1],[10,9]]){const p=move(q);assert.equal(regionContains({polygon},...p),true);}near(area(polygon),80,1e-5);
 }
 const p=createPassageNetwork({id:'court-join',floorY:0,rooms:[{id:'connector',polygon:[[0,0],[10,0],[10,4],[0,4]],clearHeight:3,openTo:['court']}],ports:[],links:[],peers:[{id:'court',polygon:[[7,-3],[14,-3],[14,7],[7,7]]}]});
 assert.equal(segmentHitsFurniture({furniture:p.rooms[0].walls.map(w=>w.collision)},{x:9,z:2,y:0},{x:11,z:2,y:0}),false);
 assert.throws(()=>passageCorridor([[0,0],[1,0],[0,0]],4),/separate room/);
});

test('shared floor ownership follows declared room/peer boundaries, preserves holes and other levels after transforms',()=>{
 for(const angle of[0,.8])for(const shift of[0,14000]){
  const move=p=>transform(p,angle,shift),polygon=[[0,0],[8,0],[8,8],[0,8]].map(move),rooms=[{id:'hall',polygon:[[1,1],[3,1],[3,3],[1,3]].map(move),clearHeight:3},{id:'foyer',polygon:[[5,1],[7,1],[7,3],[5,3]].map(move),clearHeight:3,openTo:['court']}];
  const n=createPassageNetwork({id:'mixed',floorY:56.2,rooms,ports:[],links:[],peers:[{id:'court',polygon}]});
  const court=passageFloorCutouts(n,'court'),hall=passageFloorCutouts(n,'hall'),foyer=passageFloorCutouts(n,'foyer'),h=move([2,2]),f=move([6,2]);
  assert.equal(court.at(...h,'floor',56.23)?.id,'hall');assert.equal(court.at(...f,'floor',56.23),null);assert.equal(court.at(...h,'floor',59.2),null,'Upper floor remains intact');assert.equal(hall.at(...h,'floor',56.2),null);assert.equal(foyer.at(...f,'floor',56.2)?.id,'court');
 }
 const n=createPassageNetwork({id:'holed',floorY:0,rooms:[{id:'room',polygon:[[0,0],[8,0],[8,8],[0,8]],holes:[[[3,3],[5,3],[5,5],[3,5]]],clearHeight:3}],ports:[],links:[],peers:[{id:'court',polygon:[[-1,-1],[9,-1],[9,9],[-1,9]]}]});
 assert.equal(passageFloorCutouts(n,'court').at(4,4,'floor',0),null);assert.throws(()=>passageFloorCutouts(n,'missing'),/receiver/);assert.throws(()=>passageFloorCutouts(n,'court',{floorTolerance:-1}),/tolerance/);
});

test('6D station and commercial floor identities are independent of incoming centimetre-height reference',()=>{
 const f=assembled();try{
  const y=f.e.undergroundEvidence.transit.floorY,d=COURT_PORTALS.find(p=>p.id==='6D');
  for(const z of[d.z+.4,d.z+3])for(const reference of[y-.04,y,y+.04]){
   const s=walkSurfaceAt([f.e],-2819.202,z,reference);assert.equal(s.objectId,'site:wuyi-square-station');assert.equal(s.levelRef.sourceLevel,'B1');
   assert.ok(!f.e.walkSurfaceIndex.candidates(-2819.202,z).some(c=>c.id==='wuyi-court-lower'),'No overlapping court support survives under the station');assert.ok(walkFootprintFits([f.e],-2819.202,z,s.y,ACTOR_BODY.radius+ACTOR_BODY.gap/2));
  }
  for(const reference of[y-.04,y,y+.04])assert.equal(walkSurfaceAt([f.e],-2819.202,105.4,reference).levelRef.sourceLevel,'G2');
 }finally{f.dispose();}
});

test('actual 6C hall 6D loop has full body support and clearance in both directions, leaving upper treads and surface intact',()=>{
 const e={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]},g=new T.Group(),m=new T.MeshBasicMaterial();g.position.x=e.originX;
 decorateWuyiEntrances(g,e,(entry,x,z)=>62.5+(z-124)*.0035+(x+2864)*.0013,new Proxy({},{get:()=>m}),null);e.walkSurfaceIndex=createWalkSurfaceIndex(g);e.furniture.push(...e.walkSurfaceIndex.obstacles);
 const paths=e.pedestrianPaths.filter(p=>COURT_TRANSIT.paths.some(q=>q.id===p.id));assert.equal(paths.length,2);
 for(const path of paths)for(let i=1;i<path.points.length;i++){
  const a=path.points[i-1],b=path.points[i];for(let s=0;s<=1;s+=.1){const p={x:a.x+(b.x-a.x)*s,z:a.z+(b.z-a.z)*s,y:a.y};const support=walkSurfaceAt([e],p.x,p.z,p.y);assert.ok(support,`${path.id} support ${JSON.stringify(p)}`);assert.ok(walkFootprintFits([e],p.x,p.z,support.y,ACTOR_BODY.radius+ACTOR_BODY.gap/2),`${path.id} body support`);assert.equal(hitsFurniture(e,p.x,p.z,support.y,ACTOR_BODY),false,`${path.id} body ${JSON.stringify(p)}`);assert.equal(undergroundBoundary(p.x,p.z,-6.4),false);assert.equal(undergroundOffset(p.x,p.z,-6.4),-6.4);}
  assert.equal(segmentHitsFurniture(e,a,b,null,ACTOR_BODY),false,`${path.id} forward sweep`);assert.equal(segmentHitsFurniture(e,b,a,null,ACTOR_BODY),false,`${path.id} reverse sweep`);
 }
 const d=COURT_PORTALS.find(p=>p.id==='6D'),lower=e.undergroundEvidence.transit.floorY,upper=walkSurfaceAt([e],d.x+.9,d.z,62);assert.ok(upper&&upper.y>lower+3);assert.ok(g.getObjectByName('wuyi-portal-6D:ceiling'));assert.equal(e.undergroundEvidence.unplacedStationPortals.length,0);
 e.walkSurfaceIndex.dispose();g.traverse(o=>o.geometry?.dispose());m.dispose();
});

test('changed wall thickness survives rotated public-floor clipping and retains an explicit room override',()=>{
 for(const angle of[0,.71]){
  const move=p=>transform(p,angle,13000),n=createPassageNetwork({id:'thick-join',floorY:3,thickness:.4,rooms:[{id:'a',polygon:[[0,0],[10,0],[10,4],[0,4]].map(move),clearHeight:3,openTo:['court']},{id:'b',polygon:[[20,0],[24,0],[24,4],[20,4]].map(move),clearHeight:3,thickness:.18}],ports:[],links:[],peers:[{id:'court',polygon:[[7,-3],[14,-3],[14,7],[7,7]].map(move)}]});
  assert.ok(n.rooms[0].walls.length>0);for(const w of n.rooms[0].walls)near(w.collision.halfAcross*2,.4);for(const w of n.rooms[1].walls)near(w.collision.halfAcross*2,.18);
 }
});

test('one evaluated portal input reaches real room floors, compiled ports, frame solids and main-arch paths for both source instances',()=>{
 const originals=JSON.stringify(COURT_PORTALS),portals=COURT_PORTALS.map(p=>({...p,width:3.8,clearHeight:p.clearHeight-.1})),transitPlan={...createCourtTransit(portals,{stationWidth:3.8}),thickness:.4},f=assembled({portals,transitPlan});
 try{
  for(const p of portals){const room=f.e.undergroundEvidence.passages.find(r=>r.portalId===p.id),frame=f.e.undergroundEvidence.portalFrames.find(r=>r.id===p.id);near(room.clearHeight,p.clearHeight);near(frame.clearHeight,p.clearHeight);near(frame.width,3.8);near(frame.arches[0].centre,p.archMainSide*.9*3.8/4.4);near(f.g.getObjectByName(room.id+':ceiling').position.y,room.floorY+p.clearHeight);
   for(const id of room.wallIds){const wall=f.e.furniture.find(w=>w.id===id),mesh=f.g.getObjectByName(id);near(wall.halfAcross*2,.4);assert.ok(mesh);near(mesh.geometry.parameters.depth,.4);near(mesh.geometry.parameters.height,wall.maxY-wall.minY);}
   const heads=f.e.furniture.filter(w=>w.id?.startsWith(room.id+':arch:')&&w.kind==='portal-arch-head');assert.ok(heads.length);assert.ok(heads.every(w=>Math.abs(w.maxY-room.floorY-p.clearHeight)<1e-6));
  }
  const c=portals.find(p=>p.id==='6C'),d=portals.find(p=>p.id==='6D'),path=f.e.pedestrianPaths.find(p=>p.id==='wuyi-station-ne-public');near(path.points[1].z-c.z,f.e.undergroundEvidence.portalFrames.find(p=>p.id==='6C').arches[0].centre);near(path.points.at(-1).x-d.x,f.e.undergroundEvidence.portalFrames.find(p=>p.id==='6D').arches[0].centre);
  assert.equal(JSON.stringify(COURT_PORTALS),originals);assert.deepEqual(portals.map(p=>[p.id,p.x,p.z,p.source]),COURT_PORTALS.map(p=>[p.id,p.x,p.z,p.source]));
 }finally{f.dispose();}
});

test('linked lower head and shared datum changes propagate to actual frames and collisions while a narrower room changes body access',()=>{
 const a=assembled(),b=assembled({transitPlan:createCourtTransit(COURT_PORTALS,{stationClearHeight:2.7})},8.3),portals=COURT_PORTALS.map(p=>({...p,width:3.8})),c=assembled({portals,transitPlan:createCourtTransit(portals,{stationWidth:3.8})});
 try{
  for(const old of a.e.undergroundEvidence.portalFrames){const frame=b.e.undergroundEvidence.portalFrames.find(p=>p.id===old.id);near(frame.floorY-old.floorY,8.3);near(frame.clearHeight,2.7);const room=b.e.undergroundEvidence.passages.find(p=>p.portalId===old.id);near(room.floorY-frame.floorY,0);assert.ok(b.e.furniture.filter(p=>p.id?.startsWith(room.id+':arch:')).every(p=>p.maxY<=frame.floorY+2.7+1e-6));}
  const d=COURT_PORTALS.find(p=>p.id==='6D'),y=a.e.undergroundEvidence.transit.floorY;assert.equal(hitsFurniture(a.e,d.x+1.5,d.z+1.3,y,ACTOR_BODY),false);assert.equal(hitsFurniture(c.e,d.x+1.5,d.z+1.3,y,ACTOR_BODY),true);
 }finally{a.dispose();b.dispose();c.dispose();}
});

test('unsupported paired-arch profiles reject invalid dimensions and overflow instead of changing the actor',()=>{
 const options={width:4.4,clearHeight:3,mainSide:1,profile:COURT_PORTAL_PROFILE};assert.throws(()=>passageArchLayout({...options,width:0}),/profile/);assert.throws(()=>passageArchLayout({...options,clearHeight:.8}),/fit/);assert.throws(()=>passageArchLayout({...options,profile:{...COURT_PORTAL_PROFILE,mainCentre:3}}),/exceeds/);
});
