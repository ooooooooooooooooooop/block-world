import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import * as THREE from 'three';
import {createCityContext,loadCityPack} from '../src/city-context.mjs';
import {
 createStreetCornerBatches,
 demoStreetCorners,
 evaluateStreetFurnitureNightGlow,
 furnitureEmitters,
 furnitureParts,
 FURNITURE_LIGHT_PROFILE,
 FURNITURE_PROFILES,
 FURNITURE_VARIANTS,
 STREET_FURNITURE_DAYLIGHT_PALETTE,
} from '../src/street-furniture.mjs';

function assertValidNightGlow(sample, label='sample'){
 assert.equal(typeof sample,'object',label);
 for(const key of ['lampGlow','shelterPanelGlow','bollardGlow']){
  assert.equal(typeof sample[key],'number',`${label}.${key} type`);
  assert.ok(Number.isFinite(sample[key]),`${label}.${key} finite`);
  assert.ok(sample[key]>=0&&sample[key]<=1,`${label}.${key} clamped [0,1]: ${sample[key]}`);
 }
 assert.ok(Number.isInteger(sample.amberTintHex),`${label}.amberTintHex integer`);
 assert.ok(sample.amberTintHex>=0&&sample.amberTintHex<=0xffffff,`${label}.amberTintHex 24-bit`);
}

function assertWarmAmber(hex, label='amberTintHex'){
 const r=(hex>>16)&0xff,g=(hex>>8)&0xff,b=hex&0xff;
 assert.ok(r>=0xe0&&r>g&&g>b,`${label} should be warm amber, got #${hex.toString(16).padStart(6,'0')}`);
}

test('daytime (8.0h-17.0h including 12.0h) stays strictly zero for crisp daylight look',()=>{
 for(const hour of [8.0,9.5,12.0,14.25,17.0]){
  for(const weather of ['clear','rain','storm','fog','mist']){
   const sample=evaluateStreetFurnitureNightGlow(hour,weather);
   assertValidNightGlow(sample,`day-${hour}-${weather}`);
   assert.equal(sample.lampGlow,0,`hour=${hour} weather=${weather} lampGlow`);
   assert.equal(sample.shelterPanelGlow,0,`hour=${hour} weather=${weather} shelterPanelGlow`);
   assert.equal(sample.bollardGlow,0,`hour=${hour} weather=${weather} bollardGlow`);
   assert.equal(sample.amberTintHex,FURNITURE_LIGHT_PROFILE.color);
  }
 }
});

test('dusk transition (17.8h-18.5h) softly ramps up into 19.05h blue hour and 20.0h-23.5h night',()=>{
 const samples=[17.0,17.8,18.2,18.5,19.05,20.0,21.5,23.5].map(hour=>({
  hour,
  glow:evaluateStreetFurnitureNightGlow(hour,'clear'),
 }));
 for(const {hour,glow} of samples)assertValidNightGlow(glow,`h=${hour}`);

 const byHour=Object.fromEntries(samples.map(({hour,glow})=>[hour,glow]));
 for(const key of ['lampGlow','shelterPanelGlow','bollardGlow']){
  assert.equal(byHour[17.0][key],0);
  assert.ok(byHour[17.8][key]>0&&byHour[17.8][key]<0.25,`17.8h ${key} soft start`);
  assert.ok(byHour[17.8][key]<byHour[18.2][key],`17.8h < 18.2h ${key}`);
  assert.ok(byHour[18.2][key]<byHour[18.5][key],`18.2h < 18.5h ${key}`);
  assert.ok(byHour[18.5][key]<byHour[19.05][key],`18.5h < 19.05h ${key}`);
  assert.ok(byHour[19.05][key]>0.70,`19.05h blue hour ${key} rich glow`);
  assert.ok(byHour[20.0][key]>=byHour[19.05][key],`20.0h >= 19.05h ${key}`);
  assert.equal(byHour[20.0][key],byHour[23.5][key],`steady night ${key}`);
 }

 // Changsha streetlamp hierarchy: overhead streetlamps lead, riverside bollards & shelter panels stay balanced
 assert.ok(byHour[21.5].lampGlow>byHour[21.5].bollardGlow);
 assert.ok(byHour[21.5].bollardGlow>byHour[21.5].shelterPanelGlow);
 assertWarmAmber(byHour[18.5].amberTintHex,'dusk');
 assertWarmAmber(byHour[19.05].amberTintHex,'blueHour');
 assertWarmAmber(byHour[21.5].amberTintHex,'night');
});

