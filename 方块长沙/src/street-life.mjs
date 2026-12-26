import * as THREE from 'three';
import {regionContains} from './surface-openings.mjs';
import {roadCrossSection, roadSectionSurfaceAt, ROAD_SECTION_DEFAULTS} from './road-sections.mjs';
import {inCentralCourt} from './wuyi-place.mjs';
import {WUYI_PATHS,pathDistance} from './wuyi-site.mjs';
import {WUYI_SURFACE_OPENINGS} from './wuyi-underground.mjs';
import {COURT_TRANSIT} from './wuyi-transit.mjs';
import {emitTea} from './r20-tea.mjs';
import {emitSnack} from './r20-snack.mjs';
import {emitDocks} from './r20-docks.mjs';
import {resolveFinish} from './r20-finish.mjs';
import {drawFittedText} from './typography.mjs';

const PALETTE = {
  wood: '#774533', dark: '#35272b', lacquer: '#8d313a', jade: '#315950',
  cream: '#f4ddab', brass: '#dda859', iron: '#282832', silver: '#8c9299',
  white: '#faf4db', mint: '#51c9a2', red: '#eb583a', violet: '#bf55e0',
};
const KINDS = new Set(['tea','tofu','noodles','neon','river','scooter-dock','bike-dock']);
const SIGN_ROWS = {tea:1,tofu:1,noodles:1,neon:3};
const NEON_LABELS = ['解放西','夜长沙','街巷有光'];
const signColors = {
  tea:['#4c131d','#fff8d6'], tofu:['#af2927','#ffe47e'],
  noodles:['#805838','#fff0bf'], neon:['#52287f','#ffc7f6'],
};
const DISTRICT_SIGN_COLORS = {
  五一广场: {tea:['#5b1420','#fff5d0'], tofu:['#a82422','#ffe47e'], noodles:['#7c4b2a','#fff0bf']},
  黄兴中心广场: {tea:['#631a26','#fff2cc'], tofu:['#b8291e','#ffea85'], noodles:['#8a4b24','#fff2c9']},
  解放西: {neon:['#3d1766','#ffb8f4']},
  太平街: {tofu:['#7a231d','#ffe794'], noodles:['#2f4a43','#f7e9c4']},
  坡子街: {tofu:['#9e241b','#ffdf6b'], noodles:['#6e3b1f','#ffedc2']},
  开福金街: {noodles:['#6b4a26','#fff0bd']},
  湘江风光带: {tea:['#184a54','#e8fbf4']},
  橘子洲: {tea:['#8f3d12','#fff1b8']},
  岳麓书院: {tea:['#234234','#f6eccd']},
};

export function resolveSignColors(spot) {
  return DISTRICT_SIGN_COLORS[spot?.district]?.[spot?.kind] ?? signColors[spot?.kind] ?? signColors.tea;
}
const CELL_WIDTH = 512, CELL_HEIGHT = 128, ATLAS_COLUMNS = 4;
const STOOL_KINDS = new Set(['tea','tofu','noodles']);
const STOOL_SIZE = .38;
const STOOL_MAX_COUNT = 2;
const STOOL_MAX_HEIGHT_DELTA = .25;

function worldPoint(spot,u,v) {
  const sin=Math.sin(spot.yaw),cos=Math.cos(spot.yaw);
  return [spot.x+u*cos+v*sin,spot.z-u*sin+v*cos];
}

export function streetLifeFootprint(spot) {
  const a=spot.width/2,b=spot.depth/2;
  return [[-a,-b],[a,-b],[a,b],[-a,b]].map(([u,v])=>worldPoint(spot,u,v));
}

function footprintSamples(spot) {
  const rowCount=Math.ceil(spot.width/.35),columnCount=Math.ceil(spot.depth/.35);
  const points=[[spot.x,spot.z]];
  for(let row=0;row<=rowCount;row++)for(let col=0;col<=columnCount;col++)
    points.push(worldPoint(spot,(row/rowCount-.5)*spot.width,(col/columnCount-.5)*spot.depth));
  return points;
}

