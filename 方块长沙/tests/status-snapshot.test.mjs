import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  CANONICAL_SOURCES,
  SCHEMA_VERSION,
  evaluateDriftFlags,
  inspectArtProfileSources,
  parseCliArgs,
  parseDivergenceOutput,
  parseGitPorcelainZ,
} from '../scripts/ops/status-snapshot.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCRIPT_PATH = path.resolve(__dirname, '../scripts/ops/status-snapshot.mjs');

describe('parseGitPorcelainZ', () => {
  it('parses CJK paths, spaces, R/C dual-path records, nul, references/, and tracked changes separately', () => {
    const raw = [
      ' M 研究资料/docs/台账/索引.md',
      'M  方块长沙/src/my file with spaces.mjs',
      'R  方块长沙/src/new name.mjs',
      '方块长沙/src/old name.mjs',
      'C  研究资料/docs/副本 文件.md',
      '研究资料/docs/原文件.md',
      '?? nul',
      '?? references/',
      '?? 方块长沙/tests/中文 测试.mjs',
      '',
    ].join('\0');

    const result = parseGitPorcelainZ(raw);

    assert.equal(result.dirty, true);
    assert.equal(result.hasNul, true);
    assert.equal(result.hasReferences, true);

    assert.deepEqual(result.trackedModified, [
      { status: ' M', path: '研究资料/docs/台账/索引.md' },
      { status: 'M ', path: '方块长沙/src/my file with spaces.mjs' },
      {
        status: 'R ',
        path: '方块长沙/src/new name.mjs',
        from: '方块长沙/src/old name.mjs',
      },
      {
        status: 'C ',
        path: '研究资料/docs/副本 文件.md',
        from: '研究资料/docs/原文件.md',
      },
    ]);

    assert.deepEqual(result.untracked, [
      'nul',
      'references/',
      '方块长沙/tests/中文 测试.mjs',
    ]);
  });

  it('tracks hasNul and hasReferences independently (removing nul does not clear dirty or hasReferences)', () => {
    const onlyReferences = '?? references/\0';
    const resRef = parseGitPorcelainZ(onlyReferences);
    assert.equal(resRef.dirty, true);
    assert.equal(resRef.hasNul, false);
    assert.equal(resRef.hasReferences, true);
    assert.deepEqual(resRef.trackedModified, []);
    assert.deepEqual(resRef.untracked, ['references/']);

    const clean = parseGitPorcelainZ('');
    assert.equal(clean.dirty, false);
    assert.equal(clean.hasNul, false);
    assert.equal(clean.hasReferences, false);
    assert.deepEqual(clean.trackedModified, []);
    assert.deepEqual(clean.untracked, []);
  });

  it('does not swallow subsequent status entries when an R/C record is truncated', () => {
    const truncatedBeforeUntracked = [
      'R  new.txt',
      '?? references/',
      ' M src/a.mjs',
      '',
    ].join('\0');

    const res1 = parseGitPorcelainZ(truncatedBeforeUntracked);
    assert.equal(res1.dirty, true);
    assert.equal(res1.hasReferences, true);
    assert.deepEqual(res1.trackedModified, [
      { status: 'R ', path: 'new.txt', from: null },
      { status: ' M', path: 'src/a.mjs' },
    ]);
    assert.deepEqual(res1.untracked, ['references/']);

    const truncatedBeforeTracked = [
      'C  copied.txt',
      ' M src/b.mjs',
      '',
    ].join('\0');

    const res2 = parseGitPorcelainZ(truncatedBeforeTracked);
    assert.deepEqual(res2.trackedModified, [
      { status: 'C ', path: 'copied.txt', from: null },
      { status: ' M', path: 'src/b.mjs' },
    ]);
    assert.deepEqual(res2.untracked, []);
  });
});

describe('parseDivergenceOutput', () => {
  it('parses ahead and behind counts from tab/space separated output', () => {
    assert.deepEqual(parseDivergenceOutput('3\t5\n', 'origin/main'), {
      ref: 'origin/main',
      ahead: 3,
      behind: 5,
    });
    assert.deepEqual(parseDivergenceOutput('0 0', 'origin/gh-pages'), {
      ref: 'origin/gh-pages',
      ahead: 0,
      behind: 0,
    });
  });

  it('returns null safely when output is empty, missing, or malformed', () => {
    assert.equal(parseDivergenceOutput(null, 'origin/main'), null);
    assert.equal(parseDivergenceOutput('', 'origin/main'), null);
    assert.equal(parseDivergenceOutput('fatal: bad revision', 'origin/main'), null);
    assert.equal(parseDivergenceOutput('12', 'origin/main'), null);
  });
});

