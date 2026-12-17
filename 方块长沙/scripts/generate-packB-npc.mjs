import fs from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { estimateCostUsd, MODEL_PRICING } from './lib/poi-narratives-validator.mjs';
import {
  PACKB_CATALOG,
  PACKB_CONTENT_SCOPE,
  PACKB_DEFAULT_TEXT_MODEL,
  PACKB_DEFAULT_TTS_MODEL,
  PACKB_DIALOGUES_PER_BUCKET,
  PACKB_FACTUAL_SOURCE,
  PACKB_PILOT_KEYS,
  PACKB_PROMPT_VERSION,
  PACKB_SCHEMA_VERSION,
  PACKB_SECONDS_PER_CHAR,
  PACKB_TEXT_LIMITS,
  buildPackBAllTurnVoiceTargetsForBucket,
  buildPackBAudioTargets,
  buildPackBAudioTargetsForBucket,
  estimatePackBCostUsd,
  sha256Hex,
  validatePackBNpcBucket,
} from './lib/packB-npc-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'packB-npc');
const PILOT_DIR = path.join(CACHE_DIR, 'pilot');
const SCRIPTS_DIR = path.join(CACHE_DIR, 'scripts');
const BATCH_DIR = path.join(CACHE_DIR, 'batches');
const BATCH_STATE_FILE = path.join(CACHE_DIR, 'batch-state.json');
const REJECTED_FILE = path.join(CACHE_DIR, 'rejected.jsonl');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const MANIFEST_OUT_FILE = path.join(ROOT, 'data', 'npc-dialogues-v2.json');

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
  await writeFile(tempFile, content);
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

export function resolvePricingModel(model) {
  if (typeof model !== 'string' || !model) return null;
  return Object.keys(MODEL_PRICING)
    .sort((a, b) => b.length - a.length)
    .find((key) => model === key || model.startsWith(`${key}-`)) ?? null;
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
    try { data = JSON.parse(responseText); } catch { data = null; }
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

const DIALOGUE_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    entries: {
      type: 'array',
      minItems: 4,
      maxItems: 4,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', description: '清册桶 key 加两位序号，例如 wuyi:student:day:01' },
          greeting: { type: 'string', description: '第一轮开场白，18–42字，单段中文口语' },
          followUp: { type: 'string', description: '第二轮追问回应，20–48字，自然承接第一轮' },
          storyTurn: { type: 'string', description: '第三轮本地生活小故事或闲谈，24–56字，有具体小事但不编造事实信息' },
          photoLine: { type: 'string', description: '第四轮合影台词，12–28字，像现场自然提醒，不像广告' },
          ttsInstructions: { type: 'string', description: '12–240字中文朗读导演指令，包含语速、温度与停顿，不含Markdown' },
        },
        required: ['id', 'greeting', 'followUp', 'storyTurn', 'photoLine', 'ttsInstructions'],
      },
    },
  },
  required: ['entries'],
};

function npcPrompt(item) {
  return `你是熟悉长沙街巷日常的中文对白撰稿人。只写接地气的市民口语，不写导览词，不编造城市事实。

【本桶场景】${item.zoneLabel}；${item.scene}。
【角色与声线】${item.role}（${item.roleKey}），声线 ${item.voice}；${item.manner}。
【时段】${item.time}。只写符合此时段的活动，不把夜间写成早课，不虚构天气或实时事件。

【四组独立对白】
1. 恰好输出 entries 4 组，id 依次为 ${item.bucketKey}:01 至 ${item.bucketKey}:04。
2. 每组四轮连贯但各有小事：greeting 18–42字；followUp 20–48字；storyTurn 24–56字；photoLine 12–28字，字数均含标点。
3. storyTurn 讲长沙普通生活里的邻里照应、吃食、上下班、课间、散步、拍照或手头零活，必须有自然细节，不虚构有名有姓的人物、历史掌故、店铺、机构、地点或实时见闻。
4. photoLine 是市民与玩家合影时会说的话，松弛、俏皮、各不相同，不使用营销词。
5. ttsInstructions 每组单独给出，贴合角色与文本，不写 Markdown。
6. 禁止套话和广播腔，包括“欢迎来到”“亲爱的游客”“各位游客朋友”“美不胜收”“流连忘返”“网红打卡”“必去景点”“仿佛穿越”“人间烟火气，最抚凡人心”。

【事实红线（零容忍）】
严禁编造或提及票价、门票、收费、免费开放、预约、开放或营业时间、经纬度坐标、门牌号、公交地铁路线或出口、精确尺寸面积海拔楼层、具体入口方位、未核验的历史数据、URL、商业品牌。不得声称完整还原、入内参观或虚构展品。`;
}

