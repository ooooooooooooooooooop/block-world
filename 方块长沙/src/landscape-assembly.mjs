import {regionContains} from './surface-openings.mjs';
import {createPlanarIndex} from './planar-index.mjs';
import {waterHeightAt} from './water-bodies.mjs';

const hash=(x,z,seed)=>{let n=Math.imul(x+seed,374761393)^Math.imul(z-seed,668265263);n=Math.imul(n^(n>>>13),1274126177);return((n^(n>>>16))>>>0)/4294967296;};
const distanceToSegment=(p,a,b)=>{const dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz||1)));return Math.hypot(p.x-a.x-dx*t,p.z-a.z-dz*t);};
const point=p=>Array.isArray(p)?{x:p[0],z:p[2]}:p;
const ellipse=(p,site,radius)=>((p.x-site.centre.x)/radius[0])**2+((p.z-site.centre.z)/radius[1])**2<1;

export function conflictsWithLandscapeAir(o,airClearances){
 return airClearances.some(c=>{
  const a=point(c.from),b=point(c.to),dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz),t=Math.max(0,Math.min(1,((o.x-a.x)*dx+(o.z-a.z)*dz)/(length*length||1)));
  const scale=o.scale??o.dimensions.scale??1;
  // The proxy radius fits the static rotated voxels. Add maximum shader sway.
  const r=(o.dimensions.crownDiameter??Math.hypot(o.dimensions.width,o.dimensions.depth))*scale/2+(o.profile==='canopy-proxy'?.18:0);
  const y=c.from[1]+(c.to[1]-c.from[1])*t,slope=Math.abs(c.to[1]-c.from[1])/(length||1)*r;
  return distanceToSegment(o,a,b)<r+c.width/2&&o.y+o.dimensions.height*scale>y-c.below-slope&&o.y<y+c.above+slope;
 });
}

