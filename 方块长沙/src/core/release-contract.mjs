export const RELEASE_MANIFEST_SCHEMA_VERSION = 1;

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const SAFE_HEX_FINGERPRINT_RE = /^[0-9a-f]{8,64}$/i;
const SENSITIVE_KEY_RE =
  /(?:token|secret|password|passwd|apikey|api_key|private|credential|cookie|session|signing|dsn|connection|database_url|db_url|dbpath|db_path|filepath|file_path|homedir|bearer|jwt|Key$|Path$|(?:^|[_-])(?:key|auth|cred|pwd|env|salt|path)(?:$|[_-]))/i;
const SENSITIVE_VALUE_RE =
  /(?:-----BEGIN [A-Z ]+-----|\bBearer\s+[A-Za-z0-9._~+/-]+=*|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}|\b(?:postgres|postgresql|mysql|mariadb|mongodb|redis|sqlite|amqp|mssql):\/\/|[A-Za-z]:\\|\/(?:etc|var|home|root|Users|opt|srv|private|Volumes)\/)/i;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Object.isFrozen(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i]);
    }
  } else {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]]);
    }
  }
  return Object.freeze(value);
}

function cloneSafeValue(value) {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneSafeValue(item));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) {
      if (value[key] !== undefined) {
        out[key] = cloneSafeValue(value[key]);
      }
    }
    return out;
  }
  return undefined;
}

