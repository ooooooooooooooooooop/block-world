import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {fixture} from './helpers/city-route-world.mjs';
import {createWorld,scanSharedDock,resolveWalkEndpoint} from '../src/world.mjs';
import {buildGraph,findRoute} from '../src/routes.mjs';
import {streetLifePlacesForMap} from '../src/city-experience.mjs';
import {SURFACE_METRO_EXITS} from '../src/wuyi-metro-exits.mjs';
import {buildMetroSearchEntries} from '../src/metro-map-layer.mjs';
import {createPlaySession} from '../src/play-session.mjs';
import {createOverlayManager} from '../src/overlay-manager.mjs';
import catalog from '../data/street-life.json' with {type:'json'};

test('Wuyi traffic markers route to supported entrances on the assembled city graph',async t=>{
  const {options,graph}=fixture(t);
  const world=await createWorld({...options,streetLifeCatalog:catalog});
  t.after(world.dispose);
  for(let i=0;i<200&&world.getState().loading;i++){
    await new Promise(setImmediate);
    world.pumpStreaming();
  }
  const places=[...buildMetroSearchEntries(SURFACE_METRO_EXITS),...streetLifePlacesForMap(catalog)];
  for(const id of ['metro-exit:5','metro-exit:7','street:wuyi-bike-dock','street:wuyi-dock','street:jiefang-dock']){
    await t.test(id,async()=>{
      const p=places.find(place=>place.id===id);
      const opts={verifyTargetReachable:true,interactionRadius:p.interactionRadius??3,
        targetId:id,streetAnchorId:p.streetAnchorId,maxTargetSnapDistance:p.streetAnchor?68:12};
      const route=await (p.streetAnchor?world.planWalkingRoute(graph,p.world,opts):world.planPlaceRoute(graph,p,opts));
      assert.equal(route.reachable,true,route.reason);
      assert.equal(route.targetId,id);
      assert.equal(route.originalTarget.x,p.world.x);
      assert.equal(route.originalTarget.z,p.world.z);
      const end=route.points.at(-1);
      assert.deepEqual(route.approachPoint,end);
      assert.equal(route.withinServiceRange,true);
      const distance=Math.hypot(end.x-p.world.x,end.z-p.world.z);
      assert.equal(route.targetGapMeters,distance);
      assert.ok(distance<=opts.interactionRadius);
      assert.ok(world.traceWalk(route.points.at(-2),end,{body:true}).allowed);
      if(p.streetAnchor){
        assert.equal(route.approachKind,'verified-perimeter');
        const spot=world.getStreetLifeSpots().find(s=>s.id===p.streetAnchorId);
        assert.ok(spot);
        assert.ok(scanSharedDock([{...spot,distance}],end.y,p.vehicleKind,spot.id));
      }else{
        assert.equal(p.world.y,0);
        assert.ok(end.y>0);
      }
    });
  }
  const dock=places.find(p=>p.id==='street:wuyi-bike-dock');
  const opts={targetId:dock.id,verifyTargetReachable:true,maxTargetSnapDistance:68};
  const tooSmall=await world.planWalkingRoute(graph,dock.world,{...opts,interactionRadius:.2});
  assert.equal(tooSmall.reachable,false);
  for(const y of [0,100]){
    const wrongLevel=await world.planWalkingRoute(graph,{...dock.world,y},opts);
    assert.equal(wrongLevel.reachable,false);
  }
  await assert.rejects(world.planWalkingRoute(graph,dock.world,{...opts,isCurrent:()=>false}),/navigation-cancelled/);
});

test('strict entrance proofs reject a thin wall and never spend the service radius twice',()=>{
  const verdict=resolveWalkEndpoint({from:{x:4.5,z:0},target:{x:2.5,z:0},
    originalTarget:{x:0,z:0},interactionRadius:3,pathAllowed:true});
  assert.equal(verdict.arrived,false);
  assert.equal(verdict.reason,'out-of-range');
  const graph=buildGraph({nodes:[[1,0,10,0],[2,0,10,20]],edges:[[1,2,20]],snapRadius:12});
  const start={x:0,y:10,z:0};
  for(const x of [.15,2]){
    const route=findRoute(graph,start,{x,y:10,z:10},{requireClearEnd:true,interactionRadius:3,
      targetEndTrace:last=>({allowed:false,reason:'building-collision',last})});
    assert.equal(route.reachable,false);
  }
});

