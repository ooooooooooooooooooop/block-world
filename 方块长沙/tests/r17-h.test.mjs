import {buildGraph} from '../src/routes.mjs';
import worldManifest from '../data/world-manifest.json' with { type: 'json' };
import wuyiChunk from '../data/chunks/-3_-1.json' with { type: 'json' };
import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorld } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { VENUES } from '../src/venue-registry.mjs';
import { scanSharedDock, stableVenueDoor } from '../src/world.mjs';
import { evaluateThresholdExit } from '../src/walk-safety.mjs';
import streetLife from '../data/street-life.json' with { type: 'json' };
import { DELIVERY_INTERACTION_ROUTES } from '../src/delivery-routes.mjs';

test('typed scan uses active rack identity, range and floor',()=>{
  const racks=['bike-dock','scooter-dock'].map(kind=>({...streetLife.spots.find(s=>s.kind===kind),distance:3,y:10}));
  for(const [i,kind] of ['shared-bike','shared-ebike'].entries()){
    const rack=racks[i];
    assert.equal(scanSharedDock(racks,10,kind).dockId,rack.id);
    assert.equal(scanSharedDock(racks,10,kind,racks[1-i].id),null);
    assert.equal(scanSharedDock([{...rack,distance:3.001}],10,kind),null);
    assert.equal(scanSharedDock([rack],8,kind),null);
  }
});

test('equal-distance doors retain focus and release on a clear change',()=>{
  const a={id:'a',door:{x:-1,z:0}},b={id:'b',door:{x:1,z:0}};
  assert.equal(stableVenueDoor([b,a],{x:0,z:0}),a);
  assert.equal(stableVenueDoor([a,b],{x:.01,z:0},a),a);
  assert.equal(stableVenueDoor([a,b],{x:.25,z:0},a),b);
  assert.equal(stableVenueDoor([b],{x:0,z:0},a),b);
});

test('threshold grazing stays inside, walking through fires once',()=>{
  const entrance={x:0,z:0};
  let state=evaluateThresholdExit({armed:true},entrance,{x:1.16,z:0},{x:0,z:.1});
  assert.equal(state.shouldExit,false);
  state=evaluateThresholdExit(state,entrance,{x:1,z:0},{x:-.16,z:0});
  assert.equal(state.shouldExit,true);
  assert.equal(evaluateThresholdExit(state,entrance,{x:.9,z:0},{x:-.1,z:0}).shouldExit,false);
});

async function fixture(t,start,streetLifeCatalog){
  t.mock.method(performance, 'now', () => now);
  let now = 0;
  const oldDocument = globalThis.document;
  const drawing = new Proxy({}, { get: (_, key) => key === 'measureText' ? () => ({width: 20})
    : () => ({ addColorStop() {} }) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => { globalThis.document = oldDocument; });
  const chunkSize = streetLifeCatalog?1024:128;
  const ix = Math.floor(start.x / chunkSize), iz = Math.floor(start.z / chunkSize);
  const key = `${ix}_${iz}`;
  const terrain = { size: chunkSize, resolution: 17, heights: Array(289).fill(10) };
  const manifest = { schemaVersion: 1, terrain:streetLifeCatalog?worldManifest.terrain:null, chunkSize, start, chunks: { [key]: streetLifeCatalog?structuredClone(wuyiChunk):{ key, ix, iz, terrain } } };
  const canvas = { style: {}, width: 800, height: 600,
    ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } } };
  let drawn;
  const rendererFactory = () => ({
    shadowMap: {}, xr: { enabled: false }, capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    getClearColor: color => color.setHex(0), render: (scene, camera) => { drawn = { scene, camera }; },
    setRenderTarget() {}, clearDepth() {}, setPixelRatio() {}, setSize() {}, dispose() {},
  });
  const sourceModelFactory = options => createSourceModelKit({ ...options, loadModels: async () => ({
    catalog: { models: [], sites: [] }, dispose() {},
  }) });
  const world = await createWorld({ canvas, manifest, streetLifeCatalog, rendererFactory, sourceModelFactory,
    visualDetails: { renderPages: true } });
  t.after(world.dispose);
  if(streetLifeCatalog)assert.ok(await world.restore({...start,yaw:0}));
  world.update(.1, {});
  world.render();
  return {world,outside:drawn,setNow:value=>{now=value;}};
}

