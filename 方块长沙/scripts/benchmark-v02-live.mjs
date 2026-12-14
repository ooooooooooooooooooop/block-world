// node scripts/benchmark-v02-live.mjs
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PRODUCTS} from '../src/economy-catalog.mjs';
import {resolveChromiumPath,resolvePlaywrightPath} from './run-browser-tests.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const servedRoot=resolve(root,process.env.BROWSER_QA_ROOT||'dist');
const viewport={width:1280,height:800};
const sampleCount=120;
const three='/vendor/three/three.module.js';
const wrapper='/__v02_renderer.mjs';
const output=await mkdtemp(join(root,'build','v02-perf-live-')).catch(async error=>{
  if(error.code!=='ENOENT')throw error;
  const {tmpdir}=await import('node:os');
  return mkdtemp(join(tmpdir(),'v02-perf-live-'));
});
const report={
  status:'running',startedAt:new Date().toISOString(),viewport,deviceScaleFactor:1,
  methodology:{
    frames:'120 foreground requestAnimationFrame intervals after streaming and 30 settling frames. Three.js render.calls and nearest-rank percentiles. First person, medium quality, normal game loop.',
    lights:'Count all PointLight objects and the visible subset in the scene rendered by the game.',
    screenshots:'Same pose; live capture first, then bubble-wand effect via a presentation fixture. Pause simulation only for the active screenshot so particles survive capture.',
  },
  hotspots:[],errors:[],
};
console.log('Report directory:',output);
const save=()=>writeFile(join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
const sites=[
  {id:'wuyi',name:'五一广场'},
  {id:'dufu',name:'杜甫江阁',observation:'dufu-pavilion:observation',poi:'cs-prd-8fd28c3acb'},
  {id:'orange-isle',name:'橘子洲青年雕塑',owner:'-5_3',path:'orange-isle:sculpture:arrival',end:-1,poi:'cs-prd-65a73941e5'},
  {id:'yuelu',name:'岳麓书院',owner:'-7_1',path:'academy-axis:axis-tour',end:0,poi:'cs-prd-4612f9c845'},
  {id:'yanghu',name:'洋湖白鹭塔',owner:'-8_7',path:'yanghu-egret-tower:source-front-approach',end:-1,compound:'yanghu-egret-tower'},
];

function percentiles(values) {
  const sorted=[...values].sort((a,b)=>a-b);
  const at=p=>Number(sorted[Math.ceil(p*sorted.length)-1].toFixed(2));
  return {p50:at(.5),p95:at(.95)};
}

// Use the same surveyed public observation/connection poses as the stage 7 live baseline.
async function move(page,site){
  const pose=await page.evaluate(async site=>{
    const {world,manifest,pois}=window.__game;
    if(site.id==='wuyi'){
      const {x,y,z,yaw,pitch}=world.getState();
      return {x,y,z,yaw,pitch};
    }
    let point,target;
    if(site.observation){
      const {CITY_ITINERARIES}=await import('/src/itineraries.mjs');
      point=CITY_ITINERARIES.flatMap(route=>route.stops)
        .find(stop=>stop.observationId===site.observation).destination.world;
      target=pois.find(p=>p.id===site.poi).world;
    }else{
      const [x,z]=site.owner.split('_').map(index=>(Number(index)+.5)*manifest.chunkSize);
      await world.restore({x,z});
      const connection=world.getWalkConnectionEvidence().records.find(r=>r.id===site.path&&r.owner===site.owner);
      if(!connection)throw Error('Missing loaded connection: '+site.path);
      point=connection.points.at(site.end);
      if(site.compound){
        const {SCENIC_COMPOUNDS}=await import('/src/scenic-compounds-data.mjs');
        const [cx,cz]=SCENIC_COMPOUNDS.sites.find(s=>s.id===site.compound).frame.centre;
        target={x:cx,z:cz};
      }else{
        target=pois.find(p=>p.id===site.poi).world;
      }
    }
    const {x,y,z}=point;
    const pitch=site.observation ? .12 : site.compound ? .22 : -.02;
    const pose={x,y,z,yaw:Math.atan2(target.x-x,-(target.z-z)),pitch};
    if(!await world.restore(pose))throw Error('Cannot restore pose: '+site.name);
    return pose;
  },site);
  await page.waitForFunction(()=>!window.__game.world.getState().loading);
  await page.evaluate(()=>new Promise(resolve=>{
    let frames=30;
    function tick(){
      if(--frames===0)resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }));
  return pose;
}

async function sample(page) {
  return page.evaluate(count=>new Promise(resolve=>{
    const renderer=window.__v02Renderer;
    const frames=[];
    let previous;
    function tick(timestamp){
      const {calls,frame}=renderer.info.render;
      if(previous!==undefined)frames.push({ms:timestamp-previous,calls,frame});
      previous=timestamp;
      if(frames.length===count)resolve(frames);
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }),sampleCount);
}

async function diagnostics(page) {
  return page.evaluate(()=>{
    const gl=window.__v02Renderer.getContext(),scene=window.__v02Scene;
    let pointLights=0,visiblePointLights=0;
    scene.traverse(node=>{if(node.isPointLight)pointLights++;});
    scene.traverseVisible(node=>{if(node.isPointLight)visiblePointLights++;});
    return {pointLights,visiblePointLights,webglError:gl.getError(),lost:gl.isContextLost()};
  });
}

let server,serverExit,browser,stage='setup';
try{
  report.revision=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
  report.buildInfo=JSON.parse(await readFile(join(servedRoot,'build-info.json'),'utf8'));
  const entry=await readFile(join(servedRoot,'index.html'),'utf8');
  assert.ok(entry.includes(JSON.stringify(three)),'Game import map does not reference the expected Three.js module');
  server=spawn(process.execPath,['scripts/serve.mjs',servedRoot],{
    cwd:root,env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit'],windowsHide:true,
  });
  serverExit=once(server,'exit');
  const [line]=await Promise.race([once(server.stdout,'data'),serverExit.then(()=>{throw Error('Game server exited');})]);
  const {local}=JSON.parse(line.toString());
  const {chromium}=createRequire(import.meta.url)(resolvePlaywrightPath()||'playwright');
  const args=['--use-gl=angle','--use-angle=d3d11','--disable-software-rasterizer'];
  browser=await chromium.launch({executablePath:resolveChromiumPath()||undefined,headless:process.env.BROWSER_QA_HEADFUL!=='1',args});
  const page=await browser.newPage({viewport,deviceScaleFactor:1,serviceWorkers:'block'});
  page.setDefaultTimeout(120_000);
  const record=(kind,message)=>report.errors.push({stage,kind,message});
  page.on('pageerror',error=>record('pageerror',error.message));
  page.on('crash',()=>record('crash','Chromium page crashed'));
  page.on('console',entry=>{
    if(entry.type()==='error'||/GL_INVALID|CONTEXT_LOST|WebGL.*(?:error|context lost)/i.test(entry.text()))record(entry.type(),entry.text());
  });
  page.on('response',response=>{
    if(response.status()>=400)record('HTTP',response.status()+' '+new URL(response.url()).pathname);
  });
  const url=new URL('?debug=1',local).href;
  await page.route(url,route=>route.fulfill({contentType:'text/html; charset=utf-8',
    body:entry.replace(JSON.stringify(three),JSON.stringify(wrapper))}));
  await page.route(new URL(wrapper,local).href,route=>route.fulfill({contentType:'text/javascript',body:
    "export * from '"+three+"';\n"+
    "import {WebGLRenderer as RealRenderer,Scene} from '"+three+"';\n"+
    "const original=Scene.prototype.onBeforeRender;\n"+
    "Scene.prototype.onBeforeRender=function(renderer,...args){\n"+
    "  if(renderer===window.__v02Renderer)window.__v02Scene=this;\n"+
    "  return original.call(this,renderer,...args);\n"+
    "};\n"+
    "export class WebGLRenderer extends RealRenderer {\n"+
    "  constructor(options){super(options);if(options?.canvas?.id==='world')window.__v02Renderer=this;}\n"+
    "}\n",
  }));
  await page.addInitScript(()=>localStorage.setItem('block-changsha-quality','medium'));
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__game&&window.__v02Renderer?.info.render.frame>0);
  report.environment={browser:browser.version(),args,...await page.evaluate(()=>{
    const gl=window.__v02Renderer.getContext();
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    return {webgl2:gl instanceof WebGL2RenderingContext,
      renderer:ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
      vendor:ext&&gl.getParameter(ext.UNMASKED_VENDOR_WEBGL),version:gl.getParameter(gl.VERSION)};
  })};
  assert.equal(report.environment.webgl2,true);
  assert.match(report.environment.renderer??'',/NVIDIA.*RTX 5080\b/i);
  await page.locator('#start-button').click();
  await page.evaluate(()=>{
    window.__game.setTestTime(13);
    window.__game.world.setCameraMode('first');
  });
  for(const site of sites){
    stage=site.id;
    const pose=await move(page,site);
    const frames=await sample(page);
    assert.ok(frames.at(-1).frame-frames[0].frame>=115,'Too few rendered game frames');
    assert.ok(frames.every(frame=>frame.calls>0),'Missing renderer draw calls');
    const normal=await diagnostics(page);
    const normalImage=site.id+'-normal.png',activeImage=site.id+'-bubble-wand.png';
    await page.screenshot({path:join(output,normalImage)});
    const sku='bubble-wand';
    const toy=await page.evaluate(effect=>{
      const {world,setManualSimulation}=window.__game;
      setManualSimulation(true);
      if(!world.applyStreetEconomyEffects([effect]))throw Error('Bubble wand did not activate');
      world.update(.1,{},false);
      world.render();
      return world.getStreetToyState();
    },{sku,...PRODUCTS[sku].effect});
    assert.ok(toy.particles.active>0&&toy.particles.draws>0,'No active toy particles');
    const active=await diagnostics(page);
    await page.screenshot({path:join(output,activeImage)});
    assert.equal(active.pointLights,normal.pointLights,'Toy added a PointLight');
    for(const state of [normal,active]){
      assert.equal(state.webglError,0);
      assert.equal(state.lost,false);
    }
    report.hotspots.push({site,pose,drawCalls:percentiles(frames.map(f=>f.calls)),
      frameMs:percentiles(frames.map(f=>f.ms)),normal:{...normal,image:normalImage},
      toyActive:{...active,image:activeImage,sku,particles:toy.particles},frames});
    await page.evaluate(()=>{
      const {world,setManualSimulation}=window.__game;
      for(let i=0;i<80;i++)world.update(.05,{},false);
      world.exitStreetPlay();
      setManualSimulation(false);
    });
    await save();
    console.log(site.name,report.hotspots.at(-1).drawCalls,report.hotspots.at(-1).frameMs);
  }
  assert.deepEqual(report.errors,[]);
  report.status='completed';
}catch(error){
  report.status='incomplete';
  report.failure={stage,message:error.stack};
  console.error(report.failure);
  process.exitCode=1;
}finally{
  try{
    await browser?.close();
  }finally{
    server?.kill();
    await serverExit;
    report.finishedAt=new Date().toISOString();
    await save();
  }
}
