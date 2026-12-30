import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { domainToASCII } from 'node:url';
import { authError, takeAuthRate } from './account-db.mjs';

const PURPOSES = new Set(['register', 'login', 'reset_password']);
const CODE_TTL = 300_000;
const COOLDOWN = 60_000;
const SEND_TIMEOUT = 5000;
const MAX_MAIL_TASKS = 32;
export const DEFAULT_RESEND_FROM = '方块世界 <noreply@wurank.top>';

export function normalizeEmail(value) {
  if (typeof value !== 'string' || value.length > 512) return null;
  const parts = value.trim().split('@');
  if (parts.length !== 2) return null;
  const [local, rawDomain] = parts;
  if (local.length > 64 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local) ||
      /[\s\x00-\x1f\x7f%/:?#@\\\[\]]/u.test(rawDomain)) return null;
  const domain = domainToASCII(rawDomain);
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(domain)) return null;
  const email = (local + '@' + domain).toLowerCase();
  return email.length <= 254 ? email : null;
}

function resendMailer({ apiKey, from, fetchImpl }) {
  if (typeof apiKey !== 'string' || !/^[\x21-\x7e]+$/.test(apiKey) ||
      typeof from !== 'string' || from.length > 320 || /[\x00-\x1f\x7f]/.test(from)) return null;
  const address = from.match(/^[^<>]+ <([^<>]+)>$/)?.[1] ?? from;
  if (!normalizeEmail(address)) return null;
  return {
    async sendCode({ to, code, purpose, locale, idempotencyKey, signal }) {
      const english = locale === 'en';
      const intent = english
        ? { register: 'register', login: 'verify your email', reset_password: 'reset your password' }[purpose]
        : { register: '注册', login: '验证邮箱', reset_password: '重设密码' }[purpose];
      const subject = english ? 'Block World verification code' : '方块世界验证码';
      const text = english
        ? `Use ${code} to ${intent}. This code expires in 5 minutes. Ignore this email if you did not request it.`
        : `验证码 ${code}，用于${intent}，5 分钟内有效。若并非本人操作，请忽略此邮件。`;
      const response = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST', redirect: 'error', signal,
        headers: {
          Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({ from, to: [to], subject, text }),
      });
      await response.body?.cancel();
      if (!response.ok) {
        const failure = new Error('Mail provider rejected request');
        failure.retryable = response.status >= 500 || response.status === 429;
        throw failure;
      }
    },
  };
}