for(const [id,mode] of [['wuyi-bike-dock','shared-bike'],['wuyi-dock','shared-ebike']]){
  test('world mounts '+mode+' from the selected active rack',async t=>{
    const rack=streetLife.spots.find(s=>s.id===id);
    const {world,outside}=await fixture(t,{x:rack.x,z:rack.z+2},streetLife);
    if(mode==='shared-bike'){
      const tea=VENUES.find(v=>v.id==='youlan-tea');
      assert.ok(await world.restore(tea.outdoorReturnPoints[0]));
      world.update(.016,{});
      world.render();
      const front=outside.scene.getObjectByName('venue-door');
      assert.ok(front.visible&&front.getObjectByName('venue-stall-awning').visible);
      assert.ok(await world.restore({x:rack.x,z:rack.z+2,yaw:0}));
      world.update(.016,{});
    }
    const candidate=world.getSharedRideCandidate(mode,id);
    assert.equal(candidate?.dockId,id);
    assert.equal(world.getNearestVehicle(3,mode).canScan,true);
    const other=mode==='shared-bike'?'shared-ebike':'shared-bike';
    assert.equal(world.prepareRide(candidate,{mode:other}).ok,false);
    const prep=world.prepareRide(candidate,{mode});
    assert.equal(prep.ok,true,prep.reason);
    assert.equal(prep.frameId,id);
    assert.equal(prep.vehicleKind,mode==='shared-bike'?'bike':'scooter');
    assert.equal(world.commitRide(prep.token).accepted,true);
    const before=world.getTravelState();
    for(let i=0;i<12;i++)world.update(.05,{forward:1});
    const after=world.getTravelState();
    assert.ok(Math.hypot(after.x-before.x,after.z-before.z)>.1);
  });
}

test('world manual progress, stale replies, rig snapshot and unsupported door',async t=>{
  const venue=VENUES.find(item=>item.id==='pozi-noodles');
  const {world,outside,setNow}=await fixture(t,venue.outdoorReturnPoints[0]);
  assert.equal(outside.scene.getObjectByName('venue-door').visible,false);
  const {x,y,z}=world.getTravelState();
  const route=(id,version)=>({reachable:true,targetId:id,travelVersion:version,
    points:[{x:x-4,y,z},{x:x-2,y,z},{x:x+10,y,z}]});
  world.setRoute(route('A',0));
  world.update(.016,{});
  const old=world.getTravelState();
  assert.equal(old.targetId,'A');
  setNow(16);
  world.setRoute(route('B',1));
  world.update(.016,{});
  setNow(32);
  world.setRoute(route('A',0));
  world.update(.016,{});
  const current=world.getTravelState();
  assert.equal(current.targetId,'B');
  assert.ok(current.routeVersion>old.routeVersion);
  assert.equal(current.index,2);
  assert.ok(Math.abs(current.remainingMeters-10)<.01);
  assert.ok(current.offsetMeters<.01);
  current.projection.x=999;
  assert.equal(world.getTravelState().projection.x,x);
  const curb=DELIVERY_INTERACTION_ROUTES.find(r=>r.anchorRevision==='r17').pickup;
  world.setRoute({reachable:true,targetId:'curb',points:[curb,{...curb,x:curb.x+1}]});
  world.update(.016,{});
  assert.equal(world.getTravelState().replan,true);
  assert.equal(world.getTravelState().arrived,false);
  world.setRoute(null);
  world.setCameraMode('third');
  world.update(.016,{});
  world.render();
  const snapshot=world.getThirdPersonCameraEvidence();
  assert.equal(snapshot.matrixWorld.length,16);
  assert.ok(Number.isFinite(snapshot.finalCornerHits));
  snapshot.matrixWorld[0]=999;
  assert.notEqual(world.getThirdPersonCameraEvidence().matrixWorld[0],999);

  setNow(1000);
  assert.equal(world.enterVenue(venue.portalId),true);
  const {entryYaw,entrance}=world.getVenueEntryDiagnostics();
  function approach(distance){
    for(let n=0;n<24;n++){
      const {position}=world.getVenueInteraction();
      const dx=entrance.x-position.x,dz=entrance.z-position.z;
      const gap=Math.hypot(dx,dz);
      if(gap<.001){world.update(.1,{right:Math.cos(entryYaw),forward:Math.sin(entryYaw)});continue;}
      if(Math.abs(gap-distance)<.0005)return;
      const scale=Math.max(-1,Math.min(1,(gap-distance)/.26))/gap;
      world.update(.1,{forward:scale*(dx*Math.sin(entryYaw)-dz*Math.cos(entryYaw)),
        right:scale*(dx*Math.cos(entryYaw)+dz*Math.sin(entryYaw))});
      if(!world.getVenueInteraction()?.inside)return;
    }
  }
  setNow(1600);
  approach(1.41);
  assert.equal(world.getVenueInteraction().exitDist,1.41);
  assert.equal(world.getVenueInteraction().atExit,false);
  approach(1.39);
  assert.equal(world.getVenueInteraction().exitDist,1.39);
  assert.equal(world.getVenueInteraction().atExit,true);
  approach(1.6);
  approach(1.05);
  assert.equal(world.getVenueInteraction()?.inside,false);
  world.update(.016,{});
  assert.equal(world.getVenueInteraction()?.inside,false);
});

