import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {setImmediate as nextTask} from 'node:timers/promises';
import {buildGraphAsync,findRoute} from '../src/routes.mjs';
import {planCurrentRoute} from '../src/route-resume.mjs';
import {validateCharacterNickname} from '../src/core/character-profile-contract.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const app=read('src/app.mjs');
function section(start,end,source=app){
  const a=source.indexOf(start),b=source.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return source.slice(a,b);
}

function mapFixture(){
  const events=[],frames=[],loads=[];
  const controller={
    setMapStatus:state=>events.push(state),
    ensureMap(){
      events.push('map');
      const load=Promise.withResolvers();
      loads.push(load);
      return load.promise;
    },
    drawMap:()=>events.push('draw'),syncUndergroundMapFocus(){},
  };
  const ctx={
    session:{started:true},panelRevision:0,selectedPoi:null,selectedMetro:null,
    mapController:controller,mapData:null,world:{},undergroundMapFocus:{shouldAutoFocus:()=>false},
    showPanel(){ctx.panelRevision++;events.push('panel');},visible:()=>true,
    yieldNextRenderSlice(){const frame=Promise.withResolvers();frames.push(frame);return frame.promise;},
    renderPoiList:()=>events.push('list'),clearMapClusterPicker(){},syncMapRouteBanner(){},
    isUndergroundMapActive:()=>false,toast:msg=>events.push(msg),
    graph:null,graphPromise:null,buildGraphAsync,performance,setTimeout,planCurrentRoute,
    async loadJson(path){events.push(path);return JSON.parse(read(path));},
  };
  const route=section('const result=await planCurrentRoute({prepare:ensureGraph','if(!isCurrent()||!result)');
  ctx.world.planPlaceRoute=graph=>{
    const {from,to}=graph.edges[0];
    return findRoute(graph,from,to);
  };
  const api=runInNewContext([
    section('async function ensureGraph()', 'let mapController='),
    section('function getMapController()', 'let mapNearestOnly=')
      .replace("import('./app-map.mjs')",'importMapModule()'),
    '({openMap,async navigate(){const useStreetAnchor=false,p={},reachabilityOptions={},isCurrent=()=>true;',
    route,'return result;}})',
  ].join('\n'),ctx);
  return {...api,events,frames,loads,ctx};
}

test('开图先请求底图，让帧后列表可用，实际导航才读取并复用路网',async()=>{
  const f=mapFixture(),opened=f.openMap();
  await nextTask();
  assert.deepEqual(f.events,['panel','loading','map']);
  f.frames[0].resolve();
  await nextTask();
  assert.equal(f.events.at(-1),'list');
  f.loads[0].resolve();
  await opened;
  assert.deepEqual(f.events,['panel','loading','map','list','draw']);
  const [first,second]=await Promise.all([f.navigate(),f.navigate()]);
  assert.ok(first.distance>0);
  assert.equal(first.distance,second.distance);
  assert.deepEqual(f.events.slice(5),['./data/graph.json']);
});

test('关图重开取消旧列表与迟到的失败提示，当前失败仍可重试',async()=>{
  const f=mapFixture(),old=f.openMap();
  f.ctx.panelRevision++;
  const pending=f.openMap();
  f.frames[0].resolve();
  f.frames[1].resolve();
  await old;
  assert.equal(f.events.filter(x=>x==='list').length,1);
  f.loads[0].reject(new Error('closed'));
  const current=f.openMap();
  f.loads[1].reject(new Error('stale'));
  await pending;
  f.loads[2].reject(new Error('offline'));
  await nextTask();
  f.frames[2].resolve();
  await current;
  assert.deepEqual(f.events.slice(-3),['list','error','offline']);
  assert.ok(!f.events.includes('closed')&&!f.events.includes('stale'));
  const retry=f.openMap();
  f.frames[3].resolve();
  await nextTask();
  f.loads[3].resolve();
  await retry;
  assert.equal(f.events.filter(x=>x==='draw').length,1);
});

