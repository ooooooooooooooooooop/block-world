import * as THREE from 'three';

function stableValue(value) {
  if (value === null || value === undefined) return String(value);
  const t = typeof value;
  if (t === 'number' || t === 'boolean' || t === 'string') return JSON.stringify(value);
  if (value.isColor) return `color:${value.getHexString()}`;
  if (value.isVector2) return `vec2:${value.x},${value.y}`;
  if (value.isVector3) return `vec3:${value.x},${value.y},${value.z}`;
  if (value.isTexture) {
    return value.userData?.poolKey ?? `tex:${value.uuid}`;
  }
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  if (t === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableValue(value[k])}`).join(',')}}`;
  }
  return String(value);
}

/**
 * Build a deterministic recipe key for a texture before any canvas drawing.
 * Avoids main-thread getImageData readbacks and strictly separates text,
 * font generation, dimensions, colour space, sampling, wrap, and UV transforms.
 */
export function textureRecipeKey(recipe = {}) {
  const {
    type = 'custom',
    text = '',
    style = null,
    fontGeneration = 0,
    width = 0,
    height = 0,
    colorSpace = THREE.SRGBColorSpace,
    magFilter = THREE.LinearFilter,
    minFilter = THREE.LinearMipmapLinearFilter,
    wrapS = THREE.ClampToEdgeWrapping,
    wrapT = THREE.ClampToEdgeWrapping,
    anisotropy = 1,
    repeat = null,
    offset = null,
    rotation = 0,
    center = null,
    meta = null,
  } = recipe;
  return `tex|${stableValue({
    type,
    text: String(text),
    style,
    fontGeneration,
    width,
    height,
    colorSpace,
    magFilter,
    minFilter,
    wrapS,
    wrapT,
    anisotropy,
    repeat,
    offset,
    rotation,
    center,
    meta,
  })}`;
}

/**
 * Build a deterministic key for an immutable, opt-in shared material.
 * Includes material type, all texture slots, colour/emissive, transparency/depth,
 * side, defines, bloom role, colour source, and sky/environment binding domain.
 */
export function materialRecipeKey(recipe = {}) {
  const {
    model = 'diffuse',
    color = null,
    emissive = null,
    emissiveIntensity = 1,
    roughness = null,
    metalness = null,
    map = null,
    emissiveMap = null,
    normalMap = null,
    roughnessMap = null,
    metalnessMap = null,
    aoMap = null,
    alphaMap = null,
    envMap = null,
    transparent = false,
    opacity = 1,
    depthWrite = true,
    depthTest = true,
    alphaTest = 0,
    alphaToCoverage = false,
    toneMapped = true,
    vertexColors = false,
    forceSinglePass = false,
    side = THREE.FrontSide,
    polygonOffset = false,
    polygonOffsetFactor = 0,
    polygonOffsetUnits = 0,
    defines = null,
    bloomRole = null,
    colourSource = null,
    environmentScope = 'none',
    extra = null,
  } = recipe;
  return `mat|${stableValue({
    model,
    color,
    emissive,
    emissiveIntensity,
    roughness,
    metalness,
    map,
    emissiveMap,
    normalMap,
    roughnessMap,
    metalnessMap,
    aoMap,
    alphaMap,
    envMap,
    transparent,
    opacity,
    depthWrite,
    depthTest,
    alphaTest,
    alphaToCoverage,
    toneMapped,
    vertexColors,
    forceSinglePass,
    side,
    polygonOffset,
    polygonOffsetFactor,
    polygonOffsetUnits,
    defines,
    bloomRole,
    colourSource,
    environmentScope,
    extra,
  })}`;
}

function textureBaseBytes(texture) {
  const img = texture?.image;
  const w = img?.width ?? 0;
  const h = img?.height ?? 0;
  if (!w || !h) return 0;
  return w * h * 4;
}

/**
 * Create a kit-scoped, reference-counted immutable render resource pool.
 * Never shares mutable factory results globally; each kit owns its pool and
 * disposes it on unmount/cancel.
 */
