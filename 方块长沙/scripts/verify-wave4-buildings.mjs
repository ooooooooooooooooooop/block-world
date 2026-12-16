import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdir,readFile,realpath,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {extname,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {resolvePlaywrightPath,resolveChromiumPath} from './run-browser-tests.mjs';

const source=fileURLToPath(new URL('../',import.meta.url));
const {values:args}=parseArgs({options:{
  mode:{type:'string'},root:{type:'string'},baseline:{type:'string'},
  gpu:{type:'string',default:'swiftshader'},out:{type:'string'},combined:{type:'boolean'},
}});
const mode=args.mode??(args.baseline?'world':'sample');
assert.ok(['sample','street','world'].includes(mode),'--mode must be sample, street or world');
assert.ok(['swiftshader','d3d11'].includes(args.gpu),'--gpu must be swiftshader or d3d11');
assert.ok(mode!=='world'||args.root&&args.baseline,'world mode requires --root and --baseline');
const root=await realpath(resolve(args.root??source));
const baseline=args.baseline?await realpath(resolve(args.baseline)):null;
if(mode==='world'){
  assert.notEqual(root,baseline,'baseline and candidate must be separate builds');
  for(const dir of [root,baseline]){
    await readFile(resolve(dir,'build-info.json'));
    await readFile(resolve(dir,'index.html'));
  }
}
const hashes=async dir=>Object.fromEntries(await Promise.all(
  ['building-facade.mjs','building-facade-look.mjs','building-roofs.mjs','shared-building-visuals.mjs']
    .filter(name=>existsSync(resolve(dir,'src',name))).map(async name=>
    [name,createHash('sha256').update(await readFile(resolve(dir,'src',name))).digest('hex')])));
const output=args.out&&resolve(args.out);
if(output){
  assert.ok(![resolve(source),root,baseline].filter(Boolean).some(dir=>{
    const path=relative(dir,output);
    return !path||(!path.startsWith('..'+sep)&&path!=='..'&&!/^[A-Za-z]:/.test(path));
  }),'--out must be outside the game and input builds');
  await mkdir(output,{recursive:true});
}
const artifact=async (name,bytes)=>{if(output)await writeFile(resolve(output,name),bytes);};
const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.json':'application/json',
  '.css':'text/css','.png':'image/png','.webp':'image/webp','.wasm':'application/wasm','.woff2':'font/woff2'};
const samplePage=`<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
<script type="importmap">{"imports":{"three":"/vendor/three/three.module.js","three/addons/":"/vendor/three/addons/"}}</script>`;

async function serve(dir){
  const vendor=existsSync(resolve(dir,'vendor/three/three.module.js'))?null:resolve(source,'node_modules/three');
  const server=createServer(async(req,res)=>{
    try{
      let path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      if(req.method!=='GET'||path.includes('\\')||path.split('/').some(part=>part.startsWith('.'))||
        /\/(?:raw|node_modules|\.git)(?:\/|$)/i.test(path))return res.writeHead(403).end();
      if(path==='/__wave4_sample')return res.writeHead(200,{'Content-Type':'text/html'}).end(samplePage);
      if(path==='/')path='/index.html';
      let base=dir;
      if(vendor&&path.startsWith('/vendor/three/')){
        base=vendor;
        path=path.replace('/vendor/three/','/build/').replace('/build/addons/','/examples/jsm/');
      }
      const file=await realpath(resolve(base,'.'+path));
      const rel=relative(base,file);
      if(rel.startsWith('..')||/^[A-Za-z]:/.test(rel))return res.writeHead(403).end();
      res.writeHead(200,{'Content-Type':types[extname(file)]??'application/octet-stream','Cache-Control':'no-store'});
      res.end(await readFile(file));
    }catch{if(!res.headersSent)res.writeHead(404);res.end();}
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {url:`http://127.0.0.1:${server.address().port}`,close:()=>new Promise(done=>{
    server.close(done);server.closeAllConnections();
  })};
}

function observe(page){
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error'||/VALIDATE_STATUS|INVALID_(?:OPERATION|ENUM|VALUE)|CONTEXT_LOST_WEBGL/i.test(message.text()))
      errors.push(message.text());
  });
  page.on('response',response=>{if(response.status()>=400)errors.push(`${response.status()} ${response.url()}`);});
  return errors;
}

