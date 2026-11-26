import fs from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { backendFlag, generateViaMagpie, resolveModelSpec } from './generate-poi-visuals.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG_FILE = path.join(ROOT, 'scripts', 'lib', 'texture-catalog.json');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'textures');
const PILOT_DIR = path.join(CACHE_DIR, 'pilot');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const IMAGE_PRICE = { high: 0.15, medium: 0.045 };
const TOKEN_PRICE = { input: 5 / 1_000_000, output: 30 / 1_000_000 };
const activeSecrets = [];

function redact(value) {
  let text = String(value ?? '');
  for (const secret of activeSecrets) if (secret) text = text.split(secret).join('[REDACTED]');
  return text.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
}

function parseFlags(argv) {
  const flags = {};
  let positional = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      if (positional) throw new Error(`无法识别参数：${arg}`);
      positional = arg;
      continue;
    }
    const equal = arg.indexOf('=');
    const key = arg.slice(2, equal < 0 ? undefined : equal);
    if (equal >= 0) flags[key] = arg.slice(equal + 1);
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) flags[key] = argv[++i];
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
  await writeFile(temporary, content);
  await rename(temporary, file);
}

async function atomicWriteJson(file, value) {
  await atomicWrite(file, `${JSON.stringify(value, null, 2)}\n`);
}

const catalog = await readJson(CATALOG_FILE);
if (!catalog) throw new Error(`缺少资产清册：${CATALOG_FILE}`);
const allSlots = [...catalog.facades, ...catalog.surfaces, ...(catalog.nightFacades ?? [])];
const slotByKey = new Map(allSlots.map((slot) => [slot.slotKey, slot]));
const slotKind = (slot) => slot.slotKey.startsWith('facade/') ? 'facades' : slot.slotKey.startsWith('night/') ? 'night' : 'surfaces';
const safeSlot = (slotKey) => slotKey.replace(/[^A-Za-z0-9._-]/g, '-');
const safeModel = (model) => model.replace(/[^A-Za-z0-9._-]/g, '-');
const promptHash = (prompt) => createHash('sha256').update(prompt).digest('hex');

function positiveInteger(value, fallback, label) {
  const number = value == null ? fallback : Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(`${label} 必须是正整数`);
  return number;
}

function qualityFlag(flags) {
  const quality = flags.quality ?? 'high';
  if (!['high', 'medium'].includes(quality)) throw new Error('--quality 仅支持 high 或 medium');
  return quality;
}

function slotsForTier(tier = 'recommended') {
  if (!['base', 'recommended', 'top'].includes(tier)) throw new Error('--tier 仅支持 base、recommended 或 top');
  const maximum = { base: 1, recommended: 2, top: 3 }[tier];
  return allSlots.filter((slot) => slot.tier <= maximum);
}

function effectivePrompt(slot, hint = '') {
  let base = slot.prompt;
  if (slot.slotKey.startsWith('facade/') && (slot.zone === 0 || slot.zone === 1) && !base.includes('EXACTLY ONE single')) {
    const scope = slot.zone === 0
      ? 'Close-up orthographic front elevation of EXACTLY ONE single ground-floor architectural bay (1 story tall by 1 bay wide, ~3.8m x 3.8m wall tile, NEVER multiple stories or a whole multi-floor building; one clear ground opening/shopfront/door centered inside the square wall module): '
      : 'Close-up orthographic front elevation of EXACTLY ONE single upper-floor architectural bay (1 story tall by 1 bay wide, ~3.5m x 3.2m wall tile, NEVER multiple stories, NEVER a multi-floor apartment grid; one clear centered window/balcony opening occupying roughly the middle half of the square tile): ';
    base = scope + base;
  }
  return `${base}${hint}`;
}

function candidatePrompt(slot, candidateIndex) {
  const hints = slot.candidateHints ?? [];
  const hint = hints.length ? `\nComposition variation: ${hints[candidateIndex % hints.length]}` : '';
  return effectivePrompt(slot, hint);
}

function modelSpecFor(flags, backend, fallbackModel = 'gpt-image-2.6-sunburst') {
  const model = flags.model ?? (backend === 'magpie' ? 'gpt-image-2' : fallbackModel);
  return resolveModelSpec(model, { backend, cacheModel: flags['cache-model'] ?? null });
}

function slotRangeIndex(slot) {
  if (slotKind(slot) === 'facades') return slot.tileIndex;
  if (slotKind(slot) === 'night') return 96 + slot.nightIndex;
  return 108 + catalog.surfaces.indexOf(slot);
}

