import assert from 'node:assert/strict';
import { execFile, fork, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createAccountService } from '../server/account/account-service.mjs';
import { readCityDirectory } from '../server/city/start-city.mjs';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);
const deploy = name => readFile(join(cwd, 'deploy', name), 'utf8');

test('deployment files declare the runtime, separated profiles, private data and TLS proxy', async () => {
  const [dockerfile, compose, caddy, backup] = await Promise.all(
    ['Dockerfile', 'compose.yaml', 'Caddyfile', 'backup-sqlite.sh'].map(deploy),
  );
  assert.match(dockerfile, /^FROM node:24-slim AS runtime$/m);
  assert.match(dockerfile, /^USER node$/m);
  assert.deepEqual([...dockerfile.matchAll(/^COPY (\S+)/gm)].map(match => match[1]),
    ['package.json', 'server/', 'src/', 'cities/', 'shared-assets/']);
  const [, accountStage, cityStage] = dockerfile.split(/^FROM runtime AS \S+$/m);
  assert.match(accountStage, /npm install --omit=dev --ignore-scripts/);
  assert.doesNotMatch(cityStage, /npm (?:install|ci)/);
  function service(name) {
    return compose.match(new RegExp(`^  ${name}:\\n((?: {4}[^\\n]*\\n)+)`, 'm'))?.[1] ?? '';
  }
  assert.match(service('account'), /profiles: \[official\]/);
  assert.match(service('account'), /account-data:\/var\/lib\/block-world\/account/);
  assert.match(service('city-official'), /profiles: \[official\]/);
  assert.match(service('city-official'), /ALLOW_GUESTS: "false"/);
  assert.match(service('city-official'), /aliases: \[city\]/);
  assert.match(service('city'), /profiles: \[community\]/);
  assert.doesNotMatch(service('city'), /depends_on:/);
  assert.match(service('city'), /community-outbox:\/var\/lib\/block-world\/city/);
  assert.match(service('caddy'), /profiles: \[official, community\]/);
  assert.match(compose, /file: \.\.\/data\/street-life\.json/);
  assert.match(caddy, /@control path \/__game_\* \/__lan\b/);
  assert.match(caddy, /respond @control 404/);
  assert.match(caddy, /reverse_proxy \/v1\/\* account:4180/);
  assert.match(caddy, /reverse_proxy @city city:4181/);
  assert.match(backup, /^#!\/bin\/sh\nset -eu\n/);
  assert.match(backup, /'\.backup snapshot\.sqlite'/);
  assert.match(backup, /PRAGMA integrity_check/);
  const gitBash = 'C:/Program Files/Git/bin/bash.exe';
  const shell = process.platform !== 'win32' ? 'sh' : existsSync(gitBash) ? gitBash : undefined;
  if (shell) await exec(shell, ['-n', 'deploy/backup-sqlite.sh'], { cwd });
});

test('Compose resolves the official and community services independently', { timeout: 15000 }, async t => {
  const version = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  if (version.error?.code === 'ENOENT' || version.status !== 0) return t.skip('Docker Compose CLI unavailable');
  const profiles = { official: ['account', 'caddy', 'city-official'], community: ['caddy', 'city'] };
  for (const [profile, serviceNames] of Object.entries(profiles)) {
    const args = ['compose', '-f', 'deploy/compose.yaml', '--profile', profile, 'config'];
    await exec('docker', [...args, '--quiet'], { cwd });
    const { stdout } = await exec('docker', [...args, '--services'], { cwd });
    assert.deepEqual(stdout.trim().split(/\s+/).sort(), serviceNames);
  }
});

async function start(t, entry, env) {
  const child = fork(entry, { cwd, env: { ...process.env, ...env }, execArgv: [], silent: true });
  let stderr = '';
  let stopped = false;
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', data => { stderr += data; });
  const exited = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  const ready = new Promise((resolve, reject) => {
    lines.on('line', line => {
      const event = JSON.parse(line);
      if (event.event === 'ready') resolve(event);
      if (event.event === 'stopped') stopped = true;
    });
    exited.then(([code]) => reject(new Error(`Entry exited (${code}): ${stderr}`)), reject);
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  });
  const { port } = await ready;
  return {
    port,
    base: `http://127.0.0.1:${port}`,
    async stop() {
      // Windows Node emulates kill(SIGTERM) with forced termination. IPC exercises the same close handler.
      if (process.platform === 'win32') child.disconnect();
      else child.kill('SIGTERM');
      assert.deepEqual(await exited, [0, null], stderr);
      assert.equal(stopped, true);
    },
  };
}

async function upgradeReply(port, path, origin) {
  const socket = connect(port, '127.0.0.1');
  socket.setTimeout(2500, () => socket.destroy(new Error('Upgrade probe timed out')));
  socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
    `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: ${origin}\r\n\r\n`);
  let reply = '';
  for await (const chunk of socket) reply += chunk.toString('ascii');
  return reply;
}

