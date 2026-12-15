import {ECONOMY_CODES as C,economyResult} from './economy-core.mjs';
import {normalizeDeliveryRun} from './delivery-contract.mjs';
import {createDeliveryProgress,qualifyDeliveryPickup} from './delivery.mjs';
import {getDeliveryRoute} from './delivery-routes.mjs';
import {RIDE_INVITE_MS,resolveVehicleEntitlement,sanitizeRideDisplay} from './scooter-contract.mjs';

const activeChallenge = new Set(['invited','staging','racing']);
const accepted = result => result === true || result?.accepted === true;

export function createScooterSession({world,openStore,newOperationId,onCommit=()=>{},onChange=()=>{},
  canMove=()=>true,now=Date.now}) {
  let store,ready,snapshot,selected='bike',rentalRide,workflow,disposed=false,sceneRevision=0;
  let evidenceRevision,attemptedCheckpoint,mountRevision;
  let writes=Promise.resolve(),challenge=null,room=null,outgoingUntil=0,replyPending=null;
  const pending=new Map();
  const entitlement=(kind=selected)=>resolveVehicleEntitlement(snapshot&&{...snapshot,nowMs:now()},kind);
  const travel=()=>world.getTravelState?.()??world.getState();
  const mobility=()=>travel().mobility;
  const ride=()=>sanitizeRideDisplay(world.getRideDisplay?.());
  const delivery=()=>normalizeDeliveryRun(snapshot?.delivery);

  function receive(result,{initial=false}={}) {
    if(disposed)return result;
    if(result.ok){
      snapshot=result.snapshot;
      const run=delivery();
      if(initial||result.effects.some(effect=>effect.type.startsWith('delivery-')||
          (effect.type==='reward-settled'&&effect.runId))){
        const advanced=result.effects.some(effect=>effect.type==='delivery-advanced');
        if(!advanced||!workflow?.acknowledge(run))workflow=createDeliveryProgress(getDeliveryRoute(run.routeId),run);
        attemptedCheckpoint=undefined;
      }
      if(!rentalRide&&entitlement().kind!==selected)selected='bike';
      world.setVehicleLoadout?.(rentalRide?.loadout??entitlement('scooter').loadout);
      onCommit(result,{initial});
    }else if(initial||result.code===C.DB_UNAVAILABLE||result.code===C.STORE_CLOSED){
      snapshot=undefined;selected='bike';workflow=null;
      world.setVehicleLoadout?.(entitlement().loadout);
      onCommit(result,{initial});
    }
    onChange();
    return result.ok?result:economyResult(result.code);
  }

  function initialize(){
    if(ready)return ready;
    store=openStore({
      canMountScooter:()=>canMove()&&mountRevision===sceneRevision&&accepted(world.canMountVehicle?.('scooter')),
      deliveryWorld:{getRoute:getDeliveryRoute,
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

  function writeVehicle(method,{sku,quantity,operationId=newOperationId()}={}){
    const input=method==='purchase'?{sku,quantity:quantity??1,operationId}:{sku,operationId};
    return serialize(`${method}:${sku}`,async()=>receive(await store[method](input)));
  }

  function select(kind){
    return serialize('select:'+kind,()=>{
      if(!['bike','scooter'].includes(kind))return economyResult(C.INVALID_ID);
      if(kind==='scooter'&&!rentalRide&&entitlement(kind).kind!==kind)return economyResult(C.VEHICLE_REQUIRED);
      selected=kind;onChange();
      return economyResult(C.OK);
    });
  }

  function mountRental(revision){
    if(disposed||!canMove()||revision!==sceneRevision)return economyResult(C.MOUNT_FAILED);
    world.setVehicleLoadout?.(rentalRide.loadout);
    const result=world.requestVehicleMount?.('scooter');
    rentalRide.mounted=accepted(result);
    return rentalRide.mounted?result:economyResult(C.MOUNT_FAILED);
  }

  async function endRental(){
    if(!rentalRide)return;
    const result=await store.endVehicleRide({operationId:rentalRide.operationId});
    if(result.ok||result.code===C.NO_ACTIVE_RIDE){
      rentalRide=null;
      if(result.ok)receive(result);
      else {if(entitlement().kind!==selected)selected='bike';onChange();}
    }
    return result;
  }

  function toggleVehicle(){
    const revision=sceneRevision;
    return serialize('mount',async()=>{
      if(!canMove()||revision!==sceneRevision)return economyResult(C.MOUNT_FAILED);
      if(mobility()?.mode!=='walk'||selected==='bike')return world.requestBikeToggle();
      if(rentalRide){
        if(!rentalRide.mounted)return mountRental(revision);
        const ended=await endRental();
        if(ended&&!ended.ok&&ended.code!==C.NO_ACTIVE_RIDE)return ended;
      }
      const available=entitlement();
      if(available.kind!=='scooter')return world.requestBikeToggle();
      if(available.source==='owned'){
        world.setVehicleLoadout?.(available.loadout);
        return world.requestVehicleMount?.('scooter')??economyResult(C.MOUNT_FAILED);
      }
      mountRevision=revision;
      const result=await store.beginVehicleRide({kind:'scooter',operationId:newOperationId()}).finally(()=>{mountRevision=undefined;});
      if(!result.ok)return receive(result);
      const vehicle=result.effects.find(effect=>effect.type==='vehicle-ride-started');
      if(disposed)return economyResult(C.STORE_CLOSED);
      if(vehicle.source!=='rental'){
        receive(result);
        return canMove()&&revision===sceneRevision?world.requestVehicleMount?.('scooter')??economyResult(C.MOUNT_FAILED):economyResult(C.MOUNT_FAILED);
      }
      // Keep a committed first mount available if a panel or an obstacle intervenes.
      rentalRide={...vehicle,mounted:false};
      receive(result);
      return mountRental(revision);
    });
  }

  function observeMobility(){
    if(rentalRide?.mounted&&mobility()?.mode==='walk')return serialize('end-rental',endRental);
  }

  function resetMotion(){sceneRevision++;evidenceRevision=undefined;workflow?.reset();}

  function resetPosition(){
    resetMotion();
    if(challenge?.status==='racing')challengeAction('leave');
  }

  function beginDelivery(routeId){
    const revision=sceneRevision;
    return serialize('begin-delivery',async()=>{
      const route=getDeliveryRoute(routeId);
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
    if(evidenceRevision!==state.positionRevision)workflow.reset();
    evidenceRevision=state.positionRevision;
    if(state.dtMs>0)workflow.sample(state,state.dtMs,state.kind);
  }

  function advanceDelivery({retry=false}={}){
    const pendingInput=workflow?.getAdvanceInput();
    if(!pendingInput||!canMove()||(!retry&&attemptedCheckpoint===pendingInput.checkpointId))return;
    attemptedCheckpoint=pendingInput.checkpointId;
    return serialize('advance-delivery',async()=>{
      const input=workflow?.getAdvanceInput();
      if(!input||!canMove())return economyResult(C.INVALID_RIDE_EVIDENCE);
      return receive(await store.advanceDelivery(input));
    });
  }

  function completeDelivery(){
    const {runId}=delivery();
    return serialize('complete:'+runId,async()=>{
      if(delivery().runId!==runId)return economyResult(C.NO_ACTIVE_DELIVERY);
      if(delivery().status==='completed')return economyResult(C.DUPLICATE_SETTLEMENT);
      const input=workflow?.getCompleteInput();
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

  return {
    initialize,get store(){return store;},get mountPending(){return pending.has('mount')&&selected==='scooter';},
    writeVehicle,select,toggleVehicle,observeMobility,resetMotion,resetPosition,
    beginDelivery,sampleDelivery,advanceDelivery,completeDelivery,cancelDelivery,ride,
    setRoom,receiveChallenge,challengeAction,sendHorn:display=>display&&room?.act('ride_horn',{}),
    view:()=>({selected,entitlement:entitlement('scooter'),available:Boolean(snapshot),run:delivery(),
      advancePending:Boolean(workflow?.getAdvanceInput()),canComplete:Boolean(workflow?.getCompleteInput()),
      challenge,inviting:outgoingUntil>now()}),
    dispose(){disposed=true;room=null;challenge=null;workflow=null;store?.close();},
  };
}
