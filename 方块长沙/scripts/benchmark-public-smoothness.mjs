import {createRequire} from 'node:module';
import {parseArgs} from 'node:util';
import {resolveChromiumPath,resolvePlaywrightPath} from './run-browser-tests.mjs';

const {values:{url,base,candidate,scenario,device,samples}}=parseArgs({options:{
  url:{type:'string'},base:{type:'string'},candidate:{type:'string'},
  scenario:{type:'string',default:'startup'},device:{type:'string',default:'desktop-1280x800'},
  samples:{type:'string',default:'1'},
}});
const devices={'desktop-1280x800':{viewport:{width:1280,height:800}},
  'mobile-390x844':{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2}};
if(!(url ? !base&&!candidate : base&&candidate) || !Object.hasOwn(devices,device) ||
   !['startup','roam'].includes(scenario) || !Number.isSafeInteger(+samples) || +samples<1){
  throw new Error('Use --url URL or --base URL --candidate URL with a supported scenario, device and positive sample count.');
}

function collect(){
  const nav=performance.getEntriesByType('navigation')[0];
  const stages=Object.fromEntries(performance.getEntriesByType('mark').filter(m=>m.name.startsWith('city-')).map(m=>[m.name,m.startTime]));
  const resources=Object.fromEntries(['src','bundles','fonts','data','chunks','other'].map(k=>[k,{count:0,bytes:0}]));
  let woff2Count=0;
  for(const entry of performance.getEntriesByType('resource')){
    const path=new URL(entry.name).pathname;
    const kind=path.includes('/assets/bundles/')?'bundles':
      ['chunks','fonts','src','data'].find(k=>path.includes('/'+k+'/'))??'other';
    resources[kind].count++;resources[kind].bytes+=entry.transferSize;
    if(/\.woff2$/i.test(path))woff2Count++;
  }
  const tasks=window.benchmarkTasks;
  tasks.durations.push(...tasks.observer.takeRecords().map(e=>e.duration));
  const durations=tasks.durations.filter(d=>d>50);
  return {tDclMs:nav.domContentLoadedEventEnd,tReadyMs:stages['city-start-button-ready']??window.benchmarkReady,
    stages,resources,woff2Count,longTaskCount:durations.length,totalBlockingMs:durations.reduce((n,d)=>n+d-50,0)};
}

async function measure(browser,target){
  const context=await browser.newContext(devices[device]);
  const page=await context.newPage(),consoleErrors=[],pageErrors=[],badResponses=[];
  page.setDefaultTimeout(240000);
  page.on('console',msg=>{if(msg.type()==='error')consoleErrors.push(msg.text());});
  page.on('pageerror',err=>pageErrors.push(err.message));
  page.on('response',res=>{if(res.status()>=400)badResponses.push({status:res.status(),url:res.url()});});
  try{
    await page.addInitScript(()=>{
      performance.setResourceTimingBufferSize(10000);
      // Older deployments have no application marks. Observe the same clickable DOM state.
      const readyObserver=new MutationObserver(()=>{
        const button=document.querySelector('#start-button');
        if(!button?.onclick || button.disabled || !button.getClientRects().length)return;
        window.benchmarkReady=performance.now();readyObserver.disconnect();
      });
      readyObserver.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','disabled','aria-busy']});
      const durations=[],observer=new PerformanceObserver(list=>durations.push(...list.getEntries().map(e=>e.duration)));
      observer.observe({type:'longtask',buffered:true});
      window.benchmarkTasks={durations,observer};
    });
    const address=new URL(target);address.searchParams.set('debug','1');
    await page.goto(address.href,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>{
      const button=document.querySelector('#start-button');
      if(!button?.onclick || !button.getClientRects().length || button.disabled)return false;
      window.benchmarkReady??=performance.now();return true;
    });
    const beforeClick=await page.evaluate(collect);
    await page.locator('#start-button').click();
    if (await page.locator('#character-editor:not([hidden])').count()) {
      await page.locator('#character-confirm').click();
    }
    await page.waitForFunction(()=>document.querySelector('#welcome').hidden && window.__game?.world);
    await page.waitForFunction(()=>window.__game.world.hasBuiltNeighborhood());
    let roamDistanceMeters;
    if(scenario==='roam'){
      const distance=()=>page.evaluate(()=>window.__game.world.getState().distanceWalked);
      const before=await distance();
      await page.keyboard.down('KeyW');
      try{await page.waitForTimeout(5000);}finally{await page.keyboard.up('KeyW');}
      roamDistanceMeters=(await distance())-before;
      if(!(roamDistanceMeters>0))throw new Error('Roam input produced no walking distance');
    }
    const metrics=await page.evaluate(collect);
    const click=metrics.stages['city-entry-click'],input=metrics.stages['city-input-ready'];
    return {...metrics,roamDistanceMeters,clickToInputMs:input!=null&&click!=null?input-click:null,beforeClick,consoleErrors,pageErrors,badResponses};
  }catch(error){
    return {error:error.message,...await page.evaluate(collect).catch(()=>({})),consoleErrors,pageErrors,badResponses};
  }finally{await context.close();}
}

const require=createRequire(import.meta.url),pw=require(resolvePlaywrightPath()||'playwright');
const browser=await (pw.default||pw).chromium.launch({executablePath:resolveChromiumPath()||undefined});
const results=[];
try{
  for(let sample=1;sample<=+samples;sample++){
    for(const [label,target] of Object.entries(url?{url}:{base,candidate})){
      const result=await measure(browser,target);
      results.push({sample,label,url:target,...result});
      if(result.error||result.pageErrors.length||result.consoleErrors.length||result.badResponses.length)process.exitCode=1;
    }
  }
}finally{await browser.close();}
console.log(JSON.stringify({scenario,device,results},null,2));
