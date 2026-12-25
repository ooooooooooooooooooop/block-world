import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import {prepareRoadSection} from '../src/road-sections.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createStreetLife,resolveSignColors,streetLifeFootprint,streetLifePlacement,streetLifeStoolAnchors} from '../src/street-life.mjs';
import {createWorld,disposeTree,sampleBaseTerrain} from '../src/world.mjs';
import {COURT_PORTALS} from '../src/wuyi-place.mjs';
import {addEyeLevelStreetscape} from '../src/eye-level-streetscape.mjs';

const read=path=>JSON.parse(readFileSync(new URL('../data/'+path,import.meta.url),'utf8'));
const catalog=read('street-life.json');
const manifest=read('world-manifest.json');
const publicAreas=read('public-areas.json');
const spotKey=({x,z})=>Math.floor(x/manifest.chunkSize)+'_'+Math.floor(z/manifest.chunkSize);
const chunks=Object.fromEntries([...new Set(catalog.spots.map(spotKey))].map(key=>[key,read(manifest.chunks[key].slice(5))]));

test('estimated street life preserves legacy spots and covers the expanded districts and river interactions',()=>{
  const ids=catalog.spots.map(spot=>spot.id);
  assert.deepEqual(ids.slice(0,10),[
    'wuyi-tea','wuyi-dock','jiefang-neon','jiefang-dock','taiping-tofu','taiping-noodles',
    'taiping-dock','dufu-bench','dufu-fishing','dufu-dock',
  ]);
  assert.equal(new Set(ids).size,ids.length);
  const counts={};
  for(const spot of catalog.spots){
    for(const field of ['id','kind','district','label','surface'])
      assert.ok(typeof spot[field]==='string'&&spot[field].trim(),field);
    for(const field of ['x','z','yaw','width','depth'])
      assert.ok(Number.isFinite(spot[field]),spot.id+' '+field);
    assert.ok(spot.width>0&&spot.depth>0,spot.id);
    assert.equal(spot.estimated,true);
    assert.equal(spot.source,'curated-street-life-estimate');
    assert.ok(spot.evidenceNote.length>=15);
    assert.ok(!('gps' in spot||'lat' in spot||'lon' in spot));
    counts[spot.kind]=(counts[spot.kind]??0)+1;
  }
  assert.deepEqual(counts,{tea:5,tofu:3,noodles:2,neon:1,river:11,'scooter-dock':10,'bike-dock':10});
  assert.deepEqual(catalog.spots.filter(s=>s.kind==='river').map(s=>s.interactionKind).sort(),[
    'river-bench','river-bench','river-bench','river-bench','river-bench','river-bench','river-bench','river-bench',
    'river-fishing','river-fishing','river-fishing',
  ]);
  const docks=catalog.spots.filter(s=>s.kind==='scooter-dock');
  assert.equal(new Set(docks.map(s=>s.district)).size,docks.length);
  assert.equal(new Set(docks.map(s=>s.glbSlot)).size,docks.length);
  assert.ok(docks.every(s=>s.interactionKind==='scooter-dock'&&s.glbSlot));
});

function loadedSurface(key){
  const data=chunks[key],areas=publicAreas.chunks[key]??[];
  const entry={originX:data.ix*manifest.chunkSize,originZ:data.iz*manifest.chunkSize,terrain:data.terrain};
  const roads=data.roads.filter(r=>!areas.some(a=>a.id===r.id)).map(r=>prepareRoadSection({
    ...r,points:r.points.map(([x,y,z])=>({x,y,z})),groundConforming:r.elevationMode==='ground',
  },entry));
  return {roads,areas,water:data.water,heightAt:(x,z)=>sampleBaseTerrain(entry,x,z)};
}

