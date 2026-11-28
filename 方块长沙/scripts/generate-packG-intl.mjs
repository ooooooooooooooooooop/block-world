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
  NARRATIVE_CONTENT_SCOPE,
  NARRATIVE_FACTUAL_SOURCE,
  NARRATIVE_SCHEMA_VERSION,
  PACKA_CONTENT_SCOPE,
  PACKA_FACTUAL_SOURCE,
  PACKC_CONTENT_SCOPE,
  PACKC_FACTUAL_SOURCE,
  PACKC_SCHEMA_VERSION,
  PACKEF_EN_PROMPT_MAX_WORDS,
  PACKEF_EN_PROMPT_MIN_WORDS,
  PACKEF_EN_SECONDS_PER_CHAR,
  PACKG_DEFAULT_TEXT_MODEL,
  PACKG_DEFAULT_TTS_MODEL,
  PACKG_HOSTS_EN,
  PACKG_PROMPT_VERSION,
  countEnglishWords,
  estimatePackGCostUsd,
  loadPackGCatalog,
  safeAudioId,
  sha256Hex,
  validatePackGDraft,
} from './lib/packG-intl-catalog.mjs';
import { PACKC_RADIO_ROUTES } from './lib/packC-stories-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'packG-intl');
const SCRIPTS_DIR = path.join(CACHE_DIR, 'scripts');
const BATCH_DIR = path.join(CACHE_DIR, 'batches');
const BATCH_STATE_FILE = path.join(CACHE_DIR, 'batch-state.json');
const AUDIO_META_FILE = path.join(CACHE_DIR, 'audio-meta.json');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const REJECTED_FILE = path.join(CACHE_DIR, 'rejected.jsonl');
const EN_GUIDES_MANIFEST = path.join(ROOT, 'data', 'audio-guides-en.json');
const EN_RADIO_MANIFEST = path.join(ROOT, 'data', 'walk-stories-en.json');
const EN_NARRATIVES_MANIFEST = path.join(ROOT, 'data', 'poi-narratives-en.json');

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
  await appendFile(REJECTED_FILE, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
}

async function apiRequest(config, { route, method = 'GET', body, form, text = false }) {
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
  if (!response.ok) {
    const msg = data?.error?.message ?? responseText.slice(0, 300);
    throw new HttpError(response.status, redact(`HTTP ${response.status}: ${msg}`));
  }
  return text ? responseText : data;
}

async function withRetries(fn, maxAttempts = 4) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const retryable = error instanceof HttpError ? (error.status === 429 || error.status >= 500) : true;
      if (!retryable || attempt === maxAttempts) throw error;
      await delay(1200 * (2 ** (attempt - 1)) + Math.floor(Math.random() * 400));
    }
  }
  throw lastError;
}

function scriptCachePath(item) {
  return path.join(SCRIPTS_DIR, `${sha256Hex(item.key).slice(0, 20)}.json`);
}

async function readValidScriptCache(item) {
  const file = scriptCachePath(item);
  const cached = await readJson(file);
  if (!cached) return null;
  if (cached.key !== item.key || cached.sourceHash !== item.sourceHash || cached.promptVersion !== PACKG_PROMPT_VERSION) {
    return null;
  }
  if (!validatePackGDraft(item, cached.draft).ok) return null;
  return cached;
}

async function writeScriptCache(item, draft, meta = {}) {
  const record = {
    key: item.key,
    subpack: item.subpack,
    sourceHash: item.sourceHash,
    promptVersion: PACKG_PROMPT_VERSION,
    updatedAt: new Date().toISOString(),
    ...meta,
    draft,
  };
  await atomicWriteJson(scriptCachePath(item), record);
  return record;
}

const G1_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    transcript: { type: 'string' },
    ttsInstructions: { type: 'string' },
  },
  required: ['transcript', 'ttsInstructions'],
};

const G2_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    routeTitleEn: { type: 'string' },
    title: { type: 'string' },
    summary: { type: 'string' },
    turns: {
      type: 'array',
      minItems: 4,
      maxItems: 4,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          voice: { type: 'string', enum: ['marin', 'cedar'] },
          text: { type: 'string' },
          ttsInstructions: { type: 'string' },
        },
        required: ['voice', 'text', 'ttsInstructions'],
      },
    },
  },
  required: ['routeTitleEn', 'title', 'summary', 'turns'],
};

