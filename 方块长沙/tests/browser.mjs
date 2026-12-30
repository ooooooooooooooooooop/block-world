import {openPlayTool, waitForLocalGround} from './helpers/play-controls.mjs';
import {createRequire} from 'node:module';
import {mkdir,writeFile,readFile,access} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {PHOTO_LOOKOUTS} from '../src/city-experience.mjs';
import {WALK_SPEED} from '../src/motion.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const errors=[];
const evidence={startedAt:new Date().toISOString(),checks:[],errors};
const outputDir=process.env.BROWSER_QA_OUTPUT_DIR||'build/validation';
const browserRoot=process.env.BROWSER_QA_ROOT||'dist';
const artifact=name=>join(outputDir,name);
const nativeGpu=process.env.BROWSER_QA_NATIVE_GPU==='1';
const viewport={width:1280,height:800};
const storageKey='block-changsha-progress-v1';
const stampIds=PHOTO_LOOKOUTS.map(goal=>goal.id).sort();
// Restorable poses verified against the rendered source objects.
const photoPoses=[
 {x:-2868,z:120,yaw:2.5788552532,pitch:.1231323392},
 {x:-2537.33625,z:254.67625,yaw:Math.PI,pitch:.55},
 {x:-3302.765689355654,z:136.8773735260055,yaw:Math.PI,pitch:.1651486774},
 {x:-5724.337,z:8693.462,yaw:Math.PI,pitch:.1086612158},
 {x:-5457.12412703474,z:8577.11512703474,yaw:-Math.PI*3/4,pitch:.1265921273},
];
const blockedGatePose={x:-3452.765689355654,z:154.87737352600553,yaw:Math.PI/2,pitch:.0266603484};
async function readAlbum({includeBytes=false}={}){
 // Opening an uninitialised database without a version creates an empty v1.
 const {openPhotoAlbum}=await import('/src/photo-album.mjs');
 const db=await openPhotoAlbum();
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
 page.setDefaultTimeout(Number(process.env.BROWSER_QA_ACTION_TIMEOUT_MS)||45000);
 page.on('pageerror',e=>errors.push({kind:'pageerror',text:e.message}));
 page.on('console',m=>{
  if(m.type()==='error')errors.push({kind:'console',text:m.text()});
  else if(/WebGL.*(?:INVALID_|CONTEXT_LOST|GL_OUT_OF_MEMORY)/i.test(m.text()))errors.push({kind:'webgl',text:m.text()});
 });
 page.on('response',r=>{if(r.status()>=400)errors.push({kind:'http',status:r.status(),url:r.url()});});
}
async function checkCharacterLayout(page){
 const layout=await page.locator('#welcome').evaluate(welcome=>{
  const frame=welcome.getBoundingClientRect();
  const visible=[...welcome.querySelectorAll('button:not([disabled]),select:not([disabled]),input:not([disabled]),a[href],[role="button"]:not([aria-disabled="true"])')].filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');
  const bounds=visible.map(el=>({id:el.id,...el.getBoundingClientRect().toJSON()}));
  const overlaps=(a,b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom;
  const fits=bounds.every((r,i)=>r.width>=40&&r.height>=40&&r.left>=frame.left&&r.top>=frame.top&&
   r.right<=Math.min(frame.right,innerWidth)&&r.bottom<=Math.min(frame.bottom,innerHeight)&&
   bounds.slice(i+1).every(b=>!overlaps(r,b))&&visible[i].contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)));
  return {viewport:[innerWidth,innerHeight],bounds,valid:fits&&welcome.scrollHeight<=welcome.clientHeight+1&&welcome.scrollWidth<=welcome.clientWidth+1};
 });
 assert.ok(layout.valid,JSON.stringify(layout));
 return layout;
}

async function checkCharacterEditorLayout(page){
 const initialFocusId=await page.evaluate(()=>{
  const editor=document.querySelector('#character-editor');
  const active=document.activeElement;
  return editor&&active&&editor.contains(active)?active.id:null;
 });
 assert.equal(initialFocusId,'character-tab-body','Opening #character-editor must move focus to #character-tab-body');
 await page.keyboard.press('ArrowRight');
 const arrowRightFocus=await page.evaluate(()=>({
  id:document.activeElement?.id??null,
  selected:document.querySelector('#character-tab-features')?.getAttribute('aria-selected'),
 }));
 assert.deepEqual(arrowRightFocus,{id:'character-tab-features',selected:'true'});
 await page.keyboard.press('ArrowLeft');
 const arrowLeftFocus=await page.evaluate(()=>({
  id:document.activeElement?.id??null,
  selected:document.querySelector('#character-tab-body')?.getAttribute('aria-selected'),
 }));
 assert.deepEqual(arrowLeftFocus,{id:'character-tab-body',selected:'true'});
 await page.keyboard.press('Tab');
 const tabInsideEditor=await page.evaluate(()=>{
  const editor=document.querySelector('#character-editor');
  return Boolean(editor&&document.activeElement&&editor.contains(document.activeElement));
 });
 assert.equal(tabInsideEditor,true,'Tab focus must stay inside #character-editor');
 const focusableSelector='button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]';
 const focusAtLast=await page.evaluate(sel=>{
  const editor=document.querySelector('#character-editor');
  const focusable=[...editor.querySelectorAll(sel)].filter(node=>node.tabIndex>=0&&node.getClientRects().length&&!node.closest('[inert]')&&getComputedStyle(node).visibility==='visible');
  const last=focusable.at(-1);
  last?.focus();
  return {count:focusable.length,atLast:Boolean(last&&document.activeElement===last),inside:Boolean(editor&&document.activeElement&&editor.contains(document.activeElement))};
 },focusableSelector);
 assert.ok(focusAtLast.count>=2,'#character-editor must have at least 2 focusable visible elements');
 assert.deepEqual({atLast:focusAtLast.atLast,inside:focusAtLast.inside},{atLast:true,inside:true},'Focus must move to last focusable element inside #character-editor');
 await page.keyboard.press('Tab');
 const wrappedToFirst=await page.evaluate(sel=>{
  const editor=document.querySelector('#character-editor');
  const focusable=[...editor.querySelectorAll(sel)].filter(node=>node.tabIndex>=0&&node.getClientRects().length&&!node.closest('[inert]')&&getComputedStyle(node).visibility==='visible');
  const first=focusable[0];
  return {atFirst:Boolean(first&&document.activeElement===first),inside:Boolean(editor&&document.activeElement&&editor.contains(document.activeElement))};
 },focusableSelector);
 assert.deepEqual(wrappedToFirst,{atFirst:true,inside:true},'Tab from last focusable element must wrap to first inside #character-editor');
 await page.keyboard.press('Shift+Tab');
 const wrappedToLast=await page.evaluate(sel=>{
  const editor=document.querySelector('#character-editor');
  const focusable=[...editor.querySelectorAll(sel)].filter(node=>node.tabIndex>=0&&node.getClientRects().length&&!node.closest('[inert]')&&getComputedStyle(node).visibility==='visible');
  const last=focusable.at(-1);
  return {atLast:Boolean(last&&document.activeElement===last),inside:Boolean(editor&&document.activeElement&&editor.contains(document.activeElement))};
 },focusableSelector);
 assert.deepEqual(wrappedToLast,{atLast:true,inside:true},'Shift+Tab from first focusable element must wrap to last inside #character-editor');
 const inspectLayout=()=>page.evaluate(()=>{
  const editor=document.querySelector('#character-editor');
  const drawer=document.querySelector('#character-drawer');
  const options=document.querySelector('#character-options');
  const selectors=[
   '#character-cancel','#character-random','#character-action','#character-next',
   '#character-tab-body','#character-tab-features','#character-tab-hair','#character-tab-wardrobe','#character-tab-decal',
  ];
  const nodes=selectors.map(sel=>document.querySelector(sel));
  const missing=selectors.filter((_,i)=>!nodes[i]);
  const bounds=nodes.filter(Boolean).map(el=>{
   const r=el.getBoundingClientRect().toJSON();
   const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
   return {id:el.id,hitId:hit?.id??hit?.tagName??null,unobstructed:Boolean(hit&&el.contains(hit)),...r};
  });
  const overlaps=(a,b)=>a.left<b.right-0.5&&b.left<a.right-0.5&&a.top<b.bottom-0.5&&b.top<a.bottom-0.5;
  const noHorizontalOverflow=
   document.documentElement.scrollWidth<=innerWidth+1&&
   editor.scrollWidth<=editor.clientWidth+1&&
   drawer.scrollWidth<=drawer.clientWidth+1&&
   options.scrollWidth<=options.clientWidth+1;
  const controlsFit=missing.length===0&&bounds.every((r,i)=>
   r.width>=32&&r.height>=32&&(r.id!=='character-next'||r.height>=40)&&
   r.left>=-0.5&&r.top>=-0.5&&r.right<=innerWidth+0.5&&r.bottom<=innerHeight+0.5&&
   r.unobstructed&&bounds.slice(i+1).every(b=>!overlaps(r,b)));
  return {
   viewport:[innerWidth,innerHeight],
   noHorizontalOverflow,
   overflowY:getComputedStyle(options).overflowY,
   missing,
   bounds,
   valid:noHorizontalOverflow&&controlsFit,
  };
 });
 const layout=await inspectLayout();
 assert.ok(layout.valid,JSON.stringify(layout));
 assert.ok(['auto','scroll'].includes(layout.overflowY),`#character-options must be scrollable, got ${layout.overflowY}`);
 await page.locator('#character-tab-features').click();
 const lastFeatureControl=page.locator('#character-panel-features .workshop-card-group').last().locator('button:not([disabled])').first();
 await lastFeatureControl.scrollIntoViewIfNeeded();
 const scrollCheck=await lastFeatureControl.evaluate(el=>{
  const options=document.querySelector('#character-options');
  const nextBtn=document.querySelector('#character-next');
  const optRect=options.getBoundingClientRect();
  const elRect=el.getBoundingClientRect();
  const nextRect=nextBtn.getBoundingClientRect();
  const elHit=document.elementFromPoint(elRect.x+elRect.width/2,elRect.y+elRect.height/2);
  const nextHit=document.elementFromPoint(nextRect.x+nextRect.width/2,nextRect.y+nextRect.height/2);
  const scrollable=options.scrollHeight>options.clientHeight+1;
  const inOptions=elRect.top>=optRect.top-1&&elRect.bottom<=optRect.bottom+1&&elRect.top>=0&&elRect.bottom<=innerHeight;
  const nextUnobstructed=nextRect.left>=-0.5&&nextRect.top>=-0.5&&nextRect.right<=innerWidth+0.5&&nextRect.bottom<=innerHeight+0.5&&Boolean(nextHit&&nextBtn.contains(nextHit));
  return {
   scrollable,
   scrollTop:options.scrollTop,
   scrollHeight:options.scrollHeight,
   clientHeight:options.clientHeight,
   inOptions,
   targetUnobstructed:Boolean(elHit&&el.contains(elHit)),
   nextUnobstructed,
   reachable:inOptions&&Boolean(elHit&&el.contains(elHit))&&nextUnobstructed&&(!scrollable||options.scrollTop>0),
  };
 });
 assert.ok(scrollCheck.reachable,JSON.stringify(scrollCheck));
 await page.locator('#character-tab-body').click();
 return {
  viewport:layout.viewport,
  noHorizontalOverflow:layout.noHorizontalOverflow,
  controlsValid:layout.valid,
  keyboardFocusOrder:true,
  scrollReachable:scrollCheck.reachable,
  scrollCheck,
 };
}

function readPlayerParts(scene){
 const player=scene.getObjectByName('block-person-player');
 if(!player)return null;
 const parts=['head','eye-white','eye-pupil','mouth','hair-cap','hair-bun','shirt-body'];
 return {visible:player.visible,parts:Object.fromEntries(parts.flatMap(name=>{
  const mesh=player.getObjectByName(name);
  return mesh?[[name,{color:mesh.material.color.getHexString(),scale:mesh.scale.toArray(),position:mesh.position.toArray()}]]:[];
 }))};
}

async function completeCharacterCreation(page,{nickname='橘洲行人',hairStyle=null,hairColor=null,shirtColor=null}={}){
 await page.locator('#character-editor').waitFor({timeout:120000});
 if(hairStyle!==null||hairColor!==null){
  await page.locator('#character-tab-hair').click();
  if(hairStyle!==null)await page.locator(`#character-hairStyle-${hairStyle}`).click();
  if(hairColor!==null)await page.locator('#character-panel-hair .workshop-swatches button').nth(Number(hairColor)).click();
 }
 if(shirtColor!==null){
  await page.locator('#character-tab-wardrobe').click();
  await page.locator('#character-panel-wardrobe .workshop-swatches button').nth(Number(shirtColor)).click();
 }
 await page.locator('#character-next').click();
 await page.locator('#character-nickname').fill(nickname);
 await page.locator('#character-confirm').click();
}

async function enterNewWorld(page,options={}){
 await page.locator('#start-button').click();
 await completeCharacterCreation(page,options);
 await waitForLocalGround(page);
}

const openSettingsViaPhone = page => openPlayTool(page, 'settings');

