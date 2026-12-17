export const DEFAULT_ART_PROFILE_ID = 'legacy-gen1';
export const ROUTE_B_PROFILE_ID = 'route-b-2024';
export const NEXT_GEN4_PROFILE_ID = 'next-gen4-preview';
export const NEXT_GEN5_DUSK_PROFILE_ID = 'next-gen5-dusk-preview';

export const QUALITY_TIERS = Object.freeze(['ultra', 'high', 'medium', 'low']);
export const VOXEL_EDGE_MODES = Object.freeze(['subtle', 'crisp']);

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return Object.freeze(value);
}

function createReservedGen4Slots() {
  return {
    g4a_simplifiedGI: {
      enabled: false,
      status: 'reserved',
      bounces: 0,
      probeSpacingMeters: 0,
      skyBounceWeight: 0,
      temporalBlend: 0,
    },
    g4b_volumetricAtmosphere: {
      enabled: false,
      status: 'reserved',
      raymarchSteps: 0,
      scatterAnisotropy: 0,
      riverMistHeightMeters: 0,
      aerialPerspectiveStrength: 0,
    },
    g4c_taaTiltShift: {
      enabled: false,
      status: 'reserved',
      jitterSamples: 0,
      historyClampGamma: 0,
      tiltShiftBlurPx: 0,
      focusDistanceMeters: 0,
      apertureFStop: 0,
    },
  };
}

const LEGACY_GEN1_PROFILE = deepFreeze({
  id: 'legacy-gen1',
  generation: 1,
  version: '1.0.0',
  label: 'Legacy Gen1 Baseline',
  description: 'Exact rollback profile matching the pre-Route-B lighting, LUT, AO, and HDR bloom baseline.',
  toneMapping: {
    curve: 'agx',
    preset: 'agx-punchy',
    immutable: true,
    lutEnabled: true,
    desaturationStage: 'none',
  },
  daylight: {
    lighting: {
      azimuthDeg: 145,
      elevationDeg: 55,
      top: 0x3999df,
      horizon: 0xa8dcf1,
      bottom: 0x9cbfce,
      skyLight: 0xd5edff,
      groundLight: 0xabc8e0,
      hemi: 0.66,
      fill: 0,
      key: 3.0,
      exposure: 1.04,
      keyColor: 0xfff5e6,
    },
    lut: {
      lift: [0, 0, 0],
      gamma: 1.0,
      gain: [1, 1, 0.994],
      saturation: 1.025,
      hue: 0,
      cool: 0.004,
      warm: 0.007,
    },
    albedo: {
      saturationScale: 1.0,
      grassHex: 0x58a846,
      grassWarmth: 0.0,
      facadeBaseHex: 0xcfd6de,
      facadeSilverHex: 0xc2cbd4,
      facadeLift: 0.0,
      glassTintHex: 0x7cb8d8,
      glassClarity: 0.62,
      shadowBounceHex: 0xabc8e0,
      shadowBounceStrength: 0.0,
    },
    targets: {
      avgSaturationRange: [0.35, 0.68],
      fluorescentGreenMaxRatio: 0.08,
    },
  },
  rainNight: {
    lighting: {
      azimuthDeg: 55,
      elevationDeg: 42,
      top: 0x0c142b,
      horizon: 0x304266,
      bottom: 0x293957,
      skyLight: 0x1a2340,
      groundLight: 0x1a2340,
      hemi: 0.18,
      rainHemiMultiplier: 1.55,
      fill: 0.02,
      key: 0.15,
      rainKeyMultiplier: 0.22,
      exposure: 1.1,
      keyColor: 0xbcd1ff,
      streetScatterFloor: 0.0,
    },
    lut: {
      lift: [0, 0, 0.002],
      gamma: 0.975,
      gain: [1.016, 0.983, 1.048],
      saturation: 1.15,
      hue: -3,
      cool: 0.03,
      warm: 0.006,
    },
    neonSpill: {
      purpleHex: 0x9b5de5,
      cyanHex: 0x00d4ff,
      intensity: 0.25,
      radiusMeters: 8,
      groundReflectance: 0.22,
    },
    bloom: {
      mips: 6,
      threshold: 1.0,
      knee: 0.5,
      strength: 2.8,
      coarseWeights: [0.9, 0.9, 0.72, 0.58, 0.5],
      softShoulderWeight: 0.35,
    },
    targets: {
      darkPixelMaxRatio: 0.92,
      midtoneMinRatio: 0.08,
    },
  },
  ao: {
    mode: 'single-scale',
    byTier: {
      ultra: {
        enabled: true,
        nearRadius: 2.4,
        farRadius: 2.4,
        transitionStartMeters: 30,
        transitionEndMeters: 95,
        strength: 0.64,
        fadeStart: 95,
        fadeEnd: 150,
        slices: 2,
        taps: 3,
      },
      high: {
        enabled: true,
        nearRadius: 2.4,
        farRadius: 2.4,
        transitionStartMeters: 30,
        transitionEndMeters: 95,
        strength: 0.64,
        fadeStart: 95,
        fadeEnd: 150,
        slices: 2,
        taps: 3,
      },
      medium: {
        enabled: true,
        nearRadius: 2.4,
        farRadius: 2.4,
        transitionStartMeters: 25,
        transitionEndMeters: 80,
        strength: 0.56,
        fadeStart: 85,
        fadeEnd: 135,
        slices: 2,
        taps: 2,
      },
      low: {
        enabled: false,
        nearRadius: 0,
        farRadius: 0,
        transitionStartMeters: 0,
        transitionEndMeters: 0,
        strength: 0,
        fadeStart: 0,
        fadeEnd: 0,
        slices: 0,
        taps: 0,
      },
    },
  },
  voxelEdges: {
    defaultMode: 'subtle',
    modes: {
      subtle: {
        enabled: false,
        strength: 0.0,
        widthPx: 0.0,
        angleThresholdDeg: 35,
        highlightBoost: 0.0,
      },
      crisp: {
        enabled: false,
        strength: 0.0,
        widthPx: 0.0,
        angleThresholdDeg: 30,
        highlightBoost: 0.0,
      },
    },
  },
  layerBudgets: {
    byTier: {
      ultra: {
        nearMeters: 75,
        midMeters: 165,
        farMeters: 280,
        cullMeters: 340,
        maxDrawCalls: 48,
        maxTriangles: 180000,
        maxInstances: 16000,
        maxMemoryMB: 48,
      },
      high: {
        nearMeters: 60,
        midMeters: 135,
        farMeters: 230,
        cullMeters: 280,
        maxDrawCalls: 36,
        maxTriangles: 130000,
        maxInstances: 12000,
        maxMemoryMB: 36,
      },
      medium: {
        nearMeters: 45,
        midMeters: 105,
        farMeters: 180,
        cullMeters: 220,
        maxDrawCalls: 24,
        maxTriangles: 80000,
        maxInstances: 7500,
        maxMemoryMB: 24,
      },
      low: {
        nearMeters: 30,
        midMeters: 70,
        farMeters: 120,
        cullMeters: 150,
        maxDrawCalls: 14,
        maxTriangles: 40000,
        maxInstances: 3500,
        maxMemoryMB: 14,
      },
    },
  },
  nextGenSlots: createReservedGen4Slots(),
});

