import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createSourceModelKit,sourceModelPoint,sourceModelColliders,prepareSourceModelSite,sourcePolygonFrame,alignSourceModelPose,sourceModelOwnership,sourceModelApproaches} from '../src/source-model-sites.mjs';
import {createChunkBuildQueue,hitsFurniture} from '../src/world.mjs';

const site={id:'fixture',objectId:'osm:way/1',sourceKey:'way/1',modelId:'solid',x:20,z:30,yaw:Math.PI/2,
  supportPolygon:[[-2,-1],[2,-1],[2,1],[-2,1]],ground:{blend:2},source:{state:'test'}};

test('a streamed model owner cannot commit before its source geometry and collision data',async t=>{
  const definition={id:'solid',url:'/model.glb',collisionUrl:'/collision.json',metres:[4,2,2],license:'fixture'};
  const catalog={schemaVersion:1,version:'test',models:[definition],sites:[site]};
  const fetched=[];
  let finishCollision,loads=0;
  t.mock.method(globalThis,'fetch',async url=>{
    fetched.push(url);
    if(url==='/catalog.json')return {ok:true,json:async()=>catalog};
    assert.equal(url,'/collision.json');
    return new Promise(resolve=>{finishCollision=()=>resolve({
      ok:true,json:async()=>({schemaVersion:1,units:'metres',boxes:[[-2,0,-1,2,2,1]]}),
    });});
  });
  const kit=await createSourceModelKit({deferModels:true,catalogUrl:'/catalog.json',loadModels:async ({catalog})=>{
    loads++;
    assert.deepEqual(catalog.models,[definition]);
    return {get:()=>({size:definition.metres}),dispose(){}};
  }});
  t.after(kit.dispose);
  const built=[];
  const queue=createChunkBuildQueue({
    sources:{spawn:{},owner:{}}, keep:()=>true, priority:()=>0,
    prepare:key=>kit.ensureChunk(key==='spawn'?64:0,0,64),
    build:key=>{built.push(key);return key;},
  });
  assert.equal(await queue.request('spawn',true),'spawn');
  assert.deepEqual(fetched,['/catalog.json']);
  const owner=queue.request('owner',true);
  const sameDependency=kit.ensureChunk(0,0,64);
  await Promise.resolve();
  assert.deepEqual(built,['spawn']);
  assert.equal(queue.pump(),0);
  assert.equal(loads,1);
  finishCollision();
  await sameDependency;
  assert.equal(await owner,'owner');
  assert.deepEqual(fetched,['/catalog.json','/collision.json']);
  assert.equal(kit.ensureChunk(0,0,64),undefined);
});

test('footprint axes survive node densification, reversed winding and large geographic translation',()=>{
  const original=[[0,0],[10,2],[9,5],[-1,3]],dense=original.flatMap((a,i)=>Array.from({length:i===0?31:3},(_,j)=>{const b=original[(i+1)%4],n=i===0?31:3;return[a[0]+(b[0]-a[0])*j/n+1e6,a[1]+(b[1]-a[1])*j/n-2e6];}));
  const a=sourcePolygonFrame(original),b=sourcePolygonFrame(dense.reverse());
  assert.ok(Math.abs(a.angle-b.angle)<1e-9);assert.ok(Math.abs(a.centre[0]+1e6-b.centre[0])<1e-8);
  const pose=alignSourceModelPose(site.supportPolygon,original,[Math.SQRT1_2,Math.SQRT1_2],[1,1]);
  assert.ok(pose.front.x>0&&pose.front.z>0);assert.ok(Math.abs(pose.localAxis[0]*Math.cos(pose.yaw)+pose.localAxis[1]*Math.sin(pose.yaw)-pose.worldAxis[0])<1e-8);
  const shifted=site.supportPolygon.map(([x,z])=>[x+3,z-2]);
  const shiftedPose=alignSourceModelPose(shifted,original,[Math.SQRT1_2,Math.SQRT1_2],[1,1]);
  const aligned=sourceModelPoint({x:shiftedPose.centre[0],z:shiftedPose.centre[1],yaw:shiftedPose.yaw},3,-2);
  assert.ok(Math.hypot(aligned.x-a.centre[0],aligned.z-a.centre[1])<1e-8,'model footprint centroid must meet geographic footprint centroid');
  const otherFront=alignSourceModelPose(shifted,original,[Math.SQRT1_2,Math.SQRT1_2],[-1,-1]);
  assert.ok(otherFront.front.x<0&&otherFront.front.z<0,'world front is source input, not hardcoded to one site');
});

test('source geometry and all solid intervals use one translated and rotated metre frame',()=>{
  const p=sourceModelPoint(site,2,1);assert.ok(Math.abs(p.x-21)<1e-9&&Math.abs(p.z-28)<1e-9);
  const boxes=sourceModelColliders(site,[[-2,0,-1,2,1,1],[-1,3,-.5,1,4,.5]],10);
  assert.equal(hitsFurniture({furniture:boxes},20,30,10.2),true);
  assert.equal(hitsFurniture({furniture:boxes},20,30,11.05,{radius:.2,height:1}),false,'air interval below the high solid stays open');
  assert.equal(hitsFurniture({furniture:boxes},20,30,13.1),true);
  const other={...site,id:'second',x:-100,z:45,yaw:-Math.PI/4};
  assert.equal(hitsFurniture({furniture:sourceModelColliders(other,[[-2,0,-1,2,1,1]],7)},-100,45,7.1),true);
});

