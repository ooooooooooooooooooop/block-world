import * as THREE from 'three';

export const STREET_TOY_RANGE = 36;
const POOL_SIZE = 160;
// Each row is a local offset, dimensions and colour for a shared unit cube.
const MODELS = {
  'funny-mask': [
    [0,-.121,-.115,.185,.112,.034,0xffca56],
    [-.043,-.099,-.139,.035,.029,.019,0x272136],
    [.043,-.099,-.139,.035,.029,.019,0x272136],
    [0,-.139,-.148,.052,.037,.034,0xe34b57],
    [0,-.164,-.139,.075,.016,.015,0xfff6df],
  ],
  'bouncing-duck-hat': [
    [0,.039,0,.205,.078,.206,0xffce36],
    [0,.109,-.055,.108,.103,.103,0xffdf52],
    [0,.094,-.119,.083,.032,.056,0xff8330],
    [-.035,.127,-.103,.016,.021,.012,0x272136],
    [.035,.127,-.103,.016,.021,.012,0x272136],
  ],
  'glow-bracelet': [
    [0,0,.035,.083,.029,.018,0x45fff1],
    [0,0,-.035,.083,.029,.018,0xdb56ff],
    [-.034,0,0,.016,.029,.067,0xa675ff],
    [.034,0,0,.016,.029,.067,0x45fff1],
  ],
  'hot-milk-tea': [[0,.06,0,.076,.12,.076,0xb67d55],[0,.128,0,.087,.018,.087,0xf5dbb8],[.012,.154,0,.009,.053,.009,0xcb4b66]],
  'iced-drink': [[0,.06,0,.075,.12,.075,0x81d9ed],[0,.128,0,.087,.018,.087,0xd5f8ff],[.012,.154,0,.009,.053,.009,0x5383cd]],
  'bubble-wand': [[0,.076,0,.016,.152,.016,0xfa58ac],[0,.164,0,.058,.016,.02,0x6fe7ec]],
  'novelty-horn': [[0,.035,-.041,.058,.058,.10,0xfb9047],[0,.035,-.107,.099,.099,.042,0xffd54b]],
  'confetti-cannon': [[0,.045,-.05,.064,.064,.15,0xd84279],[0,.045,-.135,.079,.079,.029,0xffbc44]],
};
const PALETTE = [0xff5a83,0xffce53,0x5ce8d6,0x779bff,0xdd73ff];
const STYLES = {
  confetti: {shape:'paper', life:2.6, speed:2.8, lift:3.1, size:.08, acceleration:-4.6},
  bubble: {shape:'bubble', life:2.9, speed:.64, lift:.31, size:.13, acceleration:.06},
  steam: {shape:'mist', life:.92, speed:.13, lift:.45, size:.044, acceleration:.23, color:0xffdfba},
  frost: {shape:'mist', life:1.02, speed:.23, lift:.05, size:.048, acceleration:-.32, color:0xa1eaff},
  warm: {shape:'mist', life:.75, speed:.83, lift:.58, size:.095, acceleration:.18, color:0xffaf65},
  cool: {shape:'mist', life:.75, speed:.8, lift:.65, size:.086, acceleration:-.17, color:0x7acfff},
  pop: {shape:'mist', life:.22, speed:.77, lift:.08, size:.033, acceleration:0, color:0xbfffff},
  glow: {shape:'paper', life:.48, speed:.03, lift:.02, size:.12, acceleration:0},
};

