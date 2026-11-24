import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,webcrypto} from 'node:crypto';
import {photoId,sha256,sha256Bytes} from '../src/browser-crypto.mjs';
test('LAN HTTP content digest matches SHA-256 across block boundaries and a real catalog',async()=>{
 const{readFile}=await import('node:fs/promises');
 for(const bytes of[new Uint8Array(),new TextEncoder().encode('abc'),...[55,56,63,64,65,127,128,1000000].map(n=>randomBytes(n)),await readFile('data/environment-objects.json')]){
  const expected=createHash('sha256').update(bytes).digest('hex');assert.equal(sha256Bytes(bytes),expected);assert.equal(await sha256(bytes,{}),expected);assert.equal(await sha256(bytes),expected);
 }
});
test('LAN HTTP photo identifiers remain unique RFC4122 version 4 UUIDs',()=>{
 const api={getRandomValues:bytes=>webcrypto.getRandomValues(bytes)},ids=new Set(Array.from({length:1000},()=>photoId(api)));
 assert.equal(ids.size,1000);for(const id of ids)assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
 assert.match(photoId(),/^[a-f0-9-]{36}$/);
});
