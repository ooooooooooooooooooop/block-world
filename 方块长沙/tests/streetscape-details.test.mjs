import {readFileSync} from 'node:fs';
import {compileLandscapeAssembly} from '../src/landscape-assembly.mjs';
import {prepareRoadSection} from '../src/road-sections.mjs';
import {disposeTree,shadowRefreshDue,sampleTerrain} from '../src/world.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCityClouds } from '../src/city-clouds.mjs';
import { createStreetscapeKit, shouldSkipGenericStreetscape } from '../src/streetscape-details.mjs';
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

test('source street-tree stations cross tile cuts once, with separate arterial and narrow street metre envelopes',()=>{
 const kit=createStreetscapeKit({surfaces:{texture:()=>null},createMaterial:color=>new THREE.MeshLambertMaterial({color})});
 const build=(originX,x0,x1)=>{
  const entry={originX,originZ:0,key:String(originX),terrain:{size:100},group:new THREE.Group(),buildings:[],
   roads:[['primary',18,24],['residential',6,72]].map(([kind,width,z])=>({
    kind,width,id:kind,sourceLength:180,stations:[x0-10,x1-10],
    points:[{x:x0,y:10,z},{x:x1,y:10,z}],
   }))};
  return kit.buildChunkDetails(entry,{heightAt:()=>10,ecologyEnabled:false,eyeLevelStreetscape:false}).group;
 };
 const left=build(0,10,100),right=build(100,100,190);
 try{
  const seen=new Set(), heights={arterial:[],local:[]};
  for(const meshGroup of [left,right]){
   const {roads,rows}=meshGroup.userData.streetTrees;
   assert.ok(rows.some(r=>r.form==='arterial')&&rows.some(r=>r.form==='local'));
   for(const road of roads){
    assert.equal(road.candidates,road.trees+road.benches+Object.values(road.rejected).reduce((a,b)=>a+b));
   }
   const canopy=meshGroup.getObjectByName('streetscape-canopy');
   const crowns=canopy.geometry.getAttribute('instanceCrown'),originX=meshGroup===left?0:100;
   for(const row of rows){
    const key=row.roadId+':'+row.station+':'+row.side;
    assert.ok(!seen.has(key),key);
    seen.add(key);
    assert.ok(row.x>=originX&&row.x<originX+100);
    assert.equal((row.station-9)%(row.form==='arterial'?18:16),0);
    for(let i=0;i<canopy.count;i++){
     if(Math.abs(crowns.getX(i)+originX-row.x)>.001||Math.abs(crowns.getY(i)-row.z)>.001)continue;
     const base=crowns.getZ(i)-row.y;
     assert.ok(base>=(row.form==='arterial'?4.5:2.79));
     heights[row.form].push(base+1/crowns.getW(i));
    }
   }
  }
  assert.ok(Math.min(...heights.arterial)>Math.max(...heights.local));
  assert.ok(left.userData.streetTrees.rows.some(r=>r.x>94));
  assert.ok(right.userData.streetTrees.rows.some(r=>r.x<=115));
 }finally{disposeTree(left);disposeTree(right);kit.dispose();}
});

test('long arterial rows share the existing chunk quota with eligible side streets',()=>{
 const kit=createStreetscapeKit({surfaces:{texture:()=>null},createMaterial:color=>new THREE.MeshLambertMaterial({color})});
 const terrain={size:6000},group=new THREE.Group();
 const roads=[['primary',18,50],['residential',6,130]].map(([kind,width,z])=>({
  id:kind,kind,width,sourceLength:5000,stations:[0,5000],
  points:[{x:10,y:10,z},{x:5010,y:10,z}],
 }));
 try{
  const details=kit.buildChunkDetails({originX:0,originZ:0,key:'quota',terrain,group,roads},
   {heightAt:()=>10,ecologyEnabled:false,eyeLevelStreetscape:false});
  const [arterial,local]=details.group.userData.streetTrees.roads;
  assert.equal(details.counts.trees,220);
  assert.ok(arterial.trees>90&&local.trees>90);
  assert.ok(arterial.rejected.budget>0&&local.rejected.budget>0);
 }finally{disposeTree(group);kit.dispose();}
});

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