function buildDraftChatBody(model, item, repairErrors = null) {
  const repairNote = repairErrors?.length
    ? `\n上次稿件未通过校验，请修复全部问题并重新输出完整 JSON：${repairErrors.map((e) => `${e.code} ${e.field}: ${e.message}`).join('；')}`
    : '';
  return {
    model,
    messages: [
      { role: 'system', content: npcPrompt(item) },
      { role: 'user', content: `请为清册桶 ${item.bucketKey} 撰写四组四轮对白。${repairNote}` },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'packB_npc_dialogues', strict: true, schema: DIALOGUE_RESPONSE_SCHEMA },
    },
  };
}

function buildPolishChatBody(model, item, currentDraft, peerOpenings = []) {
  return {
    model,
    messages: [
      { role: 'system', content: `${npcPrompt(item)}\n\n【片区去套话审校】对照同片区其他桶的开场，消除重复句式与模板化小事，保留四轮结构和全部字数约束，重新输出完整四组 JSON。` },
      { role: 'user', content: JSON.stringify({ currentEntries: currentDraft.entries, sameZonePeerOpenings: peerOpenings.slice(0, 10) }) },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'packB_npc_dialogues_polish', strict: true, schema: DIALOGUE_RESPONSE_SCHEMA },
    },
  };
}

function parseStructuredDraft(body) {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('模型响应缺少 JSON 内容');
  return JSON.parse(content);
}

function scriptCachePath(item) {
  return path.join(SCRIPTS_DIR, `${item.bucketSafe}.json`);
}

function sourceHash(item) {
  return sha256Hex(JSON.stringify({
    bucketKey: item.bucketKey,
    zoneLabel: item.zoneLabel,
    role: item.role,
    time: item.time,
    scene: item.scene,
    voice: item.voice,
  })).slice(0, 16);
}

async function readCachedScript(item) {
  return readJson(scriptCachePath(item), null);
}

function isReusableCachedScript(record, item, { requirePolished = false } = {}) {
  if (!record || record.bucketKey !== item.bucketKey) return false;
  if (record.meta?.promptVersion !== PACKB_PROMPT_VERSION) return false;
  if (record.meta?.sourceHash !== sourceHash(item)) return false;
  if (requirePolished && record.meta?.phase !== 'polish') return false;
  return validatePackBNpcBucket(item, record).ok;
}

export function buildCachedScriptRecord(item, draft, { model, phase, mode, batchId = null }) {
  return {
    bucketKey: item.bucketKey,
    zoneId: item.zoneId,
    zoneLabel: item.zoneLabel,
    role: item.role,
    roleKey: item.roleKey,
    voice: item.voice,
    time: item.time,
    contentScope: PACKB_CONTENT_SCOPE,
    entries: draft.entries,
    meta: {
      promptVersion: PACKB_PROMPT_VERSION,
      sourceHash: sourceHash(item),
      model,
      phase,
      mode,
      batchId,
      generatedAt: new Date().toISOString(),
    },
  };
}

async function generateOneRealtime({ config, item, model, cmd, phase = 'draft', initialRepair = null, maxRetries = 2 }) {
  let repair = initialRepair;
  const usage = { promptTokens: 0, completionTokens: 0, costUsd: 0, calls: 0 };
  let record = null;
  let validation = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const body = await apiWithRetry(config, {
      cmd,
      route: '/chat/completions',
      method: 'POST',
      body: buildDraftChatBody(model, item, repair),
      model,
      key: item.key,
    });
    const u = body?.usage ?? {};
    usage.promptTokens += u.prompt_tokens ?? 0;
    usage.completionTokens += u.completion_tokens ?? 0;
    usage.costUsd += usageCostUsd(body?.model ?? model, u, false);
    usage.calls += 1;
    try {
      const draft = parseStructuredDraft(body);
      validation = validatePackBNpcBucket(item, draft);
      record = buildCachedScriptRecord(item, draft, { model: body?.model ?? model, phase, mode: cmd });
      if (validation.ok) return { record, validation, usage, attempts: attempt + 1 };
      repair = validation.errors;
    } catch (error) {
      record = null;
      validation = { ok: false, errors: [{ code: 'R1', field: 'content', message: `JSON 解析失败：${redact(error.message)}` }] };
      repair = validation.errors;
    }
  }
  return { record, validation, usage, attempts: maxRetries + 1 };
}

