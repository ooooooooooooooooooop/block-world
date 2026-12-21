import {BUILDING_ASSETS,FACADE_ATLAS,buildingTags} from './building-assets.mjs';
import {buildingIdentity,positiveMetres} from './building-dimensions.mjs';
import {compileDistrictBoundaries,districtAt} from './arrival-banner.mjs';
import {SCENIC_HISTORIC_FACADE_META} from './scenic-compounds-loader.mjs';
import {regionContains} from './surface-openings.mjs';
import {CENTRAL_COURT} from './wuyi-place.mjs';
import {sharedFacadeRecipe} from './shared-building-visuals.mjs';
import {sampleRooftopLightProgram,sampleWindowLifeVignette} from './window-life-vignettes.mjs';

const HISTORIC_FACADE_SITES=new Map([
  [22,['chaozong-historic-street']],
  [23,['taiping-historic-street','jiayi-front']],
].map(([profile,ids])=>[profile,ids.map(id=>{
  const {sourceKeys,sourceRegion}=SCENIC_HISTORIC_FACADE_META[id];
  return {sourceKeys:new Set(sourceKeys),sourceRegion};
})]));

export function facadeSurfaceMode(building,family,profileIndex){
  const tags=buildingTags(building);
  if(profileIndex===14||HISTORIC_FACADE_SITES.has(profileIndex)||building.facadeOverride||
    building.protected||['historic','heritage','protection_title'].some(key=>tags[key]&&tags[key]!=='no'))return 2;
  return ['unknown','residential','house','office','commercial'].includes(family)?1:0;
}

export function facadeProfileFitsHistoricStreet(profileIndex,building,asset){
  const sites=HISTORIC_FACADE_SITES.get(profileIndex);
  if(!sites)return true;
  const sourceKey=building?.assetSource?.key??asset?.sourceKey;
  // Meifu faces the Taiping alley at the north end of the retained frontage.
  if(profileIndex===23&&sourceKey==='relation/20950760')return true;
  if(sites.some(site=>site.sourceKeys.has(sourceKey)))return true;
  // Use the same complete source footprint on either side of a chunk seam.
  const ring=(building?.sourceFootprint??building?.facadeFootprint??building)?.polygon;
  return Boolean(ring?.length&&sites.some(({sourceRegion})=>
    ring.every(([x,z])=>regionContains(sourceRegion,x,z))));
}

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
  WUYI_SKYLINE:7,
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
  sign:0xc13fa9a9,
  officeFloor:0x3c6ef372,
  officeOnset:0xa54ff53a,
});

export const FACADE_HASH=Object.freeze({
  bay:0x9e3779b9,floor:0x85ebca6b,mix1:0x7feb352d,mix2:0x846ca68b,scale:16777216,
});
export const FACADE_OFFICE_SEED_MASK=0x7fffff;
export const FACADE_CROWN_BIT=0x800000;

export function isOfficeFacade(nightClass){
  return nightClass===FACADE_NIGHT_CLASS.OFFICE||nightClass===FACADE_NIGHT_CLASS.COMMERCIAL_OFFICE||
    nightClass===FACADE_NIGHT_CLASS.WUYI_SKYLINE;
}

export function encodeOfficeSeed(seed,crown){
  return -(1+((seed&FACADE_OFFICE_SEED_MASK)|(crown?FACADE_CROWN_BIT:0)));
}

const srgbToLinear=channel=>channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4;
const linearSwatches=colors=>Object.freeze(colors.map(rgb=>
  Object.freeze([16,8,0].map(shift=>Math.fround(srgbToLinear(((rgb>>shift)&255)/255))))));
export const FACADE_SIGN_COLORS=linearSwatches([0x855343,0x927147,0x3d6969,0x783f49,0x53745d]);
export const COMMERCIAL_LIGHT_COLORS=Object.freeze({cyan:0x3ee4ff,violet:0x875cff,magenta:0xf05ccf,amber:0xffbe70});
export const FACADE_SIGN_EMISSION=linearSwatches([
  COMMERCIAL_LIGHT_COLORS.amber,COMMERCIAL_LIGHT_COLORS.violet,COMMERCIAL_LIGHT_COLORS.cyan,
  COMMERCIAL_LIGHT_COLORS.magenta,COMMERCIAL_LIGHT_COLORS.amber,
]);

