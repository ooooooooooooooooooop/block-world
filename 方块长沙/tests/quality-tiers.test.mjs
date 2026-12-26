import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createWorld} from '../src/world.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createModelLibrary} from '../src/model-assets.mjs';
import {PHOTO_LOOKOUTS,completedLookout,productionPlaces} from '../src/city-experience.mjs';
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
    if (!(object.isMesh || object.isLine || object.isPoints || object.isSprite) ||
        !camera.layers.test(object.layers) || (object.frustumCulled &&
        !(object.isSprite ? frustum.intersectsSprite(object) : frustum.intersectsObject(object)))) return;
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

test('quality tiers preserve city photography, navigation and resource ownership', async t => {
  const gradient = {addColorStop(){}};
  const drawing = new Proxy({measureText:text=>({width:text.length*10})},
    {get:(object,key)=>object[key]??(()=>gradient)});
  t.mock.method(globalThis,'fetch',async path=>new Response(readFileSync(file(String(path)))));
  const document = globalThis.document;
  globalThis.document = {createElement:()=>({getContext:()=>drawing})};
  t.after(() => { if (document) globalThis.document = document; else delete globalThis.document; });
  const manifest = {...read('data/world-manifest.json'),cacheLimit:36};
  const canvas = {style:{},ownerDocument:{defaultView:{innerWidth:1280,innerHeight:800}},width:1280,height:800};
  canvas.ownerDocument.createElement=()=>({
    getContext:()=>({drawImage(){}}),
    toBlob:callback=>callback(new Blob(['test encoding'],{type:'image/png'})),
  });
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
  const deviceRatio = value => {canvas.ownerDocument.defaultView.devicePixelRatio=value;};
  deviceRatio(2);

  let scene, camera, ratio, pixels, rendererDisposals = 0;
  const shadowMap = {};
  const resources = new Map();
  const track = object => {
    if (!resources.has(object)) {
      resources.set(object,0);
      object.addEventListener('dispose',() => resources.set(object,resources.get(object)+1));
    }
  };
  const sunIn = scene => scene.children.find(object => object.isDirectionalLight);
  const rendererFactory = () => ({
    shadowMap,xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    render(s,c) {
      const sun=sunIn(s);
      if (!sun) return;
      scene=s;
      camera=c;
      if (shadowMap.enabled && shadowMap.needsUpdate) {
        if (!sun.shadow.map) {
          sun.shadow.map=new THREE.WebGLRenderTarget(...sun.shadow.mapSize.toArray());
          track(sun.shadow.map);
        }
        shadowMap.needsUpdate=false;
      }
    },
    setRenderTarget(){},clearDepth(){},
    setPixelRatio(value){ratio=value;},
    setSize(width,height){pixels=Math.floor(width*ratio)*Math.floor(height*ratio);},
    dispose(){rendererDisposals++;}
  });
  const world = await createWorld({...config,rendererFactory});
  t.after(world.dispose);
  const settle = async () => {
    for (let i=0;i<160 && world.getState().loading;i++) {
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
  world.setClockHour(22,{playing:false,immediate:true});
  world.setWeather('clear');
  world.setCameraMode('first');
  await settle();
  world.render();
  const sun=sunIn(scene);
  const tiers={
    low:[1.25,1632,1600,false,2048],
    medium:[1.25,6000,2100,true,1024],
    high:[1.5,6000,2600,true,2048],
  };
  const switchTier = mode => {
    const [dpr,far,fogFar,shadows,mapSize]=tiers[mode];
    world.setQuality(mode);
    assert.equal(world.getQuality(),mode);
    assert.deepEqual([ratio,camera.far,scene.fog.far,shadowMap.enabled,sun.shadow.mapSize.x],tiers[mode]);
    assert.deepEqual([sun.castShadow,shadowMap.autoUpdate],[shadows,false]);
    const projection=new THREE.PerspectiveCamera(camera.fov,camera.aspect,camera.near,far);
    assert.deepEqual(camera.projectionMatrix.elements,projection.projectionMatrix.elements);
    world.render();
    if (shadows) assert.equal(sun.shadow.map.width,mapSize);
    else assert.equal(sun.shadow.map,null);
  };
  for (const mode of ['low','medium','high','low','medium','high','low']) switchTier(mode);
  deviceRatio(.75);
  world.resize();
  assert.equal(ratio,.75);
  deviceRatio(2);
  world.resize();
  assert.equal(ratio,tiers.low[0]);
  const fog=scene.fog;
  scene.fog=null;
  world.render();
  assert.equal(camera.far,6000);
  scene.fog=fog;
  world.render();
  assert.equal(camera.far,1632);
  world.setWeather('rain');
  assert.equal(camera.far,1600*.4+32);
  world.setWeather('mist');
  assert.equal(camera.far,1600*.72+32);
  world.setWeather('clear');

  const history = new Map();
  const observeChunks = () => {
    const root=scene.children.find(object=>object.isGroup);
    for (const chunk of root.children.filter(object=>object.isGroup && !object.matrixAutoUpdate)) {
      const mesh=chunk.children.find(object=>object.isMesh && !object.userData.sharedGeometry);
      if (!mesh) continue;
      track(mesh.geometry);
      history.set(chunk,mesh.geometry);
    }
  };
  const walking = () => {
    const {x,y,z}=world.getState();
    const position={x,y,z};
    return [
      world.getWalkingSurfaceAt(position),
      world.getStandingSupport(position),
      ...[[.3,0],[-.3,0],[0,.3],[0,-.3],[40,0],[-40,0],[0,40],[0,-40]].map(([dx,dz]) => world.traceWalk(
        position,{x:x+dx,y,z:z+dz},{body:true})),
    ];
  };
  let oldClipWins=0, blockedWalks=0;
  for (const [name,pose] of [['wuyi',wuyi],['dufu',dufu],['orange',orange],['academy',academy],['egret',egret]]) {
    world.setQuality('medium');
    await visit(pose);
    observeChunks();
    const medium={...mainPass(scene,camera),pixels};
    const walk=walking();
    assert.ok(walk[1],name);
    blockedWalks+=walk.slice(2).filter(probe=>!probe.allowed).length;
    switchTier('low');
    assert.deepEqual(walking(),walk,name);
    const low={...mainPass(scene,camera),pixels};
    camera.far=6000;
    camera.updateProjectionMatrix();
    const old={...mainPass(scene,camera),pixels};
    world.render();
    assert.equal(camera.far,1632);
    // Low and medium share the 1.25 DPR cap. Isolate clipping at equal resolution.
    assert.equal(low.pixels,1600*1000,name);
    assert.equal(low.pixels,medium.pixels,name);
    for (const key of ['calls','triangles']) {
      assert.ok(low[key]<=medium[key],JSON.stringify({name,key,medium,low}));
      assert.ok(low[key]<=old[key],JSON.stringify({name,key,old,low}));
    }
    if (low.calls<old.calls || low.triangles<old.triangles) oldClipWins++;
    t.diagnostic(JSON.stringify({name,medium,old,low}));
  }
  assert.ok(oldClipWins>0,'the shorter frustum removes main-pass submissions');
  assert.ok(blockedWalks>0,'the walking comparisons exercised blocked paths');

  const probes=[
    {position:PHOTO_LOOKOUTS[0].observationWorld,lift:16},
    {radii:[220,330,470],lift:150},
    {radii:[18,26],lift:3},
    {radii:[55,75,95],lift:6},
    {radii:[55,75,95],lift:7},
  ];
  world.setCameraMode('third');
  for (const [index,goal] of PHOTO_LOOKOUTS.entries()) {
    const {position,radii,lift}=probes[index];
    const points=position?[position]:radii.flatMap(radius=>Array.from({length:8},(_,i)=>({
      x:goal.world.x+Math.sin(i*Math.PI/4)*radius,
      z:goal.world.z-Math.cos(i*Math.PI/4)*radius,
    })));
    const subjects = () => world.getPhotoSubjects().filter(s=>goal.objectIds.includes(s.objectId));
    switchTier('medium');
    let found;
    for (const point of points) {
      const dx=goal.world.x-point.x,dz=goal.world.z-point.z;
      if (!await world.restore({...point,yaw:Math.atan2(dx,-dz),pitch:Math.atan2(lift,Math.hypot(dx,dz))})) continue;
      if (subjects().length===goal.objectIds.length) { found=point; break; }
    }
    assert.ok(found,goal.id);
    await settle();
    const medium=subjects();
    assert.equal(medium.length,goal.objectIds.length,goal.id);
    // Bisect the actual 3D distance gate of the production subject/ray query.
    // This measures the range required to recognize every target in the frame.
    let lower=0,upper=800;
    const currentFog=scene.fog;
    currentFog.far=upper;
    assert.deepEqual(subjects(),medium,goal.id);
    while (upper-lower>1) {
      currentFog.far=(lower+upper)/2;
      const sample=subjects();
      if (sample.length!==medium.length ||
          sample.some((s,i)=>s.objectId!==medium[i].objectId || s.visibleSamples!==medium[i].visibleSamples)) lower=currentFog.far;
      else upper=currentFog.far;
    }
    currentFog.far=tiers.medium[2];
    assert.ok(tiers.low[2]*.58-upper>128,goal.id);
    t.diagnostic(`${goal.id}: 3D photo query range <= ${Math.ceil(upper)} m`);

    const wall=new THREE.Mesh(new THREE.BoxGeometry(14,14,.3),new THREE.MeshBasicMaterial());
    const root=scene.children.find(object=>object.isGroup);
    world.render();
    root.updateMatrixWorld(true);
    wall.position.copy(root.worldToLocal(camera.position.clone().add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(.5))));
    wall.quaternion.copy(camera.quaternion);
    root.add(wall);
    try {
      const obscured=subjects();
      assert.equal(obscured.length,0,goal.id);
      switchTier('low');
      assert.deepEqual(subjects(),obscured,goal.id);
    } finally {
      wall.removeFromParent();
      wall.geometry.dispose();
      wall.material.dispose();
    }
    assert.deepEqual(subjects(),medium,goal.id);
    const blob=await world.capture({width:320,height:180});
    const {visibleSubjects}=world.getLastCapture(blob);
    assert.ok(completedLookout(goal,{photos:{[goal.id]:{
      subjectKeys:visibleSubjects.map(subject=>subject.objectId),
    }}}),goal.id);
  }
  await visit(academy);
  const landmark=world.getWalkConnectionEvidence().records.find(path=>path.id==='academy-axis:axis-tour');
  assert.ok(landmark);
  await visit(landmark.points[0]);
  switchTier('medium');
  const interaction=world.interact();
  assert.equal(interaction.placeCandidate?.place.kind,'landmark-guide');
  world.endInteraction();
  switchTier('low');
  assert.deepEqual(world.interact(),interaction);

  await visit(egret);
  observeChunks();
  await visit(wuyi);
  const evicted=[...history].filter(([chunk])=>!chunk.parent);
  assert.ok(evicted.length>0);
  for (const [,geometry] of evicted) assert.equal(resources.get(geometry),1);
  await visit(egret);
  observeChunks();
  assert.ok([...history.keys()].some(chunk=>chunk.parent && evicted.some(([old])=>old.position.equals(chunk.position))));
  switchTier('high');
  world.dispose();
  world.dispose();
  assert.equal(rendererDisposals,1);
  assert.ok([...resources.values()].every(releases=>releases===1));

  const phoneCanvas={
    width:390,height:844,style:{},
    ownerDocument:{...canvas.ownerDocument,defaultView:{
      innerWidth:390,innerHeight:844,devicePixelRatio:3,navigator:{userAgent:'iPhone'},
    }},
  };
  const phone=await createWorld({...config,canvas:phoneCanvas,rendererFactory:options=>{
    assert.equal(options.antialias,true);
    return rendererFactory();
  }});
  try {
    for(const mode of ['low','medium','high']){
      phone.setQuality(mode);
      assert.equal(ratio,2.0);
      assert.equal(pixels,780*1688);
    }
  } finally { phone.dispose(); }
});
