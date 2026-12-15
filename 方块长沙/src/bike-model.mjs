import * as THREE from 'three';

const teal=0x1eaaa2,black=0x272c32,metal=0xb7c4c9;
const box=(x,y,z,w,h,d,color,angle=0)=>({x,y,z,w,h,d,color,angle});
const frame=[
  box(0,.62,.05,.09,.08,.73,teal,-.48),box(0,.48,.04,.08,.09,.65,teal,.46),
  box(0,.48,-.27,.07,.08,.49,metal,-.48),box(0,.76,-.16,.07,.22,.07,metal),
  box(0,.87,-.18,.25,.065,.25,black),box(0,.42,0,.34,.055,.12,black),
];
const fork=[
  box(-.075,.60,0,.05,.57,.06,metal),box(.075,.60,0,.05,.57,.06,metal),
  box(0,1.03,-.07,.64,.06,.06,black),box(0,.90,.19,.43,.045,.29,teal),
  box(0,1,.32,.43,.17,.035,teal),box(-.21,1,.19,.035,.17,.29,teal),
  box(.21,1,.19,.035,.17,.29,teal),
];
const wheel=Array.from({length:16},(_,i)=>{
  const a=i*Math.PI/8;
  return box(0,Math.cos(a)*.287,Math.sin(a)*.287,.09,.066,.121,black,a);
});
wheel.push(box(0,0,0,.05,.50,.027,metal),box(0,0,0,.05,.027,.50,metal));

export function createBikeModel(){
  const root=new THREE.Group(), geometry=new THREE.BoxGeometry();
  const paint=new THREE.MeshStandardMaterial(), glow=new THREE.MeshBasicMaterial();
  const parts=new THREE.InstancedMesh(geometry,paint,frame.length+fork.length+wheel.length*2);
  const lamps=new THREE.InstancedMesh(geometry,glow,2);
  // Parked and ridden meshes are scenery, never a walkable raycast surface.
  parts.raycast=lamps.raycast=()=>{};
  parts.frustumCulled=lamps.frustumCulled=false;
  root.name='shared-bike';
  root.rotation.order='YXZ';
  const parked=new THREE.Group();
  parked.name='parked-shared-bike';
  root.add(parts,lamps);
  const local=new THREE.Object3D(), front=new THREE.Object3D(), rolling=new THREE.Object3D();
  const matrix=new THREE.Matrix4(), frontWheel=new THREE.Matrix4(), color=new THREE.Color();
  let angle=0;
  let previousSteer;
  function place(mesh,index,part,parent){
    local.position.set(part.x,part.y,-part.z);local.scale.set(part.w,part.h,part.d);
    local.rotation.set(-part.angle,0,0);local.updateMatrix();
    mesh.setMatrixAt(index,parent?matrix.multiplyMatrices(parent,local.matrix):local.matrix);
    if(previousSteer===undefined)mesh.setColorAt(index,color.setHex(part.color));
  }
  function update({distance=0,steer=0,lean=0,pitch=0,nightWeight=0}={}){
    root.rotation.x=pitch;
    root.rotation.z=lean;
    glow.color.setScalar(Math.max(.13,Math.min(1,nightWeight)));
    if(!distance&&steer===previousSteer)return;
    angle=(angle+distance/.32)%(2*Math.PI);
    const firstFrame=previousSteer===undefined;
    front.position.z=-.50;front.rotation.y=steer;front.updateMatrix();
    let index=0;
    for(const part of frame)place(parts,index++,part);
    for(const part of fork)place(parts,index++,part,front.matrix);
    for(const z of [-.50,.50]){
      rolling.position.set(0,.32,z<0?-z:0);
      rolling.rotation.x=-angle;rolling.updateMatrix();
      const transform=z<0?rolling.matrix:frontWheel.multiplyMatrices(front.matrix,rolling.matrix);
      for(const part of wheel)place(parts,index++,part,transform);
    }
    place(lamps,0,box(0,.96,.34,.11,.07,.04,0xfff0c9),front.matrix);
    place(lamps,1,box(0,.69,-.64,.12,.07,.05,0xff3b30));
    parts.instanceMatrix.needsUpdate=lamps.instanceMatrix.needsUpdate=true;
    if(firstFrame)parts.instanceColor.needsUpdate=lamps.instanceColor.needsUpdate=true;
    previousSteer=steer;
  }
  update();
  function unpark(){
    if(parked.parent){root.add(parts,lamps);parked.removeFromParent();}
  }
  function park(){
    if(!root.parent)return;
    parked.position.copy(root.position);
    parked.rotation.set(0,root.rotation.y,.045,'YXZ');
    root.parent.add(parked);parked.add(parts,lamps);
  }
  return {root,update,park,unpark,dispose(){unpark();root.remove(parts,lamps);parts.dispose();lamps.dispose();geometry.dispose();paint.dispose();glow.dispose();}};
}
