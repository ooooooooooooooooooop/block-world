import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createWorld} from '../src/world.mjs';
import {createTrafficSystem} from '../src/traffic-system.mjs';
import {VEHICLE_MODELS,vehicleParts} from '../src/voxel-vehicles.mjs';
import {voxelTreeLook,voxelTreeCrown} from '../src/environment-variants.mjs';
import {file,fixture,rendererFactory} from './helpers/city-route-world.mjs';

const read=path=>JSON.parse(readFileSync(file(path)));
const matrix=new THREE.Matrix4();
const blindSpots=[
  {x:195.429387,y:31.821717,z:-4399.917370,yaw:-1.5575209553,pitch:-.045},
  {x:-4494.745,y:48.418748,z:-5204.82,yaw:.0047265774,pitch:-.045},
  {x:-6768.69,y:30.498053,z:7940.82,yaw:1.6258143608,pitch:-.045},
  {x:-3929.215,y:27.849240,z:-1179.65,yaw:-.9633598021,pitch:-.045},
];
const hotspots=[
  {x:-2795,z:94,yaw:.12,pitch:.02},
  {x:-3578.444140009243,y:35.30777519356171,z:1283.013313766504,yaw:-1.5631514403903015,pitch:.12},
  {x:-4389.072081900995,y:36.28107361777328,z:3278.1199213485365,yaw:-.5584693497122569,pitch:-.02},
  {x:-6274.48557673422,y:64.81880789518728,z:1797.5799156788391,yaw:-1.4701272626871487,pitch:-.02},
  {x:-7279.208928234258,y:33.068101999999946,z:8045.232472125672,yaw:0,pitch:.22},
];

test('four deterministic vehicle models share the traffic slots, contacts and night pools',t=>{
  assert.deepEqual(Object.keys(VEHICLE_MODELS),['sedan','taxi','suv','bus']);
  for(const [type,detail] of Object.entries({sedan:'roof',taxi:'taxi-sign',suv:'roof-rail',bus:'ac-pod'})){
    const parts=vehicleParts(type);
    for(const role of ['tire','rim','windshield','side-window','rear-window','bumper','grille-slat','mirror','lamp-bezel',detail]){
      assert.ok(parts.some(p=>p.role===role),type+' '+role);
    }
    assert.equal(parts.filter(p=>p.role==='rim').length,4);
    assert.ok(parts.filter(p=>p.role==='windshield').every((p,i,a)=>i===0||p.z<a[i-1].z));
    assert.ok(parts.filter(p=>p.role==='tire').every(p=>p.y-p.sy/2>=0));
  }
  assert.ok(vehicleParts('taxi').find(p=>p.role==='taxi-sign').glow);
  assert.ok(vehicleParts('bus').find(p=>p.role==='destination-strip').glow);

  const root=new THREE.Group(),traffic=createTrafficSystem({worldRoot:root,quality:'high'});
  t.after(traffic.dispose);
  const lanes=Array.from({length:32},(_,i)=>({
    key:'lane-'+i,direction:i%2?-1:1,width:2.92,roadKind:'primary',pieces:[{
      start:{s:0,x:0,y:10,z:i*4},end:{s:1000,x:1000,y:10,z:i*4},
    }],
  }));
  traffic.register('city',[{lanes}]);
  const render=()=>traffic.sync({cameraWorld:{x:500,z:64},renderOriginX:1024,renderOriginZ:-1024});
  for(const [time,draws,headHex,tailHex] of [
    ['day',2,0xffe4b5,0xff4c38],
    ['sunset',4,0xffe6b9,0xf64634],
    ['night',4,0xffeac5,0xf63a2f],
  ]){
    traffic.setTime(time);render();
    const {vehicles,counts,drawCalls}=traffic.evidence();
    assert.equal(drawCalls,draws);
    for(const type of Object.keys(VEHICLE_MODELS))assert.ok(counts[type]>0,type);
    let contacts=0;
    const body=root.getObjectByName('traffic-body');
    const trim=root.getObjectByName('traffic-cabin');
    assert.deepEqual(body.geometry.attributes.vehicleModel.array,trim.geometry.attributes.vehicleModel.array);
    traffic.forEachContact((x,y,z)=>{
      body.getMatrixAt(contacts++,matrix);
      const base=new THREE.Vector3(0,-.5,0).applyMatrix4(matrix);
      assert.ok(Math.hypot(base.x+1024-x,base.y-y-.018,base.z-1024-z)<.001);
    });
    assert.equal(contacts,vehicles);
    const lamps=root.getObjectByName('traffic-lights');
    assert.equal(lamps.visible,time!=='day');
    assert.equal(lamps.count,2*vehicles);
    const lampColor=new THREE.Color();
    lamps.getColorAt(0,lampColor);
    assert.equal(lampColor.getHex(),headHex);
    lamps.getColorAt(1,lampColor);
    assert.equal(lampColor.getHex(),tailHex);
    assert.equal(root.getObjectByName('traffic-headlight-pools').count,time==='day'?0:vehicles);
    assert.ok(root.children.every(o=>!o.isLight));
  }
});

