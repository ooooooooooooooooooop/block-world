import { blendPreset } from './time-of-day.mjs';
import * as THREE from 'three';
import {curvedRoofGeometry, gablePanelGeometry, roofProfileSections} from './heritage-roofs.mjs';
import {poiObjectId} from './place-bindings.mjs';

const TIANXIN_LIGHTING = {color:0xffc477, day:0, sunset:.07, night:.23, estimated:true};
const MUSEUM_LIGHTING = {day:0,sunset:.16,night:.32};
const tianxinFinishes = new WeakMap();

function refineTianxinExterior(root, fitted = false) {
  const position = [], normal = [], color = [], lightWeight = [];
  const append = (geometry, tint, lighting = 0, litTint = tint, litWeight = lighting) => {
    const triangles = geometry.index ? geometry.toNonIndexed() : geometry;
    const shades = [new THREE.Color(tint), new THREE.Color(litTint)];
    const soffit = triangles.groups.find(g => g.materialIndex === 1);
    const p = triangles.attributes.position, n = triangles.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      const underside = soffit && i >= soffit.start && i < soffit.start + soffit.count;
      position.push(p.getX(i), p.getY(i), p.getZ(i));
      normal.push(n.getX(i), n.getY(i), n.getZ(i));
      shades[underside ? 1 : 0].toArray(color, color.length);
      lightWeight.push(underside ? litWeight : lighting);
    }
    if (triangles !== geometry) triangles.dispose();
    geometry.dispose();
  };
  const block = (x, y, z, width, height, depth, tint, lighting) =>
    append(new THREE.BoxGeometry(width, height, depth).translate(x, y + height / 2, z), tint, lighting);
  const tier = ({base, eave, ridge, u, v, lift}) => {
    const innerU = u * .54;
    const sections = roofProfileSections({halfU:u, halfV:v, innerU, gable:true, cornerLift:lift},
      eave, ridge + .55, {radialSegments:2});
    append(curvedRoofGeometry(sections, {segments:3, thickness:.15, materialFaces:true}),
      0x373d40, 0, 0x8b6448, 1);
    const shoulder = sections[2];
    for (const side of [-1, 1]) {
      append(gablePanelGeometry({along:side * innerU, halfV:shoulder.halfV,
        shoulderY:shoulder.y, ridgeY:ridge, thickness:.1}), 0x9b4030);
    }
    const halfWidth = u * .72, halfDepth = v * .70, height = eave - base;
    block(0, base, 0, halfWidth * 2 - .2, height, halfDepth * 2 - .2, 0xab7253);
    for (const sign of [-1, 1]) {
      for (const x of [-halfWidth, 0, halfWidth]) {
        block(x, base, sign * halfDepth, .21, height, .21, 0x9b4030);
      }
      block(0, base + height * .27, sign * halfDepth, halfWidth * 1.72, height * .52, .07, 0x534035, .65);
      for (const fraction of [-.66, -.33, .33, .66]) {
        block(halfWidth * fraction, base + height * .27, sign * halfDepth, .065, height * .52, .15, 0x9b4030);
      }
      block(0, base + height * .53, sign * halfDepth, halfWidth * 1.72, .08, .15, 0x9b4030);
    }
  };
  tier({base:1.4, eave:9.2, ridge:10.45, u:4, v:3.5, lift:.25});
  tier({base:10.45, eave:16.25, ridge:18.12, u:3.55, v:3.05, lift:.35});

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setAttribute('lightWeight', new THREE.Float32BufferAttribute(lightWeight, 1));
  const material = new THREE.MeshStandardMaterial({vertexColors:true, roughness:.9,
    emissive:TIANXIN_LIGHTING.color, emissiveIntensity:0});
  material.userData.tianxinLighting = TIANXIN_LIGHTING;
  material.customProgramCacheKey = () => 'tianxin-exterior-lighting-v1';
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float lightWeight;\nvarying float vLightWeight;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLightWeight = lightWeight;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vLightWeight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vLightWeight;');
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'tianxin-refined-exterior';
  // The legacy platform is centered at (-8,-7). Fit the visual in the
  // intersection of that proxy envelope and the authored local envelope.
  if (!fitted) mesh.position.set(-4, 0, -3.5);
  mesh.userData = {decorativeVisual:true, estimated:true};
  if (fitted) mesh.userData.curated = true;
  else mesh.raycast = () => {};
  for (const proxy of root.children.slice(1)) proxy.material.visible = false;
  root.add(mesh);
  root.userData.tianxinRefined = true;
  tianxinFinishes.set(root, material);
}

