/**
 * L2 Render Layer — Extensible, data-driven Material & Theme Registry.
 *
 * Design principles:
 * - Zero hardcoded domain/city assumptions; everything is dynamically registrable.
 * - Pure headless-safe ESM module: no DOM globals, no dynamic point lights, no animation-loop globals,
 *   no upward imports (L3 world / L4 gameplay / L5 app).
 * - Deeply frozen resolved specs with strict NaN/Infinity sanitization.
 * - Multi-theme inheritance (single or multi-parent DAG) with cycle detection.
 * - Middleware resolver pipeline (`useResolver`) for weather/time/city/season adaptation.
 * - Unified resource tracking and idempotent `dispose()` for GPU memory safety.
 */

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const SAFE_DEFAULTS = Object.freeze({
  color: "#cccccc",
  roughness: 0.75,
  metalness: 0.0,
  emissive: "#000000",
  emissiveIntensity: 0.0,
  opacity: 1.0,
  transparent: false,
});

function isPlainObject(value) {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertNonEmptyString(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

function deepClone(value, seen = new WeakSet()) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    throw new TypeError("Circular reference detected in material specification");
  }
  seen.add(value);

  if (Array.isArray(value)) {
    const arr = value.map((item) => deepClone(item, seen));
    seen.delete(value);
    return arr;
  }

  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = deepClone(v, seen);
    }
    seen.delete(value);
    return out;
  }

  seen.delete(value);
  return value;
}

function deepMerge(base, patch) {
  if (patch === undefined) return deepClone(base);
  if (!isPlainObject(base) || !isPlainObject(patch)) {
    return deepClone(patch);
  }
  const result = deepClone(base);
  for (const [key, value] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(key) || value === undefined) continue;
    if (isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = deepMerge(result[key], value);
    } else {
      result[key] = deepClone(value);
    }
  }
  return result;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) {
    return value;
  }
  if (seen.has(value) || Object.isFrozen(value)) {
    return value;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      deepFreeze(value[i], seen);
    }
  } else if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      deepFreeze(value[key], seen);
    }
  }
  return Object.freeze(value);
}

function clamp(value, min, max, fallback) {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  if (num < min) return min;
  if (num > max) return max;
  return num;
}

function sanitizeColor(value, fallback) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 0) return trimmed;
    return fallback;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return fallback;
    const clamped = Math.max(0, Math.min(0xffffff, Math.round(value)));
    return clamped;
  }
  return fallback;
}

function sanitizeFiniteTree(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeFiniteTree(item));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = sanitizeFiniteTree(v);
    }
    return out;
  }
  return value;
}

function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const unique = [];
  const seen = new Set();
  for (const item of tags) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique;
}

function normalizeMaterialSpec(rawSpec, fallbackSpec) {
  const src = isPlainObject(rawSpec) ? rawSpec : {};
  const cleaned = sanitizeFiniteTree(src);
  const fb = isPlainObject(fallbackSpec) ? fallbackSpec : SAFE_DEFAULTS;

  const opacity = clamp(src.opacity, 0, 1, clamp(fb.opacity, 0, 1, SAFE_DEFAULTS.opacity));

  const normalized = {
    ...cleaned,
    color: sanitizeColor(src.color, sanitizeColor(fb.color, SAFE_DEFAULTS.color)),
    roughness: clamp(
      src.roughness,
      0,
      1,
      clamp(fb.roughness, 0, 1, SAFE_DEFAULTS.roughness)
    ),
    metalness: clamp(
      src.metalness,
      0,
      1,
      clamp(fb.metalness, 0, 1, SAFE_DEFAULTS.metalness)
    ),
    emissive: sanitizeColor(src.emissive, sanitizeColor(fb.emissive, SAFE_DEFAULTS.emissive)),
    emissiveIntensity: clamp(
      src.emissiveIntensity,
      0,
      Number.MAX_SAFE_INTEGER,
      clamp(fb.emissiveIntensity, 0, Number.MAX_SAFE_INTEGER, SAFE_DEFAULTS.emissiveIntensity)
    ),
    opacity,
    transparent: typeof src.transparent === "boolean" ? src.transparent : opacity < 1,
    textureConfig: isPlainObject(cleaned.textureConfig) ? cleaned.textureConfig : null,
    tags: normalizeTags(src.tags),
    metadata: isPlainObject(cleaned.metadata) ? cleaned.metadata : {},
  };

  return normalized;
}

