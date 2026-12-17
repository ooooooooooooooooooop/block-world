import * as THREE from 'three';
import {BUILDING_ASSETS,FACADE_MATERIAL_ROLES,buildingTags,sourceColour,facadeAtlasPixels} from './building-assets.mjs';

export const BUILDING_MATERIAL_VERSION=1;
export const BUILDING_PALETTE_STYLES_PER_ROW=32;
// Editable presentation estimates, not measurements of the tagged buildings.
export const BUILDING_MATERIAL_DEFAULTS=Object.freeze({
  brick:Object.freeze({colour:'#a87561'}),cement_block:Object.freeze({colour:'#b9bcb7'})
});
const normaliseMaterial=value=>value==='红砖'?'brick':typeof value==='string'?value.trim().toLowerCase():null;
const hex=value=>`#${value.toString(16).padStart(6,'0')}`;
const states=new Set(['authored-default','reference-estimate','source-claim']);
function inputSource(value){
  if(!value||!states.has(value.state)||value.state!=='authored-default'&&(!value.source||typeof value.source!=='string'))throw new RangeError('Building role inputs require a colour/material source and state');
  if(value.observedAt!=null&&(typeof value.observedAt!=='string'||!Number.isFinite(Date.parse(value.observedAt))))throw new RangeError('Invalid building material observation date');
  return {...structuredClone(value),observedAt:value.observedAt??null};
}
export function resolveBuildingMaterials(building,{defaults=BUILDING_MATERIAL_DEFAULTS}={}){
  const tags=buildingTags(building),key=building.assetSource?.key??null,source=key?`https://www.openstreetmap.org/${key}`:'building tags without source identity';
  const roles={},unresolvedInputs=[],conflicts=[];
  const claim=(tag,value)=>({state:'source-claim',source,observedAt:null,tag,rawValue:value,independentMeasurement:false});
  const overrides=building.materialRoles??{};
  if(!overrides||typeof overrides!=='object'||Array.isArray(overrides))throw new RangeError('Invalid building material roles');
  for(const name of Object.keys(overrides))if(!FACADE_MATERIAL_ROLES.includes(name))throw new RangeError(`Unknown building material role ${name}`);
  for(const role of FACADE_MATERIAL_ROLES){
    const materialTag=role==='wall'?'building:material':role==='roof'?'roof:material':null,colourTag=role==='wall'?'building:colour':role==='roof'?'roof:colour':null;
    const rawMaterial=materialTag&&Object.hasOwn(tags,materialTag)?tags[materialTag]:undefined,material=normaliseMaterial(rawMaterial),rawColour=colourTag&&Object.hasOwn(tags,colourTag)?tags[colourTag]:undefined,colour=sourceColour(rawColour);
    const spec=roles[role]={material:material??null,materialSource:material?claim(materialTag,rawMaterial):null,colour:null,
      colourSource:{state:'authored-default',source:'existing shared facade atlas',observedAt:null,interpretation:'authored pixels'}};
    const materialDefault=material&&defaults&&Object.hasOwn(defaults,material)?defaults[material]:null;
    if(material&&role==='wall'){
      if(materialDefault){spec.colour=materialDefault.colour;spec.colourSource={state:'authored-default',source:'BUILDING_MATERIAL_DEFAULTS',observedAt:null,interpretation:'material colour estimate',materialBasis:claim(materialTag,rawMaterial)};}
      else unresolvedInputs.push({role,tag:materialTag,value:rawMaterial,reason:'unmapped material; authored appearance retained'});
    }
    if(colour!=null){spec.colour=hex(colour);spec.colourSource={...claim(colourTag,rawColour),interpretation:rawColour.trim().startsWith('#')?'literal sRGB hex':'named colour estimate'};}
    else if(rawColour!=null)unresolvedInputs.push({role,tag:colourTag,value:rawColour,reason:'unsupported colour; retained without guessing'});
    const override=Object.hasOwn(overrides,role)?overrides[role]:null;
    if(override){
      if(typeof override!=='object'||Array.isArray(override)||Object.keys(override).some(k=>!['colour','colourSource','material','materialSource'].includes(k)))throw new RangeError(`Invalid ${role} material input`);
      if(override.material!=null){
        const selected=normaliseMaterial(override.material);if(!selected)throw new RangeError('Invalid role material');
        const selectedSource=inputSource(override.materialSource);
        if(spec.material&&spec.material!==selected)conflicts.push({role,field:'material',selected,previous:spec.material,previousSource:spec.materialSource});
        spec.material=selected;spec.materialSource=selectedSource;
        // Explicit material estimates never displace an explicit colour claim.
        const selectedDefault=defaults&&Object.hasOwn(defaults,selected)?defaults[selected]:null;
        if(role==='wall'&&colour==null){
          spec.colour=selectedDefault?.colour??null;spec.colourSource={state:'authored-default',source:selectedDefault?'BUILDING_MATERIAL_DEFAULTS':'existing shared facade atlas',observedAt:null,interpretation:selectedDefault?'material colour estimate':'authored pixels',materialBasis:selectedSource};
          if(!selectedDefault)unresolvedInputs.push({role,value:override.material,source:selectedSource,reason:'unmapped explicit material; authored appearance retained'});
        }
      }
      if(override.colour!=null){
        const selected=sourceColour(override.colour);if(selected==null)throw new RangeError('Unsupported explicit role colour');
        const selectedSource=inputSource(override.colourSource);
        if(spec.colour&&spec.colour!==hex(selected))conflicts.push({role,field:'colour',selected:hex(selected),previous:spec.colour,previousSource:spec.colourSource});
        spec.colour=hex(selected);spec.colourSource={...selectedSource,rawValue:override.colour,interpretation:override.colour.trim().startsWith('#')?'literal sRGB hex':'named colour estimate'};
      }
    }
  }
  return {version:BUILDING_MATERIAL_VERSION,sourceKey:key,roles,unresolvedInputs,conflicts};
}

