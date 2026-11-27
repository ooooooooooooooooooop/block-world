import {BUILDING_ASSETS,FACADE_ATLAS,buildingTags} from './building-assets.mjs';
import {buildingIdentity,positiveMetres} from './building-dimensions.mjs';

export const FACADE_LOOK_VERSION=1;
export const FACADE_LOOK_MAX_FLOORS=32766;
export const FACADE_LOOK_MAX_UINT24=16777215;

export const FACADE_NIGHT_CLASS=Object.freeze({
  DOMESTIC:0,
  COMMERCIAL:1,
  OFFICE:2,
  COMMERCIAL_OFFICE:3,
  INDUSTRIAL:4,
  SHELTER:5,
  CIVIC:6,
});

export const FACADE_NIGHT_OCCUPANCY=Object.freeze({
  commercialGround:0.82,
  ordinaryGround:0.58,
  domesticUpper:0.32,
  officeUpper:0.42,
  industrial:0.16,
});

export const FACADE_WINDOW_SALTS=Object.freeze({
  enabled:0x1a2b3c4d,
  temperature:0x5e6f7a8b,
  onset:0x9c0d1e2f,
});

// Linear RGB multipliers per swatch index (0..9). Wall factors stay within [0.88, 1.10].
export const FACADE_SWATCHES=Object.freeze([
  Object.freeze({name:'neutral',wall:Object.freeze([1.0,1.0,1.0]),glass:Object.freeze([1.0,1.0,1.0]),frame:Object.freeze([1.0,1.0,1.0])}),
  Object.freeze({name:'low-warm-beige-grey',wall:Object.freeze([1.08,1.03,0.94]),glass:Object.freeze([1.0,1.0,1.0]),frame:Object.freeze([0.96,0.95,0.93])}),
  Object.freeze({name:'low-light-ochre',wall:Object.freeze([1.10,0.98,0.88]),glass:Object.freeze([1.0,1.0,1.0]),frame:Object.freeze([0.95,0.92,0.89])}),
  Object.freeze({name:'low-cool-grey',wall:Object.freeze([0.94,1.01,1.05]),glass:Object.freeze([0.98,1.01,1.04]),frame:Object.freeze([0.92,0.95,0.97])}),
  Object.freeze({name:'mid-pale-cream',wall:Object.freeze([1.08,1.04,0.92]),glass:Object.freeze([1.0,1.0,1.0]),frame:Object.freeze([0.96,0.95,0.92])}),
  Object.freeze({name:'mid-warm-white',wall:Object.freeze([1.05,1.03,0.98]),glass:Object.freeze([0.99,1.00,1.02]),frame:Object.freeze([0.95,0.95,0.95])}),
  Object.freeze({name:'mid-light-blue-grey',wall:Object.freeze([0.94,1.00,1.06]),glass:Object.freeze([0.96,1.01,1.06]),frame:Object.freeze([0.90,0.94,0.98])}),
  Object.freeze({name:'high-blue-grey',wall:Object.freeze([0.92,0.99,1.07]),glass:Object.freeze([0.92,1.01,1.08]),frame:Object.freeze([0.86,0.86,0.86])}),
  Object.freeze({name:'high-champagne-grey',wall:Object.freeze([1.07,1.02,0.93]),glass:Object.freeze([0.95,1.00,1.05]),frame:Object.freeze([0.86,0.86,0.86])}),
  Object.freeze({name:'high-dark-frame',wall:Object.freeze([0.96,0.97,0.99]),glass:Object.freeze([0.92,1.01,1.08]),frame:Object.freeze([0.86,0.86,0.86])}),
]);

const EXTERNAL_HIGH_UNKNOWN_CANDIDATES=Object.freeze([18,19,24,31]);
const PROCEDURAL_HIGH_UNKNOWN_CANDIDATES=Object.freeze([0,1,4]);
const OFFICE_HIGH_PROFILES=new Set([4,18,19]);

