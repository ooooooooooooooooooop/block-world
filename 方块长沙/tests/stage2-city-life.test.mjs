import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { canRentAtPosition, findDealershipAtPosition, RENTAL_SHOPS } from '../src/rental-shop.mjs';
import { createDealershipShowcase, DEALERSHIP_LAYOUTS, getDeliveryBay } from '../src/dealership-world.mjs';
import { createTaxiRideSession } from '../src/taxi-ride-session.mjs';
import { quoteTaxiFare, TAXI_TIERS } from '../src/taxi-service.mjs';
import { vehicleSpec } from '../src/vehicle-contract.mjs';
import { createVehicleModel } from '../src/vehicle-models.mjs';
import { CHARACTER_V2_OPTIONS, createCharacterCreationSession } from '../src/character-creator-v2.mjs';
import { BARBER_SERVICES, BARBER_SHOP, FASHION_ITEMS, FASHION_SHOP, isNearServiceShop,
  quoteServiceTransaction } from '../src/fashion-barber.mjs';
import streetLife from '../data/street-life.json' with { type: 'json' };
import xiangjiangChunk from '../data/chunks/-4_1.json' with { type: 'json' };
import { createEconomyState } from '../src/economy-core.mjs';
import { openEconomyStore } from '../src/economy-store.mjs';
import { createScooterSession } from '../src/scooter-session.mjs';
import { commitCityLifeDebit, createEconomyUi } from '../src/economy-ui.mjs';
import { taxiRideControls } from '../src/game-hud.mjs';
import { createWorld, planTaxiRoadTrip } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { indexedDBFixture } from './delivery-ledger.test.mjs';

function observeDisposal(object) {
  const resources = new Set();
  object.traverse(node => {
    if (node.geometry) resources.add(node.geometry);
    if (node.material) for (const material of [node.material].flat()) resources.add(material);
    if (node.isInstancedMesh) resources.add(node);
  });
  const counts = new Map();
  for (const resource of resources) {
    counts.set(resource, 0);
    resource.addEventListener('dispose', () => counts.set(resource, counts.get(resource) + 1));
  }
  assert.ok(counts.size > 0);
  return expected => assert.ok([...counts.values()].every(count => count === expected));
}

function assertDomain(root, domain) {
  root.traverse(node => {
    assert.equal(node.userData.renderDomain, domain);
    assert.ok(!node.isPointLight);
  });
}

test('road integration dispatches upstream on a one-way carriageway and excludes a pedestrian shortcut', async () => {
  const road = (id, kind, points, nativeNodeIds, sourceTags={}) => ({id,kind,points,nativeNodeIds,sourceTags});
  const chunks=[{roads:[
    road('incoming','secondary',[[0,10,-50],[0,10,0]],[1,2],{oneway:'yes'}),
    road('outgoing','secondary',[[0,10,0],[80,10,0],[80,10,60]],[2,3,4],{oneway:'yes'}),
    road('foot-cut','footway',[[0,10,0],[80,10,60]],[2,4]),
  ]}];
  const trip=await planTaxiRoadTrip(chunks,{x:0,y:10,z:0},{x:80,z:60},{tier:'taxi'});
  assert.ok(trip);
  assert.equal(trip.roadClass,'avenue');
  assert.ok(trip.rideRoute.points.some(point=>point.x===80&&point.z===0));
  assert.ok(trip.pickupRoute[0].z<0);
  assert.deepEqual(trip.pickupRoute.at(-1),trip.rideRoute.points[0]);
  assert.equal(await planTaxiRoadTrip(chunks,{x:0,y:5,z:0},{x:80,z:60},{tier:'taxi'}),null);
});

