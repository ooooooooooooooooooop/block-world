import {readFileSync} from 'node:fs';
import {compileLandscapeAssembly} from '../src/landscape-assembly.mjs';
import {prepareRoadSection} from '../src/road-sections.mjs';
import {disposeTree,shadowRefreshDue,sampleTerrain} from '../src/world.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCityClouds } from '../src/city-clouds.mjs';
import { createStreetscapeKit } from '../src/streetscape-details.mjs';
import { createPlanarIndex } from '../src/planar-index.mjs';

function ecologyFixture({ heightAt = () => 10, amend = () => {}, ...options } = {}) {
  const entry = { key: 'eco', terrain: { size: 200 }, originX: 0, originZ: 0, group: new THREE.Group(),
    landuse: [{ kind: 'grass', polygon: [[0, 0], [200, 0], [200, 200], [0, 200]] }],
    buildings: [], roads: [] };
  entry.roads.push(prepareRoadSection({ id: '1', kind: 'primary', width: 8, sourceLength: 170, stations: [0, 170],
    nativeNodeIds: ['start', 'end'], points: [{ x: 10, z: 60, y: 10 }, { x: 180, z: 60, y: 10 }],
  }, entry));
  const kit = createStreetscapeKit({ surfaces: { texture: () => null }, createMaterial: color => new THREE.MeshLambertMaterial({ color }) });
  amend(entry);
  entry.streetscape = kit.buildChunkDetails(entry, { heightAt, ...options });
  return { kit, entry, ecology: entry.streetscape.ecology, dispose() { disposeTree(entry.group); kit.dispose(); } };
}

test('ecology uses a deterministic static prefix across quality levels', () => {
  const a = ecologyFixture(), b = ecologyFixture();
  assert.ok(a.ecology.mediumCount > 0 && a.ecology.mediumCount <= 48);
  assert.ok(a.ecology.highCount > a.ecology.mediumCount && a.ecology.highCount <= 144);
  assert.ok(a.ecology.counts.verges > 0);
  const mesh = a.ecology.mesh;
  assert.deepEqual(mesh.instanceMatrix.array, b.ecology.mesh.instanceMatrix.array);
  assert.deepEqual(mesh.instanceColor.array, b.ecology.mesh.instanceColor.array);
  assert.equal(mesh.instanceMatrix.usage, THREE.StaticDrawUsage);
  const cameraWorld = { x: 50, z: 60 };
  for (const [quality, count] of [['medium', a.ecology.mediumCount], ['high', a.ecology.highCount], ['low', 0]]) {
    a.kit.syncEcology([a.entry], { quality, cameraWorld });
    assert.equal(mesh.count, count);
    assert.equal(mesh.visible, count > 0);
    assert.equal(a.kit.evidence().ecology.drawCalls, count > 0 ? 1 : 0);
  }
  a.dispose();
  b.dispose();
});

