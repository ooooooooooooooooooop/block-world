import fs from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { MODEL_PRICING, estimateCostUsd } from './lib/poi-narratives-validator.mjs';
import { estimateTtsCostUsd } from './lib/pack2-validator.mjs';
import {
  PACKC_CHRONICLE_LIMITS,
  PACKC_CONTENT_SCOPE,
  PACKC_DEFAULT_TEXT_MODEL,
  PACKC_DEFAULT_TTS_MODEL,
  PACKC_EPISODE_SPECS,
  PACKC_FACTUAL_SOURCE,
  PACKC_HOSTS,
  PACKC_HOST_VOICES,
  PACKC_PILOT_KEYS,
  PACKC_PROMPT_VERSION,
  PACKC_SCHEMA_VERSION,
  PACKC_SECONDS_PER_CHAR,
  estimatePackCCostUsd,
  loadPackCCatalog,
  sha256Hex,
  validatePackCChronicle,
  validatePackCEpisode,
} from './lib/packC-stories-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'packC-stories');
const PILOT_DIR = path.join(CACHE_DIR, 'pilot');
const SCRIPTS_DIR = path.join(CACHE_DIR, 'scripts');
const BATCH_DIR = path.join(CACHE_DIR, 'batches');
const BATCH_STATE_FILE = path.join(CACHE_DIR, 'batch-state.json');
const REJECTED_FILE = path.join(CACHE_DIR, 'rejected.jsonl');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const AUDIO_OUT_DIR = path.join(ROOT, 'assets', 'audio', 'radio');
const WALK_STORIES_OUT_FILE = path.join(ROOT, 'data', 'walk-stories.json');
const CHRONICLES_OUT_FILE = path.join(ROOT, 'data', 'poi-chronicles.json');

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

const EPISODE_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: {
      type: 'string',
      description: '本集微剧场标题（4-24字），不含换行、Markdown 或套话。',
    },
    summary: {
      type: 'string',
      description: '本集漫步导语（16-68字），简洁交代行走情境与核心意象。',
    },
    ttsInstructions: {
      type: 'string',
      description: '整集双主播对谈的中文导演语气指令（16-200字），交代整体节奏、空气感与交流温度。',
    },
    turns: {
      type: 'array',
      minItems: 2,
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          speaker: {
            type: 'string',
            enum: [PACKC_HOSTS.marin.speaker, PACKC_HOSTS.cedar.speaker],
          },
          voice: {
            type: 'string',
            enum: [...PACKC_HOST_VOICES],
          },
          text: {
            type: 'string',
            description: '自然口语对谈台词（16-150字），整集各段相加必须在220-280字之间。',
          },
          ttsInstructions: {
            type: 'string',
            description: '本段发言的中文导演语气指令（12-180字），贴合该主播声线与当前句意。',
          },
        },
        required: ['speaker', 'voice', 'text', 'ttsInstructions'],
      },
    },
  },
  required: ['title', 'summary', 'ttsInstructions', 'turns'],
};

const CHRONICLE_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    dayVignette: {
      type: 'string',
      description: '晴日风物短札（45-95字），单段纯中文，不换行。',
    },
    sunsetVignette: {
      type: 'string',
      description: '暮色风物短札（45-95字），单段纯中文，不换行。',
    },
    nightVignette: {
      type: 'string',
      description: '夜色风物短札（45-95字），单段纯中文，不换行。',
    },
    deepEssay: {
      type: 'string',
      description: '建筑与人文深读长文（160-240字），单段纯中文，温润克制，不换行。',
    },
    albumCaptions: {
      type: 'object',
      additionalProperties: false,
      properties: {
        firstVisit: {
          type: 'string',
          description: '初访入镜动态题跋（12-42字）。',
        },
        goldenHour: {
          type: 'string',
          description: '暮色黄金时刻入镜动态题跋（12-42字）。',
        },
        nightShot: {
          type: 'string',
          description: '夜拍入镜动态题跋（12-42字）。',
        },
      },
      required: ['firstVisit', 'goldenHour', 'nightShot'],
    },
  },
  required: ['dayVignette', 'sunsetVignette', 'nightVignette', 'deepEssay', 'albumCaptions'],
};

const FACTUAL_REDLINE_PROMPT = `【事实红线（零容忍）】
严禁编造或提及：票价/门票/收费/免费开放/预约、开放时间/营业时间/闭馆时刻、经纬度坐标、门牌号、公交地铁路线或出口、精确尺寸/面积/海拔/楼层/台阶数、具体方位大门入口、1:1完整还原或入内参观断言、商业品牌或不存在的店铺、URL、Markdown、换行符。
A 级评级只能使用输入中明确给出的评级；无评级时严禁提及任何 A 级。行政区名称只能使用输入列出的合法区县。
严禁套话与广播腔：禁止出现“不妨把脚步放慢些”“不妨放慢脚步”“走进这里仿佛穿越”“仿佛穿越回”“仿佛穿越时空”“欢迎来到”“亲爱的游客”“各位游客朋友”“大家好，欢迎”“令人流连忘返”“美不胜收”“人间烟火气，最抚凡人心”“网红打卡”“必去景点”“绝美出片”“天花板”。`;