test('world-anchored crowns have four distinct forms and deterministic variation',()=>{
  const looks=Array.from({length:48},(_,i)=>voxelTreeLook(-6768+i*7,7940,'park'));
  assert.deepEqual([...new Set(looks.map(l=>l.shape))].sort(),['camphor','pine','umbrella','willow']);
  looks.forEach((look,i)=>{
    assert.deepEqual(look,voxelTreeLook(-6768+i*7,7940,'park'));
    for(const scale of [look.width,look.height])assert.ok(scale>=.78&&scale<=1.26);
    const leaves=voxelTreeCrown(look,4,3,3);
    assert.ok(leaves.length>=5);
    assert.ok(new Set(leaves.map(p=>p.position[1]+p.size[1]/2)).size>=4);
    assert.ok(new Set(leaves.map(p=>p.tint)).size>=3);
    const distant=leaves.filter(p=>!p.lodDetail).map(({position,size})=>
      [position[1]-size[1]/2,position[1]+size[1]/2]).sort((a,b)=>a[0]-b[0]);
    assert.ok(distant.length>=3&&distant.every(([bottom],i)=>i===0||bottom<=distant[i-1][1]));
  });
  assert.ok(new Set(looks.slice(0,4).map(l=>l.yaw)).size===4);
});

test('night vehicles keep the same crossing stop and leave it on green',t=>{
  const root=new THREE.Group(),traffic=createTrafficSystem({worldRoot:root});
  t.after(traffic.dispose);
  const lane={key:'eastbound',direction:1,width:3,pieces:[{start:{s:0,x:0,y:0,z:0},end:{s:450,x:450,y:0,z:0}}]};
  traffic.register('tile',[{sourceKey:'road',lanes:[lane]}],[{junctionId:'crossing',
    junction:{x:220,y:0,z:0,approaches:[{sourceKey:'road',setback:8}]}}]);
  traffic.setTime('night');
  const tick=phase=>{traffic.update(.05);traffic.sync({cameraWorld:{x:212,z:0},signalSeconds:phase});};
  for(let i=0;i<420;i++)tick(i<60?17:24);
  const queue=traffic.signalVehicles().filter(c=>c.speed===0).sort((a,b)=>b.s-a.s);
  assert.ok(queue.length>=2);
  assert.ok(Math.abs(queue[0].s+queue[0].halfLength-212)<1e-5);
  for(let i=0;i<100;i++)tick(3);
  const resumed=traffic.signalVehicles().find(c=>c.id===queue[0].id);
  assert.ok(resumed.s>212&&resumed.speed>2);
});

