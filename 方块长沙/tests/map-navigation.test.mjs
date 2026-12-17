import test from 'node:test';
import assert from 'node:assert/strict';
import {BREADCRUMB_LIMIT,createBreadcrumbTrail,mapProjection,visibleMapSegments} from '../src/map-navigation.mjs';
import {layoutMapPlaces,pickMapMarker,routeProgressText} from '../src/game-hud.mjs';

test('live route text follows the remaining distance, ETA and obstruction',()=>{
  assert.match(routeProgressText({remainingMeters:1510,estimatedSeconds:600,phase:'walking'}),/1\.5 公里 · 约 10 分钟/);
  assert.match(routeProgressText({remainingMeters:120,estimatedSeconds:75,phase:'walking'}),/120 米 · 约 2 分钟/);
  assert.match(routeProgressText({remainingMeters:0,estimatedSeconds:0,phase:'arrived'}),/已走完路线/);
  assert.match(routeProgressText({remainingMeters:120,estimatedSeconds:75,phase:'blocked',
    stopReason:{code:'route-level-mismatch',message:'楼层未接通。'}}),/楼层未接通。.*重新规划/);
  assert.match(routeProgressText({remainingMeters:120,estimatedSeconds:75,phase:'blocked',
    stopReason:{code:'vehicle-collision',message:'前方有车辆。'}}),/等车辆通过后继续/);
});

test('low-zoom places aggregate without swallowing selected or overlapping special markers',()=>{
  const places=[['a',80,80],['b',85,83],['selected',82,84],['outside',500,500]].map(([id,x,z])=>({id,world:{x,z}}));
  const special={rect:{x:74,y:75,width:16,height:16},stop:'metro'};
  const options={project:(x,z)=>[x,z],width:200,height:200,selectedId:'selected',protectedRects:[special.rect]};
  const [group]=layoutMapPlaces(places,{...options,scale:.02});
  assert.deepEqual(group.places.map(p=>p.id),['a','b']);
  assert.equal(pickMapMarker([group,special],82,82),special);
  assert.equal(pickMapMarker([group,special],group.rect.x+group.radius,group.rect.y+group.radius),group);
  assert.deepEqual(layoutMapPlaces(places,{...options,scale:.2}).map(m=>m.places.length),[1,1]);
});

test('breadcrumb sampling follows cumulative displacement, turns and the interval floor',()=>{
  const trail=createBreadcrumbTrail();
  trail.walk({x:0,z:0},{x:1,z:0},0);
  trail.walk({x:1,z:0},{x:2,z:0},100);
  trail.walk({x:2,z:0},{x:3,z:0},200);
  trail.walk({x:3,z:0},{x:3,z:1},399);
  assert.equal(trail.points().length,2);
  trail.walk({x:3,z:1},{x:3,z:2},400);
  assert.deepEqual(trail.points(),[
    {x:0,z:0,breakBefore:true},{x:3,z:0,breakBefore:false},{x:3,z:2,breakBefore:false},
  ]);
});

test('absolute map coordinates survive owner changes, while discontinuities break the polyline',()=>{
  const trail=createBreadcrumbTrail();
  for(let i=0;i<450;i++)trail.walk({x:1020+i*3,z:0},{x:1023+i*3,z:0},i*250);
  assert.equal(trail.points().length,BREADCRUMB_LIMIT);
  const prior=trail.points().at(-1);
  trail.breakSegment();
  trail.walk({x:9000,z:0},{x:9003,z:0},450*250);
  trail.walk({x:9003,z:0},{x:9006,z:0},451*250);
  assert.deepEqual(trail.points().at(-3),prior);
  assert.equal(trail.points().at(-2).breakBefore,true);
  assert.equal(visibleMapSegments(trail.points(),(x,z)=>[x,z],10000,100).length,398);
  trail.reset();
  assert.deepEqual(trail.points(),[]);
});

test('clipping returns only visible portions for both route drawing and metro labels',()=>{
  const project=mapProjection(0,0,1,10,10);
  const points=[{x:-20,z:0},{x:20,z:0},{x:3,z:3,breakBefore:true},{x:4,z:4}];
  assert.deepEqual(visibleMapSegments(points,project,10,10),[[[0,5],[10,5]],[[8,8],[9,9]]]);
});
