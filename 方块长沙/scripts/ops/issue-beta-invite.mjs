#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createAccountService } from '../../server/account/account-service.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_COUNT = 1000;
const MAX_USES_LIMIT = 100_000;
const MAX_DAYS = 3650;
const DEFAULT_COUNT = 1;
const DEFAULT_MAX_USES = 1;
const DEFAULT_DAYS = 30;
const DEFAULT_PREFIX = 'CS';
const DEFAULT_FORMAT = 'text';
const PREFIX_PATTERN = /^[A-Za-z0-9_-]{1,24}$/;

export function usageText() {
  return [
    'Usage: node scripts/ops/issue-beta-invite.mjs --db <sqlite-path> [options]',
    '',
    'Required (choose one; never guessed or hardcoded):',
    '  --db <path>         Explicit path to target account SQLite database',
    '  ACCOUNT_DB_PATH     Environment variable fallback when --db is omitted',
    '',
    'Options:',
    '  --create            Allow initializing a new database if the target file does not exist',
    '  --count <n>         Number of invite codes to issue (default: 1, max: 1000)',
    '  --max-uses <n>      Maximum redemptions per invite code (default: 1, max: 100000)',
    '  --days <n>          Validity window in days (default: 30, max: 3650)',
    '  --prefix <str>      Code prefix, 1-24 chars [A-Za-z0-9_-] (default: CS)',
    '  --format json|text  Output format (default: text)',
    '  --dry-run           Validate target database and preview without writing invites',
    '  -h, --help          Show this help text',
  ].join('\n');
}

function parsePositiveInt(raw, flagName, max) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    throw new Error(`Invalid value for ${flagName}: expected positive integer, got "${raw}"`);
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`Out-of-range value for ${flagName}: must be between 1 and ${max}`);
  }
  return value;
}

function parsePositiveNumber(raw, flagName, max) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`Invalid value for ${flagName}: expected positive number`);
  }
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value <= 0 || value > max) {
    throw new Error(`Out-of-range value for ${flagName}: must be > 0 and <= ${max}`);
  }
  return value;
}

export function parseCliArgs(argv, env = process.env) {
  const options = {
    db: undefined,
    create: false,
    count: DEFAULT_COUNT,
    maxUses: DEFAULT_MAX_USES,
    days: DEFAULT_DAYS,
    prefix: DEFAULT_PREFIX,
    format: DEFAULT_FORMAT,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      options.help = true;
      continue;
    }
    if (arg === '--create') {
      options.create = true;
      continue;
    }
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }

    const eqIndex = arg.indexOf('=');
    const flag = eqIndex >= 0 ? arg.slice(0, eqIndex) : arg;
    const readValue = () => {
      if (eqIndex >= 0) return arg.slice(eqIndex + 1);
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
      return argv[++i];
    };

    switch (flag) {
      case '--db':
        options.db = readValue();
        break;
      case '--count':
        options.count = parsePositiveInt(readValue(), '--count', MAX_COUNT);
        break;
      case '--max-uses':
        options.maxUses = parsePositiveInt(readValue(), '--max-uses', MAX_USES_LIMIT);
        break;
      case '--days':
        options.days = parsePositiveNumber(readValue(), '--days', MAX_DAYS);
        break;
      case '--prefix': {
        const prefix = readValue().trim();
        if (!PREFIX_PATTERN.test(prefix)) {
          throw new Error(`Invalid --prefix "${prefix}": must match ${PREFIX_PATTERN}`);
        }
        options.prefix = prefix;
        break;
      }
      case '--format': {
        const format = readValue().trim().toLowerCase();
        if (format !== 'json' && format !== 'text') {
          throw new Error(`Invalid --format "${format}": expected "json" or "text"`);
        }
        options.format = format;
        break;
      }
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!options.help) {
    const rawDb = options.db ?? env?.ACCOUNT_DB_PATH;
    if (typeof rawDb !== 'string' || !rawDb.trim()) {
      throw new Error(
        'Missing target SQLite database path: specify --db <path> or set ACCOUNT_DB_PATH (guessing/hardcoding is forbidden).'
      );
    }
    const trimmedDb = rawDb.trim();
    if (trimmedDb === ':memory:' || trimmedDb.startsWith('file:')) {
      throw new Error(`Refusing non-file SQLite path "${trimmedDb}": provide an explicit filesystem path.`);
    }
    options.db = path.resolve(trimmedDb);
  }

  return options;
}

