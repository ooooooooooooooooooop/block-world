import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createFacadeReliefChunk,facadeReliefEdges,planFacadeRelief} from '../src/facade-relief.mjs';
import {createBuildingGeometry,createBuildingKit,FACADE_RULES} from '../src/building-facade.mjs';
import {facadeReferenceColour} from '../src/building-assets.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {disposeTree} from '../src/world.mjs';

const polygon=[[1000,2000],[1024,2000],[1024,2016],[1000,2016]];
const options={baseElevation:40,dimensions:{heightMeters:17.5},roof:{status:'flat',topMeters:17.5},
  rules:FACADE_RULES,roofDetails:true,office:true,seed:3,clearanceY:4.6};

test('relief leaves the clearance band open and exposes world-metre edges for later lighting',()=>{
  const building={polygon};
  const before=structuredClone(building);
  const plan=planFacadeRelief(building,options);
  assert.deepEqual(building,before);
  assert.equal(plan.bands.length,12);
  assert.ok(plan.bands.every(box=>box.size[1]===.25&&box.size[2]===.325));
  const ribs=plan.details.filter(box=>box.kind==='rib');
  assert.equal(ribs.length,16);
  assert.ok(ribs.every(box=>Math.abs(box.centre[1]-box.size[1]/2-44.6)<1e-8&&box.size[2]===.225));
  assert.equal(plan.details.filter(box=>box.kind==='parapet').length,4);
  assert.ok(plan.details.some(box=>box.kind==='tank'));
  assert.equal(plan.details.filter(box=>box.kind==='planting').length,3);
  const edge=facadeReliefEdges(plan);
  assert.equal(edge.bands.length,12);
  assert.equal(edge.corners.length,4);
  assert.equal(edge.crown.length,4);
  assert.ok(edge.bands.some(({start,end})=>start[2]===1999.7&&end[2]===1999.7));
  assert.ok(edge.crown.every(({start,end})=>start[1]===58.4&&end[1]===58.4));
});

test('chunk seams have no fake wall or crown and courtyard normals face the opening',()=>{
  const holes=[[[1002,2004],[1007,2004],[1007,2010],[1002,2010]]];
  const clipped=[[1000,2000],[1012,2000],[1012,2016],[1000,2016]];
  const plan=planFacadeRelief({polygon:clipped,holes,sourceFootprint:{polygon,holes}},options);
  const {bands,crown,corners}=facadeReliefEdges(plan);
  assert.equal(crown.length,7);
  assert.equal(corners.length,6);
  assert.ok(crown.every(({start,end})=>!(start[0]===1012&&end[0]===1012)));
  assert.ok(bands.some(({start,end})=>start[2]===2004.3&&end[2]===2004.3));
  assert.ok(plan.details.every(box=>!['equipment','tank','planting'].includes(box.kind)));
  const pitched=planFacadeRelief({polygon},{...options,roof:{status:'pitched',eavesMeters:13,topMeters:17.5}});
  assert.ok(pitched.details.every(box=>box.kind==='rib'));
  assert.ok(facadeReliefEdges(pitched).crown.every(({start})=>start[1]===53));
});

test('two instance batches enforce quality and chunk-local transforms, ignore picking and dispose',()=>{
  const first=planFacadeRelief({polygon},options);
  const distant=planFacadeRelief({polygon:polygon.map(([x,z])=>[x+401,z])},options);
  const chunk=createFacadeReliefChunk([first,distant],{originX:1000,originZ:2000});
  const [bands,details]=chunk.root.children;
  const observe=()=>[bands.count,details.count];
  assert.equal(chunk.sync(1170,2000,'low'),false);
  assert.deepEqual(observe(),[0,0]);
  assert.equal(chunk.sync(1170,2000,'medium'),true);
  assert.deepEqual(observe(),[first.bands.length,first.details.length]);
  assert.equal(chunk.sync(1170,2000,'medium'),false);
  assert.equal(chunk.sync(1170,2000,'high'),true);
  assert.deepEqual(observe(),[first.bands.length+distant.bands.length,first.details.length+distant.details.length]);
  assert.equal(chunk.sync(1430,2000,'ultra'),false);
  assert.equal(chunk.sync(1430,2000,'high'),true);
  assert.deepEqual(observe(),[distant.bands.length,distant.details.length]);
  chunk.sync(1001,2000,'medium');
  const transform=new THREE.Matrix4();
  bands.getMatrixAt(0,transform);
  const [x,y,z]=first.bands[0].centre;
  assert.ok(new THREE.Vector3().setFromMatrixPosition(transform).distanceTo(new THREE.Vector3(x-1000,y,z-2000))<1e-4);
  const picker=new THREE.Raycaster(new THREE.Vector3(0,y,-8),new THREE.Vector3(0,0,1));
  assert.deepEqual(picker.intersectObject(chunk.root,true),[]);
  const released=[];
  for(const mesh of chunk.root.children){
    assert.equal(mesh.castShadow,true);
    assert.equal(mesh.userData.decorative,true);
    assert.equal(mesh.userData.estimated,true);
    assert.equal(mesh.geometry.index.count,36);
    for(const resource of [mesh,mesh.geometry,mesh.material])resource.addEventListener('dispose',()=>released.push(resource));
  }
  disposeTree(chunk.root);
  assert.equal(new Set(released).size,6);
});

