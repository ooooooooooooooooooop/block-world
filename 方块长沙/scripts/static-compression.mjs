import {once} from 'node:events';
import {createReadStream,statSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {gzip,deflate,createGzip,createDeflate} from 'node:zlib';
import {promisify} from 'node:util';

const encoders={gzip:promisify(gzip),deflate:promisify(deflate)};
const keyFor=(path,stat,encoding)=>JSON.stringify([path,stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino,encoding]);
const graphLimit=16*1024*1024;

export function createCompressionCache({maxBytes=16*1024*1024,maxFileBytes=12*1024*1024}={}){
 const cache=new Map(),pending=new Map(),filling=new Set();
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

 // Charge retained stream chunks and ordinary buffers against the same LRU.
 function reserve(length){
  if(length>maxBytes)return false;
  while(bytes+length>maxBytes&&cache.size){
   const first=cache.keys().next().value;
   bytes-=cache.get(first).length;
   cache.delete(first);
  }
  if(bytes+length>maxBytes)return false;
  bytes+=length;
  return true;
 }

 async function get(path,stat,encoding){
  if(stat.size>maxFileBytes)return null;
  const key='buffer:'+keyFor(path,stat,encoding);
  const value=lookup(key);
  if(value)return value;
  if(pending.has(key)){hits++;return pending.get(key);}
  const work=(async()=>{
   jobs++;
   const raw=await readFile(path),buffer=await encoders[encoding](raw,{level:6});
   if(reserve(buffer.length))cache.set(key,buffer);
   return buffer;
  })();
  pending.set(key,work);
  try{return await work;}finally{pending.delete(key);}
 }

 async function serveGraph(path,stat,encoding,res){
  const key=keyFor(path,stat,encoding);
  const cached=lookup(key);
  if(cached){
   res.setHeader('Content-Length',cached.length);
   return pipeline(Readable.from(cached.chunks,{objectMode:false}),res);
  }
  jobs++;
  const source=createReadStream(path);
  // pipeline destroys its destination on failure. Keep res available for a
  // plain 500 until open and the initial read have succeeded.
  const cancel=()=>source.destroy(Error('Response closed'));
  res.once('close',cancel);
  try{
   if(res.destroyed){source.destroy();return;}
   await once(source,'readable');
  }finally{
   res.off('close',cancel);
  }
  const compressor=encoding==='gzip'?createGzip({level:6}):createDeflate({level:6});
  // Never tie another socket's progress to the filling client's backpressure.
  if(stat.size>graphLimit||filling.has(key))return pipeline(source,compressor,res);

  filling.add(key);
  let entry={chunks:[],length:0};
  function discard(){
   if(entry)bytes-=entry.length;
   entry=null;
  }
  const collector=new Transform({
   transform(chunk,_,done){
    if(entry){
     if(source.bytesRead>graphLimit||!reserve(chunk.length))discard();
     else{
      // zlib may hand us a short slice of a larger backing store.
      const copy=Buffer.allocUnsafeSlow(chunk.length);
      chunk.copy(copy);
      entry.chunks.push(copy);
      entry.length+=copy.length;
     }
    }
    done(null,chunk);
   }
  });
  try{
   await pipeline(source,compressor,collector,res);
   const current=entry&&statSync(path,{throwIfNoEntry:false});
   if(current&&source.bytesRead===stat.size&&keyFor(path,current,encoding)===key){
    cache.set(key,entry);
    entry=null;
   }
  }finally{
   discard();
   filling.delete(key);
  }
 }

 return {get,serveGraph,info:()=>({bytes,maxBytes,entries:cache.size,pending:pending.size+filling.size,hits,compressionJobs:jobs})};
}
