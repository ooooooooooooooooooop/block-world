const worldStart = Object.freeze({
  id: 'world-start',
  name: Object.freeze({zh: '城市起点', en: 'City starting point'}),
  vibe: Object.freeze({zh: '', en: ''}),
  target: Object.freeze({kind: 'world-start'}),
  sourceRef: 'world-manifest:start',
});

// Put the city's safe default first so a picker needs only the resolved list.
export function resolveSpawnPresets(descriptor) {
  const presets = descriptor?.spawnPresets;
  if (!presets?.length) return [worldStart];
  const first = presets.find(preset => preset.id === descriptor.defaultSpawnPresetId);
  return first ? [first, ...presets.filter(preset => preset !== first)] : [...presets];
}

export function pickSpawnPreset(presets, choice, rng = Math.random) {
  if (!presets?.length) return worldStart;
  if (choice === 'random') return presets[Math.floor(rng() * presets.length)] ?? presets[0];
  return presets.find(preset => preset.id === choice) ?? presets[0];
}

// Verified safe standing positions keep their exact coordinates; only initial
// camera facing is adjusted for new spawns (never overriding saved restore views).
export const SPAWN_INITIAL_ORIENTATIONS = Object.freeze({
  wuyi: Object.freeze({
    id: 'wuyi',
    mode: 'absolute',
    yaw: 3.05,
    pitch: 0.42,
    preserveRestoreCamera: true,
    basis: 'Face Wuyi Avenue bustling intersection, Heiwado curved frontage, and IFS skyline from verified wuyiStart (-2790, 93)',
  }),
  'orange-isle': Object.freeze({
    id: 'orange-isle',
    mode: 'offset',
    yawOffset: -0.34,
    pitch: 0.32,
    preserveRestoreCamera: true,
    basis: 'Clear foreground tree trunk at verified orange-isle:sculpture:arrival anchor to frame Youth Mao Zedong sculpture without moving trees or landmarks',
  }),
});

export function resolveSpawnOrientation(presetOrId, baseView = null) {
  const id = typeof presetOrId === 'string' ? presetOrId : presetOrId?.id;
  const spec = id && Object.hasOwn(SPAWN_INITIAL_ORIENTATIONS, id) ? SPAWN_INITIAL_ORIENTATIONS[id] : null;
  if (!spec) {
    return baseView ? {yaw: baseView.yaw, pitch: baseView.pitch, adjusted: false, preserveRestoreCamera: true} : null;
  }
  if (spec.mode === 'absolute') {
    return {yaw: spec.yaw, pitch: spec.pitch, adjusted: true, preserveRestoreCamera: true, basis: spec.basis};
  }
  const baseYaw = Number.isFinite(baseView?.yaw) ? baseView.yaw : 0;
  return {
    yaw: baseYaw + spec.yawOffset,
    pitch: spec.pitch,
    yawOffset: spec.yawOffset,
    adjusted: true,
    preserveRestoreCamera: true,
    basis: spec.basis,
  };
}

export function selectClearSpawnYaw(baseYaw, probeClearance, {
  offsets = [0, 0.12, -0.12, 0.24, -0.24, 0.38, -0.38, 0.56, -0.56, 0.78, -0.78, 1.05, -1.05, Math.PI / 2, -Math.PI / 2, Math.PI],
  minClearanceMeters = 5.0,
} = {}) {
  const startYaw = Number.isFinite(baseYaw) ? baseYaw : 0;
  if (typeof probeClearance !== 'function') {
    return { yaw: startYaw, rotated: false, offset: 0, centerHitDistance: Infinity, capsuleFirstHitDistance: Infinity, clear: true };
  }
  let best = null;
  for (const offset of offsets) {
    const yaw = startYaw + offset;
    const probe = probeClearance(yaw) ?? {};
    const centerHitDistance = Number.isFinite(probe.centerHitDistance) ? probe.centerHitDistance : Infinity;
    const capsuleFirstHitDistance = Number.isFinite(probe.capsuleFirstHitDistance) ? probe.capsuleFirstHitDistance : Infinity;
    const effective = Math.min(centerHitDistance, capsuleFirstHitDistance);
    const candidate = {
      yaw,
      rotated: Math.abs(offset) > 1e-9,
      offset,
      centerHitDistance,
      capsuleFirstHitDistance,
      clear: effective >= minClearanceMeters,
    };
    if (candidate.clear) return candidate;
    if (!best || effective > Math.min(best.centerHitDistance, best.capsuleFirstHitDistance)) {
      best = candidate;
    }
  }
  return best ?? { yaw: startYaw, rotated: false, offset: 0, centerHitDistance: 0, capsuleFirstHitDistance: 0, clear: false };
}

export function formatSpawnLabel(preset, locale = 'zh') {
  const language = /^en(?:-|$)/i.test(locale) ? 'en' : 'zh';
  return [preset.name[language], preset.vibe[language]].filter(Boolean).join(' · ');
}
