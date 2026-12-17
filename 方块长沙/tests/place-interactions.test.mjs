import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createWorld,segmentHitsFurniture} from '../src/world.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {actorReachability} from '../src/actor-interaction.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createModelLibrary} from '../src/model-assets.mjs';
import {createSeatOccupancy,findPlaceInteraction,loadedInteractionPlaces,nearbyPlaceDestinations} from '../src/place-interactions.mjs';
import {decorateSurfaceMetroExits} from '../src/wuyi-metro-render.mjs';
import {SURFACE_METRO_EXITS} from '../src/wuyi-metro-exits.mjs';
import {COURT_TRANSIT} from '../src/wuyi-transit.mjs';
import {resolveEnvironmentObject} from '../src/environment-objects.mjs';
import {representativeDialogue,representativePlaceAt} from '../src/npc-dialogue.mjs';
import {ITINERARIES} from '../src/itineraries.mjs';

const p=(x=0,y=0,z=0)=>({x,y,z});
const options={bodyRadius:.5,standingAt:anchor=>({y:anchor.y})};
const representativeIds=new Map([
  ['cs-prd-8fd28c3acb','dufu-pavilion'],['cs-prd-4612f9c845','yuelu-academy'],
  ['scene:osm:way/1382705167','gongji-tower'],['scene:osm:way/1559407355','jiangshen-temple'],
  ['cs-a-2025-0023','hunan-museum'],['osm-way-466202947','changsha-museum'],
  ['cs-prd-65a73941e5','orange-isle'],
  ['cs-prd-4bedd46839','aiwan-pavilion'],['cs-prd-ea5ea0dc05','kaifu-temple'],
]);
const approachSoundIds=new Map([
  ['yanghu-egret-tower:source-front-approach','egret-tower'],
  ['qiatongxue-square:native-street-approach','qiatongxue-square'],
  ['huangxing-central-square:north-public-approach','huangxing-square'],
  ['botanical-north-gate:north-public-entry','botanical-north'],
  ['botanical-tianjiyuan:greenhouse-public-entry','botanical-greenhouse'],
  ['botanical-west-approach:west-public-entry','botanical-west'],
  ['meixi-ocean-park:public-entry','meixi-ocean-park'],
  ['meixi-city-island:public-entry','meixi-city-island'],
  ['festival-changsha-star:native-east-entry','meixi-festival-star'],
  ['festival-diamond-palace:front-steps','meixi-festival-diamond'],
  ['festival-white-beach:native-entrance','meixi-festival-beach'],
  ['taohualing-north-precinct:valley-boardwalk','taohualing'],
  ['hunan-geological-museum:eastern-public-approach','hunan-geological-museum'],
  ['houhu-t-art:hall-exterior','houhu-art-centre'],
  ['houhu-cloud-bridge:island-landing','houhu-cloud-bridge'],
]);
const passportSoundIds=[
  ['gongji-tower','jiangshen-temple','isle-customs','isle-entry','isle-mobil','orange-isle',
    'isle-tang','isle-exhibition','isle-heritage','orange-isle','isle-wangjiang'],
  ['yuelu-academy','fengyu-garden','academy-museum','aiwan-pavilion','lushan-temple'],
  ['yanghu-wetland','yanghu-wetland','egret-tower','yanghu-east-bridge','yanghu-lake-bridge'],
  ['houhu-art-park','houhu-art-centre','houhu-art-park','houhu-cloud-bridge','houhu-cloud-bridge'],
  ['chaozong-street','taiping-street','jia-yi-residence','pozi-street','duzheng-street','tianxin-pavilion'],
  ['shipping-office','dufu-pavilion','xiangjiang-waterfront','orange-isle'],
  ['yanghu-wetland','xie-zilong-gallery','li-zijian-museum','houhu-art-park'],
  ['hunan-museum','orange-isle','yuelu-academy'],
];

