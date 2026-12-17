import {buildingTags} from './building-assets.mjs';
import {positiveMetres} from './building-dimensions.mjs';
import {ROOF_VISUAL_RECIPE} from './shared-building-visuals.mjs';
import {planRoofEquipment} from './roof-equipment-kit.mjs';

// Roof shape/colour are source claims. Missing rise is an authored allocation
// INSIDE the adopted total height, never an additional height or a survey claim.
export const ROOF_RULES=Object.freeze({version:1,estimatedHeightFraction:.3,estimatedPitchDegrees:30,roofLevelHeightMeters:3});
export const BUILDING_SURFACE=Object.freeze({WALL:0,ROOF:1,GABLE:2,UNDERSIDE:3,FOUNDATION:4});
const supported=new Set(['gabled','hipped','pyramidal']);
const dot=(p,a)=>p[0]*a[0]+p[1]*a[1];
const closedRing=ring=>ring?.length>1&&Math.hypot(ring[0][0]-ring.at(-1)[0],ring[0][1]-ring.at(-1)[1])<1e-6?ring.slice(0,-1):ring;
export function rectangleFrame(ring){
 const original=closedRing(ring),points=original?.map(p=>[...p]);
 // Source outlines often contain an extra road/join node on a straight eave.
 // Simplify only centimetre-level collinearity for frame inference; consumers
 // keep the original source polygon for their floor and physical boundary.
 if(points)for(let changed=true;changed&&points.length>4;){changed=false;for(let i=0;i<points.length;i++){
  const a=points[(i+points.length-1)%points.length],p=points[i],b=points[(i+1)%points.length],dx=b[0]-a[0],dz=b[1]-a[1],ll=dx*dx+dz*dz;
  const t=ll?((p[0]-a[0])*dx+(p[1]-a[1])*dz)/ll:-1;
  if(t>0&&t<1&&Math.abs(dx*(p[1]-a[1])-dz*(p[0]-a[0]))/Math.sqrt(ll)<=.02){points.splice(i,1);changed=true;break;}
 }}
 if(!points||points.length!==4||points.some(p=>!p?.every(Number.isFinite)))return null;
 const edges=points.map((p,i)=>{const b=points[(i+1)%4];return[b[0]-p[0],b[1]-p[1]];});
 const longest=edges.reduce((a,b)=>Math.hypot(...a)>=Math.hypot(...b)?a:b),length=Math.hypot(...longest);
 if(length<.1)return null;
 let u=longest.map(v=>v/length);if(u[0]<0||Math.abs(u[0])<1e-9&&u[1]<0)u=u.map(v=>-v);
 u=u.map(value=>value||0);
 const v=[-u[1]||0,u[0]],us=points.map(p=>dot(p,u)),vs=points.map(p=>dot(p,v));
 const minU=Math.min(...us),maxU=Math.max(...us),minV=Math.min(...vs),maxV=Math.max(...vs),halfU=(maxU-minU)/2,halfV=(maxV-minV)/2;
 if(Math.min(halfU,halfV)<.05)return null;
 const centreU=(minU+maxU)/2,centreV=(minV+maxV)/2,centre=[u[0]*centreU+v[0]*centreV,u[1]*centreU+v[1]*centreV];
 const errors=points.map(p=>{const du=dot(p,u)-centreU,dv=dot(p,v)-centreV;return Math.hypot(Math.abs(du)-halfU,Math.abs(dv)-halfV);});
 const corners=new Set(points.map(p=>`${dot(p,u)>centreU},${dot(p,v)>centreV}`));
 if(corners.size!==4||Math.max(...errors)>Math.max(.1,Math.min(halfU,halfV)*.02))return null;
 return {centre,u,v,halfU,halfV,sourceCornerDeviationMeters:Math.max(...errors)};
}
function bearing(value){
 const compass={N:0,NNE:22.5,NE:45,ENE:67.5,E:90,ESE:112.5,SE:135,SSE:157.5,S:180,SSW:202.5,SW:225,WSW:247.5,W:270,WNW:292.5,NW:315,NNW:337.5};
 if(value==null||String(value).trim()==='')return null;
 const text=String(value).trim().toUpperCase();if(text in compass)return compass[text];
 return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)?((Number(text)%360)+360)%360:NaN;
}
function swapFrame(f){return {...f,u:f.v,v:f.u.map(v=>-v),halfU:f.halfV,halfV:f.halfU};}
export function resolveBuildingRoof(building,dimensions,rules=ROOF_RULES){
 // An authored setback is not the parent outline. A combination binds the
 // source of each roof explicitly; null records an authored flat solid.
 const roofSource=building.roofSource===undefined?building:building.roofSource;
 const tags=buildingTags(roofSource??{}),sourceShape=tags['roof:shape']??null;
 // Authored volume sets also supply min+body without geometryTopMeters. Their
 // source envelope height is not the height of every setback solid.
 const solidTop=dimensions.bodyHeightMeters!=null?(dimensions.minHeightMeters??0)+dimensions.bodyHeightMeters:dimensions.heightMeters;
 const topMeters=dimensions.geometryTopMeters??(Math.abs(solidTop-dimensions.heightMeters)<1e-6?dimensions.heightMeters:solidTop);
 const base={version:rules.version,status:'flat',shape:'flat',sourceShape,sourceKey:roofSource?.assetSource?.key??null,topMeters,eavesMeters:topMeters,riseMeters:0,
  sourceHeightMeters:positiveMetres(tags['roof:height']),sourceMaterial:tags['roof:material']??null,sourceColour:tags['roof:colour']??null,
  heightBasis:roofSource===null?'authored flat volume; no bound roof source':'existing flat presentation',reviewRequired:true,issues:[]};
 const defer=reason=>({...base,status:'deferred',issues:[reason]});
 if(!sourceShape||['flat','none'].includes(sourceShape))return base;
 if(!supported.has(sourceShape))return defer('unsupported-source-roof-shape');
 if(Math.abs(topMeters-dimensions.heightMeters)>1e-6)return defer('derived-lower-volume-is-not-source-roof');
 const source=roofSource.sourceFootprint??roofSource.facadeFootprint??roofSource;
 if(source.holes?.length)return defer('pitched-courtyard-needs-roof-lines');
 let frame=rectangleFrame(source.polygon);
 if(!frame)return defer('non-rectangular-roof-needs-roof-lines');
 const direction=bearing(tags['roof:direction']);
 if(direction!=null&&sourceShape!=='pyramidal'){
  if(!Number.isFinite(direction))return defer('invalid-source-roof-direction');
  const angle=direction*Math.PI/180,ridge=[Math.cos(angle),Math.sin(angle)];
  if(Math.abs(dot(ridge,frame.v))>.999)frame=swapFrame(frame);
  else if(Math.abs(dot(ridge,frame.u))<=.999)return defer('source-roof-direction-conflicts-with-footprint');
 }else if(tags['roof:orientation']==='across'&&sourceShape!=='pyramidal')frame=swapFrame(frame);
 if(sourceShape==='hipped'&&frame.halfU<frame.halfV-.1)return defer('hipped-across-needs-explicit-ridge');
 const available=topMeters-(dimensions.minHeightMeters??0),run=frame.halfV;
 let rise=base.sourceHeightMeters,heightBasis='source-roof-height';
 if(rise==null){
  const levels=positiveMetres(tags['roof:levels']),angle=positiveMetres(tags['roof:angle']);
  if(angle!=null){if(angle>=89)return defer('invalid-source-roof-angle');rise=run*Math.tan(angle*Math.PI/180);heightBasis='source-roof-angle';}
  else if(levels!=null){rise=levels*rules.roofLevelHeightMeters;heightBasis='source-roof-levels; authored metres per roof level';}
  else{
   if(!(rules.estimatedHeightFraction>0&&rules.estimatedHeightFraction<1&&rules.estimatedPitchDegrees>0&&rules.estimatedPitchDegrees<89))throw new RangeError('Invalid roof allocation rules');
   rise=Math.min(available*rules.estimatedHeightFraction,run*Math.tan(rules.estimatedPitchDegrees*Math.PI/180));
   heightBasis='authored-rise-allocation-inside-total-height; not measured';
  }
 }
 if(!(rise>0&&rise<available-.05))return defer('roof-rise-conflicts-with-adopted-solid-height');
 const planes=[{u:0,v:1/frame.halfV,c:1},{u:0,v:-1/frame.halfV,c:1}];
 if(sourceShape==='hipped')planes.push({u:1/frame.halfV,v:0,c:frame.halfU/frame.halfV},{u:-1/frame.halfV,v:0,c:frame.halfU/frame.halfV});
 if(sourceShape==='pyramidal')planes.push({u:1/frame.halfU,v:0,c:1},{u:-1/frame.halfU,v:0,c:1});
 return {...base,status:'pitched',shape:sourceShape,eavesMeters:topMeters-rise,riseMeters:rise,heightBasis,frame,planes,
  shapeBasis:'source roof:shape on canonical footprint; not field measurement',
  issues:heightBasis.startsWith('authored')?['missing-roof-dimensions; rise-estimated']:[]};
}
function planeValue(roof,plane,x,z){const p=[x-roof.frame.centre[0],z-roof.frame.centre[1]];return plane.c+plane.u*dot(p,roof.frame.u)+plane.v*dot(p,roof.frame.v);}
export function roofHeightAt(roof,x,z){
 if(roof.status!=='pitched')return roof.topMeters;
 return roof.eavesMeters+roof.riseMeters*Math.min(...roof.planes.map(p=>planeValue(roof,p,x,z)));
}
function clip(polygon,distance){
 const out=[];
 for(let i=0;i<polygon.length;i++){
  const a=polygon[i],b=polygon[(i+1)%polygon.length],da=distance(a),db=distance(b),insideA=da>=-1e-9,insideB=db>=-1e-9;
  if(insideA)out.push(a);
  if(insideA!==insideB){const t=da/(da-db);out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);}
 }
 return out;
}
// Intersect the ACTUAL triangulated footprint with each plane's domain. Chunk
// clipping therefore never changes the source frame/ridge or fills a courtyard.
export function partitionRoofTriangle(triangle,roof){
 return roof.planes.map(plane=>{
  let polygon=triangle;
  for(const other of roof.planes){if(other===plane)continue;polygon=clip(polygon,p=>planeValue(roof,other,...p)-planeValue(roof,plane,...p));if(polygon.length<3)break;}
  return polygon;
 }).filter(p=>p.length>=3);
}
export function roofEdgeBreaks(a,b,roof){
 const points=[0,1];
 for(let i=0;i<roof.planes.length;i++)for(let j=i+1;j<roof.planes.length;j++){
  const delta=p=>planeValue(roof,roof.planes[i],...p)-planeValue(roof,roof.planes[j],...p),da=delta(a),db=delta(b);
  if(da*db<0){const t=da/(da-db);if(t>1e-8&&t<1-1e-8)points.push(t);}
 }
 return [...new Set(points)].sort((a,b)=>a-b).map(t=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
}

// Render-only kit on the actual roof slab. The fitted frame is inset by its
// source deviation, and courtyard and unresolved roof shapes are excluded.
export function flatRoofDetails(polygon,roof,{family,seed=0,holes=[],decorativeRoof=false,visualEvidence}={}){
 if(roof?.status!=='flat'||roof.sourceShape==='none'||holes.length||family==='shelter'){
  if(visualEvidence)visualEvidence.reason=holes.length?'courtyard':'unsupported-roof';
  return [];
 }
 let frame=rectangleFrame(polygon);
 if(!frame||Math.min(frame.halfU,frame.halfV)<2.6){
  if(visualEvidence)visualEvidence.reason='unsupported-footprint';
  return [];
 }
 // Either axis can win the longest-edge comparison on a square.
 if(decorativeRoof&&Math.abs(frame.halfU-frame.halfV)<1e-6&&
   (Math.abs(frame.u[0])<Math.abs(frame.v[0])||
    Math.abs(Math.abs(frame.u[0])-Math.abs(frame.v[0]))<1e-9&&frame.u[0]*frame.u[1]<0)){
  frame=swapFrame(frame);
  if(frame.u[0]<0||frame.u[0]===0&&frame.u[1]<0)frame={...frame,u:frame.u.map(x=>-x||0),v:frame.v.map(x=>-x||0)};
 }
 const {centre,u,v}=frame, inset=frame.sourceCornerDeviationMeters+.06;
 const a=frame.halfU-inset,b=frame.halfV-inset, area=4*a*b;
 const top=roof.topMeters, height=Math.min(.78,.39+Math.sqrt(area)*.012), thickness=.19;
 const pieces=[];
 const box=(kind,x,z,width,depth,bottom,h,color)=>{
  pieces.push({kind,centre:[centre[0]+u[0]*x+v[0]*z,centre[1]+u[1]*x+v[1]*z],u,v,width,depth,bottom,height:h,color});
 };
 for(const sign of [-1,1]){
  box('parapet',0,sign*(b-thickness),2*a-.12,thickness,top,height,0x847d72);
  box('parapet',sign*(a-thickness),0,thickness,2*b-.60,top,height,0x847d72);
  box('coping',0,sign*(b-thickness),2*a,.31,top+height,.11,0xb5ab99);
  box('coping',sign*(a-thickness),0,.31,2*b-.69,top+height,.11,0xb5ab99);
 }
 const commercial=family==='commercial'||family==='office';
 const width=Math.min(6,a*.66),depth=Math.min(4,b*.65), side=seed%2===0?1:-1;
 const bulkheadHeight=Math.min(commercial?2.35:1.85,.85+Math.sqrt(area)*.045);
 const roomForPlanter=2*Math.min(frame.halfU,frame.halfV)>=ROOF_VISUAL_RECIPE.shortSide&&
  4*frame.halfU*frame.halfV>=ROOF_VISUAL_RECIPE.area&&area>=105;
 const crown=decorativeRoof&&commercial;
 const lower=crown?bulkheadHeight*.61:bulkheadHeight;
 box('bulkhead',side*a*.32,-b*.19,width,depth,top,lower,commercial?0x868c87:0xa49986);
 box('bulkhead-cap',side*a*.32,-b*.19,crown?width*.62:width+.16,crown?depth*.66:depth+.16,
  top+lower,bulkheadHeight+.13-lower,crown?0x687974:0x615d56);
 const margin=thickness+.155+ROOF_VISUAL_RECIPE.clearance;
 const planterWidth=Math.min(5.4,1.28*a-2*margin,1.36*a-width-2*ROOF_VISUAL_RECIPE.clearance);
 const planterDepth=Math.min(2.8,1.46*b-2*margin);
 const hasClearance=planterWidth>0&&planterDepth>0;
 const eligible=crown&&roomForPlanter&&hasClearance;
 const green=eligible&&seed%ROOF_VISUAL_RECIPE.greenFraction===0;
 if(visualEvidence){
  visualEvidence.eligible=eligible;
  visualEvidence.reason=green?'adopted':eligible?'not-selected-by-seed':!crown?'protected-or-roof-access':
   !roomForPlanter?'below-roof-size-threshold':'insufficient-clearance';
 }
 if(area>=105){
  const kind=commercial?'hvac':family==='civic'?'skylight':'tank-housing';
  const legacyW=Math.min(4.8,a*.52),legacyD=Math.min(2.2,b*.51);
  if(green){
   box('planter',-side*a*.36,b*.27,planterWidth,planterDepth,top,.68,ROOF_VISUAL_RECIPE.planterColor);
  }else{
   box(kind,-side*a*.36,b*.27,legacyW,legacyD,top,kind==='skylight'?.30:.86,kind==='skylight'?0x607b84:0x656e6b);
  }
  const slotAvoidW=Math.max(legacyW,planterWidth>0?planterWidth:0);
  const slotAvoidD=Math.max(legacyD,planterDepth>0?planterDepth:0);
  const avoid=[
   {x:side*a*.32,z:-b*.19,w:width+.16,d:depth+.16},
   {x:-side*a*.36,z:b*.27,w:slotAvoidW,d:slotAvoidD},
  ];
  const kitPieces=planRoofEquipment({halfA:a-thickness*1.5,halfB:b-thickness*1.5,top,family,seed,area,avoid});
  for(const item of kitPieces){
   box(item.kind,item.x,item.z,item.width,item.depth,item.bottom,item.height,item.color);
  }
 }
 return pieces;
}
