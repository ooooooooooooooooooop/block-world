import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createWorld} from '../src/world.mjs';
import {FISHING_CATCH_POOL} from '../src/fishing-catalog.mjs';
import {validateClientMessage} from '../src/room-protocol.mjs';

const read=name=>JSON.parse(readFileSync(new URL(`../data/${name}`,import.meta.url),'utf8'));
const catalog=read('street-life.json');
const spot=catalog.spots.find(node=>node.interactionKind==='river-fishing');
const {buildingExteriors,environmentObjects,...manifest}=read('world-manifest.json');
const {chunkSize}=manifest;
const key=`${Math.floor(spot.x/chunkSize)}_${Math.floor(spot.z/chunkSize)}`;
const areas=read('public-areas.json');
const start={x:spot.x+2.3,z:spot.z,yaw:spot.yaw};
const flush=()=>new Promise(resolve=>setImmediate(resolve));

async function setup(t,{dryShort=false,sample=0.9,onFishingAction}={}){
  const doc=globalThis.document, random=Math.random;
  const gradient={addColorStop(){}};
  const drawing=new Proxy({}, {get:(object,name)=>object[name]??(()=>gradient)});
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{globalThis.document=doc;});
  let roll=null;
  const window=new EventTarget();
  Object.assign(window,{innerWidth:800,innerHeight:600});
  const canvas={style:{},ownerDocument:{defaultView:window},width:800,height:600};
  const chunk=read(`chunks/${key}.json`);
  if(dryShort){
    const water=chunk.water.find(area=>area.sourceKey==='relation/8727387');
    (water.holes??=[]).push([[spot.x-9,spot.z-1],[spot.x-7,spot.z-1],[spot.x-7,spot.z+1],[spot.x-9,spot.z+1]]);
  }
  const calls=[],finds=[],cues=[];
  let scene,packet,onDisconnect;
  const rendererFactory=()=>({
    shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    render(root){if(root.isScene)scene=root;},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
  });
  let world;
  try{
    Math.random=()=>roll?.shift()??random();
    world=await createWorld({
      canvas,manifest:{...manifest,start,chunks:{[key]:chunk}},
      rendererFactory,visualDetails:{streetPresence:false},
      sourceModelFactory:options=>createSourceModelKit({...options,loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})}),
      streetLifeCatalog:catalog,buildingSourceSha256:areas.sourceSha256,
      publicAreas:{...areas,chunks:{[key]:areas.chunks[key]},areaIds:[...new Set(areas.chunks[key].map(area=>area.id))]},
      onStreetFind:(...args)=>finds.push(args),
      cityAudio:{playFishingCue:(...args)=>cues.push(args)},
      onFishingAction(method,request){
        calls.push({method,request});
        if(method==='beginFishingCast')roll=[0,sample,0.5];
        return onFishingAction?.(method,request)??{ok:true};
      },
    });
  }finally{Math.random=random;}
  t.after(world.dispose);
  assert.equal(await world.restore(start),true);
  assert.equal(world.getStreetPlayState().candidate?.id,spot.id);
  world.attachFriends(context=>{
    onDisconnect=context.onDisconnect;
    return {frame(_at,_origin,readState){packet=readState();},actors:()=>[],dispose(){}};
  });
  world.render();
  const renderCounts=()=>{
    let pointLights=0,fishingDraws=0;
    scene.traverse(node=>{if(node.isPointLight)pointLights++;});
    scene.getObjectByName('fishing-visuals').traverseVisible(node=>{
      if(node.isMesh||node.isLine)fishingDraws++;
    });
    if(scene.getObjectByName('city-water-local-ripples').visible)fishingDraws++;
    return {pointLights,fishingDraws};
  };
  return {world,window,calls,finds,cues,renderCounts,getPacket:()=>packet,disconnect:()=>onDisconnect()};
}

function advance(world,condition,limit){
  for(let i=0;i<limit&&!condition();i++)world.update(.1);
  assert.ok(condition());
}

test('cast samples the charged landing point, including water holes, before requesting bait',async t=>{
  const {world,calls,finds}=await setup(t,{dryShort:true});
  assert.equal(world.actStreetPlay('cast'),false);
  assert.equal(world.getStreetPlayState().river.castId,null);
  assert.deepEqual(calls,[]);
  assert.deepEqual(finds,[]);
  assert.equal(world.actStreetPlay('charge-start'),true);
  advance(world,()=>world.getStreetPlayState().river.rod.charge===1,13);
  assert.equal(world.actStreetPlay('cast'),true);
  const pending=world.getStreetPlayState().river;
  assert.equal(pending.pending,'beginFishingCast');
  assert.ok(Math.abs(Math.hypot(pending.water.x-spot.x,pending.water.z-spot.z)-16)<1e-9);
  assert.equal(world.actStreetPlay('cast'),false);
  await flush();
  assert.deepEqual(calls,[{method:'beginFishingCast',
    request:{castId:pending.castId,rodSku:'basic-rod',baitSku:'plain-bait'}}]);
  assert.equal(world.getStreetPlayState().river.castId,pending.castId);
  assert.equal(world.getStreetPlayState().river.phase,'casting');
});

