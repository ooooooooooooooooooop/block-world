import * as THREE from 'three';
import {waterHeightAt} from './water-bodies.mjs';
import {riverBoatPose} from './river-boat-routes.mjs';
import {inPolygon} from './wuyi-site.mjs';

const presets = {low:[4,650], medium:[8,1050], high:[12,1500]};
const motion = {clear:[.10,Math.PI/180], rain:[.20,Math.PI/90]};
const decorative = {decorativeVisual:true,estimated:true};
const glowThreshold = .02;

// Each entry is [batch, x, y, z, width, height, length, color]. Local +Z is forward.
function model(large) {
  const width=large?5.4:3.2, length=large?16:9;
  const side=width*.395;
  const windows=large?
    [[side,2.12,-.18],[side,2.12,.17],[3.75/2,2.9,-.04]]:
    [[side,1.05,-.20],[side,1.05,0],[side,1.05,.20]];
  return [
    [0,0,.16,-.55,width,1,length-1.1,0x173b52],
    [0,0,.22,length/2-.56,width*.65,.88,1.12,0x173b52],
    [0,0,.75,-.24,width*.96,.22,length-.5,0xb09065],
    [1,0,1.54,-.3,width*.79,1.5,length*.69,0xe0d5bd],
    ...(large?[[1,0,2.86,-.55,3.75,1.15,8.4,0xe0d5bd]]:[]),
    [1,0,large?3.55:2.4,width*.01,width*.83,.24,length*.61,0x2a4a5b],
    ...[-1,1].flatMap(sign=>windows.map(([x,y,z])=>
      [2,sign*x,y,length*z,.075,.38,length*.135,0xffbf75])),
    [2,0,.88,-length/2+.21,width*.76,.10,.13,0xffaa53],
    [3,side,.94,length*.24,.15,.17,.17,0xff3935],
    [3,-side,.94,length*.24,.15,.17,.17,0x45ff86],
    [3,0,large?4.15:2.83,-.55,.15,.27,.15,0xfff4df],
  ];
}

export const RIVER_BOAT_MODELS=[model(true),model(false)];
export const RIVER_BOAT_MAX_MOTION=motion.rain;

