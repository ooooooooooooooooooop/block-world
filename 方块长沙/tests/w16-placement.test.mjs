import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import {createPlacementIndex} from '../src/placement-index.mjs';
import {prepareRoadSection} from '../src/road-sections.mjs';
import {streetLifePlacement} from '../src/street-life.mjs';
import {ownVisibleSurface,resolveVisibleSurfaces} from '../src/surface-ownership.mjs';
import {sampleBaseTerrain} from '../src/world.mjs';
import {regionShape} from '../src/surface-openings.mjs';

const read=path=>JSON.parse(readFileSync(new URL('../data/'+path,import.meta.url),'utf8'));
const catalog=read('street-life.json');
const manifest=read('world-manifest.json');
const publicAreas=read('public-areas.json');
const spotKey=({x,z})=>Math.floor(x/manifest.chunkSize)+'_'+Math.floor(z/manifest.chunkSize);
const chunks=Object.fromEntries([...new Set(catalog.spots.map(spotKey))].map(key=>[key,read(manifest.chunks[key].slice(5))]));

function loadedSurface(key){
  const data=chunks[key],areas=publicAreas.chunks[key]??[];
  const entry={originX:data.ix*manifest.chunkSize,originZ:data.iz*manifest.chunkSize,terrain:data.terrain};
  const roads=data.roads.filter(r=>!areas.some(a=>a.id===r.id)).map(r=>prepareRoadSection({
    ...r,points:r.points.map(([x,y,z])=>({x,y,z})),groundConforming:r.elevationMode==='ground',
  },entry));
  return {roads,areas,water:data.water,paths:[],heightAt:(x,z)=>sampleBaseTerrain(entry,x,z)};
}

test('placementIndex matches unindexed streetLifePlacement on all real spots and stool offsets',()=>{
  for(const key of Object.keys(chunks)){
    const surface=loadedSurface(key);
    const placementIndex=createPlacementIndex(surface);
    const spots=catalog.spots.filter(s=>spotKey(s)===key);
    for(const spot of spots){
      const expected=streetLifePlacement(spot,surface);
      const actual=streetLifePlacement(spot,{...surface,placementIndex});
      assert.equal(actual,expected,`${spot.id} mismatch`);
      for(const dx of [-1.2,0,1.2])for(const dz of [-1.2,0,1.2]){
        const probe={...spot,x:spot.x+dx,z:spot.z+dz,width:.38,depth:.38};
        assert.equal(
          streetLifePlacement(probe,{...surface,placementIndex}),
          streetLifePlacement(probe,surface),
          `${spot.id} probe (${dx},${dz})`,
        );
      }
    }
  }
});

test('placementIndex handles duplicate sourceKey, negative coords, and extreme-length road bypass',()=>{
  const firstRoad=prepareRoadSection({
    id:'dup',kind:'footway',width:4,
    points:[{x:-40,y:10,z:-40},{x:-20,y:10,z:-40}],
  });
  const secondRoad=prepareRoadSection({
    id:'dup',kind:'secondary',width:10,
    points:[{x:-40,y:10,z:-40},{x:-20,y:10,z:-40}],
  });
  const longRoad=prepareRoadSection({
    id:'long',kind:'primary',width:8,
    points:[{x:-1000,y:10,z:-40},{x:1000,y:10,z:-40}],
  });
  const surface={roads:[firstRoad,secondRoad,longRoad],areas:[],water:[],paths:[],heightAt:()=>10};
  const placementIndex=createPlacementIndex(surface);
  assert.equal(placementIndex.findRoad('way/dup'),firstRoad);

  const spot={
    id:'neg-spot',kind:'tea',district:'test',label:'t',surface:'way/dup',
    x:-30,z:-40,yaw:0,width:1,depth:1,estimated:true,
    source:'curated-street-life-estimate',evidenceNote:'synthetic negative coord test',
  };
  assert.equal(
    streetLifePlacement(spot,{...surface,placementIndex}),
    streetLifePlacement(spot,surface),
  );
  // Without placementIndex fallback still works
  assert.equal(streetLifePlacement(spot,surface),null);
});

