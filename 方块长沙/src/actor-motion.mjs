// Metre-based actor occupancy shared by player movement and pedestrian steering.
// Planning a lane is separate from accepting a physical step (Reynolds, GDC99).
export const ACTOR_BODY=Object.freeze({radius:.47,height:1.82,gap:.05});

// Apply sprint multiplier to automatic walking without breaking active navigation.
// Slow-follow and yield states remain capped so sprinting never overrides collision safety.
export function resolveAutoSprintSpeed(baseSpeed, { sprintMultiplier = 1, maxSpeed = 8.4, bypassType = null } = {}) {
  const safeBase = Number.isFinite(baseSpeed) && baseSpeed > 0 ? baseSpeed : 0;
  if (safeBase <= 0) return 0;
  if (bypassType === 'follow' || bypassType === 'yield' || bypassType === 'yield-wait') return safeBase;
  const mult = Number.isFinite(sprintMultiplier) ? Math.max(1, Math.min(2.5, sprintMultiplier)) : 1;
  const cap = Number.isFinite(maxSpeed) && maxSpeed > 0 ? maxSpeed : safeBase * mult;
  return Math.min(cap, safeBase * mult);
}

// Reserve a step for each input interval before spending the remaining budget
// on held input. A burst with more transitions than substeps retains a jump
// press and the final held state even when some movement intervals coalesce.
export function runActorFrame(intervals,step){
 const limit=5,maxDt=.05;
 const kept=intervals.length<=limit?intervals:[...intervals.slice(0,limit-1),intervals.at(-1)];
 const counts=kept.map(()=>1);
 for(let slot=kept.length;slot<limit;slot++){
  let best=-1,largest=1e-6;
  for(let i=0;i<kept.length;i++){
   const gain=Math.min(maxDt,kept[i].dt-counts[i]*maxDt);
   if(gain>largest){best=i;largest=gain;}
  }
  if(best<0)break;
  counts[best]++;
 }
 for(let i=0;i<kept.length;i++){
  const {dt,input}=kept[i];
  let remaining=dt;
  const overflow=intervals.length>limit&&i===limit-1;
  const jumpEdges=overflow?intervals.slice(i).map(row=>row.input.jump):null;
  for(let substep=0;substep<counts[i];substep++){
   const duration=Math.min(maxDt,remaining);
   step(duration,jumpEdges?{...input,jumpEdges}:substep===0?input:{...input,yawDelta:0,pitchDelta:0});
   remaining-=duration;
  }
 }
}

export function shouldDeferNpcStep({frameParity,idParity,deferred,position,player,neighbors,id}){
 if(frameParity===idParity||deferred||(position.x-player.x)**2+(position.z-player.z)**2<=55**2)return false;
 return !neighbors.some(other=>other.id!==id&&
  (position.x-other.x)**2+(position.z-other.z)**2<=5**2&&Math.abs(position.y-other.y)<ACTOR_BODY.height);
}
import {clamp} from './util/geom.mjs';
const overlap=(a,b)=>a.y<(b.y+(b.height??ACTOR_BODY.height))-.000001&&a.y+(a.height??ACTOR_BODY.height)>b.y+.000001;

// Continuous cylinder sweep; a run frame cannot tunnel through a stationary
// person. The vertical interval rejects people on another floor. Existing
// overlap may be escaped, but never deepened by an ordinary movement command.
export function sweepActors(from,to,actors,excludeId){
 const dx=to.x-from.x,dz=to.z-from.z,dy=to.y-from.y,aa=dx*dx+dz*dz;
 let first=null;
 for(const actor of actors){
  if(excludeId!==undefined&&actor.id===excludeId)continue;
  const px=from.x-actor.x,pz=from.z-actor.z,r=(from.radius??ACTOR_BODY.radius)+(actor.radius??ACTOR_BODY.radius)+ACTOR_BODY.gap;
  const cc=px*px+pz*pz-r*r,bb=2*(px*dx+pz*dz);
  if(cc<0&&overlap(from,actor)&&bb>=-1e-10&&Math.hypot(to.x-actor.x,to.z-actor.z)>=Math.hypot(px,pz)-1e-9)continue;
  let lo=0,hi=1;
  if(aa<1e-14){if(cc>=0)continue;}
  else{const d=bb*bb-4*aa*cc;if(d<=0)continue;const root=Math.sqrt(d);lo=Math.max(lo,(-bb-root)/(2*aa));hi=Math.min(hi,(-bb+root)/(2*aa));}
  const bottom=actor.y-(from.height??ACTOR_BODY.height)+1e-6,top=actor.y+(actor.height??ACTOR_BODY.height)-1e-6;
  if(Math.abs(dy)<1e-12){if(from.y<=bottom||from.y>=top)continue;}
  else{let a=(bottom-from.y)/dy,b=(top-from.y)/dy;if(a>b)[a,b]=[b,a];lo=Math.max(lo,a);hi=Math.min(hi,b);}
  if(hi<=lo+1e-10||lo>=1)continue;
  if(!first||lo<first.t){const x=px+dx*lo,z=pz+dz*lo,length=Math.hypot(x,z)||1;first={id:actor.id,t:lo,nx:x/length,nz:z/length};}
 }
 return first;
}