async function synthesizeOpus({ config, item, scriptRecord, target, ttsModel, outputFile, cmd }) {
  const entry = scriptRecord.entries[target.entryIndex];
  const transcript = entry[target.field];
  const body = {
    model: ttsModel,
    voice: target.voice,
    input: transcript,
    response_format: 'opus',
  };
  if (ttsModel.startsWith('gpt-4o-mini-tts') && entry.ttsInstructions) {
    body.instructions = entry.ttsInstructions;
  }
  const bytesBuffer = await speechWithRetry(config, body);
  await atomicWrite(outputFile, bytesBuffer);
  const characters = [...transcript].length;
  const estimatedDurationSeconds = Number((characters * PACKB_SECONDS_PER_CHAR).toFixed(2));
  const estimatedMinutes = estimatedDurationSeconds / 60;
  const { estimateTtsCostUsd } = await import('./lib/pack2-validator.mjs');
  const estimatedUsd = estimateTtsCostUsd({ ttsModel, characters, minutes: estimatedMinutes });
  await appendUsage({
    cmd,
    model: ttsModel,
    key: target.key,
    bucketKey: item.bucketKey,
    voice: target.voice,
    characters,
    estimatedMinutes,
    byteLength: bytesBuffer.length,
    estimatedUsd,
  });
  return {
    audioPath: path.relative(ROOT, outputFile).split(path.sep).join('/'),
    field: target.field,
    byteLength: bytesBuffer.length,
    sha256: sha256Hex(bytesBuffer),
    scriptHash: sha256Hex(transcript),
    estimatedDurationSeconds,
    estimatedUsd,
    ttsModel,
    voice: target.voice,
    generatedAt: new Date().toISOString(),
  };
}

async function estimateCommand(flags) {
  const textModel = flags.model ?? PACKB_DEFAULT_TEXT_MODEL;
  const ttsModel = flags['tts-model'] ?? PACKB_DEFAULT_TTS_MODEL;
  const includePolish = Boolean(flags.polish);
  const allTurns = Boolean(flags['all-turns']);
  const est = estimatePackBCostUsd(PACKB_CATALOG, {
    textModel, ttsModel, batch: true, includePolish, allTurns,
  });
  const row = est.total;
  console.log('=== 包 B：长沙烟火气有声市民对白包（离线成本估算） ===');
  console.log(`清册：${row.bucketCount} 桶 × 4 组 = ${row.dialogueCount} 组四轮对白`);
  if (allTurns) {
    console.log(`语音：全四轮共 ${row.audioCount} 条 Ogg Opus；默认模式已覆盖 ${row.cachedAudioCount} 条，待补齐 ${row.additionalAudioCount} 条`);
    console.log(`文案：复用已缓存 ${row.dialogueCount} 组合格四轮对白，不新增撰稿或审校请求`);
    console.log(`估算新增文本字数：${row.additionalCharacters} | 新增音频：${row.additionalMinutes.toFixed(2)} 分钟 / ${row.additionalOpusMb.toFixed(2)} MB`);
    console.log(`语音模型：${ttsModel} | 补齐剩余 ${row.additionalAudioCount} 条 TTS：$${row.additionalTtsUsd.toFixed(4)}`);
    console.log(`全四轮 ${row.audioCount} 条 TTS 总估算：$${row.ttsUsd.toFixed(4)}（其中既有 ${row.cachedAudioCount} 条零重复计费）`);
    return;
  }
  const withPolish = estimatePackBCostUsd(PACKB_CATALOG, { textModel, ttsModel, batch: true, includePolish: true });
  console.log(`语音：全部 ${row.dialogueCount} 条 greeting + 330 条精选 photoLine = ${row.audioCount} 条 Ogg Opus`);
  console.log(`文本模型：${textModel}（Batch 5折） | 语音模型：${ttsModel}`);
  console.log(`估算文本字数：${row.characters} | 估算音频：${row.minutes.toFixed(2)} 分钟 / ${row.opusMb.toFixed(2)} MB`);
  console.log(`Batch 首稿：$${row.draftTextUsd.toFixed(4)} | Opus TTS：$${row.ttsUsd.toFixed(4)} | 首稿+TTS 合计：$${row.totalUsd.toFixed(4)}`);
  console.log(`可选 polish Batch：+$${withPolish.total.polishTextUsd.toFixed(4)} | 含审校总计：$${withPolish.total.totalUsd.toFixed(4)}`);
}