test('ecology verifies verge slope, plane residual, continuous entry clearance, and reservations', () => {
  const verges = [];
  const base = ecologyFixture({ ecologyAllowed: c => { if (c.kind === 'verge') verges.push(c); } });
  assert.ok(verges.length >= 2);
  const v = verges.find(c => c.x > 50 && c.x < 150);
  assert.ok(v);
  const occurrences = options => {
    const accepted = [];
    const f = ecologyFixture({ ...options, ecologyAllowed: c => { if (c.kind === 'verge') accepted.push(c); } });
    f.dispose();
    return accepted;
  };
  const hasTarget = options => occurrences(options).some(c => c.x === v.x && c.z === v.z);
  const slope = gradient => (x, z) => 10 + (Math.abs(z - v.z) < .4 ? gradient * (x - v.x) : 0);
  assert.equal(hasTarget({ heightAt: slope(.20) }), true);
  assert.equal(hasTarget({ heightAt: slope(.22) }), false);
  assert.equal(hasTarget({ heightAt: (x, z) => 10 + (Math.hypot(x - v.x, z - v.z) < .05 ? .035 : 0) }), false);
  assert.equal(hasTarget({ reserved: (x, z) => x === v.x && z === v.z }), false);
  for (const side of [-1, 1]) assert.equal(hasTarget({ amend: e => {
    const z = v.z + side * (v.radius + .89);
    e.walkConnections = [{ anchorRole: 'entrance', width: 1.4, points: [{ x: v.x - 20, z }, { x: v.x + 20, z }] }];
  } }), false);
  assert.equal(hasTarget({ amend: e => {
    const z = v.z + v.radius + .91;
    e.walkConnections = [{ anchorRole: 'entrance', width: 1.4, points: [{ x: v.x - 20, z }, { x: v.x + 20, z }] }];
  } }), true);
  for (const amend of [
    e => { e.furnitureIndex = createPlanarIndex([v], p => ({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z })); },
    e => { e.groundOpenings = { overlaps: b => b.minX < v.x && b.maxX > v.x && b.minZ < v.z && b.maxZ > v.z }; },
    e => { e.landuse = []; },
    e => { e.roads.push({ id: 'junction', kind: 'service', points: [{ x: v.x, z: v.z + 7.95 }, { x: v.x, z: v.z + 50 }] }); },
  ]) assert.equal(hasTarget({ amend }), false);
  // The first possible verge is close to an end marking even though the
  // candidate centre itself lies outside the roadway.
  for (const c of verges) {
    assert.ok([10, 180].every(x => Math.hypot(c.x - x, c.z - 60) >= 8 + c.radius));
    const mesh = base.entry.streetscape.group.getObjectByName('streetscape-crosswalk');
    const m = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      p.setFromMatrixPosition(m);
      s.setFromMatrixScale(m);
      assert.ok(Math.hypot(c.x - p.x, c.z - p.z) >= 3 + c.radius + Math.hypot(s.x, s.z) / 2 - 1e-6);
    }
  }
  base.dispose();
});

test('city-clouds 生成单个 InstancedMesh 浮云并支持三时段配色与清理', () => {
  const scene = new THREE.Scene();
  const clouds = createCityClouds(scene, { cloudCount: 12 });
  assert.equal(scene.children.includes(clouds.mesh), true);
  assert.equal(clouds.mesh.isInstancedMesh, true);
  assert.equal(clouds.mesh.castShadow, false);
  assert.ok(clouds.evidence().instanceCount >= 24);

  clouds.setTime('sunset');
  assert.equal(clouds.evidence().mode, 'sunset');
  clouds.setTime('night');
  assert.equal(clouds.evidence().mode, 'night');
  clouds.update(0.1, 100, -50, 0, 0);

  let disposed=0;clouds.mesh.addEventListener("dispose",()=>disposed++);
  clouds.dispose();assert.equal(disposed,1);
  assert.equal(scene.children.includes(clouds.mesh), false);
});

test('streetscape-details 按分块合批生成斑马线、行道树、雨棚、招牌与屋顶细节且不改物理数据', () => {
  const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const kit = createStreetscapeKit({
    surfaces: { texture: () => dummyTex },
    createMaterial: (color, opts = {}) => new THREE.MeshLambertMaterial({ color, ...opts }),
  });

  const entry = {
    key: '0_0',
    originX: 0,
    originZ: 0,
    group: new THREE.Group(),
    roads: [{
      id: 'r1',
      kind: 'tertiary',
      width: 8,
      crossSection: { bands: [{ min: -5, max: 5 }] },
      points: [{ x: 0, y: 10, z: 0 }, { x: 80, y: 10, z: 0 }],
    }],
    buildings: [{
      id: 'b1',
      minY: 10,
      maxY: 26,
      height: 16,
      polygon: [[10, 10], [30, 10], [30, 26], [10, 26]],
    }],
    furniture: [],
  };

  const result = kit.buildChunkDetails(entry, {
    heightAt: () => 10,
    buildingsAt: () => false,
    waterAt: () => false,
  });

  assert.ok(result.counts.markings > 0, '应生成斑马线与停止线');
  assert.ok(result.counts.trees > 0, '应生成行道树');
  assert.ok(result.counts.drawCalls <= 7, '全分块街景细节合批不超过 7 个 Draw Call');
  assert.equal(entry.furniture.length, 0, '纯视觉表达层不得写入物理障碍列表');

  entry.terrain={size:100};
  entry.roads[0].points=[{x:0,y:10,z:50},{x:80,y:18,z:50}];
  const constrained=kit.buildChunkDetails(entry,{roadHeight:(road,x,z)=>10+x*.1+z*.02,reserved:()=>true});
  assert.equal(constrained.counts.trees+constrained.counts.accents+constrained.counts.signs+constrained.counts.roofs,0);
  const mesh=constrained.group.getObjectByName('streetscape-crosswalk');
  assert.ok(mesh.count>0);
  for(let i=0;i<mesh.count;i++){
    const matrix=new THREE.Matrix4();mesh.getMatrixAt(i,matrix);
    for(const u of [-.5,.5])for(const v of [-.5,.5]){
      const p=new THREE.Vector3(u,0,v).applyMatrix4(matrix);
      assert.ok(p.x>70,'clipped endpoint must not generate markings');
      assert.ok(Math.abs(p.y-(10+p.x*.1+p.z*.02+.025))<1e-5);
    }
  }
  kit.setTime('night');
  assert.equal(kit.evidence().timeMode, 'night');
  kit.dispose();
  dummyTex.dispose();
});

