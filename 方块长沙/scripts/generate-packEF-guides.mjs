import fs from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { MODEL_PRICING, estimateCostUsd } from './lib/poi-narratives-validator.mjs';
import { estimateTtsCostUsd } from './lib/pack2-validator.mjs';
import {
  AUDIO_GUIDE_ALIASES,
  PACKA_CONTENT_SCOPE,
  PACKA_DEFAULT_TEXT_MODEL,
  PACKA_DEFAULT_TTS_MODEL,
  PACKA_FACTUAL_SOURCE,
  PACKA_SECONDS_PER_CHAR,
  PACKEF_CHAPTER_SPECS,
  PACKEF_EN_PROMPT_MAX_WORDS,
  PACKEF_EN_PROMPT_MIN_WORDS,
  PACKEF_PROMPT_VERSION,
  PACKEF_SCHEMA_VERSION,
  countEnglishWords,
  estimatePackEFCostUsd,
  loadPackEFCatalog,
  sha256Hex,
  validatePackEFDraft,
} from './lib/packEF-guides-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'packEF-guides');
const SCRIPTS_DIR = path.join(CACHE_DIR, 'scripts');
const BATCH_DIR = path.join(CACHE_DIR, 'batches');
const BATCH_STATE_FILE = path.join(CACHE_DIR, 'batch-state.json');
const REJECTED_FILE = path.join(CACHE_DIR, 'rejected.jsonl');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const V2_MANIFEST_FILE = path.join(ROOT, 'data', 'audio-guides-v2.json');
const EN_MANIFEST_FILE = path.join(ROOT, 'data', 'audio-guides-en.json');

const activeSecrets = [];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function redact(value) {
  let text = String(value ?? '');
  for (const secret of activeSecrets) {
    if (secret) text = text.split(secret).join('[REDACTED]');
  }
  return text
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, '[REDACTED]');
}

async function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, 'utf8'));
}

async function atomicWrite(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  const tempFile = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tempFile, content, { encoding: 'utf8' });
  await rename(tempFile, file);
}

async function atomicWriteJson(file, value) {
  await atomicWrite(file, `${JSON.stringify(value, null, 2)}\n`);
}

