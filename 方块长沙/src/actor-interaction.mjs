// A small 3D radius can still reach through a floor. Validate both the standing
// layer and the intervening walk; use this for hints, dialogs and invitations.
export const ACTOR_INTERACTION_RULES=Object.freeze({radius:5,maxLevelDifference:.9,probeSpacing:.25});
export const INTERACTION_STABILITY_RULES=Object.freeze({
  holdDurationSec:0.45,
  releaseRadius:6.2,
  switchHysteresisMeters:0.45,
  hintMaxDistance:24,
  hintWallCheckRadius:8,
});
export const INTERACTION_HINT_MAX_DISTANCE=INTERACTION_STABILITY_RULES.hintMaxDistance;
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

function readInteractionPosition(kind, target) {
  if (!target) return null;
  if (kind === 'npc') return target.root?.position ?? target;
  return target.anchor ?? target.place?.anchor ?? target.place ?? target;
}

function readInteractionId(kind, target) {
  if (!target) return null;
  if (kind === 'npc') return target.id ?? target.citizen?.profile?.seed ?? target.name ?? null;
  return target.place?.id ?? target.id ?? target.place?.name ?? null;
}

export function createInteractionTargetLatch({
  holdDurationSec = INTERACTION_STABILITY_RULES.holdDurationSec,
  releaseRadius = INTERACTION_STABILITY_RULES.releaseRadius,
  maxLevelDifference = ACTOR_INTERACTION_RULES.maxLevelDifference,
  switchHysteresisMeters = INTERACTION_STABILITY_RULES.switchHysteresisMeters,
} = {}) {
  let held = null;

  function clear() {
    held = null;
  }

  function isHeldStillValid(from, nowSec, canReach) {
    if (!held || !Number.isFinite(nowSec) || nowSec > held.heldUntilSec) return false;
    const pos = readInteractionPosition(held.kind, held.target);
    if (!pos || ![from?.x, from?.y, from?.z, pos.x, pos.y, pos.z].every(Number.isFinite)) return false;
    const dist = Math.hypot(pos.x - from.x, pos.y - from.y, pos.z - from.z);
    if (dist > releaseRadius || Math.abs(pos.y - from.y) > maxLevelDifference) return false;
    if (typeof canReach === 'function' && !canReach(held.kind, held.target, pos)) return false;
    return true;
  }

  function resolve({ nowSec = 0, from, yaw = 0, npc = null, placeCandidate = null, canReach = null } = {}) {
    const fresh = resolveInteractionTarget({ from, yaw, npc, placeCandidate });
    if (fresh.kind !== 'none') {
      const freshTarget = fresh.kind === 'npc' ? fresh.npc : fresh.placeCandidate;
      const freshId = readInteractionId(fresh.kind, freshTarget);
      if (held && held.kind === fresh.kind && held.id != null && held.id === freshId) {
        held.target = freshTarget;
        held.heldUntilSec = nowSec + holdDurationSec;
        return { ...fresh, latched: false };
      }
      if (held && isHeldStillValid(from, nowSec, canReach)) {
        const heldPos = readInteractionPosition(held.kind, held.target);
        const freshPos = readInteractionPosition(fresh.kind, freshTarget);
        const heldDist = Math.hypot(heldPos.x - from.x, heldPos.z - from.z);
        const freshDist = Math.hypot(freshPos.x - from.x, freshPos.z - from.z);
        const keepPriorityNpc = held.kind === 'npc' && held.target?.namedNpc && !(fresh.kind === 'npc' && fresh.npc?.namedNpc);
        const keepPriorityPlace = held.kind === 'place' && held.target?.place?.priorityOverNpc && !(fresh.kind === 'place' && fresh.placeCandidate?.place?.priorityOverNpc);
        if ((keepPriorityNpc || keepPriorityPlace || freshDist + switchHysteresisMeters > heldDist) &&
            !(fresh.kind === 'npc' && fresh.npc?.namedNpc) &&
            !(fresh.kind === 'place' && fresh.placeCandidate?.place?.priorityOverNpc)) {
          return held.kind === 'npc'
            ? { kind: 'npc', npc: held.target, placeCandidate: null, latched: true }
            : { kind: 'place', npc: null, placeCandidate: held.target, latched: true };
        }
      }
      held = { kind: fresh.kind, id: freshId, target: freshTarget, heldUntilSec: nowSec + holdDurationSec };
      return { ...fresh, latched: false };
    }
    if (isHeldStillValid(from, nowSec, canReach)) {
      return held.kind === 'npc'
        ? { kind: 'npc', npc: held.target, placeCandidate: null, latched: true }
        : { kind: 'place', npc: null, placeCandidate: held.target, latched: true };
    }
    held = null;
    return { kind: 'none', npc: null, placeCandidate: null, latched: false };
  }

  return {
    resolve,
    clear,
    getState: () => held ? { kind: held.kind, id: held.id, heldUntilSec: held.heldUntilSec } : null,
  };
}
