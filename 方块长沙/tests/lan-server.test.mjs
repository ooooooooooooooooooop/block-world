import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {request} from 'node:http';
import {once} from 'node:events';
import {tmpdir} from 'node:os';

function statusForHost(port,path,host,method='GET'){
 return new Promise((resolve,reject)=>{
  const req=request({hostname:'127.0.0.1',port,path,method,headers:{Host:host,'X-Block-Changsha':'launcher'}},res=>{
   res.resume();resolve(res.statusCode);
  });
  req.on('error',reject);req.end();
 });
}

test('control endpoints check the actual ephemeral port and local authorities', {timeout:15000},async()=>{
 const child=spawn(process.execPath,['scripts/serve.mjs'],{env:{...process.env,PORT:'0'},stdio:'pipe',windowsHide:true});
 const exited=once(child,'exit');
 try{
  const [line]=await once(child.stdout,'data');
  const port=Number(new URL(JSON.parse(line.toString()).local).port);
  for(const path of ['/__game_lan','/__game_health','/__game_shutdown']){
   for(const host of ['evil.example','localhost:'+(port+1),'127.0.0.1.evil.example:'+port,'192.168.1.2:'+port]){
    assert.equal(await statusForHost(port,path,host),403);
   }
  }
  for(const host of ['localhost','127.0.0.1','[::1]'])assert.equal(await statusForHost(port,'/__game_health',host+':'+port),200);
  assert.equal(await statusForHost(port,'/__game_lan','localhost:'+port),200);
  const launcher=JSON.parse(execFileSync(process.execPath,['scripts/start.mjs','--port',String(port),'--no-open'],{windowsHide:true,encoding:'utf8'}));
  assert.ok(launcher.ready&&launcher.reused);
 }finally{child.kill();await exited;}
});
import net from 'node:net';
import {resolve} from 'node:path';
import {lanAddresses} from '../scripts/lan-info.mjs';

test('LAN discovery excludes loopback, link-local and public proxy interfaces',()=>{
 const row=address=>({address,family:'IPv4',internal:address==='127.0.0.1'}),interfaces={proxy:[row('198.18.0.1')],loop:[row('127.0.0.1')],link:[row('169.254.1.2')],ethernet:[row('192.168.0.87')],wlan:[row('10.0.2.3')],'vEthernet WSL':[row('172.21.0.1')]};
 const rows=lanAddresses(4175,interfaces);assert.equal(rows.length,3);assert.equal(rows.at(-1).virtual,true);assert.ok(rows.some(r=>r.url==='http://192.168.0.87:4175/'));
});
test('LAN server serves the game, protects production inputs, and accepts only host shutdown',{timeout:15000},async()=>{
 let serveRoot='dist',tempRoot=null;
 if(!existsSync(resolve('dist','build-info.json'))){
  tempRoot=mkdtempSync(resolve(tmpdir(),'block-changsha-lan-dist-'));
  mkdirSync(resolve(tempRoot,'data'),{recursive:true});
  writeFileSync(resolve(tempRoot,'build-info.json'),'{"fixture":true}\n');
  writeFileSync(resolve(tempRoot,'index.html'),'<!doctype html><title>方块长沙</title>\n');
  writeFileSync(resolve(tempRoot,'data','world-manifest.json'),'{}\n');
  serveRoot=tempRoot;
 }
 const socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const child=spawn(process.execPath,['scripts/serve.mjs',serveRoot,'--lan'],{cwd:process.cwd(),env:{...process.env,PORT:String(port)},stdio:'pipe',windowsHide:true});let output='';child.stderr.on('data',s=>output+=s);child.stdout.on('data',s=>output+=s);const exited=new Promise(r=>child.on('exit',r));
 const base=`http://127.0.0.1:${port}`;
 try{
  let ready=false;for(let i=0;i<60;i++){try{const r=await fetch(base+'/__game_health');ready=r.ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,70));}assert.ok(ready,output);
  for(const path of ['/__game_lan','/__game_health','/__game_shutdown']){
   assert.equal(await statusForHost(port,path,'evil.example:'+port,path==='/__game_shutdown'?'POST':'GET'),403);
  }
  const status=await(await fetch(base+'/__game_health')).json();assert.equal(status.host,'0.0.0.0');assert.equal(status.mode,'lan');assert.equal(status.root,resolve(serveRoot));
  assert.match(await(await fetch(base+'/')).text(),/方块长沙/);assert.match(await(await fetch(base+'/__lan')).text(),/局域网/);
  for(const path of['/data/raw/input.json','/data/authoring/provenance.json','/scripts/build.mjs','/build/server.log','/研究资料/index.html','/.git/config'])assert.equal((await fetch(base+path)).status,403,path);
  assert.equal((await fetch(base+'/data/world-manifest.json')).status,200);
  assert.equal((await fetch(base+'/__game_shutdown',{method:'POST'})).status,403);
  const address=lanAddresses(port).find(r=>!r.virtual)?.address;
  if(address){const remote=`http://${address}:${port}`,health=await(await fetch(remote+'/__game_health')).json();assert.equal(health.root,undefined);assert.equal(health.pid,undefined);assert.equal((await fetch(remote+'/')).status,200);assert.equal((await fetch(remote+'/__game_shutdown',{method:'POST',headers:{'X-Block-Changsha':'launcher'}})).status,403);}
  assert.equal((await fetch(base+'/__game_shutdown',{method:'POST',headers:{'X-Block-Changsha':'launcher'}})).status,200);assert.equal(await exited,0);
 }finally{if(child.exitCode===null){child.kill();await exited;}if(tempRoot)rmSync(tempRoot,{recursive:true,force:true});}
});
