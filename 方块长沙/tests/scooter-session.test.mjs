import assert from 'node:assert/strict';
import test from 'node:test';
import {createEconomyState} from '../src/economy-core.mjs';
import {openEconomyStore} from '../src/economy-store.mjs';
import {DELIVERY_ROUTES} from '../src/delivery-routes.mjs';
import {createScooterSession} from '../src/scooter-session.mjs';
import {quoteVehicleRental} from '../src/economy-catalog.mjs';
import {VEHICLE_CATALOG,quoteVehicleTradeIn} from '../src/vehicle-contract.mjs';
import {indexedDBFixture} from './delivery-ledger.test.mjs';

const route=DELIVERY_ROUTES[0];
const horn='scooter-horn-dual';

function holdNextCommit(db){
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  db.beforeCommit(async tx=>{
    entered.resolve();
    if(await release.promise==='abort')tx.abort();
  });
  return {entered:entered.promise,release:release.resolve};
}

function fixture({db=indexedDBFixture({legacy:{...createEconomyState(),balance:900}}),unavailable=false,
  now,getPricingContext}={}){
  let id=0,canMove=true,canMount=true,loadout;
  let evidence={...route.pickup,kind:'bike',dtMs:100,positionRevision:0,
    mobility:{mode:'walk',vehicleKind:'bike',speed:0,distanceRidden:0}};
  const mounts=[],commits=[];
  const world={
    getState:()=>evidence,getDeliveryEvidence:()=>evidence,
    getRideDisplay:()=>evidence.mobility.mode==='walk'?null:{...loadout,kind:evidence.kind},
    setVehicleLoadout(value){loadout=value;},
    canMountVehicle:()=>canMount&&evidence.mobility.mode==='walk',
    requestVehicleMount(kind){
      mounts.push(kind);evidence={...evidence,kind,mobility:{...evidence.mobility,mode:'ride',vehicleKind:kind}};
      return {accepted:true};
    },
    requestBikeToggle(){
      if(evidence.mobility.mode==='walk')return this.requestVehicleMount('bike');
      evidence.mobility.mode='walk';return {accepted:true};
    },
  };
  const session=createScooterSession({world,newOperationId:()=>`op-${++id}`,canMove:()=>canMove,now,getPricingContext,
    openStore:options=>openEconomyStore({...options,indexedDB:unavailable?null:db.indexedDB}),
    onCommit:result=>commits.push(result),
  });
  function point(position,speed=0){
    const distance=Math.hypot(position.x-evidence.x,position.z-evidence.z);
    evidence={...evidence,x:position.x,y:position.y,z:position.z,
      mobility:{...evidence.mobility,speed,distanceRidden:evidence.mobility.distanceRidden+distance}};
    session.sampleDelivery();
  }
  function leg(from,to){
    const steps=Math.ceil(Math.hypot(to.x-from.x,to.z-from.z)/.5);
    for(let i=1;i<=steps;i++)point(Object.fromEntries(['x','y','z'].map(axis=>[axis,from[axis]+(to[axis]-from[axis])*i/steps])),5);
  }
  return {session,db,world,mounts,commits,point,leg,get loadout(){return loadout;},
    setCanMove:value=>{canMove=value;},setCanMount:value=>{canMount=value;}};
}

test('vehicle ownership and parts become usable after commit; aborted writes leave the current loadout intact',async t=>{
  const startingBalance=VEHICLE_CATALOG.scooter.price+300;
  const f=fixture({db:indexedDBFixture({legacy:{...createEconomyState(),balance:startingBalance}})}),{session,db}=f;
  t.after(()=>session.dispose());
  await session.initialize();
  assert.equal(session.view().entitlement.kind,'bike');
  const purchaseHold=holdNextCommit(db);
  const purchase=session.writeVehicle('purchase',{sku:'scooter'});
  assert.equal(session.writeVehicle('purchase',{sku:'scooter'}),purchase);
  await purchaseHold.entered;
  assert.equal(session.view().entitlement.kind,'bike');
  purchaseHold.release('abort');
  assert.equal((await purchase).code,'transaction_aborted');
  assert.equal(f.loadout.modelId,'bike');
  assert.ok((await session.writeVehicle('purchase',{sku:'scooter'})).ok);
  assert.equal(session.view().entitlement.source,'owned');
  assert.ok((await session.writeVehicle('purchase',{sku:horn})).ok);
  const equipHold=holdNextCommit(db);
  const equip=session.writeVehicle('equipVehiclePart',{sku:horn});
  await equipHold.entered;
  assert.equal(f.loadout.horn,null);
  equipHold.release();
  assert.ok((await equip).ok);
  assert.equal(f.loadout.horn,horn);
  await session.select('scooter');
  assert.equal((await session.toggleVehicle()).accepted,true);
  assert.equal(session.ride().horn,horn);
  assert.equal(db.committed().inventory.scooter,1);
  const reopened=fixture({db});
  t.after(()=>reopened.session.dispose());
  await reopened.session.initialize();
  assert.equal(reopened.loadout.horn,horn);
});