test('placementIndex matches unindexed streetLifePlacement on 45-degree diagonal cross-cell paths and roads',()=>{
  const baseRoad=prepareRoadSection({
    id:'diag-road',kind:'primary',width:10,
    points:[{x:0,y:0,z:0},{x:32,y:0,z:32}],
  });
  const diagPath={
    id:'diag-path',width:4,
    points:[{x:10,y:0,z:10},{x:22,y:0,z:22}],
  };
  const area={
    sourceKey:'area/plaza',kind:'plaza',
    polygon:[[-5,-5],[40,-5],[40,40],[-5,40]],
    elevation:0,
  };
  const surface={roads:[baseRoad],areas:[area],water:[],paths:[diagPath],heightAt:()=>0};
  const placementIndex=createPlacementIndex(surface);

  // Sweep probes across cell boundaries (16) and around 45-degree diagonal corners
  const probes=[];
  for(const [x,z] of [
    [16,16],[15.5,16.5],[16.5,15.5],[12,12],[10,14],[14,10],
    [22,22],[21.5,22.5],[22.5,21.5],[18,14],[14,18],[8,8],
  ]){
    for(const yaw of [0,Math.PI/4,Math.PI/2]){
      probes.push({
        id:`diag-${x}-${z}-${yaw.toFixed(2)}`,kind:'tea',district:'test',label:'d',
        surface:'area/plaza',x,z,yaw,width:2,depth:2,estimated:true,
        source:'curated-street-life-estimate',evidenceNote:'45-degree cross-cell regression',
      });
    }
  }
  for(const probe of probes){
    const expected=streetLifePlacement(probe,surface);
    const actual=streetLifePlacement(probe,{...surface,placementIndex});
    assert.equal(actual,expected,`${probe.id} mismatch (expected ${expected}, got ${actual})`);
  }
});

test('crowded height bucket in resolveVisibleSurfaces produces deterministic exact geometry',()=>{
  const material=new THREE.MeshBasicMaterial();
  const makeSquare=(x,z,r,y,id,priority)=>{
    const polygon=[[x-r,z-r],[x+r,z-r],[x+r,z+r],[x-r,z+r]];
    const mesh=new THREE.Mesh(
      new THREE.ShapeGeometry(regionShape({polygon})).rotateX(-Math.PI/2),
      material,
    );
    mesh.position.y=y;
    mesh.name=id;
    return ownVisibleSurface(mesh,{id,priority});
  };
  const snapshotMeshes=root=>{
    const byId=new Map();
    root.traverse(o=>{
      if(!o.isMesh)return;
      const id=o.name;
      const g=o.geometry;
      const pos=g.getAttribute('position');
      const idx=g.getIndex();
      const count=idx?idx.count:pos.count;
      const tris=[];
      for(let i=0;i<count;i+=3){
        const tri=[];
        for(let k=0;k<3;k++){
          const vi=idx?idx.getX(i+k):i+k;
          tri.push([
            +pos.getX(vi).toFixed(6),
            +pos.getY(vi).toFixed(6),
            +pos.getZ(vi).toFixed(6),
          ]);
        }
        // Canonicalize vertex rotation within triangle
        tri.sort((a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2]);
        tris.push(tri);
      }
      tris.sort((a,b)=>
        a[0][0]-b[0][0]||a[0][1]-b[0][1]||a[0][2]-b[0][2]||
        a[1][0]-b[1][0]||a[1][1]-b[1][1]||a[1][2]-b[1][2]||
        a[2][0]-b[2][0]||a[2][1]-b[2][1]||a[2][2]-b[2][2],
      );
      byId.set(id,tris);
    });
    return byId;
  };
  const build=(reverse)=>{
    const root=new THREE.Group();
    const list=[];
    // >64 triangles at the same height triggers buildLevelGrid
    for(let i=0;i<40;i++){
      const x=(i%8)*2,z=Math.floor(i/8)*2;
      list.push(makeSquare(x,z,1.1,0,`tile-${i}`,i%2));
    }
    if(reverse)list.reverse();
    for(const m of list)root.add(m);
    const report=resolveVisibleSurfaces(root);
    const meshes=snapshotMeshes(root);
    root.traverse(o=>o.geometry?.dispose());
    return {changedMeshes:report.changedMeshes,removedSquareMetres:report.removedSquareMetres,meshes};
  };
  const fwd=build(false);
  const rev=build(true);
  assert.equal(fwd.changedMeshes,rev.changedMeshes);
  assert.ok(Math.abs(fwd.removedSquareMetres-rev.removedSquareMetres)<1e-6);
  assert.equal(fwd.meshes.size,rev.meshes.size);
  for(const [id,fwdTris] of fwd.meshes){
    const revTris=rev.meshes.get(id);
    assert.ok(revTris,`missing mesh ${id}`);
    assert.deepEqual(revTris,fwdTris,`triangle vertex mismatch on ${id}`);
  }
});