export function createRiverBoatSystem({worldRoot,routePlan,quality='medium',enabled=true}) {
  let time='day', weather='clear', seconds=0, visible=0, disposed=false;
  let continuous=false, glow=0;
  let preset=presets[quality]??presets.medium;
  const batches=[], boats=[];
  let root, geometry;
  if(enabled){
    root=new THREE.Group();
    root.name='Xiangjiang estimated river boats';
    root.userData={...decorative};
    geometry=new THREE.BoxGeometry(1,1,1);
    const maxPerBatch=[0,1,2,3].map(b=>Math.max(...RIVER_BOAT_MODELS.map(parts=>parts.filter(p=>p[0]===b).length)));
    for(let i=0;i<4;i++){
      const material=i<2?new THREE.MeshStandardMaterial({roughness:.78}):new THREE.MeshBasicMaterial({toneMapped:false});
      const mesh=new THREE.InstancedMesh(geometry,material,presets.high[0]*maxPerBatch[i]);
      mesh.userData={...decorative};
      mesh.name=['hulls','cabins','deck lights','navigation lights'][i];
      mesh.count=0;
      mesh.visible=false;
      // Keep the instanced color shader variant available even before dusk.
      if(i>=2)mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count*3),3).setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow=mesh.receiveShadow=mesh.frustumCulled=false;
      mesh.raycast=()=>{};
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      batches.push(mesh);
      root.add(mesh);
    }
    worldRoot.add(root);
    for(const route of routePlan.routes)for(let i=0;i<route.boats;i++){
      boats.push({route,offset:i*route.length/route.boats,phase:boats.length*2.399963,
        parts:RIVER_BOAT_MODELS[i%2]});
    }
  }
  const carrier=new THREE.Object3D(), item=new THREE.Object3D(), matrix=new THREE.Matrix4(), tint=new THREE.Color();
  function clearLights(){
    for(const mesh of batches.slice(2)){mesh.count=0;mesh.visible=false;}
  }
  function sync({cameraWorld,renderOriginX,renderOriginZ,loadedEntries}){
    if(!root||disposed)return;
    root.position.set(renderOriginX,0,renderOriginZ);
    const [cap,range]=preset, [heave,roll]=motion[weather]??motion.clear;
    const candidates=[];
    for(const boat of boats){
      const pose=riverBoatPose(boat.route,boat.offset+seconds*boat.route.speed);
      const distance=Math.hypot(pose.x-cameraWorld.x,pose.z-cameraWorld.z);
      if(distance>range)continue;
      const size=routePlan.chunkSize;
      const entry=loadedEntries.get(`${Math.floor(pose.x/size)}_${Math.floor(pose.z/size)}`);
      const water=entry?.water?.find(w=>w.sourceKey===routePlan.waterSource&&
        inPolygon(pose.x,pose.z,w.polygon)&&!(w.holes??[]).some(r=>inPolygon(pose.x,pose.z,r)));
      if(water)candidates.push({boat,pose,distance,water});
    }
    candidates.sort((a,b)=>a.distance-b.distance);
    visible=Math.min(cap,candidates.length);
    const lightsActive=continuous?glow>glowThreshold:time!=='day';
    for(const mesh of batches)mesh.count=0;
    for(const {boat,pose,water} of candidates.slice(0,visible)){
      const wave=seconds*1.25+boat.phase;
      carrier.position.set(pose.x-renderOriginX,waterHeightAt(water,pose.x,pose.z)+heave*Math.sin(wave),pose.z-renderOriginZ);
      carrier.rotation.set(0,pose.yaw,roll*Math.cos(wave),'YXZ');
      carrier.updateMatrix();
      for(const [batch,x,y,z,w,h,l,color] of boat.parts){
        if(batch>=2&&!lightsActive)continue;
        const mesh=batches[batch], index=mesh.count++;
        item.position.set(x,y,z);
        item.scale.set(w,h,l);
        item.updateMatrix();
        mesh.setMatrixAt(index,matrix.multiplyMatrices(carrier.matrix,item.matrix));
        mesh.setColorAt(index,tint.setHex(color).multiplyScalar(batch>=2&&!continuous&&time==='sunset'?.65:1));
      }
    }
    for(const mesh of batches){
      mesh.visible=mesh.count>0;
      mesh.instanceMatrix.needsUpdate=true;
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    }
  }
  return {
    update(dt){if(enabled&&!disposed&&Number.isFinite(dt)&&dt>0)seconds+=dt;},
    sync,
    setQuality(mode){if(Object.hasOwn(presets,mode))preset=presets[mode];},
    setTime(mode){
      if(!['day','sunset','night'].includes(mode))return;
      continuous=false;time=mode;
      for(const mesh of batches.slice(2))mesh.material.color.setScalar(1);
      if(time==='day')clearLights();
    },
    setLightingSample(sample){
      continuous=true;time=sample.time;
      glow=sample.glow.boat;
      for(let i=2;i<batches.length;i++)batches[i].material.color.setScalar(glow);
      if(glow<=glowThreshold)clearLights();
    },
    setWeather(mode){weather=mode;},
    evidence(){return {enabled,estimated:true,visible,seconds,capacity:preset[0],range:preset[1],
      routes:routePlan.routes.map(({id,length,piers})=>({id,length,piers,estimated:true})),
      batches:batches.map(m=>({name:m.name,count:m.count,visible:m.visible})),
      drawCalls:batches.filter(m=>m.visible).length};},
    dispose(){
      if(disposed)return;
      disposed=true;
      root?.removeFromParent();
      for(const mesh of batches){mesh.dispose();mesh.material.dispose();}
      geometry?.dispose();
      batches.length=0;
      visible=0;
    }
  };
}
