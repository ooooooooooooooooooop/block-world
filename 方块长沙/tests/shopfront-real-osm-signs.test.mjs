import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {
  OSM_SIGN_TEXTURE_ANISOTROPY,
  createAlignedOsmSignGroup,
  createOsmSignCanvasTexture,
  resolveOsmSignMount,
} from '../src/shopfront-kit.mjs';
import { STOREFRONT_PROVENANCE } from '../src/real-storefront-signs.mjs';

const REAL_POIS_PATH = new URL('../data/pois.json', import.meta.url);
const SHOPFRONT_KIT_PATH = new URL('../src/shopfront-kit.mjs', import.meta.url);

const REAL_POIS_JSON = JSON.parse(fs.readFileSync(REAL_POIS_PATH, 'utf8'));
const REAL_POI_RECORDS = REAL_POIS_JSON.records;
const REAL_POI_BY_ID = new Map(REAL_POI_RECORDS.map((r) => [r.id, r]));

test('createAlignedOsmSignGroup builds 3D sign meshes 100% from real data/pois.json with zero fabrication', () => {
  const chunkBounds = { minX: -4500, maxX: 4500, minZ: -4500, maxZ: 4500 };
  const originX = 100;
  const originZ = -200;
  const sampleGroundY = (wx, wz) => 38.5 + ((wx + wz) * 0.0001);

  const handle = createAlignedOsmSignGroup({
    THREE,
    pois: REAL_POIS_JSON,
    chunkBounds,
    hour: 19.05,
    weather: 'clear',
    maxSigns: 32,
    originX,
    originZ,
    sampleGroundY,
  });

  assert.ok(handle.group instanceof THREE.Group);
  assert.equal(handle.provenance, STOREFRONT_PROVENANCE);
  assert.ok(handle.count > 0 && handle.count <= 32, `expected 1..32 real OSM signs, got ${handle.count}`);
  assert.equal(handle.signs.length, handle.count);

  const seenIds = new Set();
  for (const sign of handle.signs) {
    const source = REAL_POI_BY_ID.get(sign.poiId);
    assert.ok(source, `emitted sign poiId ${sign.poiId} must exist in real data/pois.json`);
    assert.equal(sign.displayName, source.name.trim(), '3D sign displayName must match real OSM name verbatim');
    assert.equal(sign.worldX, source.world.x, 'worldX must match real OSM world.x');
    assert.equal(sign.worldZ, source.world.z, 'worldZ must match real OSM world.z');
    assert.equal(sign.provenance, 'osm-poi-aligned');
    assert.equal(seenIds.has(sign.poiId), false, 'duplicate poiId emitted');
    seenIds.add(sign.poiId);

    assert.ok(sign.worldX >= chunkBounds.minX && sign.worldX <= chunkBounds.maxX);
    assert.ok(sign.worldZ >= chunkBounds.minZ && sign.worldZ <= chunkBounds.maxZ);

    assert.ok(sign.mesh instanceof THREE.Mesh);
    assert.equal(sign.mesh.userData.displayName, source.name.trim());
    assert.equal(sign.mesh.userData.poiId, sign.poiId);
    assert.equal(sign.mesh.userData.provenance, 'osm-poi-aligned');

    const expectedGround = sampleGroundY(sign.worldX, sign.worldZ);
    assert.ok(Math.abs(sign.mesh.position.x - (sign.worldX - originX)) < 1e-6);
    assert.ok(Math.abs(sign.mesh.position.z - (sign.worldZ - originZ)) < 1e-6);
    assert.ok(Math.abs(sign.mesh.position.y - (expectedGround + sign.mountHeightM)) < 1e-6);
  }

  // Zero Light objects anywhere in the scene graph
  let lightCount = 0;
  handle.group.traverse((obj) => {
    if (obj.isLight) lightCount++;
  });
  assert.equal(lightCount, 0, '3D sign group must contain zero lights');

  handle.dispose();
});