// Shared coefficients for the CPU reference and the generated GLSL.
export const FACADE_DETAIL=Object.freeze(Object.fromEntries(Object.entries({
  fade:[0.18,0.55], lintel:[0.58,0.65,0.93,0.99], sill:[0.05,0.12,0.35,0.43],
  wallDepth:[0.08,0.04], frameDepth:[0.07,0.12,0.08],
  glassRamp:[0.18,0.92], glassLow:[0.93,0.97,1.02], glassHigh:[1.03,1.08,1.14],
  fascia:[0.76,0.80,0.91,0.95], awning:[0.67,0.71,0.76,0.80], pier:[0.04,0.13],
  storefront:[0.13,0.08,0.38],
  roofLightX:[0.20,0.25,0.65,0.70], roofLightY:[0.27,0.33,0.56,0.62],
  roofDarkX:[0.24,0.29,0.69,0.74], roofDarkY:[0.30,0.36,0.60,0.66], roofDepth:[0.06,0.09],
  warm:[1.0,0.76,0.48], domesticRamp:[0.18,0.78], domesticGain:[0.62,0.65],
  accent:[0.14,0.21,0.43,0.51], accentGain:[0.12,0.10],
  shopHeight:[0.20,0.85], shopGain:[1.04,0.68], shopVariation:[0.64,0.13], shopRamp:[0.08,0.34],
  podiumWarm:[1.0,0.79,0.54], podiumGain:[0.80,0.62], podiumOccupancy:[0.68], podiumVariation:[0.58,0.10], podiumRamp:[0.12,0.40],
  podiumBelt:[0.86,0.91,0.96,1.0], spandrelBelt:[0.0,0.03,0.08,0.12],
  signWarm:[1.0,0.80,0.54], signGain:[0.70,0.90], signRamp:[0.10,0.33], signInset:[0.08,0.15,0.85,0.92],
  office:[0.52,0.81,0.55], officeRgb:[0.84,0.93,1.0], officeOnset:[0.12,0.40,0.10],
  crownRim:[0.018,0.042,0.095,0.145], crownFade:[0.045,0.14], crownRamp:[0.42,0.83],
  crownRgb:[0.83,0.91,1.0], crown:[10,0.23],
  skylineOffice:[0.46,0.50,0.40], skylineVariation:[0.38,0.13], skylineCyan:[0.35,0.76,1.0], skylineAmber:[1.0,0.69,0.37],
  skylineRim:[0.018,0.036,0.105,0.158], skylineSecondary:[0.245,0.28,0.32,0.37],
  skylineFade:[0.075,0.21], skylineRamp:[0.26,0.72], skylineCrown:[8,0.72], skylineFascia:[1.95],
  civicRgb:[1.0,0.90,0.72], civicGain:[0.48,0.70], civicHeight:[0.20,0.30,0.69,0.80], civicRamp:[0.19,0.44],
  industrialRgb:[0.77,0.88,1.0], industrialGain:[0.43,0.45], industrialHeight:[0.40,0.70], industrialRamp:[0.30,0.57],
  windowEdge:[0.75,0.015,0.12], emissionCap:[0.98],
  warmStart:[0.55,0.04,0.45], neutralStart:[0.85,0.32,0.48], coolStart:[0.52,0.32],
  legacyWarm:[1.0,0.78,0.46], legacyNeutral:[1.0,0.93,0.80], legacyCool:[0.78,0.90,1.0],
  legacyGain:[0.85,0.55], legacyRamp:[0.10], emissiveMapGain:[0.85,1.15],
}).map(([key,values])=>[key,Object.freeze(values)])));

// Linear RGB multipliers. Wall factors stay within [0.88, 1.10].
const baseSwatches=[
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
];
const districtSwatches=[
  ['old-town-blue-brick',[0.94,0.99,1.03],3,3],
  ['old-town-clay-brick',[1.10,0.95,0.88],2,2],
  ['riverfront-business',[0.93,1.00,1.10],7,9],
  ['campus-stone',[1.07,1.04,0.99],5,5],
  ['residential-plaster',[1.06,1.03,0.97],5,5],
  ['industrial-metal',[0.94,0.99,1.05],6,6],
];
export const FACADE_SWATCHES=Object.freeze([...baseSwatches,...districtSwatches.map(([name,wall,glass,frame])=>
  Object.freeze({name,wall:Object.freeze(wall),glass:baseSwatches[glass].glass,frame:baseSwatches[frame].frame}))]);

