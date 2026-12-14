import {bindTouchControls} from './touch-controls.mjs';

// Physical input is mapped once. Menus and photo mode cannot retain walking keys.
export const ACTION_KEYS = Object.freeze({ Escape:'back', KeyM:'map', KeyC:'camera',
  KeyP:'album', KeyB:'journey', KeyN:'guide', KeyJ:'tasks', KeyH:'help',
  KeyV:'view', KeyF:'shutter', KeyE:'interact', KeyR:'bike', KeyG:'bell' });
const MOVEMENT = new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown',
  'ArrowLeft','ArrowRight','Space','ShiftLeft','ShiftRight']);
const FOCUSABLE = 'button, input, select, textarea, a[href], summary, [tabindex], [contenteditable="true"]';

function canFocus(element) {
  return element?.isConnected && !element.closest('[hidden], [inert]') &&
    !element.matches(':disabled') && element.getClientRects().length &&
    element.ownerDocument.defaultView.getComputedStyle(element).visibility === 'visible';
}

export function modalTabStops(panel) {
  return [...panel.querySelectorAll(FOCUSABLE)]
    .filter(element => (element.tabIndex >= 0 || element.matches('summary:not([tabindex])')) && canFocus(element))
    .sort((a,b) => (a.tabIndex > 0 ? a.tabIndex : Infinity) - (b.tabIndex > 0 ? b.tabIndex : Infinity));
}

