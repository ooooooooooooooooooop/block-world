import assert from 'node:assert/strict';
import test from 'node:test';
import {Vector3} from 'three';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {bikeBodyPoints} from '../src/bike-motion.mjs';
import {createAmbienceGraph} from '../src/city-audio.mjs';
import {SCOOTER_PART_IDS} from '../src/scooter-model.mjs';
import {FIXED_PHYSICS_STEP,MAX_FRAME_DT,sanitizeRideDisplay} from '../src/scooter-contract.mjs';
import {VEHICLE_CATALOG} from '../src/vehicle-contract.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createWorld,hitsBuilding} from '../src/world.mjs';

const rectangle=(x,z,X,Z)=>[[x,z],[X,z],[X,Z],[x,Z],[x,z]];
const road=(id,x,z,end,kind='residential')=>({id,kind,width:14,walkable:true,
  points:[[x,10,z],[x,10,end]],...(id==='npc'?{}:{sourceTags:{sidewalk:'both'}})});
const wall={id:'test-wall',polygon:rectangle(38,73,50,74),height:3};
const water={id:'test-water',kind:'water',polygon:rectangle(61,70,75,74),surface:{mode:'level',level:10.5}};
const loadout={modelId:'scooter',paint:SCOOTER_PART_IDS.blue,horn:SCOOTER_PART_IDS.horn};
const forward={forward:1,run:true};

async function fixture(t,{onNotice,onState,extraRoads=[]}={}){
  const drawing=new Proxy({}, {get:(object,key)=>object[key]??(()=>({addColorStop(){}}))});
  const prior=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{if(prior)globalThis.document=prior;else delete globalThis.document;});
  let scene,camera;
  const renderer={
    shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    render(s,c){scene=s;camera=c;},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
  };
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})});
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const manifest={schemaVersion:1,chunkSize:128,start:{x:18,z:92},chunks:{
    '0_0':{key:'0_0',ix:0,iz:0,terrain,roads:[
      road('plain',18,8,130),road('wall',44,10,121),road('water',68,10,121),road('npc',94,8,63),
      road('steps',116,15,45,'steps'),...extraRoads,
    ],buildings:[wall],water:[water]},
    '0_1':{key:'0_1',ix:0,iz:1,terrain,roads:[road('next',18,126,246)]},
  }};
  const area={id:'plaza',sourceKey:'way/plaza',kind:'pedestrian',sharedPlaza:true,polygon:rectangle(89,69,113,121)};
  const publicAreas={schemaVersion:1,sourceSha256:null,waterCatalogSha256:null,areaIds:[area.id],chunks:{'0_0':[area]}};
  const world=await createWorld({canvas,manifest,publicAreas,rendererFactory:()=>renderer,sourceModelFactory,onNotice,onState});
  t.after(world.dispose);
  assert.equal(await world.restore({x:18,z:147}),true);
  world.render();
  return {world,get scene(){return scene;},get camera(){return camera;}};
}

const resetMotion={stunt:'none',stuntPhase:0,slip:0,recovery:0,wheelieHold:0,wheelieSpent:false,motionPitch:0,pitchRate:0};
const inWater=p=>Math.hypot(Math.max(61-p.x,0,p.x-75),Math.max(70-p.z,0,p.z-74))<=p.radius;
const inWall=p=>hitsBuilding({...wall,minY:9.9,maxY:13},p.x,p.z,p.y,p);
const cases=[
  {name:'dry',x:18,z:100,yaw:0},
  {name:'wet',x:18,z:100,yaw:0,wet:true},
  {name:'wall',x:44,z:92,yaw:0,stop:'bike-obstacle'},
  {name:'water',x:68,z:92,yaw:0,wet:true,stop:'ride-water'},
  {name:'moving NPC',x:94,z:60,yaw:0},
  {name:'shared plaza',x:102,z:109,yaw:0,cap:4},
  {name:'chunk seam',x:18,z:121,yaw:Math.PI},
];

