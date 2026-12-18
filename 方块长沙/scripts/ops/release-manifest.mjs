import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createReleaseManifest,
  verifyReleaseCompatibility,
} from '../../src/core/release-contract.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '../..');

function toPosixRelPath(relPath) {
  return relPath.replace(/\\/g, '/').replace(/^\.\//, '');
}

async function collectFilesDeterministic(dirAbs, baseAbs, out = []) {
  const entries = await readdir(dirAbs, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      await collectFilesDeterministic(full, baseAbs, out);
    } else if (entry.isFile()) {
      out.push({
        absPath: full,
        relPath: toPosixRelPath(path.relative(baseAbs, full)),
      });
    }
  }
  return out;
}

/**
 * Computes a deterministic SHA-256 hex digest for a single file or a directory tree.
 */
export async function computePathSha256(targetAbsPath) {
  const info = await stat(targetAbsPath);
  if (info.isFile()) {
    const content = await readFile(targetAbsPath);
    return createHash('sha256').update(content).digest('hex');
  }
  if (info.isDirectory()) {
    const files = await collectFilesDeterministic(targetAbsPath, targetAbsPath);
    const hash = createHash('sha256');
    for (const file of files) {
      const content = await readFile(file.absPath);
      hash.update(JSON.stringify(file.relPath));
      hash.update('\0');
      hash.update(content);
      hash.update('\0');
    }
    return hash.digest('hex');
  }
  throw new Error(`Unsupported module path type (expected file or directory): ${targetAbsPath}`);
}

/**
 * Parses a `--module` spec string:
 *   name=entry
 *   name=entry@version
 *   name=entry@version#testSuite
 *   name=entry#testSuite
 */
export function parseModuleSpec(rawSpec, defaultVersion) {
  const eqIdx = rawSpec.indexOf('=');
  if (eqIdx <= 0 || eqIdx === rawSpec.length - 1) {
    throw new Error(
      `Invalid --module spec "${rawSpec}". Expected "name=entry[@version][#testSuite]"`
    );
  }
  const name = rawSpec.slice(0, eqIdx).trim();
  let rest = rawSpec.slice(eqIdx + 1).trim();

  let testSuite = null;
  const hashIdx = rest.indexOf('#');
  if (hashIdx >= 0) {
    testSuite = rest.slice(hashIdx + 1).trim() || null;
    rest = rest.slice(0, hashIdx).trim();
  }

  let version = defaultVersion;
  const atIdx = rest.lastIndexOf('@');
  if (atIdx > 0) {
    version = rest.slice(atIdx + 1).trim();
    rest = rest.slice(0, atIdx).trim();
  }

  if (!name || !rest) {
    throw new Error(
      `Invalid --module spec "${rawSpec}". Module name and entry path must be non-empty`
    );
  }

  return {
    name,
    entry: toPosixRelPath(rest),
    version,
    testSuite,
  };
}

