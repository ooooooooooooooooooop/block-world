// Shared metre coordinates for source walls, opening bays and factual shop spans.
// Layout parameters describe authored presentation, not surveyed windows.
const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const same=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<1e-7;
export function facadeWallFrame(a,b,{normalSign=1}={}){
  if(!point(a)||!point(b)||![-1,1].includes(normalSign))throw new RangeError('Invalid facade wall frame');
  const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
  if(length<1e-7)throw new RangeError('Degenerate facade wall');
  return {a:[...a],b:[...b],dx,dz,length,tx:dx/length,tz:dz/length,nx:normalSign*dz/length,nz:-normalSign*dx/length};
}
export const wallAlong=(wall,x,z)=>(x-wall.a[0])*wall.tx+(z-wall.a[1])*wall.tz;
export const wallPoint=(wall,along,depth=0)=>[wall.a[0]+wall.tx*along+wall.nx*depth,wall.a[1]+wall.tz*along+wall.nz*depth];
export const wallRunAlong=(wall,x,z)=>wall.runOffset+(wall.runDirection>0?wallAlong(wall,x,z):wall.length-wallAlong(wall,x,z));

// Open or closed source polylines share metre stations. Parallel offsets use
// the same bounded corner mitres, so a window/roof edge never uses a long
// chord through the source curve. Tessellation does not restart frame phase.
export function createFacadePath(input,{normalSign=1}={}){
 if(!Array.isArray(input)||input.length<2||!input.every(point)||![-1,1].includes(normalSign))throw new RangeError('Invalid facade path');
 const points=input.map(p=>[...p]);if(points.some((p,i)=>i&&same(p,points[i-1])))throw new RangeError('Degenerate facade path segment');
 const closed=same(points[0],points.at(-1)),segments=[];let length=0;
 for(let i=1;i<points.length;i++){const frame=facadeWallFrame(points[i-1],points[i],{normalSign});segments.push({...frame,from:length,to:length+frame.length});length+=frame.length;}
 const offsets=points.map((_,i)=>{const a=segments[i-1]??(closed?segments.at(-1):segments[0]),b=segments[i]??(closed?segments[0]:segments.at(-1)),x=a.nx+b.nx,z=a.nz+b.nz,l=Math.hypot(x,z);if(l<1e-6)throw new RangeError('Reversing facade corner');const nx=x/l,nz=z/l,scale=Math.min(2,1/Math.max(.01,nx*b.nx+nz*b.nz));return[nx*scale,nz*scale];});
 const at=(station,offset=0)=>{if(!Number.isFinite(station)||station< -1e-7||station>length+1e-7||!Number.isFinite(offset))throw new RangeError('Facade station outside path');station=Math.max(0,Math.min(length,station));const i=segments.findIndex(s=>station<=s.to+1e-8),s=segments[i],t=Math.max(0,Math.min(1,(station-s.from)/s.length)),a=offsets[i],b=offsets[i+1];return{x:s.a[0]+s.dx*t+offset*(a[0]+(b[0]-a[0])*t),z:s.a[1]+s.dz*t+offset*(a[1]+(b[1]-a[1])*t),station,nx:s.nx,nz:s.nz,tx:s.tx,tz:s.tz};};
 const project=p=>{if(!point(p))throw new RangeError('Invalid facade projection');let best=null;for(const s of segments){const along=Math.max(0,Math.min(s.length,wallAlong(s,...p))),q=wallPoint(s,along),distance=Math.hypot(p[0]-q[0],p[1]-q[1]);if(!best||distance<best.distance)best={station:s.from+along,distance};}return best;};
 const panels=({from=0,to=length,offset=0,maxLength=3.4}={})=>{if(!(from>=0&&to<=length+1e-7&&to>from&&maxLength>0)||![from,to,offset,maxLength].every(Number.isFinite))throw new RangeError('Invalid facade span');const out=[];for(const s of segments){const a=Math.max(from,s.from),b=Math.min(to,s.to);if(b-a<1e-7)continue;const n=Math.ceil((b-a)/maxLength);for(let i=0;i<n;i++){const lo=a+(b-a)*i/n,hi=a+(b-a)*(i+1)/n,p=at(lo,offset),q=at(hi,offset),frame=facadeWallFrame([p.x,p.z],[q.x,q.z],{normalSign});out.push({...frame,from:lo,to:hi});}}return out;};
 return{points,segments,length,closed,normalSign,at,project,panels};
}

