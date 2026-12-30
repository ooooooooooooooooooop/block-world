import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {partitionRenderGeometry,renderCellKey,RENDER_CELL_METRES} from '../src/render-batches.mjs';
import {mergeStaticMeshes} from '../src/world.mjs';
import {createEnvironmentKit} from '../src/environment-objects.mjs';
import {createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {createDistrictFacadeContext,encodeOfficeSeed} from '../src/building-facade-look.mjs';
import {walkSurface,createWalkSurfaceIndex,walkSurfaceAt} from '../src/walk-spaces.mjs';

function triangles(geometries){
 const out=[];
 for(const raw of geometries){
  const g=raw.index?raw.toNonIndexed():raw;
  const names=Object.keys(g.attributes).sort();
  for(let i=0;i<g.attributes.position.count;i+=3)out.push(JSON.stringify(names.map(name=>[name,g.attributes[name].itemSize,g.attributes[name].normalized,Array.from(g.attributes[name].array.subarray(i*g.attributes[name].itemSize,(i+3)*g.attributes[name].itemSize))])));
  if(g!==raw)g.dispose();
 }
 return out.sort();
}

test('render partition keeps every typed vertex channel and whole triangle, including long cell-crossing faces',()=>{
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([-400,0,-10,-100,0,-10,-100,40,10, 4,130,0,6,130,0,5,132,0, 500,0,0,501,0,0,501,1,0],3));
 g.setAttribute('color',new THREE.Uint8BufferAttribute(Array.from({length:36},(_,i)=>i*7),4,true));g.setAttribute('facadePalette',new THREE.Uint16BufferAttribute([65530,65530,65530,2,2,2,300,300,300],1));
 const expected=triangles([g]);let disposed=0;g.addEventListener('dispose',()=>disposed++);
 const parts=partitionRenderGeometry(g,{maxTriangles:1});assert.equal(parts.length,3);assert.equal(disposed,1);assert.deepEqual(triangles(parts),expected);
 for(const p of parts){assert.ok(p.attributes.facadePalette.array instanceof Uint16Array);assert.ok(p.attributes.color.array instanceof Uint8Array);for(let i=0;i<p.attributes.position.count;i++){const v=new THREE.Vector3().fromBufferAttribute(p.attributes.position,i);assert.ok(p.boundingBox.containsPoint(v));assert.ok(p.boundingSphere.distanceToPoint(v)<1e-6);}}
 assert.ok(parts.some(p=>p.boundingBox.max.x-p.boundingBox.min.x>RENDER_CELL_METRES),'actual bounds keep a long source triangle visible');
});

test('small batches reuse geometry while negative and vertical cells remain distinct',()=>{
 const g=new THREE.BoxGeometry(1,1,1).toNonIndexed().translate(8,8,8);g.clearGroups();assert.equal(partitionRenderGeometry(g)[0],g);
 assert.notEqual(renderCellKey(-.01,0,0),renderCellKey(.01,0,0));assert.notEqual(renderCellKey(0,0,0),renderCellKey(0,128,0));
});

test('district slots preserve static draw batches, vertices and vertex-attribute bytes',()=>{
 const surfaces=createPixelPalette();
 const baseline=createBuildingKit({surfaces,enhancedFacades:true});
 const districtContext=createDistrictFacadeContext({districts:[{id:'1',name:'开福区',
  polygons:[{polygon:[[-5,-5],[1000,-5],[1000,100],[-5,100]],holes:[]}]}]});
 const enhanced=createBuildingKit({surfaces,enhancedFacades:true,facadeLookOptions:{districtContext}});
 const entry={originX:0,originZ:0};
 const build=kit=>{
  const group=new THREE.Group();
  for(const [i,type] of ['school','apartments','industrial'].entries()){
   const x=i*300,polygon=[[x,0],[x+20,0],[x+20,12],[x,12],[x,0]];
   const building={id:`building-${i}`,height:18,polygon,tags:{building:type}};
   group.add(kit.create(building,createBuildingGeometry(building,entry).geometry,0,entry));
  }
  assert.deepEqual(group.children.map(mesh=>mesh.userData.building.facadeLook.swatch>=10),Array(3).fill(kit===enhanced));
  mergeStaticMeshes(group,group.children[0].material);
  const camera=new THREE.PerspectiveCamera(60,1,1,2000);
  camera.position.set(300,400,900);camera.lookAt(300,0,0);camera.updateMatrixWorld();
  const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4()
   .multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  group.updateMatrixWorld();
  let draws=0,vertices=0,bytes=0;
  for(const mesh of group.children){
   if(frustum.intersectsObject(mesh))draws++;
   vertices+=mesh.geometry.attributes.position.count;
   bytes+=Object.values(mesh.geometry.attributes).reduce((sum,attr)=>sum+attr.array.byteLength,0);
   mesh.geometry.dispose();
  }
  assert.ok(draws>0&&vertices>0&&bytes>0);
  return {draws,vertices,bytes};
 };
 assert.deepEqual(build(enhanced),build(baseline));
 baseline.dispose();enhanced.dispose();surfaces.dispose();
});

