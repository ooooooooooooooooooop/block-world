import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolvePython } from './helpers/python.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ops', 'r20-audit-economy-ui.py');

function runAudit(t, args, { cwd = ROOT } = {}) {
  const python = resolvePython(t);
  if (!python) return null;
  const res = spawnSync(python, ['-B', SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
  });
  let data = null;
  if (res.stdout && res.stdout.trim()) {
    try { data = JSON.parse(res.stdout); } catch { data = null; }
  }
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '', error: res.error, data };
}

function mkdtemp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFiles(base, files) {
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(base, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');
  }
}

function lineOf(text, needle) {
  const index = text.indexOf(needle);
  assert.notEqual(index, -1, `fixture text missing needle: ${needle}`);
  return text.slice(0, index).split('\n').length;
}

function checkById(data, id) {
  const found = data.checks.find(check => check.id === id);
  assert.ok(found, `missing check ${id}`);
  return found;
}

function cleanFixtureFiles() {
  const catalog = `const product = (name, price, kind) => Object.freeze({ name, price, kind });
export const FISHING_ROD_RENTAL_SKU = 'rod-rental';
export const DEFAULT_FISHING_LOADOUT = Object.freeze({
  rodSku: 'basic-rod',
  baitSku: 'plain-bait',
});
const paidFishingRods = {
  [FISHING_ROD_RENTAL_SKU]: product('入门竿单次租用', 10, 'fishing-rod'),
};
const paidPlainBait = {
  'plain-bait-pack': product('普通鱼饵（20 份装）', 10, 'fishing-bait'),
};
export const FISHING_RODS = {
  'basic-rod': product('基础竿', 0, 'fishing-rod'),
  ...paidFishingRods,
};
export const FISHING_BAITS = {
  'plain-bait': product('普通饵', 0, 'fishing-bait'),
  ...paidPlainBait,
};
// 兼容备注：目录文件整体排除，字符串里的旧假价不应产生假阳性
export const legacyCompatNote = '旧价 ¥1.5 / 1.5元';
`;
  const core = `const PRODUCTS = {
  'basic-rod': { price: 0 },
  'plain-bait': { price: 0 },
};
const C = { INSUFFICIENT_STOCK: 'insufficient_stock', OK: 'ok' };
function checkFishingGear(state, rodSku, baitSku, requirePaidGear = false) {
  for (const sku of [rodSku, baitSku]) {
    if (PRODUCTS[sku].price === 0) {
      if (requirePaidGear) return C.INSUFFICIENT_STOCK;
      continue;
    }
    if ((state.inventory[sku] ?? 0) === 0) return C.INSUFFICIENT_STOCK;
  }
  return C.OK;
}
export function beginFishingCast(state, input) {
  const { rodSku = 'basic-rod', baitSku = 'plain-bait', requirePaidGear = false } = input ?? {};
  const code = checkFishingGear(state, rodSku, baitSku, requirePaidGear === true);
  return { ok: code === C.OK, code };
}
`;
  const app = `import { beginFishingCast } from './economy-core.mjs';
async function commitFishingAction(method, request = {}) {
  if (method === 'beginFishingCast') request = { ...request, requirePaidGear: true };
  if (method === 'selectFishingGear') request = { ...request };
  return beginFishingCast(null, request);
}
export function createWorld(options) {
  return { options };
}
createWorld({ onFishingAction: commitFishingAction, fishingRuleVersion: 2 });
`;
  const world = `export function submitFishingAction(onFishingAction, cast) {
  if (!onFishingAction) {
    return cast.loadout.rodSku === 'basic-rod' && cast.loadout.baitSku === 'plain-bait';
  }
  return onFishingAction('beginFishingCast', cast.loadout);
}
`;
  const economyUi = [
    "import { FISHING_RODS } from './economy-catalog.mjs';",
    '// 旧假价注释：¥1.5 与 1.5元 不应触发硬编码告警',
    'export function renderRodLabel(sku) {',
    '  const rod = FISHING_RODS[sku];',
    "  return rod ? rod.name + ' ¥' + rod.price : '';",
    '}',
    '',
  ].join('\n');
  const input = `export function bindPointer(canvas, button) {
  canvas.addEventListener('pointerdown', event => {
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (error) {
      console.warn('capture failed', error);
    }
  });
  canvas.addEventListener('pointerup', event => {
    try {
      if (canvas.hasPointerCapture?.(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore NotFoundError
    }
  });
  button.addEventListener('pointerdown', event => {
    try {
      button.setPointerCapture?.(event.pointerId);
      const nested = () => {
        try {
          canvas.releasePointerCapture(event.pointerId);
        } catch (error) {
          console.warn(error);
        }
      };
      nested();
      const templateTrap = \`\${String(canvas.setPointerCapture(event.pointerId))}\`;
      return templateTrap;
    } catch (error) {
      console.warn(error);
      return null;
    }
  });
  // comment trap: canvas.setPointerCapture(1) and canvas.releasePointerCapture(1)
  const stringTrap = '.setPointerCapture( and .releasePointerCapture(';
  return stringTrap;
}
`;
  const styles = `#topbar { width: 300px; }
#target-bearing { position: fixed; top: 59px; left: 50%; }
#route-card { position: fixed; left: 18px; bottom: 91px; width: 286px; }
@media (max-width: 700px) {
  #target-bearing { top: 70px; left: auto; right: 10px; max-width: 150px; }
  #route-card {
    left: max(10px, env(safe-area-inset-left, 0px));
    right: max(10px, env(safe-area-inset-right, 0px));
    bottom: calc(env(safe-area-inset-bottom, 0px) + 62px);
    width: auto;
    top: auto;
  }
  #hud-currency-rate { right: 8px; top: 70px; max-width: calc(100vw - 20px); }
}
@media (orientation: landscape) and (max-height: 500px) {
  #target-bearing { top: 8px; left: 8px; right: auto; width: auto; }
}
/* comment trap: @media (max-height: 720px) { #route-card { right: 12px; bottom: 87px; width: 250px; } } */
`;
  const srcStyles = `@media (max-width: 480px) {
  #route-card { padding: 4px; }
}
`;
  return {
    '方块长沙/src/economy-catalog.mjs': catalog,
    '方块长沙/src/economy-core.mjs': core,
    '方块长沙/src/app.mjs': app,
    '方块长沙/src/world.mjs': world,
    '方块长沙/src/economy-ui.mjs': economyUi,
    '方块长沙/src/input.mjs': input,
    '方块长沙/styles.css': styles,
    '方块长沙/src/styles.css': srcStyles,
  };
}