// Runs in Chromium. Library imports and production shader compilation occur
// inside the isolated page. Each pair uses the same atlas, camera and lights.
async function renderSample(){
  const THREE=await import('three');
  const {createBuildingGeometry,createBuildingKit}=await import('/src/building-facade.mjs');
  const {resolveBuildingDimensions}=await import('/src/building-dimensions.mjs');
  const {fnv1a24}=await import('/src/building-facade-look.mjs');
  const {createPixelPalette}=await import('/src/pixel-surfaces.mjs');
  const {createSelectiveBloom}=await import('/src/selective-bloom.mjs');
  const width=560,height=768;
  const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
  renderer.setSize(width,height);
  document.body.style.margin='0';
  document.body.append(renderer.domElement);
  const gl=renderer.getContext();
  const ext=gl.getExtension('WEBGL_debug_renderer_info');
  const gpu={version:gl.getParameter(gl.VERSION),renderer:ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)};
  const size=width*height*4;
  const background=new THREE.Color(0x17212d);
  const scene=new THREE.Scene();
  scene.background=background;
  scene.add(new THREE.AmbientLight(0xffffff,1.15));
  const sun=new THREE.DirectionalLight(0xffecdb,1.3);
  sun.position.set(18,26,10);scene.add(sun);
  const camera=new THREE.OrthographicCamera(-18,18,24.686,-24.686,0.1,200);
  const vec=(x,y,z)=>({value:new THREE.Vector3(x,y,z)});
  const skyUniforms={uFacadeSkyTop:vec(.20,.46,.90),uFacadeSkyHorizon:vec(.61,.73,.87),uFacadeSkyBottom:vec(.18,.20,.26),
    uFacadeSunColor:vec(1,.80,.61),uCitySunDirection:{value:sun.position.clone().normalize()},
    uFacadeSunset:{value:0},uCityNight:{value:0}};
  let surfaces=createPixelPalette(),kit=createBuildingKit({surfaces,skyUniforms,enhancedFacades:true,contactQuality:'low'});
  const bloom=createSelectiveBloom(renderer);
  const meshes=[];
  const images={};
  const rows=[];
  const roofHeight=45;
  const point=(x,y,z)=>new THREE.Vector3(x,y,z).project(camera);
  const windowPoint=(x,y,z)=>{
    const p=point(x,y,z);
    return [Math.floor((p.x+1)*width/2),Math.floor((p.y+1)*height/2)];
  };
  function render(mesh,{glow=0,hour=12.5,quality='high',angle='front',bloomOn=false}={}){
    kit.setQuality(quality);kit.setNightGlow(glow);
    skyUniforms.uCityNight.value=glow;
    skyUniforms.uFacadeSunset.value=hour===8.5?.18:hour===17.5?.35:0;
    sun.intensity=1.3;
    camera.position.set(...(angle==='roof'?[32,85,48]:angle==='crown'?[0,45,65]:angle==='oblique'?[40,27,44]:[0,24,65]));
    camera.lookAt(0,angle==='roof'||angle==='crown'?37:24,0);camera.updateMatrixWorld();
    scene.add(mesh);
    renderer.info.reset();
    if(bloomOn)bloom.render(scene,camera,{enabled:true,hour:22.5,quality,glow});
    else renderer.render(scene,camera);
    const pixels=new Uint8Array(size);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const calls=renderer.info.render.calls,triangles=renderer.info.render.triangles;
    scene.remove(mesh);
    if(gl.getError()!==gl.NO_ERROR||gl.isContextLost())throw Error('WebGL error while reading sample');
    return {pixels,calls,triangles};
  }
  function pixel(frame,x,y,z=8.001){
    const [sx,sy]=windowPoint(x,y,z),i=4*(sx+width*sy);
    return frame.pixels.subarray(i,i+3);
  }
  const luma=rgb=>.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
  const delta=(a,b)=>Math.max(...Array.from(a,(v,i)=>Math.abs(v-b[i])));
  function mesh(type,rhythm,legacy=false){
    const key=Array.from({length:512},(_,i)=>`way/wave4-${type}-${i}`).find(key=>{
      const seed=fnv1a24(key),officeSeed=seed&0x7fffff;
      return seed%3===0&&(officeSeed&3)!==0&&((officeSeed>>>2)%3)===rhythm;
    });
    const b={id:key,sourceConflict:legacy,polygon:[[-15,-8],[15,-8],[15,8],[-15,8]],
      assetSource:{key,tags:{building:type,height:String(roofHeight),'building:levels':'12'}}};
    const entry={originX:0,originZ:0},d=resolveBuildingDimensions(b);
    const result=kit.create(b,createBuildingGeometry(b,entry,d).geometry,0,entry,d,
      {architecturalTrim:true,sampleGround:()=>0});
    meshes.push(result);
    return result;
  }
  const bytes=mesh=>Object.values(mesh.geometry.attributes).reduce((sum,a)=>sum+a.array.byteLength,0);
  const shot=(name)=>{images[name]=renderer.domElement.toDataURL('image/png').split(',')[1];};
  try{
    for(const [type,rhythm] of [['office',0],['retail',1],['office',2],['apartments',0],['school',0]]){
      const current=mesh(type,rhythm),previous=mesh(type,rhythm,true),name=`${type}-${rhythm}`;
      for(const quality of ['low','medium','high']){
        for(const [hour,glow] of [[8.5,0],[12.5,0],[17.5,.35],[22.5,1]]){
          const a=render(current,{quality,glow,hour}),b=render(previous,{quality,glow,hour});
          if(a.calls!==1||b.calls!==1||a.triangles!==b.triangles||bytes(current)!==bytes(previous))
            throw Error(`sample budget changed for ${name} ${quality}/${hour}`);
          if(luma(pixel(a,0,26))<25||delta(pixel(a,0,26),pixel(a,16,26))<12)
            throw Error(`blank facade ROI for ${name} ${quality}/${hour}`);
          rows.push({name,quality,hour,drawDelta:a.calls-b.calls,geometryDelta:bytes(current)-bytes(previous)});
        }
      }
      const day=render(current);shot(`${name}-day`);
      const oldDay=render(previous);shot(`${name}-day-legacy`);
      const low=render(current,{quality:'low'});
      const oblique=render(current,{angle:'oblique'});shot(`${name}-oblique`);
      const obliqueMedium=render(current,{angle:'oblique',quality:'medium'});
      let obliqueGlassDelta=0;
      for(let i=0;i<150;i++)for(let j=0;j<48;j++){
        const x=-12+i*.16,y=26+j*.25;
        const a=pixel(oblique,x,y),b=pixel(obliqueMedium,x,y);
        if(b[2]>b[0]+12&&delta(a,b)>=2)obliqueGlassDelta++;
      }
      if(obliqueGlassDelta<20)throw Error(`high-quality oblique window effect missing for ${name}: ${obliqueGlassDelta}`);
      const upper=current.userData.building.upperFloorHeight,band=(frame,offset)=>
        [...Array(100)].map((_,i)=>luma(pixel(frame,-12+i*.24,roofHeight-upper*offset)));
      const night=render(current,{glow:1});shot(`${name}-night`);
      const nightBloom=render(current,{glow:1,bloomOn:true});shot(`${name}-night-bloom`);
      if(bloom.evidence().batches!==1)throw Error(`facade bloom proxy missing for ${name}`);
      const oldBloom=render(previous,{glow:1,bloomOn:true});
      if(nightBloom.calls!==oldBloom.calls||nightBloom.triangles!==oldBloom.triangles)
        throw Error(`bloom render budget changed for ${name}`);
      const oldNight=render(previous,{glow:1});
      const mean=a=>a.reduce((sum,v)=>sum+v,0)/a.length;
      const line=mean(band(night,.10))-mean(band(day,.10));
      const lineVersusLegacy=mean(band(night,.10))-mean(band(oldNight,.10));
      const second=mean(band(night,.29))-mean(band(day,.29));
      let rail=0,glassBright=0,glassDark=0,qualityPixels=0,residentialCrown=0,bloomPixels=0;
      const paneValues=new Set();
      for(let ix=0;ix<224;ix++)for(let iy=0;iy<167;iy++){
        const x=-13.5+ix*.12,y=25+iy*.12;
        const before=pixel(oldDay,x,y),after=pixel(day,x,y),nightPixel=pixel(night,x,y);
        if(before[2]>before[0]+14&&before[1]>before[0]+8){
          if(luma(after)>luma(before)+5)glassBright++;
          if(luma(after)<luma(before)-5)glassDark++;
          if(delta(after,pixel(low,x,y))>=7)qualityPixels++;
          if(y>30&&y<32)paneValues.add(Math.round(luma(after)/5));
        }
        if(y>roofHeight-upper*2.8&&y<roofHeight-upper*.36){
          if(luma(nightPixel)-luma(pixel(oldNight,x,y))>28)rail++;
        }
        if(y>roofHeight-upper*.9&&delta(nightPixel,pixel(nightBloom,x,y))>=8)bloomPixels++;
        if(type==='apartments'&&y>roofHeight-upper*.9&&luma(nightPixel)>luma(pixel(oldNight,x,y))+50)residentialCrown++;
      }
      if(glassDark<25||glassBright<25||qualityPixels<25||paneValues.size<3)
        throw Error(`window depth/curtain/quality pixels missing for ${name}: ${[glassDark,glassBright,qualityPixels,paneValues.size]}`);
      if(type==='office'||type==='retail'){
        if(line<16||bloomPixels<20||rhythm===1&&second<16||rhythm!==1&&second>line*.67||rhythm===2&&rail<30)
          throw Error(`visible crown rhythm failed for ${name}: ${[line,second,rail,bloomPixels]}`);
      }
      if(type==='apartments'&&(lineVersusLegacy>10||residentialCrown>20))
        throw Error(`contour spill onto residential facade: ${lineVersusLegacy}, ${residentialCrown}`);
      const roof=render(current,{angle:'roof'});shot(`${name}-roof`);
      const oldRoof=render(previous,{angle:'roof'});shot(`${name}-roof-legacy`);
      const planter=current.userData.building.architecturalTrim.find(piece=>piece.kind==='planter');
      const projected=planter&&[-1,1].flatMap(x=>[-1,1].flatMap(z=>[0,1].map(y=>windowPoint(
        planter.centre[0]+x*planter.width*planter.u[0]/2+z*planter.depth*planter.v[0]/2,
        planter.bottom+y*planter.height,
        planter.centre[1]+x*planter.width*planter.u[1]/2+z*planter.depth*planter.v[1]/2,
      ))));
      const roofROI=projected&&[0,1].map(axis=>[Math.min(...projected.map(p=>p[axis])),Math.max(...projected.map(p=>p[axis]))]);
      const crown=render(current,{angle:'crown'});shot(`${name}-crown`);
      const oldCrown=render(previous,{angle:'crown'});shot(`${name}-crown-legacy`);
      let roofGreen=0,oldGreen=0,roofChanges=0,roofSilhouetteChanges=0;
      const bg=crown.pixels.subarray(size-4,size-1);
      const isBackground=rgb=>delta(rgb,bg)<=2;
      if(roofROI)for(let y=roofROI[1][0];y<=roofROI[1][1];y++)for(let x=roofROI[0][0];x<=roofROI[0][1];x++){
        const i=4*(x+width*y),a=roof.pixels.subarray(i,i+3),b=oldRoof.pixels.subarray(i,i+3);
        if(a[1]>a[0]+12&&a[1]>a[2]+18)roofGreen++;
        if(b[1]>b[0]+12&&b[1]>b[2]+18)oldGreen++;
        if(delta(a,b)>=8)roofChanges++;
      }
      for(let i=0;i<size;i+=4){
        if(isBackground(crown.pixels.subarray(i,i+3))!==isBackground(oldCrown.pixels.subarray(i,i+3)))roofSilhouetteChanges++;
      }
      if((type==='office'||type==='retail')&&(roofGreen-oldGreen<30||roofChanges<100||roofSilhouetteChanges<5))
        throw Error(`roof outline or plants missing for ${name}: ${[roofGreen,oldGreen,roofChanges,roofSilhouetteChanges]}`);
      rows.push({name,glassDark,glassBright,qualityPixels,obliqueGlassDelta,paneTones:paneValues.size,line,second,rail,bloomPixels,roofGreen,oldGreen,roofROI,roofChanges,roofSilhouetteChanges,
        bloomDraws:bloom.evidence().extraDrawCalls,obliqueDraws:oblique.calls});
    }
    const warmedGeometryCount=renderer.info.memory.geometries;
    for(let i=0;i<20;i++){
      const temp=mesh('office',i%3);
      render(temp,{quality:['low','medium','high'][i%3],glow:i%2});
      temp.geometry.dispose();
      meshes.pop();
      if(renderer.info.memory.geometries!==warmedGeometryCount)throw Error('sample geometry leaked after disposal');
    }
    const beforeLoss=render(meshes[0],{glow:1,bloomOn:true});
    const reset=gl.getExtension('WEBGL_lose_context');
    if(!reset)throw Error('WebGL context restoration probe unavailable');
    const waitFor=(name,act)=>new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error(`${name} timed out`)),8000);
      renderer.domElement.addEventListener(name,event=>{
        if(name==='webglcontextlost')event.preventDefault();
        clearTimeout(timeout);resolve();
      },{once:true});
      act();
    });
    bloom.contextLost();
    await waitFor('webglcontextlost',()=>reset.loseContext());
    // The app pauses on context loss and resumes through a reload. Retire the
    // previous GPU owners while lost, then rebuild the production fixture.
    for(const m of meshes.splice(0))m.geometry.dispose();
    kit.dispose();surfaces.dispose();
    await waitFor('webglcontextrestored',()=>setTimeout(()=>reset.restoreContext(),100));
    bloom.contextRestored();
    surfaces=createPixelPalette();kit=createBuildingKit({surfaces,skyUniforms,enhancedFacades:true,contactQuality:'low'});
    const restored=render(mesh('office',0),{glow:1,bloomOn:true});
    if(delta(pixel(beforeLoss,0,44.65),pixel(restored,0,44.65))>3||restored.calls!==beforeLoss.calls)
      throw Error('fascia or bloom changed after WebGL context restoration');
    return {gpu,viewport:{width,height,dpr:1},rows,images,lifecycle:{geometryReleases:20,contextRestoredByFixtureRebuild:true}};
  } catch(error){
    shot('failure');
    return {gpu,viewport:{width,height,dpr:1},rows,images,failure:error.message};
  } finally {
    for(const m of meshes)m.geometry.dispose();
    bloom.dispose();kit.dispose();surfaces.dispose();renderer.dispose();
  }
}