test('static facade merging and cell partition retain exact office R and roof G bytes with no extra draws',()=>{
 const surfaces=createPixelPalette(),legacy=createBuildingKit({surfaces}),enhanced=createBuildingKit({surfaces,enhancedFacades:true});
 const origin={originX:0,originZ:0},polygon=[[0,0],[8,0],[8,8],[0,8],[0,0]];
 const office={id:'office-batch',height:40,polygon,assetSource:{key:'way/office-batch',tags:{building:'office'}}};
 const unsplit={id:'unsplit-batch',height:12,polygon};
 const bytesByTriangle=geometries=>geometries.flatMap(raw=>{
  const g=raw.index?raw.toNonIndexed():raw;
  const {position,color,uv}=g.attributes;
  const rows=Array.from({length:position.count/3},(_,i)=>[color,uv].map(attr=>{
   const span=3*attr.itemSize*attr.array.BYTES_PER_ELEMENT;
   return Buffer.from(attr.array.buffer,attr.array.byteOffset+i*span,span).toString('hex');
  }).join('/'));
  if(g!==raw)g.dispose();
  return rows;
 }).sort();
 const build=kit=>{
  const group=new THREE.Group();
  for(const [i,b] of [office,unsplit,office,unsplit].entries()){
   const m=kit.create(b,createBuildingGeometry(b,origin).geometry,0,origin);
   m.position.x=i<2?-300:300;
   if(kit===enhanced){
    const {color,surfaceRole}=m.geometry.attributes;
    const marker=b===office?-1:-2;
    assert.ok(color.array.some((value,j)=>j%3===1&&value===marker&&surfaceRole.getX((j-1)/3)===1));
    if(b===office)assert.ok(color.array.some((value,j)=>j%3===0&&value===encodeOfficeSeed(m.userData.building.facadeLook.seed,true)));
   }
   group.add(m);
  }
  return group;
 };
 const legacyGroup=build(legacy),enhancedGroup=build(enhanced);
 const geometries=group=>group.children.map(m=>m.geometry);
 const size=group=>geometries(group).reduce((sum,g)=>sum+Object.values(g.attributes).reduce((bytes,a)=>bytes+a.array.byteLength,0),0);
 const expected=bytesByTriangle(geometries(enhancedGroup)),originalSize=size(legacyGroup);
 assert.equal(size(enhancedGroup),originalSize);
 for(const group of [legacyGroup,enhancedGroup])mergeStaticMeshes(group,group.children[0].material);
 assert.equal(enhancedGroup.children.length,legacyGroup.children.length);
 assert.equal(size(enhancedGroup),size(legacyGroup));
 assert.ok(size(enhancedGroup)<=originalSize);
 assert.deepEqual(bytesByTriangle(geometries(enhancedGroup)),expected);
 const parts=geometries(enhancedGroup).flatMap(g=>partitionRenderGeometry(g.index?g.toNonIndexed():g,{maxTriangles:1}));
 assert.ok(parts.length>enhancedGroup.children.length);
 assert.deepEqual(bytesByTriangle(parts),expected);
 for(const g of [...parts,...geometries(legacyGroup)])g.dispose();
 legacy.dispose();enhanced.dispose();surfaces.dispose();
});

