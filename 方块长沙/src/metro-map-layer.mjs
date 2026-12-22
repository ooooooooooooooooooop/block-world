const overlaps=(a,b)=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;

function segmentIntersects(rect,[a,b]) {
  let low=0,high=1;
  for (const [start,end,min,max] of [[a[0],b[0],rect.x-2,rect.x+rect.width+2],[a[1],b[1],rect.y-2,rect.y+rect.height+2]]) {
    if (start===end) {
      if (start<min||start>max) return false;
      continue;
    }
    const t1=(min-start)/(end-start),t2=(max-start)/(end-start);
    low=Math.max(low,Math.min(t1,t2));
    high=Math.min(high,Math.max(t1,t2));
    if (low>high) return false;
  }
  return true;
}

const offsets=[[0,0],[0,-20],[20,0],[0,20],[-20,0],[20,-20],[20,20],[-20,20],[-20,-20],[0,-36],[36,0],[0,36],[-36,0]];

export function formatMetroClusterLabel(count, locale = 'zh') {
  return locale === 'en' ? `${count} metro exits` : `${count} 个地铁口`;
}

function measureMetroBadgeWidth(label, isCluster) {
  if (!isCluster) return Math.max(24, label.length * 7 + 10);
  const cjkCount = (label.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const asciiCount = label.length - cjkCount;
  return Math.max(54, Math.ceil(cjkCount * 10 + asciiCount * 6.5 + 12));
}

export function layoutMetroMarkers(exits,{project,width,height,protectedRects=[],protectedSegments=[],locale='zh',formatClusterLabel=null}) {
  const clusterText = typeof formatClusterLabel === 'function'
    ? formatClusterLabel
    : count => formatMetroClusterLabel(count, locale);
  const points=exits.map(exit=>({id:exit.id,anchor:project(exit.x,exit.z)}))
    .filter(({anchor:[x,y]})=>x>=0&&x<width&&y>=0&&y<height);
  const groups=[];
  while (points.length) {
    const group=[points.shift()];
    for (const {anchor:[x,y]} of group) {
      for (let i=points.length-1;i>=0;i--) {
        const [px,py]=points[i].anchor;
        if (Math.hypot(px-x,py-y)<23) group.push(...points.splice(i,1));
      }
    }
    groups.push(group);
  }
  function place(groups) {
    const markers=[];
    for (const group of groups) {
      const exitIds=group.map(p=>p.id).sort();
      const anchor=[0,1].map(axis=>group.reduce((sum,p)=>sum+p.anchor[axis],0)/group.length);
      const isCluster=group.length>1;
      const label=isCluster?clusterText(group.length):`M${exitIds[0]}`;
      const badgeWidth=measureMetroBadgeWidth(label,isCluster);
      const badgeHeight=isCluster?18:16;
      for (const [dx,dy] of offsets) {
        const rect=centeredMapRect(anchor[0]+dx,anchor[1]+dy,badgeWidth,badgeHeight);
        if (rect.x<1||rect.y<1||rect.x+rect.width>width-1||rect.y+rect.height>height-1||
            protectedRects.some(r=>overlaps(rect,r))||markers.some(m=>overlaps(rect,m.rect))||
            protectedSegments.some(s=>segmentIntersects(rect,s))) continue;
        markers.push({exitIds,anchor,rect,label});
        break;
      }
    }
    return markers;
  }
  const markers=place(groups);
  if (markers.length===groups.length||groups.length<2) return markers;
  // Merge only neighbors that can share a useful anchor in a crowded view.
  const missing=groups.find(group=>!markers.some(m=>m.exitIds.includes(group[0].id)));
  const [x,y]=missing[0].anchor;
  const neighbor=groups.find(g=>g!==missing&&g.some(({anchor:[a,b]})=>Math.hypot(x-a,y-b)<55));
  if (!neighbor) return markers;
  const merged=place(groups.filter(g=>g!==missing).map(g=>g===neighbor?[...g,...missing]:g));
  const count=list=>list.reduce((sum,m)=>sum+m.exitIds.length,0);
  return count(merged)>count(markers)?merged:markers;
}

export function centeredMapRect(x,y,width,height) {
  return {x:x-width/2,y:y-height/2,width,height};
}

export function mapLineSegments(points,project) {
  const projected=points.map(p=>project(p.x,p.z));
  return projected.slice(1).map((p,i)=>[projected[i],p]);
}

export function drawMetroMarkers(ctx,markers,{width,height,font}) {
  if (!markers.length) return;
  ctx.save();
  ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
  ctx.lineWidth=1.25;ctx.strokeStyle='#1f5c99';
  for (const {anchor:[ax,ay],rect} of markers) {
    const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
    if (x===ax&&y===ay) continue;
    ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(x,y);ctx.stroke();
  }
  ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';
  for (const {rect,label} of markers) {
    const {x,y,width:w,height:h}=rect;
    ctx.fillStyle='#2464a3';ctx.fillRect(x,y,w,h);
    ctx.strokeStyle='#ffffff';ctx.strokeRect(x+.5,y+.5,w-1,h-1);
    ctx.fillStyle='#ffffff';ctx.fillText(label,x+w/2,y+h/2);
  }
  ctx.restore();
}
