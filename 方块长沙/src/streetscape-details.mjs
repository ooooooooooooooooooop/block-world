import * as THREE from 'three';

// Expressive streetscape & architectural visual details (crosswalks, street trees,
// planters, benches, storefront awnings, glowing Changsha signs, rooftop boxes).
// Purely decorative visual layer: never adds physical collisions or alters real GIS geometry.

const LEAF_COLORS = Object.freeze([0x4c8c4a, 0x5d9e4d, 0x3f7d45, 0x6ba654, 0x7cb05b]);
const AWNING_COLORS = Object.freeze([0xc44b3d, 0x2f6d5d, 0xd48b3b, 0x3b5f85, 0xb85c42, 0x8a4b3e]);
const SIGN_COLORS = Object.freeze([0xffc864, 0xff6f59, 0x6be0d6, 0xffe28a, 0xff9b54, 0x82b8ff]);
const BENCH_COLORS = Object.freeze([0x8c5b34, 0x7a4e2d, 0x9b683e]);
const ROOF_COLORS = Object.freeze([0x8c9298, 0x747b82, 0xa2a7ac, 0x697078]);
const MAJOR_ROAD_KINDS = new Set(['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street']);

function hash2D(x, z, salt = 0) {
  let h = (Math.imul(Math.round(x * 10), 374761393) ^ Math.imul(Math.round(z * 10), 668265263) ^ Math.imul(salt, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function pointInPolygon2D(px, pz, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const zi = ring[i][1];
    const xj = ring[j][0];
    const zj = ring[j][1];
    if (((zi > pz) !== (zj > pz)) && (px < ((xj - xi) * (pz - zi)) / ((zj - zi) || 1e-9) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function polygonSignedArea(ring) {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += (ring[j][0] * ring[i][1]) - (ring[i][0] * ring[j][1]);
  }
  return area * 0.5;
}

function buildInstancedBoxes(items, material, name) {
  if (!items.length) return null;
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData = { decorativeVisual: true, estimated: true, role: name };
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(it.rx || 0, it.ry || 0, it.rz || 0);
    dummy.scale.set(it.sx, it.sy, it.sz);
    dummy.updateMatrix();
    if(it.riseX!==undefined){dummy.matrix.elements[1]=it.riseX;dummy.matrix.elements[9]=it.riseZ;}
    mesh.setMatrixAt(i, dummy.matrix);
    if (it.color !== undefined) {
      color.setHex(it.color);
      mesh.setColorAt(i, color);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  return mesh;
}

export function createStreetscapeKit({ surfaces, createMaterial }) {
  const matMarking = createMaterial(0xf3f1e8);
  const matPlanter = createMaterial(0xb4b8bc, { map: surfaces.texture('stone') });
  const matTrunk = createMaterial(0x7c5a3c, { map: surfaces.texture('bark') });
  const matLeaf = createMaterial(0xffffff, { map: surfaces.texture('leaf') });
  const matAccent = createMaterial(0xffffff);
  const matRoof = createMaterial(0xffffff, { map: surfaces.texture('stone') });
  const matSign = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    emissive: 0xffd28a,
    emissiveIntensity: 0.18,
  });

  const sharedMaterials = [matMarking, matPlanter, matTrunk, matLeaf, matAccent, matRoof, matSign];
  for (const m of sharedMaterials) m.userData.worldShared = true;

  let timeMode = 'day';
  function setTime(mode) {
    if (!['day', 'sunset', 'night'].includes(mode)) return;
    timeMode = mode;
    if (mode === 'night') {
      matSign.emissive.setHex(0xffe0a8);
      matSign.emissiveIntensity = 0.95;
    } else if (mode === 'sunset') {
      matSign.emissive.setHex(0xffc97a);
      matSign.emissiveIntensity = 0.52;
    } else {
      matSign.emissive.setHex(0xffd28a);
      matSign.emissiveIntensity = 0.16;
    }
  }

  function buildChunkDetails(entry, { heightAt, buildingsAt, waterAt, roadHeight, reserved } = {}) {
    const group = new THREE.Group();
    group.name = `streetscape-${entry.key}`;
    group.userData = { decorativeVisual: true, estimated: true, role: 'expressive-streetscape-visual' };

    const markings = [];
    const planters = [];
    const trunks = [];
    const leaves = [];
    const accents = [];
    const roofs = [];
    const signs = [];

    const ox = entry.originX;
    const oz = entry.originZ;
    const size=entry.terrain?.size;
    const inside=(x,z,r)=>size==null||(x-r>ox&&z-r>oz&&x+r<ox+size&&z+r<oz+size);
    const blockedSpot = (wx, wz, y) => {
      if (buildingsAt?.(wx, wz, y)) return true;
      if (waterAt?.(entry, wx, wz, y)) return true;
      return false;
    };

    // 1) Crosswalks, street trees, planters & street furniture along major roads
    const treeOccupied = [];
    const tooCloseToTree = (wx, wz, minD = 9) => {
      const m2 = minD * minD;
      for (const t of treeOccupied) {
        const dx = t[0] - wx;
        const dz = t[1] - wz;
        if (dx * dx + dz * dz < m2) return true;
      }
      return false;
    };

    const nodeOwners=new Map(),junctions=new Set();
    for(const road of entry.roads??[]){
      for(const node of road.nativeNodeIds??[]){
        if(node==null)continue;
        if(nodeOwners.has(node)&&nodeOwners.get(node)!==road.id)junctions.add(node);
        else nodeOwners.set(node,road.id);
      }
    }
    for (const road of entry.roads ?? []) {
      if (road.bridge || road.tunnel || road.areaSpine) continue;
      if (!MAJOR_ROAD_KINDS.has(road.kind)) continue;
      const pts = road.points;
      if (!Array.isArray(pts) || pts.length < 2) continue;

      const bands = road.crossSection?.bands ?? [];
      let halfExtent = Math.max((road.width || 6) * 0.5, 3);
      for (const b of bands) {
        halfExtent = Math.max(halfExtent, Math.abs(b.min || 0), Math.abs(b.max || 0));
      }
      const roadHalf = Math.min(Math.max((road.width || 6) * 0.5, 2.6), halfExtent);

      // Compute total road length inside chunk
      let totalLen = 0;
      for (let i = 1; i < pts.length; i += 1) {
        totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      }
      if (totalLen < 16) continue;

      // 1a) Crosswalk stripes near road ends (for roads >= 24m)
      if (totalLen >= 24 && markings.length < 420) {
        for (const endIdx of [0, pts.length - 1]) {
          const p0 = pts[endIdx];
          const node=road.nativeNodeIds?.[endIdx],station=road.stations?.[endIdx];
          if(!inside(p0.x,p0.z,.05)||(road.nativeNodeIds && node==null))continue;
          if(station>.05 && station<road.sourceLength-.05 && !junctions.has(node))continue;
          const p1 = endIdx === 0 ? pts[1] : pts[pts.length - 2];
          const dx = p1.x - p0.x;
          const dz = p1.z - p0.z;
          const segLen = Math.hypot(dx, dz);
          if (segLen < 6) continue;
          const tx = dx / segLen;
          const tz = dz / segLen;
          const nx = -tz;
          const nz = tx;
          const yaw = Math.atan2(tx, tz);
          const slope=(p1.y-p0.y)/segLen;
          const stripeSpan = Math.max(2.6, Math.min(roadHalf * 1.65, 11));
          const stripeCount = Math.max(4, Math.min(8, Math.floor(stripeSpan / 1.15)));
          function addMark(distance,offset,width,length){
            const x=p0.x+tx*distance+nx*offset,z=p0.z+tz*distance+nz*offset;
            if(!inside(x,z,Math.hypot(width,length)/2))return;
            const heights=[];
            for(const along of [-length/2,length/2])for(const across of [-width/2,width/2]){
              const wx=x+tx*along+tz*across,wz=z+tz*along-tx*across;
              const y=roadHeight?roadHeight(road,wx,wz):p0.y+slope*(distance+along)+(bands[0]?.y??0);
              if(!Number.isFinite(y))return;
              heights.push(y);
            }
            const [a,b,c,d]=heights;
            if(Math.abs(a+d-b-c)>.03)return;
            markings.push({x:x-ox,z:z-oz,y:(a+b+c+d)/4+.025,ry:yaw,sx:width,sy:.015,sz:length,
              riseX:(b-a+d-c)/2,riseZ:(c-a+d-b)/2});
          }
          for(let s=0;s<stripeCount;s++)addMark(3.6,((s+.5)/stripeCount-.5)*stripeSpan,.45,2.4);
          addMark(5.8,0,stripeSpan,.28);
        }
      }

      // 1b) Street trees & benches along outer verge
      const spacing = 22;
      let distAcc = 9;
      for (let i = 1; i < pts.length && trunks.length < 220; i += 1) {
        const a = pts[i - 1];
        const b = pts[i];
        const segLen = Math.hypot(b.x - a.x, b.z - a.z);
        if (segLen < 1) continue;
        const tx = (b.x - a.x) / segLen;
        const tz = (b.z - a.z) / segLen;
        const nx = -tz;
        const nz = tx;
        const yaw = Math.atan2(tx, tz);
        let cursor = distAcc;
        while (cursor < segLen - 4 && trunks.length < 220) {
          const t = cursor / segLen;
          const px = a.x + (b.x - a.x) * t;
          const pz = a.z + (b.z - a.z) * t;
          const py = a.y + (b.y - a.y) * t;
          for (const side of [-1, 1]) {
            const offset = halfExtent + 2.4;
            const wx = px + nx * offset * side;
            const wz = pz + nz * offset * side;
            if(!inside(wx,wz,2.35))continue;
            const wy = heightAt ? heightAt(wx, wz) : py;
            if (!Number.isFinite(wy) || Math.abs(wy - py) > 1.2) continue;
            if (reserved?.(wx,wz,wy,2.35,6.5)||blockedSpot(wx, wz, wy) || tooCloseToTree(wx, wz, 11)) continue;

            const r = hash2D(wx, wz, side + 7);
            treeOccupied.push([wx, wz]);

            if (r < 0.72) {
              // Voxel street tree + granite planter box
              const scale = 0.85 + hash2D(wx, wz, 19) * 0.45;
              const trunkH = 2.4 * scale;
              planters.push({ x: wx - ox, y: wy + 0.16, z: wz - oz, ry: yaw, sx: 1.35, sy: 0.32, sz: 1.35 });
              trunks.push({ x: wx - ox, y: wy + 0.32 + trunkH * 0.5, z: wz - oz, ry: yaw, sx: 0.34, sy: trunkH, sz: 0.34 });
              const leafColor = LEAF_COLORS[Math.floor(hash2D(wx, wz, 31) * LEAF_COLORS.length)];
              const crownW = 2.5 * scale;
              const crownH = 1.65 * scale;
              leaves.push({ x: wx - ox, y: wy + 0.32 + trunkH + crownH * 0.35, z: wz - oz, ry: yaw, sx: crownW, sy: crownH, sz: crownW, color: leafColor });
              leaves.push({ x: wx - ox, y: wy + 0.32 + trunkH + crownH * 1.05, z: wz - oz, ry: yaw, sx: crownW * 0.68, sy: crownH * 0.65, sz: crownW * 0.68, color: leafColor });
            } else if (accents.length < 260) {
              // Wooden street bench + small green planter box
              const benchColor = BENCH_COLORS[Math.floor(hash2D(wx, wz, 43) * BENCH_COLORS.length)];
              accents.push({ x: wx - ox, y: wy + 0.42, z: wz - oz, ry: yaw, sx: 0.52, sy: 0.12, sz: 1.75, color: benchColor });
              accents.push({ x: wx + nx * side * 0.22 - ox, y: wy + 0.72, z: wz + nz * side * 0.22 - oz, ry: yaw, sx: 0.1, sy: 0.5, sz: 1.75, color: benchColor });
              planters.push({ x: wx - ox, y: wy + 0.18, z: wz - oz, ry: yaw, sx: 0.48, sy: 0.36, sz: 1.5 });
            }
          }
          cursor += spacing;
        }
        distAcc = Math.max(0, cursor - segLen);
      }
    }

    // 2) Building storefront awnings, glowing Changsha signs & rooftop silhouette boxes
    for (const b of entry.buildings ?? []) {
      const ring = b.polygon;
      if (!Array.isArray(ring) || ring.length < 3) continue;
      if(!ring.every(([x,z])=>inside(x,z,0)))continue;
      const baseY = Number(b.minY);
      const topY = Number(b.maxY);
      const height = topY - baseY;
      if (!Number.isFinite(baseY) || !Number.isFinite(topY) || height < 4.8) continue;

      const ccw = polygonSignedArea(ring) > 0;
      let cx = 0;
      let cz = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const p of ring) {
        cx += p[0];
        cz += p[1];
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minZ) minZ = p[1];
        if (p[1] > maxZ) maxZ = p[1];
      }
      cx /= ring.length;
      cz /= ring.length;

      // 2a) Rooftop mechanical / water-tank blocks for buildings >= 9m tall
      if (height >= 9 && roofs.length < 320 && (maxX - minX) >= 7 && (maxZ - minZ) >= 7) {
        const rRoof = hash2D(cx, cz, 101);
        if (rRoof < 0.72 && pointInPolygon2D(cx, cz, ring)) {
          const rw = Math.min((maxX - minX) * 0.26, 5.2);
          const rd = Math.min((maxZ - minZ) * 0.26, 4.4);
          const rh = 1.4 + hash2D(cx, cz, 107) * 1.8;
          const roofColor = ROOF_COLORS[Math.floor(hash2D(cx, cz, 113) * ROOF_COLORS.length)];
          if(!reserved?.(cx,cz,topY,Math.hypot(Math.max(1.8,rw),Math.max(1.8,rd))/2,rh))roofs.push({ x: cx - ox, y: topY + rh * 0.5, z: cz - oz, sx: Math.max(1.8, rw), sy: rh, sz: Math.max(1.8, rd), color: roofColor });
          if (rRoof < 0.35 && !reserved?.(cx+rw*.45,cz-rd*.35,topY,.82,1.1)) {
            // Secondary smaller rooftop AC/vent unit
            roofs.push({ x: cx + rw * 0.45 - ox, y: topY + 0.55, z: cz - rd * 0.35 - oz, sx: 1.2, sy: 1.1, sz: 1.2, color: 0xadb3b8 });
          }
        }
      }

      // 2b) Ground-floor awnings & glowing street signs along long outer walls
      if (accents.length < 520 || signs.length < 280) {
        for (let i = 0; i < ring.length; i += 1) {
          const p0 = ring[i];
          const p1 = ring[(i + 1) % ring.length];
          const dx = p1[0] - p0[0];
          const dz = p1[1] - p0[1];
          const edgeLen = Math.hypot(dx, dz);
          if (edgeLen < 7) continue;

          // Outward normal for polygon ring
          let nx = ccw ? dz / edgeLen : -dz / edgeLen;
          let nz = ccw ? -dx / edgeLen : dx / edgeLen;
          const midX = (p0[0] + p1[0]) * 0.5;
          const midZ = (p0[1] + p1[1]) * 0.5;
          // Double check outward direction
          if (pointInPolygon2D(midX + nx * 0.35, midZ + nz * 0.35, ring)) {
            nx = -nx;
            nz = -nz;
          }
          const yaw = Math.atan2(dx, dz);
          const radius=Math.hypot(Math.min(edgeLen*.62,7.5)/2,1.25);
          if(!inside(midX,midZ,radius)||reserved?.(midX,midZ,baseY+3,radius,4.3))continue;
          const seed = hash2D(midX, midZ, 211);

          // Storefront angled awning
          if (seed < 0.52 && accents.length < 560) {
            const awnLen = Math.min(edgeLen * 0.62, 7.5);
            const awnColor = AWNING_COLORS[Math.floor(hash2D(midX, midZ, 223) * AWNING_COLORS.length)];
            accents.push({
              x: midX + nx * 0.62 - ox,
              y: baseY + 3.25,
              z: midZ + nz * 0.62 - oz,
              ry: yaw,
              sx: 1.15,
              sy: 0.24,
              sz: awnLen,
              color: awnColor,
            });
          }

          // Glowing horizontal or vertical Changsha street sign
          if (seed > 0.25 && seed < 0.68 && signs.length < 300) {
            const signColor = SIGN_COLORS[Math.floor(hash2D(midX, midZ, 239) * SIGN_COLORS.length)];
            const vertical = height >= 10 && hash2D(midX, midZ, 251) > 0.58;
            if (vertical) {
              signs.push({
                x: midX + nx * 0.55 - ox,
                y: baseY + 5.8,
                z: midZ + nz * 0.55 - oz,
                ry: yaw,
                sx: 0.82,
                sy: 2.8,
                sz: 0.26,
                color: signColor,
              });
            } else {
              signs.push({
                x: midX + nx * 0.24 - ox,
                y: baseY + 3.95,
                z: midZ + nz * 0.24 - oz,
                ry: yaw,
                sx: 0.22,
                sy: 0.72,
                sz: Math.min(edgeLen * 0.45, 4.4),
                color: signColor,
              });
            }
          }
        }
      }
    }

    const meshes = [
      buildInstancedBoxes(markings, matMarking, 'streetscape-crosswalk'),
      buildInstancedBoxes(planters, matPlanter, 'streetscape-planter'),
      buildInstancedBoxes(trunks, matTrunk, 'streetscape-trunk'),
      buildInstancedBoxes(leaves, matLeaf, 'streetscape-canopy'),
      buildInstancedBoxes(accents, matAccent, 'streetscape-accent'),
      buildInstancedBoxes(roofs, matRoof, 'streetscape-roof'),
      buildInstancedBoxes(signs, matSign, 'streetscape-sign'),
    ].filter(Boolean);

    for (const m of meshes) group.add(m);
    if (meshes.length) entry.group.add(group);

    return {
      group,
      counts: {
        markings: markings.length,
        trees: trunks.length,
        accents: accents.length,
        roofs: roofs.length,
        signs: signs.length,
        drawCalls: meshes.length,
      },
    };
  }

  function dispose() {
    for (const m of sharedMaterials) m.dispose();
  }

  return {
    buildChunkDetails,
    setTime,
    dispose,
    evidence: () => ({ timeMode, role: 'expressive-streetscape-visual' }),
  };
}
