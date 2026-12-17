import {createDefaultVehicleMotion,FIXED_PHYSICS_STEP,MAX_FRAME_DT,vehicleProfile} from './scooter-contract.mjs';

const bicycle=vehicleProfile('bike');
export const BIKE_BODY = bicycle.collision;
export const BIKE_SPEED = bicycle.speed;
const PLAZA_RIDE_SPEED = 4;
export const BIKE_ACCELERATION = bicycle.acceleration;
export const BIKE_BRAKING = bicycle.braking;
export const BIKE_COAST_DAMPING = bicycle.coastDamping;
export const BIKE_TURN = bicycle.turn;
export const BIKE_MAX_STEP = MAX_FRAME_DT;
export const BIKE_MAX_STEER = bicycle.pose.maxSteer;
export const BIKE_MAX_LEAN = bicycle.pose.maxLean;
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
// Wetness is continuous in [0, 1]: 0 is a fully dry road, 1 is soaked.
// The drying constant mirrors ROAD_DRYING_SECONDS in city-weather.mjs.
export const ROAD_WETTING_SECONDS = 6;
export const ROAD_DRYING_SECONDS = 24;
export const WET_STEERING_GRIP = 0.78;
export const DRY_SLIP_ANGLE = 0.29;
export const WET_SLIP_ANGLE = 0.38;

export function clampRoadWetness(value){
  return Number.isFinite(value)?clamp(value,0,1):0;
}

// Accepts either the legacy boolean `wet` flag or a numeric wetness/roadWetness.
export function resolveRoadWetness(source){
  if(source&&typeof source==='object'){
    if(Number.isFinite(source.roadWetness))return clampRoadWetness(source.roadWetness);
    if(Number.isFinite(source.wet))return clampRoadWetness(source.wet);
    return source.wet?1:0;
  }
  if(Number.isFinite(source))return clampRoadWetness(source);
  return source?1:0;
}

export function lerpWetness(dry,wet,source){
  const wetness=resolveRoadWetness(source);
  return dry+(wet-dry)*wetness;
}

const smoothstep01=value=>{
  const t=clamp(value,0,1);
  return t*t*(3-2*t);
};
// Inverse of the cubic smoothstep, so a partially wet road continues drying smoothly.
const inverseSmoothstep01=value=>{
  const s=clamp(value,0,1);
  return .5-Math.sin(Math.asin(clamp(1-2*s,-1,1))/3);
};

export function createRoadWetnessState({wetness=0,raining=false,wettingSeconds=ROAD_WETTING_SECONDS,
  dryingSeconds=ROAD_DRYING_SECONDS}={}){
  const value=clampRoadWetness(typeof wetness==='boolean'?Number(wetness):wetness);
  const wetting=Number.isFinite(wettingSeconds)&&wettingSeconds>0?wettingSeconds:ROAD_WETTING_SECONDS;
  const drying=Number.isFinite(dryingSeconds)&&dryingSeconds>0?dryingSeconds:ROAD_DRYING_SECONDS;
  return {
    wetness:value,
    raining:Boolean(raining),
    soakElapsed:inverseSmoothstep01(value)*wetting,
    dryElapsed:inverseSmoothstep01(1-value)*drying,
  };
}

// Rain soaks the road over ROAD_WETTING_SECONDS; after it stops the road dries
// over `dryingSeconds` along the same smoothstep curve city-weather renders.
export function advanceRoadWetness(state,{rain=false,dt=0,wettingSeconds=ROAD_WETTING_SECONDS,
  dryingSeconds=ROAD_DRYING_SECONDS}={}){
  const step=Math.max(0,Number(dt)||0);
  const wetness=clampRoadWetness(state?.wetness);
  const wasRaining=Boolean(state?.raining);
  const wetting=Number.isFinite(wettingSeconds)&&wettingSeconds>0?wettingSeconds:ROAD_WETTING_SECONDS;
  const drying=Number.isFinite(dryingSeconds)&&dryingSeconds>0?dryingSeconds:ROAD_DRYING_SECONDS;
  const raining=rain===true||rain==='rain'||(Number.isFinite(rain)&&rain>0);
  if(raining){
    const soak=Math.min(wetting,
      (wasRaining&&Number.isFinite(state?.soakElapsed)?state.soakElapsed:inverseSmoothstep01(wetness)*wetting)+step);
    return {wetness:smoothstep01(soak/wetting),raining:true,soakElapsed:soak,dryElapsed:0};
  }
  const dry=Math.min(drying,
    (wasRaining||!Number.isFinite(state?.dryElapsed)?inverseSmoothstep01(1-wetness)*drying:state.dryElapsed)+step);
  return {wetness:1-smoothstep01(dry/drying),raining:false,soakElapsed:0,dryElapsed:dry};
}

