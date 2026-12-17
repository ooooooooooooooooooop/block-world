import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {classifyLandmark,createLandmark,createMuseumExterior,setLandmarkTime} from '../src/landmarks.mjs';
import {heritageSitesForEntry,memorialFacadesForEntry} from '../src/heritage-sites.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {createSourceModelKit,sourceModelColliders} from '../src/source-model-sites.mjs';
import {createModelLibrary} from '../src/model-assets.mjs';
import {createWuyiKit} from '../src/wuyi.mjs';
import {createBuildingGeometry} from '../src/building-facade.mjs';
import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';
import {IFS_CIRCULATION} from '../src/wuyi-circulation-plan.mjs';
import {resolveWuyiHeight} from '../src/wuyi-heights.mjs';
import {disposeTree,mergeStaticMeshes,sampleTerrain,sampleBaseTerrain} from '../src/world.mjs';
import {poiObjectId} from '../src/place-bindings.mjs';
import {visibleObjectSubjects} from '../src/scene-subjects.mjs';
import {isOrangeMidNorth} from '../src/orange-mid-north.mjs';
import {createWalkSurfaceIndex} from '../src/walk-spaces.mjs';
import {assembleSourceArchitecture} from '../src/source-architecture.mjs';
import {resolveCityLighting} from '../src/city-lighting.mjs';
import {sampleTimeOfDay} from '../src/time-of-day.mjs';

const json = path => JSON.parse(readFileSync(path));
const pois = json('data/pois.json').records;
const modes = ['day','sunset','night','day'];

test('Orange Isle mid/north porch accents batch by site and switch without changing geometry or occupancy',()=>{
 const kit=createHeritageKit({signs:false});
 for(const key of ['-5_1','-5_2']){
  const data=json('data/chunks/'+key+'.json');
  const entry={...data,originX:data.ix*1024,originZ:data.iz*1024,group:new T.Group()};
  kit.prepare(entry,data,pois,sampleBaseTerrain);
  for(const site of entry.heritageSites.filter(isOrangeMidNorth)){
   const {group}=kit.assemble(site,entry,(x,z)=>sampleBaseTerrain(entry,x,z));
   entry.group.add(group);
   const index=createWalkSurfaceIndex(group),occupancy=structuredClone(index.obstacles);
   const accents=group.children.filter(o=>o.material.userData.heritageLighting);
   assert.equal(accents.length,site.building?5:site.tablet?0:1);
   const material=accents[0]?.material;
   assert.ok(accents.every(o=>o.material===material));
   if(material){
    assert.equal(material.userData.heritageLighting.role,'porch');
    mergeStaticMeshes(group,material);
    assert.equal(group.children.filter(o=>o.material===material).length,1);
   }
   const children=[...group.children],geometries=children.map(o=>o.geometry);
   assert.ok(children.every(o=>o.isMesh&&!o.castShadow));
   for(const [i,mode] of modes.entries()){
    kit.setTime(mode);
    if(material)assert.equal(material.emissiveIntensity,[0,.04,.13,0][i]);
    assert.deepEqual(group.children,children);
    assert.deepEqual(group.children.map(o=>o.geometry),geometries);
    assert.deepEqual(index.obstacles,occupancy);
   }
   index.dispose();
  }
  disposeTree(entry.group);
 }
 kit.dispose();
});

test('Wentian porch accents share material and keep geometry, collisions and batch counts through four time modes',()=>{
  const kit=createHeritageKit({signs:false}),data=json('data/chunks/-5_3.json');
  const entry={...data,originX:data.ix*1024,originZ:data.iz*1024,group:new T.Group()};
  kit.prepare(entry,data,pois,sampleBaseTerrain);
  const site=entry.heritageSites.find(s=>s.id==='wentian-platform');
  const {group}=kit.assemble(site,entry,(x,z)=>sampleBaseTerrain(entry,x,z));
  const accented=group.children.filter(m=>m.material?.userData.heritageLighting?.role==='porch');
  assert.equal(accented.length,2);
  assert.equal(accented[0].material,accented[1].material);
  const material=accented[0].material;
  assert.equal(material.emissive.getHex(),0xffce8c);
  for(const m of new Set(group.children.map(o=>o.material)))mergeStaticMeshes(group,m);
  const children=[...group.children],geometry=children.map(o=>o.geometry),colliders=structuredClone(entry.furniture);
  assert.ok(children.every(o=>!o.isLight&&!o.castShadow));
  for(const [i,mode] of modes.entries()){
   kit.setTime(mode);
   assert.equal(material.emissiveIntensity,[0,.04,.13,0][i]);
   assert.deepEqual(group.children,children);
   assert.deepEqual(group.children.map(o=>o.geometry),geometry);
   assert.deepEqual(entry.furniture,colliders);
  }
  disposeTree(group);kit.dispose();
});

