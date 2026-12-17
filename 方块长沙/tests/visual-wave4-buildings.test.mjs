import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {resolveBuildingAsset} from '../src/building-assets.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {createBuildingGeometry,createBuildingKit,createFacadeHalos} from '../src/building-facade.mjs';
import {createCityMaterialLibrary} from '../src/city-materials.mjs';
import {encodeOfficeSeed,evaluateFacadeDetail,FACADE_NIGHT_CLASS,fnv1a24,resolveFacadeLook,unpackFacadeVertexMetadata} from '../src/building-facade-look.mjs';
import {flatRoofDetails,resolveBuildingRoof} from '../src/building-roofs.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {FACADE_VISUAL_RECIPES,FACADE_VISUAL_TILE_SCALE,FACADE_VISUAL_TRIM} from '../src/shared-building-visuals.mjs';

const rectangle=[[1000,20],[1030,20],[1030,36],[1000,36]];
const entry=(originX=0,originZ=0)=>({originX,originZ});
const key=family=>Array.from({length:64},(_,i)=>`way/test-${family}-${i}`).find(s=>fnv1a24(s)%3===0);
function record(type='office',tags={}){
  return {id:'visual-wave4',polygon:rectangle,assetSource:{
    key:key(type),tags:{building:type,height:'45','building:levels':'12',...tags},
  }};
}
function create(kit,b,chunk=entry(),options={}){
  const d=resolveBuildingDimensions(b);
  return kit.create(b,createBuildingGeometry(b,chunk,d).geometry,0,chunk,d,{architecturalTrim:true,sampleGround:()=>0,...options});
}
const look=b=>resolveFacadeLook(b,resolveBuildingAsset(b),resolveBuildingDimensions(b));
const recipeCode=tile=>Math.round((tile-Math.floor(tile))*FACADE_VISUAL_TILE_SCALE);

test('commercial skyline lights offices in groups without reclassifying apartment towers',()=>{
  const tower=look(record('office',{height:'64'}));
  const apartment=look(record('apartments',{height:'64'}));
  assert.equal(tower.nightClass,FACADE_NIGHT_CLASS.WUYI_SKYLINE);
  assert.equal(apartment.nightClass,FACADE_NIGHT_CLASS.DOMESTIC);
  const sample=(bay,floor)=>evaluateFacadeDetail({
    u:bay+0.5,v:floor+0.5,bays:48,cityNightGlow:1,glassAlpha:1,
    officeMarker:encodeOfficeSeed(tower.seed,false),
    metadata:{wallSeed:tower.seed,nightClass:tower.nightClass,swatch:tower.swatch,topFloorCount:256},
  }).emissive;
  let lit=0,total=0,cool=0;
  for(let floor=0;floor<256;floor++){
    for(let bay=0;bay<48;bay+=3){
      const [r,,b]=sample(bay,floor);
      const enabled=r>0;
      assert.equal(sample(bay+1,floor)[0]>0,enabled);
      assert.equal(sample(bay+2,floor)[0]>0,enabled);
      lit+=Number(enabled);
      cool+=Number(enabled&&b>r);
      total++;
    }
  }
  assert.ok(lit/total>=.18&&lit/total<=.26);
  assert.ok(cool/lit>=.80);
});

test('source office windows share the existing managed material and sky shader',()=>{
  const library=createCityMaterialLibrary(),facades=createFacadeHalos();
  const windowMap=new THREE.Texture(),geometry=new THREE.BoxGeometry();
  windowMap.colorSpace=THREE.SRGBColorSpace;
  const glass=library.create(0xffffff,{metalness:.08,emissiveMap:windowMap});
  const room=library.create(0xffffff);
  glass.userData.bloomRole='window';
  const group=new THREE.Group();
  group.add(new THREE.Mesh(geometry,[glass,room]),new THREE.Mesh(geometry,room));
  try{
    facades.add(group,[]);
    facades.add(group,[]);
    facades.setStrength(.34);
    const shader={uniforms:{},fragmentShader:THREE.ShaderLib.standard.fragmentShader};
    glass.onBeforeCompile(shader);
    assert.match(glass.customProgramCacheKey(),/source-office-windows/);
    assert.ok(shader.uniforms.cityEnvironmentA);
    assert.equal(shader.uniforms.uSourceOfficeNight.value,1);
    assert.equal(shader.fragmentShader.match(/float officeOpen/g)?.length,1);
    assert.equal(group.children.length,2);
    assert.doesNotMatch(room.customProgramCacheKey(),/source-office-windows/);
  }finally{
    facades.dispose();
    library.dispose();
    geometry.dispose();
    windowMap.dispose();
  }
});