test('offline ledger commits the same taxi bill once across connections and survives an aborted debit', async t => {
  const fixture=indexedDBFixture({legacy:{...createEconomyState(),balance:71}});
  const stores=[openEconomyStore(fixture),openEconomyStore(fixture)];
  t.after(()=>stores.forEach(store=>store.close()));
  const bill={operationId:'taxi:integration',kind:'taxi-fare',quote:()=>({
    ok:true,amount:12,label:'舒适快车',meta:{settlementId:'taxi:integration'},
  })};
  await stores[0].snapshot();
  fixture.beforeCommit(tx=>tx.abort());
  assert.equal((await commitCityLifeDebit(stores[0],bill,fixture.indexedDB)).ok,false);
  assert.equal(fixture.committed().balance,71);
  const results=await Promise.all(stores.map(store=>commitCityLifeDebit(store,bill,fixture.indexedDB)));
  assert.ok(results.every(result=>result.ok));
  const current=await stores[0].snapshot();
  assert.equal(current.snapshot.balance,59);
  assert.equal(current.snapshot.ledger.length,1);
  assert.equal(current.snapshot.ledger[0].meta.settlementId,bill.operationId);

  const clothing={operationId:'service:integration',kind:'appearance-service',quote:state=> {
    const item=FASHION_ITEMS.find(entry=>entry.id==='canvas-cap');
    const order=quoteServiceTransaction({shopId:FASHION_SHOP.id,itemId:item.id,playerPos:FASHION_SHOP,balance:state.balance});
    return order.ok?{...order,amount:order.priceYuan,label:item.name}:order;
  }};
  const purchase=await commitCityLifeDebit(stores[0],clothing,fixture.indexedDB);
  assert.ok(purchase.ok);
  assert.equal(purchase.effects[0].appearance.hat,1);
  assert.equal(purchase.snapshot.balance,0);
  assert.equal(purchase.snapshot.ledger.at(-1).kind,'appearance-service');
  const retry={...clothing,operationId:'service:second'};
  assert.equal((await commitCityLifeDebit(stores[0],retry,fixture.indexedDB)).code,'INSUFFICIENT_FUNDS');
  assert.equal(fixture.committed().balance,0);
  assert.equal(Object.hasOwn(fixture.committed().operations,retry.operationId),false);
});

test('street and phone taxi controls expose boarding, live meter, stopping and receipt retry', () => {
  assert.deepEqual(taxiRideControls({status:'boarding'}).buttons.map(({action,key})=>[action,key]),
    [['taxi-board',true],['taxi-cancel',false]]);
  const ride={status:'riding',fareYuan:12,distanceKm:2.48};
  assert.match(taxiRideControls(ride).line,/2\.48.*12/);
  assert.equal(taxiRideControls(ride).buttons[0].action,'taxi-exit');
  assert.equal(taxiRideControls({...ride,pullingOver:true}).buttons.length,0);
  const failed=taxiRideControls({...ride,settlement:{},error:'insufficient_funds'});
  assert.match(failed.line,/余额不足/);
  assert.equal(failed.buttons[0].action,'taxi-retry');
});

async function createCityLifeWorld(t, {shops = [], realChunks = {}, playerAppearance} = {}) {
  const gradient={addColorStop(){}};
  const drawing=new Proxy({}, {get:(object,key)=>object[key]??(()=>gradient)});
  const previousDocument=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document=previousDocument;
  });
  const size=1024;
  const terrain={size,resolution:17,heights:Array(289).fill(60)};
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  let renderScene,renderCamera;
  const rendererFactory=()=>({shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    render(scene,camera){renderScene=scene;renderCamera=camera;},setRenderTarget(){},clearDepth(){},
    setPixelRatio(){},setSize(){},dispose(){}});
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:async()=>({
    catalog:{models:[],sites:[]},dispose(){},
  })});
  const chunks={'0_0':{key:'0_0',ix:0,iz:0,terrain,roads:[]}};
  for(const [index,id] of shops.entries()){
    const bay=getDeliveryBay(id);
    const ix=Math.floor(bay.x/size), iz=Math.floor(bay.z/size), key=`${ix}_${iz}`;
    chunks[key]??={key,ix,iz,terrain,roads:[]};
    chunks[key].roads.push({id:index+1,kind:'primary',width:18,walkable:true,
      points:[[bay.x,60,bay.z-50],[bay.x,60,bay.z+35]]});
  }
  const manifest={schemaVersion:1,chunkSize:size,start:{x:100,y:60,z:100},chunks:{...chunks,...realChunks}};
  const world=await createWorld({canvas,manifest,rendererFactory,sourceModelFactory,playerAppearance,
    visualDetails:{traffic:false}});
  t.after(world.dispose);
  return {world,get scene(){return renderScene;},get camera(){return renderCamera;}};
}

