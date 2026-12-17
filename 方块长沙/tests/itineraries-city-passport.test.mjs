import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorld,segmentHitsFurniture} from '../src/world.mjs';
import {BIKE_BODY,bikeBodyPoints} from '../src/bike-motion.mjs';
import {findRoute} from '../src/routes.mjs';
import {CITY_ITINERARIES} from '../src/itineraries.mjs';
import {createJourney} from '../src/journey.mjs';
import {file,fixture} from './helpers/city-route-world.mjs';

test('real Changsha chunks support navigation and single passport receipts on all city itineraries',async t=>{
  const {options,manifest,graph,pois,records,addWall}=fixture(t);
  let world=await createWorld(options);
  t.after(()=>world?.dispose());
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
      ['cs-prd-04272c9c79','osm:relation/16734077',3741318546],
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
      if(stop.observationId==='dufu-pavilion:observation'){
        assert.equal(metres.toFixed(2),'6.76');
        assert.equal(anchor.pitch,.50);
      }
      if(stop.nodeId===3741318546){
        assert.deepEqual(anchor.viewTarget,stop.destination.viewTarget);
        assert.equal(anchor.pitch,stop.destination.pitch);
      }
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
      const cyclingStart=theme.id==='yanghu-houhu-ride'&&stop===theme.stops[0];
      const mounted=(!exercised.has('bicycle')||cyclingStart)&&
        world.requestVehicleMount('bike',{fromDock:true}).accepted;
      if(mounted){
        assert.equal(world.getState().mobility.mode,'ride');
        assert.equal(world.getScenicArrival(stop.destination)?.anchorId,stop.key);
        exercised.add('bicycle');
      }
      if(cyclingStart)assert.equal(mounted,true,stop.name);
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

  world.dispose();
  assert.deepEqual(world.getHistoricStreetsEvidence(),[]);
  world=null;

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
    try{
      const target=blocked.getPlaceDestination(stop.destination);
      assert.equal(target.public,true);
      assert.equal(await blocked.restore(point),true);
      assert.equal(blocked.traceWalk(point,target.world,{body:true}).reason,'building-collision');
      assert.equal(blocked.getScenicArrival(stop.destination),null);
    }finally{
      blocked.dispose();
    }
  }
});
