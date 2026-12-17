import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  NIGHT_CITY_TONE_TARGETS,
  NIGHT_BUILDING_FAMILIES,
  NIGHT_QUALITY_TIERS,
  NIGHT_WEATHER_MODES,
  GLSL_RESERVED_KEYWORDS,
  resolveNightFactor,
  computeNightSkyAmbient,
  sampleBuildingWindowProfile,
  sampleWindowCell,
  findReservedGLSLWords,
  buildNightWindowLightingGLSL,
} from '../src/night-city-atmosphere.mjs';

test('daytime produces zero night-atmosphere pollution and twilight transitions smoothly', () => {
  for (const daytime of ['day', 'morning', 8, 10.5, 12, 14.25, 16.75]) {
    const ambient = computeNightSkyAmbient(daytime, 'rain', 'high');
    assert.equal(ambient.nightFactor, 0, `expected nightFactor=0 at ${daytime}`);
    assert.equal(ambient.hemisphere.intensity, 0);
    assert.deepEqual(ambient.hemisphere.effectiveSkyLinear, [0, 0, 0]);
    assert.deepEqual(ambient.hemisphere.effectiveGroundLinear, [0, 0, 0]);
    assert.equal(ambient.ambientLift.shadowFillLinear, 0);
    assert.equal(ambient.ambientLift.streetReadabilityBoost, 0);
    assert.equal(ambient.ambientLift.neonBounceStrength, 0);
    assert.equal(ambient.fogScattering.density, 0);
    assert.equal(ambient.fogScattering.inscatterStrength, 0);
  }

  // Dusk ramp from 16.75 to 19.5 must be strictly monotonic from 0 to 1.
  let previous = -1;
  for (let h = 16.75; h <= 19.5 + 1e-9; h += 0.25) {
    const weight = resolveNightFactor(h);
    assert.ok(weight >= previous, `dusk should be monotonic at hour ${h}`);
    assert.ok(weight >= 0 && weight <= 1);
    previous = weight;
  }
  assert.equal(resolveNightFactor(16.75), 0);
  assert.equal(resolveNightFactor(19.5), 1);

  // Dawn ramp from 4.75 to 7.5 must be strictly monotonic from 1 to 0.
  let dawnPrev = 2;
  for (let h = 4.75; h <= 7.5 + 1e-9; h += 0.25) {
    const weight = resolveNightFactor(h);
    assert.ok(weight <= dawnPrev, `dawn should decrease monotonically at hour ${h}`);
    dawnPrev = weight;
  }
  assert.equal(resolveNightFactor(4.75), 1);
  assert.equal(resolveNightFactor(7.5), 0);

  // Accepts sampleTimeOfDay-like object inputs.
  const fromSample = computeNightSkyAmbient({ hour: 22.5, time: 'night' }, 'clear', 'medium');
  assert.equal(fromSample.nightFactor, 1);
  assert.equal(fromSample.hour, 22.5);
});

