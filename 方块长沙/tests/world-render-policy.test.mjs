import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createPeopleBatch} from '../src/people-batch.mjs';
import {createImmutableRenderPool} from '../src/immutable-render-pool.mjs';
import {addIndoorSignBatches} from '../src/indoor-retail.mjs';
import {compactDetachedCameraOccluders,nearCameraOccluders,snapshotCameraOccluders} from '../src/camera-rig.mjs';
import {createPlanarIndex} from '../src/planar-index.mjs';
import {disposeTree} from '../src/world.mjs';
import {createWelcomeDirector,WELCOME_DIRECTOR_DEFAULTS} from '../src/world/welcome-director.mjs';
import {chunkCacheLimit,chunkGeometryBytes,createMobileMemoryGovernor,createRetailPortalSight,createShadowRefreshPolicy,detectMobileRenderProfile,indoorRetailVisible} from '../src/world-render-policy.mjs';

function extractWorldFunction(source, name) {
  const startToken = `  function ${name}(`;
  const start = source.indexOf(startToken);
  assert.notEqual(start, -1, `missing function ${name}`);
  const end = source.indexOf('\n  }', start + startToken.length);
  assert.notEqual(end, -1, `missing closing brace for function ${name}`);
  return source.slice(start, end + 4);
}

function extractWorldConst(source, name) {
  const startToken = `  const ${name}=`;
  const start = source.indexOf(startToken);
  assert.notEqual(start, -1, `missing const ${name}`);
  const end = source.indexOf('\n  };', start + startToken.length);
  assert.notEqual(end, -1, `missing closing brace for const ${name}`);
  return source.slice(start, end + 5);
}

test('iPhone and normal Android start sharp while weak phones keep native CSS resolution',()=>{
  const iphone=detectMobileRenderProfile({isMobileUA:true,isAppleMobile:true,shortSidePx:390});
  const android=detectMobileRenderProfile({isMobileUA:true,deviceMemoryGb:8});
  const weak=detectMobileRenderProfile({isMobileUA:true,deviceMemoryGb:4});
  assert.deepEqual(iphone,android);
  assert.deepEqual([iphone.maxDpr,iphone.maxPixels,iphone.antialias],[2.0,1_850_000,true]);
  assert.deepEqual([weak.maxDpr,weak.antialias],[1,false]);
  const normalGovernor=createMobileMemoryGovernor(iphone), weakGovernor=createMobileMemoryGovernor(weak);
  for(let i=0;i<50;i++){
    normalGovernor.sampleFrame(60);
    weakGovernor.sampleFrame(60);
  }
  assert.equal(normalGovernor.getSnapshot().maxDpr,1.5);
  for(let i=0;i<50;i++){
    normalGovernor.sampleFrame(60);
    weakGovernor.sampleFrame(60);
  }
  assert.equal(normalGovernor.getSnapshot().maxDpr,1.25);
  assert.equal(weakGovernor.getSnapshot().maxDpr,1);
  weakGovernor.planEviction({fixedBytes:{geometryBytes:65*1024**2}});
  assert.equal(weakGovernor.getSnapshot().maxDpr,.9);
  weakGovernor.planEviction();
  assert.equal(weakGovernor.getSnapshot().maxDpr,1);
});

test('mobile shadow refresh coalesces streamed caster changes within the interval',()=>{
  const due=createShadowRefreshPolicy(1,{throttleDirty:true});
  const sun={position:new THREE.Vector3(30,40,0),target:{position:new THREE.Vector3()}};
  const tick=(now,force=false)=>due({now,force,dirty:true,interval:160,sun,eye:new THREE.Vector3()});
  assert.equal(tick(0),true);
  assert.equal(tick(159),false);
  assert.equal(tick(160),true);
  assert.equal(tick(161,true),true);
});