// Steering predicts relative movement; accepting a real step still uses the
// original cylinder sweep. People on another storey do not become obstacles.
export function actorPathBlocked(from,to,actors,speed){
 const duration=Math.hypot(to.x-from.x,to.z-from.z)/speed;let first=null;
 for(const actor of actors){
  const hit=sweepActors(from,{...to,x:to.x-(actor.vx??0)*duration,z:to.z-(actor.vz??0)*duration},[actor]);
  if(hit&&(!first||hit.t<first.t))first={...hit,actor};
 }
 return first;
}

// A nearby intermediate routing knot is not a standing reservation. Use the
// same predicted occupancy as steering, so a crossing actor need not already
// occupy the exact dot. The complete connection to the next leg still has to
// pass the world's body trace; endpoints and blocked corners remain mandatory.
export function canPassOccupiedKnot(from,knot,next,actors,{speed,trace}={}){
 if(!next||Math.hypot(knot.x-from.x,knot.z-from.z)>=1.5||Math.abs(knot.y-from.y)>=.35)return false;
 const occupied=actors.some(a=>overlap(knot,a)&&Math.hypot(a.x-knot.x,a.z-knot.z)<ACTOR_BODY.radius*2+ACTOR_BODY.gap)||actorPathBlocked(from,knot,actors,speed);
 return Boolean(occupied&&trace(from,next)?.allowed);
}

// A route supplies intent, while the caller owns finished ground and walls.
// Plan only a short local bypass. Every leg must pass the same full-body trace
// as the world, including holes, rails, steps and the projected actor motion.
export function planActorDetour(from,target,actors,{speed,trace,preferredSide=1}={}){
 if(!(speed>0)||typeof trace!=='function')throw new TypeError('Actor detour needs speed and actual body trace');
 const distance=Math.hypot(target.x-from.x,target.z-from.z);if(distance<.05)return null;
 const tx=(target.x-from.x)/distance,tz=(target.z-from.z)/distance,nx=-tz,nz=tx,look=Math.min(distance,5),ahead={x:from.x+tx*look,y:from.y+(target.y-from.y)*look/distance,z:from.z+tz*look};
 const threat=actorPathBlocked(from,ahead,actors,speed);if(!threat)return null;
 const actor=threat.actor,along=(actor.x-from.x)*tx+(actor.z-from.z)*tz,lateral=(actor.x-from.x)*nx+(actor.z-from.z)*nz;
 let best=null;
 for(const margin of [.12,.04,.24])for(const side of [preferredSide,-preferredSide]){
  const separation=(from.radius??ACTOR_BODY.radius)+(actor.radius??ACTOR_BODY.radius)+ACTOR_BODY.gap+margin,offset=lateral+side*separation;
  const near=Math.max(0,along-separation*1.6),far=Math.min(distance,Math.max(near+.3,along+separation*1.6)),join=Math.min(distance,far+separation*1.2);
  const knots=[[near,offset],[far,offset],[join,0]].map(([d,l])=>({x:from.x+tx*d+nx*l,z:from.z+tz*d+nz*l}));
  let previous=from,elapsed=0,length=0,complete=true;const points=[];
  for(const knot of knots){
   if(Math.hypot(knot.x-previous.x,knot.z-previous.z)<.05)continue;
   const walk=trace(previous,knot);if(!walk?.allowed){complete=false;break;}
   const point={x:knot.x,y:walk.last.y,z:knot.z},leg=Math.hypot(point.x-previous.x,point.z-previous.z),projected=actors.map(a=>({...a,x:a.x+(a.vx??0)*elapsed,z:a.z+(a.vz??0)*elapsed}));
   if(actorPathBlocked(previous,point,projected,speed)){complete=false;break;}
   points.push(point);previous=point;length+=leg;elapsed+=leg/speed;
  }
  if(!complete||!points.length)continue;
  const cost=length+(side===preferredSide?0:.08);
  if(!best||cost<best.cost)best={points,side,actorId:actor.id,cost,arrivalTolerance:margin/2};
 }
 return best;
}

