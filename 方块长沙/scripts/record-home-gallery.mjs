import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir, mkdtemp, stat, writeFile, copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {withFishingBrowser} from '../tests/browser-fishing.mjs';

// Eye and target offsets in engine metres, relative to the anchor at ground level.
const shots = [
  {slot:'night', hour:22.75, weather:'rain', travel:0.8, eye:[-14,2,43], target:[-61,36,-40], fov:59},
  {slot:'river', poi:'cs-prd-8fd28c3acb', hour:8.5, landing:[-3632,1330], travel:0.6, lateral:true, eye:[-465,10,108], target:[-65,7,-42], fov:29},
  {slot:'light', poi:'cs-prd-713a4d0628', spot:'pozi-tofu', hour:19.25, travel:0.8, eye:[-1,1.7,-6], target:[1.25,1.15,2], fov:64, arrival:true},
  {slot:'ink', spot:'kaifu-noodles', hour:15.5, eye:[1.7,1.4,-5.9], target:[2.65,0.65,0.15], fov:58, follow:true},
  {slot:'isle', poi:'osm-node-3741318540', hour:17+50/60, travel:0, eye:[-36,8,12], target:[-100,7,-20], fov:62},
  {slot:'street', poi:'cs-prd-4612f9c845', hour:13, landing:[-6266.58,1799.75], travel:0.8, lateral:true, eye:[30,18,20], target:[0,13,0], fov:58},
];
const out=resolve('assets/ui/home-gallery');
const staging=await mkdtemp(join(tmpdir(),'home-gallery-'));
const ffmpeg=process.env.FFMPEG || (await import('ffmpeg-static')).default;
const fps=30, loopFrames=165, frames=loopFrames+11;
function encode(args) {
  execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y',...args],{windowsHide:true});
}
async function encodeShot(slot,dir) {
  const video=join(staging,slot+'.webm'), poster=join(staging,slot+'.webp');
  // The loop starts at frame 11. Blend the last eleven frames into 0..10,
  // so the final cut advances naturally from frame 10 to frame 11.
  const grades={light:'eq=gamma=1.16:saturation=1.1,',night:'eq=gamma=1.10:saturation=1.12,'};
  const grade=grades[slot]||'';
  const filters='[0:v]split=2[body][lead];[body]trim=start_frame=11,setpts=PTS-STARTPTS[a];[lead]trim=end_frame=11,setpts=PTS-STARTPTS[b];[a][b]xfade=transition=fade:duration=0.35:offset=5.133333,'+grade+'scale=in_range=full:out_range=limited:out_color_matrix=bt709,format=yuv420p[v]';
  const base=['-framerate',String(fps),'-i',join(dir,'%03d.jpg'),'-filter_complex',filters,'-map','[v]','-frames:v',String(loopFrames),'-an','-c:v','libvpx-vp9','-row-mt','1','-threads','6','-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709'];
  let rate=420,bytes=0;
  for(let attempt=0;attempt<4;attempt++){
    encode([...base,'-b:v',rate+'k','-auto-alt-ref','0','-lag-in-frames','0',video]);
    bytes=(await stat(video)).size;
    if(bytes>=180*1024 && bytes<=450*1024)break;
    rate=Math.round(rate*(340*1024)/bytes);
  }
  assert.ok(bytes>=180*1024 && bytes<=450*1024,slot+' video bytes: '+bytes);
  for(const quality of [83,72,62,52,42,32,24]){
    encode(['-i',join(dir,'011.jpg'),'-vf',grade?grade.slice(0,-1):'null','-c:v','libwebp','-quality',String(quality),poster]);
    if((await stat(poster)).size<=61440)break;
  }
  assert.ok((await stat(poster)).size<=61440);
}
process.env.BROWSER_QA_ROOT='.';
const selected=shots.filter(s=>!process.env.GALLERY_SLOTS || process.env.GALLERY_SLOTS.split(',').includes(s.slot));
assert.ok(selected.length,'No matching shot');
async function record(browser,url){
  const page=await browser.newPage({viewport:{width:1280,height:720},serviceWorkers:'block'});
  page.on('pageerror',e=>console.error(e.message));
  page.on('console',m=>{if(m.type()==='error')console.warn(m.text().slice(0,200));});
  console.log('Loading city',url);
  await page.goto(new URL('?debug=1',url).href,{waitUntil:'domcontentloaded'});
  await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout:120000});
  console.log('Home ready');
  await page.locator('#start-button').click();
  const confirm=page.locator('#character-confirm');
  await page.locator('#character-next').click();
  await page.locator('#character-nickname').fill('Gallery');
  await confirm.click();
  await page.locator('#topbar').waitFor();
  const gpu=await page.evaluate(async ()=>{
    const gl=document.querySelector('#world').getContext('webgl2');
    const name=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    const {Scene}=await import('three');
    const previous=Scene.prototype.onBeforeRender;
    Scene.prototype.onBeforeRender=function(renderer,scene,camera,...rest){
      previous.call(this,renderer,scene,camera,...rest);
      const rig=window.galleryRig;
      if(!rig || !camera.isPerspectiveCamera || !this.children.some(o=>o.name==='city-sky'))return;
      const [x,y,z]=rig.anchor, [ex,ey,ez]=rig.eye, [tx,ty,tz]=rig.target;
      camera.position.set(x+ex+rig.dx,y+ey,z+ez+rig.dz);
      camera.fov=rig.fov;
      camera.updateProjectionMatrix();
      camera.lookAt(x+tx+rig.dx,y+ty,z+tz+rig.dz);
      camera.updateMatrixWorld(true);
      // Rain normally follows the playable camera. Centre the engine emitter on the filming rig.
      if(rig.weather==='rain'){
        const rain=this.getObjectByName('city-rain');
        if(rain){rain.position.copy(camera.position);rain.updateMatrixWorld(true);}
      }
    };
    window.__game.world.setQuality('high',{acesEnabled:true,selectiveBloomEnabled:true});
    return name;
  });
  console.log(gpu,staging);
  assert.match(gpu,/RTX 5080/);
  for(const shot of selected){
    const dir=join(staging,shot.slot);
    await mkdir(dir);
    const location=await page.evaluate(async shot=>{
      const app=window.__game,w=app.world;
      window.galleryRig=null;
      app.setManualSimulation(false);
      const poi=app.pois.find(p=>p.id===shot.poi);
      if(shot.slot==='night'){
        const {WUYI}=await import('/src/wuyi-data.mjs');
        const spawn=WUYI.start;
        if(!await w.restore({x:spawn.x,z:spawn.z}))throw Error('Wuyi landing rejected');
      }else{
        let anchor=poi?.world;
        if(shot.landing)anchor={x:shot.landing[0],z:shot.landing[1]};
        if(shot.spot){
          const {spots}=await (await fetch('/data/street-life.json')).json();
          anchor=spots.find(spot=>spot.id===shot.spot);
        }
        const offsets=[[0,0],[2,0],[0,-3],[0,4],[6,0],[-6,0],[0,12],[12,0],[0,-15],[-12,0],[18,18],[-22,-22],[30,0]];
        const options=offsets.map(([dx,dz])=>({x:anchor.x+dx,z:anchor.z+dz}));
        if(!await w.restore(options[0],{alternativeSpawns:options.slice(1)}))throw Error('No safe arrival for '+shot.slot);
      }
      w.setCameraMode(shot.follow?'third':'first');
      w.setWeather(shot.weather||'clear');
      app.setTestTime(shot.hour);
      for(let i=0;i<35;i++){
        w.pumpStreaming(16);
        await new Promise(requestAnimationFrame);
        if(i>6 && w.hasBuiltNeighborhood())break;
      }
      app.setManualSimulation(true);
      const state=w.getState();
      const absolute=w.getSceneEvidence().cameraPose;
      // Read the camera before the capture rig takes over to resolve the floating origin.
      const {Scene}=await import('three');
      const prev=Scene.prototype.onBeforeRender;
      let origin;
      Scene.prototype.onBeforeRender=function(r,s,c,...rest){
        if(c.isPerspectiveCamera && this.children.some(o=>o.name==='city-sky'))origin=[absolute.x-c.position.x,absolute.z-c.position.z];
        prev.call(this,r,s,c,...rest);
      };
      try{w.render();}finally{Scene.prototype.onBeforeRender=prev;}
      const anchor=shot.arrival||shot.follow||!poi?state:poi.world;
      window.galleryRig={...shot,origin,dx:0,dz:0,anchor:[anchor.x-origin[0],state.y,anchor.z-origin[1]]};
      return {x:anchor.x,z:anchor.z,y:state.y,arrival:[state.x,state.z],origin};
    },shot);
    console.log(shot.slot,JSON.stringify(location));
    const scout=process.env.GALLERY_SCOUT==='1';
    for(let i=0;i<(scout?1:frames);i++){
      const frame=await page.evaluate(({i,frames,fps,scout})=>{
        const w=window.__game.world, rig=window.galleryRig;
        const progress=scout?0:i/(frames-1);
        w.update(1/fps,rig.follow?{forward:0.04,right:0,analog:true}:{},false);
        if(rig.follow){
          const state=w.getState();
          rig.dx=state.x-rig.origin[0]-rig.anchor[0];
          rig.dz=state.z-rig.origin[1]-rig.anchor[2];
          if(Math.hypot(rig.dx,rig.dz)>1.2)throw Error('Follow distance exceeded');
        }else{
          const vx=rig.target[0]-rig.eye[0], vz=rig.target[2]-rig.eye[2];
          const step=rig.travel*progress/Math.hypot(vx,vz);
          rig.dx=step*(rig.lateral?-vz:vx);
          rig.dz=step*(rig.lateral?vx:vz);
        }
        w.render();
        return document.querySelector('#world').toDataURL('image/jpeg',.95).split(',')[1];
      },{i,frames,fps,scout});
      await writeFile(join(dir,String(i).padStart(3,'0')+'.jpg'),Buffer.from(frame,'base64'));
    }
    if(!scout){
      if(shot.follow)console.log('Follow displacement (m)',await page.evaluate(()=>Math.hypot(window.galleryRig.dx,window.galleryRig.dz)));
      await encodeShot(shot.slot,dir);
    }
  }
  await page.close();
}

