#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyReleaseCompatibility } from '../../src/core/release-contract.mjs';
import { parseModuleSpec } from './release-manifest.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '../..');

const DEFAULT_SSH_PORT = 22;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_BUILD_INFO_PATH = '/build-info.json';
const DEFAULT_MANIFEST_OUT = 'dist/release-manifest.json';

const UNSAFE_SHELL_RE = /[;&|$`<>'"\r\n\0]/;
const SYSTEMD_UNIT_RE = /^[A-Za-z0-9@._:-]+$/;
const HOST_RE = /^[A-Za-z0-9._:@-]+$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toPosixRelPath(relPath) {
  return String(relPath).replace(/\\/g, '/').replace(/^\.\//, '');
}

function normalizeOptionalString(value) {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parsePositiveInt(raw, label, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(`Invalid ${label}: expected positive integer, got "${raw}"`);
  }
  const num = Number.parseInt(text, 10);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    throw new Error(`Out-of-range ${label}: must be between ${min} and ${max}, got ${num}`);
  }
  return num;
}

function parseVersionToken(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const text = String(raw).trim();
  if (/^\d+$/.test(text)) return Number.parseInt(text, 10);
  return text;
}

function parseDbSchemaToken(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const text = String(raw).trim();
  if (text.toLowerCase() === 'none' || text.toLowerCase() === 'null') return null;
  if (/^\d+$/.test(text)) return Number.parseInt(text, 10);
  return text;
}

function parseListOrJson(raw, label) {
  if (raw === undefined || raw === null || raw === '') return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        return JSON.parse(trimmed);
      } catch (error) {
        throw new Error(`Invalid JSON for ${label}: ${error.message}`);
      }
    }
    return trimmed
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (isPlainObject(raw)) return raw;
  throw new Error(`Unsupported value type for ${label}`);
}

function parseHealthEndpointPairs(raw, label) {
  if (raw === undefined || raw === null || raw === '') return {};
  if (isPlainObject(raw)) {
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      const key = k.trim();
      const val = normalizeOptionalString(v);
      if (key && val) out[key] = val;
    }
    return out;
  }
  const list = parseListOrJson(raw, label);
  if (isPlainObject(list)) {
    return parseHealthEndpointPairs(list, label);
  }
  const out = {};
  for (const item of list) {
    const str = String(item).trim();
    const eqIdx = str.indexOf('=');
    if (eqIdx <= 0 || eqIdx === str.length - 1) {
      throw new Error(`Invalid ${label} entry "${str}": expected "serviceName=urlOrPath"`);
    }
    const name = str.slice(0, eqIdx).trim();
    const target = str.slice(eqIdx + 1).trim();
    if (!name || !target) {
      throw new Error(`Invalid ${label} entry "${str}": serviceName and target must be non-empty`);
    }
    out[name] = target;
  }
  return out;
}

function parseExpectedDbPathValue(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (isPlainObject(raw)) return raw;
  const text = String(raw).trim();
  if (!text) return null;
  if (text.startsWith('{')) {
    return JSON.parse(text);
  }
  return text;
}

function shellQuote(arg) {
  return `'${String(arg).replace(/'/g, `'\\''`)}'`;
}

function validateSafeRemotePath(remotePath, label) {
  const clean = normalizeOptionalString(remotePath);
  if (!clean) return null;
  if (!clean.startsWith('/')) {
    throw new Error(`Invalid ${label} "${clean}": remote path must be an absolute POSIX path`);
  }
  if (UNSAFE_SHELL_RE.test(clean) || clean.split('/').includes('..')) {
    throw new Error(`Unsafe ${label} "${clean}": contains disallowed characters or traversal`);
  }
  return clean.replace(/\/+$/, '') || '/';
}