const DISTRICTS=new Set(['芙蓉区','天心区','岳麓区','开福区','雨花区','望城区']);
const OLD_TOWN=new Set(['芙蓉区','天心区']);
const RESIDENTIAL_INDUSTRIAL=new Set(['开福区','雨花区','望城区']);
const CAMPUS_TYPES=new Set(['university','school','dormitory']);
const DISTRICT_STRIP=64;

function indexDistrictRing(ring){
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  const count=ring.length,edges=new Float64Array(count*7),strips=new Map();
  for(let i=0,j=count-1;i<count;j=i++){
    const [ax,az]=ring[j],[bx,bz]=ring[i],dx=bx-ax,dz=bz-az,length=Math.hypot(dx,dz);
    const loX=Math.min(ax,bx),hiX=Math.max(ax,bx),loZ=Math.min(az,bz),hiZ=Math.max(az,bz);
    if(loX<minX)minX=loX;if(hiX>maxX)maxX=hiX;if(loZ<minZ)minZ=loZ;if(hiZ>maxZ)maxZ=hiZ;
    const base=i*7;
    edges[base]=ax;edges[base+1]=az;edges[base+2]=bx;edges[base+3]=bz;
    edges[base+4]=dx;edges[base+5]=dz;edges[base+6]=length?1/length:0;
    const first=Math.floor((loZ-1e-6)/DISTRICT_STRIP),last=Math.floor((hiZ+1e-6)/DISTRICT_STRIP);
    for(let band=first;band<=last;band++){
      let list=strips.get(band);
      if(!list){list=[];strips.set(band,list);}
      list.push(base);
    }
  }
  return {minX,maxX,minZ,maxZ,edges,strips};
}

function indexedRingLocation({x,z},indexed){
  if(x<indexed.minX-1e-6||x>indexed.maxX+1e-6||z<indexed.minZ-1e-6||z>indexed.maxZ+1e-6)return -1;
  const list=indexed.strips.get(Math.floor(z/DISTRICT_STRIP));
  if(!list)return -1;
  const {edges}=indexed;
  let inside=false;
  for(let k=0;k<list.length;k++){
    const base=list[k],ax=edges[base],az=edges[base+1],bx=edges[base+2],bz=edges[base+3];
    const dx=edges[base+4],dz=edges[base+5],invLen=edges[base+6];
    if(invLen&&Math.abs(dx*(z-az)-dz*(x-ax))*invLen<1e-6&&
        x>=Math.min(ax,bx)-1e-6&&x<=Math.max(ax,bx)+1e-6&&z>=Math.min(az,bz)-1e-6&&z<=Math.max(az,bz)+1e-6)return 0;
    if((az>z)!==(bz>z)&&x<(bx-ax)*(z-az)/(bz-az)+ax)inside=!inside;
  }
  return inside?1:-1;
}

function indexedDistrictAt(position,districtIndex){
  let match=null;
  for(const {id,name,minX,maxX,minZ,maxZ,polygons} of districtIndex){
    if(position.x<minX-1e-6||position.x>maxX+1e-6||position.z<minZ-1e-6||position.z>maxZ+1e-6)continue;
    let inside=false;
    for(const {outer,holes} of polygons){
      const loc=indexedRingLocation(position,outer);
      if(!loc)return null;
      if(loc<0)continue;
      let inHole=false;
      for(const hole of holes){
        const h=indexedRingLocation(position,hole);
        if(!h)return null;
        if(h>0){inHole=true;break;}
      }
      if(!inHole)inside=true;
    }
    if(inside){
      if(match)return null;
      match={id,name};
    }
  }
  return match;
}

export function createDistrictFacadeContext({districts,waterBodies,origin}={}){
  const boundaries=(Array.isArray(districts)?districts:compileDistrictBoundaries(districts,origin))
    .filter(({name})=>DISTRICTS.has(name));
  const districtIndex=boundaries.map(({id,name,polygons})=>{
    let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    const indexedPolygons=polygons.map(({polygon,holes})=>{
      const outer=indexDistrictRing(polygon);
      if(outer.minX<minX)minX=outer.minX;if(outer.maxX>maxX)maxX=outer.maxX;
      if(outer.minZ<minZ)minZ=outer.minZ;if(outer.maxZ>maxZ)maxZ=outer.maxZ;
      return {outer,holes:holes.map(indexDistrictRing)};
    });
    return {id,name,minX,maxX,minZ,maxZ,polygons:indexedPolygons};
  });
  // Flow-profile points are [world X, elevation, world Z] along the OSM main channel.
  const points=waterBodies?.bodies?.find(body=>body.sourceKey==='relation/8727387')?.surface?.points??[];
  const riverSegments=[];
  for(let i=1;i<points.length;i++){
    const [x,,z]=points[i-1],[endX,,endZ]=points[i];
    const dx=endX-x,dz=endZ-z,lengthSq=dx*dx+dz*dz;
    if(Number.isFinite(lengthSq)&&lengthSq>0)riverSegments.push({x,z,dx,dz,lengthSq});
  }
  return {districts:boundaries,districtIndex,riverSegments};
}