function readGitMetadata(rootDir) {
  try {
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const porcelain = execFileSync('git', ['status', '--porcelain'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return {
      commit: commit || null,
      dirty: porcelain.length > 0,
    };
  } catch {
    return { commit: null, dirty: false };
  }
}

async function readJsonFile(filePath, label) {
  try {
    const text = await readFile(filePath, 'utf8');
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Failed to read ${label} (${filePath}): ${error.message}`);
  }
}

async function readOptionalJsonFile(filePath) {
  try {
    const text = await readFile(filePath, 'utf8');
    return JSON.parse(text);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function parseVersionArg(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (/^\d+$/.test(String(raw).trim())) {
    return Number.parseInt(String(raw).trim(), 10);
  }
  return String(raw).trim();
}

function parseDbSchemaArg(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const text = String(raw).trim();
  if (text.toLowerCase() === 'none' || text.toLowerCase() === 'null') return null;
  if (/^\d+$/.test(text)) return Number.parseInt(text, 10);
  return text;
}

export async function generateReleaseManifest({
  rootDir = DEFAULT_PROJECT_ROOT,
  productVersion = null,
  commit = null,
  dirty = null,
  moduleSpecs = [],
  modulesConfig = null,
  servicesConfig = null,
  protocolRange = { min: 1, max: 1 },
  dbSchemaVersion = 1,
  buildInfoPath = null,
  includeAutoBuildInfo = true,
  generatedAt = new Date().toISOString(),
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const pkg = await readOptionalJsonFile(path.join(resolvedRoot, 'package.json'));
  const resolvedProductVersion = productVersion ?? pkg?.version ?? '0.0.0';

  const gitMeta = readGitMetadata(resolvedRoot);
  const resolvedCommit = commit ?? gitMeta.commit;
  if (!resolvedCommit) {
    throw new Error('Unable to determine git commit; pass --commit <sha> explicitly');
  }
  const resolvedDirty = dirty === null || dirty === undefined ? gitMeta.dirty : Boolean(dirty);

  // Merge open module definitions from modulesConfig (object or array) and CLI --module specs
  const rawModuleDefs = new Map();
  if (Array.isArray(modulesConfig)) {
    for (const item of modulesConfig) {
      if (!item || typeof item !== 'object' || !item.name) {
        throw new Error('Each item in modulesConfig array must have a "name" property');
      }
      rawModuleDefs.set(item.name, item);
    }
  } else if (modulesConfig && typeof modulesConfig === 'object') {
    for (const [name, descriptor] of Object.entries(modulesConfig)) {
      rawModuleDefs.set(name, { name, ...descriptor });
    }
  }

  for (const spec of moduleSpecs) {
    const parsed =
      typeof spec === 'string' ? parseModuleSpec(spec, resolvedProductVersion) : spec;
    rawModuleDefs.set(parsed.name, parsed);
  }

  const modules = {};
  for (const [name, def] of rawModuleDefs.entries()) {
    const entryRel = toPosixRelPath(def.entry);
    const entryAbs = path.resolve(resolvedRoot, entryRel);
    const relFromRoot = path.relative(resolvedRoot, entryAbs);
    if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
      throw new Error(`Module "${name}" entry escapes project root: ${def.entry}`);
    }
    const sha256 = await computePathSha256(entryAbs);
    const { name: _ignored, entry: _entry, version, testSuite, sha256: _sha, ...extra } = def;
    modules[name] = {
      ...extra,
      version: version ?? resolvedProductVersion,
      sha256,
      entry: entryRel,
      testSuite: testSuite ?? null,
    };
  }

  // Optional dist/build-info.json absorption
  let buildInfo = null;
  if (buildInfoPath) {
    buildInfo = await readJsonFile(path.resolve(buildInfoPath), 'build-info.json');
  } else if (includeAutoBuildInfo) {
    buildInfo = await readOptionalJsonFile(path.join(resolvedRoot, 'dist', 'build-info.json'));
  }

  let frontend = null;
  if (buildInfo && typeof buildInfo === 'object') {
    frontend = {};
    if (typeof buildInfo.bundleFingerprint === 'string' && buildInfo.bundleFingerprint.trim()) {
      frontend.bundleFingerprint = buildInfo.bundleFingerprint.trim();
    }
    if (typeof buildInfo.cacheVersion === 'string' && buildInfo.cacheVersion.trim()) {
      frontend.cacheVersion = buildInfo.cacheVersion.trim();
    }
    if (typeof buildInfo.target === 'string' && buildInfo.target.trim()) {
      frontend.target = buildInfo.target.trim();
    }
    if (Array.isArray(buildInfo.enabledCities) && buildInfo.enabledCities.length > 0) {
      frontend.enabledCities = buildInfo.enabledCities;
    }
    if (typeof buildInfo.rawSourceVerified === 'boolean') {
      frontend.rawSourceVerified = buildInfo.rawSourceVerified;
    }
    if (Object.keys(frontend).length === 0) {
      frontend = null;
    }
  }

  return createReleaseManifest({
    productVersion: resolvedProductVersion,
    commit: resolvedCommit,
    dirty: resolvedDirty,
    modules,
    services: servicesConfig && typeof servicesConfig === 'object' ? servicesConfig : {},
    protocolRange,
    dbSchemaVersion,
    generatedAt,
    frontend,
  });
}

export function verifyLiveSnapshot({ manifest, liveSnapshot, expectedDbPath = null }) {
  if (!liveSnapshot || typeof liveSnapshot !== 'object') {
    throw new Error('liveSnapshot must be a JSON object');
  }
  const liveFrontend = liveSnapshot.liveFrontend ?? liveSnapshot.frontend ?? null;
  const liveServices = liveSnapshot.liveServices ?? liveSnapshot.services ?? null;
  const resolvedExpectedDbPath = expectedDbPath ?? liveSnapshot.expectedDbPath ?? null;

  return verifyReleaseCompatibility({
    manifest,
    liveFrontend,
    liveServices,
    expectedDbPath: resolvedExpectedDbPath,
  });
}

function parseCliArgs(argv) {
  const args = {
    mode: null,
    rootDir: DEFAULT_PROJECT_ROOT,
    out: null,
    manifest: null,
    liveJson: null,
    buildInfo: null,
    noBuildInfo: false,
    modules: [],
    modulesJson: null,
    servicesJson: null,
    productVersion: null,
    commit: null,
    dirty: null,
    protocolMin: 1,
    protocolMax: 1,
    dbSchemaVersion: 1,
    expectedDbPath: null,
    json: false,
    help: false,
  };

  const nextValue = (idx, flag) => {
    if (idx + 1 >= argv.length) {
      throw new Error(`Missing value for ${flag}`);
    }
    return argv[idx + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    switch (token) {
      case '--generate':
        args.mode = 'generate';
        break;
      case '--verify':
        args.mode = 'verify';
        break;
      case '--root':
        args.rootDir = path.resolve(nextValue(i, token));
        i += 1;
        break;
      case '--out':
        args.out = path.resolve(nextValue(i, token));
        i += 1;
        break;
      case '--manifest':
        args.manifest = path.resolve(nextValue(i, token));
        i += 1;
        break;
      case '--live-json':
        args.liveJson = path.resolve(nextValue(i, token));
        i += 1;
        break;
      case '--build-info':
        args.buildInfo = path.resolve(nextValue(i, token));
        i += 1;
        break;
      case '--no-build-info':
        args.noBuildInfo = true;
        break;
      case '--module':
        args.modules.push(nextValue(i, token));
        i += 1;
        break;
      case '--modules-json':
        args.modulesJson = path.resolve(nextValue(i, token));
        i += 1;
        break;
      case '--services-json':
        args.servicesJson = path.resolve(nextValue(i, token));
        i += 1;
        break;
      case '--product-version':
        args.productVersion = nextValue(i, token);
        i += 1;
        break;
      case '--commit':
        args.commit = nextValue(i, token);
        i += 1;
        break;
      case '--dirty':
        args.dirty = true;
        break;
      case '--clean':
        args.dirty = false;
        break;
      case '--protocol-min':
        args.protocolMin = parseVersionArg(nextValue(i, token), 1);
        i += 1;
        break;
      case '--protocol-max':
        args.protocolMax = parseVersionArg(nextValue(i, token), 1);
        i += 1;
        break;
      case '--db-schema-version':
        args.dbSchemaVersion = parseDbSchemaArg(nextValue(i, token), 1);
        i += 1;
        break;
      case '--expected-db-path': {
        const raw = nextValue(i, token).trim();
        args.expectedDbPath = raw.startsWith('{') ? JSON.parse(raw) : raw;
        i += 1;
        break;
      }
      case '--json':
        args.json = true;
        break;
      case '-h':
      case '--help':
        args.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

function formatUsage() {
  return [
    'Usage:',
    '  node scripts/ops/release-manifest.mjs --generate [options]',
    '    --root <dir>                 Project root (default: repo root)',
    '    --module <name=entry[@ver][#testSuite]>  Repeatable module entry',
    '    --modules-json <path>        JSON file of module definitions',
    '    --services-json <path>       JSON file of expected service contracts',
    '    --build-info <path>          Optional dist/build-info.json path',
    '    --no-build-info              Skip auto-detecting dist/build-info.json',
    '    --product-version <ver>      Override package.json version',
    '    --commit <sha>               Override git HEAD commit',
    '    --dirty | --clean            Override git dirty status',
    '    --protocol-min <v>           Minimum compatible protocol version',
    '    --protocol-max <v>           Maximum compatible protocol version',
    '    --db-schema-version <v|none> Expected DB schema version',
    '    --out <path>                 Write manifest JSON to path',
    '',
    '  node scripts/ops/release-manifest.mjs --verify --manifest <path> --live-json <path> [options]',
    '    --expected-db-path <path|json> Override expected DB path(s)',
    '    --json                       Print JSON verification report',
  ].join('\n');
}

export async function runCli(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (args.help || !args.mode) {
    console.log(formatUsage());
    return args.help ? 0 : 2;
  }

  if (args.mode === 'generate') {
    const modulesConfig = args.modulesJson
      ? await readJsonFile(args.modulesJson, 'modules-json')
      : null;
    const servicesConfig = args.servicesJson
      ? await readJsonFile(args.servicesJson, 'services-json')
      : null;

    const manifest = await generateReleaseManifest({
      rootDir: args.rootDir,
      productVersion: args.productVersion,
      commit: args.commit,
      dirty: args.dirty,
      moduleSpecs: args.modules,
      modulesConfig,
      servicesConfig,
      protocolRange: { min: args.protocolMin, max: args.protocolMax },
      dbSchemaVersion: args.dbSchemaVersion,
      buildInfoPath: args.buildInfo,
      includeAutoBuildInfo: !args.noBuildInfo,
    });

    const jsonText = JSON.stringify(manifest, null, 2) + '\n';
    if (args.out) {
      await mkdir(path.dirname(args.out), { recursive: true });
      await writeFile(args.out, jsonText, 'utf8');
      console.log(
        `[release-manifest] Generated ${args.out} (${Object.keys(manifest.modules).length} module(s), commit=${manifest.commit.slice(0, 12)})`
      );
    } else {
      process.stdout.write(jsonText);
    }
    return 0;
  }

  if (args.mode === 'verify') {
    if (!args.manifest || !args.liveJson) {
      throw new Error('--verify requires both --manifest <path> and --live-json <path>');
    }
    const manifest = await readJsonFile(args.manifest, 'manifest');
    const liveSnapshot = await readJsonFile(args.liveJson, 'live-json');
    const result = verifyLiveSnapshot({
      manifest,
      liveSnapshot,
      expectedDbPath: args.expectedDbPath,
    });

    if (args.json) {
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    } else {
      if (result.warnings.length > 0) {
        console.warn(`[release-manifest] WARN (${result.warnings.length}):`);
        for (const w of result.warnings) {
          console.warn(
            `  - [${w.code}] ${w.scope}: ${w.message} (expected=${JSON.stringify(w.expected)}, actual=${JSON.stringify(w.actual)})`
          );
        }
      }
      if (!result.ok) {
        console.error(`[release-manifest] FAILED (${result.mismatches.length} mismatch(es)):`);
        for (const m of result.mismatches) {
          console.error(
            `  - [${m.code}] ${m.scope}: ${m.message} (expected=${JSON.stringify(m.expected)}, actual=${JSON.stringify(m.actual)})`
          );
        }
      } else {
        console.log(
          `[release-manifest] OK (commit=${manifest.commit?.slice?.(0, 12) ?? 'unknown'}, warnings=${result.warnings.length})`
        );
      }
    }
    return result.ok ? 0 : 1;
  }

  throw new Error(`Unsupported mode: ${args.mode}`);
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(`[release-manifest] ERROR: ${error.message}`);
      process.exitCode = 1;
    });
}
