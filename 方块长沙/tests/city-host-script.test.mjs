import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {resolve} from 'node:path';
import {probeGateway, runCityHost} from '../scripts/lib/city-host-runtime.mjs';
import {hostFiles} from '../scripts/package-city-host.mjs';

const edge = 'https://city-test.trycloudflare.com';
const expected = 'https://play.wurank.top/?server=wss%3A%2F%2Fcity-test.trycloudflare.com%2Fcity';
const notice = 'console.error("| https://city-test.trycloudflare.com |");';
function fakeRelay(script, observe) {
  return (file, args, options) => {
    assert.equal(file, 'cloudflared');
    assert.equal(options.shell, false);
    assert.deepEqual(args.slice(0,-1), ['tunnel','--config=','--url']);
    assert.match(args.at(-1), /^http:\/\/127\.0\.0\.1:\d+$/);
    const child = spawn(process.execPath, ['-e', script], options);
    observe?.(args.at(-1), child);
    return child;
  };
}
async function closed(origin) {
  await assert.rejects(fetch(origin + '/health', {signal:AbortSignal.timeout(1000)}));
}

test('occupied port, local health and WS, strict tunnel hostname, public probe before sharing, cleanup', async t => {
  const busy = createServer();
  await once(busy.listen(0,'127.0.0.1'), 'listening');
  t.after(() => busy.close());
  const stop = new AbortController();
  let origin, child, confirmed = false;
  const output = [];
  const invalid = ['a.trycloudflare.com.evil.test','a.trycloudflare.com/path','a.trycloudflare.com:443',
    'a.trycloudflare.com@evil.test','-bad.trycloudflare.com','a.b.trycloudflare.com'];
  const script = 'for (const h of ' + JSON.stringify(invalid) + ') console.log("https://" + h);' +
    'process.stderr.write("| https://city-");setTimeout(()=>console.error("test.trycloudflare.com |"),20);setInterval(()=>{},1000)';
  await runCityHost({port:busy.address().port,signal:stop.signal}, {
    spawn:fakeRelay(script,(url, proc) => {origin=url; child=proc;}),
    async publicProbe(url, signal) {
      assert.equal(url, edge);
      await probeGateway(origin, signal);
      for (const path of ['/__game_shutdown','/__game_lan','/__game_health','/api/account/profile','/index.html']) {
        assert.equal((await fetch(origin + path)).status,404);
      }
      assert.notEqual(Number(new URL(origin).port),busy.address().port);
      confirmed = true;
    },
    timeoutMs:1800,
    log(line) {
      output.push(line);
      if (line.includes(expected)) { assert.ok(confirmed); stop.abort(); }
    },
  });
  assert.ok(output.some(line => line.includes('已占用')));
  assert.ok(output.some(line => line.includes(expected)));
  assert.ok(child.exitCode !== null || child.signalCode !== null);
  await closed(origin);
});

test('missing executable reports official installer and LAN command, releases gateway', async () => {
  let origin;
  await assert.rejects(runCityHost({}, {spawn(_file,args,options) {
    origin=args.at(-1);
    return spawn('city-host-absent-cloudflared-executable',[],options);
  }}), error => /developers\.cloudflare\.com/.test(error.message) && /--lan/.test(error.message));
  await closed(origin);
});

test('tunnel exit after ready closes the real local gateway', async () => {
  let origin;
  const lines=[];
  await assert.rejects(runCityHost({}, {spawn:fakeRelay(notice + 'setTimeout(()=>process.exit(7),200)', url => {origin=url;}),
    publicProbe:() => probeGateway(origin,AbortSignal.timeout(1000)),log:line=>lines.push(line)}), /7/);
  assert.ok(lines.some(line=>line.includes(expected)));
  await closed(origin);
});

test('failed public verification prints no invitation and stops both processes', async () => {
  const lines=[];
  let origin, calls=0;
  await assert.rejects(runCityHost({}, {spawn:fakeRelay(notice + 'setInterval(()=>{},1000)',url=>{origin=url;}),
    publicProbe() {calls++; throw Error('edge offline');}, timeoutMs:3500,log:line=>lines.push(line)}), /--lan/);
  assert.ok(calls > 0);
  assert.deepEqual(lines,[]);
  await closed(origin);
});

test('cancellation while waiting for tunnel output cleans up', async () => {
  const stop=new AbortController();
  let origin;
  await runCityHost({signal:stop.signal},{spawn:fakeRelay('setInterval(()=>{},1000)',url=>{
    origin=url;
    setImmediate(()=>stop.abort());
  })});
  await closed(origin);
});

test('LAN mode serves the same-origin gateway and explains the missing game build', async () => {
  const stop=new AbortController();
  const ready=Promise.withResolvers();
  const lines=[];
  const task=runCityHost({mode:'lan',signal:stop.signal,gameDir:resolve('absent-test-game-build')},{
    addresses:port=>[{url:'http://127.0.0.1:' + port + '/'}],
    spawn(){throw Error('unexpected tunnel');},
    log(line){lines.push(line); if(line.includes('ws://')) ready.resolve(line.match(/ws:\/\/\S+/)[0]);},
  });
  try {
    const endpoint=await Promise.race([ready.promise,task]);
    const url=new URL(endpoint).origin.replace('ws:', 'http:');
    await probeGateway(url,AbortSignal.timeout(1500));
    assert.equal((await fetch(url + '/')).status,404);
    assert.ok(lines.some(line=>line.includes('npm run lan')));
    stop.abort();
    await task;
    await closed(url);
  } finally {stop.abort(); await task;}
});

test('package includes runtime modules, city data, street gameplay and no raw GIS or game build', async () => {
  const files=await hostFiles();
  for (const path of ['data/street-life.json','server/city/start-city.mjs','scripts/host-city-server.mjs',
    'scripts/lib/city-host-runtime.mjs','cities/changsha/manifest.json','shared-assets/catalog.json','src/browser-crypto.mjs']) {
    assert.ok(files.includes(path),path);
  }
  assert.ok(files.every(path=>!/(?:^|\/)(?:raw|dist|build|node_modules|account)(?:\/|$)/.test(path)));
});

