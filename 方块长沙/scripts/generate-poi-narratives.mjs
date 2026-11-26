import fs from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import {
  CONTENT_SCOPE,
  CURRENT_PROMPT_VERSION,
  FACTUAL_SOURCE,
  MODEL_PRICING,
  NARRATIVE_SCHEMA_VERSION,
  SAMPLE_POI_IDS,
  buildSafePoiInput,
  computeSourceHash,
  estimateCostUsd,
  selectPoisByScope,
  validateNarrativeEntry,
  validateNarrativesDocument,
} from './lib/poi-narratives-validator.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POIS_FILE = path.join(ROOT, 'data', 'pois.json');
const NARRATIVES_FILE = path.join(ROOT, 'data', 'poi-narratives.json');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'poi-narratives');
const BATCH_DIR = path.join(CACHE_DIR, 'batches');
const STATE_FILE = path.join(BATCH_DIR, 'state.json');
const REJECTED_FILE = path.join(CACHE_DIR, 'rejected.jsonl');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const activeSecrets = [];

const RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    tagline: {
      type: 'string',
      description: '12–20字，一句话长沙风物题记（如片区气质或历史意象），不加句号或以短句收束。',
    },
    culturalIntro: {
      type: 'string',
      description: '65–100字，文化渊源与片区空间气质介绍；知名地标可写公认文化脉络与湖湘风貌，长尾社区景点克制写步行环境，不虚构年代数字、人物典故、尺寸、票价或室内陈列。',
    },
    detail: {
      type: 'string',
      description: '18–30字，游戏内任务行动引导（用“沿……走近/缓步/留意……”等漫步动词句式），纯体验提示，绝不断言具体方位入口或开放状态。',
    },
    stamp: {
      type: 'string',
      description: '4–6字，凝练典雅的打卡印章短名（如“古城望阁”“岳麓寻幽”），避免空泛的“步行印记”。',
    },
    stampNote: {
      type: 'string',
      description: '14–22字，印章铭文短句，呼应该地点的独特风物与到访心境。',
    },
    photoGuide: {
      type: 'object',
      additionalProperties: false,
      properties: {
        visualFocus: {
          type: 'string',
          description: '12–24字，具体视觉看点（轮廓、飞檐、青砖、水岸倒影、林荫纵深或城市天际线等）。',
        },
        framing: {
          type: 'string',
          description: '28–48字，相对机位与构图思路（如退至开阔街口仰拍、借前景树影或街巷线条做引导线、留白等），严禁坐标与方位门洞。',
        },
        suggestedTime: {
          type: 'string',
          enum: ['day', 'sunset', 'night'],
          description: '游戏三档光线枚举：day（晴日）、sunset（黄昏）、night（夜色）。',
        },
        timeReason: {
          type: 'string',
          description: '12–22字，推荐该光线时段的光影与氛围理由。',
        },
      },
      required: ['visualFocus', 'framing', 'suggestedTime', 'timeReason'],
    },
  },
  required: ['tagline', 'culturalIntro', 'detail', 'stamp', 'stampNote', 'photoGuide'],
};

