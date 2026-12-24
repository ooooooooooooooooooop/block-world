import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const POLICY_SCRIPT = path.join(REPO_ROOT, 'scripts', 'guard', 'probe-policy.py');

function runPolicyWithPlugin(source, mode = 'enforce', filename = 'r16.py') {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-policy-'));
  try {
    const gatesDir = path.join(tmpDir, 'scripts', 'gates');
    fs.mkdirSync(gatesDir, { recursive: true });
    fs.writeFileSync(path.join(gatesDir, filename), source, 'utf8');
    const res = spawnSync(
      'python',
      ['-B', POLICY_SCRIPT, '--root', tmpDir, '--mode', mode, '--json'],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    const data = JSON.parse(res.stdout);
    return { status: res.status, stderr: res.stderr, data };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('positive: allowlisted setTestTime(20.5) passes even when reformatted across lines', () => {
  const src = `
def probe_spawn_tea(page):
    page.evaluate("""() => {
        if (typeof window.__game?.setTestTime === 'function')
            window.__game.setTestTime(20.5);
    }""")
`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.equal(status, 0, JSON.stringify(data.violations));
  assert.equal(data.allowlisted.length, 1);
  assert.equal(data.violations.length, 0);
});

test('positive: normal locator.click, read-only evaluate, and comments pass', () => {
  const src = `
def probe_food_order(page):
    # button.click() and dispatchEvent(new Event('change')) in Python comment
    page.locator('#shop-button').click(timeout=5000)
    data = page.evaluate("""() => {
        // oldBtn.click();
        /* window.__game.setTestTime(18.0); */
        return { text: document.title };
    }""")
    return data
`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.equal(status, 0, JSON.stringify(data.violations));
  assert.equal(data.violations.length, 0);
});

test('positive: legacy map_layout JS click is reported only (not blocking)', () => {
  const src = `
def probe_map_layout(page):
    page.evaluate("() => { btn.click(); }")
`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.equal(status, 0, JSON.stringify(data.violations));
  assert.equal(data.violations.length, 0);
  assert.equal(data.report.length, 1);
  assert.equal(data.report[0].code, 'js_click');
});

test('positive: dynamic evaluate expression goes to manual_review', () => {
  const src = `
def probe_food_order(page, selector):
    page.evaluate(f"() => document.querySelector('{selector}').textContent")
`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.equal(status, 0);
  assert.equal(data.manual_review.length, 1);
});

test('positive: observe mode exits 0 even when violations exist', () => {
  const src = `
def probe_food_order(page):
    page.locator('#x').click(force=True)
`;
  const { status, data } = runPolicyWithPlugin(src, 'observe', 'r16.py');
  assert.equal(status, 0);
  assert.equal(data.violations.length, 1);
});

test('negative: duplicated allowlisted setTestTime(20.5) (2x) fails in enforce mode', () => {
  const src = `
def probe_spawn_tea(page):
    page.evaluate("() => { if (typeof window.__game?.setTestTime === 'function') window.__game.setTestTime(20.5); }")
    page.evaluate("() => { if (typeof window.__game?.setTestTime === 'function') window.__game.setTestTime(20.5); }")
`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.notEqual(status, 0);
  assert.equal(data.violations[0].code, 'set_test_time_count_mismatch');
});

test('negative: setTestTime(20.5) moved to probe_hospital_clock fails in enforce mode', () => {
  const src = `
def probe_hospital_clock(page):
    page.evaluate("() => { if (typeof window.__game?.setTestTime === 'function') window.__game.setTestTime(20.5); }")
`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.notEqual(status, 0);
  assert.equal(data.violations[0].code, 'unregistered_set_test_time');
  assert.equal(data.violations[0].function, 'probe_hospital_clock');
});

test('negative: setTestTime(18.0) with altered time fails in enforce mode', () => {
  const src = `
def probe_spawn_tea(page):
    page.evaluate("() => { if (typeof window.__game?.setTestTime === 'function') window.__game.setTestTime(18.0); }")
`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.notEqual(status, 0);
  assert.equal(data.violations[0].code, 'unregistered_set_test_time');
});

test('negative: probe_food_order force=True click fails in enforce mode', () => {
  const src = `
def probe_food_order(page):
    page.locator('#shop-button').click(force=True)
`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.notEqual(status, 0);
  assert.equal(data.violations[0].code, 'force_click');
});

test('negative: probe_food_order multiline evaluate JS click fails in enforce mode', () => {
  const src = `
def probe_food_order(page):
    page.evaluate("""() => {
        const btn = document.querySelector('#shop-button');
        btn.click();
    }""")
`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.notEqual(status, 0);
  assert.equal(data.violations[0].code, 'js_click');
});

test('negative: probe_food_order dispatchEvent fails in enforce mode', () => {
  const src = `
def probe_food_order(page):
    page.evaluate("""() => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
    }""")
`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.notEqual(status, 0);
  assert.equal(data.violations[0].code, 'dispatch_event');
});

test('negative: target plugin Python syntax error fails in enforce mode', () => {
  const src = `def broken(:\n    pass\n`;
  const { status, data } = runPolicyWithPlugin(src, 'enforce', 'r16.py');
  assert.notEqual(status, 0);
  assert.equal(data.violations[0].code, 'syntax_error');
});