async function pilotCommand(flags) {
  const textModel = flags.model ?? PACKB_DEFAULT_TEXT_MODEL;
  const ttsModel = flags['tts-model'] ?? PACKB_DEFAULT_TTS_MODEL;
  const keys = flags.keys ? String(flags.keys).split(',').map((k) => k.trim()).filter(Boolean) : [...PACKB_PILOT_KEYS];
  const config = await getApiConfig();
  const summary = [];

  for (const key of keys) {
    const item = PACKB_CATALOG.byKey.get(key);
    if (!item) throw new Error(`未知试跑桶 key：${key}`);
    const textResult = await generateOneRealtime({ config, item, model: textModel, cmd: 'pilot-text' });
    if (!textResult.validation.ok || !textResult.record) {
      console.error(`试跑撰稿未通过：${key} -> ${JSON.stringify(textResult.validation.errors)}`);
      process.exitCode = 1;
      continue;
    }
    const allTargets = buildPackBAudioTargetsForBucket(item);
    const targets = [allTargets[0], allTargets[4]];
    const audioResults = [];
    for (const target of targets) {
      const outputFile = path.join(PILOT_DIR, item.bucketSafe, `${target.clip}.ogg`);
      const tts = await synthesizeOpus({
        config, item, scriptRecord: textResult.record, target, ttsModel, outputFile, cmd: 'pilot-tts',
      });
      audioResults.push({ clip: target.clip, ...tts });
      console.log(`PILOT 音频：${path.relative(ROOT, outputFile)} | ${tts.byteLength} bytes | ${tts.voice}`);
    }
    const record = { ...textResult.record, audioResults, textUsage: textResult.usage };
    await atomicWriteJson(path.join(PILOT_DIR, item.bucketSafe, 'dialogues.json'), record);
    summary.push({ key, voice: item.voice, dialogues: 4, audioClips: audioResults.length, textUsd: textResult.usage.costUsd });
    console.log(`PILOT 对白完成：${key} | 4 组 | ${audioResults.length} 条样本`);
  }
  await atomicWriteJson(path.join(PILOT_DIR, 'pilot-summary.json'), {
    generatedAt: new Date().toISOString(), textModel, ttsModel, items: summary,
  });
}

async function loadBatchState() {
  return readJson(BATCH_STATE_FILE, { schemaVersion: 1, batches: {} });
}

function selectItems(flags) {
  let items = PACKB_CATALOG.items;
  if (flags.zone && flags.zone !== 'all') {
    const zones = new Set(String(flags.zone).split(',').map((v) => v.trim()));
    items = items.filter((item) => zones.has(item.zoneId));
  }
  if (flags.keys) {
    const keys = new Set(String(flags.keys).split(',').map((v) => v.trim()));
    items = items.filter((item) => keys.has(item.key));
  }
  return items;
}

