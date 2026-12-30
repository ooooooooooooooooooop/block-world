import assert from 'node:assert/strict';
import test from 'node:test';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {bikeBodyPoints,BIKE_BODY,traceBike} from '../src/bike-motion.mjs';
import {createBikeModel} from '../src/bike-model.mjs';
import {makeBlockPerson} from '../src/character.mjs';
import {createAmbienceGraph} from '../src/city-audio.mjs';
import {sweepActors} from '../src/actor-motion.mjs';
import {createWorld,hitsBuilding,segmentHitsFurniture} from '../src/world.mjs';

test('18 m/s swept bike stops before a 2 cm rail, a wall or an NPC',()=>{
  const position={x:0,y:0,z:0}, target={x:0,z:-.90};
  const rail={x:0,z:-1.35,halfX:2,halfZ:.01,minY:0,maxY:1};
  const wall={polygon:[[-2,-1.34],[2,-1.34],[2,-1.36],[-2,-1.36]],minY:0,maxY:3};
  const npc={id:'npc',x:0,y:0,z:-1.70};
  for(const blocked of [
    (from,to)=>segmentHitsFurniture({furniture:[rail]},from,to,null,BIKE_BODY),
    (_,to)=>hitsBuilding(wall,to.x,to.z,to.y,BIKE_BODY),
    (from,to)=>sweepActors(from,to,[npc])
  ]){
    const trace=traceBike(position,target,{probe(from,to){
      assert.ok(Math.hypot(to.x-from.x,to.z-from.z)<=.14);
      return bikeBodyPoints(to,0).some((end,i)=>blocked(bikeBodyPoints(from,0)[i],end))?{reason:'contact'}:{y:0};
    }});
    assert.equal(trace.reason,'contact');
    assert.ok(trace.distance<.90&&trace.distance>0);
  }
  const occupied=bikeBodyPoints(position,0);
  assert.ok(sweepActors({x:0,y:0,z:-2},{x:0,y:0,z:-1},occupied));
  assert.equal(sweepActors({x:0,y:3,z:-2},{x:0,y:3,z:-1},occupied),null);
});

test('bike instance batches rotate on distance and illuminate without lights or shadows',t=>{
  const model=createBikeModel();t.after(model.dispose);
  const visibleMeshes=[],lights=[];
  model.root.traverse(object=>{if(object.isMesh&&object.visible)visibleMeshes.push(object);if(object.isPointLight)lights.push(object);});
  assert.equal(visibleMeshes.length,2);
  assert.equal(lights.length,0);
  assert.ok(visibleMeshes.every(object=>object.isInstancedMesh&&!object.castShadow&&object.geometry.groups.length===6));
  const [parts,lamps]=visibleMeshes;
  assert.equal(Array.isArray(parts.material),false);
  const before=parts.instanceMatrix.array.slice(), day=lamps.material.color.r;
  model.update({distance:1,steer:.3,lean:.1,nightWeight:1});
  assert.notDeepEqual(parts.instanceMatrix.array,before);
  assert.ok(lamps.material.color.r>day);
  assert.equal(model.root.rotation.z,.1);
  t.diagnostic('2 single-material instance batches, 0 PointLights');
});

test('cycling pose pedals and resets all altered axes on exit',()=>{
  const person=makeBlockPerson();
  person.pose({mode:'bike',phase:0,steer:.3});
  assert.notEqual(person.legs[0].rotation.x,person.legs[1].rotation.x);
  assert.ok(person.arms.every(arm=>arm.rotation.y!==0&&arm.rotation.x!==0));
  person.pose({mode:'idle',dt:.001});
  for(const bone of [...person.arms,...person.legs])assert.deepEqual(bone.rotation.toArray().slice(0,3).map(v=>v||0),[0,0,0]);
});

