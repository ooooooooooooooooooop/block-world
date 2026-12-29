import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createMapController} from '../src/app-map.mjs';

function makeFakeElement(tag='div'){
  return {
    tagName:tag.toUpperCase(),
    id:'',
    className:'',
    hidden:false,
    dataset:{},
    attrs:{},
    children:[],
    textContent:'',
    onclick:null,
    setAttribute(k,v){this.attrs[k]=String(v);},
    appendChild(child){this.children.push(child);return child;},
    replaceChildren(...items){this.children=items;},
    querySelector(sel){
      if(sel==='#map-status')return this.children.find(c=>c.id==='map-status')??null;
      return null;
    },
  };
}

function makeFake2dContext(ops){
  return {
    fillStyle:'',strokeStyle:'',lineWidth:1,font:'',textAlign:'',textBaseline:'',
    setTransform(...a){ops.push(['setTransform',...a]);},
    fillRect(...a){ops.push(['fillRect',this.fillStyle,...a]);},
    strokeRect(...a){ops.push(['strokeRect',...a]);},
    beginPath(){},closePath(){},moveTo(){},lineTo(){},arc(){},
    fill(){},stroke(){ops.push(['stroke',this.strokeStyle]);},
    setLineDash(){},save(){},restore(){},translate(){},rotate(){},
    drawImage(){ops.push(['drawImage']);},
    fillText(){},
    measureText(s){return {width:String(s).length*6};},
  };
}

test('map retries after a failed load and shares the next request',async()=>{
  const data={bounds:{minX:-100,maxX:100,minZ:-50,maxZ:50}};
  let calls=0;
  const ui={
    $:()=>({getBoundingClientRect:()=>({width:800,height:500})}),
    mapView:{},visible:()=>false,appSuspended:true,
    async loadJson(path){
      assert.equal(path,'/data/map.json');
      if(++calls===1)throw Error('offline');
      return data;
    },
  };
  const map=createMapController(ui);
  await assert.rejects(map.ensureMap(),/offline/);
  await Promise.all([map.ensureMap(),map.ensureMap()]);
  assert.equal(calls,2);
  assert.equal(ui.mapData,data);
  assert.deepEqual(ui.mapView,{cx:0,cz:0,scale:3.4});
  assert.equal(map.focusUndergroundMap(null),false);
});