function parseEnvText(text) {
  const values = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const sep = line.indexOf('=');
    const key = line.slice(0, sep).replace(/\s+/g, '');
    let value = line.slice(sep + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1).trim();
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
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
      try {
        values = parseEnvText(await readFile(file, 'utf8'));
      } catch {
        continue;
      }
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

function resolvePricingModel(model) {
  if (typeof model !== 'string' || !model) return null;
  if (MODEL_PRICING[model]) return model;
  return Object.keys(MODEL_PRICING)
    .sort((a, b) => b.length - a.length)
    .find((key) => model.startsWith(`${key}-`)) ?? null;
}

function usageCostUsd(model, usage, batch = false) {
  const pricingModel = resolvePricingModel(model);
  if (!pricingModel) return 0;
  return estimateCostUsd({
    model: pricingModel,
    count: 1,
    batch,
    avgInputTokens: usage?.prompt_tokens ?? 0,
    avgOutputTokens: usage?.completion_tokens ?? 0,
  });
}

async function appendUsage(row) {
  await mkdir(CACHE_DIR, { recursive: true });
  await appendFile(USAGE_FILE, `${JSON.stringify({ ts: new Date().toISOString(), ...row })}\n`, 'utf8');
}

async function appendRejected(rows) {
  if (!rows.length) return;
  await mkdir(CACHE_DIR, { recursive: true });
  await appendFile(REJECTED_FILE, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, 'utf8');
}

async function apiRequest(config, { cmd, route, method = 'GET', body, form, text = false, model, batchId = null, key = null }) {
  const headers = { Authorization: `Bearer ${config.apiKey}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(`${config.baseUrl}${route}`, {
      method,
      headers,
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
  } catch (error) {
    throw new Error(redact(error?.message ?? error));
  }
  const responseText = await response.text();
  let data = null;
  if (!text) {
    try {
      data = JSON.parse(responseText);
    } catch {
      data = null;
    }
  }
  if (data?.usage) {
    await appendUsage({
      cmd,
      model: data?.model ?? model,
      key,
      batchId,
      promptTokens: data.usage.prompt_tokens ?? 0,
      completionTokens: data.usage.completion_tokens ?? 0,
      estimatedUsd: usageCostUsd(data?.model ?? model, data.usage, false),
    });
  }
  if (!response.ok) {
    throw new HttpError(response.status, `OpenAI HTTP ${response.status}: ${redact(responseText).slice(0, 800)}`);
  }
  return text ? responseText : data;
}

async function apiWithRetry(config, options, retries = 4) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await apiRequest(config, options);
    } catch (error) {
      const retryable = error instanceof HttpError && [429, 500, 502, 503, 504].includes(error.status);
      if (!retryable || attempt >= retries) throw error;
      await delay(600 * (2 ** attempt));
    }
  }
}

async function speechWithRetry(config, body, retries = 4) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch(`${config.baseUrl}/audio/speech`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const detail = redact(await response.text()).slice(0, 800);
        throw new HttpError(response.status, `OpenAI HTTP ${response.status}: ${detail}`);
      }
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      const retryable = error instanceof HttpError && [429, 500, 502, 503, 504].includes(error.status);
      if (!retryable || attempt >= retries) {
        if (error instanceof HttpError) throw error;
        throw new Error(redact(error?.message ?? error));
      }
      await delay(600 * (2 ** attempt));
    }
  }
}

const GUIDE_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    transcript: {
      type: 'string',
      description: 'A single-paragraph spoken cultural guide, without Markdown, URLs, cliches, or unsupported factual claims.',
    },
    ttsInstructions: {
      type: 'string',
      description: 'Concise delivery directions for the TTS voice, covering pace, warmth, pauses, and atmosphere, on one line.',
    },
  },
  required: ['transcript', 'ttsInstructions'],
};

function promptForItem(item) {
  if (item.language === 'en') {
    const stopFocus = item.chapter === 'en-stop'
      ? 'This is a scenic-route observation stop. Ground the account in the named stop, its parent scenic area, changing views, terrain, planting, and the experience of walking, without inventing a route or an entrance.'
      : 'This is a standalone cultural guide to a Changsha landmark. Choose a precise angle suited to the place: urban form, landscape, local memory, architecture seen from public space, or the supplied cultural context.';
    return `You are an exceptional English-language cultural audio writer with a deep feel for Changsha and Hunan. Write idiomatic, elegant, natural spoken English, never translated-sounding Chinese and never tourism-copywriting filler. ${stopFocus}

Length and delivery:
- transcript: aim for ${PACKEF_EN_PROMPT_MIN_WORDS}–${PACKEF_EN_PROMPT_MAX_WORDS} words; the hard accepted range is ${item.minWords}–${item.maxWords} words. One paragraph, no heading, no bullets, no line breaks.
- Open with a place-specific observation, not a generic welcome. Avoid "Welcome to", "step back in time", "hidden gem", "journey through time", "rich tapestry", "must-see", "immerse yourself", and similar stock phrases.
- ttsInstructions: natural English directions for voice ${item.voice}, including pace, tone, pauses, and restraint, on one line.

Factual contract (zero tolerance):
Use only the supplied place metadata and tone reference. Never invent or mention ticket prices, admission charges, free entry, reservations, opening or closing hours, GPS coordinates, street numbers, transit routes or exits, exact distances, dimensions, areas, elevations, floor counts, entrance directions, unverified interiors, shops, brands, or claims of an exact reconstruction. Do not assert an A-level rating unless it exactly matches the supplied grade. Use only supplied district facts. Translate or transliterate names naturally, but do not fabricate official English titles.`;
  }

  const chapterFocus = item.chapter === 'night'
    ? '【暮色/夜游二章定位】聚焦黄昏转入夜色时的光影变化、灯火层次、水岸或街巷的松弛夜韵，适合慢步聆听。'
    : '【风物深读三章定位】深入一层讲湖湘历史文脉、风物意象与城市肌理，信息密度更高但依旧保持口语温润克制，不堆砌百科术语。';
  return `你是熟悉长沙城市气质与湖湘人文的中文语音导览总撰稿人。所有输出仅用于表达性文化导览，必须遵守事实红线。

${chapterFocus}

【字数与风格】
1. transcript 目标约 ${item.targetChars} 字，硬性字数区间 ${item.minChars}–${item.maxChars} 字（含中文标点），单段成文，不换行，不加标题或分点。
2. 严禁套话与广播腔，包括“欢迎来到”“不妨放慢脚步”“仿佛穿越时空”“亲爱的游客”“美不胜收”“网红打卡”“必去景点”等。
3. ttsInstructions 给出 24–120 字的中文朗读导演指令，贴合声线 ${item.voice} 与本章节气氛，自然具体。

【事实红线（零容忍）】
严禁编造或提及：票价/门票/收费/免费开放/预约、开放时间/营业时间/闭馆时刻、经纬度坐标、门牌号、公交地铁路线或出口、精确尺寸/面积/海拔/楼层/台阶数、具体方位大门入口、1:1完整还原或入内参观断言、商业品牌或不存在的店铺、URL、Markdown。grade 为空时严禁任何 A 级评级；非空时只能写与输入完全一致的评级。行政区名称只能使用输入 districts 中列出的区县。`;
}

function buildDraftChatBody(model, item, repairErrors = null) {
  const repairNote = repairErrors?.length
    ? `\nThe previous draft failed validation. Rewrite the complete JSON and fix every issue: ${repairErrors.map((error) => `${error.code} ${error.field}: ${error.message}`).join('; ')}`
    : '';
  const payload = {
    pack: item.pack,
    chapter: item.chapter,
    language: item.language,
    voice: item.voice,
    target: item.language === 'en'
      ? { words: item.targetWords, allowedWords: [item.minWords, item.maxWords] }
      : { characters: item.targetChars, allowedCharacters: [item.minChars, item.maxChars] },
    place: item.safeInput,
    toneReference: item.toneReference,
  };
  return {
    model,
    messages: [
      { role: 'system', content: promptForItem(item) },
      { role: 'user', content: `Source metadata and style reference (do not copy the reference):\n${JSON.stringify(payload)}${repairNote}` },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'packEF_guide_script', strict: true, schema: GUIDE_RESPONSE_SCHEMA },
    },
  };
}

function parseStructuredDraft(body) {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('模型响应缺少 JSON 内容');
  return JSON.parse(content);
}

function scriptCachePath(item) {
  return path.join(SCRIPTS_DIR, item.pack, item.chapter, `${item.safeId}.json`);
}

function audioOutputPath(item) {
  return path.join(ROOT, ...item.audioPath.split('/'));
}

async function readCachedScript(item) {
  return readJson(scriptCachePath(item), null);
}

function isReusableCachedScript(record, item) {
  if (!record || record.key !== item.key) return false;
  if (record.meta?.promptVersion !== PACKEF_PROMPT_VERSION) return false;
  if (record.meta?.sourceHash !== item.sourceHash) return false;
  if (record.scriptHash !== sha256Hex(record.transcript ?? '')) return false;
  return validatePackEFDraft(item, record).ok;
}

function buildCachedScriptRecord(item, draft, { model, mode, batchId = null }) {
  return {
    key: item.key,
    pack: item.pack,
    chapter: item.chapter,
    language: item.language,
    sourceKind: item.sourceKind,
    sourceId: item.sourceId,
    safeId: item.safeId,
    name: item.name,
    voice: item.voice,
    transcript: draft.transcript,
    ttsInstructions: draft.ttsInstructions,
    scriptHash: sha256Hex(draft.transcript),
    meta: {
      promptVersion: PACKEF_PROMPT_VERSION,
      sourceHash: item.sourceHash,
      model,
      mode,
      batchId,
      generatedAt: new Date().toISOString(),
    },
  };
}

async function generateOneRealtime({ config, item, model, cmd, initialRepair = null, maxRetries = 2 }) {
  let repair = initialRepair;
  let validation = null;
  let record = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const body = await apiWithRetry(config, {
      cmd,
      route: '/chat/completions',
      method: 'POST',
      body: buildDraftChatBody(model, item, repair),
      model,
      key: item.key,
    });
    try {
      const draft = parseStructuredDraft(body);
      validation = validatePackEFDraft(item, draft);
      record = buildCachedScriptRecord(item, draft, { model: body?.model ?? model, mode: cmd });
      if (validation.ok) return { record, validation, attempts: attempt + 1 };
      repair = validation.errors;
    } catch (error) {
      record = null;
      validation = { ok: false, errors: [{ code: 'R1', field: 'content', message: `JSON 解析失败：${redact(error.message)}` }] };
      repair = validation.errors;
    }
  }
  return { record, validation, attempts: maxRetries + 1 };
}

function estimatedDurationSeconds(item, transcript) {
  const seconds = item.language === 'en'
    ? countEnglishWords(transcript) / 2.5
    : [...transcript].length * PACKA_SECONDS_PER_CHAR;
  return Number(seconds.toFixed(2));
}

async function synthesizeOpus({ config, item, scriptRecord, ttsModel, outputFile, cmd }) {
  const body = {
    model: ttsModel,
    voice: item.voice,
    input: scriptRecord.transcript,
    response_format: 'opus',
  };
  if (ttsModel.startsWith('gpt-4o-mini-tts') && scriptRecord.ttsInstructions) {
    body.instructions = scriptRecord.ttsInstructions;
  }
  const bytesBuffer = await speechWithRetry(config, body);
  await atomicWrite(outputFile, bytesBuffer);
  const characters = [...scriptRecord.transcript].length;
  const durationSeconds = estimatedDurationSeconds(item, scriptRecord.transcript);
  const estimatedMinutes = durationSeconds / 60;
  const estimatedUsd = estimateTtsCostUsd({ ttsModel, characters, minutes: estimatedMinutes });
  await appendUsage({
    cmd,
    model: ttsModel,
    key: item.key,
    pack: item.pack,
    chapter: item.chapter,
    voice: item.voice,
    characters,
    estimatedMinutes,
    byteLength: bytesBuffer.length,
    estimatedUsd,
  });
  return {
    audioPath: item.audioPath,
    byteLength: bytesBuffer.length,
    sha256: sha256Hex(bytesBuffer),
    scriptHash: sha256Hex(scriptRecord.transcript),
    estimatedDurationSeconds: durationSeconds,
    estimatedUsd,
    ttsModel,
    voice: item.voice,
    generatedAt: new Date().toISOString(),
  };
}

async function estimateCommand(flags) {
  const catalog = loadPackEFCatalog(ROOT);
  const textModel = flags.model ?? PACKA_DEFAULT_TEXT_MODEL;
  const ttsModel = flags['tts-model'] ?? PACKA_DEFAULT_TTS_MODEL;
  const estimate = estimatePackEFCostUsd(catalog, { textModel, ttsModel, batch: true });
  console.log('=== 包 E/F：全城三章补完与英文双语导览（离线成本估算） ===');
  console.log(`包 E：${catalog.counts.packE} 条 = night ${catalog.counts.night} + deep ${catalog.counts.night ? catalog.counts.deep : 0}；补完 ${catalog.counts.remainingLocatedPois} 处，合并后 ${catalog.counts.threeChapterPoisAfterMerge} 处三章满配`);
  console.log(`包 F：${catalog.counts.packF} 条 = 核心地标 en ${catalog.counts.en} + 景区子站 en-stop ${catalog.counts.enStop}`);
  console.log(`合计：${catalog.counts.total} 条；包 E 合并后中文清单目录容量 ${catalog.counts.mergedManifestCatalogTotal} 条`);
  console.log(`文本模型：${textModel}（Batch 5折） | 语音模型：${ttsModel}（Ogg Opus）`);
  console.log('章节\t数量\t目标字/词\tBatch撰稿USD\tTTS USD\t小计USD\t预估时长(分)\t预估Opus(MB)');
  for (const chapter of Object.keys(PACKEF_CHAPTER_SPECS)) {
    const row = estimate.chapters[chapter];
    console.log(`${chapter}\t${row.count}\t${row.targetUnits}\t$${row.textUsd.toFixed(4)}\t$${row.ttsUsd.toFixed(4)}\t$${row.totalUsd.toFixed(4)}\t${row.minutes.toFixed(2)}\t${row.opusMb.toFixed(2)}`);
  }
  console.log(`合计\t${estimate.total.count}\t-\t$${estimate.total.textUsd.toFixed(4)}\t$${estimate.total.ttsUsd.toFixed(4)}\t$${estimate.total.totalUsd.toFixed(4)}\t${estimate.total.minutes.toFixed(2)}\t${estimate.total.opusMb.toFixed(2)}`);
}

function selectItemsByPack(catalog, packFlag = 'all') {
  const pack = String(packFlag ?? 'all').toUpperCase();
  if (pack === 'ALL') return catalog.items;
  if (pack === 'E' || pack === 'F') return catalog.byPack[pack];
  throw new Error('--pack 仅支持 E、F 或 all');
}

async function loadBatchState() {
  return readJson(BATCH_STATE_FILE, { schemaVersion: 1, batches: {} });
}

async function saveBatchState(state) {
  await atomicWriteJson(BATCH_STATE_FILE, state);
}

async function batchSubmitCommand(flags) {
  const model = flags.model ?? PACKA_DEFAULT_TEXT_MODEL;
  const maxPerBatch = Number(flags['batch-size'] ?? 200);
  if (!Number.isInteger(maxPerBatch) || maxPerBatch < 1) throw new Error('--batch-size 必须是正整数');
  const catalog = loadPackEFCatalog(ROOT);
  const scoped = selectItemsByPack(catalog, flags.pack ?? 'all');
  const state = await loadBatchState();
  const activeKeys = new Set();
  for (const batch of Object.values(state.batches ?? {})) {
    if (!['failed', 'expired', 'cancelled'].includes(batch.status) && !batch.collectedAt) {
      for (const key of batch.keys ?? []) activeKeys.add(key);
    }
  }

  const pending = [];
  for (const item of scoped) {
    if (!flags.force && activeKeys.has(item.key)) continue;
    const cached = await readCachedScript(item);
    if (!flags.force && isReusableCachedScript(cached, item)) continue;
    pending.push({ item, body: buildDraftChatBody(model, item) });
  }
  if (!pending.length) {
    console.log('无待提交条目，未读取密钥、未发起 API 请求');
    return;
  }

  const config = await getApiConfig();
  for (const pack of ['E', 'F']) {
    const packPending = pending.filter(({ item }) => item.pack === pack);
    for (let offset = 0; offset < packPending.length; offset += maxPerBatch) {
      const chunk = packPending.slice(offset, offset + maxPerBatch);
      const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-pack${pack}-${randomUUID().slice(0, 6)}`;
      const inputPath = path.join(BATCH_DIR, `${runId}-input.jsonl`);
      const jsonl = chunk.map(({ item, body }) => JSON.stringify({
        custom_id: item.key,
        method: 'POST',
        url: '/v1/chat/completions',
        body,
      })).join('\n');
      await atomicWrite(inputPath, `${jsonl}\n`);
      const form = new FormData();
      form.append('purpose', 'batch');
      form.append('file', new Blob([await readFile(inputPath)], { type: 'application/jsonl' }), path.basename(inputPath));
      const uploaded = await apiWithRetry(config, { cmd: 'batch-submit-upload', route: '/files', method: 'POST', form, model });
      const batch = await apiWithRetry(config, {
        cmd: 'batch-submit-create',
        route: '/batches',
        method: 'POST',
        model,
        body: { input_file_id: uploaded.id, endpoint: '/v1/chat/completions', completion_window: '24h' },
      });
      state.batches[batch.id] = {
        id: batch.id,
        runId,
        pack,
        model,
        count: chunk.length,
        keys: chunk.map(({ item }) => item.key),
        inputPath: path.relative(ROOT, inputPath).split(path.sep).join('/'),
        inputFileId: uploaded.id,
        outputFileId: batch.output_file_id ?? null,
        errorFileId: batch.error_file_id ?? null,
        status: batch.status,
        createdAt: new Date().toISOString(),
        collectedAt: null,
      };
      await saveBatchState(state);
      console.log(`已提交包 ${pack} 批次（${chunk.length} 条）：${batch.id} [${batch.status}]`);
    }
  }
}