// A narrow corridor may permit following a slower person even when a complete
// passing manoeuvre is unavailable. Sample desired direction AND speed, then
// validate a short committed step. Prediction extends beyond that step; the
// caller refreshes it before the short commitment expires.
export function sampleActorVelocity(from,target,actors,{speed,trace,preferredSide=1,horizon=.65}={}){
 if(!(speed>0&&horizon>0)||typeof trace!=='function')throw new TypeError('Actor steering needs speed and actual body trace');
 const distance=Math.hypot(target.x-from.x,target.z-from.z);if(distance<.02)return null;
 const tx=(target.x-from.x)/distance,tz=(target.z-from.z)/distance;let best=null;
 for(const ratio of [1,.5,.25,.125,.0625])for(const angle of [0,preferredSide*Math.PI/6,-preferredSide*Math.PI/6,preferredSide*Math.PI/3,-preferredSide*Math.PI/3]){
  const chosenSpeed=speed*ratio,span=Math.min(distance,chosenSpeed*horizon),forward=Math.cos(angle),side=Math.sin(angle),dx=tx*forward-tz*side,dz=tz*forward+tx*side;
  if(Math.abs(span*side)>2)continue;
  const forecast={x:from.x+dx*span,y:from.y+(target.y-from.y)*span*forward/distance,z:from.z+dz*span};
  if(actorPathBlocked(from,forecast,actors,chosenSpeed))continue;
  const step=Math.min(2,span),point={x:from.x+dx*step,z:from.z+dz*step},walk=trace(from,point);if(!walk?.allowed)continue;
  point.y=walk.last.y;forecast.y=from.y+(point.y-from.y)*span/step;if(actorPathBlocked(from,forecast,actors,chosenSpeed))continue;
  const progress=(distance-Math.hypot(target.x-point.x,target.z-point.z))/(step/chosenSpeed),change=Math.hypot(dx*chosenSpeed-(from.vx??0),dz*chosenSpeed-(from.vz??0)),score=progress-.08*change-.12*Math.abs(angle);
  if(!best||score>best.score)best={points:[point],speed:chosenSpeed,side:angle?Math.sign(angle):preferredSide,arrivalTolerance:.02,score,type:'follow',age:0};
 }
 return best;
}

// When a narrow two-way passage has no safe passing lane, automatic walking
// may retreat to a supported point and wait for the other person to pass or
// turn. It never moves or interrupts the other actor, and never borrows ground.
export function planActorRetreat(from,target,actors,{speed,trace,preferredSide=1}={}){
 if(!(speed>0)||typeof trace!=='function')throw new TypeError('Actor retreat needs speed and actual body trace');
 const distance=Math.hypot(target.x-from.x,target.z-from.z);if(distance<.05)return null;
 const tx=(target.x-from.x)/distance,tz=(target.z-from.z)/distance,nx=-tz,nz=tx,look=Math.min(distance,3),ahead={x:from.x+tx*look,y:from.y+(target.y-from.y)*look/distance,z:from.z+tz*look};
 const threat=actorPathBlocked(from,ahead,actors,speed);if(!threat)return null;
 for(const backwards of [2.5,1.5,3.5])for(const side of [0,preferredSide*.65,-preferredSide*.65,preferredSide*1.2,-preferredSide*1.2]){
  const point={x:from.x-tx*backwards+nx*side,z:from.z-tz*backwards+nz*side},walk=trace(from,point);
  if(!walk?.allowed)continue;point.y=walk.last.y;
  if(actorPathBlocked(from,point,actors,speed))continue;
  return{points:[point],side:side?Math.sign(side):preferredSide,actorId:threat.actor.id,arrivalTolerance:.04,type:'yield'};
 }
 return null;
}

// A predictive preference, constrained by the path's usable width. The world
// still validates the resulting segment against floors, walls and other bodies.
export function pedestrianLane({position,velocity,normal,lane,preferredLane,limit,neighbors,excludeId,horizon=1.2}){
 let goal=clamp(preferredLane,-limit,limit),threat=null;
 for(const other of neighbors){
  if(excludeId!==undefined&&other.id===excludeId)continue;
  const px=position.x-other.x,pz=position.z-other.z,vx=velocity.x-(other.vx??0),vz=velocity.z-(other.vz??0),vv=vx*vx+vz*vz;
  const distanceSquared=px*px+pz*pz;
  if(distanceSquared>25.000000000001)continue;
  const t=vv?clamp(-(px*vx+pz*vz)/vv,0,horizon):0;
  const y=position.y+(velocity.y??0)*t,otherY=other.y+(other.vy??0)*t;
  if(!(y<(otherY+(other.height??ACTOR_BODY.height))-.000001&&y+(position.height??ACTOR_BODY.height)>otherY+.000001))continue;
  const d=Math.hypot(px+vx*t,pz+vz*t),now=Math.hypot(px,pz);
  if(d>=1.55||now>5||t===0&&now>=1.55)continue;
  const urgency=d+t*.35;
  if(threat&&urgency>=threat.urgency)continue;
  const signed=px*normal.x+pz*normal.z,side=Math.abs(signed)>.08?Math.sign(signed):Math.sign(lane||preferredLane)||1;
  threat={urgency,side};goal=clamp(lane+side*(1.55-d),-limit,limit);
 }
 return goal;
}
