import fs from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import {
  AUDIO_GUIDE_ALIASES,
} from './lib/pack2-validator.mjs';
import {
  PILOT_POSTCARD_IDS,
  PILOT_STAMP_IDS,
  POI_VISUALS_CONTENT_SCOPE,
  POI_VISUALS_FACTUAL_SOURCE,
  POI_VISUALS_SCHEMA_VERSION,
  buildPoiVisualsCatalog,
} from './lib/poi-visuals-catalog.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'poi-visuals');
const PILOT_DIR = path.join(CACHE_DIR, 'pilot');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const CATALOG_FILE = path.join(CACHE_DIR, 'catalog.json');
const DEFAULT_MODELS = ['gpt-image-2', 'gpt-image-2.6-sunburst'];
const SUPPORTED_BACKENDS = Object.freeze(['openai', 'magpie']);
const MAGPIE_DEFAULT_PROVIDER = 'codex';
const MAGPIE_MAX_BUFFER = 64 * 1024 * 1024;
const MAGPIE_EXEC_TIMEOUT_MS = 180_000;
const MAGPIE_MAX_RETRIES = 4;
const MAGPIE_MAX_POLL_ATTEMPTS = 24;
const MAGPIE_POLL_INTERVAL_MS = 1_500;
const TOKEN_PRICE = Object.freeze({ textInput: 5 / 1_000_000, imageInput: 8 / 1_000_000, output: 30 / 1_000_000 });
const OUTPUT_TOKEN_ESTIMATES = Object.freeze({
  '1024x1024': Object.freeze({ low: 272, medium: 1056, high: 4160 }),
  '1536x1024': Object.freeze({ low: 408, medium: 1584, high: 6240 }),
});
const activeSecrets = [];

function redact(value) {
  let text = String(value ?? '');
  for (const secret of activeSecrets) if (secret) text = text.split(secret).join('[REDACTED]');
  return text.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
}

export const REFERENCE_PROMPT_SUFFIX = 'full-bleed, no border, no text, no stamp, no watermark, strict 2:1 isometric pixel art matching the reference image geometry and proportions, crisp voxel Changsha city style';

export const REFERENCE_DETAIL_HINTS = Object.freeze({
  'cs-prd-7e7dbeef49': 'lush layered autumn maple and pine hillside, traditional red-column Aiwan Pavilion mid-slope, mountain peak TV tower, rich natural pixel foliage texture, NOT a flat green square block',
  'photo:ifs-pair': 'detailed steel-and-glass curtain wall window grids on tall T1 and shorter T2 skyscrapers, rooftop sculptural accent, vibrant Changsha IFS commercial podium storefronts, pedestrian street life and trees, rich architectural pixel detail, NOT plain untextured cubes',
  'photo:heiwado': 'detailed warm cream stone commercial facade with multi-story illuminated window bays, curved corner glass atrium showing escalators, lively red ground-floor arcade storefronts, pedestrian crosswalk and Changsha street buses, rich architectural pixel detail, NOT untextured toy blocks',
  'cs-prd-fccc3ef517': 'bustling Changsha Wuyi Square downtown plaza, detailed subway entrance glass canopies, central landmark sculpture, lush street trees, surrounding commercial tower facades with glowing window grids, lively pedestrians and buses, rich urban pixel art detail, NOT plain solid cubes',
});

export function parseFlags(argv) {
  const flags = {};
  let positional = null;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith('--')) {
      if (positional) throw new Error(`无法识别参数：${argument}`);
      positional = argument;
      continue;
    }
    const equal = argument.indexOf('=');
    const key = argument.slice(2, equal < 0 ? undefined : equal);
    if (equal >= 0) flags[key] = argument.slice(equal + 1);
    else if (argv[index + 1] && !argv[index + 1].startsWith('--')) flags[key] = argv[++index];
    else flags[key] = true;
  }
  return { positional, flags };
}

async function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, 'utf8'));
}

async function atomicWrite(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content);
    await rename(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.rmSync(temporary, { force: true });
  }
}

async function atomicWriteJson(file, value) {
  await atomicWrite(file, `${JSON.stringify(value, null, 2)}\n`);
}

const poisDocument = await readJson(path.join(ROOT, 'data', 'pois.json'));
if (!poisDocument?.records) throw new Error('data/pois.json 缺少 records');
const narrativesDocument = await readJson(path.join(ROOT, 'data', 'poi-narratives.json'), {});
const catalog = buildPoiVisualsCatalog(poisDocument.records, narrativesDocument?.byId ?? {});
const allItems = [...catalog.postcards, ...catalog.stamps];
const postcardById = new Map(catalog.postcards.map((item) => [item.id, item]));
const stampById = new Map(catalog.stamps.map((item) => [item.id, item]));
const safeModel = (model) => String(model).replace(/[^A-Za-z0-9._-]/g, '-');
const promptHash = (prompt) => createHash('sha256').update(prompt).digest('hex');

