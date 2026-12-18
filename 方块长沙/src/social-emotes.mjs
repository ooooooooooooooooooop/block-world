/**
 * Social Emotes, 8x8 Pixel Face Grids, and Consent-First Pair Interaction State Machine.
 *
 * Engine redlines:
 * - No frame-driver or timer calls anywhere in source.
 * - Time is strictly driven by caller-supplied `t` or `dt`.
 * - `applyEmotePose` only mutates existing joint rotations; never adds or removes meshes.
 */

const DEFAULT_BASE_JOINT = Object.freeze({ x: 0, y: 0, z: 0 });

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function finiteOr(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function smoothstep01(u) {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
}

function vec3(x = 0, y = 0, z = 0) {
  return { x: finiteOr(x, 0), y: finiteOr(y, 0), z: finiteOr(z, 0) };
}

function cloneVec3(v) {
  if (!v || typeof v !== 'object') return vec3(0, 0, 0);
  return vec3(v.x, v.y, v.z);
}

function lerpVec3(a, b, alpha) {
  const t = clamp(alpha, 0, 1);
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

function normalizeBasePose(base) {
  const src = base && typeof base === 'object' ? base : {};
  const pairOf = (arr) => [
    cloneVec3(Array.isArray(arr) ? arr[0] : DEFAULT_BASE_JOINT),
    cloneVec3(Array.isArray(arr) ? arr[1] : DEFAULT_BASE_JOINT),
  ];
  return {
    arms: pairOf(src.arms),
    elbows: pairOf(src.elbows),
    palms: pairOf(src.palms),
    legs: pairOf(src.legs),
    knees: pairOf(src.knees),
    head: cloneVec3(src.head),
    torsoLean: cloneVec3(src.torsoLean),
  };
}

function clonePose(pose) {
  return {
    arms: [cloneVec3(pose.arms[0]), cloneVec3(pose.arms[1])],
    elbows: [cloneVec3(pose.elbows[0]), cloneVec3(pose.elbows[1])],
    palms: [cloneVec3(pose.palms[0]), cloneVec3(pose.palms[1])],
    legs: [cloneVec3(pose.legs[0]), cloneVec3(pose.legs[1])],
    knees: [cloneVec3(pose.knees[0]), cloneVec3(pose.knees[1])],
    head: cloneVec3(pose.head),
    torsoLean: cloneVec3(pose.torsoLean),
  };
}

function kf(t, spec = {}) {
  return Object.freeze({
    t: clamp(t, 0, 1),
    arms: Object.freeze([
      Object.freeze(vec3(...(spec.arms?.[0] ?? [0, 0, 0]))),
      Object.freeze(vec3(...(spec.arms?.[1] ?? [0, 0, 0]))),
    ]),
    elbows: Object.freeze([
      Object.freeze(vec3(...(spec.elbows?.[0] ?? [0, 0, 0]))),
      Object.freeze(vec3(...(spec.elbows?.[1] ?? [0, 0, 0]))),
    ]),
    palms: Object.freeze([
      Object.freeze(vec3(...(spec.palms?.[0] ?? [0, 0, 0]))),
      Object.freeze(vec3(...(spec.palms?.[1] ?? [0, 0, 0]))),
    ]),
    legs: Object.freeze([
      Object.freeze(vec3(...(spec.legs?.[0] ?? [0, 0, 0]))),
      Object.freeze(vec3(...(spec.legs?.[1] ?? [0, 0, 0]))),
    ]),
    knees: Object.freeze([
      Object.freeze(vec3(...(spec.knees?.[0] ?? [0, 0, 0]))),
      Object.freeze(vec3(...(spec.knees?.[1] ?? [0, 0, 0]))),
    ]),
    head: Object.freeze(vec3(...(spec.head ?? [0, 0, 0]))),
    torsoLean: Object.freeze(vec3(...(spec.torsoLean ?? [0, 0, 0]))),
  });
}

function ff(t, eyes = 'neutral', mouth = 'neutral') {
  return Object.freeze({ t: clamp(t, 0, 1), eyes, mouth });
}

function makeEmote(def) {
  return Object.freeze({
    id: def.id,
    zh: def.zh,
    en: def.en,
    durationS: def.durationS,
    loop: Boolean(def.loop),
    upperBodyOnly: Boolean(def.upperBodyOnly),
    pair: Boolean(def.pair),
    highFreq: Boolean(def.highFreq),
    season: def.season ?? null,
    changsha: Boolean(def.changsha),
    bodyKeyframes: Object.freeze(def.bodyKeyframes),
    faceFrames: Object.freeze(def.faceFrames),
  });
}

/**
 * 8x8 pixel grids for facial expressions (eyes and mouths).
 * '.' = transparent/background, '#' = active pixel.
 */
export const FACE_PIXEL_GRIDS = Object.freeze({
  eyes: Object.freeze({
    neutral: Object.freeze([
      '........',
      '..####..',
      '.######.',
      '.##..##.',
      '.######.',
      '.######.',
      '..####..',
      '........',
    ]),
    happy: Object.freeze([
      '........',
      '........',
      '..####..',
      '.##..##.',
      '##....##',
      '........',
      '........',
      '........',
    ]),
    blink: Object.freeze([
      '........',
      '........',
      '........',
      '.######.',
      '.######.',
      '........',
      '........',
      '........',
    ]),
    wide: Object.freeze([
      '..####..',
      '.######.',
      '###..###',
      '###..###',
      '########',
      '.######.',
      '..####..',
      '........',
    ]),
    wink: Object.freeze([
      '........',
      '........',
      '..####..',
      '.##..##.',
      '........',
      '..####..',
      '........',
      '........',
    ]),
    squint: Object.freeze([
      '........',
      '........',
      '.##.....',
      '...##...',
      '.....##.',
      '...##...',
      '.##.....',
      '........',
    ]),
    heart: Object.freeze([
      '........',
      '.##..##.',
      '########',
      '########',
      '.######.',
      '..####..',
      '...##...',
      '........',
    ]),
    determined: Object.freeze([
      '........',
      '##......',
      '.######.',
      '.##..##.',
      '.######.',
      '..####..',
      '........',
      '........',
    ]),
  }),
  mouth: Object.freeze({
    neutral: Object.freeze([
      '........',
      '........',
      '........',
      '..####..',
      '..####..',
      '........',
      '........',
      '........',
    ]),
    smile: Object.freeze([
      '........',
      '........',
      '.##..##.',
      '..####..',
      '...##...',
      '........',
      '........',
      '........',
    ]),
    grin: Object.freeze([
      '........',
      '........',
      '########',
      '.######.',
      '..####..',
      '........',
      '........',
      '........',
    ]),
    open: Object.freeze([
      '........',
      '..####..',
      '.######.',
      '.##..##.',
      '.##..##.',
      '..####..',
      '........',
      '........',
    ]),
    o: Object.freeze([
      '........',
      '...##...',
      '..####..',
      '..#..#..',
      '..####..',
      '...##...',
      '........',
      '........',
    ]),
    smirk: Object.freeze([
      '........',
      '........',
      '.....##.',
      '..####..',
      '........',
      '........',
      '........',
      '........',
    ]),
    slurp: Object.freeze([
      '........',
      '...##...',
      '..#..#..',
      '...##...',
      '..####..',
      '...##...',
      '........',
      '........',
    ]),
    flat: Object.freeze([
      '........',
      '........',
      '........',
      '.######.',
      '........',
      '........',
      '........',
      '........',
    ]),
  }),
});

export const EMOTES = Object.freeze([
  // --- General Daily Emotes ---
  makeEmote({
    id: 'wave',
    zh: '挥手',
    en: 'Wave',
    durationS: 1.8,
    loop: true,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.08, 0, -0.06], [0.22, 0, 2.15]], elbows: [[0.15, 0, 0], [0.35, 0, 0]], palms: [[0, 0, 0], [0, 0, -0.22]], head: [0.04, -0.1, 0.06], torsoLean: [0, 0, -0.04] }),
      kf(0.25, { arms: [[0.08, 0, -0.06], [0.25, 0, 2.48]], elbows: [[0.15, 0, 0], [0.48, 0, 0]], palms: [[0, 0, 0], [0, 0, 0.28]], head: [0.05, -0.12, 0.08], torsoLean: [0, 0, -0.05] }),
      kf(0.5, { arms: [[0.08, 0, -0.06], [0.22, 0, 2.08]], elbows: [[0.15, 0, 0], [0.3, 0, 0]], palms: [[0, 0, 0], [0, 0, -0.26]], head: [0.04, -0.08, 0.04], torsoLean: [0, 0, -0.03] }),
      kf(0.75, { arms: [[0.08, 0, -0.06], [0.26, 0, 2.46]], elbows: [[0.15, 0, 0], [0.45, 0, 0]], palms: [[0, 0, 0], [0, 0, 0.25]], head: [0.05, -0.12, 0.08], torsoLean: [0, 0, -0.05] }),
      kf(1, { arms: [[0.08, 0, -0.06], [0.22, 0, 2.15]], elbows: [[0.15, 0, 0], [0.35, 0, 0]], palms: [[0, 0, 0], [0, 0, -0.22]], head: [0.04, -0.1, 0.06], torsoLean: [0, 0, -0.04] }),
    ],
    faceFrames: [ff(0, 'happy', 'smile'), ff(0.5, 'happy', 'grin'), ff(1, 'happy', 'smile')],
  }),
  makeEmote({
    id: 'nod',
    zh: '点头',
    en: 'Nod',
    durationS: 1.1,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { head: [0, 0, 0], torsoLean: [0, 0, 0] }),
      kf(0.25, { head: [-0.36, 0, 0], torsoLean: [-0.04, 0, 0], arms: [[0.05, 0, 0], [0.05, 0, 0]] }),
      kf(0.5, { head: [0.04, 0, 0], torsoLean: [0, 0, 0] }),
      kf(0.75, { head: [-0.3, 0, 0], torsoLean: [-0.03, 0, 0] }),
      kf(1, { head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'neutral', 'smile'), ff(0.5, 'happy', 'smile'), ff(1, 'neutral', 'smile')],
  }),
  makeEmote({
    id: 'shake-head',
    zh: '摇头',
    en: 'Shake Head',
    durationS: 1.2,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { head: [0, 0, 0], arms: [[0, 0, -0.05], [0, 0, 0.05]] }),
      kf(0.22, { head: [0, 0.42, 0.04], torsoLean: [0, 0.05, 0] }),
      kf(0.5, { head: [0, -0.44, -0.04], torsoLean: [0, -0.05, 0] }),
      kf(0.78, { head: [0, 0.28, 0.02], torsoLean: [0, 0.03, 0] }),
      kf(1, { head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'neutral', 'flat'), ff(0.5, 'squint', 'flat'), ff(1, 'neutral', 'neutral')],
  }),
  makeEmote({
    id: 'clap',
    zh: '鼓掌',
    en: 'Clap',
    durationS: 1.4,
    loop: true,
    upperBodyOnly: true,
    pair: false,
    highFreq: true,
    bodyKeyframes: [
      kf(0, { arms: [[1.15, 0, 0.36], [1.15, 0, -0.36]], elbows: [[0.92, 0, 0], [0.92, 0, 0]], palms: [[0, 0.2, 0], [0, -0.2, 0]], head: [-0.04, 0, 0.04] }),
      kf(0.25, { arms: [[1.28, 0, 0.52], [1.28, 0, -0.52]], elbows: [[0.98, 0, 0], [0.98, 0, 0]], palms: [[0, 0.1, 0], [0, -0.1, 0]], head: [0.02, 0, 0] }),
      kf(0.5, { arms: [[1.15, 0, 0.28], [1.15, 0, -0.28]], elbows: [[0.86, 0, 0], [0.86, 0, 0]], palms: [[0, 0.24, 0], [0, -0.24, 0]], head: [-0.04, 0, -0.04] }),
      kf(0.75, { arms: [[1.28, 0, 0.52], [1.28, 0, -0.52]], elbows: [[0.98, 0, 0], [0.98, 0, 0]], palms: [[0, 0.1, 0], [0, -0.1, 0]], head: [0.02, 0, 0] }),
      kf(1, { arms: [[1.15, 0, 0.36], [1.15, 0, -0.36]], elbows: [[0.92, 0, 0], [0.92, 0, 0]], palms: [[0, 0.2, 0], [0, -0.2, 0]], head: [-0.04, 0, 0.04] }),
    ],
    faceFrames: [ff(0, 'happy', 'smile'), ff(0.5, 'happy', 'grin'), ff(1, 'happy', 'smile')],
  }),
  makeEmote({
    id: 'heart',
    zh: '比心',
    en: 'Finger Heart',
    durationS: 2.0,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.2, 0, -0.2], [0.2, 0, 0.2]], elbows: [[0.3, 0, 0], [0.3, 0, 0]] }),
      kf(0.3, { arms: [[0.45, 0, -2.42], [0.45, 0, 2.42]], elbows: [[1.32, 0, -0.25], [1.32, 0, 0.25]], palms: [[0.2, 0, -0.35], [0.2, 0, 0.35]], head: [0.06, 0, 0.08], torsoLean: [0.05, 0, 0] }),
      kf(0.75, { arms: [[0.48, 0, -2.46], [0.48, 0, 2.46]], elbows: [[1.36, 0, -0.25], [1.36, 0, 0.25]], palms: [[0.22, 0, -0.38], [0.22, 0, 0.38]], head: [0.08, 0, 0.1], torsoLean: [0.06, 0, 0] }),
      kf(1, { arms: [[0.15, 0, -0.15], [0.15, 0, 0.15]], elbows: [[0.2, 0, 0], [0.2, 0, 0]], head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'happy', 'smile'), ff(0.35, 'heart', 'grin'), ff(0.85, 'happy', 'smile'), ff(1, 'neutral', 'smile')],
  }),
  makeEmote({
    id: 'thumbs-up',
    zh: '点赞',
    en: 'Thumbs Up',
    durationS: 1.6,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.08, 0, -0.05], [0.35, 0, 0.08]], elbows: [[0.1, 0, 0], [0.3, 0, 0]] }),
      kf(0.3, { arms: [[0.08, 0, -0.05], [1.28, 0, 0.18]], elbows: [[0.1, 0, 0], [0.88, 0, 0]], palms: [[0, 0, 0], [0, -0.55, 0.25]], head: [-0.14, -0.06, 0], torsoLean: [-0.04, 0.05, 0] }),
      kf(0.7, { arms: [[0.08, 0, -0.05], [1.34, 0, 0.2]], elbows: [[0.1, 0, 0], [0.84, 0, 0]], palms: [[0, 0, 0], [0, -0.58, 0.28]], head: [-0.04, -0.06, 0], torsoLean: [-0.03, 0.05, 0] }),
      kf(1, { arms: [[0, 0, 0], [0.2, 0, 0.05]], elbows: [[0, 0, 0], [0.2, 0, 0]], head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'happy', 'smile'), ff(0.4, 'wink', 'grin'), ff(1, 'neutral', 'smile')],
  }),
  makeEmote({
    id: 'salute-bow',
    zh: '作揖',
    en: 'Cupped-Fist Bow',
    durationS: 2.0,
    loop: false,
    upperBodyOnly: false,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.3, 0, 0.15], [0.3, 0, -0.15]], elbows: [[0.4, 0, 0], [0.4, 0, 0]] }),
      kf(0.32, { arms: [[1.15, 0, 0.46], [1.15, 0, -0.46]], elbows: [[1.25, 0, 0], [1.25, 0, 0]], palms: [[0.2, 0.3, 0], [0.2, -0.3, 0]], torsoLean: [-0.26, 0, 0], head: [-0.18, 0, 0], legs: [[0.06, 0, 0], [0.06, 0, 0]], knees: [[-0.08, 0, 0], [-0.08, 0, 0]] }),
      kf(0.68, { arms: [[1.22, 0, 0.46], [1.22, 0, -0.46]], elbows: [[1.28, 0, 0], [1.28, 0, 0]], palms: [[0.24, 0.3, 0], [0.24, -0.3, 0]], torsoLean: [-0.28, 0, 0], head: [-0.2, 0, 0], legs: [[0.06, 0, 0], [0.06, 0, 0]], knees: [[-0.08, 0, 0], [-0.08, 0, 0]] }),
      kf(1, { arms: [[0.1, 0, 0], [0.1, 0, 0]], elbows: [[0.1, 0, 0], [0.1, 0, 0]], torsoLean: [0, 0, 0], head: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'neutral', 'smile'), ff(0.45, 'happy', 'smile'), ff(1, 'neutral', 'smile')],
  }),
  makeEmote({
    id: 'shrug',
    zh: '耸肩',
    en: 'Shrug',
    durationS: 1.5,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.15, 0, -0.1], [0.15, 0, 0.1]], elbows: [[0.25, 0, 0], [0.25, 0, 0]] }),
      kf(0.32, { arms: [[0.42, 0, -0.58], [0.42, 0, 0.58]], elbows: [[1.15, 0, -0.25], [1.15, 0, 0.25]], palms: [[0.18, -0.85, -0.2], [0.18, 0.85, 0.2]], head: [0.06, 0, 0.18], torsoLean: [0.04, 0, 0] }),
      kf(0.7, { arms: [[0.4, 0, -0.54], [0.4, 0, 0.54]], elbows: [[1.12, 0, -0.22], [1.12, 0, 0.22]], palms: [[0.16, -0.82, -0.18], [0.16, 0.82, 0.18]], head: [0.05, 0, 0.16] }),
      kf(1, { arms: [[0.1, 0, -0.05], [0.1, 0, 0.05]], elbows: [[0.1, 0, 0], [0.1, 0, 0]], head: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'neutral', 'smirk'), ff(0.45, 'wide', 'smirk'), ff(1, 'neutral', 'neutral')],
  }),
  makeEmote({
    id: 'facepalm-laugh',
    zh: '捂脸笑',
    en: 'Laughing Facepalm',
    durationS: 1.9,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.2, 0, -0.08], [0.6, 0, 0.1]], elbows: [[0.3, 0, 0], [0.7, 0, 0]] }),
      kf(0.28, { arms: [[0.25, 0, -0.1], [1.88, 0, -0.24]], elbows: [[0.4, 0, 0], [1.62, 0, 0]], palms: [[0, 0, 0], [0.25, 0, 0.15]], head: [-0.22, -0.08, 0.1], torsoLean: [-0.1, 0, 0] }),
      kf(0.55, { arms: [[0.3, 0, -0.12], [1.94, 0, -0.26]], elbows: [[0.45, 0, 0], [1.68, 0, 0]], palms: [[0, 0, 0], [0.3, 0, 0.18]], head: [-0.12, 0.06, -0.08], torsoLean: [0.06, 0, 0] }),
      kf(0.78, { arms: [[0.24, 0, -0.1], [1.84, 0, -0.22]], elbows: [[0.38, 0, 0], [1.58, 0, 0]], head: [-0.2, -0.06, 0.08], torsoLean: [-0.08, 0, 0] }),
      kf(1, { arms: [[0.1, 0, 0], [0.2, 0, 0]], elbows: [[0.1, 0, 0], [0.2, 0, 0]], head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'happy', 'grin'), ff(0.4, 'squint', 'open'), ff(0.8, 'happy', 'grin'), ff(1, 'happy', 'smile')],
  }),
  makeEmote({
    id: 'stretch',
    zh: '伸懒腰',
    en: 'Big Stretch',
    durationS: 2.4,
    loop: false,
    upperBodyOnly: false,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.2, 0, -0.1], [0.2, 0, 0.1]], elbows: [[0.2, 0, 0], [0.2, 0, 0]] }),
      kf(0.35, { arms: [[2.72, 0, -0.34], [2.72, 0, 0.34]], elbows: [[0.15, 0, 0], [0.15, 0, 0]], palms: [[0.2, 0, 0], [0.2, 0, 0]], torsoLean: [0.12, 0, 0], head: [0.18, 0, 0], legs: [[-0.06, 0, 0], [-0.06, 0, 0]] }),
      kf(0.7, { arms: [[2.8, 0, -0.4], [2.8, 0, 0.4]], elbows: [[0.1, 0, 0], [0.1, 0, 0]], torsoLean: [0.14, 0, 0.05], head: [0.2, 0, -0.06] }),
      kf(1, { arms: [[0.08, 0, -0.04], [0.08, 0, 0.04]], elbows: [[0.1, 0, 0], [0.1, 0, 0]], torsoLean: [0, 0, 0], head: [0, 0, 0], legs: [[0, 0, 0], [0, 0, 0]] }),
    ],
    faceFrames: [ff(0, 'neutral', 'neutral'), ff(0.35, 'squint', 'open'), ff(0.75, 'happy', 'smile'), ff(1, 'neutral', 'smile')],
  }),
  makeEmote({
    id: 'stomp-warm',
    zh: '跺脚取暖',
    en: 'Stomp to Warm Up',
    durationS: 1.8,
    loop: true,
    upperBodyOnly: false,
    pair: false,
    highFreq: true,
    bodyKeyframes: [
      kf(0, { arms: [[0.92, 0, 0.48], [0.92, 0, -0.48]], elbows: [[1.35, 0, 0], [1.35, 0, 0]], legs: [[0.42, 0, 0], [-0.04, 0, 0]], knees: [[-0.72, 0, 0], [0, 0, 0]], torsoLean: [-0.08, 0, 0.04] }),
      kf(0.25, { arms: [[0.96, 0, 0.52], [0.96, 0, -0.52]], elbows: [[1.4, 0, 0], [1.4, 0, 0]], legs: [[0, 0, 0], [0, 0, 0]], knees: [[-0.08, 0, 0], [-0.08, 0, 0]], torsoLean: [-0.1, 0, 0] }),
      kf(0.5, { arms: [[0.92, 0, 0.48], [0.92, 0, -0.48]], elbows: [[1.35, 0, 0], [1.35, 0, 0]], legs: [[-0.04, 0, 0], [0.42, 0, 0]], knees: [[0, 0, 0], [-0.72, 0, 0]], torsoLean: [-0.08, 0, -0.04] }),
      kf(0.75, { arms: [[0.96, 0, 0.52], [0.96, 0, -0.52]], elbows: [[1.4, 0, 0], [1.4, 0, 0]], legs: [[0, 0, 0], [0, 0, 0]], knees: [[-0.08, 0, 0], [-0.08, 0, 0]], torsoLean: [-0.1, 0, 0] }),
      kf(1, { arms: [[0.92, 0, 0.48], [0.92, 0, -0.48]], elbows: [[1.35, 0, 0], [1.35, 0, 0]], legs: [[0.42, 0, 0], [-0.04, 0, 0]], knees: [[-0.72, 0, 0], [0, 0, 0]], torsoLean: [-0.08, 0, 0.04] }),
    ],
    faceFrames: [ff(0, 'squint', 'o'), ff(0.5, 'determined', 'o'), ff(1, 'squint', 'o')],
  }),
  makeEmote({
    id: 'fan-hand',
    zh: '扇风',
    en: 'Fan Self',
    durationS: 1.6,
    loop: true,
    upperBodyOnly: true,
    pair: false,
    highFreq: true,
    bodyKeyframes: [
      kf(0, { arms: [[0.06, 0, -0.04], [1.28, 0, 0.14]], elbows: [[0.1, 0, 0], [1.42, 0, 0]], palms: [[0, 0, 0], [0.35, 0, -0.35]], head: [0.06, -0.08, 0] }),
      kf(0.25, { arms: [[0.06, 0, -0.04], [1.38, 0, 0.24]], elbows: [[0.1, 0, 0], [1.54, 0, 0]], palms: [[0, 0, 0], [-0.32, 0, 0.35]], head: [0.08, -0.1, 0.04] }),
      kf(0.5, { arms: [[0.06, 0, -0.04], [1.26, 0, 0.12]], elbows: [[0.1, 0, 0], [1.38, 0, 0]], palms: [[0, 0, 0], [0.38, 0, -0.32]], head: [0.06, -0.06, 0] }),
      kf(0.75, { arms: [[0.06, 0, -0.04], [1.38, 0, 0.24]], elbows: [[0.1, 0, 0], [1.54, 0, 0]], palms: [[0, 0, 0], [-0.32, 0, 0.35]], head: [0.08, -0.1, 0.04] }),
      kf(1, { arms: [[0.06, 0, -0.04], [1.28, 0, 0.14]], elbows: [[0.1, 0, 0], [1.42, 0, 0]], palms: [[0, 0, 0], [0.35, 0, -0.35]], head: [0.06, -0.08, 0] }),
    ],
    faceFrames: [ff(0, 'squint', 'o'), ff(0.5, 'neutral', 'o'), ff(1, 'squint', 'o')],
  }),
  makeEmote({
    id: 'squat-rest',
    zh: '蹲下歇脚',
    en: 'Squat & Rest',
    durationS: 2.6,
    loop: true,
    upperBodyOnly: false,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.78, 0, 0.08], [0.78, 0, -0.08]], elbows: [[1.05, 0, 0], [1.05, 0, 0]], legs: [[1.15, 0, -0.12], [1.15, 0, 0.12]], knees: [[-1.45, 0, 0], [-1.45, 0, 0]], torsoLean: [-0.26, 0, 0], head: [0.16, 0, 0] }),
      kf(0.5, { arms: [[0.82, 0, 0.1], [0.82, 0, -0.1]], elbows: [[1.12, 0, 0], [1.12, 0, 0]], legs: [[1.18, 0, -0.14], [1.18, 0, 0.14]], knees: [[-1.48, 0, 0], [-1.48, 0, 0]], torsoLean: [-0.29, 0.04, 0], head: [0.18, -0.12, 0.04] }),
      kf(1, { arms: [[0.78, 0, 0.08], [0.78, 0, -0.08]], elbows: [[1.05, 0, 0], [1.05, 0, 0]], legs: [[1.15, 0, -0.12], [1.15, 0, 0.12]], knees: [[-1.45, 0, 0], [-1.45, 0, 0]], torsoLean: [-0.26, 0, 0], head: [0.16, 0, 0] }),
    ],
    faceFrames: [ff(0, 'neutral', 'smile'), ff(0.5, 'happy', 'smile'), ff(1, 'neutral', 'smile')],
  }),
  makeEmote({
    id: 'check-phone',
    zh: '看手机',
    en: 'Check Phone',
    durationS: 2.4,
    loop: true,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.14, 0, -0.04], [0.95, 0, -0.18]], elbows: [[0.2, 0, 0], [1.35, 0, 0]], palms: [[0, 0, 0], [0.22, -0.3, 0]], head: [-0.34, -0.06, 0], torsoLean: [-0.05, 0, 0] }),
      kf(0.5, { arms: [[0.14, 0, -0.04], [0.98, 0, -0.16]], elbows: [[0.2, 0, 0], [1.38, 0, 0]], palms: [[0, 0, 0], [0.28, -0.32, 0.05]], head: [-0.38, 0.04, 0], torsoLean: [-0.06, 0, 0] }),
      kf(1, { arms: [[0.14, 0, -0.04], [0.95, 0, -0.18]], elbows: [[0.2, 0, 0], [1.35, 0, 0]], palms: [[0, 0, 0], [0.22, -0.3, 0]], head: [-0.34, -0.06, 0], torsoLean: [-0.05, 0, 0] }),
    ],
    faceFrames: [ff(0, 'neutral', 'neutral'), ff(0.5, 'neutral', 'smirk'), ff(1, 'neutral', 'neutral')],
  }),
  makeEmote({
    id: 'look-around',
    zh: '等人张望',
    en: 'Look Around',
    durationS: 2.4,
    loop: true,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.08, 0, -0.06], [1.72, 0, 0.14]], elbows: [[0.15, 0, 0], [1.55, 0, 0]], palms: [[0, 0, 0], [-0.25, 0, 0]], head: [0.06, 0, 0], torsoLean: [-0.04, 0, 0] }),
      kf(0.3, { arms: [[0.08, 0, -0.06], [1.76, 0, 0.18]], elbows: [[0.15, 0, 0], [1.58, 0, 0]], palms: [[0, 0, 0], [-0.25, 0, 0]], head: [0.08, 0.48, 0], torsoLean: [-0.05, 0.16, 0] }),
      kf(0.7, { arms: [[0.08, 0, -0.06], [1.72, 0, 0.12]], elbows: [[0.15, 0, 0], [1.52, 0, 0]], palms: [[0, 0, 0], [-0.25, 0, 0]], head: [0.08, -0.48, 0], torsoLean: [-0.05, -0.16, 0] }),
      kf(1, { arms: [[0.08, 0, -0.06], [1.72, 0, 0.14]], elbows: [[0.15, 0, 0], [1.55, 0, 0]], palms: [[0, 0, 0], [-0.25, 0, 0]], head: [0.06, 0, 0], torsoLean: [-0.04, 0, 0] }),
    ],
    faceFrames: [ff(0, 'wide', 'neutral'), ff(0.5, 'wide', 'o'), ff(1, 'wide', 'neutral')],
  }),
  makeEmote({
    id: 'wipe-sweat',
    zh: '擦汗',
    en: 'Wipe Sweat',
    durationS: 1.7,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.06, 0, 0], [0.5, 0, 0.1]], elbows: [[0.1, 0, 0], [0.6, 0, 0]] }),
      kf(0.3, { arms: [[0.06, 0, 0], [1.94, 0, -0.28]], elbows: [[0.1, 0, 0], [1.62, 0, 0]], palms: [[0, 0, 0], [0.15, 0.3, 0]], head: [0.12, 0.14, -0.08], torsoLean: [0.04, 0, 0] }),
      kf(0.65, { arms: [[0.06, 0, 0], [1.85, 0, 0.44]], elbows: [[0.1, 0, 0], [1.48, 0, 0]], palms: [[0, 0, 0], [-0.1, -0.2, 0.25]], head: [0.08, -0.16, 0.06], torsoLean: [-0.02, 0, 0] }),
      kf(1, { arms: [[0, 0, 0], [0.18, 0, 0.08]], elbows: [[0, 0, 0], [0.2, 0, 0]], head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'squint', 'flat'), ff(0.6, 'happy', 'o'), ff(1, 'neutral', 'smile')],
  }),
  makeEmote({
    id: 'fist-salute',
    zh: '抱拳致意',
    en: 'Fist-Palm Salute',
    durationS: 1.8,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.4, 0, 0.15], [0.4, 0, -0.15]], elbows: [[0.5, 0, 0], [0.5, 0, 0]] }),
      kf(0.35, { arms: [[1.15, 0, 0.45], [1.15, 0, -0.45]], elbows: [[1.32, 0, 0], [1.32, 0, 0]], palms: [[0.15, 0.4, 0], [0.15, -0.4, 0]], head: [-0.14, 0, 0], torsoLean: [-0.08, 0, 0] }),
      kf(0.7, { arms: [[1.28, 0, 0.42], [1.28, 0, -0.42]], elbows: [[1.18, 0, 0], [1.18, 0, 0]], head: [-0.16, 0, 0], torsoLean: [-0.1, 0, 0] }),
      kf(1, { arms: [[0.08, 0, 0], [0.08, 0, 0]], elbows: [[0.1, 0, 0], [0.1, 0, 0]], head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'determined', 'smile'), ff(0.5, 'happy', 'smile'), ff(1, 'neutral', 'smile')],
  }),
  makeEmote({
    id: 'spread-hands',
    zh: '摊手',
    en: 'Open Palms',
    durationS: 1.5,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.2, 0, -0.1], [0.2, 0, 0.1]], elbows: [[0.3, 0, 0], [0.3, 0, 0]] }),
      kf(0.35, { arms: [[0.76, 0, -0.78], [0.76, 0, 0.78]], elbows: [[0.65, 0, -0.2], [0.65, 0, 0.2]], palms: [[0.2, -0.9, 0], [0.2, 0.9, 0]], head: [0.06, 0, -0.12] }),
      kf(0.72, { arms: [[0.78, 0, -0.82], [0.78, 0, 0.82]], elbows: [[0.62, 0, -0.22], [0.62, 0, 0.22]], palms: [[0.22, -0.92, 0], [0.22, 0.92, 0]], head: [0.06, 0, -0.14] }),
      kf(1, { arms: [[0.08, 0, 0], [0.08, 0, 0]], elbows: [[0.1, 0, 0], [0.1, 0, 0]], head: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'neutral', 'smirk'), ff(0.5, 'wide', 'smirk'), ff(1, 'neutral', 'neutral')],
  }),
  makeEmote({
    id: 'cheer',
    zh: '欢呼',
    en: 'Cheer',
    durationS: 1.8,
    loop: true,
    upperBodyOnly: false,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[2.42, 0, -0.42], [2.42, 0, 0.42]], elbows: [[0.32, 0, 0], [0.32, 0, 0]], legs: [[0.1, 0, 0], [0.1, 0, 0]], knees: [[-0.22, 0, 0], [-0.22, 0, 0]], head: [0.16, 0, 0], torsoLean: [0.06, 0, 0] }),
      kf(0.5, { arms: [[2.68, 0, -0.56], [2.68, 0, 0.56]], elbows: [[0.18, 0, 0], [0.18, 0, 0]], legs: [[0, 0, 0], [0, 0, 0]], knees: [[0, 0, 0], [0, 0, 0]], head: [0.22, 0, 0.06], torsoLean: [0.1, 0, 0] }),
      kf(1, { arms: [[2.42, 0, -0.42], [2.42, 0, 0.42]], elbows: [[0.32, 0, 0], [0.32, 0, 0]], legs: [[0.1, 0, 0], [0.1, 0, 0]], knees: [[-0.22, 0, 0], [-0.22, 0, 0]], head: [0.16, 0, 0], torsoLean: [0.06, 0, 0] }),
    ],
    faceFrames: [ff(0, 'happy', 'grin'), ff(0.5, 'wide', 'open'), ff(1, 'happy', 'grin')],
  }),
  makeEmote({
    id: 'deep-breath',
    zh: '深呼吸',
    en: 'Deep Breath',
    durationS: 2.8,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    bodyKeyframes: [
      kf(0, { arms: [[0.06, 0, -0.04], [0.06, 0, 0.04]], head: [0, 0, 0], torsoLean: [0, 0, 0] }),
      kf(0.45, { arms: [[0.32, 0, -0.28], [0.32, 0, 0.28]], elbows: [[0.45, 0, 0], [0.45, 0, 0]], head: [0.14, 0, 0], torsoLean: [0.07, 0, 0] }),
      kf(0.75, { arms: [[0.24, 0, -0.2], [0.24, 0, 0.2]], elbows: [[0.35, 0, 0], [0.35, 0, 0]], head: [0.08, 0, 0], torsoLean: [0.04, 0, 0] }),
      kf(1, { arms: [[0.04, 0, -0.02], [0.04, 0, 0.02]], elbows: [[0.05, 0, 0], [0.05, 0, 0]], head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'neutral', 'neutral'), ff(0.45, 'squint', 'o'), ff(1, 'happy', 'smile')],
  }),

  // --- Changsha Local Flavor Emotes ---
  makeEmote({
    id: 'yaode',
    zh: '竖大拇指「要得」',
    en: '"Yaode!" Thumbs Up',
    durationS: 1.7,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    changsha: true,
    bodyKeyframes: [
      kf(0, { arms: [[0.15, 0, -0.08], [0.45, 0, 0.12]], elbows: [[0.2, 0, 0], [0.5, 0, 0]] }),
      kf(0.28, { arms: [[0.18, 0, -0.1], [1.46, 0, 0.22]], elbows: [[0.22, 0, 0], [0.92, 0, 0]], palms: [[0, 0, 0], [0, -0.62, 0.3]], head: [-0.24, -0.06, 0.05], torsoLean: [-0.06, 0.08, 0] }),
      kf(0.55, { arms: [[0.18, 0, -0.1], [1.56, 0, 0.25]], elbows: [[0.22, 0, 0], [0.76, 0, 0]], palms: [[0, 0, 0], [0, -0.65, 0.34]], head: [0.04, -0.06, 0], torsoLean: [-0.08, 0.08, 0] }),
      kf(0.78, { arms: [[0.16, 0, -0.08], [1.38, 0, 0.18]], elbows: [[0.2, 0, 0], [0.88, 0, 0]], palms: [[0, 0, 0], [0, -0.58, 0.26]], head: [-0.12, -0.04, 0] }),
      kf(1, { arms: [[0.06, 0, 0], [0.16, 0, 0.04]], elbows: [[0.08, 0, 0], [0.12, 0, 0]], head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'happy', 'smile'), ff(0.35, 'wink', 'grin'), ff(0.8, 'happy', 'grin'), ff(1, 'happy', 'smile')],
  }),
  makeEmote({
    id: 'bademan',
    zh: '握拳「霸得蛮」',
    en: '"Bademan!" Fist Pump',
    durationS: 1.8,
    loop: false,
    upperBodyOnly: true,
    pair: false,
    changsha: true,
    bodyKeyframes: [
      kf(0, { arms: [[0.35, 0, -0.15], [0.55, 0, 0.18]], elbows: [[0.45, 0, 0], [0.65, 0, 0]] }),
      kf(0.28, { arms: [[0.42, 0, -0.22], [1.62, 0, 0.36]], elbows: [[0.65, 0, 0], [1.45, 0, 0]], palms: [[0, 0, 0], [0.22, -0.35, 0]], head: [0.06, -0.08, 0], torsoLean: [-0.1, 0.1, 0] }),
      kf(0.56, { arms: [[0.46, 0, -0.24], [1.34, 0, 0.22]], elbows: [[0.72, 0, 0], [0.95, 0, 0]], palms: [[0, 0, 0], [0.3, -0.4, 0.12]], head: [-0.12, -0.06, 0.04], torsoLean: [-0.14, 0.12, 0] }),
      kf(0.8, { arms: [[0.38, 0, -0.2], [1.48, 0, 0.28]], elbows: [[0.6, 0, 0], [1.22, 0, 0]], head: [-0.04, -0.04, 0] }),
      kf(1, { arms: [[0.08, 0, 0], [0.14, 0, 0.05]], elbows: [[0.1, 0, 0], [0.16, 0, 0]], head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'determined', 'flat'), ff(0.45, 'determined', 'grin'), ff(1, 'happy', 'smile')],
  }),
  makeEmote({
    id: 'slurp-noodles',
    zh: '嗦粉吸溜',
    en: 'Slurp Rice Noodles',
    durationS: 2.2,
    loop: true,
    upperBodyOnly: true,
    pair: false,
    changsha: true,
    bodyKeyframes: [
      kf(0, { arms: [[0.92, 0, 0.18], [1.18, 0, -0.14]], elbows: [[1.22, 0, 0], [1.38, 0, 0]], palms: [[0.15, 0.5, 0], [0.1, -0.3, 0]], head: [-0.26, 0, 0], torsoLean: [-0.14, 0, 0] }),
      kf(0.35, { arms: [[0.96, 0, 0.2], [1.58, 0, -0.22]], elbows: [[1.26, 0, 0], [1.56, 0, 0]], palms: [[0.18, 0.52, 0], [0.24, -0.36, 0.08]], head: [-0.34, 0, 0.04], torsoLean: [-0.18, 0, 0] }),
      kf(0.65, { arms: [[0.94, 0, 0.18], [1.46, 0, -0.18]], elbows: [[1.24, 0, 0], [1.48, 0, 0]], palms: [[0.16, 0.5, 0], [0.18, -0.32, 0.04]], head: [-0.18, 0, -0.04], torsoLean: [-0.12, 0, 0] }),
      kf(1, { arms: [[0.92, 0, 0.18], [1.18, 0, -0.14]], elbows: [[1.22, 0, 0], [1.38, 0, 0]], palms: [[0.15, 0.5, 0], [0.1, -0.3, 0]], head: [-0.26, 0, 0], torsoLean: [-0.14, 0, 0] }),
    ],
    faceFrames: [ff(0, 'squint', 'slurp'), ff(0.45, 'happy', 'slurp'), ff(0.8, 'happy', 'grin'), ff(1, 'squint', 'slurp')],
  }),
  makeEmote({
    id: 'new-year-bow',
    zh: '拜年作揖',
    en: 'Lunar New Year Bow',
    durationS: 2.2,
    loop: false,
    upperBodyOnly: false,
    pair: false,
    changsha: true,
    season: 'spring-festival',
    bodyKeyframes: [
      kf(0, { arms: [[0.4, 0, 0.2], [0.4, 0, -0.2]], elbows: [[0.6, 0, 0], [0.6, 0, 0]] }),
      kf(0.28, { arms: [[1.26, 0, 0.45], [1.26, 0, -0.45]], elbows: [[1.25, 0, 0], [1.25, 0, 0]], palms: [[0.2, 0.35, 0], [0.2, -0.35, 0]], torsoLean: [-0.32, 0, 0], head: [-0.22, 0, 0], legs: [[0.08, 0, 0], [0.08, 0, 0]], knees: [[-0.1, 0, 0], [-0.1, 0, 0]] }),
      kf(0.54, { arms: [[1.38, 0, 0.46], [1.38, 0, -0.46]], elbows: [[1.3, 0, 0], [1.3, 0, 0]], torsoLean: [-0.26, 0, 0], head: [-0.12, 0, 0] }),
      kf(0.76, { arms: [[1.22, 0, 0.44], [1.22, 0, -0.44]], elbows: [[1.22, 0, 0], [1.22, 0, 0]], torsoLean: [-0.3, 0, 0], head: [-0.2, 0, 0] }),
      kf(1, { arms: [[0.1, 0, 0], [0.1, 0, 0]], elbows: [[0.1, 0, 0], [0.1, 0, 0]], torsoLean: [0, 0, 0], head: [0, 0, 0], legs: [[0, 0, 0], [0, 0, 0]], knees: [[0, 0, 0], [0, 0, 0]] }),
    ],
    faceFrames: [ff(0, 'happy', 'smile'), ff(0.5, 'happy', 'grin'), ff(1, 'happy', 'smile')],
  }),

  // --- Pair Interaction Emotes ---
  makeEmote({
    id: 'high-five',
    zh: '击掌',
    en: 'High Five',
    durationS: 1.5,
    loop: false,
    upperBodyOnly: true,
    pair: true,
    bodyKeyframes: [
      kf(0, { arms: [[0.12, 0, -0.06], [0.85, 0, 0.25]], elbows: [[0.18, 0, 0], [0.95, 0, 0]] }),
      kf(0.35, { arms: [[0.16, 0, -0.08], [1.92, 0, 0.34]], elbows: [[0.22, 0, 0], [0.16, 0, 0]], palms: [[0, 0, 0], [0.18, 0, 0]], torsoLean: [-0.08, 0.1, 0], head: [0.06, -0.08, 0] }),
      kf(0.55, { arms: [[0.18, 0, -0.1], [2.12, 0, 0.4]], elbows: [[0.24, 0, 0], [0.28, 0, 0]], palms: [[0, 0, 0], [-0.14, 0, 0]], torsoLean: [0.04, 0.06, 0], head: [0.08, -0.08, 0.04] }),
      kf(1, { arms: [[0.06, 0, 0], [0.24, 0, 0.08]], elbows: [[0.08, 0, 0], [0.25, 0, 0]], torsoLean: [0, 0, 0], head: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'happy', 'smile'), ff(0.45, 'wide', 'grin'), ff(1, 'happy', 'smile')],
  }),
  makeEmote({
    id: 'cheers-clink',
    zh: '碰杯',
    en: 'Clink Cups',
    durationS: 1.8,
    loop: false,
    upperBodyOnly: true,
    pair: true,
    bodyKeyframes: [
      kf(0, { arms: [[0.15, 0, -0.06], [0.78, 0, 0.08]], elbows: [[0.2, 0, 0], [1.1, 0, 0]] }),
      kf(0.4, { arms: [[0.18, 0, -0.08], [1.38, 0, -0.18]], elbows: [[0.24, 0, 0], [1.18, 0, 0]], palms: [[0, 0, 0], [0.16, -0.25, -0.14]], torsoLean: [-0.08, 0.08, 0], head: [-0.06, -0.1, 0.05] }),
      kf(0.65, { arms: [[0.16, 0, -0.08], [1.26, 0, -0.08]], elbows: [[0.22, 0, 0], [1.28, 0, 0]], palms: [[0, 0, 0], [0.12, -0.2, 0]], torsoLean: [-0.04, 0.04, 0], head: [0.06, -0.08, 0] }),
      kf(1, { arms: [[0.08, 0, -0.04], [0.6, 0, 0.05]], elbows: [[0.12, 0, 0], [0.8, 0, 0]], torsoLean: [0, 0, 0], head: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'happy', 'smile'), ff(0.45, 'happy', 'grin'), ff(1, 'happy', 'smile')],
  }),
  makeEmote({
    id: 'pair-heart',
    zh: '双人比心',
    en: 'Duo Heart',
    durationS: 2.2,
    loop: false,
    upperBodyOnly: true,
    pair: true,
    bodyKeyframes: [
      kf(0, { arms: [[0.15, 0, -0.1], [0.4, 0, 0.3]], elbows: [[0.2, 0, 0], [0.4, 0, 0]] }),
      kf(0.32, { arms: [[0.28, 0, -0.42], [0.36, 0, 2.52]], elbows: [[0.85, 0, 0], [1.18, 0, 0.22]], palms: [[0, 0, 0], [0.18, 0, 0.34]], head: [0.06, -0.12, 0.1], torsoLean: [0.04, 0, -0.06] }),
      kf(0.75, { arms: [[0.28, 0, -0.42], [0.38, 0, 2.55]], elbows: [[0.85, 0, 0], [1.2, 0, 0.24]], palms: [[0, 0, 0], [0.2, 0, 0.36]], head: [0.08, -0.14, 0.12], torsoLean: [0.05, 0, -0.06] }),
      kf(1, { arms: [[0.08, 0, -0.05], [0.18, 0, 0.1]], elbows: [[0.1, 0, 0], [0.2, 0, 0]], head: [0, 0, 0], torsoLean: [0, 0, 0] }),
    ],
    faceFrames: [ff(0, 'happy', 'smile'), ff(0.4, 'heart', 'grin'), ff(1, 'happy', 'smile')],
  }),
]);

const EMOTE_BY_ID = new Map(EMOTES.map((emote) => [emote.id, emote]));

const LOCALE_STRINGS = Object.freeze({
  'consent.idle': Object.freeze({ zh: '空闲', en: 'Idle' }),
  'consent.proposed': Object.freeze({ zh: '等待对方同意', en: 'Waiting for response' }),
  'consent.accepted': Object.freeze({ zh: '已同意互动', en: 'Accepted' }),
  'consent.declined': Object.freeze({ zh: '已婉拒', en: 'Declined' }),
  'consent.expired': Object.freeze({ zh: '邀请已过期', en: 'Expired' }),
  'consent.cancelled': Object.freeze({ zh: '已取消邀请', en: 'Cancelled' }),
  'consent.propose': Object.freeze({ zh: '发起双人动作邀请', en: 'Send pair emote invite' }),
  'consent.accept': Object.freeze({ zh: '同意', en: 'Accept' }),
  'consent.decline': Object.freeze({ zh: '婉拒', en: 'Decline' }),
  'consent.cancel': Object.freeze({ zh: '取消', en: 'Cancel' }),
  'consent.block': Object.freeze({ zh: '屏蔽此人邀请', en: 'Block invites' }),
  'consent.cooldown': Object.freeze({ zh: '邀请冷却中，请稍后再试', en: 'Invite on cooldown, try again soon' }),
  'category.all': Object.freeze({ zh: '全部动作', en: 'All Emotes' }),
  'category.changsha': Object.freeze({ zh: '长沙地道', en: 'Changsha Local' }),
  'category.pair': Object.freeze({ zh: '双人互动', en: 'Pair Emotes' }),
  'season.spring-festival': Object.freeze({ zh: '新春优先', en: 'Spring Festival Featured' }),
});

/**
 * Bilingual localization helper built into the module.
 * Supports emote IDs (`wave` or `emote.wave`) and UI/consent keys.
 */
export function localize(key, locale = 'zh') {
  if (typeof key !== 'string' || !key) return '';
  const lang = typeof locale === 'string' && locale.toLowerCase().startsWith('en') ? 'en' : 'zh';
  const emoteKey = key.startsWith('emote.') ? key.slice(6) : key;
  const emote = EMOTE_BY_ID.get(emoteKey);
  if (emote) return emote[lang];
  const entry = LOCALE_STRINGS[key];
  if (entry) return entry[lang];
  return key;
}

/**
 * Returns emotes sorted for display; during Spring Festival (`season === 'spring-festival'`),
 * `new-year-bow` and seasonal emotes sort to the front without locking anything.
 */
export function listEmotes(options = {}) {
  const { season = null, upperBodyOnly = null, pair = null } = options && typeof options === 'object' ? options : {};
  const filtered = EMOTES.filter((emote) => {
    if (upperBodyOnly !== null && emote.upperBodyOnly !== Boolean(upperBodyOnly)) return false;
    if (pair !== null && emote.pair !== Boolean(pair)) return false;
    return true;
  });
  if (season === 'spring-festival') {
    return [...filtered].sort((a, b) => {
      const aMatch = a.season === 'spring-festival' ? 1 : 0;
      const bMatch = b.season === 'spring-festival' ? 1 : 0;
      return bMatch - aMatch;
    });
  }
  return filtered;
}

export function getEmote(emoteId) {
  if (typeof emoteId !== 'string') return null;
  return EMOTE_BY_ID.get(emoteId) ?? null;
}

function normalizeTime(emote, t, reducedMotion) {
  const safeT = Math.max(0, finiteOr(t, 0));
  const duration = Math.max(0.1, finiteOr(emote.durationS, 1));
  if (emote.loop) {
    if (reducedMotion && emote.highFreq) {
      // Slow down high-frequency loops under reducedMotion.
      const scaled = (safeT * 0.45) % duration;
      return scaled / duration;
    }
    return (safeT % duration) / duration;
  }
  return clamp(safeT / duration, 0, 1);
}

function sampleKeyframesAt(keyframes, normT) {
  if (!Array.isArray(keyframes) || keyframes.length === 0) {
    return normalizeBasePose(null);
  }
  if (keyframes.length === 1 || normT <= keyframes[0].t) {
    return clonePose(keyframes[0]);
  }
  const last = keyframes[keyframes.length - 1];
  if (normT >= last.t) {
    return clonePose(last);
  }
  let idx = 0;
  while (idx < keyframes.length - 2 && keyframes[idx + 1].t < normT) {
    idx++;
  }
  const k0 = keyframes[idx];
  const k1 = keyframes[idx + 1];
  const span = Math.max(1e-6, k1.t - k0.t);
  const alpha = smoothstep01((normT - k0.t) / span);
  return {
    arms: [lerpVec3(k0.arms[0], k1.arms[0], alpha), lerpVec3(k0.arms[1], k1.arms[1], alpha)],
    elbows: [lerpVec3(k0.elbows[0], k1.elbows[0], alpha), lerpVec3(k0.elbows[1], k1.elbows[1], alpha)],
    palms: [lerpVec3(k0.palms[0], k1.palms[0], alpha), lerpVec3(k0.palms[1], k1.palms[1], alpha)],
    legs: [lerpVec3(k0.legs[0], k1.legs[0], alpha), lerpVec3(k0.legs[1], k1.legs[1], alpha)],
    knees: [lerpVec3(k0.knees[0], k1.knees[0], alpha), lerpVec3(k0.knees[1], k1.knees[1], alpha)],
    head: lerpVec3(k0.head, k1.head, alpha),
    torsoLean: lerpVec3(k0.torsoLean, k1.torsoLean, alpha),
  };
}

function isActivityLocked(activity) {
  if (!activity) return false;
  if (activity === 'none' || activity === 'idle' || activity === 'walk') return false;
  return true;
}

function resolveLookTargetAngles(lookTarget) {
  if (!lookTarget || typeof lookTarget !== 'object') return null;
  let yaw = 0;
  let pitch = 0;
  if (Number.isFinite(lookTarget.yaw) || Number.isFinite(lookTarget.pitch)) {
    yaw = finiteOr(lookTarget.yaw, 0);
    pitch = finiteOr(lookTarget.pitch, 0);
  } else if (
    Number.isFinite(lookTarget.x) ||
    Number.isFinite(lookTarget.y) ||
    Number.isFinite(lookTarget.z)
  ) {
    const x = finiteOr(lookTarget.x, 0);
    const y = finiteOr(lookTarget.y, 0);
    const z = finiteOr(lookTarget.z, -1);
    const horiz = Math.hypot(x, z);
    if (horiz > 1e-5 || Math.abs(y) > 1e-5) {
      // Character faces -Z: target at -X is positive yaw, +Y is positive pitch.
      yaw = Math.atan2(-x, Math.max(1e-4, -z));
      pitch = Math.atan2(y, Math.max(1e-4, horiz));
    }
  } else {
    return null;
  }
  return {
    yaw: clamp(yaw, -0.65, 0.65),
    pitch: clamp(pitch, -0.4, 0.4),
  };
}

/**
 * Samples an emote pose at time `t` (seconds) with easing, breathing micro-motion,
 * palm follow-through lag, clamped head lookTarget, smooth end rebound, and
 * activity/moving/reducedMotion safety guards.
 */
export function sampleEmotePose(emoteId, t, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const base = normalizeBasePose(opts.base);
  const blendIn = opts.blendIn === undefined ? 1 : clamp(finiteOr(opts.blendIn, 0), 0, 1);
  if (blendIn === 0) {
    return base;
  }

  const emote = getEmote(emoteId);
  if (!emote) {
    return base;
  }

  const activityActive = isActivityLocked(opts.activity);
  if (activityActive && !emote.upperBodyOnly) {
    return base;
  }

  const reducedMotion = Boolean(opts.reducedMotion);
  const moving = Boolean(opts.moving);
  const safeT = Math.max(0, finiteOr(t, 0));
  const duration = Math.max(0.1, finiteOr(emote.durationS, 1));

  // Automatic smooth end rebound for non-looping emotes.
  let autoEndBlend = 1;
  if (!emote.loop) {
    const reboundWindow = Math.min(0.22, duration * 0.2);
    if (safeT >= duration) {
      autoEndBlend = 0;
    } else if (safeT > duration - reboundWindow) {
      autoEndBlend = smoothstep01((duration - safeT) / reboundWindow);
    }
  }
  const blendOut = opts.blendOut === undefined ? 1 : clamp(finiteOr(opts.blendOut, 1), 0, 1);
  const rawWeight = smoothstep01(blendIn) * smoothstep01(blendOut) * autoEndBlend;
  if (rawWeight <= 0) {
    return base;
  }

  const amplitude = reducedMotion ? (emote.highFreq ? 0.28 : 0.4) : 1;
  const weight = rawWeight * amplitude;

  const normT = normalizeTime(emote, safeT, reducedMotion);
  const sampled = sampleKeyframesAt(emote.bodyKeyframes, normT);

  // Palm secondary follow-through delay (~75ms behind main limbs).
  if (!reducedMotion) {
    const lagT = Math.max(0, safeT - 0.075);
    const lagNorm = normalizeTime(emote, lagT, reducedMotion);
    const lagSampled = sampleKeyframesAt(emote.bodyKeyframes, lagNorm);
    sampled.palms = [
      lerpVec3(sampled.palms[0], lagSampled.palms[0], 0.72),
      lerpVec3(sampled.palms[1], lagSampled.palms[1], 0.72),
    ];
  }

  // Subtle breathing micro-motion (disabled in reducedMotion).
  const breath = reducedMotion ? 0 : Math.sin(safeT * 2.4) * 0.014;
  sampled.torsoLean.x += breath;
  sampled.arms[0].z -= breath * 0.5;
  sampled.arms[1].z += breath * 0.5;

  // Head lookTarget with neck angle limits.
  const look = resolveLookTargetAngles(opts.lookTarget);
  if (look) {
    sampled.head.y = clamp(sampled.head.y * 0.45 + look.yaw, -0.65, 0.65);
    sampled.head.x = clamp(sampled.head.x * 0.45 + look.pitch, -0.4, 0.4);
  }

  const result = {
    arms: [
      lerpVec3(base.arms[0], vec3(base.arms[0].x + sampled.arms[0].x, base.arms[0].y + sampled.arms[0].y, base.arms[0].z + sampled.arms[0].z), weight),
      lerpVec3(base.arms[1], vec3(base.arms[1].x + sampled.arms[1].x, base.arms[1].y + sampled.arms[1].y, base.arms[1].z + sampled.arms[1].z), weight),
    ],
    elbows: [
      lerpVec3(base.elbows[0], vec3(base.elbows[0].x + sampled.elbows[0].x, base.elbows[0].y + sampled.elbows[0].y, base.elbows[0].z + sampled.elbows[0].z), weight),
      lerpVec3(base.elbows[1], vec3(base.elbows[1].x + sampled.elbows[1].x, base.elbows[1].y + sampled.elbows[1].y, base.elbows[1].z + sampled.elbows[1].z), weight),
    ],
    palms: [
      lerpVec3(base.palms[0], vec3(base.palms[0].x + sampled.palms[0].x, base.palms[0].y + sampled.palms[0].y, base.palms[0].z + sampled.palms[0].z), weight),
      lerpVec3(base.palms[1], vec3(base.palms[1].x + sampled.palms[1].x, base.palms[1].y + sampled.palms[1].y, base.palms[1].z + sampled.palms[1].z), weight),
    ],
    legs: activityActive || moving
      ? [cloneVec3(base.legs[0]), cloneVec3(base.legs[1])]
      : [
          lerpVec3(base.legs[0], vec3(base.legs[0].x + sampled.legs[0].x, base.legs[0].y + sampled.legs[0].y, base.legs[0].z + sampled.legs[0].z), weight),
          lerpVec3(base.legs[1], vec3(base.legs[1].x + sampled.legs[1].x, base.legs[1].y + sampled.legs[1].y, base.legs[1].z + sampled.legs[1].z), weight),
        ],
    knees: activityActive || moving
      ? [cloneVec3(base.knees[0]), cloneVec3(base.knees[1])]
      : [
          lerpVec3(base.knees[0], vec3(base.knees[0].x + sampled.knees[0].x, base.knees[0].y + sampled.knees[0].y, base.knees[0].z + sampled.knees[0].z), weight),
          lerpVec3(base.knees[1], vec3(base.knees[1].x + sampled.knees[1].x, base.knees[1].y + sampled.knees[1].y, base.knees[1].z + sampled.knees[1].z), weight),
        ],
    head: lerpVec3(base.head, vec3(base.head.x + sampled.head.x, base.head.y + sampled.head.y, base.head.z + sampled.head.z), weight),
    torsoLean: activityActive
      ? cloneVec3(base.torsoLean)
      : lerpVec3(base.torsoLean, vec3(base.torsoLean.x + sampled.torsoLean.x, base.torsoLean.y + sampled.torsoLean.y, base.torsoLean.z + sampled.torsoLean.z), weight),
  };

  return result;
}

function setRotation(node, rot) {
  if (!node || !node.rotation || !rot) return;
  node.rotation.x = finiteOr(rot.x, node.rotation.x ?? 0);
  node.rotation.y = finiteOr(rot.y, node.rotation.y ?? 0);
  node.rotation.z = finiteOr(rot.z, node.rotation.z ?? 0);
}

function findRigJoints(person) {
  if (!person || typeof person !== 'object') return null;
  const root = person.root ?? person;
  const arms = Array.isArray(person.arms)
    ? person.arms
    : [root.getObjectByName?.('arm-left'), root.getObjectByName?.('arm-right')];
  const elbows = Array.isArray(person.elbows)
    ? person.elbows
    : arms.map((arm) => arm?.children?.find((c) => c?.isGroup));
  const palms = Array.isArray(person.palms)
    ? person.palms
    : elbows.map((elbow) => elbow?.children?.find((c) => c?.isGroup));
  const legs = Array.isArray(person.legs)
    ? person.legs
    : [root.getObjectByName?.('leg-left'), root.getObjectByName?.('leg-right')];
  const knees = Array.isArray(person.knees)
    ? person.knees.map((k) => (k && k.knee ? k.knee : k))
    : legs.map((leg) => leg?.children?.find((c) => c?.isGroup));

  const rig = root.children?.find((c) => c?.isGroup);
  const torso = person.torso ?? rig?.children?.find((c) => c?.isGroup) ?? null;
  const headPivot = torso?.children?.find((c) => c?.isGroup) ?? null;
  const head = person.head ?? person.headFrame ?? headPivot?.children?.find((c) => c?.isGroup) ?? headPivot ?? null;

  return { arms, elbows, palms, legs, knees, torso, head };
}

/**
 * Applies a sampled emote pose strictly by mutating existing joint `.rotation`s.
 * Compatible with `makeBlockPerson` rigs and plain joint mocks. Never adds or removes child meshes.
 */
export function applyEmotePose(person, pose) {
  if (!person || !pose || typeof pose !== 'object') return false;
  const joints = findRigJoints(person);
  if (!joints) return false;

  for (let i = 0; i < 2; i++) {
    setRotation(joints.arms?.[i], pose.arms?.[i]);
    setRotation(joints.elbows?.[i], pose.elbows?.[i]);
    setRotation(joints.palms?.[i], pose.palms?.[i]);
    setRotation(joints.legs?.[i], pose.legs?.[i]);
    setRotation(joints.knees?.[i], pose.knees?.[i]);
  }
  setRotation(joints.head, pose.head);
  setRotation(joints.torso, pose.torsoLean);
  return true;
}

function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return Math.abs(Math.trunc(seed * 2654435761)) >>> 0;
  }
  const text = typeof seed === 'string' ? seed : 'default-seed';
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Samples the facial expression frame and deterministic blink state for `(emoteId, t, seed)`.
 */
export function sampleFaceFrame(emoteId, t, seed = 0) {
  const safeT = Math.max(0, finiteOr(t, 0));
  const h = hashSeed(seed);
  const period = 2.8 + ((h % 180) / 100); // 2.80s .. 4.59s
  const phase = ((h >>> 8) % 1000) / 1000 * period;
  const cyclePos = (safeT + phase) % period;
  const blink = cyclePos < 0.14;

  const emote = getEmote(emoteId);
  if (!emote || !emote.faceFrames.length) {
    return { eyes: blink ? 'blink' : 'neutral', mouth: 'neutral', blink };
  }

  const normT = normalizeTime(emote, safeT, false);
  let active = emote.faceFrames[0];
  for (let i = 0; i < emote.faceFrames.length; i++) {
    if (emote.faceFrames[i].t <= normT) {
      active = emote.faceFrames[i];
    } else {
      break;
    }
  }

  return {
    eyes: blink ? 'blink' : active.eyes,
    mouth: active.mouth,
    blink,
  };
}

/**
 * Consent-first pair interaction state machine:
 * idle -> proposed -> accepted | declined | expired | cancelled
 * - Never auto-accepts.
 * - Blocked peers are immediately declined.
 * - Cooldown prevents repeat-invite harassment to the same peer.
 * - Nonces are tracked to prevent replay attacks.
 */
export function createPairConsent(options = {}) {
  const { timeoutS = 10, cooldownS = 6 } = options && typeof options === 'object' ? options : {};
  const safeTimeout = Number.isFinite(timeoutS) && timeoutS > 0 ? timeoutS : 10;
  const safeCooldown = Number.isFinite(cooldownS) && cooldownS >= 0 ? cooldownS : 6;

  let state = 'idle';
  let current = null;
  let elapsedS = 0;
  const blocked = new Set();
  const seenNonces = new Set();
  const peerCooldownUntil = new Map();
  let clockS = 0;

  function makeMessage(type, proposal) {
    return {
      type,
      from: proposal.from,
      to: proposal.to,
      emoteId: proposal.emoteId,
      nonce: proposal.nonce,
    };
  }

  function validPeer(id) {
    return typeof id === 'string' && id.trim().length > 0;
  }

  function propose(input = {}) {
    const { from, to, emoteId, nonce, now } = input && typeof input === 'object' ? input : {};
    if (Number.isFinite(now)) {
      clockS = Math.max(clockS, now);
    }
    if (!validPeer(from) || !validPeer(to) || from === to || typeof emoteId !== 'string' || !emoteId) {
      return { ok: false, state, reason: 'invalid-arguments', message: null };
    }
    const emote = EMOTE_BY_ID.get(emoteId);
    if (!emote) {
      return { ok: false, state, reason: 'unknown-emote', message: null };
    }
    if (emote.pair !== true) {
      return { ok: false, state, reason: 'not-pair-emote', message: null };
    }
    if (typeof nonce !== 'string' || !nonce.trim()) {
      return { ok: false, state, reason: 'invalid-nonce', message: null };
    }
    if (seenNonces.has(nonce)) {
      return { ok: false, state, reason: 'replay', message: null };
    }
    if (blocked.has(from) || blocked.has(to)) {
      seenNonces.add(nonce);
      return {
        ok: false,
        state,
        reason: 'blocked',
        message: makeMessage('emote-decline', { from: to, to: from, emoteId, nonce }),
      };
    }
    const cooldownKey = `${from}->${to}`;
    const until = peerCooldownUntil.get(cooldownKey) ?? -Infinity;
    if (clockS < until) {
      return { ok: false, state, reason: 'cooldown', message: null };
    }
    if (state === 'proposed') {
      return { ok: false, state, reason: 'busy', message: null };
    }

    seenNonces.add(nonce);
    peerCooldownUntil.set(cooldownKey, clockS + safeCooldown);
    current = { from, to, emoteId, nonce };
    state = 'proposed';
    elapsedS = 0;

    return {
      ok: true,
      state,
      reason: null,
      message: makeMessage('emote-propose', current),
    };
  }

  function accept(input = {}) {
    const { nonce, by } = input && typeof input === 'object' ? input : {};
    if (state !== 'proposed' || !current) {
      return { ok: false, state, reason: 'not-proposed', message: null };
    }
    if (nonce !== current.nonce || typeof by !== 'string' || by !== current.to) {
      return { ok: false, state, reason: 'mismatch', message: null };
    }
    if (blocked.has(current.from) || blocked.has(current.to)) {
      state = 'declined';
      const msg = makeMessage('emote-decline', { ...current, from: current.to, to: current.from });
      current = null;
      return { ok: false, state, reason: 'blocked', message: msg };
    }
    state = 'accepted';
    const msg = makeMessage('emote-accept', { ...current, from: current.to, to: current.from });
    return { ok: true, state, reason: null, message: msg };
  }

  function decline(input = {}) {
    const { nonce, by } = input && typeof input === 'object' ? input : {};
    if (state !== 'proposed' || !current) {
      return { ok: false, state, reason: 'not-proposed', message: null };
    }
    if (nonce !== current.nonce || typeof by !== 'string' || by !== current.to) {
      return { ok: false, state, reason: 'mismatch', message: null };
    }
    state = 'declined';
    const msg = makeMessage('emote-decline', { ...current, from: current.to, to: current.from });
    current = null;
    return { ok: true, state, reason: null, message: msg };
  }

  function cancel(input = {}) {
    const { nonce, by } = input && typeof input === 'object' ? input : {};
    if (state !== 'proposed' || !current) {
      return { ok: false, state, reason: 'not-proposed', message: null };
    }
    if (nonce !== current.nonce || typeof by !== 'string' || by !== current.from) {
      return { ok: false, state, reason: 'mismatch', message: null };
    }
    state = 'cancelled';
    const msg = makeMessage('emote-cancel', current);
    current = null;
    return { ok: true, state, reason: null, message: msg };
  }

  function step(dt) {
    const safeDt = Math.max(0, finiteOr(dt, 0));
    clockS += safeDt;
    if (state === 'proposed') {
      elapsedS += safeDt;
      if (elapsedS >= safeTimeout) {
        state = 'expired';
        current = null;
      }
    }
    return state;
  }

  function block(peerId) {
    if (!validPeer(peerId)) return false;
    blocked.add(peerId);
    if (state === 'proposed' && current && (current.from === peerId || current.to === peerId)) {
      state = 'declined';
      current = null;
    }
    return true;
  }

  function unblock(peerId) {
    if (!validPeer(peerId)) return false;
    return blocked.delete(peerId);
  }

  function reset() {
    state = 'idle';
    current = null;
    elapsedS = 0;
  }

  return {
    propose,
    accept,
    decline,
    cancel,
    step,
    block,
    unblock,
    isBlocked: (peerId) => validPeer(peerId) && blocked.has(peerId),
    reset,
    getState: () => ({
      state,
      proposal: current ? { ...current } : null,
      elapsedS,
      timeoutS: safeTimeout,
      cooldownS: safeCooldown,
    }),
  };
}

const CHEERS_EMOTE_IDS = new Set(['cheers-clink', 'cheers', 'toast', 'clink']);
const WATERFRONT_BREEZE_EMOTE_IDS = new Set(['wave', 'deep-breath', 'fan-hand', 'look-around', 'cheer']);

function normalizeReactionHour(hour) {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) return 19;
  const wrapped = ((hour % 24) + 24) % 24;
  return Number.isFinite(wrapped) ? wrapped : 19;
}

function normalizeReactionWeather(weather) {
  if (typeof weather !== 'string') return 'clear';
  const cleaned = weather.trim().toLowerCase();
  return cleaned || 'clear';
}

function isRainyWeather(weather) {
  return (
    weather === 'rain' ||
    weather === 'rainy' ||
    weather === 'drizzle' ||
    weather === 'shower' ||
    weather === 'storm' ||
    weather === 'downpour' ||
    weather.includes('rain') ||
    weather.includes('雨')
  );
}

function roundWarmth(value) {
  return Math.round(clamp(finiteOr(value, 0), 0, 1) * 100) / 100;
}

/**
 * Evaluates bilingual, context-aware Changsha street social emote reactions.
 * Pure function with safe fallbacks for NaN / null / undefined inputs.
 */
export function evaluateSocialEmoteReaction(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const rawEmoteId = typeof src.emoteId === 'string' ? src.emoteId.trim() : '';
  const emoteId = rawEmoteId || 'wave';
  const emote = EMOTE_BY_ID.get(emoteId) ?? null;

  const hour = normalizeReactionHour(src.hour);
  const weather = normalizeReactionWeather(src.weather);
  const holdingDrink = Boolean(src.holdingDrink);
  const nearWaterfront = Boolean(src.nearWaterfront);
  const partnerPresent = Boolean(src.partnerPresent);

  const rainy = isRainyWeather(weather);
  const sharedUmbrella = rainy && partnerPresent;
  const isCheers = CHEERS_EMOTE_IDS.has(emoteId);
  const isEvening = hour >= 18 && hour <= 21.5;
  const isWaterfrontBreeze = nearWaterfront && isEvening && WATERFRONT_BREEZE_EMOTE_IDS.has(emoteId);

  if (sharedUmbrella) {
    if (holdingDrink && isCheers) {
      return {
        bubbleZh: nearWaterfront
          ? '细雨里同撑一把伞，碰杯敬湘江晚风，干杯！'
          : '雨里同撑一把伞，举杯敬长沙夜色，干杯！',
        bubbleEn: nearWaterfront
          ? 'Sharing one umbrella in the drizzle — clink cups to the Xiang River breeze, cheers!'
          : 'Under one umbrella in the rain — clink cups to the Changsha night, cheers!',
        warmthBoost: roundWarmth(nearWaterfront ? 0.48 : 0.44),
        gestureVariant: 'shared-umbrella-toast',
        sharedUmbrella: true,
      };
    }
    return {
      bubbleZh: nearWaterfront
        ? '下雨了快往伞里靠靠，同撑一把伞看江面雨雾刚好。'
        : '下雨了同撑一把伞，肩膀靠紧点别淋湿啦！',
      bubbleEn: nearWaterfront
        ? 'Step under the umbrella with me — watching the rain mist over the Xiang River together.'
        : 'Let us share one umbrella in this rain — stay close and keep dry!',
      warmthBoost: roundWarmth(nearWaterfront ? 0.4 : 0.36),
      gestureVariant: nearWaterfront ? 'shared-umbrella-waterfront' : 'shared-umbrella-rain',
      sharedUmbrella: true,
    };
  }

  if (holdingDrink && isCheers) {
    const riverOrEvening = nearWaterfront || (hour >= 17.5 && hour <= 22.5);
    if (riverOrEvening) {
      return {
        bubbleZh: nearWaterfront
          ? '手里的茶颜举高点，敬湘江晚风，干杯！'
          : '敬湘江晚风，干杯！今晚这杯茶香刚好。',
        bubbleEn: nearWaterfront
          ? 'Raise your tea cup high — to the Xiang River evening breeze, cheers!'
          : 'To the Xiang River evening breeze — cheers! This cup hits just right.',
        warmthBoost: roundWarmth(partnerPresent ? 0.38 : 0.28),
        gestureVariant: 'drink-toast-river-breeze',
        sharedUmbrella: false,
      };
    }
    return {
      bubbleZh: '举杯干杯！长沙街头的奶茶香配好心情。',
      bubbleEn: 'Cheers! Street-side milk tea and good vibes in Changsha.',
      warmthBoost: roundWarmth(partnerPresent ? 0.34 : 0.24),
      gestureVariant: 'drink-toast-street',
      sharedUmbrella: false,
    };
  }

  if (isWaterfrontBreeze) {
    const baseWarmth = (partnerPresent ? 0.32 : 0.24) + (holdingDrink ? 0.04 : 0);
    return {
      bubbleZh: holdingDrink
        ? '江边晚风刚好，端着茶吹吹风，挥手打个招呼！'
        : partnerPresent
          ? '江边晚风刚好，和你一起在湘江边挥手吹吹风！'
          : '江边晚风刚好，湘江岸线的灯火慢慢亮起来了。',
      bubbleEn: holdingDrink
        ? 'The riverside evening breeze feels just right — sipping tea and waving along the bank!'
        : partnerPresent
          ? 'The riverside evening breeze feels just right — waving and catching the wind by the Xiang River together!'
          : 'The riverside evening breeze feels just right as lights shimmer along the Xiang River.',
      warmthBoost: roundWarmth(baseWarmth),
      gestureVariant: 'waterfront-evening-breeze',
      sharedUmbrella: false,
    };
  }

  if (rainy) {
    return {
      bubbleZh: '雨点落下来了，撑好伞慢慢走，路边茶铺还亮着灯。',
      bubbleEn: 'Raindrops are falling — keep the umbrella steady as warm teahouse lights glow ahead.',
      warmthBoost: roundWarmth(holdingDrink ? 0.2 : 0.16),
      gestureVariant: 'rainy-street-solo',
      sharedUmbrella: false,
    };
  }

  if (holdingDrink) {
    return {
      bubbleZh: '一手拎着奶茶一边打招呼，长沙街头的松弛感拉满！',
      bubbleEn: 'Tea cup in one hand, greeting with the other — peak Changsha street chill!',
      warmthBoost: roundWarmth(partnerPresent ? 0.26 : 0.18),
      gestureVariant: 'holding-drink-greet',
      sharedUmbrella: false,
    };
  }

  if (emoteId === 'yaode') {
    return {
      bubbleZh: '竖个大拇指：要得！这波太地道了！',
      bubbleEn: 'Thumbs up — "Yaode!" Could not be better!',
      warmthBoost: roundWarmth(partnerPresent ? 0.28 : 0.2),
      gestureVariant: 'changsha-yaode',
      sharedUmbrella: false,
    };
  }

  if (emoteId === 'bademan') {
    return {
      bubbleZh: '握拳鼓劲：霸得蛮，耐得烦！',
      bubbleEn: 'Fist pump — "Bademan!" Unstoppable Changsha spirit!',
      warmthBoost: roundWarmth(partnerPresent ? 0.28 : 0.2),
      gestureVariant: 'changsha-bademan',
      sharedUmbrella: false,
    };
  }

  if (emoteId === 'slurp-noodles') {
    return {
      bubbleZh: '趁热嗦一口扁粉，汤头鲜得眉毛都要飞了！',
      bubbleEn: 'Slurping hot Changsha flat rice noodles — the broth hits the soul!',
      warmthBoost: roundWarmth(partnerPresent ? 0.26 : 0.2),
      gestureVariant: 'changsha-slurp',
      sharedUmbrella: false,
    };
  }

  if (emoteId === 'new-year-bow') {
    return {
      bubbleZh: '拱手拜个年，祝你顺顺当当、热热闹闹！',
      bubbleEn: 'Cupped-fist New Year bow — wishing you warmth and good fortune!',
      warmthBoost: roundWarmth(partnerPresent ? 0.34 : 0.24),
      gestureVariant: 'changsha-new-year-bow',
      sharedUmbrella: false,
    };
  }

  if (emoteId === 'high-five') {
    return {
      bubbleZh: '啪一声击个掌，默契满分！',
      bubbleEn: 'Crisp high five — right on cue!',
      warmthBoost: roundWarmth(partnerPresent ? 0.3 : 0.2),
      gestureVariant: 'pair-high-five',
      sharedUmbrella: false,
    };
  }

  if (emoteId === 'pair-heart') {
    return {
      bubbleZh: '合手比个心，街头气氛一下子暖起来了。',
      bubbleEn: 'Two halves of a heart — instant street warmth.',
      warmthBoost: roundWarmth(partnerPresent ? 0.34 : 0.22),
      gestureVariant: 'pair-heart-duo',
      sharedUmbrella: false,
    };
  }

  if (isCheers) {
    return {
      bubbleZh: '凌空碰个杯，下回一定续上热茶！',
      bubbleEn: 'Air clink for now — next round of hot tea is on us!',
      warmthBoost: roundWarmth(partnerPresent ? 0.26 : 0.18),
      gestureVariant: 'pair-cheers-air',
      sharedUmbrella: false,
    };
  }

  const labelZh = emote ? emote.zh : '挥手';
  const labelEn = emote ? emote.en : 'Wave';

  if (hour >= 22 || hour < 5) {
    return {
      bubbleZh: `长沙夜色正浓，街头${labelZh}打个照面，烟火气还没散。`,
      bubbleEn: `Changsha night is still alive — a quick ${labelEn} in the warm street glow.`,
      warmthBoost: roundWarmth(partnerPresent ? 0.24 : 0.16),
      gestureVariant: 'night-market-greet',
      sharedUmbrella: false,
    };
  }

  if (hour >= 5 && hour < 11) {
    return {
      bubbleZh: `早安长沙！街头${labelZh}打个招呼，粉香都飘过来了。`,
      bubbleEn: `Morning in Changsha! A bright ${labelEn} as noodle-shop steam drifts by.`,
      warmthBoost: roundWarmth(partnerPresent ? 0.22 : 0.15),
      gestureVariant: 'morning-street-greet',
      sharedUmbrella: false,
    };
  }

  return {
    bubbleZh: nearWaterfront
      ? `湘江边微风拂面，朝路过的熟人${labelZh}致意。`
      : `街头偶遇打个照面，朝对方${labelZh}示意。`,
    bubbleEn: nearWaterfront
      ? `A gentle Xiang River breeze while sharing a friendly ${labelEn}.`
      : `Passing by on a Changsha street with a friendly ${labelEn}.`,
    warmthBoost: roundWarmth(partnerPresent ? 0.22 : 0.14),
    gestureVariant: nearWaterfront ? 'waterfront-greet' : 'street-greet',
    sharedUmbrella: false,
  };
}
