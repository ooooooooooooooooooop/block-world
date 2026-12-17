import * as THREE from 'three';
import {createCityContext} from './city-context.mjs';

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
  box(0,0,.055,0,.96,.11,.94);
  box(0,0,.26,0,1,.36,1);
  box(1,0,.444,0,1,.075,1);
  if(detail)for(const z of [-.495,.495])for(const y of [.17,.29,.39])
   box(1,0,y,z,.94,.04,.01);
  box(2,0,.61,0,.90,.29,.85);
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
 function sync(frame){
  if(disposed)return;
  lastFrame=frame;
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
  setGlow(glow){window.emissiveIntensity=THREE.MathUtils.lerp(.06,3,THREE.MathUtils.clamp(glow,0,1));},
  dispose(){
   if(disposed)return;
   disposed=true;owners.clear();lastFrame=null;
   for(const mesh of meshes){mesh.removeFromParent();mesh.dispose();mesh.material.dispose();}
   geometry.dispose();
  },
 };
}