test('Tianxin visual preserves catalog identity, bounds, photography and legacy rays', () => {
  const poi = pois.find(p => p.id === 'cs-a-2025-0022');
  const wall = pois.find(p => p.id === 'cs-prd-e4f8ac08be');
  assert.equal(poiObjectId(poi),'osm:way/481120086');
  const baseline = createLandmark(poi);
  const referenceCamera = new T.PerspectiveCamera(50, 1, .1, 200);
  referenceCamera.position.copy(baseline.position).add(new T.Vector3(5,15,32));
  referenceCamera.lookAt(baseline.position.clone().add(new T.Vector3(-4,8,-3)));
  const photo = root => visibleObjectSubjects([{objectId:poiObjectId(poi),name:poi.name,roots:[root]}],referenceCamera,root);
  const ray = new T.Raycaster(baseline.position.clone().add(new T.Vector3(-4,25,-3.5)),new T.Vector3(0,-1,0));
  const hits = root => ray.intersectObject(root,true).map(h => h.distance);
  const originalBounds = new T.Box3().setFromObject(baseline), originalHits = hits(baseline), originalPhoto = photo(baseline);
  assert.ok(originalHits.length && originalPhoto.length);
  for (let i=0; i<10; i++) {
    const refined = createLandmark(poi,{time:'night',refineTianxin:true}), mesh = refined.children.at(-1);
    assert.deepEqual(new T.Box3().setFromObject(refined),originalBounds);
    for (const material of new Set(refined.children.map(o=>o.material))) mergeStaticMeshes(refined,material);
    assert.equal(refined.children.length,7);
    assert.deepEqual(hits(refined),originalHits);
    assert.deepEqual(photo(refined),originalPhoto);
    assert.ok(refined.children.slice(0,6).every(o => o.visible));
    assert.equal(refined.children.filter(o => o.material.visible).length,2);
    assert.equal(refined.userData.verification,'unverified-graybox');
    assert.deepEqual(mesh.userData,{estimated:true,decorativeVisual:true});
    assert.ok(mesh.geometry.attributes.position.count/3 <= 1500);
    assert.equal(mesh.castShadow,false);
    assert.equal(mesh.material.emissiveIntensity,.23);
    for (const [j,mode] of modes.entries()) {
      setLandmarkTime(refined,mode);
      assert.equal(mesh.material.emissiveIntensity,[0,.07,.23,0][j]);
    }
    let geometryDisposals=0, materialDisposals=0;
    mesh.geometry.addEventListener('dispose',()=>geometryDisposals++);
    mesh.material.addEventListener('dispose',()=>materialDisposals++);
    disposeTree(refined);
    assert.deepEqual([geometryDisposals,materialDisposals],[1,1]);
  }
  assert.equal(poiObjectId(wall),'osm:way/1220125977');
  assert.equal(classifyLandmark(wall),null);
  for(const refineTianxin of [false,true]){
    assert.equal(createLandmark(wall,{refineTianxin}),null);
    assert.equal(createLandmark({...wall,model:'tianxin-ge'},{refineTianxin}),null);
  }
  disposeTree(baseline);
});

test('both museum glazing batches blend emissive output across the three time presets',()=>{
  const data=json('data/chunks/-6_8.json');
  for(const id of ['1272447370','1272447369']){
    const entry={key:data.key,originX:data.ix*1024,originZ:data.iz*1024,buildings:[],surfaceEvidence:[]};
    const building=data.buildings.find(b=>b.id===id);
    const {root,evidence}=createMuseumExterior(building,entry,()=>36);
    assert.ok(root.userData.estimated&&root.userData.curated&&evidence.estimated&&evidence.curated);
    assert.deepEqual(entry.surfaceEvidence[0].footprint,building.polygon);
    for(const material of new Set(root.children.map(o=>o.material)))mergeStaticMeshes(root,material);
    assert.equal(root.children.length,2);
    assert.ok(root.children.every(o=>o.isMesh&&!o.isPointLight));
    const finish=root.userData.museumFinish;
    for(const [i,mode] of modes.entries()){
      setLandmarkTime(root,mode);
      assert.equal(finish.emissiveIntensity,[0,.16,.32,0][i]);
    }
    for(const [a,b,expected] of [['day','sunset',.08],['sunset','night',.24]]){
      setLandmarkTime(root,{pmrem:{a,b,weight:.5}});
      assert.ok(Math.abs(finish.emissiveIntensity-expected)<1e-12);
    }
    disposeTree(root);
  }
});

