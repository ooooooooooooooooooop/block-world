import * as THREE from 'three';
import {createCityContext} from './city-context.mjs';
import {assemblePublicFacilityParts} from './public-facility-details.mjs';

// Finished dimensions in metres, +Y up, seat front / lamp throw towards -Z.
// Forms describe construction; observations and site coordinates live on instances.
export const FURNITURE_PROFILES=Object.freeze({
 'stone-post-timber-railing':Object.freeze({length:4,depth:.24,height:1.08}),
 bench:Object.freeze({length:1.8,depth:.52,seatHeight:.45,seatThickness:.06,slatCount:5,backrest:true,backHeight:.40,backThickness:.055,backRake:.12,legWidth:.065,legInset:.25,armHeight:.22,armWidth:.055}),
 'park-pergola-bench':Object.freeze({length:2.2,depth:1.18,seatHeight:.45,seatThickness:.055,slatCount:5,backrest:true,backHeight:.40,backThickness:.055,backRake:.10,legWidth:.065,legInset:.28,armHeight:.22,armWidth:.055,pergolaHeight:2.48,postWidth:.10,rafterCount:6,rafterHeight:.08}),
 'sorting-bin-quad':Object.freeze({length:1.88,depth:.46,height:1.06,binCount:4,binWidth:.42,binGap:.04,baseHeight:.08,chuteHeight:.22,ashtrayHeight:.11,canopyHeight:.06}),
 'bus-shelter-standard':Object.freeze({length:3.6,depth:1.55,height:2.68,canopyThickness:.14,postWidth:.11,lightboxWidth:1.15,lightboxHeight:1.65,lightboxDepth:.18,routeSlotCount:3,benchLength:1.72,benchHeight:.45,benchDepth:.44,bollardHeight:.78,bollardRadius:.06}),
 lamp:Object.freeze({height:5.4,poleWidth:.16,armLength:1.05,headLength:.65,headWidth:.4,headThickness:.22}),
 'path-light':Object.freeze({height:2.8,poleWidth:.14,armLength:.5,headLength:.55,headWidth:.55,headThickness:.2}),
 'retro-cast-lamp':Object.freeze({height:4.6,poleWidth:.15,armLength:.55,headLength:.44,headWidth:.44,headThickness:.34,plinthHeight:.42,capTierRatio:.65})
});
const bafang='https://www.archina.com/index.php?a=show&g=works&id=5230&m=index';
export const FURNITURE_LIGHT_PROFILE=Object.freeze({candela:130,color:0xffdfb0,minRange:14,rangeFactor:3,basis:'Controlled night-render estimate in candela; not converted from electrical watts or a measured luminaire distribution'});
const NIGHT_GLOW_WEATHER_SCALE=Object.freeze({
 clear:1,
 mist:.86,
 rain:.82,
 fog:.78,
 storm:.72,
});
const NIGHT_AMBER_HEX=Object.freeze({
 day:FURNITURE_LIGHT_PROFILE.color,
 dusk:0xffc472,
 blueHour:0xffcf84,
 night:0xffd99b,
 wetSoft:0xf2b86b,
});
export const STREET_FURNITURE_DAYLIGHT_PALETTE=Object.freeze({
 graniteBase:0x8c877f,
 graniteBody:0xa8a399,
 graniteCoping:0xd4cfc5,
 graniteShadowTrim:0x7d7971,
 woodWarm:0xb57e4f,
 woodLight:0xc48f5f,
 woodDeep:0x93623b,
 graphiteFrame:0x525d69,
 graphiteDeep:0x3d4650,
 graphiteAccent:0x73808e,
 brushedSteel:0x8f9aa6,
 canopyGlass:0xb7d4e2,
 canopyRoof:0x5e6e7c,
 canopyFascia:0x3b454f,
 signCleanWhite:0xf1f4f7,
 signTransitBlue:0x2e618c,
 safetyAmberBand:0xdba938,
 binRecyclable:0x246bb3,
 binKitchen:0x358650,
 binOther:0x636c75,
 binHazardous:0xbf3d34,
 binSlotRecess:0x293038,
});
const BUS_SHELTER_DAYLIGHT_TINTS=Object.freeze({
 'post-flange':STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteDeep,
 'rear-post':STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteFrame,
 'canopy-bracket':0x424d58,
 'canopy-roof':STREET_FURNITURE_DAYLIGHT_PALETTE.canopyRoof,
 'canopy-fascia':STREET_FURNITURE_DAYLIGHT_PALETTE.canopyFascia,
 'rain-gutter':STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteDeep,
 'lightbox-plinth':STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteDeep,
 'lightbox-frame':STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteFrame,
 'lightbox-panel':STREET_FURNITURE_DAYLIGHT_PALETTE.signCleanWhite,
 'windscreen-lower-rail':STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteFrame,
 'windscreen-upper-rail':STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteFrame,
 'windscreen-glass':STREET_FURNITURE_DAYLIGHT_PALETTE.canopyGlass,
 'route-slot-frame':STREET_FURNITURE_DAYLIGHT_PALETTE.canopyFascia,
 'route-slot-card':STREET_FURNITURE_DAYLIGHT_PALETTE.signTransitBlue,
 'bench-leg':STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteFrame,
 'bench-slat':STREET_FURNITURE_DAYLIGHT_PALETTE.woodWarm,
 'safety-bollard':STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteFrame,
 'bollard-reflective-band':STREET_FURNITURE_DAYLIGHT_PALETTE.safetyAmberBand,
 'bollard-cap':STREET_FURNITURE_DAYLIGHT_PALETTE.brushedSteel,
});
const WASTE_BIN_DAYLIGHT_TINTS=Object.freeze({
 'sorting-base':STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteFrame,
 'sorting-canopy':0x4e5964,
 'ashtray-body':0x7d8894,
 'ashtray-grate':0x313840,
 'bin-body-recyclable':STREET_FURNITURE_DAYLIGHT_PALETTE.binRecyclable,
 'bin-body-kitchen':STREET_FURNITURE_DAYLIGHT_PALETTE.binKitchen,
 'bin-body-other':STREET_FURNITURE_DAYLIGHT_PALETTE.binOther,
 'bin-body-hazardous':STREET_FURNITURE_DAYLIGHT_PALETTE.binHazardous,
 'bin-chute-back-recyclable':0x2c76bf,
 'bin-chute-back-kitchen':0x3d9259,
 'bin-chute-back-other':0x6e7882,
 'bin-chute-back-hazardous':0xca463d,
 'bin-chute-lip-recyclable':0x3a434d,
 'bin-chute-lip-kitchen':0x3a434d,
 'bin-chute-lip-other':0x3a434d,
 'bin-chute-lip-hazardous':0x3a434d,
 'bin-chute-slot-recyclable':STREET_FURNITURE_DAYLIGHT_PALETTE.binSlotRecess,
 'bin-chute-slot-kitchen':STREET_FURNITURE_DAYLIGHT_PALETTE.binSlotRecess,
 'bin-chute-slot-other':STREET_FURNITURE_DAYLIGHT_PALETTE.binSlotRecess,
 'bin-chute-slot-hazardous':STREET_FURNITURE_DAYLIGHT_PALETTE.binSlotRecess,
 'bin-label-recyclable':STREET_FURNITURE_DAYLIGHT_PALETTE.signCleanWhite,
 'bin-label-kitchen':STREET_FURNITURE_DAYLIGHT_PALETTE.signCleanWhite,
 'bin-label-other':STREET_FURNITURE_DAYLIGHT_PALETTE.signCleanWhite,
 'bin-label-hazardous':STREET_FURNITURE_DAYLIGHT_PALETTE.signCleanWhite,
});
function smoothstep01(edge0,edge1,value){
 const t=THREE.MathUtils.clamp((value-edge0)/(edge1-edge0),0,1);
 return t*t*(3-2*t);
}
function lerpHexColor(fromHex,toHex,factor){
 const t=THREE.MathUtils.clamp(factor,0,1);
 const fr=(fromHex>>16)&0xff,fg=(fromHex>>8)&0xff,fb=fromHex&0xff;
 const tr=(toHex>>16)&0xff,tg=(toHex>>8)&0xff,tb=toHex&0xff;
 const r=Math.round(fr+(tr-fr)*t);
 const g=Math.round(fg+(tg-fg)*t);
 const b=Math.round(fb+(tb-fb)*t);
 return ((r&0xff)<<16)|((g&0xff)<<8)|(b&0xff);
}
function resolveWeatherAttenuation(weather){
 if(typeof weather!=='string')return NIGHT_GLOW_WEATHER_SCALE.clear;
 const key=weather.trim().toLowerCase();
 if(!key||key==='clear')return NIGHT_GLOW_WEATHER_SCALE.clear;
 if(key in NIGHT_GLOW_WEATHER_SCALE)return NIGHT_GLOW_WEATHER_SCALE[key];
 if(key.includes('storm'))return NIGHT_GLOW_WEATHER_SCALE.storm;
 if(key.includes('fog'))return NIGHT_GLOW_WEATHER_SCALE.fog;
 if(key.includes('rain'))return NIGHT_GLOW_WEATHER_SCALE.rain;
 if(key.includes('mist'))return NIGHT_GLOW_WEATHER_SCALE.mist;
 return NIGHT_GLOW_WEATHER_SCALE.clear;
}
export function evaluateStreetFurnitureNightGlow(hour,weather='clear'){
 if(typeof hour!=='number'||!Number.isFinite(hour)){
  return {lampGlow:0,shelterPanelGlow:0,bollardGlow:0,amberTintHex:NIGHT_AMBER_HEX.day};
 }
 const h=((hour%24)+24)%24;
 const weatherScale=resolveWeatherAttenuation(weather);
 let lampFactor=0,shelterFactor=0,bollardFactor=0;
 if(h>=12){
  lampFactor=smoothstep01(17.5,19.4,h);
  shelterFactor=smoothstep01(17.45,19.2,h);
  bollardFactor=smoothstep01(17.55,19.3,h);
 }else{
  const dawn=1-smoothstep01(5.5,7.2,h);
  lampFactor=dawn;
  shelterFactor=dawn;
  bollardFactor=dawn;
 }
 const lampGlow=THREE.MathUtils.clamp(lampFactor*.96*weatherScale,0,1);
 const shelterPanelGlow=THREE.MathUtils.clamp(shelterFactor*.78*weatherScale,0,1);
 const bollardGlow=THREE.MathUtils.clamp(bollardFactor*.84*weatherScale,0,1);
 let amberTintHex=NIGHT_AMBER_HEX.day;
 if(lampGlow>0||shelterPanelGlow>0||bollardGlow>0){
  if(h>=17.45&&h<19.05){
   amberTintHex=lerpHexColor(NIGHT_AMBER_HEX.dusk,NIGHT_AMBER_HEX.blueHour,smoothstep01(17.5,19.05,h));
  }else if(h>=19.05&&h<=20.0){
   amberTintHex=lerpHexColor(NIGHT_AMBER_HEX.blueHour,NIGHT_AMBER_HEX.night,smoothstep01(19.05,20.0,h));
  }else if(h>5.5&&h<7.2){
   amberTintHex=lerpHexColor(NIGHT_AMBER_HEX.night,NIGHT_AMBER_HEX.dusk,smoothstep01(5.5,7.2,h));
  }else{
   amberTintHex=NIGHT_AMBER_HEX.night;
  }
  if(weatherScale<1){
   amberTintHex=lerpHexColor(amberTintHex,NIGHT_AMBER_HEX.wetSoft,.22);
  }
 }
 return {
  lampGlow,
  shelterPanelGlow,
  bollardGlow,
  amberTintHex:THREE.MathUtils.clamp(amberTintHex|0,0,0xffffff),
 };
}
export const FURNITURE_VARIANTS=Object.freeze({
 'slatted-bench':Object.freeze({id:'slatted-bench',kind:'bench',form:'slatted',armrests:false,basis:'Generic editable estimate; no observed frame or material claim'}),
 'park-armrest-bench':Object.freeze({id:'park-armrest-bench',kind:'bench',form:'slatted',armrests:true,source:bafang,basis:'Completed park photo: timber slats, metal frame and armrests; dimensions reconstructed'}),
 'stone-seat-wall':Object.freeze({id:'stone-seat-wall',kind:'bench',form:'seat-wall',dimensions:Object.freeze({depth:.46,seatHeight:.45,backrest:false}),source:bafang,basis:'Completed grass-slope photos: continuous light stone seating edges; dimensions reconstructed'}),
 'park-pergola-bench':Object.freeze({id:'park-pergola-bench',kind:'bench',form:'pergola',armrests:true,estimated:true,dimensions:Object.freeze({length:2.2,depth:1.18,seatHeight:.45,seatThickness:.055,slatCount:5,backrest:true,backHeight:.40,backThickness:.055,backRake:.10,legWidth:.065,legInset:.28,armHeight:.22,armWidth:.055,pergolaHeight:2.48,postWidth:.10,rafterCount:6,rafterHeight:.08}),basis:'Estimated Changsha park pergola-shaded bench with four timber posts and overhead shade rafters; not field-measured'}),
 'sorting-bin-quad':Object.freeze({id:'sorting-bin-quad',kind:'waste-bin',form:'quad-sorting',estimated:true,dimensions:Object.freeze({length:1.88,depth:.46,height:1.06,binCount:4,binWidth:.42,binGap:.04,baseHeight:.08,chuteHeight:.22,ashtrayHeight:.11,canopyHeight:.06}),basis:'Estimated Changsha four-compartment waste-sorting bin cluster with sloped chutes and ashtray top cap; not field-measured'}),
 'bus-shelter-standard':Object.freeze({id:'bus-shelter-standard',kind:'bus-shelter',form:'standard-shelter',estimated:true,dimensions:Object.freeze({length:3.6,depth:1.55,height:2.68,canopyThickness:.14,postWidth:.11,lightboxWidth:1.15,lightboxHeight:1.65,lightboxDepth:.18,routeSlotCount:3,benchLength:1.72,benchHeight:.45,benchDepth:.44,bollardHeight:.78,bollardRadius:.06}),basis:'Estimated Changsha standard municipal bus shelter with canopy, lightbox frame, route slots, bench and bollards; 0 PointLight'}),
 'double-head':Object.freeze({id:'double-head',kind:'lamp',form:'double',basis:'Existing generic authored streetscape estimate'}),
 'flat-cap':Object.freeze({id:'flat-cap',kind:'lamp',form:'cap',basis:'Existing generic path light estimate'}),
 'park-straight-arm':Object.freeze({id:'park-straight-arm',kind:'lamp',form:'straight',dimensions:Object.freeze({height:5.5,poleWidth:.12,armLength:1,headLength:.62,headWidth:.24,headThickness:.12}),source:bafang,basis:'Completed path photo: grey slim pole and straight single light arm; dimensions reconstructed'}),
 'park-curved-arm':Object.freeze({id:'park-curved-arm',kind:'lamp',form:'curved',dimensions:Object.freeze({height:4.5,poleWidth:.12,armLength:1,headLength:.62,headWidth:.24,headThickness:.12}),source:bafang,basis:'Completed path photo: grey curved single light arm; dimensions reconstructed'}),
 'retro-cast-lamp':Object.freeze({id:'retro-cast-lamp',kind:'lamp',form:'retro-cast',estimated:true,dimensions:Object.freeze({height:4.6,poleWidth:.15,armLength:.55,headLength:.44,headWidth:.44,headThickness:.34,plinthHeight:.42,capTierRatio:.65}),basis:'Estimated Changsha historic-district cast-iron streetlamp with stepped plinth and double-tier lantern cap; 0 PointLight'})
});
const VARIANT_FORMS={
 bench:['slatted','seat-wall','pergola'],
 lamp:['double','cap','straight','curved','retro-cast'],
 'waste-bin':['quad-sorting'],
 'bus-shelter':['standard-shelter'],
};
export function resolveFurnitureVariant(record,{variants=FURNITURE_VARIANTS}={}){
 if(!record||typeof record!=='object'||!['bench','lamp','waste-bin','bus-shelter'].includes(record.kind))return null;
 const fallbackId=record.kind==='bench'
  ?(record.profile==='park-pergola-bench'?'park-pergola-bench':'slatted-bench')
  :record.kind==='lamp'
   ?(record.profile==='retro-cast-lamp'?'retro-cast-lamp':record.profile==='path-light'?'flat-cap':'double-head')
   :record.kind==='waste-bin'?'sorting-bin-quad':'bus-shelter-standard';
 const id=record.variant??fallbackId,shape=variants?.[id];
 if(!shape||shape.id!==id||shape.kind!==record.kind||!VARIANT_FORMS[record.kind].includes(shape.form))throw new RangeError('Invalid furniture variant');
 return{id,shape,selection:record.variant?'authored-form':'profile-default',basis:record.formSource??{state:'model-estimate',source:shape.source??null,explanation:shape.basis}};
}
export function validateFurnitureDimensions(object){
 if(!object||typeof object!=='object'||!object.dimensions||typeof object.dimensions!=='object')return;
 const d=object.dimensions;
 if(object.kind==='bench'){
  if(!Number.isInteger(d.slatCount)||d.slatCount<2||d.slatCount>40||d.seatThickness>=d.seatHeight||d.legInset>=d.length/2||d.legWidth>=d.depth||d.backThickness>=d.depth)throw new RangeError('Invalid finished bench dimensions');
  if(d.pergolaHeight!=null&&(!Number.isFinite(d.pergolaHeight)||d.pergolaHeight<=d.seatHeight+(d.backHeight??0)))throw new RangeError('Invalid finished pergola bench dimensions');
  if(d.postWidth!=null&&(!Number.isFinite(d.postWidth)||d.postWidth<=0||d.postWidth>=d.depth))throw new RangeError('Invalid finished pergola post dimensions');
 }else if(object.kind==='lamp'){
  if(d.headThickness>=d.height)throw new RangeError('Invalid finished lamp dimensions');
  if(d.plinthHeight!=null&&(!Number.isFinite(d.plinthHeight)||d.plinthHeight<=0||d.plinthHeight>=d.height-d.headThickness))throw new RangeError('Invalid finished retro lamp dimensions');
 }else if(object.kind==='waste-bin'){
  const bins=d.binCount??4;
  if(!Number.isFinite(d.length)||d.length<=0||!Number.isFinite(d.depth)||d.depth<=0||!Number.isFinite(d.height)||d.height<=0||!Number.isInteger(bins)||bins<1||bins>6||(d.baseHeight??0)>=d.height)throw new RangeError('Invalid finished waste-bin dimensions');
 }else if(object.kind==='bus-shelter'){
  if(!Number.isFinite(d.length)||d.length<=0||!Number.isFinite(d.depth)||d.depth<=0||!Number.isFinite(d.height)||d.height<=0||(d.canopyThickness??.14)>=d.height||(d.benchHeight??.45)>=d.height)throw new RangeError('Invalid finished bus-shelter dimensions');
 }
}
export function furnitureParts(object){
 if(!object||typeof object!=='object'||!['bench','lamp','railing','waste-bin','bus-shelter'].includes(object.kind))return null;
 const d=object.dimensions;
 if(!d||typeof d!=='object')return null;
 const s=Number.isFinite(object.scale)&&object.scale>0?object.scale:1,shape=object.form?.shape,out=[];
 const P=STREET_FURNITURE_DAYLIGHT_PALETTE;
 const box=(role,x,y,z,w,h,depth,solid=false,grounded=false,tint=undefined)=>{
  const part={role,position:[x*s,(y+h/2)*s,z*s],size:[w*s,h*s,depth*s],solid,grounded};
  if(tint!==undefined)part.tint=tint;
  out.push(part);
  return part;
 };
 const beam=(role,a,b,width,solid=false,tint=undefined)=>{
  const part={role,from:a.map(v=>v*s),to:b.map(v=>v*s),width:width*s,solid};
  if(tint!==undefined)part.tint=tint;
  out.push(part);
  return part;
 };
 if(object.kind==='waste-bin'){
  const tintOverrides=object.tintOverrides&&typeof object.tintOverrides==='object'
   ?{...WASTE_BIN_DAYLIGHT_TINTS,...object.tintOverrides}:WASTE_BIN_DAYLIGHT_TINTS;
  return assemblePublicFacilityParts('waste-sorting-bin',{scale:s,dimensions:d,support:object.support,tintOverrides});
 }
 if(object.kind==='bus-shelter'){
  const tintOverrides=object.tintOverrides&&typeof object.tintOverrides==='object'
   ?{...BUS_SHELTER_DAYLIGHT_TINTS,...object.tintOverrides}:BUS_SHELTER_DAYLIGHT_TINTS;
  return assemblePublicFacilityParts('bus-shelter',{scale:s,dimensions:d,support:object.support,tintOverrides});
 }
 if(object.kind==='bench'){
  if(shape?.form==='seat-wall'){
   const count=Math.ceil(d.length*s/.5),length=d.length/count;
   const bodyH=d.seatHeight-d.seatThickness;
   const shadowH=Math.min(.022,Math.max(.008,bodyH*.07));
   const revealH=Math.min(.035,Math.max(.012,bodyH*.10));
   const slatH=Math.min(.018,Math.max(.006,d.seatThickness*.46));
   const slatD=Math.max(.05,d.depth*.30);
   for(let i=0;i<count;i++){
    const x=-d.length/2+(i+.5)*length;
    // Warm-grey speckled granite seat-wall body (grounded)
    box('stone',x,0,0,length,bodyH,d.depth,true,true,P.graniteBody).supportPanel=i;
    // Light granite coping stone slab with subtle overhang lip (first !grounded part keeps exact seatHeight)
    box('stone',x,bodyH,0,length,d.seatThickness,d.depth+.028,true,false,P.graniteCoping).supportPanel=i;
    // Recessed shadow reveal beneath coping + lower stone course band for crisp daylight relief
    if(bodyH>shadowH*2.2){
     box('stone',x,bodyH-shadowH,0,length,shadowH,d.depth-.016,false,false,P.graniteShadowTrim).supportPanel=i;
     box('stone',x,Math.max(.04,bodyH*.26),0,length,revealH,d.depth+.012,false,false,P.graniteBase).supportPanel=i;
    }
    // Warm timber seat inlays flush with coping top (never exceeding seatHeight)
    const slatW=Math.max(.06,length-.03);
    for(let j=0;j<2;j++){
     const sz=(j===0?-1:1)*d.depth*.19;
     box('wood',x,d.seatHeight-slatH,sz,slatW,slatH,slatD,false,false,j===0?P.woodWarm:P.woodLight).supportPanel=i;
    }
   }
  }
  else if(shape?.form==='pergola'||object.profile==='park-pergola-bench'){
   const seatDepth=Math.min(d.depth*.48,.56);
   const seatZ=d.depth*.10;
   const postW=d.postWidth??.10;
   const pergolaH=d.pergolaHeight??2.48;
   const rafterH=d.rafterHeight??.08;
   const purlinH=.06;
   const rafterCount=d.rafterCount??6;
   const benchL=Math.max(.8,d.length-postW*2.4);
   // Four grounded pergola posts with warm-grey granite plinths and light coping caps
   const postX=d.length/2-postW*.75,postZ=d.depth/2-postW*.75;
   for(const sx of[-1,1])for(const sz of[-1,1]){
    box('stone',sx*postX,0,sz*postZ,postW*1.45,.14,postW*1.45,true,true,P.graniteBody);
    box('stone',sx*postX,.11,sz*postZ,postW*1.56,.03,postW*1.56,false,false,P.graniteCoping);
    box('wood',sx*postX,.14,sz*postZ,postW,pergolaH-rafterH-purlinH-.14,postW,true,false,P.woodDeep);
   }
   // Overhead purlins and transverse shade rafters
   for(const sz of[-1,1])box('wood',0,pergolaH-rafterH-purlinH,sz*postZ,d.length+.16,purlinH,postW*.95,false,false,P.woodDeep);
   for(let i=0;i<rafterCount;i++){
    const rx=-d.length/2+.10+(rafterCount===1?d.length/2:i*((d.length-.20)/(rafterCount-1)));
    box('wood',rx,pergolaH-rafterH,0,.065,rafterH,d.depth+.16,false,false,i%2?P.woodLight:P.woodWarm);
   }
   // Bench seat slats, graphite-grey legs, armrests and backrest
   for(let i=0;i<d.slatCount;i++)box('wood',0,d.seatHeight-d.seatThickness,seatZ+(i+.5)*seatDepth/d.slatCount-seatDepth/2,benchL,d.seatThickness,seatDepth/d.slatCount*.8,true,false,i%2?P.woodLight:P.woodWarm);
   for(const x of[-benchL/2+Math.min(d.legInset,benchL*.3),benchL/2-Math.min(d.legInset,benchL*.3)]){
    for(const z of[seatZ-seatDepth*.32,seatZ+seatDepth*.32])box('metal',x,0,z,d.legWidth,d.seatHeight-d.seatThickness,d.legWidth,true,true,P.graphiteFrame);
    box('metal',x,d.seatHeight-d.seatThickness-d.legWidth,seatZ,d.legWidth,d.legWidth,seatDepth*.86,true,false,P.graphiteDeep);
    if(d.backrest)beam('metal',[x,d.seatHeight-d.seatThickness,seatZ+seatDepth*.40],[x,d.seatHeight+d.backHeight,seatZ+seatDepth*.40+d.backRake],d.legWidth,true,P.graphiteFrame);
    if(shape?.armrests!==false){box('metal',x,d.seatHeight,seatZ,d.armWidth,d.armHeight,d.armWidth,true,false,P.graphiteFrame);box('metal',x,d.seatHeight+d.armHeight-d.armWidth,seatZ,d.armWidth,d.armWidth,seatDepth*.95,true,false,P.graphiteAccent);}
   }
   if(d.backrest)for(let i=0;i<3;i++){const f=(i+.5)/3;box('wood',0,d.seatHeight+f*d.backHeight-d.backThickness/2,seatZ+seatDepth*.40+d.backRake*f,benchL,d.backThickness,d.backThickness,true,false,i===1?P.woodLight:P.woodWarm);}
  }
  else{
   for(let i=0;i<d.slatCount;i++)box('wood',0,d.seatHeight-d.seatThickness,(i+.5)*d.depth/d.slatCount-d.depth/2,d.length,d.seatThickness,d.depth/d.slatCount*.8,true,false,i%2?P.woodLight:P.woodWarm);
   for(const x of[-d.length/2+d.legInset,d.length/2-d.legInset]){
    for(const z of[-d.depth*.34,d.depth*.34])box('metal',x,0,z,d.legWidth,d.seatHeight-d.seatThickness,d.legWidth,true,true,P.graphiteFrame);
    box('metal',x,d.seatHeight-d.seatThickness-d.legWidth,0,d.legWidth,d.legWidth,d.depth*.86,true,false,P.graphiteDeep);
    if(d.backrest)beam('metal',[x,d.seatHeight-d.seatThickness,d.depth*.40],[x,d.seatHeight+d.backHeight,d.depth*.40+d.backRake],d.legWidth,true,P.graphiteFrame);
    if(shape?.armrests){box('metal',x,d.seatHeight,0,d.armWidth,d.armHeight,d.armWidth,true,false,P.graphiteFrame);box('metal',x,d.seatHeight+d.armHeight-d.armWidth,0,d.armWidth,d.armWidth,d.depth*.95,true,false,P.graphiteAccent);}
   }
   if(d.backrest)for(let i=0;i<3;i++){const f=(i+.5)/3;box('wood',0,d.seatHeight+f*d.backHeight-d.backThickness/2,d.depth*.40+d.backRake*f,d.length,d.backThickness,d.backThickness,true,false,i===1?P.woodLight:P.woodWarm);}
  }
 }else if(object.kind==='railing'){
  const capH=Math.min(.055,d.height*.08);
  const collarH=Math.min(.06,d.height*.08);
  for(const x of[-(d.length-d.depth)/2,0,(d.length-d.depth)/2]){
   box('stone',x,0,0,d.depth,d.height-capH,d.depth,true,true,P.graniteBody);
   box('stone',x,d.height-capH,0,d.depth+.032,capH,d.depth+.032,false,false,P.graniteCoping);
   box('stone',x,Math.max(.05,d.height*.12),0,d.depth+.016,collarH,d.depth+.016,false,false,P.graniteBase);
  }
  box('metal',0,.43,0,d.length,.09,.075,true,false,P.graphiteFrame);
  box('metal',0,.86,0,d.length,.07,.07,true,false,P.graphiteFrame);
  box('wood',0,.92,0,d.length,.07,.105,true,false,P.woodWarm);
  for(const x of[-(d.length-d.depth)/2,0,(d.length-d.depth)/2]){
   for(const y of [.435,.865])box('metal',x,y,0,d.depth+.022,.055,d.depth+.022,false,false,P.graphiteAccent);
  }
 }else{
  const h=d.height,t=d.headThickness;
  const lantern=(x,y,z,width,depth)=>{
   const trim=Math.min(.04,t*.22,width*.1,depth*.1);
   box('light',x,y,z,width-trim*2,t,depth-trim*2);
   const frame=(...args)=>{box('metal',...args);out.at(-1).detailOf=0;};
   frame(x,y+t-trim,z,width,trim+.002,depth,false,false,P.graphiteDeep);
   for(const dx of [-1,1])for(const dz of [-1,1])
    frame(x+dx*(width-trim)/2,y,z+dz*(depth-trim)/2,trim,t-trim,trim,false,false,P.graphiteFrame);
  };
  if(shape?.form==='retro-cast'||object.profile==='retro-cast-lamp'){
   const plinthH=d.plinthHeight??.42;
   const lowerCapH=.07,upperCapH=.08,finialH=.10;
   const capTotal=lowerCapH+upperCapH+finialH;
   const lanternY=h-capTotal-t;
   const shaftBottom=plinthH;
   const shaftH=Math.max(.4,lanternY-shaftBottom);
   const baseW=Math.max(d.poleWidth*2.1,.30);
   // Grounded cast-iron stepped octagonal-style plinth (index 0)
   box('metal',0,0,0,baseW,plinthH*.45,baseW,true,true,P.graphiteDeep);
   box('metal',0,plinthH*.45,0,baseW*.78,plinthH*.55,baseW*.78,true,false,P.graphiteFrame);out.at(-1).detailOf=0;
   // Tapered cast-iron lower & upper fluted column + decorative collar rings
   box('metal',0,shaftBottom,0,d.poleWidth,shaftH*.52,d.poleWidth,true,false,P.graphiteFrame);
   box('metal',0,shaftBottom+shaftH*.50,0,d.poleWidth*1.38,.07,d.poleWidth*1.38,false,false,P.graphiteAccent);out.at(-1).detailOf=0;
   box('metal',0,shaftBottom+shaftH*.52,0,d.poleWidth*.76,shaftH*.48,d.poleWidth*.76,true,false,P.graphiteFrame);
   box('metal',0,lanternY-.08,0,d.poleWidth*1.45,.08,d.poleWidth*1.45,false,false,P.graphiteAccent);out.at(-1).detailOf=0;
   // Lantern core (0 PointLight) & mullions
   lantern(0,lanternY,0,d.headWidth,d.headLength);
   // Double-tier cast-iron lantern cap (双层灯帽) + finial tip
   const tierRatio=d.capTierRatio??.65;
   const lowerW=d.headWidth*1.32,lowerD=d.headLength*1.32;
   box('metal',0,lanternY+t,0,lowerW,lowerCapH,lowerD,false,false,P.graphiteDeep);out.at(-1).detailOf=0;
   box('metal',0,lanternY+t+lowerCapH,0,lowerW*tierRatio,upperCapH,lowerD*tierRatio,false,false,P.graphiteFrame);out.at(-1).detailOf=0;
   box('metal',0,lanternY+t+lowerCapH+upperCapH,0,.06,finialH,.06,false,false,P.graphiteAccent);out.at(-1).detailOf=0;
  }else if(shape?.form==='double'){
   box('metal',0,0,0,d.poleWidth,h,d.poleWidth,true,true,P.graphiteFrame);box('metal',0,h-t,0,2*d.armLength,d.poleWidth,d.poleWidth,false,false,P.graphiteAccent);for(const x of[-d.armLength,d.armLength])lantern(x,h-t*1.5,0,d.headLength,d.headWidth);
   const plinth=Math.min(d.poleWidth*1.9,.27);
   box('metal',0,0,0,plinth,.10,plinth,false,false,P.graphiteDeep);out.at(-1).detailOf=0;
   box('metal',0,.10,0,plinth*.8,.14,plinth*.8,false,false,P.graphiteAccent);out.at(-1).detailOf=0;
  }else if(shape?.form==='cap'){
   box('metal',0,0,0,d.poleWidth,h-t,d.poleWidth,true,true,P.graphiteFrame);lantern(0,h-t,0,d.headWidth,d.headLength);
   const plinth=Math.min(d.poleWidth*1.9,.27);
   box('metal',0,0,0,plinth,.10,plinth,false,false,P.graphiteDeep);out.at(-1).detailOf=0;
   box('metal',0,.10,0,plinth*.8,.14,plinth*.8,false,false,P.graphiteAccent);out.at(-1).detailOf=0;
  }else{
   const poleTop=shape?.form==='curved'?h-d.armLength*.35-t:h-t;
   box('metal',0,0,0,d.poleWidth,poleTop,d.poleWidth,true,true,P.graphiteFrame);
   const points=shape?.form==='curved'?[[0,poleTop,0],[0,h-t*.8,-d.armLength*.30],[0,h-t*.5,-d.armLength*.65],[0,h-t*.5,-d.armLength]]:[[0,h-t*.5,0],[0,h-t*.5,-d.armLength]];
   for(let i=1;i<points.length;i++)beam('metal',points[i-1],points[i],d.poleWidth*.65,false,P.graphiteAccent);
   lantern(0,h-t,-d.armLength,d.headWidth,d.headLength);
   const plinth=Math.min(d.poleWidth*1.9,.27);
   box('metal',0,0,0,plinth,.10,plinth,false,false,P.graphiteDeep);out.at(-1).detailOf=0;
   box('metal',0,.10,0,plinth*.8,.14,plinth*.8,false,false,P.graphiteAccent);out.at(-1).detailOf=0;
  }
 }
 if(object.support)for(let i=0;i<out.length;i++){const p=out[i],offset=object.support.bottomOffsets[i],panel=object.support.panelOffsets?.[p.supportPanel];if(Number.isFinite(panel))p.position[1]+=panel;if(p.grounded&&Number.isFinite(offset)){const top=p.position[1]+p.size[1]/2;p.position[1]=(offset+top)/2;p.size[1]=top-offset;}}
 return out;
}
export function groundFurniture(object,heightAt){
 if(!object||typeof object!=='object'||!heightAt||!['bench','lamp','railing','waste-bin','bus-shelter'].includes(object.kind))return object;
 const parts=furnitureParts({...object,support:null});
 if(!parts)return object;
 const yaw=Number.isFinite(object.yaw)?object.yaw:0,c=Math.cos(yaw),s=Math.sin(yaw),bottoms={},panels={},samples=[];
 for(let i=0;i<parts.length;i++){const p=parts[i];if(!p.grounded)continue;const heights=[];for(const dx of[-p.size[0]/2,p.size[0]/2])for(const dz of[-p.size[2]/2,p.size[2]/2]){const x=p.position[0]+dx,z=p.position[2]+dz,h=heightAt(object.x+c*x+s*z,object.z-s*x+c*z);if(!Number.isFinite(h))throw new RangeError('Furniture support has no ground');heights.push(h);}samples.push(...heights);bottoms[i]=p.supportPanel==null&&object.kind!=='railing'?Math.max(...heights):Math.min(...heights);if(p.supportPanel!=null)panels[p.supportPanel]=Math.max(...heights);}
 if(!samples.length)return object;
 const floor=Math.max(...samples);return{...object,y:floor,support:{basis:'current terrain / surface estimate; level framed seats, terrain-following continuous seat walls',bottomOffsets:Object.fromEntries(Object.entries(bottoms).map(([i,y])=>[i,y-floor])),panelOffsets:Object.fromEntries(Object.entries(panels).map(([i,y])=>[i,y-floor])),range:floor-Math.min(...samples)}};
}
export function furnitureEmitters(object,options){
 if(object.kind!=='lamp')return[];const c=Math.cos(object.yaw),s=Math.sin(object.yaw),light={...FURNITURE_LIGHT_PROFILE,...object.photometry};
 if(!Number.isFinite(light.candela)||light.candela<0||!Number.isInteger(light.color)||light.color<0||light.color>0xffffff||![light.minRange,light.rangeFactor].every(v=>Number.isFinite(v)&&v>0))throw new RangeError('Invalid furniture photometry');
 const nightGlow=options&&(options.hour!==undefined||options.weather!==undefined)
  ?evaluateStreetFurnitureNightGlow(options.hour,options.weather):null;
 const emitterColor=nightGlow?nightGlow.amberTintHex:light.color;
 const emitterIntensity=nightGlow?light.candela*nightGlow.lampGlow:light.candela;
 return furnitureParts(object).filter(p=>p.role==='light').map((p,i)=>{const[x,y,z]=p.position;return{id:object.id+':head:'+i,environmentId:object.id,x:object.x+c*x+s*z,y:object.y+y-p.size[1]/2-.015,z:object.z-s*x+c*z,color:emitterColor,intensity:emitterIntensity,units:'candela',range:Math.max(light.minRange,object.dimensions.height*(object.scale??1)*light.rangeFactor),basis:light.basis+'; position derived from finished emitting face'}});
}

