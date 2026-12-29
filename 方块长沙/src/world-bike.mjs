import {notifyBikeBell} from './world-npc.mjs';
import {
  advanceRoadWetness,bikeBodyPoints,bikePrefetchKeys,clampRoadWetness,createRoadWetnessState,
  rideSafetyBrake,resolveRoadWetness,stepBike,stepScooter,traceBike
} from './bike-motion.mjs';
import {ROAD_DRYING_SECONDS} from './city-weather.mjs';
import {createDefaultVehicleMotion,FIXED_PHYSICS_STEP,MAX_FRAME_DT,vehicleProfile} from './scooter-contract.mjs';

const VALID_FX_ROAD_SURFACES=new Set(['alley','street','avenue','road','asphalt','paved','wet-road','concrete']);
const OFFROAD_FX_SURFACES=new Set(['offroad','grass','dirt','sand','mud','water','indoor','none','unpaved','gravel','earth','ground']);

function classifyBikeRoadSurface(patch){
  if(!patch?.allowed||!patch.bands?.length)return 'offroad';
  const candidates=[
    patch.metadata?.roadSurface,
    patch.metadata?.surface,
    patch.metadata?.groundType,
    ...patch.bands.flatMap(band=>[
      band?.road?.surface,
      band?.road?.kind,
      band?.section?.profile?.rawSourceValue,
      band?.section?.profile?.texture,
    ]),
  ];
  for(const raw of candidates){
    if(typeof raw!=='string')continue;
    const key=raw.trim().toLowerCase();
    if(!key)continue;
    if(OFFROAD_FX_SURFACES.has(key))return 'offroad';
    if(VALID_FX_ROAD_SURFACES.has(key))return key;
  }
  return 'street';
}