export function fnv1a32(text){
  const input=String(text??'');
  let hash=2166136261;
  for(let i=0;i<input.length;i++){
    hash^=input.charCodeAt(i);
    hash=Math.imul(hash,16777619);
  }
  return hash>>>0;
}

export function fnv1a24(text){
  return fnv1a32(text)&FACADE_LOOK_MAX_UINT24;
}

export function wallRunSeed(buildingKey,runId){
  return fnv1a24(`${buildingKey??'building'}|${runId??0}`);
}

export function windowHashBits(seed,bay,floor,salt=0){
  let x=((seed>>>0)^Math.imul(bay|0,0x9e3779b9)^Math.imul(floor|0,0x85ebca6b)^(salt>>>0))>>>0;
  x=(x^(x>>>16))>>>0;
  x=Math.imul(x,0x7feb352d)>>>0;
  x=(x^(x>>>15))>>>0;
  x=Math.imul(x,0x846ca68b)>>>0;
  x=(x^(x>>>16))>>>0;
  return x>>>0;
}

export function windowHash(seed,bay,floor,salt=0){
  return (windowHashBits(seed,bay,floor,salt)>>>8)/16777216;
}

export function windowOccupancyFor(nightClass,isGround){
  if(nightClass===FACADE_NIGHT_CLASS.SHELTER)return 0;
  if(nightClass===FACADE_NIGHT_CLASS.INDUSTRIAL)return FACADE_NIGHT_OCCUPANCY.industrial;
  if(isGround){
    return (nightClass===FACADE_NIGHT_CLASS.COMMERCIAL||nightClass===FACADE_NIGHT_CLASS.COMMERCIAL_OFFICE)
      ?FACADE_NIGHT_OCCUPANCY.commercialGround
      :FACADE_NIGHT_OCCUPANCY.ordinaryGround;
  }
  return (nightClass===FACADE_NIGHT_CLASS.OFFICE||nightClass===FACADE_NIGHT_CLASS.COMMERCIAL_OFFICE)
    ?FACADE_NIGHT_OCCUPANCY.officeUpper
    :FACADE_NIGHT_OCCUPANCY.domesticUpper;
}

function smoothstepAscending(edge0,edge1,x){
  const t=Math.max(0,Math.min(1,(x-edge0)/(edge1-edge0)));
  return t*t*(3-2*t);
}

export function evaluateWindowLight(seed,bay,floor,{nightClass=0,isGround=false,cityNightGlow=1.0}={}){
  if(!(cityNightGlow>0))return {lit:false,intensity:0,colour:[0,0,0],tone:'off'};
  const occ=windowOccupancyFor(nightClass,isGround);
  if(!(occ>0))return {lit:false,intensity:0,colour:[0,0,0],tone:'off'};
  const randOn=windowHash(seed,bay,floor,FACADE_WINDOW_SALTS.enabled);
  if(!(randOn<occ))return {lit:false,intensity:0,colour:[0,0,0],tone:'off'};
  const randTemp=windowHash(seed,bay,floor,FACADE_WINDOW_SALTS.temperature);
  const randOnset=windowHash(seed,bay,floor,FACADE_WINDOW_SALTS.onset);
  let start,colour,tone;
  if(randTemp<0.55){
    start=0.04+0.45*randOnset;
    colour=[1.0,0.78,0.46];
    tone='warm';
  }else if(randTemp<0.85){
    start=0.32+0.48*randOnset;
    colour=[1.0,0.93,0.80];
    tone='neutral';
  }else{
    start=0.52+0.32*randOnset;
    colour=[0.78,0.90,1.0];
    tone='cool';
  }
  const onset=smoothstepAscending(start,start+0.10,cityNightGlow);
  const gain=isGround?0.85:0.55;
  const intensity=onset*cityNightGlow*gain;
  return {lit:intensity>0,intensity,colour,tone,onset,start};
}

