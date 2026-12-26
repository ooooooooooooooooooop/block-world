import { blendPreset } from './time-of-day.mjs';
import * as THREE from 'three';
import {regionShape,regionContains} from './surface-openings.mjs';
import {boxSurfaceUV,surfacePixels} from './pixel-surfaces.mjs';
import {createCityMaterial} from './city-materials.mjs';
import {levelElevation,levelReference} from './building-levels.mjs';
import {walkSolid,walkSurface} from './walk-spaces.mjs';
import {createCirculation,renderCirculation} from './circulation.mjs';
import {curvedRoofGeometry,gablePanelGeometry,gableRidgeGeometry,graphSlabGeometry,roofProfileSections,roofSlabFromCap} from './heritage-roofs.mjs';
import {heritageSitesForEntry,heritageBindingForPoi,HERITAGE_SOURCE_KEYS} from './heritage-sites.mjs';
import {heritagePrecinct,resolveHeritageTerrainPort,precinctLocal,pathDistance} from './heritage-precinct.mjs';
import {conformGroundGeometry,terrainFootprintRange,terrainEdgeCuts} from './city-surfaces.mjs';
import {fontStack} from './typography.mjs';
import {createSceneSignTexture} from './scene-signs.mjs';
import {assembleSourceArchitecture,assembleSourceArchitectureSteps} from './source-architecture.mjs';
import {compoundGroundCuts} from './scenic-compounds.mjs';
import {assembleOrangeSouthTip,isOrangeSouthTip,orangeSouthTipPrecinct} from './orange-south-tip.mjs';
import {assembleOrangeMidNorth,isOrangeMidNorth,orangeMidNorthPrecinct,ORANGE_STELE_KEY} from './orange-mid-north.mjs';
import {assembleOrangeTipLocality,isOrangeTipLocality} from './orange-tip-locality.mjs';

export const HERITAGE_COMPONENT_PROFILE=Object.freeze({id:'heritage-components-v2',roofThickness:.18,roofSegments:12,radialSegments:6,curvePower:1.65,cornerPower:3.5,columnScale:1,beamDepth:.28,bracketSteps:3});
export const HERITAGE_ASSEMBLY_VERSION='heritage-source-r117';
const rectangle=(u,v)=>[[-u,-v],[u,-v],[u,v],[-u,v]];
const round=(x,z,r,sides=8)=>Array.from({length:sides},(_,i)=>[x+Math.cos(i*Math.PI*2/sides)*r,z+Math.sin(i*Math.PI*2/sides)*r]);

const LIGHTING = Object.freeze({
 eave: {color:0xffc477, day:0, sunset:.07, night:.23, estimated:true},
 window: {color:0xffd895, day:0, sunset:.09, night:.32, estimated:true},
 paper: {color:0xffbd68, day:0, sunset:.32, night:1.05, estimated:true},
 porch: {color:0xffce8c, day:0, sunset:.04, night:.13, estimated:true},
});
function weightRoofUnderside(geometry){
 const {normal}=geometry.attributes;
 const weights=new Float32Array(normal.count);
 // The graph slab gives the underside downward normals and its rim vertical faces.
 for(let i=0;i<normal.count;i++)weights[i]=normal.getY(i)<0?1:0;
 geometry.setAttribute('heritageLightWeight',new THREE.BufferAttribute(weights,1));
}

const WEIGHTED_COMPOUND_LIGHTING={roof:'eave',window:'window',weightRoofUnderside};
const WEIGHTED_EAVE_LIGHTING={roof:'eave',weightRoofUnderside};
const COMPOUND_LIGHTING = new Map([
 ['academy-axis',{roof:'eave',window:'window'}],
 ['taiping-historic-street',{window:'paper'}],
 ['academy-library',{roof:'eave',window:'window'}],
 ['academy-dacheng',{roof:'eave',window:'window'}],
 ['academy-hexi',{roof:'eave'}],
 ['kaifu-temple',WEIGHTED_COMPOUND_LIGHTING],
 ['isle-gongji',WEIGHTED_COMPOUND_LIGHTING],
 ['isle-jiangshen',WEIGHTED_COMPOUND_LIGHTING],
 ['yanghu-egret-tower',WEIGHTED_COMPOUND_LIGHTING],
 ['houhu-t-art',WEIGHTED_COMPOUND_LIGHTING],
 ['taohualing-north-precinct',WEIGHTED_COMPOUND_LIGHTING],
 ['qiatongxue-square',WEIGHTED_EAVE_LIGHTING],
 ['huangxing-central-square',WEIGHTED_EAVE_LIGHTING],
 ['meixi-ocean-park',WEIGHTED_EAVE_LIGHTING],
 ['botanical-tianjiyuan',{glassShells:[0,1]}],
 ['hunan-geological-museum',{glassShells:[1,3]}],
]);