const G3_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    englishName: { type: 'string' },
    tagline: { type: 'string' },
    culturalIntro: { type: 'string' },
    detail: { type: 'string' },
    stamp: { type: 'string' },
    stampNote: { type: 'string' },
    photoGuide: {
      type: 'object',
      additionalProperties: false,
      properties: {
        visualFocus: { type: 'string' },
        framing: { type: 'string' },
        suggestedTime: { type: 'string', enum: ['day', 'sunset', 'night'] },
        timeReason: { type: 'string' },
      },
      required: ['visualFocus', 'framing', 'suggestedTime', 'timeReason'],
    },
  },
  required: ['englishName', 'tagline', 'culturalIntro', 'detail', 'stamp', 'stampNote', 'photoGuide'],
};

const COMMON_EN_RULES = `STRICT FACTUAL & STYLE CONTRACT:
- Expressive walking-experience prose only, grounded strictly in the provided JSON facts.
- NEVER invent GPS/coordinates, street numbers, metro/bus exits, ticket prices, fees, reservations, opening/closing hours, specific dimensions/heights/distances/storeys, unverified gates/entrances, interior museum exhibits, or commercial brand names.
- NEVER use clichés: "welcome to", "step back in time", "hidden gem", "journey through time", "rich tapestry", "something for everyone", "immerse yourself", "must-see", "must-visit", "unforgettable experience", "a testament to".
- Mention an A-grade (e.g. 4A/5A) ONLY if the input grade matches it; if grade is null, never mention any A-grade rating.
- No line breaks, Markdown, or URLs.`;

function buildPromptForItem(item, repairFeedback = null) {
  let systemPrompt;
  let schemaName;
  let schema;

  if (item.subpack === 'G1') {
    schemaName = 'packG_guide_en';
    schema = G1_SCHEMA;
    systemPrompt = `You write calm, evocative, spoken-word English cultural audio guides for a voxel-art walking game set in real Changsha, China.
${COMMON_EN_RULES}
- Target length: ${PACKEF_EN_PROMPT_MIN_WORDS}-${PACKEF_EN_PROMPT_MAX_WORDS} English words (strict bounds 90-200).
- Write for the ear: natural cadence, concrete visual and acoustic atmosphere, restrained tone for neighborhood spots.
- ttsInstructions: concise English voice-direction note (20-160 chars) describing warmth, pace, and atmosphere.`;
  } else if (item.subpack === 'G2') {
    schemaName = 'packG_radio_en';
    schema = G2_SCHEMA;
    systemPrompt = `You write a 4-turn English two-host walking podcast episode ("Star City Walk Radio") for a voxel-art Changsha walking game.
Hosts: marin = Lin Xi (bright, observant); cedar = Zhou Nan (warm, grounded). Alternate or pair both hosts across exactly 4 turns.
${COMMON_EN_RULES}
- routeTitleEn: 2-10 English words.
- title: 4-12 English words.
- summary: 12-32 English words.
- turns: exactly 4 items, total 135-190 English words across all 4 turns (each turn 22-60 words).
- Each turn includes a concise English ttsInstructions (20-160 chars).`;
  } else {
    schemaName = 'packG_narrative_en';
    schema = G3_SCHEMA;
    systemPrompt = `You write concise, literary English field-guide entries and photography tips for a voxel-art Changsha walking game.
${COMMON_EN_RULES}
Word-count targets (stay comfortably inside bounds):
- englishName: 1-10 words (natural English rendering of the real Changsha place name)
- tagline: 6-16 words (poetic one-line impression)
- culturalIntro: 35-65 words (restrained neighborhood/cultural atmosphere; never invent history for minor local spots)
- detail: 10-20 words (gentle walking prompt focusing on exterior streetscape/light)
- stamp: 2-4 words (evocative stamp title)
- stampNote: 8-16 words (short keepsake inscription)
- photoGuide.visualFocus: 7-16 words
- photoGuide.framing: 14-30 words (relative framing/composition only, no gates/coordinates)
- photoGuide.suggestedTime: day | sunset | night
- photoGuide.timeReason: 7-16 words`;
  }

  let userContent = `Input facts (JSON):\n${JSON.stringify(item.safeInput, null, 2)}`;
  if (repairFeedback) {
    userContent += `\n\nPrevious draft failed validation. Fix ALL issues strictly:\n${repairFeedback}`;
  }

  return {
    systemPrompt,
    userContent,
    schemaName,
    schema,
  };
}

