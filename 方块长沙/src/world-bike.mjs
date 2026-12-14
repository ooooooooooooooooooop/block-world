import {notifyBikeBell} from './world-npc.mjs';

export function createWorldBike({
    supportOwners,inWuyiApron,isGroundPatch,wuyiApronRide,pointInPolygon,waterHeightAt,clamp,
    bikeBodyPoints,BIKE_BODY,findEntry,withinBounds,bounds,chunkBoundary,keyAt,
    bodyFootprintFits,sweepActors,entries,segmentHitsFurniture,buildingAt,mobility,emitNotice,
    player,refreshActorBodies,traceWalk,walkStep,standingSupport,ACTOR_HEIGHT,ACTOR_BODY,
    bike,bikeAhead,inflight,stride,footsteps,setAutoWalk,playerMade,
    onPositionReset,notifyState,riding,bikePrefetchKeys,size,chunkSources,loadChunkKey,
    bodyHeading,BIKE_BRAKING,BIKE_MAX_STEP,BIKE_SPEED,stepBike,traceBike,bikeState
}){
  function ridePatch(x,z,reference){
    let result=null;
    for(const owner of supportOwners(x,z)){
      for(const patch of owner.walkSurfaceIndex.footprintPatches(x,z,0,reference,.32)){
        const {a,b,c,metadata}=patch;
        const dx=b[0]-a[0],dz=b[2]-a[2],ex=c[0]-a[0],ez=c[2]-a[2],den=dx*ez-dz*ex;
        const u=((x-a[0])*ez-(z-a[2])*ex)/den,v=(dx*(z-a[2])-dz*(x-a[0]))/den;
        if(Math.min(u,v,1-u-v)<-1e-5)continue;
        const y=a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]);
        const rawBands=metadata.rideBands??(metadata.rideBand?[metadata.rideBand]:
          inWuyiApron(x,z)&&isGroundPatch(owner,metadata)?[wuyiApronRide]:null);
        if(!rawBands&&metadata.footprintOnly&&!metadata.steppedTread)continue;
        const bands=metadata.steppedTread||metadata.kind==='stairs'?null:rawBands;
        const allowed=Boolean(bands?.length)&&bands.every(band=>band.allowed);
        if(result){
          const delta=Math.abs(y-result.y);
          if(delta<.008){
            if(!result.allowed&&allowed)continue;
            if(result.allowed===allowed&&Math.abs(y-reference)>=Math.abs(result.y-reference))continue;
          }else if(Math.abs(y-reference)>=Math.abs(result.y-reference))continue;
        }
        result={y,bands,allowed,
          bridge:metadata.kind==='native-bridge'||bands?.some(band=>band.road?.bridge),
          gx:((b[1]-a[1])*ez-dz*(c[1]-a[1]))/den,
          gz:(dx*(c[1]-a[1])-(b[1]-a[1])*ex)/den};
      }
    }
    return result;
  }

  function bikeWaterAt(entry,x,z,y,patch=null){
    const contains=area=>pointInPolygon(x,z,area.polygon)&&!(area.holes??[]).some(hole=>pointInPolygon(x,z,hole));
    if(entry.dryGroundRegions?.some(contains))return false;
    const water=entry.water?.filter(contains);
    if(!water?.length)return false;
    const floor=patch??ridePatch(x,z,y);
    return !floor?.bridge||!floor.bands?.every(band=>band.allowed)||Math.abs(floor.y-y)>.15||
      water.some(area=>floor.y<=waterHeightAt(area,x,z)+.03);
  }

  function goesAgainstBand(band,x,z,fx,fz){
    if(!band.direction||!band.road)return false;
    let nearest=Infinity,against=false;
    const points=band.road.points;
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,length=dx*dx+dz*dz;
      if(!length)continue;
      const t=clamp(((x-a.x)*dx+(z-a.z)*dz)/length,0,1);
      const error=(x-a.x-dx*t)**2+(z-a.z-dz*t)**2;
      if(error<nearest){nearest=error;against=(dx*fx+dz*fz)*band.direction<0;}
    }
    return against;
  }

  function bikeSite(point,heading,{moving=false,full=true}={}){
    const fx=Math.sin(heading),fz=-Math.cos(heading),rx=-fz,rz=fx;
    let cruise=Infinity,sprint=Infinity,y=null,groundPitch=0;
    for(const wheel of bikeBodyPoints(point,heading)){
      const sides=full?[0,-BIKE_BODY.radius,BIKE_BODY.radius]:[0];
      for(const side of sides){
        const x=wheel.x+rx*side,z=wheel.z+rz*side,entry=findEntry(x,z);
        if(!withinBounds(x,z,bounds))return {reason:'missing-chunk'};
        if(!entry)return {reason:chunkBoundary(keyAt(x,z)).code};
        const patch=ridePatch(x,z,point.y);
        if(!patch?.bands?.length||patch.bands.some(b=>!b.allowed||moving&&goesAgainstBand(b,x,z,fx,fz)))return {reason:'ride-restricted'};
        if(Math.abs(patch.gx*fx+patch.gz*fz)>.12+1e-6||Math.abs(patch.gx*rx+patch.gz*rz)>.08+1e-6)return {reason:'ride-slope'};
        if(patch.y-point.y>.16+1e-5||point.y-patch.y>.24+1e-5)return {reason:'ride-ledge'};
        if(bikeWaterAt(entry,x,z,patch.y,patch))return {reason:'ride-water'};
        if(side===0&&full)for(const [dx,dz] of [[rx,rz],[-rx,-rz],[fx,fz],[-fx,-fz]]){
          const margin=BIKE_BODY.radius+.25,wx=wheel.x+dx*margin,wz=wheel.z+dz*margin;
          const wetEntry=findEntry(wx,wz);
          if(wetEntry&&bikeWaterAt(wetEntry,wx,wz,patch.y))return {reason:'ride-water'};
        }
        if(side===0&&full&&!bodyFootprintFits(entry,x,z,patch.y,BIKE_BODY.radius,.24,metadata=>{
          const bands=metadata.rideBands??(metadata.rideBand?[metadata.rideBand]:[]);
          if(!bands.length&&inWuyiApron(x,z,BIKE_BODY.radius/Math.cos(Math.PI/12))&&isGroundPatch(entry,metadata))return true;
          return !metadata.steppedTread&&metadata.kind!=='stairs'&&bands.length>0&&bands.every(b=>b.allowed);
        }))return {reason:'ride-unsupported'};
        if(side===0&&wheel.x===point.x&&wheel.z===point.z){
          y=patch.y;
          groundPitch=Math.atan(patch.gx*fx+patch.gz*fz);
        }
        for(const band of patch.bands){cruise=Math.min(cruise,band.speedLimit);sprint=Math.min(sprint,band.sprintLimit);}
      }
    }
    return {y:y??point.y,cruise,sprint,groundPitch};
  }

  function bikeProbe(from,to,heading,previousHeading,actors){
    const site=bikeSite(to,heading,{moving:Math.hypot(to.x-from.x,to.z-from.z)>1e-8});
    if(site.reason)return site;
    const starts=bikeBodyPoints(from,previousHeading), ends=bikeBodyPoints({...to,y:site.y},heading);
    for(let i=0;i<ends.length;i++){
      const a=starts[i],b=ends[i],mx=(a.x+b.x)/2,mz=(a.z+b.z)/2;
      if(sweepActors(a,b,actors,'player'))return {reason:'actor-collision'};
      const envelope={...BIKE_BODY,radius:BIKE_BODY.radius+Math.hypot(a.x-b.x,a.z-b.z)/2,
        height:BIKE_BODY.height+Math.abs(a.y-b.y)};
      for(const entry of entries.values()){
        if(segmentHitsFurniture(entry,a,b,null,BIKE_BODY)||
           buildingAt(entry,mx,mz,Math.min(a.y,b.y),envelope))return {reason:'bike-obstacle'};
      }
    }
    return site;
  }

  function bikeNotice(reason){
    const message=reason==='chunk-loading'?'前方地面正在加载':reason==='chunk-unavailable'?'前方地图暂不可用，已安全停车':reason==='missing-chunk'?'前方地图未开放':
      reason==='no-dismount'?'这里没有安全落脚点':reason==='actor-collision'||reason==='bike-obstacle'?
      '前方有障碍，请减速绕行':'前方请下车步行';
    if(reason&&reason!==mobility.stopReason)emitNotice(message,{code:reason});
    mobility.stopReason=reason;
  }

  function bikeLanding(from={x:player.x,y:player.groundY,z:player.z}){
    const actors=refreshActorBodies().filter(a=>a.id!=='parked-bike');
    const clearance=BIKE_BODY.radius+ACTOR_BODY.radius+ACTOR_BODY.gap;
    for(const offset of [1,-1,1.25,-1.25]){
      const target={x:from.x+Math.cos(mobility.heading)*offset,z:from.z+Math.sin(mobility.heading)*offset};
      const trace=traceWalk(from,target,{probeStep:(a,b)=>{
        const step=walkStep(a,b);
        return step.blocked||Math.abs(step.y-from.y)>.12||!standingSupport({...b,y:step.y},{resolvedY:step.y})?
          {...step,blocked:true}:step;
      }});
      if(!trace.allowed||Math.hypot(trace.last.x-from.x,trace.last.z-from.z)<clearance||
         Math.abs(trace.last.y-from.y)>.12||!standingSupport(trace.last,{maxVertical:.12})||
         actors.some(a=>a.id!=='player'&&Math.abs(a.y-trace.last.y)<ACTOR_HEIGHT&&
           Math.hypot(a.x-trace.last.x,a.z-trace.last.z)<ACTOR_BODY.radius*2+ACTOR_BODY.gap)||
         sweepActors(from,trace.last,actors,'player'))continue;
      return trace.last;
    }
    return null;
  }

  function resetBike(){
    bike.unpark();
    mobility.parked=null;
    Object.assign(mobility,{mode:'walk',speed:0,stopReason:null,lean:0,steer:0,phase:0,
      pitch:0,motionPitch:0,pitchRate:0,groundPitch:0});
    bike.root.visible=false;bikeState.afterDismount=null;bikeState.rideLookahead=null;bikeAhead.clear();inflight.cancelStale();
    bikeState.moveVelocity={x:0,z:0};
  }

  function mountBike(heading=player.yaw){
    if(bikeState.photoMode||bikeState.activeConversation||player.jumpOffset||player.jumpVelocity||Math.hypot(bikeState.moveVelocity.x,bikeState.moveVelocity.z)>.35)return false;
    const point={x:player.x,y:player.groundY,z:player.z},actors=refreshActorBodies().filter(a=>a.id!=='parked-bike');
    if(!standingSupport(point,{maxVertical:.16}))return false;
    const site=bikeSite(point,heading);
    if(site.reason)return false;
    point.y=site.y;
    const original=mobility.heading;mobility.heading=heading;
    // Check occupied endpoints separately because sweepActors permits separation
    // from an existing overlap, including a stationary query.
    const occupied=bikeBodyPoints(point,heading).some(p=>actors.some(a=>a.id!=='player'&&
      Math.abs(p.y-a.y)<BIKE_BODY.height&&Math.hypot(p.x-a.x,p.z-a.z)<p.radius+(a.radius??ACTOR_BODY.radius)+ACTOR_BODY.gap));
    if(occupied||bikeProbe(point,point,heading,heading,actors).reason||!bikeLanding(point)){
      mobility.heading=original;return false;
    }
    Object.assign(player,{y:point.y,groundY:point.y,safe:{...point}});
    Object.assign(mobility,{mode:'ride',speed:0,stopReason:null,
      pitch:site.groundPitch,groundPitch:site.groundPitch,motionPitch:0,pitchRate:0});
    stride.reset();footsteps.length=0;
    bikeState.rideLookahead=null;
    bikeState.moveVelocity={x:0,z:0};player.jumpWasDown=false;bikeState.blocked=null;
    bike.unpark();
    mobility.parked=null;
    emitNotice('滴，共享单车已解锁',{code:'bike-mount'});
    setAutoWalk(false);syncBikeVisual(0);
    playerMade.root.position.copy(bike.root.position);
    playerMade.root.rotation.y=bike.root.rotation.y;
    playerMade.pose({mode:'bike',steer:mobility.steer,bikePitch:mobility.pitch,bikeLean:mobility.lean});
    return true;
  }

  function finishBikeDismount(){
    const landing=bikeLanding();
    const callback=bikeState.afterDismount;bikeState.afterDismount=null;
    if(!landing){
      mobility.mode='ride';mobility.speed=0;bikeNotice('no-dismount');return false;
    }
    resetBike();
    bike.update({nightWeight:bikeState.facadeGlowCurrent});
    bike.park();
    mobility.parked={x:player.x,y:player.groundY,z:player.z,heading:mobility.heading};
    Object.assign(player,{x:landing.x,z:landing.z,y:landing.y,groundY:landing.y,safe:{...landing},
      jumpOffset:0,jumpVelocity:0,jumpWasDown:false});
    bikeState.suppressJump=true;playerMade.pose();playerMade.root.position.set(player.x,player.y,player.z);
    onPositionReset?.();notifyState(true);callback?.();return true;
  }

  function requestBikeDismount(callback=null){
    if(!riding())return false;
    bikeState.afterDismount=callback;
    mobility.mode='stopping';mobility.stopReason='dismount';
    if(mobility.speed<=.35)return finishBikeDismount();
    return true;
  }

  function requestBikeToggle(){
    const accepted=riding()?requestBikeDismount():mountBike();
    if(!accepted&&!riding())emitNotice('此处请步行',{code:'bike-mount-denied'});
    return {accepted,mode:mobility.mode,reason:accepted?null:mobility.stopReason??'ride-restricted'};
  }

  function stopMovement({preserveDismount=false}={}){
    stride.reset();footsteps.length=0;
    bikeState.moveVelocity={x:0,z:0};
    mobility.speed=0;
    if(!preserveDismount){
      bikeState.afterDismount=null;
      if(mobility.mode==='stopping'){
        mobility.mode='ride';
        mobility.stopReason=null;
      }
    }
    updateBikeAhead();
  }

  function ringBikeBell(){
    const now=performance.now();
    if(mobility.mode!=='ride'||bikeState.photoMode||now-bikeState.bellAt<450)return false;
    bikeState.bellAt=now;
    notifyBikeBell(mobility,{x:player.x,y:player.groundY,z:player.z,heading:mobility.heading},7);
    return true;
  }

  function updateBikeAhead(){
    const position={x:player.x,z:player.z},v=mobility.speed;
    const keys=bikePrefetchKeys(position,{x:Math.sin(mobility.heading)*v,z:-Math.cos(mobility.heading)*v},
      {size,hasChunk:key=>Boolean(chunkSources[key])});
    bikeAhead.clear();
    for(const [index,key] of keys.entries()){
      bikeAhead.set(key,index);if(!entries.has(key)&&!inflight.has(key))void loadChunkKey(key);
    }
  }

  function syncBikeVisual(distance){
    bike.root.visible=riding();bike.root.position.set(player.x,player.y,player.z);
    bike.root.rotation.y=bodyHeading(Math.sin(mobility.heading),-Math.cos(mobility.heading));
    bike.update({distance,steer:mobility.steer,lean:mobility.lean,pitch:mobility.pitch,nightWeight:bikeState.facadeGlowCurrent});
  }

  function bikeBrakeZone(from,heading){
    const fx=Math.sin(heading),fz=-Math.cos(heading),speed=mobility.speed;
    const horizon=Math.max(2,speed*speed/(2*BIKE_BRAKING.safety)+speed*BIKE_MAX_STEP+1.5);
    const cached=bikeState.rideLookahead,advance=cached&&(from.x-cached.x)*fx+(from.z-cached.z)*fz;
    if(cached&&cached.revision===bikeState.spatialRevision&&Math.abs(cached.heading-heading)<.015&&
       advance>=0&&advance<1&&Math.abs((from.x-cached.x)*fz-(from.z-cached.z)*fx)<.04&&
       cached.offline===(globalThis.navigator?.onLine===false)&&cached.horizon>=horizon+advance)return {...cached,distance:cached.distance-advance,
         sharedDistance:cached.sharedDistance-advance};
    let y=from.y,distance=Infinity,sharedDistance=Infinity,reason=null;
    const checkedHorizon=horizon+1;
    for(let offset=.35;offset<=checkedHorizon+.35;offset+=.35){
      const site=bikeSite({x:from.x+fx*offset,y,z:from.z+fz*offset},heading,{moving:true,full:false});
      if(site.reason){distance=Math.max(0,offset-.85);reason=site.reason;break;}
      if(site.sprint<=BIKE_SPEED.sharedSprint)sharedDistance=Math.min(sharedDistance,Math.max(0,offset-.75));
      y=site.y;
    }
    bikeState.rideLookahead={...from,heading,horizon:checkedHorizon,distance,sharedDistance,reason,revision:bikeState.spatialRevision,offline:globalThis.navigator?.onLine===false};
    return bikeState.rideLookahead;
  }

  function updateBike(dt,command){
    const from={x:player.x,y:player.groundY,z:player.z},heading=mobility.heading;
    const site=bikeSite(from,heading,{full:false});
    const motion={...mobility,pitch:mobility.motionPitch};
    const predicted=stepBike(motion,command,dt,{stopping:mobility.mode==='stopping'});
    const zone=command.forward>0||mobility.speed>0?bikeBrakeZone(from,predicted.heading):null;
    const step=stepBike(motion,command,dt,{wet:bikeState.weather==='rain',stopping:mobility.mode==='stopping',
      speedLimit:(command.run?site.sprint:site.cruise)??0,stopDistance:zone?.distance,
      approachDistance:zone?.sharedDistance,approachSpeed:command.run?BIKE_SPEED.sharedSprint:BIKE_SPEED.shared});
    const actors=refreshActorBodies();
    const trace=traceBike(from,{x:from.x+step.dx,z:from.z+step.dz},{heading:step.heading,fromHeading:heading,
      probe:(a,b,angle,previous)=>bikeProbe(a,b,angle,previous,actors)});
    mobility.heading=trace.heading;mobility.speed=trace.reason?0:step.speed;
    mobility.lean=trace.reason?0:step.lean;mobility.steer=step.steer;
    const groundPitch=site.groundPitch??mobility.groundPitch;
    mobility.groundPitch+=(groundPitch-mobility.groundPitch)*(1-Math.exp(-12*dt));
    mobility.motionPitch=step.pitch;mobility.pitchRate=step.pitchRate;
    mobility.pitch=mobility.groundPitch+step.pitch;
    mobility.distanceRidden+=trace.distance;
    if(step.pedaling)mobility.phase+=trace.distance/.32;
    const {x,y,z}=trace.last;
    Object.assign(player,{x,y,z,groundY:y,safe:{x,y,z}});
    bikeState.moveVelocity={x:Math.sin(mobility.heading)*mobility.speed,z:-Math.cos(mobility.heading)*mobility.speed};
    syncBikeVisual(trace.distance);updateBikeAhead();
    if(mobility.mode==='stopping'){
      if(mobility.speed<=.35)finishBikeDismount();
    }else if(trace.reason||zone?.reason||mobility.stopReason!=='no-dismount')bikeNotice(trace.reason??zone?.reason??null);
  }
  return {bikeSite,resetBike,mountBike,requestBikeDismount,requestBikeToggle,stopMovement,ringBikeBell,updateBikeAhead,updateBike};
}
