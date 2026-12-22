import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {makeBlockPerson} from '../src/character.mjs';
import {applyCharacterV2Decorations, CHARACTER_V2_OPTIONS} from '../src/character-creator-v2.mjs';
import {createPixelPalette, surfacePixels} from '../src/pixel-surfaces.mjs';
import {conformGroundGeometry, cutGroundGeometry, computeSmoothGroundNormals} from '../src/city-surfaces.mjs';
import {coverArrayTexture, coverMaterial, featherGreenSurface, readGroundCover, COVER_LAYERS} from '../src/ground-cover.mjs';
import {computeCascadeShadowBias, createCascadedShadows} from '../src/cascaded-shadows.mjs';
import {createShadowBasis, setCelestialDirection} from '../src/city-lighting.mjs';
import {WUYI_FACADE_AUDIT} from '../src/wuyi-facades.mjs';
import {SPAWN_INITIAL_ORIENTATIONS, resolveSpawnOrientation} from '../src/spawn-presets.mjs';
import {describePhotoScoreScope} from '../src/app-album.mjs';
import {evaluatePhotoShot} from '../src/photo-scoring.mjs';
import {fixture as creatorFixture} from './app-character-creator.test.mjs';

function sleeveRootWorldCorners(person) {
  person.root.updateMatrixWorld(true);
  const arm = person.arms[1];
  const sleeve = arm.getObjectByName('sleeve');
  const {width, height} = sleeve.geometry.parameters;
  const halfW = width / 2;
  const topY = height / 2;
  return [-halfW, halfW].map(x => new THREE.Vector3(x, topY, 0).applyMatrix4(sleeve.matrixWorld));
}

test('WP-F: waving right arm keeps sleeve root seated inside torso shoulder across body morphs', () => {
  const surfaces = createPixelPalette();
  const morphs = [
    {},
    {height: 148, build: -35, shoulders: -45, head: 40, legs: -15},
    {height: 188, build: 55, shoulders: 95, head: -20, legs: 5},
    {height: 202, build: -80, shoulders: -25, head: -55, legs: 90},
  ];
  for (const bodyMorph of morphs) {
    const person = makeBlockPerson({surfaces, playerAppearance: {bodyMorph}, appearance: {bag: 0}});
    const metrics = person.root.userData.characterBody.metrics();
    const restX = person.arms[1].position.x;
    const restY = person.arms[1].position.y;

    person.pose({mode: 'wave', phase: 0});
    assert.ok(person.arms[1].rotation.z > 2, 'wave pose still raises right arm');
    const corners = sleeveRootWorldCorners(person);
    const maxCornerX = Math.max(...corners.map(c => c.x));
    assert.ok(
      maxCornerX <= metrics.chestWidth / 2 + 0.006,
      `sleeve root should not detach outside torso wall (${maxCornerX.toFixed(4)} <= ${(metrics.chestWidth / 2 + 0.006).toFixed(4)})`,
    );

    person.pose({mode: 'idle'});
    assert.ok(Math.abs(person.arms[1].position.x - restX) < 1e-6);
    assert.ok(Math.abs(person.arms[1].position.y - restY) < 1e-6);
    assert.equal(person.root.getObjectsByProperty('isPointLight', true).length, 0);
  }
  surfaces.dispose();
});

test('WP-F: collar back face has no Z-fighting with shirt-body and default chest dot is hidden', () => {
  const surfaces = createPixelPalette();
  const person = makeBlockPerson({surfaces, appearance: {bag: 0}});
  const shirt = person.root.getObjectByName('shirt-body');
  const collar = person.root.getObjectByName('shirt-collar');
  const button = person.root.getObjectByName('shirt-button');

  const shirtBackZ = shirt.position.z + (shirt.geometry.parameters.depth * shirt.scale.z) / 2;
  const collarBackZ = collar.position.z + (collar.geometry.parameters.depth * collar.scale.z) / 2;
  const shirtFrontZ = shirt.position.z - (shirt.geometry.parameters.depth * shirt.scale.z) / 2;
  const collarFrontZ = collar.position.z - (collar.geometry.parameters.depth * collar.scale.z) / 2;

  assert.ok(collarBackZ - shirtBackZ >= 0.003, `collar back Z must clear shirt back Z (${collarBackZ} vs ${shirtBackZ})`);
  assert.ok(shirtFrontZ - collarFrontZ >= 0.003, `collar front Z must clear shirt front Z (${collarFrontZ} vs ${shirtFrontZ})`);
  assert.equal(button.visible, false);
  assert.equal(button.userData.renderEnabled, false);

  const deco = applyCharacterV2Decorations(person.root, {
    faceShape: 0, skinTone: 0, eyeShape: 0, eyeSpacing: 0, irisColor: 0, browShape: 0,
    mouthShape: 0, blush: 0, freckles: 0, mustache: 0, hairStyle: 0, hairColor: 0,
    top: 0, shirtColor: 0, bottoms: 0, shoes: 0, glasses: 0, hat: 0, backpack: 1, earrings: 0,
  });
  const mergedShirt = person.root.getObjectByName('shirt-body');
  mergedShirt.geometry.computeBoundingBox();
  assert.ok(mergedShirt.geometry.boundingBox.max.z > 0.16, 'backpack geometry merged onto torso');
  deco.dispose();
  surfaces.dispose();
});