export function createStreetToyVisuals(parent,{random=Math.random}={}) {
  const root = new THREE.Group();
  root.name = 'street-toy-particles';
  root.visible = false;
  parent.add(root);
  const cube = new THREE.BoxGeometry(1,1,1);
  const sphere = new THREE.SphereGeometry(.5,8,6);
  const matte = new THREE.MeshLambertMaterial({color:0xffffff});
  const emissive = new THREE.MeshStandardMaterial({color:0xffffff,emissive:0x55dfff,emissiveIntensity:.85});
  matte.userData.worldShared = emissive.userData.worldShared = true;
  const active = [];
  const free = Array.from({length:POOL_SIZE},()=>({}));
  const scratch = new THREE.Object3D(), color = new THREE.Color();
  const meshes = new Map();
  for (const [shape, geometry, options] of [
    ['paper',cube,{}],
    ['bubble',sphere,{transparent:true,opacity:.55,wireframe:true,depthWrite:false}],
    ['mist',cube,{transparent:true,opacity:.55,depthWrite:false}],
  ]) {
    const mesh = new THREE.InstancedMesh(geometry,new THREE.MeshBasicMaterial(options),POOL_SIZE);
    mesh.name = `street-toy-${shape}`;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(mesh);
    meshes.set(shape,mesh);
  }

  function makeModel(sku) {
    const parts = MODELS[sku];
    if (!parts) return null;
    const group = new THREE.Group();
    group.name = `street-toy-${sku}`;
    const mesh=new THREE.InstancedMesh(cube,sku==='glow-bracelet'?emissive:matte,parts.length);
    mesh.userData.sharedGeometry = true;
    scratch.rotation.set(0,0,0);
    for (const [i,[x,y,z,w,h,d,tint]] of parts.entries()) {
      scratch.position.set(x,y,z);
      scratch.scale.set(w,h,d);
      scratch.updateMatrix();
      mesh.setMatrixAt(i,scratch.matrix);
      mesh.setColorAt(i,color.setHex(tint));
    }
    group.add(mesh);
    return group;
  }

  function removeModel(group) {
    group.removeFromParent();
    group.children[0].dispose();
  }

  function emit(kind, count, at, {owner,chunkKey,yaw=null,floor=at.y-1.2}={}) {
    const style = STYLES[kind];
    for (let i=0; i<count && free.length; i++) {
      const part = free.pop();
      const angle = yaw===null?random()*Math.PI*2:yaw+(random()-.5)*1.85;
      const speed = (.35+random()*.65)*style.speed;
      Object.assign(part,{kind,style,owner,chunkKey,floor,x:at.x,y:at.y,z:at.z,
        vx:Math.sin(angle)*speed,vy:(.5+random()*.5)*style.lift,vz:-Math.cos(angle)*speed,
        size:(.58+random()*.7)*style.size,age:0,life:style.life*(.65+random()*.35),
        tint:style.color??PALETTE[Math.floor(random()*PALETTE.length)],spin:random()*8-4});
      active.push(part);
    }
  }

  function remove(index) {
    const part = active[index];
    active[index] = active.at(-1);
    active.pop();
    free.push(part);
    return part;
  }

  function clear(owner,chunkKey) {
    for (let i=active.length-1;i>=0;i--) {
      if ((owner===undefined||active[i].owner===owner)&&(chunkKey===undefined||active[i].chunkKey===chunkKey)) remove(i);
    }
    if (!active.length) root.visible=false;
  }

  function update(dt,viewer) {
    if (!active.length) {root.visible=false;return;}
    for (const mesh of meshes.values()) mesh.count=0;
    for (let i=active.length-1;i>=0;i--) {
      const p=active[i];
      p.age+=dt;
      const nearby=Math.hypot(p.x-viewer.x,p.z-viewer.z)<=STREET_TOY_RANGE;
      if (p.age>=p.life||!nearby||p.y<p.floor) {
        remove(i);
        if (nearby&&p.kind==='bubble'&&p.age>=p.life) emit('pop',3,p,p);
        continue;
      }
      p.x+=(p.vx+(p.kind==='bubble'?.37:0))*dt;
      p.y+=p.vy*dt+.5*p.style.acceleration*dt*dt;
      p.z+=p.vz*dt;
      p.vy+=p.style.acceleration*dt;
      const mesh=meshes.get(p.style.shape), life=p.age/p.life;
      const extent=p.size*(p.kind==='bubble'?1+life*.22:p.kind==='confetti'?1:1-life*.7);
      scratch.position.set(p.x,p.y,p.z);
      scratch.rotation.set(life*p.spin,p.spin,life*4);
      scratch.scale.set(extent,p.kind==='confetti'?extent*.12:extent,extent);
      if(p.kind==='glow')scratch.scale.x*=1.9;
      scratch.updateMatrix();
      mesh.setMatrixAt(mesh.count,scratch.matrix);
      mesh.setColorAt(mesh.count++,color.setHex(p.tint));
    }
    root.visible=false;
    for (const mesh of meshes.values()) {
      mesh.visible=mesh.count>0;
      if (!mesh.visible) continue;
      root.visible=true;
      mesh.instanceMatrix.needsUpdate=true;
      mesh.instanceColor.needsUpdate=true;
    }
  }

  return {makeModel,removeModel,emit,update,clear,
    getState:()=>({active:active.length,free:free.length,draws:root.visible?[...meshes.values()].filter(mesh=>mesh.visible).length:0}),
    dispose(){
      root.removeFromParent();
      clear();
      for (const mesh of meshes.values()) {mesh.dispose();mesh.material.dispose();}
      matte.dispose();
      emissive.dispose();
      cube.dispose();
      sphere.dispose();
    },
  };
}