function audioFixture(){
  const nodes=[];
  function node(kind){
    const param=()=>({value:0,setValueAtTime(v){this.value=v;},setTargetAtTime(v){this.value=v;},
      linearRampToValueAtTime(v){this.value=v;},exponentialRampToValueAtTime(v){this.value=v;},cancelScheduledValues(){}});
    const item={kind,gain:param(),frequency:param(),Q:param(),start(){},stop(time){this.stopped=time??true;},
      connect(target){this.target=target;return target;},disconnect(){this.disconnected=true;}};
    nodes.push(item);return item;
  }
  return {nodes,currentTime:0,sampleRate:100,destination:{},
    createBuffer:(channels,length)=>({numberOfChannels:channels,length,getChannelData:()=>new Float32Array(length)}),
    createGain:()=>node('gain'),createBiquadFilter:()=>node('filter'),
    createBufferSource:()=>node('noise'),createOscillator:()=>node('oscillator')};
}
test('bell and rolling nodes share ambience control and release on silence/dispose',()=>{
  const context=audioFixture(), graph=createAmbienceGraph(context,{soundscape:false});
  graph.setRunning(true);
  const baseline=context.nodes.length;
  graph.update({}, {bikeSpeed:18});
  const [noise,filter,gain]=context.nodes.slice(baseline);
  assert.equal(filter.frequency.value,1320);assert.equal(gain.gain.value,.026);
  assert.equal(graph.ringBikeBell(),true);assert.equal(graph.ringBikeBell(),false);
  const tones=context.nodes.filter(node=>node.kind==='oscillator');
  assert.deepEqual(tones.map(node=>node.frequency.value),[1250,1900]);
  assert.equal(gain.target.target.target,context.destination);
  assert.equal(tones[0].target.target.target,context.destination);
  graph.update({}, {bikeSpeed:.2});
  assert.equal(gain.gain.value,0);noise.onended();assert.equal(noise.disconnected,true);
  graph.silence();assert.ok(tones.every(tone=>tone.disconnected));
  assert.equal(graph.ringBikeBell(),false);
  graph.setRunning(false);graph.dispose();assert.equal(graph.ringBikeBell(),false);
});

