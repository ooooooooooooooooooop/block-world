import {ACTOR_BODY} from './actor-motion.mjs';
import {furnitureHash} from './util/geom.mjs';

const CLEARANCE=ACTOR_BODY.radius+ACTOR_BODY.gap/2;
const POCKET_RULE='public-pocket-nodes-v1';
const STATION_SPACING=38;
const TILE_MARGIN=16;

const PEDESTRIAN_KINDS=new Set(['pedestrian','footway','path']);
const GREEN_KINDS=new Set(['park','grass','grassland','recreation_ground','village_green','garden','wood','forest','meadow']);
const RESTRICTED_ACCESS=new Set(['no','private','customers','delivery','permit','restricted','construction']);

const freezeDeep=obj=>{
 if(!obj||typeof obj!=='object')return obj;
 for(const value of Object.values(obj))freezeDeep(value);
 return Object.freeze(obj);
};

export const PUBLIC_FACILITY_TYPES=Object.freeze([
 'bus-shelter',
 'waste-sorting-bin',
 'drinking-fountain',
 'umbrella-rack',
 'park-pergola-bench',
 'tactile-curb-ramp',
]);

export const PUBLIC_FACILITY_SPECS=freezeDeep({
 'bus-shelter':{
  id:'bus-shelter',
  name:'长沙标准公交候车亭',
  category:'transit',
  dimensions:{
   length:3.60,
   depth:1.55,
   height:3.09,
   canopyThickness:0.14,
   postWidth:0.11,
   lightboxWidth:1.15,
   lightboxHeight:1.65,
   lightboxDepth:0.18,
   routeSlotCount:3,
   benchLength:1.72,
   benchHeight:0.45,
   benchDepth:0.44,
   bollardHeight:0.78,
   bollardRadius:0.06,
  },
  estimated:true,
  lightCount:0,
  basis:'依据长沙常规城市公交候车亭通用尺寸估算（顶棚、灯箱框、三栏线路牌槽、候车长凳、前缘防撞立柱），非实测测绘点位，0 PointLight',
 },
 'waste-sorting-bin':{
  id:'waste-sorting-bin',
  name:'长沙四分类垃圾收集箱组',
  category:'sanitation',
  dimensions:{
   length:1.88,
   depth:0.46,
   height:1.06,
   binCount:4,
   binWidth:0.42,
   binGap:0.04,
   baseHeight:0.08,
   chuteHeight:0.22,
   ashtrayHeight:0.11,
   canopyHeight:0.06,
  },
  compartments:[
   {id:'recyclable',label:'可回收物',tint:0x1d5fa7},
   {id:'kitchen',label:'厨余垃圾',tint:0x2d7a47},
   {id:'other',label:'其他垃圾',tint:0x5a6168},
   {id:'hazardous',label:'有害垃圾',tint:0xb5332a},
  ],
  estimated:true,
  lightCount:0,
  basis:'依据长沙生活垃圾四分类（可回收/厨余/其他/有害）四分体箱体、投递斜口与灭烟顶盖常见市政规格估算，非实测数据，0 PointLight',
 },
 'drinking-fountain':{
  id:'drinking-fountain',
  name:'高低双盆直饮水台',
  category:'hydration',
  dimensions:{
   length:0.92,
   depth:0.56,
   height:1.05,
   adultBasinHeight:0.92,
   childBasinHeight:0.68,
   basinWidth:0.38,
   basinDepth:0.34,
   drainBaseHeight:0.09,
   spoutHeight:0.11,
  },
  estimated:true,
  lightCount:0,
  basis:'依据市政公园与步行街高低双盆无障碍直饮水台及排水格栅底座常规尺寸估算，非实测数据，0 PointLight',
 },
 'umbrella-rack':{
  id:'umbrella-rack',
  name:'便民共享伞架与滴水盘',
  category:'rain-shelter',
  dimensions:{
   length:0.96,
   depth:0.42,
   height:0.88,
   dripTrayHeight:0.06,
   slotCount:6,
   frameWidth:0.045,
   railHeight:0.64,
   signHeight:0.18,
  },
  estimated:true,
  lightCount:0,
  basis:'依据长沙多雨气候街角及站点便民共享伞架与不锈钢滴水盘常规尺寸估算，非实测数据，0 PointLight',
 },
 'park-pergola-bench':{
  id:'park-pergola-bench',
  name:'公园花架遮阳长凳',
  category:'rest',
  dimensions:{
   length:2.20,
   depth:1.18,
   height:2.48,
   seatHeight:0.45,
   seatDepth:0.50,
   seatThickness:0.055,
   slatCount:5,
   backHeight:0.40,
   postWidth:0.10,
   rafterCount:6,
   rafterHeight:0.08,
   purlinHeight:0.06,
  },
  estimated:true,
  lightCount:0,
  basis:'依据长沙滨水与社区公园遮阳花架长凳常规构件比例估算（四柱花架顶栅、木条坐板、靠背与扶手），非实测数据，0 PointLight',
 },
 'tactile-curb-ramp':{
  id:'tactile-curb-ramp',
  name:'无障碍缘石坡道与盲道提示块',
  category:'accessibility',
  dimensions:{
   length:1.60,
   depth:1.24,
   height:0.16,
   curbHeight:0.15,
   rampSlopeSegments:4,
   flareWidth:0.28,
   tactileStripDepth:0.30,
   tactileTileSize:0.30,
   studRows:2,
  },
  estimated:true,
  lightCount:0,
  basis:'依据《无障碍设计规范》三面坡缘石坡道与警示黄盲道提示块常规尺度估算，非实测测绘点位，0 PointLight',
 },
});

const POCKET_PRESETS=freezeDeep({
 'transit-pocket':{
  id:'transit-pocket',
  label:'公交便民微节点',
  members:[
   {type:'bus-shelter',u:0,v:0,yawOffset:0},
   {type:'waste-sorting-bin',u:3.05,v:0.25,yawOffset:0},
   {type:'tactile-curb-ramp',u:-2.90,v:-0.30,yawOffset:0},
  ],
 },
 'park-rest-pocket':{
  id:'park-rest-pocket',
  label:'公园休憩便民口袋',
  members:[
   {type:'park-pergola-bench',u:0,v:0.15,yawOffset:0},
   {type:'drinking-fountain',u:1.85,v:0.05,yawOffset:0},
   {type:'waste-sorting-bin',u:-2.35,v:0.20,yawOffset:0},
  ],
 },
 'street-convenience-pocket':{
  id:'street-convenience-pocket',
  label:'街角便民服务节点',
  members:[
   {type:'waste-sorting-bin',u:0,v:0.15,yawOffset:0},
   {type:'umbrella-rack',u:1.72,v:0.15,yawOffset:0},
   {type:'drinking-fountain',u:-1.70,v:0.12,yawOffset:0},
  ],
 },
});