async function batchSubmitCommand(flags) {
  const phase = String(flags.phase ?? 'draft');
  if (!['draft', 'polish'].includes(phase)) throw new Error('--phase 仅支持 draft 或 polish');
  const model = flags.model ?? PACKB_DEFAULT_TEXT_MODEL;
  const maxPerBatch = Number(flags['batch-size'] ?? 165);
  if (!Number.isInteger(maxPerBatch) || maxPerBatch < 1) throw new Error('--batch-size 必须是正整数');
  const scoped = selectItems(flags);
  const state = await loadBatchState();
  const activeKeys = new Set();
  for (const batch of Object.values(state.batches ?? {})) {
    if (batch.phase === phase && !['failed', 'expired', 'cancelled'].includes(batch.status) && !batch.collectedAt) {
      for (const key of batch.keys ?? []) activeKeys.add(key);
    }
  }
  const cachedMap = new Map();
  for (const item of scoped) cachedMap.set(item.key, await readCachedScript(item));
  const pending = [];
  for (const item of scoped) {
    if (!flags.force && activeKeys.has(item.key)) continue;
    const cached = cachedMap.get(item.key);
    if (phase === 'draft') {
      if (!flags.force && isReusableCachedScript(cached, item)) continue;
      pending.push({ item, body: buildDraftChatBody(model, item) });
    } else {
      if (!isReusableCachedScript(cached, item)) continue;
      if (!flags.force && cached.meta?.phase === 'polish') continue;
      const peerOpenings = scoped
        .filter((other) => other.key !== item.key && other.zoneId === item.zoneId)
        .map((other) => cachedMap.get(other.key)?.entries?.[0]?.greeting)
        .filter(Boolean);
      pending.push({ item, body: buildPolishChatBody(model, item, cached, peerOpenings) });
    }
  }
  if (!pending.length) {
    console.log(`phase=${phase} 无待提交桶，未发起 API 请求`);
    return;
  }
  const config = await getApiConfig();
  for (let offset = 0; offset < pending.length; offset += maxPerBatch) {
    const chunk = pending.slice(offset, offset + maxPerBatch);
    const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${phase}-${randomUUID().slice(0, 6)}`;
    const inputPath = path.join(BATCH_DIR, `${runId}-input.jsonl`);
    const jsonl = chunk.map(({ item, body }) => JSON.stringify({
      custom_id: item.key, method: 'POST', url: '/v1/chat/completions', body,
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
      phase,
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
    await atomicWriteJson(BATCH_STATE_FILE, state);
    console.log(`已提交 Batch ${batch.id}：phase=${phase}，${chunk.length} 桶 [${batch.status}]`);
  }
}

async function batchStatusCommand(flags) {
  const state = await loadBatchState();
  const batchIds = flags['batch-id'] ? [String(flags['batch-id'])] : Object.keys(state.batches ?? {});
  if (!batchIds.length) {
    console.log('batch-state.json 中尚无已提交批次');
    return;
  }
  const config = await getApiConfig();
  const rows = [];
  for (const batchId of batchIds) {
    const meta = state.batches[batchId] ?? {};
    const batch = await apiWithRetry(config, {
      cmd: 'batch-status', route: `/batches/${batchId}`, model: meta.model ?? PACKB_DEFAULT_TEXT_MODEL, batchId,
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
    rows.push({ id: batch.id, phase: meta.phase ?? 'draft', status: batch.status, counts: batch.request_counts ?? null, collected: Boolean(meta.collectedAt) });
  }
  await atomicWriteJson(BATCH_STATE_FILE, state);
  console.log(JSON.stringify(rows, null, 2));
}

async function batchCollectCommand(flags) {
  const state = await loadBatchState();
  const batchIds = flags['batch-id']
    ? [String(flags['batch-id'])]
    : Object.keys(state.batches ?? {}).filter((id) => !state.batches[id].collectedAt || flags.force);
  if (!batchIds.length) {
    console.log('没有待拉取的批次');
    return;
  }
  const config = await getApiConfig();
  let totalAccepted = 0;
  let totalRejected = 0;
  for (const batchId of batchIds) {
    const meta = state.batches[batchId] ?? { phase: 'draft', model: PACKB_DEFAULT_TEXT_MODEL };
    const batch = await apiWithRetry(config, {
      cmd: 'batch-collect-status', route: `/batches/${batchId}`, model: meta.model, batchId,
    });
    if (!batch.output_file_id && !batch.error_file_id) {
      console.log(`跳过尚未就绪批次 ${batchId}：${batch.status}`);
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
        const item = PACKB_CATALOG.byKey.get(row.custom_id);
        const body = row.response?.body;
        if (!item || row.error || (row.response?.status_code ?? 200) >= 400) {
          rejected.push({ ts: new Date().toISOString(), cmd: 'batch-collect', batchId, key: row.custom_id ?? null, errors: [{ code: 'BATCH_ERROR', field: 'response', message: redact(JSON.stringify(row.error ?? row.response?.status_code ?? 'unknown')) }] });
          continue;
        }
        await appendUsage({
          cmd: 'batch-collect-result',
          model: body?.model ?? meta.model,
          key: item.key,
          batchId,
          phase: meta.phase ?? 'draft',
          promptTokens: body?.usage?.prompt_tokens ?? 0,
          completionTokens: body?.usage?.completion_tokens ?? 0,
          estimatedUsd: usageCostUsd(body?.model ?? meta.model, body?.usage, true),
        });
        try {
          const draft = parseStructuredDraft(body);
          const validation = validatePackBNpcBucket(item, draft);
          if (validation.ok) {
            await atomicWriteJson(scriptCachePath(item), buildCachedScriptRecord(item, draft, {
              model: body?.model ?? meta.model, phase: meta.phase ?? 'draft', mode: 'batch', batchId,
            }));
            accepted += 1;
          } else {
            rejected.push({ ts: new Date().toISOString(), cmd: 'batch-collect', batchId, key: item.key, errors: validation.errors, draft });
          }
        } catch (error) {
          rejected.push({ ts: new Date().toISOString(), cmd: 'batch-collect', batchId, key: item.key, errors: [{ code: 'R1', field: 'content', message: `JSON 解析失败：${redact(error.message)}` }] });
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
        rejected.push({ ts: new Date().toISOString(), cmd: 'batch-collect-error-file', batchId, key: row.custom_id ?? null, errors: [{ code: 'BATCH_ERROR', field: 'response', message: redact(JSON.stringify(row.error ?? 'error_file')) }] });
      }
    }
    await appendRejected(rejected.map((row) => ({ phase: meta.phase ?? 'draft', ...row })));
    state.batches[batchId] = {
      ...meta,
      status: batch.status,
      outputFileId: batch.output_file_id ?? null,
      errorFileId: batch.error_file_id ?? null,
      collectedAt: new Date().toISOString(),
      accepted,
      rejected: rejected.length,
    };
    await atomicWriteJson(BATCH_STATE_FILE, state);
    totalAccepted += accepted;
    totalRejected += rejected.length;
    console.log(`批次 ${batchId}：合格 ${accepted} 桶，未通过 ${rejected.length} 桶`);
  }
  console.log(`拉取汇总：合格 ${totalAccepted} 桶，不合格 ${totalRejected} 桶`);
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

function repairFailurePhase(rejection, batchState = null) {
  return rejection?.phase ?? batchState?.batches?.[rejection?.batchId]?.phase ?? 'draft';
}

export function isRepairCacheReusable(cached, item, rejection, batchState = null) {
  return isReusableCachedScript(cached, item, {
    requirePolished: repairFailurePhase(rejection, batchState) === 'polish',
  });
}

async function repairCommand(flags) {
  const rejected = await latestRejectedMap();
  const batchState = await loadBatchState();
  const model = flags.model ?? PACKB_DEFAULT_TEXT_MODEL;
  const concurrency = Number(flags.concurrency ?? 4);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');
  const keys = flags.keys ? String(flags.keys).split(',').map((k) => k.trim()).filter(Boolean) : [...rejected.keys()];
  const keySet = new Set(keys);
  const work = [];
  for (const item of PACKB_CATALOG.items) {
    if (!keySet.has(item.key)) continue;
    const rejection = rejected.get(item.key);
    const cached = await readCachedScript(item);
    if (!flags.force && isRepairCacheReusable(cached, item, rejection, batchState)) continue;
    work.push({
      item,
      initialRepair: rejection?.errors ?? null,
      failedPhase: repairFailurePhase(rejection, batchState),
    });
  }
  if (!work.length) {
    console.log('没有需要定向修复的桶');
    return;
  }
  const config = await getApiConfig();
  let cursor = 0;
  let fixed = 0;
  const stillFailed = [];
  async function worker() {
    while (cursor < work.length) {
      const { item, initialRepair, failedPhase } = work[cursor++];
      const result = await generateOneRealtime({
        config, item, model, cmd: 'repair', phase: failedPhase, initialRepair, maxRetries: Number(flags['max-retries'] ?? 2),
      });
      if (result.validation.ok && result.record) {
        await atomicWriteJson(scriptCachePath(item), result.record);
        fixed += 1;
        console.log(`修复通过：${item.key}`);
      } else {
        stillFailed.push({ ts: new Date().toISOString(), cmd: 'repair', phase: failedPhase, key: item.key, errors: result.validation.errors });
        console.log(`仍未通过：${item.key} ${JSON.stringify(result.validation.errors)}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, work.length) }, worker));
  await appendRejected(stillFailed);
  console.log(`定向修复完成：通过 ${fixed} 桶，仍失败 ${stillFailed.length} 桶`);
  if (stillFailed.length) process.exitCode = 1;
}