const ROUTE_B_2024_PROFILE = deepFreeze({
  id: 'route-b-2024',
  generation: 2,
  version: '2.0.0',
  label: 'Route B 2024 Voxel Benchmark (C1/C2)',
  description: '2024+ modern voxel city-builder benchmark calibrated to C1 daylight clarity and C2 luminous rain-night.',
  toneMapping: {
    curve: 'agx',
    preset: 'agx-punchy',
    immutable: true,
    lutEnabled: true,
    desaturationStage: 'upstream-albedo-and-lut',
  },
  daylight: {
    lighting: {
      azimuthDeg: 142,
      elevationDeg: 52,
      top: 0x45a3e5,
      horizon: 0xb6e3f5,
      bottom: 0xa7c9dc,
      skyLight: 0xd8eeff,
      groundLight: 0xa4c0dc,
      hemi: 0.74,
      fill: 0.08,
      key: 2.85,
      exposure: 1.06,
      keyColor: 0xfff6e8,
    },
    lut: {
      lift: [0.002, 0.003, 0.006],
      gamma: 1.01,
      gain: [1.0, 1.0, 0.996],
      saturation: 0.74,
      hue: 1,
      cool: 0.014,
      warm: 0.008,
    },
    albedo: {
      saturationScale: 0.78,
      grassHex: 0x8ea96b,
      grassWarmth: 0.24,
      facadeBaseHex: 0xebe8e1,
      facadeSilverHex: 0xdce2e8,
      facadeLift: 0.14,
      glassTintHex: 0x8ad0cc,
      glassClarity: 0.82,
      shadowBounceHex: 0x9ec0e6,
      shadowBounceStrength: 0.26,
    },
    targets: {
      avgSaturationRange: [0.28, 0.45],
      fluorescentGreenMaxRatio: 0.005,
    },
  },
  rainNight: {
    lighting: {
      azimuthDeg: 58,
      elevationDeg: 40,
      top: 0x162444,
      horizon: 0x3b5582,
      bottom: 0x2c4066,
      skyLight: 0x3c588c,
      groundLight: 0x324568,
      hemi: 0.44,
      rainHemiMultiplier: 1.38,
      fill: 0.18,
      key: 0.28,
      rainKeyMultiplier: 0.55,
      exposure: 1.16,
      keyColor: 0xc8dcff,
      streetScatterFloor: 0.14,
    },
    lut: {
      lift: [0.012, 0.015, 0.024],
      gamma: 1.04,
      gain: [1.02, 1.0, 1.06],
      saturation: 0.96,
      hue: -2,
      cool: 0.026,
      warm: 0.012,
    },
    neonSpill: {
      purpleHex: 0xb06cff,
      cyanHex: 0x3ce8f5,
      intensity: 0.68,
      radiusMeters: 16,
      groundReflectance: 0.54,
    },
    bloom: {
      mips: 6,
      threshold: 0.82,
      knee: 0.65,
      strength: 2.35,
      coarseWeights: [0.96, 0.94, 0.82, 0.66, 0.52],
      softShoulderWeight: 0.62,
    },
    targets: {
      darkPixelMaxRatio: 0.4,
      midtoneMinRatio: 0.45,
    },
  },
  ao: {
    mode: 'multi-scale',
    byTier: {
      ultra: {
        enabled: true,
        nearRadius: 1.6,
        farRadius: 5.4,
        transitionStartMeters: 24,
        transitionEndMeters: 115,
        strength: 0.72,
        fadeStart: 120,
        fadeEnd: 210,
        slices: 3,
        taps: 4,
      },
      high: {
        enabled: true,
        nearRadius: 1.8,
        farRadius: 4.6,
        transitionStartMeters: 22,
        transitionEndMeters: 100,
        strength: 0.66,
        fadeStart: 105,
        fadeEnd: 180,
        slices: 2,
        taps: 3,
      },
      medium: {
        enabled: true,
        nearRadius: 2.0,
        farRadius: 3.6,
        transitionStartMeters: 20,
        transitionEndMeters: 82,
        strength: 0.54,
        fadeStart: 85,
        fadeEnd: 145,
        slices: 2,
        taps: 2,
      },
      low: {
        enabled: false,
        nearRadius: 0,
        farRadius: 0,
        transitionStartMeters: 0,
        transitionEndMeters: 0,
        strength: 0,
        fadeStart: 0,
        fadeEnd: 0,
        slices: 0,
        taps: 0,
      },
    },
  },
  voxelEdges: {
    defaultMode: 'subtle',
    modes: {
      subtle: {
        enabled: true,
        strength: 0.22,
        widthPx: 1.0,
        angleThresholdDeg: 32,
        highlightBoost: 0.12,
      },
      crisp: {
        enabled: true,
        strength: 0.48,
        widthPx: 1.35,
        angleThresholdDeg: 26,
        highlightBoost: 0.26,
      },
    },
  },
  layerBudgets: {
    byTier: {
      ultra: {
        nearMeters: 95,
        midMeters: 210,
        farMeters: 340,
        cullMeters: 420,
        maxDrawCalls: 64,
        maxTriangles: 260000,
        maxInstances: 24000,
        maxMemoryMB: 64,
      },
      high: {
        nearMeters: 75,
        midMeters: 165,
        farMeters: 270,
        cullMeters: 330,
        maxDrawCalls: 48,
        maxTriangles: 180000,
        maxInstances: 16000,
        maxMemoryMB: 48,
      },
      medium: {
        nearMeters: 55,
        midMeters: 120,
        farMeters: 200,
        cullMeters: 245,
        maxDrawCalls: 32,
        maxTriangles: 110000,
        maxInstances: 9500,
        maxMemoryMB: 30,
      },
      low: {
        nearMeters: 35,
        midMeters: 80,
        farMeters: 135,
        cullMeters: 165,
        maxDrawCalls: 18,
        maxTriangles: 55000,
        maxInstances: 4500,
        maxMemoryMB: 18,
      },
    },
  },
  nextGenSlots: createReservedGen4Slots(),
});

