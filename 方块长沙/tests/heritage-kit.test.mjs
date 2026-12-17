import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';
import {sampleBaseTerrain} from '../src/world.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {graphSlabGeometry,curvedRoofGeometry,gablePanelGeometry} from '../src/heritage-roofs.mjs';
import {heritageSitesForEntry,HERITAGE_SOURCE_KEYS} from '../src/heritage-sites.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';
import {walkSolid,createWalkSurfaceIndex,walkSurfaceAt} from '../src/walk-spaces.mjs';
import {hitsFurniture,segmentHitsFurniture,sampleTerrain} from '../src/world.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {createCirculation} from '../src/circulation.mjs';
import {createBuildingLevels} from '../src/building-levels.mjs';
const read=p=>JSON.parse(readFileSync(new URL('../'+p,import.meta.url),'utf8')),near=(a,b,e=1e-4)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);
const material=new T.MeshBasicMaterial();
function indexGeometry(g,{rotation=0,mirror=1,x=0,z=0,y=0}={}){const root=new T.Group();root.position.set(x,y,z);root.rotation.y=rotation;root.scale.x=mirror;root.add(walkSolid(new T.Mesh(g,material),{id:'roof',kind:'heritage-solid',mode:'profiled-solid'}));const index=createWalkSurfaceIndex(root),entry={walkSurfaceIndex:index,furniture:index.obstacles};entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);return{root,index,entry};}
const slope=()=>graphSlabGeometry([[-4,4,-3],[4,8,-3],[4,8,3],[-4,4,3]],[[0,1,2],[0,2,3]],{thickness:.2});
test('sloped thin roofs preserve actual local underside rather than a full-height prism',()=>{
 const m=indexGeometry(slope());assert.equal(m.index.obstacles.length,2);assert.equal(m.index.evidence().surfaces,0);
 assert.equal(hitsFurniture(m.entry,-2,0,2),false);assert.equal(hitsFurniture(m.entry,-2,0,4),true);assert.equal(hitsFurniture(m.entry,2,0,2),false);assert.equal(hitsFurniture(m.entry,2,0,7.3),false);
 const top=m.index.obstacles[0];assert.ok(top.heightTriangle.bottom.every((y,i)=>Math.abs(y-top.heightTriangle.top[i]+.2)<1e-5));
});
test('continuous native physics sweep catches a thin roof between far endpoints while preserving under-eave air',()=>{
 const m=indexGeometry(slope());assert.equal(segmentHitsFurniture(m.entry,{x:-20,z:0,y:5.8},{x:20,z:0,y:5.8}),true);
 assert.equal(segmentHitsFurniture(m.entry,{x:-20,z:0,y:1},{x:20,z:0,y:1}),false);assert.equal(segmentHitsFurniture(m.entry,{x:-20,z:0,y:9},{x:20,z:0,y:9}),false);
 assert.equal(segmentHitsFurniture(m.entry,{x:-20,z:0,y:1},{x:20,z:0,y:1},()=>1),false);
});
test('roof edge uses a rounded full body and actual clipped height, not its projected tall bounds',()=>{
 const m=indexGeometry(slope());assert.equal(hitsFurniture(m.entry,-4.46,0,3.8),true);assert.equal(hitsFurniture(m.entry,-4.48,0,3.8),false);
 assert.equal(hitsFurniture(m.entry,-4.4,-3.4,3.8),false);assert.equal(hitsFurniture(m.entry,-2,0,1),false);
});
test('profiled roof transforms and mirrors match raycast height in world metres',()=>{
 for(const rotation of[0,.61])for(const mirror of[1,-1]){const m=indexGeometry(slope(),{rotation,mirror,x:-4096,z:2048,y:20});for(const o of m.index.obstacles){const ray=new T.Raycaster(new T.Vector3(o.x,40,o.z),new T.Vector3(0,-1,0)),h=ray.intersectObject(m.root,true)[0];assert.ok(h);assert.equal(hitsFurniture(m.entry,o.x,o.z,h.point.y-.1),true);assert.equal(hitsFurniture(m.entry,o.x,o.z,h.point.y+.26),false);}}
});
test('annular roofs keep their open throat; pyramids have finite physical tips and no invented support',()=>{
 const annular=indexGeometry(curvedRoofGeometry([{halfU:5,halfV:5,y:4,cornerLift:.8},{halfU:3,halfV:3,y:4.7},{halfU:1.5,halfV:1.5,y:6}],{segments:4}));assert.equal(hitsFurniture(annular.entry,0,0,4.5),false);assert.equal(hitsFurniture(annular.entry,4,0,3.6),true);assert.equal(hitsFurniture(annular.entry,4,0,0),false);
 const pyramid=indexGeometry(curvedRoofGeometry([{halfU:3,halfV:3,y:8,cornerLift:.6},{halfU:2.5,halfV:2.5,y:8.2},{halfU:0,halfV:0,y:11.6}]));assert.ok(pyramid.index.obstacles.length>30);assert.equal(hitsFurniture(pyramid.entry,0,0,11.4),true);assert.equal(pyramid.index.evidence().surfaces,0);
});
test('gable wedge may terminate at zero thickness without sealing the air below its real triangle',()=>{
 const m=indexGeometry(gablePanelGeometry({along:0,halfV:2,shoulderY:5,ridgeY:8}));assert.equal(hitsFurniture(m.entry,0,0,5),true);assert.equal(hitsFurniture(m.entry,0,0,1),false);assert.equal(hitsFurniture(m.entry,0,1.8,7),false);
});
const pois=read('data/pois.json').records;
function real(key,profile={}){
 const data=read(`data/chunks/${key}.json`),[ix,iz]=key.split('_').map(Number),entry={key,ix,iz,originX:ix*1024,originZ:iz*1024,terrain:{...data.terrain,heights:data.terrain.heights.flat()},group:new T.Group(),furniture:[],roads:[],buildings:[]};entry.group.position.set(entry.originX,0,entry.originZ);
 const heightAt=(x,z)=>sampleTerrain(entry,x,z),sites=heritageSitesForEntry(entry,data,pois,heightAt),kit=createHeritageKit({profile,signs:false});entry.siteGrading=createSiteGrading(heritageGradingFields(sites,data),entry,(x,z)=>sampleBaseTerrain(entry,x,z));for(const s of sites)entry.group.add(kit.assemble(s,entry,heightAt).group);entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);entry.furniture.push(...entry.walkSurfaceIndex.obstacles);entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);return{entry,sites,kit};
}
test('two differing real assemblies retain source identity, roof counts, height claims and open/closed structure',()=>{
 const a=real('-7_1'),d=real('-4_1');assert.equal(a.sites.filter(s=>s.id==='aiwan-pavilion').length,1);assert.equal(d.sites.length,1);const [ae]=a.entry.heritage,[de]=d.entry.heritage;
 assert.equal(ae.columns.length,8);assert.equal(ae.columns.filter(c=>c.outerStone).length,4);assert.equal(ae.roofs.length,2);assert.equal(de.roofs.length,3);assert.deepEqual(de.sourceKeys,['way/1304229071','way/1304229072','way/1304229073','way/1554827506','way/1554824410','way/1554824408','way/1554824409']);assert.equal(de.claims.selected.storeys,7);assert.equal(de.claims.selected.heightMeters,32);assert.equal(de.levels.points.length,8);assert.equal(de.decks.length,3);
 for(const m of[a,d]){const e=m.entry.heritage[0],p=m.sites[0].worldPoint(0,0);near(walkSurfaceAt([m.entry],p.x,p.z,e.platform.topY).y,e.platform.topY);near(e.platform.topY-e.platform.mountY,.4);assert.ok(m.entry.walkSurfaceIndex.obstacles.some(o=>o.heightTriangle));assert.equal(m.entry.buildings.length,0);}
 const ap=a.sites[0].worldPoint(0,0);assert.equal(hitsFurniture(a.entry,ap.x,ap.z,ae.platform.topY),false);const dp=d.sites[0].worldPoint(3,3);assert.equal(hitsFurniture(d.entry,dp.x,dp.z,de.platform.topY),false,'actual enclosure walls do not fill the room');
});
test('one component profile change reaches both real roofs and columns while source footprints and named levels stay stable',()=>{
 for(const key of['-7_1','-4_1']){const a=real(key),b=real(key,{roofThickness:.30,columnScale:1.1}),x=a.entry.heritage[0],y=b.entry.heritage[0];assert.deepEqual(x.platform,y.platform);assert.deepEqual(x.levels,y.levels);assert.deepEqual(x.sourceKeys,y.sourceKeys);assert.ok(y.roofs.every(r=>r.thickness===.30));near(y.columns[0].radius/x.columns[0].radius,1.1);assert.ok(b.entry.walkSurfaceIndex.obstacles.some(o=>o.heightTriangle&&o.heightTriangle.top.some((v,i)=>Math.abs(v-o.heightTriangle.bottom[i]-.3)<1e-4)));}
});
test('platform support, outer walls and source tree exclusions share actual world frames and ownership',()=>{
 for(const key of['-7_1','-4_1']){const m=real(key),s=m.sites[0],p=s.worldPoint(0,0);assert.equal(m.kit.suppressesProxy(m.entry,p.x,p.z),true);assert.equal(m.kit.suppressesProxy(m.entry,p.x+100,p.z+100),false);const e=m.entry.heritage[0];for(const r of e.sourceKeys)assert.equal(m.kit.ownsBuilding({assetSource:{key:r}}),true);assert.equal(m.kit.ownsPoi({id:s.poiId}),true);m.entry.walkSurfaceIndex.dispose();assert.equal(m.entry.walkSurfaceIndex.evidence().disposed,true);assert.equal(walkSurfaceAt([m.entry],p.x,p.z,s.platform.topY),null);m.kit.dispose();assert.equal(m.kit.evidence().materials,0);}
});
test('outdoor circulation endpoints sample actual ground rather than copying the interior level',()=>{
 const levels=createBuildingLevels({id:'test',datum:'floor',points:[{id:'floor',kind:'floor',elevationMeters:0},{id:'cap',kind:'cap',elevationMeters:5}]}),from={x:0,z:0,level:'floor',bind:'outdoor-ground'},to={x:8,z:0,level:'floor'},plan={id:'access',finishOffset:0,floors:[],stairs:[{id:'s',from,to,width:2,landingLength:1,maxRiser:.16}],route:{id:'r',width:2,points:[from,to]}};
 const c=createCirculation(plan,{levels,baseElevation:10,heightAt:()=>8});near(c.stairs[0].fromY,8);near(c.stairs[0].toY,10);near(c.path.points[0].y,8);assert.throws(()=>createCirculation(plan,{levels,baseElevation:10}),/actual ground/);
});
test('named level edits reach roofs, enclosures, decks and actual occupation together on both real instances',()=>{
 for(const key of['-7_1','-4_1']){const a=real(key),s=a.sites[0],entry={...a.entry,group:new T.Group(),furniture:[],heritage:[],heritageFootprints:[],circulations:[],pedestrianPaths:[],walkConnections:[]};entry.group.position.set(entry.originX,0,entry.originZ);
  const changed={...s,levels:createBuildingLevels({...s.levels,points:s.levels.points.map(p=>({...p,elevationMeters:p.elevationMeters+(p.elevationMeters>0?.3:0)}))})},kit=createHeritageKit({signs:false}),m=kit.assemble(changed,entry,(x,z)=>sampleTerrain(entry,x,z));entry.group.add(m.group);entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);
  const before=a.entry.heritage[0],after=m.evidence;for(const r of before.roofs){const nr=after.roofs.find(q=>q.id===r.id);near(nr.lowerY-r.lowerY,.3);near(nr.topY-r.topY,.3);}for(const d of before.decks)near(after.decks.find(q=>q.id===d.id).y-d.y,.3);assert.deepEqual(after.platform,before.platform);assert.ok(entry.walkSurfaceIndex.obstacles.some(o=>o.heightTriangle));kit.dispose();a.kit.dispose();
 }
});
