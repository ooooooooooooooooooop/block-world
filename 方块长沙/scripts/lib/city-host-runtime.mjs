import {spawn as spawnProcess} from 'node:child_process';
import {once} from 'node:events';
import {createReadStream} from 'node:fs';
import {readFile, realpath, stat} from 'node:fs/promises';
import {createServer, request} from 'node:http';
import {extname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createDeflate, createGzip} from 'node:zlib';
import {listenCity, readCityDirectory} from '../../server/city/start-city.mjs';
import {lanAddresses} from '../lan-info.mjs';
import {createCompressionCache} from '../static-compression.mjs';

const loopback = '127.0.0.1';
const site = 'https://play.wurank.top';
const installUrl = 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/';

export async function probeGateway(origin, signal) {
  const response = await fetch(origin + '/health', {signal, redirect: 'error'});
  if (!response.ok || (await response.json()).ok !== true) throw Error('城市健康检查失败');
  signal.throwIfAborted();
  const socket = new WebSocket(origin.replace(/^http/, 'ws') + '/city');
  try {
    await new Promise((accept, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, {once: true});
      socket.onopen = () => socket.send(JSON.stringify({v: 2, type: 'probe'}));
      socket.onmessage = ({data}) => {
        try {
          const msg = JSON.parse(data);
          if (msg.v !== 2 || msg.type !== 'catalog' || !Array.isArray(msg.cities) || !msg.cities.includes('changsha')) throw Error();
          accept();
        } catch { reject(Error('城市目录确认失败')); }
      };
      socket.onerror = socket.onclose = () => reject(Error('城市 WebSocket 握手失败'));
      socket.addEventListener('close', () => signal.removeEventListener('abort', abort), {once: true});
    });
  } finally { socket.close(); }
}

async function withPort(port, listen, log) {
  try { return await listen(port); }
  catch (error) {
    if (!port || error.code !== 'EADDRINUSE') throw error;
    log('端口 ' + port + ' 已占用，改用动态端口。');
    return listen(0);
  }
}

const mime = {html:'text/html', mjs:'text/javascript', js:'text/javascript', css:'text/css', json:'application/json',
  geojson:'application/geo+json', csv:'text/csv', webmanifest:'application/manifest+json', wasm:'application/wasm', svg:'image/svg+xml',
  png:'image/png', webp:'image/webp', jpg:'image/jpeg', webm:'video/webm', mp4:'video/mp4', woff2:'font/woff2',
  mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', glb:'model/gltf-binary'};
const compressible = new Set(['.html', '.mjs', '.js', '.css', '.json', '.geojson', '.svg', '.csv', '.webmanifest']);

function resourceUnavailable(res) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) { res.destroy(); return; }
  res.removeHeader('Content-Encoding');
  res.removeHeader('Content-Length');
  res.removeHeader('ETag');
  res.writeHead(500, {'Content-Type':'text/plain; charset=utf-8', 'Cache-Control':'no-store'}).end('Resource unavailable');
}

function matchesIfNoneMatch(header, etag) {
  if (!header) return false;
  if (header === etag) return true;
  return header.split(',').some(tag => {
    const trimmed = tag.trim();
    return trimmed === etag || trimmed === '*';
  });
}

