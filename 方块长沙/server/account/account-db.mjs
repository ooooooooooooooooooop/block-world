import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

const SCHEMA_VERSION = 1;
export const authError = (status, code, extra) => ({ ok: false, status, code, ...extra });

export function openAccountDatabase(path) {
  const db = new DatabaseSync(path, { timeout: 5000 });
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const get = (sql, ...params) => db.prepare(sql).get(...params);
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
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON');
    if (path !== ':memory:' && get('PRAGMA journal_mode').journal_mode !== 'wal') {
      throw new Error('Account database requires WAL mode');
    }
    transaction(() => migrate(db, get));
    return { run, get, transaction, close: () => db.close() };
  } catch (failure) {
    db.close();
    throw failure;
  }
}

function migrate(db, get) {
  if (get('PRAGMA user_version').user_version > SCHEMA_VERSION) {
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
  transaction(() => {
    run(`UPDATE email_verifications SET send_state = 'failed' WHERE id IN (
      SELECT id FROM email_verifications WHERE send_state = 'sending' AND expires_at <= ? LIMIT 256)`, time);
    for (const [table, cutoff] of [
      ['email_verifications', time - 86_400_000], ['oauth_states', time],
      ['oauth_pending_tokens', time], ['auth_rate_buckets', time],
    ]) {
      run(`DELETE FROM ${table} WHERE rowid IN (
        SELECT rowid FROM ${table} WHERE expires_at <= ? ORDER BY expires_at LIMIT 256)`, cutoff);
    }
  });
}
