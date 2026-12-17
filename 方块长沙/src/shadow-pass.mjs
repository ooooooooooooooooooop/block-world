const cacheKeys = ['sunMatrixKey', 'viewportKey', 'staticPageVersion', 'layerMask', 'contextVersion'];

export function classifyShadowCaster({ domain, kind, lodTier, castShadow = true }) {
  if (!castShadow) return 'contact-only';
  if (domain === 'static-shell') return 'static-depth';
  if (kind === 'player' || lodTier === 'near') return 'dynamic-near';
  return 'contact-only';
}

/** For Three.js' synchronous render passes. Safe to nest around a clear patch. */
export function withProtectedRendererClear(renderer, fn) {
  const state = ['autoClear', 'clear'].map(key => [key, Object.getOwnPropertyDescriptor(renderer, key)]);
  try {
    return fn();
  } finally {
    for (const [key, descriptor] of state) {
      if (descriptor) Object.defineProperty(renderer, key, descriptor);
      else delete renderer[key];
    }
  }
}

/** Feed the actual shadow projection key and the versions of intersecting
 * committed caster pages, excluding actors. The draw hook owns the existing
 * static depth cache and its paired sampling matrix. */
export function createShadowPass({ fallbackNativePCF = false } = {}) {
  let cachedKeys;

  function readKeys(state) {
    return cacheKeys.map(key => {
      const value = state[key];
      if (value == null || !['string', 'number', 'bigint'].includes(typeof value) ||
          (typeof value === 'number' && !Number.isFinite(value))) {
        throw new TypeError(`Invalid static shadow cache key: ${key}`);
      }
      return value;
    });
  }

  function changed(keys) {
    return !cachedKeys || keys.some((key, i) => !Object.is(key, cachedKeys[i]));
  }

  // Use as a pure query until the depth and matrix are successfully published.
  function evaluateStaticShadowCache(state) {
    return !fallbackNativePCF && changed(readKeys(state));
  }

  return {
    fallbackNativePCF, evaluateStaticShadowCache,
    invalidateStaticShadowCache() { cachedKeys = undefined; },
    render(renderer, state, { drawStaticDepth, drawDynamicNear, drawNativePCF }) {
      return withProtectedRendererClear(renderer, () => {
        if (fallbackNativePCF) return drawNativePCF();
        const keys = readKeys(state);
        if (changed(keys)) {
          // A partial rebuild can invalidate the previous target on failure.
          cachedKeys = undefined;
          drawStaticDepth();
          cachedKeys = keys;
        }
        return drawDynamicNear();
      });
    },
  };
}