function faultFixtureFiles(clean) {
  const files = { ...clean };

  files['方块长沙/src/economy-ui.mjs'] = clean['方块长沙/src/economy-ui.mjs']
    + "export const brokenLegacy = '¥1.5';\n"
    + "export const brokenUiLabel = '招牌套餐 ¥12';\n";
  files['方块长沙/src/notes.mjs'] = "export const legacyYuan = '1.5元';\n";
  files['方块长沙/src/story.mjs'] = "export const busInfo = '起步 ¥2，市内常见 ¥2–¥5';\n";
  files['方块长沙/src/clean-comments.mjs'] = '// ¥1.5 and 1.5元 only in comment\nexport const ok = 1;\n';

  files['方块长沙/src/input.mjs'] = `export function safePointer(canvas, event) {
  try {
    canvas.setPointerCapture(event.pointerId);
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  } catch (error) {
    console.warn(error);
  }
}
export function unsafePointer(canvas, button, event) {
  canvas.setPointerCapture(event.pointerId);
  button.setPointerCapture?.(event.pointerId);
  try {
    canvas.releasePointerCapture(event.pointerId);
  } finally {
    console.warn('no catch');
  }
}
// canvas.setPointerCapture(1);
const trap = '.releasePointerCapture(';
`;

  files['方块长沙/styles.css'] = clean['方块长沙/styles.css']
    + '@media (max-height: 720px) {\n'
    + '  #route-card { left: auto; right: 12px; bottom: 87px; width: 250px; }\n'
    + '}\n';
  files['方块长沙/src/styles.css'] = `@media (max-width: 480px) {
  #route-card { padding: 4px; }
}
@media (max-width: 360px) {
  #hud-currency-rate { position: fixed; right: 8px; bottom: 84px; width: 180px; }
  #target-bearing { top: 70px; right: 10px; max-width: 150px; }
}
`;

  files['方块长沙/src/app.mjs'] = clean['方块长沙/src/app.mjs'].replace(
    "if (method === 'beginFishingCast') request = { ...request, requirePaidGear: true };",
    "if (method === 'beginFishingCast') request = { ...request };",
  );
  assert.notEqual(files['方块长沙/src/app.mjs'], clean['方块长沙/src/app.mjs']);
  return files;
}