function normalizeExtendsList(ext) {
  if (ext === undefined || ext === null) return [];
  if (typeof ext === "string") {
    const trimmed = ext.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(ext)) {
    const out = [];
    for (const item of ext) {
      if (typeof item !== "string" || item.trim().length === 0) {
        throw new TypeError("Each entry in `extends` must be a non-empty string");
      }
      out.push(item.trim());
    }
    return out;
  }
  throw new TypeError("`extends` must be a string, an array of strings, or null/undefined");
}

function matchOverridePattern(pattern, presetId) {
  if (pattern === "*") return { matched: true, specificity: 0 };
  if (pattern === presetId) return { matched: true, specificity: Number.MAX_SAFE_INTEGER };
  if (pattern.endsWith(".*")) {
    const prefix = pattern.slice(0, -1); // includes trailing '.'
    if (presetId.startsWith(prefix)) {
      return { matched: true, specificity: prefix.length };
    }
  } else if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -1); // includes trailing '/'
    if (presetId.startsWith(prefix)) {
      return { matched: true, specificity: prefix.length };
    }
  } else if (pattern.endsWith(":*")) {
    const prefix = pattern.slice(0, -1); // includes trailing ':'
    if (presetId.startsWith(prefix)) {
      return { matched: true, specificity: prefix.length };
    }
  } else if (pattern.endsWith("*")) {
    const prefix = pattern.slice(0, -1);
    if (presetId.startsWith(prefix)) {
      return { matched: true, specificity: prefix.length };
    }
  }
  return { matched: false, specificity: -1 };
}

function matchesNamespace(id, namespace) {
  if (!namespace) return true;
  if (id === namespace) return true;
  if (namespace.endsWith(".") || namespace.endsWith("/") || namespace.endsWith(":")) {
    return id.startsWith(namespace);
  }
  return (
    id.startsWith(`${namespace}.`) ||
    id.startsWith(`${namespace}/`) ||
    id.startsWith(`${namespace}:`)
  );
}

/**
 * Default safe fallback specification used when a requested preset ID is unregistered.
 */
export const FALLBACK_MATERIAL_SPEC = deepFreeze({
  color: "#c8ccd0",
  roughness: 0.8,
  metalness: 0.0,
  emissive: "#000000",
  emissiveIntensity: 0.0,
  opacity: 1.0,
  transparent: false,
  textureConfig: null,
  tags: ["fallback"],
  metadata: { fallback: true },
});

/**
 * Optional, pluggable generic urban material presets.
 * Callers may pass this to `createMaterialRegistry({ presets: DEFAULT_URBAN_PRESETS })`,
 * extend/override any subset, or omit it entirely for a blank registry.
 */