test('shared static merge retains transformed geometry and tight independently culled cell bounds',()=>{
 const root=new THREE.Group(),material=new THREE.MeshLambertMaterial(),expected=[];
 for(const[x,y,z]of[[-300,10,20],[-290,10,20],[300,140,20],[310,140,20]])for(let i=0;i<128;i++){
  const geometry=new THREE.BoxGeometry(3,4,5).toNonIndexed();geometry.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count*3).fill(1),3));
  const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);m.rotation.y=.4;m.castShadow=m.receiveShadow=true;m.updateMatrix();expected.push(geometry.clone().applyMatrix4(m.matrix));root.add(m);
 }
 mergeStaticMeshes(root,material);assert.ok(root.children.length>=1&&root.children.length<=2);assert.deepEqual(triangles(root.children.map(m=>m.geometry)),triangles(expected));
 assert.ok(root.children.every(m=>m.material===material&&m.castShadow&&m.receiveShadow));
 const camera=new THREE.OrthographicCamera(-20,20,20,-20,.1,100);camera.position.set(-300,10,60);camera.lookAt(-300,10,20);camera.updateMatrixWorld();root.updateMatrixWorld();
 const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));assert.equal(root.children.filter(m=>frustum.intersectsObject(m)).length,1);
});

test('environment cells retain source objects, physical solids, metres, owners and instance bounds after rebasing',()=>{
 const kit=createEnvironmentKit({materialFor:()=>new THREE.MeshLambertMaterial()}),entry={originX:-3072,originZ:0,group:new THREE.Group(),furniture:[]};
 // Three leaf boxes per tree keep this fixture above the vegetation budget.
 const treeCount=384;
 const rows=Array.from({length:treeCount},(_,i)=>({id:String(i),kind:'tree',x:i%2?-3050:-2200,z:i%2?20:800,y:i%2?10:150,yaw:i/10,scale:1}));
 const result=kit.build(entry,rows),owners=[];assert.equal(result.objects.length,treeCount);
 for(const m of result.root.children.filter(m=>m.isInstancedMesh)){
  assert.ok(m.userData.renderCell);assert.equal(m.geometry.attributes.instancePartSize.count,m.count);assert.ok(m.castShadow&&m.receiveShadow);assert.equal(m.frustumCulled,true);
  for(let i=0;i<m.count;i++){owners.push(m.userData.instanceOwners[i]);const matrix=new THREE.Matrix4();m.getMatrixAt(i,matrix);const p=new THREE.Vector3().setFromMatrixPosition(matrix);assert.ok(m.boundingBox.containsPoint(p));assert.ok(m.boundingSphere.distanceToPoint(p)<1e-5);}
 }
 assert.deepEqual(new Set(owners),new Set(rows.map(r=>r.id)));assert.ok(result.batches.length>2);assert.ok(entry.furniture.length>=2);
 const before=result.root.children.filter(m=>m.isInstancedMesh).map(m=>Array.from(m.instanceMatrix.array));entry.group.position.set(3072,0,-2048);entry.group.updateMatrixWorld(true);assert.deepEqual(result.root.children.filter(m=>m.isInstancedMesh).map(m=>Array.from(m.instanceMatrix.array)),before);
 kit.dispose();
});