test('updateLighting turns signs softly on at 19.05h blue hour, attenuates in rain, and zeroes at 12.0h noon', () => {
  const handle = createAlignedOsmSignGroup({
    THREE,
    pois: REAL_POI_RECORDS,
    chunkBounds: { minX: -4500, maxX: 4500, minZ: -4500, maxZ: 4500 },
    hour: 19.05,
    weather: 'clear',
    maxSigns: 16,
  });

  assert.ok(handle.count > 0);

  // 19.05h blue hour clear: softly illuminated
  const blueClear = handle.updateLighting(19.05, 'clear');
  assert.equal(blueClear.count, handle.count);
  assert.ok(blueClear.maxEmissiveIntensity > 0.1 && blueClear.maxEmissiveIntensity <= 0.65);

  const blueClearIntensities = handle.signs.map((s) => {
    const faceMat = Array.isArray(s.mesh.material) ? s.mesh.material[4] : s.mesh.material;
    assert.ok(faceMat.emissiveIntensity > 0 && faceMat.emissiveIntensity <= 0.65);
    assert.equal(faceMat.emissiveIntensity, s.emissiveIntensity);
    return faceMat.emissiveIntensity;
  });

  // 19.05h rain: attenuated below clear
  const blueRain = handle.updateLighting(19.05, 'rain');
  assert.ok(blueRain.maxEmissiveIntensity > 0 && blueRain.maxEmissiveIntensity < blueClear.maxEmissiveIntensity);
  handle.signs.forEach((s, idx) => {
    const faceMat = Array.isArray(s.mesh.material) ? s.mesh.material[4] : s.mesh.material;
    assert.ok(faceMat.emissiveIntensity < blueClearIntensities[idx]);
  });

  // 12.0h noon: strictly zero
  const noon = handle.updateLighting(12.0, 'clear');
  assert.equal(noon.maxEmissiveIntensity, 0);
  for (const s of handle.signs) {
    const faceMat = Array.isArray(s.mesh.material) ? s.mesh.material[4] : s.mesh.material;
    assert.equal(faceMat.emissiveIntensity, 0, `${s.displayName} must have 0 emissive at 12.0h noon`);
    assert.equal(s.emissiveIntensity, 0);
    assert.equal(s.mesh.userData.emissiveIntensity, 0);
  }

  // Back to 19.05h blue hour: illuminates again
  const duskAgain = handle.updateLighting(19.05, 'clear');
  assert.equal(duskAgain.maxEmissiveIntensity, blueClear.maxEmissiveIntensity);

  handle.dispose();
});