export async function rebuildManifestV2(ttsModel, {
  readScript = readCachedScript,
  root = ROOT,
  outputFile = MANIFEST_OUT_FILE,
  allTurns = false,
} = {}) {
  const byBucket = {};
  let readyDialogueCount = 0;
  let readyAudioCount = 0;
  for (const item of PACKB_CATALOG.items) {
    const script = await readScript(item);
    if (!script || !validatePackBNpcBucket(item, script).ok) continue;
    const entries = [];
    for (let index = 0; index < script.entries.length; index += 1) {
      const entry = script.entries[index];
      const output = {
        id: entry.id,
        greeting: entry.greeting,
        followUp: entry.followUp,
        storyTurn: entry.storyTurn,
        photoLine: entry.photoLine,
        ttsInstructions: entry.ttsInstructions,
      };
      const audio = {};
      const voiceTargets = allTurns
        ? buildPackBAllTurnVoiceTargetsForBucket(item)
        : buildPackBAudioTargetsForBucket(item);
      for (const target of voiceTargets.filter((t) => t.entryIndex === index)) {
        const currentScriptHash = sha256Hex(entry[target.field]);
        const cached = script.audio?.[target.clip];
        if (cached?.scriptHash !== currentScriptHash) continue;
        const file = path.join(root, target.audioPath);
        if (!fs.existsSync(file)) continue;
        const data = await readFile(file);
        audio[target.field] = {
          audioPath: target.audioPath,
          voice: item.voice,
          byteLength: data.length,
          sha256: sha256Hex(data),
          scriptHash: currentScriptHash,
          estimatedDurationSeconds: Number(([...entry[target.field]].length * PACKB_SECONDS_PER_CHAR).toFixed(2)),
          ttsModel: cached?.ttsModel ?? ttsModel,
          generatedAt: cached?.generatedAt ?? script.meta?.generatedAt ?? null,
        };
        if (allTurns) {
          const pathField = target.field === 'greeting' ? 'audioPath' : `${target.field}AudioPath`;
          output[pathField] = target.audioPath;
        }
        readyAudioCount += 1;
      }
      if (Object.keys(audio).length) output.audio = audio;
      entries.push(output);
      readyDialogueCount += 1;
    }
    byBucket[item.bucketKey] = {
      bucketKey: item.bucketKey,
      zoneId: item.zoneId,
      zoneLabel: item.zoneLabel,
      role: item.role,
      roleKey: item.roleKey,
      voice: item.voice,
      time: item.time,
      contentScope: PACKB_CONTENT_SCOPE,
      entries,
      meta: script.meta,
    };
  }
  const manifest = {
    schemaVersion: PACKB_SCHEMA_VERSION,
    contentScope: PACKB_CONTENT_SCOPE,
    factualSource: PACKB_FACTUAL_SOURCE,
    promptVersion: PACKB_PROMPT_VERSION,
    audioFormat: 'ogg-opus',
    ttsModel,
    updatedAt: new Date().toISOString(),
    counts: {
      catalogBuckets: PACKB_CATALOG.counts.buckets,
      readyBuckets: Object.keys(byBucket).length,
      catalogDialogues: PACKB_CATALOG.counts.dialogues,
      readyDialogues: readyDialogueCount,
      catalogAudio: allTurns
        ? PACKB_CATALOG.counts.dialogues * PACKB_DIALOGUES_PER_BUCKET
        : PACKB_CATALOG.counts.audioTargets,
      readyAudio: readyAudioCount,
    },
    byBucket,
  };
  await atomicWriteJson(outputFile, manifest);
  return manifest;
}

