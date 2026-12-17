/**
 * WP-31: Cinematic HUD micro-motion & accessibility primitives (desktop + mobile).
 * Pure zero-dependency ESM. Never touches window/document at import time.
 */

const BILINGUAL_COPY = Object.freeze({
  'toast.close': Object.freeze({ 'zh-CN': '关闭提示', en: 'Dismiss notice' }),
  'toast.region': Object.freeze({ 'zh-CN': '状态提示', en: 'Status notices' }),
  'letterbox.active': Object.freeze({ 'zh-CN': '宽银幕视角已开启', en: 'Widescreen framing active' }),
  'a11y.safetyAlert': Object.freeze({ 'zh-CN': '安全提醒', en: 'Safety alert' }),
  'a11y.reducedMotion': Object.freeze({ 'zh-CN': '已启用减弱动态效果', en: 'Reduced motion active' }),
  'counter.increased': Object.freeze({ 'zh-CN': '增加', en: 'Increased' }),
  'counter.decreased': Object.freeze({ 'zh-CN': '减少', en: 'Decreased' }),
});

/**
 * Localize built-in HUD motion & accessibility copy without touching external i18n files.
 * @param {string} key
 * @param {string} [locale='zh-CN']
 * @returns {string}
 */
export function localize(key, locale = 'zh-CN') {
  if (typeof key !== 'string' || key.length === 0) return '';
  const entry = BILINGUAL_COPY[key];
  if (!entry) return key;
  const normalized = typeof locale === 'string' && locale.toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
  return entry[normalized];
}

/**
 * Semantic motion tokens: duration tiers, cubic-bezier curves, and spring presets.
 */
export const MOTION_TOKENS = Object.freeze({
  enter: Object.freeze({
    durationMs: 240,
    easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
    spring: Object.freeze({ stiffness: 320, damping: 28, mass: 1 }),
  }),
  exit: Object.freeze({
    durationMs: 180,
    easing: 'cubic-bezier(0.4, 0, 1, 1)',
    spring: Object.freeze({ stiffness: 380, damping: 34, mass: 1 }),
  }),
  emphasis: Object.freeze({
    durationMs: 300,
    easing: 'cubic-bezier(0.22, 1.28, 0.36, 1)',
    spring: Object.freeze({ stiffness: 260, damping: 18, mass: 1 }),
  }),
  ticker: Object.freeze({
    durationMs: 360,
    easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)',
    spring: Object.freeze({ stiffness: 280, damping: 30, mass: 1 }),
  }),
  letterbox: Object.freeze({
    durationMs: 420,
    easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
    spring: Object.freeze({ stiffness: 200, damping: 28, mass: 1 }),
  }),
});

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Analytical damped harmonic oscillator solver (underdamped, critically damped, overdamped).
 * Guarantees value === from at t <= 0 and reliable convergence detection.
 *
 * @param {object} params
 * @param {number} [params.stiffness=280]
 * @param {number} [params.damping=28]
 * @param {number} [params.mass=1]
 * @param {number} [params.from=0]
 * @param {number} [params.to=0]
 * @param {number} [params.velocity=0]
 * @param {number} t - Elapsed time in seconds.
 * @returns {{ value: number, velocity: number, settled: boolean }}
 */
export function solveSpring(params, t) {
  const opts = params && typeof params === 'object' ? params : {};
  const from = finiteOr(opts.from, 0);
  const to = finiteOr(opts.to, 0);
  const v0 = finiteOr(opts.velocity, 0);
  const stiffness = finiteOr(opts.stiffness, 280);
  const damping = Math.max(0, finiteOr(opts.damping, 28));
  const rawMass = finiteOr(opts.mass, 1);
  const mass = rawMass > 0 ? rawMass : 1;
  const elapsed = finiteOr(t, 0);

  if (elapsed <= 0) {
    return {
      value: from,
      velocity: v0,
      settled: from === to && v0 === 0,
    };
  }

  if (from === to && v0 === 0) {
    return { value: to, velocity: 0, settled: true };
  }

  if (stiffness <= 0) {
    return { value: to, velocity: 0, settled: true };
  }

  const x0 = from - to;
  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const eps = 1e-6;

  let x = 0;
  let v = 0;

  if (zeta < 1 - eps) {
    // Underdamped
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega0 * elapsed);
    const cosTerm = Math.cos(omegaD * elapsed);
    const sinTerm = Math.sin(omegaD * elapsed);
    const a = x0;
    const b = (v0 + zeta * omega0 * x0) / omegaD;
    x = decay * (a * cosTerm + b * sinTerm);
    v = decay * ((b * omegaD - a * zeta * omega0) * cosTerm - (a * omegaD + b * zeta * omega0) * sinTerm);
  } else if (zeta <= 1 + eps) {
    // Critically damped
    const decay = Math.exp(-omega0 * elapsed);
    const c = v0 + omega0 * x0;
    x = decay * (x0 + c * elapsed);
    v = decay * (v0 - omega0 * c * elapsed);
  } else {
    // Overdamped: rationalize r1 to avoid catastrophic cancellation when damping^2 >> 4*m*k
    const invZetaSq = (4 * mass * stiffness) / (damping * damping);
    const disc = damping * Math.sqrt(Math.max(0, 1 - invZetaSq));
    const sum = damping + disc;
    const r1 = (-2 * stiffness) / sum;
    const r2 = -sum / (2 * mass);
    const diff = r1 - r2;
    const c1 = (v0 - r2 * x0) / diff;
    const c2 = (r1 * x0 - v0) / diff;
    const e1 = Math.exp(r1 * elapsed);
    const e2 = Math.exp(r2 * elapsed);
    const term1 = e1 === 0 ? 0 : c1 * e1;
    const term2 = e2 === 0 ? 0 : c2 * e2;
    const vel1 = e1 === 0 ? 0 : c1 * r1 * e1;
    const vel2 = e2 === 0 ? 0 : c2 * r2 * e2;
    x = term1 + term2;
    v = vel1 + vel2;
  }

  const scale = Math.max(1, Math.abs(to - from));
  const posTol = 1e-4 * scale;
  const velTol = 1e-3 * scale;
  const settled = damping > 0 && Math.abs(x) <= posTol && Math.abs(v) <= velTol;

  if (settled) {
    return { value: to, velocity: 0, settled: true };
  }
  return { value: to + x, velocity: v, settled: false };
}

