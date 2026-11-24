import {surfaceRing,regionContains,createSurfaceOpenings} from './surface-openings.mjs';
const EPS=1e-5,point=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t),distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export function precinctLocal(frame,p){const x=p[0]-frame.centre[0],z=p[1]-frame.centre[1];return[x*frame.u[0]+z*frame.u[1],x*frame.v[0]+z*frame.v[1]];}
export function precinctWorld(frame,p){return[frame.centre[0]+p[0]*frame.u[0]+p[1]*frame.v[0],frame.centre[1]+p[0]*frame.u[1]+p[1]*frame.v[1]];}
function overlap(a,b,c,d){const dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz);if(l<EPS||[c,d].some(p=>Math.abs(dx*(p[1]-a[1])-dz*(p[0]-a[0]))/l>EPS))return null;const t=p=>((p[0]-a[0])*dx+(p[1]-a[1])*dz)/(l*l),lo=Math.max(0,Math.min(t(c),t(d))),hi=Math.min(1,Math.max(t(c),t(d)));return hi-lo>EPS?[lo,hi]:null;}
function portInterval(a,b,port){const dx=port.to[0]-port.from[0],dz=port.to[1]-port.from[1],l=Math.hypot(dx,dz);if(!(l>0&&port.width>0))throw new RangeError('Invalid precinct opening');const q=p=>[((p[0]-port.from[0])*dx+(p[1]-port.from[1])*dz)/l,(-(p[0]-port.from[0])*dz+(p[1]-port.from[1])*dx)/l],u=q(a),v=q(b);let lo=0,hi=1;for(const [i,min,max]of [[0,-EPS,l+EPS],[1,-port.width/2,port.width/2]]){const d=v[i]-u[i];if(Math.abs(d)<EPS){if(u[i]<min||u[i]>max)return null;}else{const x=(min-u[i])/d,y=(max-u[i])/d;lo=Math.max(lo,Math.min(x,y));hi=Math.min(hi,Math.max(x,y));}}return hi-lo>EPS?[lo,hi]:null;}
function remainder(cuts){const sorted=cuts.sort((a,b)=>a[0]-b[0]),out=[];let at=0;for(const [lo,hi]of sorted){if(lo>at+EPS)out.push([at,lo]);at=Math.max(at,hi);}if(at<1-EPS)out.push([at,1]);return out;}