const urban=new Set(['residential','living_street','unclassified','tertiary','secondary','primary','service']);
const shared=new Set(['pedestrian','footway','path','track']);
const permits=value=>value==='yes'||value==='designated';
const prohibits=value=>value==='no'||value==='dismount';

export function classifyRideBand(road,band={}){
  const tags=road.sourceTags??{}, kind=road.kind??tags.highway??'';
  const bicycle=tags.bicycle??road.bicycle, access=tags.access??road.access;
  const side=band.side&&band.side!=='centre';
  const sideBicycle=side&&(tags['sidewalk:'+band.side+':bicycle']??tags['sidewalk:both:bicycle']);
  const forbidden=prohibits(bicycle)||prohibits(sideBicycle)||['no','private'].includes(access)||
    /^(motorway|trunk|steps|stairs)$|_link$/.test(kind)||road.walkable===false||
    road.tunnel||tags.tunnel==='yes'||road.steppedTread||road.indoor||tags.indoor==='yes';
  const basis=forbidden?null:kind==='cycleway'?'explicit-cycleway':
    permits(side?sideBicycle:bicycle)?'explicit-bicycle-tag':
    road.outdoorPublicArea&&road.sharedPlaza?'shared-plaza-rule':
    shared.has(kind)||road.outdoorPublicArea||band.role==='kerb'&&urban.has(kind)?'outdoor-shared-path':
    !side&&urban.has(kind)?'urban-road-rule':null;
  const oneway=tags['oneway:bicycle']??(side?null:tags.oneway??road.oneway);
  const direction=oneway==='-1'?-1:oneway===true||['yes','1','true'].includes(oneway)?1:0;
  const slow=side||band.role==='kerb'||shared.has(kind)||road.outdoorPublicArea||band.role==='walkway'&&kind!=='cycleway';
  if(basis==='shared-plaza-rule')return {allowed:true,basis,direction,speedLimit:PLAZA_RIDE_SPEED,sprintLimit:PLAZA_RIDE_SPEED};
  return {allowed:Boolean(basis),basis,direction,
    speedLimit:basis?(slow?BIKE_SPEED.shared:BIKE_SPEED.cruise):0,sprintLimit:basis?(slow?BIKE_SPEED.sharedSprint:BIKE_SPEED.sprint):0};
}

export function rideSafetyBrake(profile,wet){
  return profile.braking.safety*lerpWetness(1,profile.braking.rainFactor,wet);
}

export function bikeStoppingSpeed(distance,speed,safety=BIKE_BRAKING.safety){
  return Math.sqrt(2*safety*Math.max(0,distance-speed*BIKE_MAX_STEP));
}

function stoppingCap(options,speed,safety){
  return Math.min(bikeStoppingSpeed(options.stopDistance??Infinity,speed,safety),
    Math.hypot(options.approachSpeed??0,bikeStoppingSpeed(options.approachDistance??Infinity,speed,safety)));
}
function wetSpeedCap(limits,source){
  const wetness=resolveRoadWetness(source);
  return wetness>0?lerpWetness(limits.sprint,limits.rain,wetness):Infinity;
}
// Legacy callers that only pass boolean `wet: true` without numeric `roadWetness`
// keep the historical steering rate; continuous `roadWetness` applies grip curve.
const hasContinuousWetness=options=>
  Boolean(options&&typeof options==='object'&&Number.isFinite(options.roadWetness));