test('source museum GLBs light only glazing without changing visible submissions',async t=>{
  const dir='assets/models/landmarks/',catalog=json(dir+'catalog.json');
  catalog.sites=catalog.sites.filter(s=>s.id!=='orange-isle-sculpture');
  catalog.models=catalog.models.filter(m=>catalog.sites.some(s=>s.modelId===m.id));
  t.mock.method(globalThis,'fetch',async url=>({ok:true,json:()=>json(dir+url.split('/').at(-1))}));
  const library=await createModelLibrary(catalog,{load:url=>{
    const data=readFileSync(dir+url.split('/').at(-1));
    return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
  }});
  const kit=await createSourceModelKit({loadModels:async()=>library});
  t.after(kit.dispose);
  for(const site of catalog.sites){
    const entry={originX:Math.floor(site.x/1024)*1024,originZ:Math.floor(site.z/1024)*1024,terrain:{size:1024},group:new T.Group()};
    kit.prepare(entry,()=>10);
    kit.decorate(entry,()=>10);
    const root=entry.sourceModels.find(m=>m.id===site.id).root;
    const parts=library.get(site.modelId).parts;
    const glassIndex=parts.findIndex(part=>part.material.name==='glazing');
    assert.ok(glassIndex>=0,site.id);
    const glass=root.children[glassIndex].material;
    assert.notEqual(glass,parts[glassIndex].material);
    assert.equal(glass.name,'glazing');
    assert.equal(glass.emissive.getHex(),0xffd6a0);
    const baseline=root.clone(false);
    baseline.add(...parts.map(part=>new T.Mesh(part.geometry,part.material)));
    const camera=new T.PerspectiveCamera(45,1,.1,1000);
    camera.position.copy(root.position).add(new T.Vector3(100,100,380));
    camera.lookAt(root.position);camera.updateMatrixWorld();
    const frustum=new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const submissions=group=>{
      let draws=0,lights=0;
      group.updateMatrixWorld();
      group.traverseVisible(object=>{
        if(object.isPointLight)lights++;
        if(!object.isMesh||!frustum.intersectsObject(object)||!object.material.visible)return;
        assert.equal(Array.isArray(object.material),false);
        draws+=object.material.side===T.DoubleSide&&object.material.transparent&&!object.material.forceSinglePass?2:1;
      });
      return {draws,lights};
    };
    const expected=submissions(baseline);
    assert.ok(expected.draws>0);
    assert.equal(expected.lights,0);
    for(const [mode,intensity] of [['day',0],['sunset',.16],['night',.32],['day',0]]){
      kit.setTime(mode);
      assert.deepEqual(submissions(root),expected,site.id);
      root.children.forEach((mesh,i)=>{
        assert.equal(mesh.geometry,parts[i].geometry);
        assert.equal(mesh.material.emissiveIntensity,i===glassIndex?intensity:0);
        if(i!==glassIndex)assert.equal(mesh.material,parts[i].material);
      });
      assert.equal(parts[glassIndex].material.emissiveIntensity,0);
    }
    for(const [a,b,intensity] of [['day','sunset',.08],['sunset','night',.24]]){
      kit.setLightingSample({pmrem:{a,b,weight:.5}});
      assert.ok(Math.abs(glass.emissiveIntensity-intensity)<1e-12,site.id);
    }
    const disposals={glass:0,template:0,geometry:0};
    glass.addEventListener('dispose',()=>disposals.glass++);
    parts[glassIndex].material.addEventListener('dispose',()=>disposals.template++);
    parts[glassIndex].geometry.addEventListener('dispose',()=>disposals.geometry++);
    kit.releaseEntry(entry);
    disposeTree(entry.group);
    kit.releaseEntry(entry);
    assert.deepEqual(disposals,{glass:1,template:0,geometry:0});
    const reload={originX:entry.originX,originZ:entry.originZ,terrain:entry.terrain,group:new T.Group()};
    kit.prepare(reload,()=>10);kit.decorate(reload,()=>10);
    const reloaded=reload.sourceModels.find(m=>m.id===site.id).root.children[glassIndex].material;
    assert.notEqual(reloaded,glass);
    assert.equal(reloaded.emissiveIntensity,glass.emissiveIntensity);
    reloaded.addEventListener('dispose',()=>disposals.glass++);
    t.after(()=>assert.deepEqual(disposals,{glass:2,template:1,geometry:1}));
  }
});