test('100 full scooter cycles on world geometry and with moving actors',async t=>{
  const {world}=await fixture(t);
  world.setVehicleLoadout(loadout);
  const totals={cycles:0,wheelies:0,skids:0,wallStops:0,waterStops:0,movingNpcCycles:0,npcStops:0,seamCrossings:0,
    wallPenetrations:0,waterEntries:0,illegalLandings:0,residualStunts:0};
  const records=[];
  for(let i=0;i<100;i++){
    const site=cases[i%cases.length],label=`cycle ${i+1}: ${site.name}`;
    world.setWeather(site.wet?'rain':'clear');
    assert.ok(await world.restore(site),label);
    if(site.name==='moving NPC'){
      let npc;
      for(let wait=0;wait<480;wait++){
        npc=world.getNpcStates().find(n=>n.pathId==='npc'&&n.speed>.05&&n.activity?.kind!=='photo'&&(n.activity?.remaining??2)>1.2);
        if(npc)break;
        world.update(.05,{},false);
      }
      assert.ok(npc,label);
      const z=npc.z<36?60:12;
      assert.ok(await world.restore({...site,z,yaw:z>npc.z?0:Math.PI}),label);
    }
    assert.equal(world.requestVehicleMount('scooter',{fromDock:true}).accepted,true,`${label} ${JSON.stringify(world.inspectBikeSite())}`);
    const support=world.inspectBikeSite();
    assert.ok(Number.isFinite(support.y),label);
    const trajectory=[];
    const stunts=new Set();
    let topSpeed=0,movingNpc=false,npcStop=false;
    const step=(input,count)=>{for(let j=0;j<count;j++){
      world.update(.05,input,false);
      const state=world.getTravelState();
      const {mobility}=state;
      if(mobility.mode==='walk')break;
      trajectory.push({x:state.x,y:state.y,z:state.z,heading:mobility.heading,speed:mobility.speed});
      topSpeed=Math.max(topSpeed,mobility.speed);
      stunts.add(world.getRideDisplay().stunt);
      const envelope=bikeBodyPoints(state,mobility.heading,'scooter');
      if(envelope.some(inWall))totals.wallPenetrations++;
      if(envelope.some(inWater))totals.waterEntries++;
      if(site.name==='moving NPC'){
        npcStop||=mobility.stopReason==='actor-collision';
        const nearby=world.getNpcStates().filter(n=>n.pathId==='npc'&&n.initialized&&Math.abs(n.y-state.y)<ACTOR_BODY.height);
        movingNpc||=nearby.some(n=>n.speed>.05&&Math.hypot(n.x-state.x,n.z-state.z)<54);
        assert.ok(nearby.every(n=>envelope.every(p=>Math.hypot(n.x-p.x,n.z-p.z)>=p.radius+ACTOR_BODY.radius-.015)),label);
      }
    }};
    step(forward,site.cap?12:13);
    step({...forward,wheelie:true},9);
    if(!site.cap)step({brake:true,right:i%2?.68:-.68},2);
    assert.ok(stunts.has('wheelie'),label);
    totals.wheelies++;
    if(!site.cap){assert.ok(stunts.has('skid'),`${label} ${JSON.stringify(world.getTravelState().mobility)}`);totals.skids++;}
    if(site.stop){
      step(forward,65);
      const {mobility}=world.getTravelState();
      assert.equal(mobility.stopReason,site.stop,label);
      assert.equal(mobility.speed,0,label);
      totals[site.name==='wall'?'wallStops':'waterStops']++;
    }
    if(site.cap)assert.ok(topSpeed<=site.cap&&topSpeed>=3.8,label);
    if(site.name==='chunk seam'){
      step(forward,10);
      assert.ok(world.getTravelState().z>128,label);
      totals.seamCrossings++;
    }
    if(site.name==='moving NPC'){
      step(forward,48);
      assert.ok(movingNpc,`${label} ${JSON.stringify(world.getNpcStates().filter(n=>n.pathId==='npc'))}`);
      totals.movingNpcCycles++;
      if(npcStop)totals.npcStops++;
    }
    const speedBeforeBrake=world.getTravelState().mobility.speed;
    step({brake:true},60);
    const stopped=world.getTravelState();
    assert.ok(stopped.mobility.distanceRidden>1,label);
    assert.equal(stopped.mobility.speed,0,label);
    if(!site.stop&&!npcStop)assert.ok(speedBeforeBrake>0,label);
    assert.equal(world.requestBikeDismount(),true,label);
    const landing=world.getTravelState();
    assert.equal(landing.mobility.mode,'walk',label);
    assert.equal(world.getRideDisplay(),null,label);
    if(!world.getStandingSupport(landing)||inWall({...landing,...ACTOR_BODY})||inWater({...landing,...ACTOR_BODY}))totals.illegalLandings++;
    assert.notDeepEqual([landing.x,landing.z],[stopped.x,stopped.z],label);
    if(JSON.stringify(world.debug.inspectVehicleMotion())!==JSON.stringify(resetMotion))totals.residualStunts++;
    records.push({site:site.name,support,trajectory,landing:{x:landing.x,y:landing.y,z:landing.z}});
    totals.cycles++;
  }
  assert.equal(records.length,100);
  const {npcStops,...checked}=totals;
  assert.ok(npcStops>0);
  assert.deepEqual(checked,{cycles:100,wheelies:100,skids:86,wallStops:14,waterStops:14,movingNpcCycles:14,seamCrossings:14,
    wallPenetrations:0,waterEntries:0,illegalLandings:0,residualStunts:0});
  t.diagnostic(JSON.stringify(totals));
});

