import test from'node:test';import assert from'node:assert/strict';import * as THREE from'three';
import{walkSurface,walkSolid,createWalkSurfaceIndex,walkStepContact}from'../src/walk-spaces.mjs';import{clearStepSweep,segmentHitsFurniture}from'../src/world.mjs';import{ACTOR_BODY}from'../src/actor-motion.mjs';
function fixture({top=.3,privateCap=false,ground=true,extra=null,split=false,slopeGround=0,slopeCap=0}={}){
 const floor=new THREE.Group(),capRoot=split?new THREE.Group():floor;
 if(ground){const m=new THREE.Mesh(new THREE.PlaneGeometry(20,20).rotateX(-Math.PI/2));const a=m.geometry.attributes.position;for(let i=0;i<a.count;i++)a.setY(i,slopeGround*(a.getX(i)+.7));walkSurface(m,{id:'ground',footprintOnly:true});floor.add(m);}
 const cap=new THREE.Mesh(new THREE.BoxGeometry(4,.4,4).toNonIndexed());const a=cap.geometry.attributes.position;for(let i=0;i<a.count;i++)a.setY(i,a.getY(i)+slopeCap*(a.getX(i)+2));cap.position.set(2,top-.2,0);walkSurface(cap,{id:'cap',public:!privateCap});walkSolid(cap,{id:'deck',mode:'profiled-solid',walkableCap:true});capRoot.add(cap);
 if(extra){const m=new THREE.Mesh(new THREE.BoxGeometry(...extra.size));m.position.set(...extra.position);walkSolid(m,{id:'obstacle'});floor.add(m);}
 const roots=split?[floor,capRoot]:[floor],entries=roots.map(root=>{const index=createWalkSurfaceIndex(root);return{walkSurfaceIndex:index,furniture:index.obstacles,buildings:[]};});
 const from={x:-.7,y:0,z:0},to={x:-.45,z:0},resolve=(a=from,b=to,baseY=0)=>walkStepContact(entries,a,b,{radius:ACTOR_BODY.radius+ACTOR_BODY.gap/2,baseY,clearSweep:(landing,caps)=>clearStepSweep(entries,a,landing,caps,ACTOR_BODY,baseY)});
 return{entries,from,to,resolve};
}
test('a real solid cap is climbable before the centre enters it; step height persists at the next edge contact',()=>{const f=fixture();assert.ok(f.entries.some(e=>segmentHitsFurniture(e,f.from,{...f.to,y:0},()=>0,ACTOR_BODY)));const s=f.resolve();assert.ok(s);assert.ok(Math.abs(s.y-.3)<1e-6);assert.ok(f.resolve({...f.to,y:s.y},{x:-.3,z:0}));});
test('separate model owners share the same finished support union',()=>{assert.ok(fixture({split:true}).resolve());});
test('full-body head clearance remains required while stepping',()=>{const f=fixture({extra:{size:[4,.15,4],position:[0,2.075,0]}});assert.equal(f.resolve(),null);});
test('a low non-walkable guard is not skipped beneath the raised feet',()=>{const f=fixture({extra:{size:[.1,.15,4],position:[-.05,.075,0]}});assert.equal(f.resolve(),null);});
test('a high cap, private cap, and cap without a complete floor cannot become a step',()=>{for(const options of[{top:1},{privateCap:true},{ground:false}])assert.equal(fixture(options).resolve(),null);});
test('a nearby cap outside the body footprint does not cause an early height change',()=>{const f=fixture();assert.equal(f.resolve(f.from,{x:-1,z:0}),null);});

test('a step on a sloping approach keeps the complete low/high support union',()=>{const f=fixture({top:.7,slopeGround:.3});assert.ok(f.resolve(f.from,f.to,.075));});
test('a steep cap is checked at its actual nearest edge, not an extrapolated low plane',()=>{assert.equal(fixture({top:1,slopeCap:1}).resolve(),null);});
test('a non-walkable guard stays solid while a raised edge contact persists',()=>{const f=fixture({extra:{size:[.1,.15,4],position:[-.05,.075,0]}});assert.equal(f.resolve({x:-.6,y:.3,z:0},f.to,0),null);});

test('a paused leading-foot contact can reconstruct the same standing height without movement',()=>{const f=fixture(),point={x:-.45,y:0,z:0};const contact=f.resolve(point,{x:point.x,z:point.z},0);assert.ok(contact&&Math.abs(contact.y-.3)<1e-6);});
