// Context recipes are editable reconstruction estimates, separate from the
// source terrain/cover and individually mapped trees. Coordinates come from the
// canonical POI identity; offsets and density are photo-informed, not surveyed.
import {poiObjectId} from './place-bindings.mjs';
export const LANDSCAPE_SITES=Object.freeze([
 {id:'taohualing-reservoir-woodland',objectId:'amap:B0FFF0JR5S',offset:[-45,-80],source:'https://www.csmxh.com/project/10150/49335',epoch:'2024 operator oblique /2023 forest andreservoir photographs /ESA cover',basis:'Mature woodland encloses the real reservoir andvalley. Stem positions are estimates; source water,buildings andfull public connections reserve their actual occupied width.',fields:[{id:'wooded-bank',radius:[480,560],spacing:17,kind:'tree',profile:'woodland-tree',variant:'mature-broadleaf',height:[11,18],crown:[10,15],clearRadius:0,cover:['tree','grass'],leafTint:0xc2cbb6}],rocks:[]},
 {id:'academy-garden-context',objectId:'osm:way/272516791',offset:[20,60],source:'https://m.thepaper.cn/baijiahao_30083035',epoch:'2025 Hunan University restoration interview and garden photographs / current source pond and path outlines',basis:'Evergreen canopy and irregular stacked bank stones follow the restoration interview. Individual plants and stones are reconstruction estimates; public lanes and source water geometry remain reserved.',
  fields:[{id:'garden-canopy',radius:[48,37],spacing:9.5,kind:'tree',profile:'woodland-tree',variant:'mature-broadleaf',height:[9,14],crown:[6,9],clearRadius:0,cover:['tree','grass'],leafTint:0xd1d9bd},
   {id:'garden-understorey',radius:[38,28],spacing:6.4,kind:'shrub',profile:'understorey',height:[.55,1.05],crown:[1.2,2.2],clearRadius:0,cover:['tree','grass'],leafTint:0xc8d4b6}],
  shorelines:[{sourceKey:'way/1544616075',spacing:1.45},{sourceKey:'way/1544638584',spacing:1.45}],
  rocks:[{offset:[12,-20],width:2.2,depth:1.4,height:1.1},{offset:[-8,10],width:1.8,depth:1.5,height:.85}]},
 {id:'summit-woodland',objectId:'osm:node/7543658404',offset:[-170,235],source:'https://hunan.voc.com.cn/news/202501/21845372.html',epoch:'2025 new cableway photographs / 2026 summit photographs / ESA cover',basis:'Dense mature woodland encloses the summit and modern gondola station. Cover classes constrain stems; source buildings, public paths and the actual cable airspace remain reserved; individual trees are estimates.',
  fields:[{id:'mature-canopy',radius:[430,330],spacing:13.5,kind:'tree',profile:'woodland-tree',variant:'mature-broadleaf',height:[13,21],crown:[11,17],clearRadius:0,cover:['tree'],leafTint:0xc8d3b6}],rocks:[]},
 {id:'aiwan-context',objectId:'osm:node/4394591392',source:'https://www.hunan.gov.cn/hnszf/hnyw/jdt2/202110/t20211002_20704681.html',epoch:'2021 restored pavilion / 2026 official seasonal gallery',basis:'Mature broadleaf enclosure, stone outcrops and low planting visible around the terrace; green references used together, red foliage does not establish season.',
  fields:[{id:'canopy',radius:[125,105],spacing:10.5,kind:'tree',profile:'woodland-tree',variant:'mature-broadleaf',height:[14,21],crown:[10,15],clearRadius:11,cover:['tree']},
   {id:'understorey',radius:[46,37],spacing:7.3,kind:'shrub',profile:'understorey',height:[.9,1.65],crown:[1.8,3.5],clearRadius:8,cover:['tree']}],
  rocks:[{offset:[8,-7],width:4.7,depth:3.4,height:2.1},{offset:[-8,-7],width:3.8,depth:3,height:1.6},{offset:[9,8],width:4.5,depth:3.1,height:1.9},{offset:[-8,8],width:3.2,depth:2.6,height:1.5}]},
 {id:'dufu-river-context',objectId:'osm:way/1304229071',source:'https://www.csudgroup.com/portal/article/index/navId/59/id/2589/cid/43.html',epoch:'2023 operator photograph / 2023 Commons street photographs',basis:'River-side pavilion ensemble has planting flanking the open terrace. Actual water/buildings/roads and source cover constrain the estimate.',
  fields:[{id:'flanking-canopy',radius:[105,95],spacing:11.5,kind:'tree',profile:'woodland-tree',variant:'mature-broadleaf',height:[9,14],crown:[7,11],clearRadius:37,cover:['tree']}],rocks:[]},
 {id:'orange-river-context',objectId:'osm:way/1165042478',source:'https://hunan.gov.cn/hnszf/c101474/202108/t20210827_20403826.html',epoch:'2021 official identity / 2021 and 2023 Commons multi-view photographs',basis:'Broad green background around the 83m by 41m by 32m sculpture. The clearing reserves its separate real-object envelope; vegetation never substitutes for the sculpture.',
  calibration:{width:83,depth:41,height:32,material:'warm grey granite',source:'https://rongfashiye.m.mingchennetwork.com/pd.jsp?pid=1'},
  fields:[{id:'background-grove',radius:[150,125],spacing:11.5,kind:'tree',profile:'woodland-tree',variant:'mature-broadleaf',height:[10,16],crown:[8,12],clearRadius:65,cover:['tree']}],rocks:[]}
,
 {id:'botanical-lake-woodland',objectId:'osm:way/1076849410',offset:[-20,-160],source:'https://www.hunantoday.cn/news/xhn/202412/21554202.html',epoch:'2024-12 exterior aerial /2026 lakeside photographs; no all-year blossom claim',basis:'Mature woodland encloses the greenhouse and lake. Source cover, roads, building bodies and public approaches constrain estimated stems; no invented rare-plant identity.',fields:[{id:'lake-canopy',radius:[420,500],spacing:17,kind:'tree',profile:'woodland-tree',variant:'mature-broadleaf',height:[9,16],crown:[8,13],clearRadius:0,cover:['tree'],leafTint:0xc7d3b5}],rocks:[]}
]);

export function landscapeSitesForEntry(pois,entry,{recipes=LANDSCAPE_SITES}={}){
 return recipes.flatMap(recipe=>{
  const poi=pois.find(p=>poiObjectId(p)===recipe.objectId);if(!poi?.world)return[];
  const offset=recipe.offset??[0,0];if(offset.length!==2||!offset.every(Number.isFinite))throw new RangeError('Invalid landscape anchor offset');
  const radius=[Math.max(...recipe.fields.map(f=>f.radius[0])),Math.max(...recipe.fields.map(f=>f.radius[1]))],centre={x:poi.world.x+offset[0],z:poi.world.z+offset[1]};
  if(centre.x+radius[0]<entry.originX||centre.x-radius[0]>=entry.originX+entry.terrain.size||centre.z+radius[1]<entry.originZ||centre.z-radius[1]>=entry.originZ+entry.terrain.size)return[];
  const h=entry.heritage?.find(h=>h.objectId===recipe.objectId),observation=h?.observation?.offset;
  return[{...recipe,centre,poiId:poi.id,viewReservations:[...(recipe.viewReservations??[]),...(observation?[{a:centre,b:{x:centre.x+observation.x,z:centre.z+observation.z},width:6.5}]:[])]}];
 });
}