function snapshotTree(root) {
  const entries = {};
  const walk = (dir, rel) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const relPath = rel ? `${rel}/${name}` : name;
      const stat = fs.statSync(full);
      if (stat.isDirectory()) {
        entries[`${relPath}/`] = 'dir';
        walk(full, relPath);
      } else {
        const digest = createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        entries[relPath] = `${stat.size}:${digest}:${stat.mtimeMs}`;
      }
    }
  };
  walk(root, '');
  return entries;
}

test('真实仓库只读扫描：JSON 结构、UTF-8 无 BOM，并如实检出 unprotected_pointer_capture 与 max-height:720px', t => {
  const outDir = mkdtemp('r20-real-out-');
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const outPath = path.join(outDir, 'report.json');
  const pycachePath = path.join(ROOT, 'scripts', 'ops', '__pycache__');
  const pycacheBefore = fs.existsSync(pycachePath);

  const result = runAudit(t, ['--repo', '..', '--json-out', outPath]);
  if (!result) return;

  assert.equal(result.error, undefined);
  assert.equal(result.status, 1, '真实仓库现存高危红线，退出码必须为 1（绝不假绿）');
  assert.ok(result.stdout.length > 0);
  assert.notEqual(result.stdout.charCodeAt(0), 0xfeff, 'stdout 不得带 UTF-8 BOM');
  const outBytes = fs.readFileSync(outPath);
  assert.notDeepEqual([...outBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], '--json-out 文件不得带 BOM');
  assert.equal(outBytes.toString('utf8'), result.stdout, '--json-out 与 stdout 应字节一致');
  assert.equal(fs.existsSync(pycachePath), pycacheBefore, '扫描不得生成 __pycache__');

  const data = result.data;
  assert.ok(data, `stdout 不是合法 JSON: ${result.stderr}`);
  assert.equal(data.schema_version, '1.0');
  assert.equal(typeof data.duration_ms, 'number');
  assert.ok(Number.isFinite(data.duration_ms) && data.duration_ms > 0 && data.duration_ms < 10_000);
  assert.equal(data.status, 'fail');
  assert.equal(data.applicability.applicable, true);
  assert.equal(data.applicability.repo_layout, 'outer');
  assert.deepEqual(data.applicability.missing_paths, []);
  assert.ok(Array.isArray(data.invalidation_conditions) && data.invalidation_conditions.length >= 3);
  assert.ok(data.invalidation_conditions.every(item => typeof item === 'string' && item.length > 10));
  assert.equal(data.checks.length, 4);
  assert.deepEqual(data.checks.map(check => check.id), [
    'hardcoded_price_drift',
    'unprotected_pointer_capture',
    'hud_viewport_breakpoint_risk',
    'require_paid_gear_integrity',
  ]);
  for (const check of data.checks) {
    assert.equal(typeof check.status, 'string');
    assert.ok(Array.isArray(check.findings));
    for (const finding of check.findings) {
      assert.equal(typeof finding.file, 'string');
      assert.equal(typeof finding.line, 'number');
      assert.equal(typeof finding.snippet, 'string');
      assert.equal(typeof finding.rule, 'string');
      assert.equal(typeof finding.severity, 'string');
    }
  }
  assert.equal(data.summary.checks_total, 4);
  assert.equal(data.summary.findings_total, data.checks.reduce((sum, check) => sum + check.findings.length, 0));
  assert.equal(data.summary.status, data.status);

  // Check 1：真实仓库当前无旧假价/UI 硬编码 ¥ 标价；目录驱动的 economy-ui 不应被误报。
  const priceCheck = checkById(data, 'hardcoded_price_drift');
  assert.equal(priceCheck.status, 'pass');
  assert.deepEqual(priceCheck.findings, []);
  assert.equal(priceCheck.findings.some(item => item.file === 'src/economy-ui.mjs'), false);

  // Check 2：必须如实检出真实未保护指针捕获样本（R9/R13 根因）。
  const pointerCheck = checkById(data, 'unprotected_pointer_capture');
  assert.equal(pointerCheck.status, 'fail');
  assert.ok(pointerCheck.findings.length >= 10, `指针捕获样本过少: ${pointerCheck.findings.length}`);
  for (const [file, api, needle] of [
    ['src/touch-controls.mjs', 'setPointerCapture', 'pad.setPointerCapture(e.pointerId)'],
    ['src/touch-controls.mjs', 'releasePointerCapture', 'pad.releasePointerCapture(id)'],
    ['src/game-input.mjs', 'setPointerCapture', 'button.setPointerCapture(e.pointerId)'],
    ['src/game-input.mjs', 'setPointerCapture', 'button.setPointerCapture?.(e.pointerId)'],
    ['src/app.mjs', 'setPointerCapture', 'canvas.setPointerCapture('],
    ['src/app.mjs', 'releasePointerCapture', 'actions.releasePointerCapture(press.source)'],
    ['src/character-pixel-editor.mjs', 'setPointerCapture', 'canvas.setPointerCapture(pointer)'],
    ['src/app-character-creator.mjs', 'setPointerCapture', 'canvas.setPointerCapture(drag.id)'],
  ]) {
    const finding = pointerCheck.findings.find(
      item => item.file === file && item.api === api && item.snippet.includes(needle),
    );
    assert.ok(finding, `未检出真实样本 ${file} ${api} (${needle})`);
    assert.ok(Number.isInteger(finding.line) && finding.line > 0, `${file} line=${finding.line}`);
    assert.equal(finding.severity, 'high');
    assert.equal(finding.protected_by_try_catch, false);
  }

  // Check 3：v0.7.0 移动端 CSS 热修已消除 styles.css 的 @media(max-height:720px)，仅保留窄屏风险提示。
  const cssCheck = checkById(data, 'hud_viewport_breakpoint_risk');
  assert.ok(['warn', 'fail'].includes(cssCheck.status), `hud_viewport_breakpoint_risk status=${cssCheck.status}`);
  const media720 = cssCheck.findings.filter(item => item.rule === 'media_max_height_720');
  assert.equal(media720.length, 0, 'v0.7.0 mobile CSS hotfix 已修复 media_max_height_720');
  assert.ok(cssCheck.findings.some(item => item.rule === 'narrow_hud_rule_risk' && item.file === 'styles.css'));

  // Check 4：真实仓库仍保留付费钓鱼强门禁。
  const paidGearCheck = checkById(data, 'require_paid_gear_integrity');
  assert.equal(paidGearCheck.status, 'pass');
  assert.deepEqual(paidGearCheck.findings, []);
  for (const sub of paidGearCheck.evidence.subchecks) assert.equal(sub.status, 'pass', `${sub.id}: ${sub.detail}`);
});

