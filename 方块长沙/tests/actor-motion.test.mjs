import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {makeBlockPerson} from '../src/character.mjs';
import {MOVE_SPEED,JOG_SPEED,RUN_SPEED,analogMoveSpeed,dampVelocity} from '../src/motion.mjs';
import {sweepActors,pedestrianLane,actorPathBlocked,planActorDetour,sampleActorVelocity,canPassOccupiedKnot,ACTOR_BODY} from '../src/actor-motion.mjs';
const person={id:'citizen',x:3,y:0,z:0};

test('the walking collision cylinder clears the rendered body through a metre-wide passage',()=>{
 const actor=makeBlockPerson({isNpc:true,appearance:{style:2,bag:3,outerwear:2}}), point=new THREE.Vector3();
 for(let step=0;step<24;step++){
  actor.pose({mode:'walk',phase:step*Math.PI/12,speed:RUN_SPEED,run:true,polish:true});
  actor.root.updateMatrixWorld(true);
  actor.root.traverseVisible(mesh=>{
   if(!mesh.isMesh||mesh.name.startsWith('tote-'))return;
   const {position}=mesh.geometry.attributes;
   for(let i=0;i<position.count;i++){
    point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
    assert.ok(Math.hypot(point.x,point.z)<=ACTOR_BODY.radius,`${mesh.name}: ${point.toArray()}`);
    assert.ok(point.y<=ACTOR_BODY.height,mesh.name);
   }
  });
 }
 const corridor=offset=>Math.abs(offset)+ACTOR_BODY.radius<=.5;
 assert.ok(corridor(0));
 assert.ok(!corridor(.08));
});
test('a predicted crossing uses the same occupancy for passing an intermediate knot and steering',()=>{
 const from={x:0,y:0,z:0},knot={x:.7,y:0,z:0},next={x:3,y:0,z:0},actor={id:'crossing',x:.7,y:0,z:1.3,vx:0,vz:-8},options={speed:8,trace:()=>({allowed:true})};
 assert.ok(Math.hypot(actor.x-knot.x,actor.z-knot.z)>ACTOR_BODY.radius*2+ACTOR_BODY.gap);assert.ok(actorPathBlocked(from,knot,[actor],8));assert.equal(canPassOccupiedKnot(from,knot,next,[actor],options),true);
 assert.equal(canPassOccupiedKnot(from,knot,next,[],options),false);assert.equal(canPassOccupiedKnot(from,knot,next,[{...actor,y:5}],options),false);
});
test('occupied knots keep full-body corner barriers, level separation and the final endpoint',()=>{
 const a={x:0,y:0,z:0},k={x:.7,y:0,z:0},n={x:1,y:0,z:1},actors=[{id:'standing',...k}];
 assert.equal(canPassOccupiedKnot(a,k,n,actors,{speed:8,trace:()=>({allowed:false})}),false);assert.equal(canPassOccupiedKnot(a,k,null,actors,{speed:8,trace:()=>({allowed:true})}),false);assert.equal(canPassOccupiedKnot(a,{...k,y:3},n,actors,{speed:8,trace:()=>({allowed:true})}),false);
});
test('a fast movement cannot skip a person between its endpoints, but can pass beside them',()=>{
 const hit=sweepActors({x:0,y:0,z:0},{x:6,y:0,z:0},[person]);
 assert.equal(hit.id,'citizen');assert.ok(hit.t>.3&&hit.t<.34);
 assert.equal(sweepActors({x:0,y:0,z:1.2},{x:6,y:0,z:1.2},[person]),null);
});
test('stacked floors remain independent and stair height is considered along the sweep',()=>{
 assert.equal(sweepActors({x:0,y:6.6,z:0},{x:6,y:6.6,z:0},[person]),null);
 assert.equal(sweepActors({x:0,y:4,z:0},{x:6,y:0,z:0},[person])?.id,'citizen');
 assert.equal(sweepActors({x:0,y:0,z:0},{x:6,y:4,z:0},[{...person,x:1}])?.id,'citizen');
});
test('restored overlapping actors can move apart without deepening the overlap',()=>{
 const actor={...person,x:.4};
 assert.equal(sweepActors({x:0,y:0,z:0},{x:-.5,y:0,z:0},[actor]),null);
 assert.equal(sweepActors({x:0,y:0,z:0},{x:.2,y:0,z:0},[actor])?.id,'citizen');
});
test('predictive steering sidesteps an approaching person, remains bounded, and ignores other floors',()=>{
 const args={position:{x:0,y:0,z:0},velocity:{x:1,z:0},normal:{x:0,z:1},lane:0,preferredLane:0,limit:.6,neighbors:[{...person,x:2,vx:-1}]};
 assert.equal(pedestrianLane(args),.6);
 assert.equal(pedestrianLane({...args,neighbors:[{...person,x:2,y:6.6,vx:-1}]}),0);
 assert.equal(pedestrianLane({...args,position:{x:0,y:0,z:-.3},lane:-.3}),-.6);
});
test('the captured landing geometry admits a separating step without assigning player priority',()=>{
 const neighbor={id:'person',x:-2780.067105775624,y:83.84034,z:481.9225426453209,vx:0,vz:-8};
 const left={x:-2780.8312715705333,y:83.84034,z:481.1991018472841},right={id:'right',x:-2779.5560654903657,y:83.84034,z:481.0052913400848};
 const args={position:left,velocity:{x:.1,z:-1},normal:{x:.995,z:.098},lane:-.6,preferredLane:-.6,limit:.6,neighbors:[neighbor,right]};
 const goal=pedestrianLane(args);
 assert.ok(Math.abs(goal)<=.6,'a movement preference stays within the usable path');
 assert.equal(goal,pedestrianLane({...args,neighbors:[{...neighbor,id:'player'},right]}),'the player receives the same local treatment as another person');
 const to={x:left.x-.1,y:left.y,z:left.z};
 assert.equal(sweepActors(left,to,[neighbor,right]),null,'physical separation does not decide whether an activity should be interrupted');
});

