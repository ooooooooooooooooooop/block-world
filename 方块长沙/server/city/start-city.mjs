import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCityContext, loadCityPack, parseEnabledCities } from '../../src/city-context.mjs';
import { formatServiceHealthPayload } from '../../src/core/release-contract.mjs';
import { CITY_PROTOCOL_VERSION, createCityGateway, HANDSHAKE_BYTES } from './city-gateway.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const guid = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const closeCodes = {PROBE_COMPLETE: 1000, ROOM_LEFT: 1000, SERVER_FULL: 1013, GATEWAY_CLOSED: 1001, MESSAGE_TOO_LARGE: 1009};
const utf8 = new TextDecoder('utf-8', { fatal: true });
const EMPTY_BUFFER = Buffer.alloc(0);
const PING_FRAME = Buffer.from([0x89, 0x00]);
const DEFAULT_AOI_FLUSH_MS = 80;
const DEFAULT_HEARTBEAT_MS = 20_000;
const DEFAULT_MAX_MISSED_PONGS = 2;
const DEFAULT_MAX_BACKPRESSURE_BYTES = 256 * 1024;

function readJsonFileSync(fileUrl) {
  try {
    return JSON.parse(readFileSync(fileUrl, 'utf8'));
  } catch {
    return null;
  }
}

const PACKAGE_VERSION = (() => {
  const pkg = readJsonFileSync(new URL('../../package.json', import.meta.url));
  return typeof pkg?.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0';
})();

const BUILD_INFO_COMMIT = (() => {
  const info = readJsonFileSync(new URL('../../dist/build-info.json', import.meta.url));
  return typeof info?.commit === 'string' && info.commit.trim() ? info.commit.trim() : null;
})();

