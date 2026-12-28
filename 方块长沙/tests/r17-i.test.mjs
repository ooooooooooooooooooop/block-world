import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createScooterSession} from '../src/scooter-session.mjs';
import {createEconomyState,beginDelivery,startSharedRide,settleSharedRide} from '../src/economy-core.mjs';
import {getDeliveryRoute,resolveDeliveryRouteForRun} from '../src/delivery-routes.mjs';
import {quoteSharedRideFee} from '../src/economy-catalog.mjs';
import {settlementOffer,formatCoins} from '../src/r17-offers.mjs';
import {resolvePrimary} from '../src/r17-primary-action.mjs';
import {createVenueEntryInputGuard,resolveUnifiedInteractionFrame} from '../src/actor-interaction.mjs';
import {buildDeliveryTemporaryMapPlaces} from '../src/game-hud.mjs';
import {dealerMapPlaces,mapSearchResults} from '../src/app-map.mjs';
import {dockVehicleKind} from '../src/shared-dock-locator.mjs';

const app=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
// Run the application handlers with injected DOM/world edges, without booting WebGL.
function code(start,end){
  const i=app.indexOf(start),j=app.indexOf(end,i+1);
  assert.ok(i>=0&&j>i,start);
  return app.slice(i,j);
}
const run=(env,body)=>Function(...Object.keys(env),body)(...Object.values(env));
const noop=()=>{};
const walk={mobility:{mode:'walk'}};

test('a traffic stall tries the swept local route before the global watchdog, once per stall',()=>{
  const world=readFileSync(new URL('../src/world.mjs',import.meta.url),'utf8');
  const start=world.indexOf('if(autoNoProgressSec>=1.5');
  const end=world.indexOf('if(autoNoProgressSec>=3.0',start);
  assert.ok(start>0&&end>start);
  for(const [elapsed,stage,expected] of [[1,0,false],[1.6,0,true],[1.6,1,false]]){
    const calls=[];
    const env={autoNoProgressSec:elapsed,waitingForChunk:false,replanInFlight:false,autoStallStage:stage,
      blocked:{code:'vehicle-collision'},autoRecoveryAttempts:0,routeIndex:1,autoBypass:null,
      spatialRevision:4,autoSteering:{plans:0},moveVelocity:null,dt:.05,from:{},actors:[],pointHeight:noop,
      planLocalRouteRecovery:()=>{calls.push('sweep');return {targetKnotIndex:2,points:[{x:1,z:2}]};}};
    const command=run(env,world.slice(start,end));
    assert.deepEqual(calls,expected?['sweep']:[]);
    if(expected)assert.equal(command.forward,0);
  }
});

test('traffic prediction follows the clear side leg while the original knot is queued',()=>{
  const world=readFileSync(new URL('../src/world.mjs',import.meta.url),'utf8');
  const probe=world.slice(world.indexOf('const steeringTarget=autoBypass'),world.indexOf('if(oncomingInBrakingCorridor){'));
  for(const bypass of [null,{points:[{x:0,z:4}]}]){
    const env={from:{x:0,z:0,y:0},target:{x:6,z:0},autoBypass:bypass,ACTOR_BODY:{radius:.3,height:1.8},
      nearestRoadSurface:noop,findEntry:noop,traffic:{queryVehicleObstacles:()=>[{x:2,z:0,minY:0,maxY:2,speed:1}]}};
    const result=run(env,probe+'return {forwardProbe,movingVehicleAhead}');
    assert.deepEqual(result.forwardProbe,bypass?{x:0,z:2.4}:{x:2.4,z:0});
    assert.equal(result.movingVehicleAhead,!bypass);
  }
});

test('arrival refreshes the street E action before the next throttled HUD tick',()=>{
  for(const moving of [true,false]){
    const calls=[];
    const env={auto:true,world:{getTravelState:()=>({autoWalk:moving})},now:20,lastStreetHud:10,activities:null,
      session:{started:false},lastVenuePortalKey:'',explorationVisible:()=>false,
      syncRouteLocale:()=>calls.push('route'),syncStreetPlay:()=>calls.push('street')};
    run(env,code('const walkStopped=','friendsPanel?.updateCarpoolControls();')+'}');
    assert.deepEqual(calls,moving?[]:['route','street']);
  }
});

test('a recoverable corner leaves time for the world detour, missing terrain stops input',()=>{
  for(const reason of ['building-collision','street-furniture','missing-terrain']){
    const calls=[];
    run({auto:true,state:{blocked:{code:reason}},world:{setAutoWalk:v=>calls.push(v)},syncRouteLocale:noop},
      code('if(state.blocked&&auto','hud.setArrivalBanner'));
    assert.deepEqual(calls,reason==='missing-terrain'?[false]:[]);
  }
});

