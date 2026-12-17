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

export function formatSpawnLabel(preset, locale = 'zh') {
  const language = /^en(?:-|$)/i.test(locale) ? 'en' : 'zh';
  return [preset.name[language], preset.vibe[language]].filter(Boolean).join(' · ');
}