test('four representative NPC greetings use their public anchor height and time',()=>{
  const anchors=['wuyi-square','dufu-pavilion','orange-isle','yuelu-academy'].map((placeId,i)=>({...p(i*500,60,0),placeId}));
  for(const anchor of anchors){
    const {placeId}=anchor,match=representativePlaceAt(anchor,anchors);
    assert.deepEqual(match,{placeId,weight:1});
    const day=representativeDialogue(match,'day'),night=representativeDialogue(match,'night');
    assert.equal(day.time,'day');assert.equal(night.time,'night');
    assert.equal(day.placeId,placeId);assert.equal(night.placeId,placeId);
    assert.notEqual(day.line,night.line);
    for(const {line} of [day,night]){
      assert.match(line,/\p{Script=Han}/u);
      assert.doesNotMatch(line,/[?\uFFFD]/u);
    }
    for(const y of [59,61,52,68,undefined]){
      const offLevel=representativePlaceAt({...anchor,y},anchors);
      assert.equal(offLevel.weight,0);
      assert.equal(representativeDialogue(offLevel,'day'),null);
    }
  }
});
const stage6Entrances=[
  ['landmark-yanghu-egret-tower','osm:way/1014491356','yanghu-egret-tower:source-front-approach',-1,'-8_7','洋湖白鹭塔导览'],
  ['scene:amap:B0JGBU77AI','amap:B0JGBU77AI','qiatongxue-square:native-street-approach',-1,'-4_3','恰同学少年广场导览'],
  ['scene:amap:B0FFHJ43SA','amap:B0FFHJ43SA','huangxing-central-square:north-public-approach',0,'-3_0','黄兴路步行街中心广场导览'],
  ['scene:amap:B0FFF65RS3','amap:B0FFF65RS3','botanical-north-gate:north-public-entry',-1,'2_9','湖南省植物园导览'],
  ['scene:osm:relation/14336137','osm:relation/14336137','botanical-tianjiyuan:greenhouse-public-entry',-1,'2_9','天际苑科研展览温室导览'],
  ['scene:amap:B0FFF65RS3','osm:way/1077033068','botanical-west-approach:west-public-entry',-1,'1_10','湖南省植物园导览'],
  ['scene:amap:B0IAFC8XTG','amap:B0IAFC8XTG','meixi-ocean-park:public-entry',-1,'-14_-1','梅溪海洋公园导览'],
  ['osm-way-1277896393','osm:way/1277896393','meixi-city-island:public-entry',-1,'-12_1','梅溪湖城市岛导览'],
  ['scene:osm:way/1350613155','osm:way/1350613155','festival-changsha-star:native-east-entry',-1,'-10_0','长沙之星导览'],
  ['scene:osm:way/1350613156','osm:way/1350613156','festival-diamond-palace:front-steps',-1,'-10_0','钻石宫导览'],
  ['scene:osm:way/1350621387','osm:way/1350621387','festival-white-beach:native-entrance',-1,'-10_0','白沙滩导览'],
  ['scene:amap:B0FFF0JR5S','amap:B0FFF0JR5S','taohualing-north-precinct:valley-boardwalk',-1,'-11_2','桃花岭景区山谷栈道导览'],
  ['osm-way-492256966','osm:way/492256966','hunan-geological-museum:eastern-public-approach',-1,'-3_9','湖南省地质博物馆导览'],
];
const houhuEntrances=[
  ['osm-way-1094105672','osm:way/1094105672','houhu-t-art:hall-exterior',-1,'-6_3','T当代艺术中心导览'],
  ['scene:osm:way/1094105676','osm:way/1094105676','houhu-cloud-bridge:island-landing',-1,'-6_3','云裳桥导览'],
];