test('night sky ambient meets C2 dark/midtone target contracts across weather and quality tiers', () => {
  assert.equal(NIGHT_CITY_TONE_TARGETS.darkToneMax, 0.40);
  assert.equal(NIGHT_CITY_TONE_TARGETS.midToneMin, 0.45);

  for (const weather of NIGHT_WEATHER_MODES) {
    for (const tier of NIGHT_QUALITY_TIERS) {
      const ambient = computeNightSkyAmbient('night', weather, tier);
      assert.equal(ambient.nightFactor, 1);
      assert.equal(ambient.targets.darkToneMax, 0.40);
      assert.equal(ambient.targets.midToneMin, 0.45);

      // Cool-blue upper sky must dominate blue channel; purple-cyan ground bounce keeps contrast.
      const [sr, sg, sb] = ambient.hemisphere.skyColorLinear;
      const [gr, gg, gb] = ambient.hemisphere.groundColorLinear;
      assert.ok(sb > sg && sb > sr, `${weather}/${tier} sky should be cool-blue`);
      assert.ok(gb > gr && gb > gg, `${weather}/${tier} ground bounce should carry cool cyan/violet`);
      assert.ok(ambient.hemisphere.contrastRatio > 1.15 && ambient.hemisphere.contrastRatio < 2.6,
        `${weather}/${tier} hemisphere contrast should stay sculpted, not flat`);

      // Linear lift and pre-tonemapping tone ratios must satisfy B4 -> C2 contract.
      assert.ok(ambient.ambientLift.shadowFillLinear >= NIGHT_CITY_TONE_TARGETS.shadowFloorLinear);
      assert.ok(ambient.toneMappingPreLinear.estimatedDarkToneRatio <= NIGHT_CITY_TONE_TARGETS.darkToneMax,
        `${weather}/${tier} dark tone ratio ${ambient.toneMappingPreLinear.estimatedDarkToneRatio} > 0.40`);
      assert.ok(ambient.toneMappingPreLinear.estimatedMidToneRatio >= NIGHT_CITY_TONE_TARGETS.midToneMin,
        `${weather}/${tier} mid tone ratio ${ambient.toneMappingPreLinear.estimatedMidToneRatio} < 0.45`);
      assert.ok(ambient.fogScattering.density > 0);
      assert.ok(ambient.fogScattering.heightFalloff > 0);
    }
  }

  // Rain night should carry stronger low-altitude mist scattering and neon bounce than clear night.
  const clearNight = computeNightSkyAmbient('night', 'clear', 'high');
  const rainNight = computeNightSkyAmbient('night', 'rain', 'high');
  assert.ok(rainNight.fogScattering.density > clearNight.fogScattering.density);
  assert.ok(rainNight.fogScattering.inscatterStrength > clearNight.fogScattering.inscatterStrength);
  assert.ok(rainNight.ambientLift.neonBounceStrength > clearNight.ambientLift.neonBounceStrength);
  assert.ok(rainNight.hemisphere.intensity > clearNight.hemisphere.intensity);
});

test('sampleBuildingWindowProfile enforces deterministic family lighting rates and color temperature mix', () => {
  assert.deepEqual(NIGHT_BUILDING_FAMILIES, ['residential', 'office', 'commercial', 'hotel']);

  // Determinism check.
  const a = sampleBuildingWindowProfile('wuyi-tower-042', 'office');
  const b = sampleBuildingWindowProfile('wuyi-tower-042', 'office');
  assert.deepEqual(a, b);

  const count = 120;
  for (const family of NIGHT_BUILDING_FAMILIES) {
    let coolSum = 0;
    let warmSum = 0;
    let cyanSum = 0;

    for (let i = 0; i < count; i++) {
      const profile = sampleBuildingWindowProfile(`bldg-${family}-${i}`, family);
      assert.equal(profile.family, family);

      const mixTotal = profile.colorMix.coolWhite + profile.colorMix.warmYellow + profile.colorMix.paleCyan;
      assert.ok(Math.abs(mixTotal - 1) <= 1e-3, `${family} colorMix must sum to 1, got ${mixTotal}`);

      coolSum += profile.colorMix.coolWhite;
      warmSum += profile.colorMix.warmYellow;
      cyanSum += profile.colorMix.paleCyan;

      if (family === 'office') {
        assert.ok(profile.litRate >= 0.45 && profile.litRate <= 0.65, `office litRate out of range: ${profile.litRate}`);
      } else if (family === 'commercial') {
        assert.ok(profile.groundFloorLitRate >= 0.80, `commercial groundFloorLitRate < 0.80: ${profile.groundFloorLitRate}`);
        assert.ok(profile.litRate >= 0.55 && profile.litRate <= 0.80);
      } else if (family === 'residential') {
        assert.ok(profile.litRate >= 0.30 && profile.litRate <= 0.50, `residential litRate out of range: ${profile.litRate}`);
      } else if (family === 'hotel') {
        assert.ok(profile.litRate >= 0.42 && profile.litRate <= 0.64, `hotel litRate out of range: ${profile.litRate}`);
        assert.ok(profile.groundFloorLitRate >= 0.78);
      }

      assert.ok(profile.roomDepth.attenuation > 0 && profile.roomDepth.attenuation < 0.8);
      assert.ok(profile.curtain.coverage > 0 && profile.curtain.coverage < 0.7);
      assert.ok(profile.curtain.translucency > 0 && profile.curtain.translucency < 0.7);
      assert.ok(profile.neonSpill.receptivity > 0 && profile.neonSpill.receptivity <= 1);
    }

    const avgCool = coolSum / count;
    const avgWarm = warmSum / count;
    const avgCyan = cyanSum / count;
    if (family === 'office') {
      assert.ok(avgCool + avgCyan > avgWarm, 'office windows should skew cool-white / pale-cyan');
    } else if (family === 'residential') {
      assert.ok(avgWarm > avgCool + avgCyan, 'residential windows should skew warm-yellow');
    }
  }

  // Empirical cell sampling aligns with configured occupancy and exercises depth/curtain variation.
  const officeProfile = sampleBuildingWindowProfile('ifs-changsha-north', 'office');
  let litCount = 0;
  let curtainCount = 0;
  const totalUpper = 20 * 25;
  for (let f = 1; f <= 20; f++) {
    for (let bay = 0; bay < 25; bay++) {
      const cell = sampleWindowCell(officeProfile, f, bay);
      if (cell.lit) litCount++;
      if (cell.curtainBlocked) curtainCount++;
    }
  }
  const empiricalRate = litCount / totalUpper;
  assert.ok(Math.abs(empiricalRate - officeProfile.upperFloorLitRate) < 0.08,
    `empirical lit rate ${empiricalRate} diverged from ${officeProfile.upperFloorLitRate}`);
  assert.ok(curtainCount > 0 && curtainCount < totalUpper);
});

