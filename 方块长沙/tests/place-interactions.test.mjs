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
import {findPlaceInteraction,loadedInteractionPlaces,nearbyPlaceDestinations} from '../src/place-interactions.mjs';
import {decorateSurfaceMetroExits} from '../src/wuyi-metro-render.mjs';
import {SURFACE_METRO_EXITS} from '../src/wuyi-metro-exits.mjs';
import {COURT_TRANSIT} from '../src/wuyi-transit.mjs';
import {resolveEnvironmentObject} from '../src/environment-objects.mjs';

const p=(x=0,y=0,z=0)=>({x,y,z});
const options={bodyRadius:.5,standingAt:anchor=>({y:anchor.y})};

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
  for(const [id,objectId,pathId,end,owner,kind] of cases){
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
    const point=path.points.at(end);
    if(pathId==='kaifu-temple:street-gate')assert.equal(Math.floor(point.z/manifest.chunkSize),-3);
    assert.equal(await world.restore(point),true,pathId);
    const candidate=world.getPlaceInteractionCandidate();
    assert.equal(candidate?.place.id,id,JSON.stringify({pathId,point,state:world.getState()}));
    assert.equal(candidate.place.kind,'landmark-guide');
    assert.equal(candidate.place.objectId,objectId);
    assert.ok(candidate.place.estimated&&candidate.place.curated);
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
    if(['isle-jiangshen:entry','orange-isle:sculpture:arrival','aiwan-pavilion:entry-route'].includes(pathId)){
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
    const wall={x:(near.x+point.x)/2,z:(near.z+point.z)/2,halfX:.2,halfZ:.2,
      minY:near.y-1,maxY:near.y+3};
    const places=()=>loadedInteractionPlaces([guideEntry],near,{...options,standingAt:world.getStandingSupport});
    const canReach=(a,b)=>world.traceWalk(a,b,{body:true}).allowed;
    assert.equal(findPlaceInteraction(near,places(),{canReach})?.place.id,id,pathId);
    assert.equal(findPlaceInteraction(near,places(),{canReach:(a,b)=>
      canReach(a,b)&&!segmentHitsFurniture({furniture:[wall]},a,b,null,ACTOR_BODY)}),null,pathId);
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
