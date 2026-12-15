import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createResourceRegistry } from '../src/frame-metrics.mjs';
import { createRenderPages, selectLodTier } from '../src/render-pages.mjs';
import { createResourcePool } from '../src/resource-pool.mjs';
import { classifyShadowCaster, createShadowPass, withProtectedRendererClear } from '../src/shadow-pass.mjs';
import { createWorld } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';

function renderFixture(options) {
  const pages = createRenderPages(options);
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshStandardMaterial();
  const shell = { domain: 'static-shell', geometry, material, materialSignature: 'concrete', castShadow: true };
  const close = () => {
    pages.dispose();
    geometry.dispose();
    material.dispose();
  };
  return { pages, shell, close };
}

test('global pages combine chunks, bound frame work and rebase existing geometry', () => {
  const { pages, shell, close } = renderFixture();
  const otherGeometry = new THREE.BoxGeometry(2);
  let sourceDisposals = 0;
  shell.geometry.addEventListener('dispose', () => sourceDisposals++);
  try {
    for (let chunk = 0; chunk < 4; chunk++) {
      pages.upsertOwner(`chunk-${chunk}`, Array.from({ length: 32 }, (_, id) => ({
        ...shell, x: chunk * 12 + id % 2, z: Math.floor(id / 2) * 4,
        geometry: id % 2 ? otherGeometry : shell.geometry,
      })));
    }
    pages.upsertOwner('west', [{ ...shell, x: -0.01 }]);
    assert.equal(pages.getStats().dirtyPages, 2);
    assert.equal(pages.commitDirtyPages({ maxPagesPerFrame: 1 }), 1);
    assert.equal(pages.getStats().pageCount, 1);
    assert.equal(pages.commitDirtyPages({ maxPagesPerFrame: 1 }), 1);
    const { estimatedDrawCalls, unbatchedDrawCalls } = pages.getStats();
    assert.equal(unbatchedDrawCalls, 129);
    assert.equal(estimatedDrawCalls, 2);
    assert.ok(estimatedDrawCalls <= unbatchedDrawCalls * 0.75);
    const [page, west] = pages.getCommittedPages();
    assert.equal(page.pageKey, '0_0');
    assert.equal(west.pageKey, '-1_0');
    const mesh = page.root.children[0];
    assert.equal(mesh.geometry.index.count, shell.geometry.index.count * 128);
    const world = new THREE.Vector3();
    pages.setOriginOffset(256, -128);
    assert.deepEqual(mesh.getWorldPosition(world).toArray(), [-256, 0, 128]);
    assert.deepEqual(pages.getCommittedPages()[0], page);
    assert.equal(page.root.children[0].geometry, mesh.geometry);
    assert.equal(pages.commitDirtyPages(), 0);
    pages.removeOwner('chunk-0');
    assert.equal(pages.getStats().dirtyPages, 1);
    pages.commitDirtyPages();
    assert.equal(pages.getCommittedPages()[1].version, west.version);
    assert.equal(pages.getStats().unbatchedDrawCalls, 97);
    pages.dispose();
    assert.equal(sourceDisposals, 0);
  } finally {
    close();
    otherGeometry.dispose();
  }
});