test('assembled landmark entrances expose the E guide only within physical reach',async t=>{
  const file=path=>new URL('../'+path.replace(/^\//,''),import.meta.url);
  const read=path=>JSON.parse(readFileSync(file(path)));
  t.mock.method(globalThis,'fetch',async path=>new Response(readFileSync(file(String(path)))));
  const gradient={addColorStop(){}};
  const drawing=new Proxy({measureText:text=>({width:text.length*10})},{get:(o,k)=>o[k]??(()=>gradient)});
  const document=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{if(document)globalThis.document=document;else delete globalThis.document;});
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  let scene;
  const rendererFactory=()=>({
    shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    render(root){if(root.getObjectByName('block-person-player'))scene=root;},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
  });
  const catalog=read('assets/models/landmarks/catalog.json');
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:()=>createModelLibrary(catalog,{
    load:url=>{
      const data=readFileSync(file(url));
      return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    },
  })});
  const manifest=read('data/world-manifest.json'),pois=read('data/pois.json').records;
  const notices=[];
  const world=await createWorld({canvas,rendererFactory,sourceModelFactory,manifest,pois,onNotice:message=>notices.push(message),
    buildingHeightEvidence:read('data/building-height-evidence.json'),
    buildingSourceSha256:read('data/building-assets.json').sourceSha256,
    buildingExteriorCatalog:read('data/building-exteriors.json'),
    publicAreas:read('data/public-areas.json'),environmentObjects:read('data/environment-objects.json')});
  t.after(world.dispose);
  world.render();
  assert.equal(world.getAmbience().place.placeId,'wuyi-square');
  const testedAnchors=[];
  function renderBudget(){
    world.render();
    let batches=0,pointLights=0;
    scene.traverseVisible(object=>{
      if(object.isPointLight)pointLights++;
      if(object.isMesh&&object.material.visible!==false)
        batches+=Array.isArray(object.material)?object.geometry.groups.length:1;
    });
    return {batches,pointLights};
  }
  function checkSound(point,placeId,source){
    const checkBudget=['wuyi-square','egret-tower','yuelu-academy'].includes(placeId);
    const before=checkBudget?renderBudget():null;
    const match=world.getAmbience().place;
    assert.equal(match.placeId,placeId,source);
    assert.ok(match.weight>.95,source);
    const day=representativeDialogue(match,'day'),night=representativeDialogue(match,'night');
    assert.notEqual(day.line,night.line,source);
    for(const dialogue of [day,night]){
      assert.equal(dialogue.placeId,placeId,source);
      assert.match(dialogue.line,/\p{Script=Han}/u,source);
      assert.doesNotMatch(dialogue.label+dialogue.line,/[?\uFFFD]|招牌|专卖店/u,source);
    }
    testedAnchors.push({x:point.x,y:point.y,z:point.z,placeId,source});
    if(checkBudget)assert.deepEqual(renderBudget(),before,source);
  }
  checkSound(world.getState(),'wuyi-square','五一广场');
  const plaza=world.getState(),underground=world.getWuyiUndergroundMap();
  assert.equal(underground.level,null);
  assert.equal(await world.planWuyiReturnToSurface(),null);
  assert.deepEqual(underground.passages.map(p=>p.id).sort(),COURT_TRANSIT.rooms.map(r=>r.id).sort());
  assert.deepEqual(underground.exits.map(e=>e.id).sort(),['6C','6D']);
  underground.passages[0].polygon[0][0]=0;
  assert.notEqual(world.getWuyiUndergroundMap().passages[0].polygon[0][0],0);
  for(const {id,points} of underground.passages){
    const point=points[Math.floor(points.length/2)];
    assert.equal(await world.restore(point),true,id);
    assert.equal(world.getWuyiUndergroundMap().level,'underground',id);
    const guide=world.getPlaceInteractionCandidate()?.place;
    assert.equal(guide?.id,id);
    assert.equal(guide.estimated,true);
    assert.match(guide.description,/估算重建，乘车区域与站台未建/);
    assert.deepEqual(guide.exits,{'6C':'下沉庭院','6D':'商业 G2'});
    assert.equal(world.getAmbience().profile,'wuyi-underground');
    assert.equal(world.getAmbience().mix.road,0);
    const route=await world.planWuyiReturnToSurface();
    assert.ok(route?.reachable,id);
    assert.ok(route.target.y>point.y+2,id);
    const exit=underground.exits.find(e=>e.id==='6C').point;
    assert.ok(route.points.some(p=>Math.hypot(p.x-exit.x,p.z-exit.z)<.01),id);
    for(let i=1;i<route.points.length;i++)assert.ok(world.traceWalk(route.points[i-1],route.points[i],{body:true}).allowed,id);
  }
  const upper=underground.passages.find(p=>p.id==='wuyi-portal-6D').points[0];
  assert.equal(await world.restore({...upper,y:upper.y+6.4}),true);
  assert.ok(world.getState().y-upper.y>=2);
  assert.notEqual(world.getPlaceInteractionCandidate()?.place.kind,'foyer');
  assert.equal(world.getAmbience().profile,undefined);
  const hallRoof=underground.passages.find(p=>p.id==='wuyi-station-ne').points[3];
  assert.equal(await world.restore({...hallRoof,y:hallRoof.y+6.4}),true);
  assert.ok(world.getState().y-hallRoof.y>=2);
  assert.equal(world.getWuyiUndergroundMap().level,null);
  assert.equal(await world.planWuyiReturnToSurface(),null);
  assert.notEqual(world.getPlaceInteractionCandidate()?.place.kind,'foyer');
  assert.equal(world.getAmbience().profile,undefined);
  const lowerCourt=world.getWalkConnectionEvidence().records.find(r=>r.id==='wuyi-sunken-commercial').points.at(-1);
  assert.equal(await world.restore(lowerCourt),true);
  assert.equal(world.getWuyiUndergroundMap().level,'sunken');
  assert.equal((await world.planWuyiReturnToSurface())?.stairId,'north-commercial-stair');
  assert.equal(await world.restore(plaza),true);
  let academyAnchor;
  const cases=[
    ['cs-prd-8fd28c3acb','osm:way/1304229071','dufu-pavilion:north-gallery-entry',-1],
    ['cs-prd-8fd28c3acb','osm:way/1304229071','dufu-pavilion:south-pavilion-entry',-1],
    ['cs-a-2025-0023','osm:way/269856520','hunan-museum:entry',0],
    ['osm-way-466202947','osm:way/466202947','changsha-museum:entry',0],
    ['cs-prd-4612f9c845','osm:way/272516791','academy-axis:axis-tour',0,'-7_1'],
    ['cs-prd-ea5ea0dc05','osm:way/448727040','kaifu-temple:street-gate',0,'-3_-4'],
    ['scene:osm:way/1382705167','osm:way/1382705167','isle-gongji:entry',0,'-5_-1'],
    ['scene:osm:way/1559407355','osm:way/1559407355','isle-jiangshen:entry',0,'-4_-1'],
    ['cs-prd-65a73941e5','osm:way/1165042478','orange-isle:sculpture:arrival',-1,'-5_3','public-approach'],
    ['cs-prd-4bedd46839','osm:node/4394591392','aiwan-pavilion:entry-route',0,'-7_1'],
  ];
  for(const [id,objectId,pathId,end,owner,kind,title] of [...cases,...[...stage6Entrances,...houhuEntrances].map(
    ([id,objectId,pathId,end,owner,title])=>[id,objectId,pathId,end,owner,undefined,title],
  )]){
    const {x,z}=owner?{x:(Number(owner.split('_')[0])+.5)*manifest.chunkSize,
      z:(Number(owner.split('_')[1])+.5)*manifest.chunkSize}:pois.find(poi=>poi.id===id).world;
    await world.restore({x,z});
    const records=world.getWalkConnectionEvidence().records.filter(r=>kind?r.kind===kind:r.objectId===objectId);
    const path=records.find(r=>r.id===pathId);
    assert.ok(path,JSON.stringify({pathId,ids:records.map(r=>r.id),notices}));
    if(owner)assert.equal(path.owner,owner,pathId);
    if(kind){
      assert.equal(path.objectId,'osm:relation/16734077');
      assert.ok(world.getScenicEvidence().some(a=>a.areaId==='orange-isle'&&a.stopId==='sculpture'&&a.public));
    }else assert.equal(path.anchorRole,'entrance',pathId);
    if(title){
      const visited=new Set([owner]);
      for(const point of path.points){
        const tile=[point.x,point.z].map(n=>Math.floor(n/manifest.chunkSize)).join('_');
        if(visited.has(tile))continue;
        assert.equal(await world.restore(point),true,pathId+' '+tile);
        visited.add(tile);
      }
    }
    const point=path.points.at(end);
    if(pathId==='kaifu-temple:street-gate')assert.equal(Math.floor(point.z/manifest.chunkSize),-3);
    assert.equal(await world.restore(point),true,pathId);
    const soundId=approachSoundIds.get(pathId)??representativeIds.get(id);
    assert.ok(soundId,pathId);
    checkSound(world.getState(),soundId,pathId);
    if(representativeIds.has(id)){
      const place=world.getAmbience().place;
      assert.equal(place.placeId,representativeIds.get(id),pathId);
      assert.ok(place.weight>.95,pathId);
      if(place.placeId==='yuelu-academy')academyAnchor={...point,placeId:place.placeId};
      if(['aiwan-pavilion','kaifu-temple'].includes(place.placeId)){
        const anchor={...point,placeId:place.placeId};
        const anchors=place.placeId==='aiwan-pavilion'?[academyAnchor,anchor]:[anchor];
        const lines=['day','night'].map(time=>{
          const dialogue=representativeDialogue(representativePlaceAt(anchor,anchors),time);
          assert.equal(dialogue.placeId,place.placeId);
          assert.equal(dialogue.time,time);
          assert.match(dialogue.line,place.placeId==='aiwan-pavilion'?/岳麓书院.*步径/u:/山门.*(?:老城|滨江)/u);
          assert.doesNotMatch(dialogue.line,/[?\uFFFD]/u);
          return dialogue.line;
        });
        assert.notEqual(...lines);
        for(const delta of [-8,-.91,.91,8]){
          const offLevel=representativePlaceAt({...anchor,y:anchor.y+delta},anchors);
          assert.deepEqual(offLevel,{placeId:null,weight:0});
          assert.equal(representativeDialogue(offLevel,'night'),null);
        }
        if(place.placeId==='aiwan-pavilion'){
          const dx=anchor.x-academyAnchor.x,dz=anchor.z-academyAnchor.z;
          const distance=Math.hypot(dx,dz);
          assert.ok(distance>=155,JSON.stringify({distance,academyAnchor,anchor}));
          for(const [start,end,radius] of [[academyAnchor,anchor,90],[anchor,academyAnchor,65]]){
            const at=d=>({...start,x:start.x+(end.x-start.x)*d/distance,z:start.z+(end.z-start.z)*d/distance});
            const middle=representativePlaceAt(at(radius/2),anchors);
            assert.equal(middle.placeId,start.placeId);
            assert.ok(Math.abs(middle.weight-.5)<1e-9);
            assert.equal(representativePlaceAt(at(radius+.001),[start]).weight,0);
          }
        }
      }
    }
    const candidate=world.getPlaceInteractionCandidate();
    assert.equal(candidate?.place.id,id,JSON.stringify({pathId,point,state:world.getState()}));
    assert.equal(candidate.place.kind,'landmark-guide');
    assert.equal(candidate.place.objectId,objectId);
    assert.ok(candidate.place.estimated&&candidate.place.curated);
    if(title){
      assert.equal(candidate.place.name,title,pathId);
      assert.equal(candidate.anchor.connectionId,pathId);
      assert.match(candidate.place.description,/\p{Script=Han}/u,pathId);
      assert.doesNotMatch(candidate.place.name+candidate.place.description+candidate.place.basis,/[?\uFFFD]/u,pathId);
      for(const points of [path.points,[...path.points].reverse()]){
        for(const [i,point] of points.entries()){
          assert.ok(world.getStandingSupport(point,{connectionId:pathId,owner}),JSON.stringify({pathId,point}));
          if(!i)continue;
          const trace=world.traceWalk(points[i-1],point,{body:true});
          assert.ok(trace.allowed,JSON.stringify({pathId,from:points[i-1],to:point,trace}));
        }
      }
    }
    assert.equal(candidate.anchor.x,point.x);
    assert.equal(candidate.anchor.z,point.z);
    assert.equal(candidate.place.priorityOverNpc,Boolean(owner),pathId);
    if(owner){
      assert.equal(world.getInteractionCandidate(),null,pathId);
      assert.deepEqual(world.interact().placeCandidate,candidate,pathId);
    }
    const guideEntry={landmarkGuides:[candidate.place]};
    const high={...candidate.anchor,y:candidate.anchor.y+1};
    assert.equal(findPlaceInteraction(high,loadedInteractionPlaces([guideEntry],high,options)),null,pathId);
    let near;
    for(let i=0;i<32;i++){
      const angle=i*Math.PI/16;
      const position={x:point.x+2.8*Math.cos(angle),y:candidate.anchor.y,z:point.z+2.8*Math.sin(angle)};
      const support=world.getStandingSupport(position);
      if(!support)continue;
      position.y=support.y;
      if(Math.abs(position.y-candidate.anchor.y)<=.2&&world.traceWalk(position,candidate.anchor,{body:true}).allowed){
        near=position;
        break;
      }
    }
    assert.ok(near,pathId);
    assert.equal(await world.restore(near),true,pathId);
    assert.equal(world.getPlaceInteractionCandidate()?.place.id,id,pathId);
    if(['isle-jiangshen:entry','orange-isle:sculpture:arrival','aiwan-pavilion:entry-route','kaifu-temple:street-gate'].includes(pathId)||
      houhuEntrances.some(([, ,connectionId])=>connectionId===pathId)){
      world.update(0);
      const npc=scene.getObjectByName('block-person-npc');
      assert.ok(npc,JSON.stringify({pathId,npcs:world.getState().npcCount}));
      const original=npc.position.clone();
      try{
        npc.position.set(candidate.anchor.x,candidate.anchor.y,candidate.anchor.z);
        const from=world.getState();
        assert.ok(actorReachability(from,npc.position,{
          probeStep:({previous,x,z})=>{
            const trace=world.traceWalk(previous,{x,y:previous.y,z},{body:true});
            const support=world.getStandingSupport({x,y:previous.y,z});
            return {blocked:!trace.allowed,y:support?.y};
          },
        }).allowed,pathId);
        assert.equal(world.getInteractionCandidate(),null,pathId);
        assert.equal(world.interact().placeCandidate?.place.id,id,pathId);
      }finally{
        npc.position.copy(original);
      }
    }
    if(['aiwan-pavilion:entry-route','kaifu-temple:street-gate'].includes(pathId)){
      let talkPoint;
      for(let i=0;i<32;i++){
        const angle=i*Math.PI/16;
        const position={x:point.x+4*Math.cos(angle),y:point.y,z:point.z+4*Math.sin(angle)};
        const support=world.getStandingSupport(position);
        if(support&&Math.abs(support.y-point.y)<.9){
          talkPoint={...position,y:support.y};
          break;
        }
      }
      assert.ok(talkPoint,pathId);
      assert.equal(await world.restore(talkPoint),true,pathId);
      assert.ok(!world.getPlaceInteractionCandidate()?.place.priorityOverNpc,pathId);
      const npc=scene.getObjectByName('block-person-npc'),original=npc.position.clone();
      try{
        for(const time of ['day','night']){
          world.setTime(time);
          const {x,y,z}=world.getState();
          npc.position.set(x,y,z);
          const result=world.interact();
          assert.ok(result.found,pathId);
          assert.equal(representativeDialogue(result.representativePlace,time)?.placeId,representativeIds.get(id),pathId);
          world.endInteraction();
          npc.position.y=y+1;
          assert.notEqual(world.getInteractionCandidate()?.id,result.npcId,pathId);
        }
      }finally{
        world.endInteraction();
        world.setTime('day');
        npc.position.copy(original);
      }
    }
    const wall={x:(near.x+point.x)/2,z:(near.z+point.z)/2,halfX:.2,halfZ:.2,
      minY:near.y-1,maxY:near.y+3};
    const places=()=>loadedInteractionPlaces([guideEntry],near,{...options,standingAt:world.getStandingSupport});
    const canReach=(a,b)=>world.traceWalk(a,b,{body:true}).allowed;
    assert.equal(findPlaceInteraction(near,places(),{canReach})?.place.id,id,pathId);
    assert.equal(findPlaceInteraction(near,places(),{canReach:(a,b)=>
      canReach(a,b)&&!segmentHitsFurniture({furniture:[wall]},a,b,null,ACTOR_BODY)}),null,pathId);
  }

  assert.equal(ITINERARIES.length,8);
  assert.equal(ITINERARIES.flatMap(theme=>theme.stops).length,43);
  for(const [lineIndex,{stops}] of ITINERARIES.entries()){
    assert.equal(stops.length,passportSoundIds[lineIndex].length);
    for(const [index,{key,destination}] of stops.entries()){
      await world.restore(destination.world);
      const anchor=world.getPlaceDestination(destination);
      assert.equal(anchor?.id,key,key);
      assert.equal(anchor.public,true,key);
      assert.equal(await world.restore(anchor.world),true,key);
      const placeId=passportSoundIds[lineIndex][index];
      checkSound(anchor.world,placeId,key);
      if(['chaozong-street','xie-zilong-gallery'].includes(placeId)){
        world.update(0);
        const npc=scene.getObjectByName('block-person-npc');
        assert.ok(npc,key);
        const original=npc.position.clone();
        try{
          for(const time of ['day','night']){
            world.setTime(time);
            const {x,y,z}=world.getState();
            npc.position.set(x,y,z);
            const result=world.interact();
            assert.ok(result.found,key);
            assert.equal(representativeDialogue(result.representativePlace,time)?.placeId,placeId,key);
            world.endInteraction();
            npc.position.y=y+2;
            assert.notEqual(world.getInteractionCandidate()?.id,result.npcId,key);
          }
        }finally{
          world.endInteraction();
          world.setTime('day');
          npc.position.copy(original);
        }
      }
    }
  }
  assert.equal(await world.restore(ITINERARIES[4].stops.at(-1).destination.world),true);
  const terrace=world.getSurfaceEvidence().find(row=>row.role==='tianxin-terrace');
  assert.ok(terrace?.anchor);
  for(const [point,id,placeId] of [
    [terrace.anchor,'cs-a-2025-0022','tianxin-pavilion'],
    [{x:-5789,z:8748},'cs-prd-70f6972909','xie-zilong-gallery'],
    [{x:-5563.53,z:8613.13},'cs-prd-c348ba0aff','li-zijian-museum'],
  ]){
    assert.equal(await world.restore(point),true,id);
    const guide=world.getPlaceInteractionCandidate();
    assert.equal(guide?.place.id,id);
    checkSound(guide.anchor,placeId,id);
  }
  for(const anchor of testedAnchors){
    assert.deepEqual(representativePlaceAt(anchor,testedAnchors),{placeId:anchor.placeId,weight:1},anchor.source);
    for(const dy of [-2,2])
      assert.deepEqual(representativePlaceAt({...anchor,y:anchor.y+dy},testedAnchors),
        {placeId:null,weight:0},anchor.source+' '+dy);
  }

  // These transitions extend onto the adjoining bridge or boardwalk beyond
  // the guide path. Use the assembled finish elevations at each station.
  const transitions=[
    {pathId:'houhu-cloud-bridge:island-landing',owner:'-6_3',
      finish:p(-5824.8,32.15,4036.05),extension:[p(-5823.41,32.15,4034)]},
    {pathId:'yanghu-egret-tower:native-park-link',owner:'-8_7',finish:p(-7206.92,31.82,8093.88)},
    {pathId:'taohualing-north-precinct:public-entry',owner:'-11_2',streetY:46.575,
      continuation:'taohualing-north-precinct:valley-boardwalk'},
  ];
  const loadTile=key=>{
    const [ix,iz]=key.split('_').map(Number);
    return world.restore({x:(ix+.5)*manifest.chunkSize,z:(iz+.5)*manifest.chunkSize});
  };
  for(const {pathId,owner,finish,extension=[],streetY,continuation} of transitions){
    await loadTile(owner);
    const records=world.getWalkConnectionEvidence().records;
    const path=records.find(r=>r.id===pathId&&r.owner===owner);
    assert.ok(path,pathId);
    const boardwalk=continuation?records.find(r=>r.id===continuation).points.slice(0,2):[];
    const route=[path.points[0],...(finish?[finish]:[]),...path.points.slice(1),...extension,...boardwalk];
    for(const key of new Set(route.map(({x,z})=>[x,z].map(n=>Math.floor(n/manifest.chunkSize)).join('_')))){
      if(key!==owner)await loadTile(key);
    }
    const points=route.map(point=>{
      const at={...point,y:world.getWalkingSurfaceAt(point)};
      assert.ok(world.getStandingSupport(at),JSON.stringify({pathId,point,at}));
      return at;
    });
    if(finish)assert.ok(Math.abs(points[1].y-finish.y)<.02,JSON.stringify({pathId,finish,actual:points[1]}));
    if(streetY)assert.ok(Math.abs(points[0].y-streetY)<.02,JSON.stringify({pathId,streetY,actual:points[0]}));
    for(const direction of [points,[...points].reverse()]){
      for(let i=1;i<direction.length;i++){
        const from=direction[i-1],to=direction[i],trace=world.traceWalk(from,to,{body:true});
        assert.ok(trace.allowed,JSON.stringify({pathId,from,to,trace}));
      }
    }
  }
});

