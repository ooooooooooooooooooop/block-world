// A small 3D radius can still reach through a floor. Validate both the standing
// layer and the intervening walk; use this for hints, dialogs and invitations.
export const ACTOR_INTERACTION_RULES=Object.freeze({radius:5,maxLevelDifference:.9,probeSpacing:.25});
export function actorReachability(from,to,{radius=ACTOR_INTERACTION_RULES.radius,maxLevelDifference=ACTOR_INTERACTION_RULES.maxLevelDifference,probeSpacing=ACTOR_INTERACTION_RULES.probeSpacing,probeStep}={}){
  if(![from?.x,from?.y,from?.z,to?.x,to?.y,to?.z].every(Number.isFinite))return {allowed:false,reason:'invalid-position'};
  const distance=Math.hypot(to.x-from.x,to.y-from.y,to.z-from.z);
  if(distance>=radius)return {allowed:false,reason:'too-far',distance};
  if(Math.abs(to.y-from.y)>maxLevelDifference)return {allowed:false,reason:'different-standing-level',distance};
  if(typeof probeStep!=='function')throw new TypeError('Actor interaction requires a walkability probe');
  let previous={...from};const count=Math.max(1,Math.ceil(Math.hypot(to.x-from.x,to.z-from.z)/probeSpacing));
  for(let i=1;i<=count;i++){
    const t=i/count,x=from.x+(to.x-from.x)*t,z=from.z+(to.z-from.z)*t,result=probeStep({x,z,previous});
    if(!result||result.blocked||!Number.isFinite(result.y))return {allowed:false,reason:result?.reason??'blocked-walk',distance};
    previous={x,y:result.y,z};
  }
  if(Math.abs(previous.y-to.y)>.35)return {allowed:false,reason:'different-walk-surface',distance};
  return {allowed:true,reason:'same-reachable-standing-level',distance};
}