const SYSTEM_PROMPT = `你是熟悉湖湘文脉与长沙城市肌理的步行笔记作者，为三维方块风长沙漫步游戏撰写景点图鉴文案与摄影看点。文风沉静、有地域质感、有画面感，避免空洞抽象和廉价营销腔。

【事实与契约红线（严格遵守）】
1. 知名长沙地标可自然融入公认的历史文化意象与片区风貌（如古城垣、岳麓文脉、湘江洲岛、老街市井、湖山林荫等）；但对不熟悉的长尾社区公园或通用名场馆，必须克制泛写，只结合名称、片区与类别写步行感受与光影构图，严禁杜撰不存在的典故或园区设施。
2. 严禁写经纬度、坐标、门牌号、公交路线或地铁口。
3. 严禁写票价、收费、免费、购票、预约、开放时间、闭馆日或具体时刻。
4. 仅当输入 grade 非空时才可提及完全一致的 A 级；输入 grade 为 null 时严禁出现任何 A 级/AAA/5A 等评级词（即使其隶属更高评级父景区）。
5. 严禁写任何具体尺寸、面积、海拔、高度、楼层或台阶数字（包括中文数词+米/公里/亩/公顷/层）。
6. 严禁断言具体方位出入口（不得写“从东门/南门/正门进入/开放”），严禁宣称“完整还原、1:1复刻、精细建模、步入展厅/室内参观、场馆内陈列”；全部视角聚焦外部街景、片区轮廓与公开漫步体验。
7. 行政区只能使用输入 districts 中列出的区县名；多区 POI 不得擅自归入单一区，districts 为空时不写任何区县名。非明确临江景点（名称或现实位置不在湘江畔）切勿擅写“湘江水岸/近湘江”；建筑称谓须与本体一致（阁称阁、亭称亭、院称院，不把阁写成塔）。
8. 严禁换行、Markdown、URL，以及“网红打卡、打卡圣地、必去景点、绝对不容错过、绝美出片、宝藏打卡、天花板”等营销词。

【字数控制（按 Unicode 字符数计，含标点，请宁可落在区间中部也不要压线）】
- tagline: 12–20 字（允许 10–24）
- culturalIntro: 65–100 字（允许 55–115）
- detail: 18–30 字（允许 16–36，必须是步行行动引导句）
- stamp: 4–6 字（允许 4–8，有地方辨识度）
- stampNote: 14–22 字（允许 12–26）
- photoGuide.visualFocus: 12–24 字（允许 10–28）
- photoGuide.framing: 28–48 字（允许 24–54）
- photoGuide.timeReason: 12–22 字（允许 10–26）

【参考示例（仅示范结构、口吻与字数，禁止照搬地理意象）】
输入：{"name":"白果园历史文化街区","districts":["芙蓉区"],"category":"历史街区","grade":null}
输出：{"tagline":"老城深巷里的青砖烟火，藏着长沙市井旧韵","culturalIntro":"白果园位于芙蓉区老城腹地，麻石窄巷与青砖老墙勾勒出慢节奏的街区肌理。穿行其间，可见修旧如旧的传统民居轮廓与街角日常烟火交织，在闹市之侧保留了一份安静松弛的老长沙记忆。","detail":"沿麻石老巷缓步穿行，留意青砖立面、转角屋檐与市井光影。","stamp":"青巷拾光","stampNote":"步入老城深巷，收下一段麻石与青砖的旧日微光。","photoGuide":{"visualFocus":"青砖立面纹理、麻石巷道纵深与错落屋檐线条","framing":"站在巷口微偏一侧顺巷道纵深取景，以两侧墙体形成自然引导线，上方留出窄幅天空。","suggestedTime":"day","timeReason":"晴日斜光落入窄巷时，墙面明暗与砖缝质感最为清晰。"}}`;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function redact(value) {
  let text = String(value ?? '');
  for (const secret of activeSecrets) {
    if (secret) text = text.split(secret).join('[REDACTED]');
  }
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

async function loadPois() {
  const document = await readJson(POIS_FILE);
  const records = Array.isArray(document) ? document : document.records;
  return { records, poiById: new Map(records.map((poi) => [poi.id, poi])) };
}

function emptyNarrativesDocument() {
  return {
    schemaVersion: NARRATIVE_SCHEMA_VERSION,
    contentScope: CONTENT_SCOPE,
    factualSource: FACTUAL_SOURCE,
    promptVersion: CURRENT_PROMPT_VERSION,
    byId: {},
  };
}

async function loadNarratives() {
  return (await readJson(NARRATIVES_FILE, emptyNarrativesDocument()));
}

function isReusable(entry, poi, poiById) {
  if (!entry || !poi) return false;
  const sourceHash = computeSourceHash(buildSafePoiInput(poi, poiById));
  return entry.meta?.sourceHash === sourceHash
    && entry.meta?.promptVersion === CURRENT_PROMPT_VERSION
    && validateNarrativeEntry(entry, poi).ok;
}

async function mergeNarratives(entries) {
  if (entries.length === 0) return;
  const current = await loadNarratives();
  const byId = { ...(current.byId ?? {}) };
  for (const entry of entries) byId[entry.id] = entry;
  const sorted = Object.fromEntries(Object.keys(byId).sort().map((id) => [id, byId[id]]));
  await atomicWriteJson(NARRATIVES_FILE, {
    schemaVersion: NARRATIVE_SCHEMA_VERSION,
    contentScope: CONTENT_SCOPE,
    factualSource: FACTUAL_SOURCE,
    promptVersion: CURRENT_PROMPT_VERSION,
    updatedAt: new Date().toISOString(),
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
  if (!model) return null;
  if (MODEL_PRICING[model]) return model;
  const keys = Object.keys(MODEL_PRICING).sort((a, b) => b.length - a.length);
  return keys.find((key) => model.startsWith(`${key}-`)) ?? null;
}

function usageCost(model, usage, batch) {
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

async function appendUsage({ cmd, model, usage = null, batch = false, batchId = null }) {
  const promptTokens = usage?.prompt_tokens ?? 0;
  const completionTokens = usage?.completion_tokens ?? 0;
  const row = {
    ts: new Date().toISOString(),
    cmd,
    model,
    promptTokens,
    completionTokens,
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
  if (!response.ok) {
    const detail = redact(responseText).slice(0, 800);
    throw new HttpError(response.status, `OpenAI HTTP ${response.status}: ${detail}`);
  }
  return text ? responseText : data;
}

async function apiWithRetry(config, options, retries = 3) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await apiResponse(config, options);
    } catch (error) {
      if (!(error instanceof HttpError) || ![429, 500, 502, 503, 504].includes(error.status) || attempt >= retries) {
        throw error;
      }
      await delay(500 * (2 ** attempt));
    }
  }
}

function buildChatBody(model, safeInput, repair = null) {
  const repairText = repair?.length
    ? `\n上一次未通过离线校验，请定向修复这些问题并重新完整输出：${repair.map((error) => `${error.code} ${error.field}: ${error.message}`).join('；')}`
    : '';
  return {
    model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `脱敏 POI 输入：\n${JSON.stringify(safeInput)}${repairText}` },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'poi_narrative', strict: true, schema: RESPONSE_SCHEMA },
    },
  };
}

