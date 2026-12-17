import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { EVENT_CUES, renderEventCue } from '../src/city-audio-event-cues.mjs';
import { VIGNETTE_KINDS } from '../src/old-street-vignettes.mjs';

function createFakeAudioContext() {
  const createdNodes = [];
  const calls = [];

  function makeParam(initialValue = 0) {
    return {
      value: initialValue,
      events: [],
      setValueAtTime(val, time) {
        this.value = val;
        this.events.push({ type: 'setValueAtTime', val, time });
        calls.push({ op: 'setValueAtTime', val, time });
      },
      linearRampToValueAtTime(val, time) {
        this.value = val;
        this.events.push({ type: 'linearRampToValueAtTime', val, time });
        calls.push({ op: 'linearRampToValueAtTime', val, time });
      },
      cancelScheduledValues() {
        this.events = [];
      },
    };
  }

  function makeNode(kind, extra = {}) {
    const node = {
      kind,
      connections: [],
      disconnected: false,
      ...extra,
      connect(target) {
        this.connections.push(target);
        calls.push({ op: 'connect', from: kind, to: target.kind || 'output' });
        return target;
      },
      disconnect() {
        this.connections = [];
        this.disconnected = true;
        calls.push({ op: 'disconnect', kind });
      },
    };
    createdNodes.push(node);
    return node;
  }

  function makeSource(kind, extra = {}) {
    return makeNode(kind, {
      startedAt: null,
      stoppedAt: null,
      start(when = 0, offset = 0) {
        this.startedAt = when;
        this.offset = offset;
        calls.push({ op: 'start', kind, when, offset });
      },
      stop(when) {
        this.stoppedAt = when;
        calls.push({ op: 'stop', kind, when });
      },
      ...extra,
    });
  }

  const context = {
    currentTime: 10,
    sampleRate: 48000,
    createdNodes,
    calls,
    createGain() {
      calls.push({ op: 'createGain' });
      return makeNode('gain', { gain: makeParam(1) });
    },
    createBiquadFilter() {
      calls.push({ op: 'createBiquadFilter' });
      return makeNode('biquadFilter', {
        type: 'lowpass',
        frequency: makeParam(350),
        Q: makeParam(1),
      });
    },
    createBufferSource() {
      calls.push({ op: 'createBufferSource' });
      return makeSource('bufferSource', { buffer: null, loop: false });
    },
    createOscillator() {
      calls.push({ op: 'createOscillator' });
      return makeSource('oscillator', { type: 'sine', frequency: makeParam(440) });
    },
    createStereoPanner() {
      calls.push({ op: 'createStereoPanner' });
      return makeNode('stereoPanner', { pan: makeParam(0) });
    },
  };

  const output = { kind: 'output' };
  const noiseBuffer = { duration: 16, sampleRate: 48000, numberOfChannels: 2 };
  return { context, output, noiseBuffer };
}

test('EVENT_CUES matches frozen K3 id set including all VIGNETTE_KINDS', () => {
  assert.equal(Object.isFrozen(EVENT_CUES), true);
  assert.equal(VIGNETTE_KINDS.length, 6);

  const expectedIds = new Set([
    'firework-boom',
    'firework-whistle',
    'firework-crackle',
    'thunder-distant',
    'pis-chime',
    ...VIGNETTE_KINDS.map((kind) => `vignette-${kind}`),
    'ui-coin-in',
    'ui-coin-out',
    'ui-chip',
    'ui-panel-open',
    'ui-panel-close',
  ]);

  assert.deepEqual(new Set(Object.keys(EVENT_CUES)), expectedIds);
  for (const id of expectedIds) {
    const spec = EVENT_CUES[id];
    assert.equal(Object.isFrozen(spec), true, `${id} spec should be frozen`);
    assert.ok(spec.duration > 0, `${id} duration > 0`);
    assert.ok(spec.cooldown >= 0, `${id} cooldown >= 0`);
    assert.ok(spec.maxVoices >= 1, `${id} maxVoices >= 1`);
    assert.ok(['event', 'ambience', 'ui'].includes(spec.category), `${id} valid category`);
    if (id.startsWith('ui-')) {
      assert.ok(spec.duration <= 0.12, `${id} ui duration <= 0.12s`);
    }
    if (id.startsWith('vignette-')) {
      assert.ok(spec.duration >= 4 && spec.duration <= 8, `${id} vignette duration 4..8s`);
      assert.equal(spec.category, 'ambience');
    }
  }
});

