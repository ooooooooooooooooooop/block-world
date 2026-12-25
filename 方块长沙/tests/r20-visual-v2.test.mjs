import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emitSnack } from '../src/r20-snack.mjs';

const { spots } = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url)));
const palette = new Set('wood dark lacquer jade cream brass iron silver white red'.split(' '));
const eps = 1e-9;

function record(spot) {
  const parts = [];
  emitSnack({ spot, wheel: assert.fail, box(paint, u, h, v, w, t, d, options = {}) {
    assert.ok(palette.has(paint));
    assert.ok([u, h, v, w, t, d].every(Number.isFinite));
    assert.ok(w > 0 && t > 0 && d > 0);
    assert.ok(!options.tilt && !options.roll && !options.glow);
    const min = [u - w/2, h - t/2, v - d/2];
    const max = [u + w/2, h + t/2, v + d/2];
    parts.push({ paint, u, h, v, w, t, d, min, max, finish: options.finish });
  } });
  return parts;
}

for (const [kind, center, width] of [['tofu', 0, 2.05], ['noodles', -.34, 1.55]]) {
  test(kind + ' fits each real counter and only the four inset strips may emit', t => {
    const stalls = spots.filter(s => s.kind === kind);
    assert.ok(stalls.length);
    for (const spot of stalls) {
      const parts = record(spot);
      const depth = spot.depth - .13;
      const bounds = [0, 1, 2].map(i => [
        Math.min(...parts.map(p => p.min[i])), Math.max(...parts.map(p => p.max[i])),
      ]);
      t.diagnostic(spot.id + ' u,h,v (m) ' + JSON.stringify(bounds));
      for (const [i, [low, high]] of [[center-width/2, center+width/2], [.92, 2.3], [-depth/2, depth/2]].entries()) {
        assert.ok(bounds[i][0] >= low - eps && bounds[i][1] <= high + eps);
      }
      const rim = parts.filter(p => p.finish === 'stove');
      assert.equal(rim.length, 4);
      for (const p of rim) {
        assert.equal(p.paint, 'brass');
        assert.ok(Math.min(p.w, p.d) <= .02 && p.min[1] >= 1.24 && p.max[1] < 1.28);
        assert.ok(rim.some(q => Math.abs(q.u + p.u + 1.04) < eps && q.v === -p.v && q.w === p.w));
      }
      for (const p of parts.filter(p => !rim.includes(p))) {
        assert.ok([undefined, 'wood', 'metal'].includes(p.finish));
        for (const [u, h, v, w, height] of [[-.52, 1.28, 0, .09, 0],
          [-.55, 1.41, 0, .09, .10], [-.48, 1.52, .01, .07, .10], [-.53, 1.66, -.03, .055, .10]]) {
          assert.ok(Math.abs(p.u-u) >= (p.w+w)/2 || Math.abs(p.h-h) >= (p.t+height)/2 ||
            Math.abs(p.v-v) >= (p.d+w)/2, 'steam clearance');
        }
      }
      const pot = parts.find(p => p.u === -.52 && p.w === .49);
      assert.ok(Math.abs(pot.min[1] - 1.06) < eps);
    }
  });
}

test('tofu sits on the pale tray and in the pan without emissive finish', () => {
  const parts = record({ kind: 'tofu' });
  const tray = parts.find(p => p.paint === 'cream');
  const cubes = parts.filter(p => p.paint === 'dark');
  assert.equal(cubes.filter(p => p.u < 0).length, 2);
  assert.equal(cubes.filter(p => p.u > 0).length, 3);
  for (const p of cubes) {
    assert.equal(p.finish, undefined);
    if (p.u > 0) {
      assert.ok(Math.abs(p.min[1] - tray.max[1]) < eps);
      assert.ok([0, 2].every(i => p.min[i] > tray.min[i] && p.max[i] < tray.max[i]));
    }
  }
});

test('noodle grip connects through socket to pot, with three toppings and a skewer bundle', () => {
  const parts = record({ kind: 'noodles' });
  const pot = parts.find(p => p.u === -.52 && p.w === .49);
  const socket = parts.find(p => p.paint === 'iron');
  const grip = parts.find(p => p.paint === 'wood');
  const overlaps = (a, b) => [0, 1, 2].every(i => a.min[i] < b.max[i] && b.min[i] < a.max[i]);
  assert.ok(overlaps(pot, socket) && overlaps(socket, grip) && grip.w >= .3);
  const toppings = parts.filter(p => p.v > 0 && !p.finish);
  assert.deepEqual(toppings.map(p => p.paint), ['red', 'jade', 'brass']);
  assert.equal(parts.filter(p => p.paint === 'silver' && p.w < .02 && p.v > 0).length, 1);
  assert.equal(parts.filter(p => p.paint === 'cream' && p.t > .1).length, 3);
});

test('no light or scene creation, no output for other stalls', () => {
  assert.doesNotMatch(readFileSync(new URL('../src/r20-snack.mjs', import.meta.url), 'utf8'),
    /PointLight|THREE\.|requestAnimationFrame|\bimport\b/);
  assert.deepEqual(record({ kind: 'tea' }), []);
});