async function checkCharacterCreator(browser,baseUrl,boot){
 const page=await browser.newPage({viewport,deviceScaleFactor:1,serviceWorkers:'block'});
 const firstError=errors.length;
 observe(page);
 const click=id=>page.locator('#'+id).click();
 const settingsSave=async()=>{
  await openSettingsViaPhone(page);await click('save-progress');
  await page.locator('[data-close="settings-panel"]').click();
 };
 const saveText=()=>page.evaluate(key=>localStorage.getItem(key),storageKey);
 const screenshot=name=>page.screenshot({path:artifact(`character-${name}.png`)});
 const json=(name,value)=>writeFile(artifact(`character-${name}.json`),JSON.stringify(value,null,2));
 const saveKeys=['x','y','z','yaw','pitch','distanceWalked','visited','journey','routePoiId','routeItineraryStopKey'];
 const comparable=state=>Object.fromEntries(saveKeys.map(key=>[key,state[key]]));
 const reload=async()=>{await page.reload({waitUntil:'domcontentloaded'});await boot(page);};
 const worldParts=async()=>{
  const handle=await page.evaluateHandle(()=>window.__game.world.debug.getRoomTestContext().scene);
  try{return await handle.evaluate(readPlayerParts);}finally{await handle.dispose();}
 };
 const url=new URL('?debug=1',baseUrl).href;
 try{
  let releaseManifest;
  const manifestGate=new Promise(resolve=>{releaseManifest=resolve;});
  const gate=async route=>{await manifestGate;await route.continue();};
  await page.route('**/data/world-manifest.json',gate);
  try{
   await page.goto(url,{waitUntil:'domcontentloaded'});
   await page.locator('#welcome[data-boot-state=loading]').waitFor();
   await checkCharacterLayout(page);
   await screenshot('desktop-welcome');
   await click('start-button');
   assert.ok((await page.locator('#welcome-boot-status').innerText()).trim().length>0);
   assert.equal(await page.locator('#character-editor').isVisible(),false);
   assert.equal(await page.locator('#character-edit').count(),0);
  }finally{releaseManifest();}
  await page.locator('#character-editor').waitFor({timeout:120000});
  await page.unroute('**/data/world-manifest.json',gate);
  const saveBeforeCancel=await saveText();
  const desktopEditorLayout=await checkCharacterEditorLayout(page);
  await page.keyboard.press('Escape');
  await page.locator('#character-editor').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'start-button','Closing #character-editor must restore focus to #start-button');
  await page.locator('#welcome-language').selectOption('en',{force:true});
  await click('start-button');
  await page.locator('#character-editor').waitFor();
  const desktopEditorLayoutEn=await checkCharacterEditorLayout(page);
  await page.keyboard.press('Escape');
  await page.locator('#character-editor').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'start-button','Closing #character-editor (en) must restore focus to #start-button');
  await page.locator('#welcome-language').selectOption('zh-CN',{force:true});
  const saveAfterCancel=await saveText();
  const cancelByteIdentical=saveAfterCancel===saveBeforeCancel&&saveAfterCancel===null;
  assert.equal(cancelByteIdentical,true,'Cancelling creation must leave localStorage byte-identical and empty');
  await screenshot('cancelled');
  await enterNewWorld(page,{nickname:'橘洲行人',hairStyle:4,hairColor:4,shirtColor:5});
  await page.locator('#topbar').waitFor();
  await waitForLocalGround(page,120000);
  const changed=await worldParts();
  assert.equal(changed.visible,true);
  assert.ok(changed.parts['hair-bun']);
  assert.equal(changed.parts['shirt-body'].color,'b65861');
  await screenshot('custom-started-world');
  await page.keyboard.down('w');
  try{await page.waitForFunction(()=>window.__game.world.getState().distanceWalked>.6);}finally{await page.keyboard.up('w');}
  await page.keyboard.press('c');await click('shutter');
  await page.waitForFunction(()=>document.querySelector('#preview-image').naturalWidth>0);
  await click('save-photo');
  await page.waitForFunction(()=>document.querySelector('#save-photo').textContent==='已存入相册');
  await page.locator('[data-close="photo-preview"]').click();await click('exit-photo');
  await settingsSave();
  const albumBefore=await page.evaluate(readAlbum,{includeBytes:true});
  assert.equal(albumBefore.photos.length,1);
  assert.ok(albumBefore.photos[0].bytes.length>1000);
  const after=JSON.parse(await saveText());
  assert.equal(after.playerAppearance,'p1-0000445');
  // Reload a genuine save with the appearance field rolled back (legacy save migration).
  const legacy={...after};
  delete legacy.playerAppearance;
  delete legacy.characterIdentity;
  await page.addInitScript(({key,legacy})=>{
   if(!sessionStorage.getItem('wp5-legacy-inserted')){
    sessionStorage.setItem('wp5-legacy-inserted','1');localStorage.setItem(key,JSON.stringify(legacy));
   }
  },{key:storageKey,legacy});
  await reload();
  const expectedLegacyText=JSON.stringify(legacy);
  const original=await saveText();
  const legacyByteIdentical=original===expectedLegacyText;
  assert.equal(legacyByteIdentical,true,'Legacy save bytes must remain intact before continue');
  assert.deepEqual(JSON.parse(original),legacy);
  assert.equal(await page.locator('#character-edit').count(),0);
  await checkCharacterLayout(page);
  await click('start-button');await page.locator('#topbar').waitFor();
  assert.equal(await page.locator('#character-editor').isVisible(),false);
  const albumAfterContinue=await page.evaluate(readAlbum,{includeBytes:true});
  assert.deepEqual(albumAfterContinue,albumBefore);
  const sameAlbumBytes=JSON.stringify(albumAfterContinue)===JSON.stringify(albumBefore);
  assert.equal(sameAlbumBytes,true);
  await screenshot('legacy-continued');
  await settingsSave();
  const savedBeforeReload=JSON.parse(await saveText());
  await reload();
  const beforeText=await saveText();
  const before=JSON.parse(beforeText);
  assert.ok(Math.hypot(before.x-legacy.x,before.z-legacy.z)<.05);
  assert.equal(before.distanceWalked,legacy.distanceWalked);
  assert.deepEqual(before.visited,legacy.visited);
  assert.deepEqual(before.journey,legacy.journey);
  assert.equal(before.routePoiId,legacy.routePoiId);
  assert.equal(before.routeItineraryStopKey,legacy.routeItineraryStopKey);
  assert.deepEqual(comparable(before),comparable(savedBeforeReload));
  await reload();
  const afterSecondReloadText=await saveText();
  const reloadByteIdentical=afterSecondReloadText===beforeText;
  assert.equal(reloadByteIdentical,true,'Reloading on welcome with saved progress must keep localStorage byte-identical');
  await json('save-diff',{legacy,before,after,cancelByteIdentical,legacyByteIdentical,reloadByteIdentical,
   legacyContinuePreservedProgress:true,cosmeticEditPreservedProgress:'removed-in-v2',
   stableKeys:saveKeys,albumPhotoIds:albumBefore.photos.map(photo=>photo.id),sameAlbumBytes,changedParts:changed,
   desktopEditorLayout,desktopEditorLayoutEn});
  assert.deepEqual(errors.slice(firstError),[]);
  evidence.checks.push({name:'character-editor-legacy-save-and-reload',passed:true,desktopEditorLayoutZh:desktopEditorLayout,desktopEditorLayoutEn});
  console.log('QA character editor: queued Start, V2 creation, legacy Continue, appearance and album restored');
 }catch(error){await screenshot('desktop-failure').catch(()=>{});throw error;}
 finally{await page.close();}
}

