import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHANGSHA_PUBLIC_DESIGN_KITS,
  CHANGSHA_PUBLIC_DESIGN_KIT_IDS,
  PUBLIC_DESIGN_PROVENANCE,
  PUBLIC_DESIGN_WEATHERS,
  evaluatePublicDesignSite,
} from '../src/changsha-public-design.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = path.resolve(__dirname, '../src/changsha-public-design.mjs');

const EXPECTED_KIT_IDS = [
  'xiangjiang-waterfront-balcony',
  'metro-exit-civic-plaza',
  'wuyi-underground-passage',
  'pedestrian-overpass-changsha',
  'changsha-pocket-park',
  'community-fitness-corner',
  'civic-restroom-wayfinding',
  'smart-sorting-kiosk',
];

function assertDeepFrozen(obj, label = 'root') {
  assert.ok(Object.isFrozen(obj), `${label} must be frozen`);
  for (const [key, value] of Object.entries(obj)) {
    if (value && typeof value === 'object') {
      assertDeepFrozen(value, `${label}.${key}`);
    }
  }
}

test('CHANGSHA_PUBLIC_DESIGN_KITS exposes all 8 Changsha public design modules and is deeply frozen', () => {
  assert.equal(PUBLIC_DESIGN_PROVENANCE, 'changsha-civic-design-standard');
  assert.deepEqual([...CHANGSHA_PUBLIC_DESIGN_KIT_IDS].sort(), [...EXPECTED_KIT_IDS].sort());
  assert.equal(Object.keys(CHANGSHA_PUBLIC_DESIGN_KITS).length, 8);
  assertDeepFrozen(CHANGSHA_PUBLIC_DESIGN_KITS, 'CHANGSHA_PUBLIC_DESIGN_KITS');
  assert.ok(Object.isFrozen(CHANGSHA_PUBLIC_DESIGN_KIT_IDS));
  assert.ok(Object.isFrozen(PUBLIC_DESIGN_WEATHERS));

  assert.throws(() => {
    CHANGSHA_PUBLIC_DESIGN_KITS['xiangjiang-waterfront-balcony'].pointLightCount = 1;
  }, TypeError);
  assert.throws(() => {
    CHANGSHA_PUBLIC_DESIGN_KITS['smart-sorting-kiosk'].blueprintParts.push({});
  }, TypeError);
});

test('honest engineering contract & product redlines: provenance, 0 PointLight, 0 RAF, no fake GPS or tourist/tutorial copy', () => {
  const sourceText = fs.readFileSync(SOURCE_PATH, 'utf8');

  assert.equal(sourceText.includes('PointLight'), false, 'must not contain PointLight');
  assert.equal(sourceText.includes('requestAnimationFrame'), false, 'must not contain requestAnimationFrame');

  // Ensure no unsurveyed Changsha GPS coordinate literals (28.xx / 112.xx)
  assert.equal(/\b28\.\d{3,}\b/.test(sourceText), false, 'must not fabricate latitude coordinates');
  assert.equal(/\b112\.\d{3,}\b/.test(sourceText), false, 'must not fabricate longitude coordinates');

  // Product constitution redline: no tourist check-in / postcard / stamp / tutorial wording
  const forbiddenTerms = ['打卡', '明信片', '印章', '游客', '摆拍', '新手教程', '签到', '体力'];
  for (const term of forbiddenTerms) {
    assert.equal(sourceText.includes(term), false, `must not include forbidden term: ${term}`);
  }

  for (const kitId of EXPECTED_KIT_IDS) {
    const kit = CHANGSHA_PUBLIC_DESIGN_KITS[kitId];
    assert.equal(kit.id, kitId);
    assert.equal(kit.provenance, 'changsha-civic-design-standard');
    assert.equal(kit.estimated, true);
    assert.equal(kit.pointLightCount, 0);
    assert.equal(kit.nightLighting.strategy, 'emissive-only');
    assert.ok(kit.drawCallBudget.maxInstancedBatches >= 2 && kit.drawCallBudget.maxInstancedBatches <= 5);
    assert.ok(kit.blueprintParts.length >= 7, `${kitId} must have detailed multi-part blueprint`);
  }
});