test('临时干净夹具：四项检查全通过，--repo 兼容外层与内层路径，--strict 退出 0', t => {
  const outer = mkdtemp('r20-clean-');
  t.after(() => fs.rmSync(outer, { recursive: true, force: true }));
  const project = path.join(outer, '方块长沙');
  writeFiles(outer, cleanFixtureFiles());

  for (const [label, args, cwd] of [
    ['外层 --repo .', ['--repo', '.', '--strict'], outer],
    ['内层 --repo 方块长沙', ['--repo', '方块长沙', '--strict'], outer],
    ['内层绝对路径', ['--repo', project, '--strict'], ROOT],
  ]) {
    const result = runAudit(t, args, { cwd });
    if (!result) return;
    assert.equal(result.error, undefined, label);
    assert.equal(result.status, 0, `${label}: ${result.stderr || result.stdout}`);
    assert.notEqual(result.stdout.charCodeAt(0), 0xfeff, `${label}: BOM`);
    const data = result.data;
    assert.equal(data.status, 'pass', label);
    assert.equal(data.strict, true, label);
    assert.equal(data.applicability.applicable, true, label);
    assert.equal(path.resolve(data.applicability.project_root).toLowerCase(), path.resolve(project).toLowerCase(), label);
    assert.equal(data.summary.findings_total, 0, label);
    assert.equal(data.summary.checks_passed, 4, label);
    for (const check of data.checks) {
      assert.equal(check.status, 'pass', `${label}: ${check.id}`);
      assert.deepEqual(check.findings, [], `${label}: ${check.id}`);
    }
    const pointerEvidence = checkById(data, 'unprotected_pointer_capture').evidence;
    assert.equal(pointerEvidence.calls_total, 5, label);
    assert.equal(pointerEvidence.protected_calls, 5, label);
    assert.equal(pointerEvidence.unprotected_calls, 0, label);
    const cssEvidence = checkById(data, 'hud_viewport_breakpoint_risk').evidence;
    assert.deepEqual([...cssEvidence.stylesheet_files].sort(), ['src/styles.css', 'styles.css'], label);
    assert.equal(cssEvidence.max_height_720_hits, 0, label);
  }
});

