import assert from 'node:assert/strict';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { listenCity, readCityDirectory } from '../server/city/start-city.mjs';
import { NOODLE_SHOPS } from '../src/noodle-shop.mjs';

const mib = 1024 ** 2;
const stall = NOODLE_SHOPS[0];

function options() {
  const { values } = parseArgs({ options: Object.fromEntries(
    ['clients', 'seconds', 'minutes', 'cities', 'line-cap'].map(name => [name, { type: 'string' }]),
  ) });
  const clients = Number(values.clients ?? 60);
  const lineCap = Number(values['line-cap'] ?? 30);
  const seconds = Number(values.seconds ?? (values.minutes === undefined ? 5 : Number(values.minutes) * 60));
  assert.ok(Number.isSafeInteger(clients) && clients > 0 && clients <= 2000, 'clients must be an integer from 1 to 2000');
  assert.ok(Number.isSafeInteger(lineCap) && lineCap > 0, 'line-cap must be a positive integer');
  assert.ok(Number.isFinite(seconds) && seconds >= 0.5 && seconds <= 3600, 'duration must be 0.5 to 3600 seconds');
  assert.ok(values.seconds === undefined || values.minutes === undefined, 'Choose seconds or minutes');
  return { clients, lineCap, seconds, enabledCities: values.cities ?? 'changsha' };
}

async function until(check, message) {
  const deadline = performance.now() + 5000;
  while (!check()) {
    assert.ok(performance.now() < deadline, message);
    await delay(10);
  }
}

async function run({ clients, lineCap, seconds, enabledCities }) {
  const directory = await readCityDirectory(enabledCities);
  const cities = Object.keys(directory);
  const server = await listenCity({ directory, enabledCities, port: 0, expectedAudience: 'wss://localhost/city',
    allowGuests: true, lineCap, maxConnections: clients });
  const url = `ws://127.0.0.1:${server.port}/city`;
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  const actorCities = new Map();
  const players = [];
  let crossCityLeaks = 0;
  let crossLineLeaks = 0;
  let aoiEntries = 0;
  let aoiLeaves = 0;
  let unexpected;
  let rssMb = 0;

  function connect(player) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      player.ws = ws;
      const timeout = setTimeout(() => reject(new Error('City welcome timed out')), 5000);
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ v: 2, type: 'hello', ...directory[player.cityId],
          ...(player.welcome && { resumeToken: player.welcome.resumeToken }) }));
      }, { once: true });
      ws.addEventListener('message', event => {
        const message = JSON.parse(event.data);
        if (message.type === 'welcome') {
          clearTimeout(timeout);
          player.welcome = message;
          actorCities.set(message.actorId, { cityId: player.cityId, lineEpoch: message.lineEpoch });
          resolve(message);
        }
        if (message.type === 'error') {
          unexpected ??= new Error(`Gateway returned ${message.code}`);
          reject(unexpected);
        }
        if (message.type !== 'aoi') return;
        aoiEntries += message.enter.length;
        aoiLeaves += message.leave.length;
        const actorIds = [...message.enter.map(actor => actor.actorId), ...message.delta.map(actor => actor.actorId), ...message.leave];
        for (const id of actorIds) {
          const actor = actorCities.get(id);
          if (!actor) unexpected ??= new Error('AOI referenced an unknown actor');
          else if (actor.cityId !== player.cityId) crossCityLeaks++;
          else if (actor.lineEpoch !== player.welcome.lineEpoch || message.lineEpoch !== actor.lineEpoch) crossLineLeaks++;
        }
      });
      ws.addEventListener('close', () => {
        clearTimeout(timeout);
        if (!player.closing) unexpected ??= new Error('Client disconnected unexpectedly');
        reject(unexpected ?? new Error('Client closed before welcome'));
      }, { once: true });
    });
  }

  function disconnect(player) {
    player.closing = true;
    const { ws } = player;
    return new Promise(resolve => {
      if (ws.readyState === WebSocket.CLOSED) return resolve();
      ws.addEventListener('close', resolve, { once: true });
      ws.close(1000);
    });
  }

  histogram.enable();
  try {
    for (let index = 0; index < clients; index++) {
      players.push({ cityId: cities[index % cities.length], ordinal: Math.floor(index / cities.length) });
    }
    await Promise.all(players.map(connect));
    const { admitted: connected, lines } = server.stats();
    const expectedLinesByCity = Object.fromEntries(cities.map(cityId => [cityId,
      Math.ceil(players.filter(player => player.cityId === cityId).length / lineCap),
    ]));
    assert.equal(connected, clients);
    for (const cityId of cities) {
      assert.equal(lines.filter(line => line.cityId === cityId).length, expectedLinesByCity[cityId]);
    }
    assert.ok(lines.every(line => line.members > 0 && line.members <= lineCap));

    function move(crowded, nudge) {
      if (unexpected) throw unexpected;
      for (const { ordinal, ws } of players) {
        // Use the same coordinates in each city to exercise isolation under overlapping AOI.
        const x = crowded ? stall.x + (ordinal % 8) : ordinal * 150;
        ws.send(JSON.stringify({ v: 2, type: 'position', x: x + nudge, z: crowded ? stall.z : 0 }));
      }
      rssMb = Math.max(rssMb, process.memoryUsage.rss() / mib);
    }

    let ticks = 0;
    let reconnected = 0;
    const canSeePeers = lines.some(line => line.members > 1);
    async function exercise(crowded, fraction) {
      const deadline = performance.now() + seconds * 1000 * fraction;
      do {
        move(crowded, ticks++ % 2);
        await delay(125);
      } while (performance.now() < deadline);
    }
    await exercise(false, 0.15);
    await exercise(true, 0.35);
    const selected = players.filter(player => player.ordinal === 0);
    await Promise.all(selected.map(disconnect));
    await until(() => server.stats().connections === clients - selected.length, 'Gateway did not clear disconnected sockets');
    await Promise.all(selected.map(async player => {
      const previous = player.welcome;
      player.closing = false;
      const resumed = await connect(player);
      assert.equal(resumed.resumed, true);
      assert.equal(resumed.actorId, previous.actorId);
      assert.equal(resumed.lineEpoch, previous.lineEpoch);
      reconnected++;
    }));
    await exercise(true, 0.35);
    await exercise(false, 0.15);
    if (canSeePeers) {
      await until(() => aoiEntries > 0 && aoiLeaves > 0, 'AOI did not observe clustering and dispersal');
    }
    assert.equal(server.stats().admitted, clients);
    assert.equal(reconnected, Math.min(clients, cities.length));
    await Promise.all(players.map(disconnect));
    await until(() => server.stats().connections === 0, 'Gateway retained disconnected sockets');
    if (unexpected) throw unexpected;
    assert.equal(crossCityLeaks, 0);
    assert.equal(crossLineLeaks, 0);
    return { connected, linesCreated: lines.length, crossCityLeaks, crossLineLeaks, reconnected, aoiEntries, aoiLeaves,
      eventLoopDelayP95Ms: histogram.percentile(95) / 1e6, rssMb,
      postDisconnectRssMb: process.memoryUsage.rss() / mib, linesByCity: expectedLinesByCity };
  } finally {
    histogram.disable();
    for (const player of players) player.closing = true;
    await server.close();
  }
}

try {
  console.log(JSON.stringify(await run(options())));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
