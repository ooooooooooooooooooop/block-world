/**
 * Deterministic Huanghua Airport air-traffic scheduler (east-side approach/departure tracks).
 * Tracks are tagged `authored-local` and derived from real OSM runway azimuths.
 * Does NOT touch global Three.js fog; computes per-aircraft visibility & contrail attenuation.
 */

const DEG_TO_RAD = Math.PI / 180;
const DEFAULT_CLOCK_HOUR = 12;

function createPrng(seedInput) {
  let state = (Number.isFinite(Number(seedInput)) ? Math.trunc(Number(seedInput)) : 20261214) >>> 0;
  if (state === 0) state = 0x6d2b79f5;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function wrapAngleDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

function normalizeClockHour(clockHour) {
  const n = Number(clockHour);
  if (!Number.isFinite(n)) return DEFAULT_CLOCK_HOUR;
  return ((n % 24) + 24) % 24;
}

function normalizeWeather(weather) {
  if (typeof weather === 'string') {
    const key = weather.trim().toLowerCase();
    if (key === 'storm' || key === 'thunderstorm') return { kind: 'storm', rain: 1, fog: 0.55 };
    if (key === 'rain' || key === 'rainy') return { kind: 'rain', rain: 0.75, fog: 0.35 };
    if (key === 'fog' || key === 'mist') return { kind: 'fog', rain: 0.1, fog: 0.8 };
    if (key === 'overcast' || key === 'cloudy') return { kind: 'overcast', rain: 0, fog: 0.15 };
    return { kind: 'clear', rain: 0, fog: 0 };
  }
  if (weather && typeof weather === 'object') {
    const kind = typeof weather.kind === 'string' ? weather.kind.trim().toLowerCase() : 'clear';
    const rain = Number.isFinite(Number(weather.rain)) ? clamp(Number(weather.rain), 0, 1) : (kind === 'rain' ? 0.75 : kind === 'storm' ? 1 : 0);
    const fog = Number.isFinite(Number(weather.fog)) ? clamp(Number(weather.fog), 0, 1) : (kind === 'fog' ? 0.8 : 0);
    return { kind, rain, fog };
  }
  return { kind: 'clear', rain: 0, fog: 0 };
}

function normalizeRunway(raw, index) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.active === false || raw.construction === true) return null;
  const az = Number(raw.azimuthDeg);
  if (!Number.isFinite(az)) return null;
  const cx = Number(raw.center?.world?.x ?? raw.center?.x ?? raw.x);
  const cz = Number(raw.center?.world?.z ?? raw.center?.z ?? raw.z);
  if (!Number.isFinite(cx) || !Number.isFinite(cz)) return null;
  const lengthMeters = Number.isFinite(Number(raw.lengthMeters)) && Number(raw.lengthMeters) > 0
    ? Number(raw.lengthMeters)
    : 3200;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `rwy-${index}`,
    ref: typeof raw.ref === 'string' && raw.ref ? raw.ref : `${index}`,
    azimuthDeg: wrapAngleDeg(az),
    center: { x: cx, z: cz },
    lengthMeters,
  };
}

/**
 * Compute world-space unit vector from true azimuth degrees (0=North/-Z, 90=East/+X, 180=South/+Z).
 */
export function azimuthToDirection(azimuthDeg) {
  const rad = wrapAngleDeg(Number.isFinite(Number(azimuthDeg)) ? Number(azimuthDeg) : 0) * DEG_TO_RAD;
  return { x: Math.sin(rad), z: -Math.cos(rad) };
}

/**
 * Compute visibility attenuation factor (0.18..1.0) for rain/fog/night without altering global fog.
 */
export function computeAirVisibility(clockHour, weather) {
  const hour = normalizeClockHour(clockHour);
  const w = normalizeWeather(weather);
  const isNight = hour < 5.5 || hour >= 19.5;
  const isDuskOrDawn = (hour >= 5.5 && hour < 7.5) || (hour >= 17.0 && hour < 19.5);
  const timeFactor = isNight ? 0.62 : isDuskOrDawn ? 0.82 : 1.0;
  const weatherAttenuation = 1.0 - w.rain * 0.45 - w.fog * 0.48;
  return clamp(Number((timeFactor * Math.max(0.25, weatherAttenuation)).toFixed(4)), 0.18, 1.0);
}