export async function synthesizePendingWithCache({ script, pending, synthesize, persist, onPersisted = () => {} }) {
  script.audio ??= {};
  for (const target of pending) {
    script.audio[target.clip] = await synthesize(target);
    await persist(script);
    onPersisted(target);
  }
}

async function ttsRunCommand(flags) {
  const scoped = selectItems(flags);
  const ttsModel = flags['tts-model'] ?? PACKB_DEFAULT_TTS_MODEL;
  const allTurns = Boolean(flags['all-turns']);
  const concurrency = Number(flags.concurrency ?? 4);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');
  const work = [];
  let skipped = 0;
  let missingScripts = 0;
  let scopedTargetCount = 0;
  for (const item of scoped) {
    const script = await readCachedScript(item);
    const targets = allTurns
      ? buildPackBAllTurnVoiceTargetsForBucket(item)
      : buildPackBAudioTargetsForBucket(item);
    scopedTargetCount += targets.length;
    if (!script || !validatePackBNpcBucket(item, script).ok) {
      missingScripts += targets.length;
      continue;
    }
    const pending = [];
    for (const target of targets) {
      const transcript = script.entries[target.entryIndex][target.field];
      const scriptHash = sha256Hex(transcript);
      const cached = script.audio?.[target.clip];
      const cacheValid = !flags.force
        && fs.existsSync(path.join(ROOT, target.audioPath))
        && cached?.scriptHash === scriptHash
        && cached?.voice === item.voice
        && cached?.ttsModel === ttsModel;
      if (cacheValid) skipped += 1;
      else pending.push(target);
    }
    if (pending.length) work.push({ item, script, pending });
  }
  console.log(`TTS 模式：${allTurns ? '全四轮' : '默认 greeting + 精选 photoLine'} | 目标 ${scopedTargetCount} 条 | 跳过缓存 ${skipped} | 缺有效稿件 ${missingScripts} | 待合成 ${scopedTargetCount - skipped - missingScripts}`);
  if (work.length) {
    const config = await getApiConfig();
    let cursor = 0;
    let completed = 0;
    async function worker() {
      while (cursor < work.length) {
        const { item, script, pending } = work[cursor++];
        await synthesizePendingWithCache({
          script,
          pending,
          synthesize: (target) => {
            const outputFile = path.join(ROOT, target.audioPath);
            return synthesizeOpus({
              config, item, scriptRecord: script, target, ttsModel, outputFile, cmd: 'tts-run',
            });
          },
          persist: (record) => atomicWriteJson(scriptCachePath(item), record),
          onPersisted: (target) => {
            completed += 1;
            console.log(`已合成 ${target.audioPath} [${completed}/${scopedTargetCount - skipped - missingScripts}]`);
          },
        });
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, work.length) }, worker));
  }
  const manifest = await rebuildManifestV2(ttsModel, { allTurns });
  console.log(`已原子写入 ${path.relative(ROOT, MANIFEST_OUT_FILE)}：${manifest.counts.readyBuckets}/${manifest.counts.catalogBuckets} 桶，${manifest.counts.readyAudio}/${manifest.counts.catalogAudio} 条音频`);
}

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq > 0) flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    else {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else flags[key] = true;
    }
  }
  return flags;
}