function clampByte(n) {
  if (!Number.isFinite(n)) return null;
  return Math.min(255, Math.max(0, Math.round(n)));
}

function clampAlpha(n) {
  if (!Number.isFinite(n)) return null;
  return Math.min(1, Math.max(0, n));
}

function parseColor(input) {
  if (!input) return null;
  if (typeof input === 'object') {
    const r = clampByte(input.r);
    const g = clampByte(input.g);
    const b = clampByte(input.b);
    const a = input.a === undefined ? 1 : clampAlpha(Number(input.a));
    if (r === null || g === null || b === null || a === null) return null;
    return { r, g, b, a };
  }
  if (typeof input !== 'string') return null;
  const s = input.trim();
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: 1,
      };
    }
    if (/^[0-9a-fA-F]{4}$/.test(hex)) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: parseInt(hex[3] + hex[3], 16) / 255,
      };
    }
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }
    if (/^[0-9a-fA-F]{8}$/.test(hex)) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: parseInt(hex.slice(6, 8), 16) / 255,
      };
    }
    return null;
  }
  const rgbMatch = /^rgba?\(\s*([+-]?\d+(?:\.\d+)?)\s*[,\s]\s*([+-]?\d+(?:\.\d+)?)\s*[,\s]\s*([+-]?\d+(?:\.\d+)?)(?:\s*[,/]\s*([+-]?\d+(?:\.\d+)?)(%?))?\s*\)$/i.exec(s);
  if (rgbMatch) {
    const r = clampByte(Number(rgbMatch[1]));
    const g = clampByte(Number(rgbMatch[2]));
    const b = clampByte(Number(rgbMatch[3]));
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      const rawA = Number(rgbMatch[4]);
      a = clampAlpha(rgbMatch[5] === '%' ? rawA / 100 : rawA);
    }
    if (r === null || g === null || b === null || a === null) return null;
    return { r, g, b, a };
  }
  return null;
}

