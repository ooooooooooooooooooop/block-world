import {openPlayTool, waitForLocalGround} from './helpers/play-controls.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {crc32} from 'node:zlib';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server=spawn(process.execPath,['scripts/serve.mjs',process.env.BROWSER_QA_ROOT||'dist'],{
  env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit'],windowsHide:true,
});
const serverExit=once(server,'exit');
let browser;
try{
  const [line]=await Promise.race([once(server.stdout,'data'),serverExit.then(()=>{throw Error('dist server exited');})]);
  const {local}=JSON.parse(line.toString());
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,
    args:[...(process.env.BROWSER_QA_NATIVE_GPU === '1' ? ['--use-angle=d3d11','--enable-gpu'] : ['--use-angle=swiftshader','--enable-unsafe-swiftshader']),'--enable-webgl','--ignore-gpu-blocklist']});
  for(const locale of ['zh-CN','en']){
    const touch=locale==='en';
    const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:touch,isMobile:touch,
      reducedMotion:'reduce',acceptDownloads:true,serviceWorkers:'allow'});
    try{
      await verifyAlbum(context,local,locale,touch);
    }finally{await context.close();}
  }
}finally{
  await browser?.close();
  server.kill();
  await serverExit;
}

async function verifyAlbum(context,local,locale,touch){
  const page=await context.newPage(), errors=[];
  page.setDefaultTimeout(90_000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error'||/WebGL.*(?:error|context lost)/i.test(message.text()))errors.push(message.text());
  });
  await page.addInitScript(locale=>{
    localStorage.setItem('block-changsha-quality','low');
    localStorage.setItem('block-changsha-locale',locale);
  },locale);
  const focusMatches=selector=>page.evaluate(selector=>document.activeElement.matches(selector),selector);
  async function tabTo(selector){
    for(let i=0;i<100;i++){
      if(await focusMatches(selector))return;
      await page.keyboard.press('Tab');
    }
    assert.fail('Keyboard cannot reach '+selector);
  }
  const press=key=>page.keyboard.press(key);
  const activate=async selector=>{
    if(touch)await page.locator(selector).tap();
    else if(selector==='#phone-toggle')await press('u');
    else{await tabTo(selector);await press('Enter');}
  };
  const activateTool = selector => openPlayTool(page,
    selector === '#touch-photo' ? 'camera' : selector.slice(1).replace('-button', ''), activate);
  async function cycle(panel){
    const selector='#'+panel;
    assert.equal(await page.locator(selector).getAttribute('aria-modal'),'true');
    const close=selector+' [data-close]';
    assert.equal(await focusMatches(close),true);
    await press('Shift+Tab');
    assert.equal(await focusMatches(selector+' :focus'),true);
    assert.equal(await focusMatches(close),false);
    await press('Tab');
    assert.equal(await focusMatches(close),true);
  }
  await page.goto(new URL('?debug=1',local).href);
  await page.locator('#start-button').waitFor();
  await activate('#start-button');
  await page.locator('#character-next').click();
  await page.locator('#character-nickname').fill('湘江行人');
  await page.locator('#character-confirm').click();
  await waitForLocalGround(page);
  await page.evaluate(()=>window.__game.setManualSimulation(true));
  assert.equal(await page.locator('#objectives,#first-photo-hint').count(),0);
  for(const [tool,panel] of [['#journey-button','#journey-panel'],['#guide-button','#guide-panel']]){
    await activateTool(tool);
    await page.locator(panel).waitFor();
    await press('Escape');
    assert.equal(await focusMatches('#world'),true);
  }
  await activateTool(touch?'#touch-photo':'#camera-button');
  await activate('#exit-photo');
  assert.equal(await focusMatches('#world'),true);
  await openPlayTool(page, 'settings', activate);
  await cycle('settings-panel');
  await press('Escape');
  assert.equal(await focusMatches('#world'),true);
  await page.evaluate(async()=>{
    const {openPhotoAlbum,storeAlbumPhoto}=await import('/src/photo-album.mjs');
    const db=await openPhotoAlbum();
    try{
      for(const [index,height] of [90,120,160].entries()){
        const canvas=document.createElement('canvas');
        canvas.width=160;canvas.height=height;
        const ctx=canvas.getContext('2d');
        ctx.fillStyle=['#254760','#47826b','#a3653f'][index];
        ctx.fillRect(0,0,160,height);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        await storeAlbumPhoto(db,{id:'test-photo-'+index,blob,place:'平和堂',width:160,height,
          createdAt:`2026-01-0${index+1}T01:00:00Z`,time:'sunset',weather:'rain',
          chroniclePoiId:'cs-a-2025-0006',albumCaption:'雨中漫游',
          visibleSubjects:[{objectId:'osm:way/52072595',name:'平和堂',visibleSamples:10}],
          placeBinding:{objectId:'osm:way/52072595',name:'平和堂',source:'test fixture'},
        });
      }
    }finally{db.close();}
  });
  await activateTool('#album-button');
  await page.locator('.album-item').nth(2).waitFor();
  await cycle('album-panel');
  await activate('.album-item:first-child .album-open');
  await cycle('album-viewer');
  await press('Escape');
  assert.equal(await focusMatches('.album-item:first-child .album-open'),true);
  await press('Escape');
  assert.equal(await focusMatches('#world'),true);
  await activateTool('#album-button');
  await page.locator('.album-item').nth(2).waitFor();

  if(touch){
    for(const viewport of [{width:390,height:844},{width:844,height:390}]){
      await page.setViewportSize(viewport);
      const fit=await page.evaluate(()=>{
        const panel=document.querySelector('#album-panel');
        const controls=panel.querySelectorAll('.album-select,.album-batch button');
        return document.documentElement.scrollWidth<=innerWidth && panel.scrollWidth<=panel.clientWidth &&
          [...controls].every(control=>{
            const rect=control.getBoundingClientRect();
            return rect.width>=44&&rect.height>=44&&rect.left>=0&&rect.right<=innerWidth;
          });
      });
      assert.equal(fit,true,JSON.stringify(viewport));
    }
    await page.setViewportSize({width:390,height:844});
  }
  await activate('#album-select-all');
  assert.equal(await page.locator('.album-select input:checked').count(),3);
  await activate('#album-clear-selection');
  assert.equal(await page.locator('.album-select input:checked').count(),0);
  for(let i=1;i<=3;i++){
    const label=`.album-item:nth-child(${i}) .album-select`;
    if(touch)await page.locator(label).tap();
    else{await tabTo(label+' input');await press('Space');}
  }
  assert.equal(await page.locator('.album-select input:checked').count(),3);
  assert.equal(await page.locator('#album-selected-count').textContent(),touch?'3 selected':'已选择 3 张');

  await page.evaluate(async()=>{
    const {Scene}=await import('three');
    window.renderBudget=()=>{
      const original=Scene.prototype.onBeforeRender;
      let renderer, scene;
      Scene.prototype.onBeforeRender=function(current){renderer=current;scene=this;renderer.shadowMap.needsUpdate=true;};
      try{
        window.__game.world.render();
        let pointLights=0;
        scene.traverseVisible(object=>{if(object.isPointLight)pointLights++;});
        return {drawCalls:renderer.info.render.calls,pointLights};
      }finally{Scene.prototype.onBeforeRender=original;}
    };
    // Tie the exact fillText calls to the SHA-256 of each PNG that enters the ZIP.
    window.postcardEvidence=[];
    const labels=new WeakMap();
    const fill=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(text,...args){
      if(!labels.has(this.canvas))labels.set(this.canvas,[]);
      labels.get(this.canvas).push(text);
      return fill.call(this,text,...args);
    };
    const toBlob=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      const text=labels.get(this);
      return toBlob.call(this,async blob=>{
        if(blob&&text){
          const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
          const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
          window.postcardEvidence.push({hash,text});
        }
        callback(blob);
      },...args);
    };
  });
  // Finish the optional guide downloads triggered by the panels above
  // before cutting the connection for the offline export.
  await page.waitForFunction(()=>window.__game.report && window.__game.walkStoriesEn && window.__game.dialoguesV2);
  await page.waitForLoadState('networkidle');
  const baseline=await page.evaluate(()=>window.renderBudget());
  await context.setOffline(true);
  assert.equal(await page.evaluate(()=>navigator.onLine),false);
  const downloadEvent=page.waitForEvent('download');
  await activate('#album-export-batch');
  const download=await downloadEvent;
  assert.equal(download.suggestedFilename(),touch?'Block-Changsha-postcards.zip':'方块长沙明信片.zip');
  const evidence=await page.evaluate(()=>window.postcardEvidence);
  verifyZip(await readFile(await download.path()),locale,evidence);
  assert.deepEqual(await page.evaluate(()=>window.renderBudget()),baseline);
  assert.deepEqual(errors,[]);
  console.log(`PASS ${locale}: ${touch?'touch, portrait + landscape':'keyboard'}, offline ZIP with 3 localized PNGs, errors=0, DeltaDrawCall=0, DeltaPointLight=0`);
}