// Intersect a segment with the oriented footprint, conservatively expanded by
// the protected half-width. Clip its parameter interval in each local axis.
function crosses(spot,a,b,margin) {
  const sin=Math.sin(spot.yaw),cos=Math.cos(spot.yaw);
  const local=([x,z])=>[(x-spot.x)*cos-(z-spot.z)*sin,(x-spot.x)*sin+(z-spot.z)*cos];
  const start=local(a),end=local(b);
  let near=0,far=1;
  for(const [axis,size] of [spot.width,spot.depth].entries()){
    const extent=size/2+margin,d=end[axis]-start[axis];
    if(Math.abs(d)<1e-8){if(Math.abs(start[axis])>extent)return false;continue;}
    const t1=(-extent-start[axis])/d,t2=(extent-start[axis])/d;
    near=Math.max(near,Math.min(t1,t2));far=Math.min(far,Math.max(t1,t2));
    if(near>far)return false;
  }
  return true;
}

const lineHits=(spot,points,margin)=>points.some((p,i)=>i>0&&crosses(spot,points[i-1],p,margin));
const polygonHits=(spot,polygon)=>regionContains({polygon},spot.x,spot.z)
  ||lineHits(spot,[...polygon,polygon[0]],.45)
  ||polygon.some(([x,z])=>crosses(spot,[x,z],[x,z],.45));
const sourceKey=road=>road.sourceKey??'way/'+road.id;

export function streetLifePlacement(spot,{roads,areas,water,paths=[],heightAt,blocked=()=>false,placementIndex=null}) {
  const samples=footprintSamples(spot);
  const reach=Math.hypot(spot.width,spot.depth)/2+1.3;
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(let i=0;i<samples.length;i++){
    const sx=samples[i][0],sz=samples[i][1];
    if(sx<minX)minX=sx;
    if(sx>maxX)maxX=sx;
    if(sz<minZ)minZ=sz;
    if(sz>maxZ)maxZ=sz;
  }
  if(WUYI_SURFACE_OPENINGS.overlaps({
    minX:minX-.45,maxX:maxX+.45,
    minZ:minZ-.45,maxZ:maxZ+.45,
  },'ground')||COURT_TRANSIT.rooms.some(room=>polygonHits(spot,room.polygon))
    ||COURT_TRANSIT.paths.some(path=>lineHits(spot,path.points,path.width/2+.45))
    ||WUYI_PATHS.some(path=>lineHits(spot,path.points,path.width/2+.25)))return null;

  const area=placementIndex?placementIndex.findArea(spot.surface):areas.find(item=>item.sourceKey===spot.surface);
  const road=placementIndex?placementIndex.findRoad(spot.surface):roads.find(item=>sourceKey(item)===spot.surface);
  // A verge is terrain beside a mapped path, never a new paved or rideable band.
  const promenade=spot.surface==='wuyi-south-promenade'
    ?WUYI_PATHS.find(path=>path.id==='south-promenade'):null;
  const verge=spot.support==='verge'&&road&&!road.tunnel&&!road.bridge
    &&['residential','service','footway'].includes(road.kind)&&road.elevationMode==='ground'
    ?{points:road.points.map(({x,z})=>[x,z]),width:(road.crossSection??roadCrossSection(road)).width}:null;
  if(placementIndex){
    const roadCandidates=placementIndex.queryRoads(minX,maxX,minZ,maxZ);
    for(let i=0;i<roadCandidates.length;i++){
      const entry=roadCandidates[i];
      const bounds=entry.bounds;
      if(bounds&&(spot.x<bounds.minX-reach||spot.x>bounds.maxX+reach
        ||spot.z<bounds.minZ-reach||spot.z>bounds.maxZ+reach))continue;
      const width=entry.road===road?entry.selfWidth:entry.baseWidth;
      if(lineHits(spot,entry.points,width))return null;
    }
    const pathCandidates=placementIndex.queryPaths(minX,maxX,minZ,maxZ);
    for(let i=0;i<pathCandidates.length;i++){
      const entry=pathCandidates[i];
      if(lineHits(spot,entry.points,entry.width))return null;
    }
  }else{
    for(const other of roads){
      if(other.tunnel||other.areaSpine)continue;
      const bounds=other.sectionBounds;
      if(bounds&&(spot.x<bounds.minX-reach||spot.x>bounds.maxX+reach
        ||spot.z<bounds.minZ-reach||spot.z>bounds.maxZ+reach))continue;
      const section=other.crossSection??roadCrossSection(other);
      const lane=section.bands.find(band=>band.role==='carriageway');
      const width=other.kind==='steps'?section.width/2+1.2:lane?section.width/2+.35
        :other===road?Math.min(1.45,section.width/2):section.width/2+.25;
      if(lineHits(spot,other.points.map(({x,z})=>[x,z]),width))return null;
    }
    if(paths.some(path=>lineHits(spot,path.points.map(({x,z})=>[x,z]),(path.width??1.6)/2+.3)))return null;
  }

  const heights=[];
  for(const [x,z] of samples){
    if(placementIndex){
      const waterCandidates=placementIndex.queryWaterPoint(x,z);
      for(let i=0;i<waterCandidates.length;i++)
        if(regionContains(waterCandidates[i].region,x,z))return null;
    }else if(water.some(region=>regionContains(region,x,z)))return null;
    const ground=heightAt(x,z);
    if(!Number.isFinite(ground))return null;
    let height;
    if(spot.surface==='wuyi-central-court'&&inCentralCourt(x,z,-.3))height=ground+.027;
    else if(promenade||verge){
      const path=promenade??verge;
      const setback=pathDistance(x,z,path)-path.width/2;
      if(setback>=.35&&setback<=3)height=ground;
    }
    else if(area&&regionContains(area,x,z))height=ground+ROAD_SECTION_DEFAULTS.surfaceY;
    else if(road&&!road.tunnel&&!road.bridge&&road.kind!=='steps'){
      const pavement=roadSectionSurfaceAt(road,x,z,ground);
      if(['walkway','sidewalk'].includes(pavement?.role))height=pavement.y-ROAD_SECTION_DEFAULTS.feetClearance;
    }
    if(!Number.isFinite(height)||blocked(x,z,height))return null;
    heights.push(height);
  }
  if(Math.max(...heights)-Math.min(...heights)>.35)return null;
  return heights[0];
}