test('all real-data footprints fit pavement away from road and protected paths',()=>{
  const surfaces=new Map(Object.keys(chunks).map(key=>[key,loadedSurface(key)]));
  for(const spot of catalog.spots){
    const key=spotKey(spot),surface=surfaces.get(key);
    assert.ok(Number.isFinite(streetLifePlacement(spot,surface)),spot.id);
    for(const portal of COURT_PORTALS){
      const corners=streetLifeFootprint(spot);
      assert.ok(corners.every(([x,z])=>Math.hypot(portal.x-x,portal.z-z)>10),spot.id+' near '+portal.id);
      const shift={...spot,x:portal.x,z:portal.z};
      assert.equal(streetLifePlacement(shift,{roads:[],areas:[],water:[],heightAt:()=>50}),null);
    }
  }
  const neon=catalog.spots.find(s=>s.kind==='neon');
  const {roads,...surface}=surfaces.get(spotKey(neon));
  const host=roads.find(r=>r.id==='184960666');
  const cuttingRoad=prepareRoadSection({
    id:'cut',kind:'secondary',width:7,points:[{x:neon.x-6,y:50,z:neon.z},{x:neon.x+6,y:50,z:neon.z}],
  });
  assert.equal(streetLifePlacement(neon,{...surface,roads:[host,cuttingRoad]}),null);
  assert.equal(streetLifePlacement(neon,{...surface,roads:[host],paths:[{
    width:2,points:[{x:neon.x-6,z:neon.z},{x:neon.x+6,z:neon.z}],
  }]}),null);
});

function drawingCanvas(){
  const labels=[],images=[];
  const ctx={
    fillRect(){},strokeRect(){},fillText(label){labels.push(label);},drawImage(image){images.push(image);},
  };
  return {labels,images,getContext:()=>ctx};
}

test('food stalls share a .92 m counter and 2.30 m canopy, with steam above the cooker',()=>{
  for(const source of catalog.spots.filter(spot=>['tea','tofu','noodles'].includes(spot.kind))){
    const spot={...source,x:0,z:0,yaw:0};
    const kit=createStreetLife({...catalog,spots:[spot]},{createCanvas:drawingCanvas});
    const root=kit.mountChunk({key:'scale',originX:0,originZ:0,group:new THREE.Group()},[{spot,y:10}]);
    const {position}=root.children.find(o=>o.isMesh).geometry.attributes;
    const levels=Array.from({length:position.count},(_,i)=>position.getY(i)-10);
    for(const value of [0,.92,2.30])assert.ok(levels.some(y=>Math.abs(y-value)<1e-5),spot.kind);
    const steam=root.getObjectByName(spot.id+':steam');
    if(steam)assert.ok(Math.abs(steam.position.y-11.28)<1e-5);
    kit.dispose();
  }
});

test('municipal pole heights follow the road class and cantilever heads clear 5.5 m',()=>{
  const entry={key:'scale',originX:0,originZ:0,terrain:{size:240}};
  const point=(x,z)=>({x,y:0,z});
  const road=(id,kind,width,a,b,nativeNodeIds)=>prepareRoadSection({
    id,kind,width,sourceTags:{sidewalk:'both','sidewalk:width':'2.4'},points:[a,b],nativeNodeIds,
  },entry);
  entry.roads=[
    road('main','primary',13,point(15,90),point(210,90),['a','junction']),
    road('cross','secondary',9,point(210,24),point(210,90),['b','junction']),
    road('small','residential',6,point(30,155),point(210,155),['c','d']),
    road('other','secondary',14,point(14,205),point(215,205),['e','f']),
  ];
  const accents=[];
  const {props,signals}=addEyeLevelStreetscape(entry,{accents,heightAt:()=>0,clear:()=>true,
    reserved:(x,z,y,r,h)=>x<55&&h>7});
  for(const [kind,height] of [['streetlamp-primary',10],['streetlamp-secondary',8]]){
    const p=props.find(prop=>prop.kind===kind);
    assert.ok(p,kind);
    assert.ok(accents.some(a=>a.x===p.x&&a.z===p.z&&a.y+a.sy/2===height));
  }
  const shelter=props.find(p=>p.kind==='shelter');
  assert.ok(shelter);
  const roof=accents.find(a=>a.x===shelter.x&&a.z===shelter.z&&a.sy===.10&&a.sz>1.5);
  assert.ok(roof.y-roof.sy/2>=2.5&&roof.sx>=3.2&&roof.sz>=1.5);
  assert.ok(signals.length&&signals.every(s=>s.clearance>=5.5));
  for(const signal of signals){
    const lampHead=accents.find(a=>a.sx===.29&&a.sy===.70&&Math.hypot(a.x-signal.x,a.z-signal.z)<2.65);
    assert.ok(lampHead.y-lampHead.sy/2>=signal.clearance);
  }
});

