import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveBuildingDimensions,validateBuildingHeightEvidence} from '../src/building-dimensions.mjs';
import {resolveWuyiHeight} from '../src/wuyi-heights.mjs';
import {createBuildingGeometry} from '../src/building-facade.mjs';
import {createWorld} from '../src/world.mjs';

const catalog=()=>({schemaVersion:1,units:'metres',method:'external-height-estimate',provider:'GlobalBuildingAtlas',
  license:'CC-BY-NC-4.0',sourceSha256:'a'.repeat(64),independentMeasurement:false,reviewRequired:true,
  policy:{minFootprintIoU:.95,minHeightMeters:2.5,maxRelativeStdDev:.35},
  entries:{'way/17':{heightMeters:24.5,varianceMeters2:4,footprintIoU:.99,recordId:'osm17CHN',sourceFootprintSha256:'b'.repeat(64)}}});
const missing=()=>({id:'17',height:6,heightSource:'default-estimate',heightProvenance:{method:'default-estimate'},
  assetSource:{key:'way/17',tags:{building:'apartments'}},polygon:[[0,0],[12,0],[12,15],[0,15],[0,0]]});

test('one external catalog changes every chunk instance and leaves the source record intact',()=>{
  const source=missing(),before=JSON.stringify(source),evidence=validateBuildingHeightEvidence(catalog());
  const a=resolveBuildingDimensions(source,{},evidence),b=resolveBuildingDimensions({...source}, {},evidence);
  assert.equal(a.heightMeters,24.5);assert.equal(b.heightMeters,24.5);
  assert.equal(a.sourceHeightMeters,null);assert.equal(a.levels,null);assert.equal(a.reviewRequired,true);
  assert.equal(a.heightEvidence.independentMeasurement,false);assert.equal(a.heightEvidence.recordId,'osm17CHN');
  const made=createBuildingGeometry(source,{originX:0,originZ:0},a);made.geometry.computeBoundingBox();
  assert.equal(made.geometry.boundingBox.max.y,24.5);made.geometry.dispose();assert.equal(JSON.stringify(source),before);
});

test('raw height, floor count, processed source height and named decisions all outrank external estimates',()=>{
  const c=catalog(),base=missing();
  assert.equal(resolveBuildingDimensions({...base,assetSource:{...base.assetSource,tags:{height:'452'}}},{},c).heightMeters,452);
  const floors={...base,height:21,heightSource:'levels-estimate',assetSource:{...base.assetSource,tags:{'building:levels':'7'}}};
  assert.equal(resolveBuildingDimensions(floors,{},c).heightMeters,21);
  assert.equal(resolveBuildingDimensions({...base,height:34,heightSource:'height-tag'},{},c).heightMeters,34);
  assert.equal(resolveBuildingDimensions(base,{'17':{heightMeters:32,levels:8,decision:'verified-owner',reviewRequired:false}},c).heightMeters,32);
  c.entries['way/527545451']={...c.entries['way/17'],recordId:'osm527545451CHN',heightMeters:90};
  assert.equal(resolveWuyiHeight({...base,id:'527545451',assetSource:{key:'way/527545451',tags:{height:'315'}}},c).heightMeters,308);
});

test('an OSM relation with the same numeric ID never consumes a way estimate',()=>{
  const b=missing();b.assetSource.key='relation/17';
  assert.equal(resolveBuildingDimensions(b,{},catalog()).heightMeters,6);
});

test('derived volumes and source canopies preserve their existing vertical contracts',()=>{
  const base=missing(),c=catalog();
  for(const tags of [{building:'roof'},{building:'carport'},{'building:part':'yes'}])
    assert.equal(resolveBuildingDimensions({...base,assetSource:{...base.assetSource,tags}},{},c).heightMeters,6);
  assert.equal(resolveBuildingDimensions({...base,structure:{sourceKey:'way/17'}},{},c).heightMeters,6);
});

test('bad units, missing policy, mismatched identity and invalid or excessive variance stop catalog loading',()=>{
  for(const mutate of [c=>c.units='feet',c=>delete c.policy.minFootprintIoU,c=>c.entries['way/17'].recordId='osm18CHN',
    c=>c.entries['way/17'].varianceMeters2=-1,c=>c.entries['way/17'].varianceMeters2=10000,
    c=>c.entries['way/17'].footprintIoU=.7,c=>c.entries['way/17'].heightMeters=Infinity]){
    const c=catalog();mutate(c);assert.throws(()=>validateBuildingHeightEvidence(c),TypeError);
  }
});

test('a refreshed city cannot start with a height catalog from another OSM snapshot',async()=>{
  await assert.rejects(()=>createWorld({canvas:{},manifest:{schemaVersion:1},buildingHeightEvidence:catalog(),
    buildingSourceSha256:'c'.repeat(64)}),/源数据版本不一致/);
});
