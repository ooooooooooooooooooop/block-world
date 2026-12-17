import fs from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { MODEL_PRICING, buildSafePoiInput, estimateCostUsd } from './lib/poi-narratives-validator.mjs';
import {
  AUDIO_CONTENT_SCOPE,
  AUDIO_FACTUAL_SOURCE,
  AUDIO_GUIDE_ALIASES,
  AUDIO_GUIDE_SCHEMA_VERSION,
  AUDIO_SAMPLE_IDS,
  PACK2_PROMPT_VERSION,
  audioSourceHash,
  estimateAudioGuideCostUsd,
  estimateTtsCostUsd,
  safeAudioId,
  selectAudioGuideTargets,
  validateAudioGuideTranscript,
  validateAudioGuidesDocument,
} from './lib/pack2-validator.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POIS_FILE = path.join(ROOT, 'data', 'pois.json');
const NARRATIVES_FILE = path.join(ROOT, 'data', 'poi-narratives.json');
const OUTPUT_FILE = path.join(ROOT, 'data', 'audio-guides.json');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'audio-guides');
const BATCH_DIR = path.join(CACHE_DIR, 'batches');
const STATE_FILE = path.join(BATCH_DIR, 'state.json');
const REJECTED_FILE = path.join(CACHE_DIR, 'rejected.jsonl');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const PILOT_DIR = path.join(CACHE_DIR, 'pilot');
const AUDIO_DIR = path.join(ROOT, 'assets', 'audio', 'guides');
const activeSecrets = [];

const RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    transcript: {
      type: 'string',
      description: '135–170字中文口语导览稿，温润克制，适合自然播报；不含广播腔、营销腔或未经证实的事实。',
    },
  },
  required: ['transcript'],
};

const SYSTEM_PROMPT = `你是温润、克制、熟悉湖湘城市气质的中文漫步导览撰稿人。稿件用于核心地标语音导览，应像同行者轻声讲述，不像景区广播，也不像书面图鉴。

【写法】
1. 以地点名称和输入的类别、片区、已核实评级为依据，从外部轮廓、街巷或山水氛围、可感知的文化意象展开；知名地标可写公认文化脉络，长尾地点只克制写步行感受。
2. 口语自然、句子长短相间，适合约 32–48 秒播报；目标 135–170 字（硬限 120–185，含标点），不要分点或加标题。
3. 可给出“放慢脚步、留意轮廓与光影”等泛化漫步建议，但不写具体导航。语气参考仅用于把握气质，绝不可照抄其书面句段。
4. 不说“欢迎来到、亲爱的游客、各位游客朋友、大家好，欢迎”，不用廉价营销词。

【事实红线】
严禁经纬度、坐标、门牌号、公交地铁路线或出口、票价收费预约、开放或营业时刻、精确尺寸面积海拔楼层、具体方位入口、完整还原或入内参观断言。grade 为空时严禁任何 A 级景区评级；非空时只能写完全一致的评级。行政区只能使用 districts 中列出的名称。不得换行、使用 Markdown 或 URL。`;

const TTS_INSTRUCTIONS = '以温润、沉静、富有人文气息的中文普通话朗读，像陪伴听众漫步城市的朋友。语速自然略缓，句间留白适度，不使用景区广播腔，不夸张，不广告化。';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function redact(value) {
  let text = String(value ?? '');
  for (const secret of activeSecrets) if (secret) text = text.split(secret).join('[REDACTED]');
  return text.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, 'utf8'));
}

async function atomicWrite(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, file);
}

