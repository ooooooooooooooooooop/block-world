import { blendPreset } from './time-of-day.mjs';
import * as THREE from 'three';
import {curvedRoofGeometry, gablePanelGeometry, roofProfileSections} from './heritage-roofs.mjs';
import {poiObjectId} from './place-bindings.mjs';

const TIANXIN_LIGHTING = {color:0xffc477, day:0, sunset:.07, night:.23, estimated:true};
const MUSEUM_LIGHTING = {day:0,sunset:.16,night:.32};
const tianxinFinishes = new WeakMap();
const noRaycast = () => {};

function paintVertexColor(geometry, hex) {
  const count = geometry.attributes.position.count;
  const c = new THREE.Color(hex);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

function cleanLocalRing(ring, entry) {
  const pts = ring.map(([x, z]) => [x - entry.originX, z - entry.originZ]);
  if (pts.length > 1) {
    const first = pts[0], last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6) pts.pop();
  }
  return pts;
}

function ringOutwardSign(pts) {
  let area2 = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    area2 += a[0] * b[1] - a[1] * b[0];
  }
  return area2 >= 0 ? 1 : -1;
}

// Authored-estimate museum facade detailing (mullions, transoms, stone joints, entrance canopy & steps).
// All geometry is merged into the existing stone material batch (0 extra DrawCalls, 0 Lights).
function createMuseumDetailBuilder() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const colors = [];
  const scratchColor = new THREE.Color();

  const pushQuad = (a, b, c, d, nx, ny, nz, r, g, bl) => {
    positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < 6; i++) {
      normals.push(nx, ny, nz);
      colors.push(r, g, bl);
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  };

  const addOrientedBox = (cx, cy, cz, alongLen, height, thick, tx, tz, nx, nz, hex) => {
    if (!(alongLen > 0 && height > 0 && thick > 0)) return;
    scratchColor.setHex(hex);
    const { r, g, b } = scratchColor;
    const hu = alongLen * 0.5, hv = height * 0.5, hw = thick * 0.5;
    const pt = (su, sv, sw) => [
      cx + su * hu * tx + sw * hw * nx,
      cy + sv * hv,
      cz + su * hu * tz + sw * hw * nz,
    ];
    const p000 = pt(-1, -1, -1), p100 = pt(1, -1, -1), p110 = pt(1, 1, -1), p010 = pt(-1, 1, -1);
    const p001 = pt(-1, -1, 1),  p101 = pt(1, -1, 1),  p111 = pt(1, 1, 1),  p011 = pt(-1, 1, 1);
    // +w (outward), -w (inward), +u, -u, +v (top), -v (bottom)
    pushQuad(p001, p101, p111, p011, nx, 0, nz, r, g, b);
    pushQuad(p100, p000, p010, p110, -nx, 0, -nz, r, g, b);
    pushQuad(p101, p100, p110, p111, tx, 0, tz, r, g, b);
    pushQuad(p000, p001, p011, p010, -tx, 0, -tz, r, g, b);
    pushQuad(p011, p111, p110, p010, 0, 1, 0, r, g, b);
    pushQuad(p000, p100, p101, p001, 0, -1, 0, r, g, b);
  };

  const addFaceQuad = (cx, cy, cz, alongLen, height, tx, tz, nx, nz, hex) => {
    if (!(alongLen > 0 && height > 0)) return;
    scratchColor.setHex(hex);
    const { r, g, b } = scratchColor;
    const hu = alongLen * 0.5, hv = height * 0.5;
    const a = [cx - hu * tx, cy - hv, cz - hu * tz];
    const p1 = [cx + hu * tx, cy - hv, cz + hu * tz];
    const c = [cx + hu * tx, cy + hv, cz + hu * tz];
    const d = [cx - hu * tx, cy + hv, cz - hu * tz];
    pushQuad(a, p1, c, d, nx, 0, nz, r, g, b);
  };

  const toGeometry = () => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return geometry;
  };

  return { addOrientedBox, addFaceQuad, toGeometry, hasGeometry: () => positions.length > 0 };
}

function addMuseumCurtainWall(builder, ring, entry, bottom, top, { floorHeight = 2.8, mullionSpacing = 1.5, color = 0x3f4448 } = {}) {
  const pts = cleanLocalRing(ring, entry);
  if (pts.length < 3 || !(top > bottom)) return { mullions: 0, transoms: 0 };
  const sign = ringOutwardSign(pts);
  const bandHeight = top - bottom;
  const midY = (bottom + top) * 0.5;
  const floors = Math.max(1, Math.round(bandHeight / floorHeight));
  // 1 transom per floor band
  const transomYs = [];
  for (let f = 0; f < floors; f++) {
    transomYs.push(bottom + ((f + 0.5) * bandHeight) / floors);
  }

  let mullions = 0;
  let transoms = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 0.25) continue;
    const tx = dx / len, tz = dz / len;
    const nx = sign * tz, nz = -sign * tx;
    const count = Math.max(1, Math.floor(len / mullionSpacing));
    for (let k = 0; k < count; k++) {
      const s = (k * len) / count;
      // 0.08m wide x floorHeight x 0.12m offset curtain wall mullion face
      const mx = a[0] + tx * s + nx * 0.06;
      const mz = a[1] + tz * s + nz * 0.06;
      builder.addFaceQuad(mx, midY, mz, 0.08, bandHeight, tx, tz, nx, nz, color);
      mullions++;
    }
    const cx = (a[0] + b[0]) * 0.5 + nx * 0.055;
    const cz = (a[1] + b[1]) * 0.5 + nz * 0.055;
    for (const ty of transomYs) {
      builder.addFaceQuad(cx, ty, cz, len, 0.08, tx, tz, nx, nz, color);
      transoms++;
    }
  }
  return { mullions, transoms };
}

