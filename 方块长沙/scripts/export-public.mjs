import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

const limit = 50 * 1024 * 1024;
const legalFiles = ['LICENSE', 'NOTICE', 'CONTRIBUTING.md'];
const publicRootFiles = new Set([
  ...legalFiles, '.env.example', '.gitattributes', '.gitignore', '.githooks/pre-commit', 'README.md',
  '研究资料/docs/内测网站部署与验收指南.md',
  '研究资料/docs/development-contract.md',
]);
const publicGameFiles = new Set([
  '.gitattributes', '.gitignore', '.nvmrc', '.env.example', 'README.md', 'index.html',
  'manifest.webmanifest', 'package.json', 'package-lock.json', 'requirements.txt',
  'styles.css', 'sw.js', '启动游戏.cmd', '启动局域网.cmd', '停止局域网.cmd', '允许局域网访问.cmd',
]);
const publicGameDirectories = new Set([
  'assets', 'cities', 'data', 'deploy', 'scripts', 'server', 'shared-assets', 'src', 'tests',
]);
const privateDirectories = /^(?:\.git|\.openai-cache|\.python-deps|\.venv|__pycache__|\.ssh|\.aws|\.oci|raw|dist|build|node_modules|references|tmp|temp|cache|secrets?|credentials?|backups?)$/i;
const privateFiles = /^(?:\.gitmodules|\.netrc|\.npmrc|\.pypirc|\.htpasswd|\.ds_store|thumbs\.db|auth\.json|logins\.json|plugin-auth\.json|caller-keys\.json|redact\.key|sync-passphrase.*|cli-identity\.json|id_(?:rsa|dsa|ecdsa|ed25519).*|(?:credentials|secrets|tokens|service-account)(?:[-_.].*)?|.*~)$/i;
const privateExtensions = /\.(?:tiff?|log|tmp|temp|bak|swp|swo|orig|pem|key|pfx|p12|kdbx|db(?:-wal|-shm)?|sqlite3?(?:-wal|-shm)?|zip|tar|gz|7z|rar|osm|pbf)$/i;
const credentialSignature = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?:\r?\n[A-Za-z0-9+/=]{16,}|[\s\S]{0,8192}-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----)|(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,}|AKIA[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{20,}|sk-(?:proj-|svcacct-)[A-Za-z0-9_-]{32,})/;
const landmarkDirectory = '方块长沙/assets/models/landmarks/';
const unpublishedLandmarkFiles = new Set(['orange-isle.glb', 'orange-isle.collision.json', 'orange-isle.provenance.json']);
const modelDependenciesWithCrlf = [
  'assets/models/city-kit/License.txt',
  'assets/models/landmarks/hunan-museum.collision.json',
  'assets/models/landmarks/hunan-museum.provenance.json',
  'assets/models/landmarks/changsha-museum.collision.json',
  'assets/models/landmarks/changsha-museum.provenance.json',
];

