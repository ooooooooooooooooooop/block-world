const bindings = new WeakMap();

function binding(camera) {
  if (!bindings.has(camera)) bindings.set(camera, {});
  return bindings.get(camera);
}

export function registerActorShelter(camera, shelter, qualityChanged, reducedMotion) {
  if (!camera) return;
  Object.assign(binding(camera), { shelter, qualityChanged, reducedMotion });
}

export function registerPlayerPresentation(camera, present, canPresent) {
  if (!camera) return;
  Object.assign(binding(camera), { present, canPresent });
}

export function syncActorPresentation(camera, owner, mode, quality, mobile) {
  const state = bindings.get(camera);
  if (!state) return;
  state.owner = owner;
  if (state.quality !== quality) {
    state.quality = quality;
    state.qualityChanged?.(quality);
  }
  const visible = Boolean(state.canPresent?.());
  state.present?.({ quality, mobile, reducedMotion: Boolean(state.reducedMotion?.()),
    open: visible && mode === 'rain' && state.shelter?.(mode) === 'outdoor' });
  if (mode !== 'rain') state.shelter?.(mode);
}

export function clearActorPresentation(camera, owner) {
  const state = bindings.get(camera);
  if (!state || (state.owner && state.owner !== owner)) return;
  state.present?.({ open: false });
  bindings.delete(camera);
}
