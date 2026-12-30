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

const NULL_Y = Symbol('null-y');

function createPositionCache(maxEntries) {
  const byX = new Map();
  const evictX = new Float64Array(maxEntries);
  const evictZ = new Float64Array(maxEntries);
  const evictY = new Float64Array(maxEntries);
  const evictNull = new Uint8Array(maxEntries);
  let head = 0;
  let size = 0;

  function remove(x, z, yKey) {
    const byZ = byX.get(x);
    if (!byZ) return;
    const slot = byZ.get(z);
    if (!slot) return;
    if (slot.hasSingle && slot.y === yKey) {
      if (slot.more && slot.more.size > 0) {
        const nextEntry = slot.more.entries().next().value;
        slot.y = nextEntry[0];
        slot.value = nextEntry[1];
        slot.more.delete(nextEntry[0]);
      } else {
        byZ.delete(z);
        if (byZ.size === 0) byX.delete(x);
      }
      return;
    }
    if (slot.more && slot.more.delete(yKey)) {
      if (!slot.hasSingle && slot.more.size === 0) {
        byZ.delete(z);
        if (byZ.size === 0) byX.delete(x);
      }
    }
  }

  return {
    get size() { return size; },
    lookup(x, z, yKey) {
      const byZ = byX.get(x);
      if (byZ === undefined) return undefined;
      const slot = byZ.get(z);
      if (slot === undefined) return undefined;
      if (slot.hasSingle && slot.y === yKey) return slot;
      if (slot.more !== null && slot.more.has(yKey)) {
        return { value: slot.more.get(yKey) };
      }
      return undefined;
    },
    set(x, z, yKey, value) {
      let evicted = false;
      if (size === maxEntries) {
        const ex = evictX[head];
        const ez = evictZ[head];
        const ey = evictNull[head] ? NULL_Y : evictY[head];
        head = (head + 1) % maxEntries;
        size--;
        remove(ex, ez, ey);
        evicted = true;
      }
      let byZ = byX.get(x);
      if (byZ === undefined) {
        byZ = new Map();
        byX.set(x, byZ);
      }
      let slot = byZ.get(z);
      if (slot === undefined) {
        byZ.set(z, { hasSingle: true, y: yKey, value, more: null });
      } else if (slot.hasSingle && slot.y === yKey) {
        slot.value = value;
        return evicted;
      } else if (!slot.hasSingle) {
        slot.hasSingle = true;
        slot.y = yKey;
        slot.value = value;
      } else {
        if (slot.more === null) slot.more = new Map();
        if (slot.more.has(yKey)) {
          slot.more.set(yKey, value);
          return evicted;
        }
        slot.more.set(yKey, value);
      }
      const tail = (head + size) % maxEntries;
      evictX[tail] = x;
      evictZ[tail] = z;
      if (yKey === NULL_Y) {
        evictNull[tail] = 1;
        evictY[tail] = 0;
      } else {
        evictNull[tail] = 0;
        evictY[tail] = yKey;
      }
      size++;
      return evicted;
    },
    clear() {
      byX.clear();
      head = 0;
      size = 0;
    },
  };
}

export function createWalkQuery({surfaceAt,occupancyAt,isCurrent=()=>true,maxEntries=32768}={}){
 if(typeof surfaceAt!=='function'||typeof occupancyAt!=='function')throw new TypeError('Walking queries require surface and static occupancy resolvers');
 if(!Number.isInteger(maxEntries)||maxEntries<1)throw new RangeError('Invalid walking query capacity');
 const surfaces=createPositionCache(maxEntries),occupancies=createPositionCache(maxEntries),counts={surface:{requests:0,computed:0,reused:0,evicted:0},occupancy:{requests:0,computed:0,reused:0,evicted:0}};let disposed=false;
 const check=()=>{if(disposed)throw new Error('walking-query-disposed');if(!isCurrent())throw new Error('navigation-environment-changed');};
 const query=(cache,stats,resolve,x,z,y)=>{
  check();
  if(!Number.isFinite(x)||!Number.isFinite(z)||(y!=null&&!Number.isFinite(y)))throw new RangeError('Invalid walking query position');
  stats.requests++;
  const nx=x===0?0:x,nz=z===0?0:z,yKey=y==null?NULL_Y:(y===0?0:y);
  const hit=cache.lookup(nx,nz,yKey);
  if(hit!==undefined){stats.reused++;return hit.value;}
  const value=resolve(x,z,y);check();stats.computed++;
  if(cache.set(nx,nz,yKey,value))stats.evicted++;
  return value;
 };
 return{surfaceAt:(x,z,y=null)=>query(surfaces,counts.surface,surfaceAt,x,z,y),occupancyAt:(x,z,y)=>query(occupancies,counts.occupancy,occupancyAt,x,z,y),
  evidence:()=>({scope:'one-navigation-build',key:'exact-x-z-reference-or-resolved-height',maxEntries,...structuredClone(counts),retained:{surface:surfaces.size,occupancy:occupancies.size},disposed}),
  dispose(){surfaces.clear();occupancies.clear();disposed=true;}
 };
}

export function traceWalk(from,to,{probeStep,spacing=.14,endTolerance=.2}={}){
 if(!from||!to||!Number.isFinite(from.x)||!Number.isFinite(from.y)||!Number.isFinite(from.z)||!Number.isFinite(to.x)||!Number.isFinite(to.z))return {allowed:false,reason:'invalid-position'};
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