test('retail visibility follows the volume, floor and unobstructed entrance',()=>{
  const fixture={volume:{polygon:[[0,0],[6,0],[6,6],[0,6]]},minY:3,maxY:7,portals:[{x:0,y:4.5,z:3}]};
  const contains=(x,z)=>x>0&&x<6&&z>0&&z<6;
  const outside={x:-5,y:4.5,z:3},inside={x:3,y:4.5,z:3};
  const sight=createRetailPortalSight();
  const wall=new THREE.Mesh(new THREE.BoxGeometry(.2,5,6),new THREE.MeshBasicMaterial());
  wall.position.set(-2,4,3);
  wall.updateMatrixWorld();
  const visible=(player,eye,obstacles=[])=>indoorRetailVisible(fixture,player,eye,contains,
    (position,portal)=>sight(position,portal,0,0,()=>obstacles));
  assert.equal(visible(outside,outside,[wall]),false);
  assert.equal(visible(outside,outside),true);
  assert.equal(visible(inside,outside,[wall]),true);
  assert.equal(visible(outside,inside,[wall]),true);
  assert.equal(visible({...inside,y:1},outside,[wall]),false);
  disposeTree(wall);
});

test('retail signs batch per floor, reuse identical atlas pages and release through their owner',()=>{
  const drawn=[],doc={createElement(){return {getContext(){return {
    canvas:this,measureText:()=>({width:40}),fillText:text=>drawn.push(text),
  };}};}};
  const root=new THREE.Group(),l1=new THREE.Group(),l2=new THREE.Group();
  root.add(l1,l2);
  const front={width:4,height:4,nx:0,nz:1,floorY:0,localX:0,localZ:0};
  const pool=createImmutableRenderPool();
  const signs=[l1,l1,l2].map((level,i)=>({level,front:{...front,tenant:String(i),localX:i*5}}));
  addIndoorSignBatches(signs,doc,{pool});
  assert.deepEqual(drawn,['0','1','2']);
  assert.equal(l1.children.length,1);
  assert.equal(l1.children[0].geometry.index.count,12);
  const repeat=new THREE.Group();
  addIndoorSignBatches(signs.slice(0,2).map(item=>({...item,level:repeat})),doc,{pool});
  assert.deepEqual(drawn,['0','1','2']);
  const [a,b,c]=[l1,l2,repeat].map(level=>level.children[0]);
  assert.equal(a.material,c.material);
  assert.notEqual(a.material.map,b.material.map);
  const resources=[a.geometry,b.geometry,c.geometry,a.material,b.material,a.material.map,b.material.map];
  const counts=resources.map(()=>0);
  resources.forEach((item,i)=>item.addEventListener('dispose',()=>counts[i]++));
  disposeTree(root);
  disposeTree(repeat);
  assert.deepEqual(counts,[1,1,1,0,0,0,0]);
  pool.dispose();
  pool.dispose();
  assert.deepEqual(counts,[1,1,1,1,1,1,1]);
  assert.deepEqual([chunkCacheLimit(undefined,false),chunkCacheLimit(undefined,true),chunkCacheLimit(21,true)],[16,12,21]);
  const expectedBytes=l1.children.concat(l2.children).reduce((bytes,{geometry})=>
    bytes+geometry.index.array.byteLength+Object.values(geometry.attributes).reduce((n,a)=>n+a.array.byteLength,0),0);
  assert.equal(chunkGeometryBytes(root,[{mesh:l1.children[0]}]),expectedBytes);
});

test('shadow refresh waits for significant movement or sun rotation and honors dirty and force',()=>{
  const due=createShadowRefreshPolicy(),eye=new THREE.Vector3(),sun={
    position:new THREE.Vector3(30,40,0),target:{position:new THREE.Vector3()},
  };
  const tick=(now,options={})=>due({now,interval:80,sun,eye,...options});
  assert.equal(tick(0),true);
  eye.x=.2;
  assert.equal(tick(100),false);
  eye.x=1;
  assert.equal(tick(79),false);
  assert.equal(tick(80),true);
  assert.equal(tick(81,{dirty:true}),true);
  assert.equal(tick(82,{force:true}),true);
  sun.position.z=1;
  assert.equal(tick(162),true);
  assert.equal(tick(163,{interval:0}),true);
  assert.equal(tick(242,{castersChanged:true}),false);
  assert.equal(tick(243,{castersChanged:true}),true);
});

