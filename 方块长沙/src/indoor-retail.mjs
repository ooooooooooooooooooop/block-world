import * as THREE from 'three';
import {levelElevation} from './building-levels.mjs';
import {ownVisibleSurface} from './surface-ownership.mjs';
import {drawFittedText,fontStack} from './typography.mjs';
import {createImmutableRenderPool} from './immutable-render-pool.mjs';

let defaultIndoorSignPool=null;
function getDefaultIndoorSignPool(){
 if(!defaultIndoorSignPool)defaultIndoorSignPool=createImmutableRenderPool();
 return defaultIndoorSignPool;
}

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
export function addIndoorSignBatches(signs,doc=globalThis.document,{pool=null}={}) {
 const tileWidth=512,tileHeight=128,maxAtlasWidth=2048,gap=2;
 if(!signs.length)return;
 const renderPool=pool??getDefaultIndoorSignPool();
 const family=fontStack(doc);
 const byLevel=new Map();
 for(const item of signs){
  if(!byLevel.has(item.level))byLevel.set(item.level,[]);
  byLevel.get(item.level).push(item);
 }
 for(const [level,levelSigns] of byLevel){
  let cursorX=0,cursorY=0,usedW=0;
  const placements=[];
  for(const item of levelSigns){
   const f=item.front;
   const w=Math.min(f.width-.5,9),h=.40;
   const scale=Math.min((tileWidth-8)/w,(tileHeight-8)/h);
   const drawW=Math.max(1,Math.ceil(w*scale));
   const drawH=Math.max(1,Math.ceil(h*scale));
   const cellW=Math.min(maxAtlasWidth,drawW+gap*2);
   if(cursorX>0&&cursorX+cellW>maxAtlasWidth){
    cursorX=0;
    cursorY+=tileHeight;
   }
   const x=cursorX+Math.floor((cellW-drawW)/2);
   const y=cursorY+(tileHeight-drawH)/2;
   placements.push({front:f,w,h,x,y,width:drawW,height:drawH,cellW});
   cursorX+=cellW;
   if(cursorX>usedW)usedW=cursorX;
  }
  const cw=Math.max(1,usedW),ch=Math.max(tileHeight,cursorY+tileHeight);
  const pageKey=placements.map(p=>`${p.front.tenant}|${p.w}`).join(';');
  const buildAtlas=()=>{
   const canvas=doc.createElement('canvas');
   canvas.width=cw;canvas.height=ch;
   const context=canvas.getContext('2d');
   for(const p of placements){
    drawFittedText(context,p.front.tenant,{width:p.width,height:p.height,x:p.x,y:p.y,color:'#fff5df',family});
   }
   const texture=new THREE.CanvasTexture(canvas);
   texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
   return texture;
  };
  const texture=renderPool
   .acquireTexture({type:'indoor-sign-atlas',text:pageKey,style:{color:'#fff5df',family},width:cw,height:ch,colorSpace:THREE.SRGBColorSpace,anisotropy:4},buildAtlas).texture;
  const buildMat=()=>new THREE.MeshBasicMaterial({map:texture,toneMapped:false,alphaTest:.35,alphaToCoverage:true});
  const material=renderPool
   .acquireMaterial({model:'basic',map:texture,toneMapped:false,alphaTest:.35,alphaToCoverage:true,environmentScope:'none'},buildMat,{immutable:true}).material;
  const vertices=[],uv=[],indices=[];
  for(const p of placements){
   const f=p.front;
   const vertex=vertices.length/3;
   for(const [across,up] of [[0,1],[1,1],[0,0],[1,0]]){
    const offset=(across-.5)*p.w;
    vertices.push(f.localX+f.nz*offset+f.nx*.12,f.floorY+f.height-.34+(up-.5)*p.h,f.localZ-f.nx*offset+f.nz*.12);
    uv.push((p.x+across*p.width)/cw,1-(p.y+(1-up)*p.height)/ch);
   }
   indices.push(vertex,vertex+2,vertex+1,vertex+2,vertex+3,vertex+1);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setIndex(indices);
  const mesh=new THREE.Mesh(geometry,material);
  mesh.userData.decorativeVisual=true;
  mesh.userData.referenceLabel=true;
  level.add(mesh);
 }
}

export function renderIndoorRetail(fronts,entry,{materials:m,box:buildBox,sign,visibility,instanceTrim=Boolean(visibility),pool=null}){
 const root=new THREE.Group();root.name='source-indoor-retail';entry.indoorRetail??=[];entry.furniture??=[];
 const levels=new Map(),signs=[],instances=new Map();
 const transform=new THREE.Object3D();
 for(const f of fronts){
  let level=root;
  if(visibility){
   if(!levels.has(f.level)){
    const group=new THREE.Group();group.name='indoor-retail-'+f.level;
    levels.set(f.level,group);root.add(group);
    entry.retailRenderLevels??=[];
    entry.retailRenderLevels.push({group,...visibility(f)});
   }
   level=levels.get(f.level);
  }
  const group=new THREE.Group();group.name=f.id;group.position.set(f.x-entry.originX,f.floorY,f.z-entry.originZ);group.rotation.y=Math.atan2(f.nx,f.nz);
  group.userData.indoorRetail={id:f.id,tenant:f.tenant,unit:f.unit,level:f.level,sourceAreaId:f.sourceAreaId};root.add(group);
  const box=(group,material,x,y,z,sx,sy,sz)=>{
   // The named finished floor and display pedestals keep their ownership
   // metadata. Repeating untextured trim and display parts share unit boxes.
   if(!instanceTrim||material.map||material===m.floor||material===m.stone)return buildBox(group,material,x,y,z,sx,sy,sz);
   if(!instances.has(level))instances.set(level,new Map());
   const materials=instances.get(level);
   if(!materials.has(material))materials.set(material,[]);
   materials.get(material).push(group.position.x+f.nz*x+f.nx*z,group.position.y+y+sy/2,
    group.position.z-f.nx*x+f.nz*z,group.rotation.y,sx,sy,sz);
  };
  const w=f.width,h=f.height,d=f.depth;
  const openEntry=Boolean(f.openEntry);
  const doorWidth=openEntry?Math.min(w-.4,Math.max(2.2,Number(f.doorWidth)||2.4)):0;
  const doorHalf=doorWidth/2;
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
  for(let i=1;i<panelCount;i++){
   const mx=-w/2+w*i/panelCount;
   if(openEntry&&Math.abs(mx)<doorHalf+.05)continue;
   box(group,m.metal,mx,0,.028,.045,h-.67,.07);
  }
  if(openEntry){
   for(const side of[-1,1])box(group,m.metal,side*(doorHalf+.03),0,.028,.06,h-.67,.09);
   const wingGlassW=(w-doorWidth)/2-.06;
   if(wingGlassW>.05){
    for(const side of[-1,1]){
     const wingGlass=new THREE.Mesh(new THREE.PlaneGeometry(wingGlassW,h-.70),m.glass);
     wingGlass.position.set(side*(doorHalf+wingGlassW/2),(h-.70)/2+.025,.045);
     wingGlass.name=f.id+':glass-wing:'+(side<0?'left':'right');
     group.add(wingGlass);
    }
   }
  }else{
   const glass=new THREE.Mesh(new THREE.PlaneGeometry(w-.12,h-.70),m.glass);glass.position.set(0,(h-.70)/2+.025,.045);if(instanceTrim)glass.userData.batchOnlyRetailPane=true;group.add(glass);
  }
  // One wordmark per source unit prevents its name repeating on every edge.
  if(f.sign){
   if(visibility)signs.push({level,front:{...f,localX:group.position.x,localZ:group.position.z}});
   else sign(group,f.tenant,0,h-.34,.12,Math.min(w-.5,9),.40,0,null,'#fff5df');
  }
  const displays=Math.max(1,Math.min(4,Math.floor(w/4)));
  for(let i=0;i<displays;i++){
   const x=(i-(displays-1)/2)*Math.min(3.5,w/(displays+.3)),z=-d*.54;
   if(openEntry&&Math.abs(x)<doorHalf+.45)continue;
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
  if(openEntry){
   const counterW=Math.min(doorWidth-.2,2.2),counterDepth=.34,counterZ=-1.00;
   const counter=box(group,m.stone,0,0,counterZ,counterW,.88,counterDepth);
   counter.name=f.id+':open-entry-counter';
   counter.userData.floorAnchorId=f.floorAnchor.id;
   const topWidth=counterW+.04,topHeight=.04;
   box(group,m.wood,0,.88,counterZ,topWidth,topHeight,counterDepth);
   entry.furniture.push({
    x:f.x+f.nx*counterZ,z:f.z+f.nz*counterZ,alongX:f.nz,alongZ:-f.nx,
    halfAlong:topWidth/2,halfAcross:counterDepth/2,minY:f.floorY,maxY:f.floorY+.88+topHeight,
    kind:'open-entry-counter',storefrontId:f.id,
   });
   const wingLen=(w-doorWidth)/2,wingHalf=wingLen/2;
   if(wingHalf>.02){
    for(const side of[-1,1]){
     const localCenter=side*(doorHalf+wingHalf);
     entry.furniture.push({x:f.x+f.nz*localCenter+f.nx*.045,z:f.z-f.nx*localCenter+f.nz*.045,alongX:f.nz,alongZ:-f.nx,halfAlong:wingHalf,halfAcross:.065,minY:f.floorY,maxY:f.topY,kind:'indoor-retail-glazing',storefrontId:f.id,wing:side<0?'left':'right'});
    }
   }
  }else{
   entry.furniture.push({x:f.x+f.nx*.045,z:f.z+f.nz*.045,alongX:f.nz,alongZ:-f.nx,halfAlong:w/2,halfAcross:.065,minY:f.floorY,maxY:f.topY,kind:'indoor-retail-glazing',storefrontId:f.id});
  }
  entry.indoorRetail.push({...f,showcaseOnly:!openEntry});
  // Keep source instances as data, but submit their static geometry together.
  // Existing material batching can now merge all shared trim/display meshes;
  // adding another unit does not require a separate set of draw calls.
  group.updateMatrix();
  for(const mesh of [...group.children]){mesh.applyMatrix4(group.matrix);mesh.userData.indoorRetailId=f.id;level.add(mesh);}
  root.remove(group);
 }
 for(const [level,materials] of instances)for(const [material,parts] of materials){
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(),material,parts.length/7);
  mesh.castShadow=mesh.receiveShadow=true;
  for(let i=0;i<parts.length;i+=7){
   transform.position.fromArray(parts,i);
   transform.rotation.y=parts[i+3];
   transform.scale.fromArray(parts,i+4);
   transform.updateMatrix();
   mesh.setMatrixAt(i/7,transform.matrix);
  }
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  level.add(mesh);
 }
 if(signs.length)addIndoorSignBatches(signs,globalThis.document,{pool});
 return root;
}