function parseGeneratedContent(body) {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('响应缺少 JSON 文案内容');
  return JSON.parse(content);
}

function authoritativeEntry(generated, poi, safeInput, model, mode) {
  return {
    id: poi.id,
    name: poi.name,
    contentScope: CONTENT_SCOPE,
    factualSource: FACTUAL_SOURCE,
    tagline: generated?.tagline,
    culturalIntro: generated?.culturalIntro,
    detail: generated?.detail,
    stamp: generated?.stamp,
    stampNote: generated?.stampNote,
    photoGuide: generated?.photoGuide,
    meta: {
      sourceHash: computeSourceHash(safeInput),
      promptVersion: CURRENT_PROMPT_VERSION,
      model,
      mode,
      generatedAt: new Date().toISOString(),
    },
  };
}

async function generateNarrative({ config, poi, poiById, model, cmd, maxRetries = 2, initialRepair = null, batchId = null }) {
  const safeInput = buildSafePoiInput(poi, poiById);
  const usage = { promptTokens: 0, completionTokens: 0, costUsd: 0, calls: 0 };
  let repair = initialRepair;
  let lastEntry = null;
  let lastValidation = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const body = await apiWithRetry(config, {
      cmd,
      route: '/chat/completions',
      method: 'POST',
      body: buildChatBody(model, safeInput, repair),
      model,
      batchId,
    });
    const responseUsage = body?.usage ?? {};
    usage.promptTokens += responseUsage.prompt_tokens ?? 0;
    usage.completionTokens += responseUsage.completion_tokens ?? 0;
    usage.costUsd += usageCost(model, responseUsage, false);
    usage.calls += 1;

    let generated;
    try {
      generated = parseGeneratedContent(body);
    } catch (error) {
      lastEntry = null;
      lastValidation = {
        ok: false,
        errors: [{ code: 'R1', field: 'content', message: `模型输出无法解析：${redact(error.message)}` }],
      };
      repair = lastValidation.errors;
      continue;
    }
    lastEntry = authoritativeEntry(generated, poi, safeInput, model, cmd);
    lastValidation = validateNarrativeEntry(lastEntry, poi);
    if (lastValidation.ok) return { entry: lastEntry, validation: lastValidation, usage, attempts: attempt + 1 };
    repair = lastValidation.errors;
  }
  return { entry: lastEntry, validation: lastValidation, usage, attempts: maxRetries + 1 };
}