export function createEmailAuth(db, {
  secret, apiKey, from = DEFAULT_RESEND_FROM, fetchImpl = globalThis.fetch,
  mailer = resendMailer({ apiKey, from, fetchImpl }), randomNumber = randomInt, now = Date.now,
} = {}) {
  const { run, get, transaction } = db;
  const enabled = typeof mailer?.sendCode === 'function' && typeof secret === 'string' && Buffer.byteLength(secret) >= 32;
  const hmac = value => createHmac('sha256', secret).update(value).digest('hex');
  const fingerprint = (type, value) => hmac(JSON.stringify([type, value]));
  const codeHash = (row, code) => hmac(JSON.stringify(['email-code', row.id, row.salt, row.email,
    row.purpose, row.flow, row.target_account_id, row.binding_hash, code]));
  let inFlight = 0;
  let closed = false;
  const metrics = { accepted: 0, failure: 0, throttle: 0, timeout: 0 };

  async function deliver(row, code, locale, suppressed) {
    try {
      if (suppressed || closed) return !closed;
      const message = {
        to: row.email, code, purpose: row.purpose, locale, expiresAt: row.expires_at,
        idempotencyKey: 'auth-code/' + row.id,
      };
      let accepted = false;
      for (let attempt = 0; attempt < 2 && now() < row.expires_at && !closed; attempt++) {
        const abort = new AbortController();
        let timer;
        try {
          await Promise.race([
            Promise.resolve().then(() => mailer.sendCode({ ...message, signal: abort.signal })),
            new Promise((_, reject) => {
              timer = setTimeout(() => {
                metrics.timeout++;
                abort.abort();
                reject(new Error('Mail timeout'));
              }, SEND_TIMEOUT);
            }),
          ]);
          accepted = true;
          break;
        } catch (failure) {
          if (failure?.retryable === false) break;
        } finally {
          clearTimeout(timer);
        }
      }
      metrics[accepted ? 'accepted' : 'failure']++;
      if (closed) return false;
      return transaction(() => {
        const time = now();
        const activated = accepted && run(`UPDATE email_verifications SET send_state = 'active'
          WHERE id = ? AND expires_at > ? AND consumed_at IS NULL AND send_state = 'sending'
          AND NOT EXISTS (SELECT 1 FROM email_verifications newer WHERE newer.email = ?
            AND newer.flow = ? AND newer.created_at > ? AND newer.send_state = 'active')`,
          row.id, time, row.email, row.flow, row.created_at).changes === 1;
        if (activated) {
          run(`UPDATE email_verifications SET consumed_at = ?
            WHERE email = ? AND flow = ? AND created_at < ? AND consumed_at IS NULL
              AND send_state IN ('active','sending')`, time, row.email, row.flow, row.created_at);
        } else {
          run("UPDATE email_verifications SET send_state = 'failed' WHERE id = ? AND send_state = 'sending'", row.id);
        }
        return activated;
      });
    } finally {
      inFlight--;
    }
  }

  async function issue({ email, purpose, flow = purpose, target = null, binding = null, ip = '', locale,
    eligibility = () => true, background = false }) {
    if (!enabled || closed) return authError(503, 'EMAIL_CODE_DISABLED');
    if (!email) return authError(400, 'INVALID_EMAIL');
    if (!PURPOSES.has(purpose)) return authError(400, 'INVALID_EMAIL_PURPOSE');
    if (inFlight >= MAX_MAIL_TASKS) return authError(503, 'MAIL_TEMPORARILY_UNAVAILABLE');
    const outcome = transaction(() => {
      const time = now();
      const recent = get('SELECT MAX(created_at) AS latest FROM email_verifications WHERE email = ?', email).latest;
      if (recent !== null && recent + COOLDOWN > time) {
        return authError(429, 'EMAIL_CODE_COOLDOWN', { retryAfterSeconds: Math.ceil((recent + COOLDOWN - time) / 1000) });
      }
      const source = fingerprint('ip', ip);
      const limited = takeAuthRate(db, time, [
        ['mail-ip-short', source, 5, 600_000], ['mail-ip-hour', source, 20, 3_600_000],
        ['mail-email', fingerprint('email', email), 10, 3_600_000],
      ]);
      if (limited) return limited;
      const eligible = eligibility();
      if (typeof eligible === 'object') return eligible;
      const code = String(randomNumber(1_000_000)).padStart(6, '0');
      const row = {
        id: randomBytes(32).toString('base64url'), salt: randomBytes(16).toString('hex'),
        email, purpose, flow, target_account_id: target, binding_hash: binding,
        expires_at: time + CODE_TTL, created_at: time,
      };
      run(`INSERT INTO email_verifications (id, email, purpose, salt, code_hash, expires_at, ip, created_at,
        flow, target_account_id, binding_hash, send_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id, email, purpose, row.salt, codeHash(row, code), row.expires_at, source, time,
      flow, target, binding, eligible ? 'sending' : 'suppressed');
      return { row, code, suppressed: !eligible };
    });
    if (!outcome.row) {
      if (outcome.status === 429) metrics.throttle++;
      return outcome;
    }
    inFlight++;
    const task = new Promise(resolve => setImmediate(resolve))
      .then(() => deliver(outcome.row, outcome.code, locale, outcome.suppressed))
      .catch(() => false);
    if (!background && !await task) return authError(503, 'MAIL_TEMPORARILY_UNAVAILABLE');
    return { ok: true, status: 202, challengeId: outcome.row.id, retryAfterSeconds: 60 };
  }

  // Verify and consume through the caller's account write transaction.
  function verifyCode({ email, flow, challengeId, code, target = null, binding = null, ip = '' }) {
    if (!enabled) return authError(503, 'EMAIL_CODE_DISABLED');
    if (!email || typeof challengeId !== 'string' || !/^[\w-]{43}$/.test(challengeId) ||
        typeof code !== 'string' || !/^\d{6}$/.test(code)) return authError(400, 'INVALID_EMAIL_CODE');
    const time = now();
    const limited = takeAuthRate(db, time, [
      ['verify-ip', fingerprint('ip', ip), 60, 600_000],
      ['verify-email', fingerprint('email', email), 20, 600_000],
    ]);
    if (limited) return limited;
    const row = get('SELECT * FROM email_verifications WHERE id = ?', challengeId);
    if (!row || row.email !== email || row.flow !== flow ||
        row.target_account_id !== target || row.binding_hash !== binding) return authError(400, 'INVALID_EMAIL_CODE');
    const hashMatches = timingSafeEqual(Buffer.from(row.code_hash, 'hex'), Buffer.from(codeHash(row, code), 'hex'));
    const publicLookup = flow === 'login' || flow === 'reset_password';
    if (row.expires_at <= time || row.attempts >= 5 || (!publicLookup && row.consumed_at !== null)) {
      return authError(400, 'EMAIL_CODE_EXPIRED');
    }
    if (row.send_state === 'active' && row.consumed_at === null && hashMatches) return { ok: true };
    // Public lookups keep the same failure and attempt behavior after a resend,
    // even when the old challenge never generated an email.
    run('UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?', challengeId);
    return authError(400, 'INVALID_EMAIL_CODE');
  }

  function peekCodeMatch({ email, flow, challengeId, code, target = null, binding = null }) {
    if (!enabled || !email || typeof challengeId !== 'string' || !/^[\w-]{43}$/.test(challengeId) ||
        typeof code !== 'string' || !/^\d{6}$/.test(code)) return false;
    const time = now();
    const row = get('SELECT * FROM email_verifications WHERE id = ?', challengeId);
    if (!row || row.email !== email || row.flow !== flow ||
        row.target_account_id !== target || row.binding_hash !== binding) return false;
    if (row.expires_at <= time || row.attempts >= 5 || row.consumed_at !== null || row.send_state !== 'active') return false;
    return timingSafeEqual(Buffer.from(row.code_hash, 'hex'), Buffer.from(codeHash(row, code), 'hex'));
  }

  const consume = id => run('UPDATE email_verifications SET consumed_at = ? WHERE id = ?', now(), id);
  const invalidateAccount = (accountId, email) => {
    const time = now();
    if (accountId != null) {
      run(`UPDATE email_verifications SET consumed_at = ?
        WHERE consumed_at IS NULL AND target_account_id = ?`, time, accountId);
    }
    if (email != null) {
      run(`UPDATE email_verifications SET consumed_at = ?
        WHERE consumed_at IS NULL AND email = ? AND flow IN ('login','reset_password')`, time, email);
    }
  };
  return { enabled, issue, peekCodeMatch, verifyCode, consume, invalidateAccount, metrics, close: () => { closed = true; } };
}
