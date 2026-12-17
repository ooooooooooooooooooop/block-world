import { localizedText } from './i18n.mjs';

export const EMOTE_WHEEL_DEADZONE_PX = 18;
export const EMOTE_WHEEL_MAX_SECTORS = 8;

const TAU = Math.PI * 2;
const GAMEPAD_STICK_RADIUS_PX = 64;

const COPY = Object.freeze({
  wheelLabel: Object.freeze({ zh: '表情轮盘', en: 'Emote Wheel' }),
  cancel: Object.freeze({ zh: '取消', en: 'Cancel' }),
  hintDefault: Object.freeze({ zh: '松开选择 · Esc 取消', en: 'Release to pick · Esc to cancel' }),
  hintConsent: Object.freeze({ zh: '双人互动 · 需对方同意', en: 'Pair emote · requires consent' }),
  consentTag: Object.freeze({ zh: '需同意', en: 'Consent' }),
});

function finiteOr(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function resolveCopy(pair, t) {
  if (typeof t === 'function') {
    const out = t(pair);
    if (typeof out === 'string' && out.length > 0) return out;
  }
  return localizedText(pair);
}

function resolveEmoteLabel(emote, t) {
  const pair = {
    zh: typeof emote?.zh === 'string' && emote.zh ? emote.zh : String(emote?.id ?? ''),
    en: typeof emote?.en === 'string' && emote.en ? emote.en : String(emote?.zh ?? emote?.id ?? ''),
  };
  return resolveCopy(pair, t);
}

/**
 * Computes the radial sector index [0..count-1] clockwise starting from North (top),
 * or -1 when inside the deadzone radius (18px) or given invalid inputs.
 */
export function emoteSectorAt(dx, dy, count = EMOTE_WHEEL_MAX_SECTORS) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return -1;
  const sectors = Number.isInteger(count) && count > 0 ? count : 0;
  if (sectors <= 0) return -1;
  const dist = Math.hypot(dx, dy);
  if (dist < EMOTE_WHEEL_DEADZONE_PX) return -1;
  const arc = TAU / sectors;
  const angle = (Math.atan2(dx, -dy) + TAU + arc / 2) % TAU;
  return Math.floor(angle / arc) % sectors;
}

/**
 * Builds the 8-way radial emote wheel DOM and interaction controller.
 * - Pure DOM construction via `doc.createElement` and `textContent`.
 * - Never auto-opens; callers open on press/hold and confirm on release or click.
 * - Pair emotes flagged by `requiresConsent(id)` carry `consent: true` / `requiresConsent: true`
 *   in `onPick` so callers always route through `createPairEmoteConsent`.
 */
