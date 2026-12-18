import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { maskSource } from '../scripts/guard/architecture-guard.mjs';
import {
  CHARACTER_PREVIEW_ACTIONS,
  CHARACTER_STYLE_PRESETS,
  CHARACTER_V2_OPTIONS,
  DEFAULT_CHARACTER_IDENTITY_V2,
  createCharacterCreationSession,
  createCharacterProfileContract,
  encodePlayerAppearance,
  normalizeCharacterIdentityV2,
  sameCharacterVisual,
  validateCharacterNickname,
} from '../src/core/character-profile-contract.mjs';
import * as creatorV2 from '../src/character-creator-v2.mjs';
import { createEconomyState } from '../src/economy-core.mjs';
import { normalizePortableProfile } from '../src/profile-portable.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

const STATIC_IMPORT_RE =
  /(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const DOM_GLOBAL_RE =
  /(?<![.$\w])(window|document|navigator|localStorage|sessionStorage|HTMLElement|HTMLCanvasElement|CanvasRenderingContext2D|WebGLRenderingContext|WebGL2RenderingContext|requestAnimationFrame|cancelAnimationFrame)\b(?!\s*:)/g;

function normalizeRel(absPath) {
  return path.relative(PROJECT_ROOT, absPath).replace(/\\/g, '/');
}

function isThreeSpecifier(specifier) {
  return (
    specifier === 'three' ||
    specifier.startsWith('three/') ||
    /(?:^|\/)three(?:\.module)?(?:\.min)?\.(?:mjs|js|cjs)$/i.test(specifier)
  );
}

function extractSpecifiers(source) {
  const commentFree = maskSource(source, { maskStrings: false });
  const specs = [];
  for (const re of [STATIC_IMPORT_RE, DYNAMIC_IMPORT_RE]) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(commentFree)) !== null) {
      if (match[1]) specs.push(match[1]);
    }
  }
  return specs;
}

