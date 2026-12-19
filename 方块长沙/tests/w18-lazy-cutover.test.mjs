import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function readSrc(rel) {
  return fs.readFileSync(path.join(rootDir, 'src', rel), 'utf8');
}

function getStaticImportLines(src) {
  return src
    .split(/\r?\n/)
    .slice(0, 220)
    .filter((line) => /^\s*import\s+/.test(line));
}

test('app.mjs removes heavy non-welcome static imports and uses dynamic import()', () => {
  const src = readSrc('app.mjs');
  const staticImports = getStaticImportLines(src).join('\n');
  const moved = [
    'changsha-easter-eggs.mjs',
    'delivery.mjs',
    'food-play.mjs',
    'social-emotes.mjs',
  ];
  for (const mod of moved) {
    assert.ok(
      !staticImports.includes(`./${mod}`),
      `app.mjs should not statically import ./${mod}`,
    );
    assert.ok(
      src.includes(`import('./${mod}')`),
      `app.mjs should dynamically import ./${mod}`,
    );
  }
  assert.ok(src.includes('function loadGameplayModules()'), 'app.mjs should define loadGameplayModules()');
});

test('world.mjs removes heavy decorative static imports and uses dynamic import()', () => {
  const src = readSrc('world.mjs');
  const staticImports = getStaticImportLines(src).join('\n');
  const moved = [
    'g4-water-micro-detail.mjs',
    'ambient-city-life.mjs',
    'juzizhou-fireworks.mjs',
    'old-street-vignettes.mjs',
  ];
  for (const mod of moved) {
    assert.ok(
      !staticImports.includes(`./${mod}`),
      `world.mjs should not statically import ./${mod}`,
    );
    assert.ok(
      src.includes(`import('./${mod}')`),
      `world.mjs should dynamically import ./${mod}`,
    );
  }
});

test('world.mjs enables Worker v2 buildGeometry and attaches workerGeometryPayload', () => {
  const src = readSrc('world.mjs');
  assert.ok(
    src.includes('buildGeometry:useWorkerGeo'),
    'world.mjs should pass buildGeometry to createChunkDecodeStepper',
  );
  assert.ok(
    src.includes('entry.workerGeometryPayload=workerGeometryPayload'),
    'world.mjs should attach decoded.geometryPayload to entry.workerGeometryPayload',
  );
});