async function staticFile(root, compressionCache, req, res) {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const path = pathname === '/' ? '/index.html' : pathname;
  if (!root || !['GET','HEAD'].includes(req.method) || /[\\:\0]|\/\.|\/raw(?:\/|$)/i.test(path) ||
      !/^\/(?:(?:assets|src|data|vendor|cities|shared-assets)\/|(?:index\.html|styles\.css|sw\.js|manifest\.webmanifest|build-info\.json)$)/.test(path)) {
    return res.writeHead(404).end();
  }
  const file = await realpath(resolve(root, '.' + path));
  if (!file.startsWith(root + sep)) return res.writeHead(404).end();
  const st = await stat(file);
  if (!st.isFile()) return res.writeHead(404).end();
  const ext = extname(file).toLowerCase();
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const canCompress = compressible.has(ext) && st.size > 256;
  res.setHeader('Content-Type', mime[ext.slice(1)] ?? 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('ETag', etag);
  if (canCompress) res.setHeader('Vary', 'Accept-Encoding');
  if (matchesIfNoneMatch(req.headers['if-none-match'], etag)) return res.writeHead(304).end();
  const accept = (req.headers['accept-encoding'] ?? '').toLowerCase();
  let encoding = null;
  if (canCompress && !req.headers.range) {
    if (accept.includes('gzip')) encoding = 'gzip';
    else if (accept.includes('deflate')) encoding = 'deflate';
  }
  if (encoding) res.setHeader('Content-Encoding', encoding);
  else res.setHeader('Content-Length', st.size);
  if (req.method === 'HEAD') return res.end();
  const graphPath = resolve(root, 'data/graph.json');
  if (encoding && file === graphPath) {
    try { await compressionCache.serveGraph(file, st, encoding, res); }
    catch { resourceUnavailable(res); }
    return;
  }
  if (encoding) {
    try {
      const buffer = await compressionCache.get(file, st, encoding);
      if (buffer) {
        if (res.destroyed || res.writableEnded) return;
        res.setHeader('Content-Length', buffer.length);
        res.end(buffer);
        return;
      }
    } catch {
      resourceUnavailable(res);
      return;
    }
  }
  const compressor = encoding === 'gzip' ? createGzip({level:6}) : encoding === 'deflate' ? createDeflate({level:6}) : null;
  const stream = createReadStream(file);
  res.once('close', () => { stream.destroy(); compressor?.destroy(); });
  if (compressor) {
    stream.on('error', () => { compressor.destroy(); resourceUnavailable(res); });
    compressor.on('error', () => { stream.destroy(); resourceUnavailable(res); });
    stream.pipe(compressor).pipe(res);
  } else {
    stream.on('error', () => resourceUnavailable(res));
    stream.pipe(res);
  }
}

// Bind the page first so the gateway can allow the exact same-origin LAN clients.
async function openLan(port, addresses, log) {
  let gatewayPort, root;
  const compressionCache = createCompressionCache();
  const sockets = new Set();
  const server = createServer((req, res) => {
    if (!gatewayPort || !validHost(req)) return res.writeHead(503).end();
    if (!/^\/(?:health$|city$|api\/rooms(?:[/?]|$))/.test(req.url)) {
      staticFile(root, compressionCache, req, res).catch(() => {
        if (res.destroyed || res.writableEnded) return;
        if (res.headersSent) return res.destroy();
        res.writeHead(404).end();
      });
      return;
    }
    const upstream = request({host:loopback, port:gatewayPort, path:req.url, method:req.method, headers:req.headers}, reply => {
      res.writeHead(reply.statusCode, reply.headers);
      reply.on('error', () => res.destroy()).pipe(res);
    });
    upstream.on('error', () => res.destroy());
    res.once('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (req, client, head) => {
    if (!gatewayPort || !validHost(req) || req.url !== '/city') return client.destroy();
    const upstream = request({host:loopback, port:gatewayPort, path:'/city', headers:req.headers});
    client.on('error', () => client.destroy());
    client.once('close', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    upstream.on('response', res => { res.resume(); client.destroy(); });
    upstream.on('upgrade', (res, peer, rest) => {
      peer.on('error', () => client.destroy());
      peer.once('close', () => client.destroy());
      client.once('close', () => peer.destroy());
      client.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ' +
        res.headers['sec-websocket-accept'] + '\r\n\r\n');
      if (head.length) peer.write(head);
      if (rest.length) client.write(rest);
      peer.pipe(client).pipe(peer);
    });
    upstream.end();
  });
  const hosts = new Set();
  function validHost(req) { return hosts.has(req.headers.host); }
  await withPort(port, value => once(server.listen(value, '0.0.0.0'), 'listening'), log);
  const actual = server.address().port;
  const urls = addresses(actual).map(row => row.url);
  for (const url of [...urls, 'http://127.0.0.1:' + actual]) hosts.add(new URL(url).host);
  return {
    urls, port:actual, origins:[...hosts].map(host => 'http://' + host),
    connect(port, dir) { gatewayPort = port; root = dir; },
    close() {
      for (const socket of sockets) socket.destroy();
      return new Promise(done => server.close(done));
    },
  };
}

async function compatibleBuild(dir, city) {
  try {
    const root = await realpath(dir);
    const info = JSON.parse(await readFile(resolve(root, 'build-info.json'), 'utf8'));
    if (info.cityDescriptors?.some(item => item.id === city.cityId && item.networkHash === city.networkHash &&
        item.packVersion === city.packVersion) && (await stat(resolve(root, 'index.html'))).isFile()) return root;
  } catch { /* The lightweight package normally ships without the game. */ }
}

function tunnel(spawn, origin, controller) {
  // An explicit empty config overrides cloudflared's default config-file lookup.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|systemroot|windir|temp|tmp|tmpdir|home|userprofile|localappdata|programdata|https?_proxy|no_proxy|ssl_cert_file|ssl_cert_dir)$/i.test(key)));
  const child = spawn('cloudflared', ['tunnel', '--config=', '--url', origin],
    {shell:false, windowsHide:true, stdio:['ignore','pipe','pipe'], env});
  function forceStop() {
    if (child.pid && child.exitCode == null && child.signalCode == null) child.kill('SIGKILL');
  }
  process.once('exit', forceStop);
  const closed = new Promise(done => child.once('close', done));
  const failed = error => controller.abort(error.code === 'ENOENT' ?
    Error('找不到 cloudflared。官方安装入口 ' + installUrl) : error);
  child.once('error', failed);
  child.once('exit', code => failed(Error('cloudflared 已退出（' + code + '）')));
  const advertised = new Promise(done => {
    for (const stream of [child.stdout, child.stderr]) {
      let pending = '';
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        const lines = (pending + chunk).split(/\r?\n/);
        pending = lines.pop().slice(-8192);
        for (const line of lines) {
          const match = line.match(/(?:^|\s)(https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)(?=\s|$)/i);
          if (match) done(match[1].toLowerCase());
        }
      });
    }
  });
  return {advertised, async close() {
    if (child.pid && child.exitCode == null && child.signalCode == null) child.kill();
    const timer = setTimeout(forceStop, 1200);
    try { await closed; } finally { clearTimeout(timer); process.off('exit', forceStop); }
  }};
}