test('renderEventCue renders every K3 cue with proper start/stop at end, gain cap, and disconnectable nodes', () => {
  for (const [id, spec] of Object.entries(EVENT_CUES)) {
    const { context, output, noiseBuffer } = createFakeAudioContext();
    const res = renderEventCue(context, output, noiseBuffer, id, {
      when: 12,
      gain: 5,
      intensity: 5,
      distanceM: 120,
      pan: 0.4,
      random: () => 0.5,
    });

    assert.ok(res !== null, `${id} should render non-null`);
    assert.ok(Array.isArray(res.sources) && res.sources.length >= 1, `${id} has >= 1 source`);
    assert.ok(Array.isArray(res.nodes) && res.nodes.length >= res.sources.length, `${id} tracks nodes`);
    assert.ok(res.end > 12, `${id} end > when`);

    for (const src of res.sources) {
      assert.equal(typeof src.startedAt, 'number', `${id} source started`);
      assert.equal(src.stoppedAt, res.end, `${id} source stopped at end`);
    }

    // Master env is the first gain node connected toward output.
    const cap = spec.category === 'ui' ? 0.06 : 0.12;
    const masterEnv = res.nodes.find((n) => n.kind === 'gain');
    assert.ok(masterEnv, `${id} has master gain node`);
    const maxScheduledGain = Math.max(
      0,
      ...masterEnv.gain.events.map((e) => e.val),
    );
    assert.ok(maxScheduledGain <= cap + 1e-9, `${id} peak ${maxScheduledGain} <= ${cap}`);

    for (const node of res.nodes) {
      node.disconnect();
      assert.equal(node.disconnected, true);
    }
  }
});

test('firework-boom distance lowpass cutoff decreases monotonically with distanceM', () => {
  const distances = [0, 300, 900, 2500];
  const cutoffs = distances.map((distanceM) => {
    const { context, output, noiseBuffer } = createFakeAudioContext();
    const res = renderEventCue(context, output, noiseBuffer, 'firework-boom', {
      when: 5,
      distanceM,
      random: () => 0.5,
    });
    assert.ok(res);
    const lp = res.nodes.find((n) => n.kind === 'biquadFilter' && n.type === 'lowpass');
    assert.ok(lp);
    return lp.frequency.events[0].val;
  });

  for (let i = 1; i < cutoffs.length; i++) {
    assert.ok(cutoffs[i] < cutoffs[i - 1], `cutoff at ${distances[i]}m should be < at ${distances[i - 1]}m`);
  }
  assert.equal(cutoffs[0], 18000);
  assert.ok(cutoffs[cutoffs.length - 1] >= 600);
});

test('thunder-distant becomes lower-pitched and longer with greater distanceM', () => {
  const near = createFakeAudioContext();
  const far = createFakeAudioContext();
  const resNear = renderEventCue(near.context, near.output, near.noiseBuffer, 'thunder-distant', {
    when: 0,
    distanceM: 100,
    random: () => 0.5,
  });
  const resFar = renderEventCue(far.context, far.output, far.noiseBuffer, 'thunder-distant', {
    when: 0,
    distanceM: 2500,
    random: () => 0.5,
  });

  assert.ok(resNear && resFar);
  const nearLp = resNear.nodes.find((n) => n.kind === 'biquadFilter');
  const farLp = resFar.nodes.find((n) => n.kind === 'biquadFilter');
  assert.ok(farLp.frequency.events[0].val < nearLp.frequency.events[0].val);
  assert.ok(resFar.end > resNear.end);
});

test('firework-crackle schedules 30 to 80 short pulses within 2.5 to 4s', () => {
  const { context, output, noiseBuffer } = createFakeAudioContext();
  const res = renderEventCue(context, output, noiseBuffer, 'firework-crackle', {
    when: 2,
    random: () => 0.5,
  });
  assert.ok(res);
  const dur = res.end - 2;
  assert.ok(dur >= 2.5 && dur <= 4.0);
  const gainNodes = res.nodes.filter((n) => n.kind === 'gain');
  const pulseGain = gainNodes[1];
  assert.ok(pulseGain);
  const peaks = pulseGain.gain.events.filter((e) => e.type === 'linearRampToValueAtTime' && e.val > 0);
  assert.ok(peaks.length >= 30 && peaks.length <= 80, `pulse count ${peaks.length} in 30..80`);
});

test('renderEventCue returns null for unknown id or invalid context/output', () => {
  const { context, output, noiseBuffer } = createFakeAudioContext();
  assert.equal(renderEventCue(context, output, noiseBuffer, 'unknown-cue'), null);
  assert.equal(renderEventCue(context, output, noiseBuffer, 'tofu-sizzle'), null);
  assert.equal(renderEventCue(null, output, noiseBuffer, 'firework-boom'), null);
  assert.equal(renderEventCue(context, null, noiseBuffer, 'firework-boom'), null);
});

test('source obeys Wave 7A static guards (no rAF, no PointLight, no artBench)', () => {
  const src = readFileSync(new URL('../src/city-audio-event-cues.mjs', import.meta.url), 'utf8');
  assert.equal(src.includes('requestAnimationFrame'), false);
  assert.equal(src.includes('PointLight'), false);
  assert.equal(/artBench|isArtBenchContext/.test(src), false);
});
