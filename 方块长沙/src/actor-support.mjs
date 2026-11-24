// The step probe owns the accepted feet height. Player and citizen movement
// must validate and commit that same pose, including a leading-foot contact;
// sampling the lower centre face again can put a body inside a raised slab.
export function acceptedActorSupport(from,to,step,standingAt){
 if(step?.blocked||![from?.y,to?.x,to?.z,step?.y].every(Number.isFinite)||typeof standingAt!=='function')return null;
 const pose={x:to.x,y:step.y,z:to.z};
 return standingAt(pose,{resolvedY:step.y,supportReferenceY:step.supportReferenceY})?pose:null;
}
