import {CHARACTER_BODY} from './character.mjs';

// Both controllers receive the same per-world mobility object.
const bellListeners=new WeakMap();
export function notifyBikeBell(mobility,origin,radius){
  bellListeners.get(mobility)?.(origin,radius);
}

export function createWorldNpc({
    bodySlots,bodies,npcs,player,npcId,riding,BIKE_BODY,
    ACTOR_BODY,bikeBodyPoints,mobility,keyAt,citizenScenery,entries,findEntry,
    streetPresence,isHistoricAlley,roadStation,authoredSurface,rainShelter,citizenActivity,citizenBehavior,
    npcGlowThreshold,camera,npcCameraDirection,nearViewCone,standingSupport,visualDetails,npcView,
    npcViewMatrix,dampAngle,advanceCitizenActivity,corridorFor,companionPace,citizenSpeed,shouldDeferNpcStep,
    npcViewSphere,clamp,enqueueNpcWidth,pedestrianLane,walkStep,sweepActors,acceptedActorSupport,
    bodyHeading,scenicHeading,npcWidthTasks,npcState
}){
  function reactToBell(origin,radius){
    const fx=Math.sin(origin.heading),fz=-Math.cos(origin.heading);
    for(const npc of npcs){
      const p=npc.root.position,dx=p.x-origin.x,dz=p.z-origin.z;
      const distance=Math.hypot(dx,dz);
      if(npc.namedNpc||citizenActivity(npc.citizen).held||Math.abs(p.y-origin.y)>.65||
        distance>radius||dx*fx+dz*fz<=.45*distance)continue;
      npc.bellReaction={origin,remaining:.85,lane:npc.currentLane??npc.laneOffset??0};
    }
  }
  bellListeners.set(mobility,reactToBell);
  function writeActorBody(index,id,position,velocity){
    const body=bodySlots[index]??(bodySlots[index]={});
    body.id=id;body.x=position.x;body.y=position.y;body.z=position.z;
    body.vx=velocity?.x??0;body.vz=velocity?.z??0;
    bodies[index]=body;
  }

  function refreshActorBodies(){
    bodies.length=npcs.length+1;
    writeActorBody(0,'player',player,npcState.moveVelocity);
    for(let i=0;i<npcs.length;i++)writeActorBody(i+1,npcId(npcs[i]),npcs[i].root.position,npcs[i].velocity);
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
      if(layerChanged||expired(npc.shelter,.25)){
        const floor=support===undefined?authoredSurface(p.x,p.z,p.y):support;
        npc.shelter={kind:rainShelter({x:p.x,y:p.y+CHARACTER_BODY.eyeY,z:p.z},floor,entries.values()),
          layer:floor?.id??null,...stamp(.25,npc.shelter)};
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
    const mode=behavior==='selfie'?photoPose():behavior==='photo'?'photo':
      behavior==='walk'&&npc.locomotion==='walk'?'walk':'idle';
    const umbrellaOpen=context.weather==='rain'&&context.shelter==='outdoor'&&!npc.citizen.interruptions.photo&&behavior!=='photo';
    const glowActive=npcState.clockSample ? npcState.clockSample.glow.npc>npcGlowThreshold : npcState.timeMode!=='day'&&npcState.facadeGlowCurrent>npcGlowThreshold;
    const handGlow=glowActive&&(behavior==='walk'||behavior==='look');
    const lantern=context.region!=='street';
    const previous=npc.poseState;
    if(dt>0||!previous||previous.mode!==mode||previous.umbrellaOpen!==umbrellaOpen||previous.handGlow!==handGlow||previous.lantern!==lantern){
      npc.pose({mode,umbrellaOpen,handGlow,lantern,polish:streetPresence&&behavior==='look',phase:mode==='walk'?npc.gaitPhase:npc.citizen.phase,
        speed:Math.hypot(npc.velocity?.x??0,npc.velocity?.z??0),dt});
      npc.poseState={mode,umbrellaOpen,handGlow,lantern};
      npcState.peopleDirty=true;
    }
    npc.behavior=behavior;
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
    for(const npc of npcs){npc.deferredMove=0;npc.lodRevision=-1;syncNpcPose(npc);}
    syncNpcVisibility();
    npcState.peopleDirty=true;
  }

  function npcStandingSupport(p,options){
    return standingSupport(p,{...options,endpointClear:options.supportReferenceY==null});
  }

  function updateNpcs(dt,viewChanged=false,frame) {
    const neighbors=refreshActorBodies();
    const forwardX=Math.sin(player.yaw),forwardZ=-Math.cos(player.yaw);
    const useLod=dt>0&&!viewChanged&&!npcState.photoMode&&!npcState.activeConversation&&visualDetails.distantNpcLod!==false;
    if(useLod){
      camera.updateMatrixWorld();
      npcView.setFromProjectionMatrix(npcViewMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),camera.coordinateSystem,camera.reversedDepth);
    }
    const sameFrame=frame!==undefined&&frame===npcState.lastNpcFrame;
    if(dt>0&&!sameFrame)npcState.npcUpdateParity^=1;
    if(dt>0)npcState.lastNpcFrame=frame;
    for (let i=0;i<npcs.length;i++) {
      const npc=npcs[i],id=npcId(npc),position=npc.root.position;
      // Spawn refreshes must not reset an already animated person's gait.
      if(dt===0&&npc.surfaceInitialized)continue;
      let context=npcEnvironment(npc);
      if(npc.namedNpc){
        npc.citizen.phase+=dt;
        npc.surfaceInitialized=true;
        const heading=citizenActivity(npc.citizen).heading;
        if(Number.isFinite(heading))npc.root.rotation.y=dampAngle(npc.root.rotation.y,heading,dt,12);
        syncNpcPose(npc,dt,context);
        continue;
      }
      advanceCitizenActivity(npc.citizen,dt,context);
      const activity=citizenActivity(npc.citizen),held=activity.held,behavior=citizenBehavior(activity,context);
      const bell=held?null:npc.bellReaction;
      if(bell)bell.remaining-=dt;
      if(held||bell?.remaining<=0)npc.bellReaction=null;
      const partner=npc.companionId&&npcs.find(n=>npcId(n)===npc.companionId);
      const support=corridorFor(npc.road);
      const width=partner&&support?support.layout(npc.pathDistance,npc.copy,npc.currentLane).pathWidth:npc.pathWidth;
      const speed=companionPace({width,direction:npc.direction,distance:npc.pathDistance,stagger:npc.copy===0?-.7:.7},partner&&{
        direction:partner.direction,distance:partner.pathDistance,speed:partner.speed,
        walking:citizenActivity(partner.citizen).kind==='walk',
      },citizenSpeed(npc.citizen,context));
      let deferred=false;
      if(useLod&&!bell&&!held&&behavior==='walk'&&npc.behavior==='walk'&&npc.lodRevision===npcState.spatialRevision){
        npc.lodParity??=Array.from(id).reduce((n,c)=>n^c.charCodeAt(0),0)&1;
        if(shouldDeferNpcStep({frameParity:npcState.npcUpdateParity,idParity:npc.lodParity,deferred:sameFrame?0:npc.deferredMove,position,player,neighbors,id})){
          npcViewSphere.center.set(position.x-npcState.renderOriginX,position.y+1,position.z-npcState.renderOriginZ);
          npcViewSphere.radius=2;
          deferred=!npcView.intersectsSphere(npcViewSphere);
        }
      }
      if(deferred){
        npc.deferredMove=Math.min((npc.deferredMove??0)+dt,.05);
        syncNpcPose(npc,0,context);
        continue;
      }
      let remaining=dt;
      const maxStep=npc.deferredMove>0?.05:dt;
      if(dt>0){
        if(!held&&behavior==='walk')remaining+=npc.deferredMove??0;
        npc.deferredMove=0;
      }
      npc.velocity={x:0,z:0};npc.locomotion='idle';
      // Locomotion follows the person's current activity. Proximity alone must
      // not make someone abandon looking, taking a photo or a conversation.
      while (!held && behavior === 'walk' && npc.path.length >= 2 && remaining>1e-9) {
        const dt=Math.min(maxStep,remaining);
        remaining-=dt;
        if (npc.pathTotalLength === undefined) npc.pathTotalLength = npc.path.reduce((sum, p, i) => i ? sum + Math.hypot(p.x - npc.path[i - 1].x, p.z - npc.path[i - 1].z) : sum, 0);
        const total = npc.pathTotalLength;
        let next = npc.pathDistance + npc.direction * speed * dt;
        if (next < ACTOR_BODY.radius || next > total-ACTOR_BODY.radius) { npc.direction *= -1; next = clamp(next, ACTOR_BODY.radius, total-ACTOR_BODY.radius); }
        const corridor=corridorFor(npc.road),station=distance=>corridor?corridor.station(distance):roadStation(npc.path,npc.pathFrames,distance);
        // Walking people may adjust within their usable path, with the same
        // body and surface checks for every neighbor; the player has no priority.
        const at=corridor?corridor.at(next,npc.currentLane,enqueueNpcWidth):station(next),old=npc.root.position,limit=corridor?at.maxLane:npc.maxLane,minLane=corridor?at.minLane:npc.minLane;
        npc.currentLane??=npc.laneOffset||0;
        const laneCentre=(minLane+limit)/2,laneRadius=(limit-minLane)/2,normalLength=Math.hypot(at.nx,at.nz)||1;
        const laneScale=corridor?normalLength:1;
        let goal=laneCentre+pedestrianLane({position:old,velocity:{x:at.tx*npc.direction*speed,z:at.tz*npc.direction*speed},normal:{x:at.nx/normalLength,z:at.nz/normalLength},lane:(npc.currentLane-laneCentre)*laneScale,preferredLane:((npc.laneOffset||0)-laneCentre)*laneScale,limit:laneRadius*laneScale,neighbors,excludeId:id})/laneScale;
        if(bell){
          const away=Math.sign((old.x-bell.origin.x)*at.nx+(old.z-bell.origin.z)*at.nz)||1;
          goal=bell.lane+away*.45/laneScale;
        }
        const toward=lane=>npc.currentLane+clamp(clamp(lane,minLane,limit)-npc.currentLane,-1.4*dt/laneScale,1.4*dt/laneScale);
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
          if(step.blocked||Math.abs(y-old.y)>.72||sweepActors(old,{x,y,z},neighbors,id)||
             !acceptedActorSupport(old,{x,z},step,npcStandingSupport))continue;
          selected={...candidate,x,y,z,support:step.support,stable:!step.stepContact&&!step.support&&Math.abs(y-old.y)<.025};break;
        }
        const advanced=selected&&Math.abs(selected.distance-npc.pathDistance)>.002;
        if(selected){const dx=selected.x-old.x,dz=selected.z-old.z,moved=Math.hypot(dx,dz);
          npc.pathDistance=selected.distance;npc.currentLane=selected.lane;npc.surfaceInitialized=true;
          npc.velocity={x:dx/dt,z:dz/dt};npc.locomotion=moved>.002?'walk':'waiting';
          npc.gaitPhase=(npc.gaitPhase||0)+moved*5;npc.root.position.set(selected.x,selected.y,selected.z);
          npc.lodRevision=selected.stable&&moved>.002?npcState.spatialRevision:-1;
          writeActorBody(i+1,id,npc.root.position,npc.velocity);
          context=npcEnvironment(npc,selected.support);
          if(moved>.002){npc.citizen.activity.heading=null;if(!bell)npc.root.rotation.y=dampAngle(npc.root.rotation.y,bodyHeading(dx,dz),dt,12);}
        }else{npc.velocity={x:0,z:0};npc.locomotion='waiting';npc.lodRevision=-1;}
        // A blocked pedestrian can turn around on their existing path. The
        // next step still goes through the same swept and standing checks.
        npc.blockedMoveTime=advanced?0:(npc.blockedMoveTime??0)+dt;
        if(npc.blockedMoveTime>=2){
          npc.direction*=-1;npc.blockedMoveTime=0;
        }
      }
      let heading=activity.heading;
      if(behavior==='look'&&context.region!=='street'){
        const p=npc.root.position,target=npc.scenery.target;
        heading=scenicHeading(p,target);
        if(heading===null){
          const road=roadStation(npc.path,npc.pathFrames,npc.pathDistance);
          heading=bodyHeading(road.tx*npc.direction,road.tz*npc.direction);
        }
      }
      if(bell)heading=bodyHeading(bell.origin.x-position.x,bell.origin.z-position.z);
      if((bell||npc.locomotion!=='walk')&&Number.isFinite(heading))npc.root.rotation.y=dampAngle(npc.root.rotation.y,heading,dt,12);
      syncNpcPose(npc,dt,context);
      writeActorBody(i+1,id,npc.root.position,npc.velocity);
    }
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
  }
  return {reactToBell,refreshActorBodies,npcEnvironment,photoPose,syncNpcPose,syncNpcVisibility,syncNpcPoses,updateNpcs};
}