test('authored spots require honest evidence, front support and physical reach',()=>{
  const guide=resolveEnvironmentObject({id:'guide',kind:'guidepost',x:0,y:25,z:0,yaw:Math.PI/2,estimated:true,basis:'Mapped path edge estimate'});
  const from=p(-.85,25);
  const places=(rows,opts=options)=>loadedInteractionPlaces([{environmentEvidence:{interactiveAuthored:rows}}],from,opts);
  assert.equal(findPlaceInteraction(from,places([{...guide,basis:' '},{...guide,estimated:false}])),null);
  const found=findPlaceInteraction(from,places([guide]));
  assert.equal(found.place.estimated,true);
  assert.equal(found.place.basis,guide.basis);
  assert.equal(found.place.anchors.length,1);
  assert.ok(found.anchor.x<guide.x);
  assert.equal(findPlaceInteraction(from,places([guide],{...options,standingAt:()=>null})),null);
  assert.equal(findPlaceInteraction(from,places([guide]),{canReach:()=>false}),null);
});

test('candidate selection checks both distance limits, tries other anchors and breaks ties by id',()=>{
  const places=[
    {id:'b',anchors:[p(2),p(1)]},{id:'a',anchors:[p(-2)]},
    {id:'vertical',anchors:[p(0,.91)]},{id:'far',anchors:[p(3.01)]}
  ];
  const canReach=(from,anchor)=>anchor.x!==1;
  assert.equal(findPlaceInteraction(p(),places,{canReach}).place.id,'a');
  assert.equal(findPlaceInteraction(p(),[places[0]],{canReach}).distance,2);
  assert.equal(findPlaceInteraction(p(),places,{canReach:()=>false}),null);
});

