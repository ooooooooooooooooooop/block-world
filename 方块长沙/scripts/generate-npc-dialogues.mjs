import fs from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import {
  MODEL_PRICING,
  estimateCostUsd,
} from './lib/poi-narratives-validator.mjs';
import {
  NPC_CONTENT_SCOPE,
  NPC_DIALOGUE_SCHEMA_VERSION,
  NPC_SAMPLE_BUCKET_KEYS,
  PACK2_PROMPT_VERSION,
  buildDialogueBuckets,
  estimateNpcCostUsd,
  validateNpcDialogueEntry,
  validateNpcDialoguesDocument,
} from './lib/pack2-validator.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_FILE = path.join(ROOT, 'data', 'npc-dialogues.json');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'npc-dialogues');
const BATCH_DIR = path.join(CACHE_DIR, 'batches');
const STATE_FILE = path.join(BATCH_DIR, 'state.json');
const REJECTED_FILE = path.join(CACHE_DIR, 'rejected.jsonl');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const BUCKETS = buildDialogueBuckets();
const BUCKET_BY_KEY = new Map(BUCKETS.map((bucket) => [bucket.bucketKey, bucket]));
const activeSecrets = [];

const RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    entries: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          greeting: { type: 'string', description: '24–78字，符合角色与时段的自然开场，有长沙市井烟火气。' },
          followUp: { type: 'string', description: '18–56字，延续闲谈，不写商业品牌、路线、票价、时刻或未经证实的设施。' },
          directionLead: { type: 'string', description: '10–28字，只写舒缓的漫步建议，不含具体方位、距离或分钟数。' },
          mood: { type: 'string', description: '2–6字，简短情绪或氛围词。' },
        },
        required: ['greeting', 'followUp', 'directionLead', 'mood'],
      },
    },
  },
  required: ['entries'],
};

const SYSTEM_PROMPT = `你是长沙城市漫步游戏的 NPC 对白作者。写地道、克制、有生活观察的长沙市井口语，像真实闲谈，不像导游词或广告。

【表达要求】
1. 紧扣输入的片区、角色、day/sunset/night 时段。可自然点缀“咯、嘛、韵味、散步、江风、老街”等，但每桶至多少数几条使用语气词，不油腻、不刻板、不用网络梗。
2. 同桶每条视角、句式与关注点必须不同，不得换几个词重复。 greeting 是开场，followUp 是延伸，directionLead 是轻柔的漫步建议，mood 是短氛围词。
3. 不写具体商家或商业品牌，不承诺实景设施，不编造人物经历、历史事实、路线距离、门洞、营业时间。
4. directionLead 只能写“慢慢走、留意树影、找开阔处看看”等泛化体验，不得出现往/向东西南北、米、公里、分钟等具体导航信息。

【红线】
严禁经纬度、坐标、门牌号、公交地铁路线或出口、票价收费预约、开放或营业时刻、尺寸面积海拔楼层、具体方位入口、完整还原或入内参观断言、换行、Markdown、URL 与廉价营销词。

【字数（含标点，尽量落在区间中部）】
greeting 以 32–62 字为佳（硬限 24–78）；followUp 以 24–44 字为佳（硬限 18–56）；directionLead 以 14–22 字为佳（硬限 10–28）；mood 以 2–4 字为佳（硬限 2–6）。`;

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

async function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, 'utf8'));
}

async function atomicWrite(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, content, 'utf8');
  await rename(temporary, file);
}

async function atomicWriteJson(file, value) {
  await atomicWrite(file, `${JSON.stringify(value, null, 2)}\n`);
}

function emptyDocument() {
  return {
    schemaVersion: NPC_DIALOGUE_SCHEMA_VERSION,
    contentScope: NPC_CONTENT_SCOPE,
    promptVersion: PACK2_PROMPT_VERSION,
    byBucket: {},
  };
}

async function loadDocument() {
  return readJson(OUTPUT_FILE, emptyDocument());
}

function validateRecord(record, bucket) {
  const errors = [];
  if (!record || !Array.isArray(record.entries) || record.entries.length !== bucket.count) {
    return { ok: false, errors: [{ code: 'R1', field: 'entries', message: `必须恰好生成 ${bucket.count} 条对话` }] };
  }
  const signatures = new Set();
  record.entries.forEach((entry, index) => {
    const result = validateNpcDialogueEntry(entry, bucket);
    errors.push(...result.errors.map((error) => ({ ...error, field: `entries.${index}.${error.field}` })));
    const signature = `${entry.greeting}|${entry.followUp}|${entry.directionLead}`;
    if (signatures.has(signature)) errors.push({ code: 'R11', field: `entries.${index}`, message: '同桶对话不得雷同' });
    signatures.add(signature);
  });
  return { ok: errors.length === 0, errors };
}