export const DEFAULT_URBAN_PRESETS = deepFreeze({
  "facade.plaster.warm": {
    color: "#dfd5c8",
    roughness: 0.86,
    metalness: 0.0,
    emissive: "#000000",
    emissiveIntensity: 0.0,
    textureConfig: { kind: "plaster", repeat: [2, 2], grain: 0.25 },
    tags: ["facade", "building", "plaster"],
    metadata: { category: "facade" },
  },
  "facade.brick.terracotta": {
    color: "#a85a48",
    roughness: 0.88,
    metalness: 0.0,
    emissive: "#000000",
    emissiveIntensity: 0.0,
    textureConfig: { kind: "brick", repeat: [3, 2], mortarWidth: 0.06 },
    tags: ["facade", "building", "brick"],
    metadata: { category: "facade" },
  },
  "facade.glass.curtain": {
    color: "#6d8ea6",
    roughness: 0.16,
    metalness: 0.35,
    emissive: "#101b24",
    emissiveIntensity: 0.08,
    opacity: 0.88,
    transparent: true,
    textureConfig: { kind: "curtain-grid", repeat: [4, 6] },
    tags: ["facade", "building", "glass"],
    metadata: { category: "facade" },
  },
  "road.asphalt.main": {
    color: "#3f434a",
    roughness: 0.9,
    metalness: 0.02,
    emissive: "#000000",
    emissiveIntensity: 0.0,
    textureConfig: { kind: "asphalt", repeat: [4, 4], aggregate: 0.35 },
    tags: ["road", "ground", "asphalt"],
    metadata: { category: "ground" },
  },
  "road.sidewalk.stone": {
    color: "#9a9b98",
    roughness: 0.84,
    metalness: 0.0,
    emissive: "#000000",
    emissiveIntensity: 0.0,
    textureConfig: { kind: "paver-grid", repeat: [6, 6] },
    tags: ["road", "ground", "sidewalk"],
    metadata: { category: "ground" },
  },
  "road.marking.paint": {
    color: "#ebe6d8",
    roughness: 0.65,
    metalness: 0.0,
    emissive: "#000000",
    emissiveIntensity: 0.0,
    textureConfig: null,
    tags: ["road", "marking"],
    metadata: { category: "ground" },
  },
  "street.furniture.metal": {
    color: "#4a535c",
    roughness: 0.42,
    metalness: 0.68,
    emissive: "#000000",
    emissiveIntensity: 0.0,
    textureConfig: null,
    tags: ["street", "furniture", "metal"],
    metadata: { category: "street" },
  },
  "street.furniture.wood": {
    color: "#8a6242",
    roughness: 0.78,
    metalness: 0.0,
    emissive: "#000000",
    emissiveIntensity: 0.0,
    textureConfig: { kind: "wood-slat", repeat: [2, 1] },
    tags: ["street", "furniture", "wood"],
    metadata: { category: "street" },
  },
  "vehicle.body.gloss": {
    color: "#2f6b9a",
    roughness: 0.24,
    metalness: 0.55,
    emissive: "#000000",
    emissiveIntensity: 0.0,
    textureConfig: null,
    tags: ["vehicle", "paint"],
    metadata: { category: "vehicle" },
  },
  "vehicle.rubber.tire": {
    color: "#222428",
    roughness: 0.92,
    metalness: 0.0,
    emissive: "#000000",
    emissiveIntensity: 0.0,
    textureConfig: null,
    tags: ["vehicle", "rubber"],
    metadata: { category: "vehicle" },
  },
  "terrain.foliage.grass": {
    color: "#5d8452",
    roughness: 0.9,
    metalness: 0.0,
    emissive: "#000000",
    emissiveIntensity: 0.0,
    textureConfig: { kind: "foliage", repeat: [4, 4] },
    tags: ["terrain", "nature"],
    metadata: { category: "terrain" },
  },
  "terrain.water.surface": {
    color: "#3d7a8c",
    roughness: 0.14,
    metalness: 0.12,
    emissive: "#081c22",
    emissiveIntensity: 0.05,
    opacity: 0.86,
    transparent: true,
    textureConfig: { kind: "water-ripple", repeat: [8, 8] },
    tags: ["terrain", "water"],
    metadata: { category: "terrain" },
  },
});

/**
 * Optional adapter that turns a Three.js namespace into a `materialFactory`
 * compatible with `createMaterialRegistry({ materialFactory })`.
 * Never instantiates PointLight or touches DOM globals.
 */