export const FACADE_LOOK_MIN_PACKED_B=-(FACADE_LOOK_MAX_FLOORS*512+511+1);
export const FACADE_LOOK_MAX_PACKED_B=-513;

export function packFacadeVertexMetadata({shade=1,wallSeed=0,topFloorCount=1,nightClass=0,flags=0,swatch=0}={}){
  if(!Number.isFinite(shade))return null;
  if(!Number.isInteger(wallSeed)||wallSeed<0||wallSeed>FACADE_LOOK_MAX_UINT24)return null;
  if(!Number.isInteger(topFloorCount)||topFloorCount<1||topFloorCount>FACADE_LOOK_MAX_FLOORS)return null;
  if(!Number.isInteger(nightClass)||nightClass<0||nightClass>7)return null;
  if(!Number.isInteger(flags)||flags<0||flags>3)return null;
  if(!Number.isInteger(swatch)||swatch<0||swatch>15)return null;
  const encoded=1+topFloorCount*512+nightClass*64+flags*16+swatch;
  return [shade,wallSeed,-encoded];
}

export function unpackFacadeVertexMetadata(r,g,b){
  if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||b>FACADE_LOOK_MAX_PACKED_B||b<FACADE_LOOK_MIN_PACKED_B||b!==Math.floor(b)||g<0||g>FACADE_LOOK_MAX_UINT24||g!==Math.floor(g)){
    return null;
  }
  const packed=(-b)-1;
  const swatch=packed&15;
  const flags=(packed>>>4)&3;
  const nightClass=(packed>>>6)&7;
  const topFloorCount=packed>>>9;
  if(topFloorCount<1||topFloorCount>FACADE_LOOK_MAX_FLOORS){
    return null;
  }
  return {
    valid:true,
    shade:r,
    wallSeed:g>>>0,
    topFloorCount,
    nightClass,
    flags,
    swatch,
    hasGroundFloor:(flags&1)!==0,
    unsplitGround:(flags&2)!==0,
  };
}

function comparePointSeq(a,b){
  for(let i=0;i<a.length;i++){
    if(a[i][0]!==b[i][0])return a[i][0]<b[i][0]?-1:1;
    if(a[i][1]!==b[i][1])return a[i][1]<b[i][1]?-1:1;
  }
  return 0;
}

function bestCanonicalPoints(pts){
  let minX=Infinity,minZ=Infinity;
  for(const [x,z]of pts){if(x<minX||(x===minX&&z<minZ)){minX=x;minZ=z;}}
  let best=null;
  for(let i=0;i<pts.length;i++){
    if(pts[i][0]!==minX||pts[i][1]!==minZ)continue;
    const rotated=new Array(pts.length);
    for(let k=0;k<pts.length;k++)rotated[k]=pts[(i+k)%pts.length];
    if(best===null||comparePointSeq(rotated,best)<0)best=rotated;
  }
  return best;
}

function bestQuantizedKey(pts){
  let minX=Infinity,minZ=Infinity;
  for(const [x,z]of pts){if(x<minX||(x===minX&&z<minZ)){minX=x;minZ=z;}}
  let best=null;
  for(let i=0;i<pts.length;i++){
    if(pts[i][0]!==minX||pts[i][1]!==minZ)continue;
    const seq=[];
    for(let k=0;k<pts.length;k++){
      const [x,z]=pts[(i+k)%pts.length];
      seq.push(`${x},${z}`);
    }
    const str=seq.join(';');
    if(best===null||str<best)best=str;
  }
  return best;
}