test('each of the 8 kits contains its signature Changsha civic design elements', () => {
  const partIdsOf = (kitId) => new Set(CHANGSHA_PUBLIC_DESIGN_KITS[kitId].blueprintParts.map((p) => p.id));

  // 1. Xiangjiang waterfront balcony
  const xj = partIdsOf('xiangjiang-waterfront-balcony');
  assert.ok(xj.has('cantilever-deck') && xj.has('granite-balustrade-front') && xj.has('flood-level-gauge'));
  assert.ok(xj.has('night-run-track') && xj.has('night-run-lane-line') && xj.has('waterfront-bench-west'));

  // 2. Metro exit civic plaza
  const metro = partIdsOf('metro-exit-civic-plaza');
  assert.ok(metro.has('metro-glass-canopy') && metro.has('accessible-elevator-shaft'));
  assert.ok(metro.has('bike-corral-frame') && metro.has('tactile-guide-path'));

  // 3. Wuyi underground passage
  const wuyi = partIdsOf('wuyi-underground-passage');
  assert.ok(wuyi.has('passage-well-parapet') && wuyi.has('escalator-rain-canopy') && wuyi.has('bidirectional-wayfinding-lightbox'));

  // 4. Pedestrian overpass Changsha
  const overpass = partIdsOf('pedestrian-overpass-changsha');
  assert.ok(overpass.has('antislip-bridge-deck') && overpass.has('overpass-elevator-shaft') && overpass.has('accessible-ramp-run'));
  assert.ok(overpass.has('planter-box-guardrail-north') && overpass.has('planter-box-guardrail-south'));

  // 5. Changsha pocket park
  const park = partIdsOf('changsha-pocket-park');
  assert.ok(park.has('camphor-tree-planter') && park.has('stone-table') && park.has('shade-pergola-roof') && park.has('community-noticeboard'));

  // 6. Community fitness corner
  const fitness = partIdsOf('community-fitness-corner');
  assert.ok(fitness.has('epdm-safety-mat') && fitness.has('air-walker-unit') && fitness.has('horizontal-bar-unit') && fitness.has('taiji-wheel-unit'));

  // 7. Civic restroom wayfinding
  const restroom = partIdsOf('civic-restroom-wayfinding');
  assert.ok(restroom.has('third-restroom-bay') && restroom.has('accessible-entry-ramp') && restroom.has('restroom-wayfinding-sign') && restroom.has('restroom-night-beacon'));
  assert.equal(CHANGSHA_PUBLIC_DESIGN_KITS['civic-restroom-wayfinding'].accessibility.thirdRestroom, true);

  // 8. Smart sorting kiosk
  const kiosk = partIdsOf('smart-sorting-kiosk');
  assert.ok(kiosk.has('bin-kitchen') && kiosk.has('bin-recyclable') && kiosk.has('bin-hazardous') && kiosk.has('bin-other'));
  assert.ok(kiosk.has('sorting-kiosk-canopy') && kiosk.has('handwash-sink-station'));
});

test('evaluatePublicDesignSite enforces strict non-overflowing part bounds & finite clamping across footprints', () => {
  const footprints = [
    { footprintWidthM: 12, footprintDepthM: 8 },
    { footprintWidthM: 4, footprintDepthM: 3 },
    { footprintWidthM: 2.0, footprintDepthM: 2.0 },
    { footprintWidthM: 0.2, footprintDepthM: 0.5 }, // clamped to 2.0 x 2.0
    { footprintWidthM: 150, footprintDepthM: 120 }, // clamped to 80 x 60
    { footprintWidthM: NaN, footprintDepthM: -10 }, // fallback to 12 x 8
  ];

  for (const kitId of EXPECTED_KIT_IDS) {
    for (const fp of footprints) {
      const site = evaluatePublicDesignSite({
        kitId,
        hour: 19.05,
        weather: 'clear',
        ...fp,
      });

      assert.ok(site, `expected result for ${kitId}`);
      assert.equal(site.provenance, 'changsha-civic-design-standard');
      assert.equal(site.pointLightCount, 0);
      assert.ok(Number.isFinite(site.footprint.widthM) && site.footprint.widthM >= 2 && site.footprint.widthM <= 80);
      assert.ok(Number.isFinite(site.footprint.depthM) && site.footprint.depthM >= 2 && site.footprint.depthM <= 60);

      const halfW = site.footprint.widthM * 0.5;
      const halfD = site.footprint.depthM * 0.5;

      assert.ok(site.parts.length > 0);
      assert.ok(
        site.drawCallSummary.instancedBatchCount <= site.drawCallSummary.maxInstancedBatches,
        `${kitId} exceeded DrawCall budget`
      );

      for (const part of site.parts) {
        assert.ok(part.position.every(Number.isFinite), `${kitId}.${part.id} position must be finite`);
        assert.ok(part.size.every((v) => Number.isFinite(v) && v > 0), `${kitId}.${part.id} size must be > 0`);
        assert.ok(Number.isFinite(part.emissiveIntensity) && part.emissiveIntensity >= 0 && part.emissiveIntensity <= 1);

        const { minX, maxX, minY, maxY, minZ, maxZ } = part.bounds;
        assert.ok(minX >= -halfW - 1e-3, `${kitId}.${part.id} minX ${minX} < -${halfW}`);
        assert.ok(maxX <= halfW + 1e-3, `${kitId}.${part.id} maxX ${maxX} > ${halfW}`);
        assert.ok(minZ >= -halfD - 1e-3, `${kitId}.${part.id} minZ ${minZ} < -${halfD}`);
        assert.ok(maxZ <= halfD + 1e-3, `${kitId}.${part.id} maxZ ${maxZ} > ${halfD}`);
        assert.ok(minY >= -1e-6 && maxY > minY, `${kitId}.${part.id} invalid Y bounds`);
      }
    }
  }
});