test('mutable slots and actors own live handles and leave static geometry untouched', () => {
  const { pages, shell, close } = renderFixture();
  try {
    const display = new THREE.Mesh(shell.geometry, shell.material);
    const actor = new THREE.Mesh(shell.geometry, shell.material);
    const staticSlots = [{ ...shell, slotId: 'wall' }, { ...shell, slotId: 'roof', x: 3 }];
    const shop = object => ({ domain: 'mutable-slot', x: 6, object, slotId: 'display' });
    pages.upsertOwner('shop', [...staticSlots, shop(display)]);
    pages.upsertOwner('actor', [{ domain: 'dynamic-entity', object: actor }]);
    pages.commitDirtyPages();
    const [page] = pages.getCommittedPages();
    assert.ok(page.root.children[0].isInstancedMesh);
    assert.equal(page.root.children[0].count, 2);
    const replacement = new THREE.Mesh(shell.geometry, shell.material);
    const handles = pages.upsertOwner('shop', [...staticSlots, shop(replacement)]);
    assert.equal(display.parent, null);
    assert.equal(handles.get('display').object, replacement);
    actor.position.x = 5;
    assert.equal(actor.getWorldPosition(new THREE.Vector3()).x, 5);
    assert.equal(pages.getStats().mutableOwners, 1);
    pages.upsertOwner('shop', staticSlots);
    assert.equal(replacement.parent, null);
    assert.deepEqual(pages.getStats(), {
      pageCount: 1, dirtyPages: 0, estimatedDrawCalls: 2, unbatchedDrawCalls: 3, mutableOwners: 0,
    });
    assert.deepEqual(pages.getCommittedPages()[0], page);
    pages.removeOwner('actor');
    pages.removeOwner('shop');
    pages.commitDirtyPages();
    assert.equal(actor.parent, null);
    assert.equal(pages.root.children.length, 1);
    assert.equal(pages.root.children[0].children.length, 0);
    assert.deepEqual(pages.getStats(), {
      pageCount: 0, dirtyPages: 0, estimatedDrawCalls: 0, unbatchedDrawCalls: 0, mutableOwners: 0,
    });
  } finally {
    close();
  }
});

test('offscreen catalogue adds no submissions and page batching can be disabled independently', () => {
  for (const enabled of [true, false]) {
    const { pages, shell, close } = renderFixture({ enabled });
    try {
      pages.upsertOwner('street', [shell, { ...shell, x: 3 }]);
      pages.commitDirtyPages();
      const before = pages.getStats();
      for (const [domain, count] of [['dynamic-entity', 50], ['mutable-slot', 10]]) {
        for (let id = 0; id < count; id++) {
          pages.upsertOwner(`${domain}-${id}`, [{ domain, visible: false }]);
        }
      }
      assert.equal(pages.commitDirtyPages(), 0);
      assert.deepEqual(pages.getStats(), before);
      assert.equal(before.estimatedDrawCalls, enabled ? 1 : 2);
      assert.equal(before.pageCount, enabled ? 1 : 0);
    } finally {
      close();
    }
  }
});

test('visibility domains, render layers and transparent meshes stay separate', () => {
  const { pages, shell, close } = renderFixture();
  const glass = new THREE.MeshStandardMaterial({ transparent: true });
  try {
    pages.upsertOwner('block', [
      shell, { ...shell, visibilityKey: 'floor-2' }, { ...shell, layerMask: 2 },
      { ...shell, material: glass }, { ...shell, material: glass, x: 5 },
    ]);
    pages.commitDirtyPages();
    assert.equal(pages.getStats().pageCount, 3);
    assert.equal(pages.getStats().estimatedDrawCalls, 5);
  } finally {
    close();
    glass.dispose();
  }
});

test('LOD hysteresis resists both boundary oscillations and honors projected landmark size', () => {
  for (const [boundary, inside, outside] of [[35, 'near', 'mid'], [100, 'mid', 'far']]) {
    for (const initial of [inside, outside]) {
      let tier = initial;
      for (let i = 0; i < 100; i++) {
        tier = selectLodTier(boundary + (i % 2 ? 2 : -2), { previousTier: tier });
        assert.equal(tier, initial);
      }
    }
    assert.equal(selectLodTier(boundary * 1.11, { previousTier: inside }), outside);
    assert.equal(selectLodTier(boundary * 0.89, { previousTier: outside }), inside);
  }
  assert.equal(selectLodTier(230, { landmarkOverride: { projectedPixels: 55, minPixels: 48 } }), 'mid');
  assert.equal(selectLodTier(230, { landmarkOverride: { projectedPixels: 45, minPixels: 48 } }), 'far');
  assert.equal(selectLodTier(230, { landmarkOverride: { projectedPixels: 55, minPixels: 48, tier: 'near' } }), 'near');
});

