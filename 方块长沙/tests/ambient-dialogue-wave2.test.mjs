import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
  AMBIENT_DECORATION_USER_DATA,
  LAMP_HDR_INTENSITY,
  createAmbientCityLifeLayer,
} from '../src/ambient-city-life.mjs';
import {
  LOCAL_AMBIENT_DIALOGUE_POOL,
  createDialoguePicker,
  pickLocalAmbientDialogue,
  representativeDialogue,
} from '../src/npc-dialogue.mjs';

function buildWave2TrafficScene() {
  const viewer = new THREE.Vector3(0, 18, 0);
  const bridgeLanes = [
    {
      id: 'xiangjiang-bridge-wave2',
      lanes: 4,
      laneWidth: 3.5,
      roadKind: 'bridge',
      points: [
        [520, 18, -320],
        [520, 18, 0],
        [520, 18, 320],
      ],
    },
  ];
  const roadPolylines = [
    {
      id: 'wuyi-main-wave2',
      lanes: 4,
      laneWidth: 3.4,
      roadKind: 'primary',
      points: [
        [680, 4, -260],
        [680, 4, 260],
      ],
    },
  ];
  const plazaZones = [
    {
      id: 'wuyi-sidewalk-wave2',
      kind: 'sidewalk',
      points: [
        [620, 4, -90],
        [620, 4, 90],
      ],
      width: 5.0,
      count: 28,
    },
    {
      id: 'wuyi-crosswalk-wave2',
      kind: 'crosswalk',
      points: [
        [640, 4, -10],
        [665, 4, -10],
      ],
      width: 4.5,
      count: 16,
    },
    {
      id: 'riverfront-plaza-wave2',
      kind: 'riverside',
      center: [560, 4, 40],
      radius: 26,
      count: 26,
    },
  ];
  return { viewer, bridgeLanes, roadPolylines, plazaZones };
}

test('vehicle archetypes bake differentiated taxi roof light-box and sedan sunroof/rails into one InstancedMesh', () => {
  const { viewer, bridgeLanes, roadPolylines, plazaZones } = buildWave2TrafficScene();
  const layer = createAmbientCityLifeLayer({
    bridgeLanes,
    roadPolylines,
    plazaZones,
    qualityTier: 'high',
    deterministicSeed: 20261217,
  });

  try {
    const frame = layer.update(0, { cameraPosition: viewer, hour: 12 });
    assert.ok(frame.vehicleDrawCalls <= 1);
    assert.ok(frame.crowdDrawCalls <= 1);
    assert.ok(frame.drawCalls <= 2);

    const geom = layer.vehicleMesh.geometry;
    const busPos = geom.getAttribute('variantPos0');
    const taxiPos = geom.getAttribute('variantPos1');
    const sedanPos = geom.getAttribute('variantPos2');
    assert.ok(busPos && taxiPos && sedanPos, 'All 3 vehicle archetype attributes must exist');

    // Bus: LED sign (emissiveTag=1) high on front roof (y > 2.5)
    let busSignVerts = 0;
    for (let i = 0; i < busPos.count; i++) {
      if (busPos.getW(i) === 1 && busPos.getY(i) > 2.5) busSignVerts++;
    }
    assert.ok(busSignVerts > 0, 'Bus must have high-mounted destination LED sign vertices');

    // Taxi: roof light-box (emissiveTag=1, y > 1.50) + non-emissive mounting trim (y > 1.49)
    let taxiRoofSignVerts = 0;
    let taxiRoofTrimVerts = 0;
    for (let i = 0; i < taxiPos.count; i++) {
      if (taxiPos.getY(i) > 1.50) {
        if (taxiPos.getW(i) === 1) taxiRoofSignVerts++;
        else if (taxiPos.getW(i) === 0) taxiRoofTrimVerts++;
      }
    }
    assert.ok(taxiRoofSignVerts > 0, 'Taxi must have illuminated roof sign vertices');
    assert.ok(taxiRoofTrimVerts > 0, 'Taxi must have framed roof sign mounting trim');

    // Sedan: roof rails, sunroof, and shark-fin antenna (y > 1.49, emissiveTag=0), zero roof sign
    let sedanRoofDetailVerts = 0;
    let sedanRoofSignVerts = 0;
    for (let i = 0; i < sedanPos.count; i++) {
      if (sedanPos.getY(i) > 1.49) {
        if (sedanPos.getW(i) === 1) sedanRoofSignVerts++;
        else if (sedanPos.getW(i) === 0) sedanRoofDetailVerts++;
      }
    }
    assert.equal(sedanRoofSignVerts, 0, 'Sedan must not carry a taxi roof sign');
    assert.ok(sedanRoofDetailVerts >= 24, 'Sedan must have sunroof, roof rails, and shark-fin antenna geometry');
  } finally {
    layer.dispose();
  }
});