test('static baking preserves front faces and physical support under local and inherited reflection, rotation and metric scale',()=>{
 let variants=0;
 for(const inherited of[1,-1])for(const mirror of[[1,1],[-1,1],[1,-1],[-1,-1]])for(const scale of[.6,1,1.7])for(const yaw of[0,.61]){
  const group=new THREE.Group(),material=new THREE.MeshBasicMaterial();group.position.set(1023,12,-1025);group.rotation.y=.37;group.scale.x=inherited;
  const points=[];
  for(let i=0;i<2;i++){const mesh=walkSurface(new THREE.Mesh(new THREE.BoxGeometry(4,1,4),material),{id:'variant-'+i,solid:true});mesh.position.set(i*8,2.5,0);mesh.rotation.y=yaw;mesh.scale.set(mirror[0]*scale,scale,mirror[1]*scale);group.add(mesh);}
  group.updateMatrixWorld(true);const index=createWalkSurfaceIndex(group);
  for(const mesh of group.children){const p=mesh.getWorldPosition(new THREE.Vector3()),hits=new THREE.Raycaster(new THREE.Vector3(p.x,p.y+5,p.z),new THREE.Vector3(0,-1,0)).intersectObject(group,true);assert.ok(hits.length);points.push({x:p.x,z:p.z,y:hits[0].point.y});assert.ok(Math.abs(walkSurfaceAt([{walkSurfaceIndex:index}],p.x,p.z,hits[0].point.y).y-hits[0].point.y)<1e-6);}
  mergeStaticMeshes(group,material);group.updateMatrixWorld(true);
  for(const p of points){const hits=new THREE.Raycaster(new THREE.Vector3(p.x,p.y+5,p.z),new THREE.Vector3(0,-1,0)).intersectObject(group,true);assert.ok(hits.length);assert.ok(Math.abs(hits[0].point.y-p.y)<2e-5);}
  for(const mesh of group.children){const raw=mesh.geometry,g=raw.index?raw.toNonIndexed():raw,p=g.attributes.position,n=g.attributes.normal,a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();for(let i=0;i<p.count;i+=3){a.fromBufferAttribute(p,i);b.fromBufferAttribute(p,i+1).sub(a);c.fromBufferAttribute(p,i+2).sub(a);const cross=b.cross(c).normalize(),normal=new THREE.Vector3().fromBufferAttribute(n,i);assert.ok(cross.dot(normal)>.999);}if(g!==raw)g.dispose();}
  index.dispose();group.traverse(o=>o.geometry?.dispose());material.dispose();variants++;
 }
 assert.equal(variants,48);
});

test('active indexed and non-indexed triangles carry matching normalized UV, RGBA and facade channels through reflection',()=>{
 for(const indexed of[false,true]){
  const root=new THREE.Group(),material=new THREE.MeshBasicMaterial();material.userData.cityFacadeAtlas=true;const expected=[];
  for(let k=0;k<2;k++){
   const g=indexed?new THREE.BoxGeometry(2,2,2):new THREE.BoxGeometry(2,2,2).toNonIndexed(),count=g.attributes.position.count;
   g.setAttribute('color',new THREE.Uint8BufferAttribute(Array.from({length:count*4},(_,i)=>(i*11)%255),4,true));g.setAttribute('uv',new THREE.Uint8BufferAttribute(Array.from({length:count*2},(_,i)=>(i*7)%255),2,true));
   for(const name of['facadeTile','surfaceRole','facadeBays','facadePalette'])g.setAttribute(name,new THREE.Uint16BufferAttribute(Array.from({length:count},(_,i)=>500+i),1));g.setDrawRange(6,6);
   const mesh=new THREE.Mesh(g,material);mesh.scale.x=-1;mesh.position.x=k*5;mesh.updateMatrix();root.add(mesh);const baked=(indexed?g.toNonIndexed():g.clone()).applyMatrix4(mesh.matrix);
   for(const triangle of[6,9])for(const v of[0,2,1]){const i=triangle+v;expected.push(Object.fromEntries(Object.entries(baked.attributes).map(([n,a])=>[n,Array.from({length:a.itemSize},(_,c)=>a[['getX','getY','getZ','getW'][c]](i))])));}baked.dispose();
  }
  mergeStaticMeshes(root,material);assert.equal(root.children.length,1);const raw=root.children[0].geometry,g=raw.index?raw.toNonIndexed():raw;assert.equal(g.attributes.position.count,12);assert.ok(g.attributes.facadePalette.array instanceof Uint16Array);
  for(let i=0;i<12;i++)for(const[name,values]of Object.entries(expected[i]))for(let c=0;c<values.length;c++)assert.ok(Math.abs(g.attributes[name][['getX','getY','getZ','getW'][c]](i)-values[c])<1e-6,`${indexed} ${name} ${i}`);
  if(g!==raw)g.dispose();
  root.traverse(o=>o.geometry?.dispose());material.dispose();
 }
});

