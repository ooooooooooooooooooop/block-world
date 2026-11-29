import {ACTOR_BODY} from './actor-motion.mjs';
import {roadStation,ribbonFrames,roadPedestrianLayout} from './road-sections.mjs';

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

// A route supplies intent and source width. Its centre-space corridor is a
// separate, revision-owned query against the finished model, not a new width
// claim about the real site. Ordinary roads retain their rendered band contract.
export function createWalkCorridor(path,{fits,prepareFits,hasModel=()=>true,spacing=.5,precision=.01}={}){
 if(typeof fits!=='function'||path.points?.length<2||!(spacing>0)||!(precision>0))throw new TypeError('Invalid walking corridor');
 const frames=path.frames?.length===path.points.length?path.frames:ribbonFrames(path.points),stations=[0];
 for(let i=1;i<path.points.length;i++)stations.push(stations.at(-1)+Math.hypot(path.points[i].x-path.points[i-1].x,path.points[i].z-path.points[i-1].z));
 const total=stations.at(-1);if(!(total>0))throw new RangeError('Walking corridor has no length');
 const positions=[...new Set([...stations,...Array.from({length:Math.ceil(total/spacing)},(_,i)=>Math.min(total,i*spacing))])].sort((a,b)=>a-b),rows=new Map(),localRows=new Map(),declared=roadPedestrianLayout(path),limit=Math.max(2,(Number(path.width)||2)/2);
 let queries=0,buildMs=0;
 const station=distance=>roadStation(path.points,frames,clamp(distance,0,total));
 function* measure(distance){
  const p=station(distance),model=hasModel(p);let intervals=[];
  if(!model)intervals=declared.usable?[[declared.minLane,declared.maxLane]]:[];
  else{
   const fit=prepareFits?.(p,limit)??fits;
   const valid=offset=>{queries++;return fit({...p,x:p.x+p.nx*offset,z:p.z+p.nz*offset});},step=.25;
   function* edge(a,b,inside){
    while(b-a>precision){const m=(a+b)/2,accepted=valid(m);yield;if(accepted===inside)a=m;else b=m;}
    return inside?a:b;
   }
   let start=null,previous=-limit;
   const last=Math.ceil(limit*2/step);
   for(let i=0;i<=last;i++){
    const offset=Math.min(limit,-limit+i*step),accepted=valid(offset);yield;
    if(accepted&&start==null)start=i===0?offset:yield* edge(previous,offset,false);
    if(start!=null&&(!accepted||i===last)){
     const end=accepted?offset:yield* edge(previous,offset,true);
     if(end-start>precision)intervals.push([start,end]);
     start=null;
    }
    previous=offset;
   }
  }
  return{distance,intervals,basis:model?'finished-model-centre-clearance':'rendered-or-declared-source-band'};
 }
 function store(map,key,value){
  if(map===localRows&&map.size>=64)map.delete(map.keys().next().value);
  map.set(key,value);
 }
 const pending=new Set();
 function slice(map,key,distance,enqueue){
  if(map.has(key))return map.get(key);
  if(!enqueue){
   const began=performance.now(),task=measure(distance);
   let result=task.next();
   while(!result.done)result=task.next();
   buildMs+=performance.now()-began;store(map,key,result.value);
   return result.value;
  }
  if(!pending.has(distance)){
   pending.add(distance);
   const task=measure(distance);
   enqueue(()=>{
    const began=performance.now(),result=map.has(key)?{done:true}:task.next();
    buildMs+=performance.now()-began;
    if(result.done){pending.delete(distance);if(result.value)store(map,key,result.value);}
    return result.done;
   });
  }
  return null;
 }
 function at(distance,lane=0,enqueue=null){
  const d=clamp(distance,0,total);let hi=positions.findIndex(v=>v>=d);if(hi<0)hi=positions.length-1;
  const lo=positions[hi]===d?hi:Math.max(0,hi-1),a=slice(rows,lo,positions[lo],enqueue),b=slice(rows,hi,positions[hi],enqueue);
  let intervals=null;
  if(a&&b&&lo===hi)intervals=a.intervals;
  else if(a&&b&&a.intervals.length===1&&b.intervals.length===1&&Math.max(a.intervals[0][0],b.intervals[0][0])<=Math.min(a.intervals[0][1],b.intervals[0][1])){
   // Intersecting adjacent slices pins a taper to its narrowest end and can
   // forbid a real diagonal escape around a post. Follow the continuous sides;
   // allows() still checks the exact full body at every proposed position.
   const t=(d-a.distance)/(b.distance-a.distance);intervals=[a.intervals[0].map((v,i)=>v+(b.intervals[0][i]-v)*t)];
  }else if(a&&b){
   // Only NPC steering uses nearby samples. Keep them within the same grid
   // interval and recheck every proposed endpoint at its actual station.
   const width=b.distance-a.distance,count=Math.ceil(width/.12);
   const sample=enqueue?a.distance+width*(Math.min(count-1,Math.floor((d-a.distance)/width*count))+.5)/count:d;
   intervals=slice(localRows,sample,sample,enqueue)?.intervals??null;
  }
  const selected=intervals?.reduce((best,value)=>!best||Math.abs(clamp(lane,...value)-lane)<Math.abs(clamp(lane,...best)-lane)?value:best,null);
  return{...station(d),distance:d,intervals,minLane:selected?.[0]??(enqueue?lane:0),maxLane:selected?.[1]??(enqueue?lane:0),usable:!!selected,basis:a?.basis===b?.basis?a?.basis:'model/source contact'};
 }
 const fitsAt=(p,lane)=>!hasModel(p)||fits({...p,x:p.x+p.nx*lane,z:p.z+p.nz*lane});
 return{frames,total,station,at,
  allows(distance,lane){const p=at(distance,lane);return p.intervals.some(([a,b])=>lane>=a-1e-8&&lane<=b+1e-8)&&fitsAt(p,lane);},
  fitsNpcEndpoint(p,lane){
   if(!hasModel(p))return declared.usable&&lane>=declared.minLane-1e-8&&lane<=declared.maxLane+1e-8;
   return fits({...p,x:p.x+p.nx*lane,z:p.z+p.nz*lane});
  },
  layout(distance,copy=0,lane=null){const p=at(distance,lane??0),preferred=(copy-1)*.75;return{...p,laneOffset:clamp(lane??preferred,p.minLane,p.maxLane),pathWidth:(p.maxLane-p.minLane)*Math.hypot(p.nx,p.nz)+ACTOR_BODY.radius*2};},
  evidence:()=>({version:1,id:path.id,source:path.placement??path.source,declaredWidth:path.width,body:{...ACTOR_BODY},searchOffsetLimit:limit,spacing,precision,total,frames,queries,buildMs,rows:[...rows.values()].sort((a,b)=>a.distance-b.distance),refinements:[...localRows.values()]})};
}
