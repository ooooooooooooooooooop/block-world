import {once} from 'node:events';
import {createReadStream,statSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {
 brotliCompress,
 constants,
 createBrotliCompress,
 createDeflate,
 createGzip,
 deflate,
 gzip,
} from 'node:zlib';
import {promisify} from 'node:util';

const gzipAsync=promisify(gzip);
const deflateAsync=promisify(deflate);
const brotliAsync=promisify(brotliCompress);

const keyFor=(path,stat,encoding)=>JSON.stringify([path,stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino,encoding]);
const graphLimit=16*1024*1024;
const DEFAULT_MAX_BYTES=64*1024*1024;
const DEFAULT_MAX_FILE_BYTES=12*1024*1024;

function compressBuffer(raw,encoding){
 if(encoding==='br'){
  return brotliAsync(raw,{
   params:{
    [constants.BROTLI_PARAM_QUALITY]:1,
    [constants.BROTLI_PARAM_SIZE_HINT]:raw.length,
   },
  });
 }
 if(encoding==='gzip')return gzipAsync(raw,{level:3});
 if(encoding==='deflate')return deflateAsync(raw,{level:3});
 throw Error('Unsupported encoding: '+encoding);
}

export function createStreamCompressor(encoding,{sizeHint=0,graph=false}={}){
 const chunkSize=graph?128*1024:32*1024;
 if(encoding==='br'){
  const params={[constants.BROTLI_PARAM_QUALITY]:1};
  if(Number.isFinite(sizeHint)&&sizeHint>0)params[constants.BROTLI_PARAM_SIZE_HINT]=sizeHint;
  return createBrotliCompress({chunkSize,params});
 }
 const level=graph?4:3;
 if(encoding==='gzip')return createGzip({level,chunkSize});
 if(encoding==='deflate')return createDeflate({level,chunkSize});
 return null;
}

export function createCompressionCache({maxBytes=DEFAULT_MAX_BYTES,maxFileBytes=DEFAULT_MAX_FILE_BYTES}={}){
 const cache=new Map(),pending=new Map(),graphPending=new Map();
 let bytes=0,hits=0,jobs=0;

 function lookup(key){
  const value=cache.get(key);
  if(value){
   hits++;
   cache.delete(key);
   cache.set(key,value);
  }
  return value;
 }

 // Charge retained stream chunks and ordinary buffers against the same LRU,
 // evicting non-protected transient entries before protected hot files (e.g. graph.json).
 function reserve(length){
  if(length>maxBytes)return false;
  if(bytes+length>maxBytes){
   for(const [k,entry] of cache){
    if(bytes+length<=maxBytes)break;
    if(entry.protected)continue;
    bytes-=entry.length;
    cache.delete(k);
   }
  }
  if(bytes+length>maxBytes){
   for(const [k,entry] of cache){
    if(bytes+length<=maxBytes)break;
    bytes-=entry.length;
    cache.delete(k);
   }
  }
  if(bytes+length>maxBytes)return false;
  bytes+=length;
  return true;
 }

 async function get(path,stat,encoding,options={}){
  const signal=options?.signal;
  if(signal?.aborted)return null;
  if(stat.size>maxFileBytes)return null;
  if(encoding!=='br'&&encoding!=='gzip'&&encoding!=='deflate')return null;
  const key='buffer:'+keyFor(path,stat,encoding);
  const cached=lookup(key);
  if(cached)return cached.buffer;

  let entry=pending.get(key);
  if(entry){
   hits++;
   entry.waiters++;
  }else{
   const controller=new AbortController();
   entry={waiters:1,controller,promise:null};
   const work=(async()=>{
    let raw;
    try{
     raw=await readFile(path,{signal:controller.signal});
    }catch(err){
     if(controller.signal.aborted&&entry.waiters<=0)return null;
     throw err;
    }
    if(entry.waiters<=0||controller.signal.aborted)return null;
    jobs++;
    const buffer=await compressBuffer(raw,encoding);
    if(entry.waiters<=0||controller.signal.aborted)return null;
    if(reserve(buffer.length)){
     cache.set(key,{buffer,length:buffer.length,protected:false});
    }
    return buffer;
   })();
   entry.promise=work;
   work.catch(()=>{});
   pending.set(key,entry);
   work.finally(()=>{
    if(pending.get(key)===entry)pending.delete(key);
   });
  }

  if(!signal){
   try{return await entry.promise;}
   finally{entry.waiters=Math.max(0,entry.waiters-1);}
  }

  let settled=false;
  return await new Promise((resolve,reject)=>{
   const onAbort=()=>{
    if(settled)return;
    settled=true;
    entry.waiters=Math.max(0,entry.waiters-1);
    if(entry.waiters<=0){
     if(pending.get(key)===entry)pending.delete(key);
     entry.controller.abort();
    }
    resolve(null);
   };
   if(signal.aborted){onAbort();return;}
   signal.addEventListener('abort',onAbort,{once:true});
   entry.promise.then(
    buffer=>{
     if(settled)return;
     settled=true;
     signal.removeEventListener('abort',onAbort);
     entry.waiters=Math.max(0,entry.waiters-1);
     resolve(buffer);
    },
    err=>{
     if(settled)return;
     settled=true;
     signal.removeEventListener('abort',onAbort);
     entry.waiters=Math.max(0,entry.waiters-1);
     reject(err);
    },
   );
  });
 }

 function createGraphFill(key,path,stat,encoding){
  const source=createReadStream(path,{highWaterMark:256*1024});
  const fill={
   key,path,stat,encoding,
   chunks:[],
   cachedLength:0,
   collectable:true,
   bytesRead:0,
   finished:false,
   committed:false,
   cancelled:false,
   error:null,
   subscribers:new Set(),
   source,
   compressor:null,
   ready:null,
   discardCache(){
    if(this.cachedLength>0){
     bytes-=this.cachedLength;
     this.cachedLength=0;
    }
    this.collectable=false;
    if(graphPending.get(key)===this)graphPending.delete(key);
   },
   notifyAll(){
    for(const sub of this.subscribers)sub.notify();
   },
   cancel(){
    if(this.cancelled)return;
    this.cancelled=true;
    this.discardCache();
    this.source?.destroy();
    this.compressor?.destroy();
    this.notifyAll();
   },
  };

  fill.ready=(async()=>{
   try{
    await once(source,'readable');
   }catch(err){
    fill.error=err;
    fill.discardCache();
    source.destroy();
    fill.notifyAll();
    throw err;
   }
   if(fill.cancelled)throw Error('Response closed');
   jobs++;
   const compressor=createStreamCompressor(encoding,{sizeHint:stat.size,graph:true});
   fill.compressor=compressor;
   const onError=err=>{
    if(fill.cancelled||fill.error)return;
    fill.error=err;
    fill.discardCache();
    source.destroy();
    compressor.destroy();
    fill.notifyAll();
   };
   source.on('error',onError);
   compressor.on('error',onError);
   compressor.on('data',chunk=>{
    if(fill.cancelled||fill.error)return;
    const copy=Buffer.allocUnsafeSlow(chunk.length);
    chunk.copy(copy);
    if(fill.collectable){
     if(source.bytesRead>graphLimit||!reserve(copy.length))fill.discardCache();
     else fill.cachedLength+=copy.length;
    }
    fill.chunks.push(copy);
    fill.notifyAll();
   });
   compressor.on('end',()=>{
    if(fill.cancelled||fill.error)return;
    fill.bytesRead=source.bytesRead;
    fill.finished=true;
    fill.notifyAll();
   });
   source.pipe(compressor);
  })();
  fill.ready.catch(()=>{});
  return fill;
 }

 async function serveGraph(path,stat,encoding,res){
  if(res.destroyed||res.writableEnded)return;
  const key=keyFor(path,stat,encoding);
  const cached=lookup(key);
  if(cached){
   res.setHeader('Content-Length',cached.length);
   return pipeline(Readable.from(cached.chunks,{objectMode:false}),res);
  }
  if(stat.size>graphLimit){
   const source=createReadStream(path);
   const cancel=()=>source.destroy(Error('Response closed'));
   res.once('close',cancel);
   try{
    if(res.destroyed){source.destroy();return;}
    await once(source,'readable');
   }finally{
    res.off('close',cancel);
   }
   jobs++;
   const compressor=createStreamCompressor(encoding,{sizeHint:stat.size,graph:true});
   return pipeline(source,compressor,res);
  }

  let fill=graphPending.get(key);
  if(fill&&fill.collectable&&!fill.cancelled&&!fill.error){
   hits++;
  }else{
   fill=createGraphFill(key,path,stat,encoding);
   graphPending.set(key,fill);
  }

  const sub={notify(){}};
  fill.subscribers.add(sub);
  let subStream=null;
  const onClose=()=>{
   if(res.writableFinished)return;
   subStream?.destroy(Error('Response closed'));
   fill.subscribers.delete(sub);
   if(fill.subscribers.size===0&&!fill.committed)fill.cancel();
  };
  res.once('close',onClose);

  try{
   await fill.ready;
   if(res.destroyed||res.writableEnded)return;
   let cursor=0;
   let waiting=false;
   const pump=()=>{
    if(!waiting||!subStream||subStream.destroyed)return;
    while(cursor<fill.chunks.length){
     const ok=subStream.push(fill.chunks[cursor++]);
     if(!ok){
      waiting=false;
      return;
     }
    }
    if(fill.error){
     waiting=false;
     subStream.destroy(fill.error);
     return;
    }
    if(fill.cancelled){
     waiting=false;
     subStream.destroy(Error('Response closed'));
     return;
    }
    if(fill.finished){
     waiting=false;
     subStream.push(null);
    }
   };
   subStream=new Readable({
    read(){
     waiting=true;
     pump();
    },
   });
   sub.notify=pump;
   await pipeline(subStream,res);

   if(!fill.committed&&fill.finished&&!fill.error&&!fill.cancelled){
    fill.committed=true;
    if(graphPending.get(key)===fill)graphPending.delete(key);
    if(fill.collectable){
     const current=statSync(path,{throwIfNoEntry:false});
     if(current&&fill.bytesRead===stat.size&&keyFor(path,current,encoding)===key){
      cache.set(key,{chunks:fill.chunks,length:fill.cachedLength,protected:true});
      fill.cachedLength=0;
     }else{
      fill.discardCache();
     }
    }
   }
  }finally{
   res.off('close',onClose);
   fill.subscribers.delete(sub);
   if(fill.subscribers.size===0&&!fill.committed)fill.cancel();
  }
 }

 return {get,serveGraph,info:()=>({bytes,maxBytes,entries:cache.size,pending:pending.size+graphPending.size,hits,compressionJobs:jobs})};
}