test('临时故障夹具：四类硬伤全部精准检出且零误报', t => {
  const outer = mkdtemp('r20-fault-');
  t.after(() => fs.rmSync(outer, { recursive: true, force: true }));
  const files = faultFixtureFiles(cleanFixtureFiles());
  writeFiles(outer, files);

  const result = runAudit(t, ['--repo', outer]);
  if (!result) return;
  assert.equal(result.status, 1);
  const data = result.data;
  assert.ok(data);
  assert.equal(data.status, 'fail');
  assert.equal(data.applicability.repo_layout, 'outer');

  // ---- Check 1: 旧假价 + UI 硬编码 ¥ 标价 ----
  const priceCheck = checkById(data, 'hardcoded_price_drift');
  assert.equal(priceCheck.status, 'fail');
  const uiFile = files['方块长沙/src/economy-ui.mjs'];
  const notesFile = files['方块长沙/src/notes.mjs'];
  const priceSummary = priceCheck.findings
    .map(item => ({ rule: item.rule, file: item.file, line: item.line, literal: item.literal }))
    .sort((a, b) => `${a.file}:${a.line}:${a.rule}`.localeCompare(`${b.file}:${b.line}:${b.rule}`));
  assert.deepEqual(priceSummary, [
    { rule: 'legacy_fake_price', file: 'src/economy-ui.mjs', line: lineOf(uiFile, "brokenLegacy = '¥1.5'"), literal: '¥1.5' },
    { rule: 'ui_hardcoded_yen_price', file: 'src/economy-ui.mjs', line: lineOf(uiFile, "brokenUiLabel = '招牌套餐 ¥12'"), literal: '¥12' },
    { rule: 'legacy_fake_price', file: 'src/notes.mjs', line: 1, literal: '1.5元' },
  ].sort((a, b) => `${a.file}:${a.line}:${a.rule}`.localeCompare(`${b.file}:${b.line}:${b.rule}`)));
  assert.equal(priceCheck.findings.some(item => item.file === 'src/story.mjs'), false, '非 UI 叙事文案 ¥2 不应误报');
  assert.equal(priceCheck.findings.some(item => item.file === 'src/clean-comments.mjs'), false, '注释行不应误报');
  assert.equal(priceCheck.findings.some(item => item.file === 'src/economy-catalog.mjs'), false, 'economy-catalog.mjs 应被排除');
  for (const item of priceCheck.findings) {
    assert.equal(item.severity, 'high');
    assert.ok(item.snippet.includes(item.literal), `snippet=${item.snippet}`);
  }

  // ---- Check 2: 裸 setPointerCapture / releasePointerCapture；try-finally 不算保护 ----
  const pointerCheck = checkById(data, 'unprotected_pointer_capture');
  assert.equal(pointerCheck.status, 'fail');
  const ptrFile = files['方块长沙/src/input.mjs'];
  const ptrSummary = pointerCheck.findings
    .map(item => ({ rule: item.rule, file: item.file, line: item.line, api: item.api }))
    .sort((a, b) => a.line - b.line);
  assert.deepEqual(ptrSummary, [
    { rule: 'unprotected_pointer_capture', file: 'src/input.mjs', line: lineOf(ptrFile, 'export function unsafePointer') + 1, api: 'setPointerCapture' },
    { rule: 'unprotected_pointer_capture', file: 'src/input.mjs', line: lineOf(ptrFile, 'button.setPointerCapture?.(event.pointerId);'), api: 'setPointerCapture' },
    { rule: 'unprotected_pointer_capture', file: 'src/input.mjs', line: lineOf(ptrFile, '    canvas.releasePointerCapture(event.pointerId);\n  } finally'), api: 'releasePointerCapture' },
  ]);
  assert.equal(pointerCheck.evidence.calls_total, 5);
  assert.equal(pointerCheck.evidence.protected_calls, 2);
  assert.equal(pointerCheck.evidence.unprotected_calls, 3);
  for (const item of pointerCheck.findings) {
    assert.equal(item.severity, 'high');
    assert.equal(item.protected_by_try_catch, false);
    assert.ok(item.snippet.includes(item.api));
  }

  // ---- Check 3: max-height:720px + 窄屏 #hud-currency-rate 固定锚点 ----
  const cssCheck = checkById(data, 'hud_viewport_breakpoint_risk');
  assert.equal(cssCheck.status, 'fail');
  const rootCss = files['方块长沙/styles.css'];
  const srcCss = files['方块长沙/src/styles.css'];
  const cssSummary = cssCheck.findings
    .map(item => ({ rule: item.rule, file: item.file, line: item.line, severity: item.severity, selector: item.selector }))
    .sort((a, b) => `${a.file}:${a.line}:${a.rule}`.localeCompare(`${b.file}:${b.line}:${b.rule}`));
  assert.deepEqual(cssSummary, [
    { rule: 'narrow_hud_rule_risk', file: 'src/styles.css', line: lineOf(srcCss, '#hud-currency-rate'), severity: 'medium', selector: '#hud-currency-rate' },
    { rule: 'media_max_height_720', file: 'styles.css', line: lineOf(rootCss, '@media (max-height: 720px) {\n  #route-card'), severity: 'high', selector: undefined },
  ].sort((a, b) => `${a.file}:${a.line}:${a.rule}`.localeCompare(`${b.file}:${b.line}:${b.rule}`)));
  const mediaFinding = cssCheck.findings.find(item => item.rule === 'media_max_height_720');
  assert.ok(mediaFinding.affected_selectors.includes('#route-card'));
  const narrowFinding = cssCheck.findings.find(item => item.rule === 'narrow_hud_rule_risk');
  assert.match(narrowFinding.media_query, /max-width:\s*360px/);
  assert.match(narrowFinding.declarations, /bottom:\s*84px/);
  assert.equal(cssCheck.findings.some(item => item.selector === '#target-bearing'), false, '无固定 bottom 的窄屏 bearing 规则不应误报');
  assert.equal(cssCheck.findings.length, 2, '注释里的 720px 与安全 calc/env 规则不得误报');

  // ---- Check 4: 去掉 requirePaidGear: true ----
  const paidGearCheck = checkById(data, 'require_paid_gear_integrity');
  assert.equal(paidGearCheck.status, 'fail');
  const appFault = files['方块长沙/src/app.mjs'];
  assert.deepEqual(
    paidGearCheck.findings.map(item => ({ rule: item.rule, file: item.file, line: item.line })),
    [{
      rule: 'app_paid_gear_gate_missing',
      file: 'src/app.mjs',
      line: lineOf(appFault, "if (method === 'beginFishingCast') request = { ...request };"),
    }],
  );
  const failedSub = paidGearCheck.evidence.subchecks.filter(item => item.status === 'fail').map(item => item.id);
  assert.deepEqual(failedSub, ['app_forces_require_paid_gear']);

  // 汇总计数
  assert.equal(data.summary.checks_failed, 4);
  assert.equal(data.summary.findings_total, 9);
  assert.equal(data.summary.findings_high, 8);
  assert.equal(data.summary.findings_medium, 1);
  assert.equal(data.summary.findings_low, 0);
});