test('sculpture maintains its Lambert program, collider and texture ownership over ten reloads', async t => {
  const dir='assets/models/landmarks/', catalog=json(dir+'catalog.json'), textures=new Map();
  t.mock.method(globalThis,'fetch',async url => ({ok:true,json:()=>json(dir+url.split('/').at(-1))}));
  const kit=await createSourceModelKit({loadModels:async () => createModelLibrary(catalog,{load:async url => {
    const definition=catalog.models.find(m=>m.url===url);
    const map=new T.DataTexture(new Uint8Array([255,255,255,255]),1,1);
    textures.set(definition.id,map);
    const scene=new T.Group();
    scene.add(new T.Mesh(new T.BoxGeometry(...definition.metres),new T.MeshStandardMaterial({map,side:T.DoubleSide})));
    return {scene};
  }})});
  const site=catalog.sites.find(s=>s.id==='orange-isle-sculpture'), map=textures.get(site.modelId);
  let mapDisposals=0, materialDisposals=0, geometryDisposals=0, material, geometry, shader;
  map.addEventListener('dispose',()=>mapDisposals++);
  kit.setTime('night');
  for(let i=0;i<10;i++) {
    const entry={originX:Math.floor(site.x/1024)*1024,originZ:Math.floor(site.z/1024)*1024,terrain:{size:1024},group:new T.Group()};
    kit.prepare(entry,()=>10);
    kit.decorate(entry,()=>10);
    const record=entry.sourceModels.find(m=>m.id===site.id), mesh=record.root.children[0];
    const boxes=json(dir+catalog.models.find(m=>m.id===site.modelId).collisionUrl.split('/').at(-1)).boxes;
    assert.deepEqual(entry.furniture.slice(0,boxes.length),sourceModelColliders(site,boxes,record.pose.y));
    if (!material) {
      ({material,geometry}=mesh);
      material.addEventListener('dispose',()=>materialDisposals++);
      geometry.addEventListener('dispose',()=>geometryDisposals++);
      const template=T.ShaderLib.lambert;
      shader={uniforms:{},vertexShader:template.vertexShader,fragmentShader:template.fragmentShader};
      material.onBeforeCompile(shader);
      assert.match(shader.vertexShader,/sculptureHeight = position.y/);
      assert.match(shader.fragmentShader,/totalEmissiveRadiance \+= sculptureColor/);
    }
    assert.equal(mesh.material,material);
    assert.equal(mesh.geometry,geometry);
    assert.equal(material.isMeshLambertMaterial,true);
    assert.equal(material.side,T.DoubleSide);
    assert.equal(material.map,map);
    assert.deepEqual(shader.uniforms.sculptureStrengths.value.toArray(),[.16,.08]);
    disposeTree(entry.group);
    assert.deepEqual([mapDisposals,materialDisposals,geometryDisposals],[0,0,0]);
  }
  for(const museum of catalog.sites.filter(s=>s!==site)) {
    const e={originX:Math.floor(museum.x/1024)*1024,originZ:Math.floor(museum.z/1024)*1024,terrain:{size:1024},group:new T.Group()};
    kit.prepare(e,()=>10);kit.decorate(e,()=>10);
    const museumMaterial=e.sourceModels.find(m=>m.id===museum.id).root.children[0].material;
    assert.equal(museumMaterial.userData.sculptureLighting,undefined);
    assert.equal(museumMaterial.map,textures.get(museum.modelId));
    disposeTree(e.group);
  }
  for(const [i,mode] of modes.entries()) {
    kit.setTime(mode);
    assert.deepEqual(shader.uniforms.sculptureStrengths.value.toArray(),[[0,0],[.055,.025],[.16,.08],[0,0]][i]);
  }
  kit.dispose();
  assert.deepEqual([mapDisposals,materialDisposals,geometryDisposals],[1,1,1]);
});

