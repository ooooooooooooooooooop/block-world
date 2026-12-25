import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolvePython } from './helpers/python.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CLI_REL = ['scripts', 'ops', 'r20-audit-i18n-a11y.py'];
const CLI = path.join(REPO_ROOT, ...CLI_REL);

function runCli(python, args, options = {}) {
  return spawnSync(python, ['-B', CLI, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    ...options,
  });
}

function makeFixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-i18n-a11y-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');
  }
  return root;
}

function snapshotTree(root) {
  const snapshot = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        snapshot[rel + '/'] = 'dir';
        walk(full);
        continue;
      }
      const buf = fs.readFileSync(full);
      snapshot[rel] = {
        size: buf.length,
        sha256: crypto.createHash('sha256').update(buf).digest('hex'),
        mtimeMs: fs.statSync(full).mtimeMs,
      };
    }
  };
  walk(root);
  return snapshot;
}

const CLEAN_HTML = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>方块长沙</title></head>
<body>
  <section id="settings-panel" class="dialog settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title">
    <header class="settings-panel-header"><h2 id="settings-title">设置</h2></header>
    <button id="wallet" title="钱包" aria-label="钱包">钱包</button>
    <button id="buy" title="价格 10 元，点击购买">价格 10 元，点击购买</button>
    <button id="ride" title="按住 Shift 键可快速骑行">按住 Shift 键可快速骑行</button>
    <div class="dialog-actions"><button id="ok" title="确认">确认</button></div>
  </section>
  <section id="map-panel" class="panel" role="dialog" aria-modal="true" aria-labelledby="map-title"><h2 id="map-title">地图</h2></section>
  <dialog id="smartphone-shell" aria-label="手机"><p>手机</p></dialog>
  <div id="modal-backdrop" class="modal-backdrop" hidden aria-hidden="true"></div>
  <p id="help">填写服主提供的地址，选择城市后连接。前方街区正在加载，请稍候。</p>
  <input id="addr" aria-label="社区服地址" placeholder="填写服主提供的地址">
</body>
</html>
`;

const CLEAN_I18N = `// 中文注释不应被检测
export const EN = Object.freeze({
  "保存": "Save",
  "取消": "Cancel",
  // "泄漏": "注释中的中文不应被检测"
  "价格": "Price {{X}}",
  "确认": "Confirm",
  "带引号": "It’s fine, don’t worry",
});
`;

const FAULTY_I18N = `// 中文注释不应被检测
export const EN = Object.freeze({
  "保存": "保存 Save",
  "取消": "Cancel",
  "价格": "价格 {{X}} 元",
  "转义": "\\u4fdd\\u5b58 Save",
  // "注释": "注释中文",
  "正常": "Normal English",
});
`;

const FAULTY_HTML = `<!doctype html>
<html lang="zh-CN"><body>
  <section id="settings-panel" class="dialog settings-panel" hidden><h2 id="settings-title">设置</h2></section>
  <section id="place-panel" class="dialog" hidden role="dialog" aria-labelledby="place-title"><h2 id="place-title">地点</h2></section>
  <div id="notice-overlay" hidden><p>提示</p></div>
  <section id="map-panel" class="panel" role="dialog" aria-modal="true"><h2>地图</h2></section>
  <dialog id="native-dialog" aria-label="原生对话框"><p>原生</p></dialog>
  <div id="modal-backdrop" aria-hidden="true"></div>
  <div id="online-panel" class="dialog" role="dialog" aria-modal="true"><p>在线</p></div>
  <p id="route-distance" tabindex="0" title="点击或聚焦展开完整说明"></p>
  <button id="price-hint" title="价格 25 元，按住 E 键购买并确认支付">购买</button>
  <button id="ok" title="价格 10 元，点击购买" aria-label="价格 10 元，点击购买">购买</button>
  <button id="ok2" title="价格 10 元，点击购买">价格 10 元，点击购买</button>
  <button id="short" title="设置">设置</button>
  <p id="jargon-text">填写地址（wss://域名/city）后连接。</p>
  <input id="jargon-input" placeholder="wss://域名/city">
  <p id="clean-copy">前方街区正在加载，请稍候。</p>