test('createWorld owns the mutable showroom, delivery model and taxi cabin lifecycle', async t => {
  const city=await createCityLifeWorld(t,{shops:['taiping-rental']});
  const {world}=city;
  const bay=getDeliveryBay('taiping-rental');
  assert.ok(await world.restore({x:bay.x+7,y:60,z:bay.z-10}));
  world.render();
  const showcase=city.scene.getObjectByName('dealership-taiping-rental');
  assert.ok(showcase, JSON.stringify({player:world.getTravelState(), bay,
    slots:DEALERSHIP_LAYOUTS['taiping-rental'].slots.map(({x,z})=>({x,z,y:world.getWalkingSurfaceAt({x,z})}))}));
  const verifyDisposed=observeDisposal(showcase);
  assertDomain(showcase,'mutable-slot');
  assert.equal(Object.keys(world).includes('stageDealerVehicle'),false);
  assert.equal(world.stageDealerVehicle('taiping-rental','retro-moped'),true);
  const display=showcase.parent.children.find(child=>child!==showcase&&child.userData.renderDomain==='mutable-slot');
  assert.ok(display);
  assert.ok(Math.hypot(display.position.x-bay.x,display.position.z-bay.z)<=6);
  const loadout={modelId:'retro-moped'};
  world.setVehicleLoadout(loadout);
  assert.ok(world.canMountVehicle('retro-moped',loadout,'taiping-rental').accepted);
  assert.ok(world.requestVehicleMount('retro-moped',{fromDock:true,shopId:'taiping-rental'}).accepted);
  assert.equal(display.parent,null);
  assert.ok(await world.restore({x:bay.x+7,y:60,z:bay.z-10}));

  const session=world.openTaxiSession(async()=>({ok:true}));
  const start={x:bay.x,y:60,z:bay.z}, pickup={...start,z:start.z-10};
  assert.ok(session.requestRide({tier:'comfort',hour:12,balance:80,pickupRoute:[start,pickup],
    rideRoute:[pickup,{...pickup,z:pickup.z-60}]}).ok);
  while(session.snapshot().status!=='boarding')session.step(1/60);
  session.board();
  const view=session.getPassengerCameraState({roadBump:.02});
  world.syncTaxiPassenger(view,session.snapshot());
  world.update(1/60,{forward:1,jump:true});
  world.render();
  assert.equal(world.getTravelState().z,pickup.z);
  assert.equal(world.getAmbience().acousticEnclosure,view.cabinIsolation);
  assert.equal(city.camera.position.y,view.position.y);
  assert.equal(session.vehicleRoot.children.at(-1).visible,true);
  assert.equal(session.vehicleRoot.children[0].visible,false);
  world.syncTaxiPassenger(null);
  assert.equal(session.vehicleRoot.children.at(-1).visible,false);
  assert.ok(session.vehicleRoot.children.slice(0,-1).every(node=>node.visible));
  world.dispose();
  world.dispose();
  verifyDisposed(1);
  assert.equal(showcase.parent,null);
  assert.equal(display.parent,null);
});

