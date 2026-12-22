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

export const DEFAULT_MILKTEA_MENU_ITEMS = Object.freeze([
  Object.freeze({ id: 'yuanyang-milktea', name: '幽兰拿铁', price: 16 }),
  Object.freeze({ id: 'shengsheng-wulong', name: '声声乌龙', price: 15 }),
  Object.freeze({ id: 'guifang-longjing', name: '桂花弄', price: 16 }),
  Object.freeze({ id: 'mango-pomelo', name: '杨枝甘露', price: 18 }),
]);

function formatMenuPrice(price) {
  if (typeof price === 'number' && Number.isFinite(price)) return `¥${price}`;
  const text = String(price ?? '').trim();
  if (!text) return '';
  if (/^[¥￥]/.test(text) || /元$/.test(text)) return text;
  return `¥${text}`;
}

export function createInteriorSignageTexture(THREE, {
  title = '悦方茶饮铺',
  subtitle = '现萃原叶 · 1:1长沙物价',
  items = DEFAULT_MILKTEA_MENU_ITEMS,
  cupLine = '中杯 / 大杯 · 鲜奶现萃 · 柜台点单',
  bgColor = '#241a15',
  textColor = '#fbf1df',
  accentColor = '#e2a962',
  width = 640,
  height = 320,
} = {}) {
  if (typeof THREE?.CanvasTexture !== 'function') return null;
  if (typeof globalThis.document?.createElement !== 'function') return null;
  try {
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, width - 20, height - 20);
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 20, width - 40, height - 40);

    // Header band
    ctx.fillStyle = '#34241c';
    ctx.fillRect(24, 24, width - 48, 84);

    ctx.fillStyle = accentColor;
    ctx.font = 'bold 40px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, width / 2, 68);

    ctx.fillStyle = textColor;
    ctx.font = 'bold 19px sans-serif';
    ctx.fillText(subtitle, width / 2, 98);

    // Menu cards (2x2) with authentic 1:1 Changsha prices
    const list = Array.isArray(items) ? items.slice(0, 4) : [];
    const cardW = (width - 96) / 2;
    const cardH = 54;
    list.forEach((item, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 36 + col * (cardW + 24);
      const y = 128 + row * (cardH + 14);
      ctx.fillStyle = '#33251d';
      ctx.fillRect(x, y, cardW, cardH);
      ctx.strokeStyle = 'rgba(226, 169, 98, 0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, cardW, cardH);

      ctx.textAlign = 'left';
      ctx.font = 'bold 24px sans-serif';
      ctx.fillStyle = textColor;
      ctx.fillText(String(item.name ?? ''), x + 16, y + 35);

      ctx.textAlign = 'right';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillStyle = accentColor;
      ctx.fillText(formatMenuPrice(item.price), x + cardW - 16, y + 36);
    });

    // Cup-size & counter cue footer
    ctx.fillStyle = '#1b130f';
    ctx.fillRect(24, height - 56, width - 48, 32);
    ctx.textAlign = 'center';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = '#f0d8b2';
    ctx.fillText(cupLine, width / 2, height - 34);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

export function buildClerkNpcMesh(THREE, materialPool, {
  x = 0,
  y = 0,
  z = 0,
  yaw = 0,
  shirtColor = 0xc97b42,
  apronColor = 0xf2ece1,
  skinColor = 0xd89a73,
  hairColor = 0x2a2320,
} = {}) {
  if (typeof THREE?.Group !== 'function' || typeof THREE?.BoxGeometry !== 'function' || typeof THREE?.Mesh !== 'function') {
    return null;
  }
  const group = new THREE.Group();
  group.name = 'interior-clerk-npc';
  group.position.set(x, y, z);
  group.rotation.y = yaw;
  const cube = new THREE.BoxGeometry(1, 1, 1);
  if (!group.userData) group.userData = {};
  group.userData.ownedGeometries = [cube];

  const addPart = (name, px, py, pz, w, h, d, color, surface) => {
    const mat = materialPool.get(color, { surface });
    const mesh = new THREE.Mesh(cube, mat);
    mesh.name = name;
    mesh.position.set(px, py, pz);
    mesh.scale.set(w, h, d);
    group.add(mesh);
    return mesh;
  };

  addPart('clerk-torso', 0, 1.05, 0, 0.46, 0.58, 0.26, shirtColor, 'fabric');
  addPart('clerk-apron', 0, 0.92, 0.14, 0.36, 0.56, 0.03, apronColor, 'fabric');
  addPart('clerk-head', 0, 1.52, 0, 0.28, 0.30, 0.25, skinColor, 'matte');
  addPart('clerk-cap', 0, 1.69, 0.02, 0.30, 0.09, 0.30, shirtColor, 'fabric');
  addPart('clerk-hair', 0, 1.58, -0.09, 0.29, 0.18, 0.10, hairColor, 'matte');
  addPart('clerk-arm-l', -0.29, 1.04, 0.02, 0.12, 0.46, 0.14, shirtColor, 'fabric');
  addPart('clerk-arm-r', 0.29, 1.04, 0.06, 0.12, 0.46, 0.14, shirtColor, 'fabric');
  return group;
}

