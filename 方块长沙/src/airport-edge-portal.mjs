import * as THREE from 'three';

const DEFAULT_PORTAL_POS = { x: 10337.457, y: 12, z: 4198.536 };

const AUTHORED_DEPARTURES = [
  { flightNo: 'CZ3128', airline: '中国南方航空', destination: '北京大兴 PKX', terminal: 'T2', scheduledHour: 8.5, runwayRef: '18L/36R' },
  { flightNo: 'HU7402', airline: '海南航空', destination: '上海虹桥 SHA', terminal: 'T2', scheduledHour: 11.25, runwayRef: '18R/36L' },
  { flightNo: 'CA1365', airline: '中国国际航空', destination: '成都天府 TFU', terminal: 'T1', scheduledHour: 14.75, runwayRef: '18L/36R' },
  { flightNo: 'MU5271', airline: '中国东方航空', destination: '广州白云 CAN', terminal: 'T2', scheduledHour: 17.5, runwayRef: '18R/36L' },
  { flightNo: 'BK2819', airline: '奥凯航空', destination: '深圳宝安 SZX', terminal: 'T1', scheduledHour: 20.5, runwayRef: '18L/36R' },
];

function finiteOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeHour(hour) {
  const n = Number(hour);
  if (!Number.isFinite(n)) return 12;
  return ((n % 24) + 24) % 24;
}