function validateBaseUrl(rawUrl) {
  const clean = normalizeOptionalString(rawUrl);
  if (!clean) return null;
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error(`Invalid baseUrl "${clean}": must be a valid http(s) URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid baseUrl "${clean}": protocol must be http: or https:`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

function resolveEndpointUrl(baseUrl, pathOrUrl) {
  const clean = normalizeOptionalString(pathOrUrl);
  if (!clean) return null;
  if (/^https?:\/\//i.test(clean)) {
    return new URL(clean).toString();
  }
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const normalizedPath = clean.startsWith('/') ? clean.slice(1) : clean;
  return new URL(normalizedPath, normalizedBase).toString();
}

function normalizeRelativeProjectPath(rawPath, rootDir, label) {
  const rel = toPosixRelPath(String(rawPath).trim());
  if (!rel || path.isAbsolute(rel) || rel.startsWith('/')) {
    throw new Error(`Invalid ${label} "${rawPath}": must be a relative path inside project root`);
  }
  const abs = path.resolve(rootDir, rel);
  const check = path.relative(rootDir, abs);
  if (check.startsWith('..') || path.isAbsolute(check)) {
    throw new Error(`Invalid ${label} "${rawPath}": path escapes project root`);
  }
  return toPosixRelPath(check);
}

export function formatDeployUsage() {
  return [
    'Usage: node scripts/ops/deploy-release.mjs [options]',
    '',
    'Configuration priority: CLI args > --config <json> > environment variables',
    'No server IP, SSH key path, domain, or city name is ever hardcoded.',
    '',
    'Required deployment targets (via CLI, --config, or env):',
    '  --ssh-host <host>                Env: DEPLOY_SSH_HOST (e.g. deploy@host)',
    '  --ssh-key <path>                 Env: DEPLOY_SSH_KEY (explicit SSH private key path)',
    '  --web-root <remote-path>         Env: DEPLOY_WEB_ROOT (remote static web root)',
    '  --app-root <remote-path>         Env: DEPLOY_APP_ROOT (remote backend app root)',
    '  --base-url <url>                 Env: DEPLOY_BASE_URL (live http/https base URL)',
    '',
    'Optional deployment options:',
    '  --config <json>                  Path to JSON deployment config file',
    '  --root <dir>                     Project root directory (default: repo root)',
    '  --ssh-user <user>                Env: DEPLOY_SSH_USER (if omitted from --ssh-host)',
    '  --ssh-port <port>                Env: DEPLOY_SSH_PORT (default: 22)',
    '  --services <csv|json>            Env: DEPLOY_SERVICES (target systemd services)',
    '  --service <name>                 Repeatable target systemd service name',
    '  --module <name=entry[@v][#test]> Repeatable backend/open module manifest spec',
    '  --backend-path <rel-path>        Repeatable relative path to sync to appRoot',
    '  --health-endpoint <name=urlPath> Repeatable health endpoint override',
    '  --build-info-path <urlOrPath>    Frontend build-info endpoint (default: /build-info.json)',
    '  --manifest-out <path>            Manifest output path (default: dist/release-manifest.json)',
    '  --expected-db-path <path|json>   Expected DB path or per-service map for verification',
    '  --protocol-min <v>               Minimum compatible protocol version (default: 1)',
    '  --protocol-max <v>               Maximum compatible protocol version (default: 1)',
    '  --db-schema-version <v|none>     Expected DB schema version (default: 1)',
    '  --timeout-ms <ms>                HTTP health check timeout in ms (default: 10000)',
    '  --skip-build                     Skip frontend build step (still runs guards & audit)',
    '  --dry-run                        Print full auditable plan with zero disk/network writes',
    '  --json                           Emit machine-readable JSON output',
    '  -h, --help                       Show this help text',
  ].join('\n');
}

/**
 * Pure CLI argument parser for deploy-release.mjs.
 */
export function parseDeployArgs(argv = []) {
  const args = {
    configPath: null,
    rootDir: null,
    sshHost: null,
    sshUser: null,
    sshPort: null,
    sshKey: null,
    webRoot: null,
    appRoot: null,
    baseUrl: null,
    services: [],
    modules: [],
    backendPaths: [],
    healthEndpoints: {},
    buildInfoPath: null,
    manifestOut: null,
    expectedDbPath: null,
    protocolMin: null,
    protocolMax: null,
    dbSchemaVersion: undefined,
    timeoutMs: null,
    skipBuild: false,
    dryRun: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const rawToken = argv[i];
    let flag = rawToken;
    let inlineValue = null;
    if (rawToken.startsWith('--') && rawToken.includes('=')) {
      const eqIdx = rawToken.indexOf('=');
      flag = rawToken.slice(0, eqIdx);
      inlineValue = rawToken.slice(eqIdx + 1);
    }

    const takeValue = () => {
      if (inlineValue !== null) {
        if (inlineValue.length === 0 || inlineValue.startsWith('-')) {
          throw new Error(`Missing value for ${flag}`);
        }
        return inlineValue;
      }
      if (i + 1 >= argv.length || String(argv[i + 1]).startsWith('-')) {
        throw new Error(`Missing value for ${flag}`);
      }
      i += 1;
      return argv[i];
    };

    switch (flag) {
      case '--config':
        args.configPath = takeValue();
        break;
      case '--root':
        args.rootDir = takeValue();
        break;
      case '--ssh-host':
        args.sshHost = takeValue();
        break;
      case '--ssh-user':
        args.sshUser = takeValue();
        break;
      case '--ssh-port':
        args.sshPort = parsePositiveInt(takeValue(), '--ssh-port', { min: 1, max: 65535 });
        break;
      case '--ssh-key':
        args.sshKey = takeValue();
        break;
      case '--web-root':
        args.webRoot = takeValue();
        break;
      case '--app-root':
        args.appRoot = takeValue();
        break;
      case '--base-url':
        args.baseUrl = takeValue();
        break;
      case '--services': {
        const parsed = parseListOrJson(takeValue(), '--services');
        if (Array.isArray(parsed)) {
          args.services.push(...parsed);
        } else {
          args.services.push(parsed);
        }
        break;
      }
      case '--service':
        args.services.push(takeValue());
        break;
      case '--module':
      case '--backend-module':
        args.modules.push(takeValue());
        break;
      case '--backend-path':
        args.backendPaths.push(takeValue());
        break;
      case '--health-endpoint': {
        const parsed = parseHealthEndpointPairs(takeValue(), '--health-endpoint');
        Object.assign(args.healthEndpoints, parsed);
        break;
      }
      case '--build-info-path':
        args.buildInfoPath = takeValue();
        break;
      case '--manifest-out':
        args.manifestOut = takeValue();
        break;
      case '--expected-db-path':
        args.expectedDbPath = parseExpectedDbPathValue(takeValue());
        break;
      case '--protocol-min':
        args.protocolMin = parseVersionToken(takeValue(), 1);
        break;
      case '--protocol-max':
        args.protocolMax = parseVersionToken(takeValue(), 1);
        break;
      case '--db-schema-version':
        args.dbSchemaVersion = parseDbSchemaToken(takeValue(), 1);
        break;
      case '--timeout-ms':
        args.timeoutMs = parsePositiveInt(takeValue(), '--timeout-ms', { min: 100, max: 300_000 });
        break;
      case '--skip-build':
        args.skipBuild = true;
        break;
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--json':
        args.json = true;
        break;
      case '-h':
      case '--help':
        args.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${rawToken}`);
    }
  }

  return args;
}

function normalizeServicesInput(rawServices, baseUrl, healthEndpointOverrides) {
  const entries = [];
  const pushItem = (item) => {
    if (typeof item === 'string') {
      const name = item.trim();
      if (!name) return;
      entries.push({ name, unit: name, contract: {} });
      return;
    }
    if (isPlainObject(item)) {
      if (typeof item.name === 'string' && item.name.trim()) {
        const name = item.name.trim();
        const unit = normalizeOptionalString(item.unit) ?? name;
        const {
          name: _n,
          unit: _u,
          healthUrl: rawHealthUrl,
          healthPath: rawHealthPath,
          ...contract
        } = item;
        entries.push({
          name,
          unit,
          healthTarget: normalizeOptionalString(rawHealthUrl ?? rawHealthPath),
          contract,
        });
      } else {
        for (const [key, spec] of Object.entries(item)) {
          const name = key.trim();
          if (!name) continue;
          const obj = isPlainObject(spec) ? spec : {};
          const unit = normalizeOptionalString(obj.unit) ?? name;
          const { unit: _u, healthUrl: rawHealthUrl, healthPath: rawHealthPath, ...contract } = obj;
          entries.push({
            name,
            unit,
            healthTarget: normalizeOptionalString(rawHealthUrl ?? rawHealthPath),
            contract,
          });
        }
      }
      return;
    }
    throw new Error('Each service entry must be a string or plain object');
  };

  if (Array.isArray(rawServices)) {
    for (const item of rawServices) pushItem(item);
  } else if (isPlainObject(rawServices)) {
    pushItem(rawServices);
  } else if (typeof rawServices === 'string' && rawServices.trim()) {
    const parsed = parseListOrJson(rawServices, 'services');
    return normalizeServicesInput(parsed, baseUrl, healthEndpointOverrides);
  }

  const byName = new Map();
  for (const entry of entries) {
    if (!SYSTEMD_UNIT_RE.test(entry.unit)) {
      throw new Error(`Invalid systemd unit name "${entry.unit}" for service "${entry.name}"`);
    }
    const endpointTarget =
      healthEndpointOverrides[entry.name] ?? entry.healthTarget ?? `/api/${entry.name}/health`;
    const healthUrl = resolveEndpointUrl(baseUrl, endpointTarget);
    byName.set(entry.name, {
      name: entry.name,
      unit: entry.unit,
      healthUrl,
      contract: entry.contract,
    });
  }

  return Array.from(byName.values());
}

function normalizeModulesInput(rawModules, rootDir) {
  const list = [];
  if (Array.isArray(rawModules)) {
    for (const item of rawModules) {
      if (typeof item === 'string') {
        const parsed = parseModuleSpec(item, undefined);
        parsed.entry = normalizeRelativeProjectPath(parsed.entry, rootDir, `module "${parsed.name}"`);
        list.push(parsed);
      } else if (isPlainObject(item) && typeof item.name === 'string' && typeof item.entry === 'string') {
        list.push({
          ...item,
          name: item.name.trim(),
          entry: normalizeRelativeProjectPath(item.entry, rootDir, `module "${item.name}"`),
        });
      } else {
        throw new Error('Each backend module must be a "name=entry" spec or { name, entry } object');
      }
    }
  } else if (isPlainObject(rawModules)) {
    for (const [name, spec] of Object.entries(rawModules)) {
      if (!isPlainObject(spec) || typeof spec.entry !== 'string') {
        throw new Error(`Module "${name}" must specify an "entry" path`);
      }
      list.push({
        ...spec,
        name: name.trim(),
        entry: normalizeRelativeProjectPath(spec.entry, rootDir, `module "${name}"`),
      });
    }
  }
  return list;
}

/**
 * Pure planner: merges CLI > config > env, validates required fields (zero hardcoded
 * IP/key/domain/city fallbacks), and returns a complete auditable deployment plan.
 */
export function resolveDeployPlan({
  cliArgs = {},
  config = null,
  env = {},
  rootDir = DEFAULT_PROJECT_ROOT,
} = {}) {
  const cfg = isPlainObject(config) ? config : {};
  const resolvedRoot = path.resolve(cliArgs.rootDir ?? cfg.rootDir ?? rootDir);

  const sshHost = normalizeOptionalString(cliArgs.sshHost ?? cfg.sshHost ?? env.DEPLOY_SSH_HOST);
  const sshUser = normalizeOptionalString(cliArgs.sshUser ?? cfg.sshUser ?? env.DEPLOY_SSH_USER);
  const sshPortRaw = cliArgs.sshPort ?? cfg.sshPort ?? env.DEPLOY_SSH_PORT ?? DEFAULT_SSH_PORT;
  const sshPort = parsePositiveInt(sshPortRaw, 'sshPort', { min: 1, max: 65535 });
  const sshKey = normalizeOptionalString(cliArgs.sshKey ?? cfg.sshKey ?? env.DEPLOY_SSH_KEY);
  const webRootRaw = normalizeOptionalString(cliArgs.webRoot ?? cfg.webRoot ?? env.DEPLOY_WEB_ROOT);
  const appRootRaw = normalizeOptionalString(cliArgs.appRoot ?? cfg.appRoot ?? env.DEPLOY_APP_ROOT);
  const baseUrlRaw = normalizeOptionalString(cliArgs.baseUrl ?? cfg.baseUrl ?? env.DEPLOY_BASE_URL);

  const missing = [];
  if (!sshHost) missing.push('sshHost (--ssh-host / config.sshHost / DEPLOY_SSH_HOST)');
  if (!sshKey) missing.push('sshKey (--ssh-key / config.sshKey / DEPLOY_SSH_KEY)');
  if (!webRootRaw) missing.push('webRoot (--web-root / config.webRoot / DEPLOY_WEB_ROOT)');
  if (!appRootRaw) missing.push('appRoot (--app-root / config.appRoot / DEPLOY_APP_ROOT)');
  if (!baseUrlRaw) missing.push('baseUrl (--base-url / config.baseUrl / DEPLOY_BASE_URL)');

  if (missing.length > 0) {
    throw new Error(
      `Missing required deployment configuration (no hardcoded defaults allowed): ${missing.join(', ')}`
    );
  }

  if (!HOST_RE.test(sshHost) || UNSAFE_SHELL_RE.test(sshHost)) {
    throw new Error(`Invalid sshHost "${sshHost}": contains disallowed characters`);
  }
  if (sshUser && (!HOST_RE.test(sshUser) || sshUser.includes('@') || UNSAFE_SHELL_RE.test(sshUser))) {
    throw new Error(`Invalid sshUser "${sshUser}": contains disallowed characters`);
  }

  const sshTarget = sshHost.includes('@') || !sshUser ? sshHost : `${sshUser}@${sshHost}`;
  const webRoot = validateSafeRemotePath(webRootRaw, 'webRoot');
  const appRoot = validateSafeRemotePath(appRootRaw, 'appRoot');
  const baseUrl = validateBaseUrl(baseUrlRaw);

  const buildInfoPath =
    normalizeOptionalString(
      cliArgs.buildInfoPath ?? cfg.buildInfoPath ?? env.DEPLOY_BUILD_INFO_PATH ?? env.DEPLOY_BUILD_INFO_URL
    ) ?? DEFAULT_BUILD_INFO_PATH;
  const buildInfoUrl = resolveEndpointUrl(baseUrl, buildInfoPath);

  const manifestOutRelOrAbs =
    normalizeOptionalString(cliArgs.manifestOut ?? cfg.manifestOut ?? env.DEPLOY_MANIFEST_OUT) ??
    DEFAULT_MANIFEST_OUT;
  const manifestOut = path.isAbsolute(manifestOutRelOrAbs)
    ? manifestOutRelOrAbs
    : path.resolve(resolvedRoot, manifestOutRelOrAbs);

  const healthEndpoints = {
    ...parseHealthEndpointPairs(env.DEPLOY_HEALTH_ENDPOINTS, 'DEPLOY_HEALTH_ENDPOINTS'),
    ...parseHealthEndpointPairs(cfg.healthEndpoints, 'config.healthEndpoints'),
    ...(isPlainObject(cliArgs.healthEndpoints) ? cliArgs.healthEndpoints : {}),
  };

  const hasCliServices = Array.isArray(cliArgs.services) && cliArgs.services.length > 0;
  const rawServices = hasCliServices
    ? cliArgs.services
    : cfg.services !== undefined
      ? cfg.services
      : env.DEPLOY_SERVICES !== undefined
        ? parseListOrJson(env.DEPLOY_SERVICES, 'DEPLOY_SERVICES')
        : [];
  const services = normalizeServicesInput(rawServices, baseUrl, healthEndpoints);

  const hasCliModules = Array.isArray(cliArgs.modules) && cliArgs.modules.length > 0;
  const rawModules = hasCliModules
    ? cliArgs.modules
    : cfg.backendModules !== undefined
      ? cfg.backendModules
      : cfg.modules !== undefined
        ? cfg.modules
        : env.DEPLOY_BACKEND_MODULES !== undefined
          ? parseListOrJson(env.DEPLOY_BACKEND_MODULES, 'DEPLOY_BACKEND_MODULES')
          : [];
  const modules = normalizeModulesInput(rawModules, resolvedRoot);

  const hasCliBackendPaths = Array.isArray(cliArgs.backendPaths) && cliArgs.backendPaths.length > 0;
  const rawBackendPaths = hasCliBackendPaths
    ? cliArgs.backendPaths
    : cfg.backendPaths !== undefined
      ? cfg.backendPaths
      : env.DEPLOY_BACKEND_PATHS !== undefined
        ? parseListOrJson(env.DEPLOY_BACKEND_PATHS, 'DEPLOY_BACKEND_PATHS')
        : modules.map((mod) => mod.entry);
  const backendPaths = Array.from(
    new Set(
      (Array.isArray(rawBackendPaths) ? rawBackendPaths : [rawBackendPaths])
        .filter(Boolean)
        .map((entry) => normalizeRelativeProjectPath(entry, resolvedRoot, 'backendPath'))
    )
  );

  const protocolMin = parseVersionToken(
    cliArgs.protocolMin ?? cfg.protocolRange?.min ?? cfg.protocolMin ?? env.DEPLOY_PROTOCOL_MIN,
    1
  );
  const protocolMax = parseVersionToken(
    cliArgs.protocolMax ?? cfg.protocolRange?.max ?? cfg.protocolMax ?? env.DEPLOY_PROTOCOL_MAX,
    1
  );
  const dbSchemaVersion =
    cliArgs.dbSchemaVersion !== undefined
      ? cliArgs.dbSchemaVersion
      : cfg.dbSchemaVersion !== undefined
        ? cfg.dbSchemaVersion
        : env.DEPLOY_DB_SCHEMA_VERSION !== undefined
          ? parseDbSchemaToken(env.DEPLOY_DB_SCHEMA_VERSION, 1)
          : 1;

  const expectedDbPath =
    cliArgs.expectedDbPath ??
    cfg.expectedDbPath ??
    parseExpectedDbPathValue(env.DEPLOY_EXPECTED_DB_PATH);

  const timeoutMs = parsePositiveInt(
    cliArgs.timeoutMs ?? cfg.timeoutMs ?? env.DEPLOY_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS,
    'timeoutMs',
    { min: 100, max: 300_000 }
  );

  const dryRun = Boolean(cliArgs.dryRun ?? cfg.dryRun ?? false);
  const skipBuild = Boolean(cliArgs.skipBuild ?? cfg.skipBuild ?? false);
  const useSudo = cfg.useSudo !== undefined ? Boolean(cfg.useSudo) : true;

  const serviceContracts = {};
  for (const svc of services) {
    serviceContracts[svc.name] = { ...svc.contract };
  }

  const manifestArgs = [
    'scripts/ops/release-manifest.mjs',
    '--generate',
    '--root',
    resolvedRoot,
    '--protocol-min',
    String(protocolMin),
    '--protocol-max',
    String(protocolMax),
    '--db-schema-version',
    dbSchemaVersion === null ? 'none' : String(dbSchemaVersion),
    '--out',
    manifestOut,
  ];
  for (const mod of modules) {
    let spec = `${mod.name}=${mod.entry}`;
    if (mod.version) spec += `@${mod.version}`;
    if (mod.testSuite && typeof mod.testSuite === 'string') spec += `#${mod.testSuite}`;
    manifestArgs.push('--module', spec);
  }

  const sshBaseArgs = [
    '-i',
    sshKey,
    '-p',
    String(sshPort),
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=accept-new',
  ];
  const scpBaseArgs = [
    '-i',
    sshKey,
    '-P',
    String(sshPort),
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=accept-new',
  ];

  const restartPrefix = useSudo ? 'sudo systemctl restart' : 'systemctl restart';
  const restartUnitsCmd =
    services.length > 0
      ? `${restartPrefix} ${services.map((svc) => shellQuote(svc.unit)).join(' ')}`
      : null;

  const steps = [
    {
      id: 'guard-architecture',
      stage: 1,
      title: 'Run architecture-guard static verification',
      remote: false,
      skipped: false,
      command: { bin: 'node', args: ['scripts/guard/architecture-guard.mjs'] },
    },
    {
      id: 'guard-repo',
      stage: 1,
      title: 'Run repo-guard repository hygiene check',
      remote: false,
      skipped: false,
      command: { bin: 'node', args: ['scripts/guard/repo-guard.mjs', '--all'] },
    },
    {
      id: 'build-frontend',
      stage: 2,
      title: 'Build frontend dist/ bundle',
      remote: false,
      skipped: skipBuild,
      command: { bin: 'npm', args: ['run', 'build'] },
    },
    {
      id: 'audit-static',
      stage: 2,
      title: 'Audit dist/ static assets',
      remote: false,
      skipped: false,
      command: { bin: 'node', args: ['scripts/audit-static.mjs'] },
    },
    {
      id: 'generate-release-manifest',
      stage: 3,
      title: 'Generate single-source release-manifest.json',
      remote: false,
      skipped: false,
      command: { bin: 'node', args: manifestArgs },
      details: {
        out: manifestOut,
        moduleCount: modules.length,
        serviceCount: services.length,
      },
    },
    {
      id: 'sync-frontend-dist',
      stage: 4,
      title: 'Pack and sync dist/ static artifacts to remote webRoot',
      remote: true,
      skipped: dryRun,
      details: {
        sourceDir: path.join(resolvedRoot, 'dist'),
        remoteTarget: `${sshTarget}:${webRoot}`,
      },
      commands: [
        { bin: 'tar', args: ['-czf', '<tmp>/frontend-dist.tar.gz', '-C', 'dist', '.'] },
        { bin: 'scp', args: [...scpBaseArgs, '<tmp>/frontend-dist.tar.gz', `${sshTarget}:/tmp/frontend-dist.tar.gz`] },
        {
          bin: 'ssh',
          args: [
            ...sshBaseArgs,
            sshTarget,
            `mkdir -p ${shellQuote(webRoot)} && tar -xzf /tmp/frontend-dist.tar.gz -C ${shellQuote(webRoot)} && rm -f /tmp/frontend-dist.tar.gz`,
          ],
        },
      ],
    },
    {
      id: 'sync-backend-modules',
      stage: 4,
      title: 'Pack and sync declared backend modules to remote appRoot',
      remote: true,
      skipped: dryRun || backendPaths.length === 0,
      details: {
        backendPaths,
        remoteTarget: `${sshTarget}:${appRoot}`,
      },
      commands:
        backendPaths.length > 0
          ? [
              { bin: 'tar', args: ['-czf', '<tmp>/backend-modules.tar.gz', ...backendPaths] },
              {
                bin: 'scp',
                args: [...scpBaseArgs, '<tmp>/backend-modules.tar.gz', `${sshTarget}:/tmp/backend-modules.tar.gz`],
              },
              {
                bin: 'ssh',
                args: [
                  ...sshBaseArgs,
                  sshTarget,
                  `mkdir -p ${shellQuote(appRoot)} && tar -xzf /tmp/backend-modules.tar.gz -C ${shellQuote(appRoot)} && rm -f /tmp/backend-modules.tar.gz`,
                ],
              },
            ]
          : [],
    },
    {
      id: 'restart-systemd-services',
      stage: 4,
      title: 'Restart target systemd services',
      remote: true,
      skipped: dryRun || services.length === 0,
      details: {
        units: services.map((svc) => svc.unit),
      },
      commands: restartUnitsCmd
        ? [{ bin: 'ssh', args: [...sshBaseArgs, sshTarget, restartUnitsCmd] }]
        : [],
    },
    {
      id: 'verify-live-release',
      stage: 5,
      title: 'Fetch live /build-info.json & service /health and run verifyReleaseCompatibility',
      remote: true,
      skipped: dryRun,
      details: {
        buildInfoUrl,
        serviceHealthUrls: Object.fromEntries(services.map((svc) => [svc.name, svc.healthUrl])),
      },
    },
  ];

  return {
    dryRun,
    skipBuild,
    useSudo,
    rootDir: resolvedRoot,
    manifestOut,
    timeoutMs,
    target: {
      sshTarget,
      sshHost,
      sshUser,
      sshPort,
      sshKey,
      webRoot,
      appRoot,
      baseUrl,
      buildInfoUrl,
    },
    sshBaseArgs,
    scpBaseArgs,
    manifestConfig: {
      modules,
      services: serviceContracts,
      protocolRange: { min: protocolMin, max: protocolMax },
      dbSchemaVersion,
      expectedDbPath,
    },
    backendPaths,
    services,
    steps,
  };
}

function unwrapHttpResponse(rawResponse) {
  if (!isPlainObject(rawResponse)) {
    return {
      isWrapper: false,
      httpOk: false,
      httpStatus: null,
      error: 'Response must be an object',
      body: null,
    };
  }

  const looksLikeWrapper =
    Object.prototype.hasOwnProperty.call(rawResponse, 'body') ||
    (typeof rawResponse.status === 'number' && !Object.prototype.hasOwnProperty.call(rawResponse, 'serviceName')) ||
    Object.prototype.hasOwnProperty.call(rawResponse, 'error');

  if (!looksLikeWrapper) {
    return {
      isWrapper: false,
      httpOk: true,
      httpStatus: 200,
      error: null,
      body: rawResponse,
    };
  }

  const httpStatus = typeof rawResponse.status === 'number' ? rawResponse.status : null;
  const httpOk =
    typeof rawResponse.ok === 'boolean'
      ? rawResponse.ok && (httpStatus === null || (httpStatus >= 200 && httpStatus < 300))
      : httpStatus !== null
        ? httpStatus >= 200 && httpStatus < 300
        : !rawResponse.error;

  return {
    isWrapper: true,
    httpOk,
    httpStatus,
    error: normalizeOptionalString(rawResponse.error),
    body: isPlainObject(rawResponse.body) ? rawResponse.body : null,
  };
}

/**
 * Pure snapshot assembler: converts live HTTP responses from /build-info.json and
 * service /health endpoints into the { liveFrontend, liveServices, expectedDbPath }
 * structure consumed by verifyReleaseCompatibility().
 */
export function buildLiveSnapshotFromResponses({
  buildInfoResponse = null,
  serviceResponses = {},
  expectedDbPath = null,
  collectedAt = new Date().toISOString(),
} = {}) {
  const probeErrors = [];

  // 1. Assemble liveFrontend from /build-info.json
  let liveFrontend = null;
  if (buildInfoResponse !== null && buildInfoResponse !== undefined) {
    const parsed = unwrapHttpResponse(buildInfoResponse);
    if (!parsed.httpOk || !parsed.body) {
      const reason =
        parsed.error ??
        (parsed.httpStatus !== null ? `HTTP ${parsed.httpStatus}` : 'Invalid build-info response');
      probeErrors.push({ scope: 'frontend', status: parsed.httpStatus, error: reason });
      liveFrontend = {
        ok: false,
        httpStatus: parsed.httpStatus,
        error: reason,
        commit: null,
        bundleFingerprint: null,
        cacheVersion: null,
      };
    } else {
      const b = parsed.body;
      liveFrontend = {};
      if (b.commit !== undefined || b.gitCommit !== undefined || b.gitSha !== undefined) {
        liveFrontend.commit = b.commit ?? b.gitCommit ?? b.gitSha ?? null;
      }
      const ver = b.productVersion ?? b.version ?? null;
      if (ver !== null) {
        liveFrontend.productVersion = ver;
        liveFrontend.version = ver;
      }
      if (b.bundleFingerprint !== undefined) liveFrontend.bundleFingerprint = b.bundleFingerprint;
      if (b.cacheVersion !== undefined) liveFrontend.cacheVersion = b.cacheVersion;
      if (b.protocolVersion !== undefined) liveFrontend.protocolVersion = b.protocolVersion;
      if (typeof b.dirty === 'boolean') liveFrontend.dirty = b.dirty;
      if (isPlainObject(b.modules)) liveFrontend.modules = b.modules;
      if (Array.isArray(b.enabledCities)) liveFrontend.enabledCities = b.enabledCities;
      if (typeof b.rawSourceVerified === 'boolean') {
        liveFrontend.rawSourceVerified = b.rawSourceVerified;
      }
    }
  }

  // 2. Assemble liveServices from each service /health response
  const liveServices = {};
  const entries = [];
  if (Array.isArray(serviceResponses)) {
    for (const item of serviceResponses) {
      if (!isPlainObject(item)) continue;
      const name = normalizeOptionalString(item.serviceName ?? item.name ?? item.body?.serviceName);
      if (name) entries.push([name, item]);
    }
  } else if (isPlainObject(serviceResponses)) {
    for (const [name, resp] of Object.entries(serviceResponses)) {
      entries.push([name, resp]);
    }
  }

  for (const [serviceName, rawResp] of entries) {
    const parsed = unwrapHttpResponse(rawResp);
    if (!parsed.httpOk || !parsed.body) {
      const reason =
        parsed.error ??
        (parsed.httpStatus !== null ? `HTTP ${parsed.httpStatus}` : 'Invalid health response');
      probeErrors.push({ scope: `service:${serviceName}`, status: parsed.httpStatus, error: reason });
      liveServices[serviceName] = {
        ...(parsed.body ?? {}),
        serviceName,
        ok: false,
        status: 'error',
        httpStatus: parsed.httpStatus,
        error: reason,
      };
      continue;
    }

    const body = parsed.body;
    const statusText =
      typeof body.status === 'string' && body.status.trim()
        ? body.status.trim().toLowerCase()
        : body.ok === true
          ? 'ok'
          : 'error';
    const isOk = typeof body.ok === 'boolean' ? body.ok : statusText === 'ok';

    liveServices[serviceName] = {
      ...body,
      serviceName: normalizeOptionalString(body.serviceName) ?? serviceName,
      ok: isOk,
      status: statusText,
    };
  }

  return {
    collectedAt,
    liveFrontend,
    liveServices,
    expectedDbPath,
    probeErrors,
  };
}

function runCommandOrThrow(bin, args, { cwd }) {
  const isWinCmd = process.platform === 'win32' && (bin === 'npm' || /\.(?:cmd|bat)$/i.test(bin));
  const result = isWinCmd
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', bin, ...args], {
        cwd,
        stdio: 'inherit',
      })
    : spawnSync(bin, args, {
        cwd,
        stdio: 'inherit',
      });
  if (result.error) {
    throw new Error(`Failed to execute "${bin}": ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`Command "${bin} ${args.join(' ')}" exited with code ${result.status}`);
  }
}

async function fetchJsonEndpoint(url, timeoutMs) {
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let body = null;
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch (parseErr) {
        return {
          ok: false,
          status: response.status,
          body: null,
          error: `Non-JSON response from ${url}: ${parseErr.message}`,
        };
      }
    }
    return {
      ok: response.ok,
      status: response.status,
      body,
      error: response.ok ? null : `HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      body: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function formatPlanText(plan) {
  const lines = [
    `[deploy-release] Mode: ${plan.dryRun ? 'DRY-RUN (zero disk/network side effects)' : 'EXECUTE'}`,
    `[deploy-release] Target: ${plan.target.sshTarget} (port ${plan.target.sshPort})`,
    `[deploy-release] Web root: ${plan.target.webRoot}`,
    `[deploy-release] App root: ${plan.target.appRoot}`,
    `[deploy-release] Base URL: ${plan.target.baseUrl}`,
    `[deploy-release] Manifest out: ${plan.manifestOut}`,
    `[deploy-release] Steps (${plan.steps.length}):`,
  ];
  for (const step of plan.steps) {
    const tag = step.skipped ? 'SKIP' : step.remote ? 'REMOTE' : 'LOCAL';
    lines.push(`  ${step.stage}. [${tag}] ${step.id}: ${step.title}`);
  }
  return lines.join('\n');
}

export async function executeDeployPlan(plan, { json = false } = {}) {
  if (plan.dryRun) {
    if (json) {
      process.stdout.write(JSON.stringify({ ok: true, dryRun: true, plan }, null, 2) + '\n');
    } else {
      console.log(formatPlanText(plan));
    }
    return { ok: true, dryRun: true, exitCode: 0, plan };
  }

  // Stage 1: Guards
  runCommandOrThrow('node', ['scripts/guard/architecture-guard.mjs'], { cwd: plan.rootDir });
  runCommandOrThrow('node', ['scripts/guard/repo-guard.mjs', '--all'], { cwd: plan.rootDir });

  // Stage 2: Build & static audit
  if (!plan.skipBuild) {
    runCommandOrThrow('npm', ['run', 'build'], { cwd: plan.rootDir });
  }
  runCommandOrThrow('node', ['scripts/audit-static.mjs'], { cwd: plan.rootDir });

  // Stage 3: Generate single-source release-manifest.json
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'deploy-release-'));
  let manifest;
  try {
    const servicesJsonPath = path.join(tmpDir, 'services.json');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(
      servicesJsonPath,
      JSON.stringify(plan.manifestConfig.services, null, 2) + '\n',
      'utf8'
    );

    const manifestStep = plan.steps.find((s) => s.id === 'generate-release-manifest');
    const manifestCmdArgs = [...manifestStep.command.args, '--services-json', servicesJsonPath];
    runCommandOrThrow('node', manifestCmdArgs, { cwd: plan.rootDir });

    manifest = JSON.parse(await readFile(plan.manifestOut, 'utf8'));

    // Stage 4: Pack & sync frontend + backend + restart systemd services
    const stamp = `${Date.now()}-${process.pid}`;
    const frontendArchiveLocal = path.join(tmpDir, `frontend-${stamp}.tar.gz`);
    const frontendArchiveRemote = `/tmp/frontend-${stamp}.tar.gz`;
    runCommandOrThrow('tar', ['-czf', frontendArchiveLocal, '-C', path.join(plan.rootDir, 'dist'), '.'], {
      cwd: plan.rootDir,
    });
    runCommandOrThrow(
      'scp',
      [...plan.scpBaseArgs, frontendArchiveLocal, `${plan.target.sshTarget}:${frontendArchiveRemote}`],
      { cwd: plan.rootDir }
    );
    runCommandOrThrow(
      'ssh',
      [
        ...plan.sshBaseArgs,
        plan.target.sshTarget,
        `mkdir -p ${shellQuote(plan.target.webRoot)} && tar -xzf ${shellQuote(frontendArchiveRemote)} -C ${shellQuote(plan.target.webRoot)} && rm -f ${shellQuote(frontendArchiveRemote)}`,
      ],
      { cwd: plan.rootDir }
    );

    if (plan.backendPaths.length > 0) {
      const backendArchiveLocal = path.join(tmpDir, `backend-${stamp}.tar.gz`);
      const backendArchiveRemote = `/tmp/backend-${stamp}.tar.gz`;
      runCommandOrThrow('tar', ['-czf', backendArchiveLocal, ...plan.backendPaths], {
        cwd: plan.rootDir,
      });
      runCommandOrThrow(
        'scp',
        [...plan.scpBaseArgs, backendArchiveLocal, `${plan.target.sshTarget}:${backendArchiveRemote}`],
        { cwd: plan.rootDir }
      );
      runCommandOrThrow(
        'ssh',
        [
          ...plan.sshBaseArgs,
          plan.target.sshTarget,
          `mkdir -p ${shellQuote(plan.target.appRoot)} && tar -xzf ${shellQuote(backendArchiveRemote)} -C ${shellQuote(plan.target.appRoot)} && rm -f ${shellQuote(backendArchiveRemote)}`,
        ],
        { cwd: plan.rootDir }
      );
    }

    if (plan.services.length > 0) {
      const restartPrefix = plan.useSudo ? 'sudo systemctl restart' : 'systemctl restart';
      const restartCmd = `${restartPrefix} ${plan.services.map((svc) => shellQuote(svc.unit)).join(' ')}`;
      runCommandOrThrow('ssh', [...plan.sshBaseArgs, plan.target.sshTarget, restartCmd], {
        cwd: plan.rootDir,
      });
    }
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }

  // Stage 5: Live compatibility verification against single-source release-manifest.json
  const buildInfoResponse = await fetchJsonEndpoint(plan.target.buildInfoUrl, plan.timeoutMs);
  const serviceResponses = {};
  for (const svc of plan.services) {
    serviceResponses[svc.name] = await fetchJsonEndpoint(svc.healthUrl, plan.timeoutMs);
  }

  const snapshot = buildLiveSnapshotFromResponses({
    buildInfoResponse,
    serviceResponses,
    expectedDbPath: plan.manifestConfig.expectedDbPath,
  });

  const verification = verifyReleaseCompatibility({
    manifest,
    liveFrontend: snapshot.liveFrontend,
    liveServices: snapshot.liveServices,
    expectedDbPath: snapshot.expectedDbPath,
  });

  if (json) {
    process.stdout.write(
      JSON.stringify({ ok: verification.ok, dryRun: false, verification, snapshot }, null, 2) + '\n'
    );
  } else {
    if (verification.warnings.length > 0) {
      console.warn(`[deploy-release] WARN (${verification.warnings.length}):`);
      for (const w of verification.warnings) {
        console.warn(`  - [${w.code}] ${w.scope}: ${w.message}`);
      }
    }
    if (!verification.ok) {
      console.error(`[deploy-release] VERIFY FAILED (${verification.mismatches.length} mismatch(es)):`);
      for (const m of verification.mismatches) {
        console.error(
          `  - [${m.code}] ${m.scope}: ${m.message} (expected=${JSON.stringify(m.expected)}, actual=${JSON.stringify(m.actual)})`
        );
      }
    } else {
      console.log(
        `[deploy-release] VERIFY OK (commit=${manifest.commit.slice(0, 12)}, services=${plan.services.length})`
      );
    }
  }

  return {
    ok: verification.ok,
    dryRun: false,
    exitCode: verification.ok ? 0 : 1,
    verification,
    snapshot,
  };
}

export async function runCli(argv = process.argv.slice(2), { env = process.env } = {}) {
  const cliArgs = parseDeployArgs(argv);
  if (cliArgs.help) {
    console.log(formatDeployUsage());
    return 0;
  }

  let config = null;
  if (cliArgs.configPath) {
    const absConfig = path.resolve(cliArgs.configPath);
    const raw = await readFile(absConfig, 'utf8');
    config = JSON.parse(raw);
  }

  const plan = resolveDeployPlan({ cliArgs, config, env });
  const outcome = await executeDeployPlan(plan, { json: cliArgs.json });
  return outcome.exitCode;
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(`[deploy-release] ERROR: ${error.message}`);
      process.exitCode = 1;
    });
}
