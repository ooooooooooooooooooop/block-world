import * as THREE from 'three';
import {registerWalkConnection} from './walk-connections.mjs';
import {walkSurface,walkSolid} from './walk-spaces.mjs';
import {regionShape,regionContains,createSurfaceOpenings} from './surface-openings.mjs';
import {createWalkClearances,createLandingJoint,createSolidClearance} from './space-clearances.mjs';
import {ACTOR_BODY} from './actor-motion.mjs';
import {spatialLevelReference} from './place-bindings.mjs';
import {boundarySegment} from './space-boundaries.mjs';
import {createPassageNetwork,passageArchLayout,passageFloorCutouts} from './passage-network.mjs';
import {createCourtTransit} from './wuyi-transit.mjs';
import {createPathFrontage} from './retail-frontage.mjs';
import {createFacadePath} from './facade-wall-plan.mjs';
import {drawFittedText} from './typography.mjs';
import{COURT_BAYS,COURT_SECTION,COURT_PORTALS,COURT_FRONTAGE_BASIS}from'./wuyi-place.mjs';
import {
  COURT_BRIDGE, SUNKEN_COURT, GROUND_FLIGHTS, flightOffset,
  courtEdgesAt, courtOutline, COURT_TERRACE
} from './wuyi-underground.mjs';

