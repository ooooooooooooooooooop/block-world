import assert from 'node:assert/strict';
import test from 'node:test';
import {createStartupScheduler} from '../src/startup-scheduler.mjs';

test('startup admits one queue commit on budget and progresses through long frames', () => {
  let now = 10;
  const queue = ['near', 'next', 'far'];
  const committed = [];
  const scheduler = createStartupScheduler({
    pump() {
      if (!queue.length) return 0;
      committed.push(queue.shift());
      return 1;
    },
    hasNeighborhoodInflight: () => queue.length > 0,
    currentChunkKey: () => 'spawn',
    now: () => now,
  });
  scheduler.beginStartup('spawn');
  assert.equal(scheduler.pump(14), 0);
  scheduler.markFirstFrameRendered();
  assert.equal(scheduler.pump(14), 1);
  now = 20;
  assert.equal(scheduler.pump(19), 0);
  assert.equal(scheduler.pump(20), 0);
  assert.equal(scheduler.pump(20), 1);
  assert.equal(scheduler.pump(21), 1);
  assert.equal(scheduler.pump(21), 0);
  assert.deepEqual(committed, ['near', 'next', 'far']);
});