function positiveInteger(value, fallback, label) {
  const number = value == null ? fallback : Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(`${label} 必须是正整数`);
  return number;
}

function qualityFlag(flags) {
  const quality = flags.quality ?? 'high';
  if (!['low', 'medium', 'high'].includes(quality)) throw new Error('--quality 仅支持 low、medium 或 high');
  return quality;
}

export function backendFlag(flags = {}) {
  const backend = String(flags.backend ?? 'openai').trim().toLowerCase();
  if (!SUPPORTED_BACKENDS.includes(backend)) throw new Error('--backend 仅支持 openai 或 magpie');
  return backend;
}

export function resolveModelSpec(model, { backend = 'openai', cacheModel = null } = {}) {
  const normalizedBackend = backendFlag({ backend });
  const rawModel = String(model ?? 'gpt-image-2').trim();
  if (!rawModel) throw new Error('--model 不得为空');
  const resolvedCacheModel = String(cacheModel || rawModel).trim();
  const providerModel = normalizedBackend === 'magpie' && !rawModel.includes('/')
    ? `${MAGPIE_DEFAULT_PROVIDER}/${rawModel}`
    : rawModel;
  return {
    backend: normalizedBackend,
    requestedModel: rawModel,
    providerModel,
    cacheModel: resolvedCacheModel,
    cacheDirName: safeModel(resolvedCacheModel),
  };
}

function kindOf(item) {
  return item.size === '1536x1024' ? 'postcards' : 'stamps';
}

function candidatePrompt(item, candidateIndex = 0) {
  const hints = item.candidateHints ?? [];
  if (!hints.length || candidateIndex == null) return item.prompt;
  return `${item.prompt}\n构图变体：${hints[candidateIndex % hints.length]}`;
}

export function buildReferencePrompt(basePrompt, referenceImage = null, itemId = null) {
  const prompt = String(basePrompt ?? '');
  if (!referenceImage) return prompt;
  const detailHint = itemId ? REFERENCE_DETAIL_HINTS[String(itemId)] : null;
  if (detailHint) {
    return `${prompt}\n${REFERENCE_PROMPT_SUFFIX}, ${detailHint}`;
  }
  return `${prompt}\n${REFERENCE_PROMPT_SUFFIX}`;
}

export function fileSha256(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

export function computeReferenceCacheKey({
  prompt,
  model,
  quality,
  background,
  referenceSha256 = null,
}) {
  return createHash('sha256')
    .update(JSON.stringify({
      promptHash: promptHash(String(prompt ?? '')),
      model: String(model ?? ''),
      quality: String(quality ?? ''),
      background: String(background ?? ''),
      referenceSha256: referenceSha256 || null,
    }))
    .digest('hex');
}

export function buildRawCandidateFilename(safeId, candidate, referenceSha256 = null) {
  if (referenceSha256) {
    return `${safeId}-c${candidate}-ref-${String(referenceSha256).slice(0, 12)}.png`;
  }
  return `${safeId}-c${candidate}.png`;
}

export function resolveReferenceImagesForItems(items, referenceDir) {
  const map = new Map();
  if (!referenceDir) return map;
  const resolvedDir = path.resolve(String(referenceDir));
  if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    throw new Error(`--reference-dir 目录不存在：${resolvedDir}`);
  }
  for (const item of items) {
    if (map.has(item.safeId)) continue;
    const refPath = path.join(resolvedDir, `${item.safeId}.png`);
    if (!fs.existsSync(refPath) || !fs.statSync(refPath).isFile()) {
      throw new Error(`缺少参考图（${item.id}）：${refPath}`);
    }
    map.set(item.safeId, {
      path: refPath,
      sha256: fileSha256(refPath),
    });
  }
  return map;
}

export function buildMagpieGenerateArgs({
  prompt,
  model,
  size,
  quality,
  background,
  referenceImage = null,
}) {
  const args = [
    'tool',
    'generate_image',
    '--model', model,
    `--prompt=${prompt}`,
    '--size', size,
    '--quality', quality,
  ];
  if (background) args.push('--background', background);
  if (referenceImage) args.push('--reference_images', String(referenceImage));
  args.push('--json');
  return args;
}

function parseEnvText(text) {
  const values = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const separator = line.indexOf('=');
    const key = line.slice(0, separator).replace(/\s+/g, '');
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1).trim();
    else value = value.replace(/\s+#.*$/, '').trim();
    values[key] = value;
  }
  return values;
}

