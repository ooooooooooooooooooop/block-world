import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createWorld} from '../src/world.mjs';
import {YUELU_SKYLINE} from '../src/city-lighting.mjs';
import {
  encodeOfficeSeed,evaluateFacadeDetail,FACADE_NIGHT_CLASS,facadeProfileFitsHistoricStreet,
} from '../src/building-facade-look.mjs';
import {SCENIC_COMPOUNDS} from '../src/scenic-compounds.mjs';
import {file,fixture,rendererFactory} from './helpers/city-route-world.mjs';

const read=path=>JSON.parse(readFileSync(file(path)));
const academy={x:-6266.54766,y:64.48765310,z:1799.76047,yaw:-Math.PI/2,pitch:0};
const wuyi={x:-2795,z:94,yaw:.12,pitch:.02};
const taiping={x:-3304.71853,z:313.25317,yaw:3.09954,pitch:0};
const dufu={x:-3632.4,z:1310.66195,yaw:-1.76648,pitch:-.0501};

async function settle(world,pose){
  assert.ok(await world.restore(pose));
  for(let i=0;i<600&&world.getTravelState().loading;i++){
    await new Promise(setImmediate);
    world.pumpStreaming();
  }
  assert.equal(world.getTravelState().loading,false);
}

test('Wuyi crowns, fascia and both window temperatures use the existing facade pass',()=>{
  const nightClass=FACADE_NIGHT_CLASS.WUYI_SKYLINE;
  const metadata={wallSeed:573,nightClass,swatch:9,topFloorCount:14,hasGroundFloor:true,unsplitGround:true};
  const base={metadata,officeMarker:encodeOfficeSeed(91,true),u:.5,bays:16,cityNightGlow:1};
  const glow=(overrides)=>evaluateFacadeDetail({...base,...overrides}).emissive;
  for(const v of [13.94,13.70]){
    assert.ok(glow({v})[2]>.28);
    assert.deepEqual(glow({v,cityNightGlow:0}),[0,0,0]);
    assert.deepEqual(glow({v,officeMarker:encodeOfficeSeed(91,false)}),[0,0,0]);
  }
  assert.ok(glow({v:.85})[0]>.15);
  const lit=Array.from({length:160},(_,i)=>glow({u:i%16+.5,v:1+Math.floor(i/16)+.5,glassAlpha:1}));
  assert.ok(lit.some(([r,,b])=>r>b));
  assert.ok(lit.some(([r,,b])=>b>r));
});

test('the Du Fu skyline uses source DEM points and fits inside the existing camera far plane',()=>{
  const tiles=new Map();
  for(const [x,y,z] of YUELU_SKYLINE){
    const owners=coordinate=>[...new Set([Math.floor(coordinate/1024),Math.ceil(coordinate/1024)-1])];
    const samples=owners(x).flatMap(ix=>owners(z).filter(iz=>iz<=3).map(iz=>{
      const key=ix+'_'+iz;
      if(!tiles.has(key))tiles.set(key,read('data/chunks/'+key+'.json').terrain);
      const {heights,resolution}=tiles.get(key),step=1024/(resolution-1);
      return heights[(z-iz*1024)/step*resolution+(x-ix*1024)/step];
    }));
    assert.ok(samples.some(sample=>Math.abs(sample-y)<=.005001),JSON.stringify({x,y,z,samples}));
    assert.ok(Math.hypot(x-dufu.x,z-dufu.z)<6000*.8);
  }
  const peak=Math.max(...YUELU_SKYLINE.map(([x,y,z])=>(y-55)/Math.hypot(x-dufu.x,z-dufu.z)));
  assert.ok(peak>.07);
});

