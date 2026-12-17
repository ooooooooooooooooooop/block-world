// Differentiated cross-river bridge night lighting programs and under-bridge emissive
// floodlight patch simulation (pure emissive + bloom, 0 dynamic point lights, 0 rAF).

import * as THREE from 'three';
import { findReservedGLSLWords, resolveNightFactor } from './night-city-atmosphere.mjs';
import { clamp } from './util/geom.mjs';

export const BRIDGE_NIGHT_PROVENANCE = 'authored-local';

export const BRIDGE_ERA_PRESETS = Object.freeze({
  historic: Object.freeze({
    era: 'historic',
    kelvin: 2900,
    rhythm: 'warm-breath',
    lampHex: 0xffd79a,
    lampDayHex: 0xece9df,
    lampNightHex: 0xfff1d6,
    archWashHex: 0xffbf75,
    waterGlowHex: 0xffa448,
    pulseHz: 0.08,
    pulseDepth: 0.14,
    waveSpeed: 0.04,
    archRibEmissive: 0.62,
    underGlowIntensity: 1.35,
  }),
  modern: Object.freeze({
    era: 'modern',
    kelvin: 5800,
    rhythm: 'cool-river-wave',
    lampHex: 0xb8e6ff,
    lampDayHex: 0xe6eef6,
    lampNightHex: 0xe3f4ff,
    archWashHex: 0x52d6ff,
    waterGlowHex: 0x3ec8ff,
    pulseHz: 0.22,
    pulseDepth: 0.28,
    waveSpeed: 0.18,
    archRibEmissive: 0.78,
    underGlowIntensity: 1.55,
  }),
});

const NOOP_RAYCAST = () => {};

function normalizeEra(rawEra, bridgeId = '') {
  if (rawEra === 'historic' || rawEra === 'old') return 'historic';
  if (rawEra === 'modern' || rawEra === 'new') return 'modern';
  const id = String(bridgeId || '').toLowerCase();
  if (id.includes('orange') || id.includes('juzizhou') || id.includes('historic')) return 'historic';
  if (id.includes('yinpenling') || id.includes('fuyuan') || id.includes('sanchaji') || id.includes('houzishi') || id.includes('modern')) {
    return 'modern';
  }
  return 'historic';
}

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Resolves a deterministic bridge night lighting program from config/metadata.
 */
export function resolveBridgeNightProgram(bridgeInput) {
  const input = bridgeInput && typeof bridgeInput === 'object' ? bridgeInput : {};
  const np = input.nightProgram && typeof input.nightProgram === 'object' ? input.nightProgram : input;
  const bridgeId = input.id != null ? String(input.id) : np.bridgeId != null ? String(np.bridgeId) : 'bridge-default';
  const era = normalizeEra(np.era ?? input.era, bridgeId);
  const base = BRIDGE_ERA_PRESETS[era];

  return Object.freeze({
    bridgeId,
    era,
    provenance: BRIDGE_NIGHT_PROVENANCE,
    kelvin: finiteOr(np.kelvin, base.kelvin),
    rhythm: typeof np.rhythm === 'string' && np.rhythm ? np.rhythm : base.rhythm,
    lampHex: Number.isInteger(np.lampHex) ? np.lampHex : base.lampHex,
    lampDayHex: Number.isInteger(np.lampDayHex) ? np.lampDayHex : base.lampDayHex,
    lampNightHex: Number.isInteger(np.lampNightHex) ? np.lampNightHex : base.lampNightHex,
    archWashHex: Number.isInteger(np.archWashHex) ? np.archWashHex : base.archWashHex,
    waterGlowHex: Number.isInteger(np.waterGlowHex) ? np.waterGlowHex : base.waterGlowHex,
    pulseHz: clamp(finiteOr(np.pulseHz, base.pulseHz), 0.01, 2.0),
    pulseDepth: clamp(finiteOr(np.pulseDepth, base.pulseDepth), 0, 0.6),
    waveSpeed: clamp(finiteOr(np.waveSpeed, base.waveSpeed), 0, 2.0),
    archRibEmissive: clamp(finiteOr(np.archRibEmissive, base.archRibEmissive), 0, 4.0),
    underGlowIntensity: clamp(finiteOr(np.underGlowIntensity, base.underGlowIntensity), 0, 4.0),
  });
}

/**
 * Evaluates instantaneous bridge night lighting state without any scene graph mutation.
 */
