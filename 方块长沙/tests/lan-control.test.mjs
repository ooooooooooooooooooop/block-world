import {test} from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {resolve} from 'node:path';
import {createLanControl} from '../scripts/lan-control.mjs';import {createPlaySession} from '../src/play-session.mjs';
test('LAN management is host-only and reuses an existing valid share',{timeout:10000},async()=>{
 let health=null;const calls=[],gameRoot=resolve('.'),manager=createLanControl({gameRoot,probe:async()=>health,run:async action=>{calls.push(action);health=action==='stop'?null:{application:'block-changsha-server',root:resolve('dist'),mode:'lan'};}});
 const server=http.createServer((req,res)=>manager.handle(req,res,{canManage:req.headers['x-test-guest']!=='yes'}));await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`;
 const get=async headers=>(await fetch(url,{headers})).json(),post=(action,token,extra={})=>fetch(url,{method:'POST',headers:{'X-Block-Changsha-Control':token,...extra},body:JSON.stringify({action})});
 try{const host=await get();assert.ok(host.token);assert.equal(host.enabled,false);const guest=await get({'X-Test-Guest':'yes'});assert.equal(guest.canManage,false);assert.equal(guest.token,undefined);
  assert.equal((await post('start','wrong')).status,403);assert.equal((await post('start',host.token,{'X-Test-Guest':'yes'})).status,403);assert.equal((await post('start',host.token,{Origin:'https://example.invalid'})).status,403);
  assert.equal((await post('start',host.token)).status,200);assert.equal((await get()).enabled,true);assert.equal((await post('start',host.token)).status,200);assert.deepEqual(calls,['start']);
  assert.equal((await post('stop',host.token)).status,200);assert.equal((await get()).enabled,false);health={application:'other-service'};assert.equal((await post('start',host.token)).status,500);assert.deepEqual(calls,['start','stop']);
 }finally{await new Promise(r=>server.close(r));server.closeAllConnections();}
});
test('sharing can open from the welcome screen without enabling movement or losing the welcome screen',()=>{const s=createPlaySession();assert.equal(s.open('map-panel'),false);assert.equal(s.open('lan-panel'),true);assert.equal(s.snapshot().movement,false);assert.equal(s.started,false);s.close();assert.equal(s.snapshot().mode,'welcome');s.start();s.open('lan-panel');assert.equal(s.snapshot().movement,false);s.close();assert.equal(s.snapshot().movement,true);});