test('HDR lamp intensities interpolate smoothly across day, dusk, rain, and night within bounds', async () => {
  const { viewer, bridgeLanes, roadPolylines, plazaZones } = buildWave2TrafficScene();
  const layer = createAmbientCityLifeLayer({
    bridgeLanes,
    roadPolylines,
    plazaZones,
    qualityTier: 'medium',
  });

  try {
    layer.update(0, { cameraPosition: viewer, hour: 12.0 });
    const day = layer.getStats();
    assert.equal(day.nightFactor, 0);
    assert.equal(day.headlightIntensity, LAMP_HDR_INTENSITY.headlightDay);
    assert.equal(day.taillightIntensity, LAMP_HDR_INTENSITY.taillightDay);
    assert.equal(day.signIntensity, LAMP_HDR_INTENSITY.signDay);

    layer.update(0, { cameraPosition: viewer, hour: 12.0, weather: 'rain' });
    const rainyDay = layer.getStats();
    assert.equal(rainyDay.rainFactor, 1);
    assert.ok(rainyDay.headlightIntensity > day.headlightIntensity && rainyDay.headlightIntensity < 1.0);
    assert.ok(rainyDay.signIntensity > day.signIntensity && rainyDay.signIntensity < LAMP_HDR_INTENSITY.signNight);

    layer.update(0, { cameraPosition: viewer, hour: 17.75 });
    const dusk = layer.getStats();
    assert.ok(dusk.nightFactor > 0 && dusk.nightFactor < 1);
    assert.ok(dusk.headlightIntensity > day.headlightIntensity && dusk.headlightIntensity < LAMP_HDR_INTENSITY.headlightNight);
    assert.ok(dusk.taillightIntensity > day.taillightIntensity && dusk.taillightIntensity < LAMP_HDR_INTENSITY.taillightNight);
    assert.ok(dusk.signIntensity > day.signIntensity && dusk.signIntensity < LAMP_HDR_INTENSITY.signNight);

    // Bus LED sign ramps faster at dusk than high-beam headlights
    const signRatio = (dusk.signIntensity - LAMP_HDR_INTENSITY.signDay) / (LAMP_HDR_INTENSITY.signNight - LAMP_HDR_INTENSITY.signDay);
    const headRatio = (dusk.headlightIntensity - LAMP_HDR_INTENSITY.headlightDay) / (LAMP_HDR_INTENSITY.headlightNight - LAMP_HDR_INTENSITY.headlightDay);
    assert.ok(signRatio > headRatio, 'Bus/taxi LED sign must ramp earlier at dusk than headlights');

    layer.update(0, { cameraPosition: viewer, hour: 22.0 });
    const night = layer.getStats();
    assert.equal(night.nightFactor, 1);
    assert.equal(night.headlightIntensity, LAMP_HDR_INTENSITY.headlightNight);
    assert.equal(night.taillightIntensity, LAMP_HDR_INTENSITY.taillightNight);
    assert.equal(night.signIntensity, LAMP_HDR_INTENSITY.signNight);

    // Zero PointLight and zero unregistered requestAnimationFrame
    let pointLights = 0;
    layer.root.traverse((obj) => {
      if (obj.isPointLight) pointLights++;
    });
    assert.equal(pointLights, 0);
    assert.equal(layer.root.userData.estimated, AMBIENT_DECORATION_USER_DATA.estimated);

    const src = await readFile(new URL('../src/ambient-city-life.mjs', import.meta.url), 'utf8');
    assert.equal(/\bPointLight\s*\(/.test(src), false);
    assert.equal(/\brequestAnimationFrame\s*\(/.test(src), false);
  } finally {
    layer.dispose();
  }
});

test('pedestrians exhibit per-role stride frequencies, rain umbrella states, and ramp overlap protection', () => {
  const { viewer, bridgeLanes, plazaZones } = buildWave2TrafficScene();
  // Two closely overlapping curved ramp stubs to exercise spatial overlap prevention
  const rampPolylines = [
    {
      id: 'ramp-a',
      lanes: 1,
      oneway: true,
      points: [[640, 4, -80], [645, 4, 0], [660, 4, 80]],
    },
    {
      id: 'ramp-b',
      lanes: 1,
      oneway: true,
      points: [[643, 4, -80], [648, 4, 0], [663, 4, 80]],
    },
  ];
  const layer = createAmbientCityLifeLayer({
    bridgeLanes,
    roadPolylines: rampPolylines,
    plazaZones,
    qualityTier: 'high',
    deterministicSeed: 90210,
  });

  try {
    const clearFrame = layer.update(0, { cameraPosition: viewer, hour: 9.5, weather: 'clear' });
    assert.ok(clearFrame.visiblePedestrians > 10);
    assert.equal(clearFrame.umbrellaPedestrians, 0);

    const phaseAttr = layer.crowdMesh.geometry.getAttribute('instanceWalkPhase');
    assert.equal(phaseAttr.itemSize, 4, 'instanceWalkPhase must pack phase, walkAmp, strideFreq, umbrellaFlag');
    const freqs = new Set();
    for (let i = 0; i < clearFrame.visiblePedestrians; i++) {
      freqs.add(Number(phaseAttr.getZ(i).toFixed(2)));
      assert.equal(phaseAttr.getW(i), 0, 'Clear weather must keep umbrellas collapsed');
    }
    assert.ok(freqs.size >= 4, 'Pedestrians must have distinct per-role stride frequencies');

    const rainFrame = layer.update(0, { cameraPosition: viewer, hour: 9.5, weather: 'rain' });
    assert.ok(rainFrame.umbrellaPedestrians > 0, 'Rainy weather must activate pedestrian umbrellas');
    assert.ok(rainFrame.umbrellaPedestrians <= rainFrame.visiblePedestrians);
    assert.equal(rainFrame.crowdDrawCalls, 1, 'Umbrellas must remain batched in the single crowd DrawCall');

    // Verify no two vehicles spawn within 10m horizontally at same elevation
    const mat = new THREE.Matrix4();
    const positions = [];
    for (let i = 0; i < layer.vehicleMesh.count; i++) {
      layer.vehicleMesh.getMatrixAt(i, mat);
      positions.push(new THREE.Vector3().setFromMatrixPosition(mat));
    }
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        const dx = positions[i].x - positions[j].x;
        const dy = Math.abs(positions[i].y - positions[j].y);
        const dz = positions[i].z - positions[j].z;
        if (dy < 3.5) {
          assert.ok(dx * dx + dz * dz >= 99.9, `Vehicles ${i} and ${j} spawned too close on ramp`);
        }
      }
    }
  } finally {
    layer.dispose();
  }
});