export function districtSwatch({key,anchor,family,tags={},heightMeters,protected:isProtected},ctx){
  const seed=fnv1a24(key);
  const hit=anchor&&ctx?(ctx.districtIndex?indexedDistrictAt(anchor,ctx.districtIndex):districtAt(anchor,ctx.districts??[])):null;
  const district=hit?.name??null;
  if(isProtected||family==='shelter'||Object.hasOwn(tags,'building:colour')||Object.hasOwn(tags,'building:material')){
    return {district,swatch:0,seed};
  }
  const band=heightBandOf(heightMeters);
  let swatch=(band==='high'?7:band==='mid'?4:1)+(seed>>>4)%3;
  if(!district)return {district,swatch,seed};

  const hasHeight=Number.isFinite(heightMeters)&&heightMeters>0;
  const type=tags['building:part']&&tags['building:part']!=='no'?tags['building:part']:tags.building;
  const residential=family==='residential'||family==='house';
  const commercial=family==='commercial';
  if(hasHeight&&heightMeters>=24&&(commercial||family==='office')&&(ctx.riverSegments??[]).some(({x,z,dx,dz,lengthSq})=>{
    const ax=anchor.x-x,az=anchor.z-z;
    const t=Math.max(0,Math.min(1,(ax*dx+az*dz)/lengthSq));
    return (ax-t*dx)**2+(az-t*dz)**2<=900**2;
  })){
    swatch=12;
  }else if(CAMPUS_TYPES.has(type)||(district==='岳麓区'&&family==='civic')){
    swatch=13;
  }else if(OLD_TOWN.has(district)&&hasHeight&&heightMeters<24&&(residential||commercial)){
    swatch=10+(seed&1);
  }else if(RESIDENTIAL_INDUSTRIAL.has(district)){
    if(family==='industrial')swatch=15;
    else if(residential)swatch=14;
  }
  return {district,swatch,seed};
}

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
  let x=((seed>>>0)^Math.imul(bay|0,FACADE_HASH.bay)^Math.imul(floor|0,FACADE_HASH.floor)^(salt>>>0))>>>0;
  x=(x^(x>>>16))>>>0;
  x=Math.imul(x,FACADE_HASH.mix1)>>>0;
  x=(x^(x>>>15))>>>0;
  x=Math.imul(x,FACADE_HASH.mix2)>>>0;
  x=(x^(x>>>16))>>>0;
  return x>>>0;
}

export function windowHash(seed,bay,floor,salt=0){
  return (windowHashBits(seed,bay,floor,salt)>>>8)/FACADE_HASH.scale;
}

export function windowOccupancyFor(nightClass,isGround){
  if(nightClass===FACADE_NIGHT_CLASS.SHELTER)return 0;
  if(nightClass===FACADE_NIGHT_CLASS.INDUSTRIAL)return FACADE_NIGHT_OCCUPANCY.industrial;
  if(isGround){
    return (nightClass===FACADE_NIGHT_CLASS.COMMERCIAL||nightClass===FACADE_NIGHT_CLASS.COMMERCIAL_OFFICE||nightClass===FACADE_NIGHT_CLASS.WUYI_SKYLINE)
      ?FACADE_NIGHT_OCCUPANCY.commercialGround
      :FACADE_NIGHT_OCCUPANCY.ordinaryGround;
  }
  return (nightClass===FACADE_NIGHT_CLASS.OFFICE||nightClass===FACADE_NIGHT_CLASS.COMMERCIAL_OFFICE||nightClass===FACADE_NIGHT_CLASS.WUYI_SKYLINE)
    ?FACADE_NIGHT_OCCUPANCY.officeUpper
    :FACADE_NIGHT_OCCUPANCY.domesticUpper;
}

function smoothstepAscending(edge0,edge1,x){
  const t=Math.max(0,Math.min(1,(x-edge0)/(edge1-edge0)));
  return t*t*(3-2*t);
}

