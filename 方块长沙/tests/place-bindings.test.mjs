import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import * as THREE from 'three';
import {osmObjectId,poiObjectId,createPlaceBindings,spatialLevelReference,surfacePlaceBinding,bindConnectionPlaces} from '../src/place-bindings.mjs';
import {visibleObjectSubjects} from '../src/scene-subjects.mjs';import {levelReference,levelElevation,bindRetailLevels} from '../src/building-levels.mjs';
import {IFS_LEVELS,HEIWADO_LEVELS} from '../src/wuyi-levels.mjs';import {APPLE_RETAIL} from '../src/wuyi-place.mjs';import {createCourtTransit} from '../src/wuyi-transit.mjs';import {COURT_PORTALS} from '../src/wuyi-place.mjs';
import {createJourney} from '../src/journey.mjs';import {createCityExperience,completedLookout,PHOTO_LOOKOUTS} from '../src/city-experience.mjs';import {heritageSitesForEntry,heritageBindingForPoi} from '../src/heritage-sites.mjs';
import {mergeStaticMeshes} from '../src/world.mjs';import {walkSurface} from '../src/walk-spaces.mjs';
const poi=(id,type='node',sourceId=42)=>({id,name:'同名场所',position:{osmType:type,osmId:sourceId,source:'https://www.openstreetmap.org/'+type+'/'+sourceId},world:{x:10,y:0,z:10}});
const ref=(objectId='osm:node/42',spaceId='public',sourceLevel='L1')=>spatialLevelReference({objectId,spaceId,sourceLevel,sourceVersion:'source-v1',source:'source snapshot',y:6.6});
function scene(){const root=new THREE.Group(),camera=new THREE.PerspectiveCamera(75,1,.1,1000);camera.position.set(0,2,5);camera.lookAt(0,2,-10);camera.updateProjectionMatrix();const material=new THREE.MeshBasicMaterial(),box=(x,z=-10)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(2,4,2),material);mesh.position.set(x,2,z);root.add(mesh);return mesh;};return{root,camera,box,dispose(){root.traverse(o=>o.geometry?.dispose());material.dispose();}};}