function pickNonEmptyString(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

function resolveServiceVersion(explicitVersion) {
  return (
    pickNonEmptyString(
      explicitVersion,
      process.env.BLOCK_WORLD_VERSION,
      process.env.RELEASE_VERSION,
      process.env.APP_VERSION,
      PACKAGE_VERSION,
    ) ?? '0.0.0'
  );
}

function resolveServiceCommit(explicitCommit) {
  return (
    pickNonEmptyString(
      explicitCommit,
      process.env.BLOCK_WORLD_COMMIT,
      process.env.RELEASE_COMMIT,
      process.env.GIT_COMMIT,
      process.env.COMMIT_SHA,
      BUILD_INFO_COMMIT,
    ) ?? 'unknown'
  );
}

export async function readCityDirectory(enabledCities) {
  const entries = await readdir(resolve(root, 'cities'), { withFileTypes: true });
  const names = new Map(entries.filter(entry => entry.isDirectory() && !entry.name.startsWith('_'))
    .map(entry => [entry.name, entry.name]));
  if (!names.has('demo') && entries.some(entry => entry.isDirectory() && entry.name === '_template')) {
    names.set('demo', '_template');
  }
  const ids = parseEnabledCities(enabledCities, [...names.keys()]);
  const { assets: sharedCatalog } = JSON.parse(await readFile(resolve(root, 'shared-assets/catalog.json'), 'utf8'));
  return Object.fromEntries(await Promise.all(ids.map(async cityId => {
    const pack = await loadCityPack(resolve(root, 'cities', names.get(cityId)));
    const { id, manifest, networkHash } = createCityContext({ ...pack, sharedCatalog });
    if (id !== cityId) throw new TypeError('City directory and manifest ID differ');
    return [cityId, { cityId, networkHash, packVersion: manifest.packVersion }];
  })));
}

function frame(opcode, payload) {
  const len = payload.length;
  const headerLen = len >= 126 ? 4 : 2;
  const out = Buffer.allocUnsafe(headerLen + len);
  out[0] = 0x80 | opcode;
  if (len >= 126) {
    out[1] = 126;
    out.writeUInt16BE(len, 2);
  } else {
    out[1] = len;
  }
  if (len) payload.copy(out, headerLen);
  return out;
}

function frameText(text) {
  const len = Buffer.byteLength(text);
  const headerLen = len >= 126 ? 4 : 2;
  const out = Buffer.allocUnsafe(headerLen + len);
  out[0] = 0x81;
  if (len >= 126) {
    out[1] = 126;
    out.writeUInt16BE(len, 2);
  } else {
    out[1] = len;
  }
  out.write(text, headerLen, len, 'utf8');
  return out;
}

function acceptSocket(socket, head, gateway, roomSubject, {
  maxBackpressureBytes = DEFAULT_MAX_BACKPRESSURE_BYTES, onActivity,
} = {}) {
  let closing = false;
  let pending = EMPTY_BUFFER;
  let fragments = [];
  let messageBytes = 0;
  const pongBackpressureLimit = Math.min(64 * 1024, maxBackpressureBytes);

  function end(payload) {
    if (closing) return;
    closing = true;
    socket.end(frame(8, payload));
    const timeout = setTimeout(() => socket.destroy(), 1000);
    timeout.unref?.();
    socket.once('close', () => clearTimeout(timeout));
  }

  function close(code) {
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code);
    end(payload);
  }

  const client = gateway.open({
    send(text) {
      if (closing || !socket.writable) return false;
      if (socket.writableLength > maxBackpressureBytes) {
        closing = true;
        socket.destroy();
        return false;
      }
      const ok = socket.write(frameText(text));
      if (socket.writableLength > maxBackpressureBytes) {
        closing = true;
        socket.destroy();
        return false;
      }
      return ok;
    },
    close(code) {
      if (code === 'SLOW_CONSUMER' || code === 'TRANSPORT_ERROR') return socket.destroy();
      close(closeCodes[code] ?? 1008);
    },
  }, {roomSubject});
  socket.once('close', () => client.disconnect?.());
  socket.on('drain', () => client.drain?.());
  if (!client.ok) return;

  function consume(chunk) {
    const bytes = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    let offset = 0;
    while (!closing && bytes.length - offset >= 2) {
      const first = bytes[offset];
      const second = bytes[offset + 1];
      const opcode = first & 15;
      const final = Boolean(first & 0x80);
      const control = opcode >= 8;
      let length = second & 127;
      let header = 2;
      if ((first & 0x70) || !(second & 0x80) || ![0, 1, 2, 8, 9, 10].includes(opcode) ||
          (control && (!final || length > 125))) return close(1002);
      if (opcode === 2) return close(1003);
      if (!control && (opcode === 0) !== (fragments.length > 0)) return close(1002);
      if (length === 127) return close(1009);
      if (length === 126) {
        if (bytes.length - offset < 4) break;
        length = bytes.readUInt16BE(offset + 2);
        if (length < 126) return close(1002);
        header = 4;
      }
      if (!control && (messageBytes + length > HANDSHAKE_BYTES || fragments.length >= HANDSHAKE_BYTES)) return close(1009);
      const mask = offset + header;
      const start = mask + 4;
      if (bytes.length < start + length) break;
      const payload = bytes.subarray(start, start + length);
      for (let index = 0; index < length; index++) payload[index] ^= bytes[mask + (index % 4)];
      offset = start + length;

      if (opcode === 8) {
        if (length === 1) return close(1002);
        if (length >= 2) {
          const code = payload.readUInt16BE();
          if (!((code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code)) ||
            (code >= 3000 && code <= 4999))) return close(1002);
          try { utf8.decode(payload.subarray(2)); } catch { return close(1007); }
        }
        if (payload.length >= 2 && payload.readUInt16BE() === 1000) client.leaveRoom?.();
        return end(payload);
      }
      if (opcode === 9) {
        onActivity?.();
        if (socket.writableLength >= pongBackpressureLimit) return socket.destroy();
        socket.write(frame(10, payload));
      }
      if (opcode === 10) onActivity?.();
      if (control) continue;

      fragments.push(final ? payload : Buffer.from(payload));
      messageBytes += length;
      if (!final) continue;
      onActivity?.();
      const message = fragments.length === 1 ? fragments[0] : Buffer.concat(fragments, messageBytes);
      fragments = [];
      messageBytes = 0;
      let text;
      try { text = utf8.decode(message); } catch { return close(1007); }
      try { client.receive(text); } catch { return close(1011); }
    }
    pending = closing || offset === bytes.length ? EMPTY_BUFFER : Buffer.from(bytes.subarray(offset));
  }

  socket.on('data', consume);
  if (head.length) consume(head);
}