async function estimateCommand(flags) {
  const scope = flags.scope ?? 'urban';
  if (!['urban', 'all', 'sample'].includes(scope)) throw new Error('--scope 仅支持 urban、all、sample');
  const { records, poiById } = await loadPois();
  const selected = selectPoisByScope(records, scope);
  const document = await loadNarratives();
  const skipped = selected.filter((poi) => isReusable(document.byId?.[poi.id], poi, poiById)).length;
  const pending = selected.length - skipped;
  console.log(`范围 ${scope}：总条数 ${selected.length}，可跳过 ${skipped}，待生成 ${pending}`);
  console.log('模型\t标准价 USD\tBatch 5折 USD');
  for (const model of Object.keys(MODEL_PRICING)) {
    const standard = estimateCostUsd({ model, count: pending, batch: false });
    const batch = estimateCostUsd({ model, count: pending, batch: true });
    console.log(`${model}\t${standard.toFixed(4)}\t${batch.toFixed(4)}`);
  }
}

function selectedPois(records, scope, ids = null) {
  if (ids?.length) {
    const byId = new Map(records.map((poi) => [poi.id, poi]));
    return ids.map((id) => {
      const poi = byId.get(id);
      if (!poi) throw new Error(`未知 POI id：${id}`);
      return poi;
    });
  }
  return selectPoisByScope(records, scope);
}

function printProjection(model, usage) {
  if (!usage.calls) return;
  const avgInputTokens = usage.promptTokens / usage.calls;
  const avgOutputTokens = usage.completionTokens / usage.calls;
  console.log(`实测：${usage.calls} 次响应，prompt ${usage.promptTokens} tokens，completion ${usage.completionTokens} tokens，估算费用 $${usage.costUsd.toFixed(6)}`);
  for (const count of [298, 503]) {
    const projected = estimateCostUsd({ model, count, batch: true, avgInputTokens, avgOutputTokens });
    console.log(`按实测均值推算 ${count} 条 Batch 费用：$${projected.toFixed(4)}`);
  }
}

async function sampleCommand(flags) {
  const { records, poiById } = await loadPois();
  const ids = flags.ids ? String(flags.ids).split(',').map((id) => id.trim()).filter(Boolean) : [...SAMPLE_POI_IDS];
  const pois = selectedPois(records, 'sample', ids);
  const model = flags.model ?? 'gpt-4.1';
  const config = await getApiConfig();
  const items = [];
  const totalUsage = { promptTokens: 0, completionTokens: 0, costUsd: 0, calls: 0 };

  for (const poi of pois) {
    const result = await generateNarrative({ config, poi, poiById, model, cmd: 'sample', maxRetries: 2 });
    items.push({ id: poi.id, ...result });
    for (const key of Object.keys(totalUsage)) totalUsage[key] += result.usage[key];
    console.log(`\n=== ${poi.id} ${poi.name} ===`);
    console.log(JSON.stringify(result.entry, null, 2));
    console.log(`校验：${result.validation.ok ? '通过' : JSON.stringify(result.validation.errors)}`);
    console.log(`本条：prompt ${result.usage.promptTokens}，completion ${result.usage.completionTokens}，$${result.usage.costUsd.toFixed(6)}，尝试 ${result.attempts} 次`);
  }
  await atomicWriteJson(path.join(CACHE_DIR, 'sample-preview.json'), {
    schemaVersion: NARRATIVE_SCHEMA_VERSION,
    model,
    generatedAt: new Date().toISOString(),
    items,
  });
  printProjection(model, totalUsage);
  if (flags.apply) {
    const accepted = items.filter((item) => item.validation.ok).map((item) => item.entry);
    await mergeNarratives(accepted);
    console.log(`已原子合并 ${accepted.length} 条合格文案至 data/poi-narratives.json`);
  }
  if (items.some((item) => !item.validation.ok)) process.exitCode = 1;
}