test('merged street props and emissive panels use no new lights and hot-swap one atlas tile',()=>{
  const canvas=drawingCanvas(),kit=createStreetLife(catalog,{createCanvas:()=>canvas});
  const surfaceTypes=new Set();
  const batches=[];
  for(const [key,{ix,iz}] of Object.entries(chunks)){
    const surface=loadedSurface(key);
    const placements=catalog.spots.filter(spot=>spotKey(spot)===key).map(spot=>({
      spot,y:streetLifePlacement(spot,surface),surface,
    }));
    const entry={key,originX:ix*manifest.chunkSize,originZ:iz*manifest.chunkSize,group:new THREE.Group()};
    const root=kit.mountChunk(entry,placements),meshes=[];
    root.traverse(object=>{
      assert.ok(!object.isPointLight,key);
      if(object.isMesh)meshes.push(object);
    });
    assert.equal(meshes.length,1,key);
    const [panel]=meshes;
    const triangles=panel.geometry.index.count/3;
    assert.ok(triangles>0&&triangles<=4500,key+': '+triangles+' triangles');
    const finish=panel.geometry.getAttribute('surfaceFinish');
    assert.equal(finish.count,panel.geometry.getAttribute('position').count,key);
    for(let i=0;i<finish.count;i++){
      const emission=finish.getX(i);
      surfaceTypes.add(emission===0?'solid':finish.getW(i)===.5?'glow':'sign');
    }
    assert.equal(panel.material.emissiveMap,panel.material.map,key);
    batches.push({key,root,panel});
  }
  assert.deepEqual(surfaceTypes,new Set(['solid','glow','sign']));
  assert.ok(batches.some(({root})=>root.getObjectByName('dufu-scooters')?.isGroup));
  assert.ok(batches.some(({root})=>root.getObjectByName('taiping-tofu:steam')?.userData.effectAnchor==='steam'));
  assert.ok(canvas.labels.includes('湘韵茶铺'));
  const atlas=batches[0].panel.material.map,version=atlas.version,image={width:8,height:8};
  assert.ok(batches.every(({panel})=>panel.material.map===atlas));
  assert.equal(kit.applyBrandSlot('xiangyun-tea',{label:'湘风',texture:image}),true);
  assert.deepEqual(canvas.images,[image]);
  assert.equal(canvas.labels.at(-1),'湘风');
  assert.equal(atlas.version,version+1);
  assert.equal(kit.applyBrandSlot('xiangyun-tea',{label:null,texture:null}),true);
  assert.equal(canvas.labels.at(-1),'湘韵茶铺');
  assert.equal(kit.applyBrandSlot('missing',{label:'未知'}),false);
  assert.throws(()=>{kit.getStreetLifeSpots()[0].x=1;},TypeError);
  const tea=catalog.spots.find(spot=>spot.id==='wuyi-tea');
  assert.deepEqual(kit.findNearbyStreetLife(tea.x,tea.z,1).map(s=>s.id),['wuyi-tea']);
  let atlasDisposals=0,chunkGeometryDisposals=0;
  atlas.addEventListener('dispose',()=>atlasDisposals++);
  for(const {key,root,panel} of batches){
    panel.geometry.addEventListener('dispose',()=>chunkGeometryDisposals++);
    kit.releaseChunk(key);disposeTree(root);
  }
  assert.deepEqual(kit.getStreetLifeSpots(),[]);
  assert.equal(atlasDisposals,0);
  assert.equal(chunkGeometryDisposals,batches.length);
  kit.dispose();
  assert.equal(atlasDisposals,1);
  assert.equal(chunkGeometryDisposals,batches.length);
});

