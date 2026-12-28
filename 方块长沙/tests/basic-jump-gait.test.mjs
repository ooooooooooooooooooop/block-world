import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorld} from '../src/world.mjs';
import {makeBlockPerson} from '../src/character.mjs';
import {WALK_SPEED,MOVE_SPEED,RUN_SPEED,groundGait} from '../src/motion.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {fixture} from './helpers/city-route-world.mjs';

async function scene(t,buildings=[],terrace=false){
  const {options:{canvas,rendererFactory,sourceModelFactory}}=fixture(t);
  const heights=Array.from({length:289},(_,i)=>terrace&&i<8*17?10.6:10);
  const chunk={key:'0_0',ix:0,iz:0,terrain:{size:128,resolution:17,heights},roads:[],water:[],buildings};
  const world=await createWorld({canvas,rendererFactory,sourceModelFactory,
    manifest:{schemaVersion:1,chunkSize:128,start:{x:64,z:64},chunks:{'0_0':chunk}}});
  t.after(world.dispose);
  let frame=0;
  return (dt,input={})=>{
    world.update(dt,input,false,++frame,false);
    const state=world.getState();
    return {...state,h:state.y-state.groundY};
  };
}

test('flat jump is invariant under fixed, jittered and exact-apex frames',async t=>{
  const step=await scene(t);
  const peaks=[];
  for(const hz of [30,60,120,'jitter','apex']){
    let peak=0,time=0;
    for(let i=0;i<150;i++){
      const dt=hz==='jitter'?[.011,.032,.019,.007,.026][i%5]:
        hz==='apex'&&i<7?1/15.5:hz==='apex'?1/60:1/hz;
      const {h,groundHit}=step(dt,{jump:i===0});
      time+=dt;
      peak=Math.max(h,peak);
      if(hz==='apex'&&i===7)assert.ok(Math.abs(h-(49/31-11*dt*dt))<1e-8);
      if(h===0){assert.ok(groundHit);break;}
    }
    t.diagnostic(hz+' peak='+peak.toFixed(6)+' m airtime='+time.toFixed(6)+' s');
    assert.ok(peak>=1.50&&peak<=1.65&&time>=.79&&time<=.88);
    peaks.push(peak);
  }
  assert.ok(Math.max(...peaks)-Math.min(...peaks)<=.03);
});

test('held jump and second edge in flight cannot relaunch until released on ground',async t=>{
  const step=await scene(t);
  for(const secondEdge of [false,true]){
    let launches=0,previous=0;
    for(let i=0;i<110;i++){
      const {h}=step(1/60,{jump:!secondEdge||i!==12});
      if(!previous&&h>0)launches++;
      if(i===13)assert.ok(Math.abs(h-(7*14/60-7.75*(14/60)**2))<1e-8);
      if(i>=51)assert.equal(h,0);
      previous=h;
    }
    assert.equal(launches,1);
    step(1/60);
  }
  assert.ok(step(1/60,{jump:true}).h>0);
});

test('released forward input coasts, grounded support follows the raised terrace',async t=>{
  const step=await scene(t,[],true);
  let s;
  for(let i=0;i<23;i++)s=step(1/60,{forward:1,run:true,jump:i===0});
  const z=s.z;
  for(let i=0;i<35;i++)s=step(1/60);
  assert.ok(s.z<z-.05&&s.groundY>10.1&&s.groundHit);
  assert.equal(s.h,0);
});

for(const hz of [30,60,120,'jitter'])test('raised building and solid wall block a running jump at '+hz,async t=>{
  const step=await scene(t,[
    {id:'way/1',height:8,polygon:[[56,56],[72,56],[72,72],[56,72]],
      assetSource:{key:'way/1',tags:{building:'yes',height:'8',min_height:'2.5'}}},
    {id:'way/2',height:8,polygon:[[56,61],[72,61],[72,62],[56,62]]},
  ]);
  let peak=0,s,blockedInAir=false;
  for(let i=0,time=0;time<1.25;i++){
    const dt=hz==='jitter'?[.011,.032,.019,.007,.026][i%5]:1/hz;
    time+=dt;
    s=step(dt,{jump:i===0,forward:1,run:true});
    if(s.h>0&&s.blocked)blockedInAir=true;
    peak=Math.max(peak,s.h);
  }
  t.diagnostic(hz+' roof peak='+peak+' final z='+s.z);
  assert.ok(Math.abs(peak-(2.5-ACTOR_BODY.height))<.01);
  assert.ok(blockedInAir);
  assert.ok(s.z>=62+ACTOR_BODY.radius-1e-6&&s.z<63);
  assert.equal(s.h,0);
});

