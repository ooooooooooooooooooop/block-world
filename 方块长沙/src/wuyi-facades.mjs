// Reference-derived facade rules, expressed in metres on named source edges.
// Regions describe visible finishes; they neither establish measured heights
// nor add occupied floors. Unknown sides retain the existing base treatment.
import {levelElevation} from './building-levels.mjs';
import {WUYI_LEVELS} from './wuyi-levels.mjs';
import {compileBuildingAppearance} from './building-appearance.mjs';
import {sourceFacadeWalls} from './facade-wall-plan.mjs';
const architect='https://www.wongtung.com/cn/projects/changsha-international-finance-square-2/';
const targets=[
 {id:'west',a:[-2822.91,403.22],b:[-2818.66,516.01],profile:'west-shield',photo:'https://www.benoy.com/projects/changsha-ifs'},
 {id:'west-tip',a:[-2818.66,516.01],b:[-2818.38,523.12],profile:'west-shield',photo:'https://www.benoy.com/projects/changsha-ifs'},
 {id:'southwest',a:[-2818.38,523.12],b:[-2773.37,524.72],profile:'dark-return',photo:'https://www.benoy.com/projects/changsha-ifs'},
 {id:'court-west',a:[-2749.77,499.04],b:[-2711.34,499.39],profile:'gallery',photo:architect},
 {id:'court-east',a:[-2710.27,495.59],b:[-2658.41,496.56],profile:'gallery',photo:architect},
 {id:'south-retail',a:[-2568.89,543.45],b:[-2448.33,541.36],profile:'street',photo:architect}
];
const L=(id,offset=0)=>({id,offset}),P=(parameter,offset=0)=>({parameter,offset});
const glazing={material:'podiumGlass',module:{pattern:'glazing',floorHeight:{from:'L1',to:'L2'}}};
// These are place observations expressed as data. The compiler, wall mapping
// and finish modules contain no Changsha building ID or named-level special case.
export const WUYI_FACADE_AUDIT = Object.freeze({
  '52072595': Object.freeze({
    name: '平和堂百货',
    verifiedForegroundOverpass: '五一大道高架桥（真实高架路面与桥墩，保留原位与结构）',
    verifiedFacadeSign: '平和堂北侧优衣库三层门店招牌（2025-09-26 后实景标牌，保留原位）',
  }),
});
export const WUYI_FACADE_PROFILES={
 'west-shield':[
  {from:'L1',to:P('westTop'),...glazing},
  {from:P('westTop'),to:L('L5',-1.8),material:'podiumStone'},
  {from:L('L5',-1.8),to:'L5',material:'facadeMetal',relief:{horizontal:{material:'facadeMetal',spacing:.38,width:.065,depth:.2}}},
  {from:'L5',to:'ROOF',material:'podiumStone',relief:{slots:{material:'facadeLight',spacing:13,width:2.8,height:.15,depth:.07,rows:[L('L5',2),L('L6',2),L('L7',2),L('ROOF',-1.4)]}}}
 ],
 'dark-return':[
  {from:'L1',to:P('cornerTop'),...glazing},
  {from:P('cornerTop'),to:L('L5',-1.8),material:'podiumStone'},
  {from:L('L5',-1.8),to:'ROOF',material:'facadeMetal',relief:{vertical:{material:'facadeMetal',spacing:2.8,width:.055,depth:.11}},
   labels:[{text:'IFS',alongFraction:.22,atHeight:L('L7',-3.1),width:10,height:3.6},{text:'国金中心',alongFraction:.22,atHeight:L('L7',-5.3),width:7.4,height:1.2}]}
 ],
 gallery:[
  {from:'L1',to:L('L2',-.55),...glazing},{from:L('L2',-.55),to:'L2',material:'facadeMetal'},
  {from:'L2',to:L('L3',-.55),...glazing},{from:L('L3',-.55),to:'L3',material:'podiumStone'},
  {from:'L3',to:L('L4',-.6),...glazing},{from:L('L4',-.6),to:'L4',material:'facadeMetal'},
  {from:'L4',to:'L5',...glazing},{from:'L5',to:'ROOF',material:'podiumStone'}
 ],
 street:[
  {from:'L1',to:P('southTop'),...glazing},{from:P('southTop'),to:P('lowerTop',-1.8),material:'podiumStone'},
  {from:P('lowerTop',-1.8),to:P('lowerTop'),material:'facadeMetal',relief:{horizontal:{material:'facadeMetal',spacing:.3,width:.065,depth:.28}}},
  {from:P('lowerTop'),to:'ROOF',material:'podiumStone'}
 ],
 'ceramic-rim':[{from:L('ROOF',-.36),to:'ROOF',material:'heiwadoWhite',repeatWidth:1.2,repeatHeight:1.2,
  relief:{horizontal:{material:'facadePale',repeat:false,borders:true,width:.09,depth:.18}}}]
};
function sourceFrames(polygon,entry){
 return sourceFacadeWalls([polygon]).map(w=>({...w,a:[w.a[0]-entry.originX,w.a[1]-entry.originZ],b:[w.b[0]-entry.originX,w.b[1]-entry.originZ],normal:[w.nx,w.nz],worldA:w.a,worldB:w.b}));
}
export function wuyiFacadeRegions({id,polygon,entry,heightMeters,baseElevation=0,frontages=[],lowerTop,volumes=[],levels=WUYI_LEVELS[id]}){
 if(!Number.isFinite(heightMeters)||heightMeters<=0)throw new RangeError('Invalid place facade height');
 if(levels&&Math.abs(heightMeters-levels.topMeters)>1e-6)throw new RangeError('Facade height conflicts with level schedule');
 const frames=sourceFrames(polygon,entry),faces=[];
 if(String(id)==='52072595'){
  // The photographed pale podium parapet follows the rounded NW outline.
  for(const [i,f]of frames.entries())faces.push({...f,id:`heiwado-rim-${i}`,profile:'ceramic-rim',source:'https://www.fastretailing.com/jp/about/photolibrary/images/photolib_uqChangshaHeiwado01.jpg'});
  return compileBuildingAppearance({id:`building-${id}`,profiles:WUYI_FACADE_PROFILES,faces},{levels,topMeters:heightMeters}).regions;
 }
 if(String(id)!=='527545435')return [];
 const elevation=ref=>levelElevation(levels,ref);lowerTop??=elevation('L5');
 const top=f=>f.floorElevation-baseElevation+f.height+.35;
 const apple=frontages.find(f=>f.record.id==='ifs-apple-changsha'),street=frontages.filter(f=>f.record.id!=='ifs-apple-changsha');
 const westTop=apple?top(apple):elevation('L3')-1.8+.35,southTop=street.length?Math.max(...street.map(top)):elevation('L3')+.35;
 const selected=[...targets],west=frames.find(f=>(Math.hypot(f.worldA[0]+2822.91,f.worldA[1]-403.22)<.04||Math.hypot(f.worldB[0]+2822.91,f.worldB[1]-403.22)<.04)&&f.normal[0]<-.99);
 // The reconstructed setback walls do not lie on the source outline. Bind
 // their actual planes explicitly and restrict them to their owning volume.
 if(west)for(const volume of volumes)for(const[index,f]of sourceFrames(volume.polygon,entry).entries()){
  const distance=p=>Math.abs((p[0]-west.a[0])*west.normal[0]+(p[1]-west.a[1])*west.normal[1]);
  const offset=Math.max(distance(f.a),distance(f.b)),along=p=>(p[0]-west.a[0])*(west.b[0]-west.a[0])/west.length+(p[1]-west.a[1])*(west.b[1]-west.a[1])/west.length;
  const ends=[along(f.a),along(f.b)].sort((a,b)=>a-b);
  if(f.normal[0]*west.normal[0]+f.normal[1]*west.normal[1]>.999&&offset>.02&&offset<=3&&Math.min(west.length,ends[1])-Math.max(0,ends[0])>5)
   selected.push({id:`west-inset-${volume.id}-${index}`,a:f.worldA,b:f.worldB,profile:'west-shield',photo:'https://www.benoy.com/projects/changsha-ifs',frame:f,volumeIds:[volume.id]});
 }
 for(const target of selected){
  const near=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<.04;
  const found=target.frame??frames.find(f=>near(f.worldA,target.a)&&near(f.worldB,target.b)||near(f.worldA,target.b)&&near(f.worldB,target.a));
  if(!found)throw new RangeError(`Referenced facade edge changed: ${target.id}`);
  const f={...found,a:[target.a[0]-entry.originX,target.a[1]-entry.originZ],b:[target.b[0]-entry.originX,target.b[1]-entry.originZ]};
  faces.push({...f,id:`ifs-${target.id}`,profile:target.profile,volumeIds:target.volumeIds,source:target.photo,
   basis:'photograph-derived composition using the common named metre schedule; finish offsets and relief dimensions estimated'});
 }
 return compileBuildingAppearance({id:`building-${id}`,profiles:WUYI_FACADE_PROFILES,faces},{levels,topMeters:heightMeters,
  parameters:{westTop,southTop,cornerTop:Math.max(westTop,southTop),lowerTop}}).regions;
}
