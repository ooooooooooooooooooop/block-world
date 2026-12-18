export const INTERIOR_SURFACE_PRESETS = Object.freeze({
  default: Object.freeze({ roughness: 0.78, metalness: 0.02 }),
  matte: Object.freeze({ roughness: 0.88, metalness: 0.0 }),
  wood: Object.freeze({ roughness: 0.66, metalness: 0.04 }),
  stone: Object.freeze({ roughness: 0.44, metalness: 0.06 }),
  metal: Object.freeze({ roughness: 0.28, metalness: 0.72 }),
  glass: Object.freeze({ roughness: 0.14, metalness: 0.12, transparent: true, opacity: 0.52 }),
  fabric: Object.freeze({ roughness: 0.92, metalness: 0.0 }),
  ceramic: Object.freeze({ roughness: 0.24, metalness: 0.05 }),
  emissive: Object.freeze({ emissive: true }),
});

const DEFAULT_FALLBACK_COLOR = 0xd8d2c7;
const DEFAULT_TRANSITION_DURATION = 0.28;
const MIN_ARRIVAL_FACTOR = 0.38;

export function normalizeInteriorQuality(quality) {
  if (quality === 'low' || quality === 'medium' || quality === 'high') return quality;
  return 'high';
}

export function resolveSurfaceForFloorFinish(floorFinish, role) {
  const finish = typeof floorFinish === 'string' ? floorFinish : '';
  const roomRole = typeof role === 'string' ? role : '';
  if (/oak|walnut|teak|wood/i.test(finish)) return 'wood';
  if (/mat/i.test(finish)) return 'fabric';
  if (/marble|granite|terrazzo|porcelain|tile|travertine|concrete/i.test(finish)) return 'stone';
  if (/bedroom|study/i.test(roomRole)) return 'wood';
  return 'stone';
}

function sanitizeColor(color) {
  return Number.isFinite(color) ? color : DEFAULT_FALLBACK_COLOR;
}

export function createSharedMaterialPool(THREE, { quality = 'high' } = {}) {
  const normalizedQuality = normalizeInteriorQuality(quality);
  const materials = new Map();
  let disposed = false;

  function buildMaterial(color, glow, surface) {
    const safeColor = sanitizeColor(color);
    const preset = INTERIOR_SURFACE_PRESETS[surface] ?? INTERIOR_SURFACE_PRESETS.default;
    const BasicCtor = THREE?.MeshBasicMaterial;
    const StandardCtor = THREE?.MeshStandardMaterial;

    if (glow || preset.emissive) {
      if (typeof BasicCtor === 'function') return new BasicCtor({ color: safeColor });
      if (typeof StandardCtor === 'function') return new StandardCtor({ color: safeColor });
      throw new TypeError('THREE material constructor is required');
    }

    const translucent = preset.transparent === true
      ? { transparent: true, opacity: preset.opacity ?? 0.55 }
      : {};

    if (typeof StandardCtor === 'function') {
      try {
        const roughness = normalizedQuality === 'low'
          ? Math.max(0.55, preset.roughness ?? 0.78)
          : (preset.roughness ?? 0.78);
        const metalness = normalizedQuality === 'low' ? 0 : (preset.metalness ?? 0.02);
        return new StandardCtor({ color: safeColor, roughness, metalness, ...translucent });
      } catch {
        // Fall through to basic material fallback if standard material construction fails.
      }
    }

    if (typeof BasicCtor === 'function') {
      return new BasicCtor({ color: safeColor, ...translucent });
    }
    throw new TypeError('THREE material constructor is required');
  }

  function get(color, { glow = false, surface = 'default' } = {}) {
    if (disposed) throw new Error('Cannot allocate material from disposed pool');
    const safeColor = sanitizeColor(color);
    const resolvedSurface = INTERIOR_SURFACE_PRESETS[surface] ? surface : 'default';
    const key = `${safeColor}:${Boolean(glow)}:${resolvedSurface}:${normalizedQuality}`;
    if (!materials.has(key)) {
      materials.set(key, buildMaterial(safeColor, Boolean(glow), resolvedSurface));
    }
    return materials.get(key);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const material of materials.values()) material?.dispose?.();
    materials.clear();
  }

  return Object.freeze({
    get size() { return materials.size; },
    get disposed() { return disposed; },
    get,
    dispose,
  });
}