test('NPC shadow refresh tracks rotation and part pose at a fixed position', t => {
  const source = readFileSync(new URL('../src/world.mjs',import.meta.url),'utf8');
  const controller = new Function('worldRoot','npcs','peopleBatch','shouldRefreshShadow','performance',`
    let peopleDirty=true, shadowDirty=true, npcShadowDirty=false;
    const shadowMode='full', shadowPageVersion=0, moveVelocity={x:0,z:0};
    const syncShadowPolicy=()=>{};
    const cascades={syncFar:()=>false};
    const clockSample=null, facadeGlowCurrent=0, qualityMode='medium';
    const QUALITY_PRESETS={medium:{shadowIntervalMs:80}};
    const renderer={shadowMap:{enabled:true}};
    const sun={position:worldRoot.position.clone().set(0,20,5),target:{position:worldRoot.position},shadow:{camera:{right:80}}};
    const camera={position:worldRoot.position};
    ${extractWorldFunction(source, 'syncNpcBatch')}
    ${extractWorldFunction(source, 'syncShadowUpdate')}
    return {
      update(){peopleDirty=true;npcs[0]._matrixDirty=true;},
      syncNpcBatch,
      render(frustum){
        renderer.shadowMap.needsUpdate=false;
        syncNpcBatch(frustum);
        syncShadowUpdate();
        return renderer.shadowMap.needsUpdate;
      },
    };
  `);
  const root = new THREE.Group(), worldRoot = new THREE.Group();
  const part = new THREE.Mesh(new THREE.BoxGeometry(1,2,1),new THREE.MeshBasicMaterial());
  part.material.userData.pixelSurface='flat';
  part.position.x=.5;
  root.add(part);worldRoot.add(root);
  const batch = createPeopleBatch({surfaces:{texture:()=>null},idOf:()=>1});
  worldRoot.add(batch.root);
  t.after(()=>{batch.dispose();disposeTree(root);});
  const frustum={intersectsBox:()=>true};
  let now=0;
  const world=controller(worldRoot,[{root,parts:[part]}],batch,createShadowRefreshPolicy(),{now:()=>now});
  assert.equal(world.render(frustum),true);
  assert.equal(world.render(frustum),false);
  root.rotation.y=Math.PI/2;
  world.update();
  now=79;
  assert.equal(world.render(frustum),false);
  now=80;
  assert.equal(world.render(frustum),true);
  part.rotation.z=.3;
  world.update();
  world.syncNpcBatch(); // A diagnostic read may flush matrices ahead of rendering.
  now=160;
  assert.equal(world.render(frustum),true);
  now=240;
  assert.equal(world.render(frustum),false);
});

test('compacted detached query shapes preserve indexed draw ranges and material groups',()=>{
  const root=new THREE.Group(),geometry=new THREE.PlaneGeometry(2,2);
  const material=[new THREE.MeshBasicMaterial(),new THREE.MeshBasicMaterial({transparent:true})];
  geometry.addGroup(0,3,0);geometry.addGroup(3,3,1);geometry.setDrawRange(0,3);
  const mesh=new THREE.Mesh(geometry,material);
  mesh.position.x=10;root.add(mesh);
  const records=snapshotCameraOccluders(root);
  const ray=new THREE.Raycaster(new THREE.Vector3(9.5,.5,2),new THREE.Vector3(0,0,-1));
  const [before]=ray.intersectObject(mesh);
  assert.ok(before);
  mesh.removeFromParent();
  compactDetachedCameraOccluders(records);
  const [shape]=nearCameraOccluders(records,root.matrixWorld,{x:10,y:0,z:0},2);
  const [after]=ray.intersectObject(shape);
  assert.notEqual(shape,mesh);
  assert.equal(shape.material,material);
  assert.equal(shape.geometry.index,geometry.index);
  assert.deepEqual(shape.geometry.groups,geometry.groups);
  assert.deepEqual(shape.geometry.drawRange,geometry.drawRange);
  assert.deepEqual(after.point,before.point);
  assert.deepEqual(after.uv,before.uv);
  disposeTree(mesh);
});