const NEXT_GEN4_PREVIEW_PROFILE = deepFreeze({
  id: 'next-gen4-preview',
  generation: 4,
  version: '4.0.0-preview',
  label: 'Next Gen4 Preview (GI / Volumetrics / TAA Tilt-Shift)',
  description: 'Forward-compatible Gen4 preview extending Route B C1/C2 calibration with G4-a simplified GI, G4-b volumetric atmosphere, and G4-c TAA tilt-shift slots.',
  toneMapping: ROUTE_B_2024_PROFILE.toneMapping,
  daylight: {
    ...ROUTE_B_2024_PROFILE.daylight,
    lighting: {
      ...ROUTE_B_2024_PROFILE.daylight.lighting,
      hemi: 0.72,
      fill: 0.1,
    },
    albedo: {
      ...ROUTE_B_2024_PROFILE.daylight.albedo,
      shadowBounceStrength: 0.32,
    },
  },
  rainNight: {
    ...ROUTE_B_2024_PROFILE.rainNight,
    lighting: {
      ...ROUTE_B_2024_PROFILE.rainNight.lighting,
      streetScatterFloor: 0.16,
    },
    bloom: {
      ...ROUTE_B_2024_PROFILE.rainNight.bloom,
      softShoulderWeight: 0.68,
    },
  },
  ao: {
    mode: 'multi-scale',
    byTier: {
      ultra: {
        enabled: true,
        nearRadius: 1.4,
        farRadius: 6.2,
        transitionStartMeters: 26,
        transitionEndMeters: 130,
        strength: 0.74,
        fadeStart: 135,
        fadeEnd: 240,
        slices: 4,
        taps: 4,
      },
      high: {
        enabled: true,
        nearRadius: 1.6,
        farRadius: 5.2,
        transitionStartMeters: 24,
        transitionEndMeters: 112,
        strength: 0.68,
        fadeStart: 115,
        fadeEnd: 200,
        slices: 3,
        taps: 3,
      },
      medium: {
        enabled: true,
        nearRadius: 1.9,
        farRadius: 3.8,
        transitionStartMeters: 20,
        transitionEndMeters: 86,
        strength: 0.56,
        fadeStart: 90,
        fadeEnd: 155,
        slices: 2,
        taps: 2,
      },
      low: {
        enabled: false,
        nearRadius: 0,
        farRadius: 0,
        transitionStartMeters: 0,
        transitionEndMeters: 0,
        strength: 0,
        fadeStart: 0,
        fadeEnd: 0,
        slices: 0,
        taps: 0,
      },
    },
  },
  voxelEdges: ROUTE_B_2024_PROFILE.voxelEdges,
  layerBudgets: {
    byTier: {
      ultra: {
        nearMeters: 110,
        midMeters: 240,
        farMeters: 380,
        cullMeters: 460,
        maxDrawCalls: 72,
        maxTriangles: 320000,
        maxInstances: 30000,
        maxMemoryMB: 80,
      },
      high: {
        nearMeters: 85,
        midMeters: 185,
        farMeters: 300,
        cullMeters: 360,
        maxDrawCalls: 54,
        maxTriangles: 220000,
        maxInstances: 20000,
        maxMemoryMB: 56,
      },
      medium: {
        nearMeters: 60,
        midMeters: 130,
        farMeters: 215,
        cullMeters: 260,
        maxDrawCalls: 36,
        maxTriangles: 125000,
        maxInstances: 11000,
        maxMemoryMB: 34,
      },
      low: {
        nearMeters: 35,
        midMeters: 80,
        farMeters: 135,
        cullMeters: 165,
        maxDrawCalls: 18,
        maxTriangles: 55000,
        maxInstances: 4500,
        maxMemoryMB: 18,
      },
    },
  },
  nextGenSlots: {
    g4a_simplifiedGI: {
      enabled: true,
      status: 'preview',
      scale: 0.5,
      bounces: 1,
      probeSpacingMeters: 12,
      skyBounceWeight: 0.34,
      temporalBlend: 0.88,
      byTier: {
        ultra: { enabled: true, scale: 1.0, bounces: 1, probeSpacingMeters: 10 },
        high: { enabled: true, scale: 0.5, bounces: 1, probeSpacingMeters: 12 },
        medium: { enabled: true, scale: 0.25, bounces: 1, probeSpacingMeters: 16 },
        low: { enabled: false, scale: 0.25, bounces: 0, probeSpacingMeters: 0 },
      },
    },
    g4b_volumetricAtmosphere: {
      enabled: true,
      status: 'preview',
      scale: 0.5,
      raymarchSteps: 24,
      scatterAnisotropy: 0.62,
      riverMistHeightMeters: 28,
      aerialPerspectiveStrength: 0.38,
      daytimeMistDensityScale: 0.55,
      daytimeAerialPerspectiveScale: 0.52,
      byTier: {
        ultra: { enabled: true, scale: 0.5, raymarchSteps: 24 },
        high: { enabled: true, scale: 0.25, raymarchSteps: 16 },
        medium: { enabled: false, scale: 0.25, raymarchSteps: 0 },
        low: { enabled: false, scale: 0.25, raymarchSteps: 0 },
      },
    },
    g4c_taaTiltShift: {
      enabled: true,
      status: 'preview',
      scale: 1.0,
      taaReplacesMsaa: true,
      jitterSamples: 8,
      historyClampGamma: 1.25,
      tiltShiftBlurPx: 2.2,
      focusDistanceMeters: 85,
      apertureFStop: 4.0,
      byTier: {
        ultra: { enabled: true, scale: 1.0, taaReplacesMsaa: true, jitterSamples: 8, tiltShiftBlurPx: 2.2 },
        high: { enabled: true, scale: 1.0, taaReplacesMsaa: true, jitterSamples: 8, tiltShiftBlurPx: 1.8 },
        medium: { enabled: true, scale: 1.0, taaReplacesMsaa: true, jitterSamples: 4, tiltShiftBlurPx: 1.2 },
        low: { enabled: false, scale: 1.0, taaReplacesMsaa: false, jitterSamples: 0, tiltShiftBlurPx: 0 },
      },
    },
  },
});