export function buildCounterDrinkDisplay(THREE, materialPool, {
  x = 0,
  y = 1.04,
  z = 0,
  count = 4,
  spacing = 0.24,
  detailed = false,
} = {}) {
  if (typeof THREE?.Group !== 'function' || typeof THREE?.BoxGeometry !== 'function' || typeof THREE?.Mesh !== 'function') {
    return null;
  }
  const group = new THREE.Group();
  group.name = 'counter-drink-display';
  group.position.set(x, y, z);
  const geom = typeof THREE.CylinderGeometry === 'function'
    ? new THREE.CylinderGeometry(0.065, 0.052, 0.17, 10)
    : new THREE.BoxGeometry(0.11, 0.17, 0.11);
  const lidGeom = typeof THREE.CylinderGeometry === 'function'
    ? new THREE.CylinderGeometry(0.068, 0.068, 0.022, 10)
    : new THREE.BoxGeometry(0.12, 0.022, 0.12);
  const ownedGeometries = [geom, lidGeom];
  const sleeveGeom = detailed
    ? (typeof THREE.CylinderGeometry === 'function'
      ? new THREE.CylinderGeometry(0.064, 0.058, 0.062, 10)
      : new THREE.BoxGeometry(0.118, 0.062, 0.118))
    : null;
  const strawGeom = detailed
    ? (typeof THREE.CylinderGeometry === 'function'
      ? new THREE.CylinderGeometry(0.008, 0.008, 0.085, 6)
      : new THREE.BoxGeometry(0.014, 0.085, 0.014))
    : null;
  if (sleeveGeom) ownedGeometries.push(sleeveGeom);
  if (strawGeom) ownedGeometries.push(strawGeom);
  if (!group.userData) group.userData = {};
  group.userData.ownedGeometries = ownedGeometries;

  // Distinct Changsha milk-tea palette & cup sizes (中杯 / 大杯)
  const cupVariants = [
    { color: 0xe6d5b8, sleeveColor: 0x8f4c2f, size: '中杯', sx: 0.94, sy: 0.92, lidColor: 0xf7f1e5 },
    { color: 0xc98b54, sleeveColor: 0x3b6b59, size: '大杯', sx: 1.06, sy: 1.18, lidColor: 0xf2ece1 },
    { color: 0x9db487, sleeveColor: 0x4b3227, size: '中杯', sx: 0.96, sy: 0.96, lidColor: 0xf7f1e5 },
    { color: 0xe4b24d, sleeveColor: 0xa84d32, size: '大杯', sx: 1.08, sy: 1.22, lidColor: 0xfff4de },
  ];
  const startX = -((count - 1) * spacing) / 2;

  for (let i = 0; i < count; i += 1) {
    const cx = startX + i * spacing;
    const variant = cupVariants[i % cupVariants.length];
    const cupH = 0.17 * variant.sy;
    const cup = new THREE.Mesh(geom, materialPool.get(variant.color, { surface: 'ceramic' }));
    cup.name = `display-cup-${i}`;
    cup.position.set(cx, cupH / 2, 0);
    cup.scale?.set?.(variant.sx, variant.sy, variant.sx);
    if (!cup.userData) cup.userData = {};
    cup.userData.cupSize = variant.size;
    group.add(cup);

    const lid = new THREE.Mesh(lidGeom, materialPool.get(variant.lidColor, { surface: 'ceramic' }));
    lid.name = `display-cup-lid-${i}`;
    lid.position.set(cx, cupH + 0.011, 0);
    lid.scale?.set?.(variant.sx, 1, variant.sx);
    group.add(lid);

    if (detailed && sleeveGeom && strawGeom) {
      const sleeve = new THREE.Mesh(sleeveGeom, materialPool.get(variant.sleeveColor, { surface: 'matte' }));
      sleeve.name = `display-cup-sleeve-${i}`;
      sleeve.position.set(cx, cupH * 0.48, 0);
      sleeve.scale?.set?.(variant.sx, 1, variant.sx);
      group.add(sleeve);

      const straw = new THREE.Mesh(strawGeom, materialPool.get(0x3a2a22, { surface: 'matte' }));
      straw.name = `display-cup-straw-${i}`;
      straw.position.set(cx + 0.015, cupH + 0.048, 0);
      group.add(straw);
    }
  }
  return group;
}
