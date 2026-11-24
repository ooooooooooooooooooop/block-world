import {readFile} from 'node:fs/promises';
import {gzip,deflate} from 'node:zlib';
import {promisify} from 'node:util';
const encoders={gzip:promisify(gzip),deflate:promisify(deflate)};
// A bounded server-side cache avoids doing the same compression for each
// new browser. File metadata is part of the key; concurrent requests share work.
export function createCompressionCache({maxBytes=16*1024*1024,maxFileBytes=12*1024*1024}={}){
 const cache=new Map(),pending=new Map();let bytes=0,hits=0,jobs=0;
 return{
  async get(path,stat,encoding){
   if(stat.size>maxFileBytes)return null;
   const key=JSON.stringify([path,stat.size,stat.mtimeMs,encoding]);
   if(cache.has(key)){hits++;const value=cache.get(key);cache.delete(key);cache.set(key,value);return value;}
   if(pending.has(key)){hits++;return pending.get(key);}
   const work=(async()=>{jobs++;const raw=await readFile(path),value=await encoders[encoding](raw,{level:6});
    if(value.length<=maxBytes){while(bytes+value.length>maxBytes&&cache.size){const first=cache.keys().next().value;bytes-=cache.get(first).length;cache.delete(first);}cache.set(key,value);bytes+=value.length;}return value;
   })();pending.set(key,work);try{return await work;}finally{pending.delete(key);}
  },
  info:()=>({bytes,maxBytes,entries:cache.size,pending:pending.size,hits,compressionJobs:jobs})
 };
}