export const FACADE_CONTACT_AO = Object.freeze({
  low:Object.freeze({depth:.35, strength:.10, trim:.55}),
  medium:Object.freeze({depth:.55, strength:.14, trim:1}),
  high:Object.freeze({depth:.70, strength:.17, trim:1.20}),
});

// A zero attribute disables contact shading. The bias preserves signed
// distances on walls that cross the terrain before reaching the visible seam.
export const FACADE_CONTACT_BIAS = 64;

export function facadeContactDarkening(encodedHeight,quality) {
  const {depth,strength}=FACADE_CONTACT_AO[quality];
  return encodedHeight>0
    ? strength*(1-smoothstepAscending(0,depth,encodedHeight-FACADE_CONTACT_BIAS))
    : 0;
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
  const d=FACADE_DETAIL;
  if(randTemp<d.warmStart[0]){
    start=d.warmStart[1]+d.warmStart[2]*randOnset;
    colour=d.legacyWarm;
    tone='warm';
  }else if(randTemp<d.neutralStart[0]){
    start=d.neutralStart[1]+d.neutralStart[2]*randOnset;
    colour=d.legacyNeutral;
    tone='neutral';
  }else{
    start=d.coolStart[0]+d.coolStart[1]*randOnset;
    colour=d.legacyCool;
    tone='cool';
  }
  const onset=smoothstepAscending(start,start+d.legacyRamp[0],cityNightGlow);
  const gain=d.legacyGain[isGround?0:1];
  const intensity=onset*cityNightGlow*gain;
  return {lit:intensity>0,intensity,colour:[...colour],tone,onset,start};
}

const fract=x=>x-Math.floor(x);
const mix=(a,b,t)=>a+(b-a)*t;
const clamp01=x=>Math.min(1,Math.max(0,x));
const ramp=([a,b],x)=>smoothstepAscending(a,b,x);
const band=([a,b,c,d],x)=>smoothstepAscending(a,b,x)*(1-smoothstepAscending(c,d,x));
const seam=(phase,width)=>1-smoothstepAscending(0,width,Math.abs(fract(phase+0.5)-0.5));

function districtWallRelief(swatch,u,v,fw){
  let pattern,frequency;
  if(swatch<=11){
    const course=v*12;
    pattern=Math.max(seam(u*4+0.5*(Math.floor(course)&1),0.09),seam(course,0.14));
    frequency=[4,12];
  }else if(swatch===12){
    pattern=seam(u*2-0.5,0.10);
    frequency=[2,0];
  }else if(swatch===13){
    pattern=seam(v*3,0.12);
    frequency=[0,3];
  }else if(swatch===14){
    pattern=Math.max(seam(fract(v)-0.12,0.06),seam(fract(v)-0.86,0.06));
    frequency=[0,1];
  }else{
    pattern=seam(u*8,0.23);
    frequency=[8,0];
  }
  return pattern*(1-ramp(FACADE_DETAIL.fade,Math.max(fw[0]*frequency[0],fw[1]*frequency[1])));
}