test('a real wall blocks the service side, but a declared open entrance remains usable',async t=>{
  const {options}=fixture(t);
  const poi={id:'behind-wall',name:'test',world:{x:49,y:10,z:60}};
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const chunk={key:'0_0',ix:0,iz:0,terrain,
    roads:[{id:1,kind:'primary',width:6,walkable:true,points:[[44,10,8],[44,10,120]]}],
    buildings:[{id:'wall',height:8,polygon:[[47,40],[47.4,40],[47.4,80],[47,80]]}]};
  const manifest={schemaVersion:1,chunkSize:128,start:{x:44,z:20},chunks:{'0_0':chunk}};
  const {canvas,rendererFactory,sourceModelFactory}=options;
  const world=await createWorld({canvas,rendererFactory,sourceModelFactory,manifest,pois:[poi]});
  t.after(world.dispose);
  const graph=buildGraph({nodes:[[1,44,10,8],[2,44,10,120]],edges:[[1,2,112]],snapRadius:24});
  const opts={verifyTargetReachable:true,interactionRadius:3,maxTargetSnapDistance:12};
  const blocked=await world.planPlaceRoute(graph,poi,opts);
  assert.equal(blocked.reachable,false);
  const entrances=[{x:48.5,y:10,z:60},{x:46.2,y:10,z:60}];
  const open=await world.planPlaceRoute(graph,{...poi,entrances},opts);
  assert.equal(open.reachable,true,open.reason);
  assert.equal(open.approachKind,'declared-entrance');
  assert.equal(open.approachPoint.x,46.2);
  assert.equal(open.originalTarget.x,49);
});

test('distant unloaded POI fast-returns without loading target chunk and loaded regular POI prefers direct routing',async t=>{
  const {options,manifest,graph}=fixture(t);
  const places=streetLifePlacesForMap(catalog);
  const pozi=places.find(place=>place.id==='street:pozi-tofu');
  const tea=places.find(place=>place.id==='street:wuyi-tea');
  assert.ok(pozi,'street:pozi-tofu should exist');
  assert.ok(tea,'street:wuyi-tea should exist');

  const size=manifest.chunkSize;
  const poziChunkKey=`${Math.floor(pozi.world.x/size)}_${Math.floor(pozi.world.z/size)}`;
  const startPos=manifest.start;
  assert.ok(Math.hypot(pozi.world.x-startPos.x,pozi.world.z-startPos.z)>400);

  const prevFetch=globalThis.fetch;
  let holdTargetChunk=true;
  let counting=false;
  const fetchedPaths=[];
  globalThis.fetch=async path=>{
    const str=String(path);
    if(holdTargetChunk&&str.includes(poziChunkKey))return new Response('',{status:503});
    if(counting)fetchedPaths.push(str);
    return prevFetch(path);
  };
  t.after(()=>{globalThis.fetch=prevFetch;});

  const world=await createWorld({...options,streetLifeCatalog:catalog});
  t.after(world.dispose);
  for(let i=0;i<200&&world.getState().loading;i++){
    await new Promise(setImmediate);
    world.pumpStreaming();
  }

  holdTargetChunk=false;
  counting=true;
  const poziRoute=await world.planWalkingRoute(graph,pozi.world,{
    verifyTargetReachable:true,
    interactionRadius:pozi.interactionRadius??3,
    targetId:pozi.id,
    streetAnchorId:pozi.streetAnchorId,
    maxTargetSnapDistance:68,
  });
  counting=false;
  assert.equal(poziRoute.reachable,true,poziRoute.reason);
  assert.equal(poziRoute.targetChunkUnloaded,true);
  assert.ok(Array.isArray(poziRoute.pendingChunks)&&poziRoute.pendingChunks.includes(poziChunkKey),
    `pendingChunks should include ${poziChunkKey}: ${JSON.stringify(poziRoute.pendingChunks)}`);
  const targetFetches=fetchedPaths.filter(path=>path.includes(poziChunkKey));
  assert.equal(targetFetches.length,0,`unexpected target chunk fetches: ${JSON.stringify(targetFetches)}`);

  const teaRoute=await world.planWalkingRoute(graph,tea.world,{
    verifyTargetReachable:true,
    interactionRadius:tea.interactionRadius??3,
    targetId:tea.id,
    streetAnchorId:tea.streetAnchorId,
    maxTargetSnapDistance:68,
  });
  assert.equal(teaRoute.reachable,true,teaRoute.reason);
  assert.equal(teaRoute.targetId,tea.id);
  assert.equal(teaRoute.withinServiceRange,true);
  assert.equal(teaRoute.candidateAttempts,undefined);
  assert.equal(teaRoute.approachKind,undefined);
});