function formatClock(hourDecimal) {
  const totalMinutes = Math.round(normalizeHour(hourDecimal) * 60) % (24 * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function normalizeWeatherKey(weather) {
  if (typeof weather === 'string') return weather.trim().toLowerCase();
  if (weather && typeof weather === 'object' && typeof weather.kind === 'string') {
    return weather.kind.trim().toLowerCase();
  }
  return 'clear';
}

function createPart(geometry, material, [x, y, z], name) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.name = name;
  mesh.userData = { renderDomain: 'world-portal', authoredLocal: true };
  return mesh;
}

/**
 * East-edge Changsha Huanghua Airport Maglev Portal & Departures FIDS board.
 * - Tagged `authored-local`
 * - Exposes `flightProducts: []` extension slot (flight ticket sales disabled)
 * - Zero PointLights, zero rAF, idempotent dispose().
 */
export function createAirportEdgePortal(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const rawPos = opts.position && typeof opts.position === 'object' ? opts.position : DEFAULT_PORTAL_POS;
  const position = {
    x: finiteOr(rawPos.x, DEFAULT_PORTAL_POS.x),
    y: finiteOr(rawPos.y, DEFAULT_PORTAL_POS.y),
    z: finiteOr(rawPos.z, DEFAULT_PORTAL_POS.z),
  };

  const root = new THREE.Group();
  root.name = typeof opts.name === 'string' && opts.name ? opts.name : 'airport-edge-portal';
  root.position.set(position.x, position.y, position.z);
  root.userData = {
    renderDomain: 'world-portal',
    sourceTag: 'authored-local',
    airportIata: 'CSX',
    airportIcao: 'ZGHA',
  };

  const geometries = [];
  const materials = [];
  const trackGeo = (geo) => { geometries.push(geo); return geo; };
  const trackMat = (mat) => { materials.push(mat); return mat; };

  const concreteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc2c8cf, roughness: 0.78, metalness: 0.1 }));
  const steelMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x38434f, roughness: 0.45, metalness: 0.6 }));
  const glassMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5c89a6, roughness: 0.2, metalness: 0.3, transparent: true, opacity: 0.72 }));
  const maglevAccentMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd4222f, roughness: 0.4, metalness: 0.2 }));
  const portalGlowMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x58c4ff,
    emissive: 0x3ba8f5,
    emissiveIntensity: 0.9,
    toneMapped: false,
  }));
  const fidsScreenMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x0e1824,
    emissive: 0xf5b854,
    emissiveIntensity: 0.65,
    roughness: 0.25,
  }));

  // Maglev viaduct pier & portal arch
  root.add(createPart(trackGeo(new THREE.BoxGeometry(10, 12, 6)), concreteMat, [0, -6, 0], 'portal-viaduct-pier'));
  root.add(createPart(trackGeo(new THREE.BoxGeometry(1.4, 8.5, 1.4)), steelMat, [0, 4.25, -5.2], 'portal-pillar-north'));
  root.add(createPart(trackGeo(new THREE.BoxGeometry(1.4, 8.5, 1.4)), steelMat, [0, 4.25, 5.2], 'portal-pillar-south'));
  root.add(createPart(trackGeo(new THREE.BoxGeometry(5.6, 1.5, 12.6)), steelMat, [0, 9.2, 0], 'portal-canopy-roof'));
  root.add(createPart(trackGeo(new THREE.BoxGeometry(5.8, 0.36, 12.8)), maglevAccentMat, [0, 10.1, 0], 'portal-maglev-fascia'));
  root.add(createPart(trackGeo(new THREE.BoxGeometry(0.4, 6.6, 9.2)), glassMat, [1.2, 4.2, 0], 'portal-curtain-wall'));

  // Emissive portal threshold strips (0 PointLight)
  root.add(createPart(trackGeo(new THREE.BoxGeometry(0.28, 7.6, 0.28)), portalGlowMat, [-1.2, 4.1, -4.3], 'portal-strip-north'));
  root.add(createPart(trackGeo(new THREE.BoxGeometry(0.28, 7.6, 0.28)), portalGlowMat, [-1.2, 4.1, 4.3], 'portal-strip-south'));
  root.add(createPart(trackGeo(new THREE.BoxGeometry(0.28, 0.28, 8.9)), portalGlowMat, [-1.2, 8.0, 0], 'portal-strip-top'));

  // Departures FIDS board on concourse side
  root.add(createPart(trackGeo(new THREE.BoxGeometry(0.6, 3.2, 5.4)), steelMat, [-2.8, 3.4, 6.8], 'fids-housing'));
  root.add(createPart(trackGeo(new THREE.BoxGeometry(0.15, 2.6, 4.8)), fidsScreenMat, [-3.12, 3.4, 6.8], 'fids-screen'));

  const flightProducts = Object.freeze([]);
  let disposed = false;
  let lastClockHour = 12;
  let lastWeather = 'clear';

  function getFlightBoard(clockHour = lastClockHour, weather = lastWeather) {
    const hour = normalizeHour(clockHour);
    const w = normalizeWeatherKey(weather);
    const weatherDelay = w === 'storm' || w === 'fog';
    return AUTHORED_DEPARTURES.map(entry => {
      const diff = entry.scheduledHour - hour;
      let status = '准点';
      if (weatherDelay) status = '天气延误';
      else if (diff >= -0.25 && diff <= 0.5) status = '正在登机';
      else if (diff < -0.25) status = '已起飞';
      return {
        flightNo: entry.flightNo,
        airline: entry.airline,
        destination: entry.destination,
        terminal: entry.terminal,
        scheduledTime: formatClock(entry.scheduledHour),
        runwayRef: entry.runwayRef,
        status,
        sourceTag: 'authored-local',
      };
    });
  }

  function update(clockHour = 12, weather = 'clear') {
    if (disposed) return null;
    lastClockHour = normalizeHour(clockHour);
    lastWeather = normalizeWeatherKey(weather);
    const isNight = lastClockHour < 6 || lastClockHour >= 19;
    portalGlowMat.emissiveIntensity = isNight ? 1.5 : 0.8;
    fidsScreenMat.emissiveIntensity = isNight ? 1.15 : 0.65;
    return getFlightBoard(lastClockHour, lastWeather);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    root.parent?.remove(root);
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
  }

  return {
    root,
    sourceTag: 'authored-local',
    flightProducts,
    canPurchaseFlight: () => false,
    getFlightBoard,
    update,
    dispose,
    isDisposed: () => disposed,
  };
}