const flatTrace=(a,b)=>({allowed:true,last:{...b,y:a.y}}),origin={x:0,y:0,z:0},goal={x:8,y:0,z:0};
test('stationary people have a complete collision-free local bypass; clear routes need none',()=>{
 const actors=[{id:'standing',x:2.5,y:0,z:0,vx:0,vz:0}],snapshot=structuredClone(actors),plan=planActorDetour(origin,goal,actors,{speed:8,trace:flatTrace});
 assert.ok(plan?.points.length);let a=origin;for(const b of plan.points){assert.equal(sweepActors(a,b,actors),null);a=b;}assert.equal(sweepActors(a,goal,actors),null);assert.deepEqual(actors,snapshot);
 assert.equal(planActorDetour(origin,goal,[],{speed:8,trace:flatTrace}),null);
});
test('a blocked side chooses actual free space; real narrow ground and holes cannot be borrowed',()=>{
 const actors=[{id:'standing',x:2.5,y:0,z:0}],trace=(a,b)=>({allowed:b.z>=-.01,last:{...b,y:0}}),plan=planActorDetour(origin,goal,actors,{speed:8,trace,preferredSide:-1});assert.ok(plan);assert.ok(plan.points.every(p=>p.z>=0));
 const narrow=(a,b)=>({allowed:Math.abs(b.z)<.5,last:{...b,y:0}});assert.equal(planActorDetour(origin,goal,actors,{speed:8,trace:narrow}),null);
 const hole=(a,b)=>({allowed:!(b.x>1&&b.x<5&&Math.abs(b.z)>.2),last:{...b,y:0}});assert.equal(planActorDetour(origin,goal,actors,{speed:8,trace:hole}),null);
});
test('prediction handles oncoming movement while another floor remains independent',()=>{
 const actors=[{id:'incoming',x:4,y:0,z:0,vx:-2,vz:0}];assert.ok(actorPathBlocked(origin,{x:2.8,y:0,z:0},actors,8));assert.equal(sweepActors(origin,{x:2.8,y:0,z:0},actors),null);
 assert.ok(planActorDetour(origin,goal,actors,{speed:8,trace:flatTrace}));assert.equal(planActorDetour(origin,goal,[{...actors[0],y:6.6}],{speed:8,trace:flatTrace}),null);
});
test('a near-contact deadlock can first separate sideways and cannot push an occupied destination',()=>{
 const actors=[{id:'waiting',x:ACTOR_BODY.radius*2+ACTOR_BODY.gap+.002,y:0,z:0}];const plan=planActorDetour(origin,goal,actors,{speed:8,trace:flatTrace});assert.ok(plan);assert.equal(sweepActors(origin,plan.points[0],actors),null);
 assert.equal(planActorDetour(origin,{x:actors[0].x,y:0,z:0},actors,{speed:8,trace:flatTrace}),null);
});
test('body dimensions and scene rotation propagate through the same planner',()=>{
 const actors=[{id:'body',x:3,y:0,z:0}],small=planActorDetour(origin,goal,actors,{speed:8,trace:flatTrace}),large=planActorDetour({...origin,radius:.9},goal,[{...actors[0],radius:.9}],{speed:8,trace:flatTrace});assert.ok(Math.abs(large.points[0].z)>Math.abs(small.points[0].z));
 const t=p=>({...p,x:100-p.z,z:-200+p.x}),rotated=planActorDetour(t(origin),t(goal),actors.map(t),{speed:8,trace:flatTrace});assert.ok(rotated);assert.equal(rotated.points.length,small.points.length);for(let i=0;i<small.points.length;i++)assert.ok(Math.hypot(t(small.points[i]).x-rotated.points[i].x,t(small.points[i]).z-rotated.points[i].z)<1e-7);
});

