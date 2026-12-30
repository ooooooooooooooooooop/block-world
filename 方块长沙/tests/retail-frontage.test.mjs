import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {WUYI} from '../src/wuyi-data.mjs';
import {APPLE_RETAIL,HEIWADO_RETAIL} from '../src/wuyi-place.mjs';
import {heiwadoCurvedFootprint,heiwadoFascias,inPolygon} from '../src/wuyi-site.mjs';
import {retailEdgeAt,recessRetailFrontage,retailFrame,retailPoint,retailFloorAt,createRetailFrontage} from '../src/retail-frontage.mjs';
import {hitsBuilding,hitsFurniture,mergeStaticMeshes} from '../src/world.mjs';

const apple=ring=>{const edge=retailEdgeAt(ring,APPLE_RETAIL.anchor,APPLE_RETAIL.width,APPLE_RETAIL.outward);return recessRetailFrontage(ring,edge,{...APPLE_RETAIL,from:edge.from,to:edge.to});};
const uniqlo=()=>{const ring=heiwadoCurvedFootprint(WUYI.features['52072595'].polygon);return recessRetailFrontage(ring,heiwadoFascias(ring).north,HEIWADO_RETAIL);};
const area=ring=>Math.abs(ring.reduce((sum,a,i)=>{const b=ring[(i+1)%ring.length];return sum+a[0]*b[1]-a[1]*b[0];},0))/2;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);

test('official Apple anchor selects the same source west facade with either winding; the source is preserved',()=>{
  const ring=WUYI.features[APPLE_RETAIL.buildingId].polygon,original=structuredClone(ring),a=apple(ring),b=apple([...ring].reverse());
  const fa=retailFrame(a,63.7),fb=retailFrame(b,63.7);
  near(fa.x,fb.x);near(fa.z,fb.z);near(fa.nx,fb.nx);near(fa.nz,fb.nz);assert.ok(fa.nx<-.99);
  assert.ok(Math.hypot(fa.x-APPLE_RETAIL.anchor.x,fa.z-APPLE_RETAIL.anchor.z)<2);
  near(area(ring)-area(a.polygon),fa.width*fa.depth);assert.deepEqual(ring,original);
  assert.deepEqual(fa.sourceFloors,[1]);assert.equal(APPLE_RETAIL.positionAccuracyProven,false);
  assert.throws(()=>retailEdgeAt(ring,{x:0,z:0},24),/documented facade/);
});

test('both real tenants cut usable first-floor space without removing the solid upper building',()=>{
  for(const retail of[apple(WUYI.features[APPLE_RETAIL.buildingId].polygon),uniqlo()]){
    const f=retailFrame(retail,62.5),p=retailPoint(f,-2),lower={polygon:retail.polygon,minY:60,maxY:62.5+f.height},upper={polygon:WUYI.features[retail.record.buildingId].polygon,minY:62.5+f.height,maxY:150};
    assert.equal(inPolygon(p.x,p.z,retail.polygon),false);assert.equal(hitsBuilding(lower,p.x,p.z,f.walkingElevation),false);assert.equal(hitsBuilding(upper,p.x,p.z,f.walkingElevation),false);
    assert.equal(hitsBuilding(upper,p.x,p.z,upper.minY),true);
  }
  assert.deepEqual(uniqlo().record.floors,[1,2,3]);
});

test('shared floor query works on rotated frontages and respects other levels and the actual room boundary',()=>{
  for(const retail of[apple(WUYI.features[APPLE_RETAIL.buildingId].polygon),uniqlo()]){
    const f=retailFrame(retail,62.5),inside=retailPoint(f,-2,1),outside=retailPoint(f,2),side=retailPoint(f,-2,f.width/2+.1),back=retailPoint(f,-f.depth-.1);
    near(retailFloorAt([f],inside.x,inside.z,62.6),62.58);
    for(const p of[outside,side,back])assert.equal(retailFloorAt([f],p.x,p.z,62.6),null);
    for(const y of[56.2,67.25])assert.equal(retailFloorAt([f],inside.x,inside.z,y),null);
  }
});

