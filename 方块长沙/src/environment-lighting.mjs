import * as THREE from 'three';
import {createLightPoolDecals, LIGHT_POOL_CAPACITY} from './light-pool-decals.mjs';

/**
 * Authored night district lighting profiles (zero PointLights: decals, emissive, ambient only).
 * - orange-isle: warm shoreline glow & walkway edge guides
 * - yuelu-academy: warm eaves & layered courtyard wall contrast
 * - pozi-street: shopfront window pools & night-market stall pools
 * - dufu-corridor: riverfront walkway & under-bridge pedestrian/vehicle contour fill
 */
export const NIGHT_DISTRICT_LIGHTING_PROFILES = Object.freeze({
  'orange-isle': Object.freeze({
    id: 'orange-isle',
    label: '橘子洲岸线暖光与步道边界',
    lampGlowScale: 1.08,
    facadeGlowScale: 0.96,
    maxEmitterIntensity: 155,
    accentColor: 0xffc478,
    secondaryColor: 0xffb45e,
    accentRange: 13.5,
    accentIntensity: 112,
    accentOffsets: Object.freeze([
      Object.freeze({ id: 'shore-e', dx: 7.5, dz: 2.0, color: 0xffc478, intensity: 112, range: 13.5 }),
      Object.freeze({ id: 'walk-n', dx: -4.0, dz: -7.0, color: 0xffb45e, intensity: 96, range: 11.5 }),
      Object.freeze({ id: 'walk-s', dx: -4.0, dz: 7.0, color: 0xffb45e, intensity: 96, range: 11.5 }),
    ]),
  }),
  'yuelu-academy': Object.freeze({
    id: 'yuelu-academy',
    label: '岳麓书院门檐与院墙层次',
    lampGlowScale: 1.04,
    facadeGlowScale: 1.02,
    maxEmitterIntensity: 145,
    accentColor: 0xffb86c,
    secondaryColor: 0xe8a45c,
    accentRange: 12.0,
    accentIntensity: 102,
    accentOffsets: Object.freeze([
      Object.freeze({ id: 'eave-gate', dx: 0.0, dz: -6.0, color: 0xffb86c, intensity: 104, range: 12.0 }),
      Object.freeze({ id: 'wall-w', dx: -6.5, dz: 3.5, color: 0xe8a45c, intensity: 88, range: 11.0 }),
      Object.freeze({ id: 'wall-e', dx: 6.5, dz: 3.5, color: 0xe8a45c, intensity: 88, range: 11.0 }),
    ]),
  }),
  'pozi-street': Object.freeze({
    id: 'pozi-street',
    label: '坡子街店窗与摊位光池',
    lampGlowScale: 1.12,
    facadeGlowScale: 1.15,
    maxEmitterIntensity: 165,
    accentColor: 0xffcf7d,
    secondaryColor: 0xffa85c,
    accentRange: 12.5,
    accentIntensity: 124,
    accentOffsets: Object.freeze([
      Object.freeze({ id: 'window-l', dx: -5.5, dz: -4.5, color: 0xffcf7d, intensity: 124, range: 12.5 }),
      Object.freeze({ id: 'stall-r', dx: 5.5, dz: 4.5, color: 0xffa85c, intensity: 118, range: 11.5 }),
      Object.freeze({ id: 'window-f', dx: 0.5, dz: -8.0, color: 0xffcf7d, intensity: 112, range: 12.0 }),
    ]),
  }),
  'dufu-corridor': Object.freeze({
    id: 'dufu-corridor',
    label: '杜甫步道与桥下人车轮廓',
    lampGlowScale: 1.06,
    facadeGlowScale: 1.04,
    maxEmitterIntensity: 150,
    accentColor: 0x9ec4ff,
    secondaryColor: 0xffcc88,
    accentRange: 13.0,
    accentIntensity: 108,
    accentOffsets: Object.freeze([
      Object.freeze({ id: 'bridge-rim', dx: 0.0, dz: -6.5, color: 0x9ec4ff, intensity: 104, range: 13.0 }),
      Object.freeze({ id: 'walk-edge', dx: 6.0, dz: 3.0, color: 0xffcc88, intensity: 108, range: 12.0 }),
      Object.freeze({ id: 'kerb-rim', dx: -6.0, dz: 4.5, color: 0x9ec4ff, intensity: 94, range: 11.5 }),
    ]),
  }),
  default: Object.freeze({
    id: 'default',
    label: '常规城区夜景',
    lampGlowScale: 1.0,
    facadeGlowScale: 1.0,
    maxEmitterIntensity: 170,
    accentColor: 0xffd296,
    secondaryColor: 0x9eb8df,
    accentRange: 0,
    accentIntensity: 0,
    accentOffsets: Object.freeze([]),
  }),
});