test('nocturnal emissive curve: 0 in daytime, soft blue-hour glow at 19.05h, full soft night glow, attenuated in rain/fog', () => {
  for (const kitId of EXPECTED_KIT_IDS) {
    const noon = evaluatePublicDesignSite({ kitId, hour: 12, weather: 'clear' });
    const dayEdge = evaluatePublicDesignSite({ kitId, hour: 18.0, weather: 'clear' });
    const blueHour = evaluatePublicDesignSite({ kitId, hour: 19.05, weather: 'clear' });
    const nightClear = evaluatePublicDesignSite({ kitId, hour: 21.5, weather: 'clear' });
    const midnight = evaluatePublicDesignSite({ kitId, hour: 0.5, weather: 'clear' });
    const dawn = evaluatePublicDesignSite({ kitId, hour: 5.8, weather: 'clear' });
    const nightRain = evaluatePublicDesignSite({ kitId, hour: 21.5, weather: 'rain' });
    const nightHeavyRain = evaluatePublicDesignSite({ kitId, hour: 21.5, weather: 'heavy-rain' });
    const nightFog = evaluatePublicDesignSite({ kitId, hour: 21.5, weather: 'fog' });
    const blueHourFog = evaluatePublicDesignSite({ kitId, hour: 19.05, weather: 'fog' });

    // Daytime strictly zero
    assert.equal(noon.lightingPhase, 'day');
    assert.equal(noon.emissiveIntensity, 0);
    assert.ok(noon.parts.every((p) => p.emissiveIntensity === 0));
    assert.equal(dayEdge.emissiveIntensity, 0);

    // 19.05h blue hour softly lit (< full night, > 0)
    assert.equal(blueHour.lightingPhase, 'blue-hour');
    assert.ok(blueHour.emissiveIntensity > 0, `${kitId} must glow at 19.05h`);
    assert.ok(blueHour.emissiveIntensity < nightClear.emissiveIntensity, `${kitId} blue hour must be softer than full night`);

    // Full night soft glow (never harsh > 0.85)
    assert.equal(nightClear.lightingPhase, 'night');
    assert.equal(midnight.lightingPhase, 'night');
    assert.equal(nightClear.emissiveIntensity, midnight.emissiveIntensity);
    assert.ok(nightClear.emissiveIntensity > 0.3 && nightClear.emissiveIntensity <= 0.85);
    assert.ok(nightClear.parts.some((p) => p.emissiveIntensity > 0), `${kitId} must have at least one emissive part at night`);

    // Dawn softly tapers
    assert.equal(dawn.lightingPhase, 'dawn');
    assert.ok(dawn.emissiveIntensity > 0 && dawn.emissiveIntensity < nightClear.emissiveIntensity);

    // Rain & fog convergence (strictly attenuated)
    assert.ok(nightRain.emissiveIntensity < nightClear.emissiveIntensity, `${kitId} rain must attenuate night glow`);
    assert.ok(nightHeavyRain.emissiveIntensity < nightRain.emissiveIntensity, `${kitId} heavy-rain must attenuate further`);
    assert.ok(nightFog.emissiveIntensity < nightClear.emissiveIntensity, `${kitId} fog must attenuate night glow`);
    assert.ok(blueHourFog.emissiveIntensity < blueHour.emissiveIntensity, `${kitId} fog must attenuate blue-hour glow`);
  }
});

