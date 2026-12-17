import * as THREE from 'three';

const teal=0x1eaaa2,black=0x272c32,metal=0xb7c4c9,darkGrey=0x343b42,codePlate=0xdce3e6;
const box=(x,y,z,w,h,d,color,angle=0)=>({x,y,z,w,h,d,color,angle});
const TIRE_RING_RADIUS=0.2975; // 0.287 + 0.033 - 0.045/2 -> keeps outer radius 0.320m
const RIM_RING_RADIUS=0.258;

// Keep indices 0..5 aligned with CHARACTER_BIKE_CONTACTS & bike-motion.test.mjs (4=saddle, 5=pedal).
const frame=[
  box(0,.62,.05,.09,.08,.73,teal,-.48),box(0,.48,.04,.08,.09,.65,teal,.46),
  box(0,.48,-.27,.07,.08,.49,metal,-.48),box(0,.76,-.16,.07,.22,.07,metal),
  box(0,.87,-.18,.25,.065,.25,black),box(0,.42,0,.34,.055,.12,black),
];
// Keep indices 6..12 (6..8 fork+bar, 9..12 basket base & 3 top-rim bars) so wheels start at 13 & 31.
const fork=[
  box(-.075,.60,0,.05,.57,.06,metal),box(.075,.60,0,.05,.57,.06,metal),
  box(0,1.03,-.07,.64,.06,.06,black),
  box(0,.90,.19,.42,.025,.28,darkGrey),
  box(0,1.07,.32,.42,.022,.022,darkGrey),
  box(0,1.07,.06,.42,.022,.022,darkGrey),
  box(-.20,1.07,.19,.022,.022,.28,darkGrey),
];

const tireEven=Array.from({length:16},(_,i)=>{
  const a=i*Math.PI/8;
  return box(0,Math.cos(a)*TIRE_RING_RADIUS,Math.sin(a)*TIRE_RING_RADIUS,.042,.045,.062,black,a);
});
const tireOdd=Array.from({length:16},(_,i)=>{
  const a=(i+0.5)*Math.PI/8;
  return box(0,Math.cos(a)*(TIRE_RING_RADIUS-0.001),Math.sin(a)*(TIRE_RING_RADIUS-0.001),.042,.045,.062,black,a);
});
const rimSegments=Array.from({length:16},(_,i)=>{
  const a=i*Math.PI/8;
  return box(0,Math.cos(a)*RIM_RING_RADIUS,Math.sin(a)*RIM_RING_RADIUS,.032,.022,.105,metal,a);
});
const spokesCore=[
  box(0,0.135,0,.012,.25,.012,metal,0),
  box(0,0,0.135,.012,.25,.012,metal,Math.PI/2),
];
const spokesExtra=[
  box(0,-0.135,0,.012,.25,.012,metal,0),
  box(0,0,-0.135,.012,.25,.012,metal,Math.PI/2),
  ...Array.from({length:4},(_,i)=>{
    const a=Math.PI/4+i*Math.PI/2;
    return box(0,Math.cos(a)*0.135,Math.sin(a)*0.135,.012,.25,.012,metal,a);
  }),
  box(0,0,0,.085,.065,.065,metal), // hub
];

// Core 18-part wheel block preserves indices 13..28 (rear tire) & 31..46 (front tire) for vehicle-models.test.mjs.
const wheelCore=[...tireEven,...spokesCore];
const wheelExtra=[...tireOdd,...rimSegments,...spokesExtra];

const fenderArc=(cz,angles,color)=>angles.map(a=>
  box(0,0.32+Math.cos(a)*0.34,cz+Math.sin(a)*0.34,.056,.018,.12,color,a)
);

const frameExtra=[
  // Seatpost & 3-box saddle shaping (complementing core saddle at index 4)
  box(0,.79,-.17,.04,.14,.04,metal),
  box(0,.87,-.05,.11,.05,.11,black),
  box(0,.875,-.24,.26,.055,.11,black),
  // Rear fender (5-segment arc)
  ...fenderArc(-0.50,[-0.15,-0.42,-0.69,-0.96,-1.22],teal),
  // Chain guard
  box(0.055,.38,-.24,.025,.08,.48,darkGrey,.12),
  // Smart lock box above rear wheel + light-colored code plate (no real QR code)
  box(0,.62,-.44,.14,.07,.11,darkGrey),
  box(0,.625,-.50,.075,.045,.015,codePlate),
];

