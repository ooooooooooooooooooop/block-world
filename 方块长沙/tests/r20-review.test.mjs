import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const CLI_PATH = path.resolve('scripts/ops/blind-review.py');

function runCli(args) {
  return spawnSync('python', ['-B', CLI_PATH, ...args], { encoding: 'utf8' });
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makePng(width, height, colorTuple) {
  const py = [
    'import sys',
    'from PIL import Image',
    `Image.new("RGB", (${width}, ${height}), ${colorTuple}).save(sys.argv[1], format="PNG")`,
  ].join('\n');
  const tmpFile = path.join(os.tmpdir(), `r20-shot-${process.pid}-${Math.random().toString(36).slice(2)}.png`);
  const res = spawnSync('python', ['-B', '-c', py, tmpFile], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const bytes = fs.readFileSync(tmpFile);
  fs.unlinkSync(tmpFile);
  return bytes;
}

function setupFixture(rootDir) {
  const buildInfoPath = path.join(rootDir, 'build-info.json');
  const manifestPath = path.join(rootDir, 'release-manifest.json');
  fs.writeFileSync(
    buildInfoPath,
    JSON.stringify({ version: '0.6.3-r20', commit: 'a'.repeat(40), builtAt: '2026-12-25T00:00:00Z', rawSourceVerified: true }),
    'utf8',
  );
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ commit: 'a'.repeat(40), generatedAt: '2026-12-25T00:00:00Z', modules: { core: 'ok' } }),
    'utf8',
  );

  const outDir = path.join(rootDir, 'batches');
  const prep = runCli([
    'prepare',
    '--offline',
    '--out-dir',
    outDir,
    '--build-info',
    buildInfoPath,
    '--release-manifest',
    manifestPath,
    '--batch',
    'batch-test-01',
  ]);
  assert.equal(prep.status, 0, prep.stderr);
  const prepJson = JSON.parse(prep.stdout);
  assert.equal(prepJson.status, 'PREPARED');
  return { prepJson, buildInfoPath, manifestPath };
}

function createProviderSubmission(rootDir, provider, model, prepJson, total, options = {}) {
  const {
    beforeIdentity = prepJson.expected,
    afterIdentity = prepJson.expected,
    promptSha256 = prepJson.prompts[provider].sha256,
    code = prepJson.codes[provider],
    extraReceiptField = {},
  } = options;

  const subDir = path.join(rootDir, `sub-${provider}-${Math.random().toString(36).slice(2)}`);
  const imgDir = path.join(subDir, 'images');
  fs.mkdirSync(imgDir, { recursive: true });

  const checks = {};
  const devices = {};
  for (const [idx, [devName, inputMethod]] of [
    ['desktop', 'mouse'],
    ['mobile', 'touch'],
  ].entries()) {
    const imgBytes = makePng(16, 12, `(${provider.length * 17}, ${idx * 40 + 10}, 99)`);
    const imgName = `${devName}.png`;
    fs.writeFileSync(path.join(imgDir, imgName), imgBytes);
    const shot = { path: imgName, size: [16, 12], sha256: sha256(imgBytes) };
    checks[devName] = { before: { ...beforeIdentity }, after: { ...afterIdentity } };
    devices[devName] = {
      input: inputMethod,
      mode: 'emulated',
      viewport: devName === 'desktop' ? [1280, 720] : [390, 844],
      action: `play-${devName}`,
      observation: `ok-${devName}`,
      reproduction: 'none',
      screenshots: [shot],
      before: { ...beforeIdentity },
      after: { ...afterIdentity },
    };
  }

  const dispatch = {
    provider,
    model,
    level: 'medium',
    session: `sess-${provider}-${Math.random().toString(36).slice(2)}`,
    code,
    prompt_sha256: promptSha256,
    started_at: '2026-12-25T01:00:00Z',
    ended_at: '2026-12-25T01:08:00Z',
    identity: { ...prepJson.expected },
    checks,
  };
  const receipt = {
    total,
    devices,
    dispatch,
    ...extraReceiptField,
  };

  const dispatchPath = path.join(subDir, 'dispatch.json');
  const receiptPath = path.join(subDir, 'receipt.json');
  fs.writeFileSync(dispatchPath, JSON.stringify(dispatch, null, 2), 'utf8');
  const rawReceipt = JSON.stringify(receipt, null, 2);
  fs.writeFileSync(receiptPath, rawReceipt, 'utf8');
  return {
    dispatchPath,
    receiptPath,
    imgDir,
    receiptSha256: sha256(Buffer.from(rawReceipt, 'utf8')),
  };
}