test('a local corner arrival region cannot consume the planned body clearance',()=>{
 const actors=[{id:'standing',x:1.3,y:0,z:0}],plan=planActorDetour(origin,{x:5,y:0,z:0},actors,{speed:8,trace:flatTrace});assert.ok(plan);
 const tolerance=plan.arrivalTolerance??.12,p=plan.points[0],q=plan.points[1],inside={...p,z:p.z-Math.sign(p.z)*tolerance};
 assert.equal(sweepActors(inside,q,actors),null,'every permitted early turn keeps the body outside the stationary person');
});

test('a narrow corridor admits slower following without requiring a complete overtake',()=>{
 const actors=[{id:'lead',x:2.5,y:0,z:0,vx:1,vz:0}],narrow=(a,b)=>({allowed:Math.abs(b.z)<.7,last:{...b,y:0}}),snapshot=structuredClone(actors),choice=sampleActorVelocity(origin,goal,actors,{speed:8,trace:narrow});
 assert.ok(choice);assert.ok(choice.speed>0&&choice.speed<8);assert.ok(choice.points[0].x>0);assert.equal(actorPathBlocked(origin,choice.points[0],actors,choice.speed),null);assert.deepEqual(actors,snapshot);
});
test('velocity selection preserves clear movement, real boundaries and floor separation',()=>{
 assert.equal(sampleActorVelocity(origin,goal,[],{speed:8,trace:flatTrace}).speed,8);
 assert.equal(sampleActorVelocity(origin,goal,[{id:'upstairs',x:1,y:6.6,z:0}],{speed:8,trace:flatTrace}).speed,8);
 assert.equal(sampleActorVelocity(origin,goal,[],{speed:8,trace:()=>({allowed:false})}),null);
 const lead={id:'slow',x:1.3,y:0,z:0,vx:.8,vz:0},c=sampleActorVelocity(origin,goal,[lead],{speed:8,trace:(a,b)=>({allowed:Math.abs(b.z)<.3,last:{...b,y:0}})}),maximum=lead.vx+(lead.x-ACTOR_BODY.radius*2-ACTOR_BODY.gap)/.65;assert.ok(c?.speed>0&&c.speed<=maximum);
});

test('keyboard pace and the touch stick preserve smooth acceleration and fast release',()=>{
 assert.equal(MOVE_SPEED,3.4);
 assert.equal(RUN_SPEED,6.4);
 assert.equal(analogMoveSpeed(0),0);
 assert.equal(analogMoveSpeed(.2),1.8);
 assert.equal(analogMoveSpeed(.6),3.4);
 assert.equal(analogMoveSpeed(.85),JOG_SPEED);
 assert.equal(analogMoveSpeed(1),5.4);
 for(let i=1;i<=100;i++)assert.ok(analogMoveSpeed(i/100)>=analogMoveSpeed((i-1)/100));
 for(const hz of [30,60,120]){
  let vel={x:0,z:0};
  const step=1/hz;
  vel=dampVelocity(vel,{x:0,z:-RUN_SPEED},step);
  assert.ok(vel.z<0&&vel.z>-RUN_SPEED);
  for(let i=1;i<hz;i++)vel=dampVelocity(vel,{x:0,z:-RUN_SPEED},step);
  assert.ok(Math.abs(vel.z+RUN_SPEED)<.001);
  for(let i=0;i<hz/3;i++)vel=dampVelocity(vel,{x:0,z:0},step);
  assert.deepEqual(vel,{x:0,z:0});
 }
});