test('rain, storm, fog and mist gently attenuate night and blue-hour glow to avoid overexposure',()=>{
 for(const hour of [18.5,19.05,21.0]){
  const clear=evaluateStreetFurnitureNightGlow(hour,'clear');
  const mist=evaluateStreetFurnitureNightGlow(hour,'mist');
  const rain=evaluateStreetFurnitureNightGlow(hour,'rain');
  const fog=evaluateStreetFurnitureNightGlow(hour,'fog');
  const storm=evaluateStreetFurnitureNightGlow(hour,'storm');
  for(const [name,sample] of [['mist',mist],['rain',rain],['fog',fog],['storm',storm]]){
   assertValidNightGlow(sample,`${hour}-${name}`);
   assertWarmAmber(sample.amberTintHex,`${hour}-${name}`);
   for(const key of ['lampGlow','shelterPanelGlow','bollardGlow']){
    assert.ok(sample[key]>0&&sample[key]<clear[key],`${hour}h ${name}.${key} attenuated`);
   }
  }
  assert.ok(storm.lampGlow<rain.lampGlow&&rain.lampGlow<clear.lampGlow);
  assert.ok(fog.lampGlow<mist.lampGlow&&mist.lampGlow<clear.lampGlow);
 }
});

test('non-finite, null, undefined and wrapped hours are handled safely',()=>{
 for(const bad of [NaN,Infinity,-Infinity,null,undefined,'19.05',{}]){
  const sample=evaluateStreetFurnitureNightGlow(bad,'clear');
  assertValidNightGlow(sample,`bad=${String(bad)}`);
  assert.equal(sample.lampGlow,0);
  assert.equal(sample.shelterPanelGlow,0);
  assert.equal(sample.bollardGlow,0);
 }
 // Invalid weather falls back cleanly to clear
 assert.deepEqual(
  evaluateStreetFurnitureNightGlow(19.05,null),
  evaluateStreetFurnitureNightGlow(19.05,'clear')
 );
 // Hour wrapping & dawn fade
 const afterMidnight=evaluateStreetFurnitureNightGlow(24.5,'clear');
 const earlyMorning=evaluateStreetFurnitureNightGlow(0.5,'clear');
 assert.deepEqual(afterMidnight,earlyMorning);
 assert.ok(earlyMorning.lampGlow>0.9);
 const dawn=evaluateStreetFurnitureNightGlow(6.35,'clear');
 assert.ok(dawn.lampGlow>0&&dawn.lampGlow<earlyMorning.lampGlow);
 assert.equal(evaluateStreetFurnitureNightGlow(7.2,'clear').lampGlow,0);
});

