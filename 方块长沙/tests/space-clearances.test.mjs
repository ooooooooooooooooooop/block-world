import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {createSurfaceOpenings} from '../src/surface-openings.mjs';
import {createWalkClearances,createLandingJoint,bodyBoundaryClearance} from '../src/space-clearances.mjs';
import {boundarySegment,footprintClearance} from '../src/space-boundaries.mjs';
import {walkSurface,createWalkSurfaceIndex,walkSurfaceAt} from '../src/walk-spaces.mjs';
import {decorateWuyiEntrances} from '../src/wuyi-entrances.mjs';
import {GROUND_FLIGHTS,flightOffset} from '../src/wuyi-underground.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
const near=(a,b,eps=1e-6)=>assert.ok(Math.abs(a-b)<eps,`${a} != ${b}`),square=[[0,0],[10,0],[10,10],[0,10]],indices=[0,2,1,0,3,2];
const area=r=>{let s=0;for(let i=0;i<r.indices.length;i+=3){const[a,b,c]=r.indices.slice(i,i+3).map(n=>r.positions.slice(n*3,n*3+3));s+=Math.abs((b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]))/2;}return s;};

test('closed-end standing ports reserve the actual padded wall cap at rotated world coordinates',()=>{
 for(const angle of[0,Math.PI/2,.73])for(const origin of[{x:0,z:0},{x:-2963,z:155}]){
  const dx=Math.cos(angle),dz=Math.sin(angle),thickness=.24,wall=boundarySegment({x:origin.x-dx*thickness/2,z:origin.z-dz*thickness/2,minY:0,maxY:4},{x:origin.x+dx*thickness/2,z:origin.z+dz*thickness/2,minY:0,maxY:4},6.4),inset=bodyBoundaryClearance({body:ACTOR_BODY,boundaryThickness:thickness}),p={x:origin.x-dx*inset,z:origin.z-dz*inset};
  assert.ok(footprintClearance(wall,p.x,p.z)>=ACTOR_BODY.radius+ACTOR_BODY.gap/2,'the port clears the real cap, including anti-seam padding');
 }
});
test('bounded semantic clearance cuts only intersecting height/layer and preserves an inclined floor plane',()=>{
 const o=createSurfaceOpenings([{id:'air',polygon:square,layers:['gallery'],minY:2,maxY:4}]);
 for(const y of[0,6])near(area(o.cut(square.flatMap(([x,z])=>[x,y,z]),indices,{layer:'gallery'})),100);
 const sloped=square.flatMap(([x,z])=>[x,x,z]),cut=o.cut(sloped,indices,{layer:'gallery'});near(area(cut),80);for(let i=0;i<cut.positions.length;i+=3)near(cut.positions[i],cut.positions[i+1]);near(area(o.cut(sloped,indices,{layer:'other'})),100);
 assert.equal(o.at(5,5,'gallery',0),null);assert.equal(o.at(5,5,'gallery',3).id,'air');assert.throws(()=>createSurfaceOpenings([{id:'bad',polygon:square,layers:['x'],minY:4,maxY:3}]),/height/);
});
test('rails and surface geometry share the same clipped height intervals in either direction and across holes',()=>{
 const o=createSurfaceOpenings([{id:'slot',polygon:square,layers:['deck'],minY:2,maxY:4}]);
 assert.deepEqual(o.cutLine([1,0,5],[9,8,5],'deck'),[[[1,0,5],[3,2,5]],[[5,4,5],[9,8,5]]]);assert.deepEqual(o.cutLine([9,8,5],[1,0,5],'deck'),[[[9,8,5],[5,4,5]],[[3,2,5],[1,0,5]]]);
 const island=createSurfaceOpenings([{id:'island',polygon:square,holes:[[[4,4],[6,4],[6,6],[4,6]]],layers:['deck'],minY:2,maxY:4}]);
 assert.deepEqual(island.cutLine([-1,3,5],[11,3,5],'deck'),[[[-1,3,5],[0,3,5]],[[4,3,5],[6,3,5]],[[10,3,5],[11,3,5]]]);assert.deepEqual(o.cutLine([1,0,5],[9,0,5],'deck'),[[[1,0,5],[9,0,5]]]);
});
test('actual transformed tread geometry supplies bounded headroom in the authoring frame',()=>{
 const root=new T.Group(),assembly=new T.Group();root.position.set(1024,0,-2048);assembly.position.set(4,.7,6);assembly.rotation.y=.61;root.add(assembly);const mat=new T.MeshBasicMaterial(),mesh=walkSurface(new T.Mesh(new T.BoxGeometry(2,.2,3),mat),{id:'actual-tread',source:'fixture'});mesh.position.y=5;assembly.add(mesh);
 const o=createWalkClearances([mesh],{root,originX:1024,originZ:-2048,spaceId:'stair',clearHeight:2}),p=new T.Vector3(0,.1,0);root.updateWorldMatrix(true,true);p.applyMatrix4(mesh.matrixWorld);const e=o.evidence()[0];near(e.minY,p.y+.03);near(e.maxY,p.y+2);assert.equal(o.at(p.x,p.z,'stair',p.y+1).surfaceId,'actual-tread');assert.equal(o.at(p.x,p.z,'stair',p.y-.1),null);mesh.rotation.x=.1;assert.throws(()=>createWalkClearances([mesh],{root,spaceId:'bad',clearHeight:2}),/horizontal/);mesh.geometry.dispose();mat.dispose();
});
test('landing ports and guard sides follow target orientation and noncentral landing dimensions',()=>{
 for(const angle of[0,Math.PI/2,Math.PI,-.67])for(const side of[-1,1]){const dx=Math.cos(angle),dz=Math.sin(angle),f={x:1200,z:-2300,dx,dz,width:6,length:20,landingLength:2,landingAt:.25},target={x:f.x+dx*5-dz*side*8,z:f.z+dz*5+dx*side*8},j=createLandingJoint(f,target);near(j.start,4);near(j.end,6);assert.equal(j.side,side);const port=j.port(.6),inside=j.port(-.6);near(Math.hypot(port.x-inside.x,port.z-inside.z),1.2);near((port.x-f.x)*dx+(port.z-f.z)*dz,5);}
});
test('both real entrance flights retain visible body-height clearance below the clipped gallery slab',()=>{
 const mat=new T.MeshBasicMaterial(),e={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]},g=new T.Group(),base=(x,z)=>62.5+(z-124)*.0035+(x+2864)*.0013;g.position.x=e.originX;decorateWuyiEntrances(g,e,(e,x,z)=>base(x,z),new Proxy({},{get:()=>mat}),null);e.walkSurfaceIndex=createWalkSurfaceIndex(g);g.updateWorldMatrix(true,true);const ray=new T.Raycaster(),up=new T.Vector3(0,1,0);let samples=0;
 // Existing nosing and escalator tread details rise less than 20cm above the
 // support. Test the overhead body band, keeping those foot-level steps separate.
 for(const f of GROUND_FLIGHTS)for(let at=.2;at<f.length-.2;at+=.18){const lateral=(f.dz<0?1:-1)*f.width*.43,x=f.x-f.dz*lateral+f.dx*at,z=f.z+f.dx*lateral+f.dz*at,ref=base(f.x+f.dx*at,f.z+f.dz*at)+flightOffset(f,at)+.1,s=walkSurfaceAt([e],x,z,ref);assert.ok(s);ray.set(new T.Vector3(x,s.y+.2,z),up);ray.far=ACTOR_BODY.height-.2;assert.equal(ray.intersectObject(g,true).length,0,`${f.id} headspace at ${at}`);samples++;}
 assert.ok(samples>150);const joints=new Map(e.undergroundEvidence.landingJoints.map(j=>[j.flightId,j]));assert.equal(joints.get('south-grand-stair').side,1);assert.equal(joints.get('north-commercial-stair').side,-1);
 // A walkable side port also needs the internal divider and escalator glass
 // to end at the same landing, throughout the rendered body's crossing band.
 for(const f of GROUND_FLIGHTS){const j=joints.get(f.id),x=f.x,z=j.inner.z,y=base(x,z)-f.depth/2+.1;for(const height of[.4,.75,1.02]){const a=new T.Vector3(x,y+height,z),b=new T.Vector3(j.outer.x,y+height,j.outer.z),d=b.clone().sub(a);ray.set(a,d.clone().normalize());ray.far=d.length();assert.equal(ray.intersectObject(g,true).length,0,`${f.id} internal guard across landing at ${height}`);}}
 e.walkSurfaceIndex.dispose();g.traverse(o=>o.geometry?.dispose());mat.dispose();
});

