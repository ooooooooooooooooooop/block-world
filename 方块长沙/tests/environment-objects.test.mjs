import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {ENVIRONMENT_PROFILES,sourceBearing,resolveEnvironmentObject,environmentParts,environmentLabel,environmentColliders,createEnvironmentKit,validateEnvironmentCatalog} from '../src/environment-objects.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {voxelTreeLook,voxelTreeCrown} from '../src/environment-variants.mjs';
import {createAmbientLife} from '../src/ambient-life.mjs';
const data=resolve(process.env.ENVIRONMENT_DATA_DIR??'data');
const catalog=JSON.parse(readFileSync(resolve(data,'environment-objects.json'),'utf8'));
const manifest=JSON.parse(readFileSync(resolve(data,'world-manifest.json'),'utf8'));
const near=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`);
const record=(kind,tags={})=>({id:'node/1',kind,x:-7,z:3,y:20,tags,source:{url:'https://www.openstreetmap.org/node/1',state:'source-claim',observedAt:null}});
const entry=()=>({originX:-1024,originZ:0,group:new THREE.Group(),furniture:[]});

test('river birds use small gull body length and extended wingspan in the existing particle batch',()=>{
 const scene=new THREE.Scene(),life=createAmbientLife(scene,(_x,_z,sky)=>sky?{y:20,open:true}:{y:null});
 const mesh=scene.getObjectByName('ambient-life-particles');
 const matrix=new THREE.Matrix4(),inverse=new THREE.Matrix4(),point=new THREE.Vector3(),size=new THREE.Vector3(),rotation=new THREE.Quaternion();
 const cube=new THREE.Box3(new THREE.Vector3(-.5,-.5,-.5),new THREE.Vector3(.5,.5,.5));
 let widest=0,fullBirds=0;
 try{
  for(const seconds of [0,.25,.5,.75,1]){
   life.sync({x:0,z:0,quality:'low',seconds});
   assert.equal(mesh.count%5,0);
   for(let i=0;i<mesh.count;i+=5){
    mesh.getMatrixAt(i,matrix);
    matrix.decompose(point,rotation,size);
    if(size.z<.3199)continue; // Ignore distance-faded silhouettes.
    fullBirds++;
    inverse.compose(point,rotation,new THREE.Vector3(1,1,1)).invert();
    const body=new THREE.Box3(),wings=new THREE.Box3();
    for(let part=0;part<5;part++){
     mesh.getMatrixAt(i+part,matrix);
     const box=cube.clone().applyMatrix4(matrix.premultiply(inverse));
     (part<3?body:wings).union(box);
    }
    assert.ok(body.max.z-body.min.z>=.38&&body.max.z-body.min.z<=.43);
    widest=Math.max(widest,wings.max.x-wings.min.x);
   }
  }
  assert.ok(fullBirds>0);
  assert.ok(widest>=.95&&widest<=1.15);
  assert.equal(scene.children.length,1);
 }finally{life.dispose();}
});

test('OSM compass direction faces north/east correctly in a local -Z front model',()=>{
 for(const [tag,n]of [['N',0],['E',90],['SSW',202.5],['360',0],[' 22.5 ',22.5]]){assert.equal(sourceBearing(tag),n);const o=resolveEnvironmentObject(record('bench',{direction:tag})),f=new THREE.Vector3(0,0,-1).applyAxisAngle(new THREE.Vector3(0,1,0),o.yaw);near(f.x,Math.sin(n*Math.PI/180));near(f.z,-Math.cos(n*Math.PI/180));}
 for(const value of ['-10','361','forward','90;180','NEE',null])assert.equal(sourceBearing(value),null);
});
test('source dimensions keep DBH millimetres, circumference metres and source estimates distinct',()=>{
 const a=resolveEnvironmentObject(record('tree',{diameter:'350',est_height:'8.2',diameter_crown:'6 m'}));near(a.dimensions.trunkDiameter,.35);near(a.dimensions.height,8.2);near(a.dimensions.crownDiameter,6);assert.equal(a.dimensionClaims.height.state,'source-estimate');assert.equal(a.dimensionClaims.trunkDiameter.units,'millimetres DBH');assert.equal(a.source.observedAt,null);
 const b=resolveEnvironmentObject(record('tree',{circumference:'2 m',height:'9'}));near(b.dimensions.trunkDiameter,2/Math.PI);assert.equal(b.dimensionClaims.trunkDiameter.value,'2 m');assert.equal(b.dimensionClaims.height.state,'source-claim');assert.deepEqual(b.dimensionsEstimated,['crownDiameter']);
 const c=resolveEnvironmentObject(record('tree',{height:'unknown',circumference:'wide'}));assert.equal(c.warnings.length,2);assert.equal(c.dimensions.height,7.5);assert.equal(c.dimensionsEstimated.length,3);
 for(const dimensions of [{height:0},{crownDiameter:NaN},{trunkDiameter:-1},{height:'7.5 m'},{height:null}])assert.throws(()=>resolveEnvironmentObject({...record('tree'),dimensions}),RangeError);
 assert.throws(()=>resolveEnvironmentObject({...record('bench'),dimensions:{backrest:'yes'}}),RangeError);
 assert.throws(()=>resolveEnvironmentObject({...record('tree'),scale:0}),RangeError);
});
test('estimated cover trees keep their rendered crown within the clearance envelope and their DBH at player scale',()=>{
 const proxy={...record('canopy-proxy'),scale:1.2},resolved=resolveEnvironmentObject(proxy);
 assert.equal(resolved.estimated,true);
 const kit=createEnvironmentKit({materialFor:()=>new THREE.MeshLambertMaterial()});
 for(const habitat of ['street','park','riverbank','woodland']){
  const rows=Array.from({length:16},(_,i)=>({...proxy,id:'proxy:'+i,x:i*21,z:i*4,treeHabitat:habitat}));
  const {root}=kit.build(entry(),rows);
  const matrix=new THREE.Matrix4(),v=new THREE.Vector3();
  const counts=new Map();
  for(const mesh of root.children.filter(m=>m.name==='environment-leaf')){
   for(let i=0;i<mesh.count;i++){
    mesh.getMatrixAt(i,matrix);
    const row=rows[Number(mesh.userData.instanceOwners[i].slice(6))];
    const extrema=counts.get(row.id)??{min:Infinity,max:-Infinity};
    for(const x of [-.5,.5])for(const y of [-.5,.5])for(const z of [-.5,.5]){
     v.set(x,y,z).applyMatrix4(matrix);
     assert.ok(Math.hypot(v.x-row.x-1024,v.z-row.z)<=7.8*1.2/2+.0002);
     extrema.min=Math.min(extrema.min,v.y-row.y);extrema.max=Math.max(extrema.max,v.y-row.y);
    }
    counts.set(row.id,extrema);
   }
  }
  assert.equal(counts.size,rows.length);
  for(const {min,max} of counts.values()){near(min,4.2*1.2,1e-4);near(max,10.5*1.2,1e-4);}
 }
 near(environmentParts(resolved)[0].size[0],.32*1.2);
 kit.dispose();
 const t=resolveEnvironmentObject(record('tree',{height:'12',diameter_crown:'8'})),p=environmentParts(t);near(Math.max(...p.map(a=>a.position[1]+a.size[1]/2)),12);near(Math.max(...p.map(a=>a.position[0]+a.size[0]/2))-Math.min(...p.map(a=>a.position[0]-a.size[0]/2)),8);assert.equal(p.filter(a=>a.solid).length,1);
});
test('bench backrest, facing and colliders derive from the same component metres',()=>{
 const o=resolveEnvironmentObject(record('bench',{length:'2.4',backrest:'no',direction:'E'})),parts=environmentParts(o),c=environmentColliders(o,{baseElevation:20});assert.equal(parts.filter(p=>p.role==='wood').length,o.dimensions.slatCount);assert.equal(c.length,parts.filter(p=>p.solid).length);
 near(c[0].halfAlong,1.2);near(c[0].halfAcross,o.dimensions.depth/o.dimensions.slatCount*.4);near(c[0].maxY,20+o.dimensions.seatHeight);near(c[0].minY,20+o.dimensions.seatHeight-o.dimensions.seatThickness);near(c[0].alongZ,1);assert.equal(c[0].environmentId,o.id);near(c[0].physicalSize[0],2.4);
 const e={furniture:c};assert.ok(hitsFurniture(e,o.x,o.z,20,ACTOR_BODY));assert.equal(hitsFurniture(e,o.x+2,o.z,20,ACTOR_BODY),false);assert.equal(hitsFurniture(e,o.x,o.z,23,ACTOR_BODY),false);assert.ok(segmentHitsFurniture(e,{x:o.x-2,z:o.z,y:20},{x:o.x+2,z:o.z,y:20},null,ACTOR_BODY));
 const back=resolveEnvironmentObject(record('bench',{backrest:'yes'}));assert.ok(environmentParts(back).some(p=>p.role==='wood'&&p.position[1]>back.dimensions.seatHeight));assert.equal(environmentParts(back).filter(p=>p.grounded).length,4);
});

test('mapped crowns use the existing instanced draw with clean box faces and stable species tints',()=>{
 const palette=createPixelPalette(),kit=createEnvironmentKit({materialFor:role=>new THREE.MeshLambertMaterial({map:palette.texture(role)})});
 const signatures=[];
 try{
  for(const variant of ['mature-broadleaf','spreading-crown','ginkgo-upright','pruned-round']){
   const {root}=kit.build(entry(),[{...record('tree'),variant}]);
   try{
    const leaves=root.children.filter(mesh=>mesh.name==='environment-leaf');
    assert.equal(leaves.length,1);
    const [leaf]=leaves;
    assert.ok(leaf.isInstancedMesh&&leaf.count>=5&&leaf.count<=9);
    assert.equal(leaf.material.map,null);assert.equal(leaf.material.vertexColors,true);
    const {normal,color}=leaf.geometry.attributes;
    for(let i=0;i<color.count;i++)near(color.getX(i),normal.getY(i)===1?1.12:normal.getY(i)===-1?.75:1);
    const widths=new Set();
    for(let i=0;i<leaf.count;i++)widths.add(leaf.geometry.attributes.instancePartSize.getX(i));
    assert.ok(widths.size>=3);
    signatures.push(leaf.instanceMatrix.array.join(','));
   }finally{root.traverse(o=>o.geometry?.dispose());}
  }
  assert.equal(new Set(signatures).size,4);
 }finally{kit.dispose();palette.dispose();}
});
test('actual source catalog binds the urban scope and rejects count, source, duplicate and chunk corruption',()=>{
 const source=validateEnvironmentCatalog(catalog,manifest);assert.deepEqual(catalog.counts,{tree:193,bench:1,lamp:0,guidepost:8});assert.equal(catalog.objects.length,202);assert.equal(catalog.unresolved.length,4);assert.equal(Object.keys(catalog.byChunk).length,23);
 assert.equal(catalog.objects.filter(r=>r.kind==='tree').every(r=>resolveEnvironmentObject(r).dimensionClaims.height==null),true);assert.equal(catalog.unresolved.some(r=>r.tags.information==='office'),true);
 for(const row of catalog.objects){assert.ok(source.forChunk(row.chunkKey).some(r=>r.id===row.id));assert.equal(row.source.observedAt,row.tags.check_date??null);}
 const mutations=[c=>c.sourceSha256='bad',c=>c.boundarySha256='bad',c=>c.objects.push(c.objects[0]),c=>c.objects[0].chunkKey='0_0',c=>c.byChunk['999_999']=[],c=>c.counts.tree++,c=>c.objects[0].kind='office'];
 for(const mutate of mutations){const c=structuredClone(catalog);mutate(c);assert.throws(()=>validateEnvironmentCatalog(c,manifest),TypeError);}
 assert.equal(validateEnvironmentCatalog(null,{chunks:{}}),null);
});
test('the sign label is hit before the board and post from its actual front at different scales and bearings',()=>{
 for(const direction of ['N','E','S','W'])for(const scale of [.8,1,1.5]){
  const o=resolveEnvironmentObject({...record('guidepost',{name:'北门',direction}),scale}),parts=environmentParts(o),face=environmentLabel(o),group=new THREE.Group();group.position.set(o.x,o.y,o.z);group.rotation.y=o.yaw;
  for(const p of parts){const mesh=new THREE.Mesh(new THREE.BoxGeometry(...p.size),new THREE.MeshBasicMaterial());mesh.position.fromArray(p.position);group.add(mesh);}
  const label=new THREE.Mesh(new THREE.PlaneGeometry(face.width,face.height),new THREE.MeshBasicMaterial());label.position.fromArray(face.position);label.rotation.y=face.yaw;group.add(label);group.updateMatrixWorld(true);
  const local=new THREE.Vector3(0,face.position[1],-4*scale),origin=group.localToWorld(local),directionVector=new THREE.Vector3(0,0,1).applyAxisAngle(new THREE.Vector3(0,1,0),o.yaw),hits=new THREE.Raycaster(origin,directionVector).intersectObject(group,true);
  assert.equal(hits[0].object,label);assert.ok(hits.some(h=>h.object!==label));near(face.width,1.2*scale*.94);near(face.height,.34*scale*.88);
  for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
 }
});
test('mapped crowns suppress estimates across a negative chunk boundary without moving source points',()=>{
 const c=structuredClone(catalog),r=c.objects.find(r=>r.kind==='tree');r.x=-1024.1;r.z=12;r.chunkKey='-2_0';c.objects=[r];c.activeChunkKeys=['-2_0','-1_0'].sort();c.byChunk={'-2_0':[r.id]};c.counts={tree:1,bench:0,lamp:0,guidepost:0};const m={...manifest,chunks:{'-2_0':'a','-1_0':'b'}};const s=validateEnvironmentCatalog(c,m);assert.ok(s.suppressesProxy(-1023.9,12,.3));assert.equal(s.suppressesProxy(-1010,12,.3),false);near(s.forChunk('-2_0')[0].x,-1024.1);
});
test('one profile revision changes multiple actual source instances and their collisions, sharing materials and metre UV',()=>{
 const rows=['node/2740905633','node/5649110311'].map(id=>({...catalog.objects.find(r=>r.id===id),y:20}));assert.equal(new Set(rows.map(r=>r.chunkKey)).size,2);
 const surfaces=createPixelPalette(),materialFor=role=>new THREE.MeshLambertMaterial({map:surfaces.texture(role==='leaf'?'leaf':'bark')});
 const a=createEnvironmentKit({materialFor}),b=createEnvironmentKit({materialFor,profiles:{...ENVIRONMENT_PROFILES,tree:{height:9,crownDiameter:6,trunkDiameter:.5}}}),ae=entry(),be=entry();const aa=a.build(ae,rows),bb=b.build(be,rows);
 for(let i=0;i<2;i++){assert.equal(aa.objects[i].dimensions.height,7.5);assert.equal(bb.objects[i].dimensions.height,9);assert.equal(aa.objects[i].x,bb.objects[i].x);near(ae.furniture[i].halfAlong,.175);near(be.furniture[i].halfAlong,.25);}
 assert.equal(aa.root.children.length,2);
 const leafCount=rows.reduce((n,row)=>n+voxelTreeCrown(voxelTreeLook(row.x,row.z),5,0,1).length,0);
 assert.equal(aa.root.children[1].count,leafCount);
 assert.equal(aa.root.children[0].geometry.attributes.instancePartSize.count,rows.length*4);
 assert.ok(aa.root.children[0].material.userData.worldShared);
 const matrix=new THREE.Matrix4();aa.root.children[0].getMatrixAt(0,matrix);const p=new THREE.Vector3(),q=new THREE.Quaternion(),s=new THREE.Vector3();matrix.decompose(p,q,s);near(p.x,rows[0].x-ae.originX,1e-3);near(p.y-s.y/2,20);near(s.x,.35);
 aa.root.children[0].getMatrixAt(1,matrix);matrix.decompose(p,q,s);near(p.y+s.y/2,20+7.5*.64);near(s.x,.35*.72);
 const shader={vertexShader:'#include <uv_vertex>'};aa.root.children[0].material.onBeforeCompile(shader);assert.ok(shader.vertexShader.includes('instancePartSize'));assert.ok(shader.vertexShader.includes('facePosition*faceSize/'));
 const other=a.build(entry(),[rows[0]]);assert.equal(other.root.children[0].material,aa.root.children[0].material);assert.notEqual(other.root.children[0].geometry,aa.root.children[0].geometry);aa.root.children[0].geometry.dispose();assert.equal(a.evidence().disposed,false);
 a.dispose();b.dispose();surfaces.dispose();assert.equal(a.evidence().disposed,true);assert.throws(()=>a.build(entry(),rows),/disposed/);
});
test('spatial broad phase matches full point and segment predicates at negative coordinates, rotations and heights',()=>{
 const items=Array.from({length:340},(_,i)=>{const x=(i%20-10)*9.7,z=(Math.floor(i/20)-8)*10.1;return i%3===0?{x,z,radius:1.3,minY:1,maxY:2}:i%3===1?{x,z,halfX:2,halfZ:.1}:{x,z,alongX:Math.cos(i),alongZ:Math.sin(i),halfAlong:3,halfAcross:.3,minY:0,maxY:5};});const full={furniture:items},indexed={furniture:items,furnitureIndex:createPlanarIndex(items,furnitureBounds)};
 for(let i=0;i<800;i++){const x=Math.sin(i*13.7)*112,z=Math.cos(i*2.3)*96,y=i%5;assert.equal(hitsFurniture(indexed,x,z,y),hitsFurniture(full,x,z,y));const to={x:x+Math.sin(i)*13,z:z+Math.cos(i)*17,y:y+.4};assert.equal(segmentHitsFurniture(indexed,{x,z,y},to),segmentHitsFurniture(full,{x,z,y},to));assert.equal(segmentHitsFurniture(indexed,{x,z},to,()=>y),segmentHitsFurniture(full,{x,z},to,()=>y));}
 assert.ok(indexed.furnitureIndex.query(0,0).length<items.length/10);assert.equal(indexed.furnitureIndex.isCurrent([...items]),false);items.push({x:400,z:400,radius:1});assert.equal(indexed.furnitureIndex.isCurrent(items),false);assert.equal(hitsFurniture(indexed,400,400),true);
 assert.throws(()=>createPlanarIndex(items,furnitureBounds,{cellSize:0}),RangeError);assert.throws(()=>createPlanarIndex([{x:NaN,z:0,radius:1}],furnitureBounds),RangeError);
});

test('WP-B2 lamps use matte graphite part tints, disable light-diffuser shadows, and cap night emissive glare',()=>{
 const kit=createEnvironmentKit({
  materialFor:role=>new THREE.MeshStandardMaterial({
   color:role==='metal'?0x31464e:0xffffff,
   ...(role==='light'?{emissive:0xffffff,emissiveIntensity:0.15}:{}),
  }),
 });
 try{
  const {root,batches}=kit.build(entry(),[{...record('lamp'),profile:'path-light'}]);
  const metalMesh=root.children.find(m=>m.name==='environment-metal');
  const lightMesh=root.children.find(m=>m.name==='environment-light');
  assert.ok(metalMesh&&lightMesh);
  // Metal base material reset to white so part.tint graphite shades render without double-darkening
  assert.equal(metalMesh.material.color.getHex(),0xffffff);
  near(metalMesh.material.roughness,0.52);
  near(metalMesh.material.metalness,0.35);
  const metalColors=new Set();
  const c=new THREE.Color();
  for(let i=0;i<metalMesh.count;i++){metalMesh.getColorAt(i,c);metalColors.add(c.getHex());}
  assert.ok(metalColors.size>=2,'lamp pole/plinth/cap should preserve distinct graphite tints');
  assert.ok(!metalColors.has(0xffffff),'metal parts must apply graphite tint rather than raw white');
  // Light diffuser disables castShadow & receiveShadow to prevent daytime CSM shadow acne
  assert.equal(lightMesh.castShadow,false);
  assert.equal(lightMesh.receiveShadow,false);
  assert.equal(batches.find(b=>b.role==='light').castShadow,false);
  // Night lamp emissive intensity capped at 1.2 with warm amber tint
  kit.setTime('night');
  near(lightMesh.material.emissiveIntensity,1.2);
  assert.equal(lightMesh.material.emissive.getHex(),0xffd494);
  kit.setTime('day');
  near(lightMesh.material.emissiveIntensity,0.15);
 }finally{kit.dispose();}
});
