import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {WUYI_RETURN_CANDIDATE as draft, DELIVERY_INTERACTION_ROUTES, getDeliveryRoute,
  resolveDeliveryRouteForRun} from '../src/delivery-routes.mjs';
import {WUYI_PATHS, inPolygon, pathDistance} from '../src/wuyi-site.mjs';
import {inCentralCourt, LANDSCAPE_CORES} from '../src/wuyi-place.mjs';
import {isUndergroundOpening} from '../src/wuyi-underground.mjs';
import {sampleBaseTerrain} from '../src/world.mjs';

const read = file => JSON.parse(readFileSync(new URL('../data/'+file, import.meta.url)));
const chunks = ['-3_0','-3_-1'].map(key => {
  const c = read('chunks/'+key+'.json');
  return {...c,originX:c.ix*c.terrain.size,originZ:c.iz*c.terrain.size};
});
const tea = read('street-life.json').spots.find(s=>s.id==='wuyi-tea');
const end = resolveDeliveryRouteForRun('wuyi-walk-starter').checkpoints.at(-1);
const paths = draft.legs.map(leg=>WUYI_PATHS.find(p=>p.id===leg.pathId));
const line = draft.legs.flatMap(({from,to},i)=>{
  const sections = paths[i].sections.slice(Math.min(from,to),Math.max(from,to));
  const points = sections.flatMap((s,j)=>s.points.slice(j ? 1 : 0));
  return from>to ? points.reverse() : points;
});
line.push([draft.handoff.x,draft.handoff.z]);

function* samples(points) {
  yield points[0];
  for(let i=1;i<points.length;i++){
    const [x,z]=points[i-1], [u,v]=points[i];
    const n=Math.ceil(Math.hypot(u-x,v-z)/.25);
    for(let j=1;j<=n;j++) yield [x+(u-x)*j/n,z+(v-z)*j/n];
  }
}

test('五一返程候选沿地面步道绕开建筑、景观实体、水面与地下开口，交件点在茶亭外',t=>{
  const polygons = [...chunks.flatMap(c=>[...c.buildings,...c.water]),...Object.values(LANDSCAPE_CORES)];
  let previous, length=0;
  for(const [x,z] of samples(line)){
    assert.ok(paths.some(p=>pathDistance(x,z,p)<=p.width/2)||inCentralCourt(x,z),[x,z].join());
    assert.ok(!isUndergroundOpening(x,z));
    assert.ok(!polygons.some(b=>inPolygon(x,z,b.polygon)),[x,z].join());
    const y=sampleBaseTerrain(chunks[z<0?1:0],x,z);
    assert.ok(Number.isFinite(y));
    if(previous) length+=Math.hypot(x-previous.x,y-previous.y,z-previous.z);
    previous={x,y,z};
  }
  const d=Math.hypot(tea.x-draft.handoff.x,tea.z-draft.handoff.z);
  assert.ok(inCentralCourt(draft.handoff.x,draft.handoff.z));
  assert.ok(d>Math.hypot(tea.width,tea.depth)/2 && d<5);
  t.diagnostic(`地形折线估长 ${length.toFixed(1)} m，茶亭中心距 ${d.toFixed(1)} m`);
});

test('原交单点仍在路网交点，直达穿楼，不能将候选误报为可接单',t=>{
  for(const id of ['308723459','185140666']){
    const road=chunks[0].roads.find(r=>r.id===id);
    assert.ok(road.points.some(([x,,z])=>Math.hypot(end.x-x,end.z-z)<.01));
  }
  const building=chunks[0].buildings.find(b=>String(b.id)==='1545897829');
  assert.ok([...samples([[end.x,end.z],[tea.x,tea.z]])].some(([x,z])=>inPolygon(x,z,building.polygon)));
  const gap=Math.hypot(end.x-line[0][0],end.z-line[0][1]);
  assert.ok(gap>end.radius);
  assert.equal(getDeliveryRoute(draft.routeId),null);
  assert.ok(!DELIVERY_INTERACTION_ROUTES.some(r=>r.routeId===draft.routeId));
  t.diagnostic(`原交单点至候选起点直距 ${gap.toFixed(1)} m，未证明可安全过街`);
});
