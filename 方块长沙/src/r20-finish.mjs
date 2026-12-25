// Linear RGB of new THREE.Color(0x936333).multiplyScalar(.28) in street-life.
// The street shader applies the day/night gain after batching.
const legacyRGB = [0.08169578194588543, 0.0349361089144044, 0.009269334638242584];

function glow(scale) {
  const [r, g, b] = legacyRGB;
  return [r * scale, g * scale, b * scale, .5];
}

/** Return linear emissive RGB and roughness for one street part. */
export function resolveFinish(role, legacyGlow = false) {
  switch (role) {
    case 'metal': return [0, 0, 0, .36];
    case 'paint': return [0, 0, 0, .55];
    case 'wood': return [0, 0, 0, .85];
    case 'strip': return glow(.15);
    case 'stove': return glow(.08);
    default: return legacyGlow === true ? glow(1) : [0, 0, 0, .85];
  }
}