test('dock arrival compares the real rack with the player, not the road endpoint',async t=>{
  const {world}=await fixture(t,{x:40,z:40});
  const roads=buildGraph({nodes:[[1,40,10,40],[2,40,10,80]],edges:[[1,2,40]],snapRadius:24});
  const route=await world.planWalkingRoute(roads,{x:40,z:80},{
    targetId:'shared-dock:test',verifyTargetReachable:true,interactionRadius:3,
  });
  assert.ok(route.reachable,route.reason);
  // Simulate a provisional route that ends at the player's current road node.
  route.points.splice(1);
  world.setRoute(route);
  world.setAutoWalk(true);
  world.update(.016,{});
  assert.equal(world.getTravelState().arrived,false);
  assert.ok(world.getTravelState().directMeters>39);
});

test('manual departure triggers a versioned replan without taking control',async t=>{
  const {world,setNow}=await fixture(t,{x:40,z:40});
  const roads=buildGraph({nodes:[[1,40,10,40],[2,40,10,80],[3,55,10,40],[4,55,10,80]],
    edges:[[1,2,40],[1,3,15],[3,4,40],[4,2,15]],snapRadius:24});
  const target={x:40,y:10,z:80,surface:'sidewalk',positioning:'scene-derived'};
  const route=await world.planWalkingRoute(roads,target,{targetId:'pickup',roadNodeId:3});
  assert.ok(route.reachable,route.reason);
  assert.equal(route.points.at(-1).z,80);
  world.setRoute(route);
  world.update(.016,{});
  const version=world.getTravelState().routeVersion;
  assert.equal(await world.restore({x:55,y:10,z:40}),true);
  setNow(16);
  world.update(.016,{});
  assert.equal(world.getTravelState().replan,true);
  await new Promise(resolve=>setImmediate(resolve));
  const next=world.getTravelState();
  assert.ok(next.routeVersion>version);
  assert.equal(next.targetId,'pickup');
  assert.equal(next.autoWalk,false);
  assert.equal(await world.restore({x:70,y:10,z:40}),true);
  setNow(32);
  world.update(.016,{});
  assert.equal(world.getTravelState().replan,true);
  world.setRoute({reachable:true,targetId:'replacement',points:[{x:70,y:10,z:40},{x:70,y:10,z:50}]});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(world.getTravelState().targetId,'replacement');
});