test('shared recipes are frozen and selected by source family in either city context',()=>{
  assert.ok(Object.isFrozen(FACADE_VISUAL_RECIPES));
  for(const [type,family] of [['office','office'],['retail','commercial'],['apartments','residential'],['school','civic']]){
    const base=record(type),recipe=FACADE_VISUAL_RECIPES[family];
    assert.equal(look(base).visualRecipe,recipe);
    assert.equal(look({...base,cityKey:'empty-template'}).visualRecipe,recipe);
    assert.ok(Object.isFrozen(recipe));
  }
  for(const tags of [{historic:'yes'},{heritage:'2'},{'roof:material':'tile'},{'building:material':'stone'}]){
    assert.equal(look(record('office',tags)).visualRecipe,null);
  }
  assert.equal(look({...record(),sourceConflict:true}).visualRecipe,null);
  assert.equal(look({...record(),tags:{building:'apartments'}}).visualRecipe,null);
  assert.equal(look({...record(),facadeOverride:true}).visualRecipe,null);
});

test('green roof replaces existing trim within the original envelope and stays deterministic',()=>{
  const roof=resolveBuildingRoof(record(),resolveBuildingDimensions(record()));
  const props={family:'office',seed:0,decorativeRoof:true};
  const legacy=flatRoofDetails(rectangle,roof,{...props,decorativeRoof:false});
  const pieces=flatRoofDetails(rectangle,roof,props);
  assert.equal(pieces.length,legacy.length);
  assert.deepEqual(pieces.slice(0,8),legacy.slice(0,8));
  assert.deepEqual(flatRoofDetails([...rectangle].reverse(),roof,props),pieces);
  assert.deepEqual(flatRoofDetails([...rectangle.slice(2),...rectangle.slice(0,2)],roof,props),pieces);
  const [base,crown,planter]=pieces.slice(8);
  assert.equal(planter.kind,'planter');
  assert.ok(crown.width<base.width&&crown.depth<base.depth);
  assert.equal(crown.bottom,base.bottom+base.height);
  assert.ok(Math.abs(crown.bottom+crown.height-(legacy[9].bottom+legacy[9].height))<1e-8);
  assert.ok(Math.abs(planter.centre[0]-base.centre[0])>=.35+(base.width+planter.width)/2);
  for(const piece of [base,crown,planter]){
    for(const x of [-1,1])for(const z of [-1,1]){
      const [wx,wz]=piece.centre.map((c,i)=>c+x*piece.u[i]*piece.width/2+z*piece.v[i]*piece.depth/2);
      assert.ok(wx>=1000.35&&wx<=1029.65&&wz>=20.35&&wz<=35.65);
    }
  }
  for(const ring of [[[0,0],[30,0],[30,11],[0,11]],[[0,0],[17,0],[17,12],[0,12]]]){
    assert.ok(!flatRoofDetails(ring,roof,props).some(p=>p.kind==='planter'));
  }
  assert.deepEqual(flatRoofDetails(rectangle,{...roof,status:'pitched'},props),[]);
  assert.deepEqual(flatRoofDetails(rectangle,roof,{...props,holes:[rectangle]}),[]);
  assert.equal(Array.from({length:30},(_,seed)=>flatRoofDetails(rectangle,roof,{...props,seed})
    .some(p=>p.kind==='planter')).filter(Boolean).length,10);
});