test('actor movement does not repaint static depth and every cache key invalidates once', () => {
  const pass = createShadowPass();
  const renderer = { autoClear: true, clear() {} };
  const input = { sunMatrixKey: 'projection', viewportKey: '1024x1024', staticPageVersion: 1,
    layerMask: 1, contextVersion: 0 };
  let staticDraws = 0;
  let dynamicDraws = 0;
  const draw = () => pass.render(renderer, input, {
    drawStaticDepth: () => staticDraws++, drawDynamicNear: () => dynamicDraws++,
  });
  const player = { domain: 'dynamic-entity', kind: 'player', x: 0 };
  assert.equal(classifyShadowCaster({ domain: 'static-shell' }), 'static-depth');
  assert.equal(classifyShadowCaster({ domain: 'dynamic-entity', kind: 'vehicle', lodTier: 'near' }), 'dynamic-near');
  assert.equal(classifyShadowCaster({ domain: 'dynamic-entity', kind: 'vehicle', lodTier: 'far' }), 'contact-only');
  assert.equal(classifyShadowCaster({ domain: 'dynamic-entity', kind: 'npc', lodTier: 'mid' }), 'contact-only');
  assert.equal(pass.evaluateStaticShadowCache(input), true);
  draw();
  for (let i = 0; i < 100; i++) {
    player.x++;
    assert.equal(classifyShadowCaster(player), 'dynamic-near');
    assert.equal(pass.evaluateStaticShadowCache(input), false);
    draw();
  }
  assert.equal(dynamicDraws, 101);
  assert.equal(staticDraws, 1);
  for (const key of Object.keys(input)) {
    input[key] = String(input[key]) + '-changed';
    const before = staticDraws;
    draw();
    draw();
    assert.equal(staticDraws - before, 1);
  }
});

test('shadow failure restores renderer state, retries static depth and supports native PCF', () => {
  const prototype = { clear() {} };
  const renderer = Object.assign(Object.create(prototype), { autoClear: true });
  const throwAfterClearPatch = () => {
    renderer.autoClear = false;
    renderer.clear = () => {};
    throw new Error('depth draw failed');
  };
  assert.throws(() => withProtectedRendererClear(renderer, throwAfterClearPatch), /depth draw failed/);
  assert.equal(renderer.autoClear, true);
  assert.equal(renderer.clear, prototype.clear);
  assert.equal(Object.hasOwn(renderer, 'clear'), false);
  const state = { sunMatrixKey: 0, viewportKey: 0, staticPageVersion: 0, layerMask: 1, contextVersion: 0 };
  const pass = createShadowPass();
  assert.throws(() => pass.render(renderer, state, { drawStaticDepth: throwAfterClearPatch }), /depth draw failed/);
  assert.equal(pass.evaluateStaticShadowCache(state), true);
  pass.render(renderer, state, { drawStaticDepth() {}, drawDynamicNear() {} });
  assert.equal(pass.evaluateStaticShadowCache(state), false);
  const native = createShadowPass({ fallbackNativePCF: true });
  assert.equal(native.render(renderer, {}, { drawNativePCF: () => 123 }), 123);
  assert.equal(native.evaluateStaticShadowCache({}), false);
});

test('resource pool reuses owned and cold resources, evicts LRU in slices and audits disposal', () => {
  const resourceRegistry = createResourceRegistry();
  const pool = createResourcePool({ maxPoolBytes: 10, resourceRegistry });
  const disposed = [];
  const factory = name => () => ({ dispose: () => disposed.push(name) });
  const acquire = (name, owner, extra) => pool.acquire('geometry', name, factory(name), { owner, bytes: 6, ...extra });
  const release = (name, owner) => pool.release('geometry', name, { owner });
  const a = acquire('a', 'chunk-a');
  assert.equal(acquire('a', 'chunk-a'), a);
  assert.equal(acquire('a', 'chunk-b'), a);
  assert.equal(release('a', 'unknown'), false);
  release('a', 'chunk-a');
  release('a', 'chunk-a');
  assert.equal(pool.getStats().coldBytes, 0);
  assert.equal(resourceRegistry.auditLeaks({ allowedOwners: ['chunk-b'] }).ok, true);
  release('a', 'chunk-b');
  assert.equal(pool.getStats().coldBytes, 6);
  assert.equal(acquire('a', 'chunk-a'), a);
  release('a', 'chunk-a');
  acquire('b', 'chunk-b');
  release('b', 'chunk-b');
  acquire('c', 'chunk-c');
  release('c', 'chunk-c');
  const shared = acquire('shared', 'chunk-a', { worldShared: true });
  release('shared', 'chunk-a');
  assert.equal(acquire('shared', 'chunk-b', { worldShared: true }), shared);
  release('shared', 'chunk-b');
  assert.deepEqual(pool.getStats(), { coldBytes: 6, pendingBytes: 12, coldCount: 1, pendingCount: 2 });
  assert.deepEqual(disposed, []);
  assert.equal(pool.drainEvictions(1), 1);
  assert.deepEqual(disposed, ['a']);
  assert.equal(pool.drainEvictions(1), 1);
  assert.deepEqual(disposed, ['a', 'b']);
  assert.equal(resourceRegistry.auditLeaks({ allowedOwners: ['worldShared'], maxPoolBytes: 10 }).ok, true);
  pool.disposeAll();
  assert.deepEqual(disposed, ['a', 'b', 'c', 'shared']);
  assert.equal(resourceRegistry.auditLeaks().ok, true);
  assert.equal(resourceRegistry.auditLeaks().byKind.geometry, 0);
});