export function generateInviteCode(prefix = DEFAULT_PREFIX) {
  const token = randomBytes(6).toString('hex').toUpperCase();
  return `${prefix}-${token}`;
}

export function maskInviteCode(code, prefix) {
  if (typeof code !== 'string' || code.length === 0) return '****';
  if (prefix && code.startsWith(`${prefix}-`)) {
    const body = code.slice(prefix.length + 1);
    const tail = body.length > 4 ? body.slice(-4) : body.slice(-2);
    return `${prefix}-****${tail}`;
  }
  const tail = code.length > 4 ? code.slice(-4) : code.slice(-1);
  return `****${tail}`;
}

function makeBatchId(issuedAt) {
  const date = new Date(issuedAt).toISOString().slice(0, 10).replace(/-/g, '');
  return `batch-${date}-${randomBytes(4).toString('hex')}`;
}

export function issueBetaInvites({
  dbPath,
  create = false,
  count = DEFAULT_COUNT,
  maxUses = DEFAULT_MAX_USES,
  days = DEFAULT_DAYS,
  prefix = DEFAULT_PREFIX,
  dryRun = false,
  now = Date.now,
} = {}) {
  if (typeof dbPath !== 'string' || !dbPath.trim()) {
    throw new Error('Missing target SQLite database path: specify --db <path> or set ACCOUNT_DB_PATH.');
  }
  const resolvedDbPath = path.resolve(dbPath.trim());
  const exists = fs.existsSync(resolvedDbPath);

  if (exists) {
    const stat = fs.statSync(resolvedDbPath);
    if (!stat.isFile()) {
      throw new Error(`Target --db path is not a regular file: ${resolvedDbPath}`);
    }
  } else if (!create) {
    throw new Error(
      `Target account database does not exist: ${resolvedDbPath} (pass --create to initialize a new database).`
    );
  }

  const issuedAt = now();
  const expiresAt = issuedAt + Math.round(days * DAY_MS);
  const batchId = makeBatchId(issuedAt);

  let registration = { mode: 'uninitialized', cap: 0, used: 0 };
  const invites = [];

  if (dryRun) {
    if (exists) {
      // Strictly read-only in --dry-run: never enable WAL, run migrations, or mutate target DB.
      const db = new DatabaseSync(resolvedDbPath, { readOnly: true });
      try {
        const hasTable = db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'beta_config'")
          .get();
        if (hasTable) {
          const row = db.prepare('SELECT mode, cap, used FROM beta_config WHERE id = 1').get();
          if (row) registration = { mode: row.mode, cap: row.cap, used: row.used };
        }
      } finally {
        db.close();
      }
    }
    const seen = new Set();
    while (invites.length < count) {
      const code = generateInviteCode(prefix);
      if (seen.has(code)) continue;
      seen.add(code);
      invites.push({
        code,
        masked: maskInviteCode(code, prefix),
        maxUses,
        expiresAt,
        persisted: false,
      });
    }
  } else {
    if (!exists && create) {
      fs.mkdirSync(path.dirname(resolvedDbPath), { recursive: true });
    }
    const service = createAccountService({ dbPath: resolvedDbPath });
    try {
      registration = service.getRegistrationConfig();
      const seen = new Set();
      while (invites.length < count) {
        const candidate = generateInviteCode(prefix);
        if (seen.has(candidate)) continue;
        seen.add(candidate);
        const created = service.createInvite({ code: candidate, maxUses, expiresAt });
        invites.push({
          code: created,
          masked: maskInviteCode(created, prefix),
          maxUses,
          expiresAt,
          persisted: true,
        });
      }
    } finally {
      service.close();
    }
  }

  const warnings = [];
  if (registration.mode !== 'invite') {
    warnings.push(
      `Target database registration mode is "${registration.mode}" (not "invite"); invite codes are only enforced when mode is "invite".`
    );
  }

  const issuedAtIso = new Date(issuedAt).toISOString();
  const expiresAtIso = new Date(expiresAt).toISOString();

  return {
    ok: true,
    dryRun,
    dbPath: resolvedDbPath,
    registration,
    batchId,
    issuedAt,
    issuedAtIso,
    expiresAt,
    expiresAtIso,
    days,
    count,
    maxUses,
    prefix,
    warnings,
    invites,
    archiveSummary: {
      batchId,
      dbPath: resolvedDbPath,
      registrationMode: registration.mode,
      issuedAtIso,
      expiresAtIso,
      count,
      maxUses,
      dryRun,
      maskedCodes: invites.map(item => item.masked),
    },
  };
}