function requireNonEmptyString(value, fieldName) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${fieldName} must be a non-empty string`);
  }
  return value.trim();
}

function normalizeOptionalString(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    throw new TypeError(`${fieldName} must be a string when provided`);
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeVersionToken(value, fieldName) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`${fieldName} must be a non-negative finite number`);
    }
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      throw new TypeError(`${fieldName} must not be empty`);
    }
    return trimmed;
  }
  throw new TypeError(`${fieldName} must be a number or non-empty string`);
}

function parseVersionParts(version) {
  if (typeof version === 'number') {
    if (!Number.isFinite(version)) return null;
    return [version];
  }
  if (typeof version !== 'string') return null;
  const trimmed = version.trim().replace(/^v/i, '');
  if (!/^\d+(?:\.\d+)*$/.test(trimmed)) return null;
  return trimmed.split('.').map((part) => Number.parseInt(part, 10));
}

export function compareVersions(a, b) {
  const partsA = parseVersionParts(a);
  const partsB = parseVersionParts(b);
  if (!partsA || !partsB) {
    return null;
  }
  const maxLen = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < maxLen; i += 1) {
    const numA = partsA[i] ?? 0;
    const numB = partsB[i] ?? 0;
    if (numA !== numB) {
      return numA < numB ? -1 : 1;
    }
  }
  return 0;
}

export function normalizeProtocolRange(protocolRange) {
  if (protocolRange === undefined || protocolRange === null) {
    return { min: 1, max: 1 };
  }
  if (typeof protocolRange === 'number' || typeof protocolRange === 'string') {
    const single = normalizeVersionToken(protocolRange, 'protocolRange');
    if (parseVersionParts(single) === null) {
      throw new RangeError(`protocolRange "${single}" must be numeric or dot-separated version`);
    }
    return { min: single, max: single };
  }
  if (!isPlainObject(protocolRange)) {
    throw new TypeError('protocolRange must be an object with min and max');
  }
  const min = normalizeVersionToken(protocolRange.min, 'protocolRange.min');
  const max = normalizeVersionToken(protocolRange.max, 'protocolRange.max');
  const cmp = compareVersions(min, max);
  if (cmp === null) {
    throw new RangeError('protocolRange.min and protocolRange.max must be comparable versions');
  }
  if (cmp > 0) {
    throw new RangeError(`protocolRange.min (${min}) cannot exceed protocolRange.max (${max})`);
  }
  return { min, max };
}

export function isProtocolCompatible(protocolVersion, protocolRange) {
  if (protocolVersion === undefined || protocolVersion === null || !protocolRange) {
    return false;
  }
  const cmpMin = compareVersions(protocolVersion, protocolRange.min);
  const cmpMax = compareVersions(protocolVersion, protocolRange.max);
  if (cmpMin === null || cmpMax === null) {
    return false;
  }
  return cmpMin >= 0 && cmpMax <= 0;
}

function normalizeDbSchemaVersion(value, fieldName = 'dbSchemaVersion') {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`${fieldName} must be a non-negative integer`);
    }
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      throw new TypeError(`${fieldName} must not be empty`);
    }
    return trimmed;
  }
  throw new TypeError(`${fieldName} must be an integer, non-empty string, or null`);
}

function normalizeModuleEntry(moduleId, descriptor) {
  requireNonEmptyString(moduleId, 'moduleId');
  if (!isPlainObject(descriptor)) {
    throw new TypeError(`modules["${moduleId}"] must be a plain object`);
  }
  const version = requireNonEmptyString(descriptor.version, `modules["${moduleId}"].version`);
  const sha256Raw = requireNonEmptyString(descriptor.sha256, `modules["${moduleId}"].sha256`);
  if (!SHA256_HEX_RE.test(sha256Raw)) {
    throw new RangeError(`modules["${moduleId}"].sha256 must be a 64-character hex string`);
  }
  const entry = requireNonEmptyString(descriptor.entry, `modules["${moduleId}"].entry`);

  let testSuite = null;
  if (descriptor.testSuite !== undefined && descriptor.testSuite !== null) {
    if (typeof descriptor.testSuite === 'string') {
      testSuite = descriptor.testSuite.trim();
    } else if (
      Array.isArray(descriptor.testSuite) &&
      descriptor.testSuite.every((item) => typeof item === 'string' && item.trim().length > 0)
    ) {
      testSuite = descriptor.testSuite.map((item) => item.trim());
    } else {
      throw new TypeError(
        `modules["${moduleId}"].testSuite must be a string, string array, or null`
      );
    }
  }

  const normalized = {};
  for (const key of Object.keys(descriptor)) {
    if (key === 'version' || key === 'sha256' || key === 'entry' || key === 'testSuite') {
      continue;
    }
    if (descriptor[key] !== undefined) {
      normalized[key] = cloneSafeValue(descriptor[key]);
    }
  }

  return {
    ...normalized,
    version,
    sha256: sha256Raw.toLowerCase(),
    entry,
    testSuite,
  };
}

function normalizeRequiredCapabilities(value, fieldName) {
  if (value === undefined || value === null) {
    return {};
  }
  if (Array.isArray(value)) {
    const out = {};
    for (const item of value) {
      const capName = requireNonEmptyString(item, `${fieldName}[]`);
      out[capName] = true;
    }
    return out;
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) {
      const val = value[key];
      if (typeof val === 'boolean' || typeof val === 'string' || typeof val === 'number') {
        out[key] = val;
      } else {
        throw new TypeError(`${fieldName}["${key}"] must be a primitive boolean/string/number`);
      }
    }
    return out;
  }
  throw new TypeError(`${fieldName} must be a string array or plain object`);
}

function normalizeServiceSpec(serviceName, spec) {
  requireNonEmptyString(serviceName, 'serviceName');
  if (!isPlainObject(spec)) {
    throw new TypeError(`services["${serviceName}"] must be a plain object`);
  }

  const normalized = {};
  for (const key of Object.keys(spec)) {
    if (
      key === 'version' ||
      key === 'commit' ||
      key === 'protocolVersion' ||
      key === 'protocolRange' ||
      key === 'dbSchemaVersion' ||
      key === 'requiredCapabilities' ||
      key === 'expectedDbPath' ||
      key === 'expectedDbTarget' ||
      key === 'expectedDbPathFingerprint' ||
      key === 'optional'
    ) {
      continue;
    }
    if (spec[key] !== undefined) {
      normalized[key] = cloneSafeValue(spec[key]);
    }
  }

  const result = {
    ...normalized,
    optional: Boolean(spec.optional),
  };

  if (spec.version !== undefined && spec.version !== null) {
    result.version = requireNonEmptyString(spec.version, `services["${serviceName}"].version`);
  }
  if (spec.commit !== undefined && spec.commit !== null) {
    result.commit = requireNonEmptyString(spec.commit, `services["${serviceName}"].commit`);
  }
  if (spec.protocolVersion !== undefined && spec.protocolVersion !== null) {
    result.protocolVersion = normalizeVersionToken(
      spec.protocolVersion,
      `services["${serviceName}"].protocolVersion`
    );
  }
  if (spec.protocolRange !== undefined && spec.protocolRange !== null) {
    result.protocolRange = normalizeProtocolRange(spec.protocolRange);
  }
  if (spec.dbSchemaVersion !== undefined) {
    result.dbSchemaVersion = normalizeDbSchemaVersion(
      spec.dbSchemaVersion,
      `services["${serviceName}"].dbSchemaVersion`
    );
  }
  if (spec.requiredCapabilities !== undefined && spec.requiredCapabilities !== null) {
    result.requiredCapabilities = normalizeRequiredCapabilities(
      spec.requiredCapabilities,
      `services["${serviceName}"].requiredCapabilities`
    );
  } else {
    result.requiredCapabilities = {};
  }
  if (spec.expectedDbPath !== undefined && spec.expectedDbPath !== null) {
    result.expectedDbPath = normalizeOptionalString(
      spec.expectedDbPath,
      `services["${serviceName}"].expectedDbPath`
    );
  }
  if (spec.expectedDbTarget !== undefined && spec.expectedDbTarget !== null) {
    result.expectedDbTarget = normalizeOptionalString(
      spec.expectedDbTarget,
      `services["${serviceName}"].expectedDbTarget`
    );
  }
  if (spec.expectedDbPathFingerprint !== undefined && spec.expectedDbPathFingerprint !== null) {
    const fp = requireNonEmptyString(
      spec.expectedDbPathFingerprint,
      `services["${serviceName}"].expectedDbPathFingerprint`
    );
    if (!SAFE_HEX_FINGERPRINT_RE.test(fp)) {
      throw new RangeError(
        `services["${serviceName}"].expectedDbPathFingerprint must be an 8-64 hex string`
      );
    }
    result.expectedDbPathFingerprint = fp.toLowerCase();
  }

  return result;
}

function normalizeFrontendSpec(frontend) {
  if (frontend === undefined || frontend === null) {
    return null;
  }
  if (!isPlainObject(frontend)) {
    throw new TypeError('frontend must be a plain object when provided');
  }
  const out = {};
  if (frontend.bundleFingerprint !== undefined && frontend.bundleFingerprint !== null) {
    out.bundleFingerprint = requireNonEmptyString(
      frontend.bundleFingerprint,
      'frontend.bundleFingerprint'
    );
  }
  if (frontend.cacheVersion !== undefined && frontend.cacheVersion !== null) {
    out.cacheVersion = requireNonEmptyString(frontend.cacheVersion, 'frontend.cacheVersion');
  }
  if (frontend.target !== undefined && frontend.target !== null) {
    out.target = requireNonEmptyString(frontend.target, 'frontend.target');
  }
  if (Array.isArray(frontend.enabledCities)) {
    out.enabledCities = frontend.enabledCities.map((city) =>
      requireNonEmptyString(city, 'frontend.enabledCities[]')
    );
  }
  if (typeof frontend.rawSourceVerified === 'boolean') {
    out.rawSourceVerified = frontend.rawSourceVerified;
  }
  return out;
}

export function createReleaseManifest({
  productVersion,
  commit,
  dirty = false,
  modules = {},
  services = {},
  protocolRange = { min: 1, max: 1 },
  dbSchemaVersion = null,
  generatedAt = new Date().toISOString(),
  frontend = null,
} = {}) {
  const cleanProductVersion = requireNonEmptyString(productVersion, 'productVersion');
  const cleanCommit = requireNonEmptyString(commit, 'commit');
  const cleanGeneratedAt = requireNonEmptyString(generatedAt, 'generatedAt');

  if (!isPlainObject(modules)) {
    throw new TypeError('modules must be a plain object dictionary');
  }
  if (!isPlainObject(services)) {
    throw new TypeError('services must be a plain object dictionary');
  }

  const normalizedModules = {};
  for (const moduleId of Object.keys(modules).sort()) {
    normalizedModules[moduleId] = normalizeModuleEntry(moduleId, modules[moduleId]);
  }

  const normalizedServices = {};
  for (const serviceName of Object.keys(services).sort()) {
    normalizedServices[serviceName] = normalizeServiceSpec(serviceName, services[serviceName]);
  }

  const manifest = {
    schemaVersion: RELEASE_MANIFEST_SCHEMA_VERSION,
    productVersion: cleanProductVersion,
    commit: cleanCommit,
    dirty: Boolean(dirty),
    generatedAt: cleanGeneratedAt,
    protocolRange: normalizeProtocolRange(protocolRange),
    dbSchemaVersion: normalizeDbSchemaVersion(dbSchemaVersion, 'dbSchemaVersion'),
    modules: normalizedModules,
    services: normalizedServices,
  };

  const normalizedFrontend = normalizeFrontendSpec(frontend);
  if (normalizedFrontend) {
    manifest.frontend = normalizedFrontend;
  }

  return deepFreeze(manifest);
}

export function normalizeDbPath(rawPath) {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) return null;
  const unified = trimmed.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
  if (/^[A-Za-z]:\//.test(unified)) {
    return unified[0].toLowerCase() + unified.slice(1);
  }
  return unified;
}

function extractSafeDbBasename(rawPath) {
  const normalized = normalizeDbPath(rawPath);
  if (!normalized) return null;
  const segments = normalized.split('/');
  const last = segments[segments.length - 1];
  if (!last || last === '.' || last === '..') return null;
  return last;
}

function isSensitiveKey(key) {
  return typeof key === 'string' && SENSITIVE_KEY_RE.test(key);
}

function isSensitiveValue(value) {
  return typeof value === 'string' && SENSITIVE_VALUE_RE.test(value);
}

export function sanitizeHealthMetadata(input) {
  if (!isPlainObject(input)) {
    return {};
  }
  const out = {};
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      continue;
    }
    const value = input[key];
    if (value === undefined || value === null) {
      continue;
    }
    if (typeof value === 'boolean' || typeof value === 'number') {
      if (typeof value === 'number' && !Number.isFinite(value)) continue;
      out[key] = value;
      continue;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length === 0 || isSensitiveValue(trimmed)) {
        continue;
      }
      out[key] = trimmed;
      continue;
    }
    if (Array.isArray(value)) {
      const safeArr = value.filter(
        (item) =>
          (typeof item === 'string' && item.trim().length > 0 && !isSensitiveValue(item)) ||
          typeof item === 'boolean' ||
          (typeof item === 'number' && Number.isFinite(item))
      );
      out[key] = safeArr;
      continue;
    }
    if (isPlainObject(value)) {
      const nested = sanitizeHealthMetadata(value);
      if (Object.keys(nested).length > 0) {
        out[key] = nested;
      }
    }
  }
  return out;
}

export function formatServiceHealthPayload({
  serviceName,
  version,
  commit,
  protocolVersion,
  dbSchemaVersion = null,
  capabilities = {},
  status = 'ok',
  dbTarget = null,
  dbPathFingerprint = null,
} = {}) {
  const cleanServiceName = requireNonEmptyString(serviceName, 'serviceName');
  const cleanVersion = requireNonEmptyString(version, 'version');
  const cleanCommit = requireNonEmptyString(commit, 'commit');
  const cleanProtocolVersion = normalizeVersionToken(protocolVersion, 'protocolVersion');
  const cleanDbSchemaVersion = normalizeDbSchemaVersion(dbSchemaVersion, 'dbSchemaVersion');
  const cleanStatus = requireNonEmptyString(status, 'status').toLowerCase();

  const safeCapabilities = sanitizeHealthMetadata(isPlainObject(capabilities) ? capabilities : {});

  const payload = {
    ok: cleanStatus === 'ok',
    status: cleanStatus,
    schemaVersion: RELEASE_MANIFEST_SCHEMA_VERSION,
    serviceName: cleanServiceName,
    version: cleanVersion,
    commit: cleanCommit,
    protocolVersion: cleanProtocolVersion,
    dbSchemaVersion: cleanDbSchemaVersion,
    capabilities: safeCapabilities,
  };

  if (typeof dbTarget === 'string' && dbTarget.trim().length > 0) {
    const safeTarget = extractSafeDbBasename(dbTarget);
    if (safeTarget && !isSensitiveValue(safeTarget)) {
      payload.dbTarget = safeTarget;
    }
  }

  if (typeof dbPathFingerprint === 'string' && SAFE_HEX_FINGERPRINT_RE.test(dbPathFingerprint.trim())) {
    payload.dbPathFingerprint = dbPathFingerprint.trim().toLowerCase();
  }

  return deepFreeze(payload);
}

function normalizeLiveServicesMap(liveServices) {
  const map = new Map();
  if (!liveServices) return map;
  if (Array.isArray(liveServices)) {
    for (const item of liveServices) {
      if (isPlainObject(item) && typeof item.serviceName === 'string' && item.serviceName.trim()) {
        map.set(item.serviceName.trim(), item);
      }
    }
    return map;
  }
  if (isPlainObject(liveServices)) {
    for (const key of Object.keys(liveServices)) {
      if (isPlainObject(liveServices[key])) {
        map.set(key, liveServices[key]);
      }
    }
  }
  return map;
}

function resolveExpectedDbPathForService(serviceName, serviceSpec, expectedDbPath) {
  if (isPlainObject(expectedDbPath) && typeof expectedDbPath[serviceName] === 'string') {
    return expectedDbPath[serviceName];
  }
  if (typeof serviceSpec?.expectedDbPath === 'string' && serviceSpec.expectedDbPath.trim()) {
    return serviceSpec.expectedDbPath;
  }
  if (typeof expectedDbPath === 'string' && expectedDbPath.trim()) {
    return expectedDbPath;
  }
  return null;
}

export function verifyReleaseCompatibility({
  manifest,
  liveFrontend = null,
  liveServices = null,
  expectedDbPath = null,
} = {}) {
  const mismatches = [];
  const warnings = [];

  const addMismatch = (code, scope, message, expected, actual) => {
    mismatches.push({ code, scope, message, expected, actual });
  };
  const addWarning = (code, scope, message, expected, actual) => {
    warnings.push({ code, scope, message, expected, actual });
  };

  if (!isPlainObject(manifest)) {
    addMismatch(
      'MANIFEST_INVALID',
      'manifest',
      '发布源清单缺失或格式无效',
      'object',
      typeof manifest
    );
    return deepFreeze({ ok: false, mismatches, warnings });
  }

  if (manifest.schemaVersion !== RELEASE_MANIFEST_SCHEMA_VERSION) {
    addMismatch(
      'MANIFEST_SCHEMA_UNSUPPORTED',
      'manifest',
      `发布源清单 schemaVersion 不受支持（期望 ${RELEASE_MANIFEST_SCHEMA_VERSION}）`,
      RELEASE_MANIFEST_SCHEMA_VERSION,
      manifest.schemaVersion ?? null
    );
  }

  let normalizedProtocolRange = null;
  try {
    normalizedProtocolRange = normalizeProtocolRange(manifest.protocolRange);
  } catch (error) {
    addMismatch(
      'MANIFEST_PROTOCOL_RANGE_INVALID',
      'manifest',
      `发布源清单 protocolRange 无效：${error.message}`,
      '{ min, max }',
      manifest.protocolRange ?? null
    );
  }

  // 1. Frontend verification
  if (liveFrontend !== null && liveFrontend !== undefined) {
    if (!isPlainObject(liveFrontend)) {
      addMismatch(
        'FRONTEND_INVALID',
        'frontend',
        '前端运行快照格式无效',
        'object',
        typeof liveFrontend
      );
    } else {
      if (manifest.commit && liveFrontend.commit !== manifest.commit) {
        addMismatch(
          'FRONTEND_COMMIT_MISMATCH',
          'frontend',
          `前端运行 commit 与发布源不一致`,
          manifest.commit,
          liveFrontend.commit ?? null
        );
      }

      const liveFrontendVersion = liveFrontend.productVersion ?? liveFrontend.version ?? null;
      if (
        manifest.productVersion &&
        liveFrontendVersion !== null &&
        liveFrontendVersion !== manifest.productVersion
      ) {
        addMismatch(
          'FRONTEND_VERSION_MISMATCH',
          'frontend',
          `前端版本号与发布源不一致`,
          manifest.productVersion,
          liveFrontendVersion
        );
      }

      const expectedBundleFp = manifest.frontend?.bundleFingerprint ?? null;
      if (expectedBundleFp && liveFrontend.bundleFingerprint !== expectedBundleFp) {
        addMismatch(
          'FRONTEND_BUNDLE_FINGERPRINT_MISMATCH',
          'frontend',
          `前端 bundleFingerprint 与发布源不一致（可能命中旧构建产物）`,
          expectedBundleFp,
          liveFrontend.bundleFingerprint ?? null
        );
      }

      const expectedCacheVersion = manifest.frontend?.cacheVersion ?? null;
      if (expectedCacheVersion && liveFrontend.cacheVersion !== expectedCacheVersion) {
        addMismatch(
          'FRONTEND_STALE_CACHE',
          'frontend',
          `前端 cacheVersion 漂移，检测到旧缓存（Service Worker 尚未刷新到本次发布版本）`,
          expectedCacheVersion,
          liveFrontend.cacheVersion ?? null
        );
      }

      if (
        normalizedProtocolRange &&
        liveFrontend.protocolVersion !== undefined &&
        liveFrontend.protocolVersion !== null &&
        !isProtocolCompatible(liveFrontend.protocolVersion, normalizedProtocolRange)
      ) {
        addMismatch(
          'FRONTEND_PROTOCOL_INCOMPATIBLE',
          'frontend',
          `前端协议版本不在发布源允许区间内`,
          normalizedProtocolRange,
          liveFrontend.protocolVersion
        );
      }

      if (manifest.dirty === false && liveFrontend.dirty === true) {
        addWarning(
          'FRONTEND_DIRTY_BUILD',
          'frontend',
          '发布源为干净提交，但前端运行快照标记为 dirty 构建',
          false,
          true
        );
      }

      if (isPlainObject(manifest.modules) && (Object.keys(manifest.modules).length > 0 || isPlainObject(liveFrontend.modules))) {
        const reportedModules = isPlainObject(liveFrontend.modules) ? liveFrontend.modules : {};
        for (const moduleId of Object.keys(manifest.modules)) {
          if (!Object.prototype.hasOwnProperty.call(reportedModules, moduleId)) {
            const expectedMod = manifest.modules[moduleId];
            addMismatch(
              'MODULE_MISSING',
              `frontend.modules.${moduleId}`,
              `发布源声明的模块 "${moduleId}" 未在线上前端运行快照中上报`,
              expectedMod.sha256,
              null
            );
          }
        }
        for (const moduleId of Object.keys(reportedModules)) {
          const expectedMod = manifest.modules[moduleId];
          const actualMod = reportedModules[moduleId];
          if (!expectedMod) {
            addWarning(
              'FRONTEND_UNKNOWN_MODULE',
              `frontend.modules.${moduleId}`,
              `前端上报了未在发布源清单注册的模块 "${moduleId}"`,
              'registered',
              actualMod
            );
            continue;
          }
          if (isPlainObject(actualMod)) {
            if (actualMod.sha256 && actualMod.sha256.toLowerCase() !== expectedMod.sha256) {
              addMismatch(
                'MODULE_SHA256_MISMATCH',
                `frontend.modules.${moduleId}`,
                `模块 "${moduleId}" SHA-256 摘要与发布源不一致`,
                expectedMod.sha256,
                actualMod.sha256
              );
            }
            if (actualMod.version && actualMod.version !== expectedMod.version) {
              addMismatch(
                'MODULE_VERSION_MISMATCH',
                `frontend.modules.${moduleId}`,
                `模块 "${moduleId}" 版本号与发布源不一致`,
                expectedMod.version,
                actualMod.version
              );
            }
          }
        }
      }
    }
  } else if (manifest.frontend) {
    addWarning(
      'FRONTEND_UNREPORTED',
      'frontend',
      '发布源包含前端指纹信息，但本次核验未提供 liveFrontend 快照',
      manifest.frontend,
      null
    );
  }

  // 2. Backend services verification
  const liveServiceMap = normalizeLiveServicesMap(liveServices);
  const manifestServices = isPlainObject(manifest.services) ? manifest.services : {};
  const allServiceNames = new Set([
    ...Object.keys(manifestServices),
    ...Array.from(liveServiceMap.keys()),
  ]);

  for (const serviceName of Array.from(allServiceNames).sort()) {
    const scope = `service:${serviceName}`;
    const serviceSpec = manifestServices[serviceName] ?? null;
    const liveService = liveServiceMap.get(serviceName) ?? null;

    if (!liveService) {
      if (serviceSpec && !serviceSpec.optional) {
        addMismatch(
          'SERVICE_MISSING',
          scope,
          `必需服务 "${serviceName}" 未在运行快照中上报`,
          'running',
          null
        );
      } else {
        addWarning(
          'OPTIONAL_SERVICE_MISSING',
          scope,
          `可选服务 "${serviceName}" 未在运行快照中上报`,
          'running',
          null
        );
      }
      continue;
    }

    if (liveService.ok !== true || (liveService.status && liveService.status !== 'ok')) {
      addMismatch(
        'SERVICE_UNHEALTHY',
        scope,
        `服务 "${serviceName}" 健康状态异常`,
        { ok: true, status: 'ok' },
        { ok: liveService.ok ?? null, status: liveService.status ?? null }
      );
    }

    const expectedCommit = serviceSpec?.commit ?? manifest.commit ?? null;
    if (expectedCommit && liveService.commit !== expectedCommit) {
      addMismatch(
        'SERVICE_COMMIT_MISMATCH',
        scope,
        `服务 "${serviceName}" commit 与发布源不一致`,
        expectedCommit,
        liveService.commit ?? null
      );
    }

    const expectedVersion = serviceSpec?.version ?? manifest.productVersion ?? null;
    if (expectedVersion && liveService.version !== expectedVersion) {
      addMismatch(
        'SERVICE_VERSION_MISMATCH',
        scope,
        `服务 "${serviceName}" 版本号与发布源不一致`,
        expectedVersion,
        liveService.version ?? null
      );
    }

    const expectedRange = serviceSpec?.protocolRange ?? normalizedProtocolRange;
    if (expectedRange) {
      if (liveService.protocolVersion === undefined || liveService.protocolVersion === null) {
        addMismatch(
          'SERVICE_PROTOCOL_MISSING',
          scope,
          `服务 "${serviceName}" 未上报 protocolVersion`,
          expectedRange,
          null
        );
      } else if (!isProtocolCompatible(liveService.protocolVersion, expectedRange)) {
        addMismatch(
          'SERVICE_PROTOCOL_INCOMPATIBLE',
          scope,
          `服务 "${serviceName}" 协议版本与发布源不兼容`,
          expectedRange,
          liveService.protocolVersion
        );
      }
    }

    const expectedDbSchema =
      serviceSpec && Object.prototype.hasOwnProperty.call(serviceSpec, 'dbSchemaVersion')
        ? serviceSpec.dbSchemaVersion
        : manifest.dbSchemaVersion ?? null;
    if (expectedDbSchema !== null && expectedDbSchema !== undefined) {
      if (liveService.dbSchemaVersion !== expectedDbSchema) {
        addMismatch(
          'DB_SCHEMA_VERSION_MISMATCH',
          scope,
          `服务 "${serviceName}" 数据库 schemaVersion 与发布源不一致`,
          expectedDbSchema,
          liveService.dbSchemaVersion ?? null
        );
      }
    }

    // Target DB path / target verification
    const targetExpectedDbPath = resolveExpectedDbPathForService(
      serviceName,
      serviceSpec,
      expectedDbPath
    );
    const expectedDbTarget =
      serviceSpec?.expectedDbTarget ??
      (targetExpectedDbPath ? extractSafeDbBasename(targetExpectedDbPath) : null);
    const expectedDbFingerprint = serviceSpec?.expectedDbPathFingerprint ?? null;

    if (expectedDbFingerprint) {
      if (
        typeof liveService.dbPathFingerprint !== 'string' ||
        liveService.dbPathFingerprint.toLowerCase() !== expectedDbFingerprint.toLowerCase()
      ) {
        addMismatch(
          'DB_PATH_MISMATCH',
          scope,
          `服务 "${serviceName}" 数据库路径指纹与目标库不一致（疑似连错库）`,
          expectedDbFingerprint,
          liveService.dbPathFingerprint ?? null
        );
      }
    } else if (targetExpectedDbPath) {
      const normalizedExpected = normalizeDbPath(targetExpectedDbPath);
      if (typeof liveService.dbPath === 'string' && liveService.dbPath.trim().length > 0) {
        const normalizedActual = normalizeDbPath(liveService.dbPath);
        if (normalizedActual !== normalizedExpected) {
          addMismatch(
            'DB_PATH_MISMATCH',
            scope,
            `服务 "${serviceName}" 实际连接数据库路径与目标库不一致（疑似连错库）`,
            normalizedExpected,
            normalizedActual
          );
        }
      } else if (typeof liveService.dbTarget === 'string' && liveService.dbTarget.trim().length > 0) {
        const actualTarget = extractSafeDbBasename(liveService.dbTarget);
        if (expectedDbTarget && actualTarget !== expectedDbTarget) {
          addMismatch(
            'DB_PATH_MISMATCH',
            scope,
            `服务 "${serviceName}" 数据库目标名称与期望库不一致（疑似连错库）`,
            expectedDbTarget,
            actualTarget
          );
        }
      } else {
        addWarning(
          'DB_PATH_UNREPORTED',
          scope,
          `已配置期望库路径，但服务 "${serviceName}" 未上报 dbPath 或 dbTarget`,
          expectedDbTarget ?? normalizedExpected,
          null
        );
      }
    } else if (expectedDbTarget) {
      const actualTarget =
        typeof liveService.dbTarget === 'string'
          ? extractSafeDbBasename(liveService.dbTarget)
          : typeof liveService.dbPath === 'string'
            ? extractSafeDbBasename(liveService.dbPath)
            : null;
      if (actualTarget !== expectedDbTarget) {
        addMismatch(
          'DB_PATH_MISMATCH',
          scope,
          `服务 "${serviceName}" 数据库目标名称与期望不一致`,
          expectedDbTarget,
          actualTarget
        );
      }
    }

    // Capabilities verification
    const requiredCaps = serviceSpec?.requiredCapabilities;
    if (isPlainObject(requiredCaps) && Object.keys(requiredCaps).length > 0) {
      const liveCaps = isPlainObject(liveService.capabilities) ? liveService.capabilities : {};
      for (const capName of Object.keys(requiredCaps).sort()) {
        const expectedCapValue = requiredCaps[capName];
        const actualCapValue = liveCaps[capName];
        if (actualCapValue !== expectedCapValue) {
          addMismatch(
            'CAPABILITY_DISABLED',
            `${scope}.capabilities.${capName}`,
            `服务 "${serviceName}" 所需能力开关 "${capName}" 未满足期望值`,
            expectedCapValue,
            actualCapValue ?? false
          );
        }
      }
    }
  }

  return deepFreeze({
    ok: mismatches.length === 0,
    mismatches,
    warnings,
  });
}