test('rental preflight and commit precede the mount, with one use and no surviving rental ride after dismount',async t=>{
  const f=fixture(),{session,db,mounts}=f;
  t.after(()=>session.dispose());
  await session.initialize();
  assert.ok((await session.writeVehicle('purchase',{sku:'scooter-rental'})).ok);
  await session.select('scooter');
  f.setCanMount(false);
  assert.equal((await session.toggleVehicle()).code,'mount_failed');
  assert.equal(db.committed().vehicleRental.remainingUses,1);
  assert.deepEqual(mounts,[]);
  f.setCanMount(true);
  const gate=holdNextCommit(db);
  const mounting=session.toggleVehicle();
  assert.equal(session.toggleVehicle(),mounting);
  await gate.entered;
  assert.deepEqual(mounts,[]);
  gate.release('abort');
  assert.equal((await mounting).code,'transaction_aborted');
  assert.equal(db.committed().vehicleRental.remainingUses,1);
  const committing=holdNextCommit(db);
  const paused=session.toggleVehicle();
  await committing.entered;
  f.setCanMove(false);
  session.resetMotion();
  committing.release();
  assert.equal((await paused).code,'mount_failed');
  assert.deepEqual(mounts,[]);
  assert.equal(session.observeMobility(),undefined);
  f.setCanMove(true);
  const balance=db.committed().balance;
  assert.equal((await session.toggleVehicle()).accepted,true);
  assert.deepEqual(mounts,['scooter']);
  assert.equal(db.committed().balance,balance);
  assert.equal(db.committed().vehicleRental,null);
  assert.ok(db.committed().vehicleRide);
  await session.toggleVehicle();
  await session.observeMobility();
  assert.equal(db.committed().vehicleRide,null);
  assert.equal(session.view().selected,'bike');
});

test('an unavailable ledger gates scooters and leaves the free bicycle available',async t=>{
  const f=fixture({unavailable:true});
  t.after(()=>f.session.dispose());
  assert.equal((await f.session.initialize()).code,'db_unavailable');
  assert.equal((await f.session.select('scooter')).code,'vehicle_required');
  assert.equal((await f.session.toggleVehicle()).accepted,true);
  assert.deepEqual(f.mounts,['bike']);
});

test('every catalog vehicle can be selected and mounted with its own loadout',async t=>{
  const ids=Object.keys(VEHICLE_CATALOG);
  const inventory=Object.fromEntries(ids.filter(kind=>kind!=='bike').map(kind=>[kind,1]));
  const db=indexedDBFixture({legacy:{...createEconomyState(),inventory}});
  const f=fixture({db});
  t.after(()=>f.session.dispose());
  for(const kind of ids){
    assert.ok((await f.session.select(kind)).ok,kind);
    assert.ok((await f.session.toggleVehicle()).accepted,kind);
    if(kind!=='bike')assert.equal(f.loadout.modelId,kind);
    assert.ok((await f.session.toggleVehicle()).accepted,kind);
  }
  assert.deepEqual(f.mounts,ids);
});

