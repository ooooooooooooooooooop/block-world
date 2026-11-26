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
  PACKA_CHAPTER_SPECS,
  PACKA_CONTENT_SCOPE,
  PACKA_DEFAULT_TEXT_MODEL,
  PACKA_DEFAULT_TTS_MODEL,
  PACKA_FACTUAL_SOURCE,
  PACKA_PILOT_KEYS,
  PACKA_PROMPT_VERSION,
  PACKA_SCHEMA_VERSION,
  PACKA_SECONDS_PER_CHAR,
  estimatePackACostUsd,
  loadPackACatalog,
  sha256Hex,
  validatePackAGuideText,
} from './lib/packA-guides-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'packA-guides');
const PILOT_DIR = path.join(CACHE_DIR, 'pilot');
const SCRIPTS_DIR = path.join(CACHE_DIR, 'scripts');
const BATCH_DIR = path.join(CACHE_DIR, 'batches');
const BATCH_STATE_FILE = path.join(CACHE_DIR, 'batch-state.json');
const REJECTED_FILE = path.join(CACHE_DIR, 'rejected.jsonl');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const AUDIO_OUT_DIR = path.join(ROOT, 'assets', 'audio', 'guides-v2');
const MANIFEST_OUT_FILE = path.join(ROOT, 'data', 'audio-guides-v2.json');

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
      description: '单段纯中文口语导览稿，符合对应章节字数区间与事实红线，不含换行、Markdown、套话或广播腔。',
    },
    ttsInstructions: {
      type: 'string',
      description: '给 TTS 语音模型的中文导演语气指令（24-120字），包含语速、情绪温度、停顿节奏与声景质感，不含换行或 Markdown。',
    },
  },
  required: ['transcript', 'ttsInstructions'],
};

function chapterPromptGuide(item) {
  const spec = PACKA_CHAPTER_SPECS[item.chapter];
  const chapterFocus = {
    primary: '【主章导览定位】初次抵达时的日间漫步初识。紧扣地名、所属片区与外部轮廓、街景山水氛围展开，像同行朋友娓娓道来，避免千篇一律的开头。',
    night: '【暮色/夜游二章定位】聚焦黄昏转入夜色时的光影变化、灯火层次、水岸或街巷的松弛夜韵，适合慢步聆听。',
    deep: '【风物深读三章定位】深入一层讲湖湘历史文脉、风物意象与城市肌理，信息密度更高但依旧保持口语温润克制，不堆砌百科术语。',
    stop: '【景区游线子站定位】立足该实测景区游线的驻足观察点，自然串联所处景区的地形地貌、步移景换与当下视线的空间感。',
  }[item.chapter];

  return `你是熟悉长沙城市气质与湖湘人文的中文语音导览总撰稿人。所有输出仅用于表达性文化导览，必须遵守事实红线。

${chapterFocus}

【字数与风格】
1. transcript 目标约 ${spec.targetChars} 字，硬性字数区间 ${item.minChars}–${item.maxChars} 字（含中文标点），单段成文，不换行，不加标题或分点。
2. 严禁套话与广播腔：禁止出现“不妨把脚步放慢些”“不妨放慢脚步”“走进这里仿佛穿越”“仿佛穿越回”“仿佛穿越时空”“欢迎来到”“亲爱的游客”“各位游客朋友”“大家好，欢迎”“令人流连忘返”“美不胜收”“网红打卡”“必去景点”等陈词滥调。
3. ttsInstructions 给出 24–120 字的中文朗读导演指令，贴合声线 ${item.voice} 与本章节气氛，自然具体。

【事实红线（零容忍）】
严禁编造或提及：票价/门票/收费/免费开放/预约、开放时间/营业时间/闭馆时刻、经纬度坐标、门牌号、公交地铁路线或出口、精确尺寸/面积/海拔/楼层/台阶数、具体方位大门入口、1:1完整还原或入内参观断言、商业品牌或不存在的店铺、URL、Markdown。
grade 为空时严禁任何 A 级评级；非空时只能写与输入完全一致的评级。行政区名称只能使用输入 districts 中列出的区县。`;
}

