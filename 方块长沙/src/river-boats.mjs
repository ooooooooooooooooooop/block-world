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

const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const smoothstep01 = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

// Blue-hour (18.5-19.5h) to deep-night lighting curve for Xiangjiang river boats.
// Pure InstancedMesh HDR color scalars & shader-masked cabin windows (zero dynamic lights / zero rAF).
export function evaluateRiverBoatLightingCurve(sample) {
  const rawGlow = Number(sample?.glow?.boat);
  const baseGlow = Number.isFinite(rawGlow) ? clamp01(rawGlow) : 0;
  if (baseGlow <= glowThreshold) {
    return {
      active: false,
      baseGlow: 0,
      blueHourBoost: 0,
      deckGlow: 0,
      navGlow: 0,
      cabinWindowGlow: 0,
    };
  }
  const hourRaw = Number(sample?.hour);
  const hasHour = Number.isFinite(hourRaw);
  const hour = hasHour ? ((hourRaw % 24) + 24) % 24 : null;

  let blueHourBoost = 0;
  if (hour !== null) {
    if (hour >= 17.5 && hour <= 24) {
      blueHourBoost = smoothstep01(18.0, 19.15, hour);
    } else if (hour < 6.0) {
      blueHourBoost = 1 - smoothstep01(4.75, 5.75, hour);
    }
  } else {
    blueHourBoost = smoothstep01(0.45, 0.9, baseGlow);
  }

  const deckResponse = Math.pow(baseGlow, 0.78);
  const navResponse = Math.pow(baseGlow, 0.62);
  const cabinResponse = Math.pow(baseGlow, 0.85);

  return {
    active: true,
    baseGlow,
    blueHourBoost: +blueHourBoost.toFixed(4),
    deckGlow: +(deckResponse * (1.28 + 0.97 * blueHourBoost)).toFixed(4),
    navGlow: +(navResponse * (1.55 + 1.0 * blueHourBoost)).toFixed(4),
    cabinWindowGlow: +(cabinResponse * (0.85 + 0.8 * blueHourBoost)).toFixed(4),
  };
}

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

// Custom lofted hull BufferGeometry in [-0.5, 0.5] local box semantics (waterline shader reads vBoatBox.y).
// Features tapered bow, flared sides (outward flare from keel to sheer), and sheer rise (0.22m bow, 0.10m stern).
function createLoftedHullGeometry() {
  const stations = [
    // [t (0=stern..1=bow), zBase, beam, sheerRise]
    [0.00, -0.50, 0.78, 0.10],
    [0.18, -0.32, 0.94, 0.03],
    [0.45, -0.05, 1.00, 0.00],
    [0.68,  0.18, 0.94, 0.04],
    [0.85,  0.35, 0.62, 0.12],
    [0.95,  0.45, 0.26, 0.18],
    [1.00,  0.50, 0.04, 0.22],
  ];
  // Cross-section profile from port sheer -> port bilge -> keel -> stbd bilge -> stbd sheer
  // [xFactor, yBase, zRake]
  const ring = (beam, sheer, isBowTip) => {
    const hw = 0.5 * beam;
    const zTop = isBowTip ? 0.04 : 0;
    const zKeel = isBowTip ? -0.04 : 0;
    return [
      [-hw * 1.00,  0.50 + sheer, zTop],  // 0: port sheer (flared)
      [-hw * 0.84, -0.16,         0],     // 1: port bilge
      [-hw * 0.52, -0.50,         zKeel], // 2: port keel
      [ hw * 0.52, -0.50,         zKeel], // 3: stbd keel
      [ hw * 0.84, -0.16,         0],     // 4: stbd bilge
      [ hw * 1.00,  0.50 + sheer, zTop],  // 5: stbd sheer (flared)
    ];
  };

  const positions = [];
  const pushTri = (a, b, c) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  const pushQuad = (a, b, c, d) => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };

  const rings = stations.map(([, z, beam, sheer], idx) =>
    ring(beam, sheer, idx === stations.length - 1).map(([x, y, dz]) => [x, y, z + dz])
  );

  // Side & bottom hull planking between consecutive stations
  for (let s = 0; s < rings.length - 1; s++) {
    const r0 = rings[s], r1 = rings[s + 1];
    for (let k = 0; k < 5; k++) {
      // Outward winding when viewed from outside (+Z bow, +Y up, +X starboard)
      pushQuad(r0[k], r0[k + 1], r1[k + 1], r1[k]);
    }
    // Top deck cap closing port sheer (0) to starboard sheer (5)
    pushQuad(r0[5], r0[0], r1[0], r1[5]);
  }

  // Transom stern cap (station 0, facing -Z)
  const stern = rings[0];
  pushQuad(stern[0], stern[5], stern[4], stern[1]);
  pushQuad(stern[1], stern[4], stern[3], stern[2]);

  // Bow stem cap (last station, facing +Z)
  const bow = rings[rings.length - 1];
  pushQuad(bow[0], bow[1], bow[4], bow[5]);
  pushQuad(bow[1], bow[2], bow[3], bow[4]);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

