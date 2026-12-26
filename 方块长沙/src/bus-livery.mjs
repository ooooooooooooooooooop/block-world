import * as THREE from 'three';

export const CHANGSHA_BUS_PALETTE = Object.freeze({
  dakecheng: '#1e6fd9',
  lishan: '#c8372d',
  trunkTeal: '#18866b',
  xiangjiangBlue: '#2166ac',
  yueluGreen: '#2a7f62',
  microAmber: '#d97724',
  fallback: '#18866b',
});

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function parseColourHex(colour) {
  if (typeof colour === 'number' && Number.isInteger(colour) && colour >= 0 && colour <= 0xffffff) {
    return `#${colour.toString(16).padStart(6, '0')}`;
  }
  if (typeof colour === 'string') {
    const trimmed = colour.trim();
    if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
      return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`.toLowerCase();
    }
    if (/^[0-9a-f]{6}$/i.test(trimmed)) return `#${trimmed.toLowerCase()}`;
  }
  return null;
}

export function resolveBusLiveryColour({ lineRef = '', colour = null } = {}) {
  const parsed = parseColourHex(colour);
  if (parsed) return parsed;
  const ref = typeof lineRef === 'string' ? lineRef.trim() : String(lineRef ?? '');
  if (ref.includes('大科城')) return CHANGSHA_BUS_PALETTE.dakecheng;
  if (ref.includes('立珊')) return CHANGSHA_BUS_PALETTE.lishan;
  return CHANGSHA_BUS_PALETTE.fallback;
}

function formatRouteBadgeText(lineRef) {
  const raw = typeof lineRef === 'string' ? lineRef.trim() : String(lineRef ?? '').trim();
  if (!raw) return '公交';
  if (/^\d+[A-Za-z]?$/.test(raw)) return `${raw}路`;
  return raw;
}

function createRouteBadgeTexture(label, colourHex, doc) {
  if (doc && typeof doc.createElement === 'function') {
    const canvas = doc.createElement('canvas');
    if (canvas && typeof canvas.getContext === 'function') {
      canvas.width = 512;
      canvas.height = 192;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#141920';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = colourHex;
        ctx.fillRect(12, 12, canvas.width - 24, 20);
        ctx.fillRect(12, canvas.height - 32, canvas.width - 24, 20);
        ctx.fillStyle = '#ffcf5c';
        ctx.font = 'bold 84px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 4, canvas.width - 48);
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.userData = { label, colour: colourHex };
        return tex;
      }
    }
  }

  // Headless Node / no-DOM fallback: deterministic RGBA DataTexture carrying colour accent.
  const c = new THREE.Color(colourHex);
  const w = 16;
  const h = 8;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const border = y === 0 || y === h - 1;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (border) {
        data[idx] = Math.round(c.r * 255);
        data[idx + 1] = Math.round(c.g * 255);
        data[idx + 2] = Math.round(c.b * 255);
      } else {
        data[idx] = 24;
        data[idx + 1] = 28;
        data[idx + 2] = 36;
      }
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.needsUpdate = true;
  tex.userData = { label, colour: colourHex, headlessFallback: true };
  return tex;
}

/**
 * Create a lightweight procedural Changsha urban bus model (10.9m x 2.5m x 3.0m)
 * with tagged body/trim/window meshes suitable for applyBusLivery.
 */
export function createSimpleBusModel() {
  const root = new THREE.Group();
  root.name = 'changsha-bus';

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x18866b, roughness: 0.55, metalness: 0.15 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xe9eef0, roughness: 0.7, metalness: 0.05 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x2c4251, roughness: 0.25, metalness: 0.2 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x252b31, roughness: 0.85, metalness: 0.1 });
  const geometries = [];

  function addPart(name, w, h, d, x, y, z, mat, paintable = false) {
    const geo = new THREE.BoxGeometry(w, h, d);
    geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.userData.busPart = name;
    mesh.userData.paintable = paintable;
    root.add(mesh);
    return mesh;
  }

  // Lower painted body & skirt
  addPart('bus-body-lower', 2.46, 1.32, 10.6, 0, 1.06, 0, bodyMat, true);
  // Upper window cabin band
  addPart('bus-windows', 2.48, 1.12, 10.2, 0, 2.26, 0, glassMat, false);
  // Painted pillar accents (front/rear)
  addPart('bus-front-mask', 2.48, 1.18, 0.26, 0, 2.26, 5.2, bodyMat, true);
  addPart('bus-rear-mask', 2.48, 1.18, 0.26, 0, 2.26, -5.2, bodyMat, true);
  // White roof + AC pods
  addPart('bus-roof', 2.44, 0.14, 10.5, 0, 2.93, 0, roofMat, false);
  addPart('bus-ac-pod', 1.38, 0.22, 2.2, 0, 3.1, 0.2, roofMat, false);
  // Bumpers & wheels
  addPart('bus-bumper-front', 2.5, 0.24, 0.2, 0, 0.44, 5.34, trimMat, false);
  addPart('bus-bumper-rear', 2.5, 0.24, 0.2, 0, 0.44, -5.34, trimMat, false);
  for (const z of [-2.76, 2.76]) {
    for (const side of [-1, 1]) {
      addPart(`bus-wheel-${side > 0 ? 'r' : 'l'}-${z > 0 ? 'f' : 'r'}`, 0.34, 0.94, 0.94, side * 1.16, 0.47, z, trimMat, false);
    }
  }

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    root.removeFromParent();
    root.clear();
    for (const g of geometries) g.dispose();
    bodyMat.dispose();
    roofMat.dispose();
    glassMat.dispose();
    trimMat.dispose();
  }

  return { root, dispose };
}

