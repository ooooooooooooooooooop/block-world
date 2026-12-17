// Reusable production definitions. OSM use/type is a source claim; facade modules
// are authored presentation, not measured windows, tenants or architectural style.
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
export const BUILDING_ASSETS=freeze({version:2,units:'metres',profiles:{
  unknown:{index:0,bayWidth:4,floorHeight:3.5,groundFloorHeight:3.5},
  residential:{index:1,bayWidth:3.4,floorHeight:3,groundFloorHeight:3.2},
  house:{index:2,bayWidth:3,floorHeight:3,groundFloorHeight:3},
  commercial:{index:3,bayWidth:4.8,floorHeight:3.8,groundFloorHeight:4.4},
  office:{index:4,bayWidth:2.4,floorHeight:3.6,groundFloorHeight:4.2},
  civic:{index:5,bayWidth:3.6,floorHeight:3.6,groundFloorHeight:4.2},
  industrial:{index:6,bayWidth:6,floorHeight:6,groundFloorHeight:6},
  shelter:{index:7,bayWidth:4,floorHeight:3.5,groundFloorHeight:3.5},
}});
const FAMILY=freeze({
  residential:'residential',apartments:'residential',dormitory:'residential',hotel:'residential',
  house:'house',detached:'house',semidetached_house:'house',bungalow:'house',hut:'house',
  commercial:'commercial',retail:'commercial',office:'office',
  university:'civic',school:'civic',college:'civic',hospital:'civic',kindergarten:'civic',
  public:'civic',museum:'civic',train_station:'civic',transportation:'civic',fire_station:'civic',
  industrial:'industrial',warehouse:'industrial',manufacture:'industrial',hangar:'industrial',
  barn:'industrial',garage:'industrial',shed:'industrial',
  roof:'shelter',carport:'shelter',
});
export const buildingTags=b=>({...b?.tags,...b?.assetSource?.tags});
export function resolveBuildingAsset(building,catalog=BUILDING_ASSETS){
  const tags=buildingTags(building),sourceType=tags['building:part']&&tags['building:part']!=='no'?tags['building:part']:tags.building??null;
  // Do not infer building-wide style from a cafe/tenant occupying one ground floor.
  const family=typeof sourceType==='string'&&Object.hasOwn(FAMILY,sourceType)?FAMILY[sourceType]:'unknown';
  const profile=catalog?.profiles&&Object.hasOwn(catalog.profiles,family)?catalog.profiles[family]:null;
  if(!profile||![profile.bayWidth,profile.floorHeight,profile.groundFloorHeight].every(v=>Number.isFinite(v)&&v>0))throw new RangeError(`Invalid building profile ${family}`);
  return {family,profile,sourceType,sourceKey:building.assetSource?.key??null,version:catalog.version,
    basis:family==='unknown'?'unclassified-source; neutral presentation':'OSM building type; authored facade modules',
    requiresPlaceReview:true,tags};
}
export function facadeLayout(dimensions,asset,rules){
  const visibleHeight=dimensions.facadeBodyHeightMeters??dimensions.bodyHeightMeters??dimensions.heightMeters;
  const sourceVisibleLevels=dimensions.visibleLevels??dimensions.levels;
  const floorCount=Math.max(1,Math.ceil(sourceVisibleLevels??Math.round(visibleHeight/asset.profile.floorHeight)));
  const minHeight=dimensions.facadeMinHeightMeters??dimensions.minHeightMeters??0;
  const groundFloorHeight=minHeight>0?0:floorCount===1?visibleHeight:
    Math.min(asset.profile.groundFloorHeight,visibleHeight/(floorCount-.25));
  const upperFloors=floorCount-(groundFloorHeight>0?1:0);
  const upperFloorHeight=upperFloors>0?(visibleHeight-groundFloorHeight)/upperFloors:visibleHeight;
  return {floorCount,sourceVisibleLevels,partialLevel:sourceVisibleLevels!=null&&floorCount!==sourceVisibleLevels,floorHeight:visibleHeight/floorCount,groundFloorHeight,upperFloors,upperFloorHeight,
    baseTop:minHeight+groundFloorHeight,minHeightMeters:minHeight,
    bayWidth:asset.profile.bayWidth*(rules.bayWidth/4),levelsEstimated:dimensions.levels==null};
}
const COLOURS={white:0xf5f2e9,black:0x42484b,grey:0x93999b,gray:0x93999b,red:0xa85543,
  blue:0x527b9a,green:0x6d875c,brown:0x92725b,beige:0xd9c9a6,yellow:0xd8bd73};
