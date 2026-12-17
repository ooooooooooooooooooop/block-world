import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createWorld} from '../src/world.mjs';
import {flatRoofDetails} from '../src/building-roofs.mjs';
import {evaluateFacadeDetail, FACADE_NIGHT_CLASS} from '../src/building-facade-look.mjs';
import {facadeWallFrame} from '../src/facade-wall-plan.mjs';
import {genericShopfrontDetails, SHOPFRONT_HEADROOM, SHOPFRONT_OVERHANG} from '../src/retail-frontage.mjs';
import {file, fixture, rendererFactory} from './helpers/city-route-world.mjs';

test('five street views preserve the building draw budget and PointLights',async t=>{
  const {options}=fixture(t);
  const wuyi={x:-2795,z:94,yaw:.12,pitch:.02};
  const views=[
    ['wuyi-day','day',wuyi],['wuyi-night','night',wuyi],
    ['taiping','day',{x:-3304.71853,z:313.25317,yaw:3.09954,pitch:0}],
    ['dufu','sunset',{x:-3632.4,z:1310.66195,yaw:-1.76648,pitch:-.0501}],
    ['yuelu','day',{x:-6266.54766,y:64.48765310,z:1799.76047,yaw:-Math.PI/2,pitch:0}],
  ];
  async function audit(architecturalTrim){
    let scene,camera;
    const world=await createWorld({...options,visualDetails:{architecturalTrim},
      waterBodies:JSON.parse(readFileSync(file('data/water-bodies.json'))),
      canvas:{...options.canvas,width:1280,height:720,
        ownerDocument:{defaultView:{innerWidth:1280,innerHeight:720}}},
      rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;}})});
    try{
      world.setCameraMode('first');
      const results=[];
      for(const [name,time,pose] of views){
        assert.ok(await world.restore(pose),name);
        world.setTime(time);
        world.render();
        scene.updateMatrixWorld();
        camera.updateMatrixWorld();
        const frustum=new THREE.Frustum().setFromProjectionMatrix(
          new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
        let calls=0,pointLights=0;
        scene.traverse(o=>{if(o.isPointLight)pointLights++;});
        scene.traverseVisible(o=>{
          if(o.isMesh&&o.material?.userData?.cityFacadeAtlas&&camera.layers.test(o.layers)
            &&(!o.frustumCulled||o.intersectsFrustum(frustum)))calls++;
        });
        results.push({name,calls,pointLights});
      }
      return results;
    }finally{world.dispose();}
  }
  const before=await audit(false),after=await audit(true);
  assert.ok(before.every(r=>r.calls>0));
  assert.deepEqual(after,before);
});

const polygon=[[40,43],[64,43],[64,56],[40,56]];
const roof={status:'flat',topMeters:12};

test('flat-roof details stay above and inside the slab and vary deterministically by family',()=>{
  const pieces=flatRoofDetails(polygon,roof,{family:'office',seed:15});
  assert.deepEqual(flatRoofDetails(polygon,roof,{family:'office',seed:15}),pieces);
  assert.equal(pieces.filter(p=>p.kind==='parapet').length,4);
  assert.equal(pieces.filter(p=>p.kind==='coping').length,4);
  assert.ok(pieces.some(p=>p.kind==='bulkhead')&&pieces.some(p=>p.kind==='hvac'));
  assert.ok(flatRoofDetails(polygon,roof,{family:'civic'}).some(p=>p.kind==='skylight'));
  assert.ok(flatRoofDetails(polygon,roof,{family:'residential'}).some(p=>p.kind==='tank-housing'));
  for(const p of pieces){
    assert.ok(p.bottom>=12&&p.height>0);
    for(const x of [-p.width/2,p.width/2])for(const z of [-p.depth/2,p.depth/2]){
      const px=p.centre[0]+p.u[0]*x+p.v[0]*z,pz=p.centre[1]+p.u[1]*x+p.v[1]*z;
      assert.ok(px>40&&px<64&&pz>43&&pz<56);
    }
  }
  for(const status of ['pitched','deferred'])assert.deepEqual(flatRoofDetails(polygon,{...roof,status}),[]);
  assert.deepEqual(flatRoofDetails([[0,0],[2,0],[2,3],[0,3]],roof),[]);
  assert.deepEqual(flatRoofDetails(polygon,roof,{holes:[polygon]}),[]);
});