async function checkMobile(browser,baseUrl,boot,viewport){
 const page=await browser.newPage({viewport,hasTouch:true,isMobile:true,deviceScaleFactor:1,serviceWorkers:'block'});
 const firstError=errors.length;
 observe(page);
 const tap=selector=>page.locator(selector).tap();
 const close=id=>tap(`[data-close="${id}"]`);
 const state=()=>page.evaluate(()=>window.__game.world.getState());
 const orientation=`${viewport.width<viewport.height?'portrait':'landscape'}-${viewport.width}x${viewport.height}`;
 try{
  await page.goto(new URL('?debug=1',baseUrl).href,{waitUntil:'domcontentloaded'});
  await boot(page);
  assert.equal(await page.locator('#touch-controls').isVisible(),false);
  await checkCharacterLayout(page);
  assert.equal(await page.locator('#character-edit').count(),0);
  await tap('#start-button');
  await page.locator('#character-editor').waitFor();
  const editorLayoutZh=await checkCharacterEditorLayout(page);
  await page.screenshot({path:artifact(`character-zh-${orientation}.png`)});
  await tap('#character-cancel');
  await page.locator('#character-editor').waitFor({state:'hidden'});
  const focusRestoredZh=await page.evaluate(()=>document.activeElement?.id==='start-button');
  assert.equal(focusRestoredZh,true,'Closing #character-editor (zh) must restore focus to #start-button');
  await page.locator('#welcome-language').selectOption('en',{force:true});
  await tap('#start-button');
  await page.locator('#character-editor').waitFor();
  const editorLayoutEn=await checkCharacterEditorLayout(page);
  await page.screenshot({path:artifact(`character-en-${orientation}.png`)});
  await tap('#character-cancel');
  await page.locator('#character-editor').waitFor({state:'hidden'});
  const focusRestoredEn=await page.evaluate(()=>document.activeElement?.id==='start-button');
  assert.equal(focusRestoredEn,true,'Closing #character-editor (en) must restore focus to #start-button');
  await page.locator('#welcome-language').selectOption('zh-CN',{force:true});
  evidence.checks.push({
   name:`character-touch-layout-${orientation}`,
   passed:editorLayoutZh.controlsValid&&editorLayoutEn.controlsValid&&editorLayoutZh.scrollReachable&&editorLayoutEn.scrollReachable&&focusRestoredZh&&focusRestoredEn,
   layout:editorLayoutZh,
   layoutEn:editorLayoutEn,
   keyboardFocusOrder:editorLayoutZh.keyboardFocusOrder&&editorLayoutEn.keyboardFocusOrder,
   scrollReachable:editorLayoutZh.scrollReachable&&editorLayoutEn.scrollReachable,
   focusRestored:focusRestoredZh&&focusRestoredEn,
  });
  await tap('#start-button');
  await completeCharacterCreation(page,{nickname:'触屏行人'});
  await page.locator('#touch-move').waitFor();
  await openPlayTool(page,'camera',tap);
  if(viewport.width===390&&viewport.height===640){
   await page.evaluate(async()=>{
    const frame=document.createElement('iframe');
    frame.style.cssText='position:fixed;width:1px;height:1px;pointer-events:none';
    frame.srcdoc='<button>Focus</button>';
    const loaded=new Promise(resolve=>{frame.onload=resolve;});
    document.body.append(frame);await loaded;
    const world=window.__game.world,capture=world.capture;
    window.addEventListener('blur',event=>{window.qaExposureBlur=event.isTrusted&&!document.hidden;},{once:true});
    world.capture=async options=>{
     try{
      const png=capture(options);
      frame.contentWindow.focus();
      return await png;
     }finally{frame.remove();world.capture=capture;}
    };
   });
  }
  await tap('#shutter');
  await page.waitForFunction(()=>document.querySelector('#preview-image').naturalWidth>0);
  if(viewport.width===390&&viewport.height===640)assert.equal(await page.evaluate(()=>window.qaExposureBlur),true);
  await tap('#save-photo');
  await page.waitForFunction(()=>document.querySelector('#save-photo').textContent==='已存入相册');
  await close('photo-preview');
  await tap('#exit-photo');
  await waitForLocalGround(page);
  const checkLayout=async selectors=>{
   const layout=await page.evaluate(selectors=>{
   const rects=selectors.map(selector=>document.querySelector(selector).getBoundingClientRect().toJSON());
   const overlaps=(a,b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom;
   const fits=document.documentElement.scrollWidth<=innerWidth&&document.body.scrollWidth<=innerWidth&&
    rects.every((r,i)=>r.width>=40&&r.height>=40&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&
     rects.slice(i+1).every(b=>!overlaps(r,b)));
   return {fits,rects,innerWidth,innerHeight,scrollWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth};
   },selectors);
   assert.ok(layout.fits,JSON.stringify({orientation,selectors,...layout}));
  };
  await checkLayout(['#minimap-button','#touch-move','#touch-actions','#phone-toggle','#hud-sound-button']);
  const checkSeparate=async(a,b,{allowHidden=['#toolbar']}={})=>{
   const result=await page.evaluate(([a,b,allowHidden])=>{
    const ea=document.querySelector(a),eb=document.querySelector(b);
    if(!ea||!eb)return {ok:false,reason:`missing element (${!ea?a:''}${!ea&&!eb?', ':''}${!eb?b:''})`};
    const isHidden=el=>{
     if(el.hidden)return true;
     const style=getComputedStyle(el);
     if(style.display==='none'||style.visibility==='hidden'||parseFloat(style.opacity)===0)return true;
     const r=el.getBoundingClientRect();
     return r.width===0&&r.height===0;
    };
    const hiddenA=isHidden(ea),hiddenB=isHidden(eb);
    if(hiddenA&&!allowHidden.includes(a))return {ok:false,reason:`unexpectedly hidden (${a})`};
    if(hiddenB&&!allowHidden.includes(b))return {ok:false,reason:`unexpectedly hidden (${b})`};
    if(hiddenA||hiddenB)return {ok:true};
    const x=ea.getBoundingClientRect(),y=eb.getBoundingClientRect();
    const separated=x.right<=y.left||y.right<=x.left||x.bottom<=y.top||y.bottom<=x.top;
    return {ok:separated,reason:separated?null:`${a} overlaps ${b}`};
   },[a,b,allowHidden]);
   assert.ok(result.ok,`${orientation}: ${result.reason||`${a} overlaps ${b}`}`);
  };
  const budget=await page.evaluate(async()=>{
   const world=window.__game.world,clock=world.getClockState();
   const scene=world.debug.getRoomTestContext().scene;
   const before=scene.onBeforeRender;
   let renderer;
   scene.onBeforeRender=function(r,...args){
    before.call(this,r,...args);
    renderer=r;
    // Compare frames that both include the shadow pass, independent of its throttle.
    r.shadowMap.needsUpdate=true;
    scene.traverse(o=>{if(o.isLight&&o.castShadow&&o.shadow)o.shadow.needsUpdate=true;});
   };
   const count=()=>{
    // Use the same sun position and invalidate the static shadow cache for both draws.
    world.setTimeOfDay(clock.hour);
    world.render();
    let pointLights=0;
    scene.traverseVisible(object=>{if(object.isPointLight)pointLights++;});
    return {drawCalls:renderer.info.render.calls,pointLights};
   };
   try{
    world.render();
    const visible=count();
    document.body.removeAttribute('data-touch');
    return {visible,hidden:count()};
   }finally{
    document.body.setAttribute('data-touch','');
    scene.onBeforeRender=before;
    world.restoreClock(clock);
   }
  });
  assert.deepEqual(budget.visible,budget.hidden);
  if(viewport.width>viewport.height)assert.ok(budget.visible.drawCalls<=755,JSON.stringify(budget));
  const cdp=await page.context().newCDPSession(page);
  const touch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  const pad=await page.locator('#touch-move').boundingBox();
  const left={id:1,x:Math.round(pad.x+pad.width/2),y:Math.round(pad.y+pad.height/2)};
  const walk={...left,y:left.y-58};
  const right={id:2,x:Math.round(viewport.width*.53),y:Math.round(viewport.height*.43)};
  const before=await state();
  await touch('touchStart',left);
  await touch('touchMove',walk);
  await page.waitForFunction(s=>window.__game.world.getState().distanceWalked>s.distanceWalked+.12,before);
  await touch('touchStart',walk,right);
  await touch('touchMove',walk,{...right,x:right.x+30,y:right.y+28});
  await page.waitForFunction(s=>{
   const {yaw,pitch}=window.__game.world.getState();
   return yaw>s.yaw+.08&&pitch<s.pitch-.06;
  },before);
  await page.evaluate(()=>document.querySelector('#touch-move').addEventListener('pointerup',()=>{
   window.touchRelease=window.__game.world.getState();
  },{once:true}));
  await touch('touchEnd');
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const released=await page.evaluate(()=>window.touchRelease);
  const stopped=await state();
  assert.deepEqual([stopped.x,stopped.z],[released.x,released.z],orientation+' release to stop');
  assert.equal(await page.evaluate(()=>document.pointerLockElement),null);
  // A single tap must work immediately after a two-finger gesture.
  await tap('#minimap-button');
  await page.locator('#map-panel').waitFor();
  assert.equal(await page.locator('#touch-controls').isVisible(),false);
  await checkLayout(['#map-zoom-in','#map-reset','[data-close="map-panel"]','#poi-search']);
  const mapLayout=await page.evaluate(()=>({
   listOverflow:getComputedStyle(document.querySelector('#poi-list')).overflowY,
   listHasSpace:document.querySelector('#poi-list').clientHeight>0,
   sidebarOverflow:getComputedStyle(document.querySelector('.map-sidebar-scroll')).overflowY,
   resetWhiteSpace:getComputedStyle(document.querySelector('#map-reset')).whiteSpace,
   legendOpen:document.querySelector('#map-metro-legend').open,
   legendContent:getComputedStyle(document.querySelector('.map-legend-content')).display,
  }));
  assert.equal(mapLayout.listOverflow,'auto');
  assert.ok(mapLayout.listHasSpace);
  assert.equal(mapLayout.sidebarOverflow,'hidden');
  assert.equal(mapLayout.resetWhiteSpace,'nowrap');
  assert.equal(mapLayout.legendOpen,viewport.width>700);
  assert.equal(mapLayout.legendContent,viewport.width<=700?'none':'flex');
  if(viewport.width<=700){
   await checkSeparate('#map-panel .panel-footer','#toolbar');
  }
  await page.locator('#poi-search').fill('橘子洲');
  await page.locator('#poi-list').getByText('橘子洲',{exact:true}).tap();
  // The detail can be replaced as the POI catalogue finishes loading.
  // Check visibility and scrollability on the same live node.
  await page.waitForFunction(()=>{
   const body=document.querySelector('#poi-detail .poi-detail-body');
   return body?.clientHeight>0&&getComputedStyle(body).overflowY==='auto';
  });
  await tap('.poi-route-button');
  await page.waitForFunction(()=>window.__game.route?.reachable===true,null,{timeout:90000});
  await checkLayout(['#touch-move','#route-card','#touch-actions','#phone-toggle']);
  for(const [button,panel] of [['#journey-button','journey-panel'],['#album-button','album-panel'],['#guide-button','guide-panel'],['#settings-button','settings-panel']]){
   await openPlayTool(page,panel.replace('-panel',''),tap);
   await checkLayout([`[data-close="${panel}"]`]);
   if(panel==='settings-panel')await checkSeparate('#settings-panel','#toolbar');
   await close(panel);
  }
  await openPlayTool(page,'camera',tap);
  assert.equal(await page.locator('#route-card').isVisible(),false);
  assert.equal(await page.locator('#objectives').count(),0);
  await checkLayout(['#exit-photo','#photo-grid','#shutter']);
  const initialAim=(await state()).photoAim;
  async function tilt(dy){
   await touch('touchStart',right);
   await touch('touchMove',{...right,x:right.x+24,y:right.y+dy});
   await touch('touchEnd');
  }
  await tilt(64);
  await page.waitForFunction(aim=>{
   const current=window.__game.world.getState().photoAim;
   return current.yaw>aim.yaw+.08&&current.pitch<aim.pitch-.16;
  },initialAim);
  for(let i=0;i<12;i++)await tilt(70);
  await page.waitForFunction(()=>window.__game.world.getState().photoAim.pitch===-1.3);
  await tap('#shutter');
  await page.waitForFunction(()=>document.querySelector('#preview-image').naturalWidth>0);
  await close('photo-preview');
  await tap('#exit-photo');
  await page.locator('#touch-move').waitFor();
  assert.equal(await page.locator('#world').evaluate(canvas=>canvas.getContext('webgl2').getError()),0);
  assert.deepEqual(errors.slice(firstError),[]);
  evidence.checks.push({name:`touch-${orientation}`,passed:true,budget});
  console.log(`QA mobile ${orientation} input, navigation and photo passed`);
 }catch(error){
  const details=await page.evaluate(()=>({
   notice:document.querySelector('#toast').textContent,
   routePhase:document.querySelector('#route-phase').textContent,
   route:window.__game.pendingRoute,
   shutterDisabled:document.querySelector('#shutter').disabled,
   previewSrc:document.querySelector('#preview-image').getAttribute('src'),
   previewBytes:window.__game.photo?.size,
   visiblePanel:[...document.querySelectorAll('.panel,.dialog')].find(node=>!node.hidden)?.id,
  })).catch(()=>null);
  console.error(orientation,details);
  throw error;
 }finally{await page.close();}
}
async function checkOfflineTravel(browser,baseUrl,boot){
 const page=await browser.newPage({viewport:{width:640,height:480},deviceScaleFactor:1,serviceWorkers:'block'});
 const context=page.context(),failures=[];
 const ahead=new URL('/data/chunks/0_1.json',baseUrl).href;
 let blocked=true,requests=0;
 const tile=iz=>({key:`0_${iz}`,ix:0,iz,terrain:{size:1024,resolution:17,heights:Array(289).fill(12)}});
 const close=id=>page.locator(`[data-close="${id}"]`).click();
 const passport=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)).journey.explorationV1,storageKey);
 const move=(input,count)=>page.evaluate(({input,count})=>{
  const {world}=window.__game;
  for(let i=0;i<count;i++)world.update(.05,input,false);
  const state=world.getState();
  return {z:state.z,loading:state.loading,blocked:state.blocked,autoWalk:state.autoWalk,
   routeIndex:state.routeIndex,supported:Boolean(world.getStandingSupport(state))};
 },{input,count});
 page.on('pageerror',error=>failures.push(error.message));
 page.on('console',message=>{
  if(message.type()!=='error')return;
  if(message.text().startsWith('Failed to load resource:')&&message.location().url===ahead)return;
  failures.push([message.text(),message.location().url]);
 });
 try{
  await page.addInitScript(()=>localStorage.setItem('block-changsha-quality','low'));
  await page.route(new URL('/data/chunks/0_0.json',baseUrl).href,route=>route.fulfill({json:tile(0)}));
  await page.route(ahead,route=>{
   requests++;
   return blocked?route.abort('failed'):route.fulfill({json:tile(1)});
  });
  await page.goto(new URL('?debug=1',baseUrl).href,{waitUntil:'domcontentloaded'});
  await boot(page);
  await enterNewWorld(page);
  await page.keyboard.press('b');
  await page.locator('#passport-itineraries [data-passport="start"]').first().click();
  // This case blocks service workers to isolate failure at the next tile.
  // Finish loading the current journal and its font faces before going offline.
  await page.waitForFunction(()=>window.__game.report && window.__game.walkStoriesEn && window.__game.dialoguesV2);
  await page.evaluate(async()=>{
   await Promise.all([...document.fonts].map(face=>face.load()));
   await Promise.all([...document.querySelectorAll('#travel-stamps img')].map(img=>{
    img.loading='eager';
    return img.decode();
   }));
  });
  await close('journey-panel');
  const before=await passport();
  assert.ok(before.active);
  await page.waitForLoadState('networkidle');
  assert.equal(await page.evaluate(()=>{
   const {world}=window.__game;
   window.__game.setManualSimulation(true);
   return world.restore({x:512,z:1018,yaw:Math.PI});
  }),true);
  await page.waitForFunction(()=>!window.__game.world.getState().loading);
  assert.ok(requests>0);
  await context.setOffline(true);
  await page.waitForFunction(()=>!navigator.onLine);
  const stop=await move({forward:1},120);
  assert.equal(stop.blocked?.code,'chunk-unavailable');
  assert.ok(stop.supported&&!stop.loading&&stop.z>1018&&stop.z<1024,JSON.stringify(stop));
  assert.equal((await move({forward:1},60)).z,stop.z);
  const retreated=await move({forward:-1},24);
  assert.ok(retreated.supported&&retreated.z<stop.z);
  await page.evaluate(()=>{
   const {world}=window.__game;
   world.stopMovement();
   const {x,y,z}=world.getState();
   world.setRoute({reachable:true,points:[{x,y,z},{x,y,z:1030}]});
   world.setAutoWalk(true);
  });
  const waiting=await move({},120);
  assert.ok(waiting.autoWalk&&waiting.supported&&waiting.z<1024&&waiting.blocked?.code==='chunk-unavailable');
  await page.keyboard.press('c');
  await page.locator('#shutter').click();
  await page.locator('#save-photo').click();
  await page.waitForFunction(()=>document.querySelector('#save-photo').textContent==='已存入相册');
  await close('photo-preview');
  await page.locator('#exit-photo').click();
  await page.keyboard.press('p');
  await page.locator('.album-open').click();
  await page.waitForFunction(()=>document.querySelector('#album-full-image').naturalWidth===1920);
  await close('album-viewer');
  await close('album-panel');
  await page.keyboard.press('b');
  assert.ok(await page.locator('#passport-itineraries [data-passport="go"]').isVisible());
  const offlineProgress=await passport();
  assert.deepEqual(offlineProgress.active,before.active);
  assert.deepEqual(offlineProgress.completed,before.completed);
  await close('journey-panel');
  const album=await page.evaluate(readAlbum,{includeBytes:true});
  assert.equal(album.photos.length,1);
  assert.equal(Buffer.from(album.photos[0].bytes.slice(0,8)).toString('hex'),'89504e470d0a1a0a');
  const beforeReconnect=requests;
  blocked=false;
  await context.setOffline(false);
  await page.waitForFunction(()=>navigator.onLine&&Number.isFinite(window.__game.world.getWalkingSurfaceAt({x:512,z:1028})));
  assert.ok(requests>beforeReconnect);
  assert.equal((await move({},0)).routeIndex,waiting.routeIndex);
  const resumed=await move({},160);
  assert.ok(resumed.supported&&resumed.z>1024&&!resumed.blocked,JSON.stringify(resumed));
  await page.waitForFunction(()=>!window.__game.world.getState().loading);
  assert.equal(await page.evaluate(()=>window.__game.route??null),null);
  await openSettingsViaPhone(page);
  await page.locator('#save-progress').click();
  const restoredProgress=await passport();
  assert.deepEqual(restoredProgress.active,offlineProgress.active);
  assert.deepEqual(restoredProgress.completed,offlineProgress.completed);
  for(const [district,at] of Object.entries(offlineProgress.crossings))assert.equal(restoredProgress.crossings[district],at);
  await page.reload({waitUntil:'domcontentloaded'});
  await boot(page);
  await page.locator('#start-button').click();
  await page.locator('#welcome').waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(readAlbum,{includeBytes:true}),album);
  assert.deepEqual(await passport(),restoredProgress);
  assert.deepEqual(failures,[]);
  console.log('QA offline streaming, photo and passport passed');
  evidence.checks.push({name:'offline-streaming-photo-passport-recovery',passed:true,photoBytes:album.photos[0].bytes.length,
   staleBackfills:0,duplicateCheckIns:0,pageErrors:0});
 }finally{await context.close();}
}
async function checkPhotoStamps(browser,baseUrl,boot){
 const page=await browser.newPage({viewport:{width:640,height:480},deviceScaleFactor:1,serviceWorkers:'block'});
 observe(page);
 try{
  const stampStarted=performance.now();
  const close=id=>page.locator(`[data-close="${id}"]`).click();
  const readSave=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),storageKey);
  await page.addInitScript(()=>localStorage.setItem('block-changsha-quality','low'));
  await page.goto(new URL('?debug=1',baseUrl).href,{waitUntil:'domcontentloaded'});
  await boot(page);
  await enterNewWorld(page);
  const initialAlbum=await page.evaluate(readAlbum);
  assert.deepEqual(initialAlbum,{version:2,photos:[],stamps:[]});
  await page.evaluate(()=>{
   const {world}=window.__game;
   const capture=world.capture;
   // Use the real shutter, PNG renderer, ray evidence and save transaction.
   world.capture=options=>capture({...options,width:320,height:180});
  });
  const takeStampPhoto=async (pose,{blocked=false}={})=>{
   assert.equal(await page.evaluate(p=>window.__game.world.restore(p),pose),true);
   await page.keyboard.press('c');
   const occlusion=blocked?await page.evaluate(async ()=>{
    const {Raycaster,Vector3,Box3}=await import('three');
    const {SCENIC_QUERY_LAYER}=await import('/src/scenic-static-batches.mjs');
    const mainScene=window.__game.world.debug.getRoomTestContext().scene;
    const previous=mainScene.onAfterRender;
    let frame;
    mainScene.onAfterRender=function(renderer,scene,camera,...rest){
     previous.call(this,renderer,scene,camera,...rest);
     const gate=scene.getObjectByName('heritage-taiping-north-gate');
     if(!gate)return;
     const origin=camera.getWorldPosition(new Vector3()),target=new Box3().setFromObject(gate).getCenter(new Vector3());
     const projected=target.clone().project(camera);
     const ray=new Raycaster(origin,target.clone().sub(origin).normalize(),2,origin.distanceTo(target)+12);
     ray.layers.enable(SCENIC_QUERY_LAYER);
     const hits=ray.intersectObject(scene).filter(({object,face})=>{
      const material=Array.isArray(object.material)?object.material[face?.materialIndex]:object.material;
      if(!material||material.transparent||material.visible===false)return false;
      for(let parent=object;parent;parent=parent.parent)if(!parent.visible)return false;
      return true;
     });
     const gateHit=hits.find(({object})=>{
      for(let parent=object;parent;parent=parent.parent)if(parent===gate)return true;
      return false;
     });
     frame={screen:[projected.x,projected.y,projected.z],front:hits[0]?.distance,gate:gateHit?.distance};
    };
    try{window.__game.world.render();return frame;}
    finally{mainScene.onAfterRender=previous;}
   }):null;
   await page.locator('#shutter').click();
   await page.locator('#photo-preview').waitFor();
   const evidence=await page.evaluate(async ()=>{
    const {world,photo}=window.__game,bitmap=await createImageBitmap(photo);
    try{return {size:[bitmap.width,bitmap.height],subjects:world.getLastCapture(photo).visibleSubjects};}
    finally{bitmap.close();}
   });
   assert.deepEqual(evidence.size,[320,180]);
   await page.locator('#save-photo').click();
   await page.waitForFunction(()=>document.querySelector('#save-photo').textContent==='已存入相册');
   await close('photo-preview');
   await page.locator('#exit-photo').click();
   return {...evidence,occlusion};
  };
  const blocked=await takeStampPhoto(blockedGatePose,{blocked:true});
  assert.ok(blocked.occlusion?.screen.every(value=>Math.abs(value)<1)&&blocked.occlusion.front<blocked.occlusion.gate-1,JSON.stringify(blocked));
  assert.ok(!blocked.subjects.some(s=>s.objectId===PHOTO_LOOKOUTS[2].objectIds[0]));
  const blockedAlbum=await page.evaluate(readAlbum);
  assert.deepEqual(blockedAlbum.stamps,initialAlbum.stamps);
  assert.equal(blockedAlbum.photos.length,1);
  assert.deepEqual(blockedAlbum.photos[0].visibleSubjects,blocked.subjects);
  console.log('QA real photo occlusion passed');
  const expectedStamps=new Map(),photoIds=new Set(blockedAlbum.photos.map(p=>p.id));
  for(const index of [1,0,2,3,4]){
   const goal=PHOTO_LOOKOUTS[index];
   const {subjects}=await takeStampPhoto(photoPoses[index]);
   const eligible=PHOTO_LOOKOUTS.filter(candidate=>candidate.objectIds.every(id=>subjects.some(s=>s.objectId===id&&s.visibleSamples>0)));
   assert.ok(eligible.includes(goal),JSON.stringify({goal:goal.id,subjects}));
   const album=await page.evaluate(readAlbum);
   const added=album.photos.filter(p=>!photoIds.has(p.id));
   assert.equal(added.length,1);
   assert.deepEqual(added[0].visibleSubjects,subjects);
   photoIds.add(added[0].id);
   for(const {id} of eligible)if(!expectedStamps.has(id))expectedStamps.set(id,added[0].id);
   assert.deepEqual(album.stamps,[...expectedStamps].sort().map(([id,photoId])=>({id,photoId})));
   console.log('QA real photo stamp',goal.id);
  }
  const stampedAlbum=await page.evaluate(readAlbum,{includeBytes:true});
  assert.deepEqual(stampedAlbum.stamps.map(s=>s.id).sort(),stampIds);
  const legacyReceipt=stampedAlbum.stamps.find(s=>s.id===PHOTO_LOOKOUTS[0].id);
  const legacyPhoto=stampedAlbum.photos.find(p=>p.id===legacyReceipt.photoId);
  assert.ok(legacyPhoto.bytes.length>1000&&legacyPhoto.visibleSubjects.some(s=>s.visibleSamples>0));
  await page.reload({waitUntil:'domcontentloaded'});await boot(page);
  await page.locator('#start-button').click();
  await page.locator('#welcome').waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(readAlbum,{includeBytes:true}),stampedAlbum);
  await page.keyboard.press('p');
  await page.locator('.album-item').first().waitFor({state:'visible'});
  assert.equal(await page.locator('.album-item').count(),stampedAlbum.photos.length);
  await page.locator('.album-open').first().click();
  await page.waitForFunction(()=>document.querySelector('#album-full-image').naturalWidth===320);
  assert.equal(await page.locator('#album-full-image').evaluate(img=>img.naturalHeight),180);
  await close('album-viewer');
  await page.locator('.album-item').first().waitFor({state:'visible'});
  evidence.checks.push({name:'five-photo-stamps-and-original-view-reload',passed:true,stamps:stampIds});
  const removePhoto=page.locator('.album-item [data-action="delete"]');
  let remaining=stampedAlbum.photos.length;
  assert.equal(await removePhoto.count(),remaining);
  while(remaining){
   await removePhoto.first().click();
   await page.locator('#confirm-dialog-accept').click();
   remaining--;
   await page.waitForFunction(count=>document.querySelectorAll('.album-item').length===count,remaining);
  }
  assert.deepEqual(await page.evaluate(readAlbum),{version:2,photos:[],stamps:stampedAlbum.stamps});
  await close('album-panel');
  const stampSeconds=(performance.now()-stampStarted)/1000;
  evidence.checks.push({name:'real-photo-stamps-and-deletion',passed:true,stamps:stampIds,occlusion:blocked.occlusion,seconds:stampSeconds});
  console.log('QA photo stamp segment seconds',stampSeconds.toFixed(2));
  await openSettingsViaPhone(page);await page.locator('#save-progress').click();
  assert.deepEqual([...(await readSave()).journey.photoStamps].sort(),stampIds);
  const clearStampCache=key=>{
   const save=JSON.parse(localStorage.getItem(key));
   if(!save?.journey)return;
   delete save.journey.photoStamps;
   localStorage.setItem(key,JSON.stringify(save));
  };
  await page.evaluate(clearStampCache,storageKey);
  assert.equal((await readSave()).journey.photoStamps,undefined);
  // The old document writes a fresh progress snapshot on pagehide.
  await page.addInitScript(clearStampCache,storageKey);
  await page.reload({waitUntil:'domcontentloaded'});await boot(page);
  assert.equal((await readSave()).journey.photoStamps,undefined);
  await page.locator('#start-button').click();
  await page.locator('#welcome').waitFor({state:'hidden'});
  await page.keyboard.press('b');
  const recovered=await page.locator('.photo-stamp-wall .visited').evaluateAll(entries=>entries.map(entry=>entry.dataset.photoStampId).sort());
  assert.deepEqual(recovered,stampIds);
  evidence.checks.push({name:'deleted-photo-stamps-recovered',passed:true,stamps:recovered});
  return {legacyPhoto,legacyReceipt};
 }catch(error){
  await page.screenshot({path:artifact('stamp-failure.png'),timeout:10000}).catch(()=>{});
  throw error;
 }finally{await page.close();}
}
await mkdir(outputDir,{recursive:true});
await access(join(browserRoot,'build-info.json'));
const socket=createServer();
socket.listen(0,'127.0.0.1');
await once(socket,'listening');
const port=socket.address().port;
await new Promise((resolve,reject)=>socket.close(e=>e?reject(e):resolve()));
const preview=spawn(process.execPath,['scripts/serve.mjs',browserRoot],{
 env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','inherit'],windowsHide:true,
});
const previewExit=once(preview,'exit');
const baseUrl='http://127.0.0.1:'+port;
let browser,page;
const watchdog=setTimeout(()=>{
 console.error('Browser QA deadline exceeded');
 preview.kill();
 void browser?.close();
},Number(process.env.BROWSER_QA_TIMEOUT_MS)||1200000);
const interrupt=()=>{preview.kill();void browser?.close();process.exitCode=130;};
process.once('SIGINT',interrupt);
try{
 await Promise.race([once(preview.stdout,'data'),previewExit.then(()=>{throw Error('dist preview exited');})]);
 const gpuFlags=nativeGpu?['--use-angle=d3d11','--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,
   args:[...gpuFlags,'--enable-webgl','--ignore-gpu-blocklist']});
 page=await browser.newPage({viewport,deviceScaleFactor:1,serviceWorkers:'block'});
 observe(page);
 const close=id=>page.locator(`[data-close="${id}"]`).click();
 const readSave=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),storageKey);
 const state=()=>page.evaluate(()=>window.__game.world.getState());
 const mapPixels=()=>page.locator('#mini-map').evaluate(canvas=>{
  const {width:size}=canvas,{data}=canvas.getContext('2d').getImageData(0,0,size,size);
  const marker=[];
  let route=0;
  for(let i=0;i<data.length;i+=4){
   const [r,g,b]=data.subarray(i,i+3);
   if(r===116&&g===25&&b===150)marker.push([i/4%size,Math.floor(i/4/size)]);
   if(r===217&&g===78&&b===42)route++; // drawMapNavigation uses #d94e2a
  }
  return {size,marker,route};
 });
 const nextLabel=page.locator('#mini-next-stop');
 const clearMap=async()=>{
  assert.equal(await nextLabel.textContent(),'');
  assert.equal(await nextLabel.isHidden(),true);
  const {marker,route}=await mapPixels();
  assert.deepEqual([marker.length,route],[0,0]);
 };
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
 const mobileOnly=process.env.BROWSER_QA_MOBILE_ONLY==='1';

 const mobileViewports=[{width:390,height:640},{width:390,height:844},{width:844,height:390}]
  .filter(({width,height})=>!process.env.BROWSER_QA_MOBILE_VIEWPORT||process.env.BROWSER_QA_MOBILE_VIEWPORT===`${width}x${height}`);
 async function checkTouchScenes(){
  for(const viewport of mobileViewports)await checkMobile(browser,baseUrl,boot,viewport);
 }
 const characterOnly=process.env.BROWSER_QA_CHARACTER_ONLY==='1';
 if(!mobileOnly)await checkCharacterCreator(browser,baseUrl,boot);
 if(!mobileOnly&&!characterOnly){
 // Each scenario owns its browser context and origin storage. Run independent
 // journeys alongside the desktop journey under the same suite deadline.
 const independentScenes=async()=>{
  await checkWuyiTransit(browser,baseUrl,boot);
  await checkTouchScenes();
  await checkOfflineTravel(browser,baseUrl,boot);
  await checkOrangeTip(browser,baseUrl,boot);
 };
 const desktopJourney=async()=>{

 await page.goto(new URL('?debug=1',baseUrl).href,{waitUntil:'domcontentloaded'});
 console.log('QA loading');
 await boot(page);
 assert.equal(await page.locator('#touch-controls').isVisible(),false);
 evidence.webgl=await page.evaluate(()=>{
  const gl=document.querySelector('#world').getContext('webgl2');
  const ext=gl?.getExtension('WEBGL_debug_renderer_info');
  return gl&&{version:gl.getParameter(gl.VERSION),renderer:ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)};
 });
 assert.match(evidence.webgl?.version??'',/WebGL 2/);
 assert.match(evidence.webgl?.renderer??'',nativeGpu?/D3D11/i:/SwiftShader/i);
 assert.deepEqual(errors,[]);
 await page.screenshot({path:artifact('welcome.png')});
 console.log('QA ready');
 assert.match(await page.locator('#start-button').textContent(),/^进入世界$/);
 await enterNewWorld(page);
 await page.locator('#topbar').waitFor();
 assert.equal(await page.locator('#objectives').count(),0);
 assert.equal(await page.locator('#first-photo-hint').count(),0);
 for(const [button,panel] of [['journey-button','journey-panel'],['album-button','album-panel'],['guide-button','guide-panel'],['camera-button',null]]){
  await openPlayTool(page,button.replace('-button',''));
  if(panel)await page.locator(`#${panel} [data-close]`).click();
  else await page.locator('#exit-photo').click();
 }
 assert.equal(await page.locator('#touch-controls').isVisible(),false);
 await openSettingsViaPhone(page);
 await page.evaluate(()=>window.__game.setTestTime(12));
 const sound=page.locator('#sound-button');
 const musicVolume=page.locator('#music-volume');
 assert.equal(await musicVolume.inputValue(),'40');
 await musicVolume.fill('27');
 assert.equal(await page.locator('#sound-volume').inputValue(),'35');
 if(await sound.getAttribute('aria-checked')!=='true')await sound.click();
 assert.equal(await sound.getAttribute('aria-checked'),'true');
 // The spawn point is inside a mapped green area. Use the existing street
 // photo pose to exercise the clock-driven tracks away from that area.
 await page.waitForFunction(()=>window.__game.audio.evidence().music?.track==='park-green');
 const musicStartPose=await state();
 assert.equal(await page.evaluate(p=>window.__game.world.restore(p),photoPoses[1]),true);
 await page.waitForFunction(()=>window.__game.audio.evidence().music?.track==='street-day');
 await page.evaluate(()=>window.__game.setTestTime(21));
 await page.waitForFunction(()=>window.__game.audio.evidence().music?.track==='street-night');
 const guideStarted=await page.evaluate(()=>window.__game.audio.playGuide({
  audioPath:'assets/audio/guides-v2/primary/cs-a-2025-0007.ogg',
 }));
 assert.equal(guideStarted,true);
 await page.waitForFunction(()=>{
  const {guide,music}=window.__game.audio.evidence();
  return guide.status==='playing'&&music.ducked&&music.target===.27*.28;
 });
 await page.evaluate(()=>window.__game.audio.stopGuide());
 await page.waitForFunction(()=>window.__game.audio.evidence().music?.target===.27);
 const renderDelta=await page.evaluate(async()=>{
  const {world,audio}=window.__game;
  const scene=world.debug.getRoomTestContext().scene,clock=world.getClockState();
  const original=scene.onBeforeRender;
  let lights=0;
  scene.onBeforeRender=function(...args){
   original.apply(this,args);
   // Count a shadow pass in both frames, independent of the refresh interval.
   args[0].shadowMap.needsUpdate=true;
   lights=0;
   this.traverse(object=>{
    if(object.isPointLight)lights++;
    if(object.isLight&&object.castShadow&&object.shadow)object.shadow.needsUpdate=true;
   });
  };
  try{
   const counts=()=>{world.setTimeOfDay(clock.hour);world.render();return [world.getSceneEvidence().renderCalls,lights];};
   counts(); // Warm the same renderer and camera before measuring both states.
   const audible=counts();
   void audio.setMusicVolume(0);
   const silent=counts();
   void audio.setMusicVolume(.27);
   return audible.map((value,index)=>value-silent[index]);
  }finally{scene.onBeforeRender=original;world.restoreClock(clock);}
 });
 assert.deepEqual(renderDelta,[0,0]);
 await sound.click();
 assert.equal(await page.evaluate(()=>window.__game.audio.evidence().music.voices),0);
 await page.evaluate(()=>window.__game.resetRealtimeClock());
 assert.equal(await page.evaluate(p=>window.__game.world.restore(p),musicStartPose),true);
 await close('settings-panel');
 evidence.checks.push({name:'bgm-real-decode-crossfade-guide-duck-and-mute',passed:true,renderDelta});
 await page.keyboard.press('h');
 await page.locator('#help-panel').waitFor();
 assert.match(await page.locator('#help-panel').textContent(),/R \/ G.*骑行或下车.*车铃.*B \/.*星城手账/s);
 await close('help-panel');
 const before=await state();
 await page.evaluate(distance=>window.qaWalkStart=distance,before.distanceWalked);
 await move(()=>window.__game.world.getState().distanceWalked>window.qaWalkStart+.6);
 const after=await state();
 evidence.checks.push({name:'keyboard-walk',before,after,passed:after.distanceWalked>before.distanceWalked+.5});
 assert.ok(after.distanceWalked>before.distanceWalked+.5,'键盘行走没有发生有效位移');
 await page.screenshot({path:artifact('walking.png')});
 console.log('QA keyboard walk passed');
 await page.waitForFunction(()=>{const {x,z}=window.__game.world.getState().velocity;return Math.hypot(x,z)<.35;});
 // R only mounts a nearby vehicle. Resume a riding save and park the bike
 // here before exercising remount, pedaling, the bell and dismount.
 assert.ok(await page.evaluate(async()=>{
  const {world}=window.__game;
  const {x,y,z,yaw,distanceWalked}=world.getState();
  return world.restore({x,y,z,yaw,distanceWalked,mobility:{version:1,vehicleKind:'bike',mode:'ride',heading:yaw,speed:0,distanceRidden:0}});
 }));
 assert.equal((await state()).mobility.mode,'ride');
 await page.keyboard.press('r');
 await page.waitForFunction(()=>window.__game.world.getState().mobility.mode==='walk');
 await page.keyboard.press('r');
 await page.waitForFunction(()=>window.__game.world.getState().mobility.mode==='ride');
 await move(()=>window.__game.world.getState().mobility.distanceRidden>.8);
 await observeBell();
 await page.keyboard.press('g');
 await page.waitForFunction(()=>window.qaBell===true);
 await page.keyboard.press('r');
 await page.waitForFunction(()=>window.__game.world.getState().mobility.mode==='walk');
 evidence.checks.push({name:'ride-pedal-bell-dismount',passed:true,distance:(await state()).mobility.distanceRidden});

 await openSettingsViaPhone(page);
 assert.equal(await page.locator('#time-setting,#time-hour,#time-flow').count(),0);
 await close('settings-panel');
 const override=await page.evaluate(()=>{
  window.__game.setTestTime(19,{playing:true});
  return window.__game.world.getClockState();
 });
 assert.deepEqual([override.kind,override.hour,override.playing],['clock',19,true]);
 await page.evaluate(()=>window.__game.setTestTime(12));
 const clock=page.locator('#world-time'),oldClock=page.locator('#time-easter-egg');
 assert.equal(await oldClock.isVisible(),false);
 const unlocked=await clock.evaluate(button=>{
  let detail;
  window.addEventListener('block-changsha:time-easter-egg',event=>{detail=event.detail;},{once:true});
  for(let i=0;i<5;i++)button.click();
  return detail;
 });
 assert.deepEqual(unlocked,{unlocked:true,hour:12,mode:'day'});
 await oldClock.locator('[data-hour="21"]').click();
 assert.deepEqual((await readSave()).clockV1,{kind:'clock',hour:21,playing:false});
 await page.locator('#time-easter-egg-reset').click();
 assert.equal(await oldClock.isVisible(),false);
 assert.equal((await state()).clock.kind,'realtime');
 await page.keyboard.press('c');
 await page.locator('#photo-time').selectOption('sunset');
 assert.equal((await state()).clock.hour,17.5);
 await page.locator('#exit-photo').click();
 assert.equal((await state()).clock.kind,'realtime');
 evidence.checks.push({name:'realtime-test-override-photo-and-easter-egg',passed:true});

 await page.keyboard.press('b');
 await page.locator('#journey-panel').waitFor();
 const themeButtons=page.locator('#passport-itineraries [data-passport="start"]');
 const themes=await themeButtons.evaluateAll(buttons=>buttons.map(b=>b.dataset.value));
 assert.deepEqual(themes,['orange-isle','yuelu-mountain','yanghu-wetland','houhu-art-park','old-town','xiangjiang-night','yanghu-houhu-ride','xiangjiang-culture']);
 const planned=[];
 const go=page.locator('#passport-itineraries [data-passport="go"]');
 {
   const theme='yanghu-wetland';
   await themeButtons.and(page.locator(`[data-value="${theme}"]`)).click();
   await page.evaluate(async ()=>{
    const {buildItineraries}=await import('/src/itineraries.mjs');
    const {world:{x,z}}=buildItineraries().find(t=>t.id==='yanghu-wetland').stops[0].destination;
    const {chunkSize,chunks}=window.__game.manifest;
    const source=chunks[`${Math.floor(x/chunkSize)}_${Math.floor(z/chunkSize)}`];
    if(!source)throw Error('Missing retry fixture chunk');
    // The toast expires while Playwright is waiting for the route controls.
    // Record the actual DOM notice during the injected failure.
    const notices=[];
    const observer=new MutationObserver(records=>{
     for(const record of records)for(const node of record.addedNodes)notices.push(node.textContent);
    });
    observer.observe(document.querySelector('#toast'),{childList:true});
    window.qaFinishTimeoutNotices=()=>{observer.disconnect();return notices;};
    const fetchOriginal=window.fetch,target=new URL(source,location.href).href;
    window.fetch=(input,options)=>{
     if(new URL(input,location.href).href!==target)return fetchOriginal(input,options);
     window.qaChunkTimedOut=true;
     return Promise.reject(new DOMException('Injected destination fetch timeout','AbortError'));
    };
    window.qaRestoreDestinationFetch=()=>{window.fetch=fetchOriginal;};
   });
   await go.click();
   await page.waitForFunction(()=>!document.querySelector('#auto-walk').disabled,null,{timeout:90000});
   await page.evaluate(()=>window.qaRestoreDestinationFetch());
   assert.equal(await page.evaluate(()=>window.qaChunkTimedOut),true);
   assert.match((await page.evaluate(()=>window.qaFinishTimeoutNotices())).join('\n'),/目的地地图未能加载/);
   assert.equal(await page.evaluate(()=>window.__game.route),null);
   assert.equal((await readSave()).journey.explorationV1.active.paused,true);
   assert.equal((await readSave()).routeItineraryStopKey,null);
   await go.click();
   await page.waitForFunction(()=>!document.querySelector('#auto-walk').disabled,null,{timeout:180000});
   assert.ok(await page.evaluate(()=>window.__game.route?.itineraryStopKey?.startsWith('yanghu-wetland:')),
    await page.locator('#toast').textContent());
   await page.keyboard.press('b');
   await page.locator('#passport-itineraries [data-passport="end"]').click();
   evidence.checks.push({name:'destination-chunk-timeout-retry',passed:true});
 }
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
  if(theme==='orange-isle'){
   const {size,marker,route:line}=await mapPixels();
   const {x,z,destination,name}=await page.evaluate(()=>{
    const game=window.__game;
    return {...game.world.getState(),destination:game.route.destination.world,name:game.route.name};
   });
   const dx=destination.x-x,dz=destination.z-z,delta=Math.max(Math.abs(dx),Math.abs(dz));
   assert.ok(delta>220);
   const inset=size/2-30,edge=[size/2+dx/delta*inset,size/2+dz/delta*inset];
   assert.ok(marker.length>=12&&marker.every(([x,y])=>Math.hypot(x-edge[0],y-edge[1])<12),JSON.stringify({edge,marker}));
   // The inset anchor can land in the hollow notch of a rotated arrow.
   assert.ok(marker.some(([x,y])=>Math.hypot(x+.5-edge[0],y+.5-edge[1])<4));
   assert.ok(line>0);
   assert.equal(await nextLabel.textContent(),'下一站 · '+name);
   assert.equal(await nextLabel.isVisible(),true);
   const {labelTop,mapBottom}=await nextLabel.evaluate(label=>({
    labelTop:label.getBoundingClientRect().top,mapBottom:document.querySelector('#mini-map').getBoundingClientRect().bottom,
   }));
   assert.ok(labelTop>=mapBottom);
  }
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
    const start={x:(x+adjacent.x)/2,z:(z+adjacent.z)/2,yaw,
      mobility:{version:1,vehicleKind:'bike',mode:'ride',heading:yaw,speed:0,distanceRidden:999}};
    return {stop,start,restored:await game.world.restore(start)};
   });
   assert.equal(station.restored,true);
   await page.locator('#journey-panel').waitFor({state:'hidden'});
   assert.equal(await page.evaluate(p=>window.__game.world.getScenicArrival(p),station.stop.destination),null);
   await page.waitForFunction(()=>document.querySelector('#mini-next-stop').textContent==='');
   const {size,marker,route:line}=await mapPixels();
   const bounds=axis=>[Math.min(...marker.map(pixel=>pixel[axis])),Math.max(...marker.map(pixel=>pixel[axis]))];
   assert.ok(marker.length>=20&&line>0);
   const [left,right]=bounds(0),[top,bottom]=bounds(1);
   assert.ok(right-left>=12&&bottom-top>=12&&right-left<=17&&bottom-top<=17);
   const center=[(left+right)/2,(top+bottom)/2];
   assert.ok(Math.hypot(center[0]-size/2,center[1]-size/2)<35);
   assert.ok(marker.every(([x,y])=>Math.hypot(x-center[0],y-center[1])>4));
   const rideMilestone=page.locator('#passport-milestones li').filter({hasText:'首骑 1 公里'}).locator('span');
   assert.equal((await state()).mobility.distanceRidden,999);
   await page.keyboard.press('b');
   assert.equal(await rideMilestone.textContent(),'999/1000');
   await close('journey-panel');
   assert.equal((await state()).mobility.mode,'ride');
   await page.keyboard.press('r');
   assert.equal((await state()).mobility.mode,'walk');
   await page.keyboard.press('r');
   assert.equal((await state()).mobility.mode,'ride');
   await page.keyboard.press('r');
   assert.equal((await state()).mobility.mode,'walk');
   // Switching vehicles cancels active guidance. Resume this same pinned
   // stop from the passport before riding the final approach.
   assert.equal(await page.evaluate(()=>window.__game.route),null);
   assert.equal((await readSave()).journey.explorationV1.active.paused,true);
   await page.keyboard.press('b');
   await go.click();
   await page.waitForFunction(key=>window.__game.route?.itineraryStopKey===key,station.stop.key,{timeout:150000});
   assert.equal(await page.evaluate(p=>window.__game.world.restore(p),station.start),true);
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
   assert.ok(arrival.mobility.mode==='ride'&&arrival.mobility.distanceRidden-999>5);
   await page.waitForFunction(()=>window.__game.route===null);
   await page.locator('#route-card').waitFor({state:'hidden'});
   await clearMap();
   const savedArrival=await readSave();
   const receipts=savedArrival.journey.explorationV1.active.receipts;
   assert.deepEqual(Object.keys(receipts),[station.stop.key]);
   assert.deepEqual(receipts[station.stop.key],{stopKey:station.stop.key,...arrival.reached,at:receipts[station.stop.key].at});
   assert.ok(Number.isFinite(Date.parse(receipts[station.stop.key].at)));
   assert.equal(savedArrival.routeItineraryStopKey,null);
   assert.ok(savedArrival.mobility.distanceRidden>1000);
   await page.keyboard.press('b');
   assert.equal(await rideMilestone.textContent(),'✓ 1000/1000');
   await close('journey-panel');
   await page.evaluate(()=>window.__game.setManualSimulation(false));
   returnPosition.mobility.distanceRidden=savedArrival.mobility.distanceRidden;
   assert.equal(await page.evaluate(p=>window.__game.world.restore(p),returnPosition),true);
   evidence.checks.push({name:'ride-itinerary-arrival',passed:true,receipts});
  }
  if(!await page.locator('#journey-panel').isVisible())await page.keyboard.press('b');
  await page.locator('#passport-itineraries [data-passport="end"]').click();
  if(theme==='orange-isle')await clearMap();
 }
 evidence.checks.push({name:'passport-network-route',passed:true,themes,planned});
 evidence.checks.push({name:'minimap-next-stop-pixels',passed:true,cases:['off-map arrow','in-map hollow marker','cancel clear','arrival clear']});
 await close('journey-panel');
 console.log('QA passport route passed');

 await page.keyboard.press('m');
 await page.locator('#map-panel').waitFor();
 assert.equal(await page.locator('#map-panel').isVisible(),true);
 await page.locator('#poi-search').fill('杜甫');await page.locator('.poi-row').first().waitFor();
 await page.screenshot({path:artifact('city-map.png')});
 await page.evaluate(()=>{
  const {world}=window.__game,original=world.planPlaceRoute;
  world.planPlaceRoute=async (...args)=>{
   world.planPlaceRoute=original;
   const result=await original(...args);
   const gate=Promise.withResolvers();
   window.qaReleaseCancelled=gate.resolve;
   await gate.promise;
   return result;
  };
 });
 await page.locator('.poi-row').first().click();
 await page.locator('.poi-route-button').click();
 await page.waitForFunction(()=>window.qaReleaseCancelled,null,{timeout:90000});
 await page.locator('.poi-route-button').filter({hasText:'取消规划'}).click();
 await page.evaluate(async ()=>{
  window.qaReleaseCancelled();
  await new Promise(requestAnimationFrame);
 });
 assert.equal((await readSave()).routePoiId,null);
 assert.equal(await page.evaluate(()=>window.__game.route),null);
 console.log('QA map passed');
 evidence.checks.push({name:'map-search',passed:true});
 await close('map-panel');
 await page.locator('#minimap-button').click();
 await page.locator('#poi-search').fill('橘子洲');
 await page.locator('#poi-list').getByText('橘子洲',{exact:true}).click();
 await page.locator('.poi-route-button').click();
 await page.waitForFunction(()=>!document.querySelector('#auto-walk').disabled,null,{timeout:90000});
 assert.equal(await page.evaluate(()=>window.__game.route?.reachable),true,await page.locator('#toast').textContent());
 await page.locator('#cancel-route').click();
 assert.equal(await page.evaluate(()=>window.__game.route),null);
 assert.equal((await state()).autoWalk,false);
 assert.equal((await readSave()).routePoiId,null);
 evidence.checks.push({name:'minimap-search-plan-cancel',passed:true});
 console.log('QA minimap route and cancel passed');
 await page.keyboard.press('c');await page.locator('#shutter').click();
 await page.waitForFunction(()=>window.__game.photo?.size>1000,{timeout:30000});
 const photo=await page.evaluate(()=>({type:window.__game.photo.type,size:window.__game.photo.size}));
 assert.equal(photo.type,'image/png');
 await page.locator('#save-photo').click();
 await page.waitForFunction(()=>document.querySelector('#save-photo').textContent==='已存入相册');
 assert.equal(await page.locator('#save-photo').textContent(),'已存入相册');
 await page.screenshot({path:artifact('photo-preview.png')});
 const downloading=page.waitForEvent('download');await page.locator('#download-photo').click();
 const downloaded=await downloading;await downloaded.saveAs(artifact('photo.png'));
 const png=await readFile(artifact('photo.png'));assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(png.readUInt32BE(16),1920);assert.equal(png.readUInt32BE(20),1080);
 evidence.checks.push({name:'photo-download',passed:true,width:1920,height:1080,bytes:png.length});
 console.log('QA photo passed');
 evidence.checks.push({name:'photo-png-and-indexeddb',passed:true,...photo});
 await close('photo-preview');await page.locator('#exit-photo').click();
 await page.keyboard.press('p');await page.locator('.album-item').first().waitFor({state:'visible'});assert.equal(await page.locator('.album-item').count(),1);
 await close('album-panel');
 await openSettingsViaPhone(page);
 const quality=page.locator('#quality-setting');
 for(const tier of ['high','medium','low']){
  await quality.selectOption(tier);
  assert.equal(await page.evaluate(()=>localStorage.getItem('block-changsha-quality')),tier);
 }
 if(await sound.getAttribute('aria-checked')==='false')await sound.click();
 await page.locator('#sound-volume').fill('63');
 await sound.click();
 await page.locator('#save-progress').click();
 await close('settings-panel');
 await page.keyboard.press('h');
 const stored=await readSave();
 assert.ok(stored.distanceWalked>.5);await page.reload({waitUntil:'domcontentloaded'});await boot(page);
 await page.locator('#start-button').click();
 await page.locator('#welcome').waitFor({state:'hidden'});
 await page.locator('#help-panel').waitFor();
 await close('help-panel');
 await openSettingsViaPhone(page);
 assert.equal(await quality.inputValue(),'low');
 assert.equal(await sound.getAttribute('aria-checked'),'false');
 assert.equal(await page.locator('#sound-volume').inputValue(),'63');
 assert.equal(await musicVolume.inputValue(),'27');
 await quality.selectOption('medium');
 await close('settings-panel');
 evidence.checks.push({name:'quality-volume-mute-help-reload',passed:true});
 const restored=await state();
 assert.ok(Math.hypot(restored.x-stored.x,restored.z-stored.z)<1);
 assert.equal(restored.mobility.mode,'walk');
 assert.ok(restored.mobility.distanceRidden>1000);
 assert.equal(restored.clock.kind,'realtime');
 assert.equal(restored.clock.playing,true);
 evidence.checks.push({name:'progress-reload',passed:true,stored:{x:stored.x,z:stored.z},restored:{x:restored.x,z:restored.z,mobility:restored.mobility.mode,clock:restored.clock}});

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
 const openNearbyGuide=async title=>{
  // Restoring a far tile changes the available E target. Wait for the game
  // to present that target and clear the previous interaction before input.
  await page.locator('#world').focus();
  await page.waitForFunction(name=>{
   const game=window.__game;
   const shown=game.getDisplayedInteraction(),place=game.world.getPlaceInteractionCandidate()?.place;
   return !document.body.dataset.panel&&!game.world.getInteractionCandidate()&&
    shown?.action==='place-interact'&&place?.name===name&&shown.targetId==='place:'+(place.id??place.name);
  },title);
  await page.keyboard.press('e');
  await page.locator('#place-panel').waitFor();
  assert.equal(await page.locator('#place-title').textContent(),title);
 };
 for(const [name,sourceKey] of [['贾谊故居','way/1561869870'],['航务局旧址','way/1527129546']]){
  const approach=await page.evaluate(async key=>{
   const {world}=window.__game;
   const {CITY_ITINERARIES}=await import('/src/itineraries.mjs');
   const stop=CITY_ITINERARIES.flatMap(t=>t.stops).find(s=>
    s.poiId===(key==='way/1561869870'?'cs-prd-94383b3f5e':'osm-way-1527129546'));
   return world.restore(stop.destination.world);
  },sourceKey);
  assert.equal(approach,true);
  await openNearbyGuide(name);
  assert.match(await page.locator('#place-basis').textContent(),/OSM.*估算/);
  assert.ok((await page.locator('#place-description').textContent()).length>10);
  await close('place-panel');
 }
 evidence.checks.push({name:'historic-memorial-guides',passed:true,places:2});
 const guides=[
  ['江神庙','isle-jiangshen:entry','-4_-1',0,/参考照片.*场景估算/,/深色窗格.*层叠的屋檐/],
  ['橘子洲青年毛泽东艺术雕塑','orange-isle:sculpture:arrival','-5_3',-1,/公共游道.*场景估算/,/发梢向后扬起/],
  ['爱晚亭','aiwan-pavilion:entry-route','-7_1',0,/参考照片.*场景估算/,/朱红立柱/],
  ['岳麓书院','academy-axis:axis-tour','-7_1',0,/参考照片.*场景估算/,/门厅、庭院和讲堂/],
 ];
 for(const [name,id,owner,end,basis,description] of guides){
  const approach=await page.evaluate(async ({id,owner,end})=>{
   const {world,manifest}=window.__game;
   const [x,z]=owner.split('_').map(index=>(Number(index)+.5)*manifest.chunkSize);
   await world.restore({x,z}); // Load the owner before reading its assembled guide approach.
   const path=world.getWalkConnectionEvidence().records.find(r=>r.id===id&&r.owner===owner);
   return path?world.restore(path.points.at(end)):false;
  },{id,owner,end});
  assert.equal(approach,true,id);
  await openNearbyGuide(name+'建筑导览');
  assert.match(await page.locator('#place-basis').textContent(),basis);
  assert.match(await page.locator('#place-description').textContent(),description);
  await close('place-panel');
 }
 evidence.checks.push({name:'assembled-landmark-guides',passed:true,places:guides.map(([name])=>name)});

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
  // The isolated bridge fixture has no rental point. Bring a saved bike to
  // each bank, dismount and remount it through the normal keyboard controls.
  assert.equal(await page.evaluate(p=>window.__game.world.restore(p),{...from,yaw,
   mobility:{version:1,vehicleKind:'bike',mode:'ride',heading:yaw,speed:0,distanceRidden:0}}),true);
  assert.ok(bridgeLoads>0);
  assert.equal((await state()).mobility.mode,'ride');
  await page.keyboard.press('r');
  assert.equal((await state()).mobility.mode,'walk');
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
 await page.close();
 page=null;
 const legacyFixture=await checkPhotoStamps(browser,baseUrl,boot);
 const legacy=await browser.newPage({viewport,deviceScaleFactor:1,serviceWorkers:'block'});
 observe(legacy);
 const {legacyPhoto,legacyReceipt}=legacyFixture;
 await legacy.route('**/qa-legacy-seed',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Legacy album fixture</title>'}));
 await legacy.goto(baseUrl+'/qa-legacy-seed');
 const legacySeed=await legacy.evaluate(async ({bytes,...photo})=>{
  const request=indexedDB.open('block-changsha-album',1);
  request.onupgradeneeded=()=>{
   const photos=request.result.createObjectStore('photos',{keyPath:'id'});
   const visibleSubjects=photo.visibleSubjects.filter(s=>s.osmId==='52072595')
    .map(({name,osmId,visibleSamples})=>({name,osmId,visibleSamples}));
   photos.add({...photo,width:320,height:180,visibleSubjects,blob:new Blob([Uint8Array.from(bytes)],{type:'image/png'})});
  };
  const db=await new Promise((resolve,reject)=>{
   request.onsuccess=()=>resolve(request.result);
   request.onerror=()=>reject(request.error);
  });
  try{return {version:db.version,stores:[...db.objectStoreNames]};}
  finally{db.close();}
 },legacyPhoto);
 assert.deepEqual(legacySeed,{version:1,stores:['photos']});
 await legacy.addInitScript(({key,save})=>localStorage.setItem(key,JSON.stringify(save)),{key:storageKey,
  save:{x:stored.x,y:stored.y,z:stored.z,distanceWalked:stored.distanceWalked,time:'night',visited:[]}});
 await legacy.goto(new URL('?debug=1',baseUrl).href,{waitUntil:'domcontentloaded'});await boot(legacy);
 await legacy.locator('#start-button').click();await legacy.locator('#welcome').waitFor({state:'hidden',timeout:120000});
 const old=await legacy.evaluate(()=>window.__game.world.getState());
 assert.ok(Math.hypot(old.x-stored.x,old.z-stored.z)<1);
 assert.equal(old.mobility.mode,'walk');
 assert.equal(old.clock.kind,'realtime');
 assert.equal(old.clock.playing,true);
 const migrated=await legacy.evaluate(readAlbum,{includeBytes:true});
 assert.equal(migrated.version,2);
 assert.deepEqual(migrated.stamps,[legacyReceipt]);
 assert.equal(migrated.photos.length,1);
 assert.equal(migrated.photos[0].id,legacyPhoto.id);
 assert.deepEqual(migrated.photos[0].bytes,legacyPhoto.bytes);
 await legacy.keyboard.press('b');
 assert.deepEqual(await legacy.locator('.photo-stamp-wall .visited').evaluateAll(entries=>
  entries.map(entry=>entry.dataset.photoStampId)),[legacyReceipt.id]);
 await legacy.keyboard.press('Escape');
 const paused=await legacy.evaluate(async key=>{
   const game=window.__game,canvas=document.querySelector('#world');
   let pumps=0;
   const pump=game.world.pumpStreaming;
   game.world.pumpStreaming=(...args)=>{pumps++;return pump(...args);};
   const canceled=!canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const save=JSON.parse(localStorage.getItem(key));
   game.world.pumpStreaming=pump;
   return {pumps,canceled,version:save.worldVersion===game.manifest.buildingExteriors.chunksSha256};
 },storageKey);
 assert.deepEqual(paused,{pumps:0,canceled:true,version:true});
 assert.ok(await legacy.locator('#graphics-recovery').isVisible());
 // The first recovery automatically resumes the game on low quality.
 await legacy.evaluate(()=>{
  const {world}=window.__game,render=world.render;
  window.qaRestoredFrames=0;
  world.render=(...args)=>{const result=render(...args);window.qaRestoredFrames++;return result;};
  document.querySelector('#world').dispatchEvent(new Event('webglcontextrestored'));
 });
 await legacy.waitForFunction(()=>window.qaRestoredFrames>=2);
 assert.ok(await legacy.locator('#graphics-recovery').isHidden());
 assert.equal(await legacy.locator('#quality-setting').inputValue(),'low');
 await legacy.close();
 const changed=await browser.newPage({viewport});
 await changed.addInitScript(key=>localStorage.setItem(key,JSON.stringify({
   worldVersion:'old-map',x:12345,z:54321,distanceWalked:987,visited:[],
 })),storageKey);
 await changed.goto(new URL('?debug=1',baseUrl).href);
 await boot(changed);
 await changed.locator('#start-button').click();
 await changed.locator('#welcome').waitFor({state:'hidden'});
 const resumed=await changed.evaluate(()=>{
   const {world,manifest}=window.__game;
   const {x,z,distanceWalked}=world.getState();
   return {offset:Math.hypot(x-manifest.start.x,z-manifest.start.z),distanceWalked};
 });
 assert.ok(resumed.offset<1);
 assert.equal(resumed.distanceWalked,987);
 await changed.close();
 evidence.checks.push({name:'legacy-progress-reload',passed:true});
 evidence.checks.push({name:'legacy-native-album-migration',passed:true,versions:[1,2],bytes:legacyPhoto.bytes.length,stamp:legacyReceipt.id});

 return themes.length;
 };
 const [,themeCount]=await Promise.all([independentScenes(),desktopJourney()]);
 assert.deepEqual(errors,[]);
 evidence.passed=true;
 console.log(JSON.stringify({checks:evidence.checks.length,webgl:evidence.webgl,performance:evidence.performance,themes:themeCount,
  reload:true,legacy:true,errors:errors.length},null,2));
 }else if(mobileOnly){
 await checkTouchScenes();
 evidence.passed=true;
 console.log(JSON.stringify({mobileOnly:true,checks:evidence.checks.length,errors:errors.length},null,2));
 }else{
  evidence.passed=true;
 }
}catch(e){evidence.passed=false;evidence.failure=e.stack;await page?.screenshot({path:artifact('failure.png'),timeout:10000}).catch(()=>{});throw e;}
finally{
 clearTimeout(watchdog);process.removeListener('SIGINT',interrupt);
 preview.kill();
 await Promise.all([previewExit,browser?.close()]);
 evidence.finishedAt=new Date().toISOString();
 await writeFile(artifact('browser-check.json'),JSON.stringify(evidence,null,2));
}