test('shouldSkipGenericStreetscape filters non-commercial families and osmSigns suppresses nearby generic signs', () => {
  assert.equal(shouldSkipGenericStreetscape(null), false);
  assert.equal(shouldSkipGenericStreetscape({}), false);
  assert.equal(shouldSkipGenericStreetscape({ family: 'unknown' }), false);
  assert.equal(shouldSkipGenericStreetscape({ family: 'commercial' }), false);
  assert.equal(shouldSkipGenericStreetscape({ family: 'office' }), false);
  for (const fam of ['residential', 'house', 'civic', 'school', 'hospital', 'industrial']) {
    assert.equal(shouldSkipGenericStreetscape({ family: fam }), true, `expected ${fam} to be skipped`);
  }

  const kit = createStreetscapeKit({
    surfaces: { texture: () => null },
    createMaterial: (color, opts = {}) => new THREE.MeshLambertMaterial({ color, ...opts }),
  });

  // Residential building skips generic signs/awnings, while commercial building keeps them
  const makeEntry = (buildings, osmSigns) => ({
    key: 'dedup',
    originX: 0,
    originZ: 0,
    terrain: { size: 200 },
    group: new THREE.Group(),
    roads: [],
    buildings,
    ...(osmSigns ? { osmSigns } : {}),
  });

  // Polygon walls have midpoints at (20,10), (30,18), (20,26), (10,18); choose coords so signs/awnings spawn reliably
  const commercialBuilding = {
    id: 'com1',
    family: 'commercial',
    minY: 10,
    maxY: 26,
    polygon: [[10, 10], [30, 10], [30, 26], [10, 26]],
  };
  const residentialBuilding = {
    id: 'res1',
    family: 'residential',
    minY: 10,
    maxY: 26,
    polygon: [[10, 10], [30, 10], [30, 26], [10, 26]],
  };

  const comResult = kit.buildChunkDetails(makeEntry([commercialBuilding]), { heightAt: () => 10, eyeLevelStreetscape: false });
  const resResult = kit.buildChunkDetails(makeEntry([residentialBuilding]), { heightAt: () => 10, eyeLevelStreetscape: false });
  assert.ok(comResult.counts.signs > 0 || comResult.counts.accents > 0, 'commercial building should have generic signs/awnings');
  assert.equal(resResult.counts.signs, 0, 'residential building must skip generic signs');
  assert.equal(resResult.counts.accents, 0, 'residential building must skip generic awnings');
  assert.ok(resResult.counts.roofs === comResult.counts.roofs, 'residential building must preserve rooftop details');
  assert.ok(comResult.counts.drawCalls <= 7);

  // Suppress all 4 walls of commercialBuilding via osmSigns anchors
  const wallAnchors = [
    { worldX: 20, worldZ: 10, radius: 6 },
    { worldX: 30, worldZ: 18, radius: 6 },
    { worldX: 20, worldZ: 26, radius: 6 },
    { worldX: 10, worldZ: 18, radius: 6 },
  ];
  const suppressedResult = kit.buildChunkDetails(makeEntry([commercialBuilding]), {
    heightAt: () => 10,
    eyeLevelStreetscape: false,
    osmSigns: wallAnchors,
  });
  assert.equal(suppressedResult.counts.signs, 0, 'osmSigns must suppress overlapping generic signs');
  assert.equal(suppressedResult.counts.accents, 0, 'osmSigns must suppress overlapping generic awnings');
  assert.ok(suppressedResult.counts.drawCalls <= 7);

  // Verify day/sunset/night emissive calibration on streetscape-sign via both setTime and setLightingSample
  const signMesh = comResult.group.getObjectByName('streetscape-sign');
  if (signMesh) {
    assert.equal(signMesh.material.emissiveIntensity, 0.0);
    kit.setTime('sunset');
    assert.ok(Math.abs(signMesh.material.emissiveIntensity - 0.28) < 1e-6);
    kit.setTime('night');
    assert.ok(Math.abs(signMesh.material.emissiveIntensity - 0.48) < 1e-6);
    kit.setTime('day');
    assert.equal(signMesh.material.emissiveIntensity, 0.0);

    kit.setLightingSample({ time: 'sunset', pmrem: { a: 'sunset', b: 'sunset', weight: 0 } });
    assert.ok(Math.abs(signMesh.material.emissiveIntensity - 0.28) < 1e-6);
    kit.setLightingSample({ time: 'night', pmrem: { a: 'night', b: 'night', weight: 0 } });
    assert.ok(Math.abs(signMesh.material.emissiveIntensity - 0.48) < 1e-6);
    kit.setLightingSample({ time: 'day', pmrem: { a: 'day', b: 'day', weight: 0 } });
    assert.equal(signMesh.material.emissiveIntensity, 0.0);
  }

  disposeTree(comResult.group);
  disposeTree(resResult.group);
  disposeTree(suppressedResult.group);
  kit.dispose();
});