// Each entry is [batch, x, y, z, width, height, length, color]. Local +Z is forward.
// Keep RIVER_BOAT_MODELS <= 16 parts (route-audit envelope) and batch 0 to 1 hull entry (city-water.mjs).
function model(large) {
  const width=large?5.4:3.2, length=large?16:9;
  const side=width*.395;
  const windows=large?
    [[side,2.12,-.18],[side,2.12,.17],[3.75/2,2.9,-.04]]:
    [[side,1.05,-.20],[side,1.05,0],[side,1.05,.20]];
  return [
    [0,0,.16,0,width,1,length,0x1b5064],
    [1,0,.64,-.35,width*.90,.09,length-.9,0xe4cca3],
    [1,0,.74,-.20,width*.94,.12,length-.6,0xa97751],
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

// Superstructure detail parts (batch 1, all h < 0.9 so cabin window shader skips them)
function detailModel(large) {
  const width=large?5.4:3.2, length=large?16:9;
  const side=width*.395;
  const hw=width*0.47, deckY=0.68, railY=1.10;

  const stanchionZs=large?[-6.6,-4.4,-2.2,0,2.2,4.4]:[-3.6,-1.8,0,1.8,3.0];
  const railings=[
    ...[-1,1].flatMap(s=>[
      ...stanchionZs.map(z=>[1,s*hw,deckY+0.21,z,.05,.42,.05,0xd8dde0]),
      [1,s*hw,railY,-0.8,.05,.045,length*0.76,0xe8ecef],
    ]),
    [1,0,railY,-length*0.46,width*0.76,.045,.05,0xe8ecef],
  ];

  const buoyZs=large?[-2.8,2.2]:[-1.2];
  const lifebuoys=[-1,1].flatMap(s=>buoyZs.flatMap(z=>[
    [1,s*(side+0.14),1.48,z,.06,.34,.34,0xd93829],
    [1,s*(side+0.16),1.48,z,.065,.18,.18,0xf5f5f5],
  ]));

  const bowZ=length*0.44;
  const flagParts=[
    [1,0,1.12,bowZ,.04,.64,.04,0xcfd6dc],
    [1,0,1.52,bowZ,.04,.36,.04,0xcfd6dc],
    [1,0,1.56,bowZ-0.18,.025,.22,.34,0xd63228],
  ];

  const wheelhouseFront=large?[
    [1,0,2.54,3.62,3.52,.36,.28,0x162a33],
    [1,0,2.92,3.44,3.48,.42,.26,0x162a33],
    [1,0,3.26,3.28,3.64,.14,.32,0x26576a],
  ]:[
    [1,0,1.38,2.78,width*.74,.34,.24,0x162a33],
    [1,0,1.74,2.62,width*.72,.38,.22,0x162a33],
    [1,0,2.06,2.46,width*.78,.12,.26,0x26576a],
  ];

  return [...wheelhouseFront,...railings,...lifebuoys,...flagParts];
}

export const RIVER_BOAT_MODELS=[model(true),model(false)];
const BOAT_DETAIL_MODELS=[detailModel(true),detailModel(false)];
export const RIVER_BOAT_MAX_MOTION=motion.rain;

function shadeBoatSurface(material,cabin){
  const cabinWindowUniform = cabin ? { value: 0 } : null;
  if (cabin) material.userData.cabinWindowUniform = cabinWindowUniform;
  material.onBeforeCompile=shader=>{
    if (cabin) shader.uniforms.uCabinWindowGlow = cabinWindowUniform;
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 vBoatBox;\nvarying float vBoatPartHeight;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvBoatBox = position;\nvBoatPartHeight = length(instanceMatrix[1].xyz);');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>',`#include <common>\nvarying vec3 vBoatBox;\nvarying float vBoatPartHeight;${cabin ? '\nuniform float uCabinWindowGlow;' : ''}`)
      .replace('#include <color_fragment>',`#include <color_fragment>
        ${cabin?`
          float side = step(0.49, abs(vBoatBox.x)) * step(0.9, vBoatPartHeight);
          float band = step(0.06, vBoatBox.y) * (1.0 - step(0.45, vBoatBox.y));
          float pane = step(0.13, fract((vBoatBox.z + 0.5) * 5.0)) * (1.0 - step(0.84, abs(vBoatBox.z) * 2.0));
          float boatWindowMask = side * band * pane;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.064, 0.13, 0.16), boatWindowMask);
        `:`
          float waterline = smoothstep(-0.34, -0.17, vBoatBox.y);
          diffuseColor.rgb *= mix(0.49, 1.0, mix(1.0, waterline, step(0.9, vBoatPartHeight)));
        `}`);
    if (cabin) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
          totalEmissiveRadiance += vec3(1.0, 0.74, 0.36) * boatWindowMask * uCabinWindowGlow;`
      );
    }
  };
  material.customProgramCacheKey=()=>cabin?'river-cabin-panes':'river-hull-waterline';
}

export function createRiverBoatSystem({worldRoot,routePlan,quality='medium',enabled=true}) {
  let time='day', weather='clear', seconds=0, visible=0, disposed=false;
  let continuous=false, glow=0, deckGlow=0, navGlow=0, cabinGlow=0;
  let preset=presets[quality]??presets.medium;
  const batches=[], boats=[];
  let root, geometry, hullGeometry, wake;
  if(enabled){
    root=new THREE.Group();
    root.name='Xiangjiang estimated river boats';
    root.userData={...decorative};
    geometry=new THREE.BoxGeometry(1,1,1);
    hullGeometry=createLoftedHullGeometry();
    const maxPerBatch=[0,1,2,3].map(b=>Math.max(...[0,1].map(idx=>
      RIVER_BOAT_MODELS[idx].filter(p=>p[0]===b).length+BOAT_DETAIL_MODELS[idx].filter(p=>p[0]===b).length)));
    for(let i=0;i<4;i++){
      const material=i<2?new THREE.MeshStandardMaterial({roughness:.78}):new THREE.MeshBasicMaterial({toneMapped:false});
      if(i<2)shadeBoatSurface(material,i===1);
      const mesh=new THREE.InstancedMesh(i===0?hullGeometry:geometry,material,presets.high[0]*maxPerBatch[i]);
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
        parts:RIVER_BOAT_MODELS[i%2],details:BOAT_DETAIL_MODELS[i%2]});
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
      for(const list of [boat.parts,boat.details])for(const [batch,x,y,z,w,h,l,color] of list){
        if(batch>=2&&!lightsActive)continue;
        const mesh=batches[batch], index=mesh.count++;
        item.position.set(x,y,z);
        item.scale.set(w,h,l);
        item.updateMatrix();
        mesh.setMatrixAt(index,matrix.multiplyMatrices(carrier.matrix,item.matrix));
        const deckShimmer = batch === 2 ? 0.96 + 0.04 * Math.sin(seconds * 1.15 + boat.phase) : 1;
        const sunsetScale = batch >= 2 && !continuous && time === 'sunset' ? 0.72 : 1;
        mesh.setColorAt(index,tint.setHex(color).multiplyScalar(deckShimmer * sunsetScale));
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
      const presetCurve = mode === 'night'
        ? { deck: 2.25, nav: 2.55, cabin: 1.65 }
        : mode === 'sunset'
          ? { deck: 1.15, nav: 1.35, cabin: 0.55 }
          : { deck: 0, nav: 0, cabin: 0 };
      deckGlow = presetCurve.deck;
      navGlow = presetCurve.nav;
      cabinGlow = presetCurve.cabin;
      if(batches.length>=4){
        batches[1].material.emissiveIntensity=cabinGlow;
        if(batches[1].material.userData.cabinWindowUniform){
          batches[1].material.userData.cabinWindowUniform.value=cabinGlow;
        }
        batches[2].material.color.setScalar(mode==='day'?1:deckGlow);
        batches[3].material.color.setScalar(mode==='day'?1:navGlow);
      }
      if(time==='day')clearLights();
    },
    setLightingSample(sample){
      continuous=true;time=sample?.time??'day';
      const curve=evaluateRiverBoatLightingCurve(sample);
      glow=curve.baseGlow;
      deckGlow=curve.deckGlow;
      navGlow=curve.navGlow;
      cabinGlow=curve.cabinWindowGlow;
      if(batches.length>=4){
        batches[1].material.emissiveIntensity=cabinGlow;
        if(batches[1].material.userData.cabinWindowUniform){
          batches[1].material.userData.cabinWindowUniform.value=cabinGlow;
        }
        batches[2].material.color.setScalar(deckGlow);
        batches[3].material.color.setScalar(navGlow);
      }
      if(!curve.active)clearLights();
    },
    setWeather(mode){weather=mode;},
    evidence(){return {enabled,estimated:true,visible,seconds,capacity:preset[0],range:preset[1],
      routes:routePlan.routes.map(({id,length,piers})=>({id,length,piers,estimated:true})),
      batches:batches.map(m=>({name:m.name,count:m.count,visible:m.visible})),
      lighting:{deckGlow,navGlow,cabinWindowGlow:cabinGlow},
      wakes:wake?.count??0,
      drawCalls:batches.filter(m=>m.visible).length+Number(wake?.visible??false)};},
    dispose(){
      if(disposed)return;
      disposed=true;
      root?.removeFromParent();
      for(const mesh of batches){mesh.dispose();mesh.material.dispose();}
      geometry?.dispose();
      hullGeometry?.dispose();
      if(wake){
        wake.dispose();wake.geometry.dispose();wake.material.dispose();wake=undefined;
      }
      batches.length=0;
      visible=0;
    }
  };
}