function isReusable(record, bucket) {
  return record?.meta?.promptVersion === PACK2_PROMPT_VERSION && validateRecord(record, bucket).ok;
}

async function mergeRecords(records) {
  if (!records.length) return;
  const current = await loadDocument();
  const byBucket = { ...(current.byBucket ?? {}) };
  for (const record of records) byBucket[record.bucketKey] = record;
  const sorted = Object.fromEntries(Object.keys(byBucket).sort().map((key) => [key, byBucket[key]]));
  await atomicWriteJson(OUTPUT_FILE, {
    schemaVersion: NPC_DIALOGUE_SCHEMA_VERSION,
    contentScope: NPC_CONTENT_SCOPE,
    promptVersion: PACK2_PROMPT_VERSION,
    updatedAt: new Date().toISOString(),
    byBucket: sorted,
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
  return estimateCostUsd({
    model: pricingModel,
    count: 1,
    batch,
    avgInputTokens: usage?.prompt_tokens ?? 0,
    avgOutputTokens: usage?.completion_tokens ?? 0,
  });
}

async function appendUsage({ cmd, model, usage = null, batch = false, batchId = null, bucketKey = null }) {
  const row = {
    ts: new Date().toISOString(),
    cmd,
    model,
    bucketKey,
    promptTokens: usage?.prompt_tokens ?? 0,
    completionTokens: usage?.completion_tokens ?? 0,
    estimatedUsd: usageCost(model, usage, batch),
    batchId,
  };
  await mkdir(CACHE_DIR, { recursive: true });
  await appendFile(USAGE_FILE, `${JSON.stringify(row)}\n`, 'utf8');
}

async function apiResponse(config, { cmd, route, method = 'GET', body, form, text = false, model, batchId = null }) {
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
    try { data = JSON.parse(responseText); } catch { data = null; }
  }
  await appendUsage({ cmd, model, usage: data?.usage, batchId });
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

function buildChatBody(model, bucket, repair = null) {
  const repairText = repair?.length
    ? `\n上次输出未通过校验，请逐项修复并完整重发：${repair.map((error) => `${error.code} ${error.field}: ${error.message}`).join('；')}`
    : '';
  const schema = structuredClone(RESPONSE_SCHEMA);
  schema.properties.entries.minItems = bucket.count;
  schema.properties.entries.maxItems = bucket.count;
  return {
    model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `对话桶输入：\n${JSON.stringify({ bucketKey: bucket.bucketKey, zoneLabel: bucket.zoneLabel, role: bucket.role, time: bucket.time, count: bucket.count })}${repairText}` },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'npc_dialogue_bucket', strict: true, schema },
    },
  };
}

function parseGeneratedContent(body) {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('响应缺少 JSON 对话内容');
  return JSON.parse(content);
}

function authoritativeRecord(generated, bucket, model, mode) {
  return {
    bucketKey: bucket.bucketKey,
    zoneId: bucket.zoneId,
    zoneLabel: bucket.zoneLabel,
    role: bucket.role,
    roleKey: bucket.roleKey,
    time: bucket.time,
    contentScope: NPC_CONTENT_SCOPE,
    entries: Array.isArray(generated?.entries) ? generated.entries.map((entry, index) => ({
      id: `${bucket.bucketKey}:${String(index + 1).padStart(2, '0')}`,
      greeting: entry?.greeting,
      followUp: entry?.followUp,
      directionLead: entry?.directionLead,
      mood: entry?.mood,
    })) : generated?.entries,
    meta: { promptVersion: PACK2_PROMPT_VERSION, model, mode, generatedAt: new Date().toISOString() },
  };
}

