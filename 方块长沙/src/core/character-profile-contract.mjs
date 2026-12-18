import {
  DEFAULT_PLAYER_APPEARANCE,
  PLAYER_APPEARANCE_OPTIONS,
  decodePlayerAppearance,
  encodePlayerAppearance,
  normalizePlayerAppearance,
} from '../player-appearance.mjs';
import {
  BODY_MORPH_DEFAULTS,
  CHARACTER_COLOR_SLOTS,
  CHARACTER_EXTENSION_BUDGET,
  CHARACTER_EXTENSION_KEYS,
  DECAL_SIZE,
  decodeDecalPixels,
  encodeDecalPixels,
  normalizeCharacterExtensions,
  sameCharacterExtensions,
} from '../character-freedom.mjs';

export {
  BODY_MORPH_DEFAULTS,
  CHARACTER_COLOR_SLOTS,
  CHARACTER_EXTENSION_BUDGET,
  CHARACTER_EXTENSION_KEYS,
  DECAL_SIZE,
  DEFAULT_PLAYER_APPEARANCE,
  PLAYER_APPEARANCE_OPTIONS,
  decodeDecalPixels,
  decodePlayerAppearance,
  encodeDecalPixels,
  encodePlayerAppearance,
  normalizeCharacterExtensions,
  normalizePlayerAppearance,
  sameCharacterExtensions,
};

export const CHARACTER_V2_SCHEMA_VERSION = 2;
export const CHARACTER_SUPPORTED_SCHEMA_VERSIONS = Object.freeze([1, 2]);

// The v1 choices occupy the same indices in v2, including the separate shirt dye.
const DEFAULT_CHOICES = {
  faceShape: ['方脸', '圆脸', '长脸', '宽脸', '窄下颌'],
  skinTone: ['浅棕', '浅杏', '暖棕', '暖杏', '深棕', '深褐', '蜜桃', '焦糖'],
  eyeShape: ['经典眼型', '宽眼', '高眼', '细眼', '垂眼', '上挑眼'],
  eyeSpacing: ['标准眼距', '近眼距', '远眼距', '紧凑眼距', '开阔眼距'],
  irisColor: ['墨黑', '琥珀', '榛绿', '深棕', '雾蓝', '石灰'],
  browShape: ['原版', '平眉', '弯眉', '浓眉', '挑眉', '八字眉'],
  mouthShape: ['经典嘴型', '宽嘴', '张嘴', '微笑', '薄唇', '嘟嘴'],
  blush: ['无腮红', '淡珊瑚', '莓子红'],
  freckles: ['无雀斑', '鼻梁雀斑', '双颊雀斑'],
  mustache: ['无胡须', '细胡须', '翘胡须'],
  hairStyle: [
    '短发', '马尾', '侧梳', '寸头', '发髻', '齐耳短发', '中分', '高马尾', '双辫',
    '蘑菇头', '层叠卷发', '刺猬头', '半扎发', '过肩发', '侧剃', '双丸子',
  ],
  hairColor: ['炭棕', '栗棕', '暖栗', '墨黑', '灰褐', '金棕', '酒红', '靛蓝', '铜橘', '冷茶', '银灰', '玫瑰棕'],
  top: ['圆领上衣', '棒球夹克', '钓鱼马甲', '骑行衫', '立领外套', '宽松卫衣', '格纹衫', '围裙', '条纹针织衫', '拼色风衣'],
  shirtColor: ['天蓝', '青绿', '陶棕', '浅紫', '苔绿', '玫红'],
  bottoms: ['直筒裤', '黑牛仔', '多袋工装裤', '束脚裤', '浅牛仔', '七分裤', '卡其长裤', '运动短裤'],
  shoes: ['经典便鞋', '帆布鞋', '短雨靴', '骑行鞋', '跑鞋', '皮鞋', '登山鞋', '撞色板鞋'],
  glasses: ['无眼镜', '细方框', '黑宽框', '茶色太阳镜'],
  hat: ['无帽子', '鸭舌帽', '渔夫帽', '骑行帽', '针织帽'],
  backpack: ['无背包', '经典双肩包', '帆布斜挎包', '防水卷口包'],
  earrings: ['无耳饰', '银色耳钉', '金色耳坠'],
};

