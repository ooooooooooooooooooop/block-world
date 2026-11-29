import test from 'node:test';
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {BoxGeometry,Mesh,MeshBasicMaterial} from 'three';
import {createWorld,segmentHitsFurniture} from '../src/world.mjs';
import {BIKE_BODY,bikeBodyPoints} from '../src/bike-motion.mjs';
import {findRoute} from '../src/routes.mjs';
import {CITY_ITINERARIES} from '../src/itineraries.mjs';
import {createJourney} from '../src/journey.mjs';
import {storeAlbumPhoto} from '../src/photo-album.mjs';
import {PHOTO_LOOKOUTS,completedLookout} from '../src/city-experience.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';

import {file,fixture,rendererFactory} from './helpers/city-route-world.mjs';

test('corridor candidates preserve real Dufu and Wuyi slices and continuous NPC steps',async t=>{
  const {options,manifest}=fixture(t);
  const {destination}=CITY_ITINERARIES.flatMap(route=>route.stops)
    .find(stop=>stop.observationId==='dufu-pavilion:observation');
  const metric=(records,key)=>records.reduce((sum,record)=>sum+record[key],0);
  for(const [site,start] of [['Dufu',destination.world],['Wuyi',manifest.start]]){
    async function sample(reuseCorridorCandidates){
      const world=await createWorld({...options,manifest:{...manifest,start},reuseCorridorCandidates,budgetNpcCorridorWidths:false});
      try {
        for(let i=0;i<160&&world.getState().loading;i++){
          await new Promise(resolve=>setImmediate(resolve));
          world.pumpStreaming();
        }
        assert.equal(world.getState().loading,false);
        const corridorRecords=()=>world.getWalkCorridorEvidence().records;
        const trajectory=[],distances=Array.from({length:64},(_,i)=>i*.413+.137);
        const startMs=metric(corridorRecords(),'buildMs');
        let updatePeak=0,corridorPeak=0,previousMs=startMs;
        for(let frame=0;frame<120;frame++){
          const began=performance.now();
          world.update(1/60,{},false,frame);
          updatePeak=Math.max(updatePeak,performance.now()-began);
          const ms=metric(corridorRecords(),'buildMs');
          corridorPeak=Math.max(corridorPeak,ms-previousMs);
          previousMs=ms;
          trajectory.push(world.getNpcStates());
        }
        const pathIds=[...new Set(corridorRecords().map(r=>r.id).filter(id=>site==='Dufu'?id.startsWith('dufu-pavilion:'):id.startsWith('wuyi-')))].slice(0,8);
        assert.ok(pathIds.length,site+' authored routes');
        const batchStart=performance.now();
        for(const pathId of pathIds)world.getWalkCorridorEvidence({pathId,distances});
        const records=corridorRecords();
        const batchMs=performance.now()-batchStart,measureMs=metric(records,'buildMs')-previousMs;
        assert.ok(records.some(r=>r.rows.some(row=>row.intervals.length>0)));
        assert.ok(records.some(r=>r.refinements.length>0));
        assert.ok(trajectory.some(frame=>frame.some(n=>n.locomotion==='walk'&&n.initialized)));
        return {trajectory,rows:records.map(({buildMs,...record})=>record),batchMs,measureMs,updatePeak,corridorPeak};
      } finally {world.dispose();}
    }
    const before=await sample(false),after=await sample(true);
    assert.equal(after.rows.length,before.rows.length);
    for(const [i,row] of after.rows.entries())assert.ok(isDeepStrictEqual(row,before.rows[i]),site+' corridor slices and sample counts '+row.id);
    for(const [i,frame] of after.trajectory.entries())assert.ok(isDeepStrictEqual(frame,before.trajectory[i]),site+' NPC positions, support heights and occupancy at frame '+i);
    const pair=key=>[before[key],after[key]].map(ms=>Number(ms.toFixed(2)));
    t.diagnostic(JSON.stringify({site,batchMs:pair('batchMs'),measureMs:pair('measureMs'),
      updatePeakMs:pair('updatePeak'),corridorPeakMs:pair('corridorPeak'),speedup:before.measureMs/after.measureMs}));
  }
});

