import * as THREE from 'three';

const DECORATIVE_USER_DATA = Object.freeze({
  decorative: true,
  decorativeVisual: true,
  derivedFrom: 'road-network',
  estimated: true,
});

// Estimated GB 5768.3 / Changsha municipal ground marking dimensions:
// - Pedestrian crossing warning diamond: 3.0m long x 1.5m wide, 0.18m stroke, placed ~11m upstream of stop line.
// - Motor/non-motor bike-lane dashed divider: 2.0m dash / 4.0m pitch, 0.15m wide, inset 1.65m from carriageway edge.
// - School/hospital slow-zone pavement band: 6.4m zone with amber/medical-blue frame, transverse rumble dashes & cross/bars.
const SEMANTIC_MARKING_SPECS = Object.freeze({
  diamondLength: 3.0,
  diamondWidth: 1.5,
  diamondStroke: 0.18,
  diamondLeadFromStop: 9.5,
  bikeLaneInset: 1.65,
  bikeDashLength: 2.0,
  bikeDashPitch: 4.0,
  bikeDashWidth: 0.15,
  slowZoneLength: 6.4,
  estimated: true,
});

const SCHOOL_NAME_RE = /(学校|小学|中学|附小|附中|学院|大学|幼儿园|school|college)/i;
const HOSPITAL_NAME_RE = /(医院|卫生院|诊所|急救|妇幼|湘雅|hospital|clinic)/i;

const NOOP_RAYCAST = () => {};

const MOTOR_ROAD_RE = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$/;
const MAJOR_ROAD_RE = /^(motorway|trunk|primary|secondary|tertiary)(_link)?$/;

const DEFAULT_WIDTH_BY_KIND = Object.freeze({
  motorway: 14,
  trunk: 14,
  primary: 12,
  secondary: 9.5,
  tertiary: 7.5,
  unclassified: 6.5,
  residential: 6,
  living_street: 5,
  service: 4.5,
});

const QUALITY_RANK = Object.freeze({ low: 0, medium: 1, high: 2 });

const MARKING_LIFT = 0.024;
const EPS = 1e-6;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeQualityTier(tier) {
  return tier === 'low' || tier === 'medium' || tier === 'high' ? tier : 'high';
}

function normalizeWeather(weather) {
  if (typeof weather === 'string') return weather.toLowerCase();
  if (weather && typeof weather === 'object') {
    if (typeof weather.kind === 'string') return weather.kind.toLowerCase();
    if (typeof weather.state === 'string') return weather.state.toLowerCase();
    if (typeof weather.wetness === 'number') return weather.wetness > 0.25 ? 'rain' : 'clear';
  }
  return 'clear';
}

function isWetWeather(weather) {
  if (weather && typeof weather === 'object' && typeof weather.wetness === 'number') {
    return weather.wetness > 0.2;
  }
  const key = normalizeWeather(weather);
  return key.includes('rain') || key.includes('wet') || key.includes('storm') || key.includes('drizzle');
}

function roadSourceId(road) {
  if (!road || typeof road !== 'object') return null;
  if (road.sourceKey != null && String(road.sourceKey).trim() !== '') {
    return String(road.sourceKey).trim();
  }
  if (road.id != null && String(road.id).trim() !== '') {
    return String(road.id).trim();
  }
  return null;
}

function normalizePoint(p) {
  if (!p) return null;
  if (Array.isArray(p)) {
    if (p.length >= 3) {
      const x = Number(p[0]);
      const y = Number(p[1]);
      const z = Number(p[2]);
      if (Number.isFinite(x) && Number.isFinite(z)) return { x, y: Number.isFinite(y) ? y : 0, z };
      return null;
    }
    if (p.length === 2) {
      const x = Number(p[0]);
      const z = Number(p[1]);
      if (Number.isFinite(x) && Number.isFinite(z)) return { x, y: 0, z };
      return null;
    }
    return null;
  }
  const x = Number(p.x);
  const z = Number(p.z);
  const y = Number(p.y);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  return { x, y: Number.isFinite(y) ? y : 0, z };
}

function isEligibleMotorRoad(road) {
  if (!road || typeof road !== 'object') return false;
  const tags = road.sourceTags ?? {};
  const kind = String(road.kind ?? tags.highway ?? '');
  if (!MOTOR_ROAD_RE.test(kind)) return false;
  if (road.areaSpine || tags.area === 'yes') return false;
  if (tags.highway && !MOTOR_ROAD_RE.test(String(tags.highway))) return false;
  if ((road.tunnel && road.tunnel !== 'no') || (tags.tunnel != null && tags.tunnel !== 'no')) return false;
  if (road.elevationMode === 'tunnel' || road.elevationMode === 'underground') return false;
  const access = tags.motorcar ?? tags.motor_vehicle ?? tags.vehicle ?? tags.access;
  if (access === 'no' || access === 'private') return false;
  return true;
}

function resolveRoadWidth(road, kind) {
  const bands = road.crossSection?.bands;
  if (Array.isArray(bands)) {
    const carriageway = bands.find((b) => b && b.role === 'carriageway' && Number.isFinite(b.min) && Number.isFinite(b.max));
    if (carriageway && carriageway.max > carriageway.min) {
      return Math.max(3.5, carriageway.max - carriageway.min);
    }
  }
  if (Number.isFinite(road.crossSection?.width) && road.crossSection.width > 0) {
    return Math.max(3.5, road.crossSection.width);
  }
  const direct = Number(road.width);
  if (Number.isFinite(direct) && direct > 0) {
    return Math.max(3.5, direct);
  }
  const baseKind = kind.replace(/_link$/, '');
  return DEFAULT_WIDTH_BY_KIND[baseKind] ?? 6.5;
}

function resolveOneway(road) {
  const tags = road.sourceTags ?? {};
  const raw = tags.oneway ?? road.oneway;
  if (raw === true || raw === 1 || raw === '1' || raw === 'yes' || raw === 'true') return 1;
  if (raw === -1 || raw === '-1') return -1;
  return 0;
}

function resolveLaneCount(road, width, oneway) {
  const tags = road.sourceTags ?? {};
  const raw = Number(tags.lanes ?? road.lanes);
  if (Number.isInteger(raw) && raw >= 1 && raw <= 10) return raw;
  const estimated = Math.max(1, Math.min(8, Math.round(width / 3.25)));
  if (oneway !== 0) return estimated;
  if (width >= 6.0 && estimated % 2 === 1) return Math.max(2, estimated - 1);
  return Math.max(width >= 5.5 ? 2 : 1, estimated);
}