async function getApiConfig() {
  let apiKey = process.env.OPENAI_API_KEY?.trim() || '';
  let baseUrl = process.env.OPENAI_BASE_URL?.trim() || '';
  if (!apiKey) {
    for (const file of [path.join(ROOT, '.env'), path.join(ROOT, '..', '.env')]) {
      if (!fs.existsSync(file)) continue;
      let values;
      try { values = parseEnvText(await readFile(file, 'utf8')); } catch { continue; }
      apiKey = values.OPENAI_API_KEY?.trim() || '';
      baseUrl ||= values.OPENAI_BASE_URL?.trim() || '';
      if (apiKey) break;
    }
  }
  if (!apiKey) throw new Error('未设置 OPENAI_API_KEY，无法执行联网命令');
  activeSecrets.length = 0;
  activeSecrets.push(apiKey);
  return { apiKey, baseUrl: (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '') };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function fetchWithRetry(url, options, retries = 4) {
  for (let attempt = 0; ; attempt += 1) {
    let response;
    try { response = await fetch(url, options); }
    catch (error) {
      if (attempt >= retries) throw new Error(redact(error?.message ?? error));
      await delay(750 * (2 ** attempt));
      continue;
    }
    if (response.ok) return response;
    const detail = redact(await response.text()).slice(0, 800);
    if (![429, 500, 502, 503, 504].includes(response.status) || attempt >= retries) {
      throw new HttpError(response.status, `OpenAI HTTP ${response.status}: ${detail}`);
    }
    await delay(750 * (2 ** attempt));
  }
}

export function exactUsageCost(usage) {
  const details = usage?.input_tokens_details;
  const textInput = Number(details?.text_tokens ?? usage?.input_tokens ?? 0);
  const imageInput = Number(details?.image_tokens ?? 0);
  const output = Number(usage?.output_tokens ?? 0);
  return (textInput * TOKEN_PRICE.textInput) + (imageInput * TOKEN_PRICE.imageInput) + (output * TOKEN_PRICE.output);
}

async function requestImageOnce(config, { model, prompt, size, quality, background }) {
  const response = await fetchWithRetry(`${config.baseUrl}/images/generations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt, size, quality, output_format: 'png', background }),
  });
  const body = await response.json();
  const image = body?.data?.[0];
  let bytes;
  if (image?.b64_json) bytes = Buffer.from(image.b64_json, 'base64');
  else if (image?.url) {
    const imageResponse = await fetchWithRetry(image.url, { method: 'GET' });
    bytes = Buffer.from(await imageResponse.arrayBuffer());
  } else throw new Error('生图响应缺少 data[0].b64_json 或 data[0].url');
  if (!bytes.length) throw new Error('生图响应为空');
  return { bytes, usage: body?.usage ?? {}, revisedPrompt: image?.revised_prompt ?? null, background };
}

async function getBackendConfig(flags) {
  const backend = backendFlag(flags);
  if (backend === 'magpie') return { backend: 'magpie' };
  const apiConfig = await getApiConfig();
  return { backend: 'openai', ...apiConfig };
}

class MagpieError extends Error {
  constructor(message, { unsupportedBackground = false, retryable = true } = {}) {
    super(message);
    this.unsupportedBackground = unsupportedBackground;
    this.retryable = retryable;
  }
}

function isUnsupportedBackgroundMessage(message) {
  return /background|transparent|透明/i.test(String(message ?? ''));
}

function parseJsonPayload(raw) {
  if (raw && typeof raw === 'object') return raw;
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('Magpie 返回为空');
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        // fall through to error below
      }
    }
    throw new Error(`Magpie 输出不是合法 JSON：${redact(text).slice(0, 300)}`);
  }
}

function extractAsyncJobId(payload, combinedText) {
  const directCandidates = [
    payload?.id,
    payload?.generation_id,
    payload?.generationId,
    payload?.job_id,
    payload?.jobId,
    payload?.task_id,
    payload?.taskId,
    payload?._meta?.id,
    payload?._meta?.generation_id,
    payload?._meta?.generationId,
    payload?._meta?.['usemagpie.ai/generation_id'],
  ];
  for (const candidate of directCandidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  const text = String(combinedText ?? '').trim();
  if (!text) return null;
  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const inner = JSON.parse(text);
      const nested = extractAsyncJobId(inner, '');
      if (nested) return nested;
    } catch {
      // ignore non-JSON text
    }
  }
  const patterns = [
    /generation_result\s+(?:--id(?:=|\s+))?["'`]?([A-Za-z0-9][A-Za-z0-9._:-]{2,})["'`]?/i,
    /generation_result\s*\(\s*(?:id\s*[:=]\s*)?["'`]([A-Za-z0-9][A-Za-z0-9._:-]{2,})["'`]\s*\)/i,
    /\b(?:generation[_-]?id|job[_-]?id|task[_-]?id)\s*(?:is\s+|:|=)\s*["'`]?([A-Za-z0-9][A-Za-z0-9._:-]{2,})["'`]?/i,
    /\bid\s*(?::|=)\s*["'`]?([A-Za-z0-9][A-Za-z0-9._:-]{2,})["'`]?/i,
    /\bwith\s+id\s+["'`]?([A-Za-z0-9][A-Za-z0-9._:-]{2,})["'`]?/i,
  ];
  const stopWords = new Set(['still', 'being', 'ready', 'wait', 'pending', 'running', 'not', 'the', 'for', 'with', 'use', 'call', 'null', 'undefined', 'true', 'false']);
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      const cleaned = match[1].replace(/[.,;)\]]+$/, '');
      if (cleaned && !stopWords.has(cleaned.toLowerCase())) return cleaned;
    }
  }
  return null;
}

export function parseMagpieImageResponse(raw) {
  const payload = parseJsonPayload(raw);
  const content = Array.isArray(payload?.content) ? payload.content : [];
  const textParts = content
    .filter((entry) => entry && entry.type === 'text' && typeof entry.text === 'string' && entry.text.trim())
    .map((entry) => entry.text.trim());
  const text = textParts.join('\n');

  if (payload?.isError === true || payload?.error) {
    const errorMessage = typeof payload.error === 'string'
      ? payload.error
      : payload.error?.message || text || 'Magpie 工具返回错误';
    return {
      status: 'error',
      message: redact(errorMessage),
      text,
      unsupportedBackground: isUnsupportedBackgroundMessage(errorMessage),
    };
  }

  const metaFiles = Array.isArray(payload?._meta?.['usemagpie.ai/files'])
    ? payload._meta['usemagpie.ai/files']
    : [];
  const fileEntry = metaFiles.find((entry) => entry && typeof entry.url === 'string' && entry.url.trim());
  const contentUrlEntry = content.find(
    (entry) => entry && typeof (entry.url ?? entry.uri) === 'string' && /^https?:\/\//i.test(String(entry.url ?? entry.uri).trim()),
  );
  const fallbackUrl = fileEntry?.url?.trim()
    || (contentUrlEntry ? String(contentUrlEntry.url ?? contentUrlEntry.uri).trim() : null)
    || (typeof payload?.url === 'string' && payload.url.trim() ? payload.url.trim() : null);

  const imageEntry = content.find(
    (entry) => entry && entry.type === 'image' && typeof entry.data === 'string' && entry.data.trim().length > 0,
  );
  if (imageEntry) {
    const stripped = imageEntry.data.trim().replace(/^data:[^;]+;base64,/i, '');
    return {
      status: 'ready',
      source: 'base64',
      data: stripped,
      mimeType: imageEntry.mimeType || 'image/png',
      url: fallbackUrl,
      text,
    };
  }

  if (fallbackUrl) {
    return {
      status: 'ready',
      source: 'url',
      url: fallbackUrl,
      mimeType: fileEntry?.mimeType || contentUrlEntry?.mimeType || 'image/png',
      text,
    };
  }

  const asyncId = extractAsyncJobId(payload, text);
  if (asyncId) {
    return {
      status: 'pending',
      id: asyncId,
      text,
    };
  }

  return {
    status: 'error',
    message: redact(text || 'Magpie 响应缺少图片数据、文件 URL 或异步任务 ID'),
    text,
    unsupportedBackground: isUnsupportedBackgroundMessage(text),
  };
}

async function defaultExecMagpie(args) {
  try {
    const { stdout } = await execFileAsync('magpie', args, {
      maxBuffer: MAGPIE_MAX_BUFFER,
      windowsHide: true,
      timeout: MAGPIE_EXEC_TIMEOUT_MS,
      encoding: 'utf8',
    });
    return stdout;
  } catch (error) {
    const stdout = typeof error?.stdout === 'string' ? error.stdout.trim() : '';
    if (stdout) {
      try {
        parseJsonPayload(stdout);
        return stdout;
      } catch {
        // stdout wasn't JSON, surface error below
      }
    }
    const stderr = typeof error?.stderr === 'string' ? error.stderr.trim() : '';
    const detail = redact(stderr || stdout || error?.message || String(error)).slice(0, 800);
    throw new MagpieError(`Magpie CLI 执行失败：${detail}`, {
      unsupportedBackground: isUnsupportedBackgroundMessage(detail),
      retryable: !isUnsupportedBackgroundMessage(detail) && error?.code !== 'ENOENT',
    });
  }
}

async function execMagpieWithRetry(args, {
  execMagpie = defaultExecMagpie,
  retries = MAGPIE_MAX_RETRIES,
  retryBaseDelayMs = 1_000,
} = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const stdout = await execMagpie(args);
      const parsed = parseMagpieImageResponse(stdout);
      if (parsed.status === 'error') {
        const retryable = !parsed.unsupportedBackground
          && !/unknown parameter|missing required|not configured|unknown model/i.test(parsed.message);
        throw new MagpieError(parsed.message, {
          unsupportedBackground: parsed.unsupportedBackground,
          retryable,
        });
      }
      return parsed;
    } catch (error) {
      const retryable = error instanceof MagpieError ? error.retryable : true;
      if (!retryable || attempt >= retries) throw error;
      if (retryBaseDelayMs > 0) await delay(retryBaseDelayMs * (2 ** attempt));
    }
  }
}