function buildChatBody(item, { model = PACKG_DEFAULT_TEXT_MODEL, repairFeedback = null } = {}) {
  const { systemPrompt, userContent, schemaName, schema } = buildPromptForItem(item, repairFeedback);
  return {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: schemaName, strict: true, schema },
    },
  };
}

function selectItems(catalog, subpack = 'all') {
  if (!subpack || subpack === 'all') return catalog.items;
  if (catalog.bySubpack[subpack]) return catalog.bySubpack[subpack];
  throw new Error(`未知子包：${subpack}（可选 G1|G2|G3|all）`);
}

function printEstimate(catalog) {
  const est = estimatePackGCostUsd(catalog, { batch: true });
  console.log('=== 包 G：国际版全满配（离线成本估算） ===');
  console.log(`G1 英文导览补完：${catalog.counts.G1} 条（合并后全城 ${catalog.counts.mergedGuidesEnTotal} 条 = 402 景点 + 46 子站）`);
  console.log(`G2 英文漫步电台：${catalog.counts.G2} 集 / ${catalog.counts.G2Clips} 段（12 条路线 × 9 集 × 4 轮）`);
  console.log(`G3 英文全城图鉴：${catalog.counts.G3} 条（全量 pois.json 503 条）`);
  console.log(`文本模型：${est.textModel}（Batch 5折） | 语音模型：${est.ttsModel}（Ogg Opus）`);
  console.log('子包\t条目\t音频段\tBatch撰稿USD\tTTS USD\t小计USD\t预估Opus(MB)');
  for (const key of ['G1', 'G2', 'G3']) {
    const s = est.subpacks[key];
    console.log(`${key}\t${s.count}\t${s.clips}\t$${s.textUsd.toFixed(4)}\t$${s.ttsUsd.toFixed(4)}\t$${s.totalUsd.toFixed(4)}\t${s.opusMb.toFixed(2)}`);
  }
  console.log(`合计\t${est.total.count}\t${est.total.clips}\t$${est.total.textUsd.toFixed(4)}\t$${est.total.ttsUsd.toFixed(4)}\t$${est.total.totalUsd.toFixed(4)}\t${est.total.opusMb.toFixed(2)}`);
}

async function cmdSample(catalog, flags) {
  const config = await getApiConfig();
  const model = flags.model || PACKG_DEFAULT_TEXT_MODEL;
  const samples = [];
  for (const key of catalog.pilotKeys) {
    const item = catalog.byKey.get(key);
    let cached = await readValidScriptCache(item);
    if (!cached) {
      const body = buildChatBody(item, { model });
      const res = await withRetries(() => apiRequest(config, { route: '/chat/completions', method: 'POST', body }));
      const raw = res.choices?.[0]?.message?.content ?? '';
      const draft = JSON.parse(raw);
      const check = validatePackGDraft(item, draft);
      const costUsd = usageCostUsd(model, res.usage, false);
      await appendUsage({ cmd: 'sample', key: item.key, model, usage: res.usage, costUsd });
      if (!check.ok) {
        // 样本遇到一次校验边界直接定向修一次
        const feedback = check.errors.map((e) => `[${e.code}] ${e.field}: ${e.message}`).join('\n');
        const body2 = buildChatBody(item, { model, repairFeedback: feedback });
        const res2 = await withRetries(() => apiRequest(config, { route: '/chat/completions', method: 'POST', body: body2 }));
        const draft2 = JSON.parse(res2.choices?.[0]?.message?.content ?? '');
        const check2 = validatePackGDraft(item, draft2);
        await appendUsage({ cmd: 'sample-repair', key: item.key, model, usage: res2.usage, costUsd: usageCostUsd(model, res2.usage, false) });
        if (!check2.ok) throw new Error(`样本 ${key} 校验失败：${JSON.stringify(check2.errors)}`);
        cached = await writeScriptCache(item, draft2, { model, source: 'sample-repair' });
      } else {
        cached = await writeScriptCache(item, draft, { model, source: 'sample' });
      }
    }
    samples.push({ subpack: item.subpack, key: item.key, name: item.name ?? item.focusPoiName, draft: cached.draft });
  }
  console.log(JSON.stringify(samples, null, 2));
}

