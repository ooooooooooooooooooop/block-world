import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { createAccountHttpServer } from '../server/account/account-http.mjs';
import { createAccountService } from '../server/account/account-service.mjs';
import { bindHomeMenu } from '../src/home-menu.mjs';
import { setLocale } from '../src/i18n.mjs';
import { bindOnlinePanels } from '../src/lan-panel.mjs';
import { createOnlineClient } from '../src/online-client.mjs';

const ORIGIN = 'http://127.0.0.1:4173';

function createFakeElement(id = '') {
  const attrs = new Map();
  const element = {
    id,
    value: '',
    textContent: '',
    placeholder: '',
    hidden: false,
    disabled: false,
    readOnly: false,
    checked: false,
    autocomplete: '',
    dataset: {},
    files: [],
    options: [],
    parentElement: { hidden: false },
    validity: { valid: true },
    focusCalled: 0,
    focus() {
      this.focusCalled++;
    },
    select() {},
    click() {
      this.onclick?.({ currentTarget: this });
    },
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
    querySelector() {
      return null;
    },
    dispatchEvent() {},
    replaceChildren() {},
    reset() {
      for (const field of Object.values(this.elements ?? {})) field.value = '';
    },
    requestSubmit() {},
  };
  element._label = { hidden: false };
  return element;
}

