import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createEconomyState} from '../src/economy-core.mjs';
import {commitDriverOrderSettlement,openEconomyStore} from '../src/economy-store.mjs';
import {createDriverSession} from '../src/driver-session.mjs';
import {driverJobLine} from '../src/game-hud.mjs';
import {createActivityCoordinator} from '../src/activity-coordinator.mjs';
import {createBetaDiagnostics,copyDiagnosticsReport} from '../src/beta-diagnostics.mjs';
import {createOverlayManager,resolvePhoneLayoutMode} from '../src/overlay-manager.mjs';
import {indexedDBFixture} from './delivery-ledger.test.mjs';

const project = new URL('../', import.meta.url);
const read = path => readFile(new URL(path,project),'utf8');
const open = (t,options) => {
  const store=openEconomyStore(options);
  t.after(()=>store.close());
  return store;
};
const accepted = result => {
  assert.equal(result.ok,true,result.code);
  return result;
};

test('driver pickup, passenger stop and concurrent replay credit the personal profile once', async t => {
  const options=indexedDBFixture({legacy:{...createEconomyState(),balance:100,inventory:{'star-hatch':1}}});
  const first=open(t,options),second=open(t,options);
  const activity=createActivityCoordinator();
  const order={orderId:'integration-job',tier:'economy',hour:14,
    estimatedDistanceM:50,pickup:{x:0,z:0},destination:{x:50,z:0}};
  const personalReceipt=({ledgerScope,...receipt})=>({...receipt,actorId:'driver-1',provenance:'coop'});
  const writes=[];
  const commit=(store,receipt)=>{
    const write=commitDriverOrderSettlement(store,receipt,'driver-1');
    writes.push(write);
    return write;
  };
  const session=createDriverSession({orders:[order],onSettle:receipt=>commit(first,personalReceipt(receipt))});
  assert.equal(session.listAvailableOrders().length,1);
  accepted(session.offerOrder(order.orderId));
  assert.equal(session.acceptOrder().code,'VEHICLE_INELIGIBLE');
  accepted(session.acceptOrder({vehicleId:'star-hatch',entitlement:{kind:'star-hatch',mode:'owned',source:'owned'}}));
  accepted(activity.enter('driver_job',{activityKey:order.orderId}));
  for(const kind of ['board','swap_vehicle','quick_travel','load_save','switch_network'])assert.equal(activity.guardAction(kind).ok,false);
  accepted(session.startPickup());
  const sample=(x,speedMps)=>session.sampleMotion({x,z:0,speedMps,dtSec:1,edgeId:'road-1',
    fastTravelGen:0,vehicleId:'star-hatch'});
  sample(0,0);
  assert.equal(sample(0,0).status,'onboard');
  sample(25,25);
  sample(50,25);
  sample(50,0);
  const receipt=personalReceipt(sample(50,0).settlement);
  assert.equal(receipt.settlementKey,'driver:integration-job');
  assert.equal((await commitDriverOrderSettlement(second,receipt,'driver-2')).ok,false);
  const results=await Promise.all([session.settle(),commit(second,receipt)]);
  results.forEach(accepted);
  assert.equal((await Promise.all(writes)).filter(result=>result.replayed).length,1);
  const replay=accepted(await commitDriverOrderSettlement(second,{...receipt,fareYuan:receipt.fareYuan+1,
    provenance:'solo'},'driver-1'));
  assert.equal(replay.replayed,true);
  assert.deepEqual(replay.receipt,receipt);
  const {snapshot}=accepted(await first.snapshot());
  assert.equal(snapshot.balance,100+receipt.fareYuan);
  assert.deepEqual(snapshot.receipts.business[receipt.settlementKey],receipt);
  assert.equal((await commitDriverOrderSettlement(second,{...receipt,actorId:'driver-2'},'driver-2')).ok,false);
  assert.equal(snapshot.ledger.filter(entry=>entry.kind==='driver-order').length,1);
  assert.match(driverJobLine(session.snapshot()),/乘客评价.*急刹.*终点停稳/);
});

