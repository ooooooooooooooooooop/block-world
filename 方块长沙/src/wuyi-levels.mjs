import {createBuildingLevels} from './building-levels.mjs';
const architect='https://www.wongtung.com/en/projects/changsha-international-finance-square/';
const arup='https://www.arup.com.hk/marketing/FIRST_magazine-Foresight_Innovation_Research_Shaing_Training/Issue%204/First-04.pdf';
// The 6.6 m module already used by the photographed duplex shop reconstructions
// becomes one explicit modelling estimate. It is not a measured project height.
export function createWuyiLevelSchedules({ifsRetailPitch=6.6,heiwadoRetailPitch=4.65}={}){
 const metres=(pitch,index)=>Number((pitch*index).toFixed(6));
 const ifs=createBuildingLevels({id:'ifs-retail',ownerId:'osm:way/527545435',datum:'L1',dimensionsEstimated:true,
 metricBasis:`Common authored ${ifsRetailPitch} m retail pitch and roof-room height; six enclosed storeys plus L7 garden map level. Photo reconstruction, not surveyed elevations.`,
 sourceClaims:[{source:'OSM way/527545435',heightMeters:60,levels:10,authority:'raw source claim; conflicting, retained for review'},
  {source:architect,levels:6,scope:'architect describes above-ground retail storeys'},
  {source:arup,levels:7,scope:'pre-completion vertical-transport article; different count, retained as a design-stage claim'},
  {source:'https://www.csifs.cn/cn/directory',labels:['L1','L2','L3','L4','L5','L6','L7'],scope:'operating map identity; all map altitude values zero, no metric elevation'}],
 points:[...['L1','L2','L3','L4','L5','L6','L7'].map((id,index)=>({id,kind:index===6?'terrace':'floor',elevationMeters:metres(ifsRetailPitch,index)})),
  {id:'ROOF',kind:'cap',elevationMeters:metres(ifsRetailPitch,7)}]});
 const heiwado=createBuildingLevels({id:'heiwado-retail',ownerId:'osm:way/52072595',datum:'L1',dimensionsEstimated:true,
 metricBasis:`Photographed three-storey UNIQLO at authored ${heiwadoRetailPitch} m pitch. Retain raw 40 m podium top; unspecified upper-storey elevations are not inferred.`,
 sourceClaims:[{source:'OSM way/52072595',heightMeters:40,levels:6,authority:'retained source claim; requires review'},
  {source:'https://www.fastretailing.com/jp/about/photolibrary/images/photolib_uqChangshaHeiwado01.jpg',labels:['L1','L2','L3'],scope:'three-storey glazed retail section; photo estimates'}],
 points:[...['L1','L2','L3'].map((id,index)=>({id,kind:'floor',elevationMeters:metres(heiwadoRetailPitch,index)})),
  {id:'RETAIL_TOP',kind:'cap',elevationMeters:metres(heiwadoRetailPitch,3)},
  {id:'ROOF',kind:'cap',elevationMeters:40}]});
 return Object.freeze({'527545435':ifs,'52072595':heiwado});
}
export const WUYI_LEVELS=createWuyiLevelSchedules();
export const IFS_LEVELS=WUYI_LEVELS['527545435'],HEIWADO_LEVELS=WUYI_LEVELS['52072595'];
