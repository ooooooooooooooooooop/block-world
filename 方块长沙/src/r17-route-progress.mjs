const valid = p => [p?.x,p?.y,p?.z].every(Number.isFinite);
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

// Pass the returned state back on the next manual frame. index is the next
// endpoint, never a business acknowledgement. Replace points on a replan.
export function matchProgress(route, pose, previous, nowMs) {
  const points = route?.points ?? route;
  const version = route?.travelVersion ?? route?.version;
  const targetId = route?.targetId ?? route?.routeId;
  const last = previous?.points === points && previous?.version === version &&
    previous?.targetId === targetId ? previous : null;
  if (last && nowMs < last.nowMs) return last;
  const invalid = {index:0, remainingMeters:null, replan:true, reason:'invalid-route'};
  if (!Array.isArray(points) || !points.length || !valid(pose) || !Number.isFinite(nowMs)) return invalid;
  const n = points.length;
  const suffix = last?.suffix ?? route.suffix ?? new Array(n).fill(0);
  if (!last && !route.suffix) {
    if (!points.every(valid)) return invalid;
    for (let i=n-2;i>=0;i--) suffix[i]=suffix[i+1]+distance(points[i],points[i+1]);
  }
  const start = last?.index ?? Math.max(0,Math.min(n-1,route.index ?? 0));
  const movement = last?.pose ? distance(last.pose,pose) : 0;
  const budget = movement + 2;
  const required = i => (points[i].required || points[i].mandatory || route.requiredIndices?.includes(i)) &&
    !(points[i].confirmed || route.confirmedIndices?.includes(i));
  let best = null;
  // Only search connected neighbours within the distance actually travelled.
  // On an exact crossing prefer the earliest segment in the current window.
  for (let i=Math.max(0,start-1);i<n;i++) {
    if (i > start && required(i-1)) break;
    const a=points[Math.max(0,i-1)], b=points[i];
    if (i>start+1 && suffix[start]-suffix[i-1]>budget) break;
    const dx=b.x-a.x, dz=b.z-a.z;
    const t=Math.max(0,Math.min(1,((pose.x-a.x)*dx+(pose.z-a.z)*dz)/(dx*dx+dz*dz||1)));
    const projection={x:a.x+t*dx,y:a.y+t*(b.y-a.y),z:a.z+t*dz};
    if (Math.abs(pose.y-projection.y)>1.25 || route.pathAllowed===false ||
      (typeof route.pathAllowed==='function' && !route.pathAllowed(pose,projection,i))) continue;
    const offsetMeters=distance(pose,projection);
    const remaining=suffix[i]+(1-t)*distance(a,b);
    if (last && Math.abs(remaining-last.alongRemaining)>budget) continue;
    if (!best || offsetMeters<best.offsetMeters-1e-6) {
      best={index:i,projection,t,offsetMeters,alongRemaining:remaining,remainingMeters:remaining+offsetMeters};
    }
    if (required(i)) break;
  }
  if (!best || best.offsetMeters>8) {
    return {...(last ?? {index:start,remainingMeters:null}),nowMs,replan:true,
      reason:best?'off-route':'unreachable',offsetMeters:best?.offsetMeters ?? null};
  }
  return {...best,points,suffix,targetId,version,nowMs,pose:{x:pose.x,y:pose.y,z:pose.z},
    replan:false,reason:null};
}