test('Xiangjiang authorizes purchase, test drive, rental and pickup of each luxury model', async t => {
  const [wuyi,xiangjiang,taiping]=RENTAL_SHOPS;
  const city=await createCityLifeWorld(t,{realChunks:{[xiangjiangChunk.key]:xiangjiangChunk}});
  const {world}=city;
  const layout=DEALERSHIP_LAYOUTS[xiangjiang.id];
  const exhibit=layout.slots.find(slot=>slot.kind==='luxury-sedan');
  const {x,z}=exhibit;
  const position={x,z};
  assert.ok(await world.restore(position));
  world.render();
  const showcase=city.scene.getObjectByName('dealership-xiangjiang-rental');
  assert.ok(showcase?.getObjectByName('luxury-sedan'));
  const dealerAtPlayer=kind=>world.findDealership(kind);
  const dealerWorld=Object.create(world,{
    canMountVehicle:{value:(kind,loadout)=>{
      const shop=dealerAtPlayer(kind);
      return shop&&world.canMountVehicle(kind,loadout,shop.id);
    }},
    requestVehicleMount:{value:kind=>{
      const shop=dealerAtPlayer(kind);
      return shop ? world.requestVehicleMount(kind,{fromDock:true,shopId:shop.id}) : {accepted:false};
    }},
  });
  let id=0;
  for(const kind of ['luxury-sedan','luxury-suv','hardcore-g','supercar']){
    for(const wrongShop of [wuyi,taiping]){
      const wrongPosition={...wrongShop,y:60};
      const onShopLevel=shop=>shop===wrongShop;
      assert.equal(findDealershipAtPosition(undefined,wrongPosition,DEALERSHIP_LAYOUTS,onShopLevel),wrongShop);
      assert.equal(findDealershipAtPosition(kind,wrongPosition,DEALERSHIP_LAYOUTS,onShopLevel),null);
      assert.equal(canRentAtPosition(kind,wrongShop).ok,false);
      assert.equal(world.stageDealerVehicle(wrongShop.id,kind),false);
      assert.equal(world.canMountVehicle(kind,{modelId:kind},wrongShop.id).accepted,false);
    }
    for(const mode of ['test-drive','single-rent','purchase']){
      assert.ok(await world.restore(position));
      const shop=dealerAtPlayer(kind);
      assert.equal(shop,xiangjiang,`${kind}: ${mode}`);
      assert.equal(canRentAtPosition(kind,position).shop,shop);
      const {price}=vehicleSpec(kind);
      const fixture=indexedDBFixture({legacy:{...createEconomyState(),balance:price}});
      const session=createScooterSession({
        world:dealerWorld,openStore:options=>openEconomyStore({...fixture,...options}),
        newOperationId:()=>`luxury-${++id}`,getLocationContext:()=>({atDealer:Boolean(dealerAtPlayer())}),
      });
      try {
        const result=await (mode==='purchase' ? session.writeVehicle('purchase',{sku:kind})
          : mode==='test-drive' ? session.startTestDrive({vehicleId:kind}) : session.rentVehicle({vehicleId:kind,mode}));
        assert.ok(result.ok,`${kind}: ${mode}: ${result.code}`);
        assert.ok((await session.select(kind,{restore:true})).ok);
        assert.ok(world.stageDealerVehicle(shop.id,kind,session.entitlement(kind).loadout),`${kind}: staged`);
        const pickup=await session.toggleVehicle();
        assert.ok(pickup.accepted,`${kind}: ${mode}: ${pickup.code??pickup.reason}`);
        assert.equal(world.getTravelState().mobility.vehicleKind,kind);
      } finally {
        session.dispose();
      }
    }
  }
});

test('world avatar renders and releases v2 hair and fashion on the same player rig', async t => {
  const oldSave={hairStyle:4,hairColor:2,shirtColor:2,eyeSpacing:1};
  const city=await createCityLifeWorld(t,{playerAppearance:oldSave});
  const {world}=city;
  world.render();
  const root=city.scene.getObjectByName('block-person-player');
  const head=root.getObjectByName('head');
  const cameraProp=root.getObjectByName('travel-camera');
  assert.ok(root.getObjectByName('hair-bun'));
  assert.equal(root.getObjectByName('eye-white').position.x,-.038);
  const lightCount=()=>{
    let count=0;
    city.scene.traverse(node=>{if(node.isPointLight)count++;});
    return count;
  };
  const initialLights=lightCount();
  const cut={schemaVersion:2,hairStyle:9,hairColor:8,shirtColor:3,top:5,bottoms:2,
    glasses:3,backpack:2,hat:1,shoes:1,earrings:1};
  assert.equal(world.setPlayerAppearance(cut),true);
  assert.equal(world.setPlayerAppearance({...cut}),false);
  const named=part=>root.getObjectByName(`appearance-v2-${part}`);
  for(const part of ['hair-9','top','bottoms','glasses','backpack','hat','shoes','earrings']){
    assert.ok(named(part)?.isMesh,part);
  }
  assert.equal(named('hair-9').material.color.getHex(),0xaf5530);
  assert.equal(root.getObjectByName('hair-fringe').visible,false);
  assert.equal(root.getObjectByName('shirt-body').material.color.getHex(),0x8e81b0);
  assert.equal(root.getObjectByName('head'),head);
  assert.equal(root.getObjectByName('travel-camera'),cameraProp);
  assert.equal(lightCount(),initialLights);

  const firstMeshes=[];
  root.traverse(node=>{if(node.name.startsWith('appearance-v2-'))firstMeshes.push(node);});
  const checks=firstMeshes.map(({geometry})=>observeDisposal({traverse:visit=>visit({geometry})}));
  checks.push(observeDisposal(named('earrings')));
  assert.equal(world.setPlayerAppearance(oldSave),true);
  checks.forEach(verify=>verify(1));
  assert.ok(firstMeshes.every(mesh=>mesh.parent===null));
  assert.ok(root.getObjectByName('hair-bun').visible);
  assert.equal(root.getObjectByName('hair-cap').material.color.getHex(),0x65452f);
  assert.equal(world.setPlayerAppearance({...cut,hairStyle:15,hairColor:11,backpack:3}),true);
  assert.equal(named('hair-15').material.color.getHex(),0x965964);
  assert.equal(lightCount(),initialLights);
  const verify=observeDisposal(root);
  world.dispose();
  world.dispose();
  verify(1);
  checks.forEach(check=>check(1));
  assert.equal(world.setPlayerAppearance(cut),false);
});

