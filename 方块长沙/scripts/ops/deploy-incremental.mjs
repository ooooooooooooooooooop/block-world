#!/usr/bin/env node
/**
 * One-click incremental atomic deployment CLI for 方块长沙.
 *
 * Security:
 * - Only builds `-i <path>` SSH arguments; NEVER reads or prints SSH private key contents.
 * - Reads non-sensitive target metadata from `scripts/ops/deploy-defaults.json`.
 *
 * Phases:
 *   Phase 1: Diff & incremental upload of new bundles (set www-data:www-data 0644)
 *   Phase 2: Atomic replace of index.html / styles.css / build-info.json preserving preserveFiles
 *   Phase 3: Sync /opt/block-world/build-info.json, restart systemd services, prune stale bundles
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const DEFAULTS_PATH = path.join(SCRIPT_DIR, 'deploy-defaults.json');
const RELEASE_MANIFEST_SCRIPT = path.join(SCRIPT_DIR, 'release-manifest.mjs');
const ENTRY_FILES = ['index.html', 'styles.css', 'build-info.json'];

function parseArgs(argv) {
  const opts = {
    dist: path.join(REPO_ROOT, 'dist'),
    host: null,
    key: null,
    report: null,
    profile: 'r15',
    dryRun: false,
    allowDirty: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') {
      opts.dryRun = true;
    } else if (a === '--allow-dirty') {
      opts.allowDirty = true;
    } else if (a === '--dist' && i + 1 < argv.length) {
      opts.dist = path.resolve(argv[++i]);
    } else if (a === '--host' && i + 1 < argv.length) {
      opts.host = argv[++i];
    } else if (a === '--key' && i + 1 < argv.length) {
      opts.key = argv[++i];
    } else if (a === '--report' && i + 1 < argv.length) {
      opts.report = path.resolve(argv[++i]);
    } else if (a === '--profile' && i + 1 < argv.length) {
      opts.profile = argv[++i];
    } else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/ops/deploy-incremental.mjs [--dist <dir>] [--host <host>] [--key <path>] [--report <path>] [--profile <id>] [--dry-run] [--allow-dirty]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return opts;
}

function auditReportBeforeDeploy(reportPath, distDir, profileId) {
  const coreScript = path.join(REPO_ROOT, 'scripts', 'lib', 'fast-gate-core.py');
  const res = spawnSync(
    'python',
    ['-B', coreScript, '--audit-report', reportPath, '--dist', distDir, '--profile', profileId],
    { cwd: REPO_ROOT, stdio: 'inherit' },
  );
  if (res.error) {
    throw new Error(`Failed to invoke fast-gate-core.py audit: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const code = res.status ?? 1;
    console.error(`[deploy] Refusing to deploy: gate report audit failed (exit=${code}) for ${reportPath}`);
    process.exit(code);
  }
}

function loadDefaults() {
  const raw = fs.readFileSync(DEFAULTS_PATH, 'utf8');
  return JSON.parse(raw);
}

function resolveKeyPath(defaults, overrideKey) {
  if (overrideKey) {
    return path.resolve(overrideKey);
  }
  const sshDir = path.join(os.homedir(), '.ssh');
  const primary = path.join(sshDir, defaults.defaultKeyName);
  if (fs.existsSync(primary)) {
    return primary;
  }
  const fallback = path.join(sshDir, defaults.fallbackKeyName);
  if (fs.existsSync(fallback)) {
    return fallback;
  }
  return primary;
}

function validateDist(distDir, allowDirty) {
  const buildInfoPath = path.join(distDir, 'build-info.json');
  if (!fs.existsSync(buildInfoPath)) {
    throw new Error(`Missing build-info.json in dist dir: ${distDir}`);
  }
  const buildInfo = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8'));
  if (!allowDirty) {
    if (buildInfo.dirty !== false) {
      throw new Error(`Refusing to deploy dirty build (dirty=${buildInfo.dirty}). Pass --allow-dirty to override.`);
    }
    if (buildInfo.rawSourceVerified !== true) {
      throw new Error(`Refusing to deploy unverified build (rawSourceVerified=${buildInfo.rawSourceVerified}).`);
    }
  }
  const entryFiles = ENTRY_FILES.filter((f) => fs.existsSync(path.join(distDir, f)));
  if (entryFiles.length !== ENTRY_FILES.length) {
    const missing = ENTRY_FILES.filter((f) => !entryFiles.includes(f));
    throw new Error(`Missing required entry files in dist dir: ${missing.join(', ')}`);
  }
  return { buildInfo, entryFiles };
}

/**
 * Ensures dist/release-manifest.json exists and matches dist/build-info.json
 * (version + commit). Only invokes release-manifest.mjs when missing, invalid,
 * or mismatched.
 */
