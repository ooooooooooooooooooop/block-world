import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,rename,rm,stat,unlink,utimes,writeFile} from 'node:fs/promises';
import {get} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Writable} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {gunzipSync,inflateSync} from 'node:zlib';
import {createCompressionCache} from '../scripts/static-compression.mjs';

async function fixture(t,raw){
 const root=await mkdtemp(join(tmpdir(),'changsha-graph-'));
 const file=join(root,'data','graph.json');
 await mkdir(join(root,'data'));
 await writeFile(file,raw);
 t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
 return {root,file};
}

function request(url,headers={},method='GET'){
 return new Promise((resolve,reject)=>{
  const req=get(url,{headers,method,agent:false,timeout:15000},resolve);
  req.on('error',reject);
  req.on('timeout',()=>req.destroy(Error('HTTP timeout')));
 });
}
async function body(response){
 const chunks=[];
 for await(const chunk of response)chunks.push(chunk);
 return Buffer.concat(chunks);
}

test('graph removed after stat returns a readable 500 and releases the fill',async t=>{
 const raw=Buffer.alloc(4096,65),{root,file}=await fixture(t,raw);
 // Only in the child, force the race between the real stat and the real open.
 const hook=`
  import fs from 'node:fs';
  import {syncBuiltinESMExports} from 'node:module';
  const stat=fs.statSync;
  fs.statSync=(path,options)=>{
   const result=stat(path,options);
   if(path===${JSON.stringify(file)}&&result)fs.unlinkSync(path);
   return result;
  };
  syncBuiltinESMExports();
 `;
 const server=spawn(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(hook),'scripts/serve.mjs',root],{
  env:{...process.env,PORT:'0'},windowsHide:true,stdio:['ignore','pipe','inherit']
 });
 try{
  const base=JSON.parse((await once(server.stdout,'data'))[0]).local;
  for(const encoding of ['gzip','deflate']){
   await writeFile(file,raw);
   const response=await request(base+'/data/graph.json',{'accept-encoding':encoding});
   assert.equal(response.statusCode,500);
   assert.equal(response.headers['content-encoding'],undefined);
   assert.match(response.headers['content-type'],/^text\/plain/);
   const data=await body(response);
   assert.equal(data.toString(),'Resource unavailable');
   if(response.headers['content-length']!==undefined)assert.equal(Number(response.headers['content-length']),data.length);
   const info=JSON.parse(await body(await request(base+'/__game_health'))).compressionCache;
   assert.deepEqual([info.pending,info.bytes,info.entries],[0,0,0]);
  }
 }finally{
  if(server.exitCode===null&&server.signalCode===null){const exit=once(server,'exit');server.kill();await exit;}
 }
});

test('paused graph fill does not block other HTTP clients, single-flight deduplicates, and sole abort releases its budget', {timeout:45000},async t=>{
 const raw=randomBytes(13*1024*1024);
 const {root}=await fixture(t,raw);
 const server=spawn(process.execPath,['scripts/serve.mjs',root],{
  env:{...process.env,PORT:'0'},windowsHide:true,stdio:['ignore','pipe','inherit']
 });
 try{
  const base=JSON.parse((await once(server.stdout,'data'))[0]).local;
  const url=base+'/data/graph.json',gzip={'accept-encoding':'gzip'};
  const info=async()=>JSON.parse(await body(await request(base+'/__game_health'))).compressionCache;

  // 1) Sole paused client aborting before completion releases pending and budget without polluting cache.
  const soleAborted=await request(url,gzip);
  soleAborted.pause();
  soleAborted.destroy();
  let clean=await info();
  for(let i=0;i<100&&(clean.pending||clean.bytes);i++){await delay(20);clean=await info();}
  t.diagnostic(JSON.stringify({clean}));
  assert.equal(clean.pending,0);
  assert.equal(clean.bytes,0);
  assert.equal(clean.entries,0);
  const jobsBeforeDedup=clean.compressionJobs;

  // 2) Concurrent paused + abandoned + normal clients share ONE single-flight fill; paused client never blocks normal.
  const slow=await request(url,gzip);
  slow.pause();
  assert.equal(slow.headers['content-length'],undefined);
  const abandoned=await request(url,gzip);
  abandoned.destroy();
  const start=performance.now();
  const normal=await request(url,gzip);
  const compressed=await body(normal);
  assert.deepEqual(gunzipSync(compressed),raw);
  const during=await info();
  t.diagnostic(JSON.stringify({normalMs:performance.now()-start,during}));
  assert.equal(slow.complete,false);
  assert.equal(during.pending,0);
  assert.equal(during.entries,1);
  assert.equal(during.compressionJobs-jobsBeforeDedup,1);
  assert.equal(during.bytes,compressed.length);
  slow.destroy();
  await delay(20);

  // 3) Subsequent request is a cache hit with Content-Length and 0 extra compression jobs.
  const hitsBeforeHot=(await info()).hits;
  const hot=await request(url,gzip);
  assert.equal(Number(hot.headers['content-length']),compressed.length);
  assert.deepEqual(await body(hot),compressed);
  assert.equal((await info()).hits,hitsBeforeHot+1);
  const head=await request(url,gzip,'HEAD');
  assert.equal(head.headers['content-encoding'],'gzip');
  assert.equal((await body(head)).length,0);
  const conditional=await request(url,{...gzip,'if-none-match':normal.headers.etag});
  assert.equal(conditional.statusCode,304);
  assert.equal((await body(conditional)).length,0);
  const identity=await request(url);
  assert.equal(identity.headers['content-encoding'],undefined);
  assert.deepEqual(await body(identity),raw);
  assert.equal((await info()).compressionJobs-jobsBeforeDedup,1);
 }finally{
  if(server.exitCode===null&&server.signalCode===null){const exit=once(server,'exit');server.kill();await exit;}
 }
});

