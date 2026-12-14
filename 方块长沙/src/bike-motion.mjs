export const BIKE_BODY = Object.freeze({radius:.36,height:2.05,gap:0,halfWheelbase:.50});
export const BIKE_SPEED = Object.freeze({cruise:12,sprint:18,shared:7,sharedSprint:9,rain:12});
const PLAZA_RIDE_SPEED = 4;
export const BIKE_ACCELERATION = 5;
export const BIKE_BRAKING = Object.freeze({dry:9,rain:7,cruise:3,safety:6});
export const BIKE_COAST_DAMPING = .8;
export const BIKE_TURN = Object.freeze({maxRate:100*Math.PI/180,lateralLimit:3.5,leanTime:.10});
export const BIKE_MAX_STEP = .05;
export const BIKE_MAX_STEER = 25*Math.PI/180;
export const BIKE_MAX_LEAN = 15*Math.PI/180;
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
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

export function bikeStoppingSpeed(distance,speed){
  return Math.sqrt(2*BIKE_BRAKING.safety*Math.max(0,distance-speed*BIKE_MAX_STEP));
}
export function stepBike(state,input,dt,options={}){
  dt=clamp(Number(dt)||0,0,BIKE_MAX_STEP);
  const speed=Math.min(options.wet?BIKE_SPEED.rain:Infinity,Math.max(0,state.speed||0)), heading=state.heading||0;
  const cap=Math.min(options.speedLimit??(input.run?BIKE_SPEED.sprint:BIKE_SPEED.cruise),options.wet?BIKE_SPEED.rain:Infinity);
  const safeCap=Math.min(bikeStoppingSpeed(options.stopDistance??Infinity,speed),
    Math.hypot(options.approachSpeed??0,bikeStoppingSpeed(options.approachDistance??Infinity,speed)));
  const braking=input.jump||input.brake||input.forward<0;
  const pedaling=input.forward>0&&!braking&&!options.stopping;
  let nextSpeed;
  if(options.stopping||speed>safeCap)nextSpeed=Math.max(0,speed-BIKE_BRAKING.safety*dt);
  else if(braking)nextSpeed=Math.max(0,speed-(options.wet?BIKE_BRAKING.rain:BIKE_BRAKING.dry)*dt);
  else if(speed>cap)nextSpeed=Math.max(cap,speed-BIKE_BRAKING.cruise*dt);
  else if(pedaling)nextSpeed=Math.min(cap,safeCap,speed+BIKE_ACCELERATION*dt*(input.analog?clamp(input.forward,0,1):1));
  else nextSpeed=speed*Math.exp(-BIKE_COAST_DAMPING*dt);
  if(!pedaling&&nextSpeed<.15)nextSpeed=0;
  const steerInput=clamp(Number(input.right)||0,-1,1);
  const angular=steerInput*Math.min(BIKE_TURN.maxRate,BIKE_TURN.lateralLimit/Math.max(speed,1));
  const turn=options.stopping?0:angular*dt;
  const distance=(speed+nextSpeed)*dt/2;
  const middle=heading+turn/2;
  const leanTarget=options.stopping?0:clamp(-Math.atan2(speed*angular,9.81),-BIKE_MAX_LEAN,BIKE_MAX_LEAN);
  // A damped pitch spring compresses under braking and rebounds when the wheels stop.
  const acceleration=dt?(nextSpeed-speed)/dt:0;
  const targetPitch=acceleration<0&&(braking||options.stopping)?-.085:
    input.run&&pedaling&&acceleration>0?.07*Math.max(0,1-speed/6):0;
  const previousPitch=state.pitch||0,previousRate=state.pitchRate||0;
  const delta=previousPitch-targetPitch,decay=Math.exp(-9*dt);
  const cos=Math.cos(14*dt),sin=Math.sin(14*dt);
  const pitch=targetPitch+decay*(delta*cos+(previousRate+9*delta)*sin/14);
  const pitchRate=decay*(previousRate*cos-(277*delta+9*previousRate)*sin/14);
  return {speed:nextSpeed,heading:heading+turn,steer:-steerInput*BIKE_MAX_STEER,
    lean:(state.lean||0)+(leanTarget-(state.lean||0))*(1-Math.exp(-dt/BIKE_TURN.leanTime)),
    pitch,pitchRate,distance,dx:Math.sin(middle)*distance,dz:-Math.cos(middle)*distance,pedaling};
}

export function bikePrefetchKeys(position,velocity,{size,hasChunk=()=>true,maxKeys=3}){
  const speed=Math.hypot(velocity.x,velocity.z);
  if(!(speed>0&&size>0&&maxKeys>0))return [];
  const length=Math.max(32,speed*1.5+speed*speed/(2*BIKE_BRAKING.safety)+4);
  const current=Math.floor(position.x/size)+'_'+Math.floor(position.z/size);
  const candidates=new Map(), offsets=[0,-BIKE_BODY.radius,BIKE_BODY.radius];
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

export function bikeBodyPoints(position,heading){
  return [-BIKE_BODY.halfWheelbase,0,BIKE_BODY.halfWheelbase].map(offset=>({
    x:position.x+Math.sin(heading)*offset,y:position.y,z:position.z-Math.cos(heading)*offset,
    radius:BIKE_BODY.radius,height:BIKE_BODY.height
  }));
}

export function traceBike(from,to,{heading=0,fromHeading=heading,probe}){
  const count=Math.max(1,Math.ceil((Math.hypot(to.x-from.x,to.z-from.z)+
    BIKE_BODY.halfWheelbase*Math.abs(heading-fromHeading))/.14));
  let last=from,angle=fromHeading,distance=0;
  for(let i=1;i<=count;i++){
    const fraction=i/count,nextAngle=fromHeading+(heading-fromHeading)*fraction;
    const next={x:from.x+(to.x-from.x)*fraction,y:last.y,z:from.z+(to.z-from.z)*fraction};
    const result=probe(last,next,nextAngle,angle);
    if(result.reason)return {last,distance,heading:angle,reason:result.reason};
    distance+=Math.hypot(next.x-last.x,next.z-last.z);
    last={...next,y:result.y};angle=nextAngle;
  }
  return {last,distance,heading:angle,reason:null};
}
