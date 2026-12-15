import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createCharacterCreationSession} from '../src/character-creator-v2.mjs';
import {PRODUCTS,quoteProduct} from '../src/economy-catalog.mjs';
import {createEconomyState,economyResult,equip,purchase,readEconomyState} from '../src/economy-core.mjs';
import {PHONE_CATALOG,STARTER_PHONE_ID} from '../src/phone-catalog.mjs';
import {createSmartphoneOS} from '../src/smartphone-os.mjs';
import {createScooterSession} from '../src/scooter-session.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createWorld} from '../src/world.mjs';

const readData=path=>JSON.parse(readFileSync(new URL('../data/'+path,import.meta.url),'utf8'));

test('vehicle transactions recheck dealer proximity when a queued write is ready',async t=>{
  let atDealer=true;
  let releaseWrite;
  let operation=0;
  let databaseWrites=0;
  let snapshot={...createEconomyState(),balance:5000};
  const session=createScooterSession({
    world:{getState:()=>({mobility:{mode:'walk'}})},
    newOperationId:()=>`dealer:${++operation}`,
    getLocationContext:()=>({atDealer}),
    openStore:()=>({
      snapshot:()=>economyResult('ok',snapshot),
      purchase:request=>{
        databaseWrites++;
        const result=purchase(snapshot,request);
        if(result.ok)snapshot=result.snapshot;
        return result;
      },
      close(){},
    }),
  });
  t.after(()=>session.dispose());
  await session.initialize();
  const hold=new Promise(resolve=>{releaseWrite=resolve;});
  const earlierWrite=session.commit(async()=>{await hold;return economyResult('ok',snapshot);});
  const queuedPurchase=session.writeVehicle('purchase',{sku:'scooter'});
  atDealer=false;
  releaseWrite();
  await earlierWrite;
  assert.equal((await queuedPurchase).code,'dealer_required');
  assert.equal((await session.startTestDrive({vehicleId:'scooter'})).code,'dealer_required');
  assert.equal((await session.rentVehicle({vehicleId:'scooter',mode:'single-rent'})).code,'dealer_required');
  assert.equal((await session.tradeInVehicle({vehicleId:'scooter'})).code,'dealer_required');
  assert.equal((await session.select('bike')).code,'dealer_required');
  assert.equal((await session.writeVehicle('equipVehiclePart',{sku:'scooter-stock-paint'})).code,'dealer_required');
  assert.equal(databaseWrites,0);
  atDealer=true;
  assert.equal((await session.writeVehicle('purchase',{sku:'scooter'})).ok,true);
  assert.equal((await session.select('scooter')).ok,true);
  assert.equal(databaseWrites,1);
});

async function setupStreet(t,production=false){
  const drawing=new Proxy({}, {get:(target,key)=>target[key]??(()=>({addColorStop(){}}))});
  const previousDocument=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{globalThis.document=previousDocument;});
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const manifest={schemaVersion:1,chunkSize:128,start:{x:44,z:65},chunks:{
    '0_0':{key:'0_0',ix:0,iz:0,terrain,roads:[
      {id:1,kind:'pedestrian',width:14,walkable:true,points:[[44,10,12],[44,10,127]]},
    ]},
  }};
  const streetLifeCatalog={schemaVersion:1,spots:[{
    id:'test-dock',kind:'scooter-dock',interactionKind:'scooter-dock',x:47,z:95,yaw:Math.PI/2,
    width:3.65,depth:.95,label:'测试停放点',estimated:true,source:'curated-street-life-estimate',
    evidenceNote:'Synthetic test fixture',surface:'way/1',
  }]};
  const renderer={
    shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    render(){},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
  };
  const sourceModelFactory=options=>createSourceModelKit({...options,
    loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})});
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  const notices=[];
  const world=await createWorld({canvas,manifest,streetLifeCatalog,sourceModelFactory,
    ...(production?productionStreet():{}),
    rendererFactory:()=>renderer,onNotice:message=>notices.push(message)});
  t.after(world.dispose);
  return {world,notices};
}

function productionStreet(){
  const streetLifeCatalog=readData('street-life.json');
  const {buildingExteriors,...source}=readData('world-manifest.json');
  const docks=streetLifeCatalog.spots.filter(spot=>spot.kind==='scooter-dock');
  const keys=new Set(docks.map(({x,z})=>`${Math.floor(x/source.chunkSize)}_${Math.floor(z/source.chunkSize)}`));
  const chunks=Object.fromEntries([...keys].map(key=>[key,readData(source.chunks[key].slice(5))]));
  const areas=readData('public-areas.json');
  const areaChunks=Object.fromEntries([...keys].filter(key=>areas.chunks[key]).map(key=>[key,areas.chunks[key]]));
  const publicAreas={...areas,chunks:areaChunks,areaIds:[...new Set(Object.values(areaChunks).flat().map(area=>area.id))]};
  const environmentObjects=readData('environment-objects.json');
  environmentObjects.activeChunkKeys=[...keys].sort();
  environmentObjects.objects=environmentObjects.objects.filter(row=>keys.has(row.chunkKey));
  environmentObjects.byChunk=Object.fromEntries(Object.entries(environmentObjects.byChunk).filter(([key])=>keys.has(key)));
  for(const kind of ['tree','bench','lamp','guidepost'])
    environmentObjects.counts[kind]=environmentObjects.objects.filter(row=>row.kind===kind).length;
  return {manifest:{...source,chunks,start:{x:-2767,z:-25}},streetLifeCatalog,publicAreas,
    buildingSourceSha256:areas.sourceSha256,environmentObjects};
}

