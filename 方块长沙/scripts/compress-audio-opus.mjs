#!/usr/bin/env node
/**
 * 将 assets/audio/{guides-v2,guides-en,npc,radio} 下全部 .ogg 原地原子重压为
 * libopus 24kbps mono VoIP VBR，并自动同步对应 manifest 的 byteLength 与 sha256。
 *
 * 用法：
 *   node scripts/compress-audio-opus.mjs [--dry-run] [--concurrency=6] [--bitrate-threshold=32] [--force]
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ffmpegPath from 'ffmpeg-static';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

export const OPUS_COMPRESSION_MARKER = 'block-changsha-opus-24k-voip';
export const DEFAULT_CONCURRENCY = 6;
export const DEFAULT_BITRATE_THRESHOLD_KBPS = 32;

export const AUDIO_DIRECTORIES = [
  'assets/audio/guides-v2',
  'assets/audio/guides-en',
  'assets/audio/npc',
  'assets/audio/radio',
  'assets/audio/radio-en',
];

export const AUDIO_MANIFESTS = [
  'data/audio-guides-v2.json',
  'data/audio-guides-en.json',
  'data/npc-dialogues-v2.json',
  'data/walk-stories.json',
  'data/walk-stories-en.json',
];

function parseArgs(argv) {
  const options = {
    dryRun: false,
    force: false,
    concurrency: DEFAULT_CONCURRENCY,
    bitrateThresholdKbps: DEFAULT_BITRATE_THRESHOLD_KBPS,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--force') {
      options.force = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg.startsWith('--concurrency=')) {
      options.concurrency = Number(arg.slice('--concurrency='.length));
    } else if (arg === '--concurrency' && i + 1 < argv.length) {
      options.concurrency = Number(argv[++i]);
    } else if (arg.startsWith('--bitrate-threshold=')) {
      options.bitrateThresholdKbps = Number(arg.slice('--bitrate-threshold='.length));
    } else if (arg === '--bitrate-threshold' && i + 1 < argv.length) {
      options.bitrateThresholdKbps = Number(argv[++i]);
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }

  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 32) {
    throw new Error(`--concurrency 必须为 1-32 的整数，收到: ${options.concurrency}`);
  }
  if (!Number.isFinite(options.bitrateThresholdKbps) || options.bitrateThresholdKbps <= 0) {
    throw new Error(`--bitrate-threshold 必须为正数，收到: ${options.bitrateThresholdKbps}`);
  }
  return options;
}

function runFfmpeg(args) {
  if (!ffmpegPath) {
    return Promise.reject(new Error('ffmpeg-static 未提供可用的二进制路径'));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function collectOggFiles(dirAbs) {
  let entries;
  try {
    entries = await readdir(dirAbs, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const results = [];
  for (const entry of entries) {
    const fullPath = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      results.push(...await collectOggFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ogg') && !entry.name.includes('.tmp.')) {
      results.push(fullPath);
    }
  }
  return results;
}

export function parseProbeStderr(stderr, byteLength) {
  const hasMarker = stderr.includes(OPUS_COMPRESSION_MARKER);
  let bitrateKbps = null;
  const bitrateMatch = stderr.match(/bitrate:\s*(\d+(?:\.\d+)?)\s*kb\/s/i);
  if (bitrateMatch) {
    bitrateKbps = Number(bitrateMatch[1]);
  }
  let durationSeconds = null;
  const durationMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/i);
  if (durationMatch) {
    durationSeconds = Number(durationMatch[1]) * 3600
      + Number(durationMatch[2]) * 60
      + Number(durationMatch[3]);
  }
  if ((bitrateKbps === null || !Number.isFinite(bitrateKbps) || bitrateKbps <= 0)
    && Number.isFinite(durationSeconds) && durationSeconds > 0 && Number.isFinite(byteLength)) {
    bitrateKbps = (byteLength * 8) / (durationSeconds * 1000);
  }
  return { hasMarker, bitrateKbps, durationSeconds };
}

async function probeOgg(filePath, byteLength) {
  const { stderr } = await runFfmpeg(['-hide_banner', '-i', filePath]);
  return parseProbeStderr(stderr, byteLength);
}

async function renameWithRetry(srcPath, destPath, maxAttempts = 5) {
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await rename(srcPath, destPath);
      return;
    } catch (err) {
      lastError = err;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(err.code) || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 40 * attempt));
    }
  }
  throw lastError;
}

async function writeAtomicUtf8(filePath, text) {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    await writeFile(tmpPath, text, 'utf8');
    await renameWithRetry(tmpPath, filePath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

let tempSeq = 0;

async function compressSingleOgg(filePath, { dryRun, force, bitrateThresholdKbps }) {
  const beforeStat = await stat(filePath);
  const beforeBytes = beforeStat.size;
  const probe = await probeOgg(filePath, beforeBytes);

  const shouldSkip = !force && (
    probe.hasMarker
    || (Number.isFinite(probe.bitrateKbps) && probe.bitrateKbps > 0 && probe.bitrateKbps < bitrateThresholdKbps)
  );

  if (shouldSkip) {
    return {
      filePath,
      status: 'skipped',
      reason: probe.hasMarker ? 'marker' : 'bitrate',
      bitrateKbps: probe.bitrateKbps,
      beforeBytes,
      afterBytes: beforeBytes,
    };
  }

  if (dryRun) {
    return {
      filePath,
      status: 'would-compress',
      bitrateKbps: probe.bitrateKbps,
      beforeBytes,
      afterBytes: beforeBytes,
    };
  }

  tempSeq += 1;
  const tmpPath = `${filePath}.tmp.${process.pid}.${tempSeq}.ogg`;
  try {
    const res = await runFfmpeg([
      '-hide_banner',
      '-loglevel', 'error',
      '-y',
      '-i', filePath,
      '-map_metadata', '-1',
      '-metadata:s:a:0', `comment=${OPUS_COMPRESSION_MARKER}`,
      '-c:a', 'libopus',
      '-b:a', '24k',
      '-vbr', 'on',
      '-application', 'voip',
      '-ac', '1',
      '-f', 'ogg',
      tmpPath,
    ]);
    if (res.code !== 0) {
      throw new Error(`ffmpeg 退出码 ${res.code}: ${res.stderr.trim() || '未知错误'}`);
    }

    const outBuf = await readFile(tmpPath);
    if (outBuf.length < 64 || outBuf.subarray(0, 4).toString('ascii') !== 'OggS') {
      throw new Error(`输出文件校验失败（字节数 ${outBuf.length}，非合法 OggS 头）`);
    }

    await renameWithRetry(tmpPath, filePath);
    return {
      filePath,
      status: 'compressed',
      bitrateKbps: probe.bitrateKbps,
      beforeBytes,
      afterBytes: outBuf.length,
    };
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function runner() {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const count = Math.min(concurrency, Math.max(1, items.length));
  await Promise.all(Array.from({ length: count }, () => runner()));
  return results;
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function syncManifestFile(rootDir, relManifestPath, { dryRun, fileDigestCache }) {
  const absPath = path.resolve(rootDir, relManifestPath);
  let rawText;
  try {
    rawText = await readFile(absPath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { manifest: relManifestPath, exists: false, entriesChecked: 0, entriesUpdated: 0 };
    }
    throw err;
  }

  const doc = JSON.parse(rawText);
  let entriesChecked = 0;
  let entriesUpdated = 0;

  async function getFileMeta(audioRelPath) {
    const normalized = audioRelPath.replace(/\\/g, '/');
    if (fileDigestCache.has(normalized)) {
      return fileDigestCache.get(normalized);
    }
    const audioAbs = path.resolve(rootDir, normalized);
    const bytes = await readFile(audioAbs);
    const meta = {
      byteLength: bytes.length,
      sha256: sha256Hex(bytes),
    };
    fileDigestCache.set(normalized, meta);
    return meta;
  }

  async function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) await walk(item);
      return;
    }
    if (typeof node.audioPath === 'string' && node.audioPath.endsWith('.ogg')) {
      const hasByteLength = Object.hasOwn(node, 'byteLength');
      const hasSha256 = Object.hasOwn(node, 'sha256');
      if (hasByteLength || hasSha256) {
        entriesChecked += 1;
        const meta = await getFileMeta(node.audioPath);
        let changed = false;
        if (hasByteLength && node.byteLength !== meta.byteLength) {
          node.byteLength = meta.byteLength;
          changed = true;
        }
        if (hasSha256 && node.sha256 !== meta.sha256) {
          node.sha256 = meta.sha256;
          changed = true;
        }
        if (changed) entriesUpdated += 1;
      }
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') {
        await walk(value);
      }
    }
  }

  await walk(doc);

  if (entriesUpdated > 0 && !dryRun) {
    const nextText = `${JSON.stringify(doc, null, 2)}\n`;
    await writeAtomicUtf8(absPath, nextText);
  }

  return {
    manifest: relManifestPath,
    exists: true,
    entriesChecked,
    entriesUpdated,
    written: entriesUpdated > 0 && !dryRun,
  };
}

function fmtMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtKB(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

export async function runCompression(options = {}, rootDir = ROOT) {
  const {
    dryRun = false,
    force = false,
    concurrency = DEFAULT_CONCURRENCY,
    bitrateThresholdKbps = DEFAULT_BITRATE_THRESHOLD_KBPS,
  } = options;

  const startedAt = Date.now();
  const dirGroups = [];
  const allFiles = [];

  for (const relDir of AUDIO_DIRECTORIES) {
    const files = (await collectOggFiles(path.resolve(rootDir, relDir))).sort();
    dirGroups.push({ relDir, files });
    for (const filePath of files) {
      allFiles.push({ relDir, filePath });
    }
  }

  let completed = 0;
  const total = allFiles.length;
  const results = await runPool(allFiles, concurrency, async (item) => {
    const res = await compressSingleOgg(item.filePath, { dryRun, force, bitrateThresholdKbps });
    completed += 1;
    if (completed % 250 === 0 || completed === total) {
      console.log(`[进度] ${completed}/${total}`);
    }
    return { ...res, relDir: item.relDir };
  });

  const byDir = new Map();
  for (const { relDir } of dirGroups) {
    byDir.set(relDir, {
      count: 0,
      compressed: 0,
      skipped: 0,
      wouldCompress: 0,
      beforeBytes: 0,
      afterBytes: 0,
      maxBeforeBytes: 0,
      maxAfterBytes: 0,
    });
  }

  let totalBeforeBytes = 0;
  let totalAfterBytes = 0;
  let maxBeforeBytes = 0;
  let maxAfterBytes = 0;
  let compressedCount = 0;
  let skippedCount = 0;
  let wouldCompressCount = 0;

  for (const r of results) {
    const d = byDir.get(r.relDir);
    d.count += 1;
    d.beforeBytes += r.beforeBytes;
    d.afterBytes += r.afterBytes;
    if (r.beforeBytes > d.maxBeforeBytes) d.maxBeforeBytes = r.beforeBytes;
    if (r.afterBytes > d.maxAfterBytes) d.maxAfterBytes = r.afterBytes;

    totalBeforeBytes += r.beforeBytes;
    totalAfterBytes += r.afterBytes;
    if (r.beforeBytes > maxBeforeBytes) maxBeforeBytes = r.beforeBytes;
    if (r.afterBytes > maxAfterBytes) maxAfterBytes = r.afterBytes;

    if (r.status === 'compressed') {
      d.compressed += 1;
      compressedCount += 1;
    } else if (r.status === 'skipped') {
      d.skipped += 1;
      skippedCount += 1;
    } else if (r.status === 'would-compress') {
      d.wouldCompress += 1;
      wouldCompressCount += 1;
    }
  }

  const fileDigestCache = new Map();
  const manifestSummaries = [];
  for (const relManifest of AUDIO_MANIFESTS) {
    manifestSummaries.push(await syncManifestFile(rootDir, relManifest, { dryRun, fileDigestCache }));
  }

  const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  return {
    dryRun,
    force,
    concurrency,
    bitrateThresholdKbps,
    totalFiles: total,
    compressedCount,
    skippedCount,
    wouldCompressCount,
    totalBeforeBytes,
    totalAfterBytes,
    maxBeforeBytes,
    maxAfterBytes,
    byDir: Object.fromEntries(byDir),
    manifests: manifestSummaries,
    elapsedSeconds: Number(elapsedSeconds),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log([
      '用法: node scripts/compress-audio-opus.mjs [选项]',
      '  --dry-run                仅探测与统计，不修改音频和 manifest',
      '  --concurrency=N          并发数（默认 6）',
      '  --bitrate-threshold=K    低于 K kbps 视为已压缩并跳过（默认 32）',
      '  --force                  忽略标记与比特率阈值，强制重压全部 .ogg',
    ].join('\n'));
    return;
  }

  console.log(
    `[compress-audio-opus] mode=${options.dryRun ? 'dry-run' : 'apply'} `
    + `concurrency=${options.concurrency} threshold=${options.bitrateThresholdKbps}kbps `
    + `force=${options.force}`,
  );

  const summary = await runCompression(options, ROOT);

  console.log('\n=== 分目录统计 ===');
  for (const [relDir, info] of Object.entries(summary.byDir)) {
    const actionText = options.dryRun
      ? `待压 ${info.wouldCompress} / 跳过 ${info.skipped}`
      : `已压 ${info.compressed} / 跳过 ${info.skipped}`;
    console.log(
      `- ${relDir}: 共 ${info.count} 个 (${actionText}) | `
      + `${fmtMB(info.beforeBytes)} -> ${fmtMB(info.afterBytes)} | `
      + `单文件最大 ${fmtKB(info.maxBeforeBytes)} -> ${fmtKB(info.maxAfterBytes)}`,
    );
  }

  const savedBytes = summary.totalBeforeBytes - summary.totalAfterBytes;
  const savedPct = summary.totalBeforeBytes > 0
    ? ((savedBytes / summary.totalBeforeBytes) * 100).toFixed(1)
    : '0.0';

  console.log('\n=== 总计 ===');
  console.log(
    `文件数: ${summary.totalFiles} | `
    + (options.dryRun
      ? `待压: ${summary.wouldCompressCount} | 跳过: ${summary.skippedCount}`
      : `已压: ${summary.compressedCount} | 跳过: ${summary.skippedCount}`),
  );
  console.log(
    `总体积: ${fmtMB(summary.totalBeforeBytes)} -> ${fmtMB(summary.totalAfterBytes)} `
    + `(节省 ${fmtMB(savedBytes)}, -${savedPct}%)`,
  );
  console.log(
    `单文件最大: ${fmtKB(summary.maxBeforeBytes)} -> ${fmtKB(summary.maxAfterBytes)} | 耗时: ${summary.elapsedSeconds}s`,
  );

  console.log('\n=== Manifest 同步 ===');
  for (const m of summary.manifests) {
    if (!m.exists) {
      console.log(`- ${m.manifest}: 不存在（跳过）`);
      continue;
    }
    const status = options.dryRun
      ? `检测到 ${m.entriesUpdated} 条需更新（dry-run 未写盘）`
      : `已更新 ${m.entriesUpdated} 条${m.written ? '（已原子写盘）' : '（完全一致，无需重写）'}`;
    console.log(`- ${m.manifest}: 校验 ${m.entriesChecked} 条 | ${status}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('[compress-audio-opus] 执行失败:', err);
    process.exitCode = 1;
  });
}
