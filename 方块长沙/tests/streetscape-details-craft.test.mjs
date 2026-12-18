import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCityMaterialLibrary } from '../src/city-materials.mjs';
import {
  STREETSCAPE_LAMP_PALETTE,
  CAMPHOR_CANOPY_PALETTE,
  GROUND_PLANT_PALETTE,
  buildRefinedStreetlampBoxes,
  refineStreetlampAccents,
  buildCamphorCanopyVoxels,
  plantBoxes,
  createStreetscapeKit,
} from '../src/streetscape-details.mjs';

function srgbLuminance(hex) {
  const r = ((hex >> 16) & 0xff) / 255;
  const g = ((hex >> 8) & 0xff) / 255;
  const b = (hex & 0xff) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function countPointLights(root) {
  let count = 0;
  if (!root || typeof root.traverse !== 'function') return 0;
  root.traverse((obj) => {
    if (obj.isPointLight) count += 1;
  });
  return count;
}

function makePlazaRoadEntry() {
  return {
    key: 'wuyi_day_craft',
    originX: 0,
    originZ: 0,
    terrain: { size: 256 },
    group: new THREE.Group(),
    roads: [
      {
        id: 'wuyi-ave',
        sourceKey: 'way/wuyi-ave',
        name: '五一大道',
        kind: 'primary',
        width: 14,
        sourceLength: 200,
        stations: [0, 200],
        crossSection: {
          bands: [
            { role: 'carriageway', min: -7, max: 7, y: 0 },
            { role: 'sidewalk', side: 'right', min: 7, max: 10.5, y: 0.15 },
            { role: 'sidewalk', side: 'left', min: -10.5, max: -7, y: 0.15 },
          ],
        },
        points: [
          { x: 20, y: 10, z: 128 },
          { x: 220, y: 10, z: 128 },
        ],
      },
    ],
    buildings: [],
  };
}

test('streetscape-details craft: municipal streetlamps upgrade away from flat black T-poles', () => {
  // Palette must never be flat pure black and must separate lower/upper shaft, collar, and warm-white diffuser
  assert.equal(STREETSCAPE_LAMP_PALETTE.shaftLower, 0x303844);
  for (const [name, hex] of Object.entries(STREETSCAPE_LAMP_PALETTE)) {
    assert.ok(srgbLuminance(hex) >= 0.18, `lamp palette color ${name} (0x${hex.toString(16)}) must not be pitch black`);
  }
  assert.ok(
    srgbLuminance(STREETSCAPE_LAMP_PALETTE.shaftUpper) > srgbLuminance(STREETSCAPE_LAMP_PALETTE.shaftLower),
    'upper tapered shaft should read lighter than lower shaft'
  );
  assert.ok(
    srgbLuminance(STREETSCAPE_LAMP_PALETTE.collarMetal) > srgbLuminance(STREETSCAPE_LAMP_PALETTE.shaftUpper),
    'metallic collar/flange should provide clear tonal separation'
  );
  assert.ok(
    srgbLuminance(STREETSCAPE_LAMP_PALETTE.diffuserRim) > 0.85 &&
      srgbLuminance(STREETSCAPE_LAMP_PALETTE.diffuserLens) > 0.9,
    'luminaire diffuser rim and lens must read as soft warm-white'
  );

  // Null/invalid defense
  assert.deepEqual(buildRefinedStreetlampBoxes(null), []);
  assert.deepEqual(buildRefinedStreetlampBoxes({ kind: 'bench', x: 0, y: 0, z: 0 }), []);
  assert.deepEqual(buildRefinedStreetlampBoxes({ kind: 'streetlamp-primary', x: NaN, y: 0, z: 0 }), []);

  const prop = {
    kind: 'streetlamp-primary',
    x: 60,
    y: 10,
    z: 140,
    tx: 1,
    tz: 0,
    facing: [0, -1],
    height: 10,
  };
  const boxes = buildRefinedStreetlampBoxes(prop, 0, 0);
  assert.ok(boxes.length >= 12, `expected richly detailed municipal lamp assembly, got ${boxes.length} parts`);

  const byPart = new Map(boxes.map((b) => [b.lampPart, b]));
  assert.ok(byPart.has('plinth') && byPart.has('flange') && byPart.has('flange-collar'), 'must include stepped base flange');
  assert.ok(byPart.get('plinth').sx <= 0.28 && byPart.get('flange').sx < byPart.get('plinth').sx, 'base flange must step inward within 0.28m');

  const lowerShaft = byPart.get('shaft-lower');
  const upperShaft = byPart.get('shaft-upper');
  assert.ok(lowerShaft && upperShaft, 'must split shaft into tapered lower/upper stages');
  assert.ok(upperShaft.sx < lowerShaft.sx && lowerShaft.sx < 0.14, 'shaft must taper and be slimmer than legacy 0.14m block');

  const hood = byPart.get('hood');
  const rim = byPart.get('diffuser-rim');
  const lens = byPart.get('diffuser-lens');
  assert.ok(hood && rim && lens, 'must include luminaire hood, soft warm-white diffuser rim, and glowing lens');
  assert.ok(rim.glow > 0 && lens.glow > rim.glow, 'luminaire rim and lens should preserve layered night emissive glow');

  // refineStreetlampAccents replaces legacy 4-box T-pole cleanly
  const accents = [
    { x: 10, y: 10, z: 10, sx: 1, sy: 1, sz: 1, color: 0x8c5b34, glow: 0, signal: 0 },
    { x: 60, y: 10.13, z: 140, sx: 0.28, sy: 0.26, sz: 0.28, color: 0x96958b, glow: 0, signal: 0 },
    { x: 60, y: 15, z: 140, sx: 0.14, sy: 10, sz: 0.14, color: 0x354446, glow: 0, signal: 0 },
    { x: 60, y: 19.96, z: 140 - 1.65 * 0.5, sx: 0.08, sy: 0.08, sz: 1.73, color: 0x354446, glow: 0, signal: 0 },
    { x: 60, y: 19.88, z: 140 - 1.65, sx: 0.31, sy: 0.1, sz: 0.48, color: 0xffcf90, glow: 0.75, signal: 0 },
  ];
  const replaced = refineStreetlampAccents(accents, [prop], 0, 0, 1);
  assert.equal(replaced, 1);
  assert.equal(accents[0].color, 0x8c5b34, 'non-lamp accents before startIndex must remain untouched');
  assert.equal(accents.length, 1 + boxes.length, 'legacy 4-box lamp should be replaced by refined parts');
});

test('streetscape-details craft: camphor canopy produces rich multi-tier voxels within envelope', () => {
  assert.deepEqual(buildCamphorCanopyVoxels(null, 8, 4, 6, { x: 0, z: 0 }), []);
  assert.deepEqual(buildCamphorCanopyVoxels({ shape: 'camphor', yaw: 0, tint: 0.3 }, -1, 4, 6, { x: 0, z: 0 }), []);

  const crown = { x: 40, z: 50, base: 14.5, anchor: 16.0, top: 21.5 };
  const diameter = 8.4;
  const voxels = buildCamphorCanopyVoxels(
    { shape: 'camphor', yaw: 0.75, tint: 0.42 },
    diameter,
    crown.base,
    crown.top - crown.base,
    crown
  );

  assert.ok(voxels.length >= 12, `camphor canopy must have >= 12 layered voxels, got ${voxels.length}`);
  const tiers = new Set(voxels.map((v) => v.tier));
  assert.deepEqual(tiers, new Set(['understory', 'mid', 'upper', 'tip']), 'must contain all 4 canopy tiers');

  const uniqueYaws = new Set(voxels.map((v) => Number(v.ry.toFixed(3))));
  assert.ok(uniqueYaws.size >= 5, 'clusters should use staggered yaw offsets to break boxy silhouette');

  // Strict radial & vertical envelope compliance
  for (const v of voxels) {
    const radial = Math.hypot(v.x - crown.x, v.z - crown.z) + Math.hypot(v.sx, v.sz) * 0.5;
    assert.ok(radial <= diameter * 0.5 + 1e-6, `voxel radial extent ${radial} exceeds ${diameter * 0.5}`);
    assert.ok(v.y - v.sy * 0.5 >= crown.base - 1e-6, 'voxel bottom must stay >= crown base');
    assert.ok(v.y + v.sy * 0.5 <= crown.top + 1e-6, 'voxel top must stay <= crown top');
    assert.equal(v.crown, crown);
  }

  // Daytime tonal progression: understory shade < mid emerald < upper sunlit < warm-green tips
  const avgLum = (arr) => arr.reduce((sum, hex) => sum + srgbLuminance(hex), 0) / arr.length;
  const lumUnder = avgLum(CAMPHOR_CANOPY_PALETTE.understory);
  const lumMid = avgLum(CAMPHOR_CANOPY_PALETTE.mid);
  const lumUpper = avgLum(CAMPHOR_CANOPY_PALETTE.upper);
  const lumTip = avgLum(CAMPHOR_CANOPY_PALETTE.tip);
  assert.ok(lumUnder < lumMid && lumMid < lumUpper && lumUpper < lumTip, 'canopy luminance must progress from shade to sunlit tips');
});

test('streetscape-details craft: full chunk batch keeps metallic accent material, branched trunks, 0 PointLight and 0 rAF', () => {
  const materials = createCityMaterialLibrary();
  const kit = createStreetscapeKit({
    surfaces: { texture: () => null },
    createMaterial: materials.create,
  });
  const entry = makePlazaRoadEntry();

  try {
    const details = kit.buildChunkDetails(entry, {
      heightAt: () => 10,
      buildingsAt: () => false,
      waterAt: () => false,
    });

    assert.ok(details.counts.trees > 0, 'should populate street trees along Wuyi Ave');
    assert.ok(details.counts.drawCalls <= 7, `must keep zero added draw calls (<= 7), got ${details.counts.drawCalls}`);

    const accentMesh = details.group.getObjectByName('streetscape-accent');
    assert.ok(accentMesh && accentMesh.isInstancedMesh, 'must keep single instanced streetscape-accent batch');
    assert.equal(accentMesh.material.isMeshStandardMaterial, true, 'accent material should use PBR standard shading when supported');
    assert.ok(accentMesh.material.roughness >= 0.4 && accentMesh.material.roughness <= 0.75);
    assert.ok(accentMesh.material.metalness >= 0.15 && accentMesh.material.metalness <= 0.4);

    // Ensure at least one lamp was placed and refined without pitch-black instance colors
    const lampProps = details.eyeLevel.props.filter((p) => p.kind?.startsWith('streetlamp'));
    assert.ok(lampProps.length > 0, 'primary arterial should place municipal streetlamps');
    const c = new THREE.Color();
    let hasGraphiteGrey = false;
    let hasWarmDiffuser = false;
    for (let i = 0; i < accentMesh.count; i++) {
      accentMesh.getColorAt(i, c);
      const hex = c.getHex();
      if (hex === STREETSCAPE_LAMP_PALETTE.shaftLower || hex === STREETSCAPE_LAMP_PALETTE.shaftUpper) hasGraphiteGrey = true;
      if (hex === STREETSCAPE_LAMP_PALETTE.diffuserRim || hex === STREETSCAPE_LAMP_PALETTE.diffuserLens) hasWarmDiffuser = true;
    }
    assert.equal(hasGraphiteGrey, true, 'instanced accent batch must contain graphite-metallic grey lamp shafts');
    assert.equal(hasWarmDiffuser, true, 'instanced accent batch must contain soft warm-white lamp diffusers');

    // Trunk geometry should be a merged multi-bough skeleton in a single InstancedMesh
    const trunkMesh = details.group.getObjectByName('streetscape-trunk');
    const canopyMesh = details.group.getObjectByName('streetscape-canopy');
    assert.ok(trunkMesh && trunkMesh.isInstancedMesh && canopyMesh && canopyMesh.isInstancedMesh);
    assert.ok(trunkMesh.geometry.getAttribute('position').count >= 7 * 24, 'trunk should merge root flare, tapered stem & 4 boughs');
    assert.ok(canopyMesh.count >= details.counts.trees * 12, 'canopy should emit >= 12 layered leaf clusters per tree');

    // Hard redlines: 0 PointLight & 0 requestAnimationFrame
    assert.equal(countPointLights(details.group), 0, 'must create 0 PointLights');
    assert.equal(kit.evidence().pointLightCount, 0);

    const src = readFileSync(new URL('../src/streetscape-details.mjs', import.meta.url), 'utf8');
    assert.equal(/\brequestAnimationFrame\b/.test(src), false, 'streetscape-details.mjs must contain 0 requestAnimationFrame');
    assert.equal(/\bPointLight\b/.test(src), false, 'streetscape-details.mjs must contain 0 PointLight');
  } finally {
    for (const child of entry.group.children) {
      child.traverse?.((obj) => obj.geometry?.dispose?.());
    }
    kit.dispose();
    materials.dispose();
  }
});

test('streetscape-details craft: ground plants replace sparse brown sticks with plush lawn grass, holly shrubs, soft wildflowers and green reeds', () => {
  const isGreenDominant = (hex) => {
    const r = (hex >> 16) & 0xff;
    const g = (hex >> 8) & 0xff;
    const b = hex & 0xff;
    return g > r + 18 && g > b;
  };
  const avgLum = (arr) => arr.reduce((sum, hex) => sum + srgbLuminance(hex), 0) / arr.length;

  // Null / NaN defense
  assert.deepEqual(plantBoxes(null), []);
  assert.deepEqual(plantBoxes({ x: NaN, y: 10, z: 20, kind: 'grass' }), []);

  // Grass: 4-5 plush staggered low blades with olive base < emerald mid < warm-green tip
  const grass = plantBoxes({ x: 42.5, y: 10, z: 88.2, kind: 'grass' }, 0, 0);
  assert.ok(grass.length >= 4 && grass.length <= 5, `grass must be 4-5 boxes within instanced budget, got ${grass.length}`);
  assert.ok(new Set(grass.map((b) => Number(b.ry.toFixed(3)))).size >= 4, 'grass tufts must stagger yaw angles');
  for (const b of grass) {
    assert.equal(isGreenDominant(b.color), true, `grass color 0x${b.color.toString(16)} must be green-dominant, not brown`);
    assert.ok(b.sx >= 0.08 && b.sz >= 0.07, 'grass blades must be plush, not thin sticks');
    assert.ok(b.y + b.sy * 0.5 <= 10.30, 'lawn grass must stay low and hugging ground');
    assert.ok(b.wind[3] > 1, 'grass should sway gently in wind');
  }
  assert.ok(
    avgLum(GROUND_PLANT_PALETTE.grassBase) < avgLum(GROUND_PLANT_PALETTE.grassMid) &&
      avgLum(GROUND_PLANT_PALETTE.grassMid) < avgLum(GROUND_PLANT_PALETTE.grassTip),
    'grass luminance must progress from deep olive base -> emerald mid -> warm-green tip'
  );

  // Shrub: multi-tier Changsha holly hedge ball with shaded base to sunlit top
  const shrub = plantBoxes({ x: 51.3, y: 10, z: 94.7, kind: 'shrub' }, 0, 0);
  assert.ok(shrub.length >= 4 && shrub.length <= 5, `shrub must have 4-5 tiers within budget, got ${shrub.length}`);
  assert.ok(new Set(shrub.map((b) => Number(b.ry.toFixed(3)))).size >= 4, 'shrub layers must rotate to break boxy outline');
  for (const b of shrub) {
    assert.equal(isGreenDominant(b.color), true, `shrub color 0x${b.color.toString(16)} must be lush holly green`);
  }
  assert.ok(
    avgLum(GROUND_PLANT_PALETTE.shrubShade) < avgLum(GROUND_PLANT_PALETTE.shrubMid) &&
      avgLum(GROUND_PLANT_PALETTE.shrubMid) < avgLum(GROUND_PLANT_PALETTE.shrubSun) &&
      avgLum(GROUND_PLANT_PALETTE.shrubSun) < avgLum(GROUND_PLANT_PALETTE.shrubTip),
    'shrub luminance must step from shaded base to sunlit holly crown'
  );

  // Wildflower: leafy base + soft warm off-white / pale pink petals, no thin dead stalk
  const flower = plantBoxes({ x: 63.1, y: 10, z: 102.4, kind: 'wildflower' }, 0, 0);
  assert.ok(flower.length >= 4 && flower.length <= 5, `wildflower must fit within 5-box budget, got ${flower.length}`);
  const petals = flower.filter((b) => GROUND_PLANT_PALETTE.wildflowerPetal.includes(b.color));
  assert.equal(petals.length, 2, 'wildflower should have 2 restrained soft blossom clusters');
  for (const p of petals) {
    assert.ok(srgbLuminance(p.color) >= 0.80, `wildflower petal 0x${p.color.toString(16)} must be soft off-white / pale pink`);
  }
  const leaves = flower.filter((b) => !GROUND_PLANT_PALETTE.wildflowerPetal.includes(b.color));
  assert.ok(leaves.length >= 2 && leaves.every((b) => isGreenDominant(b.color) && b.sx >= 0.08), 'wildflower foliage must be plush green');

  // Reeds: natural blue-green waterside foliage, zero dead brown stakes (0x887653 etc.)
  const reeds = plantBoxes({ x: 74.8, y: 10, z: 112.9, kind: 'reeds' }, 0, 0);
  assert.ok(reeds.length >= 4 && reeds.length <= 5, `reeds must fit within 5-box budget, got ${reeds.length}`);
  for (const b of reeds) {
    assert.equal(isGreenDominant(b.color), true, `reeds color 0x${b.color.toString(16)} must be natural blue-green, not brown`);
    assert.notEqual(b.color, 0x887653, 'must remove legacy dead brown reed cap');
  }

  // Pebbles remain stationary
  const pebbles = plantBoxes({ x: 80.2, y: 10, z: 118.6, kind: 'pebbles' }, 0, 0);
  assert.equal(pebbles.length, 3);
  assert.ok(pebbles.every((b) => b.wind[3] === 1), 'pebbles must remain static in wind');

  // Integration: syncEcology batches refined ground plants into existing ecology InstancedMesh with 0 added draw calls & 0 PointLights
  const materials = createCityMaterialLibrary();
  const kit = createStreetscapeKit({
    surfaces: { texture: () => null },
    createMaterial: materials.create,
  });
  const entry = makePlazaRoadEntry();
  entry.areas = [
    {
      kind: 'grass',
      polygon: [
        [20, 20],
        [120, 20],
        [120, 100],
        [20, 100],
      ],
    },
  ];
  try {
    const details = kit.buildChunkDetails(entry, {
      heightAt: () => 10,
      buildingsAt: () => false,
      waterAt: () => false,
      greenAreas: entry.areas,
      naturalEcology: true,
    });
    entry.streetscape = details;
    kit.syncEcology([entry], {
      quality: 'high',
      cameraWorld: { x: 70, y: 14, z: 60 },
      enabled: true,
    });
    assert.ok(details.ecology.mesh && details.ecology.mesh.isInstancedMesh, 'must reuse single streetscape-ecology InstancedMesh');
    assert.ok(details.ecology.plantCount > 0, 'syncEcology should populate refined lawn plants');
    assert.equal(kit.evidence().ecology.drawCalls, 1, 'ecology must stay within 1 instanced draw call');
    assert.equal(countPointLights(details.group), 0, 'must keep 0 PointLights');
  } finally {
    for (const child of entry.group.children) {
      child.traverse?.((obj) => obj.geometry?.dispose?.());
    }
    kit.dispose();
    materials.dispose();
  }
});
