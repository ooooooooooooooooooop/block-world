import * as THREE from 'three';
import {levelElevation} from './building-levels.mjs';
import {ownVisibleSurface} from './surface-ownership.mjs';

const polygonKey=(polygon,holes=[])=>JSON.stringify([polygon,holes]);
const heightFor=(plan,front,levels,{baseElevation,floors}={})=>{
 const matches=floors?.filter(f=>f.level===front.level);
 if(!Number.isFinite(baseElevation)||matches?.length!==1||matches[0].anchor?.level!==front.level||!Number.isFinite(matches[0].anchor.y)||matches[0].y!==matches[0].anchor.y)throw new RangeError('Missing or ambiguous indoor finished floor: '+front.level);
 const anchor=matches[0].anchor,floor=anchor.y-baseElevation;
 const clear=levelElevation(levels,front.nextLevel)-plan.slabThickness-floor;
 if(clear<=2.5)throw new RangeError('Indoor retail level has insufficient headroom');
 return{floor,anchor,height:clear*(1-plan.headerFraction)};
};

// The source wall identity and named levels bind the offline Boolean cuts to
// current solids. Public support/route geometry remains owned by circulation.
export function indoorRetailVolumes(volumes,plan,levels,bindings){
 const cuts=new Map(plan.cuts.map(c=>[c.level+':'+polygonKey(c.sourcePolygon,c.sourceHoles),c]));
 const stages=[...new Set(plan.fronts.map(f=>f.level))].map(level=>{const f=plan.fronts.find(f=>f.level===level),h=heightFor(plan,f,levels,bindings);return{level,lo:h.floor,hi:h.floor+h.height};});
 const out=[];let applied=0;
 for(const volume of volumes){
  const stage=stages.find(s=>volume.minHeight<s.hi-1e-7&&volume.maxHeight>s.lo+1e-7);
  const cut=stage&&cuts.get(stage.level+':'+polygonKey(volume.polygon,volume.holes));
  if(!cut){out.push(volume);continue;}
  const lo=Math.max(volume.minHeight,stage.lo),hi=Math.min(volume.maxHeight,stage.hi);
  if(volume.minHeight<lo-1e-7)out.push({...volume,maxHeight:lo});
  for(const [index,r] of cut.regions.entries())out.push({...volume,...r,id:`${volume.id}-showcase-${index}`,minHeight:lo,maxHeight:hi,interiorMaterial:'interiorWall'});
  if(volume.maxHeight>hi+1e-7)out.push({...volume,id:volume.id+'-showcase-header',minHeight:hi});
  applied++;
 }
 if(plan.fronts.length&&!applied)throw new RangeError('Indoor retail plan is stale: no current source walls match');
 return out;
}

export function resolveIndoorRetail(plan,{levels,baseElevation,floors}){
 if(!Number.isFinite(baseElevation))throw new RangeError('Invalid indoor retail datum');
 return plan.fronts.map(front=>{const h=heightFor(plan,front,levels,{baseElevation,floors}),width=Math.hypot(front.end[0]-front.start[0],front.end[1]-front.start[1]);
  if(width<2||front.depth<=0||Math.abs(Math.hypot(front.nx,front.nz)-1)>.00001)throw new RangeError('Invalid source indoor frontage');
  return{...front,x:(front.start[0]+front.end[0])/2,z:(front.start[1]+front.end[1])/2,width,floorAnchor:h.anchor,floorY:h.anchor.y,height:h.height,topY:baseElevation+h.floor+h.height,
    source:plan.source,mapVersion:plan.mapVersion,appearanceReference:plan.appearanceReference,appearanceBasis:plan.appearanceBasis};
 });
}

