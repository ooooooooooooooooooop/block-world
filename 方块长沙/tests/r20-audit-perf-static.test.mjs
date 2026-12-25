import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolvePython } from './helpers/python.mjs';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = resolve(TEST_DIR, '..');
const REPO_ROOT = resolve(PROJECT_DIR, '..');
const SCRIPT = resolve(PROJECT_DIR, 'scripts/ops/r20-audit-perf-static.py');

function runAudit(python, args, { cwd = PROJECT_DIR } = {}) {
  return spawnSync(python, ['-B', SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
  });
}

function parseReport(result) {
  assert.notEqual(result.stdout.charCodeAt(0), 0xFEFF, 'stdout JSON must not start with a UTF-8 BOM');
  assert.doesNotThrow(() => JSON.parse(result.stdout), `stdout must be valid JSON; stderr=${result.stderr}`);
  return JSON.parse(result.stdout);
}

function assertReportShape(report) {
  for (const key of ['schema_version', 'duration_ms', 'summary', 'status', 'checks', 'applicability', 'invalidation_conditions']) {
    assert.ok(Object.hasOwn(report, key), `report missing key: ${key}`);
  }
  assert.equal(report.schema_version, '1.0');
  assert.equal(typeof report.duration_ms, 'number');
  assert.ok(report.duration_ms >= 0);
  assert.ok(['pass', 'warn', 'fail'].includes(report.status));
  assert.ok(Array.isArray(report.applicability) && report.applicability.length > 0);
  assert.ok(Array.isArray(report.invalidation_conditions) && report.invalidation_conditions.length > 0);
  assert.deepEqual(Object.keys(report.checks).sort(), [
    'dom_write_then_rect_reflow',
    'frustum_culled_false_ratchet',
    'hud_json_stringify_dirty_check',
    'innerhtml_concat_churn',
  ]);
}

function makeFixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'r20-perf-static-'));
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, ...rel.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  return root;
}

function snapshotTree(root) {
  const entries = [];
  const walk = dir => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const info = statSync(full);
      if (info.isDirectory()) {
        entries.push({ rel: full, kind: 'dir' });
        walk(full);
      } else {
        entries.push({
          rel: full,
          kind: 'file',
          size: info.size,
          mtimeMs: info.mtimeMs,
          sha256: createHash('sha256').update(readFileSync(full)).digest('hex'),
        });
      }
    }
  };
  walk(root);
  return entries;
}

function lineNumberContaining(source, needle) {
  const index = source.split('\n').findIndex(line => line.includes(needle));
  assert.ok(index >= 0, `fixture source must contain: ${needle}`);
  return index + 1;
}

const CLEAN_APP = `export function measure(el) {
  const rect = el.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}
`;

const CLEAN_RENDER = `// mesh.frustumCulled = false; 注释里的伪站点不应计入
/* mesh.frustumCulled = false; el.innerHTML += '<p>fake</p>'; */
const doc = "mesh.frustumCulled = false; el.innerHTML += 'fake';";
const tpl = \`mesh.frustumCulled = false; el.innerHTML += 'fake'; \${'ok'}\`;
const re = /\\.frustumCulled\\s*=\\s*false|innerHTML\\s*\\+=/;
export function setup(a, b) {
  a.frustumCulled = false;
  b.frustumCulled = false;
  return { doc, tpl, re };
}
`;

const CLEAN_HUD = `export function paint(el, data) {
  el.textContent = 'ready';
  const key = JSON.stringify(data);
  localStorage.setItem('hud', JSON.stringify(data));
  return key;
}

export function measureLater(el) {
  return el.getBoundingClientRect();
}
`;

const FAULT_RENDER = `export function mark(list) {
  list[0].frustumCulled = false;
  list[1].frustumCulled = false;
  list[2].frustumCulled = false;
  // list[3].frustumCulled = false;
  /* list[4].frustumCulled = false; */
  const s = "list[5].frustumCulled = false;";
  return s;
}
`;

const FAULT_WIDGET = `export function append(el) {
  el.innerHTML += '<p>row</p>';
  // el.innerHTML += 'comment';
  /* el.innerHTML += 'block-comment'; */
  const s = "el.innerHTML += 'string'";
  return s;
}
`;

const FAULT_HUD = `const label = 'JSON.stringify(x)';
// JSON.stringify([state.x]);
let lastFrameKey = '';
export function updateHud(bar, actionsEl, data) {
  const frameKey = JSON.stringify([data.x, data.z]);
  if (frameKey === lastFrameKey) return;
  lastFrameKey = frameKey;
  localStorage.setItem('hud-state', JSON.stringify(data));
  actionsEl.replaceChildren(...data.items);
  const height = bar.getBoundingClientRect?.().height;
  return height;
}
export function measureOnly(el) {
  return el.getBoundingClientRect().width;
}
`;