test('street corner batches apply night glow without adding draw calls, PointLight or requestAnimationFrame',async()=>{
 const sharedCatalog=JSON.parse(readFileSync(new URL('../shared-assets/catalog.json',import.meta.url),'utf8'));
 const pack=await loadCityPack(fileURLToPath(new URL('../cities/_template',import.meta.url)));
 const demo=createCityContext({...pack,sharedCatalog});
 const root=new THREE.Group();
 const batch=createStreetCornerBatches(root,demo);
 try{
  const placements=demoStreetCorners(demo);
  const [x,y,z]=demo.world.shops[0].position;
  batch.mount(demo,placements);

  batch.sync({cameraWorld:{x,y,z},quality:'high',hour:12.0,weather:'clear'});
  const windowMesh=root.getObjectByName('shared-corner-windows');
  assert.equal(root.children.length,2,'exact 2 InstancedMesh batches preserved');
  assert.ok(root.children.every(child=>child.isInstancedMesh&&!child.isPointLight));
  assert.equal(windowMesh.material.emissiveIntensity,0,'daytime emissive strictly zero');

  batch.sync({cameraWorld:{x,y,z},quality:'high',hour:19.05,weather:'clear'});
  const blueHourIntensity=windowMesh.material.emissiveIntensity;
  const blueHourTint=windowMesh.material.emissive.getHex();
  assert.ok(blueHourIntensity>1.5,'blue hour glowing');
  assertWarmAmber(blueHourTint,'window blue-hour tint');

  batch.setNightGlow(19.05,'storm');
  assert.ok(windowMesh.material.emissiveIntensity>0&&windowMesh.material.emissiveIntensity<blueHourIntensity,'storm attenuates');

  batch.setGlow({hour:21.5,weather:'rain'});
  assert.ok(windowMesh.material.emissiveIntensity>0&&windowMesh.material.emissiveIntensity<2.65);

  batch.setGlow(1);
  assert.ok(windowMesh.material.emissiveIntensity>2.5,'legacy numeric setGlow preserved');
 }finally{
  batch.dispose();
 }
 assert.equal(root.children.length,0);

 const source=readFileSync(new URL('../src/street-furniture.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(source,/new\s+(?:THREE\.)?PointLight\b|\brequestAnimationFrame\s*\(/);
});

test('furnitureEmitters supports optional night glow modulation while keeping legacy 1-arg signature intact',()=>{
 const lamp={
  id:'lamp-riverfront-1',
  kind:'lamp',
  x:10,y:0,z:-20,yaw:0,scale:1,
  dimensions:FURNITURE_PROFILES.lamp,
 };
 const legacy=furnitureEmitters(lamp);
 assert.equal(legacy.length,1);
 assert.equal(legacy[0].intensity,FURNITURE_LIGHT_PROFILE.candela);
 assert.equal(legacy[0].color,FURNITURE_LIGHT_PROFILE.color);

 const day=furnitureEmitters(lamp,{hour:12.0,weather:'clear'});
 assert.equal(day[0].intensity,0);

 const blueClear=furnitureEmitters(lamp,{hour:19.05,weather:'clear'});
 const blueRain=furnitureEmitters(lamp,{hour:19.05,weather:'rain'});
 assert.ok(blueClear[0].intensity>0&&blueClear[0].intensity<=FURNITURE_LIGHT_PROFILE.candela);
 assert.ok(blueRain[0].intensity>0&&blueRain[0].intensity<blueClear[0].intensity);
 assertWarmAmber(blueClear[0].color,'emitter blue hour');
});

function rgbOf(hex){
 return {r:(hex>>16)&0xff,g:(hex>>8)&0xff,b:hex&0xff};
}

function lumaOf(hex){
 const {r,g,b}=rgbOf(hex);
 return (0.2126*r+0.7152*g+0.0722*b)/255;
}

test('stone-seat-wall & granite railing craft warm-grey granite body, light coping cap and warm timber seating layers',()=>{
 const wallParts=furnitureParts({
  id:'wuyi-seat-wall-1',
  kind:'bench',
  variant:'stone-seat-wall',
  form:{id:'stone-seat-wall',shape:FURNITURE_VARIANTS['stone-seat-wall']},
  dimensions:{...FURNITURE_PROFILES.bench,...FURNITURE_VARIANTS['stone-seat-wall'].dimensions,length:2.5},
  scale:1,
 });
 assert.ok(wallParts.length>=15,'multi-layer granite seat wall');
 const groundedBodies=wallParts.filter(p=>p.grounded&&p.role==='stone');
 const copingCaps=wallParts.filter(p=>!p.grounded&&p.role==='stone'&&p.tint===STREET_FURNITURE_DAYLIGHT_PALETTE.graniteCoping);
 const woodInlays=wallParts.filter(p=>p.role==='wood');
 assert.ok(groundedBodies.length>=5);
 assert.equal(copingCaps.length,groundedBodies.length,'every panel has a light granite coping slab');
 assert.ok(woodInlays.length>=groundedBodies.length*2,'warm timber seat inlays on coping');
 assert.ok(lumaOf(STREET_FURNITURE_DAYLIGHT_PALETTE.graniteCoping)>lumaOf(STREET_FURNITURE_DAYLIGHT_PALETTE.graniteBody)+0.12);
 // Coping & wood inlays stay flush at seatHeight (0.45m)
 for(const p of [...copingCaps,...woodInlays]){
  assert.ok(p.position[1]+p.size[1]/2<=0.45+1e-6);
 }

 const railingParts=furnitureParts({
  id:'wuyi-railing-1',
  kind:'railing',
  dimensions:FURNITURE_PROFILES['stone-post-timber-railing'],
  scale:1,
 });
 assert.ok(railingParts.filter(p=>p.role==='stone'&&p.tint===STREET_FURNITURE_DAYLIGHT_PALETTE.graniteBody&&p.grounded).length===3);
 assert.ok(railingParts.filter(p=>p.role==='stone'&&p.tint===STREET_FURNITURE_DAYLIGHT_PALETTE.graniteCoping).length===3);
 assert.ok(railingParts.some(p=>p.role==='metal'&&p.tint===STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteFrame));
 assert.ok(railingParts.some(p=>p.role==='wood'&&p.tint===STREET_FURNITURE_DAYLIGHT_PALETTE.woodWarm));
});

test('bus-shelter & waste-bin daylight palette uses deep graphite frames, airy canopy glass and clean signage without dead black',()=>{
 const shelterParts=furnitureParts({
  id:'wuyi-shelter-1',
  kind:'bus-shelter',
  dimensions:FURNITURE_PROFILES['bus-shelter-standard'],
  scale:1,
 });
 const post=shelterParts.find(p=>p.partLabel==='rear-post');
 const glass=shelterParts.find(p=>p.partLabel==='windscreen-glass');
 const signPanel=shelterParts.find(p=>p.partLabel==='lightbox-panel');
 const routeCard=shelterParts.find(p=>p.partLabel==='route-slot-card');
 const slat=shelterParts.find(p=>p.partLabel==='bench-slat');
 assert.equal(post.tint,STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteFrame);
 assert.equal(glass.tint,STREET_FURNITURE_DAYLIGHT_PALETTE.canopyGlass);
 assert.equal(signPanel.tint,STREET_FURNITURE_DAYLIGHT_PALETTE.signCleanWhite);
 assert.equal(routeCard.tint,STREET_FURNITURE_DAYLIGHT_PALETTE.signTransitBlue);
 assert.equal(slat.tint,STREET_FURNITURE_DAYLIGHT_PALETTE.woodWarm);
 // Subtle blue-cool cast on graphite & airy glass
 const glassRgb=rgbOf(glass.tint);
 assert.ok(glassRgb.b>glassRgb.r&&lumaOf(glass.tint)>0.72,'soft translucent daylight glass tint');
 assert.ok(shelterParts.every(p=>lumaOf(p.tint)>=0.15),'no pure black plastic parts on bus shelter');

 const binParts=furnitureParts({
  id:'wuyi-bin-1',
  kind:'waste-bin',
  dimensions:FURNITURE_PROFILES['sorting-bin-quad'],
  scale:1,
 });
 const base=binParts.find(p=>p.partLabel==='sorting-base');
 const label=binParts.find(p=>p.partLabel==='bin-label-recyclable');
 assert.equal(base.tint,STREET_FURNITURE_DAYLIGHT_PALETTE.graphiteFrame);
 assert.equal(label.tint,STREET_FURNITURE_DAYLIGHT_PALETTE.signCleanWhite);
 assert.ok(binParts.every(p=>lumaOf(p.tint)>=0.15),'no dead-black recesses on waste sorting bin');
});