test('failed resource disposal stays auditable and can be retried', () => {
  const pool = createResourcePool({ maxPoolBytes: 0 });
  let attempts = 0;
  pool.acquire('texture', 'atlas', () => ({
    dispose() {
      if (++attempts === 1) throw new Error('temporary disposal failure');
    },
  }), { owner: 'chunk', bytes: 1 });
  pool.release('texture', 'atlas', { owner: 'chunk' });
  assert.throws(() => pool.drainEvictions(1), /temporary disposal failure/);
  const audit = pool.resourceRegistry.auditLeaks();
  assert.equal(audit.ok, false);
  assert.equal(audit.byKind.texture, 1);
  assert.equal(pool.drainEvictions(1), 1);
  assert.equal(pool.resourceRegistry.auditLeaks().ok, true);
});

async function createStreamingWorld(t,{streamingRenderDetails=false}={}){
  const drawing=new Proxy({}, {get:(_,key)=>key==='canvas'?undefined:()=>({addColorStop(){}})});
  const document=Object.getOwnPropertyDescriptor(globalThis,'document');
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{
    if(document)Object.defineProperty(globalThis,'document',document);
    else delete globalThis.document;
  });
  const canvas={style:{},width:800,height:600,ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}}};
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const tile=(ix,bx)=>({key:`${ix}_0`,ix,iz:0,terrain,buildings:[
    {id:`way/${ix+1}`,height:12,polygon:[[bx,54],[bx+8,54],[bx+8,62],[bx,62]]},
  ]});
  const manifest={schemaVersion:1,chunkSize:128,start:{x:115,z:64},chunks:{
    '0_0':tile(0,99),'1_0':tile(1,135),'40_0':tile(40,5166),
  }};
  let target=null, scene, staticDraws=0, dynamicDraws=0;
  const staticCasters=[];
  const resourceRegistry=createResourceRegistry();
  const shadowMap={
    render([sun],drawScene){
      const previous=target;
      if(drawScene===scene)dynamicDraws++;
      else{
        staticDraws++;
        staticCasters.push(drawScene.children.flatMap(root=>{
          if(root.isMesh)return [root];
          return root.children.filter(mesh=>mesh.castShadow);
        }));
      }
      sun.shadow.map??=new THREE.WebGLRenderTarget(sun.shadow.mapSize.x,sun.shadow.mapSize.y,{
        depthTexture:new THREE.DepthTexture(sun.shadow.mapSize.x,sun.shadow.mapSize.y),
      });
      renderer.setRenderTarget(sun.shadow.map);
      renderer.clear();
      renderer.setRenderTarget(previous);
      this.needsUpdate=false;
    },
  };
  const renderer={
    shadowMap,xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},autoClear:true,
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>target,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,setRenderTarget:value=>{target=value;},
    getClearColor:color=>color.setHex(0),clear(){},copyTextureToTexture(){},
    render(value,camera){
      const sun=value.children.find(o=>o.isDirectionalLight&&o.castShadow);
      if(!sun)return;
      scene=value;
      scene.updateMatrixWorld(true);
      if(shadowMap.enabled&&shadowMap.needsUpdate)shadowMap.render([sun],scene,camera);
    },
    setPixelRatio(){},setSize(){},dispose(){},
  };
  const world=await createWorld({
    canvas,manifest,resourceRegistry,rendererFactory:()=>renderer,visualDetails:{streamingRenderDetails,renderPages:true},
    async sourceModelFactory(options){
      const kit=await createSourceModelKit({...options,
        loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}}),
      });
      return {...kit,decorate(entry,heightAt){
        kit.decorate(entry,heightAt);
        for(const domain of ['static-shell','mutable-slot']){
          const mesh=new THREE.Mesh(new THREE.BoxGeometry(2,3,2),new THREE.MeshStandardMaterial({fog:false}));
          mesh.userData.renderDomain=domain;
          if(domain==='mutable-slot')mesh.userData.buildingVolume='fixture-storefront';
          if(domain==='mutable-slot')mesh.userData.buildingSurfaceRole='exterior';
          mesh.name=`${entry.key}-${domain}`;
          mesh.position.set(entry.ix===0?107:20,12,domain==='static-shell'?60:66);
          mesh.castShadow=true;
          entry.group.add(mesh);
        }
      }};
    },
  });
  t.after(world.dispose);
  world.setTime('day');
  world.render();
  const pages=scene.getObjectByName('static-render-pages');
  return {world,scene,pages,resourceRegistry,staticCasters,getDraws:()=>({staticDraws,dynamicDraws})};
}

