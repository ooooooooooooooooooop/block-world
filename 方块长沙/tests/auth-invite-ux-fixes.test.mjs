import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { createAccountService } from '../server/account/account-service.mjs';
import { bindOnlinePanels } from '../src/lan-panel.mjs';

const EPOCH = 1_800_000_000_000;
const MAIL_SECRET = 'test-only-email-secret-at-least-32-bytes';

function createServiceFixture(t, { mode = 'invite' } = {}) {
  const messages = [];
  const service = createAccountService({
    dbPath: ':memory:',
    mode,
    cap: 50,
    now: () => EPOCH,
    email: {
      secret: MAIL_SECRET,
      randomNumber: () => 42,
      mailer: {
        async sendCode(message) {
          messages.push(message);
        },
      },
    },
  });
  t.after(() => service.close());
  return { service, messages };
}

function createFakeElement(id = '') {
  const attrs = new Map();
  const element = {
    id,
    value: '',
    textContent: '',
    hidden: false,
    disabled: false,
    readOnly: false,
    checked: false,
    autocomplete: '',
    files: [],
    options: [],
    parentElement: { hidden: false },
    validity: { valid: true },
    focusCalled: 0,
    focus() {
      this.focusCalled++;
    },
    select() {},
    click() {},
    add(option) {
      this.options.push(option);
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    closest() {
      return this._label;
    },
    querySelectorAll(selector) {
      if (selector === '[aria-invalid]') {
        return Object.values(this.elements ?? {}).filter(field => field.hasAttribute('aria-invalid'));
      }
      return [];
    },
    reset() {
      for (const field of Object.values(this.elements ?? {})) field.value = '';
    },
    requestSubmit() {},
  };
  element._label = { hidden: false };
  return element;
}

function createPanelHarness(t, { registrationMode = 'invite', clientOverrides = {} } = {}) {
  const prevOption = globalThis.Option;
  if (typeof globalThis.Option === 'undefined') {
    globalThis.Option = function Option(text = '', value = '') {
      return { text, value };
    };
    t.after(() => {
      if (prevOption === undefined) delete globalThis.Option;
      else globalThis.Option = prevOption;
    });
  }
  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, createFakeElement(id));
    return elements.get(id);
  };

  const form = getEl('account-form');
  const identifier = createFakeElement('field-identifier');
  const email = createFakeElement('field-email');
  email.validity = {
    get valid() {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim());
    },
  };
  const code = createFakeElement('field-code');
  const password = createFakeElement('field-password');
  const inviteCode = createFakeElement('field-inviteCode');
  const inviteLabel = getEl('account-invite');
  inviteCode._label = inviteLabel;
  form.elements = { identifier, email, code, password, inviteCode };

  const divider = createFakeElement('auth-divider');
  const document = {
    documentElement: { lang: 'zh-CN' },
    getElementById: getEl,
    querySelector(selector) {
      if (selector === '.auth-divider') return divider;
      return createFakeElement(selector);
    },
    addEventListener() {},
    createElement: tag => createFakeElement(tag),
  };

  const calls = {
    sendCode: [],
    emailRegister: [],
    resetPassword: [],
    completeOAuth: [],
  };
  let seq = 0;

  const client = {
    apiConfigured: true,
    signedIn: false,
    linked: false,
    async capabilities() {
      return { emailCodeEnabled: true, oauth: { google: false, github: false }, registrationMode };
    },
    async restoreSession() {
      const error = new Error('unauthenticated');
      error.code = 'UNAUTHENTICATED';
      throw error;
    },
    async sendCode(payload) {
      calls.sendCode.push(payload);
      seq++;
      return { challengeId: `ch-${payload.purpose}-${seq}`, retryAfterSeconds: 60 };
    },
    async emailRegister(payload) {
      calls.emailRegister.push(payload);
      this.signedIn = true;
      return { account: { accountId: 'acc-1', username: 'player-1', email: payload.email } };
    },
    async resetPassword(payload) {
      calls.resetPassword.push(payload);
      this.signedIn = true;
      return { account: { accountId: 'acc-1', username: 'player-1', email: payload.email } };
    },
    async completeOAuth(payload) {
      calls.completeOAuth.push(payload);
      this.signedIn = true;
      return { account: { accountId: 'acc-oauth', username: 'oauth-1', email: 'oauth@example.com' } };
    },
    async pendingOAuth() {
      return { flow: 'invite' };
    },
    async cancelOAuth() {},
    ...clientOverrides,
  };

  bindOnlinePanels({
    document,
    openPanel() {},
    client,
    onlineEnabled: true,
    cities: [{ id: 'changsha', demo: false }],
    officialCityWss: '',
    friendCityWss: '',
    readProfile: async () => ({}),
    applyProfile: async () => {},
    joinCity: async () => {},
    leaveCity() {},
    networkReady: () => true,
    profileReady: () => true,
  });

  return { document, getEl, form, fields: form.elements, client, calls };
}