test('five hotspot views retain the PointLight pool and share the added geometry',async t=>{
  const {options}=fixture(t);
  let scene,camera;
  const world=await createWorld({...options,waterBodies:read('data/water-bodies.json'),
    rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;}})});
  try{
    world.setCameraMode('first');
    for(const [time,pose] of [['day',wuyi],['night',wuyi],['night',taiping],['sunset',dufu],['day',academy]]){
      await settle(world,pose);
      world.setTime(time);
      world.render();
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      const objects=[];
      scene.traverse(o=>objects.push(o));
      assert.ok(objects.filter(o=>o.isPointLight).length<=4);
      const frustum=new THREE.Frustum().setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      const visible=[];
      scene.traverseVisible(o=>{
        if(o.isMesh&&camera.layers.test(o.layers)&&(!o.frustumCulled||o.intersectsFrustum(frustum)))visible.push(o);
      });
      assert.ok(visible.filter(o=>o.name==='academy-gate-craft').length<=1);
      if(pose===wuyi){
        assert.ok(objects.some(o=>o.name==='wuyi-layered-mountain-sculpture'));
        assert.ok(world.getState().x===wuyi.x&&world.getState().z===wuyi.z);
      }
      if(pose===taiping){
        const windows=visible.filter(o=>o.material?.userData.heritageLighting?.role==='paper');
        assert.equal(windows.length,1);
        const {geometry,material}=windows[0];
        assert.ok(material.emissiveIntensity>=1);
        assert.ok(material.emissive.r>material.emissive.b);
        assert.ok(new Set(geometry.attributes.heritageLightWeight.array).size>3);
        assert.ok(facadeProfileFitsHistoricStreet(23,{assetSource:{key:'relation/20950760'}}));
        world.setTime('day');
        assert.equal(material.emissiveIntensity,0);
      }
      if(pose===dufu){
        const sky=objects.find(o=>o.material?.uniforms?.uRidgePoints);
        assert.ok(sky.material.uniforms.uRidgeStrength.value>.8);
        assert.equal(sky.material.uniforms.uRidgeFar.value,camera.far);
        assert.equal(camera.far,6000);
        assert.equal(scene.fog.far,2100);
        world.setTime('day');
        world.render();
        assert.equal(sky.material.uniforms.uRidgeStrength.value,0);
      }
      if(pose===academy){
        const craft=objects.find(o=>o.name==='academy-gate-craft');
        assert.deepEqual(craft.userData.inscription,['岳麓书院','惟楚有材','于斯为盛']);
        assert.ok(craft.material.map.isCanvasTexture);
        assert.ok(craft.geometry.index.count>4000);
        const academyGroup=scene.getObjectByName('heritage-academy-axis');
        const windowBacking=academyGroup.children.find(o=>o.material?.userData?.heritageLighting?.role==='window');
        assert.ok(windowBacking?.geometry.attributes.position.count>1000);
        const site=SCENIC_COMPOUNDS.sites.find(s=>s.id==='academy-axis');
        const {point:[sx,sz],axis,normal}=site.signs[0],[ix,iz]=site.owner.split('_').map(Number);
        const {position,color}=craft.geometry.attributes;
        const decorate=(rgb,min,max,near,far,side)=>{
          const tint=new THREE.Color(rgb);
          for(let i=0;i<position.count;i++){
            const dx=position.getX(i)+ix*1024-sx,dz=position.getZ(i)+iz*1024-sz;
            const u=side*(dx*axis[0]+dz*axis[1]),v=dx*normal[0]+dz*normal[1];
            if(u>=min&&u<=max&&v>=near&&v<=far&&Math.abs(color.getX(i)-tint.r)<1e-6&&
              Math.abs(color.getY(i)-tint.g)<1e-6&&Math.abs(color.getZ(i)-tint.b)<1e-6)return true;
          }
          return false;
        };
        for(const side of [-1,1]){
          assert.ok(decorate(0x908880,3.5,4.2,4.8,5.65,side),'stone lion head');
          assert.ok(decorate(0xd7d1bf,7,11,1,11,side),'plaster screen');
          assert.ok(decorate(0x607d44,7,14,1,11,side),'canopy behind screen');
        }
        const roofs=academyGroup.children.filter(o=>
          [o.material].flat().some(m=>m?.map?.userData.pixelSurface==='roof-tile'));
        const cap=roofs.flatMap(o=>{
          const positions=o.geometry.attributes.position,heights=[];
          for(let i=0;i<positions.count;i++){
            if(Math.hypot(positions.getX(i)+ix*1024-sx,positions.getZ(i)+iz*1024-sz)<4)heights.push(positions.getY(i));
          }
          return heights;
        });
        assert.ok(Math.max(...cap)>site.signs[0].y+3.4);
        for(const p of site.paths.find(p=>p.id==='axis-tour').points){
          const [x,z]=p.point,y=site.floors.find(f=>f.id===p.level)?.y;
          assert.ok(await world.restore({x,z,y}),JSON.stringify(p));
        }
      }
    }
  }finally{world.dispose();}
});

test('ten academy world lifecycles release the inscription atlas, batch and renderer once',async t=>{
  const {options}=fixture(t);
  const key='-7_1',manifest={...options.manifest,start:academy,environmentObjects:null,
    chunks:{[key]:options.manifest.chunks[key]}};
  for(let round=0;round<10;round++){
    let scene,rendererCount=0;
    const world=await createWorld({...options,manifest,publicAreas:null,environmentObjects:null,
      rendererFactory:()=>({...rendererFactory(),render(s){scene=s;},dispose(){rendererCount++;}})});
    try{
      assert.ok(await world.restore(academy));
      world.render();
      const mesh=scene.getObjectByName('academy-gate-craft');
      const resources=[mesh.geometry,mesh.material,mesh.material.map];
      const counts=resources.map(()=>0);
      resources.forEach((resource,i)=>resource.addEventListener('dispose',()=>counts[i]++));
      world.dispose();
      world.dispose();
      assert.deepEqual(counts,[1,1,1],`round ${round+1}`);
      assert.equal(rendererCount,1);
    }finally{world.dispose();}
  }
});
