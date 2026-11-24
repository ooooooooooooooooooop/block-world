// Resolve each short step against the same standing surface and swept
// obstacles used by actors. A link's endpoints alone never establish access.

// One immutable navigation build may ask several physical consumers about the
// same exact feet position. Cache only standing and static point occupancy;
// step direction and swept barriers still belong to each individual trace.
export function sweptFootHeight(from,to,x,z,sampled){
 if(sampled==null||!Number.isFinite(sampled))return null;
 if(!Number.isFinite(from.y)||!Number.isFinite(to.y))return sampled;
 const dx=to.x-from.x,dz=to.z-from.z,length=dx*dx+dz*dz,t=length?Math.max(0,Math.min(1,((x-from.x)*dx+(z-from.z)*dz)/length)):1;
 // Accepted feet heights own the sweep. A centre-only sampler may still see
 // the lower approach while the leading foot is already on a solid tread.
 return Math.max(sampled,from.y+(to.y-from.y)*t);
}

export function createWalkQuery({surfaceAt,occupancyAt,isCurrent=()=>true,maxEntries=32768}={}){
 if(typeof surfaceAt!=='function'||typeof occupancyAt!=='function')throw new TypeError('Walking queries require surface and static occupancy resolvers');
 if(!Number.isInteger(maxEntries)||maxEntries<1)throw new RangeError('Invalid walking query capacity');
 const surfaces=new Map(),occupancies=new Map(),counts={surface:{requests:0,computed:0,reused:0,evicted:0},occupancy:{requests:0,computed:0,reused:0,evicted:0}};let disposed=false;
 const check=()=>{if(disposed)throw new Error('walking-query-disposed');if(!isCurrent())throw new Error('navigation-environment-changed');};
 const query=(map,stats,resolve,x,z,y)=>{
  check();if(![x,z].every(Number.isFinite)||y!=null&&!Number.isFinite(y))throw new RangeError('Invalid walking query position');
  stats.requests++;const key=JSON.stringify([x,z,y??null]);
  if(map.has(key)){stats.reused++;return map.get(key);}
  const value=resolve(x,z,y);check();stats.computed++;
  if(map.size===maxEntries){map.delete(map.keys().next().value);stats.evicted++;}
  map.set(key,value);return value;
 };
 return{surfaceAt:(x,z,y=null)=>query(surfaces,counts.surface,surfaceAt,x,z,y),occupancyAt:(x,z,y)=>query(occupancies,counts.occupancy,occupancyAt,x,z,y),
  evidence:()=>({scope:'one-navigation-build',key:'exact-x-z-reference-or-resolved-height',maxEntries,...structuredClone(counts),retained:{surface:surfaces.size,occupancy:occupancies.size},disposed}),
  dispose(){surfaces.clear();occupancies.clear();disposed=true;}
 };
}

export function traceWalk(from,to,{probeStep,spacing=.14,endTolerance=.2}={}){
 if(![from?.x,from?.y,from?.z,to?.x,to?.z].every(Number.isFinite))return {allowed:false,reason:'invalid-position'};
 if(typeof probeStep!=='function')throw new TypeError('A walk trace requires the physical step probe');
 if(!(spacing>0))throw new RangeError('Invalid walk probe spacing');
 const count=Math.max(1,Math.ceil(Math.hypot(to.x-from.x,to.z-from.z)/spacing));
 let previous={x:from.x,y:from.y,z:from.z};
 for(let i=1;i<=count;i++){
  const t=i/count,next={x:from.x+(to.x-from.x)*t,z:from.z+(to.z-from.z)*t},r=probeStep(previous,next);
  if(!r||r.blocked||!Number.isFinite(r.y))return {allowed:false,reason:r?.reason??'missing-standing-surface',at:i/count,last:previous,steps:i};
  previous={...next,y:r.y};
 }
 if(Number.isFinite(to.y)&&Math.abs(previous.y-to.y)>endTolerance)return {allowed:false,reason:'different-standing-level',last:previous,expectedY:to.y,steps:count};
 return {allowed:true,reason:null,last:previous,steps:count};
}