test('WP-F: workshop renders differentiated top silhouettes and visible labels for skin tone and toolbar icons', () => {
  const {$, controller} = creatorFixture();
  controller.open({enter: false});

  const silhouettes = new Set();
  const clipPaths = new Set();
  for (let i = 0; i < CHARACTER_V2_OPTIONS.top.length; i++) {
    const card = $('character-top-' + i);
    const sample = card.children[0];
    const id = sample.attrs.get('data-top-silhouette');
    assert.ok(id, `top ${i} should declare data-top-silhouette`);
    silhouettes.add(id);
    clipPaths.add(sample.style.clipPath);
  }
  assert.equal(silhouettes.size, CHARACTER_V2_OPTIONS.top.length);
  assert.ok(clipPaths.size >= 8, 'top cards should have distinct garment silhouettes');

  const bodyPanel = $('character-panel-body');
  const colorBox = bodyPanel.children.find(child => child.className === 'workshop-colors');
  const colorLabel = colorBox.children[0];
  assert.equal(colorLabel.textContent, '肤色');
  assert.equal(colorLabel.style.position, 'static');
  assert.equal(colorLabel.style.clipPath, 'none');
  assert.equal(colorLabel.attrs.get('data-visible-label'), 'true');

  for (const id of ['character-random', 'character-undo', 'character-action']) {
    const btn = $(id);
    assert.equal(btn.attrs.get('data-labeled-icon'), 'true');
    assert.equal(btn.children.length, 2);
    assert.ok(btn.children[1].textContent.length > 0, `${id} must display visible text label`);
  }
  assert.equal($('character-action').children[1].textContent, '站立');
  $('character-action').onclick();
  assert.equal($('character-action').children[1].textContent, '步行');
  controller.close();
});

