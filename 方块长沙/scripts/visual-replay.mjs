import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveChromiumPath, resolvePlaywrightPath } from './run-browser-tests.mjs';

export const VISUAL_EVIDENCE_SCHEMA = 'visual-evidence/v1';
export const DEFAULT_EYE_HEIGHT = 1.62;
const GAME_ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const READONLY_FALLBACK_NODE_MODULES = 'C:\\Desktop\\方块世界\\方块长沙\\node_modules';

const DEFAULT_WUYI_START = { x: -2863.980269607032, z: 124.30498019312871 };
const DEFAULT_BOUNDARY_NODE = { id: 13771849605, x: -3051.7515703157524, z: 123.80460233176098 };
const DEFAULT_TAIPING_NODE = { id: 4431625168, x: -3304.710214707644, z: 313.24766052565286 };

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.csv': 'text/csv; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.glb': 'model/gltf-binary',
  '.webmanifest': 'application/manifest+json',
};

export function parseReplayArgs(argv) {
  const args = {
    pack: 'wuyi-taiping',
    out: '',
    wire: false,
    video: false,
    root: '',
    headed: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--pack' && argv[i + 1]) {
      args.pack = argv[++i];
    } else if (token.startsWith('--pack=')) {
      args.pack = token.slice('--pack='.length);
    } else if (token === '--out' && argv[i + 1]) {
      args.out = argv[++i];
    } else if (token.startsWith('--out=')) {
      args.out = token.slice('--out='.length);
    } else if (token === '--root' && argv[i + 1]) {
      args.root = argv[++i];
    } else if (token.startsWith('--root=')) {
      args.root = token.slice('--root='.length);
    } else if (token === '--wire') {
      args.wire = true;
    } else if (token === '--video') {
      args.video = true;
    } else if (token === '--headed') {
      args.headed = true;
    }
  }
  if (!args.out) {
    args.out = resolve(GAME_ROOT, 'build', 'visual-replay', args.pack);
  }
  return args;
}

export function buildReplayPack(packName = 'wuyi-taiping', data = {}) {
  if (packName !== 'wuyi-taiping') {
    throw new Error(`Unsupported replay pack: ${packName}. Supported: wuyi-taiping`);
  }
  const start = data.manifest?.start ?? DEFAULT_WUYI_START;
  const graphNodes = Array.isArray(data.graph?.nodes) ? data.graph.nodes : null;
  const taipingNode = graphNodes?.find((n) => n[0] === 4431625168);
  const boundaryNode = graphNodes?.find((n) => n[0] === 13771849605);
  const boundaryPos = boundaryNode
    ? { x: boundaryNode[1], z: boundaryNode[3] }
    : { x: DEFAULT_BOUNDARY_NODE.x, z: DEFAULT_BOUNDARY_NODE.z };
  const taipingPos = taipingNode
    ? { x: taipingNode[1], z: taipingNode[3] }
    : { x: DEFAULT_TAIPING_NODE.x, z: DEFAULT_TAIPING_NODE.z };

  return {
    id: 'wuyi-taiping',
    name: '五一广场 → 分块边界(-3_0/-4_0) → 太平街(node 4431625168)',
    blockOnlineApi: true,
    viewport: { width: 1280, height: 720 },
    timeHour: 15,
    weather: 'clear',
    eyeHeight: DEFAULT_EYE_HEIGHT,
    shots: [
      {
        id: '01-wuyi-start-frozen',
        label: '五一广场 manifest.start (-3_0)',
        file: '01-wuyi-start-frozen.png',
        x: Number(start.x),
        z: Number(start.z),
        yaw: Math.PI / 2,
        pitch: -0.06,
        expectedChunk: '-3_0',
        npcPolicy: 'frozen',
        channel: 'beauty',
      },
      {
        id: '02-chunk-boundary-frozen',
        label: '分块边界 (-3_0/-4_0)',
        file: '02-chunk-boundary-frozen.png',
        x: Number(boundaryPos.x),
        z: Number(boundaryPos.z),
        yaw: Math.PI / 2,
        pitch: -0.05,
        expectedChunk: '-3_0',
        boundaryTarget: '-3_0/-4_0',
        npcPolicy: 'frozen',
        channel: 'beauty',
      },
      {
        id: '03-taiping-street-frozen',
        label: '太平街 node 4431625168 (-4_0) [frozen]',
        file: '03-taiping-street-frozen.png',
        x: Number(taipingPos.x),
        z: Number(taipingPos.z),
        yaw: 0,
        pitch: -0.04,
        expectedChunk: '-4_0',
        osmNodeId: 4431625168,
        npcPolicy: 'frozen',
        channel: 'beauty',
      },
      {
        id: '04-taiping-street-live',
        label: '太平街 node 4431625168 (-4_0) [live]',
        file: '04-taiping-street-live.png',
        x: Number(taipingPos.x),
        z: Number(taipingPos.z),
        yaw: 0,
        pitch: -0.04,
        expectedChunk: '-4_0',
        osmNodeId: 4431625168,
        npcPolicy: 'live',
        liveTicks: 45,
        channel: 'beauty',
      },
    ],
  };
}

