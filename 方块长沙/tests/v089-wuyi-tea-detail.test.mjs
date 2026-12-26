import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {emitTea} from '../src/r20-tea.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const teas = JSON.parse(read('../data/street-life.json')).spots.filter(s => s.kind === 'tea');
const wuyi = teas.find(s => s.id === 'wuyi-tea');
// Exact box calls captured at e912eebe, including floating-point results and options.
const baseline = [
  ["jade",0,2.43,0.8049999999999999,1.88,0.04,0.09,{"finish":"paint"}],
  ["white",0,2.401,0.827,1.78,0.018,0.036,{"finish":"strip"}],
  ["jade",-0.55,0.932,0.61,0.72,0.024,0.32,{"finish":"paint"}],
  ["cream",-0.77,1.024,0.61,0.108,0.16,0.108,{"finish":"paint"}],
  ["lacquer",-0.77,1.113,0.61,0.126,0.018,0.126,{"finish":"paint"}],
  ["dark",-0.748,1.1640000000000001,0.61,0.014,0.084,0.014,{"finish":"paint"}],
  ["white",-0.55,1.0490000000000002,0.61,0.108,0.21,0.108,{"finish":"paint"}],
  ["jade",-0.55,1.163,0.61,0.126,0.018,0.126,{"finish":"paint"}],
  ["dark",-0.528,1.2140000000000002,0.61,0.014,0.084,0.014,{"finish":"paint"}],
  ["cream",-0.33,1.0090000000000001,0.61,0.108,0.13,0.108,{"finish":"paint"}],
  ["red",-0.33,1.083,0.61,0.126,0.018,0.126,{"finish":"paint"}],
  ["dark",-0.308,1.1340000000000001,0.61,0.014,0.084,0.014,{"finish":"paint"}],
  ["iron",0.59,0.9450000000000001,-0.15,0.4,0.05,0.46,{"finish":"metal"}],
  ["silver",0.59,1.1800000000000002,-0.31,0.32,0.42,0.12,{"finish":"metal"}],
  ["lacquer",0.59,1.4500000000000002,-0.15,0.4,0.12,0.46,{"finish":"paint"}],
  ["silver",0.59,1.35,-0.07,0.12,0.08,0.12,{"finish":"metal"}],
  ["iron",0.59,1.29,-0.07,0.22,0.04,0.22,{"finish":"metal"}],
  ["brass",0.59,0.982,-0.07,0.22,0.024,0.22,{"finish":"metal"}],
  ["white",0.59,1.084,-0.07,0.108,0.18,0.108,{"finish":"paint"}],
];

function record(spot, mirror = false) {
  const calls = [];
  emitTea({spot:Object.freeze({...spot, mirror}), box:(...args) => calls.push(args)});
  return calls;
}

const mirrored = calls => calls.map(([color,u,...rest]) => [color,u ? -u : 0,...rest]);
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-9, `${a} != ${b}`);

test('only wuyi-tea extends the frozen tea stall, in either orientation', () => {
  const others = teas.filter(s => s.id !== 'wuyi-tea');
  assert.equal(others.length, 4);
  for (const spot of [...others, {...wuyi,id:'wuyi-tea-extra'}, {...wuyi,id:undefined}]) {
    assert.deepEqual(record(spot), baseline, spot.id);
    assert.deepEqual(record(spot,true), mirrored(baseline), spot.id);
  }
  const calls = record(wuyi);
  assert.deepEqual(calls.slice(0,baseline.length), baseline);
  assert.deepEqual(record(wuyi,true), mirrored(calls));
  assert.ok(calls.length-baseline.length >= 6 && calls.length-baseline.length <= 9);
  assert.doesNotMatch(read('../src/r20-tea.mjs'), /\bPointLight\b/);
});

function bounds([color,u,h,v,w,t,d,options]) {
  return {color,u,h,v,w,t,d,options, lo:[u-w/2,h-t/2,v-d/2], hi:[u+w/2,h+t/2,v+d/2]};
}

test('Wuyi trim, sleeves and controls stay supported and clear of all other boxes', () => {
  const parts = record(wuyi).map(bounds);
  const extra = parts.slice(baseline.length);
  const [,strip,tray] = parts;
  const press = parts.find(p => p.color === 'lacquer' && p.h > 1.4);
  for (const p of extra) {
    const {color,u,h,v,w,t,d,options} = p;
    assert.ok(['cream','brass','silver','red'].includes(color));
    assert.ok(['paint','metal'].includes(options.finish));
    assert.deepEqual(Object.keys(options), ['finish']);
    assert.ok([u,h,v,w,t,d].every(Number.isFinite) && Math.min(w,t,d) > 0);
    assert.ok(p.lo[1] >= .92-1e-9 && p.hi[1] <= 2.45);
    assert.ok(Math.abs(u)+w/2 <= wuyi.width/2 && Math.abs(v)+d/2 <= wuyi.depth/2);
    assert.ok(h > 2 ? Math.abs(u)+w/2 < 1.02 : Math.abs(u)+w/2 <= 1.28 && Math.abs(v)+d/2 <= .785);
    assert.ok(v !== tray.v || t <= .1);
    for (const q of parts) {
      if (q === p) continue;
      assert.ok(p.hi.some((end,i) => end <= q.lo[i]+1e-9 || q.hi[i] <= p.lo[i]+1e-9),
        `overlap: ${color} at ${h} with ${q.color} at ${q.h}`);
    }
  }
  function seated(p, support, axis, underside = false) {
    if (underside) near(p.hi[axis],support.lo[axis]);
    else near(p.lo[axis],support.hi[axis]);
    for (const i of [0,1,2]) {
      if (i !== axis) assert.ok(p.lo[i] > support.lo[i] && p.hi[i] < support.hi[i]);
    }
  }
  const trim = extra.filter(p => p.h > 2);
  assert.deepEqual(trim.map(p => p.color), ['brass','brass']);
  near(trim[0].u,-trim[1].u);
  for (const p of trim) seated(p,strip,1,true);
  const stack = extra.filter(p => p.h < 1.2).sort((a,b) => a.h-b.h);
  assert.deepEqual(stack.map(p => p.color), ['cream','brass','cream']);
  near(stack[0].lo[1],.92);
  seated(stack[1],stack[0],1);
  seated(stack[2],stack[1],1);
  const frame = extra.find(p => p.color === 'silver');
  assert.equal(frame.options.finish,'metal');
  seated(frame,press,2);
  seated(extra.find(p => p.color === 'red'),frame,2);
});
