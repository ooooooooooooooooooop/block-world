import {createWalkCorridor} from './walk-corridors.mjs';
import {regionClearance} from './space-boundaries.mjs';

const horizontal=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const xyz=p=>[p.x,p.y,p.z].map(n=>n.toFixed(6)).join('/');
const rawPoints=c=>c.sourcePoints??c.points;
const nodeKey=(c,p)=>JSON.stringify([c.owner,c.spaceId,p.level,p.sourcePointId]);

/** Resolve source intent inside its own loaded public space. One source node
 * has one binding for the complete owner snapshot. A source edge may bend,
 * but may not borrow a private floor, another level or an unmodelled gap.
 * The caller owns support/physics and the cancellable work budget.
 */
export async function fitSourceConnections(records,{supportAt,trace,checkpoint=async()=>{}}={}){
 if(typeof supportAt!=='function'||typeof trace!=='function')throw new TypeError('Source layout needs actual support and physical traces');
 const selected=records.filter(c=>['source-corridor','source-interface'].includes(c.layoutPolicy)),nodes=new Map(),corridors=new Map(),supportCache=new Map(),traceCache=new Map();
 const evidence={policy:'shared-source-body-corridor',sourceRecords:selected.length,interfaceRecords:selected.filter(c=>c.layoutPolicy==='source-interface').length,bindings:[],records:[],supportChecks:0,segmentChecks:0};
 const support=(c,p)=>{
  if(c.layoutPolicy==='source-interface')p={...p,bind:'outdoor-ground',level:p.sourcePointId?p.level:regionClearance(c.supportDomain.host,p.x,p.z)<0?c.supportDomain.level:'ground'};
  const key=JSON.stringify([c.owner,c.spaceId,c.layoutPolicy,p.level,xyz(p),p.supportRole??null]);
  // Cache geometric support only. A corridor station and a named source node
  // can share XYZ while carrying different identity/provenance fields.
  if(!supportCache.has(key)){evidence.supportChecks++;const hit=supportAt(c,p);supportCache.set(key,hit&&Number.isFinite(hit.y)&&(c.layoutPolicy==='source-interface'||Math.abs(hit.y-p.y)<=.2)?{y:hit.y}:null);}
  const hit=supportCache.get(key);return hit?{...p,y:hit.y}:null;
 };
 const makeCorridor=(c,points)=>createWalkCorridor({...c,points,frames:null},{fits:p=>!!support(c,{...p,level:rawPoints(c)[0].level}),hasModel:()=>true});
 const corridor=c=>{
  if(!corridors.has(c))corridors.set(c,makeCorridor(c,c.layoutPoints??rawPoints(c)));
  return corridors.get(c);
 };
 for(const c of selected){
  const points=rawPoints(c),level=points[0]?.level;
  const interfacePath=c.layoutPolicy==='source-interface';
  if(points.length!==2||!level||points.some(p=>!p.level||!interfacePath&&p.level!==level||typeof p.sourcePointId!=='string'||!p.sourcePointId)||interfacePath&&c.supportDomain?.kind!=='indoor-outdoor')throw new TypeError('Source corridor requires two named same-level or explicit interface endpoints: '+c.id);
  if(c.layoutPoints&&(c.layoutPoints.length<2||c.layoutPoints.some(p=>!interfacePath&&p.level!==level||![p.x,p.y,p.z].every(Number.isFinite))||distance(c.layoutPoints[0],points[0])>1e-6||distance(c.layoutPoints.at(-1),points[1])>1e-6))throw new TypeError('Source corridor layout must retain its registered source endpoints: '+c.id);
  for(const[index,p]of points.entries()){
   const key=nodeKey(c,p);if(!nodes.has(key))nodes.set(key,{raw:p,record:c,incidents:[],conflict:false});
   const n=nodes.get(key);n.conflict||=distance(n.raw,p)>1e-6;n.incidents.push({record:c,index});
  }
 }
 const bindings=new Map();
 const sharedSupport=(n,p)=>{let point=null;for(const {record:c,index}of n.incidents){const raw=rawPoints(c)[index],hit=support(c,{...raw,x:p.x,y:p.y,z:p.z});if(!hit||point&&Math.abs(hit.y-point.y)>1e-6)return null;point=hit;}return point?{...n.raw,x:p.x,y:point.y,z:p.z}:null;};
 for(const[key,n]of nodes){
  n.incidents.sort((a,b)=>(a.record.layoutPolicy==='source-interface')-(b.record.layoutPolicy==='source-interface')||a.record.id.localeCompare(b.record.id));n.record=n.incidents[0].record;n.raw=rawPoints(n.record)[n.incidents[0].index];
  await checkpoint();let point=n.conflict?null:sharedSupport(n,n.raw);
  if(!point&&!n.conflict){
   const choices=[];
   for(const{record:c,index}of n.incidents){
    if(horizontal(...rawPoints(c))<1e-8)continue;
    const co=corridor(c);
    // A portal's source point may sit on the very end of its public floor.
    // Search into incident corridors as well as sideways; never borrow the
    // unmodelled floor beyond the portal to support half of the body.
    for(const inset of[0,.25,.5,.75,1,1.5,2]){
     const at=co.at(index?Math.max(0,co.total-inset):Math.min(co.total,inset));
     for(const[lo,hi]of at.intervals)for(const lane of[Math.max(lo,Math.min(hi,0)),(lo+hi)/2,lo+(hi-lo)*.25,lo+(hi-lo)*.75]){
      const p=sharedSupport(n,{...n.raw,x:at.x+at.nx*lane,z:at.z+at.nz*lane});if(p&&horizontal(p,n.raw)<=2)choices.push(p);
     }
     await checkpoint();
    }
    await checkpoint();
   }
   choices.sort((a,b)=>horizontal(a,n.raw)-horizontal(b,n.raw)||a.x-b.x||a.z-b.z);point=choices[0]??null;
  }
  bindings.set(key,point);
  if(!point||distance(point,n.raw)>1e-6)evidence.bindings.push({key,sourcePoint:{...n.raw},point,reason:n.conflict?'conflicting-source-node':!point?'no-shared-supported-endpoint':null,incidents:n.incidents.map(i=>i.record.id)});
 }
 const segment=async(c,a,b)=>{
  await checkpoint();const key=JSON.stringify([c.owner,c.spaceId,c.layoutPolicy,a.level,b.level,xyz(a),xyz(b),!!c.oneWay]);
  if(traceCache.has(key))return traceCache.get(key);
  evidence.segmentChecks++;let allowed=(await trace(a,b)).allowed;
  if(allowed&&!c.oneWay)allowed=(await trace(b,a)).allowed;
  if(allowed){
   const count=Math.max(1,Math.ceil(horizontal(a,b)/.14));
   for(let i=0;i<=count;i++){
    if(!support(c,{x:a.x+(b.x-a.x)*i/count,y:a.y+(b.y-a.y)*i/count,z:a.z+(b.z-a.z)*i/count,level:a.level})){allowed=false;break;}
    await checkpoint();
   }
  }
  traceCache.set(key,allowed);return allowed;
 };
 const output=new Map();
 for(const c of selected){
  await checkpoint();const raw=rawPoints(c),bind=p=>{const q=bindings.get(nodeKey(c,p));return q?{...p,x:q.x,y:q.y,z:q.z}:null;},a=bind(raw[0]),b=bind(raw[1]);let points=null,reason=null,failedAt=null;
  if(!a||!b)reason='no-shared-supported-endpoint';
  else if(await segment(c,a,b))points=[a,b];
  else if(horizontal(raw[0],raw[1])<1e-8)reason='no-continuous-body-corridor';
  else{
   // Shared source bindings may move a portal along an incident indoor path.
   // Rebuild its execution frame, while retaining the original source curve.
   const intent=c.layoutPoints??raw,co=distance(a,intent[0])>1e-6||distance(b,intent.at(-1))>1e-6?makeCorridor(c,[a,...intent.slice(1,-1),b]):corridor(c),stations=[0,...Array.from({length:Math.ceil(co.total/.5)-1},(_,i)=>(i+1)*.5),co.total],layers=[];
   for(let i=0;i<stations.length;i++){
    await checkpoint();const at=co.at(stations[i]),candidates=[...at.intervals.flatMap(([lo,hi])=>[Math.max(lo,Math.min(hi,0)),(lo+hi)/2,lo+(hi-lo)*.2,lo+(hi-lo)*.8].map(lane=>support(c,{x:at.x+at.nx*lane,y:at.y,z:at.z+at.nz*lane,level:a.level})).filter(Boolean)),...(i===0?[a]:i===stations.length-1?[b]:[])];
    const unique=[...new Map(candidates.map(p=>[xyz(p),p])).values()],layer=[];
    for(const p of unique){
     if(i===0){if(p===a)layer.push({p,cost:0,parent:null});else if(await segment(c,a,p))layer.push({p,cost:distance(a,p),parent:{p:a,cost:0,parent:null}});continue;}
     let best=null;
     for(const previous of layers[i-1]){
      if(!await segment(c,previous.p,p))continue;const cost=previous.cost+distance(previous.p,p);
      if(!best||cost<best.cost)best={p,cost,parent:previous};
     }
     if(best)layer.push(best);
    }
    layers.push(layer);if(!layer.length){reason='no-continuous-body-corridor';failedAt={distance:stations[i],intervals:at.intervals};break;}
   }
   if(!reason){
    const ends=[];for(const node of layers.at(-1))if(node.p===b)ends.push(node);else if(await segment(c,node.p,b))ends.push({p:b,cost:node.cost+distance(node.p,b),parent:node});
    if(!ends.length){reason='no-continuous-body-corridor';failedAt={distance:co.total,endpointTransfer:true};}
    else{points=[];for(let n=ends.sort((a,b)=>a.cost-b.cost)[0];n;n=n.parent)points.push(n.p);points.reverse();
    const simplified=[points[0]];
    for(let i=0;i<points.length-1;){let j=points.length-1;for(;j>i+1;j--)if(await segment(c,points[i],points[j]))break;simplified.push(points[j]);i=j;}points=simplified;}
   }
  }
  const result=points?{...c,points,sourcePoints:raw.map(p=>({...p})),layoutStatus:'fitted',layoutBasis:evidence.policy,pointBindings:raw.flatMap((p,index)=>{const point=index?b:a;return distance(p,point)>1e-6?[{index,sourcePoint:{...p},point:{...point}}]:[];})}:{...c,sourcePoints:raw.map(p=>({...p})),layoutStatus:'blocked',layoutReason:reason,layoutFailure:failedAt};
  output.set(c,result);evidence.records.push({id:c.id,status:result.layoutStatus,reason,sourceKnots:raw.length,executionKnots:points?.length??0,failedAt});
 }
 evidence.supportCacheSize=supportCache.size;return{connections:records.map(c=>output.get(c)??c),evidence};
}
