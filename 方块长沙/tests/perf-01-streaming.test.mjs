import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createChunkBuildQueue,disposeTree,sampleTerrain} from '../src/world.mjs';
import {createEnvironmentKit,environmentColliders,environmentParts,resolveEnvironmentObject} from '../src/environment-objects.mjs';
import {voxelTreeCrown,voxelTreeLook} from '../src/environment-variants.mjs';
import {coverTrees,readGroundCover} from '../src/ground-cover.mjs';
import {partitionRenderItems} from '../src/render-batches.mjs';
import {createBudgetedChunkStreaming,neighborPriority} from '../src/chunk-streaming.mjs';
import {createFrameBudgetScheduler} from '../src/frame-budget.mjs';

test('paused speculative fetches leave the queue without dropping a promoted destination',async()=>{
 const clock=createFrameBudgetScheduler({enabled:false});
 let level=0;
 const scheduler=Object.create(clock,{degradation:{get:()=>level}});
 const fetched=[];
 const stream=createBudgetedChunkStreaming({scheduler,useWorker:false,sources:{a:'a',b:'b',c:'c'},
  keep:()=>true,priority:()=> 'prefetch',
  fetchChunk(key){fetched.push(key);return {key,terrain:{resolution:2,size:16,heights:[0,0,0,0]}};},
  onPublish:key=>key});
 try{
  const speculative=stream.request('a');
  const promoted=stream.request('b');
  assert.equal(stream.hasCriticalPending(),false);
  level=2;
  assert.equal(await stream.request('c'),null);
  const destination=stream.request('b',true);
  assert.equal(stream.hasCriticalPending(),true);
  clock.beginFrame();stream.pump();
  assert.equal(await speculative,null);
  await new Promise(setImmediate);
  clock.beginFrame();stream.pump();
  assert.equal(await destination,'b');
  assert.equal(await promoted,'b');
  assert.deepEqual(fetched,['b']);
  assert.equal(stream.size,0);
  assert.equal(stream.hasCriticalPending(),false);
 }finally{stream.dispose();}
});

test('budgeted streaming reserves critical capacity, reprioritizes turns and aborts stale fetches',async()=>{
 const scheduler=createFrameBudgetScheduler({enabled:false});
 const sources=Object.fromEntries(['0_0','1_0','-1_0','0_1','0_-1','9_9'].map(key=>[key,key]));
 const fetches=[],keep=new Set(Object.keys(sources)),published=[];
 let fx=1;
 const stream=createBudgetedChunkStreaming({scheduler,useWorker:false,sources,maxBackgroundChunks:1,
  keep:key=>keep.has(key),priority:key=>neighborPriority(key,{cx:0,cz:0,fx,fz:0,nearby:keep.has(key)}),
  fetchChunk(key,signal){
   const {promise,resolve}=Promise.withResolvers();
   fetches.push({key,signal,resolve});
   return promise;
  },onPublish:key=>{published.push(key);return key;}});
 const pump=()=>{scheduler.beginFrame();stream.pump();};
 const left=stream.request('-1_0'),side=stream.request('0_1'),ahead=stream.request('1_0');
 pump();
 assert.deepEqual(fetches.map(f=>f.key),['1_0']);
 const pin=stream.request('9_9',true),foot=stream.request('0_0');
 pump();
 assert.deepEqual(fetches.map(f=>f.key),['1_0','0_0','9_9']);
 fx=-1;
 keep.delete('9_9');
 keep.delete('1_0');
 stream.cancelStale({ignoreLookahead:true});
 assert.equal(fetches[0].signal.aborted,true);
 assert.equal(fetches[2].signal.aborted,false);
 assert.equal(await ahead,null);
 for(const f of fetches)f.resolve({key:f.key,terrain:{resolution:2,size:16,heights:[0,0,0,0]}});
 await new Promise(setImmediate);
 pump();
 assert.equal(await foot,'0_0');
 assert.equal(await pin,'9_9');
 pump();
 assert.equal(fetches.at(-1).key,'-1_0');
 keep.delete('-1_0');keep.delete('0_1');
 stream.cancelStale({ignoreLookahead:true});
 assert.equal(await left,null);assert.equal(await side,null);
 assert.equal(fetches.at(-1).signal.aborted,true);
 assert.deepEqual(published,['0_0','9_9']);
 stream.dispose();
 assert.equal(scheduler.pendingTasks,0);
});

test('streaming commits one build per pump in priority and lexical order',async()=>{
 const keys=['e','d','c','b','a','f','g','h','i'],built=[];
 const queue=createChunkBuildQueue({sources:Object.fromEntries(keys.map(k=>[k,{k}])),
  build:(key,data)=>{built.push(key);return data;},keep:()=>true,
  priority:key=>key==='e'?-1:key==='d'?1:2});
 const jobs=keys.map(key=>queue.request(key));
 assert.deepEqual(built,[]);
 for(let i=0;i<9;i++){assert.equal(queue.pump(),1);assert.equal(built.length,i+1);}
 assert.deepEqual(built,['e','d','a','b','c','f','g','h','i']);
 assert.equal(queue.pump(),0);
 assert.deepEqual(await Promise.all(jobs),keys.map(k=>({k})));
});

