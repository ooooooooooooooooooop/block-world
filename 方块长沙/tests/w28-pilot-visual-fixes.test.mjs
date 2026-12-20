import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBuriedBySlopeOrRoad, addEyeLevelStreetscape } from '../src/eye-level-streetscape.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

test('Wave 28: eye-level-streetscape anchors overhead lantern beams strictly below actual building.maxY / wallTopY', () => {
  const src = readFileSync(join(rootDir, 'src', 'eye-level-streetscape.mjs'), 'utf8');
  assert.match(src, /const wallTopY = Number\.isFinite\(building\.maxY\)/);
  assert.match(src, /if \(!\(wallTopY >= floor \+ 4\.15\)\) continue;/);
  assert.match(src, /building\.noStreetscape \|\| !\(building\.height >= 4\.3\)/);
});

test('Wave 28: building-facade + voxel-grammar suppress 1m voxel grid bevels over glass panes and historic facades', () => {
  const facade = readFileSync(join(rootDir, 'src', 'building-facade.mjs'), 'utf8');
  const voxel = readFileSync(join(rootDir, 'src', 'voxel-grammar.mjs'), 'utf8');
  assert.match(facade, /#define CITY_FACADE_VOXEL_MASK 1/);
  assert.match(facade, /float cityVoxelGridMask = vCityFacadeWall > 0\.5/);
  assert.match(voxel, /#ifdef CITY_FACADE_VOXEL_MASK[\s\S]*voxelBevel \*= cityVoxelGridMask;/);
});

test('Wave 28: styles.css renders #hud-balance #wallet-balance inline with currency symbol instead of empty circle', () => {
  const css = readFileSync(join(rootDir, 'styles.css'), 'utf8');
  assert.match(css, /#hud-balance::before\s*\{[\s\S]*?content:"¥";/);
  assert.match(css, /#hud-balance #wallet-balance\s*\{[\s\S]*?position:static;/);
});

test('WP-Taiping-Slope-Buried-Props-Fix: allows props on flat or gentle slopes (relief <= 0.12m)', () => {
  const gentleY = (px, pz) => 10 + (px - 20) * 0.03 + (pz - 10) * 0.02;
  const flatRoad = {
    id: 445814171,
    kind: 'pedestrian',
    name: '太平街',
    width: 6,
    points: [
      { x: 0, z: 10, y: 10.0 },
      { x: 40, z: 10, y: 10.05 },
    ],
  };
  assert.equal(
    isBuriedBySlopeOrRoad({
      x: 20,
      z: 13.8,
      heading: 0,
      width: 1.4,
      depth: 0.51,
      floor: gentleY(20, 13.8),
      sample: gentleY,
      heightAt: gentleY,
      roads: [flatRoad],
    }),
    false,
  );
});

test('WP-Taiping-Slope-Buried-Props-Fix: rejects props on 21% steep slope terrain (Xipailou grade)', () => {
  const slopeGrade = 2.95 / 14; // ~21.07%
  const steepHeightAt = (px) => 12 + (px - 10) * slopeGrade;
  assert.equal(
    isBuriedBySlopeOrRoad({
      x: 10,
      z: 10,
      tx: 1,
      tz: 0,
      width: 1.4,
      depth: 0.51,
      floor: steepHeightAt(10),
      sample: steepHeightAt,
      heightAt: steepHeightAt,
      roads: [],
    }),
    true,
  );
  // Even if surfaceAt/sample appears flat, steep underlying terrain heightAt rising > floor + 0.12m must be rejected
  assert.equal(
    isBuriedBySlopeOrRoad({
      x: 10,
      z: 10,
      tx: 1,
      tz: 0,
      width: 1.4,
      depth: 0.51,
      floor: 12,
      sample: () => 12,
      heightAt: steepHeightAt,
      roads: [],
    }),
    true,
  );
  // Non-finite corner sample must also be rejected
  assert.equal(
    isBuriedBySlopeOrRoad({
      x: 10,
      z: 10,
      tx: 1,
      tz: 0,
      width: 1.4,
      depth: 0.51,
      floor: 12,
      sample: (px) => (px > 10.5 ? NaN : 12),
      heightAt: () => 12,
      roads: [],
    }),
    true,
  );
});

test('WP-Taiping-Slope-Buried-Props-Fix: rejects props buried by adjacent uphill stone-slab road (> floor + 0.10m)', () => {
  // Prop rests on flat terrain at y = 10.0, while adjacent Xipailou uphill road slab rises to y = 10.15+ over prop footprint
  const uphillRoad = {
    id: 542992631,
    kind: 'pedestrian',
    name: '西牌楼',
    width: 4.0,
    points: [
      { x: 10, z: 12.2, y: 10.0 },
      { x: 24, z: 12.2, y: 12.95 },
    ],
  };
  assert.equal(
    isBuriedBySlopeOrRoad({
      x: 11.2,
      z: 10.0,
      tx: 1,
      tz: 0,
      width: 1.4,
      depth: 0.51,
      floor: 10.0,
      sample: () => 10.0,
      heightAt: () => 10.0,
      roads: [uphillRoad],
    }),
    true,
  );

  // Verify addEyeLevelStreetscape integration does not place buried props when covered by uphill road
  const taipingRoad = {
    id: 445814171,
    kind: 'pedestrian',
    name: '太平街',
    width: 5.0,
    points: [
      { x: 10, z: 30, y: 10.0 },
      { x: 70, z: 30, y: 10.0 },
    ],
  };
  const coveringUphill = {
    id: 542992631,
    kind: 'pedestrian',
    name: '西牌楼',
    width: 6.0,
    points: [
      { x: 10, z: 33.0, y: 10.4 },
      { x: 70, z: 33.0, y: 10.4 },
    ],
  };
  const makeEntry = (roads) => ({
    key: 'test_taiping_slope',
    originX: 0,
    originZ: 0,
    terrain: { size: 128 },
    roads,
    buildings: [],
    publicAreas: [],
    water: [],
  });
  const baseRes = addEyeLevelStreetscape(makeEntry([taipingRoad]), {
    accents: [],
    heightAt: () => 10.0,
    surfaceAt: () => 10.0,
    clear: () => true,
  });
  const coveredRes = addEyeLevelStreetscape(makeEntry([taipingRoad, coveringUphill]), {
    accents: [],
    heightAt: () => 10.0,
    surfaceAt: () => 10.0,
    clear: () => true,
  });
  const microKinds = new Set(['drainage-grate', 'manhole-cover', 'bus-bay-curb-mark', 'bollard', 'historic-bollard']);
  const isRoadsideProp = (p) => p.ground && p.z > 32.0 && p.road === 'way/445814171' && !microKinds.has(p.kind);
  const baseNorthProps = baseRes.props.filter(isRoadsideProp);
  const coveredNorthProps = coveredRes.props.filter(isRoadsideProp);
  assert.ok(baseNorthProps.length > 0, 'flat historic street should place roadside props on north verge');
  assert.equal(coveredNorthProps.length, 0, 'roadside props covered by adjacent +0.4m road slab should be rejected');
});

test('WP-Taiping-Slope-Buried-Props-Fix: does not falsely reject props under viaducts (roadY >= floor + 3.0m)', () => {
  const highRoadUnmarked = {
    id: 900001,
    kind: 'primary',
    name: '测试高架未标桥',
    width: 10,
    points: [
      { x: 0, z: 10, y: 13.0 },
      { x: 40, z: 10, y: 13.5 },
    ],
  };
  const viaductBridge = {
    id: 900002,
    kind: 'primary',
    name: '测试高架桥',
    bridge: true,
    elevationMode: 'elevated',
    width: 10,
    points: [
      { x: 0, z: 10, y: 14.0 },
      { x: 40, z: 10, y: 14.0 },
    ],
  };
  assert.equal(
    isBuriedBySlopeOrRoad({
      x: 20,
      z: 10,
      tx: 1,
      tz: 0,
      width: 1.4,
      depth: 0.51,
      floor: 10.0,
      sample: () => 10.0,
      heightAt: () => 10.0,
      roads: [highRoadUnmarked, viaductBridge],
    }),
    false,
  );
});