function sanitizeNumber(value,fallback,min=1e-4,max=100){
 return Number.isFinite(value)&&value>=min&&value<=max?value:fallback;
}

function sanitizeInt(value,fallback,min=1,max=24){
 if(!Number.isFinite(value))return fallback;
 const n=Math.round(value);
 return n>=min&&n<=max?n:fallback;
}

function sanitizeTint(value,fallback){
 if(Number.isInteger(value)&&value>=0&&value<=0xffffff)return value;
 return fallback;
}

function mergeDimensions(base,overrides){
 const merged={...base};
 if(!overrides||typeof overrides!=='object')return merged;
 for(const [key,baseVal] of Object.entries(base)){
  if(typeof baseVal!=='number')continue;
  const raw=overrides[key];
  if(!Number.isFinite(raw)||raw<=0)continue;
  if(key.endsWith('Count')||key.endsWith('Segments')||key.endsWith('Rows')){
   merged[key]=sanitizeInt(raw,baseVal,1,24);
  }else{
   merged[key]=sanitizeNumber(raw,baseVal,0.01,50);
  }
 }
 return merged;
}

function applySupportOffsets(parts,support){
 if(!support||typeof support!=='object')return parts;
 const bottomOffsets=support.bottomOffsets&&typeof support.bottomOffsets==='object'?support.bottomOffsets:null;
 const panelOffsets=support.panelOffsets&&typeof support.panelOffsets==='object'?support.panelOffsets:null;
 for(let i=0;i<parts.length;i++){
  const p=parts[i];
  const panel=panelOffsets&&p.supportPanel!=null?panelOffsets[p.supportPanel]:undefined;
  if(Number.isFinite(panel))p.position[1]+=panel;
  const offset=bottomOffsets?bottomOffsets[i]:undefined;
  if(p.grounded&&Number.isFinite(offset)){
   const top=p.position[1]+p.size[1]/2;
   const nextHeight=Math.max(0.01,top-offset);
   p.position[1]=(offset+top)/2;
   p.size[1]=nextHeight;
  }
 }
 return parts;
}

/**
 * Pure assembly function for the 6 detailed Changsha public facility types.
 * Every part uses the standard schema:
 * { role, position, size, solid, grounded, tint, estimated: true }
 * Strictly 0 PointLight. Defensive against null / non-object / NaN inputs.
 */