async function cmdBatchSubmit(catalog, flags) {
  const config = await getApiConfig();
  const model = flags.model || PACKG_DEFAULT_TEXT_MODEL;
  const subpack = flags.pack || 'all';
  const items = selectItems(catalog, subpack);
  const state = (await readJson(BATCH_STATE_FILE)) ?? { batches: [] };

  const activeKeys = new Set();
  for (const b of state.batches) {
    if (!['failed', 'expired', 'cancelled'].includes(b.status) && !b.collected) {
      for (const k of b.keys ?? []) activeKeys.add(k);
    }
  }

  const pending = [];
  for (const item of items) {
    if (activeKeys.has(item.key)) continue;
    if (await readValidScriptCache(item)) continue;
    pending.push(item);
  }
  if (!pending.length) {
    console.log('无待提交条目（均已有有效缓存或已在活动批次中）');
    return;
  }

  const CHUNK_SIZE = 200;
  const submitted = [];
  for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
    const chunk = pending.slice(i, i + CHUNK_SIZE);
    const lines = chunk.map((item) => JSON.stringify({
      custom_id: item.key,
      method: 'POST',
      url: '/v1/chat/completions',
      body: buildChatBody(item, { model }),
    }));
    const jsonl = `${lines.join('\n')}\n`;
    const localFile = path.join(BATCH_DIR, `batch-${Date.now()}-${i}.jsonl`);
    await atomicWrite(localFile, jsonl);

    const form = new FormData();
    form.append('purpose', 'batch');
    form.append('file', new Blob([jsonl], { type: 'application/jsonl' }), path.basename(localFile));
    const uploaded = await withRetries(() => apiRequest(config, { route: '/files', method: 'POST', form }));
    const batch = await withRetries(() => apiRequest(config, {
      route: '/batches',
      method: 'POST',
      body: {
        input_file_id: uploaded.id,
        endpoint: '/v1/chat/completions',
        completion_window: '24h',
        metadata: { pack: 'G', subpack, count: String(chunk.length) },
      },
    }));
    const entry = {
      id: batch.id,
      subpack,
      status: batch.status,
      inputFileId: uploaded.id,
      keys: chunk.map((c) => c.key),
      createdAt: new Date().toISOString(),
      collected: false,
    };
    state.batches.push(entry);
    submitted.push({ id: batch.id, count: chunk.length, status: batch.status });
    await atomicWriteJson(BATCH_STATE_FILE, state);
  }
  console.log(JSON.stringify({ submitted, totalPending: pending.length }, null, 2));
}

async function cmdBatchStatus() {
  const config = await getApiConfig();
  const state = (await readJson(BATCH_STATE_FILE)) ?? { batches: [] };
  const summary = [];
  for (const b of state.batches) {
    const live = await withRetries(() => apiRequest(config, { route: `/batches/${b.id}` }));
    b.status = live.status;
    b.outputFileId = live.output_file_id ?? b.outputFileId ?? null;
    b.errorFileId = live.error_file_id ?? b.errorFileId ?? null;
    b.counts = live.request_counts ?? null;
    summary.push({ id: b.id, subpack: b.subpack, status: b.status, counts: b.counts, collected: Boolean(b.collected) });
  }
  await atomicWriteJson(BATCH_STATE_FILE, state);
  console.log(JSON.stringify(summary, null, 2));
}