export function createImmutableRenderPool() {
  const textures = new Map(); // key -> { texture, refs, bytes }
  const materials = new Map(); // key -> { material, refs }
  const textureKeys = new WeakMap();
  const materialKeys = new WeakMap();
  let textureHits = 0;
  let textureMisses = 0;
  let materialHits = 0;
  let materialMisses = 0;
  let disposed = false;

  function acquireTexture(recipe, createFn) {
    if (disposed) throw new Error('ImmutableRenderPool has been disposed');
    const key = typeof recipe === 'string' ? recipe : textureRecipeKey(recipe);
    const existing = textures.get(key);
    if (existing) {
      existing.refs += 1;
      textureHits += 1;
      return {
        texture: existing.texture,
        key,
        reused: true,
        release: () => releaseTexture(key),
      };
    }
    const texture = createFn();
    texture.userData = { ...texture.userData, poolKey: key };
    const bytes = textureBaseBytes(texture);
    textures.set(key, { texture, refs: 1, bytes });
    textureKeys.set(texture, key);
    textureMisses += 1;
    return {
      texture,
      key,
      reused: false,
      release: () => releaseTexture(key),
    };
  }

  function acquireSolidTexture(color, {
    colorSpace = THREE.SRGBColorSpace,
    magFilter = THREE.NearestFilter,
    minFilter = THREE.NearestFilter,
    anisotropy = 1,
    wrapS = THREE.ClampToEdgeWrapping,
    wrapT = THREE.ClampToEdgeWrapping,
  } = {}) {
    const c = new THREE.Color(color);
    const r = Math.round(Math.min(1, Math.max(0, c.r)) * 255);
    const g = Math.round(Math.min(1, Math.max(0, c.g)) * 255);
    const b = Math.round(Math.min(1, Math.max(0, c.b)) * 255);
    const recipe = {
      type: 'solid-1x1',
      style: `${r},${g},${b}`,
      width: 1,
      height: 1,
      colorSpace,
      magFilter,
      minFilter,
      anisotropy,
      wrapS,
      wrapT,
    };
    return acquireTexture(recipe, () => {
      const data = new Uint8Array([r, g, b, 255]);
      const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
      tex.colorSpace = colorSpace;
      tex.magFilter = magFilter;
      tex.minFilter = minFilter;
      tex.anisotropy = anisotropy;
      tex.wrapS = wrapS;
      tex.wrapT = wrapT;
      tex.needsUpdate = true;
      return tex;
    });
  }

  function retainTexture(keyOrTexture) {
    const key = typeof keyOrTexture === 'string' ? keyOrTexture : textureKeys.get(keyOrTexture);
    const entry = key && textures.get(key);
    if (!entry) return false;
    entry.refs += 1;
    return true;
  }

  function releaseTexture(keyOrTexture) {
    const key = typeof keyOrTexture === 'string' ? keyOrTexture : textureKeys.get(keyOrTexture);
    const entry = key && textures.get(key);
    if (!entry) return false;
    entry.refs -= 1;
    if (entry.refs <= 0) {
      textures.delete(key);
      entry.texture.dispose?.();
      return true;
    }
    return false;
  }

  function acquireMaterial(recipe, createFn, { immutable = false } = {}) {
    if (disposed) throw new Error('ImmutableRenderPool has been disposed');
    if (!immutable) {
      const material = createFn();
      return {
        material,
        key: null,
        reused: false,
        release: () => material.dispose?.(),
      };
    }
    const key = typeof recipe === 'string' ? recipe : materialRecipeKey(recipe);
    const existing = materials.get(key);
    if (existing) {
      existing.refs += 1;
      materialHits += 1;
      return {
        material: existing.material,
        key,
        reused: true,
        release: () => releaseMaterial(key),
      };
    }
    const material = createFn();
    material.userData = { ...material.userData, poolKey: key, immutablePooled: true };
    materials.set(key, { material, refs: 1 });
    materialKeys.set(material, key);
    materialMisses += 1;
    return {
      material,
      key,
      reused: false,
      release: () => releaseMaterial(key),
    };
  }

  function retainMaterial(keyOrMaterial) {
    const key = typeof keyOrMaterial === 'string' ? keyOrMaterial : materialKeys.get(keyOrMaterial);
    const entry = key && materials.get(key);
    if (!entry) return false;
    entry.refs += 1;
    return true;
  }

  function releaseMaterial(keyOrMaterial) {
    const key = typeof keyOrMaterial === 'string' ? keyOrMaterial : materialKeys.get(keyOrMaterial);
    const entry = key && materials.get(key);
    if (!entry) return false;
    entry.refs -= 1;
    if (entry.refs <= 0) {
      materials.delete(key);
      entry.material.dispose?.();
      return true;
    }
    return false;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const entry of materials.values()) entry.material.dispose?.();
    materials.clear();
    for (const entry of textures.values()) entry.texture.dispose?.();
    textures.clear();
  }

  function stats() {
    let baseBytes = 0;
    for (const entry of textures.values()) baseBytes += entry.bytes;
    return {
      liveTextures: textures.size,
      liveMaterials: materials.size,
      textureHits,
      textureMisses,
      materialHits,
      materialMisses,
      baseBytes,
      baseMiB: baseBytes / (1024 * 1024),
      disposed,
    };
  }

  return {
    acquireTexture,
    acquireSolidTexture,
    retainTexture,
    releaseTexture,
    acquireMaterial,
    retainMaterial,
    releaseMaterial,
    dispose,
    stats,
  };
}