export function assemblePublicFacilityParts(type,options={}){
 if(typeof type!=='string'||!(type in PUBLIC_FACILITY_SPECS))return [];
 const opts=options&&typeof options==='object'?options:{};
 const spec=PUBLIC_FACILITY_SPECS[type];
 const d=mergeDimensions(spec.dimensions,opts.dimensions);
 const s=sanitizeNumber(opts.scale,1,0.1,10);
 const tints=opts.tintOverrides&&typeof opts.tintOverrides==='object'?opts.tintOverrides:{};
 const out=[];

 const addBox=(role,x,y,z,w,h,depth,solid=true,grounded=false,tint=0xd8dce0,partLabel=undefined)=>{
  const pw=Math.max(0.005,w)*s;
  const ph=Math.max(0.005,h)*s;
  const pd=Math.max(0.005,depth)*s;
  const part={
   role,
   position:[x*s,(y+h/2)*s,z*s],
   size:[pw,ph,pd],
   solid:Boolean(solid),
   grounded:Boolean(grounded),
   tint:sanitizeTint(tints[partLabel]??tints[role],tint),
   estimated:true,
  };
  if(partLabel)part.partLabel=partLabel;
  out.push(part);
  return part;
 };

 if(type==='bus-shelter'){
  const L=d.length,D=d.depth,H=d.height;
  const postW=Math.min(d.postWidth,D*0.2);
  const canopyT=Math.min(d.canopyThickness,H*0.2);
  const backZ=D*0.36;
  const frontZ=-D*0.44;
  const frameTint=0x39434c;
  const roofTint=0x4f5d6b;
  const glassTint=0x9fc2d4;
  const woodTint=0x8d633c;
  const lightboxTint=0xe8edf2;
  const routeTint=0x264f73;
  const bollardTint=0xd4a428;

  // 3 rear grounded structural posts + base flanges
  for(const x of [-L*0.44,0,L*0.44]){
   addBox('metal',x,0,backZ,postW*1.6,0.05,postW*1.6,true,true,0x2e363d,'post-flange');
   addBox('metal',x,0.05,backZ,postW,H-canopyT-0.05,postW,true,false,frameTint,'rear-post');
   // Cantilevered roof bracket arms extending towards -Z (roadside)
   addBox('metal',x,H-canopyT-0.09,0,postW*0.75,0.09,D*0.86,false,false,frameTint,'canopy-bracket');
  }

  // Cantilevered canopy deck + front/rear fascia trim + rain gutter lip
  addBox('metal',0,H-canopyT,0,L+0.24,canopyT*0.72,D,false,false,roofTint,'canopy-roof');
  addBox('metal',0,H-canopyT*0.28,0,L+0.28,canopyT*0.28,D+0.04,false,false,frameTint,'canopy-fascia');
  addBox('metal',0,H-canopyT-0.03,backZ+0.07,L+0.20,0.04,0.06,false,false,0x2b3238,'rain-gutter');

  // Lightbox housing on the right bay (0 PointLight: static reflective/sign panel)
  const lbW=Math.min(d.lightboxWidth,L*0.36);
  const lbH=Math.min(d.lightboxHeight,H-canopyT-0.28);
  const lbD=Math.min(d.lightboxDepth,0.24);
  const lbX=L*0.30;
  const lbBaseY=0.22;
  addBox('metal',lbX,0,backZ-0.04,lbW*0.82,lbBaseY,lbD*0.85,true,true,frameTint,'lightbox-plinth');
  addBox('metal',lbX,lbBaseY,backZ-0.04,lbW,lbH,lbD,true,false,frameTint,'lightbox-frame');
  addBox('sign',lbX,lbBaseY+0.08,backZ-0.04-lbD/2-0.008,lbW-0.12,lbH-0.16,0.016,false,false,lightboxTint,'lightbox-panel');

  // Route timetable slots (线路牌槽) mounted on left/center back panel
  const slotCount=sanitizeInt(d.routeSlotCount,3,1,6);
  const panelSpan=L*0.54;
  const panelCenterX=-L*0.17;
  // Back windscreen frame & glazing
  addBox('metal',panelCenterX,0.26,backZ,panelSpan,0.05,0.05,true,false,frameTint,'windscreen-lower-rail');
  addBox('metal',panelCenterX,H-canopyT-0.20,backZ,panelSpan,0.05,0.05,false,false,frameTint,'windscreen-upper-rail');
  addBox('glass',panelCenterX,0.31,backZ,panelSpan-0.08,H-canopyT-0.52,0.025,true,false,glassTint,'windscreen-glass');

  const slotW=Math.min(0.42,(panelSpan-0.22)/slotCount-0.06);
  for(let i=0;i<slotCount;i++){
   const sx=panelCenterX-panelSpan/2+0.14+(i+0.5)*((panelSpan-0.28)/slotCount);
   addBox('metal',sx,1.08,backZ-0.045,slotW+0.03,0.68,0.04,false,false,frameTint,'route-slot-frame');
   addBox('sign',sx,1.11,backZ-0.068,slotW-0.02,0.62,0.012,false,false,routeTint,'route-slot-card');
  }

  // Waiting bench (候车长凳) under the shelter
  const benchL=Math.min(d.benchLength,panelSpan-0.12);
  const benchH=Math.min(d.benchHeight,0.55);
  const benchD=Math.min(d.benchDepth,0.52);
  const benchZ=backZ-benchD*0.62;
  for(const lx of [panelCenterX-benchL*0.38,panelCenterX+benchL*0.38]){
   addBox('metal',lx,0,benchZ,0.055,benchH-0.045,benchD*0.76,true,true,frameTint,'bench-leg');
  }
  for(let i=0;i<4;i++){
   const sz=benchZ-benchD/2+(i+0.5)*(benchD/4);
   addBox('wood',panelCenterX,benchH-0.045,sz,benchL,0.045,benchD/4*0.82,true,false,woodTint,'bench-slat');
  }

  // Front safety bollards (防撞立柱) at curbside corners
  const bolH=Math.min(d.bollardHeight,1.0);
  const bolD=Math.max(0.08,d.bollardRadius*2);
  for(const bx of [-L*0.46,L*0.46]){
   addBox('metal',bx,0,frontZ,bolD,bolH-0.12,bolD,true,true,frameTint,'safety-bollard');
   addBox('sign',bx,bolH-0.18,frontZ,bolD+0.008,0.07,bolD+0.008,false,false,bollardTint,'bollard-reflective-band');
   addBox('metal',bx,bolH-0.12,frontZ,bolD*0.92,0.12,bolD*0.92,true,false,0x6e7882,'bollard-cap');
  }
 }else if(type==='waste-sorting-bin'){
  const L=d.length,D=d.depth,H=d.height;
  const binCount=sanitizeInt(d.binCount,4,1,6);
  const gap=Math.min(d.binGap,0.08);
  const baseH=Math.min(d.baseHeight,H*0.2);
  const chuteH=Math.min(d.chuteHeight,H*0.3);
  const ashtrayH=Math.min(d.ashtrayHeight,H*0.18);
  const canopyH=Math.min(d.canopyHeight,0.12);
  const bodyH=Math.max(0.32,H-baseH-chuteH-canopyH);
  const binW=(L-gap*(binCount-1))/binCount;
  const comps=PUBLIC_FACILITY_SPECS['waste-sorting-bin'].compartments;

  // Grounded drainage plinth frame
  addBox('metal',0,0,0,L+0.04,baseH,D+0.02,true,true,0x333940,'sorting-base');

  // Four-compartment bodies + angled/stepped投递斜口 + color signage plates
  for(let i=0;i<binCount;i++){
   const comp=comps[i%comps.length];
   const bx=-L/2+binW/2+i*(binW+gap);
   addBox('metal',bx,baseH,0,binW,bodyH,D,true,false,comp.tint,`bin-body-${comp.id}`);
   // Front category badge plate
   addBox('sign',bx,baseH+bodyH*0.52,-D/2-0.008,binW*0.72,bodyH*0.34,0.014,false,false,0xf2f4f6,`bin-label-${comp.id}`);
   // Stepped delivery chute hood (投递斜口)
   addBox('metal',bx,baseH+bodyH,D*0.10,binW*0.96,chuteH*0.62,D*0.76,true,false,comp.tint,`bin-chute-back-${comp.id}`);
   addBox('metal',bx,baseH+bodyH+chuteH*0.56,D*0.02,binW*0.96,chuteH*0.44,D*0.90,true,false,0x2f353b,`bin-chute-lip-${comp.id}`);
   // Dark inner chute slot recess
   addBox('metal',bx,baseH+bodyH+0.03,-D*0.34,binW*0.66,chuteH*0.42,0.06,false,false,0x191d22,`bin-chute-slot-${comp.id}`);
  }

  // Shared rain hood & integrated ashtray top cap (灭烟顶盖)
  addBox('metal',0,baseH+bodyH+chuteH,0,L+0.08,canopyH,D+0.08,true,false,0x454e57,'sorting-canopy');
  const ashX=L/2-binW*0.45;
  addBox('metal',ashX,baseH+bodyH+chuteH+canopyH,0,binW*0.58,ashtrayH,D*0.56,true,false,0x66707a,'ashtray-body');
  addBox('metal',ashX,baseH+bodyH+chuteH+canopyH+ashtrayH-0.018,0,binW*0.44,0.018,D*0.42,false,false,0x202428,'ashtray-grate');
 }else if(type==='drinking-fountain'){
  const L=d.length,D=d.depth;
  const baseH=Math.min(d.drainBaseHeight,0.16);
  const adultH=Math.max(0.70,d.adultBasinHeight);
  const childH=Math.max(0.48,Math.min(d.childBasinHeight,adultH-0.14));
  const basinW=Math.min(d.basinWidth,L*0.46);
  const basinD=Math.min(d.basinDepth,D*0.72);
  const spoutH=Math.min(d.spoutHeight,0.18);
  const steelTint=0xc6cfd6;
  const darkSteel=0x4b5661;
  const stoneTint=0x8c9499;

  // Grounded drainage plinth & splash grate
  addBox('stone',0,0,0,L,baseH,D,true,true,stoneTint,'drain-base');
  addBox('metal',0,baseH-0.012,-D*0.18,L*0.76,0.016,D*0.34,false,false,darkSteel,'drain-grate');

  // High adult basin pedestal + bowl + bubbler spout + push button
  const adultX=-L*0.24;
  addBox('metal',adultX,baseH,D*0.06,basinW*0.56,adultH-baseH-0.12,basinD*0.62,true,false,darkSteel,'adult-pedestal');
  addBox('metal',adultX,adultH-0.12,0,basinW,0.12,basinD,true,false,steelTint,'adult-basin');
  addBox('metal',adultX,adultH-0.03,0,basinW*0.76,0.025,basinD*0.72,false,false,0x7e8a94,'adult-bowl-inner');
  addBox('metal',adultX,adultH,basinD*0.26,0.035,spoutH,0.045,false,false,0xdbe3e9,'adult-spout');
  addBox('metal',adultX,adultH-0.06,-basinD/2-0.012,0.05,0.04,0.022,false,false,0x2f7ea6,'adult-button');

  // Low child/wheelchair basin pedestal + cantilevered bowl + bubbler spout
  const childX=L*0.24;
  addBox('metal',childX,baseH,D*0.08,basinW*0.50,childH-baseH-0.10,basinD*0.56,true,false,darkSteel,'child-pedestal');
  addBox('metal',childX,childH-0.10,-0.02,basinW*0.92,0.10,basinD*0.92,true,false,steelTint,'child-basin');
  addBox('metal',childX,childH-0.025,-0.02,basinW*0.70,0.022,basinD*0.68,false,false,0x7e8a94,'child-bowl-inner');
  addBox('metal',childX,childH,basinD*0.22,0.032,spoutH*0.88,0.04,false,false,0xdbe3e9,'child-spout');
  addBox('metal',childX,childH-0.05,-basinD*0.46-0.012,0.048,0.038,0.02,false,false,0x2f7ea6,'child-button');

  // Rear splashback & water-quality sign header
  addBox('metal',0,baseH,D*0.36,L*0.86,adultH+0.13-baseH,0.055,true,false,darkSteel,'fountain-backplate');
  addBox('sign',0,adultH+0.02,D*0.32,L*0.58,0.14,0.014,false,false,0xe8f3f8,'fountain-sign');
 }else if(type==='umbrella-rack'){
  const L=d.length,D=d.depth,H=d.height;
  const trayH=Math.min(d.dripTrayHeight,0.12);
  const frameW=Math.min(d.frameWidth,0.08);
  const railH=Math.min(d.railHeight,H-0.12);
  const slots=sanitizeInt(d.slotCount,6,2,12);
  const frameTint=0x3f4a54;
  const trayTint=0x9ba7b2;
  const accentTint=0x2a7b9b;

  // Grounded drip tray (滴水盘) with raised perimeter rim
  addBox('metal',0,0,0,L,trayH*0.55,D,true,true,trayTint,'drip-tray-base');
  addBox('metal',0,trayH*0.55,-D/2+0.015,L,trayH*0.45,0.03,true,false,frameTint,'drip-tray-front-rim');
  addBox('metal',0,trayH*0.55,D/2-0.015,L,trayH*0.45,0.03,true,false,frameTint,'drip-tray-back-rim');

  // 4 corner uprights
  for(const x of [-L/2+frameW/2,L/2-frameW/2]){
   for(const z of [-D/2+frameW/2,D/2-frameW/2]){
    addBox('metal',x,trayH,z,frameW,railH-trayH,frameW,true,false,frameTint,'rack-post');
   }
  }
  // Upper perimeter guide rails
  addBox('metal',0,railH-frameW,-D/2+frameW/2,L,frameW,frameW,true,false,frameTint,'rack-front-rail');
  addBox('metal',0,railH-frameW,D/2-frameW/2,L,frameW,frameW,true,false,frameTint,'rack-back-rail');
  for(const x of [-L/2+frameW/2,L/2-frameW/2]){
   addBox('metal',x,railH-frameW,0,frameW,frameW,D,true,false,frameTint,'rack-side-rail');
  }

  // Slot divider bars (共享伞格栅)
  const innerL=L-frameW*2;
  for(let i=1;i<slots;i++){
   const dx=-innerL/2+(i/slots)*innerL;
   addBox('metal',dx,railH-frameW*0.8,0,0.022,frameW*0.8,D-frameW*2,false,false,accentTint,'slot-divider');
  }

  // Rear instruction header board (便民共享伞提示牌)
  const signH=Math.min(d.signHeight,Math.max(0.10,H-railH));
  addBox('metal',0,railH,D/2-frameW/2,L*0.86,signH,0.035,true,false,frameTint,'rack-sign-frame');
  addBox('sign',0,railH+0.02,D/2-frameW/2-0.022,L*0.78,signH-0.04,0.012,false,false,0xf2f6f9,'rack-sign-face');
 }else if(type==='park-pergola-bench'){
  const L=d.length,D=d.depth,H=d.height;
  const postW=Math.min(d.postWidth,0.16);
  const seatH=Math.min(d.seatHeight,0.58);
  const seatD=Math.min(d.seatDepth,D*0.58);
  const seatT=Math.min(d.seatThickness,seatH*0.35);
  const slatCount=sanitizeInt(d.slatCount,5,2,10);
  const backH=Math.min(d.backHeight,0.55);
  const rafterCount=sanitizeInt(d.rafterCount,6,2,12);
  const rafterH=Math.min(d.rafterHeight,0.14);
  const purlinH=Math.min(d.purlinHeight,0.12);
  const woodTint=0x8e623a;
  const darkWood=0x6b4728;
  const metalTint=0x3c454e;
  const stoneTint=0x9a9f9b;

  // 4 grounded pergola posts with stone plinth bases
  const postX=L/2-postW*0.75;
  const postZ=D/2-postW*0.75;
  for(const sx of [-1,1]){
   for(const sz of [-1,1]){
    addBox('stone',sx*postX,0,sz*postZ,postW*1.45,0.14,postW*1.45,true,true,stoneTint,'pergola-plinth');
    addBox('wood',sx*postX,0.14,sz*postZ,postW,H-rafterH-purlinH-0.14,postW,true,false,darkWood,'pergola-post');
   }
  }

  // Overhead longitudinal beams (purlins) + transverse shade rafters (遮阳花架横梁)
  const beamY=H-rafterH-purlinH;
  for(const sz of [-1,1]){
   addBox('wood',0,beamY,sz*postZ,L+0.18,purlinH,postW*0.95,false,false,darkWood,'pergola-purlin');
  }
  for(let i=0;i<rafterCount;i++){
   const rx=-L/2+0.10+(rafterCount===1?L/2:i*((L-0.20)/(rafterCount-1)));
   addBox('wood',rx,H-rafterH,0,0.065,rafterH,D+0.18,false,false,woodTint,'pergola-rafter');
  }

  // Bench frame, seat slats, armrests, and backrest slats
  const benchL=L-postW*2.4;
  const benchZ=D*0.10;
  for(const sx of [-1,1]){
   const lx=sx*(benchL*0.40);
   addBox('metal',lx,0,benchZ-seatD*0.30,0.06,seatH-seatT,0.06,true,true,metalTint,'bench-front-leg');
   addBox('metal',lx,0,benchZ+seatD*0.30,0.06,seatH-seatT,0.06,true,true,metalTint,'bench-rear-leg');
   addBox('metal',lx,seatH-seatT-0.05,benchZ,0.06,0.05,seatD*0.84,true,false,metalTint,'bench-seat-rail');
   // Armrests
   addBox('metal',lx,seatH,benchZ,0.05,0.20,0.05,true,false,metalTint,'bench-arm-post');
   addBox('wood',lx,seatH+0.18,benchZ,0.065,0.04,seatD*0.92,true,false,woodTint,'bench-armrest');
  }
  for(let i=0;i<slatCount;i++){
   const sz=benchZ-seatD/2+(i+0.5)*(seatD/slatCount);
   addBox('wood',0,seatH-seatT,sz,benchL,seatT,(seatD/slatCount)*0.82,true,false,woodTint,'bench-seat-slat');
  }
  for(let i=0;i<3;i++){
   const f=(i+0.5)/3;
   addBox('wood',0,seatH+f*backH-0.025,benchZ+seatD*0.44+f*0.06,benchL,0.055,0.045,true,false,woodTint,'bench-back-slat');
  }
 }else if(type==='tactile-curb-ramp'){
  const L=d.length,D=d.depth;
  const curbH=Math.min(d.curbHeight,0.22);
  const segs=sanitizeInt(d.rampSlopeSegments,4,2,8);
  const flareW=Math.min(d.flareWidth,L*0.25);
  const tactileD=Math.min(d.tactileStripDepth,D*0.38);
  const rampL=Math.max(0.60,L-flareW*2);
  const rampD=Math.max(0.45,D-tactileD);
  const concreteTint=0xb7bcc0;
  const curbTint=0x8d9398;
  const tactileTint=0xd8b32a;

  // Stepped flush ramp segments sloping from curbH (at +Z sidewalk) down to flush (at -Z street)
  const segD=rampD/segs;
  for(let i=0;i<segs;i++){
   const frac=(i+1)/segs;
   const h=Math.max(0.025,curbH*frac);
   const z=-D/2+(i+0.5)*segD;
   addBox('stone',0,0,z,rampL,h,segD+0.004,false,true,concreteTint,'ramp-segment');
   // Left and right flared side wings (三面坡翼缘)
   for(const sx of [-1,1]){
    addBox('stone',sx*(rampL/2+flareW/2),0,z,flareW,Math.max(0.03,curbH*(0.45+0.55*frac)),segD+0.004,false,true,curbTint,'ramp-flare');
   }
  }

  // Tactile warning blister tiles (警示黄盲道提示块) at top landing (+Z)
  const landingZ=D/2-tactileD/2;
  const tileSize=Math.min(d.tactileTileSize,tactileD);
  const tileCount=Math.max(2,Math.ceil(rampL/tileSize));
  const actualTileW=rampL/tileCount;
  for(let i=0;i<tileCount;i++){
   const tx=-rampL/2+(i+0.5)*actualTileW;
   addBox('stone',tx,0,landingZ,actualTileW-0.006,curbH,tactileD,false,true,tactileTint,'tactile-warning-tile');
   // Raised blister stud rows (盲道圆点凸起)
   const rows=sanitizeInt(d.studRows,2,1,4);
   for(let r=0;r<rows;r++){
    const rz=landingZ-tactileD*0.26+(rows===1?0:r*(tactileD*0.52/(rows-1)));
    addBox('stone',tx,curbH,rz,actualTileW*0.76,0.008,0.035,false,false,0xe8c43a,'tactile-blister-row');
   }
  }
 }

 return applySupportOffsets(out,opts.support);
}