export function stepBike(state,input,dt,options={}){
  const opts=options&&typeof options==='object'?options:{};
  dt=clamp(Number(dt)||0,0,BIKE_MAX_STEP);
  const wetness=resolveRoadWetness(opts);
  const speed=Math.min(wetSpeedCap(BIKE_SPEED,opts),Math.max(0,state.speed||0)), heading=state.heading||0;
  const cap=Math.min(opts.speedLimit??(input.run?BIKE_SPEED.sprint:BIKE_SPEED.cruise),wetSpeedCap(BIKE_SPEED,opts));
  const safety=rideSafetyBrake(bicycle,wetness);
  const safeCap=stoppingCap(opts,speed,safety);
  const braking=input.jump||input.brake||input.forward<0;
  const pedaling=input.forward>0&&!braking&&!opts.stopping;
  const steeringGrip=hasContinuousWetness(opts)?lerpWetness(1,WET_STEERING_GRIP,wetness):1;
  const brakeForce=lerpWetness(BIKE_BRAKING.dry,BIKE_BRAKING.rain,wetness);
  let nextSpeed;
  if(opts.stopping||speed>safeCap)nextSpeed=Math.max(0,speed-safety*dt);
  else if(braking)nextSpeed=Math.max(0,speed-brakeForce*dt);
  else if(speed>cap)nextSpeed=Math.max(cap,speed-BIKE_BRAKING.cruise*dt);
  else if(pedaling)nextSpeed=Math.min(cap,safeCap,speed+BIKE_ACCELERATION*dt*(input.analog?clamp(input.forward,0,1):1));
  else nextSpeed=speed*Math.exp(-BIKE_COAST_DAMPING*dt);
  if(!pedaling&&nextSpeed<.15)nextSpeed=0;
  const steerInput=clamp(Number(input.right)||0,-1,1);
  const angular=steerInput*Math.min(BIKE_TURN.maxRate,BIKE_TURN.lateralLimit*steeringGrip/Math.max(speed,1));
  const turn=opts.stopping?0:angular*dt;
  const distance=(speed+nextSpeed)*dt/2;
  const middle=heading+turn/2;
  const leanTarget=opts.stopping?0:clamp(-Math.atan2(speed*angular,9.81),-BIKE_MAX_LEAN,BIKE_MAX_LEAN);
  // A damped pitch spring compresses under braking and rebounds when the wheels stop.
  const acceleration=dt?(nextSpeed-speed)/dt:0;
  const targetPitch=acceleration<0&&(braking||opts.stopping)?-.085:
    input.run&&pedaling&&acceleration>0?.07*Math.max(0,1-speed/6):0;
  const {pitch,pitchRate}=pitchSpring(state.pitch||0,state.pitchRate||0,targetPitch,dt);
  return {speed:nextSpeed,heading:heading+turn,steer:-steerInput*BIKE_MAX_STEER,
    lean:(state.lean||0)+(leanTarget-(state.lean||0))*(1-Math.exp(-dt/BIKE_TURN.leanTime)),
    pitch,pitchRate,distance,dx:Math.sin(middle)*distance,dz:-Math.cos(middle)*distance,pedaling};
}

function pitchSpring(previousPitch,previousRate,targetPitch,dt){
  const delta=previousPitch-targetPitch,decay=Math.exp(-9*dt);
  const cos=Math.cos(14*dt),sin=Math.sin(14*dt);
  const pitch=targetPitch+decay*(delta*cos+(previousRate+9*delta)*sin/14);
  const pitchRate=decay*(previousRate*cos-(277*delta+9*previousRate)*sin/14);
  return {pitch,pitchRate};
}

