import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createManagedRooms } from '../server/city/managed-rooms.mjs';
import { createAccountService } from '../server/account/account-service.mjs';
import { entryInvitation } from '../src/entry-intent.mjs';
import {
  DEFAULT_ROOM_INVITATION_ORIGIN,
  configureRoomInvitationOrigin,
  roomInvitationLink,
} from '../src/room-invitation.mjs';
import { mountServerPanel } from '../src/server-panel.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, '../scripts/ops/issue-beta-invite.mjs');

function createTestDom() {
  class MiniElement {
    constructor(tagName, ownerDocument) {
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this.textContent = '';
      this.value = '';
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.type = '';
      this.className = '';
      this.focused = false;
      this.selected = false;
    }
    append(...nodes) {
      for (const node of nodes) {
        if (node && typeof node === 'object') {
          node.parentNode = this;
          this.children.push(node);
        }
      }
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(listener);
    }
    dispatchEvent(event) {
      const list = this.listeners.get(event.type) ?? [];
      for (const listener of list) listener(event);
    }
    click() {
      if (this.disabled) return;
      this.dispatchEvent({ type: 'click', isTrusted: true, preventDefault() {} });
    }
    focus() {
      this.focused = true;
    }
    select() {
      this.selected = true;
    }
    findAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const child of this.children) child.findAll(predicate, out);
      return out;
    }
  }

  const doc = {
    createElement(tag) {
      return new MiniElement(tag, doc);
    },
  };
  const container = doc.createElement('div');
  return { doc, container };
}

function flushMicrotasks() {
  return new Promise(resolve => setTimeout(resolve, 15));
}

