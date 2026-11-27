import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {findPlaceInteraction,loadedInteractionPlaces,nearbyPlaceDestinations} from '../src/place-interactions.mjs';
import {decorateSurfaceMetroExits} from '../src/wuyi-metro-render.mjs';
import {SURFACE_METRO_EXITS} from '../src/wuyi-metro-exits.mjs';
import {COURT_TRANSIT} from '../src/wuyi-transit.mjs';
import {resolveEnvironmentObject} from '../src/environment-objects.mjs';

const p=(x=0,y=0,z=0)=>({x,y,z});
const options={bodyRadius:.5,standingAt:anchor=>({y:anchor.y})};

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