async function generateBucket({ config, bucket, model, cmd, maxRetries = 2, initialRepair = null, batchId = null }) {
  const usage = { promptTokens: 0, completionTokens: 0, costUsd: 0, calls: 0 };
  let repair = initialRepair;
  let record = null;
  let validation = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const body = await apiWithRetry(config, { cmd, route: '/chat/completions', method: 'POST', body: buildChatBody(model, bucket, repair), model, batchId });
    const responseUsage = body?.usage ?? {};
    usage.promptTokens += responseUsage.prompt_tokens ?? 0;
    usage.completionTokens += responseUsage.completion_tokens ?? 0;
    usage.costUsd += usageCost(model, responseUsage);
    usage.calls += 1;
    try {
      record = authoritativeRecord(parseGeneratedContent(body), bucket, model, cmd);
      validation = validateRecord(record, bucket);
      if (validation.ok) return { record, validation, usage, attempts: attempt + 1 };
      repair = validation.errors;
    } catch (error) {
      record = null;
      validation = { ok: false, errors: [{ code: 'R1', field: 'content', message: `模型输出无法解析：${redact(error.message)}` }] };
      repair = validation.errors;
    }
  }
  return { record, validation, usage, attempts: maxRetries + 1 };
}

function estimateCommand() {
  const dialogueCount = BUCKETS.reduce((sum, bucket) => sum + bucket.count, 0);
  console.log(`NPC 对话矩阵：${BUCKETS.length} 桶 / ${dialogueCount} 组对话；每桶 1 条 Batch 请求`);
  console.log('模型\t标准价 USD\tBatch 5折 USD');
  for (const model of ['gpt-6.2-sol', 'gpt-6.2-astra']) {
    const standard = estimateNpcCostUsd({ model, bucketCount: BUCKETS.length, dialogueCount, batch: false });
    const batch = estimateNpcCostUsd({ model, bucketCount: BUCKETS.length, dialogueCount, batch: true });
    console.log(`${model}\t${standard.toFixed(4)}\t${batch.toFixed(4)}`);
  }
  console.log('估算口径：每桶输入 950 tokens、输出 620 tokens；仅为离线预算，不代表实测用量。');
}