test('full prepare -> ingest -> seal flow passes at 80 and fails at 79.99', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-review-flow-'));
  try {
    const { prepJson } = setupFixture(tmp);
    const providers = [
      ['Codex', 'gpt-5-codex', 80],
      ['Gemini', 'gemini-2.5-pro', 91],
      ['Kimi', 'kimi-k2', 85],
    ];
    const reviews = {};
    for (const [provider, model, score] of providers) {
      const sub = createProviderSubmission(tmp, provider, model, prepJson, score);
      const ing = runCli([
        'ingest',
        '--batch-dir',
        prepJson.batch_dir,
        '--provider',
        provider,
        '--receipt',
        sub.receiptPath,
        '--dispatch',
        sub.dispatchPath,
        '--images-dir',
        sub.imgDir,
      ]);
      assert.equal(ing.status, 0, ing.stderr);
      reviews[provider] = {
        sha256: sub.receiptSha256,
        authentic: true,
        independent: true,
        matched: true,
      };
    }

    // Without reviews -> INCOMPLETE and scores must not be exposed
    const incompleteSeal = runCli(['seal', '--batch-dir', prepJson.batch_dir]);
    assert.equal(incompleteSeal.status, 2);
    const incompleteJson = JSON.parse(incompleteSeal.stdout);
    assert.equal(incompleteJson.status, 'INCOMPLETE');
    assert.equal('results' in incompleteJson, false);

    // With reviews and Codex=80 -> PASS
    const reviewsPath = path.join(tmp, 'reviews.json');
    fs.writeFileSync(reviewsPath, JSON.stringify(reviews), 'utf8');
    const passSeal = runCli(['seal', '--batch-dir', prepJson.batch_dir, '--reviews', reviewsPath]);
    assert.equal(passSeal.status, 0, passSeal.stderr);
    const passJson = JSON.parse(passSeal.stdout);
    assert.equal(passJson.status, 'PASS');
    assert.equal(passJson.results.Codex.total, 80);
    assert.equal(passJson.separation_notice, 'machine_gate_and_subjective_blind_review_are_independent');

    // Fresh batch with Codex=79.99 -> FAIL even if Gemini=100, Kimi=100
    const tmpFail = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-review-7999-'));
    try {
      const { prepJson: prepFail } = setupFixture(tmpFail);
      const failReviews = {};
      for (const [provider, model, score] of [
        ['Codex', 'gpt-5-codex', 79.99],
        ['Gemini', 'gemini-2.5-pro', 100],
        ['Kimi', 'kimi-k2', 100],
      ]) {
        const sub = createProviderSubmission(tmpFail, provider, model, prepFail, score);
        const ing = runCli([
          'ingest',
          '--batch-dir',
          prepFail.batch_dir,
          '--provider',
          provider,
          '--receipt',
          sub.receiptPath,
          '--dispatch',
          sub.dispatchPath,
          '--images-dir',
          sub.imgDir,
        ]);
        assert.equal(ing.status, 0, ing.stderr);
        failReviews[provider] = {
          sha256: sub.receiptSha256,
          authentic: true,
          independent: true,
          matched: true,
        };
      }
      const failReviewsPath = path.join(tmpFail, 'reviews.json');
      fs.writeFileSync(failReviewsPath, JSON.stringify(failReviews), 'utf8');
      const failSeal = runCli(['seal', '--batch-dir', prepFail.batch_dir, '--reviews', failReviewsPath]);
      assert.equal(failSeal.status, 1);
      const failJson = JSON.parse(failSeal.stdout);
      assert.equal(failJson.status, 'FAIL');
      assert.equal(failJson.results.Codex.total, 79.99);
    } finally {
      fs.rmSync(tmpFail, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('rejects overwrite, mid-session version switch, and prompt leakage', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-review-guards-'));
  try {
    const { prepJson, buildInfoPath, manifestPath } = setupFixture(tmp);

    // 1. Prompt leakage in prepare --extra-note
    const leakPrep = runCli([
      'prepare',
      '--offline',
      '--out-dir',
      path.join(tmp, 'leak-batches'),
      '--build-info',
      buildInfoPath,
      '--release-manifest',
      manifestPath,
      '--extra-note',
      '通过阈值 >= 80 分，参考 scripts/lib/r20_blind.py',
    ]);
    assert.notEqual(leakPrep.status, 0);
    assert.match(leakPrep.stderr, /prompt leakage/i);

    // 2. Valid ingest for Codex
    const subOk = createProviderSubmission(tmp, 'Codex', 'gpt-5-codex', prepJson, 88);
    const ing1 = runCli([
      'ingest',
      '--batch-dir',
      prepJson.batch_dir,
      '--provider',
      'Codex',
      '--receipt',
      subOk.receiptPath,
      '--dispatch',
      subOk.dispatchPath,
      '--images-dir',
      subOk.imgDir,
    ]);
    assert.equal(ing1.status, 0, ing1.stderr);

    // 3. Overwrite rejection on second ingest for Codex
    const subOk2 = createProviderSubmission(tmp, 'Codex', 'gpt-5-codex', prepJson, 95);
    const ingOverwrite = runCli([
      'ingest',
      '--batch-dir',
      prepJson.batch_dir,
      '--provider',
      'Codex',
      '--receipt',
      subOk2.receiptPath,
      '--dispatch',
      subOk2.dispatchPath,
      '--images-dir',
      subOk2.imgDir,
    ]);
    assert.notEqual(ingOverwrite.status, 0);
    assert.match(ingOverwrite.stderr, /overwrite rejected/i);

    // 4. Mid-session version switch rejection for Gemini
    const switchedIdentity = { ...prepJson.expected, commit: 'f'.repeat(40) };
    const subSwitch = createProviderSubmission(tmp, 'Gemini', 'gemini-2.5-pro', prepJson, 90, {
      afterIdentity: switchedIdentity,
    });
    const ingSwitch = runCli([
      'ingest',
      '--batch-dir',
      prepJson.batch_dir,
      '--provider',
      'Gemini',
      '--receipt',
      subSwitch.receiptPath,
      '--dispatch',
      subSwitch.dispatchPath,
      '--images-dir',
      subSwitch.imgDir,
    ]);
    assert.notEqual(ingSwitch.status, 0);
    assert.equal(fs.existsSync(path.join(prepJson.batch_dir, 'ingested', 'Gemini')), false);

    // 5. Prompt leakage in receipt / prompt substitution rejection for Kimi
    const subLeak = createProviderSubmission(tmp, 'Kimi', 'kimi-k2', prepJson, 92, {
      extraReceiptField: { note: 'see src/main.js and pass threshold >= 80' },
    });
    const ingLeak = runCli([
      'ingest',
      '--batch-dir',
      prepJson.batch_dir,
      '--provider',
      'Kimi',
      '--receipt',
      subLeak.receiptPath,
      '--dispatch',
      subLeak.dispatchPath,
      '--images-dir',
      subLeak.imgDir,
    ]);
    assert.notEqual(ingLeak.status, 0);
    assert.match(ingLeak.stderr, /prompt leakage/i);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('BR-1..BR-6: path traversal, productVersion, cross-file mismatch, tamper seal, and 4-state exit codes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-review-hardening-'));
  try {
    const buildInfoPath = path.join(tmp, 'build-info.json');
    const manifestPath = path.join(tmp, 'release-manifest.json');

    // BR-2: productVersion only (no version field)
    fs.writeFileSync(
      buildInfoPath,
      JSON.stringify({ productVersion: '0.7.0-r20', commit: 'b'.repeat(40), builtAt: '2026-12-25T00:00:00Z', rawSourceVerified: true }),
      'utf8',
    );
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({ productVersion: '0.7.0-r20', commit: 'b'.repeat(40), generatedAt: '2026-12-25T00:00:00Z', modules: { core: 'ok' } }),
      'utf8',
    );

    // BR-1: reject version="../escape" and batch="a/b" with exit code 3
    for (const [verArgs, expectedErr] of [
      [['--version', '../escape', '--batch', 'ok-batch'], /unsafe version/i],
      [['--batch', 'a/b'], /unsafe batch/i],
      [['--batch', 'CON'], /unsafe batch/i],
    ]) {
      const badPrep = runCli([
        'prepare',
        '--offline',
        '--out-dir',
        path.join(tmp, 'bad-batches'),
        '--build-info',
        buildInfoPath,
        '--release-manifest',
        manifestPath,
        ...verArgs,
      ]);
      assert.equal(badPrep.status, 3, badPrep.stderr);
      assert.match(badPrep.stderr, expectedErr);
    }

    // BR-3: reject commit mismatch between build-info and release-manifest (exit 3)
    const badManifestPath = path.join(tmp, 'bad-manifest.json');
    fs.writeFileSync(
      badManifestPath,
      JSON.stringify({ productVersion: '0.7.0-r20', commit: 'c'.repeat(40) }),
      'utf8',
    );
    const mismatchPrep = runCli([
      'prepare',
      '--offline',
      '--out-dir',
      path.join(tmp, 'mismatch-batches'),
      '--build-info',
      buildInfoPath,
      '--release-manifest',
      badManifestPath,
      '--batch',
      'batch-mismatch',
    ]);
    assert.equal(mismatchPrep.status, 3);
    assert.match(mismatchPrep.stderr, /commit mismatch/i);

    // Valid prepare with productVersion
    const outDir = path.join(tmp, 'batches');
    const prep = runCli([
      'prepare',
      '--offline',
      '--out-dir',
      outDir,
      '--build-info',
      buildInfoPath,
      '--release-manifest',
      manifestPath,
      '--batch',
      'batch-pv-01',
    ]);
    assert.equal(prep.status, 0, prep.stderr);
    const prepJson = JSON.parse(prep.stdout);
    assert.equal(prepJson.expected.version, '0.7.0-r20');
    const meta = JSON.parse(fs.readFileSync(path.join(prepJson.batch_dir, 'batch_meta.json'), 'utf8'));
    assert.equal(meta.build_info_summary.productVersion, '0.7.0-r20');
    assert.equal(meta.release_manifest_summary.productVersion, '0.7.0-r20');

    // BR-4: ingest rejects mismatched --provider vs dispatch.provider with exit 3
    const subCodex = createProviderSubmission(tmp, 'Codex', 'gpt-5-codex', prepJson, 88);
    const wrongProvIngest = runCli([
      'ingest',
      '--batch-dir',
      prepJson.batch_dir,
      '--provider',
      'Gemini',
      '--receipt',
      subCodex.receiptPath,
      '--dispatch',
      subCodex.dispatchPath,
      '--images-dir',
      subCodex.imgDir,
    ]);
    assert.equal(wrongProvIngest.status, 3);
    assert.match(wrongProvIngest.stderr, /dispatch provider mismatch/i);

    // Ingest all 3 providers validly
    const reviews = {};
    for (const [provider, model, score] of [
      ['Codex', 'gpt-5-codex', 88],
      ['Gemini', 'gemini-2.5-pro', 90],
      ['Kimi', 'kimi-k2', 86],
    ]) {
      const sub = createProviderSubmission(tmp, provider, model, prepJson, score);
      const ing = runCli([
        'ingest',
        '--batch-dir',
        prepJson.batch_dir,
        '--provider',
        provider,
        '--receipt',
        sub.receiptPath,
        '--dispatch',
        sub.dispatchPath,
        '--images-dir',
        sub.imgDir,
      ]);
      assert.equal(ing.status, 0, ing.stderr);
      reviews[provider] = {
        sha256: sub.receiptSha256,
        authentic: true,
        independent: true,
        matched: true,
      };
    }

    // BR-6: empty review file rejected with exit 3
    const emptyReviewsPath = path.join(tmp, 'empty-reviews.json');
    fs.writeFileSync(emptyReviewsPath, '', 'utf8');
    const emptyRevSeal = runCli(['seal', '--batch-dir', prepJson.batch_dir, '--reviews', emptyReviewsPath]);
    assert.equal(emptyRevSeal.status, 3);

    // BR-4: tamper receipt.json after ingest -> seal must return INCOMPLETE (exit 2) without results
    const codexReceipt = path.join(prepJson.batch_dir, 'ingested', 'Codex', 'receipt.json');
    const tamperedBytes = fs.readFileSync(codexReceipt, 'utf8').replace('"total": 88', '"total": 99');
    fs.writeFileSync(codexReceipt, tamperedBytes, 'utf8');

    const reviewsPath = path.join(tmp, 'reviews.json');
    fs.writeFileSync(reviewsPath, JSON.stringify(reviews), 'utf8');
    const tamperSeal = runCli(['seal', '--batch-dir', prepJson.batch_dir, '--reviews', reviewsPath]);
    assert.equal(tamperSeal.status, 2);
    const tamperJson = JSON.parse(tamperSeal.stdout);
    assert.equal(tamperJson.status, 'INCOMPLETE');
    assert.match(tamperJson.reason, /receipt_sha256_mismatch:Codex/);
    assert.equal('results' in tamperJson, false);

    // BR-5: missing batch-dir returns exit 3
    const missingBatchSeal = runCli(['seal', '--batch-dir', path.join(tmp, 'does-not-exist')]);
    assert.equal(missingBatchSeal.status, 3);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
