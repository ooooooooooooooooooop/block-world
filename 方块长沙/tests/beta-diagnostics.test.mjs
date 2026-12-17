import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyDiagnosticsReport, createBetaDiagnostics } from '../src/beta-diagnostics.mjs';

const windowsUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.6778.86 Safari/537.36';

test('report projects only allowed fields and rounds world coordinates to 10 metres', () => {
  const diagnostics = createBetaDiagnostics({
    buildInfo: { version: '0.1.0-beta.3', commit: '0123456789abcdef', token: 'private-build-token' },
  });
  const text = diagnostics.buildReport({
    viewport: { width: 390, height: 844, roomId: 'private-room' },
    dpr: 3,
    requestedQuality: 'auto',
    activeQuality: 'low',
    playerPos: { x: 124.91, z: -125, latitude: 28.123456, longitude: 112.123456 },
    chunkId: '0_-1',
    activityMode: 'driving',
    frameMetrics: {
      frameCount: 120,
      frameIntervalMs: { p95: 31.8, balance: 457891 },
      stageMs: { render: { p95: 10 }, privateStage: { p95: 9 } },
    },
    residentChunks: 9,
    swState: 'waiting',
    platformHint: windowsUA,
    nickname: 'private-nickname',
    chat: 'private-chat',
    walletBalance: 457891,
  });
  assert.deepEqual(JSON.parse(text), {
    build: { version: '0.1.0-beta.3', commit: '0123456789abcdef' },
    platform: 'Windows Chrome 131',
    viewport: { width: 390, height: 844 },
    dpr: 3,
    requestedQuality: 'auto',
    activeQuality: 'low',
    playerPos: { x: 120, z: -130 },
    chunkId: '0_-1',
    activityMode: 'driving',
    frameMetrics: { frameCount: 120, frameIntervalMs: { p95: 31.8 }, stageMs: { render: { p95: 10 } } },
    residentChunks: 9,
    swState: 'waiting',
    events: [],
  });
  for (const secret of [windowsUA, 'private-', '457891', '124.91', '28.123456', '112.123456']) {
    assert.equal(text.includes(secret), false, secret);
  }
});

test('platform accepts a coarse label and extracts the Safari major from an iPhone UA', () => {
  const { buildReport } = createBetaDiagnostics();
  for (const platformHint of [
    'iOS Safari 18',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1',
  ]) {
    assert.equal(JSON.parse(buildReport({ platformHint })).platform, 'iOS Safari 18');
  }
  const invalid = JSON.parse(buildReport({
    requestedQuality: 'low?token=private',
    chunkId: '0_-1?token=private',
    activityMode: 'private-chat',
    swState: 'private-room',
    playerPos: { x: '10', z: 20 },
    platformHint: 'private-nickname',
  }));
  assert.deepEqual(invalid, { build: {}, events: [] });
});