export function resolveNightDistrictProfile(input) {
  if (typeof input === 'string') {
    const key = input.trim().toLowerCase();
    if (Object.hasOwn(NIGHT_DISTRICT_LIGHTING_PROFILES, key)) {
      return NIGHT_DISTRICT_LIGHTING_PROFILES[key];
    }
    return NIGHT_DISTRICT_LIGHTING_PROFILES.default;
  }
  if (input && typeof input === 'object' && typeof input.district === 'string') {
    return resolveNightDistrictProfile(input.district);
  }
  return NIGHT_DISTRICT_LIGHTING_PROFILES.default;
}

/**
 * Applies highlight anti-blowout clamping and optional district-specific decal pools
 * (zero PointLights). Keeps emitter array within LIGHT_POOL_CAPACITY.
 */
export function synthesizeDistrictDecalEmitters(
  player,
  baseEmitters,
  { district = 'default', isNight = false, nightFactor = undefined, maxCapacity = LIGHT_POOL_CAPACITY } = {},
) {
  const profile = resolveNightDistrictProfile(district);
  const source = Array.isArray(baseEmitters) ? baseEmitters : [];
  const cap = Math.max(1, Math.min(LIGHT_POOL_CAPACITY, Math.floor(maxCapacity)));
  const nf = Number.isFinite(nightFactor) ? THREE.MathUtils.clamp(nightFactor, 0, 1) : (isNight ? 1 : 0);
  let highlightCappedCount = 0;
  let accentPoolCount = 0;

  const out = [];
  for (let i = 0; i < source.length; i += 1) {
    const e = source[i];
    if (!e || !(e.range > 0) || !(e.intensity > 0)) continue;
    const clampedIntensity = nf > 0.001 && e.intensity > profile.maxEmitterIntensity
      ? THREE.MathUtils.lerp(e.intensity, profile.maxEmitterIntensity, nf)
      : e.intensity;
    if (clampedIntensity < e.intensity) highlightCappedCount += 1;
    out.push(clampedIntensity === e.intensity ? e : { ...e, intensity: clampedIntensity });
  }

  if (
    nf > 0.001
    && profile.id !== 'default'
    && player
    && Number.isFinite(player.x)
    && Number.isFinite(player.z)
    && profile.accentOffsets.length > 0
  ) {
    const baseY = Number.isFinite(player.groundY) ? player.groundY : (Number.isFinite(player.y) ? player.y : 0);
    // Snap accent anchors to a 16m world grid so decals remain spatially stable while walking.
    const anchorX = Math.round(player.x / 16) * 16;
    const anchorZ = Math.round(player.z / 16) * 16;
    for (const spec of profile.accentOffsets) {
      if (out.length >= cap) break;
      out.push({
        id: `district-accent:${profile.id}:${anchorX}_${anchorZ}:${spec.id}`,
        x: anchorX + spec.dx,
        y: baseY + 4.2,
        z: anchorZ + spec.dz,
        surfaceY: baseY,
        range: spec.range,
        intensity: Math.min(spec.intensity, profile.maxEmitterIntensity) * nf,
        color: spec.color,
        districtAccent: profile.id,
      });
      accentPoolCount += 1;
    }
  }

  return {
    emitters: out,
    district: profile.id,
    accentPoolCount,
    highlightCappedCount,
  };
}

function modulateLampGlow(rawGlow, nightWeight, districtScale = 1.0) {
  const scaled = THREE.MathUtils.clamp((Number(rawGlow) || 0) * districtScale, 0, 1);
  const nf = typeof nightWeight === 'number' && Number.isFinite(nightWeight)
    ? THREE.MathUtils.clamp(nightWeight, 0, 1)
    : (nightWeight ? 1 : 0);
  if (nf <= 0.001 || scaled <= 0.85) return scaled;
  // Soft highlight shoulder blends smoothly into night so additive street light pools never hard-jump or blow out.
  const shoulder = 0.85 + (scaled - 0.85) * 0.35;
  return THREE.MathUtils.lerp(scaled, shoulder, nf);
}