function verifyGpu(gpu){
  assert.match(gpu.version,/WebGL 2/);
  assert.match(gpu.renderer??'',args.gpu==='swiftshader'?/SwiftShader/i:/D3D11/i);
  if(args.gpu==='d3d11')assert.doesNotMatch(gpu.renderer,/SwiftShader|WARP|Basic Render Driver/i);
}

async function runSample(browser,url){
  const page=await browser.newPage({viewport:{width:560,height:768},deviceScaleFactor:1,serviceWorkers:'block'});
  try{
    const errors=observe(page);
    await page.goto(url+'/__wave4_sample');
    const {images,...result}=await page.evaluate(renderSample);
    for(const [name,data] of Object.entries(images))await artifact(`${name}.png`,Buffer.from(data,'base64'));
    if(result.failure||errors.length)await artifact('failure.json',JSON.stringify({result,errors},null,2));
    assert.equal(result.failure,undefined,result.failure);
    verifyGpu(result.gpu);
    assert.deepEqual(errors,[]);
    return result;
  }finally{await page.close();}
}

// Fixed, restorable public poses shared with the browser journey tests.
const hotspots=[
  ['wuyi',{x:-2795,z:94,yaw:.12,pitch:.02},326,22.5,'rain'],
  ['dufu',{x:-3578.444140009243,y:35.30777519356171,z:1283.013313766504,yaw:-1.5631514403903015,pitch:.12},155,8.5,'clear'],
  ['orange-isle',{x:-4389.072081900995,y:36.28107361777328,z:3278.1199213485365,yaw:-.5584693497122569,pitch:-.02},188,8.5,'clear'],
  ['yuelu',{x:-6274.48557673422,y:64.81880789518728,z:1797.5799156788391,yaw:-1.4701272626871487,pitch:-.02},362,17.5,'clear'],
  ['yanghu',{x:-7279.208928234258,y:33.068101999999946,z:8045.232472125672,yaw:0,pitch:.22},125,12.5,'clear'],
];