export function facilityFootprintBounds(type,options={}){
 if(typeof type!=='string'||!(type in PUBLIC_FACILITY_SPECS))return null;
 const opts=options&&typeof options==='object'?options:{};
 const spec=PUBLIC_FACILITY_SPECS[type];
 const d=mergeDimensions(spec.dimensions,opts.dimensions);
 const s=sanitizeNumber(opts.scale,1,0.1,10);
 const halfAlong=(d.length*s)/2;
 const halfAcross=(d.depth*s)/2;
 const height=d.height*s;
 return {halfAlong,halfAcross,height,radius:Math.hypot(halfAlong,halfAcross)};
}

/**
 * Samples terrain under every grounded part of a facility and computes
 * slope-conforming support offsets. Returns null if terrain is invalid or too steep.
 */
export function groundFacilityParts(parts,placement,heightAt,options={}){
 if(!Array.isArray(parts)||!parts.length||!placement||typeof placement!=='object'||typeof heightAt!=='function')return null;
 const opts=options&&typeof options==='object'?options:{};
 const maxFootSlope=Number.isFinite(opts.maxFootSlope)&&opts.maxFootSlope>=0?opts.maxFootSlope:0.06;
 const maxSpan=Number.isFinite(opts.maxSpan)&&opts.maxSpan>=0?opts.maxSpan:0.24;
 const {x,z,yaw=0}=placement;
 if(!Number.isFinite(x)||!Number.isFinite(z)||!Number.isFinite(yaw))return null;
 const c=Math.cos(yaw),s=Math.sin(yaw);
 const bottoms={};
 let highest=-Infinity,lowest=Infinity,groundedCount=0;

 for(let i=0;i<parts.length;i++){
  const p=parts[i];
  if(!p||typeof p!=='object'||!Array.isArray(p.position)||p.position.length<3||!Array.isArray(p.size)||p.size.length<3)return null;
  if(!Number.isFinite(p.position[0])||!Number.isFinite(p.position[1])||!Number.isFinite(p.position[2]))return null;
  if(!Number.isFinite(p.size[0])||!Number.isFinite(p.size[1])||!Number.isFinite(p.size[2])||p.size[0]<=0||p.size[1]<=0||p.size[2]<=0)return null;
  if(!p.grounded)continue;
  groundedCount++;
  const [px,,pz]=p.position;
  const hx=p.size[0]/2,hz=p.size[2]/2;
  const sampleOffsets=[[0,0],[-hx,-hz],[hx,-hz],[hx,hz],[-hx,hz]];
  let footLow=Infinity,footHigh=-Infinity;
  for(const [dx,dz] of sampleOffsets){
   const lx=px+dx,lz=pz+dz;
   const wx=x+c*lx+s*lz;
   const wz=z-s*lx+c*lz;
   if(!Number.isFinite(wx)||!Number.isFinite(wz))return null;
   const h=heightAt(wx,wz);
   if(!Number.isFinite(h))return null;
   if(h<footLow)footLow=h;
   if(h>footHigh)footHigh=h;
  }
  if(footHigh-footLow>maxFootSlope)return null;
  bottoms[i]=footLow;
  if(footHigh>highest)highest=footHigh;
  if(footLow<lowest)lowest=footLow;
 }

 if(groundedCount===0||!Number.isFinite(highest)||!Number.isFinite(lowest))return null;
 const range=highest-lowest;
 if(range>maxSpan)return null;
 const bottomOffsets={};
 for(const [i,h] of Object.entries(bottoms))bottomOffsets[i]=h-highest;
 return {
  y:highest,
  support:{
   bottomOffsets,
   panelOffsets:{},
   range,
   basis:'Ground surface estimate sampled at facility grounded feet and plinth corners',
  },
 };
}