export function createEnvironmentLighting(parent, {setFacadeGlow, ...decalOptions} = {}) {
  const root = new THREE.Group();
  root.name = 'shared-street-light-pool';
  root.userData = {decorative:true, estimated:true};
  const decals = createLightPoolDecals(root,decalOptions);
  parent.add(root);
  let mode = 'day', disposed = false, lampGlow = 0, facadeGlow = 0, nightFactor = 0;
  let activeDistrict = 'default', accentPoolCount = 0, highlightCappedCount = 0;
  let rawLampGlow = 0, rawFacadeGlow = 0;
  let cachedSourceEmitters = null;
  let cachedSourceLength = -1;
  let cachedNightFactor = null;
  let cachedDistrict = null;
  let cachedAnchorX = NaN;
  let cachedAnchorZ = NaN;
  let cachedSynthesized = null;

  function applyGlows() {
    const nf = THREE.MathUtils.clamp(nightFactor, 0, 1);
    const profile = resolveNightDistrictProfile(activeDistrict);
    const lampScale = THREE.MathUtils.lerp(1.0, profile.lampGlowScale, nf);
    const facadeScale = THREE.MathUtils.lerp(1.0, profile.facadeGlowScale, nf);
    lampGlow = modulateLampGlow(rawLampGlow, nf, lampScale);
    facadeGlow = THREE.MathUtils.clamp(rawFacadeGlow * facadeScale, 0, 1);
    decals.setGlow(lampGlow);
    setFacadeGlow?.(facadeGlow);
  }

  return {
    root,
    setDistrict(district) {
      const next = resolveNightDistrictProfile(district).id;
      if (next === activeDistrict) return activeDistrict;
      activeDistrict = next;
      if (!disposed) applyGlows();
      return activeDistrict;
    },
    update(player, emitters, options = undefined) {
      if (disposed) return;
      if (options?.district !== undefined) {
        activeDistrict = resolveNightDistrictProfile(options.district).id;
      }
      const nf = THREE.MathUtils.clamp(nightFactor, 0, 1);
      if (lampGlow <= 0 && nf <= 0.001) {
        accentPoolCount = 0;
        highlightCappedCount = 0;
        decals.update(player, []);
        return;
      }
      const quantizedNightFactor = Math.round(nf * 1000);
      const profile = resolveNightDistrictProfile(activeDistrict);
      const needsAccent = nf > 0.001 && profile.id !== 'default' && profile.accentOffsets.length > 0;
      const anchorX = needsAccent && player && Number.isFinite(player.x) ? Math.round(player.x / 16) * 16 : 0;
      const anchorZ = needsAccent && player && Number.isFinite(player.z) ? Math.round(player.z / 16) * 16 : 0;
      const sourceLen = Array.isArray(emitters) ? emitters.length : 0;
      const cacheHit = cachedSynthesized !== null
        && cachedSourceEmitters === emitters
        && cachedSourceLength === sourceLen
        && cachedNightFactor === quantizedNightFactor
        && cachedDistrict === activeDistrict
        && (!needsAccent || (cachedAnchorX === anchorX && cachedAnchorZ === anchorZ));
      if (!cacheHit) {
        cachedSynthesized = synthesizeDistrictDecalEmitters(player, emitters, {
          district: activeDistrict,
          isNight: nf > 0.001,
          nightFactor: nf,
          maxCapacity: decals.mesh.instanceMatrix.count,
        });
        cachedSourceEmitters = emitters;
        cachedSourceLength = sourceLen;
        cachedNightFactor = quantizedNightFactor;
        cachedDistrict = activeDistrict;
        cachedAnchorX = anchorX;
        cachedAnchorZ = anchorZ;
      }
      accentPoolCount = cachedSynthesized.accentPoolCount;
      highlightCappedCount = cachedSynthesized.highlightCappedCount;
      decals.update(player, cachedSynthesized.emitters);
    },
    setLightingSample(sample) {
      mode = sample.time;
      const nw = sample?.palette?.nightWeight;
      nightFactor = Number.isFinite(nw) ? THREE.MathUtils.clamp(nw, 0, 1) : (sample?.time === 'night' ? 1 : 0);
      rawLampGlow = Number(sample.glow.lamp) || 0;
      rawFacadeGlow = Number(sample.glow.facade) || 0;
      applyGlows();
    },
    setTime(value) {
      mode = value;
      nightFactor = value === 'night' ? 1 : 0;
      rawLampGlow = value === 'night' ? 1 : 0;
      rawFacadeGlow = value === 'night' ? 1 : 0;
      applyGlows();
    },
    evidence() {
      const {mesh,selected} = decals;
      const visible = mesh.visible ? mesh.count : 0;
      return {
        capacity:mesh.instanceMatrix.count, mode, nightFactor, disposed, visible,
        lampGlow, facadeGlow,
        district: activeDistrict,
        accentPoolCount,
        highlightCappedCount,
        pointLights: 0,
        drawCalls:Number(visible > 0), selected:visible ? selected.map(e => ({...e})) : [],
        positions:visible ? selected.map(({id,x,y,z}) => ({id,x,y,z})) : [],
      };
    },
    dispose() {
      if (disposed) return;
      decals.dispose();
      root.removeFromParent();
      cachedSourceEmitters = null;
      cachedSynthesized = null;
      disposed = true;
    },
  };
}
