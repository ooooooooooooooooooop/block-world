import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {planCurrentRoute} from '../src/route-resume.mjs';
import {EN} from '../src/i18n-en.mjs';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('src/app.mjs');
function part(start,end){
 const a=app.indexOf(start),b=app.indexOf(end,a);
 assert.ok(a>=0&&b>a,start);
 return app.slice(a,b);
}
test('指针锁、确认、关图和室内退出分别消费一次，进城空层才打开设置',()=>{
 const events=[],session={started:true,panel:'map-panel'},document={pointerLockElement:true,exitPointerLock(){events.push('unlock');this.pointerLockElement=null;}};
 let confirm=true,inside=true;
 const back=runInNewContext(part('function handleAction(action,value){','if(!session.started)return;')+'} ;handleAction',{
  document,session,emoteWheel:null,expansionPanels:null,visible:id=>confirm&&id==='confirm-dialog',
  settleConfirmDialog(){confirm=false;events.push('confirm');},$:id=>id==='world'?{id}:null,
  dismissPanel(){events.push('map');session.panel=null;},currentCompletion:null,
  streetAction(){if(inside){events.push('exit');inside=false;return true;}return false;},
  release:()=>events.push('stop'),showPanel:(id,trigger)=>events.push([id,trigger.id]),canResumeExploration:()=>session.started,
 });
 for(let i=0;i<4;i++)back('back');
 session.started=false;back('back');
 assert.deepEqual(events,['unlock','confirm','map','exit']);
 session.started=true;back('back');
 assert.deepEqual(events.slice(4),[['settings-panel','world']]);
});
test('长按 Esc 在覆盖层之前拦截，首按和其他按键保留',()=>{
 const guard=runInNewContext(part('function blockRepeatedEscape','const dockKinds=')+';blockRepeatedEscape');
 let stops=0;
 for(const [key,repeat] of [['Escape',false],['Escape',true],['KeyH',true]])
  guard({key,repeat,preventDefault(){},stopImmediatePropagation(){stops++;}});
 assert.equal(stops,1);
 assert.ok(app.indexOf("addEventListener('keydown',blockRepeatedEscape,true)")<app.indexOf('overlays=createOverlayManager'));
 assert.match(app,/help:'help'/);
 const copy=read('index.html').match(/<dt>Esc<\/dt><dd>([^<]+)/)[1];
 assert.match(copy,/按 H.*取消路线/);assert.match(EN[copy],/Press H.*Cancel route/);
 const keys=[...read('src/i18n-en.mjs').matchAll(/^\s*"((?:[^"\\]|\\.)*)":/gm)].map(m=>m[1]);
 assert.equal(new Set(keys).size,keys.length);
});
test('真实加载器复用预热，失败后重试，切换与取消使迟到规划失效',async()=>{
 const loads=[],ctx={planCurrentRoute,graph:null,graphPromise:null,performance,setTimeout,
  loadJson(){const d=Promise.withResolvers();loads.push(d);return d.promise;},
  buildGraphAsync:async data=>data,localizedText:x=>x.zh};
 const api=runInNewContext(part('async function ensureGraph()', 'let mapController=')+
  part('function planningLabel()', 'function renderMapWorkOrders()')+
  '({ensureGraph,planningLabel})',ctx);
 const warm=api.ensureGraph(),reuse=api.ensureGraph();
 assert.equal(loads.length,1);assert.match(api.planningLabel(),/加载路网/);
 loads[0].reject(new Error('offline'));
 await Promise.all([assert.rejects(warm,/offline/),assert.rejects(reuse,/offline/)]);
 let seq=0;
 const request=plan=>{const id=++seq;return planCurrentRoute({prepare:api.ensureGraph,plan,isCurrent:()=>seq===id});};
 const stale=request(()=>assert.fail('stale plan')),late=Promise.withResolvers();
 const pending=request(()=>late.promise);
 assert.equal(loads.length,2);loads[1].resolve({});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(api.planningLabel(),/正在寻路/);
 assert.equal(await stale,null);
 const current=request(()=>42);late.resolve(13);
 assert.equal(await pending,null);assert.equal(await current,42);
 const cancelled=request(()=>assert.fail('cancelled'));seq++;assert.equal(await cancelled,null);
 assert.equal(loads.length,2);
});

test('定位到取货点不会排队自动接单，已接单结算仍保留',()=>{
 const advance=part('function stepDeliveryAutoAdvance()', 'function suppressNonDeliveryRouteForDeliveryFocus');
 assert.doesNotMatch(advance,/deliveryAction\('begin'/);
 assert.match(advance,/deliveryAction\('complete'/);
 const locate=part("if(action==='locate'){","if(action==='clear-locate')");
 assert.doesNotMatch(locate,/deliveryAutoAdvance=\{|deliveryAction\('begin'/);
 assert.match(locate,/clearDeliveryAutoAdvance\(\)/);
});