test('delayed chunk load with thin wall never bypasses pendingFinalLeg and replans to clear entrance or stalls',async t=>{
  const {options}=fixture(t);
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const makeChunk=(iz,buildings=[])=>({
    key:`0_${iz}`,ix:0,iz,terrain,
    roads:[{id:iz+1,kind:'primary',width:6,walkable:true,points:[[44,10,iz*128],[44,10,(iz+1)*128]]}],
    buildings,
  });
  const chunksByUrl=new Map([
    ['chunks/0_0.json',makeChunk(0)],
    ['chunks/0_1.json',makeChunk(1)],
    ['chunks/0_2.json',makeChunk(2)],
    ['chunks/0_3.json',makeChunk(3)],
    ['chunks/0_4.json',makeChunk(4,[{id:'thin-wall',height:8,polygon:[[47,540],[47.4,540],[47.4,580],[47,580]]}])],
  ]);
  const manifest={
    schemaVersion:1,
    chunkSize:128,
    start:{x:44,z:20},
    chunks:Object.fromEntries([...chunksByUrl.keys()].map(url=>[url.slice(7,-5),url])),
  };
  const graph=buildGraph({
    nodes:[[1,44,10,8],[2,44,10,560],[3,44,10,632]],
    edges:[[1,2,552],[2,3,72]],
    snapRadius:24,
  });
  const opts={verifyTargetReachable:true,interactionRadius:3,maxTargetSnapDistance:12};

  const runScenario=async({poi,expectArrived})=>{
    const prevFetch=globalThis.fetch;
    const fetchedUrls=[];
    let holdTargetChunk=true;
    let counting=false;
    globalThis.fetch=async path=>{
      const url=String(path);
      if(holdTargetChunk&&url.includes('0_4'))return new Response('',{status:503});
      if(counting)fetchedUrls.push(url);
      if(chunksByUrl.has(url)){
        return new Response(JSON.stringify(chunksByUrl.get(url)),{
          status:200,
          headers:{'content-type':'application/json'},
        });
      }
      return prevFetch(path);
    };
    t.after(()=>{globalThis.fetch=prevFetch;});

    const {canvas,rendererFactory,sourceModelFactory}=options;
    const world=await createWorld({canvas,rendererFactory,sourceModelFactory,manifest,pois:[poi]});
    t.after(world.dispose);
    for(let i=0;i<60&&world.getState().loading;i++){
      await new Promise(setImmediate);
      world.pumpStreaming();
    }

    holdTargetChunk=false;
    counting=true;
    const route=await world.planWalkingRoute(graph,poi.world,{
      ...opts,
      targetId:poi.id,
      ...(poi.entrances?{poiAccess:{entrances:poi.entrances,fallbackOnly:true}}:{}),
    });
    counting=false;
    assert.equal(route.reachable,true,route.reason);
    assert.equal(route.targetChunkUnloaded,true);
    assert.equal(route.pendingFinalLeg,true);
    assert.ok(Array.isArray(route.pendingChunks)&&route.pendingChunks.includes('0_4'));
    assert.equal(fetchedUrls.filter(url=>url.includes('0_4')).length,0,
      `planning should not fetch distant chunk 0_4: ${JSON.stringify(fetchedUrls)}`);

    world.setRoute(route);
    world.setAutoWalk(true);
    let frame=0;
    let sawReplan=false;
    for(let step=0;step<4000;step++){
      world.update(0.1,{},false,++frame);
      if(step%5===0){
        await new Promise(setImmediate);
        world.pumpStreaming();
      }
      const tr=world.getTravelState();
      if(tr.autoReplanCount>0)sawReplan=true;
      if(!tr.autoWalk)break;
    }
    for(let i=0;i<20;i++){
      await new Promise(setImmediate);
      world.pumpStreaming();
    }
    const end=world.getTravelState();
    if(expectArrived){
      assert.equal(end.arrived,true,JSON.stringify(end));
      assert.ok(sawReplan||Math.abs(end.x-46.2)<0.35,JSON.stringify(end));
      assert.ok(Math.abs(end.x-46.2)<0.35&&Math.abs(end.z-560)<0.35,
        `expected player at declared entrance (46.2, 560), got (${end.x}, ${end.z})`);
    }else{
      assert.equal(end.arrived,false,JSON.stringify(end));
      assert.equal(end.autoWalk,false,JSON.stringify(end));
      assert.equal(end.phase,'blocked',JSON.stringify(end));
      assert.ok(end.blocked,JSON.stringify(end));
      assert.ok(end.x<47,`player must not cross thin wall at x=47, got x=${end.x}`);
    }
  };

  await runScenario({
    poi:{
      id:'distant-behind-wall-open',
      name:'distant-open',
      world:{x:49,y:10,z:560},
      entrances:[{x:48.5,y:10,z:560},{x:46.2,y:10,z:560}],
    },
    expectArrived:true,
  });

  await runScenario({
    poi:{
      id:'distant-behind-wall-sealed',
      name:'distant-sealed',
      world:{x:49,y:10,z:560},
    },
    expectArrived:false,
  });
});

