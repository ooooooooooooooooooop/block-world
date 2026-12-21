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

export function formatInteractionPrompt(message,{touch=false}={}){
  if(!message||!touch)return message??'';
  return String(message)
    .replace(/再按\s*E\s*/g,'点击互动')
    .replace(/按\s*E\s*/g,'点击互动')
    .replace(/\bpress\s+E\b/gi,'tap Interact');
}

function facingScore(from,target,yaw=0){
  if(!target||!Number.isFinite(from?.x)||!Number.isFinite(from?.z)||!Number.isFinite(target?.x)||!Number.isFinite(target?.z))return 0;
  const dx=target.x-from.x,dz=target.z-from.z,len=Math.hypot(dx,dz);
  if(len<1e-6)return 1;
  // Player forward in world.mjs uses yaw where 0 faces -Z: forwardX = Math.sin(yaw), forwardZ = -Math.cos(yaw)
  const fx=Math.sin(yaw),fz=-Math.cos(yaw);
  return (dx*fx+dz*fz)/len;
}

export function resolveInteractionTarget({from,yaw=0,npc=null,placeCandidate=null}={}){
  if(!npc&&!placeCandidate)return {kind:'none',npc:null,placeCandidate:null};
  if(!npc)return {kind:'place',npc:null,placeCandidate};
  if(!placeCandidate)return {kind:'npc',npc,placeCandidate:null};
  if(npc.namedNpc)return {kind:'npc',npc,placeCandidate:null};
  if(placeCandidate.place?.priorityOverNpc)return {kind:'place',npc:null,placeCandidate};
  const npcPos=npc.root?.position??npc;
  const placePos=placeCandidate.anchor??placeCandidate.place?.anchor??placeCandidate.place;
  const npcDist=Number.isFinite(npcPos?.x)&&Number.isFinite(from?.x)
    ?Math.hypot(npcPos.x-from.x,(npcPos.y??from.y)-from.y,npcPos.z-from.z):Infinity;
  const placeDist=Number.isFinite(placeCandidate.distance)?placeCandidate.distance
    :(Number.isFinite(placePos?.x)&&Number.isFinite(from?.x)
      ?Math.hypot(placePos.x-from.x,(placePos.y??from.y)-from.y,placePos.z-from.z):Infinity);
  const npcScore=npcDist-facingScore(from,npcPos,yaw)*1.2;
  const placeScore=placeDist-facingScore(from,placePos,yaw)*1.2;
  return placeScore<=npcScore
    ?{kind:'place',npc:null,placeCandidate}
    :{kind:'npc',npc,placeCandidate:null};
}