</body></html>
`;

test('(a) 真实仓库只读扫描：JSON 结构、UTF-8 无 BOM 与真实检出', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const outFile = path.join(os.tmpdir(), `r20-real-${process.pid}-${Date.now()}.json`);
  t.after(() => fs.rmSync(outFile, { force: true }));

  const res = runCli(python, ['--repo', '..', '--json-out', outFile]);
  assert.equal(res.status, 0, String(res.error ?? '') + res.stderr + res.stdout);
  assert.ok(res.stdout.startsWith('{'), 'stdout 应为 JSON 对象');
  assert.ok(!res.stdout.includes('\uFEFF'), 'stdout 不应含 BOM');
  assert.ok(!res.stderr.includes('\uFEFF'), 'stderr 不应含 BOM');

  const report = JSON.parse(res.stdout);
  assert.equal(report.schema_version, 'r20.audit.i18n_a11y.v1');
  assert.equal(report.status, 'warn');
  assert.equal(report.summary.mode, 'advisory');
  assert.equal(report.summary.exit_code, 0);
  assert.ok(typeof report.duration_ms === 'number' && report.duration_ms >= 0);
  assert.deepEqual(Object.keys(report.checks), [
    'i18n_en_cjk_leaks',
    'modal_a11y_gaps',
    'hover_only_title_info',
    'internal_jargon_in_ui',
  ]);
  assert.ok(report.applicability?.project_root.endsWith('方块长沙'));
  assert.ok(Array.isArray(report.invalidation_conditions) && report.invalidation_conditions.length >= 4);

  const bytes = fs.readFileSync(outFile);
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], '--json-out 必须是 UTF-8 无 BOM');
  assert.equal(bytes[0], 0x7b);
  const fileReport = JSON.parse(bytes.toString('utf8'));
  assert.equal(fileReport.summary.findings_total, report.summary.findings_total);
  assert.equal(fileReport.status, report.status);

  const i18n = report.checks.i18n_en_cjk_leaks;
  assert.deepEqual(i18n.files_scanned, ['src/i18n-en.mjs']);
  assert.equal(i18n.finding_count, i18n.findings.length);
  assert.ok(i18n.findings.every((f) => f.file === 'src/i18n-en.mjs' && Array.isArray(f.leaked_segments)));

  const modal = report.checks.modal_a11y_gaps;
  assert.ok(modal.findings.length >= 10, '真实 index.html 应检出多处缺失 dialog/aria-modal 的弹窗');
  const modalById = new Map(modal.findings.map((f) => [f.id, f]));
  assert.deepEqual(modalById.get('settings-panel')?.missing_attrs, ['role', 'aria-modal']);
  assert.deepEqual(modalById.get('place-panel')?.missing_attrs, ['aria-modal']);
  assert.ok(!modalById.has('smartphone-shell'), '原生 <dialog> 不应被误报');
  assert.ok(!modalById.has('modal-backdrop'), 'aria-hidden 遮罩不应被误报');
  assert.ok(modal.findings.every((f) => f.file === 'index.html' && Number.isInteger(f.line) && f.line > 0));

  const titleCheck = report.checks.hover_only_title_info;
  assert.ok(titleCheck.findings.some((f) => f.id === 'route-distance' && f.title.includes('完整说明')));
  assert.ok(
    titleCheck.findings.some(
      (f) => f.file === 'src/game-hud.mjs' && Number.isInteger(f.line) && f.line > 0 && f.dynamic === true && f.title.includes('pricing.title'),
    ),
  );
  assert.ok(
    titleCheck.findings.some(
      (f) => f.file === 'src/game-hud.mjs' && Number.isInteger(f.line) && f.line > 0 && f.title.includes('goal.detail'),
    ),
  );
  assert.ok(
    !titleCheck.findings.some((f) => f.title.includes('stampNote')),
    '在可见文本中重复的动态 title 不应被误报',
  );
  assert.ok(titleCheck.files_scanned.includes('src/game-hud.mjs'));

  const jargon = report.checks.internal_jargon_in_ui;
  assert.ok(jargon.findings.some((f) => f.file === 'index.html' && f.terms.includes('wss://')));
  assert.ok(
    jargon.findings.some(
      (f) =>
        f.file === 'src/world.mjs' &&
        f.terms.includes('分块') &&
        f.terms.some((term) => term.startsWith('${')),
    ),
  );
  assert.ok(jargon.findings.every((f) => f.terms.length > 0 && Number.isInteger(f.line) && f.line > 0));
});

test('(a2) --strict 升级为 fail/1、非法路径退出 2', (t) => {
  const python = resolvePython(t);
  if (!python) return;

  const strictRes = runCli(python, ['--repo', '..', '--strict']);
  assert.equal(strictRes.status, 1, String(strictRes.error ?? '') + strictRes.stderr);
  const strictReport = JSON.parse(strictRes.stdout);
  assert.equal(strictReport.status, 'fail');
  assert.equal(strictReport.summary.mode, 'strict');
  assert.equal(strictReport.summary.exit_code, 1);
  assert.ok(
    Object.values(strictReport.checks)
      .filter((c) => c.finding_count > 0)
      .every((c) => c.status === 'fail'),
  );

  const missing = runCli(python, ['--repo', path.join(os.tmpdir(), `r20-missing-${process.pid}-${Date.now()}`)]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /不存在|无法定位/);

  const badOut = runCli(python, [
    '--repo',
    '..',
    '--json-out',
    path.join(os.tmpdir(), `r20-no-such-dir-${process.pid}-${Date.now()}`, 'out.json'),
  ]);
  assert.equal(badOut.status, 2);
  assert.match(badOut.stderr, /父目录不存在/);
});

test('(b) 干净合成夹具：四类检查全部通过（exit 0，strict 也通过）', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const root = makeFixture(t, {
    '方块长沙/index.html': CLEAN_HTML,
    '方块长沙/src/i18n-en.mjs': CLEAN_I18N,
    '方块长沙/src/world.mjs':
      "// 调试注释：wss:// 分块 ${key} 不应被扫描\nexport const loading = '前方地面正在加载，请稍候片刻。';\nexport const done = `区域 ${name} 已就绪。`;\n",
    '方块长沙/src/app.mjs': "export const ready = '目标街区仍在加载中，请稍候片刻再重试。';\n",
    '方块长沙/src/game-hud.mjs': [
      '// 说明：动态 title 值不参与静态判定',
      'export const view = (title) => `<button title="${title}" aria-label="说明">说明</button>`;',
      'export const duplicate = (note) => `<span title="${note}">${note}</span>`;',
      'export const safe = `<button id="open-map" title="点击后打开地图">点击后打开地图</button>`;',
      'export const labelled = `<button id="buy2" title="价格 20 元，按 E 购买" aria-label="价格 20 元，按 E 购买">购买</button>`;',
      '',
    ].join('\n'),
    '方块长沙/src/economy-ui.mjs':
      'export const hint = \'<span title="查看详情" aria-label="查看详情">详情</span>\';\n',
  });

  // Outer layout in advisory mode; inner layout (方块长沙/) in strict mode.
  for (const [args, label] of [
    [['--repo', root], 'advisory-outer'],
    [['--repo', path.join(root, '方块长沙'), '--strict'], 'strict-inner'],
  ]) {
    const res = runCli(python, args);
    assert.equal(res.status, 0, `${label}: ${String(res.error ?? '')}${res.stderr}${res.stdout}`);
    const report = JSON.parse(res.stdout);
    assert.equal(report.status, 'pass', label);
    assert.equal(report.summary.exit_code, 0, label);
    assert.equal(report.summary.findings_total, 0, `${label}: ${JSON.stringify(report.checks)}`);
    assert.equal(report.summary.checks_passed, 4, label);
    assert.ok(report.applicability.project_root.endsWith('方块长沙'));
    for (const check of Object.values(report.checks)) {
      assert.equal(check.finding_count, 0, `${label}:${check.id}`);
      assert.equal(check.status, 'pass', `${label}:${check.id}`);
      assert.deepEqual(check.findings, [], `${label}:${check.id}`);
    }
  }
});

test('(c) 故障合成夹具：精准检出全部 4 类且零误报', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const root = makeFixture(t, {
    'index.html': FAULTY_HTML,
    'src/i18n-en.mjs': FAULTY_I18N,
    'src/world.mjs': [
      '// 注释里的 wss:// 分块 ${key} 不应被报告',
      'export const fail = key => `地图分块 ${key} 构建失败，请稍后再试。`;',
      "export const literal = '前方分块 ix_iz 加载失败，请稍后再试。';",
      "export const clean = '前方地面正在加载，请稍候片刻。';",
      '',
    ].join('\n'),
    'src/app.mjs': [
      "export const notice = '请检查 manifest 配置后再试。';",
      "export const fine = '目标街区仍在加载中，请稍候片刻再重试。';",
      '',
    ].join('\n'),
    'src/game-hud.mjs': [
      'export const dynamic = (title) => `<button id="dynamic-hint" title="${title}">骑行</button>`;',
      'export const duplicate = (note) => `<span id="dup-note" title="${note}">${note}</span>`;',
      'export const ride = `<button id="ride-hint" title="按住 Shift 键可快速骑行，松开即停止">骑行</button>`;',
      'export const clean = `<button id="clean-title" title="点击查看详情" aria-label="点击查看详情">详情</button>`;',
      '',
    ].join('\n'),
  });

  const res = runCli(python, ['--repo', root]);
  assert.equal(res.status, 0, String(res.error ?? '') + res.stderr + res.stdout);
  const report = JSON.parse(res.stdout);
  assert.equal(report.status, 'warn');
  assert.equal(report.summary.exit_code, 0);
  assert.deepEqual(report.summary.findings_by_check, {
    i18n_en_cjk_leaks: 3,
    modal_a11y_gaps: 3,
    hover_only_title_info: 4,
    internal_jargon_in_ui: 5,
  });

  const i18n = report.checks.i18n_en_cjk_leaks.findings;
  assert.deepEqual(i18n.map((f) => f.key), ['保存', '价格', '转义']);
  assert.deepEqual(i18n.map((f) => f.line), [3, 5, 6]);
  assert.deepEqual(i18n.map((f) => f.leaked_text), ['保存', '价格元', '保存']);

  const modal = report.checks.modal_a11y_gaps.findings;
  const modalById = new Map(modal.map((f) => [f.id, f]));
  assert.deepEqual(new Set(modalById.keys()), new Set(['settings-panel', 'place-panel', 'notice-overlay']));
  assert.deepEqual(modalById.get('settings-panel').missing_attrs, ['role', 'aria-modal']);
  assert.deepEqual(modalById.get('place-panel').missing_attrs, ['aria-modal']);
  assert.deepEqual(modalById.get('notice-overlay').missing_attrs, ['role', 'aria-modal']);
  assert.ok(!modalById.has('map-panel'));
  assert.ok(!modalById.has('native-dialog'));
  assert.ok(!modalById.has('modal-backdrop'));
  assert.ok(!modalById.has('online-panel'));

  const titles = report.checks.hover_only_title_info.findings;
  assert.deepEqual(
    new Set(titles.map((f) => `${f.file}#${f.id}`)),
    new Set([
      'index.html#route-distance',
      'index.html#price-hint',
      'src/game-hud.mjs#dynamic-hint',
      'src/game-hud.mjs#ride-hint',
    ]),
  );
  const titleById = new Map(titles.map((f) => [f.id, f]));
  assert.equal(titleById.get('route-distance').dynamic, false);
  assert.equal(titleById.get('price-hint').dynamic, false);
  assert.equal(titleById.get('dynamic-hint').dynamic, true);
  assert.deepEqual(titleById.get('dynamic-hint').title_expressions, ['title']);
  assert.equal(titleById.get('dynamic-hint').line, 1);
  assert.equal(titleById.get('ride-hint').line, 3);
  assert.ok(!titleById.has('dup-note'), '可见文本重复的动态 title 不应误报');
  for (const finding of titles) {
    assert.equal(finding.aria_label, null);
    assert.ok(finding.title.length > 0);
    assert.ok(Number.isInteger(finding.line) && finding.line > 0);
  }

  const jargon = report.checks.internal_jargon_in_ui.findings;
  assert.equal(jargon.length, 5);
  const byFileLine = new Map(jargon.map((f) => [`${f.file}:${f.line}`, f]));
  assert.deepEqual(byFileLine.get('index.html:15').terms, ['wss://']);
  assert.equal(byFileLine.get('index.html:15').source, 'html-text');
  assert.deepEqual(byFileLine.get('index.html:16').terms, ['wss://']);
  assert.equal(byFileLine.get('index.html:16').source, 'html-attr:placeholder');
  assert.deepEqual(byFileLine.get('src/world.mjs:2').terms, ['分块', '${key}']);
  assert.deepEqual(byFileLine.get('src/world.mjs:3').terms, ['分块', 'ix_iz']);
  assert.deepEqual(byFileLine.get('src/app.mjs:1').terms, ['manifest']);
  assert.ok(!jargon.some((f) => f.snippet.includes('注释')));
  assert.ok(!jargon.some((f) => f.snippet.includes('前方地面正在加载')));

  const strictRes = runCli(python, ['--repo', root, '--strict']);
  assert.equal(strictRes.status, 1, String(strictRes.error ?? '') + strictRes.stderr);
  const strictReport = JSON.parse(strictRes.stdout);
  assert.equal(strictReport.status, 'fail');
  assert.equal(strictReport.summary.exit_code, 1);
  assert.ok(Object.values(strictReport.checks).every((c) => c.status === 'fail' && c.finding_count > 0));
});