test('typed source identities join aliases while equal numbers and equal names remain separate',()=>{
 const bindings=createPlaceBindings([poi('one'),poi('alias'),poi('way','way'),{id:'unlocated',name:'同名场所'}]);
 assert.equal(bindings.get('one'),bindings.get('alias'));assert.notEqual(bindings.get('one'),bindings.get('way'));assert.equal(bindings.get('one').objectId,'osm:node/42');assert.equal(bindings.get('way').objectId,'osm:way/42');assert.equal(bindings.evidence().length,3);assert.equal(bindings.get(null),null);assert.throws(()=>osmObjectId('building',42),/typed/);
});
test('real Orange Isle representative and the sculpture stay distinct despite absent model categories',()=>{
 const records=JSON.parse(readFileSync(new URL('../data/pois.json',import.meta.url))).records,statue=records.find(p=>p.id==='cs-prd-65a73941e5'),locality=records.find(p=>p.id==='osm-node-3741318540'),bindings=createPlaceBindings([statue,locality]);
 assert.equal(statue.model,null);assert.equal(bindings.get(statue).kind,'sculpture');assert.equal(bindings.get(locality).kind,'locality');assert.notEqual(poiObjectId(statue),poiObjectId(locality));assert.ok(Math.hypot(statue.world.x-locality.world.x,statue.world.z-locality.world.z)>100);assert.equal(bindings.subjects().length,0,'a source identity without a model cannot manufacture a visible statue');
});
test('destination uses its own fitted public entrance instead of a representative, private door or equal-label foreign floor',()=>{
 const p=poi('place'),bindings=createPlaceBindings([p]),record={id:'door',objectId:poiObjectId(p),spaceId:'public',owner:'0_0',layoutStatus:'fitted',anchorRole:'entrance',sourceVersion:'v1',source:'door source',points:[{x:2,y:6,z:3},{x:3,y:6,z:3}]},records=[{...record,id:'foreign',objectId:'osm:way/42',points:[{x:0,y:6,z:0}]},{...record,id:'private',public:false},record];
 const target=bindings.destination(p,{records});assert.equal(target.role,'entrance');assert.equal(target.connectionId,'door');assert.deepEqual(target.world,record.points[0]);assert.equal(target.sourceVersion,'v1');assert.notDeepEqual(target.world,p.world);
 assert.equal(bindings.destination(p,{records:[{...record,sourceAccess:{publicNavigation:false}}]}).role,'representative');
});
test('unverified map positions retain their representative role and never claim a zero-height entrance',()=>{
 const p=poi('place'),before=structuredClone(p),bindings=createPlaceBindings([p]),target=bindings.destination(p);
 assert.equal(target.role,'representative');assert.equal(target.entranceVerified,false);assert.equal(target.connectionId,null);assert.equal(target.world.y,undefined);assert.deepEqual(p,before);
});
test('observation anchors remain separate and reject cross-object floor attachments',()=>{
 const p=poi('place'),bindings=createPlaceBindings([p]);bindings.register({objectId:poiObjectId(p)}, {},{owner:'0_0'});
 const anchor={id:'view',owner:'0_0',role:'observation',world:{x:20,y:6,z:10},public:true,connectionId:null,levelRef:ref()};bindings.addAnchor(poiObjectId(p),anchor);anchor.world.x=100;
 assert.equal(bindings.get(p).anchors.get('view').world.x,20);assert.equal(bindings.destination(p).role,'representative','an observation is not silently a door');assert.throws(()=>bindings.addAnchor(poiObjectId(p),{...anchor,id:'bad',levelRef:ref('osm:way/42')}),/another object/);
 assert.equal(bindings.observationAt({x:20,y:6,z:10}).objectId,poiObjectId(p));assert.equal(bindings.observationAt({x:20,y:12.6,z:10}),null,'same XZ on a different storey is not the observation');
 const goal=createCityExperience().get('photo:heiwado');assert.equal(goal.pointRole,'observation');assert.notDeepEqual(goal.world,goal.representativeWorld);
});
test('unloading one fragment removes its local anchors and levels without losing identity or other fragments',()=>{
 const p=poi('place'),bindings=createPlaceBindings([p]),a={},b={};bindings.register({objectId:poiObjectId(p)},a,{owner:'0_0'});bindings.register({objectId:poiObjectId(p)},b,{owner:'1_0'});bindings.addAnchor(poiObjectId(p),{id:'view',role:'observation',world:{x:0,z:0},owner:'0_0',public:true});bindings.registerSpace({objectId:poiObjectId(p),placeName:p.name,levelRef:ref()},'0_0');bindings.release('0_0');
 assert.equal(bindings.get(p).roots.size,1);assert.equal(bindings.get(p).anchors.size,0);assert.equal(bindings.get(p).spaces.size,0);assert.equal(bindings.get(p).representatives.length,1);bindings.release('1_0');assert.equal(bindings.subjects().length,0);assert.ok(bindings.get(p));
});

test('owned level semantics survive render batching that replaces individual component meshes',()=>{
 const group=new THREE.Group(),material=new THREE.MeshBasicMaterial(),bindings=createPlaceBindings();for(const[index,objectId]of ['site:commercial','site:station'].entries()){const mesh=new THREE.Mesh(new THREE.PlaneGeometry(4,4).rotateX(-Math.PI/2),material);mesh.position.y=index*6.6;walkSurface(mesh,{id:'floor-'+index,objectId,placeName:'公共空间',levelRef:ref(objectId,'space-'+index,index?'B1':'G2')});group.add(mesh);bindings.registerSpace(mesh.userData.walkSurface,'0_0');}
 mergeStaticMeshes(group,material);assert.equal(group.children.length,1);assert.equal(bindings.evidence().length,2);assert.deepEqual(new Set(bindings.evidence().flatMap(o=>o.spaces.map(s=>s.reference.sourceLevel))),new Set(['G2','B1']));group.traverse(o=>o.geometry?.dispose());material.dispose();
});
test('same L1 label cannot attach Apple to the Heiwado schedule or carry an owned reference across buildings',()=>{
 const a=levelReference(IFS_LEVELS,'L1'),b=levelReference(HEIWADO_LEVELS,'L1');assert.notEqual(a.key,b.key);assert.equal(levelElevation(IFS_LEVELS,a),0);assert.throws(()=>levelElevation(HEIWADO_LEVELS,a),/owner or schedule/);assert.throws(()=>bindRetailLevels(APPLE_RETAIL,HEIWADO_LEVELS),/another object/);assert.ok(Math.abs(bindRetailLevels(APPLE_RETAIL,IFS_LEVELS).verticalSpan.heightMeters-11.4)<1e-9);
});
test('commercial G2 and station B1 retain different owners at their reconstructed common height',()=>{
 const plan=createCourtTransit(COURT_PORTALS),rooms=plan.rooms.map(r=>({...r,reference:spatialLevelReference({objectId:r.objectId,spaceId:r.id,sourceLevel:r.sourceFloor,label:r.level,sourceVersion:'assembly-v1',y:56.1})})),c=rooms.find(r=>r.portalId==='6C'),d=rooms.find(r=>r.portalId==='6D'),hall=rooms.find(r=>r.id==='wuyi-station-ne');
 assert.equal(c.reference.sourceLevel,'G2');assert.equal(hall.reference.sourceLevel,'B1');assert.notEqual(c.reference.objectId,hall.reference.objectId);assert.notEqual(c.reference.key,d.reference.key);assert.equal(c.reference.y,hall.reference.y);assert.equal(surfacePlaceBinding({placeName:'爱晚亭',level:'public-floor',levelRef:{...ref(),label:'公共平台'}}).level,'公共平台');
});

