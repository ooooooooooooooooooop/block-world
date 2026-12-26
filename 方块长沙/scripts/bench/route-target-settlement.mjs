// Run from the game directory. Pass an empty output directory outside the repository.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,appendFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {cpus,totalmem,tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {scoreWalkRouteEdge} from '../../src/world.mjs';

const base='9e02f529bbc9d5132d2d2f0258e811fc73ddba0b';
const dir=process.argv[2]??resolve(tmpdir(),'route-settlement-'+Date.now());
console.log(dir);
mkdirSync(dir);
const hash=x=>createHash('sha256').update(x).digest('hex');
const raw=readFileSync('data/graph.json');
const log=row=>appendFileSync(resolve(dir,'runs.jsonl'),JSON.stringify(row)+'\n');
const url=src=>'data:text/javascript;base64,'+Buffer.from(src).toString('base64');
const file=(side,name)=>side==='A'?execFileSync('git',['show',base+':方块长沙/src/'+name],{encoding:'utf8'}):readFileSync('src/'+name,'utf8');
const sides=process.argv.includes('--baseline')?['A']:['A','B'];
const hashes=()=>sides.map(side=>['routes.mjs','walk-connections.mjs','world.mjs'].map(name=>hash(file(side,name))));
const before=hashes();
log({base,before,node:process.version,cpu:cpus()[0].model,memory:totalmem(),graph:hash(raw),budgetMs:24,maxStartDistance:24,physics:'clear synthetic trace, road heights from graph'});
async function load(side,count){
  let source=file(side,'routes.mjs');
  if(count){
    const insert=(at,code)=>{assert.equal(source.split(at).length,2);source=source.replace(at,code+at);};
    insert('const startsByEdge =',`const watch=new Set(targets.flatMap(t=>t.edge.reverse?[t.edge.fromId,t.edge.toId]:[t.edge.fromId]));
      const stats={began:performance.now(),targets:watch.size,pops:0,valid:0,relaxed:0,resumed:0};globalThis.samples.push(stats);`);
    insert('if (current.cost !==', 'stats.pops++;');
    source=source.replace('current.cost !== distances.get(current.id)) continue;', 'current.cost !== distances.get(current.id)) continue; stats.valid++;if(watch.delete(current.id)&&!watch.size)stats.last=stats.valid;');
    insert('let bestRoute = null;', 'stats.expansionMs=performance.now()-stats.began;stats.stale=stats.pops-stats.valid;');
    insert('distances.set(edge.id, nextCost)', 'stats.relaxed++;');

    if(side==='B')source=source.replace('yield* expand(false);',
      // The resumed vertex is processed again without another heap pop.
      '{ stats.resumed++; stats.valid--; stats.pops--; yield* expand(false); stats.stale=stats.pops-stats.valid; }');
  }
  const routes=url(source);
  let walk=file(side,'walk-connections.mjs').replaceAll('./routes.mjs',()=>routes)
    .replaceAll("from './","from '"+pathToFileURL(resolve('src')).href+'/');
  return {...await import(routes),...await import(url(walk))};
}
const trace=()=>({allowed:true});
async function build(mod){
  const start=performance.now(),roads=mod.buildGraph(JSON.parse(raw)),mid=performance.now();
  const {graph,evidence}=await mod.buildWalkNetwork(roads,[],{roadHeight:p=>p.y,standingAt:p=>p,trace});
  return {graph,build:{roads:mid-start,walk:performance.now()-mid,scheduling:evidence.scheduling}};
}
const mods=await Promise.all(sides.map(s=>load(s,false)));
const ids=[100,500,2000,5000,10000,15000,30000];
function input(graph,id){
  const s=graph.edges[id].from;
  const t=graph.edges.find(r=>Math.abs(Math.hypot(r.to.x-s.x,r.to.z-s.z)-200)<5).to;
  return [{x:s.x,y:s.y,z:s.z},{x:t.x,z:t.z}];
}
const caches=mods.map(()=>new Map());
let shared, disconnected, far;
async function pair(type,i,id,modules=mods){
  const results=[];
  for(const j of i%2?[...mods.keys()].reverse():mods.keys()){
    const m=modules[j],side=sides[j],cold=type==='cold';
    const {graph,build:timings}=cold||!shared?await build(m):{graph:shared};
    if(!cold)shared=graph;
    const [s,t]=input(graph,id);
    if(type==='long'||type==='broken'){
      if(!far){
        const connected=new Set([graph.edges[id].fromId]);
        far=s;
        for(const node of connected){
          const p=graph.nodes.get(node);
          if(Math.hypot(p.x-s.x,p.z-s.z)>Math.hypot(far.x-s.x,far.z-s.z))far=p;
          for(const edge of graph.adjacency.get(node))connected.add(edge.id);
        }
      }
      Object.assign(t,{x:far.x,z:far.z});
    }
    const options={trace,maxStartDistance:24,edgeCost:(e,d)=>scoreWalkRouteEdge(e,d),targetAccept:c=>c.edge.network==='road',startAccept:()=>true,cache:cold?new Map():caches[j]};
    if(m.stableWalkPolicy)options[m.stableWalkPolicy]=true;
    let network=graph;
    if(type==='node'){
      const node=m.routeProjections(graph,t,.01)[0].edge;
      const end=Math.hypot(node.to.x-t.x,node.to.z-t.z)<.01?node.toId:node.fromId;
      delete options.edgeCost;
      Object.assign(options,{targetRadius:.01,compareByTotalDistance:false,
        targetAccept:c=>c.edge.fromId===end||c.edge.toId===end});
    }
    if(type==='broken'){
      if(!disconnected){
        const adjacency=new Map(graph.adjacency);
        const ends=new Set(m.routeProjections(graph,t,graph.snapRadius).flatMap(c=>[c.edge.fromId,c.edge.toId]));
        for(const [id,list] of adjacency)if(list.some(e=>ends.has(e.id)))adjacency.set(id,list.filter(e=>!ends.has(e.id)));
        disconnected={...graph,adjacency};
      }
      network=disconnected;
    }
    globalThis.samples=[];
    const begin=performance.now();
    const result=await m.findWalkRoute(network,s,t,options);
    const ms=performance.now()-begin;
    assert.equal(result.reachable,type!=='broken');
    const row={side,type,i,id,s,t,ms,timings,heap:process.memoryUsage().heapUsed,stats:globalThis.samples,reachable:result.reachable,yields:result.physicalValidation.yieldCount};
    if(type==='count')assert.ok(row.stats[0]?.valid>0);
    log(row);
    writeFileSync(resolve(dir,[type,i,side].join('-')+'.json'),JSON.stringify(result));
    delete result.physicalValidation.yieldCount;
    results[j]=result;
  }
  if(results.length===2)assert.deepStrictEqual(...results);
}
if(sides.length===1){
  await pair('cold',0,100);
  for(const [i,id] of ids.entries())await pair('warm',i,id);
}else{
  await pair('preheat',0,100);
  for(let i=0;i<21;i++)await pair('warm',i,ids[i%7]);
  const counts=await Promise.all(sides.map(s=>load(s,true)));
  for(const [i,id] of ids.entries())await pair('count',i,id,counts);
  await pair('node',0,100,counts);
  await fixtures(counts);
  for(let i=0;i<5;i++)await pair('cold',i,ids[i]);
  for(const type of ['long','broken'])await pair(type,20,100,counts);
  for(const type of ['long','broken'])for(let i=0;i<20;i++)await pair(type,i,100);
}
assert.deepEqual(hashes(),before);
log({complete:true});

