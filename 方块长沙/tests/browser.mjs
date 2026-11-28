import {createRequire} from 'node:module';
import {mkdir,writeFile,readFile,access} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const errors=[];
const evidence={startedAt:new Date().toISOString(),checks:[],errors};
const viewport={width:1280,height:800};
const storageKey='block-changsha-progress-v1';
function observe(page){
 page.setDefaultTimeout(45000);
 page.on('pageerror',e=>errors.push({kind:'pageerror',text:e.message}));
 page.on('console',m=>{if(m.type()==='error')errors.push({kind:'console',text:m.text()});});
 page.on('response',r=>{if(r.status()>=400)errors.push({kind:'http',status:r.status(),url:r.url()});});
}
await mkdir('build/validation',{recursive:true});
await access('dist/build-info.json');
const socket=createServer();
socket.listen(0,'127.0.0.1');
await once(socket,'listening');
const port=socket.address().port;
await new Promise((resolve,reject)=>socket.close(e=>e?reject(e):resolve()));
const preview=spawn(process.execPath,['scripts/serve.mjs','dist'],{
 env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','inherit'],windowsHide:true,
});
const previewExit=once(preview,'exit');
const baseUrl='http://127.0.0.1:'+port;
let browser,page;
const watchdog=setTimeout(()=>{
 console.error('Browser QA deadline exceeded');
 preview.kill();
 void browser?.close();
},720000);
const interrupt=()=>{preview.kill();void browser?.close();process.exitCode=130;};
process.once('SIGINT',interrupt);
try{
 await Promise.race([once(preview.stdout,'data'),previewExit.then(()=>{throw Error('dist preview exited');})]);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,
   args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
 page=await browser.newPage({viewport,deviceScaleFactor:1});
 observe(page);
 const close=id=>page.locator(`[data-close="${id}"]`).click();
 const readSave=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),storageKey);
 const state=()=>page.evaluate(()=>window.__game.world.getState());
 const observeBell=()=>page.evaluate(()=>{
  const world=window.__game.world,ring=world.ringBikeBell;
  world.ringBikeBell=()=>{
   const accepted=ring();
   window.qaBell=accepted;
   if(accepted)window.qaBellAt=performance.now();
   return accepted;
  };
 });
 const move=async condition=>{
  await page.keyboard.down('w');
  try{await page.waitForFunction(condition);}finally{await page.keyboard.up('w');}
 };
 const boot=async target=>{
  await target.waitForFunction(()=>window.__game,{timeout:120000});
  await target.locator('#welcome').waitFor({timeout:120000});
 };
 await page.goto(baseUrl,{waitUntil:'domcontentloaded'});
 console.log('QA loading');
 await boot(page);
 evidence.webgl=await page.evaluate(()=>{
  const gl=document.querySelector('#world').getContext('webgl2');
  const ext=gl?.getExtension('WEBGL_debug_renderer_info');
  return gl&&{version:gl.getParameter(gl.VERSION),renderer:ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)};
 });
 assert.match(evidence.webgl?.version??'',/WebGL 2/);
 assert.deepEqual(errors,[]);
 await page.screenshot({path:'build/validation/welcome.png'});
 console.log('QA ready');
 assert.match(await page.locator('#start-button').textContent(),/开始探索/);
 await page.locator('#start-button').click();
 await page.keyboard.press('h');
 await page.locator('#help-panel').waitFor();
 assert.match(await page.locator('#help-panel').textContent(),/R \/ G.*骑行或下车.*车铃.*B \/.*漫游护照.*时间流逝/s);
 await close('help-panel');
 const before=await state();
 await page.evaluate(distance=>window.qaWalkStart=distance,before.distanceWalked);
 await move(()=>window.__game.world.getState().distanceWalked>window.qaWalkStart+.6);
 const after=await state();
 evidence.checks.push({name:'keyboard-walk',before,after,passed:after.distanceWalked>before.distanceWalked+.5});
 assert.ok(after.distanceWalked>before.distanceWalked+.5,'键盘行走没有发生有效位移');
 await page.screenshot({path:'build/validation/walking.png'});
 console.log('QA keyboard walk passed');
 await page.waitForFunction(()=>{const {x,z}=window.__game.world.getState().velocity;return Math.hypot(x,z)<.35;});
 await page.keyboard.press('r');
 await page.waitForFunction(()=>window.__game.world.getState().mobility.mode==='ride');
 await move(()=>window.__game.world.getState().mobility.distanceRidden>.8);
 await observeBell();
 await page.keyboard.press('g');
 await page.waitForFunction(()=>window.qaBell===true);
 await page.keyboard.press('r');
 await page.waitForFunction(()=>window.__game.world.getState().mobility.mode==='walk');
 evidence.checks.push({name:'ride-pedal-bell-dismount',passed:true,distance:(await state()).mobility.distanceRidden});

 await page.locator('#settings-button').click();
 await page.locator('#time-flow').check();
 assert.equal((await readSave()).clockV1.playing,true);
 await page.locator('#time-flow').uncheck();
 assert.equal((await readSave()).clockV1.playing,false);
 await page.locator('#time-hour').evaluate(control=>{
  control.value='1140';control.dispatchEvent(new Event('input',{bubbles:true}));
 });
 assert.equal((await state()).clock.hour,19);
 assert.notEqual((await readSave()).clockV1.hour,19);
 await page.locator('#time-hour').dispatchEvent('change');
 assert.deepEqual((await readSave()).clockV1,{kind:'clock',hour:19,playing:false});
 await page.locator('#time-flow').check();
 assert.equal((await readSave()).clockV1.playing,true);
 await close('settings-panel');
 evidence.checks.push({name:'clock-immediate-save',passed:true});

 await page.keyboard.press('b');
 await page.locator('#journey-panel').waitFor();
 const themeButtons=page.locator('#passport-itineraries [data-passport="start"]');
 const themes=await themeButtons.evaluateAll(buttons=>buttons.map(b=>b.dataset.value));
 assert.deepEqual(themes,['orange-isle','yuelu-mountain','yanghu-wetland','houhu-art-park','old-town','xiangjiang-night','yanghu-houhu-ride','xiangjiang-culture']);
 const planned=[];
 for(const theme of themes){
  await themeButtons.and(page.locator(`[data-value="${theme}"]`)).click();
  await page.locator('#passport-itineraries [data-passport="go"]').click();
  await page.waitForFunction(()=>{
   const button=document.querySelector('#auto-walk');
   return !button.disabled;
  },null,{timeout:150000});
  const route=await page.evaluate(()=>{
   const r=window.__game.route;
   return r&&{points:r.points.length,distance:r.distance,itineraryStopKey:r.itineraryStopKey,
    pointsFinite:r.points.every(p=>[p.x,p.y,p.z].every(Number.isFinite)),
    roadSegments:r.segments?.filter(s=>s.network==='road'&&s.sourceEdge!=null).length??0};
  });
  assert.ok(route?.itineraryStopKey?.startsWith(theme+':'),`${theme}: ${await page.locator('#route-phase').textContent()}`);
  assert.ok(route.distance>0&&route.points>2&&route.pointsFinite&&route.roadSegments>0,JSON.stringify(route));
  planned.push(route);
  console.log('QA source-road route',theme,route.roadSegments);
  if(theme==='yanghu-houhu-ride'){
   const returnPosition=await state();
   await page.evaluate(()=>window.__game.setManualSimulation(true));
   const station=await page.evaluate(async ()=>{
    const game=window.__game;
    const {CITY_ITINERARIES}=await import('/src/itineraries.mjs');
    const stop=CITY_ITINERARIES.find(t=>t.id==='yanghu-houhu-ride').stops[0];
    // The adjacent source-road node gives a straight approach to this station.
    const adjacent=game.graph.nodes.get(10185630759);
    const {x,z}=stop.destination.world,yaw=Math.atan2(x-adjacent.x,adjacent.z-z);
    const start={x:(x+adjacent.x)/2,z:(z+adjacent.z)/2,yaw};
    return {stop,restored:await game.world.restore(start)};
   });
   assert.equal(station.restored,true);
   await page.locator('#journey-panel').waitFor({state:'hidden'});
   assert.equal(await page.evaluate(p=>window.__game.world.getScenicArrival(p),station.stop.destination),null);
   await page.keyboard.press('r');
   assert.equal((await state()).mobility.mode,'ride');
   const arrival=await page.evaluate(destination=>{
    const {world}=window.__game;
    let reached=null;
    for(let step=0;step<120;step++){
     world.update(.05,{forward:1},false);
     if((reached=world.getScenicArrival(destination))||world.getState().mobility.stopReason)break;
    }
    world.stopMovement();
    return {reached,mobility:world.getState().mobility};
   },station.stop.destination);
   assert.equal(arrival.reached?.anchorId,station.stop.key,JSON.stringify(arrival));
   assert.ok(arrival.mobility.mode==='ride'&&arrival.mobility.distanceRidden>5);
   await page.waitForFunction(()=>window.__game.route===null);
   await page.locator('#route-card').waitFor({state:'hidden'});
   const savedArrival=await readSave();
   const receipts=savedArrival.journey.explorationV1.active.receipts;
   assert.deepEqual(Object.keys(receipts),[station.stop.key]);
   assert.deepEqual(receipts[station.stop.key],{stopKey:station.stop.key,...arrival.reached,at:receipts[station.stop.key].at});
   assert.ok(Number.isFinite(Date.parse(receipts[station.stop.key].at)));
   assert.equal(savedArrival.routeItineraryStopKey,null);
   await page.evaluate(()=>window.__game.setManualSimulation(false));
   assert.equal(await page.evaluate(p=>window.__game.world.restore(p),returnPosition),true);
   evidence.checks.push({name:'ride-itinerary-arrival',passed:true,receipts});
  }
  if(!await page.locator('#journey-panel').isVisible())await page.keyboard.press('b');
  await page.locator('#passport-itineraries [data-passport="end"]').click();
 }
 evidence.checks.push({name:'passport-network-route',passed:true,themes,planned});
 await close('journey-panel');
 console.log('QA passport route passed');

 await page.locator('#map-button').click();
 await page.locator('#map-panel').waitFor();
 assert.equal(await page.locator('#map-panel').isVisible(),true);
 await page.locator('#poi-search').fill('杜甫');await page.locator('.poi-row').first().waitFor();
 await page.screenshot({path:'build/validation/city-map.png'});
 console.log('QA map passed');
 evidence.checks.push({name:'map-search',passed:true});
 await close('map-panel');
 await page.keyboard.press('c');await page.locator('#shutter').click();
 await page.waitForFunction(()=>window.__game.photo?.size>1000,{timeout:30000});
 const photo=await page.evaluate(()=>({type:window.__game.photo.type,size:window.__game.photo.size}));
 assert.equal(photo.type,'image/png');
 await page.locator('#save-photo').click();
 await page.waitForFunction(()=>document.querySelector('#save-photo').textContent==='已存入相册');
 assert.equal(await page.locator('#save-photo').textContent(),'已存入相册');
 await page.screenshot({path:'build/validation/photo-preview.png'});
 const downloading=page.waitForEvent('download');await page.locator('#download-photo').click();
 const downloaded=await downloading;await downloaded.saveAs('build/validation/photo.png');
 const png=await readFile('build/validation/photo.png');assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(png.readUInt32BE(16),1920);assert.equal(png.readUInt32BE(20),1080);
 evidence.checks.push({name:'photo-download',passed:true,width:1920,height:1080,bytes:png.length});
 console.log('QA photo passed');
 evidence.checks.push({name:'photo-png-and-indexeddb',passed:true,...photo});
 await close('photo-preview');await page.locator('#exit-photo').click();
 await page.keyboard.press('p');await page.locator('.album-item').first().waitFor({state:'visible'});assert.equal(await page.locator('.album-item').count(),1);
 await close('album-panel');
 await page.locator('#settings-button').click();await page.locator('#save-progress').click();
 const stored=await readSave();
 assert.ok(stored.distanceWalked>.5);await page.reload({waitUntil:'domcontentloaded'});await boot(page);
 const savedOnReload=await readSave();
 await page.locator('#continue-button').click();
 await page.locator('#welcome').waitFor({state:'hidden'});
 const restored=await state();
 assert.ok(Math.hypot(restored.x-stored.x,restored.z-stored.z)<1);
 assert.equal(restored.mobility.mode,'walk');
 assert.equal(restored.clock.kind,'clock');
 assert.equal(restored.clock.playing,true);
 assert.ok(Math.abs(restored.clock.hour-savedOnReload.clockV1.hour)<.15);
 evidence.checks.push({name:'progress-reload',passed:true,stored:{x:stored.x,z:stored.z},restored:{x:restored.x,z:restored.z,mobility:restored.mobility.mode,clock:restored.clock}});

 const legacy=await browser.newPage({viewport,deviceScaleFactor:1});
 observe(legacy);
 await legacy.addInitScript(({key,save})=>localStorage.setItem(key,JSON.stringify(save)),{key:storageKey,
  save:{x:stored.x,y:stored.y,z:stored.z,distanceWalked:stored.distanceWalked,time:'night',visited:[]}});
 await legacy.goto(baseUrl,{waitUntil:'domcontentloaded'});await boot(legacy);
 await legacy.locator('#continue-button').click();await legacy.locator('#welcome').waitFor({state:'hidden',timeout:120000});
 const old=await legacy.evaluate(()=>window.__game.world.getState());
 assert.ok(Math.hypot(old.x-stored.x,old.z-stored.z)<1);
 assert.equal(old.mobility.mode,'walk');
 assert.deepEqual([old.clock.kind,old.clock.hour,old.clock.playing],['preset',21,false]);
 await legacy.close();
 evidence.checks.push({name:'legacy-progress-reload',passed:true});

 evidence.performance=await page.evaluate(async()=>{
  const frame=()=>new Promise(requestAnimationFrame);
  let previous=await frame();
  const samples=[];
  for(let i=0;i<45;i++){
   const now=await frame();
   samples.push(now-previous);
   previous=now;
  }
  samples.sort((a,b)=>a-b);
  return {samples:samples.length,p95FrameMs:samples[Math.ceil(.95*samples.length)-1],
   renderCalls:window.__game.world.getSceneEvidence().renderCalls};
 });
 assert.ok(Number.isFinite(evidence.performance.p95FrameMs)&&evidence.performance.p95FrameMs>0);
 assert.ok(Number.isInteger(evidence.performance.renderCalls)&&evidence.performance.renderCalls>0);
 evidence.final=await state();
 assert.ok(evidence.final.npcCount>0,'真实道路附近未出现路人');
 for(const [name,sourceKey] of [['贾谊故居','way/1561869870'],['航务局旧址','way/1527129546']]){
  const approach=await page.evaluate(async key=>{
   const {world}=window.__game;
   const {CITY_ITINERARIES}=await import('/src/itineraries.mjs');
   const stop=CITY_ITINERARIES.flatMap(t=>t.stops).find(s=>
    s.poiId===(key==='way/1561869870'?'cs-prd-94383b3f5e':'osm-way-1527129546'));
   return world.restore(stop.destination.world);
  },sourceKey);
  assert.equal(approach,true);
  await page.keyboard.press('e');
  await page.locator('#place-panel').waitFor();
  assert.equal(await page.locator('#place-title').textContent(),name);
  assert.match(await page.locator('#place-basis').textContent(),/OSM.*估算/);
  assert.ok((await page.locator('#place-description').textContent()).length>10);
  await close('place-panel');
 }
 evidence.checks.push({name:'historic-memorial-guides',passed:true,places:2});

 await observeBell();
 const mountAndRing=async ()=>{
  await page.keyboard.press('r');
  assert.equal((await state()).mobility.mode,'ride',JSON.stringify(await page.evaluate(()=>window.__game.world.inspectBikeSite())));
  await page.waitForFunction(()=>window.qaBellAt==null||performance.now()-window.qaBellAt>=450);
  await page.evaluate(()=>{window.qaBell=null;});
  await page.keyboard.press('g');
  assert.equal(await page.evaluate(()=>window.qaBell),true);
 };
 // Keep the bridge regression independent of surveyed-road slopes and ramp
 // geometry. Only this browser's response changes, for an unused tile.
 const bridgeTile=await page.evaluate(()=>window.__game.manifest.chunks['0_0']);
 assert.equal(typeof bridgeTile,'string');
 const bridgeWater={id:'qa-stream',kind:'water',polygon:[[500,509],[524,509],[524,515],[500,515]],
  surface:{mode:'level',level:10}};
 const bridgeChunk={key:'0_0',ix:0,iz:0,terrain:{size:1024,resolution:17,heights:Array(289).fill(12)},
  roads:[{id:'qa-cycle-bridge',kind:'cycleway',width:4,points:[[512,12,480],[512,12,544]],
   walkable:true,bridge:true,layer:1,elevationMode:'elevated'}],water:[bridgeWater]};
 const bridgeUrl=new URL(bridgeTile,baseUrl).href;
 let bridgeLoads=0;
 await page.route(bridgeUrl,route=>{
  bridgeLoads++;
  return route.fulfill({json:bridgeChunk});
 });
 const bridge=await page.evaluate(async water=>{
  const {regionContains}=await import('/src/surface-openings.mjs');
  const waterAt=({x,z})=>regionContains(water,x,z)?water:null;
  const banks=[{x:512,z:501},{x:512,z:523}];
  window.qaBridgeWaterAt=p=>waterAt(p);
  return {banks,waterAtBanks:banks.map(p=>Boolean(waterAt(p))),waterAtMiddle:Boolean(waterAt({x:512,z:512}))};
 },bridgeWater);
 assert.deepEqual(bridge.waterAtBanks,[false,false]);
 assert.equal(bridge.waterAtMiddle,true);
 await page.evaluate(()=>window.__game.setManualSimulation(true));
 const crossings=[];
 for(const [from,to] of [bridge.banks,[...bridge.banks].reverse()]){
  const distance=Math.hypot(to.x-from.x,to.z-from.z),yaw=Math.atan2(to.x-from.x,from.z-to.z);
  assert.equal(await page.evaluate(p=>window.__game.world.restore(p),{...from,yaw}),true);
  assert.ok(bridgeLoads>0);
  await mountAndRing();
  let sample, deck=null;
  for(let batch=0;batch<18;batch++){
   sample=await page.evaluate(async ({from,to,distance,needDeck})=>{
    const {world}=window.__game,{waterHeightAt}=await import('/src/water-bodies.mjs');
    let state,progress,deck=null;
    for(let step=0;step<16;step++){
     world.update(.05,{forward:1},false);
     state=world.getState();
     progress=((state.x-from.x)*(to.x-from.x)+(state.z-from.z)*(to.z-from.z))/distance;
     if(needDeck&&!deck){
      const water=window.qaBridgeWaterAt(state);
      if(water)deck={support:world.getStandingSupport(state),clearance:state.y-waterHeightAt(water,state.x,state.z),
       ground:world.getRenderGroundContacts({includePlayer:true}).find(contact=>contact.name==='player')?.delta};
     }
     if(progress>=distance||state.mobility.stopReason&&state.mobility.speed===0)break;
    }
    return {progress,deck,wet:Boolean(window.qaBridgeWaterAt(state)),mobility:state.mobility};
   },{from,to,distance,needDeck:!deck});
   deck??=sample.deck;
   if(sample.progress>=distance||sample.mobility.stopReason&&sample.mobility.speed===0)break;
  }
  assert.ok(sample.progress>=distance&&!sample.wet&&sample.mobility.mode==='ride',JSON.stringify(sample));
  assert.ok(deck?.support&&deck.clearance>.03&&Math.abs(deck.ground)<.2,JSON.stringify(deck));
  crossings.push({meters:sample.mobility.distanceRidden,deck});
 }
 await page.unroute(bridgeUrl);
 evidence.checks.push({name:'ride-bridge-both-directions',passed:true,fixture:'qa-cycle-bridge',crossings});
 await page.evaluate(()=>window.__game.setManualSimulation(false));
 assert.deepEqual(errors,[]);
 evidence.passed=true;
 console.log(JSON.stringify({webgl:evidence.webgl,performance:evidence.performance,themes:themes.length,
  reload:true,legacy:true,errors:errors.length},null,2));
}catch(e){evidence.passed=false;evidence.failure=e.stack;await page?.screenshot({path:'build/validation/failure.png',timeout:10000}).catch(()=>{});throw e;}
finally{
 clearTimeout(watchdog);process.removeListener('SIGINT',interrupt);
 preview.kill();
 await Promise.all([previewExit,browser?.close()]);
 evidence.finishedAt=new Date().toISOString();
 await writeFile('build/validation/browser-check.json',JSON.stringify(evidence,null,2));
}