test('housing contract, two physically distinct bays, safe pickup and expiry custody', async t => {
  const homeId='wuyi-studio',nowMs=Date.parse('2026-12-16T12:00:00+08:00');
  const funds=1_000_000;
  const store=open(t,indexedDBFixture({legacy:{...createEconomyState(),balance:funds,
    inventory:{'star-hatch':1,'hybrid-sedan':1},vehiclePurchaseIds:{'star-hatch':'hatch','hybrid-sedan':'sedan'}}}));
  const contract={homeId,mode:'monthly',operationId:'monthly-contract',nowMs};
  const {snapshot:leased}=accepted(await store.signHousingContract(contract));
  assert.equal(leased.balance,funds-5600);
  assert.equal(accepted(await store.signHousingContract(contract)).replayed,true);
  accepted(await store.setHomeSpawn({homeId,nowMs}));
  const garage=(action,input={})=>store.updatePrivateGarage(action,{homeId,nowMs,...input});
  accepted(await garage('park',{purchaseId:'hatch',vehicleId:'star-hatch',slotId:'1'}));
  const {snapshot:parked}=accepted(await garage('park',{purchaseId:'sedan',vehicleId:'hybrid-sedan',slotId:'2'}));
  assert.deepEqual(parked.garageSlots,{'wuyi-studio:1':'hatch','wuyi-studio:2':'sedan'});
  const pickup={purchaseId:'hatch'};
  const first=accepted(await garage('reserve',pickup));
  for(const step of ['commit','rollback'])assert.equal((await garage(step,pickup)).code,'stale-reservation');
  const rolledBack=accepted(await garage('rollback',{...pickup,reservationId:first.reservationId}));
  assert.equal(rolledBack.snapshot.vehicleLocations.hatch.state,'stored');
  const next=accepted(await garage('reserve',pickup));
  assert.notEqual(next.reservationId,first.reservationId);
  assert.equal((await garage('commit',{...pickup,reservationId:first.reservationId})).code,'stale-reservation');
  accepted(await garage('commit',{...pickup,reservationId:next.reservationId}));
  accepted(await garage('park',{...pickup,vehicleId:'star-hatch',slotId:'1'}));
  const expiresAt=leased.homes[homeId].lease.expiresAt;
  const {snapshot:expired}=accepted(await store.refreshHousingLeases(expiresAt));
  assert.equal(expired.homeSpawnId,null);
  assert.deepEqual(expired.garageSlots,{});
  assert.deepEqual(Object.values(expired.vehicleLocations).map(location=>location.state),['custody','custody']);
  const reclaimed=accepted(await garage('reclaim',pickup));
  assert.equal(reclaimed.fee,0);
  assert.equal(reclaimed.snapshot.balance,expired.balance);
  assert.equal(reclaimed.snapshot.vehicleLocations.hatch.state,'active');
  const refunds=await Promise.all([store.endHomeLease({homeId,nowMs:expiresAt}),store.endHomeLease({homeId,nowMs:expiresAt})]);
  assert.deepEqual(refunds.map(result=>accepted(result).refund),[2800,0]);
  const {snapshot:owned}=accepted(await store.signHousingContract({homeId,mode:'purchase',operationId:'buy-home',nowMs:expiresAt}));
  assert.equal(owned.balance,funds-2800-680000);
  assert.equal(owned.homes[homeId].owned,true);
  accepted(await store.setHomeSpawn({homeId,nowMs:expiresAt}));
  assert.equal(accepted(await store.setHomeSpawn({homeId:null,nowMs:expiresAt})).snapshot.homeSpawnId,null);
});

test('Fold Pro tabs and phone overlay use the actual viewport and clear held controls', async () => {
  assert.equal(resolvePhoneLayoutMode({width:390,height:844}),'tabs');
  assert.equal(resolvePhoneLayoutMode({width:844,height:390}),'tabs');
  assert.equal(resolvePhoneLayoutMode({width:720,height:480}),'split');
  const win=new EventTarget(),doc=new EventTarget(),worldEl={inert:false};
  const overlays=createOverlayManager({window:win,document:doc,worldEl});
  const held=new Set(['KeyW','touch-brake']);
  overlays.registerInputReset(()=>held.clear());
  overlays.open('smartphone-shell',{layer:'modal',element:{inert:false}});
  assert.equal(held.size,0);
  assert.equal(worldEl.inert,true);
  for(const event of ['blur','orientationchange']){
    held.add('KeyW');
    win.dispatchEvent(new Event(event));
    assert.equal(held.size,0);
  }
  overlays.close('smartphone-shell');
  assert.equal(worldEl.inert,false);
  overlays.dispose();
  const [app,css]=await Promise.all([read('src/app.mjs'),read('styles.css')]);
  assert.match(app,/resolvePhoneLayoutMode\(\{width:window\.innerWidth,height:window\.innerHeight\}\)/);
  assert.match(app,/overlays\?\.open\(shell\.id,\{layer:'modal'/);
  assert.match(css,/\[data-phone-tabs\] #phone-app-content\s*\{\s*grid-template-columns:minmax\(0,1fr\)/);
});

test('settings report is bounded, redacted and offers a selectable fallback with one ledger write path', async () => {
  const diagnostics=createBetaDiagnostics();
  for(let n=0;n<50;n++)diagnostics.recordEvent('error',new Error('secret-identity wallet-token 777777'));
  const report=diagnostics.buildReport({
    viewport:{width:390,height:844},playerPos:{x:14.9,y:27,z:-19.3},activityMode:'driver_job',
    balance:777777,ledger:['wallet-token'],username:'secret-identity',
  });
  assert.ok(Buffer.byteLength(report,'utf8')<=4096);
  assert.doesNotMatch(report,/secret-identity|wallet-token|777777|balance|ledger|username/i);
  assert.deepEqual(JSON.parse(report).playerPos,{x:10,z:-20});
  assert.deepEqual(await copyDiagnosticsReport(report,{clipboard:null}),{ok:false,fallbackSelectable:true,text:report});
  const [index,app,ui]=await Promise.all([read('index.html'),read('src/app.mjs'),read('src/economy-ui.mjs')]);
  assert.match(index,/id="settings-panel"[\s\S]*id="copy-beta-diagnostics"[\s\S]*id="beta-diagnostics-fallback"/);
  assert.match(app,/copyDiagnosticsReport\(report\)/);
  assert.doesNotMatch(ui,/indexedDB\s*\.\s*open\s*\(/);
});
