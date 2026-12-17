/**
 * WP-B2: Wallet balance rolling ticker + signed delta badge controller.
 * Pure zero-dependency ESM driven externally by tick(dtMs) — no internal frame loops or timers.
 */

const DEFAULT_DURATION_MS = 620;
const MINUS_SIGN = '\u2212'; // U+2212 mathematical minus sign

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Standard cubic ease-out curve on [0, 1].
 * @param {number} t
 * @returns {number}
 */
export function easeOutCubic(t) {
  const clamped = Math.min(1, Math.max(0, finiteOr(t, 0)));
  const inv = 1 - clamped;
  return 1 - inv * inv * inv;
}

/**
 * Format signed integer wallet delta with explicit '+' or '−' (U+2212) prefix and thousands grouping.
 * @param {number} delta
 * @returns {string}
 */
export function formatWalletDelta(delta) {
  const rounded = Math.round(finiteOr(delta, 0));
  if (rounded === 0) return '0';
  const absText = Math.abs(rounded).toLocaleString('zh-CN');
  return rounded > 0 ? `+${absText}` : `${MINUS_SIGN}${absText}`;
}

/**
 * Create a frame-loop-driven wallet balance ticker with signed delta badge support.
 *
 * @param {object} [options]
 * @param {HTMLElement|null} [options.el] - Element displaying the formatted wallet balance.
 * @param {HTMLElement|null} [options.badgeEl] - Optional element displaying the "+12 / −8" delta badge.
 * @param {(n: number) => string} [options.format] - Formatter for integer coin values.
 * @param {number} [options.durationMs=620] - Roll duration in milliseconds.
 * @param {(() => boolean)|boolean} [options.reducedMotion] - Predicate returning true when reduced motion is active.
 */
export function createWalletTicker(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const el = opts.el ?? null;
  const badgeEl = opts.badgeEl ?? null;
  const format = typeof opts.format === 'function'
    ? opts.format
    : n => Math.round(n).toLocaleString('zh-CN');
  const durationMs = Math.max(0, finiteOr(opts.durationMs, DEFAULT_DURATION_MS));
  const reducedMotionFn = typeof opts.reducedMotion === 'function'
    ? opts.reducedMotion
    : () => Boolean(opts.reducedMotion);

  let disposed = false;
  let initialized = false;
  let startVal = 0;
  let targetVal = 0;
  let displayVal = 0;
  let elapsedMs = 0;
  let animating = false;
  let lastRenderedText = null;
  let pulseFlip = false;

  function isReducedMotion() {
    try {
      return Boolean(reducedMotionFn());
    } catch {
      return false;
    }
  }

  function writeBalance(value, force = false) {
    if (!el) return;
    el.classList?.add?.('v7-wallet-num');
    const text = String(format(value));
    if (force || text !== lastRenderedText) {
      el.textContent = text;
      lastRenderedText = text;
    }
  }

  function updateBadge(delta) {
    if (!badgeEl || delta === 0) return;
    const sign = delta > 0 ? 'positive' : 'negative';
    pulseFlip = !pulseFlip;
    badgeEl.classList?.add?.('v7-wallet-delta');
    badgeEl.setAttribute?.('aria-hidden', 'true');
    badgeEl.setAttribute?.('data-delta-sign', sign);
    badgeEl.setAttribute?.('data-delta-pulse', pulseFlip ? 'a' : 'b');
    badgeEl.textContent = formatWalletDelta(delta);
  }

  function set(next, setOpts = {}) {
    if (disposed || typeof next !== 'number' || !Number.isFinite(next)) {
      return {
        from: startVal,
        to: targetVal,
        delta: 0,
        display: displayVal,
        animating: !disposed && animating,
      };
    }

    const nextInt = Math.round(next);
    const initial = Boolean(setOpts && typeof setOpts === 'object' && setOpts.initial);

    if (initial || !initialized) {
      initialized = true;
      startVal = nextInt;
      targetVal = nextInt;
      displayVal = nextInt;
      elapsedMs = durationMs;
      animating = false;
      writeBalance(displayVal, true);
      if (badgeEl) {
        badgeEl.removeAttribute?.('data-delta-sign');
        badgeEl.removeAttribute?.('data-delta-pulse');
        badgeEl.textContent = '';
      }
      return { from: nextInt, to: nextInt, delta: 0, display: displayVal, animating: false };
    }

    const delta = nextInt - targetVal;
    if (delta === 0) {
      return { from: startVal, to: targetVal, delta: 0, display: displayVal, animating };
    }

    // Continue smoothly from current displayed integer on consecutive updates.
    startVal = displayVal;
    targetVal = nextInt;
    elapsedMs = 0;

    updateBadge(delta);
    if (el) {
      el.setAttribute?.('data-delta-sign', delta > 0 ? 'positive' : 'negative');
    }

    if (isReducedMotion() || durationMs <= 0 || startVal === targetVal) {
      displayVal = targetVal;
      startVal = targetVal;
      elapsedMs = durationMs;
      animating = false;
      writeBalance(displayVal, true);
    } else {
      animating = true;
      writeBalance(displayVal);
    }

    return { from: startVal, to: targetVal, delta, display: displayVal, animating };
  }

  function tick(dtMs) {
    if (disposed || !animating) return displayVal;
    if (typeof dtMs !== 'number' || !Number.isFinite(dtMs) || dtMs <= 0) {
      return displayVal;
    }

    if (isReducedMotion() || durationMs <= 0) {
      displayVal = targetVal;
      startVal = targetVal;
      elapsedMs = durationMs;
      animating = false;
      writeBalance(displayVal, true);
      return displayVal;
    }

    elapsedMs += dtMs;
    const progress = Math.min(1, elapsedMs / durationMs);
    if (progress >= 1) {
      displayVal = targetVal;
      startVal = targetVal;
      animating = false;
      writeBalance(displayVal, true);
      return displayVal;
    }

    const eased = easeOutCubic(progress);
    const interpolated = Math.round(startVal + (targetVal - startVal) * eased);
    if (interpolated !== displayVal) {
      displayVal = interpolated;
      writeBalance(displayVal);
    }
    return displayVal;
  }

  function isAnimating() {
    return !disposed && animating;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    animating = false;
    if (badgeEl) {
      badgeEl.removeAttribute?.('data-delta-sign');
      badgeEl.removeAttribute?.('data-delta-pulse');
      badgeEl.textContent = '';
    }
  }

  return {
    set,
    tick,
    isAnimating,
    dispose,
  };
}