function normalizeRoads(rawRoads) {
  const out = [];
  if (!Array.isArray(rawRoads)) return out;
  for (const road of rawRoads) {
    if (!isEligibleMotorRoad(road)) continue;
    const sourceId = roadSourceId(road);
    if (!sourceId) continue;
    const rawPts = Array.isArray(road.points) ? road.points : [];
    const points = [];
    const nodeIds = [];
    const srcNodeIds = Array.isArray(road.nativeNodeIds) ? road.nativeNodeIds : null;
    for (let i = 0; i < rawPts.length; i++) {
      const pt = normalizePoint(rawPts[i]);
      if (!pt) continue;
      if (points.length > 0) {
        const prev = points[points.length - 1];
        if (Math.hypot(pt.x - prev.x, pt.z - prev.z) < 0.05) continue;
      }
      points.push(pt);
      nodeIds.push(srcNodeIds ? srcNodeIds[i] ?? null : null);
    }
    if (points.length < 2) continue;

    const kind = String(road.kind ?? road.sourceTags?.highway ?? 'unclassified');
    const width = resolveRoadWidth(road, kind);
    const halfWidth = width * 0.5;
    const oneway = resolveOneway(road);
    const lanes = resolveLaneCount(road, width, oneway);
    const isMajor = MAJOR_ROAD_RE.test(kind);

    const segments = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let totalLength = 0;

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.05) continue;
      segments.push({
        index: i - 1,
        a,
        b,
        dx,
        dz,
        tx: dx / length,
        tz: dz / length,
        length,
        startDist: totalLength,
        endDist: totalLength + length,
      });
      totalLength += length;
    }
    if (segments.length === 0 || totalLength < 1.5) continue;

    const tags = road.sourceTags && typeof road.sourceTags === 'object' ? road.sourceTags : {};
    const hasCycleway =
      Boolean(tags.cycleway && tags.cycleway !== 'no') ||
      Boolean(tags['cycleway:left'] && tags['cycleway:left'] !== 'no') ||
      Boolean(tags['cycleway:right'] && tags['cycleway:right'] !== 'no') ||
      Boolean(Array.isArray(road.crossSection?.bands) && road.crossSection.bands.some((b) => b && b.role === 'cycleway'));

    out.push({
      sourceId,
      name: typeof road.name === 'string' ? road.name : '',
      sourceTags: tags,
      hasCycleway,
      kind,
      isMajor,
      width,
      halfWidth,
      oneway,
      lanes,
      points,
      nodeIds,
      segments,
      totalLength,
      bounds: {
        minX: minX - halfWidth - 2,
        maxX: maxX + halfWidth + 2,
        minZ: minZ - halfWidth - 2,
        maxZ: maxZ + halfWidth + 2,
      },
    });
  }
  return out;
}

function segmentIntersection2D(a, b, c, d) {
  const rX = b.x - a.x;
  const rZ = b.z - a.z;
  const sX = d.x - c.x;
  const sZ = d.z - c.z;
  const rxs = rX * sZ - rZ * sX;
  const rLen = Math.hypot(rX, rZ);
  const sLen = Math.hypot(sX, sZ);
  if (rLen < EPS || sLen < EPS) return null;
  const sinAngle = Math.abs(rxs) / (rLen * sLen);
  if (sinAngle < 0.28) return null; // < ~16 deg nearly parallel, not a clean intersection

  const qpx = c.x - a.x;
  const qpz = c.z - a.z;
  const t = (qpx * sZ - qpz * sX) / rxs;
  const u = (qpx * rZ - qpz * rX) / rxs;
  const tolT = 0.65 / rLen;
  const tolU = 0.65 / sLen;
  if (t >= -tolT && t <= 1 + tolT && u >= -tolU && u <= 1 + tolU) {
    const tc = clamp(t, 0, 1);
    return {
      x: a.x + rX * tc,
      z: a.z + rZ * tc,
      y: a.y + (b.y - a.y) * tc,
    };
  }
  return null;
}

function pointToSegmentDistance(px, pz, seg) {
  const vx = px - seg.a.x;
  const vz = pz - seg.a.z;
  const proj = clamp(vx * seg.tx + vz * seg.tz, 0, seg.length);
  const cx = seg.a.x + seg.tx * proj;
  const cz = seg.a.z + seg.tz * proj;
  return {
    dist: Math.hypot(px - cx, pz - cz),
    proj,
    x: cx,
    z: cz,
    y: seg.a.y + (seg.b.y - seg.a.y) * (proj / seg.length),
  };
}

function detectIntersections(roads) {
  const rawNodes = [];

  // 1) Shared OSM nativeNodeIds across distinct roads
  const byNodeId = new Map();
  for (const road of roads) {
    for (let i = 0; i < road.points.length; i++) {
      const nid = road.nodeIds[i];
      if (nid == null) continue;
      const key = String(nid);
      if (!byNodeId.has(key)) byNodeId.set(key, []);
      byNodeId.get(key).push({ road, pt: road.points[i] });
    }
  }
  for (const entries of byNodeId.values()) {
    const ids = new Set(entries.map((e) => e.road.sourceId));
    if (ids.size < 2) continue;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const e of entries) {
      sx += e.pt.x;
      sy += e.pt.y;
      sz += e.pt.z;
    }
    rawNodes.push({
      x: sx / entries.length,
      y: sy / entries.length,
      z: sz / entries.length,
      roadIds: [...ids],
    });
  }

  // 2) Geometric intersections between distinct roads
  for (let i = 0; i < roads.length; i++) {
    const rA = roads[i];
    for (let j = i + 1; j < roads.length; j++) {
      const rB = roads[j];
      if (rA.sourceId === rB.sourceId) continue;
      if (
        rA.bounds.maxX < rB.bounds.minX ||
        rA.bounds.minX > rB.bounds.maxX ||
        rA.bounds.maxZ < rB.bounds.minZ ||
        rA.bounds.minZ > rB.bounds.maxZ
      ) {
        continue;
      }
      for (const sA of rA.segments) {
        for (const sB of rB.segments) {
          const hit = segmentIntersection2D(sA.a, sA.b, sB.a, sB.b);
          if (hit) {
            rawNodes.push({
              x: hit.x,
              y: hit.y,
              z: hit.z,
              roadIds: [rA.sourceId, rB.sourceId],
            });
          }
        }
      }
    }
  }

  // Cluster nearby detections within 4.5m into single intersections
  const clusters = [];
  for (const node of rawNodes) {
    let target = null;
    for (const c of clusters) {
      if (Math.hypot(c.x - node.x, c.z - node.z) <= 4.5) {
        target = c;
        break;
      }
    }
    if (!target) {
      clusters.push({
        sumX: node.x,
        sumY: node.y,
        sumZ: node.z,
        count: 1,
        x: node.x,
        y: node.y,
        z: node.z,
        roadIdSet: new Set(node.roadIds),
      });
    } else {
      target.sumX += node.x;
      target.sumY += node.y;
      target.sumZ += node.z;
      target.count += 1;
      target.x = target.sumX / target.count;
      target.y = target.sumY / target.count;
      target.z = target.sumZ / target.count;
      for (const id of node.roadIds) target.roadIdSet.add(id);
    }
  }

  const roadById = new Map();
  for (const road of roads) {
    if (!roadById.has(road.sourceId)) roadById.set(road.sourceId, []);
    roadById.get(road.sourceId).push(road);
  }

  const intersections = [];
  for (let idx = 0; idx < clusters.length; idx++) {
    const c = clusters[idx];
    const sourceRoadIds = [...c.roadIdSet].sort();
    if (sourceRoadIds.length < 2) continue;

    // Gather outgoing arms along each incident road
    const arms = [];
    let maxHalfWidth = 3.5;
    let hasMajor = false;

    for (const rid of sourceRoadIds) {
      const roadList = roadById.get(rid) ?? [];
      for (const road of roadList) {
        if (road.isMajor) hasMajor = true;
        if (road.halfWidth > maxHalfWidth) maxHalfWidth = road.halfWidth;

        // Find closest segment on this road to the intersection centroid
        let bestSeg = null;
        let bestInfo = null;
        for (const seg of road.segments) {
          const info = pointToSegmentDistance(c.x, c.z, seg);
          if (!bestInfo || info.dist < bestInfo.dist) {
            bestInfo = info;
            bestSeg = seg;
          }
        }
        if (!bestSeg || bestInfo.dist > Math.max(road.halfWidth + 2.5, 5.5)) continue;

        const distFromStart = bestSeg.startDist + bestInfo.proj;
        const distToEnd = road.totalLength - distFromStart;

        // Outgoing forward direction along segment (+t)
        if (distToEnd > 2.5) {
          arms.push({
            road,
            sourceId: road.sourceId,
            tx: bestSeg.tx,
            tz: bestSeg.tz,
            angle: Math.atan2(bestSeg.tz, bestSeg.tx),
            availableLength: distToEnd,
            forwardAlongRoad: true,
          });
        }
        // Outgoing backward direction along segment (-t)
        if (distFromStart > 2.5) {
          arms.push({
            road,
            sourceId: road.sourceId,
            tx: -bestSeg.tx,
            tz: -bestSeg.tz,
            angle: Math.atan2(-bestSeg.tz, -bestSeg.tx),
            availableLength: distFromStart,
            forwardAlongRoad: false,
          });
        }
      }
    }

    // Deduplicate nearly collinear arms pointing the same way
    const uniqueArms = [];
    for (const arm of arms) {
      const dup = uniqueArms.find(
        (u) => u.tx * arm.tx + u.tz * arm.tz > 0.94 && u.sourceId === arm.sourceId
      );
      if (!dup) {
        uniqueArms.push(arm);
      } else if (arm.availableLength > dup.availableLength) {
        Object.assign(dup, arm);
      }
    }
    if (uniqueArms.length < 2) continue;

    uniqueArms.sort((a, b) => a.angle - b.angle);
    const clearRadius = clamp(maxHalfWidth + 1.0, 3.8, 11.5);

    intersections.push({
      id: `intersection-${idx}`,
      x: c.x,
      y: c.y,
      z: c.z,
      sourceRoadIds,
      arms: uniqueArms,
      clearRadius,
      maxHalfWidth,
      hasMajor,
    });
  }

  return intersections;
}