export function formatTextReceipt(receipt) {
  const lines = [
    receipt.dryRun ? '=== Beta Invite Issuance (DRY RUN - NOT PERSISTED) ===' : '=== Beta Invite Issuance Receipt ===',
    `Database:          ${receipt.dbPath}`,
    `Registration Mode: ${receipt.registration.mode} (used ${receipt.registration.used}/${receipt.registration.cap})`,
    `Batch ID:          ${receipt.batchId}`,
    `Issued At:         ${receipt.issuedAtIso}`,
    `Expires At:        ${receipt.expiresAtIso} (${receipt.days} day(s))`,
    `Count / Max Uses:  ${receipt.count} code(s), ${receipt.maxUses} use(s) each`,
  ];
  if (receipt.warnings.length > 0) {
    lines.push('Warnings:');
    for (const warning of receipt.warnings) {
      lines.push(`  - ${warning}`);
    }
  }
  lines.push('');
  lines.push(
    receipt.dryRun
      ? 'Preview Codes (not written to database):'
      : 'Plaintext Invite Codes (shown once at issuance; database stores SHA-256 hash only):'
  );
  for (let i = 0; i < receipt.invites.length; i++) {
    const item = receipt.invites[i];
    lines.push(`  ${i + 1}. ${item.code}  [masked: ${item.masked}]`);
  }
  lines.push('');
  lines.push('Safe Archive Summary (redacted, safe to log/store):');
  lines.push(`  batchId=${receipt.archiveSummary.batchId} mode=${receipt.archiveSummary.registrationMode} count=${receipt.archiveSummary.count} maxUses=${receipt.archiveSummary.maxUses} expiresAt=${receipt.archiveSummary.expiresAtIso}`);
  lines.push(`  maskedCodes=${receipt.archiveSummary.maskedCodes.join(', ')}`);
  return lines.join('\n');
}

export function runCli(argv = process.argv.slice(2), env = process.env, io = { stdout: process.stdout, stderr: process.stderr }) {
  try {
    const options = parseCliArgs(argv, env);
    if (options.help) {
      io.stdout.write(usageText() + '\n');
      return 0;
    }
    const receipt = issueBetaInvites({
      dbPath: options.db,
      create: options.create,
      count: options.count,
      maxUses: options.maxUses,
      days: options.days,
      prefix: options.prefix,
      dryRun: options.dryRun,
    });
    const output = options.format === 'json'
      ? JSON.stringify(receipt, null, 2)
      : formatTextReceipt(receipt);
    io.stdout.write(output + '\n');
    return 0;
  } catch (error) {
    io.stderr.write(`[issue-beta-invite] ERROR: ${error.message}\n`);
    return 1;
  }
}

const isDirectExecution = process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  process.exitCode = runCli();
}
