import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeMapSearchText} from '../src/map-place-aliases.mjs';
import {registeredPlacesForMap,orderPlacesForVisit,productionPlaces,streetLifePlacesForMap} from '../src/city-experience.mjs';
import {SCENIC_COMPOUNDS,ensureScenicCompoundsLoaded,withCompoundPlaces} from '../src/scenic-compounds.mjs';
import {WUYI} from '../src/wuyi-data.mjs';
import {IFS_CIRCULATION} from '../src/wuyi-circulation-plan.mjs';
import {buildMetroSearchEntries} from '../src/metro-map-layer.mjs';
import {SURFACE_METRO_EXITS} from '../src/wuyi-metro-exits.mjs';
import {dealerMapPlaces,mapSearchResults} from '../src/app-map.mjs';
import catalog from '../data/pois.json' with {type:'json'};
import street from '../data/street-life.json' with {type:'json'};

const places=freeze([
  ...dealerMapPlaces,
  ...productionPlaces(withCompoundPlaces(catalog.records)),
  ...streetLifePlacesForMap(street,{fishMarketSpotId:'dufu-fishing'}),
  ...buildMetroSearchEntries(SURFACE_METRO_EXITS),
]);
const origin=places.find(p=>p.id==='cs-prd-70eee17876').world;

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

const search = (query, options={}) => mapSearchResults({places, scopedPlaces:places, origin, query, ...options});
function first(query, id, options) {
  const {results} = search(query, options);
  assert.equal(results[0]?.id, id, query);
  assert.equal(results.filter(p=>p.id===id).length, 1, query);
  return results[0];
}

const taiping = 'cs-prd-70eee17876';
for (const [id, ...queries] of [
  [taiping, '太平老街', '长沙太平老街', '太平古街'],
  ['cs-prd-713a4d0628', '坡子街美食街', '长沙坡子街'],
  ['cs-prd-7e7dbeef49', '岳麓山风景区', '岳麓山景区', '长沙岳麓山'],
  ['cs-prd-04272c9c79', '橘子洲景区', '橘子洲风景区', '橘洲', '橘子洲'],
  ['osm-node-3741318540', '橘洲头', '橘子洲头'],
  ['cs-a-2025-0231', '湖南省科技馆', '湖南科技馆', '省科技馆'],
  ['osm-node-10796263238', '米粉一条街', '长沙米粉一条街', '长沙米粉街'],
  ['cs-prd-5e5f29b166', '长沙烈士公园', '湖南烈士公园'],
  ['cs-prd-8fd28c3acb', '长沙杜甫江阁'],
  ['cs-a-2025-0023', '湘博', '湖南博物馆'],
]) {
  test('production landmark ranks first once: '+queries[0], ()=>{
    for (const query of queries) first(query,id);
  });
}

test('landmark prefixes outrank nearby services without broadening aliases', ()=>{
  const services=places.filter(p=>p.sourceKind==='street-life' && p.name.startsWith('太平街'));
  assert.ok(services.length>=4);
  assert.equal(first('太平',taiping).world,origin);
  first('　太平 老街　',taiping);
  first('太平老',taiping);
  first('省科','cs-a-2025-0231');
  assert.ok(!search('湘').results.some(p=>p.id==='cs-a-2025-0023'));
  assert.deepEqual(search('太平老街',{scopedPlaces:services}).results,[]);
  assert.ok(!search('长').results.some(p=>p.id===taiping));
  for (const query of ['太平老街不存在','坡子街美食街不存在','IFS不存在','贺龙体育场'])
    assert.deepEqual(search(query).results,[]);
});