async function checkWuyiTransit(browser,baseUrl,boot){
 const start={x:-2825,y:62.6,z:115,yaw:0,pitch:0};
 const spaces=['wuyi-portal-6C','wuyi-station-ne','wuyi-portal-6D'];
 for(const mode of ['first','third']){
  const firstError=errors.length;
  const page=await browser.newPage({viewport:{width:960,height:540},reducedMotion:'reduce',serviceWorkers:'block'});
  observe(page);
  page.setDefaultTimeout(120000);
  const state=()=>page.evaluate(()=>window.__game.world.getTravelState());
  const close=id=>page.locator(`[data-close="${id}"]`).click();
  const scale=()=>page.locator('#map-scale').textContent();
  const map=page.locator('#city-map');
  const paint=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const marker=()=>page.evaluate(()=>window.wuyiMapMarker);
  const openMap=async pattern=>{
   await page.keyboard.press('m');
   await page.locator('#map-panel').waitFor();
   await page.waitForFunction(pattern=>new RegExp(pattern).test(document.querySelector('#map-scale').textContent),pattern);
   await paint();
   return scale();
  };
  const miniBadge=expected=>page.waitForFunction(expected=>{
   const canvas=document.querySelector('#mini-map');
   const {data}=canvas.getContext('2d').getImageData(0,4,canvas.width,22);
   return data.some((r,i)=>i%4===0&&r===22&&data[i+1]===61&&data[i+2]===74)===expected;
  },expected);
  const openGuide=async exit=>{
   assert.equal(await page.evaluate(()=>window.__game.world.getPlaceInteractionCandidate()?.place.priorityOverNpc),true);
   await page.keyboard.press('e');
   await page.locator('#place-panel').waitFor();
   assert.match(await page.locator('#place-title').textContent(),new RegExp(exit));
   assert.equal(await page.locator('#place-basis').textContent(),'五一广场地下通道');
   assert.match(await page.locator('#place-basis-disclosure').textContent(),/推算.*尚未按实测站厅还原/);
   assert.match(await page.locator('#place-description').textContent(),/估算重建/);
   assert.match(await page.locator('#place-description').textContent(),/乘车区域.*未建/);
  };
  const angle=theta=>Math.atan2(Math.sin(theta),Math.cos(theta));
  const advance=async ms=>{
   // Keep frame intervals below the application's catch-up cap.
   for(let remaining=ms;remaining>0;remaining-=100)await page.clock.fastForward(Math.min(100,remaining));
  };
  async function walkTo({x,z},canDetour=true){
   for(let attempt=0;attempt<10;attempt++){
    const from=await state();
    if(Math.hypot(x-from.x,z-from.z)<.34)return true;
    const yaw=Math.atan2(x-from.x,from.z-z);
    // Transport latency cannot determine how long the physical W key is held.
    // Advance the Chromium clock while the app consumes the real input events.
    for(let left=Math.round(angle(yaw-from.yaw)/.0026);left;){
     const dx=Math.max(-365,Math.min(365,left));
     await page.mouse.move(480,260);
     await page.mouse.down({button:'right'});
     await page.mouse.move(480+dx,260);
     await page.mouse.up({button:'right'});
     left-=dx;
    }
    await advance(32);
    assert.ok(Math.abs(angle((await state()).yaw-yaw))<.005,`${mode} mouse turn to ${yaw}`);
    const distance=Math.hypot(x-from.x,z-from.z);
    const holdMs=distance<1?Math.max(32,Math.round(distance/WALK_SPEED*1000-20)):Math.round(distance/WALK_SPEED*1000+45);
    await page.keyboard.down('w');
    try{
     await advance(holdMs);
    }finally{await page.keyboard.up('w');}
    await advance(180);
    const after=await state();
    if(Math.hypot(x-after.x,z-after.z)>=.34){
     const clearance=await page.evaluate(async ({x,z})=>{
      const {world}=window.__game,p=world.getTravelState();
      const {actorPathBlocked,planActorDetour,planActorRetreat}=await import('/src/actor-motion.mjs');
      const {WALK_SPEED}=await import('/src/motion.mjs');
      const nearby=world.getNpcStates().filter(n=>Math.abs(n.y-p.y)<1.96&&Math.hypot(n.x-p.x,n.z-p.z)<4)
       .map(({id,x,y,z,pathId})=>({id,x,y,z,pathId}));
      const trace=(from,to)=>world.traceWalk(from,to,{body:true});
      const target={x,y:p.y,z},options={speed:WALK_SPEED,trace};
      const spaceAt=point=>{
       const {level,spaceId}=world.getWuyiLocationAt(point);
       return level==='underground'?spaceId:level;
      };
      // A bypass may cross the intended threshold once, including between knots.
      const keepsSpace=plan=>{
       if(!plan)return false;
       let from=p,current=spaceAt(p);
       const destination=spaceAt(target);
       for(const to of [...plan.points,target]){
        const steps=Math.ceil(Math.hypot(to.x-from.x,to.z-from.z)/.1);
        for(let i=1;i<=steps;i++){
         const t=i/steps;
         const next=spaceAt({x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t,z:from.z+(to.z-from.z)*t});
         if(next!==current&&next!==destination)return false;
         current=next;
        }
        from=to;
       }
       return true;
      };
      const detour=planActorDetour(p,target,nearby,options);
      const retreat=planActorRetreat(p,target,nearby,options);
      return {trace:trace(p,target),nearby,blocks:window.wuyiWalk.blocks,
       occupied:!!actorPathBlocked(p,target,nearby,WALK_SPEED),
       detour:keepsSpace(detour)?detour:null,
       retreat:keepsSpace(retreat)?retreat:null};
     },{x,z});
     if(clearance.occupied||after.blocked?.code==='actor-collision'){
      if(!canDetour)return false;
      if(attempt<2){await advance(1200);continue;}
     }
     if(canDetour&&clearance.detour){
      // Leave ambient pedestrians enabled and steer around the occupied lane.
      for(const point of clearance.detour.points)if(!await walkTo(point,false))break;
      continue;
     }
     if(clearance.occupied||after.blocked?.code==='actor-collision'){
      if(!canDetour)return false;
      if(attempt<4){await advance(1200);continue;}
      if(clearance.retreat){
       for(const point of clearance.retreat.points)if(!await walkTo(point,false))break;
       continue;
      }
      await advance(1200);
      continue;
     }
     if(!canDetour&&Math.hypot(after.x-from.x,after.z-from.z)<=.08)return false;
     assert.ok(Math.hypot(after.x-from.x,after.z-from.z)>.08,
      `${mode} stalled approaching ${x},${z}: ${JSON.stringify({after,clearance})}`);
    }
   }
   const end=await state();
   if(!canDetour)return Math.hypot(x-end.x,z-end.z)<.34;
   assert.ok(Math.hypot(x-end.x,z-end.z)<.34,`${mode} missed ${x},${z}: ${JSON.stringify(end)}`);
   return true;
  }
  const walk=async points=>{
   await page.clock.pauseAt((await page.evaluate(()=>Date.now()))+30000);
   try{for(const point of points)await walkTo(point);}
   finally{await page.clock.resume();}
  };
  try{
   await page.clock.install();
   await page.goto(new URL('?debug=1',baseUrl).href,{waitUntil:'domcontentloaded'});
   await boot(page);
   await enterNewWorld(page);
   assert.ok(await page.evaluate(async ({start,mode})=>{
    const {world}=window.__game;
    world.setQuality('low');
    world.setCameraMode(mode);
    return world.restore(start);
   },{start,mode}));
   await page.waitForFunction(()=>!window.__game.world.getTravelState().loading,null,{timeout:120000});
   assert.ok(await page.evaluate(()=>window.__game.world.getNpcStates()
    .filter(n=>n.pathId==='wuyi-6C-reconstructed-foyer').length<=1),'6C pedestrian throat capacity');
   const ground=await state();
   assert.equal(await page.evaluate(()=>window.__game.world.getWuyiUndergroundMap().level),null);
   await page.evaluate(()=>{
    const proto=CanvasRenderingContext2D.prototype,{arc,fill}=proto;
    let center;
    proto.arc=function(x,y,radius,...args){
     if(this.canvas.id==='city-map'&&radius===7.5)center=[x,y];
     return arc.call(this,x,y,radius,...args);
    };
    proto.fill=function(...args){
     if(this.canvas.id==='city-map'&&this.fillStyle==='#1d6fe8')window.wuyiMapMarker=center;
     return fill.apply(this,args);
    };
   });
   const surfaceScale=await openMap('^[1-9][0-9]*(?:\\.[0-9]+)? km$');
   const surfaceView=await marker();
   await close('map-panel');
   await miniBadge(false);
   const {passages}=await page.evaluate(()=>window.__game.world.getWuyiUndergroundMap());
   const [portalC,hall,portalD]=spaces.map(id=>passages.find(p=>p.id===id).points);
   await page.evaluate(async ()=>{
    const {Raycaster,Vector3}=await import('three');
    const {world}=window.__game;
    const first=world.getState().cameraMode==='first';
    const gl=document.querySelector('#world').getContext('webgl2');
    const qa=window.wuyiWalk={sequence:['ground'],issues:[],blocks:[],webgl:[],steps:0,frames:0,near:[Infinity,0],eye:[Infinity,-Infinity],obstructed:0};
    const fail=(kind,state)=>{if(qa.issues.length<12)qa.issues.push({kind,...state});};
    const update=world.update;
    let standing=world.getTravelState(),layer;
    world.update=(...args)=>{
     update(...args);
     const p=world.getTravelState();
     if(p.blocked&&qa.blocks.at(-1)?.code!==p.blocked.code)qa.blocks.push({...p.blocked,x:p.x,z:p.z});
     if(p.x===standing.x&&p.z===standing.z)return;
     const support=world.getStandingSupport(p);
     if(!support||Math.abs(p.y-support.y)>.05||Math.abs(p.y-standing.y)>.28)fail('support discontinuity',p);
     standing=p;
     layer=world.getWuyiUndergroundMap();
     const label=layer.level==='underground'?layer.spaceId:layer.level??'ground';
     if(qa.sequence.at(-1)!==label)qa.sequence.push(label);
     qa.steps++;
    };
    const ray=new Raycaster(),origin=new Vector3(),direction=new Vector3(),up=new Vector3(0,1,0);
    const {SCENIC_QUERY_LAYER}=await import('/src/scenic-static-batches.mjs');
    ray.layers.enable(SCENIC_QUERY_LAYER);
    let architecture,worldRoot;
    const mainScene=world.debug.getRoomTestContext().scene;
    const previous=mainScene.onAfterRender;
    mainScene.onAfterRender=function(renderer,scene,camera,...rest){
     previous.call(this,renderer,scene,camera,...rest);
     const error=gl.getError();
     if(error!==gl.NO_ERROR&&!qa.webgl.includes(error))qa.webgl.push(error);
     if(layer?.level!=='underground')return;
     if(!architecture){
      const court=this.getObjectByName('wuyi-sunken-commercial-assembly');
      architecture=[];
      court?.traverse(object=>{
       if(object.isMesh&&object.visible&&!object.material.transparent&&object.material.opacity>0)architecture.push(object);
      });
      worldRoot=court;
      while(worldRoot?.parent&&worldRoot.parent!==this)worldRoot=worldRoot.parent;
     }
     if(!worldRoot||!architecture.length){fail('passage meshes missing',standing);return;}
     const {near,position}=camera;
     const eye=position.y-standing.y;
     qa.frames++;
     qa.near=[Math.min(qa.near[0],near),Math.max(qa.near[1],near)];
     qa.eye=[Math.min(qa.eye[0],eye),Math.max(qa.eye[1],eye)];
     if(near<.0149||near>(first?.101:.061)||eye<1.25||eye>3.05)fail('camera eye/near',{...standing,eye,near});
     // Raycast the rendered walls and ceilings between the standing eye and
     // the camera, including the lintels.
     origin.set(standing.x+worldRoot.position.x,standing.y+1.72,standing.z+worldRoot.position.z);
     direction.copy(position).sub(origin);
     const length=direction.length();
     if(length>.03){
      ray.set(origin,direction.normalize());
      ray.near=.001;
      ray.far=length-.015;
      if(ray.intersectObjects(architecture,false).length)fail('camera crosses wall/ceiling',{...standing,eye,near});
     }
     if(!first&&length<6)qa.obstructed++;
     if(first){
      for(const [x,y] of [[0,0],[-1,-1],[-1,1],[1,-1],[1,1]]){
       direction.set(x,y,-1).unproject(camera).sub(position);
       ray.set(position,direction.normalize());
       ray.near=.001;
       ray.far=position.distanceTo(origin.set(x,y,-1).unproject(camera))-.004;
       if(ray.intersectObjects(architecture,false).length)fail('near plane crosses passage mesh',{...standing,eye,near});
      }
     }
     ray.set(new Vector3(position.x,standing.y+1.3,position.z),up);
     ray.near=0;
     ray.far=3;
     const roof=ray.intersectObjects(architecture,false)[0];
     if(roof&&position.y>=roof.point.y-.01)fail('camera above passage ceiling',{...standing,eye,near});
    };
   });
   // The NPC paths meet at a dead-end spur. Turn at the arch approach
   // and walk straight through the threshold, in both directions.
   const waypoints=[{x:-2825,z:91.8},portalC[0],portalC[1],{...hall[1],x:hall[1].x-.85},...hall.slice(3),...portalD.slice(1,3)];
   // 6D opens to the courtyard. Its open threshold shares the lower court
   // floor before reaching the separately owned 6D passage.
   const outbound=['stairs','sunken',...spaces.slice(0,2),'sunken',spaces[2]];
   await walk(waypoints);
   assert.deepEqual(await page.evaluate(()=>window.wuyiWalk.sequence),['ground',...outbound]);
   await miniBadge(true);
   const focusedScale=await openMap('^[1-9][0-9]{0,2} m$');
   assert.ok(await map.evaluate(canvas=>{
    // The active cyan passage outline must be visible near the map center.
    const {width:w,height:h}=canvas;
    const {data}=canvas.getContext('2d').getImageData(w/4,h/4,w/2,h/2);
    return data.some((r,i)=>i%4===0&&r===136&&data[i+1]===227&&data[i+2]===236);
   }),'focused map displays the active underground passage');
   await page.locator('#map-zoom-out').click();
   await page.waitForFunction(old=>document.querySelector('#map-scale').textContent!==old,focusedScale);
   const zoomedScale=await scale();
   assert.match(zoomedScale,/^[1-9][0-9]* m$/);
   await paint();
   const zoomedView=await marker();
   const rect=await map.boundingBox();
   await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
   await page.mouse.down();
   await page.mouse.move(rect.x+rect.width/2+38,rect.y+rect.height/2+22);
   await page.mouse.up();
   await paint();
   const manualView=await marker();
   assert.ok(Math.hypot(manualView[0]-zoomedView[0]-38,manualView[1]-zoomedView[1]-22)<.5);
   await close('map-panel');
   assert.equal(await openMap('^[1-9][0-9]* m$'),zoomedScale);
   assert.deepEqual(await marker(),manualView);
   await close('map-panel');
   await openGuide('6D');
   const returnButton=page.getByRole('button',{name:'返回地面',exact:true});
   await returnButton.waitFor({timeout:180000});
   const underground=await state();
   await returnButton.click();
   const route=await page.evaluate(()=>{
    const {world,route}=window.__game;
    const {x,y,z,autoWalk}=world.getTravelState();
    return {x,y,z,autoWalk,reachable:route?.reachable,kind:route?.targetKind,
     points:route?.points,target:route?.target,
     connected:route?.points.every((p,i,a)=>!i||world.traceWalk(a[i-1],p,{body:true}).allowed)};
   });
   assert.deepEqual([route.x,route.y,route.z,route.autoWalk],[underground.x,underground.y,underground.z,false]);
   assert.ok(route.reachable&&route.kind==='surface-return'&&route.connected&&route.points.length>3,JSON.stringify(route));
   assert.ok(Math.abs(route.points[0].y-underground.y)<.05&&route.target.y-underground.y>5);
   await walk([...waypoints.slice(0,-1).reverse(),start]);
   const end=await state();
   assert.ok(Math.hypot(end.x-ground.x,end.z-ground.z)<.6&&Math.abs(end.y-ground.y)<.25);
   assert.equal(await openMap('km$'),surfaceScale);
   const groundView=await marker();
   assert.ok(Math.hypot(groundView[0]-surfaceView[0],groundView[1]-surfaceView[1])<.05);
   await close('map-panel');
   await miniBadge(false);
   const sample=await page.evaluate(()=>window.wuyiWalk);
   assert.deepEqual(sample.sequence,['ground',...outbound,...outbound.slice(0,-1).reverse(),'ground']);
   assert.ok(sample.steps>100&&sample.frames>30&&(mode==='first'||sample.obstructed>0),JSON.stringify(sample));
   assert.deepEqual(sample.issues,[]);
   assert.deepEqual(sample.webgl,[]);
   assert.deepEqual(errors.slice(firstError),[]);
   evidence.checks.push({name:`wuyi-6c-6d-round-trip-${mode}`,passed:true,walk:sample,focusedScale,zoomedScale,surfaceScale});
   console.log(`QA Wuyi 6C–6D ${mode}: walking, cameras, maps and return guide passed`);
  }finally{await page.close();}
 }
}
async function checkOrangeTip(browser,baseUrl,boot){
 const page=await browser.newPage({viewport:{width:640,height:480},serviceWorkers:'block'});
 observe(page);
 const id='osm:node/3741318540';
 try{
  await page.goto(new URL('?debug=1',baseUrl).href,{waitUntil:'domcontentloaded'});
  await boot(page);
  await enterNewWorld(page);
  await page.evaluate(async id=>{
   const {world,ensureGraph,setManualSimulation}=window.__game;
   setManualSimulation(true);
   world.setQuality('low');
   world.setCameraMode('first');
   const capture=world.capture;
   world.capture=options=>capture({...options,width:320,height:180});
   const graph=await ensureGraph();
   const node=graph.nodes.get(3741318540);
   if(!await world.restore(node))throw new Error('Source junction unavailable: '+JSON.stringify({
    node,surface:world.getWalkingSurfaceAt(node),support:world.getStandingSupport(node),
    place:world.getPlaceBindings().find(p=>p.objectId===id),
   }));
  },id);
  const settle=()=>page.waitForFunction(()=>{
   const {world}=window.__game;
   world.pumpStreaming();
   return !world.getTravelState().loading;
  });
  await settle();
  const visit=await page.evaluate(async id=>{
   const {world,pois,graph}=window.__game;
   const poi=pois.find(p=>p.id==='osm-node-3741318540');
   const route=await world.planPlaceRoute(graph,poi,{interactionRadius:.75});
   if(!route.reachable||route.destination.role!=='observation')throw new Error(JSON.stringify(route));
   world.setRoute(route);
   world.setAutoWalk(true);
   for(let i=0;i<180&&world.getTravelState().autoWalk;i++)world.update(.05,{},false);
   const state=world.getState(),autoWalk=world.getTravelState().autoWalk;
   world.setRoute(null);
   return {state:{x:state.x,y:state.y,z:state.z},arrival:state.arrivals.find(a=>a.objectId===id),
    target:route.destination.world,autoWalk};
  },id);
  assert.equal(visit.autoWalk,false,JSON.stringify(visit));
  assert.equal(visit.arrival?.role,'observation');
  assert.ok(Math.hypot(visit.state.x-visit.target.x,visit.state.z-visit.target.z)<.8,JSON.stringify(visit));
  for(const time of ['day','night']){
   const view=await page.evaluate(async ({time,target,id})=>{
    const {world}=window.__game;
    world.setTime(time);
    await world.restore({...target,yaw:-3*Math.PI/4,pitch:-.12});
    world.render();
    return {arrival:world.getState().arrivals.some(a=>a.objectId===id),
     subject:world.getPhotoSubjects().some(s=>s.objectId===id),sound:world.getAmbience().place?.placeId};
   },{time,target:visit.target,id});
   assert.deepEqual(view,{arrival:true,subject:true,sound:'isle-tip'});
   await page.keyboard.press('c');
   await page.locator('#shutter').click();
   await page.locator('#photo-preview').waitFor();
   const capture=await page.evaluate(async id=>{
    const {world,photo}=window.__game,bitmap=await createImageBitmap(photo);
    try{return {size:[bitmap.width,bitmap.height],time:world.getLastCapture(photo).time,
     subject:world.getLastCapture(photo).visibleSubjects.some(s=>s.objectId===id)};}
    finally{bitmap.close();}
   },id);
   assert.deepEqual(capture,{size:[320,180],time,subject:true});
   await page.locator('#save-photo').click();
   await page.waitForFunction(()=>document.querySelector('#save-photo').textContent==='已存入相册');
   await page.locator('[data-close="photo-preview"]').click();
   await page.locator('#exit-photo').click();
  }
  const album=await page.evaluate(readAlbum,{includeBytes:true});
  assert.equal(album.photos.length,2);
  assert.ok(album.photos.every(photo=>photo.bytes.length>1000));
  evidence.checks.push({name:'orange-tip-day-night-arrival-photo',passed:true,photos:album.photos.length});
  const poses=[
   ['wuyi',{x:-2795,z:94,yaw:.12,pitch:.02}],
   ['dufu',{x:-3578.444140009243,y:35.30777519356171,z:1283.013313766504,yaw:-1.5631514403903015,pitch:.12}],
   ['orange-isle',{x:-4389.072081900995,y:36.28107361777328,z:3278.1199213485365,yaw:-.5584693497122569,pitch:-.02}],
   ['yuelu',{x:-6274.48557673422,y:64.81880789518728,z:1797.5799156788391,yaw:-1.4701272626871487,pitch:-.02}],
   ['yanghu',{x:-7279.208928234258,y:33.068101999999946,z:8045.232472125672,yaw:0,pitch:.22}],
  ];
  const hotspots=[];
  for(const [name,pose] of poses){
   const restore=()=>page.evaluate(p=>window.__game.world.restore(p),pose);
   let restored=await restore();
   if(!restored){
    await settle();
    restored=await restore();
   }
   if(!restored)assert.fail(JSON.stringify({name,pose,state:await page.evaluate(p=>{
    const {world}=window.__game;
    return {surface:world.getWalkingSurfaceAt(p),support:world.getStandingSupport(p),loading:world.getTravelState().loading};
   },pose)}));
   await settle();
   const comparison=await page.evaluate(async ()=>{
    const {world}=window.__game;
    const scene=world.debug.getRoomTestContext().scene;
    const previous=scene.onAfterRender;
    const gl=document.querySelector('#world').getContext('webgl2');
    let renderer;
    scene.onAfterRender=function(r,...args){previous.call(this,r,...args);renderer=r;};
    try{
     const count=()=>{
      world.render();
      let lights=0;
      scene.traverseVisible(object=>{if(object.isPointLight)lights++;});
      return {calls:renderer.info.render.calls,lights};
     };
     return ['day','night'].map(time=>{
      world.setTime(time);
      count(); // Refresh changed lighting and shadow state.
      const root=scene.getObjectByName('heritage-orange-tip-locality');
      const withTip=count();
      if(root)root.visible=false;
      let withoutTip;
      try{withoutTip=count();}finally{if(root)root.visible=true;}
      return {time,withTip,withoutTip,loaded:Boolean(root),webglError:gl.getError()};
     });
    }finally{scene.onAfterRender=previous;}
   });
   for(const row of comparison){
    assert.deepEqual(row.withTip,row.withoutTip,`${name} ${row.time}`);
    assert.equal(row.webglError,0,`${name} ${row.time}`);
    if(name==='orange-isle')assert.ok(row.loaded);
   }
   hotspots.push({name,comparison});
  }
  evidence.checks.push({name:'orange-tip-five-hotspots',passed:true,hotspots});
  console.log('QA Orange Isle Tip day/night photos and five hotspots passed');
 }finally{await page.close();}
}