test('zero and incomplete draw ranges never resurrect inactive triangles during batching',()=>{
 for(const count of[0,2,3,5]){
  const root=new THREE.Group(),material=new THREE.MeshBasicMaterial();for(let i=0;i<2;i++){const g=new THREE.BoxGeometry().toNonIndexed();g.setDrawRange(3,count);const m=new THREE.Mesh(g,material);m.position.x=i*3;root.add(m);}
  mergeStaticMeshes(root,material);assert.equal(root.children.reduce((s,m)=>s+m.geometry.attributes.position.count,0),Math.floor(count/3)*6);root.traverse(o=>o.geometry?.dispose());material.dispose();
 }
});

test('manually owned child matrices and rebased parent transforms survive static baking',()=>{
 const root=new THREE.Group(),material=new THREE.MeshBasicMaterial();root.position.set(-3072,0,2048);root.rotation.y=.31;
 for(let i=0;i<2;i++){const m=new THREE.Mesh(new THREE.BoxGeometry(3,2,4),material);m.matrixAutoUpdate=false;m.matrix.compose(new THREE.Vector3(i*10,8,0),new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),.6),new THREE.Vector3(-1.2,.7,1.5));root.add(m);}
 root.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(root,true);mergeStaticMeshes(root,material);root.updateMatrixWorld(true);const actual=new THREE.Box3().setFromObject(root,true);assert.ok(bounds.min.distanceTo(actual.min)<1e-5&&bounds.max.distanceTo(actual.max)<1e-5);root.traverse(o=>o.geometry?.dispose());material.dispose();
});

test('material sharing does not merge distinct layer, shadow, render-order or custom-depth ownership',()=>{
 const root=new THREE.Group(),material=new THREE.MeshBasicMaterial(),depth=new THREE.MeshDepthMaterial();
 for(let family=0;family<2;family++)for(let i=0;i<2;i++){const m=new THREE.Mesh(new THREE.BoxGeometry(),material);m.position.x=family*10+i*2;m.castShadow=!!family;m.receiveShadow=!family;m.renderOrder=family+2;m.layers.set(family);m.frustumCulled=!family;if(family)m.customDepthMaterial=depth;root.add(m);}
 mergeStaticMeshes(root,material);assert.equal(root.children.length,2);for(const m of root.children){const family=Number(m.castShadow);assert.equal(m.receiveShadow,!family);assert.equal(m.layers.mask,1<<family);assert.equal(m.renderOrder,family+2);assert.equal(m.frustumCulled,!family);assert.equal(m.customDepthMaterial,family?depth:undefined);}
 root.traverse(o=>o.geometry?.dispose());material.dispose();depth.dispose();
});

test('hidden, shared, custom-channel, callback, morph and multi-material consumers keep their original draw owners',()=>{
 const root=new THREE.Group(),material=new THREE.MeshBasicMaterial(),protectedMeshes=[];
 for(const kind of['hidden','shared','channel','callback','morph','normal'])for(let i=0;i<2;i++){const g=new THREE.BoxGeometry(),m=new THREE.Mesh(g,material);if(kind==='hidden')m.visible=false;if(kind==='shared')m.userData.sharedGeometry=true;if(kind==='channel')g.setAttribute('customSignal',new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count),1));if(kind==='callback')m.onBeforeRender=()=>{};if(kind==='morph')g.morphAttributes.position=[g.attributes.position.clone()];if(kind==='normal')g.deleteAttribute('normal');root.add(m);protectedMeshes.push(m);}
 for(let i=0;i<2;i++)root.add(new THREE.Mesh(new THREE.BoxGeometry(),material));mergeStaticMeshes(root,material);assert.ok(protectedMeshes.every(m=>m.parent===root));assert.equal(root.children.length,protectedMeshes.length+1);
 const array=[material,material];for(let i=0;i<2;i++){const m=new THREE.Mesh(new THREE.BoxGeometry(),array);root.add(m);protectedMeshes.push(m);}mergeStaticMeshes(root,array);assert.ok(protectedMeshes.every(m=>m.parent===root));root.traverse(o=>o.geometry?.dispose());material.dispose();
});