test('IFS preserves individual source ribbons after batching and lights only their top bands', t => {
  const document = {documentElement:{},defaultView:{getComputedStyle:()=>({getPropertyValue:()=>''})}};
  document.createElement = () => {
    const canvas={width:256,height:256,ownerDocument:document};
    const context=new Proxy({canvas,measureText:text=>({width:String(text).length*20})},{get:(o,k)=>k in o?o[k]:()=>{}});
    canvas.getContext=()=>context;
    return canvas;
  };
  globalThis.document=document;
  t.after(()=>Reflect.deleteProperty(globalThis,'document'));
  const chunk=json('data/chunks/-3_0.json'), kit=createWuyiKit();
  kit.setTime('night');
  let crown;
  for (const [id,count] of [['527545453',6],['527545451',2]]) {
    const building=chunk.buildings.find(b=>String(b.id)===id), entry={key:'-3_0',originX:-3072,originZ:0,buildingBases:new Map([[IFS_CIRCULATION.buildingId,60]])};
    const geometry=createBuildingGeometry(building,entry,resolveWuyiHeight(building)).geometry;
    const group=kit.detailBuilding(building,geometry,60,entry,{sampleGround:()=>60});
    const ribbons=group.children.filter(mesh=>mesh.name==='source-contour-ribbon');
    assert.equal(ribbons.length,count);
    assert.ok(ribbons.slice(0,-1).every(o=>!o.material.userData.crownLighting));
    const top=ribbons.at(-1);
    crown??=top.material;
    assert.equal(top.material,crown);
    assert.equal(top.position.y,60+group.userData.contourRibbons.topMeters-.8);
    assert.equal(crown.emissiveIntensity,.32);
    for(const base of new Set(group.children.filter(o=>o.isMesh).map(o=>o.material)))mergeStaticMeshes(group,base);
    assert.equal(group.children.filter(o=>o.name==='source-contour-ribbon').length,count);
    disposeTree(group);
  }
  for(const [i,mode] of modes.entries()) {
    kit.setTime(mode);
    assert.equal(crown.emissiveIntensity,[0,.07,.32,0][i]);
  }
  let disposed=0;
  crown.addEventListener('dispose',()=>disposed++);
  kit.dispose();
  assert.equal(disposed,1);
});

test('heritage lights only existing roof slots, ceilings and window backing in selected sites', () => {
  const kit=createHeritageKit({signs:false}), illuminated=new Set(), found=new Map();
  kit.setTime('night');
  for(const key of ['-7_1','-4_1','-5_3']) {
    const data=json('data/chunks/'+key+'.json');
    const entry={...data,key,originX:data.ix*1024,originZ:data.iz*1024,group:new T.Group()};
    const sites=heritageSitesForEntry(entry,data,pois,(x,z)=>sampleBaseTerrain(entry,x,z));
    entry.siteGrading=createSiteGrading(heritageGradingFields(sites,data),entry,(x,z)=>sampleBaseTerrain(entry,x,z));
    kit.decorate({...entry,heritageSites:sites},data,pois,sampleTerrain);
    for(const group of entry.group.children.filter(g=>g.name.startsWith('heritage-'))) {
      const byRole={};
      group.traverse(o=>{
        if (!o.isMesh) return;
        const materials=Array.isArray(o.material)?o.material:[o.material];
        materials.forEach((material,i)=>{
          const light=material.userData.heritageLighting;
          if (!light) return;
          assert.equal(material.emissiveIntensity,light.night);
          assert.equal(light.estimated,true);
          if (Array.isArray(o.material)) assert.equal(i,1);
          if (light.role==='window') {
            const weighted=o.geometry.attributes.heritageLightWeight;
            if (weighted?.getX(0)===0) assert.match(o.name,/-gable-/);
            else assert.match(o.name,/[:-]window(?:-\d+)?$|-back$/);
          }
          illuminated.add(material);
          byRole[light.role]=(byRole[light.role]??0)+1;
        });
      });
      found.set(group.name.slice('heritage-'.length),byRole);
      if (group.name==='heritage-dufu-pavilion') {
        const weighted=group.children.find(o=>o.material?.userData.heritageLighting?.vertexWeighted).material;
        mergeStaticMeshes(group,weighted);
        const batches=group.children.filter(o=>o.material===weighted);
        assert.equal(batches.length,1);
        const weights=batches[0].geometry.attributes.heritageLightWeight.array;
        assert.ok(weights.includes(0) && weights.includes(1));
      }
    }
    disposeTree(entry.group);
  }
  assert.equal(found.get('dufu-pavilion').eave,3);
  assert.equal(found.get('dufu-pavilion').porch,2);
  assert.ok(found.get('dufu-pavilion').window);
  assert.equal(found.get('aiwan-pavilion').eave,2);
  assert.ok(found.get('aiwan-pavilion').window && found.get('aiwan-pavilion').porch);
  assert.ok(found.get('orange-wangjiang-1546045032').eave);
  assert.ok(found.get('orange-wangjiang-1546045035').porch);
  for(const id of ['academy-axis','academy-library','academy-dacheng']) {
    assert.ok(found.get(id).window && found.get(id).eave);
  }
  assert.ok(found.get('academy-hexi').eave);
  assert.equal(found.get('academy-hexi').window,undefined);
  assert.ok([...found].some(([id,roles])=>!(/^(dufu|aiwan|academy|orange-wangjiang)/.test(id))&&Object.keys(roles).length===0));
  for(const mode of modes) {
    kit.setTime(mode);
    for(const material of illuminated) assert.equal(material.emissiveIntensity,material.userData.heritageLighting[mode]);
  }
  kit.setTime('invalid');
  for(const material of illuminated) assert.equal(material.emissiveIntensity,0);
  kit.dispose();
});