function testRenderer(){
  return {shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    render(){},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){}};
}
test('failed streaming stops all travel at loaded support and retries after backoff or reconnect',async t=>{
  const gradient={addColorStop(){}};
  const drawing=new Proxy({}, {get:(object,key)=>object[key]??(()=>gradient)});
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{delete globalThis.document;});
  const connection={onLine:true};
  t.mock.getter(globalThis,'navigator',()=>connection);
  const realNow=performance.now.bind(performance);
  let elapsed=0,requests=0,available=false;
  t.mock.method(performance,'now',()=>realNow()+elapsed);
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const tile=(iz,points)=>({key:`0_${iz}`,ix:0,iz,terrain,roads:[
    {id:iz+1,kind:'residential',width:12,walkable:true,points},
  ]});
  t.mock.method(globalThis,'fetch',async ()=>{
    if(++requests===1)throw new DOMException('Connection aborted','AbortError');
    return available?{ok:true,json:async()=>tile(1,[[44,10,127],[44,10,246]])}:{ok:false,status:503};
  });
  const notices=[];
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})});
  const manifest={schemaVersion:1,chunkSize:128,start:{x:44,z:120},chunks:{
    '0_0':tile(0,[[44,10,12],[44,10,129]]),'0_1':'/ahead.json',
  }};
  const world=await createWorld({canvas,manifest,rendererFactory:testRenderer,sourceModelFactory,onNotice:notice=>notices.push(notice)});
  t.after(world.dispose);
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  const move=(input,count=160)=>{for(let i=0;i<count;i++)world.update(.05,input,false);return world.getState();};
  const start={...world.getState(),yaw:Math.PI},forward={forward:1};
  assert.equal(await world.restore(start),true);
  await settle();
  const walk=move(forward);
  const initialRequests=requests;
  assert.ok(initialRequests>=1);
  assert.equal(walk.blocked.code,'chunk-unavailable');
  assert.equal(walk.loading,false);
  assert.ok(walk.z>start.z&&walk.z<128&&world.getStandingSupport(walk));
  assert.equal(move(forward).z,walk.z);
  assert.equal(notices.length,1);
  elapsed+=2001;
  world.update(0,{});
  await settle();
  const afterBackoffRequests=requests;
  assert.equal(afterBackoffRequests,initialRequests+1);
  assert.equal(world.getState().loading,false);
  connection.onLine=false;
  elapsed+=4001;
  assert.ok(move({forward:-1},12).z<walk.z);
  assert.equal(requests,afterBackoffRequests);
  assert.equal(await world.restore(start),true);
  assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,true);
  const bike=move({...forward,run:true});
  assert.equal(bike.mobility.stopReason,'chunk-unavailable');
  assert.equal(bike.mobility.speed,0);
  assert.ok(bike.z>start.z&&bike.z<128&&Number.isFinite(world.getWalkingSurfaceAt(bike)));
  assert.equal(move(forward).z,bike.z);
  assert.equal(await world.restore(start),true);
  world.setRoute({reachable:true,points:[start,{x:44,y:start.y,z:134}]});
  world.setAutoWalk(true);
  const auto=move({});
  assert.equal(auto.blocked.code,'chunk-unavailable');
  assert.equal(auto.autoWalk,true);
  assert.ok(auto.z>=start.z&&auto.z<128&&world.getStandingSupport(auto));
  world.setPhotoMode(true);
  assert.equal(world.getState().photoMode,true);
  assert.equal(move({}).routeIndex,auto.routeIndex);
  assert.equal(world.getState().z,auto.z);
  world.setPhotoMode(false);
  connection.onLine=true;
  // Fail again while online so the explicit reconnect bypasses live backoff.
  world.update(0,{});
  await settle();
  const afterOnlineFailRequests=requests;
  assert.equal(afterOnlineFailRequests,afterBackoffRequests+1);
  available=true;
  world.retryStreaming();
  assert.equal(world.getState().loading,true,'explicit reconnect immediately starts loading during backoff');
  await settle();
  assert.equal(requests,afterOnlineFailRequests+1);
  assert.equal(world.pumpStreaming(),1);
  const resumed=move({});
  assert.ok(resumed.z>128);
  assert.equal(resumed.blocked,null);
  assert.equal(resumed.loading,false);
});
test('world mounts, brakes before a forbidden surface, dismounts and restores old and ride saves',async t=>{
  const originalDocument=globalThis.document;
  const gradient={addColorStop(){}};
  const drawing=new Proxy({}, {get:(object,key)=>object[key]??(()=>gradient)});
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{if(originalDocument)globalThis.document=originalDocument;else delete globalThis.document;});
  const road=(id,kind,endpoints,width=12)=>({id,kind,width,points:endpoints,walkable:true});
  const flat={size:128,resolution:17,heights:Array(289).fill(10)}, sidewalk={sidewalk:'both'};
  const manifest={schemaVersion:1,chunkSize:128,start:{x:44,z:108},chunks:{
    '0_0':{key:'0_0',ix:0,iz:0,terrain:flat,roads:[
      {...road(1,'residential',[[44,10,130],[44,10,38]]),sourceTags:sidewalk},
      road(2,'steps',[[44,10,38],[44,10,12]])
    ],water:[{id:'test-water',kind:'water',polygon:[[34,41],[38.1,41],[38.1,47],[34,47]],surface:{mode:'level',level:10.5}}]},
    '0_1':{key:'0_1',ix:0,iz:1,terrain:flat,roads:[
      {...road(3,'residential',[[44,10,126],[44,10,244]]),sourceTags:sidewalk},
      {...road(4,'cycleway',[[92,10,140],[92,10,250]],1.6),bridge:true,layer:1}
    ],water:[{id:'test-stream',kind:'water',polygon:[[88,218],[96,218],[96,224],[88,224]],surface:{mode:'level',level:8}}]}
  }};
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})});
  const world=await createWorld({canvas,manifest,rendererFactory:testRenderer,sourceModelFactory});t.after(world.dispose);
  const original=world.getState();
  assert.equal(original.mobility.mode,'walk');
  assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,true,JSON.stringify(world.inspectBikeSite()));
  assert.equal(world.ringBikeBell(),true);assert.equal(world.ringBikeBell(),false);
  assert.equal(world.getInteractionCandidate(),null);
  assert.equal(world.getPlaceInteractionCandidate(),null);
  assert.equal(world.setPhotoMode(true),false);
  for(let i=0;i<200;i++)world.update(.05,{forward:1,run:true});
  const stopped=world.getState();
  assert.equal(stopped.mobility.speed,0,JSON.stringify({mobility:stopped.mobility,z:stopped.z}));
  assert.equal(stopped.mobility.stopReason,'ride-restricted');
  assert.ok(stopped.z>38&&stopped.z<42);
  assert.equal(stopped.distanceWalked,original.distanceWalked);
  assert.ok(stopped.mobility.distanceRidden>60);
  assert.equal(await world.restore(original),true);
  assert.equal(world.getState().mobility.mode,'walk');
  assert.equal(world.getState().mobility.distanceRidden,0);
  assert.equal(await world.restore({mobility:{distanceRidden:1000}}),false);
  assert.equal(world.getState().mobility.distanceRidden,1000);
  assert.equal(await world.restore({...original,mobility:{distanceRidden:999}}),true);
  assert.equal(world.getState().mobility.distanceRidden,999);
  assert.equal(await world.restore({...original,mobility:{...stopped.mobility,speed:18}}),true);
  assert.equal(world.getState().mobility.mode,'ride');
  assert.equal(world.getRideDisplay().kind,'bike');
  assert.equal(world.getState().mobility.speed,0);
  assert.equal(world.getState().mobility.distanceRidden,stopped.mobility.distanceRidden);
  assert.deepEqual(world.interact(),{found:false,vehicle:{accepted:true,mode:'walk',reason:null}});
  assert.equal(world.getRideDisplay(),null);
  world.update(.05,{jump:true});
  assert.equal(world.getState().y,world.getWalkingSurfaceAt(world.getState()));
  world.setCameraFov(70);world.setPhotoMode(true);world.setCameraFov(42);world.setPhotoMode(false);
  assert.equal(world.getState().cameraFov,70);

  assert.equal(await world.restore({...original,yaw:Math.PI}),true);
  assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,true);
  for(let i=0;i<100;i++)world.update(.05,{forward:1,run:true});
  const edge=world.getState();
  assert.equal(edge.mobility.stopReason,'chunk-loading');
  assert.equal(edge.mobility.speed,0);
  assert.ok(edge.z>125&&edge.z<128);
  assert.equal(world.pumpStreaming(),1);
  assert.equal(world.pumpStreaming(),0);
  for(let i=0;i<38;i++)world.update(.05,{forward:1});
  assert.ok(world.getState().z>128);

  assert.equal(await world.restore({x:44,z:25,y:10.15,yaw:0}),true);
  assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,false);

  assert.equal(await world.restore({x:38.65,z:44,y:10.15,yaw:0}),true);
  assert.equal(world.inspectBikeSite().reason,'ride-water');
  assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,false);

  assert.equal(await world.restore({x:92,z:230,y:10.15,yaw:0}),true);
  assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,true);
  for(let i=0;i<65;i++)world.update(.05,{forward:1});
  assert.ok(world.getState().z<218,'1.6 m bridge must remain rideable above water');
});