// One opaque, chunk-owned atlas draws the finished ceiling, flush wall/floor
// graphics and all wayfinding. Collision and walk support use the original shell.
function createPassageFinish(entry, passages, route) {
  const canvas = globalThis.document?.createElement('canvas');
  if (!canvas) return null;
  canvas.width = 2048;
  canvas.height = 1216;
  const ctx = canvas.getContext('2d');
  const points = passages.flatMap(room => room.polygon);
  const minX = Math.min(...points.map(p => p[0])) - .5;
  const minZ = Math.min(...points.map(p => p[1])) - .5;
  const scale = 768 / Math.max(
    Math.max(...points.map(p => p[0])) - minX + .5,
    Math.max(...points.map(p => p[1])) - minZ + .5
  );
  function fill(color, x, y, w, h) {
    ctx.fillStyle = color;
    ctx.fillRect(x,y,w,h);
  }
  function stripe(offset, color, width) {
    ctx.beginPath();
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const [i,[x,z]] of route.entries()) {
      const px = offset + (x-minX)*scale, py = (z-minZ)*scale;
      if (i) ctx.lineTo(px,py); else ctx.moveTo(px,py);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width * scale;
    ctx.stroke();
  }
  fill('#b8b5aa',0,0,768,768);
  fill('#aaa9a0',768,0,768,768);
  for (let p=0;p<768;p+=1.2*scale) {
    fill('#aeaba1',p,0,1,768);
    fill('#a3a39a',0,p,768,1);
    fill('#96978f',768+p,0,1,768);
    fill('#96978f',768,p,768,1);
  }
  // Inlaid paving follows the bends. The ceiling receives geometry luminaires below.
  stripe(768,'#776e62',1.55);
  stripe(768,'#c4af88',1.46);
  stripe(768,'#786955',1.34);
  stripe(768,'#cbc1ad',1.26);
  stripe(768,'#b4ac9d',1.16);
  function floorReflection(start,end){
    ctx.beginPath();
    ctx.moveTo(768+(start[0]-minX)*scale,(start[2]-minZ)*scale);
    ctx.lineTo(768+(end[0]-minX)*scale,(end[2]-minZ)*scale);
    for(const [width,alpha] of [[.55,.08],[.38,.12],[.22,.18],[.10,.23]]){
      ctx.lineWidth=width*scale;
      ctx.strokeStyle=`rgba(255,241,209,${alpha})`;
      ctx.stroke();
    }
  }
  // 48 texels per metre. Grout, bevels and the darker dado are baked into
  // both wall faces so even a reverse approach sees a finished elevation.
  const tiles=['#cdb99e','#d4c2aa','#deccb2','#d9c6ae'];
  const wallTop=868,wallBottom=1021;
  function paintMasonry(width,paint){
    paint('#85786a',0,836,width,186);
    for(let row=0;row<8;row++){
      const top=999-row*24;
      for(let col=-1;col<=width/48;col++){
        const x=col*48+(row%2)*24;
        paint(row<2?'#625c55':tiles[(col+33+row*3)%4],x,top,47,23);
        paint(row<2?'#827969':'#e5d8c2',x,top,47,1);
      }
    }
    paint('#b69869',0,973,width,3);
    for(let edge=0;edge<26;edge++){
      const shade=(1-edge/26)**2;
      paint(`rgba(44,34,29,${.90*shade})`,0,wallBottom-edge,width,1);
      paint(`rgba(44,34,29,${.85*shade})`,0,wallTop+edge,width,1);
    }
  }
  paintMasonry(1536,fill);
  const revealX=480,revealY=773,revealW=384,revealH=60;
  const revealScale=revealH/(wallBottom-wallTop);
  paintMasonry(revealW,(color,x,y,w,h)=>{
    const left=Math.max(0,x),right=Math.min(revealW,x+w);
    const top=Math.max(wallTop,y),bottom=Math.min(wallBottom,y+h);
    if(right>left&&bottom>top)fill(color,revealX+left,revealY+(top-wallTop)*revealScale,right-left,(bottom-top)*revealScale);
  });
  for(let edge=0;edge<34;edge++){
    const shade=(1-edge/34)**2;
    fill(`rgba(53,44,37,${.48*shade})`,revealX+edge,revealY,1,revealH);
    fill(`rgba(53,44,37,${.48*shade})`,revealX+revealW-1-edge,revealY,1,revealH);
  }
  const sillX=920,sillY=805,sillW=256,sillH=24;
  fill('#41474a',sillX,sillY,sillW,sillH);
  const mineral=['#333a3d','#555b5c','#686a65'];
  for(let i=0;i<1700;i++){
    fill(mineral[i%3],sillX+(i*173+(i*i>>3))%(sillW-1),sillY+2+(i*71+(i*i>>5))%(sillH-4),1+i%2,1);
  }
  fill('#626562',sillX,sillY,sillW,2);
  fill('#30373b',sillX,sillY+sillH-2,sillW,2);
  fill('#5e5244',300,804,24,20);
  fill('#ddbd8f',332,804,24,20);
  fill('#978061',364,804,24,20);
  fill('#fff',396,804,24,20);
  const posters=[
    {title:'五一广场',subtitle:'地铁 1 / 2 号线',ink:'#164348',paper:'#f5dfb5',accent:'#bc5138',icon:'1·2'},
    {title:'国金中心 IFS',subtitle:'商业 G2 · 五一商圈',ink:'#48322a',paper:'#f3d1a3',accent:'#91522e',icon:'IFS'},
    {title:'坡子街',subtitle:'城市漫步 · 长沙老街',ink:'#552d27',paper:'#f3dfb4',accent:'#ab493b',icon:'步'},
  ];
  const posterW=416,posterH=160,posterY=1040;
  function posterX(index){return 16+index*448;}
  function posterText(text,x,y,width,height,color){
    ctx.save();ctx.translate(x,y);
    drawFittedText(ctx,text,{width,height,color,maxHeight:.78});
    ctx.restore();
  }
  for(const [index,{title,subtitle,ink,paper,accent,icon}] of posters.entries()){
    const x=posterX(index),y=posterY;
    fill(ink,x-4,y-4,posterW+8,posterH+8);
    fill(paper,x,y,posterW,posterH);
    fill(accent,x,y,posterW,8);
    fill(ink,x+18,y+28,92,104);
    fill(accent,x+26,y+110,76,5);
    posterText(icon,x+20,y+38,88,58,paper);
    posterText(title,x+121,y+17,280,75,ink);
    fill(accent,x+144,y+99,234,2);
    posterText(subtitle,x+121,y+108,280,40,ink);
    for(const dx of [2,posterW-6])fill('#fff6db',x+dx,y+2,4,posterH-4);
    for(const dy of [2,posterH-6])fill('#fff6db',x+2,y+dy,posterW-4,4);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({
    map,toneMapped:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
  });
  material.name = 'wuyi-public-passage-atlas';
  let signRow = 0;
  function atlasUV(geometry, project) {
    const uv = geometry.attributes.uv, positions = geometry.attributes.position;
    for (let i=0;i<uv.count;i++) {
      const [x,y] = project(i,uv,positions);
      uv.setXY(i,x/canvas.width,1-y/canvas.height);
    }
  }
  function mark(mesh, evidence) {
    mesh.userData.passageFinish = {...evidence,estimated:true};
    return mesh;
  }
  function surface(mesh, kind, passageId) {
    const offset = kind === 'floor' ? 768 : 0;
    mesh.material = material;
    mesh.receiveShadow = false;
    atlasUV(mesh.geometry,(i,uv,p)=>[
      offset+(p.getX(i)+entry.originX-minX)*scale,(p.getZ(i)+entry.originZ-minZ)*scale
    ]);
    return mark(mesh,{kind,passageId});
  }
  function masonry(mesh,length,height,fullWall) {
    mesh.material=material;
    mesh.castShadow=mesh.receiveShadow=false;
    atlasUV(mesh.geometry,(i,uv,p)=>{
      const faceWidth=Math.abs(mesh.geometry.attributes.normal.getX(i))>.5
        ?mesh.geometry.parameters.depth:length;
      const y=fullWall ? THREE.MathUtils.lerp(wallBottom,wallTop,uv.getY(i))
        :wallBottom-(p.getY(i)+height/2)*48;
      return [2+uv.getX(i)*Math.min(1530,faceWidth*48),y];
    });
  }
  function archStone(mesh,dark=false){
    mesh.material=material;
    mesh.castShadow=mesh.receiveShadow=false;
    atlasUV(mesh.geometry,(i,uv)=>[
      (dark?300:Math.abs(mesh.geometry.attributes.normal.getZ(i))>.65?332:364)+10,814
    ]);
  }
  function panel({x,y,z,width,height,rotation,kind,text,wallId,passageId}) {
    const geometry = new THREE.PlaneGeometry(width,height);
    const h = Math.min(70,Math.floor(472*height/width)), w = Math.round(h*width/height);
    const left = 1552, top = 8+signRow++*78;
    fill(kind==='boundary'?'#414846':'#164348',left-4,top-4,w+8,h+8);
    fill('#e3b86c',left,top,w,3);
    ctx.save();
    ctx.translate(left,top);
    drawFittedText(ctx,text,{width:w,height:h,color:'#fff5df',maxHeight:.72});
    ctx.restore();
    atlasUV(geometry,(i,uv)=>[left+uv.getX(i)*w,top+(1-uv.getY(i))*h]);
    const mesh = new THREE.Mesh(geometry,material);
    mesh.position.set(x-entry.originX,y,z-entry.originZ);
    mesh.rotation.y = rotation;
    mesh.name = text ?? 'wuyi-passage-'+kind;
    return mark(mesh,{kind,text,wallId,passageId});
  }
  const atlasPoint=(x,y)=>[x/canvas.width,1-y/canvas.height];
  const revealUV=(along,height)=>atlasPoint(revealX+1+along*(revealW-2),revealY+1+(1-height)*(revealH-2));
  const sillUV=[[0,0],[0,1],[1,1],[1,0]].map(([u,v])=>atlasPoint(sillX+1+u*(sillW-2),sillY+1+v*(sillH-2)));
  const posterUV=index=>{
    const x=posterX(index),y=posterY;
    return [[x,y+posterH],[x+posterW,y+posterH],[x+posterW,y],[x,y]].map(p=>atlasPoint(...p));
  };
  return {surface,panel,masonry,archStone,material,map,floorReflection,revealUV,sillUV,posterUV,posterCount:posters.length,flatUV:atlasPoint(408,814)};
}

// Visible curved court estimated from dated images; its outline and walking sampler share one source.
export function decorateWuyiEntrances(group, entry, sample, m, sign, {portals=COURT_PORTALS,transitPlan=createCourtTransit(portals)}={}) {
  const court = SUNKEN_COURT;
  const courtObject='site:wuyi-sunken-commercial',courtSpace='wuyi-sunken-commercial',courtLevel=(sourceLevel,label)=>spatialLevelReference({objectId:courtObject,spaceId:courtSpace,sourceLevel,label,sourceVersion:'court-photo-assembly-v1',source:COURT_SECTION.source,estimated:true});
  const bridge = COURT_BRIDGE;
  const depth = court.depth;
  const eligible = (x, z) =>
    x >= entry.originX && x < entry.originX + 1024 &&
    z >= entry.originZ && z < entry.originZ + 1024;
  const base = (x, z) => (x<entry.originX||x>entry.originX+1024||z<entry.originZ||z>entry.originZ+1024)?62.5+(z-124)*.0035+(x+2864)*.0013:(sample(entry,x,z)??62.5);
  const floorAt = (x, z) => base(x, z) - depth;

  const warmStone = new THREE.MeshLambertMaterial({ color: '#c9b99d' });
  const warmInterior = new THREE.MeshLambertMaterial({ color: '#9a7653' });
  function box(material, x, y, z, sx, sy, sz) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), material);
    mesh.position.set(x - entry.originX, y + sy / 2, z - entry.originZ);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  function beam(material, a, b, width = 0.08) {
    const from = new THREE.Vector3(a[0] - entry.originX, a[1], a[2] - entry.originZ);
    const to = new THREE.Vector3(b[0] - entry.originX, b[1], b[2] - entry.originZ);
    const delta = to.clone().sub(from);
    if (delta.lengthSq() < 1e-8) return;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, delta.length(), width), material);
    mesh.position.copy(from.add(to).multiplyScalar(0.5));
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    mesh.castShadow = true;
    group.add(mesh);
  }

  function orientedBox(material, x, y, z, length, height, thickness, angle) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(length, height, thickness), material);
    mesh.position.set(x - entry.originX, y + height / 2, z - entry.originZ);
    mesh.rotation.y = angle;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  function geometryBuilder() {
    return { positions: [], uvs: [], indices: [] };
  }

  function pushQuad(builder, points, doubleSided = false, textureUV) {
    function face(order) {
      const start = builder.positions.length / 3;
      for (const i of order) {
        const [x,y,z]=points[i];
        builder.positions.push(x - entry.originX, y, z - entry.originZ);
        builder.uvs.push(...(textureUV?.[i]??[x/6,z/6]));
      }
      builder.indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
    }
    face([0,1,2,3]);
    if (doubleSided) face([0,3,2,1]);
  }

  function addBuiltMesh(builder, material, support=null) {
    if (!builder.indices.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(builder.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(builder.uvs, 2));
    geometry.setIndex(builder.indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    if(support)walkSurface(mesh,{objectId:courtObject,spaceId:courtSpace,levelRef:courtLevel(support.sourceLevel??support.id,support.level),placeName:'五一广场下沉商业',source:court.basis,...support});
    group.add(mesh);
    return mesh;
  }

  function addHorizontalRect(builder, x1, z1, x2, z2, lift = 0) {
    const points = [
      [x1, floorAt(x1, z1) + lift, z1],
      [x1, floorAt(x1, z2) + lift, z2],
      [x2, floorAt(x2, z1) + lift, z1],
      [x2, floorAt(x2, z2) + lift, z2]
    ];
    const start = builder.positions.length / 3;
    for (const [x, y, z] of points) {
      builder.positions.push(x - entry.originX, y, z - entry.originZ);
      builder.uvs.push(x / 6, z / 6);
    }
    builder.indices.push(start, start + 1, start + 2, start + 2, start + 1, start + 3);
  }

  function edgeX(side, z) {
    const edge = courtEdgesAt(z);
    return side === 'west' ? edge.west : edge.east;
  }

  function sideDirection(side, z0, z1) {
    const dx = edgeX(side, z1) - edgeX(side, z0);
    const dz = z1 - z0;
    const length = Math.hypot(dx, dz) || 1;
    const tx = dx / length;
    const tz = dz / length;
    const sign = side === 'west' ? 1 : -1;
    return { tx, tz, nx: tz * sign, nz: -tx * sign, angle: Math.atan2(-tz, tx) };
  }

  function sidePoint(side, z, direction, offset = 0) {
    return {
      x: edgeX(side, z) + direction.nx * offset,
      z: z + direction.nz * offset
    };
  }

  const outline = courtOutline();
  const stationZs = [...new Set(outline.map((point) => point[1]))].sort((a, b) => a - b);
  const centreZ = (court.minZ + court.maxZ) / 2;
  const centreEdge = courtEdgesAt(centreZ);
  const centreX = (centreEdge.west + centreEdge.east) / 2;
  if (!eligible(centreX, centreZ)) return;
  group.userData.subjectBinding={objectId:courtObject,name:'五一广场下沉商业',sourceKeys:[],poiIds:[],kind:'public-site',sources:[{url:COURT_SECTION.source,snapshot:'src/wuyi-entrances.mjs',sourceVersion:'court-path-envelope-r108',basis:COURT_FRONTAGE_BASIS}],representatives:[]};

  const datum=portals.find(p=>p.id===transitPlan.datumPortal);
  const transit=createPassageNetwork({...transitPlan,floorY:floorAt(datum.x,datum.z)+.08,peers:[{id:'lower-court',polygon:outline}]});
  const passages=transit.rooms.map(p=>({...p,portal:portals.find(q=>q.id===p.portalId)??null}));
  const roomFootprints=createSurfaceOpenings(passages.map(p=>({id:p.id,polygon:p.polygon,layers:['court-wall']})));
  const roomClearance=createSolidClearance(passages.map(p=>({id:p.id,polygon:p.polygon,minY:p.floorY,maxY:p.ceilingY})),{minimumCap:.16});
  const receiverChanges=[],stairReveals=[],foyerLining=[];
  const foyer=passages.find(room=>room.portal?.id==='6D');

  const floorBuilder = geometryBuilder();
  const floorCuts = [];
  for (let i = 0; i < stationZs.length - 1; i++) {
    const a = stationZs[i];
    const b = stationZs[i + 1];
    const pieces = Math.ceil((b - a) / 2);
    for (let j = 0; j < pieces; j++) floorCuts.push(a + (b - a) * j / pieces);
  }
  floorCuts.push(stationZs.at(-1));
  for (let i = 0; i < floorCuts.length - 1; i++) {
    const z0 = floorCuts[i];
    const z1 = floorCuts[i + 1];
    const e0 = courtEdgesAt(z0);
    const e1 = courtEdgesAt(z1);
    const start = floorBuilder.positions.length / 3;
    const points = [
      [e0.west, floorAt(e0.west, z0) + 0.035, z0],
      [e0.west, floorAt(e0.west, z1) + 0.035, z1],
      [e0.east, floorAt(e0.east, z0) + 0.035, z0],
      [e1.east, floorAt(e1.east, z1) + 0.035, z1]
    ];
    // The west edge moves between stations, so retain the first west point at z1
    // from the trace interpolation rather than reusing the z0 edge coordinate.
    points[1][0] = e1.west;
    for (const [x, y, z] of points) {
      floorBuilder.positions.push(x - entry.originX, y, z - entry.originZ);
      floorBuilder.uvs.push(x / 6, z / 6);
    }
    floorBuilder.indices.push(start, start + 1, start + 2, start + 2, start + 1, start + 3);
  }
  const ownedCourtFloor=passageFloorCutouts(transit,'lower-court').cut(floorBuilder.positions,floorBuilder.indices,{originX:entry.originX,originZ:entry.originZ,layer:'floor'});
  ownedCourtFloor.uvs=ownedCourtFloor.positions.flatMap((v,i)=>i%3===0?[(v+entry.originX)/6,(ownedCourtFloor.positions[i+2]+entry.originZ)/6]:[]);
  addBuiltMesh(ownedCourtFloor, m.pavement,{id: 'wuyi-court-lower',kind:'floor',level:'下层广场',sourceLevel:'G2'});

  const bridgeRange = [bridge.z - bridge.width / 2, bridge.z + bridge.width / 2];
  // Dated, explicit bays; identity is left unknown where no current tenant evidence exists.
  const baysBySide=Object.fromEntries(['west','east'].map(side=>[side,COURT_BAYS[side].map(([start,end,frontage],index)=>({id:`court-${side}-${index+1}`,start,end,frontage,index,variant:{glazed:0,recessed:2,shutter:3,service:1}[frontage],tenant:null}))]));
  const allCuts = new Set(floorCuts);
  for (const z of [bridgeRange[0], bridgeRange[1]]) {
    if (z > court.minZ && z < court.maxZ) allCuts.add(z);
  }
  for (const side of ['west', 'east']) {
    for (const bay of baysBySide[side]) {
      allCuts.add(bay.start);
      allCuts.add(bay.end);
    }
  }
  // Room footprints cut either courtyard side at their actual intersections.
  for(const side of ['west','east'])for(let i=0;i<stationZs.length-1;i++){
    const a=stationZs[i],b=stationZs[i+1];
    for(const [u,v]of roomFootprints.cutLine([edgeX(side,a),0,a],[edgeX(side,b),0,b],'court-wall'))for(const p of[u,v])if(p[2]>court.minZ&&p[2]<court.maxZ)allCuts.add(p[2]);
  }
  const wallCuts = [...allCuts].sort((a,b)=>a-b).filter((v,i,a)=>!i||v-a[i-1]>1e-6);

  function bayAt(side, z) {
    return baysBySide[side].find((bay) => z >= bay.start && z <= bay.end) ?? null;
  }

  const wallBuilder = geometryBuilder();
  const guardGlassBuilder = geometryBuilder();

  function wallFace(side, z0, z1, lower0, upper0, lower1, upper1, offset) {
    const direction = sideDirection(side, z0, z1);
    const p0 = sidePoint(side, z0, direction, offset);
    const p1 = sidePoint(side, z1, direction, offset);
    pushQuad(wallBuilder, [
      [p0.x, lower0, p0.z],
      [p0.x, upper0, p0.z],
      [p1.x, upper1, p1.z],
      [p1.x, lower1, p1.z]
    ], true);
  }

  function addWallCollision(side, z0, z1, lower0, upper0, lower1, upper1, direction) {
    const p0 = sidePoint(side, z0, direction);
    const p1 = sidePoint(side, z1, direction);
    entry.furniture.push(boundarySegment({...p0,minY:lower0,maxY:upper0},{...p1,minY:lower1,maxY:upper1},.5,{id:`court-wall:${side}:${z0}`,kind:'court-wall',source:court.basis}));
  }

  function addSideWallSegment(side, z0, z1, hasShop) {
    const midZ=(z0+z1)/2,portalGap=passages.find(p=>regionContains(p,edgeX(side,midZ),midZ));
    const direction = sideDirection(side, z0, z1);
    const x0 = edgeX(side, z0);
    const x1 = edgeX(side, z1);
    const bottom0 = base(x0, z0) - depth;
    const bottom1 = base(x1, z1) - depth;
    const top0 = base(x0, z0);
    const top1 = base(x1, z1);
    const bands = portalGap?[[portalGap.ceilingY,top0,portalGap.ceilingY,top1]]:hasShop
      ? [[bottom0, bottom0 + 0.48, bottom1, bottom1 + 0.48],
         [bottom0+3.03,bottom0+3.68,bottom1+3.03,bottom1+3.68],
         [top0-.47,top0,top1-.47,top1]]
      : [[bottom0, top0, bottom1, top1]];
    for (const [low0, high0, low1, high1] of bands) {
      wallFace(side, z0, z1, low0, high0, low1, high1, -0.22);
      wallFace(side, z0, z1, low0, high0, low1, high1, 0.22);
    }
    if(portalGap){
      const rim=[[-.22,z0],[.22,z0],[.22,z1],[-.22,z1]].map(([offset,z])=>{
        const p=sidePoint(side,z,direction,offset);
        return [p.x,portalGap.ceilingY,p.z];
      });
      pushQuad(wallBuilder,rim,true);
    }
    addWallCollision(
      side, z0, z1,
      portalGap?portalGap.ceilingY:bottom0, top0-.05,
      portalGap?portalGap.ceilingY:bottom1, top1-.05,
      direction
    );
  }

  function addSideGuardrail(side, z0, z1) {
    const direction = sideDirection(side, z0, z1);
    const p0 = sidePoint(side, z0, direction, 0.08);
    const p1 = sidePoint(side, z1, direction, 0.08);
    const ground0 = base(edgeX(side, z0), z0);
    const ground1 = base(edgeX(side, z1), z1);
    const low0 = ground0 + 0.14;
    const low1 = ground1 + 0.14;
    const high0 = ground0 + 0.95;
    const high1 = ground1 + 0.95;
    pushQuad(guardGlassBuilder, [
      [p0.x, low0, p0.z], [p0.x, high0, p0.z],
      [p1.x, high1, p1.z], [p1.x, low1, p1.z]
    ], true);
    beam(m.trim, [p0.x, ground0 + 1.08, p0.z], [p1.x, ground1 + 1.08, p1.z], 0.075);
    orientedBox(m.trim, p0.x, ground0, p0.z, 0.09, 1.08, 0.09, direction.angle);
    entry.furniture.push(boundarySegment({...p0,minY:ground0,maxY:ground0+1.08},{...p1,minY:ground1,maxY:ground1+1.08},.24,{id:`court-guard:${side}:${z0}`,kind:'court-guard',source:court.basis}));
  }

  for (const side of ['west', 'east']) {
    for (let i = 0; i < wallCuts.length - 1; i++) {
      const z0 = wallCuts[i];
      const z1 = wallCuts[i + 1];
      const mid = (z0 + z1) / 2;
      addSideWallSegment(side, z0, z1, Boolean(bayAt(side, mid)));
      const inBridge = mid >= bridgeRange[0] && mid <= bridgeRange[1];
      if (!inBridge) addSideGuardrail(side, z0, z1);
    }
  }
  addBuiltMesh(wallBuilder, m.cream);
  addBuiltMesh(guardGlassBuilder, m.clearGlass);

  const frontageFrames=[];
  for(const side of ['west','east']){
    const path=createFacadePath(stationZs.map(z=>[edgeX(side,z),z]),{normalSign:side==='west'?1:-1});
    for(const bay of baysBySide[side]){
      const from=path.project([edgeX(side,bay.start),bay.start]).station,to=path.project([edgeX(side,bay.end),bay.end]).station;
      const underGallery=side==='east'&&bay.end>=COURT_TERRACE.minZ&&bay.start<=COURT_TERRACE.maxZ;
      const levels=[{id:'G2',floorAt,sill:.48,height:2.55,glassMaterial:bay.frontage==='shutter'?m.trim:bay.frontage==='service'?m.cream:m.clearGlass,transoms:bay.frontage==='shutter'?Array.from({length:13},(_,i)=>(i+1)/14):bay.frontage==='service'?[]:[.64],fasciaAt:3.03,fasciaHeight:.17,side,underGallery,upperDeckAt:(x,z)=>base(x,z)+COURT_TERRACE.offset+.1,canopy:{at:3.03,thickness:.1,depth:.55}},
        {id:'G1',floorAt:(x,z)=>base(x,z)+COURT_SECTION.galleryOffset,sill:.48,height:2.25,fasciaAt:2.78,fasciaHeight:.22,side}];
      const made=createPathFrontage({id:bay.id,path,from,to,levels,entry,source:COURT_FRONTAGE_BASIS,spacing:1.7,kind:'court-frontage-glazing',materials:{glass:m.clearGlass,frame:m.trim,back:warmInterior,fascia:m.cream,canopy:warmStone},cutLine:(a,b)=>roomFootprints.cutLine([a[0],0,a[1]],[b[0],0,b[1]],'court-wall').map(pair=>pair.map(p=>[p[0],p[2]]))});
      group.add(made.group);frontageFrames.push(...made.evidence.map(f=>({...f,side,frontage:bay.frontage,publicInterior:false})));
    }
  }
  // The two end retaining walls stop at the shared stair openings.
  for (const z of [court.minZ, court.maxZ]) {
    const flight = z === court.maxZ ? GROUND_FLIGHTS[0] : GROUND_FLIGHTS[1];
    const edge = courtEdgesAt(z);
    const spans = [
      [edge.west, flight.x - flight.width / 2],
      [flight.x + flight.width / 2, edge.east]
    ];
    for (const [x0, x1] of spans) {
      if (x1 - x0 < 0.1) continue;
      const x = (x0 + x1) / 2;
      const y = base(x, z);
      box(m.cream, x, y - depth, z, x1 - x0, depth, 0.42);
      entry.furniture.push(boundarySegment({x:x0,z,minY:y-depth,maxY:y-.05},{x:x1,z,minY:y-depth,maxY:y-.05},.5,{id:`court-end-wall:${z}:${x0}`,kind:'court-end-wall',source:court.basis}));
      box(m.clearGlass, x, y + 0.12, z, x1 - x0, 0.88, 0.08);
      entry.furniture.push(boundarySegment({x:x0,z,minY:y,maxY:y+1},{x:x1,z,minY:y,maxY:y+1},.24,{id:`court-end-guard:${z}:${x0}`,kind:'court-end-guard',source:court.basis}));
    }
  }

  // Bridge deck follows the sampler at its four corners. Its rails are physical,
  // while the court wall collision remains below the deck level at this crossing.
  const bridgeDeck = geometryBuilder();
  const bx0 = bridge.minX;
  const bx1 = bridge.maxX;
  const bz0 = bridge.z - bridge.width / 2;
  const bz1 = bridge.z + bridge.width / 2;
  const bridgePoints = [
    [bx0, base(bx0, bz0) + 0.12, bz0],
    [bx0, base(bx0, bz1) + 0.12, bz1],
    [bx1, base(bx1, bz0) + 0.12, bz0],
    [bx1, base(bx1, bz1) + 0.12, bz1]
  ];
  const bridgeStart = bridgeDeck.positions.length / 3;
  for (const [x, y, z] of bridgePoints) {
    bridgeDeck.positions.push(x - entry.originX, y, z - entry.originZ);
    bridgeDeck.uvs.push(x / 6, z / 6);
  }
  bridgeDeck.indices.push(bridgeStart, bridgeStart + 1, bridgeStart + 2,
    bridgeStart + 2, bridgeStart + 1, bridgeStart + 3);
  addBuiltMesh(bridgeDeck, m.pavement,{id:'wuyi-court-bridge',kind:'floor',level:'地面步道',sourceLevel:'ground',defaultPriority:0});

  for (const z of [bz0, bz1]) {
    for (let x0 = bridge.minX; x0 < bridge.maxX; x0 += 2.5) {
      const x1 = Math.min(bridge.maxX, x0 + 2.5);
      const y0 = base(x0, z) + 0.12;
      const y1 = base(x1, z) + 0.12;
      const postX = (x0 + x1) / 2;
      const postY = (y0 + y1) / 2;
      box(m.trim, x0, y0, z, 0.08, 1.08, 0.08);
      const pane = geometryBuilder();
      pushQuad(pane, [
        [x0, y0 + 0.18, z], [x0, y0 + 0.9, z],
        [x1, y1 + 0.9, z], [x1, y1 + 0.18, z]
      ], true);
      addBuiltMesh(pane, m.clearGlass);
      beam(m.trim, [x0, y0 + 1.08, z], [x1, y1 + 1.08, z], 0.075);
      entry.furniture.push(boundarySegment({x:x0,z,minY:y0,maxY:y0+1.12},{x:x1,z,minY:y1,maxY:y1+1.12},.24,{id:`court-bridge-guard:${z}:${x0}`,kind:'court-bridge-guard',source:bridge.basis}));
      void postY;
    }
  }
  const bridgePath = [];
  for (let x = bridge.minX - 3; x <= bridge.maxX + 5; x += 5) {
    bridgePath.push({ x, y: base(x, bridge.z) + 0.14, z: bridge.z });
  }
  bridgePath.push({
    x: bridge.maxX + 5,
    y: base(bridge.maxX + 5, bridge.z) + 0.14,
    z: bridge.z
  });
  entry.pedestrianPaths.push({
    id: 'wuyi-court-bridge', kind: 'footway', width: 4,
    points: bridgePath, authored: true, placement: bridge.basis
  });

  const stairMeshes=[],landingJoints=[],stairGuardThickness=.32;
  for (const flight of GROUND_FLIGHTS) {
    const middleZ=flight.z+flight.dz*flight.length*flight.landingAt;
    const joint=createLandingJoint(flight,{x:courtEdgesAt(middleZ).east-COURT_TERRACE.width/2,z:middleZ});landingJoints.push({flight,joint});
    const run=joint.start,halfSteps=Math.floor(flight.steps/2),tread=run/halfSteps,lowerTread=(flight.length-joint.end)/(flight.steps-halfSteps);
    const boundaries = [
      ...Array.from({ length: halfSteps + 1 }, (_, i) => i * tread),
      joint.end,
      ...Array.from({ length: flight.steps-halfSteps }, (_, i) =>joint.end+(i+1)*lowerTread)
    ];
    const stations=[-.3,run+flight.landingLength/2,flight.length+.3];
    registerWalkConnection(entry,{id:flight.id,objectId:courtObject,spaceId:'wuyi-sunken-commercial',kind:'entrance-stairs',width:flight.width/2,source:court.basis,
      joins:[{id:flight.id+':lower-court',pointIndex:2,targetRecord:'wuyi-sunken-commercial',maxDistance:18},{id:flight.id+':gallery',pointIndex:1,targetRecord:'wuyi-intermediate-gallery',maxDistance:flight.width},...(flight.groundJoint?[{id:flight.id+':public-ground',pointIndex:0,...flight.groundJoint}]:[])],
      points:stations.map(s=>{const lateral=flight.width/4,x=flight.x-flight.dz*lateral+flight.dx*s,z=flight.z+flight.dx*lateral+flight.dz*s;return{x,z,y:s<0?base(x,z):s>flight.length?floorAt(x,z):base(x,z)+flightOffset(flight,s)+.1,level:s<0?'地面':s>flight.length?'下层广场':'中间平台',roadAccess:s<0};})});
    for (let i = 0; i < boundaries.length - 1; i++) {
      const a = boundaries[i];
      const b = boundaries[i + 1];
      const s = (a + b) / 2;
      const x = flight.x + flight.dx * s;
      const z = flight.z + flight.dz * s;
      const top = base(x, z) + flightOffset(flight, s) + 0.1;
      const bottom = base(x, z) - depth;
      const height=Math.max(.08,top-bottom),polygon=[[x-flight.width/2,z-(b-a)/2],[x+flight.width/2,z-(b-a)/2],[x+flight.width/2,z+(b-a)/2],[x-flight.width/2,z+(b-a)/2]],receiver=roomClearance.slices({polygon,minY:bottom,maxY:bottom+height});
      if(receiver.changed){
        receiverChanges.push({flightId:flight.id,tread:i,polygon,minY:bottom,maxY:top,minimumCap:.16,parts:receiver.parts.length});
        // The exact top footprint stays a box, so gallery/headroom consumers
        // still read the actual tread instead of a second height formula.
        stairMeshes.push(walkSurface(box(m.cream,x,top-.16,z,flight.width,.16,b-a),{id:flight.id,objectId:courtObject,spaceId:courtSpace,levelRefs:[courtLevel('ground','地面'),courtLevel('G2','下层广场')],kind:'stairs',priority:0,solid:true,placeName:'五一广场下沉商业',level:'地面 → 下层广场',source:court.basis}));
        for(const [j,part]of receiver.parts.entries())if(!part.cap){
          // Keep the actual stair-cut faces. The room's open court boundary
          // intentionally has no duplicate wall at the bend behind arch 6D.
          if(foyer && part.minY<=foyer.floorY+.01 && part.maxY>=foyer.ceilingY-.01){
            for(const [k,[ax,az]] of part.polygon.entries()){
              const [bx,bz]=part.polygon[(k+1)%part.polygon.length];
               const mx=(ax+bx)/2,mz=(az+bz)/2,len=Math.hypot(bx-ax,bz-az);
               if(len<.01)continue;
               const nx=(az-bz)/len,nz=(bx-ax)/len;
               const plus=regionContains(foyer,mx+.02*nx,mz+.02*nz);
               const minus=regionContains(foyer,mx-.02*nx,mz-.02*nz);
               if(plus!==minus){
                 const edge=foyer.polygon.findIndex(([x,z],i)=>{
                   const [ex,ez]=foyer.polygon[(i+1)%foyer.polygon.length];
                   const dx=ex-x,dz=ez-z,length=Math.hypot(dx,dz);
                   const along=((mx-x)*dx+(mz-z)*dz)/length;
                   return Math.abs((mx-x)*dz-(mz-z)*dx)<.003*length&&along>=0&&along<=length;
                 });
                 if(edge>=0)foyerLining.push({a:[ax,az],b:[bx,bz],edge,normal:plus?[nx,nz]:[-nx,-nz]});
               }
              if(Math.abs(az-bz)>.001 || Math.abs(bx-ax)<2.5)continue;
               if(regionContains(foyer,mx,az+.02)&&!regionContains(foyer,mx,az-.02))
                stairReveals.push({left:Math.min(ax,bx),right:Math.max(ax,bx),z:az,floorY:foyer.floorY,top:foyer.clearHeight});
            }
          }
          const geo=new THREE.ExtrudeGeometry(regionShape(part,entry),{depth:part.maxY-part.minY,bevelEnabled:false,steps:1});geo.rotateX(-Math.PI/2);
          const mesh=new THREE.Mesh(geo,m.cream);mesh.position.y=part.minY;mesh.castShadow=mesh.receiveShadow=true;
          walkSolid(mesh,{id:`${flight.id}:base:${i}:${j}`,kind:'walking-solid',component:'stair-base',source:court.basis,clearanceIds:passages.map(p=>p.id)});group.add(mesh);
        }
      }else stairMeshes.push(walkSurface(box(m.cream,x,bottom,z,flight.width,height,b-a),{id:flight.id,objectId:courtObject,spaceId:courtSpace,levelRefs:[courtLevel('ground','地面'),courtLevel('G2','下层广场')],kind:'stairs',priority:0,solid:true,placeName:'五一广场下沉商业',level:'地面 → 下层广场',source:court.basis}));
      box(m.trim, x, top + 0.006, z, flight.width, 0.018, 0.055);
    }
    for (const lateral of [-flight.width / 2, flight.width / 2, -flight.width / 2 + 3.6]) {
      for (let s = 0; s < flight.length; s += 0.5) {
        const x = flight.x - flight.dz * lateral + flight.dx * s;
        const z = flight.z + flight.dx * lateral + flight.dz * s;
        const y = base(x, z) + flightOffset(flight, s);
        if(s>=joint.start-.05&&s<joint.end+.05&&(Math.abs(lateral)<flight.width/2-.01||Math.abs(lateral-joint.side*flight.width/2)<.01))continue;
        if (s % 2 < 0.1) box(m.trim, x, y, z, 0.07, 1.05, 0.07);
        const end = Math.min(flight.length, s + 0.5);
        const endX = flight.x - flight.dz * lateral + flight.dx * end;
        const endZ = flight.z + flight.dx * lateral + flight.dz * end;
        beam(m.dark, [x, y + 1.02, z], [
          endX, base(endX, endZ) + flightOffset(flight, end) + 1.02, endZ
        ], 0.075);
      }
    }
    // Paired escalators retain the translucent guards and dark handrails.
    for (const lateral of [-flight.width / 2 + 1, -flight.width / 2 + 2.7]) {
      for (let s = 0; s < flight.length; s += 0.5) {
        // The same middle landing is a crossing, including the escalator and
        // divider details. Keep its actual tread clear from side port to stairs.
        if(s>=joint.start&&s<joint.end)continue;
        const x = flight.x - flight.dz * lateral + flight.dx * s;
        const z = flight.z + flight.dx * lateral + flight.dz * s;
        const y = base(x, z) + flightOffset(flight, s);
        box(m.dark, x, y + 0.11, z, 1.35, 0.04, 0.45);
        for (const side of [-0.7, 0.7]) {
          box(m.clearGlass, x + side, y + 0.18, z, 0.065, 0.8, 0.48);
          const endZ = z + flight.dz * 0.5;
          beam(m.dark, [x + side, y + 1, z], [
            x + side, base(x, endZ) +
              flightOffset(flight, Math.min(flight.length, s + 0.5)) + 1, endZ
          ], 0.1);
        }
      }
    }
    for(const side of[-1,1])for(const[a,b]of(side===joint.side?[[0,joint.start],[joint.end,flight.length]]:[[0,flight.length]])){
      for(let at=a;at<b;at+=.5){const end=Math.min(b,at+.5),point=s=>{const x=flight.x-flight.dz*side*flight.width/2+flight.dx*s,z=flight.z+flight.dx*side*flight.width/2+flight.dz*s,y=base(x,z)+flightOffset(flight,s);return{x,z,minY:y,maxY:y+1.05};};
        entry.furniture.push(boundarySegment(point(at),point(end),stairGuardThickness,{id:`${flight.id}:side:${side}:${at}`,kind:'court-stair-guard',source:court.basis}));}
    }

  }

  // Intermediate gallery: visible floor and walking sampler share its curved
  // boundary. Lower-level movement stays beneath it instead of snapping upward.
  const gallerySpace='wuyi-gallery-stair-headroom',slabDepth=.18;
  const clearance=createWalkClearances(stairMeshes,{root:group,originX:entry.originX,originZ:entry.originZ,spaceId:gallerySpace,clearHeight:ACTOR_BODY.height+slabDepth});
  const terraceDeck=geometryBuilder(),terracePath=[],galleryGuards=[];
  for(let z=COURT_TERRACE.minZ;z<COURT_TERRACE.maxZ;z+=2){
    const z1=Math.min(z+2,COURT_TERRACE.maxZ),a=courtEdgesAt(z),b=courtEdgesAt(z1),x0=a.east-COURT_TERRACE.width,x1=b.east-COURT_TERRACE.width;
    const y0=base(x0,z)+COURT_TERRACE.offset+.1,y1=base(x1,z1)+COURT_TERRACE.offset+.1;
    const points=[[x0,y0,z],[x1,y1,z1],[b.east-.18,y1,z1],[a.east-.18,y0,z]];
    pushQuad(terraceDeck,points);
    const gap=landingJoints.some(({flight,joint})=>{const mid={x:(x0+x1)/2,z:(z+z1)/2},along=(mid.x-flight.x)*flight.dx+(mid.z-flight.z)*flight.dz,lateral=(mid.x-flight.x)*-flight.dz+(mid.z-flight.z)*flight.dx;return along>=joint.start&&along<=joint.end&&Math.abs(lateral)<=flight.width/2+.2;});
    if(!gap){
      galleryGuards.push({z,a:[x0,y0,z],b:[x1,y1,z1]});
    }
    if((z-COURT_TERRACE.minZ)%8===0){
      const outer=a.east-.5;
      walkSolid(box(m.cream,outer,floorAt(outer,z),z,.25,depth+COURT_TERRACE.offset,.25),{id:`court-gallery-support:${z}`,kind:'gallery-support',source:COURT_TERRACE.basis});
    }
    if((z-COURT_TERRACE.minZ)%6===0)terracePath.push({x:a.east-COURT_TERRACE.width/2,y:y0,z});
  }
  const cut=clearance.cut(terraceDeck.positions,terraceDeck.indices,{originX:entry.originX,originZ:entry.originZ,layer:gallerySpace});
  const topBuilder={...cut,uvs:cut.positions.flatMap((v,i)=>i%3===0?[(v+entry.originX)/6,(cut.positions[i+2]+entry.originZ)/6]:[])};
  addBuiltMesh(topBuilder,m.pavement,{id:'wuyi-court-gallery',kind:'floor',level:'中层连廊',sourceLevel:'intermediate-gallery'});
  const underside={positions:cut.positions.map((v,i)=>i%3===1?v-slabDepth:v),uvs:[...topBuilder.uvs],indices:cut.indices.flatMap((v,i)=>i%3===0?[v,cut.indices[i+2],cut.indices[i+1]]:[])};addBuiltMesh(underside,m.cream);
  // Close the same clipped slab boundary; internal triangle seams are not walls.
  const edges=new Map(),vertex=i=>cut.positions.slice(i*3,i*3+3),key=p=>p.map(v=>Math.round(v*1e5)).join(':');
  for(let i=0;i<cut.indices.length;i+=3)for(let k=0;k<3;k++){const a=vertex(cut.indices[i+k]),b=vertex(cut.indices[i+(k+1)%3]),ka=key(a),kb=key(b),id=ka<kb?ka+'|'+kb:kb+'|'+ka,item=edges.get(id);if(item)item.count++;else edges.set(id,{a,b,count:1});}
  const slabEdges=geometryBuilder();for(const{a,b,count}of edges.values())if(count===1){const world=p=>[p[0]+entry.originX,p[1],p[2]+entry.originZ],p=world(a),q=world(b);pushQuad(slabEdges,[p,[p[0],p[1]-slabDepth,p[2]],[q[0],q[1]-slabDepth,q[2]],q],true);}addBuiltMesh(slabEdges,m.cream);
  for(const guard of galleryGuards)for(const[index,[a,b]]of clearance.cutLine(guard.a,guard.b,gallerySpace).entries()){
    if(Math.hypot(b[0]-a[0],b[2]-a[2])<.02)continue;
    beam(m.trim,[a[0],a[1]+1.05,a[2]],[b[0],b[1]+1.05,b[2]],.065);box(m.trim,a[0],a[1],a[2],.07,1.05,.07);
    const pane=geometryBuilder();pushQuad(pane,[[a[0],a[1]+.15,a[2]],[a[0],a[1]+.95,a[2]],[b[0],b[1]+.95,b[2]],[b[0],b[1]+.15,b[2]]],true);addBuiltMesh(pane,m.clearGlass);
    entry.furniture.push(boundarySegment({x:a[0],z:a[2],minY:a[1],maxY:a[1]+1.1},{x:b[0],z:b[2],minY:b[1],maxY:b[1]+1.1},.2,{id:`court-gallery-guard:${guard.z}:${index}`,kind:'court-gallery-guard',source:COURT_TERRACE.basis}));
  }
  // Both storeys use the source-clipped path frontages above; public gallery ownership stays independent.
  if(typeof sign==='function'){const z=83,e=courtEdgesAt(z),x=e.east-2.2,y=base(x,z)+COURT_TERRACE.offset+2.2;sign(group,'五一广场 地下商业',x-entry.originX,y,z-entry.originZ+.01,6,.65,0,'#243b40','#fff8e9');sign(group,'五一广场 地下商业',x-entry.originX,y,z-entry.originZ-.01,6,.65,Math.PI,'#243b40','#fff8e9');}
  const joins=landingJoints.map(({flight,joint})=>({...joint.bodyPorts({body:ACTOR_BODY,boundaryThickness:stairGuardThickness}),flightId:flight.id,side:joint.side,start:joint.start,end:joint.end})).sort((a,b)=>a.outer.z-b.outer.z);
  const galleryPoint=p=>({...p,y:base(courtEdgesAt(p.z).east-COURT_TERRACE.width,p.z)+COURT_TERRACE.offset+.1});
  const [north,south]=joins,joinedPath=[north.inner,north.outer,north.approach,...terracePath.filter(p=>p.z>north.approach.z&&p.z<south.approach.z),south.approach,south.outer,south.inner].map(galleryPoint);
  entry.pedestrianPaths.push({id:'wuyi-intermediate-gallery',kind:'footway',width:3,points:joinedPath,authored:true,placement:COURT_TERRACE.basis});

  // Joined non-fare public rooms share one finished datum. Their local outlines
  // are reconstruction estimates; they do not create a surface entrance.
  const portalFrames=[];
  const c=portals.find(p=>p.id==='6C');
  const finish=createPassageFinish(entry,passages,[
    [c.connectorEndX+.4,c.joinZ],[c.x+1.4,c.joinZ],
    ...transitPlan.paths.flatMap(path=>path.points)
  ]);
  // Boards face approaching walkers at turns. Wall indices refer to the
  // reconstructed room outlines, with the station's inner wall closing the
  // modeled public space toward the unbuilt fare area.
  const wallSigns={
    'wuyi-portal-6C':{
      '0':['6C · 下沉庭院 →',.16,2.8],
      '5':['← 6D · 商业 G2',.46,2.6]
    },
    'wuyi-station-ne':{
      '0':['6C · 下沉庭院 →',.38,2.8],
      '1':['6C · 下沉庭院 →',.9,2.8],
      '2':['← 6D · 商业 G2',.09,2.8],
      '3':['← 6D · 商业 G2',.32,2.8],
      '6':['乘车区域未建 · 仅开放 6C–6D 公共通道',.5,5.4,'boundary']
    },
    'wuyi-portal-6D':{
      '1':['6C · 下沉庭院 →',.63,2.8],
      '2':['← 6D · 商业 G2',.12,2.8]
    }
  };
  // Use one vertex-colour mesh for every room. All fittings follow closed wall
  // spans only, leaving doors and the original load-bearing shell untouched.
  const fittings=geometryBuilder(),fittingColors=[],stoneFinishes=geometryBuilder();
  const fittingUV=finish?Array(4).fill(finish.flatUV):undefined;
  function facing(points,hex){
    const color=new THREE.Color(hex);
    pushQuad(fittings,points,true,fittingUV);
    for(let i=0;i<8;i++)fittingColors.push(color.r,color.g,color.b);
  }
  let posterIndex=0;
  for(const passage of passages){
    const {portal,floorY,ceilingY}=passage;
    let floorGeo=new THREE.ShapeGeometry(regionShape(passage,entry));floorGeo.rotateX(-Math.PI/2);
    // Floor ownership is clipped at the open court. The roof still spans that threshold.
    const ceilingGeo=floorGeo.clone();
    {
      const worldY=Array.from(floorGeo.attributes.position.array,(v,i)=>i%3===1?v+floorY:v);
      const cut=passageFloorCutouts(transit,passage.id).cut(worldY,Array.from(floorGeo.index.array),{originX:entry.originX,originZ:entry.originZ,layer:'floor'});
      floorGeo.dispose();floorGeo=new THREE.BufferGeometry();floorGeo.setAttribute('position',new THREE.Float32BufferAttribute(cut.positions.map((v,i)=>i%3===1?v-floorY:v),3));floorGeo.setIndex(cut.indices);floorGeo.computeVertexNormals();
    }
    const uv=[];for(let i=0;i<floorGeo.attributes.position.count;i++)uv.push((floorGeo.attributes.position.getX(i)+entry.originX)/4,(floorGeo.attributes.position.getZ(i)+entry.originZ)/4);floorGeo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    const floorMesh=new THREE.Mesh(floorGeo,m.pavement);floorMesh.position.y=floorY;floorMesh.receiveShadow=true;walkSurface(floorMesh,{id:passage.id,objectId:passage.objectId,spaceId:passage.id,levelRef:spatialLevelReference({objectId:passage.objectId,spaceId:passage.id,sourceLevel:passage.sourceFloor,label:passage.level,sourceVersion:'court-transit-assembly-v1',y:floorY,source:passage.source,estimated:true}),kind:'floor',placeName:passage.objectName??'五一广场地下公共连接',level:passage.level,acoustics:{enclosure:'interior',basis:'same factory builds actual passage ceiling'},source:passage.source});group.add(floorMesh);
    const indices=Array.from(ceilingGeo.index.array);for(let i=0;i<indices.length;i+=3)[indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];ceilingGeo.setIndex(indices);ceilingGeo.computeVertexNormals();const ceilingMesh=new THREE.Mesh(ceilingGeo,m.cream);ceilingMesh.position.y=ceilingY;ceilingMesh.name=passage.id+':ceiling';ceilingMesh.userData.passage={id:passage.id,floorY,ceilingY,clearHeight:passage.clearHeight};group.add(ceilingMesh);
    if(finish){
      finish.surface(floorMesh,'floor',passage.id);
      finish.surface(ceilingMesh,'ceiling-light-band',passage.id);
    }
    for(const wall of passage.walls){const {a,b,collision}=wall,length=Math.hypot(b.x-a.x,b.z-a.z),angle=Math.atan2(-(b.z-a.z),b.x-a.x);
      const mesh=orientedBox(m.cream,collision.x,collision.minY,collision.z,length,collision.maxY-collision.minY,collision.halfAcross*2,angle);mesh.name=collision.id;entry.furniture.push(collision);
      finish?.masonry(mesh,length,collision.maxY-collision.minY,collision.minY<=floorY+.01);
      if(collision.minY>floorY+.01)continue;
      const tx=(b.x-a.x)/length,tz=(b.z-a.z)/length;
      const inside=regionContains(passage,collision.x-tz*.02,collision.z+tx*.02)?1:-1;
      const nx=-tz*inside,nz=tx*inside;
      const face=collision.halfAcross;
      const point=(s,y,d)=>[a.x+s*tx+d*nx,floorY+y,a.z+s*tz+d*nz];
      const panel=(left,right,low,high,d,color)=>facing([
        point(left,low,d),point(right,low,d),point(right,high,d),point(left,high,d)],color);
      const top=ceilingY-floorY;
      if(length>1){
        panel(.08,length-.08,.12,.59,face+.004,0x675951);
        panel(.08,length-.08,.59,.8,face+.004,0x917c65);
        panel(.08,length-.08,.8,.85,face+.008,0xd8b57e);
      }
      const bays=Math.floor(length/2.9);
      for(let i=0;i<bays;i++){
        const span=length/bays,left=i*span+.28,right=(i+1)*span-.28;
        // Pilaster with a projecting reveal and contrasting stone cap.
        panel(left-.15,left,.04,top,face+.05,0xa09078);
        facing([point(left,0,face),point(left,0,face+.05),
          point(left,top,face+.05),point(left,top,face)],0x665847);
        panel(left-.17,left+.02,top-.18,top,face+.06,0xc4b08b);
        // The artwork occupies the existing display bay and shares its draw.
        panel(left+.12,right,.91,1.62,face+.012,0x917958);
        if(finish){
          const d=face+.018, a=left+.19,b=right-.07;
          const [start,end]=inside>0?[a,b]:[b,a];
          pushQuad(fittings,[point(start,.98,d),point(end,.98,d),point(end,1.55,d),point(start,1.55,d)],
            false,finish.posterUV(posterIndex++ % finish.posterCount));
          for(let j=0;j<4;j++)fittingColors.push(1.48,1.40,1.26);
        }else panel(left+.19,right-.07,.98,1.55,face+.018,0xffdb9e);
        // Flush downlights preserve the full design headroom even at 6D.
        const ceilingStrip=(lo,hi,near,far,color)=>facing([
          point(lo,top,near),point(hi,top,near),point(hi,top,far),point(lo,top,far)],color);
        const near=face+.40,far=near+.28;
        if([left,right].every(s=>regionContains(passage,a.x+s*tx+far*nx,a.z+s*tz+far*nz))){
          ceilingStrip(left,right,near,far,0x4a514f);
          const cell=(right-left)/4;
          for(let j=0;j<4;j++){
            const lo=left+j*cell+.05,hi=left+(j+1)*cell-.05;
            ceilingStrip(lo,hi,near+.045,far-.045,i%2?0xeaf7ff:0xffebc8);
            finish?.floorReflection(point(lo,0,(near+far)/2),point(hi,0,(near+far)/2));
          }
        }
      }
      if(!finish)continue;
      function wallPanel(kind,width,height,centre,y,text){
        group.add(finish.panel({
          kind,text,width,height,wallId:collision.id,passageId:passage.id,
          x:a.x+(b.x-a.x)*centre+nx*collision.halfAcross,y:floorY+y,
          z:a.z+(b.z-a.z)*centre+nz*collision.halfAcross,rotation:Math.atan2(nx,nz)
        }));
      }
      const board=wallSigns[passage.id]?.[collision.id.split(':wall:')[1].split(':')[0]];
      if(board && length>.6){
        const [text,fraction,preferredWidth,kind='direction']=board;
        const width=Math.min(preferredWidth,length-.2), margin=(width/2+.1)/length;
        wallPanel(kind,width,kind==='boundary'?.76:.57,Math.min(1-margin,Math.max(margin,fraction)),1.98,text);
      }
    }
    if(!portal)continue;
    // Unequal, physically open arches follow the portal's doorway profile.
    // Local tangent/normal coordinates also support reversed/rotated portals.
    const port=transit.ports.find(p=>p.room===passage.id&&!p.external);
    const frame=passageArchLayout({width:Math.hypot(port.a[0]-port.b[0],port.a[1]-port.b[1]),clearHeight:port.clearHeight,mainSide:portal.archMainSide,profile:portal.archProfile});
    const source=portal.sourcePhoto??portal.source;
    portalFrames.push({id:portal.id,passageId:passage.id,portId:port.id,source,outward:portal.outward,floorY,...frame});
    const [nx,nz]=portal.outward,tx=-nz,tz=nx,angle=Math.atan2(-tz,tx),archBase=frame.springHeight,halfTrim=frame.trimThickness/2,frameTop=floorY+frame.clearHeight;
    const midX=(port.a[0]+port.b[0])/2,midZ=(port.a[1]+port.b[1])/2;
    const point=(along,y,normal=0)=>[midX+tx*along+nx*normal,floorY+y,midZ+tz*along+nz*normal];
    const {arches}=frame,spandrel=geometryBuilder(),archTrim=geometryBuilder();
    function shoulder(a,ay,b,by){
      for(const depth of [-frame.depth/2,frame.depth/2]){
        pushQuad(spandrel,[point(a,ay,depth),point(a,frame.clearHeight,depth),
          point(b,frame.clearHeight,depth),point(b,by,depth)],true);
      }
      pushQuad(spandrel,[point(a,ay,-frame.depth/2),point(b,by,-frame.depth/2),
        point(b,by,frame.depth/2),point(a,ay,frame.depth/2)],true);
    }
    let edge=-frame.width/2;
    for(const arch of [...arches].sort((a,b)=>a.centre-b.centre)){
      shoulder(edge,archBase,arch.centre-arch.width/2,archBase);
      edge=arch.centre+arch.width/2;
    }
    shoulder(edge,archBase,frame.width/2,archBase);
    for(const [k,arch]of arches.entries()){
       // Ease only the exposed edge of the 6D jamb where it meets the hall wall.
       const outerEase=portal.id==='6D'&&arch.role==='main'?.06:0;
      for(const side of[-1,1]){const p=point(arch.centre+side*arch.width/2,0);
         const ease=side===1?outerEase:0;
         const face=point(arch.centre+side*arch.width/2-ease/2,0);
        const plinthHeight=.22;
         const foot=orientedBox(warmInterior,face[0],floorY,face[2],frame.trimThickness-ease,plinthHeight,frame.depth,angle);
         const post=orientedBox(warmStone,face[0],floorY+plinthHeight,face[2],frame.trimThickness-ease,archBase-plinthHeight,frame.depth,angle);
        finish?.archStone(foot,true);finish?.archStone(post);
        entry.furniture.push(boundarySegment({x:p[0]-tx*halfTrim,z:p[2]-tz*halfTrim,minY:floorY,maxY:floorY+archBase},{x:p[0]+tx*halfTrim,z:p[2]+tz*halfTrim,minY:floorY,maxY:floorY+archBase},frame.depth,{id:`${passage.id}:arch:${k}:post:${side}`,kind:'portal-frame',source}));}
      for(let n=0;n<12;n++){
        const a=n/12*Math.PI,b=(n+1)/12*Math.PI,r=arch.width/2;
        const left=arch.centre+Math.cos(a)*r,right=arch.centre+Math.cos(b)*r;
        const ly=archBase+Math.sin(a)*r,ry=archBase+Math.sin(b)*r;
        const u=point(left,ly),v=point(right,ry);
        // Follow both faces of the spandrel to the post; the old beam was
        // recessed inside the shoulder and disappeared at its spring line.
        const inner=(theta,face)=>point(arch.centre+Math.cos(theta)*(r-halfTrim),archBase+Math.sin(theta)*(r-halfTrim),face*frame.depth/2);
        pushQuad(archTrim,[inner(a,-1),inner(b,-1),inner(b,1),inner(a,1)],true);
        for(const face of [-1,1]){
          const depth=face*(frame.depth/2+.002);
          const radial=(theta,radius)=>point(arch.centre+Math.cos(theta)*radius,archBase+Math.sin(theta)*radius,depth);
           const outer=theta=>r+halfTrim-outerEase*(1-THREE.MathUtils.smoothstep(theta,0,Math.PI/4));
           pushQuad(archTrim,[radial(a,r-halfTrim),radial(b,r-halfTrim),radial(b,outer(b)),radial(a,outer(a))],true);
        }
        shoulder(left,ly,right,ry);
        entry.furniture.push(boundarySegment({x:u[0],z:u[2],minY:u[1]-halfTrim,maxY:frameTop},{x:v[0],z:v[2],minY:v[1]-halfTrim,maxY:frameTop},frame.depth,{id:`${passage.id}:arch:${k}:${n}`,kind:'portal-arch-head',source}));
      }
    }
    const rim=addBuiltMesh(archTrim,warmStone);
    finish?.archStone(rim);
    const shoulderMesh=addBuiltMesh(spandrel,warmInterior);
    finish?.archStone(shoulderMesh,true);
    if(finish){
       if(portal.id==='6D'){
         const left=-frame.width/2+.13,right=frame.width/2-.13;
         const sill=(along,normal)=>{
           const p=point(along,0,normal);
           p[1]=Math.max(floorY,floorAt(p[0],p[2])+.035)+.028;
           return p;
         };
         pushQuad(stoneFinishes,[sill(left,-.16),sill(left,.16),sill(right,.16),sill(right,-.16)],true,finish.sillUV);
       }
      const minor=arches.find(arch=>arch.role==='minor');
      for(const face of [1,-1]){
        const p=point(minor.centre*.36,frame.clearHeight-.21,face*(frame.depth/2+.012));
        const board=finish.panel({x:p[0],y:p[1],z:p[2],width:1.18,height:.30,
          rotation:Math.atan2(face*nx,face*nz),kind:face===1?'portal':'portal-reverse',
          text:portal.id==='6C'?'6C  五一广场':'6D  商业 G2',passageId:passage.id});
        board.name=portal.id;group.add(board);
      }
    }else if(typeof sign==='function'){const p=point(0,frame.clearHeight-.15,frame.depth/2+.01);sign(group,portal.id,p[0]-entry.originX,p[1],p[2]-entry.originZ,.7,.25,Math.atan2(nx,nz),'#d06e25','#fff5df');}
  }
   if(finish){
     for(const {a,b,edge,normal:[nx,nz]} of foyerLining){
       const [x,z]=foyer.polygon[edge],[ex,ez]=foyer.polygon[(edge+1)%foyer.polygon.length];
       const dx=ex-x,dz=ez-z,lengthSq=dx*dx+dz*dz;
       const along=([px,pz])=>THREE.MathUtils.clamp(((px-x)*dx+(pz-z)*dz)/lengthSq,0,1);
       const point=([px,pz],y)=>[px+.002*nx,y,pz+.002*nz];
       const u=along(a),v=along(b);
       pushQuad(stoneFinishes,[point(a,foyer.floorY),point(b,foyer.floorY),point(b,foyer.ceilingY),point(a,foyer.ceilingY)],true,
         [finish.revealUV(u,0),finish.revealUV(v,0),finish.revealUV(v,1),finish.revealUV(u,1)]);
     }
     const stone=addBuiltMesh(stoneFinishes,finish.material);
     if(stone){stone.name='wuyi-6d-stone-finishes';stone.castShadow=stone.receiveShadow=false;}
   }
   for(const {left,right,z,floorY,top} of stairReveals){
    const width=right-left;
    const point=(s,h,d)=>[left+s,floorY+h,z+d];
    const rect=(a,b,lo,hi,d,color)=>facing([
      point(a,lo,d),point(b,lo,d),point(b,hi,d),point(a,hi,d)],color);
     if(!finish){
       rect(0,width,0,top,.004,0xc0aa8e);
       rect(0,width,.06,.72,.008,0x665c53);
       rect(0,width,.72,.78,.012,0xd7b883);
     }
    rect(.16,width-.16,.96,top-.23,.012,0x374746);
    rect(.24,width-.24,1.04,top-.31,.017,0x276766);
    rect(.24,width-.24,top-.39,top-.31,.020,0xffe8b7);
    // The return leg of the 6D foyer turns east along this display wall.
    const h=(1.04+top-.39)/2,tip=width-.42;
    rect(.43,tip-.26,h-.055,h+.055,.023,0xffe7ad);
    for(const sign of [-1,1])facing([
      point(tip-.40,h+sign*.30,.024),point(tip-.29,h+sign*.30,.024),
      point(tip,h,.024),point(tip-.12,h,.024)],0xffe7ad);
    for(const x of [.07,width-.17])rect(x,x+.10,.04,top,.04,0x887763);
  }
  if(fittings.indices.length){
    const material=new THREE.MeshBasicMaterial({map:finish?.map??null,vertexColors:true,toneMapped:false,
      polygonOffset:true,polygonOffsetFactor:-4,polygonOffsetUnits:-4});
    const mesh=addBuiltMesh(fittings,material);
    mesh.geometry.setAttribute('color',new THREE.Float32BufferAttribute(fittingColors,3));
    mesh.name='wuyi-passage-fittings';
    mesh.castShadow=mesh.receiveShadow=false;
    mesh.userData.estimated=true;
  }
  entry.pedestrianPaths.push({id:'wuyi-6C-reconstructed-foyer',objectId:courtObject,spaceId:'wuyi-portal-6C',sourceFloor:'G2',kind:'footway',width:1.3,points:[[c.connectorEndX+.4,c.joinZ],[c.x+1.4,c.joinZ],[c.x+1.4,c.z]].map(([x,z])=>({x,y:transit.floorY,z})),authored:true,placement:c.basis});
  for(const p of transitPlan.paths)entry.pedestrianPaths.push({...p,kind:'footway',points:p.points.map(([x,z])=>({x,y:transit.floorY,z})),authored:true,placement:transitPlan.basis});
  const courtPath = [];
  for (let z = 85; z >= -48; z -= 8) {
    const edges = courtEdgesAt(z);
    const x = (edges.west + edges.east) / 2;
    courtPath.push({ x, y: floorAt(x, z) + 0.08, z });
  }
  if (courtPath.at(-1).z !== -48) {
    const edges = courtEdgesAt(-48);
    const x = (edges.west + edges.east) / 2;
    courtPath.push({ x, y: floorAt(x, -48) + 0.08, z: -48 });
  }
  entry.pedestrianPaths.push({
    id: 'wuyi-sunken-commercial', kind: 'footway', width: 5,
    points: courtPath, authored: true, placement: court.basis
  });
  for(const path of entry.pedestrianPaths.filter(p=>['wuyi-court-bridge','wuyi-intermediate-gallery','wuyi-6C-reconstructed-foyer','wuyi-sunken-commercial',...transitPlan.paths.map(p=>p.id)].includes(p.id)))registerWalkConnection(entry,{id:path.id,objectId:path.objectId??courtObject,spaceId:path.spaceId??courtSpace,sourceLevel:path.sourceFloor??null,sourceVersion:'court-transit-assembly-v1',kind:'public-floor-path',width:path.width,source:path.placement,...(path.joins?{joins:path.joins}:path.id==='wuyi-6C-reconstructed-foyer'?{joins:[{id:'6C:lower-court',pointIndex:0,targetRecord:'wuyi-sunken-commercial',maxDistance:18}]}:{}),points:path.points.map((p,i)=>({...p,roadAccess:path.id==='wuyi-court-bridge'&&(i===0||i===path.points.length-1)}))});
  entry.undergroundEvidence = {
    court, terrace:COURT_TERRACE, flights: GROUND_FLIGHTS, frontageFrames, passages:passages.map(({portal,walls,...p})=>({...p,wallIds:walls.map(w=>w.collision.id)})),
    source: '2018 ground views; traced 2025-08-29 orthophoto court edge',
    surveyed: false, bridge, depthMeters: depth, section:COURT_SECTION,frontageBasis:COURT_FRONTAGE_BASIS,bays:baysBySide,portals,portalFrames,unplacedStationPortals:portals.filter(p=>!p.placed).map(p=>p.id),
    landingJoints:joins,headroom:{spaceId:gallerySpace,treads:stairMeshes.length,clearHeight:ACTOR_BODY.height,receiverThickness:slabDepth,sourceIds:GROUND_FLIGHTS.map(f=>f.id)},
    transit:{id:transit.id,floorY:transit.floorY,datumPortal:transitPlan.datumPortal,ports:transit.ports,links:transit.links,basis:transitPlan.basis,source:transitPlan.source,receiverChanges},
    scope:'curved two-level commercial court; sourced 6C/6D non-fare topology on an estimated local northeast hall footprint; station paid area/platform and other internal exits unassembled'
  };
}