export function buildPublicFacilityDescriptor(type,placement={},options={}){
 if(typeof type!=='string'||!(type in PUBLIC_FACILITY_SPECS))return null;
 if(!placement||typeof placement!=='object')return null;
 const x=placement.x,z=placement.z;
 if(!Number.isFinite(x)||!Number.isFinite(z))return null;
 const yaw=Number.isFinite(placement.yaw)?placement.yaw:0;
 const y=Number.isFinite(placement.y)?placement.y:0;
 const opts=options&&typeof options==='object'?options:{};
 const scale=sanitizeNumber(placement.scale??opts.scale,1,0.1,10);
 const spec=PUBLIC_FACILITY_SPECS[type];
 const dimensions=mergeDimensions(spec.dimensions,placement.dimensions??opts.dimensions);
 const support=placement.support??opts.support??null;
 const parts=assemblePublicFacilityParts(type,{scale,dimensions,support,tintOverrides:opts.tintOverrides});
 const bounds=facilityFootprintBounds(type,{scale,dimensions});
 return {
  id:typeof placement.id==='string'&&placement.id?placement.id:`${type}:${Math.round(x*10)}:${Math.round(z*10)}`,
  type,
  name:spec.name,
  category:spec.category,
  x,
  y,
  z,
  yaw,
  scale,
  dimensions,
  bounds,
  support,
  parts,
  estimated:true,
  basis:placement.basis??spec.basis,
  pointLightCount:0,
 };
}