test('free trial and day rental access follow committed receipts and expire',async t=>{
  let nowMs=Date.now();
  const pricingContext={hour:7,weather:'rain'};
  const f=fixture({now:()=>nowMs,getPricingContext:()=>pricingContext});
  const {session,db,commits,mounts}=f;
  t.after(()=>session.dispose());
  await session.initialize();
  const vehicleId='micro-ev';
  const trialHold=holdNextCommit(db);
  const trial=session.startTestDrive({vehicleId});
  await trialHold.entered;
  assert.equal(session.entitlement(vehicleId).kind,'bike');
  assert.equal(commits.length,1);
  assert.deepEqual(mounts,[]);
  trialHold.release();
  const grant=await trial;
  assert.equal(grant.snapshot.balance,900);
  assert.deepEqual(grant.snapshot.ledger,[]);
  assert.equal(session.entitlement(vehicleId).mode,'test-drive');
  assert.ok((await session.select(vehicleId)).ok);
  assert.ok((await session.toggleVehicle()).accepted);
  assert.equal(db.committed().vehicleRental.mode,'test-drive');
  nowMs=grant.snapshot.vehicleRental.expiresAt;
  session.observeMobility();
  assert.equal(f.world.getState().mobility.mode,'walk');
  assert.equal(session.view().selected,'bike');

  const request={vehicleId,mode:'day-rent'};
  const rentHold=holdNextCommit(db);
  const rent=session.rentVehicle(request);
  await rentHold.entered;
  assert.equal(commits.at(-1).snapshot.balance,900);
  assert.equal(session.entitlement(vehicleId).kind,'bike');
  rentHold.release('abort');
  assert.equal((await rent).code,'transaction_aborted');
  const rented=await session.rentVehicle(request);
  const amount=quoteVehicleRental(vehicleId,'day-rent',pricingContext);
  assert.equal(rented.snapshot.vehicleRental.expiresAt-nowMs,24*60*60*1000);
  assert.ok((await session.select(vehicleId)).ok);
  for(let n=0;n<2;n++){
    assert.ok((await session.toggleVehicle()).accepted);
    assert.ok((await session.toggleVehicle()).accepted);
    await session.observeMobility();
  }
  assert.equal(db.committed().vehicleRide,null);
  assert.deepEqual(db.committed().ledger.map(row=>[row.kind,row.amount,row.balanceAfter]),
    [['rent-vehicle',-amount,900-amount]]);
  assert.deepEqual(commits.at(-1).snapshot.ledger,db.committed().ledger);
});

test('single rental consumes one mount and a trade-in publishes the verified credit once',async t=>{
  const vehicleId='folding-bike';
  const {price,singleRentalPrice}=VEHICLE_CATALOG[vehicleId];
  const startingBalance=price+singleRentalPrice;
  const {session,db,commits}=fixture({db:indexedDBFixture({legacy:{...createEconomyState(),balance:startingBalance}})});
  t.after(()=>session.dispose());
  const rented=await session.rentVehicle({vehicleId,mode:'single-rent'});
  assert.ok(rented.ok);
  assert.ok((await session.select(vehicleId)).ok);
  assert.ok((await session.toggleVehicle()).accepted);
  assert.equal(db.committed().vehicleRental,null);
  assert.equal(db.committed().vehicleRide.kind,vehicleId);
  await session.toggleVehicle();
  await session.observeMobility();
  assert.equal(session.entitlement(vehicleId).kind,'bike');
  const purchased=await session.writeVehicle('purchase',{sku:vehicleId});
  assert.ok(purchased.ok);
  await session.select(vehicleId);
  assert.ok((await session.toggleVehicle()).accepted);
  assert.equal((await session.tradeInVehicle({vehicleId})).code,'ride_active');
  await session.toggleVehicle();

  const request={vehicleId,operationId:'verified-trade'};
  const hold=holdNextCommit(db);
  const exchange=session.tradeInVehicle(request);
  await hold.entered;
  assert.equal(session.entitlement(vehicleId).mode,'owned');
  assert.deepEqual(commits.at(-1).snapshot.ledger,purchased.snapshot.ledger);
  hold.release('abort');
  assert.equal((await exchange).code,'transaction_aborted');
  assert.ok((await session.tradeInVehicle(request)).ok);
  assert.equal((await session.tradeInVehicle(request)).code,'duplicate_operation');
  const credit=quoteVehicleTradeIn(vehicleId,price);
  assert.equal(session.entitlement(vehicleId).kind,'bike');
  assert.deepEqual(commits.at(-1).snapshot.ledger,db.committed().ledger);
  assert.deepEqual(db.committed().ledger.map(row=>[row.kind,row.amount,row.balanceAfter]),[
    ['rent-vehicle',-singleRentalPrice,price],
    ['purchase',-price,0],
    ['trade-in-vehicle',credit,credit],
  ]);
});