function scooterTick(state,input,dt,options){
  const profile=vehicleProfile('scooter');
  const {acceleration,braking,coastDamping,pose,turn}=profile;
  const limits=profile.speed;
  const {speed,heading}=state;
  const {stopping}=options;
  const wetness=resolveRoadWetness(options);
  const cap=Math.min(options.speedLimit??(input.run?limits.sprint:limits.cruise),wetSpeedCap(limits,options));
  const safety=rideSafetyBrake(profile,wetness);
  const safeCap=stoppingCap(options,speed,safety);
  const brakingForSafety=stopping||speed>safeCap;
  const brake=Boolean(input.brake||input.jump||input.forward<0);
  const throttle=brake||brakingForSafety?0:clamp(Number(input.forward)||0,0,1);
  const steer=stopping?0:clamp(Number(input.right)||0,-1,1);
  const recovery=Math.max(0,state.recovery-dt);
  const wantsWheelie=input.wheelie&&throttle>0&&recovery===0&&!state.wheelieSpent;
  const inWindow=speed>=limits.cruise*.26&&speed<=Math.min(cap,limits.cruise*.8);
  const canLift=wantsWheelie&&inWindow;
  const wheelieHold=canLift?state.wheelieHold+dt:0;
  const wheeliePhase=clamp((wheelieHold-.16)/.68,0,1);
  const overBalance=wheeliePhase===1;
  const skidding=brake&&!brakingForSafety&&speed>=limits.cruise*.37&&Math.abs(steer)>=.45&&recovery===0;
  const surfaceGrip=hasContinuousWetness(options)?lerpWetness(1,WET_STEERING_GRIP,wetness):1;
  // Slip is the angle between the body and its travel direction.
  const slipGoal=skidding?-steer*lerpWetness(DRY_SLIP_ANGLE,WET_SLIP_ANGLE,wetness):0;
  const brakeForce=lerpWetness(braking.dry,braking.rain,wetness);
  const torque=acceleration*(1-.45*clamp(speed/limits.cruise,0,1));
  let nextSpeed;
  if(brake)nextSpeed=Math.max(0,speed-brakeForce*dt);
  else if(brakingForSafety)nextSpeed=Math.max(0,speed-safety*dt);
  else if(speed>cap)nextSpeed=Math.max(cap,speed-braking.cruise*lerpWetness(1,braking.rainFactor,wetness)*dt);
  else if(throttle)nextSpeed=Math.min(cap,safeCap,speed+torque*throttle*(recovery>0?.36:1)*dt);
  else nextSpeed=speed*Math.exp(-coastDamping*dt);
  if(overBalance)nextSpeed*=.62;
  if(skidding)nextSpeed*=Math.exp(-2*Math.abs(slipGoal)*dt);
  if(!throttle&&nextSpeed<.15)nextSpeed=0;
  const slip=nextSpeed===0?0:slipGoal+(state.slip-slipGoal)*Math.exp(-dt/(skidding?.09:.16));
  const averageSpeed=(speed+nextSpeed)/2;
  const steeringGrip=1-.78*wheeliePhase;
  const angular=steer*steeringGrip*Math.min(turn.maxRate,turn.lateralLimit*surfaceGrip/Math.max(averageSpeed,1));
  const yaw=averageSpeed>.15?angular*dt:0;
  const distance=averageSpeed*dt;
  const travel=heading+yaw/2+(nextSpeed===0?0:(state.slip+slip)/2);
  const leanGoal=clamp(-Math.atan2(averageSpeed*angular,9.81),-pose.maxLean,pose.maxLean);
  const dive=(brake||brakingForSafety)&&nextSpeed<speed?-pose.maxPitchDown*.27:0;
  const lift=throttle&&nextSpeed>speed?pose.maxPitchUp*.11*throttle*Math.max(0,1-speed/(limits.cruise*.44)):0;
  const pitchGoal=overBalance?-pose.maxPitchDown*.12:wheeliePhase>0?
    pose.maxPitchUp*.87*Math.sin(wheeliePhase*Math.PI/2):dive+lift;
  const spring=pitchSpring(state.motionPitch,state.pitchRate,pitchGoal,dt);
  return {speed:nextSpeed,heading:heading+yaw,steer:-steer*pose.maxSteer*steeringGrip,
    lean:leanGoal+(state.lean-leanGoal)*Math.exp(-dt/turn.leanTime),
    groundPitch:state.groundPitch,motionPitch:clamp(spring.pitch,-pose.maxPitchDown,pose.maxPitchUp),
    pitchRate:spring.pitchRate,wheelieHold:overBalance?0:wheelieHold,
    wheelieSpent:Boolean(input.wheelie&&(state.wheelieSpent||overBalance)),
    recovery:overBalance?.55:recovery,slip,
    stunt:overBalance?'none':wheeliePhase>0?'wheelie':skidding?'skid':'none',
    stuntPhase:overBalance?0:wheeliePhase|| (skidding?Math.abs(slip)/.38:0),
    distance,dx:Math.sin(travel)*distance,dz:-Math.cos(travel)*distance,pedaling:false};
}