async function loadBatchState() {
  return (await readJson(STATE_FILE, { schemaVersion: 1, currentBatchId: null, batches: {} }));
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
  const scope = flags.scope ?? 'urban';
  if (!['urban', 'all'].includes(scope)) throw new Error('batch-submit 的 --scope 仅支持 urban、all');
  const { records, poiById } = await loadPois();
  const document = await loadNarratives();
  let pois = selectPoisByScope(records, scope)
    .filter((poi) => flags.force || !isReusable(document.byId?.[poi.id], poi, poiById));
  if (flags.limit !== undefined) {
    const limit = Number(flags.limit);
    if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit 必须是正整数');
    pois = pois.slice(0, limit);
  }
  if (pois.length === 0) {
    console.log('没有待提交条目，未发起 API 请求');
    return;
  }
  const model = flags.model ?? 'gpt-4.1';
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const inputPath = path.join(BATCH_DIR, `${runId}-input.jsonl`);
  const jsonl = pois.map((poi) => JSON.stringify({
    custom_id: poi.id,
    method: 'POST',
    url: '/v1/chat/completions',
    body: buildChatBody(model, buildSafePoiInput(poi, poiById)),
  })).join('\n');
  await atomicWrite(inputPath, `${jsonl}\n`);

  const config = await getApiConfig();
  const form = new FormData();
  form.append('purpose', 'batch');
  form.append('file', new Blob([await readFile(inputPath)], { type: 'application/jsonl' }), path.basename(inputPath));
  const uploaded = await apiWithRetry(config, { cmd: 'batch-submit-upload', route: '/files', method: 'POST', form, model });
  const batch = await apiWithRetry(config, {
    cmd: 'batch-submit-create',
    route: '/batches',
    method: 'POST',
    body: { input_file_id: uploaded.id, endpoint: '/v1/chat/completions', completion_window: '24h' },
    model,
  });
  await updateBatchState(batch.id, {
    runId,
    scope,
    model,
    inputPath,
    inputFileId: uploaded.id,
    outputFileId: batch.output_file_id ?? null,
    errorFileId: batch.error_file_id ?? null,
    status: batch.status,
    createdAt: new Date().toISOString(),
    count: pois.length,
  });
  console.log(`已提交 ${pois.length} 条，batch id：${batch.id}，状态：${batch.status}`);
}

async function usageTotalsForBatch(batchId) {
  if (!fs.existsSync(USAGE_FILE)) return { promptTokens: 0, completionTokens: 0, estimatedUsd: 0 };
  const totals = { promptTokens: 0, completionTokens: 0, estimatedUsd: 0 };
  for (const line of (await readFile(USAGE_FILE, 'utf8')).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.batchId !== batchId) continue;
    totals.promptTokens += row.promptTokens ?? 0;
    totals.completionTokens += row.completionTokens ?? 0;
    totals.estimatedUsd += row.estimatedUsd ?? 0;
  }
  return totals;
}

async function batchStatusCommand(flags) {
  const batchId = await resolveBatchId(flags);
  const state = await loadBatchState();
  const model = state.batches[batchId]?.model ?? flags.model ?? 'gpt-4.1';
  const config = await getApiConfig();
  const batch = await apiWithRetry(config, { cmd: 'batch-status', route: `/batches/${batchId}`, model, batchId });
  await updateBatchState(batchId, {
    status: batch.status,
    outputFileId: batch.output_file_id ?? null,
    errorFileId: batch.error_file_id ?? null,
  });
  console.log(JSON.stringify({
    id: batch.id,
    status: batch.status,
    requestCounts: batch.request_counts ?? null,
    responseUsage: batch.usage ?? null,
    localCollectedUsage: await usageTotalsForBatch(batchId),
  }, null, 2));
}