test('local Changsha dialogue pool covers all 6 zones across day/night & weather with zero tourist-photo coercion', () => {
  const requiredZones = ['wuyi', 'old-street', 'riverfront', 'yuelu', 'martyrs-park', 'old-neighborhood'];
  const times = ['day', 'night'];
  const weathers = ['clear', 'rain'];
  const forbiddenPattern = /拍照|打卡|合影|摆拍|摄影点|解锁|任务|攻略|明信片|印章|游客必去|取景|出片/;

  for (const zoneId of requiredZones) {
    assert.ok(LOCAL_AMBIENT_DIALOGUE_POOL[zoneId], `Missing zone ${zoneId} in LOCAL_AMBIENT_DIALOGUE_POOL`);
    for (const time of times) {
      for (const weather of weathers) {
        const entries = LOCAL_AMBIENT_DIALOGUE_POOL[zoneId][time][weather];
        assert.ok(Array.isArray(entries) && entries.length >= 2, `Zone ${zoneId} ${time}/${weather} needs >= 2 entries`);
        for (const entry of entries) {
          for (const field of ['greeting', 'followUp', 'storyTurn']) {
            assert.equal(typeof entry[field], 'string');
            assert.ok(entry[field].trim().length >= 10, `${entry.id}.${field} must be non-empty`);
            assert.equal(
              forbiddenPattern.test(entry[field]),
              false,
              `Forbidden tourist/photo/unlock word found in ${entry.id}.${field}: ${entry[field]}`,
            );
          }
        }

        // Deterministic pick check
        const first = pickLocalAmbientDialogue({ zoneId, time, weather, seed: 42 });
        const second = pickLocalAmbientDialogue({ zoneId, time, weather, seed: 42 });
        assert.ok(first, `pickLocalAmbientDialogue returned null for ${zoneId} ${time}/${weather}`);
        assert.deepEqual(first, second, `Deterministic dialogue mismatch for ${zoneId} ${time}/${weather}`);
      }
    }
  }

  // Representative place lines must also remain free of tourist-photo coercion
  for (const placeId of ['wuyi-square', 'dufu-pavilion', 'orange-isle', 'yuelu-academy', 'aiwan-pavilion', 'kaifu-temple']) {
    for (const time of times) {
      const rep = representativeDialogue({ placeId }, time);
      assert.ok(rep && rep.line.length > 0);
      assert.equal(forbiddenPattern.test(rep.line), false, `Forbidden word in representativeDialogue ${placeId}/${time}`);
    }
  }

  // Backward compatibility: createDialoguePicker(null) still returns null by default,
  // while opt-in useLocalFallback serves local Changsha dialogue cleanly.
  assert.equal(createDialoguePicker(null).pick({ zoneId: 'wuyi', role: '旅行者', time: 'day' }), null);
  const localPicker = createDialoguePicker(null, null, { useLocalFallback: true, weather: 'rain' });
  const picked = localPicker.pick({ zoneId: 'old-street', role: 'local-elder', time: 'night', npcSeed: 7 });
  assert.ok(picked && picked.zoneId === 'old-street' && picked.time === 'night' && picked.weather === 'rain');
  assert.ok(picked.greeting.length > 0);
});