test('scooter mount preflight leaves travel, visuals and notifications untouched',async t=>{
  const notices=[];
  let stateUpdates=0;
  const {world,scene}=await fixture(t,{
    onNotice:(_,detail)=>notices.push(detail.code),
    onState:()=>{stateUpdates++;},
  });
  const scooter=scene.getObjectByName('scooter');
  const snapshot=()=>({
    travel:world.getTravelState(),
    delivery:world.getDeliveryEvidence(),
    ride:world.getRideDisplay(),
    motion:world.debug.inspectVehicleMotion(),
    toys:world.getStreetToyState(),
    visible:scooter.visible,
    position:scooter.position.toArray(),
    rotation:scooter.rotation.toArray(),
    notices:[...notices],
    stateUpdates,
  });
  const check=expected=>{
    const before=snapshot();
    assert.deepEqual(world.canMountVehicle('scooter'),expected);
    assert.deepEqual(snapshot(),before);
  };
  const start={x:18,z:105,yaw:0};
  const restricted={accepted:false,reason:'ride-restricted'};
  assert.ok(await world.restore(start));
  check({accepted:false,reason:'vehicle-unavailable'});
  world.setVehicleLoadout(loadout);
  check({accepted:true});

  assert.ok(await world.restore({x:116,z:32}));
  check(restricted);
  assert.equal(world.requestVehicleMount('scooter',{fromDock:true}).reason,restricted.reason);

  assert.ok(await world.restore({x:44,z:74.7,yaw:0}));
  check(restricted);
  assert.equal(world.requestVehicleMount('scooter',{fromDock:true}).reason,restricted.reason);

  assert.ok(await world.restore(start));
  world.setPhotoMode(true);
  check(restricted);
  assert.equal(world.requestVehicleMount('scooter',{fromDock:true}).reason,restricted.reason);
  world.setPhotoMode(false);
  check({accepted:true});
  assert.ok(world.requestVehicleMount('scooter',{fromDock:true}).accepted);
  assert.equal(notices.at(-1),'bike-mount');
  check({accepted:false,reason:'already-riding'});
});