// --- Geometry & clearance helpers for deterministic pocket generation ---

function ringRelation(ring,x,z,r){
 if(!Array.isArray(ring)||ring.length<3)return 0;
 let inside=false;
 for(let i=0,j=ring.length-1;i<ring.length;j=i++){
  const a=ring[j],b=ring[i];
  if(!Array.isArray(a)||!Array.isArray(b))continue;
  const ax=a[0],az=a[1],bx=b[0],bz=b[1];
  if(!Number.isFinite(ax)||!Number.isFinite(az)||!Number.isFinite(bx)||!Number.isFinite(bz))continue;
  if((az>z)!==(bz>z)&&x<(bx-ax)*(z-az)/((bz-az)||1e-12)+ax)inside=!inside;
  if(x+r<Math.min(ax,bx)||x-r>Math.max(ax,bx)||z+r<Math.min(az,bz)||z-r>Math.max(az,bz))continue;
  const dx=bx-ax,dz=bz-az;
  const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1)));
  if(Math.hypot(x-ax-t*dx,z-az-t*dz)<r)return 2;
 }
 return Number(inside);
}

function pointTouchesRegion(region,x,z,r){
 if(!region||!Array.isArray(region.polygon))return false;
 const out=ringRelation(region.polygon,x,z,r);
 if(out===2)return true;
 let inHole=false;
 for(const hole of region.holes??[]){
  const rel=ringRelation(hole,x,z,r);
  if(rel===2)return true;
  if(rel===1)inHole=true;
 }
 return out===1&&!inHole;
}

function boxCorners(box){
 const {x,z,alongX,alongZ,halfAlong:a,halfAcross:b}=box;
 return [
  {x:x-a*alongX+b*alongZ,z:z-a*alongZ-b*alongX},
  {x:x+a*alongX+b*alongZ,z:z+a*alongZ-b*alongX},
  {x:x+a*alongX-b*alongZ,z:z+a*alongZ+b*alongX},
  {x:x-a*alongX-b*alongZ,z:z-a*alongZ+b*alongX},
 ];
}

function distPointToOBB(px,pz,box){
 const dx=px-box.x,dz=pz-box.z;
 const u=dx*box.alongX+dz*box.alongZ;
 const v=dz*box.alongX-dx*box.alongZ;
 const du=Math.max(0,Math.abs(u)-box.halfAlong);
 const dv=Math.max(0,Math.abs(v)-box.halfAcross);
 return Math.hypot(du,dv);
}

function onSegment2D(px,pz,qx,qz,rx,rz){
 return qx>=Math.min(px,rx)-1e-9&&qx<=Math.max(px,rx)+1e-9&&
  qz>=Math.min(pz,rz)-1e-9&&qz<=Math.max(pz,rz)+1e-9;
}

function segmentsIntersect(ax,az,bx,bz,cx,cz,dx,dz){
 if(Math.max(ax,bx)<Math.min(cx,dx)-1e-9||Math.max(cx,dx)<Math.min(ax,bx)-1e-9||
  Math.max(az,bz)<Math.min(cz,dz)-1e-9||Math.max(cz,dz)<Math.min(az,bz)-1e-9){
  return false;
 }
 const d1=(bx-ax)*(cz-az)-(bz-az)*(cx-ax);
 const d2=(bx-ax)*(dz-az)-(bz-az)*(dx-ax);
 const d3=(dx-cx)*(az-cz)-(dz-cz)*(ax-cx);
 const d4=(dx-cx)*(bz-cz)-(dz-cz)*(bx-cx);
 if(((d1>1e-9&&d2<-1e-9)||(d1<-1e-9&&d2>1e-9))&&((d3>1e-9&&d4<-1e-9)||(d3<-1e-9&&d4>1e-9)))return true;
 if(Math.abs(d1)<=1e-9&&onSegment2D(ax,az,cx,cz,bx,bz))return true;
 if(Math.abs(d2)<=1e-9&&onSegment2D(ax,az,dx,dz,bx,bz))return true;
 if(Math.abs(d3)<=1e-9&&onSegment2D(cx,cz,ax,az,dx,dz))return true;
 if(Math.abs(d4)<=1e-9&&onSegment2D(cx,cz,bx,bz,dx,dz))return true;
 return false;
}

function boxTouchesRegion(box,region,margin=CLEARANCE){
 if(!region||!Array.isArray(region.polygon)||region.polygon.length<3)return false;
 const broadRadius=Math.hypot(box.halfAlong,box.halfAcross)+margin;
 if(!pointTouchesRegion(region,box.x,box.z,broadRadius))return false;
 if(pointTouchesRegion(region,box.x,box.z,margin))return true;
 const corners=boxCorners(box);
 if(corners.some(p=>pointTouchesRegion(region,p.x,p.z,margin)))return true;
 const rings=[region.polygon,...(Array.isArray(region.holes)?region.holes:[])];
 for(const ring of rings){
  if(!Array.isArray(ring)||ring.length<3)continue;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
   const a=ring[j],b=ring[i];
   if(!Array.isArray(a)||!Array.isArray(b))continue;
   const ax=a[0],az=a[1],bx=b[0],bz=b[1];
   if(!Number.isFinite(ax)||!Number.isFinite(az)||!Number.isFinite(bx)||!Number.isFinite(bz))continue;
   const dist=distPointToOBB(ax,az,box);
   if(margin>0?dist<margin:dist<=0)return true;
   for(let k=0;k<4;k++){
    const c0=corners[k],c1=corners[(k+1)%4];
    if(segmentsIntersect(ax,az,bx,bz,c0.x,c0.z,c1.x,c1.z))return true;
   }
  }
 }
 return false;
}