async function measureWorldFrame({seconds,quality}){
  const {Scene}=await import('three'),world=window.__game.world;
  const previousHook=Scene.prototype.onBeforeRender;
  let renderer,scene;
  Scene.prototype.onBeforeRender=function(current){
    if(this.getObjectByName('block-person-player')){renderer=current;scene=this;}
    previousHook.apply(this,arguments);
  };
  try{world.render();}finally{Scene.prototype.onBeforeRender=previousHook;}
  if(!renderer||!scene)throw Error('world render did not expose the active outdoor scene');
  const qualityMode=world.debug.getQuality();
  const gl=renderer.getContext(),methods={};
  const info=gl.getExtension('WEBGL_debug_renderer_info');
  let calls=0,triangles=0,counting=false;
  const frames=[];
  for(const method of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']){
    methods[method]=gl[method];
    gl[method]=function(mode,...values){
      if(counting){
        calls++;
        const indexed=method.startsWith('drawElements');
        const count=values[indexed?0:1];
        const instances=method.endsWith('Instanced')?values.at(-1):1;
        if(mode===gl.TRIANGLES)triangles+=instances*count/3;
      }
      return methods[method].call(gl,mode,...values);
    };
  }
  let bytes=0,pointLights=0;
  const buffers=new Set(),roof=new Map();
  scene.traverse(object=>{
    if(object.isPointLight)pointLights++;
    for(const attribute of [...Object.values(object.geometry?.attributes??{}),object.geometry?.index,object.instanceMatrix,object.instanceColor]){
      if(!attribute)continue;
      const owner=attribute.isInterleavedBufferAttribute?attribute.data:attribute;
      if(buffers.has(owner))continue;
      buffers.add(owner);bytes+=owner.array.byteLength;
    }
  });
  for(const item of world.debug.getSceneEvidence().cityFacades){
    if(item.family!=='office'&&item.family!=='commercial')continue;
    const reason=item.roofVisual?.reason??'no-wave4-decision';
    const id=item.sourceKey??item.id;
    if(!roof.has(id)||item.roofVisual?.eligible)roof.set(id,reason);
  }
  const renderWorld=world.render;
  try{
    if(qualityMode!==quality)throw Error(`requested ${quality}, effective ${qualityMode}`);
    let previous;
    world.render=function(timestamp){
      const start=performance.now();
      calls=0;triangles=0;counting=true;
      try{return renderWorld.call(this,timestamp);}
      finally{
        counting=false;
        const now=Number.isFinite(timestamp)?timestamp:start;
        if(calls&&previous!==undefined)frames.push({draws:calls,triangles,frameMs:now-previous,cpuMs:performance.now()-start});
        if(calls)previous=now;
      }
    };
    await new Promise(resolve=>setTimeout(resolve,seconds*1000));
    world.render=renderWorld;
    renderWorld.call(world);
    gl.finish();
    const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const colors=new Set();
    for(let i=0;i<pixels.length;i+=68)colors.add((pixels[i]&240)<<8|(pixels[i+1]&240)<<4|(pixels[i+2]&240));
    if(colors.size<18||gl.getError()!==gl.NO_ERROR||gl.isContextLost()||frames.length===0)
      throw Error(`invalid world frame: ${colors.size} colors / ${frames.length} frames`);
    const roofs={};
    for(const reason of roof.values())roofs[reason]=(roofs[reason]??0)+1;
    return {frames,bytes,pointLights,roofs,dpr:renderer.getPixelRatio(),drawingBuffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],
      image:renderer.domElement.toDataURL('image/png').split(',')[1],
      gpu:{version:gl.getParameter(gl.VERSION),renderer:info&&gl.getParameter(info.UNMASKED_RENDERER_WEBGL)}};
  }finally{
    world.render=renderWorld;
    for(const [method,fn] of Object.entries(methods))gl[method]=fn;
  }
}

