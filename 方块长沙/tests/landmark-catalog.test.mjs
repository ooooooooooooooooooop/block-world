import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {withCompoundPlaces,SCENIC_COMPOUNDS} from '../src/scenic-compounds.mjs';
import {SCENIC_DATA} from '../src/scenic-data.mjs';
import {createPlaceBindings,poiObjectId} from '../src/place-bindings.mjs';
import {createCityExperience,productionPlaces,registeredPlacesForMap} from '../src/city-experience.mjs';
import {resolvePoiGuideChapters} from '../src/audio-guide-v2.mjs';

const data=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url)));
const records=data('pois').records;
const places=productionPlaces(withCompoundPlaces(records));
const zh=data('audio-guides-v2'),en=data('audio-guides-en');
const guides=id=>resolvePoiGuideChapters(zh,null,id,en);
function assertAsset(path){
  assert.match(path,/^assets\//);
  assert.ok(existsSync(new URL('../'+path,import.meta.url)),path);
}

test('启动地点都有叙事，每个有坐标的地点都有双语导览与到访目标',()=>{
  const narratives=data('poi-narratives').byId,experience=createCityExperience(places);
  const ids=new Set();
  for(const p of places){
    assert.ok(!ids.has(p.id),p.id);
    ids.add(p.id);
    assert.ok(narratives[p.id]?.detail,p.name);
    if(!p.world)continue;
    assert.equal(experience.get('visit:'+p.id)?.objectId,poiObjectId(p));
    const chapters=guides(p.id);
    for(const chapter of ['primary','en'])assert.ok(chapters.some(c=>c.chapter===chapter),p.name);
    for(const {entry} of chapters)assertAsset(entry.audioPath);
  }
  const visuals=data('poi-visuals');
  for(const asset of [...visuals.stamps,...visuals.postcards])assertAsset(asset.path);
});

test('公共入口地图键和旧存档键均指向实际到访键',()=>{
  const objectId='osm:way/1094105672',poiId='osm-way-1094105672',world={x:1,y:0,z:2};
  const b=createPlaceBindings();
  b.register({objectId,poiIds:[poiId],name:'T当代艺术中心'},{},{owner:'tile',anchors:[
    {id:'door',role:'entrance',public:true,world,connectionId:'path'}
  ]});
  const [p]=registeredPlacesForMap([],b.evidence());
  const target=b.publicDestinations(world),arrivals=b.arrivals(world,{canReach:()=>true});
  for(const key of [p.id,poiId]){
    const saved={trackedTarget:'visit:'+key,discoveries:{[arrivals[0].poiId]:{}}};
    const restored=createCityExperience().tracked(saved,{visitTargets:target});
    assert.equal(restored.poiId,poiId);
    assert.equal(restored.done,true);
    const registered=createCityExperience([p]).tracked(saved);
    assert.equal(registered.id,'visit:'+poiId);
  }
});

test('只有场景对象 ID 的公共入口也能留下对应足迹',()=>{
  const b=createPlaceBindings(),objectId='site:test',world={x:0,y:0,z:0};
  b.register({objectId,name:'场景地点'},{},{owner:'tile',anchors:[
    {id:'door',role:'entrance',public:true,world,connectionId:'path'}
  ]});
  const [p]=registeredPlacesForMap([],b.evidence());
  const [arrival]=b.arrivals(world,{canReach:()=>true});
  assert.equal(arrival.poiId,p.id);
  const experience=createCityExperience(),goal=experience.registerPlace(p);
  assert.equal(goal.poiId,arrival.poiId);
  assert.ok(experience.tracked({trackedTarget:goal.id,discoveries:{[arrival.poiId]:arrival}}).done);
  assert.equal(b.publicDestinations(world)[p.id].objectId,objectId);
});

test('共享对象保留台账名和局部场景名',()=>{
  const bindings=createPlaceBindings(places);
  const scenes=[...SCENIC_COMPOUNDS.sites,...SCENIC_DATA.areas];
  for(const id of ['summit-gallery','summit-cable-station','lushan-courts','yunlu-courts','yanghu-wetland','hunan-botanical']){
    const scene=scenes.find(s=>s.id===id),poi=places.find(p=>poiObjectId(p)===scene.objectId);
    bindings.register(scene,{},{owner:id});
    const bound=bindings.get(poi.id);
    assert.equal(bound.name,poi.name);
    assert.equal(bound.sceneName,scene.name);
  }
});

test('台账外地点卡选用同一站点的中英文导览，多站点按站点键排序',()=>{
  const ids=new Set(records.map(p=>p.id));
  const stops=Object.values(zh.stopsById).filter(s=>s.poiId&&!ids.has(s.poiId));
  assert.ok(stops.length>=10);
  assert.ok(new Set(stops.map(s=>s.poiId)).size>=9);
  for(const stop of stops){
    const expected=stops.filter(s=>s.poiId===stop.poiId).map(s=>s.id).sort()[0];
    const chapters=guides(stop.poiId);
    assert.deepEqual(chapters.map(c=>c.chapter),['stop','en-stop']);
    for(const {entry} of chapters){assert.equal(entry.stopKey,expected);assertAsset(entry.audioPath);}
  }
  assert.equal(guides('scene:osm:way/1094105672')[0].entry.stopKey,'houhu-art-park:art-centre');
});