// One table serves every building, including meshes merged into city chunks.
// Each row has four role factors for each of ground/upper/roof/plinth zones.
// RGB ratios are linear; the modal authored pigment is the reference colour.
export function createBuildingMaterialPalette({pixels=facadeAtlasPixels({separateRoles:true})}={}){
  const rows=[],indices=new Map(),registrations=[],uniform={value:null};let capacity=0,disposed=false,references=pixels.references;
  const colour=value=>new THREE.Color(value),linear=rgb=>new THREE.Color().setRGB(...rgb.map(v=>v/255),THREE.SRGBColorSpace);
  function computeRow(input,family,profileIndex,sourceReferences){
    const profile=typeof family==='string'&&Object.hasOwn(BUILDING_ASSETS.profiles,family)?BUILDING_ASSETS.profiles[family]:null;if(!profile)throw new RangeError('Unknown palette building family');
    const selectedIndex=profileIndex??profile.index;
    if(!Number.isInteger(selectedIndex)||selectedIndex<0)throw new RangeError('Invalid palette profile index');
    const row=[];
    for(let zone=0;zone<4;zone++)for(let r=0;r<4;r++){
      const tileIdx=selectedIndex*3+Math.min(zone,2);
      const tileRefs=Array.isArray(sourceReferences)&&tileIdx>=0&&tileIdx<sourceReferences.length?sourceReferences[tileIdx]:null;
      const reference=Array.isArray(tileRefs)&&r>=0&&r<tileRefs.length?tileRefs[r]:null;
      const role=zone===3&&r===3?'wall':FACADE_MATERIAL_ROLES[r],target=input.roles[role].colour;
      const factor=new THREE.Color(1,1,1);
      if(reference&&target){const value=colour(target),base=linear(reference);factor.setRGB(value.r/Math.max(base.r,1e-4),value.g/Math.max(base.g,1e-4),value.b/Math.max(base.b,1e-4));}
      row.push(factor.r,factor.g,factor.b,1);
    }
    return row;
  }
  function register(input,family='unknown',profileIndex=null){
    if(disposed)throw new Error('Building material palette disposed');
    const profile=typeof family==='string'&&Object.hasOwn(BUILDING_ASSETS.profiles,family)?BUILDING_ASSETS.profiles[family]:null;if(!profile)throw new RangeError('Unknown palette building family');
    const selectedIndex=profileIndex??profile.index,row=computeRow(input,family,selectedIndex,references);
    const key=JSON.stringify(row);if(indices.has(key))return indices.get(key);
    const index=rows.length;if(index>=65536)throw new RangeError('Building role palette exceeds Uint16 indices');
    if(index>=capacity){
      const previous=uniform.value;capacity=Math.max(BUILDING_PALETTE_STYLES_PER_ROW,capacity*2);
      const texture=new THREE.DataTexture(new Float32Array(16*capacity*4),16*BUILDING_PALETTE_STYLES_PER_ROW,capacity/BUILDING_PALETTE_STYLES_PER_ROW,THREE.RGBAFormat,THREE.FloatType);
      texture.magFilter=texture.minFilter=THREE.NearestFilter;texture.colorSpace=THREE.NoColorSpace;texture.generateMipmaps=false;
      if(previous)texture.image.data.set(previous.image.data);
      texture.userData={buildingRoleFactors:true,version:BUILDING_MATERIAL_VERSION};uniform.value=texture;previous?.dispose();
    }
    uniform.value.image.data.set(row,index*64);uniform.value.needsUpdate=true;rows.push(row);registrations.push({input,family,tileIndex:selectedIndex});indices.set(key,index);return index;
  }
  function recomputeReferences(nextReferences){
    if(disposed)throw new Error('Building material palette disposed');
    if(!Array.isArray(nextReferences))throw new TypeError('Building references must be an array');
    const nextRows=registrations.map(({input,family,tileIndex})=>computeRow(input,family,tileIndex,nextReferences));
    references=nextReferences;indices.clear();
    nextRows.forEach((row,index)=>{
      rows[index]=row;uniform.value.image.data.set(row,index*64);
      const key=JSON.stringify(row);if(!indices.has(key))indices.set(key,index);
    });
    uniform.value.needsUpdate=true;
  }
  register(resolveBuildingMaterials({}));
  return {register,recomputeReferences,uniform,evidence:()=>({version:BUILDING_MATERIAL_VERSION,rows:rows.length,capacity,stylesPerRow:BUILDING_PALETTE_STYLES_PER_ROW,disposed,roles:[...FACADE_MATERIAL_ROLES],colourMath:'linear role pigment/reference; filtered roles summed independently'}),
    dispose(){if(!disposed){uniform.value.dispose();disposed=true;}}};
}