async function sampleCommand(flags) {
  const buckets = NPC_SAMPLE_BUCKET_KEYS.map((key) => BUCKET_BY_KEY.get(key));
  const model = flags.model ?? 'gpt-6.2-astra';
  const config = await getApiConfig();
  const items = [];
  for (const bucket of buckets) {
    const result = await generateBucket({ config, bucket, model, cmd: 'sample' });
    items.push({ bucketKey: bucket.bucketKey, ...result });
    console.log(`\n=== ${bucket.bucketKey} ${bucket.zoneLabel} / ${bucket.role} ===`);
    console.log(JSON.stringify(result.record, null, 2));
    console.log(`校验：${result.validation.ok ? '通过' : JSON.stringify(result.validation.errors)}`);
    console.log(`实测：${result.usage.calls} 次，prompt ${result.usage.promptTokens}，completion ${result.usage.completionTokens}，$${result.usage.costUsd.toFixed(6)}`);
  }
  const safeModel = model.replace(/[^A-Za-z0-9._-]/g, '-');
  await atomicWriteJson(path.join(CACHE_DIR, `sample-preview-${safeModel}.json`), { model, generatedAt: new Date().toISOString(), items });
  if (flags.apply) {
    const accepted = items.filter((item) => item.validation.ok).map((item) => item.record);
    await mergeRecords(accepted);
    console.log(`已原子合并 ${accepted.length} 个合格样本桶`);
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

async function batchSubmitCommand(flags) {
  const document = await loadDocument();
  const buckets = BUCKETS.filter((bucket) => flags.force || !isReusable(document.byBucket?.[bucket.bucketKey], bucket));
  if (!buckets.length) {
    console.log('没有待提交对话桶，未发起 API 请求');
    return;
  }
  const model = flags.model ?? 'gpt-6.2-astra';
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const inputPath = path.join(BATCH_DIR, `${runId}-input.jsonl`);
  const jsonl = buckets.map((bucket) => JSON.stringify({
    custom_id: bucket.bucketKey,
    method: 'POST',
    url: '/v1/chat/completions',
    body: buildChatBody(model, bucket),
  })).join('\n');
  await atomicWrite(inputPath, `${jsonl}\n`);
  const config = await getApiConfig();
  const form = new FormData();
  form.append('purpose', 'batch');
  form.append('file', new Blob([await readFile(inputPath)], { type: 'application/jsonl' }), path.basename(inputPath));
  const uploaded = await apiWithRetry(config, { cmd: 'batch-submit-upload', route: '/files', method: 'POST', form, model });
  const batch = await apiWithRetry(config, {
    cmd: 'batch-submit-create', route: '/batches', method: 'POST', model,
    body: { input_file_id: uploaded.id, endpoint: '/v1/chat/completions', completion_window: '24h' },
  });
  await updateBatchState(batch.id, {
    runId, model, inputPath, inputFileId: uploaded.id, outputFileId: batch.output_file_id ?? null,
    errorFileId: batch.error_file_id ?? null, status: batch.status, createdAt: new Date().toISOString(), count: buckets.length,
  });
  console.log(`已提交 ${buckets.length} 桶，batch id：${batch.id}，状态：${batch.status}`);
}

async function batchStatusCommand(flags) {
  const batchId = await resolveBatchId(flags);
  const state = await loadBatchState();
  const model = state.batches[batchId]?.model ?? flags.model ?? 'gpt-6.2-astra';
  const config = await getApiConfig();
  const batch = await apiWithRetry(config, { cmd: 'batch-status', route: `/batches/${batchId}`, model, batchId });
  await updateBatchState(batchId, { status: batch.status, outputFileId: batch.output_file_id ?? null, errorFileId: batch.error_file_id ?? null });
  console.log(JSON.stringify({ id: batch.id, status: batch.status, requestCounts: batch.request_counts ?? null, responseUsage: batch.usage ?? null }, null, 2));
}

async function appendRejected(rows) {
  if (!rows.length) return;
  await mkdir(CACHE_DIR, { recursive: true });
  await appendFile(REJECTED_FILE, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, 'utf8');
}

async function batchCollectCommand(flags) {
  const batchId = await resolveBatchId(flags);
  const state = await loadBatchState();
  const model = state.batches[batchId]?.model ?? flags.model ?? 'gpt-6.2-astra';
  const config = await getApiConfig();
  const batch = await apiWithRetry(config, { cmd: 'batch-collect-status', route: `/batches/${batchId}`, model, batchId });
  if (!batch.output_file_id && !batch.error_file_id) throw new Error(`批次 ${batchId} 尚无可回收文件，状态 ${batch.status}`);
  const accepted = [];
  const rejected = [];
  if (batch.output_file_id) {
    const output = await apiWithRetry(config, { cmd: 'batch-collect-output', route: `/files/${batch.output_file_id}/content`, text: true, model, batchId });
    for (const line of output.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      const bucket = BUCKET_BY_KEY.get(row.custom_id);
      const body = row.response?.body;
      if (!bucket || row.error || (row.response?.status_code ?? 200) >= 400) {
        const errText = row.error == null ? '批次请求失败或对话桶不存在' : (typeof row.error === 'string' ? row.error : JSON.stringify(row.error));
        rejected.push({ ts: new Date().toISOString(), cmd: 'batch-collect', bucketKey: row.custom_id, errors: [{ code: 'BATCH_ERROR', field: 'response', message: redact(errText) }], raw: row });
        continue;
      }
      await appendUsage({ cmd: 'batch-collect-result', model: body?.model ?? model, usage: body?.usage, batch: true, batchId, bucketKey: row.custom_id });
      try {
        const record = authoritativeRecord(parseGeneratedContent(body), bucket, model, 'batch');
        const validation = validateRecord(record, bucket);
        if (validation.ok) accepted.push(record);
        else rejected.push({ ts: new Date().toISOString(), cmd: 'batch-collect', bucketKey: bucket.bucketKey, errors: validation.errors, record });
      } catch (error) {
        rejected.push({ ts: new Date().toISOString(), cmd: 'batch-collect', bucketKey: row.custom_id, errors: [{ code: 'R1', field: 'content', message: `模型输出无法解析：${redact(error.message)}` }], raw: row });
      }
    }
  }
  if (batch.error_file_id) {
    const text = await apiWithRetry(config, { cmd: 'batch-collect-errors', route: `/files/${batch.error_file_id}/content`, text: true, model, batchId });
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      rejected.push({ ts: new Date().toISOString(), cmd: 'batch-collect-error-file', bucketKey: row.custom_id ?? null, errors: [{ code: 'BATCH_ERROR', field: 'response', message: 'OpenAI Batch 错误文件记录' }], raw: row });
    }
  }
  await mergeRecords(accepted);
  await appendRejected(rejected);
  await updateBatchState(batchId, { status: batch.status, outputFileId: batch.output_file_id, errorFileId: batch.error_file_id ?? null, collectedAt: new Date().toISOString(), accepted: accepted.length, rejected: rejected.length });
  console.log(`合格 ${accepted.length} 桶已原子合并；不合格 ${rejected.length} 桶已追加 rejected.jsonl`);
}

async function latestRejected() {
  const latest = new Map();
  if (!fs.existsSync(REJECTED_FILE)) return latest;
  for (const line of (await readFile(REJECTED_FILE, 'utf8')).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.bucketKey) latest.set(row.bucketKey, row);
  }
  return latest;
}

