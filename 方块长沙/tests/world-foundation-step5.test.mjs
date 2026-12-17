import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createWalkingStride,STEP_METRES} from '../src/camera-rig.mjs';
import {createAmbienceGraph} from '../src/city-audio.mjs';
import {acousticEnclosure,footstepSurface,passingTrafficSound} from '../src/regional-ambience.mjs';
import {createTrafficSystem} from '../src/traffic-system.mjs';
import {companionPace,scenicHeading} from '../src/citizen-state.mjs';
import {sweepActors} from '../src/actor-motion.mjs';
import {createWorld} from '../src/world.mjs';
import {CHARACTER_BODY} from '../src/character.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {fixture,rendererFactory} from './helpers/city-route-world.mjs';

test('distance drives alternating contacts at camera troughs and rests at exact zero',()=>{
  const stride=createWalkingStride(),contacts=[];
  const contact=(foot,fraction)=>contacts.push({foot,fraction});
  const zero={vertical:0,lateral:0};
  assert.deepEqual(stride.offset(true),zero);
  stride.advance(STEP_METRES/2,.1,contact);
  assert.ok(stride.offset(true).vertical<-.02);
  stride.advance(STEP_METRES,.1,contact);
  assert.deepEqual(contacts,[{foot:'left',fraction:1},{foot:'right',fraction:1}]);
  assert.deepEqual(stride.offset(false),zero);
  for(let i=0;i<4;i++)stride.advance(0,.1,contact);
  assert.deepEqual(stride.offset(true),zero);
});

test('live first-person camera gates the stride at rest, in photo mode, on a bike and for reduced motion',async t=>{
  const gradient={addColorStop(){}};
  const previous=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>new Proxy({},{get:()=>()=>gradient})})};
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document;});
  const preference={matches:false};
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600,matchMedia:()=>preference}}};
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const pose={x:44,z:90,yaw:0};
  const manifest={schemaVersion:1,chunkSize:128,start:pose,chunks:{'0_0':{
    key:'0_0',ix:0,iz:0,terrain,
    roads:[{id:'road',kind:'residential',width:12,walkable:true,points:[[44,10,10],[44,10,120]]}],
  }}};
  const sourceModelFactory=options=>createSourceModelKit({...options,
    loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})});
  for(const reducedMotion of [false,true]){
    const contacts=[];
    const world=await createWorld({canvas,manifest,sourceModelFactory,visualDetails:{reducedMotion},
      onFootstep:step=>contacts.push(step),
      rendererFactory:()=>({...rendererFactory(),info:{render:{}},
        getContext:()=>({getParameter:()=>null,getExtension:()=>null})})});
    try{
      world.setCameraMode('first');
      const sample=(input={})=>{
        world.update(.05,input,false);world.render();
        const {y,smoothedFeetY}=world.getSceneEvidence().cameraPose;
        return y-smoothedFeetY;
      };
      assert.ok(Math.abs(sample()-CHARACTER_BODY.eyeY)<1e-10);
      const gait=Array.from({length:12},()=>sample({forward:1}));
      if(reducedMotion)assert.ok(gait.every(y=>Math.abs(y-CHARACTER_BODY.eyeY)<1e-10));
      else assert.ok(gait.some(y=>Math.abs(y-CHARACTER_BODY.eyeY)>.02));
      assert.ok(contacts.some(step=>step.material==='asphalt'));
      assert.deepEqual(world.getAmbience().footsteps.at(-1),contacts.at(-1));
      preference.matches=true;
      assert.ok(Math.abs(sample({forward:1})-CHARACTER_BODY.eyeY)<1e-10);
      preference.matches=false;
      world.setPhotoMode(true,{view:'first'});
      assert.ok(Math.abs(sample()-CHARACTER_BODY.eyeY)<1e-10);
      world.setPhotoMode(false);
      for(let i=0;i<20;i++)sample();
      assert.ok(Math.abs(sample()-CHARACTER_BODY.eyeY)<1e-10);
      assert.ok(await world.restore(pose));
      assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,true);
      // The pre-existing bike seating offset is static when mounted.
      world.setCameraMode('first');
      const bikeEye=sample({forward:1});
      assert.ok(bikeEye>1.3&&bikeEye<1.8);
      for(let i=0;i<7;i++)assert.ok(Math.abs(sample({forward:1})-bikeEye)<1e-10);
      assert.deepEqual(world.getAmbience().footsteps,[]);
    }finally{world.dispose();}
  }
});