async function atomicWriteJson(file, value) {
  await atomicWrite(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function loadPois() {
  const document = await readJson(POIS_FILE);
  const records = Array.isArray(document) ? document : document.records;
  return { records, poiById: new Map(records.map((poi) => [poi.id, poi])) };
}

function emptyDocument() {
  return {
    schemaVersion: AUDIO_GUIDE_SCHEMA_VERSION,
    contentScope: AUDIO_CONTENT_SCOPE,
    factualSource: AUDIO_FACTUAL_SOURCE,
    promptVersion: PACK2_PROMPT_VERSION,
    aliases: { ...AUDIO_GUIDE_ALIASES },
    byId: {},
  };
}

async function loadDocument() {
  return readJson(OUTPUT_FILE, emptyDocument());
}

function isReusableScript(entry, poi, poiById) {
  return entry?.meta?.promptVersion === PACK2_PROMPT_VERSION
    && entry.meta.sourceHash === audioSourceHash(poi, poiById)
    && validateAudioGuideTranscript(entry.transcript, poi).ok;
}

async function mergeEntries(entries) {
  if (!entries.length) return;
  const current = await loadDocument();
  const byId = { ...(current.byId ?? {}) };
  for (const entry of entries) byId[entry.id] = entry;
  const sorted = Object.fromEntries(Object.keys(byId).sort().map((id) => [id, byId[id]]));
  await atomicWriteJson(OUTPUT_FILE, {
    schemaVersion: AUDIO_GUIDE_SCHEMA_VERSION,
    contentScope: AUDIO_CONTENT_SCOPE,
    factualSource: AUDIO_FACTUAL_SOURCE,
    promptVersion: PACK2_PROMPT_VERSION,
    updatedAt: new Date().toISOString(),
    aliases: { ...AUDIO_GUIDE_ALIASES },
    byId: sorted,
  });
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

function resolvePricingModel(model) {
  if (typeof model !== 'string' || !model) return null;
  if (MODEL_PRICING[model]) return model;
  return Object.keys(MODEL_PRICING).sort((a, b) => b.length - a.length).find((key) => model.startsWith(`${key}-`)) ?? null;
}

function usageCost(model, usage, batch = false) {
  const pricingModel = resolvePricingModel(model);
  if (!pricingModel) return 0;
  return estimateCostUsd({ model: pricingModel, count: 1, batch, avgInputTokens: usage?.prompt_tokens ?? 0, avgOutputTokens: usage?.completion_tokens ?? 0 });
}

async function appendUsage(row) {
  await mkdir(CACHE_DIR, { recursive: true });
  await appendFile(USAGE_FILE, `${JSON.stringify({ ts: new Date().toISOString(), ...row })}\n`, 'utf8');
}

async function apiResponse(config, { cmd, route, method = 'GET', body, form, text = false, model, batchId = null, id = null }) {
  const headers = { Authorization: `Bearer ${config.apiKey}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(`${config.baseUrl}${route}`, { method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  } catch (error) {
    throw new Error(redact(error?.message ?? error));
  }
  const responseText = await response.text();
  let data = null;
  if (!text) {
    try { data = JSON.parse(responseText); } catch { data = null; }
  }
  await appendUsage({ cmd, model, id, batchId, promptTokens: data?.usage?.prompt_tokens ?? 0, completionTokens: data?.usage?.completion_tokens ?? 0, estimatedUsd: usageCost(model, data?.usage) });
  if (!response.ok) throw new HttpError(response.status, `OpenAI HTTP ${response.status}: ${redact(responseText).slice(0, 800)}`);
  return text ? responseText : data;
}

async function apiWithRetry(config, options, retries = 3) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await apiResponse(config, options); } catch (error) {
      if (!(error instanceof HttpError) || ![429, 500, 502, 503, 504].includes(error.status) || attempt >= retries) throw error;
      await delay(500 * (2 ** attempt));
    }
  }
}

async function speechWithRetry(config, body, retries = 3) {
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
      await delay(500 * (2 ** attempt));
    }
  }
}

function buildChatBody(model, poi, poiById, toneReference = null, repair = null) {
  const safeInput = {
    ...buildSafePoiInput(poi, poiById),
    toneReference: toneReference ? {
      tagline: toneReference.tagline ?? null,
      culturalIntro: toneReference.culturalIntro ?? null,
    } : null,
  };
  const repairText = repair?.length
    ? `\n上次稿件未通过校验，请定向修复并完整重发：${repair.map((error) => `${error.code} ${error.field}: ${error.message}`).join('；')}`
    : '';
  return {
    model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `脱敏地标输入（toneReference 仅供语气参考，禁止照抄）：\n${JSON.stringify(safeInput)}${repairText}` },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'audio_guide_script', strict: true, schema: RESPONSE_SCHEMA } },
  };
}

function parseGeneratedContent(body) {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('响应缺少 JSON 播音稿');
  return JSON.parse(content);
}

function authoritativeEntry(generated, poi, poiById, model, mode) {
  const transcript = generated?.transcript;
  return {
    id: poi.id,
    name: poi.name,
    contentScope: AUDIO_CONTENT_SCOPE,
    factualSource: AUDIO_FACTUAL_SOURCE,
    transcript,
    scriptHash: typeof transcript === 'string' ? sha256(transcript) : null,
    audioPath: null,
    bytes: null,
    sha256: null,
    durationSeconds: null,
    meta: {
      sourceHash: audioSourceHash(poi, poiById),
      promptVersion: PACK2_PROMPT_VERSION,
      model,
      mode,
      generatedAt: new Date().toISOString(),
      ttsModel: null,
      voice: null,
    },
  };
}

async function generateScript({ config, poi, poiById, narratives, model, cmd, maxRetries = 2, initialRepair = null, batchId = null }) {
  const toneReference = narratives?.byId?.[poi.id] ?? null;
  const usage = { promptTokens: 0, completionTokens: 0, costUsd: 0, calls: 0 };
  let repair = initialRepair;
  let entry = null;
  let validation = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const body = await apiWithRetry(config, { cmd, route: '/chat/completions', method: 'POST', body: buildChatBody(model, poi, poiById, toneReference, repair), model, batchId, id: poi.id });
    const responseUsage = body?.usage ?? {};
    usage.promptTokens += responseUsage.prompt_tokens ?? 0;
    usage.completionTokens += responseUsage.completion_tokens ?? 0;
    usage.costUsd += usageCost(model, responseUsage);
    usage.calls += 1;
    try {
      entry = authoritativeEntry(parseGeneratedContent(body), poi, poiById, model, cmd);
      validation = validateAudioGuideTranscript(entry.transcript, poi);
      if (validation.ok) return { entry, validation, usage, attempts: attempt + 1 };
      repair = validation.errors;
    } catch (error) {
      entry = null;
      validation = { ok: false, errors: [{ code: 'R1', field: 'content', message: `模型输出无法解析：${redact(error.message)}` }] };
      repair = validation.errors;
    }
  }
  return { entry, validation, usage, attempts: maxRetries + 1 };
}

async function selectedTargets(flags, { all = false } = {}) {
  const { records, poiById } = await loadPois();
  const limit = all ? records.length + 2 : Number(flags.limit ?? 80);
  if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit 必须是正整数');
  return { records, poiById, targets: selectAudioGuideTargets(records, { limit }) };
}

async function estimateCommand(flags) {
  const model = flags.model ?? 'gpt-6.2-astra';
  const ttsModel = flags['tts-model'] ?? 'gpt-4o-mini-tts-2025-12-15';
  const requestedLimit = Number(flags.limit ?? 80);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1) throw new Error('--limit 必须是正整数');
  const { targets } = await selectedTargets({ ...flags, limit: requestedLimit });
  console.log(`目标筛选核验：--limit ${requestedLimit} 返回 ${targets.length} 条真实地标/观景点`);
  console.log(`文本模型 ${model}（Batch 5折）；TTS 模型 ${ttsModel}`);
  console.log('档位数\t文本 USD\tTTS USD\t合计 USD\t预估时长(分)\t64kbps MP3(MB)');
  for (const count of [39, 80, 100]) {
    const estimate = estimateAudioGuideCostUsd({ model, ttsModel, count });
    const megabytes = estimate.minutes * 60 * 64_000 / 8 / 1_000_000;
    console.log(`${count}\t${estimate.textUsd.toFixed(4)}\t${estimate.ttsUsd.toFixed(4)}\t${estimate.totalUsd.toFixed(4)}\t${estimate.minutes.toFixed(2)}\t${megabytes.toFixed(2)}`);
  }
  console.log('估算口径：每条播音稿 152 字、0.25 秒/字；文本输入 950、输出 330 tokens；MP3 体积按 64kbps 估算。');
}

async function scriptsSampleCommand(flags) {
  const { poiById, targets } = await selectedTargets(flags, { all: true });
  const targetById = new Map(targets.map((poi) => [poi.id, poi]));
  const narratives = await readJson(NARRATIVES_FILE, { byId: {} });
  const model = flags.model ?? 'gpt-6.2-astra';
  const config = await getApiConfig();
  const items = [];
  for (const id of AUDIO_SAMPLE_IDS) {
    const poi = targetById.get(id) ?? poiById.get(id);
    if (!poi) throw new Error(`试跑样本不存在：${id}`);
    const result = await generateScript({ config, poi, poiById, narratives, model, cmd: 'scripts-sample' });
    items.push({ id, ...result });
    console.log(`\n=== ${id} ${poi.name} ===\n${result.entry?.transcript ?? ''}`);
    console.log(`字数：${[...(result.entry?.transcript ?? '')].length}；校验：${result.validation.ok ? '通过' : JSON.stringify(result.validation.errors)}`);
    console.log(`实测：${result.usage.calls} 次，prompt ${result.usage.promptTokens}，completion ${result.usage.completionTokens}，$${result.usage.costUsd.toFixed(6)}`);
  }
  const safeModel = model.replace(/[^A-Za-z0-9._-]/g, '-');
  await atomicWriteJson(path.join(CACHE_DIR, `scripts-sample-preview-${safeModel}.json`), { model, generatedAt: new Date().toISOString(), items });
  if (flags.apply) {
    const accepted = items.filter((item) => item.validation.ok).map((item) => item.entry);
    await mergeEntries(accepted);
    console.log(`已原子合并 ${accepted.length} 条合格播音稿`);
  }
  if (items.some((item) => !item.validation.ok)) process.exitCode = 1;
}

async function loadBatchState() {
  return readJson(STATE_FILE, { schemaVersion: 1, currentBatchId: null, batches: {} });
}

async function updateBatchState(batchId, patch) {
  const state = await loadBatchState();
  state.currentBatchId = batchId;
  state.batches[batchId] = { ...(state.batches[batchId] ?? {}), ...patch };
  await atomicWriteJson(STATE_FILE, state);
}

async function resolveBatchId(flags) {
  if (flags['batch-id']) return String(flags['batch-id']);
  const state = await loadBatchState();
  if (!state.currentBatchId) throw new Error('请通过 --batch-id 指定批次');
  return state.currentBatchId;
}

async function scriptsBatchSubmitCommand(flags) {
  const { poiById, targets } = await selectedTargets(flags);
  const document = await loadDocument();
  const narratives = await readJson(NARRATIVES_FILE, { byId: {} });
  const pois = targets.filter((poi) => flags.force || !isReusableScript(document.byId?.[poi.id], poi, poiById));
  if (!pois.length) {
    console.log('没有待提交播音稿，未发起 API 请求');
    return;
  }
  const model = flags.model ?? 'gpt-6.2-astra';
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const inputPath = path.join(BATCH_DIR, `${runId}-input.jsonl`);
  const jsonl = pois.map((poi) => JSON.stringify({
    custom_id: poi.id,
    method: 'POST',
    url: '/v1/chat/completions',
    body: buildChatBody(model, poi, poiById, narratives.byId?.[poi.id] ?? null),
  })).join('\n');
  await atomicWrite(inputPath, `${jsonl}\n`);
  const config = await getApiConfig();
  const form = new FormData();
  form.append('purpose', 'batch');
  form.append('file', new Blob([await readFile(inputPath)], { type: 'application/jsonl' }), path.basename(inputPath));
  const uploaded = await apiWithRetry(config, { cmd: 'scripts-batch-submit-upload', route: '/files', method: 'POST', form, model });
  const batch = await apiWithRetry(config, {
    cmd: 'scripts-batch-submit-create', route: '/batches', method: 'POST', model,
    body: { input_file_id: uploaded.id, endpoint: '/v1/chat/completions', completion_window: '24h' },
  });
  await updateBatchState(batch.id, { runId, model, limit: pois.length, inputPath, inputFileId: uploaded.id, outputFileId: batch.output_file_id ?? null, errorFileId: batch.error_file_id ?? null, status: batch.status, createdAt: new Date().toISOString(), count: pois.length });
  console.log(`已提交 ${pois.length} 条播音稿，batch id：${batch.id}，状态：${batch.status}`);
}

async function scriptsBatchStatusCommand(flags) {
  const batchId = await resolveBatchId(flags);
  const state = await loadBatchState();
  const model = state.batches[batchId]?.model ?? flags.model ?? 'gpt-6.2-astra';
  const config = await getApiConfig();
  const batch = await apiWithRetry(config, { cmd: 'scripts-batch-status', route: `/batches/${batchId}`, model, batchId });
  await updateBatchState(batchId, { status: batch.status, outputFileId: batch.output_file_id ?? null, errorFileId: batch.error_file_id ?? null });
  console.log(JSON.stringify({ id: batch.id, status: batch.status, requestCounts: batch.request_counts ?? null, responseUsage: batch.usage ?? null }, null, 2));
}

async function appendRejected(rows) {
  if (!rows.length) return;
  await mkdir(CACHE_DIR, { recursive: true });
  await appendFile(REJECTED_FILE, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, 'utf8');
}

async function scriptsBatchCollectCommand(flags) {
  const batchId = await resolveBatchId(flags);
  const state = await loadBatchState();
  const model = state.batches[batchId]?.model ?? flags.model ?? 'gpt-6.2-astra';
  const config = await getApiConfig();
  const batch = await apiWithRetry(config, { cmd: 'scripts-batch-collect-status', route: `/batches/${batchId}`, model, batchId });
  if (!batch.output_file_id && !batch.error_file_id) throw new Error(`批次 ${batchId} 尚无可回收文件，状态 ${batch.status}`);
  const { poiById, targets } = await selectedTargets(flags, { all: true });
  const targetById = new Map(targets.map((poi) => [poi.id, poi]));
  const accepted = [];
  const rejected = [];
  if (batch.output_file_id) {
    const output = await apiWithRetry(config, { cmd: 'scripts-batch-collect-output', route: `/files/${batch.output_file_id}/content`, text: true, model, batchId });
    for (const line of output.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      const poi = targetById.get(row.custom_id) ?? poiById.get(row.custom_id);
      const body = row.response?.body;
      if (!poi || row.error || (row.response?.status_code ?? 200) >= 400) {
        const errText = row.error == null ? '批次请求失败或目标不存在' : (typeof row.error === 'string' ? row.error : JSON.stringify(row.error));
        rejected.push({ ts: new Date().toISOString(), cmd: 'scripts-batch-collect', id: row.custom_id, errors: [{ code: 'BATCH_ERROR', field: 'response', message: redact(errText) }], raw: row });
        continue;
      }
      await appendUsage({ cmd: 'scripts-batch-collect-result', model: body?.model ?? model, id: poi.id, batchId, promptTokens: body?.usage?.prompt_tokens ?? 0, completionTokens: body?.usage?.completion_tokens ?? 0, estimatedUsd: usageCost(body?.model ?? model, body?.usage, true) });
      try {
        const entry = authoritativeEntry(parseGeneratedContent(body), poi, poiById, model, 'batch');
        const validation = validateAudioGuideTranscript(entry.transcript, poi);
        if (validation.ok) accepted.push(entry);
        else rejected.push({ ts: new Date().toISOString(), cmd: 'scripts-batch-collect', id: poi.id, errors: validation.errors, entry });
      } catch (error) {
        rejected.push({ ts: new Date().toISOString(), cmd: 'scripts-batch-collect', id: row.custom_id, errors: [{ code: 'R1', field: 'content', message: `模型输出无法解析：${redact(error.message)}` }], raw: row });
      }
    }
  }
  if (batch.error_file_id) {
    const text = await apiWithRetry(config, { cmd: 'scripts-batch-collect-errors', route: `/files/${batch.error_file_id}/content`, text: true, model, batchId });
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      rejected.push({ ts: new Date().toISOString(), cmd: 'scripts-batch-collect-error-file', id: row.custom_id ?? null, errors: [{ code: 'BATCH_ERROR', field: 'response', message: 'OpenAI Batch 错误文件记录' }], raw: row });
    }
  }
  await mergeEntries(accepted);
  await appendRejected(rejected);
  await updateBatchState(batchId, { status: batch.status, outputFileId: batch.output_file_id, errorFileId: batch.error_file_id ?? null, collectedAt: new Date().toISOString(), accepted: accepted.length, rejected: rejected.length });
  console.log(`合格 ${accepted.length} 条播音稿已原子合并；不合格 ${rejected.length} 条已追加 rejected.jsonl`);
}

async function latestRejected() {
  const latest = new Map();
  if (!fs.existsSync(REJECTED_FILE)) return latest;
  for (const line of (await readFile(REJECTED_FILE, 'utf8')).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.id) latest.set(row.id, row);
  }
  return latest;
}

async function scriptsRealtimeCommand(flags) {
  const { poiById, targets: allTargets } = await selectedTargets(flags, { all: true });
  const { targets: scopedTargets } = await selectedTargets(flags);
  const targetById = new Map(allTargets.map((poi) => [poi.id, poi]));
  const rejected = flags['retry-rejected'] ? await latestRejected() : new Map();
  let ids = flags.ids ? String(flags.ids).split(',').map((id) => id.trim()).filter(Boolean) : scopedTargets.map((poi) => poi.id);
  if (flags['retry-rejected']) ids = [...rejected.keys()];
  if (!ids.length) throw new Error('没有可补跑的拒收播音稿');
  const document = await loadDocument();
  const narratives = await readJson(NARRATIVES_FILE, { byId: {} });
  const pois = ids.map((id) => {
    const poi = targetById.get(id) ?? poiById.get(id);
    if (!poi) throw new Error(`未知导览目标：${id}`);
    return poi;
  }).filter((poi) => flags.force || !isReusableScript(document.byId?.[poi.id], poi, poiById));
  if (!pois.length) {
    console.log('没有待生成播音稿，未发起 API 请求');
    return;
  }
  const model = flags.model ?? 'gpt-6.2-astra';
  const concurrency = Number(flags.concurrency ?? 3);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');
  const config = await getApiConfig();
  const failed = [];
  let cursor = 0;
  let writeChain = Promise.resolve();
  const queueMerge = (entry) => {
    const operation = writeChain.then(() => mergeEntries([entry]));
    writeChain = operation.catch(() => {});
    return operation;
  };
  async function worker() {
    while (cursor < pois.length) {
      const poi = pois[cursor++];
      const result = await generateScript({ config, poi, poiById, narratives, model, cmd: 'scripts-realtime', initialRepair: rejected.get(poi.id)?.errors ?? null });
      if (result.validation.ok) {
        await queueMerge(result.entry);
        console.log(`通过并落盘：${poi.id} ${poi.name}`);
      } else {
        failed.push({ ts: new Date().toISOString(), cmd: 'scripts-realtime', id: poi.id, errors: result.validation.errors, entry: result.entry });
        console.log(`仍不合格：${poi.id} ${JSON.stringify(result.validation.errors)}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, pois.length) }, worker));
  await appendRejected(failed);
  console.log(`实时播音稿生成完成：合格 ${pois.length - failed.length}，不合格 ${failed.length}`);
  if (failed.length) process.exitCode = 1;
}