async function bootWorld(page,url){
  await page.goto(url+'/?debug=1');
  await page.waitForFunction(()=>window.__game,undefined,{timeout:120000});
  await page.locator('#start-button').click();
  await page.locator('#character-confirm').click();
  await page.evaluate(()=>window.__game.setManualSimulation(true));
}

async function restoreWorld(page,{pose,quality,hour,weather}){
  const accepted=await page.evaluate(async({pose,quality,hour,weather})=>{
    const {world,setTestTime}=window.__game;
    world.setQuality(quality);world.setWeather(weather);
    setTestTime(hour);world.setCameraMode('third');
    return world.restore(pose);
  },{pose,quality,hour,weather});
  assert.ok(accepted,'unable to restore world pose');
  await page.waitForFunction(()=>window.__game.world.hasBuiltNeighborhood(),undefined,{timeout:120000});
}

async function runStreet(browser,url){
  const page=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:1,serviceWorkers:'block'});
  try{
    const errors=observe(page);
    await bootWorld(page,url);
    const [name,pose,,hour,weather]=hotspots[0];
    const results=[];
    for(const quality of ['low','medium','high']){
      await restoreWorld(page,{pose,quality,hour,weather});
      const {image,...sample}=await page.evaluate(measureWorldFrame,{seconds:1,quality});
      verifyGpu(sample.gpu);
      await artifact(`${name}-${quality}.png`,Buffer.from(image,'base64'));
      results.push({name,pose,quality,hour,weather,...sample});
    }
    assert.deepEqual(errors,[]);
    assert.ok(results.some(sample=>sample.roofs.adopted>0),'no planted roofs found in the loaded street neighborhood');
    return results;
  }finally{await page.close();}
}

