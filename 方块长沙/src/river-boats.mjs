import * as THREE from 'three';
import {waterHeightAt} from './water-bodies.mjs';
import {riverBoatPose} from './river-boat-routes.mjs';
import {inPolygon} from './wuyi-site.mjs';

const presets = {low:[4,650], medium:[8,1050], high:[12,1500]};
const motion = {clear:[.10,Math.PI/180], rain:[.20,Math.PI/90]};
const decorative = {decorativeVisual:true,estimated:true};
const glowThreshold = .02;
const wakeWidth = 18;
const wakeSeconds = 7;

function createWakeBatch() {
  const geometry=new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2);
  geometry.setAttribute('shoreFade',new THREE.InstancedBufferAttribute(
    new Float32Array(presets.high[0]),1).setUsage(THREE.DynamicDrawUsage));
  const material=new THREE.ShaderMaterial({
    uniforms:THREE.UniformsUtils.merge([THREE.UniformsLib.fog,{wakePhase:{value:0}}]),
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,fog:true,
    vertexShader:/* glsl */`
      #include <fog_pars_vertex>
      attribute float shoreFade;
      varying vec2 vWakeUV;
      varying float vShoreFade;
      void main() {
        vWakeUV = uv;
        vShoreFade = shoreFade;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader:/* glsl */`
      #include <fog_pars_fragment>
      uniform float wakePhase;
      varying vec2 vWakeUV;
      varying float vShoreFade;
      void main() {
        float age = 1.0 - vWakeUV.y;
        float side = abs(vWakeUV.x * 2.0 - 1.0);
        float wave = 0.014 * sin(age * 31.0 + wakePhase);
        float arm = 1.0 - smoothstep(0.015, 0.115, abs(side - (0.13 + age * 0.75 + wave)));
        float foam = 0.28 + 0.72 * pow(0.5 + 0.5 * cos(age * 57.0 + side * 28.0 - wakePhase), 2.0);
        float trail = smoothstep(0.0, 0.08, age) * pow(max(1.0 - age, 0.0), 1.45);
        float churn = (1.0 - smoothstep(0.02, 0.22, side)) * exp(-age * 5.0);
        float alpha = max(arm * foam, churn * 0.45) * trail * vShoreFade * 0.66;
        gl_FragColor = vec4(0.48, 0.72, 0.75, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  const mesh=new THREE.InstancedMesh(geometry,material,presets.high[0]);
  mesh.name='river boat wakes';
  mesh.userData={...decorative};
  mesh.count=0;
  mesh.visible=mesh.castShadow=mesh.receiveShadow=mesh.frustumCulled=false;
  mesh.raycast=()=>{};
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}

function waterContains(water,x,z) {
  return inPolygon(x,z,water.polygon)&&!(water.holes??[]).some(ring=>inPolygon(x,z,ring));
}

// A disk containing the entire quad must fit inside the clipped water polygon.
// Checking all edges handles concave banks and holes wholly inside the quad.
function wakeShoreFade(water,x,z,radius) {
  let clearance=Infinity;
  for(const ring of [water.polygon,...(water.holes??[])]){
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const [ax,az]=ring[j], [bx,bz]=ring[i], dx=bx-ax,dz=bz-az;
      const t=THREE.MathUtils.clamp(((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1),0,1);
      clearance=Math.min(clearance,Math.hypot(x-ax-t*dx,z-az-t*dz));
    }
  }
  return THREE.MathUtils.smoothstep(clearance-radius,.02,2);
}

// Each entry is [batch, x, y, z, width, height, length, color]. Local +Z is forward.
function model(large) {
  const width=large?5.4:3.2, length=large?16:9;
  const side=width*.395;
  const windows=large?
    [[side,2.12,-.18],[side,2.12,.17],[3.75/2,2.9,-.04]]:
    [[side,1.05,-.20],[side,1.05,0],[side,1.05,.20]];
  return [
    [0,0,.16,-.55,width*.994,1,length-1.1,0x1b5064],
    [0,0,.28,length/2-.56,width*.65,.76,1.12,0x2b7181],
    [0,0,.64,-.55,width,.10,length-1.12,0xe4cca3],
    [0,0,.76,-.24,width*.96,.18,length-.5,0xa97751],
    [1,0,1.54,-.3,width*.79,1.5,length*.69,0xecdfbf],
    ...(large?[[1,0,2.86,-.55,3.75,1.15,8.4,0xf1e6cd]]:[]),
    [1,0,large?3.55:2.4,width*.01,width*.83,.24,length*.61,0x26576a],
    ...[-1,1].flatMap(sign=>windows.map(([x,y,z])=>
      [2,sign*(x+.062),y,length*z,.032,.33,length*.122,large?0xffce87:0xffb96c])),
    [3,side,.94,length*.24,.15,.17,.17,0xff3935],
    [3,-side,.94,length*.24,.15,.17,.17,0x45ff86],
    [3,0,large?4.15:2.83,-.55,.15,.27,.15,0xfff4df],
  ];
}

export const RIVER_BOAT_MODELS=[model(true),model(false)];
export const RIVER_BOAT_MAX_MOTION=motion.rain;

function shadeBoatSurface(material,cabin){
  material.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 vBoatBox;\nvarying float vBoatPartHeight;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvBoatBox = position;\nvBoatPartHeight = length(instanceMatrix[1].xyz);');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nvarying vec3 vBoatBox;\nvarying float vBoatPartHeight;')
      .replace('#include <color_fragment>',`#include <color_fragment>
        ${cabin?`
          float side = step(0.49, abs(vBoatBox.x)) * step(0.9, vBoatPartHeight);
          float band = step(0.06, vBoatBox.y) * (1.0 - step(0.45, vBoatBox.y));
          float pane = step(0.13, fract((vBoatBox.z + 0.5) * 5.0)) * (1.0 - step(0.84, abs(vBoatBox.z) * 2.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.064, 0.13, 0.16), side * band * pane);
        `:`
          float waterline = smoothstep(-0.34, -0.17, vBoatBox.y);
          diffuseColor.rgb *= mix(0.49, 1.0, mix(1.0, waterline, step(0.9, vBoatPartHeight)));
        `}`);
  };
  material.customProgramCacheKey=()=>cabin?'river-cabin-panes':'river-hull-waterline';
}

export function createRiverBoatSystem({worldRoot,routePlan,quality='medium',enabled=true}) {
  let time='day', weather='clear', seconds=0, visible=0, disposed=false;
  let continuous=false, glow=0;
  let preset=presets[quality]??presets.medium;
  const batches=[], boats=[];
  let root, geometry, wake;
  if(enabled){
    root=new THREE.Group();
    root.name='Xiangjiang estimated river boats';
    root.userData={...decorative};
    geometry=new THREE.BoxGeometry(1,1,1);
    const maxPerBatch=[0,1,2,3].map(b=>Math.max(...RIVER_BOAT_MODELS.map(parts=>parts.filter(p=>p[0]===b).length)));
    for(let i=0;i<4;i++){
      const material=i<2?new THREE.MeshStandardMaterial({roughness:.78}):new THREE.MeshBasicMaterial({toneMapped:false});
      if(i<2)shadeBoatSurface(material,i===1);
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
    wake=createWakeBatch();
    root.add(wake);
    worldRoot.add(root);
    for(const route of routePlan.routes)for(let i=0;i<route.boats;i++){
      boats.push({route,offset:i*route.length/route.boats,phase:boats.length*2.399963,
        parts:RIVER_BOAT_MODELS[i%2]});
    }
  }
  const carrier=new THREE.Object3D(), item=new THREE.Object3D(), matrix=new THREE.Matrix4(), tint=new THREE.Color();
  function waterAt(x,z,entries){
    const size=routePlan.chunkSize;
    const entry=entries.get(`${Math.floor(x/size)}_${Math.floor(z/size)}`);
    return entry?.water?.find(w=>w.sourceKey===routePlan.waterSource&&waterContains(w,x,z));
  }
  function addWake(boat,distance,originX,originZ,entries){
    const stern=distance-(boat.parts===RIVER_BOAT_MODELS[0]?8:4.5);
    const front=riverBoatPose(boat.route,stern);
    const tail=riverBoatPose(boat.route,stern-boat.route.speed*wakeSeconds);
    const dx=tail.x-front.x,dz=tail.z-front.z,length=Math.hypot(dx,dz);
    if(length<1)return;
    const x=(front.x+tail.x)/2,z=(front.z+tail.z)/2;
    const water=waterAt(x,z,entries);
    if(!water)return;
    const fade=wakeShoreFade(water,x,z,Math.hypot(wakeWidth,length)/2);
    if(fade<=0)return;
    const frontY=waterHeightAt(water,front.x,front.z),tailY=waterHeightAt(water,tail.x,tail.z);
    const ty=tailY-frontY;
    matrix.set(
      dz/length*wakeWidth,0,dx,x-originX,
      0,1,ty,(frontY+tailY)/2+.05,
      -dx/length*wakeWidth,0,dz,z-originZ,
      0,0,0,1
    );
    wake.geometry.attributes.shoreFade.setX(wake.count,fade);
    wake.setMatrixAt(wake.count++,matrix);
  }
  function clearLights(){
    for(const mesh of batches.slice(2)){mesh.count=0;mesh.visible=false;}
  }
  function sync({cameraWorld,renderOriginX,renderOriginZ,loadedEntries}){
    if(!root||disposed)return;
    root.position.set(renderOriginX,0,renderOriginZ);
    const [cap,range]=preset, [heave,roll]=motion[weather]??motion.clear;
    const candidates=[];
    for(const boat of boats){
      const station=boat.offset+seconds*boat.route.speed;
      const pose=riverBoatPose(boat.route,station);
      const distance=Math.hypot(pose.x-cameraWorld.x,pose.z-cameraWorld.z);
      if(distance>range)continue;
      const water=waterAt(pose.x,pose.z,loadedEntries);
      if(water)candidates.push({boat,pose,station,distance,water});
    }
    candidates.sort((a,b)=>a.distance-b.distance);
    visible=Math.min(cap,candidates.length);
    const lightsActive=continuous?glow>glowThreshold:time!=='day';
    for(const mesh of batches)mesh.count=0;
    wake.count=0;
    for(const {boat,pose,station,water} of candidates.slice(0,visible)){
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
      if(preset!==presets.low&&boat.route.speed>0)addWake(boat,station,renderOriginX,renderOriginZ,loadedEntries);
    }
    for(const mesh of batches){
      mesh.visible=mesh.count>0;
      mesh.instanceMatrix.needsUpdate=true;
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    }
    wake.visible=wake.count>0;
    if(wake.visible){
      wake.instanceMatrix.needsUpdate=true;
      wake.geometry.attributes.shoreFade.needsUpdate=true;
      wake.material.uniforms.wakePhase.value=(seconds*4)%(2*Math.PI);
    }
  }
  return {
    update(dt){if(enabled&&!disposed&&Number.isFinite(dt)&&dt>0)seconds+=dt;},
    sync,
    setQuality(mode){
      if(Object.hasOwn(presets,mode))preset=presets[mode];
      if(wake&&preset===presets.low){wake.count=0;wake.visible=false;}
    },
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
      wakes:wake?.count??0,
      drawCalls:batches.filter(m=>m.visible).length+Number(wake?.visible??false)};},
    dispose(){
      if(disposed)return;
      disposed=true;
      root?.removeFromParent();
      for(const mesh of batches){mesh.dispose();mesh.material.dispose();}
      geometry?.dispose();
      if(wake){
        wake.dispose();wake.geometry.dispose();wake.material.dispose();wake=undefined;
      }
      batches.length=0;
      visible=0;
    }
  };
}