function executableOnPath(name) {
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const directory of String(process.env.PATH ?? '').split(path.delimiter)) {
    if (!directory) continue;
    for (const extension of extensions) {
      const candidate = path.join(directory, `${name}${extension}`);
      try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* 继续查找 */ }
    }
  }
  return null;
}

function runProcess(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve({ stdout, stderr }) : reject(new Error(`${path.basename(command)} 退出码 ${code}: ${redact(stderr).slice(-800)}`)));
  });
}

function parseFfmpegDuration(output) {
  const matches = [...output.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  const match = matches.at(-1);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null;
}

async function normalizeMp3(raw, workId) {
  const ffmpeg = executableOnPath('ffmpeg');
  if (!ffmpeg) return { data: raw, durationSeconds: null, durationSource: 'estimated', normalized: false };
  const workDir = path.join(CACHE_DIR, 'tts-work');
  await mkdir(workDir, { recursive: true });
  const input = path.join(workDir, `${workId}-raw.mp3`);
  const output = path.join(workDir, `${workId}-normalized.mp3`);
  await writeFile(input, raw);
  try {
    const converted = await runProcess(ffmpeg, ['-v', 'info', '-y', '-i', input, '-codec:a', 'libmp3lame', '-b:a', '64k', '-ar', '24000', '-ac', '1', output]);
    const ffprobe = executableOnPath('ffprobe');
    let durationSeconds = null;
    if (ffprobe) {
      const probed = await runProcess(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', output]);
      durationSeconds = Number(probed.stdout.trim());
    }
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) durationSeconds = parseFfmpegDuration(converted.stderr);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error('ffmpeg 转码成功但无法读取真实音频时长');
    return { data: await readFile(output), durationSeconds, durationSource: 'ffprobe-or-ffmpeg', normalized: true };
  } finally {
    await Promise.all([input, output].map((file) => fs.promises.unlink(file).catch(() => {})));
  }
}

async function synthesizeOne({ config, entry, ttsModel, voice, outputFile, cmd }) {
  const body = { model: ttsModel, voice, input: entry.transcript, response_format: 'mp3' };
  if (ttsModel.startsWith('gpt-4o-mini-tts')) body.instructions = TTS_INSTRUCTIONS;
  const raw = await speechWithRetry(config, body);
  const normalized = await normalizeMp3(raw, `${process.pid}-${randomUUID()}`);
  const characters = [...entry.transcript].length;
  const minutes = characters * 0.25 / 60;
  const bytes = normalized.data.length;
  await atomicWrite(outputFile, normalized.data);
  const result = {
    audioPath: path.relative(ROOT, outputFile).split(path.sep).join('/'),
    bytes,
    sha256: sha256(normalized.data),
    scriptHash: sha256(entry.transcript),
    durationSeconds: normalized.durationSeconds ?? characters * 0.25,
    durationSource: normalized.durationSource,
    normalized: normalized.normalized,
  };
  await appendUsage({
    cmd, model: ttsModel, id: entry.id, voice, characters,
    estimatedMinutes: minutes, bytes,
    estimatedUsd: estimateTtsCostUsd({ ttsModel, characters, minutes }),
  });
  return result;
}

function assertScriptReady(entry, poi) {
  if (!entry) throw new Error(`data/audio-guides.json 缺少 ${poi.id}，请先生成播音稿`);
  const validation = validateAudioGuideTranscript(entry.transcript, poi);
  if (!validation.ok) throw new Error(`${poi.id} 播音稿未通过校验：${JSON.stringify(validation.errors)}`);
}

async function ttsSampleCommand(flags) {
  const { targets } = await selectedTargets(flags, { all: true });
  const targetById = new Map(targets.map((poi) => [poi.id, poi]));
  const document = await loadDocument();
  const ttsModel = flags['tts-model'] ?? 'gpt-4o-mini-tts-2025-12-15';
  const voice = flags.voice ?? 'sage';
  const config = await getApiConfig();
  for (const id of AUDIO_SAMPLE_IDS) {
    const poi = targetById.get(id);
    const entry = document.byId?.[id];
    assertScriptReady(entry, poi);
    const output = path.join(PILOT_DIR, `${safeAudioId(id)}.mp3`);
    const result = await synthesizeOne({ config, entry, ttsModel, voice, outputFile: output, cmd: 'tts-sample' });
    console.log(`试音完成：${id} -> ${path.relative(ROOT, output)}，${result.bytes} bytes，约 ${result.durationSeconds.toFixed(2)} 秒`);
  }
}

function canSkipTts(entry, outputFile, ttsModel, voice) {
  const expectedRel = path.relative(ROOT, outputFile).replace(/\\/g, '/');
  const actualRel = typeof entry.audioPath === 'string' ? entry.audioPath.replace(/^\/+/, '').replace(/\\/g, '/') : '';
  return fs.existsSync(outputFile)
    && actualRel === expectedRel
    && entry.sha256 && entry.scriptHash === sha256(entry.transcript)
    && entry.meta?.ttsModel === ttsModel && entry.meta?.voice === voice;
}

async function ttsRunCommand(flags) {
  const { targets } = await selectedTargets(flags);
  const document = await loadDocument();
  const ttsModel = flags['tts-model'] ?? 'gpt-4o-mini-tts-2025-12-15';
  const voice = flags.voice ?? 'sage';
  const concurrency = Number(flags.concurrency ?? 4);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');
  const work = [];
  let skipped = 0;
  for (const poi of targets) {
    const entry = document.byId?.[poi.id];
    assertScriptReady(entry, poi);
    const outputFile = path.join(AUDIO_DIR, `${safeAudioId(poi.id)}.mp3`);
    if (!flags.force && canSkipTts(entry, outputFile, ttsModel, voice)) skipped += 1;
    else work.push({ poi, entry, outputFile });
  }
  console.log(`TTS 目标 ${targets.length} 条，断点跳过 ${skipped} 条，待合成 ${work.length} 条`);
  if (!work.length) return;
  const config = await getApiConfig();
  let cursor = 0;
  let completed = 0;
  let writeChain = Promise.resolve();
  const queueUpdate = (entry) => {
    const operation = writeChain.then(() => mergeEntries([entry]));
    writeChain = operation.catch(() => {});
    return operation;
  };
  async function worker() {
    while (cursor < work.length) {
      const item = work[cursor++];
      const result = await synthesizeOne({ config, entry: item.entry, ttsModel, voice, outputFile: item.outputFile, cmd: 'tts-run' });
      const updated = {
        ...item.entry,
        ...result,
        meta: { ...item.entry.meta, ttsModel, voice, ttsGeneratedAt: new Date().toISOString() },
      };
      await queueUpdate(updated);
      completed += 1;
      console.log(`已合成并更新台账：${item.poi.id}（${completed}/${work.length}）`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, work.length) }, worker));
  await writeChain;
}