test('(d) 只读零副作用：不修改被审仓库、不生成字节码或额外文件', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const root = makeFixture(t, {
    'index.html': FAULTY_HTML,
    'src/i18n-en.mjs': FAULTY_I18N,
    'src/world.mjs': "export const fail = key => `地图分块 ${key} 构建失败。`;\n",
    'src/app.mjs': "export const fine = '加载中。';\n",
    'src/game-hud.mjs': 'export const html = `<button title="设置">设置</button>`;\n',
  });
  const opsDir = path.dirname(CLI);
  const opsBefore = fs.readdirSync(opsDir).sort();
  const before = snapshotTree(root);

  const advisory = runCli(python, ['--repo', root]);
  assert.equal(advisory.status, 0, String(advisory.error ?? '') + advisory.stderr);
  assert.deepEqual(snapshotTree(root), before, '无 --json-out 运行时被审仓库必须保持不变');

  const outFile = path.join(os.tmpdir(), `r20-sideeffect-${process.pid}-${Date.now()}.json`);
  t.after(() => fs.rmSync(outFile, { force: true }));
  const withOut = runCli(python, ['--repo', root, '--json-out', outFile]);
  assert.equal(withOut.status, 0, String(withOut.error ?? '') + withOut.stderr);
  assert.deepEqual(snapshotTree(root), before, '--json-out 写到外部路径时被审仓库仍必须保持不变');
  assert.deepEqual(fs.readdirSync(opsDir).sort(), opsBefore, 'CLI 目录不应新增文件或 __pycache__');
  assert.equal(fs.existsSync(path.join(opsDir, '__pycache__')), false);
  const bytes = fs.readFileSync(outFile);
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(JSON.parse(bytes.toString('utf8')).summary.findings_total, 11);
});