function buildDraftChatBody(model, item, repairErrors = null) {
  const repairNote = repairErrors?.length
    ? `\n上次稿件未通过校验，请严格修复以下全部问题后重新输出完整 JSON：${repairErrors.map((e) => `${e.code} ${e.field}: ${e.message}`).join('；')}`
    : '';
  const payload = {
    chapter: item.chapter,
    voice: item.voice,
    targetChars: item.targetChars,
    allowedChars: [item.minChars, item.maxChars],
    place: item.safeInput,
    toneReference: item.toneReference,
  };
  return {
    model,
    messages: [
      { role: 'system', content: chapterPromptGuide(item) },
      { role: 'user', content: `脱敏地标输入（toneReference 仅供把握语感，禁止照抄）：\n${JSON.stringify(payload)}${repairNote}` },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'packA_guide_script', strict: true, schema: GUIDE_RESPONSE_SCHEMA },
    },
  };
}

function buildPolishChatBody(model, item, currentDraft, peerOpenings = []) {
  const payload = {
    chapter: item.chapter,
    voice: item.voice,
    zoneTag: item.zoneTag,
    targetChars: item.targetChars,
    allowedChars: [item.minChars, item.maxChars],
    place: item.safeInput,
    currentDraft: {
      transcript: currentDraft.transcript,
      ttsInstructions: currentDraft.ttsInstructions,
    },
    sameZonePeerOpenings: peerOpenings.slice(0, 8),
  };
  return {
    model,
    messages: [
      {
        role: 'system',
        content: `${chapterPromptGuide(item)}\n\n【片区去套话审校任务】请对照同片区邻近稿件的开头，去掉重复句式、模板化过渡和套话，让本条稿件的开头意象、视角切入与语气导演指令更具辨识度，同时严格维持全部事实红线与字数区间。`,
      },
      { role: 'user', content: `待审校稿件与同片区参照：\n${JSON.stringify(payload)}` },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'packA_guide_script_polish', strict: true, schema: GUIDE_RESPONSE_SCHEMA },
    },
  };
}

function parseStructuredDraft(body) {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('模型响应缺少 JSON 内容');
  return JSON.parse(content);
}

function scriptCachePath(item) {
  return path.join(SCRIPTS_DIR, item.chapter, `${item.safeId}.json`);
}

function audioOutputPath(item) {
  return path.join(AUDIO_OUT_DIR, item.chapter, `${item.safeId}.ogg`);
}

async function readCachedScript(item) {
  return readJson(scriptCachePath(item), null);
}

function isReusableCachedScript(record, item, { requirePolished = false } = {}) {
  if (!record || record.key !== item.key) return false;
  if (record.meta?.promptVersion !== PACKA_PROMPT_VERSION) return false;
  if (record.meta?.sourceHash !== item.sourceHash) return false;
  if (requirePolished && record.meta?.phase !== 'polish') return false;
  return validatePackAGuideText(item, record).ok;
}

