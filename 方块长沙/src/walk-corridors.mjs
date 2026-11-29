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
 function measure(distance){
  const began=performance.now(),p=station(distance);let intervals=[];
  if(!hasModel(p))intervals=declared.usable?[[declared.minLane,declared.maxLane]]:[];
  else{
   const fit=prepareFits?.(p,limit)??fits;
   const valid=offset=>{queries++;return fit({...p,x:p.x+p.nx*offset,z:p.z+p.nz*offset});},step=.25;
   const samples=Array.from({length:Math.ceil(limit*2/step)+1},(_,i)=>Math.min(limit,-limit+i*step)),states=samples.map(valid);
   const edge=(a,b,inside)=>{while(b-a>precision){const m=(a+b)/2;if(valid(m)===inside)a=m;else b=m;}return inside?a:b;};
   let start=null;
   for(let i=0;i<samples.length;i++){
    if(states[i]&&start==null)start=i===0?samples[i]:edge(samples[i-1],samples[i],false);
    if(start!=null&&(!states[i]||i===samples.length-1)){const end=states[i]?samples[i]:edge(samples[i-1],samples[i],true);if(end-start>precision)intervals.push([start,end]);start=null;}
   }
  }
  const value={distance,intervals,basis:hasModel(p)?'finished-model-centre-clearance':'rendered-or-declared-source-band'};buildMs+=performance.now()-began;return value;
 }
 function row(index){if(!rows.has(index))rows.set(index,measure(positions[index]));return rows.get(index);}
 function local(distance){
  if(!localRows.has(distance)){if(localRows.size>=64)localRows.delete(localRows.keys().next().value);localRows.set(distance,measure(distance));}return localRows.get(distance);
 }
 function at(distance,lane=0){
  const d=clamp(distance,0,total);let hi=positions.findIndex(v=>v>=d);if(hi<0)hi=positions.length-1;const lo=positions[hi]===d?hi:Math.max(0,hi-1),a=row(lo),b=row(hi);let intervals;
  if(lo===hi)intervals=a.intervals;
  else if(a.intervals.length===1&&b.intervals.length===1&&Math.max(a.intervals[0][0],b.intervals[0][0])<=Math.min(a.intervals[0][1],b.intervals[0][1])){
   // Intersecting adjacent slices pins a taper to its narrowest end and can
   // forbid a real diagonal escape around a post. Follow the continuous sides;
   // allows() still checks the exact full body at every proposed position.
   const t=(d-a.distance)/(b.distance-a.distance);intervals=[a.intervals[0].map((v,i)=>v+(b.intervals[0][i]-v)*t)];
  }else intervals=local(d).intervals;
  const selected=intervals.reduce((best,value)=>!best||Math.abs(clamp(lane,...value)-lane)<Math.abs(clamp(lane,...best)-lane)?value:best,null);
  return{...station(d),distance:d,intervals,minLane:selected?.[0]??0,maxLane:selected?.[1]??0,usable:!!selected,basis:a.basis===b.basis?a.basis:'model/source contact'};
 }
 return{frames,total,station,at,
  allows(distance,lane){const p=at(distance,lane);return p.intervals.some(([a,b])=>lane>=a-1e-8&&lane<=b+1e-8)&&(!hasModel(p)||fits({...p,x:p.x+p.nx*lane,z:p.z+p.nz*lane}));},
  layout(distance,copy=0,lane=null){const p=at(distance,lane??0),preferred=(copy-1)*.75;return{...p,laneOffset:clamp(lane??preferred,p.minLane,p.maxLane),pathWidth:(p.maxLane-p.minLane)*Math.hypot(p.nx,p.nz)+ACTOR_BODY.radius*2};},
  evidence:()=>({version:1,id:path.id,source:path.placement??path.source,declaredWidth:path.width,body:{...ACTOR_BODY},searchOffsetLimit:limit,spacing,precision,total,frames,queries,buildMs,rows:[...rows.values()].sort((a,b)=>a.distance-b.distance),refinements:[...localRows.values()]})};
}
