import test from 'node:test';
import assert from 'node:assert/strict';
import {createMapController} from '../src/app-map.mjs';

test('map retries after a failed load and shares the next request',async()=>{
  const data={bounds:{minX:-100,maxX:100,minZ:-50,maxZ:50}};
  let calls=0;
  const ui={
    $:()=>({getBoundingClientRect:()=>({width:800,height:500})}),
    mapView:{},visible:()=>false,appSuspended:true,
    async loadJson(path){
      assert.equal(path,'/data/map.json');
      if(++calls===1)throw Error('offline');
      return data;
    },
  };
  const map=createMapController(ui);
  await assert.rejects(map.ensureMap(),/offline/);
  await Promise.all([map.ensureMap(),map.ensureMap()]);
  assert.equal(calls,2);
  assert.equal(ui.mapData,data);
  assert.deepEqual(ui.mapView,{cx:0,cz:0,scale:3.4});
  assert.equal(map.focusUndergroundMap(null),false);
});
