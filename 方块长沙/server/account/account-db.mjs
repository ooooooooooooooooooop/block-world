import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

const SCHEMA_VERSION = 1;
const PRUNE_BATCH_SIZE = 1024;
const PRUNE_MAX_BATCHES = 8;
const PRUNE_TIME_BUDGET_MS = 50;
const PRUNE_SENDING_SQL = `UPDATE email_verifications SET send_state = 'failed' WHERE rowid IN (
  SELECT rowid FROM email_verifications WHERE send_state = 'sending' AND expires_at <= ? LIMIT ${PRUNE_BATCH_SIZE})`;
const PRUNE_TABLES = [
  ['sessions', `DELETE FROM sessions WHERE rowid IN (
    SELECT rowid FROM sessions WHERE expiresAt <= ? ORDER BY expiresAt LIMIT ${PRUNE_BATCH_SIZE})`, 0],
  ['email_verifications', `DELETE FROM email_verifications WHERE rowid IN (
    SELECT rowid FROM email_verifications WHERE expires_at <= ? ORDER BY expires_at LIMIT ${PRUNE_BATCH_SIZE})`, 86_400_000],
  ['oauth_states', `DELETE FROM oauth_states WHERE rowid IN (
    SELECT rowid FROM oauth_states WHERE expires_at <= ? ORDER BY expires_at LIMIT ${PRUNE_BATCH_SIZE})`, 0],
  ['oauth_pending_tokens', `DELETE FROM oauth_pending_tokens WHERE rowid IN (
    SELECT rowid FROM oauth_pending_tokens WHERE expires_at <= ? ORDER BY expires_at LIMIT ${PRUNE_BATCH_SIZE})`, 0],
  ['auth_rate_buckets', `DELETE FROM auth_rate_buckets WHERE rowid IN (
    SELECT rowid FROM auth_rate_buckets WHERE expires_at <= ? ORDER BY expires_at LIMIT ${PRUNE_BATCH_SIZE})`, 0],
];
export const authError = (status, code, extra) => ({ ok: false, status, code, ...extra });