test('fight lands one catch and sends the weighted species snapshot through the room protocol',async t=>{
  const index=FISHING_CATCH_POOL.findIndex(species=>species.id==='crayfish');
  const weight=entries=>entries.reduce((sum,species)=>sum+species.weight,0);
  const sample=(weight(FISHING_CATCH_POOL.slice(0,index))+.5)/weight(FISHING_CATCH_POOL);
  const {world,calls,finds,cues,renderCounts,getPacket}=await setup(t,{sample});
  const idle=renderCounts();
  assert.equal(idle.fishingDraws,0);
  assert.equal(world.setFishingLoadout({rodSku:'elastic-rod',baitSku:'quick-bait'}),true);
  assert.equal(world.actStreetPlay('cast'),true);
  await flush();
  const river=()=>world.getStreetPlayState().river;
  const castId=river().castId;
  advance(world,()=>river().phase==='biting',45);
  assert.equal(world.actStreetPlay('hook'),true);
  let reeling=false;
  advance(world,()=>{
    const state=river();
    if(state.phase!=='fighting')return true;
    if(state.rod.tension<=.42)reeling=true;
    if(state.rod.tension>=.58)reeling=false;
    world.actStreetPlay(reeling?'reel-start':'reel-stop');
    return false;
  },500);
  assert.equal(river().phase,'caught');
  assert.equal(river().catch.id,'crayfish');
  world.update(.1);
  world.render();
  assert.deepEqual(finds,[['catch','crayfish']]);
  assert.deepEqual([...new Set(cues.map(([cue])=>cue))],['cast','splash','bite','reel','catch']);
  assert.ok(renderCounts().fishingDraws>0);
  assert.equal(renderCounts().pointLights,idle.pointLights);
  const message=validateClientMessage({v:1,type:'state',seq:1,...getPacket()});
  assert.ok(message);
  assert.deepEqual(message.fishing,{phase:'caught',rodSku:'elastic-rod',bend:message.fishing.bend,
    tension:message.fishing.tension,castProgress:1,fishId:'crayfish',weightG:52});
  assert.equal(message.heldItem,'fish-trophy');
  assert.equal(world.actStreetPlay('hold'),true);
  assert.equal(world.getStreetPlayState().held.kind,'catch');
  assert.equal(world.actStreetPlay('keep'),true);
  assert.equal(world.actStreetPlay('release'),false);
  await flush();
  assert.deepEqual(calls.at(-1),{method:'keepCatch',request:{catchId:castId,
    speciesId:'crayfish',weightG:52,lengthCm:11}});
  assert.equal(world.getStreetPlayState().held,null);
  assert.deepEqual(renderCounts(),idle);
});

test('exit invalidates old receipts and riding, turning, blur and disconnect clear the rig',async t=>{
  let settleFirst;
  const first=new Promise(resolve=>{settleFirst=resolve;});
  let starts=0;
  const {world,window,calls,renderCounts,getPacket,disconnect}=await setup(t,{
    onFishingAction:method=>method==='beginFishingCast'&&++starts===1?first:{ok:true},
  });
  const idle=renderCounts();
  const river=()=>world.getStreetPlayState().river;
  assert.equal(world.actStreetPlay('cast'),true);
  const oldId=river().castId;
  await flush();
  assert.equal(world.actStreetPlay('exit'),true);
  assert.deepEqual(renderCounts(),idle);
  assert.equal(world.actStreetPlay('cast'),true);
  await flush();
  const newId=river().castId;
  assert.notEqual(oldId,newId);
  settleFirst({ok:true});
  await flush();
  assert.equal(river().castId,newId);
  assert.equal(river().phase,'casting');
  assert.ok(calls.some(({method,request})=>method==='releaseCatch'&&request.catchId===oldId));

  assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,true);
  assert.equal(world.getState().mobility.mode,'ride');
  world.render();
  assert.equal(getPacket().fishing,null);
  assert.equal(river().phase,'idle');
  assert.deepEqual(renderCounts(),idle);

  assert.equal(await world.restore(start),true);
  for(const cancel of [()=>world.update(.1,{yawDelta:Math.PI}),()=>window.dispatchEvent(new Event('blur')),disconnect]){
    assert.equal(world.actStreetPlay('charge-start'),true);
    assert.ok(renderCounts().fishingDraws>0);
    cancel();
    world.render();
    assert.equal(getPacket().fishing,null);
    assert.deepEqual(renderCounts(),idle);
    assert.equal(await world.restore(start),true);
  }
});

test('rejected or failed beginFishingCast clears fishingCast and resets river.phase from charging to idle',async t=>{
  const responses=[
    ()=>Promise.resolve(false),
    ()=>Promise.resolve({ok:false,error:'INSUFFICIENT_STOCK'}),
    ()=>Promise.reject(new Error('network-fail')),
  ];
  let attempt=0;
  const {world,renderCounts}=await setup(t,{
    onFishingAction:method=>method==='beginFishingCast'?responses[attempt++]():{ok:true},
  });
  const idle=renderCounts();
  const river=()=>world.getStreetPlayState().river;

  for(let i=0;i<responses.length;i++){
    assert.equal(world.actStreetPlay('charge-start'),true);
    advance(world,()=>river().rod?.charge>0.2,5);
    assert.equal(river().phase,'charging');
    assert.equal(world.actStreetPlay('cast'),true);
    assert.equal(river().pending,'beginFishingCast');
    await flush();
    await flush();
    assert.equal(river().phase,'idle');
    assert.equal(river().pending,null);
    assert.equal(river().castId,null);
    assert.equal(river().rod,null);
    assert.equal(river().spot?.id,spot.id);
    world.render();
    assert.deepEqual(renderCounts(),idle);
  }
});
