import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import net from 'node:net';
import {resolve} from 'node:path';
import {lanAddresses} from '../scripts/lan-info.mjs';

test('LAN discovery excludes loopback, link-local and public proxy interfaces',()=>{
 const row=address=>({address,family:'IPv4',internal:address==='127.0.0.1'}),interfaces={proxy:[row('198.18.0.1')],loop:[row('127.0.0.1')],link:[row('169.254.1.2')],ethernet:[row('192.168.0.87')],wlan:[row('10.0.2.3')],'vEthernet WSL':[row('172.21.0.1')]};
 const rows=lanAddresses(4175,interfaces);assert.equal(rows.length,3);assert.equal(rows.at(-1).virtual,true);assert.ok(rows.some(r=>r.url==='http://192.168.0.87:4175/'));
});
test('LAN server serves the game, protects production inputs, and accepts only host shutdown',{timeout:15000},async()=>{
 const socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const child=spawn(process.execPath,['scripts/serve.mjs','dist','--lan'],{cwd:process.cwd(),env:{...process.env,PORT:String(port)},stdio:'pipe',windowsHide:true});let output='';child.stderr.on('data',s=>output+=s);child.stdout.on('data',s=>output+=s);const exited=new Promise(r=>child.on('exit',r));
 const base=`http://127.0.0.1:${port}`;
 try{
  let ready=false;for(let i=0;i<60;i++){try{const r=await fetch(base+'/__game_health');ready=r.ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,70));}assert.ok(ready,output);
  const status=await(await fetch(base+'/__game_health')).json();assert.equal(status.host,'0.0.0.0');assert.equal(status.mode,'lan');assert.equal(status.root,resolve('dist'));
  assert.match(await(await fetch(base+'/')).text(),/方块长沙/);assert.match(await(await fetch(base+'/__lan')).text(),/局域网/);
  for(const path of['/data/raw/input.json','/data/authoring/provenance.json','/scripts/build.mjs','/build/server.log','/研究资料/index.html','/.git/config'])assert.equal((await fetch(base+path)).status,403,path);
  assert.equal((await fetch(base+'/data/world-manifest.json')).status,200);
  assert.equal((await fetch(base+'/__game_shutdown',{method:'POST'})).status,403);
  const address=lanAddresses(port).find(r=>!r.virtual)?.address;
  if(address){const remote=`http://${address}:${port}`,health=await(await fetch(remote+'/__game_health')).json();assert.equal(health.root,undefined);assert.equal(health.pid,undefined);assert.equal((await fetch(remote+'/')).status,200);assert.equal((await fetch(remote+'/__game_shutdown',{method:'POST',headers:{'X-Block-Changsha':'launcher'}})).status,403);}
  assert.equal((await fetch(base+'/__game_shutdown',{method:'POST',headers:{'X-Block-Changsha':'launcher'}})).status,200);assert.equal(await exited,0);
 }finally{if(child.exitCode===null){child.kill();await exited;}}
});
