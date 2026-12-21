import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '../..');
export const SCHEMA_VERSION = 'block-world.status-snapshot/v1';
export const DEFAULT_BASE_URL = 'https://play.wurank.top';
export const DEFAULT_TIMEOUT_MS = 8000;

export const DIVERGENCE_REFS = Object.freeze([
  'origin/main',
  'origin/gh-pages',
  'origin/wave7-aesthetic-release',
]);

export const CANONICAL_SOURCES = Object.freeze({
  livingDoc: '研究资料/docs/development-status.md',
  ledgerIndex: '研究资料/docs/台账/索引.md',
  frozenLedger: '研究资料/docs/探图与改进台账.md',
});

const USAGE_TEXT = `Usage: node scripts/ops/status-snapshot.mjs [options]

Read-only project status snapshot probe (zero side effects).

Options:
  --json                Output valid JSON (UTF-8) only
  --offline             Skip public HTTP requests; collect local repo & dist/build-info.json only
  --base-url <url>      Live probe base URL (default: ${DEFAULT_BASE_URL})
  --timeout-ms <ms>     Per-request timeout in milliseconds (default: ${DEFAULT_TIMEOUT_MS})
  --root <dir>          Override project root directory (default: 方块长沙/)
  -h, --help            Show this help message
`;

const PORCELAIN_ENTRY_PREFIX_RE = /^[ MARCUD?!]{2} .+/;