export function createRadialSoftTexture(THREE, {
  size = 32,
  power = 1.85,
  innerAlpha = 1,
  outerAlpha = 0,
} = {}) {
  if (typeof THREE?.DataTexture !== 'function') return null;
  try {
    const data = new Uint8Array(size * size * 4);
    const center = (size - 1) / 2;
    const maxRadius = Math.max(1, size / 2);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dist = Math.hypot(x - center, y - center) / maxRadius;
        const clamped = Math.max(0, Math.min(1, 1 - dist));
        const weight = Math.pow(clamped, power);
        const alpha = Math.round(255 * (outerAlpha + (innerAlpha - outerAlpha) * weight));
        const idx = (y * size + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = Math.max(0, Math.min(255, alpha));
      }
    }
    const texture = new THREE.DataTexture(data, size, size);
    if (THREE.LinearFilter !== undefined) {
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearFilter;
    }
    texture.needsUpdate = true;
    return texture;
  } catch {
    return null;
  }
}

export function createInteriorPolish(THREE, {
  root,
  quality = 'high',
  transitionDuration = DEFAULT_TRANSITION_DURATION,
} = {}) {
  const normalizedQuality = normalizeInteriorQuality(quality);
  const duration = normalizedQuality === 'low'
    ? 0
    : Math.max(0, Number.isFinite(transitionDuration) ? transitionDuration : DEFAULT_TRANSITION_DURATION);

  let disposed = false;
  let elapsed = 0;
  let progress = duration === 0 ? 1 : 0;
  let phase = duration === 0 ? 'settled' : 'entering';

  let decalGeometry = null;
  let usesPlaneGeometry = false;
  let shadowTexture = null;
  let glowTexture = null;
  const decalMaterials = new Map();
  const glowDecals = [];
  const lights = [];

  function computeFactor(p) {
    const eased = p * p * (3 - 2 * p);
    return MIN_ARRIVAL_FACTOR + (1 - MIN_ARRIVAL_FACTOR) * eased;
  }

  function ensureDecalGeometry() {
    if (decalGeometry) return decalGeometry;
    if (typeof THREE?.PlaneGeometry === 'function') {
      decalGeometry = new THREE.PlaneGeometry(1, 1);
      usesPlaneGeometry = true;
    } else if (typeof THREE?.BoxGeometry === 'function') {
      decalGeometry = new THREE.BoxGeometry(1, 0.004, 1);
      usesPlaneGeometry = false;
    }
    return decalGeometry;
  }

  function ensureShadowTexture() {
    if (shadowTexture !== null) return shadowTexture;
    shadowTexture = createRadialSoftTexture(THREE, { power: 2.1, innerAlpha: 1, outerAlpha: 0 });
    return shadowTexture;
  }

  function ensureGlowTexture() {
    if (glowTexture !== null) return glowTexture;
    glowTexture = createRadialSoftTexture(THREE, { power: 1.65, innerAlpha: 1, outerAlpha: 0 });
    return glowTexture;
  }

  function makeDecalMaterial(key, options) {
    if (decalMaterials.has(key)) return decalMaterials.get(key);
    const BasicCtor = THREE?.MeshBasicMaterial;
    if (typeof BasicCtor !== 'function') return null;
    const mat = new BasicCtor(options);
    decalMaterials.set(key, mat);
    return mat;
  }

  function placeDecalMesh(name, material, x, y, z, w, d, yaw, parent) {
    const geom = ensureDecalGeometry();
    const targetParent = parent ?? root;
    if (!geom || !material || !targetParent || typeof THREE?.Mesh !== 'function') return null;
    const mesh = new THREE.Mesh(geom, material);
    mesh.name = name;
    mesh.position.set(x, y, z);
    if (usesPlaneGeometry) {
      mesh.rotation.order = 'YXZ';
      mesh.rotation.y = yaw;
      mesh.rotation.x = -Math.PI / 2;
      mesh.scale.set(w, d, 1);
    } else {
      mesh.rotation.y = yaw;
      mesh.scale.set(w, 1, d);
    }
    targetParent.add(mesh);
    return mesh;
  }

  function registerLight(light, baseIntensity = light?.intensity ?? 1) {
    if (disposed || !light) return null;
    if (light.isPointLight) {
      throw new Error('A venue cannot contain local point lights');
    }
    const safeBase = Number.isFinite(baseIntensity) ? baseIntensity : 1;
    lights.push({ light, baseIntensity: safeBase });
    light.intensity = safeBase * computeFactor(progress);
    return light;
  }

  function addContactShadow(name, x, z, w, d, {
    y = 0.004,
    opacity = 0.22,
    yaw = 0,
    parent = root,
  } = {}) {
    if (disposed || normalizedQuality === 'low') return null;
    const safeOpacity = Math.max(0.02, Math.min(0.6, Number.isFinite(opacity) ? opacity : 0.22));
    const map = ensureShadowTexture();
    const key = `shadow:${safeOpacity}:${Boolean(map)}`;
    const material = makeDecalMaterial(key, {
      color: 0x15181e,
      transparent: true,
      opacity: map ? safeOpacity : safeOpacity * 0.55,
      depthWrite: false,
      ...(map ? { map } : {}),
    });
    return placeDecalMesh(name, material, x, y, z, w, d, yaw, parent);
  }

  function addGlowDecal(name, x, z, w, d, {
    y = 0.006,
    color = 0xffebd1,
    opacity = 0.18,
    yaw = 0,
    parent = root,
  } = {}) {
    if (disposed || normalizedQuality === 'low') return null;
    const safeColor = sanitizeColor(color);
    const safeOpacity = Math.max(0.02, Math.min(0.55, Number.isFinite(opacity) ? opacity : 0.18));
    const map = ensureGlowTexture();
    const effectiveBase = map ? safeOpacity : safeOpacity * 0.45;
    const key = `glow:${name}:${glowDecals.length}`;
    const material = makeDecalMaterial(key, {
      color: safeColor,
      transparent: true,
      opacity: effectiveBase * computeFactor(progress),
      depthWrite: false,
      ...(THREE?.AdditiveBlending !== undefined ? { blending: THREE.AdditiveBlending } : {}),
      ...(map ? { map } : {}),
    });
    if (!material) return null;
    glowDecals.push({ material, baseOpacity: effectiveBase });
    return placeDecalMesh(name, material, x, y, z, w, d, yaw, parent);
  }

  function update(dt) {
    if (disposed) return;
    if (duration <= 0) {
      progress = 1;
      phase = 'settled';
      return;
    }
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
    elapsed = Math.min(duration, elapsed + step);
    progress = Math.min(1, elapsed / duration);
    phase = progress >= 1 ? 'settled' : 'entering';
    const factor = computeFactor(progress);
    for (const entry of lights) {
      entry.light.intensity = entry.baseIntensity * factor;
    }
    for (const decal of glowDecals) {
      decal.material.opacity = decal.baseOpacity * factor;
    }
  }

  function getTransitionState() {
    return Object.freeze({
      phase,
      progress,
      duration,
      active: phase === 'entering' && !disposed,
      quality: normalizedQuality,
      disposed,
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    decalGeometry?.dispose?.();
    decalGeometry = null;
    shadowTexture?.dispose?.();
    shadowTexture = null;
    glowTexture?.dispose?.();
    glowTexture = null;
    for (const material of decalMaterials.values()) material?.dispose?.();
    decalMaterials.clear();
    glowDecals.length = 0;
    lights.length = 0;
  }

  return Object.freeze({
    get quality() { return normalizedQuality; },
    get disposed() { return disposed; },
    registerLight,
    addContactShadow,
    addGlowDecal,
    update,
    getTransitionState,
    dispose,
  });
}