export function sampleBridgeNightState(bridgeInput, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const program = resolveBridgeNightProgram(bridgeInput);

  const rawNight = Number.isFinite(opts.nightFactor)
    ? clamp(opts.nightFactor, 0, 1)
    : opts.hour != null
      ? resolveNightFactor(opts.hour)
      : 1;

  const timeSec = Number.isFinite(opts.timeSec) ? opts.timeSec : 0;
  const weatherBoost = opts.weather === 'rain' ? 1.18 : opts.weather === 'mist' ? 1.1 : 1.0;

  if (rawNight <= 0) {
    return Object.freeze({
      ...program,
      nightFactor: 0,
      pulseFactor: 1,
      lampEmissiveIntensity: 0,
      archWashIntensity: 0,
      waterGlowIntensity: 0,
    });
  }

  const wave = Math.sin(timeSec * program.pulseHz * Math.PI * 2);
  const pulseFactor = Math.round((1 - program.pulseDepth * 0.5 + program.pulseDepth * 0.5 * wave) * 1e4) / 1e4;

  return Object.freeze({
    ...program,
    nightFactor: rawNight,
    pulseFactor,
    lampEmissiveIntensity: Math.round(rawNight * 4.5 * 1e4) / 1e4,
    archWashIntensity: Math.round(rawNight * program.archRibEmissive * pulseFactor * weatherBoost * 1e4) / 1e4,
    waterGlowIntensity: Math.round(rawNight * program.underGlowIntensity * pulseFactor * weatherBoost * 1e4) / 1e4,
  });
}

function toVec3(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw)) {
    const x = Number(raw[0]);
    const y = raw.length >= 3 ? Number(raw[1]) : 0;
    const z = raw.length >= 3 ? Number(raw[2]) : Number(raw[1]);
    return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? { x, y, z } : null;
  }
  const x = Number(raw.x);
  const y = Number.isFinite(Number(raw.y)) ? Number(raw.y) : 0;
  const z = Number(raw.z);
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? { x, y, z } : null;
}

function extractSpanEndpoints(span) {
  if (!span || typeof span !== 'object') return null;
  if (Array.isArray(span.points) && span.points.length >= 2) {
    const a = toVec3(span.points[0]);
    const b = toVec3(span.points[span.points.length - 1]);
    if (a && b) {
      const width = Number.isFinite(span.width) && span.width > 2 ? span.width : 16;
      const rise = Number.isFinite(span.rise) && span.rise > 0 ? span.rise : 4.5;
      return { a, b, width, rise };
    }
  }
  const a = toVec3(span.start ?? span.fromPoint ?? span.a);
  const b = toVec3(span.end ?? span.toPoint ?? span.b);
  if (a && b) {
    const width = Number.isFinite(span.width) && span.width > 2 ? span.width : 16;
    const rise = Number.isFinite(span.rise) && span.rise > 0 ? span.rise : 4.5;
    return { a, b, width, rise };
  }
  return null;
}

/**
 * Builds under-bridge emissive patch floodlight simulation (arch soffit wash + river surface glow).
 * Strictly pure emissive + bloom: 0 dynamic point lights, 0 rAF.
 */