test('map shows loading placeholder before data resolves, error with retry on failure, and clears after paint',async()=>{
  const prevDoc=globalThis.document;
  const prevRaf=globalThis.requestAnimationFrame;
  const prevCancel=globalThis.cancelAnimationFrame;
  const prevDpr=globalThis.devicePixelRatio;
  const ops=[];
  const host=makeFakeElement('div');
  const scaleEl=makeFakeElement('div');
  let rect={width:0,height:0};
  const canvas={
    width:300,height:150,parentElement:host,
    getBoundingClientRect:()=>rect,
    getContext:()=>makeFake2dContext(ops),
  };
  const rafQueue=[];
  globalThis.devicePixelRatio=1;
  globalThis.requestAnimationFrame=cb=>{rafQueue.push(cb);return rafQueue.length;};
  globalThis.cancelAnimationFrame=()=>{};
  globalThis.document={
    hidden:false,
    createElement(tag){
      if(tag==='canvas')return {width:0,height:0,getContext:()=>makeFake2dContext([])};
      return makeFakeElement(tag);
    },
  };

  try{
    let rejectFirst,resolveSecond;
    let calls=0;
    const ui={
      $:id=>{
        if(id==='city-map')return canvas;
        if(id==='map-scale')return scaleEl;
        return {getBoundingClientRect:()=>({left:0,top:0,width:0,height:0}),hidden:true};
      },
      mapView:{cx:0,cz:0,scale:1},
      visible:id=>id==='map-panel',
      appSuspended:false,
      manifest:{bounds:{minX:-100,maxX:100,minZ:-50,maxZ:50}},
      world:{
        getPublicElevatedAreaMap:()=>[],
        getScenicRoutes:()=>[],
        getMapPose:()=>({x:0,z:0,yaw:0}),
      },
      trail:{points:()=>[]},
      journey:{exploration:{current:()=>null}},
      filteredPois:()=>[],
      visited:new Set(),
      loadJson(){
        calls++;
        if(calls===1)return new Promise((_,rej)=>{rejectFirst=rej;});
        return new Promise(res=>{resolveSecond=res;});
      },
    };
    const map=createMapController(ui);

    // 1) Initial load with zero rect retries instead of permanently staying blank
    const firstPromise=map.ensureMap();
    const statusEl=host.querySelector('#map-status');
    assert.ok(statusEl,'#map-status should be created');
    assert.equal(statusEl.dataset.state,'loading');
    assert.equal(statusEl.hidden,false);

    // First rAF sees 0x0 rect and schedules another rAF
    assert.equal(rafQueue.length,1);
    rafQueue.shift()();
    assert.equal(rafQueue.length,1,'zero rect should reschedule paint');

    // Now layout resolves to 800x500 while mapData is still loading -> draws placeholder
    rect={width:800,height:500};
    rafQueue.shift()();
    assert.equal(canvas.width,800);
    assert.equal(canvas.height,500);
    assert.ok(ops.some(op=>op[0]==='fillRect'&&op[1]==='#e7ecdb'),'placeholder fill should be drawn before mapData arrives');

    // 2) Load failure shows visible error state with retry button
    rejectFirst(new Error('network down'));
    await assert.rejects(firstPromise,/network down/);
    assert.equal(statusEl.dataset.state,'error');
    assert.equal(statusEl.hidden,false);
    const retryBtn=statusEl.children.find(c=>c.className==='map-status-retry');
    assert.ok(retryBtn,'error state should expose retry button');

    // 3) Clicking retry reloads and paints real map, clearing status overlay
    rect={width:0,height:0};
    retryBtn.onclick();
    assert.equal(statusEl.dataset.state,'loading');
    resolveSecond({bounds:{minX:-100,maxX:100,minZ:-50,maxZ:50},boundary:[],water:[],roads:[]});
    await ui.mapPromise;
    // resetMap happened while rect was 0x0 -> needsResetOnPaint should recompute scale when rect becomes 640x400
    rect={width:640,height:400};
    while(rafQueue.length)rafQueue.shift()();
    assert.equal(statusEl.dataset.state,'ready');
    assert.equal(statusEl.hidden,true);
    assert.ok(scaleEl.textContent.length>0,'scale text should populate after real map paint');
    assert.ok(Math.abs(ui.mapView.scale-Math.min(640/200,400/100)*0.85)<1e-6,'scale should recompute for real canvas dimensions');
  }finally{
    globalThis.document=prevDoc;
    globalThis.requestAnimationFrame=prevRaf;
    globalThis.cancelAnimationFrame=prevCancel;
    globalThis.devicePixelRatio=prevDpr;
  }
});

