import {CHARACTER_BODY} from './character.mjs';
import {createVisualStaggerPolicy} from './frame-context.mjs';
import {registerActorShelter} from './actor-presentation.mjs';
import {
  applyNpcVenueToyPose,
  buildVenueOccupancyMap,
  interruptNpcVenueActivity,
  isVenueActivityActive,
  pruneUnloadedVenueActivities,
  resolveNpcVenuePose,
  updateNpcVenueActivity,
} from './npc-venue-activities.mjs';

// Both controllers receive the same per-world mobility object.
const bellListeners=new WeakMap();
const BLOCKED_WAIT_TRIGGER=2;
const BLOCKED_WAIT_MIN=1.5;
const BLOCKED_WAIT_MAX=3.0;
const BLOCKED_TURN_COOLDOWN=3.0;

function blockedNpcHash(key){
  let hash=2166136261;
  const text=String(key??'');
  for(let i=0;i<text.length;i++){
    hash^=text.charCodeAt(i);
    hash=Math.imul(hash,16777619);
  }
  return (hash>>>0)/4294967295;
}

function blockedWaitDuration(npc,id){
  const seed=npc?.citizen?.profile?.seed;
  const key=Number.isFinite(seed)?`${id}:${seed}`:String(id??'');
  return BLOCKED_WAIT_MIN+blockedNpcHash(key)*(BLOCKED_WAIT_MAX-BLOCKED_WAIT_MIN);
}

function clearBlockedWait(npc){
  npc.blockedWaitState=null;
  npc.blockedWaitRemaining=0;
  npc.blockedLookHeading=null;
}

export function notifyBikeBell(mobility,origin,radius){
  bellListeners.get(mobility)?.(origin,radius);
}