function addMuseumStoneJoints(builder, ring, entry, bottom, top, { moduleW = 1.2, moduleH = 0.6, jointWidth = 0.02, color = 0x7e7c75, maxJoints = Infinity } = {}) {
  const pts = cleanLocalRing(ring, entry);
  if (pts.length < 3 || !(top > bottom) || maxJoints <= 0) return 0;
  const sign = ringOutwardSign(pts);
  const bandHeight = top - bottom;
  const midY = (bottom + top) * 0.5;
  let count = 0;
  // Pass 1: horizontal 0.6m stone module reveal lines
  for (let i = 0; i < pts.length && count < maxJoints; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const tx = dx / len, tz = dz / len;
    const nx = sign * tz, nz = -sign * tx;
    const cx = (a[0] + b[0]) * 0.5 + nx * 0.015;
    const cz = (a[1] + b[1]) * 0.5 + nz * 0.015;
    for (let y = bottom + moduleH; y < top - 0.15 && count < maxJoints; y += moduleH) {
      builder.addFaceQuad(cx, y, cz, len, jointWidth, tx, tz, nx, nz, color);
      count++;
    }
  }
  // Pass 2: vertical 1.2m stone module reveal lines (scale pitch cleanly if constrained by batch budget)
  const remaining = maxJoints - count;
  if (remaining <= 0) return count;
  let rawVerticals = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len >= 0.4) rawVerticals += Math.max(0, Math.floor((len - 0.2) / moduleW));
  }
  const stride = rawVerticals > remaining ? Math.ceil(rawVerticals / remaining) : 1;
  const pitch = moduleW * stride;
  for (let i = 0; i < pts.length && count < maxJoints; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const tx = dx / len, tz = dz / len;
    const nx = sign * tz, nz = -sign * tx;
    for (let s = pitch; s < len - 0.2 && count < maxJoints; s += pitch) {
      const vx = a[0] + tx * s + nx * 0.015;
      const vz = a[1] + tz * s + nz * 0.015;
      builder.addFaceQuad(vx, midY, vz, jointWidth, bandHeight, tx, tz, nx, nz, color);
      count++;
    }
  }
  return count;
}

