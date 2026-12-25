import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT_PATH = resolve('scripts/ops/r20-audit-tests.py');
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

function runAuditor(args) {
  try {
    const stdout = execFileSync('python', ['-B', SCRIPT_PATH, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout ? String(err.stdout) : '',
      stderr: err.stderr ? String(err.stderr) : '',
    };
  }
}

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'r20-audit-tests-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('detects orphan browser scripts, fragile fixtures, BOM, and empty files in isolated fixture', () => {
  withTempDir((root) => {
    const scriptsDir = join(root, 'scripts');
    const testsDir = join(root, 'tests');
    const outPath = join(root, 'out', 'report.json');
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(testsDir, { recursive: true });

    // Registered vs orphan browser scripts
    writeFileSync(
      join(scriptsDir, 'run-browser-tests.mjs'),
      `const SUITES = [\n  'tests/browser-ok.mjs',\n  // 'tests/browser-commented.mjs',\n];\n`,
      'utf8',
    );
    writeFileSync(join(testsDir, 'browser-ok.mjs'), 'console.log("ok");\n', 'utf8');
    writeFileSync(join(testsDir, 'browser-orphan.mjs'), 'console.log("orphan");\n', 'utf8');
    writeFileSync(join(scriptsDir, 'browser-script-orphan.mjs'), 'console.log("orphan2");\n', 'utf8');
    // Negative: unit test whose name starts with browser- must NOT be flagged as orphan browser script
    writeFileSync(
      join(testsDir, 'browser-crypto.test.mjs'),
      "import { test } from 'node:test';\ntest('ok', () => {});\n",
      'utf8',
    );

    // Fragile fixtures (positive)
    writeFileSync(
      join(testsDir, 'fragile-vm.test.mjs'),
      "import vm from 'node:vm';\nvm.runInNewContext('1+1', {});\n",
      'utf8',
    );
    writeFileSync(
      join(testsDir, 'fragile-fn.test.mjs'),
      "const fn = new Function('a', 'return a + 1;');\n",
      'utf8',
    );
    writeFileSync(
      join(testsDir, 'fragile-dom.test.mjs'),
      "globalThis.document = { createElement: () => ({}) };\n",
      'utf8',
    );

    // Clean negative test (even mentions document.createElement call, not fake DOM)
    writeFileSync(
      join(testsDir, 'clean.test.mjs'),
      "import assert from 'node:assert/strict';\n// document.createElement('div')\nassert.equal(1, 1);\n",
      'utf8',
    );

    // File hygiene: BOM, empty, BOM+whitespace
    writeFileSync(
      join(testsDir, 'bom.test.mjs'),
      Buffer.concat([UTF8_BOM, Buffer.from("import assert from 'node:assert/strict';\n", 'utf8')]),
    );
    writeFileSync(join(testsDir, 'empty.test.mjs'), '   \n\t\n', 'utf8');
    writeFileSync(
      join(testsDir, 'bom-only.test.mjs'),
      Buffer.concat([UTF8_BOM, Buffer.from('  \n', 'utf8')]),
    );

    const res = runAuditor(['--repo', root, '--json-out', outPath]);
    assert.equal(res.status, 0, `expected exit 0, got ${res.status}: ${res.stderr}`);

    const rawOut = readFileSync(outPath);
    assert.equal(
      rawOut.subarray(0, 3).equals(UTF8_BOM),
      false,
      'JSON output file must be UTF-8 without BOM',
    );

    const report = JSON.parse(rawOut.toString('utf8'));
    assert.equal(typeof report.elapsed_ms, 'number');
    assert.ok(report.applicability && report.applicability.read_only === true);
    assert.ok(Array.isArray(report.invalidation_conditions) && report.invalidation_conditions.length > 0);

    // 1. Orphan browser scripts
    assert.deepEqual(report.orphan_browser_scripts.orphan_scripts, [
      'scripts/browser-script-orphan.mjs',
      'tests/browser-orphan.mjs',
    ]);
    assert.equal(report.summary.orphan_browser_scripts_count, 2);
    assert.equal(report.summary.registered_browser_suites_total, 1);

    // 2. Fragile fixtures
    assert.deepEqual(report.fragile_fixtures.vm_run_in_new_context_or_app_vm, ['tests/fragile-vm.test.mjs']);
    assert.deepEqual(report.fragile_fixtures.new_function_eval, ['tests/fragile-fn.test.mjs']);
    assert.deepEqual(report.fragile_fixtures.fake_dom, ['tests/fragile-dom.test.mjs']);
    assert.equal(report.summary.fragile_any_files_count, 3);

    // 3. File hygiene
    assert.deepEqual(report.file_hygiene.utf8_bom_files, [
      'tests/bom-only.test.mjs',
      'tests/bom.test.mjs',
    ]);
    assert.deepEqual(report.file_hygiene.empty_test_files, [
      'tests/bom-only.test.mjs',
      'tests/empty.test.mjs',
    ]);
  });
});

test('supports nested 方块长沙/ repo root layout', () => {
  withTempDir((outer) => {
    const inner = join(outer, '方块长沙');
    mkdirSync(join(inner, 'scripts'), { recursive: true });
    mkdirSync(join(inner, 'tests'), { recursive: true });
    writeFileSync(join(inner, 'scripts', 'run-browser-tests.mjs'), 'const SUITES = [];\n', 'utf8');
    writeFileSync(join(inner, 'tests', 'ok.test.mjs'), 'export const ok = true;\n', 'utf8');

    const res = runAuditor(['--repo', outer]);
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout);
    assert.equal(report.summary.unit_test_files_total, 1);
    assert.equal(report.summary.orphan_browser_scripts_count, 0);
  });
});

test('returns exit code 2 on non-existent or invalid repo paths', () => {
  withTempDir((emptyDir) => {
    const missing = join(emptyDir, 'does-not-exist');
    const resMissing = runAuditor(['--repo', missing]);
    assert.equal(resMissing.status, 2);

    const resInvalid = runAuditor(['--repo', emptyDir]);
    assert.equal(resInvalid.status, 2);
  });
});
