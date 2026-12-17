import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createWorld} from '../src/world.mjs';
import {file, fixture} from './helpers/city-route-world.mjs';

const {spawnPresets} = JSON.parse(readFileSync(file('cities/changsha/manifest.json')));
const directions = [[4, 0], [-4, 0], [0, 4], [0, -4], [3, 3], [-3, 3], [3, -3], [-3, -3]];
const position = ({x, y, z}) => ({x, y, z});

test('Changsha spawn presets in the streamed world', async t => {
  const {options, manifest, pois} = fixture(t);
  const world = await createWorld(options);
  t.after(() => world.dispose());
  const destination = ({poiId, anchorId}) => ({id: poiId, destinationAnchorId: anchorId});
  for (const {id, target, expectedChunk} of spawnPresets) {
    await t.test(id, async () => {
      if (target.kind === 'world-start') {
        assert.equal(await world.restore(manifest.start), true);
      } else {
        const place = destination(target);
        const result = await world.quickTravelTo(place);
        assert.equal(result.anchorId, target.anchorId, JSON.stringify(result));
        const poi = pois.find(p => p.id === target.poiId);
        const anchor = world.getPlaceDestination({...poi, ...place});
        assert.equal(anchor.id, target.anchorId);
        assert.ok(anchor.public && manifest.chunks[anchor.owner], 'public anchor with a real owner');
      }
      const start = position(world.getState());
      assert.ok(manifest.chunks[expectedChunk]);
      assert.equal([start.x, start.z].map(n => Math.floor(n / manifest.chunkSize)).join('_'), expectedChunk);
      const {minX, maxX, minZ, maxZ} = manifest.bounds;
      assert.ok(start.x >= minX && start.x <= maxX && start.z >= minZ && start.z <= maxZ);
      assert.ok(world.getStandingSupport(start));
      const exits = directions.filter(([dx, dz]) => {
        const out = world.traceWalk(start, {x: start.x + dx, z: start.z + dz}, {body: true});
        return out.allowed && world.traceWalk(out.last, start, {body: true}).allowed;
      });
      assert.ok(exits.length >= (id === 'houhu' ? 4 : 8), JSON.stringify(exits));
      t.diagnostic(id + ' ' + expectedChunk + ' · ' + exits.length + '/8');
    });
  }

  await t.test('cancel, out-of-bounds restore and saved position', async () => {
    const saved = world.getState();
    const target = destination(spawnPresets.find(p => p.id === 'dufu').target);
    assert.equal((await world.quickTravelTo(target, {signal: AbortSignal.abort()})).ok, false);
    assert.deepEqual(position(world.getState()), position(saved));
    assert.equal(await world.restore({...saved, x: manifest.bounds.maxX + manifest.chunkSize}), false);
    assert.deepEqual(position(world.getState()), position(saved));
    assert.equal(await world.restore(manifest.start), true);
    assert.equal(await world.restore(saved), true);
    assert.deepEqual(position(world.getState()), position(saved));
  });
});

test('an unreadable destination chunk leaves the player at the previous location', async t => {
  const {options, manifest} = fixture(t);
  const preset = spawnPresets.find(p => p.id === 'houhu');
  const chunkPath = manifest.chunks[preset.expectedChunk];
  const readChunk = globalThis.fetch;
  let failedReads = 0;
  globalThis.fetch = async (path, ...args) => {
    if (String(path).endsWith(chunkPath)) {
      failedReads++;
      return new Response('{invalid');
    }
    return readChunk(path, ...args);
  };
  const world = await createWorld(options);
  t.after(() => world.dispose());
  const before = position(world.getState());
  const {poiId, anchorId} = preset.target;
  const result = await world.quickTravelTo({id: poiId, destinationAnchorId: anchorId});
  assert.ok(failedReads > 0);
  assert.equal(result.ok, false);
  assert.deepEqual(position(world.getState()), before);
});