// One terrain/occupation consumer produces repeatable scene fields. It never
// edits the DEM or invents mapped tree identities. Rendered trunks/outcrops use
// the existing environment component geometry and collider producer together.
export function compileLandscapeAssembly({entry,data,cover,sites,heightAt,paths=[],regions=[],sourceCrownOverlap=null,airClearances=[]}){
 if(typeof heightAt!=='function')throw new TypeError('Landscape assembly needs the actual terrain sampler');
 const size=entry.terrain.size,inside=p=>p.x>=entry.originX&&p.x<entry.originX+size&&p.z>=entry.originZ&&p.z<entry.originZ+size;
 const hardReserved=[...(data.buildings??[]),...regions].filter(r=>r.polygon?.length>=3),reserved=[...hardReserved,...(data.water??[])];
 const lines=[...(data.roads??[]),...paths].flatMap(path=>{const points=path.points??[];return points.slice(1).map((b,i)=>({a:point(points[i]),b:point(b),width:path.width??2}));});
 const nearRegion=(p,r,margin)=>regionContains(r,p.x,p.z)||margin>0&&r.polygon.some((a,i)=>distanceToSegment(p,{x:a[0],z:a[1]},{x:r.polygon[(i+1)%r.polygon.length][0],z:r.polygon[(i+1)%r.polygon.length][1]})<margin);
 const occupied=(p,margin,site,allowShore=false)=>(allowShore?hardReserved:reserved).some(r=>nearRegion(p,r,margin))||lines.some(l=>distanceToSegment(p,l.a,l.b)<l.width/2+margin)||(site.viewReservations??[]).some(l=>distanceToSegment(p,l.a,l.b)<l.width/2+margin);
 const conflictsWithClearance=o=>conflictsWithLandscapeAir(o,airClearances);
 const objects=[],fields=[],rejected={outsideCover:0,publicOrBuilt:0,mappedSource:0,invalidGround:0,airClearance:0};
 for(const site of sites){
  for(const field of site.fields){
   if(!(field.spacing>0&&field.radius.every(n=>n>0)&&field.height[1]>=field.height[0]&&field.crown[1]>=field.crown[0]))throw new RangeError('Invalid landscape field');
   const seed=[...site.id+':'+field.id].reduce((n,c)=>Math.imul(n,31)+c.charCodeAt(0)|0,17),rows=[];
   const nx=Math.ceil(field.radius[0]/field.spacing),nz=Math.ceil(field.radius[1]/field.spacing);
   for(let iz=-nz;iz<=nz;iz++)for(let ix=-nx;ix<=nx;ix++){
    const p={x:site.centre.x+(ix+(hash(ix,iz,seed)-.5)*.84)*field.spacing,z:site.centre.z+(iz+(hash(ix,iz,seed+1)-.5)*.84)*field.spacing};
    if(!inside(p)||!ellipse(p,site,field.radius)||Math.hypot(p.x-site.centre.x,p.z-site.centre.z)<field.clearRadius)continue;
    const edgeNorm=((p.x-site.centre.x)/field.radius[0])**2+((p.z-site.centre.z)/field.radius[1])**2;
    const edgeAngle=Math.atan2(p.z-site.centre.z,p.x-site.centre.x);
    const edgeLimit=.86+.14*Math.sin(edgeAngle*3+seed*.001)+.08*Math.cos(edgeAngle*7-seed*.0007);
    if(edgeNorm>edgeLimit)continue;
    if(!cover||!field.cover.includes(cover.layerAt(p.x-entry.originX,p.z-entry.originZ))){rejected.outsideCover++;continue;}
    if(occupied(p,field.kind==='tree'?1.05:1.7,site)){rejected.publicOrBuilt++;continue;}
    const wave=.5+.32*Math.sin(p.x*.041+p.z*.029+seed*.001)+.18*Math.cos(p.x*.019-p.z*.053);
    const t=Math.max(0,Math.min(1,hash(ix,iz,seed+2)*.68+wave*.32));
    const height=field.height[0]+(field.height[1]-field.height[0])*t;
    const crown=field.crown[0]+(field.crown[1]-field.crown[0])*Math.max(0,Math.min(1,hash(ix,iz,seed+3)*.74+t*.26));
    if(field.kind==='tree'&&sourceCrownOverlap?.(p,crown/2)){rejected.mappedSource++;continue;}
    const y=heightAt(p.x,p.z);if(!Number.isFinite(y)){rejected.invalidGround++;continue;}
    const record={id:`landscape:${site.id}:${field.id}:${ix}:${iz}`,kind:field.kind,profile:field.profile,variant:field.variant,...p,y,yaw:hash(ix,iz,seed+4)*Math.PI*2,variationSeed:hash(ix,iz,seed+5),leafTint:field.leafTint??(field.kind==='tree'?0xffc6d3:0xf0c6c0),dimensions:field.kind==='tree'?{height,crownDiameter:crown,trunkDiameter:.42+t*.25}:{height,width:crown,depth:crown*.86},source:{state:'photo-informed-estimate',url:site.source,epoch:site.epoch,basis:site.basis,cover:'ESA WorldCover class; individual stem positions are estimates'}};
    if(conflictsWithClearance(record)){rejected.airClearance++;continue;}
    objects.push(record);rows.push(record.id);
   }
   fields.push({siteId:site.id,objectId:site.objectId,fieldId:field.id,kind:field.kind,count:rows.length,source:site.source,epoch:site.epoch,dimensionsEstimated:true,ids:rows});
  }
  for(const [i,rock]of (site.rocks??[]).entries()){
   const p={x:site.centre.x+rock.offset[0],z:site.centre.z+rock.offset[1]};if(!inside(p))continue;
   if(occupied(p,Math.hypot(rock.width,rock.depth)/2+.45,site)){rejected.publicOrBuilt++;continue;}
   const heights=[[-1,-1],[-1,1],[1,-1],[1,1],[0,0]].map(([x,z])=>heightAt(p.x+x*rock.width/2,p.z+z*rock.depth/2));if(!heights.every(Number.isFinite)){rejected.invalidGround++;continue;}
   objects.push({id:`landscape:${site.id}:rock:${i}`,kind:'rock',profile:'rock-outcrop',...p,y:Math.min(...heights)-.12,yaw:(i%2?-.3:.2),dimensions:{width:rock.width,height:rock.height,depth:rock.depth},source:{state:'photo-informed-estimate',url:site.source,epoch:site.epoch,basis:'Photo-observed outcrop family; local offsets/dimensions estimated; bottom embedded in the same terrain sampler'}});
  }
  for(const bank of site.shorelines??[]){
   const water=(data.water??[]).find(w=>w.sourceKey===bank.sourceKey);if(!water)continue;
   const ids=[],seen=new Set();
   // Stations use the world grid rather than distance from a clipped tile edge.
   // Only source shoreLines participate: tile cuts never become artificial banks.
   for(const line of water.shoreLines??[])for(let i=1;i<line.length;i++){
    const a=line[i-1],b=line[i],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);if(length<.001)continue;
    const axis=Math.abs(dx)>=Math.abs(dz)?0:1,delta=b[axis]-a[axis];
    for(let k=Math.ceil(Math.min(a[axis],b[axis])/bank.spacing);k<=Math.floor(Math.max(a[axis],b[axis])/bank.spacing);k++){
     const t=(k*bank.spacing-a[axis])/delta,p={x:a[0]+dx*t,z:a[1]+dz*t},key=`${Math.round(p.x*1000)}:${Math.round(p.z*1000)}`;
     if(!inside(p)||seen.has(key))continue;seen.add(key);
     let nx=-dz/length,nz=dx/length;if(regionContains(water,p.x+nx*.3,p.z+nz*.3)){nx=-nx;nz=-nz;}
     const y=waterHeightAt(water,p.x,p.z),ground=heightAt(p.x+nx*.55,p.z+nz*.55);if(!Number.isFinite(ground)){rejected.invalidGround++;continue;}
     const seed=Math.round(p.x*1000)^Math.round(p.z*1000),rows=Math.max(1,Math.min(4,Math.ceil((ground-y+.25)/.65)));
     for(let row=0;row<rows;row++){
      const v=hash(seed,row,71),width=bank.spacing*(.84+v*.28),depth=.7+hash(seed,row,73)*.45,position={x:p.x+nx*(.12+row*.07),z:p.z+nz*(.12+row*.07)};
      if(occupied(position,Math.hypot(width,depth)/2+.45,site,true)){rejected.publicOrBuilt++;continue;}
      const id=`landscape:${site.id}:shore:${bank.sourceKey}:${key}:${row}`;ids.push(id);
      objects.push({id,kind:'rock',profile:'rock-outcrop',...position,y:y-.18+row*(ground-y+.12)/rows,yaw:Math.atan2(-dz,dx)+(v-.5)*.35,dimensions:{width,depth,height:(ground-y+.35)/rows*(.9+hash(seed,row,79)*.2)},source:{state:'photo-informed-estimate',url:site.source,epoch:site.epoch,sourceKey:bank.sourceKey,basis:'Irregular stacked bank stones follow true source shorelines; water datum and terrain retained; rock dimensions and placement estimated'}});
     }
    }
   }
   fields.push({siteId:site.id,objectId:site.objectId,fieldId:'shore:'+bank.sourceKey,kind:'rock',count:ids.length,source:site.source,dimensionsEstimated:true,ids});
  }
 }
 const crowns=objects.filter(o=>o.kind==='tree'),index=createPlanarIndex(crowns,o=>{const r=o.dimensions.crownDiameter/2;return{minX:o.x-r,maxX:o.x+r,minZ:o.z-r,maxZ:o.z+r};});
 const publicRegions=[...(entry.publicAreas??[]),...(entry.elevatedPublicAreas??[])];
 const roadLines=(entry.roads??[]).flatMap(road=>{
  const radius=Math.max((road.width??2)/2,...(road.crossSection?.bands??[]).flatMap(b=>[Math.abs(b.min),Math.abs(b.max)]));
  return road.points.slice(1).map((b,i)=>({a:point(road.points[i]),b:point(b),width:radius*2}));
 });
 const corridors=createPlanarIndex([...lines,...roadLines],({a,b,width})=>({
  minX:Math.min(a.x,b.x)-width/2,maxX:Math.max(a.x,b.x)+width/2,
  minZ:Math.min(a.z,b.z)-width/2,maxZ:Math.max(a.z,b.z)+width/2
 }));
 const reservesDecoration=(p,r)=>publicRegions.some(region=>nearRegion(p,region,r))||corridors.query(p.x-r,p.z-r,p.x+r,p.z+r).some(l=>distanceToSegment(p,l.a,l.b)<l.width/2+r);
 return{objects,reservesDecoration,evidence:{version:2,fields,rejected,estimated:true,terrainEdited:false,sourceTreeIdentitiesPreserved:true,airClearances:airClearances.map(c=>c.id)},conflictsWithClearance,suppressesProxy:(x,z,radius=0)=>index.query(x-radius,z-radius,x+radius,z+radius).some(o=>Math.hypot(x-o.x,z-o.z)<radius+o.dimensions.crownDiameter/2)};
}
