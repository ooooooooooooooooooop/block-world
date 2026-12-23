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

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const DEFAULTS_PATH = path.join(SCRIPT_DIR, 'deploy-defaults.json');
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
        action: `Upload [${[...uploadDirs, ...uploadFiles].join(', ')}] to ${defaults.webRoot} with strict cp -rf overwrite and chown www-data:www-data chmod 0644`,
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

function runRemote(target, keyPath, remoteCmd) {
  const res = spawnSync('ssh', ['-i', keyPath, '-o', 'StrictHostKeyChecking=accept-new', target, remoteCmd], {
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    throw new Error(`SSH command failed with exit code ${res.status}`);
  }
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

  // Phase 1: Stage & upload actual dist dirs/files with strict overwrite (no || true)
  const uploadItems = [...plan.uploadDirs, ...plan.uploadFiles];
  if (uploadItems.length > 0) {
    runRemote(target, keyPath, `set -euo pipefail; mkdir -p ${stagingDir}`);
    const scpArgs = ['-i', keyPath, '-r', ...uploadItems.map((name) => path.join(plan.distDir, name)), `${target}:${stagingDir}/`];
    const scpRes = spawnSync('scp', scpArgs, { stdio: 'inherit' });
    if (scpRes.status !== 0) {
      throw new Error(`SCP artifact upload failed with exit code ${scpRes.status}`);
    }
    const targetPaths = uploadItems.map((name) => `${remoteBase}/${name}`).join(' ');
    const dirPaths = plan.uploadDirs.map((name) => `${remoteBase}/${name}`).join(' ');
    const filePaths = plan.uploadFiles.map((name) => `${remoteBase}/${name}`).join(' ');
    const chmodCmds = [
      dirPaths ? `sudo chown -R www-data:www-data ${dirPaths} && sudo find ${dirPaths} -type f -exec chmod 0644 {} +` : null,
      filePaths ? `sudo chown www-data:www-data ${filePaths} && sudo chmod 0644 ${filePaths}` : null,
    ].filter(Boolean).join(' && ');
    runRemote(
      target,
      keyPath,
      `set -euo pipefail; sudo cp -rf ${stagingDir}/* ${remoteBase}/${chmodCmds ? ` && ${chmodCmds}` : ''}`,
    );
  } else {
    runRemote(target, keyPath, `set -euo pipefail; mkdir -p ${stagingDir}`);
  }

  // Phase 2: Atomic replace entry files (preserving preserveFiles e.g. privacy.html)
  const scpEntry = spawnSync(
    'scp',
    ['-i', keyPath, ...plan.entryFiles.map((f) => path.join(plan.distDir, f)), `${target}:${stagingDir}/`],
    { stdio: 'inherit' },
  );
  if (scpEntry.status !== 0) {
    throw new Error(`SCP entry upload failed with exit code ${scpEntry.status}`);
  }
  const replaceCmds = plan.entryFiles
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
      const scpKeep = spawnSync('scp', ['-i', keyPath, localKeepList, `${target}:${keepListPath}`], { stdio: 'inherit' });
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
  runRemote(target, keyPath, phase3Lines.join('\n'));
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