const designs = {
 'striped-awning'(box, detail) {
  box(2,0,.76,-.04,1,.18,.84);
  const stripes=detail?9:5;
  for(let i=0;i<stripes;i++){
   const x=(i+.5)/stripes-.5, width=1/stripes;
   box(i%2,x,.88,-.26,width,.24,.46);
   box(i%2,x,.73,.11,width,.24,.32);
   box(i%2,x,.55,.39,width,.24,.22);
   box(i%2,x,.24,.465,width*.96,i%2?.46:.36,.07);
   if(detail)box(1,x,.066,.48,width*.78,.044,.036);
  }
 },
 'warm-storefront-window'(box, detail) {
  box(0,0,.5,0,1,1,.55);
  box(2,0,.11,.3,.98,.12,.4);
  for(const x of [-.32,0,.32]){
   box(1,x,.55,.29,.284,.70,.08,true);
   if(detail){
    box(3,x,.36,.35,.23,.06,.06,true);
    box(2,x-.055,.28,.38,.06,.11,.09);
    box(2,x+.052,.30,.38,.085,.15,.09);
   }
  }
  box(0,0,.665,.393,.93,.045,.05);
 },
 'voxel-planter-box'(box, detail) {
  // Recessed granite plinth + warm-grey stone planter body + crisp overhanging coping rim (stays within 1x1 footprint)
  box(0,0,.055,0,.86,.11,.84);
  box(0,0,.26,0,.93,.34,.93);
  box(1,0,.452,0,1,.078,1);
  if(detail){
   for(const z of [-.468,.468])for(const y of [.17,.29,.39])
    box(1,0,y,z,.88,.034,.014);
   for(const x of [-.468,.468])
    box(1,x,.29,0,.014,.038,.86);
  }
  box(2,0,.61,0,.88,.29,.84);
  box(3,-.19,.75,.08,.43,.23,.61);
  box(3,.19,.78,-.09,.46,.29,.54);
  box(4,.13,.92,-.11,.28,.16,.33);
  if(detail)box(4,-.24,.86,.10,.22,.14,.27);
 },
 'street-cafe-set'(box, detail) {
  box(0,0,.81,-.15,.98,.10,.69);
  box(1,0,.89,-.15,1,.08,.70);
  box(2,0,.42,-.15,.15,.81,.19);
  box(2,0,.055,-.15,.65,.11,.46);
  box(3,0,.44,.32,.43,.11,.36);
  for(const x of [-.15,.15])for(const z of [.22,.42])box(2,x,.205,z,.075,.41,.07);
  if(detail){
   box(4,.19,.97,-.19,.14,.06,.14);
   box(3,.19,.98,-.19,.087,.04,.089);
  }
 },
 'parked-scooter-display'(box, detail, paint) {
  for(const x of [-.382,.382]){
   box(2,x,.167,0,.234,.33,.39);
   box(3,x,.167,0,.114,.135,.43);
  }
  box(paint,0,.34,0,.96,.24,.60);
  box(paint,-.31,.53,0,.30,.34,.70);
  box(2,-.31,.735,0,.44,.12,.72);
  box(3,.369,.60,0,.084,.63,.23);
  box(2,.369,.947,0,.111,.105,1);
  box(4,.433,.783,0,.13,.144,.41);
  box(5,-.48,.46,0,.04,.088,.42);
  if(detail){
   box(3,.016,.30,0,.36,.035,.71);
   box(paint,.37,.36,0,.23,.16,.58);
  }
 },
};

