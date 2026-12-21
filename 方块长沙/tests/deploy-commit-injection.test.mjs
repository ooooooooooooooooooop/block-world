import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const dockerfilePath = path.join(projectRoot, 'deploy', 'Dockerfile');
const composePath = path.join(projectRoot, 'deploy', 'compose.yaml');

function extractSection(content, startMarker, endPattern) {
  const start = content.indexOf(startMarker);
  assert.notEqual(start, -1, `missing section marker: ${startMarker}`);
  const rest = content.slice(start + startMarker.length);
  const match = endPattern.exec(rest);
  return match ? rest.slice(0, match.index) : rest;
}

test('Dockerfile runtime stage declares BLOCK_WORLD_COMMIT ARG, ENV, and OCI revision label', () => {
  const dockerfile = fs.readFileSync(dockerfilePath, 'utf8');
  const runtimeStage = extractSection(dockerfile, 'FROM node:24-slim AS runtime', /\r?\nFROM\s+/);

  assert.match(runtimeStage, /^ARG BLOCK_WORLD_COMMIT=unknown$/m);
  assert.match(runtimeStage, /^ENV BLOCK_WORLD_COMMIT=\$\{BLOCK_WORLD_COMMIT\}$/m);
  assert.match(runtimeStage, /^LABEL org\.opencontainers\.image\.revision="\$\{BLOCK_WORLD_COMMIT\}"$/m);
});

test('compose.yaml explicitly defines build targets and propagates BLOCK_WORLD_COMMIT', () => {
  const compose = fs.readFileSync(composePath, 'utf8');

  const xRuntime = extractSection(compose, 'x-runtime: &runtime', /\r?\nx-city-env:/);
  assert.match(xRuntime, /args:\s*\r?\n\s+BLOCK_WORLD_COMMIT:\s*\$\{BLOCK_WORLD_COMMIT:-unknown\}/);

  const xCityEnv = extractSection(compose, 'x-city-env: &city-env', /\r?\nx-city:/);
  assert.match(xCityEnv, /^\s+BLOCK_WORLD_COMMIT:\s*\$\{BLOCK_WORLD_COMMIT:-unknown\}$/m);

  const xCity = extractSection(compose, 'x-city: &city', /\r?\nservices:/);
  assert.match(xCity, /build:\s*\r?\n\s+<<:\s*\*build\s*\r?\n\s+target:\s*city-runtime/);

  const account = extractSection(compose, '  account:', /\r?\n  city-official:/);
  assert.match(account, /build:\s*\r?\n\s+<<:\s*\*build\s*\r?\n\s+target:\s*account-runtime/);
  assert.match(account, /^\s+BLOCK_WORLD_COMMIT:\s*\$\{BLOCK_WORLD_COMMIT:-unknown\}$/m);
});

function hasDockerCompose() {
  const probe = spawnSync('docker', ['compose', 'version'], {
    cwd: projectRoot,
    encoding: 'utf8',
    shell: false,
  });
  return probe.status === 0;
}

function expandComposeConfig(extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  if (!('BLOCK_WORLD_COMMIT' in extraEnv)) {
    delete env.BLOCK_WORLD_COMMIT;
  }
  if (!('ALLOW_GUESTS' in extraEnv)) {
    delete env.ALLOW_GUESTS;
  }
  const result = spawnSync(
    'docker',
    ['compose', '--profile', 'official', '--profile', 'community', '-f', 'deploy/compose.yaml', 'config', '--format', 'json'],
    {
      cwd: projectRoot,
      env,
      encoding: 'utf8',
      shell: false,
    },
  );
  assert.equal(result.status, 0, `docker compose config failed: ${result.stderr || result.stdout}`);
  return JSON.parse(result.stdout);
}

