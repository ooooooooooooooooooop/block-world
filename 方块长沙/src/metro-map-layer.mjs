import {canvasFont} from './typography.mjs';

const overlaps=(a,b)=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;
const overlapsWithGap=(a,b,gap=0)=>a.x<b.x+b.width+gap&&b.x<a.x+a.width+gap&&a.y<b.y+b.height+gap&&b.y<a.y+a.height+gap;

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

const offsets=[
  [0,0],[0,-20],[20,0],[0,20],[-20,0],
  [20,-20],[20,20],[-20,20],[-20,-20],
  [0,-36],[36,0],[0,36],[-36,0],
  [36,-20],[36,20],[-36,20],[-36,-20],
  [20,-36],[20,36],[-20,36],[-20,-36],
  [48,0],[-48,0],[0,48],[0,-48],
];

export function formatMetroClusterLabel(count, locale = 'zh', { totalExits = null } = {}) {
  if (Number.isFinite(totalExits) && totalExits > count) {
    return locale === 'en'
      ? `${count} exits in view (of ${totalExits})`
      : `视窗 ${count} 口 / 共 ${totalExits} 口`;
  }
  return locale === 'en' ? `${count} metro exits` : `${count} 个地铁口`;
}

export function summarizeMetroMarkerCounts(exits = [], markers = []) {
  const safeExits = Array.isArray(exits) ? exits : [];
  const safeMarkers = Array.isArray(markers) ? markers : [];
  const stations = new Set();
  for (const exit of safeExits) {
    if (exit?.stationName) stations.add(exit.stationName);
  }
  let visibleExits = 0;
  let visibleClusters = 0;
  for (const marker of safeMarkers) {
    const count = Array.isArray(marker?.exitIds) ? marker.exitIds.length : 1;
    visibleExits += count;
    if (count > 1) visibleClusters += 1;
  }
  return Object.freeze({
    totalExits: safeExits.length,
    totalStations: stations.size,
    visibleExits,
    visibleClusters,
    markerCount: safeMarkers.length,
    rideOpen: false,
  });
}

