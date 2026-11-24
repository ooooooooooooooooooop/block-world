import {createReadStream} from 'node:fs';
import {readFile,readdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function verifyFrozenBuild(root,manifest){
  if(manifest?.schemaVersion!==1||!Array.isArray(manifest.files)||!manifest.files.length)throw new RangeError('Invalid frozen-build manifest');
  const expected=new Map();
  for(const file of manifest.files){
    const parts=typeof file.path==='string'?file.path.split('/'):[];
    if(!parts.length||parts.some(p=>!p||p==='.'||p==='..'||p.includes('\\')||p.includes(':'))||!/^[a-f0-9]{64}$/.test(file.sha256)||!Number.isSafeInteger(file.bytes)||file.bytes<0||expected.has(file.path))throw new RangeError('Invalid or duplicate frozen-build path: '+file.path);
    expected.set(file.path,file);
  }
  const actual=new Map(),failures=[],base=resolve(root);
  async function scan(path,prefix=''){
    for(const item of await readdir(path,{withFileTypes:true})){
      const relative=prefix+item.name,full=join(path,item.name),info=await lstat(full);
      if(info.isSymbolicLink()){failures.push({path:relative,reason:'symbolic-link'});continue;}
      if(info.isDirectory())await scan(full,relative+'/');
      else if(info.isFile())actual.set(relative,{full,bytes:info.size});
      else failures.push({path:relative,reason:'unsupported-file'});
    }
  }
  await scan(base);
  for(const[path,file]of expected){
    const found=actual.get(path);
    if(!found){failures.push({path,reason:'missing'});continue;}
    const digest=createHash('sha256');for await(const bytes of createReadStream(found.full))digest.update(bytes);
    if(found.bytes!==file.bytes||digest.digest('hex')!==file.sha256)failures.push({path,reason:'content-mismatch'});
  }
  for(const path of actual.keys())if(!expected.has(path))failures.push({path,reason:'unexpected'});
  return {passed:failures.length===0,files:actual.size,expectedFiles:expected.size,bytes:[...actual.values()].reduce((s,f)=>s+f.bytes,0),failures};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    if(!process.argv[2]||!process.argv[3])throw new Error('Usage: node verify-frozen-build.mjs <game-directory> <manifest.json>');
    const result=await verifyFrozenBuild(process.argv[2],JSON.parse(await readFile(process.argv[3],'utf8')));
    console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
  }catch(error){console.error(error.message);process.exitCode=1;}
}