test('(a) 真实仓库只读扫描：棘轮实测 <= 50 且 3 类热点清零（v0.7.1）', t => {
  const python = resolvePython(t);
  const result = runAudit(python, ['--repo', REPO_ROOT]);
  assert.equal(result.status, 0, `expected exit 0; stderr=${result.stderr}`);
  const report = parseReport(result);
  assertReportShape(report);
  assert.equal(report.status, 'pass');
  assert.equal(report.strict, false);

  const frustum = report.checks.frustum_culled_false_ratchet;
  assert.equal(frustum.status, 'pass');
  assert.equal(frustum.budget, 50);
  assert.equal(frustum.exceeded, false);
  assert.ok(frustum.total_sites > 0, 'real repo should contain frustumCulled = false sites');
  assert.ok(frustum.total_sites <= 50, `frustum sites ${frustum.total_sites} must be <= 50`);
  assert.ok(frustum.file_count >= 1);
  assert.equal(frustum.file_count, frustum.files.length);
  assert.equal(frustum.files.reduce((sum, item) => sum + item.sites, 0), frustum.total_sites);
  assert.ok(frustum.files.every(item => item.file.startsWith('方块长沙/src/') && item.file.endsWith('.mjs')));
  assert.equal(report.summary.frustum_culled_false_sites, frustum.total_sites);
  assert.equal(report.summary.frustum_culled_false_files, frustum.file_count);

  const inner = report.checks.innerhtml_concat_churn;
  assert.equal(inner.status, 'pass');
  assert.equal(inner.count, 0);
  assert.equal(inner.count, inner.hotspots.length);

  const jsonCheck = report.checks.hud_json_stringify_dirty_check;
  assert.equal(jsonCheck.status, 'pass');
  assert.equal(jsonCheck.count, 0);
  assert.equal(jsonCheck.count, jsonCheck.hotspots.length);

  const reflow = report.checks.dom_write_then_rect_reflow;
  assert.equal(reflow.status, 'pass');
  assert.equal(reflow.count, 0);
  assert.equal(reflow.count, reflow.hotspots.length);

  assert.equal(report.summary.hotspot_count, 0);
  assert.deepEqual(report.summary.warned_checks, []);
  assert.deepEqual(report.summary.failed_checks, []);
});