function resolveLocalModule(fromAbs, specifier) {
  const base = path.resolve(path.dirname(fromAbs), specifier);
  const candidates = [
    base,
    `${base}.mjs`,
    `${base}.js`,
    `${base}.json`,
    path.join(base, 'index.mjs'),
    path.join(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  throw new Error(`Unresolved local import "${specifier}" from ${normalizeRel(fromAbs)}`);
}

function collectDependencyClosure(entryRel) {
  const visited = new Set();
  const externals = [];
  const edges = [];

  function walk(absPath) {
    const rel = normalizeRel(absPath);
    if (visited.has(rel)) return;
    visited.add(rel);
    if (!rel.endsWith('.mjs') && !rel.endsWith('.js')) return;

    const source = fs.readFileSync(absPath, 'utf8');
    for (const spec of extractSpecifiers(source)) {
      if (spec.startsWith('.')) {
        const targetAbs = resolveLocalModule(absPath, spec);
        const targetRel = normalizeRel(targetAbs);
        edges.push(`${rel} -> ${targetRel}`);
        walk(targetAbs);
      } else {
        externals.push({ from: rel, specifier: spec });
      }
    }
  }

  walk(path.join(PROJECT_ROOT, entryRel));
  return { visited, externals, edges };
}

test('server/account/account-service.mjs dependency closure has zero Three.js and zero DOM renderer modules', () => {
  const { visited, externals } = collectDependencyClosure('server/account/account-service.mjs');

  assert.ok(
    visited.has('src/core/character-profile-contract.mjs'),
    'account-service closure should route character normalization through L1 src/core/character-profile-contract.mjs',
  );

  const threeImports = externals.filter(entry => isThreeSpecifier(entry.specifier));
  assert.deepEqual(
    threeImports,
    [],
    `Found forbidden Three.js imports in backend closure: ${JSON.stringify(threeImports)}`,
  );

  const nonNodeExternals = externals.filter(entry => !entry.specifier.startsWith('node:'));
  assert.deepEqual(
    nonNodeExternals,
    [],
    `Found unexpected non-node external imports in backend closure: ${JSON.stringify(nonNodeExternals)}`,
  );

  const forbiddenRenderModules = [
    'src/character-creator-v2.mjs',
    'src/character.mjs',
    'src/character-decal.mjs',
    'src/pixel-surfaces.mjs',
    'src/shared-people-visuals.mjs',
    'src/vehicle-models.mjs',
    'src/garage-runtime.mjs',
    'src/bike-model.mjs',
    'src/scooter-model.mjs',
    'src/voxel-wedge.mjs',
    'src/economy-core.mjs',
  ];
  const hitForbidden = forbiddenRenderModules.filter(mod => visited.has(mod));
  assert.deepEqual(
    hitForbidden,
    [],
    `Found forbidden 3D/DOM renderer modules in backend closure: ${hitForbidden.join(', ')}`,
  );

  // Also ensure every src/*.mjs module inside the backend closure is free of DOM globals
  const domHits = [];
  for (const rel of visited) {
    if (!rel.startsWith('src/') || !rel.endsWith('.mjs')) continue;
    const source = fs.readFileSync(path.join(PROJECT_ROOT, rel), 'utf8');
    const masked = maskSource(source, { maskStrings: true });
    for (const match of masked.matchAll(DOM_GLOBAL_RE)) {
      domHits.push(`${rel}:${match[1]}`);
    }
  }
  assert.deepEqual(domHits, [], `Found DOM global references in backend src closure: ${domHits.join(', ')}`);
});

test('character-profile-contract normalizes data, sanitizes invalid fields, and migrates legacy v1 saves', () => {
  // Invalid top-level inputs fall back cleanly to default identity
  for (const bad of [null, undefined, 42, true, [], { schemaVersion: 0, hairStyle: 5 }, { schemaVersion: 3, hairStyle: 5 }, { schemaVersion: '2', hairStyle: 5 }]) {
    assert.deepEqual(normalizeCharacterIdentityV2(bad), DEFAULT_CHARACTER_IDENTITY_V2);
  }

  // Out-of-range, non-integer, negative, and prototype-pollution fields are sanitized
  const polluted = JSON.parse(
    '{"__proto__":{"polluted":true},"constructor":{"bad":1},"schemaVersion":2,"hairStyle":999,"skinTone":-1,"top":1.5,"shoes":"3","backpack":0,"nickname":"  星城·阿湘  "}',
  );
  const warnings = [];
  polluted.bodyMorph = { height: 999 };
  polluted.customColors = { skin: 'not-a-hex' };
  const cleaned = normalizeCharacterIdentityV2(polluted, {
    onInvalidExtension: error => warnings.push(error.message),
  });
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(cleaned.schemaVersion, 2);
  assert.equal(cleaned.hairStyle, 0);
  assert.equal(cleaned.skinTone, 0);
  assert.equal(cleaned.top, 0);
  assert.equal(cleaned.shoes, 0);
  assert.equal(cleaned.backpack, 0);
  assert.equal(cleaned.nickname, '星城·阿湘');
  assert.equal(cleaned.bodyMorph, undefined);
  assert.equal(cleaned.customColors, undefined);
  assert.equal(warnings.length, 2);

  // Control characters and overlong nicknames sanitize to empty string
  assert.equal(normalizeCharacterIdentityV2({ nickname: '湘\u202e7' }).nickname, '');
  assert.equal(normalizeCharacterIdentityV2({ nickname: '湘'.repeat(13) }).nickname, '');
  assert.deepEqual(validateCharacterNickname('  岳麓_01 '), { ok: true, value: '岳麓_01' });

  // Legacy v1 string code & v1 records migrate cleanly to schemaVersion 2
  const v1 = { eyeShape: 2, eyeSpacing: 1, mouthShape: 2, skinTone: 4, hairStyle: 5, hairColor: 4, shirtColor: 3 };
  const v1Code = encodePlayerAppearance(v1);
  for (const legacy of [v1Code, v1, { ...v1, version: 1 }, { ...v1, schemaVersion: 1 }]) {
    const migrated = normalizeCharacterIdentityV2(legacy);
    assert.equal(migrated.schemaVersion, 2);
    assert.equal(encodePlayerAppearance(migrated), v1Code);
    assert.equal(migrated.backpack, 1);
    assert.deepEqual(normalizeCharacterIdentityV2(migrated), migrated);
  }

  // Legacy v1 out-of-range hairStyle (e.g. index 10 only exists in v2, not v1) is clamped to default
  const v1Overflow = normalizeCharacterIdentityV2({ schemaVersion: 1, hairStyle: 10 });
  assert.equal(v1Overflow.hairStyle, 0);

  // Legacy eyeStyle alias populates eyeShape when eyeShape is absent
  const withEyeStyle = normalizeCharacterIdentityV2({ eyeStyle: 4 });
  assert.equal(withEyeStyle.eyeStyle, 4);
  assert.equal(withEyeStyle.eyeShape, 4);
});

test('createCharacterProfileContract is data-driven, extensible, and enforces strict boundary checks', () => {
  const extended = createCharacterProfileContract({
    options: {
      ...CHARACTER_V2_OPTIONS,
      scarf: ['无围巾', '红围巾', '格纹围巾'],
    },
    defaults: { backpack: 2, scarf: 1 },
    presets: [
      ...CHARACTER_STYLE_PRESETS,
      { id: 'winter-walker', name: '冬日漫步', appearance: { scarf: 2, hat: 4 } },
    ],
    nicknameRules: { maxLength: 16 },
  });

  // Default contract remains untouched
  assert.equal(Object.hasOwn(CHARACTER_V2_OPTIONS, 'scarf'), false);
  assert.equal(DEFAULT_CHARACTER_IDENTITY_V2.backpack, 1);

  // Extended contract honors overrides
  assert.equal(extended.defaults.scarf, 1);
  assert.equal(extended.defaults.backpack, 2);
  assert.equal(extended.normalizeIdentity({ scarf: 2, nickname: '长长长长长长长长长长长长长长' }).scarf, 2);
  assert.equal(extended.validateNickname('湘'.repeat(16)).ok, true);
  assert.equal(extended.validateNickname('湘'.repeat(17)).code, 'NICKNAME_TOO_LONG');

  const session = extended.createSession();
  assert.equal(session.applyPreset('winter-walker').ok, true);
  assert.equal(session.identity.scarf, 2);
  assert.equal(session.identity.hat, 4);

  // Invalid contract overrides fail fast with TypeError
  assert.throws(() => createCharacterProfileContract({ options: { empty: [] } }), TypeError);
  assert.throws(() => createCharacterProfileContract({ defaults: { backpack: 99 } }), TypeError);
  assert.throws(() => createCharacterProfileContract({ defaults: { unknownField: 0 } }), TypeError);
  assert.throws(() => createCharacterProfileContract({ nicknameRules: { maxLength: 0 } }), TypeError);
  assert.throws(
    () => createCharacterProfileContract({ supportedSchemaVersions: [1] }),
    TypeError,
  );
  assert.throws(
    () => createCharacterProfileContract({
      presets: [{ id: 'bad', name: 'Bad', appearance: { hairStyle: 999 } }],
    }),
    TypeError,
  );
});

test('character-creator-v2 re-exports L1 contract symbols and portable economy defaults match economy-core', () => {
  assert.equal(creatorV2.CHARACTER_V2_OPTIONS, CHARACTER_V2_OPTIONS);
  assert.equal(creatorV2.CHARACTER_STYLE_PRESETS, CHARACTER_STYLE_PRESETS);
  assert.equal(creatorV2.CHARACTER_PREVIEW_ACTIONS, CHARACTER_PREVIEW_ACTIONS);
  assert.equal(creatorV2.validateCharacterNickname, validateCharacterNickname);
  assert.equal(creatorV2.normalizeCharacterIdentityV2, normalizeCharacterIdentityV2);
  assert.equal(creatorV2.sameCharacterVisual, sameCharacterVisual);
  assert.equal(creatorV2.createCharacterCreationSession, createCharacterCreationSession);

  const normalized = normalizePortableProfile({
    schemaVersion: 3,
    profileId: 'zero-three-parity',
    avatarV2: { schemaVersion: 2, nickname: '湘江游侠' },
    economy: { balance: 0 },
    cityState: {},
    catalogVersion: 'test',
    updatedAt: 0,
  });
  assert.deepEqual(normalized.economy, createEconomyState());
});