async function generateViaMagpieOnce({
  prompt,
  model,
  size,
  quality,
  background,
  referenceImage = null,
  execMagpie = defaultExecMagpie,
  fetchImpl = null,
  retries = MAGPIE_MAX_RETRIES,
  retryBaseDelayMs = 1_000,
  pollIntervalMs = MAGPIE_POLL_INTERVAL_MS,
  maxPollAttempts = MAGPIE_MAX_POLL_ATTEMPTS,
}) {
  const args = buildMagpieGenerateArgs({
    prompt,
    model,
    size,
    quality,
    background,
    referenceImage,
  });

  let parsed = await execMagpieWithRetry(args, { execMagpie, retries, retryBaseDelayMs });

  let pollAttempt = 0;
  while (parsed.status === 'pending') {
    pollAttempt += 1;
    if (pollAttempt > maxPollAttempts) {
      throw new MagpieError(`Magpie 异步生图轮询超时（id=${parsed.id}，已轮询 ${maxPollAttempts} 次）`, {
        retryable: false,
      });
    }
    if (pollIntervalMs > 0) await delay(pollIntervalMs);
    parsed = await execMagpieWithRetry(
      ['tool', 'generation_result', '--id', parsed.id, '--json'],
      { execMagpie, retries, retryBaseDelayMs },
    );
  }

  let bytes;
  if (parsed.source === 'base64') {
    bytes = Buffer.from(parsed.data, 'base64');
  } else if (parsed.source === 'url') {
    const response = fetchImpl
      ? await fetchImpl(parsed.url, { method: 'GET' })
      : await fetchWithRetry(parsed.url, { method: 'GET' }, retries);
    if (fetchImpl && !response.ok) {
      throw new MagpieError(`Magpie 图片 URL 下载失败：HTTP ${response.status}`, { retryable: true });
    }
    bytes = Buffer.from(await response.arrayBuffer());
  } else {
    throw new MagpieError('Magpie 生图结果缺少可用图片内容', { retryable: false });
  }
  if (!bytes.length) throw new MagpieError('Magpie 生图响应为空', { retryable: true });

  return {
    bytes,
    usage: {},
    revisedPrompt: null,
    background: background || 'opaque',
    backend: 'magpie',
    providerModel: model,
  };
}