test('scooter gates, safe saves, frame cap, quantization and sanitized network presentation',async t=>{
  const view=await fixture(t);
  const {world}=view;
  const countPointLights=()=>{let count=0;view.scene.traverse(object=>{if(object.isPointLight)count++;});return count;};
  const baselinePointLights=countPointLights();
  const start={x:18,z:105,yaw:0};
  assert.ok(await world.restore(start));
  assert.equal(world.requestVehicleMount('scooter',{fromDock:true}).reason,'vehicle-unavailable');
  assert.equal(world.requestVehicleMount('car').reason,'invalid-vehicle');
  assert.equal(world.requestBikeDismount(),false);
  world.setVehicleLoadout({...loadout,front:'untrusted'});
  assert.ok(await world.restore({x:116,z:32}));
  assert.equal(world.requestVehicleMount('scooter',{fromDock:true}).accepted,false);
  assert.ok(await world.restore(start));
  world.setPhotoMode(true);
  assert.equal(world.requestVehicleMount('scooter',{fromDock:true}).accepted,false);
  world.setPhotoMode(false);
  assert.ok(world.requestVehicleMount('scooter',{fromDock:true}).accepted);
  assert.equal(world.requestVehicleMount('bike').reason,'already-riding');
  assert.equal(world.ringBikeBell(),true);
  assert.equal(world.ringBikeBell(),false);
  const wheel=view.scene.getObjectByName('scooter-front-wheel');
  const initialWheelAngle=wheel.rotation.x;
  world.update(.003,forward,false,1);
  assert.equal(world.getDeliveryEvidence().dtMs,0);
  assert.equal(world.getTravelState().z,start.z);
  world.update(.006,forward,false,1);
  assert.equal(world.getDeliveryEvidence().dtMs,FIXED_PHYSICS_STEP*1000);
  assert.ok(world.getTravelState().z<start.z);
  world.update(1,forward,false,2);
  assert.equal(world.getDeliveryEvidence().dtMs,MAX_FRAME_DT*1000);
  const afterCap=world.getTravelState();
  world.update(.05,forward,false,2);
  assert.equal(world.getDeliveryEvidence().dtMs,0);
  assert.equal(world.getTravelState().z,afterCap.z);
  world.update(.05,{wheelie:true},false,3);
  assert.equal(world.getRideDisplay().stunt,'none','wheelie without throttle is rejected');
  assert.equal(wheel.rotation.x,initialWheelAngle,'actor input splits queue the scooter presentation');
  let network;
  world.attachFriends(()=>({frame(now,origin,readState){network=readState();},dispose(){}}));
  world.render(3);
  assert.notEqual(wheel.rotation.x,initialWheelAngle);
  assert.equal(network.mode,'bike');
  assert.deepEqual(network.ride,sanitizeRideDisplay({...loadout,kind:'scooter',pitch:world.getRideDisplay().pitch}));
  assert.equal(world.getAmbience().ride.kind,'scooter');
  assert.equal(countPointLights(),baselinePointLights);
  assert.equal(view.scene.getObjectByName('scooter').visible,true);
  world.setCameraMode('first');
  assert.equal(view.scene.getObjectByName('scooter').visible,false);
  assert.equal(view.camera.getObjectByName('first-person-bike-handlebars').visible,true);
  const saved=world.getTravelState();
  assert.ok(await world.restore(saved));
  assert.equal(world.getRideDisplay().kind,'scooter');
  assert.equal(world.getTravelState().mobility.speed,0);
  world.setVehicleLoadout(null);
  assert.ok(await world.restore(saved));
  assert.equal(world.getRideDisplay().kind,'bike');
  assert.ok(await world.restore({...start,mobility:{...saved.mobility,vehicleKind:undefined}}));
  assert.equal(world.getRideDisplay().kind,'bike');
});