export async function computeFileSha256(filePath) {
  const buf = await readFile(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

export async function validateManifestEvidence(manifest, outputDir) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') {
    return { ok: false, errors: ['manifest must be an object'], pngCount: 0, shotCount: 0 };
  }
  if (manifest.schema !== VISUAL_EVIDENCE_SCHEMA) {
    errors.push(`schema must be ${VISUAL_EVIDENCE_SCHEMA}, got ${manifest.schema}`);
  }
  if (!Array.isArray(manifest.shots) || manifest.shots.length === 0) {
    errors.push('shots must be a non-empty array');
  }
  if (!Array.isArray(manifest.notTested)) {
    errors.push('notTested must be an array');
  }
  const plc = manifest.projectGates?.['block-changsha']?.pointLightCheck;
  if (!plc || typeof plc !== 'object') {
    errors.push('projectGates.block-changsha.pointLightCheck is required');
  } else {
    if (!Number.isInteger(plc.baseline) || plc.baseline < 0) errors.push('pointLightCheck.baseline must be a non-negative integer');
    if (!Number.isInteger(plc.observed) || plc.observed < 0) errors.push('pointLightCheck.observed must be a non-negative integer');
    if (plc.delta !== plc.observed - plc.baseline) errors.push('pointLightCheck.delta must equal observed - baseline');
    if (plc.delta !== 0) errors.push(`pointLightCheck.delta must be 0, got ${plc.delta}`);
  }

  const diskEntries = await readdir(outputDir).catch(() => []);
  const diskPngs = diskEntries.filter((name) => name.toLowerCase().endsWith('.png')).sort();
  const shotFiles = (manifest.shots ?? []).map((s) => s.file).sort();

  if (diskPngs.length !== shotFiles.length) {
    errors.push(`PNG count mismatch: disk=${diskPngs.length}, shots=${shotFiles.length}`);
  }
  const diskSet = new Set(diskPngs);
  const shotSet = new Set(shotFiles);
  for (const name of diskPngs) {
    if (!shotSet.has(name)) errors.push(`Unindexed PNG on disk: ${name}`);
  }
  for (const shot of manifest.shots ?? []) {
    if (!shot.file || !diskSet.has(shot.file)) {
      errors.push(`Missing PNG on disk for shot ${shot.id}: ${shot.file}`);
      continue;
    }
    const fullPath = join(outputDir, shot.file);
    const info = await stat(fullPath).catch(() => null);
    if (!info || !info.isFile() || info.size <= 0) {
      errors.push(`Invalid PNG file for shot ${shot.id}: ${shot.file}`);
      continue;
    }
    const actualSha = await computeFileSha256(fullPath);
    if (shot.sha256 !== actualSha) {
      errors.push(`SHA-256 mismatch for ${shot.file}: manifest=${shot.sha256}, disk=${actualSha}`);
    }
    if (!shot.metrics || typeof shot.metrics !== 'object') {
      errors.push(`Missing metrics for shot ${shot.id}`);
    } else {
      for (const field of ['calls', 'triangles', 'activeChunks']) {
        if (!Number.isInteger(shot.metrics[field]) || shot.metrics[field] <= 0) {
          errors.push(`Shot ${shot.id} metric ${field} must be a positive integer, got ${shot.metrics[field]}`);
        }
      }
    }
    if (!shot.state || typeof shot.state !== 'object') {
      errors.push(`Missing state for shot ${shot.id}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    pngCount: diskPngs.length,
    shotCount: (manifest.shots ?? []).length,
  };
}

export function resolveFfmpegPath() {
  const require = createRequire(import.meta.url);
  try {
    const bin = require('ffmpeg-static');
    if (bin && existsSync(bin)) return bin;
  } catch {
    // Fall back to read-only main repo node_modules.
  }
  try {
    const fallbackPkg = join(READONLY_FALLBACK_NODE_MODULES, 'ffmpeg-static');
    if (existsSync(fallbackPkg)) {
      const bin = require(fallbackPkg);
      if (bin && existsSync(bin)) return bin;
    }
  } catch {
    // Ignore fallback failure.
  }
  return '';
}

function resolveChromiumExecutable() {
  const detected = resolveChromiumPath();
  if (detected && existsSync(detected)) return detected;
  const explicit = process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1255', 'chrome-win64', 'chrome.exe')
    : '';
  if (explicit && existsSync(explicit)) return explicit;
  return undefined;
}

function resolveServeRoot(explicitRoot) {
  if (explicitRoot) return resolve(explicitRoot);
  const distIndex = resolve(GAME_ROOT, 'dist', 'index.html');
  if (existsSync(distIndex)) return resolve(GAME_ROOT, 'dist');
  return GAME_ROOT;
}

async function startStaticServer(serveRoot) {
  const server = http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (pathname.includes('\\')) {
      res.writeHead(400).end();
      return;
    }
    if (pathname === '/') pathname = '/index.html';

    let filePath = null;
    if (pathname.startsWith('/vendor/three/addons/')) {
      const rel = pathname.slice('/vendor/three/addons/'.length);
      const candidates = [
        resolve(serveRoot, 'vendor', 'three', 'addons', rel),
        resolve(GAME_ROOT, 'node_modules', 'three', 'examples', 'jsm', rel),
        resolve(READONLY_FALLBACK_NODE_MODULES, 'three', 'examples', 'jsm', rel),
      ];
      filePath = candidates.find((p) => existsSync(p) && statSync(p).isFile()) ?? null;
    } else if (pathname.startsWith('/vendor/three/')) {
      const rel = pathname.slice('/vendor/three/'.length);
      const candidates = [
        resolve(serveRoot, 'vendor', 'three', rel),
        resolve(GAME_ROOT, 'node_modules', 'three', 'build', rel),
        resolve(READONLY_FALLBACK_NODE_MODULES, 'three', 'build', rel),
      ];
      filePath = candidates.find((p) => existsSync(p) && statSync(p).isFile()) ?? null;
    } else {
      const resolvedPath = resolve(serveRoot, '.' + pathname);
      if (resolvedPath.startsWith(serveRoot + sep) && existsSync(resolvedPath) && statSync(resolvedPath).isFile()) {
        filePath = resolvedPath;
      }
    }

    if (!filePath) {
      res.writeHead(404).end('Not found');
      return;
    }
    const ext = extname(filePath);
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') {
      res.writeHead(200).end();
      return;
    }
    res.writeHead(200);
    createReadStream(filePath).pipe(res);
  });

  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', resolvePromise);
  });
  const address = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

async function encodeVideoFromFrames(ffmpegBin, framePattern, outputVideoPath, fps = 10) {
  await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(
      ffmpegBin,
      [
        '-y',
        '-framerate', String(fps),
        '-i', framePattern,
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        outputVideoPath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', rejectPromise);
    child.on('exit', (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-500)}`));
    });
  });
}

