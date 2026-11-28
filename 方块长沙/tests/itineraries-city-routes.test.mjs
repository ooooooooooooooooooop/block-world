import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createWorld} from '../src/world.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createModelLibrary} from '../src/model-assets.mjs';
import {buildGraph,findRoute} from '../src/routes.mjs';
import {CITY_ITINERARIES} from '../src/itineraries.mjs';
import {createJourney} from '../src/journey.mjs';
import {productionPlaces} from '../src/city-experience.mjs';
import {withCompoundPlaces} from '../src/scenic-compounds.mjs';

const file = path => new URL('../'+path.replace(/^\//,''),import.meta.url);
const read = path => JSON.parse(readFileSync(file(path)));
const rendererFactory = () => ({
  shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
  state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
  getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
  render(){},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
});

test('real Changsha chunks support navigation and single passport receipts on both city itineraries',async t=>{
  const gradient={addColorStop(){}};
  const drawing=new Proxy({measureText:text=>({width:text.length*10})},{get:(object,key)=>object[key]??(()=>gradient)});
  let wallFixture;
  t.mock.method(globalThis,'fetch',async path=>{
    const url=file(String(path));
    if(url.href!==wallFixture?.url.href)return new Response(readFileSync(url));
    const chunk=JSON.parse(readFileSync(url));
    chunk.buildings.push(wallFixture.building);
    return Response.json(chunk);
  });
  const document=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{if(document)globalThis.document=document;else delete globalThis.document;});
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:({catalogUrl,anisotropy})=>
    createModelLibrary(read(catalogUrl),{anisotropy,load:url=>{
      const data=readFileSync(file(url));
      return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    }})});
  const manifest=read('data/world-manifest.json');
  const records=read('data/pois.json').records;
  const pois=productionPlaces(withCompoundPlaces(records));
  const graph=buildGraph(read('data/graph.json'));
  const options={canvas,manifest,pois,rendererFactory,sourceModelFactory,
    buildingHeightEvidence:read('data/building-height-evidence.json'),
    buildingSourceSha256:read('data/building-assets.json').sourceSha256,
    buildingExteriorCatalog:read('data/building-exteriors.json'),
    publicAreas:read('data/public-areas.json'),environmentObjects:read('data/environment-objects.json')};
  const world=await createWorld(options);
  t.after(world.dispose);
  const journey=createJourney({pois}),trip=journey.exploration;
  const lastStop=CITY_ITINERARIES.at(-1).stops.at(-1);
  assert.equal(world.getPlaceDestination(lastStop.destination).public,null);
  assert.equal(world.getScenicArrival(lastStop.destination),null);
  const mainNode=graph.nodes.get(manifest.start.source.roadNodeId);
  const exercised=new Set();
  let clearArrival;
  for (const theme of CITY_ITINERARIES){
    assert.equal(trip.start(theme.id),true);
    let previous=mainNode;
    for(const expected of theme.stops){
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
      assert.equal(anchor.source.graphNode,stop.nodeId);
      assert.ok(world.getStandingSupport(anchor.approach),stop.name);
      assert.ok(world.getStandingSupport(anchor.world),stop.name);
      assert.ok(world.traceWalk(anchor.approach,anchor.world,{body:true}).allowed,stop.name);
      if(stop.observationId)assert.equal(anchor.source.observationId,stop.observationId);
      const metres=Math.hypot(anchor.approach.x-anchor.world.x,anchor.approach.z-anchor.world.z);
      if(stop.observationId==='dufu-pavilion:observation')assert.equal(metres.toFixed(2),'6.76');
      for(const axis of ['x','y','z'])assert.ok(Math.abs(route.points.at(-1)[axis]-anchor.world[axis])<1e-6);
      for(let angle=0;angle<360&&(!exercised.has('level')||!clearArrival);angle+=15){
        const theta=angle*Math.PI/180,point={x:anchor.world.x+3.9*Math.cos(theta),z:anchor.world.z+3.9*Math.sin(theta),y:anchor.world.y};
        point.y=world.getWalkingSurfaceAt(point);
        if(!world.getStandingSupport(point))continue;
        const trace=world.traceWalk(point,anchor.world,{body:true});
        const kind=Math.abs(point.y-anchor.world.y)>.35?'level':trace.allowed?'within-radius':null;
        if(!kind||exercised.has(kind))continue;
        assert.equal(await world.restore(point),true);
        assert.equal(world.getScenicArrival(stop.destination)?.anchorId,kind==='within-radius'?stop.key:undefined,kind);
        if(kind==='within-radius')clearArrival={stop,point,anchor};
        exercised.add(kind);
      }
      assert.equal(await world.restore(anchor.world),true);
      if(!exercised.has('bicycle')&&world.requestBikeToggle().accepted){
        assert.equal(world.getState().mobility.mode,'ride');
        assert.equal(world.getScenicArrival(stop.destination)?.anchorId,stop.key);
        exercised.add('bicycle');
      }
      const arrival=world.getScenicArrival(stop.destination);
      assert.deepEqual(arrival,{anchorId:stop.key,role:stop.role,sourceVersion:stop.sourceVersion});
      assert.equal(trip.arrive(arrival),true);
      assert.equal(trip.arrive(arrival),false);
      trip.next();
      previous=node;
    }
    assert.equal(Object.keys(trip.snapshot().completed[theme.id].receipts).length,theme.stops.length);
    trip.end();
  }
  assert.deepEqual([...exercised].sort(),['bicycle','level','within-radius']);
  assert.ok(journey.milestones({rows:[]}).find(s=>s.id==='themed-itinerary').done);

  // These public anchors have clear surroundings. Insert a wall into a copy
  // of the real chunk to keep distance and floor fixed while blocking contact.
  const {stop,point,anchor}=clearArrival;
  const x=(anchor.world.x+point.x)/2,z=(anchor.world.z+point.z)/2;
  const dx=(point.x-anchor.world.x)/3.9,dz=(point.z-anchor.world.z)/3.9;
  const polygon=[[-.2,-.8],[.2,-.8],[.2,.8],[-.2,.8]].map(([along,across])=>
    [x+along*dx-across*dz,z+along*dz+across*dx]);
  wallFixture={url:file(manifest.chunks[anchor.owner]),
    building:{id:'city-arrival-wall-test',height:4,polygon}};
  const blocked=await createWorld({...options,manifest:{...manifest,start:anchor.world}});
  t.after(blocked.dispose);
  const target=blocked.getPlaceDestination(stop.destination);
  assert.equal(target.public,true);
  assert.equal(await blocked.restore(point),true);
  assert.equal(blocked.traceWalk(point,target.world,{body:true}).reason,'building-collision');
  assert.equal(blocked.getScenicArrival(stop.destination),null);
});