// Source-backed storefront instances use one modelling recipe. The room behind
// each window is a shallow display pocket, with physical glazing at its front;
// tenant identity is never inferred from a random facade colour or old name.
export function renderIndoorRetail(fronts,entry,{materials:m,box,sign}){
 const root=new THREE.Group();root.name='source-indoor-retail';entry.indoorRetail??=[];entry.furniture??=[];
 for(const f of fronts){
  const group=new THREE.Group();group.name=f.id;group.position.set(f.x-entry.originX,f.floorY,f.z-entry.originZ);group.rotation.y=Math.atan2(f.nx,f.nz);
  group.userData.indoorRetail={id:f.id,tenant:f.tenant,unit:f.unit,level:f.level,sourceAreaId:f.sourceAreaId};root.add(group);
  const w=f.width,h=f.height,d=f.depth;
  ownVisibleSurface(box(group,m.floor,0,-.05,-d/2,w,.05,d),{id:f.id+':floor-finish',priority:2,level:f.level,anchor:f.floorAnchor,source:f.source});
  // Adjacent fronts of one tenant share the Boolean pocket union. Its actual
  // solid boundary supplies rear/side walls; independent rectangular room
  // boxes here would intersect at corners and block the neighbouring window.
  box(group,m.ceiling,0,h-.09,-d/2,w,.09,d);
  // A dark upper fascia and fine stone piers follow the actual shop span.
  box(group,m.metal,0,h-.67,.055,w,.67,.10);
  box(group,m.wall,0,h+.02,.04,w,.22,.12);
  box(group,m.light,0,h-.1,-d*.5,w-.16,.035,.1);
  for(const side of[-1,1])box(group,m.metal,side*(w/2-.045),0,.02,.09,h,.10);
  const panelCount=Math.max(1,Math.ceil(w/3.4));
  for(let i=1;i<panelCount;i++)box(group,m.metal,-w/2+w*i/panelCount,0,.028,.045,h-.67,.07);
  const glass=new THREE.Mesh(new THREE.PlaneGeometry(w-.12,h-.70),m.glass);glass.position.set(0,(h-.70)/2+.025,.045);group.add(glass);
  // One wordmark per source unit prevents its name repeating on every edge.
  if(f.sign)sign(group,f.tenant,0,h-.34,.12,Math.min(w-.5,9),.40,0,null,'#fff5df');
  const displays=Math.max(1,Math.min(4,Math.floor(w/4)));
  for(let i=0;i<displays;i++){
   const x=(i-(displays-1)/2)*Math.min(3.5,w/(displays+.3)),z=-d*.54;
   const pedestal=box(group,m.stone,x,0,z,Math.min(1.65,w/(displays+.5)),.18,.6);pedestal.name=f.id+':display-base:'+i;pedestal.userData.floorAnchorId=f.floorAnchor.id;
   if(f.profile==='accessories'||f.profile==='eyewear'){
    box(group,m.wood,x,.175,z,1.35,.62,.48);
    box(group,m.light,x,.805,z,1.4,.04,.52);
    for(const side of[-1,0,1])box(group,m.metal,x+side*.36,.865,z,.20,.15,.16);
   }else if(f.profile==='electronics'){
    box(group,m.wood,x,.175,z,1.65,.72,.65);
    for(const side of[-1,1]){box(group,m.metal,x+side*.4,.915,z,.34,.025,.24);box(group,m.light,x+side*.4,.944,z,.27,.01,.18);}
   }else{
    // Neutral abstract window mannequins follow the reference's display scale.
    for(const side of[-1,1])box(group,m.mannequin,x+side*.10,.18,z,.12,.70,.16);
    box(group,m.display,x,.94,z,.43,.57,.25);
    box(group,m.mannequin,x,1.56,z,.21,.23,.21);
    for(const side of[-1,1])box(group,m.mannequin,x+side*.28,1.02,z,.10,.43,.13);
   }
  }
  entry.furniture.push({x:f.x+f.nx*.045,z:f.z+f.nz*.045,alongX:f.nz,alongZ:-f.nx,halfAlong:w/2,halfAcross:.065,minY:f.floorY,maxY:f.topY,kind:'indoor-retail-glazing',storefrontId:f.id});
  entry.indoorRetail.push({...f,showcaseOnly:true});
  // Keep source instances as data, but submit their static geometry together.
  // Existing material batching can now merge all shared trim/display meshes;
  // adding another unit does not require a separate set of draw calls.
  group.updateMatrix();
  for(const mesh of [...group.children]){mesh.applyMatrix4(group.matrix);mesh.userData.indoorRetailId=f.id;root.add(mesh);}
  root.remove(group);
 }
 return root;
}
