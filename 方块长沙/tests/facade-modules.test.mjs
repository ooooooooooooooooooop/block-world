import test from 'node:test';
import assert from 'node:assert/strict';
import {facadeModuleSource,planFacadeModules,FACADE_MODULE_RULES} from '../src/facade-modules.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {FACADE_OPENINGS, FACADE_ATLAS, facadeAtlasPixels} from '../src/building-assets.mjs';
const ring=[[0,0],[12,0],[12,12],[0,12],[0,0]];
const building=(extra={})=>({id:'test',polygon:ring,height:18,assetSource:{key:'way/test',tags:{building:'apartments','building:levels':'6'}},...extra});
const source=(b,entry={key:'0_0',originX:0,originZ:0,size:1024},y=0)=>facadeModuleSource(b,resolveBuildingDimensions(b),y,entry);
const observer={x:6,y:4,z:6};

test('separate facade sides keep distinct stable identities and all modules respect source top and first floor',()=>{
  const b=building(),copy=JSON.stringify(b),s=source(b),result=planFacadeModules([s],observer);
  assert.ok(result.instances.length>=40);assert.equal(new Set(result.instances.map(i=>i.id)).size,result.instances.length);
  assert.equal(new Set(result.instances.map(i=>i.normal.join(','))).size,4);
  assert.ok(result.instances.some(i=>i.level==='ground'));
  for(const i of result.instances){assert.ok(i.position[1]>=(i.level==='ground'?0:s.layout.baseTop));assert.ok(i.position[1]+i.dimensions[1]<=18+1e-6);}
  assert.equal(JSON.stringify(b),copy);
});

test('cross-chunk ownership preserves the same global bay positions without adding windows on the artificial cut',()=>{
  const full=building(),a=building({polygon:[[0,0],[10,0],[10,12],[0,12],[0,0]],sourceFootprint:{polygon:ring}}),b=building({polygon:[[10,0],[12,0],[12,12],[10,12],[10,0]],sourceFootprint:{polygon:ring}});
  const left=source(a,{key:'0_0',originX:0,originZ:0,size:10}),right=source(b,{key:'1_0',originX:10,originZ:0,size:10});
  // Include the second row of chunks so the full external wall is represented.
  const sources=[left,right,source(a,{key:'0_1',originX:0,originZ:10,size:10}),source(b,{key:'1_1',originX:10,originZ:10,size:10})];
  const split=planFacadeModules(sources,observer).instances,whole=planFacadeModules([source(full)],observer).instances;
  assert.deepEqual(split.map(i=>i.id).sort(),whole.map(i=>i.id).sort());
  assert.equal(new Set(split.map(i=>i.id)).size,split.length);
  assert.ok(split.every(i=>!(Math.abs(i.position[0]-10)<.1&&Math.abs(i.normal[0])>.9)));
});

test('courtyard windows face into the hole and reversed winding does not change outward direction',()=>{
  const outer=[[0,0],[24,0],[24,24],[0,24],[0,0]],hole=[[8,8],[8,16],[16,16],[16,8],[8,8]],b=building({polygon:outer,holes:[hole]});
  const modules=planFacadeModules([source(b)],{x:12,y:4,z:12}).instances;
  const inner=modules.filter(i=>Math.abs(i.position[0]-8)<.2&&i.position[2]>8&&i.position[2]<16);
  assert.ok(inner.length>0);assert.ok(inner.every(i=>i.normal[0]>.9));
  const reversed=building({polygon:[...outer].reverse(),holes:[[...hole].reverse()]});
  const other=planFacadeModules([source(reversed)],{x:12,y:4,z:12}).instances;
  assert.deepEqual(other.map(i=>i.position.map(v=>v.toFixed(3)).join(',')).sort(),modules.map(i=>i.position.map(v=>v.toFixed(3)).join(',')).sort());
});

test('partial upper volumes respect their bottom and neutral presentation never reclassifies an unknown source building',()=>{
  const b=building({assetSource:{key:'way/test',tags:{building:'apartments','building:levels':'6',min_height:'9'}}}),s=source(b),modules=planFacadeModules([s],observer).instances;
  assert.ok(modules.length);assert.ok(modules.every(i=>i.position[1]>=9&&i.position[1]+i.dimensions[1]<=18+1e-6));
  const unknown=building({assetSource:{key:'way/test',tags:{building:'yes'}}}),neutral=source(unknown),before=JSON.stringify(unknown);
  const details=planFacadeModules([neutral],observer).instances;assert.ok(details.length>0);assert.equal(neutral.family,'unknown');
  assert.ok(details.every(i=>i.family==='unknown'&&i.basis.includes('not surveyed')));assert.equal(JSON.stringify(unknown),before);
  assert.equal(planFacadeModules([source(building({assetSource:{key:'way/test',tags:{}}}))],observer).instances.length,0);
});

test('distance and explicit detail budget select a stable nearest set and expose the amount deferred to far presentation',()=>{
  const rules={...FACADE_MODULE_RULES,capacity:7},s=source(building()),r=planFacadeModules([s],observer,rules);
  assert.equal(r.instances.length,7);assert.ok(r.limited);assert.ok(r.candidates>7);
  assert.deepEqual(planFacadeModules([s],observer,rules).instances,r.instances);
  assert.equal(planFacadeModules([s],{x:1000,y:4,z:1000}).instances.length,0);
});

test('one opening definition updates the far atlas and close dimensions together while commercial ground floors remain distinct',()=>{
  const b=building({assetSource:{key:'way/test',tags:{building:'yes'}}}),s=source(b);
  const openings={...FACADE_OPENINGS,unknown:{...FACADE_OPENINGS.unknown,frame:[8,10,56,54],pane:[12,14,54,50]}};
  const oldAtlas=facadeAtlasPixels(),newAtlas=facadeAtlasPixels({openings});
  const pixel=atlas=>{const x=FACADE_ATLAS.tileSize+FACADE_ATLAS.padding+50,y=FACADE_ATLAS.padding+30;return [...atlas.data.slice((y*atlas.width+x)*4,(y*atlas.width+x)*4+3)];};
  assert.notDeepEqual(pixel(oldAtlas),pixel(newAtlas));
  const original=planFacadeModules([s],observer),modified=planFacadeModules([s],observer,{...FACADE_MODULE_RULES,profiles:openings});
  assert.ok(modified.instances.every(i=>Math.abs(i.dimensions[0]-s.layout.bayWidth*.75)<1e-6));
  assert.ok(original.instances[0].dimensions[0]<modified.instances[0].dimensions[0]);
  const retail=building({assetSource:{key:'way/test',tags:{building:'retail'}}});
  assert.ok(planFacadeModules([source(retail)],observer).instances.every(i=>i.level!=='ground'));
});