function buildCachedScriptRecord(item, draft, { model, phase, mode, batchId = null }) {
  return {
    key: item.key,
    chapter: item.chapter,
    sourceKind: item.sourceKind,
    sourceId: item.sourceId,
    safeId: item.safeId,
    name: item.name,
    voice: item.voice,
    transcript: draft.transcript,
    ttsInstructions: draft.ttsInstructions,
    scriptHash: sha256Hex(draft.transcript),
    meta: {
      promptVersion: PACKA_PROMPT_VERSION,
      sourceHash: item.sourceHash,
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
      validation = validatePackAGuideText(item, draft);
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
  const estimatedDurationSeconds = Number((characters * PACKA_SECONDS_PER_CHAR).toFixed(2));
  const estimatedMinutes = estimatedDurationSeconds / 60;
  const estimatedUsd = estimateTtsCostUsd({ ttsModel, characters, minutes: estimatedMinutes });
  await appendUsage({
    cmd,
    model: ttsModel,
    key: item.key,
    chapter: item.chapter,
    voice: item.voice,
    characters,
    estimatedMinutes,
    byteLength: bytesBuffer.length,
    estimatedUsd,
  });
  return {
    audioPath: path.relative(ROOT, outputFile).split(path.sep).join('/'),
    byteLength: bytesBuffer.length,
    sha256: sha256Hex(bytesBuffer),
    scriptHash: sha256Hex(scriptRecord.transcript),
    estimatedDurationSeconds,
    estimatedUsd,
    ttsModel,
    voice: item.voice,
    generatedAt: new Date().toISOString(),
  };
}

async function estimateCommand(flags) {
  const catalog = loadPackACatalog(ROOT);
  const textModel = flags.model ?? PACKA_DEFAULT_TEXT_MODEL;
  const ttsModel = flags['tts-model'] ?? PACKA_DEFAULT_TTS_MODEL;
  const includePolish = Boolean(flags.polish);
  const est = estimatePackACostUsd(catalog, { textModel, ttsModel, batch: true, includePolish });
  const estWithPolish = includePolish ? est : estimatePackACostUsd(catalog, { textModel, ttsModel, batch: true, includePolish: true });

  console.log('=== 包 A：全域景点三章导览与景区子站包（离线成本估算） ===');
  console.log(`总条目：${catalog.counts.total} 条（主章 ${catalog.counts.primary} = 城区 ${catalog.counts.urbanLocated} + 区县/远郊 ${catalog.counts.outerLocated} + 摄影点 ${catalog.counts.photoLookouts}；夜游 ${catalog.counts.night}；深读 ${catalog.counts.deep}；景区子站 ${catalog.counts.stop}）`);
  console.log(`文本模型：${textModel}（Batch 5折） | 语音模型：${ttsModel}（Ogg Opus）`);
  console.log('章节\t数量\t均字数\tBatch撰稿USD\tTTS USD\t小计USD\t预估时长(分)\t预估Opus(MB)');
  for (const chapter of ['primary', 'night', 'deep', 'stop']) {
    const row = est.chapters[chapter];
    console.log(`${chapter}\t${row.count}\t${row.targetChars}\t$${row.draftTextUsd.toFixed(4)}\t$${row.ttsUsd.toFixed(4)}\t$${row.totalUsd.toFixed(4)}\t${row.minutes.toFixed(2)}\t${row.opusMb.toFixed(2)}`);
  }
  console.log(`合计(首稿+TTS)\t${est.total.count}\t-\t$${est.total.draftTextUsd.toFixed(4)}\t$${est.total.ttsUsd.toFixed(4)}\t$${est.total.totalUsd.toFixed(4)}\t${est.total.minutes.toFixed(2)}\t${est.total.opusMb.toFixed(2)}`);
  console.log(`可选二轮片区去套话审校 Batch 预估：+$${estWithPolish.total.polishTextUsd.toFixed(4)}（含审校总计 $${estWithPolish.total.totalUsd.toFixed(4)}）`);
}

async function pilotCommand(flags) {
  const catalog = loadPackACatalog(ROOT);
  const textModel = flags.model ?? PACKA_DEFAULT_TEXT_MODEL;
  const ttsModel = flags['tts-model'] ?? PACKA_DEFAULT_TTS_MODEL;
  const config = await getApiConfig();
  const keys = flags.keys
    ? String(flags.keys).split(',').map((k) => k.trim()).filter(Boolean)
    : [...PACKA_PILOT_KEYS];

  const summary = [];
  for (const key of keys) {
    const item = catalog.byKey.get(key);
    if (!item) throw new Error(`未知试跑条目 key：${key}`);
    const scriptRes = await generateOneRealtime({ config, item, model: textModel, cmd: 'pilot-text' });
    if (!scriptRes.validation.ok || !scriptRes.record) {
      console.error(`试跑撰稿未通过校验：${key} -> ${JSON.stringify(scriptRes.validation.errors)}`);
      process.exitCode = 1;
      continue;
    }
    const baseName = `${item.chapter}-${item.safeId}`;
    const scriptFile = path.join(PILOT_DIR, `${baseName}.json`);
    const oggFile = path.join(PILOT_DIR, `${baseName}.ogg`);
    const ttsRes = await synthesizeOpus({
      config,
      item,
      scriptRecord: scriptRes.record,
      ttsModel,
      outputFile: oggFile,
      cmd: 'pilot-tts',
    });
    const unitUsd = scriptRes.usage.costUsd + ttsRes.estimatedUsd;
    const pilotRecord = {
      ...scriptRes.record,
      tts: ttsRes,
      textUsage: scriptRes.usage,
      unitCostUsd: unitUsd,
    };
    await atomicWriteJson(scriptFile, pilotRecord);
    summary.push({
      key,
      name: item.name,
      chapter: item.chapter,
      voice: item.voice,
      chars: [...scriptRes.record.transcript].length,
      byteLength: ttsRes.byteLength,
      kb: Number((ttsRes.byteLength / 1024).toFixed(2)),
      textUsd: scriptRes.usage.costUsd,
      ttsUsd: ttsRes.estimatedUsd,
      unitCostUsd: unitUsd,
    });

    console.log(`\n=== PILOT ${key} | ${item.name} (${item.chapter} / ${item.voice}) ===`);
    console.log(`语气指令：${scriptRes.record.ttsInstructions}`);
    console.log(`导览稿(${[...scriptRes.record.transcript].length}字)：${scriptRes.record.transcript}`);
    console.log(`音频：${path.relative(ROOT, oggFile)} | ${ttsRes.byteLength} bytes (${(ttsRes.byteLength / 1024).toFixed(2)} KB) | 预估 ${ttsRes.estimatedDurationSeconds}s`);
    console.log(`实测单价：文本 $${scriptRes.usage.costUsd.toFixed(6)} + TTS $${ttsRes.estimatedUsd.toFixed(6)} = 合计 $${unitUsd.toFixed(6)}`);
  }

  await atomicWriteJson(path.join(PILOT_DIR, 'pilot-summary.json'), {
    generatedAt: new Date().toISOString(),
    textModel,
    ttsModel,
    items: summary,
  });
}

async function loadBatchState() {
  return readJson(BATCH_STATE_FILE, { schemaVersion: 1, batches: {} });
}

async function saveBatchState(state) {
  await atomicWriteJson(BATCH_STATE_FILE, state);
}

function selectItemsByChapter(catalog, chapterFlag = 'all') {
  if (!chapterFlag || chapterFlag === 'all') return catalog.items;
  const chapters = String(chapterFlag).split(',').map((c) => c.trim()).filter(Boolean);
  for (const chapter of chapters) {
    if (!PACKA_CHAPTER_SPECS[chapter]) throw new Error(`未知章节：${chapter}`);
  }
  return catalog.items.filter((item) => chapters.includes(item.chapter));
}

async function batchSubmitCommand(flags) {
  const phase = String(flags.phase ?? 'draft');
  if (!['draft', 'polish'].includes(phase)) throw new Error('--phase 仅支持 draft 或 polish');
  const model = flags.model ?? PACKA_DEFAULT_TEXT_MODEL;
  const maxPerBatch = Number(flags['batch-size'] ?? 200);
  if (!Number.isInteger(maxPerBatch) || maxPerBatch < 1) throw new Error('--batch-size 必须是正整数');

  const catalog = loadPackACatalog(ROOT);
  const scoped = selectItemsByChapter(catalog, flags.chapter ?? 'all');
  const state = await loadBatchState();

  const activeKeys = new Set();
  for (const b of Object.values(state.batches ?? {})) {
    if (b.phase === phase && !['failed', 'expired', 'cancelled'].includes(b.status) && !b.collectedAt) {
      for (const k of b.keys ?? []) activeKeys.add(k);
    }
  }

  const cachedMap = new Map();
  for (const item of scoped) {
    const cached = await readCachedScript(item);
    if (cached) cachedMap.set(item.key, cached);
  }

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
        .filter((other) => other.key !== item.key && other.zoneTag === item.zoneTag && cachedMap.get(other.key)?.transcript)
        .map((other) => `${other.name}：${cachedMap.get(other.key).transcript.slice(0, 28)}`);
      pending.push({ item, body: buildPolishChatBody(model, item, cached, peerOpenings) });
    }
  }

  if (!pending.length) {
    console.log(`phase=${phase} 无待提交条目，未发起 API 请求`);
    return;
  }

  const config = await getApiConfig();
  const chunks = [];
  for (let i = 0; i < pending.length; i += maxPerBatch) {
    chunks.push(pending.slice(i, i + maxPerBatch));
  }

  for (let idx = 0; idx < chunks.length; idx += 1) {
    const chunk = chunks[idx];
    const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${phase}-${idx + 1}-${randomUUID().slice(0, 6)}`;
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
    const uploaded = await apiWithRetry(config, {
      cmd: 'batch-submit-upload',
      route: '/files',
      method: 'POST',
      form,
      model,
    });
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
    await saveBatchState(state);
    console.log(`已提交批次 ${idx + 1}/${chunks.length}（phase=${phase}，${chunk.length} 条）：${batch.id} [${batch.status}]`);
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
    rows.push({
      id: batch.id,
      phase: meta.phase ?? 'draft',
      status: batch.status,
      counts: batch.request_counts ?? null,
      collected: Boolean(meta.collectedAt),
    });
  }
  await saveBatchState(state);
  console.log(JSON.stringify(rows, null, 2));
}

async function batchCollectCommand(flags) {
  const state = await loadBatchState();
  const catalog = loadPackACatalog(ROOT);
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
    const meta = state.batches[batchId] ?? { phase: 'draft', model: PACKA_DEFAULT_TEXT_MODEL };
    const batch = await apiWithRetry(config, {
      cmd: 'batch-collect-status',
      route: `/batches/${batchId}`,
      model: meta.model ?? PACKA_DEFAULT_TEXT_MODEL,
      batchId,
    });
    if (!batch.output_file_id && !batch.error_file_id) {
      console.log(`跳过尚未就绪批次 ${batchId}：状态 ${batch.status}`);
      continue;
    }

    let accepted = 0;
    const rejected = [];

    if (batch.output_file_id) {
      const outputText = await apiWithRetry(config, {
        cmd: 'batch-collect-output',
        route: `/files/${batch.output_file_id}/content`,
        text: true,
        model: meta.model,
        batchId,
      });
      for (const line of outputText.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        const item = catalog.byKey.get(row.custom_id);
        const body = row.response?.body;
        if (!item || row.error || (row.response?.status_code ?? 200) >= 400) {
          rejected.push({
            ts: new Date().toISOString(),
            cmd: 'batch-collect',
            batchId,
            phase: meta.phase ?? 'draft',
            key: row.custom_id ?? null,
            errors: [{ code: 'BATCH_ERROR', field: 'response', message: redact(JSON.stringify(row.error ?? row.response?.status_code ?? 'unknown')) }],
          });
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
          const validation = validatePackAGuideText(item, draft);
          if (validation.ok) {
            const record = buildCachedScriptRecord(item, draft, {
              model: body?.model ?? meta.model,
              phase: meta.phase ?? 'draft',
              mode: 'batch',
              batchId,
            });
            await atomicWriteJson(scriptCachePath(item), record);
            accepted += 1;
          } else {
            rejected.push({
              ts: new Date().toISOString(),
              cmd: 'batch-collect',
              batchId,
              phase: meta.phase ?? 'draft',
              key: item.key,
              errors: validation.errors,
              draft,
            });
          }
        } catch (error) {
          rejected.push({
            ts: new Date().toISOString(),
            cmd: 'batch-collect',
            batchId,
            phase: meta.phase ?? 'draft',
            key: item.key,
            errors: [{ code: 'R1', field: 'content', message: `JSON 解析失败：${redact(error.message)}` }],
          });
        }
      }
    }

    if (batch.error_file_id) {
      const errText = await apiWithRetry(config, {
        cmd: 'batch-collect-errors',
        route: `/files/${batch.error_file_id}/content`,
        text: true,
        model: meta.model,
        batchId,
      });
      for (const line of errText.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        rejected.push({
          ts: new Date().toISOString(),
          cmd: 'batch-collect-error-file',
          batchId,
          phase: meta.phase ?? 'draft',
          key: row.custom_id ?? null,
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
    console.log(`批次 ${batchId} 拉取完成：合格落盘 ${accepted} 条，未通过 ${rejected.length} 条`);
  }

  console.log(`全部拉取汇总：合格 ${totalAccepted} 条，不合格 ${totalRejected} 条（不合格可运行 repair 子命令定向修复）`);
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
  const catalog = loadPackACatalog(ROOT);
  const rejected = await latestRejectedMap();
  const model = flags.model ?? PACKA_DEFAULT_TEXT_MODEL;
  const concurrency = Number(flags.concurrency ?? 4);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');

  let keys = flags.keys
    ? String(flags.keys).split(',').map((k) => k.trim()).filter(Boolean)
    : [...rejected.keys()];
  if (flags.chapter && flags.chapter !== 'all') {
    const allowed = new Set(selectItemsByChapter(catalog, flags.chapter).map((i) => i.key));
    keys = keys.filter((k) => allowed.has(k));
  }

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
      const res = await generateOneRealtime({
        config,
        item,
        model,
        cmd: 'repair',
        initialRepair,
        maxRetries: Number(flags['max-retries'] ?? 2),
      });
      if (res.validation.ok && res.record) {
        await atomicWriteJson(scriptCachePath(item), res.record);
        fixed += 1;
        console.log(`定向修复通过：${item.key} ${item.name}`);
      } else {
        stillFailed.push({
          ts: new Date().toISOString(),
          cmd: 'repair',
          key: item.key,
          errors: res.validation.errors,
        });
        console.log(`仍未通过：${item.key} ${JSON.stringify(res.validation.errors)}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, work.length) }, worker));
  await appendRejected(stillFailed);
  console.log(`定向修复完成：通过 ${fixed} 条，仍失败 ${stillFailed.length} 条`);
  if (stillFailed.length) process.exitCode = 1;
}

