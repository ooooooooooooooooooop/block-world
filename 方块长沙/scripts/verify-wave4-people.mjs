import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {access, mkdir, readFile, stat, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join, resolve, relative, isAbsolute, extname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {resolveChromiumPath, resolvePlaywrightPath} from './run-browser-tests.mjs';

const {values:options}=parseArgs({options:{mode:{type:'string'},root:{type:'string'},baseline:{type:'string'},
  gpu:{type:'string',default:'swiftshader'},out:{type:'string'},combined:{type:'boolean'}}});
const mode=options.mode??'world';
assert.ok(['sample','street','world'].includes(mode),'Use --mode sample, --mode street, or --mode world');
assert.ok(['swiftshader','d3d11'].includes(options.gpu),'Use --gpu swiftshader or --gpu d3d11');
const root=resolve(options.root??(mode==='world'?'dist':'.'));
const baseline=options.baseline&&resolve(options.baseline);
const out=options.out&&resolve(options.out);
if(mode==='world')assert.ok(baseline,'--baseline must point to a frozen Wave 3 build');
const within=(parent,child)=>{
  const path=relative(parent,child);
  return !path.startsWith('..')&&!isAbsolute(path);
};
if(out){
  assert.ok(!out.split(/[\\/]/).some(part=>['build','dist'].includes(part.toLowerCase())),'Evidence cannot be written to a build directory');
  assert.ok(!baseline||!within(baseline,out),'The baseline is read-only');
  if(mode==='world')assert.ok(!within(root,out),'The candidate build is read-only');
}

const MIME={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json',
  '.css':'text/css','.png':'image/png','.webp':'image/webp','.wasm':'application/wasm','.webmanifest':'application/manifest+json',
  '.mp3':'audio/mpeg','.ogg':'audio/ogg'};

async function serve(directory) {
  const isBuilt=await stat(join(directory,'vendor/three/three.module.js')).then(()=>true,()=>false);
  const vendor=isBuilt?'vendor/three':'node_modules/three';
  const three=isBuilt?`${vendor}/three.module.js`:`${vendor}/build/three.module.js`;
  const addons=isBuilt?`${vendor}/addons/`:`${vendor}/examples/jsm/`;
  await access(join(directory,three));
  const server=createServer(async(req,res)=>{
    try {
      let pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      if(pathname==='/__people_sample'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        res.end(`<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
          <script type="importmap">${JSON.stringify({imports:{three:`/${three}`,'three/addons/':`/${addons}`}})}</script>`);
        return;
      }
      if(!isBuilt&&pathname.startsWith('/vendor/three/addons/'))pathname=pathname.replace('/vendor/three/addons/',`/${addons}`);
      else if(!isBuilt&&pathname.startsWith('/vendor/three/'))pathname=pathname.replace('/vendor/three/',`/${vendor}/build/`);
      if(pathname.includes('\\')||pathname.includes('/raw/')||pathname.includes('/.'))throw new Error('not public');
      if(!/^\/(?:$|index\.html$|styles\.css$|manifest\.webmanifest$|build-info\.json$|sw\.js$|(?:assets|cities|data|shared-assets|src|vendor|util|node_modules\/three)\/)/.test(pathname)){
        throw new Error('not a served asset');
      }
      const absolute=resolve(directory,`.${pathname==='/'?'/index.html':pathname}`);
      if(!within(directory,absolute))throw new Error('outside root');
      const info=await stat(absolute);
      if(!info.isFile())throw new Error('not a file');
      res.writeHead(200,{'Content-Type':MIME[extname(absolute)]??'application/octet-stream','Content-Length':info.size});
      createReadStream(absolute).on('error',error=>res.destroy(error)).pipe(res);
    } catch {
      res.writeHead(404);res.end();
    }
  });
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  return {server,url:`http://127.0.0.1:${server.address().port}`};
}

async function sample(page,url) {
  await page.goto(`${url}/__people_sample`);
  const evidence=await page.evaluate(async()=>{
    const THREE=await import('three');
    const {makeBlockPerson}=await import('/src/character.mjs');
    const {createPixelPalette}=await import('/src/pixel-surfaces.mjs');
    const {applyCharacterV2Decorations,normalizeCharacterIdentityV2}=await import('/src/character-creator-v2.mjs');
    const {createPeopleBatch}=await import('/src/people-batch.mjs');
    const {createContactShadows}=await import('/src/contact-shadows.mjs');
    const {createCityWeather,rainShelter}=await import('/src/city-weather.mjs');
    const {registerActorShelter,registerPlayerPresentation}=await import('/src/actor-presentation.mjs');
    const scene=new THREE.Scene(), stage=new THREE.Group(), surfaces=createPixelPalette();
    scene.add(stage);
    scene.background=new THREE.Color(0x181e25);
    const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
    const width=420,height=320;
    renderer.setSize(width,height);document.body.append(renderer.domElement);
    const gl=renderer.getContext(), extension=gl.getExtension('WEBGL_debug_renderer_info');
    const gpu={version:gl.getParameter(gl.VERSION),renderer:extension&&gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)};
    const camera=new THREE.OrthographicCamera(-1.68,1.68,1.28,-1.28,.1,20);
    const front=()=>{camera.position.set(0,1.39,-5);camera.lookAt(0,1.28,0);};
    const back=()=>{camera.position.set(0,1.39,5);camera.lookAt(0,1.28,0);};
    front();
    const sun=new THREE.DirectionalLight(0xffe0bf,1.9);
    sun.position.set(-2,4,-3);
    scene.add(sun,new THREE.HemisphereLight(0xf2f7ff,0x8a7f88,1.7));
    const person=makeBlockPerson({surfaces,appearance:{bag:0}});
    stage.add(person.root);
    const crowd=createPeopleBatch({surfaces,idOf:actor=>actor.id});
    stage.add(crowd.root);
    const actors=[0,1].map(id=>{
      const actor=makeBlockPerson({isNpc:true,surfaces,variant:id+2,appearance:{bag:id+1,style:id+1,nightGlow:true}});
      actor.id=id;actor.parts=[];
      actor.root.traverse(part=>{if(part.isMesh)actor.parts.push(part);});
      actor.root.position.set(id===0?-1.1:1.1,0,.1);
      return actor;
    });
    const weather=createCityWeather(scene);
    let bridge=false;
    registerActorShelter(camera,()=>rainShelter({x:0,y:1.6,z:0},null,bridge?
      [{walkSurfaceIndex:{candidates:()=>[{kind:'native-bridge',y:4}]}}]:[]));
    registerPlayerPresentation(camera,person.presentWeather,()=>true);
    const ground=new THREE.Mesh(new THREE.PlaneGeometry(10,10).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:0x9b9892}));
    stage.add(ground);ground.visible=false;
    const shadows=createContactShadows(stage,3), mover=stage.getObjectByName('contact-shadow-movers');
    const bikeRoot=new THREE.Group();bikeRoot.visible=false;
    const frame=()=>{
      renderer.render(scene,camera);
      const pixels=new Uint8Array(width*height*4);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.getError()!==gl.NO_ERROR)throw new Error('WebGL error after readPixels');
      return pixels;
    };
    const pixelAt=(x,y)=>(y*width+x)*4;
    function changed(a,b,[x0,y0,x1,y1], threshold=22) {
      const mask=new Uint8Array(width*height);
      let count=0;
      for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
        const i=pixelAt(x,y);
        const difference=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);
        if(difference>=threshold){count++;mask[i/4]=1;}
      }
      let largest=0;
      for(let i=0;i<mask.length;i++)if(mask[i]){
        const queue=[i];mask[i]=0;
        for(let j=0;j<queue.length;j++){
          const p=queue[j];
          for(const n of [p-width,p+width,p-1,p+1])if(mask[n]){mask[n]=0;queue.push(n);}
        }
        largest=Math.max(largest,queue.length);
      }
      return {count,largest,roi:[x0,y0,x1,y1],area:(x1-x0)*(y1-y0),threshold};
    }
    const image=()=>renderer.domElement.toDataURL('image/png').split(',')[1];
    const images={};
    const frontBase=frame();back();const backBase=frame();
    const styleEvidence=[];
    for(const top of [1,5,3,6]){
      const detail=applyCharacterV2Decorations(person.root,normalizeCharacterIdentityV2({top,backpack:1,hairStyle:10,shoes:4}));
      front();const dressed=frame();
      const hair=changed(frontBase,dressed,[191,215,230,232]);
      const collar=changed(frontBase,dressed,[194,168,226,184]);
      back();const bag=changed(backBase,frame(),[191,123,229,173]);
      if(hair.count<30||collar.count<25||bag.largest<200)throw new Error(`Missing outfit pixels ${JSON.stringify({top,hair,collar,bag})}`);
      images[`style-${top}`]=image();
      styleEvidence.push({top,hair,collar,bag});
      detail.dispose();
    }
    front();
    const decorations=applyCharacterV2Decorations(person.root,normalizeCharacterIdentityV2({top:1,backpack:1}));
    for(const actor of actors)actor.root.updateMatrixWorld(true);
    crowd.update(actors);
    const ensemble=frame();images.ensemble=image();
    crowd.root.visible=false;
    const noCrowd=frame();
    const npcLeft=changed(ensemble,noCrowd,[30,10,120,230]),npcRight=changed(ensemble,noCrowd,[300,10,390,230]);
    if(npcLeft.count<800||npcRight.count<800)throw new Error('NPC silhouettes missing from original instance batches');
    crowd.root.visible=true;
    const rainEvidence=[];
    const canopyRoi=[128,234,271,293];
    for(const quality of ['low','medium','high'])for(const hour of [8.5,12.5,17.5,22.5]){
      sun.intensity=hour===22.5?.22:hour===17.5?1.1:1.9;
      weather.setQuality(quality);weather.setWeather('clear');bridge=false;weather.syncFrame(camera);
      const clear=frame(), baseCalls=renderer.info.render.calls;
      weather.setWeather('rain');weather.syncFrame(camera);
      // Suppress the existing rain particles while comparing the umbrella itself.
      scene.getObjectByName('city-rain').visible=false;
      const open=frame(), openCalls=renderer.info.render.calls;
      bridge=true;weather.syncFrame(camera);scene.getObjectByName('city-rain').visible=false;
      const covered=frame();
      const canopy=changed(clear,open,canopyRoi), folded=changed(clear,covered,canopyRoi);
      if(canopy.largest<150||folded.count!==0||openCalls-baseCalls!==1){
        throw new Error(`Incorrect canopy pixels/draw ${JSON.stringify({quality,hour,canopy,folded,baseCalls,openCalls})}`);
      }
      if(hour===12.5){images[`${quality}-bridge`]=image();bridge=false;weather.syncFrame(camera);
        scene.getObjectByName('city-rain').visible=false;frame();images[`${quality}-rain`]=image();}
      rainEvidence.push({quality,hour,canopy,folded,drawDelta:openCalls-baseCalls});
    }
    weather.setWeather('clear');weather.syncFrame(camera);
    stage.remove(crowd.root);ground.visible=true;
    camera.position.set(3,2.4,-4);camera.lookAt(0,1.1,0);
    const phaseEvidence=[];
    for(let i=0;i<8;i++){
      person.pose({mode:'walk',phase:i*Math.PI/4,speed:1.6,quality:'high'});
      shadows.sync({npcs:[],player:{groundY:0},playerRoot:person.root,bikeRoot,
        surfaceAt:()=>0,time:'day',weather:'clear',sunIntensity:2,traffic:{forEachContact(){}}});
      const withShadow=frame();images[`step-${i}`]=image();mover.visible=false;
      const withoutShadow=frame();
      const feet=person.getContactPoints().feet.sort((a,b)=>a.y-b.y);
      const point=feet[0].clone().project(camera);
      const x=Math.round((point.x+1)*width/2),y=Math.round((point.y+1)*height/2);
      const contact=changed(withShadow,withoutShadow,[x-10,y-11,x+11,y+10],10);
      if(feet[0].y>.001||feet[1].y>.06||contact.count<10)throw new Error(`Missing foot contact ${JSON.stringify({i,feet,contact})}`);
      phaseEvidence.push({i,feet:feet.map(foot=>foot.toArray()),contact});
    }
    const bytes=geometry=>Object.values(geometry.attributes).reduce((sum,attribute)=>sum+attribute.array.byteLength,
      geometry.index?.array.byteLength??0);
    const umbrellaBytes=bytes(person.root.getObjectByName('player-umbrella').geometry);
    let replacementBytes=0;
    person.root.traverse(mesh=>{if(mesh.isMesh&&mesh.material.vertexColors&&mesh.name!=='player-umbrella')replacementBytes+=bytes(mesh.geometry);});
    if(umbrellaBytes+replacementBytes>131072)throw new Error('Sample exceeded low-tier geometry cap');
    decorations.dispose();weather.dispose();shadows.dispose();crowd.dispose();surfaces.dispose();
    for(const root of [person.root,...actors.map(actor=>actor.root)]){
      const materials=new Set();root.traverse(part=>{if(part.isMesh){part.geometry.dispose();materials.add(part.material);}});
      for(const material of materials)material.dispose();
    }
    ground.geometry.dispose();ground.material.dispose();renderer.dispose();
    return {gpu,viewport:{width,height,dpr:1},styleEvidence,rainEvidence,phaseEvidence,npcLeft,npcRight,
      umbrellaBytes,replacementBytes,images};
  });
  return evidence;
}

