import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {filterPlacesForVisit,streetLifePlacesForMap} from '../src/city-experience.mjs';
import {dockVehicleKind,findNearestSharedDock} from '../src/shared-dock-locator.mjs';

const catalog=JSON.parse(readFileSync(new URL('../data/street-life.json',import.meta.url),'utf8'));
const places=streetLifePlacesForMap(catalog);
const docks=catalog.spots.filter(s=>['bike-dock','scooter-dock'].includes(s.kind));
const from={x:0,z:0};

test('共享出行收录真实双车型，保留地图锚点、类别、坐标与能力',()=>{
  const hits=filterPlacesForVisit(places,'共享出行');
  assert.equal(hits.length,docks.length);
  assert.deepEqual(new Set(hits.map(p=>p.vehicleKind)),new Set(['shared-bike','shared-ebike']));
  for(const spot of docks){
    const p=hits.find(row=>row.id==='street:'+spot.id);
    assert.equal(p.streetAnchorId,spot.id);
    assert.equal(p.streetAnchor,true);
    assert.equal(p.mapCategory,'transit');
    assert.equal(p.category,'共享出行');
    assert.deepEqual(p.world,{x:spot.x,z:spot.z});
    assert.deepEqual(p.serviceCapabilities,['shared-ride']);
    assert.equal(p.vehicleKind,dockVehicleKind(spot.kind));
  }
  assert.equal(dockVehicleKind('tea'),null);
  assert.ok(filterPlacesForVisit(places,'收鱼').some(p=>p.serviceCapabilities.includes('fish-market')));
});

for(const [kind,vehicleKind,other,queries] of [
  ['bike-dock','shared-bike','scooter-dock',['单车','共享单车','自行车',' Bike ','bicycle','bike dock','shared bike','shared-bike']],
  ['scooter-dock','shared-ebike','bike-dock',['电单车','电动车','共享电动车','共享电单车','电动自行车','EBIKE','e-bike','electric bike','scooter','scooter dock','shared-ebike']],
]){
  test(vehicleKind+' 精确词隔离名称、区名与本地化别名的子串干扰',()=>{
    assert.equal(dockVehicleKind(kind),vehicleKind);
    const expected=docks.filter(s=>s.kind===kind).map(s=>s.id).sort();
    for(const q of queries){
      const hits=filterPlacesForVisit(places,q,'',from,()=>[q]);
      assert.deepEqual(hits.filter(p=>p.vehicleKind).map(p=>p.streetAnchorId).sort(),expected,q);
      assert.equal(filterPlacesForVisit(places,q,'不存在的区').length,0);
    }
    const minimal=streetLifePlacesForMap({spots:[
      {id:'wanted',interactionKind:kind,x:4,z:0},
      {id:'other',kind:other,label:queries[0],district:queries[0],x:0,z:0},
    ]});
    assert.deepEqual(filterPlacesForVisit(minimal,queries[0]).map(p=>p.id),['street:wanted']);
    assert.deepEqual(filterPlacesForVisit(minimal.slice(1),queries[0]),[]);
  });

  test(vehicleKind+' 异型近架不替代，目录到活动架按 ID 去重，缺型返回空',()=>{
    const near={id:'near',kind:other,x:1,z:0};
    const far={id:'far',kind,x:10,z:0};
    const locate=(activeDocks,catalogDocks)=>findNearestSharedDock({from,vehicleKind,activeDocks,catalogDocks,maxRadius:3});
    const result=locate([near],[far]);
    assert.equal(result.id,'far');
    assert.equal(result.source,'catalog');
    assert.equal(result.withinRadius,false);
    assert.equal(locate([near],[]),null);
    assert.equal(locate([near],[{...far,id:near.id}]),null);
    const loaded=locate([near,{...far,x:3}],[{...far,x:0}]);
    assert.equal(loaded.source,'active');
    assert.equal(loaded.distance,3);
    assert.equal(loaded.withinRadius,true);
    assert.equal(loaded.vehicleKind,vehicleKind);
  });
}

test('保留无筛选、旧车型字段和汽车定位，未知目标不回退',()=>{
  const catalogDocks=[{id:'legacy',sharedKind:'bicycle',x:1,z:0},{id:'car',rateKind:'shared-car',x:2,z:0}];
  const locate=vehicleKind=>findNearestSharedDock({from,catalogDocks,vehicleKind});
  assert.equal(locate().id,'legacy');
  assert.equal(locate('car').id,'car');
  assert.equal(locate('unknown'),null);
});