export function createBridgeUnderGlowPatches(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const program = resolveBridgeNightProgram({
    id: opts.bridgeId,
    era: opts.era,
    nightProgram: opts.nightProgram,
  });

  const group = new THREE.Group();
  group.name = 'bridge-under-glow-patches';
  group.userData = {
    decorative: true,
    decorativeVisual: true,
    estimated: true,
    derivedFrom: 'bridge-night-program',
    era: program.era,
  };
  group.raycast = NOOP_RAYCAST;

  const rawSpans = Array.isArray(opts.bridgeSpans) ? opts.bridgeSpans : [];
  const spans = rawSpans.map(extractSpanEndpoints).filter(Boolean);
  const waterY = Number.isFinite(opts.waterY) ? opts.waterY : 0.35;
  const tier = opts.qualityTier === 'low' || opts.qualityTier === 'medium' || opts.qualityTier === 'high'
    ? opts.qualityTier
    : 'high';
  const patchesPerSpan = tier === 'low' ? 1 : tier === 'medium' ? 2 : 3;

  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);

  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  let patchMesh = null;
  let patchCount = 0;

  if (spans.length > 0) {
    // Each span gets `patchesPerSpan` arch-soffit wash patches + `patchesPerSpan` river-reflection patches.
    const maxPatches = spans.length * patchesPerSpan * 2;
    patchMesh = new THREE.InstancedMesh(geometry, material, maxPatches);
    patchMesh.name = 'bridge-under-glow-instanced';
    patchMesh.userData = {
      decorative: true,
      decorativeVisual: true,
      estimated: true,
      derivedFrom: 'bridge-night-program',
    };
    patchMesh.raycast = NOOP_RAYCAST;

    const archColor = new THREE.Color(program.archWashHex);
    const waterColor = new THREE.Color(program.waterGlowHex);
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (const span of spans) {
      const dx = span.b.x - span.a.x;
      const dz = span.b.z - span.a.z;
      const len = Math.hypot(dx, dz);
      if (!(len > 1)) continue;
      const yaw = Math.atan2(dx, dz);
      quat.setFromAxisAngle(up, yaw);

      const segLen = Math.min(len / patchesPerSpan, 24);
      for (let i = 0; i < patchesPerSpan; i++) {
        const t = (i + 0.5) / patchesPerSpan;
        const px = span.a.x + dx * t;
        const py = span.a.y + (span.b.y - span.a.y) * t;
        const pz = span.a.z + dz * t;

        // 1. Under-arch soffit upward/downward emissive wash patch
        pos.set(px, py - Math.max(0.8, span.rise * 0.32), pz);
        scale.set(span.width * 0.72, 1, segLen * 0.85);
        mat.compose(pos, quat, scale);
        patchMesh.setMatrixAt(patchCount, mat);
        patchMesh.setColorAt(patchCount, archColor);
        patchCount++;

        // 2. River surface emissive bounce patch below the arch
        pos.set(px, waterY, pz);
        scale.set(span.width * 1.15, 1, segLen * 1.1);
        mat.compose(pos, quat, scale);
        patchMesh.setMatrixAt(patchCount, mat);
        patchMesh.setColorAt(patchCount, waterColor);
        patchCount++;
      }
    }

    patchMesh.count = patchCount;
    patchMesh.instanceMatrix.needsUpdate = true;
    if (patchMesh.instanceColor) patchMesh.instanceColor.needsUpdate = true;
    patchMesh.computeBoundingBox();
    patchMesh.computeBoundingSphere();
    group.add(patchMesh);
  }

  let currentNight = clamp(Number.isFinite(opts.nightFactor) ? opts.nightFactor : 0, 0, 1);
  let disposed = false;

  function applyState(nightFactor, timeSec = 0, weather = 'clear') {
    const state = sampleBridgeNightState(program, { nightFactor, timeSec, weather });
    currentNight = state.nightFactor;
    const visible = currentNight > 0.001 && patchCount > 0;
    group.visible = visible;
    material.opacity = visible ? clamp(state.waterGlowIntensity * 0.24, 0, 0.75) : 0;
    return state;
  }

  applyState(currentNight, 0, opts.weather);

  function update({ nightFactor, timeSec, weather } = {}) {
    if (disposed) return;
    const nextNight = Number.isFinite(nightFactor) ? clamp(nightFactor, 0, 1) : currentNight;
    applyState(nextNight, Number.isFinite(timeSec) ? timeSec : 0, weather);
  }

  function getStats() {
    return {
      drawCalls: patchMesh && patchCount > 0 ? 1 : 0,
      patchCount,
      era: program.era,
      kelvin: program.kelvin,
      nightFactor: currentNight,
      opacity: material.opacity,
      disposed,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (patchMesh) {
      group.remove(patchMesh);
      patchMesh.dispose();
      patchMesh = null;
    }
    geometry.dispose();
    material.dispose();
    group.clear();
  }

  return {
    group,
    program,
    update,
    dispose,
    getStats,
  };
}

/**
 * Emits pure GLSL helpers for shader-time-driven bridge lighting rhythms.
 */
export function buildBridgeNightPulseGLSL(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const prefix = typeof opts.prefix === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(opts.prefix)
    ? opts.prefix
    : 'bn';

  const code = /* glsl */`
float ${prefix}EvalBridgeRhythm(float spanPos, float timeSec, float pulseHz, float pulseDepth, float waveSpeed) {
  float wave = sin(spanPos * waveSpeed - timeSec * pulseHz * 6.28318) * 0.5 + 0.5;
  return mix(1.0 - pulseDepth, 1.0, wave);
}

vec3 ${prefix}EvalBridgeUnderGlow(vec3 baseCol, float spanPos, float timeSec, float nightWeight, float pulseHz, float pulseDepth, float waveSpeed) {
  if (nightWeight <= 0.0001) {
    return vec3(0.0);
  }
  float rhythm = ${prefix}EvalBridgeRhythm(spanPos, timeSec, pulseHz, pulseDepth, waveSpeed);
  return baseCol * (rhythm * nightWeight);
}
`.trim();

  const reserved = findReservedGLSLWords(code);
  if (reserved.length) {
    throw new Error(`Reserved GLSL keyword(s) in bridge night GLSL: ${reserved.join(', ')}`);
  }

  return Object.freeze({
    version: 1,
    prefix,
    code,
    entryPoints: Object.freeze({
      rhythm: `${prefix}EvalBridgeRhythm`,
      underGlow: `${prefix}EvalBridgeUnderGlow`,
    }),
  });
}