const forkExtra=[
  // Right top-rim bar + 6 vertical wires for wire basket
  box(.20,1.07,.19,.022,.022,.28,darkGrey),
  box(-.12,.985,.32,.016,.16,.016,darkGrey),
  box(.12,.985,.32,.016,.16,.016,darkGrey),
  box(-.20,.985,.12,.016,.16,.016,darkGrey),
  box(-.20,.985,.26,.016,.16,.016,darkGrey),
  box(.20,.985,.12,.016,.16,.016,darkGrey),
  box(.20,.985,.26,.016,.16,.016,darkGrey),
  // Front fender (5-segment arc)
  ...fenderArc(0,[0.15,0.42,0.69,0.96,1.22],teal),
  // Black handlebar grips & bell
  box(-.255,1.03,-.07,.12,.068,.068,black),
  box(.255,1.03,-.07,.12,.068,.068,black),
  box(.16,1.075,-.06,.045,.035,.045,metal),
];

const TOTAL_PARTS=frame.length+fork.length+wheelCore.length*2+wheelExtra.length*2+frameExtra.length+forkExtra.length+1;

export function createBikeModel(){
  const root=new THREE.Group(), geometry=new THREE.BoxGeometry();
  const paint=new THREE.MeshStandardMaterial(), glow=new THREE.MeshBasicMaterial();
  const parts=new THREE.InstancedMesh(geometry,paint,TOTAL_PARTS);
  const lamps=new THREE.InstancedMesh(geometry,glow,3);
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
  let isParked=false;
  let kickstandIndex=-1;
  function place(mesh,index,part,parent){
    local.position.set(part.x,part.y,-part.z);local.scale.set(part.w,part.h,part.d);
    local.rotation.set(-part.angle,0,0);local.updateMatrix();
    mesh.setMatrixAt(index,parent?matrix.multiplyMatrices(parent,local.matrix):local.matrix);
    if(previousSteer===undefined)mesh.setColorAt(index,color.setHex(part.color));
  }
  function updateKickstand(initColor=false){
    if(kickstandIndex<0)return;
    // Pivot near bottom bracket (-0.06, 0.28, +0.18). Deploy 15 deg outward when parked.
    const len=0.25;
    if(isParked){
      const tilt=Math.PI/12;
      local.position.set(-0.06-Math.sin(tilt)*len*0.5,0.28-Math.cos(tilt)*len*0.5,0.22);
      local.rotation.set(0,0,-tilt);
    }else{
      local.position.set(-0.06,0.28,0.22+len*0.5);
      local.rotation.set(-Math.PI/2,0,0);
    }
    local.scale.set(0.025,len,0.025);
    local.updateMatrix();
    parts.setMatrixAt(kickstandIndex,local.matrix);
    if(initColor)parts.setColorAt(kickstandIndex,color.setHex(darkGrey));
    parts.instanceMatrix.needsUpdate=true;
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
      for(const part of wheelCore)place(parts,index++,part,transform);
    }
    for(const z of [-.50,.50]){
      rolling.position.set(0,.32,z<0?-z:0);
      rolling.rotation.x=-angle;rolling.updateMatrix();
      const transform=z<0?rolling.matrix:frontWheel.multiplyMatrices(front.matrix,rolling.matrix);
      for(const part of wheelExtra)place(parts,index++,part,transform);
    }
    for(const part of frameExtra)place(parts,index++,part);
    for(const part of forkExtra)place(parts,index++,part,front.matrix);
    kickstandIndex=index++;
    updateKickstand(firstFrame);
    place(lamps,0,box(0,.96,.34,.11,.07,.04,0xfff0c9),front.matrix);
    place(lamps,1,box(0,.69,-.64,.12,.07,.05,0xff3b30));
    place(lamps,2,box(0,.56,-.72,.07,.045,.025,0xb8241c));
    parts.instanceMatrix.needsUpdate=lamps.instanceMatrix.needsUpdate=true;
    if(firstFrame)parts.instanceColor.needsUpdate=lamps.instanceColor.needsUpdate=true;
    previousSteer=steer;
  }
  update();
  function unpark(){
    isParked=false;
    updateKickstand();
    if(parked.parent){root.add(parts,lamps);parked.removeFromParent();}
  }
  function park(){
    if(!root.parent)return;
    isParked=true;
    updateKickstand();
    parked.position.copy(root.position);
    parked.rotation.set(0,root.rotation.y,.045,'YXZ');
    root.parent.add(parked);parked.add(parts,lamps);
  }
  return {root,update,park,unpark,dispose(){unpark();root.remove(parts,lamps);parts.dispose();lamps.dispose();geometry.dispose();paint.dispose();glow.dispose();}};
}