function canonicalizeRing(ring){
  if(!Array.isArray(ring)||ring.length<3)return null;
  const rawPts=[];
  const qPts=[];
  for(const p of ring){
    if(!Array.isArray(p)||!Number.isFinite(p[0])||!Number.isFinite(p[1]))return null;
    const pt=[p[0]||0,p[1]||0];
    const prevRaw=rawPts.at(-1);
    if(!prevRaw||prevRaw[0]!==pt[0]||prevRaw[1]!==pt[1])rawPts.push(pt);
    const q=[Math.round(p[0]*100)||0,Math.round(p[1]*100)||0];
    const prevQ=qPts.at(-1);
    if(!prevQ||prevQ[0]!==q[0]||prevQ[1]!==q[1])qPts.push(q);
  }
  if(rawPts.length>1&&rawPts[0][0]===rawPts.at(-1)[0]&&rawPts[0][1]===rawPts.at(-1)[1])rawPts.pop();
  if(qPts.length>1&&qPts[0][0]===qPts.at(-1)[0]&&qPts[0][1]===qPts.at(-1)[1])qPts.pop();
  if(rawPts.length<3)return null;
  const fwdPts=bestCanonicalPoints(rawPts);
  const revPts=bestCanonicalPoints([...rawPts].reverse());
  const points=comparePointSeq(fwdPts,revPts)<=0?fwdPts:revPts;
  let key=null;
  if(qPts.length>=3){
    const fwdKey=bestQuantizedKey(qPts);
    const revKey=bestQuantizedKey([...qPts].reverse());
    key=fwdKey<=revKey?fwdKey:revKey;
  }
  const rawKey=points.map(([x,z])=>`${x},${z}`).join(';');
  return {points,key,rawKey};
}

function ringSignedArea(ring){
  if(!Array.isArray(ring)||ring.length<3)return 0;
  let area=0;
  const [ox,oz]=ring[0];
  if(!Number.isFinite(ox)||!Number.isFinite(oz))return 0;
  for(let i=0;i<ring.length;i++){
    const a=ring[i],b=ring[(i+1)%ring.length];
    if(!Array.isArray(a)||!Array.isArray(b)||!Number.isFinite(a[0])||!Number.isFinite(a[1])||!Number.isFinite(b[0])||!Number.isFinite(b[1]))return 0;
    area+=(a[0]-ox)*(b[1]-oz)-(b[0]-ox)*(a[1]-oz);
  }
  return area*0.5;
}

export function footprintMetrics(footprint){
  const outer=canonicalizeRing(footprint?.polygon);
  if(!outer)return {area:0,width:0,depth:0,aspectRatio:Infinity};
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(const [x,z]of outer.points){
    if(x<minX)minX=x;
    if(x>maxX)maxX=x;
    if(z<minZ)minZ=z;
    if(z>maxZ)maxZ=z;
  }
  let area=Math.abs(ringSignedArea(outer.points));
  if(Array.isArray(footprint.holes)){
    const holes=footprint.holes
      .map(canonicalizeRing)
      .filter(Boolean)
      .sort((a,b)=>{
        const ka=a.key??'';
        const kb=b.key??'';
        if(ka!==kb)return ka<kb?-1:1;
        return a.rawKey<b.rawKey?-1:a.rawKey>b.rawKey?1:0;
      });
    for(const hole of holes)area-=Math.abs(ringSignedArea(hole.points));
  }
  area=Math.max(0,area);
  const width=Math.max(0,maxX-minX);
  const depth=Math.max(0,maxZ-minZ);
  const minSide=Math.min(width,depth);
  const maxSide=Math.max(width,depth);
  const aspectRatio=minSide>1e-6?maxSide/minSide:Infinity;
  return {area,width,depth,aspectRatio};
}

export function canonicalFootprintKey(footprint){
  const outer=canonicalizeRing(footprint?.polygon)?.key??null;
  if(!outer)return 'footprint:empty';
  const holes=(Array.isArray(footprint?.holes)?footprint.holes:[]).map(r=>canonicalizeRing(r)?.key??null).filter(Boolean).sort();
  return 'footprint:'+[outer,...holes].join('|');
}

function heightBandOf(heightMeters){
  if(!Number.isFinite(heightMeters)||heightMeters<=0)return null;
  if(heightMeters<15)return 'low';
  if(heightMeters<40)return 'mid';
  return 'high';
}