function stoolCandidateOffsets(spot) {
  const frontV=spot.depth/2+STOOL_SIZE/2+.16;
  const sideU=spot.width/2+STOOL_SIZE/2+.16;
  const frontSpread=Math.min(.55,Math.max(.32,spot.width/4));
  return [
    [-frontSpread,frontV],
    [frontSpread,frontV],
    [-sideU,.08],
    [sideU,.08],
    [-frontSpread,-frontV],
    [frontSpread,-frontV],
  ];
}

/**
 * Derive plastic-stool seating anchors strictly from valid local offsets around
 * an existing stall footprint, reusing streetLifePlacement() pavement/corridor checks.
 * Never fabricates new GPS coordinates or intrudes on carriageways / walkways.
 */
export function streetLifeStoolAnchors(spot,surface,baseY=null) {
  if(!spot||!STOOL_KINDS.has(spot.kind)||!surface)return Object.freeze([]);
  const anchors=[];
  for(const [u,v] of stoolCandidateOffsets(spot)){
    if(anchors.length>=STOOL_MAX_COUNT)break;
    const [x,z]=worldPoint(spot,u,v);
    const stoolSpot={...spot,x,z,width:STOOL_SIZE,depth:STOOL_SIZE};
    const y=streetLifePlacement(stoolSpot,surface);
    if(!Number.isFinite(y))continue;
    if(Number.isFinite(baseY)&&Math.abs(y-baseY)>STOOL_MAX_HEIGHT_DELTA)continue;
    const index=anchors.length;
    const seatId=`${spot.id}:stool:${index}`;
    anchors.push(Object.freeze({
      id:seatId,
      seatId,
      spotId:spot.id,
      kind:'plastic-stool',
      u,v,x,y,z,
      yaw:spot.yaw+Math.PI,
      estimated:true,
      basis:spot.evidenceNote,
    }));
  }
  return Object.freeze(anchors);
}