export function setLandmarkTime(root, mode) {
  const material = tianxinFinishes.get(root) ?? root?.userData.museumFinish;
  if (!material) return;
  const preset = root.userData.museumFinish ? MUSEUM_LIGHTING : TIANXIN_LIGHTING;
  if (typeof mode === 'object') material.emissiveIntensity = blendPreset(preset, mode);
  else if (['day', 'sunset', 'night'].includes(mode)) material.emissiveIntensity = preset[mode];
}

export function createTianxinPavilion() {
  const root = new THREE.Group();
  root.name = 'tianxin-pavilion';
  refineTianxinExterior(root,true);
  return root;
}

export const MUSEUM_POI_IDS = {'1272447370':'cs-prd-70f6972909','1272447369':'cs-prd-c348ba0aff'};

// The source rings provide plan geometry. Vertical sections and facade
// treatments are curated interpretations of the mapped buildings.
export function landmarkPrism(polygon, entry, bottom, top) {
  const shape = new THREE.Shape(polygon.map(([x,z])=>new THREE.Vector2(x-entry.originX,entry.originZ-z)));
  const geometry=new THREE.ExtrudeGeometry(shape,{depth:top-bottom,bevelEnabled:false})
    .rotateX(-Math.PI/2).translate(0,bottom,0);
  geometry.clearGroups();
  return geometry;
}

export function createMuseumExterior(building, entry, heightAt) {
  const id = String(building.id), xie = id === '1272447370';
  const polygon = building.polygon, root = new THREE.Group();
  root.name = 'museum-'+id;
  const source = {url:'https://www.openstreetmap.org/way/'+id, snapshot:'data/chunks/-6_8.json'};
  const evidence = {source,sourceKey:'way/'+id,role:'museum-exterior',estimated:true,curated:true};
  const stone = new THREE.MeshStandardMaterial({color:xie?0xc9c7bf:0xd5c4ab,roughness:.91});
  const glass = new THREE.MeshStandardMaterial({color:xie?0x796455:0x52646b,roughness:xie ? .36 : .39,
    emissive:xie?0xffcf98:0xffdfb4,emissiveIntensity:0});
  root.userData = {...evidence,museumFinish:glass};
  const {x,z}=building.baseDatum;
  const ground=Math.min(...polygon.map(([u,v])=>heightAt(u,v)),heightAt(x,z))-.25;
  const base=heightAt(x,z);
  const prism=(ring,bottom,top,material)=>{
    const mesh=new THREE.Mesh(landmarkPrism(ring,entry,bottom,top),material);
    mesh.receiveShadow=true;
    root.add(mesh);
    entry.buildings.push({id,chunkKey:entry.key,sourceKey:evidence.sourceKey,polygon:ring,minY:bottom,maxY:top,noStreetscape:true});
  };
  let spot;
  if(xie){
    const inset=polygon.map(([u,v])=>[x+(u-x)*.96,z+(v-z)*.96]);
    const recess=inset.map(([u,v])=>[x+(u-x)*.978,z+(v-z)*.978]);
    prism(inset,ground,base+4.4,stone);
    prism(recess,base+4.4,base+5.5,glass);
    prism(polygon,base+5.5,base+11,stone);
    spot={x:-5789,z:8748};
  }else{
    // The mapped footway runs between the square south wing and the round
    // north gallery. Keep an open passage beneath the overhanging gallery.
    const south=[polygon[0],[-5466.4,8621.1],polygon.at(-3),polygon.at(-2)];
    prism(south,ground,base+7.6,stone);
    const cx=-5499.2,cz=8639.8,radius=34.6;
    const ring=Array.from({length:48},(_,i)=>[cx+radius*Math.cos(i*Math.PI/24),cz+radius*Math.sin(i*Math.PI/24)]);
    prism(ring,44.5,45.2,stone);
    prism(ring,45.2,50.8,glass);
    prism(ring,50.8,51.5,stone);
    for(const [u,v] of [[-5520,8646],[-5478,8646],[-5499,8664]]){
      const column=[[u-.7,v-.7],[u+.7,v-.7],[u+.7,v+.7],[u-.7,v+.7]];
      prism(column,heightAt(u,v)-.2,44.5,stone);
    }
    spot={x:-5563.53,z:8613.13};
  }
  entry.surfaceEvidence.push({...evidence,footprint:polygon});
  return {root,spot,evidence};
}

const box = (group, material, x, y, z, sx, sy, sz) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), material);
  mesh.position.set(x, y + sy / 2, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
};