test('shelterCoverage and accessible indicators reflect real Changsha civic facility properties', () => {
  const waterfront = evaluatePublicDesignSite({ kitId: 'xiangjiang-waterfront-balcony', weather: 'rain' });
  const fitness = evaluatePublicDesignSite({ kitId: 'community-fitness-corner', weather: 'rain' });
  const park = evaluatePublicDesignSite({ kitId: 'changsha-pocket-park', weather: 'rain' });
  const metro = evaluatePublicDesignSite({ kitId: 'metro-exit-civic-plaza', weather: 'rain' });
  const wuyi = evaluatePublicDesignSite({ kitId: 'wuyi-underground-passage', weather: 'rain' });
  const restroom = evaluatePublicDesignSite({ kitId: 'civic-restroom-wayfinding', weather: 'rain' });
  const kiosk = evaluatePublicDesignSite({ kitId: 'smart-sorting-kiosk', weather: 'rain' });
  const kioskClear = evaluatePublicDesignSite({ kitId: 'smart-sorting-kiosk', weather: 'clear' });
  const kioskHeavyRain = evaluatePublicDesignSite({ kitId: 'smart-sorting-kiosk', weather: 'heavy-rain' });

  // Open-air kits have 0 shelter coverage
  assert.equal(waterfront.shelterCoverage, 0);
  assert.equal(fitness.shelterCoverage, 0);

  // Pergola pocket park provides partial shelter
  assert.ok(park.shelterCoverage > 0.15 && park.shelterCoverage < 0.55);

  // Canopied civic facilities provide substantial rain shelter
  for (const covered of [metro, wuyi, restroom, kiosk]) {
    assert.ok(covered.shelterCoverage >= 0.45 && covered.shelterCoverage <= 1, `${covered.kitId} should have high shelterCoverage`);
  }

  // Heavy rain reduces effective shelter coverage slightly due to wind-driven rain
  assert.ok(kioskHeavyRain.shelterCoverage < kiosk.shelterCoverage);
  assert.ok(kiosk.shelterCoverage < kioskClear.shelterCoverage);

  // Accessibility on standard vs cramped footprint
  assert.equal(metro.accessible, true);
  assert.equal(metro.accessibility.elevatorShaft, true);
  assert.equal(metro.accessibility.tactilePaving, true);

  assert.equal(restroom.accessible, true);
  assert.equal(restroom.accessibility.thirdRestroom, true);
  assert.ok(restroom.accessibility.rampSlopeMax <= 1 / 12 + 1e-3);

  const cramped = evaluatePublicDesignSite({
    kitId: 'metro-exit-civic-plaza',
    footprintWidthM: 2.0,
    footprintDepthM: 2.0,
  });
  assert.equal(cramped.accessible, false, '2m x 2m footprint should not be marked accessible');
});

test('defensive handling of malformed inputs, hour wrapping, and deterministic purity', () => {
  for (const bad of [null, undefined, 123, 'metro-exit-civic-plaza', {}, { kitId: '' }, { kitId: 'non-existent' }]) {
    assert.equal(evaluatePublicDesignSite(bad), null);
  }

  // Hour wrapping & malformed weather/hour fallback
  const wrappedNeg = evaluatePublicDesignSite({ kitId: 'wuyi-underground-passage', hour: -2.5, weather: 'UNKNOWN' });
  const wrappedPos = evaluatePublicDesignSite({ kitId: 'wuyi-underground-passage', hour: 21.5, weather: 'clear' });
  assert.deepEqual(wrappedNeg, wrappedPos);

  const nanHour = evaluatePublicDesignSite({ kitId: 'changsha-pocket-park', hour: NaN, weather: null });
  const defaultHour = evaluatePublicDesignSite({ kitId: 'changsha-pocket-park' });
  assert.deepEqual(nanHour, defaultHour);
  assert.equal(defaultHour.hour, 19);
  assert.equal(defaultHour.weather, 'clear');
  assert.equal(defaultHour.footprint.widthM, 12);
  assert.equal(defaultHour.footprint.depthM, 8);
});