test('standalone entries serve health, load official keys, guard control paths and close cleanly', { timeout: 15000 }, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'block-world-deploy-'));
  const dbPath = join(temp, 'accounts.sqlite');
  const origin = 'https://play.example.test';
  const audience = 'wss://city.example.test/city';
  try {
    const seed = createAccountService({ dbPath, mode: 'invite' });
    seed.createInvite({ code: 'w5-test-invite', expiresAt: Date.now() + 60_000 });
    seed.close();
    const account = await start(t, 'server/account/start-account.mjs', { ACCOUNT_HOST: '127.0.0.1', ACCOUNT_PORT: '0',
      ACCOUNT_DB_PATH: dbPath, BETA_MODE: 'invite', BETA_CAP: '200', ALLOWED_ORIGINS: origin });
    const accountHealth = await (await fetch(`${account.base}/v1/health`)).json();
    assert.equal(accountHealth.ok, true);
    assert.equal(accountHealth.serviceName, 'account');
    const city = await start(t, 'server/city/start-city.mjs', { CITY_HOST: '127.0.0.1', CITY_PORT: '0',
      CITY_AUDIENCE: audience, ENABLED_CITIES: 'changsha,demo', ALLOW_GUESTS: 'false',
      ACCOUNT_PUBLIC_KEY_PEM: '', ACCOUNT_PUBLIC_KEY_URL: `${account.base}/v1/public-key`, ALLOWED_ORIGINS: origin,
      OUTBOX_PATH: join(temp, 'outbox.json'), LINE_CAP: '30', MAX_CONNECTIONS: '120' });
    const cityHealth = await (await fetch(`${city.base}/health`)).json();
    assert.equal(cityHealth.ok, true);
    assert.equal(cityHealth.serviceName, 'city');
    assert.equal((await fetch(`${city.base}/city`)).status, 426);
    for (const path of ['/__game_lan', '/__lan']) {
      assert.equal((await fetch(`${city.base}${path}`)).status, 404);
      assert.match(await upgradeReply(city.port, path, origin), /^HTTP\/1\.1 404/);
    }
    assert.match(await upgradeReply(city.port, '/city', 'https://unknown.example.test'), /^HTTP\/1\.1 403/);

    const { changsha } = await readCityDirectory('changsha');
    const ws = new WebSocket(`ws://127.0.0.1:${city.port}/city`);
    await once(ws, 'open');
    const message = once(ws, 'message');
    const closed = once(ws, 'close');
    ws.send(JSON.stringify({ v: 2, type: 'hello', ...changsha }));
    assert.equal(JSON.parse((await message)[0].data).code, 'TICKET_REQUIRED');
    await closed;

    function post(path, body, headers = {}) {
      return fetch(`${account.base}/v1/${path}`, { method: 'POST', body: JSON.stringify(body),
        headers: { Origin: origin, 'Content-Type': 'application/json', 'X-CSRF-Token': '1', ...headers } });
    }
    const credentials = { username: 'w5-test-player', password: 'w5 fixture passphrase' };
    const registration = await post('register', { ...credentials, inviteCode: 'w5-test-invite' });
    assert.equal(registration.status, 201);
    await registration.text();
    const session = await post('session', credentials);
    assert.equal(session.status, 200);
    const issue = await post('city-ticket', { cityEndpoint: audience, cityId: 'changsha' }, {
      Cookie: session.headers.get('set-cookie').split(';', 1)[0], 'X-CSRF-Token': session.headers.get('x-csrf-token'),
    });
    await session.text();
    assert.equal(issue.status, 200);
    const { ticket } = await issue.json();
    const pending = new WebSocket(`ws://127.0.0.1:${city.port}/city`);
    await once(pending, 'open');
    const welcome = once(pending, 'message');
    const closing = once(pending, 'close');
    pending.send(JSON.stringify({ v: 2, type: 'hello', ...changsha, ticket }));
    assert.equal(JSON.parse((await welcome)[0].data).type, 'welcome');
    await city.stop();
    assert.equal((await closing)[0].code, 1001);
    await account.stop();
  } finally {
    t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 5 }));
  }
});

test('real WebSockets exercise cross-city isolation and same-city line overflow', { timeout: 20000 }, async () => {
  const cases = [
    ['changsha,demo', '30', { changsha: 1, demo: 1 }],
    ['changsha,demo', '29', { changsha: 2, demo: 2 }],
  ];
  for (const [cities, cap, linesByCity] of cases) {
    const { stdout } = await exec(process.execPath,
      ['scripts/load-city.mjs', '--clients', '60', '--seconds', '2', '--cities', cities, '--line-cap', cap], { cwd, timeout: 8000 });
    const result = JSON.parse(stdout);
    assert.equal(result.connected, 60);
    assert.deepEqual(result.linesByCity, linesByCity);
    assert.equal(result.linesCreated, Object.values(linesByCity).reduce((sum, count) => sum + count, 0));
    assert.equal(result.crossCityLeaks, 0);
    assert.equal(result.crossLineLeaks, 0);
    assert.equal(result.reconnected, 2);
    assert.ok(result.aoiEntries > 0 && result.aoiLeaves > 0);
    for (const metric of ['eventLoopDelayP95Ms', 'rssMb', 'postDisconnectRssMb']) {
      assert.ok(Number.isFinite(result[metric]) && result[metric] > 0, metric);
    }
  }
});