/**
 * Create a deterministic air-traffic scheduler anchored to Huanghua Airport runways.
 */
export function createAirTrafficScheduler(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const rand = createPrng(opts.seed);
  const rawRunways = Array.isArray(opts.runways) ? opts.runways : [];
  const runways = rawRunways.map(normalizeRunway).filter(Boolean);

  const slots = [];
  const callsigns = ['CSN3128', 'CHH7402', 'CCA1365', 'CES5271', 'OKA2819', 'CSN6204'];

  runways.forEach((rwy, rwyIndex) => {
    // 3 deterministic flights per active runway: 2 approaches/departures + 1 high-altitude overflight
    for (let i = 0; i < 3; i++) {
      const isDeparture = i % 2 === 1;
      const isHighOverflight = i === 2;
      const reverseDir = rand() > 0.35 ? 0 : 180;
      const headingDeg = wrapAngleDeg(rwy.azimuthDeg + reverseDir);
      const cycleSeconds = isHighOverflight ? 140 + rand() * 30 : 95 + rand() * 25;
      const phaseOffset = rand() * cycleSeconds;
      const lateralOffset = isHighOverflight ? (rand() - 0.5) * 1400 : (rand() - 0.5) * 40;
      const strobeOffset = rand();
      const beaconOffset = rand();
      slots.push({
        id: `flight-${rwy.id}-${i}`,
        callsign: callsigns[(rwyIndex * 3 + i) % callsigns.length],
        runwayId: rwy.id,
        runwayRef: rwy.ref,
        runwayCenter: rwy.center,
        runwayLengthMeters: rwy.lengthMeters,
        headingDeg,
        mode: isHighOverflight ? 'overflight' : (isDeparture ? 'departure' : 'approach'),
        cycleSeconds,
        phaseOffset,
        lateralOffset,
        strobeOffset,
        beaconOffset,
        speedMps: isHighOverflight ? 195 + rand() * 25 : (isDeparture ? 92 + rand() * 14 : 76 + rand() * 10),
      });
    }
  });

  let elapsedSeconds = 0;
  let lastSnapshot = [];

  function evaluateSlot(slot, simTime, clockHour, weather) {
    const w = normalizeWeather(weather);
    const hour = normalizeClockHour(clockHour);
    const visibilityFactor = computeAirVisibility(hour, w);
    const isNight = hour < 6.0 || hour >= 19.0;
    const isEveningDusk = hour >= 16.8 && hour < 19.8;
    const isDawn = hour >= 5.2 && hour < 7.2;

    const dir = azimuthToDirection(slot.headingDeg);
    const right = { x: -dir.z, z: dir.x };
    const u = ((simTime + slot.phaseOffset) % slot.cycleSeconds) / slot.cycleSeconds;

    let alongMeters;
    let altitudeMeters;
    let pitchDeg;

    if (slot.mode === 'approach') {
      // Approach from -11500m behind runway center down to runway touchdown (-300m)
      alongMeters = -11500 + u * 11200;
      altitudeMeters = Math.max(28, 680 * (1 - u) + 28);
      pitchDeg = -3.2;
    } else if (slot.mode === 'departure') {
      // Liftoff from runway center (+200m) climbing out to +12500m
      alongMeters = 200 + u * 12300;
      altitudeMeters = 35 + Math.pow(u, 1.12) * 1450;
      pitchDeg = 9.5;
    } else {
      // High-altitude corridor aligned with runway axis
      alongMeters = -14000 + u * 28000;
      altitudeMeters = 2600 + Math.sin(u * Math.PI) * 300;
      pitchDeg = 0;
    }

    const x = slot.runwayCenter.x + dir.x * alongMeters + right.x * slot.lateralOffset;
    const z = slot.runwayCenter.z + dir.z * alongMeters + right.z * slot.lateralOffset;

    // Double-pulse white strobe (~1.1s period)
    const strobePhase = (simTime * 0.9 + slot.strobeOffset) % 1;
    const strobeOn = (strobePhase < 0.08) || (strobePhase >= 0.16 && strobePhase < 0.24);
    const strobeIntensity = (strobeOn ? 1.0 : 0.0) * (isNight ? 1.0 : 0.65) * visibilityFactor;

    // Anti-collision red beacon (~1.3s period)
    const beaconPhase = (simTime * 0.77 + slot.beaconOffset) % 1;
    const beaconWave = Math.max(0, Math.sin(beaconPhase * Math.PI * 2));
    const beaconOn = beaconPhase < 0.35;
    const beaconIntensity = (beaconOn ? Math.max(0.35, beaconWave) : 0.0) * visibilityFactor;

    const navBrightness = (isNight ? 1.0 : isEveningDusk || isDawn ? 0.85 : 0.45) * visibilityFactor;
    const landingLightsOn = slot.mode !== 'overflight' && altitudeMeters < 950;
    const landingIntensity = landingLightsOn ? (isNight ? 1.0 : 0.65) * visibilityFactor : 0;

    // Evening high-altitude contrails (attenuated by rain/fog)
    const contrailActive = (isEveningDusk || isDawn || slot.mode === 'overflight') && altitudeMeters >= 1100 && w.rain < 0.8;
    const contrailOpacity = contrailActive
      ? clamp((isEveningDusk ? 0.78 : isDawn ? 0.58 : 0.32) * (1 - w.rain * 0.75) * visibilityFactor, 0, 0.85)
      : 0;

    return {
      id: slot.id,
      callsign: slot.callsign,
      runwayId: slot.runwayId,
      runwayRef: slot.runwayRef,
      sourceTag: 'authored-local',
      mode: slot.mode,
      progress: Number(u.toFixed(4)),
      position: {
        x: Number(x.toFixed(3)),
        y: Number(altitudeMeters.toFixed(3)),
        z: Number(z.toFixed(3)),
      },
      headingDeg: slot.headingDeg,
      pitchDeg,
      speedMps: slot.speedMps,
      visibilityFactor,
      lights: {
        navPortRed: { active: true, color: 0xff2a2a, intensity: Number(navBrightness.toFixed(4)) },
        navStarboardGreen: { active: true, color: 0x26e65a, intensity: Number(navBrightness.toFixed(4)) },
        tailWhite: { active: true, color: 0xf4f7ff, intensity: Number(navBrightness.toFixed(4)) },
        strobe: { active: strobeOn, color: 0xffffff, phase: Number(strobePhase.toFixed(4)), intensity: Number(strobeIntensity.toFixed(4)) },
        beacon: { active: beaconOn, color: 0xff1e1e, phase: Number(beaconPhase.toFixed(4)), intensity: Number(beaconIntensity.toFixed(4)) },
        landing: { active: landingLightsOn, color: 0xfff3d6, intensity: Number(landingIntensity.toFixed(4)) },
      },
      contrail: {
        active: contrailActive,
        opacity: Number(contrailOpacity.toFixed(4)),
        lengthMeters: contrailActive ? (slot.mode === 'overflight' ? 420 : 220) : 0,
      },
    };
  }

  function update(dt = 0, clockHour = DEFAULT_CLOCK_HOUR, weather = 'clear') {
    const safeDt = Number.isFinite(Number(dt)) && Number(dt) > 0 ? Math.min(Number(dt), 10) : 0;
    elapsedSeconds += safeDt;
    lastSnapshot = slots.map(slot => evaluateSlot(slot, elapsedSeconds, clockHour, weather));
    return lastSnapshot;
  }

  function getSnapshot() {
    return lastSnapshot.slice();
  }

  function reset() {
    elapsedSeconds = 0;
    lastSnapshot = [];
  }

  return {
    sourceTag: 'authored-local',
    runwayCount: runways.length,
    flightCount: slots.length,
    update,
    getSnapshot,
    reset,
  };
}