function boxesOverlap(a,b,margin=CLEARANCE){
 if(!b||typeof b!=='object')return false;
 if(!Number.isFinite(b.x)||!Number.isFinite(b.z))return false;
 if(Number.isFinite(b.radius)){
  const dx=b.x-a.x,dz=b.z-a.z;
  const lu=Math.max(0,Math.abs(dx*a.alongX+dz*a.alongZ)-a.halfAlong);
  const lv=Math.max(0,Math.abs(dz*a.alongX-dx*a.alongZ)-a.halfAcross);
  return Math.hypot(lu,lv)<b.radius+margin;
 }
 const u=Number.isFinite(b.alongX)?b.alongX:1;
 const v=Number.isFinite(b.alongZ)?b.alongZ:0;
 const ha=Number.isFinite(b.halfAlong)?b.halfAlong:Number.isFinite(b.halfX)?b.halfX:0.5;
 const hb=Number.isFinite(b.halfAcross)?b.halfAcross:Number.isFinite(b.halfZ)?b.halfZ:0.5;
 const dx=b.x-a.x,dz=b.z-a.z;
 const c=Math.abs(u*a.alongX+v*a.alongZ);
 const s=Math.abs(v*a.alongX-u*a.alongZ);
 return Math.abs(dx*a.alongX+dz*a.alongZ)<a.halfAlong+ha*c+hb*s+margin&&
  Math.abs(dz*a.alongX-dx*a.alongZ)<a.halfAcross+ha*s+hb*c+margin&&
  Math.abs(dx*u+dz*v)<ha+a.halfAlong*c+a.halfAcross*s+margin&&
  Math.abs(dz*u-dx*v)<hb+a.halfAlong*s+a.halfAcross*c+margin;
}

function isEligiblePocketRoad(road){
 if(!road||typeof road!=='object')return false;
 if(!PEDESTRIAN_KINDS.has(road.kind))return false;
 if(road.bridge||road.tunnel||road.walkable===false||road.areaSpine)return false;
 const tags=road.sourceTags&&typeof road.sourceTags==='object'?road.sourceTags:{};
 if(Number(road.layer??tags.layer??0)!==0)return false;
 if(RESTRICTED_ACCESS.has(tags.access)||RESTRICTED_ACCESS.has(tags.foot))return false;
 if(tags.footway==='crossing'||tags.path==='crossing')return false;
 if(!Array.isArray(road.points)||road.points.length<2)return false;
 return road.points.every(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.z));
}

function roadKeyOf(road){
 return typeof road.sourceKey==='string'&&road.sourceKey?road.sourceKey:`way/${road.id??'0'}`;
}

function sampleRoadStations(road){
 const pts=road.points;
 const cum=[0];
 for(let i=1;i<pts.length;i++){
  cum.push(cum[i-1]+Math.hypot(pts[i].x-pts[i-1].x,pts[i].z-pts[i-1].z));
 }
 const total=cum[cum.length-1];
 if(!(total>=12))return [];
 const key=roadKeyOf(road);
 const phase=(furnitureHash(`pocket:${key}`)/2**32)*STATION_SPACING;
 const stations=[];
 let seg=1;
 for(let idx=Math.max(0,Math.ceil((6-phase)/STATION_SPACING));;idx++){
  const dist=phase+idx*STATION_SPACING;
  if(dist>total-6)break;
  while(seg<cum.length-1&&cum[seg]<dist)seg++;
  const a=pts[seg-1],b=pts[seg];
  const segLen=cum[seg]-cum[seg-1];
  if(segLen<0.05)continue;
  const t=(dist-cum[seg-1])/segLen;
  const tx=(b.x-a.x)/segLen,tz=(b.z-a.z)/segLen;
  const nx=-tz,nz=tx;
  stations.push({
   key,
   index:idx,
   distance:dist,
   x:a.x+(b.x-a.x)*t,
   z:a.z+(b.z-a.z)*t,
   tx,tz,nx,nz,
  });
 }
 return stations;
}

/**
 * Deterministic micro-rest pocket node generator along eligible sidewalk / park edges.
 * Enforces ACTOR_BODY clearance, terrain grounding support, and non-intrusion against
 * water, buildings, underground/ground openings, and occupied obstacles.
 * Defensive against null / non-object / NaN inputs.
 */