test('only registered public scenes gain aliases, retaining representatives and names', async ()=>{
  await ensureScenicCompoundsLoaded();
  const square=Object.values(SCENIC_COMPOUNDS.sites).find(s=>s.id==='huangxing-central-square');
  const [x,z]=square.paths.find(p=>p.id==='north-public-approach').points[0].point;
  const podium=WUYI.features[IFS_CIRCULATION.buildingId];
  // Same source polygon representative as wuyi.subjectObjects, distinct from T1 and T2.
  const polygon=podium.polygon.slice(0,-1);
  const mean=i=>polygon.reduce((sum,p)=>sum+p[i],0)/polygon.length;
  const center={x:mean(0),z:mean(1)};
  const entrance=IFS_CIRCULATION.approaches[0].points.find(p=>p.supportRole==='exterior');
  const binding=(objectId,name,world)=>({objectId,name,renderedRoots:1,
    anchors:[{role:'entrance',public:true,world}]});
  const scenes=freeze(registeredPlacesForMap(places,[
    {...binding('osm:way/'+podium.id,podium.name,entrance),
      representatives:[{role:'representative',world:center}]},
    binding(square.objectId,square.name,{x,z}),
  ]));
  const options={places:scenes,scopedPlaces:scenes};
  for (const [id,name,world,queries] of [
    ['scene:osm:way/527545435',podium.name,center,['IFS','ifs','ＩＦＳ','国金中心','长沙国金中心','长沙IFS']],
    [square.poiId,square.name,{x,z},['黄兴步行街','黄兴路步行街','黄兴南路步行街']],
  ]) {
    for (const query of queries) {
      const match=first(query,id,options);
      assert.equal(match.name,name);
      assert.deepEqual(match.world,world);
      assert.equal(match,scenes.find(p=>p.id===id));
    }
  }
  for (const query of ['IFS','黄兴步行街']) assert.deepEqual(search(query).results,[]);
  assert.deepEqual(search('IFS不存在',options).results,[]);
});

test('district and scoped exclusions require explicit citywide expansion', ()=>{
  for (const options of [{district:'芙蓉区'},{scopedPlaces:places.filter(p=>p.id!==taiping)}]) {
    const local=search('太平老街',options);
    assert.deepEqual(local.results,[]);
    assert.ok(local.buttonLabel);
    first('太平老街',taiping,{...options,citywide:true});
  }
});

test('vehicle classification, localized word boundaries and empty search survive ranking', ()=>{
  for (const query of ['单车','bike']) {
    const docks=search(query).results.filter(p=>p.serviceCapabilities?.includes('shared-ride'));
    assert.ok(docks.length);
    assert.ok(docks.every(p=>p.vehicleKind==='shared-bike'));
  }
  assert.equal(normalizeMapSearchText('  ＯＬＤ Street  '),'old street');
  const seen=new Set();
  const localizedAliases=p=>{
    assert.ok(!seen.has(p));
    seen.add(p);
    return p.id===taiping ? ['Taiping Old Street'] : [];
  };
  const before=structuredClone(places);
  first('Taiping Old Street',taiping,{localizedAliases});
  assert.equal(seen.size,places.length);
  const empty=search('　',{localizedAliases}).results;
  assert.equal(empty.length,places.length);
  assert.equal(empty[0].world,origin);
  assert.deepEqual(places,before);
});

test('location precedes relevance, then service boost, distance and stable input order', ()=>{
  const rows=freeze([
    {id:'reference',name:'太平',world:null},
    {id:'street:a',name:'太平店',world:{x:1,z:0}},
    {id:'street:b',name:'太平铺',world:{x:1,z:0}},
    {id:'street:c',name:'太平摊',aliases:['太平'],world:{x:9,z:0}},
    {id:'street:d',name:'太平站',world:{x:0,z:0}},
    {id:'prefix',name:'太平街',world:{x:20,z:0}},
    {id:'alias',name:'别名',aliases:['太平'],world:{x:30,z:0}},
    {id:'exact',name:'太平',world:{x:40,z:0}},
  ]);
  assert.deepEqual(orderPlacesForVisit(rows,'太平',{x:0,z:0}).map(p=>p.id),
    ['exact','alias','prefix','street:c','street:d','street:a','street:b','reference']);
});