async function batchStatusCommand(flags) {
  const state = await loadBatchState();
  const allowed = new Set(selectItemsByPack(loadPackEFCatalog(ROOT), flags.pack ?? 'all').map((item) => item.key));
  const batchIds = flags['batch-id']
    ? [String(flags['batch-id'])]
    : Object.keys(state.batches ?? {}).filter((id) => (state.batches[id].keys ?? []).some((key) => allowed.has(key)));
  if (!batchIds.length) {
    console.log('没有符合范围的已提交批次');
    return;
  }
  const config = await getApiConfig();
  const rows = [];
  for (const batchId of batchIds) {
    const meta = state.batches[batchId] ?? {};
    const batch = await apiWithRetry(config, {
      cmd: 'batch-status',
      route: `/batches/${batchId}`,
      model: meta.model ?? PACKA_DEFAULT_TEXT_MODEL,
      batchId,
    });
    state.batches[batchId] = {
      ...meta,
      id: batch.id,
      status: batch.status,
      outputFileId: batch.output_file_id ?? null,
      errorFileId: batch.error_file_id ?? null,
      requestCounts: batch.request_counts ?? null,
      checkedAt: new Date().toISOString(),
    };
    rows.push({ id: batch.id, pack: meta.pack, status: batch.status, counts: batch.request_counts ?? null, collected: Boolean(meta.collectedAt) });
  }
  await saveBatchState(state);
  console.log(JSON.stringify(rows, null, 2));
}

