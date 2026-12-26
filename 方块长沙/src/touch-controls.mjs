export function joystickVector(dx, dy, radius) {
  const length = Math.hypot(dx, dy);
  const deadzone = .15;
  if (length <= radius * deadzone) return { forward: 0, right: 0 };
  const strength = (Math.min(length / radius, 1) - deadzone) / (1 - deadzone);
  return { forward: -dy / length * strength, right: dx / length * strength };
}

const TOUCH_GAP = 8;

function nonnegative(value) {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

// Rects use CSS pixels in the supplied visible viewport. Null hides a control.
export function computeSafeTouchLayout({ width, height, safeInsets = {}, mode = 'walk' }) {
  const left = nonnegative(safeInsets.left) + TOUCH_GAP;
  const top = nonnegative(safeInsets.top) + TOUCH_GAP;
  const right = nonnegative(width) - nonnegative(safeInsets.right) - TOUCH_GAP;
  const bottom = nonnegative(height) - nonnegative(safeInsets.bottom) - TOUCH_GAP;
  const safeWidth = Math.max(0, right - left);
  const safeHeight = Math.max(0, bottom - top);
  const landscape = width > height;
  const topHeight = Math.min(landscape ? 40 : 48, safeHeight);
  const rect = (x, y, width, height) => width > 0 && height > 0 ? { x, y, width, height } : null;
  const layout = {
    topBar: rect(left, top, safeWidth, topHeight),
    joystick: null,
    primary: null,
    secondary: null,
    fishingMeter: null,
    fishingPull: null,
  };
  const bottomHeight = Math.min(152, safeHeight - topHeight);

  if (mode === 'fishing') {
    const pullHeight = 80;
    const meterHeight = 32;
    if (bottomHeight < pullHeight + TOUCH_GAP + meterHeight) return layout;
    const controlWidth = Math.min(safeWidth, 240);
    const x = left + (safeWidth - controlWidth) / 2;
    const pullY = bottom - pullHeight;
    layout.fishingPull = rect(x, pullY, controlWidth, pullHeight);
    layout.fishingMeter = rect(x, pullY - TOUCH_GAP - meterHeight, controlWidth, meterHeight);
    return layout;
  }

  const passenger = mode === 'passenger';
  const actionSize = landscape ? 48 : 64;
  const padSize = landscape ? 96 : 112;
  const mainSize = Math.min(actionSize, safeWidth, bottomHeight);
  // Give the secondary button spare space after reserving the pad, down to 48px.
  const preferredSecondary = Math.max(48, safeWidth - padSize - mainSize - 2 * TOUCH_GAP);
  const secondarySize = Math.min(actionSize, preferredSecondary, safeWidth - mainSize - TOUCH_GAP, bottomHeight);
  const hasSecondary = !passenger && secondarySize >= 48;
  const actionWidth = mainSize >= 48 ? mainSize + (hasSecondary ? TOUCH_GAP + secondarySize : 0) : 0;
  const centerY = bottom - bottomHeight / 2;
  if (actionWidth) {
    layout.primary = rect(right - actionWidth, centerY - mainSize / 2, mainSize, mainSize);
    if (hasSecondary) {
      layout.secondary = rect(right - secondarySize, centerY - secondarySize / 2, secondarySize, secondarySize);
    }
  }
  if (!passenger) {
    const padSpace = actionWidth ? safeWidth - actionWidth - TOUCH_GAP : safeWidth;
    const size = Math.min(padSize, padSpace, bottomHeight);
    layout.joystick = rect(left, centerY - size / 2, size, size);
  }
  return layout;
}

export function bindTouchControls({ canvas, pad, listen, getContext, onLook, onMove, onStop }) {
  const doc = canvas.ownerDocument, win = doc.defaultView;
  const knob = pad.querySelector('span');
  let move = null, look = null;
  let vector = joystickVector(0, 0, 1);
  let sprinting = false;
  const coarse = win.matchMedia('(pointer: coarse)');
  let usedTouch = false;
  function activate() {
    const active = coarse.matches || usedTouch;
    doc.body.toggleAttribute('data-touch', active);
    if (!active) reset();
  }
  activate();
  listen(coarse, 'change', activate);
  listen(win, 'pointerdown', e => {
    if (e.pointerType === 'touch' && !usedTouch) { usedTouch = true; activate(); }
  }, { capture: true });

  function stopMove() {
    sprinting = false;
    if (!move) return;
    const { id } = move;
    move = null;
    vector = joystickVector(0, 0, 1);
    knob.style.transform = '';
    if (pad.hasPointerCapture(id)) pad.releasePointerCapture(id);
    onStop?.();
  }
  function stopLook() {
    if (!look) return;
    const { id } = look;
    look = null;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  function reset() {
    stopLook();
    stopMove();
  }
  function canStart(e) {
    return e.pointerType === 'touch' && !e.defaultPrevented && !doc.hidden &&
      e.pointerId !== move?.id && e.pointerId !== look?.id;
  }

  function startMove(e) {
    try {
      pad.setPointerCapture(e.pointerId);
    } catch {
      // The pointer may already be inactive. Don't claim it or start a drag.
      return;
    }
    e.preventDefault();
    move = { id: e.pointerId, x: e.clientX, y: e.clientY, radius: pad.clientWidth * .32 };
  }
  function inMoveRing(e) {
    if (pad.hidden || !pad.clientWidth || !pad.getBoundingClientRect) return false;
    if (pad.checkVisibility) {
      if (!pad.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    } else {
      const style = win.getComputedStyle?.(pad) ?? pad.style;
      if (style?.display === 'none' || style?.visibility === 'hidden' || style?.opacity === '0') return false;
    }
    const rect = pad.getBoundingClientRect();
    if (!rect) return false;
    const { left, top, width, height } = rect;
    if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return false;
    const radius = Math.min(width, height) / 2;
    const distance = Math.hypot(e.clientX - (left + width / 2), e.clientY - (top + height / 2));
    // Allow for subpixel rounding at diagonal points on either circle.
    return distance > radius + 1e-9 && distance <= radius + 22 + 1e-9;
  }
  listen(pad, 'pointerdown', e => {
    if (!canStart(e) || move || !getContext().movement) return;
    startMove(e);
  });
  listen(pad, 'pointermove', e => {
    if (e.pointerId !== move?.id || !getContext().movement || !move) return;
    const dx = e.clientX - move.x, dy = e.clientY - move.y;
    const rawDist = Math.hypot(dx, dy);
    const sprintThreshold = Math.max(move.radius * 1.38, pad.clientWidth * 0.44);
    sprinting = rawDist > sprintThreshold;
    const next = joystickVector(dx, dy, move.radius);
    const wasMoving = Boolean(vector.forward || vector.right);
    const isMoving = Boolean(next.forward || next.right);
    vector = next;
    const scale = Math.min(1, move.radius / (rawDist || 1));
    knob.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
    if (isMoving && !wasMoving) onMove?.();
    if (!isMoving && wasMoving) onStop?.();
  });
  listen(canvas, 'pointerdown', e => {
    if (!canStart(e) || e.composedPath?.().includes(pad) || e.target?.closest?.('#touch-actions')) return;
    const context = getContext();
    if (e.target === canvas && !move && context.movement === true && inMoveRing(e)) return startMove(e);
    if (look || !context.look) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    look = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  listen(canvas, 'pointermove', e => {
    if (e.pointerId !== look?.id || !getContext().look || !look) return;
    const deltaX = (e.clientX - look.x) * .004;
    const deltaY = (look.y - e.clientY) * .003;
    look.x = e.clientX;
    look.y = e.clientY;
    onLook(deltaX, deltaY);
  });
  listen(pad, 'pointerup', e => { if (move?.id === e.pointerId) stopMove(); });
  listen(canvas, 'pointerup', e => { if (look?.id === e.pointerId) stopLook(); });
  function interrupt(e) {
    if (e.pointerId === move?.id || e.pointerId === look?.id) reset();
  }
  for (const type of ['pointercancel', 'lostpointercapture']) {
    listen(pad, type, interrupt);
    listen(canvas, type, interrupt);
  }
  listen(win, 'pagehide', reset);
  return {
    get vector() { return vector; },
    get isSprinting() { return sprinting; },
    clear: reset,
    reset,
    dispose() { reset(); doc.body.removeAttribute('data-touch'); },
  };
}