export function createThreeMaterialFactory(THREE, { MaterialClass } = {}) {
  const Ctor = MaterialClass ?? THREE?.MeshStandardMaterial;
  if (typeof Ctor !== "function") {
    throw new TypeError("createThreeMaterialFactory requires a Three.js namespace or MaterialClass");
  }
  return (spec, context, { texture }) => {
    const params = {
      color: spec.color,
      roughness: spec.roughness,
      metalness: spec.metalness,
      emissive: spec.emissive,
      emissiveIntensity: spec.emissiveIntensity,
      opacity: spec.opacity,
      transparent: spec.transparent,
    };
    if (texture) {
      params.map = texture;
    }
    if (spec.side !== undefined) {
      params.side = spec.side;
    }
    const material = new Ctor(params);
    material.userData = {
      ...(material.userData ?? {}),
      materialRegistryId: context?.id ?? null,
      materialRegistryTheme: context?.theme ?? null,
      materialRegistryMetadata: spec.metadata,
    };
    return material;
  };
}

/**
 * Creates an extensible, zero-hardcoded L2 Material & Theme Registry.
 *
 * @param {object} [options]
 * @param {string} [options.defaultTheme='default'] Initial default & active theme ID.
 * @param {Record<string, object>} [options.themes={}] Initial themes map.
 * @param {Record<string, object>} [options.presets={}] Initial presets map.
 * @param {Record<string, Function>} [options.filters={}] Named filter predicates for `listPresets`.
 * @param {object} [options.fallbackPreset] Custom fallback material spec when a preset ID is missing.
 * @param {Array<Function|{fn: Function, priority?: number, name?: string}>} [options.resolvers=[]] Initial resolvers.
 * @param {Function|null} [options.materialFactory=null] Optional factory `(spec, context, helpers) => material`.
 * @param {Function|null} [options.textureFactory=null] Optional factory `(textureConfig, spec, context) => texture`.
 */