test('(b) 干净合成夹具：四类检查全部通过（默认与 --strict 均 exit 0）', t => {
  const python = resolvePython(t);
  const root = makeFixture({
    '方块长沙/src/app.mjs': CLEAN_APP,
    '方块长沙/src/render.mjs': CLEAN_RENDER,
    '方块长沙/src/game-hud.mjs': CLEAN_HUD,
  });
  try {
    for (const extra of [[], ['--strict']]) {
      const result = runAudit(python, ['--repo', root, ...extra]);
      assert.equal(result.status, 0, `clean fixture must exit 0; stderr=${result.stderr}`);
      const report = parseReport(result);
      assertReportShape(report);
      assert.equal(report.status, 'pass');
      assert.equal(report.strict, extra.includes('--strict'));
      assert.deepEqual(report.summary.failed_checks, []);
      assert.deepEqual(report.summary.warned_checks, []);
      assert.equal(report.summary.hotspot_count, 0);

      const frustum = report.checks.frustum_culled_false_ratchet;
      assert.equal(frustum.status, 'pass');
      assert.equal(frustum.total_sites, 2, 'only real code assignments count; comments/strings/templates/regex excluded');
      assert.equal(frustum.file_count, 1);
      assert.equal(frustum.files[0].file, '方块长沙/src/render.mjs');

      for (const name of ['innerhtml_concat_churn', 'hud_json_stringify_dirty_check', 'dom_write_then_rect_reflow']) {
        assert.equal(report.checks[name].status, 'pass', `${name} should pass on clean fixture`);
        assert.equal(report.checks[name].count, 0, `${name} should have zero hotspots on clean fixture`);
        assert.deepEqual(report.checks[name].hotspots, []);
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('(c) 故障合成夹具：超棘轮 + 3 类热点精准检出且零误报', t => {
  const python = resolvePython(t);
  const root = makeFixture({
    '方块长沙/src/render.mjs': FAULT_RENDER,
    '方块长沙/src/widget.mjs': FAULT_WIDGET,
    '方块长沙/src/game-hud.mjs': FAULT_HUD,
  });
  try {
    const renderLine = lineNumberContaining(FAULT_RENDER, 'list[2].frustumCulled');
    const widgetLine = lineNumberContaining(FAULT_WIDGET, "el.innerHTML += '<p>row</p>'");
    const jsonLine = lineNumberContaining(FAULT_HUD, 'const frameKey = JSON.stringify');
    const rectLine = lineNumberContaining(FAULT_HUD, 'bar.getBoundingClientRect?.()');
    const replaceLine = lineNumberContaining(FAULT_HUD, 'actionsEl.replaceChildren(');

    // 1) 默认棘轮 + 收紧预算：超棘轮判 FAIL，退出码 1；存量热点仍为 warn
    const failing = runAudit(python, ['--repo', root, '--max-frustum-false', '2']);
    assert.equal(failing.status, 1, `exceeding budget must exit 1; stderr=${failing.stderr}`);
    const failReport = parseReport(failing);
    assertReportShape(failReport);
    assert.equal(failReport.status, 'fail');
    assert.equal(failReport.summary.frustum_culled_false_budget, 2);
    assert.deepEqual(failReport.summary.failed_checks, ['frustum_culled_false_ratchet']);

    const frustum = failReport.checks.frustum_culled_false_ratchet;
    assert.equal(frustum.status, 'fail');
    assert.equal(frustum.total_sites, 3, 'comments and strings must not be counted');
    assert.equal(frustum.file_count, 1);
    assert.equal(frustum.exceeded, true);
    assert.equal(frustum.over_by, 1);
    assert.deepEqual(frustum.files[0].lines, [renderLine - 2, renderLine - 1, renderLine]);

    const inner = failReport.checks.innerhtml_concat_churn;
    assert.equal(inner.status, 'warn');
    assert.equal(inner.count, 1, 'only the real .innerHTML += site counts');
    assert.deepEqual(inner.hotspots.map(item => [item.file, item.line]), [['方块长沙/src/widget.mjs', widgetLine]]);
    assert.ok(inner.hotspots[0].snippet.includes("innerHTML += '<p>row</p>'"));

    const jsonCheck = failReport.checks.hud_json_stringify_dirty_check;
    assert.equal(jsonCheck.status, 'warn');
    assert.equal(jsonCheck.count, 1, 'setItem serialization must be excluded; only dirty-check frameKey counts');
    assert.equal(jsonCheck.stringify_calls_seen, 2);
    assert.equal(jsonCheck.excluded_non_dirty_sinks, 1);
    assert.deepEqual(jsonCheck.hotspots.map(item => [item.file, item.line]), [['方块长沙/src/game-hud.mjs', jsonLine]]);
    assert.ok(jsonCheck.hotspots[0].snippet.includes('frameKey = JSON.stringify') || jsonCheck.hotspots[0].snippet.includes('frameKey=JSON.stringify'));

    const reflow = failReport.checks.dom_write_then_rect_reflow;
    assert.equal(reflow.status, 'warn');
    assert.equal(reflow.count, 1, 'only write-then-read in the same function counts; measureOnly must not be flagged');
    assert.equal(reflow.hotspots[0].file, '方块长沙/src/game-hud.mjs');
    assert.equal(reflow.hotspots[0].line, rectLine);
    assert.equal(reflow.hotspots[0].preceding_write.line, replaceLine);
    assert.equal(reflow.hotspots[0].preceding_write.op, 'replaceChildren(');
    assert.equal(reflow.hotspots[0].preceding_write.line_distance, rectLine - replaceLine);

    // 2) 棘轮上限内（默认 50）：热点仅 warn，退出码 0
    const ratchet = runAudit(python, ['--repo', root]);
    assert.equal(ratchet.status, 0, `within default budget with hotspots must exit 0; stderr=${ratchet.stderr}`);
    const ratchetReport = parseReport(ratchet);
    assert.equal(ratchetReport.status, 'warn');
    assert.equal(ratchetReport.checks.frustum_culled_false_ratchet.status, 'pass');
    assert.equal(ratchetReport.checks.frustum_culled_false_ratchet.budget, 50);
    assert.deepEqual(ratchetReport.summary.warned_checks.sort(), [
      'dom_write_then_rect_reflow', 'hud_json_stringify_dirty_check', 'innerhtml_concat_churn',
    ]);

    // 3) --strict：任意热点与超棘轮均判 FAIL，退出码 1
    const strict = runAudit(python, ['--repo', root, '--max-frustum-false', '10', '--strict']);
    assert.equal(strict.status, 1, `--strict with hotspots must exit 1; stderr=${strict.stderr}`);
    const strictReport = parseReport(strict);
    assert.equal(strictReport.status, 'fail');
    assert.equal(strictReport.strict, true);
    assert.equal(strictReport.checks.frustum_culled_false_ratchet.status, 'pass');
    for (const name of ['innerhtml_concat_churn', 'hud_json_stringify_dirty_check', 'dom_write_then_rect_reflow']) {
      assert.equal(strictReport.checks[name].status, 'fail', `${name} must be fail in strict mode`);
      assert.equal(strictReport.checks[name].count, 1);
    }
    assert.deepEqual(strictReport.summary.failed_checks.sort(), [
      'dom_write_then_rect_reflow', 'hud_json_stringify_dirty_check', 'innerhtml_concat_churn',
    ]);

    // 4) --json-out：写入 UTF-8 无 BOM 的结构化 JSON
    const outPath = join(root, 'report-out.json');
    const written = runAudit(python, ['--repo', root, '--json-out', outPath]);
    assert.equal(written.status, 0, `stderr=${written.stderr}`);
    const bytes = readFileSync(outPath);
    assert.notDeepEqual([...bytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF], '--json-out file must not have BOM');
    const fromFile = JSON.parse(bytes.toString('utf8'));
    assert.equal(fromFile.schema_version, '1.0');
    assert.equal(fromFile.status, 'warn');
    assert.equal(fromFile.checks.innerhtml_concat_churn.count, 1);

    // 5) 非法路径 / 参数：退出码 2
    const missingRepo = join(root, 'does-not-exist');
    const badRepo = runAudit(python, ['--repo', missingRepo]);
    assert.equal(badRepo.status, 2, 'nonexistent repo path must exit 2');
    assert.equal(badRepo.stdout, '');
    assert.equal(JSON.parse(badRepo.stderr).status, 'error');

    const noSrc = join(root, 'no-src');
    mkdirSync(noSrc, { recursive: true });
    const badProject = runAudit(python, ['--repo', noSrc]);
    assert.equal(badProject.status, 2, 'repo without src must exit 2');

    const badBudget = runAudit(python, ['--repo', root, '--max-frustum-false', '-1']);
    assert.equal(badBudget.status, 2, 'negative budget must exit 2');

    const badOut = runAudit(python, ['--repo', root, '--json-out', join(root, 'missing-dir', 'out.json')]);
    assert.equal(badOut.status, 2, '--json-out in missing parent must exit 2');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('(d) 只读零副作用：扫描前后夹具与仓库文件树无任何变化', t => {
  const python = resolvePython(t);
  const root = makeFixture({
    '方块长沙/src/app.mjs': CLEAN_APP,
    '方块长沙/src/render.mjs': CLEAN_RENDER,
    '方块长沙/src/game-hud.mjs': CLEAN_HUD,
    '方块长沙/src/widget.mjs': FAULT_WIDGET,
  });
  const scriptOpsDir = join(PROJECT_DIR, 'scripts/ops');
  try {
    const fixtureBefore = JSON.stringify(snapshotTree(root));
    const opsBefore = JSON.stringify(snapshotTree(scriptOpsDir));
    for (let i = 0; i < 2; i++) {
      const result = runAudit(python, ['--repo', root]);
      assert.equal(result.status, 0, `stderr=${result.stderr}`);
      assert.ok(!existsSync(join(scriptOpsDir, '__pycache__')), 'running with -B must not create __pycache__');
    }
    assert.equal(JSON.stringify(snapshotTree(root)), fixtureBefore, 'fixture tree must be unchanged after scans');
    assert.equal(JSON.stringify(snapshotTree(scriptOpsDir)), opsBefore, 'scripts/ops must be unchanged after scans');

    // 真实仓库只读扫描：src 与 scripts/ops 的文件列表、大小与 mtime 保持不变
    const srcDir = join(PROJECT_DIR, 'src');
    const treeMeta = dir => {
      const out = [];
      const walk = current => {
        for (const name of readdirSync(current).sort()) {
          const full = join(current, name);
          const info = statSync(full);
          if (info.isDirectory()) walk(full);
          else out.push([full, info.size, info.mtimeMs]);
        }
      };
      walk(dir);
      return JSON.stringify(out);
    };
    const srcBefore = treeMeta(srcDir);
    const opsBeforeReal = treeMeta(scriptOpsDir);
    const real = runAudit(python, ['--repo', REPO_ROOT]);
    assert.equal(real.status, 0, `stderr=${real.stderr}`);
    assert.equal(treeMeta(srcDir), srcBefore, 'real src tree must be unchanged after read-only scan');
    assert.equal(treeMeta(scriptOpsDir), opsBeforeReal, 'scripts/ops must be unchanged after real scan');
    assert.ok(!existsSync(join(scriptOpsDir, '__pycache__')), 'real scan must not create __pycache__');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
