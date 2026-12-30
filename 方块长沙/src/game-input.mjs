import {bindTouchControls} from './touch-controls.mjs';

// Physical input is mapped once. Menus and photo mode cannot retain walking keys.
export const LIFE_ACTION_KEYS = Object.freeze({ KeyU:'phone', KeyI:'inventory', KeyO:'sound' });
export const ACTION_KEYS = Object.freeze({ Escape:'back', KeyM:'map', KeyC:'camera',
  KeyP:'album', KeyB:'journey', KeyN:'guide', KeyJ:'tasks', KeyH:'help',
  KeyV:'view', KeyF:'shutter', KeyE:'interact', KeyR:'bike', KeyG:'bell',
  ...LIFE_ACTION_KEYS });
const DIRECTION_KEYS = new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight']);
const SPRINT_KEYS = new Set(['ShiftLeft','ShiftRight']);
const MOVEMENT = new Set([...DIRECTION_KEYS,'Space',...SPRINT_KEYS,'KeyQ']);
const TOUCH_RIDE_ACTIONS = ['touch-brake', 'touch-wheelie'];
const TOUCH_WALK_ACTIONS = ['touch-sprint', 'touch-jump'];

// A browser may suppress the synthetic click immediately after a two-finger
// walk/look gesture. Consume only single-finger taps, leaving native mouse
// and keyboard activation on the button.
export function bindMinimapTap(button, open, listen) {
  let start;
  const cancel = () => { start = null; };
  const near = touch => start && touch?.identifier === start.identifier &&
    Math.hypot(touch.clientX - start.clientX, touch.clientY - start.clientY) <= 10;
  listen(button, 'touchstart', event => {
    start = event.touches.length === 1 ? event.touches[0] : null;
  }, {passive:true});
  listen(button, 'touchmove', event => {
    if (event.touches.length !== 1 || !near(event.touches[0])) cancel();
  }, {passive:true});
  listen(button, 'touchcancel', cancel);
  listen(button, 'touchend', event => {
    const tap = !event.touches.length && near(event.changedTouches[0]);
    cancel();
    if (!tap || !event.cancelable || button.disabled) return;
    event.preventDefault();
    open(button);
  }, {passive:false});
}

export function isDirectionTakeoverCode(code) {
  return DIRECTION_KEYS.has(code);
}

export function isSprintKeyCode(code) {
  return SPRINT_KEYS.has(code) || code === 'touch-sprint';
}
const NON_TEXT_INPUT_TYPES = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image']);
const FOCUSABLE = 'button, input, select, textarea, a[href], summary, [tabindex], [contenteditable="true"]';

function rideActions(held, {movement, mobility}) {
  const riding = movement && mobility?.mode === 'ride';
  const scooter = riding && mobility.vehicleKind === 'scooter';
  const back = held.has('KeyS') || held.has('ArrowDown');
  const forward = held.has('KeyW') || held.has('ArrowUp');
  return {
    brake: Boolean(riding && (held.has('Space') || held.has('touch-brake') || (back && (scooter || !forward)))),
    wheelie: Boolean(scooter && (held.has('KeyQ') || held.has('touch-wheelie'))),
  };
}

function canFocus(element) {
  return element?.isConnected && !element.closest('[hidden], [inert]') &&
    !element.matches(':disabled') && element.getClientRects().length &&
    element.ownerDocument.defaultView.getComputedStyle(element).visibility === 'visible';
}

function orderedTabCandidates(panel) {
  return [...panel.querySelectorAll(FOCUSABLE)]
    .filter(element => element.tabIndex >= 0 || element.matches('summary:not([tabindex])'))
    .sort((a,b) => (a.tabIndex > 0 ? a.tabIndex : Infinity) - (b.tabIndex > 0 ? b.tabIndex : Infinity));
}

export function modalTabStops(panel) {
  return orderedTabCandidates(panel).filter(canFocus);
}

export function focusModal(panel, trigger) {
  const close = panel.querySelector('[data-close], #postcard-lightbox-close');
  const target = panel.contains(trigger) && canFocus(trigger) ? trigger :
    canFocus(close) ? close : orderedTabCandidates(panel).find(canFocus) ?? panel;
  target.focus({preventScroll:true});
}

export function restoreModalFocus(trigger, fallback) {
  const doc = fallback.ownerDocument;
  const target = trigger !== doc.body && trigger !== doc.documentElement && canFocus(trigger) ? trigger : fallback;
  target.focus({preventScroll:true});
}