test('same-elevation forbidden road overrides rideable road regardless of order and bike stays excluded from ground raycasts',async t=>{
  const originalDocument=globalThis.document;
  const gradient={addColorStop(){}};
  const drawing=new Proxy({}, {get:(object,key)=>object[key]??(()=>gradient)});
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{if(originalDocument)globalThis.document=originalDocument;else delete globalThis.document;});
  const flat={size:128,resolution:17,heights:Array(289).fill(10)};
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})});
  const forbidden={id:10,kind:'residential',width:10,points:[[64,10,40],[64,10,90]],walkable:true,sourceTags:{bicycle:'no'}};
  const rideable={id:11,kind:'residential',width:10,points:[[64,10,40],[64,10,90]],walkable:true};
  const clearRoad={id:12,kind:'residential',width:10,points:[[32,10,40],[32,10,90]],walkable:true};
  for(const roads of [[forbidden,rideable,clearRoad],[rideable,forbidden,clearRoad]]){
    const manifest={schemaVersion:1,chunkSize:128,start:{x:64,z:64},chunks:{'0_0':{key:'0_0',ix:0,iz:0,terrain:flat,roads}}};
    const world=await createWorld({canvas,manifest,rendererFactory:testRenderer,sourceModelFactory});
    try{
      assert.equal(world.inspectBikeSite().reason,'ride-restricted');
      assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,false);
      assert.equal(await world.restore({x:32,z:64,y:10.15,yaw:0}),true);
      assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,true);
      const [contact]=world.getRenderGroundContacts({includePlayer:true});
      assert.ok(contact&&Math.abs(contact.delta)<.25,JSON.stringify(contact));
    }finally{world.dispose();}
  }
});
