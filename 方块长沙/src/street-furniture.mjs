// Finished dimensions in metres, +Y up, seat front / lamp throw towards -Z.
// Forms describe construction; observations and site coordinates live on instances.
export const FURNITURE_PROFILES=Object.freeze({
 'stone-post-timber-railing':Object.freeze({length:4,depth:.24,height:1.08}),
 bench:Object.freeze({length:1.8,depth:.52,seatHeight:.45,seatThickness:.06,slatCount:5,backrest:true,backHeight:.40,backThickness:.055,backRake:.12,legWidth:.065,legInset:.25,armHeight:.22,armWidth:.055}),
 lamp:Object.freeze({height:5.4,poleWidth:.16,armLength:1.05,headLength:.65,headWidth:.4,headThickness:.22}),
 'path-light':Object.freeze({height:2.8,poleWidth:.14,armLength:.5,headLength:.55,headWidth:.55,headThickness:.2})
});
const bafang='https://www.archina.com/index.php?a=show&g=works&id=5230&m=index';
export const FURNITURE_LIGHT_PROFILE=Object.freeze({candela:130,color:0xffdfb0,minRange:14,rangeFactor:3,basis:'Controlled night-render estimate in candela; not converted from electrical watts or a measured luminaire distribution'});
export const FURNITURE_VARIANTS=Object.freeze({
 'slatted-bench':Object.freeze({id:'slatted-bench',kind:'bench',form:'slatted',armrests:false,basis:'Generic editable estimate; no observed frame or material claim'}),
 'park-armrest-bench':Object.freeze({id:'park-armrest-bench',kind:'bench',form:'slatted',armrests:true,source:bafang,basis:'Completed park photo: timber slats, metal frame and armrests; dimensions reconstructed'}),
 'stone-seat-wall':Object.freeze({id:'stone-seat-wall',kind:'bench',form:'seat-wall',dimensions:Object.freeze({depth:.46,seatHeight:.45,backrest:false}),source:bafang,basis:'Completed grass-slope photos: continuous light stone seating edges; dimensions reconstructed'}),
 'double-head':Object.freeze({id:'double-head',kind:'lamp',form:'double',basis:'Existing generic authored streetscape estimate'}),
 'flat-cap':Object.freeze({id:'flat-cap',kind:'lamp',form:'cap',basis:'Existing generic path light estimate'}),
 'park-straight-arm':Object.freeze({id:'park-straight-arm',kind:'lamp',form:'straight',dimensions:Object.freeze({height:5.5,poleWidth:.12,armLength:1,headLength:.62,headWidth:.24,headThickness:.12}),source:bafang,basis:'Completed path photo: grey slim pole and straight single light arm; dimensions reconstructed'}),
 'park-curved-arm':Object.freeze({id:'park-curved-arm',kind:'lamp',form:'curved',dimensions:Object.freeze({height:4.5,poleWidth:.12,armLength:1,headLength:.62,headWidth:.24,headThickness:.12}),source:bafang,basis:'Completed path photo: grey curved single light arm; dimensions reconstructed'})
});
export function resolveFurnitureVariant(record,{variants=FURNITURE_VARIANTS}={}){
 if(!['bench','lamp'].includes(record.kind))return null;
 const id=record.variant??(record.kind==='bench'?'slatted-bench':record.profile==='path-light'?'flat-cap':'double-head'),shape=variants[id];
 if(!shape||shape.id!==id||shape.kind!==record.kind||!(record.kind==='bench'?['slatted','seat-wall']:['double','cap','straight','curved']).includes(shape.form))throw new RangeError('Invalid furniture variant');
 return{id,shape,selection:record.variant?'authored-form':'profile-default',basis:record.formSource??{state:'model-estimate',source:shape.source??null,explanation:shape.basis}};
}
export function validateFurnitureDimensions(object){
 const d=object.dimensions;if(object.kind==='bench'){
  if(!Number.isInteger(d.slatCount)||d.slatCount<2||d.slatCount>40||d.seatThickness>=d.seatHeight||d.legInset>=d.length/2||d.legWidth>=d.depth||d.backThickness>=d.depth)throw new RangeError('Invalid finished bench dimensions');
 }else if(object.kind==='lamp'&&d.headThickness>=d.height)throw new RangeError('Invalid finished lamp dimensions');
}
export function furnitureParts(object){
 if(!['bench','lamp','railing'].includes(object.kind))return null;
 const d=object.dimensions,s=object.scale??1,shape=object.form?.shape,out=[];
 const box=(role,x,y,z,w,h,depth,solid=false,grounded=false)=>out.push({role,position:[x*s,(y+h/2)*s,z*s],size:[w*s,h*s,depth*s],solid,grounded});
 const beam=(role,a,b,width,solid=false)=>out.push({role,from:a.map(v=>v*s),to:b.map(v=>v*s),width:width*s,solid});
 if(object.kind==='bench'){
  if(shape.form==='seat-wall'){
   const count=Math.ceil(d.length*s/.5),length=d.length/count;
   for(let i=0;i<count;i++){const x=-d.length/2+(i+.5)*length;box('stone',x,0,0,length,d.seatHeight-d.seatThickness,d.depth,true,true);out.at(-1).supportPanel=i;box('stone',x,d.seatHeight-d.seatThickness,0,length,d.seatThickness,d.depth,true);out.at(-1).supportPanel=i;}
  }
  else{
   for(let i=0;i<d.slatCount;i++)box('wood',0,d.seatHeight-d.seatThickness,(i+.5)*d.depth/d.slatCount-d.depth/2,d.length,d.seatThickness,d.depth/d.slatCount*.8,true);
   for(const x of[-d.length/2+d.legInset,d.length/2-d.legInset]){
    for(const z of[-d.depth*.34,d.depth*.34])box('metal',x,0,z,d.legWidth,d.seatHeight-d.seatThickness,d.legWidth,true,true);
    box('metal',x,d.seatHeight-d.seatThickness-d.legWidth,0,d.legWidth,d.legWidth,d.depth*.86,true);
    if(d.backrest)beam('metal',[x,d.seatHeight-d.seatThickness,d.depth*.40],[x,d.seatHeight+d.backHeight,d.depth*.40+d.backRake],d.legWidth,true);
    if(shape.armrests){box('metal',x,d.seatHeight,0,d.armWidth,d.armHeight,d.armWidth,true);box('metal',x,d.seatHeight+d.armHeight-d.armWidth,0,d.armWidth,d.armWidth,d.depth*.95,true);}
   }
   if(d.backrest)for(let i=0;i<3;i++){const f=(i+.5)/3;box('wood',0,d.seatHeight+f*d.backHeight-d.backThickness/2,d.depth*.40+d.backRake*f,d.length,d.backThickness,d.backThickness,true);}
  }
 }else if(object.kind==='railing'){
  for(const x of[-(d.length-d.depth)/2,0,(d.length-d.depth)/2])box('stone',x,0,0,d.depth,d.height,d.depth,true,true);
  for(const y of[.43,.87])box('wood',0,y,0,d.length,.12,.10,true);
 }else{
  const h=d.height,t=d.headThickness;
  const lantern=(x,y,z,width,depth)=>{
   const trim=Math.min(.04,t*.22,width*.1,depth*.1);
   box('light',x,y,z,width-trim*2,t,depth-trim*2);
   const frame=(...args)=>{box('metal',...args);out.at(-1).detailOf=0;};
   frame(x,y+t-trim,z,width,trim+.002,depth);
   for(const dx of [-1,1])for(const dz of [-1,1])
    frame(x+dx*(width-trim)/2,y,z+dz*(depth-trim)/2,trim,t-trim,trim);
  };
  if(shape.form==='double'){box('metal',0,0,0,d.poleWidth,h,d.poleWidth,true,true);box('metal',0,h-t,0,2*d.armLength,d.poleWidth,d.poleWidth);for(const x of[-d.armLength,d.armLength])lantern(x,h-t*1.5,0,d.headLength,d.headWidth);}
  else if(shape.form==='cap'){box('metal',0,0,0,d.poleWidth,h-t,d.poleWidth,true,true);lantern(0,h-t,0,d.headWidth,d.headLength);}
  else{
   const poleTop=shape.form==='curved'?h-d.armLength*.35-t:h-t;
   box('metal',0,0,0,d.poleWidth,poleTop,d.poleWidth,true,true);
   const points=shape.form==='curved'?[[0,poleTop,0],[0,h-t*.8,-d.armLength*.30],[0,h-t*.5,-d.armLength*.65],[0,h-t*.5,-d.armLength]]:[[0,h-t*.5,0],[0,h-t*.5,-d.armLength]];
   for(let i=1;i<points.length;i++)beam('metal',points[i-1],points[i],d.poleWidth*.65);
   lantern(0,h-t,-d.armLength,d.headWidth,d.headLength);
  }
  const plinth=Math.min(d.poleWidth*1.9,.27);
  box('metal',0,0,0,plinth,.10,plinth);out.at(-1).detailOf=0;
  box('metal',0,.10,0,plinth*.8,.14,plinth*.8);out.at(-1).detailOf=0;
 }
 if(object.support)for(let i=0;i<out.length;i++){const p=out[i],offset=object.support.bottomOffsets[i],panel=object.support.panelOffsets?.[p.supportPanel];if(Number.isFinite(panel))p.position[1]+=panel;if(p.grounded&&Number.isFinite(offset)){const top=p.position[1]+p.size[1]/2;p.position[1]=(offset+top)/2;p.size[1]=top-offset;}}
 return out;
}
export function groundFurniture(object,heightAt){
 if(!heightAt||!['bench','lamp','railing'].includes(object.kind))return object;
 const parts=furnitureParts({...object,support:null}),c=Math.cos(object.yaw),s=Math.sin(object.yaw),bottoms={},panels={},samples=[];
 for(let i=0;i<parts.length;i++){const p=parts[i];if(!p.grounded)continue;const heights=[];for(const dx of[-p.size[0]/2,p.size[0]/2])for(const dz of[-p.size[2]/2,p.size[2]/2]){const x=p.position[0]+dx,z=p.position[2]+dz,h=heightAt(object.x+c*x+s*z,object.z-s*x+c*z);if(!Number.isFinite(h))throw new RangeError('Furniture support has no ground');heights.push(h);}samples.push(...heights);bottoms[i]=p.supportPanel==null&&object.kind!=='railing'?Math.max(...heights):Math.min(...heights);if(p.supportPanel!=null)panels[p.supportPanel]=Math.max(...heights);}
 const floor=Math.max(...samples);return{...object,y:floor,support:{basis:'current terrain / surface estimate; level framed seats, terrain-following continuous seat walls',bottomOffsets:Object.fromEntries(Object.entries(bottoms).map(([i,y])=>[i,y-floor])),panelOffsets:Object.fromEntries(Object.entries(panels).map(([i,y])=>[i,y-floor])),range:floor-Math.min(...samples)}};
}
export function furnitureEmitters(object){
 if(object.kind!=='lamp')return[];const c=Math.cos(object.yaw),s=Math.sin(object.yaw),light={...FURNITURE_LIGHT_PROFILE,...object.photometry};
 if(!Number.isFinite(light.candela)||light.candela<0||!Number.isInteger(light.color)||light.color<0||light.color>0xffffff||![light.minRange,light.rangeFactor].every(v=>Number.isFinite(v)&&v>0))throw new RangeError('Invalid furniture photometry');
 return furnitureParts(object).filter(p=>p.role==='light').map((p,i)=>{const[x,y,z]=p.position;return{id:object.id+':head:'+i,environmentId:object.id,x:object.x+c*x+s*z,y:object.y+y-p.size[1]/2-.015,z:object.z-s*x+c*z,color:light.color,intensity:light.candela,units:'candela',range:Math.max(light.minRange,object.dimensions.height*(object.scale??1)*light.rangeFactor),basis:light.basis+'; position derived from finished emitting face'}});
}