function buildRadioChatBody(model, item, repairErrors = null) {
  const repairNote = repairErrors?.length
    ? `\n上次稿件未通过校验，请严格修复以下全部问题后重新输出完整 JSON：${repairErrors.map((e) => `${e.code} ${e.field}: ${e.message}`).join('；')}`
    : '';
  const systemPrompt = `你是「星城漫步电台」总编剧，为长沙真实地理漫游路线撰写双主播连载微剧场对谈脚本。
两位固定主播：
- ${PACKC_HOSTS.marin.speaker}（voice="marin"）：${PACKC_HOSTS.marin.role}
- ${PACKC_HOSTS.cedar.speaker}（voice="cedar"）：${PACKC_HOSTS.cedar.role}

【创作规范】
1. 本集共 4 段（允许 2–6 段）自然交替对谈，必须同时包含 marin 与 cedar 两位主播，严禁机械播报或一问一答背书感。
2. 所有 turns[].text 合计总字数严格控制在 ${PACKC_EPISODE_SPECS.minChars}–${PACKC_EPISODE_SPECS.maxChars} 字（目标约 ${PACKC_EPISODE_SPECS.targetChars} 字，含标点），每段 16–150 字。
3. 紧扣本集聚焦地标、行走角度、时段氛围及前后站点承接，像并肩走过长沙街头的朋友聊天。
4. 为整集及每段对谈提供具体的中文 TTS 导演语气指令（ttsInstructions），不含换行或 Markdown。

${FACTUAL_REDLINE_PROMPT}`;

  const payload = {
    episode: item.safeInput,
    toneReference: item.toneReference,
  };
  return {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `脱敏漫游路线剧集输入（toneReference 仅供把握语感，禁止照抄）：\n${JSON.stringify(payload)}${repairNote}` },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'packC_radio_episode', strict: true, schema: EPISODE_RESPONSE_SCHEMA },
    },
  };
}

function buildChronicleChatBody(model, item, repairErrors = null) {
  const repairNote = repairErrors?.length
    ? `\n上次稿件未通过校验，请严格修复以下全部问题后重新输出完整 JSON：${repairErrors.map((e) => `${e.code} ${e.field}: ${e.message}`).join('；')}`
    : '';
  const unlocatedNote = item.located
    ? '该地点已有实测/核验点位，可围绕其外部风貌与周边片区氛围展开。'
    : '注意：该地点目前在世界地图中暂未定位（located=false），严禁宣称其具体街口方位、已立模建筑外观或可步行直达，请仅作温润克制的湖湘风物与文化印象书写。';

  const systemPrompt = `你是长沙城市风物志与建筑人文专栏主笔，为「方块长沙」撰写三时段风物长卷与实拍相册动态题跋。
${unlocatedNote}

【字数与结构硬约束】
- dayVignette（晴日风物）：${PACKC_CHRONICLE_LIMITS.dayVignette[0]}–${PACKC_CHRONICLE_LIMITS.dayVignette[1]} 字
- sunsetVignette（暮色风物）：${PACKC_CHRONICLE_LIMITS.sunsetVignette[0]}–${PACKC_CHRONICLE_LIMITS.sunsetVignette[1]} 字
- nightVignette（夜色风物）：${PACKC_CHRONICLE_LIMITS.nightVignette[0]}–${PACKC_CHRONICLE_LIMITS.nightVignette[1]} 字
- deepEssay（建筑/人文深读长文）：${PACKC_CHRONICLE_LIMITS.deepEssay[0]}–${PACKC_CHRONICLE_LIMITS.deepEssay[1]} 字
- albumCaptions.firstVisit / goldenHour / nightShot（3 档实拍入镜题跋）：各 ${PACKC_CHRONICLE_LIMITS['albumCaptions.firstVisit'][0]}–${PACKC_CHRONICLE_LIMITS['albumCaptions.firstVisit'][1]} 字
所有字段均单段成文，三时段风物与三档题跋需各有光影与心境区分，不得雷同。

${FACTUAL_REDLINE_PROMPT}`;

  const payload = {
    place: item.safeInput,
    toneReference: item.toneReference,
  };
  return {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `脱敏地标输入（toneReference 仅供把握语感，禁止照抄）：\n${JSON.stringify(payload)}${repairNote}` },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'packC_poi_chronicle', strict: true, schema: CHRONICLE_RESPONSE_SCHEMA },
    },
  };
}

function buildChatBodyForItem(model, item, repairErrors = null) {
  return item.kind === 'radio'
    ? buildRadioChatBody(model, item, repairErrors)
    : buildChronicleChatBody(model, item, repairErrors);
}

function validateDraftForItem(item, draft) {
  return item.kind === 'radio'
    ? validatePackCEpisode(item, draft)
    : validatePackCChronicle(item, draft);
}

function parseStructuredDraft(body) {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('模型响应缺少 JSON 内容');
  return JSON.parse(content);
}