test('city kit opts into palette windows, filtered special profiles, and visual-only roof ownership',()=>{
  const surfaces=createPixelPalette();
  const kit=createBuildingKit({surfaces,enhancedFacades:true,facadeV2:true,facadeReferences:surfaces.getFacadeMeta().references});
  const building={id:1,polygon,tags:{building:'office','roof:access':'yes'}};
  const entry={originX:1000,originZ:2000};
  const {geometry}=createBuildingGeometry(building,entry,options.dimensions);
  const mesh=kit.create(building,geometry,40,entry,options.dimensions,{architecturalTrim:true});
  assert.ok(entry.facadeReliefPlans.length===1);
  assert.ok(entry.facadeReliefPlans[0].details.some(box=>box.kind==='rib'));
  assert.ok(entry.facadeReliefPlans[0].details.every(box=>!['equipment','tank','planting'].includes(box.kind) && box.centre[1]+box.size[1]/2<=40+17.5+1e-3));
  assert.equal(mesh.userData.building.heightMeters,17.5);
  const shader={uniforms:{},vertexShader:THREE.ShaderLib.standard.vertexShader,fragmentShader:THREE.ShaderLib.standard.fragmentShader};
  mesh.material.onBeforeCompile(shader);
  assert.ok(shader.uniforms.cityFacadeReferences.value.isDataTexture);
  assert.match(shader.fragmentShader,/fwidth\(vMapUv\)/);
  assert.match(shader.fragmentShader,/citySlope\*0\.30\*parallax/);
  assert.match(shader.fragmentShader,/cityEnabled\*cityOnset\*cityNightGlow > 0\.001/);
  assert.match(shader.fragmentShader,/cityFilteredFacadeRole/);
  assert.deepEqual(facadeReferenceColour([[{mode:[0,1,2],median:[3,4,5]}, {median:[9,8,7]}]],0,0),[0,1,2]);
  assert.deepEqual(facadeReferenceColour([[null,{median:[9,8,7]}]],0,1),[9,8,7]);
  geometry.dispose();
  kit.dispose();
  surfaces.dispose();
});

test('default family keeps planFacadeRelief output identical to baseline',()=>{
  const baseline=planFacadeRelief({polygon},options);
  const withUndefined=planFacadeRelief({polygon},{...options,family:undefined,storefront:false,attachmentPlanners:[]});
  assert.deepEqual(withUndefined.bands,baseline.bands);
  assert.deepEqual(withUndefined.details,baseline.details);
  assert.deepEqual(withUndefined.edges,baseline.edges);
  assert.deepEqual(withUndefined.bounds.min,baseline.bounds.min);
  assert.deepEqual(withUndefined.bounds.max,baseline.bounds.max);
  const chunk=createFacadeReliefChunk([baseline],{originX:1000,originZ:2000});
  assert.equal(chunk.root.getObjectByName('city-facade-relief-glow'),undefined);
  chunk.setNightWeight(0.8);
  disposeTree(chunk.root);
});

test('attachmentPlanners receive frozen ctx and glow boxes route to city-facade-relief-glow',()=>{
  const seenCtx=[];
  const glowPlan=planFacadeRelief({polygon},{
    ...options,
    storefront:true,
    attachmentPlanners:[
      ctx=>{
        seenCtx.push(ctx);
        assert.ok(Object.isFrozen(ctx));
        assert.ok(Object.isFrozen(ctx.bayStations));
        assert.throws(()=>{ctx.seed=999;},TypeError);
        const requiredKeys=['wall','from','to','wallBase','wallTop','bottom','firstBand','floorHeight',
          'clearanceY','baseElevation','family','seed','storefront','bayStations','point','yaw','hash'];
        for(const k of requiredKeys) assert.ok(k in ctx,`missing ctx.${k}`);
        assert.equal(typeof ctx.point,'function');
        assert.equal(typeof ctx.hash,'function');
        const h=ctx.hash(ctx.seed,ctx.wall.runId,1,0);
        assert.ok(h>=0 && h<1);
        return [{centre:ctx.point((ctx.from+ctx.to)*0.5,2.5,0.6),size:[1.2,0.4,0.2],yaw:ctx.yaw,kind:'shop-sign',glow:true,colour:0xffcc66}];
      },
    ],
  });
  assert.equal(seenCtx.length,4);
  const glowBoxes=glowPlan.details.filter(b=>b.glow);
  assert.equal(glowBoxes.length,4);
  const chunk=createFacadeReliefChunk([glowPlan],{originX:1000,originZ:2000});
  const glowMesh=chunk.root.getObjectByName('city-facade-relief-glow');
  assert.ok(glowMesh);
  assert.equal(glowMesh.material.emissiveIntensity,0.15);
  chunk.sync(1001,2000,'medium');
  assert.equal(glowMesh.count,4);
  assert.equal(glowMesh.visible,true);
  chunk.setNightWeight(1);
  assert.ok(Math.abs(glowMesh.material.emissiveIntensity-1.0)<1e-6);
  chunk.setNightWeight(1);
  chunk.setNightWeight(0);
  assert.ok(Math.abs(glowMesh.material.emissiveIntensity-0.15)<1e-6);
  let lights=0;
  chunk.root.traverse(obj=>{if(obj.isLight)lights++;});
  assert.equal(lights,0);
  disposeTree(chunk.root);
  disposeTree(chunk.root);
});