test('the world loads and exposes the street props on the production chunk geometry',async t=>{
  const gradient={addColorStop(){}};
  const drawing=new Proxy({}, {get:(object,key)=>object[key]??(()=>gradient)});
  const documentBefore=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{globalThis.document=documentBefore;});
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  const rendererFactory=()=>({
    shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    info:{render:{calls:0,triangles:0}},getContext:()=>({getParameter:()=>null,getExtension:()=>null}),
    render(){},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
  });
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})});
  const {buildingExteriors,...runtimeManifest}=manifest;
  const areaDocument={...publicAreas,chunks:Object.fromEntries(Object.keys(chunks).filter(key=>publicAreas.chunks[key]).map(key=>[key,publicAreas.chunks[key]]))};
  areaDocument.areaIds=[...new Set(Object.values(areaDocument.chunks).flat().map(a=>a.id))];
  const environmentObjects=read('environment-objects.json');
  environmentObjects.activeChunkKeys=Object.keys(chunks).sort();
  environmentObjects.objects=environmentObjects.objects.filter(row=>chunks[row.chunkKey]);
  environmentObjects.byChunk=Object.fromEntries(Object.entries(environmentObjects.byChunk).filter(([key])=>chunks[key]));
  for(const kind of ['tree','bench','lamp','guidepost'])
    environmentObjects.counts[kind]=environmentObjects.objects.filter(row=>row.kind===kind).length;
  const world=await createWorld({
    canvas,manifest:{...runtimeManifest,chunks,start:{x:-2767,z:-25}},rendererFactory,sourceModelFactory,
    buildingSourceSha256:publicAreas.sourceSha256,publicAreas:areaDocument,environmentObjects,streetLifeCatalog:catalog,
    onNotice:(message,details)=>{if(details?.code==='chunk-error')console.error(message);},
  });
  t.after(world.dispose);
  for(const key of Object.keys(chunks)){
    if(world.getStreetLifeSpots().some(spot=>spotKey(spot)===key))continue;
    const spot=catalog.spots.find(item=>spotKey(item)===key);
    await world.restore({x:spot.x,z:spot.z});
  }
  assert.deepEqual(world.getStreetLifeSpots().map(s=>s.id).sort(),catalog.spots.map(s=>s.id).sort());
  const colliders=world.debug.getSceneEvidence().furniture.filter(item=>item.kind==='street-life');
  const stalls=world.getStreetLifeSpots().filter(spot=>['tea','tofu','noodles'].includes(spot.kind));
  const kit=createStreetLife(catalog,{createCanvas:drawingCanvas});
  t.after(()=>kit.dispose());
  for(const spot of stalls){
    const collider=colliders.find(item=>item.id===spot.id);
    assert.ok(collider,spot.id);
    const entry={key:spot.id,originX:spot.x,originZ:spot.z,group:new THREE.Group()};
    const root=kit.mountChunk(entry,[{spot,y:0}]);
    t.after(()=>disposeTree(root));
    const bounds=new THREE.Box3().setFromObject(root,true);
    assert.ok(Math.abs(collider.maxY-spot.y-bounds.max.y)<1e-6,spot.id);
  }
  assert.equal(world.applyBrandSlot('xiangyun-tea',{label:'新招牌'}),true);
});

test('plastic stools reuse stall batches on checked pavement offsets, avoid corridors, and clear on chunk release',()=>{
  const surfaces=new Map(Object.keys(chunks).map(key=>[key,loadedSurface(key)]));
  const stallSpots=catalog.spots.filter(spot=>['tea','tofu','noodles'].includes(spot.kind));
  const kit=createStreetLife(catalog,{createCanvas:drawingCanvas});
  const placements=[];
  for(const spot of stallSpots){
    const surface=surfaces.get(spotKey(spot));
    const y=streetLifePlacement(spot,surface);
    assert.ok(Number.isFinite(y),spot.id);
    const stools=streetLifeStoolAnchors(spot,surface,y);
    assert.ok(stools.length>=1&&stools.length<=2,spot.id);
    for(const stool of stools){
      assert.equal(stool.kind,'plastic-stool');
      assert.equal(stool.estimated,true);
      assert.ok(!('gps' in stool||'lat' in stool||'lon' in stool));
      // Stool must pass the same pavement/corridor check as streetLifePlacement
      const recheck=streetLifePlacement({...spot,x:stool.x,z:stool.z,width:.38,depth:.38},surface);
      assert.ok(Number.isFinite(recheck),stool.id);
    }
    // Cutting road across stool offsets blocks stool placement
    const cuttingRoad=prepareRoadSection({
      id:'cut-stool',kind:'secondary',width:7,points:[{x:spot.x-6,y,z:spot.z},{x:spot.x+6,y,z:spot.z}],
    });
    assert.deepEqual(streetLifeStoolAnchors(spot,{...surface,roads:[...surface.roads,cuttingRoad]},y),[]);
    placements.push({spot,y,stools});
  }

  const entry={key:'stool-chunk',originX:-3072,originZ:0,group:new THREE.Group()};
  const root=kit.mountChunk(entry,placements);
  const meshes=[];
  let pointLights=0;
  root.traverse(object=>{
    if(object.isPointLight)pointLights++;
    if(object.isMesh)meshes.push(object);
  });
  assert.equal(pointLights,0);
  assert.equal(meshes.length,1);
  assert.ok(kit.getStoolAnchors().length>=stallSpots.length);
  const firstStool=kit.getStoolAnchors()[0];
  assert.ok(root.getObjectByName(firstStool.id)?.userData.seatAnchor);
  assert.equal(kit.findNearbyStools(firstStool.x,firstStool.z,1)[0].id,firstStool.id);

  kit.releaseChunk(entry.key);
  disposeTree(root);
  assert.deepEqual(kit.getStoolAnchors(),[]);
  kit.dispose();
});