export function focusModal(panel, trigger) {
  const close = panel.querySelector('[data-close], #postcard-lightbox-close');
  const target = panel.contains(trigger) && canFocus(trigger) ? trigger :
    canFocus(close) ? close : modalTabStops(panel)[0] ?? panel;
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

export function bindGameInput({ canvas, movePad, getContext, getModal, onAction, onManualMove, onLockError, onInputBlocked, onTouchStop }) {
  const win = canvas.ownerDocument.defaultView, doc = canvas.ownerDocument;
  const keys = new Set(), sampledKeys = new Set(), changes = [], removers = [];
  const now = () => win.performance?.now() ?? performance.now();
  let sampledAt = now();
  let drag = false, travel = 0, lastX = 0, lastY = 0, yaw = 0, pitch = 0;
  let orbitWheel = 0;
  function listen(target, type, fn, options) { target.addEventListener(type, fn, options);
    removers.push(() => target.removeEventListener(type, fn, options)); }
  const touch = movePad && bindTouchControls({ canvas, pad: movePad, listen, getContext,
    onLook(dx, dy) { yaw += dx; pitch += dy; }, onMove: onManualMove, onStop: onTouchStop });
  function clear() { keys.clear(); sampledKeys.clear(); changes.length = 0; sampledAt = now();
    touch?.clear(); drag = false; yaw = pitch = orbitWheel = 0; canvas.style.cursor = ''; }
  function changeKey(e, down) {
    if (keys.has(e.code) === down) return;
    if (down) keys.add(e.code); else keys.delete(e.code);
    const clock = now(), stamp = Number(e.timeStamp);
    // Event and frame timestamps share the page's monotonic clock. Late events
    // cannot rewrite a frame already simulated; repeated keydowns add no time.
    const at = Number.isFinite(stamp) && stamp >= 0 && stamp <= clock + 1 ? stamp : clock;
    changes.push({ at: Math.max(sampledAt, changes.at(-1)?.at ?? 0, at), code: e.code, down });
  }
  function typing(target) { return target?.isContentEditable ||
    target?.tagName==='TEXTAREA' || (target?.tagName==='INPUT' && !['range','checkbox','button'].includes(target.type)); }
  listen(win, 'keydown', e => {
    const action = ACTION_KEYS[e.code];
    if (e.defaultPrevented) { if (action === 'back') clear(); return; }
    if (action === 'back') { e.preventDefault(); clear(); if (!e.repeat) onAction(action); return; }
    const context = getContext();
    const modal = getModal?.();
    if (modal && e.code === 'Tab') {
      trapModalTab(e, modal);
      return;
    }
    if (!context.started) return;
    if (context.panel || modal) {
      if (modal?.id === 'postcard-lightbox' || !['map-panel','journey-panel'].includes(context.panel) ||
          typing(doc.activeElement) || !['map','journey'].includes(action)) return;
    }
    if (typing(doc.activeElement)) return;
    if ((action==='bike'||action==='bell')&&!context.movement) return;
    if (action) { if (e.repeat) return; e.preventDefault(); onAction(action); return; }
    if (MOVEMENT.has(e.code) && context.movement) {
      if(e.code==='Space'&&doc.activeElement?.matches?.('button, summary, input, select'))return;
      e.preventDefault();
      if(e.repeat&&!keys.has(e.code))return;
      changeKey(e, true); onManualMove?.();
    }
  });
  listen(win, 'keyup', e => { if (MOVEMENT.has(e.code)) changeKey(e, false); });
  listen(canvas, 'mousedown', e => {
    if (!getContext().look || ![0,2].includes(e.button)) return;
    if (e.button === 2 && doc.pointerLockElement) doc.exitPointerLock();
    drag = true; travel = 0; lastX = e.clientX; lastY = e.clientY;
    canvas.focus({preventScroll:true}); canvas.style.cursor = 'grabbing';
  });
  listen(canvas, 'contextmenu', e => e.preventDefault());
  listen(canvas, 'wheel', e => {
    if (!getContext().movement || getModal?.() || e.ctrlKey || !Number.isFinite(e.deltaY) || !e.deltaY) return;
    const pixels = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * canvas.clientHeight : e.deltaY;
    orbitWheel += Math.max(-240, Math.min(240, pixels));
    e.preventDefault();
  }, {passive:false});
  listen(win, 'mouseup', () => { drag = false; canvas.style.cursor = ''; });
  listen(win, 'mousemove', e => {
    if (!getContext().look) return;
    if (doc.pointerLockElement === canvas) {
      yaw += (Number(e.movementX)||0)*.0026; pitch -= (Number(e.movementY)||0)*.002;
    } else if (drag) {
      const dx = e.clientX-lastX, dy = e.clientY-lastY; travel += Math.hypot(dx,dy);
      yaw += dx*.0026; pitch -= dy*.002;
    }
    lastX = e.clientX; lastY = e.clientY;
  });
  listen(canvas, 'click', async e => {
    const context = getContext();
    if (e.pointerType === 'touch' || e.sourceCapabilities?.firesTouchEvents || !context.movement || travel > 4 || doc.hidden) return;
    try { await canvas.requestPointerLock?.(); } catch { onLockError?.(); }
  });
  listen(doc, 'pointerlockchange', () => { if (!doc.pointerLockElement) clear(); });
  listen(doc,'focusin',e=>{
    const modal = getModal?.();
    if (modal && !modal.contains(e.target)) focusModal(modal);
    if(typing(e.target)){clear();onInputBlocked?.();}
  });
  listen(win, 'blur', clear);
  listen(doc, 'visibilitychange', () => { if (doc.hidden) clear(); });
  function movement(held, context) {
    const analog = context.movement && touch?.vector;
    const run = context.movement && (held.has('ShiftLeft')||held.has('ShiftRight'));
    const jump = context.movement && held.has('Space');
    if (analog && (analog.forward || analog.right)) return { ...analog, analog: true, run, jump };
    return {
      forward: context.movement ? Number(held.has('KeyW')||held.has('ArrowUp'))-Number(held.has('KeyS')||held.has('ArrowDown')) : 0,
      right: context.movement ? Number(held.has('KeyD')||held.has('ArrowRight'))-Number(held.has('KeyA')||held.has('ArrowLeft')) : 0,
      run, jump,
    };
  }
  function sample() {
    const context = getContext(), result = {
      ...movement(keys, context),
      yawDelta: context.look ? yaw : 0, pitchDelta: context.look ? pitch : 0,
      ...(context.movement && orbitWheel ? {orbitZoom:{pixels:orbitWheel}} : {}),
    };
    yaw = pitch = orbitWheel = 0; return result;
  }
  function consumeFrame(start, end) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end < sampledAt)
      throw new RangeError('Input frame must advance the monotonic clock');
    const context = getContext(), look = sample(), intervals = [];
    // Keep every pending transition. Compress its chronological time into the
    // capped simulation budget instead of dropping an early completed tap.
    const sourceStart = Math.min(start, sampledAt), scale = end > sourceStart ? (end-start)/(end-sourceStart) : 0;
    let at = sourceStart, used = 0;
    const add = until => {
      if (until > at && scale > 0) intervals.push({ dt: (until-at)/1000*scale, input: {
        ...movement(sampledKeys, context), yawDelta: 0, pitchDelta: 0 } });
      at = Math.max(at, until);
    };
    // Explicit menu, focus and visibility clearing still discard stale intent.
    // A slow active frame retains short taps and carries the final held state.
    for (const change of changes) {
      if (change.at > end) break;
      add(Math.max(sourceStart, change.at));
      if (change.down) sampledKeys.add(change.code); else sampledKeys.delete(change.code);
      used++;
    }
    add(end); changes.splice(0, used); sampledAt = end;
    if (intervals.length) {
      const {yawDelta,pitchDelta,orbitZoom} = look;
      Object.assign(intervals[0].input, {yawDelta,pitchDelta,...(orbitZoom?{orbitZoom}:{})});
    }
    return intervals;
  }
  return { clear, sample, consumeFrame, dispose() { clear(); for (const remove of removers) remove(); touch?.dispose(); } };
}