function textContext(ctx,canvas) {
  const hasCanvas=Boolean(ctx?.canvas);
  const hasMeasure=typeof ctx?.measureText==='function';
  if(hasCanvas&&hasMeasure)return ctx;
  return new Proxy(ctx,{
    get(target,prop,receiver){
      if(prop==='canvas'&&!hasCanvas)return canvas;
      if(prop==='measureText'&&!hasMeasure){
        return value=>{
          const match=/([0-9.]+)px/.exec(String(target.font??''));
          const px=match?Number(match[1]):16;
          let width=0;
          for(const ch of String(value??''))width+=ch.codePointAt(0)>=0x2e80?px:px*0.6;
          return {width};
        };
      }
      const value=Reflect.get(target,prop,receiver);
      return typeof value==='function'?value.bind(target):value;
    },
  });
}

function paintSign(ctx,canvas,index,label,colors,image) {
  const x=index%ATLAS_COLUMNS*CELL_WIDTH,y=Math.floor(index/ATLAS_COLUMNS)*CELL_HEIGHT;
  ctx.fillStyle=colors[0];ctx.fillRect(x,y,CELL_WIDTH,CELL_HEIGHT);
  if(image)ctx.drawImage(image,x+8,y+8,CELL_WIDTH-16,CELL_HEIGHT-16);
  if(label){
    if(image){ctx.fillStyle='#171219cc';ctx.fillRect(x+8,y+46,CELL_WIDTH-16,76);}
    const textBox=image
      ? {x:x+12,y:y+46,width:CELL_WIDTH-24,height:76,padding:.14,weight:700,color:colors[1],maxHeight:.68}
      : {x:x+12,y:y+8,width:CELL_WIDTH-24,height:CELL_HEIGHT-16,padding:.14,weight:700,color:colors[1],maxHeight:.64};
    drawFittedText(textContext(ctx,canvas),label,textBox);
  }
  ctx.strokeStyle=colors[1];ctx.lineWidth=4;ctx.strokeRect(x+6,y+6,CELL_WIDTH-12,CELL_HEIGHT-12);
}

