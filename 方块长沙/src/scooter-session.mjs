import {ECONOMY_CODES as C,economyResult} from './economy-core.mjs';
import {createDeliveryProgress,normalizeDeliveryOrder,qualifyDeliveryPickup} from './delivery.mjs';
import {getDeliveryRoute,resolveDeliveryRouteForRun} from './delivery-routes.mjs';
import {RIDE_INVITE_MS,sanitizeRideDisplay} from './scooter-contract.mjs';
import {resolveUniversalVehicleEntitlement,vehicleSpec} from './vehicle-contract.mjs';

const activeChallenge = new Set(['invited','staging','racing']);
const accepted = result => result === true || result?.accepted === true;

export function createScooterSession({world,openStore,newOperationId,onCommit=()=>{},onChange=()=>{},
  canMove=()=>true,now=Date.now,getPricingContext=()=>undefined,getLocationContext}) {
  let store,ready,snapshot,selected='bike',rentalRide,workflow,disposed=false,sceneRevision=0;
  let evidenceRevision,attemptedCheckpoint,mountRevision;
  let writes=Promise.resolve(),challenge=null,room=null,outgoingUntil=0,replyPending=null;
  const pending=new Map();
  const entitlement=(kind=selected)=>rentalRide?.kind===kind
    ? rentalRide : resolveUniversalVehicleEntitlement(snapshot,kind,now());
  const travel=()=>world.getTravelState?.()??world.getState();
  const mobility=()=>travel().mobility;
  const ride=()=>sanitizeRideDisplay(world.getRideDisplay?.());
  const delivery=()=>normalizeDeliveryOrder(snapshot?.delivery);
  const atDealer=()=>!getLocationContext||getLocationContext().atDealer===true;

  function syncLoadout(){
    const state=mobility();
    const kind=state?.mode==='walk'||!state?.vehicleKind?selected:state.vehicleKind;
    world.setVehicleLoadout?.(entitlement(kind==='bike'?'scooter':kind).loadout);
  }

  function receive(result,{initial=false}={}) {
    if(disposed)return result;
    if(result.ok){
      snapshot=result.snapshot;
      const run=delivery();
      if(initial||result.effects.some(effect=>effect.type.startsWith('delivery-')||
          (effect.type==='reward-settled'&&effect.runId))){
        const advanced=result.effects.some(effect=>effect.type==='delivery-advanced');
        if(!advanced||!workflow?.acknowledge(run))workflow=createDeliveryProgress(resolveDeliveryRouteForRun(run.routeId,run),run);
        attemptedCheckpoint=undefined;
      }
      if(entitlement().kind!==selected)selected='bike';
      syncLoadout();
      onCommit(result,{initial});
    }else if(initial||result.code===C.DB_UNAVAILABLE||result.code===C.STORE_CLOSED){
      snapshot=undefined;selected='bike';workflow=null;rentalRide=null;
      world.setVehicleLoadout?.(entitlement().loadout);
      onCommit(result,{initial});
    }
    onChange();
    return result.ok?result:economyResult(result.code);
  }

  function initialize(){
    if(ready)return ready;
    store=openStore({
      canMountVehicle:({kind,loadout})=>canMove()&&mountRevision===sceneRevision&&
        accepted(world.canMountVehicle?.(kind,loadout)),
      deliveryWorld:{getRoute:routeId=>{
        const run=delivery();
        return resolveDeliveryRouteForRun(routeId,run?.status==='active'&&run.routeId===routeId?run:null);
      },
        verifyCheckpoint:(run,action)=>workflow?.verifyCheckpoint(run,action)===true,
        canComplete:run=>canMove()&&workflow?.canComplete(run)===true},
    });
    ready=(async()=>{
      let result=await store.snapshot();
      // A rental was already consumed before the previous document closed.
      const previousRide=result.snapshot?.vehicleRide;
      if(result.ok&&previousRide&&!disposed){
        const cleanup=await store.endVehicleRide({operationId:previousRide.operationId});
        result=cleanup.code===C.NO_ACTIVE_RIDE?await store.snapshot():cleanup;
      }
      return receive(result,{initial:true});
    })();
    return ready;
  }

  function serialize(key,work){
    if(pending.has(key))return pending.get(key);
    const result=writes.then(async()=>{
      await initialize();
      return disposed?economyResult(C.STORE_CLOSED):work();
    }).finally(()=>pending.delete(key));
    pending.set(key,result);
    writes=result.catch(()=>{});
    return result;
  }

  function commit(work,key=Symbol()){
    return serialize(key,async()=>receive(await work(store)));
  }

  function writeVehicle(method,{sku,quantity,expectedUnitPrice,operationId=newOperationId()}={}){
    return commit(store=>{
      if(!atDealer())return economyResult('dealer_required');
      return store[method](method==='purchase'
        ? {sku,quantity:quantity??1,expectedUnitPrice,operationId,pricingContext:getPricingContext()}
        : {sku,operationId});
    },`${method}:${sku}`);
  }

  function acquire(method,{vehicleId,mode,operationId=newOperationId()}={}){
    return serialize(`${method}:${vehicleId}:${mode??''}`,async()=>{
      if(!atDealer())return economyResult('dealer_required');
      if(method==='tradeInVehicle'&&mobility()?.mode!=='walk'&&mobility()?.vehicleKind===vehicleId){
        return economyResult(C.RIDE_ACTIVE);
      }
      const input={vehicleId,operationId,nowMs:now()};
      if(method==='rentVehicle')Object.assign(input,{mode,pricingContext:getPricingContext()});
      const result=await store[method](input);
      if(result.ok&&!disposed&&method!=='tradeInVehicle')selected=vehicleId;
      return receive(result);
    });
  }

  function select(kind,{restore=false}={}){
    return serialize(`select:${kind}:${restore}`,()=>{
      if(!restore&&!atDealer())return economyResult('dealer_required');
      if(!vehicleSpec(kind))return economyResult(C.INVALID_ID);
      if(entitlement(kind).kind!==kind)return economyResult(C.VEHICLE_REQUIRED);
      selected=kind;syncLoadout();onChange();
      return economyResult(C.OK);
    });
  }

  function mount(available,revision){
    if(disposed||!canMove()||revision!==sceneRevision)return economyResult(C.MOUNT_FAILED);
    world.setVehicleLoadout?.(available.loadout);
    const result=world.requestVehicleMount?.(available.kind);
    if(available===rentalRide)rentalRide.mounted=accepted(result);
    return result??economyResult(C.MOUNT_FAILED);
  }

  async function endRental(){
    if(!rentalRide)return;
    const result=await store.endVehicleRide({operationId:rentalRide.operationId});
    if(result.ok||result.code===C.NO_ACTIVE_RIDE){
      rentalRide=null;
      if(result.ok)receive(result);
      else {if(entitlement().kind!==selected)selected='bike';syncLoadout();onChange();}
    }
    return result.ok||result.code===C.NO_ACTIVE_RIDE?result:receive(result);
  }

  function toggleVehicle(){
    const revision=sceneRevision;
    return serialize('mount',async()=>{
      if(!canMove()||revision!==sceneRevision)return economyResult(C.MOUNT_FAILED);
      if(mobility()?.mode!=='walk'||selected==='bike')return world.requestBikeToggle();
      if(rentalRide){
        if(!rentalRide.mounted&&rentalRide.kind===selected)return mount(rentalRide,revision);
        const ended=await endRental();
        if(ended&&!ended.ok&&ended.code!==C.NO_ACTIVE_RIDE)return ended;
      }
      const available=entitlement();
      if(available.kind==='bike'){selected='bike';onChange();return world.requestBikeToggle();}
      if(available.source==='owned')return mount(available,revision);
      mountRevision=revision;
      const result=await store.beginVehicleRide({kind:selected,operationId:newOperationId()}).finally(()=>{mountRevision=undefined;});
      if(!result.ok)return receive(result);
      const vehicle=result.effects.find(effect=>effect.type==='vehicle-ride-started');
      if(disposed)return economyResult(C.STORE_CLOSED);
      // Keep a committed first mount available if a panel or an obstacle intervenes.
      if(result.snapshot.vehicleRide)rentalRide={...vehicle,mode:'single-rent',mounted:false};
      receive(result);
      const committed=entitlement(vehicle.kind);
      return committed.kind===vehicle.kind?mount(committed,revision):economyResult(C.VEHICLE_REQUIRED);
    });
  }

  function observeMobility(){
    const state=mobility();
    if(rentalRide?.mounted&&state?.mode==='walk')return serialize('end-rental',endRental);
    if(state?.mode==='ride'&&state.vehicleKind&&state.vehicleKind!=='bike'&&
      entitlement(state.vehicleKind).kind!==state.vehicleKind){
      world.requestBikeToggle();
      if(entitlement().kind!==selected){selected='bike';onChange();}
    }
  }

  function resetMotion(){sceneRevision++;evidenceRevision=undefined;workflow?.pause?workflow.pause():workflow?.reset();}

  function resetPosition(){
    sceneRevision++;evidenceRevision=undefined;workflow?.reset();
    if(challenge?.status==='racing')challengeAction('leave');
  }

  function beginDelivery(routeId){
    const revision=sceneRevision;
    return serialize('begin-delivery',async()=>{
      const route=resolveDeliveryRouteForRun(routeId);
      if(!route)return economyResult(C.UNKNOWN_DELIVERY_ROUTE);
      if(!canMove()||revision!==sceneRevision)return economyResult(C.INVALID_DELIVERY_ENDPOINT);
      const input=qualifyDeliveryPickup(route,travel(),newOperationId());
      if(!input)return economyResult(C.INVALID_DELIVERY_ENDPOINT);
      return receive(await store.beginDelivery(input));
    });
  }

  function sampleDelivery(){
    if(!workflow||!canMove())return;
    const state=world.getDeliveryEvidence?.();
    if(!state)return;
    if(evidenceRevision!==undefined&&evidenceRevision!==state.positionRevision)workflow.reset();
    evidenceRevision=state.positionRevision;
    if(state.dtMs>0)workflow.sample(state,state.dtMs,state.kind);
  }

  function advanceDelivery({retry=false}={}){
    const pendingInput=workflow?.getAdvanceInput();
    if(!pendingInput||!canMove()||(!retry&&attemptedCheckpoint===pendingInput.checkpointId))return;
    attemptedCheckpoint=pendingInput.checkpointId;
    return serialize('advance-delivery',async()=>{
      const input=workflow?.getAdvanceInput();
      if(!input||!canMove()){
        attemptedCheckpoint=undefined;
        return economyResult(C.INVALID_RIDE_EVIDENCE);
      }
      return receive(await store.advanceDelivery(input));
    });
  }

  function completeDelivery(){
    const {runId}=delivery();
    return serialize('complete:'+runId,async()=>{
      if(delivery().runId!==runId)return economyResult(C.NO_ACTIVE_DELIVERY);
      if(delivery().status==='completed')return economyResult(C.DUPLICATE_SETTLEMENT);
      if(!canMove())return economyResult(C.INVALID_DELIVERY_ENDPOINT);
      let input=workflow?.getCompleteInput();
      if(!input){
        const pendingAdvance=workflow?.getAdvanceInput();
        if(pendingAdvance){
          const advResult=receive(await store.advanceDelivery(pendingAdvance));
          if(advResult.ok)input=workflow?.getCompleteInput();
        }
      }
      if(!input||!canMove())return economyResult(C.INVALID_DELIVERY_ENDPOINT);
      return receive(await store.completeDelivery(input));
    });
  }

  function cancelDelivery(){
    const {runId}=delivery();
    return serialize('cancel:'+runId,async()=>runId?receive(await store.cancelDelivery({runId})):economyResult(C.NO_ACTIVE_DELIVERY));
  }

  function setRoom(client){room=client;challenge=null;outgoingUntil=0;replyPending=null;onChange();}

  function receiveChallenge(event){
    if(event.status==='unavailable'){outgoingUntil=0;replyPending=null;onChange();return;}
    if(!event.participantIds.includes(event.selfId))return;
    if(challenge?.challengeId!==event.challengeId||event.status!=='invited')replyPending=null;
    challenge=event;outgoingUntil=0;onChange();
  }

  function challengeAction(action,{targetId,routeId,accepted:reply}={}){
    if(action==='invite'){
      if(!getDeliveryRoute(routeId)||activeChallenge.has(challenge?.status)||outgoingUntil>now())return false;
      if(!room?.act('ride_invite',{targetId,routeId}))return false;
      outgoingUntil=now()+RIDE_INVITE_MS;onChange();return true;
    }
    if(!activeChallenge.has(challenge?.status))return false;
    const {challengeId,participantIds,selfId,status}=challenge;
    if(action==='reply'){
      if(status!=='invited'||participantIds[1]!==selfId||replyPending===challengeId)return false;
      if(!room?.act('ride_reply',{challengeId,accepted:reply}))return false;
      replyPending=challengeId;return true;
    }
    if(action==='leave')return room?.act(status==='invited'?'ride_cancel':'ride_leave',{challengeId});
    return false;
  }

  function deliveryViewState(run){
    const zeroRemaining={distanceMeters:0,timeMs:0,checkpoints:0};
    if(run.status!=='active'){
      return {
        deliveryStage:run.status,
        reason:null,
        remaining:zeroRemaining,
        parkProgress:run.status==='completed'?1:0,
      };
    }
    const stage=workflow?.getStageState?.();
    if(!stage){
      return {
        deliveryStage:'enroute',
        reason:'workflow_uninitialized',
        remaining:zeroRemaining,
        parkProgress:0,
      };
    }
    return {
      deliveryStage:stage.deliveryStage,
      reason:!canMove()?'input_blocked':stage.reason,
      remaining:{...stage.remaining},
      parkProgress:stage.parkProgress,
    };
  }

  return {
    initialize,get store(){return store;},get mountPending(){return pending.has('mount')&&selected!=='bike';},
    commit,writeVehicle,entitlement,select,toggleVehicle,observeMobility,resetMotion,resetPosition,
    startTestDrive:input=>acquire('startTestDrive',input),
    rentVehicle:input=>acquire('rentVehicle',input),
    tradeInVehicle:input=>acquire('tradeInVehicle',input),
    beginDelivery,sampleDelivery,advanceDelivery,completeDelivery,cancelDelivery,ride,
    setRoom,receiveChallenge,challengeAction,sendHorn:display=>display&&room?.act('ride_horn',{}),
    view:()=>{
      const run=delivery();
      const stageState=deliveryViewState(run);
      return {selected,entitlement:entitlement('scooter'),available:Boolean(snapshot),run,
        advancePending:Boolean(workflow?.getAdvanceInput()),canComplete:Boolean(workflow?.getCompleteInput()),
        ...stageState,
        challenge,inviting:outgoingUntil>now()};
    },
    dispose(){disposed=true;room=null;challenge=null;workflow=null;store?.close();},
  };
}