const app=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
const slice=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
for(const started of [false,true])test('settings/account lazy and direct transitions, started='+started,()=>{
  const session=createPlaySession();
  if(started)session.start();
  const elements=new Map();
  const $=id=>{
    if(!elements.has(id))elements.set(id,{id,hidden:true});
    return elements.get(id);
  };
  const noop=()=>{};
  let pending,focus;
  const ctx={$,session,document:{},overlays:createOverlayManager(),panelIds:['settings-panel','account-panel'],
    modalBackgroundIds:[],isCharacterCreatorOpen:()=>false,wasModalOrShopOpen:false,toastText:'',toastEpoch:0,
    _gameHudMod:null,managedPanel:null,visible:id=>!$(id).hidden,clearToast:noop,cancelStreetTouch:noop,
    startup:false,closeToolsMenu:t=>t,release:noop,economyPanels:{},parentModal:null,welcomePanel:null,
    panelRevision:0,panelReturnFocus:null,audioEventBridge:null,syncPhotoFilter:noop,input:null,
    focusModal:(el,trigger)=>{focus=trigger??el;},onlinePanelsLoader:{run:fn=>{pending=fn;}},
    quickTravelRequest:null,economyUi:null,activeNightMarketStallId:null,expansionPanels:null,stopMapDrawing:noop,restoreModalFocus:noop};
  runInNewContext(slice('function syncModalOverlay()', 'const panelOpen=')+
    slice('function closePanels(', 'function syncClockControls(')+
    slice("for(const id of ['welcome-account','home-signin','settings-account'",'if(requireBetaSession||authReturn)'),ctx);
  const button=$('settings-account');
  const open=()=>ctx.showPanel('account-panel',button);
  ctx.showPanel('settings-panel');
  button.onclick({currentTarget:button});
  ctx.dismissPanel();
  ctx.showPanel('settings-panel');
  const lazy=button.onclick;
  button.onclick=open;
  pending();
  assert.equal($('account-panel').hidden,true);
  lazy({currentTarget:button});
  pending();
  for(let i=0;i<2;i++){
    if(i){
      // The DOM can outlive the welcome-to-play session transition.
      session.close();
      ctx.welcomePanel=null;
      button.onclick();
    }
    assert.equal($('settings-panel').hidden,true);
    assert.equal($('account-panel').hidden,false);
    assert.equal(ctx.managedPanel,'account-panel');
    ctx.overlays.closeTop();
    assert.equal($('account-panel').hidden,true);
    assert.equal($('settings-panel').hidden,false);
    assert.equal(ctx.managedPanel,'settings-panel');
    assert.equal(focus,button);
  }
});