test('source compounds reuse night lighting batches and roof slots across lighting and chunk reloads',t=>{
  const surfaces=createPixelPalette(),kit=createHeritageKit({signs:false,surfaces}),materialDisposals=new Map(),finishDisposals=new Map();
  t.after(kit.dispose);
  t.after(surfaces.dispose);
  const samples=[12,17.5,18.5,23].map(hour=>sampleTimeOfDay(hour,'clear',resolveCityLighting));
  const cases=[
    ['-3_-4','kaifu-temple',297],['-5_-1','isle-gongji',64],['-4_-1','isle-jiangshen',6],
    ['-8_7','yanghu-egret-tower',56],['-6_3','houhu-t-art',40],['-11_2','taohualing-north-precinct',81],
    ['-4_3','qiatongxue-square',0],['-3_0','huangxing-central-square',0],['-14_-1','meixi-ocean-park',0],
    ['2_9','botanical-tianjiyuan',0,[0,1]],['-3_9','hunan-geological-museum',0,[1,3]],
  ];
  for(const [key,id,windowCount,glassShells] of cases){
    const data=json('data/chunks/'+key+'.json');
    const makeEntry=()=>{
      const entry={...data,key,originX:data.ix*1024,originZ:data.iz*1024,group:new T.Group()};
      kit.prepare(entry,data,pois,sampleBaseTerrain);
      entry.siteGrading=createSiteGrading(heritageGradingFields(entry.heritageSites,data),entry,
        (x,z)=>sampleBaseTerrain(entry,x,z));
      return entry;
    };
    const assemble=(entry,lit)=>{
      const site=entry.heritageSites.find(s=>s.id===id),heightAt=(x,z)=>sampleTerrain(entry,x,z);
      const baselineMaterials=new Map();
      const material=(_,role)=>{
        if(!baselineMaterials.has(role))baselineMaterials.set(role,new T.MeshStandardMaterial({
          ...site.materialOptions?.[role],name:role,visible:role!=='section-cap',
        }));
        return baselineMaterials.get(role);
      };
      const {group,gateRoot}=lit?kit.assemble(site,entry,heightAt):
        assembleSourceArchitecture(site,entry,{material,heightAt,profile:kit.profile,signs:false});
      entry.group.add(group);
      if(gateRoot)entry.group.add(gateRoot);
      return entry.group;
    };
    const batch=root=>{
      const groups=[];root.traverse(group=>{if(group.isGroup)groups.push(group);});
      for(const group of groups){
        for(const material of new Set(group.children.filter(o=>o.isMesh&&!o.isInstancedMesh).map(o=>o.material))){
          mergeStaticMeshes(group,material,{volumeTriangles:8192});
        }
      }
    };
    const baseline=assemble(makeEntry(),false);
    const baselineEmission=new Map();
    baseline.traverse(o=>{if(o.isMesh)baselineEmission.set(o.name,
      (Array.isArray(o.material)?o.material:[o.material]).map(m=>m.emissive?.getHex()??0));});
    batch(baseline);
    const bounds=new T.Box3().setFromObject(baseline),centre=bounds.getCenter(new T.Vector3());
    const camera=new T.PerspectiveCamera(45,1,.1,2000);
    camera.position.copy(centre).add(new T.Vector3(1,.6,2).multiplyScalar(bounds.getSize(new T.Vector3()).length()));
    camera.lookAt(centre);camera.updateMatrixWorld();
    const frustum=new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const submissions=root=>{
      let draws=0,lights=0;
      root.updateMatrixWorld();
      root.traverseVisible(o=>{
        if(o.isPointLight)lights++;
        if(!o.isMesh||o.frustumCulled&&!frustum.intersectsObject(o))return;
        const calls=m=>!m?.visible?0:m.transparent&&m.side===T.DoubleSide&&!m.forceSinglePass?2:1;
        draws+=Array.isArray(o.material)?o.geometry.groups.reduce((n,g)=>n+calls(o.material[g.materialIndex]),0):calls(o.material);
      });
      return {draws,lights};
    };
    const expected=submissions(baseline);
    let baselineWindowBatches=0,baselineGlassBatches=0;
    baseline.traverse(o=>{
      if(o.material?.name==='dark')baselineWindowBatches++;
      if(o.material?.name==='glass')baselineGlassBatches++;
    });
    if(windowCount)assert.ok(baselineWindowBatches>0,id);
    if(glassShells)assert.ok(baselineGlassBatches>0,id);
    assert.ok(expected.draws>0);
    assert.equal(expected.lights,0);
    disposeTree(baseline);
    let pooled,poolSize;
    for(let load=0;load<2;load++){
      kit.setLightingSample(samples[2]);
      const root=assemble(makeEntry(),true),illuminated=new Set();
      let windows=0,eaves=0;
      const glowingShells=new Set();
      root.traverse(o=>{
        if(o.isPointLight)assert.fail('Added PointLight at '+id);
        if(!o.isMesh)return;
        const {heritageLightWeight:weights,normal}=o.geometry.attributes;
        const materials=Array.isArray(o.material)?o.material:[o.material];
        materials.forEach((m,i)=>{
          const finish=m.roughnessMap;
          if(finish?.name.startsWith('heritage-')){
            assert.equal(m.bumpMap,finish);
            assert.ok(m.roughness>0&&m.bumpScale>0);
            if(!finishDisposals.has(finish)){
              finishDisposals.set(finish,0);
              finish.addEventListener('dispose',()=>finishDisposals.set(finish,finishDisposals.get(finish)+1));
            }
          }
          const light=m.userData.heritageLighting;
          if(!light){
            // Huangxing already has emissive LED panels, preserved in both assemblies.
            const existingLed=id==='huangxing-central-square'&&(o.name.endsWith(':shell-6-0')||
              o.name.endsWith(':shell-26-0')||o.name.endsWith(':shell-27-0'));
            assert.equal(m.emissive?.getHex()??0,existingLed?baselineEmission.get(o.name)?.[i]??0:0,o.name);
            if(weights)for(const g of o.geometry.groups.filter(g=>g.materialIndex===i)){
              assert.ok(weights.array.subarray(g.start,g.start+g.count).every(w=>w===0),o.name);
            }
            return;
          }
          illuminated.add(m);
          if(light.role==='window'){
            assert.match(o.name,/:window-\d+$/);
            assert.equal(m.emissive.getHex(),0xffd895);
            windows++;
          }else if(light.role==='glass'){
            assert.equal(light.vertexWeighted,true);
            assert.equal(m.emissive.getHex(),0xffd895);
            const shell=o.name.match(/:shell-(\d+)-\d+$/);
            const glows=shell&&glassShells.includes(Number(shell[1]));
            const sideFaces=glows&&o.geometry.groups.find(g=>g.materialIndex===1);
            if(glows){
              assert.ok(sideFaces?.count>0,o.name);
              glowingShells.add(Number(shell[1]));
            }
            for(let j=0;j<weights.count;j++){
              const side=sideFaces&&j>=sideFaces.start&&j<sideFaces.start+sideFaces.count;
              assert.equal(weights.getX(j),side?1:0,o.name);
            }
          }else{
            assert.equal(light.role,'eave');
            assert.equal(m.emissive.getHex(),0xffc477);
            assert.match(o.name,/:source-roof-\d+$/);
            assert.equal(i,1);
            assert.equal(light.vertexWeighted,true);
            const {start,count}=o.geometry.groups.find(g=>g.materialIndex===1);
            let underside=0,rim=0;
            for(let j=start;j<start+count;j++){
              const y=normal.getY(j);
              assert.ok(y<=0,o.name);
              assert.equal(weights.getX(j),y<0?1:0,o.name);
              if(y<0)underside++;else rim++;
            }
            assert.ok(underside>0&&rim>0,o.name);
            eaves++;
          }
        });
      });
      assert.equal(windows,windowCount,id);
      if(glassShells)assert.deepEqual([...glowingShells],glassShells,id);
      else assert.ok(eaves>0,id);
      assert.equal([...illuminated].filter(m=>m.userData.heritageLighting.role==='window').length,Number(windowCount>0),id);
      if(load===0){
        pooled=illuminated;poolSize=kit.evidence().materials;
        for(const m of pooled){
          materialDisposals.set(m,0);
          m.addEventListener('dispose',()=>materialDisposals.set(m,materialDisposals.get(m)+1));
        }
      }else{
        assert.deepEqual(illuminated,pooled);
        assert.equal(kit.evidence().materials,poolSize);
      }
      batch(root);
      let windowBatches=0,glassBatches=0;
      root.traverse(o=>{
        const role=o.material?.userData?.heritageLighting?.role;
        if(role==='window')windowBatches++;
        if(role==='glass')glassBatches++;
      });
      assert.equal(windowBatches,windowCount?baselineWindowBatches:0,id);
      assert.equal(glassBatches,glassShells?baselineGlassBatches:0,id);
      const checkSample=({pmrem:{a,b,weight}})=>{
        for(const m of illuminated){
          const light=m.userData.heritageLighting;
          assert.ok(Math.abs(m.emissiveIntensity-(light[a]*(1-weight)+light[b]*weight))<1e-12,id);
        }
        assert.deepEqual(submissions(root),expected,id);
      };
      checkSample(samples[2]); // A newly built chunk inherits the current clock sample.
      for(const mode of modes){
        kit.setTime(mode);
        checkSample({pmrem:{a:mode,b:mode,weight:0}});
      }
      for(const sample of samples){
        kit.setLightingSample(sample);
        checkSample(sample);
      }
      const released=new Map();
      root.traverse(o=>{
        if(!o.geometry||o.userData.sharedGeometry||released.has(o.geometry))return;
        released.set(o.geometry,0);
        o.geometry.addEventListener('dispose',()=>released.set(o.geometry,released.get(o.geometry)+1));
      });
      disposeTree(root);
      assert.ok(released.size>0&&[...released.values()].every(n=>n===1),id);
      assert.ok([...materialDisposals.values()].every(n=>n===0),id);
    }
  }
  assert.ok(finishDisposals.size>=2);
  assert.ok([...finishDisposals.values()].every(n=>n===0));
  t.after(()=>{
    assert.ok([...materialDisposals.values()].every(n=>n===1));
    assert.ok([...finishDisposals.values()].every(n=>n===1));
  });
});