test('createWorld updates static depth for intersecting shells, with zero redraws for player motion or distant publication', async t=>{
  const {world,scene,pages,staticCasters,getDraws}=await createStreamingWorld(t);
  assert.deepEqual(getDraws(),{staticDraws:1,dynamicDraws:1});
  assert.ok(pages.children.slice(1).some(page=>page.children.some(mesh=>staticCasters[0].includes(mesh))));
  const player=scene.getObjectByName('block-person-player');
  const mutable=scene.getObjectByName('0_0-mutable-slot');
  assert.ok(!staticCasters[0].some(mesh=>mesh.geometry===mutable.geometry));
  mutable.position.x+=.2;
  mutable.updateMatrix();
  const nextPlayerPosition=player.position.x+.1;
  player.position.x=nextPlayerPosition;
  assert.equal(world.setPlayerAppearance({eyeSpacing:1}),true); // Request an actor-only refresh.
  world.render();
  assert.equal(player.position.x,nextPlayerPosition);
  assert.deepEqual(getDraws(),{staticDraws:1,dynamicDraws:2});
  assert.equal(await world.restore({x:147,z:64,y:1000}),false);
  world.render();
  assert.deepEqual(getDraws(),{staticDraws:2,dynamicDraws:3});
  assert.ok(staticCasters[1].length>staticCasters[0].length);
  assert.equal(await world.restore({x:5184,z:64,y:1000}),false);
  world.render();
  assert.equal(world.getState().activeChunks,3);
  assert.deepEqual(getDraws(),{staticDraws:2,dynamicDraws:4});
  assert.equal(pages.getObjectById(player.id),undefined);
});

test('createWorld detaches streamed page owners, rebases the replacement and drains the cold pool on disposal', async t=>{
  const {world,pages,resourceRegistry,staticCasters}=await createStreamingWorld(t,{streamingRenderDetails:true});
  const initial=[];
  pages.traverse(node=>{if(node.isMesh)initial.push(node);});
  assert.ok(initial.length>0);
  assert.equal(await world.restore({x:5184,z:64,y:10}),true);
  assert.equal(world.getStandingSupport({x:115,z:64,y:10}),null);
  const coldBytes=resourceRegistry.auditLeaks().poolBytes;
  assert.ok(coldBytes>0);
  world.render();
  assert.ok(resourceRegistry.auditLeaks().poolBytes<coldBytes);
  const remaining=[];
  pages.traverse(node=>{if(node.isMesh)remaining.push(node);});
  assert.ok(remaining.length>0);
  assert.ok(remaining.every(mesh=>!initial.includes(mesh)));
  assert.ok(remaining.every(mesh=>Math.abs(new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3()).x)<128));
  assert.ok(staticCasters.at(-1).every(mesh=>!staticCasters[0].includes(mesh)));
  world.dispose();
  assert.equal(pages.parent,null);
  assert.equal(resourceRegistry.auditLeaks().ok,true);
  assert.equal(resourceRegistry.auditLeaks().poolBytes,0);
});