export async function generateViaMagpie(options) {
  const {
    prompt,
    model,
    size,
    quality,
    background,
    referenceImage = null,
    execMagpie = defaultExecMagpie,
    fetchImpl = null,
    retries = MAGPIE_MAX_RETRIES,
    retryBaseDelayMs = 1_000,
    pollIntervalMs = MAGPIE_POLL_INTERVAL_MS,
    maxPollAttempts = MAGPIE_MAX_POLL_ATTEMPTS,
  } = options;
  const providerModel = resolveModelSpec(model, { backend: 'magpie' }).providerModel;
  try {
    return {
      ...(await generateViaMagpieOnce({
        prompt,
        model: providerModel,
        size,
        quality,
        background,
        referenceImage,
        execMagpie,
        fetchImpl,
        retries,
        retryBaseDelayMs,
        pollIntervalMs,
        maxPollAttempts,
      })),
      transparentFallback: false,
    };
  } catch (error) {
    const mayFallback = background === 'transparent'
      && ((error instanceof MagpieError && error.unsupportedBackground) || isUnsupportedBackgroundMessage(error?.message));
    if (!mayFallback) throw error;
    console.warn(`Magpie 模型 ${providerModel} 不接受透明背景，改用 opaque，后处理将自动抠除白底。`);
    return {
      ...(await generateViaMagpieOnce({
        prompt,
        model: providerModel,
        size,
        quality,
        background: 'opaque',
        referenceImage,
        execMagpie,
        fetchImpl,
        retries,
        retryBaseDelayMs,
        pollIntervalMs,
        maxPollAttempts,
      })),
      transparentFallback: true,
      requestedBackground: 'transparent',
    };
  }
}