test('three rental anchors supply distinct physical display slots and one delivery bay each', () => {
  assert.equal(Object.keys(DEALERSHIP_LAYOUTS).length, 3);
  assert.equal(getDeliveryBay('unknown'), null);
  for (const shop of RENTAL_SHOPS) {
    const { slots } = DEALERSHIP_LAYOUTS[shop.id];
    const bay = getDeliveryBay(shop.id);
    assert.ok(slots.length >= 2 && slots.length <= 3);
    assert.equal(new Set([...slots, bay].map(({ x, z }) => `${x},${z}`)).size, slots.length + 1);
    for (const point of [...slots, bay]) {
      assert.equal(point.anchorId, shop.anchorId);
      assert.equal(point.estimated, true);
      assert.ok(Number.isFinite(point.yaw));
      assert.ok(Math.hypot(point.x - shop.x, point.z - shop.z) <= shop.radiusMeters);
    }
    const showcase = createDealershipShowcase(THREE, { shopId: shop.id, heightAt: () => 5 });
    assertDomain(showcase.root, 'mutable-slot');
    assert.equal(showcase.getDeliveryBay().y, 5);
    assert.equal(showcase.root.children.filter(node => node.isGroup).length, slots.length);
    showcase.dispose();
  }
});

test('live display swaps preserve the mount and release the model and showroom resources exactly once', () => {
  const scene = new THREE.Scene();
  const showcase = createDealershipShowcase(THREE, { createVehicleModel, shopId: 'wuyi-rental',
    displayKinds: ['micro-ev'] });
  scene.add(showcase.root);
  const old = showcase.root.getObjectByName('micro-ev');
  const oldPosition = old.position.clone();
  const oldYaw = old.rotation.y;
  const oldDisposal = observeDisposal(old);
  assert.throws(() => showcase.swapDisplayVehicle(0, 'unknown'), RangeError);
  oldDisposal(0);
  const replacement = showcase.swapDisplayVehicle(0, 'hybrid-sedan');
  assert.equal(replacement.parent, showcase.root);
  assert.ok(replacement.position.equals(oldPosition));
  assert.equal(replacement.rotation.y, oldYaw);
  assert.equal(old.parent, null);
  oldDisposal(1);
  assertDomain(showcase.root, 'mutable-slot');
  const remainingDisposal = observeDisposal(showcase.root);
  showcase.dispose();
  showcase.dispose();
  oldDisposal(1);
  remainingDisposal(1);
  assert.equal(showcase.root.parent, null);
  assert.equal(showcase.root.children.length, 0);
  assert.throws(() => showcase.swapDisplayVehicle(0, 'micro-ev'));
});

const p = (x, z, y = 0) => ({ x, y, z });
const trip = {
  hour: 12, balance: 100, roadClass: 'street',
  pickupRoute: [p(-30, 0), p(-30, 20), p(0, 20)],
  rideRoute: { reachable: true, points: [p(0, 20), p(1200, 20), p(1200, -1780)] },
};

function tickUntil(session, target, dt = 0.1) {
  for (let i = 0; i < 1000 && session.snapshot().status !== target; i++) session.step(dt);
  assert.equal(session.snapshot().status, target);
}