export function sourceFacadeWalls(rings,{smoothAngleDegrees=35}={}){
  if(!Number.isFinite(smoothAngleDegrees)||smoothAngleDegrees<0||smoothAngleDegrees>=90)throw new RangeError('Invalid facade continuity angle');
  const smoothCos=Math.cos(smoothAngleDegrees*Math.PI/180);
  const walls=[];
  for(const [ringIndex,input]of rings.entries()){
    if(!Array.isArray(input)||!input.every(point))throw new RangeError('Invalid source facade ring');
    const ring=input.filter((p,i)=>!i||!same(p,input[i-1]));
    if(ring.length>1&&same(ring[0],ring.at(-1)))ring.pop();
    if(ring.length<3)continue;
    // Remove exactly collinear subdivision nodes only for layout. Source
    // geometry and curved/small-jog corners are never simplified here.
    const corners=ring.filter((b,i)=>{
      const a=ring[(i+ring.length-1)%ring.length],c=ring[(i+1)%ring.length],ux=b[0]-a[0],uz=b[1]-a[1],vx=c[0]-b[0],vz=c[1]-b[1];
      return Math.abs(ux*vz-uz*vx)>1e-8*Math.max(1,Math.hypot(ux,uz)*Math.hypot(vx,vz))||ux*vx+uz*vz<0;
    });
    let outline=corners.length>=3?corners:ring;
    const area=outline.reduce((s,a,i)=>{const b=outline[(i+1)%outline.length];return s+a[0]*b[1]-b[0]*a[1];},0);
    if(area<0)outline=[...outline].reverse();
    // Start/winding are canonical, so the run's arc-length phase survives
    // reversed input, a different first vertex and different chunk origins.
    let first=0;for(let i=1;i<outline.length;i++)if(outline[i][0]<outline[first][0]||outline[i][0]===outline[first][0]&&outline[i][1]<outline[first][1])first=i;
    outline=[...outline.slice(first),...outline.slice(0,first)];
    const hard=outline.map((b,i)=>{
      const a=outline[(i+outline.length-1)%outline.length],c=outline[(i+1)%outline.length],ux=b[0]-a[0],uz=b[1]-a[1],vx=c[0]-b[0],vz=c[1]-b[1];
      return (ux*vx+uz*vz)/(Math.hypot(ux,uz)*Math.hypot(vx,vz))<smoothCos-1e-10;
    });
    const starts=hard.flatMap((v,i)=>v?[i]:[]),closed=starts.length===0;
    if(closed)starts.push(0);
    for(let run=0;run<starts.length;run++){
      const start=starts[run],end=starts[(run+1)%starts.length],indices=[];let i=start;
      do{indices.push(i);i=(i+1)%outline.length;}while(i!==end);
      const lengths=indices.map(i=>Math.hypot(outline[(i+1)%outline.length][0]-outline[i][0],outline[(i+1)%outline.length][1]-outline[i][1])),runLength=lengths.reduce((a,b)=>a+b,0);
      const a=outline[start],b=outline[end],runReverse=!closed&&(a[0]>b[0]||a[0]===b[0]&&a[1]>b[1]);let offset=0;
      for(let k=0;k<indices.length;k++){
        const index=indices[k],a=outline[index],next=(index+1)%outline.length,b=outline[next],reverse=a[0]>b[0]||a[0]===b[0]&&a[1]>b[1];
        const wall=facadeWallFrame(reverse?b:a,reverse?a:b,{normalSign:(reverse?-1:1)*(ringIndex?-1:1)});
        walls.push({...wall,ringIndex,role:ringIndex?'courtyard':'exterior',runId:`${ringIndex}:${run}`,runLength,runClosed:closed,
          runOffset:runReverse?runLength-offset-lengths[k]:offset,runDirection:(reverse?-1:1)*(runReverse?-1:1),
          hardStart:reverse?hard[next]:hard[index],hardEnd:reverse?hard[index]:hard[next]});
        offset+=lengths[k];
      }
    }
  }
  return walls;
}

export function fitFacadeBays(length,targetWidth,{cornerMargin=.3,minBayFraction=.55}={}){
  if(![length,targetWidth,cornerMargin,minBayFraction].every(Number.isFinite)||length<=0||targetWidth<=0||cornerMargin<0||minBayFraction<=0||minBayFraction>1)throw new RangeError('Invalid facade bay layout');
  const start=Math.min(cornerMargin,length/2),end=length-start,usable=end-start;
  const count=usable>=targetWidth*minBayFraction?Math.max(1,Math.round(usable/targetWidth)):0;
  return {count,start,end,pitch:count?usable/count:0,targetWidth,cornerMargin:start,estimated:true};
}
export function planFacadeWalls(rings,layout,rules={}){
  return sourceFacadeWalls(rings,{smoothAngleDegrees:rules.smoothAngleDegrees??35}).map(wall=>({...wall,bays:fitFacadeBays(wall.runLength,layout.bayWidth,
    {cornerMargin:wall.runClosed?0:rules.cornerMarginMeters??.3,minBayFraction:rules.minBayFraction??.55})}));
}