test('WP-F: conformGroundGeometry and cutGroundGeometry weld coincident vertex normals to eliminate triangular facets', () => {
  const shape = new THREE.Shape([
    new THREE.Vector2(0, 0), new THREE.Vector2(64, 0),
    new THREE.Vector2(64, -64), new THREE.Vector2(0, -64),
  ]);
  const source = new THREE.ShapeGeometry(shape);
  source.rotateX(-Math.PI / 2);
  const entry = {
    originX: 0,
    originZ: 0,
    terrain: {resolution: 3, size: 64, heights: [0, 0, 0, 0, 6, 0, 0, 0, 0]},
  };
  const sampleGround = (e, x, z) => {
    const s = e.terrain.size / 2;
    const dx = Math.abs(x - s) / s;
    const dz = Math.abs(z - s) / s;
    return Math.max(0, 6 * (1 - Math.max(dx, dz)));
  };
  const conformed = conformGroundGeometry(source, entry, sampleGround, 0.055);
  const verifyWelded = geom => {
    const pos = geom.attributes.position;
    const norm = geom.attributes.normal;
    const seen = new Map();
    let sharedPairs = 0;
    for (let i = 0; i < pos.count; i++) {
      const key = `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
      const n = new THREE.Vector3(norm.getX(i), norm.getY(i), norm.getZ(i));
      assert.ok(n.y > 0, 'ground normal must point upward');
      if (seen.has(key)) {
        sharedPairs++;
        assert.ok(seen.get(key).distanceTo(n) < 1e-5, `coincident vertices at ${key} must share smooth normal`);
      } else {
        seen.set(key, n);
      }
    }
    assert.ok(sharedPairs > 0, 'test mesh must contain shared boundary vertices');
  };
  verifyWelded(conformed);

  const cut = cutGroundGeometry(conformed, entry, {
    compileCut: () => ({cutPolygon: tri => [tri]}),
  });
  verifyWelded(cut);
  cut.dispose();

  const degenerate = new THREE.BufferGeometry();
  degenerate.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
  computeSmoothGroundNormals(degenerate);
  assert.equal(degenerate.attributes.normal.getY(0), 1);
  degenerate.dispose();
});

test('WP-F: cascaded shadows scale normalBias with texel size and grazing sun elevation to suppress acne', () => {
  const dawnMedium = computeCascadeShadowBias(80, 1024, 0.16, true);
  const noonHigh = computeCascadeShadowBias(80, 2048, 0.88, true);
  assert.ok(dawnMedium.normalBias > noonHigh.normalBias, 'low grazing sun on coarser map needs stronger normalBias');
  assert.ok(dawnMedium.normalBias >= 0.18 && dawnMedium.normalBias <= 0.42);
  assert.ok(noonHigh.normalBias >= 0.10 && noonHigh.normalBias <= 0.15);
  assert.ok(dawnMedium.bias < 0 && noonHigh.bias < 0);

  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  scene.add(sun, sun.target);
  const csm = createCascadedShadows(scene, sun);
  csm.setQuality('medium');
  csm.setMode('full');
  const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 2000);
  camera.position.set(0, 4, 0);
  csm.stageNear(camera, createShadowBasis(setCelestialDirection(95, 10)), 0, 0);
  assert.ok(sun.shadow.normalBias > 0.15, 'dawn near cascade applies grazing-aware normalBias');
  assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);
  csm.release();
});

test('WP-F: ground cover distance-fades grass edge scallop and adds bare-slope layering; Heiwado audit preserved', () => {
  const palette = createPixelPalette();
  const array = coverArrayTexture(surfacePixels);
  const runs = Buffer.from([5, 4]).toString('base64');
  const cover = readGroundCover({schemaVersion: 1, cell: 8, size: 2, layers: COVER_LAYERS, runs}, 16);
  const entry = {originX: 0, originZ: 0, terrain: {size: 16}};
  const margins = new THREE.DataTexture();
  const grassMat = featherGreenSurface(new THREE.MeshLambertMaterial({map: palette.texture('grass')}), entry, margins);
  const coverMat = coverMaterial(array, cover, entry, {margins});

  const compile = m => {
    const shader = {uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <map_fragment>'};
    m.onBeforeCompile(shader);
    return shader;
  };
  const grassShader = compile(grassMat);
  const coverShader = compile(coverMat);
  assert.match(grassShader.fragmentShader, /greenDetailFade/);
  assert.match(grassShader.fragmentShader, /fwidth\(greenWorld\)/);
  assert.match(coverShader.vertexShader, /vCoverNormalY/);
  assert.match(coverShader.fragmentShader, /bareSlope/);

  assert.equal(WUYI_FACADE_AUDIT['52072595'].name, '平和堂百货');
  assert.match(WUYI_FACADE_AUDIT['52072595'].verifiedForegroundOverpass, /高架/);
  assert.match(WUYI_FACADE_AUDIT['52072595'].verifiedFacadeSign, /优衣库/);

  grassMat.dispose();
  coverMat.dispose();
  array.dispose();
  palette.dispose();
});

test('WP-F: spawn orientations adjust only Wuyi and Orange Isle initial facing and preserve restore views', () => {
  const wuyi = resolveSpawnOrientation('wuyi');
  assert.equal(wuyi.adjusted, true);
  assert.equal(wuyi.preserveRestoreCamera, true);
  assert.ok(wuyi.yaw > 2.9 && wuyi.yaw < 3.2);

  const orange = resolveSpawnOrientation('orange-isle', {yaw: 1.2, pitch: 0.38});
  assert.equal(orange.adjusted, true);
  assert.equal(orange.preserveRestoreCamera, true);
  assert.ok(Math.abs(orange.yaw - (1.2 + SPAWN_INITIAL_ORIENTATIONS['orange-isle'].yawOffset)) < 1e-9);
  assert.ok(orange.yawOffset < -0.2);

  const untouched = resolveSpawnOrientation('dufu', {yaw: 0.5, pitch: 0.4});
  assert.equal(untouched.adjusted, false);
  assert.equal(untouched.yaw, 0.5);
  assert.equal(untouched.pitch, 0.4);
});

test('WP-F: group photo scoring adds scope note when landmark subject is absent without altering score', () => {
  const groupMeta = {
    photoView: 'group-photo',
    companionId: 'npc-1',
    visibleSubjects: [],
    visiblePeople: [{id: 'npc-1', visibleSamples: 3, faceVisible: true}],
    time: 'day',
    weather: 'clear',
  };
  const groupShot = evaluatePhotoShot(groupMeta);
  assert.equal(groupShot.breakdown.subject, 0);
  const note = describePhotoScoreScope(groupMeta, groupShot);
  assert.ok(note, 'group photo without landmark must display scope explanation');
  assert.match(note.zh, /评分适用范围/);
  assert.match(note.en, /Scoring scope/);

  const landmarkMeta = {
    photoView: 'camera',
    visibleSubjects: [{objectId: 'osm:way/52072595', name: '平和堂', visibleSamples: 3, area: 0.15, centrality: 0.9}],
    visiblePeople: [],
    time: 'sunset',
    weather: 'clear',
  };
  const landmarkShot = evaluatePhotoShot(landmarkMeta);
  assert.equal(describePhotoScoreScope(landmarkMeta, landmarkShot), null);
});