export function trapModalTab(event, panel) {
  const stops = modalTabStops(panel);
  const index = stops.indexOf(panel.ownerDocument.activeElement);
  const boundary = event.shiftKey ? 0 : stops.length - 1;
  if (index >= 0 && index !== boundary) return;
  event.preventDefault();
  (stops[event.shiftKey ? stops.length - 1 : 0] ?? panel).focus();
}

export function bindGameInput({ canvas, movePad, getContext, getModal, onAction, onManualMove, onDirectionTakeover, onLockError, onInputBlocked, onTouchStop }) {
  const win = canvas.ownerDocument.defaultView, doc = canvas.ownerDocument;
  const keys = new Set(), sampledKeys = new Set(), removers = [];
  const ridePointers = new Map(), walkActionPointers = new Map(), presses = new Set();
  let changes = [];
  const now = () => win.performance?.now() ?? performance.now();
  let sampledAt = now(), clearedAt = sampledAt;
  let previousContext;
  let drag = false, dragButton = null, exitingPointerLockForDrag = false, dragAnchorReady = false;
  let travel = 0, lastX = 0, lastY = 0, yaw = 0, pitch = 0;
  let orbitWheel = 0;
  function listen(target, type, fn, options) { target.addEventListener(type, fn, options);
    removers.push(() => target.removeEventListener(type, fn, options)); }
  function notifyDirectionTakeover(detail) {
    onDirectionTakeover?.(detail);
    onManualMove?.(detail);
  }
  const touch = movePad && bindTouchControls({ canvas, pad: movePad, listen, getContext: inputContext,
    onLook(dx, dy) { yaw += dx; pitch += dy; },
    onMove: () => notifyDirectionTakeover({ source: 'touch', kind: 'direction' }),
    onStop: onTouchStop });
  function clearMovementOnly() {
    keys.clear(); sampledKeys.clear(); changes.length = 0; presses.clear(); clearedAt = now();
    for (const [code, {button, id}] of ridePointers) {
      ridePointers.delete(code);
      if (button.hasPointerCapture?.(id)) button.releasePointerCapture(id);
    }
    for (const [code, {button, id}] of walkActionPointers) {
      walkActionPointers.delete(code);
      button.setAttribute?.('aria-pressed', 'false');
      if (button.hasPointerCapture?.(id)) button.releasePointerCapture(id);
    }
    touch?.clear(); orbitWheel = 0;
  }
  function endDrag() {
    drag = false;
    dragButton = null;
    exitingPointerLockForDrag = false;
    dragAnchorReady = false;
    canvas.style.cursor = '';
  }
  function clear() {
    clearMovementOnly();
    endDrag();
    yaw = pitch = 0;
  }
  function changeKey(code, down, timeStamp) {
    if (keys.has(code) === down) return;
    if (down) keys.add(code); else keys.delete(code);
    const clock = now(), stamp = Number(timeStamp);
    // Event and frame timestamps share the page's monotonic clock. Late events
    // cannot rewrite a frame already simulated; repeated keydowns add no time.
    const at = Number.isFinite(stamp) && stamp >= 0 && stamp <= clock + 1 ? stamp : clock;
    changes.push({ at: Math.max(sampledAt, clearedAt, changes.at(-1)?.at ?? 0, at), code, down });
  }
  function typing(target) {
    if (!target) return false;
    if (target.isConnected === false || target.hidden === true || target.disabled === true || target.readOnly === true) {
      return false;
    }
    if (typeof target.closest === 'function' && target.closest('[hidden], [inert]')) {
      return false;
    }
    const tag = String(target.tagName || '').toUpperCase();
    const contentEditableAttr = target.getAttribute?.('contenteditable');
    const isContentEditable = Boolean(
      target.isContentEditable ||
      (target.isContentEditable == null &&
        contentEditableAttr !== null &&
        contentEditableAttr !== undefined &&
        ['', 'true', 'plaintext-only'].includes(String(contentEditableAttr).toLowerCase()))
    );
    return Boolean(
      isContentEditable ||
      tag === 'TEXTAREA' ||
      (tag === 'INPUT' && !NON_TEXT_INPUT_TYPES.has(String(target.type || '').toLowerCase()))
    );
  }
  function isLoadingVisible() {
    const loading = doc.getElementById?.('loading');
    return Boolean(loading && loading.hidden === false);
  }
  function resolveAction(e) {
    if (e.code && ACTION_KEYS[e.code]) return ACTION_KEYS[e.code];
    if ((!e.code || e.code === 'Unidentified') && typeof e.key === 'string') {
      if (e.key === 'Escape' || e.key === 'Esc') return 'back';
      if (e.key.length === 1 && /^[a-z]$/i.test(e.key)) {
        return ACTION_KEYS[`Key${e.key.toUpperCase()}`];
      }
    }
    return undefined;
  }
  function inputContext() {
    const context = getContext(), modal = getModal?.();
    const blocked = Boolean(doc.hidden || context.panel || modal || isLoadingVisible() || typing(doc.activeElement));
    // Ride callers supply the live mobility snapshot alongside the play session.
    const {mode, vehicleKind} = context.mobility ?? {};
    const current = [context.mode, context.panel, modal, context.movement, blocked, mode, vehicleKind];
    const changed = previousContext?.some((value, index) => value !== current[index]);
    previousContext = current;
    if (changed) clear();
    return blocked ? {...context, movement:false, look:false} : context;
  }
  inputContext();
  for (const code of TOUCH_RIDE_ACTIONS) {
    const button = doc.getElementById?.(code);
    if (!button) continue;
    const action = code === 'touch-brake' ? 'brake' : 'wheelie';
    listen(button, 'pointerdown', e => {
      const context = inputContext();
      if (e.pointerType !== 'touch' || ridePointers.has(code) || !context.movement ||
          context.mobility?.mode !== 'ride' || (action === 'wheelie' && context.mobility.vehicleKind !== 'scooter')) return;
      e.preventDefault();
      button.setPointerCapture(e.pointerId);
      ridePointers.set(code, {button, id:e.pointerId});
      changeKey(code, true, e.timeStamp);
      notifyDirectionTakeover({ source: 'touch', kind: 'ride-action', code });
    });
    function endPress(e) {
      const context = inputContext();
      if (ridePointers.get(code)?.id !== e.pointerId) return;
      ridePointers.delete(code);
      if (e.type === 'pointerup') changeKey(code, false, e.timeStamp);
      else {
        // Cancel this finger's pending intent and preserve the other controls.
        keys.delete(code);
        sampledKeys.delete(code);
        changes = changes.filter(change => change.code !== code);
        if (!rideActions(sampledKeys, context)[action]) presses.delete(action);
      }
      if (button.hasPointerCapture(e.pointerId)) button.releasePointerCapture(e.pointerId);
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(button, type, endPress);
  }
  for (const code of TOUCH_WALK_ACTIONS) {
    const button = doc.getElementById?.(code);
    if (!button) continue;
    const isJump = code === 'touch-jump';
    listen(button, 'pointerdown', e => {
      const context = inputContext();
      const allowPointer = e.pointerType === 'touch' || (e.button === 0 && doc.body?.hasAttribute?.('data-touch'));
      const scooter = context.mobility?.mode === 'ride' && context.mobility.vehicleKind === 'scooter';
      if (!allowPointer || walkActionPointers.has(code) || !context.movement || (isJump && scooter)) return;
      e.preventDefault();
      button.setPointerCapture?.(e.pointerId);
      button.setAttribute?.('aria-pressed', 'true');
      walkActionPointers.set(code, {button, id: e.pointerId});
      changeKey(code, true, e.timeStamp);
    });
    function endWalkPress(e) {
      if (walkActionPointers.get(code)?.id !== e.pointerId) return;
      walkActionPointers.delete(code);
      button.setAttribute?.('aria-pressed', 'false');
      if (e.type === 'pointerup') changeKey(code, false, e.timeStamp);
      else {
        // Cancel only this finger's pending intent; keep joystick & other fingers intact.
        keys.delete(code);
        sampledKeys.delete(code);
        changes = changes.filter(change => change.code !== code);
      }
      if (button.hasPointerCapture?.(e.pointerId)) button.releasePointerCapture(e.pointerId);
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(button, type, endWalkPress);
  }
  listen(win, 'keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229) return;
    const action = resolveAction(e);
    if (e.defaultPrevented) { if (action === 'back') clear(); return; }
    if (action === 'back') { e.preventDefault(); clear(); if (!e.repeat) onAction(action); return; }
    const context = inputContext();
    const modal = getModal?.();
    if (modal && e.code === 'Tab') {
      trapModalTab(e, modal);
      return;
    }
    if (!context.started || isLoadingVisible()) return;
    const isTyping = typing(doc.activeElement) || typing(e.target);
    if (isTyping) return;
    if (context.panel || modal) {
      if (modal?.id === 'postcard-lightbox') return;
      const allowSound = action === 'sound';
      const allowPhoneToggle = action === 'phone' && modal?.id === 'smartphone-shell';
      const allowHelpToggle = action === 'help' &&
        (modal ? modal.id === 'help-panel' : context.panel === 'help-panel');
      const allowPanelToggle = ['map-panel','journey-panel','inventory-panel'].includes(context.panel) &&
        ['map','journey','inventory'].includes(action);
      if (!allowSound && !allowPhoneToggle && !allowHelpToggle && !allowPanelToggle) return;
    }
    if ((action==='bike'||action==='bell')&&!context.movement) return;
    if (action) { if (e.repeat) return; e.preventDefault(); onAction(action); inputContext(); return; }
    if (MOVEMENT.has(e.code) && context.movement) {
      if (e.code === 'KeyQ' && (context.mobility?.mode !== 'ride' || context.mobility.vehicleKind !== 'scooter')) return;
      if(e.code==='Space'&&doc.activeElement?.matches?.('button, summary, input, select'))return;
      e.preventDefault();
      if(e.repeat&&!keys.has(e.code))return;
      changeKey(e.code, true, e.timeStamp);
      const isDirectionTakeover = DIRECTION_KEYS.has(e.code) ||
        (e.code === 'KeyQ' && context.mobility?.mode === 'ride') ||
        (e.code === 'Space' && context.mobility?.mode === 'ride');
      if (isDirectionTakeover) notifyDirectionTakeover({ source: 'keyboard', kind: 'direction', code: e.code });
    }
  });
  listen(win, 'keyup', e => { if (MOVEMENT.has(e.code)) changeKey(e.code, false, e.timeStamp); });
  listen(canvas, 'mousedown', e => {
    if (!getContext().look || ![0,2].includes(e.button)) return;
    if (e.button === 2) e.preventDefault?.();
    const hadPointerLock = Boolean(doc.pointerLockElement);
    drag = true;
    dragButton = e.button;
    travel = 0;
    lastX = Number.isFinite(e.clientX) ? e.clientX : 0;
    lastY = Number.isFinite(e.clientY) ? e.clientY : 0;
    dragAnchorReady = !(e.button === 2 && hadPointerLock);
    exitingPointerLockForDrag = e.button === 2 && hadPointerLock;
    if (exitingPointerLockForDrag) doc.exitPointerLock?.();
    canvas.focus({preventScroll:true});
    canvas.style.cursor = 'grabbing';
  });
  listen(canvas, 'contextmenu', e => e.preventDefault());
  listen(win, 'contextmenu', e => {
    if (drag && dragButton === 2) e.preventDefault();
  });
  listen(canvas, 'wheel', e => {
    if (!getContext().movement || getModal?.() || e.ctrlKey || !Number.isFinite(e.deltaY) || !e.deltaY) return;
    const pixels = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * canvas.clientHeight : e.deltaY;
    orbitWheel += Math.max(-240, Math.min(240, pixels));
    e.preventDefault();
  }, {passive:false});
  listen(win, 'mouseup', e => {
    if (!drag) return;
    if (dragButton === null || e.button === dragButton || (typeof e.buttons === 'number' && e.buttons === 0)) {
      endDrag();
    }
  });
  listen(win, 'mousemove', e => {
    if (!getContext().look) return;
    const clientX = Number.isFinite(e.clientX) ? e.clientX : lastX;
    const clientY = Number.isFinite(e.clientY) ? e.clientY : lastY;
    if (doc.pointerLockElement === canvas) {
      yaw += (Number(e.movementX)||0)*.0026; pitch -= (Number(e.movementY)||0)*.002;
    } else if (drag) {
      if (typeof e.buttons === 'number' && e.buttons === 0) {
        endDrag();
        lastX = clientX; lastY = clientY;
        return;
      }
      let dx = clientX - lastX;
      let dy = clientY - lastY;
      if (!dragAnchorReady) {
        const mx = Number(e.movementX);
        const my = Number(e.movementY);
        if ((Number.isFinite(mx) && mx !== 0) || (Number.isFinite(my) && my !== 0)) {
          dx = Number.isFinite(mx) ? mx : 0;
          dy = Number.isFinite(my) ? my : 0;
        }
        dragAnchorReady = true;
      }
      travel += Math.hypot(dx,dy);
      yaw += dx*.0026; pitch -= dy*.002;
    }
    lastX = clientX; lastY = clientY;
  });
  listen(canvas, 'click', async e => {
    const context = getContext();
    if (e.pointerType === 'touch' || e.sourceCapabilities?.firesTouchEvents || !context.movement || travel > 4 || doc.hidden) return;
    try { await canvas.requestPointerLock?.(); } catch { onLockError?.(); }
  });
  listen(doc, 'pointerlockchange', () => {
    if (!doc.pointerLockElement) {
      if (exitingPointerLockForDrag && drag && dragButton === 2) {
        exitingPointerLockForDrag = false;
        dragAnchorReady = false;
        clearMovementOnly();
        return;
      }
      clear();
    }
  });
  listen(doc,'focusin',e=>{
    const modal = getModal?.();
    if (modal && !modal.contains(e.target)) focusModal(modal);
    if(typing(e.target)){clear();onInputBlocked?.();}
  });
  listen(win, 'blur', clear);
  listen(win, 'pagehide', clear);
  listen(win, 'pageshow', clear);
  listen(doc, 'visibilitychange', clear);
  function movement(held, context) {
    const analog = context.movement && touch?.vector;
    const run = Boolean(context.movement && (held.has('ShiftLeft') || held.has('ShiftRight') || held.has('touch-sprint') || touch?.isSprinting));
    const scooter = context.mobility?.mode === 'ride' && context.mobility.vehicleKind === 'scooter';
    const actions = {
      run,
      jump: Boolean(context.movement && !scooter && (held.has('Space') || held.has('touch-jump'))),
      ...rideActions(held, context),
    };
    if (analog && (analog.forward || analog.right)) return { ...analog, analog: true, ...actions };
    return {
      forward: context.movement ? Number(held.has('KeyW')||held.has('ArrowUp'))-Number(held.has('KeyS')||held.has('ArrowDown')) : 0,
      right: context.movement ? Number(held.has('KeyD')||held.has('ArrowRight'))-Number(held.has('KeyA')||held.has('ArrowLeft')) : 0,
      ...actions,
    };
  }
  function sample(context) {
    const result = {
      ...movement(keys, context),
      yawDelta: context.look ? yaw : 0, pitchDelta: context.look ? pitch : 0,
      ...(context.movement && orbitWheel ? {orbitZoom:{pixels:orbitWheel}} : {}),
    };
    yaw = pitch = orbitWheel = 0; return result;
  }
  function consumeFrame(start, end) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end < sampledAt)
      throw new RangeError('Input frame must advance the monotonic clock');
    const context = inputContext(), look = sample(context), intervals = [];
    // Keep every pending transition. Compress its chronological time into the
    // capped simulation budget instead of dropping an early completed tap.
    const sourceStart = Math.min(start, Math.max(sampledAt, clearedAt)), scale = end > sourceStart ? (end-start)/(end-sourceStart) : 0;
    let at = sourceStart, used = 0;
    const add = until => {
      if (until > at && scale > 0) {
        intervals.push({ dt: (until-at)/1000*scale, input: {
          ...movement(sampledKeys, context), brakePressed:presses.has('brake'),
          wheeliePressed:presses.has('wheelie'), yawDelta: 0, pitchDelta: 0 } });
        presses.clear();
      }
      at = Math.max(at, until);
    };
    // Presses follow the aggregate action, so pressing a second binding for
    // an already held action does not retrigger it. A press at the exact end
    // of an active frame goes on the first interval of the following frame.
    for (const change of changes) {
      if (change.at > end) break;
      add(Math.max(sourceStart, change.at));
      const before = rideActions(sampledKeys, context);
      if (change.down) sampledKeys.add(change.code); else sampledKeys.delete(change.code);
      const after = rideActions(sampledKeys, context);
      if (after.brake && !before.brake) presses.add('brake');
      if (after.wheelie && !before.wheelie) presses.add('wheelie');
      used++;
    }
    add(end); changes.splice(0, used); sampledAt = end;
    if (start === end) presses.clear();
    if (intervals.length) {
      const {yawDelta,pitchDelta,orbitZoom} = look;
      Object.assign(intervals[0].input, {yawDelta,pitchDelta,...(orbitZoom?{orbitZoom}:{})});
    }
    return intervals;
  }
  return { clear, sample: () => sample(inputContext()), consumeFrame,
    dispose() { clear(); for (const remove of removers) remove(); touch?.dispose(); } };
}