export function ensureDistReleaseManifest(
  distDir,
  buildInfo = null,
  {
    generatorScript = RELEASE_MANIFEST_SCRIPT,
    nodeExec = process.execPath,
    cwd = REPO_ROOT,
  } = {},
) {
  const buildInfoPath = path.join(distDir, 'build-info.json');
  const info = buildInfo ?? JSON.parse(fs.readFileSync(buildInfoPath, 'utf8'));
  const version = typeof info?.version === 'string' ? info.version.trim() : '';
  const commit = typeof info?.commit === 'string' ? info.commit.trim() : '';
  if (!version || !commit) {
    throw new Error('dist/build-info.json must contain non-empty version and commit to generate release-manifest.json');
  }

  const manifestPath = path.join(distDir, 'release-manifest.json');
  let reason = 'missing';
  if (fs.existsSync(manifestPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const existingVersion = typeof existing?.productVersion === 'string'
        ? existing.productVersion.trim()
        : (typeof existing?.version === 'string' ? existing.version.trim() : '');
      const existingCommit = typeof existing?.commit === 'string' ? existing.commit.trim() : '';
      if (existingCommit === commit && existingVersion === version) {
        return { generated: false, reason: 'up-to-date', manifestPath, version, commit };
      }
      reason = 'mismatch';
    } catch {
      reason = 'invalid';
    }
  }

  const res = spawnSync(
    nodeExec,
    [
      generatorScript,
      '--generate',
      '--out', manifestPath,
      '--commit', commit,
      info.dirty === true ? '--dirty' : '--clean',
      '--product-version', version,
      '--build-info', buildInfoPath,
    ],
    {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    },
  );
  if (res.error) {
    throw new Error(`Failed to invoke release-manifest.mjs: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || '').trim();
    throw new Error(`release-manifest.mjs --generate failed (exit=${res.status})${detail ? `: ${detail}` : ''}`);
  }
  return { generated: true, reason, manifestPath, version, commit };
}

/**
 * Resolves the files atomically switched in Phase 2 without mutating ENTRY_FILES or plan.entryFiles.
 * Includes dist/release-manifest.json when present so it switches atomically with build-info.json.
 */
export function resolvePhase2EntryFiles(distDir, entryFiles, preserveFiles = []) {
  const preserveSet = new Set(preserveFiles);
  const result = entryFiles.filter((f) => !preserveSet.has(f));
  if (
    !result.includes('release-manifest.json') &&
    !preserveSet.has('release-manifest.json') &&
    fs.existsSync(path.join(distDir, 'release-manifest.json'))
  ) {
    result.push('release-manifest.json');
  }
  return result;
}

function buildDeployPlan(distDir, defaults, opts = {}, keyPath = null, buildInfo = null, entryFiles = null) {
  const entries = fs.readdirSync(distDir, { withFileTypes: true });
  const uploadDirs = entries
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const preserveSet = new Set(defaults.preserveFiles || []);
  const entryList = (entryFiles || ENTRY_FILES.filter((f) => fs.existsSync(path.join(distDir, f))))
    .filter((f) => !preserveSet.has(f));
  const entrySet = new Set(entryList);
  const uploadFiles = entries
    .filter((d) => d.isFile() && !entrySet.has(d.name) && !preserveSet.has(d.name))
    .map((d) => d.name)
    .sort();

  const bundlesDir = path.join(distDir, 'assets', 'bundles');
  const bundleFiles = fs.existsSync(bundlesDir) && fs.statSync(bundlesDir).isDirectory()
    ? fs.readdirSync(bundlesDir, { withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => d.name)
        .sort()
    : [];

  const sshHost = opts.host || defaults.sshHost;
  const target = `${defaults.sshUser}@${sshHost}`;
  const keyArg = keyPath ? `-i ${keyPath}` : null;
  const info = buildInfo || {};
  return {
    mode: opts.dryRun ? 'dry-run' : 'execute',
    target,
    sshKeyArg: keyArg,
    baseUrl: defaults.baseUrl,
    distDir,
    webRoot: defaults.webRoot,
    appRoot: defaults.appRoot,
    preserveFiles: defaults.preserveFiles,
    services: defaults.services,
    entryFiles: entryList,
    uploadDirs,
    uploadFiles,
    bundleFiles,
    build: {
      version: info.version ?? null,
      commit: info.commit ?? null,
      dirty: info.dirty ?? null,
      rawSourceVerified: info.rawSourceVerified ?? null,
    },
    phases: [
      {
        id: 1,
        name: 'upload-and-overwrite-artifacts',
        action: `Upload SHA-256 delta via tar.gz from [${[...uploadDirs, ...uploadFiles].join(', ')}] to ${defaults.webRoot} with strict cp -rf overwrite and chown www-data:www-data chmod 0644`,
      },
      {
        id: 2,
        name: 'atomic-replace-entry-files',
        action: `Atomically replace ${entryList.join(', ')} while preserving ${defaults.preserveFiles.join(', ')}`,
      },
      {
        id: 3,
        name: 'sync-build-info-restart-and-prune',
        action: `Sync build-info.json to ${defaults.appRoot}/build-info.json, restart ${defaults.services.join(', ')}, prune stale unreferenced hash bundles in ${defaults.webRoot}/assets/bundles/`,
      },
    ],
  };
}

function buildPlan(defaults, opts, keyPath, buildInfo, entryFiles) {
  return buildDeployPlan(opts.dist, defaults, opts, keyPath, buildInfo, entryFiles);
}

export function computeDeltaFiles(localManifest, remoteManifest, { exclude = [] } = {}) {
  const ignored = new Set(exclude);
  const entries = localManifest instanceof Map ? localManifest : Object.entries(localManifest);
  const remote = remoteManifest instanceof Map ? remoteManifest : new Map(Object.entries(remoteManifest));
  return Array.from(entries)
    .filter(([name, hash]) => !ignored.has(name) && remote.get(name) !== hash)
    .map(([name]) => name).sort();
}

function localHashes(root, prefix = '', hashes = new Map()) {
  for (const entry of fs.readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    const name = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) localHashes(root, name, hashes);
    else if (entry.isFile()) hashes.set(name, createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex'));
    else throw new Error(`Unsupported dist entry: ${name}`);
  }
  return hashes;
}

const connectionOptions = ['-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4',
  '-o', 'ConnectTimeout=20', '-o', 'StrictHostKeyChecking=accept-new'];

function runRemote(target, keyPath, remoteCmd, capture = false) {
  const res = spawnSync('ssh', [...connectionOptions, '-i', keyPath, target, remoteCmd], {
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`SSH command failed with exit code ${res.status}`);
  return res.stdout;
}

export function parseRemoteHashes(output) {
  const hashes = new Map();
  for (const row of output.split('\0')) {
    if (!row) continue;
    const match = /^([a-f0-9]{64})  \.\/(.+)$/s.exec(row);
    if (!match) throw new Error('Malformed remote SHA-256 manifest');
    hashes.set(match[2], match[1]);
  }
  return hashes;
}

export function buildRemoteCleanupScript({ bundlesDir, keepFile, rmCmd = 'sudo rm -f' }) {
  const findCmd = rmCmd === 'sudo rm -f' ? 'sudo find' : 'find';
  return [
    `if [ -d ${bundlesDir} ]; then`,
    `  keep_file=${keepFile}`,
    '  test -r "$keep_file" -a -s "$keep_file" || exit 1',
    `  ${findCmd} ${bundlesDir} -maxdepth 1 -type f | while IFS= read -r f; do`,
    '    bn="$(basename "$f")"',
    "    if ! printf '%s\\n' \"$bn\" | grep -Eq '^.+-[A-Za-z0-9_-]{8}\\.(js|mjs|css|map)$'; then continue; fi",
    '    rc=0',
    '    grep -Fxq "$bn" "$keep_file" || rc=$?',
    '    if [ "$rc" -eq 0 ]; then',
    '      :',
    '    elif [ "$rc" -eq 1 ]; then',
    `      ${rmCmd} "$f"`,
    '    else',
    '      exit "$rc"',
    '    fi',
    '  done',
    'fi',
  ].join('\n');
}

function executeDeploy(plan, keyPath) {
  const remoteBase = plan.webRoot;
  const target = plan.target;
  const stagingDir = `/tmp/bw-deploy-${Date.now()}`;

  const started = Date.now();
  const phase2Files = resolvePhase2EntryFiles(plan.distDir, plan.entryFiles, plan.preserveFiles);
  const local = localHashes(plan.distDir);
  const remote = parseRemoteHashes(runRemote(target, keyPath,
    `set -euo pipefail; mkdir -m 700 ${stagingDir}; cd ${remoteBase}; find . -type f -print0 | xargs -0 -r sha256sum -z`, true));
  const exclude = [...phase2Files, ...plan.preserveFiles];
  const delta = computeDeltaFiles(local, remote, { exclude });
  let archiveBytes = 0;
  if (delta.length) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-delta-'));
    try {
      const archive = path.join(temp, 'delta.tar.gz');
      const tar = spawnSync('tar', ['-czf', archive, '--null', '-T', '-'], {
        cwd: plan.distDir, input: delta.map(name => './' + name + '\0').join(''),
        stdio: ['pipe', 'inherit', 'inherit'],
      });
      if (tar.error) throw tar.error;
      if (tar.status !== 0) throw new Error(`tar failed with exit code ${tar.status}`);
      archiveBytes = fs.statSync(archive).size;
      const upload = spawnSync('scp', [...connectionOptions, '-i', keyPath, archive, `${target}:${stagingDir}/delta.tar.gz`], { stdio: 'inherit' });
      if (upload.error) throw upload.error;
      if (upload.status !== 0) throw new Error(`SCP delta upload failed with exit code ${upload.status}`);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
    runRemote(target, keyPath, [
      'set -euo pipefail',
      `cd ${stagingDir}; mkdir payload; cd payload; tar -xzf ../delta.tar.gz`,
      `sudo cp -rf . ${remoteBase}/`,
      `find . -type f -print0 | (cd ${remoteBase} && sudo xargs -0 -r chown www-data:www-data)`,
      `find . -type f -print0 | (cd ${remoteBase} && sudo xargs -0 -r chmod 0644)`,
    ].join('\n'));
  }
  console.log(JSON.stringify({ totalFiles: local.size, remoteFiles: remote.size,
    eligibleFiles: [...local.keys()].filter(name => !exclude.includes(name)).length,
    deltaFiles: delta.length, archiveBytes, phase1Ms: Date.now() - started }));

  // Phase 2: Atomic replace entry files (plus release-manifest.json when present; preserving preserveFiles e.g. privacy.html)
  const scpEntry = spawnSync(
    'scp',
    [...connectionOptions, '-i', keyPath, ...phase2Files.map((f) => path.join(plan.distDir, f)), `${target}:${stagingDir}/`],
    { stdio: 'inherit' },
  );
  if (scpEntry.status !== 0) {
    throw new Error(`SCP entry upload failed with exit code ${scpEntry.status}`);
  }
  const replaceCmds = phase2Files
    .map((f) => `sudo install -o www-data -g www-data -m 0644 ${stagingDir}/${f} ${remoteBase}/${f}.new && sudo mv -f ${remoteBase}/${f}.new ${remoteBase}/${f}`)
    .join(' && ');
  runRemote(target, keyPath, `set -euo pipefail; ${replaceCmds}`);

  // Phase 3: Sync /opt/block-world/build-info.json, restart systemd services, prune stale bundles & staging
  const restartCmd = plan.services.map((s) => `sudo systemctl restart ${s}`).join(' && ');
  const phase3Lines = [
    'set -euo pipefail',
    `sudo install -o root -g root -m 0644 ${remoteBase}/build-info.json ${plan.appRoot}/build-info.json`,
    restartCmd,
  ];
  if (plan.bundleFiles.length > 0) {
    const keepListPath = `${stagingDir}/keep-bundles.txt`;
    const localKeepList = path.join(os.tmpdir(), `bw-keep-bundles-${Date.now()}.txt`);
    fs.writeFileSync(localKeepList, plan.bundleFiles.join('\n') + '\n', 'utf8');
    try {
      const scpKeep = spawnSync('scp', [...connectionOptions, '-i', keyPath, localKeepList, `${target}:${keepListPath}`], { stdio: 'inherit' });
      if (scpKeep.status !== 0) {
        throw new Error(`SCP keep-bundles manifest failed with exit code ${scpKeep.status}`);
      }
    } finally {
      fs.rmSync(localKeepList, { force: true });
    }
    const bundlesRemote = `${remoteBase}/assets/bundles`;
    phase3Lines.push(buildRemoteCleanupScript({ bundlesDir: bundlesRemote, keepFile: keepListPath }));
  }
  phase3Lines.push(`rm -rf ${stagingDir}`);
  // Only expired staging directories owned by this deploy user, never an arbitrary /tmp glob.
  phase3Lines.push(`find /tmp -maxdepth 1 -type d -user "$(id -un)" -regextype posix-extended -regex '/tmp/bw-deploy-[0-9]{13}' -mmin +30 -exec rm -rf -- {} +`);
  runRemote(target, keyPath, phase3Lines.join('\n'));
  console.log(JSON.stringify({ deployMs: Date.now() - started }));
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const defaults = loadDefaults();
  const keyPath = resolveKeyPath(defaults, opts.key);
  const { buildInfo, entryFiles } = validateDist(opts.dist, opts.allowDirty);

  if (opts.report) {
    auditReportBeforeDeploy(opts.report, opts.dist, opts.profile);
  } else if (!opts.dryRun) {
    throw new Error('Refusing to deploy without --report <path>. Run fast-gate and pass --report <path> --profile <id>.');
  }

  const plan = buildPlan(defaults, opts, keyPath, buildInfo, entryFiles);

  if (opts.dryRun) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  ensureDistReleaseManifest(opts.dist, buildInfo);
  executeDeploy(plan, keyPath);
  console.log(JSON.stringify({ ok: true, target: plan.target, baseUrl: plan.baseUrl }, null, 2));
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