export function buildEmoteWheel(doc, options = {}) {
  const {
    emotes = [],
    t = null,
    onPick = null,
    onCancel = null,
    requiresConsent = null,
  } = options && typeof options === 'object' ? options : {};

  const list = Array.isArray(emotes)
    ? emotes.filter((item) => item && typeof item.id === 'string' && item.id.length > 0).slice(0, EMOTE_WHEEL_MAX_SECTORS)
    : [];

  const checkConsent = (emote) => {
    if (typeof requiresConsent === 'function') {
      return Boolean(requiresConsent(emote.id, emote));
    }
    return Boolean(emote?.pair);
  };

  const el = doc.createElement('div');
  el.className = 'v7-emote-wheel';
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', resolveCopy(COPY.wheelLabel, t));
  el.hidden = true;
  el.dataset.open = 'false';
  el.dataset.activeIndex = '-1';
  el.dataset.sectorCount = String(list.length);

  const ring = doc.createElement('div');
  ring.className = 'v7-emote-wheel-ring';
  el.appendChild(ring);

  const slots = [];
  const listeners = [];

  function addListener(target, type, handler) {
    if (typeof target?.addEventListener !== 'function') return;
    target.addEventListener(type, handler);
    listeners.push(() => {
      if (typeof target?.removeEventListener === 'function') {
        target.removeEventListener(type, handler);
      }
    });
  }

  let openState = false;
  let originX = 0;
  let originY = 0;
  let activeIndex = -1;

  const hub = doc.createElement('div');
  hub.className = 'v7-emote-hub';
  hub.setAttribute('aria-live', 'polite');

  const hubLabel = doc.createElement('span');
  hubLabel.className = 'v7-emote-hub-label';
  hubLabel.textContent = resolveCopy(COPY.cancel, t);

  const hubHint = doc.createElement('span');
  hubHint.className = 'v7-emote-hub-hint';
  hubHint.textContent = resolveCopy(COPY.hintDefault, t);

  hub.appendChild(hubLabel);
  hub.appendChild(hubHint);
  ring.appendChild(hub);

  function syncActiveVisuals() {
    el.dataset.activeIndex = String(activeIndex);
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const isActive = i === activeIndex;
      slot.button.dataset.active = isActive ? 'true' : 'false';
      slot.button.setAttribute('aria-checked', isActive ? 'true' : 'false');
      slot.button.tabIndex = isActive || (activeIndex < 0 && i === 0) ? 0 : -1;
    }
    if (activeIndex >= 0 && activeIndex < slots.length) {
      const slot = slots[activeIndex];
      hubLabel.textContent = slot.label;
      hubHint.textContent = slot.needsConsent
        ? resolveCopy(COPY.hintConsent, t)
        : resolveCopy(COPY.hintDefault, t);
      hub.dataset.state = slot.needsConsent ? 'consent' : 'selected';
    } else {
      hubLabel.textContent = resolveCopy(COPY.cancel, t);
      hubHint.textContent = resolveCopy(COPY.hintDefault, t);
      hub.dataset.state = 'cancel';
    }
  }

  function setActiveIndex(nextIndex) {
    const valid = Number.isInteger(nextIndex) && nextIndex >= 0 && nextIndex < slots.length
      ? nextIndex
      : -1;
    activeIndex = valid;
    syncActiveVisuals();
    return activeIndex;
  }

  function close(closeOpts = {}) {
    if (!openState) return false;
    openState = false;
    activeIndex = -1;
    el.hidden = true;
    el.dataset.open = 'false';
    syncActiveVisuals();
    if (closeOpts && closeOpts.cancelled === true) {
      onCancel?.();
    }
    return true;
  }

  function confirm() {
    if (!openState) return null;
    const idx = activeIndex;
    openState = false;
    activeIndex = -1;
    el.hidden = true;
    el.dataset.open = 'false';
    syncActiveVisuals();

    if (idx < 0 || idx >= slots.length) {
      onCancel?.();
      return null;
    }
    const slot = slots[idx];
    const consentRequired = checkConsent(slot.raw);
    const payload = {
      id: slot.id,
      emoteId: slot.id,
      emote: slot.raw,
      index: idx,
      consent: consentRequired,
      requiresConsent: consentRequired,
    };
    onPick?.(payload);
    return payload;
  }

  const sectorCount = Math.max(1, list.length);
  for (let i = 0; i < list.length; i++) {
    const emote = list[i];
    const needsConsent = checkConsent(emote);
    const label = resolveEmoteLabel(emote, t);
    const angleRad = (i * TAU) / sectorCount;
    const angleDeg = Math.round((angleRad * 180) / Math.PI);
    const unitX = Math.round(Math.sin(angleRad) * 1000) / 1000;
    const unitY = Math.round(-Math.cos(angleRad) * 1000) / 1000;

    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'v7-emote-sector';
    btn.setAttribute('role', 'menuitemradio');
    btn.setAttribute('aria-checked', 'false');
    btn.dataset.emoteId = emote.id;
    btn.dataset.sectorIndex = String(i);
    btn.dataset.active = 'false';
    btn.dataset.requiresConsent = needsConsent ? 'true' : 'false';
    btn.tabIndex = i === 0 ? 0 : -1;
    btn.style.setProperty('--sector-angle', `${angleDeg}deg`);
    btn.style.setProperty('--sector-x', String(unitX));
    btn.style.setProperty('--sector-y', String(unitY));

    const keySpan = doc.createElement('span');
    keySpan.className = 'v7-emote-key';
    keySpan.textContent = String(i + 1);
    btn.appendChild(keySpan);

    const labelSpan = doc.createElement('span');
    labelSpan.className = 'v7-emote-label';
    labelSpan.textContent = label;
    btn.appendChild(labelSpan);

    if (needsConsent) {
      const consentSpan = doc.createElement('span');
      consentSpan.className = 'v7-emote-consent-tag';
      consentSpan.textContent = resolveCopy(COPY.consentTag, t);
      btn.appendChild(consentSpan);
    }

    const index = i;
    addListener(btn, 'pointerenter', () => {
      if (openState) setActiveIndex(index);
    });
    addListener(btn, 'focus', () => {
      if (openState) setActiveIndex(index);
    });
    addListener(btn, 'click', () => {
      if (!openState) return;
      setActiveIndex(index);
      confirm();
    });

    ring.appendChild(btn);
    slots.push({
      id: emote.id,
      raw: emote,
      label,
      needsConsent,
      button: btn,
    });
  }

  function open(centerX = 0, centerY = 0) {
    originX = finiteOr(centerX, 0);
    originY = finiteOr(centerY, 0);
    openState = true;
    activeIndex = -1;
    el.style.setProperty('--wheel-x', `${Math.round(originX)}px`);
    el.style.setProperty('--wheel-y', `${Math.round(originY)}px`);
    el.hidden = false;
    el.dataset.open = 'true';
    syncActiveVisuals();
  }

  function pointerMove(x, y) {
    if (!openState) return -1;
    const dx = finiteOr(x, originX) - originX;
    const dy = finiteOr(y, originY) - originY;
    const idx = emoteSectorAt(dx, dy, slots.length);
    return setActiveIndex(idx);
  }

  function gamepadStick(axisX, axisY) {
    if (!openState) return -1;
    const dx = finiteOr(axisX, 0) * GAMEPAD_STICK_RADIUS_PX;
    const dy = finiteOr(axisY, 0) * GAMEPAD_STICK_RADIUS_PX;
    const idx = emoteSectorAt(dx, dy, slots.length);
    return setActiveIndex(idx);
  }

  function handleKeyDown(event) {
    if (!openState || !event) return false;
    const code = event.code || event.key || '';
    if (code === 'Escape') {
      event.preventDefault?.();
      close({ cancelled: true });
      return true;
    }
    if (code === 'Enter' || code === 'Space' || code === ' ') {
      event.preventDefault?.();
      confirm();
      return true;
    }
    if (code === 'ArrowRight' || code === 'ArrowDown') {
      event.preventDefault?.();
      const next = slots.length ? (activeIndex + 1 + slots.length) % slots.length : -1;
      setActiveIndex(next);
      return true;
    }
    if (code === 'ArrowLeft' || code === 'ArrowUp') {
      event.preventDefault?.();
      const prev = slots.length
        ? (activeIndex <= 0 ? slots.length - 1 : activeIndex - 1)
        : -1;
      setActiveIndex(prev);
      return true;
    }
    const digitMatch = /^Digit([1-8])$/.exec(code);
    if (digitMatch) {
      const idx = Number(digitMatch[1]) - 1;
      if (idx >= 0 && idx < slots.length) {
        event.preventDefault?.();
        setActiveIndex(idx);
        confirm();
        return true;
      }
    }
    return false;
  }

  addListener(el, 'keydown', handleKeyDown);

  function isOpen() {
    return openState;
  }

  function dispose() {
    close();
    while (listeners.length) {
      const off = listeners.pop();
      off?.();
    }
  }

  return {
    el,
    open,
    close,
    pointerMove,
    confirm,
    isOpen,
    setActiveIndex,
    gamepadStick,
    handleKeyDown,
    dispose,
  };
}