test('CanvasTexture renders antialiased real Chinese text with mipmaps + anisotropy and releases cleanly on dispose()', () => {
  const drawnTexts = [];
  const createdContexts = [];

  const prevDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') return null;
      const canvas = {
        width: 0,
        height: 0,
        getContext(kind) {
          if (kind !== '2d') return null;
          const ctx = {
            imageSmoothingEnabled: false,
            imageSmoothingQuality: 'low',
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            font: '',
            textAlign: '',
            textBaseline: '',
            shadowColor: '',
            shadowBlur: 0,
            shadowOffsetX: 0,
            shadowOffsetY: 0,
            createLinearGradient() {
              return { addColorStop() {} };
            },
            fillRect() {},
            strokeRect() {},
            measureText(text) {
              return { width: String(text).length * 48 };
            },
            fillText(text) {
              drawnTexts.push(text);
            },
          };
          createdContexts.push(ctx);
          return ctx;
        },
      };
      return canvas;
    },
  };

  try {
    const parent = new THREE.Group();
    const handle = createAlignedOsmSignGroup({
      THREE,
      pois: REAL_POI_RECORDS,
      chunkBounds: { minX: -4500, maxX: 4500, minZ: -4500, maxZ: 4500 },
      hour: 19.05,
      weather: 'clear',
      maxSigns: 12,
    });
    parent.add(handle.group);

    assert.ok(handle.count > 0);
    assert.equal(drawnTexts.length, handle.count);
    assert.equal(createdContexts.length, handle.count);

    // Every drawn text must match the real OSM displayName verbatim
    const expectedNames = handle.signs.map((s) => s.displayName);
    assert.deepEqual(drawnTexts, expectedNames);

    for (const ctx of createdContexts) {
      assert.equal(ctx.imageSmoothingEnabled, true, 'antialiased canvas rendering must be enabled');
      assert.equal(ctx.imageSmoothingQuality, 'high');
    }

    // Track dispose calls on geometries, materials, and CanvasTextures
    let geoDisposed = 0;
    let matDisposed = 0;
    let texDisposed = 0;
    const patchedGeos = new Set();
    const patchedMats = new Set();
    const patchedTexs = new Set();

    for (const s of handle.signs) {
      const faceMat = Array.isArray(s.mesh.material) ? s.mesh.material[4] : s.mesh.material;
      assert.ok(faceMat.map instanceof THREE.CanvasTexture, 'sign face must use CanvasTexture');
      assert.equal(faceMat.emissiveMap, faceMat.map, 'emissiveMap should reuse sign CanvasTexture');
      assert.equal(faceMat.map.magFilter, THREE.LinearFilter);
      assert.equal(faceMat.map.minFilter, THREE.LinearMipmapLinearFilter);
      assert.equal(faceMat.map.generateMipmaps, true, 'OSM sign CanvasTexture must enable generateMipmaps');
      assert.equal(faceMat.map.anisotropy, 4, 'OSM sign CanvasTexture must set anisotropy = 4');
      assert.equal(faceMat.map.colorSpace, THREE.SRGBColorSpace);
      assert.equal(s.mesh.userData.hasCanvasTexture, true);

      if (!patchedGeos.has(s.mesh.geometry)) {
        patchedGeos.add(s.mesh.geometry);
        const orig = s.mesh.geometry.dispose.bind(s.mesh.geometry);
        s.mesh.geometry.dispose = () => { geoDisposed++; orig(); };
      }

      const mats = Array.isArray(s.mesh.material) ? s.mesh.material : [s.mesh.material];
      for (const m of mats) {
        if (!patchedMats.has(m)) {
          patchedMats.add(m);
          const orig = m.dispose.bind(m);
          m.dispose = () => { matDisposed++; orig(); };
        }
      }

      if (!patchedTexs.has(faceMat.map)) {
        patchedTexs.add(faceMat.map);
        const orig = faceMat.map.dispose.bind(faceMat.map);
        faceMat.map.dispose = () => { texDisposed++; orig(); };
      }
    }

    handle.dispose();
    assert.equal(handle.group.parent, null, 'group must detach from parent on dispose');
    assert.equal(handle.group.children.length, 0, 'group children must be cleared on dispose');
    assert.equal(geoDisposed, patchedGeos.size, 'all geometries must be disposed');
    assert.equal(matDisposed, patchedMats.size, 'all materials must be disposed');
    assert.equal(texDisposed, patchedTexs.size, 'all CanvasTextures must be disposed');

    // Idempotent second dispose & safe post-dispose updateLighting
    assert.doesNotThrow(() => handle.dispose());
    assert.equal(geoDisposed, patchedGeos.size, 'second dispose must not double-dispose geometries');
    assert.equal(matDisposed, patchedMats.size, 'second dispose must not double-dispose materials');
    assert.equal(texDisposed, patchedTexs.size, 'second dispose must not double-dispose textures');
    const afterDispose = handle.updateLighting(19.05, 'clear');
    assert.equal(afterDispose.count, 0);
  } finally {
    if (prevDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
    }
  }
});

test('createAlignedOsmSignGroup rejects unverified, estimated, and fabricated POIs with zero signs', () => {
  const handle = createAlignedOsmSignGroup({
    THREE,
    pois: [
      { id: 'fake-1', name: '虚构茶饮店', world: { x: 10, z: 20 } },
      { id: 'node/888001', name: '估算茶馆', world: { x: 40, z: 50 }, source: 'osm', estimated: true },
      { id: 'node/888002', name: '虚构粉店', world: { x: 80, z: 90 }, osmId: 888002, fabricated: true },
    ],
    hour: 19.05,
    weather: 'clear',
    maxSigns: 16,
  });

  assert.equal(handle.count, 0);
  assert.equal(handle.signs.length, 0);
  assert.equal(handle.group.children.length, 0);
  handle.dispose();
});

