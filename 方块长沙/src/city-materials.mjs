import * as THREE from 'three';
import {createImmutableRenderPool} from './immutable-render-pool.mjs';

export const cityMicroReliefGLSL = /* glsl */`
vec3 citySafeDirection(vec3 v) {
  return v * inversesqrt(max(dot(v, v), 1e-8));
}
// A recessed joint with opposite slopes and a footprint-filtered bevel.
vec2 cityJointRelief(float phase, float footprint) {
  float x = fract(phase + 0.5) - 0.5;
  float aa = clamp(footprint, 0.015, 0.12);
  float joint = 1.0 - smoothstep(0.025, 0.025 + aa, abs(x));
  float bevel = smoothstep(0.0, 0.025, abs(x)) * joint * sign(x);
  return vec2(joint, bevel) * (1.0 - smoothstep(0.10, 0.38, footprint));
}
float cityGrazingLight(vec3 normal, vec3 sun) {
  float facing = clamp(dot(normal, sun), 0.0, 1.0);
  return smoothstep(0.0, 0.16, facing) * (1.0 - 0.65 * facing);
}
`;

export const CITY_MATERIAL_VERSION=1;
export const CITY_COLOUR_OUTPUT=Object.freeze({version:1,input:'sRGB',working:'Linear-sRGB',output:'sRGB',toneMapping:'NeutralToneMapping',exposure:1.02});
export function configureCityColourOutput(renderer,{acesEnabled=false,toneMapping,exposure=CITY_COLOUR_OUTPUT.exposure}={}){
 if(!THREE.ColorManagement.enabled)throw new Error('City materials require enabled colour management');
 const curves={agx:THREE.AgXToneMapping,aces:THREE.ACESFilmicToneMapping,neutral:THREE.NeutralToneMapping};
 renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=Object.hasOwn(curves,toneMapping)?curves[toneMapping]:curves[acesEnabled?'aces':'neutral'];renderer.toneMappingExposure=exposure;
}
export function cityColourEvidence(renderer){
 const curves={[THREE.AgXToneMapping]:'AgXToneMapping',[THREE.ACESFilmicToneMapping]:'ACESFilmicToneMapping',[THREE.NeutralToneMapping]:'NeutralToneMapping',[THREE.CustomToneMapping]:'CustomToneMapping'};
 return {...CITY_COLOUR_OUTPUT,output:renderer.outputColorSpace,toneMapping:curves[renderer.toneMapping]??renderer.toneMapping,exposure:renderer.toneMappingExposure};
}

// A colour map is sRGB/Linear-sRGB input; material colours are linear internally.
// Explicit optical parameters select a model that actually consumes them.
export function createCityMaterial(color,options={}){
 if(!THREE.ColorManagement.enabled)throw new Error('City materials require enabled colour management');
 const physical=['roughness','metalness'].some(k=>k in options),{model=physical?'standard':'diffuse',colourSource={state:'authored-default',source:null,observedAt:null},...properties}=options;
 if(!['diffuse','standard'].includes(model)||physical&&model!=='standard')throw new RangeError('Optical parameters require the standard material model');
 for(const key of ['roughness','metalness'])if(key in properties&&(!Number.isFinite(properties[key])||properties[key]<0||properties[key]>1))throw new RangeError(`Invalid material ${key}`);
 if(!['authored-default','reference-estimate','source-claim'].includes(colourSource.state)||colourSource.state!=='authored-default'&&!colourSource.source)throw new TypeError('Invalid material colour source');
 for(const key of ['map','emissiveMap'])if(properties[key]&&![THREE.SRGBColorSpace,THREE.LinearSRGBColorSpace].includes(properties[key].colorSpace))throw new TypeError(`${key} needs an explicit colour space`);
 const material=model==='standard'?new THREE.MeshStandardMaterial({color,...properties}):new THREE.MeshLambertMaterial({color,...properties});
 material.userData.cityMaterial={version:CITY_MATERIAL_VERSION,model,inputSpace:'sRGB',workingSpace:'Linear-sRGB',baseColour:`#${material.color.getHexString()}`,colourSource:structuredClone(colourSource)};
 return material;
}

// Kits own material lifetime. This library tracks them and binds the current
// sky only to managed physical materials; diffuse lights are not counted twice.
const dualEnvironmentGLSL = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
  /textureCubeUV\( envMap, ([^,]+), ([^)]+) \)/g,
  '(cityEnvironmentReady > 0.5 ? mix(textureCubeUV(cityEnvironmentA, $1, $2), textureCubeUV(cityEnvironmentB, $1, $2), cityEnvironmentBlend) : vec4(0.0))',
);

function validateEnvironment(texture) {
 if(!texture?.isTexture||texture.mapping!==THREE.CubeUVReflectionMapping)throw new TypeError('City environment needs a PMREM colour texture');
}

