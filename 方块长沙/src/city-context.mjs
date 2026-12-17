import { sha256Bytes } from './browser-crypto.mjs';
import { resolveSpawnPresets } from './spawn-presets.mjs';

const CITY_ID = /^[a-z][a-z0-9-]{1,31}$/;
const LOCAL_ID = /^[^:\s\u0000-\u001f\u007f]+$/u;
const ASSET_ID = /^[a-z][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)+$/;
const CORE = ['collision', 'protocol', 'identity', 'ownership', 'physicsBounds'];
const colorList = value => Array.isArray(value) && value.length > 0 &&
  value.every(color => matches(/^#[a-f0-9]{6}$/i, color));
const appearance = {
  livery: colorList, palette: colorList,
  decals: value => Array.isArray(value) && value.every(item => typeof item === 'string'),
  signText: value => typeof value === 'string',
};
const encoder = new TextEncoder();

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function record(value) {
  return value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function matches(pattern, value) {
  return typeof value === 'string' && pattern.test(value);
}

function text(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function fields(value, keys, label) {
  check(record(value), label + ' must be an object');
  for (const key of Object.keys(value)) check(keys.includes(key), label + ': unknown field ' + key);
}

function unique(list, predicate, label) {
  check(Array.isArray(list) && list.every(predicate), label + ' contains an invalid value');
  check(new Set(list).size === list.length, label + ' contains duplicate values');
}

function canonical(value) {
  if (Array.isArray(value)) {
    return '[' + Array.from(value, canonical).join(',') + ']';
  }
  if (record(value)) {
    const entries = Object.keys(value).sort().map(key => {
      check(!['__proto__', 'constructor', 'prototype'].includes(key), 'Reserved JSON field: ' + key);
      return JSON.stringify(key) + ':' + canonical(value[key]);
    });
    return '{' + entries.join(',') + '}';
  }
  check(value === null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value),
    'Expected JSON data');
  return JSON.stringify(value);
}

function snapshot(value) {
  function freeze(item) {
    if (item !== null && typeof item === 'object') {
      for (const child of Object.values(item)) freeze(child);
      Object.freeze(item);
    }
    return item;
  }
  return freeze(JSON.parse(canonical(value)));
}

export function encodeCityAssetContent(value) {
  return encoder.encode(canonical(value));
}

function hash(value) {
  return sha256Bytes(encodeCityAssetContent(value));
}

export function validateCityId(id) {
  check(matches(CITY_ID, id), 'Invalid city ID: ' + id);
  return id;
}

export function parseEnabledCities(raw = 'changsha', availableIds) {
  check(typeof raw === 'string', 'ENABLED_CITIES must be a comma-separated string');
  const available = new Set(availableIds);
  const ids = raw.split(',').map(part => part.trim());
  for (const id of ids) {
    check(id, 'ENABLED_CITIES contains an empty city ID');
    check(available.has(id), 'ENABLED_CITIES contains unknown city ID: ' + id);
  }
  unique(ids, id => matches(CITY_ID, id), 'ENABLED_CITIES');
  return ids;
}

export function qualifyCityEntityId(cityId, localId) {
  validateCityId(cityId);
  check(matches(LOCAL_ID, localId), 'Invalid local entity ID: ' + localId);
  return cityId + ':' + localId;
}

export function parseCityEntityId(id) {
  check(typeof id === 'string', 'Entity ID must be a string');
  const separator = id.indexOf(':');
  const cityId = separator === -1 ? 'changsha' : id.slice(0, separator);
  const localId = id.slice(separator + 1);
  qualifyCityEntityId(cityId, localId);
  return { cityId, localId };
}

function packPath(value, label, json = false) {
  check(text(value) && value.split('/').every(part =>
    /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/i.test(part) &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)),
  label + ': expected a portable pack-relative path, got ' + value);
  check(!json || value.endsWith('.json'), label + ': only .json declarations are allowed');
  return value;
}

function validateSpawnPresets({spawnPresets, defaultSpawnPresetId}) {
  if (spawnPresets === undefined || (Array.isArray(spawnPresets) && !spawnPresets.length)) {
    check(defaultSpawnPresetId === undefined, 'defaultSpawnPresetId requires a preset');
    return;
  }
  check(Array.isArray(spawnPresets), 'spawnPresets must be a list');
  for (const preset of spawnPresets) {
    fields(preset, ['id', 'name', 'vibe', 'target', 'expectedChunk', 'sourceRef'], 'spawn preset');
    check(matches(/^[a-z][a-z0-9-]*$/, preset.id) && preset.id !== 'random', 'Invalid spawn preset ID');
    for (const key of ['name', 'vibe']) {
      fields(preset[key], ['zh', 'en'], 'spawn preset ' + key);
      check(text(preset[key].zh) && text(preset[key].en), 'Missing localized spawn preset ' + key);
    }
    check(matches(/^-?\d+_-?\d+$/, preset.expectedChunk) && text(preset.sourceRef),
      'Invalid spawn preset expectedChunk or sourceRef');
    const target = preset.target;
    if (target?.kind === 'world-start') {
      fields(target, ['kind'], 'world-start target');
    } else {
      fields(target, ['kind', 'poiId', 'anchorId'], 'anchor target');
      check(target.kind === 'anchor' && matches(LOCAL_ID, target.poiId) &&
        matches(/^[^\s:]+(?::[^\s:]+)*$/u, target.anchorId), 'Invalid spawn preset anchor target');
    }
  }
  const ids = spawnPresets.map(preset => preset.id);
  unique(ids, text, 'spawn preset IDs');
  check(ids.includes(defaultSpawnPresetId), 'Unknown defaultSpawnPresetId');
}

function validateManifest(manifest) {
  fields(manifest, ['id', 'name', 'packVersion', 'engineApi', 'sources', 'licenses', 'overrides',
    'world', 'demo', 'network', 'assets', 'localAssets', 'spawnPresets', 'defaultSpawnPresetId'], 'manifest');
  validateSpawnPresets(manifest);
  validateCityId(manifest.id);
  check(text(manifest.name), 'manifest.name is required');
  check(matches(/^\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?$/i, manifest.packVersion), 'Invalid manifest.packVersion');
  check(Number.isSafeInteger(manifest.engineApi) && manifest.engineApi > 0, 'Invalid manifest.engineApi');
  const paths = ['manifest.json'];
  for (const key of ['sources', 'licenses', 'overrides', 'world']) {
    if (['sources', 'licenses'].includes(key) || manifest[key] !== undefined) {
      paths.push(packPath(manifest[key], 'manifest.' + key, true));
    }
  }
  check(manifest.demo === undefined || typeof manifest.demo === 'boolean', 'manifest.demo must be boolean');
  check(!manifest.demo || manifest.world, 'A demo pack requires manifest.world');
  unique(manifest.assets ?? [], id => matches(ASSET_ID, id), 'manifest.assets');
  if (manifest.network !== undefined) {
    fields(manifest.network, ['protocolVersion', 'interactionIds'], 'manifest.network');
    check(Number.isSafeInteger(manifest.network.protocolVersion) && manifest.network.protocolVersion > 0,
      'Invalid network.protocolVersion');
    unique(manifest.network.interactionIds, id => matches(LOCAL_ID, id), 'network.interactionIds');
  }
  const local = manifest.localAssets ?? [];
  check(Array.isArray(local), 'manifest.localAssets must be a list');
  for (const asset of local) {
    fields(asset, ['id', 'path', 'sourceId', 'license'], 'local asset');
    check(matches(/^[a-z0-9_-]+$/, asset.id), 'Invalid local asset ID: ' + asset.id);
    check(text(asset.sourceId) && text(asset.license), 'Local asset requires source and license: ' + asset.id);
    paths.push(packPath(asset.path, 'local asset path'));
  }
  unique(local.map(asset => asset.id), text, 'local asset IDs');
  unique(paths.map(path => path.toLowerCase()), text, 'pack paths');
}

function validateAppearance(patch, allowed, label) {
  check(record(patch), label + ' must be an object');
  for (const [key, value] of Object.entries(patch)) {
    check(!CORE.includes(key), label + ': cannot override core field ' + key);
    check(allowed.includes(key), label + ': field ' + key + ' is not overridable');
    check(appearance[key](value), label + ': invalid value for ' + key);
  }
}

function validateVariants(variants, allowed, label) {
  check(record(variants), label + '.variants must be an object');
  for (const [variant, patch] of Object.entries(variants)) {
    check(matches(/^[a-z0-9-]+$/, variant), label + ': invalid variant ' + variant);
    validateAppearance(patch, allowed, label + '.' + variant);
  }
}

function indexAssets(layer, shared) {
  const entries = Array.isArray(layer) ? layer : layer?.assets;
  check(Array.isArray(entries), 'Asset layer requires an assets list');
  const index = new Map();
  for (const entry of entries) {
    check(record(entry) && matches(ASSET_ID, entry.id), 'Invalid asset ID in catalog');
    const { id, overridableFields = [], variants = {} } = entry;
    check(!index.has(id), 'Duplicate asset ID: ' + id);
    unique(overridableFields, key => Object.hasOwn(appearance, key), id + '.overridableFields');
    validateVariants(variants, Object.keys(appearance), id);
    if (shared) {
      check(text(entry.type) && matches(/^[a-f0-9]{64}$/, entry.sha256) &&
        Number.isSafeInteger(entry.bytes) && entry.bytes > 0 && Array.isArray(entry.lod) &&
        entry.lod.length > 0 && entry.lod.every(text) && text(entry.license),
      'Incomplete shared asset metadata: ' + id);
      unique(entry.dependencies ?? [], key => matches(ASSET_ID, key), id + '.dependencies');
      for (const key of CORE) check(!Object.hasOwn(entry, key), id + ': cannot override core field ' + key);
    }
    index.set(id, entry);
  }
  return index;
}

function checkDependencies(shared) {
  const checked = new Set();
  const active = new Set();
  function visit(id) {
    check(shared.has(id), 'Unknown shared asset dependency: ' + id);
    check(!active.has(id), 'Cyclic shared asset dependency: ' + id);
    if (checked.has(id)) return;
    active.add(id);
    for (const dependency of shared.get(id).dependencies ?? []) visit(dependency);
    active.delete(id);
    checked.add(id);
  }
  for (const id of shared.keys()) visit(id);
}

function assetProperties({ variants, overridableFields, ...properties } = {}) {
  return properties;
}

function validateProvenance(data, manifest) {
  const sources = data.sources?.sources;
  const licenses = data.licenses?.licenses;
  check(Array.isArray(sources) && sources.length, 'Source declarations are required');
  check(Array.isArray(licenses) && licenses.length, 'License declarations are required');
  for (const license of licenses) {
    check(text(license?.id) && text(license.scope) && text(license.notice), 'Incomplete license declaration');
  }
  unique(licenses.map(license => license.id), text, 'license IDs');
  const licenseIds = new Set(licenses.map(license => license.id));
  for (const source of sources) {
    check(text(source?.id) && text(source.description) && licenseIds.has(source.license),
      'Incomplete source or missing source license');
    check(['original', 'documented', 'estimated', 'synthetic'].includes(source.kind) &&
      typeof source.estimated === 'boolean' && source.estimated === (source.kind === 'estimated'),
    'Inconsistent estimate marker for source: ' + source.id);
    check(!source.estimated || text(source.basis), 'Estimated source is missing its basis: ' + source.id);
  }
  unique(sources.map(source => source.id), text, 'source IDs');
  const byId = new Map(sources.map(source => [source.id, source]));
  for (const asset of manifest.localAssets ?? []) {
    check(byId.get(asset.sourceId)?.license === asset.license,
      'Local asset must reference its declared source and license: ' + asset.id);
  }
  return byId;
}

function networkWorld(world, manifest, sources) {
  const groups = {
    junctions: ['position'], streets: ['from', 'to', 'width', 'assetId'],
    shops: ['position', 'assetId'], vehicles: ['position', 'assetId'],
    interactions: ['targetId', 'kind', 'participants', 'requiresConsent'],
  };
  fields(world, ['demo', 'coordinateSystem', 'sourceId', 'estimated', 'bounds', 'spawn', 'locale',
    ...Object.keys(groups)], 'world');
  const source = sources.get(world.sourceId);
  check(source && world.estimated === source.estimated, 'World source and estimate marker must match');
  check(world.demo === Boolean(manifest.demo), 'World demo marker must match manifest');
  check(!world.demo || (world.coordinateSystem === 'synthetic-local-meters' && source.kind === 'synthetic'),
    'Demo world requires independent synthetic local meter coordinates and source');
  check(text(world.coordinateSystem), 'World coordinate system is required');
  fields(world.bounds, ['min', 'max'], 'world.bounds');
  const point = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  const { min, max } = world.bounds;
  check(point(min) && point(max) && min.every((value, index) => value < max[index]), 'Invalid world bounds');
  const inside = value => point(value) && value.every((axis, index) => axis >= min[index] && axis <= max[index]);
  check(inside(world.spawn), 'World spawn is outside bounds');
  const entities = new Map();
  const projection = {};
  for (const [group, keys] of Object.entries(groups)) {
    check(Array.isArray(world[group]), 'world.' + group + ' must be a list');
    projection[group] = world[group].map(entity => {
      fields(entity, ['id', ...keys], 'world.' + group);
      check(matches(LOCAL_ID, entity.id), 'Invalid local world entity ID: ' + entity.id);
      check(!entities.has(entity.id), 'Duplicate local world entity ID: ' + entity.id);
      entities.set(entity.id, group);
      if (keys.includes('position')) check(inside(entity.position), entity.id + ': position is outside bounds');
      if (keys.includes('assetId')) {
        check((manifest.assets ?? []).includes(entity.assetId), entity.id + ': unknown shared asset ' + entity.assetId);
      }
      return entity;
    });
  }
  for (const street of world.streets) {
    check(street.from !== street.to && entities.get(street.from) === 'junctions' &&
      entities.get(street.to) === 'junctions', street.id + ': invalid local junction reference');
    check(Number.isFinite(street.width) && street.width > 0, street.id + ': invalid street width');
  }
  for (const interaction of world.interactions) {
    check(['shops', 'vehicles'].includes(entities.get(interaction.targetId)),
      interaction.id + ': invalid local interaction target');
    check(text(interaction.kind) && interaction.participants === 2 && interaction.requiresConsent === true,
      interaction.id + ': interaction requires two consenting participants');
  }
  const interactionIds = [...(manifest.network?.interactionIds ?? [])].sort();
  check(canonical(interactionIds) === canonical(world.interactions.map(item => item.id).sort()),
    'World interaction IDs do not match manifest.network.interactionIds');
  return { coordinateSystem: world.coordinateSystem, bounds: world.bounds, spawn: world.spawn, ...projection };
}

export class CityContext {
  constructor({ engineDefaults = [], sharedCatalog = [], cityManifest, cityOverrides = {}, cityData }) {
    const manifest = snapshot(cityManifest);
    validateManifest(manifest);
    const engine = indexAssets(snapshot(engineDefaults), false);
    const shared = indexAssets(snapshot(sharedCatalog), true);
    checkDependencies(shared);
    const overrides = snapshot(cityOverrides);
    fields(overrides, ['assets'], 'city overrides');
    check(record(overrides.assets ?? {}), 'City asset overrides must be an object');
    const city = new Map(Object.entries(overrides.assets ?? {}));
    for (const id of manifest.assets ?? []) check(shared.has(id), 'Unknown manifest shared asset: ' + id);
    for (const [id, override] of city) {
      const base = shared.get(id) ?? engine.get(id);
      check(base && record(override), 'Invalid city override or unknown asset: ' + id);
      const { variants = {}, ...patch } = override;
      const allowed = base.overridableFields ?? [];
      validateAppearance(patch, allowed, id);
      validateVariants(variants, allowed, id);
    }
    for (const [id, asset] of shared) {
      check(!engine.get(id)?.type || engine.get(id).type === asset.type, 'Asset type mismatch: ' + id);
    }
    const data = snapshot(cityData ?? {});
    let world = null;
    if (cityData !== undefined) {
      const sources = validateProvenance(data, manifest);
      if (manifest.world) world = networkWorld(data.world, manifest, sources);
    } else {
      check(!manifest.world, 'A world declaration requires cityData');
    }
    this.id = manifest.id;
    this.manifest = manifest;
    this.spawnPresets = Object.freeze(resolveSpawnPresets(manifest));
    this.defaultSpawnPresetId = this.spawnPresets[0].id;
    this.world = data.world ?? null;
    this.packHash = hash({ manifest, overrides, data });
    this.networkHash = hash({
      cityId: manifest.id, engineApi: manifest.engineApi, network: manifest.network ?? null, world,
    });
    this.resolveAsset = (id, variant) => {
      const engineEntry = engine.get(id);
      const sharedEntry = shared.get(id);
      const cityEntry = city.get(id);
      if (!engineEntry && !sharedEntry) return undefined;
      const variantPatch = entry => Object.hasOwn(entry?.variants ?? {}, variant) ? entry.variants[variant] : {};
      return snapshot({
        ...assetProperties(engineEntry), ...variantPatch(engineEntry),
        ...assetProperties(sharedEntry), ...variantPatch(sharedEntry),
        ...assetProperties(cityEntry), ...variantPatch(cityEntry),
        overridableFields: (sharedEntry ?? engineEntry).overridableFields ?? [],
      });
    };
    Object.freeze(this);
  }
}

export function createCityContext(options) {
  return new CityContext(options);
}

export function resolveAsset(context, assetId, variant) {
  return context.resolveAsset(assetId, variant);
}

// Browser callers pass parsed JSON to createCityContext. Directory loading is for CLI and server use.
export async function loadCityPack(cityDir) {
  const [{ lstat, readFile }, path] = await Promise.all([import('node:fs/promises'), import('node:path')]);
  const root = path.resolve(cityDir);
  check((await lstat(root)).isDirectory(), 'City pack must be a real directory: ' + root);
  async function read(relative) {
    let file = root;
    let info;
    for (const segment of packPath(relative, 'city file').split('/')) {
      file = path.join(file, segment);
      info = await lstat(file);
      check(!info.isSymbolicLink(), 'City file may not use a symlink: ' + relative);
    }
    check(info.isFile(), 'City declaration is not a file: ' + relative);
    return readFile(file);
  }
  async function readJson(relative) {
    try {
      return JSON.parse((await read(relative)).toString('utf8'));
    } catch (error) {
      throw new Error(relative + ': ' + error.message, { cause: error });
    }
  }
  const cityManifest = await readJson('manifest.json');
  validateManifest(cityManifest);
  const [cityOverrides, sources, licenses, world, assets] = await Promise.all([
    cityManifest.overrides ? readJson(cityManifest.overrides) : {},
    readJson(cityManifest.sources), readJson(cityManifest.licenses),
    cityManifest.world ? readJson(cityManifest.world) : null,
    Promise.all((cityManifest.localAssets ?? []).map(async asset => ({
      id: asset.id, sha256: sha256Bytes(await read(asset.path)),
    }))),
  ]);
  return { cityManifest, cityOverrides, cityData: { sources, licenses, world, assets } };
}
