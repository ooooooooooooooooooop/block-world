#!/usr/bin/env node
/**
 * worktree-bootstrap.mjs — CJK-safe node_modules bootstrapper for 方块长沙 worktrees & sandboxes.
 *
 * Avoids fragile shell `cmd /c mklink /J` quoting/mojibake failures on Chinese paths
 * (`方块世界\方块长沙`) by using Node.js native `fs.symlinkSync(..., 'junction')` on Windows
 * (or directory symlink on POSIX), with automatic main-worktree discovery and optional
 * `npm ci` fallback.
 *
 * Usage (from 方块长沙/ or any directory):
 *   node scripts/ops/worktree-bootstrap.mjs [--target <方块长沙 dir>] [--source <node_modules dir>] [--mode auto|junction|install]
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_TARGET = path.resolve(__dirname, '../..');

function printHelp() {
  console.log([
    'Usage: node scripts/ops/worktree-bootstrap.mjs [options]',
    '',
    'Options:',
    '  --target <dir>     Target 方块长沙 directory (default: current project root)',
    '  --source <dir>     Existing node_modules directory to link from (or set MAIN_REPO_NODE_MODULES)',
    '  --mode <mode>      auto (default) | junction | install',
    '  -h, --help         Show this help and exit 0',
  ].join('\n'));
}

function parseArgs(argv) {
  const opts = {
    target: DEFAULT_TARGET,
    source: process.env.MAIN_REPO_NODE_MODULES || null,
    mode: 'auto',
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      opts.help = true;
    } else if (a === '--target' && i + 1 < argv.length) {
      opts.target = path.resolve(argv[++i]);
    } else if (a.startsWith('--target=')) {
      opts.target = path.resolve(a.slice('--target='.length));
    } else if (a === '--source' && i + 1 < argv.length) {
      opts.source = path.resolve(argv[++i]);
    } else if (a.startsWith('--source=')) {
      opts.source = path.resolve(a.slice('--source='.length));
    } else if (a === '--mode' && i + 1 < argv.length) {
      opts.mode = argv[++i];
    } else if (a.startsWith('--mode=')) {
      opts.mode = a.slice('--mode='.length);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (!['auto', 'junction', 'install'].includes(opts.mode)) {
    throw new Error(`Invalid --mode: ${opts.mode} (expected auto, junction, or install)`);
  }
  return opts;
}

function hasValidThreePackage(nmDir) {
  return Boolean(nmDir && fs.existsSync(path.join(nmDir, 'three', 'package.json')));
}

function discoverSourceNodeModules(targetDir) {
  if (process.env.MAIN_REPO_NODE_MODULES) {
    const envNm = path.resolve(process.env.MAIN_REPO_NODE_MODULES);
    if (hasValidThreePackage(envNm)) return envNm;
  }
  // Inspect git worktree list to find the primary checkout's 方块长沙/node_modules
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=false', 'worktree', 'list', '--porcelain'], {
      cwd: targetDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const targetReal = fs.existsSync(targetDir) ? fs.realpathSync(targetDir).toLowerCase() : targetDir.toLowerCase();
    for (const line of out.split(/\r?\n/)) {
      if (!line.startsWith('worktree ')) continue;
      const wtRoot = line.slice('worktree '.length).trim();
      const candidate = path.join(wtRoot, '方块长沙', 'node_modules');
      if (hasValidThreePackage(candidate)) {
        const candParent = path.dirname(candidate);
        const candReal = fs.existsSync(candParent) ? fs.realpathSync(candParent).toLowerCase() : candParent.toLowerCase();
        if (candReal !== targetReal) return candidate;
      }
    }
  } catch {
    // Non-git sandbox: fall through
  }
  return null;
}

export function bootstrapWorktree({ target = DEFAULT_TARGET, source = null, mode = 'auto' } = {}) {
  const targetDir = path.resolve(target);
  if (!fs.existsSync(path.join(targetDir, 'package.json'))) {
    throw new Error(`Target directory does not contain package.json: ${targetDir}`);
  }
  const targetNm = path.join(targetDir, 'node_modules');
  if (hasValidThreePackage(targetNm)) {
    return { status: 'already-ready', method: 'existing', target: targetNm };
  }

  // Remove broken symlink/empty directory if present
  try {
    const st = fs.lstatSync(targetNm);
    if (st.isSymbolicLink()) {
      fs.unlinkSync(targetNm);
    } else if (st.isDirectory() && fs.readdirSync(targetNm).length === 0) {
      fs.rmdirSync(targetNm);
    }
  } catch {
    // Not present — expected
  }

  if (mode === 'auto' || mode === 'junction') {
    const resolvedSource = source ? path.resolve(source) : discoverSourceNodeModules(targetDir);
    if (resolvedSource && hasValidThreePackage(resolvedSource)) {
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      fs.symlinkSync(resolvedSource, targetNm, linkType);
      if (!hasValidThreePackage(targetNm)) {
        throw new Error(`Junction created at ${targetNm} but three/package.json is not readable`);
      }
      return { status: 'bootstrapped', method: linkType, target: targetNm, source: resolvedSource };
    }
    if (mode === 'junction') {
      throw new Error(
        `No valid source node_modules found (checked --source and MAIN_REPO_NODE_MODULES / git worktree list).`
      );
    }
  }

  // Fallback: npm ci inside targetDir
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['ci'], { cwd: targetDir, stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.error) throw res.error;
  if ((res.status ?? 1) !== 0 || !hasValidThreePackage(targetNm)) {
    throw new Error(`npm ci failed in ${targetDir} (exit=${res.status ?? 1})`);
  }
  return { status: 'bootstrapped', method: 'npm-ci', target: targetNm };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  const result = bootstrapWorktree(opts);
  console.log(`[worktree-bootstrap] OK ${JSON.stringify(result)}`);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  try {
    main();
  } catch (err) {
    console.error(`[worktree-bootstrap] FAIL: ${err?.message ?? err}`);
    process.exit(1);
  }
}