await withFishingBrowser(async (browser,url)=>{
  if(process.env.GALLERY_FINALIZE!=='1'){
    if(process.env.GALLERY_FRAMES_ROOT){
      for(const {slot} of selected)await encodeShot(slot,join(process.env.GALLERY_FRAMES_ROOT,slot));
    }else{
      await record(browser,url);
      if(process.env.GALLERY_SCOUT==='1')return;
    }
    await mkdir(out,{recursive:true});
    for(const {slot} of selected)for(const ext of ['.webm','.webp'])await copyFile(join(staging,slot+ext),join(out,slot+ext));
    if(selected.length!==shots.length)return;
  }
  const cards=shots.map(({slot})=>({slot,src:slot+'.webm',poster:slot+'.webp'}));
  for(const {src,poster} of cards){
    for(const file of [src,poster])await stat(join(out,file));
  }
  await writeFile(join(out,'manifest.json'),JSON.stringify({cards},null,2)+'\n');
  for(const width of [1920,390]){
    const home=await browser.newPage({viewport:{width,height:width===390?844:1080},serviceWorkers:'block'});
    await home.goto(url,{waitUntil:'domcontentloaded'});
    await home.locator('#welcome[data-boot-state="ready"]').waitFor({timeout:120000});
    await home.waitForFunction(()=>{
      const videos=[...document.querySelectorAll('.media-card video')];
      return videos.length===6 && videos.every(v=>v.poster.includes('/home-gallery/'));
    });
    const status=await home.evaluate(async()=>{
      const base='/assets/ui/home-gallery/',manifest=await fetch(base+'manifest.json');
      const {cards}=await manifest.json();
      return Promise.all([manifest.status,...cards.flatMap(c=>[c.src,c.poster].map(async f=>(await fetch(base+f)).status))]);
    });
    assert.ok(status.every(s=>s===200));
    await home.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.querySelectorAll('.media-card video')].map(v=>{const im=new Image();im.src=v.poster;return im.decode();}));});
    console.log('Media playback',width,await home.evaluate(()=>[...document.querySelectorAll('.media-card video[src]')].map(v=>({src:v.currentSrc,time:v.currentTime,ready:v.readyState,paused:v.paused,error:v.error?.message,network:v.networkState}))));
    await home.waitForFunction(limit=>{
      const active=[...document.querySelectorAll('.media-card video[src]')];
      return active.length===limit && active.every(v=>v.readyState>=2 && v.currentTime>0 && !v.error);
    },width===390?1:2,{timeout:15000}).catch(async error=>{console.warn(await home.evaluate(()=>[...document.querySelectorAll('.media-card video[src]')].map(v=>[v.currentSrc,v.currentTime,v.readyState,v.paused,v.error?.message,v.networkState])));throw error;});
    if(process.env.GALLERY_SCREENSHOTS)await home.screenshot({path:join(process.env.GALLERY_SCREENSHOTS,'flow-final6-'+width+'.png')});
    await home.close();
  }
},{native:true});