function roomCookieName(origin) {
  if (origin?.startsWith('https:')) return '__Host-city-room';
  if (origin && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)) return 'city-room-dev';
  return null;
}

async function readRoomBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    return {status: 415, code: 'ROOM_JSON_REQUIRED'};
  }
  if (Number(request.headers['content-length']) > 2048) return {status: 413, code: 'ROOM_REQUEST_TOO_LARGE'};
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of request.iterator({destroyOnReturn: false})) {
      size += chunk.length;
      if (size > 2048) return {status: 413, code: 'ROOM_REQUEST_TOO_LARGE'};
      chunks.push(chunk);
    }
    return {body: JSON.parse(utf8.decode(Buffer.concat(chunks)))};
  } catch {
    return {status: 400, code: 'INVALID_ROOM_REQUEST'};
  }
}

export async function listenCity({
  host = '127.0.0.1', port = 4181, allowedOrigins = [], trustedRoomProxies = [],
  version, commit, protocolVersion = CITY_PROTOCOL_VERSION,
  dbSchemaVersion = null, dbTarget = null, dbPathFingerprint = null,
  aoiFlushIntervalMs = DEFAULT_AOI_FLUSH_MS,
  heartbeatIntervalMs = DEFAULT_HEARTBEAT_MS,
  maxMissedPongs = DEFAULT_MAX_MISSED_PONGS,
  maxBackpressureBytes = DEFAULT_MAX_BACKPRESSURE_BYTES,
  ...options
}) {
  const origins = new Set(allowedOrigins);
  const proxies = new Set(trustedRoomProxies);
  if ([...proxies].some(value => !isIP(value))) throw new TypeError('Invalid trusted room proxy address');
  if (!Number.isSafeInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 0 ||
      !Number.isSafeInteger(maxMissedPongs) || maxMissedPongs < 1 ||
      !Number.isSafeInteger(maxBackpressureBytes) || maxBackpressureBytes < 1) {
    throw new TypeError('Invalid city transport configuration');
  }
  for (const origin of origins) {
    const url = new URL(origin);
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) throw new TypeError('Invalid origin');
  }
  const gateway = createCityGateway({...options, aoiFlushIntervalMs});
  const maxConnections = options.maxConnections ?? 180;
  const httpOptions = { headersTimeout: 5000, requestTimeout: 10000, maxHeaderSize: 8192, connectionsCheckingInterval: 1000 };
  const enabledCityIds = options.directory ? Object.keys(options.directory).sort() : [];
  function buildHealthPayload() {
    const managedRoomsEnabled = Boolean(gateway.rooms);
    const managedRoomsCreateEnabled = managedRoomsEnabled && (
      options.managedRooms === true || options.managedRooms?.createEnabled !== false
    );
    return formatServiceHealthPayload({
      serviceName: 'city',
      version: resolveServiceVersion(version),
      commit: resolveServiceCommit(commit),
      protocolVersion,
      dbSchemaVersion: dbSchemaVersion ?? null,
      dbTarget: dbTarget ?? null,
      dbPathFingerprint: dbPathFingerprint ?? null,
      capabilities: {
        managedRooms: managedRoomsEnabled,
        managedRoomsCreate: managedRoomsCreateEnabled,
        allowGuests: Boolean(options.allowGuests),
        enabledCities: enabledCityIds,
        outboxEnabled: Boolean(options.outboxPath),
      },
    });
  }
  async function roomRequest(request, response) {
    const respond = (status, body, headers) => {
      response.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer', ...headers});
      response.end(JSON.stringify(body));
    };
    if (!gateway.rooms) return respond(404, {code: 'ROOM_UNAVAILABLE'});
    const {origin, host: requestHost, 'sec-fetch-site': fetchSite, authorization, cookie} = request.headers;
    const requestOrigin = origin ?? (request.method === 'GET' ? [...origins].find(value => new URL(value).host === requestHost) : null);
    const cookieName = origins.has(requestOrigin) && roomCookieName(requestOrigin);
    if (!cookieName || (fetchSite && fetchSite !== 'same-origin')) {
      return respond(403, {code: 'ROOM_ORIGIN_REQUIRED'});
    }
    const data = request.method === 'POST' ? await readRoomBody(request) : {};
    if (data.status) return respond(data.status, {code: data.code}, {Connection: 'close'});
    const subject = gateway.rooms.cookieSubject(cookie, cookieName);
    const remote = request.socket.remoteAddress?.replace(/^::ffff:(?=[\d.]+$)/, '');
    const forwarded = request.headers['x-block-client-ip'];
    const peer = proxies.has(remote) && typeof forwarded === 'string' && isIP(forwarded) ? forwarded : remote;
    const {status, body, subject: issued} = gateway.handleRoomRequest({method: request.method, path: request.url,
      body: data.body, subject, authorization, peer});
    const secure = cookieName.startsWith('__Host-') ? '; Secure' : '';
    const headers = issued ? {'Set-Cookie': cookieName + '=' + gateway.rooms.issueSession(issued) +
      '; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400' + secure} : undefined;
    respond(status, body, headers);
  }
  const server = createServer(httpOptions, (request, response) => {
    if (/^\/api\/rooms(?:[/?]|$)/.test(request.url)) {
      void roomRequest(request, response).catch(() => {
        if (response.headersSent) return response.destroy();
        response.writeHead(500, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
        response.end(JSON.stringify({code: 'ROOM_UNAVAILABLE'}));
      });
      return;
    }
    const healthy = request.method === 'GET' && request.url === '/health';
    const needsUpgrade = request.method === 'GET' && request.url === '/city';
    response.writeHead(healthy ? 200 : needsUpgrade ? 426 : 404, {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(needsUpgrade && { Upgrade: 'websocket' }),
    });
    response.end(JSON.stringify(healthy ? buildHealthPayload() : { ok: false }));
  });
  server.maxConnections = maxConnections + 64;
  const sockets = new Map();
  const heartbeat = heartbeatIntervalMs ? setInterval(() => {
    for (const [socket, state] of sockets) {
      if (socket.destroyed || !socket.writable) {
        sockets.delete(socket);
        continue;
      }
      if (state.missedPongs >= maxMissedPongs || socket.writableLength > maxBackpressureBytes) {
        socket.destroy();
        continue;
      }
      state.missedPongs++;
      socket.write(PING_FRAME);
    }
  }, heartbeatIntervalMs) : null;
  heartbeat?.unref?.();
  server.on('upgrade', (request, socket, head) => {
    const reject = reason => socket.end(`HTTP/1.1 ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.on('error', () => socket.destroy());
    socket.setTimeout(1000, () => socket.destroy());
    if (request.url !== '/city') return reject('404 Not Found');
    const { origin, upgrade, connection, 'sec-websocket-version': version, 'sec-websocket-key': key } = request.headers;
    if (origin !== undefined && !origins.has(origin)) return reject('403 Forbidden');
    if (request.method !== 'GET' || upgrade?.toLowerCase() !== 'websocket' ||
        !connection?.toLowerCase().split(/\s*,\s*/).includes('upgrade') || version !== '13' ||
        !/^[A-Za-z0-9+/]{22}==$/.test(key) || Buffer.from(key, 'base64').toString('base64') !== key) {
      return reject('400 Bad Request');
    }
    // Include sockets that are still sending their close frame in the transport limit.
    if (sockets.size >= maxConnections) return reject('503 Service Unavailable');
    socket.setTimeout(0);
    const liveness = {missedPongs: 0};
    sockets.set(socket, liveness);
    socket.once('close', () => sockets.delete(socket));
    const accept = createHash('sha1').update(key + guid).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const cookieName = roomCookieName(origin);
    const roomSubject = cookieName && gateway.rooms?.cookieSubject(request.headers.cookie, cookieName);
    acceptSocket(socket, head, gateway, roomSubject, {
      maxBackpressureBytes,
      onActivity() { liveness.missedPongs = 0; },
    });
  });
  try {
    await once(server.listen(port, host), 'listening');
  } catch (error) {
    if (heartbeat) clearInterval(heartbeat);
    gateway.close();
    throw error;
  }
  let shutdown;
  return {
    port: server.address().port,
    stats: gateway.stats,
    close() {
      shutdown ??= new Promise((resolve, reject) => {
        if (heartbeat) clearInterval(heartbeat);
        gateway.close();
        const timeout = setTimeout(() => {
          for (const socket of sockets.keys()) socket.destroy();
          server.closeAllConnections();
        }, 1500);
        timeout.unref?.();
        server.close(error => {
          clearTimeout(timeout);
          Promise.resolve(gateway.drainOutbox?.()).finally(() => {
            if (error) reject(error);
            else resolve();
          });
        });
      });
      return shutdown;
    },
  };
}

async function readKey(env) {
  if (env.ACCOUNT_PUBLIC_KEY_PEM) return env.ACCOUNT_PUBLIC_KEY_PEM.replaceAll('\\n', '\n');
  if (!env.ACCOUNT_PUBLIC_KEY_URL) return undefined;
  const response = await fetch(env.ACCOUNT_PUBLIC_KEY_URL, { signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!response.ok || !response.body) throw new Error('Account key request failed');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > 8192) throw new Error('Account key response too large');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString('utf8');
  const pem = response.headers.get('content-type')?.includes('application/json') ? JSON.parse(body).publicKeyPem : body;
  if (typeof pem !== 'string' || !pem.trim()) throw new Error('Account key missing');
  return pem;
}

async function main(env) {
  const enabledCities = env.ENABLED_CITIES ?? 'changsha';
  const host = env.CITY_HOST ?? '127.0.0.1';
  const port = Number(env.CITY_PORT ?? '4181');
  const flags = [env.ALLOW_GUESTS, env.ENABLE_MANAGED_ROOMS, env.MANAGED_ROOMS_CREATE];
  if (!Number.isInteger(port) || port < 0 || port > 65535 || flags.some(value => value !== undefined && !['true', 'false'].includes(value))) {
    throw new TypeError('Invalid city configuration');
  }
  const expectedAudience = env.CITY_AUDIENCE || 'wss://localhost/city';
  const outboxPath = env.OUTBOX_PATH ? resolve(env.OUTBOX_PATH) : undefined;
  process.umask(0o077);
  if (outboxPath) await mkdir(dirname(outboxPath), { recursive: true });
  const [directory, publicKeyPem] = await Promise.all([readCityDirectory(enabledCities), readKey(env)]);
  const entry = await listenCity({ host, port, directory, enabledCities, expectedAudience, publicKeyPem, outboxPath,
    allowGuests: env.ALLOW_GUESTS === 'true', lineCap: Number(env.LINE_CAP ?? '30'),
    maxConnections: Number(env.MAX_CONNECTIONS ?? '120'),
    managedRooms: env.ENABLE_MANAGED_ROOMS === 'true' ? {createEnabled: env.MANAGED_ROOMS_CREATE !== 'false'} : false,
    trustedRoomProxies: (env.ROOM_TRUSTED_PROXIES ?? '').split(',').map(value => value.trim()).filter(Boolean),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean),
  });
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    try {
      await entry.close();
      console.log(JSON.stringify({ event: 'stopped', service: 'city' }));
    } catch {
      process.exitCode = 1;
    } finally {
      if (process.connected) process.disconnect();
    }
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.once('disconnect', stop);
  console.log(JSON.stringify({ event: 'ready', service: 'city', port: entry.port,
    cities: Object.keys(directory), endpoint: expectedAudience }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.env).catch(() => {
    console.error(JSON.stringify({ event: 'startup_failed', service: 'city' }));
    process.exitCode = 1;
    if (process.connected) process.disconnect();
  });
}
