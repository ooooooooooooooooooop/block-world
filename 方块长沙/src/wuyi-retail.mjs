// Explicit dated store instances. Map units locate a frontage, photographs
// describe appearance; neither is treated as a measured architectural survey.
import {bindRetailLevels} from './building-levels.mjs';
import {IFS_LEVELS} from './wuyi-levels.mjs';
const architect='https://www.wongtung.com/wp-content/uploads/2019/01/';
const span=(from,to)=>({a:[-2568.89,543.45],b:[-2448.33,541.36],from,to});
const common={buildingId:'527545435',floors:[1,2],levelSpan:{from:'L1',to:'L3',floorRefs:['L1','L2']},continuousFacade:true,display:'fashion',glazing:'clear',dimensionsEstimated:true,positionAccuracyProven:false,
 planBasis:'official L1 unit south boundary, R31 affine calibration projected onto the source south edge; frontage depth/height/door position and visible displays photo-estimated',
 sourceMap:'https://www.csifs.cn/cn/directory',sourceMapVersion:'V20261017010238',interiorBasis:'simplified publicly visible entry/display volume; upper floor traversal and private floor plan not established'};
export const IFS_STREET_RETAIL=[
 {...common,id:'ifs-zegna',tenant:'ZEGNA',wordmark:'ZEGNA',unit:'L101',referenceAreaId:145600,sourceSpan:span(.04216530762362939,.1736359984832842),projectionDistance:4.68323809113916,
  source:'https://www.zegna.com/lv-en/store-locator/store-detail/china-mainland/changsha/suite-no-l101-and-l201-changsha-ifs-no-270-west-jiefang-road-changsha-hunan-prc.AEW/',
  image:architect+'030970_190123-WT-web-project-page10.jpg',facadeVersion:'2018 completed photo; current official L101/L201 identity corroborated 2026-10-17',
  depth:8,doorWidth:3.2,doorHeight:3.6,doorOffsetFraction:0,
  facade:{skin:'retailMarble',back:'wood',side:'retailMarble',floor:'cream',ceiling:'dark',mullionSpacing:2.6,transoms:[.5],piers:[{x:-.42,width:.13},{x:.42,width:.13}],display:'apparel',wordmark:{x:0,y:.6,width:8,height:.85}}},
 {...common,id:'ifs-dolce-gabbana',tenant:'DOLCE&GABBANA',wordmark:'DOLCE&GABBANA',unit:'L102',referenceAreaId:145599,sourceSpan:span(.18142044728418522,.3535495968595709),projectionDistance:4.928969411087081,
  source:'https://www.csifs.cn/cn/directory',image:architect+'030970_190123-WT-web-project-page10.jpg',facadeVersion:'2018 completed photo; current official L102 identity corroborated 2026-10-17',
  depth:9,doorWidth:3.6,doorHeight:3.8,doorOffsetFraction:-.17,
  facade:{skin:'retailMarble',back:'retailMarble',side:'retailMarble',floor:'cream',ceiling:'dark',mullionSpacing:3.5,transoms:[.48],solidBands:[{from:.47,to:.57}],piers:[{x:-.45,width:.08},{x:.16,width:.06},{x:.45,width:.08}],display:'apparel',wordmark:{x:.02,y:.54,width:15,height:.8}}},
 {...common,id:'ifs-hermes',tenant:'HERMÈS',wordmark:'HERMÈS',unit:'L104',referenceAreaId:145597,sourceSpan:span(.5550739897274137,.6986538231662454),projectionDistance:5.306716253954431,
  source:'https://www.hermes.cn/cn/en/content/343646-changsha-ifs-extention-2025/',
  image:'https://assets.hermes.cn/is/image/hermesedito/P_16_9_Changsha%20IFS%20Store%20-%20Fa%C3%A7ade%C2%A9SUI%20Sicong?fit=wrap%2C0&wid=1920&resMode=sharp2&op_usm=1%2C1%2C6%2C0',
  facadeVersion:'2025-12-18 expanded store; official 2025 gallery inspected 2026-10-17',opened:'2025-12-18',
  depth:9,doorWidth:2.1,doorHeight:3.25,doorOffsetFraction:-.04,
  facade:{skin:'dark',metal:'wood',back:'wood',side:'orange',floor:'cream',ceiling:'wood',mullionSpacing:2.1,transoms:[.34,.72],screen:{spacing:.23,heightFraction:.83,depth:.65,ribbonFractions:[.34,.66]},display:'leather',wordmark:{x:-.27,y:.75,width:5.7,height:.9}}},
 {...common,id:'ifs-valentino',tenant:'VALENTINO',wordmark:'VALENTINO',unit:'L105',referenceAreaId:145595,sourceSpan:span(.7064382719671464,.842233656605077),projectionDistance:5.483887965221045,
  source:'https://boutiques.valentino.com/en-wx/china/valentino-ifs-changsha-china',image:architect+'030970_190123-WT-web-project-page11-e1548750081494.jpg',facadeVersion:'2018 adjacent pale frontage photo; current official L105/L205 identity corroborated 2026-10-17',
  depth:8,doorWidth:2.8,doorHeight:3.4,doorOffsetFraction:0,
  facade:{skin:'cream',back:'cream',side:'cream',floor:'cream',ceiling:'cream',mullionSpacing:3.1,transoms:[.42,.78],piers:[{x:-.46,width:.055},{x:.46,width:.055}],display:'apparel',wordmark:{x:0,y:.61,width:9,height:.75}}}
].map(record=>bindRetailLevels(record,IFS_LEVELS));
