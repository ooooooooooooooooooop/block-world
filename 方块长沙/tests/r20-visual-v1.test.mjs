import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {emitTea} from '../src/r20-tea.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const teas = JSON.parse(read('../data/street-life.json')).spots.filter(s => s.kind === 'tea');
const palette = new Set(['jade','white','cream','red','lacquer','dark','iron','silver','brass']);
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-9, `${a} != ${b}`);

function record(spot, mirror=false) {
  const parts = [];
  emitTea({
    spot:Object.freeze({...spot, mirror}),
    wheel:() => assert.fail('unexpected wheel'),
    box(paint,u,h,v,w,t,d,options) {
      parts.push({paint,u,h,v,w,t,d,...options});
    },
  });
  return parts;
}

test('tea boxes stay on the counter or under the fascia, clear of the brand atlas', () => {
  assert.ok(teas.length);
  for (const spot of teas) {
    const parts = record(spot);
    assert.deepEqual(record(spot, true), parts.map(p => ({...p,u:p.u ? -p.u : 0})));
    for (const {paint,u,h,v,w,t,d,finish,glow,tilt=0,roll=0} of parts) {
      assert.ok(palette.has(paint));
      assert.ok(['metal','paint','strip'].includes(finish));
      assert.ok(!glow && tilt === 0 && roll === 0);
      assert.ok([u,h,v,w,t,d].every(Number.isFinite) && Math.min(w,t,d)>0);
      assert.ok(Math.abs(u)+w/2 <= spot.width/2 && Math.abs(v)+d/2 <= spot.depth/2+1e-9);
      assert.ok(h-t/2 >= .92-1e-9 && h+t/2 <= 2.19+1e-9);
      if (h < 2) {
        assert.ok(Math.abs(u)+w/2 <= 1.28 && Math.abs(v)+d/2 <= (spot.depth-.13)/2);
      } else {
        assert.ok(Math.abs(u)+w/2 < 1.02); // inner edges of the side lanterns
      }
    }
    const strips = parts.filter(p => p.finish === 'strip');
    assert.equal(strips.length,1);
    const lip = parts.find(p => p.paint === 'jade' && p.h > 2);
    near(lip.h+lip.t/2,2.19);
    near(strips[0].h+strips[0].t/2,lip.h-lip.t/2);
    assert.equal(strips[0].paint,'white');
  }
});

test('staggered pickup cups have seated lids and straws opposite a recessed press', () => {
  const parts = record(teas[0]);
  const tray = parts.find(p => p.paint === 'jade' && p.w > .5 && p.h < 1);
  near(tray.h-tray.t/2,.92);
  const cups = parts.filter(p => p.v === tray.v && p.t > .1);
  assert.equal(new Set(cups.map(p => p.t)).size,3);
  const lids = cups.map(cup => {
    const lid = parts.find(p => p.u === cup.u && p.v === cup.v && p.h > cup.h && p.w > cup.w);
    const straw = parts.find(p => p.paint === 'dark' && Math.abs(p.u-cup.u)<cup.w/2);
    near(cup.h-cup.t/2,tray.h+tray.t/2);
    near(lid.h-lid.t/2,cup.h+cup.t/2);
    near(straw.h-straw.t/2,lid.h+lid.t/2);
    return lid.paint;
  });
  assert.equal(new Set(lids).size,3);
  const head = parts.find(p => p.paint === 'iron' && p.h > 1);
  const cup = parts.find(p => p.paint === 'white' && p.u === head.u);
  assert.ok(head.finish === 'metal' && head.u*tray.u < 0 && head.v < tray.v);
  assert.ok(head.v === cup.v && head.h-head.t/2 > cup.h+cup.t/2);
});

test('tea emitter has no scene dependencies, point lights or animation loop', () => {
  assert.doesNotMatch(read('../src/r20-tea.mjs'), /\b(import|PointLight|THREE|requestAnimationFrame|setInterval)\b/);
});