// Estimated entrance canopy + 2 slender columns + 3 welcome steps (decorative only, no collider change).
function addMuseumEntrance(builder, ring, entry, spot, ground, base, { canopyColor = 0x464a4e, columnColor = 0x52575c, stepColor = 0xb8b5ac } = {}) {
  const pts = cleanLocalRing(ring, entry);
  if (pts.length < 3 || !spot) return { canopyParts: 0, steps: 0 };
  const sign = ringOutwardSign(pts);
  const sx = spot.x - entry.originX;
  const sz = spot.z - entry.originZ;
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 4.0) continue;
    const tx = dx / len, tz = dz / len;
    const nx = sign * tz, nz = -sign * tx;
    const rawS = (sx - a[0]) * tx + (sz - a[1]) * tz;
    const margin = Math.min(3.4, len * 0.45);
    const s = Math.max(margin, Math.min(len - margin, rawS));
    const px = a[0] + tx * s, pz = a[1] + tz * s;
    const dist = Math.hypot(sx - px, sz - pz);
    if (!best || dist < best.dist) {
      best = { px, pz, tx, tz, nx, nz, len, dist };
    }
  }
  if (!best) return { canopyParts: 0, steps: 0 };
  const { px, pz, tx, tz, nx, nz, len } = best;
  const canopyW = Math.min(6.4, len - 0.6);
  const canopyD = 2.6;
  const canopyH = 0.24;
  const canopyBottom = base + 3.6;
  // Entrance canopy slab
  builder.addOrientedBox(
    px + nx * (canopyD * 0.5),
    canopyBottom + canopyH * 0.5,
    pz + nz * (canopyD * 0.5),
    canopyW,
    canopyH,
    canopyD,
    tx,
    tz,
    nx,
    nz,
    canopyColor,
  );
  // 2 slender support columns
  const colH = Math.max(0.5, canopyBottom - ground);
  const colY = ground + colH * 0.5;
  const colOffset = canopyW * 0.42;
  for (const side of [-1, 1]) {
    builder.addOrientedBox(
      px + tx * (side * colOffset) + nx * (canopyD - 0.35),
      colY,
      pz + tz * (side * colOffset) + nz * (canopyD - 0.35),
      0.18,
      colH,
      0.18,
      tx,
      tz,
      nx,
      nz,
      columnColor,
    );
  }
  // 3-tier entrance steps
  const stepW = Math.min(5.8, canopyW - 0.4);
  const treadD = 0.42;
  const riserH = 0.16;
  const stepBase = base - 0.02;
  for (let tier = 0; tier < 3; tier++) {
    const h = (3 - tier) * riserH;
    const distOut = (tier + 0.5) * treadD;
    builder.addOrientedBox(
      px + nx * distOut,
      stepBase + h * 0.5,
      pz + nz * distOut,
      stepW,
      h,
      treadD,
      tx,
      tz,
      nx,
      nz,
      stepColor,
    );
  }
  return { canopyParts: 3, steps: 3 };
}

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
  const stoneHex = xie ? 0xc9c7bf : 0xd5c4ab;
  const stone = new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:.91});
  const glass = new THREE.MeshStandardMaterial({color:xie?0x796455:0x52646b,roughness:xie ? .36 : .39,
    emissive:xie?0xffcf98:0xffdfb4,emissiveIntensity:0});
  root.userData = {...evidence,museumFinish:glass};
  const {x,z}=building.baseDatum;
  const ground=Math.min(...polygon.map(([u,v])=>heightAt(u,v)),heightAt(x,z))-.25;
  const base=heightAt(x,z);
  const prism=(ring,bottom,top,material)=>{
    const geometry=landmarkPrism(ring,entry,bottom,top);
    if(material===stone)paintVertexColor(geometry,stoneHex);
    const mesh=new THREE.Mesh(geometry,material);
    mesh.receiveShadow=true;
    root.add(mesh);
    entry.buildings.push({id,chunkKey:entry.key,sourceKey:evidence.sourceKey,polygon:ring,minY:bottom,maxY:top,noStreetscape:true});
  };
  const details=createMuseumDetailBuilder();
  const mullionColor=xie?0x3f4347:0x3b454c;
  const jointColor=xie?0x7e7c75:0x8d806f;
  const stepColor=xie?0xb8b5ac:0xc5b49b;
  let spot, curtainStats={mullions:0,transoms:0}, stoneJointCount=0, entranceStats={canopyParts:0,steps:0};
  if(xie){
    const inset=polygon.map(([u,v])=>[x+(u-x)*.96,z+(v-z)*.96]);
    const recess=inset.map(([u,v])=>[x+(u-x)*.978,z+(v-z)*.978]);
    prism(inset,ground,base+4.4,stone);
    prism(recess,base+4.4,base+5.5,glass);
    prism(polygon,base+5.5,base+11,stone);
    spot={x:-5789,z:8748};
    curtainStats=addMuseumCurtainWall(details,recess,entry,base+4.4,base+5.5,{floorHeight:1.1,mullionSpacing:1.5,color:mullionColor});
    stoneJointCount+=addMuseumStoneJoints(details,inset,entry,base,base+4.4,{color:jointColor,maxJoints:280});
    stoneJointCount+=addMuseumStoneJoints(details,polygon,entry,base+5.5,base+11,{color:jointColor,maxJoints:320});
    entranceStats=addMuseumEntrance(details,inset,entry,spot,ground,base,{stepColor});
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
    curtainStats=addMuseumCurtainWall(details,ring,entry,45.2,50.8,{floorHeight:2.8,mullionSpacing:1.5,color:mullionColor});
    stoneJointCount+=addMuseumStoneJoints(details,south,entry,base,base+7.6,{color:jointColor,maxJoints:220});
    stoneJointCount+=addMuseumStoneJoints(details,ring,entry,44.5,45.2,{color:jointColor,maxJoints:96});
    stoneJointCount+=addMuseumStoneJoints(details,ring,entry,50.8,51.5,{color:jointColor,maxJoints:96});
    entranceStats=addMuseumEntrance(details,south,entry,spot,ground,base,{stepColor});
  }
  if(details.hasGeometry()){
    const detailMesh=new THREE.Mesh(details.toGeometry(),stone);
    detailMesh.name='museum-curtain-wall-details';
    detailMesh.receiveShadow=true;
    detailMesh.raycast=noRaycast;
    detailMesh.userData={decorativeVisual:true,estimated:true,provenance:'authored-estimate'};
    root.add(detailMesh);
  }
  root.userData.curtainWall={
    estimated:true,
    provenance:'authored-estimate',
    mullionCount:curtainStats.mullions,
    transomCount:curtainStats.transoms,
    stoneJointCount,
    canopyParts:entranceStats.canopyParts,
    stepCount:entranceStats.steps,
  };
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
