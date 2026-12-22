export const BREADCRUMB_LIMIT = 400;

export function createBreadcrumbTrail() {
  const points = new Array(BREADCRUMB_LIMIT);
  let head = 0, length = 0, revision = 0, lastAt = -Infinity;
  let distance = 0, direction = null, turned = false, newSegment = true;
  function push(point, at) {
    points[(head+length)%BREADCRUMB_LIMIT] = point;
    if (length === BREADCRUMB_LIMIT) head = (head+1)%BREADCRUMB_LIMIT;
    else length++;
    revision++;
    lastAt = at;
  }
  function breakSegment() {
    newSegment = true;
    distance = 0;
    direction = null;
    turned = false;
  }
  return {
    get revision(){return revision;},
    points:()=>Array.from({length},(_,i)=>points[(head+i)%BREADCRUMB_LIMIT]),
    breakSegment,
    reset(){points.fill(undefined);head=length=0;revision++;lastAt=-Infinity;breakSegment();},
    walk(from,to,at) {
      if (![from?.x,from?.z,to?.x,to?.z,at].every(Number.isFinite)) return;
      const dx = to.x-from.x, dz = to.z-from.z, step = Math.hypot(dx,dz);
      if (!step) return;
      if (newSegment) {
        if (at-lastAt<200) return;
        push({x:from.x,z:from.z,breakBefore:true},at);
        newSegment=false;
      }
      const heading = [dx/step,dz/step];
      direction ??= heading;
      if (direction[0]*heading[0]+direction[1]*heading[1] < .5) turned=true;
      distance += step;
      if (at-lastAt>=200 && (distance>=3 || (turned && distance>=1))) {
        push({x:to.x,z:to.z,breakBefore:false},at);
        distance=0;turned=false;direction=heading;
      }
    },
  };
}

export function mapProjection(cx,cz,scale,width,height) {
  return (x,z) => [(x-cx)*scale+width/2,(z-cz)*scale+height/2];
}

function clipSegment(a,b,width,height) {
  const dx=b[0]-a[0], dy=b[1]-a[1];
  let start=0,end=1;
  for (const [p,q] of [[-dx,a[0]],[dx,width-a[0]],[-dy,a[1]],[dy,height-a[1]]]) {
    if (p===0) {if (q<0) return null;continue;}
    const t=q/p;
    if (p<0) start=Math.max(start,t);
    else end=Math.min(end,t);
    if (start>end) return null;
  }
  return [[a[0]+start*dx,a[1]+start*dy],[a[0]+end*dx,a[1]+end*dy]];
}

export function visibleMapSegments(points,project,width,height) {
  const segments=[];
  let previous=null;
  for (const point of points) {
    const current=Number.isFinite(point?.x)&&Number.isFinite(point?.z)?project(point.x,point.z):null;
    if (current && previous && !point.breakBefore) {
      const clipped=clipSegment(previous,current,width,height);
      if (clipped) segments.push(clipped);
    }
    previous=current;
  }
  return segments;
}

export function drawMapNavigation(ctx,route,trail) {
  const stroke = segments => {
    ctx.beginPath();
    let previous;
    for (const [a,b] of segments) {
      if (!previous || previous[0]!==a[0] || previous[1]!==a[1]) ctx.moveTo(...a);
      ctx.lineTo(...b);
      previous=b;
    }
    ctx.stroke();
  };
  ctx.save();
  ctx.lineCap='round';ctx.lineJoin='round';
  if (trail?.length) {
    ctx.setLineDash([2,6]);ctx.strokeStyle='rgba(46, 98, 128, 0.52)';ctx.lineWidth=2.2;stroke(trail);
  }
  if (route?.length) {
    ctx.setLineDash([]);
    ctx.strokeStyle='#ffffff';ctx.lineWidth=7;stroke(route);
    ctx.strokeStyle='#d94e2a';ctx.lineWidth=3.6;stroke(route);
    const lastSeg=route[route.length-1];
    const end=lastSeg?.[1];
    if (end && Number.isFinite(end[0]) && Number.isFinite(end[1])) {
      ctx.beginPath();ctx.arc(end[0],end[1],6,0,Math.PI*2);
      ctx.fillStyle='#ffffff';ctx.fill();
      ctx.beginPath();ctx.arc(end[0],end[1],3.8,0,Math.PI*2);
      ctx.fillStyle='#d94e2a';ctx.fill();
    }
  }
  ctx.restore();
}
