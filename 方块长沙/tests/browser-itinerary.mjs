import {createRequire} from 'node:module';
import {access,mkdtemp,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import assert from 'node:assert/strict';
import {PHOTO_LOOKOUTS} from '../src/city-experience.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const errors=[];
const evidence={startedAt:new Date().toISOString(),checks:[],errors};
const gpuFlags=process.env.BROWSER_QA_NATIVE_GPU==='1'
 ?['--use-gl=angle','--use-angle=d3d11','--disable-software-rasterizer']
 :['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
const browserOptions={headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,
 args:[...gpuFlags,'--enable-webgl','--ignore-gpu-blocklist']};
const storageKey='block-changsha-progress-v1';
async function readAlbum({includeBytes=false}={}){
 const request=indexedDB.open('block-changsha-album');
 const db=await new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
 try{
  const tx=db.transaction(['photos','photoStamps'],'readonly');
  const photos=tx.objectStore('photos').getAll(),stamps=tx.objectStore('photoStamps').getAll();
  await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
  const result=await Promise.all(photos.result.map(async ({blob,...photo})=>({
   ...photo,...(includeBytes?{bytes:Array.from(new Uint8Array(await blob.arrayBuffer()))}:{}),
  })));
  return {version:db.version,photos:result,stamps:stamps.result};
 }finally{db.close();}
}
function observe(page){
 page.setDefaultTimeout(45000);
 page.on('pageerror',e=>errors.push({kind:'pageerror',text:e.message}));
 page.on('console',m=>{if(m.type()==='error')errors.push({kind:'console',text:m.text()});});
 page.on('response',r=>{if(r.status()>=400)errors.push({kind:'http',status:r.status(),url:r.url()});});
}
function readMapPixels(page){
 return page.locator('#mini-map').evaluate(canvas=>{
  const {width:size}=canvas,{data}=canvas.getContext('2d').getImageData(0,0,size,size);
  const marker=[];
  let route=0;
  for(let i=0;i<data.length;i+=4){
   const [r,g,b]=data.subarray(i,i+3);
   if(r===116&&g===25&&b===150)marker.push([i/4%size,Math.floor(i/4/size)]);
   if(r===166&&g===68&&b===40)route++;
  }
  return {size,marker,route};
 });
}
async function checkCrossDistrictTrip(baseUrl){
 const started=performance.now();
 const profile=await mkdtemp(join(tmpdir(),'block-changsha-trip-'));
 const photoProfile=await mkdtemp(join(tmpdir(),'block-changsha-stamps-'));
 const fastTravelProfile=await mkdtemp(join(tmpdir(),'block-changsha-fast-travel-'));
 const id='xiangjiang-night',goal=PHOTO_LOOKOUTS.find(photo=>photo.id==='photo:taiping-north-gate');
 let page,result;
 const open=async (button,dir=profile,beforeStart)=>{
  tripContext=await chromium.launchPersistentContext(dir,{
   ...browserOptions,viewport:{width:640,height:480},deviceScaleFactor:1,
  });
  page=tripContext.pages()[0]??await tripContext.newPage();
  observe(page);
  await page.addInitScript(()=>{
   localStorage.setItem('block-changsha-quality','low');
   window.completionAnnouncements=[];
   document.addEventListener('DOMContentLoaded',()=>{
    const region=document.querySelector('#completion-announcement');
    new MutationObserver(()=>window.completionAnnouncements.push(region.textContent))
      .observe(region,{childList:true,characterData:true,subtree:true});
   });
  });
  await page.goto(new URL('?debug=1',baseUrl).href,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__game,{timeout:120000});
  await page.locator('#welcome').waitFor({timeout:120000});
  const webgl=await page.locator('#world').evaluate(canvas=>{
   const gl=canvas.getContext('webgl2');
   return gl?.getParameter(gl.VERSION);
  });
  assert.match(webgl??'',/WebGL 2/);
  await page.evaluate(()=>window.__game.setManualSimulation(true));
  await beforeStart?.();
  await page.locator(button).click();
  if(await page.locator('#character-editor:not([hidden])').count()){
   await page.locator('#character-confirm').click();
  }
  await page.locator('#welcome').waitFor({state:'hidden'});
 };
 const state=()=>page.evaluate(()=>window.__game.world.getState());
 const save=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),storageKey);
 const savedDiscoveries=async()=>(await save())?.journey?.discoveries??{};
 const passport=action=>page.locator(`#passport-itineraries [data-passport="${action}"]`);
 const statuses=()=>page.locator('#passport-itineraries ol li small').allTextContents();
 const close=id=>page.locator(`[data-close="${id}"]`).click();
 const announcements=()=>page.evaluate(()=>window.completionAnnouncements);
 const card=()=>page.locator('#completion-card');
 const receipt=id=>page.locator(`#passport-receipts [data-completion="${id}"]`);
 const fits=async(width,height)=>{
  const cdp=await tripContext.newCDPSession(page);
  try{
   await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true});
   await page.setViewportSize({width,height});
   await page.locator('body[data-touch]').waitFor({state:'attached'});
   const {x,y,width:w,height:h}=await card().boundingBox();
   assert.ok(x>=0&&y>=0&&x+w<=width&&y+h<=height,JSON.stringify({x,y,w,h,width,height}));
  }finally{
   await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:false});
   await cdp.detach();
   await page.setViewportSize({width:640,height:480});
  }
 };
 const routeKey=key=>page.waitForFunction(key=>window.__game.route?.itineraryStopKey===key,key,{timeout:90000});
 const walkRoute=async (name,{start=async()=>{
  if(!(await state()).autoWalk)await page.locator('#auto-walk').press('Enter');
 }}={})=>{
  await start();
  const deadline=performance.now()+150000;
  let movement;
  do{
   movement=await page.evaluate(()=>{
    const {world}=window.__game;
    // Advance ordinary movement in bounded batches, yielding to streaming and HUD ticks.
    for(let batch=0;batch<8;batch++){
     const state=world.getState();
     if(!state.autoWalk||state.blocked?.code==='incomplete-body-support')break;
     for(let step=0;step<10;step++)world.update(.1,{},false);
    }
    const {x,y,z,autoWalk,routeIndex,blocked,distanceWalked}=world.getState();
    return {x,y,z,autoWalk,routeIndex,blocked,distanceWalked};
   });
   assert.notEqual(movement.blocked?.code,'incomplete-body-support',JSON.stringify(movement));
  }while(movement.autoWalk&&performance.now()<deadline);
  assert.ok(!movement.autoWalk,`${name}: movement deadline ${JSON.stringify(movement)}`);
  return movement;
 };
 const takeLookoutPhoto=async({complete=false}={})=>{
  await close('journey-panel');
  const pose={x:-3302.765689355654,z:136.8773735260055,pitch:.1651486774};
  let plan;
  for(let attempt=0;attempt<3;attempt++){
   await page.waitForFunction(()=>!window.__game.world.getState().loading);
   plan=await page.evaluate(async target=>{
    const {world,graph}=window.__game;
    try{
     const route=await world.planWalkingRoute(graph,target);
     if(route.reachable){
      // Navigation snaps to a source road. Walk the remaining metres to the
      // actual photo pose, using the same body trace as a scenic arrival.
      const end=route.points.at(-1),approach=world.traceWalk(end,target,{body:true});
      if(!approach.allowed)return {reachable:false,reason:approach.reason};
      const remaining=Math.hypot(end.x-approach.last.x,end.y-approach.last.y,end.z-approach.last.z);
      if(remaining>1e-6){
       route.points.push(approach.last);
       route.distance+=remaining;
      }
      world.setRoute(route);
     }
     return {reachable:route.reachable,reason:route.reason,distance:route.distance};
    }catch(error){
     if(error.message!=='navigation-environment-changed')throw error;
     return {reachable:false,reason:error.message};
    }
   },{x:pose.x,z:pose.z});
   if(plan.reason!=='navigation-environment-changed')break;
  }
  assert.ok(plan.reachable,JSON.stringify(plan));
  console.log('QA cross-district walking',goal.title,Math.round(plan.distance),'m');
  const end=await walkRoute(goal.title,{start:()=>page.evaluate(()=>window.__game.world.setAutoWalk(true))});
  assert.equal(end.blocked,null,`${goal.title}: ${JSON.stringify(end)}`);
  assert.ok(Math.hypot(end.x-pose.x,end.z-pose.z)<.05,JSON.stringify(end));
  await page.keyboard.press('c');
  await page.evaluate(({target,pitch})=>{
   const {world}=window.__game;
   const {x,z,photoAim}=world.getState();
   const yaw=Math.atan2(target.x-x,z-target.z);
   world.update(0,{yawDelta:yaw-photoAim.yaw,pitchDelta:pitch-photoAim.pitch},false);
  },{target:goal.world,pitch:pose.pitch});
  await page.locator('#shutter').click();
  await page.locator('#photo-preview').waitFor();
  await page.locator('#save-photo').click();
  await page.waitForFunction(()=>document.querySelector('#save-photo').textContent==='已存入相册');
  if(complete){
   await card().waitFor();
   assert.match(await card().textContent(),/地标留影集齐了.*5\/5/s);
   assert.deepEqual(await announcements(),['地标留影集齐了 · 已收集 5/5 枚地标留影朱印']);
   await fits(844,390);
   await page.keyboard.press('Escape');
   assert.equal(await card().isHidden(),true);
   assert.equal(await page.locator('#photo-preview').isVisible(),true);
   // Shoot and save a sixth photo at the same lookout.
   await close('photo-preview');
   await page.locator('#shutter').click();
   await page.locator('#save-photo').click();
   await page.waitForFunction(()=>document.querySelector('#save-photo').textContent==='已存入相册');
   assert.equal(await card().isHidden(),true);
   assert.equal((await announcements()).length,1);
  }
  await close('photo-preview');
  await page.locator('#exit-photo').click();
  await page.evaluate(()=>window.__game.world.setRoute(null));
  await page.keyboard.press('b');
 };
 const originalPhoto=async()=>{
  const {version,photos,stamps}=await page.evaluate(readAlbum,{includeBytes:true});
  assert.equal(version,2);
  assert.equal(photos.length,1);
  const [{bytes,...photo}]=photos;
  assert.ok(goal.objectIds.every(id=>photo.visibleSubjects.some(s=>s.objectId===id&&s.visibleSamples>0)));
  assert.deepEqual(stamps,[{id:goal.id,photoId:photo.id}]);
  const png=Buffer.from(bytes);
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1920,1080]);
  return {photo,stamps,png,sha256:createHash('sha256').update(png).digest('hex')};
 };
 try{
  await open('#start-button',fastTravelProfile);
  assert.equal(await page.evaluate(()=>localStorage.getItem('block-changsha-guide-audio-v1')),null);
  await page.locator('#settings-button').click();
  assert.equal(await page.locator('#guide-autoplay-button').getAttribute('aria-checked'),'false');
  await close('settings-panel');
  assert.equal(await page.locator('#first-photo-hint').count(),0);
  await page.locator('#map-button').click();
  await page.locator('#poi-search').fill('杜甫江阁');
  await page.locator('#poi-list .poi-row').filter({hasText:'杜甫江阁'}).first().click();
  const arrivalId='cs-prd-8fd28c3acb';
  const guideRequests=[];
  page.on('request',request=>{
   if(new URL(request.url()).pathname.startsWith('/assets/audio/guides'))guideRequests.push(request.url());
  });
  assert.match(await page.locator('#poi-count').textContent(),/当前地图显示 \d+ 处 · \d+ 处可在地图查看/);
  const fast=page.locator('#poi-detail [data-action="quick-travel"]');
  const beforeFast=await state();
  const beforeDiscoveries=await savedDiscoveries();
  await page.evaluate(()=>{
   const {world}=window.__game,original=world.quickTravelTo;
   world.quickTravelTo=async ()=>{
    world.quickTravelTo=original;
    return {ok:false,reason:'unsafe-landing'};
   };
  });
  await fast.click();
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('无法安全抵达'));
  const failedFast=await state(),discoveries=await savedDiscoveries();
  assert.deepEqual([failedFast.x,failedFast.y,failedFast.z],[beforeFast.x,beforeFast.y,beforeFast.z]);
  assert.deepEqual(discoveries,beforeDiscoveries);
  await fast.click();
  await page.locator('#map-panel').waitFor({state:'hidden'});
  const afterFast=await state();
  assert.ok(Math.hypot(afterFast.x-beforeFast.x,afterFast.z-beforeFast.z)>10);
  assert.equal(afterFast.distanceWalked,beforeFast.distanceWalked);
  assert.equal(afterFast.mobility.distanceRidden,beforeFast.mobility.distanceRidden);
  const discoveriesAfterTravel={...await savedDiscoveries()};
  // A slow browser can already complete the ordinary dwell-based discovery
  // before Playwright resumes after the panel closes.
  if(!Object.hasOwn(discoveries,arrivalId))delete discoveriesAfterTravel[arrivalId];
  assert.deepEqual(discoveriesAfterTravel,discoveries);
  evidence.checks.push({name:'fast-travel-atomic-and-distance-neutral',passed:true});
  await page.waitForFunction(id=>{
   const game=window.__game;
   return game.world.getState().arrivals.some(arrival=>arrival.poiId===id)
    &&Boolean(game.audioGuidesV2?.byId?.[id]?.chapters?.primary?.audioPath);
  },arrivalId);
  await page.waitForFunction(({key,id})=>JSON.parse(localStorage.getItem(key))?.visited?.includes(id),
   {key:storageKey,id:arrivalId});
  assert.deepEqual(await page.evaluate(()=>{
   const {audio}=window.__game;
   return {autoPlay:audio.guidePreferences().autoPlay,status:audio.guideState().status,id:audio.guideState().id};
  }),{autoPlay:false,status:'idle',id:null});
  assert.deepEqual(guideRequests,[]);
  evidence.checks.push({name:'fresh-guide-default-keeps-audio-idle-on-arrival',passed:true});
  console.log('PASS: fresh profile arrived at Dufu Pavilion without an automatic guide audio request');
  await tripContext.close();
  tripContext=null;
  await open('#start-button');

  const trip=await page.evaluate(async id=>{
   const {CITY_ITINERARIES}=await import('/src/itineraries.mjs');
   const trip=CITY_ITINERARIES.find(t=>t.id===id);
   return {...trip,districts:trip.stops.map(s=>window.__game.pois.find(p=>p.id===s.poiId)?.district)};
  },id);
  assert.deepEqual([...new Set(trip.districts)],['天心区','岳麓区']);
  const keys=trip.stops.map(s=>s.key);
  // Start on the adjacent source-road node. Every subsequent move is simulated.
  assert.equal(await page.evaluate(async ()=>{
   const game=window.__game;
   await game.ensureGraph();
   const {x,z}=game.graph.nodes.get(13918322094);
   return game.world.restore({x,z});
  }),true);
  await page.keyboard.press('b');
  await page.evaluate(()=>{
   const {world}=window.__game,original=world.planPlaceRoute;
   world.planPlaceRoute=async (...args)=>{
    const result=await original(...args);
    if(!args[1].itineraryStopKey)return result;
    if(!result.reachable)throw Error('Expected a viable delayed passport route');
    world.planPlaceRoute=original;
    const gate=Promise.withResolvers();
    window.qaReleaseRoute=gate.resolve;
    await gate.promise;
    return result;
   };
  });
  await passport('start').and(page.locator(`[data-value="${id}"]`)).click();
  await passport('go').click();
  await page.waitForFunction(()=>window.qaReleaseRoute,null,{timeout:90000});
  await close('journey-panel');
  const ordinary=await page.evaluate(async destination=>{
   const result=await window.__game.planRoute(destination);
   return {reachable:result?.reachable,reason:result?.reason,message:document.querySelector('#toast').textContent};
  },trip.stops[0].destination);
  assert.equal(ordinary.reachable,true,JSON.stringify(ordinary));
  const ordinaryId=await page.evaluate(async ()=>{
   const id=window.__game.route.poiId;
   window.qaReleaseRoute();
   await new Promise(requestAnimationFrame);
   if(window.__game.route.poiId!==id||window.__game.route.itineraryStopKey)throw Error('Obsolete passport route applied');
   return id;
  });
  assert.equal((await save()).routePoiId,ordinaryId);
  assert.equal((await save()).journey.explorationV1.active.paused,true);
  assert.deepEqual((await save()).journey.explorationV1.active.receipts,{});
  await page.locator('#cancel-route').click();
  await page.keyboard.press('b');
  evidence.checks.push({name:'passport-to-map-stale-result',passed:true,staleBackfills:0});
  let photoEvidence;
  for(const [index,stop] of trip.stops.entries()){
   assert.equal(await page.evaluate(destination=>window.__game.world.getScenicArrival(destination),stop.destination),null);
   const departure=(await state()).distanceWalked;
   let arrival;
   for(let attempt=1;attempt<=3;attempt++){
    if(index===3&&attempt===1)await close('journey-panel');
    else await passport('go').click();
    await page.waitForFunction(key=>window.__game.route?.itineraryStopKey===key,stop.key,{timeout:90000});
    await page.locator('#journey-panel').waitFor({state:'hidden'});
    if(!(index===3&&attempt===1))assert.equal((await state()).autoWalk,true,'前往本站应直接开始行走');
    const route=await page.evaluate(()=>{
     const {route,world}=window.__game,{x,z}=world.getState(),destination=route.destination.world;
     return {reachable:route.reachable,distance:route.distance,
      offMap:Math.max(Math.abs(x-destination.x),Math.abs(z-destination.z))>220,
      sourceRoad:route.segments.some(s=>s.network==='road'&&s.sourceEdge!=null)};
    });
    assert.ok(route.reachable&&route.distance>0&&route.sourceRoad,JSON.stringify(route));
    if(index===0&&attempt===1){
     const before=await page.locator('#route-distance').textContent();
     await page.evaluate(()=>{for(let i=0;i<20;i++)window.__game.world.update(.1,{},false);});
     await page.waitForFunction(text=>document.querySelector('#route-distance').textContent!==text,before);
    }
    const pixels=await readMapPixels(page);
    assert.ok(pixels.marker.length>0,`${stop.name}: missing next-stop marker`);
    if(route.offMap){
     assert.ok(pixels.route>0);
     assert.equal(await page.locator('#mini-next-stop').textContent(),'下一站 · '+stop.name);
    }
    console.log('QA cross-district walking',stop.name,Math.round(route.distance),'m');
    arrival=await walkRoute(stop.name);
    if(!arrival.blocked||attempt===3)break;
    console.log('QA cross-district replan',stop.name,JSON.stringify(arrival.blocked));
    await page.keyboard.press('b');
   }
   assert.equal(arrival.blocked,null,`${stop.name}: ${JSON.stringify(arrival)}`);
   assert.ok(arrival.distanceWalked>departure+1);
   await page.waitForFunction(()=>window.__game.route===null);
   const progress=(await save()).journey.explorationV1;
   assert.deepEqual(Object.keys(progress.active.receipts),keys.slice(0,index+1));
   assert.deepEqual(progress.active.receipts[stop.key],{
    stopKey:stop.key,anchorId:stop.key,at:progress.active.receipts[stop.key].at,
    role:stop.role,sourceVersion:stop.sourceVersion,
   });
   assert.ok(Number.isFinite(Date.parse(progress.active.receipts[stop.key].at)));
   console.log('QA cross-district checked in',stop.name);
   await page.keyboard.press('b');
   assert.deepEqual(await statuses(),keys.map((_,i)=>i<=index?'已到达':'待游览'));
   if(index===keys.length-1){
    assert.deepEqual(progress.completed[id]?.receipts,progress.active.receipts);
    assert.ok(['天心区','岳麓区'].every(district=>Number.isFinite(Date.parse(progress.crossings[district]))));
    assert.equal(await page.locator('#mini-next-stop').textContent(),'');
    assert.equal(await page.locator('#mini-next-stop').isHidden(),true);
    const {marker,route:line}=await readMapPixels(page);
    assert.deepEqual([marker.length,line],[0,0]);
    assert.equal(await page.locator('#completion-announcement').getAttribute('aria-live'),'polite');
    await card().waitFor();
    assert.match(await card().textContent(),/湘江夜景线.*4\/4/s);
    assert.match(await receipt(id).textContent(),/湘江夜景线.*4\/4/s);
    assert.deepEqual(await announcements(),['已完成：湘江夜景线 · 已打卡 4/4 站']);
    await fits(390,844);
    await page.locator('#dismiss-completion').click();
    assert.equal(await card().isHidden(),true);
    assert.equal(await page.locator('#journey-panel').isVisible(),true);
    await passport('end').click();
    assert.match(await passport('start').and(page.locator(`[data-value="${id}"]`)).textContent(),/已完成/);
    await passport('start').and(page.locator(`[data-value="${id}"]`)).click();
    assert.equal((await announcements()).length,1);
    assert.equal(await card().isHidden(),true);
    break;
   }
   await passport('next').click();
   assert.deepEqual(await statuses(),keys.map((_,i)=>i<=index?'已到达':i===index+1?'本站':'待游览'));
   if(index===2){
    await takeLookoutPhoto();
    const beforePhoto=await originalPhoto();
    await passport('go').click();
    await routeKey(keys[3]);
    await page.locator('#journey-panel').waitFor({state:'hidden'});
    await page.keyboard.press('b');
    const before=await save(),expectedStatuses=await statuses();
    assert.ok(before.distanceWalked>0&&before.journey.photoStamps.includes(goal.id));
    console.log('QA cross-district profile restart');
    await tripContext.close();
    tripContext=null;
    await open('#start-button');
    await page.waitForFunction(()=>!document.querySelector('#auto-walk').disabled,null,{timeout:150000});
    assert.equal(await page.evaluate(()=>window.__game.route?.itineraryStopKey),keys[3],await page.locator('#toast').textContent());
    assert.equal((await state()).autoWalk,false);
    const restored=await state();
    assert.equal(restored.distanceWalked,before.distanceWalked);
    assert.equal(restored.mobility.distanceRidden,before.mobility.distanceRidden);
    assert.ok(Math.hypot(restored.x-before.x,restored.z-before.z)<.01);
    await page.keyboard.press('p');
    await page.locator('.album-item').first().waitFor({state:'visible'});
    assert.equal(await page.locator('.album-item').count(),1);
    await page.locator('.album-open').click();
    await page.waitForFunction(()=>document.querySelector('#album-full-image').naturalWidth===1920);
    assert.equal(await page.locator('#album-full-image').evaluate(img=>img.naturalHeight),1080);
    await close('album-viewer');
    const afterPhoto=await originalPhoto();
    assert.ok(afterPhoto.png.equals(beforePhoto.png),'Recovered original PNG bytes differ');
    assert.equal(afterPhoto.sha256,beforePhoto.sha256);
    assert.deepEqual(afterPhoto.photo,beforePhoto.photo);
    assert.deepEqual(afterPhoto.stamps,beforePhoto.stamps);
    photoEvidence={bytes:afterPhoto.png.length,sha256:afterPhoto.sha256,stamp:goal.id};
    await close('album-panel');
    await page.keyboard.press('b');
    assert.deepEqual(await statuses(),expectedStatuses);
    assert.deepEqual(await page.locator('.photo-stamp-wall .visited').evaluateAll(nodes=>nodes.map(node=>node.dataset.photoStampId)),[goal.id]);
    await close('journey-panel');
    await page.locator('#settings-button').click();
    await page.locator('#save-progress').click();
    assert.deepEqual((await save()).journey.explorationV1,before.journey.explorationV1);
    await close('settings-panel');
    await page.keyboard.press('b');
    console.log('QA cross-district restored',JSON.stringify(photoEvidence));
   }
  }
  await tripContext.close();
  tripContext=null;
  await open('#start-button');
  await page.keyboard.press('b');
  assert.match(await receipt(id).textContent(),/湘江夜景线.*4\/4/s);
  assert.equal(await card().isHidden(),true);
  assert.deepEqual(await announcements(),[]);
  await tripContext.close();
  tripContext=null;
  await open('#start-button',photoProfile,async()=>{
   // Seed only the preceding four album transactions. The last stamp comes
   // from a real shot at the archway using the same route and camera flow.
   await page.evaluate(async goals=>{
    const {openPhotoAlbum,storeAlbumPhoto}=await import('/src/photo-album.mjs');
    const db=await openPhotoAlbum();
    try{
     const blob=await new Promise(resolve=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=1;canvas.toBlob(resolve);
     });
     for(const item of goals)await storeAlbumPhoto(db,{id:`fixture-${item.id}`,blob,
      visibleSubjects:item.objectIds.map(objectId=>({objectId,name:item.title,visibleSamples:1}))});
    }finally{db.close();}
   },PHOTO_LOOKOUTS.filter(item=>item.id!==goal.id));
  });
  await page.evaluate(()=>window.__game.ensureGraph());
  await page.keyboard.press('b');
  await takeLookoutPhoto({complete:true});
  assert.match(await receipt('photo').textContent(),/地标留影集齐了.*5\/5/s);
  const album=await page.evaluate(readAlbum);
  assert.equal(album.stamps.length,5);
  assert.equal(album.photos.length,6);
  await tripContext.close();
  tripContext=null;
  await open('#start-button',photoProfile);
  await page.keyboard.press('b');
  assert.match(await receipt('photo').textContent(),/地标留影集齐了.*5\/5/s);
  assert.equal(await card().isHidden(),true);
  assert.deepEqual(await announcements(),[]);
  result={trip:trip.title,stops:trip.stops.map(stop=>stop.name),districts:trip.districts,
   completionAnnouncements:{itinerary:1,photo:1,afterReload:0},
   resumedStop:keys[3],duplicateCheckIns:0,...photoEvidence};
 }finally{
  try{await tripContext?.close();}
  finally{
   tripContext=null;
   await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
   await rm(photoProfile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
   await rm(fastTravelProfile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
   await assert.rejects(access(profile),{code:'ENOENT'});
   await assert.rejects(access(photoProfile),{code:'ENOENT'});
   await assert.rejects(access(fastTravelProfile),{code:'ENOENT'});
  }
 }
 evidence.checks.push({name:'persistent-cross-district-trip',passed:true,...result,seconds:(performance.now()-started)/1000});
}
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
let tripContext;
let interrupted=false;
const stop=()=>{
 interrupted=true;
 preview.kill();
 void tripContext?.close().catch(()=>{});
};
const watchdog=setTimeout(stop,720000);
process.once('SIGINT',stop);
try{
 await Promise.race([once(preview.stdout,'data'),previewExit.then(()=>{throw Error('dist preview exited');})]);
 await checkCrossDistrictTrip(baseUrl);
 assert.equal(interrupted,false,'Browser itinerary QA interrupted or timed out');
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify(evidence,null,2));
}finally{
 clearTimeout(watchdog);
 process.removeListener('SIGINT',stop);
 preview.kill();
 await previewExit;
}