function parseSlotRange(value) {
  if (value == null) return null;
  const match = String(value).match(/^(\d+)-(\d+)$/);
  if (!match) throw new Error('--slot-range 必须使用 start-end，例如 48-95');
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (start > end || end >= allSlots.length) throw new Error(`--slot-range 必须位于 0-${allSlots.length - 1} 且 start <= end`);
  return { start, end };
}

async function cacheState(slot, candidate, spec, quality) {
  const prompt = candidatePrompt(slot, candidate - 1);
  const hash = promptHash(prompt);
  const file = path.join(CACHE_DIR, 'raw', spec.cacheDirName, `${safeSlot(slot.slotKey)}-c${candidate}.png`);
  const previous = await readJson(`${file}.meta.json`);
  const cached = fs.existsSync(file) && previous?.promptHash === hash
    && previous?.model === spec.cacheModel && previous?.quality === quality;
  return { file, prompt, hash, previous, state: cached ? 'cached' : fs.existsSync(file) ? 'stale' : 'missing' };
}

function costFor(backend, usage) {
  return backend === 'magpie' ? 0 : exactUsageCost(usage);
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

async function getBackendConfig(flags) {
  const backend = backendFlag(flags);
  if (backend === 'magpie') return { backend };
  return { backend, ...(await getApiConfig()) };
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

function exactUsageCost(usage) {
  const details = usage?.input_tokens_details;
  const textIn = Number(details?.text_tokens ?? usage?.input_tokens ?? 0);
  const imageIn = Number(details?.image_tokens ?? 0);
  const outputTokens = Number(usage?.output_tokens ?? 0);
  return (textIn * TOKEN_PRICE.input) + (imageIn * (8 / 1_000_000)) + (outputTokens * TOKEN_PRICE.output);
}

async function requestImage(config, { model, prompt, quality }) {
  if (config.backend === 'magpie') {
    return generateViaMagpie({ model, prompt, quality, size: '1024x1024', background: 'opaque' });
  }
  const response = await fetchWithRetry(`${config.baseUrl}/images/generations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt, size: '1024x1024', quality, output_format: 'png', background: 'opaque' }),
  });
  const body = await response.json();
  const item = body?.data?.[0];
  let bytes;
  if (item?.b64_json) bytes = Buffer.from(item.b64_json, 'base64');
  else if (item?.url) {
    const imageResponse = await fetchWithRetry(item.url, { method: 'GET' });
    bytes = Buffer.from(await imageResponse.arrayBuffer());
  } else throw new Error('生图响应缺少 data[0].b64_json 或 data[0].url');
  if (!bytes.length) throw new Error('生图响应为空');
  return { bytes, usage: body?.usage ?? {}, revisedPrompt: item?.revised_prompt ?? null };
}

async function appendUsage(row) {
  await mkdir(CACHE_DIR, { recursive: true });
  await appendFile(USAGE_FILE, `${JSON.stringify({ ts: new Date().toISOString(), ...row })}\n`, 'utf8');
}

async function estimateCommand(flags) {
  const backend = backendFlag(flags);
  const quality = qualityFlag(flags);
  const candidates = positiveInteger(flags.candidates, 2, '--candidates');
  const selectedTier = flags.tier ?? 'recommended';
  const selected = selectedRunSlots(flags);
  const spec = modelSpecFor(flags, backend);
  console.log(`当前档位：${selectedTier}；质量：${quality}；后端：${backend}；模型：${spec.providerModel}；每槽抽卡：${candidates}`);
  console.log('档位\t立面槽\t表面槽\t总槽位\t生图张数\t实时预估USD\tBatch预估USD');
  for (const tier of ['base', 'recommended', 'top']) {
    const slots = slotsForTier(tier).filter((slot) => slotKind(slot) !== 'night');
    const facades = slots.filter((slot) => slotKind(slot) === 'facades').length;
    const surfaces = slots.length - facades;
    const count = slots.length * candidates;
    const realtime = count * IMAGE_PRICE[quality];
    console.log(`${tier}\t${facades}\t${surfaces}\t${slots.length}\t${count}\t$${realtime.toFixed(2)}\t$${(realtime / 2).toFixed(2)}`);
  }
  const selectedNight = selected.filter((slot) => slotKind(slot) === 'night').length;
  console.log(`选中 ${selected.length} 槽（含夜景参考 ${selectedNight}）；OpenAI 参考单价 high $0.15/张、medium $0.045/张，Batch 5 折；Magpie costUsd=0。`);
  for (const [label, slots] of [
    ['包5新增立面', catalog.facades.filter((slot) => slot.tileIndex >= 48)],
    ['夜景参考', catalog.nightFacades ?? []],
  ]) {
    const states = { cached: 0, stale: 0, missing: 0 };
    for (const slot of slots) for (let candidate = 1; candidate <= candidates; candidate += 1) {
      const status = await cacheState(slot, candidate, spec, quality);
      states[status.state] += 1;
    }
    const selectedCount = slots.filter((slot) => selected.includes(slot)).length;
    console.log(`${label}：清册 ${slots.length} 槽，本次选中 ${selectedCount} 槽；候选缓存 ${states.cached}，待更新 ${states.stale}，缺失 ${states.missing}${flags['only-missing'] ? '；--only-missing 仅执行缺失/待更新项' : ''}。`);
  }
}

async function pilotCommand(flags) {
  const backend = backendFlag(flags);
  const quality = qualityFlag(flags);
  const defaultModels = backend === 'magpie' ? 'gpt-image-2' : 'gpt-image-2.6-sunburst,gpt-image-2';
  const models = String(flags.models ?? defaultModels).split(',').map((value) => value.trim()).filter(Boolean);
  if (!models.length) throw new Error('--models 至少指定一个模型');
  const config = await getBackendConfig(flags);
  const records = [];
  for (const model of models) for (const slotKey of catalog.pilotSlots) {
    const slot = slotByKey.get(slotKey);
    if (!slot) throw new Error(`试跑槽位不存在：${slotKey}`);
    const spec = resolveModelSpec(model, { backend, cacheModel: flags['cache-model'] ?? null });
    const prompt = effectivePrompt(slot);
    const hash = promptHash(prompt);
    const file = path.join(PILOT_DIR, 'raw', spec.cacheDirName, `${safeSlot(slotKey)}.png`);
    const metaFile = `${file}.meta.json`;
    const previous = await readJson(metaFile);
    let usage = previous?.usage ?? {};
    let costUsd = previous?.costUsd ?? costFor(backend, usage);
    if (!flags.force && fs.existsSync(file) && previous?.promptHash === hash && previous?.model === spec.cacheModel && previous?.quality === quality) {
      console.log(`跳过已缓存试跑：${spec.cacheModel} ${slotKey}`);
    } else {
      const result = await requestImage(config, { model: spec.providerModel, prompt, quality });
      usage = result.usage;
      costUsd = costFor(backend, usage);
      await atomicWrite(file, result.bytes);
      await atomicWriteJson(metaFile, {
        slotKey, model: spec.cacheModel, providerModel: spec.providerModel, backend, quality, promptHash: hash, usage, costUsd,
        size: '1024x1024', outputFormat: 'png', generatedAt: new Date().toISOString(),
      });
      console.log(`已生成：${spec.cacheModel} ${slotKey}；$${costUsd.toFixed(6)}`);
    }
    records.push({ slotKey, model: spec.cacheModel, providerModel: spec.providerModel, backend, quality, file: path.relative(ROOT, file), usage, costUsd });
  }
  const byModel = {};
  for (const model of models) {
    const spec = resolveModelSpec(model, { backend, cacheModel: flags['cache-model'] ?? null });
    const modelRows = records.filter((row) => row.model === spec.cacheModel);
    const modelAvg = modelRows.length ? modelRows.reduce((sum, row) => sum + row.costUsd, 0) / modelRows.length : 0;
    byModel[spec.cacheModel] = {
      count: modelRows.length,
      averageImageUsd: modelAvg,
      projections: [60, 120, 180].map((count) => ({ images: count, realtimeUsd: modelAvg * count, batchUsd: modelAvg * count / 2 })),
    };
  }
  const average = records.length ? records.reduce((sum, row) => sum + row.costUsd, 0) / records.length : 0;
  const projections = [60, 120, 180].map((count) => ({ images: count, realtimeUsd: average * count, batchUsd: average * count / 2 }));
  await atomicWriteJson(path.join(PILOT_DIR, 'pilot-cost-report.json'), {
    generatedAt: new Date().toISOString(), backend, tokenPricePerMillionUsd: { textInput: 5, imageInput: 8, output: 30 },
    records, byModel, averageImageUsd: average, projections,
  });
  for (const [model, summary] of Object.entries(byModel)) {
    console.log(`试跑核算 [${model}]：${summary.count} 张，均价 $${summary.averageImageUsd.toFixed(6)}；60/120/180 张实时 $${summary.projections.map((p) => p.realtimeUsd.toFixed(2)).join(' / $')}`);
  }
}

function selectedRunSlots(flags) {
  const kind = flags.kind ?? 'all';
  if (!['facades', 'surfaces', 'night', 'all'].includes(kind)) throw new Error('--kind 仅支持 facades、surfaces、night 或 all');
  const range = parseSlotRange(flags['slot-range']);
  const inRange = (slot) => !range || (slotRangeIndex(slot) >= range.start && slotRangeIndex(slot) <= range.end);
  if (flags.slots) {
    const keys = String(flags.slots).split(',').map((value) => value.trim()).filter(Boolean);
    return keys.map((key) => {
      const slot = slotByKey.get(key);
      if (!slot || (kind !== 'all' && slotKind(slot) !== kind)) throw new Error(`未知槽位或不属于 --kind ${kind}：${key}`);
      if (!inRange(slot)) throw new Error(`槽位不在 --slot-range 内：${key}`);
      return slot;
    });
  }
  return slotsForTier(flags.tier ?? 'recommended').filter((slot) => (kind === 'all' || slotKind(slot) === kind) && inRange(slot));
}

async function runCommand(flags) {
  const backend = backendFlag(flags);
  const spec = modelSpecFor(flags, backend);
  const quality = qualityFlag(flags);
  const candidates = positiveInteger(flags.candidates, 2, '--candidates');
  const concurrency = positiveInteger(flags.concurrency, 3, '--concurrency');
  const slots = selectedRunSlots(flags);
  if (!slots.length) throw new Error('筛选结果为空（提示：新增 48-95 槽与夜景槽属于 --tier top，请显式传入 --tier top）');
  let tasks = slots.flatMap((slot) => Array.from({ length: candidates }, (_, index) => ({ slot, candidate: index + 1 })));
  if (flags['only-missing']) {
    const pending = [];
    for (const task of tasks) {
      const status = await cacheState(task.slot, task.candidate, spec, quality);
      if (status.state !== 'cached') pending.push(task);
    }
    tasks = pending;
  }
  if (!tasks.length) {
    console.log('所选槽位均已命中缓存，无需生图；未读取凭据或发起网络请求。');
    return;
  }
  const config = await getBackendConfig(flags);
  let cursor = 0;
  let completed = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const task = tasks[cursor++];
      const status = await cacheState(task.slot, task.candidate, spec, quality);
      const { file, prompt, hash, previous } = status;
      if (!flags.force && status.state === 'cached') {
        completed += 1;
        console.log(`[${completed}/${tasks.length}] 跳过 ${task.slot.slotKey} c${task.candidate}`);
        continue;
      }
      const result = await requestImage(config, { model: spec.providerModel, prompt, quality });
      const costUsd = costFor(backend, result.usage);
      await atomicWrite(file, result.bytes);
      await atomicWriteJson(file + '.meta.json', {
        slotKey: task.slot.slotKey, candidate: task.candidate, model: spec.cacheModel, providerModel: spec.providerModel, backend,
        quality, promptHash: hash, prompt, usage: result.usage, costUsd, size: '1024x1024', outputFormat: 'png', generatedAt: new Date().toISOString(),
      });
      await appendUsage({
        cmd: 'run', backend, slotKey: task.slot.slotKey, candidate: task.candidate, model: spec.cacheModel,
        providerModel: spec.providerModel, quality, promptHash: hash, inputTokens: Number(result.usage?.input_tokens ?? 0),
        outputTokens: Number(result.usage?.output_tokens ?? 0), costUsd,
      });
      completed += 1;
      console.log(`[${completed}/${tasks.length}] ${task.slot.slotKey} c${task.candidate}；$${costUsd.toFixed(6)}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  console.log(`批量生图完成（backend=${backend}，providerModel=${spec.providerModel}，cache=${spec.cacheDirName}）：${completed}/${tasks.length} 张可用原图。`);
}

async function main() {
  const { positional, flags } = parseFlags(process.argv.slice(2));
  const command = flags.estimate ? 'estimate' : flags.pilot ? 'pilot' : positional;
  if (command === 'estimate') await estimateCommand(flags);
  else if (command === 'pilot') await pilotCommand(flags);
  else if (command === 'run') await runCommand(flags);
  else throw new Error('用法：--estimate [--backend openai|magpie] [--kind facades|surfaces|night|all] [--slot-range 48-95]；--pilot [--models a,b] [--backend openai|magpie]；run [--tier recommended|--slots a,b] [--only-missing] [--kind facades|surfaces|night|all] [--slot-range 48-95] [--backend openai|magpie]');
}

main().catch((error) => {
  console.error(redact(error?.stack ?? error));
  process.exitCode = 1;
});