async function appendRejected(rows) {
  if (rows.length === 0) return;
  await mkdir(CACHE_DIR, { recursive: true });
  await appendFile(REJECTED_FILE, rows.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8');
}

function codeStatistics(rows) {
  const counts = {};
  for (const row of rows) {
    for (const error of row.errors ?? []) counts[error.code] = (counts[error.code] ?? 0) + 1;
  }
  return counts;
}

async function batchCollectCommand(flags) {
  const batchId = await resolveBatchId(flags);
  const state = await loadBatchState();
  const model = state.batches[batchId]?.model ?? flags.model ?? 'gpt-4.1';
  const config = await getApiConfig();
  const batch = await apiWithRetry(config, { cmd: 'batch-collect-status', route: `/batches/${batchId}`, model, batchId });
  if (!batch.output_file_id && !batch.error_file_id) {
    throw new Error(`批次 ${batchId} 尚无 output_file_id 或 error_file_id，当前状态 ${batch.status}`);
  }
  const { records, poiById } = await loadPois();
  const accepted = [];
  const rejected = [];

  if (batch.output_file_id) {
    const output = await apiWithRetry(config, {
      cmd: 'batch-collect-output',
      route: `/files/${batch.output_file_id}/content`,
      text: true,
      model,
      batchId,
    });

    for (const line of output.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      const poi = poiById.get(row.custom_id);
      const body = row.response?.body;
      if (!poi || row.error || (row.response?.status_code ?? 200) >= 400) {
        const errText = row.error == null
          ? '批次请求失败或 POI 不存在'
          : (typeof row.error === 'string' ? row.error : JSON.stringify(row.error));
        rejected.push({
          ts: new Date().toISOString(),
          cmd: 'batch-collect',
          id: row.custom_id,
          errors: [{ code: 'BATCH_ERROR', field: 'response', message: redact(errText) }],
          raw: row,
        });
        continue;
      }
      await appendUsage({ cmd: 'batch-collect-result', model: body?.model ?? model, usage: body?.usage, batch: true, batchId });
      try {
        const generated = parseGeneratedContent(body);
        const entry = authoritativeEntry(generated, poi, buildSafePoiInput(poi, poiById), model, 'batch');
        const validation = validateNarrativeEntry(entry, poi);
        if (validation.ok) accepted.push(entry);
        else rejected.push({ ts: new Date().toISOString(), cmd: 'batch-collect', id: poi.id, errors: validation.errors, entry });
      } catch (error) {
        rejected.push({
          ts: new Date().toISOString(),
          cmd: 'batch-collect',
          id: poi.id,
          errors: [{ code: 'R1', field: 'content', message: `模型输出无法解析：${redact(error.message)}` }],
          raw: row,
        });
      }
    }
  }

  if (batch.error_file_id) {
    const errorsText = await apiWithRetry(config, {
      cmd: 'batch-collect-errors',
      route: `/files/${batch.error_file_id}/content`,
      text: true,
      model,
      batchId,
    });
    for (const line of errorsText.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      rejected.push({
        ts: new Date().toISOString(),
        cmd: 'batch-collect-error-file',
        id: row.custom_id ?? null,
        errors: [{ code: 'BATCH_ERROR', field: 'response', message: 'OpenAI Batch 错误文件记录' }],
        raw: row,
      });
    }
  }
  await mergeNarratives(accepted);
  await appendRejected(rejected);
  await updateBatchState(batchId, {
    status: batch.status,
    outputFileId: batch.output_file_id,
    errorFileId: batch.error_file_id ?? null,
    collectedAt: new Date().toISOString(),
    accepted: accepted.length,
    rejected: rejected.length,
  });
  console.log(`合格 ${accepted.length} 条已原子合并；不合格 ${rejected.length} 条已追加 rejected.jsonl`);
  console.log(`规则码统计：${JSON.stringify(codeStatistics(rejected))}`);
  console.log(`记录总数：${records.length}`);
}

async function latestRejected() {
  if (!fs.existsSync(REJECTED_FILE)) return new Map();
  const latest = new Map();
  for (const line of (await readFile(REJECTED_FILE, 'utf8')).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.id) latest.set(row.id, row);
  }
  return latest;
}