test('all 24 vehicles mount, move, dismount and release with zero added PointLights',async t=>{
  const view=await fixture(t);
  const {world}=view;
  const start={x:18,z:105,yaw:0};
  const pointLights=()=>{let count=0;view.scene.traverse(node=>{if(node.isPointLight)count++;});return count;};
  const baseline=pointLights();
  const ids=Object.keys(VEHICLE_CATALOG);
  const legacyResources=[];
  assert.equal(ids.length,24);
  for(const id of ids){
    const legacy=id==='bike'||id==='scooter';
    const selected={modelId:id};
    assert.ok(await world.restore(start),id);
    world.setVehicleLoadout(null);
    if(!legacy){
      assert.equal(view.scene.getObjectByName(id),undefined,id);
      assert.equal(world.requestVehicleMount(id,{fromDock:true}).reason,'vehicle-unavailable',id);
    }
    assert.deepEqual(world.canMountVehicle(id,selected),{accepted:true},id);
    if(!legacy)assert.equal(view.scene.getObjectByName(id),undefined,`${id}: preview allocates no model`);
    assert.equal(world.setVehicleLoadout(selected).modelId,id);
    assert.equal(world.requestVehicleMount(id,{fromDock:true}).accepted,true,id);
    const model=view.scene.getObjectByName(id==='bike'?'shared-bike':id);
    assert.ok(model?.parent,id);
    assert.equal(world.getRideDisplay().kind,id);
    assert.equal(world.getTravelState().mobility.vehicleKind,id);
    assert.equal(pointLights(),baseline,id);
    const resources=new Set(),released=new Set();
    model.traverse(node=>{
      if(node.geometry)resources.add(node.geometry);
      if(node.material&&!Array.isArray(node.material))resources.add(node.material);
    });
    assert.ok(resources.size>0,id);
    for(const resource of resources)resource.addEventListener('dispose',()=>released.add(resource));
    if(legacy)legacyResources.push({id,released,resources});
    if(!legacy){
      world.update(.003,forward,false,1);
      assert.equal(world.getDeliveryEvidence().dtMs,0,id);
      world.update(.006,forward,false,1);
      assert.equal(world.getDeliveryEvidence().dtMs,FIXED_PHYSICS_STEP*1000,id);
    }
    for(let i=0;i<18;i++)world.update(.05,forward,false);
    const moved=world.getTravelState();
    assert.equal(moved.mobility.mode,'ride',id);
    assert.ok(moved.z<start.z-.25&&moved.mobility.speed>0,id);
    assert.equal(world.requestVehicleMount('bike').reason,'already-riding',id);
    assert.ok(world.requestBikeDismount(),id);
    for(let i=0;i<60&&world.getTravelState().mobility.mode==='stopping';i++)world.update(.05,{},false);
    assert.equal(world.getTravelState().mobility.mode,'walk',id);
    assert.equal(world.getRideDisplay(),null,id);
    assert.equal(pointLights(),baseline,id);
    if(!legacy){
      assert.ok(model.parent,`${id}: parked model stays in the world`);
      assert.equal(released.size,0,id);
      assert.equal(world.getStreetPlayState().candidate?.vehicleKind,id);
      assert.equal(world.requestVehicleMount(id).accepted,true,id);
      assert.equal(view.scene.getObjectByName(id),model,id);
      assert.ok(await world.restore(moved),id);
      assert.equal(model.parent,null,id);
      assert.deepEqual(released,resources,id);
      assert.equal(world.getTravelState().mobility.speed,0,id);
      const restored=view.scene.getObjectByName(id);
      assert.ok(restored&&restored!==model,id);
    }
  }
  const model=view.scene.getObjectByName(ids.at(-1));
  const geometry=model.getObjectByProperty('isMesh',true).geometry;
  let disposed=false;
  geometry.addEventListener('dispose',()=>{disposed=true;});
  world.dispose();
  assert.ok(disposed&&model.parent===null);
  for(const {id,released,resources} of legacyResources)assert.deepEqual(released,resources,id);
});