function findClosestOnRoad(pt, road) {
  if (
    pt.x < road.bounds.minX - 2 ||
    pt.x > road.bounds.maxX + 2 ||
    pt.z < road.bounds.minZ - 2 ||
    pt.z > road.bounds.maxZ + 2
  ) {
    return null;
  }
  let bestSeg = null;
  let bestInfo = null;
  for (const seg of road.segments) {
    const info = pointToSegmentDistance(pt.x, pt.z, seg);
    if (!bestInfo || info.dist < bestInfo.dist) {
      bestInfo = info;
      bestSeg = seg;
    }
  }
  if (!bestSeg || !bestInfo) return null;
  const maxDist = Math.max(road.halfWidth + 1.5, 4.0);
  if (bestInfo.dist > maxDist) return null;
  return { road, seg: bestSeg, info: bestInfo };
}

function validateExplicitCrossings(rawCrossings, roads, intersections) {
  const valid = [];
  if (!Array.isArray(rawCrossings) || roads.length === 0) return valid;

  const roadMap = new Map();
  for (const road of roads) {
    let list = roadMap.get(road.sourceId);
    if (!list) {
      list = [];
      roadMap.set(road.sourceId, list);
    }
    list.push(road);
  }

  for (let i = 0; i < rawCrossings.length; i++) {
    const item = rawCrossings[i];
    if (!item || typeof item !== 'object') continue;
    const pt = normalizePoint(item.point ?? item.position ?? item);
    if (!pt) continue;

    const hasDeclaredSourceIds =
      item.sourceRoadIds !== undefined ||
      item.roadIds !== undefined ||
      item.roads !== undefined ||
      item.roadId !== undefined ||
      item.sourceRoadId !== undefined;

    let bestMatch = null;
    let sourceRoadIds = null;

    if (hasDeclaredSourceIds) {
      const rawDeclared = [];
      let declaredValid = true;

      for (const arrayField of ['sourceRoadIds', 'roadIds', 'roads']) {
        if (item[arrayField] !== undefined) {
          if (!Array.isArray(item[arrayField])) {
            declaredValid = false;
            break;
          }
          rawDeclared.push(...item[arrayField]);
        }
      }
      if (declaredValid) {
        for (const singleField of ['roadId', 'sourceRoadId']) {
          if (item[singleField] !== undefined) {
            rawDeclared.push(item[singleField]);
          }
        }
      }

      if (!declaredValid || rawDeclared.length === 0) {
        continue;
      }

      // Honesty contract: every explicitly declared source road ID must be a non-empty string
      // that exists in roadMap AND is spatially within tolerance of this crossing point.
      // Any invalid, missing, or distant road ID rejects the entire crossing — never fall back.
      const validatedIds = new Set();
      for (const rawId of rawDeclared) {
        if (typeof rawId !== 'string') {
          declaredValid = false;
          break;
        }
        const id = rawId.trim();
        if (!id || !roadMap.has(id)) {
          declaredValid = false;
          break;
        }
        validatedIds.add(id);
      }

      if (!declaredValid || validatedIds.size === 0) {
        continue;
      }

      for (const id of validatedIds) {
        const matchingRoads = roadMap.get(id);
        let idBest = null;
        for (const road of matchingRoads) {
          const match = findClosestOnRoad(pt, road);
          if (match && (!idBest || match.info.dist < idBest.info.dist)) {
            idBest = match;
          }
        }
        if (!idBest) {
          declaredValid = false;
          break;
        }
        if (!bestMatch || idBest.info.dist < bestMatch.info.dist) {
          bestMatch = idBest;
        }
      }

      if (!declaredValid || !bestMatch) {
        continue;
      }

      sourceRoadIds = [...validatedIds].sort();
    } else {
      for (const road of roads) {
        const match = findClosestOnRoad(pt, road);
        if (match && (!bestMatch || match.info.dist < bestMatch.info.dist)) {
          bestMatch = match;
        }
      }
      if (!bestMatch) {
        continue;
      }
      sourceRoadIds = [bestMatch.road.sourceId];
    }

    const { road: bestRoad, seg: bestSeg, info: bestInfo } = bestMatch;

    // Skip if already covered by an intersection crosswalk nearby
    const nearIntersection = intersections.some(
      (ix) => Math.hypot(ix.x - bestInfo.x, ix.z - bestInfo.z) <= ix.clearRadius + 4.0
    );
    if (nearIntersection) continue;

    valid.push({
      id: item.id != null ? String(item.id) : `crossing-${i}`,
      x: bestInfo.x,
      y: bestInfo.y,
      z: bestInfo.z,
      tx: bestSeg.tx,
      tz: bestSeg.tz,
      road: bestRoad,
      width: Number.isFinite(item.width) && item.width > 1.5 ? Math.min(item.width, bestRoad.width) : Math.max(3.0, bestRoad.width - 0.5),
      sourceRoadIds,
    });
  }

  return valid;
}

function buildDirectionalArrowGeometry() {
  // Flat upward-facing crisp road arrow pointing along +Z
  // Shaft: x in [-0.14, 0.14], z in [-1.55, 0.35]
  // Head: (-0.48, 0.35), (0.48, 0.35), (0, 1.55)
  const positions = new Float32Array([
    // Shaft tri 1
    -0.14, 0, -1.55,
    -0.14, 0, 0.35,
    0.14, 0, 0.35,
    // Shaft tri 2
    -0.14, 0, -1.55,
    0.14, 0, 0.35,
    0.14, 0, -1.55,
    // Arrow head
    -0.48, 0, 0.35,
    0.0, 0, 1.55,
    0.48, 0, 0.35,
  ]);
  const normals = new Float32Array([
    0, 1, 0, 0, 1, 0, 0, 1, 0,
    0, 1, 0, 0, 1, 0, 0, 1, 0,
    0, 1, 0, 0, 1, 0, 0, 1, 0,
  ]);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

function buildInstancedBatch({ name, geometry, material, items, qualityTier, isHDR = false }) {
  const sorted = items.slice().sort((a, b) => a.tier - b.tier);
  const tierCounts = { low: 0, medium: 0, high: sorted.length };
  for (const item of sorted) {
    if (item.tier <= 0) tierCounts.low += 1;
    if (item.tier <= 1) tierCounts.medium += 1;
  }

  const capacity = Math.max(1, sorted.length);
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = name;
  mesh.userData = { ...DECORATIVE_USER_DATA };
  mesh.raycast = NOOP_RAYCAST;
  mesh.castShadow = false;
  mesh.receiveShadow = !isHDR;
  mesh.frustumCulled = false;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  for (let i = 0; i < sorted.length; i++) {
    const it = sorted[i];
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0, 'YXZ');
    dummy.scale.set(it.sx, it.sy ?? 1, it.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);

    if (Array.isArray(it.rgb)) {
      color.setRGB(it.rgb[0], it.rgb[1], it.rgb[2]);
    } else {
      color.setHex(it.color ?? 0xffffff);
    }
    mesh.setColorAt(i, color);
  }

  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const activeCount = tierCounts[qualityTier] ?? sorted.length;
  mesh.count = activeCount;
  mesh.visible = activeCount > 0;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();

  return { mesh, tierCounts, total: sorted.length };
}

