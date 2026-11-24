import * as THREE from 'three';

export const CITY_MATERIAL_VERSION=1;
export const CITY_COLOUR_OUTPUT=Object.freeze({version:1,input:'sRGB',working:'Linear-sRGB',output:'sRGB',toneMapping:'NeutralToneMapping',exposure:1.02});
export function configureCityColourOutput(renderer){
 if(!THREE.ColorManagement.enabled)throw new Error('City materials require enabled colour management');
 renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.NeutralToneMapping;renderer.toneMappingExposure=CITY_COLOUR_OUTPUT.exposure;
}
export function cityColourEvidence(renderer){
 return {...CITY_COLOUR_OUTPUT,output:renderer.outputColorSpace,toneMapping:renderer.toneMapping===THREE.NeutralToneMapping?'NeutralToneMapping':renderer.toneMapping,exposure:renderer.toneMappingExposure};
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
export function createCityMaterialLibrary(){
 const materials=new Set();let environment=null;
 const managed=m=>m.userData.cityMaterial.environmentManaged;
 function create(color,options={}){
  const m=createCityMaterial(color,options);m.userData.cityMaterial.environmentManaged=m.isMeshStandardMaterial&&!options.envMap;
  if(managed(m))m.envMap=environment;materials.add(m);
  m.addEventListener('dispose',()=>materials.delete(m));return m;
 }
 return {create,setEnvironment(texture){
   if(!texture?.isTexture||texture.mapping!==THREE.CubeUVReflectionMapping)throw new TypeError('City environment needs a PMREM colour texture');
   environment=texture;for(const m of materials)if(managed(m)){m.envMap=texture;m.needsUpdate=true;}
  },evidence(){
   const counts={diffuse:0,standard:0};const physical=[];
   for(const m of materials){const c=m.userData.cityMaterial;counts[c.model]++;if(m.isMeshStandardMaterial)physical.push({name:m.name,baseColour:c.baseColour,roughness:m.roughness,metalness:m.metalness,opacity:m.opacity,environmentManaged:c.environmentManaged,environmentBound:Boolean(m.envMap),colourSource:c.colourSource});}
   return{version:CITY_MATERIAL_VERSION,counts,physical,environment:'shared authored sky; no building reflection capture'};
  },dispose(){for(const m of [...materials])m.dispose();environment=null;}};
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