// Frozen differential for callbacks, overlay projections, rejection retries and
// endpoint exclusion. The long tail makes a missing early exit observable.
async function fixtures(modules){
  for(const name of ['connection','bands','blocked','resume','callback','throw']){
    const values=[];
    for(const [j,m] of modules.entries()){
      const side=sides[j],calls=[],p=x=>({x,y:0,z:0});
      const graph=m.buildGraph({
        nodes:Array.from({length:501},(_,i)=>[i,10*i,0,0]),
        edges:Array.from({length:500},(_,i)=>[i,i+1,10,false,
          {network:'local',record:i===2?'arrival':'path',hasSidewalk:i===1&&name==='bands'}]),
      });
      graph.hasWalkingBands=name==='bands';
      const options={budgetMs:1e6,maxStartDistance:.01,targetRadius:.01,
        trace:(a,b,e)=>{
          calls.push(['trace',e.edgeId,e.fromT,e.toT]);
          return name==='blocked'&&e.edgeId===1?{allowed:false,last:a,reason:'wall'}:trace();
        }};
      if(name==='connection')Object.assign(options,{targetRadius:4,targetAccept:c=>c.edge.record==='arrival',compareByTotalDistance:false});
      if(name==='resume')options.segmentAccept=(e,a,b)=>e.id!==2||b!==.5;
      if(name==='callback'||name==='throw'){
        options.edgeCost=(e,d)=>{
          calls.push(['cost',e.id,d]);
          if(name==='throw'&&e.id===350)throw Error('late cost');
          return d+(calls.length%3);
        };
        options.segmentAccept=(e,a,b)=>{calls.push(['filter',e.id,a,b]);return calls.length%17!==0||a<b;};
      }else if(m.stableWalkPolicy)options[m.stableWalkPolicy]=true;
      globalThis.samples=[];
      let result,error;
      try{result=await m.findWalkRoute(graph,p(1),p(25),options);}
      catch(e){error=e.message;}
      assert.equal(error,name==='throw'?'late cost':undefined);
      if(!error)assert.equal(result.reachable,!['blocked','resume'].includes(name));
      if(name==='resume'&&side==='B'){
        assert.equal(globalThis.samples[0].resumed,1);
        assert.equal(globalThis.samples[0].valid,graph.nodes.size);
      }
      if(name==='connection'&&side==='B')assert.equal(globalThis.samples[0].valid,4);
      if(name==='bands')assert.equal(result.physicalValidation.attempts,2);
      log({side,name,stats:globalThis.samples,error,calls:calls.length});
      const value={result,error,calls};
      writeFileSync(resolve(dir,name+'-'+side+'.json'),JSON.stringify(value));
      values.push(value);
    }
    assert.deepStrictEqual(...values);
  }
}