export function generatePublicPocketNodes(entry,options={}){
 const rejectedCounts={};
 const reject=reason=>{rejectedCounts[reason]=(rejectedCounts[reason]??0)+1;};
 const emptyResult=(roads=0,stations=0)=>({
  nodes:[],
  facilities:[],
  diagnostics:{
   rule:POCKET_RULE,
   roads,
   stations,
   acceptedNodes:0,
   rejectedCounts,
   pointLightCount:0,
  },
 });

 if(!entry||typeof entry!=='object')return emptyResult();
 const opts=options&&typeof options==='object'?options:{};
 const heightAt=typeof opts.heightAt==='function'?opts.heightAt:null;
 if(!heightAt){reject('missing-heightAt');return emptyResult();}

 const rawRoads=Array.isArray(entry.roads)?entry.roads:[];
 const roads=rawRoads.filter(isEligiblePocketRoad)
  .sort((a,b)=>roadKeyOf(a).localeCompare(roadKeyOf(b))||(a.stations?.[0]??0)-(b.stations?.[0]??0));
 if(!roads.length)return emptyResult(0,0);

 const waterRegions=[
  ...(Array.isArray(entry.water)?entry.water:[]),
  ...(Array.isArray(opts.water)?opts.water:[]),
 ].filter(r=>r&&Array.isArray(r.polygon)&&r.polygon.length>=3);

 const buildingRegions=[
  ...(Array.isArray(entry.buildings)?entry.buildings:[]),
  ...(Array.isArray(opts.buildings)?opts.buildings:[]),
 ].filter(r=>r&&Array.isArray(r.polygon)&&r.polygon.length>=3);

 const landuseRegions=(Array.isArray(entry.landuse)?entry.landuse:[])
  .filter(r=>r&&GREEN_KINDS.has(r.kind)&&Array.isArray(r.polygon)&&r.polygon.length>=3);

 const groundOpenings=opts.groundOpenings??entry.groundOpenings??null;
 const openingPolygons=typeof groundOpenings?.evidence==='function'
  ?(groundOpenings.evidence()??[]).filter(o=>o&&Array.isArray(o.polygon)&&(!o.layers||o.layers.includes('ground')))
  :[];

 const reserved=typeof opts.reserved==='function'?opts.reserved:()=>false;
 const maxNodes=sanitizeInt(opts.maxNodes,6,1,32);
 const minNodeSpacing=sanitizeNumber(opts.minNodeSpacing,28,6,200);

 const hasTileBounds=Number.isFinite(entry.originX)&&Number.isFinite(entry.originZ)&&Number.isFinite(entry.terrain?.size)&&entry.terrain.size>0;
 const insideTile=(x,z,margin)=>{
  if(!hasTileBounds)return true;
  const size=entry.terrain.size;
  return x>=entry.originX+margin&&x<=entry.originX+size-margin&&z>=entry.originZ+margin&&z<=entry.originZ+size-margin;
 };

 const occupiedList=(Array.isArray(opts.occupied)?opts.occupied:[]).filter(o=>o&&typeof o==='object');
 const nodes=[];
 const facilities=[];
 let totalStations=0;

 for(const road of roads){
  const stations=sampleRoadStations(road);
  const halfRoadWidth=sanitizeNumber(road.width,2.4,0.6,24)/2;
  for(const st of stations){
   totalStations++;
   if(nodes.length>=maxNodes)break;
   if(!insideTile(st.x,st.z,TILE_MARGIN*0.5)){reject('tile-margin');continue;}
   if(nodes.some(n=>Math.hypot(n.x-st.x,n.z-st.z)<minNodeSpacing)){reject('node-spacing');continue;}

   const inPark=landuseRegions.some(g=>pointTouchesRegion(g,st.x,st.z,2.0));
   const hashVal=furnitureHash(`${st.key}:${st.index}`);
   const presetId=inPark
    ?'park-rest-pocket'
    :(hashVal%3===0?'transit-pocket':'street-convenience-pocket');
   const preset=POCKET_PRESETS[presetId];
   const firstSide=hashVal%2?1:-1;

   let placedNode=null;
   for(const side of [firstSide,-firstSide]){
    const setback=halfRoadWidth+CLEARANCE+1.25;
    const cx=st.x+st.nx*side*setback;
    const cz=st.z+st.nz*side*setback;
    if(!insideTile(cx,cz,TILE_MARGIN)){reject('tile-margin');continue;}

    // Front faces towards road centerline (-side * normal)
    const yaw=Math.atan2(st.nx*side,st.nz*side);
    const alongX=Math.cos(yaw),alongZ=-Math.sin(yaw);

    const candidateFacilities=[];
    const candidateBoxes=[];
    let failedReason=null;

    for(let mIdx=0;mIdx<preset.members.length;mIdx++){
     const member=preset.members[mIdx];
     const bounds=facilityFootprintBounds(member.type);
     if(!bounds){failedReason='invalid-type';break;}

     const fx=cx+member.u*alongX-member.v*alongZ;
     const fz=cz+member.u*alongZ+member.v*alongX;
     const fyaw=yaw+(member.yawOffset??0);
     const fAlongX=Math.cos(fyaw),fAlongZ=-Math.sin(fyaw);
     const fBox={x:fx,z:fz,alongX:fAlongX,alongZ:fAlongZ,halfAlong:bounds.halfAlong,halfAcross:bounds.halfAcross};

     if(!insideTile(fx,fz,TILE_MARGIN*0.6)){failedReason='tile-margin';break;}

     // Check pedestrian aisle clearance against road centerline
     const distFromRoad=Math.abs((fx-st.x)*st.nx+(fz-st.z)*st.nz);
     if(distFromRoad-bounds.halfAcross<halfRoadWidth+CLEARANCE-0.01){
      failedReason='road-clearance';break;
     }

     // Water non-intrusion
     if(waterRegions.some(w=>boxTouchesRegion(fBox,w,CLEARANCE))){failedReason='water';break;}

     // Building non-intrusion
     if(buildingRegions.some(b=>boxTouchesRegion(fBox,b,CLEARANCE))){failedReason='building';break;}

     // Grounding & slope check
     const rawParts=assemblePublicFacilityParts(member.type);
     const grounded=groundFacilityParts(rawParts,{x:fx,z:fz,yaw:fyaw},heightAt);
     if(!grounded){failedReason='support';break;}

     // Underground / surface openings check
     if(typeof groundOpenings?.at==='function'&&groundOpenings.at(fx,fz,'ground',grounded.y)){
      failedReason='ground-opening';break;
     }
     if(openingPolygons.some(op=>boxTouchesRegion(fBox,op,CLEARANCE))){
      failedReason='ground-opening';break;
     }

     // External reserved callback
     if(reserved(fx,fz,grounded.y,bounds.radius+CLEARANCE,bounds.height)){
      failedReason='reserved';break;
     }

     // Overlap with existing occupied obstacles or sibling facilities in the same pocket
     if(occupiedList.some(o=>boxesOverlap(fBox,o,CLEARANCE))){
      failedReason='occupied';break;
     }
     if(candidateBoxes.some(o=>boxesOverlap(fBox,o,0.18))){
      failedReason='self-overlap';break;
     }

     const desc=buildPublicFacilityDescriptor(member.type,{
      id:`${POCKET_RULE}:${st.key}:${st.index}:${side}:${member.type}:${mIdx}`,
      x:fx,
      y:grounded.y,
      z:fz,
      yaw:fyaw,
      support:grounded.support,
      basis:`依据步道 ${st.key} 边缘微休憩口袋 ${preset.label} 推算，非实测 GPS 点位，0 PointLight`,
     });
     if(!desc){failedReason='descriptor';break;}

     candidateFacilities.push(desc);
     candidateBoxes.push({...fBox,minY:grounded.y,maxY:grounded.y+bounds.height});
    }

    if(failedReason||candidateFacilities.length!==preset.members.length){
     reject(failedReason??'incomplete');
     continue;
    }

    const nodeY=candidateFacilities[0].y;
    placedNode={
     id:`${POCKET_RULE}:${st.key}:${st.index}:${side}:${preset.id}`,
     preset:preset.id,
     label:preset.label,
     x:cx,
     y:nodeY,
     z:cz,
     yaw,
     sourceRoadId:st.key,
     stationIndex:st.index,
     side,
     clearance:CLEARANCE,
     facilities:candidateFacilities,
     estimated:true,
     basis:`依据步道 ${st.key} 站位 ${st.index} 生成的${preset.label}组合估算，满足 ACTOR_BODY 净空与贴地支撑校验，0 PointLight`,
     pointLightCount:0,
    };
    nodes.push(placedNode);
    facilities.push(...candidateFacilities);
    occupiedList.push(...candidateBoxes);
    break;
   }
  }
  if(nodes.length>=maxNodes)break;
 }

 return {
  nodes,
  facilities,
  diagnostics:{
   rule:POCKET_RULE,
   roads:roads.length,
   stations:totalStations,
   acceptedNodes:nodes.length,
   rejectedCounts,
   pointLightCount:0,
  },
 };
}