describe('evaluateDriftFlags', () => {
  it('emits no commit drift flags when local HEAD, local build-info, live build-info, account, and city commits match', () => {
    const flags = evaluateDriftFlags({
      git: {
        head: '2dc0b0b82b94c267f4211c8e2414536a1db2e6fb',
        hasNul: false,
        hasReferences: false,
        divergence: {
          'origin/main': { ref: 'origin/main', ahead: 0, behind: 0 },
        },
      },
      localBuildInfo: {
        exists: true,
        commit: '2dc0b0b82b94c267f4211c8e2414536a1db2e6fb',
        version: '0.1.0',
        dirty: false,
        builtAt: '2026-12-21T00:00:00.000Z',
        target: 'public',
        rawSourceVerified: true,
      },
      live: {
        skipped: false,
        buildInfo: { ok: true, commit: '2dc0b0b82b94c267f4211c8e2414536a1db2e6fb' },
        account: { ok: true, commit: '2dc0b0b' },
        city: { ok: true, commit: '2dc0b0b82b94c267f4211c8e2414536a1db2e6fb' },
      },
      artProfile: {
        defaultProfileId: 'legacy-gen1',
        nextGen4ProfileId: 'next-gen4-preview',
        worldDefaultId: 'legacy-gen1',
        aligned: true,
        policy: 'observe_only',
      },
    });

    assert.deepEqual(flags, []);
  });

  it('flags missing, invalid JSON, incomplete, and mismatched localBuildInfo states', () => {
    const baseGit = {
      head: '2dc0b0b82b94c267f4211c8e2414536a1db2e6fb',
      hasNul: false,
      hasReferences: false,
      divergence: { 'origin/main': { ref: 'origin/main', ahead: 0, behind: 0 } },
    };

    const missingFlags = evaluateDriftFlags({
      git: baseGit,
      localBuildInfo: { exists: false, commit: null, version: null },
      live: { skipped: true },
    });
    assert.deepEqual(missingFlags, ['local_build_info_missing']);

    const invalidFlags = evaluateDriftFlags({
      git: baseGit,
      localBuildInfo: { exists: true, commit: null, version: null, error: 'Unexpected token' },
      live: { skipped: true },
    });
    assert.deepEqual(invalidFlags, ['local_build_info_invalid_json']);

    const incompleteFlags = evaluateDriftFlags({
      git: baseGit,
      localBuildInfo: { exists: true, commit: null, version: '0.1.0' },
      live: { skipped: true },
    });
    assert.deepEqual(incompleteFlags, ['local_build_info_incomplete']);

    const incompleteVersionFlags = evaluateDriftFlags({
      git: baseGit,
      localBuildInfo: {
        exists: true,
        commit: '2dc0b0b82b94c267f4211c8e2414536a1db2e6fb',
        version: null,
      },
      live: { skipped: true },
    });
    assert.deepEqual(incompleteVersionFlags, ['local_build_info_incomplete']);

    const mismatchFlags = evaluateDriftFlags({
      git: baseGit,
      localBuildInfo: {
        exists: true,
        commit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        version: '0.1.0',
      },
      live: { skipped: true },
    });
    assert.deepEqual(mismatchFlags, ['local_build_info_commit_mismatch']);
  });

  it('flags unknown backend commits separately from commit mismatches', () => {
    const flags = evaluateDriftFlags({
      git: {
        head: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        hasNul: false,
        hasReferences: false,
        divergence: {
          'origin/main': { ref: 'origin/main', ahead: 2, behind: 0 },
        },
      },
      live: {
        skipped: false,
        buildInfo: { ok: true, commit: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
        account: { ok: true, commit: 'unknown' },
        city: { ok: true, commit: null },
      },
      artProfile: {
        defaultProfileId: 'legacy-gen1',
        nextGen4ProfileId: 'next-gen4-preview',
        worldDefaultId: 'next-gen4-preview',
        aligned: false,
        policy: 'observe_only',
      },
    });

    assert.ok(flags.includes('backend_account_commit_unknown'));
    assert.ok(flags.includes('backend_city_commit_unknown'));
    assert.ok(!flags.includes('live_commit_mismatch_account'));
    assert.ok(!flags.includes('live_commit_mismatch_city'));
    assert.ok(flags.includes('local_head_mismatch_live'));
    assert.ok(flags.includes('git_diverged_origin_main'));
    assert.ok(flags.includes('art_profile_default_mismatch'));
  });

  it('flags live commit mismatches for account and city when commits differ from live build-info', () => {
    const flags = evaluateDriftFlags({
      git: {
        head: '1111111111111111111111111111111111111111',
        hasNul: false,
        hasReferences: true,
        divergence: {
          'origin/main': { ref: 'origin/main', ahead: 0, behind: 0 },
        },
      },
      live: {
        skipped: false,
        buildInfo: { ok: true, commit: '1111111111111111111111111111111111111111' },
        account: { ok: true, commit: '2222222222222222222222222222222222222222' },
        city: { ok: true, commit: '3333333333333333333333333333333333333333' },
      },
      artProfile: {
        defaultProfileId: 'legacy-gen1',
        nextGen4ProfileId: 'next-gen4-preview',
        worldDefaultId: 'legacy-gen1',
        aligned: true,
        policy: 'observe_only',
      },
    });

    assert.ok(flags.includes('live_commit_mismatch_account'));
    assert.ok(flags.includes('live_commit_mismatch_city'));
    assert.ok(!flags.includes('local_head_mismatch_live'));
    assert.ok(!flags.includes('workspace_untracked_nul'));
    assert.ok(flags.includes('workspace_untracked_references'));
  });

  it('observes art_profile_default_mismatch without mutating sources', () => {
    const artSource = `
      export const DEFAULT_ART_PROFILE_ID = 'legacy-gen1';
      export const NEXT_GEN4_PROFILE_ID = 'next-gen4-preview';
    `;
    const worldSource = `
      const initialArtProfileId = typeof visualDetails.artProfile === 'string' && visualDetails.artProfile.trim()
        ? visualDetails.artProfile.trim()
        : NEXT_GEN4_PROFILE_ID;
    `;
    const observed = inspectArtProfileSources(artSource, worldSource);
    assert.deepEqual(observed, {
      defaultProfileId: 'legacy-gen1',
      nextGen4ProfileId: 'next-gen4-preview',
      worldDefaultId: 'next-gen4-preview',
      aligned: false,
      policy: 'observe_only',
    });
  });
});

describe('CLI argument validation & --offline --json end-to-end', () => {
  it('rejects invalid CLI arguments', () => {
    assert.throws(() => parseCliArgs(['--unknown-flag']));
    assert.throws(() => parseCliArgs(['--timeout-ms', '0']));
    assert.throws(() => parseCliArgs(['--timeout-ms', 'abc']));
    assert.throws(() => parseCliArgs(['--base-url', 'ftp://example.com']));
  });

  it('runs --offline --json in an isolated temp directory with zero disk writes', () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'block-world-status-test-'));
    try {
      mkdirSync(path.join(tempDir, 'dist'), { recursive: true });
      mkdirSync(path.join(tempDir, 'src'), { recursive: true });

      writeFileSync(
        path.join(tempDir, 'dist', 'build-info.json'),
        JSON.stringify({
          version: '0.1.0',
          commit: 'abcdef1234567890abcdef1234567890abcdef12',
          dirty: false,
          builtAt: '2026-12-21T00:00:00.000Z',
          target: 'public',
          rawSourceVerified: true,
        }),
        'utf8'
      );
      writeFileSync(
        path.join(tempDir, 'src', 'art-profile.mjs'),
        `export const DEFAULT_ART_PROFILE_ID = 'legacy-gen1';\nexport const NEXT_GEN4_PROFILE_ID = 'next-gen4-preview';\n`,
        'utf8'
      );
      writeFileSync(
        path.join(tempDir, 'src', 'world.mjs'),
        `const initialArtProfileId = visualDetails.artProfile ? visualDetails.artProfile : NEXT_GEN4_PROFILE_ID;\n`,
        'utf8'
      );

      const snapshotBefore = listFilesRecursive(tempDir);

      const stdout = execFileSync(
        process.execPath,
        [SCRIPT_PATH, '--offline', '--json', '--root', tempDir],
        { encoding: 'utf8' }
      );

      const snapshotAfter = listFilesRecursive(tempDir);
      assert.deepEqual(snapshotAfter, snapshotBefore);

      const parsed = JSON.parse(stdout);
      assert.equal(parsed.schemaVersion, SCHEMA_VERSION);
      assert.equal(typeof parsed.collectedAt, 'string');
      assert.deepEqual(parsed.live, { skipped: true });
      assert.equal(parsed.localBuildInfo.exists, true);
      assert.equal(parsed.localBuildInfo.version, '0.1.0');
      assert.equal(parsed.localBuildInfo.rawSourceVerified, true);
      assert.equal(parsed.artProfile.aligned, false);
      assert.equal(parsed.artProfile.policy, 'observe_only');
      assert.ok(parsed.driftFlags.includes('art_profile_default_mismatch'));
      assert.deepEqual(parsed.canonicalSources, CANONICAL_SOURCES);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

function listFilesRecursive(dir, base = dir) {
  const entries = readdirSync(dir, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      out.push(`${rel}/`, ...listFilesRecursive(full, base));
    } else {
      out.push(rel);
    }
  }
  return out.sort();
}
