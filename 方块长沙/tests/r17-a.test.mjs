import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {Box3,Group} from 'three';
import {createStreetLife} from '../src/street-life.mjs';
import {findNearestSharedDock} from '../src/shared-dock-locator.mjs';
import {createEconomyState,startSharedRide,settleSharedRide} from '../src/economy-core.mjs';

const read=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
const {spots}=read('street-life');
const bike=spots.find(s=>s.id==='wuyi-bike-dock');
const scooter=spots.find(s=>s.id==='wuyi-dock');
const docks=spots.filter(s=>s.kind.endsWith('-dock'));
const nearest=(from,vehicleKind,activeDocks=[],catalogDocks=docks)=>
  findNearestSharedDock({from,vehicleKind,activeDocks,catalogDocks,maxRadius:3});

test('selected kind survives a catalog to active refresh and missing inventory',()=>{
  assert.equal(bike.interactionKind,'bike-dock');
  assert.equal(bike.estimated,true);
  assert.equal(bike.district,scooter.district);
  assert.equal(nearest(scooter,'shared-ebike').id,scooter.id);
  const far=nearest(scooter,'shared-bike',[scooter]);
  assert.equal(far.id,bike.id);
  assert.equal(far.withinRadius,false);
  assert.equal(nearest(scooter,'shared-bike',[scooter],docks.filter(s=>s.kind!=='bike-dock')),null);
  assert.equal(nearest({...bike,x:bike.x+3},'shared-bike').withinRadius,true);
  assert.equal(nearest({...bike,x:bike.x+3.001},'shared-bike').withinRadius,false);
});

test('one frame per dock through duplicate load, release and remount',t=>{
  const {chunkSize:size}=read('world-manifest');
  const ix=Math.floor(bike.x/size),iz=Math.floor(bike.z/size);
  const entry={ix,iz,key:ix+'_'+iz,originX:ix*size,originZ:iz*size,group:new Group()};
  const kit=createStreetLife({schemaVersion:1,spots:[bike,bike]},{createCanvas:()=>({getContext:()=>({fillRect(){}})})});
  t.after(()=>kit.dispose());
  assert.equal(kit.forChunk(entry,size).length,1);
  assert.equal(kit.forChunk({...entry,ix:ix+1},size).length,0);
  for(let pass=0;pass<2;pass++){
    const p={spot:bike,y:0};
    const root=kit.mountChunk(entry,[p,p]);
    assert.equal(kit.mountChunk(entry,[p]),root);
    assert.equal(entry.group.children.length,1);
    assert.equal(root.getObjectsByProperty('name',bike.glbSlot).length,1);
    const bounds=new Box3().setFromObject(root);
    assert.ok(bounds.max.y>1&&bounds.max.y<1.03);
    assert.ok(bounds.max.x-bounds.min.x<=bike.width+.001);
    const active=kit.findNearbyStreetLife(bike.x,bike.z,3);
    assert.equal(active.length,1);
    assert.equal(nearest(bike,'shared-bike',active).source,'active');
    assert.equal(kit.releaseChunk(entry.key),true);
    assert.deepEqual(kit.getStreetLifeSpots(),[]);
    root.removeFromParent();
    root.children.find(c=>c.isMesh).geometry.dispose();
  }
});

test('0 and 1 ms refresh retain the selected ride and settle the bike tariff once',()=>{
  const state={...createEconomyState(),balance:10};
  const kind=nearest(bike,'shared-bike').vehicleKind;
  const start=startSharedRide(state,{kind,operationId:'r17-start',nowMs:0});
  assert.equal(start.ok,true);
  for(const nowMs of [0,1]){
    const dock=nearest(bike,kind,nowMs?[bike,scooter]:[]);
    assert.equal(dock.source,nowMs?'active':'catalog');
    assert.equal(dock.vehicleKind,start.snapshot.sharedRide.kind);
    const again=startSharedRide(start.snapshot,{kind:dock.vehicleKind,operationId:'r17-again',nowMs});
    assert.equal(again.ok,false);
    assert.equal(again.code,'ride_active');
    assert.deepEqual(again.snapshot.sharedRide,start.snapshot.sharedRide);
  }
  const end=settleSharedRide(start.snapshot,{operationId:'r17-end',rideId:'r17-start',nowMs:1});
  assert.equal(end.ok,true);
  assert.equal(end.snapshot.balance,8);
  assert.equal(end.snapshot.sharedRide,null);
});