test('WP-02 createOsmSignCanvasTexture: mipmap/anisotropy config, long Chinese fitting, and safe fallback on empty/invalid names', () => {
  const drawn = [];
  const prevDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') return null;
      return {
        width: 0,
        height: 0,
        getContext(kind) {
          if (kind !== '2d') return null;
          return {
            imageSmoothingEnabled: false,
            imageSmoothingQuality: 'low',
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            font: '',
            textAlign: '',
            textBaseline: '',
            shadowColor: '',
            shadowBlur: 0,
            shadowOffsetX: 0,
            shadowOffsetY: 0,
            createLinearGradient() {
              return { addColorStop() {} };
            },
            fillRect() {},
            strokeRect() {},
            measureText(text) {
              const sizeMatch = /(\d+)px/.exec(this.font);
              const px = sizeMatch ? Number(sizeMatch[1]) : 48;
              return { width: String(text).length * px };
            },
            fillText(text, x, y, maxWidth) {
              drawn.push({ text, font: this.font, maxWidth });
            },
          };
        },
      };
    },
  };

  try {
    assert.equal(OSM_SIGN_TEXTURE_ANISOTROPY, 4);

    // Empty, whitespace, non-string, or missing THREE safely return null without throwing
    for (const badName of ['', '   ', '\t\n', null, undefined, 42, {}]) {
      assert.equal(createOsmSignCanvasTexture(THREE, badName, null, 3.6, 1.0), null);
    }
    assert.equal(createOsmSignCanvasTexture(null, '茶颜悦色', null, 3.6, 1.0), null);

    // Normal & extra-long Chinese names render cleanly with mipmaps and anisotropy = 4
    const texShort = createOsmSignCanvasTexture(THREE, '  坡子街火宫殿  ', null, 3.8, 1.0);
    assert.ok(texShort instanceof THREE.CanvasTexture);
    assert.equal(texShort.generateMipmaps, true);
    assert.equal(texShort.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(texShort.magFilter, THREE.LinearFilter);
    assert.equal(texShort.anisotropy, 4);
    assert.equal(texShort.colorSpace, THREE.SRGBColorSpace);

    const longName = '长沙市天心区坡子街老字号湘菜非遗风味体验总店';
    const texLong = createOsmSignCanvasTexture(THREE, longName, { signForm: 'guofeng-plaque' }, 4.2, 1.0);
    assert.ok(texLong instanceof THREE.CanvasTexture);
    assert.equal(texLong.generateMipmaps, true);
    assert.equal(texLong.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(texLong.anisotropy, 4);

    assert.equal(drawn.length, 2);
    assert.equal(drawn[0].text, '坡子街火宫殿');
    assert.equal(drawn[1].text, longName);
    assert.ok(Number.isFinite(drawn[1].maxWidth) && drawn[1].maxWidth > 0);

    texShort.dispose();
    texLong.dispose();
  } finally {
    if (prevDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
    }
  }
});

test('WP-02 chunk-level gate: enforces maxSigns, filters mixed invalid/unverified records, respects triangle budget & zero PointLight', () => {
  const realSample = REAL_POI_RECORDS.slice(0, 20);
  const mixedPois = [
    null,
    undefined,
    { id: 'node/990001', name: '   ', world: { x: 10, z: 20 }, source: 'osm' },
    { id: 'node/990002', name: '', world: { x: 15, z: 25 }, source: 'osm' },
    { id: 'node/990003', name: '非字符串坐标店', world: { x: Number.NaN, z: 25 }, source: 'osm' },
    { id: 'unverified-1', name: '无来源虚构茶铺', world: { x: 20, z: 30 } },
    { id: 'node/990004', name: '估算标记店铺', world: { x: 25, z: 35 }, source: 'osm', estimated: true },
    ...realSample,
  ];

  const handle = createAlignedOsmSignGroup({
    THREE,
    pois: mixedPois,
    chunkBounds: { minX: -4500, maxX: 4500, minZ: -4500, maxZ: 4500 },
    maxSigns: 12,
    hour: 19,
    weather: 'clear',
  });

  assert.ok(handle.count > 0 && handle.count <= 12, `expected 1..12 signs, got ${handle.count}`);
  for (const s of handle.signs) {
    assert.ok(REAL_POI_BY_ID.has(s.poiId), `only real verified OSM POIs may be mounted: ${s.poiId}`);
  }

  // Count actual triangles across all meshes and instanced meshes in the group
  let actualTriangles = 0;
  let lightCount = 0;
  handle.group.traverse((obj) => {
    if (obj.isLight) lightCount++;
    if (obj.isInstancedMesh && obj.geometry) {
      const idxCount = obj.geometry.index ? obj.geometry.index.count : obj.geometry.attributes.position.count;
      actualTriangles += (idxCount / 3) * obj.count;
    } else if (obj.isMesh && obj.geometry) {
      const idxCount = obj.geometry.index ? obj.geometry.index.count : obj.geometry.attributes.position.count;
      actualTriangles += idxCount / 3;
    }
  });

  assert.equal(lightCount, 0, 'zero lights allowed in OSM sign group');
  assert.equal(handle.triangleCount, actualTriangles, 'reported triangleCount must match actual geometry');
  assert.equal(handle.group.userData.triangleCount, actualTriangles);
  assert.ok(actualTriangles <= 12 * 24, `single-chunk triangle count ${actualTriangles} exceeds 288 budget`);

  // Non-positive maxSigns safely mounts zero signs
  const emptyHandle = createAlignedOsmSignGroup({
    THREE,
    pois: REAL_POI_RECORDS,
    maxSigns: 0,
  });
  assert.equal(emptyHandle.count, 0);
  assert.equal(emptyHandle.triangleCount, 0);
  emptyHandle.dispose();

  handle.dispose();
});