function normalizePosixPath(p) {
  return String(p).replace(/\\/g, '/').replace(/^\.\//, '');
}

function isNulPath(filePath) {
  const norm = normalizePosixPath(filePath).replace(/\/+$/, '');
  return /(?:^|\/)nul$/i.test(norm);
}

function isReferencesPath(filePath) {
  const norm = normalizePosixPath(filePath);
  return /(?:^|\/)references(?:\/|$)/i.test(norm);
}

function normalizeCommit(commit) {
  if (typeof commit !== 'string') return null;
  const trimmed = commit.trim();
  if (!trimmed || trimmed.toLowerCase() === 'unknown') return null;
  return trimmed.toLowerCase();
}

function commitsMatch(a, b) {
  const na = normalizeCommit(a);
  const nb = normalizeCommit(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 7 && nb.startsWith(na)) return true;
  if (nb.length >= 7 && na.startsWith(nb)) return true;
  return false;
}

/**
 * Parses CLI arguments for status-snapshot.mjs.
 * Throws Error on invalid arguments.
 */
export function parseCliArgs(argv) {
  const opts = {
    json: false,
    offline: false,
    baseUrl: DEFAULT_BASE_URL,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    root: DEFAULT_PROJECT_ROOT,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      opts.json = true;
      continue;
    }
    if (arg === '--offline') {
      opts.offline = true;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }

    if (arg === '--base-url' || arg.startsWith('--base-url=')) {
      const value = arg.startsWith('--base-url=')
        ? arg.slice('--base-url='.length)
        : argv[++i];
      if (!value) {
        throw new Error('Missing value for --base-url');
      }
      let parsedUrl;
      try {
        parsedUrl = new URL(value);
      } catch {
        throw new Error(`Invalid --base-url value: ${value}`);
      }
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        throw new Error(`Unsupported --base-url protocol: ${parsedUrl.protocol}`);
      }
      opts.baseUrl = value.replace(/\/+$/, '');
      continue;
    }

    if (arg === '--timeout-ms' || arg.startsWith('--timeout-ms=')) {
      const raw = arg.startsWith('--timeout-ms=')
        ? arg.slice('--timeout-ms='.length)
        : argv[++i];
      if (raw === undefined || raw === '') {
        throw new Error('Missing value for --timeout-ms');
      }
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --timeout-ms value: ${raw} (expected positive integer)`);
      }
      opts.timeoutMs = parsed;
      continue;
    }

    if (arg === '--root' || arg.startsWith('--root=')) {
      const value = arg.startsWith('--root=')
        ? arg.slice('--root='.length)
        : argv[++i];
      if (!value) {
        throw new Error('Missing value for --root');
      }
      opts.root = path.resolve(value);
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return opts;
}

/**
 * Parses `git -c core.quotepath=false status --porcelain=v1 -z` output.
 * Handles UTF-8 / CJK paths, spaces, Windows reserved name `nul`, and
 * rename/copy (`R`/`C`) dual-path records (`XY <to>\0<from>\0`).
 */
export function parseGitPorcelainZ(raw) {
  const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? '');
  const trackedModified = [];
  const untracked = [];
  let hasNul = false;
  let hasReferences = false;

  if (!text) {
    return {
      dirty: false,
      trackedModified,
      untracked,
      hasNul,
      hasReferences,
    };
  }

  const tokens = text.split('\0');
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) continue;
    if (token.length < 4 || token[2] !== ' ') continue;

    const x = token[0];
    const y = token[1];
    const status = `${x}${y}`;
    const entryPath = token.slice(3);

    if (status === '??') {
      untracked.push(entryPath);
      if (isNulPath(entryPath)) hasNul = true;
      if (isReferencesPath(entryPath)) hasReferences = true;
      continue;
    }

    if (status === '!!') {
      continue;
    }

    const isRenameOrCopy = x === 'R' || x === 'C' || y === 'R' || y === 'C';
    if (isRenameOrCopy) {
      let fromPath = null;
      const nextToken = i + 1 < tokens.length ? tokens[i + 1] : '';
      if (nextToken && !PORCELAIN_ENTRY_PREFIX_RE.test(nextToken)) {
        fromPath = nextToken;
        i += 1;
      }
      trackedModified.push({
        status,
        path: entryPath,
        from: fromPath,
      });
      if (isNulPath(entryPath) || (fromPath && isNulPath(fromPath))) hasNul = true;
      if (isReferencesPath(entryPath) || (fromPath && isReferencesPath(fromPath))) {
        hasReferences = true;
      }
      continue;
    }

    trackedModified.push({
      status,
      path: entryPath,
    });
    if (isNulPath(entryPath)) hasNul = true;
    if (isReferencesPath(entryPath)) hasReferences = true;
  }

  return {
    dirty: trackedModified.length > 0 || untracked.length > 0,
    trackedModified,
    untracked,
    hasNul,
    hasReferences,
  };
}

/**
 * Parses `git rev-list --left-right --count HEAD...<ref>` output (`<ahead>\t<behind>`).
 * Returns `{ ref, ahead, behind }` or `null` when unavailable/invalid.
 */
export function parseDivergenceOutput(raw, ref) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const match = text.match(/^(\d+)\s+(\d+)$/);
  if (!match) return null;
  return {
    ref: String(ref),
    ahead: Number(match[1]),
    behind: Number(match[2]),
  };
}

function runGitSafe(args, cwd) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

export function collectGitStatus(rootDir) {
  const inside = runGitSafe(['rev-parse', '--is-inside-work-tree'], rootDir);
  if (inside?.trim() !== 'true') {
    return {
      branch: null,
      head: null,
      dirty: false,
      trackedModified: [],
      untracked: [],
      hasNul: false,
      hasReferences: false,
      divergence: Object.fromEntries(DIVERGENCE_REFS.map((ref) => [ref, null])),
    };
  }

  const branchRaw = runGitSafe(['branch', '--show-current'], rootDir);
  const headRaw = runGitSafe(['rev-parse', 'HEAD'], rootDir);
  const porcelainRaw = runGitSafe(
    ['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-z'],
    rootDir
  );

  const parsedStatus = parseGitPorcelainZ(porcelainRaw ?? '');
  const divergence = {};
  for (const ref of DIVERGENCE_REFS) {
    const divRaw = runGitSafe(['rev-list', '--left-right', '--count', `HEAD...${ref}`], rootDir);
    divergence[ref] = parseDivergenceOutput(divRaw, ref);
  }

  return {
    branch: branchRaw ? branchRaw.trim() || null : null,
    head: headRaw ? headRaw.trim() || null : null,
    ...parsedStatus,
    divergence,
  };
}

export function collectLocalBuildInfo(rootDir) {
  const buildInfoPath = path.join(rootDir, 'dist', 'build-info.json');
  if (!existsSync(buildInfoPath)) {
    return {
      exists: false,
      commit: null,
      version: null,
      dirty: null,
      builtAt: null,
      target: null,
      rawSourceVerified: null,
    };
  }

  try {
    const raw = readFileSync(buildInfoPath, 'utf8');
    const data = JSON.parse(raw);
    return {
      exists: true,
      commit: typeof data?.commit === 'string' ? data.commit : null,
      version: typeof data?.version === 'string' ? data.version : null,
      dirty: typeof data?.dirty === 'boolean' ? data.dirty : null,
      builtAt: typeof data?.builtAt === 'string' ? data.builtAt : null,
      target: typeof data?.target === 'string' ? data.target : null,
      rawSourceVerified:
        typeof data?.rawSourceVerified === 'boolean' ? data.rawSourceVerified : null,
    };
  } catch (err) {
    return {
      exists: true,
      commit: null,
      version: null,
      dirty: null,
      builtAt: null,
      target: null,
      rawSourceVerified: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Pure static read-only inspection of art profile defaults from source strings.
 * Observe-only: never mutates files or runtime behavior.
 */
export function inspectArtProfileSources(artProfileSource, worldSource) {
  const constants = new Map();
  if (typeof artProfileSource === 'string') {
    const constRegex = /export\s+const\s+([A-Z0-9_]+)\s*=\s*['"]([^'"]+)['"]\s*;/g;
    let match;
    while ((match = constRegex.exec(artProfileSource)) !== null) {
      constants.set(match[1], match[2]);
    }
  }

  const defaultProfileId = constants.get('DEFAULT_ART_PROFILE_ID') ?? null;
  const nextGen4ProfileId = constants.get('NEXT_GEN4_PROFILE_ID') ?? null;

  let worldDefaultId = null;
  if (typeof worldSource === 'string') {
    const worldMatch = worldSource.match(
      /const\s+initialArtProfileId\s*=[\s\S]*?:\s*(['"][^'"]+['"]|[A-Z0-9_]+)\s*;/
    );
    if (worldMatch) {
      const token = worldMatch[1].trim();
      if ((token.startsWith("'") && token.endsWith("'")) || (token.startsWith('"') && token.endsWith('"'))) {
        worldDefaultId = token.slice(1, -1);
      } else {
        worldDefaultId = constants.get(token) ?? token;
      }
    }
  }

  const aligned =
    defaultProfileId !== null && worldDefaultId !== null
      ? defaultProfileId === worldDefaultId
      : null;

  return {
    defaultProfileId,
    nextGen4ProfileId,
    worldDefaultId,
    aligned,
    policy: 'observe_only',
  };
}

export function collectArtProfileStatus(rootDir) {
  const artProfilePath = path.join(rootDir, 'src', 'art-profile.mjs');
  const worldPath = path.join(rootDir, 'src', 'world.mjs');
  const artProfileSource = existsSync(artProfilePath)
    ? readFileSync(artProfilePath, 'utf8')
    : null;
  const worldSource = existsSync(worldPath) ? readFileSync(worldPath, 'utf8') : null;
  return inspectArtProfileSources(artProfileSource, worldSource);
}

async function fetchJsonEndpoint(url, timeoutMs, fetchImpl = globalThis.fetch) {
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const status = response.status;
    let data = null;
    try {
      data = await response.json();
    } catch {
      return {
        ok: false,
        status,
        commit: null,
        version: null,
        protocolVersion: null,
        dirty: null,
        error: `invalid_json (HTTP ${status})`,
      };
    }

    const payloadOk = data?.ok === undefined ? true : Boolean(data.ok);
    const ok = Boolean(response.ok) && payloadOk;

    return {
      ok,
      status,
      commit: typeof data?.commit === 'string' ? data.commit : null,
      version: typeof data?.version === 'string' ? data.version : null,
      protocolVersion:
        typeof data?.protocolVersion === 'string' || typeof data?.protocolVersion === 'number'
          ? data.protocolVersion
          : null,
      dirty: typeof data?.dirty === 'boolean' ? data.dirty : null,
      error: ok ? null : `HTTP ${status}`,
    };
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: null,
      commit: null,
      version: null,
      protocolVersion: null,
      dirty: null,
      error: isTimeout
        ? `timeout (${timeoutMs}ms)`
        : err instanceof Error
          ? err.message
          : String(err),
    };
  }
}

export async function collectLiveStatus({
  offline = false,
  baseUrl = DEFAULT_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (offline) {
    return { skipped: true };
  }

  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const [buildInfo, account, city] = await Promise.all([
    fetchJsonEndpoint(`${normalizedBase}/build-info.json`, timeoutMs, fetchImpl),
    fetchJsonEndpoint(`${normalizedBase}/v1/health`, timeoutMs, fetchImpl),
    fetchJsonEndpoint(`${normalizedBase}/health`, timeoutMs, fetchImpl),
  ]);

  return {
    skipped: false,
    baseUrl: normalizedBase,
    timeoutMs,
    buildInfo,
    account,
    city,
  };
}

/**
 * Pure drift evaluation across git, local build, live endpoints, and art profile.
 */
export function evaluateDriftFlags({ git, localBuildInfo, live, artProfile } = {}) {
  const flags = [];
  const localHead = normalizeCommit(git?.head);

  if (localBuildInfo) {
    if (localBuildInfo.error) {
      flags.push('local_build_info_invalid_json');
    } else if (localBuildInfo.exists === false) {
      flags.push('local_build_info_missing');
    } else if (localBuildInfo.exists === true) {
      const localBuildCommit = normalizeCommit(localBuildInfo.commit);
      const hasVersion =
        typeof localBuildInfo.version === 'string' && localBuildInfo.version.trim().length > 0;
      if (!localBuildCommit || !hasVersion) {
        flags.push('local_build_info_incomplete');
      }
      if (localHead && localBuildCommit && !commitsMatch(localHead, localBuildCommit)) {
        flags.push('local_build_info_commit_mismatch');
      }
    }
  }

  if (live && !live.skipped) {
    const liveBuildCommit = normalizeCommit(live.buildInfo?.commit);
    const accountCommit = normalizeCommit(live.account?.commit);
    const cityCommit = normalizeCommit(live.city?.commit);

    if (live.account && !accountCommit) {
      flags.push('backend_account_commit_unknown');
    }
    if (live.city && !cityCommit) {
      flags.push('backend_city_commit_unknown');
    }
    if (liveBuildCommit && accountCommit && !commitsMatch(liveBuildCommit, accountCommit)) {
      flags.push('live_commit_mismatch_account');
    }
    if (liveBuildCommit && cityCommit && !commitsMatch(liveBuildCommit, cityCommit)) {
      flags.push('live_commit_mismatch_city');
    }

    if (localHead && liveBuildCommit && !commitsMatch(localHead, liveBuildCommit)) {
      flags.push('local_head_mismatch_live');
    }
  }

  if (git?.hasNul) {
    flags.push('workspace_untracked_nul');
  }
  if (git?.hasReferences) {
    flags.push('workspace_untracked_references');
  }

  const originMain = git?.divergence?.['origin/main'];
  if (originMain && (originMain.ahead > 0 || originMain.behind > 0)) {
    flags.push('git_diverged_origin_main');
  }

  if (
    artProfile &&
    artProfile.defaultProfileId !== null &&
    artProfile.worldDefaultId !== null &&
    artProfile.aligned === false
  ) {
    flags.push('art_profile_default_mismatch');
  }

  return flags;
}

export async function collectStatusSnapshot(options = {}) {
  const rootDir = options.root ? path.resolve(options.root) : DEFAULT_PROJECT_ROOT;
  const offline = Boolean(options.offline);
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const git = collectGitStatus(rootDir);
  const localBuildInfo = collectLocalBuildInfo(rootDir);
  const artProfile = collectArtProfileStatus(rootDir);
  const live = await collectLiveStatus({ offline, baseUrl, timeoutMs, fetchImpl });

  const driftFlags = evaluateDriftFlags({ git, localBuildInfo, live, artProfile });

  return {
    schemaVersion: SCHEMA_VERSION,
    collectedAt: new Date().toISOString(),
    git,
    localBuildInfo,
    live,
    artProfile,
    driftFlags,
    canonicalSources: { ...CANONICAL_SOURCES },
  };
}

export function formatHumanSummary(snapshot) {
  const lines = [];
  lines.push(`Block World Status Snapshot (${snapshot.schemaVersion})`);
  lines.push(`Collected At: ${snapshot.collectedAt}`);
  lines.push('');
  lines.push(`[Git] branch=${snapshot.git.branch ?? 'detached/none'} head=${snapshot.git.head ?? 'none'} dirty=${snapshot.git.dirty}`);
  lines.push(
    `  trackedModified=${snapshot.git.trackedModified.length} untracked=${snapshot.git.untracked.length} hasNul=${snapshot.git.hasNul} hasReferences=${snapshot.git.hasReferences}`
  );
  for (const [ref, div] of Object.entries(snapshot.git.divergence)) {
    lines.push(
      `  divergence(${ref}): ${div ? `ahead=${div.ahead} behind=${div.behind}` : 'unavailable'}`
    );
  }
  lines.push('');
  lines.push(
    `[Local Build] exists=${snapshot.localBuildInfo.exists} version=${snapshot.localBuildInfo.version ?? 'n/a'} commit=${snapshot.localBuildInfo.commit ?? 'n/a'} dirty=${snapshot.localBuildInfo.dirty ?? 'n/a'} target=${snapshot.localBuildInfo.target ?? 'n/a'} rawSourceVerified=${snapshot.localBuildInfo.rawSourceVerified ?? 'n/a'}`
  );
  lines.push('');
  if (snapshot.live.skipped) {
    lines.push('[Live] skipped (--offline)');
  } else {
    lines.push(`[Live] baseUrl=${snapshot.live.baseUrl}`);
    for (const key of ['buildInfo', 'account', 'city']) {
      const ep = snapshot.live[key];
      lines.push(
        `  ${key}: ok=${ep.ok} status=${ep.status ?? 'n/a'} commit=${ep.commit ?? 'n/a'} version=${ep.version ?? 'n/a'} protocol=${ep.protocolVersion ?? 'n/a'}${ep.error ? ` error=${ep.error}` : ''}`
      );
    }
  }
  lines.push('');
  lines.push(
    `[Art Profile] policy=${snapshot.artProfile.policy} default=${snapshot.artProfile.defaultProfileId ?? 'n/a'} nextGen4=${snapshot.artProfile.nextGen4ProfileId ?? 'n/a'} worldDefault=${snapshot.artProfile.worldDefaultId ?? 'n/a'} aligned=${snapshot.artProfile.aligned ?? 'n/a'}`
  );
  lines.push('');
  lines.push(
    `[Drift Flags] (${snapshot.driftFlags.length}): ${snapshot.driftFlags.length ? snapshot.driftFlags.join(', ') : 'none'}`
  );
  lines.push('');
  lines.push(
    `[Canonical Sources] livingDoc=${snapshot.canonicalSources.livingDoc} | ledgerIndex=${snapshot.canonicalSources.ledgerIndex} | frozenLedger=${snapshot.canonicalSources.frozenLedger}`
  );
  return `${lines.join('\n')}\n`;
}

export async function runCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    io.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n\n${USAGE_TEXT}`);
    return 1;
  }

  if (opts.help) {
    io.stdout.write(USAGE_TEXT);
    return 0;
  }

  const snapshot = await collectStatusSnapshot(opts);
  if (opts.json) {
    io.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
  } else {
    io.stdout.write(formatHumanSummary(snapshot));
  }
  return 0;
}

const isDirectExecution =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === __filename;

if (isDirectExecution) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`Fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}