export const ART_PROFILES = Object.freeze({
  [LEGACY_GEN1_PROFILE.id]: LEGACY_GEN1_PROFILE,
  [ROUTE_B_2024_PROFILE.id]: ROUTE_B_2024_PROFILE,
  [NEXT_GEN4_PREVIEW_PROFILE.id]: NEXT_GEN4_PREVIEW_PROFILE,
});

const NEXT_GEN5_DUSK_PREVIEW_PROFILE = deepFreeze({
  ...NEXT_GEN4_PREVIEW_PROFILE,
  id: NEXT_GEN5_DUSK_PROFILE_ID,
  generation: 5,
  version: '5.0.0-dusk-preview',
  label: 'Next-Gen5 Dusk & Cinematic Grade Preview',
  description:
    'Optional preview profile activating golden/blue-hour sky atmosphere, fire-cloud under-tint, starfield/moon, warm city light dome, morning Xiangjiang mist, and continuous hourly cinematic split-tone LUT.',
  skyAtmosphere: {
    enabled: true,
    goldenHourEnabled: true,
    blueHourTransition: true,
    fireCloudUnderTint: true,
    starfieldAndMoon: true,
    cityLightDome: true,
    morningRiverMist: true,
  },
  cinematicGrade: {
    enabled: true,
    continuousHourlyLut: true,
    splitTone: 'cool-shadows-warm-highlights',
    shoulderCompression: true,
  },
});