function isPaintableMesh(mesh) {
  if (!mesh || !mesh.isMesh) return false;
  if (mesh.userData?.liveryBadge) return false;
  if (mesh.userData?.paintable === true) return true;
  if (mesh.userData?.paintable === false) return false;
  const name = String(mesh.name ?? '').toLowerCase();
  if (/window|glass|wheel|tire|rim|bumper|lamp|mirror|roof|ac|trim/.test(name)) return false;
  if (/body|paint|panel|hull|chassis|mask|belt/.test(name)) return true;
  // Fallback: paint meshes whose material supports .color
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return Boolean(mat && mat.color && typeof mat.clone === 'function');
}

/**
 * Apply Changsha bus route livery (cloned painted materials + front/side/rear route badges)
 * without mutating any shared materials on the original model.
 */
export function applyBusLivery(model, options = {}) {
  const root = model?.root ?? (model?.isObject3D ? model : null);
  if (!root || typeof root.traverse !== 'function') {
    return { ok: false, code: 'INVALID_BUS_MODEL' };
  }
  const opts = isPlainObject(options) ? options : {};
  const lineRef = typeof opts.lineRef === 'string' || typeof opts.lineRef === 'number'
    ? String(opts.lineRef).trim()
    : '';
  if (!lineRef) {
    return { ok: false, code: 'INVALID_LINE_REF' };
  }

  // Clean up any previous livery applied to this root.
  if (typeof root.userData?.__busLiveryDispose === 'function') {
    root.userData.__busLiveryDispose();
  }

  const colourHex = resolveBusLiveryColour({ lineRef, colour: opts.colour });
  const targetColor = new THREE.Color(colourHex);
  const label = formatRouteBadgeText(lineRef);

  const originalMaterials = [];
  const clonedMaterials = [];
  const cloneCache = new Map();

  function cloneAndRecolor(mat) {
    if (!mat || typeof mat.clone !== 'function') return mat;
    if (cloneCache.has(mat)) return cloneCache.get(mat);
    const cloned = mat.clone();
    if (cloned.color && typeof cloned.color.copy === 'function') {
      cloned.color.copy(targetColor);
    }
    cloned.userData = { ...(cloned.userData ?? {}), busLiveryCloned: true, lineRef, colour: colourHex };
    cloneCache.set(mat, cloned);
    clonedMaterials.push(cloned);
    return cloned;
  }

  const paintTargets = [];
  root.traverse((node) => {
    if (isPaintableMesh(node)) paintTargets.push(node);
  });

  // If no explicitly tagged paintable mesh was found, fall back to all non-badge meshes with color materials.
  if (!paintTargets.length) {
    root.traverse((node) => {
      if (node.isMesh && !node.userData?.liveryBadge && node.material) {
        paintTargets.push(node);
      }
    });
  }

  for (const mesh of paintTargets) {
    const prev = mesh.material;
    originalMaterials.push({ mesh, material: prev });
    if (Array.isArray(prev)) {
      mesh.material = prev.map((m) => cloneAndRecolor(m));
    } else if (prev) {
      mesh.material = cloneAndRecolor(prev);
    }
  }

  // Compute model bounds to place route badges & waist stripe accurately.
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(root);
  const hasBounds = !bounds.isEmpty() && Number.isFinite(bounds.max.x - bounds.min.x);
  const size = hasBounds ? bounds.getSize(new THREE.Vector3()) : new THREE.Vector3(2.5, 3.0, 10.9);
  const center = hasBounds ? bounds.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 1.5, 0);
  const halfW = Math.max(0.8, size.x / 2);
  const halfL = Math.max(2.0, size.z / 2);
  const topY = hasBounds ? bounds.max.y : 3.0;
  const waistY = hasBounds ? bounds.min.y + size.y * 0.56 : 1.68;

  const liveryGroup = new THREE.Group();
  liveryGroup.name = `bus-livery-${lineRef}`;
  liveryGroup.userData = { liveryBadge: true, lineRef, colour: colourHex };

  const badgeTex = createRouteBadgeTexture(label, colourHex, opts.doc ?? globalThis.document);
  const badgeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: badgeTex,
    emissive: new THREE.Color(0xffc95c),
    emissiveMap: badgeTex,
    emissiveIntensity: 0.72,
    roughness: 0.35,
    metalness: 0.1,
  });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: targetColor,
    roughness: 0.45,
    metalness: 0.15,
  });

  const extraGeometries = [];
  const badges = [];

  // Front LED route number board
  const frontGeo = new THREE.BoxGeometry(Math.min(1.65, size.x * 0.68), 0.32, 0.05);
  extraGeometries.push(frontGeo);
  const frontBadge = new THREE.Mesh(frontGeo, badgeMat);
  frontBadge.name = 'bus-route-badge-front';
  frontBadge.position.set(center.x, Math.max(waistY + 0.4, topY - 0.34), center.z + halfL + 0.03);
  frontBadge.userData = { liveryBadge: true, lineRef, label, placement: 'front' };
  liveryGroup.add(frontBadge);
  badges.push(frontBadge);

  // Rear route number board
  const rearGeo = new THREE.BoxGeometry(Math.min(1.3, size.x * 0.52), 0.28, 0.05);
  extraGeometries.push(rearGeo);
  const rearBadge = new THREE.Mesh(rearGeo, badgeMat);
  rearBadge.name = 'bus-route-badge-rear';
  rearBadge.position.set(center.x, Math.max(waistY + 0.4, topY - 0.36), center.z - halfL - 0.03);
  rearBadge.rotation.y = Math.PI;
  rearBadge.userData = { liveryBadge: true, lineRef, label, placement: 'rear' };
  liveryGroup.add(rearBadge);
  badges.push(rearBadge);

  // Left and right side route plaques + continuous livery waist stripe
  const sideBadgeGeo = new THREE.BoxGeometry(0.04, 0.28, 0.92);
  const stripeGeo = new THREE.BoxGeometry(0.03, 0.18, Math.max(2.0, size.z * 0.88));
  extraGeometries.push(sideBadgeGeo, stripeGeo);

  for (const side of [-1, 1]) {
    const sideBadge = new THREE.Mesh(sideBadgeGeo, badgeMat);
    sideBadge.name = side > 0 ? 'bus-route-badge-right' : 'bus-route-badge-left';
    sideBadge.position.set(center.x + side * (halfW + 0.025), waistY + 0.18, center.z + halfL * 0.35);
    sideBadge.userData = { liveryBadge: true, lineRef, label, placement: side > 0 ? 'right' : 'left' };
    liveryGroup.add(sideBadge);
    badges.push(sideBadge);

    const stripe = new THREE.Mesh(stripeGeo, stripeMat);
    stripe.name = side > 0 ? 'bus-livery-stripe-right' : 'bus-livery-stripe-left';
    stripe.position.set(center.x + side * (halfW + 0.018), waistY - 0.08, center.z);
    stripe.userData = { liveryBadge: true, lineRef, colour: colourHex, placement: side > 0 ? 'right' : 'left' };
    liveryGroup.add(stripe);
  }

  root.add(liveryGroup);

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const { mesh, material } of originalMaterials) {
      mesh.material = material;
    }
    for (const mat of clonedMaterials) {
      mat.dispose();
    }
    liveryGroup.removeFromParent();
    liveryGroup.clear();
    for (const g of extraGeometries) g.dispose();
    badgeMat.dispose();
    stripeMat.dispose();
    badgeTex.dispose();
    if (root.userData?.__busLiveryDispose === dispose) {
      delete root.userData.__busLiveryDispose;
    }
  }

  root.userData.__busLiveryDispose = dispose;

  return {
    ok: true,
    lineRef,
    label,
    colour: colourHex,
    root,
    liveryGroup,
    clonedMaterials: [...clonedMaterials],
    badges: [...badges],
    dispose,
  };
}
