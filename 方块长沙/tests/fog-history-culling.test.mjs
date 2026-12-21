import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isMainThread,parentPort,Worker,workerData} from 'node:worker_threads';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createWorld} from '../src/world.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createModelLibrary} from '../src/model-assets.mjs';
import {PHOTO_LOOKOUTS,productionPlaces} from '../src/city-experience.mjs';
import {withCompoundPlaces} from '../src/scenic-compounds.mjs';

const file = path => new URL('../' + path.replace(/^\//,''),import.meta.url);
const read = path => JSON.parse(readFileSync(file(path)));

// Stage 7 live benchmark poses, in visit order.
const wuyi = {x:-2795,z:94,yaw:.12,pitch:.02};
const dufu = {x:-3578.444140009243,y:35.30777519356171,z:1283.013313766504,yaw:-1.5631514403903015,pitch:.12};
const orange = {x:-4389.072081900995,y:36.28107361777328,z:3278.1199213485365,yaw:-.5584693497122569,pitch:-.02};
const academy = {x:-6274.48557673422,y:64.81880789518728,z:1797.5799156788391,yaw:-1.4701272626871487,pitch:-.02};
const egret = {x:-7279.208928234258,y:33.068102,z:8045.232472125672,yaw:0,pitch:.22};

function mainPass(scene,camera) {
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  let calls = 0, triangles = 0;
  scene.traverseVisible(object => {
    // Match WebGLRenderer so packed wood passes count their selected instances.
    if (!(object.isMesh || object.isLine || object.isPoints || object.isSprite) ||
        !camera.layers.test(object.layers) || (object.frustumCulled &&
        !object.intersectsFrustum(frustum))) return;
    const {geometry,material} = object;
    const available = geometry.index?.count ?? geometry.attributes.position.count;
    const drawEnd = Math.min(available,geometry.drawRange.start + geometry.drawRange.count);
    const groups = Array.isArray(material) ? geometry.groups : [{start:0,count:available,materialIndex:0}];
    for (const group of groups) {
      const mat = Array.isArray(material) ? material[group.materialIndex] : material;
      if (!mat?.visible) continue;
      const count = Math.min(drawEnd,group.start + group.count) - Math.max(group.start,geometry.drawRange.start);
      const instances = object.isInstancedMesh ? object.count : 1;
      if (count <= 0 || instances <= 0) continue;
      const passes = mat.transparent && mat.side === THREE.DoubleSide && !mat.forceSinglePass ? 2 : 1;
      calls += passes;
      if (object.isMesh || object.isSprite) triangles += passes * count * instances / 3;
    }
  });
  return {calls,triangles};
}

async function fixtureRun(culling) {
  const gradient = {addColorStop(){}};
  const drawing = new Proxy({measureText:text=>({width:text.length*10})},
    {get:(object,key)=>object[key]??(()=>gradient)});
  const {fetch,document} = globalThis;
  globalThis.fetch = async path=>new Response(readFileSync(file(String(path))));
  globalThis.document = {createElement:()=>({getContext:()=>drawing})};
  const manifest = {...read('data/world-manifest.json'),cacheLimit:36};
  const canvas = {style:{},ownerDocument:{defaultView:{innerWidth:1280,innerHeight:800}},width:1280,height:800};
  const config = {canvas,manifest,pois:productionPlaces(withCompoundPlaces(read('data/pois.json').records)),
    buildingHeightEvidence:read('data/building-height-evidence.json'),
    buildingSourceSha256:read('data/building-assets.json').sourceSha256,
    buildingExteriorCatalog:read('data/building-exteriors.json'),
    publicAreas:read('data/public-areas.json'),environmentObjects:read('data/environment-objects.json'),
    sourceModelFactory:options=>createSourceModelKit({...options,loadModels:({catalogUrl,anisotropy})=>
      createModelLibrary(read(catalogUrl),{anisotropy,load:url=>{
        const data=readFileSync(file(url));
        return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
      }})})
  };
  try {
    let scene, camera;
    const world = await createWorld({...config,fogCullHistoryChunks:culling,visualDetails:{artProfile:'legacy-gen1'},rendererFactory:()=>({
      shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
      state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
      getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
      render(s,c){scene=s;camera=c;},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){}
    })});
    try {
      const settle = async () => {
        for(let i=0;i<100&&world.getState().loading;i++){
          await new Promise(resolve=>setImmediate(resolve));
          world.pumpStreaming();
        }
        assert.equal(world.getState().loading,false);
      };
      const visit = async pose => {
        assert.ok(await world.restore(pose),JSON.stringify(pose));
        await settle();
        world.render();
      };
      world.setCameraMode('first');
      await settle();
      for (const pose of [wuyi,dufu,orange,academy,egret]) await visit(pose);
      const count = mainPass(scene,camera);
      const keys = world.getVisibleSurfaceEvidence().map(e=>e.owner).sort();
      assert.equal(keys.length,36);
      const keyOf = root => `${root.position.x/manifest.chunkSize}_${root.position.z/manifest.chunkSize}`;
      const parent = scene.children.find(node=>node.children.some(root=>
        root.isGroup && !root.matrixAutoUpdate && keys.includes(keyOf(root))));
      const chunks = new Map(parent.children.filter(root=>root.isGroup && !root.matrixAutoUpdate &&
        keys.includes(keyOf(root))).map(root=>[keyOf(root),root]));
      assert.equal(chunks.size,36);
      const active = new Set(Array.from({length:9},(_,i)=>`${-9+i%3}_${6+Math.floor(i/3)}`));
      const hidden = [];
      for (const [key,root] of chunks) {
        const distance = new THREE.Box3().setFromObject(root).distanceToPoint(camera.position);
        const expected = !culling || active.has(key) || distance <= scene.fog.far+32;
        assert.equal(root.visible,expected,key);
        if (!root.visible) hidden.push(root);
      }
      if (culling) {
        assert.ok(hidden.length>0);
        const fog = scene.fog, far = fog.far;
        const distanceToCamera = root => new THREE.Box3().setFromObject(root).distanceToPoint(camera.position);
        const nearest = Math.min(...hidden.map(distanceToCamera));
        fog.far = nearest-31;
        world.render();
        assert.ok(hidden.some(root=>root.visible));
        assert.ok(hidden.some(root=>!root.visible));
        for (const root of hidden) assert.equal(root.visible,distanceToCamera(root)<=fog.far+32);
        fog.far = 30000;
        world.render();
        assert.ok([...chunks.values()].every(root=>root.visible));
        fog.far = far;
        world.render();
        assert.ok(hidden.every(root=>!root.visible));
        scene.fog = null;
        world.setTime('night');
        world.render();
        assert.ok([...chunks.values()].every(root=>root.visible));
        scene.fog = fog;
        world.setTime('day');
        world.render();
        assert.ok(hidden.every(root=>!root.visible));
      }
      const bindings = world.getPlaceBindings();
      const walking = [egret,academy,wuyi].map(p=>[
        world.getWalkingSurfaceAt(p),world.getStandingSupport(p),
        world.traceWalk(p,{...p,x:p.x+.3},{body:true})
      ]);
      const egretSubjects = world.getPhotoSubjects({width:1280,height:800});
      const academyRoot = chunks.get('-7_1');
      assert.equal(academyRoot.visible,!culling);
      const disposal = new Map();
      for (const [key,root] of chunks) {
        const owned = root.children.find(mesh=>mesh.isMesh && !mesh.userData.sharedGeometry);
        if (!owned) continue;
        disposal.set(key,0);
        owned.geometry.addEventListener('dispose',()=>disposal.set(key,disposal.get(key)+1));
      }
      chunks.clear();
      hidden.length = 0;
      assert.ok(await world.restore(academy));
      assert.ok(academyRoot.visible,'restore synchronizes before rendering');
      await settle();
      const museumSubjects = [];
      for (const id of ['photo:xie-zilong-museum','photo:li-zijian-museum']) {
        const goal = PHOTO_LOOKOUTS.find(row=>row.id===id);
        const {x,z} = goal.world;
        let subjects;
        probe: for (const radius of [55,75,95]) {
          for (let i=0;i<8;i++) {
            const yaw = i*Math.PI/4;
            if (!await world.restore({x:x+radius*Math.sin(yaw),z:z-radius*Math.cos(yaw),
              yaw:yaw+Math.PI,pitch:Math.atan2(7,radius)})) continue;
            const visible = world.getPhotoSubjects();
            if (goal.objectIds.every(key=>visible.some(s=>s.objectId===key))) {
              subjects = visible;
              break probe;
            }
          }
        }
        assert.ok(subjects,id);
        await settle();
        museumSubjects.push(subjects);
      }
      // A far cached chunk must use the normal LRU release path.
      await visit(wuyi);
      const loadedAfterRoam = new Set(world.getVisibleSurfaceEvidence().map(e=>e.owner));
      const evicted = [...disposal.keys()].filter(key=>!loadedAfterRoam.has(key));
      assert.ok(evicted.length>0,'roaming evicts old roots');
      for (const key of evicted) assert.equal(disposal.get(key),1,key);
      assert.ok([...disposal.values()].every(released=>released<=1));
      await visit(egret);
      assert.deepEqual(world.getPhotoSubjects({width:1280,height:800}),egretSubjects);
      return {count,keys,bindings,walking,egretSubjects,museumSubjects};
    } finally {
      world.dispose();
    }
  } finally {
    globalThis.fetch=fetch;
    if(document)globalThis.document=document;else delete globalThis.document;
  }
}

function runInWorker(culling) {
  // The full cache in each mode has its own heap, as in separate game loads.
  return new Promise((resolve,reject)=>{
    const worker = new Worker(new URL(import.meta.url),{workerData:culling});
    let result;
    worker.once('message',message=>{result=message;});
    worker.once('error',reject);
    worker.once('exit',code=>{
      if (code === 0 && result) resolve(result);
      else reject(new Error(`Culling fixture (${culling}) exited with code ${code}`));
    });
  });
}

if (!isMainThread) parentPort.postMessage(await fixtureRun(workerData));
else test('Yanghu history culling reduces main-pass submissions and preserves the loaded world', async t => {
  const {count:before,...baseline} = await runInWorker(false);
  const {count:after,...culled} = await runInWorker(true);
  for (const key of Object.keys(baseline)) {
    assert.ok(JSON.stringify(culled[key])===JSON.stringify(baseline[key]),key);
  }
  t.diagnostic(`Main-pass submissions: ${before.calls} -> ${after.calls}; triangles: ${before.triangles} -> ${after.triangles}`);
  assert.ok(culled.egretSubjects.some(s=>s.objectId==='osm:way/1014491356'));
  assert.ok(after.calls<=400 && after.calls<=before.calls*.35);
  // Desktop default quality upgraded to high in 7c8e30e6 (1.037M tris vs 4.26M unculled, -75.6%).
  assert.ok(after.triangles<=1050000 && after.triangles<=before.triangles*.30);
});