// A compound has source-owned regions, explicit joints and exterior openings.
// Closed guard runs and clear gaps are compiled once, before rendering or routes.
export function compilePrecinct({id,regions,ports=[]}){
 if(!id||!regions?.length||new Set(regions.map(r=>r.id)).size!==regions.length)throw new RangeError('Invalid precinct regions');
 const normalized=regions.map(r=>({...r,polygon:surfaceRing(r.polygon)})),edges=normalized.flatMap(r=>r.polygon.map((a,i)=>({region:r.id,index:i,a,b:r.polygon[(i+1)%r.polygon.length]}))),joints=[],runs=[];
 for(const e of edges){const cuts=[];for(const other of edges){if(other.region===e.region)continue;const shared=overlap(e.a,e.b,other.a,other.b);if(shared){cuts.push(shared);if(e.region<other.region)joints.push({id:`${id}:joint:${e.region}:${other.region}:${e.index}`,regions:[e.region,other.region],a:point(e.a,e.b,shared[0]),b:point(e.a,e.b,shared[1]),width:distance(e.a,e.b)*(shared[1]-shared[0])});}}
  for(const p of ports){const cut=portInterval(e.a,e.b,p);if(cut)cuts.push(cut);}
  for(const [i,[lo,hi]]of remainder(cuts).entries())runs.push({id:`${id}:${e.region}:edge${e.index}:run${i}`,region:e.region,a:point(e.a,e.b,lo),b:point(e.a,e.b,hi)});
 }
 return{id,regions:normalized,ports,joints,boundaryRuns:runs};
}
export function resolveHeritageTerrainPort(site,heightAt){
 if(!site.port.terrainCandidates)return site;
 const landingLength=.36,maxRiser=.16,minTread=.26,edge=site.frame.halfV,candidates=site.port.terrainCandidates.map(candidate=>{
  const sign=candidate.side==='north'?-1:1,p=precinctWorld(site.frame,[0,sign*(edge+candidate.run)]),rise=site.platform.topY-heightAt(...p),steps=Math.ceil(rise/maxRiser),tread=(candidate.run+.01-2*landingLength)/steps;
  return{...candidate,rise,steps,tread,valid:rise>0&&tread>=minTread};
 }),selected=candidates.find(c=>c.valid);
 if(!selected)throw new RangeError('No terrain-safe heritage entry flight: '+site.id);
 const sign=selected.side==='north'?-1:1,port={...site.port,side:selected.side,run:selected.run,terrainFit:{selected,candidates,minTread,maxRiser,landingLength,basis:'Whole source-clear flight envelope and finished local terrain; estimated public access, not a surveyed door'}};
 return{...site,port,publicPath:{...site.publicPath,offset:site.shape==='enclosed-hall'?sign*Math.max(0,edge-site.hallLayout.centreInset):site.publicPath.offset},precinct:null};
}
export function heritagePrecinct(site){
 const local=site.platform.region.polygon.map(p=>precinctLocal(site.frame,p)),portU=site.shape==='enclosed-three-eaves'?(site.roofs[0].halfU-1.4)/6:0;
 const edgeAt=(fixedAxis,fixed,sign)=>{
  const values=[];for(let i=0;i<local.length;i++){const a=local[i],b=local[(i+1)%local.length],d=b[fixedAxis]-a[fixedAxis];if(Math.abs(d)<EPS){if(Math.abs(a[fixedAxis]-fixed)<EPS)values.push(a[1-fixedAxis],b[1-fixedAxis]);continue;}const t=(fixed-a[fixedAxis])/d;if(t>=-EPS&&t<=1+EPS)values.push(a[1-fixedAxis]+(b[1-fixedAxis]-a[1-fixedAxis])*t);}
  if(!values.length)throw new RangeError('Heritage entry misses source floor boundary: '+site.id);return sign>0?Math.max(...values):Math.min(...values);
 };
 // Finish the stair's upper landing at the host lip. Ending the flight deep
 // inside a thick terrace makes its last low treads collide with the host wall.
 const sign=site.port.side==='north'?-1:1,edge=site.port.side==='west'?edgeAt(1,0,-1):edgeAt(0,portU,sign),entry=site.port.side==='west'?{from:[edge-2.6,0],to:[edge+.01,0],inside:[-1.3,0]}:{from:[portU,edge+sign*(site.port.run??2.8)],to:[portU,edge-sign*.01],inside:[portU,site.publicPath.offset]};
 const port={id:site.id+':entry-route',width:site.port.width,from:precinctWorld(site.frame,entry.from),to:precinctWorld(site.frame,entry.to),inside:precinctWorld(site.frame,entry.inside)};
 const regions=[{id:'main',polygon:site.platform.region.polygon,source:site.source,guard:site.shape==='enclosed-three-eaves'},...(site.annexes??[])],compiled=compilePrecinct({id:site.id,regions,ports:[port,...(site.externalPorts??[])]});
 const connected=new Set(['main']);for(let changed=true;changed;){changed=false;for(const j of compiled.joints)if(j.regions.some(id=>connected.has(id)))for(const id of j.regions)if(!connected.has(id)){connected.add(id);changed=true;}}
 for(const annex of site.annexes??[]){if(!annex.path?.length||!annex.path.every(p=>regions.some(r=>regionContains({polygon:r.polygon},...p))))throw new RangeError('Precinct route leaves declared floor regions: '+annex.id);if(!connected.has(annex.id))throw new RangeError('Source annex disconnected from the compound: '+annex.id);}
 return{...compiled,publicY:site.platform.topY,estimated:true,gradeOpenings:regions.map(r=>({id:`${site.id}:${r.id}:ground-replacement`,polygon:r.polygon,layers:['ground'],source:r.source,objectId:site.objectId,role:'authored-public-floor-replacement',estimated:true}))};
}
export function precinctGroundOpenings(precincts,existing){return precincts.length?createSurfaceOpenings([...existing.evidence(),...precincts.flatMap(p=>p.gradeOpenings)]):existing;}
export function pathDistance(path,x,z){let best=Infinity;for(let i=1;i<path.length;i++){const a=path[i-1],b=path[i],dx=b[0]-a[0],dz=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz)));best=Math.min(best,Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz));}return best;}