test('核心零价拦截被移除时 require_paid_gear_integrity 精准失败', t => {
  const outer = mkdtemp('r20-core-fault-');
  t.after(() => fs.rmSync(outer, { recursive: true, force: true }));
  const files = cleanFixtureFiles();
  const original = files['方块长沙/src/economy-core.mjs'];
  const mutated = original.replace(
    'if (requirePaidGear) return C.INSUFFICIENT_STOCK;',
    'if (requirePaidGear) continue;',
  );
  assert.notEqual(mutated, original);
  files['方块长沙/src/economy-core.mjs'] = mutated;
  writeFiles(outer, files);

  const result = runAudit(t, ['--repo', outer]);
  if (!result) return;
  assert.equal(result.status, 1);
  const paidGearCheck = checkById(result.data, 'require_paid_gear_integrity');
  assert.equal(paidGearCheck.status, 'fail');
  assert.deepEqual(
    paidGearCheck.findings.map(item => ({ rule: item.rule, file: item.file, line: item.line })),
    [{
      rule: 'core_zero_price_block_missing',
      file: 'src/economy-core.mjs',
      line: lineOf(mutated, 'if (PRODUCTS[sku].price === 0) {'),
    }],
  );
  const failedSub = paidGearCheck.evidence.subchecks.filter(item => item.status === 'fail').map(item => item.id);
  assert.deepEqual(failedSub, ['core_blocks_zero_price_gear']);
  assert.equal(checkById(result.data, 'hardcoded_price_drift').status, 'pass');
  assert.equal(checkById(result.data, 'unprotected_pointer_capture').status, 'pass');
  assert.equal(checkById(result.data, 'hud_viewport_breakpoint_risk').status, 'pass');
});