async function runWorld(browser,candidate,reference){
  const percent=(rows,field,p)=>rows.map(row=>row[field]).sort((a,b)=>a-b)[Math.ceil(rows.length*p)-1];
  const data=[],violations=[];
  for(const [device,viewport] of [['desktop',{width:1280,height:800}],['mobile',{width:844,height:390}]]){
    const pages=[];
    try{
      for(const [label,url] of [['baseline',reference],['candidate',candidate]]){
        const page=await browser.newPage({viewport,deviceScaleFactor:1,isMobile:device==='mobile',
          hasTouch:device==='mobile',serviceWorkers:'block'});
        const errors=observe(page);
        pages.push({label,page,errors});
        await bootWorld(page,url);
      }
      for(const [name,pose,cap,hour,weather] of hotspots)for(const quality of ['low','medium','high']){
          const pair=[];
          for(const {label,page,errors} of pages){
            await restoreWorld(page,{pose,quality,hour,weather});
            const windows=[];
            for(let i=0;i<3;i++){
              const {image,...sample}=await page.evaluate(measureWorldFrame,{seconds:20,quality});
              verifyGpu(sample.gpu);
              if(i===0)await artifact(`${device}-${name}-${quality}-${hour}-${label}.png`,Buffer.from(image,'base64'));
              windows.push(sample);
            }
            assert.deepEqual(errors,[]);
            pair.push(windows);
          }
          const [base,current]=pair;
          const key={device,name,quality,hour,weather,pose};
          const index=['low','medium','high'].indexOf(quality);
          const allowed=args.combined?(device==='mobile'?[1,2,2]:[1,2,4])[index]:0;
          const bytesAllowed=args.combined?[.125,.25,.5][index]*2**20:0;
          const delta=current.map((m,i)=>({
            p95Draws:percent(m.frames,'draws',.95)-percent(base[i].frames,'draws',.95),
            peakDraws:Math.max(...m.frames.map(f=>f.draws))-Math.max(...base[i].frames.map(f=>f.draws)),
            bytes:m.bytes-base[i].bytes,pointLights:m.pointLights-base[i].pointLights,
            p95FrameMs:percent(m.frames,'frameMs',.95)-percent(base[i].frames,'frameMs',.95),
          }));
          if(delta.some(row=>row.p95Draws>allowed||row.peakDraws>allowed||row.bytes>bytesAllowed||row.pointLights>0)||
            current.some(m=>percent(m.frames,'draws',.5)>(device==='mobile'?755:cap)))violations.push({key,delta});
          data.push({key,delta,baseline:base,candidate:current});
          console.log(JSON.stringify({key,delta,roofs:current[0].roofs}));
      }
    }finally{for(const {page} of pages)await page.close();}
  }
  await artifact('world-metrics.json',JSON.stringify({data,violations},null,2));
  assert.ok(data.some(row=>row.candidate.some(sample=>sample.roofs.adopted>0)),'no planted roof found in loaded hotspots');
  assert.deepEqual(violations,[]);
  return {data,violations};
}

