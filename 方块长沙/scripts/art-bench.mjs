import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises';
import { join, relative, resolve, isAbsolute, sep } from 'node:path';
import { withFishingBrowser } from '../tests/browser-fishing.mjs';
import { imageMetrics } from './lib/image-metrics.mjs';

const brain = process.env.ART_BENCH_BRAIN || 'C:/Users/yexue/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/3f279de9-5cc4-425a-baaa-944e516fc706';
const scratch = join(brain, 'scratch');
const [phase, selection, afterDir, output] = process.argv.slice(2);
const viewport = {width:1344, height:756};
const concepts = {H1:'voxel_river_city_morning_1797403532350.jpg', H2:'midnight_neon_voxel_city_1797403536247.jpg'};
const shot = (name,landing,eye,target,fov,hour,weather='clear',ticks=12) => ({name,landing,eye,target,fov,hour,weather,ticks});
const shots = {
  H1:shot('river-aerial',[-4268,105],[-4515,261,-65],[-4240,40,85],63,8.5),
  H2:shot('wuyi-midnight',[-2863.980269607032,124.30498019312871],[-2887,95,166],[-2925,65,84],65,0,'rain',180),
  R1:shot('river',[-3630,1330],[-4084.95,43.58153533935547,1390.696],[-3684.95,40.58153533935547,1240.696],42,8.5),
  R2:shot('yuelu',[-6266.58,1799.75],[-6327.486,82.48946592695178,1809.196],[-6357.486,75.48946592695178,1789.196],58,13),
  R3:shot('street',[-3321.514,-347.529],[-3316.014,47.53106015624999,-357.529],[-3321.514,47.131060156249994,-342.529],62,15.5),
  R4:shot('pozi-rain',[-3082.729,727.908],[-3083.729,53.957045781249995,721.908],[-3081.479,53.25704578124999,729.908],64,19.25,'rain',90),
  R5:shot('wuyi-rain',[-2863.980269607032,124.30498019312871],[-2886.980269607032,77.65109308018681,166.3049801931287],[-2924.980269607032,78.65109308018681,84.30498019312871],65,22.75,'rain',180)
};
// Normalized rectangles selected on the captured reference frames, in display space.
// Each pair samples visible bright/dark facade material; at night this includes emission.
const masks = {
  H1:{lit:[.534,.025,.547,.054],shade:[.506,.023,.516,.054],flat:[.534,.025,.547,.054]},
  H2:{lit:[.401,.24,.445,.39],shade:[.516,.24,.560,.39],flat:[.42,.77,.47,.80],neon:[.395,.08,.708,.46]},
  R1:{lit:[.129,.20,.143,.40],shade:[.179,.12,.195,.38],flat:[.125,.19,.141,.41]},
  R2:{lit:[.539,.50,.554,.55],shade:[.305,.52,.325,.56],flat:[.04,.52,.11,.59]},
  R3:{lit:[.018,.46,.12,.51],shade:[.34,.46,.40,.51],flat:[.14,.77,.34,.85]},
  R4:{lit:[.72,.24,.77,.29],shade:[.51,.25,.54,.30],flat:[.16,.70,.30,.76],neon:[.64,.34,.80,.40]},
  R5:{lit:[.415,.37,.451,.49],shade:[.51,.37,.552,.49],flat:[.05,.91,.13,.94],neon:[.406,.05,.690,.54]}
};
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function externalDir(dir) {
  const repo = await realpath('..');
  async function check(path) {
    const rel = relative(repo,path);
    assert.ok(isAbsolute(rel) || rel==='..' || rel.startsWith('..'+sep),'Output must be outside repository');
  }
  const path = resolve(dir);
  await check(path);
  await mkdir(path,{recursive:true});
  await check(await realpath(path));
  return path;
}
async function capture(browser,url,id) {
  const page = await browser.newPage({viewport,deviceScaleFactor:1,serviceWorkers:'block'});
  try {
    await page.addInitScript({content:'window.benchMetric = '+imageMetrics.toString()});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if (/Shader Error|VALIDATE_STATUS false|Chunk build failed|CONTEXT_LOST|GL_INVALID/.test(m.text())) errors.push(m.text());});
    await page.addInitScript(()=>{
      let seed=6251;
      Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    });
    // Give the bench ownership of streaming and presentation during the frozen frame.
    await page.route('**/src/app.mjs',async route=>{
      const response=await route.fetch();
      let body=await response.text();
      for(const [from,to] of [['manualSimulation=false;', 'manualSimulation=true;'],['frameScheduler,useWorker:', 'frameScheduler:undefined,useWorker:'],
        ['if(!document.hidden && !routePanel &&','if(!window.benchManual && !document.hidden && !routePanel &&']]){
        assert.equal(body.split(from).length,2,'Missing or ambiguous capture hook: '+from);
        body=body.replace(from,to);
      }
      await route.fulfill({response,body});
    });
    await page.goto(new URL('?debug=1',url).href,{waitUntil:'domcontentloaded'});
    await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout:120000});
    for (const selector of ['#start-button','#character-next']) await page.locator(selector).click();
    await page.locator('#character-nickname').fill('Bench');
    await page.locator('#character-confirm').click();
    await page.locator('#topbar').waitFor();
    const result=await page.evaluate(async config=>{
      const {Scene}=await import('three');
      const app=window.__game, w=app.world;
      const canvas=document.querySelector('#world'),gl=canvas.getContext('webgl2');
      const info=gl?.getExtension('WEBGL_debug_renderer_info');
      if(!info)throw Error('WebGL2 hardware renderer info unavailable; context lost='+gl?.isContextLost());
      const gpu=gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
      if(!/RTX 5080/.test(gpu)||/swiftshader|llvmpipe/i.test(gpu))throw Error('Hardware required: '+gpu);
      let camera,renderer,scene;
      await document.fonts.ready;
      const original=Scene.prototype.onBeforeRender;
      Scene.prototype.onBeforeRender=function(r,s,c,...args){
        if(c.isPerspectiveCamera && this.children.some(o=>o.name==='city-sky')){camera=c;renderer=r;scene=this;}
        return original.call(this,r,s,c,...args);
      };
      window.benchManual=true;
      app.setManualSimulation(true);
      w.setQuality('high',{acesEnabled:true,selectiveBloomEnabled:true});
      const [x,z]=config.landing;
      if(!await w.restore({x,z}))throw Error('Unsafe landing '+config.name);
      w.setCameraMode('first');
      w.setWeather(config.weather);
      app.setTestTime(config.hour);
      for(let i=0;i<600;i++){
        w.pumpStreaming(16);
        if(i>=12 && w.hasBuiltNeighborhood())break;
        await new Promise(requestAnimationFrame);
      }
      if(!w.hasBuiltNeighborhood())throw Error('Incomplete neighborhood '+config.name);
      for(let i=0;i<config.ticks;i++)w.update(1/30,{},false);
      w.render();
      const pose=w.getSceneEvidence().cameraPose;
      const ox=pose.x-camera.position.x,oz=pose.z-camera.position.z;
      const [ex,ey,ez]=config.eye,[tx,ty,tz]=config.target;
      camera.position.set(ex-ox,ey,ez-oz);
      camera.fov=config.fov;
      camera.updateProjectionMatrix();
      camera.lookAt(tx-ox,ty,tz-oz);
      camera.updateMatrixWorld(true);
      let pointLights=0;
      scene.traverse(o=>{if(o.isPointLight)pointLights++;});
      if(pointLights>4)throw Error('PointLight budget exceeded');
      const timer=gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const query=timer && gl.createQuery();
      renderer.info.autoReset=false;
      renderer.info.reset();
      if(query)gl.beginQuery(timer.TIME_ELAPSED_EXT,query);
      w.render();
      if(query)gl.endQuery(timer.TIME_ELAPSED_EXT);
      const {calls,triangles}=renderer.info.render;
      const png=canvas.toDataURL('image/png').split(',')[1];
      renderer.info.reset();
      w.render();
      const repeat=canvas.toDataURL('image/png').split(',')[1];
      let gpuMs=null;
      if(query){
        for(let i=0;i<100&&!gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE);i++)await new Promise(requestAnimationFrame);
        if(gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)&&!gl.getParameter(timer.GPU_DISJOINT_EXT))gpuMs=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
        gl.deleteQuery(query);
      }
      const state=w.getState();
      if(gl.isContextLost())throw Error('WebGL context lost');
      return {gpu,png,repeat,calls,triangles,gpuMs,pointLights,neighborhoodReady:w.hasBuiltNeighborhood(),activeChunks:state.activeChunks,visibleChunkKeys:[...new Set(w.getEyeLevelStreetscape().map(o=>o.chunkKey))].sort(),player:[state.x,state.y,state.z],width:canvas.width,height:canvas.height,
        worldApi:Object.fromEntries(Object.getOwnPropertyNames(w).sort().map(k=>[k,typeof w[k]==='function'?w[k].length:typeof w[k]]))};
    },shots[id]);
    assert.deepEqual(errors,[]);
    assert.equal(result.width,viewport.width);
    assert.equal(result.height,viewport.height);
    assert.ok(result.neighborhoodReady && result.calls>0 && result.triangles>0);
    const {png,repeat,worldApi,...meta}=result;
    const bytes=Buffer.from(png,'base64');
    const analysis=await page.evaluate(async ({png,alternate,regions})=>{
      async function decode(encoded){
        const img=new Image();
        img.src='data:image/png;base64,'+encoded;
        await img.decode();
        const canvas=document.createElement('canvas');
        canvas.width=img.width;
        canvas.height=img.height;
        const ctx=canvas.getContext('2d');
        ctx.drawImage(img,0,0);
        return ctx.getImageData(0,0,img.width,img.height);
      }
      const frame=await decode(png);
      let changedPixels=0,maxChannelDelta=0;
      if(alternate){
        const other=await decode(alternate);
        for(let i=0;i<frame.data.length;i+=4){
          let delta=0;
          for(let j=0;j<4;j++)delta=Math.max(delta,Math.abs(frame.data[i+j]-other.data[i+j]));
          if(delta)changedPixels++;
          maxChannelDelta=Math.max(maxChannelDelta,delta);
        }
      }
      return {metrics:window.benchMetric(frame,regions),repeatDifference:{changedPixels,maxChannelDelta}};
    },{png,alternate:png===repeat?null:repeat,regions:masks[id]});
    const {changedPixels,maxChannelDelta}=analysis.repeatDifference;
    assert.ok(changedPixels<=Math.ceil(meta.width*meta.height*.0001) && maxChannelDelta<=8,
      id+' exceeds frozen-frame tolerance: '+JSON.stringify(analysis.repeatDifference));
    return {bytes,worldApi,meta:{id,...shots[id],...meta,sha256:digest(bytes),
      repeatSha256:digest(Buffer.from(repeat,'base64')),...analysis}};
  }finally{await page.close();}
}
async function triptych(browser,before,after,out) {
  const summary={};
  const records=await Promise.all([before,after].map(async dir=>JSON.parse(await readFile(join(dir,'shots.json'))).shots));
  const page=await browser.newPage();
  try{
    for(const [id,concept] of Object.entries(concepts)){
      if(!records.every(list=>list.some(s=>s.id===id)))continue;
      const frames=records.map(list=>list.find(s=>s.id===id));
      for(const k of ['eye','target','fov','width','height','weather','hour','ticks']){
        assert.deepEqual(frames[0][k],frames[1][k],id+' changed '+k);
      }
      const buffers=await Promise.all([join(before,id+'.png'),join(after,id+'.png'),join(brain,concept)].map(path=>readFile(path)));
      frames.forEach((frame,i)=>assert.equal(frame.sha256,digest(buffers[i]),id+' hash mismatch'));
      const imgs=buffers.map((bytes,i)=>'data:image/'+(i===2?'jpeg':'png')+';base64,'+bytes.toString('base64'));
      const png=await page.evaluate(async srcs=>{
        const canvas=document.createElement('canvas');canvas.width=4032;canvas.height=756;
        const ctx=canvas.getContext('2d');ctx.fillRect(0,0,4032,756);
        for(const [i,src] of srcs.entries()){
          const img=new Image();img.src=src;await img.decode();
          const scale=Math.min(1344/img.width,756/img.height);
          const w=img.width*scale,h=img.height*scale;
          ctx.drawImage(img,i*1344+(1344-w)/2,(756-h)/2,w,h);
        }
        return canvas.toDataURL().split(',')[1];
      },imgs);
      await writeFile(join(out,id+'.png'),Buffer.from(png,'base64'));
      summary[id]={concept,before:frames[0].metrics,after:frames[1].metrics,
        beforeSha256:frames[0].sha256,afterSha256:frames[1].sha256,conceptSha256:digest(buffers[2])};
    }
    assert.ok(Object.keys(summary).length,'No common H1/H2 frames');
    await writeFile(join(out,'comparison.json'),JSON.stringify(summary,null,2));
  }finally{await page.close();}
}
process.env.BROWSER_QA_ROOT='.';
if(phase==='triptych'){
  assert.ok(selection&&afterDir&&output,'triptych <beforeDir> <afterDir> <outDir>');
  const dir=await externalDir(output);
  assert.ok(![await realpath(selection),await realpath(afterDir)].includes(await realpath(dir)),'Choose a separate comparison directory');
  await withFishingBrowser(b=>triptych(b,selection,afterDir,dir),{native:true});
}else{
  assert.ok(['baseline','before','after'].includes(phase),'Expected baseline, before, after or triptych');
  const ids=(selection||'H1,H2,R1-R5').split(',').flatMap(s=>s==='R1-R5'?['R1','R2','R3','R4','R5']:[s]);
  assert.ok(ids.every(id=>Object.hasOwn(shots,id))&&new Set(ids).size===ids.length,'Unknown or duplicate shot');
  const out=await externalDir(process.env.ART_BENCH_OUT||join(scratch,'gen0-'+phase));
  await withFishingBrowser(async(browser,url)=>{
    const manifest={head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),browser:browser.version(),seed:6251,viewport,shots:[]};
    for(const id of ids){
      const {bytes,worldApi,meta}=await capture(browser,url,id);
      manifest.worldApi=worldApi;
      await writeFile(join(out,id+'.png'),bytes);
      manifest.shots.push(meta);
      await writeFile(join(out,'shots.json'),JSON.stringify(manifest,null,2));
      console.log(id,meta.gpu,meta.sha256,meta.repeatSha256,meta.calls,meta.triangles);
    }
  },{native:true});
}