test('buildNightWindowLightingGLSL emits valid helpers free of GLSL reserved keywords', () => {
  const glsl = buildNightWindowLightingGLSL();
  assert.equal(glsl.version, 1);
  assert.ok(glsl.code.includes('ncEvalNightWindowLighting'));
  assert.ok(glsl.code.includes('ncEvalNeonWallSpill'));
  assert.ok(glsl.code.includes('ncEvalNightHemisphereAmbient'));
  assert.ok(glsl.code.includes('ncApplyNightLowFog'));
  assert.ok(glsl.code.includes('uNightFactor'));

  // Reserved-word guard: must report zero hits on generated shader code.
  assert.ok(GLSL_RESERVED_KEYWORDS.includes('patch'));
  assert.deepEqual(findReservedGLSLWords(glsl.code), []);

  // Sanity check that the guard catches reserved identifiers like patch / sample / filter.
  assert.deepEqual(
    findReservedGLSLWords('float patch = 1.0; vec3 sample = vec3(0.0); // filter in comment ignored'),
    ['patch', 'sample'],
  );

  // Custom prefix and uniform toggle work cleanly and stay reserved-word-free.
  const custom = buildNightWindowLightingGLSL({ prefix: 'csNight', includeUniforms: false });
  assert.equal(custom.code.includes('uniform float uNightFactor'), false);
  assert.ok(custom.code.includes('csNightEvalNightWindowLighting'));
  assert.ok(custom.code.includes('csNightEvalNeonWallSpill'));
  assert.deepEqual(findReservedGLSLWords(custom.code), []);
});