test('Wuyi session uses v2 sidewalk for new orders, retains v1 on reload and rejects distant pickup',async()=>{
  const routeId='wuyi-walk-starter',curb=resolveDeliveryRouteForRun(routeId);
  for(const legacy of [false,true]){
    let state=createEconomyState(),lookup,pose={...walk,...curb.pickup,x:curb.pickup.x+30};
    if(legacy)state=beginDelivery(state,{operationId:'legacy',routeId},{getRoute:getDeliveryRoute}).snapshot;
    const session=createScooterSession({world:{getState:()=>pose},newOperationId:()=>'new-order',
      openStore:({deliveryWorld})=>{
        lookup=deliveryWorld.getRoute;
        return {snapshot:()=>({ok:true,effects:[],snapshot:state}),beginDelivery:input=>beginDelivery(state,input,deliveryWorld),close:noop};
      }});
    await session.initialize();
    if(!legacy){
      assert.equal((await session.beginDelivery(routeId)).code,'invalid_delivery_endpoint');
      pose={...walk,...curb.pickup};
      assert.ok((await session.beginDelivery(routeId)).ok);
    }
    assert.equal(lookup(routeId),legacy?getDeliveryRoute(routeId):curb);
    assert.equal(session.view().run.routeVersion,legacy?1:2);
    assert.notEqual(session.view().reason,'workflow_uninitialized');
    session.dispose();
  }
});

test('0/16/32/48/64 ms tracked tea, dealer, stale refresh, arrival and cancellation',()=>{
  const tea={id:'tea',name:'茶',world:{x:1,z:2}},car=dealerMapPlaces[0];
  const elements={},travel={phase:'arrived',targetId:car.id};
  const env={journey:{snapshot:()=>({trackedTarget:tea.id})},experience:{get:()=>tea},
    route:{reachable:true,requestPoi:car,poiId:car.id},world:{getTravelState:()=>travel,getState:()=>travel,setAutoWalk:noop,setRoute:noop},
    hasItineraryRoute:()=>false,routePlanRequest:1,hud:{update:noop},selectedPoi:null,syncMapRouteBanner:noop,saveProgress:noop,clearDeliveryAutoAdvance:noop,
    planningPoi:null,pendingRoute:null,auto:false,$:id=>elements[id]??={},t:x=>x,routeProgressText:()=>'',MOVE_SPEED:1,itineraryChapter:()=>({})};
  const {focus,restore,refresh,cancel}=run(env,code('function hasNamedPlaceTarget','function restoreTrackedPlace')+code('const navigationFocus=','let deliveryAutoAdvance')+
    code('function restoreTrackedPlace','function quickTravelTarget')+code('function routeArrived','function startRouteWalk')+
    code('function syncRouteLocale()', '\n}')+'\n}\nreturn {focus:navigationFocus,restore:restoreTrackedPlace,refresh:syncRouteLocale,cancel:cancelRoute}');
  restore();
  assert.equal(focus.snapshot().activeTarget.id,tea.id);
  focus.selectPlace(car);
  travel.targetId=tea.id;
  refresh();
  assert.equal(elements['auto-walk'].hidden,false);
  assert.equal(focus.snapshot().activeTarget.id,car.id);
  travel.targetId=car.id;
  refresh();
  assert.equal(elements['auto-walk'].hidden,true);
  assert.doesNotMatch(elements['auto-walk'].textContent,/前行/);
  focus.selectDelivery({poiId:'delivery:pickup'});
  assert.equal(focus.snapshot().activeTargetCount,1);
  focus.clearDelivery();cancel();
  assert.equal(focus.snapshot().activeTarget.id,tea.id);
});

test('shared sheet rejects superseded refresh and scans the selected kind',()=>{
  const renders=[],mounts=[];
  const world={getSharedRideCandidate:kind=>({id:kind,vehicleKind:kind,shared:true}),getState:()=>walk,
    getNearestVehicle:noop,getStreetPlayState:noop};
  run({world,phoneEconomy:null,scooterSession:null,document:{},sharedTransition:null,route:null,shell:{open:true},
    nearVehicleShop:noop,clearSharedRideMeterTimer:noop,closePhone:noop,content:{replaceChildren:noop},t:x=>x,
    buildSharedRideSheet:(_,options)=>{renders.push(options);return {isConnected:true};},toggleRide:(...args)=>mounts.push(args)},
    code('      let sharedRideRefreshSeq=0;', '      return;\n    }\n\n    if(appId===\'taxi\')'));
  renders[0].onSelectVehicle('shared-ebike');
  renders[0].onRefresh();
  renders[0].onRide(renders[0].candidate);
  assert.equal(renders.length,2);
  renders[1].onRide(renders[1].candidate);
  assert.deepEqual(mounts,[['shared-ebike','shared-ebike']]);
});

