import * as THREE from 'three';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

function hashString(text) {
  let h = 2166136261;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function safeGroundY(groundAt, x, z) {
  if (typeof groundAt !== 'function' || !isFiniteNumber(x) || !isFiniteNumber(z)) return 0;
  try {
    const y = groundAt(x, z);
    return isFiniteNumber(y) ? y : 0;
  } catch {
    return 0;
  }
}

function safeNow(nowFn) {
  if (typeof nowFn !== 'function') return 0;
  try {
    const v = nowFn();
    return isFiniteNumber(v) && v >= 0 ? v : 0;
  } catch {
    return 0;
  }
}

function normalizeRouteEntry(raw, idx) {
  if (!isPlainObject(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : `route:${idx}`;
  const lineRef = typeof raw.lineRef === 'string' && raw.lineRef.trim()
    ? raw.lineRef.trim()
    : (typeof raw.ref === 'string' && raw.ref.trim() ? raw.ref.trim() : `${idx + 1}`);
  const peakMinutes = isFiniteNumber(raw.headway?.peakMinutes) && raw.headway.peakMinutes > 0
    ? raw.headway.peakMinutes : 8;
  const offPeakMinutes = isFiniteNumber(raw.headway?.offPeakMinutes) && raw.headway.offPeakMinutes > 0
    ? raw.headway.offPeakMinutes : 12;
  return {
    id,
    lineRef,
    name: typeof raw.name === 'string' && raw.name ? raw.name : `长沙公交${lineRef}路`,
    to: typeof raw.to === 'string' ? raw.to : '',
    colour: typeof raw.colour === 'string' && /^#[0-9a-f]{6}$/i.test(raw.colour) ? raw.colour : '#18866b',
    headway: {
      peakMinutes,
      offPeakMinutes,
      source: 'authored-local',
    },
  };
}

function computeArrivals(routes, nowMs) {
  const safeMs = isFiniteNumber(nowMs) && nowMs >= 0 ? nowMs : 0;
  const hour = Math.floor((safeMs / 3_600_000) % 24);
  const isPeak = (hour >= 7 && hour < 10) || (hour >= 17 && hour < 20);
  const elapsedMin = safeMs / 60_000;

  return routes.map((route) => {
    const headwayMinutes = isPeak ? route.headway.peakMinutes : route.headway.offPeakMinutes;
    const phase = ((hashString(route.id) % 89) / 89) * headwayMinutes;
    const mod = ((elapsedMin + phase) % headwayMinutes + headwayMinutes) % headwayMinutes;
    const remaining = headwayMinutes - mod;
    const minutes = Math.max(1, Math.ceil(remaining));
    return {
      routeId: route.id,
      lineRef: route.lineRef,
      to: route.to,
      colour: route.colour,
      minutes,
      imminent: remaining <= 1.2,
      headwayMinutes,
      text: `下一班约 ${minutes} 分钟`,
      source: 'authored-local',
    };
  });
}

function createElectronicBoardSurface(doc) {
  if (doc && typeof doc.createElement === 'function') {
    const canvas = doc.createElement('canvas');
    if (canvas && typeof canvas.getContext === 'function') {
      canvas.width = 512;
      canvas.height = 384;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        return {
          texture,
          paint(stopName, arrivals) {
            ctx.fillStyle = '#0d1722';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            // Changsha transit blue header bar
            ctx.fillStyle = '#155fa0';
            ctx.fillRect(0, 0, canvas.width, 64);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 28px sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(stopName, 18, 34, canvas.width - 36);

            // Route rows
            const visible = arrivals.slice(0, 5);
            if (!visible.length) {
              ctx.fillStyle = '#9fd0ff';
              ctx.font = '24px sans-serif';
              ctx.fillText('暂无线路班次信息', 24, 140);
            } else {
              visible.forEach((item, i) => {
                const y = 84 + i * 54;
                ctx.fillStyle = '#142638';
                ctx.fillRect(14, y, canvas.width - 28, 44);
                ctx.fillStyle = item.colour;
                ctx.fillRect(14, y, 88, 44);
                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 22px sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText(item.lineRef, 58, y + 23, 80);

                ctx.textAlign = 'left';
                ctx.fillStyle = '#e8f4ff';
                ctx.font = '20px sans-serif';
                ctx.fillText(item.to ? `往 ${item.to}` : '市区常规公交', 114, y + 23, 180);

                ctx.textAlign = 'right';
                ctx.fillStyle = item.imminent ? '#ffd166' : '#6ef2b8';
                ctx.font = 'bold 22px sans-serif';
                ctx.fillText(item.text, canvas.width - 24, y + 23, 180);
              });
            }

            // Footer note
            ctx.textAlign = 'left';
            ctx.fillStyle = '#7ca2c2';
            ctx.font = '15px sans-serif';
            ctx.fillText('长沙公交 · 一票制 2 元 · 时刻来源: authored-local', 18, canvas.height - 18);
            texture.needsUpdate = true;
          },
        };
      }
    }
  }

  // Headless Node fallback: deterministic self-illuminated DataTexture (no DOM / no rAF / no PointLight).
  const width = 16;
  const height = 12;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const header = y < 2;
      data[idx] = header ? 21 : 16;
      data[idx + 1] = header ? 95 : 42;
      data[idx + 2] = header ? 160 : 62;
      data[idx + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return {
    texture,
    paint(_stopName, arrivals) {
      // Encode minute pulse into bottom-right pixel for headless verification without allocating.
      const firstMin = arrivals[0]?.minutes ?? 0;
      const offset = (width * height - 1) * 4;
      data[offset + 1] = Math.min(255, 80 + firstMin * 12);
      texture.needsUpdate = true;
    },
  };
}

/**
 * Build a Changsha street bus stop kit:
 * - Modern shelter canopy, wind glass back, wooden bench, route map lightbox
 * - Classic blue-white Changsha stop pole
 * - Self-emissive electronic arrival board showing "下一班约 X 分钟" (authored-local)
 * Strictly 0 PointLight, 0 rAF, idempotent dispose().
 */
export function createBusStopKit({
  stop,
  routes = [],
  now = () => 0,
  groundAt = null,
  heading = 0,
  doc = globalThis.document,
} = {}) {
  if (!isPlainObject(stop) || !isFiniteNumber(stop.x) || !isFiniteNumber(stop.z)) {
    throw new TypeError('createBusStopKit requires a stop object with finite x and z coordinates');
  }
  if (!isFiniteNumber(heading)) {
    throw new RangeError('createBusStopKit heading must be a finite number');
  }

  const stopId = typeof stop.id === 'string' && stop.id ? stop.id : 'stop:custom';
  const stopName = typeof stop.name === 'string' && stop.name.trim() ? stop.name.trim() : '长沙公交站';
  const normalizedRoutes = Array.isArray(routes)
    ? routes.map((r, i) => normalizeRouteEntry(r, i)).filter(Boolean)
    : [];

  const root = new THREE.Group();
  root.name = `bus-stop-kit-${stopId}`;
  const baseY = safeGroundY(groundAt, stop.x, stop.z);
  root.position.set(stop.x, baseY, stop.z);
  root.rotation.y = heading;

  const geometries = [];
  const materials = [];
  const textures = [];

  const steelDarkMat = new THREE.MeshStandardMaterial({ color: 0x2c343d, roughness: 0.45, metalness: 0.55 });
  const roofTrimMat = new THREE.MeshStandardMaterial({ color: 0xdbe3e8, roughness: 0.4, metalness: 0.3 });
  const glassBackMat = new THREE.MeshStandardMaterial({
    color: 0x9ac6d8,
    roughness: 0.15,
    metalness: 0.1,
    transparent: true,
    opacity: 0.42,
  });
  const benchWoodMat = new THREE.MeshStandardMaterial({ color: 0x9b6b43, roughness: 0.78, metalness: 0.05 });
  const poleBlueMat = new THREE.MeshStandardMaterial({ color: 0x165fa2, roughness: 0.45, metalness: 0.25 });
  const poleWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf2f5f7, roughness: 0.6, metalness: 0.08 });
  const canopyLightStripMat = new THREE.MeshStandardMaterial({
    color: 0xfff3d4,
    emissive: new THREE.Color(0xffe4a8),
    emissiveIntensity: 0.85,
    roughness: 0.3,
    metalness: 0.05,
  });

  materials.push(
    steelDarkMat,
    roofTrimMat,
    glassBackMat,
    benchWoodMat,
    poleBlueMat,
    poleWhiteMat,
    canopyLightStripMat,
  );

  function addBox(parent, name, w, h, d, x, y, z, mat) {
    const geo = new THREE.BoxGeometry(w, h, d);
    geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  // 1. Bus Shelter (站亭)
  const shelterGroup = new THREE.Group();
  shelterGroup.name = 'bus-stop-shelter';
  root.add(shelterGroup);

  // Columns & base plates
  for (const x of [-2.1, 2.1]) {
    addBox(shelterGroup, `shelter-column-${x < 0 ? 'l' : 'r'}`, 0.14, 2.65, 0.14, x, 1.325, -0.68, steelDarkMat);
    addBox(shelterGroup, `shelter-foot-${x < 0 ? 'l' : 'r'}`, 0.3, 0.08, 0.3, x, 0.04, -0.68, steelDarkMat);
  }
  // Sloped canopy roof + aluminum fascia + emissive under-strip (0 PointLight)
  const roof = addBox(shelterGroup, 'shelter-canopy', 4.9, 0.14, 1.85, 0, 2.72, 0.05, steelDarkMat);
  roof.rotation.x = 0.05;
  addBox(shelterGroup, 'shelter-fascia', 4.94, 0.16, 0.06, 0, 2.74, 0.96, roofTrimMat);
  addBox(shelterGroup, 'shelter-soffit-strip', 4.3, 0.03, 0.14, 0, 2.63, 0.18, canopyLightStripMat);
  // Tempered glass windbreak & framing
  addBox(shelterGroup, 'shelter-glass-back', 4.04, 2.05, 0.04, 0, 1.48, -0.68, glassBackMat);
  addBox(shelterGroup, 'shelter-top-rail', 4.2, 0.08, 0.08, 0, 2.52, -0.68, steelDarkMat);
  addBox(shelterGroup, 'shelter-bottom-rail', 4.2, 0.08, 0.08, 0, 0.44, -0.68, steelDarkMat);
  // Waiting bench (seat slats + backrest + legs)
  addBox(shelterGroup, 'shelter-bench-seat', 2.2, 0.07, 0.42, -0.45, 0.48, -0.34, benchWoodMat);
  addBox(shelterGroup, 'shelter-bench-back', 2.2, 0.24, 0.05, -0.45, 0.78, -0.53, benchWoodMat);
  for (const bx of [-1.35, 0.45]) {
    addBox(shelterGroup, `shelter-bench-leg-${bx < 0 ? 'l' : 'r'}`, 0.07, 0.46, 0.36, bx, 0.23, -0.34, steelDarkMat);
  }

  // 2. Classic Changsha Bus Stop Pole (站杆)
  const poleGroup = new THREE.Group();
  poleGroup.name = 'bus-stop-pole';
  poleGroup.position.set(2.95, 0, 0.15);
  root.add(poleGroup);

  const poleGeo = new THREE.CylinderGeometry(0.055, 0.065, 2.85, 10);
  geometries.push(poleGeo);
  const poleShaft = new THREE.Mesh(poleGeo, poleWhiteMat);
  poleShaft.name = 'stop-pole-shaft';
  poleShaft.position.set(0, 1.425, 0);
  poleGroup.add(poleShaft);

  addBox(poleGroup, 'stop-pole-base', 0.28, 0.1, 0.28, 0, 0.05, 0, steelDarkMat);
  addBox(poleGroup, 'stop-pole-cap', 0.56, 0.34, 0.08, 0, 2.86, 0, poleBlueMat);
  addBox(poleGroup, 'stop-pole-route-plate', 0.48, 0.92, 0.06, 0, 1.85, 0, poleWhiteMat);

  // 3. Self-Emissive Electronic Arrival Display (自发光电子站牌, 0 PointLight)
  const displayGroup = new THREE.Group();
  displayGroup.name = 'bus-stop-electronic-sign';
  displayGroup.position.set(1.38, 0, -0.22);
  root.add(displayGroup);

  addBox(displayGroup, 'e-sign-housing', 0.96, 2.32, 0.22, 0, 1.16, 0, steelDarkMat);
  addBox(displayGroup, 'e-sign-header-trim', 0.98, 0.14, 0.24, 0, 2.34, 0, poleBlueMat);

  const boardSurface = createElectronicBoardSurface(doc);
  textures.push(boardSurface.texture);
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: boardSurface.texture,
    emissive: new THREE.Color(0x9fe0ff),
    emissiveMap: boardSurface.texture,
    emissiveIntensity: 0.92,
    roughness: 0.25,
    metalness: 0.05,
  });
  materials.push(screenMat);

  const screenMesh = addBox(displayGroup, 'e-sign-screen', 0.84, 1.16, 0.02, 0, 1.54, 0.115, screenMat);
  screenMesh.userData = {
    electronicBusSign: true,
    stopId,
    stopName,
    scheduleSource: 'authored-local',
  };

  let disposed = false;
  let lastArrivals = [];

  function update(explicitNowMs) {
    if (disposed) return [];
    const nowMs = isFiniteNumber(explicitNowMs) && explicitNowMs >= 0
      ? explicitNowMs
      : safeNow(now);
    const arrivals = computeArrivals(normalizedRoutes, nowMs);
    lastArrivals = arrivals;
    boardSurface.paint(stopName, arrivals);
    screenMesh.userData.lastUpdatedMs = nowMs;
    screenMesh.userData.arrivals = arrivals;
    return arrivals.map((item) => ({ ...item }));
  }

  function getDisplayState() {
    return {
      stopId,
      stopName,
      scheduleSource: 'authored-local',
      arrivals: lastArrivals.map((item) => ({ ...item })),
      disposed,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    root.removeFromParent();
    root.clear();
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
    lastArrivals = [];
  }

  // Initial synchronous render (0 rAF)
  update(safeNow(now));

  return {
    root,
    shelter: shelterGroup,
    pole: poleGroup,
    electronicSign: displayGroup,
    screenMesh,
    scheduleSource: 'authored-local',
    update,
    getDisplayState,
    dispose,
  };
}