async function rebuildManifestV2(catalog, ttsModel) {
  const byId = {};
  const stopsById = {};
  let readyAudioCount = 0;

  for (const item of catalog.items) {
    const script = await readCachedScript(item);
    if (!script || !validatePackAGuideText(item, script).ok) continue;
    const oggFile = audioOutputPath(item);
    if (!fs.existsSync(oggFile)) continue;
    const data = await readFile(oggFile);
    const characters = [...script.transcript].length;
    const chapterRecord = {
      key: item.key,
      chapter: item.chapter,
      audioPath: item.audioPath,
      voice: item.voice,
      transcript: script.transcript,
      ttsInstructions: script.ttsInstructions,
      byteLength: data.length,
      sha256: sha256Hex(data),
      scriptHash: sha256Hex(script.transcript),
      estimatedDurationSeconds: Number((characters * PACKA_SECONDS_PER_CHAR).toFixed(2)),
      ttsModel: script.tts?.ttsModel ?? ttsModel,
      generatedAt: script.tts?.generatedAt ?? script.meta?.generatedAt ?? new Date().toISOString(),
    };
    readyAudioCount += 1;

    if (item.chapter === 'stop') {
      stopsById[item.sourceId] = {
        id: item.sourceId,
        areaId: item.areaId,
        areaName: item.areaName,
        areaPoiId: item.areaPoiId,
        stopId: item.stopId,
        name: item.name,
        poiId: item.poiId,
        ...chapterRecord,
      };
    } else {
      byId[item.sourceId] ??= {
        id: item.sourceId,
        name: item.name,
        category: item.category,
        grade: item.grade,
        districts: item.districts,
        sourceKind: item.sourceKind,
        chapters: {},
      };
      byId[item.sourceId].chapters[item.chapter] = chapterRecord;
    }
  }

  const sortedById = Object.fromEntries(Object.keys(byId).sort().map((id) => [id, byId[id]]));
  const sortedStopsById = Object.fromEntries(Object.keys(stopsById).sort().map((id) => [id, stopsById[id]]));
  const manifest = {
    schemaVersion: PACKA_SCHEMA_VERSION,
    contentScope: PACKA_CONTENT_SCOPE,
    factualSource: PACKA_FACTUAL_SOURCE,
    promptVersion: PACKA_PROMPT_VERSION,
    audioFormat: 'ogg-opus',
    ttsModel,
    updatedAt: new Date().toISOString(),
    counts: {
      catalogTotal: catalog.counts.total,
      readyAudioTotal: readyAudioCount,
      poisWithAudio: Object.keys(sortedById).length,
      stopsWithAudio: Object.keys(sortedStopsById).length,
    },
    aliases: { ...AUDIO_GUIDE_ALIASES },
    byId: sortedById,
    stopsById: sortedStopsById,
  };
  await atomicWriteJson(MANIFEST_OUT_FILE, manifest);
  return manifest;
}

