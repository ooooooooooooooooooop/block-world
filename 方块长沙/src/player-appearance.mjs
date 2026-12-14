// Version 1 stores the option index for each field. Keep the field and option
// order stable so a saved avatar always describes the same character.
export const PLAYER_APPEARANCE_OPTIONS = Object.freeze({
  eyeShape: Object.freeze(['classic', 'wide', 'tall']),
  eyeSpacing: Object.freeze(['classic', 'close', 'far']),
  mouthShape: Object.freeze(['classic', 'wide', 'open']),
  skinTone: Object.freeze([0xd9aa84, 0xe8c09c, 0xb98262, 0xc99773, 0x95644e, 0x71483b]),
  hairStyle: Object.freeze(['short', 'ponytail', 'swept', 'crop', 'bun', 'bob']),
  hairColor: Object.freeze([0x302923, 0x4b332a, 0x65452f, 0x211d24, 0x89817b, 0x966747]),
  shirtColor: Object.freeze([0x4d88b2, 0x459d9a, 0xad704f, 0x8e81b0, 0x627952, 0xb65861]),
});

const fields = Object.keys(PLAYER_APPEARANCE_OPTIONS);
const prefix = 'p1-';

export const DEFAULT_PLAYER_APPEARANCE = Object.freeze(
  Object.fromEntries(fields.map(field => [field, 0])),
);

function validChoice(field, value) {
  return Number.isInteger(value) && value >= 0 && value < PLAYER_APPEARANCE_OPTIONS[field].length;
}

export function normalizePlayerAppearance(value) {
  if (value == null || typeof value !== 'object') return {...DEFAULT_PLAYER_APPEARANCE};
  return Object.fromEntries(fields.map(field => {
    const choice = Object.hasOwn(value, field) ? value[field] : undefined;
    return [field, validChoice(field, choice) ? choice || 0 : DEFAULT_PLAYER_APPEARANCE[field]];
  }));
}

export function encodePlayerAppearance(value) {
  const appearance = normalizePlayerAppearance(value);
  return prefix + fields.map(field => appearance[field]).join('');
}

export function decodePlayerAppearance(code) {
  if (typeof code !== 'string' || !/^p1-[0-9]{7}$/.test(code) || code.length !== prefix.length + fields.length) {
    return {...DEFAULT_PLAYER_APPEARANCE};
  }
  const choices = fields.map((field, index) => [field, Number(code[prefix.length + index])]);
  if (choices.some(([field, value]) => !validChoice(field, value))) return {...DEFAULT_PLAYER_APPEARANCE};
  return Object.fromEntries(choices);
}