test('WP-01 signs use drawFittedText without horizontal squishing, enable mipmaps+anisotropy, emit double-sided mirrored quads, and apply district palettes',()=>{
  const calls=[];
  const canvasFactory=()=>{
    const ctx={
      font:'',
      fillStyle:'',
      strokeStyle:'',
      lineWidth:1,
      textAlign:'',
      textBaseline:'',
      fillRect(){},
      strokeRect(){},
      drawImage(){},
      measureText(str){
        const m=/([0-9.]+)px/.exec(String(this.font));
        const px=m?Number(m[1]):16;
        let width=0;
        for(const ch of String(str))width+=ch.codePointAt(0)>=0x2e80?px:px*0.6;
        return {width};
      },
      fillText(label,x,y,maxWidth){
        const m=/([0-9.]+)px/.exec(String(this.font));
        calls.push({label,font:this.font,size:m?Number(m[1]):NaN,x,y,maxWidth,fillStyle:this.fillStyle});
      },
    };
    const canvas={width:0,height:0,getContext:()=>ctx};
    ctx.canvas=canvas;
    return canvas;
  };

  const kit=createStreetLife(catalog,{createCanvas:canvasFactory});
  const entry={key:'wp01-all',originX:0,originZ:0,group:new THREE.Group()};
  const signSpots=catalog.spots.filter(s=>['tea','tofu','noodles','neon'].includes(s.kind));
  const root=kit.mountChunk(entry,signSpots.map(spot=>({spot,y:0,stools:[]})));
  const mesh=root.children.find(o=>o.isMesh);
  const atlas=mesh.material.map;

  // 1. Mipmaps + anisotropy >= 4
  assert.equal(atlas.generateMipmaps,true);
  assert.equal(atlas.minFilter,THREE.LinearMipmapLinearFilter);
  assert.equal(atlas.magFilter,THREE.LinearFilter);
  assert.ok(atlas.anisotropy>=4,`anisotropy ${atlas.anisotropy} < 4`);

  // 2. drawFittedText adaptive sizing without maxWidth horizontal squishing or hardcoded Microsoft YaHei
  assert.equal(calls.length,13,'10 stalls + 3 neon rows = 13 sign labels');
  for(const call of calls){
    assert.equal(call.maxWidth,undefined,`label "${call.label}" must not pass maxWidth to fillText`);
    assert.doesNotMatch(call.font,/Microsoft YaHei/,`label "${call.label}" must use typography font stack`);
    assert.ok(Number.isFinite(call.size)&&call.size>0,call.label);
  }
  const shortCall=calls.find(c=>c.label==='解放西');
  const longCall=calls.find(c=>c.label==='橘洲暴打柠·洲上店');
  const midLongCall=calls.find(c=>c.label==='黄兴街热炸豆腐');
  assert.ok(shortCall&&longCall&&midLongCall);
  assert.ok(longCall.size<shortCall.size,`9-char label (${longCall.size}px) should scale smaller than 3-char label (${shortCall.size}px)`);
  assert.ok(midLongCall.size<shortCall.size,`7-char label (${midLongCall.size}px) should scale smaller than 3-char label (${shortCall.size}px)`);

  // 3. District palettes distinguish at least 3 groups across Changsha districts
  const teaPalettes=new Set(
    catalog.spots.filter(s=>s.kind==='tea').map(s=>resolveSignColors(s).join('|')),
  );
  assert.ok(teaPalettes.size>=4,`expected >=4 distinct tea district palettes, got ${teaPalettes.size}`);
  const allDistrictPalettes=new Set(signSpots.map(s=>resolveSignColors(s).join('|')));
  assert.ok(allDistrictPalettes.size>=6,`expected >=6 distinct district sign palettes, got ${allDistrictPalettes.size}`);
  assert.deepEqual(resolveSignColors({district:'未知片区',kind:'tofu'}),['#af2927','#ffe47e']);

  // 4. Double-sided sign geometry: front + back mirrored UV, opposite normals, +26 triangles city-wide
  const singleSpot={...catalog.spots.find(s=>s.id==='wuyi-tea'),x:0,z:0,yaw:0};
  const singleKit=createStreetLife({...catalog,spots:[singleSpot]},{createCanvas:canvasFactory});
  const singleEntry={key:'wp01-single',originX:0,originZ:0,group:new THREE.Group()};
  const singleRoot=singleKit.mountChunk(singleEntry,[{spot:singleSpot,y:0,stools:[]}]);
  const singleGeom=singleRoot.children.find(o=>o.isMesh).geometry;
  const finish=singleGeom.getAttribute('surfaceFinish');
  const pos=singleGeom.getAttribute('position');
  const norm=singleGeom.getAttribute('normal');
  const uv=singleGeom.getAttribute('uv');
  const signVerts=[];
  for(let i=0;i<finish.count;i++){
    if(Math.abs(finish.getX(i)-0.92)<1e-4&&Math.abs(finish.getW(i)-0.85)<1e-4)signVerts.push(i);
  }
  assert.equal(signVerts.length,8,'single stall sign emits 4 front + 4 back vertices');
  const front=signVerts.slice(0,4),back=signVerts.slice(4,8);
  // Front normal +Z, back normal -Z, and back sits behind front
  for(const i of front)assert.ok(norm.getZ(i)>0.99);
  for(const i of back)assert.ok(norm.getZ(i)<-0.99);
  assert.ok(pos.getZ(back[0])<pos.getZ(front[0]),'back sign sits behind front sign');
  // Front text reads left-to-right: smaller X has smaller U
  assert.ok(pos.getX(front[0])<pos.getX(front[1])&&uv.getX(front[0])<uv.getX(front[1]));
  // Back text reads left-to-right from behind (UV mirrored in X): larger X has smaller U
  assert.ok(pos.getX(back[0])>pos.getX(back[1])&&uv.getX(back[0])<uv.getX(back[1]));

  // Verify -4_0 chunk and all production chunks stay within <= 4500 triangles and 0 PointLight
  const prodKit=createStreetLife(catalog,{createCanvas:canvasFactory});
  let totalSignVerts=0;
  for(const [key,{ix,iz}] of Object.entries(chunks)){
    const surface=loadedSurface(key);
    const placements=catalog.spots.filter(spot=>spotKey(spot)===key).map(spot=>({
      spot,y:streetLifePlacement(spot,surface),surface,
    }));
    const chunkEntry={key,originX:ix*manifest.chunkSize,originZ:iz*manifest.chunkSize,group:new THREE.Group()};
    const chunkRoot=prodKit.mountChunk(chunkEntry,placements);
    const chunkMesh=chunkRoot.children.find(o=>o.isMesh);
    const triangles=chunkMesh.geometry.index.count/3;
    assert.ok(triangles>0&&triangles<=4500,`${key} triangles=${triangles} exceeds 4500`);
    const chunkFinish=chunkMesh.geometry.getAttribute('surfaceFinish');
    for(let i=0;i<chunkFinish.count;i++){
      const e=chunkFinish.getX(i),r=chunkFinish.getW(i);
      if((Math.abs(e-0.92)<1e-4||Math.abs(e-0.55)<1e-4)&&Math.abs(r-0.85)<1e-4)totalSignVerts++;
    }
    prodKit.releaseChunk(key);
    disposeTree(chunkRoot);
  }
  // 13 signs * 8 vertices/sign = 104 sign vertices (52 triangles = +26 over single-sided)
  assert.equal(totalSignVerts,104,'13 city signs * 8 vertices (front+back) = 104 sign vertices (+26 triangles)');

  prodKit.dispose();
  singleKit.dispose();
  disposeTree(singleRoot);
  kit.dispose();
  disposeTree(root);
});