export function openAccountDatabase(path) {
  const db = new DatabaseSync(path, { timeout: 5000 });
  const statements = new Map();
  const prepare = sql => {
    let statement = statements.get(sql);
    if (!statement) {
      statement = db.prepare(sql);
      statements.set(sql, statement);
    }
    return statement;
  };
  const run = (sql, ...params) => prepare(sql).run(...params);
  const get = (sql, ...params) => prepare(sql).get(...params);
  const all = (sql, ...params) => prepare(sql).all(...params);
  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (failure) {
      db.exec('ROLLBACK');
      throw failure;
    }
  }

  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = NORMAL;
      PRAGMA cache_size = -32768;
      PRAGMA temp_store = MEMORY;
    `);
    if (path !== ':memory:' && db.prepare('PRAGMA journal_mode').get().journal_mode !== 'wal') {
      throw new Error('Account database requires WAL mode');
    }
    transaction(() => migrate(db));
    statements.clear();
    let closed = false;
    return {
      run,
      get,
      all,
      transaction,
      close: () => {
        if (closed) return;
        closed = true;
        statements.clear();
        if (path !== ':memory:') {
          try {
            db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
          } catch {
            // Best-effort WAL flush on shutdown; SQLite recovers WAL on reopen if busy.
          }
        }
        db.close();
      },
    };
  } catch (failure) {
    statements.clear();
    db.close();
    throw failure;
  }
}

function migrate(db) {
  if (db.prepare('PRAGMA user_version').get().user_version > SCHEMA_VERSION) {
    throw new Error('Unsupported account database version');
  }
  db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        accountId TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, salt BLOB NOT NULL,
        passwordHash BLOB NOT NULL, recoveryHash TEXT NOT NULL UNIQUE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS beta_config (
        id INTEGER PRIMARY KEY CHECK (id = 1), mode TEXT NOT NULL CHECK (mode IN ('closed','invite','open')),
        cap INTEGER NOT NULL CHECK (cap >= 0), used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS invites (
        code TEXT PRIMARY KEY, maxUses INTEGER NOT NULL CHECK (maxUses > 0),
        used INTEGER NOT NULL DEFAULT 0 CHECK (used BETWEEN 0 AND maxUses), expiresAt INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS sessions (
        sessionHash TEXT PRIMARY KEY, accountId TEXT NOT NULL REFERENCES accounts(accountId), expiresAt INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS sessions_account ON sessions(accountId);
      CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expiresAt);
      CREATE TABLE IF NOT EXISTS profiles (
        accountId TEXT PRIMARY KEY REFERENCES accounts(accountId), rev INTEGER NOT NULL,
        etag TEXT NOT NULL, payloadJson TEXT NOT NULL, sha256 TEXT NOT NULL, updatedAt INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS profile_versions (
        accountId TEXT NOT NULL REFERENCES accounts(accountId), rev INTEGER NOT NULL,
        etag TEXT NOT NULL, payloadJson TEXT NOT NULL, sha256 TEXT NOT NULL, updatedAt INTEGER NOT NULL,
        PRIMARY KEY (accountId, rev)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS register_idempotency (
        keyHash TEXT PRIMARY KEY, accountId TEXT NOT NULL REFERENCES accounts(accountId), inviteHash TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS account_signing_key (
        id INTEGER PRIMARY KEY CHECK (id = 1), privateKey BLOB NOT NULL
      ) STRICT;
  `);
  const columns = new Set(db.prepare('PRAGMA table_info(accounts)').all().map(row => row.name));
  for (const [name, definition] of [
    ['email', 'TEXT'],
    ['email_verified_at', 'INTEGER'],
    ['password_enabled', 'INTEGER NOT NULL DEFAULT 1 CHECK (password_enabled IN (0,1))'],
  ]) {
    if (!columns.has(name)) db.exec(`ALTER TABLE accounts ADD COLUMN ${name} ${definition}`);
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS accounts_email ON accounts(email) WHERE email IS NOT NULL;
    CREATE TABLE IF NOT EXISTS account_identities (
      provider TEXT NOT NULL CHECK (provider IN ('google','github')), provider_user_id TEXT NOT NULL,
      account_id TEXT NOT NULL REFERENCES accounts(accountId), email TEXT,
      display_name TEXT, avatar_url TEXT, created_at INTEGER NOT NULL,
      PRIMARY KEY (provider, provider_user_id), UNIQUE (account_id, provider)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS email_verifications (
      id TEXT PRIMARY KEY, email TEXT NOT NULL, purpose TEXT NOT NULL
        CHECK (purpose IN ('register','login','reset_password')),
      salt TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, consumed_at INTEGER, ip TEXT NOT NULL, created_at INTEGER NOT NULL,
      flow TEXT NOT NULL, target_account_id TEXT REFERENCES accounts(accountId), binding_hash TEXT,
      send_state TEXT NOT NULL CHECK (send_state IN ('sending','active','failed','suppressed'))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS verification_email ON email_verifications(email, created_at);
    CREATE INDEX IF NOT EXISTS verification_ip ON email_verifications(ip, created_at);
    CREATE INDEX IF NOT EXISTS verification_expiry ON email_verifications(expires_at);
    CREATE INDEX IF NOT EXISTS verification_target_account
      ON email_verifications (target_account_id) WHERE target_account_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS verification_sending_expiry
      ON email_verifications (expires_at) WHERE send_state = 'sending';
    CREATE TABLE IF NOT EXISTS oauth_states (
      state_hash TEXT PRIMARY KEY, provider TEXT NOT NULL CHECK (provider IN ('google','github')),
      browser_binding_hash TEXT NOT NULL, code_verifier TEXT, nonce_hash TEXT, return_path TEXT NOT NULL,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER
    ) STRICT;
    CREATE INDEX IF NOT EXISTS oauth_state_expiry ON oauth_states(expires_at);
    CREATE TABLE IF NOT EXISTS oauth_pending_tokens (
      token_hash TEXT PRIMARY KEY, provider TEXT NOT NULL CHECK (provider IN ('google','github')),
      provider_user_id TEXT, email TEXT, display_name TEXT, avatar_url TEXT, authoritative INTEGER NOT NULL,
      flow TEXT NOT NULL CHECK (flow IN ('invite','email_confirmation')),
      target_account_id TEXT REFERENCES accounts(accountId), return_path TEXT NOT NULL,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER,
      attempts INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS oauth_pending_expiry ON oauth_pending_tokens(expires_at);
    CREATE TABLE IF NOT EXISTS auth_rate_buckets (
      scope TEXT NOT NULL, key_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY (scope, key_hash, expires_at)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS auth_rate_expiry ON auth_rate_buckets(expires_at);
    PRAGMA user_version = ${SCHEMA_VERSION};
  `);
}

// Call within the same write transaction as the operation it limits.
export function takeAuthRate({ get, run }, now, rules) {
  const buckets = rules.map(([scope, key, limit, windowMs]) => ({
    scope, hash: createHash('sha256').update(key).digest('hex'), limit,
    expires: (Math.floor(now / windowMs) + 1) * windowMs,
  }));
  let retry = 0;
  for (const { scope, hash, limit, expires } of buckets) {
    const row = get('SELECT count FROM auth_rate_buckets WHERE scope = ? AND key_hash = ? AND expires_at = ?',
      scope, hash, expires);
    if (row?.count >= limit) retry = Math.max(retry, expires - now);
  }
  if (retry) return authError(429, 'RATE_LIMITED', { retryAfterSeconds: Math.ceil(retry / 1000) });
  for (const { scope, hash, expires } of buckets) {
    run(`INSERT INTO auth_rate_buckets (scope, key_hash, expires_at, count) VALUES (?, ?, ?, 1)
      ON CONFLICT(scope, key_hash, expires_at) DO UPDATE SET count = count + 1`, scope, hash, expires);
  }
  return null;
}

export function pruneAuthDatabase({ run, transaction }, time) {
  const startedAt = performance.now();
  let moreSending = false;
  const remaining = [];
  transaction(() => {
    moreSending = run(PRUNE_SENDING_SQL, time).changes === PRUNE_BATCH_SIZE;
    for (const entry of PRUNE_TABLES) {
      const [, sql, retentionMs] = entry;
      if (run(sql, time - retentionMs).changes === PRUNE_BATCH_SIZE) remaining.push(entry);
    }
  });
  for (let batch = 1; batch < PRUNE_MAX_BATCHES && moreSending && performance.now() - startedAt < PRUNE_TIME_BUDGET_MS; batch++) {
    moreSending = transaction(() => run(PRUNE_SENDING_SQL, time).changes === PRUNE_BATCH_SIZE);
  }
  for (const [, sql, retentionMs] of remaining) {
    const cutoff = time - retentionMs;
    for (let batch = 1; batch < PRUNE_MAX_BATCHES && performance.now() - startedAt < PRUNE_TIME_BUDGET_MS; batch++) {
      const deleted = transaction(() => run(sql, cutoff).changes);
      if (deleted < PRUNE_BATCH_SIZE) break;
    }
  }
}