test('chunk eviction releases instances and preserves shared resources',()=>{
  const material=new THREE.MeshBasicMaterial({map:new THREE.Texture()});
  material.userData.worldShared=true;
  const shared=new THREE.BoxGeometry(),owned=new THREE.BoxGeometry(),group=new THREE.Group();
  const a=new THREE.InstancedMesh(owned,material,1),b=new THREE.InstancedMesh(shared,material,1);
  b.userData.sharedGeometry=true;group.add(a,b);
  const events=[a,b,owned,shared,material,material.map].map(resource=>{
    const log=[];resource.addEventListener('dispose',()=>log.push(1));return log;
  });
  disposeTree(group);
  assert.deepEqual(events.map(e=>e.length),[1,1,1,0,0,0]);
  shared.dispose();material.map.dispose();material.dispose();
});

test('medium shadows follow elevation and caster updates within budget',()=>{
  const old=new THREE.Vector3(),target=old.clone();
  const due=(elapsed,changed)=>shadowRefreshDue(false,false,80,elapsed,target,old,changed);
  assert.equal(due(100,false),false);
  assert.equal(due(79,true),false);
  assert.equal(due(80,true),true);
  target.y+=1;
  assert.equal(due(80,false),true);
});

test('R175 released road corridors stay free of neighbouring streetscape volumes',()=>{
  const data=JSON.parse(readFileSync(new URL('../data/chunks/-5_0.json',import.meta.url)));
  const entry={key:data.key,originX:data.ix*data.terrain.size,originZ:data.iz*data.terrain.size,
    terrain:data.terrain,group:new THREE.Group(),buildings:data.buildings.map(b=>({...b,
      minY:b.baseDatum.elevation,maxY:b.baseDatum.elevation+b.height}))};
  entry.roads=data.roads.map(r=>prepareRoadSection({...r,points:r.points.map(([x,y,z])=>({x,y,z}))},entry));
  const heightAt=(x,z)=>sampleTerrain(entry,x,z);
  const landscape=compileLandscapeAssembly({entry,data,sites:[],heightAt});
  const kit=createStreetscapeKit({surfaces:{texture:()=>null},createMaterial:(color,opts)=>new THREE.MeshLambertMaterial({color,...opts})});
  const {group}=kit.buildChunkDetails(entry,{heightAt,reserved:(x,z,y,r)=>landscape.reservesDecoration({x,z},r)});
  const corridors=entry.roads.filter(r=>['390184378','390184379','368350135'].includes(r.id));
  assert.equal(corridors.length,3);
  let checked=0;
  for(const mesh of group.children){
    if(mesh.name==='streetscape-crosswalk')continue;
    for(let i=0;i<mesh.count;i++){
      const matrix=new THREE.Matrix4();mesh.getMatrixAt(i,matrix);
      const pos=new THREE.Vector3().setFromMatrixPosition(matrix);
      const scale=new THREE.Vector3().setFromMatrixScale(matrix);
      const radius=Math.hypot(scale.x,scale.z)/2;
      const x=pos.x+entry.originX,z=pos.z+entry.originZ;
      for(const road of corridors)for(let j=1;j<road.points.length;j++){
        const a=road.points[j-1],b=road.points[j],dx=b.x-a.x,dz=b.z-a.z;
        const t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1)));
        assert.ok(Math.hypot(x-a.x-t*dx,z-a.z-t*dz)>=radius+road.width/2,mesh.name+' overlaps '+road.id);
      }
      checked++;
    }
  }
  assert.ok(checked>0);disposeTree(group);kit.dispose();
});
