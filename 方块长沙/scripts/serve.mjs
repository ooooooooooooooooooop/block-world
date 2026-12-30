import http from 'node:http';
import {createReadStream,existsSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {lanAddresses,lanPage} from './lan-info.mjs';
import {fileURLToPath} from 'node:url';
import {createCompressionCache,createStreamCompressor} from './static-compression.mjs';
import {createLanControl} from './lan-control.mjs';
import {attachRoomServer} from '../server/room-server.mjs';
const root=resolve(process.argv[2]||process.cwd());
const graphPath=resolve(root,'data/graph.json');
const port=Number(process.env.PORT||4173);
const lan=process.argv.includes('--lan'),host=lan?'0.0.0.0':'127.0.0.1';
const isBuiltRoot=existsSync(resolve(root,'build-info.json'));
if(lan&&!isBuiltRoot)throw Error('局域网仅提供构建后的游戏，请先 npm run build。');
const local=req=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const gameRoot=resolve(fileURLToPath(new URL('../',import.meta.url))),isGame=root===gameRoot||root===resolve(gameRoot,'dist');
const lanControl=isGame?createLanControl({gameRoot}):null,compressionCache=createCompressionCache();
const types={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.geojson':'application/geo+json; charset=utf-8','.png':'image/png','.webm':'video/webm','.mp4':'video/mp4','.webp':'image/webp','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.csv':'text/csv; charset=utf-8','.wav':'audio/wav','.mp3':'audio/mpeg','.ogg':'audio/ogg','.glb':'model/gltf-binary'};
types['.webmanifest']='application/manifest+json';
const compressible=new Set(['.html','.mjs','.js','.css','.json','.geojson','.svg','.csv','.webmanifest']);
const controls=new Set(['/__game_lan','/__game_health','/__game_shutdown']);
const hashedBundlePattern=/^\/assets\/bundles\/[\w-]+-[A-Z0-9]{8}\.js$/;
const builtChunkPattern=/^\/data\/chunks\/[^/]+\.json$/;
function resourceUnavailable(res){
  if(res.destroyed||res.writableEnded)return;
  if(res.headersSent){res.destroy();return;}
  res.removeHeader('Content-Encoding');
  res.removeHeader('Content-Length');
  res.removeHeader('ETag');
  res.writeHead(500,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}).end('Resource unavailable');
}
function normalizeWeakTag(tag){
  const trimmed=tag.trim();
  return trimmed.startsWith('W/')?trimmed.slice(2):trimmed;
}
function matchesIfNoneMatch(header,etag){
  if(!header)return false;
  const trimmed=header.trim();
  if(trimmed==='*'||trimmed===etag)return true;
  const target=normalizeWeakTag(etag);
  for(const part of header.split(',')){
    const candidate=part.trim();
    if(!candidate)continue;
    if(candidate==='*'||candidate===etag||normalizeWeakTag(candidate)===target)return true;
  }
  return false;
}
const encodingPriority={br:3,gzip:2,deflate:1};
function negotiateEncoding(acceptHeader){
  if(!acceptHeader)return null;
  let best=null,bestQ=0,bestPrio=0;
  for(const rawItem of acceptHeader.split(',')){
    const parts=rawItem.trim().split(';');
    const token=parts[0]?.trim().toLowerCase();
    const prio=encodingPriority[token];
    if(!prio)continue;
    let q=1;
    for(let i=1;i<parts.length;i++){
      const param=parts[i].trim();
      if(param.toLowerCase().startsWith('q=')){
        const parsed=Number(param.slice(2));
        if(Number.isFinite(parsed)&&parsed>=0&&parsed<=1)q=parsed;
        else q=0;
      }
    }
    if(q<=0)continue;
    if(q>bestQ||(q===bestQ&&prio>bestPrio)){
      best=token;
      bestQ=q;
      bestPrio=prio;
    }
  }
  return best;
}
function cacheControlFor(requested,searchParams){
  if(requested==='/sw.js'||requested==='/index.html')return 'no-cache';
  if(hashedBundlePattern.test(requested))return 'public, max-age=31536000, immutable';
  if(searchParams.has('v'))return 'public, max-age=31536000, immutable';
  if(isBuiltRoot&&builtChunkPattern.test(requested))return 'public, max-age=3600';
  return 'no-cache';
}
function acceptsControlHost(req){
  const authority=req.headers.host?.toLowerCase();
  const activePort=req.socket.localPort;
  if(!authority||!activePort)return false;
  if(['127.0.0.1','localhost','[::1]'].some(name=>authority===name+':'+activePort))return true;
  return lan&&lanAddresses(activePort).some(({address})=>authority===address+':'+activePort);
}
const server=http.createServer(async(req,res)=>{
  let parsedUrl,requested;
  try{
    parsedUrl=new URL(req.url,'http://localhost');
    requested=decodeURIComponent(parsedUrl.pathname);
  }catch{res.writeHead(400).end();return;}
  if(requested.includes('\\')){res.writeHead(400).end();return;}
  if(controls.has(requested)&&!acceptsControlHost(req)){
    req.resume();
    res.writeHead(403,{'Cache-Control':'no-store'}).end('Forbidden');
    return;
  }
  if(requested==='/') requested='/index.html';
  if(requested==='/__game_lan'&&lanControl){await lanControl.handle(req,res,{canManage:local(req)&&root===gameRoot&&!lan});return;}
  if(requested==='/__game_health'){
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('Cache-Control','no-store');
    res.end(JSON.stringify({application:'block-changsha-server',...(local(req)?{root,pid:process.pid,compressionCache:compressionCache.info()}:{}),port,mode:lan?'lan':'local',host,...(lan?{addresses:lanAddresses(port)}:{})}));return;
  }
  if(requested==='/__game_shutdown'){
    if(!lan||!local(req)||req.method!=='POST'||req.headers['x-block-changsha']!=='launcher'){res.writeHead(403).end('Forbidden');return;}
    res.end('Stopped');rooms?.disconnect();server.close(()=>process.exit(0));server.closeIdleConnections();return;
  }
  if(lan&&requested==='/__lan'){res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(lanPage(port));return;}
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405).end();return;}
  if(lan&&!(/^\/(index\.html|styles\.css|build-info\.json|manifest\.webmanifest|sw\.js)$/.test(requested)||/^\/(src|assets|data|vendor|cities|shared-assets)\//.test(requested))){res.writeHead(403).end('Forbidden');return;}
  if(lan&&/^\/data\/(raw|authoring)(\/|$)/.test(requested)){res.writeHead(403).end('Forbidden');return;}
  if(requested.startsWith('/vendor/three/addons/')&&existsSync(resolve(root,'node_modules/three/examples/jsm'))) requested=requested.replace('/vendor/three/addons/','/node_modules/three/examples/jsm/');
  else if(requested.startsWith('/vendor/three/')&&existsSync(resolve(root,'node_modules/three/build'))) requested=requested.replace('/vendor/three/','/node_modules/three/build/');
  const path=resolve(root,'.'+requested);
  if(!path.startsWith(root+sep)||requested.includes('/raw/')||requested.includes('/.')){res.writeHead(403).end('Forbidden');return;}
  const stat=statSync(path,{throwIfNoEntry:false});
  if(!stat?.isFile()){res.writeHead(404).end('Not found');return;}
  const ext=extname(path),etag=`W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  res.setHeader('Content-Type',types[ext]||'application/octet-stream');
  res.setHeader('Cache-Control',cacheControlFor(requested,parsedUrl.searchParams));
  res.setHeader('ETag',etag);
  if(compressible.has(ext)&&stat.size>256)res.setHeader('Vary','Accept-Encoding');
  if(matchesIfNoneMatch(req.headers['if-none-match'],etag)){res.writeHead(304).end();return;}
  if(['.mp3','.ogg','.wav','.mp4','.webm'].includes(ext)){
    res.setHeader('Accept-Ranges','bytes');
    const range=req.headers.range;
    if(range){
      const match=/^bytes=(\d*)-(\d*)$/.exec(range);let start=0,end=stat.size-1,valid=Boolean(match)&&stat.size>0;
      if(valid&&match[1]===''){
        const suffix=Number(match[2]);valid=Number.isSafeInteger(suffix)&&suffix>0;
        if(valid)start=Math.max(0,stat.size-suffix);
      }else if(valid){
        start=Number(match[1]);end=match[2]===''?stat.size-1:Number(match[2]);
        valid=Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end>=start&&start<stat.size;
        if(valid)end=Math.min(end,stat.size-1);
      }
      if(!valid){res.writeHead(416,{'Content-Range':`bytes */${stat.size}`}).end();return;}
      res.setHeader('Content-Range',`bytes ${start}-${end}/${stat.size}`);res.setHeader('Content-Length',end-start+1);res.writeHead(206);
      if(req.method==='HEAD'){res.end();return;}
      const stream=createReadStream(path,{start,end});stream.on('error',()=>resourceUnavailable(res));res.once('close',()=>stream.destroy());stream.pipe(res);return;
    }
  }
  const accept=req.headers['accept-encoding']||'';
  let encoding=null;
  if(compressible.has(ext)&&stat.size>256){
    encoding=negotiateEncoding(accept);
  }
  if(encoding)res.setHeader('Content-Encoding',encoding);else res.setHeader('Content-Length',stat.size);
  if(req.method==='HEAD'){res.end();return;}
  if(res.destroyed||req.destroyed)return;
  if(encoding&&path===graphPath){
    try{await compressionCache.serveGraph(path,stat,encoding,res);}
    catch{resourceUnavailable(res);}
    return;
  }
  if(encoding){
    const ac=new AbortController();
    const onClose=()=>{if(!res.writableFinished)ac.abort();};
    res.once('close',onClose);
    try{
      const buffer=await compressionCache.get(path,stat,encoding,{signal:ac.signal});
      if(res.destroyed||res.writableEnded)return;
      if(buffer){res.setHeader('Content-Length',buffer.length);res.end(buffer);return;}
    }catch{
      resourceUnavailable(res);
      return;
    }finally{
      res.off('close',onClose);
    }
  }
  if(res.destroyed||req.destroyed)return;
  const compressor=encoding?createStreamCompressor(encoding,{sizeHint:stat.size}):null;
  const stream=createReadStream(path);
  res.once('close',()=>{stream.destroy();compressor?.destroy();});
  if(compressor){
    compressor.on('error',()=>{stream.destroy();resourceUnavailable(res);});
    stream.on('error',()=>{compressor.destroy();resourceUnavailable(res);});
    stream.pipe(compressor).pipe(res);
  }else{
    stream.on('error',()=>resourceUnavailable(res));
    stream.pipe(res);
  }
});
const rooms=isGame?attachRoomServer(server,{acceptsUpgrade(req){
  return req.url==='/__game_room'&&acceptsControlHost(req)&&
    (req.headers.origin===undefined||req.headers.origin==='http://'+req.headers.host);
}}):null;
server.on('error',e=>{console.error(e.code==='EADDRINUSE'?`端口 ${port} 已被占用。`:e.message);process.exitCode=1;});
server.listen(port,host,()=>console.log(JSON.stringify({local:`http://127.0.0.1:${server.address().port}`,host,...(lan?{lan:lanAddresses(port)}:{})})));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{
  rooms?.disconnect();server.close(()=>process.exit(0));
});