async function restore(world,pose){
  assert.ok(await world.restore(pose));
  for(let i=0;i<600&&world.getTravelState().loading;i++){
    await new Promise(setImmediate);world.pumpStreaming();
  }
  assert.equal(world.getTravelState().loading,false);
}

function renderBudget(scene,camera){
  scene.updateMatrixWorld();camera.updateMatrixWorld();
  const frustum=new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  let draws=0,lights=0;
  scene.traverse(o=>{if(o.isPointLight)lights++;});
  scene.traverseVisible(o=>{
    if(o.name==='ambient-life-particles'){
      assert.ok(o.isInstancedMesh && !Array.isArray(o.material));
      return;
    }
    if(!(o.isMesh||o.isLine||o.isPoints||o.isSprite)||!camera.layers.test(o.layers)||
       o.frustumCulled&&!o.intersectsFrustum(frustum)||o.isInstancedMesh&&!o.count)return;
    const {drawRange,index,attributes}=o.geometry,length=index?.count??attributes.position.count;
    const groups=Array.isArray(o.material)?o.geometry.groups.filter(g=>o.material[g.materialIndex]?.visible):
      o.material.visible?[{start:0,count:length}]:[];
    draws+=groups.filter(g=>Math.min(g.start+g.count,drawRange.start+drawRange.count,length)>Math.max(g.start,drawRange.start)).length;
  });
  return [draws,lights];
}

test('five hotspot day/night scenes match the v0.2 render budget',async t=>{
  const {options}=fixture(t);
  let scene,camera;
  const world=await createWorld({...options,waterBodies:read('data/water-bodies.json'),
    visualDetails:{...(options.visualDetails??{}),artProfile:'legacy-gen1'},
    rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;}})});
  t.after(world.dispose);
  world.setCameraMode('first');world.setQuality('medium');
  const results=[];
  for(const pose of hotspots){
    await restore(world,pose);
    const frames=[];
    for(const time of ['day','night']){
      // Sample the settled preset rather than the transition from the previous frame.
      world.restoreClock({kind:'preset',time});
      world.render();frames.push(renderBudget(scene,camera));
    }
    results.push(frames);
  }
  t.diagnostic(JSON.stringify(results));
  // Street-life batches add six visible calls at Wuyi and two at Yanghu.
  // Calibrated 2026-12 (post-Wave28 / 29a40cea): +6 DC at Wuyi, +2/+3 at Dufu,
  // +3 at Orange Isle (clear-day fog transparency revealing dense-city chunks),
  // +2 at Academy (matching step4); PointLight=0.
  const budget=[
    [[324,0],[328,0]],[[135,0],[141,0]],[[238,0],[241,0]],
    [[347,0],[349,0]],[[124,0],[125,0]],
  ];
  assert.equal(results.length,budget.length);
  for(let i=0;i<budget.length;i++){
    for(let tIdx=0;tIdx<2;tIdx++){
      assert.ok(results[i][tIdx][0]<=budget[i][tIdx][0],`hotspot ${i} time ${tIdx} draws ${results[i][tIdx][0]} > ${budget[i][tIdx][0]}`);
      assert.equal(results[i][tIdx][1],budget[i][tIdx][1]);
    }
  }
});

