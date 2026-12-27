export const LAYER_PRIORITIES = Object.freeze({ world: 0, activity: 10, modal: 20, confirm: 30 });

export function resolvePhoneLayoutMode({ width, height }) {
  return width >= 720 && height >= 480 ? 'split' : 'tabs';
}

export function createOverlayManager({
  window: win = globalThis.window,
  document: doc = win?.document,
  worldEl,
} = {}) {
  const overlays = new Map();
  const inputResets = new Set();
  const inertBefore = new Map();
  let disposed = false;

  function top() {
    let result;
    for (const overlay of overlays.values()) {
      if (!result || overlay.priority >= result.priority) result = overlay;
    }
    return result;
  }

  function isBlocking(overlay) {
    return overlay?.priority >= LAYER_PRIORITIES.modal;
  }

  function isWorldInputBlocked() {
    return isBlocking(top());
  }

  function updateInert() {
    const active = top();
    const background = new Set();
    if (isBlocking(active)) {
      // Keep any container of the active overlay interactive when panels nest.
      for (const el of [worldEl, ...Array.from(overlays.values(), overlay => overlay.element)]) {
        if (el && el !== active.element && !el.contains?.(active.element ?? null)) background.add(el);
      }
    }
    for (const [el, previous] of inertBefore) {
      if (background.has(el)) continue;
      el.inert = previous;
      inertBefore.delete(el);
    }
    for (const el of background) {
      if (!inertBefore.has(el)) inertBefore.set(el, Boolean(el.inert));
      el.inert = true;
    }
  }

  function registerInputReset(fn) {
    if (disposed) throw new Error('Overlay manager is disposed');
    inputResets.add(fn);
    return () => inputResets.delete(fn);
  }

  function resetAllInputs(reason) {
    const errors = [];
    for (const reset of [...inputResets]) {
      try { reset(reason); }
      catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Input reset failed');
  }

  // Mount worldEl around world controls and pass separate overlay roots by ID
  // or element. Activity switches without an overlay can call resetAllInputs directly.
  function open(id, {
    layer, onClose, restoreFocusEl = doc?.activeElement, resolveFinalFocus, element = doc?.getElementById?.(id),
  } = {}) {
    if (disposed || overlays.has(id)) return false;
    if (!Object.hasOwn(LAYER_PRIORITIES, layer)) throw new RangeError(`Unknown overlay layer: ${layer}`);
    const overlay = { id, layer, priority: LAYER_PRIORITIES[layer], onClose, restoreFocusEl, resolveFinalFocus, element };
    overlays.set(id, overlay);
    updateInert();
    if (isBlocking(overlay)) resetAllInputs('overlay-open');
    if (layer === 'activity') resetAllInputs('activity-change');
    return true;
  }

  function close(id) {
    const overlay = overlays.get(id);
    if (!overlay) return false;
    const wasTop = overlay === top();
    overlays.delete(id);
    for (const remaining of overlays.values()) {
      if (overlay.element && remaining.restoreFocusEl && overlay.element.contains?.(remaining.restoreFocusEl)) {
        remaining.restoreFocusEl = overlay.restoreFocusEl;
      }
    }
    updateInert();
    const revealed = top();
    try {
      if (isBlocking(overlay)) resetAllInputs('overlay-close');
      if (overlay.layer === 'activity') resetAllInputs('activity-change');
    } finally {
      try {
        overlay.onClose?.();
      } finally {
        const stillCurrent = () => wasTop && !disposed && revealed === top();
        const target = stillCurrent() && overlay.resolveFinalFocus
          ? overlay.resolveFinalFocus(overlay.restoreFocusEl) : overlay.restoreFocusEl;
        const revealedPanel = isBlocking(revealed) && revealed.element;
        if (stillCurrent() && target?.isConnected !== false &&
            !target?.inert && !target?.closest?.('[hidden], [inert]') &&
            (!revealedPanel || revealedPanel.contains(target ?? null))) {
          target?.focus?.({ preventScroll: true });
        }
      }
    }
    return true;
  }

  function closeTop() {
    const overlay = top();
    return overlay ? close(overlay.id) : false;
  }

  function back(event) {
    if (event?.defaultPrevented || event?.__blockworldPhoneHandled || !top()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) closeTop();
  }

  function keydown(event) {
    if (['Escape', 'BrowserBack', 'GoBack'].includes(event.key || event.code)) back(event);
  }

  function visibilitychange() {
    if (doc.hidden || doc.visibilityState === 'hidden') resetAllInputs('hidden');
  }

  function onPopState(event) {
    if (event?.defaultPrevented || event?.__blockworldPhoneHandled || win?.__blockworldPhoneHistoryPopping) return;
    closeTop();
  }

  const listeners = [
    [win, 'keydown', keydown, true],
    [win, 'popstate', onPopState],
    [win, 'blur', () => resetAllInputs('blur')],
    [win, 'orientationchange', () => resetAllInputs('orientationchange')],
    [doc, 'visibilitychange', visibilitychange],
  ];
  for (const [target, ...args] of listeners) target?.addEventListener(...args);

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const [target, ...args] of listeners) target?.removeEventListener(...args);
    overlays.clear();
    updateInert();
    inputResets.clear();
  }

  return { open, close, closeTop, isWorldInputBlocked, registerInputReset, resetAllInputs, dispose };
}