async function requestImage(config, options) {
  if (config?.backend === 'magpie') {
    return generateViaMagpie(options);
  }
  if (options.referenceImage) {
    throw new Error('--reference-dir 参考图生图仅支持 --backend magpie');
  }
  try {
    return { ...(await requestImageOnce(config, options)), transparentFallback: false, backend: 'openai' };
  } catch (error) {
    const mayFallback = options.background === 'transparent'
      && error instanceof HttpError
      && [400, 404, 422].includes(error.status)
      && /background|transparent|unsupported|invalid|不支持|透明/i.test(error.message);
    if (!mayFallback) throw error;
    console.warn(`模型 ${options.model} 不接受透明背景，改用 opaque，后处理将自动抠除白底。`);
    return {
      ...(await requestImageOnce(config, { ...options, background: 'opaque' })),
      transparentFallback: true,
      requestedBackground: 'transparent',
      backend: 'openai',
    };
  }
}

async function appendUsage(row) {
  await mkdir(CACHE_DIR, { recursive: true });
  await appendFile(USAGE_FILE, `${JSON.stringify({ ts: new Date().toISOString(), ...row })}\n`, 'utf8');
}

function catalogDocument() {
  return {
    schemaVersion: POI_VISUALS_SCHEMA_VERSION,
    contentScope: POI_VISUALS_CONTENT_SCOPE,
    factualSource: POI_VISUALS_FACTUAL_SOURCE,
    aliases: AUDIO_GUIDE_ALIASES,
    ...catalog,
  };
}

async function dumpCatalogCommand() {
  await atomicWriteJson(CATALOG_FILE, catalogDocument());
  console.log(`已写出包 4 清册：${path.relative(ROOT, CATALOG_FILE)}（80 明信片 + 39 朱印）`);
}

async function estimateCommand(flags) {
  const quality = qualityFlag(flags);
  const tier1Candidates = positiveInteger(flags['tier1-candidates'], 2, '--tier1-candidates');
  const tier2Candidates = positiveInteger(flags['tier2-candidates'], 1, '--tier2-candidates');
  const postcardEstimate = OUTPUT_TOKEN_ESTIMATES['1536x1024'][quality] * TOKEN_PRICE.output;
  const stampEstimate = OUTPUT_TOKEN_ESTIMATES['1024x1024'][quality] * TOKEN_PRICE.output;
  const defaultPostcards = (39 * tier1Candidates) + (41 * tier2Candidates);
  const defaultStamps = 39 * tier1Candidates;
  console.log(`包 4 离线估算（quality=${quality}）：单套 80 张明信片 + 39 枚朱印；两模型采用相同 token 费率作预算参考，实际费用以 usage 为准。`);
  console.log('模型\t明信片\t朱印\t单套张数\t单套预估USD\t默认候选张数\t默认候选预估USD');
  for (const model of DEFAULT_MODELS) {
    const baseCost = (80 * postcardEstimate) + (39 * stampEstimate);
    const candidateCost = (defaultPostcards * postcardEstimate) + (defaultStamps * stampEstimate);
    console.log(`${model}\t80\t39\t119\t$${baseCost.toFixed(4)}\t${defaultPostcards + defaultStamps}\t$${candidateCost.toFixed(4)}`);
  }
  console.log(`默认候选：tier1=${tier1Candidates}，tier2=${tier2Candidates}；预算输出 token/张：1536x1024=${OUTPUT_TOKEN_ESTIMATES['1536x1024'][quality]}，1024x1024=${OUTPUT_TOKEN_ESTIMATES['1024x1024'][quality]}。`);
}

function assertPilotTargets() {
  for (const id of PILOT_POSTCARD_IDS) if (!postcardById.has(id)) throw new Error(`试跑明信片不在清册：${id}`);
  for (const id of PILOT_STAMP_IDS) if (!stampById.has(id)) throw new Error(`试跑朱印不在清册：${id}`);
}