export function stepScooter(state,input,dt,options={}){
  let motion={...createDefaultVehicleMotion('scooter'),wheelieHold:0,wheelieSpent:false,...state};
  let distance=0,dx=0,dz=0;
  for(let remaining=clamp(Number(dt)||0,0,MAX_FRAME_DT);remaining>1e-9;remaining-=FIXED_PHYSICS_STEP){
    motion=scooterTick(motion,input,Math.min(remaining,FIXED_PHYSICS_STEP),options);
    distance+=motion.distance;dx+=motion.dx;dz+=motion.dz;
  }
  return {...motion,pitch:motion.motionPitch,pedaling:false,distance,dx,dz};
}

export function bikePrefetchKeys(position,velocity,{size,hasChunk=()=>true,maxKeys=3,kind,wet,roadWetness}){
  const speed=Math.hypot(velocity.x,velocity.z);
  if(!(speed>0&&size>0&&maxKeys>0))return [];
  const profile=vehicleProfile(kind);
  const wetness=resolveRoadWetness({wet,roadWetness});
  const length=Math.max(32,speed*1.5+speed*speed/(2*rideSafetyBrake(profile,wetness))+4);
  const current=Math.floor(position.x/size)+'_'+Math.floor(position.z/size);
  const candidates=new Map(), offsets=[0,-profile.collision.radius,profile.collision.radius];
  const dx=velocity.x/speed,dz=velocity.z/speed;
  for(const lateral of offsets){
    const x=position.x-dz*lateral,z=position.z+dx*lateral;
    let ix=Math.floor(x/size),iz=Math.floor(z/size),at=0;
    const sx=Math.sign(dx),sz=Math.sign(dz);
    let tx=sx?((ix+(sx>0?1:0))*size-x)/dx:Infinity;
    let tz=sz?((iz+(sz>0?1:0))*size-z)/dz:Infinity;
    const add=(a,b)=>{
      const key=a+'_'+b;
      if(key!==current&&hasChunk(key))candidates.set(key,Math.min(at,candidates.get(key)??Infinity));
    };
    while(at<=length){
      add(ix,iz);
      at=Math.min(tx,tz);
      if(at>length)break;
      if(Math.abs(tx-tz)<1e-8){add(ix+sx,iz);add(ix,iz+sz);}
      if(tx<=at+1e-8){ix+=sx;tx+=size/Math.abs(dx);}
      if(tz<=at+1e-8){iz+=sz;tz+=size/Math.abs(dz);}
    }
  }
  return [...candidates].sort((a,b)=>a[1]-b[1]||a[0].localeCompare(b[0])).slice(0,Math.min(3,maxKeys)).map(([key])=>key);
}

export function bikeBodyPoints(position,heading,kind=position.vehicleKind){
  const {halfWheelbase,rearOverhang,radius,height}=vehicleProfile(kind).collision;
  const offsets=[-halfWheelbase,0,halfWheelbase];
  if(rearOverhang)offsets.push(-halfWheelbase-rearOverhang);
  return offsets.map(offset=>({
    x:position.x+Math.sin(heading)*offset,y:position.y,z:position.z-Math.cos(heading)*offset,
    radius,height
  }));
}

export function traceBike(from,to,{kind=from.vehicleKind,heading=0,fromHeading=heading,probe}){
  const {halfWheelbase,rearOverhang}=vehicleProfile(kind).collision;
  const count=Math.max(1,Math.ceil((Math.hypot(to.x-from.x,to.z-from.z)+
    (halfWheelbase+rearOverhang)*Math.abs(heading-fromHeading))/.14));
  let last=from,angle=fromHeading,distance=0;
  for(let i=1;i<=count;i++){
    const fraction=i/count,nextAngle=fromHeading+(heading-fromHeading)*fraction;
    const next={x:from.x+(to.x-from.x)*fraction,y:last.y,z:from.z+(to.z-from.z)*fraction};
    const result=probe(last,next,nextAngle,angle,(i-1)/count,fraction);
    if(result.reason)return {last,distance,heading:angle,reason:result.reason};
    distance+=Math.hypot(next.x-last.x,next.z-last.z);
    last={...next,y:result.y};angle=nextAngle;
  }
  return {last,distance,heading:angle,reason:null};
}
