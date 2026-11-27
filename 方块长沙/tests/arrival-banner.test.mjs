import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileDistrictBoundaries,createArrivalBannerTracker,districtAt} from '../src/arrival-banner.mjs';
import {toWorld} from '../src/geo.mjs';

const square=(x,y,n)=>[[x,y],[x+n,y],[x+n,y+n],[x,y+n],[x,y]];
const feature=(name,type,coordinates)=>({properties:{name},geometry:{type,coordinates}});

test('real nine districts compile, with holes, detached polygons, shared edges and gaps resolved',()=>{
  const file=JSON.parse(readFileSync(new URL('../data/district-boundaries.geojson',import.meta.url)));
  assert.equal(compileDistrictBoundaries(file).length,9);
  const origin={lon:0,lat:0},districts=compileDistrictBoundaries({features:[
    feature('A','Polygon',[square(0,0,4),square(1,1,1)]),
    feature('B','MultiPolygon',[[square(4,0,4)],[square(8,8,1)]])
  ]},origin);
  const at=(x,y)=>districtAt(toWorld(x,y,origin),districts)?.name??null;
  assert.equal(at(.5,.5),'A');assert.equal(at(1.5,1.5),null);
  assert.equal(at(1,1.5),null);assert.equal(at(4,2),null);
  assert.equal(at(5,1),'B');assert.equal(at(8.5,8.5),'B');assert.equal(at(5,7),null);
});

const a={id:'a',name:'甲区'},b={id:'b',name:'乙区'},c={id:'c',name:'丙区'};
test('baseline, continuous confirmation, display time, cooldown and re-entry',()=>{
  const {update}=createArrivalBannerTracker(),u=(now,district)=>update({now,district});
  assert.equal(u(0,a),null);assert.equal(u(500,b),null);
  assert.equal(u(1000,a),null);assert.equal(u(1500,b),null);
  assert.equal(u(2999,b),null);assert.deepEqual(u(3000,b),{kind:'district',...b});
  assert.equal(u(5599,b).id,'b');assert.equal(u(5600,b),null);
  u(5700,c);assert.equal(u(7200,c),null);
  u(7500,a);assert.equal(u(9000,a).id,'a');
});

test('discovery wins simultaneous events, and hidden or reset state never queues them',()=>{
  const tracker=createArrivalBannerTracker(),{update}=tracker;
  update({now:0,district:a});update({now:500,district:b});
  const visit={id:'poi',name:'景点'};
  assert.deepEqual(update({now:2000,district:b,newDiscoveries:[visit]}),{kind:'discovery',...visit});
  assert.equal(update({now:2050,visible:false,newDiscoveries:[visit]}),null);
  assert.equal(update({now:3000,district:a}),null);
  assert.equal(update({now:4500,district:a}),null);
  tracker.reset();assert.equal(update({now:8000,district:c}),null);
});