async function observe(page, errors) {
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',response=>{if(response.status()>=400)errors.push(`${response.status()} ${response.url()}`);});
  page.on('console',message=>{
    if(/shader error|VALIDATE_STATUS|context lost|GL_INVALID|program link|compil(?:e|ation) failed/i.test(message.text())){
      errors.push(message.text());
    }
  });
}

async function world(page, baseUrl, label) {
  await page.addInitScript(()=>{
    const proto=WebGL2RenderingContext.prototype;
    window.peopleDraws=0;
    window.peopleContextLosses=0;
    window.addEventListener('webglcontextlost',()=>window.peopleContextLosses++,true);
    for(const method of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']){
      const draw=proto[method];
      proto[method]=function(...args){window.peopleDraws++;return draw.apply(this,args);};
    }
  });
  await page.goto(`${baseUrl}/?debug=1`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__game?.world,null,{timeout:60_000});
  await page.locator('#start-button').click();
  const confirm=page.locator('#character-confirm'), topbar=page.locator('#topbar');
  await page.locator('#character-confirm:visible, #topbar:visible').first().waitFor();
  if(await confirm.isVisible())await confirm.click();
  await topbar.waitFor();
  const pose={x:-2537.33625,z:254.67625,yaw:Math.PI,pitch:.19};
  assert.equal(await page.evaluate(pose=>window.__game.world.restore(pose),pose),true,'Recorded street pose unavailable');
  await page.waitForFunction(smoke=>{
    const state=window.__game.world.getState();
    return smoke?state.npcCount>=2:!state.loading;
  },mode==='street',{timeout:60_000});
  const actorCheck=label.endsWith('candidate');
  const results=[];
  for(const quality of ['low','medium','high']){
    const result=await page.evaluate(async({quality,label,actorCheck})=>{
      const app=window.__game, world=app.world;
      const {Scene}=await import('three');
      app.setManualSimulation(true);
      app.setTestTime(12.5);
      world.setQuality(quality);
      world.setCameraMode('third');
      world.setWeather('rain');
      let player, visibleInstanceParts=0;
      const previous=Scene.prototype.onBeforeRender;
      Scene.prototype.onBeforeRender=function(...args){
        player=this.getObjectByName('block-person-player')??player;
        const people=this.getObjectByName('city-people');
        if(people)visibleInstanceParts=people.children.reduce((sum,mesh)=>sum+mesh.count,0);
        previous.apply(this,args);
      };
      try{world.render();}finally{Scene.prototype.onBeforeRender=previous;}
      const umbrella=()=>Boolean(player?.getObjectByName('player-umbrella')?.visible);
      const outdoorRain=umbrella();
      world.setCameraMode('first');world.render();const firstPerson=umbrella();
      world.setCameraMode('third');world.setWeather('clear');world.render();const clear=umbrella();
      world.setWeather('rain');world.render();const resumed=umbrella();
      if(actorCheck&&(!outdoorRain||firstPerson||clear||!resumed||!visibleInstanceParts)){
        throw new Error(`Street actors missing or mis-presented: ${JSON.stringify({outdoorRain,firstPerson,clear,resumed,visibleInstanceParts})}`);
      }
      const frames=[];
      for(let i=0;i<30;i++){
        const start=performance.now(), before=window.peopleDraws;
        world.render();
        frames.push({draw:window.peopleDraws-before,ms:performance.now()-start});
      }
      const gl=document.querySelector('#world').getContext('webgl2');
      const extension=gl.getExtension('WEBGL_debug_renderer_info');
      const gpu={version:gl.getParameter(gl.VERSION),renderer:extension&&gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)};
      if(gl.getError()!==gl.NO_ERROR||window.peopleContextLosses)throw new Error('World WebGL reported an error');
      if(!frames.some(frame=>frame.draw>0))throw new Error('No world draws');
      const p95=field=>frames.map(frame=>frame[field]).sort((a,b)=>a-b)[Math.ceil(.95*frames.length)-1];
      const {x,y,z,yaw,pitch,npcCount,loading}=world.getState();
      return {label,quality,effectiveQuality:world.debug.getQuality(),state:{x,y,z,yaw,pitch,npcCount,loading},
        viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},
        gpu,drawP95:p95('draw'),submissionMsP95:p95('ms'),frames,
        actors:{outdoorRain,firstPerson,clear,resumed,visibleInstanceParts}};
    },{quality,label,actorCheck});
    results.push(result);
    if(out)await page.screenshot({path:join(out,`${label}-${quality}.png`)});
  }
  return results;
}

