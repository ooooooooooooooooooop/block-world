import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(GAME_ROOT, '..');
const AUDIT_SCRIPT = path.join(GAME_ROOT, 'scripts', 'ops', 'r20-audit-deadwires.py');
const CHECK_NAMES = [
  'dead_css_data_attrs',
  'duplicate_audio_contexts',
  'unprotected_tick_loop',
  'unreferenced_src_exports',
];

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function runAuditor(args, options = {}) {
  return spawnSync('python', ['-B', AUDIT_SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 120000,
    ...options,
  });
}

function parseReport(result) {
  assert.ok(result.stdout && result.stdout.trim(), `empty stdout; stderr=${result.stderr}`);
  return JSON.parse(result.stdout);
}

function assertNoBom(buffer, label) {
  assert.equal(
    buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf,
    false,
    `${label} must be UTF-8 without BOM`
  );
  // Decoding as UTF-8 must round-trip without replacement characters.
  const decoded = buffer.toString('utf8');
  assert.equal(decoded.includes('\uFFFD'), false, `${label} must be valid UTF-8`);
}

function assertReportShape(report) {
  assert.equal(typeof report.schema_version, 'string');
  assert.equal(typeof report.duration_ms, 'number');
  assert.ok(report.duration_ms >= 0);
  assert.equal(typeof report.applicability, 'object');
  assert.ok(Array.isArray(report.applicability.scopes) && report.applicability.scopes.length > 0);
  assert.ok(
    Array.isArray(report.invalidation_conditions) && report.invalidation_conditions.length > 0
  );
  assert.equal(typeof report.summary, 'object');
  assert.ok(['pass', 'warn', 'fail'].includes(report.status));
  assert.equal(typeof report.checks, 'object');
  assert.deepEqual(Object.keys(report.checks).sort(), [...CHECK_NAMES].sort());
  for (const name of CHECK_NAMES) {
    const check = report.checks[name];
    assert.equal(check.id, name);
    assert.equal(typeof check.count, 'number');
    assert.equal(check.count, check.findings.length, `${name} count must equal findings length`);
    assert.ok(Array.isArray(check.findings));
    for (const finding of check.findings) {
      assert.equal(typeof finding.file, 'string');
      assert.equal(typeof finding.line, 'number');
      assert.equal(typeof finding.snippet, 'string');
      assert.equal(typeof finding.rule, 'string');
    }
  }
}

function snapshotTree(root) {
  const entries = {};
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    )) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        entries[`dir:${rel}`] = true;
        walk(full);
      } else {
        const buf = fs.readFileSync(full);
        entries[`file:${rel}`] = {
          size: buf.length,
          sha256: crypto.createHash('sha256').update(buf).digest('hex'),
        };
      }
    }
  }
  walk(root);
  return entries;
}

function createCleanFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-deadwires-clean-'));
  const game = path.join(root, '方块长沙');

  writeText(
    path.join(game, 'styles.css'),
    `/* [data-comment-only] is inside a comment and must be ignored */
#panel[data-ready="true"] { color: #0f0; }
#panel[data-mode="compact"] { color: #0f0; }
#panel[data-testid="ignored"] { color: #f00; }
`
  );
  writeText(
    path.join(game, 'index.html'),
    `<!doctype html><html><body><div id="panel" data-mode="compact"></div></body></html>\n`
  );
  writeText(
    path.join(game, 'src', 'city-audio.mjs'),
    `function createCityAudio() {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  return Context ? new Context() : null;
}
function htmlPlayer() {
  return new Audio();
}
`
  );
  writeText(
    path.join(game, 'src', 'feature.mjs'),
    `export const USED_FLAG = 2;
export function usedByApp() {
  return USED_FLAG;
}
export function markReady(el, on) {
  el.dataset.ready = on ? 'true' : 'false';
  return usedByApp();
}
`
  );
  writeText(
    path.join(game, 'src', 'app.mjs'),
    `import { usedByApp, markReady, USED_FLAG } from './feature.mjs';

function scheduleTick() {
  requestAnimationFrame(tick);
}

function tick(rafTimestamp) {
  try {
    markReady(document.getElementById('panel'), true);
    if (USED_FLAG > 0) usedByApp();
    scheduleTick();
  } catch (error) {
    console.error(error);
    scheduleTick();
  } finally {
    void rafTimestamp;
  }
}

scheduleTick();
`
  );
  return root;
}

function createFaultyFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-deadwires-faulty-'));
  const game = path.join(root, '方块长沙');

  writeText(
    path.join(game, 'styles.css'),
    `/* [data-commented-out] must not be extracted */
#dead[data-never-written="1"] { color: #f00; }
#alive[data-wired-ok="1"] { color: #0f0; }
#alias[data-camel-wired="true"] { color: #0f0; }
#ignored[data-testid="row"] { color: #999; }
`
  );
  writeText(
    path.join(game, 'index.html'),
    `<!doctype html><html><body><div id="alive"></div><div id="alias"></div></body></html>\n`
  );
  writeText(
    path.join(game, 'src', 'alive.mjs'),
    `export function markAlive(el) {
  el.dataset.wiredOk = '1';
  el.dataset.camelWired = 'true';
  return true;
}
`
  );
  writeText(
    path.join(game, 'src', 'city-audio.mjs'),
    `function createCityAudio() {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  return Context ? new Context() : null;
}
`
  );
  writeText(
    path.join(game, 'src', 'street-toys.mjs'),
    `function createStreetHorn() {
  let context;
  return {
    play() {
      const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Audio) return;
      context ??= new Audio();
    },
  };
}
`
  );
  writeText(
    path.join(game, 'src', 'music.mjs'),
    `function makeHtmlPlayer() {
  return new Audio();
}
`
  );
  writeText(
    path.join(game, 'src', 'orphans.mjs'),
    `export function orphanFeature() {
  return 1;
}
export const ORPHAN_FLAG = 2, ORPHAN_SECOND = 3;
export const KEPT_FLAG = 4;
export function usedFeature() {
  return KEPT_FLAG;
}
`
  );
  writeText(
    path.join(game, 'src', 'app.mjs'),
    `import { markAlive } from './alive.mjs';
import { usedFeature, KEPT_FLAG } from './orphans.mjs';

function scheduleTick() {
  requestAnimationFrame(tick);
}

function tick(rafTimestamp) {
  try {
    markAlive(document.getElementById('alive'));
    usedFeature();
    if (KEPT_FLAG > 0) scheduleTick();
    void rafTimestamp;
  } finally {
    window.__lastFrame = rafTimestamp;
  }
}

scheduleTick();
`
  );
  return root;
}