async function validateCommand(flags) {
  const { records, targets } = await selectedTargets(flags, { all: true });
  const file = path.resolve(ROOT, flags.file ?? 'data/audio-guides.json');
  const document = await readJson(file);
  if (!document) throw new Error(`校验文件不存在：${file}`);
  const result = validateAudioGuidesDocument(document, targets);
  const errors = [...result.errors];
  for (const [id, entry] of Object.entries(document.byId ?? {})) {
    if (!entry.audioPath) continue;
    const audioFile = path.resolve(ROOT, entry.audioPath);
    if (!fs.existsSync(audioFile)) {
      errors.push({ code: 'R13', field: `byId.${id}.audioPath`, message: '音频文件不存在' });
      continue;
    }
    const data = await readFile(audioFile);
    if (entry.bytes !== data.length) errors.push({ code: 'R13', field: `byId.${id}.bytes`, message: `音频字节数不匹配：记录 ${entry.bytes}，实际 ${data.length}` });
    if (entry.sha256 !== sha256(data)) errors.push({ code: 'R13', field: `byId.${id}.sha256`, message: '音频 SHA-256 不匹配' });
    if (entry.scriptHash !== sha256(entry.transcript)) errors.push({ code: 'R13', field: `byId.${id}.scriptHash`, message: '播音稿 SHA-256 不匹配' });
  }
  if (errors.length) {
    for (const error of errors) console.error(`${error.code}\t${error.field}\t${error.message}`);
    console.error(`校验失败：${errors.length} 个错误；目标池 ${Math.min(records.length + 2, targets.length)} 条`);
    process.exitCode = 1;
    return;
  }
  const audioCount = Object.values(document.byId).filter((entry) => entry.audioPath).length;
  console.log(`校验通过：${Object.keys(document.byId).length} 条播音稿，${audioCount} 条音频及哈希匹配`);
}