function runCliSubprocess(args, envOverrides = {}) {
  const env = { ...process.env };
  delete env.ACCOUNT_DB_PATH;
  Object.assign(env, envOverrides);
  try {
    const stdout = execFileSync(process.execPath, [cliPath, ...args], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    return {
      status: error.status ?? 1,
      stdout: error.stdout?.toString('utf8') ?? '',
      stderr: error.stderr?.toString('utf8') ?? '',
    };
  }
}

test('server-panel: rotating private room invite syncs selection to new invite and avoids ROOM_EXPIRED split', async () => {
  const { container } = createTestDom();
  const city = { id: 'changsha', packVersion: '1.0.0', networkHash: 'cd'.repeat(32) };
  const rooms = createManagedRooms({
    audience: 'wss://city.example.net/city',
    catalog: new Map([[city.id, new Map([[city.packVersion, city.networkHash]])]]),
    maxRooms: 2,
    occupancy: () => ({ active: 0, total: 0 }),
  });

  let roomSubject = null;
  const roomClient = {
    async create({ city: targetCity, spawnChoice, requestId }) {
      const res = rooms.handle({
        method: 'POST',
        path: '/api/rooms',
        peer: 'local',
        body: {
          requestId,
          cityId: targetCity.id,
          packVersion: targetCity.packVersion,
          networkHash: targetCity.networkHash,
          spawnChoice,
        },
      });
      if (res.status >= 400) throw Object.assign(new Error(res.body.code), { code: res.body.code });
      roomSubject = res.subject;
      return res.body;
    },
    async rotate({ roomId, ownerToken, kind }) {
      const res = rooms.handle({
        method: 'POST',
        path: `/api/rooms/${roomId}/rotate`,
        peer: 'local',
        subject: roomSubject,
        authorization: `Bearer ${ownerToken}`,
        body: { kind },
      });
      if (res.status >= 400) throw Object.assign(new Error(res.body.code), { code: res.body.code });
      return res.body;
    },
    async status({ roomId, ownerToken }) {
      const res = rooms.handle({
        method: 'GET',
        path: `/api/rooms/${roomId}`,
        peer: 'local',
        subject: roomSubject,
        authorization: `Bearer ${ownerToken}`,
      });
      if (res.status >= 400) throw Object.assign(new Error(res.body.code), { code: res.body.code });
      return res.body;
    },
    async close({ roomId, ownerToken }) {
      const res = rooms.handle({
        method: 'DELETE',
        path: `/api/rooms/${roomId}`,
        peer: 'local',
        subject: roomSubject,
        authorization: `Bearer ${ownerToken}`,
      });
      if (res.status >= 400) throw Object.assign(new Error(res.body.code), { code: res.body.code });
      return res.body;
    },
  };

  const selections = [];
  const copied = [];
  const panel = mountServerPanel({
    container,
    getCity: () => city,
    getDraft: () => ({ spawnChoice: 'pozi' }),
    onSelect: intent => selections.push(intent),
    roomClient,
    baseOrigin: 'https://city.example.net',
    clipboard: {
      async writeText(text) {
        copied.push(text);
      },
    },
  });

  const findButton = label => container.findAll(el => el.tagName === 'BUTTON').find(b => b.textContent === label);
  const inviteInput = container.findAll(el => el.tagName === 'INPUT' && el.getAttribute('aria-label') === '复制邀请链接')[0];

  findButton('创建私密房').click();
  await flushMicrotasks();

  const initialIntent = selections.at(-1);
  const oldInviteId = entryInvitation(initialIntent)?.inviteId;
  assert.ok(oldInviteId, 'creating room should auto-select initial invite');
  assert.equal(inviteInput.value, `https://city.example.net/?room=${oldInviteId}`);

  // Rotate invite link
  findButton('更新邀请链接').click();
  await flushMicrotasks();

  findButton('复制邀请链接').click();
  await flushMicrotasks();

  const afterRotateIntent = selections.at(-1);
  const selectedInviteAfterRotate = entryInvitation(afterRotateIntent)?.inviteId;
  const copiedUrl = copied.at(-1);
  const copiedInviteId = new URL(copiedUrl).searchParams.get('room');

  const copiedNew = copiedInviteId !== oldInviteId && copiedUrl === `https://city.example.net/?room=${copiedInviteId}`;
  const selectedNew = selectedInviteAfterRotate === copiedInviteId && selectedInviteAfterRotate !== oldInviteId;
  assert.equal(copiedNew, true);
  assert.equal(selectedNew, true);

  // Confirm old invite is rejected as ROOM_EXPIRED while newly selected invite succeeds
  const oldRedeem = rooms.handle({
    method: 'POST',
    path: '/api/rooms/redeem',
    peer: 'local',
    body: { requestId: crypto.randomUUID(), inviteId: oldInviteId },
  });
  assert.equal(oldRedeem.body.code, 'ROOM_EXPIRED');

  const newRedeem = rooms.handle({
    method: 'POST',
    path: '/api/rooms/redeem',
    peer: 'local',
    body: { requestId: crypto.randomUUID(), inviteId: selectedInviteAfterRotate },
  });
  assert.equal(newRedeem.status, 200);

  panel.dispose();
});

test('server-panel: switching target while invite rotation is in flight is not overwritten on resolve', async () => {
  const { container } = createTestDom();
  const city = { id: 'changsha', packVersion: '1.0.0', networkHash: 'ef'.repeat(32) };
  const oldInviteId = randomBytes(16).toString('base64url');
  const newInviteId = randomBytes(16).toString('base64url');
  const roomId = randomBytes(16).toString('base64url');

  let resolveRotate;
  const roomClient = {
    async create() {
      return {
        roomId,
        ownerToken: 'owner-tok',
        inviteId: oldInviteId,
        passcode: 'A2B3C4',
        count: 1,
        capacity: 8,
        full: false,
      };
    },
    rotate() {
      return new Promise(resolve => {
        resolveRotate = () => resolve({ inviteId: newInviteId, passcode: 'A2B3C4' });
      });
    },
    async close() {
      return { ok: true };
    },
  };

  const selections = [];
  const panel = mountServerPanel({
    container,
    getCity: () => city,
    onSelect: intent => selections.push(intent),
    roomClient,
    officialAvailable: true,
    baseOrigin: 'http://127.0.0.1:4173',
    clipboard: { writeText: async () => {} },
  });

  const findButton = label => container.findAll(el => el.tagName === 'BUTTON').find(b => b.textContent === label);
  const inviteInput = container.findAll(el => el.tagName === 'INPUT' && el.getAttribute('aria-label') === '复制邀请链接')[0];

  findButton('创建私密房').click();
  await flushMicrotasks();
  assert.equal(entryInvitation(selections.at(-1))?.inviteId, oldInviteId);

  // Trigger rotation and switch to official lobby before rotation completes
  findButton('更新邀请链接').click();
  findButton('官方大厅').click();
  assert.equal(selections.at(-1).target.type, 'official');

  resolveRotate();
  await flushMicrotasks();

  // Displayed invite link updates to new code, but active selection stays on official lobby
  assert.equal(inviteInput.value, `http://127.0.0.1:4173/?room=${newInviteId}`);
  assert.equal(selections.at(-1).target.type, 'official');

  panel.dispose();
});

test('room-invitation: resolves explicit origin, runtime location.origin, and configurable default origin', t => {
  const inviteId = randomBytes(16).toString('base64url');
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  t.after(() => {
    configureRoomInvitationOrigin(null);
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation);
    else delete globalThis.location;
  });

  // Explicit baseOrigin / origin / string parameter
  assert.equal(
    roomInvitationLink(inviteId, { baseOrigin: 'https://selfhost.example.org:8443/play' }),
    `https://selfhost.example.org:8443/?room=${inviteId}`
  );
  assert.equal(
    roomInvitationLink(inviteId, { origin: 'http://127.0.0.1:4173' }),
    `http://127.0.0.1:4173/?room=${inviteId}`
  );
  assert.equal(
    roomInvitationLink(inviteId, 'https://staging.example.net'),
    `https://staging.example.net/?room=${inviteId}`
  );

  // Invalid explicit origin must throw instead of silently falling back
  assert.throws(() => roomInvitationLink(inviteId, { baseOrigin: 'javascript:alert(1)' }), {
    message: 'INVALID_ROOM_INVITATION_ORIGIN',
  });
  assert.throws(() => roomInvitationLink(inviteId, { origin: 'file:///C:/index.html' }), {
    message: 'INVALID_ROOM_INVITATION_ORIGIN',
  });

  // Uses globalThis.location.origin when http/https
  Object.defineProperty(globalThis, 'location', {
    value: { origin: 'https://lan-host.local:5173' },
    configurable: true,
  });
  assert.equal(roomInvitationLink(inviteId), `https://lan-host.local:5173/?room=${inviteId}`);

  // Non-http(s) location.origin falls back to configurable default origin
  Object.defineProperty(globalThis, 'location', {
    value: { origin: 'null' },
    configurable: true,
  });
  assert.equal(roomInvitationLink(inviteId), `${DEFAULT_ROOM_INVITATION_ORIGIN}/?room=${inviteId}`);

  configureRoomInvitationOrigin('https://custom-default.example.com');
  assert.equal(roomInvitationLink(inviteId), `https://custom-default.example.com/?room=${inviteId}`);
});

