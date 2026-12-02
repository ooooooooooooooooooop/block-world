export function joystickVector(dx, dy, radius) {
  const length = Math.hypot(dx, dy);
  const deadzone = .15;
  if (length <= radius * deadzone) return { forward: 0, right: 0 };
  const strength = (Math.min(length / radius, 1) - deadzone) / (1 - deadzone);
  return { forward: -dy / length * strength, right: dx / length * strength };
}

export function bindTouchControls({ canvas, pad, listen, getContext, onLook, onMove, onStop }) {
  const doc = canvas.ownerDocument, win = doc.defaultView;
  const knob = pad.querySelector('span');
  let move = null, look = null;
  let vector = joystickVector(0, 0, 1);
  const coarse = win.matchMedia('(pointer: coarse)');
  let usedTouch = false;
  function activate() {
    const active = coarse.matches || usedTouch;
    doc.body.toggleAttribute('data-touch', active);
    if (!active) { stopMove(); stopLook(); }
  }
  activate();
  listen(coarse, 'change', activate);
  listen(win, 'pointerdown', e => {
    if (e.pointerType === 'touch' && !usedTouch) { usedTouch = true; activate(); }
  }, { capture: true });

  function stopMove() {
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
  listen(pad, 'pointerdown', e => {
    if (e.pointerType !== 'touch' || move || !getContext().movement || doc.hidden) return;
    e.preventDefault();
    pad.setPointerCapture(e.pointerId);
    move = { id: e.pointerId, x: e.clientX, y: e.clientY, radius: pad.clientWidth * .32 };
  });
  listen(pad, 'pointermove', e => {
    if (e.pointerId !== move?.id || !getContext().movement) return;
    const dx = e.clientX - move.x, dy = e.clientY - move.y;
    const next = joystickVector(dx, dy, move.radius);
    if ((next.forward || next.right) && !vector.forward && !vector.right) onMove?.();
    if (!next.forward && !next.right && (vector.forward || vector.right)) onStop?.();
    vector = next;
    const scale = Math.min(1, move.radius / (Math.hypot(dx, dy) || 1));
    knob.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
  });
  listen(canvas, 'pointerdown', e => {
    if (e.pointerType !== 'touch' || look || !getContext().look || doc.hidden) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    look = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  listen(canvas, 'pointermove', e => {
    if (e.pointerId !== look?.id || !getContext().look) return;
    onLook((e.clientX - look.x) * .004, (look.y - e.clientY) * .003);
    look.x = e.clientX;
    look.y = e.clientY;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    listen(pad, type, e => { if (move?.id === e.pointerId) stopMove(); });
    listen(canvas, type, e => { if (look?.id === e.pointerId) stopLook(); });
  }
  listen(win, 'pagehide', () => { stopMove(); stopLook(); });
  return {
    get vector() { return vector; },
    clear() { stopMove(); stopLook(); },
    dispose() { doc.body.removeAttribute('data-touch'); },
  };
}