const OPTIONAL_ART_PROFILES = Object.freeze({
  [NEXT_GEN5_DUSK_PREVIEW_PROFILE.id]: NEXT_GEN5_DUSK_PREVIEW_PROFILE,
});

const ORDERED_PROFILES = Object.freeze(
  Object.values(ART_PROFILES).sort((a, b) => a.generation - b.generation || a.id.localeCompare(b.id)),
);

export function hasArtProfile(id) {
  return typeof id === 'string' && (Object.hasOwn(ART_PROFILES, id) || Object.hasOwn(OPTIONAL_ART_PROFILES, id));
}

export function getArtProfile(id = DEFAULT_ART_PROFILE_ID, { fallback = true } = {}) {
  if (typeof id === 'string') {
    if (Object.hasOwn(ART_PROFILES, id)) return ART_PROFILES[id];
    if (Object.hasOwn(OPTIONAL_ART_PROFILES, id)) return OPTIONAL_ART_PROFILES[id];
  }
  return fallback ? ART_PROFILES[DEFAULT_ART_PROFILE_ID] : null;
}

export function listArtProfiles() {
  return ORDERED_PROFILES;
}

function normalizeQualityTier(qualityTier) {
  return QUALITY_TIERS.includes(qualityTier) ? qualityTier : 'high';
}