test('universal road access uses class at mount and width at the moving footprint',async t=>{
  const roadAt=(id,x,z,end,width,roadClass)=>({
    ...road(id,x,z,end),width,roadClass,sourceTags:{},
  });
  const {world}=await fixture(t,{extraRoads:[
    roadAt('wide',122,78,119,9,'avenue'),
    roadAt('narrow',122,50,78,1.7,'avenue'),
    roadAt('street',56,12,45,6,'street'),
  ]});
  const loadout={modelId:'micro-ev'};
  world.setVehicleLoadout(loadout);
  assert.ok(await world.restore({x:56,z:30,yaw:0}));
  assert.deepEqual(world.canMountVehicle('micro-ev'),{accepted:false,reason:'road-class'});
  assert.equal(world.requestVehicleMount('micro-ev',{fromDock:true}).reason,'road-class');
  assert.ok(await world.restore({x:122,z:65,yaw:0}));
  assert.deepEqual(world.canMountVehicle('micro-ev'),{accepted:false,reason:'corridor-too-narrow'});
  assert.ok(await world.restore({x:122,z:100,yaw:0}));
  assert.equal(world.requestVehicleMount('micro-ev',{fromDock:true}).accepted,true);
  for(let i=0;i<100;i++)world.update(.05,forward,false);
  const stopped=world.getTravelState();
  assert.equal(stopped.mobility.stopReason,'corridor-too-narrow');
  assert.equal(stopped.mobility.speed,0);
  assert.ok(stopped.z>=78+VEHICLE_CATALOG['micro-ev'].dimensions.length/2-1e-5&&stopped.z<81,stopped.z);
  assert.equal(world.requestBikeDismount(),true);
});

test('all four chassis publish live ride audio context and clear it on dismount',async t=>{
  const {world}=await fixture(t);
  const vehicles={
    skateboard:'human-light',scooter:'powered-two-wheel',
    'cargo-trike':'cargo-trike','micro-ev':'urban-four-wheel',
  };
  for(const [kind,chassis] of Object.entries(vehicles)){
    assert.ok(await world.restore({x:18,z:105,yaw:0}));
    world.setVehicleLoadout(kind==='scooter'?loadout:{modelId:kind});
    assert.equal(world.requestVehicleMount(kind,{fromDock:true}).accepted,true);
    for(let i=0;i<8;i++)world.update(.05,forward,false);
    const {ride,bikeSpeed}=world.getAmbience();
    assert.deepEqual({kind:ride.kind,chassis:ride.chassis,reversing:ride.reversing,cargoWeightKg:ride.cargoWeightKg},
      {kind,chassis,reversing:false,cargoWeightKg:0});
    assert.ok(ride.speed>0,kind);
    assert.equal(ride.speed,bikeSpeed);
    assert.equal(ride.throttle,1);
    assert.equal(ride.brake,false);
    if(kind==='scooter')assert.equal(ride.horn,loadout.horn);
    world.update(.05,{forward:-1},false);
    assert.equal(world.getAmbience().ride.brake,true);
    assert.equal(world.getAmbience().ride.reversing,false);
    assert.ok(world.requestBikeDismount());
    for(let i=0;i<60&&world.getTravelState().mobility.mode==='stopping';i++)world.update(.05,{},false);
    assert.equal(world.getAmbience().ride,null);
  }
});

test('four-wheel cruise follows from farther back with a shallow, roof-clearing sightline',async t=>{
  const view=await fixture(t);
  const {world}=view;
  const start={x:18,z:105,yaw:0,pitch:-.12};
  async function mount(kind){
    assert.ok(await world.restore(start));
    world.setVehicleLoadout({modelId:kind});
    assert.equal(world.requestVehicleMount(kind,{fromDock:true}).accepted,true);
    for(let i=0;i<15;i++)world.update(.05,forward,false);
    world.render();
  }
  const direction=()=>view.camera.getWorldDirection(new Vector3());
  await mount('bike');
  const bike=view.scene.getObjectByName('shared-bike').getWorldPosition(new Vector3());
  const distanceBehind=vehicle=>view.camera.position.z-vehicle.z;
  const bikeDistance=distanceBehind(bike);
  for(const kind of ['micro-ev','changsha-taxi','food-van']){
    await mount(kind);
    const vehicle=view.scene.getObjectByName(kind).getWorldPosition(new Vector3());
    const {height,length}=VEHICLE_CATALOG[kind].dimensions;
    const {position}=view.camera;
    const facing=direction();
    assert.ok(distanceBehind(vehicle)>bikeDistance+.7,kind);
    assert.ok(distanceBehind(vehicle)>length/2,kind);
    assert.ok(Math.abs(facing.y)<.15,kind);
    const front=vehicle.z-length/2;
    const viewAtFront=position.y+facing.y*(front-position.z)/facing.z;
    assert.ok(viewAtFront>vehicle.y+height+.1,kind);
  }
  const before=direction();
  world.update(.05,{yawDelta:.42},false);
  const turn=before.angleTo(direction());
  assert.ok(turn>.04&&turn<.23,turn);
  for(let i=0;i<12;i++)world.update(.05,{},false);
  assert.ok(before.angleTo(direction())>.38);
});