async function batchCollectCommand(flags) {
  const state = await loadBatchState();
  const catalog = loadPackEFCatalog(ROOT);
  const allowed = new Set(selectItemsByPack(catalog, flags.pack ?? 'all').map((item) => item.key));
  const batchIds = flags['batch-id']
    ? [String(flags['batch-id'])]
    : Object.keys(state.batches ?? {}).filter((id) => (
      (!state.batches[id].collectedAt || flags.force)
      && (state.batches[id].keys ?? []).some((key) => allowed.has(key))
    ));
  if (!batchIds.length) {
    console.log('没有待拉取的批次');
    return;
  }
  const config = await getApiConfig();
  let totalAccepted = 0;
  let totalRejected = 0;
  for (const batchId of batchIds) {
    const meta = state.batches[batchId] ?? { model: PACKA_DEFAULT_TEXT_MODEL };
    const batch = await apiWithRetry(config, {
      cmd: 'batch-collect-status',
      route: `/batches/${batchId}`,
      model: meta.model ?? PACKA_DEFAULT_TEXT_MODEL,
      batchId,
    });
    if (!batch.output_file_id && !batch.error_file_id) {
      if (['failed', 'expired', 'cancelled'].includes(batch.status)) {
        state.batches[batchId] = { ...meta, status: batch.status, collectedAt: new Date().toISOString() };
        await writeBatchState(state);
      }
      console.log(`跳过尚未就绪批次 ${batchId}：状态 ${batch.status}`);
      continue;
    }
    let accepted = 0;
    const rejected = [];
    if (batch.output_file_id) {
      const outputText = await apiWithRetry(config, {
        cmd: 'batch-collect-output', route: `/files/${batch.output_file_id}/content`, text: true, model: meta.model, batchId,
      });
      for (const line of outputText.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        const item = catalog.byKey.get(row.custom_id);
        const body = row.response?.body;
        if (!item || row.error || (row.response?.status_code ?? 200) >= 400) {
          rejected.push({
            ts: new Date().toISOString(), cmd: 'batch-collect', batchId, pack: meta.pack, key: row.custom_id ?? null,
            errors: [{ code: 'BATCH_ERROR', field: 'response', message: redact(JSON.stringify(row.error ?? row.response?.status_code ?? 'unknown')) }],
          });
          continue;
        }
        await appendUsage({
          cmd: 'batch-collect-result', model: body?.model ?? meta.model, key: item.key, batchId, pack: item.pack,
          promptTokens: body?.usage?.prompt_tokens ?? 0,
          completionTokens: body?.usage?.completion_tokens ?? 0,
          estimatedUsd: usageCostUsd(body?.model ?? meta.model, body?.usage, true),
        });
        try {
          const draft = parseStructuredDraft(body);
          const validation = validatePackEFDraft(item, draft);
          if (validation.ok) {
            const record = buildCachedScriptRecord(item, draft, { model: body?.model ?? meta.model, mode: 'batch', batchId });
            await atomicWriteJson(scriptCachePath(item), record);
            accepted += 1;
          } else {
            rejected.push({ ts: new Date().toISOString(), cmd: 'batch-collect', batchId, pack: item.pack, key: item.key, errors: validation.errors, draft });
          }
        } catch (error) {
          rejected.push({
            ts: new Date().toISOString(), cmd: 'batch-collect', batchId, pack: item.pack, key: item.key,
            errors: [{ code: 'R1', field: 'content', message: `JSON 解析失败：${redact(error.message)}` }],
          });
        }
      }
    }
    if (batch.error_file_id) {
      const errorText = await apiWithRetry(config, {
        cmd: 'batch-collect-errors', route: `/files/${batch.error_file_id}/content`, text: true, model: meta.model, batchId,
      });
      for (const line of errorText.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        rejected.push({
          ts: new Date().toISOString(), cmd: 'batch-collect-error-file', batchId, pack: meta.pack, key: row.custom_id ?? null,
          errors: [{ code: 'BATCH_ERROR', field: 'response', message: redact(JSON.stringify(row.error ?? 'error_file')) }],
        });
      }
    }
    await appendRejected(rejected);
    state.batches[batchId] = {
      ...meta,
      status: batch.status,
      outputFileId: batch.output_file_id ?? null,
      errorFileId: batch.error_file_id ?? null,
      collectedAt: new Date().toISOString(),
      accepted,
      rejected: rejected.length,
    };
    await saveBatchState(state);
    totalAccepted += accepted;
    totalRejected += rejected.length;
    console.log(`批次 ${batchId}：合格落盘 ${accepted} 条，未通过 ${rejected.length} 条`);
  }
  console.log(`拉取汇总：合格 ${totalAccepted} 条，不合格 ${totalRejected} 条`);
}

