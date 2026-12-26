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
    quickTravelRequest:null,economyUi:null,activeNightMarketStallId:null,stopMapDrawing:noop,restoreModalFocus:noop};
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
