import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {verifyFrozenBuild} from '../scripts/verify-frozen-build.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
async function fixture(run){
  const root=await mkdtemp(join(tmpdir(),'changsha-frozen-'));
  try{await mkdir(join(root,'src'));await writeFile(join(root,'index.html'),'game');await writeFile(join(root,'src/app.mjs'),'export const version=1;');
    const manifest={schemaVersion:1,files:[{path:'index.html',bytes:4,sha256:hash('game')},{path:'src/app.mjs',bytes:23,sha256:hash('export const version=1;')}]};
    await run(root,manifest);
  }finally{assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep+'changsha-frozen-'));await rm(root,{recursive:true,force:true});}
}
test('frozen game verifies from its own directory without working-checkout dependencies',()=>fixture(async(root,manifest)=>{
  const result=await verifyFrozenBuild(root,manifest);assert.equal(result.passed,true);assert.equal(result.files,2);assert.equal(result.bytes,27);
}));
test('same-length edits, missing files and stale extra files reject a frozen baseline',()=>fixture(async(root,manifest)=>{
  await writeFile(join(root,'index.html'),'GAME');await rm(join(root,'src/app.mjs'));await writeFile(join(root,'old.mjs'),'stale');
  const result=await verifyFrozenBuild(root,manifest);assert.equal(result.passed,false);assert.deepEqual(result.failures.map(f=>f.reason).sort(),['content-mismatch','missing','unexpected']);
}));
test('a valid neighbouring checkout cannot replace a missing frozen runtime file',()=>fixture(async(root,manifest)=>{
  await mkdir(join(root,'other'));await writeFile(join(root,'other/index.html'),'game');await rm(join(root,'index.html'));
  const result=await verifyFrozenBuild(root,manifest);assert.equal(result.passed,false);assert.ok(result.failures.some(f=>f.path==='index.html'&&f.reason==='missing'));
}));
test('unsafe, duplicate and malformed manifest entries are rejected before reading files',()=>fixture(async(root,manifest)=>{
  for(const path of['../index.html','/index.html','src\\app.mjs','C:/index.html','src/./app.mjs','src//app.mjs'])await assert.rejects(()=>verifyFrozenBuild(root,{...manifest,files:[{...manifest.files[0],path}]}),RangeError);
  await assert.rejects(()=>verifyFrozenBuild(root,{...manifest,files:[manifest.files[0],manifest.files[0]]}),RangeError);
  await assert.rejects(()=>verifyFrozenBuild(root,{...manifest,files:[{...manifest.files[0],sha256:'bad'}]}),RangeError);
}));