test('ops CLI issue-beta-invite: blocks missing/nonexistent db, supports dry-run, issues valid codes and redacted archive summary', async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-invite-cli-'));
  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Missing --db and ACCOUNT_DB_PATH must fail immediately
  const missingDb = runCliSubprocess(['--count', '1']);
  assert.notEqual(missingDb.status, 0);
  assert.match(missingDb.stderr, /Missing target SQLite database path/i);

  // 2. Nonexistent --db without --create must fail and must NOT create the file
  const absentPath = path.join(tmpDir, 'does-not-exist.sqlite');
  const absentRes = runCliSubprocess(['--db', absentPath]);
  assert.notEqual(absentRes.status, 0);
  assert.match(absentRes.stderr, /does not exist/i);
  assert.equal(fs.existsSync(absentPath), false);

  // 3. Prepare real temporary SQLite database in invite mode
  const dbPath = path.join(tmpDir, 'accounts.sqlite');
  const setupService = createAccountService({ dbPath, mode: 'invite', cap: 50 });
  setupService.close();

  // 4. Dry-run must preview without persisting invites
  const dryRunRes = runCliSubprocess([
    '--db', dbPath,
    '--count', '2',
    '--max-uses', '2',
    '--days', '7',
    '--prefix', 'CS',
    '--format', 'json',
    '--dry-run',
  ]);
  assert.equal(dryRunRes.status, 0, dryRunRes.stderr);
  const dryPayload = JSON.parse(dryRunRes.stdout);
  assert.equal(dryPayload.dryRun, true);
  assert.equal(dryPayload.dbPath, path.resolve(dbPath));
  assert.equal(dryPayload.registration.mode, 'invite');
  assert.equal(dryPayload.invites.length, 2);
  assert.equal(dryPayload.invites[0].persisted, false);

  // Dry-run code must NOT be accepted by account-service registration
  const verifyDryService = createAccountService({ dbPath });
  try {
    const dryRegister = await verifyDryService.register({
      username: 'dryrun_user',
      password: 'Password123!',
      inviteCode: dryPayload.invites[0].code,
    });
    assert.equal(dryRegister.ok, false);
    assert.equal(dryRegister.code, 'INVALID_INVITE');
  } finally {
    verifyDryService.close();
  }

  // 5. Formal issuance via ACCOUNT_DB_PATH env var with --format json
  const issueRes = runCliSubprocess(
    ['--count', '2', '--max-uses', '1', '--days', '14', '--prefix', 'CS', '--format', 'json'],
    { ACCOUNT_DB_PATH: dbPath }
  );
  assert.equal(issueRes.status, 0, issueRes.stderr);
  const issued = JSON.parse(issueRes.stdout);
  assert.equal(issued.ok, true);
  assert.equal(issued.dryRun, false);
  assert.equal(issued.dbPath, path.resolve(dbPath));
  assert.equal(issued.registration.mode, 'invite');
  assert.match(issued.batchId, /^batch-\d{8}-[a-f0-9]{8}$/);
  assert.equal(issued.invites.length, 2);

  for (const item of issued.invites) {
    assert.match(item.code, /^CS-[A-F0-9]{12}$/);
    assert.equal(item.masked, `CS-****${item.code.slice(-4)}`);
    assert.equal(item.persisted, true);
  }
  // Safe archive summary must contain only redacted codes, never plaintext
  const archiveJson = JSON.stringify(issued.archiveSummary);
  for (const item of issued.invites) {
    assert.ok(issued.archiveSummary.maskedCodes.includes(item.masked));
    assert.equal(archiveJson.includes(item.code), false);
  }

  // 6. Issued plaintext invite code must pass real account-service registration and enforce maxUses
  const verifyService = createAccountService({ dbPath });
  try {
    const firstReg = await verifyService.register({
      username: 'beta_tester_01',
      password: 'Password123!',
      inviteCode: issued.invites[0].code,
    });
    assert.equal(firstReg.ok, true);
    assert.equal(firstReg.status, 201);

    // Exhausted maxUses=1 code must reject second registration
    const secondReg = await verifyService.register({
      username: 'beta_tester_02',
      password: 'Password123!',
      inviteCode: issued.invites[0].code,
    });
    assert.equal(secondReg.ok, false);
    assert.equal(secondReg.code, 'INVALID_INVITE');
  } finally {
    verifyService.close();
  }

  // 7. Text format output includes database path, mode, batch ID, expiry, and redacted summary
  const textRes = runCliSubprocess(['--db', dbPath, '--count', '1', '--prefix', 'CS', '--format', 'text']);
  assert.equal(textRes.status, 0, textRes.stderr);
  assert.match(textRes.stdout, /Database:/);
  assert.match(textRes.stdout, /Registration Mode:\s+invite/);
  assert.match(textRes.stdout, /Batch ID:\s+batch-/);
  assert.match(textRes.stdout, /Safe Archive Summary/);
  assert.match(textRes.stdout, /CS-\*\*\*\*[A-F0-9]{4}/);
});
