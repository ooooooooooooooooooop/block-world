// Optional maintainer QA. Readers can use the manual acceptance steps without Playwright.
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const out=resolve(dirname(fileURLToPath(import.meta.url)),'../../artifacts/game-workshop-r21');
await mkdir(out,{recursive:true});
const receipt={startedAt:new Date().toISOString(),environment:{browser:'Chromium via Playwright',renderer:'SwiftShader headless',viewport:[1440,900],deviceScaleFactor:1},checks:[],errors:[],positioning:'Teaching example reproduction; no claim of novice learning effectiveness or artistic excellence.'};
const browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,acceptDownloads:true});
const page=await context.newPage();page.setDefaultTimeout(30000);
page.on('pageerror',error=>receipt.errors.push(error.message));
const snap=()=>page.evaluate(()=>window.workshop.inspect());
const check=(name,details={})=>{receipt.checks.push({name,passed:true,...details});console.log(name);};
try{
 await page.goto('http://127.0.0.1:4186/?qa=1',{waitUntil:'networkidle'});
 await page.waitForFunction(()=>window.workshop);
 let state=await snap();assert.deepEqual(state.importedModelSize,[1,2,1]);assert.equal(state.sharedWindowMaterial,true);assert.equal(state.windows,12);
 check('model-import-units-and-shared-assets',{importedSize:state.importedModelSize,sharedWindows:state.windows});
 await page.screenshot({path:resolve(out,'01-menu.png')});
 await page.getByRole('button',{name:'开始漫步',exact:true}).click();
 await page.waitForFunction(()=>window.workshop.inspect().mode==='walk');
 const lock=await page.evaluate(()=>document.pointerLockElement?.id);assert.equal(lock,'view');
 const before=await snap();await page.mouse.move(900,500);await page.waitForTimeout(150);const turned=await snap();
 assert.ok(Math.abs(turned.player.yaw-before.player.yaw)>0.01);check('real-click-pointer-lock-and-mouse-look',{yawBefore:before.player.yaw,yawAfter:turned.player.yaw});
 await page.evaluate(()=>window.workshop.qa.setPose({x:0,z:19,yaw:0,pitch:0.04}));
 const walkBefore=await snap();await page.keyboard.down('w');await page.waitForTimeout(1500);await page.keyboard.up('w');
 const walkAfter=await snap();assert.ok(walkBefore.player.z-walkAfter.player.z>1.4);check('keyboard-walking',{distance:walkBefore.player.z-walkAfter.player.z});
 await page.screenshot({path:resolve(out,'02-walking.png')});
 const npcBefore=walkBefore.npcs,npcAfter=walkAfter.npcs;assert.ok(npcAfter.some((p,i)=>Math.hypot(p.x-npcBefore[i].x,p.z-npcBefore[i].z)>0.2));
 assert.ok(npcAfter.some((p,i)=>p.limbAngles.some((angle,j)=>Math.abs(angle-npcBefore[i].limbAngles[j])>0.02)));
 check('npc-route-motion-and-joint-animation',{positionsBefore:npcBefore,positionsAfter:npcAfter});
 // Movement route uses real W input; only heading is set by the stated fixture.
 await page.evaluate(()=>window.workshop.qa.setPose({x:0,z:19,yaw:0,pitch:0}));
 const routeEvidence=[];
 for(const target of [{x:0,z:4},{x:0,z:-17},{x:4,z:-17}]){
   const start=(await snap()).player;
   await page.evaluate(yaw=>window.workshop.qa.setPose({yaw,pitch:0}),Math.atan2(-(target.x-start.x),-(target.z-start.z)));
   await page.keyboard.down('w');
   try{await page.waitForFunction(t=>{const p=window.workshop.inspect().player;return Math.hypot(p.x-t.x,p.z-t.z)<0.65;},target,{timeout:25000});}
   finally{await page.keyboard.up('w');}
   routeEvidence.push({start,target,actual:(await snap()).player});
 }
 check('linked-route-through-main-walkway',{route:routeEvidence,fixture:'Heading initialized for each leg, position advances only by ordinary W input.'});
 await page.keyboard.press('3');await page.waitForFunction(()=>window.workshop.inspect().mode==='album');const paused=await snap();
 await page.keyboard.down('w');await page.waitForTimeout(300);await page.keyboard.up('w');const still=await snap();assert.equal(still.player.z,paused.player.z);check('album-context-blocks-walking');
 await page.getByRole('button',{name:'返回漫步'}).click();
 await page.keyboard.press('2');
 await page.evaluate(()=>window.workshop.qa.setPose({x:0,z:19,yaw:Math.PI,pitch:0}));
 const emptyCount=(await snap()).stats.photos;await page.keyboard.press('Space');await page.waitForFunction(n=>window.workshop.inspect().stats.photos>n,emptyCount);
 assert.deepEqual((await snap()).stats.lastCapture.subjects,[]);assert.equal((await snap()).completed.length,0);check('off-target-photo-saves-without-awarding-objectives');
 const subjects=[{id:'oak',name:'大树',pose:[-4,19],target:[-11,3.7,12]},{id:'market',name:'小屋',pose:[-5,2],target:[-13,1.8,-8]},{id:'lighthouse',name:'灯塔',pose:[5,-12],target:[13,6,-27]}];
 for(const subject of subjects){
   const dx=subject.target[0]-subject.pose[0],dz=subject.target[2]-subject.pose[1],dy=subject.target[1]-1.6;
   await page.evaluate(p=>window.workshop.qa.setPose(p),{x:subject.pose[0],z:subject.pose[1],yaw:Math.atan2(-dx,-dz),pitch:Math.atan2(dy,Math.hypot(dx,dz))});
   const candidates=await page.evaluate(()=>window.workshop.qa.candidates());assert.ok(candidates.find(s=>s.id===subject.id)?.visible,JSON.stringify(candidates));
   const count=(await snap()).stats.photos;await page.keyboard.press('Space');await page.waitForFunction(n=>window.workshop.inspect().stats.photos>n,count);
   state=await snap();assert.ok(state.completed.includes(subject.id));assert.equal(state.stats.lastCapture.type,'image/png');assert.ok(state.stats.lastCapture.bytes>1000);
   if(subject.id==='market')await page.screenshot({path:resolve(out,'03-camera.png')});
   check('photo-'+subject.id,{lastCapture:state.stats.lastCapture,positioning:'Camera pose set explicitly for the subject fixture; capture uses the real Space input and image pipeline.'});
 }
 assert.equal((await snap()).completed.length,3);check('complete-three-subject-collection');
 await page.keyboard.press('3');await page.waitForFunction(()=>document.querySelectorAll('#photos img').length===4);
 await page.screenshot({path:resolve(out,'04-album.png')});
 const downloadPromise=page.waitForEvent('download');await page.locator('#photos a').first().click();const download=await downloadPromise;
 const photoPath=resolve(out,'downloaded-photo.png');await download.saveAs(photoPath);const png=await readFile(photoPath);assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 check('album-real-png-download',{bytes:png.length,width:png.readUInt32BE(16),height:png.readUInt32BE(20)});
 await page.reload({waitUntil:'networkidle'});await page.waitForFunction(()=>window.workshop);assert.equal((await snap()).completed.length,3);
 await page.getByRole('button',{name:'开始漫步',exact:true}).click();await page.keyboard.press('3');await page.waitForFunction(()=>document.querySelectorAll('#photos img').length===4);check('reload-restores-progress-and-image-blobs');
 await page.getByRole('button',{name:'返回漫步'}).click();
 await page.evaluate(()=>window.workshop.qa.setPose({x:-8,z:-1,yaw:0.48,pitch:0.1}));await page.waitForTimeout(150);
 await page.screenshot({path:resolve(out,'05-shared-before.png')});
 await page.evaluate(()=>window.workshop.qa.windowTint('#dd8048'));const colors=await page.evaluate(()=>window.workshop.qa.windowColors());assert.equal(new Set(colors).size,1);
 await page.screenshot({path:resolve(out,'06-shared-after.png')});check('one-material-update-reaches-twelve-windows',{windowCount:colors.length,color:colors[0]});
 await page.evaluate(()=>window.workshop.qa.windowTint('#ffffff'));
 await page.setViewportSize({width:1000,height:700});await page.waitForFunction(()=>window.workshop.inspect().canvas[0]===1000);
 state=await snap();assert.deepEqual(state.canvas,[1000,700]);check('resize-updates-render-buffer',{canvas:state.canvas});
 await page.setViewportSize({width:1440,height:900});
 await page.goto('http://127.0.0.1:4186/?qa=1&quality=low',{waitUntil:'networkidle'});await page.waitForFunction(()=>window.workshop);
 await page.getByRole('button',{name:'开始漫步',exact:true}).click();await page.evaluate(()=>window.workshop.qa.setPose({x:-8,z:-1,yaw:0.48,pitch:0.1}));await page.waitForTimeout(100);
 await page.screenshot({path:resolve(out,'07-low-resolution.png')});state=await snap();assert.ok(state.canvas[0]<state.cssCanvas[0]*0.5);check('deliberate-low-resolution-comparison-fixture',{canvas:state.canvas,cssCanvas:state.cssCanvas});
 const failurePage=await context.newPage();await failurePage.route('**/assets/column.gltf',route=>route.abort());
 await failurePage.goto('http://127.0.0.1:4186/',{waitUntil:'networkidle'});await failurePage.waitForFunction(()=>document.querySelector('#load-error').textContent.includes('场景准备失败'));
 assert.equal(await failurePage.locator('#start').isDisabled(),true);check('missing-model-shows-actionable-startup-error');await failurePage.close();
 const hello=await context.newPage();await hello.goto('http://127.0.0.1:4186/hello.html',{waitUntil:'networkidle'});await hello.waitForFunction(()=>window.workshopHello);await hello.screenshot({path:resolve(out,'00-hello-cube.png')});
 check('first-lesson-renders');await hello.close();
 assert.deepEqual(receipt.errors,[]);receipt.status='PASS_BROWSER_REPRODUCTION';
}catch(error){receipt.status='FAIL_BROWSER_REPRODUCTION';receipt.failure=error.stack;await page.screenshot({path:resolve(out,'failure.png')}).catch(()=>{});throw error;}
finally{receipt.finishedAt=new Date().toISOString();await writeFile(resolve(out,'browser-verification.json'),JSON.stringify(receipt,null,2));await browser.close();}