test('the six rendered surface exits each expose four source connection anchors, including both ends',()=>{
  for(const exit of SURFACE_METRO_EXITS){
    const entry={key:exit.id,originX:exit.x-100,originZ:exit.z-100,terrain:{size:1024}};
    const group=new THREE.Group(), material=new THREE.MeshBasicMaterial();
    decorateSurfaceMetroExits(group,entry,()=>25,{wall:material,roof:material,glass:material,trim:material,cream:material,step:material,red:material,blue:material},()=>{});
    const places=[...loadedInteractionPlaces([entry],p(),options)];
    const place=places.find(candidate=>candidate.exit.id===exit.id);
    assert.equal(place.anchors.length,4);
    for(const anchor of [place.anchors[0],place.anchors.at(-1)]) {
      assert.equal(findPlaceInteraction(anchor,[place],{canReach:()=>true}).place.exit.id,exit.id);
      assert.equal(findPlaceInteraction(anchor,[...loadedInteractionPlaces([],anchor,options)]),null);
    }
  }
});

test('6C and 6D use loaded underground path elevations and reject the ground above',()=>{
  for(const room of COURT_TRANSIT.rooms.filter(r=>r.portalId)){
    const from=p(room.polygon[0][0],-4,room.polygon[0][1]);
    const record={kind:'public-floor-path',spaceId:room.id,id:`wuyi-${room.portalId}-reconstructed-foyer`,points:[from]};
    const places=[...loadedInteractionPlaces([{walkConnections:[record]}],from,options)];
    assert.equal(findPlaceInteraction(from,places).place.id,room.id);
    assert.equal(findPlaceInteraction({...from,y:0},places),null);
    for(const offset of [-2,2]){
      const otherLevel={...from,y:from.y+offset};
      assert.equal(findPlaceInteraction(otherLevel,loadedInteractionPlaces([{walkConnections:[record]}],otherLevel,options)),null);
    }
  }
});