test('CPU sampleWindowCell matches GLSL equivalent hash, lit state, and color temperature 100% across 400 windows in 4 building families', () => {
  const glsl = buildNightWindowLightingGLSL();

  // Verify the emitted GLSL contains the exact hash & roll offsets being mirrored below.
  assert.ok(glsl.windowLightingGLSL.includes('float seedTerm = seedVal * 0.0173;'));
  assert.ok(glsl.windowLightingGLSL.includes('vec3 p3 = fract(vec3(cell.xyx) * 0.1031 + seedTerm);'));
  assert.ok(glsl.windowLightingGLSL.includes('p3 += dot(p3, p3.yzx + 33.33);'));
  assert.ok(glsl.windowLightingGLSL.includes('return fract((p3.x + p3.y) * p3.z);'));
  assert.ok(glsl.windowLightingGLSL.includes('float litRoll = ncHash21(cellIndex + vec2(3.1, 7.7), buildingSeed);'));
  assert.ok(glsl.windowLightingGLSL.includes('float litMask = 1.0 - step(activeRate, litRoll);'));
  assert.ok(glsl.windowLightingGLSL.includes('float toneRoll = ncHash21(cellIndex + vec2(19.3, 5.9), buildingSeed + 1.37);'));
  assert.ok(glsl.windowLightingGLSL.includes('float depthRoll = ncHash21(cellIndex + vec2(41.7, 11.3), buildingSeed + 2.91);'));
  assert.ok(glsl.windowLightingGLSL.includes('float curtainRoll = ncHash21(cellIndex + vec2(67.1, 29.5), buildingSeed + 4.53);'));

  // Independent float32 translation of the GLSL shader functions (ncHash21 + ncEvalNightWindowLighting).
  const f32 = Math.fround;
  const glslFract = v => {
    const fv = f32(v);
    return f32(fv - Math.floor(fv));
  };
  const glslStep = (edge, x) => (f32(x) < f32(edge) ? 0.0 : 1.0);
  const glslHash21 = (cellX, cellY, seedVal) => {
    const seedTerm = f32(f32(seedVal) * f32(0.0173));
    let px = glslFract(f32(f32(f32(cellX) * f32(0.1031)) + seedTerm));
    let py = glslFract(f32(f32(f32(cellY) * f32(0.1031)) + seedTerm));
    let pz = glslFract(f32(f32(f32(cellX) * f32(0.1031)) + seedTerm));
    const d = f32(
      f32(f32(px * f32(py + f32(33.33))) + f32(py * f32(pz + f32(33.33)))) +
      f32(pz * f32(px + f32(33.33))),
    );
    px = f32(px + d);
    py = f32(py + d);
    pz = f32(pz + d);
    return glslFract(f32(f32(px + py) * pz));
  };

  let totalChecked = 0;
  let litMatches = 0;
  let toneMatches = 0;

  for (const family of NIGHT_BUILDING_FAMILIES) {
    const profile = sampleBuildingWindowProfile(`parity-${family}-tower`, family);
    const buildingSeed = f32(profile.seedNormalized);
    const upperRate = f32(profile.upperFloorLitRate);
    const groundRate = f32(profile.groundFloorLitRate);
    const coolShare = f32(profile.colorMix.coolWhite);
    const cyanShare = f32(profile.colorMix.paleCyan);
    const curtainCoverage = f32(profile.curtain.coverage);

    for (let floor = 0; floor < 10; floor++) {
      for (let bay = 0; bay < 10; bay++) {
        const cpuCell = sampleWindowCell(profile, floor, bay);

        // Mirror GLSL ncEvalNightWindowLighting with gridUv = (bay + 0.5, floor + 0.5) => cellIndex = (bay, floor).
        const isGround = glslStep(floor, 0.5);
        const activeRate = isGround > 0.5 ? groundRate : upperRate;
        const litRoll = glslHash21(f32(bay + f32(3.1)), f32(floor + f32(7.7)), buildingSeed);
        const glslLit = (1.0 - glslStep(activeRate, litRoll)) > 0.5;

        const toneRoll = glslHash21(f32(bay + f32(19.3)), f32(floor + f32(5.9)), f32(buildingSeed + f32(1.37)));
        let glslTone = 'warmYellow';
        if (toneRoll < coolShare) glslTone = 'coolWhite';
        else if (toneRoll < f32(coolShare + cyanShare)) glslTone = 'paleCyan';

        const depthRoll = glslHash21(f32(bay + f32(41.7)), f32(floor + f32(11.3)), f32(buildingSeed + f32(2.91)));
        const curtainRoll = glslHash21(f32(bay + f32(67.1)), f32(floor + f32(29.5)), f32(buildingSeed + f32(4.53)));
        const glslCurtainBlocked = curtainRoll < curtainCoverage;

        totalChecked++;
        if (cpuCell.lit === glslLit) litMatches++;
        if (cpuCell.tone === glslTone) toneMatches++;

        assert.equal(cpuCell.lit, glslLit, `lit mismatch at ${family} floor=${floor} bay=${bay}`);
        assert.equal(cpuCell.tone, glslTone, `tone mismatch at ${family} floor=${floor} bay=${bay}`);
        assert.equal(cpuCell.depth, Math.round(depthRoll * 1e4) / 1e4, `depth mismatch at ${family} floor=${floor} bay=${bay}`);
        assert.equal(cpuCell.curtainBlocked, glslCurtainBlocked, `curtain mismatch at ${family} floor=${floor} bay=${bay}`);
      }
    }
  }

  assert.equal(totalChecked, 400);
  assert.equal(litMatches, 400);
  assert.equal(toneMatches, 400);
});

test('night-city-atmosphere.mjs adheres to PointLight = 0 and requestAnimationFrame = 0 redlines', async () => {
  const source = await readFile(new URL('../src/night-city-atmosphere.mjs', import.meta.url), 'utf8');
  const pointLightMatches = [...source.matchAll(/\bPointLight\b/g)];
  const rafMatches = [...source.matchAll(/\brequestAnimationFrame\b/g)];
  assert.equal(pointLightMatches.length, 0, 'PointLight count must be 0');
  assert.equal(rafMatches.length, 0, 'requestAnimationFrame count must be 0');
});
