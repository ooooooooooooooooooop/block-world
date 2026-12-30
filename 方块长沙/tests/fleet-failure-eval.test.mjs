import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(PROJECT_ROOT, '..');
const EVAL_RUNNER = path.join(PROJECT_ROOT, 'evals', 'fleet-failure', 'run_eval.py');

test('fleet-failure deterministic tool eval suite (T01..T08) passes 100/100', () => {
  assert.ok(fs.existsSync(EVAL_RUNNER), `Missing eval runner: ${EVAL_RUNNER}`);
  const res = spawnSync(
    'python',
    ['-B', EVAL_RUNNER, '--suite', 'tools', '--repo', REPO_ROOT, '--strict'],
    {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      env: { ...process.env, PYTHONUTF8: '1' },
      timeout: 60000,
    },
  );
  assert.equal(
    res.status,
    0,
    `Fleet-failure tool eval suite failed (exit=${res.status}):\n${res.stdout}\n${res.stderr}`,
  );
  assert.match(res.stdout, /\[TOOLS\] avg=100\.0\/100 \(8\/8 PASS\)/);
});

test('fleet-failure eval config and case manifests are valid UTF-8 without BOM', () => {
  const evalDir = path.join(PROJECT_ROOT, 'evals', 'fleet-failure');
  for (const rel of ['eval-config.json', 'cases/tool-cases.json', 'cases/agent-cases.json']) {
    const raw = fs.readFileSync(path.join(evalDir, rel));
    assert.ok(
      !(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf),
      `${rel} must not have UTF-8 BOM`,
    );
    const parsed = JSON.parse(raw.toString('utf8'));
    assert.equal(parsed.schemaVersion, 1, `${rel} schemaVersion should be 1`);
  }
});

test('project skills exist and stay synchronized between .claude/skills and .agents/skills', () => {
  const claudeSkills = fs.readdirSync(path.join(REPO_ROOT, '.claude', 'skills')).sort();
  const agentSkills = fs.readdirSync(path.join(REPO_ROOT, '.agents', 'skills')).sort();
  assert.ok(claudeSkills.length >= 3, 'Expected at least 3 modular project skills');
  assert.deepEqual(claudeSkills, agentSkills);
  for (const name of claudeSkills) {
    const a = fs.readFileSync(path.join(REPO_ROOT, '.claude', 'skills', name, 'SKILL.md'), 'utf8');
    const b = fs.readFileSync(path.join(REPO_ROOT, '.agents', 'skills', name, 'SKILL.md'), 'utf8');
    assert.equal(a, b, `Skill ${name} drifted between .claude/skills and .agents/skills`);
  }
});