test('taxi drives the junction route and meters only the traveled passenger route', async () => {
  const scene = new THREE.Scene();
  const debits = [];
  const session = createTaxiRideSession({ scene, onSettle: receipt => { debits.push(receipt); } });
  assert.equal(session.snapshot().status, 'idle');
  assert.equal(session.requestRide({ ...trip, method: 'hail' }).ride.status, 'dispatching');
  assert.equal(session.vehicleRoot.parent, scene);
  assertDomain(session.vehicleRoot, 'dynamic-entity');
  const disposal = observeDisposal(session.vehicleRoot);
  tickUntil(session, 'arriving');
  session.step(1);
  assert.equal(session.snapshot().position.x, -30);
  assert.ok(session.snapshot().position.z > 0);
  assert.equal(session.snapshot().distanceKm, 0);
  assert.equal(session.getPassengerCameraState(), null);
  tickUntil(session, 'boarding');
  assert.deepEqual(session.snapshot().position, trip.rideRoute.points[0]);
  tickUntil(session, 'riding');
  assert.equal(session.getPassengerCameraState().fareYuan, 8);
  session.step(200);
  const live = session.getPassengerCameraState();
  assert.ok(live.distanceKm > 2 && live.distanceKm < 3);
  assert.equal(live.fareYuan, quoteTaxiFare({ distanceMeters: live.distanceKm * 1000, hour: 12 }));
  assert.ok(live.fareYuan > 8);
  assert.equal(debits.length, 0);
  session.step(50);
  const result = await session.settle();
  assert.equal(result.ok, true);
  assert.equal(session.snapshot().status, 'settled');
  assert.equal(result.settlement.fareYuan, 10);
  assert.ok(Math.abs(result.settlement.distanceKm - 3) < 1e-9);
  assert.deepEqual(session.snapshot().position, trip.rideRoute.points.at(-1));
  assert.equal((await session.cancel()).settlement, result.settlement);
  session.dispose();
  session.dispose();
  assert.equal(debits.length, 1);
  assert.equal(scene.children.length, 0);
  disposal(1);
});

test('cabin camera uses the ordered seat and catalog comfort for every service tier', async () => {
  const cabin = {};
  for (const tier of Object.keys(TAXI_TIERS)) {
    const session = createTaxiRideSession({ onSettle: () => ({ ok: true }) });
    assert.equal(session.requestRide({ ...trip, tier, hour: 23 }).ok, true);
    tickUntil(session, 'riding');
    const camera = session.getPassengerCameraState({ roadBump: 0.15 });
    cabin[tier] = { ...camera, bump: camera.position.y - session.getPassengerCameraState().position.y };
    const spec = vehicleSpec(session.snapshot().vehicleId);
    assert.equal(camera.comfortScore, spec.rideFeel.passengerComfort);
    assert.equal(camera.fareYuan, quoteTaxiFare({ distanceMeters: 0, hour: 23, tier }));
    assert.equal(camera.seat, 'rear');
    await session.cancel();
  }
  assert.equal(cabin.taxi.cabinIsolation, 0.60);
  assert.equal(cabin.luxury.cabinIsolation, 0.98);
  assert.ok(cabin.luxury.bump < cabin.taxi.bump / 10);
  assert.ok(cabin.luxury.comfortScore > cabin.taxi.comfortScore);
  const front = createTaxiRideSession({ onSettle: () => ({ ok: true }) });
  front.requestRide({ ...trip, tier: 'taxi', seat: 'front' });
  tickUntil(front, 'boarding');
  assert.equal(front.board().ok, true);
  front.step(0.1);
  const camera = front.getPassengerCameraState();
  assert.equal(camera.seat, 'front');
  assert.ok(camera.position.x > front.snapshot().position.x);
  assert.ok(camera.target.x > camera.position.x);
  await front.cancel();
});