function makeMaterials() {
  return {
    stone: new THREE.MeshStandardMaterial({ color: 0x8a8174, roughness: 0.94 }),
    red: new THREE.MeshStandardMaterial({ color: 0x9b4030, roughness: 0.88 }),
    roof: new THREE.MeshStandardMaterial({ color: 0x373d40, roughness: 0.9 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xc99b49, roughness: 0.82 }),
    wall: new THREE.MeshStandardMaterial({ color: 0xd0b58a, roughness: 0.95 }),
    artA: new THREE.MeshStandardMaterial({ color: 0x3d6974, roughness: 0.85 }),
    artB: new THREE.MeshStandardMaterial({ color: 0xb49a65, roughness: 0.85 }),
  };
}

export function classifyLandmark(poi) {
  const model = String(poi?.model ?? '').toLowerCase();
  const text = `${poi?.name ?? ''} ${poi?.category ?? ''}`;
  const identity = poi && poiObjectId(poi);
  if (poi?.id === 'cs-prd-e4f8ac08be' || identity === 'osm:way/1220125977') return null;
  if (identity === 'osm:way/481120086') return 'tianxin-ge';
  if (model.includes('dufu') || text.includes('杜甫江阁')) return 'dufu-jiangge';
  if (model.includes('art') || /艺术建筑|美术馆|艺术中心/.test(text)) return 'art-architecture';
  if (model.includes('ancient') || /古建|寺|书院|祠|殿|阁|楼/.test(text)) return 'ancient-architecture';
  return null;
}

/** Build an explicitly unverified blockout for a POI with a confirmed world position. */
export function createLandmark(poi, {time = 'day', refineTianxin = false} = {}) {
  const p = poi?.world;
  const kind = classifyLandmark(poi);
  if (!kind || !p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.z))) return null;
  const group = new THREE.Group();
  group.name = `landmark-${poi.id ?? kind}`;
  group.position.set(Number(p.x), Number(p.y) || 0, Number(p.z));
  group.userData = { poiId: poi.id ?? null, model: kind, verification: 'unverified-graybox', sourceIds: poi.sourceIds ?? [] };
  const m = makeMaterials();

  if (kind === 'tianxin-ge') {
    box(group, m.stone, -8, 0, -7, 16, 1.4, 14);
    box(group, m.red, -5.2, 1.4, -4.5, 10.4, 7.8, 9);
    box(group, m.roof, -7.6, 9.2, -6.6, 15.2, 1.25, 13.2);
    box(group, m.red, -4.4, 10.45, -3.8, 8.8, 5.8, 7.6);
    box(group, m.roof, -6.8, 16.25, -5.9, 13.6, 1.2, 11.8);
    box(group, m.gold, -0.45, 17.45, -0.45, 0.9, 1.5, 0.9);
    if (refineTianxin && poi.id === 'cs-a-2025-0022' && poiObjectId(poi) === 'osm:way/481120086') {
      refineTianxinExterior(group);
      setLandmarkTime(group, time);
    }
  } else if (kind === 'dufu-jiangge') {
    box(group, m.stone, -7, 0, -6, 14, 1.2, 12);
    for (let floor = 0; floor < 4; floor++) {
      const y = 1.2 + floor * 4.2;
      const width = 8.6 - floor * 0.35;
      box(group, m.red, -width / 2, y, -width / 2, width, 3.05, width);
      box(group, m.roof, -(width + 2.7) / 2, y + 3.05, -(width + 2.7) / 2, width + 2.7, 0.95, width + 2.7);
    }
    box(group, m.gold, -0.35, 18.6, -0.35, 0.7, 1.6, 0.7);
  } else if (kind === 'ancient-architecture') {
    box(group, m.stone, -9, 0, -7, 18, 1, 14);
    box(group, m.wall, -7, 1, -4.5, 14, 4.8, 9);
    box(group, m.red, -2.4, 1, -4.55, 4.8, 4.8, 0.35);
    box(group, m.roof, -9, 5.8, -6.5, 18, 1.2, 13);
    box(group, m.gold, -1, 2.2, -4.78, 2, 1.4, 0.28);
  } else {
    box(group, m.stone, -8, 0, -7, 16, 0.8, 14);
    box(group, m.artA, -7, 0.8, -5, 5, 9, 9);
    box(group, m.artB, 1.2, 0.8, -4.2, 5.8, 5.5, 8.4);
    box(group, m.wall, -2, 0.8, 3.7, 8.5, 3.1, 2.2);
  }
  return group;
}