test('pedestrian positions stay strictly continuous across clear->rain and rain->clear transitions (zero teleportation)', () => {
  const viewer = new THREE.Vector3(0, 18, 0);
  // Smooth 64-segment closed-loop sidewalk + riverside orbit plaza well inside (360m, 1500m)
  // so every pedestrian stays visible with stable index and zero open-endpoint wrap or sharp-corner jump.
  const loopPoints = [];
  const loopSegments = 64;
  for (let s = 0; s <= loopSegments; s++) {
    const a = (s / loopSegments) * Math.PI * 2;
    loopPoints.push([620 + Math.cos(a) * 50, 4, Math.sin(a) * 50]);
  }
  const plazaZones = [
    {
      id: 'wuyi-closed-sidewalk-loop',
      kind: 'sidewalk',
      points: loopPoints,
      width: 1.0,
      count: 32,
    },
    {
      id: 'riverfront-orbit-plaza',
      kind: 'riverside',
      center: [560, 4, 20],
      radius: 24,
      count: 24,
    },
  ];

  const layer = createAmbientCityLifeLayer({
    plazaZones,
    qualityTier: 'high',
    deterministicSeed: 20261217,
  });

  const samplePositions = () => {
    const mat = new THREE.Matrix4();
    const out = [];
    for (let i = 0; i < layer.crowdMesh.count; i++) {
      layer.crowdMesh.getMatrixAt(i, mat);
      out.push(new THREE.Vector3().setFromMatrixPosition(mat));
    }
    return out;
  };

  try {
    const dt = 0.05;
    // Max possible linear speed across all pedestrian roles (lane <= 2.25 m/s, orbit <= 3.30 m/s)
    const maxLegalStep = 3.5 * dt;

    // 1. Advance 1200 frames (60s) in clear weather
    let frame = null;
    for (let f = 0; f < 1200; f++) {
      frame = layer.update(dt, { cameraPosition: viewer, hour: 10, weather: 'clear' });
    }
    assert.ok(frame.visiblePedestrians >= 30, 'Expected visible pedestrians in both lane and orbit modes');
    const beforeClearToRain = samplePositions();

    // Instantaneous weather switch with dt = 0 must produce zero displacement
    layer.update(0, { cameraPosition: viewer, hour: 10, weather: 'rain' });
    const atZeroDtRain = samplePositions();
    assert.equal(atZeroDtRain.length, beforeClearToRain.length);
    for (let i = 0; i < beforeClearToRain.length; i++) {
      const disp = beforeClearToRain[i].distanceTo(atZeroDtRain[i]);
      assert.ok(disp < 1e-6, `Pedestrian ${i} teleported by ${disp.toFixed(4)}m on dt=0 clear->rain switch`);
    }

    // Next frame stepping in rain must move within legal single-frame step
    layer.update(dt, { cameraPosition: viewer, hour: 10, weather: 'rain' });
    const afterClearToRain = samplePositions();
    assert.equal(afterClearToRain.length, beforeClearToRain.length);
    let movedInRain = 0;
    for (let i = 0; i < beforeClearToRain.length; i++) {
      const disp = beforeClearToRain[i].distanceTo(afterClearToRain[i]);
      assert.ok(
        disp <= maxLegalStep,
        `Pedestrian ${i} jumped ${disp.toFixed(4)}m (> ${maxLegalStep.toFixed(4)}m) on clear->rain transition`,
      );
      if (disp > 1e-4) movedInRain++;
    }
    assert.ok(movedInRain > 10, 'Moving pedestrians must advance smoothly after clear->rain transition');

    // 2. Advance another 1200 frames (60s) in rain weather
    for (let f = 0; f < 1200; f++) {
      layer.update(dt, { cameraPosition: viewer, hour: 11, weather: 'rain' });
    }
    const beforeRainToClear = samplePositions();

    // Switch back rain -> clear on a normal stepping frame (dt = 0.05)
    layer.update(dt, { cameraPosition: viewer, hour: 11, weather: 'clear' });
    const afterRainToClear = samplePositions();
    assert.equal(afterRainToClear.length, beforeRainToClear.length);
    let movedInClear = 0;
    for (let i = 0; i < beforeRainToClear.length; i++) {
      const disp = beforeRainToClear[i].distanceTo(afterRainToClear[i]);
      assert.ok(
        disp <= maxLegalStep,
        `Pedestrian ${i} jumped ${disp.toFixed(4)}m (> ${maxLegalStep.toFixed(4)}m) on rain->clear transition`,
      );
      if (disp > 1e-4) movedInClear++;
    }
    assert.ok(movedInClear > 10, 'Moving pedestrians must advance smoothly after rain->clear transition');

    // 3. Non-finite or negative dt must be clamped to 0 without NaN or teleportation
    for (const badDt of [-0.5, NaN, Infinity, -Infinity]) {
      layer.update(badDt, { cameraPosition: viewer, hour: 11, weather: 'rain' });
      const afterBadDt = samplePositions();
      assert.equal(afterBadDt.length, afterRainToClear.length);
      for (let i = 0; i < afterRainToClear.length; i++) {
        assert.ok(Number.isFinite(afterBadDt[i].x) && Number.isFinite(afterBadDt[i].z));
        assert.ok(afterRainToClear[i].distanceTo(afterBadDt[i]) < 1e-6);
      }
    }
  } finally {
    layer.dispose();
  }
});