test('pull-over adds the traveled curb distance and uses one atomic receipt at night', async () => {
  const debits = [];
  const session = createTaxiRideSession({ onSettle: receipt => { debits.push(receipt); } });
  session.requestRide({ ...trip, tier: 'taxi', hour: 22 });
  tickUntil(session, 'riding');
  const { distanceKm: before, position } = session.step(176);
  assert.ok(before > 2 && before < 3);
  assert.equal(session.requestPullOver().ride.pullOverEstimated, true);
  assert.equal(session.requestPullOver().ok, true);
  session.step(10);
  const inFlight = session.settle();
  assert.equal(session.settle(), inFlight);
  assert.equal(session.cancel(), inFlight);
  const { settlement } = await inFlight;
  assert.equal(settlement.vehicleId, 'changsha-taxi');
  assert.equal(settlement.tier, 'taxi');
  assert.ok(Math.abs(session.snapshot().position.x - position.x - 2) < 1e-7);
  assert.ok(Math.abs(settlement.distanceKm - before - Math.hypot(12, 2) / 1000) < 1e-8);
  assert.equal(settlement.fareYuan, quoteTaxiFare({ distanceMeters: settlement.distanceKm * 1000, hour: 22 }));
  assert.equal((await session.settle()).settlement, settlement);
  assert.deepEqual(debits, [settlement]);
});

test('failed ledger commit pauses the meter and retries the same immutable receipt', async () => {
  const receipts = [];
  const session = createTaxiRideSession({ onSettle: receipt => {
    receipts.push(receipt);
    return receipts.length === 1 ? { ok: false, code: 'INSUFFICIENT_FUNDS' } : { ok: true };
  } });
  session.requestRide({ ...trip, tier: 'luxury' });
  tickUntil(session, 'riding');
  assert.equal(session.snapshot().vehicleId, 'luxury-sedan');
  const position = session.snapshot().position;
  assert.equal(session.requestPullOver([p(99, 99), position]).code, 'INVALID_TAXI_ROUTE');
  assert.equal(session.requestPullOver([position, p(position.x + 8, position.z + 1)]).ride.pullOverEstimated, false);
  session.step(5);
  assert.equal((await session.settle()).code, 'INSUFFICIENT_FUNDS');
  const stopped = session.snapshot();
  session.step(5);
  assert.deepEqual(session.snapshot(), stopped);
  assert.equal((await session.settle()).ok, true);
  assert.equal(receipts.length, 2);
  assert.equal(receipts[0], receipts[1]);
  assert.ok(Object.isFrozen(receipts[0]));
});

test('invalid taxi requests and cancellations before boarding do not debit', () => {
  const scene = new THREE.Scene();
  let debits = 0;
  const session = createTaxiRideSession({ scene, onSettle: () => { debits++; } });
  assert.equal(session.requestRide({ ...trip, method: 'hail', roadClass: 'footway' }).code, 'TAXI_HAIL_ROAD_REQUIRED');
  assert.equal(session.requestRide({ ...trip, pickupRoute: [p(0, 0), p(1, 1)] }).code, 'INVALID_TAXI_ROUTE');
  assert.equal(session.requestRide({ ...trip, balance: 7 }).code, 'INSUFFICIENT_FUNDS');
  assert.equal(session.requestRide(trip).ok, true);
  assert.equal(session.requestRide(trip).code, 'TAXI_RIDE_ACTIVE');
  tickUntil(session, 'boarding');
  assert.equal(session.cancel().ride.status, 'cancelled');
  session.dispose();
  assert.equal(debits, 0);
  assert.equal(scene.children.length, 0);
});

test('service points reuse commercial anchors and reject remote calls and all locked face fields', () => {
  const locked = createCharacterCreationSession({ isNewSave: false });
  for (const [shop, itemId] of [[BARBER_SHOP, 'trim'], [FASHION_SHOP, 'cotton-tee']]) {
    const anchor = streetLife.spots.find(spot => spot.id === shop.anchorId);
    assert.equal(shop.x, anchor.x);
    assert.equal(shop.z, anchor.z);
    assert.equal(isNearServiceShop(p(shop.x + shop.radiusMeters, shop.z), shop.id), true);
    const input = { shopId: shop.id, itemId, balance: 400, playerPos: shop };
    assert.equal(quoteServiceTransaction({ ...input, playerPos: p(shop.x + 50, shop.z) }).code, 'OUT_OF_SHOP_RANGE');
    for (const field of Object.keys(CHARACTER_V2_OPTIONS).filter(locked.isLocked)) {
      assert.equal(quoteServiceTransaction({ ...input, changes: { [field]: 1 } }).code, 'FACE_LOCKED_AFTER_CREATION');
    }
  }
});

