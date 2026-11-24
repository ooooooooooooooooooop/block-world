// U00: local HTTP is required for JavaScript modules. Bind only to this computer.
import http from 'node:http';
import {readFile, stat} from 'node:fs/promises';
import {resolve, dirname, extname, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const here = dirname(fileURLToPath(import.meta.url));
const release = process.argv.includes('--dist');
const root = resolve(here, release ? 'dist' : '.');
let vendor;
if (!release) {
  try { vendor = dirname(createRequire(import.meta.url).resolve('three')); }
  catch { console.error('Missing three@0.186.1. In this folder run: npm install'); process.exit(1); }
}
const port = Number(process.env.WORKSHOP_PORT || 4186);
const mime = {'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.gltf':'model/gltf+json','.png':'image/png','.svg':'image/svg+xml'};
const server = http.createServer(async (req,res) => {
  try {
    let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    let file;
    if (!release && /^\/vendor\/three\.(module|core)\.js$/.test(pathname)) {
      file = resolve(vendor, pathname.slice('/vendor/'.length));
    } else if (!release && pathname.startsWith('/vendor/addons/')) {
      const addonRoot=resolve(vendor,'../examples/jsm');
      file=resolve(addonRoot,pathname.slice('/vendor/addons/'.length));
      if(!file.startsWith(addonRoot+sep)) {res.writeHead(403).end('Forbidden');return;}
    } else {
      file = resolve(root, '.' + pathname);
      if (!file.startsWith(root + sep) || pathname.includes('/.')) { res.writeHead(403).end('Forbidden'); return; }
    }
    if (!(await stat(file)).isFile()) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, {'Content-Type':mime[extname(file)] || 'application/octet-stream', 'Cache-Control':'no-cache'});
    res.end(await readFile(file));
  } catch (error) { res.writeHead(error.code === 'ENOENT' ? 404 : 400).end('Request failed'); }
});
server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `Port ${port} is busy. Set WORKSHOP_PORT to another number.` : error); process.exit(1); });
server.listen(port, '127.0.0.1', () => console.log(`Workshop: http://127.0.0.1:${port}/`));
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