test('Dufu Pavilion separates masonry, terrace floor, stone rails and pale walls while memorials pick open viewing spots',()=>{
  const dufuData=json('data/chunks/-4_1.json');
  const dufuEntry={...dufuData,key:'-4_1',originX:dufuData.ix*1024,originZ:dufuData.iz*1024,group:new T.Group()};
  const dufuSites=heritageSitesForEntry(dufuEntry,dufuData,pois,(x,z)=>sampleBaseTerrain(dufuEntry,x,z));
  const dufu=dufuSites.find(s=>s.id==='dufu-pavilion');
  const p=dufu.appearance.palette;
  assert.notEqual(p.masonry,p.stone);
  assert.notEqual(p.floor,p.stone);
  assert.notEqual(p.floor,p.wall);
  const lum=hex=>new T.Color(hex).getHSL({h:0,s:0,l:0}).l;
  assert.ok(lum(p.masonry)<lum(p.floor)&&lum(p.floor)<lum(p.stone),'masonry < floor < stone lightness ladder');

  const oldTown=json('data/chunks/-4_0.json');
  const oldEntry={...oldTown,key:'-4_0',originX:oldTown.ix*1024,originZ:oldTown.iz*1024};
  const memorials=memorialFacadesForEntry(oldEntry,oldTown.buildings,(x,z)=>sampleBaseTerrain(oldEntry,x,z));
  const hangwuju=memorials.find(m=>m.sourceKey==='way/1527129546');
  const jiayi=memorials.find(m=>m.sourceKey==='way/1561869870');
  assert.ok(hangwuju&&jiayi);
  for(const m of [hangwuju,jiayi]){
    assert.ok(m.clearance.standoff>=1.5,`${m.name} standoff must be >= 1.5m`);
    assert.ok(m.clearance.lateral>=1.5,`${m.name} lateral wall clearance must be >= 1.5m`);
    assert.ok(m.clearance.center>=1.5,`${m.name} center clearance must be >= 1.5m`);
    assert.equal(m.estimated,true);
    assert.equal(m.curated,true);
  }
});