async function latestRejectedMap() {
  const map = new Map();
  if (!fs.existsSync(REJECTED_FILE)) return map;
  for (const line of (await readFile(REJECTED_FILE, 'utf8')).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.key) map.set(row.key, row);
  }
  return map;
}

async function repairCommand(flags) {
  const catalog = loadPackEFCatalog(ROOT);
  const allowed = new Set(selectItemsByPack(catalog, flags.pack ?? 'all').map((item) => item.key));
  const rejected = await latestRejectedMap();
  const model = flags.model ?? PACKA_DEFAULT_TEXT_MODEL;
  const concurrency = Number(flags.concurrency ?? 4);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');
  let keys = flags.keys
    ? String(flags.keys).split(',').map((key) => key.trim()).filter(Boolean)
    : [...rejected.keys()];
  keys = keys.filter((key) => allowed.has(key));
  const work = [];
  for (const key of keys) {
    const item = catalog.byKey.get(key);
    if (!item) continue;
    const cached = await readCachedScript(item);
    if (!flags.force && isReusableCachedScript(cached, item)) continue;
    work.push({ item, initialRepair: rejected.get(key)?.errors ?? null });
  }
  if (!work.length) {
    console.log('没有需要定向修复的条目');
    return;
  }
  const config = await getApiConfig();
  let cursor = 0;
  let fixed = 0;
  const stillFailed = [];
  async function worker() {
    while (cursor < work.length) {
      const { item, initialRepair } = work[cursor++];
      const result = await generateOneRealtime({
        config, item, model, cmd: 'repair', initialRepair, maxRetries: Number(flags['max-retries'] ?? 2),
      });
      if (result.validation.ok && result.record) {
        await atomicWriteJson(scriptCachePath(item), result.record);
        fixed += 1;
        console.log(`定向修复通过：${item.key} ${item.name}`);
      } else {
        stillFailed.push({ ts: new Date().toISOString(), cmd: 'repair', pack: item.pack, key: item.key, errors: result.validation.errors });
        console.log(`仍未通过：${item.key} ${JSON.stringify(result.validation.errors)}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, work.length) }, worker));
  await appendRejected(stillFailed);
  console.log(`定向修复完成：通过 ${fixed} 条，仍失败 ${stillFailed.length} 条`);
  if (stillFailed.length) process.exitCode = 1;
}

async function validCachedAudio(item, script, ttsModel) {
  if (!script?.tts || !fs.existsSync(audioOutputPath(item))) return null;
  const scriptHash = sha256Hex(script.transcript);
  const tts = script.tts;
  if (tts.scriptHash !== scriptHash || tts.audioPath !== item.audioPath || tts.voice !== item.voice || tts.ttsModel !== ttsModel) return null;
  const bytes = await readFile(audioOutputPath(item));
  if (bytes.length !== tts.byteLength || sha256Hex(bytes) !== tts.sha256) return null;
  return { bytes, tts, scriptHash };
}

async function readReadyChapter(item) {
  const script = await readCachedScript(item);
  if (!isReusableCachedScript(script, item)) return null;
  const validAudio = await validCachedAudio(item, script, script.tts?.ttsModel);
  if (!validAudio) return null;
  return {
    key: item.key,
    chapter: item.chapter,
    audioPath: item.audioPath,
    voice: item.voice,
    transcript: script.transcript,
    ttsInstructions: script.ttsInstructions,
    byteLength: validAudio.bytes.length,
    sha256: validAudio.tts.sha256,
    scriptHash: validAudio.scriptHash,
    estimatedDurationSeconds: validAudio.tts.estimatedDurationSeconds ?? estimatedDurationSeconds(item, script.transcript),
    ttsModel: validAudio.tts.ttsModel,
    generatedAt: validAudio.tts.generatedAt ?? script.meta.generatedAt,
  };
}

function sortObject(object) {
  return Object.fromEntries(Object.keys(object).sort().map((key) => [key, object[key]]));
}

function countManifestAudio(manifest) {
  let count = Object.keys(manifest.stopsById ?? {}).length;
  for (const record of Object.values(manifest.byId ?? {})) count += Object.keys(record.chapters ?? {}).length;
  return count;
}

async function mergePackEManifest(catalog) {
  const original = await readJson(V2_MANIFEST_FILE, null);
  if (!original || typeof original !== 'object' || !original.byId || !original.stopsById) {
    throw new Error('合并且保留原 685 条记录前，必须存在有效的 data/audio-guides-v2.json');
  }
  const manifest = JSON.parse(JSON.stringify(original));
  let packEReady = 0;
  for (const item of catalog.byPack.E) {
    const chapterRecord = await readReadyChapter(item);
    if (!chapterRecord) continue;
    manifest.byId[item.sourceId] ??= {
      id: item.sourceId,
      name: item.name,
      category: item.category,
      grade: item.grade,
      districts: item.districts,
      sourceKind: item.sourceKind,
      chapters: {},
    };
    manifest.byId[item.sourceId].chapters[item.chapter] = chapterRecord;
    packEReady += 1;
  }
  manifest.byId = sortObject(manifest.byId);
  manifest.stopsById = sortObject(manifest.stopsById);
  manifest.updatedAt = new Date().toISOString();
  manifest.counts = {
    ...manifest.counts,
    catalogTotal: catalog.counts.mergedManifestCatalogTotal,
    readyAudioTotal: countManifestAudio(manifest),
    poisWithAudio: Object.keys(manifest.byId).length,
    stopsWithAudio: Object.keys(manifest.stopsById).length,
    packECatalogTotal: catalog.counts.packE,
    packEReadyAudioTotal: packEReady,
  };
  await atomicWriteJson(V2_MANIFEST_FILE, manifest);
  return manifest;
}

async function rebuildEnglishManifest(catalog) {
  const byId = {};
  const stopsById = {};
  let readyAudioTotal = 0;
  let ttsModel = PACKA_DEFAULT_TTS_MODEL;
  for (const item of catalog.byPack.F) {
    const chapterRecord = await readReadyChapter(item);
    if (!chapterRecord) continue;
    ttsModel = chapterRecord.ttsModel;
    readyAudioTotal += 1;
    if (item.chapter === 'en-stop') {
      stopsById[item.sourceId] = {
        id: item.sourceId,
        areaId: item.areaId,
        areaName: item.areaName,
        areaPoiId: item.areaPoiId,
        stopId: item.stopId,
        name: item.name,
        poiId: item.poiId,
        language: 'en',
        ...chapterRecord,
      };
    } else {
      byId[item.sourceId] = {
        id: item.sourceId,
        name: item.name,
        category: item.category,
        grade: item.grade,
        districts: item.districts,
        sourceKind: item.sourceKind,
        language: 'en',
        chapters: { en: chapterRecord },
      };
    }
  }
  const manifest = {
    schemaVersion: PACKEF_SCHEMA_VERSION,
    contentScope: PACKA_CONTENT_SCOPE,
    factualSource: PACKA_FACTUAL_SOURCE,
    promptVersion: PACKEF_PROMPT_VERSION,
    lang: 'en',
    audioFormat: 'ogg-opus',
    ttsModel,
    updatedAt: new Date().toISOString(),
    counts: {
      catalogTotal: catalog.counts.packF,
      readyAudioTotal,
      poisWithAudio: Object.keys(byId).length,
      stopsWithAudio: Object.keys(stopsById).length,
    },
    aliases: { ...AUDIO_GUIDE_ALIASES },
    byId: sortObject(byId),
    stopsById: sortObject(stopsById),
  };
  await atomicWriteJson(EN_MANIFEST_FILE, manifest);
  return manifest;
}

async function mergeManifests(catalog, packFlag = 'all') {
  const selected = String(packFlag ?? 'all').toUpperCase();
  const result = {};
  if (selected === 'E' || selected === 'ALL') {
    result.packE = await mergePackEManifest(catalog);
    console.log(`已原子合并 ${path.relative(ROOT, V2_MANIFEST_FILE)}：中文音频 ${result.packE.counts.readyAudioTotal}/${result.packE.counts.catalogTotal} 条；本次包 E 就绪 ${result.packE.counts.packEReadyAudioTotal} 条`);
  }
  if (selected === 'F' || selected === 'ALL') {
    result.packF = await rebuildEnglishManifest(catalog);
    console.log(`已原子写出 ${path.relative(ROOT, EN_MANIFEST_FILE)}：英文音频 ${result.packF.counts.readyAudioTotal}/${result.packF.counts.catalogTotal} 条`);
  }
  if (!['E', 'F', 'ALL'].includes(selected)) throw new Error('--pack 仅支持 E、F 或 all');
  return result;
}

async function ttsRunCommand(flags) {
  const catalog = loadPackEFCatalog(ROOT);
  const scoped = selectItemsByPack(catalog, flags.pack ?? 'all');
  const ttsModel = flags['tts-model'] ?? PACKA_DEFAULT_TTS_MODEL;
  const concurrency = Number(flags.concurrency ?? 4);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');
  const work = [];
  let skipped = 0;
  let missingScripts = 0;
  for (const item of scoped) {
    const script = await readCachedScript(item);
    if (!isReusableCachedScript(script, item)) {
      missingScripts += 1;
      continue;
    }
    const validAudio = !flags.force && await validCachedAudio(item, script, ttsModel);
    if (validAudio) skipped += 1;
    else work.push({ item, script, outFile: audioOutputPath(item) });
  }
  console.log(`TTS 目标 ${scoped.length} 条 | 跳过音文 Hash 与文件 SHA 均有效的缓存 ${skipped} 条 | 缺有效稿件 ${missingScripts} 条 | 待合成 ${work.length} 条`);
  if (work.length) {
    const config = await getApiConfig();
    let cursor = 0;
    let completed = 0;
    async function worker() {
      while (cursor < work.length) {
        const { item, script, outFile } = work[cursor++];
        const tts = await synthesizeOpus({ config, item, scriptRecord: script, ttsModel, outputFile: outFile, cmd: 'tts-run' });
        await atomicWriteJson(scriptCachePath(item), { ...script, tts });
        completed += 1;
        console.log(`已合成：${item.key} (${(tts.byteLength / 1024).toFixed(1)} KB) [${completed}/${work.length}]`);
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, work.length) }, worker));
  }
  await mergeManifests(catalog, flags.pack ?? 'all');
}

function parseFlags(args) {
  const flags = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq > 0) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      const key = arg.slice(2);
      const next = args[index + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        index += 1;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

function printHelp() {
  console.log([
    '用法：node scripts/generate-packEF-guides.mjs <command> [flags]',
    '  --estimate | estimate                          离线打印包 E 564 条、包 F 166 条与费用预估',
    '  batch-submit [--pack E|F|all]                  提交 Batch 5 折撰稿，跳过有效缓存与活动批次',
    '  batch-status [--pack E|F|all]                  查询已提交 Batch 实时进度',
    '  batch-collect [--pack E|F|all]                 拉取、校验并逐条缓存 Batch 结果',
    '  repair [--pack E|F|all] [--keys k1,k2]         实时定向修复未通过校验的稿件',
    '  tts-run [--pack E|F|all] [--concurrency 4]     并发合成 Ogg Opus，校验 Hash/SHA 并原子合并清单',
    '  merge-manifest [--pack E|F|all]                仅从有效缓存原子合并中文清单并写出英文清单',
  ].join('\n'));
}

async function main() {
  const args = process.argv.slice(2);
  let command = args[0] && !args[0].startsWith('--') ? args.shift() : null;
  const flags = parseFlags(args);
  if (flags.estimate) command = 'estimate';
  switch (command) {
    case 'estimate': await estimateCommand(flags); break;
    case 'batch-submit': await batchSubmitCommand(flags); break;
    case 'batch-status': await batchStatusCommand(flags); break;
    case 'batch-collect': await batchCollectCommand(flags); break;
    case 'repair': await repairCommand(flags); break;
    case 'tts-run': await ttsRunCommand(flags); break;
    case 'merge-manifest': await mergeManifests(loadPackEFCatalog(ROOT), flags.pack ?? 'all'); break;
    default: printHelp();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(redact(error?.message ?? error));
    process.exitCode = 1;
  });
}