async function cmdBatchCollect(catalog) {
  const config = await getApiConfig();
  const state = (await readJson(BATCH_STATE_FILE)) ?? { batches: [] };
  let accepted = 0;
  let rejected = 0;

  for (const b of state.batches) {
    if (b.collected) continue;
    const live = await withRetries(() => apiRequest(config, { route: `/batches/${b.id}` }));
    b.status = live.status;
    b.outputFileId = live.output_file_id ?? null;
    if (live.status !== 'completed' || !live.output_file_id) {
      console.log(`批次 ${b.id} 状态为 ${live.status}，跳过拉取`);
      continue;
    }
    const text = await withRetries(() => apiRequest(config, { route: `/files/${live.output_file_id}/content`, text: true }));
    const rejectedRows = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      const item = catalog.byKey.get(row.custom_id);
      if (!item) continue;
      const body = row.response?.body;
      const raw = body?.choices?.[0]?.message?.content;
      if (!raw) {
        rejected += 1;
        rejectedRows.push({ key: item.key, reason: 'empty-response', error: row.error ?? null });
        continue;
      }
      let draft;
      try { draft = JSON.parse(raw); } catch (e) {
        rejected += 1;
        rejectedRows.push({ key: item.key, reason: 'invalid-json', error: String(e) });
        continue;
      }
      const check = validatePackGDraft(item, draft);
      const model = body.model || PACKG_DEFAULT_TEXT_MODEL;
      await appendUsage({ cmd: 'batch-collect', batchId: b.id, key: item.key, model, usage: body.usage, costUsd: usageCostUsd(model, body.usage, true) });
      if (!check.ok) {
        rejected += 1;
        rejectedRows.push({ key: item.key, errors: check.errors });
        continue;
      }
      await writeScriptCache(item, draft, { model, batchId: b.id, source: 'batch' });
      accepted += 1;
    }
    await appendRejected(rejectedRows);
    b.collected = true;
    await atomicWriteJson(BATCH_STATE_FILE, state);
  }
  console.log(`Batch 拉取完成：通过 ${accepted} 条，待修复 ${rejected} 条`);
}

async function cmdRepair(catalog, flags) {
  const config = await getApiConfig();
  const model = flags.model || PACKG_DEFAULT_TEXT_MODEL;
  const items = selectItems(catalog, flags.pack || 'all');
  const missing = [];
  for (const item of items) {
    if (!(await readValidScriptCache(item))) missing.push(item);
  }
  if (!missing.length) {
    console.log('没有需要定向修复的条目');
    return;
  }
  console.log(`待定向修复 ${missing.length} 条`);
  let fixed = 0;
  for (const item of missing) {
    let feedback = 'Ensure all fields strictly match English word-count limits and factual contract rules.';
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const body = buildChatBody(item, { model, repairFeedback: feedback });
      const res = await withRetries(() => apiRequest(config, { route: '/chat/completions', method: 'POST', body }));
      const raw = res.choices?.[0]?.message?.content ?? '';
      let draft;
      try { draft = JSON.parse(raw); } catch { draft = null; }
      await appendUsage({ cmd: 'repair', key: item.key, attempt, model, usage: res.usage, costUsd: usageCostUsd(model, res.usage, false) });
      const check = validatePackGDraft(item, draft);
      if (check.ok) {
        await writeScriptCache(item, draft, { model, source: 'repair' });
        fixed += 1;
        console.log(`已修复 [${fixed}/${missing.length}] ${item.key}`);
        break;
      }
      feedback = check.errors.map((e) => `[${e.code}] ${e.field}: ${e.message}`).join('\n');
      if (attempt === 3) {
        throw new Error(`条目 ${item.key} 3 次定向修复仍失败：\n${feedback}`);
      }
    }
  }
  console.log(`定向修复全部完成：${fixed}/${missing.length}`);
}