async function stream(cache,file,st,encoding='gzip',finish){
 const chunks=[];
 const sink=new Writable({
  write(chunk,_,done){chunks.push(chunk);done();},
  final(done){Promise.resolve().then(finish).then(()=>done(),done);}
 });
 sink.setHeader=(name,value)=>{assert.equal(name,'Content-Length');sink.length=value;};
 await cache.serveGraph(file,st,encoding,sink);
 const data=Buffer.concat(chunks);
 if(sink.length!==undefined)assert.equal(sink.length,data.length);
 return data;
}

test('read failure and same-size replacement during finish never publish stale graph bytes',async t=>{
 const raw=randomBytes(65536),next=randomBytes(raw.length);
 const {file}=await fixture(t,raw);
 const cache=createCompressionCache(),st=await stat(file);
 await unlink(file);
 await assert.rejects(stream(cache,file,st),{code:'ENOENT'});
 assert.equal(cache.info().pending,0);
 await writeFile(file,raw);
 const before=await stat(file);
 const result=await stream(cache,file,before,'gzip',async()=>{
  await writeFile(file+'.new',next);
  await utimes(file+'.new',before.atime,before.mtime);
  await rename(file+'.new',file);
 });
 assert.deepEqual(gunzipSync(result),raw);
 assert.equal(cache.info().entries,0);
 assert.equal(cache.info().bytes,0);
 assert.equal(cache.info().pending,0);
 assert.deepEqual(gunzipSync(await stream(cache,file,await stat(file))),next);
});

test('graph encodings share LRU with ordinary files and stop collecting on overflow',async t=>{
 const raw=randomBytes(50000),{file,root}=await fixture(t,raw),st=await stat(file);
 const cache=createCompressionCache({maxBytes:110000});
 const gz=await stream(cache,file,st),def=await stream(cache,file,st,'deflate');
 assert.deepEqual(gunzipSync(gz),raw);
 assert.deepEqual(inflateSync(def),raw);
 assert.deepEqual(await stream(cache,file,st,'deflate'),def);
 const other=join(root,'other.json');
 await writeFile(other,raw);
 await cache.get(other,await stat(other),'gzip');
 assert.equal(cache.info().entries,2);
 assert.deepEqual(await stream(cache,file,st,'deflate'),def);
 assert.equal(cache.info().hits,2);
 assert.deepEqual(await stream(cache,file,st),gz);
 assert.equal(cache.info().compressionJobs,4);
 const tiny=createCompressionCache({maxBytes:20000});
 assert.deepEqual(await stream(tiny,file,st),gz);
 assert.equal(tiny.info().bytes,0);
 assert.equal(tiny.info().entries,0);
 assert.equal(tiny.info().pending,0);
});

test('16 MiB graph limit does not extend the 12 MiB ordinary input limit',async t=>{
 const raw=Buffer.alloc(16*1024*1024+1,65),{file}=await fixture(t,raw);
 const cache=createCompressionCache(),st=await stat(file);
 assert.deepEqual(gunzipSync(await stream(cache,file,st)),raw);
 assert.equal(cache.info().entries,0);
 await writeFile(file,raw.subarray(1));
 const boundary=await stat(file);
 assert.equal(await cache.get(file,boundary,'gzip'),null);
 assert.deepEqual(gunzipSync(await stream(cache,file,boundary)),raw.subarray(1));
 assert.equal(cache.info().entries,1);
});
