// Keep only the physical chunks needed by a pending destination query alive.
// Geometry and the existing connection fitter still decide public access.
export function createDestinationReadiness({limit,load,evict,initialKeys,dependentKeys}){
 const pins=new Map();
 return {
  isPinned:key=>pins.has(key),
  async run(poi,operation,{isCurrent=()=>true,includeDeparture=true}={}){
   const held=new Set();
   const check=()=>{if(!isCurrent())throw new Error('navigation-cancelled');};
   async function retain(keys,{fitBudget=false}={}){
    check();
    let added=[...new Set(keys)].filter(k=>k&&!held.has(k));
    if(fitBudget){
     let slots=Math.max(0,limit-pins.size);
     added=added.filter(k=>pins.has(k)?true:slots-->0);
    }else if(new Set([...pins.keys(),...added]).size>limit)throw new Error('navigation-chunk-budget');
    if(!added.length)return 0;
    for(const key of added){held.add(key);pins.set(key,(pins.get(key)??0)+1);}
    for(const key of added){check();if(!await load(key))throw new Error('navigation-destination-unavailable');check();}
    return added.length;
   }
   try{
    await retain(initialKeys(poi,{includeDeparture}));
    // Loaded owners expose their actual approach points and support owners.
    // Resolve those dependencies before the immutable walking graph is built.
    await retain(dependentKeys(poi,held));
    check();return await operation(retain);
   }finally{
    for(const key of held){const n=pins.get(key)-1;if(n)pins.set(key,n);else pins.delete(key);}
    evict();
   }
  }
 };
}