test('packed spatial queries preserve cell order, deduplication and scoped bounds',()=>{
  const items=[
    {minX:3,maxX:8,minZ:3,maxZ:8},
    {minX:-3,maxX:5,minZ:-3,maxZ:5},
    {minX:4,maxX:12,minZ:-5,maxZ:4},
  ];
  const regular=createPlanarIndex(items,x=>x,{cellSize:4,packed:false});
  const packed=createPlanarIndex(items,x=>x,{cellSize:4,packed:true});
  for(const args of [[4,4],[-3,-3,7,7],[4,-5,6,1],[-8,-8,-4,-4]]){
    assert.deepEqual(packed.query(...args),regular.query(...args));
    assert.deepEqual(packed.within(-8,-8,8,8).query(...args),regular.within(-8,-8,8,8).query(...args));
  }
});

test('full cache preserves the working nine and destination pins, and repairs absent neighbors',()=>{
  const source=readFileSync(new URL('../src/world.mjs',import.meta.url),'utf8');
  const start=source.indexOf('  function evictChunks(');
  const end=source.indexOf('  function playerChunkTouches(',start);
  assert.ok(start!==-1&&end!==-1,'missing evictChunks..playerChunkTouches slice');
  const body=source.slice(start,end);
  const getWelcomeChunkPlanSrc=extractWorldFunction(source,'getWelcomeChunkPlan');
  const isMobileWelcomeSkylineRetainedSrc=extractWorldConst(source,'isMobileWelcomeSkylineRetained');
  const keys=Array.from({length:9},(_,i)=>String(i%3-1)+'_'+String(Math.floor(i/3)-1));
  const create=new Function(
    'entries','neighborhood','pending','requests','memoryGovernor',
    'mobile','welcomePreview','welcomeDirector','welcomeDirectorConfig','chunkSources','failed',
    `
    const maxCache=10,trimFoggedHistory=false,welcomeCoverRevealed=false,player={x:0,z:0},keyAt=()=>'0_0',toIndex=()=>[0,0];
    const pinned=k=>k==='destination',bikeAhead=new Set(),riding=()=>false;
    const inflight={cancelStale(){},has:k=>pending.has(k)},releaseChunk=e=>entries.delete(e.key);
    const supportChunkKeys=()=>neighborhood,ownedTextureBytes=new Map(),fixedTextureBytes=0,frameScheduler=null;
    const resourcePool={getStats:()=>({coldBytes:0,pendingBytes:0}),drainEvictions(){}};
    const loadChunkKey=k=>requests.push(k);
    const canUseWelcomeDirector=()=>Boolean(chunkSources?.[welcomeDirectorConfig.requiredChunk]);
    let lastNeighborhood='0_0_0_0',forwardX=0,forwardZ=0;
    ${getWelcomeChunkPlanSrc}
    ${isMobileWelcomeSkylineRetainedSrc}
    ${body}
    return {evictChunks,requestNeighborhood,isMobileWelcomeSkylineRetained};
  `);
  const makeWorld=({entries,neighborhood,pending,requests,memoryGovernor,mobile=false,welcomePreview=false,chunkSources={}})=>{
    const welcomeDirectorConfig={
      requiredChunk:WELCOME_DIRECTOR_DEFAULTS.requiredChunk,
      mobileSkylineChunk:WELCOME_DIRECTOR_DEFAULTS.mobileSkylineChunk,
      extraChunks:[...WELCOME_DIRECTOR_DEFAULTS.extraChunks],
    };
    const welcomeDirector=createWelcomeDirector({
      initialMode:welcomePreview?'welcome':'playing',
      isMobile:mobile,
      requiredChunk:welcomeDirectorConfig.requiredChunk,
      mobileSkylineChunk:welcomeDirectorConfig.mobileSkylineChunk,
      extraChunks:welcomeDirectorConfig.extraChunks,
      availableChunks:chunkSources,
    });
    return create(
      entries,neighborhood,pending,requests,memoryGovernor,
      mobile,welcomePreview,welcomeDirector,welcomeDirectorConfig,chunkSources,new Set(),
    );
  };
  const mobileGovernor={
    getSnapshot:()=>({stopPrefetch:false}),
    planEviction({pinnedKeys}){
      assert.deepEqual(pinnedKeys,new Set([...keys,'destination']));
      return {stopPrefetch:false,releaseKeys:[],evictKeys:['history']};
    },
  };
  for(const memoryGovernor of [null,mobileGovernor]){
    const entries=new Map([...keys,'destination','history'].map((key,i)=>[key,{
      key,lastUsed:i,group:{visible:keys.includes(key)},worldBounds:{distanceToPoint:()=>0},
    }]));
    const pending=new Set(),requests=[];
    const world=makeWorld({entries,neighborhood:new Set(keys),pending,requests,memoryGovernor});
    world.evictChunks('destination',true,1);
    assert.deepEqual([...entries.keys()],[...keys,'destination']);
    entries.delete(keys[0]);entries.delete(keys[1]);pending.add(keys[1]);
    world.requestNeighborhood();
    assert.deepEqual(requests,[keys[0]]);
  }

  // Mobile welcome skyline retention vs eviction branches (using real createWelcomeDirector)
  const reqChunk=WELCOME_DIRECTOR_DEFAULTS.requiredChunk;
  const skylineChunk=WELCOME_DIRECTOR_DEFAULTS.mobileSkylineChunk;
  const welcomeSources=Object.fromEntries([...keys,reqChunk,skylineChunk].map(k=>[k,true]));
  const makeSkylineEntries=()=>new Map([
    [skylineChunk,{key:skylineChunk,lastUsed:0,group:{visible:false},worldBounds:{distanceToPoint:()=>0}}],
    ['history',{key:'history',lastUsed:1,group:{visible:false},worldBounds:{distanceToPoint:()=>0}}],
    [reqChunk,{key:reqChunk,lastUsed:2,group:{visible:true},worldBounds:{distanceToPoint:()=>0}}],
    ...keys.map((key,i)=>[key,{key,lastUsed:i+3,group:{visible:true},worldBounds:{distanceToPoint:()=>0}}]),
  ]);

  // Retained branch: mobile + welcomePreview + requiredReady + !lowMemory
  const retainedEntries=makeSkylineEntries();
  const retainedWorld=makeWorld({
    entries:retainedEntries,neighborhood:new Set(keys),pending:new Set(),requests:[],
    memoryGovernor:null,mobile:true,welcomePreview:true,chunkSources:welcomeSources,
  });
  assert.equal(retainedWorld.isMobileWelcomeSkylineRetained(skylineChunk),true);
  assert.equal(retainedWorld.isMobileWelcomeSkylineRetained('history'),false);
  retainedWorld.evictChunks(reqChunk,true,1);
  assert.equal(retainedEntries.has(skylineChunk),true);
  assert.equal(retainedEntries.has('history'),false);

  // Eviction branch 1 (reverse condition): lowMemory (stopPrefetch: true) drops skyline retention
  const lowMemEntries=makeSkylineEntries();
  const lowMemGovernor={
    getSnapshot:()=>({stopPrefetch:true}),
    planEviction:()=>({stopPrefetch:true,releaseKeys:[],evictKeys:[]}),
  };
  const lowMemWorld=makeWorld({
    entries:lowMemEntries,neighborhood:new Set(keys),pending:new Set(),requests:[],
    memoryGovernor:lowMemGovernor,mobile:true,welcomePreview:true,chunkSources:welcomeSources,
  });
  assert.equal(lowMemWorld.isMobileWelcomeSkylineRetained(skylineChunk),false);
  lowMemWorld.evictChunks(reqChunk,true,1);
  assert.equal(lowMemEntries.has(skylineChunk),false);
  assert.equal(lowMemEntries.has('history'),false);

  // Eviction branch 2 (reverse condition): exiting welcomePreview drops skyline retention
  const playingEntries=makeSkylineEntries();
  const playingWorld=makeWorld({
    entries:playingEntries,neighborhood:new Set(keys),pending:new Set(),requests:[],
    memoryGovernor:null,mobile:true,welcomePreview:false,chunkSources:welcomeSources,
  });
  assert.equal(playingWorld.isMobileWelcomeSkylineRetained(skylineChunk),false);
  playingWorld.evictChunks(reqChunk,true,1);
  assert.equal(playingEntries.has(skylineChunk),false);
  assert.equal(playingEntries.has('history'),false);
});