test('one assembler gives different source tenants clear doors, solid glazing/displays and foyer paths from their frame',()=>{
  const material=new THREE.MeshLambertMaterial(),gradientGlass=new THREE.MeshLambertMaterial({vertexColors:true,transparent:true});
  const materials=Object.fromEntries(['pavement','glow','cream','clearGlass','dark','trim','orange','wood','aqua','red'].map(k=>[k,material]));materials.gradientGlass=gradientGlass;
  const box=(g,m,x,y,z,w,h,d)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);o.position.set(x,y+h/2,z);g.add(o);return o;};
  for(const retail of[apple(WUYI.features[APPLE_RETAIL.buildingId].polygon),uniqlo()]){
    const entry={originX:-3072,originZ:0},result=createRetailFrontage({retail,entry,baseElevation:62.5,materials,box,beam:()=>{},sign:()=>{}}),f=result.frame;
    for(let along=2;along>=-retail.record.depth+.4;along-=.2){const p=retailPoint(f,along);assert.equal(hitsFurniture(entry,p.x,p.z,f.walkingElevation),false,`${f.id} blocks its centre aisle`);}
    const glass=retailPoint(f,.065,f.width*.35);assert.equal(hitsFurniture(entry,glass.x,glass.z,f.walkingElevation),true);
    for(const obstacle of entry.furniture.filter(o=>o.kind!=='retail-glazing')){
      assert.equal(hitsFurniture(entry,obstacle.x,obstacle.z,Math.max(f.walkingElevation,obstacle.minY+.01)),true,'Solid is occupied at its actual vertical band');
      if(obstacle.kind==='retail-transom')assert.equal(hitsFurniture(entry,obstacle.x,obstacle.z,f.walkingElevation),false,'A door header preserves the grounded doorway below');
    }
    assert.equal(entry.retailFrontages[0],f);assert.equal(entry.pedestrianPaths[0].id,retail.record.id+'-foyer');
    if(retail.record.glazing==='gradient-double'){
      mergeStaticMeshes(result.group,gradientGlass);const mesh=result.group.children.find(o=>o.material===gradientGlass),color=mesh.geometry.attributes.color;
      assert.equal(color.itemSize,4);assert.equal(color.count,mesh.geometry.attributes.position.count);
      const alpha=Array.from({length:color.count},(_,i)=>color.getW(i));assert.ok(Math.min(...alpha)<.1);assert.ok(Math.max(...alpha)>.9);
    }
    result.group.traverse(o=>{o.geometry?.dispose();});
  }
  material.dispose();gradientGlass.dispose();
});

test('invalid dimensions and impossible doorway fail explicitly',()=>{
  const ring=WUYI.features[APPLE_RETAIL.buildingId].polygon,edge=retailEdgeAt(ring,APPLE_RETAIL.anchor,24);
  for(const patch of[{depth:Infinity},{storeyHeight:0},{from:.9,to:.8},{floors:[]}])assert.throws(()=>recessRetailFrontage(ring,edge,{...APPLE_RETAIL,from:edge.from,to:edge.to,...patch}),/dimensions/);
  const retail=apple(ring);assert.throws(()=>retailFrame({...retail,record:{...retail.record,doorWidth:30}},62.5),/doorway/);
});

test('static batching preserves RGBA alpha and normalized RGB, and gives uncoloured geometry opaque white',()=>{
  const group=new THREE.Group(),m=new THREE.MeshLambertMaterial({vertexColors:true,transparent:true});
  for(let kind=0;kind<3;kind++){
    const g=new THREE.PlaneGeometry(2,2).toNonIndexed(),n=g.attributes.position.count;
    if(kind===0)g.setAttribute('color',new THREE.Float32BufferAttribute(Array.from({length:n},()=>[.2,.4,.6,.25]).flat(),4));
    if(kind===1)g.setAttribute('color',new THREE.Uint8BufferAttribute(Array.from({length:n},()=>[255,0,0]).flat(),3,true));
    const o=new THREE.Mesh(g,m);o.position.x=kind*3;group.add(o);
  }
  mergeStaticMeshes(group,m);assert.equal(group.children.length,1);const raw=group.children[0].geometry,g=raw.index?raw.toNonIndexed():raw,c=g.attributes.color;
  assert.equal(c.itemSize,4);assert.equal(c.count,g.attributes.position.count);assert.equal(c.count,18);
  for(let i=0;i<6;i++){near(c.getX(i),.2);near(c.getY(i),.4);near(c.getZ(i),.6);near(c.getW(i),.25);}
  for(let i=6;i<12;i++)assert.deepEqual([c.getX(i),c.getY(i),c.getZ(i),c.getW(i)],[1,0,0,1]);
  for(let i=12;i<18;i++)assert.deepEqual([c.getX(i),c.getY(i),c.getZ(i),c.getW(i)],[1,1,1,1]);
  g.computeBoundingBox();assert.equal(g.boundingBox.min.x,-1);assert.equal(g.boundingBox.max.x,7);if(g!==raw)g.dispose();raw.dispose();m.dispose();
});