test('scan commits selected rate once, lost dock reverses at zero duration',async()=>{
  for(const kind of ['shared-bike','shared-ebike'])for(const lost of [true,false]){
    let state={...createEconomyState(),balance:20},id=0,scans=0,mounts=0;
    const apply=result=>{assert.ok(result.ok);state=result.snapshot;return result;};
    const store={startSharedRide:data=>apply(startSharedRide(state,data)),settleSharedRide:data=>apply(settleSharedRide(state,data))};
    const world={getState:()=>walk,getStreetPlayState:()=>({}),stopMovement:noop,
      getSharedRideCandidate:(mode,dock)=>++scans>1&&lost?null:{shared:true,id:dock,vehicleKind:mode},
      prepareRide:(_,options)=>{assert.equal(options.mode,kind);return {ok:true};},
      commitRide:()=>{mounts++;return {accepted:true};}};
    const toggle=run({world,taxiPassenger:false,friendsPanel:null,activities:null,garageTransition:null,route:null,dockVehicleKind,
      activityAllowed:()=>true,explorationVisible:()=>true,phoneEconomy:null,input:null,newEconomyOperationId:()=>`op-${++id}`,
      scooterSession:{commit:async work=>work(store)},afterRideToggle:r=>r},
      'let sharedTransition,sharedEndAt;'+code('function settleSharedScooter','function deliveryHudState')+'return toggleRide');
    await Promise.all([toggle(kind,'dock'),toggle(kind,'dock')]);
    assert.equal(mounts,lost?0:1);
    if(lost){assert.equal(state.sharedRide,null);assert.equal(state.balance,20);}
    else{
      assert.equal(state.sharedRide.kind,kind);
      store.settleSharedRide({rideId:state.sharedRide.rideId,operationId:'end',nowMs:state.sharedRide.startedAt+1});
      assert.equal(state.balance,20-quoteSharedRideFee(kind,1));
    }
  }
});

test('dispatch rechecks held key, focus, stale counter, and independent exit',()=>{
  const guard=createVenueEntryInputGuard(),document={activeElement:null};
  let frame,refreshes=0;
  const verify=run({interactionFrame:()=>frame,document,venueEntryGuard:guard,resolvePrimary,
    updateInteractionHint:noop,syncStreetPlay:()=>refreshes++},code('function verifyInteraction','const displayedActions')+'return verifyInteraction');
  const indoor=(id,nowSec)=>resolveUnifiedInteractionFrame({venue:{inside:true,venue:{id:'tea'},station:id?{id}:null,atExit:false},nowSec});
  frame=indoor('counter',0);
  guard.markEntered(0);
  assert.equal(verify(frame.primary),null);
  guard.markInputReleased();document.activeElement={tagName:'INPUT'};
  assert.equal(verify(frame.primary),null);
  document.activeElement=null;
  const expected=frame.primary;
  frame=indoor('other',.032);
  assert.equal(verify(expected),null);
  assert.equal(verify(frame.primary).action,'venue-service');
  frame=indoor(null,.048);
  assert.equal(verify(null),null);
  assert.equal(verify(frame.candidates[0],'button').action,'venue-exit');
  assert.equal(refreshes,4);
});

test('quote and citywide dealer fallback use the live application adapters',()=>{
  const notice=run({settlementOffer,quoteSharedRideFee,formatCoins,economyPricingContext:()=>({hour:12,weather:'clear'}),
    t:x=>x,localizedText:o=>o.zh,message:String.raw},code('function formatDeliverySettlementNotice','function stepDeliveryAutoAdvance')+'return formatDeliverySettlementNotice');
  assert.doesNotMatch(notice(8,1),/共享单车|¥/);
  assert.match(notice(8,2),/共享单车/);
  const search=run({mapController:{mapSearchResults},getUnifiedMapPlaces:()=>dealerMapPlaces,world:null,
    $:id=>({value:id==='poi-search'?dealerMapPlaces[0].name:''}),UNKNOWN_DISTRICT:'?',mapNearestOnly:false,
    mapCategoryFilter:'work',classifyPlaceForMap:()=>'shop',getLocale:()=>'zh-CN'},
    code('function searchMapPlaces','function filteredPois')+'return searchMapPlaces');
  const result=search([{},{}]);
  assert.equal(result.placeCount,0);assert.equal(result.orderCount,2);assert.ok(result.buttonLabel);
});

test('temporary map pin and pickup navigation both use the v2 sidewalk',()=>{
  const routeId='wuyi-walk-starter',route=resolveDeliveryRouteForRun(routeId);
  const {places,target}=run({world:null,pois:[],mapController:null,streetLifeMapPlaces:[],metroSearchMapPlaces:[],
    isWuyiTeaPlace:()=>false,buildDeliveryTemporaryMapPlaces,resolveDeliveryRouteForRun,
    deliveryHudState:()=>({locatedRouteId:routeId,offers:[route]})},
    code('function resolveDeliveryTargetSnapshot','function isDeliveryPoiOwnedBy')+
    code('function getUnifiedMapPlaces','const MAP_FAVORITES_KEY')+
    'return {places:getUnifiedMapPlaces(),target:resolveDeliveryTargetSnapshot}');
  const pin=places.find(p=>p.routeId===routeId);
  assert.deepEqual(pin.world,target({locatedRouteId:routeId}).world);
  assert.equal(pin.world.x,route.pickup.x);
  assert.equal(pin.world.z,route.pickup.z);
});