export function sourceColour(value){
  if(typeof value!=='string')return null;
  const v=value.trim().toLowerCase();
  if(/^#[0-9a-f]{6}$/.test(v))return Number.parseInt(v.slice(1),16);
  if(/^#[0-9a-f]{3}$/.test(v))return Number.parseInt(v.slice(1).split('').map(c=>c+c).join(''),16);
  return Object.hasOwn(COLOURS,v)?COLOURS[v]:null;
}

export const FACADE_ATLAS=freeze({columns:8,rows:3,tileSize:68,padding:2,innerSize:64});
export const FACADE_MATERIAL_ROLES=freeze(['wall','glass','frame','roof']);

// Accept the normalized RGB rows used by the pixel palette and manifest role records.
export function facadeReferenceColour(references,tile,role){
  const value=references?.[tile]?.[role];
  for(const rgb of Array.isArray(value)?[value]:[value?.mode,value?.median]){
    if(Array.isArray(rgb)&&rgb.length>=3&&rgb.slice(0,3).every(v=>Number.isFinite(v)&&v>=0&&v<=255))return rgb.slice(0,3);
  }
  return null;
}
// Shared painted openings are consumed by the production atlas and role layers.
// Rectangles use the atlas' 64-texel tile, not surveyed facade measurements.
// Explicit zone overrides preserve intentional first-floor differences.
export const FACADE_OPENINGS=freeze({
  unknown:{modelId:'window-wide',frame:[12,15,52,53],pane:[15,19,49,49],ground:true},
  residential:{modelId:'window-wide',frame:[12,15,52,53],pane:[15,19,49,49],ground:true},
  house:{modelId:'window-standard',frame:[19,21,46,51],pane:[19,21,46,51],ground:true},
  commercial:{modelId:'window-wide',frame:[7,19,57,50],pane:[7,19,57,50],ground:false},
  office:{modelId:'window-wide',frame:[0,0,64,64],pane:[3,4,64,64],ground:false,
    zones:{ground:{pane:[4,9,64,64]}}},
  civic:{modelId:'window-tall',frame:[18,15,47,54],pane:[18,15,47,54],ground:true},
  industrial:{modelId:'window-wide',frame:[5,42,60,56],pane:[5,42,60,56],ground:false},
});
export function facadeAtlasPixels({openings=FACADE_OPENINGS,separateRoles=false}={}){
  const {columns,rows,tileSize,padding,innerSize}=FACADE_ATLAS,width=columns*tileSize,height=rows*tileSize;
  const data=new Uint8Array(width*height*4);
  const roleData=separateRoles?new Uint8Array(data.length*FACADE_MATERIAL_ROLES.length):null,references=[];
  for(const [family,profile] of Object.entries(BUILDING_ASSETS.profiles))for(let zone=0;zone<3;zone++){
    const tile=profile.index*3+zone,ox=tile%columns*tileSize,oy=Math.floor(tile/columns)*tileSize;
    const definition=openings&&Object.hasOwn(openings,family)?openings[family]:null;
    const zoneKey=['ground','upper','roof'][zone];
    const zoneOverride=definition?.zones&&Object.hasOwn(definition.zones,zoneKey)?definition.zones[zoneKey]:null;
    const opening=definition?{...definition,...zoneOverride}:null;
    const counts=Array.from({length:4},()=>new Map());
    for(let py=0;py<tileSize;py++)for(let px=0;px<tileSize;px++){
      const x=Math.max(0,Math.min(innerSize-1,px-padding)),y=Math.max(0,Math.min(innerSize-1,py-padding));
      let c=[211,211,199],glass=[79,124,140],role=0;
      const inside=rect=>rect&&x>=rect[0]&&x<rect[2]&&y>=rect[1]&&y<rect[3];
      const frame=inside(opening?.frame),window=inside(opening?.pane);
      if(zone===2){c=y%16===0||x%16===0?[179,183,176]:[203,207,199];role=3;}
      else if(family==='industrial'){
        c=x%8===0?[171,184,185]:[205,215,211];
        if(y<9)c=[165,173,171];
        if(window){c=x%12===0?[175,190,187]:[89,137,148];role=x%12===0?2:1;}
      }else if(family==='office'){
        c=window?(y>35?[77,133,156]:[90,148,168]):frame?[182,202,201]:c;
        role=window?1:frame?2:0;
        if(zone===0){c=window?[76,124,139]:frame?[143,159,156]:c;}
      }else if(family==='commercial'){
        if(zone===0){c=y<8?[131,141,137]:y>54?[208,199,174]:x<4||x>59||x===31||x===32?[133,145,141]:[67,118,134];role=y<8||y>54?0:x<4||x>59||x===31||x===32?2:1;}
        else {c=y<7?[201,199,181]:x<7||x>56?[215,211,192]:window?[88,134,146]:[218,213,194];role=y<7||x<7||x>56?0:window?1:0;}
      }else if(family==='residential'){
        c=[220,212,189];if(frame){c=[174,181,173];role=2;}if(window){c=x===31||x===32?[194,199,185]:glass;role=x===31||x===32?2:1;}
        if(y===13&&x>9&&x<55){c=[148,159,151];role=2;}
        if(zone===0&&y<9){c=[166,171,157];role=0;}
      }else if(family==='house'){
        c=[222,206,175];if(window){c=x===31||y===35?[196,192,170]:glass;role=x===31||y===35?2:1;}
        if(y<5){c=[181,174,152];role=0;}
      }else if(family==='civic'){
        c=x<5||y<6?[199,198,182]:[230,225,205];if(window){c=x===31?[183,192,183]:glass;role=x===31?2:1;}
        if(zone===0&&y<8){c=[172,180,171];role=0;}
      }else if(family==='shelter'){c=x%16===0?[169,174,166]:[217,216,201];role=x%16===0?2:0;}
      else {if(frame){c=[167,178,171];role=2;}if(window){c=x===31||x===32?[176,190,184]:glass;role=x===31||x===32?2:1;}if(y<2){c=[186,189,177];role=0;}}
      const i=((oy+py)*width+ox+px)*4;data.set([...c,255],i);
      if(roleData){roleData.set([...c,255],role*data.length+i);if(px>=padding&&px<padding+innerSize&&py>=padding&&py<padding+innerSize){const key=c.join(',');counts[role].set(key,(counts[role].get(key)??0)+1);}}
    }
    if(roleData)references[tile]=counts.map(values=>values.size?[...values].sort((a,b)=>b[1]-a[1])[0][0].split(',').map(Number):null);
  }
  return {data,width,height,size:width,repeatMetres:null,...(roleData?{roleData,depth:4,references}:{} )};
}