export function createWorldBike({
    supportOwners,inWuyiApron,isGroundPatch,wuyiApronRide,pointInPolygon,waterHeightAt,clamp,
    findEntry,withinBounds,bounds,chunkBoundary,keyAt,
    bodyFootprintFits,sweepActors,entries,segmentHitsFurniture,buildingAt,mobility,emitNotice,
    player,refreshActorBodies,traceWalk,walkStep,standingSupport,ACTOR_HEIGHT,ACTOR_BODY,
    bike,bikeAhead,inflight,stride,footsteps,setAutoWalk,playerMade,
    onPositionReset,notifyState,riding,size,chunkSources,loadChunkKey,
    bodyHeading,bikeState,onBikeBell=null
}){
  // Continuous road wetness in [0, 1]. An explicit bikeState.roadWetness wins;
  // otherwise rain soaks the road gradually and it dries over ROAD_DRYING_SECONDS.
  const explicitWetness=()=>Number.isFinite(bikeState.roadWetness)?clampRoadWetness(bikeState.roadWetness):null;
  let wetnessState=createRoadWetnessState({
    wetness:explicitWetness()??0,
    raining:bikeState.weather==='rain',
    dryingSeconds:ROAD_DRYING_SECONDS,
  });
  function currentRoadWetness(){
    const explicit=explicitWetness();
    return explicit??wetnessState.wetness;
  }
  function advanceSurfaceWetness(dt){
    const explicit=explicitWetness();
    if(explicit!==null){
      wetnessState=createRoadWetnessState({
        wetness:explicit,
        raining:bikeState.weather==='rain',
        dryingSeconds:ROAD_DRYING_SECONDS,
      });
      return explicit;
    }
    wetnessState=advanceRoadWetness(wetnessState,{rain:bikeState.weather==='rain',dt,
      dryingSeconds:ROAD_DRYING_SECONDS});
    return wetnessState.wetness;
  }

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
          roadSurface:classifyBikeRoadSurface({allowed,bands,metadata}),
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

  function bikeSite(point,heading,{moving=false,full=true,kind=mobility.vehicleKind}={}){
    const fx=Math.sin(heading),fz=-Math.cos(heading),rx=-fz,rz=fx;
    const scooter=kind==='scooter';
    let cruise=Infinity,sprint=Infinity,y=null,groundPitch=0,roadSurface=null;
    for(const wheel of bikeBodyPoints(point,heading,kind)){
      const {radius}=wheel;
      const offsets=[[0,0]];
      if(full||scooter)offsets.push([0,-radius],[0,radius]);
      // Sample the whole scooter envelope even during the cheaper braking preview.
      if(scooter){
        const diagonal=radius*Math.SQRT1_2;
        offsets.push([-radius,0],[radius,0],[-diagonal,-diagonal],[-diagonal,diagonal],
          [diagonal,-diagonal],[diagonal,diagonal]);
      }
      for(const [along,side] of offsets){
        const center=along===0&&side===0;
        const x=wheel.x+rx*side+fx*along,z=wheel.z+rz*side+fz*along,entry=findEntry(x,z);
        if(!withinBounds(x,z,bounds))return {reason:'missing-chunk'};
        if(!entry)return {reason:chunkBoundary(keyAt(x,z)).code};
        const patch=ridePatch(x,z,point.y);
        if(!patch?.bands?.length||patch.bands.some(b=>!b.allowed||moving&&goesAgainstBand(b,x,z,fx,fz)))return {reason:'ride-restricted'};
        if(Math.abs(patch.gx*fx+patch.gz*fz)>.12+1e-6||Math.abs(patch.gx*rx+patch.gz*rz)>.08+1e-6)return {reason:'ride-slope'};
        if(patch.y-point.y>.16+1e-5||point.y-patch.y>.24+1e-5)return {reason:'ride-ledge'};
        if(bikeWaterAt(entry,x,z,patch.y,patch))return {reason:'ride-water'};
        if(center&&full)for(const [dx,dz] of [[rx,rz],[-rx,-rz],[fx,fz],[-fx,-fz]]){
          const margin=radius+.25,wx=wheel.x+dx*margin,wz=wheel.z+dz*margin;
          const wetEntry=findEntry(wx,wz);
          if(wetEntry&&bikeWaterAt(wetEntry,wx,wz,patch.y))return {reason:'ride-water'};
        }
        if(center&&full&&!bodyFootprintFits(entry,x,z,patch.y,radius,.24,metadata=>{
          const bands=metadata.rideBands??(metadata.rideBand?[metadata.rideBand]:[]);
          if(!bands.length&&inWuyiApron(x,z,radius/Math.cos(Math.PI/12))&&isGroundPatch(entry,metadata))return true;
          return !metadata.steppedTread&&metadata.kind!=='stairs'&&bands.length>0&&bands.every(b=>b.allowed);
        }))return {reason:'ride-unsupported'};
        if(center&&wheel.x===point.x&&wheel.z===point.z){
          y=patch.y;
          groundPitch=Math.atan(patch.gx*fx+patch.gz*fz);
          roadSurface=patch.roadSurface??'street';
        }else if(roadSurface===null){
          roadSurface=patch.roadSurface??'street';
        }
        for(const band of patch.bands){cruise=Math.min(cruise,band.speedLimit);sprint=Math.min(sprint,band.sprintLimit);}
      }
    }
    return {y:y??point.y,cruise,sprint,groundPitch,roadSurface:roadSurface??'street'};
  }

  function movingActorHit(from,to,actor,startTime,endTime){
    const vx=actor.vx??0,vz=actor.vz??0;
    return sweepActors({...from,x:from.x-vx*startTime,z:from.z-vz*startTime},
      {...to,x:to.x-vx*endTime,z:to.z-vz*endTime},[actor],'player');
  }

  function bikeProbe(from,to,heading,previousHeading,actors,profile,
    {full=true,startTime=0,endTime=0}={}){
    const {kind,collision}=profile;
    const site=bikeSite(to,heading,{kind,full,moving:Math.hypot(to.x-from.x,to.z-from.z)>1e-8});
    if(site.reason)return site;
    const starts=bikeBodyPoints(from,previousHeading,kind), ends=bikeBodyPoints({...to,y:site.y},heading,kind);
    for(let i=0;i<ends.length;i++){
      const a=starts[i],b=ends[i],mx=(a.x+b.x)/2,mz=(a.z+b.z)/2;
      if(kind==='bike'||endTime===0){
        if(actors.length&&sweepActors(a,b,actors,'player'))return {reason:'actor-collision'};
      }else for(const actor of actors){
        if(actor.id!=='player'&&movingActorHit(a,b,actor,startTime,endTime))return {reason:'actor-collision'};
      }
      const bottom=Math.min(a.y,b.y);
      const envelope={...collision,height:collision.height+Math.abs(a.y-b.y)};
      if(full)envelope.radius+=Math.hypot(a.x-b.x,a.z-b.z)/2;
      for(const entry of entries.values()){
        if(segmentHitsFurniture(entry,a,b,null,collision)||
           buildingAt(entry,mx,mz,bottom,envelope)||
           !full&&buildingAt(entry,b.x,b.z,bottom,envelope))return {reason:'bike-obstacle'};
      }
    }
    return site;
  }

  function bikeNotice(reason){
    const message=reason==='chunk-unavailable'?'前方地图暂不可用，已安全停车':reason==='missing-chunk'?'前方地图未开放':
      reason==='no-dismount'?'这里没有安全落脚点':null;
    if(message&&reason!==mobility.stopReason)emitNotice(message,{code:reason});
    mobility.stopReason=reason;
  }

  function bikeLanding(from={x:player.x,y:player.groundY,z:player.z},heading=mobility.heading,kind=mobility.vehicleKind,{maxVertical=.12,maxStepDelta=.12}={}){
    const actors=refreshActorBodies().filter(a=>a.id!=='parked-bike');
    const body=bikeBodyPoints(from,heading,kind);
    const clearance=vehicleProfile(kind).collision.radius+ACTOR_BODY.radius+ACTOR_BODY.gap;
    const side=Math.max(1,clearance+.05);
    for(const offset of [side,-side,side+.25,-side-.25]){
      const target={x:from.x+Math.cos(heading)*offset,z:from.z+Math.sin(heading)*offset};
      const trace=traceWalk(from,target,{probeStep:(a,b)=>{
        const step=walkStep(a,b);
        return step.blocked||Math.abs(step.y-from.y)>maxStepDelta||!standingSupport({...b,y:step.y},{resolvedY:step.y})?
          {...step,blocked:true}:step;
      }});
      if(!trace.allowed||body.some(p=>Math.hypot(trace.last.x-p.x,trace.last.z-p.z)<clearance)||
         Math.abs(trace.last.y-from.y)>maxStepDelta||!standingSupport(trace.last,{maxVertical})||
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
      pitch:0,motionPitch:0,pitchRate:0,groundPitch:0,stunt:'none',stuntPhase:0,slip:0,recovery:0,
      wheelieHold:0,wheelieSpent:false});
    bike.root.visible=false;bikeState.afterDismount=null;bikeState.rideLookahead=null;bikeAhead.clear();inflight.cancelStale();
    bikeState.moveVelocity={x:0,z:0};
  }

  function mountBike(heading=player.yaw,landingOptions=null){
    if(bikeState.photoMode||bikeState.activeConversation||player.jumpOffset||player.jumpVelocity||Math.hypot(bikeState.moveVelocity.x,bikeState.moveVelocity.z)>.35)return false;
    const point={x:player.x,y:player.groundY,z:player.z},actors=refreshActorBodies().filter(a=>a.id!=='parked-bike');
    const profile=vehicleProfile(mobility.vehicleKind);
    const supportMaxVertical=landingOptions?.standingMaxVertical??.16;
    if(!standingSupport(point,{maxVertical:supportMaxVertical}))return false;
    const site=bikeSite(point,heading);
    if(site.reason)return false;
    point.y=site.y;
    const original=mobility.heading;mobility.heading=heading;
    // Check occupied endpoints separately because sweepActors permits separation
    // from an existing overlap, including a stationary query.
    const occupied=bikeBodyPoints(point,heading,profile.kind).some(p=>actors.some(a=>a.id!=='player'&&
      p.y<a.y+(a.height??ACTOR_HEIGHT)&&p.y+p.height>a.y&&
      Math.hypot(p.x-a.x,p.z-a.z)<p.radius+(a.radius??ACTOR_BODY.radius)+ACTOR_BODY.gap));
    if(occupied||bikeProbe(point,point,heading,heading,actors,profile).reason||!bikeLanding(point,heading,profile.kind,landingOptions??undefined)){
      mobility.heading=original;return false;
    }
    Object.assign(player,{y:point.y,groundY:point.y,safe:{...point}});
    Object.assign(mobility,createDefaultVehicleMotion(profile.kind),{mode:'ride',heading,stopReason:null,phase:0,
      pitch:site.groundPitch,groundPitch:site.groundPitch,wheelieHold:0,wheelieSpent:false});
    stride.reset();footsteps.length=0;
    bikeState.rideLookahead=null;
    bikeState.moveVelocity={x:0,z:0};player.jumpWasDown=false;bikeState.blocked=null;
    bike.unpark();
    mobility.parked=null;
    emitNotice(profile.kind==='scooter'?'滴，电驴已启动':'滴，共享单车已解锁',{code:'bike-mount'});
    setAutoWalk(false);syncBikeVisual(0,{braking:false,roadSurface:site.roadSurface??'street'});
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
    if(mobility.vehicleKind==='scooter')mobility.parked.vehicleKind=mobility.vehicleKind;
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
    Object.assign(mobility,{stunt:'none',stuntPhase:0,slip:0,recovery:0,wheelieHold:0,wheelieSpent:false});
    if(!preserveDismount){
      bikeState.afterDismount=null;
      if(mobility.mode==='stopping'){
        mobility.mode='ride';
        mobility.stopReason=null;
      }
    }
    updateBikeAhead();
  }

  function ringBikeBell(options=null){
    const now=Date.now();
    if(mobility.mode!=='ride'||bikeState.photoMode||now-bikeState.bellAt<450)return false;
    bikeState.bellAt=now;
    const origin={x:player.x,y:player.groundY,z:player.z,heading:mobility.heading};
    notifyBikeBell(mobility,origin,7);
    const bellCallback=typeof options==='function'?options:
      typeof options?.onBikeBell==='function'?options.onBikeBell:
      typeof onBikeBell==='function'?onBikeBell:null;
    bellCallback?.({vehicleKind:mobility.vehicleKind,...origin});
    return true;
  }

  function updateBikeAhead(){
    const position={x:player.x,z:player.z};
    const heading=mobility.heading+(mobility.slip??0),speed=mobility.speed;
    const roadWetness=currentRoadWetness();
    const keys=bikePrefetchKeys(position,{x:Math.sin(heading)*speed,z:-Math.cos(heading)*speed},
      {size,kind:mobility.vehicleKind,roadWetness,hasChunk:key=>Boolean(chunkSources[key])});
    bikeAhead.clear();
    for(const [index,key] of keys.entries()){
      bikeAhead.set(key,index);if(!entries.has(key)&&!inflight.has(key))void loadChunkKey(key);
    }
  }

  function syncBikeVisual(distance,fx={}){
    bike.root.visible=riding();bike.root.position.set(player.x,player.y,player.z);
    bike.root.rotation.y=bodyHeading(Math.sin(mobility.heading),-Math.cos(mobility.heading));
    const pose={
      distance,
      steer:mobility.steer,
      lean:mobility.lean,
      pitch:mobility.pitch,
      nightWeight:bikeState.facadeGlowCurrent,
      speed:Number.isFinite(mobility.speed)?mobility.speed:0,
      braking:Boolean(fx.braking),
      wetness:currentRoadWetness(),
      roadSurface:fx.roadSurface??'street',
      turnSignal:fx.turnSignal??null,
    };
    if(Number.isFinite(fx.dt))pose.dt=fx.dt;
    bike.update(pose);
  }

  function bikeBrakeZone(from,heading,travelHeading,speed,profile,wet,cached){
    const fx=Math.sin(travelHeading),fz=-Math.cos(travelHeading);
    const wetness=resolveRoadWetness(wet);
    const safety=rideSafetyBrake(profile,wetness);
    const horizon=Math.max(2,speed*speed/(2*safety)+speed*MAX_FRAME_DT+1.5);
    const advance=cached&&(from.x-cached.x)*fx+(from.z-cached.z)*fz;
    const cachedWetness=cached?resolveRoadWetness(cached.wet):0;
    if(cached&&cached.kind===profile.kind&&
       cachedWetness>=wetness-1e-9&&Math.abs(cachedWetness-wetness)<=.01&&
       cached.revision===bikeState.spatialRevision&&
       Math.abs(cached.heading-heading)<.015&&Math.abs(cached.travelHeading-travelHeading)<.015&&
       advance>=0&&advance<1&&Math.abs((from.x-cached.x)*fz-(from.z-cached.z)*fx)<.04&&
       cached.offline===(globalThis.navigator?.onLine===false)&&cached.horizon>=horizon+advance)return cached;
    let previous=from,distance=Infinity,sharedDistance=Infinity,reason=null;
    const checkedHorizon=horizon+1;
    for(let offset=.35;offset<=checkedHorizon+.35;offset+=.35){
      const next={x:from.x+fx*offset,y:previous.y,z:from.z+fz*offset};
      const site=profile.kind==='scooter'?bikeProbe(previous,next,heading,heading,[],profile,{full:false}):
        bikeSite(next,heading,{moving:true,full:false,kind:profile.kind});
      if(site.reason){distance=Math.max(0,offset-.85);reason=site.reason;break;}
      if(site.sprint<=profile.speed.sharedSprint)sharedDistance=Math.min(sharedDistance,Math.max(0,offset-.75));
      previous={...next,y:site.y};
    }
    return {...from,heading,travelHeading,horizon:checkedHorizon,distance,sharedDistance,reason,kind:profile.kind,wet,
      revision:bikeState.spatialRevision,offline:globalThis.navigator?.onLine===false};
  }

  function bikeActorDistance(from,heading,travelHeading,speed,profile,actors,elapsed){
    const horizon=Math.max(1,speed)*.8,dx=Math.sin(travelHeading)*horizon,dz=-Math.cos(travelHeading)*horizon;
    let distance=Infinity;
    for(const actor of actors){
      if(actor.id==='player'||Math.hypot(from.x-actor.x,from.z-actor.z)>
        horizon+Math.hypot(actor.vx??0,actor.vz??0)*(.8+elapsed)+profile.wheelbase+
        profile.collision.rearOverhang+profile.collision.radius+(actor.radius??ACTOR_BODY.radius)+ACTOR_BODY.gap)continue;
      for(const point of bikeBodyPoints(from,heading,profile.kind)){
        const hit=movingActorHit(point,{...point,x:point.x+dx,z:point.z+dz},actor,elapsed,elapsed+.8);
        if(hit)distance=Math.min(distance,horizon*hit.t);
      }
    }
    return distance;
  }

  function updateBike(dt,command){
    const profile=vehicleProfile(mobility.vehicleKind),{kind,speed:limits,wheelRadius}=profile;
    const scooter=kind==='scooter',stepVehicle=scooter?stepScooter:stepBike;
    const stopping=mobility.mode==='stopping';
    const frameDt=clamp(dt,0,MAX_FRAME_DT);
    const interval=scooter?FIXED_PHYSICS_STEP:MAX_FRAME_DT;
    const actors=refreshActorBodies();
    let from={x:player.x,y:player.groundY,z:player.z};
    let motion={...mobility,pitch:mobility.motionPitch};
    let lookahead=bikeState.rideLookahead,distance=0,reason=null,roadSurface=null;
    for(let elapsed=0;elapsed<frameDt-1e-9;elapsed+=interval){
      const duration=Math.min(frameDt-elapsed,interval),{heading,speed}=motion;
      const wet=advanceSurfaceWetness(duration);
      const site=bikeSite(from,heading,{full:false,kind});
      roadSurface=site.reason?'offroad':(site.roadSurface??'street');
      const options={roadWetness:wet,wet:wet>=1,stopping,speedLimit:(command.run?site.sprint:site.cruise)??0};
      const predicted=stepVehicle(motion,command,duration,options);
      const travelHeading=predicted.heading+(scooter?predicted.slip:0);
      let stopDistance,approachDistance;
      reason=null;
      if(command.forward>0||speed>0){
        lookahead=bikeBrakeZone(from,predicted.heading,travelHeading,speed,profile,wet,lookahead);
        const advance=(from.x-lookahead.x)*Math.sin(travelHeading)-(from.z-lookahead.z)*Math.cos(travelHeading);
        stopDistance=lookahead.distance-advance;
        approachDistance=lookahead.sharedDistance-advance;
        reason=lookahead.reason;
        if(scooter){
          const actorDistance=bikeActorDistance(from,predicted.heading,travelHeading,speed,profile,actors,elapsed);
          if(actorDistance<stopDistance){stopDistance=actorDistance;reason='actor-collision';}
        }
      }
      const step=stepVehicle(motion,command,duration,{...options,stopDistance,approachDistance,
        approachSpeed:command.run?limits.sharedSprint:limits.shared});
      const trace=traceBike(from,{x:from.x+step.dx,z:from.z+step.dz},{kind,heading:step.heading,fromHeading:heading,
        probe:(a,b,angle,previous,start,end)=>bikeProbe(a,b,angle,previous,actors,profile,
          {startTime:elapsed+start*duration,endTime:elapsed+end*duration})});
      const oldGroundPitch=motion.groundPitch??0;
      const groundPitch=oldGroundPitch+((site.groundPitch??oldGroundPitch)-oldGroundPitch)*(1-Math.exp(-12*duration));
      Object.assign(motion,{heading:trace.heading,speed:trace.reason?0:step.speed,
        lean:trace.reason?0:step.lean,steer:step.steer,groundPitch,motionPitch:step.pitch,
        pitch:groundPitch+step.pitch,pitchRate:step.pitchRate});
      if(scooter){
        const {stunt,stuntPhase,slip,recovery,wheelieHold,wheelieSpent}=step;
        Object.assign(motion,trace.reason?
          {stunt:'none',stuntPhase:0,slip:0,recovery,wheelieHold:0,wheelieSpent}:
          {stunt,stuntPhase,slip,recovery,wheelieHold,wheelieSpent});
      }
      if(step.pedaling)motion.phase+=trace.distance/wheelRadius;
      from=trace.last;distance+=trace.distance;
      if(trace.reason){reason=trace.reason;break;}
      if(stopping&&motion.speed<=.35)break;
    }
    motion.distanceRidden+=distance;
    Object.assign(mobility,motion);
    bikeState.rideLookahead=lookahead;
    const {x,y,z}=from,travelHeading=mobility.heading+(scooter?mobility.slip??0:0);
    Object.assign(player,{x,y,z,groundY:y,safe:{x,y,z}});
    bikeState.moveVelocity={x:Math.sin(travelHeading)*mobility.speed,z:-Math.cos(travelHeading)*mobility.speed};
    if(roadSurface===null){
      const site=bikeSite(from,motion.heading,{full:false,kind});
      roadSurface=site.reason?'offroad':(site.roadSurface??'street');
    }
    const braking=Boolean(stopping||command?.forward<0||command?.brake);
    const turnSignal=command?.turnSignal??null;
    syncBikeVisual(distance,{dt:frameDt,braking,roadSurface,turnSignal});updateBikeAhead();
    if(stopping){
      if(mobility.speed<=.35)finishBikeDismount();
    }else if(reason||mobility.stopReason!=='no-dismount')bikeNotice(reason);
  }
  return {bikeSite,bikeProbe,bikeLanding,resetBike,mountBike,requestBikeDismount,requestBikeToggle,stopMovement,ringBikeBell,updateBikeAhead,updateBike,roadWetness:currentRoadWetness};
}