export function createMaterialRegistry({
  defaultTheme = "default",
  themes = {},
  presets = {},
  filters = {},
  fallbackPreset = FALLBACK_MATERIAL_SPEC,
  resolvers = [],
  materialFactory = null,
  textureFactory = null,
} = {}) {
  const normalizedDefaultTheme = assertNonEmptyString(defaultTheme, "defaultTheme");

  const presetMap = new Map();
  const themeMap = new Map();
  const filterMap = new Map();
  const resolverList = [];
  const trackedResources = new Set();
  const materialCache = new Map();

  let activeTheme = normalizedDefaultTheme;
  let version = 0;
  let resolverSeq = 0;

  const safeFallbackSpec = deepFreeze(normalizeMaterialSpec(fallbackPreset, FALLBACK_MATERIAL_SPEC));

  function bumpVersion() {
    version += 1;
  }

  function validateThemeAcyclic(startId) {
    const visiting = new Set();
    const visited = new Set();
    const path = [];

    function dfs(themeId) {
      if (visiting.has(themeId)) {
        const cycleStart = path.indexOf(themeId);
        const cyclePath = [...path.slice(cycleStart), themeId].join(" -> ");
        throw new Error(`Circular theme inheritance detected: ${cyclePath}`);
      }
      if (visited.has(themeId)) return;
      const entry = themeMap.get(themeId);
      if (!entry) return;

      visiting.add(themeId);
      path.push(themeId);
      for (const parentId of entry.extends) {
        dfs(parentId);
      }
      path.pop();
      visiting.delete(themeId);
      visited.add(themeId);
    }

    dfs(startId);
  }

  function validatePresetAcyclic(startId) {
    const visiting = new Set();
    const path = [];

    function dfs(presetId) {
      if (visiting.has(presetId)) {
        const cycleStart = path.indexOf(presetId);
        const cyclePath = [...path.slice(cycleStart), presetId].join(" -> ");
        throw new Error(`Circular preset inheritance detected: ${cyclePath}`);
      }
      const entry = presetMap.get(presetId);
      if (!entry || !entry.extends) return;
      visiting.add(presetId);
      path.push(presetId);
      for (const parentId of normalizeExtendsList(entry.extends)) {
        dfs(parentId);
      }
      path.pop();
      visiting.delete(presetId);
    }

    dfs(startId);
  }

  function getThemeChain(themeId) {
    const ordered = [];
    const visited = new Set();
    const visiting = new Set();
    const path = [];

    function visit(id) {
      if (visiting.has(id)) {
        const cycleStart = path.indexOf(id);
        const cyclePath = [...path.slice(cycleStart), id].join(" -> ");
        throw new Error(`Circular theme inheritance detected: ${cyclePath}`);
      }
      if (visited.has(id)) return;
      const theme = themeMap.get(id);
      if (!theme) return;

      visiting.add(id);
      path.push(id);
      for (const parentId of theme.extends) {
        visit(parentId);
      }
      path.pop();
      visiting.delete(id);
      visited.add(id);
      ordered.push(theme);
    }

    visit(themeId);
    return ordered;
  }

  function resolveRawPreset(presetId) {
    const ordered = [];
    const visited = new Set();
    const visiting = new Set();
    const path = [];

    function visit(id) {
      if (visiting.has(id)) {
        const cycleStart = path.indexOf(id);
        const cyclePath = [...path.slice(cycleStart), id].join(" -> ");
        throw new Error(`Circular preset inheritance detected: ${cyclePath}`);
      }
      if (visited.has(id)) return;
      const spec = presetMap.get(id);
      if (!spec) return;

      visiting.add(id);
      path.push(id);
      if (spec.extends !== undefined && spec.extends !== null) {
        for (const parentId of normalizeExtendsList(spec.extends)) {
          visit(parentId);
        }
      }
      path.pop();
      visiting.delete(id);
      visited.add(id);
      ordered.push(spec);
    }

    visit(presetId);
    let merged = {};
    for (const part of ordered) {
      const { extends: _ignored, ...rest } = part;
      merged = deepMerge(merged, rest);
    }
    return merged;
  }

  function applyThemeOverrides(spec, theme, presetId) {
    const matched = [];
    for (const [pattern, overrideSpec] of Object.entries(theme.overrides)) {
      const match = matchOverridePattern(pattern, presetId);
      if (match.matched) {
        matched.push({ specificity: match.specificity, pattern, overrideSpec });
      }
    }
    matched.sort((a, b) => a.specificity - b.specificity || a.pattern.localeCompare(b.pattern));

    let current = spec;
    for (const item of matched) {
      current = deepMerge(current, item.overrideSpec);
    }
    return current;
  }

  function registerPreset(id, spec) {
    const presetId = assertNonEmptyString(id, "preset id");
    if (!isPlainObject(spec)) {
      throw new TypeError(`Preset "${presetId}" spec must be a plain object`);
    }
    if (spec.extends !== undefined && spec.extends !== null) {
      normalizeExtendsList(spec.extends);
    }
    const prev = presetMap.get(presetId);
    const cloned = deepClone(spec);
    presetMap.set(presetId, cloned);
    try {
      validatePresetAcyclic(presetId);
    } catch (err) {
      if (prev === undefined) {
        presetMap.delete(presetId);
      } else {
        presetMap.set(presetId, prev);
      }
      throw err;
    }
    bumpVersion();
    return api;
  }

  function registerPresets(entries) {
    if (!isPlainObject(entries)) {
      throw new TypeError("presets must be a plain object map");
    }
    for (const [id, spec] of Object.entries(entries)) {
      if (FORBIDDEN_KEYS.has(id)) continue;
      registerPreset(id, spec);
    }
    return api;
  }

  function unregisterPreset(id) {
    const presetId = assertNonEmptyString(id, "preset id");
    const removed = presetMap.delete(presetId);
    if (removed) bumpVersion();
    return removed;
  }

  function hasPreset(id) {
    return typeof id === "string" && presetMap.has(id.trim());
  }

  function getPreset(id) {
    if (typeof id !== "string") return null;
    const spec = presetMap.get(id.trim());
    return spec ? deepFreeze(deepClone(spec)) : null;
  }

  function registerTheme(themeId, config = {}) {
    const id = assertNonEmptyString(themeId, "themeId");
    if (!isPlainObject(config)) {
      throw new TypeError(`Theme "${id}" config must be a plain object`);
    }
    const parents = normalizeExtendsList(config.extends);
    const overrides = config.overrides === undefined ? {} : config.overrides;
    if (!isPlainObject(overrides)) {
      throw new TypeError(`Theme "${id}" overrides must be a plain object`);
    }
    const themeResolvers = Array.isArray(config.resolvers) ? config.resolvers : [];
    for (const r of themeResolvers) {
      if (typeof r !== "function") {
        throw new TypeError(`Theme "${id}" resolvers must contain functions`);
      }
    }

    const prev = themeMap.get(id);
    const entry = {
      id,
      extends: parents,
      overrides: deepClone(overrides),
      metadata: isPlainObject(config.metadata) ? deepClone(config.metadata) : {},
      resolvers: [...themeResolvers],
    };

    themeMap.set(id, entry);
    try {
      // Check cycle from the newly registered theme and any existing theme referencing it
      validateThemeAcyclic(id);
      for (const existingId of themeMap.keys()) {
        validateThemeAcyclic(existingId);
      }
    } catch (err) {
      if (prev === undefined) {
        themeMap.delete(id);
      } else {
        themeMap.set(id, prev);
      }
      throw err;
    }

    bumpVersion();
    return api;
  }

  function unregisterTheme(themeId) {
    const id = assertNonEmptyString(themeId, "themeId");
    if (id === normalizedDefaultTheme) {
      throw new Error(`Cannot unregister default theme "${id}"`);
    }
    const removed = themeMap.delete(id);
    if (removed) {
      if (activeTheme === id) {
        activeTheme = normalizedDefaultTheme;
      }
      bumpVersion();
    }
    return removed;
  }

  function hasTheme(themeId) {
    return typeof themeId === "string" && themeMap.has(themeId.trim());
  }

  function setActiveTheme(themeId) {
    const id = assertNonEmptyString(themeId, "themeId");
    if (!themeMap.has(id)) {
      throw new Error(`Unknown theme "${id}". Register it via registerTheme() before activating.`);
    }
    if (activeTheme !== id) {
      activeTheme = id;
      bumpVersion();
    }
    return api;
  }

  function getActiveTheme() {
    return activeTheme;
  }

  function registerFilter(name, fn) {
    const filterName = assertNonEmptyString(name, "filter name");
    if (typeof fn !== "function") {
      throw new TypeError(`Filter "${filterName}" must be a function`);
    }
    filterMap.set(filterName, fn);
    return api;
  }

  function useResolver(fn, { priority = 0, name = "" } = {}) {
    if (typeof fn !== "function") {
      throw new TypeError("useResolver(fn) requires a function");
    }
    const numericPriority = Number.isFinite(priority) ? priority : 0;
    const entry = {
      id: ++resolverSeq,
      fn,
      priority: numericPriority,
      name: typeof name === "string" && name.trim() ? name.trim() : fn.name || `resolver#${resolverSeq}`,
    };
    resolverList.push(entry);
    resolverList.sort((a, b) => a.priority - b.priority || a.id - b.id);
    bumpVersion();

    return function removeResolver() {
      const idx = resolverList.findIndex((item) => item.id === entry.id);
      if (idx >= 0) {
        resolverList.splice(idx, 1);
        bumpVersion();
        return true;
      }
      return false;
    };
  }

  function resolveSpec(id, context = {}) {
    const ctx = isPlainObject(context) ? context : {};
    const requestedId = typeof id === "string" ? id.trim() : "";
    const themeId =
      typeof ctx.theme === "string" && ctx.theme.trim().length > 0 ? ctx.theme.trim() : activeTheme;

    const presetExists = requestedId.length > 0 && presetMap.has(requestedId);
    if (!presetExists && ctx.strict === true) {
      throw new Error(`Unknown material preset "${requestedId}"`);
    }

    const themeChain = themeMap.has(themeId) ? getThemeChain(themeId) : [];

    let workingSpec = presetExists
      ? resolveRawPreset(requestedId)
      : deepClone(safeFallbackSpec);

    if (!presetExists) {
      workingSpec = deepMerge(workingSpec, {
        metadata: {
          fallback: true,
          requestedId: requestedId || null,
        },
      });
    }

    for (const theme of themeChain) {
      workingSpec = applyThemeOverrides(workingSpec, theme, requestedId);
    }

    const resolverContext = deepFreeze(
      deepClone({
        ...ctx,
        id: requestedId,
        theme: themeId,
        themeChain: themeChain.map((t) => t.id),
        isFallback: !presetExists,
      })
    );

    const helpers = Object.freeze({
      merge: deepMerge,
      clamp,
      hasPreset,
      getActiveTheme,
    });

    const activeResolvers = [];
    for (const theme of themeChain) {
      for (const themeResolver of theme.resolvers) {
        activeResolvers.push(themeResolver);
      }
    }
    for (const entry of resolverList) {
      activeResolvers.push(entry.fn);
    }

    for (const resolverFn of activeResolvers) {
      const next = resolverFn(deepClone(workingSpec), resolverContext, helpers);
      if (next !== undefined && next !== null) {
        if (!isPlainObject(next)) {
          throw new TypeError("Resolver must return a plain object, null, or undefined");
        }
        workingSpec = deepMerge(workingSpec, next);
      }
    }

    const finalSpec = normalizeMaterialSpec(workingSpec, safeFallbackSpec);
    return deepFreeze(finalSpec);
  }

  function listPresets(filter) {
    const entries = [...presetMap.entries()].sort(([a], [b]) => a.localeCompare(b));
    let includeSpecs = false;
    let predicate = () => true;

    if (typeof filter === "function") {
      predicate = filter;
    } else if (typeof filter === "string" && filter.trim().length > 0) {
      const key = filter.trim();
      if (filterMap.has(key)) {
        predicate = filterMap.get(key);
      } else {
        predicate = (id) => matchesNamespace(id, key);
      }
    } else if (isPlainObject(filter)) {
      includeSpecs = Boolean(filter.includeSpecs);
      const namedFn =
        typeof filter.filterName === "string" && filterMap.has(filter.filterName)
          ? filterMap.get(filter.filterName)
          : null;
      const customPredicate = typeof filter.predicate === "function" ? filter.predicate : null;
      const requiredTags = Array.isArray(filter.tags)
        ? filter.tags
        : typeof filter.tag === "string"
          ? [filter.tag]
          : [];

      predicate = (id, spec) => {
        if (typeof filter.namespace === "string" && !matchesNamespace(id, filter.namespace)) {
          return false;
        }
        if (typeof filter.prefix === "string" && !id.startsWith(filter.prefix)) {
          return false;
        }
        if (requiredTags.length > 0) {
          const specTags = normalizeTags(spec.tags);
          for (const tag of requiredTags) {
            if (!specTags.includes(tag)) return false;
          }
        }
        if (namedFn && !namedFn(id, spec)) return false;
        if (customPredicate && !customPredicate(id, spec)) return false;
        return true;
      };
    }

    const results = [];
    for (const [id, spec] of entries) {
      const frozenSpec = deepFreeze(deepClone(spec));
      if (predicate(id, frozenSpec)) {
        results.push(includeSpecs ? deepFreeze({ id, spec: frozenSpec }) : id);
      }
    }
    return results;
  }

  function listThemes() {
    return [...themeMap.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((theme) =>
        deepFreeze({
          id: theme.id,
          extends: [...theme.extends],
          overrideCount: Object.keys(theme.overrides).length,
          active: theme.id === activeTheme,
          metadata: deepClone(theme.metadata),
        })
      );
  }

  function trackResource(resource) {
    if (resource && (typeof resource === "object" || typeof resource === "function")) {
      trackedResources.add(resource);
    }
    return resource;
  }

  function acquireMaterial(id, context = {}) {
    const ctx = isPlainObject(context) ? context : {};
    const spec = resolveSpec(id, ctx);
    const themeId =
      typeof ctx.theme === "string" && ctx.theme.trim().length > 0 ? ctx.theme.trim() : activeTheme;
    const cacheKey =
      ctx.fresh === true
        ? null
        : typeof ctx.cacheKey === "string"
          ? `${version}:${ctx.cacheKey}`
          : `${version}:${themeId}:${id}`;

    if (cacheKey && materialCache.has(cacheKey)) {
      return materialCache.get(cacheKey);
    }

    let texture = null;
    if (spec.textureConfig && typeof textureFactory === "function") {
      texture = textureFactory(spec.textureConfig, spec, { ...ctx, id, theme: themeId });
      if (texture) trackResource(texture);
    }

    let material;
    if (typeof materialFactory === "function") {
      material = materialFactory(spec, { ...ctx, id, theme: themeId }, { texture });
    } else {
      let disposed = false;
      material = {
        id,
        theme: themeId,
        spec,
        texture,
        get disposed() {
          return disposed;
        },
        dispose() {
          disposed = true;
        },
      };
    }

    trackResource(material);
    if (cacheKey) {
      materialCache.set(cacheKey, material);
    }
    return material;
  }

  function exportSnapshot() {
    const presetsObj = {};
    for (const [id, spec] of [...presetMap.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      presetsObj[id] = deepClone(spec);
    }

    const themesObj = {};
    for (const [id, theme] of [...themeMap.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      themesObj[id] = {
        extends: [...theme.extends],
        overrides: deepClone(theme.overrides),
        metadata: deepClone(theme.metadata),
      };
    }

    return deepFreeze({
      version,
      defaultTheme: normalizedDefaultTheme,
      activeTheme,
      presets: presetsObj,
      themes: themesObj,
      filterNames: [...filterMap.keys()].sort(),
      resolverCount: resolverList.length,
      resolverNames: resolverList.map((r) => r.name),
      trackedResourceCount: trackedResources.size,
      cachedMaterialCount: materialCache.size,
    });
  }

  function dispose() {
    let disposedCount = 0;
    const errors = [];

    for (const resource of [...trackedResources]) {
      try {
        if (typeof resource?.dispose === "function") {
          resource.dispose();
          disposedCount += 1;
        }
      } catch (err) {
        errors.push(err);
      } finally {
        trackedResources.delete(resource);
      }
    }

    materialCache.clear();
    bumpVersion();
    return Object.freeze({ disposedCount, errors: Object.freeze(errors) });
  }

  const api = {
    registerPreset,
    registerPresets,
    unregisterPreset,
    hasPreset,
    getPreset,
    registerTheme,
    unregisterTheme,
    hasTheme,
    setActiveTheme,
    getActiveTheme,
    registerFilter,
    useResolver,
    resolveSpec,
    listPresets,
    listThemes,
    trackResource,
    acquireMaterial,
    resolveMaterial: acquireMaterial,
    exportSnapshot,
    dispose,
    get version() {
      return version;
    },
    get trackedResourceCount() {
      return trackedResources.size;
    },
  };

  // Bootstrap default theme first so it always exists.
  registerTheme(normalizedDefaultTheme, { overrides: {} });

  if (isPlainObject(themes)) {
    for (const [themeId, themeConfig] of Object.entries(themes)) {
      if (FORBIDDEN_KEYS.has(themeId)) continue;
      registerTheme(themeId, themeConfig);
    }
  }

  if (isPlainObject(presets)) {
    registerPresets(presets);
  }

  if (isPlainObject(filters)) {
    for (const [name, fn] of Object.entries(filters)) {
      if (FORBIDDEN_KEYS.has(name)) continue;
      registerFilter(name, fn);
    }
  }

  if (Array.isArray(resolvers)) {
    for (const item of resolvers) {
      if (typeof item === "function") {
        useResolver(item);
      } else if (isPlainObject(item) && typeof item.fn === "function") {
        useResolver(item.fn, { priority: item.priority, name: item.name });
      }
    }
  }

  return api;
}