function audioContext(){
  const nodes=[],param=()=>({
    value:0,setTargetAtTime(value){this.value=value;},setValueAtTime(){},
    linearRampToValueAtTime(value){this.peak=value;},cancelScheduledValues(){},
  });
  const make=properties=>{
    const node={...properties,connect(target){this.target=target;return target;},disconnect(){this.target=null;}};
    nodes.push(node);return node;
  };
  return {nodes,currentTime:0,sampleRate:8000,destination:{},
    createBuffer:(numberOfChannels,length)=>({numberOfChannels,length,getChannelData:()=>new Float32Array(length)}),
    createBufferSource:()=>make({start(){this.started=true;},stop(){this.stopped=true;}}),
    createGain:()=>make({gain:param()}),createBiquadFilter:()=>make({frequency:param(),Q:param()}),
    createStereoPanner:()=>make({pan:param()}),
  };
}

test('material, rain, reflections and stereo passing noise use bounded disposable audio nodes',()=>{
  for(const [material,expected] of [['flagstone','stone'],['asphalt','asphalt'],['wood','wood'],['earth','grass']]){
    assert.equal(footstepSurface(null,{material}),expected);
  }
  assert.equal(footstepSurface({kind:'native-bridge',material:'wood'},null),'wood');
  const player={x:0,y:0,z:0,yaw:0},vehicle={x:4,y:0,z:3,yaw:Math.PI,speed:9};
  const pass=passingTrafficSound(vehicle,player);
  assert.ok(pass.gain>0&&pass.pan>0&&pass.frequency>520);
  assert.ok(passingTrafficSound({...vehicle,x:-4},player).pan<0);
  assert.equal(passingTrafficSound({...vehicle,speed:2},player),null);
  assert.equal(passingTrafficSound({...vehicle,x:15},player),null);
  assert.equal(passingTrafficSound({...vehicle,y:6},player),null);
  assert.deepEqual(['outdoor','bridge','interior'].map(kind=>acousticEnclosure(kind)),[0,.67,1]);
  assert.equal(acousticEnclosure('outdoor',true),.42);
  const context=audioContext(),graph=createAmbienceGraph(context);
  graph.setRunning(true);
  const wet={sequence:1,foot:'left',material:'stone',wet:true,enclosure:.67};
  graph.update({}, {footsteps:[wet],passingTraffic:pass,acousticEnclosure:.67});
  const evidence=()=>graph.evidence().soundscape.street;
  assert.deepEqual(evidence(),{lastStep:1,activeSteps:3,passing:true,enclosure:.67});
  assert.ok(context.nodes.some(node=>node.pan?.value===pass.pan));
  graph.update({}, {footsteps:[wet]});
  assert.equal(evidence().activeSteps,3);
  graph.footstep({...wet,sequence:2,wet:false,enclosure:0});
  assert.equal(evidence().activeSteps,4);
  context.currentTime=1;
  graph.update({},{});
  assert.equal(evidence().passing,false);
  graph.dispose();
  assert.ok(context.nodes.every(node=>!node.target&&(!node.started||node.stopped)));
  assert.equal(graph.evidence().soundscape.nodes,0);
});

test('red and amber brake and queue before the crossing, then green releases the same cars',()=>{
  const root=new THREE.Group(),traffic=createTrafficSystem({worldRoot:root});
  const lane={key:'eastbound',direction:1,width:3,pieces:[{start:{s:0,x:0,y:0,z:0},end:{s:450,x:450,y:0,z:0}}]};
  traffic.register('tile',[{sourceKey:'test-road',lanes:[lane]}],[{junctionId:'crossing',
    junction:{x:220,y:0,z:0,approaches:[{sourceKey:'test-road',setback:8}]}}]);
  const tick=phase=>{traffic.update(.05);traffic.sync({cameraWorld:{x:212,z:0},signalSeconds:phase});};
  try{
    let braking=false;
    for(let i=0;i<420;i++){
      tick(i<60?17:24);
      const cars=traffic.signalVehicles().sort((a,b)=>a.s-b.s);
      braking||=cars.some(c=>c.speed>0&&c.speed<8);
      for(let j=1;j<cars.length;j++){
        assert.ok(cars[j].s-cars[j-1].s>=cars[j].halfLength+cars[j-1].halfLength+2-1e-6);
      }
    }
    const queue=traffic.signalVehicles().filter(c=>c.speed===0&&c.s<212).sort((a,b)=>b.s-a.s);
    assert.ok(braking&&queue.length>=2);
    assert.ok(Math.abs(queue[0].s+queue[0].halfLength-212)<1e-5);
    for(let i=0;i<100;i++)tick(3);
    const resumed=traffic.signalVehicles().find(c=>c.id===queue[0].id);
    assert.ok(resumed.s>212&&resumed.speed>2);
    assert.equal(root.children[0].children.filter(o=>o.isPointLight).length,0);
  }finally{traffic.dispose();}
  assert.equal(root.children.length,0);
});