function emitSpot(spot,box,wheel,sign,placeAnchor,stools=[],baseY=0) {
  if(spot.kind==='bike-dock'){
    for(const z of [-.44,.44])box('white',0,.018,z,spot.width,.018,.045);
    for(const x of [-1,1])box('white',x,.018,0,.045,.018,.88);
    emitDocks({spot,box,wheel});
    if(spot.glbSlot)placeAnchor(spot.glbSlot,0,0,0,{glbSlot:spot.glbSlot});
    return;
  }
  if(spot.kind==='scooter-dock'){
    const outlineY=.018,edge=spot.width/2-.045;
    for(const z of [-.44,.44])box('white',0,outlineY,z,spot.width-.045,.018,.045);
    for(const x of [-edge,-edge/3,edge/3,edge])box('white',x,outlineY,0,.045,.018,.88);
    emitDocks({spot,box,wheel});
    if(spot.glbSlot)placeAnchor(spot.glbSlot,0,0,0,{glbSlot:spot.glbSlot});
    return;
  }
  if(spot.kind==='river'){
    if(spot.interactionKind==='river-fishing'){
      box('jade',-.24,.18,-.13,.42,.34,.35);
      box('cream',-.24,.36,-.13,.44,.05,.36);
      box('wood',.25,.59,0,.04,1.18,.04,{tilt:.45});
      box('silver',.25,.78,.26,.014,.68,.014);
      box('red',.25,.44,.26,.07,.08,.07);
    }else{
      for(const x of [-.89,.89])box('iron',x,.25,0,.1,.5,.63);
      for(const z of [-.20,0,.20])box('wood',0,.51,z,2.24,.09,.17);
      for(const h of [.69,.87])box('wood',0,h,-.3,2.24,.14,.11);
      for(const x of [-.89,.89])box('iron',x,.67,-.29,.08,.46,.08);
    }
    return;
  }
  if(spot.kind==='neon'){
    box('iron',0,.12,0,2.25,.24,.66);
    box('iron',0,1.47,-.25,.2,2.9,.20);
    for(const [i,x,h,w,color] of [[0,0,2.64,2.22,'violet'],[1,-.32,1.96,1.60,'red'],[2,.32,1.37,1.48,'mint']]){
      box('dark',x,h,0,w,.53,.37);
      box(color,x,h+.28,.11,w,.046,.17,{glow:true});
      sign(i,x,h,.195,w-.10,.44,-.195);
    }
    return;
  }

  const tea=spot.kind==='tea',tofu=spot.kind==='tofu';
  const w=spot.width,d=spot.depth;
  const frame=tea?'lacquer':'wood';
  const counterWidth=tea?2.56:tofu?2.05:1.55;
  const counterX=tea||tofu?0:-.34;
  const counterTop=.92, canopyBottom=2.56;
  const canopyThickness=d*.13, canopyTop=canopyBottom+canopyThickness;
  for(const x of [-w/2+.14,w/2-.14])for(const z of [-d/2+.12,d/2-.12])
    box(frame,x,canopyBottom/2,z,.1,canopyBottom,.10);
  box(tea?'jade':'wood',counterX,(counterTop-.07)/2,-.08,counterWidth,counterTop-.07,d-.23);
  box(tea?'cream':'wood',counterX,counterTop-.035,0,counterWidth,.07,d-.13);
  box(frame,0,canopyBottom+canopyThickness/2,0,w,canopyThickness,d);
  box(tea?'jade':tofu?'lacquer':'wood',0,canopyTop+.07,-.08,w-.16,.14,d-.22);
  if(tea)box('jade',0,canopyTop+.19,-.14,w-.46,.10,d-.46);
  else box('brass',0,2.515,-d/2+.055,w-.16,.09,.05);
  const signWidth=tea?1.86:1.61;
  box(frame,0,2.605,d/2-.005,signWidth+.04,.31,.035);
  sign(0,0,2.605,d/2+.013,signWidth,.29,d/2-.023);
  if(tea){
    for(const x of [-1.12,1.12]){
      box('lacquer',x,2.56,d/2-.13,.20,.30,.21);
      box('brass',x,2.56,d/2-.015,.12,.17,.027,{glow:true});
    }
    emitTea({spot,box,wheel});
  }else{
    box('iron',-.52,counterTop+.07,0,.62,.14,.46);
    emitSnack({spot,box,wheel});
    placeAnchor(spot.id+':steam',-.52,counterTop+.36,0,{effectAnchor:'steam'});
    for(const [x,h,z,w] of [[-.55,.49,0,.09],[-.48,.60,.01,.07],[-.53,.74,-.03,.055]])
      box('white',x,counterTop+h,z,w,.10,w);
    if(tofu){
      box('red',0,.69,d/2-.065,1.1,.27,.11,{glow:true});
    }else{
      box('wood',.77,.51,0,.63,.09,.46);
      box('wood',.77,.23,0,.12,.46,.12);
      box('wood',.77,.29,.34,.29,.08,.21);
      box('wood',.77,.12,.34,.1,.25,.1);
      box('cream',.76,.59,0,.16,.07,.14);
    }
  }
  for(const stool of stools){
    const hOffset=Number.isFinite(stool.y)?stool.y-baseY:0;
    box('red',stool.u,hOffset+.41,stool.v,.34,.06,.34);
    for(const du of [-.12,.12])for(const dv of [-.12,.12])
      box('red',stool.u+du,hOffset+.19,stool.v+dv,.055,.38,.055);
    placeAnchor(stool.id,stool.u,hOffset,stool.v,{
      seatAnchor:true,seatId:stool.seatId??stool.id,spotId:spot.id,kind:'plastic-stool',
    });
  }
}