test('styles.css gives #map-panel .map-zoom button high-contrast dark surface and preserves touch sizing',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  const ruleMatch=css.match(/#map-panel\s+\.map-zoom\s+button\s*\{([^}]+)\}/);
  assert.ok(ruleMatch,'expected explicit #map-panel .map-zoom button contrast rule');
  const body=ruleMatch[1];
  assert.match(body,/background:\s*#1e332c/i);
  assert.match(body,/color:\s*#f4f5f7/i);
  assert.match(body,/border:\s*1px\s+solid\s+#8fa892/i);
  assert.match(css,/\[data-touch\]\s*:is\(\.close,\.map-zoom button\)\s*\{\s*min-width:44px;\s*min-height:44px;/);
});

test('app.mjs renders visible quick-travel loading status while preserving cancel action',()=>{
  const src=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
  assert.match(src,/quickButton\.textContent=t\('取消快速前往'\)/);
  assert.match(src,/quickButton\.setAttribute\('aria-busy','true'\)/);
  assert.match(src,/status\.className='quick-travel-status'/);
  assert.match(src,/label\.className='quick-travel-status-text'/);
  assert.match(src,/label\.textContent=formatQuickTravelStatus\(\)/);
  assert.match(src,/正在准备场景模块…/);
});

test('app.mjs clears cached mapControllerPromise when dynamic import rejects so retry button recovers',async()=>{
  const src=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
  const startIdx=src.indexOf('function getMapController(){');
  const endIdx=src.indexOf('\nfunction filteredPois(){',startIdx);
  assert.ok(startIdx>0&&endIdx>startIdx,'expected getMapController and openMap in app.mjs');
  const snippet=src.slice(startIdx,endIdx).replace("import('./app-map.mjs')",'importMapModule()');

  const host=makeFakeElement('div');
  const canvas={parentElement:host};
  let importAttempts=0,ensureCalls=0,drawCalls=0,statusStates=[];
  const toasts=[];
  const prevDoc=globalThis.document;
  globalThis.document={createElement:tag=>makeFakeElement(tag)};
  try{
    const ctx={
      document:globalThis.document,
      mapController:null,
      mapControllerPromise:null,
      createMapController:undefined,
      mapUiContext:()=>({}),
      session:{started:true},
      panelRevision:1,
      selectedPoi:null,
      selectedMetro:null,
      mapData:null,
      streetLifeCatalog:null,
      fishMarketSpotId:null,
      streetLifePlacesForMap:()=>[],
      SURFACE_METRO_EXITS:[],
      buildMetroSearchEntries:()=>[],
      summarizeMetroMarkerCounts:()=>({}),
      yieldNextRenderSlice:()=>Promise.resolve(),
      world:{getWuyiUndergroundMap:()=>null},
      undergroundMapFocus:{shouldAutoFocus:()=>false},
      $:id=>id==='city-map'?canvas:{value:'',hidden:true},
      showPanel(){},
      ensureGraph:()=>Promise.resolve(),
      selectMetroExit(){},
      selectPoi(){},
      renderPoiList(){},
      isUndergroundMapActive:()=>false,
      visible:id=>id==='map-panel',
      t:s=>s,
      toast:msg=>{toasts.push(msg);},
      importMapModule(){
        importAttempts++;
        if(importAttempts===1)return Promise.reject(new Error('chunk load failed'));
        return Promise.resolve({
          createMapController(){
            return {
              setMapStatus(state){statusStates.push(state);},
              async ensureMap(){ensureCalls++;ctx.mapData={bounds:{minX:-10,maxX:10,minZ:-10,maxZ:10}};},
              resetMap(){},
              syncUndergroundMapFocus(){return false;},
              focusUndergroundMap(){return false;},
              stopMapDrawing(){},
              drawMap(){drawCalls++;},
            };
          },
        });
      },
    };
    const api=runInNewContext(`${snippet}; ({ openMap, getState: () => ({ mapController, mapControllerPromise }) });`,ctx);

    // 1) First openMap fails dynamic import -> shows error overlay with retry button and clears cached promise
    await api.openMap(null);
    assert.equal(importAttempts,1);
    assert.equal(api.getState().mapController,null);
    assert.equal(api.getState().mapControllerPromise,null,'rejected import promise must be cleared');
    assert.equal(toasts[0],'chunk load failed');
    const statusEl=host.querySelector('#map-status');
    assert.ok(statusEl,'#map-status should be rendered on import failure');
    assert.equal(statusEl.dataset.state,'error');
    const retryBtn=statusEl.children.find(c=>c.className==='map-status-retry');
    assert.ok(retryBtn,'error overlay should expose retry button');

    // 2) Clicking retry re-imports module and succeeds
    retryBtn.onclick();
    await new Promise(resolve=>setTimeout(resolve,0));
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(importAttempts,2,'retry should trigger a fresh dynamic import');
    assert.ok(api.getState().mapController,'mapController should be initialized after retry');
    assert.equal(ensureCalls,1);
    assert.equal(drawCalls,1);
  }finally{
    globalThis.document=prevDoc;
  }
});
