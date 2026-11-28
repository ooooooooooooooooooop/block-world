import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {groundRampConformance, urbanR181Recovered, urbanR182Recovered, urbanR184Recovered} from './helpers/greenway-underpass.mjs';

const root = new URL('../', import.meta.url);
const bytes = name => readFileSync(new URL(name, root));
const read = name => JSON.parse(bytes(name));
const sha = value => createHash('sha256').update(value).digest('hex');
const tile = '-7_-7';
const ways = [1485516822, 1485516823, 1485516824];
const targetIndices = [...urbanR181Recovered];
const fixture = 'tests/fixtures/r181-r180-chunk.json';
const {constraints, coupledComponents} = read('data/bridge-elevations.json');
const component = coupledComponents.find(row => row.id === 'G36');

test('R181 recovers exactly its 18 targets and preserves every R180 pass', () => {
  const passed = constraints.flatMap((row, index) => row.passed && !urbanR182Recovered.has(index) && !urbanR184Recovered.has(index) ? [index] : []);
  const preserved = passed.filter(index => !urbanR181Recovered.has(index));
  assert.equal(constraints.length, 18679);
  assert.equal(passed.length, 16269);
  assert.equal(preserved.length, 16251);
  assert.equal(sha(preserved.join('\n')), 'eaf83b3201d5190d574115f6e275604aa076a1334e2d472261d16f4df02e60f1');
  for (const index of targetIndices) {
    const row = constraints[index];
    assert.equal(row.upper, 1485516824);
    assert.ok(row.passed && row.adoptedDeckY >= row.requiredDeckY - 1e-6, `sample ${index}`);
  }
  assert.equal(component.status, 'verified-profile');
  assert.deepEqual(component.ways, ways);
  assert.deepEqual(component.changedWays.map(Number).sort(), ways);
  assert.deepEqual(component.recovered, targetIndices);
  assert.deepEqual(component.regressed, []);
});

test('R181 changes only the -7_-7 release chunk against the frozen R180 hashes', () => {
  const {chunks} = read('data/world-manifest.json');
  assert.equal(Object.keys(chunks).length, 515);
  assert.equal(chunks[tile], `data/chunks/${tile}.json`);
  const baselineHash = 'd305ab03fda4168565903d1a525147052be8952805c9480c346bafb338a3e8de';
  assert.equal(sha(bytes(fixture)), baselineHash);
  assert.notEqual(sha(bytes(chunks[tile])), baselineHash);
  const unaffected = Object.keys(chunks).sort().filter(key => key !== tile)
    .map(key => {
      const file = key === '-2_-5' ? 'tests/fixtures/r182-r181-chunk.json' :
        key === '-12_0' ? 'tests/fixtures/r184-r182-chunk.json' : chunks[key];
      return `${key}:${sha(bytes(file))}\n`;
    }).join('');
  assert.equal(sha(unaffected), '60499b5e1bea24f159930e03580729a80818180bc32addefd42611160c0ba473');
});

test('R181 clears 44 of 132 blocked sweeps and the remaining support gap', t => {
  const baseline = mkdtempSync(join(tmpdir(), 'r181-sweep-'));
  t.after(() => rmSync(baseline, {recursive: true, force: true}));
  mkdirSync(join(baseline, 'chunks'));
  copyFileSync(new URL(fixture, root), join(baseline, 'chunks', `${tile}.json`));
  // Sweep targets use only the sample geometry locked by the R180 catalogue test.
  const samples = [];
  for (const index of targetIndices) samples[index] = constraints[index];
  writeFileSync(join(baseline, 'bridge-elevations.json'), JSON.stringify({constraints: samples}));
  const request = join(baseline, 'request.json');
  writeFileSync(request, JSON.stringify([{id: 'G36', ways, targetIndices, chunks: [tile], baselineBlocks: 44}]));

  const [result] = JSON.parse(execFileSync(process.execPath, [
    fileURLToPath(new URL('scripts/clearance-sweep.mjs', root)),
    baseline, fileURLToPath(new URL('data', root)), request,
  ], {encoding: 'utf8'}));
  assert.equal(result.passed, true, JSON.stringify(result));
  assert.equal(result.baseline.reduce((sum, row) => sum + row.total, 0), 132);
  assert.equal(result.staged.reduce((sum, row) => sum + row.total, 0), 132);
  assert.equal(result.baselineBlocks, 44);
  assert.equal(result.stagedBlocks, 0);
  assert.equal(result.baselineSupportGaps.length, 1);
  assert.deepEqual(result.supportGaps, []);
  const {vertices, maxDeviation} = result.terrainConformance[tile];
  assert.equal(vertices, 41);
  assert.ok(maxDeviation <= .006, `terrain deviation ${maxDeviation} m`);
  const loadTile = key => read(`data/chunks/${key}.json`);
  const chunk = loadTile(tile);
  for (const way of ways.slice(0, 2)) {
    const spans = component.groundRampSpans[way];
    assert.ok(spans.length > 0, `way/${way} has no fitted ramp spans`);
    const ramp = groundRampConformance(chunk, {[way]: spans}, loadTile);
    assert.ok(ramp.vertices > 0 && ramp.maxDeviation <= .006, JSON.stringify({way, ...ramp}));
  }
});