test('(a) real repository scan reports truthful findings, schema, and UTF-8 no-BOM JSON', (t) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-deadwires-real-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const jsonOut = path.join(outDir, 'real.json');

  const res = runAuditor(['--repo', REPO_ROOT, '--json-out', jsonOut]);
  assert.equal(res.status, 0, `default mode must be advisory; stderr=${res.stderr}`);
  const report = parseReport(res);
  assertReportShape(report);
  assert.equal(report.strict, false);
  assert.equal(report.status, 'warn');
  assert.equal(report.summary.total_checks, 4);
  assert.equal(report.summary.warn_checks, 4);
  assert.equal(report.summary.failed_checks, 0);
  assert.equal(
    report.summary.total_findings,
    CHECK_NAMES.reduce((sum, name) => sum + report.checks[name].count, 0)
  );

  // --json-out must be UTF-8 without BOM and match stdout content.
  const rawBuf = fs.readFileSync(jsonOut);
  assertNoBom(rawBuf, 'real report');
  assert.deepEqual(JSON.parse(rawBuf.toString('utf8')), report);

  // Check 1: truthful CSS data attribute audit.
  const cssCheck = report.checks.dead_css_data_attrs;
  const deadAttrs = cssCheck.findings.map((f) => f.attr);
  assert.ok(deadAttrs.includes('data-expanded'));
  assert.ok(deadAttrs.includes('data-reason-expanded'));
  assert.ok(deadAttrs.includes('data-route-state'));
  for (const finding of cssCheck.findings) {
    assert.equal(finding.file, 'styles.css');
    assert.ok(finding.line > 0);
    assert.ok(finding.snippet.includes('data-'));
  }
  // data-scene-ready IS written in src/app.mjs via dataset.sceneReady='true';
  // the auditor must truthfully detect that wiring and must not misreport it as dead.
  const sceneReady = cssCheck.wired_attrs.find((item) => item.attr === 'data-scene-ready');
  assert.ok(sceneReady, 'data-scene-ready must be evaluated and reported as wired');
  assert.equal(sceneReady.status, 'wired');
  assert.equal(sceneReady.css_file, 'styles.css');
  assert.ok(
    sceneReady.write_sites.some(
      (site) =>
        site.file === 'src/app.mjs' &&
        Number.isInteger(site.line) &&
        site.line > 0 &&
        site.kind === 'dataset_property_assignment'
    ),
    `expected src/app.mjs dataset.sceneReady write, got ${JSON.stringify(sceneReady.write_sites)}`
  );
  assert.equal(deadAttrs.includes('data-scene-ready'), false);
  // Dynamic dataset maps (fx-*) and template markup (taxi-*) must not be false positives.
  for (const liveAttr of [
    'data-fx-zone',
    'data-fx-bite',
    'data-fx-trophy',
    'data-fx-reduced-motion',
    'data-taxi-search',
    'data-taxi-sheet',
    'data-cup-size',
    'data-pricing-status',
    'data-meter-fill',
    'data-phone-split',
    'data-phone-tabs',
    'data-delta-pulse',
    'data-delivery-priority',
  ]) {
    assert.equal(deadAttrs.includes(liveAttr), false, `${liveAttr} must not be reported dead`);
  }

  // Check 2: independent AudioContext in street-toys.mjs outside city-audio.mjs.
  const audioCheck = report.checks.duplicate_audio_contexts;
  assert.equal(audioCheck.count, 1);
  const audioFinding = audioCheck.findings[0];
  assert.equal(audioFinding.file, 'src/street-toys.mjs');
  assert.equal(audioFinding.kind, 'alias');
  assert.equal(audioFinding.alias, 'Audio');
  assert.ok(audioFinding.line > 0);
  assert.ok(audioFinding.snippet.includes('new Audio()'));
  assert.ok(audioCheck.allowed_main_module_sites.some((s) => s.file === 'src/city-audio.mjs'));
  assert.equal(audioCheck.findings.some((f) => f.file === 'src/city-audio.mjs'), false);

  // Check 3: app.mjs tick() has try/finally but no top-level catch.
  const tickCheck = report.checks.unprotected_tick_loop;
  assert.equal(tickCheck.count, 1);
  const tickFinding = tickCheck.findings[0];
  assert.equal(tickFinding.file, 'src/app.mjs');
  assert.equal(tickFinding.rule, 'unprotected_tick_loop');
  assert.equal(tickFinding.has_try, true);
  assert.equal(tickFinding.has_catch, false);
  assert.equal(tickFinding.has_finally, true);
  assert.ok(tickFinding.line > 0);
  assert.ok(tickFinding.snippet.includes('tick('));
  assert.equal(tickCheck.evidence.has_top_level_catch, false);

  // Check 4: real unreferenced named exports, grouped by module.
  const exportCheck = report.checks.unreferenced_src_exports;
  assert.ok(exportCheck.count > 0);
  const exportNames = new Set(exportCheck.findings.map((f) => f.name));
  assert.ok(exportNames.has('buildDrinkOrderTicket'));
  assert.ok(exportNames.has('evaluateNightMarketFreshness'));
  const milkTea = exportCheck.findings.find((f) => f.name === 'buildDrinkOrderTicket');
  assert.equal(milkTea.module, 'src/changsha-milktea.mjs');
  const nightMarket = exportCheck.findings.find((f) => f.name === 'evaluateNightMarketFreshness');
  assert.equal(nightMarket.module, 'src/night-market.mjs');
  assert.ok(Object.keys(exportCheck.by_module).includes('src/changsha-milktea.mjs'));
  assert.equal(exportCheck.findings.some((f) => f.file === 'src/app.mjs'), false);
  assert.equal(exportCheck.findings.some((f) => f.file === 'src/home-shell.mjs'), false);

  // Inner 方块长沙/ root must resolve to the same project.
  const innerRes = runAuditor(['--repo', GAME_ROOT]);
  assert.equal(innerRes.status, 0, innerRes.stderr);
  const innerReport = parseReport(innerRes);
  assert.equal(innerReport.project_root, report.project_root);
  assert.deepEqual(innerReport.summary.by_check, report.summary.by_check);

  // --strict escalates all four failing checks to fail and exits 1.
  const strictRes = runAuditor(['--repo', REPO_ROOT, '--strict']);
  assert.equal(strictRes.status, 1);
  const strictReport = parseReport(strictRes);
  assertReportShape(strictReport);
  assert.equal(strictReport.strict, true);
  assert.equal(strictReport.status, 'fail');
  assert.equal(strictReport.summary.failed_checks, 4);
});