test('chassis sound layers respond to load and reverse and release every vehicle node',()=>{
  const nodes=[];
  const param=()=>({
    value:0,setTargetAtTime(value){this.value=value;},setValueAtTime(value){this.value=value;},
    linearRampToValueAtTime(){},cancelScheduledValues(){},
  });
  function node(kind){
    const voice={kind,gain:param(),frequency:param(),Q:param(),
      connect(target){this.target=target;return target;},disconnect(){this.target=null;},start(){},stop(){}};
    nodes.push(voice);
    return voice;
  }
  const context={currentTime:0,sampleRate:100,destination:{},
    createBuffer:(channels,length)=>({numberOfChannels:channels,length,getChannelData:()=>new Float32Array(length)}),
    createGain:()=>node('gain'),createBiquadFilter:()=>node('filter'),
    createBufferSource:()=>node('noise'),createOscillator:()=>node('motor'),
  };
  const graph=createAmbienceGraph(context,{soundscape:false,layers:{}});
  graph.setRunning(true);
  const base=graph.evidence().soundscape.nodes;
  const ride=(chassis,data={})=>graph.update({}, {ride:{chassis,speed:5,throttle:1,...data}});
  const tones=[],tireFilters=[];
  for(const chassis of ['human-light','powered-two-wheel','cargo-trike','urban-four-wheel']){
    const start=nodes.length;
    ride(chassis);
    const created=nodes.slice(start);
    const motor=created.find(voice=>voice.kind==='motor');
    tireFilters.push(created.find(voice=>voice.kind==='filter').frequency.value);
    if(chassis==='human-light')assert.equal(motor,undefined);
    else tones.push(motor.frequency.value);
    if(chassis==='cargo-trike'){
      const unloaded={hz:motor.frequency.value,gain:motor.target.gain.value};
      ride(chassis,{cargoWeightKg:180});
      assert.ok(motor.frequency.value<unloaded.hz&&motor.target.gain.value>unloaded.gain);
    }
    if(chassis==='urban-four-wheel'){
      const before=nodes.length;
      ride(chassis,{reversing:true});
      const cue=nodes[before];
      assert.equal(cue.frequency.value,720);
      assert.equal(cue.target.target,motor.target.target);
      cue.onended();
      ride(chassis,{reversing:true});
      assert.equal(nodes.length,before+2);
      context.currentTime=1;
      ride(chassis,{reversing:true});
      assert.equal(nodes.length,before+4);
      ride(chassis,{reversing:false});
      assert.ok(nodes.slice(before).every(voice=>!voice.target));
      ride(chassis,{reversing:true});
      assert.equal(nodes.length,before+4);
    }
    graph.silence();
    assert.equal(graph.evidence().soundscape.nodes,base);
    assert.ok(nodes.slice(start).every(voice=>!voice.target));
  }
  assert.equal(new Set(tireFilters).size,4);
  assert.ok(tones[1]<tones[2]&&tones[2]<tones[0],tones);
  ride('urban-four-wheel',{reversing:true});
  graph.dispose();
  assert.equal(graph.evidence().soundscape.nodes,0);
  assert.ok(nodes.every(voice=>!voice.target));
});
