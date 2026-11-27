import test from 'node:test';
import assert from 'node:assert/strict';
import {filterAlbumPhotos,getAlbumFacets} from '../src/photo-album.mjs';

const landmark={name:'天心阁',poiIds:['tianxin'],visibleSamples:1};
const group=[{id:'player',visibleSamples:2},{id:'npc-1',visibleSamples:3}];

test('历史照片默认归类，地标和合影独立核验画面证据',()=>{
  assert.deepEqual(getAlbumFacets({place:'附近景点',poiId:'poi'}),{
    landmark:false,group:false,time:'day',weather:'clear',filter:'none',
  });
  assert.equal(getAlbumFacets({visibleSubjects:[{...landmark,visibleSamples:0}]}).landmark,false);
  assert.equal(getAlbumFacets({visibleSubjects:[{...landmark,poiIds:[],name:' '}]}).landmark,false);
  assert.equal(getAlbumFacets({visiblePeople:[group[0],{...group[1],visibleSamples:1}]}).group,false);
  assert.equal(getAlbumFacets({visiblePeople:[group[1],{id:'npc-2',visibleSamples:3}]}).group,false);
  assert.equal(getAlbumFacets({visibleSubjects:[{...landmark,poiIds:[],poiId:'poi'}]}).landmark,true);
});

test('四维使用 AND 组合，照片可同时命中地标和合影，倒序返回且不修改输入',()=>{
  const common={time:'night',weather:'rain',filter:'night-neon',visibleSubjects:[landmark],visiblePeople:group};
  const older={...common,createdAt:'2026-02-01'};
  const legacy={createdAt:'2026-03-01'};
  const newest={...common,createdAt:'2026-04-01'};
  const items=Object.freeze([older,legacy,newest]);
  const filters={type:'landmark',time:'night',weather:'rain',filter:'night-neon'};
  assert.deepEqual(filterAlbumPhotos(items,filters),[newest,older]);
  assert.deepEqual(filterAlbumPhotos(items,{...filters,type:'group'}),[newest,older]);
  assert.deepEqual(filterAlbumPhotos(items,{...filters,weather:'mist'}),[]);
  assert.deepEqual(filterAlbumPhotos(items,{...filters,time:'sunset'}),[]);
  assert.deepEqual(filterAlbumPhotos(items,{...filters,filter:'changsha-film'}),[]);
  assert.deepEqual(filterAlbumPhotos(items,{weather:'clear',filter:'none'}),[legacy]);
  assert.deepEqual(filterAlbumPhotos(items),[newest,legacy,older]);
});