test('控制器首次导入失败后点击重试，晚到的控制器补齐地点列表',async()=>{
  const f=mapFixture(),controller=f.ctx.mapController,chunk=Promise.withResolvers();
  const overlay={dataset:{},replaceChildren(...children){this.children=children;}};
  const host={querySelector:()=>overlay};
  let attempts=0;
  Object.assign(f.ctx,{
    mapController:null,mapControllerPromise:null,mapUiContext:()=>({}),
    $:()=>({parentElement:host}),t:s=>s,document:{createElement:()=>({setAttribute(){}})},
    importMapModule:()=>++attempts===1?Promise.reject(new Error('chunk')):chunk.promise,
  });
  const opened=f.openMap();
  assert.equal(overlay.dataset.state,'loading');
  await nextTask();
  f.frames[0].resolve();
  await opened;
  assert.equal(overlay.dataset.state,'error');
  assert.equal(f.ctx.mapControllerPromise,null);
  const retry=overlay.children.at(-1);
  assert.equal(retry.className,'map-status-retry');
  retry.onclick();
  f.frames[1].resolve();
  await nextTask();
  assert.equal(attempts,2);
  assert.equal(f.events.at(-1),'list');
  chunk.resolve({createMapController:()=>controller});
  await nextTask();
  f.loads[0].resolve();
  await nextTask();
  assert.deepEqual(f.events.slice(-3),['map','list','draw']);
});

const yieldSource=section('function yieldNextRenderSlice()', 'function scheduleDeferredEnterWork');
test('rAF 停摆时超时恢复并撤销帧，正常帧撤销兜底且在下一任务恢复',{timeout:2000},async()=>{
  const cancelled=[],cleared=[];
  let callback;
  const yieldSlice=runInNewContext(yieldSource+';yieldNextRenderSlice',{
    setTimeout,clearTimeout(id){cleared.push(id);clearTimeout(id);},
    requestAnimationFrame(fn){callback=fn;return 42;},
    cancelAnimationFrame(id){cancelled.push(id);},
  });
  await yieldSlice();
  assert.deepEqual(cancelled,[42]);
  let finished=false;
  const normal=yieldSlice().then(()=>{finished=true;});
  callback();
  await Promise.resolve();
  assert.equal(finished,false);
  await normal;
  assert.equal(cleared.length,1);
  assert.deepEqual(cancelled,[42]);
});

for(const failure of [false,true])test('城市与档案并行且保留导入优先级 / '+(failure?'早期拒绝':'成功'),async()=>{
  const ledger=Promise.withResolvers(),events=[];
  let saved={characterIdentity:'local'};
  const ctx={
    buildInfo:null,profileMetadata:null,playerAppearance:null,
    async loadJson(path){events.push(path);if(failure)throw new Error('city offline');return {};},
    createCityContext:()=>({networkHash:'hash'}),
    portableLedger(){events.push('ledger');return ledger.promise;},
    readProgress:()=>saved,PROGRESS_KEY:'progress',importedProgress:record=>record,
    localStorage:{setItem(_,value){saved=JSON.parse(value);}},
    syncWelcomeSave:()=>events.push('welcome'),normalizeCharacterIdentityV2:value=>value,
  };
  const boot=runInNewContext([
    section('async function readEntryCity(', 'async function boot()'),
    '(async()=>{',section('const currentCityId=','const launchUrl='),
    section('try{\n   profileMetadata=await portableLedger','const spawnPresets=resolveSpawnPresets(city);',app.replaceAll('\r\n','\n')),
    'return city;})()',
  ].join('\n'),ctx);
  await nextTask();
  assert.deepEqual(events,['./cities/changsha/manifest.json','./shared-assets/catalog.json','ledger']);
  ledger.resolve({importId:'new',characterIdentity:'portable'});
  if(failure)await assert.rejects(boot,/city offline/);
  else assert.equal((await boot).networkHash,'hash');
  assert.equal(ctx.playerAppearance,'portable');
  assert.equal(events.at(-1),'welcome');
});

test('名片空白提交显示关联错误并聚焦，合法名字清除错误',()=>{
  const source=read('src/app-character-creator.mjs');
  const attrs={},feedback={setAttribute(k,v){attrs[k]=v;}};
  let focused=false;
  const nickname={...feedback,focus(){focused=true;},removeAttribute(k){delete attrs[k];}};
  const ui=runInNewContext([
    section('function syncNickname(', 'function addHistory(',source),
    section('function complete()', 'const identity = session.identity;',source),
    '} ({complete,syncNickname})',
  ].join('\n'),{nickname,feedback,count:{},nicknameTouched:false,t:s=>s,validateCharacterNickname,
    session:{},nameView:{},pixel:{cancel(){}},finishEdit(){}});
  for(const value of ['', '   ', '\u3000']){
    nickname.value=value;
    focused=false;
    ui.complete();
    assert.equal(focused,true);
    assert.equal(attrs['aria-invalid'],'true');
    assert.equal(attrs['aria-errormessage'],'character-nickname-status');
    assert.equal(attrs['data-visible'],'true');
    assert.equal(feedback.textContent,'请先给自己起个名字');
  }
  nickname.value='湘江';
  assert.equal(ui.syncNickname(true),true);
  assert.equal(attrs['aria-invalid'],'false');
  assert.equal(feedback.textContent,'');
});