async function generateToFile(config, {
  item,
  model,
  providerModel = model,
  quality,
  file,
  candidate = null,
  command,
  force = false,
  referenceImage = null,
  referenceSha256 = null,
}) {
  const basePrompt = candidatePrompt(item, candidate == null ? null : candidate - 1);
  const prompt = buildReferencePrompt(basePrompt, referenceImage, item?.id ?? null);
  const hash = promptHash(prompt);
  const kind = kindOf(item);
  const requestedBackground = kind === 'stamps' ? 'transparent' : 'opaque';
  const cacheKey = computeReferenceCacheKey({
    prompt,
    model,
    quality,
    background: requestedBackground,
    referenceSha256,
  });
  const metaFile = `${file}.meta.json`;
  const previous = await readJson(metaFile);
  const referenceMatches = referenceSha256
    ? previous?.referenceSha256 === referenceSha256 && previous?.cacheKey === cacheKey
    : !previous?.referenceSha256;
  const cacheValid = !force && fs.existsSync(file)
    && previous?.promptHash === hash
    && previous?.model === model
    && previous?.quality === quality
    && previous?.requestedBackground === requestedBackground
    && referenceMatches;
  if (cacheValid) {
    return { skipped: true, usage: previous.usage ?? {}, costUsd: previous.costUsd ?? exactUsageCost(previous.usage), meta: previous };
  }
  const result = await requestImage(config, {
    model: providerModel,
    prompt,
    size: item.size,
    quality,
    background: requestedBackground,
    referenceImage,
  });
  const backend = config?.backend ?? 'openai';
  const costUsd = backend === 'magpie' ? 0 : exactUsageCost(result.usage);
  const meta = {
    id: item.id,
    safeId: item.safeId,
    kind,
    candidate,
    model,
    providerModel: result.providerModel ?? providerModel,
    backend,
    quality,
    promptHash: hash,
    cacheKey,
    referenceImage: referenceImage ? path.relative(ROOT, referenceImage).replaceAll(path.sep, '/') : null,
    referenceSha256: referenceSha256 || null,
    prompt,
    size: item.size,
    outputFormat: 'png',
    requestedBackground,
    background: result.background,
    transparentFallback: result.transparentFallback,
    revisedPrompt: result.revisedPrompt,
    usage: result.usage,
    costUsd,
    generatedAt: new Date().toISOString(),
  };
  await atomicWrite(file, result.bytes);
  await atomicWriteJson(metaFile, meta);
  await appendUsage({
    cmd: command,
    backend,
    id: item.id,
    kind,
    candidate,
    model,
    providerModel: meta.providerModel,
    quality,
    promptHash: hash,
    cacheKey,
    referenceSha256: referenceSha256 || null,
    inputTokens: Number(result.usage?.input_tokens ?? 0),
    outputTokens: Number(result.usage?.output_tokens ?? 0),
    costUsd,
  });
  return { skipped: false, usage: result.usage, costUsd, meta };
}

async function pilotCommand(flags) {
  assertPilotTargets();
  const quality = qualityFlag(flags);
  const models = String(flags.models ?? DEFAULT_MODELS.join(',')).split(',').map((value) => value.trim()).filter(Boolean);
  if (!models.length || new Set(models).size !== models.length) throw new Error('--models 至少指定一个模型且不得重复');
  const items = [
    ...PILOT_POSTCARD_IDS.map((id) => postcardById.get(id)),
    ...PILOT_STAMP_IDS.map((id) => stampById.get(id)),
  ];
  const config = await getBackendConfig(flags);
  const records = [];
  for (const model of models) for (const item of items) {
    const spec = resolveModelSpec(model, {
      backend: config.backend,
      cacheModel: models.length === 1 ? flags['cache-model'] : null,
    });
    const kind = kindOf(item) === 'postcards' ? 'postcard' : 'stamp';
    const file = path.join(PILOT_DIR, 'raw', spec.cacheDirName, `${kind}-${item.safeId}.png`);
    const result = await generateToFile(config, {
      item,
      model: spec.cacheModel,
      providerModel: spec.providerModel,
      quality,
      file,
      command: 'pilot',
      force: Boolean(flags.force),
    });
    records.push({
      id: item.id,
      safeId: item.safeId,
      kind,
      model: spec.cacheModel,
      providerModel: spec.providerModel,
      backend: result.meta.backend ?? config.backend,
      quality,
      size: item.size,
      file: path.relative(ROOT, file).replaceAll(path.sep, '/'),
      skipped: result.skipped,
      background: result.meta.background,
      transparentFallback: Boolean(result.meta.transparentFallback),
      usage: result.usage,
      outputTokens: Number(result.usage?.output_tokens ?? 0),
      costUsd: result.costUsd,
    });
    console.log(`${result.skipped ? '跳过缓存' : '已生成'}：${spec.cacheModel} [${config.backend}] ${kind} ${item.id}；$${result.costUsd.toFixed(6)}`);
  }
  const byModelSize = {};
  for (const model of models) for (const size of ['1536x1024', '1024x1024']) {
    const spec = resolveModelSpec(model, {
      backend: config.backend,
      cacheModel: models.length === 1 ? flags['cache-model'] : null,
    });
    const rows = records.filter((row) => row.model === spec.cacheModel && row.size === size);
    const totalCostUsd = rows.reduce((sum, row) => sum + row.costUsd, 0);
    const totalOutputTokens = rows.reduce((sum, row) => sum + row.outputTokens, 0);
    byModelSize[`${spec.cacheModel}|${size}`] = {
      model: spec.cacheModel,
      size,
      count: rows.length,
      totalOutputTokens,
      averageOutputTokens: rows.length ? totalOutputTokens / rows.length : 0,
      totalCostUsd,
      averageImageUsd: rows.length ? totalCostUsd / rows.length : 0,
    };
  }
  await atomicWriteJson(path.join(PILOT_DIR, 'pilot-cost-report.json'), {
    generatedAt: new Date().toISOString(),
    backend: config.backend,
    tokenPricePerMillionUsd: { textInput: 5, imageInput: 8, output: 30 },
    records,
    byModelSize,
    totalCostUsd: records.reduce((sum, row) => sum + row.costUsd, 0),
  });
  for (const summary of Object.values(byModelSize)) {
    console.log(`真实核算 [${summary.model} ${summary.size}]：${summary.count} 张，output_tokens=${summary.totalOutputTokens}，均价 $${summary.averageImageUsd.toFixed(6)}`);
  }
}