test('Dufu crowd keeps legal footing and separation through 120 live simulation frames',async t=>{
  const {options}=fixture(t);
  const {destination}=CITY_ITINERARIES.flatMap(route=>route.stops)
    .find(stop=>stop.observationId==='dufu-pavilion:observation');
  const pose={...destination.world,yaw:-1.5631514403903015,pitch:.12};
  const run=async budgetNpcCorridorWidths=>{
    const world=await createWorld({...options,budgetNpcCorridorWidths});
    try{
      const settle=async()=>{
        for(let i=0;i<160&&world.getState().loading;i++){
          await new Promise(resolve=>setImmediate(resolve));world.pumpStreaming();
        }
        assert.equal(world.getState().loading,false);
      };
      const step=frame=>{
        world.update(.0177,{},false,frame);
        world.render();
      };
      world.setCameraMode('first');
      await settle();
      for(let frame=0;frame<150;frame++)step(frame);
      assert.equal(await world.restore(pose),true);
      await settle();
      for(let frame=150;frame<180;frame++)step(frame);
      const snapshots=[],times=[];
      for(let frame=180;frame<300;frame++){
        const began=performance.now();
        step(frame);
        times.push(performance.now()-began);
        snapshots.push(world.getNpcStates());
      }
      const movers=new Set();
      for(const [frame,actors] of snapshots.entries()){
        assert.ok(actors.length>=30);
        for(const [i,npc] of actors.entries()){
          const label=`${frame+1}: ${npc.id}`;
          assert.ok(npc.initialized&&npc.groundError<.05,label);
          assert.ok(!npc.intersectsBuilding&&!npc.intersectsFurniture&&!npc.intersectsWater,label);
          const previous=snapshots[frame-1]?.find(old=>old.id===npc.id);
          if(previous&&Math.hypot(npc.x-previous.x,npc.z-previous.z)>.002){
            assert.ok(Math.abs(npc.y-previous.y)<=.72,label);
            if(/dufu-pavilion:(north-gallery-entry|south-pavilion-entry)$/.test(npc.pathId)){
              const support=world.getStandingSupport(npc,{connectionId:npc.pathId,owner:'-4_1'});
              assert.ok(support&&Math.abs(support.y-npc.y)<.05,label+' public floor');
            }
            movers.add(npc.id);
          }
          for(let j=0;j<i;j++){
            const other=actors[j];
            if(Math.abs(npc.y-other.y)>=ACTOR_BODY.height)continue;
            assert.ok(Math.hypot(npc.x-other.x,npc.z-other.z)>=2*ACTOR_BODY.radius+ACTOR_BODY.gap-1e-6,label+' / '+other.id);
          }
        }
      }
      assert.ok([...movers].some(id=>id.includes('dufu-pavilion:north-gallery-entry')));
      assert.ok([...movers].some(id=>id.includes('dufu-pavilion:south-pavilion-entry')));
      return {peak:Math.max(...times),movers:movers.size};
    }finally{world.dispose();}
  };
  const before=await run(false),after=await run(true);
  assert.ok(after.movers>=before.movers,JSON.stringify({before,after}));
  t.diagnostic(JSON.stringify({baselinePeakMs:before.peak,budgetedPeakMs:after.peak}));
});