test('same mesh and attribute budget at every quality, including unchanged legacy metadata and contact heights',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces,enhancedFacades:true,contactQuality:'low'});
  const b=record(),mesh=create(kit,b),old=create(kit,{...b,sourceConflict:true});
  const walkable=create(kit,{...b,roofWalkable:true}),unknownAccess=create(kit,{...b,roofAccess:'unknown'});
  try {
    assert.equal(mesh.material,old.material);
    assert.equal(mesh.castShadow,true);
    assert.equal(mesh.receiveShadow,true);
    assert.equal(mesh.userData.building.roofVisualBasis,'authored-default');
    assert.deepEqual(mesh.userData.building.roofVisual,{eligible:true,reason:'adopted'});
    assert.equal(walkable.userData.building.roofVisualBasis,undefined);
    assert.deepEqual(walkable.userData.building.roofVisual,{eligible:false,reason:'protected-or-roof-access'});
    assert.equal(unknownAccess.userData.building.roofVisualBasis,undefined);
    assert.ok(walkable.userData.building.architecturalTrim.some(p=>p.kind==='hvac'));
    assert.equal(mesh.geometry.groups.length,0);
    const current=mesh.geometry.attributes,previous=old.geometry.attributes;
    assert.deepEqual(Object.keys(current),Object.keys(previous));
    for(const [name,attr] of Object.entries(current)){
      assert.equal(attr.array.byteLength,previous[name].array.byteLength,name);
      assert.equal(attr.count,current.position.count,name);
    }
    const shader={uniforms:{},vertexShader:'',fragmentShader:''};
    mesh.material.onBeforeCompile(shader);
    for(const [quality,value] of [['low',0],['medium',1],['high',2]]){
      kit.setQuality(quality);
      assert.equal(shader.uniforms.uFacadeVisualQuality.value,value);
    }
    assert.deepEqual(current.facadeContactHeight.array,previous.facadeContactHeight.array);
    for(let i=0;i<current.position.count;i++){
      if(current.facadeBays.getX(i)<-2.5){
        assert.equal(current.facadePalette.getX(i),0);
        assert.equal(current.facadeContactHeight.getX(i),0);
        assert.equal(current.facadeBays.getX(i),-3);
      }
      if(current.surfaceRole.getX(i)!==0)continue;
      const packed=attributes=>['getX','getY','getZ'].map(get=>attributes.color[get](i));
      assert.deepEqual(packed(current),packed(previous));
      assert.ok(unpackFacadeVertexMetadata(...packed(current))?.valid);
      assert.equal(recipeCode(current.facadeTile.getX(i)),FACADE_VISUAL_RECIPES.office.id);
      assert.equal(recipeCode(previous.facadeTile.getX(i)),0);
    }
  } finally {
    for(const m of [mesh,old,walkable,unknownAccess])m.geometry.dispose();
    kit.dispose();surfaces.dispose();
  }
});

test('wall recipe, original seed and continuous UV agree across adjacent chunks and rebasing',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces,enhancedFacades:true});
  const base={...record(),sourceFootprint:{polygon:rectangle}},wallAtSeam=[];
  try {
    for(const [a,b,origin] of [[1000,1015,0],[1015,1030,1015],[1015,1030,1014]]){
      const m=create(kit,{...base,polygon:[[a,20],[b,20],[b,36],[a,36]]},entry(origin,20));
      const {position:p,normal:n,facadeTile:t,color,uv}=m.geometry.attributes;
      const atSeam=new Set();
      for(let i=0;i<p.count;i++){
        if(p.getX(i)+origin===1015&&p.getZ(i)===0&&n.getZ(i)<-.9){
          atSeam.add([t.getX(i),color.getX(i),color.getY(i),color.getZ(i),uv.getX(i),uv.getY(i)].join(','));
        }
      }
      wallAtSeam.push(atSeam);
      m.geometry.dispose();
    }
    assert.ok(wallAtSeam[0].size>0);
    assert.deepEqual(wallAtSeam[0],wallAtSeam[1]);
    assert.deepEqual(wallAtSeam[1],wallAtSeam[2]);
  } finally {kit.dispose();surfaces.dispose();}
});

test('a supported source setback draws its board edge on the existing shell',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces,enhancedFacades:true});
  const building=record(),exteriorPlan={own:{index:0,top:45},precision:{
    version:3,coordinateStepMeters:.01,localFloat32ToleranceMeters:.0001,wallMatchMeters:.015,
  },peers:[{low:0,top:60,wins:true,walls:[],caps:[{polygon:[[1008,23],[1020,23],[1020,31],[1008,31]]}]}]};
  const ledge=create(kit,building,entry(),{exteriorPlan});
  const original=create(kit,{...building,facadeOverride:true},entry(),{exteriorPlan});
  try{
    assert.ok(ledge.userData.building.exteriorComposition.hiddenArea>0);
    assert.equal(ledge.userData.building.architecturalTrim,undefined);
    for(const name of ['position','normal','color','uv','facadeBays','facadePalette']){
      assert.deepEqual(ledge.geometry.attributes[name].array,original.geometry.attributes[name].array,name);
    }
    const {facadeTile,surfaceRole}=ledge.geometry.attributes;
    let marked=0;
    for(let i=0;i<facadeTile.count;i++)if(surfaceRole.getX(i)===0){
      assert.equal(recipeCode(facadeTile.getX(i)),FACADE_VISUAL_TRIM.sourceLedge);
      marked++;
    }
    assert.ok(marked>0);
  }finally{ledge.geometry.dispose();original.geometry.dispose();kit.dispose();surfaces.dispose();}
});