const rendererOk=gpu=>{
  assert.match(gpu.version,/WebGL 2/i);
  assert.match(gpu.renderer??'',options.gpu==='d3d11'?/D3D11/i:/SwiftShader/i);
};

async function main() {
  const entries=[];
  let browser;
  const errors=[];
  const evidence={mode,gpu:options.gpu,root,baseline,combined:Boolean(options.combined)};
  try {
    if(mode==='world'){
      for(const [label,directory] of [['candidate',root],['baseline',baseline]]){
        const manifest=await readFile(join(directory,'build-info.json'));
        evidence[`${label}Build`]={sha256:createHash('sha256').update(manifest).digest('hex'),metadata:JSON.parse(manifest)};
      }
    }
    if(out)await mkdir(out,{recursive:true});
    const path=resolvePlaywrightPath();
    assert.ok(path,'Playwright is unavailable');
    const {chromium}=await import(pathToFileURL(extname(path)?path:join(path,'index.mjs')).href);
    const chromiumPath=resolveChromiumPath();
    const flags=options.gpu==='d3d11'?['--use-angle=d3d11','--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
    browser=await chromium.launch({headless:true,executablePath:chromiumPath||undefined,
      args:[...flags,'--enable-webgl','--ignore-gpu-blocklist']});
    evidence.browser=browser.version();
    const candidate=await serve(root);entries.push(candidate);
    const page=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:1,serviceWorkers:'block'});
    await observe(page,errors);
    try {
      const {images,...pixels}=await sample(page,candidate.url);
      evidence.sample=pixels;rendererOk(pixels.gpu);
      if(out)for(const [name,data] of Object.entries(images))await writeFile(join(out,`${name}.png`),Buffer.from(data,'base64'));
    } catch(error) {
      if(out)await page.screenshot({path:join(out,'sample-failed.png')}).catch(()=>{});
      throw error;
    } finally {
      await page.close();
    }
    if(mode==='world'){
      const frozen=await serve(baseline);entries.push(frozen);
      evidence.world={};
      for(const [form,viewport,mobile] of [['desktop',{width:1280,height:800},false],['mobile',{width:390,height:844},true]]){
        const readings={};
        for(const [label,server] of [['baseline',frozen],['candidate',candidate]]){
          const target=await browser.newPage({viewport,deviceScaleFactor:1,isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
          await observe(target,errors);
          try{readings[label]=await world(target,server.url,`${form}-${label}`);}finally{await target.close();}
        }
        evidence.world[form]=readings;
        readings.delta=readings.candidate.map((frame,i)=>{
          rendererOk(frame.gpu);rendererOk(readings.baseline[i].gpu);
          const delta=frame.drawP95-readings.baseline[i].drawP95;
          const cap=(mobile?[1,2,2]:[1,2,4])[i];
          assert.ok(delta<=cap,`${form} ${frame.quality} Δdraw=${delta} > ${cap}`);
          return {quality:frame.quality,delta,cap};
        });
      }
    }
    if(mode==='street'){
      const target=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:1,serviceWorkers:'block'});
      await observe(target,errors);
      try{evidence.street=await world(target,candidate.url,'desktop-candidate');}
      catch(error){
        const loading=await target.locator('body').innerText({timeout:1000}).catch(()=>null);
        evidence.streetFailure={loading:loading?.slice(0,1000),errors};
        if(out)await target.screenshot({path:join(out,'street-failed.png')}).catch(()=>{});
        throw error;
      }
      for(const frame of evidence.street)rendererOk(frame.gpu);
    }
    assert.deepEqual(errors,[]);
    if(out)await writeFile(join(out,'evidence.json'),JSON.stringify(evidence,null,2));
    console.log(JSON.stringify(evidence));
  } catch(error) {
    if(out)await writeFile(join(out,'failure.json'),JSON.stringify({...evidence,error:error.stack},null,2)).catch(()=>{});
    if(evidence.streetFailure||errors.length)console.error(JSON.stringify(evidence.streetFailure??{errors}));
    throw error;
  } finally {
    try{await browser?.close();}finally{
      await Promise.all(entries.map(({server})=>new Promise(done=>server.close(done))));
    }
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