test('(b) clean synthetic fixture passes every check and exits 0 in default and strict mode', (t) => {
  const root = createCleanFixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const res = runAuditor(['--repo', root]);
  assert.equal(res.status, 0, `stderr=${res.stderr}`);
  const report = parseReport(res);
  assertReportShape(report);
  assert.equal(report.status, 'pass');
  assert.equal(report.summary.total_findings, 0);
  assert.equal(report.summary.passed_checks, 4);
  for (const name of CHECK_NAMES) {
    assert.equal(report.checks[name].status, 'pass', name);
    assert.deepEqual(report.checks[name].findings, [], name);
  }
  const css = report.checks.dead_css_data_attrs;
  assert.equal(css.summary.css_data_attrs_total, 2);
  assert.deepEqual(css.findings, []);
  assert.ok(css.wired_attrs.some((w) => w.attr === 'data-ready'));
  assert.ok(css.wired_attrs.some((w) => w.attr === 'data-mode'));
  assert.equal(report.checks.duplicate_audio_contexts.summary.allowed_sites_in_main, 1);
  assert.equal(report.checks.unprotected_tick_loop.evidence.has_top_level_catch, true);
  assert.equal(report.checks.unreferenced_src_exports.summary.exports_scanned, 3);

  const strictRes = runAuditor(['--repo', root, '--strict']);
  assert.equal(strictRes.status, 0, `stderr=${strictRes.stderr}`);
  const strictReport = parseReport(strictRes);
  assert.equal(strictReport.status, 'pass');
  assert.equal(strictReport.summary.total_findings, 0);

  // Inner root also works and produces the same clean verdict.
  const innerRes = runAuditor(['--repo', path.join(root, '方块长沙'), '--strict']);
  assert.equal(innerRes.status, 0, innerRes.stderr);
  assert.equal(parseReport(innerRes).status, 'pass');
});

test('(c) faulty synthetic fixture pinpoints all four defect classes with zero false positives', (t) => {
  const root = createFaultyFixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const jsonOut = path.join(root, 'out', 'faulty.json');

  const strictRes = runAuditor(['--repo', root, '--strict', '--json-out', jsonOut]);
  assert.equal(strictRes.status, 1, `stderr=${strictRes.stderr}`);
  const report = parseReport(strictRes);
  assertReportShape(report);
  assert.equal(report.status, 'fail');
  assert.equal(report.summary.failed_checks, 4);
  assert.equal(report.summary.passed_checks, 0);
  assert.equal(report.summary.total_findings, 6);
  assertNoBom(fs.readFileSync(jsonOut), 'faulty report');
  assert.deepEqual(JSON.parse(fs.readFileSync(jsonOut, 'utf8')), report);

  // 1) Exactly the never-written CSS attr; wired, dynamic-map, ignored and
  //    comment-only attrs must not be flagged.
  const css = report.checks.dead_css_data_attrs;
  assert.deepEqual(
    css.findings.map((f) => ({ attr: f.attr, file: f.file })),
    [{ attr: 'data-never-written', file: 'styles.css' }]
  );
  assert.equal(css.findings[0].line, 2);
  assert.ok(css.findings[0].snippet.includes('[data-never-written="1"]'));
  assert.deepEqual(
    css.wired_attrs.map((w) => w.attr).sort(),
    ['data-camel-wired', 'data-wired-ok']
  );

  // 2) Only the aliased AudioContext in street-toys.mjs; city-audio.mjs and
  //    plain HTMLAudioElement (new Audio()) are not flagged.
  const audio = report.checks.duplicate_audio_contexts;
  assert.equal(audio.count, 1);
  assert.equal(audio.findings[0].file, 'src/street-toys.mjs');
  assert.equal(audio.findings[0].kind, 'alias');
  assert.equal(audio.findings[0].alias, 'Audio');
  assert.ok(audio.findings[0].snippet.includes('new Audio()'));
  assert.equal(audio.findings.some((f) => f.file === 'src/city-audio.mjs'), false);
  assert.equal(audio.findings.some((f) => f.file === 'src/music.mjs'), false);
  assert.equal(audio.allowed_main_module_sites.length, 1);

  // 3) app.mjs tick() try/finally without catch.
  const tick = report.checks.unprotected_tick_loop;
  assert.equal(tick.count, 1);
  assert.equal(tick.findings[0].file, 'src/app.mjs');
  assert.equal(tick.findings[0].rule, 'unprotected_tick_loop');
  assert.equal(tick.findings[0].has_try, true);
  assert.equal(tick.findings[0].has_finally, true);
  assert.equal(tick.evidence.has_top_level_catch, false);

  // 4) Only orphan exports (including comma-separated declarators); used
  //    cross-module exports and entry files are not flagged.
  const exportsCheck = report.checks.unreferenced_src_exports;
  assert.deepEqual(
    exportsCheck.findings.map((f) => `${f.module}:${f.name}`).sort(),
    [
      'src/orphans.mjs:ORPHAN_FLAG',
      'src/orphans.mjs:ORPHAN_SECOND',
      'src/orphans.mjs:orphanFeature',
    ]
  );
  assert.equal(exportsCheck.by_module['src/orphans.mjs'].count, 3);
  assert.deepEqual(Object.keys(exportsCheck.by_module), ['src/orphans.mjs']);
  assert.equal(exportsCheck.summary.exports_scanned, 6);

  // Default (non-strict) mode reports the same findings but stays advisory.
  const advisoryRes = runAuditor(['--repo', root]);
  assert.equal(advisoryRes.status, 0, advisoryRes.stderr);
  const advisory = parseReport(advisoryRes);
  assert.equal(advisory.status, 'warn');
  assert.equal(advisory.summary.warn_checks, 4);
  assert.equal(advisory.summary.total_findings, 6);
});