async function flush() {
  for (let i = 0; i < 6; i++) await tick();
}

test('account-service trims inviteCode in createInvite, register, and registrationGate while preserving case', async t => {
  const { service, messages } = createServiceFixture(t, { mode: 'invite' });

  // createInvite trims whitespace and preserves case; whitespace-only fails.
  assert.throws(() => service.createInvite({ code: '   \t\n  ', expiresAt: EPOCH + 60_000 }), TypeError);
  const stored = service.createInvite({ code: '  Beta-CaseCode-01 \n', maxUses: 3, expiresAt: EPOCH + 60_000 });
  assert.equal(stored, 'Beta-CaseCode-01');

  // Wrong case is rejected even after trim.
  const wrongCase = service.register({
    username: 'user_case_fail',
    password: 'password123',
    inviteCode: '  beta-casecode-01  ',
  });
  assert.equal(wrongCase.ok, false);
  assert.equal(wrongCase.code, 'INVALID_INVITE');

  // Legacy register accepts leading/trailing whitespace and matches idempotency across trimmed variants.
  const reg = service.register({
    username: 'user_trimmed_ok',
    password: 'password123',
    inviteCode: '  Beta-CaseCode-01\t ',
    idempotencyKey: 'idem-trim-1',
  });
  assert.equal(reg.ok, true);
  assert.equal(reg.status, 201);

  const replay = service.register({
    username: 'user_trimmed_ok',
    password: 'password123',
    inviteCode: 'Beta-CaseCode-01',
    idempotencyKey: 'idem-trim-1',
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);

  // Email registration (registrationGate) accepts leading/trailing whitespace and still rejects wrong case.
  const req = await service.requestEmailCode({ email: 'trim-test@example.com', purpose: 'register', locale: 'zh-CN' }, '127.0.0.1');
  assert.equal(req.ok, true);
  assert.equal(messages.length, 1);

  const emailWrongCase = service.completeEmail('register', {
    email: 'trim-test@example.com',
    challengeId: req.challengeId,
    code: messages[0].code,
    password: 'password123',
    inviteCode: ' beta-casecode-01 ',
  }, '127.0.0.1');
  assert.equal(emailWrongCase.ok, false);
  assert.equal(emailWrongCase.code, 'INVALID_INVITE');

  const emailOk = service.completeEmail('register', {
    email: 'trim-test@example.com',
    challengeId: req.challengeId,
    code: messages[0].code,
    password: 'password123',
    inviteCode: '  Beta-CaseCode-01  ',
  }, '127.0.0.1');
  assert.equal(emailOk.ok, true);
  assert.equal(emailOk.status, 201);
});

test('lan-panel preserves challengeId per email:flow across mode switches and email edits', async t => {
  const { getEl, form, fields, calls } = createPanelHarness(t, { registrationMode: 'invite' });
  await flush();

  // Enter register mode and request code for Alice.
  getEl('account-register-mode').onclick();
  fields.email.value = 'Alice@Example.com';
  await getEl('auth-send').onclick();
  assert.equal(calls.sendCode.length, 1);

  // Switch back to login mode, then return to register mode: challengeId must be restored.
  getEl('auth-back').onclick();
  getEl('account-register-mode').onclick();

  // Edit email to Bob (no challenge for Bob), verify submit asks to send code first.
  fields.email.value = 'bob@example.com';
  fields.email.oninput();
  fields.code.value = '123456';
  fields.password.value = 'password123';
  fields.inviteCode.value = 'INV-001';
  form.onsubmit({ preventDefault() {} });
  await flush();
  assert.equal(calls.emailRegister.length, 0);
  assert.equal(getEl('auth-error').textContent, '请先发送验证码。');

  // Switch email back to Alice (different casing + spaces) and submit: original challengeId is restored.
  fields.email.value = '  alice@example.com  ';
  fields.email.oninput();
  fields.code.value = '123456';
  fields.password.value = 'password123';
  fields.inviteCode.value = '  Beta-Code-01  ';
  form.onsubmit({ preventDefault() {} });
  await flush();

  assert.equal(calls.emailRegister.length, 1);
  assert.deepEqual(calls.emailRegister[0], {
    email: 'alice@example.com',
    challengeId: 'ch-register-1',
    code: '123456',
    password: 'password123',
    inviteCode: 'Beta-Code-01',
  });
});

test('lan-panel isolates challengeId by flow for the same email', async t => {
  const { getEl, form, fields, calls } = createPanelHarness(t, { registrationMode: 'open' });
  await flush();

  // Send code in register flow.
  getEl('account-register-mode').onclick();
  fields.email.value = 'same@example.com';
  await getEl('auth-send').onclick();

  // Switch to reset_password flow for the same email: should not reuse register challengeId.
  getEl('auth-back').onclick();
  getEl('auth-reset').onclick();
  fields.code.value = '654321';
  fields.password.value = 'newpassword123';
  form.onsubmit({ preventDefault() {} });
  await flush();
  assert.equal(calls.resetPassword.length, 0);
  assert.equal(getEl('auth-error').textContent, '请先发送验证码。');

  // Send code in reset_password flow, then switch to register and back to reset_password.
  await getEl('auth-send').onclick();
  getEl('auth-back').onclick();
  getEl('account-register-mode').onclick();
  getEl('auth-back').onclick();
  getEl('auth-reset').onclick();
  fields.code.value = '654321';
  fields.password.value = 'newpassword123';
  form.onsubmit({ preventDefault() {} });
  await flush();

  assert.equal(calls.resetPassword.length, 1);
  assert.equal(calls.resetPassword[0].challengeId, 'ch-reset_password-2');
});

test('lan-panel strips whitespace and slices to 6 chars on code paste/input, and trims inviteCode on submit', async t => {
  const { getEl, form, fields, calls } = createPanelHarness(t, { registrationMode: 'invite' });
  await flush();

  getEl('account-register-mode').onclick();
  fields.email.value = 'paste@example.com';
  await getEl('auth-send').onclick();

  // Paste with leading/internal spaces and trailing newline/extra digits.
  let prevented = false;
  fields.code.onpaste({
    preventDefault() {
      prevented = true;
    },
    clipboardData: {
      getData(type) {
        return type === 'text' ? '  123 456 \n78 ' : '';
      },
    },
  });
  assert.equal(prevented, true);
  assert.equal(fields.code.value, '123456');

  // Input event also strips whitespace and slices to first 6 characters.
  fields.code.value = ' 65 43 2199 ';
  fields.code.oninput();
  assert.equal(fields.code.value, '654321');

  // Submit with whitespace around inviteCode: trimmed before API call while keeping case.
  fields.password.value = 'password123';
  fields.inviteCode.value = ' \tMixedCase-Invite-99 \n';
  form.onsubmit({ preventDefault() {} });
  await flush();

  assert.equal(calls.emailRegister.length, 1);
  assert.equal(calls.emailRegister[0].code, '654321');
  assert.equal(calls.emailRegister[0].inviteCode, 'MixedCase-Invite-99');
});