function scriptCachePath(item) {
  return path.join(SCRIPTS_DIR, item.kind, `${item.safeId}.json`);
}

function turnAudioOutputPath(item, turnIndex) {
  const turnNo = String(turnIndex + 1).padStart(2, '0');
  return path.join(AUDIO_OUT_DIR, item.routeId, `${item.episodeCode}-${turnNo}.ogg`);
}

async function readCachedScript(item) {
  return readJson(scriptCachePath(item), null);
}

function isReusableCachedScript(record, item) {
  if (!record || record.key !== item.key) return false;
  if (record.meta?.promptVersion !== PACKC_PROMPT_VERSION) return false;
  if (record.meta?.sourceHash !== item.sourceHash) return false;
  return validateDraftForItem(item, record.draft).ok;
}

function buildCachedScriptRecord(item, draft, { model, mode, batchId = null }) {
  return {
    key: item.key,
    kind: item.kind,
    safeId: item.safeId,
    name: item.name,
    draft,
    draftHash: sha256Hex(JSON.stringify(draft)),
    meta: {
      promptVersion: PACKC_PROMPT_VERSION,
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
  const usage = { promptTokens: 0, completionTokens: 0, costUsd: 0, calls: 0 };
  let record = null;
  let validation = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const body = await apiWithRetry(config, {
      cmd,
      route: '/chat/completions',
      method: 'POST',
      body: buildChatBodyForItem(model, item, repair),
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
      validation = validateDraftForItem(item, draft);
      record = buildCachedScriptRecord(item, draft, { model: body?.model ?? model, mode: cmd });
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

async function synthesizeTurnOpus({
  config,
  item,
  turn,
  turnIndex,
  episodeInstructions,
  ttsModel,
  outputFile,
  cmd,
  rootDir = ROOT,
}) {
  const instructions = turn.ttsInstructions?.trim() || episodeInstructions?.trim() || '';
  const body = {
    model: ttsModel,
    voice: turn.voice,
    input: turn.text,
    response_format: 'opus',
  };
  if (ttsModel.startsWith('gpt-4o-mini-tts') && instructions) {
    body.instructions = instructions;
  }
  const bytesBuffer = await speechWithRetry(config, body);
  await atomicWrite(outputFile, bytesBuffer);
  const characters = [...turn.text].length;
  const estimatedDurationSeconds = Number((characters * PACKC_SECONDS_PER_CHAR).toFixed(2));
  const estimatedMinutes = estimatedDurationSeconds / 60;
  const estimatedUsd = estimateTtsCostUsd({ ttsModel, characters, minutes: estimatedMinutes });
  try {
    await appendUsage({
      cmd,
      model: ttsModel,
      key: item.key,
      turnIndex,
      voice: turn.voice,
      characters,
      estimatedMinutes,
      byteLength: bytesBuffer.length,
      estimatedUsd,
    });
  } catch (err) {
    console.warn(`用量日志写入失败（不影响已落盘音频）：${redact(err?.message ?? err)}`);
  }
  return {
    turnIndex,
    speaker: turn.speaker,
    voice: turn.voice,
    text: turn.text,
    ttsInstructions: instructions,
    audioPath: path.relative(rootDir, outputFile).split(path.sep).join('/'),
    byteLength: bytesBuffer.length,
    sha256: sha256Hex(bytesBuffer),
    textHash: sha256Hex(turn.text),
    estimatedDurationSeconds,
    estimatedUsd,
    ttsModel,
    generatedAt: new Date().toISOString(),
  };
}

export async function verifyCachedClipFile({
  clip,
  turn,
  oggFile,
  expectedAudioPath = null,
  expectedTtsModel = null,
}) {
  if (!clip || typeof clip !== 'object') return { ok: false, reason: 'missing-metadata' };
  if (!turn || typeof turn.text !== 'string') return { ok: false, reason: 'invalid-turn' };
  if (!oggFile || !fs.existsSync(oggFile)) return { ok: false, reason: 'missing-file' };

  const currentTextHash = sha256Hex(turn.text);
  if (typeof clip.textHash !== 'string' || clip.textHash !== currentTextHash) {
    return { ok: false, reason: 'text-hash-mismatch' };
  }
  if (clip.voice !== turn.voice) {
    return { ok: false, reason: 'voice-mismatch' };
  }
  if (expectedTtsModel && clip.ttsModel !== expectedTtsModel) {
    return { ok: false, reason: 'tts-model-mismatch' };
  }
  if (typeof clip.audioPath !== 'string' || !clip.audioPath) {
    return { ok: false, reason: 'missing-audio-path' };
  }
  if (expectedAudioPath && clip.audioPath !== expectedAudioPath) {
    return { ok: false, reason: 'audio-path-mismatch' };
  }
  if (typeof clip.sha256 !== 'string' || !clip.sha256) {
    return { ok: false, reason: 'missing-sha256' };
  }

  let data;
  try {
    data = await readFile(oggFile);
  } catch {
    return { ok: false, reason: 'read-failed' };
  }
  if (!data.length) return { ok: false, reason: 'empty-file' };
  if (!Number.isInteger(clip.byteLength) || clip.byteLength !== data.length) {
    return { ok: false, reason: 'byte-length-mismatch' };
  }
  const actualSha256 = sha256Hex(data);
  if (clip.sha256 !== actualSha256) {
    return { ok: false, reason: 'sha256-mismatch' };
  }

  return {
    ok: true,
    data,
    byteLength: data.length,
    actualSha256,
    currentTextHash,
  };
}

function buildTtsSnapshot(clipsByTurn, { synthesizedCount, totalTtsUsd, ttsModel }) {
  const clips = [...clipsByTurn.values()].sort((a, b) => a.turnIndex - b.turnIndex);
  return {
    clips,
    synthesizedCount,
    totalTtsUsd,
    totalBytes: clips.reduce((sum, clip) => sum + (clip.byteLength ?? 0), 0),
    estimatedDurationSeconds: Number(
      clips.reduce((sum, clip) => sum + (clip.estimatedDurationSeconds ?? 0), 0).toFixed(2),
    ),
    ttsModel,
    updatedAt: new Date().toISOString(),
  };
}

export async function synthesizeEpisodeClips({
  config,
  item,
  scriptRecord,
  ttsModel,
  outputDirForTurn,
  cmd,
  force = false,
  scriptCacheFile = null,
  rootDir = ROOT,
  synthesizeTurn = synthesizeTurnOpus,
}) {
  const turnCount = scriptRecord.draft.turns.length;
  const existingClips = new Map(
    (scriptRecord.tts?.clips ?? [])
      .filter((clip) => Number.isInteger(clip?.turnIndex) && clip.turnIndex >= 0 && clip.turnIndex < turnCount)
      .map((clip) => [clip.turnIndex, clip]),
  );
  const persistedClips = new Map(force ? [] : existingClips);
  const clips = [];
  let synthesizedCount = 0;
  let totalTtsUsd = 0;

  for (let turnIndex = 0; turnIndex < turnCount; turnIndex += 1) {
    const turn = scriptRecord.draft.turns[turnIndex];
    const outFile = outputDirForTurn(item, turnIndex);
    const expectedAudioPath = path.relative(rootDir, outFile).split(path.sep).join('/');
    const prev = existingClips.get(turnIndex);

    if (!force) {
      const check = await verifyCachedClipFile({
        clip: prev,
        turn,
        oggFile: outFile,
        expectedAudioPath,
        expectedTtsModel: ttsModel,
      });
      if (check.ok) {
        clips.push(prev);
        persistedClips.set(turnIndex, prev);
        continue;
      }
    }

    const clip = await synthesizeTurn({
      config,
      item,
      turn,
      turnIndex,
      episodeInstructions: scriptRecord.draft.ttsInstructions,
      ttsModel,
      outputFile: outFile,
      cmd,
      rootDir,
    });
    clips.push(clip);
    persistedClips.set(turnIndex, clip);
    synthesizedCount += 1;
    totalTtsUsd += clip.estimatedUsd ?? 0;

    if (scriptCacheFile) {
      const snapshot = buildTtsSnapshot(persistedClips, { synthesizedCount, totalTtsUsd, ttsModel });
      await atomicWriteJson(scriptCacheFile, { ...scriptRecord, tts: snapshot });
    }
  }

  const finalSnapshot = buildTtsSnapshot(
    new Map(clips.map((clip) => [clip.turnIndex, clip])),
    { synthesizedCount, totalTtsUsd, ttsModel },
  );
  if (
    scriptCacheFile
    && (synthesizedCount > 0 || !scriptRecord.tts || (scriptRecord.tts.clips?.length ?? 0) !== clips.length)
  ) {
    await atomicWriteJson(scriptCacheFile, { ...scriptRecord, tts: finalSnapshot });
  }
  return finalSnapshot;
}

async function estimateCommand(flags) {
  const catalog = loadPackCCatalog(ROOT);
  const textModel = flags.model ?? PACKC_DEFAULT_TEXT_MODEL;
  const ttsModel = flags['tts-model'] ?? PACKC_DEFAULT_TTS_MODEL;
  const est = estimatePackCCostUsd(catalog, { textModel, ttsModel, batch: true });

  console.log('=== 包 C：星城漫步电台（12 线 × 9 集）+ 全城 551 处三时段风物长卷（离线成本估算） ===');
  console.log(`文本模型：${textModel}（Batch 5 折） | 双声线语音模型：${ttsModel}（Ogg Opus，marin + cedar 分段连播）`);
  console.log(`漫步电台：${catalog.counts.routes} 条真实地理路线 × ${catalog.counts.episodesPerRoute} 集 = ${catalog.counts.episodes} 集（约 ${est.radio.estimatedClips} 段独立 .ogg clips，绝不拼接原始流）`);
  console.log(`风物长卷：${catalog.counts.chronicles} 处（POI ${catalog.counts.chroniclePois} + 景区子站 ${catalog.counts.chronicleScenicStops} + 摄影观景点 ${catalog.counts.chroniclePhotoLookouts}）`);
  console.log('子包\t条目数\tBatch撰稿USD\tTTS USD\t小计USD\t预估时长(分)\t预估Opus(MB)');
  console.log(`radio\t${est.radio.count}\t$${est.radio.textUsd.toFixed(4)}\t$${est.radio.ttsUsd.toFixed(4)}\t$${est.radio.totalUsd.toFixed(4)}\t${est.radio.minutes.toFixed(2)}\t${est.radio.opusMb.toFixed(2)}`);
  console.log(`chronicles\t${est.chronicles.count}\t$${est.chronicles.textUsd.toFixed(4)}\t$0.0000\t$${est.chronicles.totalUsd.toFixed(4)}\t0.00\t0.00`);
  console.log(`合计\t${est.total.count}\t$${est.total.textUsd.toFixed(4)}\t$${est.total.ttsUsd.toFixed(4)}\t$${est.total.totalUsd.toFixed(4)}\t${est.total.minutes.toFixed(2)}\t${est.total.opusMb.toFixed(2)}`);
}

async function pilotCommand(flags) {
  const catalog = loadPackCCatalog(ROOT);
  const textModel = flags.model ?? PACKC_DEFAULT_TEXT_MODEL;
  const ttsModel = flags['tts-model'] ?? PACKC_DEFAULT_TTS_MODEL;
  const config = await getApiConfig();
  const keys = flags.keys
    ? String(flags.keys).split(',').map((k) => k.trim()).filter(Boolean)
    : [...PACKC_PILOT_KEYS];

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

    const outJson = path.join(PILOT_DIR, `${item.kind}-${item.safeId}.json`);
    if (item.kind === 'radio') {
      const ttsRes = await synthesizeEpisodeClips({
        config,
        item,
        scriptRecord: scriptRes.record,
        ttsModel,
        outputDirForTurn: (epItem, turnIndex) => path.join(
          PILOT_DIR,
          `${epItem.safeId}-${String(turnIndex + 1).padStart(2, '0')}.ogg`,
        ),
        cmd: 'pilot-tts',
        force: true,
        scriptCacheFile: outJson,
      });
      const unitUsd = scriptRes.usage.costUsd + ttsRes.totalTtsUsd;
      await atomicWriteJson(outJson, {
        ...scriptRes.record,
        tts: ttsRes,
        textUsage: scriptRes.usage,
        unitCostUsd: unitUsd,
      });
      const spokenChars = scriptRes.record.draft.turns.reduce((s, t) => s + [...t.text].length, 0);
      summary.push({
        key,
        kind: item.kind,
        name: item.name,
        spokenChars,
        clips: ttsRes.clips.length,
        totalBytes: ttsRes.totalBytes,
        textUsd: scriptRes.usage.costUsd,
        ttsUsd: ttsRes.totalTtsUsd,
        unitCostUsd: unitUsd,
      });
      console.log(`\n=== PILOT RADIO ${key} | ${scriptRes.record.draft.title} (${spokenChars}字 / ${ttsRes.clips.length} clips) ===`);
      console.log(`导语：${scriptRes.record.draft.summary}`);
      for (const clip of ttsRes.clips) {
        console.log(`  [${clip.speaker}/${clip.voice}] ${clip.text} -> ${clip.audioPath} (${(clip.byteLength / 1024).toFixed(1)} KB)`);
      }
      console.log(`实测单价：文本 $${scriptRes.usage.costUsd.toFixed(6)} + TTS $${ttsRes.totalTtsUsd.toFixed(6)} = $${unitUsd.toFixed(6)}`);
    } else {
      await atomicWriteJson(outJson, {
        ...scriptRes.record,
        textUsage: scriptRes.usage,
        unitCostUsd: scriptRes.usage.costUsd,
      });
      summary.push({
        key,
        kind: item.kind,
        name: item.name,
        deepEssayChars: [...scriptRes.record.draft.deepEssay].length,
        textUsd: scriptRes.usage.costUsd,
        ttsUsd: 0,
        unitCostUsd: scriptRes.usage.costUsd,
      });
      console.log(`\n=== PILOT CHRONICLE ${key} | ${item.name} ===`);
      console.log(`晴日：${scriptRes.record.draft.dayVignette}`);
      console.log(`暮色：${scriptRes.record.draft.sunsetVignette}`);
      console.log(`夜色：${scriptRes.record.draft.nightVignette}`);
      console.log(`深读(${[...scriptRes.record.draft.deepEssay].length}字)：${scriptRes.record.draft.deepEssay}`);
      console.log(`题跋：${JSON.stringify(scriptRes.record.draft.albumCaptions)}`);
      console.log(`实测单价：文本 $${scriptRes.usage.costUsd.toFixed(6)}`);
    }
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

function selectItemsByKind(catalog, kindFlag = 'all') {
  if (!kindFlag || kindFlag === 'all') return catalog.items;
  const kinds = String(kindFlag).split(',').map((k) => k.trim()).filter(Boolean);
  for (const kind of kinds) {
    if (!['radio', 'chronicles'].includes(kind)) throw new Error(`未知子包类型 --kind：${kind}（仅支持 radio、chronicles、all）`);
  }
  return catalog.items.filter((item) => kinds.includes(item.kind));
}

async function batchSubmitCommand(flags) {
  const kindFlag = String(flags.kind ?? 'all');
  const model = flags.model ?? PACKC_DEFAULT_TEXT_MODEL;
  const maxPerBatch = Number(flags['batch-size'] ?? 200);
  if (!Number.isInteger(maxPerBatch) || maxPerBatch < 1) throw new Error('--batch-size 必须是正整数');

  const catalog = loadPackCCatalog(ROOT);
  const scoped = selectItemsByKind(catalog, kindFlag);
  const state = await loadBatchState();

  const activeKeys = new Set();
  for (const b of Object.values(state.batches ?? {})) {
    if (!['failed', 'expired', 'cancelled'].includes(b.status) && !b.collectedAt) {
      for (const k of b.keys ?? []) activeKeys.add(k);
    }
  }

  const pending = [];
  for (const item of scoped) {
    if (!flags.force && activeKeys.has(item.key)) continue;
    const cached = await readCachedScript(item);
    if (!flags.force && isReusableCachedScript(cached, item)) continue;
    pending.push({ item, body: buildChatBodyForItem(model, item) });
  }

  if (!pending.length) {
    console.log(`kind=${kindFlag} 无待提交条目，未发起 API 请求`);
    return;
  }

  const config = await getApiConfig();
  const chunks = [];
  for (let i = 0; i < pending.length; i += maxPerBatch) {
    chunks.push(pending.slice(i, i + maxPerBatch));
  }

  for (let idx = 0; idx < chunks.length; idx += 1) {
    const chunk = chunks[idx];
    const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${kindFlag.replace(/,/g, '_')}-${idx + 1}-${randomUUID().slice(0, 6)}`;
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
      kind: kindFlag,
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
    console.log(`已提交批次 ${idx + 1}/${chunks.length}（kind=${kindFlag}，${chunk.length} 条）：${batch.id} [${batch.status}]`);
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
      model: meta.model ?? PACKC_DEFAULT_TEXT_MODEL,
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
      kind: meta.kind ?? 'all',
      status: batch.status,
      counts: batch.request_counts ?? null,
      collected: Boolean(meta.collectedAt),
    });
  }
  await saveBatchState(state);
  console.log(JSON.stringify(rows, null, 2));
}

async function rebuildPoiChronicles(catalog) {
  const byId = {};
  const stopsById = {};
  const lookoutsById = {};
  let readyTotal = 0;

  for (const item of catalog.chronicles) {
    const cached = await readCachedScript(item);
    if (!cached || !validatePackCChronicle(item, cached.draft).ok) continue;
    const entry = {
      key: item.key,
      id: item.sourceId,
      name: item.name,
      sourceKind: item.sourceKind,
      category: item.category,
      grade: item.grade,
      districts: item.districts,
      located: item.located,
      dayVignette: cached.draft.dayVignette,
      sunsetVignette: cached.draft.sunsetVignette,
      nightVignette: cached.draft.nightVignette,
      deepEssay: cached.draft.deepEssay,
      albumCaptions: cached.draft.albumCaptions,
      generatedAt: cached.meta?.generatedAt ?? new Date().toISOString(),
    };
    readyTotal += 1;
    if (item.sourceKind === 'scenic-stop') {
      stopsById[item.sourceId] = {
        ...entry,
        areaId: item.areaId,
        areaName: item.areaName,
        stopId: item.stopId,
        poiId: item.poiId,
      };
    } else if (item.sourceKind === 'photo-lookout') {
      lookoutsById[item.sourceId] = entry;
    } else {
      byId[item.sourceId] = entry;
    }
  }

  const sortObj = (obj) => Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));
  const document = {
    schemaVersion: PACKC_SCHEMA_VERSION,
    contentScope: PACKC_CONTENT_SCOPE,
    factualSource: PACKC_FACTUAL_SOURCE,
    promptVersion: PACKC_PROMPT_VERSION,
    updatedAt: new Date().toISOString(),
    counts: {
      catalogTotal: catalog.counts.chronicles,
      readyTotal,
      poisReady: Object.keys(byId).length,
      scenicStopsReady: Object.keys(stopsById).length,
      photoLookoutsReady: Object.keys(lookoutsById).length,
    },
    byId: sortObj(byId),
    stopsById: sortObj(stopsById),
    lookoutsById: sortObj(lookoutsById),
  };
  await atomicWriteJson(CHRONICLES_OUT_FILE, document);
  return document;
}

export async function rebuildWalkStories(catalog, ttsModel, {
  rootDir = ROOT,
  readScript = readCachedScript,
  outputDirForTurn = turnAudioOutputPath,
  outFile = WALK_STORIES_OUT_FILE,
} = {}) {
  const routesOut = [];
  let readyEpisodeCount = 0;
  let readyClipCount = 0;

  for (const route of catalog.routes) {
    const routeEpisodes = catalog.episodes
      .filter((ep) => ep.routeId === route.routeId)
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
    const episodesOut = [];

    for (const item of routeEpisodes) {
      const cached = await readScript(item);
      if (!cached || !validatePackCEpisode(item, cached.draft).ok) continue;

      const cachedClipsByTurn = new Map(
        (cached.tts?.clips ?? [])
          .filter((clip) => Number.isInteger(clip?.turnIndex))
          .map((clip) => [clip.turnIndex, clip]),
      );
      const clips = [];
      let allAudioReady = true;
      for (let turnIndex = 0; turnIndex < cached.draft.turns.length; turnIndex += 1) {
        const turn = cached.draft.turns[turnIndex];
        const cachedClip = cachedClipsByTurn.get(turnIndex);
        const oggFile = outputDirForTurn(item, turnIndex);
        const expectedAudioPath = path.relative(rootDir, oggFile).split(path.sep).join('/');
        const check = await verifyCachedClipFile({
          clip: cachedClip,
          turn,
          oggFile,
          expectedAudioPath,
        });
        if (!check.ok) {
          allAudioReady = false;
          break;
        }
        const chars = [...turn.text].length;
        clips.push({
          turnIndex,
          speaker: turn.speaker,
          voice: turn.voice,
          audioPath: expectedAudioPath,
          text: turn.text,
          textHash: check.currentTextHash,
          ttsInstructions: turn.ttsInstructions || cached.draft.ttsInstructions,
          byteLength: check.byteLength,
          sha256: check.actualSha256,
          estimatedDurationSeconds: Number((chars * PACKC_SECONDS_PER_CHAR).toFixed(2)),
        });
      }
      if (!allAudioReady || clips.length === 0) continue;

      readyEpisodeCount += 1;
      readyClipCount += clips.length;
      episodesOut.push({
        key: item.key,
        episodeNumber: item.episodeNumber,
        episodeCode: item.episodeCode,
        title: cached.draft.title,
        summary: cached.draft.summary,
        focusPoiId: item.focusPoiId,
        focusPoiName: item.focusPoiName,
        scenicStopId: item.scenicStopId,
        timeMood: item.timeMood,
        ttsInstructions: cached.draft.ttsInstructions,
        playbackMode: 'sequential-clips',
        clips,
        estimatedDurationSeconds: Number(clips.reduce((s, c) => s + c.estimatedDurationSeconds, 0).toFixed(2)),
        ttsModel: cached.tts?.ttsModel ?? ttsModel,
        generatedAt: cached.tts?.updatedAt ?? cached.meta?.generatedAt ?? new Date().toISOString(),
      });
    }

    routesOut.push({
      routeId: route.routeId,
      title: route.title,
      subtitle: route.subtitle,
      theme: route.theme,
      mood: route.mood,
      scenicAreaId: route.scenicAreaId,
      districts: route.districts,
      poiIds: route.poiIds,
      episodes: episodesOut,
    });
  }

  const document = {
    schemaVersion: PACKC_SCHEMA_VERSION,
    contentScope: PACKC_CONTENT_SCOPE,
    factualSource: PACKC_FACTUAL_SOURCE,
    promptVersion: PACKC_PROMPT_VERSION,
    audioFormat: 'ogg-opus',
    playbackMode: 'sequential-clips',
    hosts: PACKC_HOSTS,
    ttsModel,
    updatedAt: new Date().toISOString(),
    counts: {
      routesTotal: catalog.counts.routes,
      episodesCatalogTotal: catalog.counts.episodes,
      readyEpisodesTotal: readyEpisodeCount,
      readyClipsTotal: readyClipCount,
    },
    routes: routesOut,
  };
  await atomicWriteJson(outFile, document);
  return document;
}

async function batchCollectCommand(flags) {
  const state = await loadBatchState();
  const catalog = loadPackCCatalog(ROOT);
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
    const meta = state.batches[batchId] ?? { kind: 'all', model: PACKC_DEFAULT_TEXT_MODEL };
    const batch = await apiWithRetry(config, {
      cmd: 'batch-collect-status',
      route: `/batches/${batchId}`,
      model: meta.model ?? PACKC_DEFAULT_TEXT_MODEL,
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
            key: row.custom_id ?? null,
            errors: [{ code: 'BATCH_ERROR', field: 'response', message: redact(JSON.stringify(row.error ?? row.response?.status_code ?? 'unknown')) }],
          });
          continue;
        }
        await appendUsage({
          cmd: 'batch-collect-result',
          model: body?.model ?? meta.model,
          key: item.key,
          kind: item.kind,
          batchId,
          promptTokens: body?.usage?.prompt_tokens ?? 0,
          completionTokens: body?.usage?.completion_tokens ?? 0,
          estimatedUsd: usageCostUsd(body?.model ?? meta.model, body?.usage, true),
        });
        try {
          const draft = parseStructuredDraft(body);
          const validation = validateDraftForItem(item, draft);
          if (validation.ok) {
            const record = buildCachedScriptRecord(item, draft, {
              model: body?.model ?? meta.model,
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

  const chroniclesDoc = await rebuildPoiChronicles(catalog);
  console.log(`全部拉取汇总：合格 ${totalAccepted} 条，不合格 ${totalRejected} 条 | 已更新 ${path.relative(ROOT, CHRONICLES_OUT_FILE)} (${chroniclesDoc.counts.readyTotal}/${chroniclesDoc.counts.catalogTotal})`);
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
  const catalog = loadPackCCatalog(ROOT);
  const rejected = await latestRejectedMap();
  const model = flags.model ?? PACKC_DEFAULT_TEXT_MODEL;
  const concurrency = Number(flags.concurrency ?? 4);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');

  let keys = flags.keys
    ? String(flags.keys).split(',').map((k) => k.trim()).filter(Boolean)
    : [...rejected.keys()];
  if (flags.kind && flags.kind !== 'all') {
    const allowed = new Set(selectItemsByKind(catalog, flags.kind).map((i) => i.key));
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
  const chroniclesDoc = await rebuildPoiChronicles(catalog);
  console.log(`定向修复完成：通过 ${fixed} 条，仍失败 ${stillFailed.length} 条 | 风物长卷就绪 ${chroniclesDoc.counts.readyTotal}/${chroniclesDoc.counts.catalogTotal}`);
  if (stillFailed.length) process.exitCode = 1;
}

async function ttsRunCommand(flags) {
  const catalog = loadPackCCatalog(ROOT);
  const ttsModel = flags['tts-model'] ?? PACKC_DEFAULT_TTS_MODEL;
  const concurrency = Number(flags.concurrency ?? 4);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency 必须是正整数');

  let scoped = catalog.episodes;
  if (flags.route && flags.route !== 'all') {
    const routeIds = String(flags.route).split(',').map((r) => r.trim()).filter(Boolean);
    for (const rid of routeIds) {
      if (!catalog.routesById.has(rid)) throw new Error(`未知漫游路线 --route：${rid}`);
    }
    scoped = scoped.filter((ep) => routeIds.includes(ep.routeId));
  }

  const work = [];
  let missingScripts = 0;
  for (const item of scoped) {
    const script = await readCachedScript(item);
    if (!script || !validatePackCEpisode(item, script.draft).ok) {
      missingScripts += 1;
      continue;
    }
    work.push({ item, script });
  }

  console.log(`电台 TTS 目标 ${scoped.length} 集 | 缺有效脚本 ${missingScripts} 集 | 进入合成检查 ${work.length} 集`);
  if (work.length) {
    const config = await getApiConfig();
    let cursor = 0;
    let completed = 0;

    async function worker() {
      while (cursor < work.length) {
        const { item, script } = work[cursor++];
        const ttsRes = await synthesizeEpisodeClips({
          config,
          item,
          scriptRecord: script,
          ttsModel,
          outputDirForTurn: turnAudioOutputPath,
          cmd: 'tts-run',
          force: Boolean(flags.force),
          scriptCacheFile: scriptCachePath(item),
        });
        completed += 1;
        console.log(`已就绪电台集：${item.key}（${ttsRes.clips.length} clips，新合成 ${ttsRes.synthesizedCount} 段，${(ttsRes.totalBytes / 1024).toFixed(1)} KB）[${completed}/${work.length}]`);
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, work.length) }, worker));
  }

  const walkStories = await rebuildWalkStories(catalog, ttsModel);
  const chronicles = await rebuildPoiChronicles(catalog);
  console.log(`已原子写入 ${path.relative(ROOT, WALK_STORIES_OUT_FILE)}：累计有效电台 ${walkStories.counts.readyEpisodesTotal}/${walkStories.counts.episodesCatalogTotal} 集（${walkStories.counts.readyClipsTotal} clips）`);
  console.log(`已原子写入 ${path.relative(ROOT, CHRONICLES_OUT_FILE)}：累计有效风物长卷 ${chronicles.counts.readyTotal}/${chronicles.counts.catalogTotal} 处`);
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
    '用法：node scripts/generate-packC-stories.mjs <command> [flags]',
    '  --estimate | estimate                          离线打印 108 集电台与 551 处风物长卷费用估算',
    '  --pilot | pilot                                试跑 3 条样本（2 集电台 + 1 处风物长卷）并落盘 .ogg clips',
    '  batch-submit [--kind radio|chronicles|all]     提交 Batch 5 折撰稿任务',
    '  batch-status [--batch-id <id>]                 查询已提交 Batch 实时进度',
    '  batch-collect [--batch-id <id>]                拉取已完成 Batch 结果、校验落盘并刷新风物长卷',
    '  repair [--kind radio|chronicles|all]           走实时接口定向修复未通过校验条目',
    '  tts-run [--concurrency 4] [--route <id>]       按双声线分段合成 Ogg Opus 并写出 walk-stories.json 与 poi-chronicles.json',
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