function printHelp() {
  console.log([
    '用法：node scripts/generate-packB-npc.mjs <command> [flags]',
    '  --estimate | estimate [--all-turns]            离线估算默认 990 条或全四轮待补 1650 条语音费用',
    '  --pilot | pilot                                3 桶实时试跑，各合成 greeting/photoLine 共 6 条样本',
    '  batch-submit [--phase draft|polish]            提交 Batch 5 折撰稿或片区去套话审校',
    '  batch-status [--batch-id <id>]                 查询 Batch 状态',
    '  batch-collect [--batch-id <id>]                拉取、校验并缓存 Batch 稿件',
    '  repair [--keys k1,k2] [--concurrency 4]        实时定向修复未通过稿件',
    '  tts-run [--all-turns] [--concurrency 4]        复用缓存合成语音并原子生成 data/npc-dialogues-v2.json',
  ].join('\n'));
}

async function main() {
  const args = process.argv.slice(2);
  let command = args[0] && !args[0].startsWith('--') ? args.shift() : null;
  const flags = parseFlags(args);
  if (flags.estimate) command = 'estimate';
  if (flags.pilot) command = 'pilot';
  switch (command) {
    case 'estimate': await estimateCommand(flags); break;
    case 'pilot': await pilotCommand(flags); break;
    case 'batch-submit': await batchSubmitCommand(flags); break;
    case 'batch-status': await batchStatusCommand(flags); break;
    case 'batch-collect': await batchCollectCommand(flags); break;
    case 'repair': await repairCommand(flags); break;
    case 'tts-run': await ttsRunCommand(flags); break;
    default: printHelp();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(redact(error?.message ?? error));
    process.exitCode = 1;
  });
}