const knee=leg=>leg.children.find(n=>n.isGroup);
test('manual walk, food boost, Shift and release use the measured ground speed',async t=>{
  const step=await scene(t);
  let state=step(1/60);
  for(const [input,speed] of [
    [{forward:1},WALK_SPEED],
    [{forward:1,walkSpeedBoost:.08},WALK_SPEED*1.08],
    [{forward:.6,analog:true,walkSpeedBoost:.08},MOVE_SPEED*1.08],
    [{forward:1,run:true,walkSpeedBoost:.08},RUN_SPEED],
    [{forward:1,run:true},RUN_SPEED],
    [{},0],
  ]){
    for(let i=0;i<60;i++)state=step(1/60,input);
    const start=state.z;
    for(let i=0;i<60;i++)state=step(1/60,input);
    t.diagnostic('travel in 1s='+(start-state.z).toFixed(6)+' m');
    assert.ok(Math.abs(start-state.z-speed)<1e-5);
    if(!speed)assert.equal(state.z,start);
  }
});

for(const bodyMorph of [{height:145,legs:-100},{},{height:205,legs:100}])
test('four cycles keep the support foot planted at height '+(bodyMorph.height??174),t=>{
  const actor=makeBlockPerson({playerAppearance:{bodyMorph}});
  const rate=actor.advanceGait(1,WALK_SPEED);
  let changes=0,anchor,previous,peakKnee=0;
  for(let i=0;i<480;i++){
    const distance=i*Math.PI/(60*rate);
    actor.root.position.z=-distance;
    actor.pose({mode:'walk',phase:actor.advanceGait(distance,WALK_SPEED),speed:WALK_SPEED});
    const feet=actor.getContactPoints().feet;
    assert.ok(feet.every(f=>f.y>=-1e-7));
    if(i%60===0)continue;
    const support=feet[0].y<feet[1].y?0:1;
    if(previous!==support){changes++;anchor=feet[support].z;previous=support;}
    assert.ok(Math.abs(feet[support].z-anchor)<1e-7&&Math.abs(feet[support].y)<1e-7);
    peakKnee=Math.max(peakKnee,-knee(actor.legs[1-support]).rotation.x);
  }
  const cadence=changes/(8*Math.PI/rate/WALK_SPEED);
  t.diagnostic('contacts='+changes+' cadence='+cadence.toFixed(4)+' steps/s knee='+peakKnee);
  assert.equal(changes,8);
  assert.ok(cadence*60>=105&&cadence*60<=130&&peakKnee<.62);
});

test('flight extends legs smoothly, landing absorbs impact with planted soles and stable root',()=>{
  for(const bodyMorph of [{height:148,legs:-100},{},{height:202,legs:100}]){
    const actor=makeBlockPerson({playerAppearance:{bodyMorph}});
    const hip=actor.legs[0].position.y;
    let previous=0,deepest=hip;
    for(let i=0;i<=100;i++){
      const v=i<54?7-i*15.5/120:-(i-54)*22/120;
      const jumpHeight=49/31-v*v/(v>0?31:44);
      actor.pose({mode:'jump',verticalVelocity:v,jumpHeight,dt:1/120});
      const flex=-knee(actor.legs[0]).rotation.x;
      assert.ok(Math.abs(flex-previous)<.15);
      if(i===18)assert.ok(flex>.7);
      if(i===54)assert.ok(flex>.4&&flex<.7);
      if(i===100)assert.ok(flex<.2);
      previous=flex;
    }
    for(let i=0;i<=14;i++){
      actor.pose({mode:'idle',landing:Math.sin(Math.PI*i/14),dt:.01});
      const flex=-knee(actor.legs[0]).rotation.x;
      assert.ok(Math.abs(flex-previous)<.16);
      previous=flex;
      assert.ok(actor.getContactPoints().feet.every(f=>Math.abs(f.y)<1e-7));
      deepest=Math.min(deepest,actor.legs[0].position.y);
      assert.equal(actor.root.position.y,0);
    }
    assert.ok(hip-deepest>.025&&Math.abs(actor.legs[0].position.y-hip)<1e-7);
  }
});

test('compact NPC cadence, bike contact and held drink survive jump transitions',()=>{
  const npc=makeBlockPerson({isNpc:true}),actor=makeBlockPerson();
  assert.equal(groundGait(MOVE_SPEED,.75,false,true).range,.23);
  assert.ok(Math.abs(npc.advanceGait(1,MOVE_SPEED)-Math.PI/.46)<1e-7);
  actor.pose({mode:'bike',phase:.7});
  const before=actor.getContactPoints();
  actor.syncFoodPlay({held:{id:'milk-tea',heldVisual:'tea-cup',biteCount:4,milkTea:{cupSize:'large',toppings:[]}},heldState:'held'});
  actor.pose({mode:'jump',verticalVelocity:5});
  actor.pose({mode:'idle',landing:.8});
  assert.equal(actor.getFoodActionState().cupSize,'large');
  actor.pose({mode:'bike',phase:.7});
  assert.deepEqual(actor.getContactPoints(),before);
  assert.equal(actor.root.getObjectsByProperty('isPointLight',true).length,0);
});