export function createWorldNpc({
    bodySlots,bodies,npcs,player,npcId,riding,BIKE_BODY,
    ACTOR_BODY,bikeBodyPoints,mobility,keyAt,citizenScenery,entries,findEntry,
    streetPresence,isHistoricAlley,roadStation,authoredSurface,rainShelter,citizenActivity,citizenBehavior,
    npcGlowThreshold,camera,npcCameraDirection,nearViewCone,standingSupport,visualDetails,
    dampAngle,advanceCitizenActivity,corridorFor,companionPace,citizenSpeed,
    clamp,enqueueNpcWidth,pedestrianLane,walkStep,sweepActors,acceptedActorSupport,
    bodyHeading,scenicHeading,npcWidthTasks,npcState,queryNpcBodies,playerEyeHeight=()=>CHARACTER_BODY.eyeY
}){
  const visualPolicy=createVisualStaggerPolicy({nearDist:35,midDist:100,midHz:15,farHz:5,baseHz:60});
  let visualTime=0,visualTick=0,lastNpcFrame,lastSpatialRevision=npcState.spatialRevision,npcSimFrame=0,npcSimCursor=0;
  let playerCover;
  const motionPreference=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reducedMotion=()=>Boolean(visualDetails?.reducedMotion || motionPreference?.matches);
  npcState.presentationReducedMotion=reducedMotion;
  registerActorShelter(camera, mode=>{
    if(mode!=='rain'){playerCover=undefined;return 'outdoor';}
    const {x,y,z,groundY}=player, revision=npcState.spatialRevision,eyeY=playerEyeHeight();
    const now=performance.now();
    if(playerCover?.x===x&&playerCover.y===y&&playerCover.z===z&&playerCover.groundY===groundY&&
      playerCover.revision===revision&&playerCover.eyeY===eyeY&&now<playerCover.expires)return playerCover.kind;
    const floor=authoredSurface(x,z,groundY);
    const kind=rainShelter({x,y:y+eyeY,z},floor,entries.values());
    playerCover={x,y,z,groundY,revision,eyeY,kind,expires:now+100};
    return kind;
  }, value=>{
    npcState.presentationQuality=value;
    for(const npc of npcs)syncNpcPose(npc);
  }, reducedMotion);
  function reactToBell(origin,radius){
    const fx=Math.sin(origin.heading),fz=-Math.cos(origin.heading);
    for(const npc of npcs){
      const p=npc.root.position,dx=p.x-origin.x,dz=p.z-origin.z;
      const distance=Math.hypot(dx,dz);
      if(npc.namedNpc||citizenActivity(npc.citizen).held||Math.abs(p.y-origin.y)>.65||
        distance>radius||dx*fx+dz*fz<=.45*distance)continue;
      npc.bellReaction={origin,remaining:.85,lane:npc.currentLane??npc.laneOffset??0};
      if(interruptNpcVenueActivity(npc,'bell',6)){npc._matrixDirty=true;npcState.peopleDirty=true;}
    }
  }
  bellListeners.set(mobility,reactToBell);
  function writeActorBody(index,id,position,velocity,body=bodySlots[index]??(bodySlots[index]={})){
    body.id=id;body.x=position.x;body.y=position.y;body.z=position.z;
    body.vx=velocity?.x??0;body.vz=velocity?.z??0;
    bodies[index]=body;
  }

  function writeNpcBody(index,npc){
    writeActorBody(index,npcId(npc),npc.root.position,npc.velocity,npc.actorBody??(npc.actorBody={}));
  }

  function refreshActorBodies(){
    bodies.length=npcs.length+1;
    writeActorBody(0,'player',player,npcState.moveVelocity);
    for(let i=0;i<npcs.length;i++)writeNpcBody(i+1,npcs[i]);
    bodies[0].radius=riding()?BIKE_BODY.radius:ACTOR_BODY.radius;
    bodies[0].height=riding()?BIKE_BODY.height:ACTOR_BODY.height;
    if(riding())for(const end of bikeBodyPoints(player,mobility.heading).filter((_,i)=>i!==1)){
      bodies.push({...end,id:'player',vx:npcState.moveVelocity.x,vz:npcState.moveVelocity.z});
    }
    if(mobility.parked)for(const point of bikeBodyPoints(mobility.parked,mobility.parked.heading)){
      bodies.push({...point,id:'parked-bike',height:1.15,vx:0,vz:0});
    }
    return bodies;
  }

  function npcEnvironment(npc,support){
    const p=npc.root.position,chunk=keyAt(p.x,p.z),phase=npc.citizen.phase;
    const expired=(cache,radius)=>!cache||cache.revision!==npcState.spatialRevision||cache.chunk!==chunk||
      (p.x-cache.x)**2+(p.z-cache.z)**2>=radius**2||phase>=cache.expires;
    const stamp=(interval,previous)=>({x:p.x,z:p.z,revision:npcState.spatialRevision,chunk,
      expires:phase+interval*(previous?1:.25+.75*(npc.citizen.profile.seed%101)/100)});

    if(expired(npc.scenery,1.5)){
      const scenery=citizenScenery(p,entries.values());
      const entry=findEntry(p.x,p.z);
      const gate=entry?.heritageSites?.filter(site=>site.id==='academy-axis').flatMap(site=>site.signs??[])
        .find(({point,y})=>Math.abs(p.y-y)<5&&Math.hypot(p.x-point[0],p.z-point[1])<22);
      if(streetPresence&&gate){scenery.region='heritage';scenery.target={x:gate.point[0],z:gate.point[1]};}
      else if(streetPresence&&isHistoricAlley(npc.road)){
        const at=roadStation(npc.path,npc.pathFrames,npc.pathDistance),side=npc.currentLane<0?-1:1;
        scenery.region='heritage';scenery.target={x:at.x+at.nx*side*(npc.road.width/2+2),z:at.z+at.nz*side*(npc.road.width/2+2)};
      }
      npc.scenery={...scenery,...stamp(1,npc.scenery)};
    }
    if(npcState.weather==='rain'){
      const layerChanged=support!==undefined&&(support?.id??null)!==npc.shelter?.layer;
      const eyeY=npc.getBodyAnchors?.().eyeY??CHARACTER_BODY.eyeY;
      if(layerChanged||npc.shelter?.eyeY!==eyeY||expired(npc.shelter,.25)){
        const floor=support===undefined?authoredSurface(p.x,p.z,p.y):support;
        npc.shelter={kind:rainShelter({x:p.x,y:p.y+eyeY,z:p.z},floor,entries.values()),
          layer:floor?.id??null,eyeY,...stamp(.25,npc.shelter)};
      }
    }else npc.shelter=null;
    return {time:npcState.timeMode,weather:npcState.weather,shelter:npc.shelter?.kind??'outdoor',region:npc.scenery.region};
  }

  function photoPose(){
    if(npcState.photoOptions.pose==='stand')return 'stand';
    if(npcState.photoOptions.pose==='camera')return 'photo';
    return npcState.photoOptions.view==='selfie'?'selfie':'photo';
  }

  function syncNpcPose(npc,dt=0,context=npcEnvironment(npc)){
    const activity=citizenActivity(npc.citizen),behavior=citizenBehavior(activity,context);
    const baseMode=behavior==='selfie'?photoPose():behavior==='photo'?'photo':
      behavior==='walk'&&npc.locomotion==='walk'?'walk':'idle';
    const umbrellaOpen=context.weather==='rain'&&context.shelter==='outdoor'&&!npc.citizen.interruptions.photo&&behavior!=='photo'&&behavior!=='selfie';
    const glowActive=npcState.clockSample ? npcState.clockSample.glow.npc>npcGlowThreshold : npcState.timeMode!=='day'&&npcState.facadeGlowCurrent>npcGlowThreshold;
    const handGlow=glowActive&&(behavior==='walk'||behavior==='look');
    const lantern=context.region!=='street';
    const previous=npc.poseState;
    const quality=npcState.presentationQuality??'medium', reduced=npcState.presentationReducedMotion?.()??false;
    const venuePose=activity.held||umbrellaOpen?null:resolveNpcVenuePose(npc,{reducedMotion:reduced});
    applyNpcVenueToyPose(npc,venuePose);
    const waitingLook=npc.blockedWaitState==='waiting'&&npc.locomotion==='waiting'&&!activity.held&&!venuePose;
    const mode=venuePose?venuePose.mode:baseMode;
    const polish=venuePose?venuePose.polish:streetPresence&&(behavior==='look'||waitingLook);
    const phase=venuePose?venuePose.phase:mode==='walk'?npc.gaitPhase:npc.citizen.phase;
    const venueSignature=venuePose?.signature??'';
    if(dt>0||!previous||previous.mode!==mode||previous.umbrellaOpen!==umbrellaOpen||previous.handGlow!==handGlow||previous.lantern!==lantern||
      previous.quality!==quality||previous.reduced!==reduced||previous.venueSignature!==venueSignature){
      npc.pose({mode,umbrellaOpen,handGlow,lantern,polish,phase,
        speed:Math.hypot(npc.velocity?.x??0,npc.velocity?.z??0),dt,quality,reducedMotion:reduced});
      npc.poseState={mode,umbrellaOpen,handGlow,lantern,quality,reduced,venueSignature};
      npc._matrixDirty=true;
      npcState.peopleDirty=true;
    }
    npc.behavior=venuePose?venuePose.kind:behavior;
  }

  function syncNpcVisibility() {
    camera.getWorldDirection(npcCameraDirection);
    const horizontal=Math.hypot(npcCameraDirection.x,npcCameraDirection.z);
    for(const npc of npcs){
      const p=npc.root.position;
      const closeToLens=!npcState.photoMode&&!npcState.activeConversation&&horizontal>.01&&Math.abs(p.y+1.1-camera.position.y)<1.25&&
        nearViewCone(p.x-npcState.renderOriginX-camera.position.x,p.z-npcState.renderOriginZ-camera.position.z,
          npcCameraDirection.x/horizontal,npcCameraDirection.z/horizontal,1.9,.55);
      const visible=!npcState.captureHidesNpcs&&!(npcState.photoMode&&npcState.photoOptions.hideNpcs)&&!closeToLens;
      if(npc.root.visible!==visible){npc.root.visible=visible;npcState.peopleDirty=true;}
    }
  }

  function syncNpcPoses(){
    for(const npc of npcs)refreshNpcPose(npc,npcEnvironment(npc));
    syncNpcVisibility();
    npcState.peopleDirty=true;
  }

  function refreshNpcPose(npc,context){
    syncNpcPose(npc,npc.visualDt??0,context);
    npc.visualDt=0;
    npc._matrixDirty=true;
  }

  function presentNpcPoses(dt,forceImmediate=false){
    visualTime+=dt;
    const nextTick=Math.floor(visualTime*60+1e-8);
    const force=forceImmediate||npcState.photoMode||npcState.activeConversation||visualDetails.distantNpcLod===false;
    for(const npc of npcs){
      if(!npc.visualDt)continue;
      const p=npc.root.position,distance=Math.hypot(p.x-player.x,p.y-player.y,p.z-player.z);
      let due=force||distance<=35;
      // At low or irregular frame rates, consider every phase crossed since presentation.
      for(let tick=Math.max(visualTick+1,nextTick-11);!due&&tick<=nextTick;tick++){
        due=visualPolicy.shouldRefresh(npcId(npc),distance,tick);
      }
      if(due)refreshNpcPose(npc,npc.visualContext);
    }
    visualTick=nextTick;
  }

  function npcStandingSupport(p,options){
    return standingSupport(p,{...options,endpointClear:options.supportReferenceY==null});
  }

  function updateNpcs(dt,viewChanged=false,frame,present=true) {
    const neighbors=refreshActorBodies();
    const forwardX=Math.sin(player.yaw),forwardZ=-Math.cos(player.yaw);
    const sameFrame=frame!==undefined&&frame===lastNpcFrame;
    if(dt>0){lastNpcFrame=frame;npcSimFrame++;}
    if(lastSpatialRevision!==npcState.spatialRevision){
      if(pruneUnloadedVenueActivities(npcs,entries)>0){for(const n of npcs)n._matrixDirty=true;npcState.peopleDirty=true;}
      lastSpatialRevision=npcState.spatialRevision;
    }
    const activeVenueCounts=buildVenueOccupancyMap(npcs);
    const npcCount=npcs.length;
    const npcBudgetEnabled=dt>0&&!npcState.photoMode&&!npcState.activeConversation&&npcCount>0;
    const npcLoopDeadline=npcBudgetEnabled?performance.now()+3.5:Infinity;
    const startIdx=npcCount>0?(npcSimCursor%npcCount):0;
    let nextCursor=startIdx;
    for (let step=0;step<npcCount;step++) {
      const i=(startIdx+step)%npcCount;
      const npc=npcs[i],id=npcId(npc),position=npc.root.position;
      // Spawn refreshes must not reset an already animated person's gait.
      if(dt===0&&npc.poseState)continue;
      let stepDt=dt;
      if(npcBudgetEnabled&&!npc.namedNpc){
        const distSq=(position.x-player.x)**2+(position.z-player.z)**2;
        if(step>0&&distSq>225&&performance.now()>=npcLoopDeadline){
          npc.simAccumDt=Math.min((npc.simAccumDt??0)+dt,0.16);
          writeNpcBody(i+1,npc);
          continue;
        }
        const stride=distSq>22500?8:distSq>6400?4:distSq>1225?2:1;
        if(stride>1){
          npc.simAccumDt=(npc.simAccumDt??0)+dt;
          if(((npcSimFrame+i)&(stride-1))!==0){
            writeNpcBody(i+1,npc);
            continue;
          }
          stepDt=Math.min(npc.simAccumDt,0.12);
          npc.simAccumDt=0;
        }else if(npc.simAccumDt){
          stepDt=Math.min(dt+npc.simAccumDt,0.12);
          npc.simAccumDt=0;
        }
      }
      nextCursor=(i+1)%npcCount;
      let context=npcEnvironment(npc);
      const yaw=npc.root.rotation.y;
      if(npc.namedNpc){
        interruptNpcVenueActivity(npc,'named',0);
        npc.citizen.phase+=stepDt;
        npc.surfaceInitialized=true;
        const heading=citizenActivity(npc.citizen).heading;
        if(Number.isFinite(heading))npc.root.rotation.y=dampAngle(npc.root.rotation.y,heading,stepDt,12);
        queueNpcPose(npc,stepDt,context,yaw);
        continue;
      }
      if(npc.turnCooldown>0)npc.turnCooldown=Math.max(0,npc.turnCooldown-stepDt);
      advanceCitizenActivity(npc.citizen,stepDt,context);
      const activity=citizenActivity(npc.citizen),held=activity.held,behavior=citizenBehavior(activity,context);
      const bell=held?null:npc.bellReaction;
      if(bell)bell.remaining-=stepDt;
      if(held||bell?.remaining<=0)npc.bellReaction=null;
      const venue=updateNpcVenueActivity({
        npc,id,dt:stepDt,context,entries,held,bell,
        spatialRevision:npcState.spatialRevision,activeCounts:activeVenueCounts,
      });
      const partner=npc.companionId&&npcs.find(n=>npcId(n)===npc.companionId);
      const support=corridorFor(npc.road);
      const width=partner&&support?support.layout(npc.pathDistance,npc.copy,npc.currentLane).pathWidth:npc.pathWidth;
      const speed=companionPace({width,direction:npc.direction,distance:npc.pathDistance,stagger:npc.copy===0?-.7:.7},partner&&{
        direction:partner.direction,distance:partner.pathDistance,speed:partner.speed,
        walking:citizenActivity(partner.citizen).kind==='walk',
      },citizenSpeed(npc.citizen,context));
      npc.velocity={x:0,z:0};npc.locomotion='idle';
      // Locomotion follows the person's current activity. Proximity alone must
      // not make someone abandon looking, taking a photo or a conversation.
      if (!held && !venue.active && behavior === 'walk' && npc.path.length >= 2 && stepDt>1e-9) {
        if (npc.pathTotalLength === undefined) npc.pathTotalLength = npc.path.reduce((sum, p, i) => i ? sum + Math.hypot(p.x - npc.path[i - 1].x, p.z - npc.path[i - 1].z) : sum, 0);
        const total = npc.pathTotalLength;
        let next = npc.pathDistance + npc.direction * speed * stepDt;
        if (next < ACTOR_BODY.radius || next > total-ACTOR_BODY.radius) { npc.direction *= -1; next = clamp(next, ACTOR_BODY.radius, total-ACTOR_BODY.radius); clearBlockedWait(npc); }
        const corridor=corridorFor(npc.road),station=distance=>corridor?corridor.station(distance):roadStation(npc.path,npc.pathFrames,distance);
        // Walking people may adjust within their usable path, with the same
        // body and surface checks for every neighbor; the player has no priority.
        const at=corridor?corridor.at(next,npc.currentLane,enqueueNpcWidth):station(next),old=npc.root.position,limit=corridor?at.maxLane:npc.maxLane,minLane=corridor?at.minLane:npc.minLane;
        npc.currentLane??=npc.laneOffset||0;
        const laneCentre=(minLane+limit)/2,laneRadius=(limit-minLane)/2,normalLength=Math.hypot(at.nx,at.nz)||1;
        const laneScale=corridor?normalLength:1;
        const localNeighbors=queryNpcBodies?.(old,old,5)??neighbors;
        let goal=laneCentre+pedestrianLane({position:old,velocity:{x:at.tx*npc.direction*speed,z:at.tz*npc.direction*speed},normal:{x:at.nx/normalLength,z:at.nz/normalLength},lane:(npc.currentLane-laneCentre)*laneScale,preferredLane:((npc.laneOffset||0)-laneCentre)*laneScale,limit:laneRadius*laneScale,neighbors:localNeighbors,excludeId:id})/laneScale;
        if(bell){
          const away=Math.sign((old.x-bell.origin.x)*at.nx+(old.z-bell.origin.z)*at.nz)||1;
          goal=bell.lane+away*.45/laneScale;
        }
        const toward=lane=>npc.currentLane+clamp(clamp(lane,minLane,limit)-npc.currentLane,-1.4*stepDt/laneScale,1.4*stepDt/laneScale);
        const candidates=[{distance:next,lane:toward(goal)},{distance:next,lane:npc.currentLane},{distance:next,lane:toward(npc.laneOffset||0)},{distance:next,lane:toward(0)},{distance:npc.pathDistance,lane:toward(goal)}];
        let selected=null;
        for(let c=0;c<candidates.length;c++){const candidate=candidates[c];
          if(candidates.some((p,j)=>j<c&&p.distance===candidate.distance&&p.lane===candidate.lane))continue;
          const p=candidate.distance===next?at:station(candidate.distance);
          if(corridor&&!(enqueueNpcWidth?corridor.fitsNpcEndpoint(p,candidate.lane):corridor.allows(candidate.distance,candidate.lane)))continue;
          const x=p.x+p.nx*candidate.lane,z=p.z+p.nz*candidate.lane,entry=findEntry(x,z);
          if(!entry)continue;const step=walkStep(old,{x,z}),y=step.y;
          const dx=x-player.x,dz=z-player.z;
          if(!npcState.activeConversation&&Math.abs(y-player.y)<ACTOR_BODY.height&&
            nearViewCone(dx,dz,forwardX,forwardZ,2.5,.7)&&
            dx*dx+dz*dz<(old.x-player.x)**2+(old.z-player.z)**2)continue;
          // Commit exactly the accepted support/contact result, as the player
          // does. Re-sampling the lower centre face after a raised leading-foot
          // contact used to place a walking citizen inside the bridge slab.
          const endpoint={x,y,z};
          if(step.blocked||Math.abs(y-old.y)>.72||sweepActors(old,endpoint,
             queryNpcBodies?.(old,endpoint,2*ACTOR_BODY.radius+ACTOR_BODY.gap)??neighbors,id)||
             !acceptedActorSupport(old,{x,z},step,npcStandingSupport))continue;
          selected={...candidate,x,y,z,support:step.support};break;
        }
        const advanced=selected&&Math.abs(selected.distance-npc.pathDistance)>.002;
        if(selected){const dx=selected.x-old.x,dy=selected.y-old.y,dz=selected.z-old.z,moved=Math.hypot(dx,dz);
          npc.pathDistance=selected.distance;npc.currentLane=selected.lane;npc.surfaceInitialized=true;
          npc.velocity={x:dx/stepDt,z:dz/stepDt};npc.locomotion=moved>.002?'walk':'waiting';
          npc.gaitPhase=((npc.gaitPhase||0)+(npc.advanceGait?.(moved,moved/stepDt)??0))%(2*Math.PI);
          npc.root.position.set(selected.x,selected.y,selected.z);
          if(moved>0||dy!==0){npc._matrixDirty=true;npcState.peopleDirty=true;}
          context=npcEnvironment(npc,selected.support);
          if(moved>.002){npc.citizen.activity.heading=null;if(!bell)npc.root.rotation.y=dampAngle(npc.root.rotation.y,bodyHeading(dx,dz),stepDt,12);}
        }else{npc.velocity={x:0,z:0};npc.locomotion='waiting';}
        // A blocked pedestrian pauses briefly in a natural waiting/look state
        // before turning around, and respects a cooldown so narrow-alley
        // head-on encounters do not ping-pong in place.
        if(advanced){
          npc.blockedMoveTime=0;
          clearBlockedWait(npc);
        }else{
          npc.blockedMoveTime=(npc.blockedMoveTime??0)+stepDt;
          if(npc.blockedMoveTime>=BLOCKED_WAIT_TRIGGER){
            if(npc.blockedWaitState!=='waiting'){
              const overshoot=Math.max(0,npc.blockedMoveTime-BLOCKED_WAIT_TRIGGER);
              npc.blockedWaitState='waiting';
              npc.blockedWaitRemaining=Math.max(0,blockedWaitDuration(npc,id)-overshoot);
              const lookSign=blockedNpcHash(`${id}:look`)<0.5?-1:1;
              npc.blockedLookHeading=bodyHeading(at.tx*npc.direction,at.tz*npc.direction)+lookSign*0.35;
            }else{
              npc.blockedWaitRemaining=Math.max(0,(npc.blockedWaitRemaining??0)-stepDt);
            }
            npc.locomotion='waiting';
            if(npc.blockedWaitRemaining<=0&&!(npc.turnCooldown>0)){
              npc.direction*=-1;
              npc.blockedMoveTime=0;
              npc.turnCooldown=BLOCKED_TURN_COOLDOWN;
              clearBlockedWait(npc);
            }
          }
        }
      }else if(npc.blockedWaitState){
        clearBlockedWait(npc);
      }
      let heading=venue.active?venue.heading:activity.heading;
      if(!venue.active&&behavior==='look'&&context.region!=='street'){
        const p=npc.root.position,target=npc.scenery.target;
        heading=scenicHeading(p,target);
        if(heading===null){
          const road=roadStation(npc.path,npc.pathFrames,npc.pathDistance);
          heading=bodyHeading(road.tx*npc.direction,road.tz*npc.direction);
        }
      }
      if(!venue.active&&!bell&&npc.blockedWaitState==='waiting'&&Number.isFinite(npc.blockedLookHeading)){
        heading=npc.blockedLookHeading;
      }
      if(bell)heading=bodyHeading(bell.origin.x-position.x,bell.origin.z-position.z);
      if((bell||npc.locomotion!=='walk')&&Number.isFinite(heading))npc.root.rotation.y=dampAngle(npc.root.rotation.y,heading,stepDt,12);
      queueNpcPose(npc,stepDt,context,yaw);
      writeNpcBody(i+1,npc);
    }
    if(npcBudgetEnabled)npcSimCursor=nextCursor;
    if(dt>0&&!sameFrame&&npcState.corridorRevision===npcState.spatialRevision&&npcWidthTasks.size){
      // Share one budget across all citizens and simulation substeps.
      // Each task yields after a full geometry probe.
      const deadline=performance.now()+.65;
      do{
        const task=npcWidthTasks.values().next().value;
        npcWidthTasks.delete(task);
        if(!task())npcWidthTasks.add(task);
      }while(npcWidthTasks.size&&performance.now()<deadline);
    }
    if(present)presentNpcPoses(dt,viewChanged);
  }

  function queueNpcPose(npc,dt,context,previousYaw){
    const activity=citizenActivity(npc.citizen);
    npc.behavior=!activity.held&&isVenueActivityActive(npc.venueActivity)?npc.venueActivity.kind:citizenBehavior(activity,context);
    if(npc.root.rotation.y!==previousYaw){npc._matrixDirty=true;npcState.peopleDirty=true;}
    npc.visualContext=context;
    npc.visualDt=dt;
    if(dt===0)refreshNpcPose(npc,context);
  }

  return {reactToBell,refreshActorBodies,npcEnvironment,photoPose,syncNpcPose,syncNpcVisibility,syncNpcPoses,updateNpcs,presentNpcPoses,pruneUnloadedVenueActivities};
}