export function createCityMaterialLibrary({pool=null}={}){
 const materials=new Set();let environment=null;
 const ownedMaterials=new Set();
 const immutableReleases=new Map();
 const ownedPool=!pool;
 const renderPool=pool??createImmutableRenderPool();
 const managed=m=>m.userData.cityMaterial.environmentManaged;
 let continuous=false;
 const uniforms={cityEnvironmentA:{value:null},cityEnvironmentB:{value:null},cityEnvironmentBlend:{value:0},cityEnvironmentReady:{value:0}};
 function bindShaderHooks(material) {
  let compile=material.onBeforeCompile,cacheKey=material.customProgramCacheKey;
  const compileWithBlend=function(shader,renderer) {
   compile.call(this,shader,renderer);
   Object.assign(shader.uniforms,uniforms);
   if (!continuous) return;
   shader.fragmentShader=shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>',
    'uniform sampler2D cityEnvironmentA, cityEnvironmentB;\nuniform float cityEnvironmentBlend;\nuniform float cityEnvironmentReady;\n'+dualEnvironmentGLSL);
  };
  const keyWithBlend=function(){
   const base=cacheKey===THREE.Material.prototype.customProgramCacheKey?compile.toString():cacheKey.call(this);
   return continuous?base+'-city-dual-pmrem-v1':base;
  };
  // Pure dual-PMREM environment blending uses only shared uniforms and never
  // depends on per-mesh local coordinates, so it is safe to batch across pages.
  // Clear the opt-in flag if a kit installs an unverified onBeforeCompile hook.
  material.userData.renderPageBatchable=compile===THREE.Material.prototype.onBeforeCompile;
  // Kits can install their own shader hooks after acquiring a managed material.
  Object.defineProperties(material,{
   onBeforeCompile:{configurable:true,get:()=>compileWithBlend,set:value=>{compile=value;material.userData.renderPageBatchable=value===THREE.Material.prototype.onBeforeCompile;}},
   customProgramCacheKey:{configurable:true,get:()=>keyWithBlend,set:value=>{cacheKey=value;}},
  });
 }
 function create(color,options={}){
  const {immutable=false,...rest}=options;
  const isManaged=(rest.model==='standard'||['roughness','metalness'].some(k=>k in rest))&&!rest.envMap;
  const createFn=()=>{
   const m=createCityMaterial(color,rest);m.userData.cityMaterial.environmentManaged=m.isMeshStandardMaterial&&!rest.envMap;
   if(managed(m)){m.envMap=environment;bindShaderHooks(m);}materials.add(m);
   m.addEventListener('dispose',()=>{materials.delete(m);ownedMaterials.delete(m);});return m;
  };
  if(!immutable){
   const m=createFn();
   ownedMaterials.add(m);
   return m;
  }
  const entry=renderPool.acquireMaterial({
   ...rest,
   color:typeof color==='number'?color:String(color),
   model:rest.model??(['roughness','metalness'].some(k=>k in rest)?'standard':'diffuse'),
   environmentScope:isManaged?'city-library-managed':'none',
   bloomRole:rest.bloomRole??null,
  },createFn,{immutable:true});
  materials.add(entry.material);
  const existing=immutableReleases.get(entry.key);
  if(existing)existing.count+=1;
  else immutableReleases.set(entry.key,{release:entry.release,count:1});
  return entry.material;
 }
 return {create,prepareContinuous(){
   if(continuous)return;
   if(environment&&!uniforms.cityEnvironmentA.value){
    uniforms.cityEnvironmentA.value=environment;
    uniforms.cityEnvironmentB.value=environment;
    uniforms.cityEnvironmentBlend.value=0;
    uniforms.cityEnvironmentReady.value=1;
   }
   continuous=true;
   for(const m of materials)if(managed(m))m.needsUpdate=true;
  },setEnvironment(texture){
   validateEnvironment(texture);
   continuous=false;environment=texture;uniforms.cityEnvironmentReady.value=0;for(const m of materials)if(managed(m)){m.envMap=texture;m.needsUpdate=true;}
  },setEnvironmentBlend(a,b,weight){
   validateEnvironment(a);
   validateEnvironment(b);
   const activate=!continuous;
   continuous=true;
   uniforms.cityEnvironmentA.value=a;
   uniforms.cityEnvironmentB.value=b;
   uniforms.cityEnvironmentBlend.value=weight;
   uniforms.cityEnvironmentReady.value=1;
   if(activate)for(const m of materials)if(managed(m))m.needsUpdate=true;
  },evidence(){
   const counts={diffuse:0,standard:0};const physical=[];
   for(const m of materials){const c=m.userData.cityMaterial;counts[c.model]++;if(m.isMeshStandardMaterial)physical.push({name:m.name,baseColour:c.baseColour,roughness:m.roughness,metalness:m.metalness,opacity:m.opacity,environmentManaged:c.environmentManaged,environmentBound:Boolean(m.envMap),colourSource:c.colourSource});}
   return{version:CITY_MATERIAL_VERSION,counts,physical,environment:'shared authored sky; no building reflection capture'};
  },poolStats:()=>renderPool.stats(),dispose(){
   for(const m of [...ownedMaterials])m.dispose();
   ownedMaterials.clear();
   for(const {release,count} of immutableReleases.values()){
    for(let i=0;i<count;i++)release();
   }
   immutableReleases.clear();
   materials.clear();
   if(ownedPool)renderPool.dispose();
   environment=null;
   continuous=false;
   uniforms.cityEnvironmentA.value=null;
   uniforms.cityEnvironmentB.value=null;
   uniforms.cityEnvironmentBlend.value=0;
   uniforms.cityEnvironmentReady.value=0;
  }};
}

// CPU texture composition must match a colour map times THREE.Color on GPU.
// Decode -> multiply in linear light -> encode once; preserve 8-bit texture IO.
export function srgbTintLUT(tint){
 if(!THREE.ColorManagement.enabled)throw new Error('City tints require enabled colour management');
 if(!Number.isInteger(tint)||tint<0||tint>0xffffff)throw new RangeError('Tint must be an sRGB hex colour');
 const scale=new THREE.Color(tint),sample=new THREE.Color(),encoded={},tables=Array.from({length:3},()=>new Uint8Array(256));
 for(let i=0;i<256;i++){
  sample.setRGB(i/255,i/255,i/255,THREE.SRGBColorSpace).multiply(scale).getRGB(encoded,THREE.SRGBColorSpace);
  for(const [channel,key]of ['r','g','b'].entries())tables[channel][i]=Math.round(encoded[key]*255);
 }
 return tables;
}