test('Orange Isle south tip loads all nine chunks and restores public walking support after eviction',async t=>{
  const {options,manifest}=fixture(t);
  // Interior points on the mapped pedestrian area in chunk -4_3.
  const start={x:-3910,z:3546},end={x:-3910,z:3547};
  const south=Array.from({length:9},(_,i)=>`${-5+i%3}_${2+Math.floor(i/3)}`).sort();
  const errors=t.mock.method(console,'error',()=>{});
  const world=await createWorld({...options,manifest:{...manifest,start,cacheLimit:9}});
  t.after(world.dispose);
  const settle=async()=>{
    for(let i=0;i<100&&world.getState().loading;i++){
      await new Promise(resolve=>setImmediate(resolve));
      world.pumpStreaming();
    }
    assert.equal(world.getState().loading,false);
    assert.equal(errors.mock.callCount(),0,errors.mock.calls.map(c=>c.arguments.join(' ')).join('\n'));
  };
  const ownership=()=>world.getVisibleSurfaceEvidence().map(e=>e.owner).sort();
  const checkPublicArea=()=>{
    assert.deepEqual(ownership(),south);
    assert.ok(world.getSurfaceEvidence().some(e=>e.sourceKey==='way/1554824397'&&e.role==='public-pedestrian-area'));
    const area=world.getLocalMap().areas.find(a=>a.sourceKey==='way/1554824397');
    assert.ok(area);
    const y=world.getWalkingSurfaceAt(start);
    assert.ok(Number.isFinite(y));
    assert.ok(world.getStandingSupport({...start,y}));
    assert.equal(world.traceWalk({...start,y},{...end,y},{body:true}).allowed,true);
  };

  await settle();
  checkPublicArea();
  assert.equal(await world.restore(manifest.start),true);
  await settle();
  assert.ok(!ownership().includes('-4_3'));
  assert.equal(await world.restore(start),true);
  await settle();
  checkPublicArea();
});

test('real city photo subjects require an unobstructed frame and a saved photo for each stamp',async t=>{
  const {options}=fixture(t);
  let scene,camera;
  options.canvas.ownerDocument.createElement=()=>({
    getContext:()=>({drawImage(){}}),
    toBlob:callback=>callback(new Blob(['test encoding'],{type:'image/png'})),
  });
  const world=await createWorld({...options,rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;}})});
  t.after(world.dispose);
  const journey=createJourney();
  const album=new Map();
  const stamps=new Map();
  const db={transaction(name,mode){
    assert.deepEqual([name,mode],[['photos','photoStamps'],'readwrite']);
    const request=result=>{
      const pending={result};
      queueMicrotask(()=>pending.onsuccess());
      return pending;
    };
    const tx={objectStore:name=>{
      const records=name==='photos'?album:stamps;
      return {
        get:id=>request(records.get(id)),
        count:()=>request(records.size),
        add:record=>records.set(record.id,record),
      };
    }};
    setImmediate(()=>tx.oncomplete());
    return tx;
  }};
  const cameraProbes={
    'photo:heiwado':{radii:[75],lift:16,position:PHOTO_LOOKOUTS[0].observationWorld},
    'photo:ifs-pair':{radii:[220,330,470],lift:150},
    'photo:taiping-north-gate':{radii:[18,26],lift:3},
    'photo:xie-zilong-museum':{radii:[55,75,95],lift:6},
    'photo:li-zijian-museum':{radii:[55,75,95],lift:7},
  };
  for(const goal of PHOTO_LOOKOUTS){
    const {radii,lift,position}=cameraProbes[goal.id];
    const look=point=>({
      yaw:Math.atan2(goal.world.x-point.x,point.z-goal.world.z),
      pitch:Math.atan2(lift,Math.hypot(goal.world.x-point.x,point.z-goal.world.z))
    });
    const identify=subjects=>goal.objectIds.every(id=>subjects.some(s=>s.objectId===id));
    const points=position?[position]:radii.flatMap(r=>Array.from({length:8},(_,i)=>({
      x:goal.world.x+Math.sin(i*Math.PI/4)*r,z:goal.world.z-Math.cos(i*Math.PI/4)*r
    })));
    let frame;
    for(const point of points){
      if(!await world.restore({...point,...look(point)}))continue;
      const subjects=world.getPhotoSubjects();
      if(identify(subjects)){frame=point;break;}
    }
    assert.ok(frame,goal.title);
    const bindings=world.getPlaceBindings();
    for(const id of goal.objectIds)assert.ok(bindings.find(b=>b.objectId===id)?.renderedRoots, id);
    if(goal.id==='photo:taiping-north-gate'){
      assert.deepEqual(bindings.filter(b=>b.sourceKeys.includes('way/1382705166')).map(b=>b.objectId),goal.objectIds);
    }
    assert.equal(completedLookout(goal,journey.snapshot()),false,goal.title);
    world.render();
    const wall=new Mesh(new BoxGeometry(14,14,.3),new MeshBasicMaterial());
    const root=scene.children.find(o=>o.isGroup);
    assert.ok(root);
    root.updateMatrixWorld(true);
    wall.position.copy(root.worldToLocal(camera.position.clone().add(camera.getWorldDirection(wall.position.clone()).multiplyScalar(2))));
    wall.quaternion.copy(camera.quaternion);
    root.add(wall);
    const occluded=world.getPhotoSubjects();
    wall.removeFromParent();wall.geometry.dispose();wall.material.dispose();
    assert.equal(identify(occluded),false,goal.title);
    journey.savedPhoto({id:goal.id+':wall',visibleSubjects:occluded});
    assert.equal(completedLookout(goal,journey.snapshot()),false,goal.title);
    const aim=look(frame);
    assert.equal(await world.restore({...frame,...aim,yaw:aim.yaw+Math.PI}),true);
    const behind=world.getPhotoSubjects();
    assert.equal(identify(behind),false,goal.title);
    journey.savedPhoto({id:goal.id+':back',visibleSubjects:behind});
    assert.equal(completedLookout(goal,journey.snapshot()),false,goal.title);
    assert.equal(await world.restore({...frame,...aim}),true);
    const blob=await world.capture({width:320,height:180});
    const saved={id:goal.id,blob,...world.getLastCapture(blob)};
    assert.equal(identify(saved.visibleSubjects),true,goal.title);
    const result=await storeAlbumPhoto(db,saved);
    assert.equal(result.inserted,true);
    assert.equal(result.photo,saved);
    assert.ok(stamps.has(goal.id));
    journey.recordPhotoStamps(result.stamps);
    assert.equal(journey.savedPhoto(saved),true);
    assert.equal(completedLookout(goal,journey.snapshot()),true,goal.title);
    assert.deepEqual(await storeAlbumPhoto(db,saved),{inserted:false,photo:saved,stamps:[]});
    assert.equal(journey.savedPhoto(saved),false);
  }
  assert.equal(album.size,5);
  assert.deepEqual([...journey.snapshot().photoStamps].sort(),PHOTO_LOOKOUTS.map(goal=>goal.id).sort());
  assert.equal(PHOTO_LOOKOUTS.filter(goal=>completedLookout(goal,journey.snapshot())).length,5);
});