export function buildMetroSearchEntries(exits = []) {
  if (!Array.isArray(exits) || !exits.length) return [];
  const entries = [];
  const seen = new Set();
  for (const exit of exits) {
    if (!exit || !exit.id || !Number.isFinite(exit.x) || !Number.isFinite(exit.z)) continue;
    const id = `metro-exit:${exit.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const stationName = exit.stationName || '五一广场站';
    const exitLabel = `${stationName} ${exit.id} 号口`;
    entries.push(Object.freeze({
      id,
      name: exitLabel,
      stationName,
      exitId: String(exit.id),
      district: exit.district || '天心区',
      category: '地铁出入口',
      mapCategory: 'transit',
      sourceKind: 'metro-exit',
      metroRideOpen: false,
      world: Object.freeze({ x: exit.x, y: Number.isFinite(exit.y) ? exit.y : 0, z: exit.z }),
      serviceNote: '当前仅开放地面出入口与已建公共通道，地铁乘车暂未开放。',
      aliases: Object.freeze([
        stationName,
        `${stationName}${exit.id}号口`,
        `${exit.id}号口`,
        `M${exit.id}`,
        '地铁',
        '地铁口',
        '地铁站',
        '出口',
        'metro',
        'subway',
      ]),
    }));
  }
  return entries;
}

function measureMetroBadgeWidth(label, isCluster, measureText = null) {
  const text = String(label ?? '');
  if (typeof measureText === 'function') {
    const measured = Number(measureText(text));
    if (Number.isFinite(measured) && measured > 0) {
      return Math.max(isCluster ? 56 : 24, Math.ceil(measured) + 12);
    }
  }
  const cjkCount = (text.match(/[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/g) ?? []).length;
  const spaceCount = (text.match(/\s/g) ?? []).length;
  const asciiCount = Math.max(0, text.length - cjkCount - spaceCount);
  const estimated = Math.ceil(cjkCount * 11 + asciiCount * 7 + spaceCount * 4 + 12);
  return Math.max(isCluster ? 56 : 24, estimated);
}

let badgeContext;
function metroTextMeasure() {
  if (!globalThis.document?.createElement) return null;
  badgeContext ??= document.createElement('canvas').getContext?.('2d');
  if (!badgeContext?.measureText) return null;
  badgeContext.font = canvasFont(10, 700);
  return text => badgeContext.measureText(text).width;
}

// Resolve ties only after all merges. Reuse the exact drawing and picking bounds.
function distinguishClusters(markers, exits, measureText) {
  const clusters = markers.filter(m => m.exitIds.length > 1);
  const conflicts = clusters.filter(m => clusters.some(other =>
    other !== m && other.label === m.label && other.exitIds.length === m.exitIds.length));
  if (!conflicts.length) return;
  const measure = measureText ?? metroTextMeasure();
  for (const marker of conflicts) {
    const ids = marker.exitIds.map(String);
    if (ids.some(id => !/^[1-9]\d*[A-Za-z]?$/.test(id)) || new Set(ids).size !== ids.length) continue;
    const members = exits.filter(exit => ids.includes(String(exit.id)));
    const station = members[0]?.stationName?.trim();
    if (!station || members.length !== ids.length || members.some(exit => exit.stationName?.trim() !== station)) continue;
    const label = ids.sort((a,b) => a.localeCompare(b, 'en', {numeric:true})).map(id => 'M' + id).join('·');
    if (measureMetroBadgeWidth(label, true, measure) <= marker.rect.width) marker.label = label;
  }
}

function groupAnchor(group) {
  return [
    group.reduce((sum, p) => sum + p.anchor[0], 0) / group.length,
    group.reduce((sum, p) => sum + p.anchor[1], 0) / group.length,
  ];
}

function groupDistance(a, b) {
  let min = Infinity;
  for (const pa of a) {
    for (const pb of b) {
      const d = Math.hypot(pa.anchor[0] - pb.anchor[0], pa.anchor[1] - pb.anchor[1]);
      if (d < min) min = d;
    }
  }
  return min;
}

export function layoutMetroMarkers(exits,{project,width,height,protectedRects=[],protectedSegments=[],locale='zh',formatClusterLabel=null,measureText=null,badgeGap=2}) {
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
  const gap = Math.max(0, Number.isFinite(badgeGap) ? badgeGap : 2);
  const maxBadgeWidth = Math.max(0, width - 2);
  const fits = (rect, placed) => (
    rect.x >= 1 &&
    rect.y >= 1 &&
    rect.x + rect.width <= width - 1 &&
    rect.y + rect.height <= height - 1 &&
    !protectedRects.some(r => overlaps(rect, r)) &&
    !placed.some(m => overlapsWithGap(rect, m.rect, gap)) &&
    !protectedSegments.some(s => segmentIntersects(rect, s))
  );
  function candidatesFor(anchor, badgeWidth, badgeHeight) {
    const list = [];
    const seen = new Set();
    const push = (rect) => {
      const key = `${Math.round(rect.x * 2)},${Math.round(rect.y * 2)}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push(rect);
    };
    for (const [dx, dy] of offsets) {
      push(centeredMapRect(anchor[0] + dx, anchor[1] + dy, badgeWidth, badgeHeight));
    }
    if (badgeWidth <= maxBadgeWidth && badgeHeight <= height - 2) {
      const clampedX = Math.max(1, Math.min(width - 1 - badgeWidth, anchor[0] - badgeWidth / 2));
      const clampedY = Math.max(1, Math.min(height - 1 - badgeHeight, anchor[1] - badgeHeight / 2));
      const stepY = badgeHeight + gap + 2;
      const stepX = Math.min(badgeWidth + gap + 2, Math.max(16, maxBadgeWidth - badgeWidth));
      for (const [dx, dy] of [
        [0, 0], [0, stepY], [0, -stepY], [stepX, 0], [-stepX, 0],
        [stepX, stepY], [stepX, -stepY], [-stepX, stepY], [-stepX, -stepY],
        [0, stepY * 2], [0, -stepY * 2],
      ]) {
        push({
          x: Math.max(1, Math.min(width - 1 - badgeWidth, clampedX + dx)),
          y: Math.max(1, Math.min(height - 1 - badgeHeight, clampedY + dy)),
          width: badgeWidth,
          height: badgeHeight,
        });
      }
    }
    return list;
  }
  function place(currentGroups) {
    const markers=[];
    const ordered = [...currentGroups].sort((a, b) => {
      if (b.length !== a.length) return b.length - a.length;
      const [ax, ay] = groupAnchor(a);
      const [bx, by] = groupAnchor(b);
      return ay !== by ? ay - by : ax - bx;
    });
    for (const group of ordered) {
      const exitIds=group.map(p=>p.id).sort();
      const anchor=groupAnchor(group);
      const isCluster=group.length>1;
      const label=isCluster?clusterText(group.length):`M${exitIds[0]}`;
      const badgeWidth=measureMetroBadgeWidth(label,isCluster,measureText);
      const badgeHeight=isCluster?18:16;
      if (badgeWidth > maxBadgeWidth || badgeHeight > height - 2) continue;
      for (const rect of candidatesFor(anchor, badgeWidth, badgeHeight)) {
        if (!fits(rect, markers)) continue;
        markers.push({exitIds,anchor,rect,label});
        break;
      }
    }
    return markers;
  }
  const countExits = list => list.reduce((sum, m) => sum + m.exitIds.length, 0);
  let currentGroups = groups;
  let bestMarkers = place(currentGroups);
  // Iteratively merge crowded/colliding groups when badges cannot all fit cleanly without overlap.
  while (bestMarkers.length < currentGroups.length && currentGroups.length >= 2) {
    const placedIds = new Set(bestMarkers.flatMap(m => m.exitIds));
    const missing = currentGroups.find(group => !group.some(p => placedIds.has(p.id)));
    if (!missing) break;
    let nearest = null;
    let nearestDist = Infinity;
    for (const candidate of currentGroups) {
      if (candidate === missing) continue;
      const dist = groupDistance(missing, candidate);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = candidate;
      }
    }
    if (!nearest) break;
    const nextGroups = currentGroups
      .filter(g => g !== missing)
      .map(g => (g === nearest ? [...g, ...missing] : g));
    const nextMarkers = place(nextGroups);
    if (countExits(nextMarkers) > countExits(bestMarkers)) {
      currentGroups = nextGroups;
      bestMarkers = nextMarkers;
    } else if (nextMarkers.length === nextGroups.length && countExits(nextMarkers) === countExits(bestMarkers)) {
      currentGroups = nextGroups;
      bestMarkers = nextMarkers;
    } else {
      // Try one further merge if still unplaced groups exist and more than 2 groups remain
      if (nextGroups.length < currentGroups.length && nextGroups.length >= 2) {
        currentGroups = nextGroups;
        const cascaded = place(currentGroups);
        if (countExits(cascaded) > countExits(bestMarkers)) bestMarkers = cascaded;
      } else {
        break;
      }
    }
  }
  if (typeof formatClusterLabel !== 'function') distinguishClusters(bestMarkers, exits, measureText);
  return bestMarkers;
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