export function selectedRunItems(flags = {}) {
  const kind = flags.kind ?? 'all';
  if (!['postcards', 'stamps', 'all'].includes(kind)) throw new Error('--kind 仅支持 postcards、stamps 或 all');
  const items = kind === 'all' ? allItems : catalog[kind];
  if (!flags.ids) return items;
  const ids = String(flags.ids).split(',').map((value) => value.trim()).filter(Boolean);
  if (!ids.length) throw new Error('--ids 不得为空');
  const byId = new Map();
  for (const item of items) {
    for (const key of new Set([item.id, item.safeId])) {
      let bucket = byId.get(key);
      if (!bucket) {
        bucket = [];
        byId.set(key, bucket);
      }
      bucket.push(item);
    }
  }
  const selected = ids.flatMap((id) => {
    const matched = byId.get(id);
    if (!matched?.length) throw new Error(`ID 不在当前 --kind 清册：${id}`);
    return matched;
  });
  return [...new Map(selected.map((item) => [`${kindOf(item)}:${item.id}`, item])).values()];
}

async function runCommand(flags) {
  const config = await getBackendConfig(flags);
  const spec = resolveModelSpec(flags.model ?? 'gpt-image-2', {
    backend: config.backend,
    cacheModel: flags['cache-model'] ?? null,
  });
  const quality = qualityFlag(flags);
  const tier1Candidates = positiveInteger(flags['tier1-candidates'], 2, '--tier1-candidates');
  const tier2Candidates = positiveInteger(flags['tier2-candidates'], 1, '--tier2-candidates');
  const concurrency = positiveInteger(flags.concurrency, 4, '--concurrency');
  const items = selectedRunItems(flags);
  const referenceMap = resolveReferenceImagesForItems(items, flags['reference-dir']);
  const tasks = items.flatMap((item) => {
    const count = item.tier === 1 ? tier1Candidates : tier2Candidates;
    return Array.from({ length: count }, (_, index) => ({ item, candidate: index + 1 }));
  });
  if (!tasks.length) throw new Error('没有匹配的生图任务');
  let cursor = 0;
  let completed = 0;
  let totalCostUsd = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const task = tasks[cursor++];
      const kind = kindOf(task.item);
      const ref = referenceMap.get(task.item.safeId) ?? null;
      const filename = buildRawCandidateFilename(task.item.safeId, task.candidate, ref?.sha256 ?? null);
      const file = path.join(CACHE_DIR, 'raw', kind, spec.cacheDirName, filename);
      const result = await generateToFile(config, {
        item: task.item,
        model: spec.cacheModel,
        providerModel: spec.providerModel,
        quality,
        file,
        candidate: task.candidate,
        command: 'run',
        force: Boolean(flags.force),
        referenceImage: ref?.path ?? null,
        referenceSha256: ref?.sha256 ?? null,
      });
      completed += 1;
      totalCostUsd += result.costUsd;
      console.log(`[${completed}/${tasks.length}] ${result.skipped ? '跳过' : '完成'} ${kind}/${task.item.id} c${task.candidate} [${config.backend}]；$${result.costUsd.toFixed(6)}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  console.log(`批量生图完成（backend=${config.backend}，providerModel=${spec.providerModel}，cache=${spec.cacheDirName}）：${completed}/${tasks.length} 张可用原图；本次（含缓存）核算 $${totalCostUsd.toFixed(6)}。`);
}

async function main() {
  const { positional, flags } = parseFlags(process.argv.slice(2));
  const command = flags.estimate ? 'estimate' : flags.pilot ? 'pilot' : flags['dump-catalog'] ? 'dump-catalog' : positional;
  if (command === 'estimate') await estimateCommand(flags);
  else if (command === 'dump-catalog') await dumpCatalogCommand();
  else if (command === 'pilot') await pilotCommand(flags);
  else if (command === 'run') await runCommand(flags);
  else throw new Error('用法：--estimate；--dump-catalog；--pilot [--models a,b] [--backend openai|magpie]；run [--kind postcards|stamps|all] [--ids a,b] [--reference-dir <dir>] [--model gpt-image-2] [--backend openai|magpie] [--cache-model gpt-image-2]');
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(redact(error?.stack ?? error));
    process.exitCode = 1;
  });
}
