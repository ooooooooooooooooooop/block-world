import {parseArgs} from 'node:util';
import {runCityHost} from './lib/city-host-runtime.mjs';

const stop = new AbortController();
const shutdown = () => stop.abort();
function fatal(error) {
  console.error(error.message);
  process.exitCode = 1;
  shutdown();
}
for (const event of ['SIGINT','SIGTERM','SIGHUP','disconnect']) process.on(event, shutdown);
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
const parentPid = process.ppid;
const parentWatch = setInterval(() => {
  try { process.kill(parentPid, 0); } catch (error) { if (error.code === 'ESRCH') shutdown(); }
}, 1000);
parentWatch.unref();
try {
  const {values} = parseArgs({options:{quick:{type:'boolean'}, lan:{type:'boolean'}, port:{type:'string'},
    'game-dir':{type:'string'}, help:{type:'boolean'}}});
  if (values.help) console.log('Node.js 24+ · node scripts/host-city-server.mjs [--quick | --lan] [--port 端口] [--game-dir 同版游戏构建目录]');
  else {
    if (Number(process.versions.node.split('.')[0]) < 24) throw Error('请使用 Node.js 24 或更新版本。');
    if (values.quick && values.lan) throw Error('请选择 --quick 或 --lan。');
    if (values.port !== undefined && !/^\d+$/.test(values.port)) throw Error('端口应为 0 到 65535 的整数。');
    await runCityHost({mode:values.lan ? 'lan' : 'quick', port:Number(values.port ?? 0),
      gameDir:values['game-dir'], signal:stop.signal});
  }
} catch (error) { fatal(error); }
finally {
  clearInterval(parentWatch);
  for (const event of ['SIGINT','SIGTERM','SIGHUP','disconnect']) process.off(event, shutdown);
  process.off('uncaughtException', fatal);
  process.off('unhandledRejection', fatal);
  if (process.connected) process.disconnect();
}

