import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(join(root, name), 'utf8');
const dir = 'deploy/self-host/';
const compose = read(dir + 'docker-compose.community.yml');
const caddy = read(dir + 'Caddyfile');
const init = read(dir + 'init-community.sh');
const guide = read(dir + 'README.md');
const community = read('deploy/nginx-community.conf.example');
const account = read('deploy/nginx-account.conf.example');

test('only Caddy publishes ports; runtime, persistent data and TLS are wired', () => {
  const [runtime, edge] = compose.split('\n  caddy:\n');
  assert.match(runtime, /city-runtime:\s+image: \$\{CITY_IMAGE/);
  assert.match(runtime, /expose: \["4181"\]/);
  assert.doesNotMatch(runtime, /^\s+ports:/m);
  assert.match(edge, /image: caddy:\d+\.\d+\.\d+-alpine/);
  assert.match(edge, /ports: \["80:80", "443:443"\]/);
  for (const mount of ['city-data:/var/lib/block-world/city', 'caddy-data:/data',
    'caddy-config:/config', 'Caddyfile:ro', 'access.caddy:ro']) assert.ok(compose.includes(mount));
  assert.match(compose, /ENABLE_MANAGED_ROOMS: "true"/);
  assert.match(compose, /MAX_CONNECTIONS: \$\{PLAYER_CAP\}/);
  assert.ok(existsSync(join(root, 'data/street-life.json')));
});

test('Caddy and Nginx expose exact routes and keep local controls private', () => {
  assert.match(caddy, /@control path \/__game_\* \/__lan \/__lan\/\*\s+respond @control 404/);
  assert.equal((caddy.match(/import controls/g) || []).length, 2);
  assert.match(caddy, /reverse_proxy \/health city-runtime:4181/);
  assert.match(caddy, /@game path \/city \/api\/rooms \/api\/rooms\/\*[\s\S]*import \/etc\/caddy\/access.caddy\s+reverse_proxy city-runtime:4181/);
  for (const config of [community, account]) {
    assert.ok(config.includes('location ~ ^/api/rooms(?:/|$)'));
    assert.match(config, /proxy_pass http:\/\/city_backend;/);
  }
  assert.match(community, /__game_\|__lan[\s\S]*return 404;/);
  assert.match(community, /location = \/city[\s\S]+proxy_set_header Upgrade \$http_upgrade/);
  assert.match(account, /location \^~ \/api\/account\/ \{\s*proxy_pass http:\/\/account_backend\/v1\//);
  assert.match(account, /location \^~ \/v1\/ \{\s*proxy_pass http:\/\/account_backend;/);
});

test('private policy uses a local one-time terminal secret and a stored verifier', () => {
  const files = [compose, caddy, init, guide, community, account].join('\n');
  assert.doesNotMatch(files, /-----BEGIN [A-Z ]*PRIVATE KEY-----|__game_[a-zA-Z0-9]+|github_pat_[a-zA-Z0-9_]{20,}|sk-[A-Za-z0-9]{24,}/);
  assert.match(init, /set \+x[\s\S]*umask 077/);
  assert.match(init, /exec 3>\/dev\/tty[\s\S]*openssl rand -hex 18/);
  assert.match(init, /printf '%s\\n' "\$password" \| docker run --rm -i --log-driver none/);
  assert.match(init, /basic_auth.*player %s.*"\$hash" > "\$policy.tmp"/);
  assert.equal(init.split('\n').filter(line => line.includes('"$password"')).length, 2);
  assert.match(init, /"\$password" >&3/);
  assert.doesNotMatch(init, /down -v|volume (?:rm|prune)|--password[ =]/);
});

test('Bash CLI rejects invalid input and reuses settings through upgrade, failure and rollback', t => {
  const gitBash = join(process.env.ProgramFiles || 'C:/Program Files', 'Git/bin/bash.exe');
  const bash = process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash';
  const temp = mkdtempSync(join(tmpdir(), 'city-deploy-'));
  t.after(() => rmSync(temp, {recursive:true, force:true}));
  mkdirSync(join(temp, 'bin'));
  for (const cmd of ['ss','flock','getent','curl']) writeFileSync(join(temp, 'bin', cmd), '#!/bin/sh\nexit 0\n', {mode:0o755});
  const idA = 'a'.repeat(64), idB = 'b'.repeat(64);
  writeFileSync(join(temp, 'bin/docker'), [
    '#!/bin/sh', 'echo "$* $CITY_IMAGE" >> "$XDG_STATE_HOME/calls"',
    'case "$1 $2" in', '  "image inspect") case "$*" in',
    '    *:v2) echo sha256:' + idB + ';;', '    *) echo sha256:' + idA + ';; esac;;',
    'esac', 'case "$* $CITY_IMAGE" in *"up -d --wait"*' + idB + ') test ! -f "$XDG_STATE_HOME/fail";; esac',
  ].join('\n'), {mode:0o755});
  const script = join(root, dir, 'init-community.sh').replaceAll('\\', '/');
  const run = (...args) => spawnSync(bash, ['-c',
    'export XDG_STATE_HOME="$PWD" PATH="$PWD/bin:$PATH"; exec bash "$@"', 'test', script, ...args],
    {cwd:temp, encoding:'utf8', env:{...process.env, GAME_ORIGIN:'https://game.example.org'}});
  const ok = (...args) => { const out = run(...args); assert.equal(out.status, 0, out.error?.message || out.stderr); };
  const fail = (...args) => assert.equal(run(...args).status, 1);
  for (const args of [['--unknown'], ['--domain'], ['--domain','bad/path'], ['--cities','ghost'],
    ['--access','open'], ['--max-players','0'], ['--name','bad$name'], ['--upgrade','image:latest'],
    ['--status','--rollback']]) fail(...args);
  const options = ['--domain','city.example.org','--name','湘江邻里','--access','public','--cities','changsha',
    '--max-players','24','--image','example/city:v1'];
  ok(...options);
  const saved = key => readFileSync(join(temp, 'block-world-community', key),'utf8');
  const original = saved('settings');
  assert.ok(original.includes('湘江邻里') && original.includes('https://game.example.org'));
  assert.match(saved('access.caddy'), /Public community/);
  ok(...options);
  fail('--name','Other');
  ok('--status');
  fail('--rollback');
  writeFileSync(join(temp,'fail'), '');
  fail('--upgrade','example/city:v2');
  assert.ok(saved('images').startsWith('block-world-community:' + idA));
  rmSync(join(temp,'fail'));
  ok('--upgrade','example/city:v2');
  assert.ok(saved('images').startsWith('block-world-community:' + idB));
  ok('--rollback');
  assert.ok(saved('images').startsWith('block-world-community:' + idA));
  assert.equal(saved('settings'), original);
  const calls = readFileSync(join(temp,'calls'), 'utf8');
  assert.equal(calls.split('\n').filter(line => line.startsWith('pull example/city:v1')).length, 1);
});