test('(d) audit CLI is strictly read-only on fixtures and on the real repository', (t) => {
  const fixture = createFaultyFixture();
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));

  const beforeFixture = snapshotTree(fixture);
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-deadwires-ro-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));

  const fixtureRes = runAuditor([
    '--repo',
    fixture,
    '--strict',
    '--json-out',
    path.join(outDir, 'fixture.json'),
  ]);
  assert.equal(fixtureRes.status, 1);
  assert.deepEqual(snapshotTree(fixture), beforeFixture, 'fixture tree must be unchanged');

  // Real repository: no file in src/, styles.css, index.html or scripts/ops may be
  // created, removed or modified, and Python must not drop __pycache__ artifacts.
  const realTargets = [
    path.join(GAME_ROOT, 'styles.css'),
    path.join(GAME_ROOT, 'index.html'),
    path.join(GAME_ROOT, 'src'),
    path.join(GAME_ROOT, 'scripts', 'ops'),
  ];
  const realSnapshot = () => {
    const snap = {};
    for (const target of realTargets) {
      if (fs.statSync(target).isDirectory()) {
        snap[target] = snapshotTree(target);
      } else {
        const buf = fs.readFileSync(target);
        snap[target] = {
          size: buf.length,
          sha256: crypto.createHash('sha256').update(buf).digest('hex'),
          mtimeMs: fs.statSync(target).mtimeMs,
        };
      }
    }
    return snap;
  };
  const beforeReal = realSnapshot();
  const realRes = runAuditor(['--repo', REPO_ROOT, '--json-out', path.join(outDir, 'real.json')]);
  assert.equal(realRes.status, 0, realRes.stderr);
  const afterReal = realSnapshot();
  assert.deepEqual(afterReal, beforeReal, 'real repository scanned paths must be unchanged');
  assert.equal(
    fs.existsSync(path.join(GAME_ROOT, 'scripts', 'ops', '__pycache__')),
    false,
    'python -B must not create __pycache__'
  );

  // Invalid repository path fails cleanly with exit code 2 and structured stderr.
  const missing = path.join(outDir, 'does-not-exist');
  const badRes = runAuditor(['--repo', missing]);
  assert.equal(badRes.status, 2);
  const err = JSON.parse(badRes.stderr);
  assert.equal(err.status, 'error');
  assert.equal(typeof err.error, 'string');
});