const DEFAULT_STYLE_PRESET_ENTRIES = [
  {
    id: 'changsha-trendy',
    name: '长沙潮人',
    appearance: {
      hairStyle: 6, hairColor: 9, top: 1, shirtColor: 3, bottoms: 1, shoes: 7,
      glasses: 1, hat: 0, backpack: 2, earrings: 1,
    },
  },
  {
    id: 'river-angler',
    name: '江边钓客',
    appearance: {
      hairStyle: 3, hairColor: 1, top: 2, shirtColor: 4, bottoms: 2, shoes: 2,
      glasses: 0, hat: 2, backpack: 3, earrings: 0,
    },
  },
  {
    id: 'city-cyclist',
    name: '骑行青年',
    appearance: {
      hairStyle: 7, hairColor: 3, top: 3, shirtColor: 1, bottoms: 3, shoes: 3,
      glasses: 3, hat: 3, backpack: 1, earrings: 0,
    },
  },
  {
    id: 'street-foodie',
    name: '街头食客',
    appearance: {
      hairStyle: 5, hairColor: 8, top: 8, shirtColor: 2, bottoms: 6, shoes: 1,
      glasses: 0, hat: 1, backpack: 2, earrings: 2,
    },
  },
];

export const CHARACTER_PREVIEW_ACTIONS = Object.freeze(['idle', 'walk', 'run', 'ride', 'wave']);
export const CHARACTER_PREVIEW_VIEWS = Object.freeze(['face', 'full', 'chest']);

export const CHARACTER_FACE_FIELDS = Object.freeze([
  'faceShape', 'skinTone', 'eyeShape', 'eyeSpacing', 'irisColor', 'browShape',
  'mouthShape', 'blush', 'freckles', 'mustache',
]);

export const CHARACTER_ENUM_COLOR_SLOTS = Object.freeze({
  skinTone: 'skin',
  hairColor: 'hair',
  irisColor: 'iris',
  shirtColor: 'shirt',
});

export const CHARACTER_NICKNAME_RULES = Object.freeze({
  maxLength: 12,
  controlCharPattern: /[\p{Cc}\p{Cf}]/u,
  allowedPattern: /^[\p{L}\p{N}]+(?:[ _·-][\p{L}\p{N}]+)*$/u,
});

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function assertValidOptionTable(table, name) {
  if (!isPlainRecord(table)) {
    throw new TypeError(`${name} must be a plain object`);
  }
  const frozen = {};
  for (const [field, values] of Object.entries(table)) {
    if (RESERVED_KEYS.has(field)) {
      throw new TypeError(`${name} contains reserved field: ${field}`);
    }
    if (!Array.isArray(values) || values.length === 0) {
      throw new TypeError(`${name}.${field} must be a non-empty array`);
    }
    frozen[field] = Object.freeze([...values]);
  }
  if (Object.keys(frozen).length === 0) {
    throw new TypeError(`${name} must define at least one option field`);
  }
  return Object.freeze(frozen);
}

function isChoiceIndex(options, value) {
  return Array.isArray(options) && Number.isInteger(value) && value >= 0 && value < options.length;
}

function assertValidNicknameRules(rules) {
  if (!isPlainRecord(rules)) {
    throw new TypeError('nicknameRules must be a plain object');
  }
  const maxLength = rules.maxLength ?? CHARACTER_NICKNAME_RULES.maxLength;
  const controlCharPattern = rules.controlCharPattern ?? CHARACTER_NICKNAME_RULES.controlCharPattern;
  const allowedPattern = rules.allowedPattern ?? CHARACTER_NICKNAME_RULES.allowedPattern;
  if (!Number.isSafeInteger(maxLength) || maxLength < 1) {
    throw new TypeError('nicknameRules.maxLength must be a positive safe integer');
  }
  if (!(controlCharPattern instanceof RegExp) || !(allowedPattern instanceof RegExp)) {
    throw new TypeError('nicknameRules patterns must be RegExp instances');
  }
  return Object.freeze({ maxLength, controlCharPattern, allowedPattern });
}

