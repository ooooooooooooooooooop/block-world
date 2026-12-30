import { createSha256 } from './browser-crypto.mjs';
import { canonicalSha256, streamCanonicalJson } from './profile-portable.mjs';

const ROOT_FIELDS = ['avatarV2', 'catalogVersion', 'cityState', 'economy', 'profileId', 'schemaVersion'];

function collectSharedSubtrees(profileEconomy, storedEconomy) {
  if (!profileEconomy || typeof profileEconomy !== 'object' ||
      !storedEconomy || typeof storedEconomy !== 'object') return null;
  const storedRefs = new Set();
  for (const key in storedEconomy) {
    if (!Object.hasOwn(storedEconomy, key)) continue;
    const val = storedEconomy[key];
    if (val !== null && typeof val === 'object') storedRefs.add(val);
  }
  if (storedRefs.size === 0) return null;
  const targets = new Set();
  for (const key in profileEconomy) {
    if (!Object.hasOwn(profileEconomy, key)) continue;
    const val = profileEconomy[key];
    if (val !== null && typeof val === 'object' && storedRefs.has(val)) {
      targets.add(val);
    }
  }
  return targets.size > 0 ? targets : null;
}

// Input is already normalized by the portable profile reader. Only select
// content fields at the root. Nested receipt times and order IDs are data.
export function portableImportFingerprints(profile, storedEconomy) {
  const { schemaVersion, profileId, avatarV2, catalogVersion, cityState, economy } = profile;
  const root = { schemaVersion, profileId, avatarV2, catalogVersion, cityState, economy };

  if (storedEconomy === economy && economy !== undefined) {
    const profHash = createSha256();
    const econHash = createSha256();
    const dualUpdate = (bytes, start, end) => {
      profHash.updateBytes(bytes, start, end);
      econHash.updateBytes(bytes, start, end);
    };
    profHash.updateString('{');
    let first = true;
    for (let i = 0; i < ROOT_FIELDS.length; i++) {
      const key = ROOT_FIELDS[i];
      let val = root[key];
      if (val !== null && typeof val === 'object' && typeof val.toJSON === 'function') val = val.toJSON();
      const t = typeof val;
      if (val === undefined || t === 'function' || t === 'symbol') continue;
      profHash.updateString((first ? '"' : ',"') + key + '":');
      first = false;
      if (key === 'economy') {
        streamCanonicalJson(val, dualUpdate);
      } else {
        streamCanonicalJson(val, profHash.updateBytes);
      }
    }
    profHash.updateString('}');
    return {
      importFingerprint: profHash.digest(),
      importedEconomyFingerprint: econHash.digest(),
    };
  }

  const captureTargets = collectSharedSubtrees(economy, storedEconomy);
  if (captureTargets) {
    const replayCache = new Map();
    const profHash = createSha256();
    streamCanonicalJson(root, profHash.updateBytes, { captureTargets, replayCache });
    const econHash = createSha256();
    streamCanonicalJson(storedEconomy, econHash.updateBytes, { replayCache });
    return {
      importFingerprint: profHash.digest(),
      importedEconomyFingerprint: econHash.digest(),
    };
  }

  return {
    importFingerprint: canonicalSha256(root),
    importedEconomyFingerprint: canonicalSha256(storedEconomy),
  };
}

// Compare the actual transaction read, including fields absent from exports.
// A missing ledger or a pre-guard recovery record must allow a fresh import.
export function isPortableImportRetry(existing, incoming, currentEconomy) {
  return currentEconomy != null && Boolean(existing?.importId) &&
    existing.importFingerprint === incoming.importFingerprint &&
    existing.importedEconomyFingerprint === incoming.importedEconomyFingerprint &&
    existing.importedEconomyFingerprint === canonicalSha256(currentEconomy);
}