test('landing body ports derive safe approach and side distances in any orientation from the same real guard dimensions',()=>{
 for(const angle of[0,.71,Math.PI/2,Math.PI])for(const side of[-1,1]){
  const dx=Math.cos(angle),dz=Math.sin(angle),f={x:1024,z:-2048,dx,dz,width:12,length:20,landingLength:2,landingAt:.5},target={x:f.x+dx*10-dz*side*8,z:f.z+dz*10+dx*side*8},j=createLandingJoint(f,target),p=j.bodyPorts({body:ACTOR_BODY,boundaryThickness:.32}),offset=q=>(q.x-f.x)*-dz+(q.z-f.z)*dx,along=q=>(q.x-f.x)*dx+(q.z-f.z)*dz;
  const nominal=.16+ACTOR_BODY.radius+ACTOR_BODY.gap/2;assert.ok(p.clearance>nominal&&p.clearance<nominal+.0001,'only cap padding and numerical contact margin are added');near(Math.abs(offset(p.outer))-f.width/2,p.clearance);near(along(p.approach),f.length+p.clearance);near(offset(p.inner),side*(f.width/2-p.clearance));
  const changed=j.bodyPorts({body:ACTOR_BODY,boundaryThickness:.52});near(changed.clearance-p.clearance,.1);near(Math.abs(offset(changed.outer))-Math.abs(offset(p.outer)),.1);
 }
});
