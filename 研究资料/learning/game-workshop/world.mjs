// U04/U07: render data is built from shared definitions and per-instance data.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {BOOTH,BOOTHS,SUBJECTS,ROUTES,makeColliders} from './config.mjs';
export async function createWorld(scene,renderer,{lowQuality=false}={}) {
 const cube=new THREE.BoxGeometry(1,1,1),occluders=[],windowMeshes=[],people=[];
 const materials=new Map();
 function material(color){if(!materials.has(color))materials.set(color,new THREE.MeshLambertMaterial({color}));return materials.get(color);}
 function box(parent,size,position,color,{occlude=true}={}) {
   const mesh=new THREE.Mesh(cube,typeof color==='number'?material(color):color);
   mesh.scale.set(...size);mesh.position.set(...position);mesh.castShadow=true;mesh.receiveShadow=true;
   parent.add(mesh);if(occlude)occluders.push(mesh);return mesh;
 }
 const loader=new THREE.TextureLoader();
 const [windowTexture,checkerTexture,column]=await Promise.all([
   loader.loadAsync('./assets/window.png'),loader.loadAsync('./assets/checker.png'),new GLTFLoader().loadAsync('./assets/column.gltf')
 ]);
 for(const texture of [windowTexture,checkerTexture]) {texture.colorSpace=THREE.SRGBColorSpace;texture.magFilter=THREE.NearestFilter;texture.minFilter=THREE.LinearMipmapLinearFilter;texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());}
 const windowMaterial=new THREE.MeshLambertMaterial({map:windowTexture});
 scene.background=new THREE.Color(0xbcdce2);scene.fog=new THREE.Fog(0xbcdce2,65,170);
 const hemi=new THREE.HemisphereLight(0xe8f5ff,0x8d9570,2.2);scene.add(hemi);
 const sun=new THREE.DirectionalLight(0xffead0,3.1);sun.position.set(-24,40,21);sun.castShadow=!lowQuality;
 sun.shadow.mapSize.set(2048,2048);sun.shadow.camera.left=-42;sun.shadow.camera.right=42;sun.shadow.camera.top=45;sun.shadow.camera.bottom=-45;sun.shadow.camera.far=120;sun.shadow.bias=-0.0003;sun.shadow.normalBias=0.03;scene.add(sun);
 box(scene,[450,0.2,450],[0,-1.1,0],0x649ba6,{occlude:false});
 box(scene,[70,0.9,80],[0,-0.65,-5],0xd4bd8e,{occlude:false});
 box(scene,[64,0.5,74],[0,-0.25,-6],0x86a26b,{occlude:false});
 box(scene,[9,0.06,65],[0,0,-5],0xdad3b9,{occlude:false});
 box(scene,[47,0.07,7],[0,0.015,-8],0xdad3b9,{occlude:false});
 box(scene,[5,0.07,22],[-13,0.015,5],0xdad3b9,{occlude:false});
 box(scene,[5,0.07,22],[13,0.015,-20],0xdad3b9,{occlude:false});
 box(scene,[7,0.07,18],[-13,0.015,-20],0xdad3b9,{occlude:false});
 // Shared geometry and material; dimensions and local pivots stay in the factory.
 function makeBooth(data) {
   const group=new THREE.Group();group.name=data.id;group.position.set(data.x,0,data.z);group.rotation.y=data.yaw;scene.add(group);
   box(group,[BOOTH.width,BOOTH.height,BOOTH.depth],[0,BOOTH.height/2,0],data.wall);
   box(group,[BOOTH.width+0.5,BOOTH.roofHeight,BOOTH.depth+0.5],[0,BOOTH.height+BOOTH.roofHeight/2,0],0x57665f);
   box(group,[BOOTH.width+0.4,0.2,1.2],[0,2.6,BOOTH.depth/2+0.4],data.awning);
   box(group,[1.0,2.2,0.08],[0,1.1,BOOTH.depth/2+0.06],0x775942);
   for(const x of [-1.65,1.65]) {
     const mesh=box(group,[BOOTH.windowWidth,BOOTH.windowHeight,0.08],[x,1.85,BOOTH.depth/2+0.07],windowMaterial);
     mesh.userData.kind='shared-window';windowMeshes.push(mesh);
     box(group,[1.2,0.12,0.3],[x,1.15,BOOTH.depth/2+0.14],0xf0dfbd);
   }
   for(const z of [-1,1]) {
     const mesh=box(group,[0.08,BOOTH.windowHeight,BOOTH.windowWidth],[BOOTH.width/2+0.06,1.85,z],windowMaterial);
     mesh.userData.kind='shared-window';windowMeshes.push(mesh);
   }
   return group;
 }
 const booths=BOOTHS.map(makeBooth);
 function tree(x,z,large=false) {
   const group=new THREE.Group();group.position.set(x,0,z);scene.add(group);
   box(group,[0.8,large?3.8:2.5,0.8],[0,large?1.9:1.25,0],0x74583d);
   const h=large?4.3:3.1,s=large?4:2.6;
   box(group,[s,2.4,s],[0,h,0],0x527d4d);
   box(group,[s-0.9,1.8,s-0.8],[0.55,h+1.1,0.1],0x739b58);
   box(group,[s-0.6,1.8,s-0.6],[-0.65,h-0.5,0.3],0x668b50);return group;
 }
 const oak=tree(-11,12,true);
 const smallTrees=[[-24,15],[24,18],[-26,-29],[26,-34],[-24,-7],[25,-3]];
 smallTrees.forEach(([x,z])=>tree(x,z));
 const lighthouse=new THREE.Group();lighthouse.position.set(13,0,-27);scene.add(lighthouse);
 box(lighthouse,[4,1,4],[0,0.5,0],0xc8bd9c);
 box(lighthouse,[3.3,9,3.3],[0,5.5,0],0xf3e6c9);
 box(lighthouse,[3.4,1.1,3.4],[0,5.5,0],0xb76642);
 box(lighthouse,[4.2,0.35,4.2],[0,10.2,0],0x52656a);
 box(lighthouse,[3.3,1.5,3.3],[0,11.1,0],0x769fa6);
 box(lighthouse,[4,0.4,4],[0,12.05,0],0x536869);
 for(const z of [-1.69,1.69])for(const y of [2,7.5])box(lighthouse,[0.65,1,0.08],[0,y,z],windowMaterial);
 const lampPosts=[[-5.8,15],[5.8,3],[-5.8,-14],[5.8,-30]];
 for(const [x,z] of lampPosts){box(scene,[0.15,3,0.15],[x,1.5,z],0x495f5c);box(scene,[0.55,0.5,0.55],[x,3.1,z],0xf3e3af);}
 const benches=[[-18,9],[18,5]];
 for(const [x,z] of benches){box(scene,[2.6,0.25,0.7],[x,0.6,z],0x9b714e);box(scene,[2.6,0.85,0.18],[x,1,z-0.3],0x9b714e);for(const dx of [-1,1])box(scene,[0.18,0.65,0.5],[x+dx,0.325,z],0x4c615e);}
 const columns=[];
 for(const x of [-3,3]) {const copy=column.scene.clone(true);copy.position.set(x,0,15);scene.add(copy);copy.traverse(node=>{if(node.isMesh){node.castShadow=true;node.receiveShadow=true;occluders.push(node);}});columns.push(copy);}
 function makePerson(index) {
   const root=new THREE.Group(),shirt=[0x386f83,0xa66d4c,0x77864d,0x8b7195][index];scene.add(root);
   box(root,[0.46,0.62,0.26],[0,1.1,0],shirt);
   box(root,[0.38,0.38,0.36],[0,1.61,0],0xe2b88c);
   box(root,[0.41,0.13,0.38],[0,1.82,0],0x544738);
   const joints=[];
   for(const side of [-1,1]) {
     const leg=new THREE.Group();leg.position.set(side*0.13,0.8,0);root.add(leg);
     box(leg,[0.2,0.7,0.22],[0,-0.35,0],0x47576a);box(leg,[0.21,0.12,0.32],[0,-0.74,0.04],0x39494a);joints.push(leg);
     const arm=new THREE.Group();arm.position.set(side*0.34,1.35,0);root.add(arm);
     box(arm,[0.17,0.62,0.2],[0,-0.28,0],shirt);joints.push(arm);
   }
   // Front is +Z; tiny eye patches make orientation observable.
   for(const side of [-1,1])box(root,[0.045,0.045,0.02],[side*0.09,1.64,0.19],0x3c4140);
   const route=ROUTES[index],start=route[0];
   return {root,joints,state:{id:index,x:start[0],z:start[1],yaw:Math.PI,next:1,wait:index*0.3,speed:0,phase:index}};
 }
 for(let i=0;i<ROUTES.length;i++)people.push(makePerson(i));
 const colliders=makeColliders();
 for(const [x,z] of smallTrees)colliders.push({id:`tree-${x}-${z}`,minX:x-0.4,maxX:x+0.4,minZ:z-0.4,maxZ:z+0.4});
 for(const [x,z] of benches)colliders.push({id:`bench-${x}`,minX:x-1.3,maxX:x+1.3,minZ:z-0.4,maxZ:z+0.4});
 for(const [x,z] of lampPosts)colliders.push({id:`lamp-${z}`,minX:x-0.1,maxX:x+0.1,minZ:z-0.1,maxZ:z+0.1});
 for(const x of [-3,3])colliders.push({id:`column-${x}`,minX:x-0.5,maxX:x+0.5,minZ:14.5,maxZ:15.5});
 for(const [id,group] of [['market',booths[0]],['lighthouse',lighthouse],['oak',oak]])group.traverse(node=>{if(node.isMesh)node.userData.subjectId=id;});
 const importedSize=new THREE.Box3().setFromObject(columns[0]).getSize(new THREE.Vector3());
 function syncPeople() {for(const p of people){const s=p.state;p.root.position.set(s.x,0,s.z);p.root.rotation.y=s.yaw;const stride=s.speed>0?Math.sin(s.phase)*0.5:0;p.joints[0].rotation.x=stride;p.joints[1].rotation.x=-stride*0.8;p.joints[2].rotation.x=-stride;p.joints[3].rotation.x=stride*0.8;}}
 function dispose(){const geometries=new Set(),mats=new Set(),textures=new Set();scene.traverse(n=>{if(n.geometry)geometries.add(n.geometry);for(const m of (Array.isArray(n.material)?n.material:[n.material]).filter(Boolean)){mats.add(m);if(m.map)textures.add(m.map);}});geometries.forEach(g=>g.dispose());mats.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());}
 syncPeople();scene.updateMatrixWorld(true);
 return {people,colliders,occluders,booths,windowMeshes,windowMaterial,checkerTexture,columns,importedSize,subjects:SUBJECTS,syncPeople,dispose};
}