export function createHeritageKit({surfaces=null,createMaterial=createCityMaterial,profile:overrides={},signs=true}={}){
 const profile={...HERITAGE_COMPONENT_PROFILE,...overrides},pool=new Map(),textures=[];
 const finishes=new Map();
 function surfaceFinish(kind){
  if(!finishes.has(kind)){
   const {data,size}=surfacePixels(kind);
   for(let i=0;i<data.length;i+=4){
    const grain=(data[i]+data[i+1]+data[i+2])/3;
    const tone=kind==='wood'?177+(grain-130)*.55:218+(grain-180)*.45;
    data[i]=data[i+1]=data[i+2]=tone;
   }
   const map=new THREE.DataTexture(data,size,size);
   map.name='heritage-'+kind+'-finish';
   map.wrapS=map.wrapT=THREE.RepeatWrapping;
   map.magFilter=THREE.LinearFilter;map.minFilter=THREE.NearestMipmapLinearFilter; // 粗糙度/凹凸贴图过滤优化
   map.generateMipmaps=true;map.needsUpdate=true;
   textures.push(map);
   finishes.set(kind,{roughness:kind==='wood'?.85:.98,roughnessMap:map,bumpMap:map,bumpScale:kind==='wood'?.025:.045});
  }
  return finishes.get(kind);
 }
 if(!(profile.roofThickness>0&&profile.columnScale>0&&profile.beamDepth>0&&Number.isInteger(profile.roofSegments)&&profile.roofSegments>0&&Number.isInteger(profile.bracketSteps)&&profile.bracketSteps>0))throw new RangeError('Invalid heritage component profile');
 let timeMode='day',lightingSample=null;
 function setTime(mode){
  if(!['day','sunset','night'].includes(mode))return;
  timeMode=mode;lightingSample=null;
  for(const m of pool.values())if(m.userData.heritageLighting)m.emissiveIntensity=m.userData.heritageLighting[mode];
 }
 function setLightingSample(sample){
  lightingSample=sample;timeMode=sample.time;
  for(const m of pool.values()){
   const light=m.userData.heritageLighting;
   if(light)m.emissiveIntensity=blendPreset(light,sample);
  }
 }
 function material(site,role,lightingRole=null){
  const light=lightingRole===null?null:LIGHTING[lightingRole==='glass'?'window':lightingRole];
  const key=JSON.stringify([site.id,role,lightingRole]);if(pool.has(key))return pool.get(key);
  const colours={roof:site.shape==='open-double-pyramid'?0x498b72:0x63716f,wood:0xa14c3c,soffit:0xb9c6bc,stone:0xe5dfcd,masonry:0xe5dfcd,floor:0xffffff,wall:0xc6b398,dark:0x392f29,window:0x51443a,gold:0xc8a14f,lattice:0xb8c2b9,...site.appearance?.palette},texture={roof:'roof-tile',ochreRoof:'roof-tile',rodRoof:'roof-rod',stone:'stone',shaft:'stone',masonry:'revetment',floor:'paving',wood:'wood',soffit:'soffit',brick:'brick',grass:'grass',sand:'sand'}[role];
  const finish=surfaces&&['wood','stone','revetment'].includes(texture)?surfaceFinish(texture):null;
  const m=role==='section-cap'?new THREE.MeshBasicMaterial({visible:false}):createMaterial(colours[role],{...(texture&&surfaces?{map:surfaces.texture(texture)}:{}),...finish,...(site.materialOptions?.[role]??{}),...(light?{emissive:light.color,emissiveIntensity:lightingSample?blendPreset(light,lightingSample):light[timeMode]}:{}),...(site.photo?{colourSource:{state:'reference-estimate',source:site.photo,observedAt:'2026-10-26'}}:{})});m.userData.worldShared=true;
  if(light)m.userData.heritageLighting={...light,role:lightingRole};
  if(lightingRole==='paper'||lightingRole==='glass'||(site.id==='dufu-pavilion'&&lightingRole==='window')||
     (lightingRole==='eave'&&COMPOUND_LIGHTING.get(site.id)?.weightRoofUnderside)){
   m.userData.heritageLighting.vertexWeighted=true;
   m.userData.renderPageBatchable=true;
   m.customProgramCacheKey=()=> 'heritage-weighted-lighting-v1';
   m.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader
     .replace('#include <common>','#include <common>\nattribute float heritageLightWeight;\nvarying float vHeritageLightWeight;')
     .replace('#include <begin_vertex>','#include <begin_vertex>\nvHeritageLightWeight = heritageLightWeight;');
    shader.fragmentShader=shader.fragmentShader
     .replace('#include <common>','#include <common>\nvarying float vHeritageLightWeight;')
     .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vHeritageLightWeight;');
   };
  }
  pool.set(key,m);return m;
 }
 const HERITAGE_SMALL_SHADOW_NAME = /(?:^|:)(?:sign|lantern|bracket|finial|cap|bar\d*|rail|post\d*|sill)(?:[-:\d]|$)/i;
 const heritageSizeVec = new THREE.Vector3();
 function optimizeHeritageGroup(root) {
  if (!root?.traverse) return;
  root.traverse((obj) => {
   if (!obj.isMesh || !obj.castShadow) return;
   const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
   const allBasicOrHidden = mats.length > 0 && mats.every((mat) => !mat || mat.isMeshBasicMaterial || mat.visible === false || mat.transparent);
   if (allBasicOrHidden) {
    obj.castShadow = false;
    return;
   }
   const sx = Math.abs(obj.scale?.x ?? 1);
   const sy = Math.abs(obj.scale?.y ?? 1);
   const sz = Math.abs(obj.scale?.z ?? 1);
   if (HERITAGE_SMALL_SHADOW_NAME.test(obj.name || '')) {
    const g = obj.geometry;
    const triCount = g ? (g.index ? g.index.count : (g.attributes?.position?.count ?? 0)) / 3 : 0;
    if (triCount <= 36) {
     if (g && !g.boundingBox) g.computeBoundingBox();
     if (!g?.boundingBox || (g.boundingBox.getSize(heritageSizeVec), Math.max(heritageSizeVec.x * sx, heritageSizeVec.y * sy, heritageSizeVec.z * sz) < 2.0)) {
      obj.castShadow = false;
      return;
     }
    }
   }
   const g = obj.geometry;
   if (g && !obj.userData?.walkSurface) {
    const triCount = (g.index ? g.index.count : (g.attributes?.position?.count ?? 0)) / 3;
    if (triCount > 0 && triCount <= 16) {
     if (!g.boundingBox) g.computeBoundingBox();
     if (g.boundingBox) {
      g.boundingBox.getSize(heritageSizeVec);
      if (Math.max(heritageSizeVec.x * sx, heritageSizeVec.y * sy, heritageSizeVec.z * sz) < 1.1) {
       obj.castShadow = false;
      }
     }
    }
   }
  });
 }
 function assemble(site,entry,heightAt){
  if(isOrangeSouthTip(site)||isOrangeMidNorth(site)||isOrangeTipLocality(site)){
   const recipe=isOrangeTipLocality(site)?assembleOrangeTipLocality:isOrangeMidNorth(site)?assembleOrangeMidNorth:assembleOrangeSouthTip;
   const built=recipe(site,entry,{material,heightAt,version:HERITAGE_ASSEMBLY_VERSION,
    signTexture:signs&&globalThis.document?(site,text,width,height,color='#393630')=>{
    const key=JSON.stringify([site.id,text,width,height,color,fontStack()]);
    if(!pool.has(key)){
     const texture=createSceneSignTexture(text,{width,height,color});
     const m=new THREE.MeshBasicMaterial({map:texture,transparent:true,alphaTest:.35});
     m.userData.worldShared=true;textures.push(texture);pool.set(key,m);
    }
    return pool.get(key);
    }:null});
   optimizeHeritageGroup(built?.group);
   optimizeHeritageGroup(built?.gateRoot);
   return built;
  }
  if(site.shape==='source-compound'){
   const built=assembleSourceArchitecture(site,entry,{material,heightAt,profile,signs,lighting:COMPOUND_LIGHTING.get(site.id)??null});
   optimizeHeritageGroup(built?.group);
   optimizeHeritageGroup(built?.gateRoot);
   return built;
  }
  const dufu=site.id==='dufu-pavilion',aiwan=site.id==='aiwan-pavilion',wangjiang=site.objectId==='osm:way/1546045032'&&site.id.startsWith('orange-wangjiang-');
  const wangjiangMain=wangjiang&&site.sourceKeys[0]==='way/1546045032';
  const eaveLight=dufu||aiwan||wangjiangMain?'eave':wangjiang?'porch':null;
  const ceilingLight=aiwan||wangjiang&&!wangjiangMain?'porch':null;
  const windowLight=dufu||aiwan?'window':null;
  site=resolveHeritageTerrainPort(site,heightAt);
  if(dufu){
   // Keep the reconstructed stair, approach paving and terrace guard opening
   // aligned while leaving room for a full body beside the centre line.
   site={...site,precinct:null,externalPorts:site.externalPorts.map(port=>({...port,width:port.width+.4}))};
  }
  const group=new THREE.Group();group.name='heritage-'+site.id;group.position.set(site.frame.centre[0]-entry.originX,site.platform.topY,site.frame.centre[1]-entry.originZ);group.rotation.y=-Math.atan2(site.frame.u[1],site.frame.u[0]);
  const precinct=site.precinct??heritagePrecinct(site),components=[],columns=[],roofEvidence=[],enclosures=[],decks=[],toLocal=p=>precinctLocal(site.frame,p);
  const meta=(id,role)=>({id:site.id+':'+id,kind:'heritage-solid',component:role,source:site.source});
  const add=(geometry,role,id,{x=0,y=0,z=0,solid=true,profiled=false,support=false,lightingRole=null}={})=>{
   const weightedWindow=dufu&&role==='dark';
   if(weightedWindow)geometry.setAttribute('heritageLightWeight',new THREE.BufferAttribute(
    new Float32Array(geometry.attributes.position.count).fill(lightingRole==='window'?1:0),1));
   const m=material(site,role,weightedWindow?'window':lightingRole),mesh=new THREE.Mesh(geometry,m);mesh.name=site.id+':'+id;mesh.position.set(x,y,z);mesh.castShadow=mesh.receiveShadow=true;
   if(solid&&!support)walkSolid(mesh,{...meta(id,role),...(profiled?{mode:'profiled-solid'}:{})});
   if(support)walkSurface(mesh,{id:site.id+':public-floor',objectId:site.objectId,spaceId:site.id+':access',levelRef:levelReference(site.levels,'public-floor',{objectId:site.objectId,spaceId:site.id+':access',sourceVersion:HERITAGE_ASSEMBLY_VERSION,y:site.platform.topY,source:site.source}),kind:'floor',level:'public-floor',placeName:site.name,placeId:site.poiId,solid:true,source:site.source});
   group.add(mesh);components.push({id,role});return mesh;
  };
  const prism=(polygon,lo,hi,role,id,options={})=>{if(!(hi>lo))throw new RangeError('Invalid heritage prism');const g=new THREE.ExtrudeGeometry(regionShape({polygon,holes:[]},{originX:0,originZ:0}),{depth:hi-lo,bevelEnabled:false,steps:1,curveSegments:1}).rotateX(-Math.PI/2);boxSurfaceUV(g,material(site,role).map?.userData.repeatMetres??2);g.computeBoundingBox();g.translate(0,-g.boundingBox.max.y,0);return add(g,role,id,{y:hi,...options});};
  const block=(x,z,u,v,lo,hi,role,id,options={})=>{if(!(hi>lo))throw new RangeError('Invalid heritage prism');const g=new THREE.BoxGeometry(u*2,hi-lo,v*2);g.translate(x,-(hi-lo)/2,z);boxSurfaceUV(g,material(site,role).map?.userData.repeatMetres??2);g.computeBoundingBox();return add(g,role,id,{y:hi,...options});};
  const level=id=>levelElevation(site.levels,id);
  prism(site.platform.region.polygon.map(toLocal),site.platform.bottomY-site.platform.topY,0,'masonry','platform',{support:true});
  const column=(x,z,bottom,top,{stone=false,radius=.25,footOverhang=.08}={})=>{
   const id='column-'+columns.length,r=radius*profile.columnScale;
   prism(stone?rectangle(r,r).map(p=>[p[0]+x,p[1]+z]):round(x,z,r),bottom,top,stone?'stone':'wood',id);
   block(x,z,r+footOverhang,r+footOverhang,bottom,bottom+.18,'stone',id+'-foot');
   for(let i=0;i<profile.bracketSteps;i++){const spread=r+.14+i*.12;block(x,z,spread,spread,top-.48+i*.14,top-.36+i*.14,'wood',id+'-bracket-'+i);}
   columns.push({id,x,z,bottom,top,radius:r,outerStone:stone});
  };
  const beamFrame=(u,v,y,id)=>{
   block(0,-v,u+.18,.15,y-profile.beamDepth,y,'wood',id+'-south');block(0,v,u+.18,.15,y-profile.beamDepth,y,'wood',id+'-north');
   block(-u,0,.15,v+.18,y-profile.beamDepth,y,'wood',id+'-west');block(u,0,.15,v+.18,y-profile.beamDepth,y,'wood',id+'-east');
  };
  const deck=(u,v,y,id)=>{
   block(0,0,u,v,y-.22,y,'floor',id+'-floor');
   for(const [axis,side]of[['x',-1],['x',1],['z',-1],['z',1]]){
    const half=axis==='x'?u:v,fixed=(axis==='x'?v:u)*side,n=Math.ceil(2*half/1.5);
    for(let i=0;i<=n;i++){const a=-half+2*half*i/n,p=axis==='x'?[a,fixed]:[fixed,a];block(...p,.10,.10,y,y+1.0,'stone',`${id}-${axis}${side}-post${i}`);}
    for(const h of[.25,.9])block(...(axis==='x'?[0,fixed]:[fixed,0]),...(axis==='x'?[half,.07]:[.07,half]),y+h,y+h+.10,'stone',`${id}-${axis}${side}-rail${h}`);
   }decks.push({id,halfU:u,halfV:v,y,publicAccess:false});
  };
  // Each bay has its own infill and lattice; an open porch never gets a solid
  // building footprint. Lower doors remain actual gaps through the enclosure.
  function enclosure(u,v,bottom,top,{id,door=false,bays=5,sillMaterial='wall'}={}){
   const w=.17;for(const [axis,side]of[['x',-1],['x',1],['z',-1],['z',1]]){
    const half=axis==='x'?u:v,fixed=(axis==='x'?v:u)*side,span=2*half/bays;
    for(let i=0;i<bays;i++){
     const mid=-half+(i+.5)*span,opening=door&&i===Math.floor(bays/2),centre=axis==='x'?[mid,fixed]:[fixed,mid],dims=axis==='x'?[span/2,w]:[w,span/2];
     if(!opening)block(...centre,...dims,bottom,Math.min(top,bottom+.8),sillMaterial,`${id}-${axis}${side}-${i}-sill`);
     const from=opening?bottom+3:bottom+.8;
     if(from<top){
      if(site.appearance?.infill==='pale-panel'){
       const wy=Math.min(top-.35,from+.32),wh=Math.max(0,top-.38-wy),ww=span*.57;
       if(wy>from)block(...centre,...dims,from,wy,'wall',`${id}-${axis}${side}-${i}-panel-bottom`);
       if(top>wy+wh)block(...centre,...dims,wy+wh,top,'wall',`${id}-${axis}${side}-${i}-panel-top`);
       for(const edge of[-1,1]){const at=mid+edge*(span+ww)/4,p=axis==='x'?[at,fixed]:[fixed,at],d=axis==='x'?[(span-ww)/4,w]:[w,(span-ww)/4];block(...p,...d,wy,wy+wh,'wall',`${id}-${axis}${side}-${i}-pier${edge}`);}
       if(wh>0)block(...centre,...(axis==='x'?[ww/2,w]:[w,ww/2]),wy,wy+wh,'dark',`${id}-${axis}${side}-${i}-window`,{lightingRole:windowLight});
      }else block(...centre,...dims,from,top,'dark',`${id}-${axis}${side}-${i}-back`,{lightingRole:windowLight});
     }
     // Repeated bay subdivisions use one component interface at every level.
     const latticeBottom=Math.max(from,bottom+1.1);if(latticeBottom<top-.2){for(let k=0;k<5;k++){const a=mid+(k-2)*span/6,q=axis==='x'?[a,fixed+side*.19]:[fixed+side*.19,a],d=axis==='x'?[.035,.045]:[.045,.035];block(...q,...d,latticeBottom,top-.12,'wood',`${id}-${axis}${side}-${i}-bar${k}`);}for(const h of[latticeBottom,(latticeBottom+top)/2,top-.12])block(...centre,...(axis==='x'?[span/2,.21]:[.21,span/2]),h,h+.065,'wood',`${id}-${axis}${side}-${i}-rail${h}`);}
    }
   }enclosures.push({id,halfU:u,halfV:v,bottom,top,groundDoor:door});
  }
  if(site.shape.startsWith('open-')){
   const outer=site.columnSpan/2;for(const x of[-outer,outer])for(const z of[-outer,outer])column(x,z,0,level('lower-eave'),{stone:true,radius:.23});
   beamFrame(outer,outer,level('lower-eave'),'outer-tie');
   if(site.roofs.length>1){for(const x of[-1.7,1.7])for(const z of[-1.7,1.7])column(x,z,0,level('upper-eave'),{radius:.22});
    beamFrame(1.7,1.7,level('upper-eave'),'inner-tie');enclosure(1.68,1.68,level('upper-wall'),level('upper-eave'),{id:'upper-lattice',bays:3,sillMaterial:'wood'});}
  }else if(site.shape==='enclosed-hall'){
   const layout=site.hallLayout,u=site.frame.halfU-layout.columnInset,v=site.frame.halfV-layout.columnInset,n0=Math.max(3,Math.round(2*u/3.2)),n=n0%2?n0:n0+1,columnProfile={stone:true,radius:layout.columnRadius,footOverhang:layout.footOverhang};
   for(let i=0;i<=n;i++)for(const z of[-v,v])column(-u+2*u*i/n,z,0,level('lower-eave'),columnProfile);
   for(const x of[-u,u])for(let i=1;i<4;i++)column(x,-v+2*v*i/4,0,level('lower-eave'),columnProfile);
   beamFrame(u,v,level('lower-eave'),'hall-tie');
   enclosure(Math.max(1,u-1.4),Math.max(1,site.frame.halfV-layout.wallInset),0,level('lower-eave')-.2,{id:'hall-enclosure',bays:5});
   if(site.roofs.length>1){const r=site.roofs[1];enclosure(r.halfU*.75,r.halfV*.68,level('upper-wall'),level('upper-eave'),{id:'upper-hall-enclosure',bays:5});}
  }else{
   const bands=[{roof:site.roofs[0],bottom:0,top:level('lower-eave'),u:.70,v:.61},{roof:site.roofs[1],bottom:level('lower-throat'),top:level('middle-eave'),u:.78,v:.74},{roof:site.roofs[2],bottom:level('middle-throat'),top:level('upper-eave'),u:.78,v:.72}];
   bands.forEach((b,j)=>{
    const u=b.roof.halfU-1.4,v=b.roof.halfV-1.4;
    if(j>0)deck(u+.35,v+.35,b.bottom,'balcony-'+j);
    for(let i=0;i<=6;i++)for(const z of[-v,v])column(-u+2*u*i/6,z,b.bottom,b.top,{radius:.32});
    for(let i=1;i<4;i++)for(const x of[-u,u])column(x,-v+2*v*i/4,b.bottom,b.top,{radius:.32});
    beamFrame(u,v,b.top,'tie-'+j);
    if(j===0){const y=level('base-balcony');deck(u+.35,v+.35,y,'base-balcony');beamFrame(u,v,y,'base-tie');enclosure(b.roof.halfU*b.u,b.roof.halfV*b.v,0,y-.2,{id:'base-enclosure',door:true,bays:7});enclosure(b.roof.halfU*b.u,b.roof.halfV*b.v,y,b.top-.35,{id:'enclosure-'+j,bays:7});}
    else enclosure(b.roof.halfU*b.u,b.roof.halfV*b.v,b.bottom,b.top-.35,{id:'enclosure-'+j,bays:5});
   });
  }
  for(const r of site.roofs){
   const y=level(r.from),top=level(r.to),rise=top-y,c=r.centre??[0,0],sections=roofProfileSections(r,y,top,profile);
   if(r.gable){const shoulder=y+rise*.36;for(const side of[-1,1])add(gablePanelGeometry({along:side*r.innerU,halfV:r.halfV*.66,shoulderY:shoulder,ridgeY:top-.55}),'dark',r.id+'-gable-'+side,{x:c[0],z:c[1],profiled:true});}
   const mesh=add(curvedRoofGeometry(sections,{segments:profile.roofSegments,cornerPower:profile.cornerPower,thickness:profile.roofThickness,repeatMetres:material(site,'roof').map?.userData.repeatMetres??4,undersideRepeatMetres:material(site,'soffit').map?.userData.repeatMetres??2,materialFaces:true}),'roof',r.id+'-roof',{x:c[0],z:c[1],profiled:true});
   mesh.material=[material(site,'roof'),material(site,'soffit',eaveLight)];
   const supports=columns.filter(p=>Math.abs(p.top-y)<1e-6);
   if(site.appearance?.ceiling&&supports.length){const u=Math.max(...supports.map(p=>Math.abs(p.x)+p.radius)),v=Math.max(...supports.map(p=>Math.abs(p.z)+p.radius));block(0,0,u,v,y-.24,y-.12,'soffit',r.id+'-ceiling',{lightingRole:ceilingLight});}
   roofEvidence.push({id:r.id,sourceKey:r.sourceKey??null,halfU:r.halfU,halfV:r.halfV,from:r.from,to:r.to,lowerY:y,topY:top,thickness:profile.roofThickness,sections,vertices:mesh.geometry.attributes.position.count});
   // A physical ridge/finial is shared structure, not an extra roof tier.
   if(r.innerV===0&&r.innerU===0)prism(round(c[0],c[1],.10),top-.25,top,'roof',r.id+'-finial');
   else if(r.gable)add(gableRidgeGeometry(r.innerU,top),'roof',r.id+'-ridge',{x:c[0],z:c[1],profiled:true});
  }
  const sign=(side)=>{
   const y=site.shape==='enclosed-hall'||site.shape==='open-single-pyramid'?level('lower-eave')-1.2:site.shape==='open-double-pyramid'?level('upper-wall')+.4:level('middle-throat')+.9,u=site.shape==='enclosed-hall'?Math.min(2.4,site.frame.halfU*.5):site.shape.startsWith('open-')?1.58:site.roofs[2].halfU*.65;
   const axis=site.appearance?.frontAxis??'v',supportFace=Math.max(0,...columns.filter(c=>c.bottom<=y+.8&&c.top>=y).map(c=>Math.abs(axis==='u'?c.x:c.z)+c.radius),...enclosures.filter(c=>c.bottom<=y+.8&&c.top>=y).map(c=>(axis==='u'?c.halfU:c.halfV)+.21)),v=supportFace+.12+.025;
   const plate=axis==='u'?block(side*v,0,.12,u,y,y+.8,'wood','sign-'+side):block(0,side*v,u,.12,y,y+.8,'wood','sign-'+side);if(!signs||!globalThis.document)return;
   const key=JSON.stringify([site.id,site.name,2*u,.8,fontStack()]);let m=pool.get(key);
   if(!m){const texture=createSceneSignTexture(site.name,{width:2*u,height:.8,background:'#7d342b',padding:.1,color:'#e4c777',weight:600,maxHeight:.7});textures.push(texture);m=createMaterial(0xffffff,{map:texture});m.userData.worldShared=true;m.userData.sign={...texture.userData.sign};pool.set(key,m);}
   const face=new THREE.Mesh(new THREE.PlaneGeometry(2*u,.8),m);face.name=site.id+':sign-face-'+side;face.position.set(axis==='u'?side*(v+.125):0,y+.4,axis==='v'?side*(v+.125):0);face.rotation.y=axis==='u'?side*Math.PI/2:side===1?0:Math.PI;face.userData.signMount={axis,supportFace,boardBack:v-.12,gap:.025};group.add(face);plate.userData.sharedFont=true;
  };if(site.signLabel!==null){sign(-1);sign(1);}

  // Outdoor endpoint uses the real terrain. Named public-floor elevation drives
  // the other end, treads, railings, routes and support through circulation.mjs.
  const portU=site.shape==='enclosed-three-eaves'?(site.roofs[0].halfU-1.4)/6:0,compiledPort=precinct.ports[0],port={from:toLocal(compiledPort.from),to:toLocal(compiledPort.to)};
  const path=site.publicPath,routePoints=path.axis==='x'?[[-path.halfLength,path.offset],[path.halfLength,path.offset]]:[];
  const point=(p,outdoor=false)=>({...site.worldPoint(...p),level:'public-floor',...(outdoor?{bind:'outdoor-ground'}:{})});
  const route={id:site.id+':public-route',width:path.width,points:routePoints.map(p=>point(p))};
  const from=point(port.from,true),to=point(port.to),rise=site.platform.topY-heightAt(from.x,from.z);
  const galleryEvidence=[];
  const beam=(a,b,width,lo,hi,role,id,options={})=>{const dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz),nx=-dz/len*width/2,nz=dx/len*width/2;return prism([[a[0]+nx,a[1]+nz],[b[0]+nx,b[1]+nz],[b[0]-nx,b[1]-nz],[a[0]-nx,a[1]-nz]],lo,hi,role,id,options);};
  for(const annex of site.annexes??[]){
   const poly=annex.polygon.map(toLocal),routeLocal=annex.path.map(toLocal),terrain=terrainFootprintRange({polygon:annex.polygon,holes:[]},entry,heightAt);
   prism(poly,Math.min(-.25,terrain.minY-site.platform.topY-.06),0,'masonry',annex.id+'-platform',{support:true});
   // Reuse the common triangle/grid conformer to sample a real thin roof cap,
   // clipped to the exact concave source outline; a roof never fills its room.
   const minX=Math.floor(Math.min(...poly.map(p=>p[0])))-1,minZ=Math.floor(Math.min(...poly.map(p=>p[1])))-1,size=Math.ceil(Math.max(...poly.map(p=>p[0]-minX),...poly.map(p=>p[1]-minZ)))+1,virtual={originX:minX,originZ:minZ,terrain:{size,resolution:size+1}};
   const flat=new THREE.ShapeGeometry(regionShape({polygon:poly.map(p=>[p[0]-minX,p[1]-minZ]),holes:[]})).rotateX(-Math.PI/2),cap=conformGroundGeometry(flat,virtual,(_,x,z)=>annex.roof.eave+annex.roof.rise*Math.max(0,1-pathDistance(routeLocal,x,z)/annex.roof.halfSpan)**1.35,0);
   cap.translate(minX,0,minZ);const capVertices=cap.attributes.position.count;
   const roof=add(roofSlabFromCap(cap,{thickness:profile.roofThickness,repeatMetres:material(site,'roof').map?.userData.repeatMetres??4,undersideRepeatMetres:material(site,'wood').map?.userData.repeatMetres??2,materialFaces:true}),'roof',annex.id+'-roof',{profiled:true});cap.dispose();roof.material=[material(site,'roof'),material(site,'wood',dufu&&['north-gallery','south-gallery'].includes(annex.id)?'porch':null)];
   const runs=precinct.boundaryRuns.filter(r=>r.region===annex.id),seen=new Set();let count=0;
   for(const run of runs){const a=toLocal(run.a),b=toLocal(run.b),len=Math.hypot(b[0]-a[0],b[1]-a[1]),n=Math.max(1,Math.ceil(len/3));beam(a,b,.18,annex.roof.eave-.24,annex.roof.eave,'wood',run.id+'-lintel');for(let i=0;i<=n;i++){const t=Math.max(.18/len,Math.min(1-.18/len,i/n)),p=a.map((v,k)=>v+(b[k]-v)*t),key=p.map(v=>v.toFixed(2)).join(':');if(seen.has(key))continue;seen.add(key);prism(round(...p,.17),0,annex.roof.eave,'wood',annex.id+'-post-'+count++);}}
   galleryEvidence.push({id:annex.id,sourceKey:annex.sourceKey,sourceTags:annex.sourceTags,sourceHeight:annex.sourceHeight,sourcePolygon:annex.polygon,publicY:site.platform.topY,terrain,gradeReplacement:true,columns:count,roofVertices:capVertices,estimated:true,path:annex.path});
  }
  const guardEvidence=[];
  for(const run of precinct.boundaryRuns.filter(r=>precinct.regions.find(p=>p.id===r.region).guard)){
   const a=toLocal(run.a),b=toLocal(run.b),len=Math.hypot(b[0]-a[0],b[1]-a[1]);if(len<.28)continue;
   beam(a,b,.14,.22,.34,'stone',run.id+'-sill');beam(a,b,.17,.84,.96,'stone',run.id+'-cap');beam(a,b,.08,.36,.76,dufu?'masonry':'stone',run.id+'-panel');
   const n=Math.max(1,Math.ceil(len/1.8));for(let i=0;i<=n;i++){const t=.12/len+(1-.24/len)*i/n,p=a.map((v,k)=>v+(b[k]-v)*t);block(...p,.115,.115,0,1.08,'stone',run.id+'-post'+i);}
   // A source DEM ridge above the authored terrace needs a visible retaining
   // face, not a hole to the sky. The same source edge/grid defines its height.
   const cuts=terrainEdgeCuts(run.a,run.b,entry);for(let i=1;i<cuts.length;i++){const u=cuts[i-1],v=cuts[i],wa=run.a.map((p,k)=>p+(run.b[k]-p)*u),wb=run.a.map((p,k)=>p+(run.b[k]-p)*v),pa=toLocal(wa),pb=toLocal(wb),ha=Math.max(0,heightAt(...wa)-site.platform.topY),hb=Math.max(0,heightAt(...wb)-site.platform.topY);if(Math.max(ha,hb)<.03)continue;const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([[...pa.slice(0,1),0,pa[1]],[pa[0],ha,pa[1]],[pb[0],hb,pb[1]],[pb[0],0,pb[1]]].flat(),3));g.setIndex([0,1,2,0,2,3,2,1,0,3,2,0]);g.computeVertexNormals();add(g,'masonry',run.id+'-retaining'+i,{solid:false});}
   guardEvidence.push({...run,height:1.08,style:'stone-post-panel',estimated:true});
  }
  const galleryPaths=(site.annexes??[]).map(a=>({id:site.id+':'+a.id,width:a.routeWidth,points:a.path.map(([x,z])=>({x,z,level:'public-floor'}))}));
  const external=precinct.ports.slice(1).map(p=>{const world=(q,outdoor=false)=>({x:q[0],z:q[1],level:'public-floor',...(outdoor?{bind:'outdoor-ground'}:{})});return{...p,road:world(p.roadFrom,true),approachPoints:(p.approach??[]).map(q=>world(q,true)),outside:world(p.from,true),inside:world(p.to),end:world(p.inside)};});
  for(const p of external){const points=[p.roadFrom,...(p.approach??[]),p.from].map(toLocal),y=site.platform.mountY-site.platform.topY;for(let i=1;i<points.length;i++)beam(points[i-1],points[i],p.width,y-.025,y+.015,'floor',p.id+'-approach-paving'+i,{solid:false}).userData.estimatedApproach=true;}
  const stairs=rise>0&&!site.port.sharedApproach?[{id:site.id+':entrance-steps',kind:'steps',from,to,width:site.port.width,landingLength:.36,maxRiser:.16,...(dufu?{landingOverlapMetres:.1,steppedTread:true}:{})}]:[];
  for(const p of external){if(site.platform.topY-heightAt(p.outside.x,p.outside.z)<=0)throw new RangeError('External precinct entry requires reviewed positive terrace rise');stairs.push({id:p.id+':steps',kind:'steps',from:p.outside,to:p.inside,width:p.width,landingLength:.36,maxRiser:.16,...(dufu?{landingOverlapMetres:.1,steppedTread:true}:{})});}
  const plan={id:site.id+':access',objectId:site.objectId,entryPathId:site.id+':entry-route',entryPathIds:[...(site.port.sharedApproach?[]:[site.id+':entry-route']),...external.map(p=>p.id)],name:site.name,buildingId:site.poiId,source:site.publicSource??site.source,basis:'photo-informed public terrace and open colonnade; unmeasured entrance dimensions',dimensionsEstimated:true,mapVersion:HERITAGE_ASSEMBLY_VERSION,finishOffset:0,floors:[],guards:[],stairs,route,paths:[...(site.port.sharedApproach?[]:[{id:site.id+':entry-route',width:site.port.width,points:[from,to,point(site.port.side==='west'?[-1.3,0]:[portU,path.offset])]}]),...galleryPaths,...external.map(p=>({id:p.id,width:p.width,points:[p.road,...p.approachPoints,p.outside,p.inside,p.end]}))]};
  const circulation=createCirculation(plan,{levels:site.levels,baseElevation:site.platform.topY,heightAt});
  entry.group.add(renderCirculation(circulation,entry,{floor:material(site,dufu?'floor':'stone'),metal:material(site,'stone'),glass:material(site,'stone'),light:material(site,'stone')}));
  if(site.navigationOnly){entry.pedestrianPaths=entry.pedestrianPaths.filter(p=>!circulation.paths.includes(p));entry.navigationPaths??=[];entry.navigationPaths.push(...circulation.paths);}
  const evidence={id:site.id,objectId:site.objectId,name:site.name,poiId:site.poiId,sourceKeys:site.sourceKeys,source:site.source,photo:site.photo,observation:site.observation,shape:site.shape,frame:site.frame,profile:{...profile},appearance:site.appearance,assemblyVersion:HERITAGE_ASSEMBLY_VERSION,platform:site.platform,levels:site.levels,claims:site.claims,dimensionsEstimated:site.dimensionsEstimated,columns,roofs:roofEvidence,enclosures,decks,components:components.length,entry:{from,to,rise,terrainFit:site.port.terrainFit},publicRoute:circulation.path,precinct:{joints:precinct.joints,guards:guardEvidence,galleries:galleryEvidence,groundReplacement:precinct.gradeOpenings,entries:external.map(p=>({id:p.id,source:p.source,basis:p.basis,road:p.road,outside:p.outside,inside:p.inside,end:p.end,rise:site.platform.topY-heightAt(p.outside.x,p.outside.z),width:p.width,estimated:true})),estimated:true}};
  group.userData.heritage=evidence;(entry.heritage??=[]).push(evidence);(entry.heritageFootprints??=[]).push(...precinct.regions.map(r=>({polygon:r.polygon,holes:[]})));
  optimizeHeritageGroup(group);
  return{group,evidence};
 }
 return{profile,setTime,setLightingSample,ownsBuilding(building,entry){
   const key=building.assetSource?.key;
   return key===ORANGE_STELE_KEY?Boolean(entry?.heritageSites?.some(site=>site.building===building)):HERITAGE_SOURCE_KEYS.has(key);
  },ownsPoi:poi=>Boolean(heritageBindingForPoi(poi)),assemble,
  prepare(entry,data,pois,heightAt){const sites=heritageSitesForEntry(entry,data,pois,(x,z)=>heightAt(entry,x,z));entry.heritageSites=sites.map(site=>({...site,precinct:isOrangeMidNorth(site)?orangeMidNorthPrecinct(site):isOrangeSouthTip(site)?orangeSouthTipPrecinct(site):site.shape==='source-compound'?compoundGroundCuts(site):site.precinct??heritagePrecinct(site)}));return entry.heritageSites.map(s=>s.precinct);},
  *decorateSteps(entry,data,pois,heightAt,{sliced=true}={}){
   const sample=(x,z)=>heightAt(entry,x,z),sites=entry.heritageSites??heritageSitesForEntry(entry,data,pois,sample);
   for(const site of sites)if(site.renderOwner!==false){
    if(sliced)yield;
    let built;
    if(site.shape==='source-compound'){
     built=yield* assembleSourceArchitectureSteps(site,entry,{material,heightAt:sample,profile,signs,lighting:COMPOUND_LIGHTING.get(site.id)??null},{sliced});
     if(sliced)yield;
     optimizeHeritageGroup(built?.group);
     optimizeHeritageGroup(built?.gateRoot);
    }else{
     built=assemble(site,entry,sample);
    }
    const {group,gateRoot}=built;
    entry.group.add(group);
    if(gateRoot)entry.group.add(gateRoot);
   }
  },
  decorate(entry,data,pois,heightAt){
   const sample=(x,z)=>heightAt(entry,x,z),sites=entry.heritageSites??heritageSitesForEntry(entry,data,pois,sample);
   for(const site of sites)if(site.renderOwner!==false){
    const {group,gateRoot}=assemble(site,entry,sample);
    entry.group.add(group);
    if(gateRoot)entry.group.add(gateRoot);
   }
  },
  suppressesProxy(entry,x,z,y=null){return(entry.heritageFootprints??[]).some(region=>regionContains(region,x,z))||Number.isFinite(y)&&(entry.walkConnections??[]).some(p=>(entry.heritageSites??[]).some(s=>s.objectId===p.objectId)&&p.points.some(q=>Math.abs(q.y-y)<3)&&pathDistance(p.points.map(q=>[q.x,q.z]),x,z)<p.width/2+.55);},
  evidence(){return{profile:{...profile},materials:pool.size,sourceBindings:[...HERITAGE_SOURCE_KEYS]};},
  mapBuildings(entry){return(entry.heritageSites??[]).filter(s=>s.renderOwner!==false).flatMap(s=>(s.buildingRegions??[s.platform.region]).map((r,i)=>({id:s.id+(s.buildingRegions?':part-'+i:''),objectId:s.objectId,polygon:r.polygon,holes:r.holes??[],representation:'source-heritage',minY:s.platform.topY,maxY:s.maxY??s.platform.topY+Math.max(...s.levels.points.map(p=>p.elevationMeters))})));},
  dispose(){for(const m of pool.values())m.dispose();for(const t of textures)t.dispose();pool.clear();finishes.clear();textures.length=0;}
 };
}