async function synthesizeOgg(config, { text, voice, instructions, ttsModel }) {
  const body = {
    model: ttsModel,
    voice,
    input: text,
    response_format: 'opus',
    ...(instructions ? { instructions } : {}),
  };
  let response;
  try {
    response = await fetch(`${config.baseUrl}/audio/speech`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new Error(redact(error?.message ?? error));
  }
  if (!response.ok) {
    const errText = await response.text();
    throw new HttpError(response.status, redact(`TTS HTTP ${response.status}: ${errText.slice(0, 300)}`));
  }
  return Buffer.from(await response.arrayBuffer());
}

async function buildTtsJobs(catalog) {
  const jobs = [];
  let missingScripts = 0;

  for (const item of catalog.bySubpack.G1) {
    const cached = await readValidScriptCache(item);
    if (!cached) { missingScripts += 1; continue; }
    jobs.push({
      id: item.key,
      subpack: 'G1',
      audioPath: item.audioPath,
      voice: item.voice,
      text: cached.draft.transcript,
      instructions: cached.draft.ttsInstructions,
    });
  }

  for (const item of catalog.bySubpack.G2) {
    const cached = await readValidScriptCache(item);
    if (!cached) { missingScripts += 1; continue; }
    cached.draft.turns.forEach((turn, idx) => {
      const clipNo = String(idx + 1).padStart(2, '0');
      jobs.push({
        id: `${item.key}:${clipNo}`,
        subpack: 'G2',
        audioPath: `assets/audio/radio-en/${item.routeId}/${item.episodeCode}-${clipNo}.ogg`,
        voice: turn.voice,
        text: turn.text,
        instructions: turn.ttsInstructions,
      });
    });
  }
  return { jobs, missingScripts };
}

async function mergeManifests(catalog, { ttsModel = PACKG_DEFAULT_TTS_MODEL } = {}) {
  const now = new Date().toISOString();

  // 1) 原子合并 data/audio-guides-en.json（保留已有 166 条 + 合并 G1 282 条 = 448 条）
  const existingEn = (await readJson(EN_GUIDES_MANIFEST)) ?? {
    schemaVersion: 1,
    contentScope: PACKA_CONTENT_SCOPE,
    factualSource: PACKA_FACTUAL_SOURCE,
    promptVersion: PACKG_PROMPT_VERSION,
    lang: 'en',
    audioFormat: 'ogg-opus',
    ttsModel,
    aliases: AUDIO_GUIDE_ALIASES,
    byId: {},
    stopsById: {},
  };
  const mergedById = { ...(existingEn.byId ?? {}) };
  let g1Ready = 0;
  for (const item of catalog.bySubpack.G1) {
    const cached = await readValidScriptCache(item);
    const fullPath = path.join(ROOT, ...item.audioPath.split('/'));
    if (!cached || !fs.existsSync(fullPath)) continue;
    const buf = await readFile(fullPath);
    const words = countEnglishWords(cached.draft.transcript);
    mergedById[item.sourceId] = {
      id: item.sourceId,
      name: item.name,
      category: item.category ?? null,
      grade: item.grade ?? null,
      districts: item.districts ?? [],
      sourceKind: item.sourceKind ?? 'poi',
      language: 'en',
      chapters: {
        en: {
          key: item.key,
          chapter: 'en',
          audioPath: item.audioPath,
          voice: item.voice,
          transcript: cached.draft.transcript,
          ttsInstructions: cached.draft.ttsInstructions,
          wordCount: words,
          estimatedDurationSeconds: Number((words / 2.5).toFixed(1)),
          sizeBytes: buf.length,
          sha256: sha256Hex(buf),
        },
      },
    };
    g1Ready += 1;
  }
  const poisWithAudio = Object.keys(mergedById).length;
  const stopsWithAudio = Object.keys(existingEn.stopsById ?? {}).length;
  const mergedGuidesEn = {
    ...existingEn,
    updatedAt: now,
    counts: {
      catalogTotal: poisWithAudio + stopsWithAudio,
      readyAudioTotal: poisWithAudio + stopsWithAudio,
      poisWithAudio,
      stopsWithAudio,
    },
    byId: mergedById,
  };
  await atomicWriteJson(EN_GUIDES_MANIFEST, mergedGuidesEn);

  // 2) 原子写出 data/walk-stories-en.json
  const routesOut = [];
  let readyEpisodes = 0;
  let readyClips = 0;
  for (const route of PACKC_RADIO_ROUTES) {
    const episodes = [];
    let routeTitleEn = route.title;
    for (const plan of route.episodePlans) {
      const key = `radio-en:${route.routeId}:${plan.episodeCode}`;
      const item = catalog.byKey.get(key);
      const cached = await readValidScriptCache(item);
      if (!cached) continue;
      routeTitleEn = cached.draft.routeTitleEn || routeTitleEn;
      const clips = [];
      let allClipsExist = true;
      for (let idx = 0; idx < cached.draft.turns.length; idx += 1) {
        const turn = cached.draft.turns[idx];
        const clipNo = String(idx + 1).padStart(2, '0');
        const audioPath = `assets/audio/radio-en/${route.routeId}/${plan.episodeCode}-${clipNo}.ogg`;
        const fullPath = path.join(ROOT, ...audioPath.split('/'));
        if (!fs.existsSync(fullPath)) { allClipsExist = false; break; }
        const buf = await readFile(fullPath);
        const words = countEnglishWords(turn.text);
        clips.push({
          speaker: PACKG_HOSTS_EN[turn.voice].speaker,
          voice: turn.voice,
          text: turn.text,
          ttsInstructions: turn.ttsInstructions,
          audioPath,
          wordCount: words,
          estimatedDurationSeconds: Number((words / 2.5).toFixed(1)),
          sizeBytes: buf.length,
          sha256: sha256Hex(buf),
        });
      }
      if (!allClipsExist) continue;
      readyEpisodes += 1;
      readyClips += clips.length;
      episodes.push({
        key,
        episodeNumber: plan.episodeNumber,
        episodeCode: plan.episodeCode,
        focusPoiId: plan.focusPoiId,
        focusPoiName: item.focusPoiName,
        timeMood: plan.timeMood,
        title: cached.draft.title,
        summary: cached.draft.summary,
        clips,
      });
    }
    if (episodes.length) {
      routesOut.push({
        routeId: route.routeId,
        title: routeTitleEn,
        titleZh: route.title,
        subtitle: route.subtitle,
        theme: route.theme,
        mood: route.mood,
        scenicAreaId: route.scenicAreaId,
        poiIds: [...route.poiIds],
        episodes,
      });
    }
  }
  const radioEnDoc = {
    schemaVersion: PACKC_SCHEMA_VERSION,
    contentScope: PACKC_CONTENT_SCOPE,
    factualSource: PACKC_FACTUAL_SOURCE,
    promptVersion: PACKG_PROMPT_VERSION,
    lang: 'en',
    audioFormat: 'ogg-opus',
    playbackMode: 'two-host-podcast',
    hosts: PACKG_HOSTS_EN,
    ttsModel,
    updatedAt: now,
    counts: {
      routesTotal: PACKC_RADIO_ROUTES.length,
      episodesCatalogTotal: catalog.counts.G2,
      readyEpisodesTotal: readyEpisodes,
      readyClipsTotal: readyClips,
    },
    routes: routesOut,
  };
  await atomicWriteJson(EN_RADIO_MANIFEST, radioEnDoc);

  // 3) 原子写出 data/poi-narratives-en.json
  const narrById = {};
  let readyNarr = 0;
  for (const item of catalog.bySubpack.G3) {
    const cached = await readValidScriptCache(item);
    if (!cached) continue;
    narrById[item.sourceId] = {
      id: item.sourceId,
      name: item.name,
      englishName: cached.draft.englishName,
      tagline: cached.draft.tagline,
      culturalIntro: cached.draft.culturalIntro,
      detail: cached.draft.detail,
      stamp: cached.draft.stamp,
      stampNote: cached.draft.stampNote,
      photoGuide: cached.draft.photoGuide,
      sourceHash: item.sourceHash,
    };
    readyNarr += 1;
  }
  const narrEnDoc = {
    schemaVersion: NARRATIVE_SCHEMA_VERSION,
    contentScope: NARRATIVE_CONTENT_SCOPE,
    factualSource: NARRATIVE_FACTUAL_SOURCE,
    promptVersion: PACKG_PROMPT_VERSION,
    lang: 'en',
    updatedAt: now,
    counts: {
      catalogTotal: catalog.counts.G3,
      readyTotal: readyNarr,
    },
    byId: narrById,
  };
  await atomicWriteJson(EN_NARRATIVES_MANIFEST, narrEnDoc);

  console.log(`已原子合并 data/audio-guides-en.json：${poisWithAudio} 景点 + ${stopsWithAudio} 子站 = ${poisWithAudio + stopsWithAudio} 条（本次 G1 新增 ${g1Ready} 条）`);
  console.log(`已原子写出 data/walk-stories-en.json：${readyEpisodes}/${catalog.counts.G2} 集，${readyClips}/${catalog.counts.G2Clips} 段`);
  console.log(`已原子写出 data/poi-narratives-en.json：${readyNarr}/${catalog.counts.G3} 条`);
}

async function cmdTtsRun(catalog, flags) {
  const config = await getApiConfig();
  const ttsModel = flags.ttsModel || PACKG_DEFAULT_TTS_MODEL;
  const concurrency = Math.max(1, Math.min(10, Number(flags.concurrency) || 5));
  const { jobs, missingScripts } = await buildTtsJobs(catalog);
  const meta = (await readJson(AUDIO_META_FILE)) ?? {};

  const pending = [];
  let skipped = 0;
  for (const job of jobs) {
    const fullPath = path.join(ROOT, ...job.audioPath.split('/'));
    const textHash = sha256Hex(`${ttsModel}|${job.voice}|${job.text}|${job.instructions ?? ''}`);
    const saved = meta[job.id];
    if (saved && saved.textHash === textHash && fs.existsSync(fullPath)) {
      const sha = sha256Hex(await readFile(fullPath));
      if (sha === saved.fileSha256) {
        skipped += 1;
        continue;
      }
    }
    pending.push({ ...job, fullPath, textHash });
  }

  console.log(`TTS 目标 ${jobs.length} 段 | 跳过有效缓存 ${skipped} 段 | 缺稿件 ${missingScripts} | 待合成 ${pending.length} 段`);
  let done = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < pending.length) {
      const idx = cursor;
      cursor += 1;
      const job = pending[idx];
      const buf = await withRetries(() => synthesizeOgg(config, {
        text: job.text,
        voice: job.voice,
        instructions: job.instructions,
        ttsModel,
      }));
      await atomicWrite(job.fullPath, buf);
      meta[job.id] = { textHash: job.textHash, fileSha256: sha256Hex(buf), sizeBytes: buf.length };
      done += 1;
      const words = countEnglishWords(job.text);
      await appendUsage({
        cmd: 'tts-run',
        id: job.id,
        model: ttsModel,
        chars: job.text.length,
        costUsd: estimateTtsCostUsd({ ttsModel, characters: job.text.length, minutes: words / 150 }),
      });
      if (done % 10 === 0 || done === pending.length) {
        await atomicWriteJson(AUDIO_META_FILE, meta);
      }
      console.log(`已合成：${job.id} (${(buf.length / 1024).toFixed(1)} KB) [${done}/${pending.length}]`);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length || 1) }, () => worker()));
  await atomicWriteJson(AUDIO_META_FILE, meta);
  await mergeManifests(catalog, { ttsModel });
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const cmd = args[0] || '--help';
  const flags = {};
  for (let i = 1; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) { flags[k] = next; i += 1; }
      else flags[k] = true;
    }
  }
  return { cmd, flags };
}

async function main() {
  const { cmd, flags } = parseArgs(process.argv);
  const catalog = loadPackGCatalog(ROOT);
  if (cmd === '--estimate' || cmd === 'estimate') return printEstimate(catalog);
  if (cmd === 'sample') return cmdSample(catalog, flags);
  if (cmd === 'batch-submit') return cmdBatchSubmit(catalog, flags);
  if (cmd === 'batch-status') return cmdBatchStatus();
  if (cmd === 'batch-collect') return cmdBatchCollect(catalog);
  if (cmd === 'repair') return cmdRepair(catalog, flags);
  if (cmd === 'tts-run') return cmdTtsRun(catalog, flags);
  if (cmd === 'merge-manifest') return mergeManifests(catalog);
  console.log('用法：node scripts/generate-packG-intl.mjs <estimate|sample|batch-submit|batch-status|batch-collect|repair|tts-run|merge-manifest>');
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  main().catch((err) => {
    console.error(redact(err?.stack ?? err));
    process.exitCode = 1;
  });
}