test('source guard: zero PointLight and zero requestAnimationFrame in src/shopfront-kit.mjs', () => {
  const source = fs.readFileSync(SHOPFRONT_KIT_PATH, 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false, 'shopfront-kit.mjs must contain zero PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, 'shopfront-kit.mjs must contain zero requestAnimationFrame');
});

test('WP-B resolveOsmSignMount & shadow guard: wall-snap +0.25m, road-tangent pole, preResolvedAnchors, and !stele castShadow=false', () => {
  const buildings = [
    {
      polygon: [
        [0, 0],
        [20, 0],
        [20, 20],
        [0, 20],
      ],
    },
  ];
  const roads = [
    {
      points: [
        [0, 0, -30],
        [40, 0, -30],
      ],
    },
  ];

  // 1. Within 10m of south wall (z=0, exterior normal [0, -1]) -> snap to z = -0.25, yaw = PI
  const wallMount = resolveOsmSignMount({
    poiId: 'node/1',
    worldX: 10,
    worldZ: -4,
    buildings,
    roads,
  });
  assert.equal(wallMount.mountKind, 'wall');
  assert.equal(wallMount.supportKind, 'wall-bracket');
  assert.ok(Math.abs(wallMount.worldX - 10) < 1e-6);
  assert.ok(Math.abs(wallMount.worldZ - (-0.25)) < 1e-6);
  assert.ok(Math.abs(Math.sin(wallMount.yaw)) < 1e-6 && Math.cos(wallMount.yaw) < -0.99);

  // 2. Outside 10m from building, within 16m of road -> road-tangent pole
  const poleMount = resolveOsmSignMount({
    poiId: 'node/2',
    worldX: 15,
    worldZ: -24,
    buildings,
    roads,
  });
  assert.equal(poleMount.mountKind, 'pole');
  assert.equal(poleMount.supportKind, 'pole');
  assert.equal(poleMount.worldX, 15);
  assert.equal(poleMount.worldZ, -24);

  // 3. preResolvedAnchors takes precedence
  const preResolvedAnchors = new Map([
    ['node/1', { worldX: 99, worldZ: 88, yaw: 1.25, mountKind: 'wall', supportKind: 'wall-bracket' }],
  ]);
  const cachedMount = resolveOsmSignMount({
    poiId: 'node/1',
    worldX: 10,
    worldZ: -4,
    buildings,
    roads,
    preResolvedAnchors,
  });
  assert.equal(cachedMount.worldX, 99);
  assert.equal(cachedMount.worldZ, 88);
  assert.equal(cachedMount.yaw, 1.25);

  // 4. Fallback when no buildings/roads
  const fallbackMount = resolveOsmSignMount({ poiId: 'node/3', worldX: 5, worldZ: 6 });
  assert.equal(fallbackMount.mountKind, 'fallback');
  assert.equal(fallbackMount.worldX, 5);
  assert.equal(fallbackMount.worldZ, 6);

  // 5. Group-level shadow, batched osm-sign-supports InstancedMesh, triangle budget <= 288, and dispose()
  const pois = REAL_POI_RECORDS.slice(0, 12);
  const handle = createAlignedOsmSignGroup({
    THREE,
    pois,
    chunkBounds: { minX: -50000, maxX: 50000, minZ: -50000, maxZ: 50000 },
    maxSigns: 12,
    buildings,
    roads,
  });

  let supportMesh = null;
  let stelePlinthMesh = null;
  let actualTriangles = 0;
  handle.group.traverse((obj) => {
    if (obj.name === 'osm-sign-supports') supportMesh = obj;
    if (obj.name === 'osm-residential-stele-plinths') stelePlinthMesh = obj;
    if (obj.isInstancedMesh && obj.geometry) {
      const idxCount = obj.geometry.index ? obj.geometry.index.count : obj.geometry.attributes.position.count;
      actualTriangles += (idxCount / 3) * obj.count;
    } else if (obj.isMesh && obj.geometry) {
      const idxCount = obj.geometry.index ? obj.geometry.index.count : obj.geometry.attributes.position.count;
      actualTriangles += idxCount / 3;
    }
  });

  for (const s of handle.signs) {
    const isStele = s.mesh.userData.signForm === 'granite-stele';
    assert.equal(s.mesh.castShadow, isStele, 'non-stele sign must set castShadow=false to avoid floating shadows');
  }
  if (stelePlinthMesh) {
    assert.equal(stelePlinthMesh.castShadow, true);
  }
  if (supportMesh) {
    assert.equal(supportMesh.isInstancedMesh, true);
    assert.equal(supportMesh.castShadow, false);
    assert.equal(supportMesh.name.startsWith('osm-sign:'), false);
    assert.ok(supportMesh.count <= handle.count);
  }
  assert.equal(handle.triangleCount, actualTriangles);
  assert.ok(handle.triangleCount <= 288, `triangleCount ${handle.triangleCount} must stay <= 288`);

  if (supportMesh) {
    let supportGeoDisposed = 0;
    let supportMatDisposed = 0;
    const origGeoDispose = supportMesh.geometry.dispose.bind(supportMesh.geometry);
    const origMatDispose = supportMesh.material.dispose.bind(supportMesh.material);
    supportMesh.geometry.dispose = () => { supportGeoDisposed++; origGeoDispose(); };
    supportMesh.material.dispose = () => { supportMatDisposed++; origMatDispose(); };
    handle.dispose();
    assert.equal(supportGeoDisposed, 1);
    assert.equal(supportMatDisposed, 1);
    handle.dispose();
    assert.equal(supportGeoDisposed, 1);
    assert.equal(supportMatDisposed, 1);
  } else {
    handle.dispose();
  }
});

test('WP-B canvas clarity & anisotropy guard: aspect > 4.0 expands to 2048px, real vertical gradient, and safe maxAnisotropy fallback', () => {
  const createdCanvases = [];
  const gradientStops = [];
  const prevDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') return null;
      const canvas = {
        width: 0,
        height: 0,
        getContext(kind) {
          if (kind !== '2d') return null;
          return {
            imageSmoothingEnabled: false,
            imageSmoothingQuality: 'low',
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            font: '',
            textAlign: '',
            textBaseline: '',
            shadowColor: '',
            shadowBlur: 0,
            shadowOffsetX: 0,
            shadowOffsetY: 0,
            createLinearGradient() {
              const stops = [];
              gradientStops.push(stops);
              return {
                addColorStop(offset, color) {
                  stops.push([offset, color]);
                },
              };
            },
            fillRect() {},
            strokeRect() {},
            measureText(text) {
              return { width: String(text).length * 40 };
            },
            fillText() {},
          };
        },
      };
      createdCanvases.push(canvas);
      return canvas;
    },
  };

  try {
    // Wide fascia (aspect 5.0 > 4.0) expands canvas width to 2048px
    const wideTex = createOsmSignCanvasTexture(THREE, '长沙坡子街老字号湘菜馆', { backgroundHex: '#203040' }, 5.0, 1.0, 2);
    assert.ok(wideTex instanceof THREE.CanvasTexture);
    assert.equal(createdCanvases[0].width, 2048);
    assert.equal(wideTex.anisotropy, 2);

    // Non-identical vertical gradient stops (fixes same-color dead gradient)
    assert.ok(gradientStops[0].length >= 2);
    assert.notEqual(gradientStops[0][0][1], gradientStops[0][gradientStops[0].length - 1][1]);

    // NaN / undefined maxAnisotropy safely falls back to OSM_SIGN_TEXTURE_ANISOTROPY (4)
    const nanTex = createOsmSignCanvasTexture(THREE, '茶颜悦色', null, 3.6, 1.0, Number.NaN);
    assert.ok(nanTex instanceof THREE.CanvasTexture);
    assert.equal(nanTex.anisotropy, OSM_SIGN_TEXTURE_ANISOTROPY);
    assert.equal(Number.isNaN(nanTex.anisotropy), false);

    // Clamps high maxAnisotropy to OSM_SIGN_TEXTURE_ANISOTROPY (4) and low to 1
    const highTex = createOsmSignCanvasTexture(THREE, '文和友', null, 3.6, 1.0, 16);
    const lowTex = createOsmSignCanvasTexture(THREE, '火宫殿', null, 3.6, 1.0, 0);
    assert.equal(highTex.anisotropy, OSM_SIGN_TEXTURE_ANISOTROPY);
    assert.equal(lowTex.anisotropy, 1);

    wideTex.dispose();
    nanTex.dispose();
    highTex.dispose();
    lowTex.dispose();
  } finally {
    if (prevDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
    }
  }
});