function allowedPath(path) {
  const parts = path.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[\\:\u0000-\u001f<>"|?*]|[. ]$/.test(part) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) return false;
  if (parts.slice(0, -1).some(part => privateDirectories.test(part) || /^\.env(?:\.|$)/i.test(part))) return false;
  const name = parts.at(-1);
  if (privateDirectories.test(name) || privateFiles.test(name) || privateExtensions.test(name)) return false;
  if (name !== '.env.example' && /(?:^|\.)env(?:\.|$)/i.test(name)) return false;
  if (publicRootFiles.has(path)) return true;
  if (parts[0] !== '方块长沙') return false;
  if (parts.length === 2) return publicGameFiles.has(name);
  if (path.toLowerCase().startsWith('方块长沙/assets/audio/bgm/') ||
      (path.toLowerCase().startsWith(landmarkDirectory) && unpublishedLandmarkFiles.has(name.toLowerCase()))) return false;
  // The runtime consumes only the original orange-tip definition from the authoring archive.
  if (parts[1] === 'data' && parts[2] === 'authoring') return path === '方块长沙/data/authoring/orange-tip.json';
  // The private repository's raw-data exemptions do not apply to the public repository.
  if (path === '方块长沙/scripts/guard/r2-baseline.json') return false;
  return publicGameDirectories.has(parts[1]);
}

const isolatedGitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  GIT_NO_REPLACE_OBJECTS: '1',
};
const sourceEnv = { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' };

function git(cwd, args, { env = isolatedGitEnv, input } = {}) {
  return execFileSync('git', args, {
    cwd, env, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function listTree(cwd, ref, env) {
  return git(cwd, ['ls-tree', '-rlz', ref], { env }).split('\0').filter(Boolean).map(record => {
    const tab = record.indexOf('\t');
    const [mode, type, oid, size] = record.slice(0, tab).trim().split(/\s+/);
    return { mode, type, oid, size: Number(size), path: record.slice(tab + 1) };
  });
}

function assertLegalFiles(files) {
  for (const name of legalFiles) {
    if (!files.some(file => file.path === name && file.size > 0)) throw new Error('Missing required file in selected commit: ' + name);
  }
}

async function entryAt(path) {
  return lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
}

async function canonicalize(path) {
  if (await entryAt(path)) return realpath(path);
  const parent = dirname(path);
  if (parent === path) throw new Error('--out must be on an accessible filesystem');
  return join(await canonicalize(parent), basename(path));
}

function isWithin(root, target) {
  const distance = relative(root, target);
  return distance !== '..' && !distance.startsWith('..' + sep) && !isAbsolute(distance);
}

async function checkDestination(path) {
  const entry = await entryAt(path);
  if (!entry) return false;
  if (!entry.isDirectory() || (await readdir(path)).length) throw new Error('--out must be an empty directory or a new path');
  return true;
}

function publicLandmarkCatalog(bytes) {
  const catalog = JSON.parse(bytes.toString('utf8'));
  const privateModels = new Set(catalog.models.filter(model => unpublishedLandmarkFiles.has(basename(model.url))).map(model => model.id));
  if (!privateModels.size && !catalog.dependencies.some(file => unpublishedLandmarkFiles.has(file.path))) return bytes;
  catalog.models = catalog.models.filter(model => !privateModels.has(model.id));
  catalog.sites = catalog.sites.filter(site => !privateModels.has(site.modelId));
  catalog.dependencies = catalog.dependencies.filter(file => !unpublishedLandmarkFiles.has(file.path));
  return JSON.stringify(catalog, null, 2) + '\n';
}

async function materialize(source, destination, files) {
  const batch = spawn('git', ['cat-file', '--batch'], {
    cwd: source, env: sourceEnv, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const closed = once(batch, 'close').catch(() => [-1]);
  batch.stdin.on('error', () => {}); // A failed child is reported by the truncated output or close status.
  const iterator = batch.stdout[Symbol.asyncIterator]();
  let pending = Buffer.alloc(0);

  async function fill() {
    const { value, done } = await iterator.next();
    if (done) throw new Error('Unexpected end of Git object data');
    pending = pending.length ? Buffer.concat([pending, value]) : value;
  }

  async function readBytes(length) {
    const bytes = Buffer.allocUnsafe(length);
    let written = 0;
    while (written < length) {
      if (!pending.length) await fill();
      const count = Math.min(pending.length, length - written);
      pending.copy(bytes, written, 0, count);
      pending = pending.subarray(count);
      written += count;
    }
    return bytes;
  }

  try {
    for (const file of files) {
      batch.stdin.write(file.oid + '\n');
      const header = file.oid + ' blob ' + file.size + '\n';
      if ((await readBytes(header.length)).toString('ascii') !== header) throw new Error('Git object header mismatch');
      const bytes = await readBytes(file.size);
      if ((await readBytes(1))[0] !== 10) throw new Error('Git object framing mismatch');
      if (credentialSignature.test(bytes.toString('latin1'))) throw new Error('Credential signature found in a public candidate file');
      const target = join(destination, file.path);
      await mkdir(dirname(target), { recursive: true });
      let content = bytes;
      if (file.path === landmarkDirectory + 'catalog.json') content = publicLandmarkCatalog(bytes);
      if (file.path === '方块长沙/.gitattributes') {
        // These exact checkout bytes are hashed by the existing model catalogs on every platform.
        const rules = modelDependenciesWithCrlf.map(path => path + ' text eol=crlf');
        content = bytes.toString('utf8').trimEnd() + '\n\n' + rules.join('\n') + '\n';
      }
      await writeFile(target, content, { flag: 'wx', mode: file.mode === '100755' ? 0o755 : 0o644 });
    }
    batch.stdin.end();
    if ((await closed)[0] !== 0) throw new Error('Git could not read all selected blobs');
  } finally {
    batch.kill();
    await closed;
  }
}

function audit(destination, selectedFiles) {
  const commitHash = git(destination, ['rev-parse', 'HEAD']).trim();
  if (git(destination, ['rev-list', '--parents', '--all']).trim() !== commitHash) {
    throw new Error('The export must have exactly one parentless commit');
  }
  const files = listTree(destination, commitHash);
  assertLegalFiles(files);
  const selectedPaths = new Set(selectedFiles.map(file => file.path));
  if (files.length !== selectedPaths.size || files.some(file => !allowedPath(file.path) || !selectedPaths.has(file.path))) {
    throw new Error('The exported commit violates the public path allowlist');
  }
  const objectIds = git(destination, ['rev-list', '--objects', '--all', '--no-object-names']).trim().split('\n');
  const objects = git(destination, ['cat-file', '--batch-check=%(objectname) %(objectsize)'], {
    input: objectIds.join('\n') + '\n',
  }).trim().split('\n');
  const allObjectIds = git(destination, ['cat-file', '--batch-all-objects', '--batch-check=%(objectname)']).trim().split('\n');
  const reachable = new Set(objectIds);
  if (objects.length !== reachable.size || allObjectIds.length !== reachable.size ||
      allObjectIds.some(oid => !reachable.has(oid))) throw new Error('Unexpected object in the clean repository');
  let maxObjectBytes = 0;
  for (const [index, row] of objects.entries()) {
    const [oid, size] = row.split(' ');
    if (oid !== objectIds[index] || !/^\d+$/.test(size) || Number(size) > limit) {
      throw new Error('Git object is missing or exceeds 50 MiB');
    }
    maxObjectBytes = Math.max(maxObjectBytes, Number(size));
  }
  return { exportedFiles: files.length, maxObjectBytes, commitHash, verified: true };
}

async function applyCheckoutLineEndings(destination) {
  // Git stores text blobs with LF, while some official source hashes refer to CRLF checkout bytes.
  const paths = git(destination, ['ls-files', '--eol', '-z']).split('\0')
    .filter(row => /^i\/lf\s+w\/lf\s+attr\/[^\t]*\beol=crlf\b/.test(row))
    .map(row => row.slice(row.indexOf('\t') + 1));
  if (paths.length) {
    for (const path of paths) await unlink(join(destination, path));
    const input = paths.join('\0') + '\0';
    git(destination, ['-c', 'core.autocrlf=false', 'checkout-index', '--stdin', '-z'], {
      input,
    });
    git(destination, ['-c', 'core.autocrlf=false', 'add', '--force', '--pathspec-from-file=-', '--pathspec-file-nul'], {
      input,
    });
  }
}

async function main() {
  const { values } = parseArgs({ options: { ref: { type: 'string', default: 'HEAD' }, out: { type: 'string' } } });
  if (!values.out?.trim() || !values.ref.trim()) throw new Error('Usage: node scripts/export-public.mjs --ref HEAD --out <external-directory>');
  const source = await realpath(git(process.cwd(), ['rev-parse', '--show-toplevel'], { env: sourceEnv }).trim());
  const gitDirectory = await realpath(git(source, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { env: sourceEnv }).trim());
  const requested = resolve(values.out);
  const destination = await canonicalize(requested);
  if ([source, gitDirectory].some(root => isWithin(root, requested) || isWithin(root, destination))) {
    throw new Error('--out must be outside the source repository');
  }
  if ((await entryAt(requested))?.isSymbolicLink()) throw new Error('--out cannot be a symbolic link or junction');
  await checkDestination(destination);

  const commit = git(source, ['rev-parse', '--verify', '--end-of-options', values.ref + '^{commit}'], { env: sourceEnv }).trim();
  const files = listTree(source, commit, sourceEnv).filter(file =>
    file.type === 'blob' && ['100644', '100755'].includes(file.mode) && allowedPath(file.path));
  assertLegalFiles(files);
  if (files.some(file => !Number.isSafeInteger(file.size) || file.size > limit)) throw new Error('A public candidate blob exceeds 50 MiB');

  await mkdir(dirname(destination), { recursive: true });
  const staging = await mkdtemp(join(dirname(destination), '.block-world-export-'));
  try {
    await materialize(source, staging, files);
    git(staging, ['init', '--template=', '--initial-branch=main']);
    if (process.platform === 'win32') git(staging, ['config', 'core.fscache', 'true']);
    git(staging, ['-c', 'core.autocrlf=false', 'add', '--force', '--all']);
    await applyCheckoutLineEndings(staging);
    if (process.platform === 'win32') {
      for (const file of files.filter(file => file.mode === '100755')) {
        git(staging, ['update-index', '--chmod=+x', '--', file.path]);
      }
    }
    git(staging, ['-c', 'user.name=Block World', '-c', 'user.email=export@block-world.invalid',
      '-c', 'gc.auto=0', '-c', 'core.hooksPath=.git/hooks',
      'commit', '--quiet', '--no-gpg-sign', '-m', 'Initial public source snapshot']);
    const summary = audit(staging, files);
    const existed = await checkDestination(destination);
    if (existed) await rmdir(destination);
    try {
      await rename(staging, destination);
    } catch (error) {
      if (existed) await mkdir(destination, { recursive: true });
      throw error;
    }
    console.log(JSON.stringify(summary));
  } finally {
    const entry = await entryAt(staging);
    if (entry?.isDirectory() && await realpath(staging) === staging) await rm(staging, { recursive: true });
  }
}

main().catch(error => {
  console.error('export:public: ' + error.message);
  process.exitCode = 1;
});