test('the eight registered signs and one bench require rendered source evidence and checked supports',()=>{
  const data=JSON.parse(readFileSync(new URL('../data/environment-objects.json',import.meta.url)));
  const objects=data.objects.filter(o=>o.kind==='guidepost'||o.kind==='bench');
  assert.equal(objects.filter(o=>o.kind==='guidepost').length,8);
  assert.equal(objects.filter(o=>o.kind==='bench').length,1);
  for(const row of objects){
    const object=resolveEnvironmentObject({...row,y:25}),entry={environmentEvidence:{mapped:[object]}};
    const [place]=loadedInteractionPlaces([entry],object,options);
    assert.equal(findPlaceInteraction(place.anchors[0],[place]).place.id,row.id);
    assert.equal(findPlaceInteraction(object,loadedInteractionPlaces([entry],object,{...options,standingAt:()=>null})),null);
    const rejected={environmentEvidence:{mapped:[],conflicts:[row]}};
    assert.equal(findPlaceInteraction(object,loadedInteractionPlaces([rejected],object,options)),null);
    if(row.kind==='bench'){
      const front=place.anchors[0];
      assert.ok((front.x-object.x)*Math.sin(object.yaw)+(front.z-object.z)*Math.cos(object.yaw)<0);
    }
  }
});