// Inputs mirror the interpolated UV, derivatives and flat attributes of one fragment.
export function evaluateFacadeDetail({
  u=0,v=0,fw=[0,0],bays=-1,tileZone=1,metadata=null,officeMarker=0,roofMarker=0,roofSwatch=0,
  frameAlpha=0,glassAlpha=0,cityNightGlow:g=0,nightStrength=1,emissiveLuma=null,
}={}){
  const d=FACADE_DETAIL,c=FACADE_NIGHT_CLASS,s=FACADE_WINDOW_SALTS;
  const D=1-ramp(d.fade,Math.max(...fw)),z=fract(v);
  const x=bays>=0&&(u<0||u>bays)?0:fract(u),y=z;
  const result={wall:1,frame:1,glass:[1,1,1],roof:1,storefront:1,signMix:0,signRgb:null,emissive:[0,0,0]};
  if(roofMarker<0&&roofSwatch>=10){
    result.roof=1-0.06*seam(u*4,0.12)*(1-ramp(d.fade,fw[0]*4));
  }else if(roofMarker<0){
    const qx=fract(u/4),qy=fract(v/4);
    const light=band(d.roofLightX,qx)*band(d.roofLightY,qy);
    const dark=band(d.roofDarkX,qx)*band(d.roofDarkY,qy);
    result.roof=1+D*(d.roofDepth[0]*light-d.roofDepth[1]*dark);
  }
  if(!metadata||roofMarker<0)return result;
  const {wallSeed,nightClass,swatch,topFloorCount,hasGroundFloor,unsplitGround}=metadata;
  const ground=unsplitGround?hasGroundFloor&&v>=0&&v<1:tileZone===0;
  const splitUpper=!unsplitGround&&tileZone===1;
  const allowed=(bays>0&&u>=0&&u<bays)||(bays<-0.5&&unsplitGround);
  const skyline=nightClass===c.WUYI_SKYLINE;
  const commercialClass=nightClass===c.COMMERCIAL||nightClass===c.COMMERCIAL_OFFICE||skyline;
  const shop=swatch>0&&allowed&&ground&&commercialClass;
  const isPodiumUpper=hasGroundFloor&&(unsplitGround?(v>=1&&v<2&&topFloorCount>=3):(splitUpper&&v>=0&&v<1&&topFloorCount>=2));
  const podiumShop=swatch>0&&allowed&&isPodiumUpper&&commercialClass;
  const fascia=shop?band(d.fascia,z):0;
  if(swatch>0&&allowed){
    const F=clamp01(frameAlpha),L=F*band(d.lintel,y),W=F*band(d.sill,y);
    result.wall=1-D*(d.wallDepth[0]*L+d.wallDepth[1]*W);
    result.frame=1-D*(d.frameDepth[0]+d.frameDepth[1]*L-d.frameDepth[2]*W);
    if(swatch===10||swatch===11){
      result.wall*=1-0.12*D*L;
      result.frame*=1+D*(0.23*W-0.22*L);
    }
    result.glass=d.glassLow.map((value,i)=>mix(1,mix(value,d.glassHigh[i],ramp(d.glassRamp,y)),D));
  }
  if(swatch>=10){
    const relief=1-0.06*districtWallRelief(swatch,u,v,fw);
    result.wall*=relief;
    if(swatch===12){
      result.frame*=relief;
      result.glass=result.glass.map(value=>value*relief);
    }
  }
  if(shop){
    result.signRgb=FACADE_SIGN_COLORS[Math.floor(windowHash(wallSeed,0,0,s.sign)*FACADE_SIGN_COLORS.length)];
    result.storefront=1-D*(d.storefront[0]*band(d.awning,z)+d.storefront[1]*(1-ramp(d.pier,Math.min(x,1-x)))*(1-fascia));
    result.signMix=d.storefront[2]*D*fascia;
  }
  if(!(g>0&&nightStrength>0)||nightClass===c.SHELTER)return result;

  const add=(rgb,intensity)=>rgb.forEach((channel,i)=>{result.emissive[i]+=channel*intensity*nightStrength;});
  if(allowed&&glassAlpha>0.01){
    const bay=Math.floor(u),floor=Math.floor(v)+(splitUpper&&hasGroundFloor?1:0);
    const vis=D*[x,y].reduce((value,uv,i)=>value*smoothstepAscending(0,
      Math.min(d.windowEdge[2],Math.max(d.windowEdge[1],fw[i]*d.windowEdge[0])),Math.min(uv,1-uv)),1);
    const legacy=evaluateWindowLight(wallSeed,bay,floor,{nightClass,isGround:ground,cityNightGlow:g});
    const on=windowHash(wallSeed,bay,floor,s.enabled);
    let rgb=legacy.colour,intensity=legacy.intensity,accent=0;
    if(shop){
      rgb=d.warm;
      const gain=on<FACADE_NIGHT_OCCUPANCY.commercialGround
        ?mix(d.shopVariation[0],1,windowHash(wallSeed,bay,floor,s.onset)):d.shopVariation[1];
      intensity=gain*d.shopGain[0]*mix(1,d.shopGain[1],ramp(d.shopHeight,y))*ramp(d.shopRamp,g)*g;
    }else if(podiumShop){
      rgb=d.podiumWarm;
      const gain=on<d.podiumOccupancy[0]
        ?mix(d.podiumVariation[0],1,windowHash(wallSeed,bay,floor,s.onset)):d.podiumVariation[1];
      intensity=gain*d.podiumGain[0]*mix(1,d.podiumGain[1],ramp(d.shopHeight,y))*ramp(d.podiumRamp,g)*g;
    }else if(swatch>0&&!ground&&isOfficeFacade(nightClass)&&officeMarker<0){
      const seed=(-officeMarker-1)&FACADE_OFFICE_SEED_MASK;
      const start=d.officeOnset[0]+d.officeOnset[1]*windowHash(seed,0,floor,s.officeOnset);
      rgb=skyline?(windowHash(wallSeed,bay,floor,s.temperature)<d.skylineVariation[1]?d.skylineAmber:d.skylineCyan):d.officeRgb;
      const office=skyline?d.skylineOffice:d.office;
    const workspace=skyline?windowHash(wallSeed,Math.floor(bay/3),floor,s.enabled):on;
    intensity=windowHash(seed,0,floor,s.officeFloor)<office[0]&&workspace<office[1]
        ?office[2]*smoothstepAscending(start,start+d.officeOnset[2],g)*g:0;
      if(skyline)intensity*=mix(d.skylineVariation[0],1,windowHash(wallSeed,bay,floor,s.onset));
    }else if(swatch>0&&nightClass===c.CIVIC){
      rgb=d.civicRgb;
      intensity=on<windowOccupancyFor(nightClass,ground)?d.civicGain[0]*mix(d.civicGain[1],1,band(d.civicHeight,y))*ramp(d.civicRamp,g)*g:0;
    }else if(swatch>0&&nightClass===c.INDUSTRIAL){
      rgb=d.industrialRgb;
      intensity=on<FACADE_NIGHT_OCCUPANCY.industrial?d.industrialGain[0]*mix(d.industrialGain[1],1,ramp(d.industrialHeight,y))*ramp(d.industrialRamp,g)*g:0;
    }else if(swatch>0&&nightClass===c.DOMESTIC){
      rgb=rgb.map((channel,i)=>mix(channel,d.warm[i],d.domesticGain[1]));
      intensity*=mix(d.domesticGain[0],1,ramp(d.domesticRamp,y));
      if(legacy.lit&&windowHash(wallSeed,bay,floor,s.temperature)<d.accentGain[0]){
        accent=d.accentGain[1]*band(d.accent,y)*legacy.onset*g;
      }
    }else if(emissiveLuma!=null){
      intensity*=mix(...d.emissiveMapGain,clamp01(emissiveLuma));
    }
    add(rgb,intensity*glassAlpha*vis);
    add(d.warm,accent*glassAlpha*vis);
  }
  if(shop){
    const sign=FACADE_SIGN_EMISSION[FACADE_SIGN_COLORS.indexOf(result.signRgb)];
    add(d.signWarm.map((c,i)=>mix(c,sign[i],d.signGain[1])),
      d.signGain[0]*g*ramp(d.signRamp,g)*D*fascia*band(d.signInset,x)*(skyline?d.skylineFascia[0]:1));
  }
  const nearTop=unsplitGround||splitUpper||(tileZone===0&&topFloorCount===1);
  const crown=skyline?d.skylineCrown:d.crown;
  if(swatch>0&&isOfficeFacade(nightClass)&&officeMarker<0&&((-officeMarker-1)&FACADE_CROWN_BIT)
      &&nearTop&&topFloorCount+(splitUpper&&hasGroundFloor?1:0)>=crown[0]){
    const distance=topFloorCount-v;
    const rim=skyline?band(d.skylineRim,distance)+.45*band(d.skylineSecondary,distance):band(d.crownRim,distance);
    add(d.crownRgb,crown[1]*g*ramp(skyline?d.skylineRamp:d.crownRamp,g)*rim*(1-ramp(skyline?d.skylineFade:d.crownFade,fw[1])));
  }
  if(swatch>0)result.emissive=result.emissive.map(value=>Math.min(d.emissionCap[0],value*(swatch===12?0.85:1)));
  return result;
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

export function resolveFacadeLook(building,asset,dimensions=null,{facadeRows=FACADE_ATLAS.rows,facadeVariants=null,facadeReferences=null,fallbackProfileIndex=null,districtContext=null}={}){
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

  const assetProfileIndex=asset?.profile?.index??0;
  const requestedProfileIndex=Number.isInteger(fallbackProfileIndex)?fallbackProfileIndex:assetProfileIndex;
  const fitsStreet=idx=>facadeProfileFitsHistoricStreet(idx,building,asset);
  const baseProfileIndex=fitsStreet(requestedProfileIndex)?requestedProfileIndex:fitsStreet(assetProfileIndex)?assetProfileIndex:0;
  const rows=Number.isInteger(facadeRows)&&facadeRows>0?facadeRows:FACADE_ATLAS.rows;
  const totalTiles=FACADE_ATLAS.columns*rows;
  const isExternalAtlas=rows===12;
  const isProceduralAtlas=rows===FACADE_ATLAS.rows;
  const manifestInfo=collectManifestProfiles(facadeVariants);

  const heightMeters=extractHeight(building,asset,dimensions);
  const band=heightBandOf(heightMeters);
  const grounded=(dimensions?.facadeMinHeightMeters??dimensions?.minHeightMeters??0)<=1e-6;
  const family=asset?.family??'unknown';

  let anchor=null;
  const sourceRing=(building?.sourceFootprint??footprint)?.polygon;
  if(sourceRing?.length){
    let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
    for(const [x,z] of sourceRing){
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);
      minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
    }
    anchor={x:(minX+maxX)/2,z:(minZ+maxZ)/2};
  }
  const {district,swatch,seed}=districtSwatch({key:buildingKey,anchor,family,tags,heightMeters,protected:isProtected},districtContext);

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
        const commEntries=(manifestInfo.byFamily.commercial??[]).filter(e=>fitsStreet(e.profileIndex));
        const bandMatched=commEntries.filter(e=>e.heightBand===band||e.heightBand==='any');
        const pool=bandMatched.length>0?bandMatched:commEntries;
        commercialPool=pool.map(e=>e.profileIndex).filter(idx=>isProfileValid(idx,totalTiles,facadeReferences));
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
  if(building?.assetSource?.key==='relation/20950760'&&!isProtected&&isProfileValid(23,totalTiles,facadeReferences)){
    profileIndex=23;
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
  const commercialUse=family==='commercial'||family==='office';
  const centralBlock=anchor&&Math.hypot(anchor.x-CENTRAL_COURT.x,anchor.z-CENTRAL_COURT.z)<(commercialUse?500:430);
  if(!isProtected&&grounded&&(
    (heightMeters>=48&&commercialUse)||
    (centralBlock&&heightMeters>=24&&(commercialUse||pickedCommercialForUnknown||(family==='unknown'&&band==='high')))
  )){
    nightClass=FACADE_NIGHT_CLASS.WUYI_SKYLINE;
  }

  const sourceTags=building?.assetSource?.tags;
  const conflictingUse=['building','building:part','height','building:levels','roof:shape'].some(key=>
    building?.tags?.[key]!=null&&sourceTags?.[key]!=null&&String(building.tags[key])!==String(sourceTags[key]));
  const authoredFacade=isProtected||roofProtected||HISTORIC_FACADE_SITES.has(profileIndex)||
    building?.facadeOverride||building?.protected||building?.sourceConflict||building?.assetSource?.conflict||
    (tags.historic&&tags.historic!=='no')||(tags.heritage&&tags.heritage!=='no')||
    (tags['heritage:operator']&&tags['heritage:operator']!=='no')||tags.protection_title||
    conflictingUse||dimensions?.verticalWarnings?.some(w=>/not-below|conflict/.test(w));
  return {
    version:FACADE_LOOK_VERSION,
    visualRecipe:authoredFacade?null:sharedFacadeRecipe(family),
    profileIndex,
    ...(districtContext?{district}:{}),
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

export function nightClassToLifeFamily(nightClass){
  const c=FACADE_NIGHT_CLASS;
  if(nightClass===c.COMMERCIAL)return 'commercial';
  if(nightClass===c.OFFICE||nightClass===c.COMMERCIAL_OFFICE||nightClass===c.WUYI_SKYLINE)return 'office';
  return 'residential';
}

export function evaluateFacadeWindowLife(options={}){
  const opts=options&&typeof options==='object'?options:{};
  const family=opts.family??nightClassToLifeFamily(opts.nightClass);
  const id=opts.buildingId??opts.buildingKey??'anonymous-facade';
  const vignette=sampleWindowLifeVignette(id,{
    family,
    hour:opts.hour,
    floorIndex:opts.floorIndex,
    bayIndex:opts.bayIndex,
    totalFloors:opts.totalFloors,
    heightMeters:opts.heightMeters,
    isLandmark:opts.isLandmark,
    rooftopShow:opts.rooftopShow,
  });
  return {
    ...vignette,
    rooftopProgram:sampleRooftopLightProgram(id,{
      family,
      hour:opts.hour,
      heightMeters:opts.heightMeters,
      isLandmark:opts.isLandmark,
      enabled:opts.rooftopShow,
    }),
  };
}
