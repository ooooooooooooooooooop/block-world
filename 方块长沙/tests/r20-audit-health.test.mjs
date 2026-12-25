import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PROJECT_ROOT = resolve(__dirname, '..');
const SCRIPT_PATH = join(PROJECT_ROOT, 'scripts', 'ops', 'r20-audit-health.py');

function runAuditor(args) {
  return spawnSync('python', ['-B', SCRIPT_PATH, ...args], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
  });
}

function writeText(filePath, content, { bom = false } = {}) {
  mkdirSync(resolve(filePath, '..'), { recursive: true });
  const body = Buffer.from(content, 'utf8');
  const out = bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
  writeFileSync(filePath, out);
}

test('r20-audit-health detects all 5 defect classes without false positives and writes BOM-free JSON', () => {
  const repoRoot = mkdtempSync(join(tmpdir(), 'r20-audit-health-'));
  try {
    const srcDir = join(repoRoot, '方块长沙', 'src');
    const testsDir = join(repoRoot, '方块长沙', 'tests');
    const docsDir = join(repoRoot, '研究资料', 'docs');
    const jsonOut = join(repoRoot, 'out', 'health.json');

    // 1. Dead modules: app.mjs (entry) imports all active modules; orphan.mjs is only in a comment & test
    writeText(
      join(srcDir, 'app.mjs'),
      [
        "import { ok } from './used.mjs';",
        "import './bad-raf.mjs';",
        "import './comment-raf.mjs';",
        "import './app-map.mjs';",
        "import './bad-pointer.mjs';",
        "import './good-pointer.mjs';",
        "import './i18n-en.mjs';",
        "import './bad-light.mjs';",
        "import './ok-light.mjs';",
        "import './bom-src.mjs';",
        '// orphan.mjs is mentioned only in a comment',
        'requestAnimationFrame(() => ok());',
      ].join('\n'),
    );
    writeText(join(srcDir, 'main.mjs'), 'export const boot = true;\n');
    writeText(join(srcDir, 'sw.js'), 'self.addEventListener("fetch", () => {});\n');
    writeText(join(srcDir, 'used.mjs'), 'export function ok() { return 1; }\n');
    writeText(join(srcDir, 'orphan.mjs'), 'export const dead = 1;\n');
    writeText(join(testsDir, 'orphan.test.mjs'), "import { dead } from '../src/orphan.mjs';\n");

    // 2. Unregistered rAF: bad-raf.mjs hits; comment-raf.mjs & allowlisted app-map.mjs do not
    writeText(
      join(srcDir, 'bad-raf.mjs'),
      [
        'export function start(fn) {',
        '  return requestAnimationFrame(fn);',
        '}',
      ].join('\n'),
    );
    writeText(
      join(srcDir, 'comment-raf.mjs'),
      [
        '// requestAnimationFrame(tick);',
        'const label = "requestAnimationFrame";',
        'const re = /[//]/;',
        'export { label, re };',
      ].join('\n'),
    );
    writeText(
      join(srcDir, 'app-map.mjs'),
      "if(!ui.mapFrame&&!ui.appSuspended&&!document.hidden&&visible('map-panel'))ui.mapFrame=requestAnimationFrame(()=>{\n});\n",
    );

    // 3. Bare setPointerCapture: bad-pointer.mjs (bare + callback inside try) vs good-pointer.mjs (sync try + comment)
    writeText(
      join(srcDir, 'bad-pointer.mjs'),
      [
        'export function attach(el, e) {',
        '  el.setPointerCapture(e.pointerId);',
        '  try {',
        '    el.onpointerdown = (ev) => { el.setPointerCapture?.(ev.pointerId); };',
        '  } catch {}',
        '}',
      ].join('\n'),
    );
    writeText(
      join(srcDir, 'good-pointer.mjs'),
      [
        'export function safeAttach(el, e) {',
        '  // el.setPointerCapture(e.pointerId);',
        '  try {',
        '    el.setPointerCapture(e.pointerId);',
        '  } catch {}',
        '}',
      ].join('\n'),
    );

    // 4. i18n-en.mjs CJK leak: value with CJK hits; CJK key + English value & comment do not
    writeText(
      join(srcDir, 'i18n-en.mjs'),
      [
        '// 中文注释不误报',
        'export const EN = Object.freeze({',
        '  "你好": "Hello",',
        '  "00:30 · 五一广场": "00:30 · Wuyi Square",',
        '  "欢迎": "Welcome 欢迎",',
        '});',
      ].join('\n'),
    );

    // 5. Redline: PointLight constructor + UTF-8 BOM in src/ and 研究资料/docs/
    writeText(
      join(srcDir, 'bad-light.mjs'),
      [
        'export function mkLight(THREE) {',
        '  return new THREE.PointLight(0xffffff, 1);',
        '}',
      ].join('\n'),
    );
    writeText(
      join(srcDir, 'ok-light.mjs'),
      [
        '// new THREE.PointLight(0xffffff, 1)',
        'export const kind = "PointLight";',
      ].join('\n'),
    );
    writeText(join(srcDir, 'bom-src.mjs'), 'export const bom = true;\n', { bom: true });
    writeText(join(docsDir, 'bom-doc.md'), '# BOM doc\n', { bom: true });
    writeText(join(docsDir, 'clean-doc.md'), '# Clean doc\n', { bom: false });

    const res = runAuditor(['--repo', repoRoot, '--json-out', jsonOut]);
    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}: ${res.stderr}`);

    // Verify UTF-8 without BOM on --json-out
    const rawBytes = readFileSync(jsonOut);
    assert.notEqual(
      rawBytes.subarray(0, 3).toString('hex'),
      'efbbbf',
      'JSON output must not contain UTF-8 BOM',
    );

    const report = JSON.parse(rawBytes.toString('utf8'));
    assert.equal(report.tool, 'r20-audit-health');
    assert.ok(report.applicability && typeof report.applicability === 'object');
    assert.ok(Array.isArray(report.invalidation_conditions) && report.invalidation_conditions.length > 0);
    assert.ok(typeof report.elapsed_ms === 'number' && report.elapsed_ms >= 0);

    // Verify dead_modules
    assert.equal(report.summary.dead_modules, 1);
    assert.deepEqual(
      report.checks.dead_modules.hits.map((h) => h.file),
      ['方块长沙/src/orphan.mjs'],
    );
    assert.equal(report.checks.dead_modules.hits[0].referenced_in_tests, true);

    // Verify unregistered_raf
    assert.equal(report.summary.unregistered_raf, 1);
    assert.equal(report.checks.unregistered_raf.hits[0].file, '方块长沙/src/bad-raf.mjs');
    assert.equal(report.checks.unregistered_raf.hits[0].line, 2);

    // Verify bare_set_pointer_capture
    assert.equal(report.summary.bare_set_pointer_capture, 2);
    assert.deepEqual(
      report.checks.bare_set_pointer_capture.hits.map((h) => [h.file, h.line]),
      [
        ['方块长沙/src/bad-pointer.mjs', 2],
        ['方块长沙/src/bad-pointer.mjs', 4],
      ],
    );

    // Verify i18n_en_cjk_leaks
    assert.equal(report.summary.i18n_en_cjk_leaks, 1);
    assert.equal(report.checks.i18n_en_cjk_leaks.hits[0].file, '方块长沙/src/i18n-en.mjs');
    assert.equal(report.checks.i18n_en_cjk_leaks.hits[0].line, 5);

    // Verify redline_baseline (PointLight + BOM)
    assert.equal(report.summary.point_lights, 1);
    assert.equal(report.checks.redline_baseline.point_lights.hits[0].file, '方块长沙/src/bad-light.mjs');
    assert.equal(report.checks.redline_baseline.point_lights.hits[0].line, 2);

    assert.equal(report.summary.utf8_bom_files, 2);
    assert.deepEqual(
      report.checks.redline_baseline.utf8_bom.hits.map((h) => h.file).sort(),
      ['方块长沙/src/bom-src.mjs', '研究资料/docs/bom-doc.md'],
    );
  } finally {
    rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('r20-audit-health returns non-zero exit code on invalid --repo path', () => {
  const missingRepo = join(tmpdir(), `r20-missing-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const resMissing = runAuditor(['--repo', missingRepo]);
  assert.notEqual(resMissing.status, 0);
  assert.match(resMissing.stderr, /Invalid --repo path/);

  const emptyDir = mkdtempSync(join(tmpdir(), 'r20-empty-'));
  try {
    const resEmpty = runAuditor(['--repo', emptyDir]);
    assert.notEqual(resEmpty.status, 0);
    assert.match(resEmpty.stderr, /Invalid --repo path/);
  } finally {
    rmSync(emptyDir, { recursive: true, force: true });
  }
});