test('site finish uses source perimeter terrain and one owner; split owners are rejected explicitly',()=>{
  const entry={originX:0,originZ:0,terrain:{size:100}};
  const result=prepareSourceModelSite(site,{size:[4,4,2]},entry,(_e,x,z)=>10+.01*x+.02*z);
  assert.ok(Number.isFinite(result.baseY));assert.equal(result.grading.targetY,result.baseY);
  assert.equal(result.grading.objectId,site.objectId);
  assert.throws(()=>prepareSourceModelSite({...site,x:0},{size:[4,4,2]},entry,()=>10),/complete source owner/);
});

test('real calibrated model and physical volume retain shared source extent and exact voxel volume',()=>{
  const base='assets/models/landmarks/',provenance=JSON.parse(fs.readFileSync(base+'orange-isle.provenance.json')),
    boxes=JSON.parse(fs.readFileSync(base+'orange-isle.collision.json')).boxes,catalog=JSON.parse(fs.readFileSync(base+'catalog.json'));
  const volume=boxes.reduce((n,b)=>n+(b[3]-b[0])*(b[4]-b[1])*(b[5]-b[2]),0);
  assert.equal(volume,provenance.solidBlocks*.25**3);assert.deepEqual(catalog.models[0].metres,provenance.calibration.actualMetresXYZ);
  const [x,y,z]=catalog.models[0].metres;
  for(const b of boxes){assert.ok(b[0]>=-x/2&&b[3]<=x/2&&b[1]>=0&&b[4]<=y&&b[2]>=-z/2&&b[5]<=z/2);}
  assert.equal(provenance.source.includedBlocks,1962817);assert.ok(provenance.quads<provenance.exposedUnitFaces/3);
});

test('replacement ownership is explicit, typed and single-owner across source instances',()=>{
  const sites=JSON.parse(fs.readFileSync('assets/models/landmarks/catalog.json')).sites;
  const owner=sourceModelOwnership(sites);
  for(const key of ['way/269856520','way/466202947'])assert.equal(owner.ownsBuilding({assetSource:{key}}),true);
  assert.equal(owner.ownsBuilding({assetSource:{key:'way/1165042478'}}),false,'sculpture reference does not claim its source as a building');
  assert.equal(owner.ownsBuilding({assetSource:{key:'way/269856521'}}),false);
  assert.equal(owner.ownsPoi({id:'cs-a-2025-0023'}),true);
  assert.equal(owner.ownsPoi({id:'cs-prd-04272c9c79'}),false,'whole island stays independent from one child model');
  assert.throws(()=>sourceModelOwnership([{poiIds:[],replaces:{pois:['unbound']}}]),/POI owner/);
  assert.throws(()=>sourceModelOwnership([{replaces:{buildings:['way/1']}},{replaces:{buildings:['way/1']}}]),/duplicate/);
});

test('both real museum public approaches and entry voids survive the shared solid transform',()=>{
  const base='assets/models/landmarks/',catalog=JSON.parse(fs.readFileSync(base+'catalog.json'));
  for(const site of catalog.sites.filter(s=>s.replaces)){
    const model=catalog.models.find(m=>m.id===site.modelId),name=model.url.split('/').at(-1).replace('.glb','');
    const boxes=JSON.parse(fs.readFileSync(base+name+'.collision.json')).boxes;
    const {origin,yaw,frameAnchor,walkLocal}=site.inspection;
    const colliders=sourceModelColliders(site,boxes,0);
    const transform=p=>sourceModelPoint({x:origin[0],z:origin[1],yaw},...p);
    for(let i=1;i<walkLocal.length;i++){
      const a=walkLocal[i-1],b=walkLocal[i],n=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.4);
      for(let j=0;j<=n;j++){
        const t=j/n,p=transform([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
        assert.equal(hitsFurniture({furniture:colliders},p.x,p.z,0,{radius:.3,height:1.8}),false,site.id+' public approach blocked at '+JSON.stringify(p));
      }
    }
    const centred=sourceModelPoint(site,-frameAnchor[0],-frameAnchor[1]);
    assert.ok(Math.hypot(centred.x-origin[0],centred.z-origin[1])<1e-6,'visible model and physical source frame have the same origin');
    const entry={originX:Math.floor(site.x/1024)*1024,originZ:Math.floor(site.z/1024)*1024,terrain:{size:1024}};
    assert.ok(prepareSourceModelSite(site,{size:model.metres},entry,()=>40).polygon.length>=4,'complete site has one source owner');
  }
});

test('museum approach ground, navigation knots, stable object and entrance share one site frame',()=>{
  const catalog=JSON.parse(fs.readFileSync('assets/models/landmarks/catalog.json'));
  for(const site of catalog.sites.filter(s=>s.replaces)){
    const entry={key:'fixture'},heightAt=(x,z)=>x*.002+z*.003;
    sourceModelApproaches({site},entry,heightAt);
    assert.equal(entry.navigationPaths.length,3);assert.equal(entry.walkConnections.length,3);
    for(let i=0;i<3;i++){
      const record=entry.walkConnections[i],path=entry.navigationPaths[i];
      assert.equal(record.objectId,site.objectId);assert.equal(record.width,4);assert.equal(record.sourceVersion,catalog.version);
      assert.deepEqual(record.points,path.points);assert.ok(record.points.every(p=>p.bind==='outdoor-ground'&&p.y===heightAt(p.x,p.z)));
    }
    const end=entry.walkConnections[0].points.at(-1);
    assert.ok(Math.hypot(end.x-site.observation.x,end.z-site.observation.z)<1e-6);
    assert.equal(entry.walkConnections.at(-1).anchorRole,'entrance');
    assert.equal(site.observation.connectionId,entry.walkConnections[0].id);
  }
});