test('仅中危窄屏 HUD 告警时默认退出 0/status=warn，--strict 收紧为退出 1', t => {
  const outer = mkdtemp('r20-warn-');
  t.after(() => fs.rmSync(outer, { recursive: true, force: true }));
  const files = cleanFixtureFiles();
  files['方块长沙/src/styles.css'] = `@media (max-width: 360px) {
  #hud-currency-rate { position: fixed; right: 8px; bottom: 84px; width: 180px; }
  #target-bearing { top: 70px; right: 10px; max-width: 150px; }
}
`;
  writeFiles(outer, files);

  const relaxed = runAudit(t, ['--repo', outer]);
  if (!relaxed) return;
  assert.equal(relaxed.status, 0);
  assert.equal(relaxed.data.status, 'warn');
  assert.equal(relaxed.data.strict, false);
  assert.equal(relaxed.data.summary.findings_total, 1);
  assert.equal(relaxed.data.summary.findings_high, 0);
  assert.equal(relaxed.data.summary.findings_medium, 1);
  assert.equal(relaxed.data.summary.checks_passed, 3);
  assert.equal(relaxed.data.summary.checks_warned, 1);
  assert.equal(checkById(relaxed.data, 'hud_viewport_breakpoint_risk').status, 'warn');

  const strict = runAudit(t, ['--repo', outer, '--strict']);
  if (!strict) return;
  assert.equal(strict.status, 1);
  assert.equal(strict.data.status, 'fail');
  assert.equal(strict.data.strict, true);
  assert.equal(strict.data.summary.findings_total, 1);
  assert.equal(strict.data.summary.findings_high, 0);
  assert.equal(strict.data.summary.findings_medium, 1);
});

test('只读无副作用：扫描不改动被扫目录、不产生 __pycache__，--json-out 与 stdout 字节一致', t => {
  const outer = mkdtemp('r20-readonly-');
  const outDir = mkdtemp('r20-readonly-out-');
  t.after(() => {
    fs.rmSync(outer, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });
  writeFiles(outer, faultFixtureFiles(cleanFixtureFiles()));
  const before = snapshotTree(outer);
  const opsDir = path.join(ROOT, 'scripts', 'ops');
  const pycacheBefore = fs.existsSync(path.join(opsDir, '__pycache__'));
  const opsEntriesBefore = fs.readdirSync(opsDir).sort();

  const outPath = path.join(outDir, 'nested', 'r20.json');
  const result = runAudit(t, ['--repo', '.', '--json-out', outPath], { cwd: outer });
  if (!result) return;
  assert.equal(result.status, 1);
  assert.equal(result.error, undefined);
  assert.equal(result.stderr, '');

  const after = snapshotTree(outer);
  assert.deepEqual(after, before, '扫描不得修改、新增或删除被扫目录中的任何文件');
  assert.equal(fs.existsSync(path.join(opsDir, '__pycache__')), pycacheBefore, '不得生成 __pycache__');
  assert.deepEqual(fs.readdirSync(opsDir).sort(), opsEntriesBefore, 'scripts/ops 目录条目不得变化');

  const outBytes = fs.readFileSync(outPath);
  assert.notDeepEqual([...outBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], '--json-out 不得带 BOM');
  assert.equal(outBytes.toString('utf8'), result.stdout, '--json-out 与 stdout 字节一致');
  assert.deepEqual(JSON.parse(outBytes.toString('utf8')), result.data);
});