test('delivery requires pickup and simulated checkpoints, settles exactly once after parking and supports cancelling',async t=>{
  const f=fixture(),{session,db}=f;
  t.after(()=>session.dispose());
  await session.initialize();
  f.point({...route.pickup,x:route.pickup.x+30});
  assert.equal((await session.beginDelivery(route.routeId)).code,'invalid_delivery_endpoint');
  f.point(route.pickup);
  assert.ok((await session.beginDelivery(route.routeId)).ok);
  assert.equal((await session.completeDelivery()).code,'invalid_delivery_endpoint');
  await session.toggleVehicle();
  session.sampleDelivery();
  const [bend,finish]=route.checkpoints;
  f.leg(route.pickup,bend);
  db.beforeCommit(tx=>tx.abort());
  assert.equal((await session.advanceDelivery()).code,'transaction_aborted');
  assert.equal(session.view().run.nextCheckpoint,0);
  assert.ok((await session.advanceDelivery({retry:true})).ok);
  session.resetMotion();
  session.sampleDelivery();
  f.leg(bend,finish);
  assert.ok((await session.advanceDelivery()).ok);
  for(let i=0;i<6;i++)f.point(finish);
  assert.ok(session.view().canComplete);
  session.resetMotion();
  assert.equal((await session.completeDelivery()).code,'invalid_delivery_endpoint');
  session.sampleDelivery();
  f.point({...finish,x:finish.x+.2},2);
  for(let i=0;i<6;i++)f.point({...finish,x:finish.x+.2});
  const gate=holdNextCommit(db);
  const first=session.completeDelivery();
  assert.equal(session.completeDelivery(),first);
  await gate.entered;
  assert.equal(db.committed().balance,900);
  assert.equal(session.view().run.status,'active');
  assert.ok(!f.commits.flatMap(result=>result.effects).some(effect=>effect.type==='reward-settled'));
  gate.release('abort');
  assert.equal((await first).code,'transaction_aborted');
  const paid=await session.completeDelivery();
  assert.equal(paid.effects[0].amount,route.reward);
  assert.equal((await session.completeDelivery()).code,'duplicate_settlement');
  assert.equal(db.committed().balance,900+route.reward);
  const reopened=fixture({db});
  t.after(()=>reopened.session.dispose());
  await reopened.session.initialize();
  assert.equal((await reopened.session.completeDelivery()).code,'duplicate_settlement');
  assert.ok((await reopened.session.beginDelivery(route.routeId)).ok);
  assert.ok((await reopened.session.cancelDelivery()).ok);
  assert.equal(db.committed().delivery.status,'cancelled');
  assert.equal(Object.keys(db.committed().settlements).length,1);
});

test('room challenge and horn use ride state without changing the offline ledger',async t=>{
  const {session,db,world}=fixture();
  t.after(()=>session.dispose());
  await session.initialize();
  const before=db.committed(),sent=[];
  session.setRoom({act(type,fields){sent.push({type,...fields});return true;}});
  world.requestVehicleMount('bike');
  assert.equal(session.sendHorn(session.ride()),true);
  assert.ok(session.challengeAction('invite',{targetId:'peer',routeId:route.routeId}));
  assert.equal(session.challengeAction('invite',{targetId:'peer',routeId:route.routeId}),false);
  const event={challengeId:'a',status:'invited',participantIds:['peer','self'],selfId:'self'};
  session.receiveChallenge(event);
  assert.equal(session.view().challenge,event);
  assert.ok(session.challengeAction('reply',{accepted:true}));
  assert.equal(session.challengeAction('reply',{accepted:true}),false);
  session.receiveChallenge({...event,status:'racing'});
  session.resetPosition();
  assert.deepEqual(sent.map(message=>message.type),['ride_horn','ride_invite','ride_reply','ride_leave']);
  session.setRoom(null);
  assert.equal(session.view().challenge,null);
  assert.deepEqual(db.committed(),before);
});