export const STREET_CORNER_ASSETS=Object.freeze(Object.keys(designs).map(shape=>'street/'+shape));

export async function loadChangshaStreetCornerContext(){
 const [{default:sharedCatalog},{default:cityManifest},{default:cityOverrides}]=await Promise.all([
  import('../shared-assets/catalog.json',{with:{type:'json'}}),
  import('../cities/changsha/manifest.json',{with:{type:'json'}}),
  import('../cities/changsha/overrides.json',{with:{type:'json'}}),
 ]);
 return createCityContext({sharedCatalog,cityManifest,cityOverrides});
}

// Overlay existing fitted footprints. These offsets are authored scenery in
// local metres. The parent spot already passed access, surface and path checks.
const changshaDressing={
 'wuyi-tea':[['striped-awning',0,2.63,.23,1],['warm-storefront-window',.01,1.11,-.68,1,Math.PI]],
 'taiping-noodles':[['street-cafe-set',.77,0,-.003,1]],
 'dufu-bench':[['voxel-planter-box',-.45,0,.03,1],['voxel-planter-box',.45,0,.03,1]],
 'wuyi-dock':[['parked-scooter-display',0,0,0,1],['parked-scooter-display',1,0,0,1,0,1]],
};

export function fittedStreetCorners(context, furnishedSpots, fitGround){
 if(context.id!=='changsha')return [];
 return furnishedSpots.flatMap(({spot,y})=>(changshaDressing[spot.id]??[]).flatMap(
  ([shape,u,h,v,scale,turn=0,paint=0])=>{
   if(shape==='parked-scooter-display')u*=(spot.width-.09)/3;
   const x=spot.x+u*Math.cos(spot.yaw)+v*Math.sin(spot.yaw);
   const z=spot.z-u*Math.sin(spot.yaw)+v*Math.cos(spot.yaw);
   let elevation=y+h;
   if(shape==='voxel-planter-box'){
    const [w,,d]=context.resolveAsset('street/'+shape).content.sizeMm;
    elevation=fitGround({...spot,x,z,width:w/1000,depth:d/1000});
    if(elevation==null||Math.abs(elevation-y)>.15)return [];
   }
   return [{shape,x,y:elevation,z,yaw:spot.yaw+turn,scale,paint,
    estimated:true,anchorId:spot.id,surface:spot.surface}];
  }));
}