test('real Changsha chunks support navigation and single passport receipts on all city itineraries',async t=>{
  const {options,manifest,graph,pois,records,addWall}=fixture(t);
  const world=await createWorld(options);
  t.after(world.dispose);
  for(const stop of [...CITY_ITINERARIES[0].stops.slice(0,2),CITY_ITINERARIES[0].stops[4],CITY_ITINERARIES[1].stops[0]]){
    assert.equal(await world.restore(stop.destination.world),true,stop.name);
  }
  const streetEvidence=world.getHistoricStreetsEvidence();
  const gates=streetEvidence.flatMap(e=>e.gates);
  assert.equal(gates.length,4,JSON.stringify(streetEvidence));
  assert.equal(streetEvidence.reduce((n,e)=>n+e.drawCalls,0),3);
  for(const gate of gates){
    const {x,z,ux,uz,half}=gate.span;
    const ground=Array.from({length:9},(_,i)=>world.getWalkingSurfaceAt({
      x:x+(i/4-1)*half*ux,z:z+(i/4-1)*half*uz,y:gate.floor,
    })).filter(Number.isFinite);
    assert.ok(ground.length>0&&gate.lowest-Math.max(...ground)>=3.2,JSON.stringify({gate,ground}));
  }
  t.diagnostic(JSON.stringify({drawCalls:3,pointLights:0,clearanceMeters:Object.fromEntries(
    gates.map(g=>[g.name,Number(g.clearance.toFixed(3))]))}));
  for(const memorial of streetEvidence.flatMap(e=>e.memorials)){
    assert.ok(memorial.estimated&&memorial.curated);
    assert.equal(await world.restore(memorial.approach),true);
    assert.equal(world.getPlaceInteractionCandidate()?.place.id,memorial.id);
  }
  assert.equal(streetEvidence.flatMap(e=>e.memorials).length,2);
  const journey=createJourney({pois}),trip=journey.exploration;
  const lastStop=CITY_ITINERARIES.find(theme=>theme.id==='xiangjiang-night').stops.at(-1);
  assert.equal(world.getPlaceDestination(lastStop.destination).public,null);
  assert.equal(world.getScenicArrival(lastStop.destination),null);
  const mainNode=graph.nodes.get(manifest.start.source.roadNodeId);
  const exercised=new Set();
  const routeSources={
    'yanghu-houhu-ride':[
      ['cs-a-2025-0068','osm:relation/15867482',10185630760],
      ['cs-prd-70f6972909','osm:way/1272447370',14061980321],
      ['cs-prd-c348ba0aff','osm:way/1272447369',14062794884],
      ['osm-way-983563026','osm:way/983563026',10026147393],
    ],
    'xiangjiang-culture':[
      ['cs-a-2025-0023','osm:way/269856520',11593563897],
      ['cs-prd-04272c9c79','osm:relation/16734077',12779252842],
      ['cs-prd-4612f9c845','osm:way/272516791',14170551066],
    ],
  };
  const wallCases=[];
  for (const theme of CITY_ITINERARIES){
    const sources=routeSources[theme.id];
    const probes=sources?new Set():exercised;
    assert.equal(trip.start(theme.id),true);
    let previous=mainNode;
    for(const [index,expected] of theme.stops.entries()){
      const stop=trip.go();
      assert.equal(stop,expected);
      assert.ok(records.some(p=>p.id===stop.poiId),stop.name);
      const node=graph.nodes.get(stop.nodeId);
      assert.deepEqual(stop.destination.world,{x:node.x,y:node.y,z:node.z});
      assert.equal(findRoute(graph,previous,node,{targetRadius:.01,maxStartDistance:.01}).reachable,true,stop.name);
      const route=await world.planPlaceRoute(graph,{...stop.destination,itineraryStopKey:stop.key});
      assert.equal(route.reachable,true,JSON.stringify({stop:stop.name,reason:route.reason,
        rejected:route.physicalValidation?.rejected.slice(-3)}));
      const anchor=route.destination;
      assert.equal(anchor.public,true);
      if(sources){
        const [poiId,objectId,nodeId]=sources[index];
        assert.equal(stop.key,`${theme.id}:${poiId}:arrival`);
        assert.equal(stop.nodeId,nodeId);
        const binding=world.getPlaceBindings().find(place=>place.objectId===objectId);
        assert.ok(binding?.poiIds.includes(poiId)&&binding.anchors.some(a=>a.id===stop.key),stop.name);
      }
      assert.equal(anchor.source.graphNode,stop.nodeId);
      assert.ok(world.getStandingSupport(anchor.approach),stop.name);
      assert.ok(world.getStandingSupport(anchor.world),stop.name);
      assert.ok(world.traceWalk(anchor.approach,anchor.world,{body:true}).allowed,stop.name);
      const heading=Math.atan2(anchor.world.x-anchor.approach.x,-(anchor.world.z-anchor.approach.z));
      const bikeStart=bikeBodyPoints(anchor.approach,heading),bikeEnd=bikeBodyPoints(anchor.world,heading);
      const furniture=world.getHistoricStreetsEvidence().flatMap(e=>e.colliders);
      assert.ok(bikeStart.every((p,i)=>!segmentHitsFurniture({furniture},p,bikeEnd[i],null,BIKE_BODY)),stop.name);
      if(stop.observationId)assert.equal(anchor.source.observationId,stop.observationId);
      const metres=Math.hypot(anchor.approach.x-anchor.world.x,anchor.approach.z-anchor.world.z);
      if(stop.observationId==='dufu-pavilion:observation')assert.equal(metres.toFixed(2),'6.76');
      for(const axis of ['x','y','z'])assert.ok(Math.abs(route.points.at(-1)[axis]-anchor.world[axis])<1e-6);
      for(let angle=0;angle<360&&(!probes.has('level')||!probes.has('within-radius'));angle+=15){
        const theta=angle*Math.PI/180,point={x:anchor.world.x+3.9*Math.cos(theta),z:anchor.world.z+3.9*Math.sin(theta),y:anchor.world.y};
        point.y=world.getWalkingSurfaceAt(point);
        if(!world.getStandingSupport(point))continue;
        const trace=world.traceWalk(point,anchor.world,{body:true});
        const kind=Math.abs(point.y-anchor.world.y)>.35?'level':trace.allowed?'within-radius':null;
        if(!kind||probes.has(kind))continue;
        assert.equal(await world.restore(point),true);
        assert.equal(world.getScenicArrival(stop.destination)?.anchorId,kind==='within-radius'?stop.key:undefined,kind);
        if(kind==='within-radius')wallCases.push({stop,point,anchor});
        probes.add(kind);
      }
      assert.equal(await world.restore(anchor.world),true);
      if(!exercised.has('bicycle')&&world.requestBikeToggle().accepted){
        assert.equal(world.getState().mobility.mode,'ride');
        assert.equal(world.getScenicArrival(stop.destination)?.anchorId,stop.key);
        exercised.add('bicycle');
      }
      if(theme.id==='yanghu-houhu-ride'&&stop===theme.stops[0]){
        assert.equal(world.requestBikeToggle().accepted,true,stop.name);
        assert.equal(world.getState().mobility.mode,'ride');
      }
      const arrival=world.getScenicArrival(stop.destination);
      assert.deepEqual(arrival,{anchorId:stop.key,role:stop.role,sourceVersion:stop.sourceVersion});
      assert.equal(trip.arrive(arrival),true);
      assert.equal(trip.arrive(world.getScenicArrival(stop.destination)),false);
      trip.next();
      previous=node;
    }
    assert.equal(Object.keys(trip.snapshot().completed[theme.id].receipts).length,theme.stops.length);
    if(probes!==exercised)assert.deepEqual([...probes].sort(),['level','within-radius'],theme.id);
    trip.end();
  }
  assert.deepEqual([...exercised].sort(),['bicycle','level','within-radius']);
  assert.ok(journey.milestones({rows:[]}).find(s=>s.id==='themed-itinerary').done);

  // These public anchors have clear surroundings. Insert a wall into a copy
  // of the real chunk to keep distance and floor fixed while blocking contact.
  for(const {stop,point,anchor} of wallCases){
    const x=(anchor.world.x+point.x)/2,z=(anchor.world.z+point.z)/2;
    const dx=(point.x-anchor.world.x)/3.9,dz=(point.z-anchor.world.z)/3.9;
    const polygon=[[-.2,-.8],[.2,-.8],[.2,.8],[-.2,.8]].map(([along,across])=>
      [x+along*dx-across*dz,z+along*dz+across*dx]);
    addWall({url:file(manifest.chunks[anchor.owner]),
      building:{id:'city-arrival-wall-test',height:4,polygon}});
    const blocked=await createWorld({...options,manifest:{...manifest,start:anchor.world}});
    t.after(blocked.dispose);
    const target=blocked.getPlaceDestination(stop.destination);
    assert.equal(target.public,true);
    assert.equal(await blocked.restore(point),true);
    assert.equal(blocked.traceWalk(point,target.world,{body:true}).reason,'building-collision');
    assert.equal(blocked.getScenicArrival(stop.destination),null);
  }
  world.dispose();
  assert.deepEqual(world.getHistoricStreetsEvidence(),[]);
});