test('service quotes enforce the ticket price and only update the purchased appearance fields', async t => {
  const appearance = Object.freeze({ schemaVersion: 2, nickname: '长沙人', skinTone: 4, eyeSpacing: 2, hairColor: 2 });
  const haircut = { shopId: BARBER_SHOP.id, playerPos: BARBER_SHOP, appearance };
  assert.deepEqual(BARBER_SERVICES.map(item => item.priceYuan), [38, 68, 168, 228]);
  for (const service of BARBER_SERVICES) {
    const changes = Object.fromEntries(service.fields.map(field => [field, 5]));
    const input = { ...haircut, itemId: service.id, changes };
    assert.equal(quoteServiceTransaction({ ...input, balance: service.priceYuan - 1 }).code, 'INSUFFICIENT_FUNDS');
    const result = quoteServiceTransaction({ ...input, balance: service.priceYuan });
    assert.equal(result.ok, true);
    assert.equal(result.balance, 0);
    assert.equal(result.appearance.skinTone, 4);
    assert.equal(result.appearance.eyeSpacing, 2);
    assert.equal(result.appearance.hairColor, changes.hairColor ?? 2);
    assert.equal(result.appearance.hairStyle, changes.hairStyle ?? 0);
  }
  assert.equal(quoteServiceTransaction({ ...haircut, itemId: 'trim', changes: { hairColor: 9 } }).code, 'SERVICE_OPTION_NOT_ALLOWED');
  assert.equal(quoteServiceTransaction({ ...haircut, itemId: 'trim', changes: { hairStyle: 200 } }).code, 'INVALID_OPTION');
  const fashion = { shopId: FASHION_SHOP.id, playerPos: FASHION_SHOP, balance: 400, appearance };
  assert.ok(FASHION_ITEMS.length >= 8);
  assert.deepEqual(FASHION_ITEMS.slice(0, 5).map(item => item.priceYuan), [79, 89, 129, 189, 329]);
  for (const garment of FASHION_ITEMS) {
    const result = quoteServiceTransaction({ ...fashion, itemId: garment.id });
    assert.equal(result.balance, 400 - garment.priceYuan);
    assert.equal(result.appearance.skinTone, 4);
    assert.equal(result.appearance.hairColor, 2);
    for (const [field, value] of Object.entries(garment.appearance)) assert.equal(result.appearance[field], value);
  }
  assert.equal(quoteServiceTransaction({ ...fashion, itemId: 'windproof-jacket', balance: 328 }).code, 'INSUFFICIENT_FUNDS');
  assert.equal(quoteServiceTransaction({ ...fashion, itemId: 'cotton-tee', changes: { top: 9 } }).code, 'SERVICE_OPTION_NOT_ALLOWED');
  const dyed = quoteServiceTransaction({ ...fashion, itemId: 'cotton-tee', changes: { shirtColor: 3 } });
  assert.equal(dyed.appearance.shirtColor, 3);
  assert.equal(dyed.balance, 321);

  const panel={innerHTML:''};
  let chosen;
  const ui=createEconomyUi({shopPanel:panel,getAppearance:()=>dyed.appearance,
    getLocationContext:()=>({serviceShops:[FASHION_SHOP.id]}),
    onServicePurchase:request=>{
      chosen=quoteServiceTransaction({...fashion,...request});
      return chosen;
    }});
  t.after(ui.dispose);
  ui.render(createEconomyState());
  assert.ok((await ui.handleAction('open-service',FASHION_SHOP.id)).ok);
  const shirtDropdowns=[...panel.innerHTML.matchAll(/<select data-service-field="shirtColor">([\s\S]*?)<\/select>/g)];
  assert.equal(shirtDropdowns.length,3);
  assert.ok(shirtDropdowns.every(([,options])=>options.includes('value="3" selected') &&
    [...options.matchAll(/<option /g)].length===CHARACTER_V2_OPTIONS.shirtColor.length));
  assert.ok((await ui.handleAction('buy-service','windproof-jacket',{shirtColor:5})).ok);
  assert.equal(chosen.appearance.shirtColor,5);
});