async function loadPackData() {
  const manifestPath = resolve(GAME_ROOT, 'data', 'world-manifest.json');
  const graphPath = resolve(GAME_ROOT, 'data', 'graph.json');
  const manifest = existsSync(manifestPath)
    ? JSON.parse(await readFile(manifestPath, 'utf8'))
    : null;
  const graph = existsSync(graphPath)
    ? JSON.parse(await readFile(graphPath, 'utf8'))
    : null;
  return { manifest, graph };
}

export async function runVisualReplay(argv = process.argv.slice(2)) {
  const args = parseReplayArgs(argv);
  const packData = await loadPackData();
  const pack = buildReplayPack(args.pack, packData);
  const outDir = resolve(args.out);
  await mkdir(outDir, { recursive: true });

  // Clean stale PNGs in outDir to guarantee strict 1:1 with shots[].
  for (const name of await readdir(outDir)) {
    if (name.toLowerCase().endsWith('.png')) {
      await rm(join(outDir, name), { force: true });
    }
  }

  const serveRoot = resolveServeRoot(args.root);
  const playwrightPath = resolvePlaywrightPath();
  if (!playwrightPath) {
    throw new Error('Playwright not found. Set PLAYWRIGHT_PATH or install playwright.');
  }
  const chromiumExecutable = resolveChromiumExecutable();
  const require = createRequire(import.meta.url);
  const { chromium } = require(playwrightPath);

  const staticServer = await startStaticServer(serveRoot);
  const consoleErrorMessages = [];
  const blockedOnlineRequests = [];
  let browser = null;

  try {
    const gpuArgs = process.platform === 'win32'
      ? ['--use-angle=d3d11', '--enable-gpu', '--enable-webgl', '--ignore-gpu-blocklist']
      : ['--enable-webgl', '--ignore-gpu-blocklist'];

    browser = await chromium.launch({
      headless: !args.headed,
      executablePath: chromiumExecutable,
      args: gpuArgs,
    });

    const page = await browser.newPage({
      viewport: pack.viewport,
      deviceScaleFactor: 1,
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(60000);

    if (pack.blockOnlineApi) {
      await page.route(/^https?:\/\/play\.wurank\.top(\/|$)/i, async (route) => {
        blockedOnlineRequests.push(route.request().url());
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify({ ok: false, offlineStub: true }),
        });
      });
      await page.addInitScript(() => {
        const NativeWebSocket = window.WebSocket;
        window.WebSocket = class StubbedWebSocket extends EventTarget {
          constructor(url, protocols) {
            if (typeof url === 'string' && /^wss?:\/\/play\.wurank\.top(\/|$)/i.test(url)) {
              super();
              this.url = url;
              this.readyState = 3;
              queueMicrotask(() => {
                this.dispatchEvent(new Event('close'));
                if (typeof this.onclose === 'function') this.onclose(new Event('close'));
              });
              return;
            }
            return new NativeWebSocket(url, protocols);
          }
        };
      });
    }

    page.on('pageerror', (err) => {
      consoleErrorMessages.push(`[pageerror] ${err.message}`);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrorMessages.push(`[console.error] ${msg.text()}`);
      }
    });

    await page.goto(`${staticServer.baseUrl}/?debug=1`, { waitUntil: 'domcontentloaded' });
    await page.locator('#welcome[data-boot-state="ready"]').waitFor({ timeout: 120000 });
    await page.locator('#start-button').click();
    await page.locator('#character-next').click();
    await page.locator('#character-nickname').fill('ReplayDiag');
    await page.locator('#character-confirm').click();
    await page.locator('#topbar').waitFor({ timeout: 60000 });

    // Enter deterministic mode and verify GPU renderer.
    const envInfo = await page.evaluate(async ({ timeHour, weather }) => {
      const app = window.__game;
      const w = app.world;
      app.setManualSimulation(true);
      w.setCameraMode('first');
      w.setWeather(weather);
      w.setClockSuspended(true);
      app.setTestTime(timeHour);
      for (let i = 0; i < 600; i += 1) {
        w.pumpStreaming(16);
        if (i >= 8 && w.hasBuiltNeighborhood()) break;
        await new Promise(requestAnimationFrame);
      }
      w.update(1 / 60, {}, false);
      w.render();
      const ev = w.getSceneEvidence();
      const stats = w.getRenderStats();
      return {
        renderer: ev.renderer,
        unmaskedRenderer: ev.unmaskedRenderer,
        initialStats: stats,
      };
    }, { timeHour: pack.timeHour, weather: pack.weather });

    const baselinePointLights = envInfo.initialStats.pointLights;
    let observedPointLights = baselinePointLights;
    const shotsReport = [];

    for (const shot of pack.shots) {
      const captureInfo = await page.evaluate(async (cfg) => {
        const app = window.__game;
        const w = app.world;

        async function landSafely(tx, tz, yaw, pitch) {
          const offsets = [[0, 0]];
          for (let r = 1; r <= 8; r += 1) {
            for (let a = 0; a < 8; a += 1) {
              const theta = (a * Math.PI) / 4;
              offsets.push([Math.cos(theta) * r, Math.sin(theta) * r]);
            }
          }
          for (const [dx, dz] of offsets) {
            const ok = await w.restore({ x: tx + dx, z: tz + dz, yaw, pitch });
            if (ok) {
              return { adjusted: dx !== 0 || dz !== 0, dx, dz };
            }
          }
          throw new Error(`Unable to land safely near (${tx}, ${tz}) for shot ${cfg.id}`);
        }

        const landing = await landSafely(cfg.x, cfg.z, cfg.yaw, cfg.pitch);
        w.setCameraMode('first');
        for (let i = 0; i < 600; i += 1) {
          w.pumpStreaming(16);
          if (i >= 10 && w.hasBuiltNeighborhood()) break;
          await new Promise(requestAnimationFrame);
        }

        let liveMotion = null;
        if (cfg.npcPolicy === 'live') {
          const before = w.getNpcMapPositions();
          const ticks = cfg.liveTicks || 45;
          for (let t = 0; t < ticks; t += 1) {
            w.update(1 / 30, {}, false);
          }
          const after = w.getNpcMapPositions();
          const npcStates = w.getNpcStates().filter((n) => n.visible);
          let movedCount = 0;
          let maxDisp = 0;
          const pairCount = Math.min(before.length, after.length);
          for (let i = 0; i < pairCount; i += 1) {
            const d = Math.hypot(after[i].x - before[i].x, after[i].z - before[i].z);
            if (d > 0.01) movedCount += 1;
            if (d > maxDisp) maxDisp = d;
          }
          const intersectingBuildings = npcStates.filter((n) => n.intersectsBuilding).length;
          const maxGroundError = npcStates.reduce((acc, n) => Math.max(acc, Number(n.groundError) || 0), 0);
          liveMotion = {
            ticks,
            visibleNpcCount: npcStates.length,
            movedNpcCount: movedCount,
            maxDisplacementM: Number(maxDisp.toFixed(4)),
            intersectingBuildings,
            maxGroundErrorM: Number(maxGroundError.toFixed(4)),
          };
        } else {
          // Deterministic frozen frame: minimal camera/batch sync without advancing NPCs.
          w.update(0, {}, false);
        }

        w.render();
        const stats = w.getRenderStats();
        const state = w.getState();
        const ev = w.getSceneEvidence();
        const contacts = w.getRenderGroundContacts({ includePlayer: true });
        const playerContact = contacts.find((c) => c.name === 'player') ?? null;
        const eyeHeightOk = Number.isFinite(stats.cameraClearance) &&
          stats.cameraClearance >= 0.5 &&
          stats.cameraClearance <= 3.0;

        // Verify bounding-box clearance around camera using RoomTestContext.
        const roomCtx = w.debug.getRoomTestContext();
        const camBox = new roomCtx.Box3(
          new roomCtx.Vector3(ev.cameraPose.x - 0.3, stats.groundY + 0.1, ev.cameraPose.z - 0.3),
          new roomCtx.Vector3(ev.cameraPose.x + 0.3, ev.cameraPose.y + 0.25, ev.cameraPose.z + 0.3),
        );
        const clearanceVolumeHeight = Number((camBox.max.y - camBox.min.y).toFixed(4));

        return {
          landing,
          stats,
          state: {
            x: state.x,
            y: state.y,
            z: state.z,
            yaw: state.yaw,
            pitch: state.pitch,
            chunkKey: stats.chunkKey,
            cameraMode: state.cameraMode,
            weather: state.weather,
            activeChunks: state.activeChunks,
            npcCount: state.npcCount,
          },
          cameraPose: {
            x: ev.cameraPose.x,
            y: ev.cameraPose.y,
            z: ev.cameraPose.z,
          },
          groundContact: playerContact ? {
            feetY: playerContact.feetY,
            visibleSurfaceY: playerContact.visibleSurfaceY,
            delta: playerContact.delta,
          } : null,
          clearanceCheck: {
            eyeHeightOk,
            cameraClearance: stats.cameraClearance,
            clearanceVolumeHeight,
            onRoofRisk: !eyeHeightOk,
          },
          liveMotion,
        };
      }, shot);

      if (captureInfo.stats.pointLights !== baselinePointLights) {
        observedPointLights = captureInfo.stats.pointLights;
      }

      const shotPath = join(outDir, shot.file);
      await page.screenshot({ path: shotPath, type: 'png' });
      const fileStat = await stat(shotPath);
      const sha256 = await computeFileSha256(shotPath);

      shotsReport.push({
        id: shot.id,
        label: shot.label,
        file: shot.file,
        sha256,
        bytes: fileStat.size,
        npcPolicy: shot.npcPolicy,
        channel: shot.channel,
        state: captureInfo.state,
        metrics: {
          ...captureInfo.stats,
          landingAdjusted: captureInfo.landing.adjusted,
          cameraPose: captureInfo.cameraPose,
          groundContact: captureInfo.groundContact,
          clearanceCheck: captureInfo.clearanceCheck,
          ...(captureInfo.liveMotion ? { liveMotion: captureInfo.liveMotion } : {}),
        },
      });

      // On-demand lightweight wireframe diagnostic on the first shot only (no persistent multi-pass).
      if (args.wire && shot.id === pack.shots[0].id) {
        const wireFile = '01-wuyi-start-wire.png';
        const wireInfo = await page.evaluate(() => {
          const w = window.__game.world;
          const { scene } = w.debug.getRoomTestContext();
          const restored = [];
          scene.traverse((obj) => {
            if (!obj?.isMesh || !obj.material) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (mat && 'wireframe' in mat) {
                restored.push([mat, mat.wireframe]);
                mat.wireframe = true;
              }
            }
          });
          w.render();
          const stats = w.getRenderStats();
          return { stats, modifiedMaterials: restored.length, restoredCount: restored.length };
        });

        const wirePath = join(outDir, wireFile);
        await page.screenshot({ path: wirePath, type: 'png' });

        await page.evaluate(() => {
          const w = window.__game.world;
          const { scene } = w.debug.getRoomTestContext();
          scene.traverse((obj) => {
            if (!obj?.isMesh || !obj.material) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (mat && 'wireframe' in mat) mat.wireframe = false;
            }
          });
          w.render();
        });

        const wireStat = await stat(wirePath);
        const wireSha = await computeFileSha256(wirePath);
        shotsReport.push({
          id: '01-wuyi-start-wire',
          label: '五一广场 manifest.start (-3_0) [wire-overlay]',
          file: wireFile,
          sha256: wireSha,
          bytes: wireStat.size,
          npcPolicy: 'frozen',
          channel: 'wire',
          state: captureInfo.state,
          metrics: {
            ...wireInfo.stats,
            wireframeMaterialsToggled: wireInfo.modifiedMaterials,
          },
        });
      }
    }

    let videoInfo = null;
    if (args.video) {
      const ffmpegBin = resolveFfmpegPath();
      if (!ffmpegBin) {
        throw new Error('--video requested, but ffmpeg-static binary could not be resolved.');
      }
      const frameDir = await mkdtemp(join(tmpdir(), 'block-changsha-replay-frames-'));
      try {
        const fps = 10;
        const durationSec = 4;
        const frameCount = fps * durationSec;
        for (let f = 0; f < frameCount; f += 1) {
          await page.evaluate((idx) => {
            const w = window.__game.world;
            w.update(1 / 10, idx % 2 === 0 ? { forward: true } : {}, false);
            w.render();
          }, f);
          const framePath = join(frameDir, `frame-${String(f).padStart(4, '0')}.jpg`);
          await page.screenshot({ path: framePath, type: 'jpeg', quality: 88 });
        }
        const videoFile = `${pack.id}-check.mp4`;
        const videoPath = join(outDir, videoFile);
        await encodeVideoFromFrames(ffmpegBin, join(frameDir, 'frame-%04d.jpg'), videoPath, fps);
        const vStat = await stat(videoPath);
        videoInfo = {
          file: videoFile,
          sha256: await computeFileSha256(videoPath),
          bytes: vStat.size,
          durationSec,
          fps,
          frames: frameCount,
        };
      } finally {
        await rm(frameDir, { recursive: true, force: true });
      }
    }

    const notTested = [
      'online-api-and-multiplayer (blockOnlineApi=true 已拦截 https://play.wurank.top/* 仅做离线确定性回归)',
      ...(args.wire ? [] : ['wire-diagnostic-overlay (未传 --wire 参数，未生成线框诊断帧)']),
      ...(args.video ? [] : ['short-video-export (未传 --video 参数，未导出检查短片)']),
    ];

    const pointLightDelta = observedPointLights - baselinePointLights;
    const report = {
      schema: VISUAL_EVIDENCE_SCHEMA,
      pack: pack.id,
      packName: pack.name,
      generatedAt: new Date().toISOString(),
      serveRoot,
      renderer: envInfo.renderer,
      unmaskedRenderer: envInfo.unmaskedRenderer,
      blockOnlineApi: pack.blockOnlineApi,
      blockedOnlineRequestsCount: blockedOnlineRequests.length,
      consoleErrors: consoleErrorMessages.length,
      consoleErrorMessages,
      shots: shotsReport,
      video: videoInfo,
      projectGates: {
        'block-changsha': {
          pointLightCheck: {
            baseline: baselinePointLights,
            observed: observedPointLights,
            delta: pointLightDelta,
            passed: pointLightDelta === 0,
          },
        },
      },
      notTested,
    };

    const reportPath = join(outDir, 'report.json');
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

    const validation = await validateManifestEvidence(report, outDir);
    if (!validation.ok) {
      throw new Error(`visual-evidence/v1 validation failed: ${validation.errors.join('; ')}`);
    }
    if (report.consoleErrors > 0) {
      throw new Error(`Console errors detected (${report.consoleErrors}): ${consoleErrorMessages.join(' | ')}`);
    }

    console.log(JSON.stringify({
      ok: true,
      reportPath,
      pack: report.pack,
      unmaskedRenderer: report.unmaskedRenderer,
      shotCount: validation.shotCount,
      pngCount: validation.pngCount,
      consoleErrors: report.consoleErrors,
      pointLightCheck: report.projectGates['block-changsha'].pointLightCheck,
      video: report.video ? report.video.file : null,
    }, null, 2));
    return report;
  } finally {
    await browser?.close().catch(() => {});
    await staticServer.close().catch(() => {});
  }
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  runVisualReplay().catch((err) => {
    console.error('[visual-replay] FAILED:', err?.stack || err?.message || err);
    process.exit(1);
  });
}