async function ttsRunCommand(flags) {
  const catalog = loadPackACatalog(ROOT);
  const scoped = selectItemsByChapter(catalog, flags.chapter ?? 'all');
  const ttsModel = flags['tts-model'] ?? PACKA_DEFAULT_TTS_MODEL;
  const concurrency = Number(flags.concurrency ?? 6);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');

  const work = [];
  let skipped = 0;
  let missingScripts = 0;

  for (const item of scoped) {
    const script = await readCachedScript(item);
    if (!script || !validatePackAGuideText(item, script).ok) {
      missingScripts += 1;
      continue;
    }
    const outFile = audioOutputPath(item);
    const scriptHash = sha256Hex(script.transcript);
    const cacheValid = !flags.force
      && fs.existsSync(outFile)
      && script.tts?.scriptHash === scriptHash
      && script.tts?.voice === item.voice
      && script.tts?.ttsModel === ttsModel;
    if (cacheValid) skipped += 1;
    else work.push({ item, script, outFile });
  }

  console.log(`TTS 目标 ${scoped.length} 条 | 跳过缓存 ${skipped} 条 | 缺有效稿件 ${missingScripts} 条 | 待合成 ${work.length} 条`);
  if (work.length) {
    const config = await getApiConfig();
    let cursor = 0;
    let completed = 0;

    async function worker() {
      while (cursor < work.length) {
        const { item, script, outFile } = work[cursor++];
        const ttsRes = await synthesizeOpus({
          config,
          item,
          scriptRecord: script,
          ttsModel,
          outputFile: outFile,
          cmd: 'tts-run',
        });
        await atomicWriteJson(scriptCachePath(item), { ...script, tts: ttsRes });
        completed += 1;
        console.log(`已合成 Ogg Opus：${item.key} (${(ttsRes.byteLength / 1024).toFixed(1)} KB) [${completed}/${work.length}]`);
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, work.length) }, worker));
  }

  const manifest = await rebuildManifestV2(catalog, ttsModel);
  console.log(`已原子写入 ${path.relative(ROOT, MANIFEST_OUT_FILE)}：累计有效音频 ${manifest.counts.readyAudioTotal}/${manifest.counts.catalogTotal} 条`);
}

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq > 0) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

function printHelp() {
  console.log([
    '用法：node scripts/generate-packA-guides.mjs <command> [flags]',
    '  --estimate | estimate                          离线打印 685 条分章统计与费用预估',
    '  --pilot | pilot                                试跑 3 条代表样本并输出文本与 .ogg 指标',
    '  batch-submit [--phase draft|polish]            提交 Batch 5 折撰稿/片区去套话审校任务',
    '  batch-status [--batch-id <id>]                 查询已提交 Batch 实时进度',
    '  batch-collect [--batch-id <id>]                拉取已完成 Batch 结果并校验落盘',
    '  repair [--keys k1,k2] [--concurrency 4]        走实时接口定向修复未通过校验的稿件',
    '  tts-run [--concurrency 6] [--chapter all]      并发合成 Ogg Opus 并生成 data/audio-guides-v2.json',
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