export async function runCityHost({mode = 'quick', port = 0, gameDir = fileURLToPath(new URL('../../dist/', import.meta.url)),
  signal = new AbortController().signal} = {}, {spawn = spawnProcess, log = console.log, addresses = lanAddresses,
  publicProbe = probeGateway, timeoutMs = 45000} = {}) {
  if (!['quick','lan'].includes(mode) || !Number.isInteger(port) || port < 0 || port > 65535) throw Error('模式或端口无效');
  const lifecycle = new AbortController();
  const active = AbortSignal.any([signal, lifecycle.signal]);
  let gateway, lan, relay;
  try {
    const directory = await readCityDirectory('changsha');
    active.throwIfAborted();
    if (mode === 'lan') lan = await openLan(port, addresses, log);
    gateway = await withPort(lan ? 0 : port, value => listenCity({host:loopback, port:value, directory,
      enabledCities:'changsha', allowGuests:true, expectedAudience:'wss://localhost/city',
      allowedOrigins:lan?.origins ?? [site]}), log);
    const origin = 'http://' + loopback + ':' + gateway.port;
    await probeGateway(origin, AbortSignal.any([active, AbortSignal.timeout(5000)]));
    if (lan) {
      const dir = await compatibleBuild(gameDir, directory.changsha);
      lan.connect(gateway.port, dir);
      await probeGateway('http://' + loopback + ':' + lan.port, AbortSignal.any([active, AbortSignal.timeout(5000)]));
      if (!dir) log('未找到同版本游戏构建。可用 --game-dir 指向已构建游戏，或在完整游戏目录运行 npm run lan。');
      for (const url of lan.urls) log((dir ? '同一 Wi-Fi 打开 ' + url + ' ；' : '') + '局域网网关 ' + url.replace('http:', 'ws:') + 'city');
      if (!lan.urls.length) log('未检测到局域网 IPv4 地址，请连接同一 Wi-Fi 或有线网络。');
    } else {
      relay = tunnel(spawn, origin, lifecycle);
      const ready = AbortSignal.any([active, AbortSignal.timeout(timeoutMs)]);
      const cancelled = new Promise((_, reject) => {
        if (ready.aborted) reject(ready.reason);
        else ready.addEventListener('abort', () => reject(ready.reason), {once:true});
      });
      const url = await Promise.race([relay.advertised, cancelled]);
      // The assigned hostname can precede edge registration and DNS propagation.
      while (true) {
        ready.throwIfAborted();
        try { await Promise.race([publicProbe(url, AbortSignal.any([ready, AbortSignal.timeout(4500)])), cancelled]); break; }
        catch (error) {
          if (ready.aborted) throw active.aborted ? active.reason : Error('公网 HTTPS/WSS 验证超时：' + error.message);
          try { await delay(600, undefined, {signal:ready}); }
          catch { throw active.aborted ? active.reason : Error('公网 HTTPS/WSS 验证超时：' + error.message); }
        }
      }
      active.throwIfAborted();
      log('分享给好友 ' + site + '/?server=' + encodeURIComponent(url.replace('https:', 'wss:') + '/city'));
    }
    if (!active.aborted) await new Promise(done => active.addEventListener('abort', done, {once:true}));
    if (!signal.aborted) throw active.reason;
  } catch (error) {
    if (!signal.aborted) throw Error(error.message + (mode === 'quick' ? ' 同一 Wi-Fi 可运行 node scripts/host-city-server.mjs --lan。' : ''), {cause:error});
  } finally {
    await Promise.all([relay?.close(), lan?.close(), gateway?.close()]);
  }
}