test('keeps the latest ten events and replaces raw details with allowlisted summaries', () => {
  let time = 9000;
  const { buildReport, recordEvent } = createBetaDiagnostics({ now: () => time });
  const detail = 'https://example.invalid/data?token=s3cret#private C:\\Users\\player-name\\save.js /home/player-name/save.js Nickname-123 balance=457891 Bearer sample-credential';
  for (let index = 1; index <= 12; index++) {
    time += 1000;
    recordEvent('error', new TypeError(`Failed to fetch ${detail}`));
  }
  recordEvent('private-room', new Error('should never be recorded'));
  const text = buildReport();
  const { events } = JSON.parse(text);
  assert.equal(events.length, 10);
  assert.deepEqual(events.map(event => event.atSeconds), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(events.at(-1), {
    type: 'error', code: 'NetworkError', summary: 'Network request failed', atSeconds: 12,
  });
  for (const secret of ['example.invalid', 'token=', 's3cret', 'Users', '/home', 'player-name', 'Nickname-123', '457891', 'sample-credential']) {
    assert.equal(text.includes(secret), false, secret);
  }
});

test('window bindings capture diagnostic events and detach idempotently', () => {
  const win = new EventTarget();
  const diagnostics = createBetaDiagnostics({ now: () => 0 });
  const detach = diagnostics.attachWindowListeners(win);
  assert.equal(diagnostics.attachWindowListeners(win), detach);
  const dispatch = (type, properties) => win.dispatchEvent(Object.assign(new Event(type), properties));
  dispatch('error', { message: 'Script error.' });
  dispatch('unhandledrejection', { reason: { get name() { throw new Error('private reason'); } } });
  dispatch('workererror', { error: new ReferenceError('private reference') });
  dispatch('webglcontextlost');
  dispatch('storageerror', { error: { name: 'QuotaExceededError', message: 'private wallet' } });
  dispatch('storage', { newValue: 'private ledger' });
  detach();
  detach();
  dispatch('error');
  const detachAgain = diagnostics.attachWindowListeners(win);
  detach();
  dispatch('contextlost');
  detachAgain();
  const { events } = JSON.parse(diagnostics.buildReport());
  assert.deepEqual(events.map(({ type, code }) => [type, code]), [
    ['error', 'ScriptError'],
    ['unhandledrejection', 'UnknownError'],
    ['worker', 'ReferenceError'],
    ['contextlost', 'UnknownError'],
    ['storage', 'QuotaExceededError'],
    ['contextlost', 'UnknownError'],
  ]);
});

test('oversized errors cannot exceed 4096 UTF-8 bytes or alter the report schema', () => {
  const tiny = 1.2345678901234567e-290;
  const huge = 1.2345678901234567e290;
  let time = 0;
  const diagnostics = createBetaDiagnostics({
    now: () => time,
    buildInfo: { version: 'v12345.12345.12345-beta.12345', commit: 'a'.repeat(64) },
  });
  const message = '私密😀'.repeat(100_000);
  const reason = { name: message, message, stack: message };
  for (let index = 0; index < 10; index++) {
    time = (index + 10) * huge;
    diagnostics.recordEvent('unhandledrejection', reason);
  }
  const stats = Object.fromEntries(['count', 'p50', 'p95', 'p99', 'max'].map(key => [key, tiny]));
  const stages = Object.fromEntries(['sim', 'present', 'chunks', 'render', 'ui'].map(key => [key, stats]));
  const text = diagnostics.buildReport({
    platformHint: 'Android Samsung Internet 1234',
    viewport: { width: tiny, height: tiny },
    dpr: tiny,
    requestedQuality: 'medium',
    activeQuality: 'medium',
    playerPos: { x: -huge, z: -huge },
    chunkId: '-123456_-123456',
    activityMode: 'driver_job',
    residentChunks: Number.MAX_SAFE_INTEGER,
    swState: 'uncontrolled',
    frameMetrics: {
      frameCount: tiny, maxTaskAgeMs: tiny, longTaskCount: tiny, crossChunkSpikes: tiny,
      frameIntervalMs: stats, queuedMs: stats, chunkSliceMs: stats, chunkFrameTotalMs: stats,
      stageMs: stages, overflowMs: stages, message,
    },
  });
  assert.ok(Buffer.byteLength(text, 'utf8') <= 4096);
  assert.equal(text.includes('私密'), false);
  const report = JSON.parse(text);
  assert.equal(report.frameMetrics.frameIntervalMs.p95, stats.p95);
  const allEvents = JSON.parse(diagnostics.buildReport()).events;
  assert.equal(allEvents.length, 10);
  assert.equal(report.events.length, 10);
  assert.equal(report.events[0].summary, undefined);
  assert.equal(report.events.at(-1).summary, 'Unhandled promise rejection');
  assert.deepEqual(report.events.map(({ type, code, atSeconds }) => ({ type, code, atSeconds })),
    allEvents.map(({ type, code, atSeconds }) => ({ type, code, atSeconds })));
});

test('clipboard writes the report once and returns selectable text on denial or absence', async () => {
  const text = '{"events":[]}';
  const written = [];
  const clipboard = { async writeText(value) { written.push(value); } };
  assert.deepEqual(await copyDiagnosticsReport(text, { clipboard }), { ok: true });
  assert.deepEqual(written, [text]);
  const expected = { ok: false, fallbackSelectable: true, text };
  assert.deepEqual(await copyDiagnosticsReport(text, {
    clipboard: { async writeText() { throw new DOMException('Denied', 'NotAllowedError'); } },
  }), expected);
  assert.deepEqual(await copyDiagnosticsReport(text, { clipboard: null }), expected);
  assert.deepEqual(await copyDiagnosticsReport(text, {
    get clipboard() { throw new DOMException('Blocked', 'SecurityError'); },
  }), expected);
});