const playwright=createRequire(import.meta.url)(resolvePlaywrightPath()||'playwright');
const site=await serve(root);
let browser,frozen;
try{
  const flags=args.gpu==='d3d11'?['--use-angle=d3d11','--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
  browser=await playwright.chromium.launch({headless:true,executablePath:resolveChromiumPath()||undefined,
    args:[...flags,'--enable-webgl','--ignore-gpu-blocklist']});
  const report={mode,gpu:args.gpu,browser:browser.version(),root,sourceHashes:await hashes(root),baseline,combined:Boolean(args.combined)};
  if(mode==='sample')report.sample=await runSample(browser,site.url);
  else if(mode==='street')report.street=await runStreet(browser,site.url);
  else {
    frozen=await serve(baseline);
    report.baselineHashes=await hashes(baseline);
    report.world=await runWorld(browser,site.url,frozen.url);
  }
  const json=JSON.stringify(report,null,2);
  await artifact('results.json',json);
  if(report.sample){
    const probes=report.sample.rows.filter(row=>row.quality);
    console.log(JSON.stringify({browser:report.browser,gpu:report.sample.gpu,viewport:report.sample.viewport,
      pairedFrames:probes.length,drawDelta:[...new Set(probes.map(row=>row.drawDelta))],
      geometryDelta:[...new Set(probes.map(row=>row.geometryDelta))],
      lifecycle:report.sample.lifecycle,
      pixels:report.sample.rows.filter(row=>!row.quality)},null,2));
  }else if(report.street){
    console.log(JSON.stringify(report.street.map(({frames,...row})=>({...row,renderedFrames:frames.length})),null,2));
  }else console.log(JSON.stringify({mode,scenarios:report.world.data.length,violations:report.world.violations.length}));
}finally{
  await browser?.close();
  await frozen?.close();
  await site.close();
}