async function realtimeCommand(flags) {
  const rejected = flags['retry-rejected'] ? await latestRejected() : new Map();
  let keys = flags.buckets ? String(flags.buckets).split(',').map((key) => key.trim()).filter(Boolean) : BUCKETS.map((bucket) => bucket.bucketKey);
  if (flags['retry-rejected']) keys = [...rejected.keys()];
  if (!keys.length) throw new Error('没有可补跑的拒收桶');
  const document = await loadDocument();
  const buckets = keys.map((key) => {
    const bucket = BUCKET_BY_KEY.get(key);
    if (!bucket) throw new Error(`未知对话桶：${key}`);
    return bucket;
  }).filter((bucket) => flags.force || !isReusable(document.byBucket?.[bucket.bucketKey], bucket));
  if (!buckets.length) {
    console.log('没有待生成对话桶，未发起 API 请求');
    return;
  }
  const model = flags.model ?? 'gpt-6.2-astra';
  const concurrency = Number(flags.concurrency ?? 3);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');
  const config = await getApiConfig();
  const failed = [];
  let cursor = 0;
  let writeChain = Promise.resolve();
  const queueMerge = (record) => {
    const operation = writeChain.then(() => mergeRecords([record]));
    writeChain = operation.catch(() => {});
    return operation;
  };
  async function worker() {
    while (cursor < buckets.length) {
      const bucket = buckets[cursor++];
      const result = await generateBucket({ config, bucket, model, cmd: 'realtime', initialRepair: rejected.get(bucket.bucketKey)?.errors ?? null });
      if (result.validation.ok) {
        await queueMerge(result.record);
        console.log(`通过并落盘：${bucket.bucketKey}`);
      } else {
        failed.push({ ts: new Date().toISOString(), cmd: 'realtime', bucketKey: bucket.bucketKey, errors: result.validation.errors, record: result.record });
        console.log(`仍不合格：${bucket.bucketKey} ${JSON.stringify(result.validation.errors)}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, buckets.length) }, worker));
  await appendRejected(failed);
  console.log(`实时生成完成：合格 ${buckets.length - failed.length}，不合格 ${failed.length}`);
  if (failed.length) process.exitCode = 1;
}

async function validateCommand(flags) {
  const file = path.resolve(ROOT, flags.file ?? 'data/npc-dialogues.json');
  const document = await readJson(file);
  if (!document) throw new Error(`校验文件不存在：${file}`);
  const result = validateNpcDialoguesDocument(document);
  if (!result.ok) {
    for (const error of result.errors) console.error(`${error.code}\t${error.field}\t${error.message}`);
    console.error(`校验失败：${result.errors.length} 个错误`);
    process.exitCode = 1;
    return;
  }
  const count = Object.values(document.byBucket).reduce((sum, record) => sum + record.entries.length, 0);
  console.log(`校验通过：${Object.keys(document.byBucket).length} 桶 / ${count} 组对话`);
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
  console.log('用法：node scripts/generate-npc-dialogues.mjs <sample|batch-submit|batch-status|batch-collect|realtime|validate> [flags]，或 --estimate');
}

async function main() {
  const args = process.argv.slice(2);
  let command = args[0] && !args[0].startsWith('--') ? args.shift() : null;
  const flags = parseFlags(args);
  if (flags.estimate) command = 'estimate';
  switch (command) {
    case 'estimate': estimateCommand(flags); break;
    case 'sample': await sampleCommand(flags); break;
    case 'batch-submit': await batchSubmitCommand(flags); break;
    case 'batch-status': await batchStatusCommand(flags); break;
    case 'batch-collect': await batchCollectCommand(flags); break;
    case 'realtime': await realtimeCommand(flags); break;
    case 'validate': await validateCommand(flags); break;
    default: printHelp();
  }
}

main().catch((error) => {
  console.error(redact(error?.message ?? error));
  process.exitCode = 1;
});