test('shopfront trim needs open overhead clearance and signs are geometric bands',()=>{
  const wall=facadeWallFrame([40,43],[64,43]);
  const options={base:32,groundTop:4.2,clearance:()=>32.10,seed:3};
  const pieces=genericShopfrontDetails(wall,options);
  assert.deepEqual(pieces.map(p=>p.kind),['canopy','canopy-step','signboard','geometric-sign-band']);
  for(const p of pieces){
    assert.ok(p.bottom+options.base-options.clearance()>=SHOPFRONT_HEADROOM);
    assert.ok(43-p.centre[1]+p.depth/2<=SHOPFRONT_OVERHANG+1e-9);
    assert.ok(!('text' in p)&&!('brand' in p));
  }
  for(const support of [NaN,32.8,Infinity])
    assert.deepEqual(genericShopfrontDetails(wall,{...options,clearance:()=>support}),[]);
});

test('facade atlas retains nearest pixel magnification and the shop window glow is warm',()=>{
  const source=readFileSync(file('src/building-facade.mjs'),'utf8');
  assert.match(source,/floor\(vMapUv \* vec2\(96\.0, 72\.0\)\)/);
  const options={bays:32,tileZone:0,v:.45,glassAlpha:1,metadata:{wallSeed:1,
    nightClass:FACADE_NIGHT_CLASS.COMMERCIAL,swatch:7,topFloorCount:4,hasGroundFloor:true}};
  const lighting=Array.from({length:32},(_,bay)=>evaluateFacadeDetail({...options,u:bay+.5,cityNightGlow:.45}).emissive);
  assert.ok(lighting.some(([r,g,b])=>r>g&&g>b&&b>0));
  assert.deepEqual(evaluateFacadeDetail({...options,u:.5}).emissive,[0,0,0]);
});

test('ten live world builds batch roof and shop trim, preserve collision and dispose resources once',async t=>{
  const {options}=fixture(t);
  const building={id:'fixture-shop',polygon,height:12,tags:{building:'retail'}};
  const chunk={key:'0_0',ix:0,iz:0,terrain:{size:128,resolution:17,heights:Array(289).fill(32)},
    buildings:[building],roads:[{id:'fixture-street',kind:'residential',width:5,points:[[20,32,39],[100,32,39]],elevationMode:'ground'}]};
  const manifest={schemaVersion:1,origin:{lon:113,lat:28.2},chunkSize:128,start:{x:40,z:38},chunks:{'0_0':chunk}};
  let baseline;
  for(let round=0;round<=10;round++){
    let scene,rendererDisposals=0;
    const world=await createWorld({canvas:options.canvas,manifest,sourceModelFactory:options.sourceModelFactory,
      visualDetails:{architecturalTrim:round!==0},
      rendererFactory:()=>({...rendererFactory(),info:{render:{}},getContext:()=>({getParameter(){},getExtension(){return null;}}),
        render(s){scene=s;},dispose(){rendererDisposals++;}})});
    try{
      world.render();
      const meshes=[];
      let lights=0;
      scene.traverse(object=>{
        if(object.isPointLight)lights++;
        if(object.isMesh&&object.material.userData.cityFacadeAtlas)meshes.push(object);
      });
      const evidence=world.getSceneEvidence().cityFacades.find(b=>b.id==='fixture-shop');
      const footprint=world.getLocalMap().buildings.find(b=>b.id==='fixture-shop');
      assert.ok(footprint&&evidence&&meshes.length);
      if(!round){baseline={calls:meshes.length,lights,footprint};continue;}
      assert.deepEqual({calls:meshes.length,lights,footprint},baseline);
      assert.ok(evidence.architecturalTrim.some(p=>p.kind==='coping'));
      assert.ok(evidence.architecturalTrim.some(p=>p.kind==='canopy'));
      const resources=new Map();
      for(const {geometry,material} of meshes){
        assert.equal(material.map.magFilter,THREE.NearestFilter);
        for(const resource of [geometry,material,material.map]){
          if(resources.has(resource))continue;
          resources.set(resource,0);
          resource.addEventListener('dispose',()=>resources.set(resource,resources.get(resource)+1));
        }
      }
      world.dispose();
      world.dispose();
      assert.equal(rendererDisposals,1);
      assert.ok([...resources.values()].every(count=>count===1),`round ${round}`);
    }finally{world.dispose();}
  }
});