function subtractIntervals(start, end, blocked) {
  let intervals = [[start, end]];
  for (const [bStart, bEnd] of blocked) {
    const next = [];
    for (const [a, b] of intervals) {
      if (bEnd <= a || bStart >= b) {
        next.push([a, b]);
      } else {
        if (bStart > a) next.push([a, bStart]);
        if (bEnd < b) next.push([bEnd, b]);
      }
    }
    intervals = next;
    if (intervals.length === 0) break;
  }
  return intervals;
}

function pointNearOtherCarriageway(px, pz, selfRoad, roads, margin) {
  for (const other of roads) {
    if (other === selfRoad) continue;
    if (
      px + margin < other.bounds.minX ||
      px - margin > other.bounds.maxX ||
      pz + margin < other.bounds.minZ ||
      pz - margin > other.bounds.maxZ
    ) {
      continue;
    }
    for (const seg of other.segments) {
      const info = pointToSegmentDistance(px, pz, seg);
      if (info.dist < other.halfWidth + margin) return true;
    }
  }
  return false;
}

export function createStreetSemanticsLayer({
  roads: rawRoads = [],
  crossings: rawCrossings = [],
  slowZones: rawSlowZones = [],
  sampleGroundY,
  qualityTier: initialTier = 'high',
  originX = 0,
  originZ = 0,
} = {}) {
  let currentQuality = normalizeQualityTier(initialTier);
  let currentGlow = 0;
  let currentWeather = 'clear';
  let disposed = false;
  const safeOriginX = Number.isFinite(originX) ? originX : 0;
  const safeOriginZ = Number.isFinite(originZ) ? originZ : 0;

  const groundAt = (x, z, fallbackY = 0) => {
    if (typeof sampleGroundY === 'function') {
      const y = sampleGroundY(x, z);
      if (Number.isFinite(y)) return y;
    }
    return Number.isFinite(fallbackY) ? fallbackY : 0;
  };

  const roads = normalizeRoads(rawRoads);
  const intersections = detectIntersections(roads);
  const validatedCrossings = validateExplicitCrossings(rawCrossings, roads, intersections);

  const markingItems = [];
  const arrowItems = [];
  const furnitureItems = [];
  const signalHeadItems = [];

  const crosswalkRecords = [];
  const slowZoneRecords = [];
  const markedRoadIds = new Set();

  let treePitCount = 0;
  let curbCount = 0;
  let signalPoleCount = 0;
  let pedestrianDiamondCount = 0;
  let bikeLaneDashCount = 0;
  let slowZoneCount = 0;

  function addFlatMarking(wx, wz, fallbackY, tx, tz, width, length, color, tier = 0) {
    if (!Number.isFinite(wx) || !Number.isFinite(wz) || !Number.isFinite(tx) || !Number.isFinite(tz)) return;
    if (!Number.isFinite(width) || !Number.isFinite(length) || width <= 0 || length <= 0) return;
    const yaw = Math.atan2(tx, tz);
    const halfLen = length * 0.5;
    const yFront = groundAt(wx + tx * halfLen, wz + tz * halfLen, fallbackY);
    const yBack = groundAt(wx - tx * halfLen, wz - tz * halfLen, fallbackY);
    const yCenter = groundAt(wx, wz, fallbackY);
    const y = Math.max(yCenter, (yFront + yBack) * 0.5) + MARKING_LIFT;
    const pitch = length > 0.1 ? -Math.atan2(yFront - yBack, length) : 0;

    markingItems.push({
      x: wx - safeOriginX,
      y,
      z: wz - safeOriginZ,
      rx: pitch,
      ry: yaw,
      rz: 0,
      sx: width,
      sy: 1,
      sz: length,
      color,
      tier,
    });
  }

  // GB 5768.3 white pedestrian-crossing advance warning diamond (4 oblique strokes).
  function addPedestrianWarningDiamond(wx, wz, fallbackY, tx, tz, tier = 1) {
    const nx = -tz;
    const nz = tx;
    const halfL = SEMANTIC_MARKING_SPECS.diamondLength * 0.5;
    const halfW = SEMANTIC_MARKING_SPECS.diamondWidth * 0.5;
    const stroke = SEMANTIC_MARKING_SPECS.diamondStroke;
    const vertices = [
      [wx + tx * halfL, wz + tz * halfL],
      [wx + nx * halfW, wz + nz * halfW],
      [wx - tx * halfL, wz - tz * halfL],
      [wx - nx * halfW, wz - nz * halfW],
    ];
    for (let i = 0; i < 4; i++) {
      const [ax, az] = vertices[i];
      const [bx, bz] = vertices[(i + 1) % 4];
      const dx = bx - ax;
      const dz = bz - az;
      const edgeLen = Math.hypot(dx, dz);
      if (edgeLen < EPS) continue;
      addFlatMarking(
        (ax + bx) * 0.5,
        (az + bz) * 0.5,
        fallbackY,
        dx / edgeLen,
        dz / edgeLen,
        stroke,
        edgeLen + 0.04,
        0xf5f8fc,
        tier
      );
    }
    pedestrianDiamondCount += 1;
  }

  // School / hospital slow-zone pavement warning markings (authored-local or estimated-road-tag).
  function emitSlowZoneMarking({ id, kind, x, z, fallbackY, tx, tz, road, provenance }) {
    const nx = -tz;
    const nz = tx;
    const zoneLen = SEMANTIC_MARKING_SPECS.slowZoneLength;
    const frameW = clamp(road.width - 1.2, 2.4, 5.4);
    const isHospital = kind === 'hospital';
    const primaryColor = isHospital ? 0x4da6ff : 0xf5b82e;
    const accentColor = 0xf7f9fb;

    // Outer longitudinal warning frame lines
    for (const side of [-1, 1]) {
      addFlatMarking(x + nx * (frameW * 0.5) * side, z + nz * (frameW * 0.5) * side, fallbackY, tx, tz, 0.18, zoneLen, primaryColor, 1);
    }
    // Leading & trailing transverse bars
    for (const dir of [-1, 1]) {
      addFlatMarking(x + tx * (zoneLen * 0.5) * dir, z + tz * (zoneLen * 0.5) * dir, fallbackY, tx, tz, frameW, 0.24, primaryColor, 1);
    }
    // Longitudinal rumble warning ticks flanking the zone
    for (const offset of [-2.2, -1.0, 1.0, 2.2]) {
      for (const side of [-1, 1]) {
        addFlatMarking(
          x + tx * offset + nx * (frameW * 0.36) * side,
          z + tz * offset + nz * (frameW * 0.36) * side,
          fallbackY,
          tx,
          tz,
          0.42,
          0.22,
          primaryColor,
          1
        );
      }
    }
    // Center emblem: medical cross for hospital, triple slow bars for school
    if (isHospital) {
      addFlatMarking(x, z, fallbackY, tx, tz, 0.36, 1.5, accentColor, 1);
      addFlatMarking(x, z, fallbackY, tx, tz, 1.5, 0.36, accentColor, 1);
    } else {
      for (const off of [-0.65, 0, 0.65]) {
        addFlatMarking(x + tx * off, z + tz * off, fallbackY, tx, tz, frameW * 0.52, 0.22, accentColor, 1);
      }
    }

    slowZoneCount += 1;
    slowZoneRecords.push({
      id,
      kind: isHospital ? 'hospital' : 'school',
      x,
      y: groundAt(x, z, fallbackY) + MARKING_LIFT,
      z,
      roadId: road.sourceId,
      estimated: true,
      provenance,
    });
    markedRoadIds.add(road.sourceId);
  }

  function addDirectionalArrow(wx, wz, fallbackY, fx, fz, tier = 1) {
    const yaw = Math.atan2(fx, fz);
    const yFront = groundAt(wx + fx * 1.4, wz + fz * 1.4, fallbackY);
    const yBack = groundAt(wx - fx * 1.4, wz - fz * 1.4, fallbackY);
    const yCenter = groundAt(wx, wz, fallbackY);
    const y = Math.max(yCenter, (yFront + yBack) * 0.5) + MARKING_LIFT + 0.002;
    const pitch = -Math.atan2(yFront - yBack, 2.8);

    arrowItems.push({
      x: wx - safeOriginX,
      y,
      z: wz - safeOriginZ,
      rx: pitch,
      ry: yaw,
      rz: 0,
      sx: 1,
      sy: 1,
      sz: 1,
      color: 0xf4f7fb,
      tier,
    });
  }

  function addBox(wx, wy, wz, ry, sx, sy, sz, color, tier = 1) {
    furnitureItems.push({
      x: wx - safeOriginX,
      y: wy,
      z: wz - safeOriginZ,
      rx: 0,
      ry,
      rz: 0,
      sx,
      sy,
      sz,
      color,
      tier,
    });
  }

  function addSignalLens(wx, wy, wz, ry, sx, sy, sz, rgb, tier = 0) {
    signalHeadItems.push({
      x: wx - safeOriginX,
      y: wy,
      z: wz - safeOriginZ,
      rx: 0,
      ry,
      rz: 0,
      sx,
      sy,
      sz,
      rgb,
      tier,
    });
  }

  function emitCrosswalk({ id, x, z, fallbackY, tx, tz, spanWidth, sourceRoadIds, source }) {
    const nx = -tz;
    const nz = tx;
    const usableSpan = Math.max(2.6, spanWidth);
    const stripeWidth = 0.46;
    const stripeLength = 3.2;
    const pitch = 0.90;
    const stripeCount = Math.max(3, Math.min(18, Math.floor(usableSpan / pitch)));
    const actualSpan = (stripeCount - 1) * pitch;

    for (let s = 0; s < stripeCount; s++) {
      const offset = -actualSpan * 0.5 + s * pitch;
      const sx = x + nx * offset;
      const sz = z + nz * offset;
      addFlatMarking(sx, sz, fallbackY, tx, tz, stripeWidth, stripeLength, 0xfafcff, 0);
    }

    const y = groundAt(x, z, fallbackY) + MARKING_LIFT;
    crosswalkRecords.push({
      id,
      x,
      y,
      z,
      yaw: Math.atan2(tx, tz),
      width: usableSpan,
      length: stripeLength,
      stripeCount,
      sourceRoadIds: [...sourceRoadIds],
      source,
    });
    for (const rid of sourceRoadIds) markedRoadIds.add(rid);
  }

  // ---------------------------------------------------------------------------
  // 1) Verified Intersection Crosswalks, Stop Lines, Arrows & Signal Poles
  // ---------------------------------------------------------------------------
  for (const ix of intersections) {
    for (let aIdx = 0; aIdx < ix.arms.length; aIdx++) {
      const arm = ix.arms[aIdx];
      const { road, tx, tz } = arm;
      const crosswalkDist = ix.clearRadius + 1.5;

      // Only place crosswalk if arm has physical road length supporting it
      if (arm.availableLength >= crosswalkDist + 1.4) {
        const cx = ix.x + tx * crosswalkDist;
        const cz = ix.z + tz * crosswalkDist;
        emitCrosswalk({
          id: `${ix.id}-arm-${aIdx}`,
          x: cx,
          z: cz,
          fallbackY: ix.y,
          tx,
          tz,
          spanWidth: Math.max(2.8, road.width - 0.6),
          sourceRoadIds: ix.sourceRoadIds,
          source: 'intersection',
        });

        // Approaching direction toward intersection is (-tx, -tz).
        // Right-hand side for approaching traffic (right-hand drive in Changsha):
        // approachRight = forward x up = (-tx, 0, -tz) x (0, 1, 0) = (tz, 0, -tx)
        const fx = -tx;
        const fz = -tz;
        const arX = tz;
        const arZ = -tx;

        // Stop line before crosswalk
        const stopDist = crosswalkDist + 2.25;
        if (arm.availableLength >= stopDist + 0.5) {
          const sxBase = ix.x + tx * stopDist;
          const szBase = ix.z + tz * stopDist;
          if (road.oneway === 0) {
            const halfSpan = Math.max(1.8, road.halfWidth - 0.35);
            const lateralCenter = halfSpan * 0.5 + 0.15;
            addFlatMarking(
              sxBase + arX * lateralCenter,
              szBase + arZ * lateralCenter,
              ix.y,
              tx,
              tz,
              halfSpan,
              0.42,
              0xf7f9fb,
              0
            );
          } else {
            addFlatMarking(
              sxBase,
              szBase,
              ix.y,
              tx,
              tz,
              Math.max(2.6, road.width - 0.5),
              0.42,
              0xf7f9fb,
              0
            );
          }
          markedRoadIds.add(road.sourceId);
        }

        // Directional arrows upstream of stop line
        const arrowDist = stopDist + 4.4;
        if (arm.availableLength >= arrowDist + 2.0) {
          const axBase = ix.x + tx * arrowDist;
          const azBase = ix.z + tz * arrowDist;
          const approachLanes = road.oneway === 0 ? Math.max(1, Math.floor(road.lanes / 2)) : road.lanes;
          const halfSpan = road.oneway === 0 ? road.halfWidth - 0.25 : road.width - 0.5;
          const laneW = halfSpan / approachLanes;

          for (let l = 0; l < approachLanes; l++) {
            const lateral =
              road.oneway === 0
                ? 0.25 + (l + 0.5) * laneW
                : -road.halfWidth + 0.25 + (l + 0.5) * laneW;
            addDirectionalArrow(
              axBase + arX * lateral,
              azBase + arZ * lateral,
              ix.y,
              fx,
              fz,
              l === 0 ? 0 : 1
            );
          }
          markedRoadIds.add(road.sourceId);
        }

        // Pedestrian-crossing advance warning diamond upstream of stop line (GB 5768.3)
        const diamondDist = stopDist + SEMANTIC_MARKING_SPECS.diamondLeadFromStop;
        if (arm.availableLength >= diamondDist + 2.2) {
          const dxBase = ix.x + tx * diamondDist;
          const dzBase = ix.z + tz * diamondDist;
          const diamondLateral = road.oneway === 0 ? Math.max(1.2, road.halfWidth * 0.5) : 0;
          addPedestrianWarningDiamond(
            dxBase + arX * diamondLateral,
            dzBase + arZ * diamondLateral,
            ix.y,
            fx,
            fz,
            1
          );
          markedRoadIds.add(road.sourceId);
        }
      }
    }

    // Modern minimalist cantilever traffic signal poles at intersection corners
    if (ix.hasMajor || ix.arms.length >= 3) {
      const poleStep = ix.arms.length >= 4 ? 1 : 1;
      for (let aIdx = 0; aIdx < ix.arms.length; aIdx += poleStep) {
        const arm = ix.arms[aIdx];
        if (!arm.road.isMajor && ix.arms.length < 3) continue;
        const { tx, tz, road } = arm;
        // Place pole on the right sidewalk corner of the approaching traffic
        const arX = tz;
        const arZ = -tx;
        const poleAlong = ix.clearRadius + 0.9;
        const poleSide = road.halfWidth + 0.95;
        const px = ix.x + tx * poleAlong + arX * poleSide;
        const pz = ix.z + tz * poleAlong + arZ * poleSide;
        const py = groundAt(px, pz, ix.y);

        const poleYaw = Math.atan2(tx, tz);
        const tier = aIdx < 2 ? 0 : 1;
        signalPoleCount += 1;

        // Base plinth
        addBox(px, py + 0.18, pz, poleYaw, 0.44, 0.36, 0.44, 0x3a414a, tier);
        // Vertical gunmetal mast
        addBox(px, py + 3.05, pz, poleYaw, 0.18, 5.7, 0.18, 0x2b313a, tier);
        // Horizontal cantilever arm reaching inward over approaching lanes (-arX, -arZ)
        const armReach = clamp(road.halfWidth * 0.85, 2.4, 4.6);
        const armMidX = px - arX * (armReach * 0.5);
        const armMidZ = pz - arZ * (armReach * 0.5);
        const armYaw = Math.atan2(-arX, -arZ);
        addBox(armMidX, py + 5.55, armMidZ, armYaw, 0.14, 0.16, armReach, 0x313842, tier);

        // Overhead signal housing facing oncoming traffic (+tx, +tz)
        const headX = px - arX * (armReach * 0.78);
        const headZ = pz - arZ * (armReach * 0.78);
        addBox(headX, py + 5.18, headZ, poleYaw, 0.38, 1.06, 0.28, 0x161a20, tier);

        // Signal phase: X-axis arms green, Z-axis arms red (matches Changsha axis convention)
        const isXAxis = Math.abs(tx) >= Math.abs(tz);
        const redRGB = isXAxis ? [0.16, 0.04, 0.04] : [2.45, 0.24, 0.18];
        const amberRGB = [0.18, 0.12, 0.03];
        const greenRGB = isXAxis ? [0.18, 2.40, 0.78] : [0.04, 0.16, 0.08];

        // 3 lenses on front face (+tx, +tz direction toward approaching drivers)
        const lensForward = 0.15;
        const lx = headX + tx * lensForward;
        const lz = headZ + tz * lensForward;
        addSignalLens(lx, py + 5.48, lz, poleYaw, 0.22, 0.22, 0.06, redRGB, tier);
        addSignalLens(lx, py + 5.18, lz, poleYaw, 0.22, 0.22, 0.06, amberRGB, tier);
        addSignalLens(lx, py + 4.88, lz, poleYaw, 0.22, 0.22, 0.06, greenRGB, tier);

        // Secondary pedestrian signal box on vertical post
        const pedX = px + tx * 0.16;
        const pedZ = pz + tz * 0.16;
        addBox(pedX, py + 3.0, pedZ, poleYaw, 0.26, 0.62, 0.20, 0x161a20, 1);
        addSignalLens(pedX + tx * 0.11, py + 3.14, pedZ + tz * 0.11, poleYaw, 0.16, 0.16, 0.05, isXAxis ? [2.1, 0.25, 0.18] : [0.15, 0.04, 0.04], 1);
        addSignalLens(pedX + tx * 0.11, py + 2.86, pedZ + tz * 0.11, poleYaw, 0.16, 0.16, 0.05, isXAxis ? [0.04, 0.14, 0.07] : [0.18, 2.15, 0.75], 1);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2) Validated Explicit Mid-Block Crossings
  // ---------------------------------------------------------------------------
  for (const cx of validatedCrossings) {
    emitCrosswalk({
      id: cx.id,
      x: cx.x,
      z: cx.z,
      fallbackY: cx.y,
      tx: cx.tx,
      tz: cx.tz,
      spanWidth: cx.width,
      sourceRoadIds: cx.sourceRoadIds,
      source: 'crossing',
    });

    // Stop lines & advance warning diamonds on both sides of mid-block crosswalk
    const stopOffset = 2.4;
    const diamondOffset = stopOffset + SEMANTIC_MARKING_SPECS.diamondLeadFromStop;
    const arX = cx.tz;
    const arZ = -cx.tx;
    for (const dir of [-1, 1]) {
      const sx = cx.x + cx.tx * dir * stopOffset;
      const sz = cx.z + cx.tz * dir * stopOffset;
      addFlatMarking(sx, sz, cx.y, cx.tx, cx.tz, Math.max(2.6, cx.width * 0.9), 0.36, 0xf7f9fb, 0);

      const dx = cx.x + cx.tx * dir * diamondOffset;
      const dz = cx.z + cx.tz * dir * diamondOffset;
      const nearIx = intersections.some(
        (ix) => Math.hypot(ix.x - dx, ix.z - dz) <= ix.clearRadius + 3.5
      );
      if (!nearIx && cx.road.totalLength >= diamondOffset * 2 + 4) {
        const lat = cx.road.oneway === 0 ? Math.max(1.1, cx.road.halfWidth * 0.45) * dir : 0;
        addPedestrianWarningDiamond(dx + arX * lat, dz + arZ * lat, cx.y, -cx.tx * dir, -cx.tz * dir, 1);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3) Longitudinal Road Markings (Double Yellow, White Dashes, Edge Lines)
  //    & Sidewalk Stone Tree Pits / Low Curb Dividers
  // ---------------------------------------------------------------------------
  for (const road of roads) {
    for (const seg of road.segments) {
      const { a, b, tx, tz, length } = seg;
      const nx = -tz;
      const nz = tx;

      // Compute blocked intervals along this segment where intersections or crossings sit
      const blockedMarkings = [];
      const blockedFurniture = [];

      for (const ix of intersections) {
        const info = pointToSegmentDistance(ix.x, ix.z, seg);
        if (info.dist <= ix.clearRadius + road.halfWidth + 2.0) {
          const padMark = ix.clearRadius + 3.6;
          const padFurn = ix.clearRadius + 5.5;
          blockedMarkings.push([info.proj - padMark, info.proj + padMark]);
          blockedFurniture.push([info.proj - padFurn, info.proj + padFurn]);
        }
      }
      for (const cx of validatedCrossings) {
        const info = pointToSegmentDistance(cx.x, cx.z, seg);
        if (info.dist <= road.halfWidth + 1.5) {
          blockedMarkings.push([info.proj - 2.6, info.proj + 2.6]);
          blockedFurniture.push([info.proj - 3.5, info.proj + 3.5]);
        }
      }

      const openMarkIntervals = subtractIntervals(0, length, blockedMarkings);

      for (const [s0, s1] of openMarkIntervals) {
        const span = s1 - s0;
        if (span < 1.5) continue;

        // 3a) Centerline: double yellow solid on two-way roads >= 6m, single yellow on 4.5..6m
        if (road.oneway === 0 && road.width >= 4.5) {
          const pieceLen = Math.min(7.5, span);
          const count = Math.max(1, Math.ceil(span / pieceLen));
          const step = span / count;
          const isDouble = road.width >= 6.0;
          const offsets = isDouble ? [-0.14, 0.14] : [0];

          for (let k = 0; k < count; k++) {
            const d = s0 + (k + 0.5) * step;
            const frac = d / length;
            const baseX = a.x + tx * d;
            const baseZ = a.z + tz * d;
            const baseY = a.y + (b.y - a.y) * frac;
            for (const off of offsets) {
              addFlatMarking(
                baseX + nx * off,
                baseZ + nz * off,
                baseY,
                tx,
                tz,
                0.13,
                step - 0.04,
                0xf4c430,
                0
              );
            }
          }
          markedRoadIds.add(road.sourceId);
        }

        // 3b) White dashed lane dividers
        const laneDividers = [];
        if (road.oneway === 0 && road.lanes >= 4) {
          const halfLanes = Math.floor(road.lanes / 2);
          const laneW = (road.halfWidth - 0.2) / halfLanes;
          for (let l = 1; l < halfLanes; l++) {
            const off = l * laneW;
            laneDividers.push(-off, off);
          }
        } else if (road.oneway !== 0 && road.lanes >= 2) {
          const laneW = (road.width - 0.4) / road.lanes;
          for (let l = 1; l < road.lanes; l++) {
            laneDividers.push(-road.halfWidth + 0.2 + l * laneW);
          }
        }

        if (laneDividers.length > 0) {
          const dashLen = 3.4;
          const dashPitch = 8.4;
          for (let d = s0 + 1.8; d <= s1 - 1.8; d += dashPitch) {
            const actualLen = Math.min(dashLen, s1 - d);
            if (actualLen < 1.0) continue;
            const midD = d + actualLen * 0.5;
            const frac = midD / length;
            const baseX = a.x + tx * midD;
            const baseZ = a.z + tz * midD;
            const baseY = a.y + (b.y - a.y) * frac;
            for (const off of laneDividers) {
              addFlatMarking(
                baseX + nx * off,
                baseZ + nz * off,
                baseY,
                tx,
                tz,
                0.13,
                actualLen,
                0xf3f6fa,
                0
              );
            }
          }
          markedRoadIds.add(road.sourceId);
        }

        // 3c) White curbside edge lines on wide arterials + bike-lane dashed dividers
        if (road.width >= 9.0) {
          const pieceLen = Math.min(9.0, span);
          const count = Math.max(1, Math.ceil(span / pieceLen));
          const step = span / count;
          const edgeOff = road.halfWidth - 0.24;
          for (let k = 0; k < count; k++) {
            const d = s0 + (k + 0.5) * step;
            const frac = d / length;
            const baseX = a.x + tx * d;
            const baseZ = a.z + tz * d;
            const baseY = a.y + (b.y - a.y) * frac;
            for (const side of [-1, 1]) {
              addFlatMarking(
                baseX + nx * edgeOff * side,
                baseZ + nz * edgeOff * side,
                baseY,
                tx,
                tz,
                0.12,
                step - 0.05,
                0xdce3ec,
                1
              );
            }
          }
          markedRoadIds.add(road.sourceId);
        }

        // Non-motorized / bike-lane dashed divider (estimated 1.65m from carriageway edge)
        if ((road.width >= 9.0 || road.hasCycleway) && road.halfWidth >= 2.6) {
          const bikeOff = Math.max(1.4, road.halfWidth - SEMANTIC_MARKING_SPECS.bikeLaneInset);
          const dashLen = SEMANTIC_MARKING_SPECS.bikeDashLength;
          const dashPitch = SEMANTIC_MARKING_SPECS.bikeDashPitch;
          for (let d = s0 + 1.4; d <= s1 - 1.4; d += dashPitch) {
            const actualLen = Math.min(dashLen, s1 - d);
            if (actualLen < 0.8) continue;
            const midD = d + actualLen * 0.5;
            const frac = midD / length;
            const baseX = a.x + tx * midD;
            const baseZ = a.z + tz * midD;
            const baseY = a.y + (b.y - a.y) * frac;
            for (const side of [-1, 1]) {
              addFlatMarking(
                baseX + nx * bikeOff * side,
                baseZ + nz * bikeOff * side,
                baseY,
                tx,
                tz,
                SEMANTIC_MARKING_SPECS.bikeDashWidth,
                actualLen,
                0xeaf1fa,
                1
              );
              bikeLaneDashCount += 1;
            }
          }
          markedRoadIds.add(road.sourceId);
        }
      }

      // 3d) Sidewalk stone tree pits & low curb dividers on major / wide roads
      if (road.isMajor || road.width >= 7.0) {
        const openFurnIntervals = subtractIntervals(0, length, blockedFurniture);
        const segYaw = Math.atan2(tx, tz);

        for (const [s0, s1] of openFurnIntervals) {
          const span = s1 - s0;
          if (span < 4.0) continue;

          // Low stone curb divider segments along carriageway edge
          const curbStep = 4.2;
          for (let d = s0 + 2.0; d <= s1 - 2.0; d += curbStep) {
            const frac = d / length;
            const baseX = a.x + tx * d;
            const baseZ = a.z + tz * d;
            const baseY = a.y + (b.y - a.y) * frac;

            for (const side of [-1, 1]) {
              const cx = baseX + nx * (road.halfWidth + 0.14) * side;
              const cz = baseZ + nz * (road.halfWidth + 0.14) * side;
              if (pointNearOtherCarriageway(cx, cz, road, roads, 0.45)) continue;
              const cy = groundAt(cx, cz, baseY);
              addBox(cx, cy + 0.08, cz, segYaw, 0.22, 0.16, 3.85, 0x9aa1a8, 1);
              curbCount += 1;
            }
          }

          // Voxel stone tree pits spaced every 14m along sidewalk verge
          const pitSpacing = 14.0;
          let pitIndex = 0;
          for (let d = s0 + 4.0; d <= s1 - 4.0; d += pitSpacing) {
            const frac = d / length;
            const baseX = a.x + tx * d;
            const baseZ = a.z + tz * d;
            const baseY = a.y + (b.y - a.y) * frac;
            const pitTier = pitIndex % 2 === 0 ? 0 : 2;
            pitIndex += 1;

            for (const side of [-1, 1]) {
              const px = baseX + nx * (road.halfWidth + 1.05) * side;
              const pz = baseZ + nz * (road.halfWidth + 1.05) * side;
              if (pointNearOtherCarriageway(px, pz, road, roads, 0.95)) continue;
              const py = groundAt(px, pz, baseY);

              // 4-sided stone tree pit collar (1.42m x 1.42m, rim 0.16m, height 0.18m)
              const rimH = 0.18;
              const rimY = py + rimH * 0.5;
              const halfPit = 0.63;
              // Front & back rims (across)
              addBox(px + tx * halfPit, rimY, pz + tz * halfPit, segYaw, 1.42, rimH, 0.16, 0x899098, pitTier);
              addBox(px - tx * halfPit, rimY, pz - tz * halfPit, segYaw, 1.42, rimH, 0.16, 0x899098, pitTier);
              // Left & right rims (along)
              addBox(px + nx * halfPit, rimY, pz + nz * halfPit, segYaw, 0.16, rimH, 1.10, 0x7d848c, pitTier);
              addBox(px - nx * halfPit, rimY, pz - nz * halfPit, segYaw, 0.16, rimH, 1.10, 0x7d848c, pitTier);
              // Recessed dark soil / grate bed
              addBox(px, py + 0.035, pz, segYaw, 1.12, 0.07, 1.12, 0x3b3731, pitTier);
              treePitCount += 1;
            }
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3e) School / Hospital Slow-Zone Ground Markings (authored-local & road-tag)
  // ---------------------------------------------------------------------------
  if (Array.isArray(rawSlowZones) && roads.length > 0) {
    for (let i = 0; i < rawSlowZones.length; i++) {
      const zone = rawSlowZones[i];
      if (!zone || typeof zone !== 'object') continue;
      const pt = normalizePoint(zone.point ?? zone.position ?? zone);
      if (!pt) continue;
      const rawKind = String(zone.kind ?? zone.type ?? '').toLowerCase();
      const kind = rawKind === 'hospital' || HOSPITAL_NAME_RE.test(String(zone.name ?? ''))
        ? 'hospital'
        : rawKind === 'school' || SCHOOL_NAME_RE.test(String(zone.name ?? ''))
          ? 'school'
          : null;
      if (!kind) continue;

      let bestMatch = null;
      for (const road of roads) {
        if (zone.roadId && road.sourceId !== String(zone.roadId).trim()) continue;
        const match = findClosestOnRoad(pt, road);
        if (match && (!bestMatch || match.info.dist < bestMatch.info.dist)) bestMatch = match;
      }
      if (!bestMatch) continue;
      const nearIx = intersections.some(
        (ix) => Math.hypot(ix.x - bestMatch.info.x, ix.z - bestMatch.info.z) <= ix.clearRadius + 3.0
      );
      if (nearIx) continue;
      emitSlowZoneMarking({
        id: zone.id != null ? String(zone.id) : `slow-zone-${i}`,
        kind,
        x: bestMatch.info.x,
        z: bestMatch.info.z,
        fallbackY: bestMatch.info.y,
        tx: bestMatch.seg.tx,
        tz: bestMatch.seg.tz,
        road: bestMatch.road,
        provenance: zone.provenance === 'estimated' ? 'estimated' : 'authored-local',
      });
    }
  }

  // Also infer slow zones from tagged/named school or hospital roads (estimated-road-tag)
  for (const road of roads) {
    const tags = road.sourceTags ?? {};
    const inferredKind =
      tags.hospital_zone === 'yes' || HOSPITAL_NAME_RE.test(road.name)
        ? 'hospital'
        : tags.school_zone === 'yes' || SCHOOL_NAME_RE.test(road.name)
          ? 'school'
          : null;
    if (!inferredKind || road.totalLength < 14) continue;
    if (slowZoneRecords.some((z) => z.roadId === road.sourceId)) continue;
    const midSeg = road.segments[Math.floor(road.segments.length / 2)];
    if (!midSeg || midSeg.length < 8) continue;
    const mx = (midSeg.a.x + midSeg.b.x) * 0.5;
    const mz = (midSeg.a.z + midSeg.b.z) * 0.5;
    const my = (midSeg.a.y + midSeg.b.y) * 0.5;
    const nearIx = intersections.some((ix) => Math.hypot(ix.x - mx, ix.z - mz) <= ix.clearRadius + 3.5);
    if (nearIx) continue;
    emitSlowZoneMarking({
      id: `slow-zone-road-${road.sourceId}`,
      kind: inferredKind,
      x: mx,
      z: mz,
      fallbackY: my,
      tx: midSeg.tx,
      tz: midSeg.tz,
      road,
      provenance: 'estimated-road-tag',
    });
  }

  // ---------------------------------------------------------------------------
  // 4) Build ≤ 4 Batched InstancedMeshes (≤ 2 markings + ≤ 2 furniture/signals)
  // ---------------------------------------------------------------------------
  const group = new THREE.Group();
  group.name = 'street-semantics-layer';
  group.userData = { ...DECORATIVE_USER_DATA };
  group.raycast = NOOP_RAYCAST;

  const markingMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.06,
    emissive: new THREE.Color(0x28303b),
    emissiveIntensity: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });

  const furnitureMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.18,
  });

  const signalMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.15, 1.15, 1.15),
    toneMapped: false,
  });

  const batches = [];
  const geometries = [];
  const materials = [markingMaterial, furnitureMaterial, signalMaterial];

  if (markingItems.length > 0) {
    const planeGeom = new THREE.PlaneGeometry(1, 1);
    planeGeom.rotateX(-Math.PI / 2);
    geometries.push(planeGeom);
    const batch = buildInstancedBatch({
      name: 'street-semantics-markings',
      geometry: planeGeom,
      material: markingMaterial,
      items: markingItems,
      qualityTier: currentQuality,
    });
    batches.push(batch);
    group.add(batch.mesh);
  }

  if (arrowItems.length > 0) {
    const arrowGeom = buildDirectionalArrowGeometry();
    geometries.push(arrowGeom);
    const batch = buildInstancedBatch({
      name: 'street-semantics-arrows',
      geometry: arrowGeom,
      material: markingMaterial,
      items: arrowItems,
      qualityTier: currentQuality,
    });
    batches.push(batch);
    group.add(batch.mesh);
  }

  if (furnitureItems.length > 0) {
    const boxGeom = new THREE.BoxGeometry(1, 1, 1);
    geometries.push(boxGeom);
    const batch = buildInstancedBatch({
      name: 'street-semantics-furniture',
      geometry: boxGeom,
      material: furnitureMaterial,
      items: furnitureItems,
      qualityTier: currentQuality,
    });
    batches.push(batch);
    group.add(batch.mesh);
  }

  if (signalHeadItems.length > 0) {
    const lensGeom = new THREE.BoxGeometry(1, 1, 1);
    geometries.push(lensGeom);
    const batch = buildInstancedBatch({
      name: 'street-semantics-signals',
      geometry: lensGeom,
      material: signalMaterial,
      items: signalHeadItems,
      qualityTier: currentQuality,
      isHDR: true,
    });
    batches.push(batch);
    group.add(batch.mesh);
  }

  const majorRoads = roads.filter((r) => r.isMajor);
  const majorMarkedCount = majorRoads.filter((r) => markedRoadIds.has(r.sourceId)).length;
  const eligibleRoadCount = roads.length;
  const markedRoadCount = roads.filter((r) => markedRoadIds.has(r.sourceId)).length;

  function applyState() {
    const wet = isWetWeather(currentWeather);
    const glowClamped = clamp(Number(currentGlow) || 0, 0, 1.5);

    // Wet night roads: lower roughness for SSR reflections & subtly lift paint readability
    markingMaterial.roughness = wet ? 0.18 : 0.42;
    markingMaterial.metalness = wet ? 0.14 : 0.06;
    markingMaterial.emissiveIntensity = 0.06 + glowClamped * 0.24 + (wet ? 0.08 : 0);

    // Furniture slightly glossier in rain
    furnitureMaterial.roughness = wet ? 0.42 : 0.72;

    // HDR traffic signal heads: crisp in daylight, vivid HDR beacon at night/rain
    const signalGain = 1.15 + glowClamped * 0.75 + (wet ? 0.25 : 0);
    signalMaterial.color.setRGB(signalGain, signalGain, signalGain);

    for (const b of batches) {
      const count = b.tierCounts[currentQuality] ?? b.total;
      b.mesh.count = count;
      b.mesh.visible = count > 0;
    }
  }

  applyState();

  function update({ glow, weather, qualityTier } = {}) {
    if (disposed) return;
    if (glow !== undefined) currentGlow = glow;
    if (weather !== undefined) currentWeather = weather;
    if (qualityTier !== undefined) currentQuality = normalizeQualityTier(qualityTier);
    applyState();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const b of batches) {
      b.mesh.count = 0;
      b.mesh.visible = false;
      if (b.mesh.parent) b.mesh.parent.remove(b.mesh);
      b.mesh.dispose?.();
    }
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    group.clear();
  }

  const stats = Object.freeze({
    drawCalls: batches.length,
    roadCount: Array.isArray(rawRoads) ? rawRoads.length : 0,
    eligibleRoadCount,
    markedRoadCount,
    markingCoverage: eligibleRoadCount > 0 ? markedRoadCount / eligibleRoadCount : 1,
    majorRoadCount: majorRoads.length,
    majorMarkedCount,
    majorMarkingCoverage: majorRoads.length > 0 ? majorMarkedCount / majorRoads.length : 1,
    markingsCount: markingItems.length,
    arrowCount: arrowItems.length,
    crosswalkCount: crosswalkRecords.length,
    intersectionCount: intersections.length,
    treePitCount,
    curbCount,
    signalPoleCount,
    signalHeadCount: signalHeadItems.length,
    pedestrianDiamondCount,
    bikeLaneDashCount,
    slowZoneCount,
    estimated: true,
    pointLightCount: 0,
    qualityRank: QUALITY_RANK[currentQuality],
  });

  return {
    group,
    update,
    dispose,
    stats,
    crosswalks: crosswalkRecords,
    slowZones: slowZoneRecords,
    intersections,
    get disposed() {
      return disposed;
    },
    get state() {
      return {
        glow: currentGlow,
        weather: currentWeather,
        qualityTier: currentQuality,
        markingRoughness: markingMaterial.roughness,
        markingEmissiveIntensity: markingMaterial.emissiveIntensity,
        signalGain: signalMaterial.color.r,
      };
    },
  };
}