function createPanelHarness(t, {
  client,
  onlineEnabled = true,
  offline = false,
} = {}) {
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
  inviteCode._label = getEl('account-invite');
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
    removeEventListener() {},
    createElement: tag => createFakeElement(tag),
  };

  const panel = bindOnlinePanels({
    document,
    openPanel() {},
    client,
    onlineEnabled,
    offline,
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
  t.after(() => panel.dispose());

  return { document, getEl, form, fields: form.elements, panel };
}

async function flush(times = 8) {
  for (let i = 0; i < times; i++) await tick();
}

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

function createCookieFetcher(origin) {
  const cookies = new Map();
  return async (url, init = {}) => {
    const headers = new Headers(init.headers ?? {});
    headers.set('Origin', origin);
    if (cookies.size) {
      headers.set('Cookie', [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '));
    }
    const response = await fetch(url, { ...init, headers });
    const setCookies = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : (response.headers.get('set-cookie') ? [response.headers.get('set-cookie')] : []);
    for (const raw of setCookies) {
      const [pair, ...attrs] = raw.split(';').map(part => part.trim());
      const eq = pair.indexOf('=');
      if (eq < 0) continue;
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      const maxAgeAttr = attrs.find(attr => /^max-age=/i.test(attr));
      const maxAge = maxAgeAttr ? Number(maxAgeAttr.split('=')[1]) : null;
      if (maxAge === 0 || value === '') cookies.delete(name);
      else cookies.set(name, value);
    }
    return response;
  };
}

async function startRealAccountServer(t, { mode = 'open', legacyUsernameRegistrationEnabled = true, email = undefined } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'block-world-auth-e2e-'));
  const dbPath = join(dir, 'account.sqlite');
  const service = createAccountService({
    dbPath,
    mode,
    cap: 50,
    legacyUsernameRegistrationEnabled,
    email,
  });
  const server = createAccountHttpServer({
    service,
    allowedOrigins: [ORIGIN],
    rateLimits: { auth: 60, traffic: 300, writes: 60 },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    service,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
  };
}

test('capabilities and health honestly expose usernameRegisterEnabled', async t => {
  const enabledServer = await startRealAccountServer(t, { mode: 'open', legacyUsernameRegistrationEnabled: true });
  const capOn = await (await fetch(`${enabledServer.baseUrl}/v1/capabilities`)).json();
  const healthOn = await (await fetch(`${enabledServer.baseUrl}/v1/health`)).json();
  assert.equal(capOn.emailCodeEnabled, false);
  assert.equal(capOn.usernameRegisterEnabled, true);
  assert.equal(capOn.registrationMode, 'open');
  assert.equal(healthOn.capabilities.usernameRegisterEnabled, true);

  const disabledServer = await startRealAccountServer(t, { mode: 'open', legacyUsernameRegistrationEnabled: false });
  const capOff = await (await fetch(`${disabledServer.baseUrl}/v1/capabilities`)).json();
  const healthOff = await (await fetch(`${disabledServer.baseUrl}/v1/health`)).json();
  assert.equal(capOff.emailCodeEnabled, false);
  assert.equal(capOff.usernameRegisterEnabled, false);
  assert.equal(healthOff.capabilities.usernameRegisterEnabled, false);
});

test('capability combinations: email enabled, username enabled, all disabled, capability failed/unknown, and password length rules', async t => {
  // 1. Email enabled: registration and reset_password require >= 8 char password; login does not block legacy short passwords.
  {
    const calls = { login: [], emailRegister: [], resetPassword: [], sendCode: [] };
    const client = {
      apiConfigured: true,
      signedIn: false,
      linked: false,
      async capabilities() {
        return { emailCodeEnabled: true, usernameRegisterEnabled: true, oauth: { google: false, github: false }, registrationMode: 'open' };
      },
      async restoreSession() { throw Object.assign(new Error('UNAUTHENTICATED'), { code: 'UNAUTHENTICATED' }); },
      async login(payload) { calls.login.push(payload); this.signedIn = true; return { accountId: 'legacy-1', username: payload.identifier }; },
      async sendCode(payload) { calls.sendCode.push(payload); return { challengeId: 'ch-1', retryAfterSeconds: 60 }; },
      async emailRegister(payload) { calls.emailRegister.push(payload); this.signedIn = true; return { accountId: 'e-1', username: 'player-e', email: payload.email }; },
      async resetPassword(payload) { calls.resetPassword.push(payload); this.signedIn = true; return { accountId: 'e-1', username: 'player-e', email: payload.email }; },
      async logout() { this.signedIn = false; },
    };
    const { getEl, form, fields } = createPanelHarness(t, { client });
    await flush();

    // Login does NOT enforce 8-char registration rule (supports legacy short password accounts)
    assert.equal(getEl('auth-password-hint').hidden, true);
    fields.identifier.value = 'legacy_user';
    fields.password.value = '1234';
    form.onsubmit({ preventDefault() {} });
    await flush();
    assert.equal(calls.login.length, 1);
    assert.equal(calls.login[0].password, '1234');

    // Logout and test email register short password validation
    getEl('account-logout').onclick();
    await flush();
    getEl('account-register-mode').onclick();
    assert.equal(getEl('auth-password-hint').hidden, false);
    assert.match(getEl('auth-password-hint').textContent, /8/);
    assert.equal(fields.email._label.hidden, false);
    assert.equal(fields.identifier._label.hidden, true);

    fields.email.value = 'user@example.com';
    getEl('auth-send').onclick();
    await flush();
    fields.code.value = '000042';
    fields.password.value = 'short7';
    form.onsubmit({ preventDefault() {} });
    await flush();
    assert.equal(calls.emailRegister.length, 0);
    assert.match(getEl('auth-error').textContent, /至少 8 位/);
    assert.equal(fields.password.getAttribute('aria-invalid'), 'true');

    // Reset password also shows hint and blocks < 8 chars
    getEl('auth-back').onclick();
    getEl('auth-reset').onclick();
    assert.equal(getEl('auth-password-hint').hidden, false);
    fields.email.value = 'user@example.com';
    getEl('auth-send').onclick();
    await flush();
    fields.code.value = '000042';
    fields.password.value = '1234567';
    form.onsubmit({ preventDefault() {} });
    await flush();
    assert.equal(calls.resetPassword.length, 0);
    assert.match(getEl('auth-error').textContent, /至少 8 位/);
  }

  // 2. All registration methods disabled: clear notice, stay in password mode
  {
    const client = {
      apiConfigured: true,
      signedIn: false,
      linked: false,
      async capabilities() {
        return { emailCodeEnabled: false, usernameRegisterEnabled: false, oauth: { google: false, github: false }, registrationMode: 'open' };
      },
      async restoreSession() { throw Object.assign(new Error('UNAUTHENTICATED'), { code: 'UNAUTHENTICATED' }); },
    };
    const { getEl } = createPanelHarness(t, { client });
    await flush();
    assert.equal(getEl('auth-disabled').hidden, false);
    assert.match(getEl('auth-disabled').textContent, /暂未开放注册/);
    getEl('account-register-mode').onclick();
    assert.equal(getEl('account-title').textContent, '登录');
    assert.match(getEl('account-status').textContent, /暂未开放注册/);
  }

  // 3. Capabilities failed / service unavailable & unknown capabilities
  {
    let rejectCaps;
    const pendingClient = {
      apiConfigured: true,
      signedIn: false,
      linked: false,
      capabilities() { return new Promise((_, reject) => { rejectCaps = reject; }); },
      async restoreSession() { throw Object.assign(new Error('UNAUTHENTICATED'), { code: 'UNAUTHENTICATED' }); },
    };
    const { getEl } = createPanelHarness(t, { client: pendingClient });
    getEl('account-register-mode').onclick();
    assert.match(getEl('account-status').textContent, /正在获取/);
    rejectCaps(new TypeError('network down'));
    await flush();
    assert.equal(getEl('auth-retry').hidden, false);
    assert.equal(getEl('auth-disabled').hidden, false);
    getEl('account-register-mode').onclick();
    assert.match(getEl('account-status').textContent, /暂不可用/);
  }

  // 4. Offline / guest zero-barrier entry remains unaffected
  {
    const client = { apiConfigured: false, signedIn: false, linked: false };
    const { getEl } = createPanelHarness(t, { client, onlineEnabled: false, offline: true });
    assert.equal(getEl('welcome-account').disabled, false);
    assert.equal(getEl('welcome-account').textContent, '登录');
  }
});

test('home-menu and lan-panel share unified #welcome-account label without MutationObserver oscillation', async t => {
  setLocale('zh-CN');
  const observerCalls = [];
  const prevMutationObserver = globalThis.MutationObserver;
  const prevLocalStorage = globalThis.localStorage;
  globalThis.MutationObserver = class TrackingMutationObserver {
    observe(target) { observerCalls.push(target.id); }
  };
  globalThis.localStorage = { getItem: () => null };
  t.after(() => {
    globalThis.MutationObserver = prevMutationObserver;
    globalThis.localStorage = prevLocalStorage;
    setLocale('zh-CN');
  });

  const client = {
    apiConfigured: true,
    signedIn: false,
    linked: false,
    async capabilities() {
      return { emailCodeEnabled: false, usernameRegisterEnabled: true, oauth: { google: false, github: false }, registrationMode: 'open' };
    },
    async restoreSession() { throw Object.assign(new Error('UNAUTHENTICATED'), { code: 'UNAUTHENTICATED' }); },
  };
  const { document, getEl } = createPanelHarness(t, { client });
  const home = bindHomeMenu({
    document,
    buildInfo: { cityDescriptors: [{ id: 'changsha', shortName: '长沙' }] },
    showPanel() {},
  });
  await flush();

  assert.equal(observerCalls.length, 0, 'home-menu should not attach MutationObserver to #welcome-account');
  assert.equal(getEl('welcome-account').textContent, '登录');

  setLocale('en');
  home.locale();
  assert.equal(getEl('welcome-account').textContent, 'Sign in');

  setLocale('zh-CN');
  home.locale();
  assert.equal(getEl('welcome-account').textContent, '登录');
});

test('real local account server E2E: username register -> session -> logout -> re-login, 409 conflict, duplicate submit, and invite mode', async t => {
  const { baseUrl } = await startRealAccountServer(t, { mode: 'open', legacyUsernameRegistrationEnabled: true });
  const fetcher = createCookieFetcher(ORIGIN);
  const client = createOnlineClient({ apiBaseUrl: baseUrl, fetcher });
  const { getEl, form, fields } = createPanelHarness(t, { client });
  await flush(12);

  // Capabilities loaded: email off, username on
  assert.equal(getEl('auth-disabled').hidden, false);
  assert.match(getEl('auth-disabled').textContent, /用户名和密码注册/);

  // Switch to username registration mode
  getEl('account-register-mode').onclick();
  assert.equal(getEl('account-title').textContent, '注册');
  assert.equal(fields.identifier._label.hidden, false);
  assert.equal(fields.email._label.hidden, true);
  assert.equal(fields.code._label.hidden, true);
  assert.equal(getEl('auth-send').hidden, true);
  assert.equal(getEl('account-invite').hidden, true);
  assert.equal(getEl('auth-password-hint').hidden, false);

  // Short password blocked before hitting server
  fields.identifier.value = 'changsha_player';
  fields.password.value = '1234567';
  form.onsubmit({ preventDefault() {} });
  await flush(12);
  assert.equal(client.signedIn, false);
  assert.match(getEl('auth-error').textContent, /至少 8 位/);

  // Valid username + password registration + duplicate submit guard
  fields.password.value = 'secret-pass-2026';
  form.onsubmit({ preventDefault() {} });
  form.onsubmit({ preventDefault() {} }); // second concurrent submit ignored while working
  await waitFor(() => client.signedIn);
  await flush(12);

  assert.equal(client.signedIn, true);
  assert.equal(getEl('welcome-account').textContent, 'changsha_player');
  assert.equal(getEl('account-session').hidden, false);
  assert.equal(getEl('account-recovery').hidden, false);
  assert.ok(getEl('profile-recovery').value.length > 20);

  // Verify real session cookie works against GET /v1/session
  const activeSession = await fetcher(`${baseUrl}/v1/session`);
  assert.equal(activeSession.status, 200);
  const sessionBody = await activeSession.json();
  assert.equal(sessionBody.username, 'changsha_player');

  // Logout
  getEl('account-logout').onclick();
  await waitFor(() => !client.signedIn && getEl('account-session').hidden);
  await flush(12);
  assert.equal(client.signedIn, false);
  assert.equal(getEl('welcome-account').textContent, '登录');
  assert.equal(getEl('account-session').hidden, true);
  assert.equal((await fetcher(`${baseUrl}/v1/session`)).status, 401);

  // Duplicate username registration returns 409 USERNAME_TAKEN
  getEl('account-register-mode').onclick();
  fields.identifier.value = 'changsha_player';
  fields.password.value = 'another-pass-2026';
  form.onsubmit({ preventDefault() {} });
  await waitFor(() => getEl('auth-error').textContent === '这个账号名已被使用。');
  await flush(12);
  assert.equal(client.signedIn, false);
  assert.equal(getEl('auth-error').textContent, '这个账号名已被使用。');
  assert.equal(fields.identifier.getAttribute('aria-invalid'), 'true');

  // Re-login with registered credentials
  getEl('auth-back').onclick();
  fields.identifier.value = 'changsha_player';
  fields.password.value = 'secret-pass-2026';
  form.onsubmit({ preventDefault() {} });
  await waitFor(() => client.signedIn);
  await flush(12);
  assert.equal(client.signedIn, true);
  assert.equal(getEl('welcome-account').textContent, 'changsha_player');
  assert.equal((await fetcher(`${baseUrl}/v1/session`)).status, 200);
});

test('real local account server invite mode enforces inviteCode for username registration', async t => {
  const { service, baseUrl } = await startRealAccountServer(t, { mode: 'invite', legacyUsernameRegistrationEnabled: true });
  const invite = service.createInvite({ code: 'CS-BETA-2026', maxUses: 1, expiresAt: Date.now() + 60_000 });
  const fetcher = createCookieFetcher(ORIGIN);
  const client = createOnlineClient({ apiBaseUrl: baseUrl, fetcher });
  const { getEl, form, fields } = createPanelHarness(t, { client });
  await flush(12);

  getEl('account-register-mode').onclick();
  assert.equal(getEl('account-invite').hidden, false);

  // Missing invite blocked locally
  fields.identifier.value = 'invite_player';
  fields.password.value = 'secret-pass-2026';
  fields.inviteCode.value = '';
  form.onsubmit({ preventDefault() {} });
  await flush(12);
  assert.equal(client.signedIn, false);
  assert.match(getEl('auth-error').textContent, /邀请码/);

  // Wrong invite rejected by server (403 INVALID_INVITE)
  fields.inviteCode.value = 'WRONG-CODE';
  form.onsubmit({ preventDefault() {} });
  await waitFor(() => getEl('auth-error').textContent === '邀请码无效或已用完。');
  await flush(12);
  assert.equal(client.signedIn, false);
  assert.equal(getEl('auth-error').textContent, '邀请码无效或已用完。');

  // Valid invite succeeds and establishes session
  fields.inviteCode.value = invite;
  form.onsubmit({ preventDefault() {} });
  await waitFor(() => client.signedIn);
  await flush(12);
  assert.equal(client.signedIn, true);
  assert.equal(getEl('welcome-account').textContent, 'invite_player');
});