function extractHeight(building,asset,dimensions){
  const raw=dimensions?.heightMeters
    ??building?.heightMeters
    ??building?.height
    ??building?.sourceHeightMeters
    ??asset?.height
    ??positiveMetres(building?.tags?.height??building?.assetSource?.tags?.height);
  return typeof raw==='number'?raw:positiveMetres(raw);
}

function collectManifestProfiles(facadeVariants){
  const all=new Set();
  const byFamily=Object.create(null);
  if(!facadeVariants||typeof facadeVariants!=='object')return {all,byFamily};
  for(const family of Object.keys(facadeVariants)){
    const raw=facadeVariants[family];
    if(!Array.isArray(raw))continue;
    const entries=[];
    for(const item of raw){
      if(typeof item==='number'&&Number.isInteger(item)&&item>=0){
        all.add(item);
        entries.push({profileIndex:item,heightBand:null});
      }else if(item&&typeof item==='object'&&Number.isInteger(item.profileIndex)&&item.profileIndex>=0){
        all.add(item.profileIndex);
        entries.push({profileIndex:item.profileIndex,heightBand:typeof item.heightBand==='string'?item.heightBand:null});
      }
    }
    byFamily[family]=entries;
  }
  return {all,byFamily};
}

function isProfileValid(profileIndex,totalTiles,facadeReferences){
  if(!Number.isInteger(profileIndex)||profileIndex<0)return false;
  const baseTile=profileIndex*3;
  if(baseTile+2>=totalTiles)return false;
  if(Array.isArray(facadeReferences)){
    if(baseTile+2>=facadeReferences.length)return false;
    for(let z=0;z<3;z++){
      const ref=facadeReferences[baseTile+z];
      if(!Array.isArray(ref)||!ref.some(Boolean))return false;
    }
  }
  return true;
}

function buildingLookKey(building,asset,footprint){
  if(typeof asset?.sourceKey==='string'&&asset.sourceKey.length>0)return asset.sourceKey;
  if(typeof building?.assetSource?.key==='string'&&building.assetSource.key.length>0)return building.assetSource.key;
  if(building?.id!=null&&String(building.id).length>0)return String(building.id);
  const id=buildingIdentity(building);
  if(id&&id!=='building')return id;
  return canonicalFootprintKey(footprint);
}