test('wide companions regulate their stagger; narrow paths and actor sweeps retain clearance',()=>{
  const own={width:4,direction:1,distance:10},partner={direction:1,distance:12,speed:1,walking:true};
  assert.ok(companionPace(own,partner,.9)>.9);
  assert.equal(companionPace({...own,width:2},partner,.9),.9);
  assert.equal(companionPace(own,{...partner,direction:-1},.9),.9);
  assert.equal(scenicHeading({x:0,z:0},{x:8,z:0}),-Math.PI/2);
  const origin={x:0,y:0,z:0},partnerBody={id:'partner',x:1.25,y:0,z:0,radius:.5,height:1.96};
  assert.equal(sweepActors(origin,{x:0,y:0,z:1},[partnerBody],'lead'),null);
  assert.ok(sweepActors(origin,{x:1,y:0,z:0},[partnerBody],'lead'));
});

const hotspots={
  wuyi:{x:-2795,z:94,yaw:.12,pitch:.02},
  dufu:{x:-3578.444140009243,y:35.30777519356171,z:1283.013313766504,yaw:-1.5631514403903015,pitch:.12},
  'orange-isle':{x:-4389.072081900995,y:36.28107361777328,z:3278.1199213485365,yaw:-.5584693497122569,pitch:-.02},
  yuelu:{x:-6274.48557673422,y:64.81880789518728,z:1797.5799156788391,yaw:-1.4701272626871487,pitch:-.02},
  yanghu:{x:-7279.208928234258,y:33.068101999999946,z:8045.232472125672,yaw:0,pitch:.22},
};

async function settle(world,pose){
  assert.ok(await world.restore(pose));
  for(let i=0;i<600&&world.getTravelState().loading;i++){
    await new Promise(setImmediate);world.pumpStreaming();
  }
  assert.equal(world.getTravelState().loading,false);
}

function renderBudget(scene,camera){
  scene.updateMatrixWorld();camera.updateMatrixWorld();
  const frustum=new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  let draws=0,lights=0;
  scene.traverse(o=>{if(o.isPointLight)lights++;});
  scene.traverseVisible(o=>{
    if(!(o.isMesh||o.isLine||o.isSprite||o.isPoints)||!camera.layers.test(o.layers))return;
    if(o.frustumCulled&&!o.intersectsFrustum(frustum)||o.isInstancedMesh&&!o.count)return;
    const geometry=o.geometry,length=geometry.index?.count??geometry.attributes.position.count;
    const groups=Array.isArray(o.material)?geometry.groups.filter(g=>o.material[g.materialIndex]?.visible):
      o.material.visible?[{start:0,count:length}]:[];
    const range=geometry.drawRange;
    draws+=groups.filter(g=>Math.min(g.start+g.count,range.start+range.count,length)>Math.max(g.start,range.start)).length;
  });
  return {draws,lights};
}

test('Step 5 preserves the five hotspot day and night draw/light budgets',async t=>{
  const {options}=fixture(t),samples=[];
  for(const streetPresence of [false,true]){
    let scene,camera;
    const world=await createWorld({...options,visualDetails:{streetPresence},
      rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;}})});
    const counts={};samples.push(counts);
    try{
      world.setCameraMode('first');
      for(const [name,pose] of Object.entries(hotspots)){
        await settle(world,pose);
        for(const time of ['day','night']){
          world.setTime(time);world.render();
          counts[name+'/'+time]=renderBudget(scene,camera);
        }
      }
    }finally{world.dispose();}
  }
  assert.deepEqual(samples[1],samples[0]);
});

test('ten Wuyi world lifecycles release the traffic batches and renderer exactly once',async t=>{
  const {options}=fixture(t),key='-3_0',manifest={...options.manifest,start:hotspots.wuyi,environmentObjects:null,
    chunks:{[key]:options.manifest.chunks[key]}};
  for(let round=0;round<10;round++){
    let scene,rendererDisposals=0;
    const world=await createWorld({...options,manifest,publicAreas:null,environmentObjects:null,rendererFactory:()=>({...rendererFactory(),
      render(s){scene=s;},dispose(){rendererDisposals++;}})});
    try{
      world.update(.1,{});world.render();
      const traffic=scene.getObjectByName('traffic');
      const resources=traffic.children.flatMap(mesh=>[mesh,mesh.geometry,mesh.material]);
      const counts=resources.map(()=>0);
      resources.forEach((resource,i)=>resource.addEventListener('dispose',()=>counts[i]++));
      assert.deepEqual(traffic.children.map(mesh=>mesh.name),
        ['traffic-body','traffic-cabin','traffic-lights','traffic-headlight-pools']);
      assert.equal(resources.length,12);
      world.dispose();world.dispose();
      assert.ok(counts.every(count=>count===1));
      assert.equal(rendererDisposals,1);
      assert.equal(traffic.parent,null);
      assert.equal(world.getSignalTraffic().length,0);
    }finally{world.dispose();}
  }
});
