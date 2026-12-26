import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {computePoiFocusView,drawNearbyPoiDirection} from '../src/app-map.mjs';
import {mapProjection} from '../src/map-navigation.mjs';
import {hasMapPosition} from '../src/city-experience.mjs';

const src=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
const player={x:123,z:-456};
test('both true positions stay in view across aspect ratios and city distances',()=>{
  for(const [width,height] of [[390,180],[320,640],[1280,720]]){
    for(const meters of [0,7,50,500,80000]){
      for(const [ux,uz] of [[1,0],[0,-1],[-.6,.8]]){
        const target={x:player.x+ux*meters,z:player.z+uz*meters};
        const {cx,cz,scale}=computePoiFocusView(player,target,{width,height});
        const project=mapProjection(cx,cz,scale,width,height);
        for(const {x,z} of [target,player]){
          const [a,b]=project(x,z);
          assert.ok(a>=.159*width&&a<=.841*width&&b>=.159*height&&b<=.841*height);
        }
        assert.ok(scale>=.0002&&scale<=3);
        if(meters<=7)assert.equal(scale,3);
        if(meters===500)assert.ok(scale<3);
      }
    }
  }
  assert.equal(computePoiFocusView(player,{x:1e10,z:0},{width:320,height:180}).scale,.0002);
  for(const rect of [null,{width:0,height:10},{width:10,height:0},{width:NaN,height:10}]){
    assert.equal(computePoiFocusView(player,player,rect),null);
  }
  assert.equal(computePoiFocusView(player,{}, {width:50,height:50}),null);
});

test('user selection reads once before rendering, preserves dragged, underground, unlocated and scenic views',()=>{
  const events=[],mapView={},rect={width:390,height:200};
  const ctx={mapView,mapController:{computePoiFocusView},MAP_MIN_SCALE:.0002,MAP_MAX_SCALE:3,
    selectedPoi:null,hasMapPosition,world:{getMapPose:()=>player,getScenicRoutes:()=>[],getWuyiUndergroundMap:()=>null},
    $:()=>({getBoundingClientRect(){events.push('read');return rect;}})};
  // Exercise both entry points up to the first render side effect. v071 covers the complete scenic renderer.
  const start=src.indexOf('function selectPoiFromUser(');
  const stop=src.indexOf('  quickTravelRequest?.abort()',start);
  runInNewContext(src.slice(start,stop)+' } selectedPoi=p; render(); }',Object.assign(ctx,{render:()=>events.push('render')}));
  const point={id:'a',world:{x:130,z:-456}};
  ctx.selectPoiFromUser(point);
  assert.deepEqual(events,['read','render']);assert.deepEqual(mapView,{cx:126.5,cz:-456,scale:3});
  mapView.cx=999;events.length=0;ctx.selectPoi(point);ctx.selectPoiFromUser(point);
  assert.deepEqual(events,['render','render']);assert.equal(mapView.cx,999);
  ctx.selectPoiFromUser({id:'missing'});assert.equal(mapView.cx,999);
  ctx.world.getWuyiUndergroundMap=()=>({level:'B1',passages:[{}]});
  ctx.selectPoiFromUser(point);assert.equal(mapView.cx,999);
  ctx.world.getWuyiUndergroundMap=()=>null;ctx.world.getScenicRoutes=()=>[{poiId:'tour',objectId:'route'}];
  ctx.selectPoiFromUser({...point,id:'tour'});assert.equal(mapView.cx,999);
  events.length=0;ctx.selectPoiFromUser({id:'other',world:{x:623,z:-456}},rect);
  assert.deepEqual(events,['render']);assert.equal(mapView.cx,373);assert.ok(mapView.scale<1);
});

test('all explicit selection sites use the wrapper and automatic redraw stays separate',()=>{
  for(const call of ['btn.onclick=()=>selectPoiFromUser(p)','row.onclick=()=>selectPoiFromUser(p)',
    'button.onclick=()=>selectPoiFromUser(child)','selectPoiFromUser(marker.place,rect)','selectPoiFromUser(marker.places[0],rect)']){
    assert.ok(src.includes(call),call);
  }
  assert.ok(src.includes('selectPoi(selectedPoi)'));
});

test('7 m arrow follows the true bearing, coincident target uses a ring with no invented bearing',()=>{
  const events=[];
  const c=new Proxy({},{get:(_,name)=>(...args)=>events.push([name,...args])});
  drawNearbyPoiDirection(c,100,80,0,-7,3);
  assert.ok(events.some(([op,a])=>op==='rotate'&&a===-Math.PI/2));
  assert.ok(events.some(([op,x,y])=>op==='lineTo'&&x===21&&y===0));
  events.length=0;drawNearbyPoiDirection(c,100,80,0,0,3);
  assert.ok(events.some(([op])=>op==='arc'));assert.ok(!events.some(([op])=>op==='rotate'));
  events.length=0;drawNearbyPoiDirection(c,100,80,500,0,.1);assert.deepEqual(events,[]);
});
