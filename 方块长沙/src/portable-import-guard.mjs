import { sha256Bytes } from './browser-crypto.mjs';

const encoder = new TextEncoder();

function fingerprint(value) {
  const json = JSON.stringify(value, (_key, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
  });
  return sha256Bytes(encoder.encode(json));
}

// Input is already normalized by the portable profile reader. Only select
// content fields at the root. Nested receipt times and order IDs are data.
export function portableImportFingerprints(profile, storedEconomy) {
  const { schemaVersion, profileId, avatarV2, catalogVersion, cityState, economy } = profile;
  return {
    importFingerprint: fingerprint({ schemaVersion, profileId, avatarV2, catalogVersion, cityState, economy }),
    importedEconomyFingerprint: fingerprint(storedEconomy),
  };
}

// Compare the actual transaction read, including fields absent from exports.
// A missing ledger or a pre-guard recovery record must allow a fresh import.
export function isPortableImportRetry(existing, incoming, currentEconomy) {
  return currentEconomy != null && Boolean(existing?.importId) &&
    existing.importFingerprint === incoming.importFingerprint &&
    existing.importedEconomyFingerprint === incoming.importedEconomyFingerprint &&
    existing.importedEconomyFingerprint === fingerprint(currentEconomy);
}