function parseFlags(args) {
  const flags = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (!argument.startsWith('--')) continue;
    const equals = argument.indexOf('=');
    if (equals > 0) flags[argument.slice(2, equals)] = argument.slice(equals + 1);
    else {
      const key = argument.slice(2);
      const next = args[index + 1];
      if (next !== undefined && !next.startsWith('--')) { flags[key] = next; index += 1; }
      else flags[key] = true;
    }
  }
  return flags;
}

function printHelp() {
  console.log('用法：node scripts/generate-audio-guides.mjs <scripts-sample|scripts-batch-submit|scripts-batch-status|scripts-batch-collect|scripts-realtime|tts-sample|tts-run|validate> [flags]，或 --estimate');
}

async function main() {
  const args = process.argv.slice(2);
  let command = args[0] && !args[0].startsWith('--') ? args.shift() : null;
  const flags = parseFlags(args);
  if (flags.estimate) command = 'estimate';
  switch (command) {
    case 'estimate': await estimateCommand(flags); break;
    case 'scripts-sample': await scriptsSampleCommand(flags); break;
    case 'scripts-batch-submit': await scriptsBatchSubmitCommand(flags); break;
    case 'scripts-batch-status': await scriptsBatchStatusCommand(flags); break;
    case 'scripts-batch-collect': await scriptsBatchCollectCommand(flags); break;
    case 'scripts-realtime': await scriptsRealtimeCommand(flags); break;
    case 'tts-sample': await ttsSampleCommand(flags); break;
    case 'tts-run': await ttsRunCommand(flags); break;
    case 'validate': await validateCommand(flags); break;
    default: printHelp();
  }
}

main().catch((error) => {
  console.error(redact(error?.message ?? error));
  process.exitCode = 1;
});