function compositeOver(fg, bg) {
  const a = fg.a;
  if (a >= 1) return { r: fg.r, g: fg.g, b: fg.b, a: 1 };
  if (a <= 0) return { r: bg.r, g: bg.g, b: bg.b, a: 1 };
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

function relativeLuminance({ r, g, b }) {
  const linearize = channel => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/**
 * WCAG 2.x contrast ratio between two sRGB colors (with alpha compositing of fg over bg).
 * Returns 1 when inputs are identical or invalid.
 *
 * @param {string|{r:number,g:number,b:number,a?:number}} fg
 * @param {string|{r:number,g:number,b:number,a?:number}} bg
 * @returns {number}
 */
export function contrastRatio(fg, bg) {
  const c1 = parseColor(fg);
  const c2 = parseColor(bg);
  if (!c1 || !c2) return 1;
  const effectiveBg = c2.a < 1 ? compositeOver(c2, { r: 255, g: 255, b: 255, a: 1 }) : c2;
  const effectiveFg = c1.a < 1 ? compositeOver(c1, effectiveBg) : c1;
  const l1 = relativeLuminance(effectiveFg);
  const l2 = relativeLuminance(effectiveBg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Evaluate whether two colors satisfy WCAG 2.x AA or AAA contrast thresholds.
 *
 * @param {string|{r:number,g:number,b:number}} fg
 * @param {string|{r:number,g:number,b:number}} bg
 * @param {object} [options]
 * @param {'AA'|'AAA'} [options.level='AA']
 * @param {boolean} [options.largeText=false]
 * @returns {boolean}
 */
export function meetsWcag(fg, bg, options = {}) {
  const c1 = parseColor(fg);
  const c2 = parseColor(bg);
  if (!c1 || !c2) return false;
  const opts = options && typeof options === 'object' ? options : {};
  const level = typeof opts.level === 'string' && opts.level.toUpperCase() === 'AAA' ? 'AAA' : 'AA';
  const largeText = Boolean(opts.largeText);
  const threshold = level === 'AAA' ? (largeText ? 4.5 : 7) : (largeText ? 3 : 4.5);
  return contrastRatio(c1, c2) >= threshold;
}

/**
 * Resolve user motion/contrast accessibility preferences via injected matchMedia.
 * Safe fallback when matchMedia is unavailable.
 *
 * @param {object} [options]
 * @param {Function} [options.matchMedia]
 * @returns {{ reducedMotion: boolean, prefersContrast: boolean, forcedColors: boolean }}
 */
export function resolveMotionPreference(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const mm = typeof opts.matchMedia === 'function' ? opts.matchMedia : null;
  if (!mm) {
    return { reducedMotion: false, prefersContrast: false, forcedColors: false };
  }
  const query = q => {
    try {
      return Boolean(mm(q)?.matches);
    } catch {
      return false;
    }
  };
  return {
    reducedMotion: query('(prefers-reduced-motion: reduce)'),
    prefersContrast: query('(prefers-contrast: more)'),
    forcedColors: query('(forced-colors: active)'),
  };
}

/**
 * Create an accessible live-region announcer with queue, deduplication, and rate limiting.
 * 'assertive' politeness is strictly gated to safety events (`safety: true` or `category: 'safety'`).
 *
 * @param {object} [options]
 * @param {Document} [options.document]
 * @param {Function} [options.now]
 * @param {number} [options.minIntervalMs=250]
 * @param {number} [options.defaultDedupeMs=2000]
 * @param {number} [options.maxQueueSize=16]
 */
export function createLiveAnnouncer(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const doc = opts.document && typeof opts.document.createElement === 'function' ? opts.document : null;
  const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const minIntervalMs = Math.max(0, finiteOr(opts.minIntervalMs, 250));
  const defaultDedupeMs = Math.max(0, finiteOr(opts.defaultDedupeMs, 2000));
  const maxQueueSize = Math.max(1, Math.floor(finiteOr(opts.maxQueueSize, 16)));

  let disposed = false;
  let lastEmitAt = -Infinity;
  const recentByText = new Map();
  const queue = [];

  let politeNode = null;
  let assertiveNode = null;

  if (doc) {
    const host = doc.body ?? doc.documentElement ?? null;
    const makeRegion = (politeness, role) => {
      const node = doc.createElement('div');
      node.setAttribute('aria-live', politeness);
      node.setAttribute('aria-atomic', 'true');
      node.setAttribute('role', role);
      node.setAttribute('data-hm-live', politeness);
      if (node.style) {
        node.style.position = 'absolute';
        node.style.width = '1px';
        node.style.height = '1px';
        node.style.overflow = 'hidden';
        node.style.clipPath = 'inset(50%)';
        node.style.whiteSpace = 'nowrap';
      }
      host?.appendChild?.(node);
      return node;
    };
    politeNode = makeRegion('polite', 'status');
    assertiveNode = makeRegion('assertive', 'alert');
  }

  function emitNow(item, timestamp) {
    lastEmitAt = timestamp;
    recentByText.set(item.text, timestamp);
    const target = item.politeness === 'assertive' ? assertiveNode : politeNode;
    if (target) {
      target.textContent = target.textContent === item.text ? `${item.text}\u200B` : item.text;
    }
  }

  function flush() {
    if (disposed || queue.length === 0) return null;
    const currentNow = finiteOr(nowFn(), Date.now());
    if (currentNow - lastEmitAt < minIntervalMs) return null;
    while (queue.length > 0) {
      const next = queue.shift();
      const prevTime = recentByText.get(next.text);
      const nextDedupeMs = finiteOr(next.dedupeMs, defaultDedupeMs);
      if (prevTime !== undefined && currentNow - prevTime < nextDedupeMs) {
        continue;
      }
      emitNow(next, currentNow);
      return next;
    }
    return null;
  }

  function announce(text, announceOpts = {}) {
    if (disposed) return { accepted: false, reason: 'disposed' };
    if (text === null || text === undefined) return { accepted: false, reason: 'empty' };
    const normalized = String(text).trim();
    if (!normalized) return { accepted: false, reason: 'empty' };

    const aOpts = announceOpts && typeof announceOpts === 'object' ? announceOpts : {};
    const currentNow = finiteOr(nowFn(), Date.now());
    const dedupeMs = Math.max(0, finiteOr(aOpts.dedupeMs, defaultDedupeMs));

    const isSafety = aOpts.safety === true || aOpts.category === 'safety';
    const requestedPoliteness = aOpts.politeness === 'assertive' ? 'assertive' : 'polite';
    const effectivePoliteness = requestedPoliteness === 'assertive' && isSafety ? 'assertive' : 'polite';

    const prevTime = recentByText.get(normalized);
    if (prevTime !== undefined && currentNow - prevTime < dedupeMs) {
      return { accepted: false, reason: 'duplicate', politeness: effectivePoliteness };
    }

    const queuedDup = queue.find(
      entry => entry.text === normalized && currentNow - entry.enqueuedAt < dedupeMs
    );
    if (queuedDup) {
      return { accepted: false, reason: 'duplicate', politeness: effectivePoliteness };
    }

    // Drain one pending queued message if rate window has elapsed.
    if (queue.length > 0 && currentNow - lastEmitAt >= minIntervalMs) {
      flush();
    }

    const item = { text: normalized, politeness: effectivePoliteness, enqueuedAt: currentNow, dedupeMs };
    if (currentNow - lastEmitAt >= minIntervalMs) {
      emitNow(item, currentNow);
      return { accepted: true, queued: false, politeness: effectivePoliteness };
    }

    if (queue.length >= maxQueueSize) {
      const politeIdx = queue.findIndex(entry => entry.politeness !== 'assertive');
      queue.splice(politeIdx >= 0 ? politeIdx : 0, 1);
    }
    queue.push(item);
    return { accepted: true, queued: true, politeness: effectivePoliteness };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    queue.length = 0;
    recentByText.clear();
    for (const node of [politeNode, assertiveNode]) {
      if (node) {
        if (typeof node.remove === 'function') node.remove();
        else node.parentNode?.removeChild?.(node);
      }
    }
    politeNode = null;
    assertiveNode = null;
  }

  return {
    announce,
    flush,
    getQueueLength: () => queue.length,
    dispose,
  };
}

function sanitizeNamespace(ns) {
  if (typeof ns !== 'string') return 'hm-';
  const trimmed = ns.trim();
  return /^hm-[a-zA-Z0-9_-]*$/.test(trimmed) ? trimmed : 'hm-';
}

function buildHudCss(ns) {
  return [
    `.${ns}sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;}`,
    `.${ns}letterbox-top,.${ns}letterbox-bottom{position:fixed;left:0;right:0;height:0;background:#05070b;pointer-events:none;z-index:40;}`,
    `.${ns}letterbox-top{top:0;transform-origin:top center;}`,
    `.${ns}letterbox-bottom{bottom:0;transform-origin:bottom center;}`,
    `.${ns}tabular{font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1;}`,
    `.${ns}delta-positive{color:#4ade80;font-weight:600;}`,
    `.${ns}delta-negative{color:#f87171;font-weight:600;}`,
    `.${ns}toast-stack{position:fixed;right:max(16px,env(safe-area-inset-right,0px));bottom:max(16px,env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:8px;max-width:min(360px,calc(100vw - 32px));pointer-events:none;z-index:60;}`,
    `.${ns}toast{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:12px 14px;border-radius:10px;background:rgba(16,20,28,0.94);color:#f8fafc;border:1px solid rgba(255,255,255,0.16);box-shadow:0 8px 24px rgba(0,0,0,0.35);pointer-events:auto;}`,
    `.${ns}toast-close{background:transparent;color:#e2e8f0;border:1px solid rgba(255,255,255,0.25);border-radius:6px;min-width:28px;min-height:28px;cursor:pointer;}`,
    `.${ns}pressable{transition:opacity 120ms ease;cursor:pointer;}`,
    `.${ns}focus-ring:focus-visible{outline:3px solid #ffd166;outline-offset:2px;}`,
    `@media (forced-colors: active){.${ns}focus-ring:focus-visible{outline:3px solid CanvasText;}}`,
  ].join('\n');
}

function stripTransformKeyframes(keyframes) {
  if (!Array.isArray(keyframes)) return keyframes;
  const cleaned = keyframes.map(frame => {
    if (!frame || typeof frame !== 'object') return { opacity: 1 };
    const next = {};
    for (const [k, v] of Object.entries(frame)) {
      if (k !== 'transform') next[k] = v;
    }
    if (Object.keys(next).length === 0) {
      next.opacity = 1;
    }
    return next;
  });
  const hasOpacity = cleaned.some(frame => Object.hasOwn(frame, 'opacity'));
  if (!hasOpacity && cleaned.length >= 2) {
    cleaned[0] = { ...cleaned[0], opacity: 0.7 };
    cleaned[cleaned.length - 1] = { ...cleaned[cleaned.length - 1], opacity: 1 };
  }
  return cleaned;
}

/**
 * Format signed monetary/numeric delta with explicit '+' / '−' symbol (never color-only).
 *
 * @param {number} delta
 * @param {object} [options]
 * @param {string} [options.currency='¥']
 * @param {number} [options.decimals=2]
 * @returns {string}
 */
export function formatSignedDelta(delta, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const currency = typeof opts.currency === 'string' ? opts.currency : '¥';
  const decimals = Math.max(0, Math.min(6, Math.floor(finiteOr(opts.decimals, 2))));
  const val = finiteOr(delta, 0);
  const absFormatted = Math.abs(val).toFixed(decimals);
  if (val > 0) return `+${currency}${absFormatted}`;
  if (val < 0) return `−${currency}${absFormatted}`;
  return `${currency}${absFormatted}`;
}

/**
 * Create cinematic HUD micro-motion controller with letterbox bars, tabular counter animation,
 * spring-stacked Esc-dismissible toasts, press feedback, and reduced-motion compliance.
 *
 * @param {object} [options]
 * @param {Document} [options.document]
 * @param {Function} [options.matchMedia]
 * @param {string} [options.styleNamespace='hm-']
 * @param {number} [options.maxToasts=4]
 * @param {string} [options.locale='zh-CN']
 * @param {Function} [options.CSSStyleSheet]
 */
export function createHudMotion(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const doc = opts.document && typeof opts.document.createElement === 'function' ? opts.document : null;
  const matchMedia = typeof opts.matchMedia === 'function' ? opts.matchMedia : null;
  const ns = sanitizeNamespace(opts.styleNamespace);
  const maxToasts = Math.max(1, Math.floor(finiteOr(opts.maxToasts, 4)));
  const locale = typeof opts.locale === 'string' ? opts.locale : 'zh-CN';

  let disposed = false;
  let injectedSheet = null;
  let injectedStyleEl = null;
  let letterboxTop = null;
  let letterboxBottom = null;
  let toastStack = null;
  let toastSeq = 0;
  let letterboxSeq = 0;

  const activeAnimations = new Set();
  const exitingNodes = new Set();
  const toasts = [];
  const cleanupListeners = [];

  function detachNode(node) {
    if (!node) return;
    if (typeof node.remove === 'function') node.remove();
    else node.parentNode?.removeChild?.(node);
  }

  function onAnimationComplete(anim, callback) {
    let done = false;
    const finishOnce = () => {
      if (done) return;
      done = true;
      callback();
    };
    if (typeof anim.finished?.then === 'function') {
      anim.finished.then(finishOnce, finishOnce);
    }
    const prevFinish = anim.onfinish;
    anim.onfinish = (...args) => {
      prevFinish?.(...args);
      finishOnce();
    };
    const prevCancel = anim.oncancel;
    anim.oncancel = (...args) => {
      prevCancel?.(...args);
      finishOnce();
    };
  }

  if (doc) {
    const cssText = buildHudCss(ns);
    const SheetCtor = opts.CSSStyleSheet ?? doc.defaultView?.CSSStyleSheet ?? globalThis.CSSStyleSheet;
    if (Array.isArray(doc.adoptedStyleSheets) && typeof SheetCtor === 'function') {
      try {
        const sheet = new SheetCtor();
        if (typeof sheet.replaceSync === 'function') {
          sheet.replaceSync(cssText);
          doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
          injectedSheet = sheet;
        }
      } catch {
        injectedSheet = null;
      }
    }
    if (!injectedSheet) {
      const styleEl = doc.createElement('style');
      styleEl.setAttribute('data-hm', ns);
      styleEl.textContent = cssText;
      const styleHost = doc.head ?? doc.documentElement ?? doc.body;
      styleHost?.appendChild?.(styleEl);
      injectedStyleEl = styleEl;
    }
  }

  function getPreferences() {
    return resolveMotionPreference({ matchMedia });
  }

  function animateElement(el, keyframes, animOpts = {}) {
    if (disposed || !el || typeof el.animate !== 'function') return null;
    const { reducedMotion } = getPreferences();
    const finalFrames = reducedMotion ? stripTransformKeyframes(keyframes) : keyframes;
    const baseDuration = Math.max(0, finiteOr(animOpts.duration, MOTION_TOKENS.enter.durationMs));
    const finalOpts = {
      ...animOpts,
      duration: reducedMotion ? Math.min(baseDuration, 120) : baseDuration,
      easing: reducedMotion ? 'linear' : (animOpts.easing ?? MOTION_TOKENS.enter.easing),
      fill: animOpts.fill ?? 'both',
    };
    const anim = el.animate(finalFrames, finalOpts);
    if (anim) {
      activeAnimations.add(anim);
      if (typeof anim.finished?.then === 'function') {
        anim.finished.then(() => activeAnimations.delete(anim), () => activeAnimations.delete(anim));
      }
    }
    return anim;
  }

  function ensureLetterbox() {
    if (!doc) return null;
    if (!letterboxTop || !letterboxBottom) {
      const host = doc.body ?? doc.documentElement;
      letterboxTop = doc.createElement('div');
      letterboxTop.className = `${ns}letterbox-top`;
      letterboxTop.setAttribute('aria-hidden', 'true');
      letterboxBottom = doc.createElement('div');
      letterboxBottom.className = `${ns}letterbox-bottom`;
      letterboxBottom.setAttribute('aria-hidden', 'true');
      host?.appendChild?.(letterboxTop);
      host?.appendChild?.(letterboxBottom);
    }
    return { top: letterboxTop, bottom: letterboxBottom };
  }

  function setLetterbox(open, lbOpts = {}) {
    if (disposed) return { open: false, heightPx: 0, reducedMotion: getPreferences().reducedMotion };
    const isOpen = Boolean(open);
    const heightPx = Math.max(0, finiteOr(lbOpts?.heightPx, 56));
    const duration = finiteOr(lbOpts?.durationMs, MOTION_TOKENS.letterbox.durationMs);
    const { reducedMotion } = getPreferences();
    const bars = ensureLetterbox();

    if (bars) {
      const seq = ++letterboxSeq;
      bars.top.setAttribute('data-open', String(isOpen));
      bars.bottom.setAttribute('data-open', String(isOpen));

      const topFrames = isOpen
        ? [{ transform: 'translateY(-100%)', opacity: 0 }, { transform: 'translateY(0%)', opacity: 1 }]
        : [{ transform: 'translateY(0%)', opacity: 1 }, { transform: 'translateY(-100%)', opacity: 0 }];
      const bottomFrames = isOpen
        ? [{ transform: 'translateY(100%)', opacity: 0 }, { transform: 'translateY(0%)', opacity: 1 }]
        : [{ transform: 'translateY(0%)', opacity: 1 }, { transform: 'translateY(100%)', opacity: 0 }];

      if (isOpen) {
        const targetHeight = `${heightPx}px`;
        if (bars.top.style) bars.top.style.height = targetHeight;
        if (bars.bottom.style) bars.bottom.style.height = targetHeight;
        animateElement(bars.top, topFrames, { duration, easing: MOTION_TOKENS.letterbox.easing });
        animateElement(bars.bottom, bottomFrames, { duration, easing: MOTION_TOKENS.letterbox.easing });
      } else {
        const collapseBar = bar => {
          if (disposed || seq !== letterboxSeq) return;
          if (bar.style) bar.style.height = '0px';
        };
        const topAnim = animateElement(bars.top, topFrames, { duration, easing: MOTION_TOKENS.letterbox.easing });
        const bottomAnim = animateElement(bars.bottom, bottomFrames, { duration, easing: MOTION_TOKENS.letterbox.easing });
        if (reducedMotion || !topAnim) {
          collapseBar(bars.top);
        } else {
          onAnimationComplete(topAnim, () => collapseBar(bars.top));
        }
        if (reducedMotion || !bottomAnim) {
          collapseBar(bars.bottom);
        } else {
          onAnimationComplete(bottomAnim, () => collapseBar(bars.bottom));
        }
      }
    }
    return { open: isOpen, heightPx: isOpen ? heightPx : 0, reducedMotion };
  }

  function animateCounter(el, counterOpts = {}) {
    if (disposed || !el) return null;
    const cOpts = counterOpts && typeof counterOpts === 'object' ? counterOpts : {};
    const from = finiteOr(cOpts.from, 0);
    const to = finiteOr(cOpts.to, 0);
    const delta = to - from;
    const duration = finiteOr(cOpts.durationMs, MOTION_TOKENS.ticker.durationMs);

    el.classList?.add?.(`${ns}tabular`);
    el.classList?.remove?.(`${ns}delta-positive`, `${ns}delta-negative`);
    if (delta > 0) el.classList?.add?.(`${ns}delta-positive`);
    else if (delta < 0) el.classList?.add?.(`${ns}delta-negative`);

    if (cOpts.ticker && typeof cOpts.ticker.set === 'function') {
      cOpts.ticker.set(to, { initial: Boolean(cOpts.initial) });
      el.setAttribute?.('data-delta-sign', delta > 0 ? 'positive' : delta < 0 ? 'negative' : 'neutral');
      const text = typeof el.textContent === 'string' ? el.textContent : String(to);
      return { from, to, delta, text };
    }

    const formatted = typeof cOpts.formatter === 'function'
      ? String(cOpts.formatter(to, delta))
      : formatSignedDelta(cOpts.showDelta ? delta : to, {
        currency: cOpts.currency ?? '¥',
        decimals: cOpts.decimals ?? 2,
      });

    el.textContent = formatted;
    el.setAttribute?.('data-delta-sign', delta > 0 ? 'positive' : delta < 0 ? 'negative' : 'neutral');

    const frames = delta >= 0
      ? [{ transform: 'translateY(4px)', opacity: 0.65 }, { transform: 'translateY(0)', opacity: 1 }]
      : [{ transform: 'translateY(-4px)', opacity: 0.65 }, { transform: 'translateY(0)', opacity: 1 }];

    animateElement(el, frames, { duration, easing: MOTION_TOKENS.ticker.easing });
    return { from, to, delta, text: formatted };
  }

  function ensureToastStack() {
    if (!doc) return null;
    if (!toastStack) {
      toastStack = doc.createElement('div');
      toastStack.className = `${ns}toast-stack`;
      toastStack.setAttribute('role', 'region');
      toastStack.setAttribute('aria-label', localize('toast.region', locale));
      const host = doc.body ?? doc.documentElement;
      host?.appendChild?.(toastStack);
    }
    return toastStack;
  }

  function removeToastRecord(entry) {
    const idx = toasts.indexOf(entry);
    if (idx >= 0) toasts.splice(idx, 1);
    if (entry.node) {
      exitingNodes.delete(entry.node);
      detachNode(entry.node);
    }
  }

  function dismissToast(id) {
    const idx = toasts.findIndex(t => t.id === id);
    if (idx < 0) return false;
    const [entry] = toasts.splice(idx, 1);
    if (!entry.node) return true;

    const { reducedMotion } = getPreferences();
    const exitAnim = reducedMotion
      ? null
      : animateElement(
        entry.node,
        [{ transform: 'translateY(0) scale(1)', opacity: 1 }, { transform: 'translateY(6px) scale(0.96)', opacity: 0 }],
        { duration: MOTION_TOKENS.exit.durationMs, easing: MOTION_TOKENS.exit.easing }
      );

    if (!exitAnim) {
      detachNode(entry.node);
      return true;
    }

    exitingNodes.add(entry.node);
    onAnimationComplete(exitAnim, () => {
      exitingNodes.delete(entry.node);
      detachNode(entry.node);
    });
    return true;
  }

  function pushToast(toastOpts = {}) {
    if (disposed) return null;
    const tOpts = toastOpts && typeof toastOpts === 'object' ? toastOpts : {};
    const id = tOpts.id != null ? String(tOpts.id) : `toast-${++toastSeq}`;
    const title = tOpts.title != null ? String(tOpts.title) : '';
    const message = tOpts.message != null ? String(tOpts.message) : '';
    const tone = typeof tOpts.tone === 'string' ? tOpts.tone : 'info';

    while (toasts.length >= maxToasts) {
      removeToastRecord(toasts[0]);
    }

    let node = null;
    if (doc) {
      const stack = ensureToastStack();
      node = doc.createElement('div');
      node.className = `${ns}toast`;
      node.setAttribute('role', 'status');
      node.setAttribute('data-tone', tone);
      node.setAttribute('data-toast-id', id);

      const body = doc.createElement('div');
      body.textContent = title && message ? `${title}: ${message}` : (title || message);

      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = `${ns}toast-close ${ns}focus-ring`;
      closeBtn.setAttribute('aria-label', localize('toast.close', locale));
      closeBtn.textContent = '×';
      closeBtn.addEventListener?.('click', () => dismissToast(id));

      node.appendChild?.(body);
      node.appendChild?.(closeBtn);
      stack?.appendChild?.(node);

      animateElement(
        node,
        [{ transform: 'translateY(12px) scale(0.96)', opacity: 0 }, { transform: 'translateY(0) scale(1)', opacity: 1 }],
        { duration: MOTION_TOKENS.enter.durationMs, easing: MOTION_TOKENS.enter.easing }
      );
    }

    const record = { id, title, message, tone, node };
    toasts.push(record);
    return { id, title, message, tone };
  }

  if (doc && typeof doc.addEventListener === 'function') {
    const onKeyDown = evt => {
      if (evt?.key === 'Escape' && toasts.length > 0) {
        const newest = toasts[toasts.length - 1];
        dismissToast(newest.id);
      }
    };
    doc.addEventListener('keydown', onKeyDown);
    cleanupListeners.push(() => doc.removeEventListener?.('keydown', onKeyDown));
  }

  function bindPressFeedback(el) {
    if (disposed || !el) return () => {};
    el.classList?.add?.(`${ns}pressable`, `${ns}focus-ring`);
    const onDown = () => {
      animateElement(
        el,
        [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.97)', opacity: 0.92 }],
        { duration: 90, easing: MOTION_TOKENS.exit.easing }
      );
    };
    const onUp = () => {
      animateElement(
        el,
        [{ transform: 'scale(0.97)', opacity: 0.92 }, { transform: 'scale(1)', opacity: 1 }],
        { duration: 140, easing: MOTION_TOKENS.enter.easing }
      );
    };
    el.addEventListener?.('pointerdown', onDown);
    el.addEventListener?.('pointerup', onUp);
    el.addEventListener?.('pointercancel', onUp);

    const unbind = () => {
      el.removeEventListener?.('pointerdown', onDown);
      el.removeEventListener?.('pointerup', onUp);
      el.removeEventListener?.('pointercancel', onUp);
    };
    cleanupListeners.push(unbind);
    return unbind;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    letterboxSeq += 1;

    for (const anim of activeAnimations) {
      anim.cancel?.();
    }
    activeAnimations.clear();

    while (cleanupListeners.length > 0) {
      cleanupListeners.pop()();
    }

    while (toasts.length > 0) {
      removeToastRecord(toasts[0]);
    }

    for (const node of exitingNodes) {
      detachNode(node);
    }
    exitingNodes.clear();

    for (const node of [letterboxTop, letterboxBottom, toastStack, injectedStyleEl]) {
      detachNode(node);
    }
    letterboxTop = null;
    letterboxBottom = null;
    toastStack = null;
    injectedStyleEl = null;

    if (doc && injectedSheet && Array.isArray(doc.adoptedStyleSheets)) {
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter(s => s !== injectedSheet);
    }
    injectedSheet = null;
  }

  return {
    styleNamespace: ns,
    setLetterbox,
    animateCounter,
    pushToast,
    dismissToast,
    getToasts: () => toasts.map(({ id, title, message, tone }) => ({ id, title, message, tone })),
    bindPressFeedback,
    getPreferences,
    dispose,
  };
}

const HAPTIC_PATTERNS = Object.freeze({
  tap: Object.freeze([10]),
  success: Object.freeze([12, 30, 18]),
  warning: Object.freeze([24, 40, 24]),
});

/**
 * Trigger tactile feedback when enabled and supported by navigator.vibrate.
 *
 * @param {'tap'|'success'|'warning'|number|number[]} pattern
 * @param {object} [options]
 * @param {boolean} [options.enabled=true]
 * @param {Navigator} [options.navigator]
 * @returns {boolean}
 */
export function haptic(pattern, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  if (opts.enabled === false) return false;
  const nav = opts.navigator;
  if (!nav || typeof nav.vibrate !== 'function') return false;

  let seq = null;
  if (typeof pattern === 'string' && Object.hasOwn(HAPTIC_PATTERNS, pattern)) {
    seq = [...HAPTIC_PATTERNS[pattern]];
  } else if (typeof pattern === 'number' && Number.isFinite(pattern) && pattern > 0) {
    seq = [Math.round(pattern)];
  } else if (Array.isArray(pattern)) {
    const cleaned = pattern.filter(n => typeof n === 'number' && Number.isFinite(n) && n >= 0).map(n => Math.round(n));
    if (cleaned.length > 0) seq = cleaned;
  }
  if (!seq) return false;

  try {
    return Boolean(nav.vibrate(seq));
  } catch {
    return false;
  }
}

/**
 * Read safe-area insets from injected getComputedStyle and document.
 *
 * @param {object} [options]
 * @param {Function} [options.getComputedStyle]
 * @param {Document} [options.document]
 * @returns {{ top: number, right: number, bottom: number, left: number }}
 */
export function safeAreaInsets(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const gcs = typeof opts.getComputedStyle === 'function' ? opts.getComputedStyle : null;
  const root = opts.document?.documentElement ?? null;
  if (!gcs || !root) {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  try {
    const style = gcs(root);
    const readPx = prop => {
      const raw = style?.getPropertyValue?.(prop) ?? style?.[prop] ?? '0';
      const num = parseFloat(String(raw));
      return Number.isFinite(num) && num >= 0 ? num : 0;
    };
    return {
      top: readPx('--safe-area-inset-top') || readPx('paddingTop'),
      right: readPx('--safe-area-inset-right') || readPx('paddingRight'),
      bottom: readPx('--safe-area-inset-bottom') || readPx('paddingBottom'),
      left: readPx('--safe-area-inset-left') || readPx('paddingLeft'),
    };
  } catch {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
}

/**
 * Compute responsive HUD layout metrics with guaranteed non-overflow at up to 200%+ font scale.
 *
 * @param {object} [options]
 * @param {number} [options.viewportWidth=1280]
 * @param {number} [options.viewportHeight=720]
 * @param {number} [options.fontScale=1]
 * @param {number} [options.baseFontPx=16]
 * @param {{top?:number,right?:number,bottom?:number,left?:number}} [options.insets]
 */
export function computeScaledLayout(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const vw = Math.max(0, finiteOr(opts.viewportWidth, 1280));
  const vh = Math.max(0, finiteOr(opts.viewportHeight, 720));
  const rawScale = finiteOr(opts.fontScale, 1);
  const fontScale = Math.min(3, Math.max(0.5, rawScale));
  const baseFontPx = Math.max(10, Math.min(32, finiteOr(opts.baseFontPx, 16)));
  const rawInsets = opts.insets && typeof opts.insets === 'object' ? opts.insets : {};
  const insets = {
    top: Math.max(0, finiteOr(rawInsets.top, 0)),
    right: Math.max(0, finiteOr(rawInsets.right, 0)),
    bottom: Math.max(0, finiteOr(rawInsets.bottom, 0)),
    left: Math.max(0, finiteOr(rawInsets.left, 0)),
  };

  const availableWidth = Math.max(0, vw - insets.left - insets.right);
  const availableHeight = Math.max(0, vh - insets.top - insets.bottom);
  const paddingX = Math.min(24, Math.max(8, Math.floor(availableWidth * 0.04)));
  const innerWidth = availableWidth - paddingX * 2;
  const effectiveFontPx = Math.round(baseFontPx * fontScale * 100) / 100;
  const lineHeightPx = Math.round(effectiveFontPx * 1.4 * 100) / 100;
  const minReadableWidth = Math.round(effectiveFontPx * 6.5);
  const targetHudWidth = Math.round(420 * Math.min(fontScale, 1.5));
  const hudMaxWidth = Math.max(0, Math.min(Math.max(0, innerWidth), targetHudWidth));
  const compactMode = availableWidth < 480 || fontScale >= 1.75;
  const overflows =
    innerWidth < minReadableWidth ||
    hudMaxWidth > availableWidth ||
    lineHeightPx > availableHeight;

  return {
    viewportWidth: vw,
    viewportHeight: vh,
    fontScale,
    effectiveFontPx,
    lineHeightPx,
    paddingX,
    availableWidth,
    availableHeight,
    hudMaxWidth,
    compactMode,
    overflows,
  };
}