test('execution points across a public boundary bind their own spatial identity after bend insertion',()=>{
 const record={id:'entry',objectId:'site:commercial',points:[{x:0,y:56.1,z:0,sourcePointId:'outside'},{x:1,y:56.1,z:1},{x:2,y:56.1,z:1,sourcePointId:'inside'}]},before=structuredClone(record),bindings=bindConnectionPlaces(record,p=>({placeName:'公共连接',level:'同高楼层',levelRef:ref(p.x<1?'site:station':'site:commercial',p.x<1?'station-hall':'commercial-foyer',p.x<1?'B1':'G2')}));
 assert.equal(bindings.spatialBindings.length,3);assert.equal(bindings.spatialBindings[0].place.objectId,'site:station');assert.equal(bindings.spatialBindings.at(-1).place.objectId,'site:commercial');assert.equal(bindings.spatialBindings[1].sourcePointId,null);assert.equal(bindings.spatialBindings.at(-1).sourcePointId,'inside');assert.deepEqual(record,before);
});
test('shared physical subject recognition covers multiple fragments once, independent of model category',()=>{
 const s=scene(),bindings=createPlaceBindings([poi('object','way',42)]);bindings.register({objectId:'osm:way/42'},s.box(-1.2),{owner:'0_0'});bindings.register({objectId:'osm:way/42'},s.box(1.2),{owner:'1_0'});
 const subjects=visibleObjectSubjects(bindings.subjects(),s.camera,s.root);assert.equal(subjects.length,1);assert.equal(subjects[0].objectId,'osm:way/42');assert.ok(subjects[0].visibleSamples>0&&subjects[0].visibleSamples<=3);s.dispose();
});
test('fully fogged, occluded and out-of-frame roots cannot enter saved subject evidence',()=>{
 const s=scene(),mesh=s.box(0),objects=[{objectId:'osm:node/42',name:'已建对象',sourceKeys:['node/42'],roots:[mesh]}];
 assert.equal(visibleObjectSubjects(objects,s.camera,s.root,{maxDistance:10}).length,0);assert.equal(visibleObjectSubjects(objects,s.camera,s.root,{maxDistance:100}).length,1);
 const wall=new THREE.Mesh(new THREE.BoxGeometry(8,8,1),new THREE.MeshBasicMaterial());wall.position.set(0,2,-3);const decor=new THREE.Group();decor.userData.decorativeVisual=true;s.root.add(decor);decor.add(wall);assert.equal(visibleObjectSubjects(objects,s.camera,s.root).length,1);s.root.add(wall);assert.equal(visibleObjectSubjects(objects,s.camera,s.root).length,0);s.root.remove(wall);wall.geometry.dispose();wall.material.dispose();s.camera.lookAt(0,2,30);assert.equal(visibleObjectSubjects(objects,s.camera,s.root).length,0);s.dispose();
});
test('a compound subject is recognized from real wing surfaces when every central box ray crosses empty courtyard',()=>{
 const s=scene(),compound=new THREE.Group();s.root.add(compound);compound.add(s.box(-4),s.box(4));const object={objectId:'site:compound',name:'庭院组合',sourceKeys:[],roots:[compound]},subjects=visibleObjectSubjects([object],s.camera,s.root);assert.equal(subjects.length,1);assert.equal(subjects[0].objectId,'site:compound');assert.ok(subjects[0].visibleSamples>0&&subjects[0].visibleSamples<=3);s.dispose();
});
test('surface sampling still rejects covered or hidden compound wings and obeys fog and framing',()=>{
 const s=scene(),compound=new THREE.Group();s.root.add(compound);compound.add(s.box(-4),s.box(4));const objects=[{objectId:'site:compound',sourceKeys:[],roots:[compound]}],wall=new THREE.Mesh(new THREE.BoxGeometry(20,10,1),new THREE.MeshBasicMaterial());wall.position.set(0,2,-3);s.root.add(wall);assert.equal(visibleObjectSubjects(objects,s.camera,s.root).length,0);s.root.remove(wall);wall.geometry.dispose();wall.material.dispose();assert.equal(visibleObjectSubjects(objects,s.camera,s.root,{maxDistance:10}).length,0);compound.visible=false;assert.equal(visibleObjectSubjects(objects,s.camera,s.root).length,0);compound.visible=true;s.camera.lookAt(0,2,30);assert.equal(visibleObjectSubjects(objects,s.camera,s.root).length,0);s.dispose();
});
test('two same-name rendered objects with node/way ID collisions remain two photo subjects',()=>{
 const s=scene(),objects=[['node',-2],['way',2]].map(([type,x])=>({objectId:osmObjectId(type,42),name:'相同名字',sourceKeys:[type+'/42'],roots:[s.box(x)]})),subjects=visibleObjectSubjects(objects,s.camera,s.root);
 assert.equal(subjects.length,2);assert.deepEqual(new Set(subjects.map(s=>s.objectId)),new Set(['osm:node/42','osm:way/42']));s.dispose();
});
test('saved photos keep typed source/version and owned location snapshots while declared legacy aliases keep their first original',()=>{
 const journey=createJourney({saved:{subjects:{'osm:52072595':{key:'osm:52072595',name:'平和堂',firstPhotoId:'old'}}}}),meta={id:'new',placeBinding:{objectId:'osm:way/52072595',levelRef:ref('osm:way/52072595')},visibleSubjects:[{objectId:'osm:way/52072595',osmType:'way',osmId:'52072595',name:'平和堂',visibleSamples:2,legacySubjectKeys:['osm:52072595'],sourceRefs:[{version:'source-v1'}]}]};
 journey.savedPhoto(meta);meta.placeBinding.objectId='changed';meta.visibleSubjects[0].sourceRefs[0].version='changed';const saved=journey.snapshot();assert.equal(saved.photos.new.placeBinding.objectId,'osm:way/52072595');assert.equal(saved.photos.new.subjects[0].sourceRefs[0].version,'source-v1');assert.equal(saved.subjects['osm:way/52072595'].firstPhotoId,'old');assert.equal(saved.subjects['osm:52072595'],undefined);assert.equal(completedLookout(PHOTO_LOOKOUTS[0],saved),true);
});
test('conflicting photo source identity is rejected before any progress is stored',()=>{
 const journey=createJourney();assert.throws(()=>journey.savedPhoto({id:'bad',visibleSubjects:[{objectId:'osm:node/42',osmType:'way',osmId:'42',name:'不同对象',visibleSamples:3}]}),/identity mismatch/);assert.equal(Object.keys(journey.snapshot().photos).length,0);
});
test('heritage assembly survives a renamed POI ID and missing model field through its exact source identity',()=>{
 const original=JSON.parse(readFileSync(new URL('../data/pois.json',import.meta.url))).records.find(p=>p.id==='cs-prd-4bedd46839'),p={...original,id:'new-provider-id',model:null},entry={ix:-7,iz:1,originX:-7168,originZ:1024,terrain:JSON.parse(readFileSync(new URL('../data/chunks/-7_1.json',import.meta.url))).terrain};
 assert.equal(heritageBindingForPoi(p).id,'aiwan-pavilion');const sites=heritageSitesForEntry(entry,{buildings:[]},[p],()=>96),site=sites.find(s=>s.id==='aiwan-pavilion');assert.ok(site);assert.equal(site.poiId,'new-provider-id');assert.equal(site.objectId,'osm:node/4394591392');assert.deepEqual(site.frame.centre,[original.world.x,original.world.z]);
});