async function realtimeCommand(flags) {
  const scope = flags.scope ?? 'urban';
  if (!['urban', 'all'].includes(scope)) throw new Error('realtime 的 --scope 仅支持 urban、all');
  const { records, poiById } = await loadPois();
  const rejected = flags['retry-rejected'] ? await latestRejected() : new Map();
  let ids = flags.ids ? String(flags.ids).split(',').map((id) => id.trim()).filter(Boolean) : null;
  if (flags['retry-rejected']) ids = [...rejected.keys()];
  if (flags['retry-rejected'] && ids.length === 0) throw new Error('rejected.jsonl 没有可补跑条目');
  let pois = selectedPois(records, scope, ids);
  const document = await loadNarratives();
  pois = pois.filter((poi) => flags.force || !isReusable(document.byId?.[poi.id], poi, poiById));
  if (pois.length === 0) {
    console.log('没有待生成条目，未发起 API 请求');
    return;
  }

  const model = flags.model ?? 'gpt-4.1';
  const concurrency = Number(flags.concurrency ?? 3);
  const maxRetries = Number(flags['max-retries'] ?? 2);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');
  if (!Number.isInteger(maxRetries) || maxRetries < 0) throw new Error('--max-retries 必须是非负整数');
  const config = await getApiConfig();
  const failed = [];
  let cursor = 0;
  let writeChain = Promise.resolve();
  const queueMerge = (entry) => {
    const operation = writeChain.then(() => mergeNarratives([entry]));
    writeChain = operation.catch(() => {});
    return operation;
  };

  async function worker() {
    while (cursor < pois.length) {
      const poi = pois[cursor++];
      const result = await generateNarrative({
        config,
        poi,
        poiById,
        model,
        cmd: 'realtime',
        maxRetries,
        initialRepair: rejected.get(poi.id)?.errors ?? null,
      });
      if (result.validation.ok) {
        await queueMerge(result.entry);
        console.log(`通过并落盘：${poi.id} ${poi.name}`);
      } else {
        failed.push({ ts: new Date().toISOString(), cmd: 'realtime', id: poi.id, errors: result.validation.errors, entry: result.entry });
        console.log(`仍不合格：${poi.id} ${JSON.stringify(result.validation.errors)}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, pois.length) }, worker));
  await appendRejected(failed);
  console.log(`实时生成完成：合格 ${pois.length - failed.length}，不合格 ${failed.length}`);
  if (failed.length) process.exitCode = 1;
}

async function validateCommand(flags) {
  const { records } = await loadPois();
  const file = path.resolve(ROOT, flags.file ?? 'data/poi-narratives.json');
  const document = await readJson(file);
  if (!document) throw new Error(`校验文件不存在：${file}`);
  const result = validateNarrativesDocument(document, records);
  if (!result.ok) {
    for (const error of result.errors) console.error(`${error.code}\t${error.field}\t${error.message}`);
    process.exitCode = 1;
    console.error(`校验失败：${result.errors.length} 个错误`);
    return;
  }
  console.log(`校验通过：${Object.keys(document.byId).length} 条文案`);
}

function parseFlags(args) {
  const flags = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (!argument.startsWith('--')) continue;
    const equals = argument.indexOf('=');
    if (equals > 0) {
      flags[argument.slice(2, equals)] = argument.slice(equals + 1);
    } else {
      const key = argument.slice(2);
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
  console.log('用法：node scripts/generate-poi-narratives.mjs <estimate|sample|batch-submit|batch-status|batch-collect|realtime|validate> [flags]');
}

async function main() {
  const args = process.argv.slice(2);
  let command = args[0] && !args[0].startsWith('--') ? args.shift() : null;
  if (!command && args.includes('--estimate')) command = 'estimate';
  const flags = parseFlags(args);
  if (flags.estimate) command = 'estimate';
  switch (command) {
    case 'estimate': await estimateCommand(flags); break;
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