function resolveNextGenSlots(slots, tier) {
  const allowHeavy = tier === 'ultra' || tier === 'high';
  const allowLight = tier !== 'low';
  const g4aTier = slots.g4a_simplifiedGI.byTier?.[tier];
  const g4bTier = slots.g4b_volumetricAtmosphere.byTier?.[tier];
  const g4cTier = slots.g4c_taaTiltShift.byTier?.[tier];

  const g4aActive = Boolean(slots.g4a_simplifiedGI.enabled && (g4aTier ? g4aTier.enabled : allowLight));
  const g4bActive = Boolean(slots.g4b_volumetricAtmosphere.enabled && (g4bTier ? g4bTier.enabled : allowHeavy));
  const g4cActive = Boolean(slots.g4c_taaTiltShift.enabled && (g4cTier ? g4cTier.enabled : allowLight));

  return {
    g4a_simplifiedGI: {
      ...slots.g4a_simplifiedGI,
      ...(g4aTier ?? {}),
      active: g4aActive,
    },
    g4b_volumetricAtmosphere: {
      ...slots.g4b_volumetricAtmosphere,
      ...(g4bTier ?? {}),
      active: g4bActive,
      raymarchSteps: g4bActive
        ? (g4bTier?.raymarchSteps ?? (tier === 'ultra'
          ? slots.g4b_volumetricAtmosphere.raymarchSteps
          : Math.max(12, Math.round(slots.g4b_volumetricAtmosphere.raymarchSteps * 0.67))))
        : 0,
    },
    g4c_taaTiltShift: {
      ...slots.g4c_taaTiltShift,
      ...(g4cTier ?? {}),
      active: g4cActive,
    },
  };
}

export function resolveArtProfileConfig(id = DEFAULT_ART_PROFILE_ID, qualityTier = 'high', options = {}) {
  const didFallback = !hasArtProfile(id);
  const profile = getArtProfile(id, { fallback: true });
  const tier = normalizeQualityTier(qualityTier);
  const requestedEdgeMode = options?.edgeMode;
  const edgeMode = VOXEL_EDGE_MODES.includes(requestedEdgeMode)
    ? requestedEdgeMode
    : profile.voxelEdges.defaultMode;
  const aoTier = profile.ao.byTier[tier];
  const layerBudget = profile.layerBudgets.byTier[tier];

  return deepFreeze({
    profileId: profile.id,
    requestedProfileId: typeof id === 'string' ? id : DEFAULT_ART_PROFILE_ID,
    didFallback,
    generation: profile.generation,
    version: profile.version,
    label: profile.label,
    qualityTier: tier,
    toneMapping: profile.toneMapping,
    daylight: profile.daylight,
    rainNight: profile.rainNight,
    ao: {
      mode: profile.ao.mode,
      ...aoTier,
    },
    voxelEdges: {
      mode: edgeMode,
      ...profile.voxelEdges.modes[edgeMode],
    },
    layerBudget,
    nextGenSlots: resolveNextGenSlots(profile.nextGenSlots, tier),
  });
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function collectDiffs(a, b, prefix, changes) {
  if (Object.is(a, b)) return;
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const nextPath = `${prefix}[${i}]`;
      if (i >= a.length || i >= b.length) {
        changes.push({ path: nextPath, from: a[i], to: b[i] });
      } else {
        collectDiffs(a[i], b[i], nextPath, changes);
      }
    }
    return;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const key of keys) {
      const nextPath = prefix ? `${prefix}.${key}` : key;
      collectDiffs(a[key], b[key], nextPath, changes);
    }
    return;
  }
  changes.push({ path: prefix, from: a, to: b });
}

function resolveProfileInput(input, label) {
  if (typeof input === 'string') {
    const found = getArtProfile(input, { fallback: false });
    if (!found) throw new RangeError(`Unknown art profile (${label}): ${input}`);
    return found;
  }
  if (isPlainObject(input)) return input;
  throw new TypeError(`Expected art profile id or object for ${label}`);
}

export function diffArtProfiles(a, b) {
  const profileA = resolveProfileInput(a, 'a');
  const profileB = resolveProfileInput(b, 'b');
  const changes = [];
  collectDiffs(profileA, profileB, '', changes);
  return deepFreeze({
    fromId: profileA.id ?? profileA.profileId ?? null,
    toId: profileB.id ?? profileB.profileId ?? null,
    equal: changes.length === 0,
    changeCount: changes.length,
    changes,
  });
}