test('R and direct mounts need a nearby vehicle, with explicit handoff for a shop',async t=>{
  const {world,notices}=await setupStreet(t);
  assert.equal(world.getStreetPlayState().candidate,null);
  assert.deepEqual(world.requestBikeToggle(),{accepted:false,mode:'walk',reason:'vehicle-not-nearby'});
  assert.equal(world.requestVehicleMount('bike').accepted,false);
  assert.equal(world.getRideDisplay(),null);
  assert.match(notices.at(-1),/停放点或车行/);
  assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,true);
});

test('E scans a nearby dock and remounts the same vehicle at its parked location',async t=>{
  const {world}=await setupStreet(t);
  assert.equal(await world.restore({x:49.4,z:95,yaw:0}),true);
  const target=world.getStreetPlayState().candidate;
  assert.equal(target?.id,'test-dock',JSON.stringify(world.getStreetLifeSpots()));
  assert.equal(target.prompt,'按 E 扫码骑走');
  assert.equal(world.interact().vehicle.accepted,true);
  assert.equal(world.getState().mobility.vehicleKind,'scooter');
  for(let i=0;i<58;i++)world.update(.05,{forward:1},false);
  assert.equal(world.interact().vehicle.accepted,true);
  for(let i=0;i<32&&world.getState().mobility.mode!=='walk';i++)world.update(.05,{},false);
  assert.equal(world.getState().mobility.mode,'walk');
  const parked=world.getStreetPlayState().candidate;
  assert.equal(parked?.id,'parked-vehicle');
  assert.equal(parked.vehicleKind,'scooter');
  assert.ok(Math.hypot(parked.x-target.x,parked.z-target.z)>3);
  assert.equal(world.requestBikeToggle().accepted,true);
  const {x,z}=world.getState();
  assert.equal(Math.hypot(x-parked.x,z-parked.z),0);
});

test('authored racks expose a scan target and still honor dismount zones',async t=>{
  const {world}=await setupStreet(t,true);
  const {spots}=readData('street-life.json');
  for(const dock of spots.filter(spot=>spot.kind==='scooter-dock')){
    let mounted=false,candidates=0;
    for(let index=0;index<16&&!mounted;index++){
      const angle=dock.yaw+index*Math.PI/8;
      const x=dock.x+Math.sin(angle)*2.6,z=dock.z+Math.cos(angle)*2.6;
      if(!await world.restore({x,z})||world.getStreetPlayState().candidate?.id!==dock.id)continue;
      candidates++;
      mounted=world.interact().vehicle?.accepted===true;
    }
    assert.ok(mounted||candidates>0,`${dock.id}: no reachable scan target`);
    assert.equal(mounted,dock.id!=='taiping-dock',`${dock.id}: ${candidates} reachable approaches`);
  }
});

test('five independent purchases use their catalog prices and persist the equipped phone',()=>{
  const models=Object.values(PHONE_CATALOG).filter(model=>model.price>0);
  assert.equal(models.length,5);
  assert.equal(new Set(models.map(model=>model.axis)).size,5);
  const os=createSmartphoneOS();
  let state={...createEconomyState(),balance:models.reduce((sum,model)=>sum+model.price,0)};
  for(const model of models.toReversed()){
    const {id:sku,price,frameStyle}=model;
    assert.equal(PRODUCTS[sku].price,price);
    assert.equal(quoteProduct(sku,{hour:23,shopId:'wuyi-shop'}),price);
    assert.equal(equip(state,{sku,operationId:'unowned'}).code,'insufficient_stock');
    const order=purchase(state,{sku,quantity:1,expectedUnitPrice:price,operationId:`buy:${sku}`});
    assert.ok(order.ok);
    assert.equal(order.snapshot.balance,state.balance-price);
    assert.equal(purchase(order.snapshot,{sku,quantity:1,operationId:`repeat:${sku}`}).code,'already_owned');
    const selected=equip(order.snapshot,{sku,operationId:`equip:${sku}`});
    assert.ok(selected.ok);
    state=readEconomyState(structuredClone(selected.snapshot)).snapshot;
    os.switchPhone(state.equipment.phone);
    assert.equal(os.getState().phone.frameStyle,frameStyle);
  }
  assert.equal(state.balance,0);
  const basic=equip(state,{sku:STARTER_PHONE_ID,operationId:'back-to-basic'});
  assert.ok(basic.ok);
  os.switchPhone(basic.snapshot.equipment.phone);
  assert.equal(os.getState().phone.frameStyle,'plain');
});

test('legacy appearances keep their facial identity when opened as an existing save',()=>{
  const existing=createCharacterCreationSession({initial:'p1-1210000',isNewSave:false});
  for(const field of ['eyeShape','eyeSpacing','mouthShape','skinTone','faceShape']){
    assert.equal(existing.isLocked(field),true,field);
    assert.equal(existing.setOption(field,existing.identity[field]===0?1:0).ok,false,field);
  }
  assert.equal(existing.identity.eyeShape,1);
  assert.equal(existing.identity.eyeSpacing,2);
  assert.equal(existing.identity.mouthShape,1);
  const fresh=createCharacterCreationSession({isNewSave:true});
  assert.equal(fresh.setOption('eyeShape',1).ok,true);
});