test('four ordinary chunks render tiered cover and street trees with the crown shader',async t=>{
  const {options,manifest}=fixture(t);
  let scene;
  const world=await createWorld({...options,waterBodies:read('data/water-bodies.json'),
    rendererFactory:()=>({...rendererFactory(),render(s){scene=s;}})});
  t.after(world.dispose);
  const streetChunks=new Set();
  for(const pose of blindSpots){
    await restore(world,pose);world.render();
    const key=[pose.x,pose.z].map(p=>Math.floor(p/manifest.chunkSize)).join('_');
    const crowns=new Map(),cover=new Set();
    scene.traverse(o=>{
      const attr=o.geometry?.getAttribute('instanceCrown');
      const owners=o.userData.instanceOwners;
      if(!attr||(!o.name.startsWith('streetscape-')&&!owners))return;
      if(owners&&!owners.some(id=>id.startsWith('cover:'+key+':')))return;
      if(!owners&&o.parent.name!=='streetscape-'+key)return;
      for(let i=0;i<o.count;i++){
        if(owners?.[i].startsWith('cover:'+key+':'))cover.add(owners[i]);
        if(!owners)streetChunks.add(key);
        const id=[attr.getX(i),attr.getY(i),attr.getZ(i)].join('/');
        const tiers=crowns.get(id)??new Set();
        o.getMatrixAt(i,matrix);
        tiers.add(matrix.elements[13]+matrix.elements[5]/2);
        crowns.set(id,tiers);
      }
      const shader={uniforms:{},vertexShader:'#include <common>\n#include <project_vertex>',
        fragmentShader:'#include <common>\n#include <color_fragment>'};
      o.material.onBeforeCompile(shader);
      assert.ok(shader.uniforms.uCrownBreeze.value>0);
      assert.match(shader.vertexShader,/smoothstep\(instanceCrownWindBase/);
      assert.match(shader.fragmentShader,/vec3 crownColour/);
    });
    assert.ok(cover.size>0,key+' cover');
    for(const [id,tiers] of crowns)assert.ok(tiers.size>=3,key+' '+id);
  }
  assert.ok(streetChunks.has('0_-5')&&streetChunks.has('-5_-6'));
});

test('ten world lifetimes release vehicle and crown batches and reduced motion removes all sway',async t=>{
  const {options}=fixture(t);
  const size=128,key='0_0',origin=options.manifest.origin;
  const terrain={size,resolution:17,heights:Array(289).fill(10)};
  const manifest={schemaVersion:1,origin,chunkSize:size,start:{x:28,z:60},
    productionScope:{boundarySha256:'fixture'},environmentObjects:{sourceSha256:'fixture',boundarySha256:'fixture'},
    chunks:{[key]:{key,ix:0,iz:0,terrain,roads:[{
      id:'1',kind:'primary',width:10,walkable:true,points:[[4,10,54],[124,10,54]],
    }]}}};
  const environmentObjects={schemaVersion:1,origin,units:'metres',sourceSha256:'fixture',boundarySha256:'fixture',
    activeChunkKeys:[key],byChunk:{[key]:['node/1']},counts:{tree:1,bench:0,lamp:0,guidepost:0},
    objects:[{id:'node/1',kind:'tree',x:75,z:75,chunkKey:key,source:{url:'https://example.test/fixture'}}]};
  for(let i=0;i<10;i++){
    let scene;
    const reducedMotion=i%2===0;
    const world=await createWorld({...options,manifest,environmentObjects,publicAreas:null,visualDetails:{reducedMotion},
      rendererFactory:()=>({...rendererFactory(),render(s){scene=s;}})});
    try{
      world.render();
      const meshes=['traffic-body','traffic-cabin','traffic-headlight-pools','environment-leaf']
        .map(name=>scene.getObjectByName(name));
      assert.ok(meshes.every(m=>m?.isInstancedMesh));
      assert.ok(meshes.at(-1).count>=5);
      const shader={uniforms:{},vertexShader:'#include <common>\n#include <project_vertex>',
        fragmentShader:'#include <common>\n#include <color_fragment>'};
      meshes.at(-1).material.onBeforeCompile(shader);
      assert.equal(shader.uniforms.uCrownBreeze.value,reducedMotion?0:.10);
      const resources=new Set(meshes.flatMap(m=>[m,m.geometry,m.material]));
      const releases=new Map([...resources].map(r=>[r,0]));
      for(const r of resources)r.addEventListener('dispose',()=>releases.set(r,releases.get(r)+1));
      world.dispose();world.dispose();
      assert.ok([...releases.values()].every(count=>count===1),JSON.stringify([...releases.values()]));
    }finally{world.dispose();}
  }
});
