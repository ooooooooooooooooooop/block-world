import * as THREE from 'three';

/**
 * Instanced rail viaduct & 25kV catenary (OCS) kit for Changsha HSR / intercity elevated corridors.
 * Piers, pier caps, box girders, acoustic parapets, twin rails, catenary masts & cantilevers
 * all built with THREE.InstancedMesh.
 * 0 PointLight, 0 rAF, idempotent dispose().
 */

export const RAIL_VIADUCT_SPECS = Object.freeze({
  pierSpanMeters: 32,
  beamDepthMeters: 2.8,
  deckWidthMeters: 12.6,
  girderBottomWidthMeters: 6.4,
  pierWidthMeters: 5.2,
  pierThicknessMeters: 2.4,
  pierCapHeightMeters: 1.1,
  defaultClearanceMeters: 9.5,
  parapetHeightMeters: 1.55,
  parapetThicknessMeters: 0.32,
  trackCenterOffsetMeters: 2.5,
  trackGaugeMeters: 1.435,
  catenaryMastSpanMeters: 48,
  catenaryMastHeightMeters: 7.4,
  catenaryContactWireHeightMeters: 5.3,
  catenaryArmReachMeters: 3.1,
  estimated: true,
  basis: 'Standard Chinese HSR/intercity 32m simply-supported double-track box-girder viaduct (2.8m beam depth) and 25kV AC OCS 48m mast spacing (TB 10621 reference envelope; estimated, not site-surveyed).',
});

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function positiveOr(value, fallback, min = 0.5, max = 500) {
  if (!isFiniteNum(value) || value < min || value > max) return fallback;
  return value;
}

function normalizePolyline(raw) {
  const ptsRaw = Array.isArray(raw) ? raw : (isRecord(raw) && Array.isArray(raw.points) ? raw.points : null);
  if (!ptsRaw || ptsRaw.length < 2) return null;
  const pts = [];
  for (const p of ptsRaw) {
    if (Array.isArray(p) && p.length >= 2 && isFiniteNum(p[0]) && isFiniteNum(p[1])) {
      if (pts.length === 0 || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 0.25) {
        pts.push([p[0], p[1]]);
      }
    } else if (isRecord(p) && isFiniteNum(p.x) && isFiniteNum(p.z)) {
      if (pts.length === 0 || Math.hypot(p.x - pts[pts.length - 1][0], p.z - pts[pts.length - 1][1]) > 0.25) {
        pts.push([p.x, p.z]);
      }
    }
  }
  return pts.length >= 2 ? pts : null;
}

function sampleAlongPolyline(pts, spacingMeters, includeEnds = true) {
  const cum = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cum.push(total);
  }
  if (total < 1) return [];

  const distances = [];
  if (includeEnds) distances.push(0);
  for (let d = spacingMeters; d < total - spacingMeters * 0.25; d += spacingMeters) {
    distances.push(d);
  }
  if (includeEnds && total > 1) distances.push(total);

  const samples = [];
  let segIdx = 0;
  for (const dist of distances) {
    while (segIdx + 1 < cum.length - 1 && cum[segIdx + 1] < dist) segIdx++;
    const a = pts[segIdx];
    const b = pts[segIdx + 1];
    const segLen = Math.max(1e-6, cum[segIdx + 1] - cum[segIdx]);
    const t = Math.max(0, Math.min(1, (dist - cum[segIdx]) / segLen));
    const x = a[0] + (b[0] - a[0]) * t;
    const z = a[1] + (b[1] - a[1]) * t;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const yaw = Math.hypot(dx, dz) > 1e-6 ? Math.atan2(dx, dz) : 0;
    samples.push({ x, z, yaw, dist });
  }
  return samples;
}