function verifyZip(zip,locale,evidence){
  assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length-12),3);
  assert.equal(evidence.length,3);
  let central=zip.readUInt32LE(zip.length-6);
  const dimensions=[];
  for(let i=0;i<3;i++){
    assert.equal(zip.readUInt32LE(central),0x02014b50);
    assert.equal(zip.readUInt16LE(central+8),0x0800);
    assert.equal(zip.readUInt16LE(central+10),0);
    const nameLength=zip.readUInt16LE(central+28);
    const name=zip.toString('utf8',central+46,central+46+nameLength);
    assert.match(name,locale==='en'?/Block-Changsha-postcard.*\.png$/:/方块长沙-明信片.*\.png$/);
    const local=zip.readUInt32LE(central+42);
    assert.equal(zip.readUInt32LE(local),0x04034b50);
    const start=local+30+zip.readUInt16LE(local+26);
    const png=zip.subarray(start,start+zip.readUInt32LE(central+24));
    assert.equal(crc32(png),zip.readUInt32LE(central+16));
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    dimensions.push([png.readUInt32BE(16),png.readUInt32BE(20)]);
    const drawn=evidence.find(({hash})=>hash===createHash('sha256').update(png).digest('hex'));
    assert.ok(drawn,'Downloaded PNG matches a rasterized postcard');
    const text=drawn.text.join('');
    for(const pattern of locale==='en'
      ? [/Block Changsha Postcard/,/Location · Heiwado/,/01\/0[1-3]\/2026/,/Dusk/,/Light rain/,
        /Changsha Photo Stamp/,/Street Corner Photo/,/Orange Isle lies midstream, with Yuelu Mountain in view/]
      : [/方块长沙明信片/,/拍摄地 · 平和堂/,/2026\/01\/0[1-3]/,/黄昏/,/烟雨/,/长沙留影/,/街角留影/,/雨中漫游/])
      assert.match(text,pattern);
    central+=46+nameLength;
  }
  assert.deepEqual(dimensions.sort((a,b)=>a[1]-b[1]),[[1600,900],[1600,1200],[1600,1600]]);
}