test('streaming promotes a shared promise while fetching and after enqueue',async()=>{
 let fetched=0,resolve;
 const queue=createChunkBuildQueue({sources:{a:'a',b:{}},keep:()=>false,priority:()=>0,
  fetchChunk:()=>{fetched++;return new Promise(r=>{resolve=r;});},build:key=>key});
 const a=queue.request('a'),b=queue.request('b');
 assert.equal(queue.request('a',true),a);
 assert.equal(queue.request('b',true),b);
 assert.equal(await b,'b');
 assert.equal(fetched,1);
 resolve({});
 assert.equal(await a,'a');
 assert.equal(queue.size,0);
});

test('streaming cancels stale payloads and fetch tokens, retries failure and settles dispose',async()=>{
 const fetches=[],failures=[];
 let keep=true;
 const queue=createChunkBuildQueue({sources:{a:'a',b:{},c:'c'},keep:()=>keep,priority:()=>0,
  fetchChunk:(key,signal)=>new Promise((resolve,reject)=>fetches.push({key,signal,resolve,reject})),
  build:(key,data)=>data.version,onError:(key,error)=>failures.push([key,error.message])});
 const stale=queue.request('a'),queued=queue.request('b');
 await Promise.resolve();
 keep=false;
 assert.equal(queue.pump(),0);
 assert.equal(await stale,null);assert.equal(await queued,null);
 assert.equal(fetches[0].signal.aborted,true);
 const failed=queue.request('a',true);
 await Promise.resolve();
 fetches[0].resolve({version:1});
 fetches[1].reject(new Error('retry'));
 assert.equal(await failed,null);
 assert.deepEqual(failures,[['a','retry']]);
 const retry=queue.request('a',true);
 await Promise.resolve();
 fetches[2].resolve({version:2});
 assert.equal(await retry,2);
 const disposing=queue.request('c',true);
 await Promise.resolve();
 queue.dispose();
 assert.equal(await disposing,null);
 assert.equal(fetches[3].signal.aborted,true);
 assert.equal(await queue.request('b',true),null);
});

test('riverside canopy batches retain every collider and release chunk-owned buffers on unload', t=>{
 const worldRoot=new THREE.Group(),materials=new Map(),releasedMaterials=new Set();
 const kit=createEnvironmentKit({materialFor:role=>{
  const material=new THREE.MeshBasicMaterial();
  material.addEventListener('dispose',()=>releasedMaterials.add(role));
  materials.set(role,material);
  return material;
 }});
 t.after(()=>{if(!kit.evidence().disposed)kit.dispose();});
 let before=0,after=0,colliders=0;
 for(const key of ['-5_0','-4_0','-3_0','-5_1','-4_1','-3_1','-5_2','-4_2','-3_2']){
  const raw=JSON.parse(readFileSync(new URL(`../data/chunks/${key}.json`,import.meta.url),'utf8'));
  const size=raw.terrain.size;
  const entry={key,originX:raw.ix*size,originZ:raw.iz*size,terrain:raw.terrain,group:new THREE.Group()};
  worldRoot.add(entry.group);
  const records=coverTrees(readGroundCover(raw.groundCover,size)).map((tree,index)=>{
   const x=entry.originX+tree.x,z=entry.originZ+tree.z;
   return {id:`${key}/${index}`,kind:'canopy-proxy',x,z,y:sampleTerrain(entry,x,z),scale:tree.scale};
  });
  const {root,batches}=kit.build(entry,records);
  const expected=records.flatMap(row=>environmentColliders(resolveEnvironmentObject(row),{baseElevation:row.y}));
  assert.deepEqual(entry.furniture,expected,key);
  assert.equal(entry.furniture.length,records.length,key);
  colliders+=entry.furniture.length;
  for(const role of ['leaf','bark']){
   const meshes=root.children.filter(mesh=>mesh.name===`environment-${role}`);
   const ownership=new Map();
   for(const mesh of meshes){
    assert.equal(mesh.userData.instanceOwners.length,mesh.count,key);
    for(const id of mesh.userData.instanceOwners)ownership.set(id,(ownership.get(id)??0)+1);
   }
   assert.equal(ownership.size,records.length,key);
   const points=records.map(row=>{
    const count=role==='leaf'?voxelTreeCrown(voxelTreeLook(row.x,row.z),1,0,1).length:4;
    assert.equal(ownership.get(row.id),count,row.id);
    const {position}=environmentParts(resolveEnvironmentObject(row)).find(p=>p.role===role);
    return [row.x-entry.originX,row.y+position[1],row.z-entry.originZ];
   });
   before+=partitionRenderItems(points,p=>p,{trianglesPerItem:12,maxTriangles:2048}).length;
   after+=batches.filter(batch=>batch.role===role).length;
  }
  let geometries=0,instances=0;
  for(const mesh of root.children){
   mesh.geometry.addEventListener('dispose',()=>geometries++);
   mesh.addEventListener('dispose',()=>instances++);
  }
  worldRoot.remove(entry.group);
  disposeTree(entry.group);
  assert.equal(geometries,root.children.length,key);
  assert.equal(instances,root.children.length,key);
  assert.equal(releasedMaterials.size,0,key);
 }
 assert.equal(worldRoot.children.length,0);
 assert.ok(after<=before*.8,`${before} -> ${after}`);
 t.diagnostic(`canopy fixture batches ${before} -> ${after}; ${colliders} identical colliders`);
 kit.dispose();
 assert.deepEqual(releasedMaterials,new Set(materials.keys()));
});