function createInstancedFromTransforms(name, geometry, material, transforms) {
  const count = transforms.length;
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, count));
  mesh.name = name;
  if (count === 0) {
    mesh.count = 0;
    mesh.visible = false;
    return mesh;
  }
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const tr = transforms[i];
    dummy.position.set(tr.x, tr.y, tr.z);
    dummy.rotation.set(tr.rx || 0, tr.ry || 0, tr.rz || 0);
    dummy.scale.set(tr.sx, tr.sy, tr.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.count = count;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createRailViaductKit(options = {}) {
  const opts = isRecord(options) ? options : {};
  const rawSegments = Array.isArray(opts.segments) ? opts.segments : [];
  const sampleGroundY = typeof opts.sampleGroundY === 'function' ? opts.sampleGroundY : null;

  const pierSpanMeters = positiveOr(opts.pierSpanMeters, RAIL_VIADUCT_SPECS.pierSpanMeters, 8, 120);
  const beamDepthMeters = positiveOr(opts.beamDepthMeters, RAIL_VIADUCT_SPECS.beamDepthMeters, 1.0, 10);
  const deckWidthMeters = positiveOr(opts.deckWidthMeters, RAIL_VIADUCT_SPECS.deckWidthMeters, 5.0, 24);
  const clearanceMeters = positiveOr(opts.clearanceMeters, RAIL_VIADUCT_SPECS.defaultClearanceMeters, 3.0, 45);
  const catenaryMastSpanMeters = positiveOr(opts.catenaryMastSpanMeters, RAIL_VIADUCT_SPECS.catenaryMastSpanMeters, 15, 100);

  const specs = Object.freeze({
    ...RAIL_VIADUCT_SPECS,
    pierSpanMeters,
    beamDepthMeters,
    deckWidthMeters,
    defaultClearanceMeters: clearanceMeters,
    catenaryMastSpanMeters,
    estimated: true,
  });

  const groundAt = (x, z) => {
    if (!sampleGroundY) return 0;
    try {
      const y = sampleGroundY(x, z);
      return isFiniteNum(y) ? y : 0;
    } catch {
      return 0;
    }
  };

  const piers = [];
  const pierCaps = [];
  const girders = [];
  const parapets = [];
  const rails = [];
  const catenaryMasts = [];
  const catenaryArms = [];
  const catenaryWires = [];

  for (const rawSeg of rawSegments) {
    const pts = normalizePolyline(rawSeg);
    if (!pts) continue;

    // 1. Box-girder deck spans, noise parapets & twin double-track rails per polyline segment
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0];
      const az = pts[i - 1][1];
      const bx = pts[i][0];
      const bz = pts[i][1];
      const dx = bx - ax;
      const dz = bz - az;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.5) continue;

      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const yaw = Math.atan2(dx, dz);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const gy = groundAt(mx, mz);
      const deckTopY = gy + clearanceMeters + beamDepthMeters;

      // Upper deck flange + lower box web
      girders.push({
        x: mx,
        y: deckTopY - beamDepthMeters * 0.22,
        z: mz,
        ry: yaw,
        sx: deckWidthMeters,
        sy: beamDepthMeters * 0.44,
        sz: segLen + 0.35,
      });
      girders.push({
        x: mx,
        y: deckTopY - beamDepthMeters * 0.72,
        z: mz,
        ry: yaw,
        sx: specs.girderBottomWidthMeters,
        sy: beamDepthMeters * 0.56,
        sz: segLen + 0.25,
      });

      // Left & right acoustic/safety parapets
      const parapetOffset = deckWidthMeters * 0.5 - specs.parapetThicknessMeters * 0.5;
      for (const side of [-1, 1]) {
        parapets.push({
          x: mx + rightX * parapetOffset * side,
          y: deckTopY + specs.parapetHeightMeters * 0.5,
          z: mz + rightZ * parapetOffset * side,
          ry: yaw,
          sx: specs.parapetThicknessMeters,
          sy: specs.parapetHeightMeters,
          sz: segLen + 0.2,
        });
      }

      // Double-track 4 steel rails (2 tracks x 2 rails)
      const halfGauge = specs.trackGaugeMeters * 0.5;
      for (const trackSide of [-1, 1]) {
        const trackCenter = trackSide * specs.trackCenterOffsetMeters;
        for (const railSide of [-1, 1]) {
          const offset = trackCenter + railSide * halfGauge;
          rails.push({
            x: mx + rightX * offset,
            y: deckTopY + 0.14,
            z: mz + rightZ * offset,
            ry: yaw,
            sx: 0.12,
            sy: 0.18,
            sz: segLen + 0.1,
          });
        }
      }
    }

    // 2. Viaduct concrete piers & pier caps at pierSpanMeters intervals
    const pierSamples = sampleAlongPolyline(pts, pierSpanMeters, true);
    for (const s of pierSamples) {
      const gy = groundAt(s.x, s.z);
      const soffitY = gy + clearanceMeters;
      const shaftH = Math.max(1.5, clearanceMeters - specs.pierCapHeightMeters);
      piers.push({
        x: s.x,
        y: gy + shaftH * 0.5,
        z: s.z,
        ry: s.yaw,
        sx: specs.pierWidthMeters,
        sy: shaftH,
        sz: specs.pierThicknessMeters,
      });
      pierCaps.push({
        x: s.x,
        y: soffitY - specs.pierCapHeightMeters * 0.5,
        z: s.z,
        ry: s.yaw,
        sx: specs.pierWidthMeters + 1.4,
        sy: specs.pierCapHeightMeters,
        sz: specs.pierThicknessMeters + 0.9,
      });
    }

    // 3. 25kV AC Catenary H-beam masts, cantilever arms & overhead contact wires
    const mastSamples = sampleAlongPolyline(pts, catenaryMastSpanMeters, true);
    const mastLateral = deckWidthMeters * 0.5 - 0.55;
    for (let i = 0; i < mastSamples.length; i++) {
      const s = mastSamples[i];
      const gy = groundAt(s.x, s.z);
      const deckTopY = gy + clearanceMeters + beamDepthMeters;
      const rightX = Math.cos(s.yaw);
      const rightZ = -Math.sin(s.yaw);

      for (const side of [-1, 1]) {
        const mx = s.x + rightX * mastLateral * side;
        const mz = s.z + rightZ * mastLateral * side;
        // H-beam vertical mast
        catenaryMasts.push({
          x: mx,
          y: deckTopY + specs.catenaryMastHeightMeters * 0.5,
          z: mz,
          ry: s.yaw,
          sx: 0.34,
          sy: specs.catenaryMastHeightMeters,
          sz: 0.34,
        });
        // Cantilever arm reaching inward over track center
        const armMid = (mastLateral - specs.catenaryArmReachMeters * 0.5) * side;
        catenaryArms.push({
          x: s.x + rightX * armMid,
          y: deckTopY + specs.catenaryContactWireHeightMeters + 0.45,
          z: s.z + rightZ * armMid,
          ry: s.yaw,
          sx: specs.catenaryArmReachMeters,
          sy: 0.14,
          sz: 0.16,
        });
      }

      // Overhead contact & messenger wires between consecutive masts
      if (i > 0) {
        const prev = mastSamples[i - 1];
        const wdx = s.x - prev.x;
        const wdz = s.z - prev.z;
        const spanLen = Math.hypot(wdx, wdz);
        if (spanLen > 1) {
          const wmx = (s.x + prev.x) * 0.5;
          const wmz = (s.z + prev.z) * 0.5;
          const wyaw = Math.atan2(wdx, wdz);
          const wRightX = Math.cos(wyaw);
          const wRightZ = -Math.sin(wyaw);
          const wDeckY = groundAt(wmx, wmz) + clearanceMeters + beamDepthMeters;
          for (const trackSide of [-1, 1]) {
            const offset = trackSide * specs.trackCenterOffsetMeters;
            // Contact wire
            catenaryWires.push({
              x: wmx + wRightX * offset,
              y: wDeckY + specs.catenaryContactWireHeightMeters,
              z: wmz + wRightZ * offset,
              ry: wyaw,
              sx: 0.06,
              sy: 0.06,
              sz: spanLen,
            });
            // Messenger wire above contact wire
            catenaryWires.push({
              x: wmx + wRightX * offset,
              y: wDeckY + specs.catenaryContactWireHeightMeters + 1.15,
              z: wmz + wRightZ * offset,
              ry: wyaw,
              sx: 0.05,
              sy: 0.05,
              sz: spanLen,
            });
          }
        }
      }
    }
  }

  const root = new THREE.Group();
  root.name = 'rail-viaduct-kit';

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const materials = {
    concretePier: new THREE.MeshStandardMaterial({ color: 0xb7bcc2, roughness: 0.88, metalness: 0.05 }),
    concreteGirder: new THREE.MeshStandardMaterial({ color: 0xc8ccd0, roughness: 0.82, metalness: 0.06 }),
    parapet: new THREE.MeshStandardMaterial({ color: 0x9aa4ae, roughness: 0.65, metalness: 0.18 }),
    steelRail: new THREE.MeshStandardMaterial({ color: 0x565e68, roughness: 0.42, metalness: 0.78 }),
    catenarySteel: new THREE.MeshStandardMaterial({ color: 0x76828e, roughness: 0.48, metalness: 0.65 }),
    catenaryWire: new THREE.MeshStandardMaterial({ color: 0x2f363d, roughness: 0.5, metalness: 0.72 }),
  };

  const instancedMeshes = Object.freeze({
    piers: createInstancedFromTransforms('rail-viaduct-piers', unitBox, materials.concretePier, piers),
    pierCaps: createInstancedFromTransforms('rail-viaduct-pier-caps', unitBox, materials.concretePier, pierCaps),
    girders: createInstancedFromTransforms('rail-viaduct-girders', unitBox, materials.concreteGirder, girders),
    parapets: createInstancedFromTransforms('rail-viaduct-parapets', unitBox, materials.parapet, parapets),
    rails: createInstancedFromTransforms('rail-viaduct-rails', unitBox, materials.steelRail, rails),
    catenaryMasts: createInstancedFromTransforms('rail-catenary-masts', unitBox, materials.catenarySteel, catenaryMasts),
    catenaryArms: createInstancedFromTransforms('rail-catenary-arms', unitBox, materials.catenarySteel, catenaryArms),
    catenaryWires: createInstancedFromTransforms('rail-catenary-wires', unitBox, materials.catenaryWire, catenaryWires),
  });

  for (const mesh of Object.values(instancedMeshes)) {
    root.add(mesh);
  }

  const counts = Object.freeze({
    piers: piers.length,
    pierCaps: pierCaps.length,
    girders: girders.length,
    parapets: parapets.length,
    rails: rails.length,
    catenaryMasts: catenaryMasts.length,
    catenaryArms: catenaryArms.length,
    catenaryWires: catenaryWires.length,
    pointLights: 0,
  });

  let disposed = false;

  function dispose() {
    if (disposed) return { ok: true, alreadyDisposed: true };
    disposed = true;
    for (const mesh of Object.values(instancedMeshes)) {
      if (mesh.parent) mesh.parent.remove(mesh);
      if (typeof mesh.dispose === 'function') mesh.dispose();
    }
    unitBox.dispose();
    for (const mat of Object.values(materials)) {
      mat.dispose();
    }
    root.clear();
    return { ok: true, alreadyDisposed: false };
  }

  return Object.freeze({
    root,
    specs,
    instancedMeshes,
    counts,
    isDisposed: () => disposed,
    dispose,
  });
}
