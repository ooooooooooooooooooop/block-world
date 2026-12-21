// Place-level reconstruction records. A source supports only the fields it observes.
// No coordinates or metric dimensions below are represented as a survey.
import {toWorld} from './geo.mjs';
import {recessRetailFrontage} from './retail-frontage.mjs';
import {levelElevation,bindRetailLevels} from './building-levels.mjs';
import {WUYI_LEVELS} from './wuyi-levels.mjs';
import {compileBuildingAppearance} from './building-appearance.mjs';
import {passageCorridor} from './passage-network.mjs';
import {regionContains} from './surface-openings.mjs';
const freeze=o=>{if(o&&typeof o==='object'){Object.values(o).forEach(freeze);Object.freeze(o);}return o;};
// Material regions use the same named elevations as the solids and shops.
// Finish offsets remain photo estimates, distinct from structural level spans.
export const WUYI_CLADDING=freeze({
 '527545435':{name:'IFS retail podium',source:'https://www.wongtung.com/cn/projects/changsha-international-finance-square-2/',
  photos:['030970_190123-WT-web-project-page2.jpg','030970_190123-WT-web-project-page10.jpg','030970_190123-WT-web-project-page12-e1548750000169.jpg'],
  basis:'2018 completed podium: stone-panel upper volumes, horizontal glazing and tall street frontage; band extents reconstructed, not a facade survey',dimensionsEstimated:true,
  bands:[{id:'street-glazing',from:'L1',to:'L3',material:'podiumGlass',module:{pattern:'glazing',floorHeight:{from:'L1',to:'L2'}}},
   {id:'lower-spandrel',from:'L3',to:{id:'L3',offset:.6},material:'podiumStone',repeatWidth:4,repeatHeight:3},
   {id:'lower-glazing',from:{id:'L3',offset:.6},to:'L4',material:'podiumGlass',module:{pattern:'glazing',floorHeight:{from:'L1',to:'L2'}}},
   {id:'middle-panels',from:'L4',to:'L5',material:'podiumStone',repeatWidth:4,repeatHeight:3},
   {id:'upper-glazing',from:'L5',to:'L6',material:'podiumGlass',module:{pattern:'glazing',floorHeight:{from:'L1',to:'L2'}}},
   {id:'upper-panels',from:'L6',to:'ROOF',material:'podiumStone',repeatWidth:4,repeatHeight:3}]},
 '52072595':{name:'Heiwado retail podium',source:'https://www.fastretailing.com/jp/about/photolibrary/images/photolib_uqChangshaHeiwado01.jpg',
  basis:'official 2025 storefront photo: warm retail glazing lower levels, banded porcelain/stone cladding with alternating curtain-wall ribbons and cornice cap, separately glazed three-storey UNIQLO; band extents estimated',dimensionsEstimated:true,
  bands:[{id:'street-glazing',from:'L1',to:{id:'L2',offset:.65},material:'heiwadoGlass',module:{pattern:'glazing',floorHeight:{from:'L1',to:'L2'}}},
   {id:'podium-belt',from:{id:'L2',offset:.65},to:'L3',material:'heiwadoWhite',repeatWidth:4.2,repeatHeight:3.8},
   {id:'mid-glazing',from:'L3',to:{id:'RETAIL_TOP',offset:-.75},material:'heiwadoGlass',module:{pattern:'glazing',floorHeight:{from:'L1',to:'L2'}}},
   {id:'mid-stone-lower',from:{id:'RETAIL_TOP',offset:-.75},to:{id:'RETAIL_TOP',offset:3.2},material:'heiwadoWhite',repeatWidth:4.2,repeatHeight:3.8},
   {id:'upper-glazing-lower',from:{id:'RETAIL_TOP',offset:3.2},to:{id:'ROOF',offset:-15.2},material:'heiwadoGlass',module:{pattern:'glazing',floorHeight:{from:'L1',to:'L2'}}},
   {id:'mid-stone-upper',from:{id:'ROOF',offset:-15.2},to:{id:'ROOF',offset:-9.2},material:'heiwadoWhite',repeatWidth:4.2,repeatHeight:3.8},
   {id:'upper-glazing-top',from:{id:'ROOF',offset:-9.2},to:{id:'ROOF',offset:-3.8},material:'heiwadoGlass',module:{pattern:'glazing',floorHeight:{from:'L1',to:'L2'}}},
   {id:'crown-parapet',from:{id:'ROOF',offset:-3.8},to:'ROOF',material:'heiwadoWhite',repeatWidth:4.2,repeatHeight:3.8}]}
});
export function wuyiFacadeBands(id,height,levels=WUYI_LEVELS[id]){
 const record=WUYI_CLADDING[id];if(!record||!levels||!Number.isFinite(height)||Math.abs(height-levels.topMeters)>1e-6)throw new RangeError('Invalid place facade level dimensions');
 return compileBuildingAppearance({id:`building-${id}`,source:record.source,dimensionsEstimated:record.dimensionsEstimated,bands:record.bands},{levels,topMeters:height}).bands;
}
export const HEIWADO_RETAIL=freeze(bindRetailLevels({
 id:'heiwado-uniqlo',tenant:'UNIQLO 优衣库',buildingId:'52072595',floors:[1,2,3],opened:'2025-09-26',
 source:'https://www.uniqlo.com/cn/news/topics/2025082501/',
 image:'https://www.fastretailing.com/jp/about/photolibrary/images/photolib_uqChangshaHeiwado01.jpg',
 imageBasis:'official Fast Retailing Changsha Heiwado storefront photograph, photo library updated 2026-06-11',
 planBasis:'north street edge and recessed three-storey glazing reconstructed from the official photograph; widths, depth and storey heights estimated',
 from:.035,to:.965,depth:4.8,doorWidth:3.4,display:'apparel',glazing:'clear',fascia:null,
 facadeVersion:'2025-09 opened three-storey flagship photograph; permanent white slab and metal grid, temporary opening banner omitted',sourceVersion:'heiwado-photo-assembly-r105',
 facade:{skin:'cream',floor:'cream',back:'cream',side:'cream',ceiling:'cream',metal:'trim',frameMaterial:'trim',frameWidth:.075,mullionSpacing:2.65,transoms:[],display:'apparel',wordmark:null},
 levelSpan:{from:'L1',to:'RETAIL_TOP',floorRefs:['L1','L2','L3']},
 upperLogos:[{text:'UNI',xFraction:.32,y:21.35,width:4,height:1.8},{text:'QLO',xFraction:.32,y:19.55,width:4,height:1.8}],
 dimensionsEstimated:true,positionAccuracyProven:false
},WUYI_LEVELS['52072595']));
export const APPLE_RETAIL=freeze(bindRetailLevels({
 id:'ifs-apple-changsha',tenant:'Apple 长沙',buildingId:'527545435',floors:[1],opened:'2021-09-04',
 source:'https://www.apple.com.cn/retail/changsha/',
 image:'https://www.apple.com.cn/newsroom/images/environments/stores/standard/Apple_Changsha_NewStore_09012021_Full-Bleed-Image.jpg.large.jpg',
 imageBasis:'official 2021-09-02 exterior/interior photographs; current official address confirms IFS first floor',
 officialGeo:{lon:112.971231937408,lat:28.1958510452249},anchor:toWorld(112.971231937408,28.1958510452249),
 osmAnchor:{key:'node/9402833075',lon:112.9713493,lat:28.1957984},
 coordinateBasis:'official JSON-LD corroborated within 13m by original OSM WGS84 node; official CRS not declared',
 planBasis:'official entry anchor projected onto the west IFS outline facing Huangxing Road; width/depth/height and interior spacing photo-estimated',
 outward:{x:-1,z:0},width:24,depth:12,doorWidth:5.8,doorHeight:3.5,panelCount:8,
 levelSpan:{from:'L1',to:'L3',topInset:1.8,floorRefs:['L1']},
 display:'electronics',glazing:'gradient-double',dimensionsEstimated:true,positionAccuracyProven:false
},WUYI_LEVELS['527545435']));
// Recess a frontage into the real curved podium. Render and collision use this ring.
export function retailRecess(polygon,edge,record=HEIWADO_RETAIL){
 return recessRetailFrontage(polygon,edge,record);
}
export const LANDSCAPE_CORES=freeze({
 '1552467176':{id:'north-arc-core',polygon:[[-2791,-46.5],[-2794,-48.3],[-2785,-53.8],[-2776,-57.7],[-2765,-60],[-2765,-55.2],[-2774.8,-53.3],[-2783,-49.8]],height:3.8},
 '1552467174':{id:'east-arc-core',polygon:[[-2736,-9.5],[-2732,-17],[-2731,-22.5],[-2725,-24.3],[-2726,-17],[-2728.3,-9.8],[-2730.8,-6.6]],height:3.8},
 '1552467175':{id:'south-arc-core',polygon:[[-2775,24],[-2770,10],[-2761,10],[-2752,7],[-2744,3],[-2738,0],[-2740,5],[-2748,12],[-2756,17],[-2765,21]],height:3.8}
});
export const LANDSCAPE_CORE_BASIS=freeze({source:'https://www.hunantoday.cn/news/xhn/201902/14546786.html',observed:'designer identifies three existing curved concrete buildings and a new steel canopy; completed 2018 aerial shows solid inner edges and covered circulation',planBasis:'partial solid cores fitted inside source canopy footprints; plan and height photo-estimated; function unverified',surveyed:false});
// Explicit openings, rather than modulo widths and random tenant signs. These
// are dated photo reconstructions of bay rhythm; tenant identity is unknown.
export const COURT_BAYS=freeze({
 west:[[-47,-39,'glazed'],[-37.7,-30.2,'recessed'],[-28.5,-19.1,'shutter'],[-17.8,-8.8,'glazed'],[12,20.1,'service'],[21.4,31.8,'glazed'],[33.1,41.2,'recessed'],[42.6,52.9,'shutter'],[54.2,65.1,'glazed'],[66.5,75.8,'recessed'],[77.1,86.8,'glazed']],
 east:[[-46,-37.5,'glazed'],[-36.1,-26.2,'shutter'],[-24.8,-16.6,'recessed'],[-15.2,-7.1,'service'],[12,22.6,'glazed'],[24,32.7,'recessed'],[34.1,45.2,'glazed'],[46.6,55.4,'shutter'],[56.8,66.1,'glazed'],[67.5,78.1,'recessed'],[79.5,88.6,'service']]
});
export const COURT_SECTION=freeze({depth:6.4,galleryOffset:-3.2,clearStorey:3.2,basis:'2018 completed ground view shows two commercial levels with people, doors and escalators; reconstructed 3.2 m storeys, not measured elevations',source:'https://www.hunantoday.cn/news/xhn/201902/14546786.html',dimensionsEstimated:true});
// Shared estimated profile; a measured instance width can override the default.
export const COURT_PORTAL_PROFILE=freeze({width:4.4,referenceWidth:4.4,mainCentre:.9,mainWidth:2.35,minorCentre:1.25,minorWidth:1.45,springDrop:1.4,trimThickness:.15,depth:.19});
// Sourced G2/metro interfaces; named anchors and local dimensions are estimates.
const COURT_PORTAL_POSITION_SOURCE='研究资料/docs/五一广场多层空间与视觉手感验收-20261015.md';
export const COURT_PORTALS=freeze([
 {id:'6C',x:-2836.804,z:95.307,side:'west',clearHeight:3.05,connectorEndX:-2825.5,joinZ:90.8,vestibuleMaxX:-2834.25,
  source:COURT_PORTAL_POSITION_SOURCE,gcj02:[112.97659,28.195707],wgs84:[112.97105201358723,28.19914288745403],
  basis:'named provider POI in inferred GCJ-02, iteratively converted to WGS84; corridor alignment and elevation estimated. The historical decision JSON and local interior photo are absent from the repository.',positionAccuracyProven:false,dimensionsEstimated:true,connectionEstimated:true,placed:true},
 {id:'6D',x:-2820.102,z:107.701,gcj02:[112.976761,28.195596],wgs84:[112.97122245137366,28.199031424850904],positionSource:COURT_PORTAL_POSITION_SOURCE,source:'https://hunan.voc.com.cn/news/201804/25853372.html',sourcePhoto:'https://commons.wikimedia.org/wiki/File:Entrance_No._6D_of_Wuyi_Square_Station,_Picture1_20250814.jpg',placed:true,positionAccuracyProven:false,clearHeight:2.85,sourceFloor:'G2',role:'underground-station-boundary',outward:[0,-1],dimensionsEstimated:true,connectionEstimated:true,
  floorSource:'https://static.sse.com.cn/disclosure/bond/announcement/company/c/2020-06-01/3884040572460651497297401.pdf',basis:'Official 6C/6D topology, project south G2 interface and 2025 indoor boundary; local plan/height reconstructed'}
].map(record=>{const p={width:COURT_PORTAL_PROFILE.width,archProfile:COURT_PORTAL_PROFILE,...record};if(p.id!=='6D')return{...p,sourceFloor:'G2',role:'underground-station-boundary',outward:[1,0],archMainSide:-1};const approachPath=[[p.x,p.z],[p.x,105.4],[-2811.5,105.4],[-2811.5,89.8],[-2820.5,89.8]];return{...p,archMainSide:1,approachPath,polygon:passageCorridor(approachPath,p.width)};}));
export function courtPortalOutline(p){return p.approachPath?passageCorridor(p.approachPath,p.width):p.polygon??[[p.x-.3,p.joinZ-p.width/2],[p.connectorEndX,p.joinZ-p.width/2],[p.connectorEndX,p.joinZ+p.width/2],[p.vestibuleMaxX,p.joinZ+p.width/2],[p.vestibuleMaxX,p.z+p.width/2],[p.x-.3,p.z+p.width/2]];}
export function courtPortalAt(x,z,margin=0){return COURT_PORTALS.find(p=>{if(!p.placed)return false;const polygon=p.polygon??courtPortalOutline(p);if(regionContains({polygon},x,z))return true;return margin>0&&polygon.some((a,i)=>{const b=polygon[(i+1)%polygon.length],dx=b[0]-a[0],dz=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz)));return Math.hypot(x-a[0]-dx*t,z-a[1]-dz*t)<=margin;});})??null;}
export function courtPortalWallGap(z){return COURT_PORTALS.some(p=>p.placed&&Math.abs(z-p.joinZ)<p.width/2);}


export const CENTRAL_COURT=freeze({x:-2765,z:-27,rx:21,rz:20,basis:'2018 completed aerial: paved inner gathering court enclosed by curved buildings, rather than an uninterrupted lawn; ellipse/extent photo-estimated',source:'https://www.hunantoday.cn/news/xhn/201902/14546786.html',dimensionsEstimated:true});
export function inCentralCourt(x,z,margin=0){return((x-CENTRAL_COURT.x)/(CENTRAL_COURT.rx+margin))**2+((z-CENTRAL_COURT.z)/(CENTRAL_COURT.rz+margin))**2<1;}
export const COURT_FRONTAGE_BASIS=freeze({source:'2018 completed ground/aerial views',openings:'bay rhythm and frontage types reconstructed, not a per-door survey',tenantIdentity:'unknown',currentOperation:'unknown',dimensionsEstimated:true});
