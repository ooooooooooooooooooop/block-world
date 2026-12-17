import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {FACADE_OPENINGS,FACADE_ATLAS,BUILDING_ASSETS,facadeAtlasPixels} from '../src/building-assets.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const tileBytes=(pixels,family,zone,bytes=pixels.data)=>{
 const {tileSize,columns}=FACADE_ATLAS,tile=BUILDING_ASSETS.profiles[family].index*3+zone,ox=tile%columns*tileSize,oy=Math.floor(tile/columns)*tileSize,out=[];
 for(let y=0;y<tileSize;y++)out.push(...bytes.slice(((oy+y)*pixels.width+ox)*4,((oy+y)*pixels.width+ox+tileSize)*4));return new Uint8Array(out);
};
const update=changes=>({...FACADE_OPENINGS,office:{...FACADE_OPENINGS.office,...changes}});
test('office shared-definition repair preserves every production atlas, role-layer and reference byte',()=>{
 const p=facadeAtlasPixels({separateRoles:true});
 assert.equal(hash(p.data),'58ebbae0bdbe469ca264f7d69793cb6684bfaaca1d307631dfa127dfa76bbd9c');
 assert.equal(hash(p.roleData),'90df4eba68cf7df094bc54ce7962584edb3a6949be7623f9a28c337805c5a436');
 assert.equal(hash(JSON.stringify(p.references)),'cedfbdbeb43d56bbdce2747ac1504f71cf50329fc7c78f37a7432591123b5596');
});
test('one office pane update reaches atlas and glass/frame layers, preserving the explicit ground floor and every other family',()=>{
 const a=facadeAtlasPixels({separateRoles:true}),b=facadeAtlasPixels({openings:update({pane:[15,15,54,54]}),separateRoles:true});
 for(const family of Object.keys(BUILDING_ASSETS.profiles))for(let zone=0;zone<3;zone++){
  const expected=family==='office'&&zone===1;
  assert.equal(hash(tileBytes(a,family,zone))!==hash(tileBytes(b,family,zone)),expected,`${family}/${zone}`);
  for(let role=0;role<4;role++){const aa=a.roleData.subarray(role*a.data.length,(role+1)*a.data.length),bb=b.roleData.subarray(role*b.data.length,(role+1)*b.data.length);
   assert.equal(hash(tileBytes(a,family,zone,aa))!==hash(tileBytes(b,family,zone,bb)),expected&&(role===1||role===2),`${family}/${zone}/${role}`);
  }
 }
 for(let i=0;i<b.data.length;i+=4){let count=0;for(let role=0;role<4;role++){const at=role*b.data.length+i;if(b.roleData[at+3]){count++;assert.deepEqual(b.roleData.subarray(at,at+4),b.data.subarray(i,i+4));}}assert.equal(count,1);}
});
test('office frame and explicit ground override are authored inputs rather than hidden pixel thresholds',()=>{
 const a=facadeAtlasPixels(),b=facadeAtlasPixels({openings:update({zones:{ground:{pane:[16,16,48,48]}}})});
 assert.notDeepEqual(tileBytes(a,'office',0),tileBytes(b,'office',0));assert.deepEqual(tileBytes(a,'office',1),tileBytes(b,'office',1));
 const c=facadeAtlasPixels({openings:update({frame:[0,0,32,64],pane:[3,4,32,64]}),separateRoles:true}),tile=BUILDING_ASSETS.profiles.office.index*3+1;
 assert.ok(c.references[tile][0]);assert.equal(a.width,c.width);assert.deepEqual(tileBytes(a,'commercial',0),tileBytes(c,'commercial',0));
});
test('fresh production pixel palettes regenerate atlas and role resources from the same definition and retain their in-instance sharing',()=>{
 const expected=facadeAtlasPixels({separateRoles:true}),a=createPixelPalette(),b=createPixelPalette();
 for(const palette of[a,b]){const atlas=palette.texture('buildingAtlas'),roles=palette.texture('buildingRoles');assert.deepEqual(atlas.image.data,expected.data);assert.deepEqual(roles.image.data,expected.roleData);assert.equal(palette.texture('buildingAtlas'),atlas);assert.equal(palette.texture('buildingRoles'),roles);}
 assert.notEqual(a.texture('buildingAtlas'),b.texture('buildingAtlas'));a.dispose();b.dispose();
});