test('track 2 landmarks preserve outdoor travel, guides and batched chunk ownership',async t=>{
  const {options,manifest,graph}=fixture(t);
  let renderedScene;
  const world=await createWorld({...options,manifest:{...manifest,cacheLimit:9},rendererFactory:()=>({...rendererFactory(),render(scene){renderedScene=scene;}})});
  t.after(world.dispose);
  const tianxinRoad=graph.nodes.get('13921195116')??graph.nodes.get(13921195116);
  assert.ok(tianxinRoad);
  assert.equal(await world.restore(tianxinRoad),true);
  const facts=world.getSurfaceEvidence();
  const terrace=facts.find(f=>f.role==='tianxin-terrace');
  assert.ok(terrace.width===3.6&&terrace.riser<=.16&&terrace.tread>=.32,JSON.stringify(terrace));
  assert.ok(facts.some(f=>f.role==='tianxin-south-battlements'&&f.estimated&&f.curated));
  const checkWalk=(a,b)=>{
    const trace=world.traceWalk(a,b,{body:true});
    assert.ok(trace.allowed,JSON.stringify({a,b,trace}));
  };
  const route=[...terrace.steps,...terrace.circuit.slice(1)];
  for(let i=1;i<route.length;i++){
    checkWalk(route[i-1],route[i]);
    checkWalk(route[i],route[i-1]);
  }
  const guard=world.traceWalk(...terrace.guardProbe,{body:true});
  assert.equal(guard.allowed,false);
  assert.equal(guard.reason,'street-furniture');
  assert.equal(await world.restore(terrace.anchor),true);
  assert.equal(world.getPlaceInteractionCandidate()?.place.id,'cs-a-2025-0022');
  const connections=world.getWalkConnectionEvidence().records;
  for(const id of ['tianxin-terrace-stairs','tianxin-terrace-loop']){
    const link=connections.find(r=>r.id===id);
    assert.ok(link&&!link.oneWay,id);
  }
  world.render();
  const tianxinRoot=renderedScene.getObjectByName('tianxin-terrace');
  const batchCount=root=>{
    let count=0;
    root.traverseVisible(o=>{assert.equal(Boolean(o.isPointLight),false);if(o.isMesh&&o.material.visible)count++;});
    return count;
  };
  const tianxinCalls=batchCount(tianxinRoot);
  const watchDisposal=root=>{
    const resources=new Set(),counts=new Map();
    root.traverse(o=>{if(o.isMesh){resources.add(o.material);resources.add(o.geometry);}});
    for(const r of resources){counts.set(r,0);r.addEventListener('dispose',()=>counts.set(r,counts.get(r)+1));}
    return ()=>assert.ok([...counts.values()].every(n=>n===1),JSON.stringify([...counts.values()]));
  };
  const tianxinDisposed=watchDisposal(tianxinRoot);
  for(const [id,x,z] of [['cs-prd-70f6972909',-5789,8748],['cs-prd-c348ba0aff',-5563.53,8613.13]]){
    assert.equal(await world.restore({x,z}),true,JSON.stringify({id,state:world.getState()}));
    assert.equal(world.getPlaceInteractionCandidate()?.place.id,id);
  }
  const galleryPath=world.getLocalMap().roads.find(r=>String(r.id)==='1546058186');
  assert.ok(galleryPath);
  for(let i=galleryPath.points.length-4;i<galleryPath.points.length-1;i++){
    const a=galleryPath.points[i],b=galleryPath.points[i+1];
    checkWalk({...a,y:world.getWalkingSurfaceAt(a)},b);
  }
  const road=world.getLocalMap().roads.find(r=>String(r.id)==='1546058184');
  assert.ok(road);
  const [a,b]=road.points.slice(-4,-2);
  const yaw=Math.atan2(b.x-a.x,-(b.z-a.z));
  assert.equal(await world.restore({...a,yaw}),true);
  checkWalk(world.getState(),b);
  assert.ok(world.requestBikeToggle().accepted);
  const start=world.getState();
  for(let i=0;i<44;i++)world.update(.025,{forward:1});
  assert.ok(Math.hypot(world.getState().x-start.x,world.getState().z-start.z)>1);
  world.render();
  const museums=['1272447370','1272447369'].map(id=>renderedScene.getObjectByName('museum-'+id));
  for(const id of ['cs-prd-70f6972909','cs-prd-c348ba0aff','cs-a-2025-0022']){
    assert.equal(renderedScene.getObjectByName('landmark-'+id),undefined);
  }
  const museumCalls=museums.map(batchCount);
  assert.ok(tianxinCalls+museumCalls.reduce((sum,n)=>sum+n,0)<=6);
  const assertNoStreetscapeOn=root=>{
    root.parent.updateMatrixWorld(true);
    let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    root.traverse(o=>{
      const pos=o.isMesh&&o.geometry?.attributes?.position;
      if(!pos)return;
      const m=o.matrixWorld.elements;
      for(let i=0;i<pos.count;i++){
        const vx=pos.getX(i),vy=pos.getY(i),vz=pos.getZ(i);
        const px=m[0]*vx+m[4]*vy+m[8]*vz+m[12],pz=m[2]*vx+m[6]*vy+m[10]*vz+m[14];
        if(px<minX)minX=px;if(px>maxX)maxX=px;if(pz<minZ)minZ=pz;if(pz>maxZ)maxZ=pz;
      }
    });
    assert.ok(maxX>minX&&maxX-minX<200&&maxZ>minZ&&maxZ-minZ<200,`${root.name} bounds sanity`);
    const hits=[];
    root.parent.traverse(o=>{
      if(!o.isInstancedMesh||!['streetscape-accent','streetscape-sign','streetscape-roof'].includes(o.name))return;
      const arr=o.instanceMatrix.array,m=o.matrixWorld.elements;
      for(let i=0;i<o.count;i++){
        const lx=arr[i*16+12],ly=arr[i*16+13],lz=arr[i*16+14];
        const ix=m[0]*lx+m[4]*ly+m[8]*lz+m[12],iy=m[1]*lx+m[5]*ly+m[9]*lz+m[13],iz=m[2]*lx+m[6]*ly+m[10]*lz+m[14];
        if(ix>=minX-1.5&&ix<=maxX+1.5&&iz>=minZ-1.5&&iz<=maxZ+1.5)hits.push({name:o.name,ix,iy,iz});
      }
    });
    assert.deepEqual(hits,[],`${root.name} must not receive procedural streetscape awnings/signs/roof boxes`);
  };
  for(const root of [tianxinRoot,...museums])assertNoStreetscapeOn(root);
  t.diagnostic(JSON.stringify({tianxinCalls,museumCalls,pointLights:0}));
  const museumsDisposed=museums.map(watchDisposal);
  const inspected=new Set(['-3_1','-6_8']);
  for(const p of graph.nodes.values()){
    const key=`${Math.floor(p.x/1024)}_${Math.floor(p.z/1024)}`;
    if(inspected.has(key))continue;
    inspected.add(key);
    await world.restore(p);
    world.render();
    if(!renderedScene.getObjectByName('tianxin-terrace')&&!renderedScene.getObjectByName('museum-1272447369'))break;
    assert.ok(inspected.size<24,'cache pressure must unload the refined chunks');
  }
  tianxinDisposed();
  for(const assertDisposed of museumsDisposed)assertDisposed();
  assert.equal(await world.restore(terrace.anchor),true);
  assert.equal(await world.restore({x:-5563.53,z:8613.13}),true);
  world.render();
  const reloaded=[renderedScene.getObjectByName('tianxin-terrace'),
    ...['1272447370','1272447369'].map(id=>renderedScene.getObjectByName('museum-'+id))];
  assert.ok(reloaded.every((root,i)=>root&&root!==[tianxinRoot,...museums][i]));
  const reloadDisposals=reloaded.map(watchDisposal);

  world.dispose();
  tianxinDisposed();
  for(const assertDisposed of museumsDisposed)assertDisposed();
  for(const assertDisposed of reloadDisposals)assertDisposed();
});