function assertMergedFieldsPreserved(config) {
  const account = config.services?.account;
  assert.ok(account, 'missing service in expanded compose config: account');
  assert.deepEqual(account.profiles, ['official'], 'account.profiles mismatch');
  assert.equal(
    account.environment?.ACCOUNT_DB_PATH,
    '/var/lib/block-world/account/account.sqlite',
    'account.environment.ACCOUNT_DB_PATH mismatch',
  );
  assert.ok(
    account.volumes?.some(
      (v) => v.type === 'volume' && v.source === 'account-data' && v.target === '/var/lib/block-world/account',
    ),
    'account volume account-data:/var/lib/block-world/account missing',
  );
  assert.ok(
    account.healthcheck?.test?.some((part) => String(part).includes('http://127.0.0.1:4180/v1/health')),
    'account 4180 healthcheck missing',
  );

  const cityOfficial = config.services?.['city-official'];
  assert.ok(cityOfficial, 'missing service in expanded compose config: city-official');
  assert.deepEqual(cityOfficial.profiles, ['official'], 'city-official.profiles mismatch');
  assert.equal(
    cityOfficial.depends_on?.account?.condition,
    'service_healthy',
    'city-official.depends_on.account.condition mismatch',
  );
  assert.ok(
    cityOfficial.volumes?.some(
      (v) => v.type === 'volume' && v.source === 'official-outbox' && v.target === '/var/lib/block-world/city',
    ),
    'city-official volume official-outbox:/var/lib/block-world/city missing',
  );
  assert.ok(
    cityOfficial.healthcheck?.test?.some((part) => String(part).includes('http://127.0.0.1:4181/health')),
    'city-official 4181 healthcheck missing',
  );
  assert.equal(cityOfficial.environment?.ALLOW_GUESTS, 'false', 'city-official.environment.ALLOW_GUESTS mismatch');

  const city = config.services?.city;
  assert.ok(city, 'missing service in expanded compose config: city');
  assert.deepEqual(city.profiles, ['community'], 'city.profiles mismatch');
  assert.ok(
    city.volumes?.some(
      (v) => v.type === 'volume' && v.source === 'community-outbox' && v.target === '/var/lib/block-world/city',
    ),
    'city volume community-outbox:/var/lib/block-world/city missing',
  );
  assert.ok(
    city.healthcheck?.test?.some((part) => String(part).includes('http://127.0.0.1:4181/health')),
    'city 4181 healthcheck missing',
  );
  assert.equal(city.environment?.ALLOW_GUESTS, 'true', 'city.environment.ALLOW_GUESTS mismatch');

  const caddy = config.services?.caddy;
  assert.ok(caddy, 'missing service in expanded compose config: caddy');
  assert.deepEqual(caddy.profiles, ['official', 'community'], 'caddy.profiles mismatch');
  for (const port of [80, 443]) {
    assert.ok(
      caddy.ports?.some((p) => Number(p.target) === port && Number(p.published) === port),
      `caddy port ${port}:${port} missing`,
    );
  }
}

test('docker compose config expands target and BLOCK_WORLD_COMMIT for all three app services', (t) => {
  if (!hasDockerCompose()) {
    t.skip('docker CLI / docker compose is not available in this environment');
    return;
  }

  const expectedTargets = {
    account: 'account-runtime',
    'city-official': 'city-runtime',
    city: 'city-runtime',
  };

  const defaultConfig = expandComposeConfig();
  assertMergedFieldsPreserved(defaultConfig);
  for (const [serviceName, target] of Object.entries(expectedTargets)) {
    const service = defaultConfig.services?.[serviceName];
    assert.ok(service, `missing service in expanded compose config: ${serviceName}`);
    assert.equal(service.build?.target, target, `${serviceName}.build.target mismatch`);
    assert.equal(service.build?.args?.BLOCK_WORLD_COMMIT, 'unknown', `${serviceName}.build.args.BLOCK_WORLD_COMMIT default mismatch`);
    assert.equal(service.environment?.BLOCK_WORLD_COMMIT, 'unknown', `${serviceName}.environment.BLOCK_WORLD_COMMIT default mismatch`);
  }

  const injectedConfig = expandComposeConfig({ BLOCK_WORLD_COMMIT: 'deadbeef' });
  assertMergedFieldsPreserved(injectedConfig);
  for (const [serviceName, target] of Object.entries(expectedTargets)) {
    const service = injectedConfig.services?.[serviceName];
    assert.ok(service, `missing service in expanded compose config: ${serviceName}`);
    assert.equal(service.build?.target, target, `${serviceName}.build.target mismatch`);
    assert.equal(service.build?.args?.BLOCK_WORLD_COMMIT, 'deadbeef', `${serviceName}.build.args.BLOCK_WORLD_COMMIT override mismatch`);
    assert.equal(service.environment?.BLOCK_WORLD_COMMIT, 'deadbeef', `${serviceName}.environment.BLOCK_WORLD_COMMIT override mismatch`);
  }
});