test('nearby destinations retain point roles and source scope, ordered by horizontal distance and id',()=>{
  const poi=(id,world,fields={})=>({id,name:id,world,position:{source:'catalogue'},...fields});
  const pois=[poi('b',p(3,120,-4)),poi('a',p(0,50,5),{pointRole:'entrance'}),
    poi('far',p(501)),poi('invalid',p(Infinity)),poi('missing',p(1),{position:null}),
    poi('excluded',p(1),{productionScope:{status:'excluded'}})];
  assert.deepEqual(nearbyPlaceDestinations(p(),pois),[
    {poiId:'a',name:'a',direction:'南',distanceMeters:5,pointRole:'entrance'},
    {poiId:'b',name:'b',direction:'东北',distanceMeters:5,pointRole:'representative'}
  ]);
});

test('plastic stools support multi-seat co-sitting, immediate stand-up release, level checks, and chunk unload cleanup',()=>{
  const occupancy=createSeatOccupancy();
  const entry={
    key:'-3_0',
    streetLifeStools:[
      {id:'taiping-tofu:stool:0',seatId:'taiping-tofu:stool:0',spotId:'taiping-tofu',kind:'plastic-stool',x:0,y:25,z:0,estimated:true,basis:'stall offset'},
      {id:'taiping-tofu:stool:1',seatId:'taiping-tofu:stool:1',spotId:'taiping-tofu',kind:'plastic-stool',x:1,y:25,z:0,estimated:true,basis:'stall offset'},
    ],
  };
  const from=p(0.2,25,0);
  const places=()=>[...loadedInteractionPlaces([entry],from,options)];

  // Level difference > 0.9m rejects stool interaction
  assert.equal(findPlaceInteraction(p(0.2,26.1,0),places()),null);

  // First actor gets nearest free stool (stool:0) and sits
  const firstCandidate=findPlaceInteraction(from,places(),{isSeatOccupied:occupancy.isOccupied,actorId:'alice'});
  assert.equal(firstCandidate?.anchor.seatId,'taiping-tofu:stool:0');
  assert.equal(occupancy.sit(firstCandidate.anchor.seatId,'alice',{chunkKey:'-3_0',spotId:'taiping-tofu'}).ok,true);

  // Second actor cannot sit on occupied stool:0; findPlaceInteraction automatically picks free stool:1 for co-sitting
  assert.equal(occupancy.sit('taiping-tofu:stool:0','bob',{chunkKey:'-3_0'}).ok,false);
  const secondCandidate=findPlaceInteraction(from,places(),{isSeatOccupied:occupancy.isOccupied,actorId:'bob'});
  assert.equal(secondCandidate?.anchor.seatId,'taiping-tofu:stool:1');
  assert.equal(occupancy.sit(secondCandidate.anchor.seatId,'bob',{chunkKey:'-3_0',spotId:'taiping-tofu'}).ok,true);

  // Both seats occupied -> third actor gets null
  assert.equal(findPlaceInteraction(from,places(),{isSeatOccupied:occupancy.isOccupied,actorId:'carol'}),null);

  // Immediate stand-up releases stool:0 right away
  const stood=occupancy.standUp('alice');
  assert.deepEqual(stood,{ok:true,seatId:'taiping-tofu:stool:0',actorId:'alice'});
  assert.equal(occupancy.isOccupied('taiping-tofu:stool:0','carol'),false);
  const thirdCandidate=findPlaceInteraction(from,places(),{isSeatOccupied:occupancy.isOccupied,actorId:'carol'});
  assert.equal(thirdCandidate?.anchor.seatId,'taiping-tofu:stool:0');

  // Chunk unload releases all remaining seats in that chunk
  const released=occupancy.releaseChunk('-3_0');
  assert.equal(released.length,1);
  assert.equal(released[0].actorId,'bob');
  assert.equal(occupancy.getState().occupiedCount,0);
  assert.equal(occupancy.getActorSeat('bob'),null);
});