function freezePresets(presets, optionTable) {
  if (!Array.isArray(presets)) {
    throw new TypeError('presets must be an array');
  }
  const seenIds = new Set();
  return Object.freeze(presets.map((entry) => {
    if (!isPlainRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim() ||
        typeof entry.name !== 'string' || !entry.name.trim() || !isPlainRecord(entry.appearance)) {
      throw new TypeError('Invalid character style preset entry');
    }
    if (seenIds.has(entry.id)) {
      throw new TypeError(`Duplicate character style preset id: ${entry.id}`);
    }
    seenIds.add(entry.id);
    const appearance = {};
    for (const [field, value] of Object.entries(entry.appearance)) {
      if (!Object.hasOwn(optionTable, field) || !isChoiceIndex(optionTable[field], value)) {
        throw new TypeError(`Invalid preset "${entry.id}" value for field "${field}"`);
      }
      appearance[field] = value || 0;
    }
    return Object.freeze({
      id: entry.id,
      name: entry.name,
      appearance: Object.freeze(appearance),
    });
  }));
}

/**
 * Creates a data-driven, zero-DOM / zero-Three.js character profile contract.
 * Callers can override option tables, defaults, presets, nickname rules, or
 * extension validators while preserving strict protocol boundary validation.
 */
export function createCharacterProfileContract(overrides = {}) {
  if (!isPlainRecord(overrides)) {
    throw new TypeError('Contract overrides must be a plain object');
  }

  const schemaVersion = overrides.schemaVersion ?? CHARACTER_V2_SCHEMA_VERSION;
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion < 1) {
    throw new TypeError('schemaVersion must be a positive safe integer');
  }

  const supportedSchemaVersions = Object.freeze(
    Array.isArray(overrides.supportedSchemaVersions)
      ? [...overrides.supportedSchemaVersions]
      : [...CHARACTER_SUPPORTED_SCHEMA_VERSIONS],
  );
  if (supportedSchemaVersions.length === 0 ||
      supportedSchemaVersions.some(v => !Number.isSafeInteger(v) || v < 1) ||
      !supportedSchemaVersions.includes(schemaVersion)) {
    throw new TypeError('supportedSchemaVersions must be a non-empty list of positive integers including schemaVersion');
  }
  const supportedVersionSet = new Set(supportedSchemaVersions);

  const options = assertValidOptionTable(overrides.options ?? DEFAULT_CHOICES, 'options');
  const legacyV1Options = assertValidOptionTable(
    overrides.legacyV1Options ?? PLAYER_APPEARANCE_OPTIONS,
    'legacyV1Options',
  );
  const nicknameRules = assertValidNicknameRules(overrides.nicknameRules ?? CHARACTER_NICKNAME_RULES);

  const baseDefaults = {
    schemaVersion,
    nickname: '',
    ...Object.fromEntries(Object.keys(options).map(field => [field, 0])),
    ...(Object.hasOwn(options, 'backpack') && options.backpack.length > 1 ? { backpack: 1 } : {}),
  };

  if (overrides.defaults !== undefined) {
    if (!isPlainRecord(overrides.defaults)) {
      throw new TypeError('defaults must be a plain object');
    }
    for (const [field, value] of Object.entries(overrides.defaults)) {
      if (field === 'nickname') {
        if (typeof value !== 'string') throw new TypeError('defaults.nickname must be a string');
        baseDefaults.nickname = value;
      } else if (Object.hasOwn(options, field)) {
        if (!isChoiceIndex(options[field], value)) {
          throw new TypeError(`defaults.${field} is out of range`);
        }
        baseDefaults[field] = value || 0;
      } else {
        throw new TypeError(`Unknown default field: ${field}`);
      }
    }
  }
  const defaults = Object.freeze(baseDefaults);

  const presets = freezePresets(overrides.presets ?? DEFAULT_STYLE_PRESET_ENTRIES, options);

  const previewActions = Object.freeze(
    Array.isArray(overrides.previewActions) && overrides.previewActions.length > 0
      ? [...overrides.previewActions]
      : [...CHARACTER_PREVIEW_ACTIONS],
  );
  if (previewActions.some(action => typeof action !== 'string' || !action.trim())) {
    throw new TypeError('previewActions must contain non-empty strings');
  }

  const previewViews = Object.freeze(
    Array.isArray(overrides.previewViews) && overrides.previewViews.length > 0
      ? [...overrides.previewViews]
      : [...CHARACTER_PREVIEW_VIEWS],
  );
  if (previewViews.some(view => typeof view !== 'string' || !view.trim())) {
    throw new TypeError('previewViews must contain non-empty strings');
  }

  const faceFieldList = overrides.faceFields ?? CHARACTER_FACE_FIELDS;
  if (!Array.isArray(faceFieldList) || faceFieldList.some(f => typeof f !== 'string')) {
    throw new TypeError('faceFields must be an array of field names');
  }
  const faceFields = Object.freeze([...faceFieldList]);
  const faceFieldSet = new Set(faceFields);

  const enumColorSlotsSource = overrides.enumColorSlots ?? CHARACTER_ENUM_COLOR_SLOTS;
  if (!isPlainRecord(enumColorSlotsSource)) {
    throw new TypeError('enumColorSlots must be a plain object');
  }
  const enumColorSlots = Object.freeze({ ...enumColorSlotsSource });

  const lockedColorSlots = Object.freeze(
    Array.isArray(overrides.lockedColorSlots)
      ? [...overrides.lockedColorSlots]
      : ['skin', 'iris'],
  );

  const extensionKeys = Object.freeze(
    Array.isArray(overrides.extensionKeys)
      ? [...overrides.extensionKeys]
      : [...CHARACTER_EXTENSION_KEYS],
  );

  const bodyMorphDefaults = isPlainRecord(overrides.bodyMorphDefaults)
    ? Object.freeze({ ...overrides.bodyMorphDefaults })
    : BODY_MORPH_DEFAULTS;

  const colorSlots = Object.freeze(
    Array.isArray(overrides.colorSlots)
      ? [...overrides.colorSlots]
      : [...CHARACTER_COLOR_SLOTS],
  );

  const decodeLegacyAppearance = overrides.decodeLegacyAppearance ?? decodePlayerAppearance;
  if (typeof decodeLegacyAppearance !== 'function') {
    throw new TypeError('decodeLegacyAppearance must be a function');
  }

  const extensionNormalizer = overrides.extensionNormalizer ?? normalizeCharacterExtensions;
  if (typeof extensionNormalizer !== 'function') {
    throw new TypeError('extensionNormalizer must be a function');
  }

  const optionFieldKeys = Object.keys(options);

  function isValidChoice(field, value) {
    return Object.hasOwn(options, field) && isChoiceIndex(options[field], value);
  }

  function validateNickname(raw, rulesOverride) {
    const activeRules = rulesOverride ? assertValidNicknameRules(rulesOverride) : nicknameRules;
    if (typeof raw === 'string' && !raw.trim()) return { ok: false, code: 'NICKNAME_REQUIRED' };
    if (typeof raw !== 'string' || activeRules.controlCharPattern.test(raw)) {
      return { ok: false, code: 'NICKNAME_CHARACTERS' };
    }
    const value = raw.trim();
    if ([...value].length > activeRules.maxLength) return { ok: false, code: 'NICKNAME_TOO_LONG' };
    if (!activeRules.allowedPattern.test(value)) {
      return { ok: false, code: 'NICKNAME_CHARACTERS' };
    }
    return { ok: true, value };
  }

  function normalizeIdentity(raw, { onInvalidExtension = error => console.warn(error.message) } = {}) {
    if (typeof raw === 'string') raw = decodeLegacyAppearance(raw);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...defaults };
    const version = Object.hasOwn(raw, 'schemaVersion')
      ? raw.schemaVersion
      : (Object.hasOwn(raw, 'version') ? raw.version : undefined);
    if (version !== undefined && !supportedVersionSet.has(version)) return { ...defaults };

    const identity = { ...defaults };
    const activeOptions = version === 1 ? legacyV1Options : options;
    for (const [field, values] of Object.entries(activeOptions)) {
      if (!Object.hasOwn(options, field)) continue;
      if (Object.hasOwn(raw, field) && isChoiceIndex(values, raw[field]) && isChoiceIndex(options[field], raw[field])) {
        identity[field] = raw[field] || 0;
      }
    }
    if (Object.hasOwn(raw, 'nickname')) {
      identity.nickname = validateNickname(raw.nickname).value ?? '';
    }
    if (Object.hasOwn(options, 'eyeShape')) {
      const eyeStyle = Object.getOwnPropertyDescriptor(raw, 'eyeStyle')?.value;
      if (isChoiceIndex(options.eyeShape, eyeStyle)) {
        identity.eyeStyle = eyeStyle || 0;
        if (!Object.hasOwn(raw, 'eyeShape')) identity.eyeShape = eyeStyle || 0;
      }
    }
    return {
      ...identity,
      ...extensionNormalizer(raw, { strict: false, onInvalid: onInvalidExtension }),
    };
  }

  function sameVisual(a, b, { ignoreDecal = false } = {}) {
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    return [...optionFieldKeys, ...extensionKeys].every(
      field => (ignoreDecal && field === 'pixelDecal') || JSON.stringify(a[field]) === JSON.stringify(b[field]),
    );
  }

  function createSession({ initial, isNewSave = true, view = previewViews[0], angle = 0 } = {}) {
    const original = normalizeIdentity(initial);
    let identity = original;
    let transaction;
    let action = previewActions[0];
    const past = [];
    const future = [];
    const faceLocked = isNewSave === false;
    const lockedSlotNames = new Set([
      ...lockedColorSlots,
      ...lockedColorSlots.map(slot => `customColors.${slot}`),
      'nickname',
    ]);
    const isLocked = field => faceLocked && (faceFieldSet.has(field) || lockedSlotNames.has(field));
    const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    function remember(previous) {
      if (equal(previous, identity)) return false;
      past.push(previous);
      if (past.length > 64) past.shift();
      future.length = 0;
      return true;
    }

    function updateEdit(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return { ok: false, code: 'INVALID_OPTION' };
      }
      const next = { ...identity };
      for (const [field, value] of Object.entries(patch)) {
        if (field === 'nickname' && isLocked(field) && value !== identity.nickname) {
          return { ok: false, code: 'NICKNAME_LOCKED_AFTER_CREATION' };
        }
        if (Object.hasOwn(options, field)) {
          if (!isChoiceIndex(options[field], value)) return { ok: false, code: 'INVALID_OPTION' };
          if (isLocked(field) && value !== identity[field]) {
            return { ok: false, code: 'FACE_LOCKED_AFTER_CREATION' };
          }
          next[field] = value || 0;
        } else if (extensionKeys.includes(field) || field === 'nickname') {
          if (value === null) {
            delete next[field];
          } else if (field === 'bodyMorph' || field === 'customColors') {
            if (!isPlainRecord(value)) return { ok: false, code: 'INVALID_OPTION' };
            const merged = { ...next[field] };
            for (const slot of Reflect.ownKeys(value)) {
              const descriptor = Object.getOwnPropertyDescriptor(value, slot);
              const known = field === 'bodyMorph'
                ? Object.hasOwn(bodyMorphDefaults, slot)
                : colorSlots.includes(slot);
              if (!Object.hasOwn(descriptor, 'value') || !known) {
                return { ok: false, code: 'INVALID_OPTION' };
              }
              if (descriptor.value === null) delete merged[slot];
              else merged[slot] = descriptor.value;
            }
            next[field] = merged;
          } else {
            next[field] = value;
          }
        } else {
          return { ok: false, code: 'UNKNOWN_OPTION' };
        }
      }
      try {
        Object.assign(next, extensionNormalizer(next));
        if (faceLocked && lockedColorSlots.some(slot => next.customColors?.[slot] !== identity.customColors?.[slot])) {
          return { ok: false, code: 'FACE_LOCKED_AFTER_CREATION' };
        }
        const previous = identity;
        identity = normalizeIdentity(next);
        const changed = transaction ? !equal(previous, identity) : remember(previous);
        return { ok: true, changed };
      } catch {
        return { ok: false, code: 'INVALID_OPTION' };
      }
    }

    function setOption(field, value) {
      const slot = enumColorSlots[field];
      if (slot && Object.hasOwn(identity.customColors ?? {}, slot)) {
        if (isLocked(slot)) return { ok: false, code: 'FACE_LOCKED_AFTER_CREATION' };
        return updateEdit({ [field]: value, customColors: { [slot]: null } });
      }
      return updateEdit({ [field]: value });
    }

    const session = {
      get identity() { return structuredClone(identity); },
      get preview() { return { angle, view, action }; },
      get canUndo() { return past.length > 0; },
      get canRedo() { return future.length > 0; },
      isLocked,
      beginEdit() {
        if (transaction) return false;
        transaction = identity;
        return true;
      },
      updateEdit,
      endEdit({ cancel = false } = {}) {
        if (!transaction) return { ok: true, changed: false };
        const previous = transaction;
        transaction = undefined;
        if (cancel) {
          identity = previous;
          return { ok: true, changed: false };
        }
        return { ok: true, changed: remember(previous) };
      },
      setOption,
      setNickname(value) {
        const result = validateNickname(value);
        return result.ok ? updateEdit({ nickname: result.value }) : result;
      },
      clearNickname: () => updateEdit({ nickname: '' }),
      applyPreset(id) {
        const entry = presets.find(candidate => candidate.id === id);
        return entry ? updateEdit(entry.appearance) : { ok: false, code: 'UNKNOWN_PRESET' };
      },
      resetOption(field) {
        if (typeof field !== 'string') return { ok: false, code: 'UNKNOWN_OPTION' };
        const [group, slot] = field.split('.');
        if (slot && ['bodyMorph', 'customColors'].includes(group)) {
          return updateEdit({ [group]: { [slot]: original[group]?.[slot] ?? null } });
        }
        if (!Object.hasOwn(original, field) && !extensionKeys.includes(field)) {
          return { ok: false, code: 'UNKNOWN_OPTION' };
        }
        const colorSlot = enumColorSlots[field];
        if (colorSlot) {
          return updateEdit({
            [field]: original[field],
            customColors: { [colorSlot]: original.customColors?.[colorSlot] ?? null },
          });
        }
        return updateEdit({ [field]: original[field] ?? null });
      },
      undo() {
        if (transaction || !past.length) return false;
        future.push(identity);
        identity = past.pop();
        return true;
      },
      redo() {
        if (transaction || !future.length) return false;
        past.push(identity);
        identity = future.pop();
        return true;
      },
      setAngle(value) {
        if (!Number.isFinite(value)) return false;
        angle = ((value % 360) + 360) % 360;
        return true;
      },
      setView(value) {
        if (!previewViews.includes(value)) return false;
        view = value;
        return true;
      },
      setAction(value) {
        if (!previewActions.includes(value)) return false;
        action = value;
        return true;
      },
    };
    session.setAngle(angle);
    if (!session.setView(view)) view = previewViews[0];
    return session;
  }

  return Object.freeze({
    schemaVersion,
    supportedSchemaVersions,
    options,
    legacyV1Options,
    defaults,
    presets,
    previewActions,
    previewViews,
    faceFields,
    enumColorSlots,
    nicknameRules,
    isValidChoice,
    validateNickname,
    normalizeIdentity,
    sameVisual,
    createSession,
  });
}

export const DEFAULT_CHARACTER_PROFILE_CONTRACT = createCharacterProfileContract();

export const CHARACTER_V2_OPTIONS = DEFAULT_CHARACTER_PROFILE_CONTRACT.options;
export const DEFAULT_CHARACTER_IDENTITY_V2 = DEFAULT_CHARACTER_PROFILE_CONTRACT.defaults;
export const CHARACTER_STYLE_PRESETS = DEFAULT_CHARACTER_PROFILE_CONTRACT.presets;

export function validateCharacterNickname(raw, rules) {
  return DEFAULT_CHARACTER_PROFILE_CONTRACT.validateNickname(raw, rules);
}

export function normalizeCharacterIdentityV2(raw, options) {
  return DEFAULT_CHARACTER_PROFILE_CONTRACT.normalizeIdentity(raw, options);
}

export function sameCharacterVisual(a, b, options) {
  return DEFAULT_CHARACTER_PROFILE_CONTRACT.sameVisual(a, b, options);
}

export function createCharacterCreationSession(options) {
  return DEFAULT_CHARACTER_PROFILE_CONTRACT.createSession(options);
}