export function resolveFacadeLook(building,asset,dimensions=null,{facadeRows=FACADE_ATLAS.rows,facadeVariants=null,facadeReferences=null,fallbackProfileIndex=null}={}){
  const tags=buildingTags(building);
  const hasExplicitWallColour=Object.hasOwn(tags,'building:colour');
  const hasExplicitWallMaterial=Object.hasOwn(tags,'building:material');
  const overrides=building?.materialRoles;
  const hasCustomMaterialRoles=Boolean(overrides&&typeof overrides==='object'&&!Array.isArray(overrides)&&Object.keys(overrides).length>0);
  const isProtected=hasExplicitWallColour||hasExplicitWallMaterial||hasCustomMaterialRoles;

  const hasExplicitRoofColour=Object.hasOwn(tags,'roof:colour');
  const hasExplicitRoofMaterial=Object.hasOwn(tags,'roof:material');
  const hasRoofOverride=Boolean(hasCustomMaterialRoles&&Object.hasOwn(overrides,'roof')&&overrides.roof!=null);
  const roofProtected=hasExplicitRoofColour||hasExplicitRoofMaterial||hasRoofOverride;

  const footprint=building?.facadeFootprint??building?.sourceFootprint??building;
  const metrics=footprintMetrics(footprint);
  const buildingKey=buildingLookKey(building,asset,footprint);
  const seed=fnv1a24(buildingKey);

  const baseProfileIndex=Number.isInteger(fallbackProfileIndex)?fallbackProfileIndex:(asset?.profile?.index??0);
  const rows=Number.isInteger(facadeRows)&&facadeRows>0?facadeRows:FACADE_ATLAS.rows;
  const totalTiles=FACADE_ATLAS.columns*rows;
  const isExternalAtlas=rows===12;
  const isProceduralAtlas=rows===FACADE_ATLAS.rows;
  const manifestInfo=collectManifestProfiles(facadeVariants);

  const heightMeters=extractHeight(building,asset,dimensions);
  const band=heightBandOf(heightMeters);
  const grounded=(dimensions?.facadeMinHeightMeters??dimensions?.minHeightMeters??0)<=1e-6;
  const family=asset?.family??'unknown';

  let profileIndex=baseProfileIndex;
  let pickedCommercialForUnknown=false;

  if(!isProtected&&!roofProtected&&family==='unknown'){
    if(band==='high'){
      const rawPool=isExternalAtlas?EXTERNAL_HIGH_UNKNOWN_CANDIDATES:isProceduralAtlas?PROCEDURAL_HIGH_UNKNOWN_CANDIDATES:[];
      const validPool=rawPool.filter(idx=>(!isExternalAtlas||manifestInfo.all.has(idx))&&isProfileValid(idx,totalTiles,facadeReferences));
      if(validPool.length>0)profileIndex=validPool[seed%validPool.length];
    }else if((band==='low'||band==='mid')&&metrics.area>=180&&metrics.aspectRatio<=3&&grounded){
      let commercialPool=[];
      if(isExternalAtlas){
        const commEntries=manifestInfo.byFamily.commercial??[];
        const bandMatched=commEntries.filter(e=>e.heightBand===band||e.heightBand==='any').map(e=>e.profileIndex);
        const pool=bandMatched.length>0?bandMatched:commEntries.map(e=>e.profileIndex);
        commercialPool=pool.filter(idx=>isProfileValid(idx,totalTiles,facadeReferences));
      }else{
        const idx=BUILDING_ASSETS.profiles.commercial.index;
        if(isProfileValid(idx,totalTiles,facadeReferences))commercialPool=[idx];
      }
      if(commercialPool.length>0){
        profileIndex=commercialPool[(seed>>>3)%commercialPool.length];
        pickedCommercialForUnknown=true;
      }
    }
  }

  let swatch=0;
  if(!isProtected&&family!=='shelter'){
    const variantSlot=(seed>>>4)%3;
    if(band==='high')swatch=7+variantSlot;
    else if(band==='mid')swatch=4+variantSlot;
    else swatch=1+variantSlot;
  }

  let nightClass=FACADE_NIGHT_CLASS.DOMESTIC;
  if(family==='shelter'){
    nightClass=FACADE_NIGHT_CLASS.SHELTER;
  }else if(family==='industrial'){
    nightClass=FACADE_NIGHT_CLASS.INDUSTRIAL;
  }else if(family==='office'){
    nightClass=FACADE_NIGHT_CLASS.OFFICE;
  }else if(family==='commercial'){
    nightClass=band==='high'?FACADE_NIGHT_CLASS.COMMERCIAL_OFFICE:FACADE_NIGHT_CLASS.COMMERCIAL;
  }else if(family==='civic'){
    nightClass=FACADE_NIGHT_CLASS.CIVIC;
  }else if(family==='unknown'){
    if(pickedCommercialForUnknown)nightClass=FACADE_NIGHT_CLASS.COMMERCIAL;
    else if(band==='high'&&OFFICE_HIGH_PROFILES.has(profileIndex))nightClass=FACADE_NIGHT_CLASS.OFFICE;
    else nightClass=FACADE_NIGHT_CLASS.DOMESTIC;
  }

  return {
    version:FACADE_LOOK_VERSION,
    profileIndex,
    swatch,
    nightClass,
    seed,
    protected:isProtected,
    roofProtected,
    buildingKey,
    heightBand:band,
    footprintArea:metrics.area,
    footprintAspectRatio:metrics.aspectRatio,
    grounded,
  };
}