export function createStreetLife(catalog,{createCanvas=()=>document.createElement('canvas')}={}) {
  const rows=catalog?.schemaVersion===1?catalog.spots:[];
  const spots=Object.freeze([...new Map(rows.map(spot=>[spot.id,Object.freeze({...spot})])).values()]);
  if(spots.some(s=>!KINDS.has(s.kind)||![s.x,s.z,s.yaw,s.width,s.depth].every(Number.isFinite)
    ||s.width<=0||s.depth<=0||!s.estimated||s.source!=='curated-street-life-estimate'||!s.evidenceNote))
    throw new TypeError('Invalid street life spot');
  const signs=new Map(),brands=new Map(),active=new Map(),activeStools=new Map();
  for(const spot of spots){
    if(!SIGN_ROWS[spot.kind])continue;
    signs.set(spot.id,Array.from({length:SIGN_ROWS[spot.kind]},(_,i)=>({
      index:0,label:i===0?spot.label:NEON_LABELS[i],colors:resolveSignColors(spot),
    })));
  }
  const tiles=[...signs.values()].flat();
  tiles.forEach((tile,index)=>{tile.index=index;});
  for(const spot of spots)if(spot.brandSlot)brands.set(spot.brandSlot,signs.get(spot.id)[0]);
  let atlas,ctx,material,geometry,disposed=false;
  const signGlow={value:0};
  function createResources() {
    if(material)return;
    const canvas=createCanvas();
    canvas.width=CELL_WIDTH*ATLAS_COLUMNS;
    canvas.height=CELL_HEIGHT*Math.max(1,Math.ceil((tiles.length+1)/ATLAS_COLUMNS));
    ctx=canvas.getContext('2d');
    atlas=new THREE.CanvasTexture(canvas);
    atlas.colorSpace=THREE.SRGBColorSpace;
    atlas.generateMipmaps=true;
    atlas.minFilter=THREE.LinearMipmapLinearFilter;
    atlas.magFilter=THREE.LinearFilter;
    atlas.anisotropy=4;
    for(const tile of tiles)paintSign(ctx,canvas,tile.index,tile.overrideLabel??tile.label,tile.colors,tile.image);
    // The last tile supplies a white sample for the untextured parts.
    ctx.fillStyle='#fff';
    ctx.fillRect(tiles.length%ATLAS_COLUMNS*CELL_WIDTH,Math.floor(tiles.length/ATLAS_COLUMNS)*CELL_HEIGHT,CELL_WIDTH,CELL_HEIGHT);
    material=new THREE.MeshStandardMaterial({map:atlas,emissiveMap:atlas,emissive:0xffffff,vertexColors:true});
    material.userData.worldShared=true;
    material.onBeforeCompile=shader=>{
      shader.uniforms.streetSignGlow=signGlow;
      shader.vertexShader='attribute vec4 surfaceFinish; varying vec4 vFinish;\n'+shader.vertexShader
        .replace('#include <begin_vertex>','#include <begin_vertex>\nvFinish=surfaceFinish;');
      shader.fragmentShader='uniform float streetSignGlow; varying vec4 vFinish;\n'+shader.fragmentShader
        .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=vFinish.a;')
        .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance*=vFinish.rgb * mix(1.0, 2.45 / (1.0 + max(vFinish.r, max(vFinish.g, vFinish.b)) * 0.55), streetSignGlow);');
    };
    geometry={
      box:new THREE.BoxGeometry(1,1,1),
      // Keep the circular profile legible while sharing the chunk triangle budget.
      rim:new THREE.TorusGeometry(.30,.025,3,12),
      wheel:new THREE.CylinderGeometry(.15,.15,.09,6),
    };

  }
  function applyBrandSlot(slotId,{label,texture}={}) {
    const tile=brands.get(slotId);
    if(disposed||!tile)return false;
    if(texture!==undefined){
      const image=texture?.isTexture?texture.image:texture;
      if(texture!==null&&!(image?.width>0&&image?.height>0&&!image.data))return false;
      tile.image=image;
    }
    if(label!==undefined)tile.overrideLabel=label===null?undefined:String(label);
    if(ctx){paintSign(ctx,atlas.image,tile.index,tile.overrideLabel??tile.label,tile.colors,tile.image);atlas.needsUpdate=true;}
    return true;
  }

  const mounted=new WeakMap();
  function mountChunk(entry,placements) {
    if(disposed||!placements.length)return null;
    const previous=mounted.get(entry);
    if(previous?.parent===entry.group&&active.has(entry.key))return previous;
    placements=[...new Map(placements.map(p=>[p.spot.id,p])).values()];
    createResources();
    const root=new THREE.Group();
    root.name='street-life';
    const positions=[],normals=[],colors=[],finishes=[],uvs=[],indices=[];
    const whiteU=(tiles.length%ATLAS_COLUMNS+.5)/ATLAS_COLUMNS;
    const whiteV=1-(Math.floor(tiles.length/ATLAS_COLUMNS)+.5)*CELL_HEIGHT/atlas.image.height;
    const vector=new THREE.Vector3(),normalMatrix=new THREE.Matrix3();
    function appendPart(shape,matrix,paint,glow=false,finishRole=undefined){
      const base=positions.length/3;
      const {position,normal}=shape.attributes;
      normalMatrix.getNormalMatrix(matrix);
      color.set(paint);
      const [emR,emG,emB,roughness]=resolveFinish(finishRole,glow);
      for(let i=0;i<position.count;i++){
        positions.push(...vector.fromBufferAttribute(position,i).applyMatrix4(matrix));
        normals.push(...vector.fromBufferAttribute(normal,i).applyNormalMatrix(normalMatrix));
        colors.push(color.r,color.g,color.b);
        finishes.push(emR,emG,emB,roughness);
        uvs.push(whiteU,whiteV);
      }
      for(const index of shape.index.array)indices.push(base+index);
    }
    const dummy=new THREE.Object3D(),color=new THREE.Color();
    const chunkStools=[];
    for(const placement of placements){
      const {spot,y}=placement;
      const stools=Array.isArray(placement.stools)
        ? placement.stools
        : placement.surface?streetLifeStoolAnchors(spot,placement.surface,y):[];
      function local(u,h,v){
        const [x,z]=worldPoint(spot,u,v);
        return [x-entry.originX,y+h,z-entry.originZ];
      }
      function box(paint,u,h,v,w,t,d,{glow=false,tilt=0,roll=0,finish}={}){
        dummy.position.set(...local(u,h,v));dummy.rotation.set(tilt,spot.yaw,roll,'YXZ');
        dummy.scale.set(w,t,d);dummy.updateMatrix();
        appendPart(geometry.box,dummy.matrix,PALETTE[paint],glow,finish);
      }
      function wheel(u,h,v,bike=false){
        dummy.position.set(...local(u,h,v));dummy.rotation.set(bike?0:Math.PI/2,spot.yaw,0,'YXZ');
        dummy.scale.setScalar(1);dummy.updateMatrix();
        appendPart(bike?geometry.rim:geometry.wheel,dummy.matrix,PALETTE.iron);
      }
      function sign(row,u,h,v,w,t,backV=v-.002){
        const index=signs.get(spot.id)[row].index,base=positions.length/3;
        const col=index%ATLAS_COLUMNS,line=Math.floor(index/ATLAS_COLUMNS),a=atlas.image;
        const signEmissive=spot.kind==='tea'?0.92:0.55;
        const nx=Math.sin(spot.yaw),nz=Math.cos(spot.yaw);
        const u0=(col*CELL_WIDTH+2)/a.width,uSpan=(CELL_WIDTH-4)/a.width;
        const vTop=1-(line*CELL_HEIGHT+2)/a.height,vSpan=(CELL_HEIGHT-4)/a.height;
        for(const [du,dh] of [[0,0],[1,0],[1,1],[0,1]]){
          positions.push(...local(u+w*(du-.5),h+t*(dh-.5),v));
          normals.push(nx,0,nz);
          colors.push(1,1,1);finishes.push(signEmissive,signEmissive,signEmissive,.85);
          uvs.push(u0+du*uSpan,vTop-(1-dh)*vSpan);
        }
        indices.push(base,base+1,base+2,base,base+2,base+3);
        const backBase=base+4;
        for(const [du,dh,uvU] of [[1,0,0],[0,0,1],[0,1,1],[1,1,0]]){
          positions.push(...local(u+w*(du-.5),h+t*(dh-.5),backV));
          normals.push(-nx,0,-nz);
          colors.push(1,1,1);finishes.push(signEmissive,signEmissive,signEmissive,.85);
          uvs.push(u0+uvU*uSpan,vTop-(1-dh)*vSpan);
        }
        indices.push(backBase,backBase+1,backBase+2,backBase,backBase+2,backBase+3);
      }
      function placeAnchor(name,u,h,v,metadata){
        const anchor=new THREE.Group();
        anchor.name=name;anchor.userData=metadata;
        anchor.position.set(...local(u,h,v));anchor.rotation.y=spot.yaw;
        root.add(anchor);
      }
      emitSpot(spot,box,wheel,sign,placeAnchor,stools,y);
      for(const stool of stools){
        chunkStools.push(Object.freeze({...stool,chunkKey:entry.key}));
      }
    }
    const merged=new THREE.BufferGeometry();
    for(const [name,data,size] of [['position',positions,3],['normal',normals,3],['color',colors,3],
      ['surfaceFinish',finishes,4],['uv',uvs,2]])
      merged.setAttribute(name,new THREE.Float32BufferAttribute(data,size));
    merged.setIndex(indices);
    root.add(new THREE.Mesh(merged,material));
    entry.group.add(root);
    mounted.set(entry,root);
    active.set(entry.key,placements.map(({spot,y})=>Object.freeze({...spot,y})));
    activeStools.set(entry.key,Object.freeze(chunkStools));
    entry.streetLifeStools=activeStools.get(entry.key);
    return root;
  }
  const getStreetLifeSpots=()=>Object.freeze([...active.values()].flat());
  const getStoolAnchors=()=>Object.freeze([...activeStools.values()].flat());
  function findNearbyStreetLife(x,z,radius=8) {
    if(![x,z,radius].every(Number.isFinite)||radius<0)return Object.freeze([]);
    return Object.freeze(getStreetLifeSpots().map(spot=>Object.freeze({...spot,distance:Math.hypot(spot.x-x,spot.z-z)}))
      .filter(spot=>spot.distance<=radius).sort((a,b)=>a.distance-b.distance||a.id.localeCompare(b.id)));
  }
  function findNearbyStools(x,z,radius=8) {
    if(![x,z,radius].every(Number.isFinite)||radius<0)return Object.freeze([]);
    return Object.freeze(getStoolAnchors().map(stool=>Object.freeze({...stool,distance:Math.hypot(stool.x-x,stool.z-z)}))
      .filter(stool=>stool.distance<=radius).sort((a,b)=>a.distance-b.distance||a.id.localeCompare(b.id)));
  }
  return {
    setGlow(value){signGlow.value=value;},
    forChunk:(entry,size)=>spots.filter(spot=>Math.floor(spot.x/size)===entry.ix&&Math.floor(spot.z/size)===entry.iz),
    mountChunk,
    releaseChunk:key=>{activeStools.delete(key);return active.delete(key);},
    getStreetLifeSpots,getStoolAnchors,findNearbyStreetLife,findNearbyStools,applyBrandSlot,
    dispose(){
      if(disposed)return;
      disposed=true;active.clear();activeStools.clear();atlas?.dispose();
      material?.dispose();
      for(const value of Object.values(geometry??{}))value.dispose();
    },
  };
}