export function demoStreetCorners(context){
 if(!context.manifest.demo||context.world?.coordinateSystem!=='synthetic-local-meters')return [];
 const shop=context.world.shops[0];
 if(!shop)return [];
 const [x,y,z]=shop.position;
 return [
  {shape:'striped-awning',x,y:y+2.25,z:z+.65},
  {shape:'warm-storefront-window',x,y:y+.92,z:z+.16},
  {shape:'voxel-planter-box',x:x-1.42,y,z:z+.67},
  {shape:'street-cafe-set',x:x+1.57,y,z:z+.73},
  {shape:'parked-scooter-display',x:x+2.73,y,z:z+.56,paint:1},
 ];
}

const cornerCapacity=256;
const cornerDecoration={decorativeVisual:true,estimated:true,role:'shared-street-corner'};

export function createStreetCornerBatches(worldRoot,context){
 const models=new Map();
 for(const id of STREET_CORNER_ASSETS){
  const asset=context.resolveAsset(id);
  if(!asset)continue;
  const {shape,sizeMm,defaultPalette}=asset.content;
  const palette=asset.palette??defaultPalette;
  const dimensions=sizeMm.map(mm=>mm/1000);
  const make=(detail,paint)=>{
   const parts=[];
   designs[shape]((color,x,y,z,w,h,d,glow=false)=>{
    parts.push({color:palette[color],position:[x,y,z],size:[w,h,d],glow});
   },detail,paint);
   return parts;
  };
  models.set(shape,{dimensions,levels:[0,1].map(paint=>[make(false,paint),make(true,paint)])});
 }
 const geometry=new THREE.BoxGeometry();
 const structure=new THREE.MeshLambertMaterial();
 const window=new THREE.MeshLambertMaterial({emissive:0xffffff,emissiveIntensity:.06});
 window.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',
   '#include <emissivemap_fragment>\n totalEmissiveRadiance *= vColor.rgb;');
 };
 const meshes=[structure,window].map((material,i)=>{
  const mesh=new THREE.InstancedMesh(geometry,material,cornerCapacity);
  mesh.name=i?'shared-corner-windows':'shared-corner-structure';
  mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(cornerCapacity*3),3).setUsage(THREE.DynamicDrawUsage);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.userData={...cornerDecoration};mesh.frustumCulled=false;mesh.visible=false;mesh.count=0;
  mesh.raycast=()=>{};
  worldRoot.add(mesh);
  return mesh;
 });
 const owners=new Map(),matrix=new THREE.Matrix4(),transform=new THREE.Object3D(),tint=new THREE.Color();
 const offset=new THREE.Vector3(),dimensions=new THREE.Vector3();
 let dirty=true,disposed=false;
 function mount(owner,placements){
  if(disposed||!placements.length)return;
  owners.set(owner,placements.flatMap(spec=>{
   const model=models.get(spec.shape);
   return model?[{spec,model,level:-1}]:[];
  }));
  dirty=true;
 }
 let lastFrame;
 function applyNightGlow(hour,weather='clear'){
  const state=evaluateStreetFurnitureNightGlow(hour,weather);
  const combined=THREE.MathUtils.clamp(state.shelterPanelGlow*.5+state.lampGlow*.35+state.bollardGlow*.15,0,1);
  window.emissive.setHex(state.amberTintHex);
  window.emissiveIntensity=combined>0?THREE.MathUtils.lerp(.06,2.05,combined):0;
  return state;
 }
 function sync(frame){
  if(disposed)return;
  lastFrame=frame;
  if(frame&&Number.isFinite(frame.hour))applyNightGlow(frame.hour,frame.weather);
  const {cameraWorld,quality='medium'}=frame;
  const visible=[];
  for(const items of owners.values())for(const item of items){
   const {spec}=item;
   const distance=Math.hypot(spec.x-cameraWorld.x,spec.y-cameraWorld.y,spec.z-cameraWorld.z);
   // Enter at 35/100 m and leave at 40/108 m to avoid flicker at the boundary.
   const level=distance>(item.level<0?100:108)?-1
    :quality!=='low'&&distance<=(item.level===1?40:35)?1:0;
   if(level!==item.level){item.level=level;dirty=true;}
   if(level>=0)visible.push(item);
  }
  if(!dirty)return;
  dirty=false;
  for(const mesh of meshes)mesh.count=0;
  for(const {spec,model,level} of visible){
   const {x,y,z,yaw=0,scale=1,paint=0}=spec;
   const [w,h,d]=model.dimensions.map(size=>size*scale);
   dimensions.set(w,h,d);
   const parts=model.levels[paint][level];
   if(meshes[0].count+parts.length>cornerCapacity)continue;
   transform.rotation.y=yaw;
   for(const part of parts){
    const mesh=meshes[Number(part.glow)],index=mesh.count++;
    offset.fromArray(part.position).multiply(dimensions).applyEuler(transform.rotation);
    transform.position.set(x+offset.x,y+offset.y,z+offset.z);
    transform.scale.set(part.size[0]*w,part.size[1]*h,part.size[2]*d);
    mesh.setMatrixAt(index,matrix.compose(transform.position,transform.quaternion,transform.scale));
    mesh.setColorAt(index,tint.set(part.color));
   }
  }
  for(const mesh of meshes){
   mesh.visible=mesh.count>0;
   mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;
  }
 }
 return {
  mount,
  release(owner){if(owners.delete(owner)){dirty=true;if(lastFrame)sync(lastFrame);}},
  sync,
  setNightGlow:applyNightGlow,
  setGlow(glow){
   if(glow&&typeof glow==='object'){applyNightGlow(glow.hour,glow.weather);return;}
   const level=Number.isFinite(glow)?THREE.MathUtils.clamp(glow,0,1):0;
   window.emissive.setHex(level>0?NIGHT_AMBER_HEX.night:0xffffff);
   window.emissiveIntensity=THREE.MathUtils.lerp(.06,3,level);
  },
  dispose(){
   if(disposed)return;
   disposed=true;owners.clear();lastFrame=null;
   for(const mesh of meshes){mesh.removeFromParent();mesh.dispose();mesh.material.dispose();}
   geometry.dispose();
  },
 };
}
